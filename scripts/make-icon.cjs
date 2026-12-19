// Draws the app icon from scratch (no source art, no dependencies) and writes:
//   assets/icon.ico   packaged exe icon (PNG-in-ICO, sizes 256/64/48/32/16)
//   src/icon.png      256 px window/taskbar icon used at run time
//   src/tray.png      32 px tray icon
// Run with: node scripts/make-icon.cjs
const { deflateSync } = require('node:zlib')
const { mkdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = buffer => {
  let c = 0xffffffff
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'ascii')
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}
function encodePng(size, rgba) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.set([8, 6, 0, 0, 0], 8)
  const rows = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y++) rows.set(rgba.subarray(y * size * 4, (y + 1) * size * 4), y * (size * 4 + 1) + 1)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ])
}

const mix = (a, b, t) => a.map((value, index) => value + (b[index] - value) * t)
const inRoundedSquare = (x, y, radius) => {
  const dx = Math.max(Math.abs(x - 0.5) - (0.5 - radius), 0)
  const dy = Math.max(Math.abs(y - 0.5) - (0.5 - radius), 0)
  return dx * dx + dy * dy <= radius * radius
}
const inEllipse = (x, y, cx, cy, rx, ry) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1

// Colour of one point of the icon in unit coordinates, or null where it is transparent.
function sample(x, y) {
  if (!inRoundedSquare(x, y, 0.22)) return null
  let colour = mix([45, 84, 66], [15, 26, 23], (x + y) / 2)
  if (inEllipse(x, y, 0.5, 0.92, 0.36, 0.3)) colour = [159, 226, 187]
  if (inEllipse(x, y, 0.5, 0.42, 0.2, 0.2)) colour = [214, 242, 226]
  if (inEllipse(x, y, 0.76, 0.22, 0.065, 0.065)) colour = [159, 226, 187]
  return colour
}

function render(size) {
  const grid = size >= 64 ? 4 : 8
  const pixels = Buffer.alloc(size * size * 4)
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, covered = 0
      for (let sy = 0; sy < grid; sy++) {
        for (let sx = 0; sx < grid; sx++) {
          const colour = sample((px + (sx + 0.5) / grid) / size, (py + (sy + 0.5) / grid) / size)
          if (!colour) continue
          r += colour[0]; g += colour[1]; b += colour[2]; covered++
        }
      }
      const at = (py * size + px) * 4
      if (covered) pixels.set([Math.round(r / covered), Math.round(g / covered), Math.round(b / covered), Math.round(255 * covered / (grid * grid))], at)
    }
  }
  return encodePng(size, pixels)
}

function encodeIco(images) {
  const head = Buffer.alloc(6 + 16 * images.length)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(images.length, 4)
  let offset = head.length
  images.forEach(({ size, png }, index) => {
    const at = 6 + index * 16
    head[at] = size === 256 ? 0 : size
    head[at + 1] = size === 256 ? 0 : size
    head.writeUInt16LE(1, at + 4)
    head.writeUInt16LE(32, at + 6)
    head.writeUInt32LE(png.length, at + 8)
    head.writeUInt32LE(offset, at + 12)
    offset += png.length
  })
  return Buffer.concat([head, ...images.map(image => image.png)])
}

const root = join(__dirname, '..')
mkdirSync(join(root, 'assets'), { recursive: true })
const sizes = [256, 64, 48, 32, 16]
const images = sizes.map(size => ({ size, png: render(size) }))
writeFileSync(join(root, 'assets', 'icon.ico'), encodeIco(images))
writeFileSync(join(root, 'src', 'icon.png'), images[0].png)
writeFileSync(join(root, 'src', 'tray.png'), render(32))
console.log('wrote assets/icon.ico, src/icon.png, src/tray.png')
