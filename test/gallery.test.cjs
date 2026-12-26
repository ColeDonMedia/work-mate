const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } = require('node:fs')
const { realpathSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { collectModels, galleryItems, MAX_INPUTS, UNPACK_BUDGET } = require('../src/gallery.cjs')

const sandbox = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'mate-gallery-')))
  const make = (relative, content = 'x') => {
    const path = join(root, ...relative.split('/'))
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, content)
    return path
  }
  return { root, make, done: () => rmSync(root, { recursive: true, force: true }) }
}

test('collectModels searches folders, takes model files as they are and counts archives', async () => {
  const box = sandbox()
  try {
    const a = box.make('pack/a.vrm')
    const b = box.make('pack/deep/b.glb')
    const live = box.make('pack/Haru/haru.model3.json')
    const single = box.make('single.vrm')
    box.make('pack/readme.txt')
    box.make('pack/art.png')
    const zipped = box.make('pack/more.zip')
    const result = await collectModels([join(box.root, 'pack'), single, zipped, join(box.root, 'nothing-here')])
    assert.deepEqual(new Set(result.models), new Set([a, b, live, single]))
    assert.equal(result.folders, 1)
    assert.equal(result.archives, 1)
    assert.equal(result.stopped, null)
    assert.equal(result.loose.length, 0)
  } finally {
    box.done()
  }
})

test('collectModels counts archives found inside a folder, so a folder of zips is explained', async () => {
  const box = sandbox()
  try {
    box.make('vault/one.zip')
    box.make('vault/sub/two.rar')
    box.make('vault/sub/deeper/three.7z')
    const direct = box.make('direct.zip')
    const result = await collectModels([join(box.root, 'vault'), direct])
    assert.deepEqual(result.models, [])
    assert.equal(result.folders, 1)
    assert.equal(result.archives, 4)
  } finally {
    box.done()
  }
})

test('collectModels counts a model once when a folder and the file inside it are both given', async () => {
  const box = sandbox()
  try {
    const file = box.make('pack/a.vrm')
    const result = await collectModels([join(box.root, 'pack'), file, join(box.root, 'pack')])
    assert.deepEqual(result.models, [file])
  } finally {
    box.done()
  }
})

test('collectModels keeps other loose files apart and ignores bad input', async () => {
  const box = sandbox()
  try {
    const note = box.make('note.txt')
    const result = await collectModels([note, '', null, 42, undefined])
    assert.deepEqual(result.models, [])
    assert.deepEqual(result.loose, [note])
    assert.deepEqual(await collectModels(null), {
      models: [], folders: 0, archives: 0, loose: [], stopped: null, tooDeep: 0, unpacked: [], unpackFailures: [], skippedFiles: 0, cancelled: 0,
    })
    assert.deepEqual((await collectModels([])).models, [])
  } finally {
    box.done()
  }
})

test('collectModels looks at no more than MAX_INPUTS things at once', async () => {
  const box = sandbox()
  try {
    const files = []
    for (let index = 0; index < MAX_INPUTS + 5; index++) files.push(box.make('m' + String(index).padStart(3, '0') + '.vrm'))
    const result = await collectModels(files)
    assert.equal(result.models.length, MAX_INPUTS)
  } finally {
    box.done()
  }
})

test('collectModels stops at the model limit across several folders', async () => {
  const box = sandbox()
  try {
    box.make('one/a.vrm')
    box.make('one/b.vrm')
    box.make('two/c.vrm')
    box.make('two/d.vrm')
    const limits = require('../src/model-scan.cjs').LIMITS
    const before = limits.maxModels
    limits.maxModels = 3
    try {
      const result = await collectModels([join(box.root, 'one'), join(box.root, 'two')])
      assert.equal(result.models.length, 3)
      assert.equal(result.stopped, 'models')
    } finally {
      limits.maxModels = before
    }
  } finally {
    box.done()
  }
})

