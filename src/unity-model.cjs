// Builds one skinned .glb from a Unity package that ships a character only in Unity's own format: the biggest prefab
// says which objects exist, and each one's text mesh asset supplies the shape. Unity is left-handed and glTF is
// right-handed, so X is mirrored everywhere. Textures are put on later from the notes, by material name.
// Everything read here comes from a downloaded file and is treated as untrusted.
const fs = require('node:fs')
const path = require('node:path')
const { documents, scalar } = require('./unity-prefab.cjs')
const { createMeshParser, decodeVertices, partIndices, UnreadableMesh } = require('./unity-mesh.cjs')
const { readPhysBone, springSettings, physicsChains } = require('./unity-physics.cjs')

const LIMITS = {
  prefab: 32 * 1024 * 1024, prefabBytes: 128 * 1024 * 1024, prefabs: 40,
  mesh: 600 * 1024 * 1024, meshBytes: 1200 * 1024 * 1024,
  transforms: 8000, renderers: 400, vertices: 2000000, deltas: 12000000, bones: 4000,
  // The built .glb. Index data is copied for every renderer and submesh, so the input limits alone do not bound it.
  glbBytes: 512 * 1024 * 1024, accessors: 100000,
}
const MIN_BONES = 15 // a character; anything with fewer is a prop or a room

// ---- prefab ----

const reference = (body, field) => new RegExp(`^ *${field}: *\\{fileID: *(-?\\d+)(?:, *guid: *([0-9a-f]{32}))?`, 'm').exec(body)
const values = (body, field, fallback) => {
  const match = new RegExp(`^ *${field}: *\\{([^}]*)\\}`, 'm').exec(body)
  if (!match) return fallback
  const out = fallback.slice()
  for (const [, key, value] of match[1].matchAll(/([xyzw]): *([-+0-9.eE]+)/g)) {
    const number = Number(value)
    if (Number.isFinite(number)) out['xyzw'.indexOf(key)] = number
  }
  return out
}
// The indented "- ..." lines under a key.
const list = (body, field) => new RegExp(`^ {2}${field}:[ \\t]*\\r?\\n((?: {2}- .*\\r?\\n?)*)`, 'm').exec(body)?.[1].split('\n').filter(Boolean) ?? []

// -> { transforms: Map id -> node, renderers: [{ object, mesh, materials, bones, weights, enabled, skinned }], physBones }
function readPrefab(text) {
  const objects = new Map()
  const transforms = new Map()
  const transformOf = new Map()
  const renderers = []
  const physBones = []
  const filters = new Map() // object id -> mesh guid
  for (const { type, id, body } of documents(text)) {
    if (type === 1) {
      const name = /^ *m_Name:[ \t]*(.*?)\s*$/m.exec(body)?.[1] ?? ''
      objects.set(id, { name: scalar(name).slice(0, 200), active: !/^ *m_IsActive: *0\b/m.test(body) })
    } else if (type === 4) {
      if (transforms.size >= LIMITS.transforms) throw new UnreadableMesh('too many objects')
      const object = reference(body, 'm_GameObject')?.[1]
      transforms.set(id, {
        id, object, father: reference(body, 'm_Father')?.[1],
        rotation: values(body, 'm_LocalRotation', [0, 0, 0, 1]),
        position: values(body, 'm_LocalPosition', [0, 0, 0]),
        scale: values(body, 'm_LocalScale', [1, 1, 1]),
      })
      transformOf.set(object, id)
    } else if (type === 33) {
      const mesh = reference(body, 'm_Mesh')?.[2]
      if (mesh) filters.set(reference(body, 'm_GameObject')?.[1], mesh)
    } else if (type === 114) {
      const physBone = readPhysBone(body)
      if (physBone) physBones.push(physBone)
    } else if ((type === 137 || type === 23) && renderers.length < LIMITS.renderers) {
      renderers.push({
        object: reference(body, 'm_GameObject')?.[1],
        mesh: type === 137 ? reference(body, 'm_Mesh')?.[2] : null,
        materials: list(body, 'm_Materials').map(line => /guid: *([0-9a-f]{32})/.exec(line)?.[1] ?? null),
        bones: type === 137 ? list(body, 'm_Bones').map(line => /fileID: *(-?\d+)/.exec(line)?.[1]) : [],
        weights: type === 137 ? list(body, 'm_BlendShapeWeights').map(line => Number(line.replace(/^ *- */, '')) || 0) : [],
        enabled: !/^ *m_Enabled: *0\b/m.test(body),
      })
    }
  }
  for (const renderer of renderers) renderer.mesh ??= filters.get(renderer.object) ?? null

  const activeInTree = object => {
    const seen = new Set()
    for (let current = object; current && !seen.has(current); current = transforms.get(transforms.get(transformOf.get(current))?.father)?.object) {
      seen.add(current)
      if (objects.get(current)?.active === false) return false
    }
    return true
  }
  for (const transform of transforms.values()) transform.name = objects.get(transform.object)?.name || 'object'
  for (const renderer of renderers) {
    renderer.name = objects.get(renderer.object)?.name || 'piece'
    renderer.transform = transformOf.get(renderer.object)
    renderer.hidden = !renderer.enabled || !activeInTree(renderer.object)
  }
  return { transforms, renderers: renderers.filter(renderer => renderer.mesh && transforms.has(renderer.transform)), physBones }
}

