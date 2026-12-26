const test = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createUnpacker, sniff, stemOf, MARKER } = require('../src/unpack.cjs')
const { buildZip, buildRar5 } = require('./fixtures/archive-builders.cjs')

const wasmPath = path.join(path.dirname(require.resolve('node-unrar-js')), 'js', 'unrar.wasm')
const fixture = name => path.join(__dirname, 'fixtures', name)

// A temp folder holding archives to add (`inbox`) and the app's unpack folder (`root`), which does not exist yet.
function workspace() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mate-unpacker-')))
  const inbox = path.join(base, 'inbox')
  const root = path.join(base, 'unpacked')
  fs.mkdirSync(inbox)
  const put = (name, content) => {
    const file = path.join(inbox, name)
    fs.writeFileSync(file, content)
    return file
  }
  const rootItems = () => (fs.existsSync(root) ? fs.readdirSync(root).sort() : [])
  return { base, inbox, root, put, rootItems, done: () => fs.rmSync(base, { recursive: true, force: true }) }
}

// The folder id the unpacker derives for an archive, so a test can plant leftovers where the app would look for them.
const idOf = file => {
  const info = fs.statSync(file)
  return crypto.createHash('sha256').update(path.basename(file).toLowerCase() + '|' + info.size + '|' + Math.floor(info.mtimeMs)).digest('hex').slice(0, 16)
}

const modelZip = () => buildZip([
  { name: 'Haru/haru.model3.json', data: '{"a":1}' },
  { name: 'Haru/tex/a.png', data: Buffer.alloc(3000, 7) },
  { name: 'Haru/readme.txt', data: 'hello' },
])

// ---- sniff and stemOf ----

test('sniff recognises zip, rar and 7z by their first bytes, whatever the file is called', async () => {
  const ws = workspace()
  try {
    assert.equal(await sniff(ws.put('a.dat', modelZip())), 'zip')
    assert.equal(await sniff(ws.put('b.dat', buildRar5([{ name: 'x', data: 'y' }]))), 'rar')
    assert.equal(await sniff(ws.put('c.dat', Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4]))), '7z')
    assert.equal(await sniff(ws.put('p.unitypackage', Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0]))), 'unitypackage')
    assert.equal(await sniff(ws.put('q.unitypackage.gz', Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0]))), 'unitypackage') // browsers add .gz
    assert.equal(stemOf('q.unitypackage.gz'), 'q')
    assert.equal(await sniff(ws.put('q.gz', Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0]))), null, 'a bare gzip is not a package')
    assert.equal(await sniff(ws.put('d.zip', 'just some text')), null, 'a name ending in .zip proves nothing')
    assert.equal(await sniff(ws.put('e.zip', '')), null)
    assert.equal(await sniff(ws.put('f.zip', 'PK')), null, 'two bytes are not enough')
    assert.equal(await sniff(path.join(ws.inbox, 'missing.zip')), null)
    assert.equal(await sniff(ws.inbox), null, 'a folder is not an archive')
  } finally {
    ws.done()
  }
})

test('stemOf drops the ending and makes the rest safe as a Windows folder name', () => {
  assert.equal(stemOf('Haru.zip'), 'Haru')
  assert.equal(stemOf('Haru.ZIP'), 'Haru')
  assert.equal(stemOf('pack.v2.rar'), 'pack.v2')
  assert.equal(stemOf('my model: final?.zip'), 'my model_ final_')
  assert.equal(stemOf('a/b\\c.zip'), 'a_b_c')
  assert.equal(stemOf('trailing dots...zip'), 'trailing dots')
  assert.equal(stemOf('x'.repeat(100) + '.zip'), 'x'.repeat(40))
  assert.equal(stemOf('名前.zip'), '名前')
  for (const hopeless of ['.zip', ' .zip', 'nul.zip', 'CON.rar', '...zip', 'aux.7z']) assert.equal(stemOf(hopeless), 'archive', hopeless)
})

// ---- unpacking ----

