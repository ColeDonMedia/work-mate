// Unpacking zip and rar files, on a real launch (an isolated profile).
// args: <app folder or exe> <scratch folder> <model.vrm>     (use a neutral model: it is packed into every archive)
// Ports 9359 (page) and 9360 (Node inspector). About 1 minute.
//
// What it checks, against the real app, with archives built byte by byte (test/fixtures/archive-builders.cjs):
//   - a zip holding one model, dropped on a character window, is unpacked into <userData>/unpacked/<id>/<name>/ and its
//     model opens in that window (no gallery); the model is byte-for-byte the packed one; a marker closes the copy;
//   - the window and main process both get the "Unpacking one.zip…" progress text;
//   - a rar holding two models opens the gallery with both, and the notice says "Unpacked 1 archive";
//   - a folder of three archives dropped on the gallery shows "(1 of 3)", "(2 of 3)", "(3 of 3)" on its status line;
//   - adding an archive again reuses its unpacked copy (no new folder, no progress);
//   - a damaged zip, a password-protected zip, a name that climbs out of its folder, and a 7z are each explained in
//     words, and nothing is written outside the unpacked folder (and no half-built folder is left);
//   - the open dialog unpacks a zip too, a plain model still opens as before, and the last model opened from an archive is
//     the one the character remembers after a clean quit;
//   - Cancel on the gallery stops a folder of archives part-way: a plain notice, no half-built folder, the finished ones kept,
//     and an archive added afterwards still unpacks;
//   - the person's own archives are never changed.
// Not covered: a real mouse drag from Explorer (drag events go through the browser's input), a large archive (speed,
// memory), a real Live2D model, display scales above 100%.
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { statSync } from 'node:fs'
import { dirname, sep } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync, realpathSync, copyFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash, randomBytes } from 'node:crypto'

const [target, here, modelArg] = process.argv.slice(2)
const model = realpathSync(modelArg)
const port = 9359, inspectPort = 9360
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
const require = createRequire(import.meta.url)
const { buildZip, buildRar5 } = require(fileURLToPath(new URL('../fixtures/archive-builders.cjs', import.meta.url)))
const root = join(here, 'e2e-unpack')
const inbox = join(root, 'inbox')
const profile = join(here, 'e2e-unpack-profile')
rmSync(root, { recursive: true, force: true })
const modelBytes = readFileSync(model)
const zipOf = entries => buildZip(entries.map(([name, data, extra]) => ({ name, data, ...extra })))
const rarOf = entries => buildRar5(entries.map(([name, data]) => ({ name, data })))
const write = (path, data) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, data); return realpathSync(path) }
const files = {
  one: write(join(inbox, 'one.zip'), zipOf([['avatars/solo.vrm', modelBytes], ['readme.txt', 'hello']])),
  pair: write(join(inbox, 'pair.rar'), rarOf([['a.vrm', modelBytes], ['sub/b.vrm', modelBytes]])),
  bad: write(join(inbox, 'bad.zip'), zipOf([['x.vrm', modelBytes]]).subarray(0, 40)),
  secret: write(join(inbox, 'secret.zip'), zipOf([['s.vrm', modelBytes, { flags: 1 }]])),
  evil: write(join(inbox, 'evil.zip'), zipOf([['../escape.vrm', modelBytes], ['fine.vrm', modelBytes]])),
  seven: write(join(inbox, 'pack.7z'), Buffer.concat([Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]), Buffer.alloc(32)])),
  dialog: write(join(inbox, 'dialog.zip'), zipOf([['dialog/pick.vrm', modelBytes]])),
}
const many = join(inbox, 'many')
write(join(many, 'x.zip'), zipOf([['x1.vrm', modelBytes], ['x2.vrm', modelBytes]]))
write(join(many, 'y.rar'), rarOf([['y1.vrm', modelBytes]]))
write(join(many, 'z.zip'), zipOf([['z1.vrm', modelBytes]]))
write(join(many, 'loose', 'l.vrm'), modelBytes)

const walk = dir => !existsSync(dir) ? [] : readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const full = join(dir, entry.name)
  return entry.isDirectory() ? walk(full) : [full]
})
const fingerprint = () => Object.fromEntries(walk(inbox).map(path => [path, createHash('sha256').update(readFileSync(path)).digest('hex') + '|' + Math.floor(statSync(path).mtimeMs)]))
const inboxBefore = fingerprint()

