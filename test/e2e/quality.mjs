// The quality setting (Low / Normal / High) on a real launch (isolated profiles).
// args: <app folder or exe> <scratch folder> <model.vrm> [<model3.json> <live2dcubismcore.min.js>]
// Ports 9383 (page) and 9384 (Node inspector). About 3 minutes.
//
// What it checks, against the real app:
//   - a new profile starts at Normal, and an unknown saved value (`ultra`) also reads as Normal;
//   - the right-click menu and the tray menu both list Quality with the current level marked (the native menus are
//     stubbed, nothing is shown) and picking an entry changes the level in `settings.json`;
//   - a change reaches every window, each window loads its character again (a new canvas) and keeps the animation and
//     expression it had, and the other window follows;
//   - per level: the canvas size and whether the context was created with antialiasing; for a model with edges, how many
//     pixels of its outline are partly transparent (a smooth edge has many, a jagged one has none), read from a
//     transparent-background screenshot of the stage and reported as numbers only; process CPU while it moves;
//   - the level is still there after a restart.
// Not covered: how it looks on a display scaled above 100%, GPU memory, and the packaged exe unless one is passed.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const [target, here, modelArg, model3Arg, corePath, costArg] = process.argv.slice(2)
// The app saves a model's real path; a differently spelled one in a seeded profile would read as a different model and reset its saved choices.
const model = realpathSync(modelArg)
const model3 = model3Arg && existsSync(model3Arg) ? realpathSync(model3Arg) : null
const costModel = costArg && existsSync(costArg) ? realpathSync(costArg) : model
// The limits the app applies (kept in step with src/quality.cjs by test/quality.test.cjs)
const { QUALITY_LEVELS: LIMITS } = createRequire(import.meta.url)('../../src/quality.cjs')
const port = 9383, inspectPort = 9384
const sleep = ms => new Promise(r => setTimeout(r, ms))
const launcher = target.toLowerCase().endsWith('.exe') ? [target, []] : [join(target, 'node_modules', 'electron', 'dist', 'electron.exe'), [target]]
const START = { x: 200, y: 150, width: 330, height: 420 }

const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  [' + detail + ']' : '')) }
const get = async (p, path) => { try { return await (await fetch(`http://127.0.0.1:${p}${path}`)).json() } catch { return null } }
const note = (name, value) => console.log('NOTE ' + name + ': ' + JSON.stringify(value))

function connect(url) {
  const ws = new WebSocket(url)
  const ready = new Promise(r => ws.addEventListener('open', r))
  let id = 0; const wait = new Map()
  ws.addEventListener('message', e => {
    const m = JSON.parse(e.data)
    if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id) }
  })
  return ready.then(() => ({
    send: (method, params = {}) => new Promise(r => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })) }),
  }))
}

