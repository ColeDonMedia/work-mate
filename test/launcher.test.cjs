// Runs the single exe's launch.cmd in a throwaway LOCALAPPDATA, printing what it would start instead of starting it.
const test = require('node:test')
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

const skip = process.platform !== 'win32' && 'batch files only run on Windows'

async function run(existing, build = 3001) {
  const { launcherScript } = await import('../scripts/launcher.mjs')
  // A space and brackets in the path, like some Windows user names.
  const local = join(mkdtempSync(join(tmpdir(), 'launch-')), 'A User (x)')
  const root = join(local, 'WorkMate')
  for (const [id, number] of Object.entries(existing)) {
    mkdirSync(join(root, 'app-' + id), { recursive: true })
    writeFileSync(join(root, 'app-' + id, '.complete'), 'done')
    if (number) writeFileSync(join(root, 'app-' + id, '.build'), number + '\r\n')
  }
  const cmd = join(local, 'launch.cmd')
  writeFileSync(cmd, launcherScript('aaaaaaaaaaaa', build, { start: 'echo RUN' }))
  const out = execFileSync('cmd.exe', ['/d', '/c', 'call', cmd], { env: { ...process.env, LOCALAPPDATA: local }, encoding: 'utf8' })
  return { started: /app-([a-z]{12})\\WorkMate\.exe/.exec(out)?.[1], folders: readdirSync(root).sort(), root }
}

test('a version becomes one number that orders like the version', async () => {
  const { buildNumber } = await import('../scripts/launcher.mjs')
  assert.equal(buildNumber('0.3.1'), 3001)
  assert.ok(buildNumber('0.10.0') > buildNumber('0.9.9'))
  assert.ok(buildNumber('1.0.0') > buildNumber('0.999.999'))
})

test('this build starts, records its number and removes older copies', { skip }, async () => {
  const { started, folders, root } = await run({ aaaaaaaaaaaa: 0, bbbbbbbbbbbb: 3000, cccccccccccc: 0 })
  assert.equal(started, 'aaaaaaaaaaaa')
  assert.deepEqual(folders, ['app-aaaaaaaaaaaa'])
  assert.equal(readFileSync(join(root, 'app-aaaaaaaaaaaa', '.build'), 'utf8').trim(), '3001')
})

test('an old download opened after an update starts the newer copy and leaves it', { skip }, async () => {
  const { started, folders } = await run({ bbbbbbbbbbbb: 3002, cccccccccccc: 4000 })
  assert.equal(started, 'cccccccccccc')
  assert.deepEqual(folders, ['app-bbbbbbbbbbbb', 'app-cccccccccccc'])
})

test('a first run unpacks the zip beside it, then starts and records it', { skip }, async () => {
  const { launcherScript } = await import('../scripts/launcher.mjs')
  const base = join(mkdtempSync(join(tmpdir(), 'launch-')), 'A User (x)')
  const inside = join(base, 'in', 'WorkMate-win32-x64')
  mkdirSync(inside, { recursive: true })
  writeFileSync(join(inside, 'WorkMate.exe'), 'stub')
  // By full path: Git for Windows puts a GNU tar first on the PATH, and that one does not write zip files.
  execFileSync(join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-c', '-f', join(base, 'WorkMate.zip'), '-C', join(base, 'in'), 'WorkMate-win32-x64'])
  const cmd = join(base, 'launch.cmd')
  writeFileSync(cmd, launcherScript('aaaaaaaaaaaa', 3001, { start: 'echo RUN' }))
  const out = execFileSync('cmd.exe', ['/d', '/c', 'call', cmd], { env: { ...process.env, LOCALAPPDATA: base }, encoding: 'utf8' })
  const unpacked = join(base, 'WorkMate', 'app-aaaaaaaaaaaa')
  assert.match(out, /RUN .*app-aaaaaaaaaaaa\\WorkMate\.exe/)
  assert.equal(readFileSync(join(unpacked, 'WorkMate.exe'), 'utf8'), 'stub')
  assert.equal(readFileSync(join(unpacked, '.build'), 'utf8').trim(), '3001')
})
