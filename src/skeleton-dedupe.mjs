// Some FBX files (Unity-chan's, for one) load with a separate copy of the whole skeleton for every skinned mesh, nested inside each other.
// A VRM can only move one skeleton, so the copies are folded into one: the first bone of each name stays, every mesh is bound to those
// bones, and the extra copies are removed. Copies sit at the same place in the bind pose, so nothing moves.
import { Skeleton } from 'three'

// Folds duplicate bones of `root` in place. -> number of bones removed (0 when each name appears once).
export function dedupeSkeleton(root) {
  root.updateMatrixWorld(true)
  const keep = new Map() // name -> the bone that stays
  const all = []
  root.traverse(node => { if (node.isBone) { all.push(node); if (!keep.has(node.name)) keep.set(node.name, node) } })
  const extra = all.filter(bone => keep.get(bone.name) !== bone)
  if (!extra.length) return 0

  // A bone's new parent: its nearest ancestor of another name (a copy nested in its own twin is skipped), as the bone that stays.
  const world = new Map(all.map(bone => [bone, bone.matrixWorld.clone()]))
  const newParent = bone => {
    for (let p = bone.parent; p; p = p.parent) {
      if (!p.isBone) return p
      if (p.name !== bone.name) return keep.get(p.name) ?? p
    }
    return bone.parent
  }
  const moves = [...keep.values()].map(bone => [bone, newParent(bone)])

  for (const mesh of collect(root)) {
    const old = mesh.skeleton
    mesh.skeleton = new Skeleton(old.bones.map(bone => keep.get(bone.name) ?? bone), old.boneInverses)
  }
  for (const [bone, parent] of moves) {
    if (bone.parent === parent) continue
    parent.add(bone) // add() takes the bone out of its old parent
    const parentWorld = world.get(parent) ?? parent.matrixWorld
    bone.matrix.copy(parentWorld.clone().invert().multiply(world.get(bone)))
    bone.matrix.decompose(bone.position, bone.quaternion, bone.scale)
  }
  for (const bone of extra) bone.removeFromParent()
  root.updateMatrixWorld(true)
  return extra.length
}

function collect(root) {
  const meshes = []
  root.traverse(node => { if (node.isSkinnedMesh) meshes.push(node) })
  return meshes
}
