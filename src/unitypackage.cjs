// Unpacks the model and texture files out of a Unity .unitypackage (a gzip-compressed tar) into a folder, safely.
// Each asset is a folder `<guid>/` holding `asset` (the bytes) and `pathname` (its project path), and the order of
// entries is not guaranteed, so the file is read twice: pass 1 learns every guid's pathname and asset size, the
// planner then decides what to keep (same limits and name checks as zip/rar), and pass 2 writes only those assets.
// Links are never created, and no more bytes are written than a tar header declared.
// What Unity noted about bones and materials (unity-notes.cjs) is saved beside the files in one small JSON file.
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')
const { createPlanner, ensureSpace, targetFor, UnpackError, LIMITS } = require('./unpack-core.cjs')
const { buildNotes, materialInfo, parseMeta, NOTES_FILE, LIMITS: NOTE_LIMITS } = require('./unity-notes.cjs')
const { buildModel } = require('./unity-model.cjs')

const WANTED = /\.(vrm|glb|gltf|bin|fbx|obj|mtl|dae|png|jpe?g|webp|bmp|tga|gif|psd|model3\.json|moc3|physics3\.json|motion3\.json|exp3\.json|cdi3\.json|pose3\.json|userdata3\.json|vrma|bvh)$/i

const BLOCK = 512
const MAX_PATHNAME = 4096 // a pathname entry is a short line of text
const MAX_META = 1024 * 1024 // a GNU long name or PAX header
// gzip shrinks repeated bytes about a thousandfold, so what comes out of it needs its own caps.
const PACKAGE_LIMITS = { maxTarBytes: 8 * 1024 * 1024 * 1024, maxAssets: 100000 }

// ---- tar ----

const cString = bytes => {
  const end = bytes.indexOf(0)
  return bytes.toString('utf8', 0, end < 0 ? bytes.length : end)
}

// Octal text, or base-256 when the top bit is set (used for sizes over 8 GiB).
function readNumber(field) {
  if (field[0] & 0x80) {
    let value = BigInt(field[0] & 0x7f)
    for (let i = 1; i < field.length; i++) value = (value << 8n) | BigInt(field[i])
    if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new UnpackError('corrupt', 'size')
    return Number(value)
  }
  const text = cString(field).trim()
  if (!/^[0-7]*$/.test(text)) throw new UnpackError('corrupt', 'header')
  return text ? parseInt(text, 8) : 0
}

function checksumOk(header) {
  let sum = 0
  for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : header[i]
  return sum === readNumber(header.subarray(148, 156))
}

// PAX records are "<length> <key>=<value>\n"; only `path` and `size` matter here.
function parsePax(data) {
  const out = {}
  let pos = 0
  while (pos < data.length) {
    const space = data.indexOf(0x20, pos)
    if (space < 0) break
    const length = parseInt(data.toString('latin1', pos, space), 10)
    if (!Number.isSafeInteger(length) || length <= space - pos + 1 || pos + length > data.length) break
    const record = data.toString('utf8', space + 1, pos + length - 1)
    const eq = record.indexOf('=')
    if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1)
    pos += length
  }
  return out
}

