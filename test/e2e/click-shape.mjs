// Click areas ("Box" and "Outline") on a real launch (isolated profile).
// args: <exe or app folder> <scratch folder> <model> [outline|box]
//
// What it checks, against the real app and the real Windows window system:
//   - the page shapes the window (classes on #shell, shapes the main process receives);
//   - which window owns a screen point (WindowFromPoint, read-only): a point away from the character falls
//     through to whatever is behind, the character, the controls and the edge ring are still caught;
//   - the whole window is caught while the pointer is on the character, and let go again after a moment;
//   - dragging the character by its body moves the window; a tap on the head is a headpat;
//   - zoom and a window resize re-shape the window;
//   - the shape never cuts the character off (screen pixels with the shape on and off are the same);
//   - the right-click menu is built and its choices reach the page;
//   - click-through and a crashed renderer both drop the shape.
// The real mouse is never moved and no click is made on the desktop: the page is driven with synthetic
// input over the DevTools protocol, and the main process is inspected (the native menu is stubbed, the
// shape calls are logged). Screen pixels are compared as numbers only; no picture is written.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const [target, here, model, mode = 'outline'] = process.argv.slice(2)
const port = 9398, inspectPort = 9399
const sleep = ms => new Promise(r => setTimeout(r, ms))
const launcher = target.toLowerCase().endsWith('.exe') ? [target, []] : [join(target, 'node_modules', 'electron', 'dist', 'electron.exe'), [target]]
const root = join(here, 'e2e-click-shape-' + mode); rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true })
const START = { x: 200, y: 150, width: 330, height: 420 }
writeFileSync(join(root, 'settings.json'), JSON.stringify({ clickArea: mode, characters: [{ path: model, bounds: START, zoom: 1 }] }))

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

