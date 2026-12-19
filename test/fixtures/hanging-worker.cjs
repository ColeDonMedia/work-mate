// A stand-in for unpack-worker.cjs that never finishes, so a test can stop it. It sends one progress message first, so the
// test knows the worker has started.
const { parentPort } = require('node:worker_threads')

parentPort.postMessage({ type: 'progress', files: 0, bytes: 0, total: 1 })
setInterval(() => {}, 1000)
