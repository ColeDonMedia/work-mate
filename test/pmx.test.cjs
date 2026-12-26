// Tests for reading MikuMikuDance .pmx models, using a tiny figure written here byte by byte (no downloaded files).
const test = require('node:test')
const assert = require('node:assert/strict')

globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(r => { this.result = r; this.onloadend?.() }) }
  readAsDataURL(blob) { blob.arrayBuffer().then(r => { this.result = 'data:application/octet-stream;base64,' + Buffer.from(r).toString('base64'); this.onloadend?.() }) }
}

const load = () => import('../src/pmx.mjs')

// name, parent name, position in MMD units (the model faces -Z, so its left hand is at +X)
const SKELETON = [
  ['センター', null, [0, 8, 0]],
  ['上半身', 'センター', [0, 10, 0]], ['首', '上半身', [0, 15, 0]], ['頭', '首', [0, 16, 0]],
  ['下半身', 'センター', [0, 10, 0]],
  ['左腕', '上半身', [1, 14, 0]], ['左ひじ', '左腕', [3, 12, 0]], ['左手首', '左ひじ', [5, 10, 0]],
  ['右腕', '上半身', [-1, 14, 0]], ['右ひじ', '右腕', [-3, 12, 0]], ['右手首', '右ひじ', [-5, 10, 0]],
  ['左足', '下半身', [1, 9, 0]], ['左ひざ', '左足', [1, 5, 0]], ['左足首', '左ひざ', [1, 1, 0]],
  ['右足', '下半身', [-1, 9, 0]], ['右ひざ', '右足', [-1, 5, 0]], ['右足首', '右ひざ', [-1, 1, 0]],
  ['左足D', '下半身', [1, 9, 0], '左足'],
  ['前髪', '頭', [0, 18, -1]], ['前髪先', '前髪', [0, 17, -1]],
]
const at = name => SKELETON.findIndex(row => row[0] === name)

// bodies: { bone, mode, group, mask, shape, size, position, rotation }; joints: { a, b, range }
const BODIES = [{ bone: '前髪', mode: 1 }, { bone: '頭', mode: 0 }]
function writePMX({ skeleton = SKELETON, alpha = 1, textures = [], extra = 0, toon = 0, sphere = -1, sphereMode = 0, edge = false, edgeScale = 1, bodies = BODIES, joints = [] } = {}) {
  const parts = []
  const push = buffer => parts.push(buffer)
  const u8 = (...v) => push(Buffer.from(v))
  const u16 = v => { const b = Buffer.alloc(2); b.writeUInt16LE(v); push(b) }
  const i32 = v => { const b = Buffer.alloc(4); b.writeInt32LE(v); push(b) }
  const f32 = (...values) => { const b = Buffer.alloc(values.length * 4); values.forEach((v, i) => b.writeFloatLE(v, i * 4)); push(b) }
  const text = s => { const b = Buffer.from(s, 'utf16le'); i32(b.length); push(b) }
  const index = v => u16(v & 0xffff) // every index in this file is two bytes
  push(Buffer.from('PMX ')); f32(2); u8(8, 0, 0, 2, 2, 2, 2, 2, 2)
  text('テスト'); text(''); text(''); text('')
  // One triangle each on the head, the left hand and the left "D" leg.
  const corners = [
    ...[[0, 17, 0], [1, 17, 0], [0, 18, 0]].map(p => [p, at('頭')]),
    ...[[5, 10, 0], [6, 9, 0], [5, 9, 0]].map(p => [p, at('左手首')]),
    ...[[1, 5, 0], [2, 5, 0], [1, 6, 0]].map(p => [p, at('左足D')]),
  ]
  i32(corners.length)
  for (const [position, bone] of corners) { f32(...position, 0, 0, -1, 0.5, 0.5); u8(0); index(bone); f32(edgeScale) }
  i32(corners.length); corners.forEach((_, i) => u16(i))
  i32(textures.length); textures.forEach(text)
  i32(1); text('skin'); text(''); f32(1, 0.5, 0.5, alpha, 0, 0, 0, 0, 0, 0, 0); u8(edge ? 0x10 : 0); f32(0, 0, 0, 1, 1); index(textures.length ? 0 : -1); index(sphere); u8(sphereMode, 1, toon); text(''); i32(corners.length)
  i32(skeleton.length)
  for (const [name, parent, position, follows] of skeleton) {
    text(name); text(''); f32(...position); index(parent === null ? -1 : skeleton.findIndex(r => r[0] === parent)); i32(0)
    u16(follows ? 0x0100 : 0); f32(0, 0, 0)
    if (follows) { const [source, ratio = 1] = [follows].flat(); index(skeleton.findIndex(r => r[0] === source)); f32(ratio) }
  }
  const shape = name => { text(name); text(''); u8(1, 1); i32(1); u16(0); f32(0, -0.5, 0.25) }
  i32(3); shape('まばたき'); shape('あ'); shape('unused thing')
  i32(0) // display frames
  i32(bodies.length)
  for (const { bone, mode, group = 0, mask = 0xffff, shape = 0, size = [0.5, 0.5, 0.5], position = [0, 0, 0], rotation = [0, 0, 0] } of bodies) {
    text(bone); text(''); index(skeleton.findIndex(r => r[0] === bone)); u8(group); u16(mask); u8(shape); f32(...size, ...position, ...rotation, 1, 0.5, 0.9, 0, 0); u8(mode)
  }
  i32(joints.length)
  for (const { a, b, range = 0.5 } of joints) { text(''); text(''); u8(0); index(a); index(b); f32(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -range / 2, 0, -range / 2, range / 2, 0, range / 2, 0, 0, 0, 0, 0, 0) }
  if (extra) push(Buffer.alloc(extra))
  return Buffer.concat(parts)
}