// Start the app on `root` (a profile folder) with `settings` written first; returns handles for the pages and main process.
async function launch(root, settings, { fresh = true } = {}) {
  if (fresh) { rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true }) }
  if (settings) writeFileSync(join(root, 'settings.json'), JSON.stringify(settings))
  const child = spawn(launcher[0], [...launcher[1], '--user-data-dir=' + root, '--remote-debugging-port=' + port, '--inspect=' + inspectPort], { stdio: 'ignore' })
  const app = { root, child }
  let main = null
  for (const t0 = Date.now(); !main && Date.now() - t0 < 30000;) {
    await sleep(150)
    const targets = await get(inspectPort, '/json')
    if (targets?.[0]) main = await connect(targets[0].webSocketDebuggerUrl)
  }
  if (!main) throw new Error('no inspector')
  app.mainEval = async expression => {
    const r = await main.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.result?.exceptionDetails) throw new Error('main: ' + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text))
    return r.result?.result?.value
  }
  // The native menus are stubbed so nothing is shown; the last menu of each kind is kept to be read and clicked.
  await app.mainEval(`(() => {
    const { Menu, Tray } = process.mainModule.require('electron')
    globalThis.__probe = { context: null, tray: null }
    Menu.prototype.popup = function () { __probe.context = this }
    const set = Tray.prototype.setContextMenu
    Tray.prototype.setContextMenu = function (menu) { __probe.tray = menu; return set.call(this, menu) }
    return 'ok'
  })()`)
  app.pick = (kind, path) => app.mainEval(`(() => {
    let items = __probe.${kind}?.items ?? []; let item
    for (const label of ${JSON.stringify(path)}) { item = items.find(i => i.label === label); items = item?.submenu?.items ?? [] }
    if (!item) return false
    item.click(); return true
  })()`)
  app.menuState = kind => app.mainEval(`(() => {
    const menu = __probe.${kind}; if (!menu) return null
    const item = menu.items.find(i => i.label === 'Quality'); if (!item) return { found: false }
    return { found: true, entries: item.submenu.items.map(i => ({ label: i.label, type: i.type, checked: i.checked })) }
  })()`)
  const pages = []
  for (const t0 = Date.now(); pages.length < (settings?.characters?.length ?? 1) && Date.now() - t0 < 30000;) {
    await sleep(150)
    const list = ((await get(port, '/json')) ?? []).filter(x => x.type === 'page' && x.url.startsWith('mate://app/'))
    if (list.length >= (settings?.characters?.length ?? 1)) {
      for (const entry of list) {
        const cdp = await connect(entry.webSocketDebuggerUrl)
        await cdp.send('Runtime.enable')
        const ev = async x => {
          const r = await cdp.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })
          return r.result?.exceptionDetails ? 'EXC ' + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text) : r.result?.result?.value
        }
        pages.push({ cdp, ev })
      }
    }
  }
  if (!pages.length) throw new Error('no window')
  app.pages = pages
  app.stop = () => { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']); return sleep(4000) }
  app.settings = () => JSON.parse(readFileSync(join(root, 'settings.json'), 'utf8'))
  return app
}
const waitFor = async (test, ms = 15000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms;) { const v = await test(); if (v) return v; await sleep(80) }
  return null
}

// What the page has drawn: the canvas size, whether its context smooths edges, and a marker to tell a new canvas from an old one.
const canvasInfo = page => page.ev(`(() => {
  const canvas = document.querySelector('#stage canvas'); if (!canvas) return null
  const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl')
  const stage = document.getElementById('stage')
  return { width: canvas.width, height: canvas.height, stageW: stage.clientWidth, stageH: stage.clientHeight, dpr: devicePixelRatio,
    antialias: gl ? gl.getContextAttributes().antialias : null, same: canvas === window.__seen, busy: document.getElementById('animation').disabled,
    animation: document.getElementById('animation').value, expression: document.getElementById('expression').value }
})()`)
const markCanvas = page => page.ev(`(() => { window.__seen = document.querySelector('#stage canvas'); return !!window.__seen })()`)
// Wait for a window to show a new canvas, finished loading.
const waitReloaded = page => waitFor(async () => { const i = await canvasInfo(page); return i && !i.same && !i.busy ? i : null })
const settled = page => waitFor(async () => { const i = await canvasInfo(page); return i && !i.busy ? i : null })

// Count partly transparent pixels in the stage, from a screenshot with a transparent background. Numbers only.
async function edges(page) {
  await page.cdp.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } })
  const box = await page.ev(`(() => { const r = document.getElementById('stage').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height } })()`)
  const shot = await page.cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, clip: { ...box, scale: 1 } })
  const data = shot.result.data
  return page.ev(`(async () => {
    const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,${data}')).blob())
    const cv = new OffscreenCanvas(bitmap.width, bitmap.height), g = cv.getContext('2d'); g.drawImage(bitmap, 0, 0)
    const px = g.getImageData(0, 0, bitmap.width, bitmap.height).data
    let clear = 0, partial = 0, solid = 0
    for (let i = 3; i < px.length; i += 4) { const a = px[i]; if (a === 0) clear++; else if (a >= 248) solid++; else partial++ }
    // Corner pixels: the background really is transparent, so the count means something.
    const corner = [px[3], px[(bitmap.width - 1) * 4 + 3], px[(bitmap.height - 1) * bitmap.width * 4 + 3]]
    return { width: bitmap.width, height: bitmap.height, clear, partial, solid, corner }
  })()`)
}

