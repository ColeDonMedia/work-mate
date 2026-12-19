// Live2D expressions, motions and the one-time Core prompt on a real launch (isolated profile).
// args: <exe or app folder> <scratch folder> <model3.json> <live2dcubismcore.min.js>
// Two windows open the same Live2D model with no Core chosen. The checks, all printed as numbers or short text:
//   1. both windows ask for the Core and name the model; "Get Cubism Core" opens the one fixed address (shell stubbed);
//      in the smallest window (290 x 300) the welcome card has stepped aside and the buttons and toolbar stay inside;
//   2. picking the Core in ONE window opens the model in BOTH (the file dialog is stubbed through the Node inspector);
//   3. the expression list and animation list the page shows, and the saved choice;
//   4. through the real module in the page, one model at a time with the random numbers fixed: an expression changes
//      the picture, reset returns it exactly; every expression file moves the parameter it targets and resets; the
//      idle motion moves and keeps looping past its own length; the menu entries run. Pictures are compared as
//      numbers only, never shown.
// Ends with a list of named checks and exits 1 if any fails.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, rmSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, basename, dirname } from 'node:path'
const [target, here, model, core] = process.argv.slice(2)
const port = 9385, inspect = 9386
const sleep = ms => new Promise(r => setTimeout(r, ms))
const launcher = target.toLowerCase().endsWith('.exe') ? [target, []] : [join(target, 'node_modules', 'electron', 'dist', 'electron.exe'), [target]]
const root = join(here, 'e2e-live2d-extras'); rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true })
writeFileSync(join(root, 'settings.json'), JSON.stringify({
  characters: [
    { path: model, bounds: { x: 60, y: 80, width: 420, height: 560 }, zoom: 1 },
    { path: model, bounds: { x: 520, y: 80, width: 420, height: 560 }, zoom: 1 },
  ],
}))
const get = async (p, path) => { try { return await (await fetch(`http://127.0.0.1:${p}${path}`)).json() } catch { return null } }
const t0 = Date.now()
const child = spawn(launcher[0], [...launcher[1], '--user-data-dir=' + root, '--remote-debugging-port=' + port, '--inspect=' + inspect], { stdio: 'ignore' })
const stop = () => spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'])

async function connect(url) {
  const ws = new WebSocket(url); await new Promise(r => ws.addEventListener('open', r))
  let id = 0; const wait = new Map(); const events = []
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id) } else if (!m.id) events.push(m) })
  const send = (method, params = {}) => new Promise(r => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })) })
  const ev = async expression => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    return r.result?.exceptionDetails ? 'EXC ' + (r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text) : r.result?.result?.value
  }
  await send('Runtime.enable'); await send('Log.enable')
  return { send, ev, events }
}

let pages = []
while (Date.now() - t0 < 40000 && pages.length < 2) { await sleep(200); pages = ((await get(port, '/json')) ?? []).filter(x => x.type === 'page' && x.url.startsWith('mate://app/')) }
if (pages.length < 2) { console.log('only ' + pages.length + ' window(s) opened'); stop(); process.exit(1) }
const [a, b] = await Promise.all(pages.map(p => connect(p.webSocketDebuggerUrl)))
const baseName = basename(model).replace(/\.model3\.json$/i, '')

const prompt = c => c.ev(`(() => { const q = id => document.getElementById(id); const actions = q('core-actions'); return { status: q('status').textContent, statusHidden: q('status').hidden, install: !q('install-core').hidden, getCore: !q('get-core').hidden, actionsDisplay: getComputedStyle(actions).display, hasAvatar: q('shell').classList.contains('has-avatar') } })()`)
const settle = async () => { for (let i = 0; i < 80; i++) { await sleep(250); const s = await Promise.all([prompt(a), prompt(b)]); if (s.every(x => x.install)) return s } return Promise.all([prompt(a), prompt(b)]) }
const before = await settle()

const out = { windows: 2, beforeCore: before.map(s => ({ ...s, namesModel: s.status.includes('"' + (baseName.length > 40 ? baseName.slice(0, 39) + '…' : baseName) + '"'), mentionsLive2dCom: /live2d\.com/i.test(s.status) })) }

// Stubs in the main process (this test run only): the file dialog and shell.openExternal.
const targets = await get(inspect, '/json')
const main = await connect(targets[0].webSocketDebuggerUrl)
out.stub = await main.ev(`(() => { const { dialog, shell } = process.mainModule.require('electron'); globalThis.__opened = []; shell.openExternal = async url => { __opened.push(url) }; dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [${JSON.stringify(core)}] }); return 'stubbed' })()`)

await a.ev(`document.getElementById('get-core').click()`)
await sleep(500)
out.openedAddresses = await main.ev(`globalThis.__opened`)

