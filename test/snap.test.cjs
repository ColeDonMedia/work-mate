const test = require('node:test')
const assert = require('node:assert/strict')
const { SNAP_DISTANCE, normalizeEdgeSnap, snapBounds } = require('../src/snap.cjs')

const area = { x: 0, y: 0, width: 1920, height: 1040 } // a 1080p screen with a 40px taskbar at the bottom
const win = (x, y, width = 330, height = 420) => ({ x, y, width, height })

test('edge snapping is off unless it is exactly true', () => {
  assert.equal(normalizeEdgeSnap(true), true)
  for (const other of [false, undefined, null, 1, 'true', 'on', {}, []]) assert.equal(normalizeEdgeSnap(other), false)
})

test('a window within the snap distance of the left or top edge jumps onto it', () => {
  assert.deepEqual(snapBounds(win(SNAP_DISTANCE, 300), area), win(0, 300))
  assert.deepEqual(snapBounds(win(300, SNAP_DISTANCE), area), win(300, 0))
  assert.deepEqual(snapBounds(win(5, 7), area), win(0, 0), 'a corner snaps on both axes')
  assert.deepEqual(snapBounds(win(-9, 300), area), win(0, 300), 'a window slightly past the edge is pulled back onto it')
})

test('a window one step further than the snap distance is left where it is', () => {
  assert.deepEqual(snapBounds(win(SNAP_DISTANCE + 1, 300), area), win(SNAP_DISTANCE + 1, 300))
  assert.deepEqual(snapBounds(win(300, SNAP_DISTANCE + 1), area), win(300, SNAP_DISTANCE + 1))
})

test('the right and bottom edges snap by the window\'s far side, and the size never changes', () => {
  const nearRight = win(area.width - 330 - 10, 300)
  assert.deepEqual(snapBounds(nearRight, area), win(area.width - 330, 300))
  const nearBottom = win(300, area.height - 420 + 12)
  assert.deepEqual(snapBounds(nearBottom, area), win(300, area.height - 420))
  const corner = win(area.width - 330 - 3, area.height - 420 - 3, 330, 420)
  const snapped = snapBounds(corner, area)
  assert.deepEqual(snapped, win(area.width - 330, area.height - 420))
  assert.equal(snapped.width, 330)
  assert.equal(snapped.height, 420)
})

test('the work area is used, so a taskbar or a second display\'s offset is respected', () => {
  const taskbarOnTop = { x: 0, y: 40, width: 1920, height: 1040 }
  assert.deepEqual(snapBounds(win(300, 50), taskbarOnTop), win(300, 40), 'snaps to the work area top, not the screen top')
  const leftScreen = { x: -1920, y: 0, width: 1920, height: 1040 }
  assert.deepEqual(snapBounds(win(-1920 + 8, 300), leftScreen), win(-1920, 300), 'negative coordinates')
})

test('when both edges are in range the nearer one wins', () => {
  const narrow = { x: 0, y: 0, width: 340, height: 1040 }
  assert.deepEqual(snapBounds(win(4, 300, 330), narrow), win(0, 300, 330), 'left is 4 away, right is 6 away')
  assert.deepEqual(snapBounds(win(10, 300, 330), narrow), win(10, 300, 330), 'the right edge is 0 away and the left 10, so it stays on the right edge')
  assert.deepEqual(snapBounds(win(7, 300, 330), narrow), win(10, 300, 330), 'right is 3 away and left 7: the right edge wins')
})

test('a window larger than the work area on one axis is not snapped on that axis', () => {
  const wide = win(3, 300, 2000, 420)
  assert.deepEqual(snapBounds(wide, area), win(3, 300, 2000, 420))
  const tall = win(300, 4, 330, 1200)
  assert.deepEqual(snapBounds(tall, area), win(300, 4, 330, 1200))
})

test('an edge another display continues past is not an edge to stop at, so the window can still cross over', () => {
  const rightDisplay = { x: 1920, y: 0, width: 1920, height: 1040 }
  const nearSeam = win(area.width - 330 - 6, 300)
  assert.deepEqual(snapBounds(nearSeam, area, [rightDisplay]), nearSeam, 'the right edge is a seam')
  assert.deepEqual(snapBounds(win(5, 300), area, [rightDisplay]), win(0, 300), 'the left edge is still a screen edge')
  assert.deepEqual(snapBounds(win(300, area.height - 420 - 5), area, [rightDisplay]), win(300, area.height - 420), 'so is the bottom')
})

test('a display that only touches the edge somewhere else does not count as beside the window', () => {
  const rightDisplayLower = { x: 1920, y: 1200, width: 1920, height: 600 }
  const nearRight = win(area.width - 330 - 6, 300)
  assert.deepEqual(snapBounds(nearRight, area, [rightDisplayLower]), win(area.width - 330, 300))
})

test('displays above and below make the top and bottom seams', () => {
  const above = { x: 0, y: -1040, width: 1920, height: 1040 }
  assert.deepEqual(snapBounds(win(300, 6), area, [above]), win(300, 6), 'top is a seam')
  const below = { x: 0, y: 1040, width: 1920, height: 1040 }
  const nearBottom = win(300, area.height - 420 - 6)
  assert.deepEqual(snapBounds(nearBottom, area, [below]), nearBottom, 'bottom is a seam')
})

test('numbers that are not finite leave the window alone', () => {
  const bad = { x: NaN, y: 5, width: 330, height: 420 }
  assert.equal(snapBounds(bad, area), bad)
  assert.deepEqual(snapBounds(win(5, 5), { x: 0, y: 0, width: Infinity, height: 100 }), win(5, 5))
  assert.equal(snapBounds(undefined, area), undefined)
  assert.deepEqual(snapBounds(win(5, 300), area, [null, { x: 'a' }, undefined]), win(0, 300), 'unusable neighbours are ignored')
})

test('the result is a new object and the input is untouched', () => {
  const input = win(4, 4)
  const out = snapBounds(input, area)
  assert.notEqual(out, input)
  assert.deepEqual(input, win(4, 4))
})
