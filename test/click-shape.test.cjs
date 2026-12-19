const test = require('node:test')
const assert = require('node:assert/strict')

const load = () => import('../src/click-shape.mjs')
const G = 8 // a small grid keeps the pictures in these tests readable

// '#' covered, anything else empty; rows separated by '/'
const picture = rows => Uint8Array.from(rows.split('/').flatMap(row => [...row].map(c => (c === '#' ? 1 : 0))))
const area = rects => rects.reduce((sum, r) => sum + r.width * r.height, 0)
const covers = (rects, x, y) => rects.some(r => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height)

test('alpha becomes a mask of cells, and thin parts survive shrinking', async () => {
  const { maskFromAlpha } = await load()
  // 16 x 16 picture, one opaque pixel at (5, 9), alpha 255; everything else transparent
  const rgba = new Uint8ClampedArray(16 * 16 * 4)
  rgba[(9 * 16 + 5) * 4 + 3] = 255
  const mask = maskFromAlpha(rgba, 16, 16, { grid: 4 })
  assert.equal(mask.reduce((a, b) => a + b, 0), 1)
  assert.equal(mask[Math.floor(9 * 4 / 16) * 4 + Math.floor(5 * 4 / 16)], 1)
})

test('faint pixels below the threshold do not count', async () => {
  const { maskFromAlpha } = await load()
  const rgba = new Uint8ClampedArray(4 * 4 * 4)
  rgba[3] = 5
  assert.equal(maskFromAlpha(rgba, 4, 4, { grid: 4, threshold: 8 }).some(Boolean), false)
  rgba[3] = 9
  assert.equal(maskFromAlpha(rgba, 4, 4, { grid: 4, threshold: 8 }).some(Boolean), true)
})

test('empty, short or zero-size image data gives an empty mask, never a crash', async () => {
  const { maskFromAlpha } = await load()
  assert.equal(maskFromAlpha(new Uint8ClampedArray(0), 0, 0, { grid: 4 }).some(Boolean), false)
  assert.equal(maskFromAlpha(new Uint8ClampedArray(10), 8, 8, { grid: 4 }).some(Boolean), false)
})

test('a cell stays set for the hold time, then lapses; the whole swing of a motion is kept', async () => {
  const { createTracker } = await load()
  const t = createTracker({ grid: 2, holdMs: 1000 })
  t.add(Uint8Array.of(1, 0, 0, 0), 0)
  t.add(Uint8Array.of(0, 1, 0, 0), 600)
  assert.deepEqual([...t.active(600)], [1, 1, 0, 0])
  assert.deepEqual([...t.active(1000)], [1, 1, 0, 0])
  assert.deepEqual([...t.active(1200)], [0, 1, 0, 0])
  assert.deepEqual([...t.active(1700)], [0, 0, 0, 0])
  t.add(Uint8Array.of(0, 0, 0, 1), 1700)
  t.clear()
  assert.deepEqual([...t.active(1700)], [0, 0, 0, 0])
})

test('growing a mask pads it without leaving the grid', async () => {
  const { growMask } = await load()
  const grown = growMask(picture('......../......../...#..../......../......../......../......../........'), G, 1, 2)
  // columns 2..4, rows 0..4
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
    assert.equal(grown[y * G + x], x >= 2 && x <= 4 && y >= 0 && y <= 4 ? 1 : 0, `${x},${y}`)
  }
  const corner = growMask(picture('#......./......../......../......../......../......../......../........'), G, 3, 3)
  assert.equal(corner[0], 1)
  assert.equal(corner.length, G * G)
})

test('the bounds of a mask: none when empty, tight otherwise', async () => {
  const { maskBounds } = await load()
  assert.equal(maskBounds(new Uint8Array(G * G), G), null)
  assert.deepEqual(maskBounds(picture('......../.#....../......../......#./......../......../......../........'), G),
    { x: 1, y: 1, width: 6, height: 3 })
})

test('rectangles cover exactly the set cells when there are few of them', async () => {
  const { maskRects } = await load()
  const mask = picture('......../..##..../..##..../.####.../.####.../..#.#.../......../........')
  const rects = maskRects(mask, G, 96)
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
    assert.equal(covers(rects, x, y), mask[y * G + x] === 1, `${x},${y}`)
  }
  assert.equal(area(rects), mask.reduce((a, b) => a + b, 0))
})

test('rows that repeat are merged into one rectangle', async () => {
  const { maskRects } = await load()
  const rects = maskRects(picture('......../.####.../.####.../.####.../......../......../......../........'), G, 96)
  assert.deepEqual(rects, [{ x: 1, y: 1, width: 4, height: 3 }])
})

