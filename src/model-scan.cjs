// Finds avatar models inside a folder the user chose or dropped: .vrm, .glb, .gltf, .fbx, .obj, .dae, .pmx and Live2D .model3.json.
// It only reads folder listings. It never opens, changes or deletes a file, does not follow symbolic links,
// and stops at fixed limits, so a drive root cannot keep it busy for long.
const { basename, dirname, extname, join } = require('node:path')
const { readdir, realpath } = require('node:fs/promises')
const { t, tp } = require('./i18n.cjs')

const MODEL_FILE = /\.(vrm|glb|gltf|fbx|obj|dae|pmx|model3\.json)$/i
const ARCHIVE_FILE = /\.(zip|rar|7z|unitypackage(\.gz)?)$/i
// Pictures and videos work as characters too, but a folder is full of textures: only one given by itself counts.
const PICTURE_FILE = /\.(png|apng|gif|jpe?g|webp|avif|webm|mp4)$/i
// Folders that never hold a model the user means to keep.
const SKIPPED_FOLDERS = new Set(['node_modules', '.git', '$recycle.bin', 'system volume information', '__macosx'])
const LIMITS = { maxDepth: 10, maxEntries: 200000, maxModels: 1000 }
// A Live2D file is often just model3.json inside a folder named after the character.
const GENERIC_STEMS = new Set(['', 'model', 'model3', 'index', 'main', 'runtime', 'character'])

const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })

// 'live2d', 'vrm', 'gltf' (.glb and .gltf), 'basic3d' (.fbx, .obj, .dae, .pmx), 'image' or 'video'.
function kindOf(path) {
  const lower = String(path).toLowerCase()
  if (lower.endsWith('.model3.json')) return 'live2d'
  if (lower.endsWith('.vrm')) return 'vrm'
  if (/\.(glb|gltf)$/.test(lower)) return 'gltf'
  if (/\.(fbx|obj|dae|pmx)$/.test(lower)) return 'basic3d' // loads, but without a VRM's face shapes, eyes or built-in motions
  if (/\.(webm|mp4)$/.test(lower)) return 'video'
  return 'image'
}

// The name a person would give the character: the file name without its ending, or the folder's name for a
// Live2D file that is only called "model".
function modelLabel(path) {
  const name = basename(String(path))
  const live2d = /\.model3\.json$/i.test(name)
  const stem = name.slice(0, name.length - (live2d ? '.model3.json'.length : extname(name).length))
  if (live2d && GENERIC_STEMS.has(stem.toLowerCase())) return basename(dirname(path)) || stem || name
  return stem || name
}

const isArchive = path => ARCHIVE_FILE.test(String(path))

async function scanForModels(folder, limits = {}) {
  const { maxDepth, maxEntries, maxModels } = { ...LIMITS, ...limits }
  const root = await realpath(folder)
  const models = []
  let seen = 0, stopped = null, tooDeep = 0, unreadable = 0
  const archiveFiles = []
  const visit = async (directory, depth) => {
    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch {
      unreadable++
      return
    }
    entries.sort(byName)
    const folders = []
    for (const entry of entries) {
      if (stopped) return
      if (++seen > maxEntries) {
        stopped = 'entries'
        return
      }
      if (entry.isFile() && MODEL_FILE.test(entry.name)) {
        if (models.length >= maxModels) {
          stopped = 'models'
          return
        }
        models.push({ path: join(directory, entry.name), kind: kindOf(entry.name) })
      } else if (entry.isFile() && ARCHIVE_FILE.test(entry.name)) {
        archiveFiles.push(join(directory, entry.name)) // not opened: it is only listed, so the person is told it was left out
      } else if (entry.isDirectory() && !SKIPPED_FOLDERS.has(entry.name.toLowerCase())) {
        folders.push(entry)
      }
    }
    for (const entry of folders) {
      if (stopped) return
      if (depth >= maxDepth) tooDeep++
      else await visit(join(directory, entry.name), depth + 1)
    }
  }
  await visit(root, 0)
  return { root, models, stopped, tooDeep, unreadable, archiveFiles, archives: archiveFiles.length }
}

// Why one archive could not be unpacked, in a few words. `code` and `detail` come from unpack-core's UnpackError.
function reasonText(code, detail = '') {
  switch (code) {
    case 'password': return t('password protected')
    case 'corrupt': return t('damaged or incomplete')
    case 'unsupported': return t('compressed in a way WorkMate cannot read')
    case 'volume': return t('part of a split archive')
    case 'too_big': return detail === 'file' ? t('holds a file over 512 MB') : detail === 'memory' ? t('too big to unpack') : t('over 2 GB when unpacked')
    case 'too_many': return t('holds more than 20,000 files')
    case 'disk_full': return t('not enough free disk space')
    case 'budget': return t('over the 8 GB limit for one add')
    case 'empty': return t('has no files in it')
    default: return t('could not be read')
  }
}

// 'Unpacking pack.zip (2 of 5)… 1,204 files' while an archive is being unpacked. `state` comes from the unpacker.
function describeProgress({ name = 'archive', index = 1, total = 1, files = 0 } = {}) {
  const vars = { name: shortName(name), index, total }
  if (total > 1) {
    if (!files) return t('Unpacking {name} ({index} of {total})…', vars)
    return tp(files, 'Unpacking {name} ({index} of {total})… {n} file', 'Unpacking {name} ({index} of {total})… {n} files', vars)
  }
  if (!files) return t('Unpacking {name}…', vars)
  return tp(files, 'Unpacking {name}… {n} file', 'Unpacking {name}… {n} files', vars)
}

