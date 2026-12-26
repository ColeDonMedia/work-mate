// The built-in moves that are described by where the arms point (bow, clap, shrug, think, look around, dance). Pure math,
// so it can be tested without a model. A pose is given in the model's own space: +x the character's left, +y up, +z forward.
import { Euler, Quaternion, Vector3 } from 'three'

export const POSED_MOTIONS = {
  bow: { duration: 3, steps: 72 },
  clap: { duration: 2, steps: 64 },
  shrug: { duration: 2.5, steps: 60 },
  think: { duration: 4, steps: 96 },
  look: { duration: 5, steps: 120 },
  dance: { duration: 4, steps: 96 },
}

// Follow-through: the body moves first and the parts further out arrive a moment later (seconds behind).
const LAG = [[/(Index|Middle|Ring|Little|Thumb)/, 0.18], [/Hand$/, 0.14], [/head$/, 0.1], [/LowerArm$/, 0.08], [/neck$/, 0.05], [/UpperArm$/, 0.03]]
// The loop position a bone is at when the body is at `at`. It wraps, so a loop still ends where it starts.
export const lagged = (bone, at, duration) => (((at - (LAG.find(([name]) => name.test(bone))?.[1] ?? 0) / duration) % 1) + 1) % 1

const smooth = x => { const c = Math.min(1, Math.max(0, x)); return c * c * (3 - 2 * c) }
// Like smooth, but runs a little past 1 and settles back, the way a real gesture does.
const snap = x => { const c = Math.min(1, Math.max(0, x)) - 1; return 1 + 2.4 * c * c * c + 1.4 * c * c }
// 0 → 1 over the first part of the loop, held, then back to 0 by the end.
const hold = (at, edge = 0.25) => (at < 0.5 ? snap(at / edge) : smooth((1 - at) / edge))
const sin = (at, cycles, shift = 0) => Math.sin(2 * Math.PI * (cycles * at + shift))
const turn = (x, y, z) => new Quaternion().setFromEuler(new Euler(x, y, z))

// Arm directions are written for the LEFT arm (+x is outward); the right arm mirrors x.
const REST = [0.17, -0.985, 0]
const REST_FORE = [0.17, -0.97, 0.16]
const mix = (from, to, k) => from.map((v, i) => v + (to[i] - v) * k)

// The upper arm and forearm rotations that point them along the two directions. The forearm's is relative to the upper arm.
function arm(sign, upper, fore) {
  const rest = new Vector3(sign, 0, 0)
  const aim = d => new Quaternion().setFromUnitVectors(rest, new Vector3(sign * d[0], d[1], d[2]).normalize())
  const u = aim(upper)
  return [u, u.clone().invert().multiply(aim(fore))]
}

// Where a move shows the palm, written for the left side like the arm directions. Moves not listed leave the wrist as it falls.
const PALMS = {
  clap: () => [-1, 0, 0], // the palms face each other
  shrug: () => [0, 1, 0.35],
  dance: () => [0, 0, 1],
}

// How far to turn the wrist about the forearm (radians) so the palm, which faces down in the T-pose, faces `palm` as nearly
// as the forearm's direction allows.
function palmTwist(sign, forearm, palm) {
  const along = new Vector3(1, 0, 0).applyQuaternion(forearm)
  const flat = v => v.addScaledVector(along, -v.dot(along))
  const from = flat(new Vector3(0, -1, 0).applyQuaternion(forearm)).normalize()
  const to = flat(new Vector3(sign * palm[0], palm[1], palm[2]).normalize())
  // A forearm that points nearly where the palm should face cannot turn it there, so the wrist stays put rather than spinning.
  const reach = to.length()
  return Math.atan2(from.clone().cross(to).dot(along), from.dot(to)) * smooth((reach - 0.3) / 0.5)
}