// The prompt has to stay reachable in the smallest window (290 x 300): the welcome card steps aside and the buttons and
// toolbar stay inside the window. Both windows are shrunk for the measurement, then put back.
const fit = c => c.ev(`(() => { const r = id => document.getElementById(id).getBoundingClientRect(); const bar = document.querySelector('.toolbar').getBoundingClientRect(); return { welcomeHidden: document.getElementById('welcome').hidden, viewport: [innerWidth, innerHeight], buttonsInside: ['get-core', 'install-core'].every(id => r(id).width > 0 && r(id).left >= 0 && r(id).right <= innerWidth && r(id).bottom <= innerHeight), toolbarInside: bar.bottom <= innerHeight && bar.right <= innerWidth } })()`)
const resizeAll = (w, h) => main.ev(`(() => { for (const win of process.mainModule.require('electron').BrowserWindow.getAllWindows()) win.setSize(${w}, ${h}); return 1 })()`)
await resizeAll(290, 300); await sleep(800)
out.smallest = await Promise.all([fit(a), fit(b)])
await resizeAll(420, 560); await sleep(500)

const tLoad = Date.now()
await a.ev(`document.getElementById('install-core').click()`)
let after
while (Date.now() - tLoad < 120000) { await sleep(500); after = await Promise.all([prompt(a), prompt(b)]); if (after.every(s => s.hasAvatar)) break }
out.loadMs = Date.now() - tLoad
out.afterCore = after.map((s, i) => ({ window: i ? 'B (never clicked)' : 'A (clicked)', hasAvatar: s.hasAvatar, install: s.install, getCore: s.getCore, actionsDisplay: s.actionsDisplay, statusHidden: s.statusHidden }))
await sleep(3000)

const pickers = c => c.ev(`(() => { const names = id => [...document.getElementById(id).options].map(o => o.text); const e = names('expression'); const an = names('animation'); return { expressionPickerShown: !document.querySelector('.expression-control').hidden, expressionCount: e.length - 1, expressionFirst: e.slice(0, 6), animationCount: an.length, animations: an.slice(0, 5), animationPickerShown: !document.querySelector('.animation-control').hidden } })()`)
out.pickerA = await pickers(a)
out.pickerB = await pickers(b)

// The real UI path: choose an expression in window B and see it stored by name.
out.uiChoice = await b.ev(`(async () => { const sel = document.getElementById('expression'); sel.value = sel.options[2].value; sel.dispatchEvent(new Event('change')); await new Promise(r => setTimeout(r, 800)); const prefs = await window.mate.getPrefs(); return { chosen: sel.options[2].text, saved: prefs.expression ?? null, sameAsValue: prefs.expression === sel.value } })()`)
out.bogusExtras = await a.ev(`window.mate.getModelExtras('not-an-id')`)