// ---- page helpers --------------------------------------------------------------------------------------------------
const tiles = shelf => shelf.ev(`[...document.querySelectorAll('#grid > li')].map(li => ({ path: li.dataset.path, name: li.querySelector('.name').textContent }))`)
const text = (page, id) => page.ev(`document.getElementById(${JSON.stringify(id)}).textContent`)
const hidden = (page, id) => page.ev(`document.getElementById(${JSON.stringify(id)}).hidden`)
const click = (page, selector) => page.ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el || el.disabled) return false; el.click(); return true })()`)
const characterCount = async app => (await app.windows('/index.html')).length
const dragFiles = async (page, paths, x = 200, y = 200) => {
  const data = { items: [{ mimeType: 'application/octet-stream', data: '' }], files: paths, dragOperationsMask: 1 }
  for (const type of ['dragEnter', 'dragOver', 'drop']) await page.cdp.send('Input.dispatchDragEvent', { type, x, y, data })
}
// Everything the #status line of a page shows from now on, in order.
const watch = page => page.ev(`(() => {
  window.__seen = []
  window.__busy = []
  const s = document.getElementById('status')
  new MutationObserver(() => { if (!s.hidden && s.textContent) { window.__seen.push(s.textContent); window.__busy.push([s.textContent, s.getAttribute('aria-busy')]) } }).observe(s, { childList: true, characterData: true, subtree: true, attributes: true })
  return true
})()`)
const seen = page => page.ev('window.__seen')
// [text, aria-busy] for each line the status showed: a progress line is busy (a screen reader waits), the others are not.
const busyLines = page => page.ev('window.__busy')
const busyOk = pairs => {
  const progress = pairs.filter(([t]) => /^Unpacking /.test(t))
  const others = pairs.filter(([t]) => !/^Unpacking /.test(t))
  return progress.length > 0 && progress.every(([, b]) => b === 'true') && others.every(([, b]) => b === 'false')
}
// A character window ignores a drop while it is still loading a model (its Open button is off), so wait for it to settle.
const idle = page => waitFor(() => page.ev("(() => { const b = document.getElementById('open'); return !!b && !b.disabled })()"), 20000)
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const library = app => app.settings().library ?? []
const unpackedRoot = join(profile, 'unpacked')
const unpackedDirs = () => existsSync(unpackedRoot) ? readdirSync(unpackedRoot).sort() : []
const sent = app => app.mainEval('globalThis.__sent')

// ======================= 1. launch with one character =======================
const start = { characters: [{ path: model, bounds: START, zoom: 1, prefs: { motion: true } }] }
const app = await launch(profile, start)
const [live] = await app.characterPages(1)
check('a character window opens', !!live)
// Main-process side of the progress line: every 'unpack-progress' the window is sent.
await app.mainEval(`(() => {
  const { BrowserWindow } = process.mainModule.require('electron')
  globalThis.__sent = []
  for (const w of BrowserWindow.getAllWindows()) {
    const original = w.webContents.send.bind(w.webContents)
    w.webContents.send = (channel, ...args) => { if (channel === 'unpack-progress') globalThis.__sent.push(args[0]); return original(channel, ...args) }
  }
  return true
})()`)
await watch(live)
// The watcher itself: change the status line by hand and see that it is recorded.
await live.ev(`(() => { const s = document.getElementById('status'); s.textContent = 'probe'; s.hidden = false; return true })()`)
await sleep(150)
check('the probe watcher records a change to the status line', (await seen(live)).includes('probe'), JSON.stringify(await seen(live)))
await live.ev(`(() => { const s = document.getElementById('status'); s.textContent = ''; s.hidden = true; window.__seen.length = 0; window.__busy.length = 0; return true })()`)
check('nothing is unpacked before an archive is added', unpackedDirs().length === 0)

// ======================= 2. a zip holding one model, dropped on a character window =======================
check('the character finished loading its first model', !!(await idle(live)))
await dragFiles(live, [files.one])
const soloPath = await waitFor(() => library(app).find(p => /solo\.vrm$/.test(p)), 20000)
check('a zip holding one model opens it in the window it was dropped on', !!soloPath, soloPath ?? '')
const dirs1 = unpackedDirs()
check('it was unpacked to <app folder>/unpacked/<id>/<archive name>/...', dirs1.length === 1 && /^[0-9a-f]{16}$/.test(dirs1[0]) && !!soloPath && soloPath.startsWith(join(unpackedRoot, dirs1[0], 'one') + sep), JSON.stringify(dirs1))
check('the unpacked model is byte-for-byte the packed one', !!soloPath && readFileSync(soloPath).equals(modelBytes))
check('the other file in the zip came too', !!soloPath && existsSync(join(dirname(dirname(soloPath)), 'readme.txt')))
check('the finished copy carries its marker', dirs1.length === 1 && existsSync(join(unpackedRoot, dirs1[0], '.matelite-unpacked.json')))
check('no half-built folder is left', !unpackedDirs().some(name => name.endsWith('.partial')))
check('no gallery opened for one model', (await app.windows('/shelf.html')).length === 0)
check('and no extra character window', (await characterCount(app)) === 1)
const sentOne = await sent(app)
note('sent to the window', sentOne)
check('main sent "Unpacking one.zip…" to the window', sentOne.some(t => /^Unpacking one\.zip…/.test(t)))
check('a single archive carries no "(1 of 1)"', !sentOne.some(t => /\(1 of 1\)/.test(t)))
const seenOne = await seen(live)
note('the window showed', seenOne)
check('the window showed the progress, then loaded the model', seenOne.some(t => /^Unpacking one\.zip…/.test(t)) && seenOne.some(t => /^Loading solo/.test(t)), JSON.stringify(seenOne))
check('the window marks progress lines busy and every other line not busy', busyOk(await busyLines(live)), JSON.stringify(await busyLines(live)))
check('the status line is clear once the model is open', !!(await waitFor(() => hidden(live, 'status'), 10000)))

// ======================= 3. a rar holding two models opens the gallery =======================
await live.ev('(window.__seen.length = 0, true)')
await idle(live)
await dragFiles(live, [files.pair])
const pair = await waitFor(() => { const l = library(app); return l.some(p => /[\\/]a\.vrm$/.test(p)) && l.some(p => /[\\/]b\.vrm$/.test(p)) }, 20000)
check('a rar holding two models adds both to the library', !!pair)
let shelf = await app.page('mate://app/shelf.html')
check('the gallery opened', !!shelf && (await app.windows('/shelf.html')).length === 1)
const pairTiles = await waitFor(async () => { const t = await tiles(shelf); return t.some(x => x.name === 'a') && t.some(x => x.name === 'b') ? t : null }, 10000)
check('the gallery lists both', !!pairTiles, JSON.stringify(pairTiles?.map(t => t.name)))
const pairNotice = await waitFor(async () => { const s = await text(shelf, 'status'); return /Added 2 models/.test(s) ? s : null }, 8000)
note('gallery notice after the rar', pairNotice)
check('the notice says what was added and unpacked', !!pairNotice && /Unpacked 1 archive/.test(pairNotice), String(pairNotice))
check('the window\'s own message is cleared when the gallery opens', !!(await waitFor(() => hidden(live, 'status'), 6000)))
check('the character window count is unchanged', (await characterCount(app)) === 1)
check('a second folder holds the rar, with its marker', unpackedDirs().length === 2 && unpackedDirs().every(n => existsSync(join(unpackedRoot, n, '.matelite-unpacked.json'))))

// ======================= 4. a folder of three archives, dropped on the gallery =======================
await watch(shelf)
const beforeMany = library(app).length
await dragFiles(shelf, [realpathSync(many)], 300, 300)
const gotMany = await waitFor(() => library(app).length === beforeMany + 5, 25000)
check('three archives and a loose model add five models', !!gotMany, `${library(app).length - beforeMany} added`)
const seenShelf = await seen(shelf)
note('the gallery status showed', seenShelf)
for (const part of ['1 of 3', '2 of 3', '3 of 3']) check(`the gallery's status line showed "(${part})"`, seenShelf.some(t => t.startsWith('Unpacking') && t.includes(`(${part})`)), JSON.stringify(seenShelf.filter(t => t.startsWith('Unpacking'))))
const manyNotice = await waitFor(async () => { const s = await text(shelf, 'status'); return /Added 5 models/.test(s) ? s : null }, 8000)
check('the notice counts the models and the unpacked archives', !!manyNotice && /Unpacked 3 archives/.test(manyNotice), String(manyNotice))
check('the gallery marks progress busy and the final notice not busy', busyOk(await busyLines(shelf)) && (await shelf.ev("document.getElementById('status').getAttribute('aria-busy')")) === 'false', JSON.stringify((await busyLines(shelf)).slice(-3)))
check('there are now five unpacked folders', unpackedDirs().length === 5, JSON.stringify(unpackedDirs()))

