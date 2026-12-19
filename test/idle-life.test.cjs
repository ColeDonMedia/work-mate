const test = require('node:test')
const assert = require('node:assert/strict')

// A random source that steps through fixed numbers, so every rule can be checked exactly.
const sequence = values => {
  let i = 0
  return () => values[i++ % values.length]
}
const lib = () => import('../src/idle-life.mjs')

test('a blink closes fast, opens a little slower and then waits at least the minimum gap', async () => {
  const { createBlinker, BLINK } = await lib()
  const blinker = createBlinker(sequence([0, 0.9])) // wait = gapMin, no double blink
  const step = 0.01
  const weights = []
  for (let t = 0; t < BLINK.gapMin + 0.6; t += step) weights.push(blinker.update(step))
  const first = weights.findIndex(w => w > 0)
  assert.ok(first * step >= BLINK.gapMin - 2 * step, 'the eyes stay open for the whole gap')
  const peak = Math.max(...weights)
  assert.ok(peak > 0.99 && peak <= 1)
  const closedAt = weights.indexOf(peak)
  assert.ok((closedAt - first) * step <= BLINK.close + 2 * step, 'closing takes about the close time')
  const reopened = weights.findIndex((w, i) => i > closedAt && w === 0)
  assert.ok((reopened - closedAt) * step <= BLINK.open + 2 * step, 'opening takes about the open time')
})

test('weights stay between 0 and 1 for any step size, including very long ones', async () => {
  const { createBlinker } = await lib()
  const blinker = createBlinker()
  for (const dt of [0, -1, NaN, 0.001, 0.016, 0.1, 3, 40]) {
    for (let i = 0; i < 200; i++) {
      const w = blinker.update(dt)
      assert.ok(w >= 0 && w <= 1, 'weight ' + w + ' for step ' + dt)
    }
  }
})

test('a double blink follows the first when the dice say so', async () => {
  const { createBlinker, BLINK } = await lib()
  // wait=gapMin, then doubleChance roll 0 (< chance) so another blink comes after doubleGap.
  const blinker = createBlinker(sequence([0, 0]))
  const closed = []
  let open = true
  for (let t = 0; t < 1.5 + BLINK.gapMin; t += 0.005) {
    const w = blinker.update(0.005)
    if (w > 0.9 && open) { closed.push(t); open = false }
    if (w === 0) open = true
  }
  assert.ok(closed.length >= 2)
  assert.ok(closed[1] - closed[0] < 0.6, 'the second blink comes right after the first')
})

test('the same seed always blinks at the same moments', async () => {
  const { createBlinker } = await lib()
  const run = () => {
    const blinker = createBlinker(sequence([0.2, 0.9, 0.5, 0.1, 0.7]))
    return Array.from({ length: 600 }, () => blinker.update(0.02))
  }
  assert.deepEqual(run(), run())
})

test('the eyes follow the pointer, then glance around, and never leave the -1..1 range', async () => {
  const { createGaze, GAZE } = await lib()
  const gaze = createGaze(sequence([0.5, 0.3, 0.8, 0.2, 0.6]))
  gaze.pointer(0.8, -0.4)
  let look
  for (let i = 0; i < 60; i++) look = gaze.update(0.05)
  assert.ok(Math.abs(look.x - 0.8) < 0.02 && Math.abs(look.y + 0.4) < 0.02, 'follows while the pointer is fresh')
  // The pointer goes quiet: after the follow window the target changes to glances that stay small.
  for (let t = 0; t < GAZE.follow + 30; t += 0.05) {
    look = gaze.update(0.05)
    assert.ok(Math.abs(look.x) <= 1 && Math.abs(look.y) <= 1)
    if (t > GAZE.follow + 1) assert.ok(Math.abs(look.x) <= GAZE.reach + 0.01 && Math.abs(look.y) <= GAZE.rise + 0.01)
  }
})

test('a pointer far outside the window is clamped, and a pointer that left is forgotten', async () => {
  const { createGaze } = await lib()
  const gaze = createGaze(() => 0.5)
  gaze.pointer(9, -9)
  let look
  for (let i = 0; i < 80; i++) look = gaze.update(0.05)
  assert.ok(look.x <= 1 && look.x > 0.95 && look.y >= -1 && look.y < -0.95)
  gaze.pointer(null)
  gaze.pointer(0.3, 0.3)
  gaze.pointer(null, null)
  gaze.pointer(NaN, 0)
  gaze.pointer(0, Infinity)
  for (let i = 0; i < 200; i++) look = gaze.update(0.05)
  assert.ok(Math.abs(look.x) <= 1)
})

test('the look eases toward the target instead of jumping', async () => {
  const { createGaze } = await lib()
  const gaze = createGaze(() => 0.5)
  gaze.pointer(1, 0)
  const first = gaze.update(1 / 60)
  assert.ok(first.x > 0 && first.x < 0.3, 'one frame moves only part of the way, got ' + first.x)
  assert.deepEqual(gaze.update(0), gaze.update(-1))
})

test('life bundles blink and gaze', async () => {
  const { createLife } = await lib()
  const life = createLife(sequence([0.4, 0.6, 0.2]))
  life.look(0.5, 0.5)
  assert.equal(typeof life.blink(0.016), 'number')
  const g = life.gaze(0.016)
  assert.ok(g.x > 0 && g.y > 0)
})

test('the wait before a move is within a quarter of the chosen interval', async () => {
  const { moveDelay } = await lib()
  assert.equal(moveDelay(2, () => 0), 90000)
  assert.equal(moveDelay(2, () => 1), 150000)
  assert.equal(moveDelay(2, () => 0.5), 120000)
  assert.equal(moveDelay(10, () => 0.5), 600000)
})

test('a move is held for the clip length, kept between 4 and 45 seconds', async () => {
  const { moveHold, MOVE_HOLD } = await lib()
  assert.equal(moveHold(2), MOVE_HOLD.min)
  assert.equal(moveHold(10.4), 10400)
  assert.equal(moveHold(600), MOVE_HOLD.max)
  for (const bad of [undefined, null, NaN, -5, Infinity]) assert.ok(moveHold(bad) >= MOVE_HOLD.min && moveHold(bad) <= MOVE_HOLD.max)
})

test('a random move is never the same twice in a row when there is a choice', async () => {
  const { pickMove } = await lib()
  const choices = ['a', 'b', 'c']
  let last = null
  for (let i = 0; i < 200; i++) {
    const next = pickMove(choices, last)
    assert.ok(choices.includes(next))
    assert.notEqual(next, last)
    last = next
  }
  assert.equal(pickMove(['only'], 'only'), 'only')
  assert.equal(pickMove([], null), null)
  assert.equal(pickMove(['a', 'b'], 'zzz', () => 0.999), 'b')
  assert.equal(pickMove(['a', 'b'], 'zzz', () => 1), 'b') // an out-of-range roll still lands inside the list
})
