// Which extra bones sway, and how far.
const test = require('node:test')
const assert = require('node:assert/strict')

test('a robot-arm chain sways, fingers, helpers and body bones do not', async () => {
  const { findSwayBones, swayAngles } = await import('../src/extra-sway.mjs')
  const bones = [
    { name: 'hips', parent: -1 }, { name: 'robo_root_pole', parent: 0 }, { name: 'robo_upper_arm.L', parent: 1 },
    { name: 'robo_hand.L', parent: 2 }, { name: 'robo_f_index.01.L', parent: 3 }, { name: 'palm.01.L', parent: 0 },
    { name: 'hair_A', parent: 0 }, { name: 'bag_rope_L', parent: 0 },
  ]
  const out = findSwayBones(bones, new Set([0]), new Set())
  assert.deepEqual(out, [{ index: 1, depth: 0 }, { index: 2, depth: 1 }, { index: 3, depth: 2 }])
  assert.deepEqual(findSwayBones(bones, new Set([0, 1, 2]), new Set()), []) // a single leftover bone is not a limb
  assert.deepEqual(findSwayBones(bones, new Set([0]), new Set([2])).map(b => b.index), [1, 3]) // spring-driven bones are left to the physics
})

test('the sway is small and stays bounded', async () => {
  const { swayAngles } = await import('../src/extra-sway.mjs')
  for (let t = 0; t < 60; t += 0.37) for (const depth of [0, 3, 9]) for (const a of swayAngles(t, depth)) assert.ok(Math.abs(a) < 0.1)
  assert.notDeepEqual(swayAngles(1, 0), swayAngles(1, 2))
})
