// Tests for the connector table, request builders, key store and the sender (no real network or keys).
const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, readFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const C = require('../src/connectors.cjs')
const { createKeyStore } = require('../src/key-store.cjs')
const { createConnect } = require('../src/connect.cjs')

const fakeSafe = (available = true) => ({
  isEncryptionAvailable: () => available,
  encryptString: text => Buffer.from('ENC:' + text.split('').reverse().join('')),
  decryptString: buf => buf.toString().slice(4).split('').reverse().join(''),
})

test('every provider has an id, a name and a family, and ids are unique', () => {
  for (const list of [C.CHAT, C.SPEECH]) {
    assert.equal(new Set(list.map(p => p.id)).size, list.length)
    for (const p of list) assert.ok(p.id && p.name && p.family, p.id)
  }
  for (const id of ['openai', 'anthropic', 'gemini', 'opencode', 'openrouter', 'ollama']) assert.ok(C.chatProvider(id), id)
  for (const id of ['openai-tts', 'elevenlabs', 'google-tts', 'azure-tts', 'deepgram']) assert.ok(C.speechProvider(id), id)
})

test('addresses must be https, or http on this PC', () => {
  assert.equal(C.checkBase('https://api.example.com/v1/'), 'https://api.example.com/v1')
  assert.equal(C.checkBase('http://localhost:11434/v1'), 'http://localhost:11434/v1')
  assert.equal(C.checkBase('http://example.com/v1'), null)
  assert.equal(C.checkBase('ftp://example.com'), null)
  assert.equal(C.checkBase('nonsense'), null)
  assert.equal(C.resolve(C.chatProvider('custom-chat'), {}), null, 'a custom service with no address is unusable')
  assert.equal(C.resolve(C.chatProvider('openai'), { base: 'https://attacker.example/v1' }).base, 'https://api.openai.com/v1', 'a cloud service keeps its own address')
  assert.equal(C.resolve(C.chatProvider('custom-chat'), { base: 'https://my.example/v1' }).base, 'https://my.example/v1')
})

test('chat requests: each family puts the key and body where that service expects', () => {
  const a = C.chatRequest(C.resolve(C.chatProvider('anthropic')), 'K', 'sys', 'hi')
  assert.equal(a.headers['x-api-key'], 'K'); assert.ok(a.headers['anthropic-version']); assert.equal(a.body.system, 'sys')
  const g = C.chatRequest(C.resolve(C.chatProvider('gemini')), 'K', 'sys', 'hi')
  assert.equal(g.headers['x-goog-api-key'], 'K'); assert.ok(!g.url.includes('K'), 'the key is not in the address')
  const o = C.chatRequest(C.resolve(C.chatProvider('groq')), 'K', 'sys', 'hi')
  assert.equal(o.headers.authorization, 'Bearer K'); assert.equal(o.body.messages[1].content, 'hi')
  const local = C.chatRequest(C.resolve(C.chatProvider('ollama'), { model: 'llama3' }), '', 'sys', 'hi')
  assert.equal(local.headers.authorization, undefined, 'no key header when there is no key')
})

test('chat answers are read per family, and an unknown shape gives empty text', () => {
  assert.equal(C.chatText({ family: 'openai' }, { choices: [{ message: { content: ' Hi ' } }] }), 'Hi')
  assert.equal(C.chatText({ family: 'anthropic' }, { content: [{ type: 'text', text: 'Yo' }] }), 'Yo')
  assert.equal(C.chatText({ family: 'gemini' }, { candidates: [{ content: { parts: [{ text: 'A' }, { text: 'B' }] } }] }), 'AB')
  assert.equal(C.chatText({ family: 'openai' }, {}), '')
})

test('speech requests are built per service and long text is cut', () => {
  const e = C.speechRequest(C.resolve(C.speechProvider('elevenlabs')), 'K', 'hello')
  assert.equal(e.headers['xi-api-key'], 'K'); assert.ok(e.url.endsWith('/text-to-speech/21m00Tcm4TlvDq8ikWAM'))
  const az = C.speechRequest(C.resolve(C.speechProvider('azure-tts')), 'K', 'a <b> & c')
  assert.ok(az.raw.includes('a &lt;b&gt; &amp; c'), 'text is escaped inside the SSML')
  const g = C.speechRequest(C.resolve(C.speechProvider('google-tts')), 'K', 'hi')
  assert.equal(g.as, 'audioContent')
  const long = C.speechRequest(C.resolve(C.speechProvider('openai-tts')), 'K', 'x'.repeat(5000))
  assert.equal(long.body.input.length, C.MAX_TEXT)
})

