// Test helpers: build zip and RAR5 files byte by byte, so a test can ask for exactly the awkward thing it wants to see
// handled (a name that climbs out of the folder, a size that lies, a flag for a password) without any archiver in the way.
const zlib = require('node:zlib')

const bytes = value => (Buffer.isBuffer(value) ? value : Buffer.from(value ?? '', 'utf8'))

// entries: [{ name, data, method (0 stored | 8 deflate, default 8), flags, crc, csize, usize, body, extra, madeBy,
//             attributes, descriptor (write a data descriptor after the data, with zeroed local sizes), zip64 }]
// options: { disk (number of this disk in the end record), zip64End (write the zip64 end record and locator) }
function buildZip(entries, { disk = 0, zip64End = false } = {}) {
  const locals = []
  const central = []
  let offset = 0
  for (const entry of entries) {
    const name = bytes(entry.name)
    const data = bytes(entry.data)
    const method = entry.method ?? 8
    const body = entry.body ?? (method === 8 ? zlib.deflateRawSync(data) : data)
    const crc = entry.crc ?? zlib.crc32(data)
    const csize = entry.csize ?? body.length
    const usize = entry.usize ?? data.length
    const flags = (entry.flags ?? 0) | (entry.descriptor ? 0x8 : 0)
    const localOffset = offset

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(method, 8)
    if (!entry.descriptor) {
      local.writeUInt32LE(crc >>> 0, 14)
      local.writeUInt32LE(csize >>> 0, 18)
      local.writeUInt32LE(usize >>> 0, 22)
    }
    local.writeUInt16LE(name.length, 26)
    const parts = [local, name, body]
    if (entry.descriptor) {
      const descriptor = Buffer.alloc(16)
      descriptor.writeUInt32LE(0x08074b50, 0)
      descriptor.writeUInt32LE(crc >>> 0, 4)
      descriptor.writeUInt32LE(csize >>> 0, 8)
      descriptor.writeUInt32LE(usize >>> 0, 12)
      parts.push(descriptor)
    }
    const block = Buffer.concat(parts)
    locals.push(block)
    offset += block.length

    let extra = entry.extra ?? Buffer.alloc(0)
    let centralUsize = usize
    let centralCsize = csize
    let centralOffset = localOffset
    if (entry.zip64) { // sizes and offset live in the 0x0001 extra field
      const field = Buffer.alloc(4 + 24)
      field.writeUInt16LE(0x0001, 0)
      field.writeUInt16LE(24, 2)
      field.writeBigUInt64LE(BigInt(usize), 4)
      field.writeBigUInt64LE(BigInt(csize), 12)
      field.writeBigUInt64LE(BigInt(localOffset), 20)
      extra = Buffer.concat([field, extra])
      centralUsize = centralCsize = centralOffset = 0xffffffff
    }
    const header = Buffer.alloc(46)
    header.writeUInt32LE(0x02014b50, 0)
    header.writeUInt16LE(entry.madeBy ?? 20, 4)
    header.writeUInt16LE(20, 6)
    header.writeUInt16LE(flags, 8)
    header.writeUInt16LE(method, 10)
    header.writeUInt32LE(crc >>> 0, 16)
    header.writeUInt32LE(centralCsize >>> 0, 20)
    header.writeUInt32LE(centralUsize >>> 0, 24)
    header.writeUInt16LE(name.length, 28)
    header.writeUInt16LE(extra.length, 30)
    header.writeUInt32LE((entry.attributes ?? 0) >>> 0, 38)
    header.writeUInt32LE(centralOffset >>> 0, 42)
    central.push(Buffer.concat([header, name, extra]))
  }
  const directory = Buffer.concat(central)
  const directoryOffset = offset
  const tail = []
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(disk, 4)
  end.writeUInt16LE(disk, 6)
  if (zip64End) {
    const record = Buffer.alloc(56)
    record.writeUInt32LE(0x06064b50, 0)
    record.writeBigUInt64LE(44n, 4)
    record.writeUInt16LE(45, 12)
    record.writeUInt16LE(45, 14)
    record.writeBigUInt64LE(BigInt(entries.length), 24)
    record.writeBigUInt64LE(BigInt(entries.length), 32)
    record.writeBigUInt64LE(BigInt(directory.length), 40)
    record.writeBigUInt64LE(BigInt(directoryOffset), 48)
    const locator = Buffer.alloc(20)
    locator.writeUInt32LE(0x07064b50, 0)
    locator.writeBigUInt64LE(BigInt(directoryOffset + directory.length), 8)
    locator.writeUInt32LE(1, 16)
    tail.push(record, locator)
    end.writeUInt16LE(0xffff, 8)
    end.writeUInt16LE(0xffff, 10)
    end.writeUInt32LE(0xffffffff, 12)
    end.writeUInt32LE(0xffffffff, 16)
  } else {
    end.writeUInt16LE(entries.length, 8)
    end.writeUInt16LE(entries.length, 10)
    end.writeUInt32LE(directory.length, 12)
    end.writeUInt32LE(directoryOffset, 16)
  }
  return Buffer.concat([...locals, directory, ...tail, end])
}

