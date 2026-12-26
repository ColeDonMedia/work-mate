// Reads what Unity wrote down about a package's models: which bone is which (the FBX .meta) and which picture and colour go
// on which material (.mat files). Text in, plain data out; the text comes from a downloaded package, so nothing here is
// trusted and a line it cannot read is skipped. No YAML library: only the few fields needed are picked out line by line.

const path = require('node:path')
const { switchedOff, scalar } = require('./unity-prefab.cjs')
const { toonSettings, placeToon } = require('./unity-toon.cjs')

const NOTES_FILE = '.workmate-unity.json'
const LIMITS = { meta: 2 * 1024 * 1024, mat: 256 * 1024, mats: 1000, models: 200, prefab: 4 * 1024 * 1024, prefabs: 100 }

// Unity's humanoid bone names to VRM's. Unity's thumb joints are one step further out than VRM's names.
function vrmBone(unityName) {
  const finger = /^(Left|Right) (Thumb|Index|Middle|Ring|Little) (Proximal|Intermediate|Distal)$/.exec(unityName)
  if (finger) {
    const [, side, which, joint] = finger
    const name = which === 'Thumb' ? { Proximal: 'Metacarpal', Intermediate: 'Proximal', Distal: 'Distal' }[joint] : joint
    return side.toLowerCase() + which + name
  }
  return /^[A-Z][A-Za-z]+$/.test(unityName) ? unityName[0].toLowerCase() + unityName.slice(1) : null
}

// -> { humanoid, bones: { vrmName: bone name in the model }, materials: { material name: guid of its .mat } }
function parseMeta(text) {
  const bones = {}
  const materials = {}
  const lines = String(text).split(/\r?\n/)
  const humanoid = lines.some(line => /^\s*animationType:\s*3\s*$/.test(line))
  let section = null // 'human' | 'external'
  let indent = 0
  let boneName = null
  let external = null // { type, name }
  for (const line of lines) {
    const start = /^(\s*)(human|externalObjects):\s*$/.exec(line)
    if (start) { section = start[2] === 'human' ? 'human' : 'external'; indent = start[1].length; continue }
    if (!section) continue
    const depth = line.length - line.trimStart().length
    if (line.trim() && depth <= indent && !line.trimStart().startsWith('-')) { section = null; continue }
    const field = /^\s*(?:- )?([A-Za-z]+):\s*(.*)$/.exec(line)
    if (!field) continue
    const [, key, value] = field
    if (section === 'human') {
      if (key === 'boneName') boneName = scalar(value)
      else if (key === 'humanName' && boneName) {
        const vrm = vrmBone(scalar(value))
        if (vrm) bones[vrm] = boneName.slice(0, 200)
        boneName = null
      }
    } else {
      if (key === 'first') external = {}
      else if (key === 'type' && external) external.type = value
      else if (key === 'name' && external) external.name = scalar(value)
      else if (key === 'second' && external) {
        const guid = /guid:\s*([0-9a-f]{32})/.exec(value)?.[1]
        if (guid && external.name && /Material$/.test(external.type ?? '')) materials[external.name.slice(0, 200)] = guid
        external = null
      }
    }
  }
  return { humanoid, bones, materials }
}

