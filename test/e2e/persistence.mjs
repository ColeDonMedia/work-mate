// What the app remembers between launches, checked on a real launch each time (isolated profile).
// args: <exe or app folder> <scratch folder> <model.vrm> [<model3.json> <live2dcubismcore.min.js>]
// Runs: (1) change settings in two windows, (2) restart and compare, then relaunch to restore mouse input,
// (3) a damaged settings.json, (4) a file from before this feature, (5) older browser-storage values,
// (6) with a Live2D model and a remembered Cubism Core.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
const [target, here, model, live2d, core] = process.argv.slice(2)
const port = 9391, inspect = 9392
const sleep = ms => new Promise(r => setTimeout(r, ms))
const launcher = target.toLowerCase().endsWith('.exe') ? [target, []] : [join(target, 'node_modules', 'electron', 'dist', 'electron.exe'), [target]]
const root = join(here, 'e2e-persistence'); rmSync(root, { recursive: true, force: true })
const data = name => { const dir = join(root, name); mkdirSync(dir, { recursive: true }); return dir }
const settingsFile = dir => join(dir, 'settings.json')
const readSettings = dir => JSON.parse(readFileSync(settingsFile(dir), 'utf8'))
const bounds = [{ x: 60, y: 80, width: 330, height: 430 }, { x: 460, y: 80, width: 330, height: 430 }]
const seed = (dir, extra = {}, paths = [model, model]) => writeFileSync(settingsFile(dir), JSON.stringify({
  characters: paths.map((path, i) => ({ path, bounds: bounds[i], zoom: 1 })), ...extra,
}))

const get = async p => { try { return await (await fetch(`http://127.0.0.1:${port}${p}`)).json() } catch { return null } }
const connect = async url => {
  const ws = new WebSocket(url); await new Promise(r => ws.addEventListener('open', r))
  let id = 0; const wait = new Map()
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id) } })
  // A page that closes (the app quitting) must not leave a call waiting forever.
  ws.addEventListener('close', () => {
    for (const done of wait.values()) done({ result: { exceptionDetails: { text: 'connection closed' } } })
    wait.clear()
  })
  return {
    send: (method, params = {}) => new Promise(r => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })) }),
    close: () => ws.close(),
  }
}
async function evaluator(page) {
  const c = await connect(page.webSocketDebuggerUrl)
  const ev = async x => {
    const r = await c.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })
    return r.result?.exceptionDetails ? 'EXC ' + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text) : r.result?.result?.value
  }
  return { ev, close: c.close }
}

// Start the app on a profile and return one evaluator per character window, left to right.
async function launch(dir, { windows = 2, waitAvatar = true } = {}) {
  const args = [...launcher[1], '--user-data-dir=' + dir, '--remote-debugging-port=' + port, '--inspect=' + inspect]
  const child = spawn(launcher[0], args, { stdio: 'ignore' })
  let pages = []
  for (let i = 0; i < 80 && pages.length < windows; i++) {
    await sleep(500)
    pages = ((await get('/json')) ?? []).filter(x => x.type === 'page' && x.url.startsWith('mate://app/'))
  }
  const views = []
  for (const page of pages) views.push(await evaluator(page))
  for (const view of views) {
    view.x = await view.ev('window.screenX')
    if (waitAvatar) for (let i = 0; i < 120; i++) { if (await view.ev(`document.getElementById('shell').classList.contains('has-avatar')`) === true) break; await sleep(500) }
  }
  views.sort((a, b) => a.x - b.x)
  await sleep(600)
  return { child, views }
}
async function quit(session) {
  session.views[0]?.ev(`window.mate.quit()`).catch(() => {})
  for (let i = 0; i < 40; i++) { await sleep(250); if (session.child.exitCode !== null) break }
  const exited = session.child.exitCode !== null
  for (const view of session.views) view.close()
  if (!exited) spawnSync('taskkill', ['/PID', String(session.child.pid), '/T', '/F'])
  await sleep(500)
  return exited
}
const mainEval = async expression => {
  const targets = await (await fetch(`http://127.0.0.1:${inspect}/json`)).json()
  const c = await connect(targets[0].webSocketDebuggerUrl)
  const r = await c.send('Runtime.evaluate', { expression, returnByValue: true }); c.close()
  return r.result?.result?.value
}
const readState = view => view.ev(`({
  fps: document.getElementById('fps').value,
  motion: document.getElementById('motion').getAttribute('aria-pressed'),
  animation: document.getElementById('animation').selectedOptions[0]?.text ?? null,
  expression: document.getElementById('expression').value,
  clickThrough: document.getElementById('shell').classList.contains('click-through'),
  hasAvatar: document.getElementById('shell').classList.contains('has-avatar'),
  bubble: document.getElementById('bubble').hidden ? null : document.getElementById('bubble').textContent,
  installVisible: !document.getElementById('install-core').hidden,
})`)
const choose = (view, id, text) => view.ev(`(async () => {
  const select = document.getElementById('${id}')
  const option = [...select.options].find(o => o.text === ${JSON.stringify(text)})
  if (!option) return 'no option ' + ${JSON.stringify(text)}
  select.value = option.value
  select.dispatchEvent(new Event('change'))
  for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 100)); if (!select.disabled) break }
  return select.selectedOptions[0].text
})()`)
const leftovers = dir => readdirSync(dir).filter(name => /^settings\.json\.[0-9a-f]{8}-/.test(name))
const out = {}
const check = (name, ok, detail) => { out[name] = ok ? 'pass' : 'FAIL ' + JSON.stringify(detail) }

