// Reads MikuMikuDance .pmx models (mesh, bones, face shapes, sway bones) and builds a three.js character from them, in metres,
// facing +Z, arms out level, so vrm-export.mjs can write it as a VRM. The file comes from a download: every count and index is
// checked. The toon look, outlines, shine pictures, part-turning helper bones and physics bodies are carried over as their
// nearest VRM features (pmx-look.mjs, pmx-physics.mjs). IK is not needed: nothing here plays MMD motion files.
import {
  Bone, BufferAttribute, BufferGeometry, Color, DoubleSide, FrontSide, Group, Matrix4, MeshStandardMaterial,
  Quaternion, RepeatWrapping, Skeleton, SkinnedMesh, SRGBColorSpace, Vector3,
} from 'three'
import { mapExpressions, synthesizeMoods } from './vrm-expressions.mjs'
import { SPRING_SETTINGS } from './vrm-springs.mjs'
import { HIDDEN_FLAG } from './parts.mjs'
import { imageColumn, mmdToon, rampFromColumn } from './pmx-look.mjs'
import { colliderBodies, fitChains } from './pmx-physics.mjs'

const LIMITS = { vertices: 2000000, indices: 12000000, textures: 2000, materials: 500, bones: 4000, morphs: 2000, offsets: 4000000, other: 20000, text: 1 << 20 }
// Group face shapes add up other shapes' points; without a cap on the total, a small file could ask for billions.
const MAX_SHAPE_WORK = 8000000
export const MMD_UNIT = 0.08 // metres per MMD unit

export class UnreadablePmx extends Error {}
const bad = what => { throw new UnreadablePmx('This .pmx file cannot be read: ' + what + '.') }

// ---- file ----

function reader(input) {
  const bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let at = 0
  const take = size => { if (size < 0 || at + size > bytes.length) bad('it ends too early'); const here = at; at += size; return here }
  const r = {
    u8: () => view.getUint8(take(1)),
    u16: () => view.getUint16(take(2), true),
    i32: () => view.getInt32(take(4), true),
    f32: () => { const value = view.getFloat32(take(4), true); return Number.isFinite(value) ? value : 0 },
    floats: n => Array.from({ length: n }, () => r.f32()),
    skip: size => { take(size) },
    bytes: size => bytes.subarray(take(size), at),
    // A count is only believed when the file is long enough to hold that many of the smallest possible record.
    count: (limit, smallest) => { const n = r.i32(); if (n < 0 || n > limit || n * smallest > bytes.length - at) bad('a count is out of range'); return n },
    get left() { return bytes.length - at },
  }
  return r
}

