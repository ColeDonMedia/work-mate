// Same measurement as perf.mjs, but with a model path passed as an argument (a realistic VRM)
// and a wait on the app's own "avatar loaded" marker. Also records what the model exposes
// (expressions, animations, status text) and saves one window capture.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
const exe = process.argv[2], here = process.argv[3], count = Number(process.argv[4] || 1), model = process.argv[5], port = 9375
const root = join(here, 'e2e-perf-real'); rmSync(root, { recursive: true, force: true }); mkdirSync(join(root, 'data'), { recursive: true })
const characters = Array.from({ length: count }, (_, i) => ({ path: model, bounds: { x: 80 + i * 340, y: 100, width: 330, height: 420 }, zoom: 1 }))
writeFileSync(join(root, 'data', 'settings.json'), JSON.stringify({ characters }))
const sleep = ms => new Promise(r => setTimeout(r, ms))
const t0 = Date.now()
const child = spawn(exe, ['--user-data-dir=' + join(root, 'data'), '--remote-debugging-port=' + port], { stdio: 'ignore' })
const pages = async () => { try { return (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter(x => x.type === 'page' && x.url.startsWith('mate://app/')) } catch { return [] } }
let t = []; while (Date.now() - t0 < 30000 && t.length < count) { await sleep(100); t = await pages() }
const firstWindowMs = Date.now() - t0
const open = async tg => { const ws = new WebSocket(tg.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r)); let n = 0
  return { send: (method, params = {}) => new Promise(r => { const id = ++n; const h = e => { const m = JSON.parse(e.data); if (m.id === id) { ws.removeEventListener('message', h); r(m) } }; ws.addEventListener('message', h); ws.send(JSON.stringify({ id, method, params })) }) } }
const ev = async (c, x) => (await c.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result?.value
const conns = []; for (const tg of t) conns.push(await open(tg))
const loaded = c => ev(c, `document.getElementById('shell').classList.contains('has-avatar')`)
const out = { count, modelMB: null, firstWindowMs }
let firstMs = null, allMs = null
while (Date.now() - t0 < 120000 && allMs === null) {
  await sleep(100)
  const states = await Promise.all(conns.map(loaded))
  if (firstMs === null && states.some(Boolean)) firstMs = Date.now() - t0
  if (states.length === count && states.every(Boolean)) allMs = Date.now() - t0
}
out.firstAvatarMs = firstMs; out.allAvatarsMs = allMs
const ps = script => spawnSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).stdout.trim()
const tree = `$all = Get-CimInstance Win32_Process; $ids = @(${child.pid}); $added = $true; while ($added) { $added = $false; foreach ($p in $all) { if ($ids -contains $p.ParentProcessId -and $ids -notcontains $p.ProcessId) { $ids += $p.ProcessId; $added = $true } } }; `
const sample = seconds => JSON.parse(ps(tree + `$a = Get-Process -Id $ids -ErrorAction SilentlyContinue; $cpu0 = ($a | Measure-Object CPU -Sum).Sum; Start-Sleep ${seconds}; $b = Get-Process -Id $ids -ErrorAction SilentlyContinue; $cpu1 = ($b | Measure-Object CPU -Sum).Sum; @{ processes = $b.Count; workingSetMB = [math]::Round(($b | Measure-Object WorkingSet64 -Sum).Sum / 1MB); privateMB = [math]::Round(($b | Measure-Object PrivateMemorySize64 -Sum).Sum / 1MB); cpuPercentOfOneCore = [math]::Round(($cpu1 - $cpu0) / ${seconds} * 100, 1) } | ConvertTo-Json -Compress`))
await sleep(5000)
const c = conns[0]
out.status = await ev(c, `document.getElementById('status').textContent`)
out.animation = await ev(c, `document.getElementById('animation').selectedOptions[0]?.text`)
out.animations = await ev(c, `[...document.getElementById('animation').options].map(o => o.text)`)
out.expressions = await ev(c, `[...document.getElementById('expression').options].map(o => o.text)`)
out.fpsOptions = await ev(c, `[...document.getElementById('fps').options].map(o => o.text)`)
out.fps = await ev(c, `document.getElementById('fps').selectedOptions[0]?.text`)
out.canvas = await ev(c, `(() => { const k = document.querySelector('#stage canvas'); return k ? { w: k.width, h: k.height, cssW: k.clientWidth, cssH: k.clientHeight } : null })()`)
out.animated = sample(12)
if (count === 1) {
  const shot = await c.send('Page.captureScreenshot', { format: 'png' })
  if (shot.result?.data) { writeFileSync(join(here, 'real-vrm.png'), Buffer.from(shot.result.data, 'base64')); out.screenshot = join(here, 'real-vrm.png') }
  // Highest frame rate the app offers.
  out.fpsMax = await ev(c, `(() => { const s = document.getElementById('fps'); const best = [...s.options].sort((a, b) => parseInt(b.text) - parseInt(a.text))[0]; s.value = best.value; s.dispatchEvent(new Event('change', { bubbles: true })); return best.text })()`)
  await sleep(2000)
  out.animatedAtMaxFps = sample(12)
}
for (const cc of conns) await ev(cc, `(() => { const m = document.getElementById('motion'); if (m && m.getAttribute('aria-pressed') === 'true') m.click() })()`)
await sleep(2000)
out.motionOff = sample(10)
console.log(JSON.stringify(out))
spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']); process.exit(0)
