// Tests for the photo-style look (look.mjs) and that the main process's list of presets and ranges stays equal to it.
const test = require('node:test')
const assert = require('node:assert/strict')
const lib = () => import('../src/look.mjs')
const settings = require('../src/view-settings.cjs')

test('a neutral look makes no filter, and brightness alone is exactly brightness(x)', async () => {
  const { lookFilter, NEUTRAL_LOOK } = await lib()
  assert.equal(lookFilter(NEUTRAL_LOOK), '')
  assert.equal(lookFilter({ brightness: 1.3 }), 'brightness(1.3)')
  assert.equal(lookFilter({ contrast: 1.2, vibrance: 0, warmth: 0.5 }), 'contrast(1.2) saturate(0) url(#look-warmth)')
})

test('damaged or out-of-range input becomes a clean look', async () => {
  const { normalizeLook } = await lib()
  assert.deepEqual(normalizeLook({ brightness: 9, contrast: -3, vibrance: NaN, warmth: 'hot' }), { brightness: 1.5, contrast: 0.5, vibrance: 1, warmth: 0 })
  for (const bad of [undefined, null, 'x', 5, []]) assert.deepEqual(normalizeLook(bad), { brightness: 1, contrast: 1, vibrance: 1, warmth: 0 })
})

test('every preset is a valid look, is found again by name, and Warm is warmer than Cool', async () => {
  const { LOOK_PRESETS, presetLook, presetNameOf, normalizeLook, LOOK_RANGES } = await lib()
  for (const name of Object.keys(LOOK_PRESETS)) {
    const look = presetLook(name)
    assert.deepEqual(look, normalizeLook(look), name + ' stays inside the ranges')
    assert.equal(presetNameOf(look), name)
  }
  assert.ok(presetLook('warm').warmth > 0 && presetLook('cool').warmth < 0)
  assert.equal(presetLook('mono').vibrance, 0)
  assert.equal(presetNameOf({ ...presetLook('warm'), contrast: 1.2 }), null, 'a changed slider means a custom look')
  assert.equal(presetLook('nope'), null)
  assert.ok(LOOK_RANGES.warmth[0] === -1)
})

test('warmth raises red and lowers blue; cool does the reverse; zero changes nothing', async () => {
  const { warmthSlopes } = await lib()
  assert.deepEqual(warmthSlopes(0), { red: 1, blue: 1 })
  assert.ok(warmthSlopes(1).red > 1 && warmthSlopes(1).blue < 1)
  assert.ok(warmthSlopes(-1).red < 1 && warmthSlopes(-1).blue > 1)
})

test('the main process knows the same preset names and ranges as the page', async () => {
  const { LOOK_PRESETS, LOOK_RANGES } = await lib()
  assert.deepEqual(settings.LOOK_PRESETS.map(item => item.value), Object.keys(LOOK_PRESETS))
  for (const key of ['contrast', 'vibrance', 'warmth']) assert.deepEqual(settings.LOOK_RANGES[key], LOOK_RANGES[key])
})

test('saved look preferences are cleaned: bad names and numbers drop out, nothing usable means null', () => {
  const { normalizeLookPrefs } = settings
  assert.equal(normalizeLookPrefs(undefined), null)
  assert.equal(normalizeLookPrefs({ preset: 'bogus', contrast: 'x' }), null)
  assert.deepEqual(normalizeLookPrefs({ preset: 'warm', warmth: 5, contrast: 1.234 }), { preset: 'warm', contrast: 1.23, vibrance: 1, warmth: 1 })
})
