// The Work Mate panel squeezed to 320 px wide (what 400% zoom on a 1280 px screen gives): on every tab, nothing may spill sideways or sit past the right edge.
// args: <exe or app folder> <scratch folder> <model.vrm>. Uses ports 9361 and 9362.
// args: <exe or app folder> <scratch folder> <model.vrm>
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const [target, here, box] = process.argv.slice(2)
const port = 9361, inspectPort = 9362
const sleep = ms => new Promise(r => setTimeout(r, ms))
const launcher = target.toLowerCase().endsWith('.exe') ? [target, []] : [join(target, 'node_modules', 'electron', 'dist', 'electron.exe'), [target]]
if (!box || !existsSync(box)) { console.log('usage: node work-mate.mjs <exe or app folder> <scratch folder> <model.vrm>'); process.exit(1) }
const root = join(here, 'e2e-panel-narrow')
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

// The page is ready once it has drawn its first state (the tab then reports which one is selected).await waitFor(() => pev(`document.querySelector('[role=tab][aria-selected=true]') !== null`))
// Anything wider than the page, or reaching past its right edge, in the tab that is showing.
const spill = () => pev(`(() => {
  const width = document.documentElement.clientWidth, bad = []
  if (document.documentElement.scrollWidth > width + 1) bad.push('page scrolls sideways: ' + document.documentElement.scrollWidth + ' > ' + width)
  for (const el of document.querySelectorAll('main *, body > *')) {
    if (el.closest('[hidden]') || !el.getClientRects().length) continue
    const r = el.getBoundingClientRect()
    if (r.width > 0 && r.right > width + 1) bad.push((el.id || el.tagName.toLowerCase() + '.' + el.className) + ' right=' + Math.round(r.right))
  }
  return bad.slice(0, 6).join('; ')
})()`)
for (const [label, width] of [['320 px wide', 320]]) {
  await panel.send('Emulation.setDeviceMetricsOverride', { width, height: 640, deviceScaleFactor: 1, mobile: false })
  for (const tabName of ['timer', 'todo', 'stats', 'connect', 'settings']) {
    await click('tab-' + tabName)
    await waitFor(() => pev(`document.getElementById('tab-${tabName}').getAttribute('aria-selected') === 'true'`))
    await sleep(250)
    const bad = await spill()
    check(`${tabName} tab fits at ${label}`, bad === '', bad)
  }
}
stop(process.exitCode ?? 0)
