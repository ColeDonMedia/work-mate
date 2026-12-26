// A character that ships only in Unity's own format becomes a .glb. Every value here is made up.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { buildModel } = require('../src/unity-model.cjs')
const { createMeshParser, partIndices, UnreadableMesh } = require('../src/unity-mesh.cjs')

const { BONES, MESH, PREFAB, SKIN, meshText, prefabText } = require('./fixtures/unity-mesh.cjs')

const build = (mesh, t, sway, checkSize) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-unity-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const entries = [[PREFAB, prefabText(sway)], [MESH, mesh]]
  const readEntries = async wanted => {
    for (const [guid, text] of entries) {
      const sink = wanted(guid, text.length)
      if (!sink) continue
      sink.write(Buffer.from(text))
      sink.end()
    }
  }
  const projectPaths = new Map([[PREFAB, 'Assets/Invented.prefab'], [MESH, 'Assets/Mesh/Invented.asset'], [SKIN, 'Assets/Material/Cloth.mat']])
  return buildModel({ readEntries, projectPaths, destDir: dir, file: 'out.glb', checkSize }).then(built => ({ built, file: path.join(dir, 'out.glb') }))
}

test('a prefab and a text mesh become a mirrored, skinned .glb with the spare piece switched off', async t => {
  const { built, file } = await build(meshText(), t)
  assert.deepEqual(built.hidden, ['Spare.Hat'])
  assert.deepEqual([...built.materials], [['Cloth', SKIN]])
  const bytes = fs.readFileSync(file)
  const length = bytes.readUInt32LE(12)
  const gltf = JSON.parse(bytes.toString('utf8', 20, 20 + length))
  assert.equal(gltf.meshes.length, 2)
  const accessor = gltf.accessors[gltf.meshes[0].primitives[0].attributes.POSITION]
  assert.deepEqual([accessor.min[0], accessor.max[0]], [-1, 0]) // Unity's X is mirrored
})

test('a compressed mesh and an index outside the mesh are refused', async t => {
  t.mock.method(console, 'warn', () => {})
  assert.equal((await build(meshText({ compression: 2 }), t)).built, null)
  const parser = createMeshParser()
  parser.write(Buffer.from(meshText({ indices: '000001000900' })))
  const mesh = parser.end()
  assert.throws(() => partIndices(mesh, mesh.submeshes[0]), UnreadableMesh)
})

test('a PhysBone becomes a chain of the model\'s bone names', async t => {
  const sway = `--- !u!114 &9000\nMonoBehaviour:\n  m_GameObject: {fileID: ${100 + BONES - 2}}\n  m_Enabled: 1\n  rootTransform: {fileID: 0}\n  ignoreOtherPhysBones: 1\n  endpointPosition: {x: 0, y: 0.5, z: 0}\n  pull: 0.2\n  radius: 0.02\n`
  const { built, file } = await build(meshText(), t, sway)
  assert.deepEqual(built.physics.map(chain => chain.joints), [[`Bone${BONES - 2}`, `Bone${BONES - 1}`, `Bone${BONES - 1} end`]])
  assert.equal(built.physics[0].hitRadius, 0.02)
  const bytes = fs.readFileSync(file)
  const gltf = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)))
  assert.ok(gltf.nodes.some(node => node.name === `Bone${BONES - 1} end`))
})

test('a .glb over the size cap is not written, and the caller can refuse its size', async t => {
  t.mock.method(console, 'warn', () => {})
  const { LIMITS } = require('../src/unity-model.cjs')
  const cap = LIMITS.glbBytes
  t.after(() => { LIMITS.glbBytes = cap })
  LIMITS.glbBytes = 64
  const small = await build(meshText(), t)
  assert.equal(small.built, null)
  assert.equal(fs.existsSync(small.file), false)
})

test('when the caller refuses the .glb size, the error reaches it and nothing is written', async t => {
  await assert.rejects(build(meshText(), t, undefined, () => { throw new Error('over budget') }), /over budget/)
})
