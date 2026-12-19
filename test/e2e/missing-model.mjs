// A model file that moved: the gallery and the character window say so and offer Find or Remove, on a real launch.
// args: <app folder or exe> <scratch folder> <model.vrm>
// Ports 9361 (page) and 9362 (Node inspector). About 1 minute.
//
// What it checks, against the real app (all files are copies of the one model you pass in):
//   - gallery: a file that was moved shows as "Missing", with a row that says so and offers "Find in a folder…" and "Remove from list";
//   - Find in a folder that holds the file points the list at its new place and the tile is no longer missing;
//   - Find in a folder that does not hold it says so and changes nothing;
//   - Remove forgets the entry and never touches a file on disk;
//   - character window: a saved character whose file is gone starts with a card (it used to fail silently) that offers
//     Find, Remove from library and Not now; Escape closes it; a missing row in the library opens the same card;
//   - Find there opens the model from its new place; Remove forgets it, and nothing was deleted.
// Not covered: a real Windows folder dialog (stubbed), a real mouse.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, realpathSync, copyFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'

const [target, here, modelArg] = process.argv.slice(2)
const model = realpathSync(modelArg)
const port = 9361, inspectPort = 9362
const sleep = ms => new Promise(r => setTimeout(r, ms))
const launcher = target.toLowerCase().endsWith('.exe') ? [target, []] : [join(target, 'node_modules', 'electron', 'dist', 'electron.exe'), [target]]
const START = { x: 200, y: 150, width: 330, height: 420 }

const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  [' + detail + ']' : '')) }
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

async function launch(root, settings) {
  rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true })
  writeFileSync(join(root, 'settings.json'), JSON.stringify(settings))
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
  for (const t0 = Date.now(); Date.now() - t0 < 30000 && !(await app.mainEval(`process.mainModule.require('electron').app.isReady()`).catch(() => false));) await sleep(150)
  // Menus and the folder dialog are stubbed, so nothing native is shown and no real dialog is needed.
  await app.mainEval(`(() => {
    const { Menu, Tray, dialog } = process.mainModule.require('electron')
    globalThis.__probe = { context: null, tray: null }
    Menu.prototype.popup = function () { __probe.context = this }
    const set = Tray.prototype.setContextMenu
    Tray.prototype.setContextMenu = function (menu) { __probe.tray = menu; return set.call(this, menu) }
    globalThis.__dialog = { canceled: true, filePaths: [] }
    dialog.showOpenDialog = async () => globalThis.__dialog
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
  app.settings = () => JSON.parse(readFileSync(join(root, 'settings.json'), 'utf8'))
  app.stop = () => { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']); return sleep(4000) }
  const attach = async entry => {
    const cdp = await connect(entry.webSocketDebuggerUrl)
    await cdp.send('Runtime.enable')
    await cdp.send('Page.enable')
    const ev = async x => {
      const r = await cdp.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })
      return r.result?.exceptionDetails ? 'EXC ' + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text) : r.result?.result?.value
    }
    return { cdp, ev }
  }
  app.page = async prefix => {
    let entry = null
    for (const t0 = Date.now(); !entry && Date.now() - t0 < 20000;) {
      entry = ((await get(port, '/json')) ?? []).find(x => x.type === 'page' && x.url.startsWith(prefix))
      if (!entry) await sleep(100)
    }
    return entry ? attach(entry) : null
  }
  return app
}

// ---- fixtures: only copies of the one model --------------------------------------------------------------------------
const root = join(here, 'e2e-missing')
rmSync(root, { recursive: true, force: true })
const put = path => { mkdirSync(join(path, '..'), { recursive: true }); copyFileSync(model, path); return path }
const hana = put(join(root, 'lib', 'hana.vrm'))
const kai = put(join(root, 'lib', 'kai.vrm'))
const open = put(join(root, 'lib', 'open.vrm'))
const rin = put(join(root, 'lib', 'rin.vrm'))
mkdirSync(join(root, 'empty'), { recursive: true })
const absOf = path => realpathSync(path)
const profile = join(here, 'e2e-missing-profile')

// ---- page helpers ------------------------------------------------------------------------------------------------------
const tiles = shelf => shelf.ev(`[...document.querySelectorAll('#grid > li')].map(li => ({ path: li.dataset.path, name: li.querySelector('.name').textContent, kind: li.querySelector('.kind').textContent, missing: li.classList.contains('missing') }))`)
const text = (page, id) => page.ev(`document.getElementById(${JSON.stringify(id)}).textContent`)
// A page that is still loading answers with an error string; that must count as 'not shown', never as shown.
const shown = async (page, id) => (await page.ev(`(() => { const el = document.getElementById(${JSON.stringify(id)}); return !!el && !el.hidden })()`)) === true
const click = (page, selector) => page.ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); return true })()`)
const clickTile = (shelf, name) => shelf.ev(`(() => { const li = [...document.querySelectorAll('#grid > li')].find(l => l.querySelector('.name').textContent === ${JSON.stringify(name)}); if (!li) return false; li.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); return true })()`)
const library = app => app.settings().library ?? []
const tileOf = async (shelf, name) => (await tiles(shelf)).find(t => t.name === name)