test('a zip is unpacked into <root>/<id>/<name>, with a marker, and nothing half-built is left', async () => {
  const ws = workspace()
  try {
    const file = ws.put('Haru Pack.zip', modelZip())
    const unpacker = createUnpacker({ root: ws.root, wasmPath })
    const result = await unpacker.unpack(file)
    const id = idOf(file)
    assert.deepEqual(result, { name: 'Haru Pack.zip', dir: path.join(ws.root, id, 'Haru Pack'), files: 3, bytes: 7 + 3000 + 5, skipped: 0, reused: false })
    assert.deepEqual(ws.rootItems(), [id], 'only the finished folder: no .partial')
    assert.equal(fs.readFileSync(path.join(result.dir, 'Haru', 'haru.model3.json'), 'utf8'), '{"a":1}')
    assert.equal(fs.statSync(path.join(result.dir, 'Haru', 'tex', 'a.png')).size, 3000)
    const marker = JSON.parse(fs.readFileSync(path.join(ws.root, id, MARKER), 'utf8'))
    assert.deepEqual({ ...marker, at: undefined }, { version: 1, archive: 'Haru Pack.zip', dir: 'Haru Pack', files: 3, bytes: 3012, skipped: 0, at: undefined })
    assert.ok(!Number.isNaN(Date.parse(marker.at)))
  } finally {
    ws.done()
  }
})

test('a rar is unpacked through the worker, using the wasm file it was given', async () => {
  const ws = workspace()
  try {
    const file = ws.put('Mao.rar', buildRar5([{ name: 'Mao', directory: true }, { name: 'Mao/mao.model3.json', data: '{}' }, { name: 'Mao/a.moc3', data: Buffer.alloc(500, 1) }]))
    const result = await createUnpacker({ root: ws.root, wasmPath }).unpack(file)
    assert.equal(result.error, undefined)
    assert.deepEqual({ files: result.files, bytes: result.bytes, reused: result.reused }, { files: 2, bytes: 502, reused: false })
    assert.equal(fs.statSync(path.join(result.dir, 'Mao', 'a.moc3')).size, 500)
  } finally {
    ws.done()
  }
})

test('the same archive added again is reused without starting a worker', async () => {
  const ws = workspace()
  try {
    const file = ws.put('Haru.zip', modelZip())
    const first = await createUnpacker({ root: ws.root, wasmPath }).unpack(file)
    // A worker path that cannot run: if a worker were started the result would be an error.
    const again = await createUnpacker({ root: ws.root, wasmPath, workerPath: path.join(ws.base, 'no-such-worker.cjs') }).unpack(file)
    assert.deepEqual(again, { ...first, reused: true })
  } finally {
    ws.done()
  }
})

test('a changed archive is unpacked afresh, and the earlier copy is left where it was', async () => {
  const ws = workspace()
  try {
    const file = ws.put('Haru.zip', modelZip())
    const unpacker = createUnpacker({ root: ws.root, wasmPath })
    const first = await unpacker.unpack(file)
    fs.writeFileSync(file, buildZip([{ name: 'Haru/new.txt', data: 'changed' }]))
    const second = await unpacker.unpack(file)
    assert.equal(second.reused, false)
    assert.notEqual(second.dir, first.dir)
    assert.deepEqual(ws.rootItems().length, 2)
    assert.ok(fs.existsSync(path.join(first.dir, 'Haru', 'haru.model3.json')), 'nothing is deleted behind the person\'s back')
    // Only the date changing is enough to count as a different archive.
    fs.utimesSync(file, new Date(Date.now() - 86400000), new Date(Date.now() - 86400000))
    assert.equal((await unpacker.unpack(file)).reused, false)
  } finally {
    ws.done()
  }
})

test('a copy whose folder was deleted by hand is unpacked again, not reported as reused', async () => {
  const ws = workspace()
  try {
    const file = ws.put('Haru.zip', modelZip())
    const unpacker = createUnpacker({ root: ws.root, wasmPath })
    const first = await unpacker.unpack(file)
    fs.rmSync(first.dir, { recursive: true, force: true })
    const second = await unpacker.unpack(file)
    assert.equal(second.reused, false)
    assert.equal(second.dir, first.dir)
    assert.equal(fs.statSync(path.join(second.dir, 'Haru', 'tex', 'a.png')).size, 3000)
  } finally {
    ws.done()
  }
})