function sizeText(bytes) {
  const mb = bytes / (1024 * 1024)
  if (mb >= 1024) return (mb / 1024).toFixed(1) + ' GB'
  if (mb >= 1) return Math.round(mb) + ' MB'
  return Math.max(1, Math.round(bytes / 1024)) + ' KB'
}

const shortName = name => (name.length > 40 ? name.slice(0, 39) + '…' : name)

// What to tell the person after a folder or drop was added to the gallery. `found` is the models seen,
// `added` the ones that are new, `skipped` the new ones that did not fit. `archives` is the zip, rar or 7z files left out;
// `unpacked` and `unpackFailures` are what became of the ones that were opened, `skippedFiles` the files inside them
// that were not taken (unsafe or repeated names, links).
function describeAdd({
  found, added, skipped = 0, stopped = null, tooDeep = 0, capacity = LIMITS.maxModels, archives = 0, folders = 1,
  unpacked = [], unpackFailures = [], skippedFiles = 0, cancelled = 0,
}) {
  const parts = []
  const already = found - added - skipped
  const fresh = unpacked.filter(item => !item.reused)
  const tried = unpacked.length + unpackFailures.length
  const cancelNote = cancelled ? tp(cancelled, 'Cancelled. {n} archive was not unpacked.', 'Cancelled. {n} archives were not unpacked.') : ''
  if (cancelled && !found) parts.push(cancelNote) // "No models found" would blame the archives
  else if (!found && !archives && !tried) parts.push(folders > 1 ? t('No models found in these folders.') : folders === 1 ? t('No models found in that folder.') : t('No models found.'))
  else if (!found) parts.push(unpacked.length && !folders ? (unpacked.length === 1 ? t('No models found in the unpacked archive.') : t('No models found in the unpacked archives.')) : t('No models found.'))
  else if (added) parts.push(already > 0
    ? tp(added, 'Added {n} model ({already} already there).', 'Added {n} models ({already} already there).', { already })
    : tp(added, 'Added {n} model.', 'Added {n} models.'))
  else if (!skipped) parts.push(tp(found, 'All {n} model was already in the gallery.', 'All {n} models were already in the gallery.'))
  if (!found && unpacked.some(item => /\.unitypackage(\.gz)?$/i.test(item.name))) parts.push(t('A Unity package keeps its avatar in Unity\'s own format. In Unity, export the avatar as a VRM (with UniVRM) or as an FBX file, then add that file.'))
  if (cancelled && found) parts.push(cancelNote)
  if (skipped) parts.push(tp(skipped, '{n} model did not fit; the gallery holds {capacity}. Remove some, then add the folder again.', '{n} models did not fit; the gallery holds {capacity}. Remove some, then add the folder again.', { capacity }))
  if (fresh.length) parts.push(tp(fresh.length, 'Unpacked {n} archive ({size} on disk).', 'Unpacked {n} archives ({size} on disk).', { size: sizeText(fresh.reduce((sum, item) => sum + (item.bytes || 0), 0)) }))
  if (unpackFailures.length) {
    const shown = unpackFailures.slice(0, 3).map(item => t('{name} ({reason})', { name: shortName(item.name), reason: reasonText(item.code, item.detail) }))
    const more = unpackFailures.length - shown.length
    const [a, b, c] = shown
    const list = more ? tp(more, '{a}, {b}, {c} and {n} more', '{a}, {b}, {c} and {n} more', { a, b, c })
      : shown.length === 1 ? a : shown.length === 2 ? t('{a} and {b}', { a, b }) : t('{a}, {b} and {c}', { a, b, c })
    parts.push(tp(unpackFailures.length, '{n} archive could not be unpacked: {list}.', '{n} archives could not be unpacked: {list}.', { list }))
    const one = unpackFailures.length === 1
    const codes = new Set(unpackFailures.map(item => item.code))
    if ([...codes].some(code => !['disk_full', 'budget', 'empty'].includes(code))) parts.push(one ? t('Unpack it with another program, then add what it holds.') : t('Unpack them with another program, then add what they hold.'))
    if (codes.has('disk_full')) parts.push(one ? t('Free some disk space, then add it again.') : t('Free some disk space, then add them again.'))
    if (codes.has('budget')) parts.push(one ? t('Add it again on its own.') : t('Add them again on their own.'))
  }
  if (archives) parts.push(tp(archives, '{n} archive was left out: 7z files and archives inside archives are not unpacked. Extract it, then add what it holds.', '{n} archives were left out: 7z files and archives inside archives are not unpacked. Extract them, then add what they hold.'))
  if (skippedFiles) parts.push(tp(skippedFiles, '{n} file inside archives was skipped (unsafe or repeated names, or links).', '{n} files inside archives were skipped (unsafe or repeated names, or links).'))
  if (stopped === 'models') parts.push(t('Stopped after {limit} models in the scan; there may be more.', { limit: LIMITS.maxModels }))
  else if (stopped === 'entries') parts.push(t('Stopped looking after {limit} files; choose a smaller folder.', { limit: LIMITS.maxEntries }))
  if (tooDeep) parts.push(t('Folders nested deeper than {levels} levels were skipped.', { levels: LIMITS.maxDepth }))
  return parts.join(' ')
}

module.exports = { scanForModels, kindOf, modelLabel, isArchive, describeAdd, describeProgress, reasonText, sizeText, MODEL_FILE, PICTURE_FILE, LIMITS }
