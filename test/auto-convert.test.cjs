// Tests for src/auto-convert.cjs: which unpacked models are turned into characters without being asked.
const test = require('node:test')
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { createAutoConvert, PER_PACKAGE } = require('../src/auto-convert.cjs')

const unpackedRoot = join(__dirname, 'unpacked')
const inPack = (pack, name) => join(unpackedRoot, pack, 'stem', name)

function setup({ notes = () => ({ humanoid: true }), answer = () => null } = {}) {
  const list = []
  const values = {}
  const converted = []
  const said = []
  const auto = createAutoConvert({
    unpackedRoot, convertedDir: 'converted',
    settings: { get: key => values[key], update: patch => Object.assign(values, patch) },
    library: () => list,
    say: text => said.push(text),
    log: (kind, text) => assert.fail(`${kind}: ${text}`),
    readNotes: async path => notes(path),
    exists: async () => true,
    busy: () => false,
    convert: async path => {
      converted.push(path)
      const result = answer(path) ?? { status: 'done', path: path + '.vrm', notice: 'made' }
      if (result.status === 'done') list.push(result.path)
      return result
    },
    add: async paths => list.push(...paths),
  })
  const add = (...paths) => { list.push(...paths); return auto.consider(paths) }
  return { add, list, converted, said, values }
}

test('a Unity character is made ready once, and adding it again reuses the result', async () => {
  const box = setup()
  const model = inPack('a', 'girl.fbx')
  await box.add(model)
  assert.deepEqual(box.converted, [model])
  assert.equal(box.values.converted[model], model + '.vrm')
  box.list.splice(box.list.indexOf(model + '.vrm'), 1)
  await box.add(model)
  assert.equal(box.converted.length, 1)
  assert.ok(box.list.includes(model + '.vrm'))
})

test('loose files, packs that already hold a VRM and models Unity did not set up as people are left alone', async () => {
  const box = setup({ notes: path => (path.includes('prop') ? { humanoid: false } : { humanoid: true }) })
  await box.add(join(__dirname, 'Downloads', 'loose.fbx'), inPack('b', 'a.fbx'), inPack('b', 'a.vrm'), inPack('c', 'prop.fbx'), inPack('c', 'thing.glb'))
  assert.deepEqual(box.converted, [])
})

test('a .glb built from a Unity package is made ready', async () => {
  const box = setup({ notes: () => ({ humanoid: true, built: true }) })
  const model = inPack('a', 'girl.glb')
  await box.add(model)
  assert.deepEqual(box.converted, [model])
})

test('what cannot be finished is reported once, clothing is skipped, and one package is capped', async () => {
  const box = setup({ answer: path => (path.includes('shirt') ? { status: 'skip' } : path.includes('odd') ? { status: 'needs' } : null) })
  const many = Array.from({ length: PER_PACKAGE + 1 }, (_, i) => inPack('d', `v${i}.fbx`))
  await box.add(inPack('d', 'shirt.fbx'), inPack('d', 'odd.fbx'), ...many)
  assert.equal(box.converted.length, 1 + PER_PACKAGE) // the shirt (skipped, not counted), then PER_PACKAGE that count
  assert.equal(box.said.filter(text => text.includes('could not be made ready')).length, 1)
})
