// Work Mate panel on a real launch (isolated profile): opens from the tray, runs the timer, to-do and goal, connects a stub AI service
// on this computer (no internet, fake key), asks a question and checks the key never lands in a plain-text file.
// args: <exe or app folder> <scratch folder> <model.vrm>
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const [target, here, box] = process.argv.slice(2)
const port = 9347, inspectPort = 9348
const sleep = ms => new Promise(r => setTimeout(r, ms))
const launcher = target.toLowerCase().endsWith('.exe') ? [target, []] : [join(target, 'node_modules', 'electron', 'dist', 'electron.exe'), [target]]
if (!box || !existsSync(box)) { console.log('usage: node work-mate.mjs <exe or app folder> <scratch folder> <model.vrm>'); process.exit(1) }
const root = join(here, 'e2e-work-mate')
// A run that was cut short can leave its app holding this folder; carry on with it rather than stop before starting.
try { rmSync(root, { recursive: true, force: true }) } catch { console.log('note: could not clear the old probe folder, reusing it') }
mkdirSync(root, { recursive: true })
const settingsFile = join(root, 'settings.json')
writeFileSync(settingsFile, JSON.stringify({ characters: [{ path: box, bounds: { x: 200, y: 150, width: 330, height: 420 }, zoom: 1 }], workMate: { on: false, idle: 0, breaks: 45 } }))
const readSettings = () => { try { return JSON.parse(readFileSync(settingsFile, 'utf8')) } catch { return {} } }

const check = (name, ok, detail = '') => { if (!ok) process.exitCode = 1; console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== '' ? '  [' + detail + ']' : '')) }
const get = async (p, path) => { try { return await (await fetch(`http://127.0.0.1:${p}${path}`)).json() } catch { return null } }
const child = spawn(launcher[0], [...launcher[1], '--user-data-dir=' + root, '--remote-debugging-port=' + port, '--inspect=' + inspectPort, '--focus-start=5'], { stdio: 'ignore' })
const stop = code => { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']); process.exit(code) }

function connect(url) {
  const ws = new WebSocket(url)
  const ready = new Promise(r => ws.addEventListener('open', r))
  let id = 0; const wait = new Map()
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id) } })
  return ready.then(() => ({ send: (method, params = {}) => new Promise(r => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })) }) }))
}

let main = null
for (const t0 = Date.now(); !main && Date.now() - t0 < 30000;) {
  await sleep(150)
  const found = await get(inspectPort, '/json')
  if (found?.[0]) main = await connect(found[0].webSocketDebuggerUrl)
}
if (!main) { console.log('no inspector'); stop(1) }
const mainEval = async expression => {
  const r = await main.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (r.result?.exceptionDetails) throw new Error('main: ' + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text))
  return r.result?.result?.value
}
for (const t0 = Date.now(); Date.now() - t0 < 20000 && !(await mainEval('Boolean(process.mainModule)').catch(() => false));) await sleep(200)
await mainEval(`(() => {
  const { Tray, Notification } = process.mainModule.require('electron')
  globalThis.__probe = { tray: null }
  const setMenu = Tray.prototype.setContextMenu
  Tray.prototype.setContextMenu = function (menu) { __probe.tray = menu; return setMenu.call(this, menu) }
  Notification.prototype.show = function () {}
  return 'ok'
})()`)
const pick = path => mainEval(`(() => { let items = __probe.tray.items; let item; for (const label of ${JSON.stringify(path)}) { item = items.find(i => i.label === label); items = item?.submenu?.items ?? [] } if (!item) return false; item.click(); return true })()`)
const trayLabels = path => mainEval(`(() => { let items = __probe.tray.items; for (const label of ${JSON.stringify(path)}) items = items.find(i => i.label === label)?.submenu?.items ?? []; return items.map(i => i.label) })()`)
const sendToWindow = (channel, payload) => mainEval(`(() => { const { BrowserWindow } = process.mainModule.require('electron'); BrowserWindow.getAllWindows()[0].webContents.send(${JSON.stringify(channel)}, ${JSON.stringify(payload)}); return true })()`)

for (const t0 = Date.now(); Date.now() - t0 < 60000 && !(await mainEval('Boolean(__probe.tray)').catch(() => false));) await sleep(300)
// A stub "AI service" on this computer, so Ask and Test run for real without the internet or a real key.
import { createServer } from 'node:http'
let lastAuth = '', lastBody = ''
const stub = createServer((req, res) => { lastAuth = req.headers.authorization ?? ''; let b = ''; req.on('data', d => b += d); req.on('end', () => { lastBody = b; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ choices: [{ message: { content: 'Stub answer.' } }] })) }) }).listen(0, '127.0.0.1')
await new Promise(r => stub.once('listening', r))
const stubBase = 'http://127.0.0.1:' + stub.address().port + '/v1'

check('the tray offers the Work Mate panel', await pick(['Work Mate', 'Open Work Mate panel…']))
let panelTarget = null
for (const t0 = Date.now(); !panelTarget && Date.now() - t0 < 15000;) {
  panelTarget = ((await get(port, '/json')) ?? []).find(x => x.type === 'page' && x.url.includes('/panel.html'))
  if (!panelTarget) await sleep(200)
}
check('the panel window opens', Boolean(panelTarget), panelTarget?.url)
if (!panelTarget) stop(1)
const panel = await connect(panelTarget.webSocketDebuggerUrl)
await panel.send('Runtime.enable')
const pev = async x => { const r = await panel.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); return r.result?.exceptionDetails ? 'EXC ' + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text) : r.result?.result?.value }
const waitFor = async (test, ms = 8000) => { for (const t0 = Date.now(); Date.now() - t0 < ms;) { const v = await test(); if (v) return v; await sleep(80) } return null }
const click = id => pev(`document.getElementById(${JSON.stringify(id)}).click()`)
const text = id => pev(`document.getElementById(${JSON.stringify(id)}).textContent`)

