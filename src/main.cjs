const { app, BrowserWindow, Tray, Menu, Notification, dialog, clipboard, ipcMain, protocol, net, nativeImage, globalShortcut, screen, shell, powerMonitor, safeStorage } = require('electron')
const { join, dirname, basename, resolve, relative, isAbsolute, sep, extname } = require('node:path')
const { readFile, realpath, stat, mkdir, writeFile, rm, rename } = require('node:fs/promises')
const { existsSync } = require('node:fs')
const { execFile } = require('node:child_process')
const { assetResponse } = require('./asset-response.cjs')
const { pathToFileURL } = require('node:url')
const { randomUUID, createHash } = require('node:crypto')
const os = require('node:os')
const { DETAIL_ORDER, DETAIL_LABELS, DEFAULT_DETAIL, normalizeDetail, detailSettings } = require('./detail.cjs')
const { QUALITY_ORDER, QUALITY_LABELS, DEFAULT_QUALITY, normalizeQuality, qualitySettings } = require('./quality.cjs')
const { normalizeEdgeSnap, snapBounds } = require('./snap.cjs')
const { HOTKEY_ACTIONS, HOTKEY_ACTION_LABELS, DEFAULT_HOTKEYS, hotkeyLabel, normalizeHotkeys, canChooseHotkey, hotkeyMenu } = require('./hotkeys.cjs')
const { memoryNotice } = require('./memory.cjs')
const { createVRoidPack } = require('./vroid-pack.cjs')
const { createAnimationLibrary } = require('./animation-library.cjs')
const { createShapeweldMotions } = require('./shapeweld-motions.cjs')
const { createSettings } = require('./settings.cjs')
const { createErrorLog, createCrashGate, crashNotice, consoleError } = require('./error-log.cjs')
const { scanModelFolder } = require('./model-folder.cjs')
const reminders = require('./reminders.cjs')
const { windowTitle } = require('./character-name.cjs')
const i18n = require('./i18n.cjs')
const { t, tp, T } = i18n
const { CLICK_AREAS, CLICK_AREA_LABELS, normalizeClickArea, clickAreaAvailable, sanitizeRects } = require('./click-area.cjs')
const { menuTemplate } = require('./context-menu.cjs')
const { DEFAULT_LIFELIKE, IDLE_MOVES, IDLE_MOVE_LABELS, normalizeLifelike, normalizeIdleMoves } = require('./life-settings.cjs')
const { DEFAULT_DANCE, normalizeDance, danceMenu } = require('./dance-settings.cjs')
const workMates = require('./work-mate.cjs')
const { createHub } = require('./work-hub.cjs')
const { createPanel } = require('./panel.cjs')
const { createApps } = require('./apps.cjs')
const { parseArgs } = require('./links.cjs')
const { createShelf } = require('./shelf.cjs')
const { createPreviewer } = require('./previewer.cjs')
const { collectModels } = require('./gallery.cjs')
const { isArchive, describeProgress } = require('./model-scan.cjs')
const { createUnpacker } = require('./unpack.cjs')
const { readGlbJson, describeVrmMeta, describeVrmParts, aboutDialog } = require('./vrm-meta.cjs')
const { readParts, writeParts, moveParts } = require('./part-choices.cjs')
const { readLighting, writeLighting } = require('./lighting.cjs')
const { locateIn, relocateInList, relocateCharacters, describeNotFound } = require('./relocate.cjs')
const { createAutoUpdate, createUpdater, installedCopy, markStarted, moveStartEntry, PAGE: RELEASES_PAGE } = require('./updater.cjs')
const {
  addToLibrary, removeFromLibrary, normalizeZoom, normalizePrefs, mergePrefs, SETTINGS_VERSION,
  restoreBounds, savedCharacters, charactersToSave, placeBeside,
} = require('./window-state.cjs')

// The app was called Mate Lite before it became Work Mate. Keep saving to the old data folder so nothing saved is lost; the probes'
// --user-data-dir switch still wins.
if (!app.commandLine.hasSwitch('user-data-dir')) app.setPath('userData', join(app.getPath('appData'), 'Mate Lite'))
// A second launch would fight the first over the tray icon and the global shortcut.
const primaryInstance = app.requestSingleInstanceLock()
if (!primaryInstance) app.quit()
// The app only talks to its own mate:// protocol and local files, so skip Chromium's automatic proxy discovery.
app.commandLine.appendSwitch('no-proxy-server')

protocol.registerSchemesAsPrivileged([
  { scheme: 'mate', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
])

const dist = join(__dirname, '..', 'dist')
const base = 'mate://app'
const assets = new Map()
const avatarPaths = new Map()
const CORE_PAGE = 'https://www.live2d.com/en/sdk/download/web/'
const minSize = { minWidth: 290, minHeight: 300 }
let settings, thumbsDir
let shelf = null // the avatar gallery window (see shelf.cjs), made at start-up
let unpacker = null // unpacks the zip and rar files a person adds (see unpack.cjs), made at start-up
const thumbName = path => createHash('sha1').update(path).digest('hex') + '.png'
let onStarted = null // run once, when the first window's page reports that it is up (see startUpdates)
let autoUpdate = null // checks GitHub for a newer Work Mate (see updater.cjs); packaged builds only
let tray, ignoreMouse = false, pinned = true, shortcutReady = false, coreScript, quitting = false, hiddenAll = false
// Which part of a character window catches the mouse (see click-area.cjs); the same for every window.
let clickArea = 'window'
// Idle life (see life-settings.cjs): blinking and looking around, and minutes between random moves (0 is off).
let lifelike = DEFAULT_LIFELIKE, idleMoves = 0
let reminderSound = reminders.DEFAULT_REMINDER_SOUND
let hourlyChime = false
// Work Mate (see work-mate.cjs): the character notices when you are away and suggests breaks. `workMateState` is the clock's memory.
let hub = null, workPanel = null
let workMate = workMates.DEFAULT_WORK_MATE, workMateState = workMates.createWorkMate(), systemLocked = false
let languageSetting = 'auto' // 'auto' follows the system; otherwise a code from i18n.LANGUAGES
// Dances (see dance-settings.cjs): speed, playlist, loops and music for the user's own animation clips; the same for every window.
let dance = DEFAULT_DANCE
// Rendering quality (see quality.cjs): low, normal or high; the same for every window.
let quality = DEFAULT_QUALITY
let detail = DEFAULT_DETAIL // how many of a 3D model's triangles are kept (see detail.cjs); the same for every window
const renderSettings = () => ({ ...qualitySettings(quality), ...detailSettings(detail) })
// Edge snap (see snap.cjs): a dragged window jumps onto a close screen edge. Off until the user turns it on; the same for every window.
let edgeSnap = false
// Global shortcuts (see hotkeys.cjs). `hotkeys` is what is in use, which can differ from what was saved if another program
// held a saved key at start-up. `registered` is what the system accepted for each action. A start-up fallback is told once.
let hotkeys = DEFAULT_HOTKEYS
const registered = { clickThrough: null, hideAll: null }
let hotkeyNotice = null
// userData/logs/error.log: crashes, hangs and errors (see error-log.cjs). Null until the app is ready; logging before then is skipped.
let errorLog = null
const logError = (kind, detail) => { errorLog?.write(kind, detail) }
// One record per character window, keyed by its webContents id: { win, path, startPath, autoPick, zoom, prefs, ids, timer, drag }.
// There is no cap on how many characters can be open.
const characters = new Map()

function inside(root, file) {
  const path = relative(root, file)
  return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path)
}

const windows = () => [...characters.values()].map(record => record.win)

function setClickThrough(value) {
  ignoreMouse = value
  settings?.update({ clickThrough: value })
  for (const [, record] of characters) {
    const win = record.win
    win.setIgnoreMouseEvents(ignoreMouse)
    if (ignoreMouse) clearShape(record)
    win.webContents.send('click-through-changed', ignoreMouse)
    if (ignoreMouse) win.blur()
  }
  updateTray()
}

// Something can bring a hidden or click-through window back: the tray icon (not on Linux) or the global shortcut.
const canRecover = () => shortcutReady || (!!tray && process.platform !== 'linux')

// One character can be hidden from its right-click menu, so "hidden" is not only the hide-all state.
const anyHidden = () => hiddenAll || windows().some(win => !win.isDestroyed() && !win.isVisible() && !win.isMinimized())
const toggleHidden = () => (anyHidden() ? showAll() : hideAll())

function showAll() {
  hiddenAll = false
  for (const win of windows()) {
    if (win.isMinimized()) win.restore()
    win.show()
  }
  windows().at(-1)?.focus()
  updateTray()
}

