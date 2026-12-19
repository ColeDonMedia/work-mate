// Reminder chime, snooze and "one character speaks" on a real launch (isolated profile, two characters).
// args: <exe or app folder> <scratch folder> <model.vrm>     (any small VRM; test/fixtures/make-test-vrm.cjs makes one)
//
// What it checks, against the real app:
//   - a real saved timer rings in the main process: exactly one of the two windows shows the bubble with a
//     "Snooze 5 min" button, exactly one creates a running AudioContext (read from the DevTools WebAudio domain,
//     so it does not depend on the page's own code), the toast is silent, and the window that was focused speaks;
//   - the real Snooze button, clicked with synthetic mouse events: the bubble stays up and says "Snoozed", and
//     settings.json holds a new 5 minute timer with the same words;
//   - the button by keyboard (Tab reaches it, a focus ring is drawn, Enter snoozes), Escape and a click on the words
//     close the bubble, the layout with a panel open (one-line banner) and at 290 px wide;
//   - a second real timer with every window hidden: still one bubble and one chime, from one window;
//   - "Reminder sound" in the right-click menu and the tray menu (both stubbed, nothing is shown): it flips the
//     setting in settings.json, and switching it on plays one preview chime from one window;
//   - the chime itself, rendered offline from the app's own bundle: loudness, the two notes, no click, silent tail;
//   - no page errors.
// The real mouse is never moved. Numbers only: no picture is written. Takes about two minutes (it waits for real timers).
// Not covered: how the chime sounds (only its numbers), and a physical click on the real screen.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const [target, here, box] = process.argv.slice(2)
const port = 9396, inspectPort = 9397
const sleep = ms => new Promise(r => setTimeout(r, ms))
const launcher = target.toLowerCase().endsWith('.exe') ? [target, []] : [join(target, 'node_modules', 'electron', 'dist', 'electron.exe'), [target]]
if (!box || !existsSync(box)) { console.log('usage: node reminders.mjs <exe or app folder> <scratch folder> <model.vrm>'); process.exit(1) }
const root = join(here, 'e2e-reminders'); rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true })
const LEFT = { x: 150, y: 150, width: 330, height: 420 }, RIGHT = { x: 700, y: 150, width: 330, height: 420 }
const settingsFile = join(root, 'settings.json')
const T0 = Date.now()
const FIRST_DUE = T0 + 55000, SECOND_DUE = T0 + 190000
writeFileSync(settingsFile, JSON.stringify({
  characters: [{ path: box, bounds: LEFT, zoom: 1 }, { path: box, bounds: RIGHT, zoom: 1 }],
  reminders: [
    { id: 'probe-first', kind: 'timer', message: 'probe tea', due: FIRST_DUE },
    { id: 'probe-second', kind: 'timer', message: 'probe stretch', due: SECOND_DUE },
  ],
}))
const readSettings = () => { try { return JSON.parse(readFileSync(settingsFile, 'utf8')) } catch { return {} } }

const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== '' ? '  [' + detail + ']' : '')) }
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

// ---- main process (Node inspector): menus and toasts are stubbed, so nothing is shown and nothing sounds ----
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
// The inspector can attach before the app's main script has run (process.mainModule is then empty): wait for it.
for (const t0 = Date.now(); Date.now() - t0 < 20000 && !(await mainEval('Boolean(process.mainModule)').catch(() => false));) await sleep(200)
await mainEval(`(() => {
  const { Menu, Tray, Notification } = process.mainModule.require('electron')
  globalThis.__probe = { menus: [], lastMenu: null, tray: null, toasts: [] }
  const walk = items => items.map(item => ({ label: item.label, type: item.type, checked: item.checked, enabled: item.enabled, sub: item.submenu ? walk(item.submenu.items) : undefined }))
  Menu.prototype.popup = function () { __probe.lastMenu = this; __probe.menus.push({ at: Date.now(), items: walk(this.items) }) }
  const setMenu = Tray.prototype.setContextMenu
  Tray.prototype.setContextMenu = function (menu) { __probe.tray = menu; return setMenu.call(this, menu) }
  // A toast is recorded instead of shown, with the fields that decide whether it makes a sound.
  Notification.prototype.show = function () { __probe.toasts.push({ title: this.title, body: this.body, silent: this.silent, at: Date.now() }) }
  return 'ok'
})()`)
const lastMenu = () => mainEval(`__probe.lastMenu ? { count: __probe.menus.length, items: __probe.menus.at(-1).items } : null`)
const pickFrom = (holder, path) => mainEval(`(() => { let items = ${holder}.items; let item; for (const label of ${JSON.stringify(path)}) { item = items.find(i => i.label === label); items = item?.submenu?.items ?? [] } if (!item) return false; item.click(); return true })()`)
const toasts = () => mainEval(`__probe.toasts`)
// Windows by position, so "left" is the first character and "right" the second.
const windowsNow = () => mainEval(`(() => { const { BrowserWindow } = process.mainModule.require('electron'); return BrowserWindow.getAllWindows().map(w => ({ id: w.webContents.id, x: w.getBounds().x, focused: w.isFocused(), visible: w.isVisible() })).sort((a, b) => a.x - b.x) })()`)
const sendToWindow = (index, channel, payload) => mainEval(`(() => { const { BrowserWindow } = process.mainModule.require('electron'); const w = BrowserWindow.getAllWindows().sort((a, b) => a.getBounds().x - b.getBounds().x)[${index}]; w.webContents.send(${JSON.stringify(channel)}, ${JSON.stringify(payload)}); return true })()`)
const allWindows = action => mainEval(`(() => { const { BrowserWindow } = process.mainModule.require('electron'); for (const w of BrowserWindow.getAllWindows()) w.${action}(); return true })()`)

