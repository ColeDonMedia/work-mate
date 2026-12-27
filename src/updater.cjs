// Keeps a Work Mate installed by the single exe up to date from its own GitHub releases: finds a newer version, downloads
// WorkMate-single.exe and checks it against the SHA-256 GitHub records for that file. main.cjs decides when to run it.
// The digest and the file come from the same GitHub account, so the check catches damage, not a taken-over account.
const { join, win32 } = require('node:path')
const { mkdir, open, rename, rm } = require('node:fs/promises')
const { createReadStream } = require('node:fs')
const { createHash } = require('node:crypto')

const REPO = 'ColeDonMedia/work-mate'
const ASSET = 'WorkMate-single.exe'
const PAGE = `https://github.com/${REPO}/releases/latest`
const MAX_BYTES = 600 * 1024 * 1024
const CHECK_TIMEOUT_MS = 30000
const DOWNLOAD_TIMEOUT_MS = 30 * 60000

function parseVersion(text) {
  const found = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(String(text ?? ''))
  return found ? found.slice(1).map(Number) : null
}

function newerThan(a, b) {
  const x = parseVersion(a), y = parseVersion(b)
  if (!x || !y) return false
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return false
}

// True only for the copy the single exe unpacked, %LOCALAPPDATA%\WorkMate\app-<id>\WorkMate.exe. Any other copy (a folder
// someone unzipped, a build from source) must not be replaced by the public release behind its owner's back.
function installedCopy({ platform, execPath, localAppData }) {
  if (platform !== 'win32' || !localAppData || !execPath) return false
  return /^app-[0-9a-f]{12}\\WorkMate\.exe$/i.test(win32.relative(win32.join(localAppData, 'WorkMate'), execPath))
}

async function fileHash(file) {
  const hash = createHash('sha256')
  try { for await (const chunk of createReadStream(file)) hash.update(chunk) } catch { return '' }
  return hash.digest('hex')
}

// deps: version (running), folder (where the download is kept), fetch (optional, for tests)
function createUpdater({ version, folder, fetch = globalThis.fetch }) {
  const file = join(folder, ASSET)

  // { ok, update } where update is null when there is nothing newer. An update without sha256 cannot be installed.
  async function check() {
    try {
      const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
      })
      if (!res.ok) return { ok: false, error: 'GitHub answered ' + res.status }
      const release = await res.json()
      const tag = release?.tag_name
      if (release.draft || release.prerelease || !newerThan(tag, version)) return { ok: true, update: null }
      const update = { version: tag.replace(/^v/, '') }
      const asset = (release.assets ?? []).find(a => a.name === ASSET && a.browser_download_url?.startsWith(`https://github.com/${REPO}/releases/download/`))
      const sha256 = /^sha256:([0-9a-f]{64})$/i.exec(asset?.digest ?? '')?.[1].toLowerCase()
      if (sha256 && asset.size > 0 && asset.size <= MAX_BYTES) Object.assign(update, { url: asset.browser_download_url, size: asset.size, sha256 })
      return { ok: true, update }
    } catch (error) { return { ok: false, error: String(error?.message ?? error) } }
  }

  // The downloaded file if it is still exactly what was checked, else ''.
  const verified = async update => (update?.sha256 && await fileHash(file) === update.sha256 ? file : '')

  // Written piece by piece to a .part file, renamed only once its size and checksum match.
  async function download(update) {
    if (!update?.sha256) return { ok: false, error: 'the release has no checksum' }
    if (await verified(update)) return { ok: true, file }
    const part = file + '.part'
    let handle
    try {
      await mkdir(folder, { recursive: true })
      const res = await fetch(update.url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })
      if (!res.ok || !res.body) return { ok: false, error: 'download answered ' + res.status }
      handle = await open(part, 'w')
      const hash = createHash('sha256')
      let bytes = 0
      for await (const chunk of res.body) {
        bytes += chunk.length
        if (bytes > update.size) throw new Error('the download is larger than the release says')
        hash.update(chunk)
        await handle.write(chunk)
      }
      await handle.close()
      handle = null
      if (bytes !== update.size || hash.digest('hex') !== update.sha256) throw new Error('the download did not match its checksum')
      await rename(part, file)
      return { ok: true, file }
    } catch (error) {
      await handle?.close().catch(() => {})
      await rm(part, { force: true }).catch(() => {})
      return { ok: false, error: String(error?.message ?? error) }
    }
  }

  return { check, download, verified }
}