// ======================= 5. the same archive again is reused =======================
const dirsBefore = unpackedDirs()
await app.mainEval('(globalThis.__sent.length = 0, true)')
await live.ev('(window.__seen.length = 0, true)')
await idle(live)
await dragFiles(live, [files.one])
await sleep(2500)
check('adding it again makes no new folder', same(unpackedDirs(), dirsBefore), JSON.stringify(unpackedDirs()))
check('and it shows no unpacking progress', (await sent(app)).length === 0, JSON.stringify(await sent(app)))
check('and still opens its model in the window', (await seen(live)).some(t => /^Loading solo/.test(t)), JSON.stringify(await seen(live)))
await waitFor(() => hidden(live, 'status'), 10000)

// ======================= 6. archives that cannot be unpacked =======================
const libraryBeforeBad = library(app).length
const say = async (paths, pattern) => {
  await dragFiles(shelf, paths, 300, 300)
  return waitFor(async () => { const s = await text(shelf, 'status'); return pattern.test(s) ? s : null }, 12000)
}
const badNotice = await say([files.bad], /could not be unpacked/)
note('damaged zip', badNotice)
check('a damaged zip is named and explained', !!badNotice && /bad\.zip \(damaged or incomplete\)/.test(badNotice), String(badNotice))
check('and the notice says what to do', !!badNotice && /another program/.test(badNotice), String(badNotice))
const secretNotice = await say([files.secret], /password/)
note('password zip', secretNotice)
check('a password-protected zip is named and explained', !!secretNotice && /secret\.zip \(password protected\)/.test(secretNotice), String(secretNotice))
check('neither failure left a folder behind', same(unpackedDirs(), dirsBefore), JSON.stringify(unpackedDirs()))
check('neither failure added a model', library(app).length === libraryBeforeBad)

