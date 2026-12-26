// Makes gallery portraits for models that have none, by opening each one in a hidden window, one at a time, at low
// quality. It only runs when the person asks (the gallery's "Make previews"), because it loads every model once.
// A model that hangs, crashes or draws nothing is skipped and counted; the hidden window is then made again, so one bad
// file cannot stop the rest. The portrait is written to the same cache the library uses and is never written over.
const { join } = require('node:path')
const { mkdir, writeFile } = require('node:fs/promises')
const { randomUUID } = require('node:crypto')

const TIMEOUT_MS = 30000
const READY_MS = 15000
const MAX_PNG_CHARS = 400000
const MAX_VRM_BYTES = 400 * 1024 * 1024
const CONVERT_MS = 120000 // a big model with big textures takes a while to read and write

// deps: electron { BrowserWindow, ipcMain }, base, dir (the folder holding this file), registerAsset, releaseAsset,
// hasCore() (whether Live2D can be opened), thumbsDir, thumbFile(path), onProgress(state), onPortrait(), log(kind, text)
function createPreviewer(deps) {
  const { electron: { BrowserWindow, ipcMain }, base, dir, registerAsset, releaseAsset, hasCore, thumbsDir, thumbFile, onProgress, onPortrait, log = () => {} } = deps
  let win = null, running = false, stopped = false, readyResolve = null
  let state = { running: false, done: 0, total: 0, failed: 0, skipped: 0, name: '' }
  const waiting = new Map() // job token -> function that takes the page's answer

  const alive = () => win && !win.isDestroyed()
  const publish = () => onProgress({ ...state })
  const fromPage = event => alive() && event.sender === win.webContents && String(event.senderFrame?.url ?? '').startsWith(base + '/preview.html')

  ipcMain.handle('preview-ready', event => {
    if (!fromPage(event)) throw new Error('Unrecognized sender')
    readyResolve?.()
    readyResolve = null
  })
  ipcMain.handle('preview-result', (event, token, dataUrl, error) => {
    if (!fromPage(event)) throw new Error('Unrecognized sender')
    waiting.get(token)?.({ dataUrl: typeof dataUrl === 'string' ? dataUrl : null, error: typeof error === 'string' ? error : null })
  })

  // The converted file comes back as bytes (or says which bones it could not match, or what went wrong).
  ipcMain.handle('preview-converted', (event, token, answer) => {
    if (!fromPage(event)) throw new Error('Unrecognized sender')
    const ok = answer && typeof answer === 'object'
    const bytes = ok && answer.bytes instanceof ArrayBuffer && answer.bytes.byteLength <= MAX_VRM_BYTES ? Buffer.from(answer.bytes) : null
    const needs = ok && answer.needs && Array.isArray(answer.needs.missing) && Array.isArray(answer.needs.bones)
      ? { missing: answer.needs.missing.slice(0, 40).map(String), bones: answer.needs.bones.slice(0, 600).map(String) } : null
    waiting.get(token)?.({ bytes, needs, skip: ok && answer.skip === true, dropped: ok && Number.isInteger(answer.dropped) ? Math.min(answer.dropped, 9999) : 0, error: ok && typeof answer.error === 'string' ? answer.error.slice(0, 200) : null })
  })

  // Every job waiting for an answer gets this one instead (the window went away, or the person pressed Stop).
  const answerAll = answer => { for (const settle of [...waiting.values()]) settle(answer) }

  function closeWindow() {
    const old = win
    win = null
    readyResolve = null
    if (old && !old.isDestroyed()) old.destroy()
  }

  function openWindow() {
    return new Promise((resolve, reject) => {
      const created = new BrowserWindow({
        show: false, width: 330, height: 420,
        webPreferences: { preload: join(dir, 'preview-preload.cjs'), sandbox: true, contextIsolation: true, spellcheck: false, backgroundThrottling: false },
      })
      win = created
      created.webContents.on('will-navigate', event => event.preventDefault())
      created.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      created.webContents.on('render-process-gone', () => {
        log('preview-gone', 'the hidden preview page crashed')
        answerAll({ dataUrl: null, error: 'The preview window crashed.', lost: true })
      })
      const timer = setTimeout(() => reject(new Error('The preview window did not start.')), READY_MS)
      readyResolve = () => { clearTimeout(timer); resolve() }
      created.loadURL(base + '/preview.html').catch(error => { clearTimeout(timer); reject(error) })
    })
  }

  async function portraitFor(item) {
    const pseudo = { ids: new Set() }
    const token = randomUUID()
    let asset, timer
    try {
      asset = await registerAsset(pseudo, item.path, false)
      const answer = new Promise(resolve => waiting.set(token, resolve))
      const late = new Promise(resolve => { timer = setTimeout(() => resolve({ dataUrl: null, error: 'Took too long.', lost: true }), TIMEOUT_MS) })
      win.webContents.send('preview-load', { token, url: asset.url, name: asset.name, kind: item.kind })
      return await Promise.race([answer, late])
    } finally {
      clearTimeout(timer)
      waiting.delete(token)
      if (asset) releaseAsset(pseudo, asset.id)
    }
  }

  // Makes a VRM out of an FBX model in the hidden window. `root` is the folder the model's textures may be in and `textures`
  // maps a lower-case file name to its path under that folder. `picks` are the person's own bone choices (VRM bone -> bone name).
  // -> { bytes } | { needs: { missing, bones } } | { error }
  async function convert({ path, root, textures, picks, unity = null, auto = false }) {
    if (running) return { error: 'Busy making previews.' }
    const pseudo = { ids: new Set() }
    const token = randomUUID()
    let asset, timer
    try {
      if (!alive()) await openWindow()
      asset = await registerAsset(pseudo, path, false, root)
      const answer = new Promise(resolve => waiting.set(token, resolve))
      const late = new Promise(resolve => { timer = setTimeout(() => resolve({ error: 'Took too long.' }), CONVERT_MS) })
      win.webContents.send('preview-load', { token, mode: 'convert', url: asset.url, name: asset.name, dirUrl: asset.dirUrl, textures, picks, unity, auto })
      return await Promise.race([answer, late])
    } catch (error) {
      return { error: String(error?.message ?? error).slice(0, 200) }
    } finally {
      clearTimeout(timer)
      waiting.delete(token)
      if (asset) releaseAsset(pseudo, asset.id)
      closeWindow() // the converted model's memory goes with the window
    }
  }

  // Writes the picture only if it is a small PNG and no portrait exists yet. True if one was written.
  async function save(path, dataUrl) {
    const match = typeof dataUrl === 'string' && dataUrl.length < MAX_PNG_CHARS && /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl)
    if (!match) return false
    await mkdir(thumbsDir, { recursive: true })
    try {
      await writeFile(thumbFile(path), Buffer.from(match[1], 'base64'), { flag: 'wx' })
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
    }
    return true
  }

  // items: [{ path, kind, name }] of models that have no portrait. Resolves when all are done or Stop was pressed.
  async function start(items) {
    if (running) return { ...state }
    running = true
    stopped = false
    const queue = (Array.isArray(items) ? items : []).filter(item => item.kind !== 'live2d' || hasCore())
    state = { running: true, done: 0, total: queue.length, failed: 0, skipped: (Array.isArray(items) ? items.length : 0) - queue.length, name: '' }
    publish()
    try {
      for (const item of queue) {
        if (stopped) break
        state.name = item.name
        publish()
        try {
          if (!alive()) await openWindow()
          const answer = await portraitFor(item)
          if (stopped) break
          if (answer.dataUrl && await save(item.path, answer.dataUrl)) onPortrait()
          else {
            state.failed++
            if (answer.error) log('preview-skipped', `${item.name}: ${answer.error}`)
          }
          if (answer.lost) closeWindow() // the page may be stuck, so the next model gets a fresh one
        } catch (error) {
          state.failed++
          log('preview-failed', `${item.name}: ${error?.message ?? error}`)
          closeWindow()
        }
        state.done++
      }
    } finally {
      closeWindow()
      running = false
      state = { ...state, running: false, name: '' }
      publish()
      onPortrait()
    }
    return { ...state }
  }

  function stop() {
    if (!running) return
    stopped = true
    answerAll({ dataUrl: null, error: null })
  }

  return {
    start, stop, convert,
    state: () => ({ ...state }),
    canDoLive2D: () => !!hasCore(),
    closeAll() { stop(); closeWindow() },
  }
}

module.exports = { createPreviewer }