test('reads the counts, names and weights of a PMX file', async () => {
  const { parsePMX } = await load()
  const data = parsePMX(writePMX())
  assert.equal(data.positions.length / 3, 9)
  assert.equal(data.bones.length, SKELETON.length)
  assert.equal(data.bones[at('左足D')].follows.source, at('左足'))
  assert.deepEqual(data.morphs.map(m => m.name), ['まばたき', 'あ', 'unused thing'])
  assert.deepEqual(data.rigidBodies.map(b => b.mode), [1, 0])
})

test('a broken or hostile file is refused with a plain error', async () => {
  const { parsePMX, UnreadablePmx } = await load()
  const good = writePMX()
  const huge = Buffer.from(good)
  huge.writeInt32LE(0x7fffffff, 17 + 4 + 6 + 12) // the vertex count
  for (const broken of [Buffer.from('nonsense'), good.subarray(0, good.length - 10), huge, writePMX({ extra: 4 })]) {
    assert.throws(() => parsePMX(broken), UnreadablePmx)
  }
})

test('stands the model up in metres, facing +Z, hips above spine and legs, arms level', async () => {
  const { parsePMX, preparePMX, MMD_UNIT } = await load()
  const ready = preparePMX(parsePMX(writePMX()))
  assert.equal(ready.map.hips, at('下半身'))
  assert.equal(ready.bones[at('上半身')].parent, at('下半身'))
  const position = name => ready.bones[at(name)].position
  assert.ok(Math.abs(position('頭').y - 16 * MMD_UNIT) < 1e-6)
  for (const name of ['左ひじ', '左手首']) assert.ok(Math.abs(position(name).y - 14 * MMD_UNIT) < 1e-6, `${name} is level with the shoulder`)
  assert.ok(position('左手首').x > position('左腕').x)
  assert.ok(position('前髪').z > 0, 'what was in front stays in front')
  // the hand's own vertex rode up with the arm
  assert.ok(Math.abs(ready.positions[3 * 3 + 1] - 14 * MMD_UNIT) < 1e-6)
  // triangles are turned back the right way out
  assert.deepEqual([...ready.indices.subarray(0, 3)], [0, 2, 1])
})

test('weights on helper "D" bones move to the leg bone that will be turned', async () => {
  const { parsePMX, preparePMX } = await load()
  const ready = preparePMX(parsePMX(writePMX()))
  assert.equal(ready.skinIndex[6 * 4], at('左足'))
})

