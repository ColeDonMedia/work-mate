// Crash recovery and the error log on a real launch (isolated profile, two characters).
// args: <exe or app folder> <scratch folder> <model.vrm>     (any small VRM; test/fixtures/make-test-vrm.cjs makes one)
//
// What it checks, against the real app:
//   - start-up writes logs/error.log; page errors (console.error, a thrown error, a rejected promise) and main-process
//     errors (a thrown error, a rejected promise) are logged and the app keeps running; the home folder never appears;
//   - a real renderer crash (DevTools "Page.crash") in the LEFT window: it is logged with the model's file name, the
//     window reloads to the welcome card (not to the model that crashed), says so in a notice, the saved model is
//     forgotten, the RIGHT window is untouched, and nothing reloads in a loop;
//   - the recovered window still works: the Open button (native dialog stubbed) loads the model again;
//   - three more crashes inside a minute: two more reloads, then the window is closed instead of reloaded again, the
//     other window and the app live on, and settings.json keeps one character;
//   - the tray has "Show error log" and it reveals the log file (the shell calls are stubbed, nothing opens).
// The real mouse is never moved. Numbers and text only. Takes about a minute.
// Not covered: a crash caused by a real broken model (the crash is injected), and a GPU process crash.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import os from 'node:os'

const [target, here, box] = process.argv.slice(2)
const port = 9391, inspectPort = 9392
const sleep = ms => new Promise(r => setTimeout(r, ms))
const launcher = target.toLowerCase().endsWith('.exe') ? [target, []] : [join(target, 'node_modules', 'electron', 'dist', 'electron.exe'), [target]]
if (!box || !existsSync(box)) { console.log('usage: node crash-recovery.mjs <exe or app folder> <scratch folder> <model.vrm>'); process.exit(1) }
const root = join(here, 'e2e-crash'); rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true })
const LEFT = { x: 150, y: 150, width: 330, height: 420 }, RIGHT = { x: 700, y: 150, width: 330, height: 420 }
const settingsFile = join(root, 'settings.json'), logFile = join(root, 'logs', 'error.log')
writeFileSync(settingsFile, JSON.stringify({ characters: [{ path: box, bounds: LEFT, zoom: 1 }, { path: box, bounds: RIGHT, zoom: 1 }] }))
// The app saves native paths (backslashes); the seed used forward slashes. Compare them in one form.
const samePath = (a, b) => typeof a === 'string' && typeof b === 'string' && a.replaceAll('\\', '/').toLowerCase() === b.replaceAll('\\', '/').toLowerCase()
const readSettings = () => { try { return JSON.parse(readFileSync(settingsFile, 'utf8')) } catch { return {} } }
const readLog = () => { try { return readFileSync(logFile, 'utf8').split('\n').filter(Boolean) } catch { return [] } }
const logCount = kind => readLog().filter(line => line.split(' ')[1] === kind).length

const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== '' ? '  [' + detail + ']' : '')) }
const get = async (p, path) => { try { return await (await fetch(`http://127.0.0.1:${p}${path}`)).json() } catch { return null } }
const child = spawn(launcher[0], [...launcher[1], '--user-data-dir=' + root, '--remote-debugging-port=' + port, '--inspect=' + inspectPort], { stdio: 'ignore' })
const stop = code => { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']); process.exit(code) }

function connect(url) {
  const ws = new WebSocket(url)
  const ready = new Promise(r => ws.addEventListener('open', r))
  let id = 0; const wait = new Map(); const events = []
  ws.addEventListener('message', e => {
    const m = JSON.parse(e.data)
    if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id) } else if (!m.id) events.push(m)
  })
  return ready.then(() => ({
    events,
    close: () => ws.close(),
    send: (method, params = {}) => new Promise(r => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })) }),
  }))
}
const waitFor = async (test, ms = 8000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms;) { const v = await test(); if (v) return v; await sleep(80) }
  return null
}

// ---- main process (Node inspector) ----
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
await mainEval(`(() => {
  const electron = process.mainModule.require('electron')
  const { Tray, dialog, shell } = electron
  globalThis.__probe = { tray: null, revealed: [], opened: [] }
  const setMenu = Tray.prototype.setContextMenu
  Tray.prototype.setContextMenu = function (menu) { __probe.tray = menu; return setMenu.call(this, menu) }
  shell.showItemInFolder = file => { __probe.revealed.push(file) }
  shell.openPath = async path => { __probe.opened.push(path); return '' }
  // The Open button asks for a file: answer with the test model instead of showing a dialog.
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [${JSON.stringify(box)}] })
  return 'ok'
})()`)
const windowCount = () => mainEval(`process.mainModule.require('electron').BrowserWindow.getAllWindows().length`)

