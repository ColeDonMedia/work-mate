// Calendar nudges: reads a calendar's private ICS address (Google Calendar, Outlook and others give one) and finds the
// meetings coming up, so Work Mate can warn a few minutes ahead. Pure parsing here; the main process does the download,
// keeps the address encrypted (key-store) and never sends meeting titles anywhere. All-day events are ignored.
// Repeats: daily and weekly (with BYDAY, INTERVAL, UNTIL) are expanded; monthly and yearly repeats show only their first date.
const WARN_CHOICES = [0, 5, 10, 15] // minutes ahead of a meeting; 0 is off
const MAX_TEXT = 2 * 1024 * 1024
const MAX_EVENTS = 500
const DAY = 86400000
const MAX_MEETING_MS = 8 * 3600000 // a longer span is treated as not a meeting (a block, a trip)
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

const normalizeWarn = value => (WARN_CHOICES.includes(value) ? value : 0)

// Only an https (or webcal, which is https) address is accepted; anything else is refused.
function cleanCalendarUrl(value) {
  const raw = String(value ?? '').trim().replace(/^webcal:\/\//i, 'https://')
  if (raw.length > 2000) return null
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' && url.hostname ? url.href : null
  } catch { return null }
}

const unfold = text => text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)
const unescapeText = value => value.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim()

// "20261217T093000Z" (UTC), "20261217T093000" (this computer's time) or with TZID=Europe/Paris (that zone).
function parseWhen(value, params) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z?)$/.exec(value)
  if (!m) return null
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6] ?? '0'].map(Number)
  if (m[7]) return { ms: Date.UTC(y, mo - 1, d, h, mi, s), zone: 'utc', parts: [y, mo, d, h, mi, s] }
  const tzid = /TZID=([^;:]+)/i.exec(params)?.[1]
  if (tzid) {
    try {
      const guess = Date.UTC(y, mo - 1, d, h, mi, s)
      const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tzid, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
      const seen = Object.fromEntries(fmt.formatToParts(new Date(guess)).map(p => [p.type, Number(p.value)]))
      const asUtc = Date.UTC(seen.year, seen.month - 1, seen.day, seen.hour, seen.minute, seen.second)
      return { ms: guess - (asUtc - guess), zone: 'fixed', parts: [y, mo, d, h, mi, s] }
    } catch { /* a Windows zone name or a typo: treated as this computer's time below */ }
  }
  return { ms: new Date(y, mo - 1, d, h, mi, s).getTime(), zone: 'local', parts: [y, mo, d, h, mi, s] }
}

// An ICS duration such as PT1H30M or P1D, in milliseconds (null when it is not one).
function parseDuration(value) {
  const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(value)
  if (!m) return null
  const [w, d, h, mi, s] = m.slice(1).map(Number)
  return (((w || 0) * 7 + (d || 0)) * 24 * 3600 + (h || 0) * 3600 + (mi || 0) * 60 + (s || 0)) * 1000
}
function parseRule(text) {
  const rule = {}
  for (const piece of text.split(';')) { const [k, v] = piece.split('='); if (k && v) rule[k.toUpperCase()] = v }
  return rule
}

// Meetings that start between `from` and `to` (milliseconds), soonest first: [{ start, title }].
function parseIcs(text, from, to) {
  if (typeof text !== 'string' || text.length > MAX_TEXT) return []
  const out = []
  let event = null
  for (const line of unfold(text)) {
    if (line === 'BEGIN:VEVENT') { event = { exdates: new Set() }; continue }
    if (line === 'END:VEVENT') {
      if (event?.when && !event.skip) {
        const span = event.endWhen ? event.endWhen.ms - event.when.ms : event.duration ?? 0
        event.length = span > 0 && span <= MAX_MEETING_MS ? span : 0
        expand(event, from, to, out)
      }
      event = null
      continue
    }
    if (!event) continue
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const [name, ...paramParts] = line.slice(0, colon).split(';')
    const params = paramParts.join(';'), value = line.slice(colon + 1)
    switch (name.toUpperCase()) {
      case 'SUMMARY': event.title = unescapeText(value).slice(0, 120); break
      case 'DTSTART': if (/VALUE=DATE(?!-)/i.test(params) || /^\d{8}$/.test(value)) event.skip = true; else event.when = parseWhen(value, params); break
      case 'DTEND': event.endWhen = parseWhen(value, params); break
      case 'DURATION': event.duration = parseDuration(value); break
      case 'RRULE': event.rule = parseRule(value); break
      case 'STATUS': if (/^CANCELLED$/i.test(value)) event.skip = true; break
      case 'EXDATE': for (const v of value.split(',')) { const w = parseWhen(v, params); if (w) event.exdates.add(w.ms) } break
      default:
    }
    if (out.length >= MAX_EVENTS) break
  }
  return out.sort((a, b) => a.start - b.start).slice(0, MAX_EVENTS)
}

// Adds the event's starts that fall inside the window.
function expand(event, from, to, out) {
  const title = event.title || 'Meeting'
  const { when, rule } = event
  const length = event.length ?? 0
  const push = ms => { if (ms >= from && ms <= to && !event.exdates.has(ms)) out.push({ start: ms, end: ms + length, title }) }
  const freq = rule?.FREQ
  if (freq !== 'DAILY' && freq !== 'WEEKLY') { push(when.ms); return }
  const interval = Math.max(1, Number(rule.INTERVAL) || 1)
  const until = rule.UNTIL ? parseWhen(/T/.test(rule.UNTIL) ? rule.UNTIL : rule.UNTIL + 'T235959', '')?.ms ?? Infinity : Infinity
  const byDay = rule.BYDAY ? rule.BYDAY.split(',').map(d => WEEKDAYS.indexOf(d.slice(-2).toUpperCase())).filter(d => d >= 0) : null
  const [y, mo, d, h, mi, s] = when.parts
  // A day-by-day walk from a day before the window (a few hundred at most; a start years ago is skipped over).
  const first = Math.max(0, Math.floor((from - when.ms) / DAY) - 1)
  const startWeekday = new Date(when.ms).getDay()
  for (let day = first; day <= first + 4; day++) { // the window is under two days wide, so only a few days matter
    const ms = when.zone === 'local' ? new Date(y, mo - 1, d + day, h, mi, s).getTime() : when.ms + day * DAY
    if (ms < when.ms || ms > until) continue
    const weekday = new Date(ms).getDay()
    if (freq === 'DAILY') { if (day % interval === 0 && (!byDay || byDay.includes(weekday))) push(ms) }
    else if ((byDay ?? [startWeekday]).includes(weekday) && weeksBetween(when.ms, ms) % interval === 0) push(ms)
  }
}
// Whole weeks (Monday-based) between the first start and a later one.
function weeksBetween(startMs, ms) {
  const monday = t => { const date = new Date(t); date.setHours(12, 0, 0, 0); return date.getTime() - ((date.getDay() + 6) % 7) * DAY }
  return Math.round((monday(ms) - monday(startMs)) / (7 * DAY))
}

module.exports = { MAX_MEETING_MS, WARN_CHOICES, normalizeWarn, cleanCalendarUrl, parseIcs, MAX_TEXT }
