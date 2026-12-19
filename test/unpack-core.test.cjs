const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const zlib = require('node:zlib')
const { unpackArchive, safeRelativePath, createPlanner, decodeZipName, readZipEntries, toUnpackError, UnpackError, LIMITS } = require('../src/unpack-core.cjs')
const { buildZip, buildRar5, unicodePathField } = require('./fixtures/archive-builders.cjs')

const wasmPath = path.join(path.dirname(require.resolve('node-unrar-js')), 'js', 'unrar.wasm')

// A fresh folder with the archive in it; `dest` is where it unpacks to. Anything an archive managed to write outside
// `dest` would show up in `outside()`.
function sandbox(name, content) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mate-unpack-')))
  const archivePath = path.join(root, name)
  fs.writeFileSync(archivePath, content)
  const dest = path.join(root, 'out', 'pack')
  const tree = () => {
    const found = []
    const walk = dir => {
      for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, item.name)
        if (item.isDirectory()) walk(full)
        else found.push(path.relative(dest, full).replace(/\\/g, '/') + ':' + fs.statSync(full).size)
      }
    }
    if (fs.existsSync(dest)) walk(dest)
    return found.sort()
  }
  // Everything beside the destination: the archive and the folder it unpacks into, and nothing else.
  const outside = () => ({ root: fs.readdirSync(root).sort(), out: fs.readdirSync(path.join(root, 'out')).sort() })
  return { root, archivePath, dest, tree, outside, done: () => fs.rmSync(root, { recursive: true, force: true }) }
}

const unpackZip = (box, extra = {}) => unpackArchive({ kind: 'zip', archivePath: box.archivePath, destDir: box.dest, ...extra })
const unpackRar = (box, extra = {}) => unpackArchive({ kind: 'rar', archivePath: box.archivePath, destDir: box.dest, wasmPath, ...extra })
const codeOf = promise => promise.then(() => null, error => (error instanceof UnpackError ? error.code + (error.detail ? '/' + error.detail : '') : 'other: ' + error))

// ---- names ----

test('safeRelativePath keeps ordinary names and tidies the separators', () => {
  assert.deepEqual(safeRelativePath('model.vrm'), { ok: true, path: 'model.vrm' })
  assert.deepEqual(safeRelativePath('a/b/c.png'), { ok: true, path: 'a/b/c.png' })
  assert.deepEqual(safeRelativePath('a\\b\\c.png'), { ok: true, path: 'a/b/c.png' }, 'Windows separators')
  assert.deepEqual(safeRelativePath('./a//b/./c.png'), { ok: true, path: 'a/b/c.png' })
  assert.deepEqual(safeRelativePath('モデル/テクスチャ.png'), { ok: true, path: 'モデル/テクスチャ.png' })
  assert.deepEqual(safeRelativePath('console/commander.txt'), { ok: true, path: 'console/commander.txt' }, 'only the exact device names are reserved')
})

test('safeRelativePath refuses names that could write outside the folder', () => {
  for (const name of ['../evil.txt', 'a/../../evil.txt', 'a/..\\b.txt', '..', '/etc/passwd', '\\\\server\\share\\x', 'C:\\x.txt', 'C:x.txt', 'a/C:/x.txt']) {
    assert.equal(safeRelativePath(name).ok, false, name)
    assert.equal(safeRelativePath(name).reason, 'unsafe', name)
  }
})

test('safeRelativePath refuses names Windows would treat specially', () => {
  for (const name of ['a.txt:stream', 'a<b.txt', 'a>b', 'a"b', 'a|b', 'a?b', 'a*b', 'bad.', 'bad ', 'dir./file', 'CON', 'con.txt', 'NUL.png', 'a/aux/b', 'Com1', 'LPT9.log', 'x\u0000y', 'x\ny', 'x\u007fy']) {
    assert.equal(safeRelativePath(name).ok, false, JSON.stringify(name))
  }
  assert.equal(safeRelativePath('p'.repeat(256)).ok, false, 'one part over 255 characters')
  assert.equal(safeRelativePath('').ok, false)
  assert.equal(safeRelativePath(null).ok, false)
  assert.equal(safeRelativePath('./').reason, 'directory')
})

