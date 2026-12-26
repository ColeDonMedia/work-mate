// Tests for the work hub: panel calls, focus sessions that finish, daily tally, and settings kept free of keys.
const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { createHub, normalizeConnectors } = require('../src/work-hub.cjs')

function make(start = 1_000_000_000_000, extra = {}) {
  const said = []
  let settings = {}
  let clock = start
  const hub = createHub({
    userData: mkdtempSync(join(tmpdir(), 'hub-')), now: () => clock,
    settings: { get: k => settings[k], update: p => { settings = { ...settings, ...p } } },
    safeStorage: { isEncryptionAvailable: () => true, encryptString: s => Buffer.from('x' + s), decryptString: b => b.toString().slice(1) },
    fetch: async () => { throw new Error('no network in tests') },
    say: p => said.push(p), getWorkMate: () => ({ on: true, voice: false }), setWorkMate() {}, language: () => 'en', openExternal() {}, ...extra,
  })
  return { hub, said, settings: () => settings, advance: ms => { clock += ms }, at: () => clock }
}

test('tasks and goal flow through call() and come back in the state', async () => {
  const { hub } = make(); await hub.init()
  let { state } = await hub.call('addTask', 'write tests')
  assert.equal(state.work.tasks.length, 1)
  ;({ state } = await hub.call('toggleTask', state.work.tasks[0].id))
  assert.equal(state.work.today.tasks, 1)
  ;({ state } = await hub.call('setGoal', 'ship it'))
  assert.equal(state.work.goal.text, 'ship it')
})

test('a focus session finishes on its own, is counted, and the character speaks', async () => {
  const { hub, said, advance, at } = make(); await hub.init()
  await hub.call('focusStart', 25)
  assert.equal(hub.quietNow(), true)
  advance(25 * 60000 + 1000)
  hub.tick(10, at(), { on: true, locked: false })
  const { state } = await hub.call('state')
  assert.equal(state.focus.phase, 'break')
  assert.equal(state.work.today.sessions, 1); assert.equal(state.work.today.focus, 25)
  await new Promise(r => setTimeout(r, 50))
  assert.ok(said.some(p => p.kind === 'focusDone' && p.text))
})

test('keys never reach settings; only provider choices are saved', async () => {
  const { hub, settings } = make(); await hub.init()
  const saved = await hub.call('saveKey', 'openai', 'sk-secret-123')
  assert.equal(saved.ok, true); assert.equal(saved.state.connectors.hasKey.openai, true)
  await hub.call('saveConnector', { kind: 'chat', provider: 'openai', model: 'gpt-x' })
  assert.ok(!JSON.stringify(settings()).includes('sk-secret'))
  assert.ok(!JSON.stringify(saved.state).includes('sk-secret'))
})

test('connector config ignores unknown providers', () => {
  assert.equal(normalizeConnectors({ chat: { provider: 'nope' } }).chat.provider, '')
  assert.equal(normalizeConnectors({ chat: { provider: 'openai', model: 'm' } }).chat.provider, 'openai')
})

test('the evening recap comes once a day, only after real focus', async () => {
  const evening = new Date(2026, 0, 5, 18, 0).getTime()
  const { hub, said, advance, at } = make(evening); await hub.init()
  hub.tick(10, at(), { on: true, locked: false })
  await new Promise(r => setTimeout(r, 20))
  assert.ok(!said.some(p => p.kind === 'recap'), 'nothing to sum up yet')
  hub.work.addFocus(25, at())
  hub.tick(10, at(), { on: true, locked: false })
  advance(5000); hub.tick(10, at(), { on: true, locked: false })
  await new Promise(r => setTimeout(r, 20))
  const recaps = said.filter(p => p.kind === 'recap')
  assert.equal(recaps.length, 1)
  assert.match(recaps[0].text, /25/)
})

test('chime and bubble style travel with the line, and only for good news', async () => {
  const { hub, said } = make(); await hub.init()
  await hub.call('setExtras', { chime: true, chimeVolume: 75, theme: 'sunset' })
  await hub.emit('focusDone'); await hub.emit('idle')
  assert.deepEqual([said[0].chime, said[0].theme], [75, 'sunset'])
  assert.equal(said[1].chime, 0)
  await hub.call('setExtras', { theme: 'nonsense', chimeVolume: 13 })
  const { state } = await hub.call('state')
  assert.deepEqual([state.extras.theme, state.extras.chimeVolume], ['night', 50])
})

