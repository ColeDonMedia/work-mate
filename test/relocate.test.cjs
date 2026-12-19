// Tests for finding a moved model file and rewriting the remembered paths (src/relocate.cjs).
const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, writeFile, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { pickReplacement, locateIn, relocateInList, relocateCharacters, describeNotFound } = require('../src/relocate.cjs')

test('pickReplacement matches the file name in any letter case', () => {
  assert.equal(pickReplacement('C:\\old\\Hana.vrm', ['D:\\new\\hana.VRM', 'D:\\new\\other.vrm']), 'D:\\new\\hana.VRM')
})

test('pickReplacement ignores files of another kind and other names', () => {
  assert.equal(pickReplacement('C:\\old\\Hana.vrm', ['D:\\new\\Hana.glb', 'D:\\new\\Hanako.vrm']), null)
  assert.equal(pickReplacement('C:\\old\\Hana.vrm', []), null)
  assert.equal(pickReplacement('C:\\old\\Hana.vrm', null), null)
})

test('pickReplacement prefers the same letter case, then the shallower path, then name order', () => {
  assert.equal(pickReplacement('C:\\old\\Hana.vrm', ['D:\\a\\hana.vrm', 'D:\\z\\Hana.vrm']), 'D:\\z\\Hana.vrm')
  assert.equal(pickReplacement('C:\\old\\Hana.vrm', ['D:\\a\\b\\Hana.vrm', 'D:\\a\\Hana.vrm']), 'D:\\a\\Hana.vrm')
  assert.equal(pickReplacement('C:\\old\\Hana.vrm', ['D:\\b\\Hana.vrm', 'D:\\a\\Hana.vrm']), 'D:\\a\\Hana.vrm')
})

test('pickReplacement tells generic Live2D file names apart by their folder', () => {
  const found = ['D:\\m\\Mia\\model.model3.json', 'D:\\m\\Zed\\model.model3.json']
  assert.equal(pickReplacement('C:\\old\\Zed\\model.model3.json', found), 'D:\\m\\Zed\\model.model3.json')
  assert.equal(pickReplacement('C:\\old\\Mia\\model.model3.json', found), 'D:\\m\\Mia\\model.model3.json')
})

test('relocateInList swaps in place, drops a duplicate, and leaves unknown entries alone', () => {
  assert.deepEqual(relocateInList(['a', 'b', 'c'], 'b', 'x'), ['a', 'x', 'c'])
  assert.deepEqual(relocateInList(['a', 'b', 'c'], 'b', 'c'), ['a', 'c'])
  assert.deepEqual(relocateInList(['a', 'b'], 'zz', 'x'), ['a', 'b'])
  assert.deepEqual(relocateInList(['a', 'b'], 'a', 'a'), ['a', 'b'])
  assert.deepEqual(relocateInList(undefined, 'a', 'b'), [])
})

test('relocateCharacters changes only the matching saved character', () => {
  const saved = [{ path: 'a', zoom: 1 }, { path: 'b', zoom: 2 }, null]
  assert.deepEqual(relocateCharacters(saved, 'b', 'c'), [{ path: 'a', zoom: 1 }, { path: 'c', zoom: 2 }, null])
  assert.equal(relocateCharacters(undefined, 'b', 'c'), undefined)
})

test('describeNotFound names the file and says what to do', () => {
  assert.match(describeNotFound('C:\\old\\Hana.vrm', 3), /Hana\.vrm is not in that folder/)
  assert.match(describeNotFound('C:\\old\\Hana.vrm', 0), /no models in that folder/)
})

test('locateIn finds the file inside nested folders of a chosen folder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'relocate-'))
  try {
    await mkdir(join(root, 'sub', 'deeper'), { recursive: true })
    await writeFile(join(root, 'sub', 'deeper', 'Hana.vrm'), 'x')
    await writeFile(join(root, 'sub', 'Other.vrm'), 'x')
    const hit = await locateIn(root, 'C:\\gone\\hana.vrm')
    assert.ok(hit.path.endsWith('Hana.vrm'))
    const miss = await locateIn(root, 'C:\\gone\\Nobody.vrm')
    assert.equal(miss.path, null)
    assert.equal(miss.searched, 2)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