test('safeRelativePath tells folders, junk and long names apart from unsafe ones', () => {
  assert.equal(safeRelativePath('a/b/').reason, 'directory')
  for (const name of ['__MACOSX/a/._b.png', '__macosx/x', '.DS_Store', 'a/.DS_Store', 'THUMBS.DB', 'x/desktop.ini']) assert.equal(safeRelativePath(name).reason, 'junk', name)
  assert.equal(safeRelativePath('a/b/c.txt', 5).reason, 'long')
  assert.equal(safeRelativePath('abc', 3).ok, true, 'exactly the limit is allowed')
})

// ---- the planner ----

test('the planner keeps the first of two names that differ only by case', () => {
  const planner = createPlanner()
  assert.equal(planner.add('Tex/A.png', 5), 'Tex/A.png')
  assert.equal(planner.add('tex/a.PNG', 9), null)
  assert.equal(planner.add('tex/b.png', 1), 'tex/b.png')
  assert.deepEqual(planner.tally, { entries: 2, skipped: 1, junk: 0, totalBytes: 6 })
})

test('the planner catches a name that is both a file and a folder, in either order', () => {
  const first = createPlanner()
  assert.equal(first.add('x', 1), 'x')
  assert.equal(first.add('X/y.txt', 1), null, 'a folder where a file already is')
  const second = createPlanner()
  assert.equal(second.add('x/y.txt', 1), 'x/y.txt')
  assert.equal(second.add('x', 1), null, 'a file where a folder already is')
  assert.equal(second.tally.skipped, 1)
})

test('the planner counts unsafe names as skipped, junk and folders separately', () => {
  const planner = createPlanner()
  assert.equal(planner.add('../x', 1), null)
  assert.equal(planner.add('.DS_Store', 1), null)
  assert.equal(planner.add('dir/', 0), null)
  assert.equal(planner.add('ok.txt', 1), 'ok.txt')
  assert.deepEqual(planner.tally, { entries: 1, skipped: 1, junk: 1, totalBytes: 1 })
})

test('the planner enforces the archive-wide limits with a code for each', () => {
  const code = fn => { try { fn(); return null } catch (error) { return error.code + (error.detail ? '/' + error.detail : '') } }
  const many = createPlanner({ limits: { ...LIMITS, maxEntries: 2 } })
  many.add('a', 1); many.add('b', 1)
  assert.equal(code(() => many.add('c', 1)), 'too_many')
  assert.equal(code(() => createPlanner({ limits: { ...LIMITS, maxFileBytes: 10 } }).add('a', 11)), 'too_big/file')
  const total = createPlanner({ limits: { ...LIMITS, maxTotalBytes: 10 } })
  total.add('a', 6)
  assert.equal(code(() => total.add('b', 5)), 'too_big/total')
  const budget = createPlanner({ budgetBytes: 10 })
  budget.add('a', 6)
  assert.equal(code(() => budget.add('b', 5)), 'budget')
  for (const size of [-1, 1.5, NaN, Infinity, '3', undefined]) assert.equal(code(() => createPlanner().add('a', size)), 'corrupt/size', String(size))
})

// ---- zip names ----

test('decodeZipName reads UTF-8, then Shift-JIS, then Latin-1', () => {
  assert.equal(decodeZipName(Buffer.from('モデル.txt'), true), 'モデル.txt', 'flagged as UTF-8')
  assert.equal(decodeZipName(Buffer.from('モデル.txt'), false), 'モデル.txt', 'valid UTF-8 without the flag')
  assert.equal(decodeZipName(Buffer.from([0x83, 0x82, 0x83, 0x66, 0x83, 0x8b, 0x2e, 0x74, 0x78, 0x74]), false), 'モデル.txt', 'Shift-JIS')
  assert.equal(decodeZipName(Buffer.from([0xff, 0xfe, 0x41]), false), 'ÿþA', 'neither: Latin-1 accepts any byte')
})

// ---- zip ----