// ---- the two pages (DevTools protocol) ----
const waitFor = async (what, test, ms = 8000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms;) { const v = await test(); if (v) return v; await sleep(80) }
  return null
}
let targets = []
await waitFor('two windows', async () => {
  targets = ((await get(port, '/json')) ?? []).filter(x => x.type === 'page' && x.url.startsWith('mate://app/'))
  return targets.length >= 2
}, 60000)
if (targets.length < 2) { console.log('expected two windows, found ' + targets.length); stop(1) }
const pages = []
for (const t of targets) {
  const client = await connect(t.webSocketDebuggerUrl)
  await client.send('Runtime.enable'); await client.send('Log.enable'); await client.send('Input.enable').catch(() => {})
  const ev = async x => {
    const r = await client.send('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })
    if (r.error) return 'ERR ' + JSON.stringify(r.error)
    return r.result?.exceptionDetails ? 'EXC ' + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text) : r.result?.result?.value
  }
  const x = await ev('window.screenX')
  pages.push({ client, ev, x, contexts: new Map(), cursor: 0 })
}
pages.sort((a, b) => a.x - b.x)
const [left, right] = pages
check('the two windows are the two saved characters', Math.abs(left.x - LEFT.x) < 40 && Math.abs(right.x - RIGHT.x) < 40, `x ${left.x} and ${right.x}`)
for (const p of pages) await waitFor('avatar', () => p.ev(`document.getElementById('shell').classList.contains('has-avatar')`), 60000)
check('both characters load', (await Promise.all(pages.map(p => p.ev(`document.getElementById('shell').classList.contains('has-avatar')`)))).every(Boolean))

// WebAudio, as the browser itself reports it: every realtime context a page creates, its state and how far its clock got.
for (const p of pages) await p.client.send('WebAudio.enable')
async function watchAudio() {
  for (const p of pages) {
    for (; p.cursor < p.client.events.length; p.cursor++) {
      const m = p.client.events[p.cursor]
      if (m.method === 'WebAudio.contextCreated' && m.params.context.contextType === 'realtime') {
        p.contexts.set(m.params.context.contextId, { states: [m.params.context.contextState], maxTime: 0, destroyed: false })
      } else if (m.method === 'WebAudio.contextChanged') {
        const known = p.contexts.get(m.params.context.contextId)
        if (known) known.states.push(m.params.context.contextState)
      } else if (m.method === 'WebAudio.contextWillBeDestroyed') {
        const known = p.contexts.get(m.params.contextId)
        if (known) known.destroyed = true
      }
    }
    for (const [contextId, info] of p.contexts) {
      if (info.destroyed) continue
      const r = await p.client.send('WebAudio.getRealtimeData', { contextId })
      const time = r.result?.realtimeData?.currentTime
      if (Number.isFinite(time)) info.maxTime = Math.max(info.maxTime, time)
    }
  }
}
let watching = true
;(async () => { while (watching) { await watchAudio().catch(() => {}); await sleep(50) } })()
const audioNow = () => pages.map(p => [...p.contexts.values()])
const sounding = list => list.filter(info => info.maxTime > 0.25 || info.states.includes('running'))
const resetAudio = () => { for (const p of pages) p.contexts.clear() }