test('physics bones become sway chains, humanoid bones never', async () => {
  const { parsePMX, preparePMX } = await load()
  const { physics } = preparePMX(parsePMX(writePMX()))
  assert.deepEqual(physics.map(c => c.joints), [['前髪', '前髪先']])
})

test('a picture path cannot leave the model folder', async () => {
  const { safeTexturePath } = await load()
  assert.equal(safeTexturePath('textures\\Toon\\a.png'), 'textures/Toon/a.png')
  assert.equal(safeTexturePath('.\\a.png'), 'a.png')
  for (const path of ['..\\..\\secret.png', '/etc/passwd', 'C:\\x.png', 'a/../../b.png', '', '\\\\server\\share\\x.png']) {
    assert.equal(safeTexturePath(path), null, path)
  }
})

test('alpha decides solid, cut-out or soft', async () => {
  const { alphaMode } = await load()
  assert.equal(alphaMode([255, 255, 255]), 'opaque')
  assert.equal(alphaMode([255, 0, 255, 255]), 'cutout')
  assert.equal(alphaMode([128, 128, 255, 255]), 'blend')
})

test('a fully see-through piece is kept but switched off', async () => {
  const { parsePMX, buildPMX } = await load()
  const { HIDDEN_FLAG } = await import('../src/parts.mjs')
  const { root } = await buildPMX(parsePMX(writePMX({ alpha: 0 })), async () => null)
  const meshes = root.children.filter(c => c.isSkinnedMesh)
  assert.equal(meshes.length, 1)
  assert.equal(meshes[0].userData[HIDDEN_FLAG], true)
})

test('a missing picture is counted, not fatal', async () => {
  const { parsePMX, buildPMX } = await load()
  const { dropped } = await buildPMX(parsePMX(writePMX({ textures: ['textures\\gone.png'] })), async () => null)
  assert.equal(dropped, 1)
})

test('a picture that arrives as raw pixels (TGA) is read for see-through areas, not fatal', async () => {
  const { parsePMX, buildPMX } = await load()
  const { DataTexture } = await import('three')
  // Like a real canvas, this one only draws drawable things, so raw pixels handed to drawImage throw.
  const canvas = () => {
    const c = { width: 0, height: 0 }
    c.getContext = () => ({
      putImageData: image => { c.pixels = image.data },
      drawImage: source => { if (!source.getContext) throw new TypeError('not drawable'); c.pixels = source.pixels },
      getImageData: () => ({ data: c.pixels }),
    })
    return c
  }
  const before = [globalThis.document, globalThis.ImageData]
  globalThis.document = { createElement: canvas }
  globalThis.ImageData = class { constructor(data) { this.data = data } }
  try {
    const clear = new DataTexture(new Uint8Array(2 * 2 * 4), 2, 2) // every pixel see-through
    const { root } = await buildPMX(parsePMX(writePMX({ textures: ['a.tga'] })), async () => clear)
    assert.equal(root.children.find(c => c.isSkinnedMesh).material.alphaTest, 0.5)
  } finally {
    [globalThis.document, globalThis.ImageData] = before
  }
})

test('converts to a VRM that three-vrm loads, with blink and "aa"', async () => {
  const { parsePMX, buildPMX } = await load()
  const { exportVRM } = await import('../src/vrm-export.mjs')
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js')
  const { VRMLoaderPlugin } = await import('@pixiv/three-vrm')
  const { root, nodes, physics } = await buildPMX(parsePMX(writePMX()), async () => null)
  const bytes = await exportVRM(root, { title: 'test', mapped: nodes, physics })
  const loader = new GLTFLoader()
  loader.register(parser => new VRMLoaderPlugin(parser))
  const buffer = bytes.buffer ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : bytes
  const { vrm } = (await loader.parseAsync(buffer, '')).userData
  assert.ok(vrm.humanoid.getRawBoneNode('leftHand'))
  assert.ok(vrm.expressionManager.getExpression('blink'))
  assert.ok(vrm.expressionManager.getExpression('aa'))
  assert.ok(vrm.springBoneManager.joints.size > 0)
})