const evilNotice = await say([files.evil], /skipped/)
note('unsafe name', evilNotice)
check('a zip with a name that climbs out of its folder still gives its safe model', library(app).length === libraryBeforeBad + 1 && library(app).some(p => /[\\/]fine\.vrm$/.test(p)), String(library(app).length - libraryBeforeBad))
check('the notice says one file was skipped', !!evilNotice && /1 file inside archives was skipped/.test(evilNotice), String(evilNotice))
check('nothing named escape.vrm exists anywhere in the profile or the scratch folder', walk(profile).concat(walk(root)).every(path => !/escape\.vrm$/.test(path)))
check('and only the app\'s own folders are under unpacked', unpackedDirs().every(n => /^[0-9a-f]{16}$/.test(n)), JSON.stringify(unpackedDirs()))

const sevenNotice = await say([files.seven], /left out/)
note('7z', sevenNotice)
check('a 7z is counted as left out, with a way forward', !!sevenNotice && /1 archive was left out/.test(sevenNotice) && /Extract it/.test(sevenNotice), String(sevenNotice))
check('and nothing was unpacked for it', unpackedDirs().length === dirsBefore.length + 1, JSON.stringify(unpackedDirs()))

// ======================= 7. the open dialog =======================
await live.ev('(window.__seen.length = 0, true)')
await idle(live)
await app.answerDialog([model])
check('the Open button is there', await click(live, '#open'))
check('a plain model still opens from the dialog', !!(await waitFor(async () => (await seen(live)).some(t => /^Loading /.test(t)), 12000)), JSON.stringify(await seen(live)))
await waitFor(() => hidden(live, 'status'), 10000)
await live.ev('(window.__seen.length = 0, true)')
await idle(live)
await app.answerDialog([files.dialog])
await click(live, '#open')
const pick = await waitFor(() => library(app).find(p => /pick\.vrm$/.test(p)), 20000)
check('a zip chosen in the dialog is unpacked and its model opens', !!pick, pick ?? '')
check('the dialog\'s unpack showed progress too', (await seen(live)).some(t => /^Unpacking dialog\.zip…/.test(t)), JSON.stringify(await seen(live)))
await waitFor(() => hidden(live, 'status'), 10000)

