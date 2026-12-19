// Idle life on a real launch (isolated profile): blinking, eyes that follow the pointer, a crossfade between
// animations, random moves and the two settings that control them.
// args: <exe or app folder> <scratch folder> <model.vrm>
//
// What it checks, against the real app:
//   - the avatar code, run in the app's own page on a private copy of the character (the page imports the
//     bundled models chunk and loads the same file): the blink weight over time, the eyes following a pointer
//     on the left, right, up and down, glancing about when the pointer is away, nothing moving when "Blink and
//     look around" is off, and a crossfade that is over after its fade time;
//   - the right-click menu (the native menu is stubbed, nothing is shown): the "Blink and look around" entry
//     appears only for a model that can blink or look, "Random moves" lists its choices, and a pick reaches
//     the page and settings.json;
//   - random moves in the page: with the timers shortened, a move starts, is marked on #shell, returns to the
//     chosen animation, is not remembered as the character's animation, and stops when it is turned off,
//     when Motion is off or when the character is still.
// The real mouse is never moved. Numbers only: no picture is written.
// Not covered: the page's pointer handler (the avatar keeps its own state out of reach of the page), and Live2D.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const [target, here, model] = process.argv.slice(2)
const port = 9393, inspectPort = 9394
const sleep = ms => new Promise(r => setTimeout(r, ms))
const launcher = target.toLowerCase().endsWith('.exe') ? [target, []] : [join(target, 'node_modules', 'electron', 'dist', 'electron.exe'), [target]]
const root = join(here, 'e2e-idle-life'); rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true })
const START = { x: 200, y: 150, width: 330, height: 420 }
const settingsFile = join(root, 'settings.json')
writeFileSync(settingsFile, JSON.stringify({ characters: [{ path: model, bounds: START, zoom: 1 }] }))
const readSettings = () => { try { return JSON.parse(readFileSync(settingsFile, 'utf8')) } catch { return {} } }

const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  [' + detail + ']' : '')) }
const get = async (p, path) => { try { return await (await fetch(`http://127.0.0.1:${p}${path}`)).json() } catch { return null } }

const child = spawn(launcher[0], [...launcher[1], '--user-data-dir=' + root, '--remote-debugging-port=' + port, '--inspect=' + inspectPort], { stdio: 'ignore' })
const stop = code => { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']); process.exit(code) }

function connect(url) {
  const ws = new WebSocket(url)
  const ready = new Promise(r => ws.addEventListener('open', r))
  let id = 0; const wait = new Map(); const events = []
  ws.addEventListener('message', e => {
    const m = JSON.parse(e.data)
    if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id) } else if (!m.id) events.push(m)
  })
  return ready.then(() => ({
    events,
    send: (method, params = {}) => new Promise(r => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })) }),
  }))
}

// ---- main process (Node inspector): read-only, plus the native menu is stubbed so nothing is shown ----
let main = null
for (const t0 = Date.now(); !main && Date.now() - t0 < 30000;) {
  await sleep(150)
  const targets = await get(inspectPort, '/json')
  if (targets?.[0]) main = await connect(targets[0].webSocketDebuggerUrl)
}
if (!main) { console.log('no inspector'); stop(1) }
const mainEval = async expression => {
  const r = await main.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (r.result?.exceptionDetails) throw new Error('main: ' + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text))
  return r.result?.result?.value
}
await mainEval(`(() => {
  const { Menu } = process.mainModule.require('electron')
  globalThis.__probe = { menus: [], lastMenu: null }
  const walk = items => items.map(item => ({ label: item.label, type: item.type, checked: item.checked, enabled: item.enabled, sub: item.submenu ? walk(item.submenu.items) : undefined }))
  Menu.prototype.popup = function () { __probe.lastMenu = this; __probe.menus.push({ at: Date.now(), items: walk(this.items) }) }
  return 'ok'
})()`)
const lastMenu = () => mainEval(`__probe.lastMenu ? { count: __probe.menus.length, items: __probe.menus.at(-1).items } : null`)
const pick = path => mainEval(`(() => { let items = __probe.lastMenu.items; let item; for (const label of ${JSON.stringify(path)}) { item = items.find(i => i.label === label); items = item?.submenu?.items ?? [] } if (!item) return false; item.click(); return true })()`)