export function parsePMX(input) {
  const r = reader(input)
  if (String.fromCharCode(...r.bytes(4)) !== 'PMX ') bad('it is not a PMX model')
  const version = Math.round(r.f32() * 10) / 10
  if (version !== 2 && version !== 2.1) bad('only PMX 2.0 and 2.1 are supported')
  const globals = r.bytes(r.u8())
  if (globals.length < 8) bad('its header is too short')
  const [encoding, extraUVs, vertexSize, textureSize, materialSize, boneSize, morphSize, rigidSize] = globals
  if (extraUVs > 4 || [vertexSize, textureSize, materialSize, boneSize, morphSize, rigidSize].some(size => size !== 1 && size !== 2 && size !== 4)) bad('its header is wrong')
  const decoder = new TextDecoder(encoding === 1 ? 'utf-8' : 'utf-16le')
  const text = () => { const size = r.i32(); if (size < 0 || size > LIMITS.text) bad('a name is too long'); return decoder.decode(r.bytes(size)) }
  // Vertex numbers of 1 or 2 bytes are unsigned; every other index is signed, -1 meaning none.
  const vertexIndex = () => (vertexSize === 1 ? r.u8() : vertexSize === 2 ? r.u16() : r.i32())
  const index = size => { const value = size === 1 ? r.u8() : size === 2 ? r.u16() : r.i32(); return size === 1 ? (value << 24) >> 24 : size === 2 ? (value << 16) >> 16 : value }

  const name = text()
  text(); text(); text() // English name and both comments

  const vertexCount = r.count(LIMITS.vertices, 38)
  const positions = new Float32Array(vertexCount * 3), normals = new Float32Array(vertexCount * 3), uvs = new Float32Array(vertexCount * 2)
  const skinIndex = new Int32Array(vertexCount * 4), skinWeight = new Float32Array(vertexCount * 4)
  const edgeScale = new Float32Array(vertexCount)
  for (let v = 0; v < vertexCount; v++) {
    for (let i = 0; i < 3; i++) positions[v * 3 + i] = r.f32()
    for (let i = 0; i < 3; i++) normals[v * 3 + i] = r.f32()
    for (let i = 0; i < 2; i++) uvs[v * 2 + i] = r.f32()
    r.skip(extraUVs * 16)
    const type = r.u8()
    const bone = i => { skinIndex[v * 4 + i] = index(boneSize) }
    const weight = (i, value) => { skinWeight[v * 4 + i] = value }
    if (type === 0) { bone(0); weight(0, 1) }
    else if (type === 1 || type === 3) { bone(0); bone(1); const w = r.f32(); weight(0, w); weight(1, 1 - w); if (type === 3) r.skip(36) }
    else if (type === 2 || type === 4) { for (let i = 0; i < 4; i++) bone(i); for (let i = 0; i < 4; i++) weight(i, r.f32()) }
    else bad('a vertex has an unknown weight type')
    edgeScale[v] = r.f32()
  }

  const indexCount = r.count(LIMITS.indices, vertexSize)
  if (indexCount % 3) bad('its triangles do not add up')
  const indices = new Uint32Array(indexCount)
  for (let i = 0; i < indexCount; i++) { const v = vertexIndex(); if (v < 0 || v >= vertexCount) bad('a triangle points outside the model'); indices[i] = v }

  const textures = Array.from({ length: r.count(LIMITS.textures, 4) }, text)

  let drawn = 0
  const materials = Array.from({ length: r.count(LIMITS.materials, 84) }, () => {
    const material = { name: text() }
    text()
    material.diffuse = r.floats(4)
    r.skip(16) // specular colour and power
    material.ambient = r.floats(3)
    material.flags = r.u8()
    material.edgeColor = r.floats(4)
    material.edgeSize = r.f32()
    material.texture = index(textureSize)
    material.sphere = index(textureSize)
    material.sphereMode = r.u8() // 1 multiplies, 2 adds, 3 is a second picture
    // The toon ramp is either the model's own picture or one of MMD's ten built-in ones.
    if (r.u8() === 0) material.toon = index(textureSize); else material.sharedToon = r.u8()
    text() // memo
    material.count = r.i32()
    if (material.count < 0 || material.count % 3 || drawn + material.count > indexCount) bad('a material is larger than the model')
    material.start = drawn
    drawn += material.count
    return material
  })

  const bones = Array.from({ length: r.count(LIMITS.bones, 26) }, () => {
    const bone = { name: text() }
    text()
    bone.position = r.floats(3)
    bone.parent = index(boneSize)
    r.skip(4) // layer
    const flags = r.u16()
    if (flags & 0x0001) index(boneSize); else r.skip(12)
    if (flags & 0x0300) {
      const source = index(boneSize), ratio = r.f32()
      if (flags & 0x0100) bone.follows = { source, ratio }
      else bone.slides = { source, ratio }
    }
    if (flags & 0x0400) r.skip(12)
    if (flags & 0x0800) r.skip(24)
    if (flags & 0x2000) r.skip(4)
    if (flags & 0x0020) {
      bone.ik = { target: index(boneSize), links: [] }
      r.skip(8)
      const links = r.count(LIMITS.bones, boneSize + 1)
      for (let i = 0; i < links; i++) { bone.ik.links.push(index(boneSize)); if (r.u8() === 1) r.skip(24) }
    }
    return bone
  })
  bones.forEach(bone => { if (bone.parent < -1 || bone.parent >= bones.length) bone.parent = -1 })
  // A loop of parents would never end when walked: cut it.
  bones.forEach((bone, i) => {
    const seen = new Set([i])
    for (let child = i; bones[child].parent >= 0; child = bones[child].parent) {
      if (seen.has(bones[child].parent)) { bones[child].parent = -1; break }
      seen.add(bones[child].parent)
    }
  })

  let offsetTotal = 0
  const morphs = Array.from({ length: r.count(LIMITS.morphs, 14) }, () => {
    const morph = { name: text() }
    text()
    r.skip(1) // panel
    morph.type = r.u8()
    const count = r.count(LIMITS.offsets, 1)
    offsetTotal += count
    if (offsetTotal > LIMITS.offsets) bad('it has too many face shapes')
    if (morph.type === 1) morph.vertices = Array.from({ length: count }, () => [vertexIndex(), r.f32(), r.f32(), r.f32()])
    else if (morph.type === 0) morph.group = Array.from({ length: count }, () => [index(morphSize), r.f32()])
    else {
      const size = { 2: boneSize + 28, 8: materialSize + 113, 9: morphSize + 4, 10: rigidSize + 25 }[morph.type] ?? (morph.type >= 3 && morph.type <= 7 ? vertexSize + 16 : bad('a face shape has an unknown type'))
      r.skip(count * size)
    }
    return morph
  })

  for (let i = r.count(LIMITS.other, 13); i > 0; i--) { // display frames
    text(); text()
    r.skip(1)
    for (let n = r.count(LIMITS.other, 2); n > 0; n--) { const kind = r.u8(); index(kind === 0 ? boneSize : morphSize) }
  }
  const rigidBodies = Array.from({ length: r.count(LIMITS.other, 70) }, () => {
    text(); text()
    const body = { bone: index(boneSize), group: r.u8(), mask: r.u16(), shape: r.u8() } // shape: 0 sphere, 1 box, 2 capsule
    body.size = r.floats(3)
    body.position = r.floats(3)
    body.rotation = r.floats(3)
    body.mass = r.f32()
    body.damping = r.f32()
    body.spin = r.f32() // damping of the turning
    r.skip(8) // bounce and friction
    body.mode = r.u8() // 0 follows its bone, 1 and 2 are moved by the physics
    return body
  })
  const joints = Array.from({ length: r.count(LIMITS.other, 100) }, () => {
    text(); text()
    r.skip(1)
    const joint = { a: index(rigidSize), b: index(rigidSize) }
    r.skip(24) // where it sits and how it is turned
    r.skip(24) // how far it may slide
    joint.turnMin = r.floats(3)
    joint.turnMax = r.floats(3)
    r.skip(12) // the spring against sliding
    joint.spring = r.floats(3)
    return joint
  })
  if (version === 2 && r.left) bad('it has data left over')

  return { name, positions, normals, uvs, skinIndex, skinWeight, indices, textures, materials, bones, morphs, rigidBodies, joints, edgeScale }
}

