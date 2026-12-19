// Tests for deciding whether a material colour still tints its picture (material-tint.mjs).
const test = require('node:test')
const assert = require('node:assert/strict')

const fill = (r, g, b, a = 255, n = 16) => Uint8ClampedArray.from(Array.from({ length: n }, () => [r, g, b, a]).flat())

test('a plain white picture keeps the material colour, a coloured one does not', async () => {
  const { pictureIsWhite } = await import('../src/material-tint.mjs')
  assert.equal(pictureIsWhite(fill(255, 255, 255)), true)
  assert.equal(pictureIsWhite(fill(240, 235, 238)), true)
  assert.equal(pictureIsWhite(fill(224, 172, 140)), false) // skin
  assert.equal(pictureIsWhite(fill(60, 50, 40)), false) // hair
  assert.equal(pictureIsWhite(fill(0, 0, 0, 0)), true) // fully see-through: nothing to judge
})