// Streams the tar inside a gzip file. `onEntry({ name, size, type, isFile })` is called for every entry and returns
// null to skip its data, or a sink `{ write(chunk), end() }` that receives exactly `size` bytes. Cut-off or damaged
// gzip or tar throws UnpackError('corrupt'). A sink still open when something fails is ended.
async function readTar(archivePath, onEntry, maxBytes = PACKAGE_LIMITS.maxTarBytes) {
  const input = fs.createReadStream(archivePath)
  const gunzip = zlib.createGunzip()
  input.on('error', error => gunzip.destroy(error))
  input.pipe(gunzip)
  let mode = 'header' // header | data | pad | done
  let pending = Buffer.alloc(0)
  let remaining = 0
  let pad = 0
  let sink = null
  let current = null // the entry whose data is arriving
  let nextName = null // from a GNU long name or PAX record, for the entry after it
  let nextSize = null
  const endSink = () => {
    const s = sink
    sink = null
    if (s) s.end()
  }

  const finishData = () => {
    if (current.meta) {
      const data = Buffer.concat(current.meta.chunks)
      if (current.type === 'L') nextName = cString(data)
      else {
        const pax = parsePax(data)
        if (pax.path) nextName = pax.path
        if (pax.size !== undefined && /^\d+$/.test(pax.size)) nextSize = Number(pax.size)
      }
    }
    endSink()
    mode = pad > 0 ? 'pad' : 'header'
  }

  const startEntry = header => {
    if (!header.some(byte => byte !== 0)) {
      mode = 'done' // the end-of-archive marker
      return
    }
    if (!checksumOk(header)) throw new UnpackError('corrupt', 'tar header')
    const type = header.toString('latin1', 156, 157)
    let size = readNumber(header.subarray(124, 136))
    let name = cString(header.subarray(0, 100))
    if (header.toString('latin1', 257, 262) === 'ustar') {
      const prefix = cString(header.subarray(345, 500))
      if (prefix) name = prefix + '/' + name
    }
    if (type !== 'L' && type !== 'x' && type !== 'g') {
      if (nextName !== null) name = nextName
      if (nextSize !== null) size = nextSize
      nextName = null
      nextSize = null
    }
    pad = (BLOCK - (size % BLOCK)) % BLOCK
    remaining = size
    current = { type, meta: null }
    if (type === 'L' || type === 'x') {
      if (size > MAX_META) throw new UnpackError('corrupt', 'header too large')
      current.meta = { chunks: [] }
      sink = { write: chunk => current.meta.chunks.push(chunk), end() {} }
    } else if (type !== 'g') {
      const isFile = type === '0' || type === '\0'
      sink = onEntry({ name, size, type, isFile }) || null
    }
    if (size === 0) finishData()
    else mode = 'data'
  }

  let unpacked = 0
  try {
    for await (const chunk of gunzip) {
      unpacked += chunk.length
      if (unpacked > maxBytes) throw new UnpackError('too_big', 'total')
      let pos = 0
      while (pos < chunk.length && mode !== 'done') {
        if (mode === 'header') {
          const take = Math.min(BLOCK - pending.length, chunk.length - pos)
          pending = pending.length ? Buffer.concat([pending, chunk.subarray(pos, pos + take)]) : chunk.subarray(pos, pos + take)
          pos += take
          if (pending.length < BLOCK) continue
          const header = pending
          pending = Buffer.alloc(0)
          startEntry(header)
        } else if (mode === 'data') {
          const take = Math.min(remaining, chunk.length - pos)
          if (sink) sink.write(chunk.subarray(pos, pos + take))
          pos += take
          remaining -= take
          if (remaining === 0) finishData()
        } else {
          const take = Math.min(pad, chunk.length - pos)
          pos += take
          pad -= take
          if (pad === 0) mode = 'header'
        }
      }
    }
    if (mode === 'data' || mode === 'pad' || pending.length > 0) throw new UnpackError('corrupt', 'truncated')
  } catch (error) {
    if (error instanceof UnpackError) throw error
    if (typeof error?.code === 'string' && error.code.startsWith('Z_')) throw new UnpackError('corrupt', 'gzip') // bad or cut-off gzip
    throw error
  } finally {
    endSink()
    input.destroy()
    gunzip.destroy()
  }
}

// ---- unity package ----

// `<guid>/pathname` -> { guid, role: 'pathname' }; `<guid>/asset` and `<guid>/asset.meta` likewise; anything else -> null
function roleOf(name) {
  const match = /^(?:\.\/)?([^/]+)\/(pathname|asset|asset\.meta)$/.exec(name)
  return match ? { guid: match[1], role: match[2] } : null
}

// A sink that keeps a small entry's text and hands it over when all of it arrived.
function textSink(size, keep) {
  const chunks = []
  return {
    write: chunk => chunks.push(chunk),
    end() {
      const data = Buffer.concat(chunks)
      if (data.length === size) keep(data.toString('utf8'))
    },
  }
}