const answerFailures = []
const noBubble = { hidden: true, text: '', action: null, rect: [0, 0, 0, 0], actionRect: null, textRect: [0, 0, 0, 0], textClipped: false, vw: 0, vh: 0, whole: '' }
const bubbleInfo = async p => {
  const answer = await p.ev(`(() => {
  const b = document.getElementById('bubble'), a = document.getElementById('bubble-action'), t = document.getElementById('bubble-text')
  if (!b) return 'no bubble element in ' + location.href + ' ready=' + document.readyState
  const box = e => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round) }
  return { hidden: b.hidden, text: t.textContent, action: a.hidden ? null : a.textContent, rect: box(b), actionRect: a.hidden ? null : box(a), textRect: box(t),
    textClipped: t.scrollWidth > t.clientWidth + 1, vw: innerWidth, vh: innerHeight, whole: b.textContent }
})()`)
  if (answer && typeof answer === 'object') return answer
  answerFailures.push(String(answer).slice(0, 160))
  return noBubble
}
const click = async (p, [x, y], button = 'left') => {
  await p.client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await p.client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount: 1 })
  await p.client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: 1 })
}
const centre = rect => [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2]
// Is the focus ring of the Snooze button actually visible? Not just "an outline exists": it needs contrast against what it is
// drawn on (the bubble behind it when the ring is outside the button, the button's own fill when it is drawn inside),
// and room inside the bubble, which clips in banner mode.
const focusRing = p => p.ev(`(() => {
  const a = document.getElementById('bubble-action'), b = document.getElementById('bubble')
  const s = getComputedStyle(a), bs = getComputedStyle(b)
  const parse = c => (c.match(/[\\d.]+/g) ?? []).slice(0, 3).map(Number)
  const lum = ([r, g, bl]) => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 }; return .2126 * f(r) + .7152 * f(g) + .0722 * f(bl) }
  const contrast = (x, y) => { const [hi, lo] = [lum(x), lum(y)].sort((m, n) => n - m); return (hi + .05) / (lo + .05) }
  const offset = parseFloat(s.outlineOffset), width = parseFloat(s.outlineWidth)
  const under = parse(offset >= 0 ? bs.backgroundColor : s.backgroundColor)
  const r = a.getBoundingClientRect(), br = b.getBoundingClientRect()
  const reach = Math.max(0, offset) + width
  return {
    focusVisible: a.matches(':focus-visible'), within: b.matches(':focus-within'), style: s.outlineStyle, width, offset, ringColour: s.outlineColor, drawnOn: offset >= 0 ? 'bubble' : 'button',
    contrast: Math.round(contrast(parse(s.outlineColor), under) * 10) / 10,
    inside: r.left - reach >= br.left + 1 && r.right + reach <= br.right - 1 && r.top - reach >= br.top + 1 && r.bottom + reach <= br.bottom - 1,
  }
})()`)
const tabToButton = async p => {
  for (let i = 0; i < 40; i++) {
    if (await p.ev(`document.activeElement?.id === 'bubble-action'`)) return true
    await key(p, 'Tab', 'Tab')
  }
  return p.ev(`document.activeElement?.id === 'bubble-action'`)
}
const keyCodes = { Tab: 9, Enter: 13, Escape: 27 }
const key = async (p, name, code) => {
  const base = { key: name, code, windowsVirtualKeyCode: keyCodes[code] }
  // A real Enter press carries a character; without it Chrome does not activate a focused button.
  await p.client.send('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(name === 'Enter' ? { text: '\r' } : {}) })
  await p.client.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
}

check('no sound device is touched before a reminder rings', audioNow().every(list => list.length === 0))

// ---- 1. a real timer rings; the focused window should be the one that speaks ----
const focusTry = await mainEval(`(() => { const { BrowserWindow } = process.mainModule.require('electron'); const w = BrowserWindow.getAllWindows().sort((a, b) => a.getBounds().x - b.getBounds().x)[1]; w.focus(); return w.isFocused() })()`)
const state = await windowsNow()
const focusedIndex = state.findIndex(w => w.focused)
console.log('INFO the right-hand window ' + (focusTry ? 'took focus' : 'could not take focus here (Windows foreground rules); the first visible window should speak instead'))
const expectedFirst = focusedIndex >= 0 ? focusedIndex : 0

const strays = new Set()
const rang = await waitFor('first ring', async () => {
  const infos = await Promise.all(pages.map(bubbleInfo))
  for (const i of infos) if (!i.hidden && !i.text.startsWith('Timer:')) strays.add(i.text)
  return infos.some(i => !i.hidden && i.text === 'Timer: probe tea') ? infos : null
}, Math.max(10000, FIRST_DUE - Date.now() + 25000))
if (strays.size) console.log('INFO other bubbles seen before the ring: ' + [...strays].map(s => JSON.stringify(s)).join(', '))
check('the saved timer rings and a bubble appears', rang)
if (!rang) stop(1)
await sleep(1500)
const infos = await Promise.all(pages.map(bubbleInfo))
const shown = infos.map((i, index) => [i, index]).filter(([i]) => !i.hidden)
check('exactly one window shows the reminder bubble', shown.length === 1, shown.length + ' shown')
const [speakerInfo, speakerIndex] = shown[0] ?? [null, -1]
const speaker = pages[speakerIndex], listener = pages[1 - speakerIndex]
check('the speaking window is the focused one (or the first visible when none could take focus)', speakerIndex === expectedFirst, `speaker ${speakerIndex}, expected ${expectedFirst}, focused ${focusedIndex}`)
check('the bubble carries the words and a "Snooze 5 min" button', speakerInfo?.text === 'Timer: probe tea' && speakerInfo?.action === 'Snooze 5 min', JSON.stringify([speakerInfo?.text, speakerInfo?.action]))
check('the other window stays quiet: no bubble, no button', infos[1 - speakerIndex].hidden && infos[1 - speakerIndex].action === null)
const audio = audioNow()
check('exactly one window made a sound context', sounding(audio[speakerIndex]).length >= 1 && audio[1 - speakerIndex].length === 0, `speaker ${audio[speakerIndex].length}, other ${audio[1 - speakerIndex].length}`)
const first = sounding(audio[speakerIndex])[0]
check('the sound context reached "running" (autoplay is allowed without a click) and its clock moved', first?.states.includes('running') && first.maxTime > 0.25, first ? JSON.stringify(first) : 'none')
const toast = (await toasts()).find(t => t.body === 'probe tea')
check('the system toast is shown without its own sound', toast && toast.silent === true, JSON.stringify(toast))
check('the layout holds: the button sits inside the bubble and the bubble inside the window', (() => {
  const { rect, actionRect, vw } = speakerInfo
  return actionRect[0] >= rect[0] && actionRect[2] <= rect[2] && actionRect[1] >= rect[1] && actionRect[3] <= rect[3] && rect[0] >= 0 && rect[2] <= vw
})(), JSON.stringify([speakerInfo.rect, speakerInfo.actionRect, speakerInfo.vw]))
check('the button is big enough to hit (at least 24 x 24)', speakerInfo.actionRect[2] - speakerInfo.actionRect[0] >= 24 && speakerInfo.actionRect[3] - speakerInfo.actionRect[1] >= 24)

// ---- 2. the real Snooze button, by mouse ----
const before = Date.now()
await click(speaker, centre(speakerInfo.actionRect))
const snoozed = await waitFor('snoozed', async () => (await bubbleInfo(speaker)).text.startsWith('Snoozed'), 5000)
const afterClick = await bubbleInfo(speaker)
check('clicking Snooze says so, and the bubble is not closed by the same click', snoozed && !afterClick.hidden && afterClick.text === 'Snoozed for 5 minutes', JSON.stringify([afterClick.hidden, afterClick.text]))
check('and the button is gone from the bubble', afterClick.action === null)
const saved = await waitFor('saved snooze', () => readSettings().reminders?.find(r => r.message === 'probe tea'), 5000)
check('settings.json holds a new timer with the same words, 5 minutes on', saved && saved.kind === 'timer' && Math.abs(saved.due - (before + 300000)) < 15000, JSON.stringify(saved))
check('the timer that rang is gone and the second one is still waiting', (readSettings().reminders ?? []).filter(r => r.id === 'probe-first').length === 0 && (readSettings().reminders ?? []).some(r => r.id === 'probe-second'))

// ---- 3. UI states, using the same message the main process sends (no wait for a timer) ----
const ring = (index, extra = {}) => sendToWindow(index, 'reminder', { kind: 'timer', message: 'probe ui', speak: true, chime: false, snoozeMinutes: 5, ...extra })
await ring(speakerIndex)
await waitFor('ui ring', async () => (await bubbleInfo(speaker)).action, 4000)
// 3a. keyboard: Tab reaches the button, a focus ring is drawn, Enter snoozes
check('Tab reaches the Snooze button', await tabToButton(speaker))
const ringStyle = await focusRing(speaker)
check('the focus ring is really visible: 2 px or more, 3:1 against what it is drawn on, and not clipped by the bubble', ringStyle.focusVisible && ringStyle.style !== 'none' && ringStyle.width >= 2 && ringStyle.contrast >= 3 && ringStyle.inside, JSON.stringify(ringStyle))
check('focus on the button counts as being inside the bubble (the expiry waits for it)', ringStyle.within)
const savedBefore = (readSettings().reminders ?? []).length
await key(speaker, 'Enter', 'Enter')
const keyed = await waitFor('keyboard snooze', async () => (await bubbleInfo(speaker)).text.startsWith('Snoozed'), 4000)
check('Enter on the button snoozes', keyed)
check('and adds one more timer', await waitFor('one more', () => (readSettings().reminders ?? []).length === savedBefore + 1, 4000))
// 3b. Escape closes the bubble; a click on the words closes it too
await ring(speakerIndex)
await waitFor('ui ring', async () => (await bubbleInfo(speaker)).action, 4000)
await key(speaker, 'Escape', 'Escape')
check('Escape closes the bubble', await waitFor('esc', async () => (await bubbleInfo(speaker)).hidden, 3000))
await ring(speakerIndex)
await waitFor('ui ring', async () => (await bubbleInfo(speaker)).action, 4000)
const words = await bubbleInfo(speaker)
const countBeforeWords = (readSettings().reminders ?? []).length
await click(speaker, [words.textRect[0] + 6, (words.textRect[1] + words.textRect[3]) / 2])
const closedByWords = await waitFor('close', async () => (await bubbleInfo(speaker)).hidden, 3000)
await sleep(600)
check('a click on the words closes the bubble and snoozes nothing', closedByWords && (readSettings().reminders ?? []).length === countBeforeWords, `${countBeforeWords} -> ${(readSettings().reminders ?? []).length}`)
// 3b2. the 20 second limit waits while the pointer is on the bubble, and runs out soon after it leaves
await ring(speakerIndex)
await waitFor('ui ring', async () => (await bubbleInfo(speaker)).action, 4000)
const hold = await bubbleInfo(speaker)
await speaker.client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: centre(hold.actionRect)[0], y: centre(hold.actionRect)[1] })
await sleep(21500)
const held = await bubbleInfo(speaker)
check('with the pointer on the bubble it is still there after its 20 seconds', !held.hidden && held.action === 'Snooze 5 min')
await speaker.client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 4, y: hold.vh - 4 })
check('and it goes within a few seconds of the pointer leaving', await waitFor('gone', async () => (await bubbleInfo(speaker)).hidden, 5000))
// 3c. with a panel open the bubble is a one-line banner and the button stays inside it
await ring(speakerIndex, { message: 'a rather long reminder text to see how the banner copes with it' })
await waitFor('ui ring', async () => (await bubbleInfo(speaker)).action, 4000)
await speaker.ev(`document.getElementById('reminders-toggle').click()`)
await sleep(500)
const banner = await bubbleInfo(speaker)
// The first thing in the panel a person can use: the lowest of the heading row's own controls and the first form.
const panelTop = await speaker.ev(`(() => { const first = document.querySelector('#reminders input, #reminders button'); return first.getBoundingClientRect().top })()`)
check('with the reminders panel open the bubble stays one line and the button is inside it', !banner.hidden && banner.action && banner.rect[3] - banner.rect[1] <= 40 && banner.actionRect[0] >= banner.rect[0] && banner.actionRect[2] <= banner.rect[2], JSON.stringify([banner.rect, banner.actionRect]))
check('the long words are cut with an ellipsis instead of pushing the button out', banner.textClipped && banner.textRect[2] <= banner.actionRect[0], JSON.stringify([banner.textRect, banner.actionRect, banner.textClipped]))
check('the banner covers no control of the panel (it ends above the first one)', banner.rect[3] <= panelTop, `banner bottom ${banner.rect[3]}, first control top ${panelTop}`)
check('in the banner the Snooze button is reachable by Tab', await tabToButton(speaker))
const bannerRing = await focusRing(speaker)
check('and its focus ring is just as visible there (3:1, 2 px, not clipped by the banner)', bannerRing.focusVisible && bannerRing.width >= 2 && bannerRing.contrast >= 3 && bannerRing.inside, JSON.stringify(bannerRing))
const countBefore = (readSettings().reminders ?? []).length
await click(speaker, centre(banner.actionRect))
await waitFor('banner snooze', async () => (await bubbleInfo(speaker)).text.startsWith('Snoozed'), 4000)
const listed = await waitFor('list updated', () => speaker.ev(`document.querySelectorAll('#reminders-list li').length`).then(n => n === countBefore + 1 ? n : null), 4000)
check('a snooze made with the panel open adds the timer to the list at once', listed, String(listed))
await speaker.ev(`document.getElementById('reminders-close').click()`)
// 3d. 290 px wide
await mainEval(`(() => { const { BrowserWindow } = process.mainModule.require('electron'); const w = BrowserWindow.getAllWindows().sort((a, b) => a.getBounds().x - b.getBounds().x)[${speakerIndex}]; w.setMinimumSize(200, 200); w.setSize(290, 420); return true })()`)
await sleep(400)
await ring(speakerIndex, { message: 'Drink some water, then stretch for a minute' })
await waitFor('ui ring', async () => (await bubbleInfo(speaker)).action, 4000)
const narrow = await bubbleInfo(speaker)
check('at 290 px the bubble and its button stay inside the window', !narrow.hidden && narrow.rect[0] >= 0 && narrow.rect[2] <= narrow.vw && narrow.actionRect[0] >= narrow.rect[0] && narrow.actionRect[2] <= narrow.rect[2], JSON.stringify([narrow.vw, narrow.rect, narrow.actionRect]))
check('and the words are never cut in the plain bubble', !narrow.textClipped)
await key(speaker, 'Escape', 'Escape')
await mainEval(`(() => { const { BrowserWindow } = process.mainModule.require('electron'); const w = BrowserWindow.getAllWindows().sort((a, b) => a.getBounds().x - b.getBounds().x)[${speakerIndex}]; w.setBounds(${JSON.stringify(speakerIndex === 0 ? LEFT : RIGHT)}); return true })()`)

