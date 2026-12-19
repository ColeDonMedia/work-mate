// Live2D end-to-end check on the packaged app.
// args: exe, scratchpad, path to .model3.json, [path to live2dcubismcore.min.js]
// Without a Core path: records what the app tells the user when a Live2D model is restored.
// With a Core path: the main process's file dialog is stubbed (through the Node inspector, in this
// test process only) to return that path, then the app's own "Select Cubism Core" button is clicked,
// so the real pick-core handler, protocol route and loader all run.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
const [exe, here, model, core] = process.argv.slice(2)
const port = 9377, inspect = 9378
const root = join(here, 'e2e-live2d'); rmSync(root, { recursive: true, force: true }); mkdirSync(join(root, 'data'), { recursive: true })
writeFileSync(join(root, 'data', 'settings.json'), JSON.stringify({ characters: [{ path: model, bounds: { x: 80, y: 100, width: 420, height: 560 }, zoom: 1 }] }))
const sleep = ms => new Promise(r => setTimeout(r, ms))
const t0 = Date.now()
const args = ['--user-data-dir=' + join(root, 'data'), '--remote-debugging-port=' + port]
if (core) args.push('--inspect=' + inspect)
const child = spawn(exe, args, { stdio: 'ignore' })
const get = async (p, path) => { try { return await (await fetch(`http://127.0.0.1:${p}${path}`)).json() } catch { return null } }
const open = async url => { const ws = new WebSocket(url); await new Promise(r => ws.addEventListener('open', r)); let n = 0; const events = []
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (!m.id) events.push(m) })
  return { events, send: (method, params = {}) => new Promise(r => { const id = ++n; const h = e => { const m = JSON.parse(e.data); if (m.id === id) { ws.removeEventListener('message', h); r(m) } }; ws.addEventListener('message', h); ws.send(JSON.stringify({ id, method, params })) }) } }
let page; while (Date.now() - t0 < 30000 && !page) { await sleep(150); page = (await get(port, '/json') ?? []).find(x => x.type === 'page' && x.url.startsWith('mate://app/')) }
if (!page) { console.log('NO PAGE'); spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']); process.exit(1) }
const c = await open(page.webSocketDebuggerUrl)
await c.send('Runtime.enable'); await c.send('Log.enable'); await c.send('Network.enable')
const ev = async x => { const r = await c.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); return r.result?.exceptionDetails ? 'EXC ' + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text) : r.result?.result?.value }
const state = () => ev(`({ status: document.getElementById('status').textContent, statusHidden: document.getElementById('status').hidden, installVisible: !document.getElementById('install-core').hidden, hasAvatar: document.getElementById('shell').classList.contains('has-avatar'), welcomeHidden: document.getElementById('welcome').hidden, animations: [...document.getElementById('animation').options].map(o => o.text), expressions: [...document.getElementById('expression').options].map(o => o.text), canvas: (() => { const k = document.querySelector('#stage canvas'); return k ? { w: k.width, h: k.height } : null })() })`)
const out = {}
await sleep(4000)
out.gl = await ev(`(() => { const g = document.createElement('canvas').getContext('webgl2') || document.createElement('canvas').getContext('webgl'); if (!g) return null; const d = g.getExtension('WEBGL_debug_renderer_info'); return { maxTextureSize: g.getParameter(g.MAX_TEXTURE_SIZE), renderer: d ? g.getParameter(d.UNMASKED_RENDERER_WEBGL) : null } })()`)
out.beforeCore = await state()
const ps = script => spawnSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).stdout.trim()
const tree = `$all = Get-CimInstance Win32_Process; $ids = @(${child.pid}); $added = $true; while ($added) { $added = $false; foreach ($p in $all) { if ($ids -contains $p.ParentProcessId -and $ids -notcontains $p.ProcessId) { $ids += $p.ProcessId; $added = $true } } }; `
const sample = seconds => JSON.parse(ps(tree + `$a = Get-Process -Id $ids -ErrorAction SilentlyContinue; $cpu0 = ($a | Measure-Object CPU -Sum).Sum; Start-Sleep ${seconds}; $b = Get-Process -Id $ids -ErrorAction SilentlyContinue; $cpu1 = ($b | Measure-Object CPU -Sum).Sum; @{ processes = $b.Count; workingSetMB = [math]::Round(($b | Measure-Object WorkingSet64 -Sum).Sum / 1MB); privateMB = [math]::Round(($b | Measure-Object PrivateMemorySize64 -Sum).Sum / 1MB); cpuPercentOfOneCore = [math]::Round(($cpu1 - $cpu0) / ${seconds} * 100, 1) } | ConvertTo-Json -Compress`))
const shot = async name => { const s = await c.send('Page.captureScreenshot', { format: 'png' }); if (s.result?.data) { writeFileSync(join(here, name), Buffer.from(s.result.data, 'base64')); return join(here, name) } return null }
out.shotBefore = await shot('live2d-before.png')
if (core) {
  const targets = await get(inspect, '/json')
  const main = await open(targets[0].webSocketDebuggerUrl)
  const stub = await main.send('Runtime.evaluate', { expression: `(() => { const { dialog } = process.mainModule.require('electron'); dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [${JSON.stringify(core)}] }); return 'stubbed' })()`, returnByValue: true })
  out.dialogStub = stub.result?.result?.value ?? stub.result
  const tLoad = Date.now()
  await ev(`document.getElementById('install-core').click()`)
  let s; while (Date.now() - tLoad < 90000) { await sleep(250); s = await state(); if (s.hasAvatar || (s.status && !/Loading/i.test(s.status) && !s.installVisible)) break }
  out.loadMs = Date.now() - tLoad
  await sleep(4000)
  out.afterCore = await state()
  out.coreVersion = await ev(`window.Live2DCubismCore ? { version: Live2DCubismCore.Version.csmGetVersion().toString(16), latestMoc: Live2DCubismCore.Version.csmGetLatestMocVersion() } : null`)
  out.shotAfter = await shot('live2d-after.png')
  if (out.afterCore.hasAvatar) {
    out.animated = sample(12)
    await ev(`(() => { const m = document.getElementById('motion'); if (m && m.getAttribute('aria-pressed') === 'true') m.click() })()`)
    await sleep(2000)
    out.motionOff = sample(8)
  }
}
out.console = c.events.filter(e => e.method === 'Runtime.consoleAPICalled' || e.method === 'Log.entryAdded' || e.method === 'Runtime.exceptionThrown').map(e => e.method === 'Log.entryAdded' ? e.params.entry.level + ': ' + e.params.entry.text + ' ' + (e.params.entry.url ?? '') : e.method === 'Runtime.exceptionThrown' ? 'exception: ' + (e.params.exceptionDetails.exception?.description ?? e.params.exceptionDetails.text) : e.params.type + ': ' + e.params.args.map(a => a.value ?? a.description).join(' ')).slice(0, 30)
out.failedRequests = c.events.filter(e => e.method === 'Network.loadingFailed').map(e => e.params.errorText).slice(0, 10)
out.requests = c.events.filter(e => e.method === 'Network.responseReceived').map(e => e.params.response.status + ' ' + decodeURIComponent(e.params.response.url).slice(0, 140)).slice(0, 30)
console.log(JSON.stringify(out, null, 1))
spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']); process.exit(0)
