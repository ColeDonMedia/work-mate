// The Work Mate panel window: timer, to-do list, stats, AI connections and settings in one small window. It only forwards the
// page's calls to the work hub; the page never sees an API key (the hub returns "has a key" flags, nothing more).
const { join } = require('node:path')

const CALLS = new Set(['state', 'addTask', 'toggleTask', 'removeTask', 'clearDone', 'setGoal', 'toggleGoal', 'focusStart', 'focusStop', 'focusSkip',
  'quiet', 'setExtras', 'setWorkMate', 'saveConnector', 'setFlags', 'saveKey', 'removeKey', 'test', 'ask', 'agentDecide', 'sayIt', 'clearChat', 'models', 'saveCalendar', 'removeCalendar', 'openKeyPage', 'app', 'exportSettings', 'importSettings', 'exportCsv'])

// deps: electron { BrowserWindow, ipcMain }, base, dir, icon, hub, t, log
function createPanel(deps) {
  const { electron: { BrowserWindow, ipcMain }, base, dir, icon, hub, t, log = () => {} } = deps
  let win = null
  const alive = () => win && !win.isDestroyed()

  ipcMain.handle('panel-call', async (event, name, ...args) => {
    if (!alive() || event.sender !== win.webContents || !String(event.senderFrame?.url ?? '').startsWith(base + '/panel.html')) return null
    if (!CALLS.has(name)) return null
    try { return await hub.call(name, ...args) } catch (error) { log('panel-call', `${name}: ${error?.message ?? error}`); return { ok: false, error: 'Something went wrong.', state: await hub.state() } }
  })

  function open(tab) {
    if (alive()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); if (tab) win.webContents.send('panel-tab', tab); return }
    const created = new BrowserWindow({
      width: 460, height: 640, minWidth: 340, minHeight: 440, show: false, title: t('Work Mate'), icon,
      backgroundColor: '#0f1020', autoHideMenuBar: true,
      webPreferences: { preload: join(dir, 'panel-preload.cjs'), sandbox: true, contextIsolation: true, spellcheck: false },
    })
    win = created
    created.setMenuBarVisibility(false)
    created.once('ready-to-show', () => created.show())
    created.webContents.on('will-navigate', event => event.preventDefault())
    created.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    created.webContents.on('did-fail-load', (_e, code, description) => { if (code !== -3) log('load-failed', `panel: ${description} (${code})`) })
    created.on('closed', () => { if (win === created) win = null })
    created.loadURL(base + '/panel.html' + (tab ? '#' + tab : ''))
  }

  return { open, isOpen: alive, close: () => { if (alive()) win.destroy(); win = null } }
}

module.exports = { createPanel, CALLS }