// ---- 4. a second real timer with every window hidden ----
resetAudio()
await allWindows('hide')
const hiddenState = await windowsNow()
check('every window is hidden for this ring', hiddenState.every(w => !w.visible))
const rang2 = await waitFor('second ring', async () => {
  const both = await Promise.all(pages.map(bubbleInfo))
  return both.some(i => !i.hidden && i.text === 'Timer: probe stretch') ? both : null
}, Math.max(10000, SECOND_DUE - Date.now() + 25000))
check('the second saved timer rings while every window is hidden', rang2)
await sleep(1500)
const both2 = await Promise.all(pages.map(bubbleInfo))
const shown2 = both2.map((i, index) => [i, index]).filter(([i]) => !i.hidden && i.text === 'Timer: probe stretch')
check('still exactly one bubble, from the first window in the list', shown2.length === 1 && shown2[0][1] === 0, JSON.stringify(shown2.map(([, index]) => index)))
const audio2 = audioNow()
check('and exactly one chime, which still runs inside a hidden window', sounding(audio2[0]).length >= 1 && audio2[1].length === 0 && sounding(audio2[0])[0].states.includes('running'), JSON.stringify(audio2))
await allWindows('show')
await sleep(500)

// Each window is titled after its model (box.vrm -> "box - Work Mate"), not the page's own title.
const titles = await mainEval(`(() => { const { BrowserWindow } = process.mainModule.require('electron'); return BrowserWindow.getAllWindows().map(w => w.getTitle()) })()`)
check('windows are titled after their model', titles.length > 0 && titles.every(t => /^box - Work Mate$/.test(t)), JSON.stringify(titles))

