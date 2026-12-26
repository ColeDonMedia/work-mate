// The pieces of a 3D model that can be shown or hidden (the right-click "Parts" menu): one per mesh, or one per material
// slot where a single mesh carries several. Works on three.js objects but needs none of three itself, so it is easy to test.

// The flag the converter writes on a mesh that Unity had switched off (saved in the VRM file as glTF "extras").
export const HIDDEN_FLAG = 'workMateHidden'
const MAX_PARTS = 300

const tidy = text => String(text ?? '').replace(/\s*\(Instance\)/g, '').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 100)
const nameOf = object => tidy(object?.userData?.name || object?.name)

// The glTF loader names the meshes it splits one object into "Body", "Body_1", "Body_2".
const splitOfOne = group => !!group && !group.isBone && group.children.length > 1
  && group.children.every(child => child.isMesh && !child.children.length)
  && new Set(group.children.map(child => child.name.replace(/_\d+$/, ''))).size === 1

// -> [{ id, label, hiddenByDefault, shown(), show(on) }]. The id is the piece's name and its place among pieces of that
// name, so it stays the same each time the same file is loaded.
export function listParts(root) {
  const meshes = []
  root.traverse(node => { if (node.isMesh) meshes.push(node) })
  const found = []
  for (const mesh of meshes) {
    const materials = [mesh.material].flat()
    // Several pieces of one object arrive either as sibling meshes under a group (glTF) or as one mesh with a list of
    // materials (FBX). An outline drawn as a second material (three-vrm) is not a piece of its own.
    const slots = materials.length > 1 && !materials.some(material => material?.isOutline)
    const siblings = !slots && splitOfOne(mesh.parent)
    const off = !!(mesh.userData?.[HIDDEN_FLAG] || mesh.geometry?.userData?.[HIDDEN_FLAG] || (siblings && mesh.parent.userData?.[HIDDEN_FLAG]))
    if (slots) {
      materials.forEach((material, i) => found.push({
        name: tidy(material?.name) || nameOf(mesh), hiddenByDefault: off,
        shown: () => mesh.visible && material.visible,
        show: on => { material.visible = on; if (on) mesh.visible = true },
      }))
      continue
    }
    found.push({
      name: (siblings ? tidy(materials[0]?.name) : '') || nameOf(mesh), hiddenByDefault: off,
      shown: () => mesh.visible,
      show: on => { mesh.visible = on },
    })
  }
  const counts = new Map()
  return found.slice(0, MAX_PARTS).map(({ name, ...part }) => {
    const nth = (counts.get(name) ?? 0) + 1
    counts.set(name, nth)
    const base = name || '?'
    return { ...part, id: `${base}#${nth}`, label: nth > 1 ? `${base} (${nth})` : base }
  })
}

// Shows everything except `hidden` (a list of ids), or the model's own default when nothing was ever chosen (null).
// A choice that would leave nothing on screen is not applied: there would be nothing left to right-click.
export function applyParts(parts, hidden) {
  const off = part => (Array.isArray(hidden) ? hidden.includes(part.id) : part.hiddenByDefault)
  const none = parts.every(off)
  for (const part of parts) part.show(none || !off(part))
}

export const hiddenIds = parts => parts.filter(part => !part.shown()).map(part => part.id)

// Turns one piece on or off. False when it is unknown or is the last one showing.
export function togglePart(parts, id) {
  const part = parts.find(item => item.id === id)
  if (!part) return false
  if (part.shown() && parts.filter(item => item.shown()).length < 2) return false
  part.show(!part.shown())
  return true
}
