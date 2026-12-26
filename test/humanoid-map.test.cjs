// Tests for matching skeleton bone names to VRM humanoid bones (humanoid-map.mjs) across common rig naming styles.
const test = require('node:test')
const assert = require('node:assert/strict')

// Builds [{name,parent}] from an indented-by-parent list: [name, parentName|null].
const rig = pairs => {
  const names = pairs.map(p => p[0])
  return pairs.map(([name, parent]) => ({ name, parent: parent === null ? -1 : names.indexOf(parent) }))
}
const side = (a, b, fmt) => ({ L: fmt(a), R: fmt(b) })

function mixamo() {
  const p = n => 'mixamorig:' + n
  const list = [[p('Hips'), null], [p('Spine'), p('Hips')], [p('Spine1'), p('Spine')], [p('Spine2'), p('Spine1')], [p('Neck'), p('Spine2')], [p('Head'), p('Neck')], [p('HeadTop_End'), p('Head')]]
  for (const S of ['Left', 'Right']) {
    list.push([p(S + 'Shoulder'), p('Spine2')], [p(S + 'Arm'), p(S + 'Shoulder')], [p(S + 'ForeArm'), p(S + 'Arm')], [p(S + 'Hand'), p(S + 'ForeArm')])
    for (const f of ['Thumb', 'Index', 'Middle', 'Ring', 'Pinky']) {
      let parent = p(S + 'Hand')
      for (let i = 1; i <= 4; i++) { const n = p(`${S}Hand${f}${i}`); list.push([n, parent]); parent = n }
    }
    list.push([p(S + 'UpLeg'), p('Hips')], [p(S + 'Leg'), p(S + 'UpLeg')], [p(S + 'Foot'), p(S + 'Leg')], [p(S + 'ToeBase'), p(S + 'Foot')], [p(S + 'Toe_End'), p(S + 'ToeBase')])
  }
  return rig(list)
}

test('a Mixamo skeleton maps completely, with the spine chain and fingers', async () => {
  const { mapHumanoid } = await import('../src/humanoid-map.mjs')
  const bones = mixamo()
  const { bones: map, complete, missing } = mapHumanoid(bones)
  assert.deepEqual(missing, [])
  assert.equal(complete, true)
  const at = key => bones[map[key]].name.replace('mixamorig:', '')
  assert.equal(at('hips'), 'Hips')
  assert.equal(at('spine'), 'Spine'); assert.equal(at('chest'), 'Spine1'); assert.equal(at('upperChest'), 'Spine2')
  assert.equal(at('leftUpperArm'), 'LeftArm'); assert.equal(at('leftLowerArm'), 'LeftForeArm')
  assert.equal(at('rightUpperLeg'), 'RightUpLeg'); assert.equal(at('rightLowerLeg'), 'RightLeg')
  assert.equal(at('leftToes'), 'LeftToeBase')
  assert.equal(at('leftThumbMetacarpal'), 'LeftHandThumb1'); assert.equal(at('leftIndexDistal'), 'LeftHandIndex3')
  assert.equal(at('rightLittleProximal'), 'RightHandPinky1')
  assert.equal(map.head !== undefined && at('head'), 'Head')
  assert.ok(!Object.values(map).includes(bones.findIndex(b => b.name.endsWith('HeadTop_End'))))
})

test('a VRChat / Unity style skeleton maps (UpperLeg, LowerArm, Toes, Little fingers)', async () => {
  const { mapHumanoid } = await import('../src/humanoid-map.mjs')
  const list = [['Armature', null], ['Hips', 'Armature'], ['Spine', 'Hips'], ['Chest', 'Spine'], ['Neck', 'Chest'], ['Head', 'Neck']]
  for (const S of ['Left', 'Right']) {
    list.push([`${S} shoulder`, 'Chest'], [`${S} arm`, `${S} shoulder`], [`${S} elbow`, `${S} arm`], [`${S} wrist`, `${S} elbow`])
    list.push([`${S} leg`, 'Hips'], [`${S} knee`, `${S} leg`], [`${S} ankle`, `${S} knee`], [`${S} toe`, `${S} ankle`])
    list.push([`Thumb0.${S[0]}`, `${S} wrist`], [`Little Proximal.${S[0]}`, `${S} wrist`])
  }
  const bones = rig(list)
  const { bones: map, complete } = mapHumanoid(bones)
  assert.equal(complete, true)
  assert.equal(bones[map.leftUpperLeg].name, 'Left leg')
  assert.equal(bones[map.leftLowerLeg].name, 'Left knee')
  assert.equal(bones[map.rightLowerArm].name, 'Right elbow')
  assert.equal(bones[map.rightFoot].name, 'Right ankle')
})

test('Unity-chan short finger names (CH_FingerIn0_L, CH_FingerR1_R, CH_FingerTh2_L) map to the right fingers and sides', async () => {
  const { mapHumanoid } = await import('../src/humanoid-map.mjs')
  const list = [['Hips', null], ['Spine', 'Hips'], ['Head', 'Spine']]
  for (const S of ['L', 'R']) {
    list.push([`CH_Shou_${S}`, 'Spine'], [`CH_Uppe_${S}`, `CH_Shou_${S}`], [`CH_For_${S}`, `CH_Uppe_${S}`], [`CH_Hand_${S}`, `CH_For_${S}`])
    list.push([`CH_Thigh_${S}`, 'Hips'], [`CH_Knee_${S}`, `CH_Thigh_${S}`], [`CH_Foot_${S}`, `CH_Knee_${S}`])
    for (const f of ['In', 'Mid', 'R', 'P', 'Th']) for (const n of [0, 1, 2]) list.push([`CH_Finger${f}${n}_${S}`, n ? `CH_Finger${f}${n - 1}_${S}` : `CH_Hand_${S}`])
  }
  const bones = rig(list)
  const { bones: map } = mapHumanoid(bones)
  assert.equal(bones[map.leftRingProximal].name, 'CH_FingerR0_L')
  assert.equal(bones[map.rightRingDistal].name, 'CH_FingerR2_R')
  assert.equal(bones[map.leftIndexIntermediate].name, 'CH_FingerIn1_L')
  assert.equal(bones[map.rightLittleProximal].name, 'CH_FingerP0_R')
  assert.equal(bones[map.leftThumbDistal].name, 'CH_FingerTh2_L')
  assert.equal(bones[map.rightMiddleProximal].name, 'CH_FingerMid0_R')
})

