// Tests for the hair/cloth spring-chain finder, the token-based face-shape matching, and the duplicate-skeleton fold.
const test = require('node:test')
const assert = require('node:assert/strict')

const rig = pairs => {
  const names = pairs.map(p => p[0])
  return pairs.map(([name, parent]) => ({ name, parent: parent === null ? -1 : names.indexOf(parent) }))
}

test('a hair hub swings its strands, not itself; humanoid bones never swing', async () => {
  const { findSpringChains } = await import('../src/vrm-springs.mjs')
  const bones = rig([['CH_Head', null], ['J_Hair_Root', 'CH_Head'], ['DB_Hair_A_01', 'J_Hair_Root'], ['DB_Hair_A_02', 'DB_Hair_A_01'], ['DB_Hair_A_END', 'DB_Hair_A_02'], ['DB_Hair_B_01', 'J_Hair_Root'], ['DB_Hair_B_END', 'DB_Hair_B_01'], ['CH_FingerR0_R', 'CH_Head']])
  const chains = findSpringChains(bones, [0])
  assert.deepEqual(chains.map(c => c.joints), [[2, 3, 4], [5, 6]])
  assert.ok(chains.every(c => !c.joints.includes(1) && !c.joints.includes(0) && !c.joints.includes(7)))
})

test('a fork inside a chain gives the side branch its own chain; lone bones are skipped', async () => {
  const { findSpringChains } = await import('../src/vrm-springs.mjs')
  const bones = rig([['Hips', null], ['Skirt_00', 'Hips'], ['Skirt_01', 'Skirt_00'], ['Skirt_02', 'Skirt_01'], ['Skirt_L', 'Skirt_01'], ['Skirt_L2', 'Skirt_L'], ['Ear_Lone', 'Hips']])
  const chains = findSpringChains(bones, [0])
  assert.equal(chains.length, 2)
  assert.ok(chains.some(c => c.joints.join() === '1,2,3') && chains.some(c => c.joints.join() === '4,5'))
  assert.equal(chains[0].kind, 'cloth')
})

test('Unity-chan style face-shape names map to standard expressions', async () => {
  const { mapExpressions } = await import('../src/vrm-expressions.mjs')
  const out = mapExpressions(['Head_Mth_A', 'Head_Mth_U', 'Head_EyeCloseA_L', 'Head_EyeCloseA_R', 'Head_EyeCloseB_L', 'Head_BR_Anger_L', 'Head_BR_Sad_R', 'Head_Mth_Tongue_1'])
  assert.deepEqual(out.aa, ['Head_Mth_A'])
  assert.deepEqual(out.ou, ['Head_Mth_U'])
  assert.deepEqual(out.blinkLeft, ['Head_EyeCloseA_L'])
  assert.deepEqual(out.blink, ['Head_EyeCloseA_L', 'Head_EyeCloseA_R'])
  assert.deepEqual(out.angry, ['Head_BR_Anger_L'])
  assert.deepEqual(out.sad, ['Head_BR_Sad_R'])
})

test('nested copies of a skeleton fold into one, and each mesh is bound to the kept bones', async () => {
  const THREE = await import('three')
  const { dedupeSkeleton } = await import('../src/skeleton-dedupe.mjs')
  const root = new THREE.Group()
  const copy = () => { // hips with a child hips (the nested twin) holding the spine
    const hips = new THREE.Bone(); hips.name = 'Hips'; hips.position.set(0, 1, 0)
    const twin = new THREE.Bone(); twin.name = 'Hips'; hips.add(twin)
    const spine = new THREE.Bone(); spine.name = 'Spine'; spine.position.set(0, 0.5, 0); twin.add(spine)
    return [hips, twin, spine]
  }
  const meshes = []
  for (let i = 0; i < 3; i++) {
    const [hips, , spine] = copy()
    root.add(hips)
    const geometry = new THREE.BoxGeometry(1, 1, 1)
    const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial())
    root.add(mesh)
    root.updateMatrixWorld(true)
    mesh.bind(new THREE.Skeleton([hips, spine]))
    meshes.push({ mesh, spine })
  }
  const before = meshes[0].mesh.skeleton.boneInverses[1].clone().invert()
  const removed = dedupeSkeleton(root)
  const names = []
  root.traverse(node => { if (node.isBone) names.push(node.name) })
  assert.equal(removed, 7)
  assert.deepEqual(names.sort(), ['Hips', 'Spine'])
  const kept = meshes[0].mesh.skeleton.bones
  assert.ok(meshes.every(({ mesh }) => mesh.skeleton.bones[0] === kept[0] && mesh.skeleton.bones[1] === kept[1]))
  assert.equal(kept[1].parent, kept[0])
  root.updateMatrixWorld(true)
  assert.ok(kept[1].matrixWorld.elements.every((v, i) => Math.abs(v - before.elements[i]) < 1e-6))
})

test('moods a model lacks are mixed from its mouth and eye shapes, and its own shapes win', async () => {
  const { mapExpressions, synthesizeMoods } = await import('../src/vrm-expressions.mjs')
  const names = ['Head_Mth_O', 'Head_Mth_Wide', 'Head_Mth_Niya_L', 'Head_EyeCloseB_L', 'Head_EyeCloseB_R']
  const mixed = synthesizeMoods(names, mapExpressions(names))
  assert.deepEqual(mixed.happy, [['Head_Mth_Wide', 0.8], ['Head_EyeCloseB_L', 0.4], ['Head_EyeCloseB_R', 0.4]])
  assert.deepEqual(mixed.surprised, [['Head_Mth_O', 0.6]])
  assert.ok(mixed.relaxed.every(([, weight]) => weight > 0 && weight <= 1))
  const own = ['fcl_all_joy', 'fcl_all_fun', 'fcl_all_surprised', 'Head_Mth_Wide']
  assert.deepEqual(synthesizeMoods(own, mapExpressions(own)), {})
  assert.deepEqual(synthesizeMoods(['Head_Mth_A'], mapExpressions(['Head_Mth_A'])), {})
})

test('chains a package names are followed by bone name and cut at humanoid or missing bones', async () => {
  const { namedChains } = await import('../src/vrm-springs.mjs')
  const bones = rig([['Head', null], ['Tail.1', 'Head'], ['Tail2', 'Tail.1'], ['Tail3', 'Tail2'], ['Loose', 'Head'], ['Loose2', 'Loose']])
  bones[1] = { ...bones[1], name: 'Tail1', original: 'Tail.1' } // the loader takes the dot out of a name
  const settings = { stiffness: 1, dragForce: 0.4, gravityPower: 0, up: false, hitRadius: 0.01, collide: true }
  const chains = namedChains(bones, [
    { joints: ['Head', 'Tail.1', 'Tail2', 'Tail3'], ...settings },
    { joints: ['Loose', 'Gone', 'Loose2'], ...settings },
  ], [0])
  assert.deepEqual(chains.map(chain => chain.joints), [[1, 2, 3]])
  assert.deepEqual(chains[0].settings, { stiffness: 1, dragForce: 0.4, gravityPower: 0 })
})
