// Tests for the tiny MCP client, against a fake server program (no real Tempo, no network).
const test = require('node:test')
const assert = require('node:assert/strict')
const { join } = require('node:path')
const { callTool } = require('../src/mcp-client.cjs')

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
