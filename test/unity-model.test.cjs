// A character that ships only in Unity's own format becomes a .glb. Every value here is made up.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { buildModel } = require('../src/unity-model.cjs')
const { createMeshParser, partIndices, UnreadableMesh } = require('../src/unity-mesh.cjs')

const BONES = 16
const MESH = 'a'.repeat(32), PREFAB = 'b'.repeat(32), SKIN = 'c'.repeat(32)

function meshText({ compression = 0, indices = '000001000200' } = {}) {
  const data = Buffer.alloc(3 * 12)
  ;[[1, 0, 0], [0, 1, 0], [0, 0, 1]].flat().forEach((value, i) => data.writeFloatLE(value, i * 4))
  const channel = dimension => `    - stream: 0\n      offset: 0\n      format: 0\n      dimension: ${dimension}\n`
  return `%YAML 1.1
--- !u!43 &4300000
Mesh:
  m_Name: Invented
  m_SubMeshes:
  - serializedVersion: 2
    firstByte: 0
    indexCount: 3
    topology: 0
    baseVertex: 0
  m_MeshCompression: ${compression}
  m_IndexFormat: 0
  m_IndexBuffer: ${indices}
  m_VertexData:
    serializedVersion: 3
    m_VertexCount: 3
    m_Channels:
${channel(3)}    m_DataSize: ${data.length}
    _typelessdata: ${data.toString('hex')}
`
}

function prefabText(sway = '') {
  let text = '%YAML 1.1\n'
  const object = (id, name, active = 1) => `--- !u!1 &${id}\nGameObject:\n  m_Name: ${name}\n  m_IsActive: ${active}\n`
  const transform = (id, owner, father) => `--- !u!4 &${id}\nTransform:\n  m_GameObject: {fileID: ${owner}}\n  m_LocalPosition: {x: 1, y: 0, z: 0}\n  m_Father: {fileID: ${father}}\n`
  for (let i = 0; i < BONES; i++) text += object(100 + i, `Bone${i}`) + transform(200 + i, 100 + i, i ? 199 + i : 0)
  const bones = Array.from({ length: BONES }, (_, i) => `  - {fileID: ${200 + i}}\n`).join('')
  const piece = (id, name, active) => object(id, name, active) + transform(id + 1000, id, 200)
    + `--- !u!137 &${id + 2000}\nSkinnedMeshRenderer:\n  m_GameObject: {fileID: ${id}}\n  m_Enabled: 1\n  m_Materials:\n  - {fileID: 2100000, guid: ${SKIN}, type: 2}\n  m_Mesh: {fileID: 4300000, guid: ${MESH}, type: 2}\n  m_Bones:\n${bones}`
  return text + piece(500, 'Coat', 1) + piece(600, 'Spare.Hat', 0) + sway
}

const build = (mesh, t, sway) => {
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
  return buildModel({ readEntries, projectPaths, destDir: dir, file: 'out.glb' }).then(built => ({ built, file: path.join(dir, 'out.glb') }))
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