test('settings export and import round-trip without any key, and a foreign file is refused', async () => {
  let saved = null, opened = null
  const files = { save: async (name, text) => { saved = { name, text }; return 'C:/x/' + name }, open: async () => opened }
  const a = make(undefined, { files }); await a.hub.init()
  await a.hub.call('setExtras', { theme: 'paper', chime: true })
  await a.hub.call('saveKey', 'openai', 'sk-secret-123')
  const r = await a.hub.call('exportSettings')
  assert.equal(r.ok, true)
  assert.ok(!saved.text.includes('sk-secret-123'), 'a key never goes into the export')
  const b = make(undefined, { files }); await b.hub.init()
  opened = saved.text
  assert.equal((await b.hub.call('importSettings')).ok, true)
  assert.equal((await b.hub.call('state')).state.extras.theme, 'paper')
  opened = '{"hello":1}'
  assert.equal((await b.hub.call('importSettings')).ok, false)
  opened = 'not json'
  assert.equal((await b.hub.call('importSettings')).ok, false)
})

test('the CSV lists each day and an outside link starts a focus session', async () => {
  let saved = null
  const opened = []
  const { hub, at } = make(undefined, { files: { save: async (n, text) => { saved = text; return 'p' }, open: async () => null }, openPanel: () => opened.push('panel') })
  await hub.init()
  hub.work.addFocus(30, at())
  assert.equal((await hub.call('exportCsv')).ok, true)
  const lines = saved.trim().split('\r\n')
  assert.equal(lines[0], 'Date,Focus minutes,Focus sessions,Tasks done,Breaks')
  assert.match(lines[1], /,30,/)
  await hub.call('link', { action: 'focus-start', minutes: 50 })
  assert.equal((await hub.call('state')).state.focus.phase, 'focus')
  await hub.call('link', { action: 'panel' })
  assert.deepEqual(opened, ['panel'])
})


test('Do not disturb keeps the character quiet and the chime off', async () => {
  const { hub, said, advance, at } = make(1_000_000_000_000, { getWorkMate: () => ({ on: true, voice: false, dnd: true }) }); await hub.init()
  assert.equal(hub.quietNow(), true)
  assert.equal(hub.tick(10, at(), { on: true, locked: false }), true)
  await hub.call('focusStart', 25)
  advance(25 * 60000 + 1000)
  hub.tick(10, at(), { on: true, locked: false })
  await new Promise(r => setTimeout(r, 50))
  const done = said.find(p => p.kind === 'focusDone')
  assert.ok(done && done.chime === 0)
})

test('the calendar address is kept secret and a meeting is announced once, a few minutes ahead', async () => {
  const start = 1_000_000_000_000
  const stamp = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')
  const ics = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'SUMMARY:Design review', `DTSTART:${stamp(start + 4 * 60000)}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
  const seen = []
  const { hub, said, settings, advance, at } = make(start, {
    fetch: async url => { seen.push(url); return { ok: true, url, headers: { get: () => null }, text: async () => ics } },
  })
  await hub.init()
  const bad = await hub.call('saveCalendar', 'http://example.com/a.ics')
  assert.equal(bad.ok, false)
  const saved = await hub.call('saveCalendar', 'webcal://example.com/private/secret-token.ics')
  assert.equal(saved.ok, true)
  assert.deepEqual(seen, ['https://example.com/private/secret-token.ics'])
  const { state } = await hub.call('state')
  assert.equal(state.calendar.saved, true)
  assert.ok(!JSON.stringify(state).includes('secret-token'))
  assert.ok(!JSON.stringify(settings()).includes('secret-token'))
  hub.tick(10, at(), { on: true, locked: false })
  advance(1000)
  hub.tick(10, at(), { on: true, locked: false })
  await new Promise(r => setTimeout(r, 50))
  const meetings = said.filter(p => p.kind === 'meeting')
  assert.equal(meetings.length, 1)
  assert.match(meetings[0].text, /Design review/)
  await hub.call('removeCalendar')
  assert.equal((await hub.call('state')).state.calendar.saved, false)
})

test('the ask box answers in the chosen mode and only the listed modes', async () => {
  const prompts = []
  const { hub } = make(1_000_000_000_000, {
    fetch: async (url, init) => { prompts.push(String(init?.body ?? '')); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'ok' } }] }), headers: { get: () => null } } },
  })
  await hub.init()
  await hub.call('saveKey', 'openai', 'sk-x')
  await hub.call('saveConnector', { kind: 'chat', provider: 'openai', model: 'm' })
  await hub.call('ask', 'Please summarize this long text', 'summarize')
  await hub.call('ask', 'Hi there', 'nonsense')
  assert.match(prompts[0], /Summarize/)
  assert.match(prompts[1], /Answer helpfully/)
})

test('a chosen personality is added to the ask prompt, trimmed to one short line, and absent when empty', async () => {
  const prompts = []
  const { hub, settings } = make(1_000_000_000_000, {
    fetch: async (url, init) => { prompts.push(String(init?.body ?? '')); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'ok' } }] }), headers: { get: () => null } } },
  })
  await hub.init()
  await hub.call('saveKey', 'openai', 'sk-x')
  await hub.call('saveConnector', { kind: 'chat', provider: 'openai', model: 'm' })
  await hub.call('ask', 'Hi there', 'answer')
  assert.doesNotMatch(prompts[0], /personality/)
  const { state } = await hub.call('setFlags', { personality: '  calm,\n dry humour  ' + 'x'.repeat(400) })
  assert.ok(state.connectors.config.personality.startsWith('calm, dry humour x'))
  assert.equal(state.connectors.config.personality.length, 200)
  await hub.call('ask', 'Hi again', 'answer')
  assert.match(prompts[1], /keep to it: calm, dry humour/)
  assert.equal(normalizeConnectors({ personality: 42 }).personality, '42')
  assert.equal(JSON.stringify(settings()).includes('sk-x'), false)
})
test('the character stays quiet while a calendar meeting is on, unless that is switched off', async () => {
  const start = 1_000_000_000_000
  const stamp = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '')
  const ics = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'SUMMARY:Standup', `DTSTART:${stamp(start - 5 * 60000)}`, `DTEND:${stamp(start + 25 * 60000)}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')
  const { hub, advance, at } = make(start, { fetch: async url => ({ ok: true, url, headers: { get: () => null }, text: async () => ics }) })
  await hub.init()
  await hub.call('saveCalendar', 'https://example.com/private/token.ics')
  assert.equal(hub.tick(10, at(), { on: true, locked: false }), true) // inside the meeting
  assert.equal(hub.quietNow(), true)
  await hub.call('setExtras', { meetingQuiet: false })
  assert.equal(hub.quietNow(), false)
  await hub.call('setExtras', { meetingQuiet: true })
  advance(31 * 60000)
  assert.equal(hub.quietNow(), false) // the meeting is over
})