const look = () => import('../src/pmx-look.mjs')

// Converts a made-up model and reads the VRM file's own JSON back, plus what three-vrm makes of it.
async function convert(options, { pictures = async () => null } = {}) {
  const { parsePMX, buildPMX } = await load()
  const { exportVRM } = await import('../src/vrm-export.mjs')
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js')
  const { VRMLoaderPlugin } = await import('@pixiv/three-vrm')
  const built = await buildPMX(parsePMX(writePMX(options)), pictures)
  const { root, nodes, physics, colliders, follows, toon } = built
  const bytes = Buffer.from(await exportVRM(root, { title: 'test', mapped: nodes, physics, colliders, follows, toon }))
  const json = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString('utf8'))
  const loader = new GLTFLoader()
  loader.register(parser => new VRMLoaderPlugin(parser))
  const { vrm } = (await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '')).userData
  return { built, json, vrm }
}

test('an MMD ramp picture becomes where shade starts, how soft it is and its colour', async () => {
  const { rampFromColumn, shadeFromRamp } = await look()
  const lit = [255, 255, 255], dark = [200, 100, 100]
  const step = rampFromColumn([...Array(32).fill(lit), ...Array(32).fill(dark)])
  assert.deepEqual(step, { color: dark, at: 0.5, width: 0 })
  assert.equal(shadeFromRamp(step).shift, 0)
  assert.equal(shadeFromRamp(step).toony, 0.95)
  const soft = rampFromColumn(Array.from({ length: 64 }, (_, y) => lit.map((v, k) => v + (dark[k] - v) * y / 63)))
  assert.ok(soft.width > 0.7)
  assert.equal(shadeFromRamp(soft).toony, 0.5)
  assert.deepEqual(rampFromColumn(Array(64).fill(dark)), { color: dark, at: 0.5, width: 0 })
  assert.equal(rampFromColumn([]), null)
})

test('the shared ramps, the outline and the "add" shine are carried; multiply shine is not', async () => {
  const { mmdToon } = await look()
  const skin = { flags: 0x10, edgeColor: [1, 0, 0, 1], edgeSize: 1, sharedToon: 2, sphereMode: 2 }
  const sphere = {}
  const settings = mmdToon(skin, null, sphere, 1)
  assert.ok(Math.abs(settings.shade.color[0] - 0.323) < 0.01, 'toon03 is mid grey')
  assert.deepEqual(settings.outline, { width: 0.003, screen: true, color: [1, 0, 0] })
  assert.equal(settings.matcap, sphere)
  assert.equal(mmdToon({ ...skin, sphereMode: 1 }, null, sphere, 1).matcap, undefined)
  assert.equal(mmdToon(skin, null, null, 0).outline, undefined, 'edge scale 0 switches the line off')
  assert.equal(mmdToon({ ...skin, flags: 0 }, null, null, 1).outline, undefined)
})

test('a converted model carries MMD shading and outline into the VRM', async () => {
  const { json } = await convert({ toon: 2, edge: true })
  const mtoon = json.materials[0].extensions.VRMC_materials_mtoon
  assert.equal(mtoon.shadingShiftFactor, 0)
  assert.equal(mtoon.shadingToonyFactor, 0.95)
  // the piece is full red, half green and blue: the grey ramp is multiplied into each
  for (const [i, v] of [0.323, 0.069, 0.069].entries()) assert.ok(Math.abs(mtoon.shadeColorFactor[i] - v) < 0.005)
  assert.equal(mtoon.outlineWidthMode, 'screenCoordinates')
  assert.equal(mtoon.outlineWidthFactor, 0.003)
})

test('the add-shine picture is read for a piece that uses it', async () => {
  const { Texture } = await import('three')
  const { parsePMX, buildPMX } = await load()
  const loaded = async () => new Texture()
  const shine = await buildPMX(parsePMX(writePMX({ textures: ['a.png', 's.png'], sphere: 1, sphereMode: 2 })), loaded)
  assert.ok([...shine.toon.values()][0].matcap)
  const multiply = await buildPMX(parsePMX(writePMX({ textures: ['a.png', 's.png'], sphere: 1, sphereMode: 1 })), loaded)
  assert.equal([...multiply.toon.values()][0].matcap, undefined)
})

