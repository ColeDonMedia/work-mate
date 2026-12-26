// Turns a .pmx model's physics bodies and joints into what a VRM's spring bones can use: solid shapes that hair and cloth
// cannot pass through, and a stiffness, drag and thickness for each swaying bone. An approximation of MMD's physics, not a copy.
import { Euler, Vector3 } from 'three'

const clamp = (v, low, high) => Math.min(high, Math.max(low, v))

// One body as a sphere or capsule in model space (metres, +Z forward). `turn` is the Matrix4 the arm levelling gave its bone.
function solid(body, unit, turn) {
  const centre = new Vector3(body.position[0] * unit, body.position[1] * unit, -body.position[2] * unit)
  const facing = new Euler(-body.rotation[0], -body.rotation[1], body.rotation[2], 'YXZ')
  const size = body.size.map(v => Math.abs(v) * unit)
  let radius = size[0], half = 0, axis = new Vector3(0, 1, 0)
  if (body.shape === 2) half = size[1] / 2
  else if (body.shape === 1) { // a box becomes a capsule along its longest side
    const long = size.indexOf(Math.max(...size))
    const [a, b] = size.filter((_, i) => i !== long)
    radius = (a + b) / 2
    half = Math.max(0, size[long] - radius)
    axis = new Vector3(...[0, 1, 2].map(i => +(i === long)))
  }
  axis.applyEuler(facing).multiplyScalar(half)
  const start = centre.clone().sub(axis), end = centre.clone().add(axis)
  if (turn) { start.applyMatrix4(turn); end.applyMatrix4(turn) }
  return { start, end, radius, capsule: half > 0.002 }
}

function distance(point, { start, end }) {
  const along = end.clone().sub(start)
  const t = along.lengthSq() ? clamp(point.clone().sub(start).dot(along) / along.lengthSq(), 0, 1) : 0
  return point.distanceTo(start.clone().addScaledVector(along, t))
}

// Every swaying strand is checked against every solid part, so a hostile file must not have thousands. Real models have dozens.
const MAX_SOLIDS = 1000

// The bodies that follow their bone are the model's solid parts. -> [{ bone, group, mask, solid, shape }] (offsets from the bone)
export function colliderBodies(rigidBodies, bonePositions, turns, unit) {
  const out = []
  for (const body of rigidBodies) {
    if (out.length === MAX_SOLIDS) break
    if (body.mode !== 0 || body.bone < 0 || body.bone >= bonePositions.length) continue
    const s = solid(body, unit, turns[body.bone])
    if (!(s.radius > 0.001)) continue
    const offset = s.start.clone().sub(bonePositions[body.bone]).toArray()
    const shape = s.capsule
      ? { capsule: { offset, radius: s.radius, tail: s.end.clone().sub(bonePositions[body.bone]).toArray() } }
      : { sphere: { offset: s.start.clone().add(s.end).multiplyScalar(0.5).sub(bonePositions[body.bone]).toArray(), radius: s.radius } }
    out.push({ bone: body.bone, group: body.group, mask: body.mask, solid: s, shape })
  }
  return out
}

// How one moving body behaves, from its own values and the joint that holds it to the bone above.
export function boneSpring(body, joint, unit) {
  const size = body.size.map(v => Math.abs(v) * unit)
  const thick = body.shape === 1 ? Math.min(...size) : size[0]
  // How far the joint lets it swing: a tight joint holds its shape, a loose one hangs.
  const range = joint ? Math.max(...[0, 2].map(i => Math.abs(joint.turnMax[i] - joint.turnMin[i]))) : 0.7
  const sprung = joint?.spring.some(v => Math.abs(v) > 0) ? 0.4 : 0
  return {
    hitRadius: clamp(thick, 0.005, 0.05),
    stiffness: clamp(1.6 - range * 0.7 + sprung, 0.4, 2),
    dragForce: clamp(0.15 + 0.5 * body.spin, 0.2, 0.7),
    gravityPower: clamp(range * 0.06, 0.02, 0.15),
  }
}

// Gives each chain (joints are bone names) the model's own values and the list of solid parts it should not pass through.
export function fitChains(chains, { rigidBodies, joints, names, bonePositions, colliders, unit }) {
  const moving = new Map() // bone name -> index of its moving body
  rigidBodies.forEach((body, i) => { if (body.mode > 0 && names[body.bone] !== undefined && !moving.has(names[body.bone])) moving.set(names[body.bone], i) })
  const held = new Map(joints.map(joint => [joint.b, joint]))
  const index = new Map(names.map((name, i) => [name, i]))
  return chains.map(chain => {
    const each = {}
    let group = 0, mask = 0
    for (const name of chain.joints) {
      const i = moving.get(name)
      if (i === undefined) continue
      each[name] = boneSpring(rigidBodies[i], held.get(i), unit)
      group |= 1 << rigidBodies[i].group
      mask |= rigidBodies[i].mask
    }
    // MMD lets two bodies touch only when each one's mask has the other's group. A shape the strand already starts inside
    // would throw it out on the first frame, so that one is left out. A spring bone's thickness counts: each joint's
    // hitRadius is tested where the next joint sits.
    const points = chain.joints.slice(1).map((name, i) => ({ at: bonePositions[index.get(name)], thick: each[chain.joints[i]]?.hitRadius ?? chain.hitRadius ?? 0.02 }))
    const solids = []
    colliders.forEach((c, i) => {
      if (!(mask & (1 << c.group)) || !(c.mask & group)) return
      if (points.some(p => distance(p.at, c.solid) < c.solid.radius + p.thick)) return
      solids.push(i)
    })
    return { ...chain, each, solids }
  })
}