// ---- the page of the window near an x position (reconnects after a reload; the old connection dies with the crash) ----
const pageNear = async x => {
  for (const t of ((await get(port, '/json')) ?? []).filter(item => item.type === 'page' && item.url.startsWith('mate://app/'))) {
    const client = await connect(t.webSocketDebuggerUrl)
    const ev = async expression => {
      const r = await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
      if (r.error) return 'ERR ' + JSON.stringify(r.error)
      return r.result?.exceptionDetails ? 'EXC ' + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text) : r.result?.result?.value
    }
    const screenX = await ev('window.screenX')
    if (typeof screenX === 'number' && Math.abs(screenX - x) < 40) return { client, ev, id: t.id }
    client.close()
  }
  return null
}
const open = async x => {
  const page = await waitFor(() => pageNear(x), 30000)
  if (page) { await page.client.send('Runtime.enable'); await page.client.send('Log.enable') }
  return page
}
const hasAvatar = p => p.ev(`document.getElementById('shell').classList.contains('has-avatar')`)
const welcomeShown = p => p.ev(`!document.getElementById('welcome').hidden && !document.getElementById('shell').classList.contains('has-avatar')`)
const bubbleText = p => p.ev(`(() => { const b = document.getElementById('bubble'); return b.hidden ? '' : b.textContent })()`)

let left = await open(LEFT.x), right = await open(RIGHT.x)
if (!left || !right) { console.log('expected two windows'); stop(1) }
for (const p of [left, right]) await waitFor(() => hasAvatar(p), 60000)
check('both characters load', (await hasAvatar(left)) && (await hasAvatar(right)))
const rightId = right.id

// ---- the log exists after start-up ----
const startLine = readLog()[0] ?? ''
check('start-up wrote the first line of logs/error.log', /Z start Work Mate \S+, Electron \d+\./.test(startLine), startLine)

// ---- errors in the page and in the main process are logged, and the app carries on ----
await right.ev(`console.error('probe-console-error'); setTimeout(() => { throw new Error('probe-page-throw') }, 0); setTimeout(() => Promise.reject(new Error('probe-page-reject')), 0); 1`)
await mainEval(`setTimeout(() => { throw new Error('probe-main-throw') }, 0); Promise.reject(new Error('probe-main-reject')); 1`)
const logged = await waitFor(() => { const all = readLog().join('\n'); return ['probe-console-error', 'probe-page-throw', 'probe-page-reject', 'probe-main-throw', 'probe-main-reject'].every(w => all.includes(w)) && all }, 8000)
check('a console error, a thrown error and a rejected promise in the page are logged', logged && ['probe-console-error', 'probe-page-throw', 'probe-page-reject'].every(w => readLog().some(l => l.includes(' page-error ') && l.includes(w))))
check('a thrown error and a rejected promise in the main process are logged', logged && readLog().some(l => l.includes(' main-exception ') && l.includes('probe-main-throw')) && readLog().some(l => l.includes(' main-rejection ') && l.includes('probe-main-reject')))
check('the app keeps running after a main-process error (no dialog, no exit)', (await mainEval('1 + 1')) === 2 && (await windowCount()) === 2)