// Hidden windows report document.hidden, so each renderer stops drawing until they are shown again.
function hideAll() {
  hiddenAll = true
  for (const win of windows()) win.hide()
  updateTray()
}

// One short message in the status line of the character in front (else the first one).
function announce(text) {
  const speaker = characters.get(reminderSpeaker()) ?? [...characters.values()][0]
  if (speaker && !speaker.win.isDestroyed()) speaker.win.webContents.send('notice', text)
}

const hotkeyHandlers = { clickThrough: () => setClickThrough(!ignoreMouse), hideAll: toggleHidden }

// Gives an action a new shortcut (null: none). The new key is registered first and the old one let go only once that
// worked, so a key another program holds changes nothing and an action is never left without a shortcut by a failed change.
// `shortcutReady` follows click-through: it is what lets the app keep click-through across a restart (see canRecover).
function bindHotkey(action, accelerator) {
  if (accelerator === registered[action]) return true
  if (accelerator !== null) {
    let ok = false
    try { ok = globalShortcut.register(accelerator, hotkeyHandlers[action]) } catch { /* some desktop sessions have no global shortcuts */ }
    if (!ok) return false
  }
  if (registered[action]) globalShortcut.unregister(registered[action])
  registered[action] = accelerator
  shortcutReady = registered.clickThrough !== null
  return true
}

function setHotkey(action, value) {
  if (!canChooseHotkey(hotkeys, action, value)) return hotkeys
  // Picking the key that is already ticked still saves it: after a start-up fallback the ticked key is not the saved one.
  if (!bindHotkey(action, value)) {
    const label = t(HOTKEY_ACTION_LABELS[action])
    announce(registered[action]
      ? t('{key} is used by another program. {action} keeps {current}.', { key: hotkeyLabel(value), action: label, current: hotkeyLabel(registered[action]) })
      : t('{key} is used by another program. {action} has no shortcut.', { key: hotkeyLabel(value), action: label }))
    return hotkeys
  }
  hotkeys = { ...hotkeys, [action]: value }
  settings?.update({ hotkeys })
  updateTray()
  return hotkeys
}

// At start-up: each action gets its saved key; if another program holds it, the default; if that is held too, none for this run
// (the saved choice stays in the menu, and picking it again tries again). A fallback is told once, in the first window.
function registerSavedHotkeys(saved) {
  const wanted = normalizeHotkeys(saved)
  const notes = []
  hotkeys = { ...wanted }
  for (const action of HOTKEY_ACTIONS) {
    const other = HOTKEY_ACTIONS.find(name => name !== action)
    const candidates = [wanted[action]]
    if (wanted[action] !== null && wanted[action] !== DEFAULT_HOTKEYS[action] && DEFAULT_HOTKEYS[action] !== wanted[other]) candidates.push(DEFAULT_HOTKEYS[action])
    const key = candidates.find(candidate => bindHotkey(action, candidate))
    if (key === wanted[action]) continue
    const label = t(HOTKEY_ACTION_LABELS[action])
    if (key === undefined) notes.push(t('{action}: {key} is used by another program, so it has no shortcut. Pick another in Hotkeys.', { action: label, key: hotkeyLabel(wanted[action]) }))
    else notes.push(t('{action}: {key} is used by another program, so it uses {fallback} for now.', { action: label, key: hotkeyLabel(wanted[action]), fallback: hotkeyLabel(key) }))
    if (key !== undefined) hotkeys[action] = key
  }
  hotkeyNotice = notes.join(' ') || null
}

function setClickArea(value) {
  const area = normalizeClickArea(value)
  if (!clickAreaAvailable(area, canRecover())) return clickArea
  clickArea = area
  settings?.update({ clickArea })
  for (const [, record] of characters) {
    if (clickArea === 'window') clearShape(record)
    record.win.webContents.send('click-area-changed', clickArea)
  }
  updateTray()
  return clickArea
}

function setLifelike(value) {
  lifelike = normalizeLifelike(value)
  settings?.update({ lifelike })
  for (const win of windows()) win.webContents.send('lifelike-changed', lifelike)
  updateTray()
  return lifelike
}

// The one character that speaks a reminder: the focused one, else the first visible one (see reminders.pickSpeaker).
function reminderSpeaker() {
  return reminders.pickSpeaker([...characters].filter(([, record]) => !record.win.isDestroyed()).map(([id, record]) => ({
    id, visible: record.win.isVisible() && !record.win.isMinimized(), focused: record.win.isFocused(),
  })))
}

// The window title follows the model, so the taskbar and Alt+Tab tell several characters apart.
function titleWindow(record) {
  if (record.win && !record.win.isDestroyed()) record.win.setTitle(windowTitle(record.path))
}

function setHourlyChime(value) {
  hourlyChime = reminders.normalizeHourlyChime(value)
  settings?.update({ hourlyChime })
  updateTray()
  return hourlyChime
}

function setReminderSound(value) {
  reminderSound = reminders.normalizeReminderSound(value)
  settings?.update({ reminderSound })
  // Turning it on plays the chime once, from the speaking window only, so the person hears what they chose.
  const speaker = reminderSound ? characters.get(reminderSpeaker()) : null
  if (speaker && !speaker.win.isDestroyed()) speaker.win.webContents.send('chime-preview')
  updateTray()
  return reminderSound
}

// `patch` holds only the settings that change, so two windows changing different settings do not undo each other.
function setDance(patch) {
  dance = normalizeDance({ ...dance, ...(patch && typeof patch === 'object' ? patch : {}) })
  settings?.update({ dance })
  for (const win of windows()) win.webContents.send('dance-changed', dance)
  updateTray()
  return dance
}

// Says one Work Mate moment through the one character that speaks (the same one that speaks reminders).
function workMateSay(kind) {
  if (hub) { hub.emit(kind).catch(error => logError('work-mate-say', error?.message ?? error)); return }
  sendWorkMate({ kind, text: workMates.workMateLine(kind), voice: workMate.voice })
}

// Hands one finished moment (text, and AI voice bytes when there are some) to the character that speaks.
function sendWorkMate(payload) {
  const record = characters.get(reminderSpeaker())
  if (record && !record.win.isDestroyed()) record.win.webContents.send('work-mate', payload)
}

function openWorkPanel(tab) { workPanel?.open(typeof tab === 'string' ? tab : undefined) }

// Tells every character how Work Mate wants to look: bubble text size, and dimmed while a focus timer runs or Do not disturb is on.
let lastWorkConfig = ''
function workConfig() { return { scale: hub?.textSize() ?? 'normal', dim: !!hub && !!workMate.on && hub.quietNow() } }
function pushWorkConfig() {
  const config = workConfig(), key = JSON.stringify(config)
  if (key === lastWorkConfig) return
  lastWorkConfig = key
  for (const win of windows()) if (!win.isDestroyed()) win.webContents.send('work-config', config)
}

function setWorkMate(patch) {
  const wasOn = workMate.on
  workMate = workMates.normalizeWorkMate({ ...workMate, ...(patch && typeof patch === 'object' ? patch : {}) })
  settings?.update({ workMate })
  pushWorkConfig()
  if (workMate.on && !wasOn) {
    workMateState = workMates.createWorkMate() // a fresh stretch of work starts now
    workMateSay('hello')
  }
  updateTray()
  return workMate
}

// Asks Windows how long since the last key or mouse move (nothing is hooked or recorded) and lets the state machine decide.
function workMateTick() {
  if (systemLocked) { hub?.tick(0, Date.now(), { on: false, locked: true }); return }
  const idle = powerMonitor.getSystemIdleTime(), at = Date.now()
  // The hub runs the focus timer and nudges even when Work Mate itself is off; it says whether comments should stay quiet.
  const quiet = hub ? hub.tick(idle, at, { on: workMate.on, locked: false }) : false
  pushWorkConfig()
  if (!workMate.on) return
  for (const kind of workMateState.tick(idle, at, workMate)) if (!quiet) workMateSay(kind)
}

function setIdleMoves(value) {
  idleMoves = normalizeIdleMoves(value)
  settings?.update({ idleMoves })
  for (const win of windows()) win.webContents.send('idle-moves-changed', idleMoves)
  updateTray()
  return idleMoves
}

