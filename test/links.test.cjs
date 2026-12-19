// Tests for links.cjs: which outside links and switches Work Mate understands.
const test = require('node:test')
const assert = require('node:assert/strict')
const { parseLink, parseArgs } = require('../src/links.cjs')

test('a focus link starts a session, with or without a length', () => {
  assert.deepEqual(parseLink('matelite://focus/start?minutes=25'), { action: 'focus-start', minutes: 25 })
  assert.deepEqual(parseLink('matelite://focus/start'), { action: 'focus-start', minutes: undefined })
  assert.deepEqual(parseLink('--focus-start=50'), { action: 'focus-start', minutes: 50 })
  assert.deepEqual(parseLink('--focus-start'), { action: 'focus-start', minutes: undefined })
})
test('stop and panel links work, and anything else is ignored', () => {
  assert.deepEqual(parseLink('matelite://focus/stop'), { action: 'focus-stop' })
  assert.deepEqual(parseLink('matelite://panel/'), { action: 'panel' })
  assert.deepEqual(parseLink('--open-panel'), { action: 'panel' })
  for (const bad of ['matelite://run/calc', 'https://example.com', 'matelite://', '', null, '--focus-start=abc']) {
    assert.ok(parseLink(bad) === null || parseLink(bad)?.minutes === undefined, String(bad))
  }
  assert.equal(parseLink('matelite://run/calc'), null)
})
test('absurd lengths are dropped, and the first understood argument wins', () => {
  assert.equal(parseLink('matelite://focus/start?minutes=99999').minutes, undefined)
  assert.equal(parseLink('matelite://focus/start?minutes=-5').minutes, undefined)
  assert.deepEqual(parseArgs(['electron.exe', '.', '--focus-stop', '--open-panel']), { action: 'focus-stop' })
  assert.equal(parseArgs(['a', 'b']), null)
})