// ---- the tray entry ----
// The tray menu is built at start-up, perhaps before the stub above existed; hiding and showing a window rebuilds it.
await mainEval(`(() => { const w = process.mainModule.require('electron').BrowserWindow.getAllWindows()[0]; w.hide(); w.show(); return 1 })()`)
await waitFor(() => mainEval('!!__probe.tray'), 4000)
const trayLabels = await mainEval(`__probe.tray ? __probe.tray.items.map(i => i.label) : null`)
check('the tray menu has "Show error log"', trayLabels?.includes('Show error log'), JSON.stringify(trayLabels))
await mainEval(`__probe.tray.items.find(i => i.label === 'Show error log').click()`)
const revealed = await mainEval(`__probe.revealed`)
check('"Show error log" reveals the log file', revealed.length === 1 && revealed[0].toLowerCase() === logFile.replace(/\//g, '\\').toLowerCase(), JSON.stringify(revealed))

// ---- a real crash of the left window's renderer ----
const crashed = () => logCount('renderer-gone')
const crashLeft = async () => {
  const before = crashed()
  left.client.send('Page.crash').catch(() => {})
  const logged = await waitFor(() => crashed() > before, 10000)
  left.client.close()
  return !!logged
}
const reloaded = async () => {
  left = await open(LEFT.x)
  return left && (await waitFor(() => welcomeShown(left), 20000))
}
check('the crash was logged with the model file name', await crashLeft() && /renderer-gone \w+ exit=\S+ model=box\.vrm$/.test(readLog().filter(l => l.includes(' renderer-gone ')).at(-1)), readLog().filter(l => l.includes(' renderer-gone ')).at(-1))
const back = await reloaded()
check('the crashed window reloads to the welcome card, not to the model that crashed', back)
await sleep(1500)
check('and stays there (the model is not opened again)', left && (await welcomeShown(left)) && !(await hasAvatar(left)))
const notice = left ? await waitFor(async () => (await bubbleText(left)).includes('stopped unexpectedly') && (await bubbleText(left)), 6000) : null
check('a notice names the model by file name', notice && notice.includes('box.vrm') && !/[\\/]/.test(notice), notice)
await sleep(4000)
check('one crash gave one reload, not a loop', logCount('renderer-gone') === 1 && (await windowCount()) === 2, 'crashes logged ' + logCount('renderer-gone'))
// A window with no model is not kept in the saved list (characters that never loaded are not remembered), so the
// crashed model is gone from settings.json and only the other window's character is saved.
const savedAfter = await waitFor(() => { const c = readSettings().characters ?? []; return c.length === 1 && c }, 5000)
check('the crashed model is no longer saved, the other window keeps its own', savedAfter && samePath(savedAfter[0].path, box) && Math.abs(savedAfter[0].bounds.x - RIGHT.x) < 40, JSON.stringify(savedAfter?.map(c => [c.bounds.x, !!c.path])))
check('the other window was not touched (same page, still showing its character)', (await hasAvatar(right)) === true && right.id === rightId)

// ---- the recovered window still works ----
await left.ev(`document.getElementById('welcome-open').click()`)
check('the Open button works again in the recovered window', await waitFor(() => hasAvatar(left), 30000))

// ---- crashing again and again ----
let reloads = 0
for (let i = 0; i < 2; i++) {
  if (await crashLeft() && await reloaded()) reloads++
}
check('two more crashes in a minute are each reloaded to the welcome card', reloads === 2, `${reloads} of 2`)
const gone = await crashLeft()
check('the fourth crash in a minute is logged, then the window is closed instead of reloaded', gone && await waitFor(async () => (await windowCount()) === 1 && logCount('renderer-gave-up') === 1, 10000), `windows ${await windowCount()}, gave-up lines ${logCount('renderer-gave-up')}`)
await sleep(2500)
check('nothing reloads after giving up', (await windowCount()) === 1 && logCount('renderer-gone') === 4, `crashes logged ${logCount('renderer-gone')}`)
check('the other window and the app are still running', (await hasAvatar(right)) === true && (await mainEval('1 + 1')) === 2)
const finalSaved = await waitFor(() => { const c = readSettings().characters ?? []; return c.length === 1 && c }, 5000)
check('settings.json keeps the one remaining character', finalSaved && samePath(finalSaved[0].path, box) && Math.abs(finalSaved[0].bounds.x - RIGHT.x) < 40, JSON.stringify(finalSaved?.length))

// ---- the whole log ----
const all = readLog()
const timeLine = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z [\w-]+( |$)/
check('every log line is one timestamped line', all.every(l => timeLine.test(l)), all.find(l => !timeLine.test(l)))
const home = os.homedir()
check('the log never contains the home folder', !all.join('\n').toLowerCase().includes(home.toLowerCase()) && !all.join('\n').toLowerCase().includes(home.replace(/\\/g, '/').toLowerCase()))
check('the log never holds the model\'s folder, only its file name', !all.join('\n').includes(box) && !all.some(l => /model=\S*[\\/]/.test(l)))
const errors = right.client.events.filter(e => e.method === 'Runtime.exceptionThrown').map(e => JSON.stringify(e.params.exceptionDetails))
check('the other window threw only the two errors the probe injected', errors.length >= 1 && errors.every(e => /probe-page-(throw|reject)/.test(e)), errors.join(' | ').slice(0, 300))

const failed = results.filter(r => !r.ok)
console.log(`${results.length - failed.length}/${results.length} passed`)
if (failed.length) console.log('LOG TAIL:\n' + readLog().slice(-12).join('\n'))
stop(failed.length ? 1 : 0)
