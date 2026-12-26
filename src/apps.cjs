// Links to the owner's other apps, Frostcap (screen recorder) and Tempo (time tracker). Neither has a URL scheme or a network
// server, so this stays on files and programs on this PC: Work Mate publishes a small status file they can read, can open Frostcap's
// recordings folder, reads (never writes) Tempo's own data file to show today's tracked time, and talks to each app's own MCP program
// (Tempo's `--mcp`, Frostcap's `frostcap-mcp`) to start or stop the timer and, for the AI helper, to use their tools.
// Nothing here sends anything over the internet except the checked installer download (Work Mate's own updates are updater.cjs).
const { join, basename } = require('node:path')
const { readFile, writeFile, rename, stat } = require('node:fs/promises')
const { createHash } = require('node:crypto')
const { T } = require('./i18n.cjs')
const { callTool, openSession } = require('./mcp-client.cjs')

const MAX_TEMPO_BYTES = 40 * 1024 * 1024
const STATUS_EVERY_MS = 10000
const MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024

// Where each app's releases live. Only these two repositories are contacted from here, and only for a public release's installer.
const SOURCES = {
  frostcap: { repo: 'ColeDonMedia/frostcap', asset: /^[\w.-]+_x64-setup\.exe$/i },
  tempo: { repo: 'ColeDonMedia/tempo-time-tracker', asset: /^Tempo-Setup-[\d.]+\.exe$/i },
}