// ---- the page (DevTools protocol) ----
let page = null
for (const t0 = Date.now(); !page && Date.now() - t0 < 60000;) {
  await sleep(150)
  page = ((await get(port, '/json')) ?? []).find(x => x.type === 'page' && x.url.startsWith('mate://app/'))
}
if (!page) { console.log('no window'); stop(1) }
const c = await connect(page.webSocketDebuggerUrl)
await c.send('Runtime.enable'); await c.send('Log.enable')
const ev = async x => {
  const r = await c.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })
  return r.result?.exceptionDetails ? 'EXC ' + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text) : r.result?.result?.value
}
const waitFor = async (what, test, ms = 8000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms;) { const v = await test(); if (v) return v; await sleep(80) }
  return null
}

// The character has loaded when the shell says so.
const loaded = await waitFor('avatar', () => ev(`document.getElementById('shell').classList.contains('has-avatar')`), 60000)
check('the character loads', loaded)
if (!loaded) stop(1)
const motionOn = () => ev(`document.getElementById('motion').getAttribute('aria-pressed') === 'true'`)
await waitFor('motion', motionOn, 8000)
check('Motion is on (the character animates)', await motionOn())

// ---- 1. the avatar code on a private copy of the character, in the app's own page ----
// The bundled models chunk is named in the entry script. The character is registered again under a second id for
// the private copy (the window's own copy stays as it is) and released at the end.
const urls = await ev(`(async () => {
  const text = await (await fetch('./viewer.js')).text()
  const chunk = text.match(/models-[A-Z0-9]+\.js/)?.[0]
  const again = await window.mate.getInitialAvatar()
  return { models: chunk ? new URL('./' + chunk, location.href).href : null, avatar: again?.url, id: again?.id }
})()`)
check('the models chunk and the character URL are known', urls?.models && urls?.avatar, JSON.stringify(urls))

