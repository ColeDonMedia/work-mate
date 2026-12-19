const test = require('node:test')
const assert = require('node:assert/strict')

// Build a minimal VMD: bones is [{ name, frame, pos:[x,y,z], rot:[x,y,z,w] }]
function makeVMD(bones) {
  const sjis = new Map() // names are encoded through a tiny table to avoid needing an encoder
  const buffer = Buffer.alloc(54 + bones.length * 111)
  buffer.write('Vocaloid Motion Data 0002', 0, 'ascii')
  buffer.writeUInt32LE(bones.length, 50)
  bones.forEach((bone, index) => {
    const at = 54 + index * 111
    bone.nameBytes.copy(buffer, at)
    buffer.writeUInt32LE(bone.frame, at + 15)
    bone.pos.forEach((v, i) => buffer.writeFloatLE(v, at + 19 + i * 4))
    bone.rot.forEach((v, i) => buffer.writeFloatLE(v, at + 31 + i * 4))
  })
  void sjis
  return new Uint8Array(buffer)
}
// Shift-JIS bytes for the names used here.
const NAMES = {
  center: Buffer.from([0x83, 0x5a, 0x83, 0x93, 0x83, 0x5e, 0x81, 0x5b]), // センター
  head: Buffer.from([0x93, 0xaa]), // 頭
  leftArm: Buffer.from([0x8d, 0xb6, 0x98, 0x72]), // 左腕
}
const key = (name, frame, pos = [0, 0, 0], rot = [0, 0, 0, 1]) => ({ nameBytes: NAMES[name], frame, pos, rot })

test('parses names, frames and converts handedness', async () => {
  const { parseVMD } = await import('../src/vmd.mjs')
  const vmd = parseVMD(makeVMD([key('center', 0), key('center', 30, [1, 2, 3], [0.1, 0.2, 0.3, 0.9]), key('head', 15)]))
  assert.equal(vmd.lastFrame, 30)
  assert.deepEqual([...vmd.bones.keys()].sort(), ['センター', '頭'].sort())
  const last = vmd.bones.get('センター')[1]
  assert.deepEqual(last.position.map(v => Math.round(v * 1e3) / 1e3), [1, 2, -3])
  assert.deepEqual(last.rotation.map(v => Math.round(v * 1e3) / 1e3), [-0.1, -0.2, 0.3, 0.9])
})

test('rejects files that are not VMD or are cut short', async () => {
  const { parseVMD } = await import('../src/vmd.mjs')
  assert.throws(() => parseVMD(new Uint8Array(100)), /not a VMD/)
  const good = makeVMD([key('head', 0)])
  assert.throws(() => parseVMD(good.subarray(0, 80)), /damaged/)
})

test('converts: hips follow the centre, arms get the A-pose tilt, untouched bones are skipped', async () => {
  const { parseVMD, convertVMD } = await import('../src/vmd.mjs')
  const { Vector3, Quaternion } = await import('three')
  const rest = { hipsHeight: 0.85, left: null, right: null }
  const result = convertVMD(parseVMD(makeVMD([
    key('center', 0), key('center', 30, [0, 10, 0]), key('leftArm', 0), key('leftArm', 30),
  ])), rest)
  assert.equal(result.duration, 1)
  assert.ok(result.rotation.has('hips') && result.rotation.has('leftUpperArm'))
  assert.ok(!result.rotation.has('head'))
  // 10 MMD units up = 0.8 m at this body size.
  assert.ok(Math.abs(result.translation[91] - (0.85 + 0.8)) < 1e-3)
  // A zero arm rotation becomes just the tilt, about 40 degrees below horizontal, around Z.
  const q = new Quaternion().fromArray(result.rotation.get('leftUpperArm').values, 0)
  const tilted = new Vector3(1, 0, 0).applyQuaternion(q)
  assert.ok(tilted.y < -0.6 && tilted.y > -0.7, `left arm points ${tilted.y} down`)
})

test('leg IK puts the foot on the target', async () => {
  const { parseVMD, convertVMD } = await import('../src/vmd.mjs')
  const { Vector3, Quaternion } = await import('three')
  const leg = x => ({ upper: new Vector3(x, -0.05, 0), lower: new Vector3(x, -0.45, 0), foot: new Vector3(x, -0.82, 0) })
  const rest = { hipsHeight: 0.85, left: leg(0.08), right: leg(-0.08) }
  const ikName = Buffer.from([0x8d, 0xb6, 0x91, 0xab, 0x82, 0x68, 0x82, 0x6a]) // 左足ＩＫ
  const raise = [0, 3, 0] // 3 MMD units = 0.24 m up
  const result = convertVMD(parseVMD(makeVMD([
    { nameBytes: ikName, frame: 0, pos: raise, rot: [0, 0, 0, 1] },
  ])), rest)
  const rot = bone => new Quaternion().fromArray(result.rotation.get(bone).values, 0)
  const hips = rot('hips')
  const upper = hips.clone().multiply(rot('leftUpperLeg'))
  const lower = upper.clone().multiply(rot('leftLowerLeg'))
  const hipPos = new Vector3(0.08, -0.05, 0).applyQuaternion(hips).add(new Vector3(0, 0.85, 0))
  const knee = new Vector3(0, -0.4, 0).applyQuaternion(upper).add(hipPos)
  const foot = new Vector3(0, -0.37, 0).applyQuaternion(lower).add(knee)
  const want = new Vector3(0.08, 0.85 - 0.82 + 0.24, 0)
  assert.ok(foot.distanceTo(want) < 0.02, `foot at ${foot.toArray()} wanted ${want.toArray()}`)
  assert.ok(knee.z > hipPos.z, 'knee bends forward')
})
