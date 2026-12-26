const test = require('node:test')
const assert = require('node:assert/strict')
const { QUALITY_LEVELS, QUALITY_ORDER, QUALITY_LABELS, normalizeQuality, qualitySettings } = require('../src/quality.cjs')

test('every level has every limit, and the levels are ordered low to high', () => {
  const keys = ['textureCap', 'antialias', 'minScale', 'displayScale', 'maxSide', 'maxPixels']
  assert.deepEqual(QUALITY_ORDER, ['low', 'normal', 'high', 'max'])
  for (const level of QUALITY_ORDER) {
    assert.deepEqual(Object.keys(QUALITY_LEVELS[level]).sort(), [...keys].sort(), level)
    assert.equal(typeof QUALITY_LABELS[level], 'string', level)
  }
  for (const key of ['textureCap', 'maxSide', 'maxPixels', 'minScale']) {
    assert.ok(QUALITY_LEVELS.low[key] <= QUALITY_LEVELS.normal[key], key)
    assert.ok(QUALITY_LEVELS.normal[key] <= QUALITY_LEVELS.high[key], key)
  }
})

test('low keeps the old plain rendering, normal and high smooth the edges', () => {
  assert.equal(QUALITY_LEVELS.low.antialias, false)
  assert.equal(QUALITY_LEVELS.low.displayScale, false)
  assert.equal(QUALITY_LEVELS.normal.antialias, true)
  assert.equal(QUALITY_LEVELS.high.antialias, true)
  // Normal keeps the picture limits the app always had.
  assert.equal(QUALITY_LEVELS.normal.maxSide, 768)
  assert.equal(QUALITY_LEVELS.normal.maxPixels, 262144)
})

test('qualitySettings returns the name and all the limits, whatever it is given', () => {
  assert.deepEqual(qualitySettings('high'), { level: 'high', ...QUALITY_LEVELS.high })
  for (const value of [undefined, null, 'ultra', '', 3, 'constructor', '__proto__', {}]) {
    assert.equal(qualitySettings(value).level, 'normal', String(value))
    assert.equal(normalizeQuality(value), 'normal', String(value))
  }
})

test('a window at the default size is drawn one picture pixel per window pixel at low and normal', async () => {
  const { bufferSize } = await import('../src/buffer-size.mjs')
  assert.deepEqual(bufferSize(330, 420, QUALITY_LEVELS.low), [330, 420])
  assert.deepEqual(bufferSize(330, 420, QUALITY_LEVELS.normal), [330, 420])
})

test('high draws more pixels than the window has; a bigger window is held to the limits', async () => {
  const { bufferSize } = await import('../src/buffer-size.mjs')
  assert.deepEqual(bufferSize(330, 420, QUALITY_LEVELS.high), [495, 630])
  for (const level of QUALITY_ORDER) {
    const limits = QUALITY_LEVELS[level]
    for (const [width, height] of [[1200, 900], [2000, 2000], [290, 300], [4000, 200]]) {
      const [w, h] = bufferSize(width, height, limits, 2)
      assert.ok(Math.max(w, h) <= limits.maxSide, `${level} ${width}x${height} side ${w}x${h}`)
      assert.ok(w * h <= limits.maxPixels, `${level} ${width}x${height} area ${w}x${h}`)
      // The shape of the picture follows the window (to within the rounding of whole pixels).
      assert.ok(Math.abs(w / h - width / height) < 0.05 * Math.max(1, width / height), `${level} ${width}x${height} ratio`)
    }
  }
})

test('a sharper display raises normal and high but not low', async () => {
  const { bufferSize, pixelScale } = await import('../src/buffer-size.mjs')
  assert.equal(pixelScale(QUALITY_LEVELS.low, 2), 1)
  assert.equal(pixelScale(QUALITY_LEVELS.normal, 2), 2)
  assert.equal(pixelScale(QUALITY_LEVELS.normal, 1), 1)
  assert.equal(pixelScale(QUALITY_LEVELS.high, 1), 1.5)
  assert.equal(pixelScale(QUALITY_LEVELS.high, 2), 2)
  assert.deepEqual(bufferSize(200, 200, QUALITY_LEVELS.low, 2), [200, 200])
  assert.deepEqual(bufferSize(200, 200, QUALITY_LEVELS.normal, 2), [400, 400])
})

test('odd inputs never give an empty or non-whole picture', async () => {
  const { bufferSize, pixelScale } = await import('../src/buffer-size.mjs')
  for (const level of QUALITY_ORDER) {
    for (const [width, height, display] of [[0, 0, 1], [-5, 10, 1], [1, 1, 0], [100, 100, NaN], [100, 100, -2], [100, 100, Infinity]]) {
      const [w, h] = bufferSize(width, height, QUALITY_LEVELS[level], display)
      assert.ok(Number.isInteger(w) && Number.isInteger(h) && w >= 1 && h >= 1, `${level} ${width}x${height} display ${display}: ${w}x${h}`)
    }
  }
  assert.equal(pixelScale(QUALITY_LEVELS.normal, 0), 1)
  assert.equal(pixelScale(QUALITY_LEVELS.normal, NaN), 1)
})

test('max keeps the biggest textures and draws the most pixels', () => {
  for (const key of ['textureCap', 'minScale', 'maxSide', 'maxPixels']) assert.ok(QUALITY_LEVELS.max[key] > QUALITY_LEVELS.high[key], key)
  assert.equal(QUALITY_LEVELS.max.textureCap, 4096)
})
