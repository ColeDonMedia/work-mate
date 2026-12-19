// Checks the "quick wins" on the packaged app: version text, no duplicate Neutral, wheel zoom only over the
// character, and Hide all / Show all through the real global shortcut (Ctrl+Shift+F9, sent with keybd_event).
// args: exe, scratch folder, path to a VRM that has a neutral expression preset
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
const [exe, here, model] = process.argv.slice(2)
const port = 9381, inspect = 9382
const root = join(here, 'e2e-quick'); rmSync(root, { recursive: true, force: true }); mkdirSync(join(root, 'data'), { recursive: true })
writeFileSync(join(root, 'data', 'settings.json'), JSON.stringify({ characters: [{ path: model, bounds: { x: 80, y: 100, width: 420, height: 520 }, zoom: 1 }] }))
const sleep = ms => new Promise(r => setTimeout(r, ms))
const child = spawn(exe, ['--user-data-dir=' + join(root, 'data'), '--remote-debugging-port=' + port, '--inspect=' + inspect], { stdio: 'ignore' })
const get = async (p, path) => (await fetch(`http://127.0.0.1:${p}${path}`)).json()
const connect = async url => {
  const ws = new WebSocket(url); await new Promise(r => ws.addEventListener('open', r))
  let id = 0; const wait = new Map()
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id) } })
  return { send: (method, params = {}) => new Promise(r => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })) }), close: () => ws.close() }
}
const out = {}
try {
  let page
  for (let i = 0; i < 60 && !page; i++) { await sleep(500); try { page = (await get(port, '/json')).find(x => x.type === 'page' && x.url.startsWith('mate://app/')) } catch {} }
  const c = await connect(page.webSocketDebuggerUrl)
  const ev = async x => { const r = await c.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); return r.result?.exceptionDetails ? 'EXC ' + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text) : r.result?.result?.value }
  for (let i = 0; i < 80; i++) { if (await ev(`document.getElementById('shell').classList.contains('has-avatar')`) === true) break; await sleep(500) }
  await sleep(500)
  out.version = await ev(`document.getElementById('version').textContent`)
  out.expressionOptions = await ev(`[...document.querySelectorAll('#expression option')].map(o => o.textContent)`)
  out.neutralCount = (out.expressionOptions ?? []).filter(x => /^neutral$/i.test(x)).length

  // Wheel: over the toolbar (a control) must not zoom; over the character it must.
  const zoomNow = () => ev(`document.getElementById('zoom').value`)
  const wheel = async (x, y) => { await c.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: -120 }); await sleep(200) }
  const rect = await ev(`(() => { const r = document.getElementById('open').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, innerWidth, innerHeight] })()`)
  out.zoomBefore = await zoomNow()
  await wheel(rect[0], rect[1])
  out.zoomAfterWheelOverButton = await zoomNow()
  await wheel(rect[2] / 2, rect[3] / 2)
  out.zoomAfterWheelOverCharacter = await zoomNow()

  // Hide all / Show all through the real shortcut.
  const targets = await get(inspect, '/json')
  const main = await connect(targets[0].webSocketDebuggerUrl)
  const mev = async x => (await main.send('Runtime.evaluate', { expression: x, returnByValue: true })).result?.result?.value
  const visible = () => mev(`process.mainModule.require('electron').BrowserWindow.getAllWindows().map(w => w.isVisible())`)
  const key = () => spawnSync('powershell', ['-NoProfile', '-Command', `Add-Type -Namespace W -Name K -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte b, byte s, uint f, UIntPtr e);'
    foreach ($k in 0x11,0x10,0x78) { [W.K]::keybd_event($k,0,0,[UIntPtr]::Zero) }
    foreach ($k in 0x78,0x10,0x11) { [W.K]::keybd_event($k,0,2,[UIntPtr]::Zero) }`])
  out.appVersion = await mev(`process.mainModule.require('electron').app.getVersion()`)
  out.visibleBefore = await visible()
  key(); await sleep(800)
  out.visibleAfterHide = await visible()
  out.documentHiddenAfterHide = await ev(`document.hidden`)
  key(); await sleep(800)
  out.visibleAfterShow = await visible()
  out.documentHiddenAfterShow = await ev(`document.hidden`)
  main.close(); c.close()
} catch (error) { out.error = String(error?.stack ?? error) }
spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'])
console.log(JSON.stringify(out, null, 1))
