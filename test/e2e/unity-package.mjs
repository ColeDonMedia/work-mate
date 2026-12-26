// A Unity package added to the gallery becomes a VRM on its own, using Unity's bone and material notes, on a real launch.
// The package may also hold a prefab that switches pieces off: name them in a fifth argument ("Leftarm,Rightleg").
// args: <app folder> <a new, empty scratch folder> <a .unitypackage holding one FBX character whose bone names only its
// .meta explains (bones zz00 = hips, zz04 = head), with materials Body (a picture) and Cloth (a blue colour)> <any .vrm>
// Ports 9363 (page) and 9364 (Node inspector).
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, copyFileSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const [target, here, packArg, standIn, offArg] = process.argv.slice(2)
const sleep = ms => new Promise(r => setTimeout(r, ms))
const get = async (p, path) => { try { return await (await fetch(`http://127.0.0.1:${p}${path}`)).json() } catch { return null } }
let failed = false
const check = (name, ok, detail = '') => { failed ||= !ok; console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  [' + detail + ']' : '')) }
mkdirSync(join(here, 'in'), { recursive: true })
const pack = join(here, 'in', 'mia.unitypackage'); copyFileSync(packArg, pack)
const first = join(here, 'in', 'stand-in.vrm'); copyFileSync(standIn, first)
const root = join(here, 'profile'); mkdirSync(root)
writeFileSync(join(root, 'settings.json'), JSON.stringify({ library: [first], characters: [{ path: first, bounds: { x: 200, y: 150, width: 330, height: 420 }, zoom: 1 }] }))
const child = spawn(join(target, 'node_modules', 'electron', 'dist', 'electron.exe'), [target, '--user-data-dir=' + root, '--remote-debugging-port=9363', '--inspect=9364'], { stdio: 'ignore' })

function connect(url) {
  const ws = new WebSocket(url); let id = 0; const wait = new Map()
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id) } })
  return new Promise(r => ws.addEventListener('open', () => r({ send: (method, params = {}) => new Promise(res => { wait.set(++id, res); ws.send(JSON.stringify({ id, method, params })) }) })))
}
// A file dropped on the window, as the page receives it. It is sent inside the app: the real cursor does not move.
async function dropFile(page, path) {
  for (const type of ['dragEnter', 'dragOver', 'drop']) await page.send('Input.dispatchDragEvent', { type, x: 100, y: 100, data: { items: [], files: [path], dragOperationsMask: 1 } })
}
const settings = () => JSON.parse(readFileSync(join(root, 'settings.json'), 'utf8'))

try {
  let main = null
  for (const t0 = Date.now(); !main && Date.now() - t0 < 30000;) { await sleep(200); const t = await get(9364, '/json'); if (t?.[0]) main = await connect(t[0].webSocketDebuggerUrl) }
  const mainEval = async x => (await main.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result?.value
  for (const t0 = Date.now(); Date.now() - t0 < 30000 && !(await mainEval(`process.mainModule.require('electron').app.isReady()`));) await sleep(200)
  await mainEval(`(() => { const { Menu, Tray } = process.mainModule.require('electron'); globalThis.__p = {}; Menu.prototype.popup = function () {}; const s = Tray.prototype.setContextMenu; Tray.prototype.setContextMenu = function (m) { __p.tray = m; return s.call(this, m) }; process.mainModule.require('electron').BrowserWindow.getAllWindows().forEach(w => w.emit('show')); return 1 })()`)
  await sleep(1500)
  await mainEval(`(__p.tray.items.find(i => i.label === 'Show avatar gallery').click(), 1)`)
  let entry = null
  for (const t0 = Date.now(); !entry && Date.now() - t0 < 20000;) { entry = ((await get(9363, '/json')) ?? []).find(x => x.type === 'page' && x.url.includes('shelf.html')); await sleep(150) }
  const cdp = await connect(entry.webSocketDebuggerUrl)
  const ev = async x => (await cdp.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result?.value
  await sleep(4000)

  // Dropped on the character itself (the route with the one-model shortcut), not on the gallery.
  let page = null
  for (const t0 = Date.now(); !page && Date.now() - t0 < 20000;) { page = ((await get(9363, '/json')) ?? []).find(x => x.type === 'page' && x.url.includes('index.html')); await sleep(150) }
  const character = await connect(page.webSocketDebuggerUrl)
  console.log('DROP', JSON.stringify((await character.send('Runtime.evaluate', { expression: `window.mate.openDropped([${JSON.stringify(pack)}])`, returnByValue: true, awaitPromise: true })).result?.result?.value))
  let made = null
  for (const t0 = Date.now(); !made && Date.now() - t0 < 60000;) { await sleep(500); made = Object.values(settings().converted ?? {})[0] }
  check('the package became a VRM with no button pressed', !!made, made ?? await ev(`document.body.innerText.slice(0, 600)`))
  if (made) {
    const bytes = readFileSync(made)
    const json = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString('utf8'))
    const human = json.extensions.VRMC_vrm.humanoid.humanBones
    check("the bones came from Unity's notes", json.nodes[human.hips.node].name === 'zz00' && json.nodes[human.head.node].name === 'zz04', json.nodes[human.hips.node].name)
    const body = json.materials.find(m => m.name === 'Body'), cloth = json.materials.find(m => m.name === 'Cloth')
    check('Body got its picture from the .mat', body?.pbrMetallicRoughness?.baseColorTexture !== undefined, JSON.stringify(body?.pbrMetallicRoughness))
    const blue = cloth?.pbrMetallicRoughness?.baseColorFactor
    check('Cloth got its colour from the .mat', !!blue && blue[2] > blue[0] * 3, JSON.stringify(blue))
    if (offArg) {
      const off = offArg.split(',').sort()
      const marked = json.nodes.filter(n => n.extras?.workMateHidden).map(n => n.name).sort()
      check("the pieces Unity had switched off are marked in the file", JSON.stringify(marked) === JSON.stringify(off), JSON.stringify(marked))
      await mainEval(`(() => { const { Menu } = process.mainModule.require('electron'); Menu.prototype.popup = function () { globalThis.__menu = this }; return 1 })()`)
      await dropFile(character, made)
      await sleep(8000)
      check('the new VRM is on screen', settings().characters[0].path === made, settings().characters[0].path)
      await character.send('Runtime.evaluate', { expression: `document.querySelector('#stage').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))` })
      await sleep(1000)
      const unticked = await mainEval(`JSON.stringify(globalThis.__menu?.items.find(i => i.label === 'Parts')?.submenu.items.filter(i => i.type === 'checkbox' && !i.checked).map(i => i.label).sort() ?? [])`)
      check('they start unticked in the Parts list', unticked === JSON.stringify(off), unticked)
      const seen = await character.send('Page.captureScreenshot', { format: 'png' })
      writeFileSync(join(here, 'character.png'), Buffer.from(seen.result.data, 'base64'))
    }
    await sleep(5000)
    check('the new VRM is in the list', settings().library.includes(made))
    // Portraits of the converted character, for a person to check: green head and arms, blue body and legs.
    await ev(`window.shelf.startPreviews()`)
    await sleep(10000)
  }
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png' })
  writeFileSync(join(here, 'gallery.png'), Buffer.from(shot.result.data, 'base64'))
} finally {
  spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'])
}
process.exitCode = failed ? 1 : 0