// deps: env (process.env), userData, shell { openPath }, now(), fs (optional, for tests)
function createApps(deps) {
  const { env, userData, shell, now = Date.now, fetch = globalThis.fetch, callTool: mcpCall = callTool, openSession: mcpOpen = openSession } = deps
  const downloads = join(env.USERPROFILE ?? env.HOME ?? '', 'Downloads')
  const statusPath = join(userData, 'work-mate-status.json')
  const frostcapFolder = join(env.USERPROFILE ?? env.HOME ?? '', 'Videos', 'Frostcap')
  const tempoFile = join(env.TEMPO_DATA_DIR ?? join(env.LOCALAPPDATA ?? '', 'TempoStudio'), 'tempo-data.json')
  const local = env.LOCALAPPDATA ?? ''
  // Where each app's installer puts its program (current-user installs). The first one that exists is used.
  const tempoExes = [env.TEMPO_EXE, join(local, 'Programs', 'Tempo', 'Tempo.exe')].filter(Boolean)
  const frostcapExes = [join(local, 'Frostcap', 'Frostcap.exe'), join(local, 'Programs', 'Frostcap', 'Frostcap.exe'), join(local, 'Frostcap', 'frostcap.exe')]
  // Frostcap 0.3.2 and newer has its MCP connector built into Frostcap.exe (`Frostcap.exe --mcp`, no window). Older versions only have
  // the separate frostcap-mcp.exe, so that is used first when it exists: beside the app or at the path in FROSTCAP_MCP_EXE. Downloads is never searched: a file there is untrusted and must not be started.
  const frostcapMcpExes = [env.FROSTCAP_MCP_EXE, join(local, 'Frostcap', 'frostcap-mcp.exe'), join(local, 'Programs', 'Frostcap', 'frostcap-mcp.exe')].filter(Boolean)
  const firstExisting = async list => { for (const file of list) if (await exists(file)) return file; return '' }
  let lastWrite = 0
  let project = '' // what the person told Work Mate they are working on, shown in the status file

  const exists = async path => { try { await stat(path); return true } catch { return false } }

  // A small file other programs may read: what Work Mate is doing right now. Replaced whole, so a reader never sees half of it.
  async function publish(status) {
    const at = now()
    if (at - lastWrite < STATUS_EVERY_MS) return
    lastWrite = at
    const temporary = statusPath + '.tmp'
    try {
      await writeFile(temporary, JSON.stringify({ app: 'WorkMate', updated: new Date(at).toISOString(), workingOn: project || undefined, ...status }, null, 1))
      await rename(temporary, statusPath)
    } catch { /* a status file is a convenience: a full disk must not bother the user */ }
  }

  // Today's tracked time from Tempo's own file. The file layout is read leniently: any list of entries with a start time and a duration.
  async function tempoToday() {
    if (!(await exists(tempoFile))) return { ok: false, error: T('Tempo data was not found on this computer.') }
    const size = (await stat(tempoFile)).size
    if (size > MAX_TEMPO_BYTES) return { ok: false, error: T('Tempo data is too large to read here.') }
    let data
    try { data = JSON.parse((await readFile(tempoFile, 'utf8')).replace(/^\uFEFF/, '')) } catch { return { ok: false, error: T('Tempo data could not be read.') } }
    const key = Object.keys(data ?? {}).find(name => name.toLowerCase() === 'sessions')
    const list = Array.isArray(data?.[key]) ? data[key] : []
    const today = new Date(now()).toDateString()
    let ms = 0
    for (const entry of list) {
      const start = new Date(entry?.StartedAtUtc ?? entry?.startedAtUtc ?? 0)
      const length = Number(entry?.DurationMilliseconds ?? entry?.durationMilliseconds ?? 0)
      if (Number.isFinite(length) && length > 0 && start.toDateString() === today) ms += length
    }
    return { ok: true, minutes: Math.round(ms / 60000) }
  }

  // Asks Tempo (its own MCP program, started for one call) to do something. Tempo decides: with "AI changes" off it refuses and
  // says where to turn them on; an older Tempo without start/stop answers "unknown tool". Both come back as plain sentences.
  async function askTempo(tool, input) {
    const exe = await firstExisting(tempoExes)
    if (!exe) return { ok: false, error: T('Tempo was not found on this computer.') }
    const r = await mcpCall(exe, ['--mcp'], tool, input)
    const tooOld = T('This Tempo is too old for that. Update Tempo and try again.')
    if (!r.ok) return { ok: false, error: r.error === 'timeout' ? T('Tempo did not answer in time.') : r.error === 'rejected' ? tooOld : T('Tempo could not be started.') }
    if (r.isError) return { ok: false, error: /unknown tool/i.test(r.text) ? tooOld : String(r.text).slice(0, 300) }
    return { ok: true, text: r.text, data: r.data }
  }

  // The apps the AI helper may use: each one's MCP program, started on demand. Frostcap keeps its audio and window-title features
  // off here whatever the person's own environment says: the helper never turns on listening to the microphone.
  const OPEN_MS = 45000 // a cold first start of Tempo can take well over the usual 15 seconds
  function mcpServers() {
    const quiet = { ...env }
    delete quiet.FROSTCAP_MCP_ALLOW_AUDIO
    delete quiet.FROSTCAP_MCP_WINDOW_TITLES
    return [
      { id: 'tempo', name: 'Tempo', open: async () => { const exe = await firstExisting(tempoExes); return exe ? mcpOpen(exe, ['--mcp'], { env, timeoutMs: OPEN_MS }) : { ok: false, error: 'missing' } } },
      { id: 'frostcap', name: 'Frostcap', open: async () => {
        const standalone = await firstExisting(frostcapMcpExes)
        if (standalone) return mcpOpen(standalone, [], { env: quiet, timeoutMs: OPEN_MS })
        const app = await firstExisting(frostcapExes)
        return app ? mcpOpen(app, ['--mcp'], { env: quiet, timeoutMs: OPEN_MS }) : { ok: false, error: 'missing' }
      } },
    ]
  }

  // Downloads an app's newest installer from its GitHub release, checks it against the release's SHA256SUMS.txt, and saves it in
  // Downloads. It never runs the installer: the person opens it. A file that fails the check is not saved.
  async function getLatest(id) {
    const source = SOURCES[id]
    const fail = error => ({ ok: false, error })
    try {
      const rel = await (await fetch(`https://api.github.com/repos/${source.repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } })).json()
      const base = `https://github.com/${source.repo}/releases/download/`
      const asset = (rel.assets ?? []).find(a => source.asset.test(a.name) && a.browser_download_url?.startsWith(base))
      const sums = (rel.assets ?? []).find(a => a.name === 'SHA256SUMS.txt' && a.browser_download_url?.startsWith(base))
      if (!asset || !sums) return fail(T('No installer was found in the latest release.'))
      if (!(asset.size > 0 && asset.size <= MAX_DOWNLOAD_BYTES)) return fail(T('The download is not the size expected.'))
      const line = (await (await fetch(sums.browser_download_url)).text()).split(/\r?\n/).find(l => l.trim().split(/\s+\*?/)[1] === asset.name)
      const expected = line?.trim().split(/\s+/)[0].toLowerCase()
      if (!expected) return fail(T('The download could not be checked, so it was not saved.'))
      const res = await fetch(asset.browser_download_url)
      if (!res.ok) return fail(T('The download failed. Check your internet connection.'))
      const data = Buffer.from(await res.arrayBuffer())
      if (data.length > MAX_DOWNLOAD_BYTES || createHash('sha256').update(data).digest('hex') !== expected) return fail(T('The download did not match its checksum, so it was not saved.'))
      let file = join(downloads, basename(asset.name))
      if (await exists(file)) {
        const same = createHash('sha256').update(await readFile(file)).digest('hex') === expected
        if (!same) file = join(downloads, basename(asset.name).replace(/\.exe$/i, `-${expected.slice(0, 8)}.exe`))
      }
      if (!(await exists(file))) { await writeFile(file + '.part', data); await rename(file + '.part', file) }
      shell.showItemInFolder?.(file)
      return { ok: true, file, name: asset.name, version: rel.tag_name }
    } catch { return fail(T('The download failed. Check your internet connection.')) }
  }

  return {
    publish, tempoToday, getLatest, askTempo, mcpServers,
    async state() {
      const frostcap = await exists(frostcapFolder), tempo = await exists(tempoFile)
      const tempoInstalled = !!(await firstExisting(tempoExes)), frostcapInstalled = !!(await firstExisting(frostcapExes))
      return [
        { id: 'frostcap', name: 'Frostcap', note: frostcap ? T('Frostcap was found. Your recordings are in your Videos folder.') : T('Frostcap was not found on this computer.'),
          actions: [...(frostcapInstalled ? [{ id: 'open', label: T('Open Frostcap') }] : []), ...(frostcap ? [{ id: 'folder', label: T('Open recordings folder') }] : []), { id: 'get', label: frostcap ? T('Get the latest Frostcap') : T('Download Frostcap') }, { id: 'page', label: T('View on GitHub') }] },
        { id: 'tempo', name: 'Tempo', track: tempoInstalled, note: tempo ? T('Tempo was found. Work Mate can show the time Tempo tracked today. It only reads, it never changes your data.') : T('Tempo was not found on this computer.'),
          actions: [...(tempoInstalled ? [{ id: 'open', label: T('Open Tempo') }] : []), ...(tempo ? [{ id: 'today', label: T('Show time tracked in Tempo today') }] : []), { id: 'get', label: tempo ? T('Get the latest Tempo') : T('Download Tempo') }, { id: 'page', label: T('View on GitHub') }] },
      ]
    },
    // Returns { ok, text? } for the panel.
    async call(app, action, extra) {
      if (app === 'frostcap' && action === 'folder') { const error = await shell.openPath(frostcapFolder); return { ok: !error, error: error ? T('The folder could not be opened.') : undefined } }
      if (SOURCES[app] && action === 'get') return getLatest(app)
      if (SOURCES[app] && action === 'page') { shell.openExternal?.(`https://github.com/${SOURCES[app].repo}/releases/latest`); return { ok: true } }
      if ((app === 'tempo' || app === 'frostcap') && action === 'open') {
        const exe = await firstExisting(app === 'tempo' ? tempoExes : frostcapExes)
        const error = exe ? await shell.openPath(exe) : 'missing'
        return error ? { ok: false, error: app === 'tempo' ? T('Tempo could not be started.') : T('Frostcap could not be started.') } : { ok: true }
      }
      if (app === 'tempo' && action === 'projects') {
        const r = await askTempo('list_projects', {})
        return r.ok ? { ok: true, projects: (r.data?.projects ?? []).slice(0, 200).map(p => ({ id: String(p.id), name: String(p.name), client: String(p.client ?? '') })) } : r
      }
      if (app === 'tempo' && action === 'start') {
        const id = String(extra?.id ?? '')
        if (!id) return { ok: false, error: T('Pick a project first.') }
        const r = await askTempo('start_timer', { project: id, task: String(extra?.task ?? '').slice(0, 200) })
        if (!r.ok) return r
        project = String(extra?.name ?? '').slice(0, 100)
        lastWrite = 0
        return { ok: true, started: project }
      }
      if (app === 'tempo' && action === 'stop') {
        const r = await askTempo('stop_timer', {})
        if (!r.ok) return r
        project = ''
        lastWrite = 0
        return { ok: true, stopped: true }
      }
      if (app === 'tempo' && action === 'today') {
        const r = await tempoToday()
        return r.ok ? { ok: true, text: r.minutes } : r
      }
      return { ok: false, error: T('That did not work.') }
    },
    statusPath, frostcapFolder, tempoFile,
  }
}

module.exports = { createApps }