// ---- bones ----

const plain = name => String(name).normalize('NFKC').trim()

// MMD's bone names are standard Japanese ones. -> { vrmBoneName: bone index }
export function mapPmxBones(bones) {
  const byName = new Map()
  bones.forEach((bone, i) => { const key = plain(bone.name); if (!byName.has(key)) byName.set(key, i) })
  const out = {}
  const put = (vrm, ...names) => {
    const found = names.map(n => byName.get(n)).find(i => i !== undefined && !Object.values(out).includes(i))
    if (found !== undefined) out[vrm] = found
  }
  put('hips', '下半身', '腰', 'センター')
  put('spine', '上半身')
  put('chest', '上半身2')
  put('upperChest', '上半身3')
  put('neck', '首')
  put('head', '頭')
  put('jaw', 'あご')
  for (const [side, mark] of [['left', '左'], ['right', '右']]) {
    put(side + 'Eye', mark + '目')
    put(side + 'Shoulder', mark + '肩')
    put(side + 'UpperArm', mark + '腕')
    put(side + 'LowerArm', mark + 'ひじ')
    put(side + 'Hand', mark + '手首')
    put(side + 'UpperLeg', mark + '足')
    put(side + 'LowerLeg', mark + 'ひざ')
    put(side + 'Foot', mark + '足首')
    put(side + 'Toes', mark + '足先EX', mark + 'つま先')
    // A thumb with a bone numbered 0 has three joints of its own; without it the numbering starts one later.
    const thumb = byName.has(mark + '親指0') ? [0, 1, 2] : [1, 2]
    thumb.forEach((n, i) => put(side + 'Thumb' + ['Metacarpal', 'Proximal', 'Distal'][i], mark + '親指' + n))
    for (const [finger, word] of [['Index', '人指'], ['Middle', '中指'], ['Ring', '薬指'], ['Little', '小指']]) {
      ;['Proximal', 'Intermediate', 'Distal'].forEach((joint, i) => put(side + finger + joint, mark + word + (i + 1)))
    }
  }
  return out
}