// ---- 5. the setting, in both menus ----
await speaker.ev(`document.getElementById('shell').classList.contains('has-avatar')`)
const stageRect = await speaker.ev(`(() => { const r = document.getElementById('stage').getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom] })()`)
await click(speaker, centre(stageRect), 'right')
const menu1 = await waitFor('context menu', lastMenu, 5000)
const entry = menu1?.items.find(i => i.label === 'Reminder sound')
check('the right-click menu has "Reminder sound", ticked by default', entry && entry.type === 'checkbox' && entry.checked === true, JSON.stringify(entry))
resetAudio()
await pickFrom('__probe.lastMenu', ['Reminder sound'])
const off = await waitFor('settings off', () => readSettings().reminderSound === false, 4000)
check('turning it off is saved', off, JSON.stringify(readSettings().reminderSound))
await sleep(1200)
check('and switching it off plays nothing', audioNow().every(list => list.length === 0))
const trayOff = await mainEval(`__probe.tray ? __probe.tray.items.find(i => i.label === 'Reminder sound') && { checked: __probe.tray.items.find(i => i.label === 'Reminder sound').checked, type: __probe.tray.items.find(i => i.label === 'Reminder sound').type } : 'no tray'`)
if (trayOff === 'no tray') console.log('INFO no tray on this machine; the tray entry was not checked')
else check('the tray menu shows it unticked', trayOff && trayOff.type === 'checkbox' && trayOff.checked === false, JSON.stringify(trayOff))
await click(speaker, centre(stageRect), 'right')
await sleep(300)
const menu2 = await lastMenu()
check('the right-click menu now shows it unticked', menu2.items.find(i => i.label === 'Reminder sound')?.checked === false)
// The ring with the sound off: a bubble but no chime.
await ring(speakerIndex)
await sleep(2200)
check('with the sound off a reminder still shows the bubble but makes no sound', !(await bubbleInfo(speaker)).hidden && audioNow().every(list => list.length === 0))
await key(speaker, 'Escape', 'Escape')
resetAudio()
if (trayOff !== 'no tray') await pickFrom('__probe.tray', ['Reminder sound'])
else await pickFrom('__probe.lastMenu', ['Reminder sound'])
const on = await waitFor('settings on', () => readSettings().reminderSound === true, 4000)
check('turning it back on is saved' + (trayOff !== 'no tray' ? ' (through the tray menu)' : ''), on)
await sleep(2500)
const preview = audioNow()
check('switching it on plays one preview chime, from one window only', preview.filter(list => sounding(list).length).length === 1 && preview.every(list => list.length <= 1), JSON.stringify(preview.map(l => l.length)))
const trayOn = await mainEval(`__probe.tray?.items.find(i => i.label === 'Reminder sound')?.checked ?? null`)
if (trayOff !== 'no tray') check('and the tray menu shows it ticked again', trayOn === true)

