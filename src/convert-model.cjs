// The file-system side of "Make ready to use": where an FBX model's textures can be (the whole folder of the Unity package
// it came from), a map of the pictures found there by file name, and a fresh name for the VRM that is written.
// It only reads the person's files; the new VRM goes into the app's own folder and nothing is overwritten.
const { readdir, mkdir, writeFile } = require('node:fs/promises')
const { existsSync } = require('node:fs')
const { join, dirname, relative, sep, parse, basename } = require('node:path')

const PICTURE = /\.(png|jpe?g|webp|psd)$/i // what the page can read (PSD through psd.mjs); TGA is not among them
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

module.exports = { textureRoot, findTextures, saveVrm }
