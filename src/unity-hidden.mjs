// Finds, on a loaded FBX, the meshes a Unity prefab had switched off. Unity 2019.3 and later name the objects inside an
// imported model by a hash (xxHash64) of their type and path, so the same hash is worked out for every object here and
// compared. A match is exact; anything that does not match is simply left shown. Needs none of three.js, so it is easy to test.

const P1 = 0x9E3779B185EBCA87n
const P2 = 0xC2B2AE3D27D4EB4Fn
const P3 = 0x165667B19E3779F9n
const P4 = 0x85EBCA77C2B2AE63n
const P5 = 0x27D4EB2F165667C5n
const u64 = value => BigInt.asUintN(64, value)
const rotate = (value, bits) => u64((value << BigInt(bits)) | (value >> BigInt(64 - bits)))
const round = (acc, lane) => u64(rotate(u64(acc + lane * P2), 31) * P1)

// XXH64 with seed 0 of the text's UTF-8 bytes, following https://github.com/Cyan4973/xxHash/blob/dev/doc/xxhash_spec.md
export function xxh64(text) {
  const bytes = new TextEncoder().encode(text)
  const view = new DataView(bytes.buffer)
  let offset = 0
  let hash = P5
  if (bytes.length >= 32) {
    const acc = [u64(P1 + P2), P2, 0n, u64(-P1)]
    for (; offset <= bytes.length - 32; offset += 32) {
      for (let lane = 0; lane < 4; lane++) acc[lane] = round(acc[lane], view.getBigUint64(offset + lane * 8, true))
    }
    hash = u64(rotate(acc[0], 1) + rotate(acc[1], 7) + rotate(acc[2], 12) + rotate(acc[3], 18))
    for (const value of acc) hash = u64((hash ^ round(0n, value)) * P1 + P4)
  }
  hash = u64(hash + BigInt(bytes.length))
  for (; offset <= bytes.length - 8; offset += 8) hash = u64(rotate(hash ^ round(0n, view.getBigUint64(offset, true)), 27) * P1 + P4)
  if (offset <= bytes.length - 4) {
    hash = u64(rotate(u64(hash ^ u64(BigInt(view.getUint32(offset, true)) * P1)), 23) * P2 + P3)
    offset += 4
  }
  for (; offset < bytes.length; offset++) hash = u64(rotate(u64(hash ^ u64(BigInt(bytes[offset]) * P5)), 11) * P1)
  hash = u64((hash ^ (hash >> 33n)) * P2)
  hash = u64((hash ^ (hash >> 29n)) * P3)
  return hash ^ (hash >> 32n)
}

// Unity writes file IDs as signed numbers.
export const fileId = text => BigInt.asIntN(64, xxh64(text)).toString()

// The loaders rename what they load (the glTF one drops dots and brackets and numbers repeats) and keep the file's own
// name here: originalName (FBX) or name (glTF).
const nameOf = node => node.userData?.originalName ?? node.userData?.name ?? node.name
const ancestors = node => { const list = []; for (let n = node; n; n = n.parent) list.unshift(n); return list }

// hidden: { names, ids } from the notes. Returns the meshes to start out hidden; never every mesh of the model.
export function hiddenMeshes(root, hidden) {
  const names = new Set(hidden?.names ?? [])
  const ids = new Set(hidden?.ids ?? [])
  if (!names.size && !ids.size) return []
  const seen = new Map() // path -> how many objects had it already (Unity counts repeats from 0)
  const off = new Set()
  root.traverse(node => {
    if (names.has(nameOf(node))) off.add(node)
    if (!ids.size) return
    // The FBX loader may or may not keep a group above the file's top node, and Unity folds a single top node into the
    // prefab root or not depending on a setting: try each reading, since only the right one can match.
    const chain = ancestors(node).map(nameOf)
    for (const skip of [0, 1, 2]) {
      const rest = chain.slice(skip)
      if (!rest.length) continue // the root itself is the whole model, never a piece
      const path = ['//RootNode/root', ...rest.filter(Boolean)].join('/')
      const index = seen.get(`${skip} ${path}`) ?? 0
      seen.set(`${skip} ${path}`, index + 1)
      const found = ids.has(fileId(`Type:GameObject->${path}${index}`))
        || ['SkinnedMeshRenderer', 'MeshRenderer'].some(type => ids.has(fileId(`Type:${type}->${path}/${type}${index}`)))
      if (found) off.add(node)
    }
  })
  const meshes = []
  let total = 0
  root.traverse(node => {
    if (!node.isMesh) return
    total++
    if (ancestors(node).some(part => off.has(part))) meshes.push(node)
  })
  return meshes.length < total ? meshes : []
}