const ARMS = {
  bow: () => [REST, [0.12, -0.96, 0.25]],
  clap: at => {
    const near = 0.5 + 0.5 * sin(at, 4, 0.25) // four claps: 1 with the hands together
    return [[0.3, -0.8, 0.5], mix([-0.1, 0.3, 0.95], [-0.75, 0.3, 0.6], near)]
  },
  shrug: at => [mix(REST, [0.35, -0.93, 0.08], hold(at)), mix(REST_FORE, [0.75, -0.15, 0.65], hold(at))],
  // The right hand comes to the chin and the left arm crosses under it.
  think: (at, side) => (side === 'right'
    ? [mix(REST, [0.05, -0.85, 0.52], hold(at)), mix(REST_FORE, [-0.45, 0.85, 0.2], hold(at))]
    : [mix(REST, [0.2, -0.95, 0.22], hold(at)), mix(REST_FORE, [-0.92, -0.05, 0.4], hold(at))]),
  look: () => [REST, REST_FORE],
  // The arms take turns: one hand rises while the other drops.
  dance: (at, side) => {
    const up = 0.5 + 0.5 * sin(at, 4, side === 'left' ? 0 : 0.5)
    return [mix([0.65, -0.75, 0.15], [0.85, -0.4, 0.2], up), mix([0.4, -0.1, 0.9], [0.15, 0.95, 0.3], up)]
  },
}

const BODY = {
  bow: at => {
    const k = hold(at, 0.35)
    return { spine: [0.36 * k, 0, 0], chest: [0.26 * k, 0, 0], neck: [0.1 * k, 0, 0], head: [0.14 * k, 0, 0] }
  },
  clap: at => ({ head: [0.07 * sin(at, 4), 0, 0.16 * sin(at, 1)], spine: [-0.03, 0, 0.05 * sin(at, 2)], chest: [0, 0.06 * sin(at, 1), 0.03 * sin(at, 2)] }),
  shrug: at => {
    const k = hold(at)
    return { leftShoulder: [0, 0, 0.32 * k], rightShoulder: [0, 0, -0.32 * k], head: [0.04 * k, 0, 0.24 * k], neck: [0, 0, 0.08 * k], spine: [-0.07 * k, 0, -0.03 * k] }
  },
  think: at => {
    const k = hold(at)
    const tap = k * sin(at, 2)
    return { head: [0.04 * k + 0.06 * tap, 0.2 * k, -0.2 * k], neck: [0.04 * k, 0, -0.06 * k], spine: [0.04 * k, 0.05 * k, 0.04 * k] }
  },
  // Looks to one side, then the other, then back to the front.
  look: at => {
    const y = hold((at * 2) % 1, 0.3) * (at < 0.5 ? 1 : -1)
    return { head: [-0.07 * Math.abs(y), 0.65 * y, 0.08 * y], neck: [0, 0.2 * y, 0], spine: [0, 0.1 * y, 0], chest: [0.03 * Math.abs(y), 0.13 * y, 0] }
  },
  dance: at => ({
    hips: [0, 0.22 * sin(at, 2), 0.11 * sin(at, 4)],
    spine: [0, -0.12 * sin(at, 2), -0.14 * sin(at, 4)],
    chest: [0.04 * sin(at, 8), -0.12 * sin(at, 2), 0],
    neck: [0.06 * sin(at, 8), 0, 0],
    head: [0.11 * sin(at, 8), 0.14 * sin(at, 2), 0.14 * sin(at, 4, 0.1)],
  }),
}

// How far into the air part of the jump the loop is: 0 on the ground, 1 while the arms are up.
export const jumpLift = at => smooth((at - 0.12) / 0.18) * smooth((0.72 - at) / 0.2)
// One swell from 0 up to 1 and back over [from, to]; 0 outside it.
const swell = (at, from, to) => (at > from && at < to ? Math.sin((Math.PI * (at - from)) / (to - from)) : 0)

// The face that goes with a move: expression name → weight at loop position `at`. Models without one skip it.
const FACES = {
  wave: () => ({ happy: 0.7 }),
  cheer: at => ({ happy: 1, aa: 0.45 + 0.25 * sin(at, 2) }),
  stretch: at => ({ relaxed: hold(at, 0.35) }),
  jump: at => ({ happy: 0.4 + 0.6 * jumpLift(at), aa: 0.45 * jumpLift(at) }),
  nod: at => ({ happy: 0.5 * hold(at) }),
  bow: at => ({ relaxed: 0.8 * hold(at, 0.35) }),
  clap: () => ({ happy: 0.85 }),
  shrug: at => ({ surprised: 0.45 * hold(at) }),
  dance: at => ({ happy: 0.75 + 0.25 * sin(at, 2) }),
  look: at => ({ surprised: 0.25 * Math.abs(sin(at, 1)) }),
}
export const motionFace = (kind, at) => Object.fromEntries(Object.entries(FACES[kind]?.(at) ?? {}).map(([name, weight]) => [name, Math.min(1, Math.max(0, weight))]))

