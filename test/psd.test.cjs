// Tests for the Photoshop picture reader (psd.mjs): PSDs are built byte by byte, raw and RLE, then decoded.
const test = require('node:test')
const assert = require('node:assert/strict')

function psd({ width, height, channels, depth = 8, mode = 3, compression, planes }) {
  const head = Buffer.alloc(26)
  head.write('8BPS', 0, 'latin1'); head.writeUInt16BE(1, 4); head.writeUInt16BE(channels, 12)
  head.writeUInt32BE(height, 14); head.writeUInt32BE(width, 18); head.writeUInt16BE(depth, 22); head.writeUInt16BE(mode, 24)
  const empty = Buffer.alloc(4) // colour mode data, image resources, layer info: all empty
  const comp = Buffer.alloc(2); comp.writeUInt16BE(compression)
  let body
  if (compression === 0) body = Buffer.concat(planes.map(p => Buffer.from(p)))
  else {
    // RLE: one literal run per row ((len-1), bytes), counts first
    const rows = planes.flatMap(p => { const out = []; for (let r = 0; r < height; r++) out.push(Buffer.from(p.slice(r * width * depth / 8, (r + 1) * width * depth / 8))); return out })
    const encoded = rows.map(row => Buffer.concat([Buffer.from([row.length - 1]), row]))
    const counts = Buffer.alloc(encoded.length * 2); encoded.forEach((e, i) => counts.writeUInt16BE(e.length, i * 2))
    body = Buffer.concat([counts, ...encoded])
  }
  return new Uint8Array(Buffer.concat([head, empty, empty, empty, comp, body]))
}

test('raw RGB picture decodes to opaque RGBA', async () => {
  const { decodePsd } = await import('../src/psd.mjs')
  const out = decodePsd(psd({ width: 2, height: 1, channels: 3, compression: 0, planes: [[10, 20], [30, 40], [50, 60]] }))
  assert.equal(out.width, 2); assert.equal(out.height, 1)
  assert.deepEqual([...out.data], [10, 30, 50, 255, 20, 40, 60, 255])
})

test('RLE picture with an alpha channel keeps the alpha', async () => {
  const { decodePsd } = await import('../src/psd.mjs')
  const out = decodePsd(psd({ width: 2, height: 2, channels: 4, compression: 1, planes: [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [200, 201, 202, 203]] }))
  assert.deepEqual([...out.data.slice(0, 8)], [1, 5, 9, 200, 2, 6, 10, 201])
  assert.deepEqual([...out.data.slice(8, 12)], [3, 7, 11, 202])
})

test('a repeated RLE run, grayscale and 16 bit are read', async () => {
  const { decodePsd } = await import('../src/psd.mjs')
  const head = psd({ width: 4, height: 1, channels: 1, mode: 1, compression: 1, planes: [[0, 0, 0, 0]] })
  // replace the literal row by a run of four 77s: count 2, bytes (1-4 = -3 -> 0xFD), 77
  const fixed = Buffer.concat([Buffer.from(head.slice(0, head.length - 7)), Buffer.from([0, 2, 0xfd, 77])])
  assert.deepEqual([...decodePsd(new Uint8Array(fixed)).data.slice(0, 8)], [77, 77, 77, 255, 77, 77, 77, 255])
  const sixteen = decodePsd(psd({ width: 1, height: 1, channels: 3, depth: 16, compression: 0, planes: [[0xab, 0xcd], [0x12, 0x34], [0x56, 0x78]] }))
  assert.deepEqual([...sixteen.data], [0xab, 0x12, 0x56, 255])
})

test('damaged or unsupported files are refused with a reason, not a crash', async () => {
  const { decodePsd } = await import('../src/psd.mjs')
  assert.throws(() => decodePsd(new Uint8Array(30)), /not a Photoshop file/)
  const whole = psd({ width: 2, height: 2, channels: 3, compression: 0, planes: [[1, 2, 3, 4], [1, 2, 3, 4], [1, 2, 3, 4]] })
  assert.throws(() => decodePsd(whole.slice(0, whole.length - 5)), /cut short/)
  assert.throws(() => decodePsd(psd({ width: 1, height: 1, channels: 3, compression: 2, planes: [[1], [1], [1]] })), /not supported/)
  assert.throws(() => decodePsd(psd({ width: 1, height: 1, channels: 4, mode: 4, compression: 0, planes: [[1], [1], [1], [1]] })), /grayscale and RGB/)
})