// Windows hear about a new level one after another, so several characters do not all load again in the same moment.
const QUALITY_STAGGER_MS = 400
function sendRender() {
  windows().forEach((win, index) => setTimeout(() => {
    if (!win.isDestroyed()) win.webContents.send('quality-changed', renderSettings())
  }, index * QUALITY_STAGGER_MS))
}
function setQuality(value) {
  const level = normalizeQuality(value)
  if (level === quality) return quality
  quality = level
  settings?.update({ quality })
  sendRender()
  updateTray()
  return quality
}
// A change of detail loads every 3D model again, the same way a change of quality does.
function setDetail(value) {
  const level = normalizeDetail(value)
  if (level === detail) return detail
  detail = level
  settings?.update({ detail })
  sendRender()
  updateTray()
  return detail
}

function setEdgeSnap(value) {
  const next = normalizeEdgeSnap(value)
  if (next === edgeSnap) return edgeSnap
  edgeSnap = next
  settings?.update({ edgeSnap })
  updateTray()
  return edgeSnap
}

// Puts the switches in the menus back to how a fresh install has them. Characters, the library, reminders, shortcuts and
// each character's own look (size, opacity, animation) are not touched, so nothing the person built is lost.
async function resetSettings() {
  const { response } = await dialog.showMessageBox({
    type: 'question', buttons: [t('Reset settings'), t('Cancel')], defaultId: 1, cancelId: 1, noLink: true,
    title: t('Reset settings'), message: t('Reset menu settings to their defaults?'),
    detail: t('This resets Blink and look around, Random moves, Dance, Click area, Quality, Snap to screen edges, Reminder sound and Hourly chime. Your characters, library, reminders and shortcuts are kept.'),
  })
  if (response !== 0) return false
  setLifelike(DEFAULT_LIFELIKE)
  setIdleMoves(0)
  setDance(DEFAULT_DANCE)
  setClickArea('window')
  setQuality(DEFAULT_QUALITY)
  setDetail(DEFAULT_DETAIL)
  setEdgeSnap(false)
  setHourlyChime(false)
  reminderSound = reminders.DEFAULT_REMINDER_SOUND // set directly: switching it on would play the preview chime
  settings?.update({ reminderSound })
  updateTray()
  return true
}

// The language in use: MATE_LANG (for testing) wins, then the saved choice, then the system's.
function applyLanguage() {
  return i18n.setLanguage(i18n.resolveLanguage(process.env.MATE_LANG || languageSetting, app.getLocale()))
}
ipcMain.on('get-lang', event => { event.returnValue = i18n.language() })

// Pages read their language once at load, so every page of the app reloads to pick up the new one.
function setLanguageSetting(value) {
  languageSetting = i18n.normalizeLanguage(value)
  settings?.update({ language: languageSetting })
  applyLanguage()
  updateTray()
  for (const record of characters.values()) titleWindow(record)
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed() && win.webContents.getURL().startsWith('mate://')) win.webContents.reload()
  return languageSetting
}

function updateTray() {
  tray?.setContextMenu(Menu.buildFromTemplate([
    { label: 'Work Mate ' + app.getVersion(), enabled: false },
    { label: anyHidden() ? t('Show all') : t('Hide all'), click: toggleHidden },
    { label: t('Show controls'), click: () => { setClickThrough(false); showAll() } },
    { label: t('Show avatar gallery'), click: () => shelf?.open() },
    { label: t('Click-through'), type: 'checkbox', checked: ignoreMouse, click: item => setClickThrough(item.checked) },
    { label: t('Click area'), submenu: CLICK_AREAS.map(area => ({
      label: t(CLICK_AREA_LABELS[area]), type: 'radio', checked: area === clickArea,
      enabled: clickAreaAvailable(area, canRecover()), click: () => setClickArea(area),
    })) },
    { label: t('Snap to screen edges'), type: 'checkbox', checked: edgeSnap, click: () => setEdgeSnap(!edgeSnap) },
    { label: t('Hotkeys'), submenu: hotkeyMenu(hotkeys, setHotkey) },
    { label: t('Blink and look around'), type: 'checkbox', checked: lifelike, click: () => setLifelike(!lifelike) },
    { label: t('Random moves'), submenu: IDLE_MOVES.map(minutes => ({
      label: t(IDLE_MOVE_LABELS[minutes]), type: 'radio', checked: minutes === idleMoves, click: () => setIdleMoves(minutes),
    })) },
    { label: t('Work Mate'), submenu: workMates.workMateMenu(workMate, setWorkMate, openWorkPanel) },
    { label: t('Quality'), submenu: QUALITY_ORDER.map(level => ({
      label: t(QUALITY_LABELS[level]), type: 'radio', checked: level === quality, click: () => setQuality(level),
    })) },
    { label: t('Model detail'), submenu: DETAIL_ORDER.map(level => ({
      label: t(DETAIL_LABELS[level]), type: 'radio', checked: level === detail, click: () => setDetail(level),
    })) },
    { label: t('Dance'), submenu: danceMenu(dance, setDance) },
    { label: t('Reminder sound'), type: 'checkbox', checked: reminderSound, click: () => setReminderSound(!reminderSound) },
    { label: t('Hourly chime'), type: 'checkbox', checked: hourlyChime, click: () => setHourlyChime(!hourlyChime) },
    { label: t('Always on top'), type: 'checkbox', checked: pinned, click: item => {
      pinned = item.checked
      settings.update({ pinned })
      for (const win of windows()) win.setAlwaysOnTop(pinned)
    } },
    { label: t('Save screenshot'), click: () => { for (const win of windows()) win.webContents.send('take-screenshot') } },
    { label: t('Show error log'), click: showErrorLog },
    ...(app.isPackaged ? [{
      label: t('Start with Windows'), type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin,
      click: item => app.setLoginItemSettings({ openAtLogin: item.checked }),
    }] : []),
    ...(autoUpdate?.menu() ?? []),
    { type: 'separator' },
    { label: t('Language'), submenu: i18n.languageMenu(languageSetting, setLanguageSetting) },
    { label: t('Reset settings…'), click: () => resetSettings() },
    { label: t('Quit Work Mate'), click: () => app.quit() },
  ]))
}

// Opens the folder holding the error log with the file selected (or the folder alone if nothing was ever logged).
function showErrorLog() {
  if (!errorLog) return
  if (existsSync(errorLog.file)) shell.showItemInFolder(errorLog.file)
  else shell.openPath(dirname(errorLog.file))
}

// Handlers receive the calling character's record first, so each window only touches its own state.
function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    const record = characters.get(event.sender.id)
    if (!record || event.senderFrame?.url !== base + '/index.html') throw new Error('Unrecognized sender')
    return fn(record, ...args)
  })
}

// Messages the page sends without waiting for an answer (shape updates, window drags). Same sender check as
// handle(); a message from anywhere else is dropped.
function listen(channel, fn) {
  ipcMain.on(channel, (event, ...args) => {
    const record = characters.get(event.sender.id)
    if (!record || event.senderFrame?.url !== base + '/index.html') return
    fn(record, ...args)
  })
}

// An unshaped window catches clicks everywhere. A shape set by the page is dropped whenever the page
// cannot be trusted to refresh it (a crash or a reload), so a character is never left invisible and unclickable.
function clearShape(record) {
  if (!record.win.isDestroyed() && typeof record.win.setShape === 'function') record.win.setShape([])
}

const MAX_DRAG = 100000
function moveDrag(record, dx, dy) {
  const start = record.drag
  if (!start || record.win.isDestroyed() || ![dx, dy].every(Number.isFinite)) return
  if (Math.abs(dx) > MAX_DRAG || Math.abs(dy) > MAX_DRAG) return
  // Position only: setting the remembered size too keeps a fractional display scale from growing the window.
  let x = Math.round(start.x + dx), y = Math.round(start.y + dy)
  if (edgeSnap) ({ x, y } = snapDragged({ x, y, width: start.width, height: start.height }))
  record.win.setBounds({ x, y, width: start.width, height: start.height })
}

// Where the window lands when the edge-snap setting is on: onto an edge of the work area of the display it is mostly
// on, unless that edge is a seam with another display. Only display geometry is read, nothing about other programs.
function snapDragged(bounds) {
  const here = screen.getDisplayMatching(bounds)
  const others = screen.getAllDisplays().filter(display => display.id !== here.id).map(display => display.workArea)
  return snapBounds(bounds, here.workArea, others)
}

