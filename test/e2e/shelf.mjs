// The avatar gallery and folder scanning, on a real launch (an isolated profile).
// args: <app folder or exe> <scratch folder> <model.vrm>
// Ports 9351 (page) and 9352 (Node inspector). About 3 minutes.
//
// What it checks, against the real app:
//   - the gallery opens from the tray, the right-click menu and the library panel's Gallery button, once only;
//   - "Add folder" scans subfolders, lists every model as a tile, counts archives, and keeps the files where they are;
//   - search, selection (click, Ctrl, Shift, Ctrl+A, Esc) and the keyboard;
//   - "Make previews" opens each model without a portrait in a hidden window, writes a 128 px portrait, shows it on the
//     tile, and skips Live2D (and says why) while the Cubism Core is not set up;
//   - "Add to desktop" opens characters; removing or adding more than 8 at once asks for a second press; removing only
//     forgets the entry, never the file;
//   - dragging a portrait out: a ghost window follows the (stubbed) cursor, and a character opens where the button is let
//     go; Esc, and letting go over the gallery itself, open nothing;
//   - dropping a folder on a character window adds its models to the gallery; a folder holding one model opens it in that
//     window; a zip that cannot be read is named and explained (unpacking itself is test/e2e/unpack.mjs); dropping on the gallery
//     itself adds too;
//   - closing the last character closes the gallery too and the app quits.
// Not covered: a real mouse (events are sent through the browser's input, and the cursor position is stubbed in main), a
// real Live2D model or the Cubism Core, display scales above 100%. The zips here are unreadable stand-ins; real archives are
// covered by test/e2e/unpack.mjs.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync, realpathSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

const [target, here, modelArg] = process.argv.slice(2)
const model = realpathSync(modelArg)
const port = 9351, inspectPort = 9352
const sleep = ms => new Promise(r => setTimeout(r, ms))
const launcher = target.toLowerCase().endsWith('.exe') ? [target, []] : [join(target, 'node_modules', 'electron', 'dist', 'electron.exe'), [target]]
const START = { x: 200, y: 150, width: 330, height: 420 }

const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  [' + detail + ']' : '')) }
const note = (name, value) => console.log('NOTE ' + name + ': ' + JSON.stringify(value))
const get = async (p, path) => { try { return await (await fetch(`http://127.0.0.1:${p}${path}`)).json() } catch { return null } }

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
    close: () => ws.close(),
  }))
}

const waitFor = async (test, ms = 15000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms;) { const v = await test(); if (v) return v; await sleep(60) }
  return null
}

