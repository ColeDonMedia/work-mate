import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
const app = process.argv[2], here = process.argv[3]
const root = join(here, 'e2e-feat3'); rmSync(root, { recursive: true, force: true }); mkdirSync(join(root, 'data'), { recursive: true })
const NAMES = {
  center: [0x83,0x5a,0x83,0x93,0x83,0x5e,0x81,0x5b], head: [0x93,0xaa], leftArm: [0x8d,0xb6,0x98,0x72],
  leftIK: [0x8d,0xb6,0x91,0xab,0x82,0x68,0x82,0x6a], upper: [0x8f,0xe3,0x94,0xbc,0x90,0x67],
}
const q = (axis, a) => { const s = Math.sin(a / 2); const v = [0,0,0,Math.cos(a / 2)]; v[axis] = s; return v }
const frames = []
const add = (n, frame, pos, rot) => frames.push({ n, frame, pos, rot })
for (const f of [0, 15, 30, 45, 60]) {
  const ph = [0, 1, 0, -1, 0][f / 15]
  add('center', f, [0, f === 30 ? 0 : (f === 15 || f === 45 ? 1.5 : 0), 0], [0,0,0,1])
  add('head', f, [0,0,0], q(2, 0.3 * ph))
  add('upper', f, [0,0,0], q(1, 0.35 * ph))
  add('leftArm', f, [0,0,0], q(2, 0.9 * Math.abs(ph)))
  add('leftIK', f, [0, f === 30 ? 3.5 : 0, f === 30 ? 2 : 0], [0,0,0,1])
}
const buf = Buffer.alloc(54 + frames.length * 111)
buf.write('Vocaloid Motion Data 0002', 0, 'ascii'); buf.writeUInt32LE(frames.length, 50)
frames.forEach((fr, i) => { const at = 54 + i * 111; Buffer.from(NAMES[fr.n]).copy(buf, at); buf.writeUInt32LE(fr.frame, at + 15); fr.pos.forEach((v, k) => buf.writeFloatLE(v, at + 19 + k * 4)); fr.rot.forEach((v, k) => buf.writeFloatLE(v, at + 31 + k * 4)) })
const vmd = join(here, 'dance.vmd'); writeFileSync(vmd, buf)
const vrm = join(here, 'box.vrm')
writeFileSync(join(root, 'data', 'settings.json'), JSON.stringify({ characters: [{ path: vrm, bounds: { x: 100, y: 100, width: 330, height: 420 }, zoom: 1 }] }))
const child = spawn(join(app, 'node_modules/electron/dist/electron.exe'), [app, '--user-data-dir=' + join(root, 'data'), '--remote-debugging-port=9351', '--inspect=9352'], { stdio: 'ignore' })
const sleep = ms => new Promise(r => setTimeout(r, ms))
const json = async port => { try { return await (await fetch(`http://127.0.0.1:${port}/json`)).json() } catch { return [] } }
let t = []; for (let i = 0; i < 60 && !t.length; i++) { await sleep(500); t = (await json(9351)).filter(x => x.type === 'page' && x.url.startsWith('mate://app/')) }
await sleep(3000)
const open = async tg => { const ws = new WebSocket(tg.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r)); let n = 0
  return { send: (method, params = {}) => new Promise(r => { const id = ++n; const h = e => { const m = JSON.parse(e.data); if (m.id === id) { ws.removeEventListener('message', h); r(m) } }; ws.addEventListener('message', h); ws.send(JSON.stringify({ id, method, params })) }) } }
const ev = async (c, x) => { const r = (await c.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result; return r?.result?.value ?? r?.exceptionDetails?.exception?.description ?? r?.exceptionDetails?.text }
const main = await open((await json(9352))[0])
const patched = await ev(main, `(() => { const { dialog } = process.mainModule.require('electron'); dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [${JSON.stringify(vmd)}] }); return 'patched' })()`)
const c = await open(t[0])
const out = { patched }
await ev(c, `(() => { const s = document.getElementById('animation'); s.value = 'import'; s.dispatchEvent(new Event('change')) })()`)
await sleep(2500)
out.status = await ev(c, `document.getElementById('status').textContent || '(none)'`)
out.animation = await ev(c, `document.getElementById('animation').selectedOptions[0]?.text`)
for (const [i, ms] of [[0, 0], [1, 1000], [2, 500]]) { await sleep(ms); await c.send('Page.captureScreenshot', {}).then(r => writeFileSync(join(here, `dance-${i}.png`), Buffer.from(r.result.data, 'base64'))) }
console.log(JSON.stringify(out, null, 1))
spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']); process.exit(0)