// A stand-in for unpack.cjs: `plan` maps an archive's file name to what unpacking it gives. A `files` list is written
// into a folder under the sandbox and reported as the unpacked copy; an `error` is reported as a failure.
function fakeUnpacker(box, plan) {
  const calls = []
  const unpack = async (file, options) => {
    const name = file.replace(/^.*[\\/]/, '')
    calls.push({ name, ...options })
    const step = plan[name]
    if (!step) throw new Error('not planned: ' + name)
    if (step.throws) throw new Error('boom')
    if (step.error) return { name, error: step.error }
    for (const relative of step.files) box.make('unpacked/' + name + '/' + relative)
    options.onProgress?.({ name, index: options.index, total: options.total, files: step.files.length, bytes: 10 })
    return { name, dir: join(box.root, 'unpacked', name), files: step.files.length, bytes: step.bytes ?? 100, skipped: step.skipped ?? 0, reused: !!step.reused }
  }
  return { unpack, calls }
}

test('collectModels unpacks zip and rar files and searches what came out', async () => {
  const box = sandbox()
  try {
    const first = box.make('pack/one.zip')
    const second = box.make('pack/two.rar')
    const loose = box.make('three.zip')
    const { unpack, calls } = fakeUnpacker(box, {
      'one.zip': { files: ['Marin/marin.vrm', 'Marin/readme.txt'], bytes: 500, skipped: 2 },
      'two.rar': { files: ['Haru/haru.model3.json', 'Haru/tex/a.png'], bytes: 700, skipped: 1 },
      'three.zip': { files: ['x/y.glb'], bytes: 50 },
    })
    const progress = []
    const result = await collectModels([join(box.root, 'pack'), loose], { unpack, onProgress: state => progress.push(state.name) })
    assert.deepEqual(result.models.map(path => path.replace(/^.*[\\/]/, '')).sort(), ['haru.model3.json', 'marin.vrm', 'y.glb'])
    assert.equal(result.archives, 0)
    assert.equal(result.skippedFiles, 3)
    // Sorted by full path, so the archives of one folder stay together: pack/one.zip, pack/two.rar, then three.zip.
    assert.deepEqual(result.unpacked.map(item => [item.name, item.models, item.reused]), [['one.zip', 1, false], ['two.rar', 1, false], ['three.zip', 1, false]])
    assert.deepEqual(calls.map(call => [call.name, call.index, call.total]), [['one.zip', 1, 3], ['two.rar', 2, 3], ['three.zip', 3, 3]], 'in path order, each told its place')
    assert.deepEqual(progress, ['one.zip', 'two.rar', 'three.zip'], 'progress reaches the caller')
    assert.ok(first && second)
  } finally {
    box.done()
  }
})

test('collectModels gives each archive what is left of the disk budget, and a reused one costs nothing', async () => {
  const box = sandbox()
  try {
    box.make('a.zip')
    box.make('b.zip')
    box.make('c.zip')
    const { unpack, calls } = fakeUnpacker(box, {
      'a.zip': { files: ['a.vrm'], bytes: 1000 },
      'b.zip': { files: ['b.vrm'], bytes: 5000, reused: true },
      'c.zip': { files: ['c.vrm'], bytes: 10 },
    })
    await collectModels([join(box.root, 'a.zip'), join(box.root, 'b.zip'), join(box.root, 'c.zip')], { unpack })
    assert.deepEqual(calls.map(call => call.budgetBytes), [UNPACK_BUDGET, UNPACK_BUDGET - 1000, UNPACK_BUDGET - 1000])
  } finally {
    box.done()
  }
})

test('collectModels reports an archive that could not be unpacked and goes on with the rest', async () => {
  const box = sandbox()
  try {
    box.make('bad.zip')
    box.make('boom.rar')
    box.make('good.zip')
    const { unpack } = fakeUnpacker(box, {
      'bad.zip': { error: { code: 'password', detail: '' } },
      'boom.rar': { throws: true },
      'good.zip': { files: ['g.vrm'] },
    })
    const result = await collectModels([join(box.root, 'bad.zip'), join(box.root, 'boom.rar'), join(box.root, 'good.zip')], { unpack })
    assert.deepEqual(result.unpackFailures, [{ name: 'bad.zip', code: 'password', detail: '' }, { name: 'boom.rar', code: 'failed', detail: 'unpack' }])
    assert.equal(result.models.length, 1)
    assert.equal(result.unpacked.length, 1)
  } finally {
    box.done()
  }
})

