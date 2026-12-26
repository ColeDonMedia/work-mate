// Finds the hair, ribbon, tail, skirt and cloak bones of a skeleton by name and groups them into chains for VRM spring bones, so they
// sway when the character moves. Pure data in, data out. Input: [{ name, parent }] (parent is an index or -1) and the set of bone
// indices already used as humanoid bones (those are never springs). Output: [{ name, joints: [bone index, ...], kind }].

const SWAY = /hair|skirt|tail|tale|ribbon|cloth|cloak|cape|scarf|osage|mimi|hood|suso|sode|himo|string|tie\b|swing|spring|^db_|^j_(?!bip)|ear(?![a-z])|bell|tassel|fringe|bang|ponytail/i
const NOT_SWAY = /twist|^tw_|helper|\bik\b|pole|target|collider|dummy|finger|thumb|pinky|(^|_)(index|middle|ring|little)(_|\d|$)/i

export const isSwayBone = name => {
  const clean = String(name).replace(/^.*[:|]/, '')
  return SWAY.test(clean) && !NOT_SWAY.test(clean)
}

// What the bone is for, which decides how stiff it is.
function kindOf(name) {
  if (/skirt|suso|cloak|cape|cloth|hood|scarf|sode/i.test(name)) return 'cloth'
  if (/tail|tale|ribbon|tassel|bell|tie|string|himo/i.test(name)) return 'tail'
  return 'hair'
}

export const SPRING_SETTINGS = {
  hair: { stiffness: 1.0, dragForce: 0.4, gravityPower: 0.05 },
  cloth: { stiffness: 1.2, dragForce: 0.5, gravityPower: 0.03 },
  tail: { stiffness: 0.7, dragForce: 0.35, gravityPower: 0.08 },
}

export function findSpringChains(bones, humanoidIndices = []) {
  const skip = new Set(humanoidIndices)
  const sway = bones.map((bone, i) => !skip.has(i) && isSwayBone(bone.name))
  const children = bones.map(() => [])
  bones.forEach((bone, i) => { if (bone.parent >= 0) children[bone.parent].push(i) })
  const swayKids = i => children[i].filter(c => sway[c])
  const chains = []

  // Walks down from `start`, always following the first sway child; any other child starts a chain of its own.
  const walk = start => {
    const joints = []
    for (let i = start; i !== undefined;) {
      joints.push(i)
      const kids = swayKids(i)
      for (const other of kids.slice(1)) walk(other)
      i = kids[0]
    }
    if (joints.length >= 2) chains.push({ name: bones[joints[0]].name, joints, kind: kindOf(bones[joints[0]].name) })
  }

  bones.forEach((bone, i) => {
    if (!sway[i] || (bone.parent >= 0 && sway[bone.parent])) return // only chain tops start here
    const kids = swayKids(i)
    // A hub with several sway children ("J_Hair_Root") stays still; each strand below it swings.
    if (kids.length > 1) kids.forEach(walk)
    else walk(i)
  })
  return chains
}

// Chains given by bone name (read from a package's own settings) -> the same shape as above. A chain is cut where a bone
// is missing, is a humanoid bone or is no longer the child of the one before it, and pieces shorter than two are dropped.
export function namedChains(bones, chains = [], humanoidIndices = []) {
  const skip = new Set(humanoidIndices)
  const index = new Map()
  bones.forEach((bone, i) => {
    for (const name of [bone.original, bone.name]) if (name !== undefined && !index.has(name)) index.set(name, i)
  })
  const out = []
  for (const { joints: names, stiffness, dragForce, gravityPower, up, hitRadius, collide, each, solids } of chains) {
    let piece = []
    const finish = () => {
      if (piece.length >= 2) out.push({
        name: bones[piece[0]].name, joints: piece, settings: { stiffness, dragForce, gravityPower }, up, hitRadius, collide,
        // A maker's own values per bone and own solid parts (a .pmx has both).
        ...(solids ? { solids, each: piece.map(i => each[bones[i].original] ?? each[bones[i].name]) } : {}),
      })
      piece = []
    }
    for (const name of names) {
      const i = index.get(name)
      if (i === undefined || skip.has(i)) { finish(); continue }
      if (piece.length && bones[i].parent !== piece.at(-1)) finish()
      piece.push(i)
    }
    finish()
  }
  return out
}
