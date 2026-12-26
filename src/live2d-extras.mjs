// Many Live2D models ship a model3.json with no expression or motion list and keep the files next to it
// (the VTube Studio layout). This builds the lists from the folder scan and the model's VTube Studio file, so the
// viewer can offer them. Pure functions, covered by unit tests.

import { t } from './i18n.cjs'

export const IDLE_GROUP = 'Idle' // The group the Cubism motion manager restarts by itself.
export const MAX_ITEMS = 100
const MAX_NAME = 80

const lastPart = file => String(file).split('/').pop()
const stem = (file, pattern) => lastPart(file).replace(pattern, '')
const sameFile = (a, b) => typeof a === 'string' && typeof b === 'string' && a !== '' && lastPart(a).toLowerCase() === lastPart(b).toLowerCase()
const hasEntries = value => Array.isArray(value) ? value.length > 0 : !!value && typeof value === 'object' && Object.keys(value).length > 0

// Each segment is encoded, so a name with "#", "?" or "%" still reaches the right file.
export const encodePath = file => String(file).split('/').map(encodeURIComponent).join('/')

// Gives every name a unique form (a second "Smile" becomes "Smile 2"); `reserved` names are never handed out.
function uniqueNames(names, reserved = []) {
  const used = new Set(reserved.map(name => name.toLowerCase()))
  return names.map(name => {
    const base = String(name).trim().slice(0, MAX_NAME) || t('Unnamed')
    let candidate = base, n = 2
    while (used.has(candidate.toLowerCase())) candidate = `${base} ${n++}`
    used.add(candidate.toLowerCase())
    return candidate
  })
}

// What the VTube Studio file says: display names by file, the idle motion, and the order the author set up.
export function readVTube(vtube) {
  const result = { expressionNames: new Map(), motionNames: new Map(), order: [], idle: '' }
  if (!vtube || typeof vtube !== 'object') return result
  const hotkeys = Array.isArray(vtube.Hotkeys) ? vtube.Hotkeys : []
  for (const key of hotkeys) {
    if (!key || typeof key.File !== 'string' || !key.File) continue
    const name = typeof key.Name === 'string' ? key.Name.trim() : ''
    const file = lastPart(key.File).toLowerCase()
    if (key.Action === 'ToggleExpression') {
      if (!result.expressionNames.has(file)) result.expressionNames.set(file, name)
      result.order.push(file)
    } else if (key.Action === 'TriggerAnimation' || key.Action === 'ChangeIdleAnimation') {
      if (name && !result.motionNames.has(file)) result.motionNames.set(file, name)
      if (key.Action === 'ChangeIdleAnimation' && !result.idle) result.idle = key.File
    }
  }
  const fromReferences = vtube.FileReferences?.IdleAnimation
  if (typeof fromReferences === 'string' && fromReferences) result.idle = fromReferences
  return result
}

// addLooseFiles(settings, listing, vtube) -> { settings, idle, labels, added }
//   - settings: the parsed model3.json; it is copied, never changed.
//   - listing: { expressions: [relative path], motions: [relative path] } from the folder scan.
//   - vtube: the parsed VTube Studio file, or null.
// Loose files are used only for a kind the model does not list itself: a model that lists its own expressions keeps
// them, one that lists its own motions keeps those. The idle motion goes in the `Idle` group, so the library plays
// and restarts it by itself; every other motion gets a group of its own named after the file (or the VTube hotkey).
// `labels` maps a group to the text for the animation menu; `idle` is the label the idle motion shows, or ''.
export function addLooseFiles(settings, listing = {}, vtube = null) {
  const copy = JSON.parse(JSON.stringify(settings ?? {}))
  const references = copy.FileReferences && typeof copy.FileReferences === 'object' ? copy.FileReferences : (copy.FileReferences = {})
  const info = readVTube(vtube)
  const out = { settings: copy, idle: '', labels: {}, added: { expressions: 0, motions: 0 } }

  const files = (listing.expressions ?? []).filter(file => typeof file === 'string')
  if (!hasEntries(references.Expressions) && files.length) {
    // The author's hotkey order first, then the rest in folder order.
    const rank = file => {
      const at = info.order.indexOf(lastPart(file).toLowerCase())
      return at < 0 ? Infinity : at
    }
    const ordered = files.map((file, index) => ({ file, index })).sort((a, b) => rank(a.file) - rank(b.file) || a.index - b.index).map(item => item.file)
    const chosen = ordered.slice(0, MAX_ITEMS)
    const names = uniqueNames(chosen.map(file => info.expressionNames.get(lastPart(file).toLowerCase()) || stem(file, /\.exp3\.json$/i)), ['neutral'])
    references.Expressions = chosen.map((file, i) => ({ Name: names[i], File: encodePath(file) }))
    out.added.expressions = chosen.length
  }

  const motionFiles = (listing.motions ?? []).filter(file => typeof file === 'string')
  if (!hasEntries(references.Motions) && motionFiles.length) {
    const idleFile = motionFiles.find(file => sameFile(file, info.idle)) ?? motionFiles.find(file => stem(file, /\.motion3\.json$/i).toLowerCase() === 'idle')
    const others = motionFiles.filter(file => file !== idleFile)
    const motions = {}
    if (idleFile) {
      motions[IDLE_GROUP] = [{ File: encodePath(idleFile) }]
      const label = info.motionNames.get(lastPart(idleFile).toLowerCase()) || stem(idleFile, /\.motion3\.json$/i)
      out.idle = t('{label} (idle)', { label })
      out.labels[IDLE_GROUP] = out.idle
    }
    const chosen = others.slice(0, MAX_ITEMS - (idleFile ? 1 : 0))
    // "Idle" always belongs to the idle group, so another file called Idle becomes "Idle 2".
    const names = uniqueNames(chosen.map(file => info.motionNames.get(lastPart(file).toLowerCase()) || stem(file, /\.motion3\.json$/i)), [IDLE_GROUP, '__proto__'])
    chosen.forEach((file, i) => {
      motions[names[i]] = [{ File: encodePath(file) }]
      out.labels[names[i]] = names[i]
    })
    references.Motions = motions
    out.added.motions = chosen.length + (idleFile ? 1 : 0)
  }
  return out
}

// The files a model cannot be drawn without: its .moc3 and its textures, as its model3.json names them.
export function requiredFiles(settings) {
  const files = settings?.FileReferences
  return [files?.Moc, ...(Array.isArray(files?.Textures) ? files.Textures : [])].filter(file => typeof file === 'string' && file)
}