// The prefab that draws the most of this package's meshes with a skeleton.
function pickPrefab(prefabs, hasMesh) {
  let best = null
  for (const { file, text } of prefabs) {
    const prefab = readPrefab(text)
    const usable = prefab.renderers.filter(renderer => hasMesh(renderer.mesh))
    if (!usable.some(renderer => renderer.bones.length >= MIN_BONES)) continue
    const score = usable.filter(renderer => !renderer.hidden).length * 1000 + usable.length
    if (!best || score > best.score) best = { file, score, transforms: prefab.transforms, renderers: usable, physBones: prefab.physBones }
  }
  return best
}

// The transforms the file needs: every bone, what hangs under the skeleton, and all their parents. Parents come
// first and shallow ones before deep ones, so the real skeleton gets a plain name and copies of it do not.
function skeletonOrder(prefab, chains = []) {
  const { transforms, renderers } = prefab
  const used = new Set()
  const climb = id => { for (let current = id; transforms.has(current) && !used.has(current); current = transforms.get(current).father) used.add(current) }
  const bones = new Set()
  for (const renderer of renderers) {
    const own = renderer.bones.filter(id => transforms.has(id))
    if (renderer.bones.length) own.forEach(id => bones.add(id))
    else bones.add(renderer.transform) // a rigid piece follows its own object
  }
  bones.forEach(climb)
  // A swaying chain keeps its tip even when no mesh hangs on it: it is what the bone before it points at.
  for (const { joints } of chains) if (used.has(joints[0])) joints.forEach(climb)

  const children = new Map()
  for (const transform of transforms.values()) {
    const key = transforms.has(transform.father) ? transform.father : null
    if (!children.has(key)) children.set(key, [])
    children.get(key).push(transform)
  }
  const drawn = new Set(renderers.map(renderer => renderer.transform))
  const order = []
  const queue = [...(children.get(null) ?? [])]
  const seen = new Set()
  for (let i = 0; i < queue.length; i++) {
    const transform = queue[i]
    if (seen.has(transform.id)) continue
    seen.add(transform.id)
    const under = children.get(transform.id) ?? []
    // the end of a chain (a toe or finger tip) may move nothing but still belongs to the skeleton
    if (bones.has(transform.father) && !drawn.has(transform.id)) used.add(transform.id)
    if (used.has(transform.id)) { order.push(transform); if (bones.has(transform.father)) bones.add(transform.id) }
    queue.push(...under)
  }
  if (order.length > LIMITS.bones) throw new UnreadableMesh('too many bones')
  return order
}

function namer() {
  const taken = new Set()
  return wanted => {
    let name = wanted
    for (let n = 2; taken.has(name); n++) name = `${wanted} ${n}`
    taken.add(name)
    return name
  }
}

// ---- matrices (column-major, as glTF wants them) ----