test('a zip unpacks into the folder, with folders made and contents intact', () => {
  const box = sandbox('pack.zip', buildZip([
    { name: 'Marin/', method: 0 },
    { name: 'Marin/marin.vrm', data: Buffer.alloc(3000, 1) },
    { name: 'Marin/tex/skin.png', data: 'png', method: 0 },
    { name: 'readme.txt', data: 'hello' },
  ]))
  return unpackZip(box).then(result => {
    assert.deepEqual(result, { files: 3, bytes: 3008, skipped: 0 })
    assert.deepEqual(box.tree(), ['Marin/marin.vrm:3000', 'Marin/tex/skin.png:3', 'readme.txt:5'])
    assert.equal(fs.readFileSync(path.join(box.dest, 'readme.txt'), 'utf8'), 'hello')
    assert.deepEqual(fs.readFileSync(path.join(box.dest, 'Marin', 'marin.vrm')), Buffer.alloc(3000, 1))
  }).finally(box.done)
})

test('backslash separators, as PowerShell Compress-Archive writes them, become folders', () => {
  const box = sandbox('pack.zip', buildZip([{ name: 'Model\\sub\\a.txt', data: 'a' }, { name: 'Model\\b.txt', data: 'bb' }]))
  return unpackZip(box).then(result => {
    assert.equal(result.files, 2)
    assert.deepEqual(box.tree(), ['Model/b.txt:2', 'Model/sub/a.txt:1'])
  }).finally(box.done)
})

test('a zip full of dangerous names writes nothing outside its folder', () => {
  const names = ['../evil.txt', '..\\evil2.txt', 'a/../../evil3.txt', '/abs.txt', 'C:\\drive.txt', 'con.txt', 'x.txt:stream', 'dots..', 'ok/fine.txt']
  const box = sandbox('pack.zip', buildZip(names.map(name => ({ name, data: 'x' }))))
  return unpackZip(box).then(result => {
    assert.deepEqual(result, { files: 1, bytes: 1, skipped: 8 })
    assert.deepEqual(box.tree(), ['ok/fine.txt:1'])
    assert.deepEqual(box.outside(), { root: ['out', 'pack.zip'], out: ['pack'] }, 'nothing but the archive and the unpack folder exist')
  }).finally(box.done)
})

test('names that differ only by case, and a file/folder clash, keep the first and skip the rest', () => {
  const box = sandbox('pack.zip', buildZip([
    { name: 'Tex/A.png', data: 'first' },
    { name: 'tex/a.png', data: 'second' },
    { name: 'x', data: 'file' },
    { name: 'x/y.txt', data: 'under' },
    { name: 'folder/z.txt', data: 'z' },
    { name: 'folder', data: 'flat' },
  ]))
  return unpackZip(box).then(result => {
    assert.deepEqual(result, { files: 3, bytes: 5 + 4 + 1, skipped: 3 })
    assert.equal(fs.readFileSync(path.join(box.dest, 'Tex', 'A.png'), 'utf8'), 'first')
    assert.deepEqual(box.tree(), ['Tex/A.png:5', 'folder/z.txt:1', 'x:4'])
  }).finally(box.done)
})

test('Mac junk is ignored quietly, not counted as skipped', () => {
  const box = sandbox('pack.zip', buildZip([
    { name: '__MACOSX/._a.txt', data: 'junk' }, { name: '.DS_Store', data: 'junk' }, { name: 'sub/Thumbs.db', data: 'junk' }, { name: 'a.txt', data: 'a' },
  ]))
  return unpackZip(box).then(result => {
    assert.deepEqual(result, { files: 1, bytes: 1, skipped: 0 })
    assert.deepEqual(box.tree(), ['a.txt:1'])
  }).finally(box.done)
})

test('a link in a zip is never created and is counted as skipped', () => {
  const link = { name: 'shortcut', data: '../../secret', method: 0, madeBy: (3 << 8) | 20, attributes: (0o120777 << 16) >>> 0 }
  const box = sandbox('pack.zip', buildZip([link, { name: 'real.txt', data: 'r' }]))
  return unpackZip(box).then(result => {
    assert.deepEqual(result, { files: 1, bytes: 1, skipped: 1 })
    assert.deepEqual(box.tree(), ['real.txt:1'])
  }).finally(box.done)
})

