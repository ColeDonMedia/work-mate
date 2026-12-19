const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync, existsSync, readFileSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { createAnimationLibrary, audioNameFor, MAX_IMPORTED } = require('../src/animation-library.cjs')

const BASE = 'mate://app'
const sandbox = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'mate-lib-')))
  const lib = createAnimationLibrary(join(root, 'folder.txt'), BASE, join(root, 'clips.json'))
  return { root, lib, cleanup: () => rmSync(root, { recursive: true, force: true }) }
}
const touch = (file, text = 'x') => {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, text)
  return file
}
const urlId = url => url.slice(url.lastIndexOf('/') + 1)

test('audioNameFor finds a same-name sound file, in a fixed order, ignoring case', () => {
  assert.equal(audioNameFor('Dance.vmd', ['Dance.vmd', 'DANCE.MP3']), 'DANCE.MP3')
  assert.equal(audioNameFor('Dance.vmd', ['dance.wav', 'dance.ogg', 'dance.mp3']), 'dance.mp3')
  assert.equal(audioNameFor('Dance.vmd', ['dance.ogg', 'dance.wav']), 'dance.ogg')
  assert.equal(audioNameFor('Dance.vmd', ['Dance2.mp3', 'other.mp3', 'Dance.txt']), null)
})

test('the animation folder lists .vrma and .vmd clips, each with its format and music', async () => {
  const { root, lib, cleanup } = sandbox()
  try {
    touch(join(root, 'anims', 'wave.vrma'))
    touch(join(root, 'anims', 'dance.vmd'))
    touch(join(root, 'anims', 'dance.mp3'))
    touch(join(root, 'anims', 'readme.txt'))
    touch(join(root, 'anims', 'deep', 'bow.VRMA'))
    const listing = await lib.install(join(root, 'anims'))
    assert.equal(listing.configured, true)
    assert.deepEqual(listing.motions.map(clip => clip.name.replace(/\\/g, '/')), ['deep/bow', 'dance', 'wave'], 'sorted by file name, folders shown in front')
    const dance = listing.motions.find(clip => clip.name === 'dance')
    assert.equal(dance.format, 'vmd')
    assert.match(dance.url, /^mate:\/\/app\/library-motion\/[0-9a-f]{64}$/)
    assert.match(dance.audio, /^mate:\/\/app\/clip-audio\/[0-9a-f]{64}$/)
    assert.equal(listing.motions.find(clip => clip.name === 'wave').audio, null)
    assert.equal(listing.motions.find(clip => clip.format === 'vrma' && clip.name.endsWith('bow')).format, 'vrma')
    assert.equal(JSON.stringify(listing).includes(root), false, 'no file path reaches the page')
  } finally { cleanup() }
})

test('two clips with the same name are told apart', async () => {
  const { root, lib, cleanup } = sandbox()
  try {
    touch(join(root, 'anims', 'dance.vrma'))
    touch(join(root, 'anims', 'dance.vmd'))
    touch(join(root, 'anims', 'a', 'step.vmd'))
    touch(join(root, 'anims', 'b', 'step.vmd'))
    const names = (await lib.install(join(root, 'anims'))).motions.map(clip => clip.name)
    assert.equal(new Set(names).size, names.length, 'every name is different: ' + names)
    assert.ok(names.includes('dance (.vrma)') && names.includes('dance (.vmd)'), String(names))
  } finally { cleanup() }
})

test('music is only taken from a regular, non-empty file of a sensible size', async () => {
  const { root, lib, cleanup } = sandbox()
  try {
    touch(join(root, 'anims', 'empty.vmd'))
    touch(join(root, 'anims', 'empty.mp3'), '')
    touch(join(root, 'anims', 'real.vmd'))
    touch(join(root, 'anims', 'real.wav'))
    const listing = await lib.install(join(root, 'anims'))
    assert.equal(listing.motions.find(clip => clip.name === 'empty').audio, null)
    assert.ok(listing.motions.find(clip => clip.name === 'real').audio)
  } finally { cleanup() }
})

