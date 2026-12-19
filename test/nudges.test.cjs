// Tests for nudge timers and time-of-day moods.
const test = require('node:test')
const assert = require('node:assert/strict')
const { normalizeNudges, createNudges, moodAt } = require('../src/nudges.cjs')

test('settings fall back to off when a value is not one of the choices', () => {
  assert.deepEqual(normalizeNudges({ water: 45, stand: 7, eyes: 'x' }), { water: 45, stand: 0, eyes: 0 })
  assert.deepEqual(normalizeNudges(null), { water: 0, stand: 0, eyes: 0 })
})

test('a nudge fires after its time, then starts over; off ones never fire', () => {
  const n = createNudges(0)
  const on = { water: 30, stand: 0, eyes: 20 }
  assert.deepEqual(n.tick(19 * 60000, on), [])
  assert.deepEqual(n.tick(20 * 60000, on), ['eyes'])
  assert.deepEqual(n.tick(30 * 60000, on), ['water'])
  assert.deepEqual(n.tick(40 * 60000, on), ['eyes'])
  assert.deepEqual(n.tick(10 * 3600000, { water: 0, stand: 0, eyes: 0 }), [])
})

test('switching a nudge on starts its timer then, not from the start of the day', () => {
  const n = createNudges(0)
  n.tick(5 * 3600000, { water: 0, stand: 0, eyes: 0 })
  assert.deepEqual(n.tick(5 * 3600000 + 60000, { water: 30, stand: 0, eyes: 0 }), [])
})

test('reset (a rest away) restarts every timer', () => {
  const n = createNudges(0)
  n.reset(25 * 60000)
  assert.deepEqual(n.tick(30 * 60000, { water: 0, stand: 0, eyes: 20 }), [])
})

test('moods follow the hour', () => {
  const h = hour => new Date(2026, 11, 14, hour, 30).getTime()
  assert.equal(moodAt(h(7)), 'morning'); assert.equal(moodAt(h(12)), 'lunch'); assert.equal(moodAt(h(15)), null)
  assert.equal(moodAt(h(23)), 'late'); assert.equal(moodAt(h(2)), 'late')
})