const isUnder = (parents, i, ancestor) => { for (let p = parents[i]; p >= 0; p = parents[p]) if (p === ancestor) return true; return false }

// Everything a three.js tree needs, worked out as plain numbers: metres, +Z forward, hips above the spine and legs, the
// weights of MMD's helper bones moved onto the bones that will really be turned, and the arms level.
export function preparePMX(data) {
  const { bones } = data
  const map = mapPmxBones(bones)
  const parents = bones.map(bone => bone.parent)
  const adopt = (child, parent) => {
    if (child === undefined || parent === undefined || child === parent || isUnder(parents, parent, child)) return
    parents[child] = parent
  }
  const moved = new Map() // bone -> the bone that takes its weights
  if (map.hips !== undefined) {
    for (let p = parents[map.hips]; p >= 0; p = parents[p]) if (!Object.values(map).includes(p)) moved.set(p, map.hips)
    // In MMD the upper body hangs beside the lower body; a VRM wants the spine and legs below the hips.
    for (const child of [map.spine, map.leftUpperLeg, map.rightUpperLeg]) if (child !== undefined && !isUnder(parents, child, map.hips)) adopt(child, map.hips)
  }
  // "D" bones copy another bone's turn through MMD's own machinery, which a VRM does not have.
  const mapped = new Set(Object.values(map))
  bones.forEach((bone, i) => {
    const follows = bone.follows
    if (!follows || mapped.has(i) || !mapped.has(follows.source) || Math.abs(follows.ratio - 1) > 0.01) return
    moved.set(i, follows.source)
  })
  for (const [from, to] of moved) {
    if (from === map.hips || isUnder(parents, map.hips ?? -1, from)) continue
    parents.forEach((parent, child) => { if (parent === from) adopt(child, to) })
  }

  const place = list => { const out = new Float32Array(list.length); for (let i = 0; i < list.length; i += 3) { out[i] = list[i] * MMD_UNIT; out[i + 1] = list[i + 1] * MMD_UNIT; out[i + 2] = -list[i + 2] * MMD_UNIT } return out }
  const positions = place(data.positions)
  const normals = new Float32Array(data.normals.length)
  for (let i = 0; i < normals.length; i += 3) { normals[i] = data.normals[i]; normals[i + 1] = data.normals[i + 1]; normals[i + 2] = -data.normals[i + 2] }
  const bonePositions = bones.map(bone => new Vector3(bone.position[0] * MMD_UNIT, bone.position[1] * MMD_UNIT, -bone.position[2] * MMD_UNIT))

  const vertexCount = positions.length / 3
  const skinIndex = new Uint16Array(vertexCount * 4), skinWeight = new Float32Array(vertexCount * 4)
  for (let v = 0; v < vertexCount; v++) {
    let total = 0
    for (let k = 0; k < 4; k++) {
      let bone = data.skinIndex[v * 4 + k]
      const weight = data.skinWeight[v * 4 + k]
      if (bone < 0 || bone >= bones.length || !(weight > 0)) continue
      bone = moved.get(bone) ?? bone
      skinIndex[v * 4 + k] = bone
      skinWeight[v * 4 + k] = weight
      total += weight
    }
    if (total > 0) for (let k = 0; k < 4; k++) skinWeight[v * 4 + k] /= total
    else skinWeight[v * 4] = 1
  }

  const morphs = data.morphs.map(morph => ({
    name: morph.name,
    type: morph.type,
    group: morph.group,
    vertices: morph.vertices?.filter(([v]) => v >= 0 && v < vertexCount).map(([v, x, y, z]) => [v, x * MMD_UNIT, y * MMD_UNIT, -z * MMD_UNIT]),
  }))

  // MMD rests with the arms hanging at an angle (an "A" pose); a VRM rests with them level (a "T" pose).
  const turns = bones.map(() => null)
  for (const side of ['left', 'right']) {
    const chain = [map[side + 'UpperArm'], map[side + 'LowerArm'], map[side + 'Hand']]
    if (chain.includes(undefined)) continue
    for (const [joint, next] of [[chain[0], chain[1]], [chain[1], chain[2]]]) {
      const pivot = bonePositions[joint].clone()
      const along = bonePositions[next].clone().sub(pivot)
      if (along.lengthSq() < 1e-10) continue
      const level = new Vector3(Math.sign(along.x) || (side === 'left' ? 1 : -1), 0, 0)
      const turn = new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(along.normalize(), level))
      const around = new Matrix4().makeTranslation(pivot.x, pivot.y, pivot.z).multiply(turn).multiply(new Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z))
      bones.forEach((_, i) => {
        if (i !== joint && !isUnder(parents, i, joint)) return
        turns[i] = (turns[i] ?? new Matrix4()).premultiply(around)
        bonePositions[i].applyMatrix4(around)
      })
    }
  }
  const blend = new Array(16)
  const linear = new Map() // vertex -> the turning part of its blended matrix, for its face-shape offsets
  const identity = new Matrix4()
  for (let v = 0; v < vertexCount; v++) {
    let turned = false
    for (let k = 0; k < 4; k++) if (skinWeight[v * 4 + k] && turns[skinIndex[v * 4 + k]]) turned = true
    if (!turned) continue
    blend.fill(0)
    for (let k = 0; k < 4; k++) {
      const weight = skinWeight[v * 4 + k]
      if (!weight) continue
      const elements = (turns[skinIndex[v * 4 + k]] ?? identity).elements
      for (let e = 0; e < 16; e++) blend[e] += elements[e] * weight
    }
    const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2]
    const nx = normals[v * 3], ny = normals[v * 3 + 1], nz = normals[v * 3 + 2]
    for (let row = 0; row < 3; row++) {
      positions[v * 3 + row] = blend[row] * x + blend[4 + row] * y + blend[8 + row] * z + blend[12 + row]
      normals[v * 3 + row] = blend[row] * nx + blend[4 + row] * ny + blend[8 + row] * nz
    }
    const length = Math.hypot(normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2]) || 1
    for (let row = 0; row < 3; row++) normals[v * 3 + row] /= length
    linear.set(v, blend.slice())
  }
  for (const morph of morphs) {
    for (const offset of morph.vertices ?? []) {
      const m = linear.get(offset[0])
      if (!m) continue
      const [, x, y, z] = offset
      for (let row = 0; row < 3; row++) offset[1 + row] = m[row] * x + m[4 + row] * y + m[8 + row] * z
    }
  }

  // MMD mirrors along Z compared with VRM, which turns every triangle inside out: swap two corners.
  const indices = data.indices.slice()
  for (let i = 0; i < indices.length; i += 3) { indices[i + 1] = data.indices[i + 2]; indices[i + 2] = data.indices[i + 1] }

  const taken = new Set()
  const names = bones.map(bone => {
    const wanted = bone.name || 'bone'
    let name = wanted
    for (let n = 2; taken.has(name); n++) name = `${wanted} ${n}`
    taken.add(name)
    return name
  })

  const humanoid = new Set(Object.values(map))
  const colliders = colliderBodies(data.rigidBodies, bonePositions, turns, MMD_UNIT)
  const physics = fitChains(swayChains(data.rigidBodies, names, parents, humanoid), { rigidBodies: data.rigidBodies, joints: data.joints, names, bonePositions, colliders, unit: MMD_UNIT })
  const swaying = new Set(physics.flatMap(chain => chain.joints))

  return {
    name: data.name, positions, normals, uvs: data.uvs, skinIndex, skinWeight, indices, textures: data.textures, materials: data.materials,
    bones: bones.map((_, i) => ({ name: names[i], parent: parents[i], position: bonePositions[i] })),
    morphs, map, physics, colliders, edgeScale: data.edgeScale,
    follows: partTurns(bones, parents, humanoid, moved, names, swaying),
  }
}