// What each expression should change, worked out here from the model's own files: name -> the first parameter it sets.
const require = createRequire(import.meta.url)
const { scanModelFolder } = require('../../src/model-folder.cjs')
const { addLooseFiles } = await import('../../src/live2d-extras.mjs')
const modelDir = dirname(model)
const listing = scanModelFolder(modelDir, { modelName: basename(model) })
const merged = addLooseFiles(JSON.parse(readFileSync(model, 'utf8')), listing, listing.vtube ? JSON.parse(readFileSync(join(modelDir, listing.vtube), 'utf8')) : null)
const wanted = (merged.settings.FileReferences.Expressions ?? []).map(entry => ({
  name: entry.Name,
  id: JSON.parse(readFileSync(join(modelDir, ...entry.File.split('/').map(decodeURIComponent)), 'utf8')).Parameters?.[0]?.Id,
}))
// The real module, driven directly in window A. Its code-split file sits next to the page's own script, found by name.
const appDir = launcher[1][0]
const chunkFile = readdirSync(join(appDir, 'dist')).find(name => /^live2d-.*\.js$/.test(name))
const direct = `(async () => {
  const chunk = new URL(${JSON.stringify(chunkFile)}, document.querySelector('script[src]').src).href
  // A second registration of the same file (the call the page makes at start): a fresh id and address.
  const { id, url: rawUrl } = await window.mate.getInitialAvatar()
  const extras = await window.mate.getModelExtras(id)
  const { loadLive2D } = await import(chunk)
  // One test model at a time: the Cubism library keeps one shared shader cache, so two models drawing in one page
  // overwrite each other's shaders (the app never does that: one model per window).
  const pixels = view => { const c = document.createElement('canvas'); c.width = view.width; c.height = view.height; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(view, 0, 0); return x.getImageData(0, 0, c.width, c.height).data }
  const gap = (p, q) => { let sum = 0; for (let i = 0; i < p.length; i++) sum += Math.abs(p[i] - q[i]); return Math.round(sum / (p.length / 4) * 100) / 100 } // mean difference per pixel
  const filled = p => { let n = 0; for (let i = 3; i < p.length; i += 4) if (p[i]) n++; return n }
  const open = async list => { const avatar = await loadLive2D(rawUrl, { textureCap: 512, extras: list }); avatar.setLifelike(false); return avatar }
  const wait = ms => new Promise(r => setTimeout(r, ms))
  // Fixed steps with no pause between draws, read in the same task (so nothing else draws in between).
  const fixed = (avatar, seconds, dt = 1 / 30) => { for (let t = 0; t < seconds - 1e-9; t += dt) avatar.draw(dt, 400, 500); return pixels(avatar.view) }
  const realRandom = Math.random
  const result = { extrasFound: { expressions: extras.expressions.length, motions: extras.motions.length, vtube: !!extras.vtube, truncated: extras.truncated } }
  try {
    Math.random = () => 0.999 // the same blink timing in every run
    // (1) Expressions, on a model with no motions. Every run replays the same 2 s, then 2.5 s more, frame for frame.
    // A run with an expression is compared with a run without one; two runs without one give the noise floor.
    const trial = async index => {
      const avatar = await open({ ...extras, motions: [] })
      try {
        if (index === 0) { result.stillAnimations = avatar.animations; result.stillExpressionCount = avatar.expressions.length }
        if (index >= 0) avatar.setExpression(avatar.expressions[index])
        await wait(400)
        const shown = fixed(avatar, 2)
        if (index >= 0) avatar.setExpression('')
        return { shown, after: fixed(avatar, 2.5) }
      } finally { avatar.dispose() }
    }
    const base = await trial(-1), again = await trial(-1)
    result.baselineFilledPixels = filled(base.shown)
    result.noiseFloor = { at2s: gap(base.shown, again.shown), at4p5s: gap(base.after, again.after) }
    const tried = []
    for (const index of [0, 1, 2, 3, 4, 5]) {
      const t = await trial(index)
      tried.push({ shown: gap(t.shown, base.shown), afterReset: gap(t.after, base.after) })
    }
    result.expressionTrials = tried
    // (2) The idle motion, in real time (the library restarts it by the clock). Motion energy = the mean change between
    // pictures 0.25 s apart. With the idle motion it should stay well above the model's own breathing and hair, and stay
    // there past the motion's length (5.15 s), because the library plays it again.
    const energy = async list => {
      const avatar = await open(list)
      try {
        const samples = []
        let last = performance.now(), previous = null, clock = 0
        while (clock < 12.5) {
          await wait(16)
          const now = performance.now(), dt = (now - last) / 1000; last = now; clock += dt
          avatar.draw(dt, 400, 500)
          if (clock >= samples.length * 0.25 + 0.25) {
            const p = pixels(avatar.view)
            if (previous) samples.push(gap(p, previous)); else samples.push(0)
            previous = p
          }
        }
        const mean = (from, to) => { const part = samples.slice(Math.round(from * 4), Math.round(to * 4)); return Math.round(part.reduce((s, v) => s + v, 0) / part.length * 100) / 100 }
        return { animations: avatar.animations, resting: avatar.restingAnimations, early: mean(1, 5), late: mean(6, 12) }
      } finally { avatar.dispose() }
    }
    result.withIdleMotion = await energy(extras)
    result.withoutMotion = await energy({ ...extras, motions: [] })
    // (3) Every expression, by the model's own parameter value (a toggle can change no visible pixel in one pose, so the
    // picture alone cannot show it). The library applies the expression, calls the core model's update, then puts the
    // saved values back, so the value is read as the core update runs. The core model is picked up as it is created.
    const wanted = ${JSON.stringify(wanted)}
    const Core = window.Live2DCubismCore
    const originalFromMoc = Core.Model.fromMoc
    let raw = null
    Core.Model.fromMoc = function (...args) { raw = originalFromMoc.apply(this, args); return raw }
    const avatar = await open({ ...extras, motions: [] })
    Core.Model.fromMoc = originalFromMoc
    try {
      const parameters = raw.parameters
      let watching = -1, seen = 0
      const coreUpdate = raw.update
      raw.update = function (...args) { if (watching >= 0) seen = this.parameters.values[watching]; return coreUpdate.apply(this, args) }
      const table = { total: avatar.expressions.length, targets: wanted.length, namesMatch: wanted.every((w, i) => w.name === avatar.expressions[i]), canMove: 0, moved: 0, restored: 0, unreadable: 0 }
      for (const { name, id } of wanted) {
        const at = parameters.ids.indexOf(id)
        if (at < 0) { table.unreadable++; continue }
        watching = at
        fixed(avatar, 0.2)
        const resting = seen
        if (parameters.maximumValues[at] > resting) table.canMove++
        avatar.setExpression(name)
        await wait(300)
        fixed(avatar, 1)
        if (seen !== resting) table.moved++
        avatar.setExpression('')
        fixed(avatar, 1.5)
        if (Math.abs(seen - resting) < 1e-3) table.restored++
      }
      result.parameterCheck = table
    } finally { avatar.dispose() }
    // The menu entries work: "Automatic" (0) and the idle motion itself (1) both run without error.
    const menu = await open(extras)
    try { await menu.playAnimation(1); await menu.playAnimation(0); result.menuEntries = 'ok' } catch (error) { result.menuEntries = String(error?.message ?? error) } finally { menu.dispose() }
  } catch (error) {
    result.error = String(error?.message ?? error)
  } finally {
    Math.random = realRandom
  }
  return result
})()`
out.direct = await a.ev(direct)

