// Privacy check: run the packaged app with Chromium's net log on, use the UI (including typing
// misspelled text into a field, which is what would trigger a spellcheck dictionary download),
// quit cleanly, then list every http(s) URL and resolved host the app touched.
import { spawn } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
const exe = process.argv[2], here = process.argv[3], port = 9373
const root = join(here, 'e2e-netlog'); rmSync(root, { recursive: true, force: true }); mkdirSync(join(root, 'data'), { recursive: true })
writeFileSync(join(root, 'data', 'settings.json'), JSON.stringify({ characters: [{ path: join(here, 'box.vrm'), bounds: { x: 80, y: 100, width: 330, height: 420 }, zoom: 1 }] }))
const log = join(root, 'netlog.json')
const sleep = ms => new Promise(r => setTimeout(r, ms))
const t0 = Date.now()
const child = spawn(exe, ['--user-data-dir=' + join(root, 'data'), '--remote-debugging-port=' + port, '--log-net-log=' + log], { stdio: 'ignore' })
const exited = new Promise(r => child.on('exit', r))
const get = async path => { try { return await (await fetch(`http://127.0.0.1:${port}${path}`)).json() } catch { return null } }
let page; while (Date.now() - t0 < 30000 && !page) { await sleep(150); page = (await get('/json') ?? []).find(x => x.type === 'page' && x.url.startsWith('mate://app/')) }
if (!page) { console.log('NO PAGE'); process.exit(1) }
const open = async url => { const ws = new WebSocket(url); await new Promise(r => ws.addEventListener('open', r)); let n = 0
  return { send: (method, params = {}) => new Promise(r => { const id = ++n; const h = e => { const m = JSON.parse(e.data); if (m.id === id) { ws.removeEventListener('message', h); r(m) } }; ws.addEventListener('message', h); ws.send(JSON.stringify({ id, method, params })) }) } }
const c = await open(page.webSocketDebuggerUrl)
const ev = async x => (await c.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result?.value
let ready = false; while (Date.now() - t0 < 40000 && !ready) { await sleep(150); ready = await ev(`!!document.querySelector('#stage canvas')`) }
const out = { avatarReady: ready }
await ev(`document.getElementById('reminders-toggle').click()`)
await sleep(500)
await ev(`document.getElementById('timer-message').focus()`)
await c.send('Input.insertText', { text: 'helo wrld this is mispeled txt ' })
out.typed = await ev(`document.getElementById('timer-message').value`)
out.spellcheckAttr = await ev(`document.getElementById('timer-message').spellcheck`)
await sleep(3000)
await ev(`document.getElementById('library-toggle').click()`)
await sleep(15000)
const version = await get('/json/version')
const browser = await open(version.webSocketDebuggerUrl)
browser.send('Browser.close')
await Promise.race([exited, sleep(10000)])
if (child.exitCode === null) { spawn('taskkill', ['/PID', String(child.pid), '/T', '/F']); out.forcedKill = true; await sleep(1500) }
out.netlogExists = existsSync(log)
if (out.netlogExists) {
  const text = readFileSync(log, 'utf8')
  out.netlogBytes = text.length
  const uniq = re => [...new Set([...text.matchAll(re)].map(m => m[1] ?? m[0]))]
  out.httpUrls = uniq(/https?:\/\/[^"\\\s]+/g).filter(u => !u.startsWith('http://127.0.0.1:' + port) && !u.startsWith('http://localhost'))
  out.hosts = uniq(/"host":"([^"]+)"/g)
  out.schemesSeen = uniq(/"url":"([a-z][a-z0-9+.-]*):/g)
  out.urlRequests = (text.match(/"url":"/g) ?? []).length
}
console.log(JSON.stringify(out, null, 1))
process.exit(0)