// Helper bones MMD turns by a share of another bone's turn (shoulder and twist helpers) become VRM rotation constraints.
// Only a source that really moves counts, and never one below the helper itself, which would chase its own turn.
function partTurns(bones, parents, humanoid, moved, names, swaying) {
  const out = []
  const moving = new Set(humanoid)
  for (let found = true; found;) {
    found = false
    bones.forEach((bone, i) => {
      if (!bone.follows || moving.has(i) || moved.has(i) || swaying.has(names[i])) return
      const source = moved.get(bone.follows.source) ?? bone.follows.source
      const { ratio } = bone.follows
      if (!(ratio > 0 && ratio <= 1.01) || !moving.has(source) || source === i || isUnder(parents, source, i)) return
      out.push({ bone: i, source, weight: Math.min(1, ratio) })
      moving.add(i)
      found = true
    })
  }
  return out
}

const NO_SWAY = /胸|乳|おっぱい|breast|bust/i

// The bones MMD's physics moves (hair, skirt, ribbons) become swaying chains. -> the shape namedChains() reads
export function swayChains(rigidBodies, names, parents, humanoid = new Set()) {
  const sway = new Set(rigidBodies.filter(body => body.mode > 0 && body.bone >= 0 && body.bone < names.length && !humanoid.has(body.bone) && !NO_SWAY.test(names[body.bone])).map(body => body.bone))
  const children = names.map(() => [])
  parents.forEach((parent, i) => { if (parent >= 0) children[parent].push(i) })
  const chains = []
  const walk = start => {
    const joints = []
    for (let i = start; i !== undefined;) {
      joints.push(i)
      const [next, ...others] = children[i].filter(child => sway.has(child))
      others.forEach(walk)
      // the bone after the last swaying one only marks where the strand ends
      if (next === undefined && children[i].length) joints.push(children[i][0])
      i = next
    }
    if (joints.length >= 2) chains.push({ joints: joints.map(i => names[i]), ...SPRING_SETTINGS.hair, up: false, hitRadius: 0.02, collide: true })
  }
  for (const i of sway) if (!sway.has(parents[i])) walk(i)
  return chains
}