test('collectModels leaves 7z files and archives inside archives alone', async () => {
  const box = sandbox()
  try {
    box.make('pack/old.7z')
    box.make('pack/real.zip')
    const { unpack, calls } = fakeUnpacker(box, { 'real.zip': { files: ['m.vrm', 'inner/more.zip', 'inner/more.7z'] } })
    const result = await collectModels([join(box.root, 'pack')], { unpack })
    assert.deepEqual(calls.map(call => call.name), ['real.zip'], 'only the zip is opened')
    assert.equal(result.archives, 3, 'the 7z and the two inside the unpacked copy are counted as left out')
    assert.equal(result.models.length, 1)
  } finally {
    box.done()
  }
})

test('collectModels opens a Unity package found inside a zip, and nothing deeper', async () => {
  const box = sandbox()
  try {
    const zip = box.make('avatar.zip')
    const { unpack, calls } = fakeUnpacker(box, {
      'avatar.zip': { files: ['Booth/Avatar.unitypackage', 'Booth/PSD.zip'] },
      'Avatar.unitypackage': { files: ['Body/avatar.fbx', '_Shader/ring.fbx', 'extra/again.unitypackage'] },
    })
    const result = await collectModels([zip], { unpack })
    assert.deepEqual(calls.map(call => call.name), ['avatar.zip', 'Avatar.unitypackage'])
    assert.equal(result.models.length, 1, 'the avatar, not the shader prop')
    assert.equal(result.archives, 2, 'the inner zip and the package inside the package')
    assert.deepEqual(result.unpacked.map(item => item.name), ['avatar.zip', 'Avatar.unitypackage'])
  } finally {
    box.done()
  }
})

test('collectModels counts a model once when it is inside an archive that is also given twice', async () => {
  const box = sandbox()
  try {
    const zip = box.make('a.zip')
    const { unpack, calls } = fakeUnpacker(box, { 'a.zip': { files: ['m.vrm'] } })
    const result = await collectModels([zip, zip, join(box.root, '.', 'a.zip')], { unpack })
    assert.equal(calls.length, 1)
    assert.equal(result.models.length, 1)
  } finally {
    box.done()
  }
})

test('collectModels stops opening archives when the gallery scan is full', async () => {
  const box = sandbox()
  try {
    box.make('a.zip')
    box.make('b.zip')
    const { unpack, calls } = fakeUnpacker(box, { 'a.zip': { files: ['one.vrm', 'two.vrm'] }, 'b.zip': { files: ['three.vrm'] } })
    const limits = require('../src/model-scan.cjs').LIMITS
    const before = limits.maxModels
    limits.maxModels = 2
    try {
      const result = await collectModels([join(box.root, 'a.zip'), join(box.root, 'b.zip')], { unpack })
      assert.deepEqual(calls.map(call => call.name), ['a.zip'])
      assert.equal(result.stopped, 'models')
      assert.equal(result.models.length, 2)
      assert.equal(result.archives, 0, 'the unopened archive is covered by the stopped note, not counted as left out')
    } finally {
      limits.maxModels = before
    }
  } finally {
    box.done()
  }
})

test('collectModels without an unpacker leaves every archive out', async () => {
  const box = sandbox()
  try {
    const zip = box.make('a.zip')
    const result = await collectModels([zip])
    assert.equal(result.archives, 1)
    assert.deepEqual(result.unpacked, [])
    assert.deepEqual(result.unpackFailures, [])
  } finally {
    box.done()
  }
})

const names = path => 'p-' + path.replace(/[^a-z0-9]/gi, '_') + '.png'