try {
  // 1. Two windows, each changed differently. The first is also pinned off in the file.
  const one = data('one')
  seed(one, { pinned: false })
  let s = await launch(one)
  check('1 two windows opened', s.views.length === 2, s.views.length)
  out.alwaysOnTopAtStart = await mainEval(`process.mainModule.require('electron').BrowserWindow.getAllWindows().map(w => w.isAlwaysOnTop())`)
  const [a, b] = s.views
  out.a_fps = await a.ev(`(() => { const s = document.getElementById('fps'); s.value = '30'; s.dispatchEvent(new Event('change')); return s.value })()`)
  out.a_animation = await choose(a, 'animation', 'Wave')
  out.a_expression = await choose(a, 'expression', 'Happy')
  await a.ev(`document.getElementById('motion').click()`)
  out.b_fps = await b.ev(`(() => { const s = document.getElementById('fps'); s.value = '24'; s.dispatchEvent(new Event('change')); return s.value })()`)
  out.b_animation = await choose(b, 'animation', 'Rest pose')
  out.passClicks = await a.ev(`(async () => { document.getElementById('pass').click(); await new Promise(r => setTimeout(r, 400)); return document.getElementById('shell').classList.contains('click-through') })()`)
  await sleep(800)
  const during = readSettings(one)
  check('1 prefs written per character', during.characters?.length === 2 && during.characters[0].prefs?.fps === 30 && during.characters[1].prefs?.fps === 24, during.characters)
  check('1 click-through and version saved', during.clickThrough === true && during.version === 2, { clickThrough: during.clickThrough, version: during.version })
  check('1 clean exit', await quit(s), 'did not exit')
  const afterOne = readSettings(one)
  check('1 prefs survive exit', afterOne.characters?.[0]?.prefs?.animation === 'name:Wave' && afterOne.characters?.[0]?.prefs?.expression === 'happy' && afterOne.characters?.[0]?.prefs?.motion === false, afterOne.characters?.[0]?.prefs)

  // 2. Restart on the same profile.
  s = await launch(one)
  const [a2, b2] = s.views
  // A write cut off by quitting can leave a temporary file; the next launch clears it.
  check('2 no temporary files left after the restart', leftovers(one).length === 0, leftovers(one))
  const sa = await readState(a2), sb = await readState(b2)
  out.restart_a = sa; out.restart_b = sb
  check('2 window A restored', sa.fps === '30' && sa.motion === 'false' && sa.animation === 'Wave' && sa.expression === 'happy', sa)
  check('2 window B restored independently', sb.fps === '24' && sb.animation === 'Rest pose' && sb.expression === '', sb)
  check('2 click-through restored in both windows', sa.clickThrough && sb.clickThrough, { sa: sa.clickThrough, sb: sb.clickThrough })
  out.alwaysOnTopRestart = await mainEval(`process.mainModule.require('electron').BrowserWindow.getAllWindows().map(w => w.isAlwaysOnTop())`)
  // Launching the app again brings mouse input back (a recovery path), and that is saved too.
  spawn(launcher[0], [...launcher[1], '--user-data-dir=' + one], { stdio: 'ignore' })
  await sleep(2500)
  const back = [await readState(a2), await readState(b2)]
  check('2 second launch restores mouse input', !back[0].clickThrough && !back[1].clickThrough, back.map(x => x.clickThrough))
  await sleep(800)
  check('2 restored state saved', readSettings(one).clickThrough === false, readSettings(one).clickThrough)
  check('2 clean exit', await quit(s), 'did not exit')

  // 3. A damaged settings file: kept aside, last good copy restored, user told.
  writeFileSync(settingsFile(one), '{ this is not json')
  s = await launch(one)
  const [a3] = s.views
  const damaged = await readState(a3)
  out.damaged = damaged
  check('3 characters restored from the backup', damaged.fps === '30' && damaged.animation === 'Wave', damaged)
  await sleep(800)
  const kept = readdirSync(one).filter(name => name.startsWith('settings.json.damaged-'))
  check('3 damaged file kept aside', kept.length === 1 && readFileSync(join(one, kept[0]), 'utf8') === '{ this is not json', kept)
  check('3 user is told', /damaged/i.test(damaged.bubble ?? ''), damaged.bubble)
  check('3 clean exit', await quit(s), 'did not exit')
  check('3 settings.json is valid again', (() => { try { return readSettings(one).version === 2 } catch { return false } })(), 'unreadable')

  // 4. A file written before this feature: no version, no prefs, no pinned, no clickThrough.
  const old = data('old')
  seed(old)
  s = await launch(old)
  const [a4] = s.views
  const legacy = await readState(a4)
  check('4 older file opens with defaults', legacy.hasAvatar && legacy.fps === '15' && legacy.motion === 'true' && !legacy.clickThrough, legacy)
  out.alwaysOnTopDefault = await mainEval(`process.mainModule.require('electron').BrowserWindow.getAllWindows().map(w => w.isAlwaysOnTop())`)
  check('4 pinned by default', JSON.stringify(out.alwaysOnTopDefault) === '[true,true]', out.alwaysOnTopDefault)
  // 5. Values an earlier version kept in browser storage seed a character with nothing saved.
  await a4.ev(`localStorage.setItem('render-options', JSON.stringify({ fps: '24', motion: false }))`)
  check('4 clean exit', await quit(s), 'did not exit')
  check('4 upgraded file carries the version', readSettings(old).version === 2 && readSettings(old).characters[0].prefs?.fps === null, readSettings(old))
  s = await launch(old)
  const [a5] = s.views
  const seeded = await readState(a5)
  check('5 older browser-storage values fill in', seeded.fps === '24' && seeded.motion === 'false', seeded)
  await quit(s)

  // 6. Live2D with a remembered Cubism Core.
  if (live2d && core) {
    const l2 = data('live2d')
    seed(l2, { corePath: core }, [live2d])
    s = await launch(l2, { windows: 1 })
    const withCore = await readState(s.views[0])
    check('6 remembered Core loads Live2D with no prompt', withCore.hasAvatar && !withCore.installVisible, withCore)
    await quit(s)
    const lost = data('live2d-lost')
    seed(lost, { corePath: join(root, 'gone', 'live2dcubismcore.min.js') }, [live2d])
    s = await launch(lost, { windows: 1, waitAvatar: false })
    await sleep(4000)
    const without = await readState(s.views[0])
    check('6 a missing Core asks again', !without.hasAvatar && without.installVisible, without)
    await quit(s)
  }
} catch (error) { out.error = String(error?.stack ?? error) }
spawnSync('taskkill', ['/IM', launcher[0].split(/[\\/]/).pop(), '/F'])
console.log(JSON.stringify(out, null, 1))
const failed = Object.entries(out).filter(([, v]) => typeof v === 'string' && v.startsWith('FAIL'))
console.log(failed.length || out.error ? 'RESULT: FAILED ' + failed.length : 'RESULT: all checks passed')