test('a hollow shape keeps its hole', async () => {
  const { maskRects } = await load()
  const mask = picture('......../.####.../.#..#.../.#..#.../.####.../......../......../........')
  const rects = maskRects(mask, G, 96)
  assert.equal(covers(rects, 2, 2), false)
  assert.equal(covers(rects, 1, 2), true)
  assert.equal(covers(rects, 4, 3), true)
})

test('a single column and single set cells work', async () => {
  const { maskRects } = await load()
  assert.deepEqual(maskRects(picture('...#..../...#..../...#..../...#..../......../......../......../........'), G, 96),
    [{ x: 3, y: 0, width: 1, height: 4 }])
  assert.deepEqual(maskRects(picture('......../......../......../......../....#.../......../......../........'), G, 96),
    [{ x: 4, y: 4, width: 1, height: 1 }])
  assert.deepEqual(maskRects(new Uint8Array(G * G), G, 96), [])
})

test('a busy outline is merged until it fits the limit, and still covers every set cell', async () => {
  const { maskRects } = await load()
  // a checkerboard needs many rectangles
  const mask = new Uint8Array(G * G)
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) mask[y * G + x] = (x + y) % 2 === 0 ? 1 : 0
  const exact = maskRects(mask, G, 1000)
  assert.ok(exact.length > 8)
  const limited = maskRects(mask, G, 8)
  assert.ok(limited.length <= 8)
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
    if (mask[y * G + x]) assert.equal(covers(limited, x, y), true, `${x},${y}`)
  }
  // an impossible limit falls back to one box that still covers everything
  const one = maskRects(mask, G, 1)
  assert.equal(one.length, 1)
  assert.deepEqual(one[0], { x: 0, y: 0, width: G, height: G })
})

test('cells are placed onto the part of the window the picture occupies', async () => {
  const { placeRects } = await load()
  assert.deepEqual(placeRects([{ x: 2, y: 4, width: 2, height: 1 }], 8, { left: 100, top: 40, width: 80, height: 160 }),
    [{ x: 120, y: 120, width: 20, height: 20 }])
})

test('rectangles are rounded outward and clipped to the window', async () => {
  const { clampRects } = await load()
  assert.deepEqual(clampRects([{ x: 10.4, y: 5.6, width: 20.2, height: 3 }], 100, 100), [{ x: 10, y: 5, width: 21, height: 4 }])
  assert.deepEqual(clampRects([{ x: -30, y: -30, width: 50, height: 50 }], 100, 100), [{ x: 0, y: 0, width: 20, height: 20 }])
  assert.deepEqual(clampRects([{ x: 90, y: 90, width: 50, height: 50 }], 100, 100), [{ x: 90, y: 90, width: 10, height: 10 }])
  // outside, empty and non-finite rectangles are dropped
  assert.deepEqual(clampRects([
    { x: 200, y: 0, width: 5, height: 5 }, { x: 0, y: 0, width: 0, height: 5 },
    { x: NaN, y: 0, width: 5, height: 5 }, { x: 0, y: 0, width: Infinity, height: 5 }, null, undefined,
  ], 100, 100), [])
})

test('the window edge ring is a frame that never overlaps itself and fits tiny windows', async () => {
  const { edgeRects, inRects } = await load()
  const ring = edgeRects(100, 60, 8)
  assert.equal(area(ring), 100 * 60 - 84 * 44)
  assert.equal(inRects(ring, 0, 0), true)
  assert.equal(inRects(ring, 50, 30), false)
  assert.equal(inRects(ring, 99, 59), true)
  assert.equal(area(edgeRects(10, 10, 8)), 100) // a window too small for a frame is all frame
  assert.ok(edgeRects(1, 1, 8).every(r => r.width >= 0 && r.height >= 0))
})

test('rect lists compare by value', async () => {
  const { sameRects } = await load()
  const a = [{ x: 1, y: 2, width: 3, height: 4 }]
  assert.equal(sameRects(a, [{ x: 1, y: 2, width: 3, height: 4 }]), true)
  assert.equal(sameRects(a, [{ x: 1, y: 2, width: 3, height: 5 }]), false)
  assert.equal(sameRects(a, []), false)
})

test('the window shape: none for the whole-window mode', async () => {
  const { shapeFor } = await load()
  const base = { mask: picture('......../.####.../.####.../.####.../......../......../......../........'), grid: G, width: 200, height: 200,
    content: { left: 0, top: 0, width: 200, height: 200 }, padPx: 0, edge: 4 }
  assert.equal(shapeFor({ ...base, mode: 'window' }), null)
  assert.equal(shapeFor({ ...base, mode: 'nonsense' }), null)
  assert.equal(shapeFor({ ...base, mode: undefined }), null)
})

