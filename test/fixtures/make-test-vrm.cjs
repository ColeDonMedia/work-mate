// Builds a tiny but valid VRM 1.0 file (a humanoid made of boxes) so the VRM paths can be exercised without a real model.
const { writeFileSync } = require('node:fs')

function boxData() {
  const faces = [
    [[1, 0, 0], [[.5, -.5, -.5], [.5, .5, -.5], [.5, .5, .5], [.5, -.5, .5]]],
    [[-1, 0, 0], [[-.5, -.5, .5], [-.5, .5, .5], [-.5, .5, -.5], [-.5, -.5, -.5]]],
    [[0, 1, 0], [[-.5, .5, -.5], [-.5, .5, .5], [.5, .5, .5], [.5, .5, -.5]]],
    [[0, -1, 0], [[-.5, -.5, .5], [-.5, -.5, -.5], [.5, -.5, -.5], [.5, -.5, .5]]],
    [[0, 0, 1], [[-.5, -.5, .5], [.5, -.5, .5], [.5, .5, .5], [-.5, .5, .5]]],
    [[0, 0, -1], [[.5, -.5, -.5], [-.5, -.5, -.5], [-.5, .5, -.5], [.5, .5, -.5]]],
  ]
  const positions = [], normals = [], indices = []
  faces.forEach(([normal, corners], face) => {
    corners.forEach(corner => { positions.push(...corner); normals.push(...normal) })
    const base = face * 4
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3)
  })
  return { positions, normals, indices }
}

