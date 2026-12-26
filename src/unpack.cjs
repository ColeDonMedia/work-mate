// Unpacks the zip and rar files a person adds, into a folder of the app's own (root), one archive at a time.
//   <root>/<id>/<archive name>/...   a finished unpack; <id> comes from the archive's name, size and date,
//                                    so adding the same archive again reuses it and a changed archive is unpacked afresh
//   <root>/<id>.partial/...          an unpack in progress, built here and renamed to <id> only when it is complete
// The work runs in a worker thread (unpack-worker.cjs). A finished unpack is never deleted by the app: it is the copy
// the gallery's entries point at. Only the app's own half-built folders (names like 0123456789abcdef.partial) are removed.
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { Worker } = require('node:worker_threads')
const { LIMITS, safeRelativePath } = require('./unpack-core.cjs')
const { NOTES_FILE } = require('./unity-notes.cjs')

const MARKER = '.matelite-unpacked.json'
// Raised when the model built from a Unity package's own meshes gets better (2: PhysBones become spring bones). Such a package
// unpacked by an older version gets a new folder; the old copy and anything made from it stay. FBX characters are reused.
const UNITY_BUILD = 2

// True when Unity set up one of the copy's own FBX files as a character, which a newer unpack would not change.
async function hasFbxCharacter(dir) {
  try {
    const { models } = JSON.parse(await fs.promises.readFile(path.join(dir, NOTES_FILE), 'utf8'))
    return Object.values(models).some(model => model.humanoid === true && model.built !== true)
  } catch {
    return false
  }
}
const OWN = /^[0-9a-f]{16}(\.partial)?$/
const STEM_LENGTH = 40

// 'zip', 'rar' or '7z' from the first bytes of the file, or null when it is none of them.
async function sniff(file) {
  let handle
  try {
    handle = await fs.promises.open(file, 'r')
    const { bytesRead, buffer } = await handle.read(Buffer.alloc(8), 0, 8, 0)
    const head = buffer.subarray(0, bytesRead)
    if (head.subarray(0, 2).toString('latin1') === 'PK' && [0x03, 0x05, 0x07].includes(head[2])) return 'zip'
    if (head.subarray(0, 6).equals(Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07]))) return 'rar'
    if (head.subarray(0, 6).equals(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]))) return '7z'
    // A Unity package is a gzip file; the name tells it from any other gzip.
    if (head[0] === 0x1f && head[1] === 0x8b && /\.unitypackage(\.gz)?$/i.test(file)) return 'unitypackage'
    return null
  } catch {
    return null
  } finally {
    await handle?.close()
  }
}