// Hourly chime: off by default, switched on from the right-click menu, and kept.
const hourly = menu2?.items.find(i => i.label === 'Hourly chime')
check('the right-click menu has "Hourly chime", unticked by default', hourly && hourly.type === 'checkbox' && hourly.checked === false, JSON.stringify(hourly))
await pickFrom('__probe.lastMenu', ['Hourly chime'])
check('turning the hourly chime on is saved', await waitFor('hourly on', () => readSettings().hourlyChime === true, 4000))
await click(speaker, centre(stageRect), 'right') // a new menu, built from the new setting
await sleep(300)
const menu3 = await lastMenu()
check('the menu then shows it ticked', menu3.items.find(i => i.label === 'Hourly chime')?.checked === true)
await pickFrom('__probe.lastMenu', ['Hourly chime'])
check('and off again', await waitFor('hourly off', () => readSettings().hourlyChime === false, 4000))

// Ground shadow: a checkbox in the menu that draws an oval under the character, and is kept.
await click(speaker, centre(stageRect), 'right')
await sleep(300)
const shadowItem = await mainEval(`__probe.lastMenu.items.find(i => i.label === 'Ground shadow') ? __probe.lastMenu.items.find(i => i.label === 'Ground shadow').type + ':' + __probe.lastMenu.items.find(i => i.label === 'Ground shadow').checked : null`)
check('the right-click menu has "Ground shadow", unticked by default', shadowItem === 'checkbox:false', String(shadowItem))
await pickFrom('__probe.lastMenu', ['Ground shadow'])
check('Ground shadow draws the oval', await waitFor('shadow', async () => (await speaker.ev("getComputedStyle(document.getElementById('stage'), '::before').content")) === '""', 4000))
check('and is saved with the character', await waitFor('shadow saved', () => JSON.stringify(readSettings().characters ?? []).includes('"shadow":true'), 4000))
await click(speaker, centre(stageRect), 'right')
await sleep(300)
await pickFrom('__probe.lastMenu', ['Ground shadow'])
check('and switches off again', await waitFor('shadow off', async () => (await speaker.ev("getComputedStyle(document.getElementById('stage'), '::before').content")) !== '""', 4000))

