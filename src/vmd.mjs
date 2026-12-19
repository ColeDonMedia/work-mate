// MMD dance (.vmd) import: parse the file, then retarget its bone motion onto a VRM humanoid.
// Only bone motion is read. Fingers, eyes, morphs, camera and physics are ignored.
import { t } from './i18n.cjs'
import { Quaternion, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack } from 'three'

const HEADER = 'Vocaloid Motion Data 0002'
const FPS = 30
const MAX_FRAMES = FPS * 60 * 10 // ten minutes
const MMD_UNIT = 0.08 // metres per MMD unit
const MMD_HIPS_HEIGHT = 0.85 // typical MMD hips height in metres, to scale for other body sizes
const ARM_TILT = 40 * Math.PI / 180 // MMD models rest with the arms about 40 degrees below horizontal
const FRAME_BYTES = 111

export function parseVMD(buffer) {
  const view = new DataView(buffer.buffer ?? buffer, buffer.byteOffset ?? 0, buffer.byteLength)
  const ascii = new TextDecoder('ascii')
  if (view.byteLength < 54 || !ascii.decode(new Uint8Array(view.buffer, view.byteOffset, 30)).startsWith(HEADER.slice(0, 20))) {
    throw new Error(t('This is not a VMD motion file.'))
  }
  const count = view.getUint32(50, true)
  if (count === 0) throw new Error(t('This VMD file has no bone motion.'))
  if (54 + count * FRAME_BYTES > view.byteLength) throw new Error(t('This VMD file is damaged.'))
  const sjis = new TextDecoder('shift_jis')
  const bones = new Map()
  let last = 0
  for (let index = 0, at = 54; index < count; index += 1, at += FRAME_BYTES) {
    const raw = new Uint8Array(view.buffer, view.byteOffset + at, 15)
    const end = raw.indexOf(0)
    const name = sjis.decode(end === -1 ? raw : raw.subarray(0, end)).normalize('NFKC')
    const frame = view.getUint32(at + 15, true)
    if (frame > MAX_FRAMES) continue
    const key = {
      frame,
      // Left-handed MMD to right-handed three: negate position z and quaternion x and y.
      position: [view.getFloat32(at + 19, true), view.getFloat32(at + 23, true), -view.getFloat32(at + 27, true)],
      rotation: [-view.getFloat32(at + 31, true), -view.getFloat32(at + 35, true), view.getFloat32(at + 39, true), view.getFloat32(at + 43, true)],
    }
    if (!key.position.every(Number.isFinite) || !key.rotation.every(Number.isFinite)) continue
    if (!bones.has(name)) bones.set(name, [])
    bones.get(name).push(key)
    if (frame > last) last = frame
  }
  for (const keys of bones.values()) keys.sort((a, b) => a.frame - b.frame)
  return { bones, lastFrame: last }
}

const quaternionOf = key => new Quaternion(...key.rotation).normalize()

function sampler(keys) {
  if (!keys?.length) return null
  let at = 0
  return frame => {
    if (frame < keys[at].frame) at = 0
    while (at + 1 < keys.length && keys[at + 1].frame <= frame) at += 1
    const a = keys[at]
    const b = keys[Math.min(at + 1, keys.length - 1)]
    const span = b.frame - a.frame
    const t = span > 0 ? Math.min(1, Math.max(0, (frame - a.frame) / span)) : 0
    const position = new Vector3(...a.position).lerp(new Vector3(...b.position), t)
    const rotation = quaternionOf(a).slerp(quaternionOf(b), t)
    return { position, rotation }
  }
}

// MMD bone -> VRM bone for plain forward-kinematics bones.
const DIRECT = {
  '上半身2': 'chest', '首': 'neck', '頭': 'head',
  '左肩': 'leftShoulder', '右肩': 'rightShoulder',
}
const ARMS = {
  left: { arm: '左腕', elbow: '左ひじ', wrist: '左手首', bones: ['leftUpperArm', 'leftLowerArm', 'leftHand'], tilt: -ARM_TILT },
  right: { arm: '右腕', elbow: '右ひじ', wrist: '右手首', bones: ['rightUpperArm', 'rightLowerArm', 'rightHand'], tilt: ARM_TILT },
}
const LEGS = {
  left: { leg: '左足', knee: '左ひざ', ankle: '左足首', ik: '左足IK', bones: ['leftUpperLeg', 'leftLowerLeg', 'leftFoot'] },
  right: { leg: '右足', knee: '右ひざ', ankle: '右足首', ik: '右足IK', bones: ['rightUpperLeg', 'rightLowerLeg', 'rightFoot'] },
}

