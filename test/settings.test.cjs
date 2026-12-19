const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, readFile, writeFile, readdir } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { createSettings } = require('../src/settings.cjs')

const fresh = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mate-'))
  return { dir, path: join(dir, 'settings.json') }
}
const settle = () => new Promise(resolve => setTimeout(resolve, 60))

test('a missing file loads as empty with no notice', async () => {
  const { path } = await fresh()
  const settings = createSettings(path)
  assert.deepEqual(await settings.load(), {})
  assert.equal(settings.takeNotice(), null)
})

test('a good file is copied to .bak when it loads', async () => {
  const { path } = await fresh()
  await writeFile(path, JSON.stringify({ lastAvatar: 'a.vrm' }))
  await createSettings(path).load()
  await settle()
  assert.deepEqual(JSON.parse(await readFile(path + '.bak', 'utf8')), { lastAvatar: 'a.vrm' })
})

test('a damaged file is kept aside, never overwritten, and the last good copy is restored', async () => {
  const { dir, path } = await fresh()
  await writeFile(path, JSON.stringify({ lastAvatar: 'good.vrm' }))
  await createSettings(path).load()
  await settle()
  await writeFile(path, '{ this is not json')
  const settings = createSettings(path)
  const values = await settings.load()
  assert.equal(values.lastAvatar, 'good.vrm')
  const kept = (await readdir(dir)).filter(name => name.startsWith('settings.json.damaged-'))
  assert.equal(kept.length, 1)
  assert.equal(await readFile(join(dir, kept[0]), 'utf8'), '{ this is not json')
  const notice = settings.takeNotice()
  assert.match(notice, /last good copy was restored/)
  assert.match(notice, /damaged file was kept in the app data folder/)
  assert.equal(settings.takeNotice(), null, 'the notice is returned once')
})

test('a damaged file with no backup starts fresh and says so', async () => {
  const { dir, path } = await fresh()
  await writeFile(path, '[1,2]')
  const settings = createSettings(path)
  assert.deepEqual(await settings.load(), {})
  assert.match(settings.takeNotice(), /could not be restored/)
  assert.equal((await readdir(dir)).filter(name => name.includes('.damaged-')).length, 1)
})

test('a damaged backup does not break the load', async () => {
  const { path } = await fresh()
  await writeFile(path, 'oops')
  await writeFile(path + '.bak', 'also oops')
  const settings = createSettings(path)
  assert.deepEqual(await settings.load(), {})
  assert.ok(settings.takeNotice())
})

test('update stamps the version and flushSync leaves no temporary file behind', async () => {
  const { dir, path } = await fresh()
  const settings = createSettings(path, { version: 2 })
  await settings.load()
  const queued = settings.update({ pinned: false })
  settings.flushSync()
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { pinned: false, version: 2 })
  await queued // the queued async write must finish (its temporary file is renamed away) before the folder is read; a fixed wait was too short on a busy machine
  await settle()
  assert.deepEqual((await readdir(dir)).sort(), ['settings.json'])
})

test('without a configured version nothing extra is written', async () => {
  const { path } = await fresh()
  const settings = createSettings(path)
  await settings.load()
  await settings.update({ a: 1 })
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { a: 1 })
})

test('a burst of updates ends with the latest values on disk', async () => {
  const { path } = await fresh()
  const settings = createSettings(path)
  await settings.load()
  for (let i = 0; i < 20; i++) settings.update({ n: i })
  await settings.update({ n: 99 })
  assert.equal(JSON.parse(await readFile(path, 'utf8')).n, 99)
})

test('temporary files left by an interrupted write are cleared on load, and nothing else is', async () => {
  const { dir, path } = await fresh()
  await writeFile(path, JSON.stringify({ a: 1 }))
  const stale = 'settings.json.3893125d-758f-47ae-8f51-df6e4f0b3536'
  await writeFile(join(dir, stale), 'half written')
  await writeFile(join(dir, 'settings.json.damaged-2026-01-01T00-00-00-000Z'), 'keep me')
  await writeFile(join(dir, 'settings.json.not-a-uuid'), 'keep me too')
  await writeFile(join(dir, 'other.json.3893125d-758f-47ae-8f51-df6e4f0b3536'), 'not ours')
  const settings = createSettings(path)
  assert.deepEqual(await settings.load(), { a: 1 })
  await settle()
  const left = (await readdir(dir)).sort()
  assert.ok(!left.includes(stale))
  assert.deepEqual(left, ['other.json.3893125d-758f-47ae-8f51-df6e4f0b3536', 'settings.json', 'settings.json.bak',
    'settings.json.damaged-2026-01-01T00-00-00-000Z', 'settings.json.not-a-uuid'])
})

test('the notice is short and gives no file path', async () => {
  const { dir, path } = await fresh()
  await writeFile(path, 'oops')
  const settings = createSettings(path)
  await settings.load()
  const notice = settings.takeNotice()
  assert.ok(!notice.includes(dir) && notice.length < 160, notice)
})
