// Tests that a plain skinned model becomes a VRM that three-vrm can load, with the right bones, expressions, facing and size.
const test = require('node:test')
const assert = require('node:assert/strict')

// GLTFExporter reads its binary through FileReader, which Node does not have.
globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) { blob.arrayBuffer().then(r => { this.result = r; this.onloadend?.() }) }
  readAsDataURL(blob) { blob.arrayBuffer().then(r => { this.result = 'data:application/octet-stream;base64,' + Buffer.from(r).toString('base64'); this.onloadend?.() }) }
}

// A little character: hips at y, spine up to a head, arms out to the sides (left hand at `leftX`), legs down, one skinned box with face shapes.
async function character({ leftX = 0.5, scale = 1, names = n => n } = {}) {
  const THREE = await import('three')
  const make = (name, x, y, parent) => { const b = new THREE.Bone(); b.name = names(name); b.position.set(x, y, 0); parent?.add(b); return b }
  const hips = make('Hips', 0, 1, null)
  const spine = make('Spine', 0, 0.2, hips)
  const neck = make('Neck', 0, 0.3, spine)
  const head = make('Head', 0, 0.15, neck)
  const arm = (side, sign) => {
    const sh = make(side + 'Shoulder', sign * 0.1, 0.25, spine)
    const up = make(side + 'Arm', sign * 0.15, 0, sh)
    const lo = make(side + 'ForeArm', sign * 0.25, 0, up)
    make(side + 'Hand', sign * 0.25, 0, lo)
  }
  arm('Left', Math.sign(leftX)); arm('Right', -Math.sign(leftX))
  const leg = (side, x) => {
    const up = make(side + 'UpLeg', x, 0, hips)
    const lo = make(side + 'Leg', 0, -0.45, up)
    const foot = make(side + 'Foot', 0, -0.4, lo)
    make(side + 'ToeBase', 0, -0.05, foot)
  }
  leg('Left', 0.1); leg('Right', -0.1)
  const bones = []
  hips.traverse(b => bones.push(b))
  const geometry = new THREE.BoxGeometry(1, 2, 0.5, 1, 1, 1)
  const count = geometry.attributes.position.count
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Array(count * 4).fill(0), 4))
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Array(count).fill(0).flatMap(() => [1, 0, 0, 0]), 4))
  geometry.morphAttributes.position = [new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3), new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3)]
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshStandardMaterial({ color: 0xff8080 }))
  mesh.morphTargetDictionary = { 'vrc.v_aa': 0, Blink: 1 }
  mesh.morphTargetInfluences = [0, 0]
  mesh.add(bones[0])
  mesh.bind(new THREE.Skeleton(bones))
  const root = new THREE.Group()
  root.add(mesh)
  root.scale.setScalar(scale)
  root.updateMatrixWorld(true)
  return { root, THREE, hips }
}

async function loadBack(buffer) {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
  const { VRMLoaderPlugin } = await import('@pixiv/three-vrm')
  const loader = new GLTFLoader()
  loader.register(parser => new VRMLoaderPlugin(parser))
  const gltf = await new Promise((resolve, reject) => loader.parse(buffer, '', resolve, reject))
  return gltf.userData.vrm
}

test('a skinned character becomes a VRM that loads with its bones and face shapes', async () => {
  const { exportVRM, inspectSkeleton } = await import('../src/vrm-export.mjs')
  const { root } = await character()
  assert.equal(inspectSkeleton(root).complete, true)
  const buffer = await exportVRM(root, { title: 'Test Girl' })
  assert.equal(Buffer.from(buffer).toString('latin1', 0, 4), 'glTF')
  const vrm = await loadBack(buffer)
  assert.ok(vrm, 'three-vrm recognised the file')
  assert.equal(vrm.meta.name, 'Test Girl')
  assert.equal(vrm.humanoid.getRawBoneNode('leftHand').name, 'LeftHand')
  assert.equal(vrm.humanoid.getRawBoneNode('rightUpperLeg').name, 'RightUpLeg')
  assert.ok(vrm.expressionManager.getExpression('aa'), 'the A mouth shape is an expression')
  assert.ok(vrm.expressionManager.getExpression('blink'))
})

test('a model facing the wrong way is turned, and one in centimetres is scaled to metres', async () => {
  const { exportVRM } = await import('../src/vrm-export.mjs')
  const wrong = await character({ leftX: -0.5 }) // left hand on -X: facing -Z
  const vrm = await loadBack(await exportVRM(wrong.root))
  const { Vector3 } = await import('three')
  vrm.scene.updateMatrixWorld(true)
  const left = vrm.humanoid.getRawBoneNode('leftHand').getWorldPosition(new Vector3())
  const right = vrm.humanoid.getRawBoneNode('rightHand').getWorldPosition(new Vector3())
  assert.ok(left.x > right.x, 'left hand ends on +X')
  const big = await character({ scale: 100 })
  const vrm2 = await loadBack(await exportVRM(big.root))
  const { Box3 } = await import('three')
  assert.ok(new Box3().setFromObject(vrm2.scene).getSize(new Vector3()).y < 10)
})

test('a skeleton that cannot be matched is refused with the missing bones named', async () => {
  const { exportVRM } = await import('../src/vrm-export.mjs')
  const { root } = await character({ names: n => (n === 'LeftHand' ? 'Paw' : n) })
  await assert.rejects(exportVRM(root), error => error.missing?.includes('leftHand'))
})

test('Unity cartoon settings reach the file, and an outlined piece is indexed so all of it is drawn', async () => {
  const { exportVRM } = await import('../src/vrm-export.mjs')
  const { root } = await character()
  const mesh = root.children[0]
  mesh.geometry = mesh.geometry.toNonIndexed() // as FBX pieces arrive
  mesh.geometry.morphAttributes.position = [new (await import('three')).Float32BufferAttribute(new Float32Array(mesh.geometry.attributes.position.count * 3), 3), new (await import('three')).Float32BufferAttribute(new Float32Array(mesh.geometry.attributes.position.count * 3), 3)]
  const toon = new Map([[mesh.material, { shade: { color: [0.1, 0.2, 0.3], map: null, tint: false, strength: 1 }, outline: { width: 0.005, color: [1, 0, 0] } }]])
  const buffer = Buffer.from(await exportVRM(root, { toon }))
  const json = JSON.parse(buffer.subarray(20, 20 + buffer.readUInt32LE(12)).toString('utf8'))
  const mtoon = json.materials[0].extensions.VRMC_materials_mtoon
  assert.deepEqual(mtoon.shadeColorFactor, [0.1, 0.2, 0.3])
  assert.deepEqual([mtoon.outlineWidthMode, mtoon.outlineWidthFactor, mtoon.outlineColorFactor], ['worldCoordinates', 0.005, [1, 0, 0]])
  assert.ok(json.meshes[0].primitives.every(p => p.indices !== undefined))
})