// ======================= 1. the gallery =======================
// hana moves to another folder; kai is gone for good.
const movedFolder = join(root, 'moved')
mkdirSync(join(movedFolder, 'deep'), { recursive: true })
renameSync(hana, join(movedFolder, 'deep', 'hana.vrm'))
rmSync(kai)
let app = await launch(profile, {
  library: [hana, kai, open, rin],
  characters: [{ path: open, bounds: START, zoom: 1, prefs: { motion: true } }],
})
await waitFor(() => app.hasItem('tray', 'Show avatar gallery'), 8000)
await app.pick('tray', ['Show avatar gallery'])
let shelf = await app.page('mate://app/shelf.html')
check('the gallery opens', !!shelf)
await waitFor(async () => (await tiles(shelf))?.length === 4, 10000)
check('a file that moved or was deleted is marked as missing', (await tileOf(shelf, 'hana'))?.missing === true && (await tileOf(shelf, 'kai'))?.missing === true, JSON.stringify(await tiles(shelf)))
check('files that are there are not marked', (await tileOf(shelf, 'open'))?.missing === false && (await tileOf(shelf, 'rin'))?.missing === false)
check('the tile says "Missing"', (await tileOf(shelf, 'hana'))?.kind === 'Missing', (await tileOf(shelf, 'hana'))?.kind)
check('with nothing selected the gallery counts them', (await shown(shelf, 'missing-row')) && /^2 avatars can’t be found/.test(await text(shelf, 'missing-text')), await text(shelf, 'missing-text'))
check('and offers no buttons until one is selected', !(await shown(shelf, 'missing-find')) && !(await shown(shelf, 'missing-remove')))

await clickTile(shelf, 'hana')
check('selecting a missing one names it and offers Find and Remove', (await shown(shelf, 'missing-find')) && (await shown(shelf, 'missing-remove')) && /^“hana” can’t be found/.test(await text(shelf, 'missing-text')), await text(shelf, 'missing-text'))

// Find in a folder that does not hold it.
await app.answerDialog([absOf(join(root, 'empty'))])
await click(shelf, '#missing-find')
await waitFor(async () => /no models|not in that folder/i.test(await text(shelf, 'status')), 8000)
check('looking in a folder without it says so', /no models|not in that folder/i.test(await text(shelf, 'status')), await text(shelf, 'status'))
check('and the list is unchanged', library(app).includes(hana) && (await tileOf(shelf, 'hana'))?.missing === true)

// Find in the folder it moved to (one level above where it sits now).
await app.answerDialog([absOf(movedFolder)])
await click(shelf, '#missing-find')
const relinked = await waitFor(async () => { const t = await tileOf(shelf, 'hana'); return t && !t.missing ? t : null }, 10000)
check('finding it in the folder it moved to relinks the tile', !!relinked, JSON.stringify(await tiles(shelf)))
check('the list now points at the new place', library(app).some(p => p.toLowerCase().endsWith(join('moved', 'deep', 'hana.vrm').toLowerCase())) && !library(app).includes(hana), JSON.stringify(library(app)))
check('the status says what happened', /hana/.test(await text(shelf, 'status')) && /new place/.test(await text(shelf, 'status')), await text(shelf, 'status'))
check('the file was not moved or copied by the app', existsSync(join(movedFolder, 'deep', 'hana.vrm')) && !existsSync(hana))

// Remove kai, whose file is gone.
await clickTile(shelf, 'kai')
await click(shelf, '#missing-remove')
const removed = await waitFor(async () => !(await tileOf(shelf, 'kai')), 8000)
check('Remove takes it out of the list', !!removed && !library(app).includes(kai), JSON.stringify(library(app)))
check('with nothing missing any more the row goes away', !(await shown(shelf, 'missing-row')))
check('the other files are untouched', existsSync(open) && existsSync(rin) && existsSync(join(movedFolder, 'deep', 'hana.vrm')))
await app.stop()