test('fileFor and audioFor serve only what was listed, by id', async () => {
  const { root, lib, cleanup } = sandbox()
  try {
    const clip = touch(join(root, 'anims', 'dance.vmd'))
    const song = touch(join(root, 'anims', 'dance.mp3'))
    touch(join(root, 'anims', 'secret.txt'))
    const { motions } = await lib.install(join(root, 'anims'))
    const id = urlId(motions[0].url)
    assert.equal(await lib.fileFor(id), clip)
    assert.equal(await lib.audioFor(id), song)
    assert.equal(await lib.fileFor('0'.repeat(64)), null)
    assert.equal(await lib.fileFor('../secret.txt'), null)
    assert.equal(await lib.audioFor('../secret.txt'), null)
    assert.equal(await lib.audioFor('0'.repeat(64)), null)
  } finally { cleanup() }
})

test('a clip that was deleted after the scan is no longer served', async () => {
  const { root, lib, cleanup } = sandbox()
  try {
    const clip = touch(join(root, 'anims', 'dance.vrma'))
    const { motions } = await lib.install(join(root, 'anims'))
    rmSync(clip)
    assert.equal(await lib.fileFor(urlId(motions[0].url)), null)
  } finally { cleanup() }
})

test('imported clips are all kept, in a list that survives a restart', async () => {
  const { root, lib, cleanup } = sandbox()
  try {
    const first = touch(join(root, 'in', 'one.vrma'))
    const second = touch(join(root, 'in', 'two.vmd'))
    const afterFirst = await lib.addClips([first])
    assert.equal(afterFirst.imported.length, 1)
    const afterSecond = await lib.addClips([second])
    assert.deepEqual(afterSecond.imported.map(clip => clip.name).sort(), ['one', 'two'])
    assert.equal(afterSecond.added.length, 1)
    assert.equal(afterSecond.imported.find(clip => clip.name === 'two').format, 'vmd')

    const restarted = createAnimationLibrary(join(root, 'folder.txt'), BASE, join(root, 'clips.json'))
    const again = await restarted.refresh()
    assert.deepEqual(again.imported.map(clip => clip.name).sort(), ['one', 'two'])
    assert.equal(await restarted.fileFor(urlId(again.imported[0].url)) !== null, true)
  } finally { cleanup() }
})

test('windows that ask for the list at the same moment, right after a start, all get every imported clip', async () => {
  const { root, lib, cleanup } = sandbox()
  try {
    await lib.addClips([touch(join(root, 'in', 'one.vrma')), touch(join(root, 'in', 'two.vmd'))])
    const restarted = createAnimationLibrary(join(root, 'folder.txt'), BASE, join(root, 'clips.json'))
    const answers = await Promise.all([restarted.refresh(), restarted.refresh(), restarted.refresh()])
    assert.deepEqual(answers.map(answer => answer.imported.length), [2, 2, 2])
  } finally { cleanup() }
})

test('adding the same clip twice keeps one copy and reports it as added', async () => {
  const { root, lib, cleanup } = sandbox()
  try {
    const file = touch(join(root, 'in', 'one.vrma'))
    await lib.addClips([file])
    const again = await lib.addClips([file])
    assert.equal(again.imported.length, 1)
    assert.equal(again.added.length, 1)
  } finally { cleanup() }
})

test('files that are not clips, or do not exist, are not added', async () => {
  const { root, lib, cleanup } = sandbox()
  try {
    const good = touch(join(root, 'in', 'good.vrma'))
    const text = touch(join(root, 'in', 'notes.txt'))
    mkdirSync(join(root, 'in', 'folder.vrma'))
    const result = await lib.addClips([text, join(root, 'in', 'missing.vrma'), join(root, 'in', 'folder.vrma'), 42, null, good])
    assert.equal(result.imported.length, 1)
    assert.equal(result.added.length, 1)
    assert.equal((await lib.addClips('not a list')).added.length, 0)
    assert.equal((await lib.addClips(undefined)).added.length, 0)
  } finally { cleanup() }
})

