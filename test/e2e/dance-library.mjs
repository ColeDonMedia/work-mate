// The animation library and dance music (clips kept, dropped, played in order or shuffled, at a speed, with a song)
// on a real launch (isolated profiles).
// args: <app folder or exe> <scratch folder> <model.vrm> <dance.vmd>
// Ports 9361 (page) and 9362 (Node inspector). About 3 minutes.
//
// What it checks, against the real app:
//   - several imported clips are kept (a file, not a path in a page) and still there after a restart;
//   - the animation folder lists .vmd files; a clip next to a same-name sound file is marked "(music)";
//   - a clip that has moved is listed as missing, with no address to play;
//   - Dance menu (right-click and tray): speed, playlist, loops per clip, music; a change reaches settings.json;
//   - a dropped .vmd (a real file drag sent through the browser's input) is kept and plays; a clip-only drop on a window
//     without a VRM gets the "open an avatar first" message;
//   - the song plays from a blob under the page's security policy, at the chosen speed, changes speed live, stops when
//     another animation starts, and is not started again by a restart or a quality change;
//   - playlist: order goes a, b, c, a...; shuffle reaches every clip and never repeats one straight away; "loops per
//     clip" and "speed" change how long each clip lasts (measured); repeat-one stays on its clip;
//   - turning "Dance music" off stops the song; the Motion button holds it;
//   - one song at a time across two windows.
// Not covered: sound that is actually heard (only the audio element is read), a real MMD dance with a song, random
// moves skipping while music plays (they need a minimum of a minute), display scales above 100%.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, realpathSync, copyFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'

const [target, here, modelArg, danceArg] = process.argv.slice(2)
const model = realpathSync(modelArg)
const dance = realpathSync(danceArg)
const port = 9361, inspectPort = 9362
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
  }))
}

// Start the app on `root` (a profile folder) with `settings` written first; returns handles for the pages and main process.
async function launch(root, settings, { fresh = true, wrapAudio = true } = {}) {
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
  // The entries of one submenu: label, kind, whether it is ticked and whether it can be used.
  app.items = (kind, path) => app.mainEval(`(() => {
    let items = __probe.${kind}?.items; if (!items) return null
    for (const label of ${JSON.stringify(path)}) { const item = items.find(i => i.label === label); if (!item) return null; items = item.submenu?.items ?? [] }
    return items.map(i => ({ label: i.label, type: i.type, checked: i.checked, enabled: i.enabled }))
  })()`)
  // Stand-ins for the file dialog: `answer` is the list of paths the next open dialog returns.
  app.dialog = paths => app.mainEval(`(() => { const { dialog } = process.mainModule.require('electron'); dialog.showOpenDialog = async () => ({ canceled: false, filePaths: ${JSON.stringify(paths)} }); return true })()`)
  const pages = []
  const want = settings?.characters?.length ?? 1
  for (const t0 = Date.now(); pages.length < want && Date.now() - t0 < 30000;) {
    await sleep(150)
    const list = ((await get(port, '/json')) ?? []).filter(x => x.type === 'page' && x.url.startsWith('mate://app/'))
    if (list.length >= want) {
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
  // Watch every Audio the page makes (the page reads songs through one), so the song can be read without a test hook in the app.
  // Added before the page starts again so nothing it plays on the way up is missed.
  if (wrapAudio) {
    const wrap = `(() => { if (window.__audios) return; window.__audios = []; const Real = window.Audio
      window.Audio = class extends Real { constructor(src) { super(src); window.__audios.push(this) } } })()`
    for (const page of pages) {
      await page.cdp.send('Page.enable')
      await page.cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: wrap })
      await page.ev(wrap)
    }
  }
  app.pages = pages
  app.stop = () => { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']); return sleep(4000) }
  app.settings = () => JSON.parse(readFileSync(join(root, 'settings.json'), 'utf8'))
  app.clips = () => { const file = join(root, 'animation-clips.json'); return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null }
  return app
}
const waitFor = async (test, ms = 15000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms;) { const v = await test(); if (v) return v; await sleep(60) }
  return null
}