async function launch(root, settings, { fresh = true } = {}) {
  if (fresh) { rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true }) }
  if (settings) writeFileSync(join(root, 'settings.json'), JSON.stringify(settings))
  const child = spawn(launcher[0], [...launcher[1], '--user-data-dir=' + root, '--remote-debugging-port=' + port, '--inspect=' + inspectPort], { stdio: 'ignore' })
  const app = { root, child, exited: false }
  child.on('exit', () => { app.exited = true })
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
  // Electron's `screen` cannot be touched before the app is ready, and the inspector connects earlier than that.
  for (const t0 = Date.now(); Date.now() - t0 < 30000 && !(await app.mainEval(`process.mainModule.require('electron').app.isReady()`).catch(() => false));) await sleep(150)
  // The native menus are stubbed so nothing is shown; the last menu of each kind is kept to be read and clicked.
  // The cursor and the file dialog are stubbed too, so no real mouse or dialog is needed.
  await app.mainEval(`(() => {
    const { Menu, Tray, screen, dialog } = process.mainModule.require('electron')
    globalThis.__probe = { context: null, tray: null }
    Menu.prototype.popup = function () { __probe.context = this }
    const set = Tray.prototype.setContextMenu
    Tray.prototype.setContextMenu = function (menu) { __probe.tray = menu; return set.call(this, menu) }
    globalThis.__cursor = { x: 1200, y: 700 }
    screen.getCursorScreenPoint = () => globalThis.__cursor
    globalThis.__dialog = { canceled: true, filePaths: [] }
    dialog.showOpenDialog = async () => globalThis.__dialog
    // The app may have built its tray menu before the stub above existed; a window's 'show' event rebuilds it.
    process.mainModule.require('electron').BrowserWindow.getAllWindows().forEach(w => w.emit('show'))
    return 'ok'
  })()`)
  app.pick = (kind, path) => app.mainEval(`(() => {
    let items = __probe.${kind}?.items ?? []; let item
    for (const label of ${JSON.stringify(path)}) { item = items.find(i => i.label === label); items = item?.submenu?.items ?? [] }
    if (!item) return false
    item.click(); return true
  })()`)
  app.hasItem = (kind, label) => app.mainEval(`!!__probe.${kind}?.items?.find(i => i.label === ${JSON.stringify(label)})`)
  app.answerDialog = paths => app.mainEval(`(globalThis.__dialog = { canceled: false, filePaths: ${JSON.stringify(paths)} }, true)`)
  app.cursor = (x, y) => app.mainEval(`(globalThis.__cursor = { x: ${x}, y: ${y} }, true)`)
  // Windows by page: characters (index.html), the gallery (shelf.html), the drag picture (ghost.html).
  app.windows = part => app.mainEval(`(() => {
    const { BrowserWindow } = process.mainModule.require('electron')
    return BrowserWindow.getAllWindows().filter(w => !w.isDestroyed() && w.webContents.getURL().includes(${JSON.stringify(part)})).map(w => ({ id: w.id, ...w.getBounds() }))
  })()`)
  // An attached inspector keeps Electron from exiting, so a check that the app quits has to let go of it first.
  app.detach = () => main.close()
  app.settings = () => JSON.parse(readFileSync(join(root, 'settings.json'), 'utf8'))
  app.stop = () => { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']); return sleep(4000) }
  // Connect to the page whose address starts with `prefix`.
  app.page = async prefix => {
    let entry = null
    for (const t0 = Date.now(); !entry && Date.now() - t0 < 20000;) {
      entry = ((await get(port, '/json')) ?? []).find(x => x.type === 'page' && x.url.startsWith(prefix))
      if (!entry) await sleep(100)
    }
    if (!entry) return null
    const cdp = await connect(entry.webSocketDebuggerUrl)
    await cdp.send('Runtime.enable')
    await cdp.send('Page.enable')
    const ev = async x => {
      const r = await cdp.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })
      return r.result?.exceptionDetails ? 'EXC ' + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text) : r.result?.result?.value
    }
    return { cdp, ev }
  }
  app.characterPages = async count => {
    const found = []
    for (const t0 = Date.now(); found.length < count && Date.now() - t0 < 30000;) {
      await sleep(150)
      const list = ((await get(port, '/json')) ?? []).filter(x => x.type === 'page' && x.url.includes('/index.html'))
      if (list.length >= count) {
        for (const entry of list) {
          const cdp = await connect(entry.webSocketDebuggerUrl)
          await cdp.send('Runtime.enable')
          await cdp.send('Page.enable')
          found.push({ cdp, ev: async x => { const r = await cdp.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); return r.result?.exceptionDetails ? 'EXC ' + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text) : r.result?.result?.value } })
        }
      }
    }
    return found
  }
  return app
}

// ---- fixtures -----------------------------------------------------------------------------------------------------
const root = join(here, 'e2e-shelf')
const lib = join(root, 'lib')
const drops = join(root, 'drops')
rmSync(root, { recursive: true, force: true })
const put = (path, source = model) => { mkdirSync(join(path, '..'), { recursive: true }); if (source) copyFileSync(source, path); return path }
put(join(lib, 'alpha', 'alpha.vrm'))
put(join(lib, 'beta', 'beta.vrm'))
put(join(lib, 'beta', 'inner', 'gamma.vrm'))
for (let i = 1; i <= 10; i++) put(join(lib, 'many', `m${String(i).padStart(2, '0')}.vrm`))
mkdirSync(join(lib, 'l2d'), { recursive: true })
writeFileSync(join(lib, 'l2d', 'mate.model3.json'), JSON.stringify({ Version: 3 }))
mkdirSync(join(lib, 'notes'), { recursive: true })
writeFileSync(join(lib, 'notes', 'readme.txt'), 'not a model')
writeFileSync(join(lib, 'pack.zip'), 'PK stand-in, not a real zip')
for (const name of ['t1', 't2', 't3']) put(join(drops, 'trio', `${name}.vrm`))
put(join(drops, 'solo', 'hero.vrm'))
mkdirSync(join(drops, 'zipped'), { recursive: true })
writeFileSync(join(drops, 'zipped', 'only.zip'), 'PK stand-in, not a real zip')
for (const name of ['g1', 'g2']) put(join(drops, 'gallery', `${name}.vrm`))
const abs = path => realpathSync(path)
const profile = join(here, 'e2e-shelf-profile')