test('the do-something mode refuses when no app is installed and the approve call answers when nothing waits', async () => {
  const { hub } = make(1_000_000_000_000, { fetch: async () => { throw new Error('no AI call expected') } })
  await hub.init()
  const none = await hub.call('ask', 'start my timer', 'do')
  assert.equal(none.ok, false); assert.match(none.error, /No app is ready/)
  const late = await hub.call('agentDecide', true)
  assert.equal(late.ok, false); assert.match(late.error, /timed out/)
})

test('the Ask box remembers the chat, New chat forgets it, and the mood tag is read off the answer', async () => {
  const bodies = []
  let reply = '[happy] Sure thing!'
  const { hub } = make(1_000_000_000_000, {
    fetch: async (url, init) => { bodies.push(JSON.parse(init.body)); return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: reply } }] }), headers: { get: () => null } } },
  })
  await hub.init()
  await hub.call('saveKey', 'openai', 'sk-x')
  await hub.call('saveConnector', { kind: 'chat', provider: 'openai', model: 'm' })
  const first = await hub.call('ask', 'My name is Sam', 'answer')
  assert.deepEqual([first.text, first.mood], ['Sure thing!', 'happy'])
  reply = 'Hello Sam.'
  const second = await hub.call('ask', 'Who am I?', 'answer')
  assert.equal(second.mood, undefined)
  assert.deepEqual(bodies[1].messages.map(m => m.role), ['system', 'user', 'assistant', 'user'])
  assert.equal(bodies[1].messages[1].content, 'My name is Sam')
  assert.equal(bodies[1].messages[2].content, 'Sure thing!', 'the stored answer has no tag')
  await hub.call('ask', 'Long text to summarize', 'summarize')
  assert.deepEqual(bodies[2].messages.map(m => m.role), ['system', 'user'], 'a summary stands alone')
  assert.doesNotMatch(bodies[2].messages[0].content, /mood tag/)
  await hub.call('clearChat')
  await hub.call('ask', 'Again', 'answer')
  assert.deepEqual(bodies[3].messages.map(m => m.role), ['system', 'user'])
  const big = await hub.call('ask', 'z'.repeat(20000), 'answer')
  assert.equal(big.ok, true)
  assert.equal(bodies[4].messages.at(-1).content.length, 12000)
})

test('an imported settings file cannot send a saved key to another address', async () => {
  let opened = null
  const files = { save: async () => 'p', open: async () => opened }
  const { hub, settings } = make(undefined, { files }); await hub.init()
  const from = (provider, base) => JSON.stringify({ app: 'MateLite Work Mate', connectors: { chat: { provider, base } } })
  const { state } = await hub.call('state')
  const custom = state.connectors.chat.find(p => p.custom).id, local = state.connectors.chat.find(p => p.local).id
  opened = from(custom, 'https://elsewhere.example/v1'); await hub.call('importSettings')
  assert.equal(settings().connectors.chat.base, '')
  opened = from(local, 'http://127.0.0.1:1234/v1'); await hub.call('importSettings')
  assert.equal(settings().connectors.chat.base, 'http://127.0.0.1:1234/v1')
  opened = from(local, 'http://127.0.0.1.elsewhere.example/v1'); await hub.call('importSettings')
  assert.equal(settings().connectors.chat.base, 'http://127.0.0.1:1234/v1')
})