// ---- main process (Node inspector): read-only, plus logging of the shape and menu calls ----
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
  const { BrowserWindow, Menu } = process.mainModule.require('electron')
  globalThis.__probe = { shapes: [], menus: [], lastMenu: null }
  globalThis.__win = () => BrowserWindow.getAllWindows().find(x => x.webContents.getURL().startsWith('mate://app/'))
  const proto = BrowserWindow.prototype, setShape = proto.setShape
  proto.setShape = function (rects) { __probe.shapes.push({ at: Date.now(), rects: JSON.parse(JSON.stringify(rects)) }); return setShape.call(this, rects) }
  const walk = items => items.map(item => ({ label: item.label, type: item.type, checked: item.checked, enabled: item.enabled, sub: item.submenu ? walk(item.submenu.items) : undefined }))
  Menu.prototype.popup = function () { __probe.lastMenu = this; __probe.menus.push({ at: Date.now(), items: walk(this.items) }) } // nothing is shown
  return 'ok'
})()`)
const appWindow = '__win()'
const mainInfo = () => mainEval(`(() => { const { screen } = process.mainModule.require('electron'); const w = ${appWindow}; return { hwnd: Number(w.getNativeWindowHandle().readBigUInt64LE(0)), bounds: w.getContentBounds(), outer: w.getBounds(), scale: screen.getDisplayMatching(w.getBounds()).scaleFactor, onTop: w.isAlwaysOnTop() } })()`)
const lastShape = () => mainEval(`(() => { const s = __probe.shapes.at(-1); return s ? { at: s.at, rects: s.rects, count: __probe.shapes.length } : null })()`)

// ---- the page (DevTools protocol) ----
let page = null
for (const t0 = Date.now(); !page && Date.now() - t0 < 30000;) {
  await sleep(150)
  page = ((await get(port, '/json')) ?? []).find(x => x.type === 'page' && x.url.startsWith('mate://app/'))
}
if (!page) { console.log('no window'); stop(1) }
const c = await connect(page.webSocketDebuggerUrl)
await c.send('Runtime.enable'); await c.send('Performance.enable')
const ev = async x => {
  const r = await c.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })
  return r.result?.exceptionDetails ? 'EXC ' + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text) : r.result?.result?.value
}
const mouse = (type, x, y, extra = {}) => c.send('Input.dispatchMouseEvent', { type, x, y, button: 'none', buttons: 0, ...extra })
const state = () => ev(`(() => { const s = document.getElementById('shell'); return { shaped: s.classList.contains('shaped'), engaged: s.classList.contains('engaged'), dragging: s.classList.contains('dragging'), clickThrough: s.classList.contains('click-through'), hasAvatar: s.classList.contains('has-avatar'), w: innerWidth, h: innerHeight, sx: screenX, sy: screenY } })()`)
const waitFor = async (what, test, ms = 8000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms;) { const v = await test(); if (v) return v; await sleep(60) }
  return null
}

// ---- Windows: which window owns a screen point; raw pixels of a screen rectangle (read-only) ----
const powershell = script => {
  const run = spawnSync('powershell', ['-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', maxBuffer: 64 << 20 })
  if (run.status !== 0) throw new Error('powershell failed: ' + run.stderr.slice(0, 500))
  return run.stdout.trim()
}
const NATIVE = `
Add-Type -ReferencedAssemblies System.Drawing @"
using System; using System.Runtime.InteropServices;
public static class W {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
"@
[W]::SetProcessDPIAware() | Out-Null
`
const toScreen = async points => mainEval(`(() => { const { screen } = process.mainModule.require('electron'); const b = ${appWindow}.getContentBounds(); return ${JSON.stringify(points)}.map(p => screen.dipToScreenPoint({ x: b.x + p.x, y: b.y + p.y })) })()`)
// Window-local points -> true where the app's own window catches the point.
async function hits(points) {
  const [info, screenPoints] = [await mainInfo(), await toScreen(points)]
  // A flat list of x, y pairs: a nested one collapses when it holds a single point.
  const flat = screenPoints.flatMap(p => [p.x, p.y]).join(',')
  const out = JSON.parse(powershell(NATIVE + `
$flat = @(${flat}); $out = @()
for ($i = 0; $i -lt $flat.Count; $i += 2) { $p = New-Object W+POINT; $p.X = $flat[$i]; $p.Y = $flat[$i + 1]; $out += [W]::GetAncestor([W]::WindowFromPoint($p), 2).ToInt64() }
ConvertTo-Json -Compress -InputObject @($out)
`))
  if (out.length !== points.length) throw new Error('hit test answered ' + out.length + ' points for ' + points.length)
  return out.map(root => root === info.hwnd)
}
// BGRA bytes of the app window's rectangle on screen.
async function grab() {
  const info = await mainInfo()
  const [origin, far] = await toScreen([{ x: 0, y: 0 }, { x: info.bounds.width, y: info.bounds.height }])
  const w = far.x - origin.x, h = far.y - origin.y, file = join(root, 'grab.bin')
  powershell(NATIVE + `
$bmp = New-Object System.Drawing.Bitmap ${w}, ${h}
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen(${origin.x}, ${origin.y}, 0, 0, (New-Object System.Drawing.Size ${w}, ${h}), [System.Drawing.CopyPixelOperation]::SourceCopy)
$data = $bmp.LockBits((New-Object System.Drawing.Rectangle 0, 0, ${w}, ${h}), 'ReadOnly', 'Format32bppArgb')
$bytes = New-Object byte[] ($data.Stride * ${h})
[System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $bytes, 0, $bytes.Length)
$bmp.UnlockBits($data); $g.Dispose(); $bmp.Dispose()
[IO.File]::WriteAllBytes('${file.replaceAll('\\', '\\\\')}', $bytes)
`)
  const data = readFileSync(file); rmSync(file)
  return { data, w, h }
}
// A capture that came back as one flat colour proves nothing, so it must be noticed (a flat black frame once made a
// comparison pass for no reason). Returns how many distinct colours (5 bits per channel) the picture holds.
function colourCount(g) {
  const seen = new Set()
  for (let i = 0; i < g.w * g.h && seen.size < 64; i++) { const o = i * 4; seen.add((g.data[o + 2] >> 3) << 10 | (g.data[o + 1] >> 3) << 5 | g.data[o] >> 3) }
  return seen.size
}

// ---- geometry helpers (window pixels) ----
const CELL = 4
const inside = (rects, x, y) => rects.some(r => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height)
function raster(rects, width, height) {
  const cols = Math.ceil(width / CELL), rows = Math.ceil(height / CELL), cells = new Uint8Array(cols * rows)
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) cells[j * cols + i] = inside(rects, i * CELL + CELL / 2, j * CELL + CELL / 2) ? 1 : 0
  return { cols, rows, cells }
}
const coverage = grid => grid.cells.reduce((a, b) => a + b, 0) / grid.cells.length
// The point inside (covered = true) or outside (covered = false) the shape that is farthest from the other kind.
function deepest(grid, covered, allowed) {
  let best = null
  const other = []
  for (let j = 0; j < grid.rows; j++) for (let i = 0; i < grid.cols; i++) if (!!grid.cells[j * grid.cols + i] !== covered) other.push([i, j])
  for (let j = 2; j < grid.rows - 2; j++) for (let i = 2; i < grid.cols - 2; i++) {
    if (!!grid.cells[j * grid.cols + i] !== covered) continue
    const x = i * CELL + CELL / 2, y = j * CELL + CELL / 2
    if (!allowed(x, y)) continue
    let nearest = Infinity
    for (const [a, b] of other) { const d = (a - i) ** 2 + (b - j) ** 2; if (d < nearest) nearest = d }
    if (!best || nearest > best.nearest) best = { x, y, nearest: other.length ? nearest : 1e9 }
  }
  return best && { x: best.x, y: best.y, clearance: Math.sqrt(best.nearest) * CELL }
}
const domRects = selector => ev(`[...document.querySelectorAll(${JSON.stringify(selector)})].filter(e => e.getClientRects().length).map(e => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height } })`)
const interfaceRects = () => domRects('.handle > *, .controls, #bubble, #welcome')

// =============================== the run ===============================
const boot = Date.now()
await waitFor('avatar', async () => (await state()).hasAvatar, 40000)
check('character loads', (await state()).hasAvatar, (Date.now() - boot) + ' ms')
const shapedState = await waitFor('shaped', async () => { const s = await state(); return s.shaped ? s : null }, 10000)
check('window is shaped once the character has been read', shapedState?.shaped === true && shapedState.engaged === false, JSON.stringify(shapedState))
// Motion is off while the geometry is measured, so the silhouette holds still (it goes back on for the cost test).
await ev(`(() => { const m = document.getElementById('motion'); if (m.getAttribute('aria-pressed') === 'true') m.click() })()`)
await sleep(2400)

const info = await mainInfo()
const W = info.bounds.width, H = info.bounds.height
console.log('window', JSON.stringify(info.bounds), 'scale', info.scale, 'alwaysOnTop', info.onTop)
let rest = (await lastShape())?.rects ?? []
check('a rest shape was sent to the main process', rest.length > 0, rest.length + ' rectangles')
const ui = await interfaceRects()
const grid = raster(rest, W, H)
console.log('rest shape covers', (coverage(grid) * 100).toFixed(1) + '% of the window')
check('rest shape leaves most of the window click-through', coverage(grid) < 0.85, (coverage(grid) * 100).toFixed(1) + '% covered')

const clear = (x, y, m = 14) => !ui.some(r => x >= r.x - m && x < r.x + r.width + m && y >= r.y - m && y < r.y + r.height + m)
const empty = deepest(grid, false, (x, y) => clear(x, y) && y > 60 && y < H - 80)
const body = deepest(grid, true, (x, y) => clear(x, y) && y > 60 && y < H - 80)
check('found a point away from the character and one on it', empty && body, `empty ${JSON.stringify(empty)} body ${JSON.stringify(body)}`)
if (!empty || !body) { console.log(JSON.stringify({ rest, ui })); stop(1) }
// While the pointer is on the character (or the window was resized under it) the window is engaged and holds no
// shape, so measuring a shape means letting the pointer go first. Tries a few spots away from the middle.
const release = async () => {
  for (const spot of [empty, { x: 25, y: Math.round(H / 2) }, { x: W - 25, y: Math.round(H / 2) }]) {
    await mouse('mouseMoved', spot.x, spot.y)
    if (await waitFor('released', async () => (await state()).engaged === false, 3000)) return true
  }
  return false
}
const edge = { x: 3, y: Math.round(H / 2) }
const control = (await domRects('.toolbar button, .handle > *'))[0]
const controlPoint = { x: control.x + control.width / 2, y: control.y + control.height / 2 }

// ---- 1. geometry at rest: which window owns each point ----
let h = await hits([empty, body, edge, controlPoint])
check('a point away from the character falls through to the window behind', h[0] === false)
check('a point on the character is caught', h[1] === true)
check('the edge ring is caught, so the window can still be resized', h[2] === true)
check('the controls are caught even while faded out', h[3] === true)
check('controls are hidden while the pointer is away', await ev(`getComputedStyle(document.querySelector('.toolbar')).opacity`) === '0')

// ---- 2. engage and release ----
const sentBefore = (await lastShape()).count
await mouse('mouseMoved', body.x, body.y)
await sleep(300)
let st = await state()
check('window engages as the pointer reaches the character', st.engaged === true)
const engagedShape = await lastShape()
check('nothing is clipped while engaged (empty shape sent)', engagedShape.count > sentBefore && engagedShape.rects.length === 0, 'calls ' + sentBefore + ' -> ' + engagedShape.count)
h = await hits([empty])
check('the whole window catches clicks while engaged', h[0] === true)
await sleep(300)
check('controls appear while engaged', await ev(`getComputedStyle(document.querySelector('.toolbar')).opacity`) === '1')
await mouse('mouseMoved', empty.x, empty.y)
await sleep(300)
check('window stays engaged for a moment after the pointer leaves', (await state()).engaged === true)
await sleep(1000)
st = await state()
check('window lets go after the grace period', st.engaged === false && st.shaped === true)
const back = await lastShape()
check('the same rest shape is re-applied', back.rects.length === rest.length && JSON.stringify(back.rects) === JSON.stringify(rest), back.rects.length + ' vs ' + rest.length)
h = await hits([empty])
check('the corner falls through again', h[0] === false)

// Keyboard: Tab onto a faded control must bring the controls up and keep the whole window live, without the pointer.
await c.send('Emulation.setFocusEmulationEnabled', { enabled: true })
const key = async (type, name, code) => c.send('Input.dispatchKeyEvent', { type, key: name, code, windowsVirtualKeyCode: code === 'Tab' ? 9 : 27 })
await key('keyDown', 'Tab', 'Tab'); await key('keyUp', 'Tab', 'Tab')
await sleep(400)
st = await state()
const focusedStyle = await ev(`(() => { const a = document.activeElement; return { tag: a?.tagName, visible: a ? getComputedStyle(a).opacity : null, outline: a ? getComputedStyle(a).outlineStyle : null, onToolbar: !!a?.closest('.toolbar, .handle, .pickers') } })()`)
check('Tab reaches a control and the controls show without the pointer', st.engaged === true && focusedStyle.onToolbar && focusedStyle.visible === '1', JSON.stringify({ engaged: st.engaged, ...focusedStyle }))
check('the focused control shows a focus ring', focusedStyle.outline !== 'none', focusedStyle.outline)
h = await hits([empty])
check('the whole window is live while a control has keyboard focus', h[0] === true)
await ev(`document.activeElement?.blur()`)
await waitFor('released', async () => (await state()).engaged === false, 4000)
check('the window lets go again once focus leaves', (await state()).engaged === false)

// ---- 3. drag by the body, and a tap on the head ----
await mouse('mouseMoved', body.x, body.y)
await sleep(250)
const s0 = await state(), b0 = (await mainInfo()).bounds
const origin = { x: s0.sx + body.x, y: s0.sy + body.y }
await mouse('mousePressed', body.x, body.y, { button: 'left', buttons: 1, clickCount: 1 })
let mid = null, last = { x: body.x, y: body.y }
for (let step = 1; step <= 8; step++) {
  // A real pointer stays where it is while the window moves under it: aim for that screen position.
  const cur = await state()
  last = { x: origin.x + step * 8 - cur.sx, y: origin.y + step * 5 - cur.sy }
  await mouse('mouseMoved', last.x, last.y, { button: 'left', buttons: 1 })
  await sleep(70)
  if (step === 4) mid = await state()
}
check('the page marks the window as being dragged', mid?.dragging === true)
await mouse('mouseReleased', last.x, last.y, { button: 'left', buttons: 0, clickCount: 1 })
await sleep(400)
const b1 = (await mainInfo()).bounds, s1 = await state()
const moved = { x: b1.x - b0.x, y: b1.y - b0.y }
check('dragging the body moves the window by the pointer travel', Math.abs(moved.x - 64) <= 2 && Math.abs(moved.y - 40) <= 2, 'moved ' + JSON.stringify(moved) + ' of 64,40')
check('dragging keeps the window size', b1.width === b0.width && b1.height === b0.height, b1.width + 'x' + b1.height + ' from ' + b0.width + 'x' + b0.height)
check('the dragging state ends with the press', s1.dragging === false)
check('the character was not patted by a drag', (await ev(`document.querySelectorAll('.heart').length`)) === 0)

await mouse('mouseMoved', empty.x, empty.y)
await sleep(1200)
const stageBox = (await domRects('#stage'))[0]
// Where the head is depends on the model (the avatar projects its head bone), so find it by tapping a coarse grid and
// seeing where hearts appear. A tap away from the head does nothing, so it costs no cooldown.
const tapHearts = async (fx, fy) => {
  const at = { x: stageBox.x + stageBox.width * fx, y: stageBox.y + stageBox.height * fy }
  await ev(`document.querySelectorAll('.heart').forEach(heart => heart.remove())`)
  await mouse('mouseMoved', at.x, at.y)
  await mouse('mousePressed', at.x, at.y, { button: 'left', buttons: 1, clickCount: 1 })
  await sleep(80)
  await mouse('mouseReleased', at.x, at.y, { button: 'left', buttons: 0, clickCount: 1 })
  await sleep(120)
  const patted = (await ev(`document.querySelectorAll('.heart').length`)) > 0
  if (patted) await sleep(2600) // a pat has a cooldown
  return patted
}
// The head is a small disc, so scan the upper part finely (row by row) and stop at the first spot that gives hearts.
let headSpot = null
scan: for (let fy = 0.02; fy < 0.45; fy += 0.025) for (let fx = 0.3; fx < 0.71; fx += 0.03) {
  if (await tapHearts(fx, fy)) { headSpot = { fx, fy }; break scan }
}
console.log('head found at', JSON.stringify(headSpot && [+headSpot.fx.toFixed(2), +headSpot.fy.toFixed(2)]))
check('a tap somewhere on the picture finds the head (hearts)', !!headSpot)
check('a tap on the lower body gives no hearts', !(await tapHearts(0.5, 0.75)))
check('a tap inside the old half-screen box but off the head gives no hearts', !(await tapHearts(0.25, 0.35)))
await sleep(2700)
const tapSpot = headSpot ?? { fx: 0.5, fy: 0.2 }
const head = { x: stageBox.x + stageBox.width * tapSpot.fx, y: stageBox.y + stageBox.height * tapSpot.fy }
await mouse('mouseMoved', head.x, head.y)
await ev(`document.querySelectorAll('.heart').forEach(heart => heart.remove())`)
await mouse('mousePressed', head.x, head.y, { button: 'left', buttons: 1, clickCount: 1 })
await sleep(80)
await mouse('mouseReleased', head.x, head.y, { button: 'left', buttons: 0, clickCount: 1 })
const tapAt = Date.now()
await sleep(250)
check('a tap on the head sprinkles hearts', (await ev(`document.querySelectorAll('.heart').length`)) > 0)
await mouse('mouseMoved', empty.x, empty.y)
await sleep(Math.max(0, 1300 - (Date.now() - tapAt)))
check('the window stays drawn while the hearts float outside the outline', (await state()).engaged === true)
await waitFor('released', async () => (await state()).engaged === false, 4500)
check('and lets go once they are gone', (await state()).engaged === false, (Date.now() - tapAt) + ' ms after the tap')

// ---- 4. zoom and resize re-shape the window ----
const b2 = (await mainInfo()).bounds
rest = (await lastShape()).rects
const gridBefore = raster(rest, b2.width, b2.height)
await ev(`(() => { const z = document.getElementById('zoom'); z.value = '0.6'; z.dispatchEvent(new Event('input', { bubbles: true })) })()`)
await sleep(800)
const zoomed = await lastShape()
const gridZoom = raster(zoomed.rects, b2.width, b2.height)
check('zooming out shrinks the shape', coverage(gridZoom) < coverage(gridBefore) - 0.01, (coverage(gridBefore) * 100).toFixed(1) + '% -> ' + (coverage(gridZoom) * 100).toFixed(1) + '%')
const uiNow = await interfaceRects()
const gone = deepest({ ...gridZoom, cells: gridZoom.cells.map((v, i) => (!v && gridBefore.cells[i] ? 0 : 1)) }, false, (x, y) => !uiNow.some(r => x >= r.x - 14 && x < r.x + r.width + 14 && y >= r.y - 14 && y < r.y + r.height + 14))
if (gone) { h = await hits([gone]); check('a spot the character just left falls through', h[0] === false, JSON.stringify(gone)) }
else check('a spot the character just left falls through', false, 'no such spot found')
await ev(`(() => { const z = document.getElementById('zoom'); z.value = '1'; z.dispatchEvent(new Event('input', { bubbles: true })) })()`)
await sleep(800)

// A shape does not follow a resize by itself, so the page has to send it again.
// Where the character sits across the window: the middle of the shape's covered cells, leaving out the
// edge ring and the interface rectangles (they do not move with the character).
const characterCentre = (rects, width, height, uiRects) => {
  const g = raster(rects, width, height)
  let sum = 0, count = 0
  for (let j = 0; j < g.rows; j++) for (let i = 0; i < g.cols; i++) {
    if (!g.cells[j * g.cols + i]) continue
    const x = i * CELL + CELL / 2, y = j * CELL + CELL / 2
    if (x < 12 || x > width - 12 || y < 12 || y > height - 12) continue
    if (uiRects.some(r => x >= r.x - 6 && x < r.x + r.width + 6 && y >= r.y - 6 && y < r.y + r.height + 6)) continue
    sum += x; count++
  }
  return count ? sum / count : null
}
const centreBefore = characterCentre((await lastShape()).rects, b2.width, b2.height, await interfaceRects())
const callsBeforeResize = (await lastShape()).count
await mainEval(`(() => { const w = ${appWindow}; const b = w.getBounds(); w.setBounds({ x: b.x, y: b.y, width: b.width + 90, height: b.height + 70 }) })()`)
await sleep(1200)
await release()
const grown = await lastShape(), b3 = (await mainInfo()).bounds
check('a resize sends a fresh shape', grown.count > callsBeforeResize, 'calls ' + callsBeforeResize + ' -> ' + grown.count)
check('the fresh shape fits the new window', grown.rects.every(r => r.x + r.width <= b3.width + 1 && r.y + r.height <= b3.height + 1), b3.width + 'x' + b3.height)
const centreAfter = characterCentre(grown.rects, b3.width, b3.height, await interfaceRects())
check('the character stays inside the shape after a resize (it re-centres by half the growth)', centreBefore !== null && centreAfter !== null && Math.abs((centreAfter - centreBefore) - 45) <= 22, 'centre ' + centreBefore?.toFixed(1) + ' -> ' + centreAfter?.toFixed(1))
await mainEval(`(() => { const w = ${appWindow}; const b = w.getBounds(); w.setBounds({ x: b.x, y: b.y, width: b.width - 90, height: b.height - 70 }) })()`)
await sleep(1200)

// ---- 5. the shape never cuts the character off ----
await ev(`(() => { const m = document.getElementById('motion'); if (m.getAttribute('aria-pressed') === 'true') m.click() })()`)
await mouse('mouseMoved', empty.x, empty.y)
await sleep(1800)
const interfaceNow = await interfaceRects()
const pixelScale = (await mainInfo()).scale // screen pixels per window pixel
const masked = (x, y) => interfaceNow.some(r => x / pixelScale >= r.x - 3 && x / pixelScale < r.x + r.width + 3 && y / pixelScale >= r.y - 3 && y / pixelScale < r.y + r.height + 3)
const differing = (a, b) => {
  let changed = 0, total = 0
  for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) {
    if (masked(x, y)) continue
    const i = (y * a.w + x) * 4
    total++
    if (Math.abs(a.data[i] - b.data[i]) > 24 || Math.abs(a.data[i + 1] - b.data[i + 1]) > 24 || Math.abs(a.data[i + 2] - b.data[i + 2]) > 24) changed++
  }
  return { changed, total, percent: +(changed / total * 100).toFixed(3) }
}
st = await state()
check('the window is shaped and at rest before the pixel comparison', st.shaped === true && st.engaged === false, JSON.stringify(st))
const shapedA = await grab(), shapedB = await grab()
await ev(`window.mate.setClickArea('window')`)
await waitFor('unshaped', async () => (await state()).shaped === false, 4000)
await sleep(900)
const whole = await grab()
check('the screen capture holds a real picture, not one flat colour', Math.min(colourCount(shapedA), colourCount(whole)) >= 8, 'distinct colours (5 bits): ' + colourCount(shapedA) + ' shaped, ' + colourCount(whole) + ' whole window')
const noise = differing(shapedA, shapedB), effect = differing(shapedA, whole)
check('the shape does not cut off any of the character', effect.percent <= Math.max(0.15, noise.percent * 3), 'shaped vs whole window ' + JSON.stringify(effect) + '; shaped vs shaped (noise) ' + JSON.stringify(noise))
// The comparison must be able to fail: a deliberately small shape does cut the picture.
await mainEval(`(() => { ${appWindow}.setShape([{ x: 0, y: 0, width: 30, height: 30 }]) })()`)
await sleep(700)
const cut = await grab()
await mainEval(`(() => { ${appWindow}.setShape([]) })()`)
const control2 = differing(whole, cut)
check('the comparison does notice a cut-off picture (negative control)', control2.percent > 0.5, JSON.stringify(control2))
await ev(`window.mate.setClickArea(${JSON.stringify(mode)})`)
await waitFor('reshaped', async () => (await state()).shaped === true, 6000)
await sleep(600)

// ---- 6. cost of reading the character's outline ----
await ev(`(() => { const m = document.getElementById('motion'); if (m.getAttribute('aria-pressed') !== 'true') m.click() })()`)
const tree = `$all = Get-CimInstance Win32_Process; $ids = @(${child.pid}); $added = $true; while ($added) { $added = $false; foreach ($p in $all) { if ($ids -contains $p.ParentProcessId -and $ids -notcontains $p.ProcessId) { $ids += $p.ProcessId; $added = $true } } }; `
const cpu = seconds => JSON.parse(powershell(tree + `$a = Get-Process -Id $ids -ErrorAction SilentlyContinue; $c0 = ($a | Measure-Object CPU -Sum).Sum; Start-Sleep ${seconds}; $b = Get-Process -Id $ids -ErrorAction SilentlyContinue; $c1 = ($b | Measure-Object CPU -Sum).Sum; @{ cpuPercentOfOneCore = [math]::Round(($c1 - $c0) / ${seconds} * 100, 1) } | ConvertTo-Json -Compress`)).cpuPercentOfOneCore
const metric = async () => Object.fromEntries((await c.send('Performance.getMetrics')).result.metrics.map(m => [m.name, m.value]))
const cost = {}
for (const area of ['window', mode, 'window', mode]) {
  await ev(`window.mate.setClickArea(${JSON.stringify(area)})`)
  await sleep(1500)
  const m0 = await metric(), seconds = 6
  const percent = cpu(seconds)
  const m1 = await metric()
  ;(cost[area] ??= []).push({ pageTaskMsPerSecond: Math.round((m1.TaskDuration - m0.TaskDuration) / seconds * 1000), pageScriptMsPerSecond: Math.round((m1.ScriptDuration - m0.ScriptDuration) / seconds * 1000), allProcessesCpuPercent: percent })
}
console.log('cost (motion on)', JSON.stringify(cost))
const mean = (list, key) => list.reduce((a, r) => a + r[key], 0) / list.length
const extra = mean(cost[mode], 'pageTaskMsPerSecond') - mean(cost.window, 'pageTaskMsPerSecond')
check('reading the outline costs the page under 8% of a core', extra < 80, 'extra page task time ' + Math.round(extra) + ' ms per second')
await ev(`window.mate.setClickArea(${JSON.stringify(mode)})`)
await sleep(800)

// ---- 7. the right-click menu ----
const menusBefore = await mainEval(`__probe.menus.length`)
const rightClick = async (x, y) => {
  await mouse('mouseMoved', x, y)
  await mouse('mousePressed', x, y, { button: 'right', buttons: 2, clickCount: 1 })
  await mouse('mouseReleased', x, y, { button: 'right', buttons: 0, clickCount: 1 })
  await sleep(500)
}
await rightClick(controlPoint.x, controlPoint.y)
check('right-clicking a control does not open the character menu', (await mainEval(`__probe.menus.length`)) === menusBefore)
await rightClick(body.x, body.y)
const menus = await mainEval(`__probe.menus`)
check('right-clicking the character opens the menu', menus.length === menusBefore + 1)
const top = menus.at(-1)?.items ?? []
const labels = top.filter(i => i.type !== 'separator').map(i => i.label)
console.log('menu', JSON.stringify(labels))
for (const wanted of ['Size', 'Click area', 'Add another character', 'Save screenshot', 'Close this character']) check('menu offers "' + wanted + '"', labels.includes(wanted))
const area = top.find(i => i.label === 'Click area')?.sub ?? []
check('the click-area choices are all offered and the current one is ticked', area.length === 3 && area.every(i => i.enabled) && area.filter(i => i.checked).length === 1, JSON.stringify(area.map(i => i.label + (i.checked ? '*' : ''))))
const pick = path => mainEval(`(() => { let items = __probe.lastMenu.items; let item; for (const label of ${JSON.stringify(path)}) { item = items.find(i => i.label === label); items = item?.submenu?.items ?? [] } if (!item) return false; item.click(); return true })()`)
check('the 150% size choice reaches the page', (await pick(['Size', '150%'])) && (await waitFor('zoom', async () => (await ev(`document.getElementById('zoom').value`)) === '1.5', 2000)) !== null)
await pick(['Size', 'Reset size'])
await sleep(300)
check('"Reset size" returns to 100%', (await ev(`document.getElementById('zoom').value`)) === '1')
if (mode === 'outline') {
  check('the window lets go after the menu', await release())
  const outlineCount = (await lastShape()).rects.length
  check('the page names the current click area', (await ev(`window.mate.getClickArea()`)) === 'outline')
  await pick(['Click area', 'Box around character'])
  await waitFor('area', async () => (await ev(`window.mate.getClickArea()`)) === 'box', 2000)
  check('the box choice reaches the main process', (await ev(`window.mate.getClickArea()`)) === 'box')
  await mouse('mouseMoved', body.x, body.y) // the engaged window holds no shape; this lets the next release send the new one
  await sleep(300)
  check('the box shape is sent after the pointer leaves', await release() && (await lastShape()).rects.length > 0)
  const asBox = await lastShape()
  check('the box shape has fewer rectangles than the outline', (await state()).shaped && asBox.rects.length < outlineCount, outlineCount + ' -> ' + asBox.rects.length + ' rectangles')
  await pick(['Click area', 'Character outline'])
  await waitFor('area', async () => (await ev(`window.mate.getClickArea()`)) === 'outline', 2000)
  check('the outline choice brings the outline back', (await ev(`window.mate.getClickArea()`)) === 'outline')
  await release()
}

// ---- 8. click-through drops the shape, turning it off brings the shape back ----
await mouse('mouseMoved', empty.x, empty.y)
await sleep(1200)
const beforeThrough = await lastShape()
check('a rest shape is in place before click-through', beforeThrough.rects.length > 0 && (await state()).shaped)
const accepted = await ev(`window.mate.clickThrough()`)
await sleep(600)
st = await state()
const afterThrough = await lastShape()
check('click-through is accepted', accepted === true)
check('click-through clears the shape and the shaped state', afterThrough.rects.length === 0 && st.shaped === false && st.clickThrough === true, 'rects ' + afterThrough.rects.length)
await mainEval(`process.mainModule.require('electron').app.emit('second-instance')`)
await sleep(1500)
st = await state()
const afterBack = await lastShape()
check('turning click-through off shapes the window again', st.clickThrough === false && st.shaped === true && afterBack.rects.length > 0, JSON.stringify(st))

// ---- 9. a crashed page leaves no shape behind ----
const calls = (await lastShape()).count
await mainEval(`(() => { ${appWindow}.webContents.forcefullyCrashRenderer() })()`)
await sleep(1500)
const crashed = await lastShape()
check('a crashed page drops the shape (the window catches clicks everywhere)', crashed.count > calls && crashed.rects.length === 0, 'calls ' + calls + ' -> ' + crashed.count)

// ---- report ----
const errors = c.events.filter(e => e.method === 'Runtime.exceptionThrown').map(e => e.params.exceptionDetails.exception?.description ?? e.params.exceptionDetails.text)
check('no uncaught exception in the page', errors.length === 0, errors.slice(0, 3).join(' | '))
const failed = results.filter(r => !r.ok)
console.log('\n' + (results.length - failed.length) + ' of ' + results.length + ' checks passed' + (failed.length ? '; failed: ' + failed.map(r => r.name).join('; ') : ''))
stop(failed.length ? 1 : 0)