function compose([x, y, z, w], [px, py, pz], [sx, sy, sz]) {
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    px, py, pz, 1,
  ]
}
function multiply(a, b) {
  const out = new Array(16)
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]
  return out
}
// Inverse of a matrix whose last row is 0 0 0 1; a squashed one (no inverse) becomes the identity.
function invert(m) {
  const [a, b, c, , d, e, f, , g, h, i, , x, y, z] = m
  const A = e * i - f * h, B = f * g - d * i, C = d * h - e * g
  const det = a * A + b * B + c * C
  if (!det) return compose([0, 0, 0, 1], [0, 0, 0], [1, 1, 1])
  const r = [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map(v => v / det)
  return [r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0,
    -(r[0] * x + r[3] * y + r[6] * z), -(r[1] * x + r[4] * y + r[7] * z), -(r[2] * x + r[5] * y + r[8] * z), 1]
}
// A row-major Unity matrix as a mirrored column-major one.
function mirroredBind(rows) {
  const out = new Array(16)
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) out[c * 4 + r] = ((r === 0) !== (c === 0) ? -1 : 1) * rows[r * 4 + c]
  return out
}

// ---- glb ----

function glbBuilder() {
  const chunks = []
  let length = 0
  const bufferViews = []
  const accessors = []
  const view = (array, target) => {
    const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength)
    const pad = (4 - (length % 4)) % 4
    if (length + pad + bytes.length > LIMITS.glbBytes || accessors.length >= LIMITS.accessors) throw new UnreadableMesh('too big')
    if (pad) { chunks.push(Buffer.alloc(pad)); length += pad }
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length, ...(target && { target }) })
    chunks.push(bytes)
    length += bytes.length
    return bufferViews.length - 1
  }
  const bounds = (array, size) => {
    const min = Array(size).fill(Infinity)
    const max = Array(size).fill(-Infinity)
    for (let i = 0; i < array.length; i++) {
      const at = i % size
      if (array[i] < min[at]) min[at] = array[i]
      if (array[i] > max[at]) max[at] = array[i]
    }
    return { min, max }
  }
  const TYPES = { 1: 'SCALAR', 2: 'VEC2', 3: 'VEC3', 4: 'VEC4', 16: 'MAT4' }
  const componentOf = array => (array instanceof Float32Array ? 5126 : array instanceof Uint16Array ? 5123 : 5125)
  return {
    add(array, size, { target, minMax } = {}) {
      accessors.push({ bufferView: view(array, target), componentType: componentOf(array), count: array.length / size, type: TYPES[size], ...(minMax && bounds(array, size)) })
      return accessors.length - 1
    },
    // Three-number values for a few of `count` vertices; the rest are zero.
    sparse(count, indices, values) {
      const { min, max } = bounds(values, 3)
      const accessor = { componentType: 5126, count, type: 'VEC3', min: min.map(v => Math.min(v, 0)), max: max.map(v => Math.max(v, 0)) }
      if (indices.length) accessor.sparse = { count: indices.length, indices: { bufferView: view(indices), componentType: 5125 }, values: { bufferView: view(values) } }
      else { accessor.min = [0, 0, 0]; accessor.max = [0, 0, 0] }
      accessors.push(accessor)
      return accessors.length - 1
    },
    write(file, gltf, checkSize) {
      checkSize(length)
      const tail = (4 - (length % 4)) % 4
      const json = Buffer.from(JSON.stringify({ ...gltf, accessors, bufferViews, buffers: [{ byteLength: length + tail }] }))
      const jsonPad = (4 - (json.length % 4)) % 4
      const header = Buffer.alloc(20)
      header.writeUInt32LE(0x46546c67, 0)
      header.writeUInt32LE(2, 4)
      header.writeUInt32LE(12 + 8 + json.length + jsonPad + 8 + length + tail, 8)
      header.writeUInt32LE(json.length + jsonPad, 12)
      header.writeUInt32LE(0x4e4f534a, 16)
      const binHeader = Buffer.alloc(8)
      binHeader.writeUInt32LE(length + tail, 0)
      binHeader.writeUInt32LE(0x004e4942, 4)
      const fd = fs.openSync(file, 'wx') // never overwrites
      try {
        for (const chunk of [header, json, Buffer.alloc(jsonPad, 0x20), binHeader, ...chunks, Buffer.alloc(tail)]) {
          let done = 0
          while (done < chunk.length) done += fs.writeSync(fd, chunk, done, chunk.length - done)
        }
      } finally {
        fs.closeSync(fd)
      }
    },
  }
}

