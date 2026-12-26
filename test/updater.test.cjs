// Tests for the self-updater: which releases count as newer, and that nothing is kept unless size and checksum match.
const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, readdir, readFile, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { createHash } = require('node:crypto')
const { createUpdater, installedCopy, newerThan } = require('../src/updater.cjs')

const BODY = Buffer.from('a pretend installer')
const SHA = createHash('sha256').update(BODY).digest('hex')
const URL_OK = 'https://github.com/ColeDonMedia/work-mate/releases/download/v0.3.1/WorkMate-single.exe'
const release = (over = {}, asset = {}) => ({
  tag_name: 'v0.3.1',
  assets: [{ name: 'WorkMate-single.exe', browser_download_url: URL_OK, size: BODY.length, digest: 'sha256:' + SHA, ...asset }],
  ...over,
})

async function make({ json = release(), body = BODY, version = '0.3.0', status = 200 } = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'updater-'))
  const calls = []
  const fetch = async url => {
    calls.push(url)
    if (url.startsWith('https://api.github.com/')) return new Response(JSON.stringify(json), { status })
    return new Response(body)
  }
  return { folder, calls, updater: createUpdater({ version, folder, fetch }) }
}

test('versions compare as numbers, and anything else is never newer', () => {
  assert.equal(newerThan('v0.10.0', '0.9.9'), true)
  assert.equal(newerThan('v1.0.0', '0.9.9'), true)
  assert.equal(newerThan('v0.3.0', '0.3.0'), false)
  assert.equal(newerThan('v0.2.9', '0.3.0'), false)
  for (const bad of ['v0.4', 'v0.4.0-beta', 'latest', '', undefined]) assert.equal(newerThan(bad, '0.3.0'), false, String(bad))
})

test('only the copy unpacked by the single exe counts as installed', () => {
  const at = execPath => installedCopy({ platform: 'win32', execPath, localAppData: 'C:\\Users\\a\\AppData\\Local' })
  assert.equal(at('C:\\Users\\a\\AppData\\Local\\WorkMate\\app-0123456789ab\\WorkMate.exe'), true)
  assert.equal(at('C:\\Tools\\WorkMate-win32-x64\\WorkMate.exe'), false)
  assert.equal(at('C:\\Users\\a\\AppData\\Local\\WorkMate\\app-0123456789ab\\deeper\\WorkMate.exe'), false)
  assert.equal(installedCopy({ platform: 'linux', execPath: '/opt/WorkMate', localAppData: '/x' }), false)
})

test('a newer release is downloaded, checked and kept once', async () => {
  const { updater, folder, calls } = await make()
  const { update } = await updater.check()
  assert.equal(update.version, '0.3.1')
  const saved = await updater.download(update)
  assert.equal(saved.ok, true)
  assert.deepEqual(await readFile(saved.file), BODY)
  assert.deepEqual(await readdir(folder), ['WorkMate-single.exe'])
  await updater.download(update)
  assert.equal(calls.length, 2, 'a good copy is not downloaded again')
})

test('a file changed after the download no longer verifies', async () => {
  const { updater } = await make()
  const { update } = await updater.check()
  const { file } = await updater.download(update)
  await writeFile(file, 'something else')
  assert.equal(await updater.verified(update), '')
})

test('same, older, draft and pre-releases offer nothing', async () => {
  for (const given of [{ version: '0.3.1' }, { version: '0.4.0' }, { json: release({ draft: true }) }, { json: release({ prerelease: true }) }]) {
    const { updater } = await make(given)
    assert.deepEqual(await updater.check(), { ok: true, update: null })
  }
})

test('without a checksum, the expected file or this repository there is nothing to install', async () => {
  for (const asset of [{ digest: null }, { digest: 'sha1:abc' }, { name: 'other.exe' }, { browser_download_url: 'https://example.com/WorkMate-single.exe' }, { size: 0 }]) {
    const { updater } = await make({ json: release({}, asset) })
    const { update } = await updater.check()
    assert.equal(update.sha256, undefined, JSON.stringify(asset))
    assert.equal((await updater.download(update)).ok, false)
  }
})

test('a wrong, short or oversized download is thrown away', async () => {
  for (const body of [Buffer.from('A pretend installer'), BODY.subarray(1), Buffer.concat([BODY, BODY])]) {
    const { updater, folder } = await make({ body })
    const { update } = await updater.check()
    assert.equal((await updater.download(update)).ok, false)
    assert.deepEqual(await readdir(folder), [])
  }
})