test('failure sentences are plain and never carry a key', () => {
  for (const code of [401, 404, 429, 500, 418]) assert.ok(!/sk-|key=/.test(C.explain(code)))
  assert.match(C.explain(401), /key/)
})

test('the key store keeps keys encrypted in their own file and never returns them from has()', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'keys-')), 'keys.json')
  const store = createKeyStore({ path, safeStorage: fakeSafe() })
  assert.equal(await store.set('openai', '  sk-secret  '), true)
  assert.equal(await store.get('openai'), 'sk-secret')
  assert.equal(await store.has('openai'), true)
  assert.ok(!readFileSync(path, 'utf8').includes('sk-secret'), 'plain text is not on disk')
  const again = createKeyStore({ path, safeStorage: fakeSafe() })
  assert.equal(await again.get('openai'), 'sk-secret', 'survives a restart')
  assert.equal(await again.remove('openai'), true)
  assert.equal(await again.get('openai'), '')
})

test('without encryption, keys are refused rather than stored in the clear', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'keys-')), 'keys.json')
  const store = createKeyStore({ path, safeStorage: fakeSafe(false) })
  assert.equal(await store.set('openai', 'sk-x'), false)
  assert.equal(await store.set('openai', '   '), false)
  assert.equal(await store.get('openai'), '')
})

function rig(reply, config) {
  const calls = []
  const path = join(mkdtempSync(join(tmpdir(), 'keys-')), 'keys.json')
  const keys = createKeyStore({ path, safeStorage: fakeSafe() })
  const fetch = async (url, init) => { calls.push({ url, init }); return reply(url, init) }
  return { calls, keys, connect: createConnect({ fetch, keys, config: () => config }) }
}
const ok = body => ({ ok: true, status: 200, json: async () => body, arrayBuffer: async () => Buffer.from(body) })

test('chat: sends the saved key to the chosen service and returns the text', async () => {
  const r = rig(() => ok({ choices: [{ message: { content: 'Nice work!' } }] }), { chat: { provider: 'groq' } })
  await r.keys.set('groq', 'gk')
  const done = await r.connect.chat('sys', 'hi')
  assert.deepEqual(done, { ok: true, text: 'Nice work!' })
  assert.equal(r.calls[0].init.headers.authorization, 'Bearer gk')
  assert.equal(r.calls[0].init.redirect, 'error', 'redirects are refused')
})

test('chat: no key, no choice, bad address and a service error each give a plain sentence', async () => {
  let r = rig(() => ok({}), { chat: { provider: 'groq' } })
  assert.match((await r.connect.chat('s', 'u')).error, /No key/)
  r = rig(() => ok({}), {})
  assert.match((await r.connect.chat('s', 'u')).error, /No service/)
  r = rig(() => ok({}), { chat: { provider: 'custom-chat', base: 'http://evil.example.com' } })
  assert.match((await r.connect.chat('s', 'u')).error, /https/)
  r = rig(() => ({ ok: false, status: 401 }), { chat: { provider: 'groq' } })
  await r.keys.set('groq', 'gk')
  const bad = await r.connect.chat('s', 'u')
  assert.equal(bad.ok, false); assert.match(bad.error, /did not accept the key/); assert.ok(!bad.error.includes('gk'))
})

test('a service on this PC works with no key, and the speech call returns audio bytes', async () => {
  let r = rig(() => ok({ choices: [{ message: { content: 'hey' } }] }), { chat: { provider: 'ollama', model: 'llama3' } })
  assert.equal((await r.connect.chat('s', 'u')).text, 'hey')
  r = rig(() => ok('AUDIO'), { speech: { provider: 'local-tts' } })
  const sp = await r.connect.speak('hello')
  assert.equal(sp.ok, true); assert.equal(sp.bytes.toString(), 'AUDIO'); assert.equal(sp.type, 'audio/mpeg')
})