test('the app\'s own half-built folders are cleaned up; nothing else in the root is ever removed', async () => {
  const ws = workspace()
  try {
    const file = ws.put('Haru.zip', modelZip())
    const id = idOf(file)
    fs.mkdirSync(path.join(ws.root, id + '.partial', 'Haru Pack'), { recursive: true })
    fs.writeFileSync(path.join(ws.root, id + '.partial', 'stale.txt'), 'left by a crash')
    fs.mkdirSync(path.join(ws.root, id, 'Haru'), { recursive: true }) // finished-looking but with no marker: not whole
    fs.writeFileSync(path.join(ws.root, id, 'Haru', 'half.txt'), 'x')
    // Things that are not the app's: a folder with a name of any other shape, a file, an upper-case lookalike.
    fs.mkdirSync(path.join(ws.root, 'my notes'))
    fs.writeFileSync(path.join(ws.root, 'my notes', 'keep.txt'), 'mine')
    fs.writeFileSync(path.join(ws.root, 'readme.txt'), 'mine too')
    fs.mkdirSync(path.join(ws.root, '0123456789ABCDEF'))
    fs.mkdirSync(path.join(ws.root, '0123456789abcdef0'))

    const result = await createUnpacker({ root: ws.root, wasmPath }).unpack(file)
    assert.equal(result.files, 3)
    assert.ok(!fs.existsSync(path.join(ws.root, id + '.partial')))
    assert.ok(!fs.existsSync(path.join(ws.root, id, 'Haru', 'half.txt')), 'the marker-less folder was rebuilt, not trusted')
    assert.deepEqual(ws.rootItems(), ['0123456789ABCDEF', '0123456789abcdef0', id, 'my notes', 'readme.txt'].sort())
    assert.equal(fs.readFileSync(path.join(ws.root, 'my notes', 'keep.txt'), 'utf8'), 'mine')
  } finally {
    ws.done()
  }
})

test('unpacks are limited by the caps passed in, and each failure leaves nothing half-built', async () => {
  const ws = workspace()
  try {
    const file = ws.put('Big.zip', buildZip([{ name: 'a', data: 'aaa' }, { name: 'b', data: 'bbb' }]))
    const tooMany = await createUnpacker({ root: ws.root, wasmPath, limits: { maxEntries: 1 } }).unpack(file)
    assert.deepEqual(tooMany, { name: 'Big.zip', error: { code: 'too_many', detail: '' } })
    const tooBig = await createUnpacker({ root: ws.root, wasmPath, limits: { maxFileBytes: 2 } }).unpack(file)
    assert.deepEqual(tooBig, { name: 'Big.zip', error: { code: 'too_big', detail: 'file' } })
    const budget = await createUnpacker({ root: ws.root, wasmPath }).unpack(file, { budgetBytes: 5 })
    assert.deepEqual(budget, { name: 'Big.zip', error: { code: 'budget', detail: '' } })
    assert.deepEqual(ws.rootItems(), [])
  } finally {
    ws.done()
  }
})

// ---- what can go wrong with the file itself ----

test('archives that cannot be used come back as an error with a code, never as an exception, and leave the root clean', async () => {
  const ws = workspace()
  try {
    const unpacker = createUnpacker({ root: ws.root, wasmPath })
    // [what it is, the file, the error code, and the detail where the detail is part of what is promised]
    const cases = [
      ['plain text called .zip', ws.put('text.zip', 'this is not an archive'), 'corrupt', 'format'],
      ['an empty file', ws.put('nothing.zip', ''), 'corrupt', 'format'],
      ['a 7z', ws.put('seven.7z', Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c, 0, 4, 0, 0, 0, 0])), 'unsupported', '7z'],
      ['a zip with nothing in it', ws.put('hollow.zip', buildZip([])), 'empty'],
      ['a zip of only junk', ws.put('junk.zip', buildZip([{ name: '__MACOSX/._a', data: 'x' }, { name: '.DS_Store', data: 'x' }])), 'empty'],
      ['a zip of only folders', ws.put('folders.zip', buildZip([{ name: 'a/', data: '' }])), 'empty'],
      ['a zip that needs a password', ws.put('locked.zip', buildZip([{ name: 'a.txt', data: 'a', flags: 0x1 }])), 'password'],
      ['a cut-off zip', ws.put('cut.zip', modelZip().subarray(0, 60)), 'corrupt'],
      ['a rar split over volumes', ws.put('part.rar', buildRar5([{ name: 'v.txt', data: 'abc' }], { volume: true })), 'volume'],
      ['a rar whose data is damaged', ws.put('bad.rar', buildRar5([{ name: 'c.txt', data: 'abc', crc: 1234 }])), 'corrupt', 'ERAR_BAD_DATA'],
      ['a rar with only a signature', ws.put('sig.rar', Buffer.from('Rar!\x1a\x07\x01\x00noise noise noise')), 'empty'],
      ['a file that is not there', path.join(ws.inbox, 'gone.zip'), 'failed', 'missing'],
      ['a folder', ws.inbox, 'failed', 'missing'],
    ]
    for (const [label, file, code, detail] of cases) {
      const result = await unpacker.unpack(file)
      assert.equal(result.name, path.basename(file), label)
      assert.ok(result.error, label + ': ' + JSON.stringify(result))
      assert.equal(result.error.code, code, label + ': ' + JSON.stringify(result.error))
      if (detail !== undefined) assert.equal(result.error.detail, detail, label)
      assert.equal(result.dir, undefined, label)
    }
    assert.deepEqual(ws.rootItems(), [], 'every failed unpack removed its own half-built folder')
  } finally {
    ws.done()
  }
})