test('the window shape: engaged means the whole window is live', async () => {
  const { shapeFor } = await load()
  const out = shapeFor({ mode: 'outline', engaged: true, mask: new Uint8Array(G * G), grid: G, width: 300, height: 400,
    content: { left: 0, top: 0, width: 300, height: 400 } })
  assert.deepEqual(out, [{ x: 0, y: 0, width: 300, height: 400 }])
})

test('the window shape: no picture to go by means nothing is clipped', async () => {
  const { shapeFor } = await load()
  const common = { mode: 'outline', engaged: false, grid: G, width: 300, height: 400 }
  assert.equal(shapeFor({ ...common, mask: new Uint8Array(G * G), content: { left: 0, top: 0, width: 300, height: 400 } }), null)
  assert.equal(shapeFor({ ...common, mask: null, content: { left: 0, top: 0, width: 300, height: 400 } }), null)
  assert.equal(shapeFor({ ...common, mask: picture('#......./......../......../......../......../......../......../........'), content: null }), null)
  assert.equal(shapeFor({ ...common, width: 0, mask: picture('#......./......../......../......../......../......../......../........'), content: { left: 0, top: 0, width: 300, height: 400 } }), null)
})

test('the window shape: box mode is one rectangle plus the edge ring and extras', async () => {
  const { shapeFor, inRects } = await load()
  const mask = picture('......../.#....../......../......../......../......../.....#../........')
  const shape = shapeFor({ mode: 'box', engaged: false, mask, grid: G, width: 160, height: 160, padPx: 0, edge: 4,
    content: { left: 0, top: 0, width: 160, height: 160 }, ui: [{ x: 60, y: 140, width: 40, height: 10 }] })
  assert.equal(inRects(shape, 25, 25), true)   // the first covered cell
  assert.equal(inRects(shape, 110, 130), true) // the last covered cell
  assert.equal(inRects(shape, 80, 80), true)   // inside the box between them
  assert.equal(inRects(shape, 140, 30), false) // outside the box, away from the ring
  assert.equal(inRects(shape, 80, 144), true)  // the extra rectangle (a message)
  assert.equal(inRects(shape, 2, 80), true)    // the edge ring
})

test('the window shape: outline mode follows the picture and leaves the gaps open', async () => {
  const { shapeFor, inRects } = await load()
  const mask = picture('......../.#....#./.#....#./.#....#./......../......../......../........')
  const shape = shapeFor({ mode: 'outline', engaged: false, mask, grid: G, width: 160, height: 160, padPx: 0, edge: 4,
    content: { left: 0, top: 0, width: 160, height: 160 } })
  assert.equal(inRects(shape, 30, 50), true)
  assert.equal(inRects(shape, 130, 50), true)
  assert.equal(inRects(shape, 80, 50), false) // the gap between the two columns
  assert.equal(inRects(shape, 80, 150), false)
  assert.ok(shape.length <= 20)
})

test('the window shape is padded so a thin limb is easy to hit', async () => {
  const { shapeFor, inRects } = await load()
  const mask = picture('......../......../......../...#..../......../......../......../........')
  const shape = shapeFor({ mode: 'outline', engaged: false, mask, grid: G, width: 160, height: 160, padPx: 20, edge: 2,
    content: { left: 0, top: 0, width: 160, height: 160 } })
  assert.equal(inRects(shape, 70, 70), true)   // one cell (20 px) away
  assert.equal(inRects(shape, 10, 10), false)
})

test('the window shape never extends outside the window', async () => {
  const { shapeFor } = await load()
  const mask = picture('#......#/......../......../......../......../......../......../#......#')
  const shape = shapeFor({ mode: 'outline', engaged: false, mask, grid: G, width: 100, height: 100, padPx: 30, edge: 4,
    content: { left: -50, top: -50, width: 200, height: 200 } })
  for (const r of shape) {
    assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.width <= 100 && r.y + r.height <= 100, JSON.stringify(r))
  }
})

test('the picture rectangle inside a fit-to-box element (object-fit: contain)', async () => {
  const { containRect } = await load()
  // a wide box holding a tall picture: pillarboxed
  assert.deepEqual(containRect({ left: 0, top: 0, width: 400, height: 200 }, 100, 200), { left: 150, top: 0, width: 100, height: 200 })
  // a tall box holding a wide picture: letterboxed
  assert.deepEqual(containRect({ left: 10, top: 20, width: 100, height: 300 }, 200, 100), { left: 10, top: 145, width: 100, height: 50 })
  assert.equal(containRect({ left: 0, top: 0, width: 0, height: 10 }, 5, 5), null)
  assert.equal(containRect({ left: 0, top: 0, width: 10, height: 10 }, 0, 5), null)
})
