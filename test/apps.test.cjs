// Tests for the Frostcap / Tempo links: the installer download is checked against the release checksums and never run (no real network).
const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, readdirSync, readFileSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { createHash } = require('node:crypto')
const { createApps } = require('../src/apps.cjs')

const BASE = 'https://github.com/ColeDonMedia/frostcap/releases/download/v1/'
function setup(mutate = {}) {
  const home = mkdtempSync(join(tmpdir(), 'apps-'))
  require('node:fs').mkdirSync(join(home, 'Downloads'))
  const body = Buffer.from('installer-bytes')
  const sum = mutate.sum ?? createHash('sha256').update(body).digest('hex')
  const calls = []
  const rel = { tag_name: 'v1', assets: [
    { name: 'Frostcap_1_x64-setup.exe', size: body.length, browser_download_url: BASE + 'Frostcap_1_x64-setup.exe' },
    ...(mutate.noSums ? [] : [{ name: 'SHA256SUMS.txt', size: 1, browser_download_url: BASE + 'SHA256SUMS.txt' }]),
  ] }
  const fetch = async url => {
    calls.push(url)
    if (url.includes('api.github.com')) return { ok: true, json: async () => rel }
    if (url.endsWith('SHA256SUMS.txt')) return { ok: true, text: async () => `${sum}  Frostcap_1_x64-setup.exe\n` }
    return { ok: true, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.length) }
  }
  const shown = []
  const apps = createApps({ env: { USERPROFILE: home, LOCALAPPDATA: home }, userData: home, shell: { openPath: async () => '', showItemInFolder: f => shown.push(f), openExternal: u => shown.push(u) }, fetch })
  return { apps, home, calls, shown }
}

test('download saves the installer in Downloads when the checksum matches, and does not run it', async () => {
  const { apps, home, shown } = setup()
  const r = await apps.call('frostcap', 'get')
  assert.equal(r.ok, true)
  assert.equal(readFileSync(join(home, 'Downloads', 'Frostcap_1_x64-setup.exe'), 'utf8'), 'installer-bytes')
  assert.deepEqual(shown, [join(home, 'Downloads', 'Frostcap_1_x64-setup.exe')])
})

test('a checksum mismatch saves nothing', async () => {
  const { apps, home } = setup({ sum: 'ab'.repeat(32) })
  const r = await apps.call('frostcap', 'get')
  assert.equal(r.ok, false)
  assert.deepEqual(readdirSync(join(home, 'Downloads')), [])
})

test('a release with no SHA256SUMS.txt is refused', async () => {
  const { apps, home } = setup({ noSums: true })
  assert.equal((await apps.call('frostcap', 'get')).ok, false)
  assert.deepEqual(readdirSync(join(home, 'Downloads')), [])
})

test('an existing file with other contents is kept and the new one gets a different name', async () => {
  const { apps, home } = setup()
  writeFileSync(join(home, 'Downloads', 'Frostcap_1_x64-setup.exe'), 'something else')
  const r = await apps.call('frostcap', 'get')
  assert.equal(r.ok, true)
  assert.equal(readFileSync(join(home, 'Downloads', 'Frostcap_1_x64-setup.exe'), 'utf8'), 'something else')
  assert.equal(readdirSync(join(home, 'Downloads')).length, 2)
})

test('the GitHub page action opens only the app\'s own releases page; unknown apps do nothing', async () => {
  const { apps, shown } = setup()
  await apps.call('tempo', 'page')
  assert.deepEqual(shown, ['https://github.com/ColeDonMedia/tempo-time-tracker/releases/latest'])
  assert.equal((await apps.call('other', 'get')).ok, false)
})

test('both apps always offer a download or update action', async () => {
  const { apps } = setup()
  for (const app of await apps.state()) assert.ok(app.actions.some(a => a.id === 'get') && app.actions.some(a => a.id === 'page'))
})

