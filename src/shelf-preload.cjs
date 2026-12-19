// The bridge for the avatar gallery page (see shelf.cjs). Only what the page needs is exposed.
const { contextBridge, ipcRenderer, webUtils } = require('electron')

const listen = (channel, callback) => {
  ipcRenderer.on(channel, (_event, ...args) => callback(...args))
}

contextBridge.exposeInMainWorld('shelf', {
  lang: ipcRenderer.sendSync('get-lang'), // the app's language, read once when the page loads
  list: () => ipcRenderer.invoke('shelf-list'),
  addFolder: () => ipcRenderer.invoke('shelf-add-folder'),
  addPaths: paths => ipcRenderer.invoke('shelf-add-paths', paths),
  setFavorite: (paths, on) => ipcRenderer.invoke('shelf-favorite', paths, on === true),
  remove: paths => ipcRenderer.invoke('shelf-remove', paths),
  restore: paths => ipcRenderer.invoke('shelf-restore', paths),
  locate: path => ipcRenderer.invoke('shelf-locate', path),
  convert: (path, picks) => ipcRenderer.invoke('shelf-convert', path, picks),
  spawn: paths => ipcRenderer.invoke('shelf-spawn', paths),
  startPreviews: () => ipcRenderer.invoke('shelf-previews-start'),
  stopPreviews: () => ipcRenderer.invoke('shelf-previews-stop'),
  cancelUnpack: () => ipcRenderer.invoke('shelf-unpack-cancel'),
  // Dragging a portrait out onto the desktop: start when the pointer has moved, end when it is let go (or cancelled).
  dragStart: path => ipcRenderer.send('shelf-drag-start', path),
  dragEnd: cancelled => ipcRenderer.send('shelf-drag-end', cancelled === true),
  onChanged: callback => listen('shelf-changed', callback),
  onStatus: callback => listen('shelf-status', callback),
  onPreviews: callback => listen('shelf-previews', callback),
  // File objects cannot cross the context bridge, so paths are read here and handed over as strings.
  onFilesDropped: callback => {
    document.addEventListener('drop', event => {
      const paths = [...(event.dataTransfer?.files ?? [])].map(file => webUtils.getPathForFile(file)).filter(Boolean)
      if (paths.length) callback(paths)
    })
  },
})
