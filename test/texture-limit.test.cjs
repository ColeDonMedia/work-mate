const test = require('node:test')
const assert = require('node:assert/strict')
const { normalizeQuality, qualitySettings, QUALITY_LEVELS } = require('../src/quality.cjs')
const { memoryNotice } = require('../src/memory.cjs')

const GB = 1024 ** 3

test('a texture over the cap shrinks and keeps its shape', async () => {
  const { fitTexture } = await import('../src/texture-limit.mjs')
  assert.deepEqual(fitTexture(8192, 8192, 2048), { width: 2048, height: 2048, changed: true })
  assert.deepEqual(fitTexture(2048, 1024, 1024), { width: 1024, height: 512, changed: true })
  assert.deepEqual(fitTexture(1000, 3000, 1024), { width: 341, height: 1024, changed: true })
})

test('a texture that already fits is left alone, and nothing is enlarged', async () => {
  const { fitTexture } = await import('../src/texture-limit.mjs')
  assert.deepEqual(fitTexture(512, 512, 1024), { width: 512, height: 512, changed: false })
  assert.deepEqual(fitTexture(1024, 1024, 1024), { width: 1024, height: 1024, changed: false })
  assert.equal(fitTexture(64, 32, 2048).changed, false)
})

test('a cap of zero or nonsense means no limit', async () => {
  const { fitTexture } = await import('../src/texture-limit.mjs')
  for (const cap of [0, -5, NaN, undefined, null, 'big']) {
    assert.equal(fitTexture(4096, 4096, cap).changed, false, String(cap))
    assert.equal(fitTexture(4096, 4096, cap).width, 4096, String(cap))
  }
})

test('degenerate sizes never produce zero', async () => {
  const { fitTexture } = await import('../src/texture-limit.mjs')
  assert.deepEqual(fitTexture(10000, 1, 1024), { width: 1024, height: 1, changed: true })
  assert.deepEqual(fitTexture(0, 0, 1024), { width: 1, height: 1, changed: false })
  assert.deepEqual(fitTexture(NaN, 5, 1024), { width: 1, height: 5, changed: false })
})

test('texture memory counts four bytes a pixel and a third more for mipmaps', async () => {
  const { textureBytes } = await import('../src/texture-limit.mjs')
  assert.equal(textureBytes(1024, 1024), Math.round(1024 * 1024 * 4 * 4 / 3))
  assert.equal(textureBytes(8192, 8192), Math.round(8192 * 8192 * 4 * 4 / 3)) // about 341 MiB
  assert.equal(textureBytes(-1, 100), 0)
})

test('quality falls back to normal for anything unknown', () => {
  for (const value of ['low', 'normal', 'high']) assert.equal(normalizeQuality(value), value)
  for (const value of [undefined, null, 'ultra', '', 3, 'toString', '__proto__', {}]) {
    assert.equal(normalizeQuality(value), 'normal', String(value))
  }
  assert.equal(qualitySettings('low').textureCap, 512)
  assert.equal(qualitySettings('nonsense').level, 'normal')
  assert.ok(QUALITY_LEVELS.low.textureCap < QUALITY_LEVELS.normal.textureCap)
  assert.ok(QUALITY_LEVELS.normal.textureCap < QUALITY_LEVELS.high.textureCap)
})

test('plenty of free memory gives no warning', () => {
  assert.equal(memoryNotice({ appBytes: 2 * GB, freeBytes: 8 * GB, totalBytes: 16 * GB, characters: 3 }), null)
})

test('low free memory warns, naming the amounts and the way out', () => {
  const text = memoryNotice({ appBytes: 3.2 * GB, freeBytes: 1.1 * GB, totalBytes: 16 * GB, characters: 4 })
  assert.match(text, /1\.1 GB free/)
  assert.match(text, /4 characters use about 3\.2 GB/)
  assert.match(text, /Closing a character/)
})

test('one character is described in the singular, and a small share of a large machine warns', () => {
  const single = memoryNotice({ appBytes: 1 * GB, freeBytes: 1 * GB, totalBytes: 8 * GB, characters: 1 })
  assert.match(single, /Work Mate uses about 1\.0 GB/)
  // 3 GB is above the fixed floor but under a tenth of a 64 GB machine.
  assert.ok(memoryNotice({ appBytes: 1 * GB, freeBytes: 3 * GB, totalBytes: 64 * GB, characters: 2 }))
})

test('no warning when other programs are the cause, and no advice that would not help', () => {
  // Little free memory, but Work Mate holds under 1 GB: closing a character would change nothing.
  assert.equal(memoryNotice({ appBytes: 0.3 * GB, freeBytes: 0.9 * GB, totalBytes: 16 * GB, characters: 1 }), null)
  const single = memoryNotice({ appBytes: 1.1 * GB, freeBytes: 0.9 * GB, totalBytes: 16 * GB, characters: 1 })
  assert.doesNotMatch(single, /Closing a character/)
})

test('unusable numbers give no warning rather than a wrong one', () => {
  for (const bad of [
    { appBytes: NaN, freeBytes: GB, totalBytes: 8 * GB },
    { appBytes: GB, freeBytes: -1, totalBytes: 8 * GB },
    { appBytes: GB, freeBytes: GB, totalBytes: 0 },
    {},
  ]) assert.equal(memoryNotice(bad), null)
})