// ---- page helpers --------------------------------------------------------------------------------------------------
const tiles = shelf => shelf.ev(`[...document.querySelectorAll('#grid > li')].map(li => ({ path: li.dataset.path, name: li.querySelector('.name').textContent, kind: li.querySelector('.kind').textContent, selected: li.getAttribute('aria-selected') === 'true', image: !!li.querySelector('img'), missing: li.classList.contains('missing') }))`)
const text = (shelf, id) => shelf.ev(`document.getElementById(${JSON.stringify(id)}).textContent`)
const shown = (shelf, id) => shelf.ev(`!document.getElementById(${JSON.stringify(id)}).hidden`)
const enabled = (shelf, id) => shelf.ev(`!document.getElementById(${JSON.stringify(id)}).disabled`)
const click = (page, selector, init = '') => page.ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true${init ? ', ' + init : ''} })); return true })()`)
const clickTile = (shelf, name, init = '') => shelf.ev(`(() => { const li = [...document.querySelectorAll('#grid > li')].find(l => l.querySelector('.name').textContent === ${JSON.stringify(name)}); if (!li) return false; li.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true${init ? ', ' + init : ''} })); return true })()`)
const key = (shelf, selector, k, init = '') => shelf.ev(`(() => { const el = (${JSON.stringify(selector)} && document.querySelector(${JSON.stringify(selector)})) || document; el.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true, cancelable: true${init ? ', ' + init : ''} })); return true })()`)
const setSearch = (shelf, value) => shelf.ev(`(() => { const s = document.getElementById('search'); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
const windowCount = async app => (await app.windows('/index.html')).length
const names = list => list.map(t => t.name).sort()
const tilePoint = (shelf, name) => shelf.ev(`(() => { const li = [...document.querySelectorAll('#grid > li')].find(l => l.querySelector('.name').textContent === ${JSON.stringify(name)}); if (!li) return null; li.scrollIntoView({ block: 'center' }); const r = li.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + 40) } })()`)
const mouse = (shelf, type, x, y, buttons) => shelf.cdp.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1, pointerType: 'mouse' })
const dragFiles = async (page, files, x = 200, y = 200) => {
  const data = { items: [{ mimeType: 'application/octet-stream', data: '' }], files, dragOperationsMask: 1 }
  for (const type of ['dragEnter', 'dragOver', 'drop']) await page.cdp.send('Input.dispatchDragEvent', { type, x, y, data })
}
const library = app => app.settings().library ?? []
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// ======================= 1. launch, open the gallery from the three places =======================
const solo = { characters: [{ path: model, bounds: START, zoom: 1, prefs: { motion: true } }] }
let app = await launch(profile, solo)
const [page] = await app.characterPages(1)
check('a character window opens', !!page)
await waitFor(() => app.hasItem('tray', 'Show avatar gallery'), 8000)
check('the tray offers "Show avatar gallery"', await app.hasItem('tray', 'Show avatar gallery'))

check('the gallery is closed to begin with', (await app.windows('/shelf.html')).length === 0)
await app.pick('tray', ['Show avatar gallery'])
let shelf = await app.page('mate://app/shelf.html')
check('the tray item opens the gallery', !!shelf)
await app.pick('tray', ['Show avatar gallery'])
await sleep(400)
check('choosing it again shows the same window', (await app.windows('/shelf.html')).length === 1)

// The model that was open is remembered, so the gallery starts with one tile.
const first = await waitFor(async () => { const t = await tiles(shelf); return t?.length === 1 ? t : null }, 10000)
check('the gallery starts with the model that is open', first?.length === 1, JSON.stringify(first?.map(t => t.name)))
check('the count says "1 avatar"', (await text(shelf, 'count')) === '1 avatar', await text(shelf, 'count'))
check('Add to desktop and Remove are off until something is selected', !(await enabled(shelf, 'add')) && !(await enabled(shelf, 'remove')))

// ======================= 2. add a folder =======================
await app.answerDialog([abs(lib)])
await click(shelf, '#add-folder')
const all = await waitFor(async () => { const t = await tiles(shelf); return t?.length === 15 ? t : null }, 15000)
check('adding the folder lists every model, subfolders included (14 + the open one)', all?.length === 15, `tiles=${(await tiles(shelf))?.length}`)
check('the names are listed in natural order', same(names(all ?? []).filter(n => /^m\d\d$/.test(n)), Array.from({ length: 10 }, (_, i) => `m${String(i + 1).padStart(2, '0')}`)))
check('a Live2D model is labelled as such', (all ?? []).find(t => t.name === 'mate')?.kind === 'Live2D', JSON.stringify((all ?? []).find(t => t.name === 'mate')))
const status1 = await text(shelf, 'status')
note('status after add', status1)
check('the status says what was added', /14/.test(status1), status1)
check('the unreadable zip is named and explained', /pack\.zip \(damaged or incomplete\)/.test(status1), status1)
check('the library in settings holds 15 paths', !!(await waitFor(() => library(app).length === 15, 6000)), String(library(app).length))
check('the model files are still where they were', existsSync(join(lib, 'alpha', 'alpha.vrm')) && existsSync(join(lib, 'pack.zip')))
check('nothing was copied into the library folder', readdirSync(lib).sort().join() === ['beta', 'alpha', 'l2d', 'many', 'notes', 'pack.zip'].sort().join())
await app.answerDialog([abs(lib)])
await click(shelf, '#add-folder')
await sleep(900)
check('adding the same folder again changes nothing', library(app).length === 15 && (await tiles(shelf)).length === 15, await text(shelf, 'status'))

