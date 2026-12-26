// The drifting effects: every piece stays drawable, the falling ones fall, the hearts rise.
const test = require('node:test')
const assert = require('node:assert/strict')
const { EFFECTS, COUNTS, normalizeEffect, particle } = require('../src/effects.cjs')

test('only known effects are kept', () => {
  for (const name of EFFECTS) assert.equal(normalizeEffect(name), name)
  for (const bad of [undefined, null, '', 'rain', 3, {}]) assert.equal(normalizeEffect(bad), null)
})

test('every piece has a usable place, size and opacity at any time', () => {
  for (const kind of EFFECTS) {
    assert.equal(COUNTS[kind] >= 0, true)
    for (let index = 0; index < COUNTS[kind]; index++) {
      for (const seconds of [0, 0.5, 7.3, 1234.5, 86400]) {
        const { x, y, size, alpha, angle } = particle(kind, index, seconds)
        for (const value of [x, y, size, alpha, angle]) assert.equal(Number.isFinite(value), true, `${kind} ${index}`)
        assert.ok(x > -0.2 && x < 1.2 && y > -0.2 && y < 1.2, `${kind} ${index} is off the layer`)
        assert.ok(size > 0 && alpha >= 0 && alpha <= 1)
      }
    }
  }
})

test('snow and petals fall, hearts rise, and a restart is faded out', () => {
  for (const [kind, way] of [['snow', 1], ['petals', 1], ['hearts', -1]]) {
    for (let index = 0; index < COUNTS[kind]; index++) {
      for (let seconds = 0; seconds < 60; seconds += 0.25) {
        const before = particle(kind, index, seconds), after = particle(kind, index, seconds + 0.05)
        if ((after.y - before.y) * way < 0) assert.ok(before.alpha < 0.1 && after.alpha < 0.1, `${kind} jumps in view`)
      }
    }
  }
})
