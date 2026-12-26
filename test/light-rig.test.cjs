// The light rig: plain lighting leaves a model's own materials alone, and a chosen style and rim light change them
// from their first values, so changing back and forth never piles up.
const test = require('node:test')
const assert = require('node:assert/strict')

const load = async () => ({ ...(await import('../src/light-rig.mjs')), THREE: await import('three') })

function scene(THREE, material) {
  const root = new THREE.Group()
  root.add(new THREE.Mesh(new THREE.BoxGeometry(), material))
  return [root, new THREE.DirectionalLight(), new THREE.AmbientLight()]
}

const cartoonMaterial = THREE => ({ isMToonMaterial: true, shadeColorFactor: new THREE.Color(0.8, 0.6, 0.4),
  parametricRimColorFactor: new THREE.Color(0.1, 0, 0), parametricRimFresnelPowerFactor: 7, rimLightingMixFactor: 1 })

test('plain lighting keeps a cartoon material as it was made, also after other choices', async () => {
  const { lightRig, THREE } = await load()
  const material = cartoonMaterial(THREE)
  const [root, key, fill] = scene(THREE, material)
  const set = lightRig(root, key, fill)
  set({ style: 'split', rim: 1, colors: { rim: '#0000ff' } })
  assert.ok(material.shadeColorFactor.r < 0.8, 'deeper shadow')
  assert.equal(material.parametricRimColorFactor.b, 1)
  assert.equal(material.rimLightingMixFactor, 0)
  set({ style: 'split', rim: 1, colors: { rim: '#0000ff' } })
  assert.equal(material.parametricRimColorFactor.b, 1, 'does not add up')
  set()
  assert.deepEqual(material.shadeColorFactor.toArray(), [0.8, 0.6, 0.4])
  assert.deepEqual(material.parametricRimColorFactor.toArray(), [0.1, 0, 0])
  assert.equal(material.parametricRimFresnelPowerFactor, 7)
  assert.equal(material.rimLightingMixFactor, 1)
  assert.equal(key.intensity, 2.2)
  assert.equal(fill.intensity, 1.3)
})

test('an ordinary material gets the glow added to its shader, black until a rim light is chosen', async () => {
  const { lightRig, THREE } = await load()
  const material = new THREE.MeshStandardMaterial()
  const [root, key, fill] = scene(THREE, material)
  const set = lightRig(root, key, fill)
  const shader = { uniforms: {}, fragmentShader: THREE.ShaderLib.physical.fragmentShader }
  material.onBeforeCompile(shader)
  assert.ok(shader.fragmentShader.includes('outgoingLight += edgeGlow'), 'the chunk it hooks onto is still there')
  assert.match(shader.fragmentShader, /, normal\)\), \d+\.\d+\);/, 'the glow power is one decimal number, or the shader does not compile')
  set()
  assert.deepEqual(shader.uniforms.edgeGlow.value.toArray(), [0, 0, 0])
  set({ rim: 1, colors: { rim: '#00ff00' } })
  assert.deepEqual(shader.uniforms.edgeGlow.value.toArray(), [0, 1, 0])
})