// ======================= 3. search =======================
await setSearch(shelf, 'beta')
let found = await tiles(shelf)
check('search narrows the tiles by name', same(names(found), ['beta']) || (found.length <= 2 && found.some(t => t.name === 'beta') && !found.some(t => t.name === 'alpha')), JSON.stringify(names(found)))
check('the count follows the search', /^\d+ of 15 avatars$/.test(await text(shelf, 'count')), await text(shelf, 'count'))
await setSearch(shelf, 'many')
check('search also matches the folder name', (await tiles(shelf)).length === 10)
await setSearch(shelf, 'live2d')
check('search matches the kind', same(names(await tiles(shelf)), ['mate']))
await setSearch(shelf, 'zzzzzz')
check('no match shows an empty state with a way out', (await shown(shelf, 'empty')) && /No avatars match/.test(await text(shelf, 'empty-title')) && (await text(shelf, 'empty-action')) === 'Clear search')
await click(shelf, '#empty-action')
await sleep(150)
check('"Clear search" brings every tile back', (await tiles(shelf)).length === 15 && (await shelf.ev(`document.getElementById('search').value`)) === '')

// Windows high contrast replaces backgrounds, so a selected tile must still stand out by its border.
{
  const first = (await tiles(shelf))[0]
  await clickTile(shelf, first.name)
  await shelf.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] })
  const edge = await shelf.ev(`(() => { const li = document.querySelector('#grid > li[aria-selected="true"]'); const other = document.querySelector('#grid > li[aria-selected="false"]'); const a = getComputedStyle(li), b = getComputedStyle(other); return { sel: a.borderTopColor + ' ' + a.borderTopWidth, other: b.borderTopColor + ' ' + b.borderTopWidth } })()`)
  await shelf.cdp.send('Emulation.setEmulatedMedia', { features: [] })
  await shelf.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); true`) // leave nothing selected for the checks that follow
  check('in forced-colors mode the selected tile has a solid border that the others lack', !!edge && edge.sel !== edge.other && edge.sel.endsWith('2px') && !edge.sel.startsWith('rgba(0, 0, 0, 0)'), JSON.stringify(edge))
}

// ======================= 4. selection =======================
await clickTile(shelf, 'alpha')
check('a click selects one tile', same((await tiles(shelf)).filter(t => t.selected).map(t => t.name), ['alpha']))
check('Add to desktop and Remove turn on', (await enabled(shelf, 'add')) && (await enabled(shelf, 'remove')))
check('the buttons show how many are chosen', (await text(shelf, 'add')) === 'Add to desktop (1)', await text(shelf, 'add'))
await clickTile(shelf, 'gamma', 'ctrlKey: true')
check('Ctrl-click adds one', same(names((await tiles(shelf)).filter(t => t.selected)), ['alpha', 'gamma']))
await clickTile(shelf, 'm01')
await clickTile(shelf, 'm04', 'shiftKey: true')
check('Shift-click selects a range (m01 to m04)', same(names((await tiles(shelf)).filter(t => t.selected)), ['m01', 'm02', 'm03', 'm04']), JSON.stringify(names((await tiles(shelf)).filter(t => t.selected))))
await key(shelf, '#grid > li[tabindex="0"]', 'a', 'ctrlKey: true')
check('Ctrl+A selects all', (await tiles(shelf)).every(t => t.selected))
await key(shelf, '', 'Escape')
check('Esc clears the selection', (await tiles(shelf)).every(t => !t.selected) && !(await enabled(shelf, 'add')))
await clickTile(shelf, 'alpha')
await key(shelf, '#grid > li[tabindex="0"]', 'ArrowRight')
const order = (await tiles(shelf)).map(t => t.name)
const afterArrow = (await tiles(shelf)).filter(t => t.selected).map(t => t.name)
check('the right arrow moves the selection to the next tile', same(afterArrow, [order[order.indexOf('alpha') + 1]]), JSON.stringify(afterArrow))
await click(shelf, '#clear')

// ======================= 5. previews =======================
const noPortrait = (await tiles(shelf)).filter(t => !t.image)
note('tiles without a portrait', noPortrait.length)
const previewLabel = await text(shelf, 'previews')
check('"Make previews" is offered with a count', (await shown(shelf, 'previews')) && /^Make previews \(\d+\)$/.test(previewLabel), previewLabel)
const wantPreviews = Number(/\((\d+)\)/.exec(previewLabel)?.[1] ?? 0)
check('Live2D is not counted while the Cubism Core is missing (13 VRM files, plus the open one if it has no portrait)', wantPreviews === 13 || wantPreviews === 14, String(wantPreviews))
check('the Cubism Core note is shown', await shown(shelf, 'hint'), await text(shelf, 'hint'))
const thumbs = join(profile, 'thumbnails')
const beforePng = existsSync(thumbs) ? readdirSync(thumbs).length : 0
await click(shelf, '#previews')
const stopLabel = await waitFor(async () => (await text(shelf, 'previews')) === 'Stop previews' ? 'ok' : null, 6000)
check('while it runs the button reads "Stop previews"', !!stopLabel)
const finished = await waitFor(async () => (/^Made /.test(await text(shelf, 'status')) ? await text(shelf, 'status') : null), 180000)
note('preview status', finished)
check('the previews finish with a summary', !!finished, finished ?? '')
const afterPng = existsSync(thumbs) ? readdirSync(thumbs).filter(f => f.endsWith('.png')) : []
check('a portrait file was written for each model', afterPng.length - beforePng >= wantPreviews - 1, `${afterPng.length - beforePng} new, wanted ${wantPreviews}`)
check('the preview window is gone afterwards', (await app.windows('/preview.html')).length === 0)
await sleep(700)
const withImages = (await tiles(shelf)).filter(t => t.image)
check('the tiles show their portraits', withImages.length >= wantPreviews, `${withImages.length} of ${(await tiles(shelf)).length}`)
// One portrait, decoded in the page: 128 px square with something drawn in it.
const png = join(thumbs, afterPng.find(f => f !== undefined) ?? 'none.png')
const header = existsSync(png) ? readFileSync(png) : Buffer.alloc(32)
check('a portrait is 128 px square', header.readUInt32BE(16) === 128 && header.readUInt32BE(20) === 128, `${header.readUInt32BE(16)}x${header.readUInt32BE(20)}`)
const painted = await shelf.ev(`(async () => {
  const img = document.querySelector('#grid img'); if (!img) return null
  await img.decode()
  const c = document.createElement('canvas'); c.width = c.height = 64
  const x = c.getContext('2d'); x.drawImage(img, 0, 0, 64, 64)
  const d = x.getImageData(0, 0, 64, 64).data; let solid = 0
  for (let i = 3; i < d.length; i += 4) if (d[i] > 40) solid++
  return solid / (64 * 64)
})()`)
check('the portrait has a figure in it, not a blank square', painted > 0.05 && painted < 0.99, String(painted))
check('"Make previews" goes away when nothing is left but Live2D', !(await shown(shelf, 'previews')) || /\(0\)/.test(await text(shelf, 'previews')), await text(shelf, 'previews'))

// ======================= 6. add to desktop, and the confirm for many =======================
check('one character is open', (await windowCount(app)) === 1)
await clickTile(shelf, 'alpha')
await clickTile(shelf, 'beta', 'ctrlKey: true')
await click(shelf, '#add')
const three = await waitFor(async () => (await windowCount(app)) === 3, 20000)
check('"Add to desktop" opens a character for each chosen tile', !!three, String(await windowCount(app)))
check('the status says so', /Added 2/.test(await text(shelf, 'status')), await text(shelf, 'status'))
await sleep(1500)

await key(shelf, '#grid > li[tabindex="0"]', 'a', 'ctrlKey: true')
const before = library(app).length
const manyThumbs = Array.from({ length: 10 }, (_, i) => createHash('sha1').update(join(abs(lib), 'many', `m${String(i + 1).padStart(2, '0')}.vrm`)).digest('hex') + '.png')
check('the previews made a portrait for each of the 10 about to go', manyThumbs.every(f => existsSync(join(thumbs, f))), manyThumbs.filter(f => existsSync(join(thumbs, f))).length + ' of 10')
await click(shelf, '#add')
await sleep(500)
check('adding all 15 asks first, and opens nothing', (await windowCount(app)) === 3 && /Add 15 now/.test(await text(shelf, 'add')), `${await windowCount(app)} ${await text(shelf, 'add')}`)
await key(shelf, '', 'Escape')
await setSearch(shelf, 'many')
await key(shelf, '#grid > li[tabindex="0"]', 'a', 'ctrlKey: true')
await click(shelf, '#remove')
await sleep(300)
check('removing 10 asks for a second press and removes nothing', library(app).length === before && /Remove 10 now/.test(await text(shelf, 'remove')), await text(shelf, 'remove'))
await click(shelf, '#remove')
await waitFor(() => library(app).length === before - 10, 8000)
check('the second press removes them from the list', library(app).length === before - 10, String(library(app).length))
check('removing only forgets: the files are still there', existsSync(join(lib, 'many', 'm01.vrm')) && existsSync(join(lib, 'many', 'm10.vrm')))
check('their portraits are deleted from the cache', manyThumbs.every(f => !existsSync(join(thumbs, f))), manyThumbs.filter(f => existsSync(join(thumbs, f))).length + ' left')
await setSearch(shelf, '')
check('the tiles follow the list', (await tiles(shelf)).length === before - 10, String((await tiles(shelf)).length))
check('Undo remove is offered after a removal', await shelf.ev(`!document.getElementById('undo-remove').hidden`))
check('Remove from list no longer uses the danger colour', await shelf.ev(`!document.getElementById('remove').classList.contains('danger')`))
await click(shelf, '#undo-remove')
await waitFor(() => library(app).length === before, 8000)
check('Undo puts the ten back in the list', library(app).length === before, String(library(app).length))
check('Undo goes away once used', await shelf.ev(`document.getElementById('undo-remove').hidden`))
await shelf.ev(`(async () => { await window.shelf.remove([...document.querySelectorAll('#grid > li')].filter(li => /many/.test(li.dataset.path)).map(li => li.dataset.path)); return true })()`)
await waitFor(() => library(app).length === before - 10, 8000)

// ======================= 7. dragging a portrait onto the desktop =======================
await app.mainEval(`(() => { const { BrowserWindow } = process.mainModule.require('electron'); const w = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/shelf.html')); w.setBounds({ x: 60, y: 60, width: 780, height: 600 }); return true })()`)
await sleep(300)
const shelfBox = (await app.windows('/shelf.html'))[0]
const dragOut = async (name, { release = true } = {}) => {
  const p = await tilePoint(shelf, name)
  await app.cursor(shelfBox.x + p.x, shelfBox.y + p.y)
  await mouse(shelf, 'mousePressed', p.x, p.y, 1)
  await mouse(shelf, 'mouseMoved', p.x + 3, p.y + 3, 1)
  await sleep(100)
  const early = (await app.windows('/ghost.html')).length
  await mouse(shelf, 'mouseMoved', p.x + 24, p.y + 24, 1)
  const ghost = await waitFor(async () => { const g = await app.windows('/ghost.html'); return g.length ? g : null }, 4000)
  return { p, early, ghost, release: async () => { await mouse(shelf, 'mouseReleased', p.x + 24, p.y + 24, 0) } }
}

const startedWith = await windowCount(app)
let d = await dragOut('gamma')
check('a movement under 6 px does not start a drag', d.early === 0, String(d.early))
check('a drag shows a ghost window', !!d.ghost, JSON.stringify(d.ghost))
await app.cursor(1800, 900)
await sleep(150)
const ghostNow = (await app.windows('/ghost.html'))[0]
check('the ghost follows the cursor', ghostNow && Math.abs(ghostNow.x + ghostNow.width / 2 - 1800) < 6 && Math.abs(ghostNow.y + ghostNow.height / 2 - 900) < 6, JSON.stringify(ghostNow))
check('the tile shows it is being dragged', await shelf.ev(`!!document.querySelector('#grid > li.dragging')`))
await d.release()
const landed = await waitFor(async () => (await windowCount(app)) === startedWith + 1, 12000)
check('letting go opens a character', !!landed, String(await windowCount(app)))
const made = (await app.windows('/index.html')).find(w => Math.abs(w.x + w.width / 2 - 1800) < 40 || (w.x <= 1800 && 1800 <= w.x + w.width))
check('it opens where the cursor was', !!made && made.x <= 1800 && 1800 <= made.x + made.width && made.y <= 900 && 900 <= made.y + made.height, JSON.stringify(made))
check('the ghost is gone', (await app.windows('/ghost.html')).length === 0)
check('the tile is no longer marked as dragged', !(await shelf.ev(`!!document.querySelector('#grid > li.dragging')`)))
check('a drag does not select the tile or change the list', library(app).length === before - 10)

d = await dragOut('gamma')
await app.cursor(1700, 800)
await shelf.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
await sleep(300)
await d.release()
await sleep(700)
check('Esc cancels: no character opens, the ghost goes', (await windowCount(app)) === startedWith + 1 && (await app.windows('/ghost.html')).length === 0, String(await windowCount(app)))

d = await dragOut('gamma')
await app.cursor(shelfBox.x + 200, shelfBox.y + 200)
await d.release()
await sleep(900)
check('letting go over the gallery opens nothing', (await windowCount(app)) === startedWith + 1 && (await app.windows('/ghost.html')).length === 0, String(await windowCount(app)))

// ======================= 8. dropping onto windows =======================
const beforeDrops = library(app).length
const live = (await app.characterPages(startedWith + 1))[0]
await dragFiles(live, [abs(join(drops, 'trio'))])
const trio = await waitFor(() => library(app).length === beforeDrops + 3, 12000)
check('dropping a folder on a character window adds its models to the gallery', !!trio, `${library(app).length - beforeDrops} added`)
const trioTiles = await waitFor(async () => { const t = await tiles(shelf); return t.length === beforeDrops + 3 ? t : null }, 8000)
check('the gallery shows them', !!trioTiles)
check('the gallery says what it found', /3/.test(await text(shelf, 'status')), await text(shelf, 'status'))
check('no character window was opened by the folder drop', (await windowCount(app)) === startedWith + 1)

const openedBefore = library(app).length
await dragFiles(live, [abs(join(drops, 'solo'))])
const heroAdded = await waitFor(() => library(app).some(p => p.endsWith('hero.vrm')), 15000)
check('a folder holding one model opens it in that window', !!heroAdded, String(library(app).length - openedBefore))
check('and still opens no extra window', (await windowCount(app)) === startedWith + 1)

await dragFiles(live, [abs(join(drops, 'zipped'))])
await sleep(900)
const zipNote = await live.ev(`(document.getElementById('status') ?? {}).textContent ?? ''`)
check('a folder with only an unreadable zip is explained, nothing is opened', /only\.zip \(damaged or incomplete\)/.test(zipNote) && (await windowCount(app)) === startedWith + 1, zipNote)
check('nothing was unpacked for it', !existsSync(join(profile, 'unpacked')))

const beforeGalleryDrop = library(app).length
await dragFiles(shelf, [abs(join(drops, 'gallery'))], 300, 300)
const dropped = await waitFor(() => library(app).length === beforeGalleryDrop + 2, 10000)
check('dropping a folder on the gallery adds its models', !!dropped, `${library(app).length - beforeGalleryDrop} added`)

// ======================= 9. other ways in, and one window =======================
await app.mainEval(`(() => { const { BrowserWindow } = process.mainModule.require('electron'); BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/shelf.html')).destroy(); return true })()`)
await sleep(600)
check('closing the gallery leaves the characters open', (await app.windows('/shelf.html')).length === 0 && (await windowCount(app)) === startedWith + 1)
await live.ev(`document.getElementById('stage').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 160, clientY: 200 })); true`)
await waitFor(() => app.mainEval(`!!__probe.context`), 5000)
check('the right-click menu offers "Show avatar gallery"', await app.hasItem('context', 'Show avatar gallery'))
await app.pick('context', ['Show avatar gallery'])
shelf = await app.page('mate://app/shelf.html')
check('and it opens the gallery', !!shelf && (await app.windows('/shelf.html')).length === 1)
await sleep(500)
check('the reopened gallery lists the whole library', (await tiles(shelf)).length === library(app).length, `${(await tiles(shelf)).length} vs ${library(app).length}`)
await app.mainEval(`(() => { const { BrowserWindow } = process.mainModule.require('electron'); BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/shelf.html')).destroy(); return true })()`)
await sleep(500)
await live.ev(`document.getElementById('library-toggle').click(); true`)
const libraryButton = await live.ev(`!!document.getElementById('library-gallery')`)
check('the library panel has a Gallery button', libraryButton === true)
await live.ev(`document.getElementById('library-gallery').click(); true`)
const viaButton = await waitFor(async () => (await app.windows('/shelf.html')).length === 1, 6000)
check('the Gallery button opens the gallery', !!viaButton)
shelf = await app.page('mate://app/shelf.html')

// ======================= 9b. the open dialog takes several files =======================
// The dialog is stubbed; the page calls its real pickModel(), which runs the real handler in main.
const pickFromPage = () => app.mainEval(`(async () => {
  const { BrowserWindow } = process.mainModule.require('electron')
  const win = BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && w.webContents.getURL().includes('/index.html'))
  const answer = await win.webContents.executeJavaScript('window.mate.pickModel().then(r => r === null ? null : typeof r)')
  return answer
})()`)
const countBefore = await windowCount(app)
await app.answerDialog([])
check('an empty answer from the open dialog opens nothing', (await pickFromPage()) === null && (await windowCount(app)) === countBefore)
await app.answerDialog([join(drops, 'trio', 't1.vrm'), join(drops, 'trio', 't2.vrm'), join(drops, 'trio', 't3.vrm')])
const pickedAnswer = await pickFromPage()
check('picking three files in the dialog opens the first here and the other two in new windows', !!(await waitFor(async () => (await windowCount(app)) === countBefore + 2, 10000)), `characters ${countBefore} -> ${await windowCount(app)}, answer ${pickedAnswer}`)
check('the first of the picked files was handed to the window', pickedAnswer === 'object', String(pickedAnswer))

// Keyboard focus on a tile puts its full name in the hint line; leaving the grid restores the hint.
const tipBefore = await shelf.ev("document.getElementById('tip').textContent")
await shelf.ev("document.querySelector('#grid li').focus()")
const tipFocus = await shelf.ev("({ tip: document.getElementById('tip').textContent, name: document.querySelector('#grid li .name').textContent })")
check('focusing a tile shows its full name in the hint line', tipFocus.tip === tipFocus.name && tipFocus.name.length > 0, JSON.stringify(tipFocus))
await shelf.ev("document.querySelector('#grid li').blur()")
check('and the hint comes back when focus leaves', (await shelf.ev("document.getElementById('tip').textContent")) === tipBefore)

// Favourites float to the top, survive a reload of the list, and can be undone; the sort box reorders the rest.
const second = (await tiles(shelf))[1]?.name // whatever the earlier steps left in the list
await clickTile(shelf, second)
await shelf.ev("document.getElementById('favorite').click()")
const starred = await waitFor(async () => (await tiles(shelf))[0]?.name === second, 6000)
check('a favourite moves to the top of the list', !!starred, (await tiles(shelf)).slice(0, 3).map(t => t.name).join(','))
check('and its label says it is a favourite', await shelf.ev("document.querySelector('#grid > li').getAttribute('aria-label').includes('favourite')"))
check('the button then offers to undo it', (await text(shelf, 'favorite')) === 'Unfavourite')
await shelf.ev("document.getElementById('favorite').click()")
const unstarred = await waitFor(async () => (await tiles(shelf))[0]?.name !== second, 6000)
check('Unfavourite puts it back in its place', !!unstarred)
await shelf.ev("document.getElementById('clear').click()")
await shelf.ev("(() => { const s = document.getElementById('sort'); s.value = 'newest'; s.dispatchEvent(new Event('change')) })()")
await sleep(300)
const newestFirst = (await tiles(shelf))[0]?.name
await shelf.ev("(() => { const s = document.getElementById('sort'); s.value = 'name'; s.dispatchEvent(new Event('change')) })()")
await sleep(300)
check('"Newest added" lists a recently added model first, "Name" restores order', newestFirst && newestFirst !== (await tiles(shelf))[0]?.name, newestFirst)

// ======================= 10. emptying the list, then closing the last character =======================
// Characters opened a moment ago add themselves to the list when they finish loading, which on a slow machine can be after the
// first removal, so remove again until nothing is left.
const emptied = await waitFor(async () => {
  await shelf.ev(`(async () => { await window.shelf.remove([...document.querySelectorAll('#grid > li')].map(li => li.dataset.path)); return true })()`)
  await sleep(400)
  return (await tiles(shelf)).length === 0
}, 15000)
check('with every entry removed the gallery shows how to start', !!emptied && /No avatars yet/.test(await text(shelf, 'empty-title')) && (await text(shelf, 'empty-action')) === 'Add folder…', (await text(shelf, 'empty-title')) + ' / tiles left: ' + (await tiles(shelf)).length)
check('the count label is blank when empty', (await text(shelf, 'count')) === '')
check('no model file was deleted by emptying the list', existsSync(join(lib, 'alpha', 'alpha.vrm')) && existsSync(join(drops, 'trio', 't1.vrm')) && existsSync(model))

// The gallery is still open here, so the app can only quit if closing the last character closes it as well.
check('the gallery is open when the last character is closed', (await app.windows('/shelf.html')).length === 1)
const closeCharacters = `(() => { const { BrowserWindow } = process.mainModule.require('electron'); BrowserWindow.getAllWindows().filter(w => w.webContents.getURL().includes('/index.html')).forEach(w => w.close()); return true })()`
app.mainEval(closeCharacters).catch(() => {}) // no reply is expected once the app is on its way out
await sleep(300)
app.detach()
const wentAway = await waitFor(async () => app.exited, 15000)
check('closing the last character also closes the gallery and the app quits', !!wentAway, `exited=${app.exited}`)
if (!app.exited) await app.stop()

const failed = results.filter(r => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} passed`)
for (const f of failed) console.log('FAILED: ' + f.name + (f.detail ? '  [' + f.detail + ']' : ''))
process.exit(failed.length ? 1 : 0)