test('only the newest clips are kept when too many are added', async () => {
  const { root, lib, cleanup } = sandbox()
  try {
    const paths = []
    for (let i = 0; i < MAX_IMPORTED + 5; i++) paths.push(touch(join(root, 'in', 'clip' + String(i).padStart(3, '0') + '.vrma')))
    const result = await lib.addClips(paths.slice(0, MAX_IMPORTED))
    assert.equal(result.imported.length, MAX_IMPORTED)
    const more = await lib.addClips(paths.slice(MAX_IMPORTED))
    assert.equal(more.imported.length, MAX_IMPORTED)
    assert.equal(more.added.length, 5)
    assert.equal(more.imported.some(clip => clip.name === 'clip000'), false, 'the oldest one was dropped')
    assert.equal(more.imported.some(clip => clip.name === 'clip' + String(MAX_IMPORTED + 4).padStart(3, '0')), true)
  } finally { cleanup() }
})

test('an imported clip whose file has gone is listed as missing and has no address', async () => {
  const { root, lib, cleanup } = sandbox()
  try {
    const file = touch(join(root, 'in', 'one.vrma'))
    await lib.addClips([file])
    rmSync(file)
    const listing = await lib.refresh()
    assert.equal(listing.imported.length, 1)
    assert.equal(listing.imported[0].missing, true)
    assert.equal(listing.imported[0].url, null)
  } finally { cleanup() }
})

test('an imported clip finds its music next to it, and the music is served only by id', async () => {
  const { root, lib, cleanup } = sandbox()
  try {
    const clip = touch(join(root, 'in', 'dance.vmd'))
    const song = touch(join(root, 'in', 'dance.ogg'))
    const { imported } = await lib.addClips([clip])
    assert.match(imported[0].audio, /\/clip-audio\//)
    assert.equal(await lib.audioFor(urlId(imported[0].url)), song)
  } finally { cleanup() }
})

test('forgetting imported clips empties the list and leaves every file alone', async () => {
  const { root, lib, cleanup } = sandbox()
  try {
    const file = touch(join(root, 'in', 'one.vrma'))
    await lib.addClips([file])
    const listing = await lib.forgetClips()
    assert.equal(listing.imported.length, 0)
    assert.equal(existsSync(file), true)
    const restarted = createAnimationLibrary(join(root, 'folder.txt'), BASE, join(root, 'clips.json'))
    assert.equal((await restarted.refresh()).imported.length, 0)
  } finally { cleanup() }
})

test('a damaged or hostile list file starts empty instead of breaking', async () => {
  const { root, cleanup } = sandbox()
  try {
    const clipsPath = join(root, 'clips.json')
    for (const text of ['not json', '{"files":"nope"}', '{"files":[1,null,{"a":1},"notes.txt"]}', '[]', '']) {
      writeFileSync(clipsPath, text)
      const lib = createAnimationLibrary(join(root, 'folder.txt'), BASE, clipsPath)
      assert.equal((await lib.refresh()).imported.length, 0, 'for ' + JSON.stringify(text))
    }
  } finally { cleanup() }
})

test('an id that is in the list file but whose path is not a clip is never served', async () => {
  const { root, cleanup } = sandbox()
  try {
    const secret = touch(join(root, 'secret.txt'))
    writeFileSync(join(root, 'clips.json'), JSON.stringify({ version: 1, files: [secret] }))
    const lib = createAnimationLibrary(join(root, 'folder.txt'), BASE, join(root, 'clips.json'))
    const listing = await lib.refresh()
    assert.equal(listing.imported.length, 0)
    const id = require('node:crypto').createHash('sha256').update(secret).digest('hex')
    assert.equal(await lib.fileFor(id), null)
  } finally { cleanup() }
})

test('without a list path imported clips still work for this run', async () => {
  const { root, cleanup } = sandbox()
  try {
    const lib = createAnimationLibrary(join(root, 'folder.txt'), BASE)
    const file = touch(join(root, 'in', 'one.vrma'))
    assert.equal((await lib.addClips([file])).imported.length, 1)
    assert.equal(existsSync(join(root, 'clips.json')), false)
  } finally { cleanup() }
})

test('the list file records paths only, in a small versioned object', async () => {
  const { root, lib, cleanup } = sandbox()
  try {
    const file = touch(join(root, 'in', 'one.vrma'))
    await lib.addClips([file])
    const saved = JSON.parse(readFileSync(join(root, 'clips.json'), 'utf8'))
    assert.deepEqual(saved, { version: 1, files: [file] })
  } finally { cleanup() }
})