// The state of one window's animation select, and of every song the page has made.
const select = page => page.ev(`(() => {
  const s = document.getElementById('animation')
  const groups = [...s.querySelectorAll('optgroup')].map(g => ({ label: g.label, options: [...g.querySelectorAll('option')].map(o => ({ value: o.value, text: o.textContent, disabled: o.disabled })) }))
  const loose = [...s.children].filter(o => o.tagName === 'OPTION').map(o => ({ value: o.value, text: o.textContent, disabled: o.disabled }))
  return { value: s.value, busy: s.disabled, groups, loose, status: document.getElementById('status').hidden ? '' : document.getElementById('status').textContent }
})()`)
// Finished loading its character: not busy, and the choices a VRM brings (Import) are listed.
const settled = page => waitFor(async () => { const s = await select(page); return s && !s.busy && s.loose?.some(o => o.value === 'import') ? s : null })
const songs = page => page.ev(`(window.__audios ?? []).map(a => ({ paused: a.paused, time: a.currentTime, rate: a.playbackRate, src: a.src.slice(0, 5), ended: a.ended }))`)
const playing = async page => (await songs(page)).filter(s => !s.paused)
const choose = (page, value) => page.ev(`(() => { const s = document.getElementById('animation'); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change')); return s.value })()`)
const rightClick = page => page.ev(`(() => { document.getElementById('stage').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 160, clientY: 200 })); return true })()`)
async function openMenu(app, page) {
  await app.mainEval(`__probe.context = null`)
  await rightClick(page)
  return waitFor(() => app.mainEval(`!!__probe.context`))
}
// "Dance music" flips what the menu showed when it was built, so it is opened afresh every time.
async function toggleMusic(app, page) {
  await openMenu(app, page)
  return app.pick('context', ['Dance', 'Dance music'])
}
const clipIds = async page => (await page.ev(`window.mate.getAnimationLibrary()`)).imported.map(c => c.id)
// How long (ms) the select stays on each value, sampled every 40 ms: the first sample after a change is where a clip begins.
async function sequence(page, ms) {
  const seen = []
  for (const t0 = Date.now(); Date.now() - t0 < ms;) {
    const v = await page.ev(`document.getElementById('animation').value`)
    if (v !== seen.at(-1)?.value) seen.push({ value: v, at: Date.now() })
    await sleep(40)
  }
  return seen
}
const gaps = seen => seen.slice(1).map((s, i) => s.at - seen[i].at)
const mean = list => list.reduce((a, b) => a + b, 0) / (list.length || 1)