// A "UTF-8 path" extra field (0x7075): the writer's own UTF-8 copy of a name written in another code page.
function unicodePathField(rawNameBytes, utf8Name, crcOverride) {
  const text = bytes(utf8Name)
  const field = Buffer.alloc(4 + 5 + text.length)
  field.writeUInt16LE(0x7075, 0)
  field.writeUInt16LE(5 + text.length, 2)
  field[4] = 1
  field.writeUInt32LE((crcOverride ?? zlib.crc32(rawNameBytes)) >>> 0, 5)
  text.copy(field, 9)
  return field
}

// ---- RAR5, stored (no compression) ----

const vint = number => {
  const out = []
  let rest = BigInt(number)
  do {
    let part = Number(rest & 0x7fn)
    rest >>= 7n
    if (rest) part |= 0x80
    out.push(part)
  } while (rest)
  return Buffer.from(out)
}

// One block: CRC32, size, then the header fields. `fields` is everything after the size, from the type on.
const rarBlock = (fields, data = Buffer.alloc(0)) => {
  const size = vint(fields.length)
  const crc = Buffer.alloc(4)
  crc.writeUInt32LE(zlib.crc32(Buffer.concat([size, fields])) >>> 0)
  return Buffer.concat([crc, size, fields, data])
}

// entries: [{ name, data, directory, crc, unpSize (what the header claims; default the data length) }]
// options: { volume (mark as part of a split archive) }
function buildRar5(entries, { volume = false } = {}) {
  const parts = [Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00])]
  parts.push(rarBlock(Buffer.concat([vint(1), vint(0), vint(volume ? 1 : 0)])))
  for (const entry of entries) {
    const name = bytes(entry.name)
    const data = bytes(entry.data)
    const directory = Boolean(entry.directory)
    const crc = Buffer.alloc(4)
    crc.writeUInt32LE((entry.crc ?? zlib.crc32(data)) >>> 0)
    const fields = Buffer.concat([
      vint(2), // file header
      vint(directory ? 0 : 0x2), // a data area follows
      ...(directory ? [] : [vint(data.length)]),
      vint(directory ? 0x1 : 0x4), // flags: a directory, or a file with a CRC32
      vint(directory ? 0 : entry.unpSize ?? data.length),
      vint(0), // attributes
      ...(directory ? [] : [crc]),
      vint(0), // compression: stored
      vint(0), // host: Windows
      vint(name.length),
      name,
    ])
    parts.push(rarBlock(fields, directory ? Buffer.alloc(0) : data))
  }
  parts.push(rarBlock(Buffer.concat([vint(5), vint(0), vint(0)])))
  return Buffer.concat(parts)
}

module.exports = { buildZip, buildRar5, unicodePathField }
