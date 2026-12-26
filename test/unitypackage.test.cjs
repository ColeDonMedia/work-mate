// Tests for src/unitypackage.cjs: pulling models and textures out of a hand-built .unitypackage (gzip + tar).
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const zlib = require('node:zlib')
const { extractUnityPackage, extractUnityNotes, WANTED } = require('../src/unitypackage.cjs')
const { UnpackError, LIMITS } = require('../src/unpack-core.cjs')
const { MESH, PREFAB, meshText, prefabText } = require('./fixtures/unity-mesh.cjs')

// One tar entry: a 512-byte header, the data, then padding to a whole block.
function tarEntry(name, content = '', { type = '0', linkname = '' } = {}) {
  const data = Buffer.isBuffer(content) ? content : Buffer.from(content)
  const header = Buffer.alloc(512)
  header.write(name, 0, 100)
  header.write('0000644\0', 100)
  header.write('0000000\0', 108)
  header.write('0000000\0', 116)
  header.write(data.length.toString(8).padStart(11, '0') + '\0', 124)
  header.write('00000000000\0', 136)
  header.write('        ', 148)
  header.write(type, 156)
  header.write(linkname, 157, 100)
  header.write('ustar\0' + '00', 257)
  let sum = 0
  for (const byte of header) sum += byte
  header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148)
  return Buffer.concat([header, data, Buffer.alloc((512 - (data.length % 512)) % 512)])
}

const tarOf = entries => Buffer.concat([...entries, Buffer.alloc(1024)])

function sandbox(tar, { raw = false } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mate-unity-')))
  const archivePath = path.join(root, 'pack.unitypackage')
  fs.writeFileSync(archivePath, raw ? tar : zlib.gzipSync(tar))
  const dest = path.join(root, 'out')
  fs.mkdirSync(dest)
  const tree = () => {
    const found = []
    const walk = dir => {
      for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, item.name)
        if (item.isDirectory()) walk(full)
        else found.push(path.relative(dest, full).replace(/\\/g, '/') + ':' + fs.statSync(full).size)
      }
    }
    walk(dest)
    return found.sort()
  }
  const run = (extra = {}) => extractUnityPackage({ archivePath, destDir: dest, limits: LIMITS, maxPath: 180, budgetBytes: Infinity, onProgress: () => {}, ...extra })
  return { root, archivePath, dest, tree, run, done: () => fs.rmSync(root, { recursive: true, force: true }) }
}

const asset = (guid, project, bytes) => [
  tarEntry(`${guid}/asset`, bytes),
  tarEntry(`${guid}/asset.meta`, 'fileFormatVersion: 2'),
  tarEntry(`${guid}/pathname`, project + '\n00'),
]
const codeOf = promise => promise.then(() => null, error => (error instanceof UnpackError ? error.code : 'other: ' + error))

test('extracts a vrm and a png even when pathname comes after the asset', async () => {
  const box = sandbox(tarOf([...asset('aaa', 'Assets/Avatars/Mia/mia.vrm', 'VRMDATA'), ...asset('bbb', 'Assets/Avatars/Mia/tex.png', 'PNG')]))
  try {
    const result = await box.run()
    assert.deepEqual(box.tree(), ['Avatars/Mia/mia.vrm:7', 'Avatars/Mia/tex.png:3'])
    assert.equal(fs.readFileSync(path.join(box.dest, 'Avatars/Mia/mia.vrm'), 'utf8'), 'VRMDATA')
    assert.deepEqual(result, { files: 2, bytes: 10, skipped: 0 })
  } finally {
    box.done()
  }
})

test('pathname entry before the asset works too, and a preview is ignored', async () => {
  const box = sandbox(tarOf([tarEntry('g1/pathname', 'Assets/a.glb'), tarEntry('g1/preview.png', 'PREVIEW'), tarEntry('g1/asset', 'GLB')]))
  try {
    await box.run()
    assert.deepEqual(box.tree(), ['a.glb:3'])
  } finally {
    box.done()
  }
})

test('skips .cs and .prefab assets', async () => {
  const box = sandbox(tarOf([...asset('c1', 'Assets/Scripts/Run.cs', 'code'), ...asset('p1', 'Assets/Prefabs/Mia.prefab', 'yaml'), ...asset('v1', 'Assets/m.vrm', 'V')]))
  try {
    const result = await box.run()
    assert.deepEqual(box.tree(), ['m.vrm:1'])
    assert.equal(result.files, 1)
  } finally {
    box.done()
  }
})