// ---- pictures ----

// A picture's path as the model writes it, made safe to join onto the model's folder; null when it would leave that folder.
export function safeTexturePath(written) {
  const parts = String(written).replace(/\\/g, '/').split('/').filter(part => part && part !== '.')
  if (!parts.length || /^\//.test(String(written).replace(/\\/g, '/')) || parts.some(part => part === '..' || part.includes(':'))) return null
  return parts.join('/')
}

// How a picture's see-through parts should be drawn, from the alpha found where the mesh actually uses it.
export function alphaMode(values) {
  let clear = 0, partial = 0
  for (const value of values) {
    if (value < 16) clear++
    else if (value < 240) partial++
  }
  if (partial > values.length * 0.05) return 'blend'
  return clear + partial > 0 ? 'cutout' : 'opaque'
}

// The alpha of a loaded picture under each triangle's corners and middle. null where it cannot be read (no page, no picture).
function sampleAlpha(image, uvs, indices) {
  if (typeof document === 'undefined' || !image?.width) return null
  const canvas = document.createElement('canvas')
  canvas.width = Math.min(1024, image.width)
  canvas.height = Math.min(1024, image.height)
  const context = canvas.getContext('2d', { willReadFrequently: true })
  let source = image
  if (image.data) { // a TGA loaded by three.js is raw pixels, which drawImage refuses
    source = document.createElement('canvas')
    source.width = image.width
    source.height = image.height
    source.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(image.data.buffer, image.data.byteOffset, image.data.length), image.width, image.height), 0, 0)
  }
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
  const at = (u, v) => data[((Math.floor((v - Math.floor(v)) * canvas.height) % canvas.height) * canvas.width + (Math.floor((u - Math.floor(u)) * canvas.width) % canvas.width)) * 4 + 3]
  const values = []
  for (let i = 0; i < indices.length; i += 3) {
    let u = 0, v = 0
    for (let k = 0; k < 3; k++) {
      const a = uvs[indices[i + k] * 2], b = uvs[indices[i + k] * 2 + 1]
      values.push(at(a, b))
      u += a / 3
      v += b / 3
    }
    values.push(at(u, v))
  }
  return values
}