test('a zip that names files outside the folder is unpacked without them, and says how many it skipped', async () => {
  const ws = workspace()
  try {
    const file = ws.put('Sneaky.zip', buildZip([{ name: '../outside.txt', data: 'x' }, { name: 'C:/drive.txt', data: 'x' }, { name: 'ok/fine.txt', data: 'fine' }]))
    const result = await createUnpacker({ root: ws.root, wasmPath }).unpack(file)
    assert.deepEqual({ files: result.files, bytes: result.bytes, skipped: result.skipped }, { files: 1, bytes: 4, skipped: 2 })
    assert.deepEqual(ws.rootItems(), [idOf(file)], 'nothing landed beside the unpack folder')
    assert.ok(!fs.existsSync(path.join(ws.base, 'outside.txt')))
    // The skipped count survives being reused.
    const again = await createUnpacker({ root: ws.root, wasmPath }).unpack(file)
    assert.deepEqual({ reused: again.reused, skipped: again.skipped, files: again.files }, { reused: true, skipped: 2, files: 1 })
  } finally {
    ws.done()
  }
})

// ---- the worker thread ----

test('a worker that cannot start, crashes or goes silent is reported as a failure, not a hang', async () => {
  const ws = workspace()
  try {
    const file = ws.put('Haru.zip', modelZip())
    const missing = await createUnpacker({ root: ws.root, wasmPath, workerPath: path.join(ws.base, 'no-such-worker.cjs') }).unpack(file)
    assert.deepEqual(missing, { name: 'Haru.zip', error: { code: 'failed', detail: 'worker' } })
    const crashed = await createUnpacker({ root: ws.root, wasmPath, workerPath: fixture('crashing-worker.cjs') }).unpack(file)
    assert.deepEqual(crashed, { name: 'Haru.zip', error: { code: 'failed', detail: 'worker' } })
    const silent = await createUnpacker({ root: ws.root, wasmPath, workerPath: fixture('silent-worker.cjs') }).unpack(file)
    assert.deepEqual(silent, { name: 'Haru.zip', error: { code: 'failed', detail: 'exit 0' } })
    assert.deepEqual(ws.rootItems(), [])
  } finally {
    ws.done()
  }
})

test('stop() ends an unpack that is in progress and its half-built folder is cleaned up', async () => {
  const ws = workspace()
  try {
    const file = ws.put('Haru.zip', modelZip())
    let started
    const hasStarted = new Promise(resolve => { started = resolve })
    const unpacker = createUnpacker({ root: ws.root, wasmPath, workerPath: fixture('hanging-worker.cjs') })
    const pending = unpacker.unpack(file, { onProgress: progress => { if (progress.files === 0) started() } })
    await hasStarted
    unpacker.stop()
    const result = await pending
    assert.equal(result.error.code, 'failed')
    assert.deepEqual(ws.rootItems(), [])
    unpacker.stop() // nothing is running now: harmless
  } finally {
    ws.done()
  }
})

// ---- progress and ordering ----

test('progress says which archive it is, and reaches the caller who asked, not the default listener', async () => {
  const ws = workspace()
  try {
    const file = ws.put('Haru.zip', modelZip())
    const defaults = []
    const mine = []
    const unpacker = createUnpacker({ root: ws.root, wasmPath, onProgress: state => defaults.push(state) })
    await unpacker.unpack(file, { index: 2, total: 5, onProgress: state => mine.push(state) })
    assert.ok(mine.length >= 2, 'one report when it starts and at least one from the worker')
    assert.deepEqual(mine[0], { name: 'Haru.zip', index: 2, total: 5, files: 0, bytes: 0 })
    // `total` is the number of archives in this add and stays 5; the 3 files inside this one archive arrive as `entries`.
    for (const state of mine) assert.deepEqual([state.name, state.index, state.total], ['Haru.zip', 2, 5])
    assert.ok(mine.slice(1).every(state => state.entries === 3 && !('type' in state)), JSON.stringify(mine))
    // The worker sends at most four reports a second, so a small archive may report no further than its first file.
    const counts = mine.map(state => state.files)
    assert.deepEqual(counts, [...counts].sort((a, b) => a - b), 'the count only goes up')
    assert.ok(counts.at(-1) <= 3)
    assert.deepEqual(defaults, [], 'a caller\'s own listener replaces the default for that unpack')
    // With no listener of its own, the default is used.
    fs.writeFileSync(file, buildZip([{ name: 'z.txt', data: 'z' }]))
    await unpacker.unpack(file)
    assert.ok(defaults.length >= 1)
    assert.equal(defaults[0].name, 'Haru.zip')
  } finally {
    ws.done()
  }
})