test('a helper bone that follows a share of another becomes a rotation constraint', async () => {
  const skeleton = [...SKELETON, ['肩P', '上半身', [1, 14, 0], ['左腕', 0.5]], ['逆', '上半身', [1, 14, 0], ['左腕', -1]]]
  skeleton[0] = ['センター', null, [0, 8, 0], ['左腕', 0.5]] // above its own source: it would chase itself
  const { built, json, vrm } = await convert({ skeleton })
  assert.deepEqual(built.follows.map(f => [f.bone.name, f.weight]), [['肩P', 0.5]])
  const constrained = json.nodes.filter(n => n.extensions?.VRMC_node_constraint)
  assert.deepEqual(constrained.map(n => n.name), ['肩P'])
  assert.equal(constrained[0].extensions.VRMC_node_constraint.constraint.rotation.weight, 0.5)
  assert.equal(vrm.nodeConstraintManager.constraints.size, 1)
})

test('solid bodies become shapes the strands rest against, unless masked off or started inside', async () => {
  const { MMD_UNIT } = await load()
  const bodies = [
    { bone: '前髪', mode: 1, size: [0.2, 0.2, 0.2] },
    { bone: '頭', mode: 0, position: [0, 16, 0] },
    { bone: '首', mode: 0, position: [0, 17, -1], size: [5, 5, 5] }, // the strand starts inside this one
    { bone: '上半身', mode: 0, position: [0, 10, 0], mask: 0 }, // never touches anything
    { bone: '左手首', mode: 0, position: [5, 10, 0] }, // moves with the arm when it is levelled
    { bone: '下半身', mode: 0, position: [0, 17, 0], size: [0.9, 0.9, 0.9] }, // the strand's tip is just outside it, but within its thickness
  ]
  const { built, json, vrm } = await convert({ bodies, joints: [] })
  assert.equal(built.colliders.length, 5)
  const hand = built.colliders.find(c => c.bone.name === '左手首').shape.sphere
  assert.ok(hand.offset.every(v => Math.abs(v) < 1e-6), 'still on the hand')
  assert.ok(Math.abs(hand.radius - 0.5 * MMD_UNIT) < 1e-6)
  const { colliders, colliderGroups, springs } = json.extensions.VRMC_springBone
  assert.equal(springs.length, 1)
  const touched = springs[0].colliderGroups.flatMap(g => colliderGroups[g].colliders).map(i => json.nodes[colliders[i].node].name)
  assert.deepEqual(touched.sort(), ['左手首', '頭'])
  assert.ok(Math.abs(springs[0].joints[0].hitRadius - 0.2 * MMD_UNIT) < 1e-6)
  assert.ok(vrm.springBoneManager.joints.size > 0)
})

test('face shape groups that would add up billions of points are refused', async () => {
  const { usedMorphs, UnreadablePmx } = await load()
  const points = { name: 'x', type: 1, vertices: Array(10000).fill([0, 0, 0, 0]) }
  const blink = { name: 'まばたき', type: 0, group: Array(10000).fill([1, 1]) }
  assert.throws(() => usedMorphs([blink, points]), UnreadablePmx)
})

test('copies of a face shape name are only built once', async () => {
  const { usedMorphs } = await load()
  const blink = { name: 'まばたき', type: 1, vertices: [[0, 1, 0, 0]] }
  assert.equal(usedMorphs(Array(2000).fill(blink)).length, 1)
})

test('only so many solid parts are kept for the sway strands to rest against', async () => {
  const { colliderBodies } = await import('../src/pmx-physics.mjs')
  const { Vector3 } = await import('three')
  const body = { bone: 0, mode: 0, group: 0, mask: 1, shape: 0, size: [1, 1, 1], position: [0, 0, 0], rotation: [0, 0, 0] }
  assert.equal(colliderBodies(Array(20000).fill(body), [new Vector3()], [null], 0.08).length, 1000)
})