// Collects what Unity noted: the .meta of each model and the text of each .mat and .prefab. `wants` is asked for every entry of pass 2.
function noteTaker(plan, pathnames) {
  const metas = []
  const mats = []
  const prefabs = []
  const seen = new Set()
  return {
    wants(entry, role) {
      if (seen.has(entry.name)) return null
      const rel = plan.get(role.guid)?.rel
      if (role.role === 'asset.meta' && /\.fbx$/i.test(rel ?? '') && metas.length < NOTE_LIMITS.models && entry.size <= NOTE_LIMITS.meta) {
        seen.add(entry.name)
        return textSink(entry.size, text => metas.push({ rel, text }))
      }
      const project = pathnames.get(role.guid)?.split(/\r?\n/, 1)[0].trim()
      if (role.role === 'asset' && /\.mat$/i.test(project ?? '') && mats.length < NOTE_LIMITS.mats && entry.size <= NOTE_LIMITS.mat) {
        seen.add(entry.name)
        return textSink(entry.size, text => mats.push({ guid: role.guid, file: path.posix.basename(project.replace(/\\/g, '/')).replace(/\.mat$/i, ''), text }))
      }
      if (role.role === 'asset' && /\.prefab$/i.test(project ?? '') && prefabs.length < NOTE_LIMITS.prefabs && entry.size <= NOTE_LIMITS.prefab) {
        seen.add(entry.name)
        return textSink(entry.size, text => prefabs.push({ file: path.posix.basename(project.replace(/\\/g, '/')).replace(/\.prefab$/i, ''), text }))
      }
      return null
    },
    // True when an FBX here is already set up as a character, so there is nothing to build.
    hasCharacter: () => metas.some(({ text }) => parseMeta(text).humanoid),
    // `built` is the model made from the package's own meshes: { rel, hidden, materials: Map name -> guid, physics }.
    save(destDir, built) {
      if (!metas.length && !mats.length && !built) return
      const rels = new Map([...plan].map(([guid, planned]) => [guid, planned.rel]))
      try {
        fs.mkdirSync(destDir, { recursive: true })
        const all = buildNotes({ metas, mats, rels, prefabs })
        if (built) {
          const byGuid = new Map(mats.map(mat => [mat.guid, materialInfo(mat.text, rels)?.info]))
          const materials = {}
          for (const [name, guid] of built.materials) if (byGuid.get(guid)) materials[name] = byGuid.get(guid)
          all.models[built.rel] = { humanoid: true, built: true, bones: {}, materials, hidden: { names: built.hidden, ids: [] }, physics: built.physics }
        }
        fs.writeFileSync(path.join(destDir, NOTES_FILE), JSON.stringify(all), { flag: 'wx' })
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
      }
    },
  }
}

