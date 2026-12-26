// Reads one Unity text mesh (`Mesh:` .asset) from a stream of chunks into typed arrays.
// The file comes from a downloaded package: every count, offset and index is checked, and anything that cannot be
// read correctly throws UnreadableMesh instead of guessing.

const LIMITS = { vertices: 600000, indices: 6000000, deltas: 6000000, shapes: 2000, bones: 2000, line: 400 * 1024 * 1024 }

class UnreadableMesh extends Error {}
const bad = why => { throw new UnreadableMesh(why) }

const int = (text, max = 2 ** 32) => {
  const value = Number(text)
  if (!Number.isSafeInteger(value) || value < 0 || value > max) bad('count')
  return value
}
const float = text => {
  const value = Number(text)
  if (!Number.isFinite(value)) bad('number')
  return value
}
const vector = text => {
  const match = /\{x: ([^,]+), y: ([^,]+), z: ([^,}]+)/.exec(text)
  if (!match) bad('vector')
  return [float(match[1]), float(match[2]), float(match[3])]
}

// A list of numbers that grows as needed.
function grower(Type, limit) {
  let data = new Type(1024)
  let length = 0
  return {
    push(value) {
      if (length === data.length) {
        if (length >= limit) bad('too big')
        const next = new Type(Math.min(data.length * 2, limit))
        next.set(data)
        data = next
      }
      data[length++] = value
    },
    get length() { return length },
    done: () => data.subarray(0, length),
  }
}

// Hex text as bytes. `line` is the whole line as a Buffer; the value starts after `key: `.
function hexAfter(line, key) {
  const text = line.toString('latin1', key.length).trim()
  if (text.length % 2) bad('hex')
  const bytes = Buffer.from(text, 'hex')
  if (bytes.length !== text.length / 2) bad('hex')
  return bytes
}

