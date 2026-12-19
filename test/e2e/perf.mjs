import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
const exe = process.argv[2], here = process.argv[3], count = Number(process.argv[4] || 1), port = 9371
const root = join(here, 'e2e-perf'); rmSync(root, { recursive: true, force: true }); mkdirSync(join(root, 'data'), { recursive: true })
const characters = Array.from({ length: count }, (_, i) => ({ path: join(here, 'box.vrm'), bounds: { x: 80 + i * 340, y: 100, width: 330, height: 420 }, zoom: 1 }))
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
const c = await open(t[0])
let ready = false; while (Date.now() - t0 < 40000 && !ready) { await sleep(100); ready = await ev(c, `!!document.querySelector('#stage canvas')`) }
const avatarMs = Date.now() - t0
const ps = script => spawnSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).stdout.trim()
const tree = `$all = Get-CimInstance Win32_Process; $ids = @(${child.pid}); $added = $true; while ($added) { $added = $false; foreach ($p in $all) { if ($ids -contains $p.ParentProcessId -and $ids -notcontains $p.ProcessId) { $ids += $p.ProcessId; $added = $true } } }; `
const sample = seconds => JSON.parse(ps(tree + `$a = Get-Process -Id $ids -ErrorAction SilentlyContinue; $cpu0 = ($a | Measure-Object CPU -Sum).Sum; Start-Sleep ${seconds}; $b = Get-Process -Id $ids -ErrorAction SilentlyContinue; $cpu1 = ($b | Measure-Object CPU -Sum).Sum; $cores = [Environment]::ProcessorCount; @{ processes = $b.Count; workingSetMB = [math]::Round(($b | Measure-Object WorkingSet64 -Sum).Sum / 1MB); privateMB = [math]::Round(($b | Measure-Object PrivateMemorySize64 -Sum).Sum / 1MB); cpuPercentOfOneCore = [math]::Round(($cpu1 - $cpu0) / ${seconds} * 100, 1); cores = $cores } | ConvertTo-Json -Compress`))
await sleep(4000)
const out = { count, firstWindowMs, avatarMs }
out.animation = await ev(c, `document.getElementById('animation').selectedOptions[0]?.text`)
out.fps = await ev(c, `(() => { const s = [...document.querySelectorAll('select')].find(x => /FPS/i.test(x.textContent)); return s ? s.selectedOptions[0].text : '(no fps select)' })()`)
out.animated = sample(12)
// Motion off in every window
for (const tg of t) { const cc = await open(tg); await ev(cc, `(() => { const m = document.getElementById('motion'); if (m && m.getAttribute('aria-pressed') === 'true') m.click() })()`) }
await sleep(2000)
out.motionOff = sample(10)
console.log(JSON.stringify(out, null, 1))
spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']); process.exit(0)
