const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, writeFile, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { createShapeweldMotions } = require('../src/shapeweld-motions.cjs')

const base = 'mate://app'

async function withFolder(files, run) {
  const root = await mkdtemp(join(tmpdir(), 'shapeweld-test-'))
  try {
    const directory = join(root, 'shapeweld')
    if (files) {
      await mkdir(directory)
      for (const [name, bytes] of Object.entries(files)) await writeFile(join(directory, name), bytes)
    }
    return await run(directory)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

test('a build without the motions folder lists no clips and loads none', async () => {
  await withFolder(null, async directory => {
    const motions = createShapeweldMotions(directory, base)
    assert.deepEqual(await motions.getChoices(), [])
    assert.equal(await motions.load('Happy'), null)
  })
})

test('an empty motions folder lists no clips', async () => {
  await withFolder({}, async directory => {
    assert.deepEqual(await createShapeweldMotions(directory, base).getChoices(), [])
  })
})

test('only the clips that are on disk are listed, in catalogue order', async () => {
  await withFolder({ 'Happy.vrma': 'a', 'Male_Idle.vrma': 'b', 'notes.txt': 'c', 'Unknown.vrma': 'd' }, async directory => {
    const choices = await createShapeweldMotions(directory, base).getChoices()
    assert.deepEqual(choices, [
      { id: 'Male_Idle', name: 'Idle', url: 'mate://app/shapeweld-motion/Male_Idle' },
      { id: 'Happy', name: 'Happy', url: 'mate://app/shapeweld-motion/Happy' },
    ])
  })
})

test('a file name in another case still counts', async () => {
  await withFolder({ 'HAPPY.VRMA': 'a' }, async directory => {
    const choices = await createShapeweldMotions(directory, base).getChoices()
    assert.deepEqual(choices.map(choice => choice.id), ['Happy'])
    assert.equal((await createShapeweldMotions(directory, base).load('Happy')).toString(), 'a', 'a listed clip always loads')
  })
})

test('load returns the bytes of a listed clip and null for anything else', async () => {
  await withFolder({ 'Happy.vrma': 'clip-bytes' }, async directory => {
    const motions = createShapeweldMotions(directory, base)
    assert.equal((await motions.load('Happy')).toString(), 'clip-bytes')
    assert.equal(await motions.load('Bashful'), null, 'in the catalogue but not on disk')
    assert.equal(await motions.load('../Happy'), null, 'not in the catalogue')
    assert.equal(await motions.load(undefined), null)
  })
})