// -> { name, texture: guid | null, scale, offset, color: [r,g,b,a] | null, mode: 'cutout' | 'blend' | null, cutoff, doubleSided }
// or null when it is not a text material.
function parseMat(text) {
  if (!/^Material:/m.test(text)) return null
  const floats = {}
  const colors = {}
  const textures = {}
  let name = ''
  let queue = -1
  let slot = null
  for (const line of String(text).split(/\r?\n/)) {
    let match
    if ((match = /^\s*m_Name:\s*(.*)$/.exec(line))) name = scalar(match[1])
    else if ((match = /^\s*m_CustomRenderQueue:\s*(-?\d+)/.exec(line))) queue = Number(match[1])
    else if ((match = /^\s*- (_[A-Za-z0-9_]+):\s*$/.exec(line))) slot = match[1]
    else if ((match = /^\s*- (_[A-Za-z0-9_]+):\s*\{r:\s*([^,]+), g:\s*([^,]+), b:\s*([^,]+), a:\s*([^}]+)\}/.exec(line))) colors[match[1]] = match.slice(2).map(Number)
    else if ((match = /^\s*- (_[A-Za-z0-9_]+):\s*(-?[\d.eE+-]+)\s*$/.exec(line))) floats[match[1]] = Number(match[2])
    else if (slot && (match = /^\s*m_Texture:.*guid:\s*([0-9a-f]{32})/.exec(line))) (textures[slot] ??= {}).guid = match[1]
    else if (slot && (match = /^\s*m_(Scale|Offset):\s*\{x:\s*([^,]+), y:\s*([^}]+)\}/.exec(line))) (textures[slot] ??= {})[match[1].toLowerCase()] = [Number(match[2]), Number(match[3])]
  }
  const main = [textures._MainTex, textures._BaseMap, textures._BaseColorMap].find(entry => entry?.guid)
  const color = [colors._Color, colors._BaseColor].find(value => value?.every(Number.isFinite)) ?? null
  // Standard and lilToon say cut-out (1) or see-through (2+) outright; the render queue says the same for most others.
  const flag = floats._TransparentMode ?? floats._Mode
  const mode = flag === 1 || (queue >= 2450 && queue < 3000) ? 'cutout' : flag >= 2 || queue >= 3000 ? 'blend' : null
  const shader = /^\s*m_Shader:.*guid:\s*([0-9a-f]{32})/m.exec(text)?.[1] ?? null
  const toon = toonSettings({ shader, floats, colors, textures, keywords: /\bMTOON_OUTLINE_WIDTH_WORLD\b/.test(text) ? ['MTOON_OUTLINE_WIDTH_WORLD'] : [] })
  return {
    ...(toon ? { toon } : {}),
    name, texture: main?.guid ?? null,
    scale: main?.scale?.every(Number.isFinite) ? main.scale : [1, 1], offset: main?.offset?.every(Number.isFinite) ? main.offset : [0, 0],
    color, mode, cutoff: Number.isFinite(floats._Cutoff) ? floats._Cutoff : 0.5, doubleSided: floats._Cull === 0,
  }
}

// metas: [{ rel, text }] of the models; mats: [{ guid, file, text }]; prefabs: [{ file, text }];
// rels: Map guid -> path the file was written to.
// One .mat as the notes keep it, with textures as the paths they are unpacked to. -> { name, info } or null
function materialInfo(text, rels) {
  const parsed = parseMat(text)
  if (!parsed) return null
  const { name, texture, ...rest } = parsed
  const info = { ...rest, texture: (texture && rels.get(texture)) || null }
  if (rest.toon) info.toon = placeToon(rest.toon, rels)
  return { name, info }
}

function buildNotes({ metas, mats, rels, prefabs = [] }) {
  const byGuid = new Map()
  const materials = {}
  for (const { guid, file, text } of mats) {
    const found = materialInfo(text, rels)
    if (!found) continue
    const { name, info } = found
    byGuid.set(guid, info)
    const key = (name || file).toLowerCase()
    if (!Object.hasOwn(materials, key)) materials[key] = info
  }
  const models = {}
  const guids = new Map([...rels].map(([guid, rel]) => [rel, guid]))
  for (const { rel, text } of metas) {
    const meta = parseMeta(text)
    const own = {}
    for (const [name, guid] of Object.entries(meta.materials)) if (byGuid.has(guid)) own[name] = byGuid.get(guid)
    models[rel] = { humanoid: meta.humanoid, bones: meta.bones, materials: own }
    const guid = guids.get(rel)
    const hidden = guid && switchedOff({ prefabs, guid, stem: path.posix.basename(rel).replace(/\.[^.]+$/, ''), metaText: text })
    if (hidden) models[rel].hidden = hidden
  }
  return { version: 1, models, materials }
}

module.exports = { NOTES_FILE, LIMITS, scalar, vrmBone, parseMeta, parseMat, materialInfo, buildNotes }