// Vertex attributes and shape targets of one renderer. The shapes the prefab left turned on are built into the base.
function addGeometry(glb, mesh, renderer, jointOf, counters) {
  const vertex = decodeVertices(mesh)
  const count = mesh.vertexCount
  counters.vertices += count
  counters.deltas += mesh.deltaIndex.length
  if (counters.vertices > LIMITS.vertices || counters.deltas > LIMITS.deltas) throw new UnreadableMesh('too big')
  const { positions, normals } = vertex

  const shapes = []
  for (const [index, channel] of mesh.channels.entries()) {
    const at = channel.frameIndex + channel.frameCount - 1 // the last frame is the full shape
    const frame = channel.frameCount ? mesh.frames[at] : null
    if (!frame || frame.first + frame.count > mesh.deltaIndex.length) continue
    const full = mesh.weights[at] || 100
    const indices = mesh.deltaIndex.slice(frame.first, frame.first + frame.count)
    const moved = mesh.deltaPosition.slice(frame.first * 3, (frame.first + frame.count) * 3)
    const turned = mesh.deltaNormal.slice(frame.first * 3, (frame.first + frame.count) * 3)
    for (let i = 0; i < indices.length; i++) {
      // glTF wants sparse indices in rising order, which is how Unity writes them
      if (indices[i] >= count || (i && indices[i] <= indices[i - 1])) throw new UnreadableMesh('shape points')
    }
    const set = (renderer.weights[index] || 0) / full
    if (set) {
      for (let i = 0; i < indices.length; i++) for (let k = 0; k < 3; k++) {
        positions[indices[i] * 3 + k] += moved[i * 3 + k] * set
        if (normals) normals[indices[i] * 3 + k] += turned[i * 3 + k] * set
      }
    }
    for (let i = 0; i < indices.length; i++) { moved[i * 3] *= -1; turned[i * 3] *= -1 }
    shapes.push({ name: channel.name, indices, moved, turned })
  }

  for (let v = 0; v < count; v++) {
    positions[v * 3] *= -1
    if (!normals) continue
    normals[v * 3] *= -1
    const length = Math.hypot(normals[v * 3], normals[v * 3 + 1], normals[v * 3 + 2])
    if (length) for (let k = 0; k < 3; k++) normals[v * 3 + k] /= length
    else normals[v * 3 + 1] = 1
  }

  const joints = new Uint16Array(count * 4)
  const weights = new Float32Array(count * 4)
  for (let v = 0; v < count; v++) {
    let sum = 0
    if (renderer.bones.length && vertex.joints) {
      for (let k = 0; k < 4; k++) {
        const weight = vertex.weights[v * 4 + k]
        if (!(weight > 0)) continue
        const bone = vertex.joints[v * 4 + k]
        const joint = jointOf(bone)
        if (joint === undefined) throw new UnreadableMesh('bone number')
        joints[v * 4 + k] = joint
        weights[v * 4 + k] = weight
        sum += weight
      }
    }
    if (sum) for (let k = 0; k < 4; k++) weights[v * 4 + k] /= sum
    else { joints[v * 4] = jointOf(0) ?? 0; weights[v * 4] = 1 }
  }

  const ARRAY = { target: 34962 }
  const attributes = {
    POSITION: glb.add(positions, 3, { ...ARRAY, minMax: true }),
    JOINTS_0: glb.add(joints, 4, ARRAY),
    WEIGHTS_0: glb.add(weights, 4, ARRAY),
  }
  if (normals) attributes.NORMAL = glb.add(normals, 3, ARRAY)
  // Unity's texture coordinates are kept: the textures are put on as they are for an FBX.
  if (vertex.uvs) attributes.TEXCOORD_0 = glb.add(vertex.uvs, 2, ARRAY)
  const targets = shapes.map(shape => ({
    POSITION: glb.sparse(count, shape.indices, shape.moved),
    ...(normals && { NORMAL: glb.sparse(count, shape.indices, shape.turned) }),
  }))
  return { attributes, targets, names: shapes.map(shape => shape.name) }
}

