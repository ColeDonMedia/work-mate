// The window-tuning settings on a real launch (an isolated profile): opacity, and what is added to this file after it.
// args: <app folder or exe> <scratch folder> <model.vrm>
// Ports 9341 (page) and 9342 (Node inspector). Launches the app four times (the last two with another Electron process
// holding keys), so about three minutes.
//
// What it checks, against the real app (the native menu is stubbed, so nothing is shown):
//   Opacity (per character)
//     - the right-click menu lists "Opacity" with 100% / 90% / 75% / 50% / 25% and 100% ticked on a new profile;
//     - picking 50% fades the picture (the stage and its canvas) and not the controls (the status line is the steady
//       one to read: the header and toolbar fade with the pointer on their own), so the setting can be undone;
//     - the pick is saved in settings.json as that character's prefs.opacity, the menu then ticks 50%, and a second
//       launch on the same profile draws the picture at 50% again;
//     - picking 100% puts it back.
//   Brightness (per character; read while the picture is still at 50% opacity, so the two are seen together)
//     - the right-click menu lists "Brightness" (Dim / Normal / Bright) right after Opacity, Normal ticked on a new
//       profile, and at Normal the stage carries no CSS filter at all;
//     - Bright and Dim put brightness(1.3) and brightness(0.7) on the stage only (not the canvas or the status line),
//       the opacity stays, and a capture of the window made by the main process shows the character's average colour
//       about 1.3 and 0.7 times Normal with the same number of solid pixels (so brightness never changes see-through);
//     - the pick is saved as prefs.brightness beside the opacity and the other prefs, the menu ticks it, and a launch on
//       the same profile draws it again; a value that is not a number is ignored and one out of range is held at 0.5 or
//       1.5; Normal takes the filter off again.
//   Screenshot (read as numbers from a PNG kept in memory): half opacity halves the saved alpha, brightness 0.5 halves the
//   saved colour and leaves it as solid as before;
//   Camera (per character; 3D avatars only; read as the silhouette in a capture of the window, at 50% opacity and Bright)
//     - the right-click menu lists "Camera" right after Size and before Opacity: Full body (ticked on a new profile), Head
//       and shoulders, Turn left, Turn right, Face front;
//     - Full body leaves no solid pixel on the edge of the picture at any turn; three Turn right steps (a quarter turn)
//       make the figure narrower, Turn left undoes a step, Face front restores the first picture;
//     - a Shift-drag on the character (real mouse events through the page's input, not the cursor) is the same picture as two
//       menu steps and leaves the window where it is, and the same drag without Shift still moves the window;
//     - Head and shoulders gives a far larger picture with the lower body cut off, is saved as prefs.camera beside the
//       other prefs and ticked in the menu; a view change keeps the turn; picks the page does not know (other names, odd
//       types) change nothing;
//     - after a restart the view is back and the turn is not.
//   Edge snap (global, off until turned on; main process only)
//     - "Snap to screen edges" is a checkbox in the right-click menu, off on a new profile, and with it off a drag to
//       10px from the left edge stays 10px from it;
//     - ticking it is saved as edgeSnap in settings.json and shows in the tray menu and the right-click menu;
//     - the drags go through the page's own drag messages (start, move, end), so the main process runs the code a real
//       drag runs: a drag far from every edge lands where it was taken, one 10px from the left, right, top or bottom
//       edge of the work area lands on it (the bottom one above the taskbar), a corner snaps both ways, exactly the
//       snap distance away snaps and one pixel more does not, and the size never changes;
//     - after a restart it is still on; unticking and ticking it from the right-click menu and from the tray menu
//       each saves, shows in the other menu and changes how the next drag behaves.
//   Hotkeys (global; main process). Needs Ctrl+Shift+F6 to F12 to be free on this computer (the app registers them).
//     - "Hotkeys" lists Click-through (seven keys) and Hide or show all (seven keys and Off) in the right-click menu and
//       in the tray menu, ticks the defaults on a new profile (F10 and F9), and greys out the key the other action uses;
//     - the app really holds the defaults (globalShortcut.isRegistered); picking a new key for Click-through registers
//       it, lets the old one go, saves it, and the menus follow. A real key press (keybd_event) is only ever sent for a
//       key the app has just been seen to hold, so it is consumed by the app and cannot reach another program: it
//       toggles click-through, and later hides and shows the window. A key given up is checked with isRegistered only;
//       it is never pressed. Hide or show all can be turned off (saved as null); Click-through has no Off; the other
//       action's key is refused;
//     - after a restart the saved keys are the ones held;
//     - a second Electron process (an "other program", built in the scratch folder) holds a key at start-up: the saved
//       key falls back to the default for this run, one notice says so, and settings.json is left alone; picking a key
//       that program holds changes nothing, saves nothing and says so; picking it again once that program has let go
//       works; with both the saved key and the default held there is no shortcut and the notice says that.
// Not covered: how the faded picture looks, a physical click, the saved file on disk (the save handler is swapped for one that keeps the PNG in memory, because the real one writes to
// Pictures); a real
// mouse drag (the cursor is never moved), more than one display, a display scale above 100%; a key press on another
// OS or keyboard layout (the virtual-key codes are Windows only).
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, rmSync, realpathSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const { SNAP_DISTANCE } = createRequire(import.meta.url)('../../src/snap.cjs')
const [target, here, modelArg] = process.argv.slice(2)
if (!target || !here || !modelArg) { console.error('usage: node test/e2e/window-tuning.mjs <app folder or exe> <scratch folder> <model.vrm>'); process.exit(2) }
const model = realpathSync(modelArg)
const port = 9341, inspectPort = 9342
const sleep = ms => new Promise(r => setTimeout(r, ms))
const launcher = target.toLowerCase().endsWith('.exe') ? [target, []] : [join(target, 'node_modules', 'electron', 'dist', 'electron.exe'), [target]]

const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  [' + detail + ']' : '')) }
const get = async (p, path) => { try { return await (await fetch(`http://127.0.0.1:${p}${path}`)).json() } catch { return null } }
const waitFor = async (test, ms = 15000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms;) { const v = await test(); if (v) return v; await sleep(80) }
  return null
}

function connect(url) {
  const ws = new WebSocket(url)
  const ready = new Promise(r => ws.addEventListener('open', r))
  let id = 0; const wait = new Map()
  ws.addEventListener('message', e => {
    const m = JSON.parse(e.data)
    if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id) }
  })
  return ready.then(() => ({ send: (method, params = {}) => new Promise(r => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })) }) }))
}

const root = join(here, 'e2e-window-tuning')
rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true })
writeFileSync(join(root, 'settings.json'), JSON.stringify({ characters: [{ path: model, bounds: { x: 200, y: 150, width: 330, height: 420 }, zoom: 1, prefs: { motion: false } }] }))
const savedPrefs = () => { try { return JSON.parse(readFileSync(join(root, 'settings.json'), 'utf8')).characters?.[0]?.prefs ?? null } catch { return null } }
const savedTop = key => { try { return JSON.parse(readFileSync(join(root, 'settings.json'), 'utf8'))[key] } catch { return undefined } }
const near = SNAP_DISTANCE - 6 // a drag this far from an edge is well inside the snap distance
// Two silhouettes (see figure() in launch) are the same picture when the solid pixels agree within 3% and the box round them within 3px.
const sameFigure = (a, b) => !!a && !!b && Math.abs(a.pixels - b.pixels) <= Math.max(a.pixels, b.pixels) * 0.03 && ['left', 'top', 'right', 'bottom'].every(k => Math.abs(a[k] - b[k]) <= 3)
const brief = f => f && `${f.pixels}px ${f.width}x${f.height} at ${f.left},${f.top}` + (Object.entries(f.touches).filter(([, on]) => on).map(([side]) => ' touches ' + side).join(''))

