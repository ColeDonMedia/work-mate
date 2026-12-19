// "Make ready to use" on a plain .glb with a human skeleton, on a real launch (an isolated profile).
// args: <app folder> <scratch folder> <a skinned humanoid model, copied here as a plain .glb>
// Ports 9361 (page) and 9362 (Node inspector). Checks the conversion (the button's visibility is not covered here)
// writes a VRM into the app's own folder and adds it to the list, and the original is left alone.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, copyFileSync, writeFileSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
const [target, here, modelArg] = process.argv.slice(2)
const sleep = ms => new Promise(r => setTimeout(r, ms))
const get = async (p, path) => { try { return await (await fetch(`http://127.0.0.1:${p}${path}`)).json() } catch { return null } }
const check = (name, ok, detail = '') => console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  [' + detail + ']' : ''))
rmSync(here, { recursive: true, force: true }); mkdirSync(join(here, 'in'), { recursive: true })
const glb = join(here, 'in', 'plain.glb'); copyFileSync(modelArg, glb)
const before = statSync(glb).size
const root = join(here, 'profile'); mkdirSync(root)
writeFileSync(join(root, 'settings.json'), JSON.stringify({ library: [glb], characters: [{ path: glb, bounds: { x: 200, y: 150, width: 330, height: 420 }, zoom: 1 }] }))
const child = spawn(join(target, 'node_modules', 'electron', 'dist', 'electron.exe'), [target, '--user-data-dir=' + root, '--remote-debugging-port=9361', '--inspect=9362'], { stdio: 'ignore' })
function connect(url) {
  const ws = new WebSocket(url); let id = 0; const wait = new Map()
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id) } })
  return new Promise(r => ws.addEventListener('open', () => r({ send: (method, params = {}) => new Promise(res => { wait.set(++id, res); ws.send(JSON.stringify({ id, method, params })) }) })))
}
try {
  let main = null
  for (const t0 = Date.now(); !main && Date.now() - t0 < 30000;) { await sleep(200); const t = await get(9362, '/json'); if (t?.[0]) main = await connect(t[0].webSocketDebuggerUrl) }
  const mainEval = async x => (await main.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result?.value
  for (const t0 = Date.now(); Date.now() - t0 < 30000 && !(await mainEval(`process.mainModule.require('electron').app.isReady()`));) await sleep(200)
  await mainEval(`(() => { const { Menu, Tray } = process.mainModule.require('electron'); globalThis.__p = {}; Menu.prototype.popup = function () {}; const s = Tray.prototype.setContextMenu; Tray.prototype.setContextMenu = function (m) { __p.tray = m; return s.call(this, m) }; process.mainModule.require('electron').BrowserWindow.getAllWindows().forEach(w => w.emit('show')); return 1 })()`)
  await sleep(1500)
  await mainEval(`(__p.tray.items.find(i => i.label === 'Show avatar gallery').click(), 1)`)
  let entry = null
  for (const t0 = Date.now(); !entry && Date.now() - t0 < 20000;) { entry = ((await get(9361, '/json')) ?? []).find(x => x.type === 'page' && x.url.includes('shelf.html')); await sleep(150) }
  const cdp = await connect(entry.webSocketDebuggerUrl)
  const ev = async x => (await cdp.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result?.value
  await sleep(4000)
  await mainEval(`(() => { globalThis.__log = []; for (const w of process.mainModule.require('electron').BrowserWindow.getAllWindows()) w.webContents.on('console-message', (e, l, m) => __log.push(m)); process.mainModule.require('electron').app.on('web-contents-created', (e, c) => c.on('console-message', (e2, l, m) => __log.push(c.getURL() + ' ' + m))); return 1 })()`)
  let result = await ev(`window.shelf.convert(${JSON.stringify(glb)})`)
  for (let tries = 0; tries < 2 && result?.status === 'failed' && /did not start/.test(result.notice); tries++) { await sleep(3000); result = await ev(`window.shelf.convert(${JSON.stringify(glb)})`) }
  if (result?.status === 'needs') { // names it cannot place are asked of the person: answer with the bone of the same name
    console.log('NEEDS', result.missing.join(), result.bones.filter(n => /head|neck/i.test(n)).join('|'))
    const picks = JSON.stringify(Object.fromEntries(result.missing.map(b => [b, result.bones.find(n => n.toLowerCase() === b.toLowerCase() + ' 1') ?? result.bones.find(n => n.toLowerCase().startsWith(b.toLowerCase())) ?? b])))
    result = await ev(`window.shelf.convert(${JSON.stringify(glb)}, ${picks})`)
    for (let tries = 0; tries < 2 && result?.status === 'failed' && /did not start/.test(result.notice); tries++) { await sleep(3000); result = await ev(`window.shelf.convert(${JSON.stringify(glb)}, ${picks})`) }
  }
  console.log('RESULT', JSON.stringify(result).slice(0, 300))
  if (result?.status === 'failed') console.log('LOG', await mainEval(`JSON.stringify(__log).slice(0, 1500)`))
  check('the conversion is done', result?.status === 'done', result?.status + ' ' + (result?.notice ?? ''))
  if (result?.path) {
    const bytes = readFileSync(result.path)
    check('a VRM file was written into the app folder', result.path.startsWith(root) && bytes.readUInt32LE(0) === 0x46546c67 && bytes.includes('VRMC_vrm'), result.path)
    const json = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString('utf8'))
    check('it has a humanoid with a hips bone', !!json.extensions?.VRMC_vrm?.humanoid?.humanBones?.hips)
    check('it has face shapes', Object.keys(json.extensions?.VRMC_vrm?.expressions?.preset ?? {}).length > 0, Object.keys(json.extensions?.VRMC_vrm?.expressions?.preset ?? {}).join())
    await sleep(800)
    check('the new VRM is in the list', JSON.parse(readFileSync(join(root, 'settings.json'), 'utf8')).library.includes(result.path))
  }
  check('the original file is unchanged', statSync(glb).size === before)
} finally { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']) }