test('a zip written with data descriptors (sizes after the data) unpacks', () => {
  const box = sandbox('pack.zip', buildZip([{ name: 'a.txt', data: 'streamed '.repeat(100), descriptor: true }, { name: 'b.txt', data: 'plain' }]))
  return unpackZip(box).then(result => {
    assert.equal(result.files, 2)
    assert.equal(fs.readFileSync(path.join(box.dest, 'a.txt'), 'utf8'), 'streamed '.repeat(100))
  }).finally(box.done)
})

test('zip64 sizes and offsets, and a zip64 end record, are read', () => {
  const box = sandbox('pack.zip', buildZip([{ name: 'big/a.bin', data: Buffer.alloc(500, 9), zip64: true }, { name: 'b.txt', data: 'bee', zip64: true }], { zip64End: true }))
  return unpackZip(box).then(result => {
    assert.deepEqual(result, { files: 2, bytes: 503, skipped: 0 })
    assert.deepEqual(box.tree(), ['b.txt:3', 'big/a.bin:500'])
  }).finally(box.done)
})

test('a name in Shift-JIS (no UTF-8 flag) is decoded, and a UTF-8 path field wins over a wrong code page', () => {
  const sjis = Buffer.from([0x83, 0x82, 0x83, 0x66, 0x83, 0x8b, 0x2f, 0x61, 0x2e, 0x74, 0x78, 0x74]) // モデル/a.txt
  const garbled = Buffer.from([0xff, 0xfe, 0x2e, 0x74, 0x78, 0x74])
  const box = sandbox('pack.zip', buildZip([
    { name: sjis, data: 'one' },
    { name: garbled, data: 'two', extra: unicodePathField(garbled, '名前.txt') },
    { name: Buffer.from([0xff, 0xfd, 0x2e, 0x62]), data: 'three', extra: unicodePathField(Buffer.from([0xff, 0xfd, 0x2e, 0x62]), 'ignored.txt', 12345) },
  ]))
  return unpackZip(box).then(result => {
    assert.equal(result.files, 3)
    assert.deepEqual(box.tree(), ['ÿý.b:5', 'モデル/a.txt:3', '名前.txt:3'], 'a path field whose checksum does not match is ignored, so that name stays Latin-1')
  }).finally(box.done)
})

test('an empty zip unpacks to nothing', () => {
  const box = sandbox('pack.zip', buildZip([]))
  return unpackZip(box).then(result => assert.deepEqual(result, { files: 0, bytes: 0, skipped: 0 })).finally(box.done)
})

test('progress reports the files and bytes written', () => {
  const box = sandbox('pack.zip', buildZip([{ name: 'a', data: 'aa' }, { name: 'b', data: 'bbb' }]))
  const seen = []
  return unpackZip(box, { onProgress: state => seen.push(state) }).then(() => {
    assert.deepEqual(seen[seen.length - 1], { files: 2, bytes: 5, total: 2 })
    assert.ok(seen.every(state => state.total === 2))
  }).finally(box.done)
})

test('a zip never overwrites a file that is already in the folder', () => {
  const box = sandbox('pack.zip', buildZip([{ name: 'a.txt', data: 'from the zip' }, { name: 'b.txt', data: 'bee' }]))
  fs.mkdirSync(box.dest, { recursive: true })
  fs.writeFileSync(path.join(box.dest, 'a.txt'), 'already here')
  return unpackZip(box).then(result => {
    assert.deepEqual(result, { files: 1, bytes: 3, skipped: 1 })
    assert.equal(fs.readFileSync(path.join(box.dest, 'a.txt'), 'utf8'), 'already here')
  }).finally(box.done)
})