test('a progress listener that throws cannot break the unpack', async () => {
  const ws = workspace()
  try {
    const result = await createUnpacker({ root: ws.root, wasmPath }).unpack(ws.put('Haru.zip', modelZip()), { onProgress: () => { throw new Error('listener bug') } })
    assert.equal(result.files, 3)
  } finally {
    ws.done()
  }
})

test('several archives asked for at once are unpacked one after another, in the order asked', async () => {
  const ws = workspace()
  try {
    const events = []
    const unpacker = createUnpacker({ root: ws.root, wasmPath })
    const files = ['a', 'b', 'c'].map(letter => ws.put(letter + '.zip', buildZip([{ name: letter + '.txt', data: letter.repeat(10) }])))
    const results = await Promise.all(files.map((file, i) => unpacker.unpack(file, { index: i + 1, total: 3, onProgress: state => events.push(state.index) })))
    assert.deepEqual(results.map(result => result.name), ['a.zip', 'b.zip', 'c.zip'])
    assert.deepEqual(events, [...events].sort(), 'the second archive never reports before the first has finished')
    assert.deepEqual(new Set(events), new Set([1, 2, 3]))
  } finally {
    ws.done()
  }
})

test('one failing archive does not stop the ones queued behind it', async () => {
  const ws = workspace()
  try {
    const unpacker = createUnpacker({ root: ws.root, wasmPath })
    const [bad, good] = await Promise.all([unpacker.unpack(ws.put('bad.zip', 'nope')), unpacker.unpack(ws.put('good.zip', modelZip()))])
    assert.equal(bad.error.code, 'corrupt')
    assert.equal(good.files, 3)
  } finally {
    ws.done()
  }
})

// ---- cancel ----

test('cancel() ends the unpack that is running and every one waiting, removes the half-built folder, and a later unpack still works', async () => {
  const ws = workspace()
  try {
    let started
    const hasStarted = new Promise(resolve => { started = resolve })
    const hanging = createUnpacker({ root: ws.root, wasmPath, workerPath: fixture('hanging-worker.cjs') })
    const first = hanging.unpack(ws.put('a.zip', modelZip()), { onProgress: progress => { if (progress.files === 0) started() } })
    const second = hanging.unpack(ws.put('b.zip', modelZip()))
    await hasStarted
    hanging.cancel()
    const [one, two] = await Promise.all([first, second])
    assert.equal(one.error.code, 'cancelled')
    assert.equal(two.error.code, 'cancelled', 'an archive still waiting is not started')
    assert.equal(two.name, 'b.zip')
    assert.deepEqual(ws.rootItems(), [])
    hanging.cancel() // nothing is running now: harmless

    // Cancelling does not leave the unpacker unusable: the next archive asked for runs normally.
    const real = createUnpacker({ root: ws.root, wasmPath })
    real.cancel()
    const after = await real.unpack(ws.put('c.zip', modelZip()))
    assert.equal(after.files, 3)
    assert.equal(after.error, undefined)
  } finally {
    ws.done()
  }
})

test('a cancelled archive leaves an earlier finished copy alone and is not reported as reused', async () => {
  const ws = workspace()
  try {
    const file = ws.put('Haru.zip', modelZip())
    const unpacker = createUnpacker({ root: ws.root, wasmPath })
    const kept = await unpacker.unpack(file)
    const before = ws.rootItems()
    const other = ws.put('Other.zip', modelZip())
    const pending = unpacker.unpack(other)
    unpacker.cancel()
    assert.equal((await pending).error.code, 'cancelled')
    assert.deepEqual(ws.rootItems(), before, 'only the finished copy is there; the cancelled one left nothing')
    assert.equal(fs.existsSync(kept.dir), true)
  } finally {
    ws.done()
  }
})
