// The bridge for the Work Mate panel page (see panel.cjs). One call channel; the main process decides what each name does.
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('panel', {
  lang: ipcRenderer.sendSync('get-lang'),
  call: (name, ...args) => ipcRenderer.invoke('panel-call', String(name), ...args),
  // The tray asks an already open panel to show a tab.
  onTab: callback => ipcRenderer.on('panel-tab', (_event, name) => callback(String(name))),
})
