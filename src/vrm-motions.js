import { t } from './i18n.cjs'
import { Euler, NumberKeyframeTrack, Quaternion, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import {
  createVRMAnimationClip, VRMAnimation, VRMAnimationLoaderPlugin, VRMLookAtQuaternionProxy,
} from '@pixiv/three-vrm-animation'
import { POSED_MOTIONS, handShape, jumpLift, kneeBend, lagged, motionBounce, motionFace, motionPose } from './motion-poses.mjs'

function retarget(animation, vrm) {
  if (vrm.lookAt && !vrm.scene.children.some(node => node instanceof VRMLookAtQuaternionProxy)) {
    const proxy = new VRMLookAtQuaternionProxy(vrm.lookAt)
    proxy.name = 'VRMLookAtQuaternionProxy'
    vrm.scene.add(proxy)
  }
  return createVRMAnimationClip(animation, vrm)
}

// Adds the face and the legs that go with a move.
function express(animation, vrm, kind, times) {
  const at = times.map(time => time / animation.duration)
  for (const name of Object.keys(motionFace(kind, 0))) {
    animation.expressionTracks.preset.set(name, new NumberKeyframeTrack(`${name}.weight`, times, at.map(a => motionFace(kind, a)[name])))
  }
  const rest = vrm.humanoid.normalizedRestPose
  const hips = rest.hips?.position
  if (!motionBounce(kind, 0) || !hips) return
  const bones = ['UpperLeg', 'LowerLeg', 'Foot'].flatMap(part => [`left${part}`, `right${part}`])
  if (!bones.every(bone => vrm.humanoid.getNormalizedBoneNode(bone))) return
  const height = bone => vrm.humanoid.getNormalizedBoneNode(bone).getWorldPosition(new Vector3()).y
  const leg = height('leftUpperLeg') - height('leftFoot')
  const frames = at.map(a => ({ ...motionBounce(kind, a), ...kneeBend(motionBounce(kind, a).bend) }))
  for (const bone of bones) {
    animation.humanoidTracks.rotation.set(bone, new QuaternionKeyframeTrack(bone, times, frames.flatMap(f => f.legs.get(bone).toArray())))
  }
  animation.restHipsPosition.fromArray(hips)
  const lift = f => f.hop * hips[1] - f.drop * leg
  animation.humanoidTracks.translation.set('hips', new VectorKeyframeTrack('hips', times, frames.flatMap(f => [hips[0], hips[1] + lift(f), hips[2]])))
}

export async function importVRMAnimation(url, vrm, format) {
  if (format === 'vmd') {
    const response = await fetch(url)
    if (!response.ok) throw new Error(t('Could not open this VMD file.'))
    const { vmdToVRMAnimation } = await import('./vmd.mjs')
    const clip = retarget(await vmdToVRMAnimation(new Uint8Array(await response.arrayBuffer()), vrm), vrm)
    if (!clip.tracks.length) throw new Error(t('This dance has no motion for the current avatar.'))
    return clip
  }
  const loader = new GLTFLoader()
  loader.register(parser => new VRMAnimationLoaderPlugin(parser))
  const gltf = await loader.loadAsync(url)
  const animation = gltf.userData.vrmAnimations?.[0]
  if (!animation) throw new Error(t('This file contains no VRM animation.'))
  const clip = retarget(animation, vrm)
  if (!clip.tracks.length) throw new Error(t('This animation has no tracks for the current avatar.'))
  return clip
}

// Half the wrist turn that shows a raised palm to the viewer; the forearm takes one half and the hand the other.
const PALM_OUT = -Math.PI / 4

// The two built-in motions. The wave is a short loop; the idle is a livelier loop than a plain sway: the body breathes, the
// weight shifts from foot to foot, the head turns and nods, the shoulders and elbows loosen. Each part runs at its own pace
// (whole turns of one 6 s loop) so the parts drift in and out of step instead of moving in lockstep, which is what reads as stiff.
export function makeVRMMotion(vrm, wave) {
  const animation = new VRMAnimation()
  animation.duration = wave ? 2.4 : 6
  const steps = wave ? 72 : 48
  const times = Array.from({ length: steps + 1 }, (_, i) => (animation.duration * i) / steps)
  const has = bone => !!vrm.humanoid.getNormalizedBoneNode(bone)
  // One rotation track from a function of the loop position (0 to 1) returning [x, y, z] in radians.
  const addRotation = (bone, at) => {
    if (!has(bone)) return
    const values = times.flatMap((_, i) => new Quaternion().setFromEuler(new Euler(...at(lagged(bone, i / steps, animation.duration)))).toArray())
    animation.humanoidTracks.rotation.set(bone, new QuaternionKeyframeTrack(bone, times, values))
  }

  if (wave) {
    // Two swings a loop; the head and body lean into each one and the wrist trails the forearm.
    const swing = at => Math.sin(4 * Math.PI * at)
    addRotation('head', at => [0.03 * swing(at), 0.1 * swing(at), 0.14 + 0.07 * swing(at)])
    addRotation(has('chest') ? 'chest' : 'spine', at => [0.02 * swing(at), 0.05 * swing(at), -0.06 - 0.03 * swing(at)])
    addRotation('hips', at => [0, 0.04 * swing(at), 0.03 * swing(at)])
    addRotation('leftUpperArm', at => [0, 0, -1.05 + 0.1 * swing(at)])
    addRotation('leftLowerArm', () => [0, -0.25, 0])
    addRotation('rightShoulder', () => [0, 0, -0.12])
    addRotation('rightUpperArm', at => [0, 0, -0.55 - 0.08 * swing(at)])
    addRotation('rightLowerArm', at => [PALM_OUT, 0, -0.8 + 0.52 * swing(at), 'ZYX'])
    addRotation('rightHand', at => [PALM_OUT, -0.42 * swing(at), 0])
    // The waving hand stays nearly open; the resting one is relaxed.
    for (const [side, curl] of [['left', 1], ['right', 0.25]]) for (const [bone, angles] of handShape(side, curl)) addRotation(bone, () => angles)
    express(animation, vrm, 'wave', times)
    return retarget(animation, vrm)
  }

  const sin = (at, cycles, shift = 0) => Math.sin(2 * Math.PI * (cycles * at + shift))
  addRotation('head', at => [0.05 * sin(at, 2, 0.1) + 0.02 * sin(at, 1), 0.14 * sin(at, 1, 0.25), 0.05 * sin(at, 1, 0.6)])
  if (has('neck')) addRotation('neck', at => [0.02 * sin(at, 2, 0.3), 0.05 * sin(at, 1, 0.3), 0.02 * sin(at, 1)])
  if (has('hips')) addRotation('hips', at => [0, 0.05 * sin(at, 1, 0.5), 0.035 * sin(at, 1)])
  if (has('spine')) addRotation('spine', at => [0.02 * sin(at, 4, 0.2), -0.03 * sin(at, 1, 0.5), -0.03 * sin(at, 1)])
  const torso = has('chest') ? 'chest' : 'spine'
  if (torso === 'chest') addRotation('chest', at => [0.03 * sin(at, 4, 0.2) + 0.01 * sin(at, 1), -0.04 * sin(at, 1, 0.3), -0.02 * sin(at, 1)])
  for (const side of ['left', 'right']) {
    const sign = side === 'left' ? -1 : 1
    const lag = side === 'left' ? 0 : 0.18
    if (has(`${side}Shoulder`)) addRotation(`${side}Shoulder`, at => [0, 0, sign * 0.04 * sin(at, 4, lag)])
    addRotation(`${side}UpperArm`, at => [0.05 * sin(at, 1, lag), 0.03 * sin(at, 2, lag), sign * (1.4 + 0.05 * sin(at, 2, lag + 0.1))])
    if (has(`${side}LowerArm`)) addRotation(`${side}LowerArm`, at => [0, sign * (0.16 + 0.06 * sin(at, 2, lag + 0.3)), 0])
    // Loose fingers: a resting hand is slightly curled, each finger a different amount (pinky most, index least), and the
    // curl breathes a little. Flat straight fingers are what made the hands look like boards.
    for (const [finger, curl] of [['Index', 0.28], ['Middle', 0.4], ['Ring', 0.5], ['Little', 0.58]]) {
      for (const [joint, share] of [['Proximal', 0.8], ['Intermediate', 1], ['Distal', 0.6]]) {
        if (has(`${side}${finger}${joint}`)) addRotation(`${side}${finger}${joint}`, at => [0, 0, sign * curl * share * (1 + 0.12 * sin(at, 1, lag + 0.2))])
      }
    }
    for (const [joint, bend] of [['Metacarpal', 0.1], ['Proximal', 0.18], ['Distal', 0.15]]) {
      if (has(`${side}Thumb${joint}`)) addRotation(`${side}Thumb${joint}`, at => [0, sign * -0.12 * (joint === 'Metacarpal' ? 1 : 0), sign * bend * (1 + 0.1 * sin(at, 1, lag))])
    }
    if (has(`${side}Hand`)) addRotation(`${side}Hand`, at => [0.05 * sin(at, 2, lag + 0.5), 0, sign * 0.05 * sin(at, 1, lag)])
  }
  return retarget(animation, vrm)
}

// More hand-written motions, built like the idle above from math on the bones (no animation file needed): 'cheer' (arms up and
// pumping), 'stretch' (reach overhead, lean back, come down) and 'nod' (a quick yes). Arms that these do not raise rest at the
// sides, the same as the idle, so no pose falls back to a T. Bones a model lacks are skipped.
const EXTRA_MOTIONS = {
  cheer: { duration: 2, steps: 64 },
  stretch: { duration: 4, steps: 96 },
  nod: { duration: 2, steps: 64 },
  jump: { duration: 2, steps: 64 },
}
export const EXTRA_MOTION_NAMES = [...Object.keys(EXTRA_MOTIONS), ...Object.keys(POSED_MOTIONS)]

export function makeExtraMotion(vrm, kind) {
  const spec = EXTRA_MOTIONS[kind] ?? POSED_MOTIONS[kind]
  if (!spec) throw new Error('Unknown motion: ' + kind)
  const animation = new VRMAnimation()
  animation.duration = spec.duration
  const times = Array.from({ length: spec.steps + 1 }, (_, i) => (spec.duration * i) / spec.steps)
  const has = bone => !!vrm.humanoid.getNormalizedBoneNode(bone)
  const addRotation = (bone, at) => {
    if (!has(bone)) return
    const values = times.flatMap((_, i) => new Quaternion().setFromEuler(new Euler(...at(lagged(bone, i / spec.steps, spec.duration)))).toArray())
    animation.humanoidTracks.rotation.set(bone, new QuaternionKeyframeTrack(bone, times, values))
  }
  const sin = (at, cycles, shift = 0) => Math.sin(2 * Math.PI * (cycles * at + shift))
  const ease = at => 0.5 - 0.5 * Math.cos(2 * Math.PI * at) // 0, up to 1 in the middle, back to 0
  if (POSED_MOTIONS[kind]) {
    const poses = times.map((_, i) => motionPose(kind, i / spec.steps))
    for (const bone of poses[0].keys()) {
      if (!has(bone)) continue
      animation.humanoidTracks.rotation.set(bone, new QuaternionKeyframeTrack(bone, times, poses.flatMap(pose => pose.get(bone).toArray())))
    }
    express(animation, vrm, kind, times)
    return retarget(animation, vrm)
  }
  const torso = has('chest') ? 'chest' : 'spine'
  for (const side of ['left', 'right']) {
    const sign = side === 'left' ? -1 : 1
    const lag = side === 'left' ? 0 : 0.12
    if (kind === 'cheer') {
      addRotation(`${side}UpperArm`, at => [0.15, 0, sign * (1.4 - 2.3 * (0.93 + 0.14 * sin(at, 2, lag)))])
      addRotation(`${side}LowerArm`, at => [PALM_OUT, sign * (0.2 + 0.25 * sin(at, 2, lag)), 0, 'YXZ'])
      addRotation(`${side}Hand`, at => [PALM_OUT, -sign * 0.35 * sin(at, 4, lag), 0])
    } else if (kind === 'stretch') {
      addRotation(`${side}UpperArm`, at => [0.25 * ease(at), 0, sign * (1.4 - 2.45 * ease(at))])
      addRotation(`${side}LowerArm`, at => [0, sign * (0.16 - 0.06 * ease(at)), 0])
    } else if (kind === 'jump') {
      addRotation(`${side}UpperArm`, at => [0.12 * jumpLift(at), 0, sign * (1.4 - 1.9 * jumpLift(at))])
      addRotation(`${side}LowerArm`, at => [PALM_OUT * jumpLift(at), sign * (0.16 + 0.14 * jumpLift(at)), 0, 'YXZ'])
      addRotation(`${side}Hand`, at => [PALM_OUT * jumpLift(at), 0, 0])
    } else {
      addRotation(`${side}UpperArm`, () => [0, 0, sign * 1.4])
      addRotation(`${side}LowerArm`, () => [0, sign * 0.16, 0])
    }
  }
  for (const side of ['left', 'right']) {
    const curl = { cheer: 1.7, stretch: 0.3, jump: 0.5 }[kind] ?? 1
    for (const [bone, angles] of handShape(side, curl)) addRotation(bone, () => angles)
  }
  if (kind === 'jump') {
    addRotation('head', at => [-0.14 * jumpLift(at), 0, 0.08 * jumpLift(at)])
    addRotation('spine', at => [-0.05 * jumpLift(at), 0, 0])
  } else if (kind === 'cheer') {
    addRotation('head', at => [-0.16 + 0.1 * sin(at, 2), 0.14 * sin(at, 1), 0.09 * sin(at, 2, 0.25)])
    addRotation('spine', at => [-0.08 + 0.06 * sin(at, 2), 0.09 * sin(at, 1), 0])
    addRotation(torso, at => [-0.06 + 0.03 * sin(at, 2, 0.1), 0, 0.03 * sin(at, 1)])
    addRotation('hips', at => [0, 0.13 * sin(at, 1), 0.07 * sin(at, 2)])
  } else if (kind === 'stretch') {
    addRotation('head', at => [-0.32 * ease(at), 0, 0.1 * ease(at) * sin(at, 1)])
    addRotation('neck', at => [-0.1 * ease(at), 0, 0])
    addRotation('spine', at => [-0.18 * ease(at), 0, 0.1 * ease(at) * sin(at, 1)])
    addRotation(torso, at => [-0.12 * ease(at), 0, 0.03 * sin(at, 1)])
    addRotation('hips', at => [0, 0, 0.05 * sin(at, 1)])
  } else {
    // Two quick nods in the first half, then still; the spine follows a little.
    const dip = at => (at < 0.5 ? Math.sin(2 * Math.PI * 4 * at) : 0)
    addRotation('head', at => [0.3 * dip(at), 0, 0.05 * dip(at)])
    addRotation('neck', at => [0.08 * dip(at), 0, 0])
    addRotation('spine', at => [0.02 * dip(at), 0, 0])
  }
  express(animation, vrm, kind, times)
  return retarget(animation, vrm)
}