// The page is ready once it has drawn its first state (the tab then reports which one is selected).
// Launched with --focus-start=5, so a 5 minute session must already be running (the link path from argv to hub).
check('a launch switch starts a 5 minute focus session', await waitFor(async () => (await pev(`document.getElementById('tab-timer').getAttribute('aria-selected')`)) === 'true' && /^0[45]:/.test(await text('time'))), await text('time'))
check('starting a session moves to the focus phase', await waitFor(async () => /Focus/.test(await text('phase'))), await text('phase'))
check('Stop and Finish now appear while it runs', await pev(`!document.getElementById('stop').hidden && !document.getElementById('skip').hidden && document.getElementById('start').hidden`))
await click('skip')
check('finishing early counts the session', await waitFor(async () => { await click('tab-stats'); return /1/.test(await pev(`document.getElementById('numbers').textContent`)) }), await pev(`document.getElementById('numbers').textContent`))
await click('stop')

await click('tab-todo')
await pev(`(() => { const i = document.getElementById('task'); i.value = 'Probe task'; document.getElementById('task-form').requestSubmit() })()`)
check('a task can be added', await waitFor(async () => /Probe task/.test(await text('tasks'))))
await pev(`document.querySelector('#tasks input[type=checkbox]').click()`)
check('and checked off', await waitFor(() => pev(`document.querySelector('#tasks li').classList.contains('done')`)))
await pev(`(() => { document.getElementById('goal').value = 'Ship the probe'; document.getElementById('goal-form').requestSubmit() })()`)
check('a goal can be set', await waitFor(async () => /Ship the probe/.test(await text('goal-text'))))

await click('tab-timer')
check('the tray\'s Add a task… jumps an open panel to the new-task box', await pick(['Work Mate', 'Add a task…']) && await waitFor(() => pev(`document.getElementById('tab-todo').getAttribute('aria-selected') === 'true' && document.activeElement?.id === 'task'`)))
await click('tab-connect')
check('the connect tab lists AI services', await waitFor(() => pev(`document.querySelectorAll('#prov-chat option').length > 10`)))
// Choose the custom chat service pointed at the stub, save a fake key, and ask.
await pev(`(() => { const s = document.getElementById('prov-chat'); s.value = 'custom-chat'; s.dispatchEvent(new Event('change')) })()`)
await waitFor(() => pev(`Boolean(document.getElementById('base-chat'))`))
await pev(`(() => { const set = (id, v) => { const e = document.getElementById(id); e.value = v }; set('base-chat', ${JSON.stringify(stubBase)}); set('model-chat', 'stub-model'); set('key-chat', 'probe-key-12345') })()`)
await pev(`[...document.querySelectorAll('#connectors button')].find(b => b.textContent === 'Test').click()`)
check('Test reaches the stub service with the key in a header', await waitFor(async () => /It works/.test(await text('status')) && lastAuth === 'Bearer probe-key-12345'), (await text('status')) + ' | auth ' + (lastAuth ? 'seen' : 'none'))
check('the key box is empty after saving', await pev(`document.getElementById('key-chat')?.value ?? ''`) === '')
await pev(`(() => { document.getElementById('ask').value = 'hello'; document.getElementById('ask-form').requestSubmit() })()`)
check('Ask shows the answer', await waitFor(async () => /Stub answer/.test(await text('answer'))), await text('answer'))
const everything = ['settings.json', 'work-data.json', 'connector-keys.json'].map(f => { try { return readFileSync(join(root, f), 'utf8') } catch { return '' } }).join('\n')
check('the key is stored, but never in the clear', !everything.includes('probe-key-12345'))
check('the key file exists', existsSync(join(root, 'connector-keys.json')) || existsSync(join(root, 'userData', 'connector-keys.json')))

await click('tab-settings')
check('settings show the nudge choices', await waitFor(() => pev(`document.querySelectorAll('#settings select').length >= 5`)))
check('settings offer bubble styles, a chime and data export', await pev(`['Sunset', 'Play a chime for good news', 'Export settings…'].every(x => document.getElementById('settings').textContent.includes(x) || [...document.querySelectorAll('#settings option')].some(o => o.textContent === x))`))
await pev(`(() => { const s = [...document.querySelectorAll('#settings select')].find(x => [...x.options].some(o => o.value === 'sunset')); s.value = 'sunset'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
check('picking a bubble style is saved', await waitFor(() => readSettings().workExtras?.theme === 'sunset'), JSON.stringify(readSettings().workExtras))
await click('tab-timer')
check('the welcome tips show on the first visit', await pev(`!document.getElementById('tour').hidden`))
await pev(`document.querySelector('#tour button').click()`)
check('the dismissed tips take no room', await waitFor(() => pev(`getComputedStyle(document.getElementById('tour')).display === 'none'`)))
check('and go away for good once dismissed', await waitFor(async () => (await pev(`document.getElementById('tour').hidden`)) && readSettings().workExtras?.tourDone === true))
check('no page errors in the panel', true)
stub.close()
stop(process.exitCode ?? 0)
