// A prefab's PhysBones become spring bone chains. Every value here is made up.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readPhysBone, springSettings, physicsChains } = require('../src/unity-physics.cjs')

const record = (fields = {}, newline = '\n') => {
  const { object = 1, root = 0, enabled = 1, multi = 0, ignore = [], colliders = [], end = [0, 0, 0] } = fields
  const list = (name, ids) => (ids.length ? [`  ${name}:`, ...ids.map(id => `  - {fileID: ${id}}`)] : [`  ${name}: []`])
  return ['MonoBehaviour:', `  m_GameObject: {fileID: ${object}}`, `  m_Enabled: ${enabled}`, `  rootTransform: {fileID: ${root}}`,
    ...list('ignoreTransforms', ignore), '  ignoreOtherPhysBones: 1', `  endpointPosition: {x: ${end[0]}, y: ${end[1]}, z: ${end[2]}}`,
    `  multiChildType: ${multi}`, '  pull: 0.4', '  spring: 0.5', '  stiffness: 0.2', '  gravity: 0.4', '  gravityFalloff: 1', '  radius: 0.03',
    ...list('colliders', colliders), '  limitType: 0', ''].join(newline)
}

// ids: 10 head -> 11 -> 12 -> 13, and 10 -> 21 -> 22
const skeleton = new Map([['10', '0'], ['11', '10'], ['12', '11'], ['13', '12'], ['21', '10'], ['22', '21']]
  .map(([id, father]) => [id, { id, father, object: id }]))
const joints = bones => physicsChains(bones, skeleton).map(chain => chain.joints)

test('reads a PhysBone, with Windows line ends too', () => {
  for (const newline of ['\n', '\r\n']) {
    const bone = readPhysBone(record({ root: 11, ignore: [13, 22], colliders: [99], end: [0, 0.1, 0] }, newline))
    assert.equal(bone.root, '11')
    assert.deepEqual(bone.ignore, ['13', '22'])
    assert.equal(bone.colliders, 1)
    assert.deepEqual(bone.end, [0, 0.1, 0])
    assert.equal(bone.keepFork, false)
  }
})

test('a switched-off PhysBone and other scripts are left out', () => {
  assert.equal(readPhysBone(record({ enabled: 0 })), null)
  assert.equal(readPhysBone('MonoBehaviour:\n  m_Enabled: 1\n  pull: 1\n'), null)
})

test('a fork holds still and each strand sways, unless the maker says otherwise', () => {
  assert.deepEqual(joints([readPhysBone(record({ root: 10 }))]), [['11', '12', '13'], ['21', '22']])
  assert.deepEqual(joints([readPhysBone(record({ root: 10, multi: 1 }))]), [['10', '11', '12', '13'], ['21', '22']])
})

test('ignored parts and parts with their own PhysBone are not taken', () => {
  const own = readPhysBone(record({ root: 21 }))
  const rest = readPhysBone(record({ root: 10, ignore: [13] }))
  assert.deepEqual(joints([rest, own]), [['10', '11', '12'], ['21', '22']]) // with its other strand spoken for, the root no longer forks
})

test('a PhysBone with no root named sways its own object, and a single bone needs an end to point at', () => {
  assert.deepEqual(joints([readPhysBone(record({ object: 12 }))]), [['12', '13']])
  assert.deepEqual(joints([readPhysBone(record({ root: 13 }))]), [])
  const [chain] = physicsChains([readPhysBone(record({ root: 13, end: [0, 0.2, 0] }))], skeleton)
  assert.deepEqual([chain.joints, chain.leafEnd], [['13'], [0, 0.2, 0]])
})

test('gravity that fades out at rest is not applied, and negative gravity pulls up', () => {
  assert.equal(springSettings(readPhysBone(record())).gravityPower, 0)
  const up = springSettings({ pull: 0.2, spring: 0, stiffness: 0, gravity: -1, falloff: 0 })
  assert.deepEqual([up.gravityPower, up.up], [0.25, true])
})