async function cpu(app, ms = 6000) {
  await app.mainEval(`process.mainModule.require('electron').app.getAppMetrics().length`) // starts a fresh interval
  await sleep(ms)
  const rows = await app.mainEval(`process.mainModule.require('electron').app.getAppMetrics().map(m => ({ type: m.type, cpu: m.cpu.percentCPUUsage }))`)
  const sum = type => Math.round(rows.filter(r => r.type === type).reduce((a, r) => a + r.cpu, 0) * 10) / 10
  return { renderer: sum('Tab'), gpu: sum('GPU'), main: sum('Browser') }
}

// A synthetic right-click on the character: the page builds its model list and the main process opens the menu (stubbed).
const rightClick = page => page.ev(`(() => { document.getElementById('stage').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 160, clientY: 200 })); return true })()`)
// Forget the last menu, right-click, and wait for the new one.
async function openMenu(app, page) {
  await app.mainEval(`__probe.context = null`)
  await rightClick(page)
  return waitFor(() => app.menuState('context'))
}

const level = async app => (await app.pages[0].ev(`window.mate.getQuality()`))?.level

// ======================= 1. defaults and the menus (two windows) =======================
const root = join(here, 'e2e-quality')
const prefs = { motion: false, animation: 'name:Wave', expression: 'happy' }
const two = { characters: [{ path: model, bounds: START, zoom: 1, prefs }, { path: model, bounds: { ...START, x: 600 }, zoom: 1, prefs }] }
let app = await launch(root, two)
const [first, second] = app.pages
await Promise.all(app.pages.map(settled))
check('a new profile starts at Normal', (await level(app)) === 'normal')
check('nothing is saved until the level is changed', app.settings().quality === undefined)
const base = [await canvasInfo(first), await canvasInfo(second)]
note('normal canvases', base.map(i => [i.width, i.height, i.antialias]))
check('Normal smooths edges and draws one pixel per window pixel at 100% scale', base.every(i => i.antialias === true && i.width === i.stageW && i.height === i.stageH), JSON.stringify(base.map(i => [i.width + 'x' + i.height, i.stageW + 'x' + i.stageH, i.dpr])))
const startChoices = { animation: base[0].animation, expression: base[0].expression }
note('saved choices on the first window', startChoices)
check('the saved animation and expression were applied before any change', startChoices.expression === 'happy' && startChoices.animation !== '' && startChoices.animation !== '0', JSON.stringify(startChoices))

await openMenu(app, first)
const ctxMenu = await app.menuState('context')
check('the right-click menu lists Quality with Normal marked', ctxMenu?.found && JSON.stringify(ctxMenu.entries.map(e => [e.label, e.checked])) === JSON.stringify([['Low (fastest)', false], ['Normal', true], ['High (sharpest)', false]]), JSON.stringify(ctxMenu))

