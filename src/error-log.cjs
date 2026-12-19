// An error log on disk, and the guard that stops a crashing window from reloading forever.
// Plain Node (no Electron), so both are covered by unit tests.
const fs = require('node:fs')
const { dirname } = require('node:path')
const { t } = require('./i18n.cjs')

const MAX_LINE = 2000
const MAX_BYTES = 256 * 1024
const MAX_PER_MINUTE = 60

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// One log entry is one line. Control characters (new lines, escape codes) become spaces, the user's home folder
// becomes "~" (a shared log should not carry a user name), and long text is cut.
function cleanLine(text, home = '') {
  let line = String(text ?? '').replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/ {2,}/g, ' ').trim()
  if (home) {
    const forms = [...new Set([home, home.replaceAll('\\', '/')])].filter(Boolean).map(escapeRegExp)
    line = line.replace(new RegExp(forms.join('|'), 'gi'), '~')
  }
  return line.length > MAX_LINE ? line.slice(0, MAX_LINE) + '...' : line
}

// createErrorLog(file, options) -> { file, write(kind, detail) }.
//   - Appends "<ISO time> <kind> <detail>" and keeps one older file (file + ".1"), so the log stays under about 2 x maxBytes.
//   - Lets at most maxPerMinute lines through each minute, so one broken page cannot fill the disk; the next
//     minute starts with one line saying how many were dropped.
//   - Never throws and never blocks the app: a log that cannot be written (read-only disk, full disk) is skipped,
//     because failing to log must not be the thing that breaks the app. write() answers whether the line was stored.
function createErrorLog(file, { maxBytes = MAX_BYTES, maxPerMinute = MAX_PER_MINUTE, now = Date.now, home = '' } = {}) {
  let minute = -1, count = 0, dropped = 0, ready = false

  function append(line) {
    if (!ready) {
      fs.mkdirSync(dirname(file), { recursive: true })
      ready = true
    }
    try {
      if (fs.statSync(file).size > maxBytes) fs.renameSync(file, file + '.1')
    } catch {
      // No file yet: nothing to rotate.
    }
    fs.appendFileSync(file, line + '\n')
  }

  return {
    file,
    write(kind, detail = '') {
      try {
        const time = now()
        const slot = Math.floor(time / 60000)
        if (slot !== minute) {
          minute = slot
          count = 0
          if (dropped) {
            append(`${new Date(time).toISOString()} log-throttled ${dropped} lines were dropped in the minute before`)
            dropped = 0
            count++
          }
        }
        if (count >= maxPerMinute) {
          dropped++
          return false
        }
        count++
        const name = cleanLine(kind).replace(/[^\w-]+/g, '-').slice(0, 40) || 'log'
        append(`${new Date(time).toISOString()} ${name} ${cleanLine(detail, home)}`.trimEnd())
        return true
      } catch {
        return false
      }
    },
  }
}

// A window that crashes is reloaded to the welcome card. If it crashes again and again (the welcome card itself, or a
// broken graphics driver), reloading is a loop: after `limit` crashes inside `windowMs` the gate says to give up.
function createCrashGate({ limit = 3, windowMs = 60000, now = Date.now } = {}) {
  let times = []
  return {
    record() {
      const time = now()
      times = times.filter(t => time - t < windowMs)
      times.push(time)
      return times.length > limit ? 'give-up' : 'reload'
    },
  }
}

// What the page tells the user after a crash. `modelName` is a file name only, never a folder.
function crashNotice(modelName) {
  const name = cleanLine(modelName).slice(0, 60)
  return name
    ? t('Work Mate stopped unexpectedly while showing "{name}", so the model was closed. Open it again to retry, or choose another.', { name })
    : t('Work Mate stopped unexpectedly, so this window was restarted.')
}

// Electron 45 hands the page's console message over as one object; older versions pass four arguments. Both
// forms are accepted, and only errors are kept (level "error" or the number 3).
function consoleError(...args) {
  const details = args[0] && typeof args[0] === 'object' && 'message' in args[0] ? args[0] : { level: args[1], message: args[2], lineNumber: args[3], sourceId: args[4] }
  if (details.level !== 'error' && details.level !== 3) return null
  const where = details.sourceId ? ` (${String(details.sourceId).split(/[\\/]/).pop()}:${details.lineNumber ?? '?'})` : ''
  return String(details.message ?? '') + where
}

module.exports = { cleanLine, createErrorLog, createCrashGate, crashNotice, consoleError, MAX_PER_MINUTE }
