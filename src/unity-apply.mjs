// Puts Unity's notes (see unity-notes.cjs) to use on a model being converted: which bone is which, and what a material looks
// like. Pure data in, data out (no three.js), so it is easy to test.

// bones: the model's bone objects; hints: { vrmName: bone name as written in the file }. Returns { vrmName: bone } when the
// hints name every required bone, otherwise null so the usual guess by name is used whole, never a mix of the two.
export function hintNodes(bones, hints, required) {
  const byName = new Map()
  for (const bone of bones) for (const name of [bone.userData?.originalName, bone.name]) if (name && !byName.has(name)) byName.set(name, bone)
  const nodes = {}
  for (const [vrmName, name] of Object.entries(hints ?? {})) {
    const bone = byName.get(name)
    if (bone) nodes[vrmName] = bone
  }
  return required.every(name => nodes[name]) ? nodes : null
}

// The note for a material: first what the model's own import settings point at, then a .mat of the same name.
export function materialNote(notes, name) {
  if (!notes || !name) return null
  if (Object.hasOwn(notes.materials ?? {}, name)) return notes.materials[name]
  const key = String(name).toLowerCase()
  return Object.hasOwn(notes.byName ?? {}, key) ? notes.byName[key] : null
}

// True when any vertex follows the head or something on it. Clothing shipped with a full skeleton does not, so it is not
// mistaken for a character. meshes: [{ skinIndex, skinWeight (flat arrays, 4 per vertex), bones }].
export function followsHead(meshes, head) {
  const onHead = bone => { for (let node = bone; node; node = node.parent) if (node === head) return true; return false }
  return meshes.some(({ skinIndex, skinWeight, bones }) => {
    const wanted = bones.map(onHead)
    return Array.prototype.some.call(skinWeight, (weight, i) => weight > 0.5 && wanted[skinIndex[i]])
  })
}
