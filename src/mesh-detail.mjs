// Makes a loaded 3D model lighter by dropping triangles (meshoptimizer's simplifier, bundled with three.js).
// Only the index list shrinks: every vertex stays where it is, so bones, skin weights and face shapes still match.
import { BufferAttribute } from 'three'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js'

// Meshes under this many triangles (eyes, small accessories) are left alone: nothing to gain, and they show flaws first.
const MIN_TRIANGLES = 2000
// How far a simplified surface may drift from the original, as a share of the mesh's own size.
const MAX_ERROR = 0.03

// -> { before, after, meshes } triangle counts over the whole model. ratio 1 changes nothing.
export async function reduceDetail(root, ratio) {
  const stats = { before: 0, after: 0, meshes: 0 }
  const meshes = []
  root.traverse(node => {
    if (node.geometry?.attributes?.position && (node.isMesh || node.isSkinnedMesh)) meshes.push(node)
  })
  const seen = new Set()
  for (const mesh of meshes) {
    let geometry = mesh.geometry
    if (seen.has(geometry)) continue
    seen.add(geometry)
    // OBJ and FBX files come without an index list. Welding identical corners gives one, without moving anything,
    // but only when the mesh has no face shapes (they are stored per corner and would not follow the merge).
    // A mesh with several material groups is left exactly as it is (welding would scramble its groups).
    if (!geometry.index && ratio < 1 && geometry.groups.length <= 1 && !Object.keys(geometry.morphAttributes).length && geometry.attributes.position.count / 3 >= MIN_TRIANGLES) {
      geometry = mergeVertices(geometry)
      mesh.geometry = geometry
      seen.add(geometry)
    }
    if (!geometry.index) continue
    const count = geometry.index.count
    stats.before += count / 3
    stats.after += count / 3
    // A mesh with several material groups points into its index list by range, which a shorter list would break.
    if (ratio >= 1 || count / 3 < MIN_TRIANGLES || geometry.groups.length > 1) continue
    await MeshoptSimplifier.ready
    const position = geometry.attributes.position
    if (position.isInterleavedBufferAttribute || position.itemSize !== 3) continue
    const target = Math.max(3, Math.floor(count * ratio / 3) * 3)
    const [indices] = MeshoptSimplifier.simplify(new Uint32Array(geometry.index.array), position.array, 3, target, MAX_ERROR, [])
    if (!indices.length || indices.length >= count) continue
    geometry.setIndex(new BufferAttribute(position.count > 65535 ? indices : Uint16Array.from(indices), 1))
    stats.after -= (count - indices.length) / 3
    stats.meshes++
    if (geometry.groups.length === 1) geometry.groups[0].count = indices.length
  }
  return stats
}
