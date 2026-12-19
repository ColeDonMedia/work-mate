const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, writeFileSync, rmSync, realpathSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { readVrmThumbnail, thumbnailImage, squareOf } = require('../src/vrm-thumbnail.cjs')

// A few bytes that start like a PNG, which is all the reader checks; the pictures are decoded later by the app.
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('thumbnail-body')])
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('thumbnail-body')])

const pad = (buffer, fill) => Buffer.concat([buffer, Buffer.alloc((4 - (buffer.length % 4)) % 4, fill)])

// A GLB file: the JSON chunk, then a binary chunk holding `before` (other data) and then `image`.
function glb({ extensions, image = PNG, before = Buffer.from('some-mesh-data'), imageOverride = {}, viewOverride = {}, binLength }) {
  const bin = pad(Buffer.concat([before, image]), 0)
  const json = {
    asset: { version: '2.0' },
    buffers: [{ byteLength: bin.length }],
    bufferViews: [{ buffer: 0, byteOffset: before.length, byteLength: image.length, ...viewOverride }],
    images: [{ bufferView: 0, mimeType: 'image/png', ...imageOverride }],
    textures: [{ source: 0 }],
    extensions,
  }
  const jsonBytes = pad(Buffer.from(JSON.stringify(json), 'utf8'), 0x20)
  const head = Buffer.alloc(12)
  head.writeUInt32LE(0x46546c67, 0)
  head.writeUInt32LE(2, 4)
  head.writeUInt32LE(12 + 8 + jsonBytes.length + 8 + bin.length, 8)
  const chunk = (type, data, length = data.length) => {
    const top = Buffer.alloc(8)
    top.writeUInt32LE(length, 0)
    top.writeUInt32LE(type, 4)
    return Buffer.concat([top, data])
  }
  return Buffer.concat([head, chunk(0x4e4f534a, jsonBytes), chunk(0x004e4942, bin, binLength)])
}

const vrm0 = { VRM: { meta: { texture: 0 } } }
const vrm1 = { VRMC_vrm: { meta: { thumbnailImage: 0 } } }

const sandbox = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'mate-vrmthumb-')))
  return { root, write: (name, bytes) => { const path = join(root, name); writeFileSync(path, bytes); return path }, done: () => rmSync(root, { recursive: true, force: true }) }
}

test('reads the picture of a VRM 0.x file (the meta texture)', async () => {
  const box = sandbox()
  try {
    assert.deepEqual(await readVrmThumbnail(box.write('a.vrm', glb({ extensions: vrm0 }))), PNG)
  } finally {
    box.done()
  }
})

test('reads the picture of a VRM 1.0 file (the meta thumbnail image) and accepts a JPEG', async () => {
  const box = sandbox()
  try {
    assert.deepEqual(await readVrmThumbnail(box.write('b.vrm', glb({ extensions: vrm1, image: JPG, imageOverride: { mimeType: 'image/jpeg' } }))), JPG)
  } finally {
    box.done()
  }
})

test('a model with no thumbnail named, or one that points at nothing, gives null', async () => {
  const box = sandbox()
  try {
    assert.equal(await readVrmThumbnail(box.write('none.vrm', glb({ extensions: {} }))), null)
    assert.equal(await readVrmThumbnail(box.write('range0.vrm', glb({ extensions: { VRM: { meta: { texture: 5 } } } }))), null)
    assert.equal(await readVrmThumbnail(box.write('range1.vrm', glb({ extensions: { VRMC_vrm: { meta: { thumbnailImage: 9 } } } }))), null)
    assert.equal(await readVrmThumbnail(box.write('neg.vrm', glb({ extensions: { VRM: { meta: { texture: -1 } } } }))), null)
  } finally {
    box.done()
  }
})

test('bytes that are not a PNG or JPEG are refused, whatever the file claims', async () => {
  const box = sandbox()
  try {
    const script = Buffer.from('<script>alert(1)</script>')
    assert.equal(await readVrmThumbnail(box.write('html.vrm', glb({ extensions: vrm0, image: script }))), null)
  } finally {
    box.done()
  }
})

test('a picture that reaches past its chunk, past the file, or is too large is refused', async () => {
  const box = sandbox()
  try {
    assert.equal(await readVrmThumbnail(box.write('past-chunk.vrm', glb({ extensions: vrm0, viewOverride: { byteLength: 5000 } }))), null)
    assert.equal(await readVrmThumbnail(box.write('past-offset.vrm', glb({ extensions: vrm0, viewOverride: { byteOffset: 99999 } }))), null)
    assert.equal(await readVrmThumbnail(box.write('negative.vrm', glb({ extensions: vrm0, viewOverride: { byteOffset: -4 } }))), null)
    assert.equal(await readVrmThumbnail(box.write('huge.vrm', glb({ extensions: vrm0, image: Buffer.concat([PNG, Buffer.alloc(4 * 1024 * 1024)]) }))), null)
    const whole = glb({ extensions: vrm0 })
    assert.equal(await readVrmThumbnail(box.write('cut.vrm', whole.subarray(0, whole.length - 10))), null, 'a truncated file')
  } finally {
    box.done()
  }
})

test('files that are not a GLB, are empty, or are missing give null and never throw', async () => {
  const box = sandbox()
  try {
    assert.equal(await readVrmThumbnail(box.write('text.vrm', Buffer.from('not a model at all, just words'))), null)
    assert.equal(await readVrmThumbnail(box.write('empty.vrm', Buffer.alloc(0))), null)
    assert.equal(await readVrmThumbnail(join(box.root, 'missing.vrm')), null)
    assert.equal(await readVrmThumbnail(box.root), null, 'a folder')
    const broken = glb({ extensions: vrm0 })
    broken.write('{{{{', 20) // the JSON chunk no longer parses
    assert.equal(await readVrmThumbnail(box.write('badjson.vrm', broken)), null)
  } finally {
    box.done()
  }
})

test('thumbnailImage prefers the VRM 1.0 field and ignores malformed input', () => {
  assert.equal(thumbnailImage({ images: [{}, {}], textures: [{ source: 1 }], extensions: { VRM: { meta: { texture: 0 } }, VRMC_vrm: { meta: { thumbnailImage: 0 } } } }), 0)
  assert.equal(thumbnailImage({ images: [{}, {}], textures: [{ source: 1 }], extensions: vrm0 }), 1)
  assert.equal(thumbnailImage(null), -1)
  assert.equal(thumbnailImage({ images: 'x', extensions: vrm1 }), -1)
  assert.equal(thumbnailImage({ images: [{}], textures: [{ source: 4 }], extensions: vrm0 }), -1)
})

test('squareOf takes the largest square, from the top of a tall picture', () => {
  assert.deepEqual(squareOf(512, 512), { x: 0, y: 0, size: 512 })
  assert.deepEqual(squareOf(300, 600), { x: 0, y: 0, size: 300 })
  assert.deepEqual(squareOf(600, 300), { x: 150, y: 0, size: 300 })
  assert.equal(squareOf(0, 0).size, 1)
})