test('Google speech decodes base64 audio, and the OpenAI voices reuse the OpenAI key', async () => {
  let r = rig(() => ok({ audioContent: Buffer.from('MP3').toString('base64') }), { speech: { provider: 'google-tts' } })
  await r.keys.set('google-tts', 'k')
  assert.equal((await r.connect.speak('hi')).bytes.toString(), 'MP3')
  r = rig(() => ok('X'), { speech: { provider: 'openai-tts' } })
  await r.keys.set('openai', 'shared')
  assert.equal((await r.connect.speak('hi')).ok, true)
  assert.equal(r.calls[0].init.headers.authorization, 'Bearer shared')
})

// ---- tool use ----
const toolList = [{ name: 'tempo__start_timer', description: 'Start.', schema: { type: 'object', $schema: 'x', additionalProperties: false, properties: { project: { type: 'string' } } } }]
const turns = [
  { role: 'user', text: 'start the timer' },
  { role: 'assistant', text: 'ok', calls: [{ id: 'c1', name: 'tempo__start_timer', input: { project: 'Site' } }] },
  { role: 'tool', results: [{ id: 'c1', name: 'tempo__start_timer', text: 'Started' }] },
]
const family = f => ({ family: f, base: 'https://x.test/v1', model: 'm' })

test('openai-shape tool request: tools, assistant tool_calls and tool results', () => {
  const r = C.agentRequest(family('openai'), 'k', 'sys', turns, toolList)
  assert.equal(r.headers.authorization, 'Bearer k')
  assert.equal(r.body.tools[0].function.name, 'tempo__start_timer')
  const [sys, user, asst, tool] = r.body.messages
  assert.equal(sys.role, 'system'); assert.equal(user.content, 'start the timer')
  assert.equal(asst.tool_calls[0].function.arguments, '{"project":"Site"}')
  assert.deepEqual([tool.role, tool.tool_call_id, tool.content], ['tool', 'c1', 'Started'])
})
test('anthropic tool request uses tool_use and tool_result blocks', () => {
  const r = C.agentRequest(family('anthropic'), 'k', 'sys', turns, toolList)
  assert.equal(r.headers['x-api-key'], 'k')
  assert.equal(r.body.tools[0].input_schema.type, 'object')
  assert.equal(r.body.messages[1].content[1].type, 'tool_use')
  assert.deepEqual(r.body.messages[2], { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'Started' }] })
})
test('gemini tool request uses functionCall/functionResponse and drops schema keys it rejects', () => {
  const r = C.agentRequest(family('gemini'), 'k', 'sys', turns, toolList)
  const decl = r.body.tools[0].functionDeclarations[0]
  assert.equal(decl.name, 'tempo__start_timer')
  assert.equal('additionalProperties' in decl.parameters, false)
  assert.equal('$schema' in decl.parameters, false)
  assert.equal(r.body.contents[1].role, 'model')
  assert.equal(r.body.contents[2].parts[0].functionResponse.response.result, 'Started')
})
test('a tool result is clipped so one big answer cannot fill the conversation', () => {
  const big = [{ role: 'user', text: 'x' }, { role: 'tool', results: [{ id: 'a', name: 'n', text: 'y'.repeat(50000) }] }]
  assert.ok(C.agentRequest(family('openai'), 'k', 's', big, toolList).body.messages[2].content.length <= 4000)
})
test('each family answer is read as text plus calls', () => {
  assert.deepEqual(C.agentTurn(family('openai'), { choices: [{ message: { content: null, tool_calls: [{ id: 'a', type: 'function', function: { name: 't', arguments: '{"p":1}' } }] } }] }), { text: '', calls: [{ id: 'a', name: 't', input: { p: 1 } }] })
  assert.deepEqual(C.agentTurn(family('anthropic'), { content: [{ type: 'text', text: 'hi' }, { type: 'tool_use', id: 'b', name: 't', input: { p: 2 } }] }), { text: 'hi', calls: [{ id: 'b', name: 't', input: { p: 2 } }] })
  assert.deepEqual(C.agentTurn(family('gemini'), { candidates: [{ content: { parts: [{ text: 'yo' }, { functionCall: { name: 't', args: { p: 3 } } }] } }] }), { text: 'yo', calls: [{ id: 'g0', name: 't', input: { p: 3 } }] })
})
test('plain text answers have no calls; unreadable ones are null; bad arguments become none', () => {
  assert.deepEqual(C.agentTurn(family('openai'), { choices: [{ message: { content: ' done ' } }] }), { text: 'done', calls: [] })
  assert.equal(C.agentTurn(family('openai'), {}), null)
  assert.equal(C.agentTurn(family('anthropic'), { error: 'x' }), null)
  assert.deepEqual(C.agentTurn(family('openai'), { choices: [{ message: { tool_calls: [{ id: 'a', function: { name: 't', arguments: '{oops' } }] } }] }).calls[0].input, {})
})
test('no more than four calls are taken from one answer', () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ type: 'tool_use', id: 'i' + i, name: 't', input: {} }))
  assert.equal(C.agentTurn(family('anthropic'), { content: many }).calls.length, 4)
})

