// The file-system side of "Make ready to use": where an FBX model's textures can be (the whole folder of the Unity package
// it came from), a map of the pictures found there by file name, and a fresh name for the VRM that is written.
// It only reads the person's files; the new VRM goes into the app's own folder and nothing is overwritten.
const { readdir, mkdir, writeFile, readFile, stat } = require('node:fs/promises')
const { existsSync } = require('node:fs')
const { join, dirname, relative, sep, parse, basename } = require('node:path')
const { NOTES_FILE } = require('./unity-notes.cjs')

const PICTURE = /\.(png|jpe?g|webp|psd|tga|bmp)$/i // what the page can read (PSD through psd.mjs, TGA through three.js)
const LIMITS = { files: 5000, depth: 8 }

// A model unpacked from an archive lives at <unpackedRoot>/<one folder per archive>/...: that folder is the search root.
// Anything else searches the folder the file is in and the one above it (a Unity project keeps models and Textures side
// by side), never higher and never a drive's top folder, so it can't wander over the whole disk.
function textureRoot(file, unpackedRoot) {
  if (unpackedRoot) {
    const rel = relative(unpackedRoot, file)
    if (rel && !rel.startsWith('..') && !/^[a-z]:/i.test(rel)) {
      const first = rel.split(sep)[0]
      if (first && first !== basename(file)) return join(unpackedRoot, first)
    }
  }
  const own = dirname(file)
  const up = dirname(own)
  if (up === own || dirname(up) === up) return own
  // Step up only when the layout looks like a Unity pack (a Models-style folder, or a Textures folder next to it), so a loose
  // file in Downloads never makes the search cover the whole home folder.
  const looksLikePack = /^(models?|meshes|mesh|fbx)$/i.test(basename(own)) || ['Textures', 'Materials'].some(name => existsSync(join(up, name)))
  return looksLikePack ? up : own
}

// -> { 'name.png': 'Sub/Folder/name.png' } (lower-case name; the shallowest copy wins; paths use /)
async function findTextures(root) {
  const found = {}
  let seen = 0
  const walk = async (dir, depth) => {
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    const folders = []
    for (const entry of entries) {
      if (++seen > LIMITS.files) return
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) folders.push(entry.name)
      else if (entry.isFile() && PICTURE.test(entry.name)) {
        const key = entry.name.toLowerCase()
        if (!Object.hasOwn(found, key)) found[key] = relative(root, join(dir, entry.name)).split(sep).join('/')
      }
    }
    if (depth < LIMITS.depth) for (const name of folders) await walk(join(dir, name), depth + 1)
  }
  await walk(root, 0)
  return found
}

// The swaying chains from the notes, with every value checked: the file sits in an unpacked download.
function swayChains(list) {
  const within = (value, low, high) => (Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : low)
  return (Array.isArray(list) ? list.slice(0, 2000) : []).flatMap(chain => {
    const joints = Array.isArray(chain?.joints) ? chain.joints.filter(name => typeof name === 'string').slice(0, 200) : []
    if (joints.length < 2) return []
    return [{ joints, stiffness: within(chain.stiffness, 0, 4), dragForce: within(chain.dragForce, 0, 1), gravityPower: within(chain.gravityPower, 0, 1), up: chain.up === true, hitRadius: within(chain.hitRadius, 0, 0.1), collide: chain.collide === true }]
  })
}

// What Unity noted about this model (see unity-notes.cjs), with picture paths given from the texture root like the others.
// -> { humanoid, bones, materials, byName, hidden, physics } or null when it did not come from a Unity package or nothing was noted.
async function readUnityNotes(file, unpackedRoot) {
  if (!unpackedRoot) return null
  const root = textureRoot(file, unpackedRoot)
  const parts = relative(root, file).split(sep)
  if (parts.length < 2 || relative(unpackedRoot, root).startsWith('..')) return null
  const [stem, ...rest] = parts
  try {
    const notes = join(root, stem, NOTES_FILE)
    if ((await stat(notes)).size > 8 * 1024 * 1024) return null
    const { models, materials } = JSON.parse(await readFile(notes, 'utf8'))
    const key = rest.join('/')
    const strings = list => (Array.isArray(list) ? list.filter(item => typeof item === 'string').slice(0, 1000) : [])
    const model = Object.hasOwn(models, key) ? models[key] : null
    const under = path => (typeof path === 'string' ? `${stem}/${path}` : null)
    const picture = part => (part && part.map && part.map !== 'main' ? { ...part, map: under(part.map) } : part)
    const toon = settings => (settings ? { ...settings, shade: picture(settings.shade), glow: picture(settings.glow) } : null)
    const place = map => Object.fromEntries(Object.entries(map ?? {}).map(([name, info]) => [name, { ...info, texture: under(info?.texture), ...(info?.toon ? { toon: toon(info.toon) } : {}) }]))
    return { humanoid: model?.humanoid === true, built: model?.built === true, bones: model?.bones ?? {}, materials: place(model?.materials), byName: place(materials), hidden: { names: strings(model?.hidden?.names), ids: strings(model?.hidden?.ids) }, physics: swayChains(model?.physics) }
  } catch {
    return null
  }
}

// Writes `bytes` to <dir>/<stem>.vrm, or <stem> (2).vrm and so on if that name is taken. -> the path written
async function saveVrm(dir, sourceName, bytes) {
  await mkdir(dir, { recursive: true })
  const stem = parse(sourceName).name.replace(/[^\p{L}\p{N} ._()-]/gu, '_').slice(0, 80) || 'avatar'
  for (let n = 1; n < 1000; n++) {
    const path = join(dir, n === 1 ? `${stem}.vrm` : `${stem} (${n}).vrm`)
    try {
      await writeFile(path, bytes, { flag: 'wx' })
      return path
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
    }
  }
  throw new Error('Too many files with that name.')
}

module.exports = { textureRoot, findTextures, readUnityNotes, saveVrm }
