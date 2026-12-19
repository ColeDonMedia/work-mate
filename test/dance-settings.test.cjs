const test = require('node:test')
const assert = require('node:assert/strict')
const { normalizeDance, danceMenu, DEFAULT_DANCE, DANCE_SPEEDS, DANCE_LOOPS, DANCE_MODES } = require('../src/dance-settings.cjs')

test('missing or damaged settings fall back to the defaults', () => {
  for (const value of [undefined, null, 5, 'fast', [], {}, { speed: '2', mode: 'random', loops: 4, music: 'yes' }, { speed: NaN, loops: Infinity }]) {
    assert.deepEqual(normalizeDance(value), DEFAULT_DANCE, JSON.stringify(value))
  }
})

test('valid values are kept, and each setting is checked on its own', () => {
  assert.deepEqual(normalizeDance({ speed: 1.5, mode: 'shuffle', loops: 5, music: false }), { speed: 1.5, mode: 'shuffle', loops: 5, music: false })
  assert.deepEqual(normalizeDance({ speed: 2, mode: 'bogus' }), { speed: 2, mode: 'single', loops: 1, music: true })
  for (const speed of DANCE_SPEEDS) assert.equal(normalizeDance({ speed }).speed, speed)
  for (const loops of DANCE_LOOPS) assert.equal(normalizeDance({ loops }).loops, loops)
  for (const mode of DANCE_MODES) assert.equal(normalizeDance({ mode }).mode, mode)
})

test('normalizing twice changes nothing', () => {
  const once = normalizeDance({ speed: 0.75, mode: 'order', loops: 3, music: false })
  assert.deepEqual(normalizeDance(once), once)
})

test('the Dance menu offers speed, playlist, loops and music, with the current choices ticked', () => {
  const calls = []
  const items = danceMenu({ speed: 1.25, mode: 'order', loops: 3, music: true }, patch => calls.push(patch))
  assert.deepEqual(items.map(item => item.label), ['Speed', 'Playlist', 'Loops per clip', 'Dance music'])
  const ticked = item => item.submenu.filter(entry => entry.checked).map(entry => entry.label)
  assert.deepEqual(ticked(items[0]), ['1.25×'])
  assert.deepEqual(ticked(items[1]), ['Play clips in order'])
  assert.deepEqual(ticked(items[2]), ['3 loops'])
  assert.equal(items[3].type, 'checkbox')
  assert.equal(items[3].checked, true)
  assert.deepEqual(items[0].submenu.map(entry => entry.label), ['0.5×', '0.75×', 'Normal (1×)', '1.25×', '1.5×', '2×'])
  assert.deepEqual(items[1].submenu.map(entry => entry.label), ['Repeat one clip', 'Play clips in order', 'Shuffle clips'])
  assert.ok(items.every(item => item.submenu ? item.submenu.every(entry => entry.type === 'radio') : true))

  items[0].submenu[5].click()
  items[1].submenu[2].click()
  items[2].submenu[4].click()
  items[3].click()
  assert.deepEqual(calls, [{ speed: 2 }, { mode: 'shuffle' }, { loops: 10 }, { music: false }])
})

test('loops per clip is greyed out while one clip repeats', () => {
  assert.equal(danceMenu({ mode: 'single' }, () => {})[2].enabled, false)
  assert.equal(danceMenu({ mode: 'order' }, () => {})[2].enabled, true)
  assert.equal(danceMenu({ mode: 'shuffle' }, () => {})[2].enabled, true)
  assert.equal(danceMenu(undefined, () => {})[2].enabled, false)
})
