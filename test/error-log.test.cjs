const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { cleanLine, createErrorLog, createCrashGate, crashNotice, consoleError, MAX_PER_MINUTE } = require('../src/error-log.cjs')

const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'mate-log-'))
const lines = file => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)

test('cleanLine keeps one line, hides the home folder and cuts very long text', () => {
  assert.equal(cleanLine('a\nb\r\n\tc\u001b[31m d'), 'a b c [31m d')
  assert.equal(cleanLine('at C:\\Users\\Pat\\app\\x.js and file:///C:/users/pat/app/y.js', 'C:\\Users\\Pat'), 'at ~\\app\\x.js and file:///~/app/y.js')
  assert.equal(cleanLine('a.b (c)', 'a.b'), '~ (c)')
  assert.equal(cleanLine(undefined), '')
  const long = cleanLine('x'.repeat(5000))
  assert.ok(long.length <= 2003 && long.endsWith('...'))
})

test('write adds one timestamped line per entry and creates the folder', () => {
  const dir = scratch()
  const file = path.join(dir, 'logs', 'error.log')
  const log = createErrorLog(file, { now: () => Date.UTC(2026, 11, 5, 10, 30, 0) })
  assert.equal(log.write('renderer-gone', 'crashed exit=5\nsecond line'), true)
  assert.equal(log.write('uncaught', 'boom'), true)
  assert.deepEqual(lines(file), [
    '2026-12-05T10:30:00.000Z renderer-gone crashed exit=5 second line',
    '2026-12-05T10:30:00.000Z uncaught boom',
  ])
  fs.rmSync(dir, { recursive: true })
})

test('write turns an odd kind into a safe word and survives empty input', () => {
  const dir = scratch()
  const file = path.join(dir, 'error.log')
  const log = createErrorLog(file)
  log.write('a b\nc!', 'x')
  log.write('', '')
  const [first, second] = lines(file)
  assert.match(first, /Z a-b-c- x$/)
  assert.match(second, /Z log$/)
  fs.rmSync(dir, { recursive: true })
})

test('a big log is rotated once and the older file is replaced, never grown', () => {
  const dir = scratch()
  const file = path.join(dir, 'error.log')
  const log = createErrorLog(file, { maxBytes: 300, maxPerMinute: 1000 })
  for (let i = 0; i < 60; i++) log.write('entry', 'n=' + i + ' ' + 'x'.repeat(40))
  assert.ok(fs.existsSync(file + '.1'), 'the older file exists')
  assert.ok(fs.statSync(file).size <= 300 + 120, 'the current file stays near the limit')
  assert.ok(fs.statSync(file + '.1').size <= 300 + 120, 'so does the older one')
  assert.equal(fs.readdirSync(dir).sort().join(), 'error.log,error.log.1', 'only these two files')
  assert.match(lines(file).at(-1), /n=59 /, 'the newest entry is in the current file')
  fs.rmSync(dir, { recursive: true })
})

test('a flood is cut to a fixed number of lines a minute, then one line says how many were dropped', () => {
  const dir = scratch()
  const file = path.join(dir, 'error.log')
  let time = Date.UTC(2026, 11, 5, 10, 0, 5)
  const log = createErrorLog(file, { now: () => time })
  let stored = 0
  for (let i = 0; i < 500; i++) if (log.write('console-error', 'n=' + i)) stored++
  assert.equal(stored, MAX_PER_MINUTE)
  assert.equal(lines(file).length, MAX_PER_MINUTE)
  time += 60_000
  assert.equal(log.write('console-error', 'later'), true)
  const all = lines(file)
  assert.match(all.at(-2), /log-throttled 440 lines were dropped/)
  assert.match(all.at(-1), /console-error later$/)
  fs.rmSync(dir, { recursive: true })
})

test('a log that cannot be written never throws', () => {
  const dir = scratch()
  // The "folder" is a file, so the log can neither create its folder nor append.
  const blocker = path.join(dir, 'blocker')
  fs.writeFileSync(blocker, 'x')
  const log = createErrorLog(path.join(blocker, 'sub', 'error.log'))
  assert.equal(log.write('x', 'y'), false)
  fs.rmSync(dir, { recursive: true })
})

test('the crash gate reloads three times in a minute, then gives up, and forgives old crashes', () => {
  let time = 1_000_000
  const gate = createCrashGate({ now: () => time })
  assert.equal(gate.record(), 'reload')
  time += 5000
  assert.equal(gate.record(), 'reload')
  time += 5000
  assert.equal(gate.record(), 'reload')
  time += 5000
  assert.equal(gate.record(), 'give-up')
  time += 61_000
  assert.equal(gate.record(), 'reload', 'a crash a minute after the others starts fresh')
})

test('two windows have their own crash gates', () => {
  const a = createCrashGate({ now: () => 1 }), b = createCrashGate({ now: () => 1 })
  for (let i = 0; i < 3; i++) a.record()
  assert.equal(a.record(), 'give-up')
  assert.equal(b.record(), 'reload')
})

test('the crash notice names the model by file name only and copes with none', () => {
  assert.match(crashNotice('box.vrm'), /"box\.vrm"/)
  assert.equal(crashNotice(''), 'Work Mate stopped unexpectedly, so this window was restarted.')
  assert.equal(crashNotice(undefined), 'Work Mate stopped unexpectedly, so this window was restarted.')
  assert.ok(crashNotice('n'.repeat(500)).length < 200)
})

test('consoleError reads both console-message forms and keeps only errors', () => {
  assert.equal(consoleError({ level: 'error', message: 'bad', lineNumber: 7, sourceId: 'mate://app/viewer.js' }), 'bad (viewer.js:7)')
  assert.equal(consoleError({ level: 'warning', message: 'meh' }), null)
  assert.equal(consoleError({ level: 'info', message: 'fyi' }), null)
  assert.equal(consoleError({}, 3, 'old form', 12, 'file:///C:/app/dist/viewer.js'), 'old form (viewer.js:12)')
  assert.equal(consoleError({}, 1, 'old info', 1, ''), null)
  assert.equal(consoleError({ level: 'error', message: 'no source' }), 'no source')
})
