// Texture limit and load progress on a real launch (isolated profile).
// args: <exe or app folder> <scratch folder> <model> <quality: low|normal|high> [<live2dcubismcore.min.js>]
// Seeds one character, loads it at the given quality, and prints: the texture stats the loader logged,
// the status texts seen while loading, how long loading took, canvas size and process memory.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
const [target, here, model, quality = 'normal', core] = process.argv.slice(2)
const port = 9395
const sleep = ms => new Promise(r => setTimeout(r, ms))
const launcher = target.toLowerCase().endsWith('.exe') ? [target, []] : [join(target, 'node_modules', 'electron', 'dist', 'electron.exe'), [target]]
const root = join(here, 'e2e-textures-' + quality); rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true })
writeFileSync(join(root, 'settings.json'), JSON.stringify({
  quality, ...(core ? { corePath: core } : {}),
  characters: [{ path: model, bounds: { x: 80, y: 100, width: 330, height: 420 }, zoom: 1 }],
}))
const get = async p => { try { return await (await fetch(`http://127.0.0.1:${port}${p}`)).json() } catch { return null } }
const t0 = Date.now()
const child = spawn(launcher[0], [...launcher[1], '--user-data-dir=' + root, '--remote-debugging-port=' + port], { stdio: 'ignore' })
let page = null
while (!page && Date.now() - t0 < 30000) { await sleep(200); page = ((await get('/json')) ?? []).find(x => x.type === 'page' && x.url.startsWith('mate://app/')) }
if (!page) { console.log('no window'); child.kill(); process.exit(1) }
const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => ws.addEventListener('open', r))
let id = 0; const wait = new Map(); const logs = []
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data)
  if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id) }
  if (m.method === 'Runtime.consoleAPICalled') logs.push(m.params.args.map(a => a.value ?? a.description).join(' '))
})
const send = (method, params = {}) => new Promise(r => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })) })
const ev = async x => (await send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result?.value
await send('Runtime.enable')
const seen = new Set(); let loadedMs = null
while (Date.now() - t0 < 120000 && loadedMs === null) {
  await sleep(50)
  const text = await ev(`(() => { const s = document.getElementById('status'); return s.hidden ? '' : s.textContent })()`)
  if (text) seen.add(text)
  if (await ev(`document.getElementById('shell').classList.contains('has-avatar')`) === true) loadedMs = Date.now() - t0
}
await sleep(4000)
// Motion off gives a steady frame, saved so two runs can be compared pixel by pixel (SHOT=<file.png>).
if (process.env.SHOT) {
  await ev(`(() => { const m = document.getElementById('motion'); if (m && m.getAttribute('aria-pressed') === 'true') m.click() })()`)
  await sleep(2500)
  const shot = await send('Page.captureScreenshot', { format: 'png' })
  if (shot.result?.data) writeFileSync(process.env.SHOT, Buffer.from(shot.result.data, 'base64'))
}
const ps = script => spawnSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).stdout.trim()
const tree = `$all = Get-CimInstance Win32_Process; $ids = @(${child.pid}); $added = $true; while ($added) { $added = $false; foreach ($p in $all) { if ($ids -contains $p.ParentProcessId -and $ids -notcontains $p.ProcessId) { $ids += $p.ProcessId; $added = $true } } }; `
const memory = JSON.parse(ps(tree + `$b = Get-Process -Id $ids -ErrorAction SilentlyContinue; @{ processes = $b.Count; workingSetMB = [math]::Round(($b | Measure-Object WorkingSet64 -Sum).Sum / 1MB); privateMB = [math]::Round(($b | Measure-Object PrivateMemorySize64 -Sum).Sum / 1MB) } | ConvertTo-Json -Compress`))
const stats = logs.filter(l => l.startsWith('[mate] textures')).map(l => JSON.parse(l.slice('[mate] textures '.length)))
const mb = n => Math.round(n / 1048576)
console.log(JSON.stringify({
  quality, loadedMs, statusTexts: [...seen], textureStats: stats.map(s => ({ ...s, beforeMB: mb(s.bytesBefore), afterMB: mb(s.bytesAfter) })),
  statusNow: await ev(`document.getElementById('status').textContent`),
  bubble: await ev(`(() => { const b = document.getElementById('bubble'); return b && !b.hidden ? b.textContent : null })()`),
  canvas: await ev(`(() => { const k = document.querySelector('#stage canvas'); return k ? { w: k.width, h: k.height } : null })()`),
  memory, errors: logs.filter(l => !l.startsWith('[mate] textures') && /error|fail/i.test(l)),
}, null, 1))
spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']); process.exit(0)
