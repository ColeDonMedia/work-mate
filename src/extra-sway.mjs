// A slow, gentle sway for extra moving parts a model has beyond the standard body (a robot arm, a tail, wings, ears): animation
// files never move these, so they would stand stiff. Pure functions; models.js applies them each frame.

// Names that mark a part worth swaying, and names of parts that must stay put (fingers, deformation helpers, ropes the spring
// physics or the skin depend on).
const MOVING_PART = /robo|arm|tail|wing|ear|antenna|tentacle|feather|fin(?![a-z])|pole/i
const KEEP_STILL = /twist|palm|heel|_f_|finger|thumb|index|middle|ring|pinky|toe|rope|hair/i

// bones: [{ name, parent }] (parent is an index or -1). humanIdx / springIdx: Sets of indices the body or the spring physics drive.
// -> [{ index, depth }] for bones to sway; depth counts steps from the first swaying bone in the chain (the tip moves most).
export function findSwayBones(bones, humanIdx, springIdx) {
  const wanted = bones.map((bone, i) => !humanIdx.has(i) && !springIdx.has(i) && MOVING_PART.test(bone.name) && !KEEP_STILL.test(bone.name))
  const depths = new Map()
  const depthOf = i => {
    if (depths.has(i)) return depths.get(i)
    const parent = bones[i].parent
    const depth = parent >= 0 && wanted[parent] ? depthOf(parent) + 1 : 0
    depths.set(i, depth)
    return depth
  }
  const out = []
  bones.forEach((bone, i) => { if (wanted[i]) out.push({ index: i, depth: depthOf(i) }) })
  // A lone bone is not a limb; leave it alone.
  return out.length >= 2 ? out : []
}

// Euler angles (radians) for a swaying bone at time t seconds: small, slow, lagging a little further along the chain.
export function swayAngles(t, depth, seed = 0) {
  const lag = depth * 0.6 + seed
  const reach = Math.min(1 + depth * 0.35, 2.5)
  return [0.03 * reach * Math.sin(t * 1.3 - lag), 0.02 * reach * Math.sin(t * 0.9 - lag + 1), 0.035 * reach * Math.sin(t * 1.1 - lag + 2)]
}
