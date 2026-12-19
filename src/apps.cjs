// Links to the owner's other apps, Frostcap (screen recorder) and Tempo (time tracker). Neither has a URL scheme or a local
// server, so this stays on files: Work Mate publishes a small status file they can read, can open Frostcap's recordings folder,
// and reads (never writes) Tempo's own data file to show today's tracked time. Nothing here sends anything over the internet.
const { join } = require('node:path')
const { readFile, writeFile, rename, stat } = require('node:fs/promises')
const { T } = require('./i18n.cjs')

const MAX_TEMPO_BYTES = 40 * 1024 * 1024
const STATUS_EVERY_MS = 10000

// deps: env (process.env), userData, shell { openPath }, now(), fs (optional, for tests)
function createApps(deps) {
  const { env, userData, shell, now = Date.now } = deps
  const statusPath = join(userData, 'work-mate-status.json')
  const frostcapFolder = join(env.USERPROFILE ?? env.HOME ?? '', 'Videos', 'Frostcap')
  const tempoFile = join(env.TEMPO_DATA_DIR ?? join(env.LOCALAPPDATA ?? '', 'TempoStudio'), 'tempo-data.json')
  let lastWrite = 0

  const exists = async path => { try { await stat(path); return true } catch { return false } }

  // A small file other programs may read: what Work Mate is doing right now. Replaced whole, so a reader never sees half of it.
  async function publish(status) {
    const at = now()
    if (at - lastWrite < STATUS_EVERY_MS) return
    lastWrite = at
    const temporary = statusPath + '.tmp'
    try {
      await writeFile(temporary, JSON.stringify({ app: 'WorkMate', updated: new Date(at).toISOString(), ...status }, null, 1))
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

  return {
    publish, tempoToday,
    async state() {
      const frostcap = await exists(frostcapFolder), tempo = await exists(tempoFile)
      return [
        { id: 'frostcap', name: 'Frostcap', note: frostcap ? T('Frostcap was found. Your recordings are in your Videos folder.') : T('Frostcap was not found on this computer.'),
          actions: frostcap ? [{ id: 'folder', label: T('Open recordings folder') }] : [] },
        { id: 'tempo', name: 'Tempo', note: tempo ? T('Tempo was found. Work Mate can show the time Tempo tracked today. It only reads, it never changes your data.') : T('Tempo was not found on this computer.'),
          actions: tempo ? [{ id: 'today', label: T('Show time tracked in Tempo today') }] : [] },
      ]
    },
    // Returns { ok, text? } for the panel.
    async call(app, action) {
      if (app === 'frostcap' && action === 'folder') { const error = await shell.openPath(frostcapFolder); return { ok: !error, error: error ? T('The folder could not be opened.') : undefined } }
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
