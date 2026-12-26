// A made-up Unity prefab and text mesh, shared by the unity-model and unitypackage tests.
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

module.exports = { BONES, MESH, PREFAB, SKIN, meshText, prefabText }