// Pages are denied every permission, also when they only ask what is granted.
const permStates = await speaker.ev("Promise.all(['geolocation', 'camera', 'microphone', 'notifications'].map(name => navigator.permissions.query({ name }).then(r => r.state, e => 'error')))")
check('no page is granted any permission', Array.isArray(permStates) && permStates.every(state => state === 'denied'), JSON.stringify(permStates))

// Background: a green screen fills the window, and is kept with the character.
await click(speaker, centre(stageRect), 'right')
await sleep(300)
const bgMenu = await lastMenu()
const bgChecked = await mainEval(`__probe.lastMenu.items.find(i => i.label === 'Background')?.submenu.items.filter(i => i.checked).map(i => i.label).join()`)
check('the right-click menu has Background, transparent by default', bgChecked === 'Transparent', String(bgChecked) + ' / ' + (bgMenu ? 'menu' : 'none'))
await pickFrom('__probe.lastMenu', ['Background', 'Green screen'])
check('Green screen paints the window green', await waitFor('green', async () => (await speaker.ev("getComputedStyle(document.documentElement).backgroundColor")) === 'rgb(0, 177, 64)', 4000))
check('and it is saved with the character', await waitFor('green saved', () => JSON.stringify(readSettings().characters ?? []).includes('"backdrop":"green"'), 4000))
await click(speaker, centre(stageRect), 'right')
await sleep(300)
await pickFrom('__probe.lastMenu', ['Background', 'Transparent'])
check('Transparent takes it away again', await waitFor('clear', async () => (await speaker.ev("getComputedStyle(document.documentElement).backgroundColor")) !== 'rgb(0, 177, 64)', 4000))

// Tray "Reset settings…": Cancel changes nothing, Reset puts the switches back. The message box is stubbed.
if (trayOff !== 'no tray') {
  await mainEval(`(() => { const { dialog } = process.mainModule.require('electron'); globalThis.__boxes = []; globalThis.__answer = 1; dialog.showMessageBox = async (...a) => { __boxes.push(a[a.length - 1]); return { response: __answer } } })()`)
  await pickFrom('__probe.tray', ['Hourly chime']) // on again, so there is something to reset
  await waitFor('hourly on 2', () => readSettings().hourlyChime === true, 4000)
  await pickFrom('__probe.tray', ['Reset settings…'])
  await sleep(500)
  const boxCount = await mainEval('__boxes.length')
  check('Cancel in the reset box changes nothing, and the box was shown once', readSettings().hourlyChime === true && boxCount === 1, 'boxes ' + boxCount + ', hourly ' + readSettings().hourlyChime)
  await mainEval('globalThis.__answer = 0')
  await pickFrom('__probe.tray', ['Reset settings…'])
  check('Reset puts the hourly chime back to off', await waitFor('reset', () => readSettings().hourlyChime === false, 4000))
  check('and keeps the reminder sound on, as on a fresh install', readSettings().reminderSound === true)
}

// A locked screen or a sleeping computer stops the drawing loop, and coming back starts it again.
await speaker.ev(`(() => { window.__raf = 0; const raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = cb => { window.__raf++; return raf(cb) }; return true })()`)
await sendToWindow(speakerIndex, 'system-paused', true)
await sleep(600)
const rafBefore = await speaker.ev('window.__raf')
await sleep(800)
const rafDuring = await speaker.ev('window.__raf')
check('while the screen is locked no new frames are asked for', rafDuring - rafBefore <= 1, 'frames ' + rafBefore + ' -> ' + rafDuring)
await sendToWindow(speakerIndex, 'system-paused', false)
await sleep(800)
check('and they start again on unlock', (await speaker.ev('window.__raf')) > rafDuring)

