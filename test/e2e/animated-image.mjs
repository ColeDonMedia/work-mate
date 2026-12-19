// Probe: an animated GIF loads as a character and its frames change over time. Run: node test/e2e/animated-image.mjs . <scratch folder>
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
const app = process.argv[2], here = process.argv[3]
const root = join(here, 'e2e-anim' + Date.now()); rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true })

// A hand-built 2-frame GIF: 2x1 pixels, red then blue, 100 ms each, looping.
function frame(index) {
  const codes = [4, index, index, 5] // clear, two pixels, end (3-bit codes)
  let bits = 0, count = 0; const bytes = []
  for (const c of codes) { bits |= c << count; count += 3; while (count >= 8) { bytes.push(bits & 255); bits >>= 8; count -= 8 } }
  if (count) bytes.push(bits & 255)
  return [0x21, 0xF9, 4, 0, 10, 0, 0, 0, 0x2C, 0, 0, 0, 0, 2, 0, 1, 0, 0, 2, bytes.length, ...bytes, 0]
}
const gif = Buffer.from([...Buffer.from('GIF89a'), 2, 0, 1, 0, 0x80, 0, 0, 255, 0, 0, 0, 0, 255,
  0x21, 0xFF, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0, ...frame(0), ...frame(1), 0x3B])
const file = join(root, 'blink.gif'); writeFileSync(file, gif)
writeFileSync(join(root, 'settings.json'), JSON.stringify({ characters: [{ path: file, bounds: { x: 100, y: 100, width: 290, height: 420 } }] }))

const child = spawn(join(app, 'node_modules/electron/dist/electron.exe'), [app, '--user-data-dir=' + root, '--remote-debugging-port=9362'], { stdio: 'ignore' })
const sleep = ms => new Promise(r => setTimeout(r, ms))
let t; for (let i = 0; i < 60 && !t; i++) { await sleep(500); try { t = (await (await fetch('http://127.0.0.1:9362/json')).json()).find(x => x.url.startsWith('mate://app/')) } catch {} }
await sleep(3500)
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r))
let n = 0
const send = (method, params = {}) => new Promise(r => { const id = ++n; const h = e => { const m = JSON.parse(e.data); if (m.id === id) { ws.removeEventListener('message', h); r(m) } }; ws.addEventListener('message', h); ws.send(JSON.stringify({ id, method, params })) })
const ev = async x => (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result?.value
let ok = 0, fail = 0
const check = (name, pass) => { console.log((pass ? 'ok   ' : 'FAIL ') + name); pass ? ok++ : fail++ }
const colour = () => ev(`(() => { const c = [...document.querySelectorAll('canvas')].find(x => x.width === 2 && x.height === 1); if (!c) return 'none'; const d = c.getContext('2d').getImageData(0, 0, 1, 1).data; return d[0] > 200 ? 'red' : d[2] > 200 ? 'blue' : 'other' })()`)
console.log(await ev(`JSON.stringify({motion: document.getElementById('motion')?.getAttribute('aria-pressed'), hasID: typeof ImageDecoder, st: document.getElementById('status')?.textContent})`))
const seen = new Set()
for (let i = 0; i < 20; i++) { seen.add(await colour()); await sleep(100) }
console.log('colours seen:', [...seen].join(','))
check('the GIF loaded as a 2x1 picture', !seen.has('none') || seen.size > 1)
check('both frames were shown', seen.has('red') && seen.has('blue'))
spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'])
console.log(`${ok} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