const suite = await ev(`(async () => {
  const { load3D } = await import(${JSON.stringify(urls.models)})
  const a = await load3D(${JSON.stringify(urls.avatar)}, true)
  const out = { supports: a.supportsLife, animations: a.animations }
  const frames = (seconds, fps = 30) => { const list = []; for (let i = 0; i < seconds * fps; i++) { a.draw(1 / fps, 160, 200); list.push(a.lifeState) } return list }
  const angle = (p, q) => { const dot = Math.abs(p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3]); return 2 * Math.acos(Math.min(1, dot)) * 180 / Math.PI }
  const edges = list => list.filter((s, i) => i && s.blink > 0.5 && !(list[i - 1].blink > 0.5)).length

  // Blinking at 30 and at 15 frames a second.
  const watched = frames(16)
  const blinks = watched.map(s => s.blink ?? 0)
  out.hasBlink = watched[0].blink !== null
  out.hasEyes = watched[0].yaw !== null
  out.blink = { peak: Math.max(...blinks), floor: Math.min(...blinks), count: edges(watched) }
  out.blinkSlow = { peak: Math.max(...frames(20, 15).map(s => s.blink ?? 0)) }

  // Eyes follow the pointer: right, left, up, down, then away.
  const settle = (x, y) => { a.look(x, y); return frames(2.5).at(-1) }
  // A face fades in over a few frames (not at once), holds, and fades out again; a calm face can be set to a lower strength.
  const face = a.expressions.find(name => name !== 'neutral')
  if (face) {
    a.setExpression(face, 1)
    const early = (a.draw(1 / 30, 160, 200), a.faceWeight(face))
    for (let i = 0; i < 60; i++) a.draw(1 / 30, 160, 200)
    const held = a.faceWeight(face)
    a.setExpression(face, 0.5); for (let i = 0; i < 60; i++) a.draw(1 / 30, 160, 200)
    const gentle = a.faceWeight(face)
    a.setExpression(''); for (let i = 0; i < 60; i++) a.draw(1 / 30, 160, 200)
    out.face = { name: face, early, held, gentle, gone: a.faceWeight(face) }
  }
  // The hand-written motions: cheer raises both hands above the head, stretch reaches overhead and comes back down, and a nod
  // leaves the hands at the sides.
  const heights = name => { const i = a.animations.indexOf(name); return i < 0 ? null : i }
  const playTo = async (name, seconds) => { const i = heights(name); if (i === null) return null; await a.playAnimation(i); for (let k = 0; k < seconds * 30; k++) a.draw(1 / 30, 160, 200); return a.pose }
  { const before = a.swaying.map(p => p.name); for (let k = 0; k < 90; k++) a.draw(1 / 30, 160, 200); out.sway = { names: before, turned: Math.max(0, ...a.swaying.map(p => p.turned)) } }
  out.motions = { rest: await playTo('Gentle idle', 1), cheer: await playTo('Cheer', 0.5), stretch: await playTo('Stretch', 2), nod: await playTo('Nod', 0.25) }
  out.right = settle(1, 0); out.left = settle(-1, 0); out.up = settle(0, 1); out.down = settle(0, -1); out.centre = settle(0, 0)
  out.sweep = out.right.eye && out.left.eye ? angle(out.right.eye, out.left.eye) : null
  out.upDown = out.up.eye && out.down.eye ? angle(out.up.eye, out.down.eye) : null

  // Pointer away: the eyes glance about on their own.
  a.look(null)
  const glance = frames(24).filter((s, i) => i % 6 === 0)
  const yaws = glance.map(s => s.yaw)
  out.glance = { range: Math.max(...yaws) - Math.min(...yaws), aimed: glance.every(s => s.aimed), samples: glance.length }

  // Off: no blink, nothing aimed, the eyes back at rest.
  a.setLifelike(false)
  const off = frames(10)
  out.off = { blinkMax: Math.max(...off.map(s => s.blink ?? 0)), aimedAny: off.some(s => s.aimed), yaw: off.at(-1).yaw, pitch: off.at(-1).pitch }
  a.setLifelike(true)
  out.back = { blinkPeak: Math.max(...frames(16).map(s => s.blink ?? 0)) }

  // Crossfade: a cut has nothing blending out; a fade has one clip leaving until the fade time is over.
  const waveIndex = a.animations.indexOf('Wave'), idleIndex = a.animations.indexOf('Gentle idle')
  if (waveIndex !== -1 && idleIndex !== -1) {
    await a.playAnimation(waveIndex, false)
    out.cut = a.lifeState.fading
    await a.playAnimation(idleIndex, true)
    out.fadeStart = a.lifeState.fading
    out.fadeMid = frames(0.2).at(-1).fading
    out.fadeEnd = frames(0.8).at(-1).fading
  }
  a.dispose()
  await window.mate.releaseModel(${JSON.stringify(urls.id)})
  return out
})()`)
if (typeof suite === 'string') { check('the private avatar ran', false, suite); stop(1) }
console.log('suite ' + JSON.stringify(suite).slice(0, 1800))