await Promise.all(app.pages.map(markCanvas))
const clickedAt = Date.now()
check('picking High in the right-click menu works', await app.pick('context', ['Quality', 'High (sharpest)']))
const swapped = await Promise.all(app.pages.map(page => waitReloaded(page).then(info => info && { ...info, after: Date.now() - clickedAt })))
check('both windows load their character again', swapped.every(Boolean), JSON.stringify(swapped.map(i => i && i.after)))
check('High: antialiasing on, 1.5 pixels per window pixel', swapped.every(i => i && i.antialias === true && i.width === Math.floor(i.stageW * 1.5) && i.height === Math.floor(i.stageH * 1.5)), JSON.stringify(swapped.map(i => i && [i.width + 'x' + i.height, i.stageW + 'x' + i.stageH])))
check('the animation and expression are kept across the reload', swapped.every(i => i && i.animation === startChoices.animation && i.expression === startChoices.expression), JSON.stringify(swapped.map(i => i && [i.animation, i.expression])))
check('the level is saved', app.settings().quality === 'high')
const finished = swapped.map(i => i?.after ?? 0)
check('the windows reload one after another, not together (400 ms apart)', Math.max(...finished) - Math.min(...finished) >= 250, JSON.stringify(finished))
const trayMenu = await waitFor(async () => { const m = await app.menuState('tray'); return m?.found && m.entries.find(e => e.checked)?.label === 'High (sharpest)' ? m : null })
check('the tray menu lists Quality and now marks High', !!trayMenu, JSON.stringify(trayMenu))
check('every window answers with the new level', (await Promise.all(app.pages.map(p => p.ev(`window.mate.getQuality().then(q => q.level)`)))).every(l => l === 'high'))

await Promise.all(app.pages.map(markCanvas))
check('picking Low in the tray menu works', await app.pick('tray', ['Quality', 'Low (fastest)']))
const low = await Promise.all(app.pages.map(waitReloaded))
check('Low: no antialiasing, one pixel per window pixel', low.every(i => i && i.antialias === false && i.width === i.stageW && i.height === i.stageH), JSON.stringify(low.map(i => i && [i.antialias, i.width + 'x' + i.height])))
check('the choices survive a second reload', low.every(i => i && i.animation === startChoices.animation && i.expression === startChoices.expression), JSON.stringify(low.map(i => i && [i.animation, i.expression])))
check('Low is saved', app.settings().quality === 'low')

await Promise.all(app.pages.map(markCanvas))
await app.pick('tray', ['Quality', 'Low (fastest)'])
await sleep(2500)
check('picking the level already chosen does not reload anything', (await Promise.all(app.pages.map(canvasInfo))).every(i => i && i.same))
await app.stop()

// ======================= 2. one window per level: edges and cost =======================
// A real model gives numbers that mean something (the box is too light to tell the levels apart); the numbers are all this prints.
const LARGE = { x: 100, y: 60, width: 720, height: 900 }
const labels = { low: 'Low (fastest)', normal: 'Normal', high: 'High (sharpest)' }
const perSize = {}
for (const [sizeName, bounds] of [['default', START], ['large', LARGE]]) {
  const solo = { quality: 'low', characters: [{ path: costModel, bounds, zoom: 1, prefs: { motion: false } }] }
  app = await launch(root, solo, { fresh: false })
  const page = app.pages[0]
  await settled(page)
  for (const name of ['low', 'normal', 'high']) {
    if (name !== 'low') {
      await markCanvas(page)
      await openMenu(app, page)
      await app.pick('context', ['Quality', labels[name]])
      await waitReloaded(page)
    }
    const info = await settled(page)
    const edge = await edges(page)
    await page.ev(`document.getElementById('motion').getAttribute('aria-pressed') === 'false' && document.getElementById('motion').click()`)
    await sleep(1500)
    const load = await cpu(app)
    await page.ev(`document.getElementById('motion').getAttribute('aria-pressed') === 'true' && document.getElementById('motion').click()`)
    const row = { canvas: [info.width, info.height], stage: [info.stageW, info.stageH], antialias: info.antialias, edge, load }
    ;(perSize[sizeName] ??= {})[name] = row
    note(sizeName + ' window, ' + name, { canvas: row.canvas, stage: row.stage, antialias: row.antialias, partialEdge: edge.partial, solidPixels: edge.solid, cornerAlpha: edge.corner, cpuPercent: load })
  }
  await app.stop()
}
const rows = Object.values(perSize).flatMap(levels => Object.values(levels))
check('the background is transparent in the edge measurement', rows.every(r => r.edge.corner.every(a => a === 0)))
check('every level shows the character (some solid pixels)', rows.every(r => r.edge.solid > 500), JSON.stringify(rows.map(r => r.edge.solid)))
for (const [sizeName, levels] of Object.entries(perSize)) {
  const partial = name => levels[name].edge.partial
  // Only where the picture is drawn one pixel per window pixel is a hard edge visible as a count: a picture stretched to a
  // bigger window is blurred by the stretch, which also makes partly transparent pixels. So the edge counts are checked at the default size.
  if (sizeName === 'default') {
    check('default window: Low has a hard edge (almost no partly transparent pixels)', partial('low') < 20, String(partial('low')))
    check('default window: Normal and High have smooth edges', partial('normal') > 3 * Math.max(partial('low'), 5) && partial('high') > 3 * Math.max(partial('low'), 5), JSON.stringify([partial('low'), partial('normal'), partial('high')]))
  }
  check(sizeName + ' window: the picture stays within the limits of its level', ['low', 'normal', 'high'].every(n => { const [w, h] = levels[n].canvas, l = LIMITS[n]; return Math.max(w, h) <= l.maxSide && w * h <= l.maxPixels }), JSON.stringify(['low', 'normal', 'high'].map(n => levels[n].canvas.join('x'))))
  const area = n => levels[n].canvas[0] * levels[n].canvas[1]
  check(sizeName + ' window: a higher level never draws fewer pixels, and High draws more than Low', area('low') <= area('normal') && area('normal') <= area('high') && area('high') > area('low'), JSON.stringify(['low', 'normal', 'high'].map(area)))
}

