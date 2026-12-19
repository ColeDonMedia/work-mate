// Gentle nudges and moods for Work Mate. Nudges are three timers (water, stand up, rest your eyes), each off or every N minutes.
// The mood is just the time of day: a morning hello, a lunch hint, a "getting late" note. Pure functions; the main process
// decides when to ask, and stays quiet during a focus session or meeting mode.
const NUDGE_CHOICES = { water: [0, 30, 45, 60, 90], stand: [0, 30, 45, 60], eyes: [0, 20, 30] }
const DEFAULT_NUDGES = { water: 0, stand: 0, eyes: 0 }
const KINDS = Object.keys(NUDGE_CHOICES)

function normalizeNudges(value) {
  const given = value && typeof value === 'object' ? value : {}
  return Object.fromEntries(KINDS.map(kind => [kind, NUDGE_CHOICES[kind].includes(given[kind]) ? given[kind] : DEFAULT_NUDGES[kind]]))
}

// Each timer starts when the nudge is first seen and restarts after it fires. `tick(now, settings)` returns the kinds due.
function createNudges(now = Date.now()) {
  const last = Object.fromEntries(KINDS.map(kind => [kind, now]))
  return {
    tick(at, settings) {
      const due = []
      for (const kind of KINDS) {
        const every = settings?.[kind] ?? 0
        if (every > 0 && at - last[kind] >= every * 60000) { last[kind] = at; due.push(kind) }
        else if (!(every > 0)) last[kind] = at // off: the timer waits until it is switched on
      }
      return due
    },
    // Time away counts as a rest, so the timers start over.
    reset(at) { for (const kind of KINDS) last[kind] = at },
  }
}

// 'morning' (first thing, 5 to 10), 'lunch' (12 to 13), 'late' (23 to 4), or null. A mood is offered at most once a day by the caller.
function moodAt(at) {
  const hour = new Date(at).getHours()
  if (hour >= 5 && hour < 10) return 'morning'
  if (hour === 12) return 'lunch'
  if (hour >= 23 || hour < 4) return 'late'
  return null
}

module.exports = { NUDGE_CHOICES, DEFAULT_NUDGES, normalizeNudges, createNudges, moodAt }
