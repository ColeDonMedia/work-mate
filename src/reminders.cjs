// Timers and alarms. Pure functions: the main process owns the clock and storage.
const { t } = require('./i18n.cjs')
const MAX_TIMER_MINUTES = 24 * 60 + 59
const MAX_REMINDERS = 50
const MAX_MESSAGE = 80

const cleanMessage = value => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, MAX_MESSAGE) : '')

function makeTimer(minutes, message, now, id) {
  const length = Math.round(Number(minutes))
  if (!Number.isFinite(length) || length < 1 || length > MAX_TIMER_MINUTES) return null
  return { id, kind: 'timer', message: cleanMessage(message) || t('Timer finished'), due: now + length * 60000 }
}

// days: weekday numbers 0 (Sunday) to 6; an empty list means every day.
function makeAlarm(time, days, message, id, once = false, now = Date.now()) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(typeof time === 'string' ? time : '')
  if (!match) return null
  const picked = [...new Set((Array.isArray(days) ? days : []).filter(day => Number.isInteger(day) && day >= 0 && day <= 6))].sort()
  const alarm = { id, kind: 'alarm', message: cleanMessage(message) || t('Alarm'), time, days: picked.length === 7 ? [] : picked }
  // A one-time alarm rings at the next matching moment, then goes, like a timer (so it also rings late after a sleep).
  if (once === true) { alarm.once = true; alarm.due = nextRing(alarm, now) }
  return alarm
}

// The first moment after `after` (ms) at which the alarm rings, in local time.
function nextRing(alarm, after) {
  const [hours, minutes] = alarm.time.split(':').map(Number)
  const start = new Date(after)
  for (let offset = 0; offset <= 7; offset++) {
    const day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + offset, hours, minutes, 0, 0)
    if (day.getTime() > after && (!alarm.days.length || alarm.days.includes(day.getDay()))) return day.getTime()
  }
  return Infinity
}

function normalizeAlarm(item) {
  const alarm = makeAlarm(item.time, item.days, item.message, item.id)
  if (!alarm) return null
  if (item.once === true) {
    if (!Number.isFinite(item.due)) return null
    alarm.once = true
    alarm.due = item.due
  }
  return alarm
}

function normalize(list) {
  if (!Array.isArray(list)) return []
  const seen = new Set()
  const result = []
  for (const item of list) {
    if (!item || typeof item.id !== 'string' || seen.has(item.id)) continue
    const entry = item.kind === 'timer' && Number.isFinite(item.due)
      ? { id: item.id, kind: 'timer', message: cleanMessage(item.message) || t('Timer finished'), due: item.due }
      : item.kind === 'alarm' ? normalizeAlarm(item) : null
    if (!entry) continue
    seen.add(entry.id)
    result.push(entry)
  }
  return result.slice(0, MAX_REMINDERS)
}

// Which reminders ring between `since` and `now`. Finished timers are dropped; alarms repeat.
// A long gap (the computer slept) forgives alarms older than two minutes but still rings timers. The forgiven ones are
// listed as `missed` so the person is told, once, that they were skipped.
function collectDue(list, since, now) {
  const from = Math.max(since, now - 120000)
  const fired = [], remaining = [], missed = []
  for (const item of list) {
    if (item.kind === 'timer' || item.once) {
      if (item.due <= now) fired.push(item)
      else remaining.push(item)
    } else {
      if (nextRing(item, from) <= now) fired.push(item)
      else if (from > since && nextRing(item, since) <= now) missed.push(item)
      remaining.push(item)
    }
  }
  return { fired, remaining, missed }
}

// "Snooze" on a ringing reminder sets a fresh timer with the same words. The length is fixed here, not taken from the page.
const SNOOZE_MINUTES = 5
const makeSnooze = (message, now, id) => makeTimer(SNOOZE_MINUTES, message, now, id)

// The reminder chime is on by default. Only a real boolean counts, so a damaged settings file falls back to the default.
const DEFAULT_REMINDER_SOUND = true
const normalizeReminderSound = value => (typeof value === 'boolean' ? value : DEFAULT_REMINDER_SOUND)

// The hourly chime is off by default: a sound nobody asked for is the wrong default. Only a real boolean counts.
const normalizeHourlyChime = value => value === true

// The top of the hour passed between `since` and `now` (ms), or null. A long gap (sleep) gives only the latest one, and
// nothing rings for an hour that ended more than two minutes ago, as for alarms.
function hourCrossed(since, now) {
  const top = new Date(now)
  top.setMinutes(0, 0, 0)
  const stamp = top.getTime()
  return stamp > since && stamp <= now && now - stamp <= 120000 ? stamp : null
}

// "It is 3 PM" in the person's own clock style.
const hourText = stamp => t('It is {time}', { time: new Date(stamp).toLocaleTimeString([], { hour: 'numeric' }) })

// Which character window says a reminder out loud, so a row of characters does not all talk at once.
// candidates: [{ id, visible, focused }] in the order the windows were opened. A focused visible window wins, then the
// first visible one, then the first of all (every window hidden: the chime still plays, from one place).
function pickSpeaker(candidates) {
  const list = (Array.isArray(candidates) ? candidates : []).filter(item => item && item.id !== undefined && item.id !== null)
  const speaker = list.find(item => item.visible && item.focused) ?? list.find(item => item.visible) ?? list[0]
  return speaker ? speaker.id : null
}

module.exports = {
  MAX_TIMER_MINUTES, MAX_REMINDERS, SNOOZE_MINUTES, DEFAULT_REMINDER_SOUND,
  makeTimer, makeAlarm, makeSnooze, nextRing, normalize, collectDue, normalizeReminderSound, pickSpeaker, normalizeHourlyChime, hourCrossed, hourText,
}