// -> { hidden: names of switched-off pieces, materials: Map material name -> guid, physics: swaying chains by node name }
function writeGlb(file, prefab, meshes, materialName, checkSize) {
  const glb = glbBuilder()
  // A chain that no mesh hangs on is left out. A part set to reach past its last bone gets one more bone, there.
  const found = physicsChains(prefab.physBones ?? [], prefab.transforms)
  const order = skeletonOrder(prefab, found)
  const used = new Set(order.map(transform => transform.id))
  const chains = found.filter(chain => chain.joints.every(id => used.has(id)))
  for (const chain of chains) {
    if (!chain.leafEnd) continue
    const father = chain.joints.at(-1)
    const end = { id: `end of ${father}`, father, name: `${prefab.transforms.get(father).name} end`, rotation: [0, 0, 0, 1], position: chain.leafEnd, scale: [1, 1, 1] }
    order.push(end)
    chain.joints.push(end.id)
  }
  const boneName = namer()
  const nodeOf = new Map(order.map((transform, i) => [transform.id, i]))
  const world = new Map()
  const nodes = order.map(transform => {
    const [qx, qy, qz, qw] = transform.rotation
    const [px, py, pz] = transform.position
    const size = Math.hypot(qx, qy, qz, qw)
    const rotation = size ? [qx / size, -qy / size, -qz / size, qw / size] : [0, 0, 0, 1]
    const translation = [-px, py, pz]
    const local = compose(rotation, translation, transform.scale)
    world.set(transform.id, world.has(transform.father) ? multiply(world.get(transform.father), local) : local)
    return { name: boneName(transform.name), rotation, translation, scale: transform.scale }
  })
  const roots = []
  for (const [i, transform] of order.entries()) {
    const parent = nodeOf.get(transform.father)
    if (parent === undefined) roots.push(i)
    else (nodes[parent].children ??= []).push(i)
  }

  // The first skin also lists every other bone, so the whole skeleton loads as bones. The others list only their
  // own, or every mesh would work out every bone on every frame.
  const rest = order.map(transform => invert(world.get(transform.id)))
  const skins = []
  const gltfMeshes = []
  const materials = []
  const materialOf = new Map()
  const names = new Map()
  const hidden = []
  const counters = { vertices: 0, deltas: 0 }
  const material = guid => {
    if (!materialOf.has(guid)) {
      const name = boneName((guid && materialName(guid)) || 'material')
      materialOf.set(guid, materials.length)
      materials.push({ name, pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 1 } })
      if (guid) names.set(name, guid)
    }
    return materialOf.get(guid)
  }

  for (const renderer of prefab.renderers) {
    const mesh = meshes.get(renderer.mesh)
    if (!mesh) continue
    const joints = []
    const bindPose = []
    let jointOf = bone => (nodeOf.has(renderer.bones[bone]) ? bone : undefined)
    if (renderer.bones.length && mesh.bindPose.length) {
      for (const [bone, id] of renderer.bones.entries()) {
        const node = nodeOf.get(id) ?? 0
        joints.push(node)
        bindPose.push(nodeOf.has(id) && mesh.bindPose[bone] ? mirroredBind(mesh.bindPose[bone]) : rest[node])
      }
    } else {
      joints.push(nodeOf.get(renderer.transform)) // a rigid piece follows its own object
      bindPose.push(compose([0, 0, 0, 1], [0, 0, 0], [1, 1, 1]))
      jointOf = () => 0
      renderer.bones = []
    }
    let built
    try {
      built = addGeometry(glb, mesh, renderer, jointOf, counters)
    } catch (error) {
      if (renderer.hidden && error instanceof UnreadableMesh) continue // a spare piece that cannot be read is left out
      throw error
    }
    const primitives = []
    for (const [index, part] of mesh.submeshes.entries()) {
      const indices = partIndices(mesh, part)
      if (!indices?.length) continue
      for (let i = 0; i < indices.length; i += 3) { const swap = indices[i + 1]; indices[i + 1] = indices[i + 2]; indices[i + 2] = swap } // mirrored, so wound the other way
      primitives.push({
        attributes: built.attributes,
        indices: glb.add(indices, 1, { target: 34963 }),
        material: material(renderer.materials[index] ?? renderer.materials.at(-1) ?? null),
        ...(built.targets.length && { targets: built.targets }),
      })
    }
    if (!primitives.length) continue
    const name = boneName(renderer.name)
    if (!skins.length) {
      const listed = new Set(joints)
      for (const [node, matrix] of rest.entries()) if (!listed.has(node)) { joints.push(node); bindPose.push(matrix) }
    }
    skins.push({ joints, inverseBindMatrices: glb.add(Float32Array.from(bindPose.flat()), 16) })
    gltfMeshes.push({ name, primitives, ...(built.names.length && { extras: { targetNames: built.names } }) })
    roots.push(nodes.length)
    nodes.push({ name, mesh: gltfMeshes.length - 1, skin: skins.length - 1 })
    if (renderer.hidden) hidden.push(name)
  }
  if (!gltfMeshes.length || gltfMeshes.length === hidden.length) throw new UnreadableMesh('nothing to show')

  const physics = chains.map(({ joints, bone }) => {
    const at = world.get(joints[0])
    const size = Math.hypot(at[0], at[1], at[2]) // a radius is given in the bone's own units
    return {
      joints: joints.map(id => nodes[nodeOf.get(id)].name),
      ...springSettings(bone),
      hitRadius: Math.round(Math.min(0.1, bone.radius * size) * 10000) / 10000,
      collide: bone.colliders > 0,
    }
  })
  glb.write(file, { asset: { version: '2.0', generator: 'Work Mate' }, scene: 0, scenes: [{ nodes: roots }], nodes, meshes: gltfMeshes, skins, materials }, checkSize)
  return { hidden, materials: names, physics }
}