// ---------------- fixtures: all inside the scratch folder ----------------
const files = join(here, 'e2e-dance-files')
rmSync(files, { recursive: true, force: true })
mkdirSync(join(files, 'folder'), { recursive: true })
const clip = name => join(files, name)
for (const name of ['a.vmd', 'b.vmd', 'c.vmd', 'd.vmd']) copyFileSync(dance, clip(name))
for (const name of ['f1.vmd', 'f2.vmd']) copyFileSync(dance, join(files, 'folder', name))
// A four second tone, 16-bit mono: the song that sits next to a.vmd.
{
  const rate = 8000, count = rate * 4, wav = Buffer.alloc(44 + count * 2)
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + count * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34)
  wav.write('data', 36); wav.writeUInt32LE(count * 2, 40)
  for (let i = 0; i < count; i++) wav.writeInt16LE(Math.round(Math.sin(i * 2 * Math.PI * 440 / rate) * 9000), 44 + i * 2)
  writeFileSync(clip('a.wav'), wav)
  writeFileSync(join(files, 'folder', 'f1.mp3'), Buffer.from('not really a song'))
}
// A one-pixel image: an avatar that cannot play animations.
const png = join(files, 'still.png')
writeFileSync(png, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64'))
const real = name => realpathSync(clip(name))
const A = real('a.vmd'), B = real('b.vmd'), C = real('c.vmd'), D = real('d.vmd')

// ======================= 1. one window: import, music, speed =======================
const root = join(here, 'e2e-dance')
const solo = { characters: [{ path: model, bounds: START, zoom: 1, prefs: { motion: true } }] }
let app = await launch(root, solo)
let page = app.pages[0]
let s = await settled(page)
check('a new profile has no clips and the default dance settings', app.clips() === null && JSON.stringify(await page.ev(`window.mate.getDance()`)) === JSON.stringify({ speed: 1, mode: 'single', loops: 1, music: true }), JSON.stringify(await page.ev(`window.mate.getDance()`)))
check('no imported group is listed before anything is imported', !s.groups.some(g => g.label === 'Imported clips') && !s.loose.some(o => o.value === 'forget-clips'))

await openMenu(app, page)
const speedItems = await app.items('context', ['Dance', 'Speed'])
const modeItems = await app.items('context', ['Dance', 'Playlist'])
const loopItems = await app.items('context', ['Dance', 'Loops per clip'])
const topItems = await app.items('context', ['Dance'])
note('dance menu', topItems?.map(i => i.label))
check('the right-click menu has Dance with speed, playlist, loops and music', topItems?.map(i => i.label).join('|') === 'Speed|Playlist|Loops per clip|Dance music')
check('speed lists six choices with Normal ticked', speedItems?.length === 6 && speedItems.find(i => i.checked)?.label === 'Normal (1×)')
check('the playlist has three modes with Repeat one clip ticked', modeItems?.length === 3 && modeItems.find(i => i.checked)?.label === 'Repeat one clip')
check('loops per clip is not offered while one clip repeats', (await app.mainEval(`__probe.context.items.find(i => i.label === 'Dance').submenu.items.find(i => i.label === 'Loops per clip').enabled`)) === false)
check('Dance music is ticked by default', (await app.items('context', ['Dance'])).find(i => i.label === 'Dance music')?.checked === true)

// Import one clip that has a song next to it.
await app.dialog([A])
await choose(page, 'import')
s = await waitFor(async () => { const r = await select(page); return r && !r.busy && r.value.startsWith('clip:') ? r : null })
check('importing a clip plays it', !!s && s.value.startsWith('clip:'), s?.value)
check('the clip is kept in a file, by its real path', JSON.stringify(app.clips()?.files) === JSON.stringify([A]), JSON.stringify(app.clips()))
const idA = s?.value.slice(5)
const builtIn = s?.loose.find(o => o.text === 'Wave')
note('built-in animations', s?.loose.map(o => o.text + '=' + o.value))
const group = s?.groups.find(g => g.label === 'Imported clips')
check('the clip is listed under Imported clips and marked as having music', group?.options.length === 1 && /a \(music\)/.test(group.options[0].text), JSON.stringify(group?.options))
check('a Forget imported clips entry appears', s?.loose.some(o => o.value === 'forget-clips'))
check('the choice is remembered for this character', app.settings().characters[0].prefs.animation === s?.value, app.settings().characters[0].prefs.animation)
const song = await waitFor(async () => { const p = await playing(page); return p.length && p[0].time > 0.3 ? p : null }, 8000)
check('the song plays from a blob under the page policy', song?.length === 1 && song[0].src === 'blob:', JSON.stringify(song))
check('the song starts at normal speed', song?.[0]?.rate === 1)
note('first song', song)

// Speed changes live, for the clip and for the song.
check('picking a speed from the menu reports it', await app.pick('context', ['Dance', 'Speed', '0.5×']))
await sleep(500)
check('the speed is saved', app.settings().dance?.speed === 0.5, JSON.stringify(app.settings().dance))
check('the song follows a speed change at once', (await songs(page)).at(-1)?.rate === 0.5, JSON.stringify(await songs(page)))
check('the window is told the new settings', (await page.ev(`window.mate.getDance()`)).speed === 0.5)

// Music off stops the song; on starts it again for the clip that was picked.
await toggleMusic(app, page)
await sleep(600)
check('turning Dance music off stops the song', (await playing(page)).length === 0 && app.settings().dance.music === false)
await toggleMusic(app, page)
const back = await waitFor(async () => { const p = await playing(page); return p.length ? p : null }, 6000)
check('turning it on again plays the song of the clip that is playing', back?.length === 1 && back[0].rate === 0.5, JSON.stringify(back))

// The Motion button holds the song.
await page.ev(`document.getElementById('motion').click()`)
await sleep(700)
check('turning Motion off holds the song', (await playing(page)).length === 0, JSON.stringify(await songs(page)))
await page.ev(`document.getElementById('motion').click()`)
check('turning Motion on lets the song go on', !!(await waitFor(async () => (await playing(page)).length, 4000)))

// Another animation stops the song.
await app.pick('context', ['Dance', 'Speed', 'Normal (1×)'])
await choose(page, builtIn.value)
await sleep(900)
check('a different animation stops the song', (await playing(page)).length === 0, JSON.stringify(await songs(page)))

// Two more clips at once: both are kept and the first one plays.
await app.dialog([B, C])
await choose(page, 'import')
s = await waitFor(async () => { const r = await select(page); return r && !r.busy && r.value.startsWith('clip:') && r.value !== 'clip:' + idA ? r : null })
const ids = await clipIds(page)
check('three clips are kept now, in the order they came', ids.length === 3 && ids[0] === idA && JSON.stringify(app.clips().files) === JSON.stringify([A, B, C]), JSON.stringify(app.clips()?.files))
check('the first clip of a multiple import plays', s?.value === 'clip:' + ids[1], s?.value)
check('a clip with no song next to it plays no song', (await playing(page)).length === 0)

// A clip that has moved is listed as missing.
renameSync(clip('c.vmd'), clip('c.moved'))
const moved = await page.ev(`window.mate.getAnimationLibrary()`)
const lostC = moved.imported.find(c => c.id === ids[2])
check('a moved clip is listed as missing with no address', lostC?.missing === true && lostC?.url === null, JSON.stringify(lostC))
renameSync(clip('c.moved'), clip('c.vmd'))
check('and it is found again when the file is back', (await page.ev(`window.mate.getAnimationLibrary()`)).imported.find(c => c.id === ids[2])?.missing === false)

// ======================= 2. the playlist =======================
const play = value => choose(page, value)
await app.pick('context', ['Dance', 'Speed', '2×'])
await app.pick('context', ['Dance', 'Playlist', 'Play clips in order'])
await sleep(400)
check('the playlist mode and speed are saved', app.settings().dance.mode === 'order' && app.settings().dance.speed === 2, JSON.stringify(app.settings().dance))
await openMenu(app, page)
check('the loops entry is enabled in order mode', (await app.mainEval(`__probe.context.items.find(i => i.label === 'Dance').submenu.items.find(i => i.label === 'Loops per clip').enabled`)) === true)

await play('clip:' + ids[0])
let order = await sequence(page, 7500)
const names = order.map(o => o.value)
note('order mode, one loop, double speed', { names: names.map(n => n.slice(0, 10)), gaps: gaps(order) })
check('order mode goes a, b, c, then back to a', names.slice(0, 5).join(' ') === ['clip:' + ids[0], 'clip:' + ids[1], 'clip:' + ids[2], 'clip:' + ids[0], 'clip:' + ids[1]].join(' '), names.map(n => n.slice(0, 9)).join(' '))
const gap2 = mean(gaps(order).slice(1, 4))
check('at double speed a clip lasts about a second', gap2 > 600 && gap2 < 1700, Math.round(gap2) + ' ms')
let agree = false
for (let i = 0; i < 6 && !agree; i++) { const shown = (await select(page)).value; await sleep(150); agree = app.settings().characters[0].prefs.animation === shown && shown === (await select(page)).value }
check('the next clip is remembered as it starts', agree)

await app.pick('context', ['Dance', 'Speed', 'Normal (1×)'])
order = await sequence(page, 6000)
const gap1 = mean(gaps(order).slice(1, 3))
note('order mode, normal speed', { gaps: gaps(order) })
check('at normal speed a clip lasts about twice as long', gap1 > gap2 * 1.5 && gap1 > 1500 && gap1 < 3400, Math.round(gap1) + ' ms against ' + Math.round(gap2) + ' ms')

await app.pick('context', ['Dance', 'Loops per clip', '2 loops'])
await app.pick('context', ['Dance', 'Speed', '2×'])
await sleep(500)
order = await sequence(page, 6500)
const gapL = mean(gaps(order).slice(1, 3))
note('order mode, two loops, double speed', { gaps: gaps(order) })
check('two loops per clip make each clip last about twice as long', gapL > gap2 * 1.5 && gapL < 3600, Math.round(gapL) + ' ms')
await app.pick('context', ['Dance', 'Loops per clip', '1 loop'])

// The song goes with its clip in a playlist: a has one, b and c do not.
await app.pick('context', ['Dance', 'Speed', 'Normal (1×)'])
await play('clip:' + ids[0])
check('the song plays with a', !!(await waitFor(async () => (await playing(page)).length, 6000)))
await app.pick('context', ['Dance', 'Speed', '2×'])
const before = (await songs(page)).length
await waitFor(async () => (await select(page)).value === 'clip:' + ids[1], 6000)
await sleep(300)
check('the song stops when the playlist moves to a clip with none', (await playing(page)).length === 0)
await waitFor(async () => (await select(page)).value === 'clip:' + ids[0], 6000)
check('and plays again when the playlist comes back to a', !!(await waitFor(async () => (await songs(page)).length > before && (await playing(page)).length, 6000)), JSON.stringify(await songs(page)))

// Shuffle: every clip turns up, none repeats straight away.
await app.pick('context', ['Dance', 'Playlist', 'Shuffle clips'])
await sleep(300)
order = await sequence(page, 9000)
const mix = order.map(o => o.value)
note('shuffle', mix.map(n => n.slice(5, 9)))
const clipsOnly = mix.filter(v => v.startsWith('clip:'))
check('shuffle plays every clip', new Set(clipsOnly).size === 3, new Set(clipsOnly).size + ' of 3')
// A repeat would keep the same clip for another loop, which shows as a gap twice as long as the others (the unit tests cover the rule itself).
check('shuffle never keeps a clip for a second loop', Math.max(...gaps(order).slice(1)) < 1800, JSON.stringify(gaps(order)))
check('shuffle plays at least five clips in nine seconds at double speed', clipsOnly.length >= 5, clipsOnly.length + ' changes')

// Repeat one clip stays where it is.
await app.pick('context', ['Dance', 'Playlist', 'Repeat one clip'])
await sleep(300)
const stay = (await select(page)).value
await sleep(4000)
check('repeat one clip stays on its clip', (await select(page)).value === stay, stay)

// A built-in animation picked now takes the playlist off (the pool is the user's clips only).
await choose(page, builtIn.value)
await app.pick('context', ['Dance', 'Playlist', 'Play clips in order'])
await sleep(3500)
check('a built-in animation is not taken over by the playlist', (await select(page)).value === builtIn.value, (await select(page)).value)
await app.pick('context', ['Dance', 'Playlist', 'Repeat one clip'])

// ======================= 3. the tray =======================
const trayModes = await app.items('tray', ['Dance', 'Playlist'])
check('the tray menu has the same Dance entries', trayModes?.length === 3 && (await app.items('tray', ['Dance']))?.length === 4, JSON.stringify(trayModes?.map(i => i.label)))
await app.pick('tray', ['Dance', 'Speed', '1.5×'])
await sleep(400)
check('a tray choice reaches settings.json and the window', app.settings().dance.speed === 1.5 && (await page.ev(`window.mate.getDance()`)).speed === 1.5)
await app.pick('tray', ['Dance', 'Speed', 'Normal (1×)'])
check('the tray follows a right-click choice', (await app.items('tray', ['Dance', 'Speed'])).find(i => i.checked)?.label === 'Normal (1×)')

// ======================= 4. a drop =======================
// A drag of a real file, sent as the browser's own input, so the page's drop handler reads its true path.
const dragFile = async (target, file) => {
  const data = { items: [{ mimeType: 'application/octet-stream', data: '' }], files: [file], dragOperationsMask: 1 }
  for (const type of ['dragEnter', 'dragOver', 'drop']) await target.cdp.send('Input.dispatchDragEvent', { type, x: 160, y: 200, data })
}
const beforeDrop = (await clipIds(page)).length
await dragFile(page, D)
const dropped = await waitFor(async () => { const r = await select(page); return !r.busy && (await clipIds(page)).length === beforeDrop + 1 ? r : null }, 8000)
if (!dropped) note('drop result', { clips: app.clips(), select: await select(page) })
check('a dropped .vmd is kept', JSON.stringify(app.clips()?.files) === JSON.stringify([A, B, C, D]), JSON.stringify(app.clips()?.files))
const idD = (await clipIds(page)).at(-1)
check('and it plays', dropped?.value === 'clip:' + idD, dropped?.value)

// Forget the clips: the list empties, the files stay.
const stillThere = [A, B, C, D].every(existsSync)
await choose(page, 'forget-clips')
const forgot = await waitFor(async () => { const r = await select(page); return !r.busy && !r.groups.some(g => g.label === 'Imported clips') ? r : null }, 6000)
check('Forget imported clips empties the list', !!forgot && JSON.stringify(app.clips()?.files) === '[]', JSON.stringify(app.clips()))
check('the clip files are not touched', stillThere && [A, B, C, D].every(existsSync))
check('a message says the files are still on the computer', /still on your computer/.test(forgot?.status ?? ''), forgot?.status)

// Import again so the restart below has something to keep.
await app.dialog([A, B, C])
await choose(page, 'import')
await waitFor(async () => (await clipIds(page)).length === 3, 8000)
const ids2 = await clipIds(page)
await app.pick('context', ['Dance', 'Speed', 'Normal (1×)'])
await choose(page, 'clip:' + ids2[1])
await settled(page)
await sleep(600)
await app.stop()

// ======================= 5. a restart and a quality change =======================
app = await launch(root, null, { fresh: false })
page = app.pages[0]
s = await settled(page)
check('the imported clips are still there after a restart', JSON.stringify((await clipIds(page))) === JSON.stringify(ids2), JSON.stringify(app.clips()?.files))
check('the clip that was playing is playing again', s?.value === 'clip:' + ids2[1], s?.value)
await sleep(1200)
check('a restart does not start the song', (await songs(page)).length === 0, JSON.stringify(await songs(page)))
await choose(page, 'clip:' + ids2[0])
await waitFor(async () => (await playing(page)).length, 6000)
await page.ev(`window.__seen = document.querySelector('#stage canvas'); true`)
await openMenu(app, page)
note('quality pick', await app.pick('context', ['Quality', 'Low (fastest)']))
const fresh = await waitFor(() => page.ev(`(() => { const c = document.querySelector('#stage canvas'); return !!c && c !== window.__seen && !document.getElementById('animation').disabled })()`), 15000)
check('a quality change loads the character again', !!fresh)
s = await settled(page)
await sleep(1200)
check('the clip survives a quality change', s?.value === 'clip:' + ids2[0], s?.value)
check('a quality change does not start the song again', (await playing(page)).length === 0, JSON.stringify(await songs(page)))
check('the dance settings survive too', JSON.stringify(await page.ev(`window.mate.getDance()`)) === JSON.stringify({ speed: 1, mode: 'single', loops: 1, music: true }))
await app.stop()

// ======================= 6. two windows, and a window with no VRM =======================
const two = {
  quality: 'normal',
  characters: [
    { path: model, bounds: START, zoom: 1, prefs: { motion: true } },
    { path: model, bounds: { ...START, x: 600 }, zoom: 1, prefs: { motion: true } },
  ],
}
app = await launch(root, two, { fresh: false })
const [w1, w2] = app.pages
await settled(w1); await settled(w2)
const idsTwo = await clipIds(w1)
await choose(w1, 'clip:' + idsTwo[0])
check('the first window plays the song', !!(await waitFor(async () => (await playing(w1)).length, 8000)))
await choose(w2, 'clip:' + idsTwo[0])
const second = await waitFor(async () => (await playing(w2)).length, 8000)
await sleep(600)
check('the second window plays the song too', !!second)
check('and the first window stops its own: one song at a time', (await playing(w1)).length === 0 && (await playing(w2)).length === 1, JSON.stringify([await songs(w1), await songs(w2)]))
await app.stop()

const withPicture = { characters: [{ path: realpathSync(png), bounds: START, zoom: 1, prefs: { motion: true } }] }
app = await launch(root, withPicture, { fresh: false })
page = app.pages[0]
await sleep(1500)
const count = (await clipIds(page)).length
await dragFile(page, D)
const warned = await waitFor(async () => { const r = await select(page); return /Open a VRM avatar first/.test(r?.status ?? '') ? r : null }, 5000)
check('a clip-only drop on a window with no VRM asks for an avatar first', !!warned, (await select(page))?.status)
check('and keeps nothing', (await clipIds(page)).length === count)
await app.stop()

// ======================= 7. the animation folder (its own profile, so its clips are not in the playlists above) =======================
app = await launch(join(here, 'e2e-dance-folder'), solo)
page = app.pages[0]
await settled(page)
await app.dialog([join(files, 'folder')])
await choose(page, 'folder')
s = await waitFor(async () => { const r = await select(page); return !r.busy && r.groups.some(g => g.label === 'Animation folder') ? r : null }, 8000)
const folderGroup = s?.groups.find(g => g.label === 'Animation folder')
check('the animation folder lists .vmd files', folderGroup?.options.length === 2, JSON.stringify(folderGroup?.options))
check('a folder clip with a song file is marked, and one without is not', folderGroup?.options.find(o => /^f1/.test(o.text))?.text === 'f1 (music)' && folderGroup?.options.find(o => /^f2/.test(o.text))?.text === 'f2')
const listing = await page.ev('window.mate.getAnimationLibrary()')
check('the list gives the page no file paths', !JSON.stringify(listing).includes('e2e-dance-files'), JSON.stringify(listing).slice(0, 200))
await choose(page, folderGroup.options.find(o => /^f2/.test(o.text)).value)
const folderPlay = await waitFor(async () => { const r = await select(page); return !r.busy && r.value.startsWith('library:') ? r : null }, 8000)
check('a folder clip plays', !!folderPlay, folderPlay?.value)
await choose(page, folderGroup.options.find(o => /^f1/.test(o.text)).value)
const unreadable = await waitFor(async () => { const r = await select(page); return /Could not play the music/.test(r.status) ? r : null }, 8000)
check('a song that cannot be decoded gives a message and plays no sound', !!unreadable && (await playing(page)).length === 0, (await select(page)).status)
await app.stop()

const failed = results.filter(r => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} passed`)
process.exit(failed.length ? 1 : 0)
