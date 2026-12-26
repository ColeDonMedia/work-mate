// The right-click "Parts" list on a real launch: hide a piece, then check the choice survives another model, a change of
// quality and a restart, and that the last piece cannot be hidden.
// args: <app folder> <a new, empty scratch folder> <a .vrm made of two or more pieces> <any other .vrm>
// Ports 9363 (page) and 9364 (Node inspector).
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, copyFileSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const [target, here, partsArg, otherArg] = process.argv.slice(2)
const sleep = ms => new Promise(r => setTimeout(r, ms))
const get = async (p, path) => { try { return await (await fetch(`http://127.0.0.1:${p}${path}`)).json() } catch { return null } }
let failed = false
const check = (name, ok, detail = '') => { failed ||= !ok; console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  [' + detail + ']' : '')) }
mkdirSync(join(here, 'in'), { recursive: true })
const model = join(here, 'in', 'pieces.vrm'); copyFileSync(partsArg, model)
const other = join(here, 'in', 'other.vrm'); copyFileSync(otherArg, other)
const root = join(here, 'profile'); mkdirSync(root)
writeFileSync(join(root, 'settings.json'), JSON.stringify({ library: [model, other], characters: [{ path: model, bounds: { x: 200, y: 150, width: 330, height: 420 }, zoom: 1 }] }))
const settings = () => JSON.parse(readFileSync(join(root, 'settings.json'), 'utf8'))

function connect(url) {
  const ws = new WebSocket(url); let id = 0; const wait = new Map()
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id) } })
  return new Promise(r => ws.addEventListener('open', () => r({ send: (method, params = {}) => new Promise(res => { wait.set(++id, res); ws.send(JSON.stringify({ id, method, params })) }) })))
}
const value = async (target_, expression) => (await target_.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.result?.value

// A file dropped on the window, as the page receives it. It is sent inside the app: the real cursor does not move.
async function dropFile(page, path) {
  for (const type of ['dragEnter', 'dragOver', 'drop']) await page.send('Input.dispatchDragEvent', { type, x: 100, y: 100, data: { items: [], files: [path], dragOperationsMask: 1 } })
}

async function launch() {
  const child = spawn(join(target, 'node_modules', 'electron', 'dist', 'electron.exe'), [target, '--user-data-dir=' + root, '--remote-debugging-port=9363', '--inspect=9364'], { stdio: ['ignore', 'ignore', 'pipe'] })
  let errors = ''
  child.stderr.on('data', data => { errors += data })
  const stop = () => spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'])
  let main = null
  for (const t0 = Date.now(); !main && Date.now() - t0 < 30000;) { await sleep(200); const t = await get(9364, '/json'); if (t?.[0]) main = await connect(t[0].webSocketDebuggerUrl) }
  if (!main) { stop(); throw new Error('The app did not start: ' + errors.slice(-1500)) }
  const mainEval = x => value(main, x)
  for (const t0 = Date.now(); Date.now() - t0 < 30000 && !(await mainEval(`process.mainModule.require('electron').app.isReady()`));) await sleep(200)
  // The native menu is kept instead of shown, so its entries can be read and clicked without a pointer.
  await mainEval(`(() => { const { Menu, BrowserWindow } = process.mainModule.require('electron'); Menu.prototype.popup = function () { globalThis.__menu = this }; BrowserWindow.getAllWindows().forEach(w => w.emit('show')); return 1 })()`)
  let page = null
  for (const t0 = Date.now(); !page && Date.now() - t0 < 20000;) { page = ((await get(9363, '/json')) ?? []).find(x => x.type === 'page' && x.url.includes('index.html')); await sleep(150) }
  const character = await connect(page.webSocketDebuggerUrl)
  await sleep(6000)
  const open = async () => {
    await mainEval(`(globalThis.__menu = null, 1)`)
    await value(character, `(document.querySelector('#stage').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })), 1)`)
    await sleep(800)
  }
  // The Parts entries as [label, ticked], freshly read from the page.
  const parts = async () => { await open(); return JSON.parse(await mainEval(`JSON.stringify(globalThis.__menu?.items.find(i => i.label === 'Parts')?.submenu.items.filter(i => i.type === 'checkbox').map(i => [i.label, i.checked]) ?? [])`)) }
  const click = async (menu, entry) => { await open(); const done = await mainEval(`(() => { const item = globalThis.__menu.items.find(i => i.label === ${JSON.stringify(menu)})?.submenu.items.find(i => i.label === ${JSON.stringify(entry)}); item?.click(); return !!item })()`); await sleep(2500); return done }
  const shot = async name => { const s = await character.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(here, name), Buffer.from(s.result.data, 'base64')) }
  const drop = async path => { await dropFile(character, path); await sleep(7000) }
  return { stop, parts, click, shot, drop }
}

let app = await launch()
try {
  const before = await app.parts()
  check('the menu lists the pieces, all ticked', before.length > 1 && before.every(([, on]) => on), JSON.stringify(before))
  await app.shot('before.png')
  const [first, second] = before.map(([label]) => label)
  await app.click('Parts', first)
  await app.shot('hidden.png')
  const hidden = async () => (await app.parts()).filter(([, on]) => !on).map(([label]) => label)
  check('unticking hides that piece', JSON.stringify(await hidden()) === JSON.stringify([first]))
  check('the choice is saved for this file', (settings().parts?.[model] ?? []).length === 1, JSON.stringify(settings().parts))
  await app.drop(other)
  check('the other model is on screen', settings().characters[0].path === other, settings().characters[0].path)
  await app.drop(model)
  check('it is remembered after another model', JSON.stringify(await hidden()) === JSON.stringify([first]))
  check('quality was changed', await app.click('Quality', 'High (sharpest)'))
  await sleep(4000)
  check('it is remembered after a change of quality', JSON.stringify(await hidden()) === JSON.stringify([first]))
  app.stop(); await sleep(2000); app = await launch()
  check('it is remembered after a restart', JSON.stringify(await hidden()) === JSON.stringify([first]))
  for (const [label, on] of await app.parts()) if (on) await app.click('Parts', label)
  check('the last piece cannot be hidden', (await app.parts()).filter(([, on]) => on).length === 1, second)
  await app.click('Parts', 'Show all parts')
  check('Show all parts brings everything back', (await hidden()).length === 0 && settings().parts[model].length === 0)
} finally {
  app.stop()
}
process.exitCode = failed ? 1 : 0