// ======================= 7b. Cancel while a folder of archives unpacks =======================
// Eight zips, each holding 4 MB that cannot be squeezed, dropped on the gallery. The page presses Cancel the moment the third
// "Unpacking" line shows, so two have finished (an observer inside the page, so there is no race with this script). The files are outside the inbox
// so the checks on the person's own archives below are not disturbed.
const cancelDir = join(root, 'cancel-inbox')
for (let i = 1; i <= 8; i++) write(join(cancelDir, `c${i}.zip`), zipOf([[`c${i}/m${i}.vrm`, randomBytes(4 * 1024 * 1024)]]))
const cancelStats = await shelf.ev(`(() => {
  window.__cancelClicks = 0
  window.__cancelSeenVisible = false
  const s = document.getElementById('status'), b = document.getElementById('cancel-unpack')
  new MutationObserver(() => {
    if (/^Unpacking .*\(3 of 8\)/.test(s.textContent)) {
      if (!b.hidden) window.__cancelSeenVisible = true
      if (!b.hidden && !b.disabled && !window.__cancelClicks) { window.__cancelClicks++; b.click() }
    }
  }).observe(s, { childList: true, characterData: true, subtree: true })
  return true
})()`)
const dirsBeforeCancel = unpackedDirs()
const libraryBeforeCancel = library(app).length
await dragFiles(shelf, [realpathSync(cancelDir)], 300, 300)
const cancelNotice = await waitFor(async () => { const s = await text(shelf, 'status'); return /^Cancelled\./.test(s) || /^Added \d+ models?\. Cancelled\./.test(s) ? s : null }, 25000)
note('cancel notice', cancelNotice)
check('the gallery showed a visible Cancel button while it unpacked', await shelf.ev('window.__cancelSeenVisible'))
check('and it was pressed once', (await shelf.ev('window.__cancelClicks')) === 1)
check('the notice says the person cancelled, not that it failed', !!cancelNotice && /Cancelled\. \d+ archives? w(as|ere) not unpacked\./.test(cancelNotice) && !/could not be unpacked|another program/.test(cancelNotice), String(cancelNotice))
const madeByCancel = unpackedDirs().filter(name => !dirsBeforeCancel.includes(name))
check('fewer than eight were unpacked', madeByCancel.length < 8, String(madeByCancel.length))
check('no half-built folder is left', unpackedDirs().every(name => !name.endsWith('.partial')), JSON.stringify(unpackedDirs()))
check('every folder that was made is whole', madeByCancel.every(name => existsSync(join(unpackedRoot, name, '.matelite-unpacked.json'))))
check('two or more finished first and were kept', madeByCancel.length >= 2, String(madeByCancel.length))
check('the models of the ones that finished were added, and only those', library(app).length === libraryBeforeCancel + madeByCancel.length, `${library(app).length - libraryBeforeCancel} added, ${madeByCancel.length} folders`)
check('the Cancel button is gone again, and the status is not busy', (await hidden(shelf, 'cancel-unpack')) === true && (await shelf.ev("document.getElementById('status').getAttribute('aria-busy')")) === 'false')
// Cancelling leaves the unpacker working: one of the same archives, added again, unpacks.
const retried = join(cancelDir, 'c8.zip')
await dragFiles(shelf, [realpathSync(retried)], 300, 300)
const retryNotice = await waitFor(async () => { const s = await text(shelf, 'status'); return /already in the gallery|^Added 1 model|Unpacked/.test(s) ? s : null }, 15000)
check('adding an archive after a cancel works', !!retryNotice && !/Cancelled/.test(retryNotice), String(retryNotice))

// ======================= 8. the person's archives, and a clean quit =======================
check('none of the person\'s archives changed', same(fingerprint(), inboxBefore))
check('nothing was added next to them', walk(inbox).length === Object.keys(inboxBefore).length)
check('every unpacked folder is whole: a marker and no .partial', unpackedDirs().every(n => !n.endsWith('.partial') && existsSync(join(unpackedRoot, n, '.matelite-unpacked.json'))))
app.mainEval(`process.mainModule.require('electron').app.quit()`).catch(() => {})
await sleep(300)
app.detach()
const gone = await waitFor(async () => app.exited, 20000)
check('the app quits normally', !!gone)
if (!app.exited) await app.stop()
const saved = existsSync(join(profile, 'settings.json')) ? JSON.parse(readFileSync(join(profile, 'settings.json'), 'utf8')) : {}
const remembered = saved.characters?.[0]?.path ?? ''
check('the character remembers the model it opened from the archive', remembered === pick, remembered)

const failed = results.filter(r => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} passed`)
for (const f of failed) console.log('FAILED: ' + f.name + (f.detail ? '  [' + f.detail + ']' : ''))
process.exit(failed.length ? 1 : 0)