// ======================= 2. the character window =======================
rmSync(rin)
app = await launch(profile, {
  library: [open, rin],
  characters: [{ path: rin, bounds: START, zoom: 1, prefs: { motion: true } }],
})
const page = await app.page('mate://app/index.html')
check('a character window opens', !!page)
const card = await waitFor(async () => (await shown(page, 'missing')) || null, 15000)
check('a saved character whose file is gone starts with a card', !!card)
check('the card names the file and what happened', /rin/.test(await text(page, 'missing-title')) && /moved, renamed or deleted/.test(await text(page, 'missing-detail')), await text(page, 'missing-title'))
check('the card offers Find, Remove and Not now', ['missing-find', 'missing-forget', 'missing-close'].every(id => !!id) && (await page.ev(`['missing-find','missing-forget','missing-close'].map(id => document.getElementById(id).textContent).join('|')`)) === 'Find in a folder…|Remove from library|Not now')
check('keyboard focus starts on Find', (await page.ev(`document.activeElement?.id`)) === 'missing-find')

await click(page, '#missing-close')
check('Not now closes it and keeps the entry', !(await shown(page, 'missing')) && library(app).includes(rin))

// The library row opens the same card, and Escape closes it.
await click(page, '#library-toggle')
await waitFor(async () => (await page.ev(`document.querySelectorAll('#library-list li.missing').length`)) === 1, 6000)
check('the library marks the missing one', (await page.ev(`document.querySelectorAll('#library-list li.missing').length`)) === 1)
await page.ev(`document.querySelector('#library-list li.missing button.open').click()`)
check('choosing it opens the card instead of failing', await shown(page, 'missing'))
await page.ev(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`)
check('Escape closes the card', !(await shown(page, 'missing')))

// Find in a folder that does not hold it, then in the folder where it now is.
await page.ev(`document.querySelector('#library-list li.missing button.open') ? 0 : document.getElementById('library-toggle').click()`)
await page.ev(`document.querySelector('#library-list li.missing button.open')?.click()`)
await app.answerDialog([absOf(join(root, 'empty'))])
await click(page, '#missing-find')
await waitFor(async () => (await text(page, 'missing-note')).length > 0, 8000)
check('a folder without the file says so on the card', /not in that folder|no models/i.test(await text(page, 'missing-note')) && (await shown(page, 'missing')), await text(page, 'missing-note'))
const newRin = put(join(root, 'moved', 'rin.vrm'))
await app.answerDialog([absOf(join(root, 'moved'))])
await click(page, '#missing-find')
await waitFor(async () => !(await shown(page, 'missing')), 10000)
check('Find in the right folder closes the card', !(await shown(page, 'missing')))
check('the library and the saved character now point at the new file', !!(await waitFor(() => library(app).some(p => p.toLowerCase() === absOf(newRin).toLowerCase()) && (app.settings().characters ?? []).some(c => c.path?.toLowerCase() === absOf(newRin).toLowerCase()), 8000)), JSON.stringify({ library: library(app), characters: (app.settings().characters ?? []).map(c => c.path) }))
await app.stop()

// Remove from library, from the start-up card.
rmSync(newRin)
app = await launch(profile, {
  library: [open, newRin],
  characters: [{ path: newRin, bounds: START, zoom: 1, prefs: { motion: true } }],
})
const page2 = await app.page('mate://app/index.html')
await waitFor(async () => (await shown(page2, 'missing')) || null, 15000)
check('the card shows again at the next start', await shown(page2, 'missing'))
await click(page2, '#missing-forget')
await waitFor(async () => !(await shown(page2, 'missing')), 8000)
check('Remove from library closes the card and says the file was not touched', !(await shown(page2, 'missing')) && /not touched/.test(await page2.ev(`document.body.innerText`)), '')
check('the entry is gone from the library and the saved characters', !!(await waitFor(() => !library(app).includes(newRin) && !(app.settings().characters ?? []).some(c => c.path === newRin), 8000)), JSON.stringify({ library: library(app), characters: app.settings().characters }))
check('the other model is still listed and on disk', library(app).includes(open) && existsSync(open))
await app.stop()

const failed = results.filter(r => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} passed`)
for (const f of failed) console.log('FAILED: ' + f.name + (f.detail ? '  [' + f.detail + ']' : ''))
process.exit(failed.length ? 1 : 0)