test('a failed check says so instead of claiming to be up to date', async () => {
  const { updater } = await make({ status: 403 })
  assert.equal((await updater.check()).ok, false)
})

const { createAutoUpdate, moveStartEntry } = require('../src/updater.cjs')

function control({ installed = true, automatic = true, updater, answer = false } = {}) {
  const seen = { notes: [], told: [], asked: [], restarted: [], opened: 0 }
  const auto = createAutoUpdate({
    updater, installed, t: (text, vars) => text.replace('{version}', vars?.version), refresh: () => {},
    automatic: () => automatic, setAutomatic: () => {},
    notify: text => seen.notes.push(text), tell: async text => { seen.told.push(text) },
    ask: async text => { seen.asked.push(text); return answer },
    restartInto: file => seen.restarted.push(file), openPage: () => { seen.opened++ },
  })
  return { auto, seen }
}
const labels = auto => auto.menu().map(item => item.label)

test('an automatic check downloads, says so once and waits to be asked before restarting', async () => {
  const { updater, calls } = await make()
  const { auto, seen } = control({ updater })
  await auto.automatic()
  await auto.automatic()
  assert.equal(seen.notes.length, 1)
  assert.equal(seen.restarted.length, 0)
  assert.equal(calls.filter(url => url === URL_OK).length, 1)
  assert.equal(labels(auto)[0], 'Restart to update to 0.3.1')
  await auto.menu()[0].click()
  assert.equal(seen.restarted.length, 1)
})

test('turned off, nothing is looked up until the person asks', async () => {
  const { updater, calls } = await make()
  const { auto, seen } = control({ updater, automatic: false, answer: true })
  await auto.automatic()
  assert.equal(calls.length, 0)
  await auto.checkNow()
  assert.equal(seen.restarted.length, 1)
})

test('a copy that may not replace itself downloads nothing and offers the page', async () => {
  const { updater, calls } = await make()
  const { auto, seen } = control({ updater, installed: false, answer: true })
  await auto.checkNow()
  assert.equal(calls.length, 1)
  assert.equal(seen.opened, 1)
  assert.deepEqual(labels(auto), ['Check for updates', 'Update automatically'])
})

test('the download is checked again at the moment of restarting', async () => {
  const { updater, folder } = await make()
  const { auto, seen } = control({ updater })
  await auto.automatic()
  await writeFile(join(folder, 'WorkMate-single.exe'), 'swapped')
  await auto.menu()[0].click()
  assert.equal(seen.restarted.length, 0)
  assert.equal(seen.told.length, 1)
})

test('the tray says so while a release is downloading', async () => {
  let arrive
  const updater = {
    check: async () => ({ ok: true, update: { version: '0.3.1', sha256: 'a'.repeat(64) } }),
    download: () => new Promise(resolve => { arrive = resolve }),
  }
  const { auto } = control({ updater })
  const running = auto.automatic()
  await new Promise(setImmediate)
  assert.deepEqual(labels(auto), ['Downloading…', 'Update automatically'])
  assert.equal(auto.menu()[0].enabled, false)
  arrive({ ok: true })
  await running
  assert.deepEqual(labels(auto), ['Restart to update to 0.3.1', 'Check for updates', 'Update automatically'])
})

test('a silent failure stays silent; a manual one is reported', async () => {
  const { updater } = await make({ status: 500 })
  const { auto, seen } = control({ updater })
  await auto.automatic()
  assert.deepEqual([seen.notes, seen.told], [[], []])
  await auto.checkNow()
  assert.equal(seen.told.length, 1)
})

test('only a start entry pointing at an older copy is rewritten', async () => {
  const out = [
    'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run',
    '    electron.app.Work Mate    REG_SZ    "C:\\L\\WorkMate\\app-000000000000\\WorkMate.exe"',
    '    Other    REG_SZ    "C:\\Other\\other.exe" -x',
    '',
  ].join('\r\n')
  const calls = []
  const run = async (file, args) => { calls.push(args); return args[0] === 'query' ? out : '' }
  const moved = await moveStartEntry({ run, execPath: 'C:\\L\\WorkMate\\app-111111111111\\WorkMate.exe', localAppData: 'C:\\L' })
  assert.equal(moved, 1)
  assert.deepEqual(calls[1].slice(2), ['/v', 'electron.app.Work Mate', '/t', 'REG_SZ', '/d', '"C:\\L\\WorkMate\\app-111111111111\\WorkMate.exe"', '/f'])
})