// ---- package ----

// Reads the package twice more (prefabs, then only the meshes the chosen prefab draws) and writes `<destDir>/<file>`.
// `checkSize(bytes)` throws when a file that large must not be written.
// `readEntries(wanted)` streams the package: `wanted(guid, size)` returns a sink `{ write, end }` or null.
// -> { hidden, materials: Map name -> guid, physics } or null when there is no character to build
async function buildModel({ readEntries, projectPaths, destDir, file, checkSize = () => {} }) {
  const prefabs = []
  let prefabBytes = 0
  await readEntries((guid, size) => {
    const project = projectPaths.get(guid) ?? ''
    if (!/\.prefab$/i.test(project) || size > LIMITS.prefab || prefabs.length >= LIMITS.prefabs || prefabBytes + size > LIMITS.prefabBytes) return null
    prefabBytes += size
    const chunks = []
    return { write: chunk => chunks.push(Buffer.from(chunk)), end: () => prefabs.push({ file: project, text: Buffer.concat(chunks).toString('utf8') }) }
  })

  const materialName = guid => path.posix.basename((projectPaths.get(guid) ?? '').replace(/\.mat$/i, '')).slice(0, 100)
  try {
    const prefab = pickPrefab(prefabs, guid => /\.asset$/i.test(projectPaths.get(guid) ?? ''))
    if (!prefab) {
      console.warn('unity model: no prefab here draws a character', prefabs.length)
      return null
    }
    const needed = new Set(prefab.renderers.map(renderer => renderer.mesh))
    const meshes = new Map()
    const failed = new Set()
    let meshBytes = 0
    await readEntries((guid, size) => {
      if (!needed.has(guid) || meshes.has(guid) || failed.has(guid)) return null
      if (size > LIMITS.mesh || meshBytes + size > LIMITS.meshBytes) { failed.add(guid); return null }
      meshBytes += size
      const parser = createMeshParser()
      const guard = step => {
        if (failed.has(guid)) return
        try { step() } catch (error) {
          if (!(error instanceof UnreadableMesh)) throw error
          console.warn('unity mesh not read:', projectPaths.get(guid), error.message)
          failed.add(guid)
        }
      }
      return { write: chunk => guard(() => parser.write(chunk)), end: () => guard(() => meshes.set(guid, parser.end())) }
    })
    // A character with a missing body or head is worse than none, so every piece that would be shown has to be read.
    if (prefab.renderers.some(renderer => !renderer.hidden && !meshes.has(renderer.mesh))) return null

    fs.mkdirSync(destDir, { recursive: true })
    return writeGlb(path.join(destDir, file), prefab, meshes, materialName, checkSize)
  } catch (error) {
    if (!(error instanceof UnreadableMesh)) throw error
    console.warn('unity model not built:', error.message)
    return null
  }
}

module.exports = { buildModel, readPrefab, pickPrefab, LIMITS }
