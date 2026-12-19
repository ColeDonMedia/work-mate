const test = require('node:test')
const assert = require('node:assert/strict')

const lib = () => import('../src/framing.mjs')
const near = (actual, expected, message, tolerance = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: ${actual} is not ${expected}`)

// A person-sized model: 1.8 tall, 1 wide, 0.4 deep, with the head bone at 1.58.
const BOX = { min: { x: -0.5, y: 0, z: -0.2 }, max: { x: 0.5, y: 1.8, z: 0.2 } }
const HEAD = { x: 0.02, y: 1.58, z: 0.01 }

test('only the three named framings are valid; anything else means "not chosen"', async () => {
  const { FRAMINGS, normalizeFraming } = await lib()
  assert.deepEqual(FRAMINGS, ['full', 'waist', 'bust'])
  assert.equal(normalizeFraming('full'), 'full')
  assert.equal(normalizeFraming('waist'), 'waist')
  assert.equal(normalizeFraming('bust'), 'bust')
  for (const bad of [undefined, null, '', 'Bust', 'close', 1, {}, []]) assert.equal(normalizeFraming(bad), null, String(bad))
})

test('the bust frame is centred on the head and runs from just above it to a little over a head below the neck', async () => {
  const { bustFrame } = await lib()
  const frame = bustFrame(BOX, HEAD)
  const headSize = 1.8 - 1.58
  const upper = 1.8 + 0.1 * headSize, lower = 1.58 - 1.1 * headSize
  near(frame.center.y, (upper + lower) / 2, 'centre height')
  near(frame.center.y, 1.58, 'which is the head bone itself')
  near(frame.radius, (upper - lower) / 2, 'radius')
  near(frame.center.x, 0.02, 'it looks at the head, not the middle of the box')
  near(frame.center.z, 0.01, 'and at the head front to back')
  assert.ok(frame.radius < 0.3, 'a small slice of a 1.8 tall model')
})

test('without a usable head bone the head is a fixed share of the height and the box middle is used sideways', async () => {
  const { bustFrame } = await lib()
  const fallback = bustFrame(BOX, null)
  const headSize = 0.13 * 1.8
  near(fallback.center.x, 0, 'box middle across')
  near(fallback.center.z, 0, 'box middle front to back')
  near(fallback.center.y, 1.8 - headSize, 'the frame is centred where the head bone would be')
  near(fallback.radius, 1.1 * headSize, 'and is 1.1 heads each way')
  // A bone that is missing, not a number, above the model or in its legs is not trusted either.
  for (const head of [undefined, { x: 0, y: NaN, z: 0 }, { x: NaN, y: 1.5, z: 0 }, { x: 0, y: 2.5, z: 0 }, { x: 0, y: 1.8, z: 0 }, { x: 0, y: 0.4, z: 0 }]) {
    assert.deepEqual(bustFrame(BOX, head), fallback, JSON.stringify(head))
  }
})

test('the bust window never reaches below the model', async () => {
  const { bustFrame } = await lib()
  // A head bone just over half way up (0.92 of 1.8): 1.1 head sizes below it would pass the feet.
  const frame = bustFrame(BOX, { x: 0, y: 0.92, z: 0 })
  const bottom = frame.center.y - frame.radius
  near(bottom, 0, 'the lower edge stops at the feet')
})

test('the full-body placement is the same as before the camera presets existed', async () => {
  const { placement } = await lib()
  const fov = 30
  for (const [radius, aspect] of [[0.9, 1], [1.2, 0.97], [2, 0.5], [0.4, 2.2]]) {
    const halfFov = fov * Math.PI / 360
    const halfHorizontalFov = Math.atan(Math.tan(halfFov) * aspect)
    const distance = 1.05 * radius / Math.sin(Math.min(halfFov, halfHorizontalFov))
    const was = { distance, near: Math.max(0.0001, distance - 2 * radius), far: distance + 3 * radius }
    const now = placement({ radius }, radius, fov, aspect)
    near(now.distance, was.distance, 'distance')
    near(now.near, was.near, 'near plane')
    near(now.far, was.far, 'far plane')
  }
})

test('a bust sits much closer, and its near plane stays clear of an arm held out toward the camera', async () => {
  const { bustFrame, placement } = await lib()
  const full = placement({ radius: 1 }, 1, 30, 1)
  const bust = placement(bustFrame(BOX, HEAD), 1, 30, 1)
  assert.ok(bust.distance < full.distance / 2, 'closer: less than half the distance, even with room kept for a waving arm')
  near(bust.near, 0.1 * bust.distance, 'the near plane is a tenth of the way, not the tiny frame radius')
  assert.ok(bust.near > 0.0001)
  assert.ok(bust.near < bust.distance - 0.5, 'half the model\'s radius in front of the head is still drawn')
  near(bust.far, bust.distance + 3, 'the far plane still reaches past the whole model')
})

test('a narrow window is limited by its width, so the camera backs off', async () => {
  const { placement } = await lib()
  const wide = placement({ radius: 1 }, 1, 30, 1.5)
  const narrow = placement({ radius: 1 }, 1, 30, 0.5)
  assert.ok(narrow.distance > wide.distance)
})

test('turns wrap to half a turn either way and ignore anything that is not a number', async () => {
  const { wrapTurn, TURN_STEP, TURN_PER_PIXEL } = await lib()
  near(wrapTurn(0.3), 0.3, 'a small turn is kept')
  near(wrapTurn(-0.3), -0.3, 'either way')
  near(wrapTurn(3 * Math.PI / 2), -Math.PI / 2, 'three quarters round is a quarter back')
  near(wrapTurn(-3 * Math.PI / 2), Math.PI / 2, 'and the other way')
  near(wrapTurn(2 * Math.PI), 0, 'a full turn is none')
  for (const bad of [NaN, Infinity, undefined, null, '1']) assert.equal(wrapTurn(bad), 0, String(bad))
  let turn = 0
  for (let i = 0; i < 12; i++) turn = wrapTurn(turn + TURN_STEP)
  near(turn, 0, 'twelve menu steps go all the way round', 1e-9)
  near(157 * TURN_PER_PIXEL, Math.PI / 2, 'about 157 pixels of drag is a quarter turn', 0.01)
})

test('turning about a pivot keeps distances to it and moves the front toward the right', async () => {
  const { turnAbout } = await lib()
  const pivot = { x: 0.3, z: -0.2 }
  const back = turnAbout({ x: 1.3, z: -0.2 }, pivot, 0)
  near(back.x, 1.3, 'no turn leaves the origin where it was')
  near(back.z, -0.2, 'both ways')
  // A point straight ahead of the pivot (+z) turns toward +x, as the model's front does for a positive turn.
  const ahead = turnAbout({ x: 0.3, z: 0.8 }, pivot, Math.PI / 2)
  near(ahead.x, 1.3, 'a quarter turn puts the front on the right')
  near(ahead.z, -0.2, 'at the pivot\'s depth')
  for (const angle of [0.4, 1.3, -2.2, 3]) {
    const moved = turnAbout({ x: 0.9, z: 0.5 }, pivot, angle)
    near(Math.hypot(moved.x - pivot.x, moved.z - pivot.z), Math.hypot(0.6, 0.7), 'distance to the pivot at ' + angle)
  }
  const whole = turnAbout({ x: 0.9, z: 0.5 }, pivot, 2 * Math.PI)
  near(whole.x, 0.9, 'a full turn comes home')
  near(whole.z, 0.5, 'in depth too')
})

const HIPS = { x: 0, y: 0.95, z: 0 }

test('the waist frame runs from just above the head down to the hips and looks at the head sideways', async () => {
  const { waistFrame } = await lib()
  const frame = waistFrame(BOX, HIPS, HEAD)
  const upper = 1.8 + 0.1 * (1.8 - 1.58), lower = 0.95
  near(frame.center.y, (upper + lower) / 2, 'centre height')
  near(frame.radius, (upper - lower) / 2, 'radius')
  near(frame.center.x, 0.02, 'sideways it follows the head')
})

test('the waist frame sits between the full view and the head-and-shoulders view', async () => {
  const { waistFrame, bustFrame } = await lib()
  const waist = waistFrame(BOX, HIPS, HEAD), bust = bustFrame(BOX, HEAD)
  assert.ok(waist.radius > bust.radius, 'wider than the bust')
  assert.ok(waist.radius < 0.9, 'tighter than the whole 1.8 tall model')
  assert.ok(waist.center.y < bust.center.y, 'and centred lower')
})

test('without a trusted hips bone the waist is half the height', async () => {
  const { waistFrame } = await lib()
  const fallback = waistFrame(BOX, null, HEAD)
  near(fallback.center.y, (1.8 + 0.1 * 0.22 + 0.9) / 2, 'centre with the waist at half height')
  for (const hips of [undefined, { x: 0, y: NaN, z: 0 }, { x: 0, y: 0.1, z: 0 }, { x: 0, y: 1.5, z: 0 }, { x: 0, y: 2.4, z: 0 }]) {
    assert.deepEqual(waistFrame(BOX, hips, HEAD), fallback, JSON.stringify(hips))
  }
})

test('stepping moves one view closer or further and stops at the ends', async () => {
  const { stepFraming } = await lib()
  assert.equal(stepFraming('full', 1), 'waist')
  assert.equal(stepFraming('waist', 1), 'bust')
  assert.equal(stepFraming('bust', 1), 'bust', 'closest stays closest')
  assert.equal(stepFraming('bust', -1), 'waist')
  assert.equal(stepFraming('waist', -1), 'full')
  assert.equal(stepFraming('full', -1), 'full', 'widest stays widest')
  assert.equal(stepFraming('nonsense', 1), 'waist', 'an unknown view counts as the widest')
  assert.equal(stepFraming('waist', 0), 'waist')
})

test('the page and the settings file agree on the camera views', async () => {
  const { FRAMINGS } = await lib()
  assert.deepEqual([...FRAMINGS], [...require('../src/view-settings.cjs').CAMERA_VIEWS])
})

test('a Live2D full view fits the model in the window; the head-and-shoulders view is bigger and starts near the top', async () => {
  const { live2dFrame, LIVE2D_BUST_ZOOM } = await lib()
  const full = live2dFrame('full', 300, 400, 1000, 2000)
  near(full.scale, 0.97 * 0.2, 'full fits the height')
  assert.deepEqual([full.x, full.y], [150, 200])
  const bust = live2dFrame('bust', 300, 400, 1000, 2000)
  near(bust.scale, full.scale * LIVE2D_BUST_ZOOM, 'bust is zoomed')
  near(bust.y - 2000 * bust.scale / 2, 0.04 * 400, 'the top of the model sits just under the top of the window')
  assert.equal(bust.x, 150)
  assert.deepEqual(live2dFrame('anything else', 300, 400, 1000, 2000), full, 'an unknown view is the full view')
  const { LIVE2D_WAIST_ZOOM } = await lib()
  const waist = live2dFrame('waist', 300, 400, 1000, 2000)
  near(waist.scale, full.scale * LIVE2D_WAIST_ZOOM, 'waist is zoomed, but less than bust')
  assert.ok(waist.scale > full.scale && waist.scale < bust.scale)
})

test('close views leave room for a waving arm, and are still closer than the one before', async () => {
  const { waistFrame, bustFrame, placement } = await lib()
  const bust = bustFrame(BOX, HEAD), waist = waistFrame(BOX, HIPS, HEAD)
  assert.ok(bust.room > 1 && waist.room > 1, 'both close views add room round the slice')
  const away = frame => placement(frame, 0.9, 30, 1).distance
  assert.ok(away(bust) > placement({ radius: bust.radius }, 0.9, 30, 1).distance, 'room pulls the camera back')
  assert.ok(away(bust) < away(waist) && away(waist) < placement({ radius: 0.9 }, 0.9, 30, 1).distance, 'bust is closer than waist, waist closer than full')
})
