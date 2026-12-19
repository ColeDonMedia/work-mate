// The bridge for the hidden preview page (see previewer.cjs): it is told which model to draw and answers with a picture.
const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('preview', {
  ready: () => ipcRenderer.invoke('preview-ready'),
  converted: (token, answer) => ipcRenderer.invoke('preview-converted', token, answer),
  result: (token, dataUrl, error) => ipcRenderer.invoke('preview-result', token, dataUrl, error),
  onLoad: callback => {
    ipcRenderer.on('preview-load', (_event, job) => callback(job))
  },
})