// Pass 1 and the decision what to keep. -> { planner, merged, pathnames, plan: guid -> { rel, size }, links }
async function planPackage({ archivePath, limits, maxPath, budgetBytes }) {
  const merged = { ...LIMITS, ...PACKAGE_LIMITS, ...limits }
  const planner = createPlanner({ limits: merged, maxPath: maxPath ?? merged.maxPathLength, budgetBytes })

  // pass 1: guid -> pathname, guid -> asset size
  const pathnames = new Map()
  const sizes = new Map()
  let links = 0
  await readTar(archivePath, entry => {
    if (entry.type === '1' || entry.type === '2') links++ // links are never created
    const role = entry.isFile ? roleOf(entry.name) : null
    if (!role || role.role === 'asset.meta') return null
    if (role.role === 'asset') {
      if (!sizes.has(role.guid) && sizes.size >= merged.maxAssets) throw new UnpackError('too_many')
      if (!sizes.has(role.guid)) sizes.set(role.guid, entry.size)
      return null
    }
    if (entry.size > MAX_PATHNAME || pathnames.has(role.guid)) return null
    if (pathnames.size >= merged.maxAssets) throw new UnpackError('too_many')
    return textSink(entry.size, text => pathnames.set(role.guid, text))
  }, merged.maxTarBytes)

  // between the passes: decide what to keep
  const plan = new Map() // guid -> { rel, size }
  for (const [guid, text] of pathnames) {
    if (!sizes.has(guid)) continue
    const line = text.split(/\r?\n/, 1)[0].trim().replace(/\\/g, '/')
    const project = line.replace(/^Assets\//i, '')
    if (!WANTED.test(project)) continue
    const rel = planner.add(project, sizes.get(guid))
    if (rel) plan.set(guid, { rel, size: sizes.get(guid) })
  }
  return { planner, merged, pathnames, plan, links }
}

// For a package unpacked before the notes were kept: reads it again and writes only the notes file into its folder.
async function extractUnityNotes({ archivePath, destDir, limits, maxPath }) {
  const { pathnames, plan } = await planPackage({ archivePath, limits, maxPath, budgetBytes: Infinity })
  const notes = noteTaker(plan, pathnames)
  await readTar(archivePath, entry => {
    const role = entry.isFile ? roleOf(entry.name) : null
    return role ? notes.wants(entry, role) : null
  })
  notes.save(destDir)
  return { files: 0, bytes: 0, skipped: 0 }
}

async function extractUnityPackage({ archivePath, destDir, limits, maxPath, budgetBytes, onProgress = () => {} }) {
  const { planner, merged, pathnames, plan, links } = await planPackage({ archivePath, limits, maxPath, budgetBytes })
  const notes = noteTaker(plan, pathnames)
  ensureSpace(destDir, planner.tally.totalBytes, merged)

  // pass 2: write them
  let files = 0
  let bytes = 0
  let skipped = planner.tally.skipped + links
  const taken = new Set() // one write per guid, even if the package lists an asset twice
  await readTar(archivePath, entry => {
    const role = entry.isFile ? roleOf(entry.name) : null
    if (!role) return null
    const planned = role.role === 'asset' ? plan.get(role.guid) : null
    if (!planned) return notes.wants(entry, role)
    if (taken.has(role.guid)) return null
    taken.add(role.guid)
    if (entry.size !== planned.size) throw new UnpackError('corrupt', 'size') // the file changed between passes
    const target = targetFor(destDir, planned.rel)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    let fd
    try {
      fd = fs.openSync(target, 'wx') // never overwrites
    } catch (error) {
      if (error.code === 'EEXIST') {
        skipped++ // two names became one on this disk; the first wins
        return null
      }
      throw error
    }
    let written = 0
    return {
      write(chunk) {
        written += chunk.length
        if (written > entry.size) throw new UnpackError('corrupt', 'size')
        let done = 0
        while (done < chunk.length) done += fs.writeSync(fd, chunk, done, chunk.length - done)
        bytes += chunk.length
        onProgress({ files, bytes, total: plan.size })
      },
      end() {
        if (fd === undefined) return
        fs.closeSync(fd)
        fd = undefined
        if (written === entry.size) files++
      },
    }
  })
  // A package with no character FBX may still hold one in Unity's own format: build it from the meshes.
  let built = null
  if (!notes.hasCharacter()) {
    const projectPaths = new Map([...pathnames].map(([guid, text]) => [guid, text.split(/\r?\n/, 1)[0].trim().replace(/\\/g, '/')]))
    const rel = planner.add(path.basename(archivePath).replace(/\.unitypackage(\.gz)?$/i, '') + '.glb', 0)
    const readEntries = wanted => readTar(archivePath, entry => {
      const role = entry.isFile ? roleOf(entry.name) : null
      return role?.role === 'asset' ? wanted(role.guid, entry.size) : null
    })
    // The planner was told 0 bytes for it, so the real size is checked here, before it is written.
    const checkSize = size => {
      ensureSpace(destDir, size, merged)
      if (planner.tally.totalBytes + size > budgetBytes) throw new UnpackError('budget')
    }
    const model = rel && await buildModel({ readEntries, projectPaths, destDir, file: rel, checkSize })
    if (model) {
      built = { ...model, rel }
      bytes += fs.statSync(targetFor(destDir, rel)).size
      files++
    }
  }
  notes.save(destDir, built)
  onProgress({ files, bytes, total: plan.size })
  return { files, bytes, skipped }
}

module.exports = { extractUnityPackage, extractUnityNotes, WANTED }