test('a path too long for the disk is skipped, not written', () => {
  const box = sandbox('pack.zip', buildZip([{ name: 'x'.repeat(30) + '/' + 'y'.repeat(30) + '.txt', data: 'long' }, { name: 'short.txt', data: 's' }]))
  return unpackZip(box, { limits: { maxPathLength: 40 } }).then(result => {
    assert.deepEqual(result, { files: 1, bytes: 1, skipped: 1 })
    assert.deepEqual(box.tree(), ['short.txt:1'])
  }).finally(box.done)
})

// ---- zip: archives that cannot be trusted ----

test('a zip that says it needs a password fails as a whole', async () => {
  for (const entry of [{ flags: 0x1 }, { flags: 0x40 }, { method: 99 }]) {
    const box = sandbox('pack.zip', buildZip([{ name: 'a.txt', data: 'a' }, { name: 'b.txt', data: 'secret', ...entry }]))
    try {
      assert.equal(await codeOf(unpackZip(box)), 'password', JSON.stringify(entry))
    } finally {
      box.done()
    }
  }
})

test('a zip with a compression method nobody here reads is reported as unsupported', async () => {
  const box = sandbox('pack.zip', buildZip([{ name: 'a.txt', data: 'a', method: 12, body: Buffer.from('xx') }]))
  try {
    assert.equal(await codeOf(unpackZip(box)), 'unsupported/method 12')
  } finally {
    box.done()
  }
})

test('a zip whose sizes or checksum do not match what is inside is corrupt', async () => {
  const cases = {
    'a size smaller than the data': { usize: 2 },
    'a size larger than the data': { usize: 50 },
    'a checksum that does not match': { crc: 123456 },
    'a stored entry whose two sizes differ': { method: 0, csize: 5, usize: 4 },
    'compressed data that stops short': { body: zlib.deflateRawSync(Buffer.from('abcdef'.repeat(100))).subarray(0, 8), csize: 8, usize: 600 },
  }
  for (const [label, change] of Object.entries(cases)) {
    const box = sandbox('pack.zip', buildZip([{ name: 'a.txt', data: 'abcdef'.repeat(100), ...change }]))
    try {
      assert.match(await codeOf(unpackZip(box)), /^corrupt/, label)
    } finally {
      box.done()
    }
  }
})

test('a zip cannot make a file bigger than the size it declared', async () => {
  const data = Buffer.alloc(1024 * 1024, 0)
  const box = sandbox('pack.zip', buildZip([{ name: 'bomb.bin', data, usize: 1000, crc: zlib.crc32(data) }]))
  try {
    assert.equal(await codeOf(unpackZip(box)), 'corrupt/size')
    assert.ok(fs.statSync(path.join(box.dest, 'bomb.bin')).size <= 1000 + 64 * 1024, 'writing stopped soon after the declared size')
  } finally {
    box.done()
  }
})

test('damaged or cut-off zips are corrupt, and a zip split over disks is a volume', async () => {
  const good = buildZip([{ name: 'a.txt', data: 'abc' }, { name: 'b.txt', data: 'def' }])
  const damaged = {
    garbage: Buffer.from('this is not a zip file at all, only text'.repeat(3)),
    'cut off': good.subarray(0, good.length - 30),
    'too small': Buffer.from('PK\x05\x06'),
    'directory pointing past the end': (() => { const copy = Buffer.from(good); copy.writeUInt32LE(0x7fffffff, copy.length - 6); return copy })(),
  }
  for (const [label, content] of Object.entries(damaged)) {
    const box = sandbox('pack.zip', content)
    try {
      assert.match(await codeOf(unpackZip(box)), /^corrupt/, label)
    } finally {
      box.done()
    }
  }
  const split = sandbox('pack.zip', buildZip([{ name: 'a.txt', data: 'abc' }], { disk: 1 }))
  try {
    assert.equal(await codeOf(unpackZip(split)), 'volume')
  } finally {
    split.done()
  }
})