// ---- three.js ----

// The face shapes a VRM can use; the hundred or so others in an MMD model would only take memory.
export function usedMorphs(morphs) {
  const names = morphs.filter(morph => morph.type === 0 || morph.type === 1).map(morph => morph.name)
  const expressions = mapExpressions(names)
  const wanted = new Set([...Object.values(expressions).flat(), ...Object.values(synthesizeMoods(names, expressions)).flat().map(([name]) => name)])
  const out = []
  let work = 0
  for (const morph of morphs) {
    if (!wanted.delete(morph.name)) continue // the first shape of a name; a copy would add nothing
    const offsets = new Map()
    const add = (vertices, weight) => {
      work += (vertices?.length ?? 0) + 1
      if (work > MAX_SHAPE_WORK) bad('its face shapes are too large')
      for (const [v, x, y, z] of vertices ?? []) {
        const sum = offsets.get(v) ?? [0, 0, 0]
        sum[0] += x * weight; sum[1] += y * weight; sum[2] += z * weight
        offsets.set(v, sum)
      }
    }
    if (morph.type === 1) add(morph.vertices, 1)
    for (const [i, weight] of morph.group ?? []) add(morphs[i]?.vertices, weight)
    if (offsets.size) out.push({ name: morph.name, offsets })
  }
  return out
}

// The vertices a material and a face shape have in common, walking the smaller of the two: a model may have hundreds of each.
function* shared(local, offsets) {
  if (local.size < offsets.size) { for (const [v, n] of local) { const offset = offsets.get(v); if (offset) yield [n, offset] } }
  else for (const [v, offset] of offsets) { const n = local.get(v); if (n !== undefined) yield [n, offset] }
}

