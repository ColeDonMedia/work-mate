// Finds a model file that was moved or renamed, and rewrites the remembered paths to point at its new place.
// Nothing here moves, copies or deletes a person's file: it only searches a folder the person chose and reads names.
const { basename, dirname } = require('node:path')
const { scanForModels, kindOf } = require('./model-scan.cjs')
const { t } = require('./i18n.cjs')

const sameName = (a, b) => a.toLowerCase() === b.toLowerCase()
const depthOf = path => String(path).split(/[\\/]/).length

// Of the model files found in a folder, the one that is the missing file: the same file name (any letter case). A Live2D
// file called only "model3.json" is told apart by the name of the folder it sits in. Several matches: the same letter case
// first, then the one closest to the chosen folder, then the first by name, so the answer never depends on scan order.
// `found` is a list of paths. Returns a path, or null when nothing in it is the file.
function pickReplacement(missingPath, found) {
  const name = basename(String(missingPath))
  const kind = kindOf(missingPath)
  const candidates = (Array.isArray(found) ? found : []).filter(path => typeof path === 'string' && kindOf(path) === kind)
  let same = candidates.filter(path => sameName(basename(path), name))
  if (same.length > 1 && kind === 'live2d') {
    const folder = basename(dirname(String(missingPath)))
    const inFolder = same.filter(path => sameName(basename(dirname(path)), folder))
    if (inFolder.length) same = inFolder
  }
  if (!same.length) return null
  same.sort((a, b) => (basename(b) === name) - (basename(a) === name) || depthOf(a) - depthOf(b) || a.localeCompare(b))
  return same[0]
}

// Searches `folder` (and the folders inside it) for the missing file. -> { path } | { path: null, searched: how many models were looked at }
async function locateIn(folder, missingPath) {
  const scan = await scanForModels(folder)
  const path = pickReplacement(missingPath, scan.models.map(model => model.path))
  return path ? { path } : { path: null, searched: scan.models.length }
}

// The list with `from` replaced by `to`, in the same place. If `to` is already listed, `from` is just dropped.
function relocateInList(list, from, to) {
  const current = Array.isArray(list) ? list.filter(item => typeof item === 'string' && item) : []
  if (!current.includes(from) || from === to) return current
  if (current.includes(to)) return current.filter(item => item !== from)
  return current.map(item => (item === from ? to : item))
}

// The saved open characters with the one at `from` pointed at `to`.
function relocateCharacters(characters, from, to) {
  if (!Array.isArray(characters)) return characters
  return characters.map(entry => (entry && entry.path === from ? { ...entry, path: to } : entry))
}

// What to tell the person when a chosen folder does not hold the file.
function describeNotFound(missingPath, searched = 0) {
  const name = basename(String(missingPath))
  if (!searched) return t('There are no models in that folder. Choose the folder that holds {name}.', { name })
  return t('{name} is not in that folder or the folders inside it. Try another folder.', { name })
}

module.exports = { pickReplacement, locateIn, relocateInList, relocateCharacters, describeNotFound }
