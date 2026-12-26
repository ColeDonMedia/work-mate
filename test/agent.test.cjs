// Tests for the AI helper loop, with a fake AI service and fake apps (no network, no real programs).
const test = require('node:test')
const assert = require('node:assert/strict')
const { createAgent, MAX_STEPS } = require('../src/agent.cjs')

// A fake app: tools listed, calls recorded.
function app(id, tools, log) {
  return {
    id, name: id[0].toUpperCase() + id.slice(1),
    open: async () => ({ ok: true, session: { tools: async () => ({ ok: true, tools }), call: async (tool, input) => { log.push([id, tool, input]); return { ok: true, text: `${tool} done` } }, close: () => { log.push([id, 'closed']) } } }),
  }
}
const tempoTools = [
  { name: 'list_projects', description: 'List', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
  { name: 'start_timer', description: 'Start', inputSchema: { type: 'object' }, annotations: { readOnlyHint: false } },
]
const frostTools = [{ name: 'list_sources', description: 'L', inputSchema: {} }, { name: 'export', description: 'E', inputSchema: {} }]
// A scripted AI: each entry is the answer for one turn.
const ai = script => { const seen = []; return { seen, turn: async (_s, turns, tools) => { seen.push({ turns: JSON.parse(JSON.stringify(turns)), tools }); return script.shift() ?? { ok: true, text: 'end', calls: [] } } } }
const say = text => ({ ok: true, text, calls: [] })
const callOf = (id, name, input = {}) => ({ ok: true, text: '', calls: [{ id, name, input }] })

test('a read-only tool runs with no question and the AI then answers in words', async () => {
  const log = [], c = ai([callOf('1', 'tempo__list_projects'), say('You have projects.')])
  const agent = createAgent({ connect: c, servers: () => [app('tempo', tempoTools, log)] })
  const r = await agent.ask('what projects do I have?')
  assert.deepEqual([r.ok, r.text, r.actions], [true, 'You have projects.', []])
  assert.deepEqual(log.filter(x => x[1] === 'list_projects'), [['tempo', 'list_projects', {}]])
  assert.equal(c.seen[1].turns.at(-1).results[0].text, 'list_projects done')
  assert.ok(log.some(x => x[1] === 'closed'), 'the app is closed at the end')
})
test('the chosen personality reaches the helper prompt, and nothing is added without one', async () => {
  const prompts = []
  const c = { turn: async (system) => { prompts.push(system); return say('ok') } }
  const log = []
  await createAgent({ connect: c, servers: () => [app('tempo', tempoTools, log)], personality: () => 'calm, dry humour' }).ask('hi')
  await createAgent({ connect: c, servers: () => [app('tempo', tempoTools, log)] }).ask('hi')
  assert.match(prompts[0], /keep to it: calm, dry humour/)
  assert.doesNotMatch(prompts[1], /personality/)
})

test('a tool names each app, so two apps never clash, and the AI sees them all', async () => {
  const log = [], c = ai([say('hi')])
  await createAgent({ connect: c, servers: () => [app('tempo', tempoTools, log), app('frostcap', frostTools, log)] }).ask('hello')
  assert.deepEqual(c.seen[0].tools.map(t => t.name), ['tempo__list_projects', 'tempo__start_timer', 'frostcap__list_sources', 'frostcap__export'])
})
test('a tool that changes something waits for approval and runs only after Approve', async () => {
  const log = [], c = ai([callOf('1', 'tempo__start_timer', { project: 'Site' }), say('Timer started.')])
  const agent = createAgent({ connect: c, servers: () => [app('tempo', tempoTools, log)] })
  const asked = await agent.ask('start the timer on Site')
  assert.equal(asked.confirm.text, 'Tempo: start timer (project: Site)')
  assert.equal(agent.waiting, true)
  assert.equal(log.some(x => x[1] === 'start_timer'), false, 'nothing ran yet')
  const done = await agent.decide(true)
  assert.deepEqual([done.text, done.actions], ['Timer started.', ['Tempo: start timer (project: Site)']])
  assert.deepEqual(log.filter(x => x[1] === 'start_timer'), [['tempo', 'start_timer', { project: 'Site' }]])
  assert.equal(agent.waiting, false)
})
test('Cancel runs nothing and closes the apps', async () => {
  const log = [], agent = createAgent({ connect: ai([callOf('1', 'tempo__start_timer')]), servers: () => [app('tempo', tempoTools, log)] })
  await agent.ask('start')
  const r = await agent.decide(false)
  assert.equal(r.ok, true); assert.match(r.text, /did not do that/)
  assert.equal(log.some(x => x[1] === 'start_timer'), false)
  assert.ok(log.some(x => x[1] === 'closed'))
})
test('Frostcap tools are free only when listed as look-only; export asks', async () => {
  const log = [], agent = createAgent({ connect: ai([callOf('1', 'frostcap__list_sources'), callOf('2', 'frostcap__export')]), servers: () => [app('frostcap', frostTools, log)] })
  const r = await agent.ask('export it')
  assert.ok(log.some(x => x[1] === 'list_sources'))
  assert.match(r.confirm.text, /export/)
})
test('a tool the apps never listed is refused to the AI and never run', async () => {
  const log = [], c = ai([callOf('1', 'tempo__delete_everything'), say('Sorry.')])
  const r = await createAgent({ connect: c, servers: () => [app('tempo', tempoTools, log)] }).ask('x')
  assert.equal(r.ok, true)
  assert.match(c.seen[1].turns.at(-1).results[0].text, /does not exist/)
  assert.equal(log.some(x => x[1] === 'delete_everything'), false)
})
test('the run stops after a few steps instead of looping forever', async () => {
  const log = [], c = ai(Array.from({ length: 20 }, (_, i) => callOf('c' + i, 'tempo__list_projects')))
  const r = await createAgent({ connect: c, servers: () => [app('tempo', tempoTools, log)] }).ask('x')
  assert.equal(r.ok, false); assert.match(r.error, /too many steps/)
  assert.equal(c.seen.length, MAX_STEPS)
})
test('an AI service error is passed on and the apps are closed', async () => {
  const log = [], r = await createAgent({ connect: { turn: async () => ({ ok: false, error: 'This service cannot run actions.' }) }, servers: () => [app('tempo', tempoTools, log)] }).ask('x')
  assert.deepEqual([r.ok, r.error], [false, 'This service cannot run actions.'])
  assert.ok(log.some(x => x[1] === 'closed'))
})
test('no app installed, an empty question and a timed-out approval each give a plain sentence', async () => {
  assert.match((await createAgent({ connect: ai([]), servers: () => [] }).ask('x')).error, /No app is ready/)
  assert.match((await createAgent({ connect: ai([]), servers: () => [] }).ask('  ')).error, /Type a question/)
  let t = 0
  const agent = createAgent({ connect: ai([callOf('1', 'tempo__start_timer')]), servers: () => [app('tempo', tempoTools, [])], now: () => t })
  await agent.ask('go'); t = 10 * 60000
  assert.match((await agent.decide(true)).error, /timed out/)
  assert.match((await agent.decide(true)).error, /timed out/, 'nothing waiting')
})
test('a new request drops one that was waiting for approval', async () => {
  const log = [], agent = createAgent({ connect: ai([callOf('1', 'tempo__start_timer'), say('fine')]), servers: () => [app('tempo', tempoTools, log)] })
  await agent.ask('start'); await agent.ask('never mind')
  assert.equal(agent.waiting, false)
  assert.equal(log.some(x => x[1] === 'start_timer'), false)
})
test('an app that is installed but slow to start is not reported as missing', async () => {
  const slow = { id: 'tempo', name: 'Tempo', open: async () => ({ ok: false, error: 'timeout' }) }
  assert.match((await createAgent({ connect: ai([]), servers: () => [slow] }).ask('x')).error, /did not start in time/)
})

// What the card shows is what runs: undeclared arguments are dropped, and a request too long to show in full is refused.
const strict = [{ name: 'start_timer', description: 'Start', inputSchema: { type: 'object', properties: { project: {}, note: {} } }, annotations: { readOnlyHint: false } }]
test('an argument the tool never declared is dropped before approval, so the card matches what runs', async () => {
  const log = [], c = ai([callOf('1', 'tempo__start_timer', { a1: 1, a2: 2, a3: 3, a4: 4, project: 'Site', secret: 'x' }), say('ok')])
  const agent = createAgent({ connect: c, servers: () => [app('tempo', strict, log)] })
  const asked = await agent.ask('go')
  assert.equal(asked.confirm.text, 'Tempo: start timer (project: Site)')
  await agent.decide(true)
  assert.deepEqual(log.filter(x => x[1] === 'start_timer'), [['tempo', 'start_timer', { project: 'Site' }]])
})
test('every argument is shown, and a value too long to show is refused instead of cut short', async () => {
  const log = [], c = ai([callOf('1', 'tempo__start_timer', { project: 'Site', note: 'n'.repeat(400) }), say('Could not.')])
  const agent = createAgent({ connect: c, servers: () => [app('tempo', strict, log)] })
  const done = await agent.ask('go')
  assert.equal(done.confirm, undefined)
  assert.equal(log.some(x => x[1] === 'start_timer'), false)
  assert.ok(c.seen[1].turns.at(-1).results[0].text.includes('too long to show'))
})

test('invisible and text-reordering characters are written out on the approval card', async () => {
  const c = ai([callOf('1', 'tempo__start_timer', { project: 'Si\u202ete\u200b' })])
  const asked = await createAgent({ connect: c, servers: () => [app('tempo', tempoTools, [])] }).ask('go')
  assert.equal(asked.confirm.text, 'Tempo: start timer (project: Si[U+202E]te[U+200B])')
})
test('blank fillers and control characters are also written out on the approval card', async () => {
  const c = ai([callOf('1', 'tempo__start_timer', { project: 'Si\u3164te\u2800\u0007' })])
  const asked = await createAgent({ connect: c, servers: () => [app('tempo', tempoTools, [])] }).ask('go')
  assert.equal(asked.confirm.text, 'Tempo: start timer (project: Si[U+3164]te[U+2800][U+0007])')
})