// ======================= 3. restart, and bad saved values =======================
const solo = { characters: [{ path: model, bounds: START, zoom: 1, prefs: { motion: false } }] }
app = await launch(root, { ...solo, quality: 'high' }, { fresh: false })
const restarted = await settled(app.pages[0])
check('a saved High is still High after a restart, on the first load', (await level(app)) === 'high' && restarted.antialias === true && restarted.width === Math.floor(restarted.stageW * 1.5), JSON.stringify([restarted.width, restarted.antialias]))
await app.stop()
app = await launch(root, { ...solo, quality: 'ultra' }, { fresh: false })
const bad = await settled(app.pages[0])
check('an unknown saved value reads as Normal', (await level(app)) === 'normal' && bad.antialias === true && bad.width === bad.stageW, JSON.stringify([bad.width, bad.stageW]))
await app.stop()

// ======================= 4. a Live2D model, when one is given =======================
if (model3 && corePath && existsSync(model3) && existsSync(corePath)) {
  const l2d = { corePath, quality: 'low', characters: [{ path: model3, bounds: START, zoom: 1, prefs: { motion: false } }] }
  app = await launch(root, l2d, { fresh: false })
  const live = app.pages[0]
  const first2d = await waitFor(async () => { const i = await canvasInfo(live); return i && !i.busy ? i : null }, 30000)
  check('Live2D opens on its own with the remembered Core', !!first2d)
  if (first2d) {
    await sleep(700)
    const low2d = await canvasInfo(live)
    note('live2d low', [low2d.width, low2d.height, low2d.antialias, low2d.stageW, low2d.stageH])
    await markCanvas(live)
    await openMenu(app, live)
    await app.pick('context', ['Quality', 'High (sharpest)'])
    await waitFor(async () => { const i = await canvasInfo(live); return i && !i.same && !i.busy ? i : null }, 30000)
    await sleep(700) // the picture is resized on the next frame
    const high2d = await canvasInfo(live)
    note('live2d high', high2d && [high2d.width, high2d.height, high2d.antialias])
    check('Live2D: Low has no antialiasing and High has it, at 1.5 pixels per window pixel', low2d.antialias === false && low2d.width === low2d.stageW && high2d?.antialias === true && high2d.width === Math.floor(high2d.stageW * 1.5), JSON.stringify([[low2d.antialias, low2d.width, low2d.stageW], high2d && [high2d.antialias, high2d.width, high2d.stageW]]))
  }
  await app.stop()
} else {
  console.log('SKIP the Live2D checks: no model3.json and Core path given')
}

const failed = results.filter(r => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
process.exit(failed.length ? 1 : 0)