test('strips the leading Assets/ segment and keeps other roots as they are', async () => {
  const box = sandbox(tarOf([...asset('a', 'Assets/Deep/x.png', '1'), ...asset('b', 'Packages/Pkg/y.png', '22')]))
  try {
    await box.run()
    assert.deepEqual(box.tree(), ['Deep/x.png:1', 'Packages/Pkg/y.png:2'])
  } finally {
    box.done()
  }
})

test('a pathname with .. or an absolute path is skipped and nothing is written outside', async () => {
  const box = sandbox(tarOf([
    ...asset('u1', 'Assets/../../evil.png', 'X'),
    ...asset('u2', '/etc/evil.png', 'X'),
    ...asset('u3', 'C:/evil.png', 'X'),
    ...asset('ok', 'Assets/ok.png', 'O'),
  ]))
  try {
    const result = await box.run()
    assert.deepEqual(box.tree(), ['ok.png:1'])
    assert.deepEqual(fs.readdirSync(box.root).sort(), ['out', 'pack.unitypackage'])
    assert.equal(result.files, 1)
    assert.equal(result.skipped, 3)
  } finally {
    box.done()
  }
})

test('symlink entries are ignored and counted as skipped', async () => {
  const box = sandbox(tarOf([
    tarEntry('s1/asset', '', { type: '2', linkname: '/etc/passwd' }),
    tarEntry('s1/pathname', 'Assets/link.png'),
    tarEntry('s2/asset', '', { type: '1', linkname: 'other' }),
    tarEntry('s2/pathname', 'Assets/hard.png'),
    ...asset('ok', 'Assets/ok.png', 'O'),
  ]))
  try {
    const result = await box.run()
    assert.deepEqual(box.tree(), ['ok.png:1'])
    assert.equal(result.skipped, 2)
  } finally {
    box.done()
  }
})

test('a truncated file is corrupt', async () => {
  const gz = zlib.gzipSync(tarOf(asset('a', 'Assets/a.vrm', Buffer.alloc(5000, 7))))
  const box = sandbox(gz.subarray(0, Math.floor(gz.length / 2)), { raw: true })
  try {
    assert.equal(await codeOf(box.run()), 'corrupt')
  } finally {
    box.done()
  }
})

test('a tar cut off inside an entry, a bad header and a non-gzip file are corrupt', async () => {
  const whole = tarOf(asset('a', 'Assets/a.vrm', Buffer.alloc(5000, 7)))
  const cases = [
    [whole.subarray(0, 700), {}],
    [Buffer.concat([Buffer.alloc(512, 0x41), whole]), {}],
    [Buffer.from('this is not gzip at all'), { raw: true }],
  ]
  for (const [tar, options] of cases) {
    const box = sandbox(tar, options)
    try {
      assert.equal(await codeOf(box.run()), 'corrupt')
    } finally {
      box.done()
    }
  }
})

test('limits.maxEntries and maxFileBytes are enforced through the planner', async () => {
  const tar = tarOf([...asset('a', 'Assets/a.png', 'AAAA'), ...asset('b', 'Assets/b.png', 'B')])
  const box = sandbox(tar)
  try {
    assert.equal(await codeOf(box.run({ limits: { ...LIMITS, maxEntries: 1 } })), 'too_many')
    assert.equal(await codeOf(box.run({ limits: { ...LIMITS, maxFileBytes: 2 } })), 'too_big')
  } finally {
    box.done()
  }
})

test('a GNU long name entry is honoured for the next entry', async () => {
  const long = 'g'.repeat(120)
  const box = sandbox(tarOf([
    tarEntry('././@LongLink', long + '/asset\0', { type: 'L' }),
    tarEntry('truncated-name', 'DATA'),
    tarEntry('././@LongLink', long + '/pathname\0', { type: 'L' }),
    tarEntry('truncated-pathname', 'Assets/long.png'),
  ]))
  try {
    await box.run()
    assert.deepEqual(box.tree(), ['long.png:4'])
  } finally {
    box.done()
  }
})