// ---- Tempo timer through Tempo's own MCP program (a fake stands in for it)
function tempoSetup(answer) {
  const home = mkdtempSync(join(tmpdir(), 'tempo-'))
  const exe = join(home, 'Tempo.exe')
  writeFileSync(exe, 'x')
  const asked = []
  const apps = createApps({ env: { USERPROFILE: home, LOCALAPPDATA: home, TEMPO_EXE: exe }, userData: home, shell: { openPath: async () => '' }, now: () => 1e12,
    callTool: async (command, args, tool, input) => { asked.push({ command, args, tool, input }); return typeof answer === 'function' ? answer(tool, input) : answer } })
  return { apps, asked, home, exe }
}

test('Tempo projects come from list_projects, trimmed to id, name and client', async () => {
  const { apps, asked, exe } = tempoSetup({ ok: true, isError: false, text: '', data: { projects: [{ id: 'p1', name: 'Site', client: 'Acme', secret: 'x' }] } })
  const r = await apps.call('tempo', 'projects')
  assert.deepEqual(r, { ok: true, projects: [{ id: 'p1', name: 'Site', client: 'Acme' }] })
  assert.deepEqual(asked[0], { command: exe, args: ['--mcp'], tool: 'list_projects', input: {} })
})
test('starting the timer asks Tempo and publishes what you are working on; stopping clears it', async () => {
  const { apps, asked, home } = tempoSetup({ ok: true, isError: false, text: 'ok' })
  assert.deepEqual(await apps.call('tempo', 'start', { id: 'p1', name: 'Site', task: 'Slides' }), { ok: true, started: 'Site' })
  assert.deepEqual(asked[0].input, { project: 'p1', task: 'Slides' })
  await apps.publish({})
  assert.equal(JSON.parse(readFileSync(join(home, 'work-mate-status.json'), 'utf8')).workingOn, 'Site')
  assert.deepEqual(await apps.call('tempo', 'stop'), { ok: true, stopped: true })
  assert.equal(asked[1].tool, 'stop_timer')
  await apps.publish({})
  assert.equal(JSON.parse(readFileSync(join(home, 'work-mate-status.json'), 'utf8')).workingOn, undefined)
})
test('starting without a project asks nothing of Tempo', async () => {
  const { apps, asked } = tempoSetup({ ok: true, isError: false, text: '' })
  assert.equal((await apps.call('tempo', 'start', {})).ok, false)
  assert.equal(asked.length, 0)
})
test("Tempo's refusal (AI changes off) is shown as Tempo wrote it and nothing is published as started", async () => {
  const { apps, home } = tempoSetup({ ok: true, isError: true, text: 'AI changes are off. Turn them on in Tempo > Settings.' })
  const r = await apps.call('tempo', 'start', { id: 'p1', name: 'Site' })
  assert.deepEqual(r, { ok: false, error: 'AI changes are off. Turn them on in Tempo > Settings.' })
  await apps.publish({})
  assert.equal(JSON.parse(readFileSync(join(home, 'work-mate-status.json'), 'utf8')).workingOn, undefined)
})
test('an older Tempo without the timer tools, a timeout and a missing Tempo each give a plain sentence', async () => {
  assert.match((await tempoSetup({ ok: true, isError: true, text: 'Unknown tool: start_timer' }).apps.call('tempo', 'start', { id: 'p', name: 'n' })).error, /too old/)
  assert.match((await tempoSetup({ ok: false, error: 'rejected' }).apps.call('tempo', 'stop')).error, /too old/)
  assert.match((await tempoSetup({ ok: false, error: 'timeout' }).apps.call('tempo', 'stop')).error, /did not answer/)
  const none = createApps({ env: { USERPROFILE: tmpdir(), LOCALAPPDATA: join(tmpdir(), 'nowhere-xyz') }, userData: tmpdir(), shell: {}, callTool: async () => { throw new Error('should not run') } })
  assert.match((await none.call('tempo', 'stop')).error, /not found/)
})
test('the Tempo card offers Open and the timer box only when Tempo is installed', async () => {
  const { apps } = tempoSetup({ ok: true })
  const tempo = (await apps.state()).find(a => a.id === 'tempo')
  assert.equal(tempo.track, true)
  assert.ok(tempo.actions.some(a => a.id === 'open'))
})