const canLife = suite.supports
if (suite.hasBlink) {
  check('blink: the eyelids close fully', suite.blink.peak >= 0.95, 'peak ' + suite.blink.peak.toFixed(2))
  check('blink: they open again (weight returns to 0)', suite.blink.floor === 0, 'floor ' + suite.blink.floor)
  check('blink: more than one blink in 16 seconds', suite.blink.count >= 2, suite.blink.count + ' blinks')
  check('blink: still shows at 15 frames a second', suite.blinkSlow.peak >= 0.5, 'peak ' + suite.blinkSlow.peak.toFixed(2))
} else {
  console.log('SKIP blink: this model has no blink expression')
}
if (suite.sway) check('extra parts: ' + (suite.sway.names.length ? 'a swaying chain moves a little' : 'none found (fine)'), suite.sway.names.length === 0 || (suite.sway.turned > 0.005 && suite.sway.turned < 0.25), JSON.stringify(suite.sway).slice(0, 200))
if (suite.motions?.cheer) {
  const m = suite.motions
  const finite = pose => pose && [pose.head, pose.left, pose.right].every(Number.isFinite)
  check('motions: cheer, stretch and nod all play with a real pose', finite(m.cheer) && finite(m.stretch) && finite(m.nod), JSON.stringify(m))
  check('motions: cheer raises both hands above the head', m.cheer.left > m.cheer.head && m.cheer.right > m.cheer.head, JSON.stringify(m.cheer))
  check('motions: stretch reaches above the head', m.stretch.left > m.stretch.head && m.stretch.right > m.stretch.head, JSON.stringify(m.stretch))
  check('motions: a nod keeps the hands below the head', m.nod.left < m.nod.head && m.nod.right < m.nod.head, JSON.stringify(m.nod))
  check('motions: the gentle idle keeps the hands below the head', m.rest.left < m.rest.head && m.rest.right < m.rest.head, JSON.stringify(m.rest))
}
if (suite.face) {
  const f = suite.face
  check('face: fades in rather than snapping', f.early > 0 && f.early < 0.5, f.name + ' ' + f.early?.toFixed(2))
  check('face: reaches full strength', f.held === 1, String(f.held))
  check('face: a calm face holds at the lower strength', Math.abs(f.gentle - 0.5) < 0.02, String(f.gentle))
  check('face: fades away when cleared', f.gone === 0, String(f.gone))
}
if (suite.hasEyes) {
  // three-vrm: a positive yaw looks toward +x (screen right, for a model facing the camera); a positive pitch looks DOWN.
  // The raw eye bone's axes depend on the rig (a VRM 0.x model keeps its bones in a mirrored frame), so the bone is only
  // required to move in opposite directions for opposite pointers, not along a fixed axis sign.
  const near = (v, sign) => v != null && v * sign > 3
  const opposite = (p, q, axis) => p == null || q == null || (Math.abs(p[axis]) > 0.01 && p[axis] * q[axis] < 0)
  const bone = (p, q) => (p?.eye ? p.eye.map(n => n.toFixed(2)).join(',') : 'no eye bone')
  check('gaze: a pointer on the right turns the eyes right', near(suite.right.yaw, 1), 'yaw ' + suite.right.yaw?.toFixed(1))
  check('gaze: a pointer on the left turns them left', near(suite.left.yaw, -1), 'yaw ' + suite.left.yaw?.toFixed(1))
  check('gaze: a pointer above looks up', near(suite.up.pitch, -1), 'pitch ' + suite.up.pitch?.toFixed(1))
  check('gaze: a pointer below looks down', near(suite.down.pitch, 1), 'pitch ' + suite.down.pitch?.toFixed(1))
  check('gaze: the eye bone turns opposite ways for right and left', opposite(suite.right.eye, suite.left.eye, 1), bone(suite.right) + ' vs ' + bone(suite.left))
  check('gaze: the eye bone turns opposite ways for up and down', opposite(suite.up.eye, suite.down.eye, 0), bone(suite.up) + ' vs ' + bone(suite.down))
  check('gaze: the pointer in the middle looks nearly straight', Math.abs(suite.centre.yaw) < 12 && Math.abs(suite.centre.pitch) < 12, 'yaw ' + suite.centre.yaw?.toFixed(1) + ' pitch ' + suite.centre.pitch?.toFixed(1))
  check('gaze: the eye bone really turns (left to right)', suite.sweep === null ? true : suite.sweep > 1, suite.sweep === null ? 'no eye bone' : suite.sweep.toFixed(1) + ' degrees')
  check('gaze: with the pointer away the eyes glance about', suite.glance.aimed && suite.glance.range > 1, 'range ' + suite.glance.range.toFixed(1) + ' degrees')
} else {
  console.log('SKIP gaze: this model has no look-at')
}
if (canLife) {
  check('off: no blink, nothing aimed, eyes at rest', suite.off.blinkMax === 0 && !suite.off.aimedAny && Math.abs(suite.off.yaw ?? 0) < 0.01 && Math.abs(suite.off.pitch ?? 0) < 0.01, JSON.stringify(suite.off))
  if (suite.hasBlink) check('on again: blinking resumes', suite.back.blinkPeak >= 0.95, 'peak ' + suite.back.blinkPeak.toFixed(2))
}
if (suite.fadeEnd !== undefined) {
  check('crossfade: a cut leaves nothing blending out', suite.cut === 0, 'fading ' + suite.cut)
  check('crossfade: a fade has one clip leaving at first', suite.fadeStart === 1 && suite.fadeMid === 1, suite.fadeStart + ' then ' + suite.fadeMid)
  check('crossfade: it is over after the fade time', suite.fadeEnd === 0, 'fading ' + suite.fadeEnd)
}