// The legs' part of a move: `bend` is how far the knees give (radians), `hop` how far off the ground (as a share of hip height).
const BOUNCES = {
  // Crouch, spring up, land on soft knees.
  jump: at => ({ bend: 0.45 * swell(at, 0, 0.26) + 0.35 * swell(at, 0.56, 0.82), hop: 0.14 * swell(at, 0.26, 0.56) }),
  cheer: at => ({ bend: 0.22 * Math.max(0, -sin(at, 2)), hop: 0.05 * Math.max(0, sin(at, 2)) }),
  dance: at => ({ bend: 0.2 * (0.5 - 0.5 * Math.cos(16 * Math.PI * at)), hop: 0 }),
  clap: at => ({ bend: 0.09 * (0.5 - 0.5 * Math.cos(8 * Math.PI * at)), hop: 0 }),
  bow: at => ({ bend: 0.07 * hold(at, 0.35), hop: 0 }),
}
export const motionBounce = (kind, at) => BOUNCES[kind]?.(at) ?? null

// Knees that give while the feet stay flat under the hips. `drop` is how far the hips come down, for a leg of length 1.
export function kneeBend(bend) {
  const legs = new Map()
  for (const side of ['left', 'right']) {
    legs.set(`${side}UpperLeg`, turn(-bend, 0, 0))
    legs.set(`${side}LowerLeg`, turn(2 * bend, 0, 0))
    legs.set(`${side}Foot`, turn(-bend, 0, 0))
  }
  return { legs, drop: 1 - Math.cos(bend) }
}

// A natural hand: fingers curled a little more towards the little finger, the thumb turned in with them. `curl` 1 is relaxed,
// 0.2 nearly open, 2 a loose fist. Returns bone → [x, y, z] in radians.
export function handShape(side, curl) {
  const sign = side === 'left' ? -1 : 1
  const shape = new Map()
  for (const [finger, base] of [['Index', 0.28], ['Middle', 0.4], ['Ring', 0.5], ['Little', 0.58]]) {
    for (const [joint, share] of [['Proximal', 0.8], ['Intermediate', 1], ['Distal', 0.6]]) shape.set(`${side}${finger}${joint}`, [0, 0, sign * curl * base * share])
  }
  for (const [joint, bend] of [['Metacarpal', 0.1], ['Proximal', 0.18], ['Distal', 0.15]]) {
    shape.set(`${side}Thumb${joint}`, [0, joint === 'Metacarpal' ? sign * -0.12 : 0, sign * bend * Math.min(curl, 1.5)])
  }
  return shape
}

// Every bone the move turns at loop position `at` (0 to 1), as name → Quaternion.
export function motionPose(kind, at) {
  const pose = new Map()
  const { duration } = POSED_MOTIONS[kind]
  const when = bone => lagged(bone, at, duration)
  for (const bone of Object.keys(BODY[kind](0))) pose.set(bone, turn(...BODY[kind](when(bone))[bone]))
  for (const side of ['left', 'right']) {
    const sign = side === 'left' ? 1 : -1
    const at_ = part => arm(sign, ...ARMS[kind](when(`${side}${part}`), side))
    const upper = at_('UpperArm')[0], lower = at_('LowerArm')[1]
    // The turn is shared between forearm and wrist, so neither pinches. A palm eases in with the move that raises the arm.
    const palm = PALMS[kind]?.(side)
    const eased = kind === 'shrug' ? hold(when(`${side}Hand`)) : 1
    const half = palm ? (palmTwist(sign, upper.clone().multiply(lower), palm) * eased) / 2 : 0
    pose.set(`${side}UpperArm`, upper)
    pose.set(`${side}LowerArm`, lower.clone().multiply(turn(half, 0, 0)))
    // The wrist flicks with the beat, or opens as the arm moves out.
    const flick = kind === 'dance' ? 0.35 * sin(when(`${side}Hand`), 4, side === 'left' ? 0 : 0.5)
      : kind === 'shrug' ? 0.4 * hold(when(`${side}Hand`)) : kind === 'clap' ? 0.18 * sin(when(`${side}Hand`), 4) : 0
    pose.set(`${side}Hand`, turn(half, 0, 0).multiply(turn(0, 0, sign * flick)))
    const curl = kind === 'clap' ? 0.25 : kind === 'think' && side === 'right' ? 1.3 : 0.8
    for (const [bone, angles] of handShape(side, curl)) pose.set(bone, turn(...angles))
  }
  return pose
}