function createMeshParser() {
  const mesh = { name: '', submeshes: [], frames: [], channels: [], weights: [], bindPose: [], vertexChannels: [], compression: 0, indexFormat: 0, vertexCount: 0, dataSize: 0, streamPath: '' }
  const deltaIndex = grower(Uint32Array, LIMITS.deltas)
  const deltaPosition = grower(Float32Array, LIMITS.deltas * 3)
  const deltaNormal = grower(Float32Array, LIMITS.deltas * 3)
  let section = '' // the current two-space key
  let part = '' // the current list inside m_Shapes
  let pieces = [] // the line being collected
  let size = 0
  let sawMesh = false

  const onLine = buffer => {
    if (buffer.length > 4096) {
      // only the two hex blobs are ever this long
      const start = buffer.toString('latin1', 0, 24)
      if (section === 'm_IndexBuffer' || start.startsWith('  m_IndexBuffer: ')) mesh.indices = hexAfter(buffer, '  m_IndexBuffer:')
      else if (start.startsWith('    _typelessdata: ')) mesh.data = hexAfter(buffer, '    _typelessdata:')
      return
    }
    const line = buffer.toString('utf8').replace(/\r$/, '')
    if (line === 'Mesh:') sawMesh = true
    const top = /^ {2}(m_[A-Za-z]+):(?: (.*))?$/.exec(line)
    if (top) {
      section = top[1]
      part = ''
      const value = top[2] ?? ''
      if (section === 'm_Name') mesh.name = value
      else if (section === 'm_MeshCompression') mesh.compression = int(value)
      else if (section === 'm_IndexFormat') mesh.indexFormat = int(value, 1)
      else if (section === 'm_IndexBuffer') mesh.indices = hexAfter(buffer, '  m_IndexBuffer:')
      return
    }
    const text = line.trim()
    const colon = text.indexOf(': ')
    const key = (colon < 0 ? text.replace(/:$/, '') : text.slice(0, colon)).replace(/^- /, '')
    const value = colon < 0 ? '' : text.slice(colon + 2)
    const item = text.startsWith('- ')
    if (section === 'm_SubMeshes') {
      if (item && key === 'serializedVersion') mesh.submeshes.push({})
      if (mesh.submeshes.length > 256) bad('too many parts')
      const current = mesh.submeshes.at(-1)
      if (current && ['firstByte', 'indexCount', 'topology', 'baseVertex'].includes(key)) current[key] = int(value)
    } else if (section === 'm_Shapes') {
      if (/^ {4}(vertices|shapes|channels|fullWeights):/.test(line)) { part = key; return }
      if (part === 'vertices') {
        if (key === 'vertex') for (const v of vector(value)) deltaPosition.push(v)
        else if (key === 'normal') for (const v of vector(value)) deltaNormal.push(v)
        else if (key === 'index') deltaIndex.push(int(value))
      } else if (part === 'shapes') {
        if (key === 'firstVertex') mesh.frames.push({ first: int(value), count: 0 })
        else if (key === 'vertexCount' && mesh.frames.length) mesh.frames.at(-1).count = int(value)
        if (mesh.frames.length > LIMITS.shapes * 4) bad('too many shapes')
      } else if (part === 'channels') {
        if (key === 'name') mesh.channels.push({ name: value.replace(/^'(.*)'$/, '$1').slice(0, 200), frameIndex: 0, frameCount: 0 })
        else if ((key === 'frameIndex' || key === 'frameCount') && mesh.channels.length) mesh.channels.at(-1)[key] = int(value)
        if (mesh.channels.length > LIMITS.shapes) bad('too many shapes')
      } else if (part === 'fullWeights' && item) {
        mesh.weights.push(float(text.slice(2)))
        if (mesh.weights.length > LIMITS.shapes * 4) bad('too many shapes')
      }
    } else if (section === 'm_BindPose') {
      const cell = /^e([0-3])([0-3])$/.exec(key)
      if (!cell) return
      if (item) mesh.bindPose.push(new Float32Array(16))
      if (mesh.bindPose.length > LIMITS.bones || !mesh.bindPose.length) bad('bind pose')
      mesh.bindPose.at(-1)[Number(cell[1]) * 4 + Number(cell[2])] = float(value) // row-major, as Unity names them
    } else if (section === 'm_VertexData') {
      if (key === 'm_VertexCount') mesh.vertexCount = int(value, LIMITS.vertices)
      else if (key === 'm_DataSize') mesh.dataSize = int(value)
      else if (key === '_typelessdata') mesh.data = hexAfter(buffer, '    _typelessdata:')
      else if (key === 'stream') mesh.vertexChannels.push({ stream: int(value, 7), offset: 0, format: 0, dimension: 0 })
      else if (['offset', 'format', 'dimension'].includes(key) && mesh.vertexChannels.length) mesh.vertexChannels.at(-1)[key] = int(value, 255)
      if (mesh.vertexChannels.length > 32) bad('channels')
    } else if (section === 'm_StreamData') {
      if (key === 'path') mesh.streamPath = value.trim()
    }
  }

  const flush = () => {
    if (!size) return
    const line = pieces.length === 1 ? pieces[0] : Buffer.concat(pieces)
    pieces = []
    size = 0
    onLine(line)
  }

  return {
    write(chunk) {
      let start = 0
      for (let end = chunk.indexOf(10); end >= 0; end = chunk.indexOf(10, start)) {
        const rest = chunk.subarray(start, end)
        pieces.push(rest)
        size += rest.length
        start = end + 1
        flush()
      }
      if (start < chunk.length) {
        const rest = Buffer.from(chunk.subarray(start)) // the chunk may be reused
        pieces.push(rest)
        size += rest.length
        if (size > LIMITS.line) bad('line too long')
      }
    },
    end() {
      flush()
      if (!sawMesh) bad('not a text mesh')
      if (mesh.compression !== 0) bad('compressed')
      if (mesh.streamPath) bad('data kept in another file')
      if (deltaPosition.length !== deltaIndex.length * 3 || deltaNormal.length !== deltaPosition.length) bad('shapes')
      mesh.deltaIndex = deltaIndex.done()
      mesh.deltaPosition = deltaPosition.done()
      mesh.deltaNormal = deltaNormal.done()
      return mesh
    },
  }
}

// ---- vertex data ----

