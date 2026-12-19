// The "About this model" box on a real launch (an isolated profile).
// args: <app folder or exe> <scratch folder> <model.vrm>
// Ports 9345 (page) and 9346 (Node inspector). About 30 seconds.
//
// What it checks, against the real app (the native menu, the message box and the clipboard are stubbed, so nothing is shown
// and the person's own clipboard is never touched):
//   - the right-click menu lists "About this model…" for a .vrm character;
//   - picking it opens one message box with the model's title, its author and license lines, and the Copy details / Close buttons;
//   - Close copies nothing and shows no note; Copy details copies the title and every line, and the page says "Model details copied."
//     in its status line, which disappears again by itself;
//   - the box is for this window's own model only (a second pick asks for the file again, nothing is cached).
// Not covered: how Windows draws the box, a physical click on the real buttons, a model with no VRM details (unit-tested), and Live2D.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs'
import { join } from 'node:path'

const [target, here, modelArg] = process.argv.slice(2)
if (!target || !here || !modelArg) { console.error('usage: node test/e2e/about-model.mjs <app folder or exe> <scratch folder> <model.vrm>'); process.exit(2) }
const model = realpathSync(modelArg)
const port = 9345, inspectPort = 9346
const sleep = ms => new Promise(r => setTimeout(r, ms))
const launcher = target.toLowerCase().endsWith('.exe') ? [target, []] : [join(target, 'node_modules', 'electron', 'dist', 'electron.exe'), [target]]

const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  [' + detail + ']' : '')) }
const get = async (p, path) => { try { return await (await fetch(`http://127.0.0.1:${p}${path}`)).json() } catch { return null } }
const waitFor = async (test, ms = 15000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms;) { const v = await test(); if (v) return v; await sleep(80) }
  return null
}

function connect(url) {
  const ws = new WebSocket(url)
  const ready = new Promise(r => ws.addEventListener('open', r))
  let id = 0; const wait = new Map()
  ws.addEventListener('message', e => {
    const m = JSON.parse(e.data)
    if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id) }
  })
  return ready.then(() => ({ send: (method, params = {}) => new Promise(r => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })) }) }))
}

const root = join(here, 'e2e-about-model')
rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true })
writeFileSync(join(root, 'settings.json'), JSON.stringify({ characters: [{ path: model, bounds: { x: 200, y: 150, width: 330, height: 420 }, zoom: 1, prefs: { motion: false } }] }))
const child = spawn(launcher[0], [...launcher[1], '--user-data-dir=' + root, '--remote-debugging-port=' + port, '--inspect=' + inspectPort], { stdio: 'ignore' })
const stop = () => spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'])

