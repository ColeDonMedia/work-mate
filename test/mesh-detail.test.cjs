// Tests for lowering a model's triangle count (mesh-detail.mjs) on a plain grid mesh.
const test = require('node:test')
const assert = require('node:assert/strict')

async function grid(n) {
  const THREE = await import('three')
  const position = new Float32Array((n + 1) * (n + 1) * 3)
  const indices = []
  for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) position.set([x, y, Math.sin(x / 8) * 0.4], (y * (n + 1) + x) * 3)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = y * (n + 1) + x
    indices.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
  geometry.setIndex(indices)
  const group = new THREE.Group()
  group.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial()))
  return { group, geometry, vertices: position.length / 3 }
}

test('half detail keeps about half the triangles and leaves every vertex in place', async () => {
  const { reduceDetail } = await import('../src/mesh-detail.mjs')
  const { group, geometry, vertices } = await grid(60) // 7200 triangles
  const stats = await reduceDetail(group, 0.5)
  assert.equal(stats.before, 7200)
  assert.ok(stats.after < 4600 && stats.after > 2500, String(stats.after))
  assert.equal(geometry.index.count / 3, stats.after)
  assert.equal(geometry.attributes.position.count, vertices)
  assert.equal(stats.meshes, 1)
})

test('full detail and small meshes are left alone', async () => {
  const { reduceDetail } = await import('../src/mesh-detail.mjs')
  const big = await grid(60)
  assert.equal((await reduceDetail(big.group, 1)).after, 7200)
  const small = await grid(10) // 200 triangles: under the floor
  assert.equal((await reduceDetail(small.group, 0.25)).after, 200)
})

test('a mesh without an index list (like an OBJ file) is welded, then reduced', async () => {
  const { reduceDetail } = await import('../src/mesh-detail.mjs')
  const { group, geometry } = await grid(60)
  const flat = geometry.toNonIndexed()
  group.children[0].geometry = flat
  const stats = await reduceDetail(group, 0.5)
  assert.equal(stats.before, 7200)
  assert.ok(stats.after < 4600, String(stats.after))
  assert.ok(group.children[0].geometry.index)
})

test('a non-indexed mesh with two materials is left untouched', async () => {
  const { reduceDetail } = await import('../src/mesh-detail.mjs')
  const { group, geometry } = await grid(60)
  const flat = geometry.toNonIndexed()
  flat.addGroup(0, 10000, 0)
  flat.addGroup(10000, 11600, 1)
  group.children[0].geometry = flat
  const stats = await reduceDetail(group, 0.5)
  assert.equal(group.children[0].geometry, flat)
  assert.equal(flat.index, null)
  assert.equal(flat.groups.length, 2)
  assert.equal(stats.meshes, 0)
})
