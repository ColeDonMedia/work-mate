// Links and command-line switches that drive Work Mate from outside: matelite://focus/start?minutes=25, matelite://focus/stop,
// matelite://panel, or --focus-start[=25], --focus-stop, --open-panel. Pure parsing only; the main process decides what to do.
// Nothing here runs a program or opens a file: the result is one of three fixed actions.
const MAX_MINUTES = 180

function minutesOf(value) {
  const n = Math.round(Number(value))
  return Number.isFinite(n) && n >= 1 && n <= MAX_MINUTES ? n : undefined
}

// One argument (a matelite:// address or a switch) -> { action, minutes? } or null.
function parseLink(arg) {
  const text = String(arg ?? '').trim()
  let m = /^--focus-start(?:=(\d+))?$/i.exec(text)
  if (m) return { action: 'focus-start', minutes: minutesOf(m[1]) }
  if (/^--focus-stop$/i.test(text)) return { action: 'focus-stop' }
  if (/^--open-panel$/i.test(text)) return { action: 'panel' }
  if (!/^matelite:\/\//i.test(text)) return null
  let url
  try { url = new URL(text) } catch { return null }
  const path = (url.hostname + url.pathname).replace(/\/+$/, '').toLowerCase()
  if (path === 'focus/start') return { action: 'focus-start', minutes: minutesOf(url.searchParams.get('minutes')) }
  if (path === 'focus/stop') return { action: 'focus-stop' }
  if (path === 'panel') return { action: 'panel' }
  return null
}

// The first understood argument in a list (process.argv or a second instance's command line).
function parseArgs(argv) {
  for (const arg of argv ?? []) {
    const link = parseLink(arg)
    if (link) return link
  }
  return null
}

module.exports = { parseLink, parseArgs }