const half = bits => {
  const exponent = (bits >> 10) & 31
  const fraction = bits & 1023
  const sign = bits & 0x8000 ? -1 : 1
  if (exponent === 31) return fraction ? NaN : sign * Infinity
  return sign * (exponent ? (1 + fraction / 1024) * 2 ** (exponent - 15) : (fraction / 1024) * 2 ** -14)
}

// Unity's vertex formats: [bytes, reader]
const FORMATS = [
  [4, (b, at) => b.readFloatLE(at)],
  [2, (b, at) => half(b.readUInt16LE(at))],
  [1, (b, at) => b[at] / 255],
  [1, (b, at) => Math.max(b.readInt8(at) / 127, -1)],
  [2, (b, at) => b.readUInt16LE(at) / 65535],
  [2, (b, at) => Math.max(b.readInt16LE(at) / 32767, -1)],
  [1, (b, at) => b[at]],
  [1, (b, at) => b.readInt8(at)],
  [2, (b, at) => b.readUInt16LE(at)],
  [2, (b, at) => b.readInt16LE(at)],
  [4, (b, at) => b.readUInt32LE(at)],
  [4, (b, at) => b.readInt32LE(at)],
]

// Channel order: 0 position, 1 normal, 4 first UV, 12 blend weights, 13 blend indices.
// -> { positions, normals?, uvs?, weights? (4 per vertex), joints? (4 per vertex) }
function decodeVertices(mesh) {
  const count = mesh.vertexCount
  if (!count || !mesh.data || mesh.data.length < mesh.dataSize) bad('no vertex data')
  const strides = []
  for (const channel of mesh.vertexChannels) {
    const dimension = channel.dimension & 15
    if (!dimension) continue
    if (!FORMATS[channel.format]) bad('vertex format')
    const end = channel.offset + FORMATS[channel.format][0] * dimension
    strides[channel.stream] = Math.max(strides[channel.stream] ?? 0, Math.ceil(end / 4) * 4)
  }
  const starts = []
  let total = 0
  for (let stream = 0; stream < strides.length; stream++) {
    total = Math.ceil(total / 16) * 16
    starts[stream] = total
    total += (strides[stream] ?? 0) * count
  }
  if (total > mesh.data.length) bad('vertex data too short')

  const read = (index, size, Type) => {
    const channel = mesh.vertexChannels[index]
    const dimension = channel ? channel.dimension & 15 : 0
    if (!dimension) return null
    const [bytes, reader] = FORMATS[channel.format]
    const out = new Type(count * size)
    for (let v = 0; v < count; v++) {
      const at = starts[channel.stream] + v * strides[channel.stream] + channel.offset
      for (let i = 0; i < Math.min(size, dimension); i++) {
        const value = reader(mesh.data, at + i * bytes)
        if (!Number.isFinite(value)) bad('number')
        out[v * size + i] = value
      }
    }
    return out
  }

  const positions = read(0, 3, Float32Array)
  if (!positions) bad('no positions')
  const joints = read(13, 4, Uint32Array)
  let weights = read(12, 4, Float32Array)
  if (joints && !weights) {
    weights = new Float32Array(count * 4)
    for (let v = 0; v < count; v++) weights[v * 4] = 1
  }
  return { positions, normals: read(1, 3, Float32Array), uvs: read(4, 2, Float32Array), weights, joints }
}

// The triangles of one part, as vertex numbers.
function partIndices(mesh, part) {
  const width = mesh.indexFormat === 1 ? 4 : 2
  const { firstByte = 0, indexCount = 0, baseVertex = 0, topology = 0 } = part
  if (topology !== 0) return null // lines and points have nothing to draw here
  if (!mesh.indices || indexCount > LIMITS.indices || indexCount % 3 || firstByte + indexCount * width > mesh.indices.length) bad('indices')
  const out = new Uint32Array(indexCount)
  for (let i = 0; i < indexCount; i++) {
    const at = firstByte + i * width
    out[i] = (width === 4 ? mesh.indices.readUInt32LE(at) : mesh.indices.readUInt16LE(at)) + baseVertex
    if (out[i] >= mesh.vertexCount) bad('index out of range')
  }
  return out
}

module.exports = { createMeshParser, decodeVertices, partIndices, UnreadableMesh, LIMITS }
