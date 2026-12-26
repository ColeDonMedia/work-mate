// Tests for the wider Live2D mask layout.
const test = require('node:test')
const assert = require('node:assert')

const managerWith = count => ({
  size: 256,
  _clippingContextListForMask: Array.from({ length: count }, () => ({ _layoutBounds: {} })),
  setClippingMaskBufferSize(size) { this.size = size },
})

test('models within the library limit are left alone', async () => {
  const { widenMaskLayout } = await import('../src/live2d-masks.mjs')
  const manager = managerWith(64)
  assert.equal(widenMaskLayout(manager), false)
  assert.equal(manager.setupLayoutBounds, undefined)
  assert.equal(manager.size, 256)
  assert.equal(widenMaskLayout(undefined), false)
})

test('every mask group of a large model gets its own place', async () => {
  const { widenMaskLayout } = await import('../src/live2d-masks.mjs')
  const manager = managerWith(218)
  assert.equal(widenMaskLayout(manager), true)
  manager.setupLayoutBounds(1)
  const places = new Set()
  for (const group of manager._clippingContextListForMask) {
    const { x, y, width, height } = group._layoutBounds
    assert.ok(x >= 0 && y >= 0 && x + width <= 1.000001 && y + height <= 1.000001)
    assert.ok([0, 1, 2, 3].includes(group._layoutChannelNo))
    places.add(`${group._layoutChannelNo}:${x}:${y}`)
  }
  assert.equal(places.size, 218)
  assert.equal(manager.size, 2048)
})
