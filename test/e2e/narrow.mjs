import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
const app = process.argv[2], here = process.argv[3]
const root = join(here, 'e2e-narrow'); rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true })
writeFileSync(join(root, 'settings.json'), JSON.stringify({ characters: [{ path: join(here, 'box.vrm'), bounds: { x: 100, y: 100, width: 290, height: 420 } }],
  reminders: [{ id: 'a', kind: 'timer', message: 'A fairly long timer message to wrap around the row', due: Date.now() + 6000 }, { id: 'b', kind: 'alarm', message: 'Wake up', time: '07:45', days: [1,3] }] }))
const child = spawn(join(app, 'node_modules/electron/dist/electron.exe'), [app, '--user-data-dir=' + root, '--remote-debugging-port=9361'], { stdio: 'ignore' })
const sleep = ms => new Promise(r => setTimeout(r, ms))
let t; for (let i = 0; i < 60 && !t; i++) { await sleep(500); try { t = (await (await fetch('http://127.0.0.1:9361/json')).json()).find(x => x.url.startsWith('mate://app/')) } catch {} }
await sleep(3500)
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r))
let n = 0
const send = (method, params = {}) => new Promise(r => { const id = ++n; const h = e => { const m = JSON.parse(e.data); if (m.id === id) { ws.removeEventListener('message', h); r(m) } }; ws.addEventListener('message', h); ws.send(JSON.stringify({ id, method, params })) })
const ev = async x => (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result?.value
const shot = async name => writeFileSync(join(here, name), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'))
await ev(`document.getElementById('reminders-toggle').click()`); await sleep(500)
console.log(await ev(`JSON.stringify({vw: innerWidth, scrollW: document.documentElement.scrollWidth, over: [...document.querySelectorAll('#shell *')].filter(e => !e.hidden && e.getBoundingClientRect().width && (e.getBoundingClientRect().right > innerWidth + 0.5 || e.getBoundingClientRect().left < -0.5)).map(e => e.tagName + '#' + e.id + '.' + e.className).slice(0, 10)})`))
await ev(`window.dispatchEvent(new Event('x'))`)
await sleep(6500); console.log(await ev(`JSON.stringify([...['#bubble','#reminders'].map(q => { const r = document.querySelector(q).getBoundingClientRect(); return [q, Math.round(r.top), Math.round(r.bottom), document.querySelector(q).hidden] })])`)); await shot('narrow-bubble.png')
spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']); process.exit(0)
