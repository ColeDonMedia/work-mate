// Reads which pieces a Unity prefab has switched off, so a converted character starts with the outfit its maker chose.
// Text in, plain data out. The text comes from a downloaded package: nothing is trusted and what cannot be read is skipped.
// A prefab says this in two ways: its own GameObjects (by name), or changes laid over the model (by Unity's file ID).

const MAX = 1000 // most names or IDs kept for one model

// A YAML scalar as Unity writes it: plain, 'single quoted' or "double quoted" with \uXXXX and \xXX (Japanese names).
function scalar(text) {
  const value = String(text ?? '').trim()
  if (value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replace(/''/g, "'")
  if (value.startsWith('"') && value.endsWith('"')) {
    try { return JSON.parse(value.replace(/\\x([0-9a-fA-F]{2})/g, '\\u00$1')) } catch { return value.slice(1, -1) }
  }
  return value
}

// The separate records of a Unity YAML file -> [{ type, id, body }]
function documents(text) {
  const parts = String(text).split(/^--- !u!(\d+) &(-?\d+)[^\n]*$/m)
  const docs = []
  for (let i = 1; i < parts.length; i += 3) docs.push({ type: Number(parts[i]), id: parts[i + 1], body: parts[i + 2] })
  return docs
}

const reference = (body, field) => new RegExp(`^\\s*${field}:\\s*\\{fileID:\\s*(-?\\d+)`, 'm').exec(body)?.[1]

// -> { off: names of switched-off pieces, on: names of shown ones, changes: [{ guid, id }] } (changes are "switch off" only)
function parsePrefab(text) {
  const objects = new Map() // id -> { name, active }
  const transforms = new Map() // id -> { object, father }
  const transformOf = new Map() // object id -> transform id
  const renderers = [] // { object, enabled }
  const changes = []
  for (const { type, id, body } of documents(text)) {
    if (type === 1) {
      const name = /^\s*m_Name:[ \t]*(.*?)\s*$/m.exec(body)?.[1]
      if (name !== undefined) objects.set(id, { name: scalar(name).slice(0, 200), active: !/^\s*m_IsActive:\s*0\b/m.test(body) })
    } else if (type === 4) {
      const object = reference(body, 'm_GameObject')
      transforms.set(id, { object, father: reference(body, 'm_Father') })
      if (object) transformOf.set(object, id)
    } else if (type === 23 || type === 137) {
      renderers.push({ object: reference(body, 'm_GameObject'), enabled: !/^\s*m_Enabled:\s*0\b/m.test(body) })
    } else if (type === 1001) {
      const change = /target:\s*\{fileID:\s*(-?\d+),\s*guid:\s*([0-9a-f]{32}),\s*type:\s*\d+\}\s*propertyPath:\s*(m_IsActive|m_Enabled)\s+value:\s*0\b/g
      for (const [, target, guid] of body.matchAll(change)) if (changes.length < MAX) changes.push({ guid, id: target })
    }
  }
  // Switched off itself, or sitting under something that is. `seen` stops a file whose parents go in a circle.
  const activeInTree = object => {
    const seen = new Set()
    for (let current = object; current && !seen.has(current); current = transforms.get(transforms.get(transformOf.get(current))?.father)?.object) {
      seen.add(current)
      if (objects.get(current)?.active === false) return false
    }
    return true
  }
  const off = new Set()
  const on = new Set()
  for (const { object, enabled } of renderers) {
    const name = objects.get(object)?.name
    if (name) (enabled && activeInTree(object) ? on : off).add(name)
  }
  return { off: [...off].filter(name => !on.has(name)).slice(0, MAX), on: [...on], changes }
}

// Older Unity kept a table of file IDs and names in the FBX .meta, in one of two layouts. -> Map id -> object name
function idNames(metaText) {
  const names = new Map()
  const text = String(metaText)
  const recycled = /^([ \t]*)fileIDToRecycleName:\s*\n((?:\1[ \t]+.*\n?)*)/m.exec(text)?.[2] ?? ''
  for (const [, id, name] of recycled.matchAll(/^[ \t]*(-?\d+):[ \t]*(.+?)\s*$/gm)) names.set(id, name)
  for (const [, id, name] of text.matchAll(/- first:\s*\n\s*(?:1|137|23):\s*(-?\d+)\s*\n\s*second:[ \t]*(.+?)\s*$/gm)) names.set(id, name)
  return names
}

// The pieces switched off for one model: the prefab named like the model, else what all its prefabs agree on, else nothing.
// prefabs: [{ file, text }]; guid: the model's. -> { names, ids } or null
function switchedOff({ prefabs, guid, stem, metaText }) {
  const table = idNames(metaText)
  const candidates = []
  for (const { file, text } of prefabs) {
    if (!text.includes(guid)) continue
    const { off, changes } = parsePrefab(text)
    const names = new Set(off)
    const ids = new Set()
    for (const change of changes) {
      if (change.guid !== guid) continue
      const name = table.get(change.id)
      if (name && !name.startsWith('//')) names.add(name)
      else if (!name) ids.add(change.id)
    }
    candidates.push({ file, names: [...names].sort(), ids: [...ids].sort() })
  }
  const named = candidates.filter(candidate => candidate.file.toLowerCase() === stem.toLowerCase())
  const pool = named.length ? named : candidates
  const answer = entry => JSON.stringify([entry.names, entry.ids])
  if (!pool.length || pool.some(entry => answer(entry) !== answer(pool[0]))) return null
  const { names, ids } = pool[0]
  return names.length || ids.length ? { names, ids } : null
}

module.exports = { scalar, documents, parsePrefab, idNames, switchedOff }
