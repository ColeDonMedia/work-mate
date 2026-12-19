// The user's own animation clips (.vrma and .vmd), from two places:
//   the animation folder  one folder, scanned for clips (the choice is remembered in settingsPath)
//   imported clips        single files added by import or drop, remembered in clipsPath (a short list of paths)
// A clip can have music: an .mp3, .ogg or .wav with the same name in the same folder. Music is only ever read
// through audioFor(id), so the page cannot ask for any other file. Nothing here writes to or deletes a user's file.
const { basename, dirname, extname, join, relative } = require('node:path')
const { createHash } = require('node:crypto')
const { readFile, readdir, realpath, stat } = require('node:fs/promises')
const { saveFile } = require('./save-file.cjs')

const CLIP = /\.(vrma|vmd)$/i
const AUDIO_EXTENSIONS = ['.mp3', '.ogg', '.wav'] // the first one that exists is used
const MAX_AUDIO_BYTES = 64 * 1024 * 1024 // the page holds the whole track in memory
const MAX_IMPORTED = 100
const IGNORED_ERRORS = ['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM']

const idFor = file => createHash('sha256').update(file).digest('hex')
const formatOf = file => (/\.vmd$/i.test(file) ? 'vmd' : 'vrma')
const byName = (a, b) => basename(a.name).localeCompare(basename(b.name), undefined, { numeric: true }) || a.name.localeCompare(b.name)

// The music file next to a clip: given the names in that folder, the one that is the clip's name plus a sound extension.
function audioNameFor(clipName, names) {
  const stem = clipName.slice(0, clipName.length - extname(clipName).length).toLowerCase()
  const lower = new Map(names.map(name => [name.toLowerCase(), name]))
  for (const extension of AUDIO_EXTENSIONS) {
    const found = lower.get(stem + extension)
    if (found) return found
  }
  return null
}

// Two clips can show the same name (a .vrma and a .vmd of one dance, or the same name in two folders). A clash adds
// the file type, or the folder when the types are the same, so each entry can be told apart in a menu.
function disambiguate(entries) {
  const groups = new Map()
  for (const entry of entries) {
    const key = entry.name.toLowerCase()
    groups.set(key, [...(groups.get(key) ?? []), entry])
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue
    const distinct = new Set(group.map(entry => entry.format)).size === group.length
    for (const entry of group) entry.name += distinct ? ` (${extname(entry.file)})` : ` (${basename(dirname(entry.file))}${extname(entry.file)})`
  }
}

