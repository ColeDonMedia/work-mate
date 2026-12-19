const test = require('node:test')
const assert = require('node:assert/strict')
const { DEFAULT_LIFELIKE, IDLE_MOVES, IDLE_MOVE_LABELS, normalizeLifelike, normalizeIdleMoves } = require('../src/life-settings.cjs')

test('blinking is on unless the file says it is off with a real boolean', () => {
  assert.equal(DEFAULT_LIFELIKE, true)
  assert.equal(normalizeLifelike(true), true)
  assert.equal(normalizeLifelike(false), false)
  for (const bad of [undefined, null, 0, 1, 'false', 'no', {}, []]) assert.equal(normalizeLifelike(bad), true)
})

test('random moves are off unless one of the offered intervals is stored', () => {
  for (const minutes of IDLE_MOVES) assert.equal(normalizeIdleMoves(minutes), minutes)
  for (const bad of [undefined, null, 3, -2, '5', 5.5, NaN, Infinity, {}]) assert.equal(normalizeIdleMoves(bad), 0)
})

test('every interval has a label', () => {
  assert.deepEqual(IDLE_MOVES, [0, 2, 5, 10])
  for (const minutes of IDLE_MOVES) assert.equal(typeof IDLE_MOVE_LABELS[minutes], 'string')
})