// What the app does with the updater: when to look, what the tray shows and what the person is told. Nothing restarts
// unless the person picks it. deps: updater, installed (this copy may replace itself), automatic() / setAutomatic(on),
// t, notify(text), tell(text), ask(text, yes, no) -> bool, restartInto(file), openPage(), refresh(), log
function createAutoUpdate(deps) {
  const { updater, t } = deps
  let found = null, ready = false, busy = null, told = '', downloading = false

  async function look() {
    const checked = await updater.check()
    if (!checked.ok) { deps.log?.('update', checked.error); return 'failed' }
    found = checked.update
    ready = false
    if (!found) return 'current'
    if (!deps.installed || !found.sha256) return 'page'
    downloading = true
    deps.refresh()
    const saved = await updater.download(found)
    downloading = false
    if (!saved.ok) { deps.log?.('update', saved.error); found = null; return 'broken' }
    ready = true
    return 'ready'
  }
  // One check at a time: a second request waits for the first one's answer.
  const run = () => busy ??= look().finally(() => { busy = null; deps.refresh() })

  async function restart() {
    const file = ready && await updater.verified(found)
    if (file) return deps.restartInto(file)
    ready = false
    deps.refresh()
    await deps.tell(t('Could not download the update. Try again later.'))
  }

  async function automatic() {
    if (!deps.automatic()) return
    const result = await run()
    if ((result !== 'ready' && result !== 'page') || told === found.version) return
    told = found.version
    deps.notify(result === 'ready'
      ? t('Version {version} is ready. Restart Work Mate from the tray menu to update.', { version: found.version })
      : t('Version {version} is available.', { version: found.version }))
  }

  async function checkNow() {
    const result = await run()
    if (result === 'failed') return deps.tell(t('Could not check for updates. Check your connection and try again.'))
    if (result === 'broken') return deps.tell(t('Could not download the update. Try again later.'))
    if (result === 'current') return deps.tell(t('Work Mate is up to date.'))
    const text = t('Version {version} is available.', { version: found.version })
    if (result === 'page') { if (await deps.ask(text, t('Open the download page'), t('Later'))) deps.openPage() }
    else if (await deps.ask(text, t('Restart now'), t('Later'))) await restart()
  }

  const menu = () => [
    ...(ready ? [{ label: t('Restart to update to {version}', { version: found.version }), click: () => restart() }] : []),
    // A release is large, so the menu says when one is on its way.
    downloading ? { label: t('Downloading…'), enabled: false } : { label: t('Check for updates'), click: () => checkNow() },
    { label: t('Update automatically'), type: 'checkbox', checked: deps.automatic(), click: item => {
      deps.setAutomatic(item.checked)
      if (item.checked) automatic()
    } },
  ]

  return { automatic, checkNow, menu }
}

// Start with Windows points at the folder of the version that was running when it was turned on, and an update removes that
// folder. The entry's own path is rewritten, so turning it off in Task Manager stays off. run(file, args) -> stdout
async function moveStartEntry({ run, execPath, localAppData }) {
  const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
  const root = win32.join(localAppData, 'WorkMate', 'app-').toLowerCase()
  const listed = await run('reg.exe', ['query', key])
  let moved = 0
  for (const line of listed.split(/\r?\n/)) {
    const [, name, data] = /^ {4}(.+?) {4}REG_SZ {4}(.*)$/.exec(line) ?? []
    const target = data?.replace(/^"/, '').replace(/".*$/, '')
    if (!target?.toLowerCase().startsWith(root) || target.toLowerCase() === execPath.toLowerCase()) continue
    await run('reg.exe', ['add', key, '/v', name, '/t', 'REG_SZ', '/d', `"${execPath}"`, '/f'])
    moved++
  }
  return moved
}

// Records that this version started properly (see scripts/launcher.mjs). A folder already recorded has no .try.
async function markStarted(folder) {
  await rename(join(folder, '.try'), join(folder, '.build')).catch(error => { if (error.code !== 'ENOENT') throw error })
}

module.exports = { createAutoUpdate, createUpdater, installedCopy, markStarted, moveStartEntry, newerThan, PAGE }