test('the AI helper reaches each installed app by its own MCP program, and Frostcap never gets the audio switches', async () => {
  const home = mkdtempSync(join(tmpdir(), 'mcp-'))
  const fs = require('node:fs')
  fs.mkdirSync(join(home, 'Frostcap'), { recursive: true })
  writeFileSync(join(home, 'Frostcap', 'frostcap-mcp.exe'), 'x')
  writeFileSync(join(home, 'Tempo.exe'), 'x')
  const opened = []
  const openSession = async (command, args, options) => { opened.push({ command, args, env: options.env }); return { ok: true, session: {} } }
  const env = { USERPROFILE: home, LOCALAPPDATA: home, TEMPO_EXE: join(home, 'Tempo.exe'), FROSTCAP_MCP_ALLOW_AUDIO: '1', FROSTCAP_MCP_WINDOW_TITLES: '1' }
  const apps = createApps({ env, userData: home, shell: {}, openSession })
  const [tempo, frost] = apps.mcpServers()
  assert.deepEqual([tempo.id, frost.id], ['tempo', 'frostcap'])
  await tempo.open(); await frost.open()
  assert.deepEqual(opened[0].args, ['--mcp'])
  assert.equal(opened[1].command, join(home, 'Frostcap', 'frostcap-mcp.exe'))
  assert.equal('FROSTCAP_MCP_ALLOW_AUDIO' in opened[1].env, false)
  assert.equal('FROSTCAP_MCP_WINDOW_TITLES' in opened[1].env, false)
})
test('with no separate frostcap-mcp.exe, the AI helper runs Frostcap.exe --mcp (built in since Frostcap 0.3.2)', async () => {
  const home = mkdtempSync(join(tmpdir(), 'mcp-'))
  const fs = require('node:fs')
  fs.mkdirSync(join(home, 'Frostcap'), { recursive: true })
  writeFileSync(join(home, 'Frostcap', 'Frostcap.exe'), 'x')
  const opened = []
  const openSession = async (command, args, options) => { opened.push({ command, args, env: options.env }); return { ok: true, session: {} } }
  const apps = createApps({ env: { USERPROFILE: home, LOCALAPPDATA: home, FROSTCAP_MCP_ALLOW_AUDIO: '1' }, userData: home, shell: {}, openSession })
  await apps.mcpServers()[1].open()
  assert.equal(opened[0].command, join(home, 'Frostcap', 'Frostcap.exe'))
  assert.deepEqual(opened[0].args, ['--mcp'])
  assert.equal('FROSTCAP_MCP_ALLOW_AUDIO' in opened[0].env, false)
})
test('an app that is not installed cannot be opened for the AI helper', async () => {
  const home = mkdtempSync(join(tmpdir(), 'mcp-'))
  const apps = createApps({ env: { USERPROFILE: home, LOCALAPPDATA: home }, userData: home, shell: {}, openSession: async () => { throw new Error('should not start') } })
  for (const s of apps.mcpServers()) assert.equal((await s.open()).ok, false)
})
test('a frostcap-mcp.exe in Downloads is never started (a downloaded file is untrusted)', async () => {
  const home = mkdtempSync(join(tmpdir(), 'mcp-'))
  const fs = require('node:fs')
  fs.mkdirSync(join(home, 'Downloads'), { recursive: true })
  writeFileSync(join(home, 'Downloads', 'frostcap-mcp.exe'), 'x')
  const apps = createApps({ env: { USERPROFILE: home, LOCALAPPDATA: join(home, 'none') }, userData: home, shell: {}, openSession: async () => { throw new Error('should not start') } })
  assert.equal((await apps.mcpServers()[1].open()).ok, false)
})