const noise = e => /\[mate\] textures/.test(e)
const errorsOf = c => c.events.filter(e => (e.method === 'Runtime.consoleAPICalled' && e.params.type === 'error') || e.method === 'Runtime.exceptionThrown' || (e.method === 'Log.entryAdded' && e.params.entry.level === 'error'))
  .map(e => e.method === 'Runtime.consoleAPICalled' ? e.params.args.map(x => x.value ?? x.description).join(' ') : e.method === 'Runtime.exceptionThrown' ? (e.params.exceptionDetails.exception?.description ?? e.params.exceptionDetails.text) : e.params.entry.text)
  .filter(text => !noise(text)).slice(0, 6)
out.errorsA = errorsOf(a)
out.errorsB = errorsOf(b)
// Pass or fail, in plain words. Exit code 1 if any check fails.
const d = out.direct
const checks = {
  bothWindowsAskForTheCore: out.beforeCore.every(s => s.install && s.getCore && s.namesModel && s.mentionsLive2dCom && s.actionsDisplay === 'flex'),
  promptStaysReachableInTheSmallestWindow: out.smallest.every(s => s.welcomeHidden && s.buttonsInside && s.toolbarInside),
  getCoreOpensOnlyTheFixedPage: JSON.stringify(out.openedAddresses) === JSON.stringify(['https://www.live2d.com/en/sdk/download/web/']),
  onePickOpensBothWindows: out.afterCore.every(s => s.hasAvatar && !s.install && !s.getCore && s.actionsDisplay === 'none' && s.statusHidden),
  expressionPickerListsEveryFile: [out.pickerA, out.pickerB].every(p => p.expressionPickerShown && p.expressionCount === wanted.length && p.expressionFirst[0] === 'Neutral'),
  animationPickerHasTheIdleMotion: [out.pickerA, out.pickerB].every(p => p.animationPickerShown && p.animations[0] === 'Automatic' && /\(idle\)$/.test(p.animations[1] ?? '')),
  uiChoiceIsSavedByName: out.uiChoice?.sameAsValue === true && !!out.uiChoice.saved,
  unknownModelIdGetsNothing: out.bogusExtras === null,
  runsRepeatExactly: d.noiseFloor?.at2s === 0 && d.noiseFloor?.at4p5s === 0,
  anExpressionChangesThePicture: d.expressionTrials?.some(t => t.shown > 1) === true,
  resetReturnsToTheNeutralPicture: d.expressionTrials?.every(t => t.afterReset <= 0.05) === true,
  everyExpressionMovesItsParameter: d.parameterCheck?.namesMatch === true && d.parameterCheck.moved === d.parameterCheck.canMove && d.parameterCheck.canMove === d.parameterCheck.total && d.parameterCheck.unreadable === 0,
  everyExpressionResets: d.parameterCheck?.restored === d.parameterCheck?.total,
  idleMotionIsTheRestingLoop: JSON.stringify(d.withIdleMotion?.resting) === '[1]' && d.withoutMotion?.resting?.length === 0,
  idleKeepsMovingPastItsLength: d.withIdleMotion?.late > 2 * d.withoutMotion?.late && d.withIdleMotion?.late >= 0.8 * d.withIdleMotion?.early,
  menuEntriesRun: d.menuEntries === 'ok',
  noErrors: !d.error && out.errorsA.length === 0 && out.errorsB.length === 0,
}
out.checks = checks
console.log(JSON.stringify(out, null, 1))
const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([name]) => name)
console.log(failed.length ? 'FAILED: ' + failed.join(', ') : 'ALL ' + Object.keys(checks).length + ' CHECKS PASSED')
stop(); process.exit(failed.length ? 1 : 0)