// `loadTexture(path)` -> Promise of a three.js Texture, or null.
// -> { root, nodes: { vrmBoneName: Bone }, physics, colliders, follows, toon: Map(material -> settings), dropped }
export async function buildPMX(data, loadTexture) {
  const ready = preparePMX(data)
  const bones = ready.bones.map(({ name }) => { const bone = new Bone(); bone.name = name; bone.userData.name = name; return bone })
  const root = new Group()
  ready.bones.forEach(({ parent, position }, i) => {
    bones[i].position.copy(position)
    if (parent >= 0) { bones[i].position.sub(ready.bones[parent].position); bones[parent].add(bones[i]) }
    else root.add(bones[i])
  })
  root.updateMatrixWorld(true)
  const skeleton = new Skeleton(bones)

  const morphs = usedMorphs(ready.morphs)
  const pictures = new Map()
  let dropped = 0
  const picture = async i => {
    const path = i >= 0 && i < ready.textures.length ? safeTexturePath(ready.textures[i]) : null
    if (!path) return null
    if (!pictures.has(path)) {
      pictures.set(path, Promise.resolve(loadTexture(path)).catch(() => null).then(texture => {
        if (!texture) { dropped++; return null }
        texture.flipY = false
        texture.colorSpace = SRGBColorSpace
        texture.wrapS = texture.wrapT = RepeatWrapping
        texture.needsUpdate = true
        return texture
      }))
    }
    return pictures.get(path)
  }

  const toon = new Map()
  for (const source of ready.materials) {
    if (!source.count) continue
    const used = ready.indices.subarray(source.start, source.start + source.count)
    const local = new Map()
    const index = new Uint32Array(used.length)
    for (let i = 0; i < used.length; i++) {
      let n = local.get(used[i])
      if (n === undefined) local.set(used[i], n = local.size)
      index[i] = n
    }
    const take = (from, size) => {
      const out = new from.constructor(local.size * size)
      for (const [v, n] of local) for (let k = 0; k < size; k++) out[n * size + k] = from[v * size + k]
      return new BufferAttribute(out, size)
    }
    const geometry = new BufferGeometry()
    geometry.setIndex(new BufferAttribute(index, 1))
    geometry.setAttribute('position', take(ready.positions, 3))
    geometry.setAttribute('normal', take(ready.normals, 3))
    geometry.setAttribute('uv', take(ready.uvs, 2))
    geometry.setAttribute('skinIndex', take(ready.skinIndex, 4))
    geometry.setAttribute('skinWeight', take(ready.skinWeight, 4))
    const shapes = morphs.filter(morph => !shared(local, morph.offsets).next().done)
    if (shapes.length) {
      geometry.morphTargetsRelative = true
      geometry.morphAttributes.position = shapes.map(morph => {
        const out = new Float32Array(local.size * 3)
        for (const [n, offset] of shared(local, morph.offsets)) out.set(offset, n * 3)
        const attribute = new BufferAttribute(out, 3)
        attribute.name = morph.name
        return attribute
      })
    }

    const map = await picture(source.texture)
    const [red, green, blue, opacity] = source.diffuse
    const material = new MeshStandardMaterial({
      name: source.name, roughness: 1, metalness: 0, map,
      color: map ? new Color(1, 1, 1) : new Color().setRGB(red, green, blue, SRGBColorSpace),
      side: source.flags & 0x01 ? DoubleSide : FrontSide,
    })
    const alphas = map ? sampleAlpha(map.image, ready.uvs, used) : null
    const mode = opacity > 0 && opacity < 0.99 ? 'blend' : alphas ? alphaMode(alphas) : 'opaque'
    if (mode === 'blend') { material.transparent = true; material.opacity = opacity > 0 ? Math.min(1, opacity) : 1 }
    else if (mode === 'cutout') material.alphaTest = 0.5

    const own = source.toon >= 0 ? await picture(source.toon) : null
    const column = own ? imageColumn(own.image) : null
    const sphere = source.sphereMode === 2 ? await picture(source.sphere) : null
    let edge = 0
    for (const v of local.keys()) edge += ready.edgeScale[v]
    toon.set(material, mmdToon(source, column && rampFromColumn(column), sphere, edge / local.size))

    const mesh = new SkinnedMesh(geometry, material)
    mesh.name = source.name || 'piece'
    if (shapes.length) {
      mesh.morphTargetDictionary = Object.fromEntries(shapes.map((morph, i) => [morph.name, i]))
      mesh.morphTargetInfluences = shapes.map(() => 0)
    }
    // MMD hides a piece (a blush, another outfit) by making it fully see-through.
    if (opacity <= 0) mesh.userData[HIDDEN_FLAG] = true
    root.add(mesh)
    mesh.bind(skeleton, new Matrix4())
  }

  const nodes = Object.fromEntries(Object.entries(ready.map).map(([name, i]) => [name, bones[i]]))
  const colliders = ready.colliders.map(c => ({ bone: bones[c.bone], shape: c.shape }))
  const follows = ready.follows.map(f => ({ bone: bones[f.bone], source: bones[f.source], weight: f.weight }))
  return { root, nodes, physics: ready.physics, colliders, follows, toon, dropped }
}
