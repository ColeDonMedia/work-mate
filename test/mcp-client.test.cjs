// Tests for the tiny MCP client, against a fake server program (no real Tempo, no network).
const test = require('node:test')
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { callTool, openSession } = require('../src/mcp-client.cjs')

const fake = join(__dirname, 'fixtures', 'fake-mcp.cjs')
const run = (mode, tool = 'start_timer', input = { project: 'Site' }, options) => callTool(process.execPath, [fake, mode], tool, input, options)

test('a tool call returns the text and the structured data', async () => {
  const r = await run('ok', 'list_projects', {})
  assert.equal(r.ok, true)
  assert.equal(r.data.projects[0].name, 'Site')
  const s = await run('ok')
  assert.match(s.text, /start_timer .*Site/)
})
test('a tool that reports an error is passed on as isError', async () => {
  const r = await run('refuse')
  assert.equal(r.ok, true)
  assert.equal(r.isError, true)
})
test('a JSON-RPC error is rejected', async () => { assert.equal((await run('error')).error, 'rejected') })
test('a server that never answers times out and is stopped', async () => { assert.equal((await run('silent', 'x', {}, { timeoutMs: 300 })).error, 'timeout') })
test('a program that cannot start gives a short error', async () => {
  assert.equal((await callTool('definitely-not-a-program-xyz', [], 'x', {}, { timeoutMs: 2000 })).error, 'start')
})

test('a session lists the tools and serves several calls on one program', async () => {
  const s = await openSession(process.execPath, [fake, 'ok'])
  assert.equal(s.ok, true)
  const list = await s.session.tools()
  assert.deepEqual(list.tools.map(x => x.name), ['list_projects', 'start_timer'])
  assert.equal(list.tools[0].annotations.readOnlyHint, true)
  const a = await s.session.call('list_projects', {}), b = await s.session.call('start_timer', { project: 'p1' })
  assert.equal(a.ok, true)
  assert.match(b.text, /start_timer .*p1/)
  assert.equal(s.session.alive, true)
  s.session.close()
  assert.equal(s.session.alive, false)
  assert.equal((await s.session.call('list_projects', {})).error, 'closed')
})
test('a session that cannot start says so, and one that never answers times out', async () => {
  assert.equal((await openSession('definitely-not-a-program-xyz', [], { timeoutMs: 2000 })).error, 'start')
  assert.equal((await openSession(process.execPath, [fake, 'silent'], { timeoutMs: 300 })).error, 'timeout')
})
test('a call that is not answered in time ends that call only', async () => {
  const s = await openSession(process.execPath, [fake, 'ok'])
  const r = await s.session.call('x', {}, { timeoutMs: 1 })
  assert.ok(r.ok || r.error === 'timeout')
  s.session.close()
})
test('the program that is started gets the environment it is given', async () => {
  const seen = []
  const spawnFn = (command, args, options) => { seen.push(options.env); return require('node:child_process').spawn(command, args, options) }
  const s = await openSession(process.execPath, [fake, 'ok'], { env: { ONLY: '1' }, spawnFn })
  assert.equal(seen[0].ONLY, '1')
  s.session.close()
})
