const { contextBridge, ipcRenderer, webUtils } = require('electron')
contextBridge.exposeInMainWorld('mate', {
  lang: ipcRenderer.sendSync('get-lang'), // the app's language, read once when the page loads
  pickModel: () => ipcRenderer.invoke('pick-model'),
  getInitialAvatar: () => ipcRenderer.invoke('get-initial-avatar'),
  rememberAvatar: id => ipcRenderer.invoke('remember-avatar', id),
  pickClips: () => ipcRenderer.invoke('pick-clips'),
  addClips: paths => ipcRenderer.invoke('add-clips', paths),
  forgetClips: () => ipcRenderer.invoke('forget-clips'),
  getDance: () => ipcRenderer.invoke('get-dance'),
  onDanceChanged: callback => {
    ipcRenderer.on('dance-changed', (_event, dance) => callback(dance))
  },
  // Music is one song at a time: starting one tells the main process, which tells the other windows to stop theirs.
  claimMusic: () => ipcRenderer.send('claim-music'),
  onMusicClaimed: callback => {
    ipcRenderer.on('music-claimed', () => callback())
  },
  getVRoidPack: () => ipcRenderer.invoke('get-vroid-pack'),
  getShapeweldMotions: () => ipcRenderer.invoke('get-shapeweld-motions'),
  getAnimationLibrary: () => ipcRenderer.invoke('get-animation-library'),
  pickAnimationLibrary: () => ipcRenderer.invoke('pick-animation-library'),
  pickVRoidPack: () => ipcRenderer.invoke('pick-vroid-pack'),
  releaseModel: id => ipcRenderer.invoke('release-model', id),
  pickCore: () => ipcRenderer.invoke('pick-core'),
  hasCore: () => ipcRenderer.invoke('has-core'),
  openCorePage: () => ipcRenderer.invoke('open-core-page'),
  // Another window had the Cubism Core chosen, so a model waiting for it here can open.
  started: () => ipcRenderer.invoke('started'),
  onCoreReady: callback => {
    ipcRenderer.on('core-ready', () => callback())
  },
  getModelExtras: id => ipcRenderer.invoke('get-model-extras', id),
  clickThrough: () => ipcRenderer.invoke('click-through'),
  getClickThrough: () => ipcRenderer.invoke('get-click-through'),
  onClickThroughChanged: callback => {
    ipcRenderer.on('click-through-changed', (_event, active) => callback(active))
  },
  getClickArea: () => ipcRenderer.invoke('get-click-area'),
  setClickArea: area => ipcRenderer.invoke('set-click-area', area),
  onClickAreaChanged: callback => {
    ipcRenderer.on('click-area-changed', (_event, area) => callback(area))
  },
  getLife: () => ipcRenderer.invoke('get-life'),
  onLifelikeChanged: callback => {
    ipcRenderer.on('lifelike-changed', (_event, on) => callback(on))
  },
  onIdleMovesChanged: callback => {
    ipcRenderer.on('idle-moves-changed', (_event, minutes) => callback(minutes))
  },
  // Work Mate: { kind: 'hello' | 'idle' | 'doze' | 'back' | 'break', text } for the character to say and act out.
  onWorkMate: callback => {
    ipcRenderer.on('work-mate', (_event, moment) => callback(moment))
  },
  // Fire-and-forget: the rectangles (window pixels) that catch clicks, or null for the whole window.
  setShape: rects => ipcRenderer.send('set-shape', rects),
  dragStart: () => ipcRenderer.send('drag-start'),
  dragMove: (dx, dy) => ipcRenderer.send('drag-move', dx, dy),
  dragEnd: () => ipcRenderer.send('drag-end'),
  showContextMenu: model => ipcRenderer.send('show-context-menu', model),
  onContextPick: callback => {
    ipcRenderer.on('context-pick', (_event, kind, value) => callback(kind, value))
  },
  getLibrary: () => ipcRenderer.invoke('get-library'),
  openLibraryItem: path => ipcRenderer.invoke('open-library-item', path),
  removeLibraryItems: paths => ipcRenderer.invoke('remove-library-items', paths),
  // A model file that moved: the saved one that was not found at start-up, finding it in a folder, and forgetting it.
  getMissingAvatar: () => ipcRenderer.invoke('get-missing-avatar'),
  locateModel: path => ipcRenderer.invoke('locate-model', path),
  forgetMissingAvatar: path => ipcRenderer.invoke('forget-missing-avatar', path),
  saveThumbnail: (id, dataUrl) => ipcRenderer.invoke('save-thumbnail', id, dataUrl),
  getPrefs: () => ipcRenderer.invoke('get-prefs'),
  rememberPrefs: patch => ipcRenderer.invoke('remember-prefs', patch),
  getParts: id => ipcRenderer.invoke('get-parts', id),
  rememberParts: (id, hidden) => ipcRenderer.invoke('remember-parts', id, hidden),
  getLighting: id => ipcRenderer.invoke('get-lighting', id),
  rememberLighting: (id, lighting) => ipcRenderer.invoke('remember-lighting', id, lighting),
  getNotices: () => ipcRenderer.invoke('get-notices'),
  getQuality: () => ipcRenderer.invoke('get-quality'),
  onQualityChanged: callback => {
    ipcRenderer.on('quality-changed', (_event, level) => callback(level))
  },
  reopenAvatar: id => ipcRenderer.invoke('reopen-avatar', id),
  getMemoryNotice: () => ipcRenderer.invoke('get-memory-notice'),
  getZoom: () => ipcRenderer.invoke('get-zoom'),
  rememberZoom: value => ipcRenderer.invoke('remember-zoom', value),
  openDropped: paths => ipcRenderer.invoke('open-dropped', paths),
  // File objects cannot cross the context bridge, so paths are read here and handed over as strings.
  onFilesDropped: callback => {
    document.addEventListener('drop', event => {
      const paths = [...(event.dataTransfer?.files ?? [])].map(file => webUtils.getPathForFile(file)).filter(Boolean)
      if (paths.length) callback(paths)
    })
  },
  // While a dropped or chosen zip or rar is unpacked: the line to show ("Unpacking pack.zip (2 of 5)… 1,204 files").
  onUnpackProgress: callback => {
    ipcRenderer.on('unpack-progress', (_event, text) => callback(text))
  },
  // The screen was locked or the computer went to sleep (true), or came back (false).
  onSystemPaused: callback => {
    ipcRenderer.on('system-paused', (_event, paused) => callback(paused === true))
  },
  getReminders: () => ipcRenderer.invoke('get-reminders'),
  addTimer: (minutes, message) => ipcRenderer.invoke('add-timer', minutes, message),
  addAlarm: (time, days, message, once) => ipcRenderer.invoke('add-alarm', time, days, message, once === true),
  removeReminder: id => ipcRenderer.invoke('remove-reminder', id),
  snoozeReminder: message => ipcRenderer.invoke('snooze-reminder', message),
  onReminder: callback => {
    ipcRenderer.on('reminder', (_event, reminder) => callback(reminder))
  },
  // Sent only to the speaking window when "Reminder sound" is switched on, so the chime can be heard once.
  onChimePreview: callback => {
    ipcRenderer.on('chime-preview', () => callback())
  },
  saveScreenshot: dataUrl => ipcRenderer.invoke('save-screenshot', dataUrl),
  showInFolder: file => ipcRenderer.invoke('show-in-folder', file),
  onScreenshotRequest: callback => {
    ipcRenderer.on('take-screenshot', () => callback())
  },
  onNotice: callback => {
    ipcRenderer.on('notice', (_event, text) => callback(text))
  },
  getVersion: () => ipcRenderer.invoke('get-version'),
  // Work Mate's look (bubble text size, dimming while quiet) and a way to open its panel; the page only receives plain values.
  getWorkConfig: () => ipcRenderer.invoke('work-config'),
  onWorkConfig: callback => { ipcRenderer.on('work-config', (_event, config) => callback(config)) },
  openWorkPanel: tab => ipcRenderer.invoke('open-work-panel', tab),
  addCharacter: () => ipcRenderer.invoke('add-character'),
  openGallery: () => ipcRenderer.invoke('open-gallery'),
  closeCharacter: () => ipcRenderer.invoke('close-character'),
  quit: () => ipcRenderer.invoke('quit'),
})