test('the limits fail a zip as a whole, before anything is written', async () => {
  const content = buildZip([{ name: 'a.bin', data: Buffer.alloc(100) }, { name: 'b.bin', data: Buffer.alloc(100) }, { name: 'c.bin', data: Buffer.alloc(100) }])
  const cases = [
    [{ limits: { maxEntries: 2 } }, 'too_many'],
    [{ limits: { maxFileBytes: 99 } }, 'too_big/file'],
    [{ limits: { maxTotalBytes: 250 } }, 'too_big/total'],
    [{ budgetBytes: 250 }, 'budget'],
    [{ limits: { spareBytes: Number.MAX_SAFE_INTEGER } }, 'disk_full'],
  ]
  for (const [options, expected] of cases) {
    const box = sandbox('pack.zip', content)
    try {
      assert.equal(await codeOf(unpackZip(box, options)), expected)
      assert.deepEqual(box.tree(), [], 'no file was written')
    } finally {
      box.done()
    }
  }
})

test('unpackArchive refuses an unknown kind and a destination too deep to be safe', async () => {
  const box = sandbox('pack.zip', buildZip([{ name: 'a.txt', data: 'a' }]))
  try {
    assert.equal(await codeOf(unpackArchive({ kind: '7z', archivePath: box.archivePath, destDir: box.dest })), 'unsupported/7z')
    assert.equal(await codeOf(unpackArchive({ kind: 'zip', archivePath: box.archivePath, destDir: path.join(box.root, 'd'.repeat(230)) })), 'failed/path')
    assert.equal(await codeOf(unpackArchive({ kind: 'zip', archivePath: path.join(box.root, 'missing.zip'), destDir: box.dest })), 'failed/ENOENT')
  } finally {
    box.done()
  }
})

test('readZipEntries lists names, sizes and methods without writing anything', () => {
  const box = sandbox('pack.zip', buildZip([{ name: 'a/', method: 0 }, { name: 'a/b.txt', data: 'bee' }]))
  const fd = fs.openSync(box.archivePath, 'r')
  try {
    const entries = readZipEntries(fd, fs.fstatSync(fd).size)
    assert.deepEqual(entries.map(entry => [entry.name, entry.folder, entry.method, entry.usize, entry.link]), [['a/', true, 0, 0, false], ['a/b.txt', false, 8, 3, false]])
  } finally {
    fs.closeSync(fd)
    box.done()
  }
})

// ---- errors ----

test('toUnpackError maps what libraries throw onto the codes the messages understand', () => {
  // [what was thrown, the code the person-facing message is chosen by]. The detail carries the library's own reason for the log.
  const cases = [
    [new UnpackError('password'), 'password'],
    [Object.assign(new Error('x'), { code: 'ENOSPC' }), 'disk_full'],
    [Object.assign(new Error('x'), { code: 'EDQUOT' }), 'disk_full'],
    [new RangeError('out of range'), 'corrupt'],
    [Object.assign(new Error('invalid block type'), { code: 2 }), 'corrupt'], // fflate numbers its errors
    [Object.assign(new Error('x'), { reason: 'ERAR_MISSING_PASSWORD' }), 'password'],
    [Object.assign(new Error('x'), { reason: 'ERAR_BAD_PASSWORD' }), 'password'],
    [Object.assign(new Error('x'), { reason: 'ERAR_BAD_DATA' }), 'corrupt'],
    [Object.assign(new Error('x'), { reason: 'ERAR_BAD_ARCHIVE' }), 'corrupt'],
    [Object.assign(new Error('x'), { reason: 'ERAR_NO_MEMORY' }), 'too_big'],
    [Object.assign(new Error('x'), { reason: 'ERAR_UNKNOWN_FORMAT' }), 'unsupported'],
    [Object.assign(new Error('x'), { reason: 'ERAR_SOMETHING_NEW' }), 'failed'],
    [Object.assign(new Error('x'), { code: 'EPERM' }), 'failed'],
    [new Error('who knows'), 'failed'],
  ]
  for (const [thrown, expected] of cases) {
    const mapped = toUnpackError(thrown)
    assert.ok(mapped instanceof UnpackError)
    assert.equal(mapped.code, expected, String(thrown.reason ?? thrown.code ?? thrown.message))
  }
  assert.equal(toUnpackError(Object.assign(new Error('x'), { reason: 'ERAR_NO_MEMORY' })).detail, 'memory')
  assert.equal(toUnpackError(Object.assign(new Error('x'), { reason: 'ERAR_SOMETHING_NEW' })).detail, 'ERAR_SOMETHING_NEW')
  assert.equal(toUnpackError(Object.assign(new Error('x'), { code: 'EPERM' })).detail, 'EPERM')
  const already = new UnpackError('volume')
  assert.equal(toUnpackError(already), already, 'an UnpackError passes through untouched')
})

