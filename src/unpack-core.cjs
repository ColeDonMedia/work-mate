// Unpacks a zip or rar file into a new folder, safely. No Electron in here, so it can be tested; in the app it runs
// inside a worker thread (unpack-worker.cjs) so a big archive never freezes the window.
//
// An archive is data from somewhere else, so every name in it is checked before anything is written:
//   - paths that climb out of the folder, absolute paths, drive letters, alternate data streams (a colon), device
//     names such as CON and NUL, and names Windows would rewrite (a trailing dot or space) are skipped and counted;
//   - two names that differ only by case, or a name that is both a file and a folder, keep the first and skip the rest;
//   - links are never created;
//   - the number of files, the size of one file, the size of everything and the free disk space are checked up front,
//     and what is written never exceeds what the archive said it holds.
// An archive that cannot be read, or that asks for a password, fails as a whole with an UnpackError: nothing half-built is kept.
const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')
const crypto = require('node:crypto')

const GIB = 1024 * 1024 * 1024
const MIB = 1024 * 1024
const LIMITS = {
  maxEntries: 20000, // files kept from one archive
  maxTotalBytes: 2 * GIB, // what one archive says it holds when unpacked
  maxFileBytes: 512 * MIB,
  maxPathLength: 180, // a path inside the archive, in characters
  maxFullPath: 240, // the whole path on disk, so Explorer and older tools still cope
  maxDirectoryBytes: 128 * MIB, // a zip's list of files
  spareBytes: 256 * MIB, // free disk space to leave alone
}

// The code says what went wrong; the words the person sees are chosen elsewhere (model-scan.cjs reasonText).
// password | corrupt | unsupported | volume | too_big | too_many | budget | disk_full | empty | failed
class UnpackError extends Error {
  constructor(code, detail = '') {
    super(code + (detail ? ': ' + detail : ''))
    this.name = 'UnpackError'
    this.code = code
    this.detail = detail
  }
}

// ---- names ----

const RESERVED = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(\..*)?$/i
const JUNK_FILES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini'])

