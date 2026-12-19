// Does the packaged exe accept --inspect, and can the main process's dialog be reached through it?
// This is the path live2d.mjs depends on. args: exe, scratchpad
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
const [exe, here] = process.argv.slice(2)
const inspect = 9379
const root = join(here, 'e2e-inspect'); rmSync(root, { recursive: true, force: true }); mkdirSync(join(root, 'data'), { recursive: true })
const sleep = ms => new Promise(r => setTimeout(r, ms))
const child = spawn(exe, ['--user-data-dir=' + join(root, 'data'), '--inspect=' + inspect], { stdio: 'ignore' })
const out = { inspectorAnswered: false }
const t0 = Date.now()
let targets = null
while (Date.now() - t0 < 15000 && !targets) { await sleep(200); try { targets = await (await fetch(`http://127.0.0.1:${inspect}/json`)).json() } catch { targets = null } }
if (targets?.length) {
  out.inspectorAnswered = true
  const ws = new WebSocket(targets[0].webSocketDebuggerUrl)
  await new Promise(r => ws.addEventListener('open', r))
  const reply = await new Promise(r => { ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id === 1) r(m) }); ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: `(() => { const { dialog, app } = process.mainModule.require('electron'); return typeof dialog.showOpenDialog + ' / ' + app.getVersion() + ' / electron ' + process.versions.electron })()`, returnByValue: true } })) })
  out.dialogReachable = reply.result?.result?.value ?? reply.result
}
console.log(JSON.stringify(out))
spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']); process.exit(0)