test('galleryItems describes each remembered model: name, kind, portrait address and whether the file is there', async () => {
  const box = sandbox()
  try {
    const alive = box.make('Pack/Marin.vrm')
    const live = box.make('Haru/model.model3.json')
    const gone = join(box.root, 'Gone', 'lost.glb')
    const thumbsDir = join(box.root, 'thumbs')
    mkdirSync(thumbsDir)
    const portrait = join(thumbsDir, names(alive))
    writeFileSync(portrait, 'png')
    utimesSync(portrait, new Date(1700000000000), new Date(1700000000000))
    const items = await galleryItems([alive, live, gone, '', null], { thumbsDir, thumbName: names, base: 'mate://app' })
    assert.equal(items.length, 3)
    const [first, second, third] = items
    assert.equal(first.name, 'Marin')
    assert.equal(first.file, 'Marin.vrm')
    assert.equal(first.kind, 'vrm')
    assert.equal(first.folder, join(box.root, 'Pack'))
    assert.equal(first.missing, false)
    assert.equal(first.thumb, 'mate://app/thumb/' + names(alive) + '?1700000000000')
    assert.equal(second.name, 'Haru', 'a Live2D file called model takes its folder name')
    assert.equal(second.kind, 'live2d')
    assert.equal(second.thumb, null, 'no portrait yet')
    assert.equal(third.name, 'lost')
    assert.equal(third.kind, 'gltf')
    assert.equal(third.missing, true)
  } finally {
    box.done()
  }
})

test('galleryItems keeps the order it was given and tolerates a list that is not an array', async () => {
  const box = sandbox()
  try {
    const x = box.make('x.vrm')
    const y = box.make('y.vrm')
    const options = { thumbsDir: join(box.root, 'no-thumbs'), thumbName: names, base: 'mate://app' }
    assert.deepEqual((await galleryItems([y, x], options)).map(item => item.name), ['y', 'x'])
    assert.deepEqual(await galleryItems(undefined, options), [])
  } finally {
    box.done()
  }
})

test('a folder is not a model file: a folder named like one is not listed as present', async () => {
  const box = sandbox()
  try {
    mkdirSync(join(box.root, 'fake.vrm'))
    const [item] = await galleryItems([join(box.root, 'fake.vrm')], { thumbsDir: box.root, thumbName: names, base: 'mate://app' })
    assert.equal(item.missing, true)
  } finally {
    box.done()
  }
})

test('collectModels stops opening archives once one is cancelled, keeps what was already unpacked, and counts the rest', async () => {
  const box = sandbox()
  try {
    for (const name of ['a.zip', 'b.zip', 'c.rar', 'd.zip']) box.make(name)
    const { unpack, calls } = fakeUnpacker(box, {
      'a.zip': { files: ['a.vrm'] },
      'b.zip': { error: { code: 'cancelled', detail: '' } },
    })
    const result = await collectModels(['a.zip', 'b.zip', 'c.rar', 'd.zip'].map(name => join(box.root, name)), { unpack })
    assert.deepEqual(calls.map(call => call.name), ['a.zip', 'b.zip'], 'c and d are never started')
    assert.equal(result.cancelled, 3, 'b, c and d were not unpacked')
    assert.deepEqual(result.unpackFailures, [], 'a cancel is not a failure')
    assert.equal(result.unpacked.length, 1)
    assert.equal(result.models.length, 1)
  } finally {
    box.done()
  }
})

test('collectModels leaves out the shader props a Unity package carries, but not the same folders in a zip', async () => {
  const box = sandbox()
  try {
    const pack = box.make('pack.unitypackage.gz')
    const zip = box.make('props.zip')
    const { unpack } = fakeUnpacker(box, {
      'pack.unitypackage.gz': { files: ['Body/avatar.fbx', '_PoiyomiShaders/Assets/ring.fbx', 'StrictMosaicShader/Model/cube.fbx'], bytes: 10 },
      'props.zip': { files: ['shaders/lamp.fbx'], bytes: 10 },
    })
    const result = await collectModels([pack, zip], { unpack })
    assert.deepEqual(result.models.map(path => path.replace(/^.*[\\/]/, '')).sort(), ['avatar.fbx', 'lamp.fbx'])
  } finally {
    box.done()
  }
})

test('collectModels takes a picture or video that was given itself, not the ones inside a folder', async () => {
  const box = sandbox()
  try {
    const model = box.make('pack/a.vrm')
    box.make('pack/texture.png')
    const picture = box.make('waifu.png'), clip = box.make('loop.webm'), note = box.make('notes.txt')
    const result = await collectModels([join(box.root, 'pack'), picture, clip, note])
    assert.deepEqual(result.models.sort(), [model, picture, clip].sort())
    assert.deepEqual(result.loose, [note])
  } finally { box.done() }
})
