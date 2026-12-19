const test = require('node:test')
const assert = require('node:assert/strict')
const { CLICK_AREAS, DEFAULT_CLICK_AREA, normalizeClickArea, clickAreaAvailable } = require('../src/click-area.cjs')

test('a known click area is kept, anything else falls back to the whole window', () => {
  for (const area of CLICK_AREAS) assert.equal(normalizeClickArea(area), area)
  for (const bad of [undefined, null, '', 'Box', 'everything', 3, {}, [], true]) {
    assert.equal(normalizeClickArea(bad), DEFAULT_CLICK_AREA, String(bad))
  }
  assert.equal(DEFAULT_CLICK_AREA, 'window')
})

test('the shaped areas need a way to bring the character back', () => {
  assert.equal(clickAreaAvailable('window', false), true)
  assert.equal(clickAreaAvailable('box', false), false)
  assert.equal(clickAreaAvailable('outline', false), false)
  assert.equal(clickAreaAvailable('box', true), true)
  assert.equal(clickAreaAvailable('outline', true), true)
})