// `root` (optional) is a folder holding the file: the page may then also read the files beside it in sub-folders
// (the converter uses this to find an FBX's textures in a Unity package's own folders).
async function registerAsset(record, file, isAvatar, root = null) {
  const path = await realpath(file)
  const id = randomUUID()
  const name = basename(path)
  const top = root ? await realpath(root) : dirname(path)
  if (!inside(top, path)) throw new Error('The file is not inside that folder.')
  assets.set(id, top)
  record.ids.add(id)
  if (isAvatar) avatarPaths.set(id, path)
  const rel = relative(top, path).split(sep).map(encodeURIComponent).join('/')
  // Its shaders are very likely in the graphics cache if it has been drawn before. A portrait is no proof: the gallery makes some without drawing.
  const seen = isAvatar && existsSync(drawnMark(path))
  return { id, name, seen, url: base + '/avatar/' + id + '/' + rel, dirUrl: base + '/avatar/' + id + '/' }
}

// An empty file beside the portraits, written once a window has drawn the model.
const drawnMark = path => join(thumbsDir, thumbName(path) + '.drawn')

function releaseAsset(record, id) {
  if (!record.ids.delete(id)) return
  assets.delete(id)
  avatarPaths.delete(id)
}

// A model file that moved: the person points at the folder it went to, and every remembered path follows it. Only the
// remembered paths change (and the portrait, this app's own cache, is carried over); the person's files are only read.
const isRemembered = path => (Array.isArray(settings.get('library')) && settings.get('library').includes(path))
  || [...characters.values()].some(record => record.path === path || record.startPath === path || record.missingPath === path)

function applyRelocation(from, to) {
  const update = { library: relocateInList(settings.get('library'), from, to) }
  if (settings.get('parts')) update.parts = moveParts(settings.get('parts'), path => (path === from ? to : path))
  if (settings.get('lighting')) update.lighting = moveParts(settings.get('lighting'), path => (path === from ? to : path))
  if (Array.isArray(settings.get('characters'))) update.characters = relocateCharacters(settings.get('characters'), from, to)
  settings.update(update)
  rename(join(thumbsDir, thumbName(from)), join(thumbsDir, thumbName(to))).catch(() => {})
  rename(drawnMark(from), drawnMark(to)).catch(() => {})
  for (const record of characters.values()) {
    if (record.path === from) record.path = to
    if (record.startPath === from) record.startPath = to
    if (record.missingPath === from) record.missingPath = null
  }
  shelf?.refresh()
}

// -> { status: 'found', path } | { status: 'cancelled' } | { status: 'none', notice }
async function locateModel(parent, missingPath) {
  if (typeof missingPath !== 'string' || !missingPath || !isRemembered(missingPath)) return { status: 'none', notice: t('That model is no longer in the list.') }
  const picked = await dialog.showOpenDialog(parent, { title: t('Find {name}', { name: basename(missingPath) }), buttonLabel: t('Search this folder'), properties: ['openDirectory'] })
  if (picked.canceled || !picked.filePaths.length) return { status: 'cancelled' }
  const found = await locateIn(picked.filePaths[0], missingPath)
  if (!found.path) return { status: 'none', notice: describeNotFound(missingPath, found.searched) }
  applyRelocation(missingPath, found.path)
  return { status: 'found', path: found.path }
}

async function pickAsset(record, filter, isAvatar = false) {
  const result = await dialog.showOpenDialog(record.win, { properties: ['openFile'], filters: [filter] })
  if (result.canceled) return null
  return registerAsset(record, result.filePaths[0], isAvatar)
}

const avatarExtension = /\.(vrm|glb|gltf|fbx|obj|dae|pmx|model3\.json|png|apng|gif|jpe?g|webp|avif|webm|mp4)$/i
const avatarFilter = {
  name: T('Avatar files and archives'), extensions: ['vrm', 'glb', 'gltf', 'fbx', 'obj', 'dae', 'pmx', 'json', 'png', 'apng', 'gif', 'jpg', 'jpeg', 'webp', 'avif', 'webm', 'mp4', 'zip', 'rar', 'unitypackage', 'gz'],
}

// The Cubism Core is the user's own copy. Its path is remembered, and it is read again at start-up.
const coreName = /^live2dcubismcore(?:\.min)?\.js$/i
const MAX_CORE_BYTES = 8 * 1024 * 1024
async function readCore(path) {
  if (!coreName.test(basename(path))) {
    throw new Error(t('Select live2dcubismcore.min.js from the official Cubism SDK for Web.'))
  }
  const info = await stat(path)
  if (!info.isFile() || info.size > MAX_CORE_BYTES) throw new Error(t('This does not look like the Cubism Core file.'))
  return readFile(path)
}
// A moved or deleted Core is not an error at start-up; Live2D simply asks for it again.
async function rememberedCore(path) {
  if (typeof path !== 'string' || !path) return
  try {
    coreScript = await readCore(await realpath(path))
  } catch {
    coreScript = undefined
  }
}

// Saved state is the list of open characters; avatars that never loaded are not remembered.
function saveCharacters() {
  if (quitting) return // Windows closing during shutdown must not shrink the saved list.
  const entries = [...characters.values()].map(record => ({
    path: record.path, bounds: record.win.getBounds(), zoom: record.zoom, prefs: record.prefs,
  }))
  settings.update({ characters: charactersToSave(entries), lastAvatar: undefined, bounds: undefined })
}

function createCharacter({ path = null, bounds = null, autoPick = false, zoom = 1, prefs = null } = {}) {
  const win = new BrowserWindow({
    width: 330, height: 420, ...minSize, ...bounds,
    transparent: true, frame: false, alwaysOnTop: pinned, hasShadow: false,
    backgroundColor: '#00000000', title: 'Work Mate', icon: join(__dirname, 'icon.png'),
    // autoplayPolicy: the reminder chime plays with nobody clicking; a window with no user gesture would otherwise stay silent.
    webPreferences: { preload: join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, spellcheck: false, autoplayPolicy: 'no-user-gesture-required' },
  })
  const key = win.webContents.id
  const record = { win, path, startPath: path, autoPick, zoom, prefs: normalizePrefs(prefs), ids: new Set(), timer: null, drag: null }
  characters.set(key, record)
  // The page's own <title> would overwrite the model's name, so it is ignored.
  win.on('page-title-updated', event => event.preventDefault())
  titleWindow(record)
  if (ignoreMouse) win.setIgnoreMouseEvents(true)

  const saveSoon = () => {
    clearTimeout(record.timer)
    record.timer = setTimeout(() => characters.has(key) && saveCharacters(), 500)
  }
  win.on('move', saveSoon)
  win.on('resize', saveSoon)
  win.on('close', () => {
    clearTimeout(record.timer)
    if (quitting) return
    // Closing the last window is a quit, so it stays saved; closing any other forgets that character.
    const last = characters.size <= 1
    if (!last) characters.delete(key)
    saveCharacters()
    settings.flushSync()
    if (last) quitting = true
  })
  win.on('closed', () => {
    characters.delete(key)
    // The gallery is not a character, so it would keep the app alive after the last one closed.
    if (!characters.size) shelf?.closeAll()
    for (const id of record.ids) {
      assets.delete(id)
      avatarPaths.delete(id)
    }
  })
  // A crashed page is reloaded to the welcome card. It must not reopen the same model: startPath (what the page was
  // given when it started) is cleared with the saved path, or the reload would load the model that crashed and loop.
  // A window that keeps crashing is closed instead of reloaded again and again.
  const crashGate = createCrashGate()
  win.webContents.on('render-process-gone', (_event, details) => {
    if (quitting || win.isDestroyed()) return
    const model = record.path ?? record.startPath
    const modelName = typeof model === 'string' ? basename(model) : ''
    logError('renderer-gone', `${details?.reason ?? 'unknown'} exit=${details?.exitCode ?? '?'} model=${modelName || 'none'}`)
    record.path = null
    record.startPath = null
    record.autoPick = false
    clearShape(record)
    saveCharacters()
    if (crashGate.record() === 'give-up') {
      logError('renderer-gave-up', 'crashed again and again, so this window was closed')
      win.close()
      return
    }
    record.crashNotice = crashNotice(modelName)
    win.webContents.reload()
  })
  win.on('unresponsive', () => logError('unresponsive', 'the page stopped answering'))
  win.on('responsive', () => logError('responsive', 'the page answers again'))
  win.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    if (code !== -3) logError('load-failed', `${description} (${code}) ${isMainFrame ? 'page' : 'frame'} ${url}`) // -3: a load the page cancelled itself
  })
  // Uncaught errors and rejected promises in the page arrive here as console errors.
  win.webContents.on('console-message', (...args) => {
    const message = consoleError(...args)
    if (message) logError('page-error', message)
  })
  win.webContents.on('did-start-loading', () => clearShape(record))
  win.on('show', () => updateTray())
  win.on('hide', () => updateTray())
  win.webContents.on('will-navigate', event => event.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
  // Pages are also refused when they only ask whether a permission is already granted (camera, microphone, location...).
  win.webContents.session.setPermissionCheckHandler(() => false)
  win.loadURL(base + '/index.html')
  return record
}

