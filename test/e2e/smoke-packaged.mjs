import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
import { join } from 'node:path'

const app = process.argv[2]
const root = join(process.argv[3], 'e2e')
rmSync(root, { recursive: true, force: true })
mkdirSync(join(root, 'data'), { recursive: true })

// 64x64 red PNG
const crcTable = [...Array(256)].map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc = b => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]) }
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(64, 0); ihdr.writeUInt32BE(64, 4); ihdr[8] = 8; ihdr[9] = 2
const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(64 * 3, 0).map((_, i) => (i % 3 === 0 ? 255 : 0))])
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(Array(64).fill(row)))), chunk('IEND', Buffer.alloc(0))])
const avatar = join(root, 'red.png')
writeFileSync(avatar, png)
const settingsPath = join(root, 'data', 'settings.json')
writeFileSync(settingsPath, JSON.stringify({ lastAvatar: avatar, bounds: { x: 200, y: 150, width: 360, height: 440 } }))

const electron = join(app, 'release', 'WorkMate-win32-x64', 'WorkMate.exe')
const args = ['--user-data-dir=' + join(root, 'data'), '--remote-debugging-port=9333']
const child = spawn(electron, args, { stdio: 'ignore' })
const sleep = ms => new Promise(r => setTimeout(r, ms))
const results = {}

let target
for (let i = 0; i < 60 && !target; i++) {
  await sleep(500)
  try { target = (await (await fetch('http://127.0.0.1:9333/json')).json()).find(t => t.url.startsWith('mate://app/')) } catch {}
}
if (!target) { console.log('FAIL: no page'); child.kill(); process.exit(1) }
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise(r => ws.addEventListener('open', r))
let id = 0; const pending = new Map()
ws.addEventListener('message', e => { const m = JSON.parse(e.data); pending.get(m.id)?.(m); pending.delete(m.id) })
const send = (method, params = {}) => new Promise(r => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })) })
const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.result?.value

await sleep(2500)
results.state = await evaluate(`JSON.stringify({
  hasAvatar: document.getElementById('shell').classList.contains('has-avatar'),
  welcomeHidden: document.getElementById('welcome').hidden,
  canvas: document.getElementById('stage').firstChild?.tagName,
  status: document.getElementById('status').textContent,
  win: [screenX, screenY, outerWidth, outerHeight],
})`)

// second instance should exit by itself
const second = spawn(electron, args.slice(0, 1), { stdio: 'ignore' })
results.secondExit = await Promise.race([new Promise(r => second.on('exit', c => r('exited:' + c))), sleep(8000).then(() => 'STILL RUNNING')])
if (results.secondExit === 'STILL RUNNING') second.kill()

import { spawnSync } from 'node:child_process'
console.log(JSON.stringify(results))
const move = (x, y, w, h) => spawnSync('powershell', ['-NoProfile', '-Command',
  `Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr h,int x,int y,int w,int t,bool r);' -Name W -Namespace U; $p=Get-Process -Id ${child.pid}; [U.W]::MoveWindow($p.MainWindowHandle,${x},${y},${w},${h},$true)`], { encoding: 'utf8' }).stdout.trim()
results.move1 = move(321, 123, 400, 500)
await sleep(1500)
results.afterMove = JSON.parse(readFileSync(settingsPath, 'utf8')).bounds
results.move2 = move(111, 99, 350, 450)
await send('Runtime.evaluate', { expression: `window.mate.quit()` })
await new Promise(r => child.on('exit', r))
results.afterClose = JSON.parse(readFileSync(settingsPath, 'utf8'))
console.log(JSON.stringify(results, null, 1))
process.exit(0)
