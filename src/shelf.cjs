// The avatar gallery: a window listing every remembered model as a rounded-square portrait. People add folders and
// files to it, search it, and drag a portrait out onto the desktop to make that model a character there.
// This file is the main-process side; the page is shelf.html / shelf.js. Nothing here moves, changes or deletes a
// person's model files: "Remove" only forgets an entry, and portraits are this app's own cache.
const { join } = require('node:path')
const { stat, mkdir, writeFile, rm } = require('node:fs/promises')
const { collectModels, galleryItems } = require('./gallery.cjs')
const { describeAdd, describeProgress, kindOf } = require('./model-scan.cjs')
const { mergeIntoLibrary, removeFromLibrary, placeAt, spawnSpot, MAX_LIBRARY } = require('./window-state.cjs')
const { textureRoot, findTextures, readUnityNotes, saveVrm } = require('./convert-model.cjs')
const { createAutoConvert } = require('./auto-convert.cjs')
const { readVrmThumbnail, squareOf } = require('./vrm-thumbnail.cjs')
const { t, tp } = require('./i18n.cjs')

const CHARACTER_SIZE = { width: 330, height: 420 }
const GHOST = 96 // the picture that follows the cursor while a portrait is dragged
const PORTRAIT = 128
const DRAG_LIMIT_MS = 120000 // a drag that never ends (a lost mouse-up) is dropped after this
const SPAWN_GAP_MS = 120 // characters added together open a moment apart, so many at once do not freeze the screen

const isFile = path => stat(path).then(info => info.isFile(), () => false)
const within = (box, point) => point.x >= box.x && point.x < box.x + box.width && point.y >= box.y && point.y < box.y + box.height

