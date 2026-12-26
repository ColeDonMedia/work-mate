// A piece Unity had switched off stays switched off after loading.
const { test } = require('node:test')
const assert = require('node:assert/strict')

test('a piece the glTF loader renamed is still switched off', async () => {
  const { hiddenMeshes } = await import('../src/unity-hidden.mjs')
  const { Group, Mesh } = await import('three')
  const root = new Group()
  const renamed = new Mesh()
  renamed.name = 'RGCoat_1'
  renamed.userData.name = 'RG.Coat'
  root.add(renamed, new Mesh())
  assert.deepEqual(hiddenMeshes(root, { names: ['RG.Coat'] }), [renamed])
})