test('WANTED matches model and texture names only', () => {
  for (const name of ['a.vrm', 'a.GLB', 'a.model3.json', 'a.moc3', 'a.JPEG', 'a.vrma']) assert.ok(WANTED.test(name), name)
  for (const name of ['a.cs', 'a.prefab', 'a.meta', 'a.anim', 'a.json']) assert.ok(!WANTED.test(name), name)
})

// The whole route the app takes: the unpacker (worker included) -> the folder it makes -> the model scan.
test('a dropped .unitypackage is unpacked by the real unpacker and its models are found', async () => {
  const { createUnpacker } = require('../src/unpack.cjs')
  const { scanForModels } = require('../src/model-scan.cjs')
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mate-unity-e2e-')))
  try {
    const file = path.join(base, 'Avatar Pack.unitypackage')
    const tar = tarOf([
      ...asset('aa', 'Assets/Avatar/Girl.vrm', Buffer.from('glTF-pretend')),
      ...asset('bb', 'Assets/Avatar/Hat.fbx', Buffer.from('fbx-pretend')),
      ...asset('cc', 'Assets/Scripts/Move.cs', 'class A {}'),
    ])
    fs.writeFileSync(file, zlib.gzipSync(tar))
    const wasmPath = path.join(path.dirname(require.resolve('node-unrar-js')), 'js', 'unrar.wasm')
    const result = await createUnpacker({ root: path.join(base, 'unpacked'), wasmPath }).unpack(file)
    assert.equal(result.error, undefined)
    assert.equal(result.files, 2, 'the .cs script is left out')
    const found = await scanForModels(result.dir)
    const names = (found.models ?? found).map(m => m.file ?? m.path).map(p => String(p).replace(/^.*[\\/]/, '')).sort()
    assert.deepEqual(names, ['Girl.vrm', 'Hat.fbx'])
  } finally {
    fs.rmSync(base, { recursive: true, force: true })
  }
})

test('a package unpacked before notes were kept gets them when it is added again', async () => {
  const { createUnpacker } = require('../src/unpack.cjs')
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mate-unity-again-')))
  try {
    const file = path.join(base, 'mia.unitypackage')
    fs.writeFileSync(file, zlib.gzipSync(tarOf([
      tarEntry('m1/pathname', 'Assets/Mia/mia.fbx'),
      tarEntry('m1/asset.meta', 'ModelImporter:\n  animationType: 3\n'),
      tarEntry('m1/asset', 'FBX'),
    ])))
    const wasmPath = path.join(path.dirname(require.resolve('node-unrar-js')), 'js', 'unrar.wasm')
    const unpacker = createUnpacker({ root: path.join(base, 'unpacked'), wasmPath })
    const first = await unpacker.unpack(file)
    const notes = path.join(first.dir, '.workmate-unity.json')
    fs.rmSync(notes)
    const again = await unpacker.unpack(file)
    assert.equal(again.reused, true)
    assert.equal(JSON.parse(fs.readFileSync(notes, 'utf8')).models['Mia/mia.fbx'].humanoid, true)
  } finally {
    fs.rmSync(base, { recursive: true, force: true })
  }
})

test('a package unpacked by an older version is built again in a new folder, and the old copy stays', async () => {
  const { createUnpacker, MARKER } = require('../src/unpack.cjs')
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mate-unity-old-')))
  try {
    const file = path.join(base, 'mia.unitypackage')
    fs.writeFileSync(file, zlib.gzipSync(tarOf([tarEntry('m1/pathname', 'Assets/Mia/mia.fbx'), tarEntry('m1/asset', 'FBX')])))
    const info = fs.statSync(file)
    // The folder name older versions gave this file.
    const oldId = require('node:crypto').createHash('sha256').update('mia.unitypackage|' + info.size + '|' + Math.floor(info.mtimeMs)).digest('hex').slice(0, 16)
    const root = path.join(base, 'unpacked')
    fs.mkdirSync(path.join(root, oldId, 'mia'), { recursive: true })
    fs.writeFileSync(path.join(root, oldId, MARKER), JSON.stringify({ version: 1, dir: 'mia', files: 1, bytes: 3 }))
    const wasmPath = path.join(path.dirname(require.resolve('node-unrar-js')), 'js', 'unrar.wasm')
    const result = await createUnpacker({ root, wasmPath }).unpack(file)
    assert.equal(result.reused, false)
    assert.notEqual(path.basename(path.dirname(result.dir)), oldId)
    assert.equal(fs.existsSync(path.join(root, oldId, MARKER)), true)
  } finally {
    fs.rmSync(base, { recursive: true, force: true })
  }
})