// deps: electron { BrowserWindow, ipcMain, dialog, screen, nativeImage }, base, dir (the folder holding this file), icon,
// settings, thumbsDir, thumbName(path), createCharacter({ path, bounds }), previewer, unpack(path, options) (unpack.cjs), cancelUnpack(), log(kind, text),
// locate(parentWindow, missingPath) -> { status: 'found' | 'cancelled' | 'none', path?, notice? } (finds a moved model in a folder the person picks)
function createShelf(deps) {
  const { electron: { BrowserWindow, ipcMain, dialog, screen, nativeImage }, base, dir, icon, settings, thumbsDir, thumbName, createCharacter, previewer, convertedDir = null, unpackedRoot = null, unpack = null, cancelUnpack = () => {}, log = () => {}, locate = null } = deps
  let win = null, ghost = null, ghostTimer = null, drag = null
  let ready = false // the page has asked for its list at least once
  let status = '' // a message for the page, kept until it can be shown
  let embedding = Promise.resolve()
  let refreshTimer = null

  const alive = window => !!window && !window.isDestroyed()
  const library = () => (Array.isArray(settings.get('library')) ? settings.get('library') : []).filter(path => typeof path === 'string' && path)
  // Favourites are kept as their own list of paths, so removing a model from the library never has to touch it.
  const favorites = () => (Array.isArray(settings.get('favorites')) ? settings.get('favorites') : []).filter(path => typeof path === 'string')
  const thumbFile = path => join(thumbsDir, thumbName(path))
  const send = (channel, ...args) => { if (alive(win)) win.webContents.send(channel, ...args) }
  const fromShelf = event => alive(win) && event.sender === win.webContents && String(event.senderFrame?.url ?? '').startsWith(base + '/shelf.html')

  function say(text, busy = false) {
    if (ready && alive(win)) send('shelf-status', text, busy)
    else status = text
  }
  // Changes arrive in bursts (a scan, a run of previews), so the page is told at most a few times a second.
  function refresh() {
    if (refreshTimer || !alive(win)) return
    refreshTimer = setTimeout(() => { refreshTimer = null; send('shelf-changed') }, 250)
  }

  // A VRM file often carries a picture of its own. It is cut square and kept as the portrait, but only where there is
  // none yet; a portrait made by opening the model replaces it later.
  function embedPortraits(paths) {
    const todo = paths.filter(path => kindOf(path) === 'vrm')
    if (!todo.length) return
    embedding = embedding.then(async () => {
      let made = 0
      for (const path of todo) {
        if (!library().includes(path)) continue
        try {
          if (await stat(thumbFile(path)).then(() => true, () => false)) continue
          const bytes = await readVrmThumbnail(path)
          if (!bytes) continue
          const image = nativeImage.createFromBuffer(bytes)
          const { width, height } = image.getSize()
          if (!width || !height) continue
          const { x, y, size } = squareOf(width, height)
          const png = image.crop({ x, y, width: size, height: size }).resize({ width: PORTRAIT, height: PORTRAIT, quality: 'best' }).toPNG()
          await mkdir(thumbsDir, { recursive: true })
          await writeFile(thumbFile(path), png, { flag: 'wx' })
          made++
          refresh()
        } catch {
          // A picture that cannot be read or written is skipped; the tile just has no portrait yet.
        }
        await new Promise(resolve => setImmediate(resolve))
      }
      if (made) refresh()
    }).catch(() => {})
  }

  let converting = false
  // The one conversion, used by the button and by the automatic pass after unpacking (`auto`).
  async function makeReady(path, picks, auto = false) {
    converting = true
    try {
      const root = textureRoot(path, unpackedRoot)
      const textures = await findTextures(root)
      const unity = await readUnityNotes(path, unpackedRoot)
      const clean = {}
      if (picks && typeof picks === 'object') for (const [bone, name] of Object.entries(picks)) if (typeof name === 'string' && name) clean[String(bone).slice(0, 40)] = name.slice(0, 200)
      const result = await previewer.convert({ path, root, textures, picks: clean, unity, auto })
      if (result.needs) return { status: 'needs', missing: result.needs.missing, bones: result.needs.bones }
      if (result.skip) return { status: 'skip' }
      if (!result.bytes) {
        log('convert-failed', `${path}: ${result.error ?? 'no result'}`)
        return { status: 'failed', notice: result.error ? t('This model could not be made ready: {reason}', { reason: result.error }) : t('This model could not be converted.') }
      }
      const out = await saveVrm(convertedDir, path.split(/[\\/]/).pop(), result.bytes)
      const added = await addPaths([out])
      const name = out.split(/[\\/]/).pop()
      const notice = !added.added ? added.notice
        : result.dropped ? t('Made “{name}” ready to use, but some pictures could not be read, so it may look plain.', { name }) : t('Made “{name}” ready to use. It is in the list now.', { name })
      return { status: 'done', path: out, notice }
    } catch (error) {
      log('convert-failed', `${path}: ${error?.stack ?? error}`)
      return { status: 'failed', notice: t('This model could not be converted.') }
    } finally {
      converting = false
    }
  }

  const autoConvert = createAutoConvert({
    unpackedRoot, convertedDir, settings, library, say, log,
    readNotes: path => readUnityNotes(path, unpackedRoot),
    exists: isFile,
    busy: () => converting || !!previewer.state?.().running,
    convert: path => makeReady(path, null, true),
    add: paths => addPaths(paths),
  })

  // Takes what collectModels found into the library (after the models already there) and says what happened.
  async function addModels(found) {
    const merged = mergeIntoLibrary(library(), found.models)
    if (merged.added) settings.update({ library: merged.list })
    const notice = describeAdd({
      found: found.models.length, added: merged.added, skipped: merged.skipped, stopped: found.stopped,
      tooDeep: found.tooDeep, capacity: MAX_LIBRARY, archives: found.archives, folders: found.folders,
      unpacked: found.unpacked, unpackFailures: found.unpackFailures, skippedFiles: found.skippedFiles, cancelled: found.cancelled,
    })
    if (merged.added) {
      refresh()
      embedPortraits(merged.list.slice(-merged.added))
    }
    autoConvert.consider(found.models)
    return { notice, added: merged.added, found: found.models.length }
  }
  // Zip and rar files are unpacked on the way; the status line says which one and how far it is.
  const addPaths = async paths => addModels(await collectModels(paths, { unpack, onProgress: state => say(describeProgress(state), true) }))

  async function listing() {
    const starred = new Set(favorites())
    const items = (await galleryItems(library(), { thumbsDir, thumbName, base })).map((item, order) => ({ ...item, order, favorite: starred.has(item.path) }))
    const canPreview = item => !item.thumb && !item.missing && (item.kind !== 'live2d' || previewer.canDoLive2D())
    const text = status
    status = ''
    ready = true
    return {
      items, capacity: MAX_LIBRARY, previewable: items.filter(canPreview).length,
      live2dWaiting: items.some(item => item.kind === 'live2d' && !item.thumb && !item.missing) && !previewer.canDoLive2D(),
      previews: previewer.state(), status: text,
    }
  }

  async function startPreviews() {
    if (converting) { // both use the one hidden window
      say(t('Another model is being made ready. Wait for it to finish.'))
      return { running: false }
    }
    const items = (await galleryItems(library(), { thumbsDir, thumbName, base })).filter(item => !item.thumb && !item.missing)
    if (!items.length) return { running: false }
    previewer.start(items.map(item => ({ path: item.path, kind: item.kind, name: item.name }))).then(result => {
      const parts = [tp(result.total, 'Made {made} of {n} preview.', 'Made {made} of {n} previews.', { made: result.done - result.failed })]
      if (result.failed) parts.push(tp(result.failed, '{n} could not be made.', '{n} could not be made.'), t('To check one, add it to the desktop.'))
      if (result.skipped) parts.push(tp(result.skipped, '{n} Live2D model was skipped.', '{n} Live2D models were skipped.')) // the note under it says why
      say(parts.join(' '))
    }).catch(error => log('preview-error', error?.stack ?? error))
    return { running: true }
  }

  // Characters made from the gallery's own buttons go beside the gallery window.
  async function spawn(paths) {
    const known = new Set(library())
    const wanted = []
    for (const path of Array.isArray(paths) ? paths : []) {
      if (typeof path === 'string' && known.has(path) && !wanted.includes(path) && await isFile(path)) wanted.push(path)
    }
    const anchor = alive(win) ? win.getBounds() : screen.getPrimaryDisplay().workArea
    const area = screen.getDisplayMatching(anchor).workArea
    wanted.forEach((path, index) => setTimeout(() => createCharacter({ path, bounds: spawnSpot(index, anchor, CHARACTER_SIZE, area) }), index * SPAWN_GAP_MS))
    return wanted.length
  }

  // Marks or unmarks models as favourites. Only models in the library can be marked.
  function setFavorite(paths, on) {
    const known = new Set(library())
    const list = (Array.isArray(paths) ? paths : []).filter(path => known.has(path))
    const next = new Set(favorites().filter(path => known.has(path)))
    for (const path of list) on === true ? next.add(path) : next.delete(path)
    settings.update({ favorites: [...next] })
    refresh()
    return list.length
  }

  function remove(paths) {
    const list = Array.isArray(paths) ? paths.filter(path => typeof path === 'string') : []
    if (!list.length) return 0
    const before = library().length
    for (const path of list) if (library().includes(path)) lastRemoved.add(path)
    settings.update({ library: removeFromLibrary(library(), list) })
    for (const path of list) rm(thumbFile(path), { force: true }).catch(() => {})
    refresh()
    return before - library().length
  }

  // Undo for Remove: only entries removed in this run can come back, so the page cannot add arbitrary paths.
  // Favourites are kept by remove, so a restored entry is still a favourite; its portrait is made again.
  const lastRemoved = new Set()
  function restore(paths) {
    const list = (Array.isArray(paths) ? paths : []).filter(path => lastRemoved.has(path))
    if (!list.length) return 0
    const merged = mergeIntoLibrary(library(), list)
    settings.update({ library: merged.list })
    for (const path of list) lastRemoved.delete(path)
    refresh()
    return merged.added
  }

  // Dragging a portrait out: a small window with the portrait follows the cursor, and where the button is let go a
  // character opens. (A native file drag would copy the model file to the desktop, which is not wanted.)
  function stopDrag() {
    clearInterval(ghostTimer)
    ghostTimer = null
    drag = null
    if (alive(ghost)) ghost.destroy()
    ghost = null
  }

  async function startDrag(path) {
    stopDrag()
    if (!alive(win) || typeof path !== 'string' || !library().includes(path)) return
    const mine = { path, until: Date.now() + DRAG_LIMIT_MS }
    drag = mine
    const [item] = await galleryItems([path], { thumbsDir, thumbName, base })
    if (drag !== mine || !item) return // the button was already let go
    const point = screen.getCursorScreenPoint()
    const made = new BrowserWindow({
      width: GHOST, height: GHOST, x: point.x - GHOST / 2, y: point.y - GHOST / 2, show: false,
      transparent: true, frame: false, focusable: false, skipTaskbar: true, resizable: false, hasShadow: false,
      alwaysOnTop: true, backgroundColor: '#00000000',
      webPreferences: { sandbox: true, contextIsolation: true, spellcheck: false },
    })
    ghost = made
    made.setAlwaysOnTop(true, 'screen-saver')
    made.setIgnoreMouseEvents(true)
    made.webContents.on('will-navigate', event => event.preventDefault())
    made.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    made.once('ready-to-show', () => { if (drag === mine && alive(made)) made.showInactive() })
    made.loadURL(base + '/ghost.html#' + new URLSearchParams({ t: item.thumb ?? '', n: item.name, k: item.kind }).toString())
    ghostTimer = setInterval(() => {
      if (drag !== mine || !alive(made) || Date.now() > mine.until) return stopDrag()
      const cursor = screen.getCursorScreenPoint()
      made.setBounds({ x: Math.round(cursor.x - GHOST / 2), y: Math.round(cursor.y - GHOST / 2), width: GHOST, height: GHOST })
    }, 16)
  }

  async function endDrag(cancelled) {
    const current = drag
    stopDrag()
    if (!current || cancelled === true) return
    const point = screen.getCursorScreenPoint()
    if (alive(win) && within(win.getBounds(), point)) return // let go over the gallery itself: nothing to do
    if (!library().includes(current.path) || !(await isFile(current.path))) return
    createCharacter({ path: current.path, bounds: placeAt(point, CHARACTER_SIZE, screen.getDisplayNearestPoint(point).workArea) })
  }

  // The channel names are the page's; each one is checked to come from the gallery window itself.
  const reply = (channel, fn) => ipcMain.handle(channel, (event, ...args) => {
    if (!fromShelf(event)) throw new Error('Unrecognized sender')
    return fn(...args)
  })
  const hear = (channel, fn) => ipcMain.on(channel, (event, ...args) => { if (fromShelf(event)) fn(...args) })

  reply('shelf-list', listing)
  reply('shelf-add-folder', async () => {
    const result = await dialog.showOpenDialog(win, { title: t('Add folders of avatars'), properties: ['openDirectory', 'multiSelections'] })
    return result.canceled ? null : addPaths(result.filePaths)
  })
  reply('shelf-add-paths', paths => addPaths(paths))
  reply('shelf-favorite', (paths, on) => setFavorite(paths, on))
  reply('shelf-remove', paths => remove(paths))
  reply('shelf-restore', paths => restore(paths))
  reply('shelf-locate', async path => {
    if (!locate || typeof path !== 'string' || !library().includes(path)) return { status: 'none', notice: t('That model is no longer in the list.') }
    const result = await locate(win, path)
    if (result.status === 'found') refresh()
    return result
  })
  // Turns an FBX or plain GLB in the list into a VRM (written into the app's own folder) and adds it. `picks` are the person's own bone
  // choices after a first try said which bones it could not match. -> { status: 'done' | 'needs' | 'failed', ... }
  reply('shelf-convert', async (path, picks) => {
    if (typeof path !== 'string' || !library().includes(path) || !/\.(fbx|glb|gltf|pmx)$/i.test(path)) return { status: 'failed', notice: t('Only an FBX, GLB or PMX model in the list can be made ready to use.') }
    if (!convertedDir) return { status: 'failed', notice: t('This model could not be converted.') }
    if (converting) return { status: 'failed', notice: t('Another model is being made ready. Wait for it to finish.') }
    return makeReady(path, picks)
  })
  reply('shelf-spawn', paths => spawn(paths))
  reply('shelf-previews-start', startPreviews)
  reply('shelf-previews-stop', () => { previewer.stop() })
  reply('shelf-unpack-cancel', () => { cancelUnpack() })
  hear('shelf-drag-start', path => { startDrag(path).catch(error => log('shelf-drag', error?.stack ?? error)) })
  hear('shelf-drag-end', cancelled => { endDrag(cancelled).catch(error => log('shelf-drag', error?.stack ?? error)) })

  function open() {
    if (alive(win)) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
      return
    }
    ready = false
    const created = new BrowserWindow({
      width: 780, height: 600, minWidth: 440, minHeight: 500, show: false, title: t('Avatar gallery'), icon,
      backgroundColor: '#0f1a17', autoHideMenuBar: true,
      webPreferences: { preload: join(dir, 'shelf-preload.cjs'), sandbox: true, contextIsolation: true, spellcheck: false },
    })
    win = created
    created.setMenuBarVisibility(false)
    created.once('ready-to-show', () => created.show())
    created.webContents.on('will-navigate', event => event.preventDefault())
    created.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    created.webContents.on('did-fail-load', (_event, code, description) => { if (code !== -3) log('load-failed', `gallery: ${description} (${code})`) })
    created.webContents.on('render-process-gone', (_event, details) => log('renderer-gone', `gallery: ${details?.reason ?? 'unknown'}`))
    created.on('closed', () => {
      if (win === created) win = null
      stopDrag()
      previewer.stop()
    })
    created.loadURL(base + '/shelf.html')
  }

  function closeAll() {
    stopDrag()
    previewer.closeAll()
    if (alive(win)) win.destroy()
    win = null
  }

  return {
    open, refresh, closeAll, addModels, say,
    progress: state => send('shelf-previews', state),
    isOpen: () => alive(win), webContentsId: () => (alive(win) ? win.webContents.id : null),
  }
}

module.exports = { createShelf }