// -> { ok: true, path: 'a/b/c.png' } or { ok: false, reason: 'directory' | 'junk' | 'unsafe' | 'long' }
// The path is relative, uses forward slashes and has no empty, "." or ".." parts.
function safeRelativePath(raw, maxLength = LIMITS.maxPathLength) {
  const bad = reason => ({ ok: false, reason })
  if (typeof raw !== 'string' || !raw) return bad('unsafe')
  const name = raw.replace(/\\/g, '/')
  if (/[\u0000-\u001f\u007f]/.test(name)) return bad('unsafe')
  if (name.endsWith('/')) return bad('directory')
  if (name.startsWith('/') || /[:<>"|?*]/.test(name)) return bad('unsafe')
  const parts = []
  for (const part of name.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..' || part.length > 255 || /[. ]$/.test(part) || RESERVED.test(part)) return bad('unsafe')
    parts.push(part)
  }
  if (!parts.length) return bad('unsafe')
  if (parts[0].toLowerCase() === '__macosx' || JUNK_FILES.has(parts[parts.length - 1].toLowerCase())) return bad('junk')
  const joined = parts.join('/')
  return joined.length > maxLength ? bad('long') : { ok: true, path: joined }
}

// Decides which entries to keep, before any file is written. Throws for archive-wide limits.
function createPlanner({ limits = LIMITS, maxPath = LIMITS.maxPathLength, budgetBytes = Infinity } = {}) {
  const files = new Set() // lower-case paths of kept files
  const folders = new Set() // lower-case paths of folders those files need
  const tally = { entries: 0, skipped: 0, junk: 0, totalBytes: 0 }
  const skip = () => {
    tally.skipped++
    return null
  }
  return {
    tally,
    // -> the safe relative path to write, or null to leave the entry out
    add(rawName, size) {
      const name = safeRelativePath(rawName, maxPath)
      if (!name.ok) {
        if (name.reason === 'junk') tally.junk++
        else if (name.reason !== 'directory') tally.skipped++
        return null
      }
      if (!Number.isSafeInteger(size) || size < 0) throw new UnpackError('corrupt', 'size')
      const key = name.path.toLowerCase()
      const parts = key.split('/')
      const needed = []
      for (let i = 1; i < parts.length; i++) needed.push(parts.slice(0, i).join('/'))
      if (files.has(key) || folders.has(key) || needed.some(folder => files.has(folder))) return skip()
      if (++tally.entries > limits.maxEntries) throw new UnpackError('too_many')
      if (size > limits.maxFileBytes) throw new UnpackError('too_big', 'file')
      tally.totalBytes += size
      if (tally.totalBytes > limits.maxTotalBytes) throw new UnpackError('too_big', 'total')
      if (tally.totalBytes > budgetBytes) throw new UnpackError('budget')
      files.add(key)
      for (const folder of needed) folders.add(folder)
      return name.path
    },
  }
}

// ---- disk ----

const freeBytes = folder => {
  try {
    const info = fs.statfsSync(folder)
    return Number(info.bavail) * Number(info.bsize)
  } catch {
    return Infinity // cannot tell, so do not refuse
  }
}

function ensureSpace(folder, needed, limits) {
  if (needed + limits.spareBytes > freeBytes(folder)) throw new UnpackError('disk_full')
}

// Where a name goes inside the folder; never outside it.
function targetFor(root, relative) {
  const target = path.join(root, ...relative.split('/'))
  const check = path.relative(root, target)
  if (!check || check === '..' || check.startsWith('..' + path.sep) || path.isAbsolute(check)) throw new UnpackError('failed', 'path') // "..a.txt" is a fine name
  return target
}

function readExactly(fd, length, position) {
  const buffer = Buffer.allocUnsafe(length)
  let done = 0
  while (done < length) {
    const count = fs.readSync(fd, buffer, done, length - done, position + done)
    if (count === 0) throw new UnpackError('corrupt', 'truncated')
    done += count
  }
  return buffer
}

function writeAll(fd, data) {
  let done = 0
  while (done < data.length) done += fs.writeSync(fd, data, done, data.length - done)
}

// ---- zip ----

const SIG_END = 0x06054b50
const SIG_END64 = 0x06064b50
const SIG_LOCATOR64 = 0x07064b50
const SIG_ENTRY = 0x02014b50
const SIG_LOCAL = 0x04034b50
const CHUNK = 64 * 1024 // small on purpose: the inflater holds a whole chunk's output before handing it over

function u64(buffer, offset) {
  const value = buffer.readBigUInt64LE(offset)
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new UnpackError('corrupt', 'size')
  return Number(value)
}

function decode(encoding, bytes, fatal) {
  try {
    return new TextDecoder(encoding, { fatal }).decode(bytes)
  } catch {
    return null
  }
}

// A zip says whether a name is UTF-8 (bit 11); older tools wrote the computer's own code page. Try UTF-8, then
// Shift-JIS (common for Live2D packs from Japan), then Latin-1, which accepts anything.
function decodeZipName(bytes, utf8Flag) {
  if (utf8Flag) return decode('utf-8', bytes, false)
  return decode('utf-8', bytes, true) ?? decode('shift_jis', bytes, true) ?? Buffer.from(bytes).toString('latin1')
}

function findEnd(fd, size) {
  const span = Math.min(size, 22 + 65535)
  const tail = readExactly(fd, span, size - span)
  for (let at = span - 22; at >= 0; at--) {
    if (tail.readUInt32LE(at) === SIG_END && at + 22 + tail.readUInt16LE(at + 20) <= span) return { tail, at, position: size - span + at }
  }
  throw new UnpackError('corrupt', 'directory')
}

// The archive's list of files: [{ name, flags, method, crc, csize, usize, offset, link, folder }]
function readZipEntries(fd, size, limits = LIMITS) {
  const { tail, at, position } = findEnd(fd, size)
  let disk = tail.readUInt16LE(at + 4)
  let startDisk = tail.readUInt16LE(at + 6)
  let count = tail.readUInt16LE(at + 10)
  let dirSize = tail.readUInt32LE(at + 12)
  let dirOffset = tail.readUInt32LE(at + 16)
  if (count === 0xffff || dirSize === 0xffffffff || dirOffset === 0xffffffff || disk === 0xffff || startDisk === 0xffff) {
    const locator = position >= 20 ? readExactly(fd, 20, position - 20) : null
    if (locator && locator.readUInt32LE(0) === SIG_LOCATOR64) {
      const where = u64(locator, 8)
      if (where + 56 > size) throw new UnpackError('corrupt', 'directory')
      const record = readExactly(fd, 56, where)
      if (record.readUInt32LE(0) !== SIG_END64) throw new UnpackError('corrupt', 'directory')
      disk = record.readUInt32LE(16)
      startDisk = record.readUInt32LE(20)
      count = u64(record, 32)
      dirSize = u64(record, 40)
      dirOffset = u64(record, 48)
    }
  }
  if (disk !== 0 || startDisk !== 0) throw new UnpackError('volume')
  if (count === 0) return []
  if (dirSize > limits.maxDirectoryBytes) throw new UnpackError('too_many')
  if (dirOffset + dirSize > size || dirSize < 46) throw new UnpackError('corrupt', 'directory')
  const directory = readExactly(fd, dirSize, dirOffset)
  const entries = []
  let pos = 0
  while (entries.length < count) {
    if (pos + 46 > directory.length || directory.readUInt32LE(pos) !== SIG_ENTRY) throw new UnpackError('corrupt', 'directory')
    const madeBy = directory.readUInt16LE(pos + 4)
    const flags = directory.readUInt16LE(pos + 8)
    const method = directory.readUInt16LE(pos + 10)
    const crc = directory.readUInt32LE(pos + 16)
    let csize = directory.readUInt32LE(pos + 20)
    let usize = directory.readUInt32LE(pos + 24)
    const nameLength = directory.readUInt16LE(pos + 28)
    const extraLength = directory.readUInt16LE(pos + 30)
    const commentLength = directory.readUInt16LE(pos + 32)
    const entryDisk = directory.readUInt16LE(pos + 34)
    const attributes = directory.readUInt32LE(pos + 38)
    let offset = directory.readUInt32LE(pos + 42)
    const end = pos + 46 + nameLength + extraLength + commentLength
    if (end > directory.length) throw new UnpackError('corrupt', 'directory')
    if (entryDisk !== 0 && entryDisk !== 0xffff) throw new UnpackError('volume')
    const nameBytes = directory.subarray(pos + 46, pos + 46 + nameLength)
    const extra = directory.subarray(pos + 46 + nameLength, pos + 46 + nameLength + extraLength)
    let unicodeName = null
    for (let e = 0; e + 4 <= extra.length; ) {
      const id = extra.readUInt16LE(e)
      const length = extra.readUInt16LE(e + 2)
      const body = e + 4
      if (body + length > extra.length) break
      if (id === 0x0001) {
        let p = body
        const take = () => {
          if (p + 8 > body + length) throw new UnpackError('corrupt', 'size')
          const value = u64(extra, p)
          p += 8
          return value
        }
        if (usize === 0xffffffff) usize = take()
        if (csize === 0xffffffff) csize = take()
        if (offset === 0xffffffff) offset = take()
      } else if (id === 0x7075 && length >= 5 && extra[body] === 1 && extra.readUInt32LE(body + 1) === zlib.crc32(nameBytes)) {
        unicodeName = extra.subarray(body + 5, body + length) // the writer's own UTF-8 copy of the name
      }
      e = body + length
    }
    const name = unicodeName ? decode('utf-8', unicodeName, false) : decodeZipName(nameBytes, Boolean(flags & 0x800))
    entries.push({
      name, flags, method, crc, csize, usize, offset,
      folder: /[\\/]$/.test(name),
      link: madeBy >> 8 === 3 && ((attributes >>> 16) & 0xf000) === 0xa000, // a Unix symbolic link
    })
    pos = end
  }
  return entries
}

// Writes one entry's contents to `target`. `onBytes(n)` is called as data is written.
function extractZipEntry(fd, size, entry, target, onBytes) {
  const header = readExactly(fd, 30, entry.offset)
  if (header.readUInt32LE(0) !== SIG_LOCAL) throw new UnpackError('corrupt', 'entry')
  const start = entry.offset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28)
  if (start + entry.csize > size) throw new UnpackError('corrupt', 'entry')
  fs.mkdirSync(path.dirname(target), { recursive: true })
  let out
  try {
    out = fs.openSync(target, 'wx') // never overwrites
  } catch (error) {
    if (error.code === 'EEXIST') return false // two names became one on this disk; the first wins
    throw error
  }
  try {
    let written = 0
    let crc = 0
    const put = data => {
      written += data.length
      if (written > entry.usize) throw new UnpackError('corrupt', 'size') // more than the archive said
      crc = zlib.crc32(data, crc)
      writeAll(out, data)
      onBytes(data.length)
    }
    if (entry.method === 0) {
      if (entry.csize !== entry.usize) throw new UnpackError('corrupt', 'size')
      for (let done = 0; done < entry.csize; done += CHUNK) put(readExactly(fd, Math.min(CHUNK, entry.csize - done), start + done))
    } else if (entry.csize > 0) {
      const { Inflate } = require('fflate')
      const inflater = new Inflate(chunk => put(chunk))
      for (let done = 0; done < entry.csize; done += CHUNK) {
        const length = Math.min(CHUNK, entry.csize - done)
        inflater.push(readExactly(fd, length, start + done), done + length >= entry.csize) // a new buffer each time: the inflater may keep it
      }
    }
    if (written !== entry.usize || crc !== entry.crc) throw new UnpackError('corrupt', 'content')
    return true
  } finally {
    fs.closeSync(out)
  }
}

function extractZip({ archivePath, destDir, limits, maxPath, budgetBytes, onProgress }) {
  const fd = fs.openSync(archivePath, 'r')
  try {
    const size = fs.fstatSync(fd).size
    if (size < 22) throw new UnpackError('corrupt', 'directory')
    const entries = readZipEntries(fd, size, limits)
    const planner = createPlanner({ limits, maxPath, budgetBytes })
    const plan = []
    let links = 0
    for (const entry of entries) {
      if (entry.folder) continue
      if (entry.link) {
        links++ // links are never created
        continue
      }
      const rel = planner.add(entry.name, entry.usize)
      if (!rel) continue
      if (entry.flags & 0x41 || entry.method === 99) throw new UnpackError('password')
      if (entry.method !== 0 && entry.method !== 8) throw new UnpackError('unsupported', 'method ' + entry.method)
      plan.push({ entry, rel })
    }
    ensureSpace(destDir, planner.tally.totalBytes, limits)
    let files = 0
    let bytes = 0
    let skipped = planner.tally.skipped + links
    for (const { entry, rel } of plan) {
      if (extractZipEntry(fd, size, entry, targetFor(destDir, rel), count => {
        bytes += count
        onProgress({ files, bytes, total: plan.length })
      })) files++
      else skipped++
    }
    onProgress({ files, bytes, total: plan.length })
    return { files, bytes, skipped }
  } finally {
    fs.closeSync(fd)
  }
}

// ---- rar ----

async function extractRar({ archivePath, destDir, limits, maxPath, budgetBytes, onProgress, wasmPath }) {
  const { createExtractorFromFile } = require('node-unrar-js')
  const wasm = fs.readFileSync(wasmPath)
  const wasmBinary = wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength)
  const plan = new Map() // the name inside the archive -> the safe path to write
  // The library calls this once for each file it writes, but it may have tidied the name first (it drops a leading "./"),
  // so a lookup by name could miss. The path to use is handed over instead, by the `files` test below, which the library
  // runs on each entry just before it writes it. Anything else it tries to write lands in a folder nothing else uses,
  // and its presence fails the archive.
  let next = null
  let strays = 0
  const strayFolder = '.stray-' + crypto.randomBytes(6).toString('hex')
  const extractor = await createExtractorFromFile({
    filepath: archivePath,
    targetPath: destDir,
    wasmBinary,
    filenameTransform: () => {
      const rel = next
      next = null // one write per entry
      return rel ?? strayFolder + '/' + ++strays
    },
  })
  const { arcHeader, fileHeaders } = extractor.getFileList()
  if (arcHeader.flags.volume) throw new UnpackError('volume')
  const planner = createPlanner({ limits, maxPath, budgetBytes })
  const sizes = new Map() // safe path -> size the archive declared
  for (const header of fileHeaders) { // the list must be read to the end
    if (header.flags.directory) continue
    const rel = planner.add(header.name, header.unpSize)
    if (!rel) continue
    if (header.flags.encrypted) throw new UnpackError('password')
    plan.set(header.name, rel)
    sizes.set(rel, header.unpSize)
  }
  ensureSpace(destDir, planner.tally.totalBytes, limits)
  const taken = new Set() // one write per name, even if the archive lists a name twice
  const { files: extracted } = extractor.extract({
    files: header => {
      next = null
      const rel = plan.get(header.name)
      if (!rel || taken.has(header.name)) return false
      taken.add(header.name)
      next = rel
      return true
    },
  })
  let files = 0
  let bytes = 0
  for (const item of extracted) { // read to the end: stopping early would leave the library mid-archive
    files++
    bytes += item.fileHeader.unpSize
    onProgress({ files, bytes, total: plan.size })
  }
  if (strays || fs.existsSync(path.join(destDir, strayFolder))) throw new UnpackError('corrupt', 'stray')
  for (const [rel, declared] of sizes) { // what landed on disk is what the archive declared
    let actual = -1
    try {
      actual = fs.statSync(targetFor(destDir, rel)).size
    } catch {}
    if (actual !== declared) throw new UnpackError('corrupt', 'size')
  }
  return { files, bytes, skipped: planner.tally.skipped }
}