test('a character FBX unpacked by an older version is reused, not unpacked a second time', async () => {
  const { createUnpacker, MARKER } = require('../src/unpack.cjs')
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mate-unity-kept-')))
  try {
    const file = path.join(base, 'mia.unitypackage')
    fs.writeFileSync(file, zlib.gzipSync(tarOf([
      tarEntry('m1/pathname', 'Assets/Mia/mia.fbx'),
      tarEntry('m1/asset.meta', 'ModelImporter:\n  animationType: 3\n'),
      tarEntry('m1/asset', 'FBX'),
    ])))
    const info = fs.statSync(file)
    const oldId = require('node:crypto').createHash('sha256').update('mia.unitypackage|' + info.size + '|' + Math.floor(info.mtimeMs)).digest('hex').slice(0, 16)
    const root = path.join(base, 'unpacked')
    fs.mkdirSync(path.join(root, oldId, 'mia'), { recursive: true })
    fs.writeFileSync(path.join(root, oldId, MARKER), JSON.stringify({ version: 1, dir: 'mia', files: 1, bytes: 3 }))
    const wasmPath = path.join(path.dirname(require.resolve('node-unrar-js')), 'js', 'unrar.wasm')
    const result = await createUnpacker({ root, wasmPath }).unpack(file)
    assert.equal(result.reused, true)
    assert.equal(result.dir, path.join(root, oldId, 'mia'))
    assert.deepEqual(fs.readdirSync(root), [oldId])
  } finally {
    fs.rmSync(base, { recursive: true, force: true })
  }
})

test('Unity notes about bones and materials are saved beside the models, also for a copy unpacked before', async () => {
  const box = sandbox(tarOf([
    tarEntry('m1/pathname', 'Assets/Mia/mia.fbx'),
    tarEntry('m1/asset.meta', 'ModelImporter:\n  animationType: 3\n'),
    tarEntry('m1/asset', 'FBX'),
    tarEntry('m2/asset', 'Material:\n  m_Name: Body\n'),
    tarEntry('m2/pathname', 'Assets/Mia/Body.mat'),
  ]))
  try {
    await box.run()
    const file = path.join(box.dest, '.workmate-unity.json')
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
    assert.equal(saved.models['Mia/mia.fbx'].humanoid, true)
    assert.ok(saved.materials.body)
    fs.rmSync(file)
    await extractUnityNotes({ archivePath: box.archivePath, destDir: box.dest, limits: LIMITS, maxPath: 180 })
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), saved)
  } finally {
    box.done()
  }
})

test('a package that unpacks to more than the stream cap, or lists too many assets, is refused', async () => {
  const box = sandbox(tarOf([...asset('a1', 'Assets/a.png', Buffer.alloc(4096)), ...asset('b2', 'Assets/b.png', 'x')]))
  try {
    assert.equal(await codeOf(box.run({ limits: { ...LIMITS, maxTarBytes: 2048 } })), 'too_big')
    assert.equal(await codeOf(box.run({ limits: { ...LIMITS, maxAssets: 1 } })), 'too_many')
    assert.deepEqual(box.tree(), [])
  } finally {
    box.done()
  }
})

test('the .glb built from Unity meshes counts against the space budget', async () => {
  const tar = tarOf([...asset(PREFAB, 'Assets/Invented.prefab', prefabText()), ...asset(MESH, 'Assets/Mesh/Invented.asset', meshText())])
  const roomy = sandbox(tar)
  const tight = sandbox(tar)
  try {
    await roomy.run()
    assert.ok(roomy.tree().some(file => file.includes('.glb:')), 'the package builds a .glb when there is room')
    assert.equal(await codeOf(tight.run({ budgetBytes: 100 })), 'budget')
    assert.ok(!tight.tree().some(file => file.includes('.glb:')))
  } finally {
    roomy.done()
    tight.done()
  }
})