// One launch of the app on the profile. The native menu is replaced, so a right-click records the menu and shows nothing.
async function launch() {
  const child = spawn(launcher[0], [...launcher[1], '--user-data-dir=' + root, '--remote-debugging-port=' + port, '--inspect=' + inspectPort], { stdio: 'ignore' })
  const stop = () => { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']); return sleep(4000) }
  let main = null
  for (const t0 = Date.now(); !main && Date.now() - t0 < 30000;) {
    await sleep(150)
    const targets = await get(inspectPort, '/json')
    if (targets?.[0]) main = await connect(targets[0].webSocketDebuggerUrl)
  }
  if (!main) { await stop(); throw new Error('no inspector') }
  const mainEval = async expression => {
    const r = await main.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r.result?.exceptionDetails) throw new Error('main: ' + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text))
    return r.result?.result?.value
  }
  // The inspector answers a moment before the app's own script has started (process.mainModule is still empty then), and on a
  // busy machine that gap is long enough to be hit. Wait for it instead of failing the whole run.
  for (const t0 = Date.now(); Date.now() - t0 < 30000 && !(await mainEval('!!process.mainModule')); ) await sleep(200)
  // The tray menu is rebuilt (and so recorded) every time a setting changes, so toggling one gives the latest copy.
  await mainEval(`(() => {
    const { Menu } = process.mainModule.require('electron')
    globalThis.__probe = { menu: null, tray: null }
    Menu.prototype.popup = function () { __probe.menu = this }
    const build = Menu.buildFromTemplate
    Menu.buildFromTemplate = function (template) {
      const menu = build.call(this, template)
      if (String(template?.[0]?.label).startsWith('Work Mate ')) __probe.tray = menu
      return menu
    }
    return 'ok'
  })()`)
  let page = null
  for (const t0 = Date.now(); !page && Date.now() - t0 < 30000;) {
    await sleep(150)
    const entry = ((await get(port, '/json')) ?? []).find(x => x.type === 'page' && x.url.startsWith('mate://app/'))
    if (entry) {
      const cdp = await connect(entry.webSocketDebuggerUrl)
      await cdp.send('Runtime.enable')
      page = { cdp, ev: async x => { const r = await cdp.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true }); return r.result?.exceptionDetails ? 'EXC ' + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text) : r.result?.result?.value } }
    }
  }
  if (!page) { await stop(); throw new Error('no window') }
  const loaded = await waitFor(() => page.ev(`!!document.querySelector('#stage canvas') && !document.getElementById('animation').disabled`))
  const rightClick = () => page.ev(`(() => { document.getElementById('stage').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 160, clientY: 200 })); return true })()`)
  // The labels of the menu (or of one submenu of it), read back from the native menu the page asked for.
  const openMenu = async () => {
    await mainEval(`(__probe.menu = null, true)`)
    await rightClick()
    await waitFor(() => mainEval(`!!__probe.menu`), 5000)
  }
  const submenu = title => mainEval(`(() => { const item = __probe.menu?.items.find(i => i.label === ${JSON.stringify(title)}); return item?.submenu ? item.submenu.items.map(i => ({ label: i.label, type: i.type, checked: i.checked, enabled: i.enabled })) : null })()`)
  const pick = async (title, entry) => {
    await openMenu()
    return mainEval(`(() => { const sub = __probe.menu?.items.find(i => i.label === ${JSON.stringify(title)})?.submenu; const item = sub?.items.find(i => i.label === ${JSON.stringify(entry)}); if (!item) return false; item.click(); return true })()`)
  }
  // The fraction of the colour a part of the page lets through: its own opacity times every ancestor's.
  const effective = selector => page.ev(`(() => { let e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null; let o = 1; while (e) { o *= Number(getComputedStyle(e).opacity); e = e.parentElement } return Math.round(o * 1000) / 1000 })()`)
  // A top-level entry of the right-click menu (or of the last tray menu), as { label, type, checked, enabled }.
  const entry = (title, from = 'menu') => mainEval(`(() => { const item = __probe.${from}?.items.find(i => i.label === ${JSON.stringify(title)}); return item ? { label: item.label, type: item.type, checked: item.checked, enabled: item.enabled } : null })()`)
  const clickEntry = (title, from = 'menu') => mainEval(`(() => { const item = __probe.${from}?.items.find(i => i.label === ${JSON.stringify(title)}); if (!item) return false; item.click(); return true })()`)
  // The character's real window bounds and the work area of the display it is on, read in the main process.
  const bounds = () => mainEval(`(() => { const { BrowserWindow } = process.mainModule.require('electron'); const win = BrowserWindow.getAllWindows().find(w => /index\\.html/.test(w.webContents.getURL())); return win ? win.getBounds() : null })()`)
  const displays = () => mainEval(`(() => { const { screen, BrowserWindow } = process.mainModule.require('electron'); const win = BrowserWindow.getAllWindows().find(w => /index\\.html/.test(w.webContents.getURL())); return { count: screen.getAllDisplays().length, area: screen.getDisplayMatching(win.getBounds()).workArea } })()`)
  // A drag with no real mouse: the page's own drag messages (start, one move, end), so the main process runs the same
  // code a real drag does. `to` is the top-left the pointer's movement asks for; the result is where the window landed.
  const drag = async to => {
    const start = await bounds()
    await page.ev(`(window.mate.dragStart(), window.mate.dragMove(${to.x - start.x}, ${to.y - start.y}), window.mate.dragEnd(), true)`)
    await waitFor(async () => { const now = await bounds(); return (now.x !== start.x || now.y !== start.y) && now }, 3000)
    await sleep(150)
    return bounds()
  }
  // Hotkeys. Whether this app holds an accelerator (the system's answer to this process only: another program's hold is not seen).
  const isRegistered = acc => mainEval(`process.mainModule.require('electron').globalShortcut.isRegistered(${JSON.stringify(acc)})`)
  // A real key press (Ctrl+Shift+F<n>), sent only for a key this app has just been seen to hold, so the app consumes it and it
  // never reaches the window in front. Anything else throws instead of pressing.
  const press = async acc => {
    const n = /^CommandOrControl\+Shift\+F(\d{1,2})$/.exec(acc)?.[1]
    if (!n) throw new Error('not a key the probe presses: ' + acc)
    if ((await isRegistered(acc)) !== true) throw new Error('refusing to press ' + acc + ': this app does not hold it')
    const vk = '0x' + (0x70 + Number(n) - 1).toString(16)
    spawnSync('powershell', ['-NoProfile', '-Command', `Add-Type -Namespace W -Name K -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte b, byte s, uint f, UIntPtr e);'
      foreach ($k in 0x11,0x10,${vk}) { [W.K]::keybd_event($k,0,0,[UIntPtr]::Zero) }
      foreach ($k in ${vk},0x10,0x11) { [W.K]::keybd_event($k,0,2,[UIntPtr]::Zero) }`])
  }
  // The keys of one group of the "Hotkeys" submenu ("Click-through" or "Hide or show all"), from the right-click menu or the last tray menu.
  const hotkeyList = (group, from = 'menu') => mainEval(`(() => { const top = __probe.${from}?.items.find(i => i.label === 'Hotkeys'); const list = top?.submenu?.items.find(i => i.label === ${JSON.stringify(group)}); return list?.submenu ? list.submenu.items.map(i => ({ label: i.label, type: i.type, checked: i.checked, enabled: i.enabled })) : null })()`)
  // Clicks one key of a group, as the menu does. From the right-click menu it opens a fresh menu first (so the list is current).
  const pickHotkey = async (group, label, from = 'menu') => {
    if (from === 'menu') await openMenu()
    return mainEval(`(() => { const top = __probe.${from}?.items.find(i => i.label === 'Hotkeys'); const item = top?.submenu?.items.find(i => i.label === ${JSON.stringify(group)})?.submenu?.items.find(i => i.label === ${JSON.stringify(label)}); if (!item) return false; item.click(); return true })()`)
  }
  const ticked = list => list?.filter(i => i.checked).map(i => i.label).join(',')
  // Whether the character's window is shown (not hidden by the hide-or-show key or the menu).
  const visible = () => mainEval(`(() => { const { BrowserWindow } = process.mainModule.require('electron'); const win = BrowserWindow.getAllWindows().find(w => /index\\.html/.test(w.webContents.getURL())); return win ? win.isVisible() : null })()`)
  // The speech bubble: its words, or null while it is hidden.
  // What the page really draws in the middle of the stage: the average colour (0-255 per channel) of the pixels that are not
  // see-through, read from a capture of the window made by the main process, so a CSS filter on the stage is in it.
  // (The window's own capture is read, never the screen.) The ratio between two readings is what is compared.
  // A capture taken right after a style change can return the frame before it, so two frames are painted first.
  const shade = async () => {
    await page.ev(`new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 120))))`)
    const rect = await page.ev(`(() => { const r = document.getElementById('stage').getBoundingClientRect(); return { x: Math.round(r.x + r.width * .25), y: Math.round(r.y + r.height * .25), width: Math.round(r.width * .5), height: Math.round(r.height * .5) } })()`)
    return mainEval(`(async () => { const { BrowserWindow } = process.mainModule.require('electron'); const win = BrowserWindow.getAllWindows().find(w => /index\\.html/.test(w.webContents.getURL())); const bitmap = (await win.webContents.capturePage(${JSON.stringify(rect)})).toBitmap(); let n = 0, sum = 0; for (let i = 0; i < bitmap.length; i += 4) if (bitmap[i + 3] > 16) { n++; sum += bitmap[i] + bitmap[i + 1] + bitmap[i + 2] } return { pixels: n, mean: n ? sum / (n * 3) : 0 } })()`)
  }
  // The CSS filter the stage and its canvas carry, and whether the stage is marked as toned (the page's own switch).
  const toning = () => page.ev(`(() => { const s = document.getElementById('stage'); return { stage: getComputedStyle(s).filter, canvas: getComputedStyle(s.querySelector('canvas')).filter, status: getComputedStyle(document.getElementById('status')).filter, toned: s.classList.contains('toned') } })()`)
  // The character's silhouette in the whole stage: how many pixels are solid (alpha above 16), the box round them, and which
  // sides of the picture they touch (a character cut off by the frame touches it). Read from a capture of the window made by
  // the main process, never the screen; two frames are painted first, as in shade().
  const figure = async () => {
    await page.ev(`new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 120))))`)
    const rect = await page.ev(`(() => { const r = document.getElementById('stage').getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) } })()`)
    return mainEval(`(async () => {
      const { BrowserWindow } = process.mainModule.require('electron')
      const win = BrowserWindow.getAllWindows().find(w => /index\\.html/.test(w.webContents.getURL()))
      const image = await win.webContents.capturePage(${JSON.stringify(rect)})
      const { width, height } = image.getSize(), bitmap = image.toBitmap()
      let pixels = 0, left = width, right = -1, top = height, bottom = -1
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        if (bitmap[(y * width + x) * 4 + 3] <= 16) continue
        pixels++
        if (x < left) left = x
        if (x > right) right = x
        if (y < top) top = y
        if (y > bottom) bottom = y
      }
      return { pixels, left, top, right, bottom, width: right - left + 1, height: bottom - top + 1, frame: { width, height },
        touches: { left: left === 0, right: right === width - 1, top: top === 0, bottom: bottom === height - 1 } }
    })()`)
  }
  // A "context-pick" message from the main process, the same channel the menu uses, with any value (the page checks it).
  const sendPick = (kind, value) => mainEval(`(() => { const { BrowserWindow } = process.mainModule.require('electron'); const win = BrowserWindow.getAllWindows().find(w => /index\\.html/.test(w.webContents.getURL())); win.webContents.send('context-pick', ${JSON.stringify(kind)}, ${JSON.stringify(value)}); return true })()`)
  const bubble = () => page.ev(`(() => { const b = document.getElementById('bubble'); return b && !b.hidden ? document.getElementById('bubble-text').textContent : null })()`)
  const clickThrough = () => page.ev(`window.mate.getClickThrough()`)
  return { loaded, mainEval, page, openMenu, submenu, pick, effective, entry, clickEntry, bounds, displays, drag, isRegistered, press, hotkeyList, pickHotkey, ticked, visible, bubble, clickThrough, shade, toning, figure, sendPick, stop }
}