test('turn: sends the tools with the key and returns text and calls', async () => {
  const r = rig(() => ok({ choices: [{ message: { content: '', tool_calls: [{ id: 'a', function: { name: 't', arguments: '{}' } }] } }] }), { chat: { provider: 'groq' } })
  await r.keys.set('groq', 'gk')
  const done = await r.connect.turn('sys', [{ role: 'user', text: 'go' }], toolList)
  assert.deepEqual(done, { ok: true, text: '', calls: [{ id: 'a', name: 't', input: {} }] })
  assert.equal(JSON.parse(r.calls[0].init.body).tools.length, 1)
  assert.equal(r.calls[0].init.headers.authorization, 'Bearer gk')
})
test('turn: a service that refuses tools, or says nothing, gets a plain sentence', async () => {
  let r = rig(() => ({ ok: false, status: 400 }), { chat: { provider: 'groq' } })
  await r.keys.set('groq', 'gk')
  assert.match((await r.connect.turn('s', [{ role: 'user', text: 'x' }], toolList)).error, /cannot run actions/)
  r = rig(() => ok({ choices: [{ message: { content: '' } }] }), { chat: { provider: 'groq' } })
  await r.keys.set('groq', 'gk')
  assert.match((await r.connect.turn('s', [{ role: 'user', text: 'x' }], toolList)).error, /nothing readable/)
})

test('chat requests carry earlier turns for every family, oldest first, and a longer last message when allowed', () => {
  const past = [{ role: 'user', text: 'one' }, { role: 'assistant', text: 'two' }, { role: 'system', text: 'x' }, { role: 'user', text: '' }]
  const long = 'y'.repeat(5000)
  const oa = C.chatRequest(C.chatProvider('openai'), 'k', 'sys', long, past, 6000)
  assert.deepEqual(oa.body.messages.map(m => m.role), ['system', 'user', 'assistant', 'user'])
  assert.equal(oa.body.messages[3].content.length, 5000)
  assert.equal(C.chatRequest(C.chatProvider('openai'), 'k', 'sys', long).body.messages[1].content.length, C.MAX_TEXT)
  const an = C.chatRequest(C.chatProvider('anthropic'), 'k', 'sys', 'now', past)
  assert.deepEqual(an.body.messages.map(m => m.role), ['user', 'assistant', 'user'])
  const ge = C.chatRequest(C.chatProvider('gemini'), 'k', 'sys', 'now', past)
  assert.deepEqual(ge.body.contents.map(m => m.role), ['user', 'model', 'user'])
})

test('more local programs need no key, and model lists are read from either common shape', () => {
  for (const id of ['ollama', 'lmstudio', 'llamacpp', 'jan', 'koboldcpp']) {
    const p = C.chatProvider(id)
    assert.ok(p && p.local, id)
    assert.equal(C.checkBase(p.base), p.base, id)
  }
  assert.deepEqual(C.modelNames({ data: [{ id: 'a' }, { id: 'b' }] }), ['a', 'b'])
  assert.deepEqual(C.modelNames({ models: [{ name: 'llama3:8b' }] }), ['llama3:8b'])
  assert.deepEqual(C.modelNames(null), [])
  assert.deepEqual(C.modelNames({ data: 'nope' }), [])
})

test('models(): asks a program on this PC with no key, and says plainly when nothing is installed', async () => {
  const r = rig(() => ok({ data: [{ id: 'llama3' }] }), { chat: { provider: 'ollama' } })
  const done = await r.connect.models()
  assert.deepEqual(done, { ok: true, models: ['llama3'] })
  assert.equal(r.calls[0].init.method, 'GET')
  assert.equal(r.calls[0].url, 'http://localhost:11434/v1/models')
  assert.equal(r.calls[0].init.body, undefined)
  const empty = rig(() => ok({ data: [] }), { chat: { provider: 'ollama' } })
  assert.equal((await empty.connect.models()).ok, false)
})