// An outside link or command-line switch (links.cjs). Only registering matelite:// with Windows is opt-in; the switches need no registration.
function handleLink(argv) {
  const link = parseArgs(argv)
  if (link && hub) hub.call('link', link).catch(error => logError('link', error?.message ?? error))
}

app.on('second-instance', (_event, argv) => {
  handleLink(argv)
  if (!characters.size) return
  setClickThrough(false)
  showAll()
})

app.on('before-quit', () => {
  unpacker?.stop() // an unpack in progress ends; its half-built folder is cleared the next time that archive is added
  if (quitting || !settings || !characters.size) return
  saveCharacters()
  settings.flushSync()
  quitting = true
})

app.whenReady().then(async () => {
  if (!primaryInstance) return
  const userData = app.getPath('userData')
  applyLanguage() // the system's language for now: the settings file may be damaged, and its notice needs words
  settings = createSettings(join(userData, 'settings.json'), { version: SETTINGS_VERSION })
  await settings.load()
  errorLog = createErrorLog(join(userData, 'logs', 'error.log'), { home: os.homedir() })
  logError('start', `Work Mate ${app.getVersion()}, Electron ${process.versions.electron}, ${process.platform} ${process.arch}`)
  process.on('uncaughtException', error => logError('main-exception', error?.stack ?? error))
  process.on('unhandledRejection', reason => logError('main-rejection', reason?.stack ?? reason))
  app.on('child-process-gone', (_event, details) => logError('child-process-gone', `${details.type} ${details.reason} exit=${details.exitCode}${details.name ? ' ' + details.name : ''}`))
  pinned = settings.get('pinned') !== false
  await rememberedCore(settings.get('corePath'))
  thumbsDir = join(userData, 'thumbnails')
  const previewer = createPreviewer({
    electron: { BrowserWindow, ipcMain }, base, dir: __dirname, registerAsset, releaseAsset,
    hasCore: () => !!coreScript, thumbsDir, thumbFile: path => join(thumbsDir, thumbName(path)),
    onProgress: state => shelf?.progress(state), onPortrait: () => shelf?.refresh(), log: logError,
  })
  // Unpacked copies live in the app's own folder and are never deleted by the app; the models point into them.
  unpacker = createUnpacker({
    root: join(userData, 'unpacked'), wasmPath: join(dirname(require.resolve('node-unrar-js')), 'js', 'unrar.wasm'),
  })
  shelf = createShelf({
    electron: { BrowserWindow, ipcMain, dialog, screen, nativeImage }, base, dir: __dirname, icon: join(__dirname, 'icon.png'),
    settings, thumbsDir, thumbName, createCharacter, previewer, unpack: unpacker.unpack, cancelUnpack: unpacker.cancel, log: logError,
    locate: locateModel, convertedDir: join(userData, 'converted'), unpackedRoot: join(userData, 'unpacked'),
  })
  const vroidPack = createVRoidPack(join(userData, 'vroid-pack.txt'), base)
  const animationLibrary = createAnimationLibrary(join(userData, 'animation-library.txt'), base, join(userData, 'animation-clips.json'))
  const shapeweld = createShapeweldMotions(join(__dirname, '..', 'motions', 'shapeweld'), base)
  protocol.handle('mate', async request => {
    try {
      const url = new URL(request.url)
      if (url.host !== 'app') return new Response(null, { status: 404 })
      const [type, id, ...parts] = url.pathname.slice(1).split('/').map(decodeURIComponent)
      if (type === 'core' && id === 'cubism.js' && !parts.length && coreScript) {
        return new Response(coreScript, { headers: { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' } })
      }
      if (type === 'thumb' && /^[0-9a-f]{40}\.png$/.test(id ?? '') && !parts.length) {
        try {
          return new Response(await readFile(join(thumbsDir, id)), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' } })
        } catch {
          return new Response(null, { status: 404 })
        }
      }
      if (type === 'vroid-motion' && !parts.length) {
        const file = await vroidPack.fileFor(id)
        return file ? net.fetch(pathToFileURL(file).href, { cache: 'no-store' }) : new Response(null, { status: 404 })
      }
      if (type === 'library-motion' && !parts.length) {
        const file = await animationLibrary.fileFor(id)
        return file ? net.fetch(pathToFileURL(file).href, { cache: 'no-store' }) : new Response(null, { status: 404 })
      }
      // The music of a clip, found next to the clip by the library; the page can only ask for it by clip id.
      if (type === 'clip-audio' && !parts.length) {
        const file = await animationLibrary.audioFor(id)
        return file ? net.fetch(pathToFileURL(file).href, { cache: 'no-store' }) : new Response(null, { status: 404 })
      }
      if (type === 'shapeweld-motion' && !parts.length) {
        const bytes = await shapeweld.load(id)
        return bytes ? new Response(bytes, { headers: { 'Content-Type': 'model/gltf-binary' } }) : new Response(null, { status: 404 })
      }
      const isAsset = type === 'avatar'
      const root = isAsset ? assets.get(id) : dist
      if (!root) return new Response(null, { status: 404 })
      const file = await realpath(resolve(root, ...(isAsset ? parts : [type, id, ...parts].filter(Boolean))))
      if (!inside(root, file)) return new Response(null, { status: 404 })
      // Limit model resources to binary and data formats used by the loaders.
      if (isAsset && !/\.(vrm|vrma|gltf|glb|fbx|obj|mtl|dae|bin|png|apng|gif|jpe?g|webp|avif|webm|mp4|ktx2|moc3|json|vmd|psd|tga|bmp|pmx)$/i.test(file)) { // psd, tga, bmp: textures of an FBX or PMX model (psd.mjs, pmx.mjs)
        return new Response(null, { status: 404 })
      }
      if (isAsset) return await assetResponse(file)
      return net.fetch(pathToFileURL(file).href)
    } catch {
      return new Response(null, { status: 404 })
    }
  })

  handle('pick-model', record => pickAvatar(record))
  // A restored window gets its saved avatar; a window added with "+" asks which file to open.
  handle('get-initial-avatar', async record => {
    if (record.autoPick) {
      record.autoPick = false
      return pickAvatar(record)
    }
    if (typeof record.startPath !== 'string') return null
    try {
      return await registerAsset(record, record.startPath, true)
    } catch {
      record.missingPath = record.startPath // moved or deleted: the page tells the person and offers to find or forget it
      return null
    }
  })
  // The saved model that could not be found at start-up, if any, with its name.
  handle('get-missing-avatar', record => (record.missingPath ? { path: record.missingPath, name: basename(record.missingPath) } : null))
  // Points a missing model at the folder it moved to. On success the answer is the model, ready to open in this window.
  handle('locate-model', async (record, path) => {
    const result = await locateModel(record.win, path)
    if (result.status !== 'found') return result
    try {
      return { status: 'found', asset: await registerAsset(record, result.path, true) }
    } catch {
      return { status: 'none', notice: t('The file was found but could not be opened.') }
    }
  })
  // Forgets a missing model: out of the library, its portrait (this app's cache) with it, and no longer saved for this window.
  handle('forget-missing-avatar', (record, path) => {
    if (typeof path !== 'string' || !path) return
    settings.update({ library: removeFromLibrary(settings.get('library'), [path]) })
    rm(join(thumbsDir, thumbName(path)), { force: true }).catch(() => {})
    rm(drawnMark(path), { force: true }).catch(() => {})
    if (record.startPath === path) record.startPath = null
    if (record.missingPath === path) record.missingPath = null
    if (record.path === path) { record.path = null; titleWindow(record) }
    saveCharacters()
    shelf?.refresh()
  })
  // The renderer reports an avatar only after it loaded, so a broken file is never remembered.
  handle('remember-avatar', (record, id) => {
    const path = record.ids.has(id) ? avatarPaths.get(id) : null
    if (!path) return
    // A different model starts with its own default animation and expression, not the last model's.
    if (record.path !== path) record.prefs = mergePrefs(record.prefs, { animation: null, expression: null })
    record.path = path
    titleWindow(record)
    settings.update({ library: addToLibrary(settings.get('library'), path) })
    saveCharacters()
    shelf?.refresh()
  })
  // The library lists remembered model files. Removing from it never touches the files on disk.
  handle('get-library', async () => {
    const list = (Array.isArray(settings.get('library')) ? settings.get('library') : []).filter(item => typeof item === 'string')
    return Promise.all(list.map(async path => ({
      path, name: basename(path), folder: dirname(path),
      thumb: await stat(join(thumbsDir, thumbName(path))).then(() => base + '/thumb/' + thumbName(path) + '?' + Date.now(), () => null),
      missing: !(await stat(path).then(info => info.isFile(), () => false)),
    })))
  })
  handle('open-library-item', (record, path) => {
    const list = settings.get('library')
    if (typeof path !== 'string' || !Array.isArray(list) || !list.includes(path)) return null
    return registerAsset(record, path, true).catch(() => null)
  })
  handle('remove-library-items', (record, paths) => {
    settings.update({ library: removeFromLibrary(settings.get('library'), paths) })
    // Thumbnails are this app's own cache, so they go with the entry.
    for (const path of Array.isArray(paths) ? paths : []) {
      if (typeof path !== 'string') continue
      rm(join(thumbsDir, thumbName(path)), { force: true }).catch(() => {})
      rm(drawnMark(path), { force: true }).catch(() => {})
    }
    shelf?.refresh()
  })
  // A small preview of a model that just loaded, shown in the library.
  handle('save-thumbnail', async (record, id, dataUrl) => {
    const path = record.ids.has(id) ? avatarPaths.get(id) : null
    const match = typeof dataUrl === 'string' && dataUrl.length < 400000 && /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl)
    if (!path || !match) return
    await mkdir(thumbsDir, { recursive: true })
    await writeFile(join(thumbsDir, thumbName(path)), Buffer.from(match[1], 'base64'))
    await writeFile(drawnMark(path), '')
    shelf?.refresh()
  })
  handle('get-prefs', record => record.prefs)
  // The pieces of a model the person has hidden, kept by model file (null when nothing was ever chosen).
  handle('get-parts', (record, id) => (record.ids.has(id) ? readParts(settings.get('parts'), avatarPaths.get(id)) : null))
  handle('remember-parts', (record, id, hidden) => {
    if (record.ids.has(id)) settings.update({ parts: writeParts(settings.get('parts'), avatarPaths.get(id), hidden) })
  })
  // How a 3D model is lit, kept by model file (null when nothing was ever chosen).
  handle('get-lighting', (record, id) => (record.ids.has(id) ? readLighting(settings.get('lighting'), avatarPaths.get(id)) : null))
  handle('remember-lighting', (record, id, lighting) => {
    if (record.ids.has(id)) settings.update({ lighting: writeLighting(settings.get('lighting'), avatarPaths.get(id), lighting) })
  })
  // The chosen quality level and its limits. Read when a model loads; a change is also pushed to every window.
  handle('get-quality', () => renderSettings())
  // The same file again under a new asset id, so a window can load its current model afresh (a change of quality).
  handle('reopen-avatar', (record, id) => {
    const path = record.ids.has(id) ? avatarPaths.get(id) : null
    return path ? registerAsset(record, path, true).catch(() => null) : null
  })
  // A warning when the computer is short of memory, or null. Asked for after a character finishes loading.
  // Given at most once a minute across all windows, so characters that load together show it once.
  let lastMemoryNotice = 0
  handle('get-memory-notice', () => {
    if (Date.now() - lastMemoryNotice < 60_000) return null
    const notice = memoryNotice({
      appBytes: app.getAppMetrics().reduce((sum, item) => sum + (item.memory?.privateBytes ?? item.memory?.workingSetSize ?? 0) * 1024, 0),
      freeBytes: os.freemem(),
      totalBytes: os.totalmem(),
      characters: characters.size,
    })
    if (notice) lastMemoryNotice = Date.now()
    return notice
  })
  handle('remember-prefs', (record, patch) => {
    record.prefs = mergePrefs(record.prefs, patch)
    saveCharacters()
  })
  handle('get-zoom', record => record.zoom)
  handle('remember-zoom', (record, value) => {
    record.zoom = normalizeZoom(value)
    saveCharacters()
  })
  // Folders and archives dropped on a window are searched for models rather than opened one by one, because a folder can
  // hold hundreds. One model found opens here; more are added to the avatar gallery. Plain files are left to the caller
  // (this returns undefined for them). Zip and rar files are unpacked first, with progress shown here and in the gallery.
  async function scanDropped(record, paths) {
    const given = paths.filter(path => typeof path === 'string' && path).slice(0, 50)
    let wide = false
    for (const path of given) {
      if (isArchive(path) || await stat(path).then(info => info.isDirectory(), () => false)) { wide = true; break }
    }
    if (!wide) return undefined
    const onProgress = state => {
      const text = describeProgress(state)
      if (!record.win.isDestroyed()) record.win.webContents.send('unpack-progress', text)
      if (shelf.isOpen()) shelf.say(text, true)
    }
    const found = await collectModels(given, { unpack: unpacker.unpack, onProgress })
    // A lone model out of a Unity package goes to the gallery instead, which is what makes it ready on its own.
    const unityModel = found.unpacked.some(item => /\.unitypackage(\.gz)?$/i.test(item.name)) && /\.(fbx|glb)$/i.test(found.models[0] ?? '')
    if (found.models.length === 1 && !unityModel && !found.archives && !found.unpackFailures.length && !found.cancelled) return registerAsset(record, found.models[0], true)
    const result = await shelf.addModels(found)
    if (found.models.length) {
      shelf.open()
      shelf.say(result.notice)
    }
    return { notice: result.notice, gallery: found.models.length > 0 }
  }
  // The open dialog also takes a zip or rar: it is unpacked and searched like a dropped one.
  // Several files can be picked at once; they open like a drop of the same files (the first here, the rest beside it).
  async function pickAvatar(record) {
    const result = await dialog.showOpenDialog(record.win, { properties: ['openFile', 'multiSelections'], filters: [{ ...avatarFilter, name: t(avatarFilter.name) }] })
    if (result.canceled || !result.filePaths.length) return null
    if (result.filePaths.length > 1) return openPaths(record, result.filePaths)
    const [file] = result.filePaths
    return isArchive(file) ? scanDropped(record, [file]) : registerAsset(record, file, true)
  }
  // Files dropped on a window: the first opens here, any others each get a new window beside it.
  handle('open-dropped', (record, paths) => Array.isArray(paths) ? openPaths(record, paths) : null)
  async function openPaths(record, paths) {
    const wide = await scanDropped(record, paths)
    if (wide !== undefined) return wide
    const usable = []
    for (const path of paths.slice(0, 20)) {
      if (typeof path !== 'string' || !avatarExtension.test(path)) continue
      try {
        if ((await stat(path)).isFile()) usable.push(path)
      } catch {
        // Skip anything that vanished or cannot be read.
      }
    }
    if (!usable.length) return null
    let near = record.win.getBounds()
    for (const path of usable.slice(1)) {
      near = placeBeside(near, screen.getDisplayMatching(near).workArea)
      createCharacter({ path, bounds: near })
    }
    return registerAsset(record, usable[0], true)
  }
  // Clips of the user's own (.vrma and .vmd), picked or dropped. They are remembered; the answer is the whole listing
  // plus `added`, the ids of the clips taken in the order given.
  handle('pick-clips', async record => {
    const result = await dialog.showOpenDialog(record.win, {
      title: t('Select animation clips'), properties: ['openFile', 'multiSelections'],
      filters: [{ name: t('VRM or MMD animation'), extensions: ['vrma', 'vmd'] }],
    })
    return result.canceled ? null : animationLibrary.addClips(result.filePaths)
  })
  handle('add-clips', (record, paths) => animationLibrary.addClips(paths))
  handle('forget-clips', () => animationLibrary.forgetClips())
  handle('get-dance', () => dance)
  // Only one song plays at a time: the window that starts music tells the others to stop theirs.
  listen('claim-music', record => {
    for (const other of characters.values()) if (other !== record && !other.win.isDestroyed()) other.win.webContents.send('music-claimed')
  })
  handle('get-vroid-pack', () => vroidPack.getChoices())
  handle('get-shapeweld-motions', () => shapeweld.getChoices())
  handle('get-animation-library', () => animationLibrary.refresh())
  handle('pick-animation-library', async record => {
    const result = await dialog.showOpenDialog(record.win, {
      title: t('Select a folder containing .vrma or .vmd animations'),
      properties: ['openDirectory'],
    })
    return result.canceled ? null : animationLibrary.install(result.filePaths[0])
  })
  handle('pick-vroid-pack', async record => {
    const result = await dialog.showOpenDialog(record.win, {
      title: t('Select the extracted VRoid animation pack'),
      properties: ['openDirectory'],
    })
    return result.canceled ? null : vroidPack.install(result.filePaths[0])
  })
  handle('release-model', (record, id) => releaseAsset(record, id))
  handle('pick-core', async record => {
    const result = await dialog.showOpenDialog(record.win, {
      properties: ['openFile'],
      filters: [{ name: 'Cubism Core', extensions: ['js'] }],
    })
    if (result.canceled) return false
    const path = await realpath(result.filePaths[0])
    coreScript = await readCore(path)
    settings.update({ corePath: path })
    // Other windows that were waiting for a Live2D model can open it now, so the Core is chosen once.
    for (const other of characters.values()) if (other !== record && !other.win.isDestroyed()) other.win.webContents.send('core-ready')
    return true
  })
  handle('started', () => { onStarted?.(); onStarted = null })
  handle('has-core', () => !!coreScript)
  // The one address the app ever opens for the user here, fixed in this file: the page of the official Cubism SDK for Web.
  handle('open-core-page', () => shell.openExternal(CORE_PAGE).then(() => true, () => false))
  // What sits beside a Live2D model file: loose expression and motion files, and its VTube Studio file.
  handle('get-model-extras', (record, id) => {
    const path = record.ids.has(id) ? avatarPaths.get(id) : null
    if (!path || !/.model3.json$/i.test(path)) return null
    return scanModelFolder(dirname(path), { modelName: basename(path) })
  })
  handle('get-click-through', () => ignoreMouse)
  handle('get-click-area', () => clickArea)
  handle('set-click-area', (record, value) => setClickArea(value))
  handle('get-life', () => ({ lifelike, idleMoves }))
  // The page sends the rectangles that should catch clicks, in window pixels, or null for the whole window.
  // Click-through ignores all input anyway, so the shape is dropped then and the page sends it again afterwards.
  listen('set-shape', (record, rects) => {
    if (typeof record.win.setShape !== 'function' || record.win.isDestroyed()) return
    const { width, height } = record.win.getContentBounds()
    const clean = ignoreMouse || clickArea === 'window' || rects === null ? [] : sanitizeRects(rects, width, height)
    if (clean) record.win.setShape(clean)
  })
  listen('drag-start', record => {
    if (record.win.isDestroyed() || record.win.isMaximized() || record.win.isFullScreen()) return
    record.drag = record.win.getBounds()
  })
  listen('drag-move', (record, dx, dy) => moveDrag(record, dx, dy))
  listen('drag-end', record => { record.drag = null })
  // The author and license a VRM file states for itself, in a box with a Copy button (a link in the file is never opened).
  const showModelInfo = async record => {
    const json = await readGlbJson(record.path)
    const options = aboutDialog(describeVrmMeta(json), basename(record.path), describeVrmParts(json))
    if (record.win.isDestroyed()) return
    const { response } = await dialog.showMessageBox(record.win, options)
    if (response !== 0) return
    clipboard.writeText(options.message + '\n' + options.detail)
    if (!record.win.isDestroyed()) record.win.webContents.send('notice', t('Model details copied.'))
  }
  // The page lists its animations and expressions; the menu is built here and the choice goes back by name.
  listen('show-context-menu', (record, model) => {
    const win = record.win
    const send = (kind, value) => win.isDestroyed() || win.webContents.send('context-pick', kind, value)
    Menu.buildFromTemplate(menuTemplate(model, {
      openWorkPanel, clickArea, canRecover: canRecover(), pick: send, setClickArea, lifelike, idleMoves, setLifelike, setIdleMoves, workMate, setWorkMate,
      reminderSound, setReminderSound, hourlyChime, setHourlyChime, languageSetting, setLanguageSetting, quality, setQuality, detail, setDetail, dance, setDance, edgeSnap, setEdgeSnap, hotkeys, setHotkey,
      addCharacter: () => addCharacterBeside(record),
      openGallery: () => shelf?.open(),
      screenshot: () => win.webContents.send('take-screenshot'),
      canShowInfo: /\.vrm$/i.test(record.path ?? ''),
      showModelInfo: () => showModelInfo(record),
      hide: () => win.hide(),
      close: () => win.close(),
    })).popup({ window: win })
  })
  // Messages from start-up, such as a damaged settings file. Each is returned once.
  // A window that was just restarted after a crash also hears about it, once.
  handle('get-notices', record => {
    const crash = record.crashNotice
    record.crashNotice = null
    // A shortcut another program held at start-up is told once, to whichever window asks first.
    const keys = hotkeyNotice
    hotkeyNotice = null
    return [settings.takeNotice(), crash, keys].filter(Boolean)
  })
  handle('click-through', () => {
    if (!canRecover()) return false
    setClickThrough(true)
    return true
  })
  const addCharacterBeside = record => {
    const near = record.win.getBounds()
    createCharacter({ bounds: placeBeside(near, screen.getDisplayMatching(near).workArea), autoPick: true })
  }
  handle('add-character', addCharacterBeside)
  handle('open-gallery', () => { shelf?.open() })
  // Screenshots: the renderer draws a larger transparent PNG of its own canvas; only that image is written.
  const shotsDir = () => join(app.getPath('pictures'), 'MateScreenshots')
  handle('save-screenshot', async (record, dataUrl) => {
    const match = typeof dataUrl === 'string' && dataUrl.length < 30000000 && /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl)
    if (!match) throw new Error(t('Could not save the screenshot.'))
    await mkdir(shotsDir(), { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const file = join(shotsDir(), 'WorkMate-' + stamp + '-' + record.win.webContents.id + '.png')
    await writeFile(file, Buffer.from(match[1], 'base64'), { flag: 'wx' })
    return file
  })
  handle('show-in-folder', (record, file) => {
    if (typeof file === 'string' && inside(shotsDir(), file)) shell.showItemInFolder(file)
  })

  // Timers and alarms live here, so they keep working whichever windows are open.
  let items = reminders.normalize(settings.get('reminders'))
  let lastTick = Date.now()
  const saveReminders = () => settings.update({ reminders: items })
  const view = () => items.map(item => ({ ...item }))
  const addReminder = made => {
    if (items.length >= reminders.MAX_REMINDERS) throw new Error(t('Too many timers and alarms. Remove one first.'))
    items = [...items, made]
    saveReminders()
    return view()
  }
  handle('get-reminders', () => view())
  handle('add-timer', (record, minutes, message) => {
    const timer = reminders.makeTimer(minutes, message, Date.now(), randomUUID())
    if (!timer) throw new Error(t('Choose a timer of 1 minute to 24 hours 59 minutes.'))
    return addReminder(timer)
  })
  handle('add-alarm', (record, time, days, message, once) => {
    const alarm = reminders.makeAlarm(time, days, message, randomUUID(), once === true, Date.now())
    if (!alarm) throw new Error(t('Enter the alarm time as hours and minutes.'))
    return addReminder(alarm)
  })
  handle('remove-reminder', (record, id) => {
    items = items.filter(item => item.id !== id)
    saveReminders()
    return view()
  })
  // "Snooze" on a ringing bubble: a new timer with the same words. The length is fixed here, not sent by the page.
  handle('snooze-reminder', (record, message) => {
    const timer = reminders.makeSnooze(message, Date.now(), randomUUID())
    if (!timer) throw new Error(t('Could not snooze this reminder.'))
    return addReminder(timer)
  })
  setInterval(() => {
    const now = Date.now()
    const { fired, remaining, missed } = reminders.collectDue(items, lastTick, now)
    const hour = hourlyChime ? reminders.hourCrossed(lastTick, now) : null
    lastTick = now
    if (hour !== null) {
      const speaker = reminderSpeaker()
      const record = characters.get(speaker)
      if (record && !record.win.isDestroyed()) record.win.webContents.send('reminder', { kind: 'hour', message: reminders.hourText(hour), speak: true, chime: reminderSound && !workMate.dnd, snoozeMinutes: 0 })
    }
    if (missed.length) {
      // Alarms that came due while the computer slept: said once, quietly, and kept for their next day.
      const speaker = characters.get(reminderSpeaker())
      const words = missed.map(item => item.message).join(', ')
      if (speaker && !speaker.win.isDestroyed()) speaker.win.webContents.send('reminder', { kind: 'missed', message: words, speak: true, chime: false, snoozeMinutes: 0 })
      if (Notification.isSupported()) new Notification({ title: t('Missed alarm'), body: words, silent: true }).show()
    }
    if (!fired.length) return
    if (remaining.length !== items.length) {
      items = remaining
      saveReminders()
    }
    // One character speaks (bubble, happy face, chime); the others only refresh a panel they may have open.
    const speaker = reminderSpeaker()
    for (const item of fired) {
      for (const [id, record] of characters) {
        if (record.win.isDestroyed()) continue
        const speak = id === speaker
        const payload = { kind: item.kind, message: item.message, speak, chime: speak && reminderSound && !workMate.dnd, snoozeMinutes: reminders.SNOOZE_MINUTES }
        if (!speak || !hub) { record.win.webContents.send('reminder', payload); continue }
        // The speaking character may read the alarm aloud (system voice, or the AI voice when one is set up).
        hub.voiceFields(item.message).catch(() => ({})).then(fields => {
          if (!record.win.isDestroyed()) record.win.webContents.send('reminder', { ...payload, ...fields })
        })
      }
      // The toast is always silent: the chime is the one sound, and "Reminder sound" off means no sound at all.
      if (Notification.isSupported()) new Notification({ title: item.kind === 'timer' ? t('Timer') : t('Alarm'), body: item.message, silent: true }).show()
    }
  }, 1000).unref()

  // A locked screen or a sleeping computer: the characters stop drawing until it is back.
  for (const [event, paused] of [['lock-screen', true], ['suspend', true], ['unlock-screen', false], ['resume', false]]) {
    powerMonitor.on(event, () => {
      systemLocked = paused
      for (const win of windows()) if (!win.isDestroyed()) win.webContents.send('system-paused', paused)
    })
  }
  hub = createHub({
    userData, settings, safeStorage, fetch: (...args) => fetch(...args), say: sendWorkMate, getWorkMate: () => workMate, setWorkMate,
    language: () => i18n.language(), integrations: createApps({ env: process.env, userData, shell }), openPanel: () => openWorkPanel(),
    setLinks: allow => { try { if (!app.isPackaged) return; if (allow) app.setAsDefaultProtocolClient('matelite'); else app.removeAsDefaultProtocolClient('matelite') } catch (error) { logError('links', error?.message ?? error) } },
    files: {
      save: async (name, text) => {
        const r = await dialog.showSaveDialog({ defaultPath: join(app.getPath('documents'), name) })
        if (r.canceled || !r.filePath) return null
        await require('node:fs/promises').writeFile(r.filePath, text, 'utf8')
        return r.filePath
      },
      open: async () => {
        const r = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] })
        if (r.canceled || !r.filePaths[0]) return null
        const fs = require('node:fs/promises')
        if ((await fs.stat(r.filePaths[0])).size > 1e6) return null
        return fs.readFile(r.filePaths[0], 'utf8')
      },
    },
    openExternal: url => { if (/^https:\/\//.test(url)) shell.openExternal(url) }, log: logError,
  })
  const hubNotice = await hub.init()
  if (hubNotice) logError('work-data', String(hubNotice))
  workPanel = createPanel({ electron: { BrowserWindow, ipcMain }, base, dir: __dirname, icon: join(__dirname, 'icon.png'), hub, t, log: logError })
  setInterval(workMateTick, workMates.TICK_MS).unref()
  handleLink(process.argv)

  handle('get-version', () => app.getVersion())
  handle('work-config', () => workConfig())
  handle('open-work-panel', (_record, tab) => openWorkPanel(tab))
  handle('close-character', record => record.win.close())
  handle('quit', () => app.quit())

  if (app.isPackaged && !app.commandLine.hasSwitch('user-data-dir')) startUpdates(userData)

  const icon = nativeImage.createFromPath(join(__dirname, 'tray.png'))
  try {
    tray = new Tray(icon)
    tray.setToolTip('Work Mate ' + app.getVersion())
    tray.on('click', () => anyHidden() && showAll())
    updateTray()
  } catch {
    // The keyboard shortcut can restore input when a tray is unavailable.
  }
  // Before the click-through restore below: canRecover() reads shortcutReady.
  registerSavedHotkeys(settings.get('hotkeys'))

  // Reopen every saved character; windows without usable saved bounds sit beside the previous one.
  const workAreas = screen.getAllDisplays().map(display => display.workArea)
  let previous = null
  const entries = savedCharacters({
    characters: settings.get('characters'), lastAvatar: settings.get('lastAvatar'), bounds: settings.get('bounds'),
  })
  // Click-through is only brought back when something can undo it (the tray menu or the shortcut)
  // and there is a character to look at, so a restart never leaves an invisible window nobody can click.
  ignoreMouse = settings.get('clickThrough') === true && canRecover() && entries.some(entry => entry.path)
  // The same rule for a shaped click area: it is only restored when something can undo it.
  const savedArea = normalizeClickArea(settings.get('clickArea'))
  clickArea = clickAreaAvailable(savedArea, canRecover()) ? savedArea : 'window'
  lifelike = normalizeLifelike(settings.get('lifelike'))
  idleMoves = normalizeIdleMoves(settings.get('idleMoves'))
  workMate = workMates.normalizeWorkMate(settings.get('workMate'))
  workMateState = workMates.createWorkMate()
  reminderSound = reminders.normalizeReminderSound(settings.get('reminderSound'))
  hourlyChime = reminders.normalizeHourlyChime(settings.get('hourlyChime'))
  languageSetting = i18n.normalizeLanguage(settings.get('language'))
  applyLanguage()
  quality = normalizeQuality(settings.get('quality'))
  detail = normalizeDetail(settings.get('detail'))
  edgeSnap = normalizeEdgeSnap(settings.get('edgeSnap'))
  dance = normalizeDance(settings.get('dance'))
  updateTray()
  for (const entry of entries.length ? entries : [{ path: null, bounds: null }]) {
    let bounds = restoreBounds(entry.bounds, workAreas, minSize)
    if (!bounds && previous) bounds = placeBeside(previous, screen.getDisplayMatching(previous).workArea)
    previous = createCharacter({ path: entry.path, bounds, zoom: entry.zoom, prefs: entry.prefs }).win.getBounds()
  }
})

// Looks for a newer release a little after start and once a day. Only the single exe's own unpacked copy replaces itself,
// and not one built with motions of its owner's own, which the public release does not have.
function startUpdates(userData) {
  const localAppData = process.env.LOCALAPPDATA
  const unpacked = installedCopy({ platform: process.platform, execPath: process.execPath, localAppData })
  const installed = unpacked && !existsSync(join(__dirname, '..', 'motions'))
  if (unpacked) {
    // The single exe starts the app in a temporary folder that is removed afterwards, and starting any program from a folder
    // that is gone fails (reg.exe ENOENT). So work from the folder above the app's own: a restarted copy inherits it, and
    // Windows would not let an older version's folder be removed while anything is working inside it.
    process.chdir(dirname(dirname(process.execPath)))
    const run = (file, args) => new Promise((done, fail) => execFile(join(process.env.SystemRoot, 'System32', file), args, { windowsHide: true },
      (error, stdout) => error ? fail(error) : done(stdout)))
    // Only once a window is up: a version that fails at start must not take over Start with Windows or count as started.
    // In this order, because the older folder the entry points to may be removed as soon as this one is recorded.
    onStarted = async () => {
      await moveStartEntry({ run, execPath: process.execPath, localAppData }).catch(error => logError('start-with-windows', error?.message ?? error))
      await markStarted(dirname(process.execPath)).catch(error => logError('update', error?.message ?? error))
    }
    if (settings.get('workExtras')?.links === true) app.setAsDefaultProtocolClient('matelite')
  }
  autoUpdate = createAutoUpdate({
    updater: createUpdater({ version: app.getVersion(), folder: join(userData, 'update') }),
    installed, t, log: logError, refresh: updateTray,
    automatic: () => settings.get('autoUpdate') !== false,
    setAutomatic: on => { settings.update({ autoUpdate: on }); updateTray() },
    notify: body => { if (Notification.isSupported()) new Notification({ title: 'Work Mate', body, silent: true }).show() },
    tell: message => dialog.showMessageBox({ type: 'info', title: 'Work Mate', message }),
    ask: async (message, yes, no) => (await dialog.showMessageBox({ type: 'question', title: 'Work Mate', message, buttons: [yes, no], defaultId: 0, cancelId: 1, noLink: true })).response === 0,
    // Electron starts the new exe once this one has gone, so the two never fight over the single-instance lock.
    restartInto: file => { app.relaunch({ execPath: file, args: [] }); app.quit() },
    openPage: () => shell.openExternal(RELEASES_PAGE),
  })
  setTimeout(autoUpdate.automatic, 30000).unref()
  setInterval(autoUpdate.automatic, 24 * 60 * 60 * 1000).unref()
}

app.on('window-all-closed', () => app.quit())
app.on('will-quit', () => globalShortcut.unregisterAll())