// An "other program" that holds global shortcuts: a bare Electron process of its own (in the scratch folder, with its own
// profile) that registers the accelerators it is given and writes what the system said to a file. It closes by itself
// after three minutes if the probe dies. Resolves to { results, stop } or null when it did not come up.
const electronExe = fileURLToPath(new URL('../../node_modules/electron/dist/electron.exe', import.meta.url))
const holderDir = join(here, 'e2e-window-tuning-holder')
async function startHolder(keys) {
  rmSync(holderDir, { recursive: true, force: true }); mkdirSync(holderDir, { recursive: true })
  const script = join(holderDir, 'holder.cjs')
  const ready = join(holderDir, 'ready.json')
  writeFileSync(script, `const { app, globalShortcut } = require('electron')
const { writeFileSync } = require('node:fs')
app.on('window-all-closed', () => {})
app.whenReady().then(() => {
  const results = {}
  for (const key of JSON.parse(process.env.HOLD_KEYS)) results[key] = globalShortcut.register(key, () => {})
  writeFileSync(process.env.HOLD_FILE, JSON.stringify(results))
  setTimeout(() => app.quit(), 180000)
})
`)
  if (!existsSync(electronExe)) return null
  const child = spawn(electronExe, [script, '--user-data-dir=' + join(holderDir, 'profile')], { stdio: 'ignore', env: { ...process.env, HOLD_KEYS: JSON.stringify(keys), HOLD_FILE: ready } })
  const results = await waitFor(() => { try { return JSON.parse(readFileSync(ready, 'utf8')) } catch { return null } }, 20000)
  const stop = () => { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']); return sleep(1500) }
  if (!results) { await stop(); return null }
  return { results, stop }
}
const F = n => 'CommandOrControl+Shift+F' + n
const L = n => 'Ctrl+Shift+F' + n

let app = null, holder = null
try {
  // ---- Launch 1: a fresh profile ----
  app = await launch()
  check('the character loads', app.loaded)

  // 1. Opacity
  await app.openMenu()
  const steps = await app.submenu('Opacity')
  check('the right-click menu lists Opacity with 100%, 90%, 75%, 50% and 25%', JSON.stringify(steps?.map(s => s.label)) === '["100%","90%","75%","50%","25%"]', JSON.stringify(steps?.map(s => s.label)))
  check('they are radio items and 100% is ticked on a new profile', steps?.every(s => s.type === 'radio') && JSON.stringify(steps?.map(s => s.checked)) === '[true,false,false,false,false]', JSON.stringify(steps?.map(s => s.checked)))
  const solid = await app.effective('#stage canvas')
  // The header, toolbar and pickers fade in and out with the pointer (a .2s transition), so they would be caught
  // mid-fade; the status line sits outside those groups and keeps one opacity, which makes it a steady control.
  const controlBefore = await app.effective('#status')
  check('the picture starts fully solid', solid === 1, String(solid))

  check('picking 50% finds the entry', await app.pick('Opacity', '50%'))
  const faded = await waitFor(async () => (await app.effective('#stage canvas')) === 0.5)
  check('the picture is drawn at half opacity', faded, String(await app.effective('#stage canvas')))
  check('the status line keeps its own opacity (only the picture is faded, not the controls)', controlBefore === 1 && (await app.effective('#status')) === 1, controlBefore + ' -> ' + await app.effective('#status'))
  check('the canvas itself carries no opacity, only the stage does (so the picture is not faded twice)',
    (await app.page.ev(`getComputedStyle(document.querySelector('#stage canvas')).opacity`)) === '1' && (await app.page.ev(`getComputedStyle(document.getElementById('stage')).opacity`)) === '0.5')
  const saved = await waitFor(() => savedPrefs()?.opacity === 0.5 && savedPrefs(), 8000)
  check('settings.json keeps it as this character\'s prefs.opacity, and the other prefs stay', saved && saved.opacity === 0.5 && saved.motion === false, JSON.stringify(savedPrefs()))
  await app.openMenu()
  check('the menu now ticks 50%', JSON.stringify((await app.submenu('Opacity'))?.map(s => s.checked)) === '[false,false,false,true,false]')

  // 1b. Brightness (the picture is still at 50% here, so the two settings are read together)
  const tones = await app.submenu('Brightness')
  check('the right-click menu lists Brightness with Dim, Normal and Bright', JSON.stringify(tones?.map(s => s.label)) === '["Dim","Normal","Bright"]', JSON.stringify(tones?.map(s => s.label)))
  check('they are radio items and Normal is ticked on a new profile', tones?.every(s => s.type === 'radio') && JSON.stringify(tones?.map(s => s.checked)) === '[false,true,false]', JSON.stringify(tones?.map(s => s.checked)))
  const menuLabels = await app.mainEval(`__probe.menu.items.filter(i => i.label).map(i => i.label)`)
  check('Brightness sits right after Opacity', menuLabels.indexOf('Brightness') === menuLabels.indexOf('Opacity') + 1, JSON.stringify(menuLabels))
  const plain = await app.toning()
  check('at Normal the stage carries no filter at all, so the default costs nothing', plain.stage === 'none' && plain.toned === false, JSON.stringify(plain))
  const normalShade = await app.shade()
  check('the capture of the picture finds the character\'s pixels (the base for the brightness readings)', normalShade.pixels > 500 && normalShade.mean > 8, JSON.stringify(normalShade))

  check('picking Bright finds the entry', await app.pick('Brightness', 'Bright'))
  const bright = await waitFor(async () => (await app.toning()).stage === 'brightness(1.3)')
  check('Bright puts a 1.3 brightness filter on the stage', bright, JSON.stringify(await app.toning()))
  const brightTone = await app.toning()
  check('only the stage is filtered, not the canvas inside it or the status line (the controls stay as they are)', brightTone.canvas === 'none' && brightTone.status === 'none' && brightTone.toned === true, JSON.stringify(brightTone))
  check('it composes with the opacity: the picture is still drawn at half opacity', (await app.effective('#stage canvas')) === 0.5, String(await app.effective('#stage canvas')))
  const brightShade = await app.shade()
  check('the picture really is lighter (average colour about 1.3 times Normal)', brightShade.pixels > 500 && brightShade.mean > normalShade.mean * 1.15 && brightShade.mean < normalShade.mean * 1.45, `${normalShade.mean.toFixed(1)} -> ${brightShade.mean.toFixed(1)}`)
  check('and as many pixels are solid as before (brightness never changes see-through)', Math.abs(brightShade.pixels - normalShade.pixels) <= normalShade.pixels * 0.02, `${normalShade.pixels} -> ${brightShade.pixels}`)
  const savedBright = await waitFor(() => savedPrefs()?.brightness === 1.3 && savedPrefs(), 8000)
  check('settings.json keeps it as prefs.brightness, and the opacity and the other prefs stay', savedBright && savedBright.opacity === 0.5 && savedBright.motion === false, JSON.stringify(savedPrefs()))
  await app.openMenu()
  check('the menu now ticks Bright', JSON.stringify((await app.submenu('Brightness'))?.map(s => s.checked)) === '[false,false,true]')

  check('picking Dim finds the entry', await app.pick('Brightness', 'Dim'))
  check('Dim puts a 0.7 brightness filter on the stage', await waitFor(async () => (await app.toning()).stage === 'brightness(0.7)'), JSON.stringify(await app.toning()))
  const dimShade = await app.shade()
  check('and the picture really is darker (average colour about 0.7 times Normal)', dimShade.pixels > 500 && dimShade.mean < normalShade.mean * 0.85 && dimShade.mean > normalShade.mean * 0.55, `${normalShade.mean.toFixed(1)} -> ${dimShade.mean.toFixed(1)}`)
  check('settings.json now says 0.7', !!(await waitFor(() => savedPrefs()?.brightness === 0.7 && savedPrefs(), 8000)), JSON.stringify(savedPrefs()))

  // A value from the main process is checked by the page: not a number is ignored, a number out of range is held at the end.
  await app.sendPick('brightness', 'bright')
  await app.sendPick('brightness', null)
  await sleep(300)
  check('a pick that is not a number changes nothing', (await app.toning()).stage === 'brightness(0.7)', JSON.stringify(await app.toning()))
  await app.sendPick('brightness', 99)
  check('a number out of range is held at the brightest allowed (1.5)', await waitFor(async () => (await app.toning()).stage === 'brightness(1.5)'), JSON.stringify(await app.toning()))
  await app.sendPick('brightness', 0)
  check('and at the darkest allowed (0.5)', await waitFor(async () => (await app.toning()).stage === 'brightness(0.5)'), JSON.stringify(await app.toning()))
  check('the held value is what is saved', !!(await waitFor(() => savedPrefs()?.brightness === 0.5 && savedPrefs(), 8000)), JSON.stringify(savedPrefs()))

  check('picking Bright again (it stays set for the restart) finds the entry', await app.pick('Brightness', 'Bright'))
  check('and it is back at 1.3', await waitFor(async () => (await app.toning()).stage === 'brightness(1.3)'), JSON.stringify(await app.toning()))
  check('saved as 1.3', !!(await waitFor(() => savedPrefs()?.brightness === 1.3 && savedPrefs(), 8000)), JSON.stringify(savedPrefs()))

  // 1b-2. A saved screenshot carries the opacity and brightness. The real save handler (it writes to Pictures) is swapped for one
  // that keeps the PNG in memory; the picture is then read as numbers: how solid and how light its pixels are.
  await app.mainEval(`(() => { const { ipcMain } = process.mainModule.require('electron'); globalThis.__shot = null; ipcMain.removeHandler('save-screenshot'); ipcMain.handle('save-screenshot', (_event, url) => { globalThis.__shot = url; return 'kept in memory' }); return true })()`)
  const takeShot = async () => {
    await app.mainEval(`(() => { globalThis.__shot = null; const { BrowserWindow } = process.mainModule.require('electron'); BrowserWindow.getAllWindows().find(w => /index\.html/.test(w.webContents.getURL())).webContents.send('take-screenshot'); return true })()`)
    for (const t0 = Date.now(); Date.now() - t0 < 10000;) {
      const stats = await app.mainEval(`(() => { if (!globalThis.__shot) return null; const { nativeImage } = process.mainModule.require('electron'); const bitmap = nativeImage.createFromDataURL(globalThis.__shot).toBitmap(); let n = 0, alpha = 0, color = 0; for (let i = 0; i < bitmap.length; i += 4) if (bitmap[i + 3] > 16) { n++; alpha += bitmap[i + 3]; color += bitmap[i] + bitmap[i + 1] + bitmap[i + 2] } return n ? { pixels: n, alpha: alpha / n, color: color / (n * 3) } : { pixels: 0, alpha: 0, color: 0 } })()`)
      if (stats) return stats
      await sleep(100)
    }
    return null
  }
  await app.sendPick('opacity', 1)
  await app.sendPick('brightness', 1)
  await waitFor(async () => (await app.effective('#stage canvas')) === 1 && (await app.toning()).stage === 'none')
  const shotPlain = await takeShot()
  check('a screenshot at Normal brightness and full opacity is solid, with the character\'s pixels', shotPlain && shotPlain.pixels > 500 && shotPlain.alpha > 250, JSON.stringify(shotPlain))
  await app.sendPick('opacity', 0.5)
  await waitFor(async () => (await app.effective('#stage canvas')) === 0.5)
  const shotHalf = await takeShot()
  check('at 50% opacity the saved pixels are half solid', shotHalf && Math.abs(shotHalf.alpha / shotPlain.alpha - 0.5) < 0.03 && Math.abs(shotHalf.pixels - shotPlain.pixels) <= shotPlain.pixels * 0.03, JSON.stringify(shotHalf))
  await app.sendPick('opacity', 1)
  await app.sendPick('brightness', 0.5)
  await waitFor(async () => (await app.effective('#stage canvas')) === 1 && (await app.toning()).stage === 'brightness(0.5)')
  const shotDim = await takeShot()
  check('at brightness 0.5 the saved colours are half as light and just as solid', shotDim && Math.abs(shotDim.color / shotPlain.color - 0.5) < 0.04 && Math.abs(shotDim.alpha - shotPlain.alpha) < 3 && Math.abs(shotDim.pixels - shotPlain.pixels) <= shotPlain.pixels * 0.03, JSON.stringify({ shotPlain, shotDim }))
  // Back to what the next checks expect: 50% opacity and Bright.
  await app.sendPick('opacity', 0.5)
  await app.sendPick('brightness', 1.3)
  check('the settings are back at 50% and 1.3', !!(await waitFor(async () => (await app.effective('#stage canvas')) === 0.5 && (await app.toning()).stage === 'brightness(1.3)')))
  // The page shows "Screenshot saved" over the picture for 4 seconds. The silhouette readings below must not include that
  // message (it was the cause of the Camera checks failing at random), so wait until it is gone.
  check('the "Screenshot saved" message has gone from the picture', !!(await waitFor(async () => await app.page.ev(`document.getElementById('status').hidden`), 8000)))

  // 1c. Camera (3D only): how much of the character is shown, and which way it faces. Still at 50% opacity and Bright here;
  // every reading is the silhouette in the stage (a solid pixel is one with alpha above 16, which both settings leave alone).
  await app.openMenu()
  const camLabels = await app.mainEval(`__probe.menu.items.filter(i => i.label).map(i => i.label)`)
  check('the right-click menu lists Camera right after Size and right before Opacity', camLabels.indexOf('Camera') > 0 && camLabels.indexOf('Camera') === camLabels.indexOf('Size') + 1 && camLabels.indexOf('Camera') === camLabels.indexOf('Opacity') - 1, JSON.stringify(camLabels))
  const camEntries = ((await app.submenu('Camera')) ?? []).filter(i => i.label)
  check('Camera lists Full body, Head and shoulders, Turn left, Turn right and Face front', JSON.stringify(camEntries.map(i => i.label)) === '["Full body","Head and shoulders","Turn left","Turn right","Face front"]', JSON.stringify(camEntries.map(i => i.label)))
  check('the two views are radio items with Full body ticked on a new profile, and the turns are plain entries', camEntries.slice(0, 2).every(i => i.type === 'radio') && JSON.stringify(camEntries.slice(0, 2).map(i => i.checked)) === '[true,false]' && camEntries.slice(2).every(i => i.type === 'normal' && i.enabled), JSON.stringify(camEntries))
  const front = await app.figure()
  check('at Full body the whole character is in the picture: it has solid pixels and none touch the edge of the picture', front.pixels > 500 && !Object.values(front.touches).some(Boolean), brief(front))

  // Turning by menu: three steps to the right are a quarter turn. Nothing is cut off at any angle (the camera stays put and the
  // model turns about its own middle), and the side view is narrower than the front view.
  const turned = []
  for (const n of [1, 2, 3]) {
    check(`Turn right (${n}) finds the entry`, await app.pick('Camera', 'Turn right'))
    turned.push(await app.figure())
  }
  check('the silhouette changes with the first step', Math.abs(turned[0].pixels - front.pixels) > front.pixels * 0.01 || Math.abs(turned[0].width - front.width) > 2, brief(front) + ' -> ' + brief(turned[0]))
  check('after a quarter turn the figure is narrower than from the front', turned[2].pixels > 500 && turned[2].width < front.width * 0.85, front.width + ' -> ' + turned[2].width)
  check('no step of the turn leaves a solid pixel on the edge of the picture', turned.every(f => !Object.values(f.touches).some(Boolean)), turned.map(brief).join(' | '))
  check('Turn left finds the entry', await app.pick('Camera', 'Turn left'))
  check('Turn left undoes one step of Turn right (the picture is the one after two steps)', sameFigure(await app.figure(), turned[1]), brief(turned[1]))
  check('Face front finds the entry', await app.pick('Camera', 'Face front'))
  const frontAgain = await app.figure()
  check('Face front puts the character back the way it was', sameFigure(frontAgain, front), brief(front) + ' -> ' + brief(frontAgain))

  // Turning with Shift held on the character (real mouse events through the page's own input, never the real cursor).
  // 105px at 0.01 radian a pixel is the 60 degrees of two menu steps. The window must not move; with no Shift it still must.
  const stageBox = await app.page.ev(`(() => { const r = document.getElementById('stage').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } })()`)
  const mouse = (type, x, y, extra = {}) => app.page.cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra })
  const homeBox = await app.bounds()
  await app.page.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: stageBox.x, y: stageBox.y, button: 'none', buttons: 0, modifiers: 8 })
  await mouse('mousePressed', stageBox.x, stageBox.y, { modifiers: 8 })
  for (const step of [35, 70, 105]) await mouse('mouseMoved', stageBox.x + step, stageBox.y, { modifiers: 8 })
  await mouse('mouseReleased', stageBox.x + 105, stageBox.y, { modifiers: 8 })
  const dragged = await app.figure()
  const afterShift = await app.bounds()
  check('a Shift-drag across the character turns it (the same picture as two menu steps) and the window does not move', sameFigure(dragged, turned[1]) && afterShift.x === homeBox.x && afterShift.y === homeBox.y, brief(turned[1]) + ' vs ' + brief(dragged) + '; window ' + homeBox.x + ',' + homeBox.y + ' -> ' + afterShift.x + ',' + afterShift.y)
  check('Face front finds the entry again', await app.pick('Camera', 'Face front'))
  await mouse('mousePressed', stageBox.x, stageBox.y, {})
  await mouse('mouseMoved', stageBox.x + 30, stageBox.y, {})
  await mouse('mouseReleased', stageBox.x + 30, stageBox.y, {})
  await waitFor(async () => (await app.bounds()).x !== homeBox.x, 3000)
  const plainDragged = await app.bounds()
  check('the same drag without Shift still moves the window (30px right) and does not turn the character', plainDragged.x === homeBox.x + 30 && plainDragged.y === homeBox.y && sameFigure(await app.figure(), front), 'window ' + homeBox.x + ',' + homeBox.y + ' -> ' + plainDragged.x + ',' + plainDragged.y)
  await mouse('mousePressed', stageBox.x, stageBox.y, {})
  await mouse('mouseMoved', stageBox.x - 30, stageBox.y, {})
  await mouse('mouseReleased', stageBox.x - 30, stageBox.y, {})
  const homeAgain = await waitFor(async () => { const b = await app.bounds(); return b.x === homeBox.x && b }, 3000)
  check('and a drag back puts the window where it was', !!homeAgain && homeAgain.y === homeBox.y, JSON.stringify(await app.bounds()))

  // The keyboard way to move the window: the avatar area takes focus, an arrow key moves it 10px, Shift+arrow 50px.
  const stageA11y = await app.page.ev(`(() => { const s = document.getElementById('stage'); return { role: s.getAttribute('role'), tab: s.tabIndex, label: s.getAttribute('aria-label') } })()`)
  check('the avatar area is a labelled group that can take keyboard focus', stageA11y.role === 'group' && stageA11y.tab === 0 && /arrow keys/i.test(stageA11y.label), JSON.stringify(stageA11y))
  await app.page.ev(`document.getElementById('stage').focus()`)
  const arrow = (key, modifiers = 0) => app.page.cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: key, windowsVirtualKeyCode: { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }[key], modifiers }).then(() => app.page.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }[key], modifiers }))
  await arrow('ArrowRight')
  const afterRight = await waitFor(async () => { const b = await app.bounds(); return b.x === homeBox.x + 10 && b }, 3000)
  check('Arrow Right moves the window 10px right', !!afterRight && afterRight.y === homeBox.y, JSON.stringify(await app.bounds()))
  await arrow('ArrowDown', 8)
  const afterDown = await waitFor(async () => { const b = await app.bounds(); return b.y === homeBox.y + 50 && b }, 3000)
  check('Shift + Arrow Down moves it 50px down', !!afterDown && afterDown.x === homeBox.x + 10, JSON.stringify(await app.bounds()))
  await arrow('ArrowLeft'); await arrow('ArrowUp', 8)
  const backHome = await waitFor(async () => { const b = await app.bounds(); return b.x === homeBox.x && b.y === homeBox.y && b }, 3000)
  check('Arrow Left and Shift + Arrow Up bring it back', !!backHome, JSON.stringify(await app.bounds()))
  // Enter on the focused avatar area is a headpat: hearts appear, and the window does not move.
  const heartsBefore = await app.page.ev(`document.querySelectorAll('#hearts .heart').length`)
  await app.page.cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
  await app.page.cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  const hearts = await waitFor(async () => (await app.page.ev(`document.querySelectorAll('#hearts .heart').length`)) > heartsBefore, 3000)
  check('Enter on the avatar area gives a headpat (hearts appear)', !!hearts)
  check('and the window stays where it was', JSON.stringify(await app.bounds()) === JSON.stringify(backHome))
  await app.page.ev(`document.activeElement?.blur()`)
  // The hearts keep the whole window drawn while they drift (the shaper's notePat), which would fool every silhouette measure below.
  await waitFor(async () => (await app.page.ev(`document.querySelectorAll('#hearts .heart').length`)) === 0, 6000)
  await sleep(2500)

  // Head and shoulders: the camera comes in on the head, so the picture is much bigger and the lower body is cut off.
  check('picking Head and shoulders finds the entry', await app.pick('Camera', 'Head and shoulders'))
  const bust = await waitFor(async () => { const f = await app.figure(); return f.pixels > front.pixels * 1.3 && f }, 5000) ?? await app.figure()
  check('Head and shoulders shows a much larger picture of the character (more than 1.5 times the solid pixels)', bust.pixels > front.pixels * 1.5, brief(front) + ' -> ' + brief(bust))
  check('and the lower body is cut off by the bottom of the picture', bust.touches.bottom === true, brief(bust))
  await app.openMenu()
  check('the menu now ticks Head and shoulders', JSON.stringify((await app.submenu('Camera'))?.filter(i => i.label).slice(0, 2).map(i => i.checked)) === '[false,true]')
  const savedBust = await waitFor(() => savedPrefs()?.camera === 'bust' && savedPrefs(), 8000)
  check('settings.json keeps it as prefs.camera, and the opacity, brightness and other prefs stay', savedBust && savedBust.opacity === 0.5 && savedBust.brightness === 1.3 && savedBust.motion === false, JSON.stringify(savedPrefs()))

  // A turn in the closer view, and a view change keeps the turn (only Face front clears it).
  for (let n = 0; n < 3; n++) await app.pick('Camera', 'Turn right')
  const bustTurned = await app.figure()
  check('turning in Head and shoulders changes the picture', !sameFigure(bustTurned, bust), brief(bust) + ' -> ' + brief(bustTurned))
  check('picking Full body finds the entry', await app.pick('Camera', 'Full body'))
  const fullTurned = await waitFor(async () => { const f = await app.figure(); return f.pixels < bust.pixels * 0.8 && f }, 5000) ?? await app.figure()
  check('Full body keeps the turn: the picture is the quarter-turned one from before', sameFigure(fullTurned, turned[2]), brief(turned[2]) + ' vs ' + brief(fullTurned))
  check('and the choice is saved as full', !!(await waitFor(() => savedPrefs()?.camera === 'full' && savedPrefs(), 8000)), JSON.stringify(savedPrefs()))

  // A pick from the main process is checked by the page: a name it does not know, or anything that is not a name, changes nothing.
  check('picking Head and shoulders again (it stays set for the restart) finds the entry', await app.pick('Camera', 'Head and shoulders'))
  await waitFor(() => savedPrefs()?.camera === 'bust', 8000)
  const beforeBad = await app.figure()
  for (const value of ['sideways', 'FULL', '', null, 5, {}, ['bust'], '__proto__']) await app.sendPick('camera', value)
  for (const value of ['up', 'LEFT', '', null, 3, {}, ['left'], '__proto__']) await app.sendPick('turn', value)
  await sleep(400)
  check('picks the page does not know change neither the picture nor what is saved', sameFigure(await app.figure(), beforeBad) && savedPrefs()?.camera === 'bust', brief(beforeBad) + ' vs ' + brief(await app.figure()) + '; saved ' + savedPrefs()?.camera)
  // The avatar is left turned a quarter and in Head and shoulders: a restart must bring back the view and forget the turn.

  // 2. Edge snap (global, off until turned on)
  const view = await app.displays()
  const area = view.area
  const startBox = await app.bounds()
  const { width, height } = startBox
  check('this probe runs on one display, so a screen edge is never a seam to another display', view.count === 1, String(view.count))
  await app.openMenu()
  const offEntry = await app.entry('Snap to screen edges')
  check('the right-click menu lists "Snap to screen edges" as a checkbox, off on a new profile', offEntry?.type === 'checkbox' && offEntry.checked === false, JSON.stringify(offEntry))
  const offLanded = await app.drag({ x: area.x + near, y: startBox.y })
  check('with snap off, a drag to 10px from the left edge stays 10px from it', offLanded.x === area.x + near && offLanded.y === startBox.y, JSON.stringify(offLanded))

  check('ticking "Snap to screen edges" finds the entry', await app.clickEntry('Snap to screen edges'))
  check('settings.json keeps edgeSnap as true', await waitFor(() => savedTop('edgeSnap') === true, 8000), String(savedTop('edgeSnap')))
  const trayOn = await app.entry('Snap to screen edges', 'tray')
  check('the tray menu has the same switch, and shows it on', trayOn?.type === 'checkbox' && trayOn.checked === true, JSON.stringify(trayOn))
  await app.openMenu()
  check('the right-click menu now ticks it', (await app.entry('Snap to screen edges'))?.checked === true)

  const far = await app.drag({ x: area.x + 400, y: area.y + 300 })
  check('with snap on, a drag well away from every edge lands exactly where it was taken', far.x === area.x + 400 && far.y === area.y + 300, JSON.stringify(far))
  const left = await app.drag({ x: area.x + near, y: area.y + 300 })
  check('a drag to 10px from the left edge lands on it (and keeps its height)', left.x === area.x && left.y === area.y + 300, JSON.stringify(left))
  const justOut = await app.drag({ x: area.x + SNAP_DISTANCE + 1, y: area.y + 300 })
  check('one pixel past the snap distance stays where it was taken', justOut.x === area.x + SNAP_DISTANCE + 1, JSON.stringify(justOut))
  const justIn = await app.drag({ x: area.x + SNAP_DISTANCE, y: area.y + 300 })
  check('exactly the snap distance away snaps', justIn.x === area.x, JSON.stringify(justIn))
  const right = await app.drag({ x: area.x + area.width - width - near, y: area.y + 300 })
  check('a drag to 10px from the right edge lands on it', right.x === area.x + area.width - width && right.y === area.y + 300, JSON.stringify(right))
  const top = await app.drag({ x: area.x + 400, y: area.y + 9 })
  check('a drag to 9px from the top edge lands on it', top.y === area.y && top.x === area.x + 400, JSON.stringify(top))
  const bottom = await app.drag({ x: area.x + 400, y: area.y + area.height - height - 12 })
  check('a drag to 12px from the bottom edge (the work area, above the taskbar) lands on it', bottom.y === area.y + area.height - height && bottom.x === area.x + 400, JSON.stringify(bottom))
  const cornerTop = await app.drag({ x: area.x + 5, y: area.y + 7 })
  check('a drag into the top-left corner snaps both ways', cornerTop.x === area.x && cornerTop.y === area.y, JSON.stringify(cornerTop))
  const cornerBottom = await app.drag({ x: area.x + area.width - width - 4, y: area.y + area.height - height - 4 })
  check('a drag into the bottom-right corner snaps both ways', cornerBottom.x === area.x + area.width - width && cornerBottom.y === area.y + area.height - height, JSON.stringify(cornerBottom))
  check('no drag changed the size of the window', [far, left, justOut, justIn, right, top, bottom, cornerTop, cornerBottom].every(box => box.width === width && box.height === height))

  // 3. Hotkeys (global)
  const nums = [6, 7, 8, 9, 10, 11, 12]
  const held = async list => Object.fromEntries(await Promise.all(list.map(async n => [n, await app.isRegistered(F(n))])))
  const lists = async from => ({ click: await app.hotkeyList('Click-through', from), hide: await app.hotkeyList('Hide or show all', from) })
  const item = (list, n) => list?.find(entry => entry.label === (n === 'Off' ? 'Off' : L(n)))
  const startHeld = await held(nums)
  check('the app holds the default keys, Ctrl+Shift+F10 and Ctrl+Shift+F9, and no other of F6 to F12 (they must be free on this computer)',
    JSON.stringify(startHeld) === JSON.stringify({ 6: false, 7: false, 8: false, 9: true, 10: true, 11: false, 12: false }), JSON.stringify(startHeld))
  await app.openMenu()
  const groups = await app.mainEval(`__probe.menu.items.find(i => i.label === 'Hotkeys')?.submenu?.items.map(i => i.label) ?? null`)
  check('the right-click menu has "Hotkeys", with Click-through and Hide or show all inside', JSON.stringify(groups) === '["Click-through","Hide or show all"]', JSON.stringify(groups))
  let { click: clickList, hide: hideList } = await lists('menu')
  check('Click-through offers Ctrl+Shift+F6 to F12 as radio items and has no Off',
    JSON.stringify(clickList?.map(entry => entry.label)) === JSON.stringify(nums.map(L)) && clickList.every(entry => entry.type === 'radio'), JSON.stringify(clickList?.map(entry => entry.label)))
  check('Hide or show all offers the same seven keys and Off',
    JSON.stringify(hideList?.map(entry => entry.label)) === JSON.stringify([...nums.map(L), 'Off']) && hideList.every(entry => entry.type === 'radio'), JSON.stringify(hideList?.map(entry => entry.label)))
  check('a new profile ticks F10 for click-through and F9 for hide or show all', app.ticked(clickList) === L(10) && app.ticked(hideList) === L(9), app.ticked(clickList) + ' / ' + app.ticked(hideList))
  check('the key one action uses is greyed out in the other action\'s list and nothing else is',
    clickList.filter(entry => !entry.enabled).map(entry => entry.label).join() === L(9) && hideList.filter(entry => !entry.enabled).map(entry => entry.label).join() === L(10),
    clickList.filter(entry => !entry.enabled).map(entry => entry.label) + ' / ' + hideList.filter(entry => !entry.enabled).map(entry => entry.label))

  check('picking F12 for Click-through finds the entry', await app.pickHotkey('Click-through', L(12)))
  const afterPick = await waitFor(async () => (await app.isRegistered(F(12))) === true && await held([10, 9]), 4000)
  check('the app now holds F12 and has let go of F10 (and still holds F9)', afterPick && afterPick[10] === false && afterPick[9] === true, JSON.stringify(await held([9, 10, 12])))
  const savedKeys = await waitFor(() => savedTop('hotkeys')?.clickThrough === F(12) && savedTop('hotkeys'), 8000)
  check('settings.json keeps hotkeys as click-through F12 and hide F9', savedKeys && savedKeys.clickThrough === F(12) && savedKeys.hideAll === F(9), JSON.stringify(savedTop('hotkeys')))
  const trayLists = await lists('tray')
  check('the tray menu has the same Hotkeys lists and ticks F12 and F9', app.ticked(trayLists.click) === L(12) && app.ticked(trayLists.hide) === L(9) && trayLists.hide?.length === 8, app.ticked(trayLists.click) + ' / ' + app.ticked(trayLists.hide))
  await app.openMenu()
  ;({ click: clickList, hide: hideList } = await lists('menu'))
  check('the right-click menu follows: F12 ticked, and F12 is now greyed out for hide while F10 is free again',
    app.ticked(clickList) === L(12) && item(hideList, 12)?.enabled === false && item(hideList, 10)?.enabled === true && item(clickList, 9)?.enabled === false)

  // A real key press, only for a key the app has just been seen to hold (see press()).
  check('click-through is off before the key press', (await app.clickThrough()) === false)
  await app.press(F(12))
  check('a real Ctrl+Shift+F12 turns click-through on', await waitFor(async () => (await app.clickThrough()) === true, 4000))
  await app.press(F(12))
  check('and a second one turns it off again', await waitFor(async () => (await app.clickThrough()) === false, 4000))
  check('settings.json ends with clickThrough false', await waitFor(() => savedTop('clickThrough') === false, 8000), String(savedTop('clickThrough')))

  check('picking Off for Hide or show all finds the entry', await app.pickHotkey('Hide or show all', 'Off'))
  check('the app lets go of F9', await waitFor(async () => (await app.isRegistered(F(9))) === false, 4000), String(await app.isRegistered(F(9))))
  const savedOff = await waitFor(() => savedTop('hotkeys')?.hideAll === null && savedTop('hotkeys'), 8000)
  check('settings.json keeps hide or show all as null, and click-through stays F12', savedOff && savedOff.hideAll === null && savedOff.clickThrough === F(12), JSON.stringify(savedTop('hotkeys')))
  await app.openMenu()
  ;({ click: clickList, hide: hideList } = await lists('menu'))
  check('Off is ticked on its own in the hide list, and F9 is no longer greyed out for click-through', app.ticked(hideList) === 'Off' && item(clickList, 9)?.enabled === true, app.ticked(hideList))
  check('the tray menu follows and ticks Off', app.ticked((await lists('tray')).hide) === 'Off')

  check('picking F7 for Hide or show all finds the entry', await app.pickHotkey('Hide or show all', L(7)))
  check('the app now holds F7', await waitFor(async () => (await app.isRegistered(F(7))) === true, 4000))
  check('settings.json keeps hide or show all as F7', await waitFor(() => savedTop('hotkeys')?.hideAll === F(7), 8000), JSON.stringify(savedTop('hotkeys')))
  check('the window is shown before the key press', (await app.visible()) === true)
  await app.press(F(7))
  check('a real Ctrl+Shift+F7 hides the window', await waitFor(async () => (await app.visible()) === false, 4000))
  await app.press(F(7))
  check('and a second one shows it again', await waitFor(async () => (await app.visible()) === true, 4000))

  check('picking F7 for Click-through (the key hide or show all uses) finds the entry, greyed out', await app.pickHotkey('Click-through', L(7)))
  await sleep(600)
  const afterRefused = await held([7, 12])
  check('it is refused: the app still holds F12 and F7, and settings.json is unchanged', afterRefused[12] === true && afterRefused[7] === true && savedTop('hotkeys')?.clickThrough === F(12) && savedTop('hotkeys')?.hideAll === F(7), JSON.stringify(savedTop('hotkeys')))
  await app.openMenu()
  check('and the menu still ticks F12 for click-through', app.ticked((await lists('menu')).click) === L(12))

  await app.stop()

  // ---- Launch 2: the same profile ----
  app = await launch()
  check('the character loads again', app.loaded)
  const restored = await waitFor(async () => (await app.effective('#stage canvas')) === 0.5)
  check('after a restart the picture is still at half opacity', restored, String(await app.effective('#stage canvas')))
  await app.openMenu()
  check('and the menu still ticks 50%', JSON.stringify((await app.submenu('Opacity'))?.map(s => s.checked)) === '[false,false,false,true,false]')

  // Camera after a restart: the view comes back, the turn does not (launch 1 ended turned a quarter in Head and shoulders).
  const bustRestored = await waitFor(async () => { const f = await app.figure(); return sameFigure(f, bust) && f }, 6000)
  check('after a restart the picture is Head and shoulders again, facing front (the turn is not kept)', !!bustRestored, brief(bust) + ' vs ' + brief(await app.figure()))
  await app.openMenu()
  check('and the menu ticks Head and shoulders', JSON.stringify((await app.submenu('Camera'))?.filter(i => i.label).slice(0, 2).map(i => i.checked)) === '[false,true]')
  check('picking Full body finds the entry', await app.pick('Camera', 'Full body'))
  const fullRestored = await waitFor(async () => { const f = await app.figure(); return sameFigure(f, front) && f }, 6000)
  check('Full body after a restart is the same picture as before (the character is back to facing front)', !!fullRestored, brief(front) + ' vs ' + brief(await app.figure()))
  check('and settings.json says full', !!(await waitFor(() => savedPrefs()?.camera === 'full' && savedPrefs(), 8000)), JSON.stringify(savedPrefs()))

  check('picking 100% finds the entry', await app.pick('Opacity', '100%'))
  const solidAgain = await waitFor(async () => (await app.effective('#stage canvas')) === 1)
  check('100% puts the picture back to solid', solidAgain, String(await app.effective('#stage canvas')))
  const back = await waitFor(() => savedPrefs()?.opacity === 1 && savedPrefs(), 8000)
  check('and settings.json says 1', !!back, JSON.stringify(savedPrefs()))

  // Brightness after a restart, then back to Normal
  const toneRestored = await waitFor(async () => (await app.toning()).stage === 'brightness(1.3)')
  check('after a restart the picture is still at brightness 1.3', toneRestored && (await app.toning()).toned === true, JSON.stringify(await app.toning()))
  const brightRestored = await app.shade() // opacity is 100% again here, so this and the Normal reading below compare like with like
  await app.openMenu()
  check('and the menu still ticks Bright', JSON.stringify((await app.submenu('Brightness'))?.map(s => s.checked)) === '[false,false,true]')
  check('picking Normal finds the entry', await app.pick('Brightness', 'Normal'))
  const toneGone = await waitFor(async () => { const t = await app.toning(); return t.stage === 'none' && t.toned === false })
  check('Normal takes the filter off the stage again', toneGone, JSON.stringify(await app.toning()))
  const normalAgain = await app.shade()
  check('and the picture is darker than it was at 1.3 (about 1 / 1.3 of that)', normalAgain.pixels > 500 && brightRestored.mean > normalAgain.mean * 1.15 && brightRestored.mean < normalAgain.mean * 1.45, `${brightRestored.mean.toFixed(1)} -> ${normalAgain.mean.toFixed(1)}`)
  check('settings.json says 1', !!(await waitFor(() => savedPrefs()?.brightness === 1 && savedPrefs(), 8000)), JSON.stringify(savedPrefs()))

  // Edge snap after a restart, then switched off and on from both menus
  await app.openMenu()
  check('after a restart "Snap to screen edges" is still ticked', (await app.entry('Snap to screen edges'))?.checked === true)
  const view2 = await app.displays()
  // Drags to a spot well inside the screen, then to 10px from the left edge; reports where the window ended.
  const nearLeft = async () => {
    await app.drag({ x: view2.area.x + 400, y: view2.area.y + 300 })
    return app.drag({ x: view2.area.x + near, y: view2.area.y + 300 })
  }
  check('and a drag near the left edge still snaps onto it', (await nearLeft()).x === view2.area.x)

  await app.openMenu()
  check('unticking it in the right-click menu finds the entry', await app.clickEntry('Snap to screen edges'))
  check('settings.json then says edgeSnap is false', await waitFor(() => savedTop('edgeSnap') === false, 8000), String(savedTop('edgeSnap')))
  check('the tray menu follows and shows it off', (await app.entry('Snap to screen edges', 'tray'))?.checked === false)
  check('and a drag near the left edge now stays where it was taken', (await nearLeft()).x === view2.area.x + near)

  check('ticking it from the tray menu finds the entry', await app.clickEntry('Snap to screen edges', 'tray'))
  check('settings.json says edgeSnap is true again', await waitFor(() => savedTop('edgeSnap') === true, 8000), String(savedTop('edgeSnap')))
  await app.openMenu()
  check('the right-click menu follows and ticks it', (await app.entry('Snap to screen edges'))?.checked === true)
  check('and a drag near the left edge snaps again', (await nearLeft()).x === view2.area.x)

  check('unticking it from the tray menu finds the entry', await app.clickEntry('Snap to screen edges', 'tray'))
  check('settings.json ends with edgeSnap false', await waitFor(() => savedTop('edgeSnap') === false, 8000), String(savedTop('edgeSnap')))

  // Hotkeys after a restart: the keys saved at the end of launch 1 (F12 and F7) are the ones held, the defaults are not
  const restartHeld = await held(nums)
  check('after a restart the app holds the saved keys, F12 and F7, and not the defaults', JSON.stringify(restartHeld) === JSON.stringify({ 6: false, 7: true, 8: false, 9: false, 10: false, 11: false, 12: true }), JSON.stringify(restartHeld))
  await app.openMenu()
  const restartLists = await lists('menu')
  check('and the right-click menu ticks F12 for click-through and F7 for hide or show all', app.ticked(restartLists.click) === L(12) && app.ticked(restartLists.hide) === L(7), app.ticked(restartLists.click) + ' / ' + app.ticked(restartLists.hide))
  check('and nothing says a key is taken (nothing clashed)', !String(await app.bubble()).includes('another program'))
  await app.stop()

  // ---- Launch 3: another program holds the saved click-through key ----
  holder = await startHolder([F(11)])
  check('the other program holds Ctrl+Shift+F11 (a second Electron process in the scratch folder)', holder?.results?.[F(11)] === true, JSON.stringify(holder?.results ?? null))
  if (holder) {
    writeFileSync(join(root, 'settings.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(root, 'settings.json'), 'utf8')), hotkeys: { clickThrough: F(11), hideAll: null } }))
    app = await launch()
    check('the character loads with a saved key that another program holds', app.loaded)
    const fell = await held(nums)
    check('click-through fell back to the default F10 for this run, the app does not hold F11, and hide or show all stays off',
      JSON.stringify(fell) === JSON.stringify({ 6: false, 7: false, 8: false, 9: false, 10: true, 11: false, 12: false }), JSON.stringify(fell))
    const said = 'Click-through: Ctrl+Shift+F11 is used by another program, so it uses Ctrl+Shift+F10 for now.'
    const sayingNow = await waitFor(async () => { const text = await app.bubble(); return text?.includes(said) && text }, 10000)
    check('the speech bubble says so, with the sentence once in it', sayingNow && sayingNow.split(said).length === 2, JSON.stringify(sayingNow || await app.bubble()))
    check('settings.json is left alone: click-through still F11 and hide or show all off', savedTop('hotkeys')?.clickThrough === F(11) && savedTop('hotkeys')?.hideAll === null, JSON.stringify(savedTop('hotkeys')))
    await app.openMenu()
    const fellLists = await lists('menu')
    check('the menu ticks F10 (what is in use) for click-through and Off for hide or show all', app.ticked(fellLists.click) === L(10) && app.ticked(fellLists.hide) === 'Off', app.ticked(fellLists.click) + ' / ' + app.ticked(fellLists.hide))
    await app.press(F(10))
    check('a real Ctrl+Shift+F10 (the fallback key) turns click-through on', await waitFor(async () => (await app.clickThrough()) === true, 4000))
    await app.press(F(10))
    check('and a second one turns it off', await waitFor(async () => (await app.clickThrough()) === false, 4000))

    check('picking F11 (held by the other program) finds the entry', await app.pickHotkey('Click-through', L(11)))
    const refusedSaid = 'Ctrl+Shift+F11 is used by another program. Click-through keeps Ctrl+Shift+F10.'
    const refusedNow = await waitFor(async () => { const text = await app.bubble(); return text?.includes(refusedSaid) && text }, 6000)
    check('the speech bubble says F11 is used by another program and click-through keeps F10', !!refusedNow, JSON.stringify(refusedNow || await app.bubble()))
    const stillFell = await held(nums)
    check('nothing changed: the app still holds only F10, and settings.json still has F11', JSON.stringify(stillFell) === JSON.stringify({ 6: false, 7: false, 8: false, 9: false, 10: true, 11: false, 12: false }) && savedTop('hotkeys')?.clickThrough === F(11), JSON.stringify(stillFell))

    check('picking F10, the key now in use, finds the entry', await app.pickHotkey('Click-through', L(10)))
    const savedF10 = await waitFor(() => savedTop('hotkeys')?.clickThrough === F(10) && savedTop('hotkeys'), 8000)
    check('it is saved: settings.json now has click-through F10 and hide or show all off', savedF10 && savedF10.hideAll === null, JSON.stringify(savedTop('hotkeys')))

    await holder.stop(); holder = null
    check('picking F11 once the other program has let go finds the entry', await app.pickHotkey('Click-through', L(11)))
    const takenOver = await waitFor(async () => (await app.isRegistered(F(11))) === true && await held([10]), 4000)
    check('the app now holds F11 and has let go of F10', takenOver && takenOver[10] === false, JSON.stringify(await held([10, 11])))
    check('and it is saved', await waitFor(() => savedTop('hotkeys')?.clickThrough === F(11), 8000), JSON.stringify(savedTop('hotkeys')))
    await app.stop()
  }

  // ---- Launch 4: another program holds the saved key and the default too ----
  holder = await startHolder([F(10), F(11)])
  check('the other program holds Ctrl+Shift+F10 and F11', holder?.results?.[F(10)] === true && holder?.results?.[F(11)] === true, JSON.stringify(holder?.results ?? null))
  if (holder) {
    writeFileSync(join(root, 'settings.json'), JSON.stringify({ ...JSON.parse(readFileSync(join(root, 'settings.json'), 'utf8')), hotkeys: { clickThrough: F(11), hideAll: null } }))
    app = await launch()
    check('the character loads with no shortcut at all', app.loaded)
    const none = await held(nums)
    check('the app holds none of F6 to F12', Object.values(none).every(value => value === false), JSON.stringify(none))
    const saidNone = 'Click-through: Ctrl+Shift+F11 is used by another program, so it has no shortcut. Pick another in Hotkeys.'
    const sayingNone = await waitFor(async () => { const text = await app.bubble(); return text?.includes(saidNone) && text }, 10000)
    check('the speech bubble says so and where to pick another', !!sayingNone, JSON.stringify(sayingNone || await app.bubble()))
    await app.openMenu()
    const noneLists = await lists('menu')
    check('the menu ticks the saved F11 for click-through, so picking it again later tries again', app.ticked(noneLists.click) === L(11), app.ticked(noneLists.click))
    check('picking F6 finds the entry', await app.pickHotkey('Click-through', L(6)))
    check('the app holds F6 now', await waitFor(async () => (await app.isRegistered(F(6))) === true, 4000))
    check('and it is saved', await waitFor(() => savedTop('hotkeys')?.clickThrough === F(6), 8000), JSON.stringify(savedTop('hotkeys')))
    check('the tray menu ticks F6', app.ticked((await lists('tray')).click) === L(6))
    await app.press(F(6))
    check('a real Ctrl+Shift+F6 turns click-through on', await waitFor(async () => (await app.clickThrough()) === true, 4000))
    await app.press(F(6))
    check('and a second one turns it off', await waitFor(async () => (await app.clickThrough()) === false, 4000))
  }
} finally {
  if (app) await app.stop()
  if (holder) await holder.stop()
}

const failed = results.filter(result => !result.ok)
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' passed')
for (const failure of failed) console.log('FAILED: ' + failure.name + (failure.detail ? '  [' + failure.detail + ']' : ''))
process.exit(failed.length ? 1 : 0)