const zRotation = angle => new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), angle)

// Two-bone leg IK. Everything is in hips-local space except the hips pose, which is passed in.
function solveLeg(rest, hipsRotation, hipsPosition, targetWorld) {
  const upper = rest.upper
  const lowerRel = rest.lower.clone().sub(upper)
  const footRel = rest.foot.clone().sub(rest.lower)
  const l1 = lowerRel.length()
  const l2 = footRel.length()
  const hip = upper.clone().applyQuaternion(hipsRotation).add(hipsPosition)
  const toTarget = targetWorld.clone().sub(hip)
  const reach = Math.min(l1 + l2 - 1e-4, Math.max(Math.abs(l1 - l2) + 1e-4, toTarget.length()))
  const direction = toTarget.lengthSq() > 1e-12 ? toTarget.normalize() : new Vector3(0, -1, 0)
  const cosHip = Math.min(1, Math.max(-1, (l1 * l1 + reach * reach - l2 * l2) / (2 * l1 * reach)))
  const sinHip = Math.sqrt(1 - cosHip * cosHip)
  const pole = new Vector3(0, 0, 1).applyQuaternion(hipsRotation)
  const bend = pole.sub(direction.clone().multiplyScalar(pole.dot(direction)))
  if (bend.lengthSq() < 1e-8) bend.set(0, 0, 1)
  bend.normalize()
  const knee = hip.clone().add(direction.clone().multiplyScalar(l1 * cosHip)).add(bend.multiplyScalar(l1 * sinHip))
  const ankle = hip.clone().add(direction.clone().multiplyScalar(reach))
  const upperWorld = new Quaternion().setFromUnitVectors(lowerRel.clone().normalize(), knee.clone().sub(hip).normalize())
  const lowerWorld = new Quaternion().setFromUnitVectors(footRel.clone().normalize(), ankle.clone().sub(knee).normalize())
  return { upperWorld, lowerWorld }
}