// ---- 6. the chime itself, rendered offline from the app's own bundle ----
const render = await speaker.ev(`(async () => {
  const text = await (await fetch('./viewer.js')).text()
  const chunk = text.match(/chime-[A-Z0-9]+\\.js/)?.[0]
  if (!chunk) return { error: 'no chime chunk named in viewer.js' }
  const { scheduleChime, chimeLength, CHIME } = await import(new URL('./' + chunk, location.href).href)
  const rate = 44100, seconds = 2.2
  const context = new OfflineAudioContext(1, Math.round(rate * seconds), rate)
  scheduleChime(context, context.destination, 0)
  const buffer = await context.startRendering()
  const data = buffer.getChannelData(0)
  const peak = (from, to) => { let m = 0; for (let i = Math.floor(from * rate); i < Math.min(data.length, Math.floor(to * rate)); i++) m = Math.max(m, Math.abs(data[i])); return m }
  const goertzel = (freq, from, to) => { const a = Math.floor(from * rate), b = Math.floor(to * rate); const w = 2 * Math.PI * freq / rate, c = 2 * Math.cos(w); let s1 = 0, s2 = 0; for (let i = a; i < b; i++) { const s = data[i] + c * s1 - s2; s2 = s1; s1 = s } return Math.sqrt(s1 * s1 + s2 * s2 - c * s1 * s2) / (b - a) * 2 }
  let first = -1; for (let i = 0; i < data.length; i++) if (Math.abs(data[i]) > 0.01) { first = i / rate; break }
  const [a, b] = CHIME.notes
  // A click is a jump between two neighbouring samples. A clean tone can never step further than its own steepest slope,
  // so the physical limit for these voices is the sum of amplitude * 2 * pi * frequency / rate (plus the slow gain ramp).
  let step = 0; for (let i = 1; i < data.length; i++) step = Math.max(step, Math.abs(data[i] - data[i - 1]))
  const limit = CHIME.notes.reduce((sum, note) => sum + CHIME.peak * 2 * Math.PI * note.freq / rate * (1 + CHIME.overtone.level * CHIME.overtone.ratio), 0)
  return {
    length: chimeLength(), peak: peak(0, seconds), first: data[0], step, limit, onset: first, tail: peak(chimeLength() + 0.05, seconds),
    noteA: [goertzel(a.freq, 0.02, 0.18), goertzel(a.freq * 1.2, 0.02, 0.18)],
    noteB: [goertzel(b.freq, 0.4, 0.7), goertzel(a.freq, 0.4, 0.7), goertzel(b.freq * 1.2, 0.4, 0.7)],
    nan: Array.from(data).some(v => !Number.isFinite(v)),
  }
})()`)
check('the chime renders from the bundle', render && !render.error, JSON.stringify(render))
if (render && !render.error) {
  check('its loudest point is gentle but clearly audible (between 0.05 and 0.5 of full scale)', render.peak > 0.05 && render.peak < 0.5, String(render.peak))
  check('it starts from exact silence and never jumps between samples (no click)', Math.abs(render.first) < 1e-4 && render.step <= render.limit, `first sample ${render.first}, largest step ${render.step.toFixed(4)}, limit ${render.limit.toFixed(4)}`)
  check('it begins right away (first audible sample before 30 ms)', render.onset >= 0 && render.onset < 0.03, String(render.onset))
  check('the first note is the design pitch', render.noteA[0] > 0.04 && render.noteA[0] > render.noteA[1] * 3, JSON.stringify(render.noteA))
  check('the second note takes over at its own pitch', render.noteB[0] > 0.01 && render.noteB[0] > render.noteB[1] * 3 && render.noteB[0] > render.noteB[2] * 3, JSON.stringify(render.noteB))
  check('it is completely silent after it ends', render.tail === 0, String(render.tail))
  check('no invalid samples', render.nan === false)
}

// ---- 7. nothing broke ----
watching = false
const problems = []
for (const [index, p] of pages.entries()) {
  for (const m of p.client.events) {
    if (m.method === 'Runtime.exceptionThrown') problems.push(`window ${index}: ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}`)
    else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/\[mate\] textures/.test(m.params.entry.text)) problems.push(`window ${index}: ${m.params.entry.text}`)
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error' && !/\[mate\] textures/.test(JSON.stringify(m.params.args))) problems.push(`window ${index}: console ${JSON.stringify(m.params.args).slice(0, 200)}`)
  }
}
check('no page errors in either window', problems.length === 0, problems.slice(0, 3).join(' | '))
check('every question put to the pages was answered', answerFailures.length === 0, answerFailures.slice(0, 3).join(' | '))

const failed = results.filter(r => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} passed` + (failed.length ? '; failed: ' + failed.map(r => r.name).join('; ') : ''))
stop(failed.length ? 1 : 0)
