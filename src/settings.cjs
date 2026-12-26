const { readFile, copyFile, rename, readdir, rm } = require('node:fs/promises')
const { writeFileSync, renameSync, rmSync } = require('node:fs')
const { randomUUID } = require('node:crypto')
const { basename, dirname, join } = require('node:path')
const { saveFile } = require('./save-file.cjs')
const { t } = require('./i18n.cjs')

const asObject = value => (value && typeof value === 'object' && !Array.isArray(value) ? value : null)

// A write cut off by quitting can leave its temporary file ("settings.json.<uuid>") behind.
// They are this app's own, and only one copy of the app runs, so they are cleared on load.
const TEMPORARY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
async function clearTemporaries(path) {
  const prefix = basename(path) + '.'
  const names = await readdir(dirname(path)).catch(() => [])
  await Promise.all(names
    .filter(name => name.startsWith(prefix) && TEMPORARY.test(name.slice(prefix.length)))
    .map(name => rm(join(dirname(path), name), { force: true }).catch(() => {})))
}

// Small JSON store for preferences the main process owns (window bounds, last avatar).
// A missing file yields defaults. A file that cannot be read is moved aside, never overwritten:
// the last good copy (".bak", refreshed on every successful load) is used if there is one, and
// `notice` says what happened so the app can tell the user.
function createSettings(path, { version } = {}) {
  let values = {}
  let writing = Promise.resolve()
  let notice = null

  const stamped = () => (version === undefined ? values : { ...values, version })

  return {
    async load() {
      await clearTemporaries(path)
      let text
      try {
        text = await readFile(path, 'utf8')
      } catch {
        values = {}
        return values
      }
      const parsed = (() => { try { return asObject(JSON.parse(text)) } catch { return null } })()
      if (parsed) {
        values = parsed
        await copyFile(path, path + '.bak').catch(() => {}) // done before anyone can save over the file
        return values
      }
      const kept = path + '.damaged-' + new Date().toISOString().replace(/[:.]/g, '-')
      const moved = await rename(path, kept).then(() => true, () => false)
      const backup = await readFile(path + '.bak', 'utf8').then(raw => asObject(JSON.parse(raw))).catch(() => null)
      values = backup ?? {}
      if (backup) notice = moved ? t('Your saved settings were damaged, so the last good copy was restored. The damaged file was kept in the app data folder.') : t('Your saved settings were damaged, so the last good copy was restored.')
      else notice = moved ? t('Your saved settings were damaged and could not be restored, so Work Mate started fresh. The damaged file was kept in the app data folder.') : t('Your saved settings were damaged and could not be restored, so Work Mate started fresh.')
      return values
    },
    // A message about the load, or null. It is returned once.
    takeNotice() {
      const current = notice
      notice = null
      return current
    },
    get(key) {
      return values[key]
    },
    update(patch) {
      values = { ...values, ...patch }
      // Queued writes always save the latest values, so a burst of updates cannot land out of order.
      writing = writing.then(() => saveFile(path, JSON.stringify(stamped()))).catch(() => {})
      return writing
    },
    // For app shutdown, where an async write could be cut off. Written beside the file and renamed
    // over it, so a crash mid-write leaves the previous file intact.
    flushSync() {
      const temporary = path + '.' + randomUUID()
      try {
        writeFileSync(temporary, JSON.stringify(stamped()))
        renameSync(temporary, path)
      } catch {
        // Losing a preference is better than failing to quit.
        try { rmSync(temporary, { force: true }) } catch { /* nothing more to do */ }
      }
    },
  }
}

module.exports = { createSettings }
