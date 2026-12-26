// The posed built-in moves: they loop cleanly and the arms end up where the move's name says.
const { test } = require('node:test')
const assert = require('node:assert/strict')

const load = async () => ({ ...(await import('../src/motion-poses.mjs')), ...(await import('three')) })

// Where the forearm points in the model's space, with the torso left upright.
const foreDirection = (THREE, pose, side) => new THREE.Vector3(side === 'left' ? 1 : -1, 0, 0)
  .applyQuaternion(pose.get(`${side}UpperArm`).clone().multiply(pose.get(`${side}LowerArm`)))

test('every posed move starts where it ends and stays finite', async () => {
  const { POSED_MOTIONS, motionPose } = await load()
  assert.deepEqual(Object.keys(POSED_MOTIONS), ['bow', 'clap', 'shrug', 'think', 'look', 'dance'])
  for (const kind of Object.keys(POSED_MOTIONS)) {
    const first = motionPose(kind, 0), last = motionPose(kind, 1)
    for (const [bone, q] of first) assert.ok(q.angleTo(last.get(bone)) < 0.01, `${kind} ${bone}`)
    for (let i = 0; i <= 20; i++) for (const q of motionPose(kind, i / 20).values()) assert.ok(q.toArray().every(Number.isFinite), kind)
  }
})

test('think raises the right hand, clap brings the hands together and apart, bow leans forward, look turns both ways', async () => {
  const THREE = await load()
  const { motionPose } = THREE
  assert.ok(foreDirection(THREE, motionPose('think', 0.5), 'right').y > 0.6)
  assert.ok(foreDirection(THREE, motionPose('think', 0), 'right').y < -0.8)
  const inward = at => -foreDirection(THREE, motionPose('clap', at), 'left').x
  assert.ok(inward(0) > 0.6 && inward(0.125) < 0.3)
  const forward = q => new THREE.Vector3(0, 1, 0).applyQuaternion(q).z
  assert.ok(forward(motionPose('bow', 0.5).get('spine')) > 0.2)
  const face = at => new THREE.Vector3(0, 0, 1).applyQuaternion(motionPose('look', at).get('head')).x
  assert.ok(face(0.25) > 0.4 && face(0.75) < -0.4)
  assert.ok(foreDirection(THREE, motionPose('dance', 1 / 16), 'left').y > 0.8)
})

test('follow-through: hands trail the body and a loop still closes', async () => {
  const { lagged } = await load()
  assert.equal(lagged('spine', 0.5, 2), 0.5)
  assert.ok(lagged('rightHand', 0.5, 2) < lagged('rightLowerArm', 0.5, 2))
  assert.ok(Math.abs(lagged('head', 0, 2) - lagged('head', 1, 2)) < 1e-9)
})

test('faces stay between 0 and 1 and loop; bent knees keep the feet flat under the hips', async () => {
  const THREE = await load()
  const { motionFace, motionBounce, kneeBend } = THREE
  for (const kind of ['wave', 'cheer', 'stretch', 'nod', 'bow', 'clap', 'shrug', 'think', 'look', 'dance', 'jump']) {
    for (let i = 0; i <= 20; i++) for (const w of Object.values(motionFace(kind, i / 20))) assert.ok(w >= 0 && w <= 1, kind)
    for (const [name, w] of Object.entries(motionFace(kind, 0))) assert.ok(Math.abs(w - motionFace(kind, 1)[name]) < 0.01, kind)
  }
  assert.equal(motionBounce('think', 0.3), null)
  const { legs, drop } = kneeBend(0.3)
  const thigh = legs.get('leftUpperLeg'), shin = thigh.clone().multiply(legs.get('leftLowerLeg'))
  const foot = new THREE.Vector3(0, -0.5, 0).applyQuaternion(thigh).add(new THREE.Vector3(0, -0.5, 0).applyQuaternion(shin))
  assert.ok(Math.abs(foot.z) < 1e-9 && Math.abs(foot.y + 1 - drop) < 1e-9)
  assert.ok(shin.clone().multiply(legs.get('leftFoot')).angleTo(new THREE.Quaternion()) < 1e-6)
})

test('hands curl more towards the little finger and mirror each other; a jump leaves the ground and lands where it began', async () => {
  const { handShape, motionBounce } = await load()
  const left = handShape('left', 1), right = handShape('right', 1)
  assert.ok(Math.abs(left.get('leftLittleIntermediate')[2]) > Math.abs(left.get('leftIndexIntermediate')[2]))
  for (const [bone, [x, y, z]] of left) assert.deepEqual(right.get(bone.replace('left', 'right')), [x, -y || 0, -z || 0].map((v, i) => (i ? v : x)), bone)
  assert.ok(left.has('leftThumbProximal'))
  assert.ok(motionBounce('jump', 0.41).hop > 0.1 && motionBounce('jump', 0.12).bend > 0.3)
  assert.deepEqual(motionBounce('jump', 0), motionBounce('jump', 1))
})

test('palms: clapping hands face each other, a shrug turns them up, a dance shows them', async () => {
  const THREE = await load()
  const palm = (pose, side) => new THREE.Vector3(0, -1, 0).applyQuaternion(
    ['UpperArm', 'LowerArm', 'Hand'].reduce((q, part) => q.multiply(pose.get(side + part)), new THREE.Quaternion()))
  const clap = THREE.motionPose('clap', 0)
  assert.ok(palm(clap, 'left').x < -0.6 && palm(clap, 'right').x > 0.6)
  assert.ok(palm(THREE.motionPose('shrug', 0.5), 'left').y > 0.6)
  assert.ok(palm(THREE.motionPose('dance', 0), 'right').z > 0.6, 'the raised hand')
  // No wrist spins round between one frame and the next.
  for (const kind of ['clap', 'shrug', 'dance']) {
    for (let i = 0; i < 200; i++) {
      for (const bone of ['leftHand', 'rightHand', 'leftLowerArm', 'rightLowerArm']) {
        const step = THREE.motionPose(kind, i / 200).get(bone).angleTo(THREE.motionPose(kind, (i + 1) / 200).get(bone))
        assert.ok(step < 0.25, `${kind} ${bone} at ${i / 200}: ${step.toFixed(2)}`)
      }
    }
  }
})
