// Turns a prefab's PhysBones (VRChat's "this part sways" settings) into chains of bones for VRM spring bones, so hair,
// tails and clothes move the way their maker set them up. Plain data in and out; the values come from a downloaded file.

const LIMITS = { physBones: 1000, chains: 2000, joints: 6000 }

const clamp = (value, low, high) => Math.min(high, Math.max(low, value))
const number = (body, field, fallback) => {
  const value = Number(new RegExp(`^ *${field}: *([-+0-9.eE]+)`, 'm').exec(body)?.[1])
  return Number.isFinite(value) ? value : fallback
}
const fileId = (body, field) => new RegExp(`^ *${field}: *\\{fileID: *(-?\\d+)`, 'm').exec(body)?.[1]
const idList = (body, field) => (new RegExp(`^ {2}${field}:[ \\t]*\\r?\\n((?: {2}- .*\\r?\\n?)*)`, 'm').exec(body)?.[1] ?? '')
  .split('\n').map(line => /fileID: *(-?[1-9]\d*)/.exec(line)?.[1]).filter(Boolean)

// One MonoBehaviour record -> its settings, or null when it is not a switched-on PhysBone. It is told apart by its
// field names: the script it points at is inside VRChat's own library, not in the package.
function readPhysBone(body) {
  if (!/^ *ignoreOtherPhysBones:/m.test(body) || !/^ *pull:/m.test(body) || /^ *m_Enabled: *0\b/m.test(body)) return null
  const end = /^ *endpointPosition: *\{x: *([-+0-9.eE]+), y: *([-+0-9.eE]+), z: *([-+0-9.eE]+)\}/m.exec(body)?.slice(1).map(Number)
  return {
    object: fileId(body, 'm_GameObject'),
    root: fileId(body, 'rootTransform'),
    ignore: idList(body, 'ignoreTransforms'),
    colliders: idList(body, 'colliders').length,
    end: end?.every(Number.isFinite) && end.some(Boolean) ? end : null,
    keepFork: number(body, 'multiChildType', 0) !== 0, // 0 is "ignore": a root with several strands holds still
    pull: clamp(number(body, 'pull', 0.2), 0, 1),
    spring: clamp(number(body, 'spring', 0.2), 0, 1),
    stiffness: clamp(number(body, 'stiffness', 0.2), 0, 1),
    gravity: clamp(number(body, 'gravity', 0), -1, 1),
    falloff: clamp(number(body, 'gravityFalloff', 0), 0, 1),
    radius: Math.max(0, number(body, 'radius', 0)),
  }
}

// VRM has other knobs than PhysBones, so this is a likeness, not a copy. Gravity that VRChat fades out while the part
// is at rest is taken out, or hair would hang lower than its maker saw it.
function springSettings(bone) {
  const gravity = bone.gravity * (1 - bone.falloff) * 0.25
  return {
    stiffness: round(clamp(0.5 + bone.pull * 1.5 + bone.stiffness * 1.5, 0.3, 3)),
    dragForce: round(clamp(0.6 - 0.4 * bone.spring, 0.15, 0.7)),
    gravityPower: round(Math.abs(gravity)),
    up: gravity < 0,
  }
}
const round = value => Math.round(value * 1000) / 1000

// -> [{ joints: [transform id], bone, leafEnd }] in prefab order. `transforms` is the prefab's Map id -> { father, object }.
function physicsChains(physBones, transforms) {
  const children = new Map()
  const transformOf = new Map()
  for (const transform of transforms.values()) {
    transformOf.set(transform.object, transform.id)
    if (!children.has(transform.father)) children.set(transform.father, [])
    children.get(transform.father).push(transform.id)
  }
  const rooted = physBones.slice(0, LIMITS.physBones)
    .map(bone => ({ bone, root: transforms.has(bone.root) ? bone.root : transformOf.get(bone.object) }))
    .filter(entry => entry.root !== undefined)
  // A part with its own PhysBone belongs to that one, so another chain stops in front of it.
  const roots = new Set(rooted.map(entry => entry.root))
  const taken = new Set()
  const chains = []
  let joints = 0

  for (const { bone, root } of rooted) {
    const ignored = new Set(bone.ignore)
    const under = id => (children.get(id) ?? []).filter(child => !ignored.has(child) && !roots.has(child) && !taken.has(child))
    const starts = ignored.has(root) || taken.has(root) ? [] : [root]
    if (starts.length && !bone.keepFork && under(root).length > 1) starts.splice(0, 1, ...under(root))
    // Follows the first child; every other child starts a chain of its own. A list, not recursion: a file can be deep.
    for (let next = 0; next < starts.length; next++) {
      const chain = []
      for (let id = starts[next]; id !== undefined && !taken.has(id);) {
        chain.push(id)
        taken.add(id)
        const [first, ...others] = under(id)
        for (const other of others) starts.push(other)
        id = first
      }
      const leafEnd = bone.end && chain.length && !(children.get(chain.at(-1)) ?? []).length ? bone.end : null
      if (chain.length + (leafEnd ? 1 : 0) < 2) continue
      if (chains.length >= LIMITS.chains || joints + chain.length > LIMITS.joints) return chains
      joints += chain.length
      chains.push({ joints: chain, bone, leafEnd })
    }
  }
  return chains
}

module.exports = { readPhysBone, springSettings, physicsChains, LIMITS }