try {
  let main = null
  for (const t0 = Date.now(); !main && Date.now() - t0 < 30000;) {
    await sleep(150)
    const targets = await get(inspectPort, '/json')
    if (targets?.[0]) main = await connect(targets[0].webSocketDebuggerUrl)
  }
  if (!main) throw new Error('no inspector')
  const mainEval = async expression => {
    const r = await main.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.result?.exceptionDetails) throw new Error('main: ' + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text))
    return r.result?.result?.value
  }
  // Nothing is shown and nothing is copied: the menu, the message box and the clipboard write are replaced and their calls recorded.
  await mainEval(`(() => {
    const { Menu, dialog, clipboard } = process.mainModule.require('electron')
    globalThis.__probe = { menu: null, boxes: [], copied: [], answer: 0 }
    Menu.prototype.popup = function () { __probe.menu = this }
    dialog.showMessageBox = async (...args) => { const options = args[args.length - 1]; __probe.boxes.push(options); return { response: __probe.answer } }
    clipboard.writeText = text => { __probe.copied.push(text) }
    return 'ok'
  })()`)

  let page = null
  for (const t0 = Date.now(); !page && Date.now() - t0 < 30000;) {
    await sleep(150)
    const entry = ((await get(port, '/json')) ?? []).find(x => x.type === 'page' && x.url.startsWith('mate://app/'))
    if (entry) {
      const cdp = await connect(entry.webSocketDebuggerUrl)
      await cdp.send('Runtime.enable')
      page = { cdp, ev: async x => { const r = await cdp.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); return r.result?.exceptionDetails ? 'EXC ' + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text) : r.result?.result?.value } }
    }
  }
  if (!page) throw new Error('no window')
  const loaded = await waitFor(() => page.ev(`!!document.querySelector('#stage canvas') && !document.getElementById('animation').disabled`))
  check('the character loads', loaded)

  const statusText = () => page.ev(`(() => { const s = document.getElementById('status'); return s.hidden ? '' : s.textContent })()`)
  const rightClick = () => page.ev(`(() => { document.getElementById('stage').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 160, clientY: 200 })); return true })()`)
  const pickAbout = async () => {
    await mainEval(`(() => { __probe.menu = null; return true })()`)
    await rightClick()
    await waitFor(() => mainEval(`!!__probe.menu`), 5000)
    return mainEval(`(() => { const item = __probe.menu?.items.find(i => i.label === 'About this model…'); if (!item) return false; item.click(); return true })()`)
  }

  // 1. Close
  await mainEval(`(__probe.answer = 1, true)`)
  check('the right-click menu lists "About this model…" for a .vrm character', await pickAbout())
  const opened = await waitFor(() => mainEval(`__probe.boxes.length`))
  const box = await mainEval(`__probe.boxes[0] ?? null`)
  check('one message box opens', opened === 1 && box, 'boxes ' + opened)
  check('it is titled "About this model" and names the model', box?.title === 'About this model' && box?.message === 'Test Box Person', JSON.stringify(box?.message))
  check('it also lists what the model has (faces, bones, hair chains)', /What this model has\nFaces: \d+ of 11 common ones/.test(box?.detail ?? '') && /Body bones: \d+/.test(box?.detail ?? ''), JSON.stringify(box?.detail?.slice(-160)))
  check('it lists the author and the license as the file states them', /Author: Work Mate tests/.test(box?.detail ?? '') && /License: https:\/\/vrm\.dev\/licenses\/1\.0\//.test(box?.detail ?? ''), JSON.stringify(box?.detail?.split('\n').slice(0, 3)))
  check('its buttons are Copy details and Close, and Enter or Esc means Close', JSON.stringify(box?.buttons) === '["Copy details","Close"]' && box?.defaultId === 1 && box?.cancelId === 1)
  await sleep(400)
  check('Close copies nothing', (await mainEval(`__probe.copied.length`)) === 0)
  check('Close shows no note in the window', (await statusText()) === '', JSON.stringify(await statusText()))

  // 2. Copy details
  await mainEval(`(__probe.answer = 0, true)`)
  check('a second pick opens the box again', await pickAbout())
  const second = await waitFor(async () => (await mainEval(`__probe.boxes.length`)) === 2 && (await mainEval(`__probe.copied.length`)) === 1)
  check('Copy details writes one text to the clipboard', second)
  const copied = await mainEval(`__probe.copied[0] ?? ''`)
  const sent = await mainEval(`__probe.boxes[1]`)
  check('the copied text is the title followed by every line of the box', copied === sent.message + '\n' + sent.detail && copied.startsWith('Test Box Person\nAuthor: '), JSON.stringify(copied.slice(0, 60)))
  const note = await waitFor(async () => (await statusText()) === 'Model details copied.', 3000)
  check('the window says "Model details copied."', note, JSON.stringify(await statusText()))
  const gone = await waitFor(async () => (await statusText()) === '', 8000)
  check('the note goes away by itself', gone, JSON.stringify(await statusText()))
} finally {
  stop()
}

const failed = results.filter(result => !result.ok)
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' passed')
for (const failure of failed) console.log('FAILED: ' + failure.name + (failure.detail ? '  [' + failure.detail + ']' : ''))
process.exit(failed.length ? 1 : 0)