// ---- entry point ----

const RAR_REASONS = {
  ERAR_BAD_DATA: ['corrupt'], ERAR_BAD_ARCHIVE: ['corrupt'], ERAR_UNKNOWN_FORMAT: ['unsupported', 'format'],
  ERAR_MISSING_PASSWORD: ['password'], ERAR_BAD_PASSWORD: ['password'], ERAR_NO_MEMORY: ['too_big', 'memory'],
  ERAR_EOPEN: ['failed', 'open'], ERAR_EREAD: ['corrupt', 'read'],
}

// Anything thrown while unpacking -> an UnpackError with one of the codes above.
function toUnpackError(error, folder) {
  if (error instanceof UnpackError) return error
  if (error?.code === 'ENOSPC' || error?.code === 'EDQUOT') return new UnpackError('disk_full')
  if (error instanceof RangeError) return new UnpackError('corrupt', 'range') // a read past the end of a header
  if (typeof error?.code === 'number') return new UnpackError('corrupt', 'inflate') // fflate numbers its errors: bad or cut-off data
  if (typeof error?.reason === 'string' && error.reason.startsWith('ERAR_')) {
    const [code, detail] = RAR_REASONS[error.reason] ?? ['failed', error.reason]
    if (code === 'failed' && folder && freeBytes(folder) < 64 * MIB) return new UnpackError('disk_full')
    return new UnpackError(code, detail ?? error.reason)
  }
  if (typeof error?.code === 'string' && folder && freeBytes(folder) < 64 * MIB) return new UnpackError('disk_full')
  return new UnpackError('failed', typeof error?.code === 'string' ? error.code : 'unknown')
}

