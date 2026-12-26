// What the avatar gallery needs from the file system, apart from Electron so it can be tested:
//   collectModels  the model files inside the folders, files and archives a person chose or dropped
//   galleryItems   the remembered models, each with its portrait address and whether the file is still there
// Nothing here writes, moves or deletes a person's file. Zip and rar files are unpacked by the `unpack` function it is
// given (unpack.cjs), into the app's own folder; the person's archive is only read.
const { stat, realpath } = require('node:fs/promises')
const { join, dirname, relative } = require('node:path')
const { scanForModels, isArchive, kindOf, modelLabel, MODEL_FILE, PICTURE_FILE, LIMITS } = require('./model-scan.cjs')

const MAX_INPUTS = 50 // folders and files looked at in one go
const UNPACK_BUDGET = 8 * 1024 * 1024 * 1024 // disk the archives of one add may use between them
const SHADER_FOLDER = /shader/i
const byName = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })

// `paths` are what was chosen or dropped: folders are searched, model files are taken as they are, zip and rar files
// (given directly or found inside a folder) are unpacked and searched, a picture or video counts only when given
// itself, and anything else is ignored. A 7z file, or an
// archive inside an unpacked archive (other than a Unity package in a zip or rar), is counted as left out. Without
// `unpack` every archive is left out.
// options: { unpack(path, { index, total, budgetBytes, onProgress }), onProgress(state) }
// -> { models: [real path], folders, archives (left out), loose: [other files], stopped, tooDeep,
//      unpacked: [{ name, files, bytes, models, reused }], unpackFailures: [{ name, code, detail }], skippedFiles, cancelled (archives not unpacked because the person cancelled) }
async function collectModels(paths, { unpack = null, onProgress = () => {} } = {}) {
  const models = new Set()
  const archives = new Set() // by real path, so a zip given twice is counted once
  const leftOut = new Set()
  const result = { models: [], folders: 0, archives: 0, loose: [], stopped: null, tooDeep: 0, unpacked: [], unpackFailures: [], skippedFiles: 0, cancelled: 0 }
  for (const given of (Array.isArray(paths) ? paths : []).slice(0, MAX_INPUTS)) {
    if (typeof given !== 'string' || !given) continue
    let info, path
    try {
      path = await realpath(given)
      info = await stat(path)
    } catch {
      continue // gone, or cannot be read
    }
    if (info.isDirectory()) {
      result.folders++
      const found = await scanForModels(path, { maxModels: Math.max(0, LIMITS.maxModels - models.size) })
      for (const model of found.models) models.add(model.path)
      result.stopped ??= found.stopped
      result.tooDeep += found.tooDeep
      for (const file of found.archiveFiles) archives.add(file)
    } else if (info.isFile() && (MODEL_FILE.test(path) || PICTURE_FILE.test(path))) {
      models.add(path)
    } else if (info.isFile() && isArchive(path)) {
      archives.add(path)
    } else if (info.isFile()) {
      result.loose.push(path)
    }
  }

  const todo = []
  for (const file of [...archives].sort(byName)) {
    if (unpack && /\.(zip|rar|unitypackage(\.gz)?)$/i.test(file)) todo.push(file)
    else leftOut.add(file)
  }
  let budget = UNPACK_BUDGET
  for (const [index, file] of todo.entries()) {
    if (models.size >= LIMITS.maxModels) { // the gallery scan is full: the rest are not opened
      result.stopped ??= 'models'
      break
    }
    let done
    try {
      done = await unpack(file, { index: index + 1, total: todo.length, budgetBytes: budget, onProgress })
    } catch {
      done = { name: file.replace(/^.*[\\/]/, ''), error: { code: 'failed', detail: 'unpack' } }
    }
    if (done.error?.code === 'cancelled') { // this archive and every one after it are not opened; what was already unpacked is kept
      result.cancelled = todo.length - index
      break
    }
    if (done.error) {
      result.unpackFailures.push({ name: done.name, code: done.error.code, detail: done.error.detail ?? '' })
      continue
    }
    if (!done.reused) budget = Math.max(0, budget - done.bytes)
    result.skippedFiles += done.skipped ?? 0
    let count = 0
    try {
      const found = await scanForModels(done.dir, { maxModels: Math.max(0, LIMITS.maxModels - models.size) })
      // A Unity package also carries its shaders' demo shapes and props; those are not the avatar.
      const unity = /\.unitypackage(\.gz)?$/i.test(file)
      for (const model of found.models) {
        if (unity && SHADER_FOLDER.test(dirname(relative(found.root, model.path)))) continue
        if (!models.has(model.path)) count++
        models.add(model.path)
      }
      result.stopped ??= found.stopped
      result.tooDeep += found.tooDeep
      // No archives inside archives, except a Unity package in a zip or rar: that is how avatars are usually sold. It joins
      // the queue (this loop picks it up), and nothing inside it is opened in turn.
      const inPackage = /\.unitypackage(\.gz)?$/i.test(file)
      for (const nested of found.archiveFiles) {
        if (!inPackage && /\.unitypackage(\.gz)?$/i.test(nested)) todo.push(nested)
        else leftOut.add(nested)
      }
    } catch {
      result.unpackFailures.push({ name: done.name, code: 'failed', detail: 'scan' })
      continue
    }
    result.unpacked.push({ name: done.name, files: done.files, bytes: done.bytes, models: count, reused: !!done.reused })
  }
  result.models = [...models]
  result.archives = leftOut.size
  return result
}

// The remembered models as the gallery lists them. `portraitFor(path)` gives the cache file name of a portrait.
// The picture's address carries its change time, so a new portrait shows up and an unchanged one is not fetched again.
async function galleryItems(list, { thumbsDir, thumbName, base }) {
  const paths = (Array.isArray(list) ? list : []).filter(item => typeof item === 'string' && item)
  return Promise.all(paths.map(async path => {
    const portrait = await stat(join(thumbsDir, thumbName(path))).then(info => info.mtimeMs, () => null)
    return {
      path, name: modelLabel(path), file: path.replace(/^.*[\\/]/, ''), folder: path.replace(/[\\/][^\\/]*$/, ''),
      kind: kindOf(path),
      thumb: portrait === null ? null : base + '/thumb/' + thumbName(path) + '?' + Math.round(portrait),
      missing: !(await stat(path).then(info => info.isFile(), () => false)),
    }
  }))
}

module.exports = { collectModels, galleryItems, MAX_INPUTS, UNPACK_BUDGET }