// rest: positions relative to the hips at rest, as Vector3s: { hipsHeight, left: {upper, lower, foot}, right: {...} }
export function convertVMD(vmd, rest) {
  const frames = Math.min(vmd.lastFrame, MAX_FRAMES)
  const count = frames + 1
  const sample = name => sampler(vmd.bones.get(name))
  const scale = rest.hipsHeight / MMD_HIPS_HEIGHT * MMD_UNIT
  const center = sample('センター')
  const groove = sample('グルーブ')
  const parent = sample('全ての親')
  const lower = sample('下半身')
  const upper = sample('上半身')
  const samplers = { left: {}, right: {} }
  for (const side of ['left', 'right']) {
    const arm = ARMS[side]
    const leg = LEGS[side]
    samplers[side] = {
      arm: sample(arm.arm), elbow: sample(arm.elbow), wrist: sample(arm.wrist),
      leg: sample(leg.leg), knee: sample(leg.knee), ankle: sample(leg.ankle), ik: sample(leg.ik),
    }
  }
  const direct = Object.fromEntries(Object.keys(DIRECT).map(name => [name, sample(name)]))

  const times = new Float32Array(count)
  const tracks = new Map()
  const track = bone => {
    if (!tracks.has(bone)) tracks.set(bone, new Float32Array(count * 4))
    return tracks.get(bone)
  }
  const put = (bone, frame, quaternion) => quaternion.toArray(track(bone), frame * 4)
  const translation = new Float32Array(count * 3)

  for (let frame = 0; frame < count; frame += 1) {
    times[frame] = frame / FPS
    const c = center?.(frame)
    const g = groove?.(frame)
    const p = parent?.(frame)
    const lb = lower?.(frame)
    const ub = upper?.(frame)
    const offset = new Vector3()
    for (const entry of [p, c, g]) if (entry) offset.add(entry.position)
    const hipsPosition = new Vector3(0, rest.hipsHeight, 0).add(offset.multiplyScalar(scale))
    hipsPosition.toArray(translation, frame * 3)

    const centerRotation = c?.rotation ?? new Quaternion()
    const lowerRotation = lb?.rotation ?? new Quaternion()
    const hipsRotation = centerRotation.clone().multiply(lowerRotation)
    put('hips', frame, hipsRotation)
    // The MMD upper body hangs off the centre, not the lower body, so cancel the lower body's turn.
    put('spine', frame, lowerRotation.clone().invert().multiply(ub?.rotation ?? new Quaternion()))
    for (const [name, bone] of Object.entries(DIRECT)) {
      const entry = direct[name]?.(frame)
      if (entry) put(bone, frame, entry.rotation)
    }

    for (const side of ['left', 'right']) {
      const arm = ARMS[side]
      const leg = LEGS[side]
      const s = samplers[side]
      // Arms: MMD rests in an A-pose, VRM in a T-pose.
      const tilt = zRotation(arm.tilt)
      const tiltBack = tilt.clone().invert()
      const armEntry = s.arm?.(frame)
      put(arm.bones[0], frame, (armEntry?.rotation ?? new Quaternion()).clone().multiply(tilt))
      for (const [index, sampled] of [[1, s.elbow], [2, s.wrist]]) {
        const entry = sampled?.(frame)
        put(arm.bones[index], frame, tiltBack.clone().multiply(entry?.rotation ?? new Quaternion()).multiply(tilt))
      }

      const ik = s.ik?.(frame)
      if (ik && rest[side]) {
        const target = new Vector3(0, rest.hipsHeight, 0).add(rest[side].foot)
        target.add(ik.position.clone().multiplyScalar(scale))
        const { upperWorld, lowerWorld } = solveLeg(rest[side], hipsRotation, hipsPosition, target)
        const hipsInverse = hipsRotation.clone().invert()
        put(leg.bones[0], frame, hipsInverse.clone().multiply(upperWorld))
        put(leg.bones[1], frame, upperWorld.clone().invert().multiply(lowerWorld))
        put(leg.bones[2], frame, lowerWorld.clone().invert().multiply(ik.rotation))
      } else {
        for (const [index, sampled] of [[0, s.leg], [1, s.knee], [2, s.ankle]]) {
          const entry = sampled?.(frame)
          if (entry) put(leg.bones[index], frame, entry.rotation)
        }
      }
    }
  }

  // Bones that were never touched stay in their rest pose, so leave them out (identity tracks waste work).
  const rotation = new Map()
  for (const [bone, values] of tracks) {
    for (let frame = 0; frame < count; frame += 1) {
      const at = frame * 4
      if (values[at] === 0 && values[at + 1] === 0 && values[at + 2] === 0 && values[at + 3] === 0) values[at + 3] = 1
    }
    rotation.set(bone, new QuaternionKeyframeTrack(bone, times, values))
  }
  return { duration: frames / FPS || 1 / FPS, rotation, translation, times }
}

function restFromVRM(vrm) {
  const flip = vrm.meta?.metaVersion === '0' ? new Vector3(-1, 1, -1) : new Vector3(1, 1, 1)
  const hipsNode = vrm.humanoid.getNormalizedBoneNode('hips')
  const hipsHeight = vrm.humanoid.normalizedRestPose.hips?.position?.[1] ?? hipsNode.position.y
  const relative = bone => {
    const node = vrm.humanoid.getNormalizedBoneNode(bone)
    if (!node) return null
    const total = new Vector3()
    for (let at = node; at && at !== hipsNode; at = at.parent) total.add(at.position)
    return total.multiply(flip)
  }
  const rest = { hipsHeight }
  for (const side of ['left', 'right']) {
    const [upper, lower, foot] = LEGS[side].bones.map(relative)
    if (upper && lower && foot) rest[side] = { upper, lower, foot }
  }
  return rest
}

// Returns an animation ready for createVRMAnimationClip (it will scale hips movement by body size).
export async function vmdToVRMAnimation(buffer, vrm) {
  const { VRMAnimation } = await import('@pixiv/three-vrm-animation')
  const rest = restFromVRM(vrm)
  const converted = convertVMD(parseVMD(buffer), rest)
  const animation = new VRMAnimation()
  animation.duration = converted.duration
  animation.restHipsPosition = new Vector3(0, rest.hipsHeight, 0)
  for (const [bone, rotation] of converted.rotation) {
    if (vrm.humanoid.getNormalizedBoneNode(bone)) animation.humanoidTracks.rotation.set(bone, rotation)
  }
  animation.humanoidTracks.translation.set('hips', new VectorKeyframeTrack('hips', converted.times, converted.translation))
  return animation
}
