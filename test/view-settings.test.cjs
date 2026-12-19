const test = require('node:test')
const assert = require('node:assert/strict')
const {
  OPACITY_LEVELS, MIN_OPACITY, normalizeOpacity, BRIGHTNESS_LEVELS, MIN_BRIGHTNESS, MAX_BRIGHTNESS, normalizeBrightness,
  CAMERA_VIEWS, normalizeCamera,
} = require('../src/view-settings.cjs')

test('opacity steps run from solid down to the lowest allowed, and each one is a valid saved value', () => {
  assert.deepEqual(OPACITY_LEVELS, [1, 0.9, 0.75, 0.5, 0.25])
  assert.equal(Math.min(...OPACITY_LEVELS), MIN_OPACITY)
  for (const level of OPACITY_LEVELS) assert.equal(normalizeOpacity(level), level)
})

test('normalizeOpacity keeps numbers in range to two places and holds the rest at the ends', () => {
  assert.equal(normalizeOpacity(0.5), 0.5)
  assert.equal(normalizeOpacity(0.333), 0.33)
  assert.equal(normalizeOpacity(0), MIN_OPACITY, 'a character can never be made invisible')
  assert.equal(normalizeOpacity(-3), MIN_OPACITY)
  assert.equal(normalizeOpacity(7), 1)
})

test('normalizeOpacity turns anything that is not a finite number into "not chosen"', () => {
  for (const bad of [undefined, null, '0.5', '', NaN, Infinity, -Infinity, {}, [], true]) assert.equal(normalizeOpacity(bad), null)
})

test('brightness presets are dim, normal and bright, normal is the model as made, and each is a valid saved value', () => {
  assert.deepEqual(BRIGHTNESS_LEVELS, [{ value: 0.7, label: 'Dim' }, { value: 1, label: 'Normal' }, { value: 1.3, label: 'Bright' }])
  for (const { value } of BRIGHTNESS_LEVELS) assert.equal(normalizeBrightness(value), value)
  assert.ok(Math.min(...BRIGHTNESS_LEVELS.map(level => level.value)) >= MIN_BRIGHTNESS)
  assert.ok(Math.max(...BRIGHTNESS_LEVELS.map(level => level.value)) <= MAX_BRIGHTNESS)
})

test('normalizeBrightness keeps numbers in range to two places and holds the rest at the ends', () => {
  assert.equal(normalizeBrightness(1.3), 1.3)
  assert.equal(normalizeBrightness(0.666), 0.67)
  assert.equal(normalizeBrightness(0), MIN_BRIGHTNESS, 'a character can never be turned black')
  assert.equal(normalizeBrightness(-3), MIN_BRIGHTNESS)
  assert.equal(normalizeBrightness(9), MAX_BRIGHTNESS, 'or blown out to white')
})

test('normalizeBrightness turns anything that is not a finite number into "not chosen"', () => {
  for (const bad of [undefined, null, '1.3', '', NaN, Infinity, -Infinity, {}, [], true]) assert.equal(normalizeBrightness(bad), null)
})

test('the camera has three views, and only those are valid saved values', () => {
  assert.deepEqual(CAMERA_VIEWS, ['full', 'waist', 'bust'])
  for (const view of CAMERA_VIEWS) assert.equal(normalizeCamera(view), view)
  for (const bad of [undefined, null, '', 'Bust', 'close', 'head', 1, true, {}, []]) assert.equal(normalizeCamera(bad), null, String(bad))
})
