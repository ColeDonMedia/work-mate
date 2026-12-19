// Runs one unpack in its own thread, so a large archive never freezes the app. Talks to unpack.cjs by messages:
//   { type: 'progress', files, bytes, total }   at most four times a second
//   { type: 'done', result }                    result = { files, bytes, skipped }
//   { type: 'error', code, detail }
const { parentPort, workerData } = require('node:worker_threads')
const { unpackArchive, toUnpackError } = require('./unpack-core.cjs')

let lastSent = 0
const onProgress = progress => {
  const now = Date.now()
  if (now - lastSent < 250) return
  lastSent = now
  parentPort.postMessage({ type: 'progress', ...progress })
}

unpackArchive({ ...workerData, onProgress })
  .then(result => parentPort.postMessage({ type: 'done', result }))
  .catch(error => {
    const { code, detail } = toUnpackError(error)
    parentPort.postMessage({ type: 'error', code, detail })
  })