// life: also give the model a blink expression, two eyes and a look-at, for the idle-life probe.
function build(path, { life = false } = {}) {
  const { positions, normals, indices } = boxData()
  // The "happy" morph pushes every vertex outward a little so the change is visible.
  const morph = positions.map(value => value * 0.4)
  const floats = array => Buffer.from(new Float32Array(array).buffer)
  const parts = [floats(positions), floats(normals), floats(morph), Buffer.from(new Uint16Array(indices).buffer)]
  const offsets = []
  let offset = 0
  for (const part of parts) {
    offsets.push(offset)
    offset += part.length + (4 - part.length % 4) % 4
  }
  const bin = Buffer.alloc(offset)
  parts.forEach((part, index) => part.copy(bin, offsets[index]))

  const bones = {}
  const nodes = []
  const add = (name, parent, translation, size, color) => {
    const index = nodes.length
    nodes.push({ name, translation, children: [] })
    if (parent !== null) nodes[parent].children.push(index)
    bones[name] = index
    const view = nodes.length
    nodes.push({ name: name + '_mesh', mesh: color, scale: size, translation: [0, 0, 0] })
    nodes[index].children.push(view)
    return index
  }
  const hips = add('hips', null, [0, 1, 0], [0.3, 0.12, 0.18], 0)
  const spine = add('spine', hips, [0, 0.12, 0], [0.28, 0.14, 0.17], 1)
  const chest = add('chest', spine, [0, 0.14, 0], [0.32, 0.16, 0.18], 0)
  const neck = add('neck', chest, [0, 0.2, 0], [0.07, 0.07, 0.07], 1)
  const head = add('head', neck, [0, 0.12, 0], [0.2, 0.22, 0.2], 1)
  for (const [side, sign] of [['left', 1], ['right', -1]]) {
    const upperArm = add(side + 'UpperArm', chest, [sign * 0.2, 0.14, 0], [0.28, 0.08, 0.08], 1)
    nodes[nodes.length - 1].translation = [sign * 0.14, 0, 0]
    const lowerArm = add(side + 'LowerArm', upperArm, [sign * 0.28, 0, 0], [0.26, 0.07, 0.07], 0)
    nodes[nodes.length - 1].translation = [sign * 0.13, 0, 0]
    add(side + 'Hand', lowerArm, [sign * 0.26, 0, 0], [0.1, 0.08, 0.04], 1)
    const upperLeg = add(side + 'UpperLeg', hips, [sign * 0.09, -0.08, 0], [0.12, 0.42, 0.12], 0)
    nodes[nodes.length - 1].translation = [0, -0.21, 0]
    const lowerLeg = add(side + 'LowerLeg', upperLeg, [0, -0.42, 0], [0.1, 0.4, 0.1], 1)
    nodes[nodes.length - 1].translation = [0, -0.2, 0]
    add(side + 'Foot', lowerLeg, [0, -0.42, 0], [0.1, 0.06, 0.22], 0)
    nodes[nodes.length - 1].translation = [0, -0.03, 0.06]
  }
  void spine
  if (life) {
    for (const [side, sign] of [['left', 1], ['right', -1]]) add(side + 'Eye', head, [sign * 0.05, 0.04, 0.09], [0.03, 0.03, 0.03], 1)
  }
  const meshNodes = Object.fromEntries(nodes.map((node, index) => [node.name, index]))

  const humanBones = Object.fromEntries(Object.entries(bones).map(([name, node]) => [name, { node }]))
  const primitive = { attributes: { POSITION: 0, NORMAL: 1 }, indices: 3, targets: [{ POSITION: 2 }], material: 0 }
  const json = {
    asset: { version: '2.0', generator: 'mate-lite-test' },
    extensionsUsed: ['VRMC_vrm'],
    scene: 0,
    scenes: [{ nodes: [hips] }],
    nodes: nodes.map(node => ({ ...node, children: node.children?.length ? node.children : undefined })),
    meshes: [
      { name: 'boxA', primitives: [{ ...primitive, material: 0 }], weights: [0] },
      { name: 'boxB', primitives: [{ ...primitive, material: 1 }], weights: [0] },
    ],
    materials: [
      { name: 'skin', pbrMetallicRoughness: { baseColorFactor: [0.95, 0.72, 0.62, 1], metallicFactor: 0 } },
      { name: 'cloth', pbrMetallicRoughness: { baseColorFactor: [0.35, 0.5, 0.9, 1], metallicFactor: 0 } },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 24, type: 'VEC3', min: [-.5, -.5, -.5], max: [.5, .5, .5] },
      { bufferView: 1, componentType: 5126, count: 24, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: 24, type: 'VEC3' },
      { bufferView: 3, componentType: 5123, count: 36, type: 'SCALAR' },
    ],
    bufferViews: parts.map((part, index) => ({ buffer: 0, byteOffset: offsets[index], byteLength: part.length })),
    buffers: [{ byteLength: bin.length }],
    extensions: {
      VRMC_vrm: {
        specVersion: '1.0',
        meta: { name: 'Test Box Person', version: '1', authors: ['Work Mate tests'], licenseUrl: 'https://vrm.dev/licenses/1.0/', avatarPermission: 'everyone' },
        humanoid: { humanBones },
        expressions: {
          preset: {
            happy: { morphTargetBinds: [{ node: meshNodes.head_mesh, index: 0, weight: 1 }] },
            sad: { morphTargetBinds: [{ node: meshNodes.chest_mesh, index: 0, weight: 1 }] },
            ...(life ? { blink: { isBinary: false, morphTargetBinds: [{ node: meshNodes.head_mesh, index: 0, weight: 1 }] } } : {}),
          },
        },
        ...(life ? { lookAt: { type: 'bone', offsetFromHeadBone: [0, 0.04, 0.08], rangeMapHorizontalInner: { inputMaxValue: 40, outputScale: 25 }, rangeMapHorizontalOuter: { inputMaxValue: 40, outputScale: 25 }, rangeMapVerticalDown: { inputMaxValue: 30, outputScale: 20 }, rangeMapVerticalUp: { inputMaxValue: 30, outputScale: 20 } } } : {}),
      },
    },
  }
  // Mesh weights must live on the node that instances the mesh for morph targets to reach it.
  const text = Buffer.from(JSON.stringify(json))
  const jsonChunk = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 0x20)])
  const header = Buffer.alloc(12)
  header.write('glTF', 0)
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + bin.length, 8)
  const chunk = (type, data) => {
    const head = Buffer.alloc(8)
    head.writeUInt32LE(data.length, 0)
    head.write(type, 4, 'latin1')
    return Buffer.concat([head, data])
  }
  const glb = Buffer.concat([header, chunk('JSON', jsonChunk), Buffer.concat([chunk('BIN\0', bin)])])
  writeFileSync(path, glb)
  return path
}

module.exports = { build }
if (require.main === module) console.log(build(process.argv[2] || 'test-box.vrm', { life: process.argv[3] === 'life' }))