// ---- rar, through the real library ----

test('a rar unpacks into the folder', async () => {
  const box = sandbox('pack.rar', buildRar5([
    { name: 'Haru', directory: true },
    { name: 'Haru/haru.model3.json', data: '{"a":1}' },
    { name: 'Haru/tex/a.png', data: Buffer.alloc(2000, 3) },
  ]))
  try {
    assert.deepEqual(await unpackRar(box), { files: 2, bytes: 2007, skipped: 0 })
    assert.deepEqual(box.tree(), ['Haru/haru.model3.json:7', 'Haru/tex/a.png:2000'])
    assert.equal(fs.readFileSync(path.join(box.dest, 'Haru', 'haru.model3.json'), 'utf8'), '{"a":1}')
  } finally {
    box.done()
  }
})

test('a rar full of dangerous names writes nothing outside its folder', async () => {
  const box = sandbox('pack.rar', buildRar5([
    { name: '../evil.txt', data: 'x' }, { name: '..\\evil2.txt', data: 'x' }, { name: '/abs.txt', data: 'x' }, { name: 'C:\\drive.txt', data: 'x' },
    { name: 'nul.txt', data: 'x' }, { name: 'ok/fine.txt', data: 'fine' }, { name: '__MACOSX/._x', data: 'junk' },
  ]))
  try {
    // The library itself turns a backslash inside a RAR5 name into "_", so "..\evil2.txt" arrives as ".._evil2.txt", a harmless
    // file name that stays inside the folder, while "C:\drive.txt" arrives as "C:_drive.txt" and still has a colon.
    assert.deepEqual(await unpackRar(box), { files: 2, bytes: 5, skipped: 4 })
    assert.deepEqual(box.tree(), ['.._evil2.txt:1', 'ok/fine.txt:4'])
    assert.deepEqual(box.outside(), { root: ['out', 'pack.rar'], out: ['pack'] })
  } finally {
    box.done()
  }
})

test('a name that merely starts with two dots is an ordinary name, in a zip and in a rar', async () => {
  assert.deepEqual(safeRelativePath('..hidden.txt'), { ok: true, path: '..hidden.txt' })
  assert.deepEqual(safeRelativePath('a/..b/c.txt'), { ok: true, path: 'a/..b/c.txt' })
  const zip = sandbox('pack.zip', buildZip([{ name: '..hidden.txt', data: 'zz' }, { name: 'a/..b/c.txt', data: 'y' }]))
  const rar = sandbox('pack.rar', buildRar5([{ name: '..hidden.txt', data: 'zz' }, { name: 'a/..b/c.txt', data: 'y' }]))
  try {
    assert.deepEqual(await unpackZip(zip), { files: 2, bytes: 3, skipped: 0 })
    assert.deepEqual(zip.tree(), ['..hidden.txt:2', 'a/..b/c.txt:1'])
    assert.deepEqual(await unpackRar(rar), { files: 2, bytes: 3, skipped: 0 })
    assert.deepEqual(rar.tree(), ['..hidden.txt:2', 'a/..b/c.txt:1'])
  } finally {
    zip.done()
    rar.done()
  }
})

test('a rar entry the library tidies before naming ("./x") still lands in its planned place', async () => {
  const box = sandbox('pack.rar', buildRar5([{ name: './dot.txt', data: 'abc' }, { name: 'a//b.txt', data: 'de' }, { name: 'a/./c.txt', data: 'f' }]))
  try {
    assert.deepEqual(await unpackRar(box), { files: 3, bytes: 6, skipped: 0 })
    assert.deepEqual(box.tree(), ['a/b.txt:2', 'a/c.txt:1', 'dot.txt:3'])
    assert.deepEqual(box.outside(), { root: ['out', 'pack.rar'], out: ['pack'] })
  } finally {
    box.done()
  }
})