// ---- 2. the right-click menu and the settings ----
const rightClick = async (x, y) => {
  const before = (await lastMenu())?.count ?? 0
  for (const type of ['mousePressed', 'mouseReleased']) await c.send('Input.dispatchMouseEvent', { type, x, y, button: 'right', buttons: type === 'mousePressed' ? 2 : 0, clickCount: 1 })
  return waitFor('menu', async () => { const m = await lastMenu(); return m && m.count > before ? m : null }, 4000)
}
const body = await ev(`(() => { const r = document.getElementById('stage').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height * 0.6) } })()`)
// The page asks the menu about the character, so give it the moment it needs to shape the window.
await sleep(600)
let menu = await rightClick(body.x, body.y)
check('the right-click menu opens on the character', menu, JSON.stringify(menu?.items?.map(i => i.label)))
if (!menu) stop(1)
const entry = (m, label) => m.items.find(i => i.label === label)
check('"Blink and look around" is offered only when the model can blink or look', !!entry(menu, 'Blink and look around') === !!canLife, 'supports ' + canLife)
const randomMoves = entry(menu, 'Random moves')
check('"Random moves" lists Off, 2, 5 and 10 minutes with Off chosen', randomMoves && randomMoves.sub.length === 4 && randomMoves.sub[0].checked && randomMoves.sub.slice(1).every(i => !i.checked), JSON.stringify(randomMoves?.sub?.map(i => i.label + (i.checked ? '*' : ''))))

const life = () => ev(`window.mate.getLife()`)
check('the page starts with the defaults (on, moves off)', JSON.stringify(await life()) === JSON.stringify({ lifelike: true, idleMoves: 0 }), JSON.stringify(await life()))

if (canLife) {
  check('the menu entry starts ticked', entry(menu, 'Blink and look around').checked === true && entry(menu, 'Blink and look around').type === 'checkbox')
  await pick(['Blink and look around'])
  check('unticking it reaches the page', await waitFor('life off', async () => (await life()).lifelike === false), JSON.stringify(await life()))
  check('and settings.json', await waitFor('saved off', () => readSettings().lifelike === false), 'lifelike ' + readSettings().lifelike)
  menu = await rightClick(body.x, body.y)
  check('the menu shows it unticked next time', menu && entry(menu, 'Blink and look around').checked === false)
  await pick(['Blink and look around'])
  check('ticking it again brings it back', await waitFor('life on', async () => (await life()).lifelike === true), JSON.stringify(await life()))
  await waitFor('saved on', () => readSettings().lifelike === true, 3000)
}