function createAnimationLibrary(settingsPath, base, clipsPath) {
  let folder
  let files = new Map()
  let shelf = null // imported clip paths, oldest first; read from clipsPath when first needed

  async function usableAudio(directory, names, clipName) {
    const name = audioNameFor(clipName, names)
    if (!name) return null
    const file = join(directory, name)
    try {
      const info = await stat(file)
      return info.isFile() && info.size > 0 && info.size <= MAX_AUDIO_BYTES ? file : null
    } catch {
      return null
    }
  }

  async function scan(root) {
    const found = []
    const visit = async directory => {
      const entries = await readdir(directory, { withFileTypes: true })
      const names = entries.filter(entry => entry.isFile()).map(entry => entry.name)
      for (const entry of entries) {
        const file = join(directory, entry.name)
        if (entry.isDirectory()) {
          await visit(file)
        } else if (entry.isFile() && CLIP.test(entry.name)) {
          found.push({
            file, name: relative(root, file).replace(CLIP, ''), format: formatOf(entry.name),
            audioFile: await usableAudio(directory, names, entry.name),
          })
        }
      }
    }
    await visit(root)
    disambiguate(found)
    return new Map(found.map(entry => [idFor(entry.file), { id: idFor(entry.file), ...entry }]))
  }

  // One read, shared: two windows that ask at the same moment (a start with several characters) both wait for it,
  // instead of the second one seeing the empty list that stands in while the file is being read.
  let shelfRead = null
  function loadShelf() {
    shelfRead ??= (async () => {
      let saved = []
      if (clipsPath) {
        try {
          const parsed = JSON.parse(await readFile(clipsPath, 'utf8'))
          saved = (Array.isArray(parsed?.files) ? parsed.files : [])
            .filter(file => typeof file === 'string' && CLIP.test(file)).slice(-MAX_IMPORTED)
        } catch {
          // No list yet, or a damaged one: start with none. Clips that were imported can be imported again.
        }
      }
      shelf = saved
    })()
    return shelfRead
  }

  const saveShelf = () => clipsPath ? saveFile(clipsPath, JSON.stringify({ version: 1, files: shelf })) : Promise.resolve()

  // Where each imported clip stands now: its file may have moved, and its music may have appeared or gone.
  async function importedEntries() {
    const folders = new Map()
    const namesIn = async directory => {
      if (!folders.has(directory)) folders.set(directory, readdir(directory).catch(() => []))
      return folders.get(directory)
    }
    const entries = await Promise.all(shelf.map(async file => {
      const present = await stat(file).then(info => info.isFile(), () => false)
      const directory = dirname(file)
      return {
        id: idFor(file), file, name: basename(file).replace(CLIP, ''), format: formatOf(file), missing: !present,
        audioFile: present ? await usableAudio(directory, await namesIn(directory), basename(file)) : null,
      }
    }))
    disambiguate(entries)
    return entries
  }

  // What the page sees of a clip: no file path, only addresses that answer through this module.
  const shown = ({ id, name, format, missing, audioFile }) => ({
    id, name, format, missing: !!missing,
    url: missing ? null : base + '/library-motion/' + id,
    audio: audioFile ? base + '/clip-audio/' + id : null,
  })

  async function listing() {
    await loadShelf()
    const imported = (await importedEntries()).sort(byName)
    return {
      configured: !!folder,
      motions: [...files.values()].sort(byName).map(shown),
      imported: imported.map(shown),
    }
  }

  const importedFile = id => shelf.find(file => idFor(file) === id)
  const importedAudio = async file => {
    const directory = dirname(file)
    return usableAudio(directory, await readdir(directory).catch(() => []), basename(file))
  }

  return {
    async refresh() {
      try {
        folder ??= await readFile(settingsPath, 'utf8')
        files = await realpath(folder) === folder ? await scan(folder) : new Map()
      } catch (error) {
        if (!IGNORED_ERRORS.includes(error.code)) throw error
        files = new Map()
      }
      return listing()
    },
    async install(selected) {
      const root = await realpath(selected)
      const found = await scan(root)
      await saveFile(settingsPath, root)
      folder = root
      files = found
      return listing()
    },
    // Remember clip files picked or dropped by the user. `added` lists the ids of the clips taken, in the order given.
    // Anything that is not a readable .vrma or .vmd file is skipped.
    async addClips(paths) {
      await loadShelf()
      const added = []
      for (const given of (Array.isArray(paths) ? paths : []).slice(0, MAX_IMPORTED)) {
        if (typeof given !== 'string' || !CLIP.test(given)) continue
        try {
          const file = await realpath(given)
          if (!CLIP.test(file) || !(await stat(file)).isFile()) continue
          shelf = [...shelf.filter(known => known !== file), file]
          added.push(idFor(file))
        } catch {
          // A file that vanished or cannot be read is skipped.
        }
      }
      shelf = shelf.slice(-MAX_IMPORTED)
      const kept = new Set(shelf.map(idFor))
      if (added.length) await saveShelf()
      return { ...(await listing()), added: added.filter(id => kept.has(id)) }
    },
    // Forget every imported clip. The files themselves stay where they are.
    async forgetClips() {
      await loadShelf()
      shelf = []
      await saveShelf()
      return listing()
    },
    async fileFor(id) {
      await loadShelf()
      const file = files.get(id)?.file ?? importedFile(id)
      try {
        return file && await realpath(file) === file ? file : null
      } catch {
        return null
      }
    },
    // The music file of a clip, or null.
    async audioFor(id) {
      await loadShelf()
      const own = importedFile(id)
      const file = files.get(id)?.audioFile ?? (own ? await importedAudio(own) : null)
      try {
        return file && await realpath(file) === file ? file : null
      } catch {
        return null
      }
    },
  }
}

module.exports = { createAnimationLibrary, audioNameFor, MAX_IMPORTED, MAX_AUDIO_BYTES }