test('an empty file inside a rar is created, not mistaken for a size mismatch', async () => {
  const box = sandbox('pack.rar', buildRar5([{ name: 'empty.txt', data: '' }, { name: 'full.txt', data: 'abc' }]))
  try {
    assert.deepEqual(await unpackRar(box), { files: 2, bytes: 3, skipped: 0 })
    assert.deepEqual(box.tree(), ['empty.txt:0', 'full.txt:3'])
  } finally {
    box.done()
  }
})

test('a rar that lists a name twice, or a file and a folder of one name, writes the first only', async () => {
  const box = sandbox('pack.rar', buildRar5([
    { name: 'Same.txt', data: 'first' }, { name: 'same.TXT', data: 'second!' }, { name: 'Same.txt', data: 'third!!' },
    { name: 'x', data: 'file' }, { name: 'x/y.txt', data: 'under' },
  ]))
  try {
    assert.deepEqual(await unpackRar(box), { files: 2, bytes: 5 + 4, skipped: 3 })
    assert.equal(fs.readFileSync(path.join(box.dest, 'Same.txt'), 'utf8'), 'first')
    assert.deepEqual(box.tree(), ['Same.txt:5', 'x:4'])
  } finally {
    box.done()
  }
})

test('a rar whose sizes or checksum lie is corrupt, and a split rar is a volume', async () => {
  const cases = {
    'a declared size the data does not fill': [buildRar5([{ name: 'big.txt', data: 'abc', unpSize: 10 }]), 'corrupt/size'],
    'a checksum that does not match': [buildRar5([{ name: 'c.txt', data: 'abc', crc: 1234 }]), 'corrupt/ERAR_BAD_DATA'],
    'part of a split archive': [buildRar5([{ name: 'v.txt', data: 'abc' }], { volume: true }), 'volume'],
  }
  for (const [label, [content, expected]] of Object.entries(cases)) {
    const box = sandbox('pack.rar', content)
    try {
      assert.equal(await codeOf(unpackRar(box)), expected, label)
    } finally {
      box.done()
    }
  }
})

test('a rar that is only a signature followed by noise unpacks to nothing, which the caller reports as empty', async () => {
  // The library reads no entries from it and raises no error, so there is nothing to write and nothing to fail.
  const box = sandbox('pack.rar', Buffer.from('Rar!\x1a\x07\x01\x00garbage that goes nowhere'))
  try {
    const result = await unpackRar(box)
    assert.equal(result.files, 0)
    assert.deepEqual(box.tree(), [])
  } finally {
    box.done()
  }
})

test('the limits fail a rar as a whole, before anything is written', async () => {
  const content = buildRar5([{ name: 'a.bin', data: Buffer.alloc(100) }, { name: 'b.bin', data: Buffer.alloc(100) }, { name: 'c.bin', data: Buffer.alloc(100) }])
  const cases = [
    [{ limits: { maxEntries: 2 } }, 'too_many'],
    [{ limits: { maxFileBytes: 99 } }, 'too_big/file'],
    [{ budgetBytes: 250 }, 'budget'],
  ]
  for (const [options, expected] of cases) {
    const box = sandbox('pack.rar', content)
    try {
      assert.equal(await codeOf(unpackRar(box, options)), expected)
      assert.deepEqual(box.tree(), [], 'no file was written')
    } finally {
      box.done()
    }
  }
})

test('rar progress reports each file as it lands', async () => {
  const box = sandbox('pack.rar', buildRar5([{ name: 'a', data: 'aa' }, { name: 'b', data: 'bbb' }]))
  const seen = []
  try {
    await unpackRar(box, { onProgress: state => seen.push(state) })
    assert.deepEqual(seen, [{ files: 1, bytes: 2, total: 2 }, { files: 2, bytes: 5, total: 2 }])
  } finally {
    box.done()
  }
})