test('a VRoid style skeleton (J_Bip_L_UpperArm) and a Blender .L/.R skeleton both map', async () => {
  const { mapHumanoid } = await import('../src/humanoid-map.mjs')
  const vroid = [['J_Bip_C_Hips', null], ['J_Bip_C_Spine', 'J_Bip_C_Hips'], ['J_Bip_C_Chest', 'J_Bip_C_Spine'], ['J_Bip_C_UpperChest', 'J_Bip_C_Chest'], ['J_Bip_C_Neck', 'J_Bip_C_UpperChest'], ['J_Bip_C_Head', 'J_Bip_C_Neck']]
  for (const S of ['L', 'R']) {
    vroid.push([`J_Bip_${S}_Shoulder`, 'J_Bip_C_UpperChest'], [`J_Bip_${S}_UpperArm`, `J_Bip_${S}_Shoulder`], [`J_Bip_${S}_LowerArm`, `J_Bip_${S}_UpperArm`], [`J_Bip_${S}_Hand`, `J_Bip_${S}_LowerArm`])
    vroid.push([`J_Bip_${S}_UpperLeg`, 'J_Bip_C_Hips'], [`J_Bip_${S}_LowerLeg`, `J_Bip_${S}_UpperLeg`], [`J_Bip_${S}_Foot`, `J_Bip_${S}_LowerLeg`], [`J_Bip_${S}_ToeBase`, `J_Bip_${S}_Foot`])
  }
  assert.equal(mapHumanoid(rig(vroid)).complete, true)
  const blender = [['Hips', null], ['Spine', 'Hips'], ['Chest', 'Spine'], ['Neck', 'Chest'], ['Head', 'Neck']]
  for (const S of ['L', 'R']) {
    blender.push([`Shoulder.${S}`, 'Chest'], [`UpperArm.${S}`, `Shoulder.${S}`], [`LowerArm.${S}`, `UpperArm.${S}`], [`Hand.${S}`, `LowerArm.${S}`])
    blender.push([`Thigh.${S}`, 'Hips'], [`Shin.${S}`, `Thigh.${S}`], [`Foot.${S}`, `Shin.${S}`])
  }
  const result = mapHumanoid(rig(blender))
  assert.equal(result.complete, true)
  assert.equal(result.bones.leftUpperLeg, blender.findIndex(b => b[0] === 'Thigh.L'))
})

test('twist helpers, tips and hair bones are never taken for body bones; missing bones are named', async () => {
  const { mapHumanoid } = await import('../src/humanoid-map.mjs')
  const list = [['Hips', null], ['Spine', 'Hips'], ['Head', 'Spine'], ['Head_end', 'Head'], ['LeftForeArmTwist', 'Spine'], ['Hair_01', 'Head'], ['Ear.L', 'Head']]
  const { bones: map, missing, complete } = mapHumanoid(rig(list))
  assert.equal(complete, false)
  assert.ok(missing.includes('leftHand') && missing.includes('rightFoot'))
  assert.deepEqual(Object.keys(map).sort(), ['head', 'hips', 'spine'])
})

test('Unity-chan style names (CH_ prefix, cut-short arm names) map to a complete humanoid', async () => {
  const { mapHumanoid } = await import('../src/humanoid-map.mjs')
  const list = [['CH_Hips', null], ['CH_Spine', 'CH_Hips'], ['CH_Chest', 'CH_Spine'], ['CH_Neck', 'CH_Chest'], ['CH_Head', 'CH_Neck']]
  for (const S of ['L', 'R']) {
    list.push([`CH_Shou_${S}`, 'CH_Chest'], [`CH_Uppe_${S}`, `CH_Shou_${S}`], [`CH_For_${S}`, `CH_Uppe_${S}`], [`CH_Hand_${S}`, `CH_For_${S}`])
    list.push([`CH_Thigh_${S}`, 'CH_Hips'], [`CH_Shin_${S}`, `CH_Thigh_${S}`], [`CH_Foot_${S}`, `CH_Shin_${S}`])
  }
  const { complete, bones: map } = mapHumanoid(rig(list))
  assert.equal(complete, true)
  assert.equal(list[map.leftUpperArm][0], 'CH_Uppe_L')
  assert.equal(list[map.rightLowerArm][0], 'CH_For_R')
})

test('a second skeleton inside the hair does not take the place of the real one', async () => {
  const { mapHumanoid } = await import('../src/humanoid-map.mjs')
  const names = ['Hips', 'Spine', 'Chest', 'Neck', 'Head', 'Hair', 'Hips 2', 'Chest 3', 'Shoulder_L 2', 'UpperArm_L', 'Shoulder_L', 'Upper_arm_L']
  const parents = [-1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 2, 10]
  const { bones } = mapHumanoid(names.map((name, i) => ({ name, parent: parents[i] })))
  assert.equal(names[bones.leftUpperArm], 'Upper_arm_L')
  assert.equal(names[bones.leftShoulder], 'Shoulder_L')
  assert.equal(names[bones.chest], 'Chest')
  assert.equal(bones.upperChest, undefined)
})
