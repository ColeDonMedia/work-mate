const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { scanModelFolder } = require('../src/model-folder.cjs')

function makeFolder(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mate-model-'))
  for (const file of files) {
    const target = path.join(dir, ...file.split('/'))
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, '{}')
  }
  return dir
}

test('finds expression, motion and VTube files next to the model, with "/" paths', () => {
  const dir = makeFolder(['m.model3.json', 'a.exp3.json', 'B.EXP3.JSON', 'idle.motion3.json', 'm.vtube.json', 'tex.png'])
  const found = scanModelFolder(dir, { modelName: 'm.model3.json' })
  assert.deepEqual(found.expressions, ['a.exp3.json', 'B.EXP3.JSON'])
  assert.deepEqual(found.motions, ['idle.motion3.json'])
  assert.equal(found.vtube, 'm.vtube.json')
  assert.equal(found.truncated, false)
  fs.rmSync(dir, { recursive: true })
})

test('looks inside sub-folders, shallow ones first, in natural name order', () => {
  const dir = makeFolder(['expressions/e10.exp3.json', 'expressions/e2.exp3.json', 'top.exp3.json', 'a/b/c/three.exp3.json', 'a/b/c/d/four.exp3.json'])
  // maxDepth counts folder levels below the model folder: three levels are read, the fourth is not.
  const found = scanModelFolder(dir, { maxDepth: 3 })
  assert.deepEqual(found.expressions, ['top.exp3.json', 'expressions/e2.exp3.json', 'expressions/e10.exp3.json', 'a/b/c/three.exp3.json'])
  const shallow = scanModelFolder(dir, { maxDepth: 1 })
  assert.deepEqual(shallow.expressions, ['top.exp3.json', 'expressions/e2.exp3.json', 'expressions/e10.exp3.json'])
  fs.rmSync(dir, { recursive: true })
})

test('prefers the VTube file named after the model, and skips dot folders', () => {
  const dir = makeFolder(['other.vtube.json', 'My Model.vtube.json', '.hidden/x.exp3.json', 'ok/y.exp3.json'])
  const found = scanModelFolder(dir, { modelName: 'My Model.model3.json' })
  assert.equal(found.vtube, 'My Model.vtube.json')
  assert.deepEqual(found.expressions, ['ok/y.exp3.json'])
  const none = scanModelFolder(dir, { modelName: 'Unrelated.model3.json' })
  assert.equal(none.vtube, 'My Model.vtube.json', 'with no match by name, the first one in name order is used')
  fs.rmSync(dir, { recursive: true })
})

test('stops at the entry and file limits and says so', () => {
  const files = Array.from({ length: 30 }, (_value, i) => `e${String(i).padStart(2, '0')}.exp3.json`)
  const dir = makeFolder(files)
  const fewFiles = scanModelFolder(dir, { maxFiles: 10 })
  assert.equal(fewFiles.expressions.length, 10)
  assert.equal(fewFiles.truncated, true)
  const fewEntries = scanModelFolder(dir, { maxEntries: 5 })
  assert.equal(fewEntries.expressions.length, 5)
  assert.equal(fewEntries.truncated, true)
  fs.rmSync(dir, { recursive: true })
})

test('does not follow links out of the folder', t => {
  const outside = makeFolder(['secret.exp3.json'])
  const dir = makeFolder(['inside.exp3.json'])
  try {
    fs.symlinkSync(outside, path.join(dir, 'link'), 'junction')
  } catch {
    t.skip('this system will not make a link here')
    fs.rmSync(outside, { recursive: true })
    fs.rmSync(dir, { recursive: true })
    return
  }
  const found = scanModelFolder(dir)
  assert.deepEqual(found.expressions, ['inside.exp3.json'])
  fs.rmSync(dir, { recursive: true })
  fs.rmSync(outside, { recursive: true })
})

test('a folder that is missing gives an empty result, not an error', () => {
  const found = scanModelFolder(path.join(os.tmpdir(), 'mate-no-such-folder-' + Date.now()))
  assert.deepEqual(found, { expressions: [], motions: [], vtube: '', truncated: false })
})