// ---- 3. random moves, with the long timers shortened ----
await ev(`(() => {
  const real = window.setTimeout.bind(window); window.__delays = []
  window.setTimeout = (fn, ms, ...rest) => { if (ms >= 60000) { window.__delays.push(ms); ms = 1500 } return real(fn, ms, ...rest) }
  return 'ok'
})()`)
// Remember an animation first, so a move that leaked into the saved choice would show.
const idle = await ev(`(() => { const select = document.getElementById('animation'); return { value: select.value, options: [...select.options].map(o => o.value + ':' + o.textContent) } })()`)
console.log('animation menu ' + JSON.stringify(idle))
await ev(`window.mate.rememberPrefs({ animation: ${JSON.stringify(idle.value)} })`)
// Per-character choices are stored under characters[i].prefs.
const savedAnimation = () => readSettings().characters?.[0]?.prefs?.animation
await waitFor('prefs saved', () => savedAnimation() === idle.value, 4000)
const savedBefore = savedAnimation()
check('the chosen animation is remembered before the moves start', savedBefore !== undefined && savedBefore === idle.value, String(savedBefore))

const moveNow = () => ev(`document.getElementById('shell').dataset.move ?? null`)
// Nothing moves while the setting is off.
await sleep(3500)
check('moves are off by default: nothing plays over 3.5 s', (await moveNow()) === null)

menu = await rightClick(body.x, body.y)
await pick(['Random moves', 'Every 2 minutes'])
check('picking "Every 2 minutes" reaches the page', await waitFor('moves 2', async () => (await life()).idleMoves === 2), JSON.stringify(await life()))
check('and settings.json', await waitFor('saved moves', () => readSettings().idleMoves === 2), 'idleMoves ' + readSettings().idleMoves)
const delays = await ev(`window.__delays`)
check('the page waited 1.5 to 2.5 minutes for the first move', delays.length >= 1 && delays.at(-1) >= 90000 && delays.at(-1) <= 150000, JSON.stringify(delays))

const started = await waitFor('move', moveNow, 12000)
check('a move starts', started !== null, 'move ' + started)
const returned = started && await waitFor('return', async () => (await moveNow()) === null, 60000)
check('the move ends and the chosen animation comes back', returned !== null && returned !== false, 'move ' + (await moveNow()))
check('the animation menu shows the chosen animation again', (await ev(`document.getElementById('animation').value`)) === idle.value)
await sleep(800)
check('the move was not saved as the character\'s animation', savedAnimation() === savedBefore, String(savedAnimation()))
const second = await waitFor('second move', moveNow, 12000)
check('another move follows after the return', second !== null, 'move ' + second)
await waitFor('second return', async () => (await moveNow()) === null, 60000)

// Off stops them.
menu = await rightClick(body.x, body.y)
await pick(['Random moves', 'Off'])
await waitFor('moves off', async () => (await life()).idleMoves === 0)
await sleep(300)
const quiet = await (async () => { for (const t0 = Date.now(); Date.now() - t0 < 4500;) { if ((await moveNow()) !== null) return false; await sleep(120) } return true })()
check('turning it Off stops the moves', quiet)

// Motion off stops them too, and back on they resume.
menu = await rightClick(body.x, body.y)
await pick(['Random moves', 'Every 2 minutes'])
await waitFor('moves 2 again', async () => (await life()).idleMoves === 2)
await ev(`document.getElementById('motion').click()`)
await sleep(300)
const stillWhileOff = await (async () => { for (const t0 = Date.now(); Date.now() - t0 < 5000;) { if ((await moveNow()) !== null) return false; await sleep(120) } return true })()
check('with Motion off no move plays', stillWhileOff && !(await motionOn()))
await ev(`document.getElementById('motion').click()`)
check('Motion back on: moves play again', (await waitFor('move after motion', moveNow, 14000)) !== null)

// ---- 4. nothing broke ----
const errors = c.events.filter(e => (e.method === 'Runtime.exceptionThrown') || (e.method === 'Log.entryAdded' && e.params.entry.level === 'error')).map(e => JSON.stringify(e.params).slice(0, 300))
check('the page logged no errors', errors.length === 0, errors.join(' | '))

const failed = results.filter(r => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
stop(failed.length ? 1 : 0)