// kind: 'zip' or 'rar'. destDir is created if needed and should be empty.
// -> { files, bytes, skipped }, or throws an UnpackError. `wasmPath` is the RAR decoder (unrar.wasm).
async function unpackArchive({ kind, archivePath, destDir, limits = {}, wasmPath, budgetBytes = Infinity, onProgress = () => {} }) {
  const merged = { ...LIMITS, ...limits }
  const maxPath = Math.min(merged.maxPathLength, merged.maxFullPath - destDir.length - 1)
  try {
    if (maxPath < 24) throw new UnpackError('failed', 'path')
    if (kind === 'unity-notes') { // destDir holds an already unpacked package; the longer half-built name it was planned under set its path limit
      return await require('./unitypackage.cjs').extractUnityNotes({ archivePath, destDir, limits: merged, maxPath: maxPath - '.partial'.length })
    }
    if (kind !== 'zip' && kind !== 'rar' && kind !== 'unitypackage') throw new UnpackError('unsupported', String(kind))
    fs.mkdirSync(destDir, { recursive: true })
    const job = { archivePath, destDir, limits: merged, maxPath, budgetBytes, onProgress, wasmPath }
    if (kind === 'unitypackage') return await require('./unitypackage.cjs').extractUnityPackage(job) // loaded here: that file needs this one
    return kind === 'zip' ? extractZip(job) : await extractRar(job)
  } catch (error) {
    throw toUnpackError(error, destDir)
  }
}

module.exports = { unpackArchive, safeRelativePath, createPlanner, decodeZipName, readZipEntries, toUnpackError, ensureSpace, targetFor, UnpackError, LIMITS }