// The folder name an archive unpacks into: its own name without the ending, made safe for Windows.
function stemOf(fileName) {
  const clean = fileName.replace(/\.(zip|rar|7z|unitypackage(\.gz)?)$/i, '').replace(/[\u0000-\u001f<>:"/\\|?*]/g, '_').trim().slice(0, STEM_LENGTH).replace(/[. ]+$/, '')
  return clean && safeRelativePath(clean).ok ? clean : 'archive'
}

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

function createUnpacker({ root, wasmPath, workerPath = path.join(__dirname, 'unpack-worker.cjs'), limits = {}, onProgress = () => {} }) {
  const active = new Set() // running workers, so quitting can stop them
  let queue = Promise.resolve()
  let generation = 0 // cancel() moves it on; an unpack asked for before that is abandoned

  // Only the app's own folders inside root are ever removed.
  const removeOwn = async folder => {
    if (path.dirname(folder) !== root || !OWN.test(path.basename(folder))) return
    await fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }).catch(() => {})
  }

  const runWorker = (job, report) => new Promise(resolve => {
    let worker
    try {
      worker = new Worker(workerPath, { workerData: job, resourceLimits: { maxOldGenerationSizeMb: 1024 } })
    } catch {
      resolve({ error: { code: 'failed', detail: 'worker' } })
      return
    }
    active.add(worker)
    let settled = false
    const finish = value => {
      if (settled) return
      settled = true
      active.delete(worker)
      resolve(value)
    }
    worker.on('message', message => {
      if (message.type === 'progress') report(message)
      else if (message.type === 'done') finish({ result: message.result })
      else if (message.type === 'error') finish({ error: { code: message.code, detail: message.detail } })
    })
    worker.on('error', error => finish({ error: error?.code === 'ERR_WORKER_OUT_OF_MEMORY' ? { code: 'too_big', detail: 'memory' } : { code: 'failed', detail: 'worker' } }))
    worker.on('exit', code => finish({ error: { code: 'failed', detail: 'exit ' + code } }))
  })

  async function unpackOne(archivePath, { index = 1, total = 1, budgetBytes = Infinity, onProgress: callerProgress } = {}, asked = generation) {
    const name = path.basename(archivePath)
    const fail = (code, detail = '') => ({ name, error: { code, detail } })
    if (asked !== generation) return fail('cancelled')
    const sink = typeof callerProgress === 'function' ? callerProgress : onProgress // whoever asked hears about this unpack
    // `index` and `total` count the archives of this add. The worker's own `total` counts the files inside this one archive,
    // so it is passed on as `entries`; letting it through as `total` would turn "2 of 5" into "2 of 1,204".
    const report = ({ type, total: entries, ...progress }) => {
      try { sink({ files: 0, bytes: 0, ...progress, ...(entries === undefined ? {} : { entries }), name, index, total }) } catch {}
    }
    let info
    try {
      info = await fs.promises.stat(archivePath)
    } catch {
      return fail('failed', 'missing')
    }
    if (!info.isFile()) return fail('failed', 'missing')
    const kind = await sniff(archivePath)
    if (kind === '7z') return fail('unsupported', '7z')
    if (!kind) return fail('corrupt', 'format')

    const idFor = suffix => createHash('sha256').update(name.toLowerCase() + '|' + info.size + '|' + Math.floor(info.mtimeMs) + suffix).digest('hex').slice(0, 16)
    const stem = stemOf(name)

    // The finished copy in folder `id`, or null. The marker is written last, so its presence means the copy is whole.
    const earlier = async id => {
      try {
        const marker = JSON.parse(await fs.promises.readFile(path.join(root, id, MARKER), 'utf8'))
        const dir = path.join(root, id, stem)
        if (marker.dir !== stem || !(await fs.promises.stat(dir)).isDirectory()) return null
        // Unpacked before Unity's notes were kept: read just those now. Nothing already there is touched.
        if (kind === 'unitypackage' && !fs.existsSync(path.join(dir, NOTES_FILE))) {
          await runWorker({ kind: 'unity-notes', archivePath, destDir: dir, limits }, () => {})
        }
        return { name, dir, files: marker.files, bytes: marker.bytes, skipped: marker.skipped ?? 0, reused: true }
      } catch {
        return null
      }
    }
    let id = idFor('')
    if (kind === 'unitypackage') {
      const old = await earlier(id)
      if (old && await hasFbxCharacter(old.dir)) return old
      id = idFor('|' + UNITY_BUILD)
    }
    const kept = await earlier(id)
    if (kept) return kept
    const finished = path.join(root, id)
    const partial = path.join(root, id + '.partial')

    await fs.promises.mkdir(root, { recursive: true })
    await removeOwn(finished) // left over without a marker: not whole
    await removeOwn(partial)
    report({})
    const destDir = path.join(partial, stem)
    const done = await runWorker({ kind, archivePath, destDir, limits, wasmPath, budgetBytes }, report)
    if (asked !== generation) { // cancelled while it ran: whatever was built is thrown away, even if the worker had just finished
      await removeOwn(partial)
      return fail('cancelled')
    }
    if (done.error) {
      await removeOwn(partial)
      return { name, error: done.error }
    }
    const { files, bytes, skipped } = done.result
    if (!files) {
      await removeOwn(partial)
      return fail('empty')
    }
    try {
      await fs.promises.writeFile(path.join(partial, MARKER), JSON.stringify({ version: 1, archive: name, dir: stem, files, bytes, skipped, at: new Date().toISOString() }))
      for (let attempt = 0; ; attempt++) { // a virus scanner can hold the new folder for a moment
        try {
          await fs.promises.rename(partial, finished)
          break
        } catch (error) {
          if (attempt >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error
          await pause(200)
        }
      }
    } catch (error) {
      await removeOwn(partial)
      return fail(error.code === 'ENOSPC' ? 'disk_full' : 'failed', 'finish')
    }
    return { name, dir: path.join(finished, stem), files, bytes, skipped, reused: false }
  }

  return {
    // One at a time, in the order asked. options: { index, total, budgetBytes, onProgress }
    // -> { name, dir, files, bytes, skipped, reused } or { name, error: { code, detail } }
    unpack(archivePath, options) {
      const asked = generation
      const run = queue.then(() => unpackOne(archivePath, options, asked))
      queue = run.catch(() => {})
      return run
    },
    // The person pressed Cancel: the unpack running now and every one still waiting end as { error: { code: 'cancelled' } },
    // and the half-built folder of the running one is removed. Archives asked for after this call are unaffected.
    cancel() {
      generation++
      for (const worker of active) worker.terminate()
    },
    // Quitting: stop any unpack in progress. Its half-built folder is removed the next time that archive is added.
    stop() {
      for (const worker of active) worker.terminate()
    },
  }
}

module.exports = { createUnpacker, sniff, stemOf, MARKER, LIMITS }
