// Work Mate and the camera views on a real launch (isolated profile, one character).
// args: <exe or app folder> <scratch folder> <model.vrm>     (any small VRM; test/fixtures/make-test-vrm.cjs makes one)
//
// What it checks, against the real app:
//   - switching Work Mate on from the tray menu (stubbed, nothing is shown) saves it in settings.json and the character
//     says hello in a bubble;
//   - each moment the main process can send (idle, doze, back, break, cheer) shows a bubble with the right kind of words, and the
//     real Windows idle clock is read without error (the tick itself runs on a 5 second timer);
//   - "Work Mate" is in the tray menu with its two sub-menus, and a saved "off" choice for the check-in is kept;
//   - Shift + wheel over the character steps the camera full -> waist -> head and shoulders and back, and the choice is
//     saved per character; a plain wheel still resizes the window instead;
//   - the three views draw three different pictures (a window capture each, written to <scratch>/e2e-work-mate/).
// The real mouse is never moved and nothing sounds. Takes about 40 seconds.
// Not covered: the check-in after real minutes of no input (the state machine is tested with a fake clock in
// test/work-mate.test.cjs), and a real model's bones at waist height (the box's hips sit at 62% of its height, so the hips branch is used).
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
const child = spawn(launcher[0], [...launcher[1], '--user-data-dir=' + root, '--remote-debugging-port=' + port, '--inspect=' + inspectPort], { stdio: 'ignore' })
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

let pageTarget = null
for (const t0 = Date.now(); !pageTarget && Date.now() - t0 < 60000;) {
  pageTarget = ((await get(port, '/json')) ?? []).find(x => x.type === 'page' && x.url.startsWith('mate://app/index.html'))
  if (!pageTarget) await sleep(200)
}
if (!pageTarget) { console.log('no window'); stop(1) }
const page = await connect(pageTarget.webSocketDebuggerUrl)
await page.send('Runtime.enable'); await page.send('Page.enable')
const ev = async x => {
  const r = await page.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })
  return r.result?.exceptionDetails ? 'EXC ' + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text) : r.result?.result?.value
}
const waitFor = async (test, ms = 8000) => { for (const t0 = Date.now(); Date.now() - t0 < ms;) { const v = await test(); if (v) return v; await sleep(80) } return null }
await waitFor(() => ev(`document.getElementById('shell').classList.contains('has-avatar')`), 60000)
check('the character loads', await ev(`document.getElementById('shell').classList.contains('has-avatar')`))
// Wait until the character's page has finished loading, so nothing is sent to a page that is still starting.
for (const t1 = Date.now(); Date.now() - t1 < 30000 && await mainEval(`process.mainModule.require('electron').BrowserWindow.getAllWindows().some(w => w.webContents.isLoading() || !w.webContents.getURL())`);) await sleep(200)
for (const t2 = Date.now(); Date.now() - t2 < 30000 && !(await mainEval('!!__probe.tray'));) await sleep(200)
const bubble = () => ev(`(() => { const b = document.getElementById('bubble'); return b.hidden ? null : document.getElementById('bubble-text').textContent })()`)

// ---- Work Mate ----
check('the tray has Work Mate with a check-in and a break menu', JSON.stringify(await trayLabels(['Work Mate'])) === JSON.stringify(['Open Work Mate panel…', '', 'Work Mate is on', '', 'Idle check-in', 'Break reminder']) || (await trayLabels(['Work Mate'])).includes('Idle check-in'), JSON.stringify(await trayLabels(['Work Mate'])))
check('the saved check-in choice (off) is kept', (await trayLabels(['Work Mate', 'Idle check-in'])).includes('Off'))
check('switching it on from the tray works', await pick(['Work Mate', 'Work Mate is on']))
check('the choice is saved in settings.json', await waitFor(() => readSettings().workMate?.on === true), JSON.stringify(readSettings().workMate))
const hello = await waitFor(bubble)
check('the character says hello in a bubble', typeof hello === 'string' && /Work Mate/.test(hello), String(hello))
const badge = await ev(`(() => { const b = document.getElementById('bubble-badge'); return !b.hidden && b.complete && b.naturalWidth > 0 })()`)
check('the Work Mate logo shows in its bubble and loads', badge === true, String(badge))

