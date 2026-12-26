// Tests for src/parts.mjs: which pieces a model offers, the model's defaults, and the guard against hiding everything.
const test = require('node:test')
const assert = require('node:assert')

const load = () => import('../src/parts.mjs')

// The least of three.js that listParts looks at.
function node(name, extra = {}, children = []) {
  const self = { name, visible: true, userData: {}, children, ...extra }
  for (const child of children) child.parent = self
  self.traverse = visit => { visit(self); for (const child of self.children) child.traverse(visit) }
  return self
}
const material = (name, extra = {}) => ({ name, visible: true, ...extra })
const mesh = (name, mat = material(name + ' skin'), extra = {}) => node(name, { isMesh: true, material: mat, geometry: { userData: {} }, ...extra })

test('one part per mesh, with repeated names numbered', async () => {
  const { listParts } = await load()
  const parts = listParts(node('root', {}, [mesh('Hat'), mesh('Jacket'), node('g', {}, [mesh('Hat')])]))
  assert.deepStrictEqual(parts.map(part => [part.id, part.label]), [['Hat#1', 'Hat'], ['Jacket#1', 'Jacket'], ['Hat#2', 'Hat (2)']])
})

test('a mesh with several materials, or split into sibling meshes, lists a part per material', async () => {
  const { listParts, togglePart } = await load()
  const shirt = material('Shirt'), pants = material('Pants (Instance)')
  const fbx = mesh('Body', [shirt, pants])
  const split = node('Body', {}, [mesh('Body_1', material('Face')), mesh('Body_2', material('Hair'))])
  const parts = listParts(node('root', {}, [fbx, split]))
  assert.deepStrictEqual(parts.map(part => part.label), ['Shirt', 'Pants', 'Face', 'Hair'])
  assert.ok(togglePart(parts, 'Shirt#1'))
  assert.strictEqual(shirt.visible, false)
  assert.strictEqual(fbx.visible, true)
})

test('an outline material is not a part of its own', async () => {
  const { listParts, togglePart } = await load()
  const body = mesh('Body', [material('Skin'), material('Skin (Outline)', { isOutline: true })])
  const parts = listParts(node('root', {}, [body, mesh('Hat')]))
  assert.deepStrictEqual(parts.map(part => part.label), ['Body', 'Hat'])
  togglePart(parts, 'Body#1')
  assert.strictEqual(body.visible, false)
})

test('the model\'s defaults apply only when nothing was chosen; an empty choice shows everything', async () => {
  const { listParts, applyParts, hiddenIds } = await load()
  const parts = listParts(node('root', {}, [mesh('Body'), mesh('Hat', material('h'), { userData: { workMateHidden: true } })]))
  applyParts(parts, null)
  assert.deepStrictEqual(hiddenIds(parts), ['Hat#1'])
  applyParts(parts, [])
  assert.deepStrictEqual(hiddenIds(parts), [])
  applyParts(parts, ['Body#1'])
  assert.deepStrictEqual(hiddenIds(parts), ['Body#1'])
})

test('the last part showing cannot be hidden, by a click or by a saved choice', async () => {
  const { listParts, applyParts, togglePart, hiddenIds } = await load()
  const parts = listParts(node('root', {}, [mesh('Body'), mesh('Hat')]))
  assert.ok(togglePart(parts, 'Hat#1'))
  assert.strictEqual(togglePart(parts, 'Body#1'), false)
  assert.strictEqual(togglePart(parts, 'nothing'), false)
  applyParts(parts, ['Body#1', 'Hat#1'])
  assert.deepStrictEqual(hiddenIds(parts), [])
})
