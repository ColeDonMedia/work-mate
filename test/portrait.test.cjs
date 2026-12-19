const test = require('node:test')
const assert = require('node:assert/strict')
const lib = () => import('../src/portrait.mjs')

// An RGBA image with a filled box of visible pixels.
const picture = (width, height, box) => {
  const data = new Uint8ClampedArray(width * height * 4)
  if (box) {
    for (let y = box.top; y <= box.bottom; y++) {
      for (let x = box.left; x <= box.right; x++) data[(y * width + x) * 4 + 3] = 255
    }
  }
  return data
}

test('opaqueBounds is the box around the visible pixels', async () => {
  const { opaqueBounds } = await lib()
  const box = { left: 3, top: 2, right: 6, bottom: 9 }
  assert.deepEqual(opaqueBounds(picture(12, 12, box), 12, 12), box)
})

test('opaqueBounds is null for an empty picture and ignores near-invisible pixels', async () => {
  const { opaqueBounds } = await lib()
  assert.equal(opaqueBounds(picture(8, 8, null), 8, 8), null)
  const faint = picture(8, 8, null)
  faint[(3 * 8 + 3) * 4 + 3] = 12 // at the limit, not seen
  assert.equal(opaqueBounds(faint, 8, 8), null)
  faint[(3 * 8 + 3) * 4 + 3] = 13
  assert.deepEqual(opaqueBounds(faint, 8, 8), { left: 3, top: 3, right: 3, bottom: 3 })
})

test('portraitRect cuts the head and shoulders from a tall figure, centred on it', async () => {
  const { portraitRect } = await lib()
  // A figure 100 wide and 300 tall in a 330 x 420 window.
  const bounds = { left: 115, top: 40, right: 214, bottom: 339 }
  const rect = portraitRect(bounds, 330, 420)
  assert.equal(rect.size, 126) // 42% of 300
  assert.equal(rect.x, Math.round(165 - 63))
  assert.equal(rect.y, Math.round(40 - 126 * 0.05))
  assert.ok(rect.y <= bounds.top, 'the top of the head is inside the square')
})

test('portraitRect keeps a figure that is wider than 42% of its height whole at its width', async () => {
  const { portraitRect } = await lib()
  const bounds = { left: 50, top: 10, right: 249, bottom: 410 } // 200 x 401: tall, but the width is the larger part
  assert.equal(portraitRect(bounds, 330, 420).size, 200)
})

test('portraitRect keeps a bust, an icon or a picture whole inside a square', async () => {
  const { portraitRect } = await lib()
  assert.deepEqual(portraitRect({ left: 0, top: 0, right: 99, bottom: 99 }, 100, 100), { x: 0, y: 0, size: 100 })
  // Wide: the square is as wide as the picture and centred on the figure (middle y = 40 + 60 / 2 = 70, so it starts at 70 - 100).
  assert.deepEqual(portraitRect({ left: 0, top: 40, right: 199, bottom: 99 }, 200, 140), { x: 0, y: -30, size: 200 })
  // Slightly tall (a bust, 100 x 120): the whole thing in a square as tall as it is, centred on it (middle x = 110).
  const rect = portraitRect({ left: 60, top: 20, right: 159, bottom: 139 }, 220, 160)
  assert.equal(rect.size, 120)
  assert.equal(rect.x, 50)
  assert.equal(rect.y, 20)
})

test('portraitRect falls back to the middle square when nothing is visible', async () => {
  const { portraitRect } = await lib()
  assert.deepEqual(portraitRect(null, 330, 420), { x: 0, y: 45, size: 330 })
  assert.deepEqual(portraitRect(null, 0, 0).size, 1)
})

test('a portrait is a square of the fixed size', async () => {
  const { PORTRAIT_SIZE } = await lib()
  assert.equal(PORTRAIT_SIZE, 128)
})