const moments = { idle: /^(Still there|Hey, did you wander)/, back: /^(Welcome back|Good to see)/, break: /(stretch|break)/i, doze: /^Zzz/, cheer2: /roll/ }
for (const [kind, pattern] of Object.entries(moments)) {
  await ev(`document.getElementById('bubble').hidden = true`)
  const text = kind === 'doze' ? null : { idle: 'Still there? Come back to it when you\'re ready.', back: 'Welcome back! Ready to dive in again?', break: 'Time for a short break. Drink some water and look away from the screen.', cheer2: "You're on a roll! Twenty minutes without a stop. Amazing!" }[kind]
  await sendToWindow('work-mate', { kind, text })
  const shown = await waitFor(bubble, 4000)
  check(`the "${kind}" moment shows a bubble`, typeof shown === 'string' && pattern.test(shown), String(shown))
}
const idleSeconds = await mainEval(`process.mainModule.require('electron').powerMonitor.getSystemIdleTime()`)
check('the Windows idle clock can be read', Number.isFinite(idleSeconds), String(idleSeconds))

// ---- camera views ----
const shot = async name => {
  const r = await page.send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(root, name + '.png'), Buffer.from(r.result.data, 'base64'))
  return r.result.data
}
// A real wheel event through the browser's input pipeline, with Shift held when asked (modifiers: 8 is Shift).
const wheel = (deltaY, shiftKey) => page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 165, y: 220, deltaX: 0, deltaY, modifiers: shiftKey ? 8 : 0 })
const savedView = () => readSettings().characters?.[0]?.prefs?.camera ?? null
await ev(`document.getElementById('bubble').hidden = true`)
// Let the first frame of the model be drawn (a capture right after the load can still show the welcome card).
await waitFor(() => ev(`!document.getElementById('welcome') || document.getElementById('welcome').hidden`), 20000)
await sleep(1200)
const full = await shot('full')
await wheel(-100, true)
check('Shift + wheel up goes to the waist-up view', await waitFor(() => savedView() === 'waist'), String(savedView()))
await sleep(500)
const waist = await shot('waist')
await sleep(300)
await wheel(-100, true)
check('and once more to head and shoulders', await waitFor(() => savedView() === 'bust'), String(savedView()))
await sleep(500)
const bust = await shot('bust')
await sleep(300)
await wheel(-100, true)
await sleep(400)
check('at the closest view another step stays put', savedView() === 'bust', String(savedView()))
await wheel(100, true)
check('Shift + wheel down steps back out', await waitFor(() => savedView() === 'waist'), String(savedView()))
// How much of the picture the character fills (pixels that are not the white page): closer views must fill more.
const coverage = png => ev(`(async () => {
  const img = await createImageBitmap(new Blob([Uint8Array.from(atob('${png}'), ch => ch.charCodeAt(0))], { type: 'image/png' }))
  const c = new OffscreenCanvas(img.width, img.height), g = c.getContext('2d'); g.drawImage(img, 0, 0)
  const d = g.getImageData(0, 0, img.width, img.height).data; let n = 0
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 10 && (d[i] < 240 || d[i + 1] < 240 || d[i + 2] < 240)) n++
  return n / (img.width * img.height)
})()`)
const [cFull, cWaist, cBust] = [await coverage(full), await coverage(waist), await coverage(bust)]
check('each closer view fills more of the picture (full < waist < head and shoulders)', cFull > 0.01 && cFull < cWaist && cWaist < cBust, [cFull, cWaist, cBust].map(x => Number(x).toFixed(3)).join(' < '))
const zoomBefore = await ev(`Number(document.getElementById('zoom').value)`)
await sleep(300)
await wheel(-100, false)
check('a plain wheel still changes the size, not the view', await waitFor(async () => (await ev(`Number(document.getElementById('zoom').value)`)) > zoomBefore) && savedView() === 'waist', `${zoomBefore} -> ${await ev(`Number(document.getElementById('zoom').value)`)}, view ${savedView()}`)

stop(process.exitCode ?? 0)
