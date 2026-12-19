// Reads the flattened picture stored inside a Photoshop (.psd) file, so models whose textures are PSDs (common in Unity projects)
// can be converted. Only the merged image is read, not the layers. Pure data in, data out (no DOM), so it is easy to test.
// Supports 8 and 16 bit, grayscale and RGB, raw and RLE (PackBits) data. Anything else throws an Error with a plain reason.
const MAX_PIXELS = 64 * 1024 * 1024 // a 8192 x 8192 picture; a bigger or damaged header is refused before memory is allocated

// bytes: Uint8Array -> { width, height, data: Uint8ClampedArray (RGBA, 4 bytes a pixel) }
export function decodePsd(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const need = (end) => { if (end > bytes.length) throw new Error('The picture file is cut short.') }
  need(26)
  if (view.getUint32(0) !== 0x38425053) throw new Error('This is not a Photoshop file.')
  if (view.getUint16(4) !== 1) throw new Error('Large Photoshop files (PSB) are not supported.')
  const channels = view.getUint16(12)
  const height = view.getUint32(14)
  const width = view.getUint32(18)
  const depth = view.getUint16(22)
  const mode = view.getUint16(24)
  if (!width || !height || width * height > MAX_PIXELS) throw new Error('The picture is empty or too big.')
  if (depth !== 8 && depth !== 16) throw new Error('Only 8 and 16 bit pictures are supported.')
  if (mode !== 1 && mode !== 3) throw new Error('Only grayscale and RGB pictures are supported.')
  const colours = mode === 1 ? 1 : 3
  if (channels < colours) throw new Error('The picture has too few channels.')
  let at = 26
  for (let i = 0; i < 3; i++) { need(at + 4); at += 4 + view.getUint32(at) } // colour mode data, image resources, layers
  need(at + 2)
  const compression = view.getUint16(at); at += 2
  const bytesPer = depth / 8
  const rowBytes = width * bytesPer
  const planes = Math.min(channels, colours + 1) // colour planes, then alpha if there is one; extra channels are ignored
  const rows = new Uint8Array(rowBytes * height * planes)
  if (compression === 0) {
    need(at + rowBytes * height * planes)
    rows.set(bytes.subarray(at, at + rowBytes * height * planes))
  } else if (compression === 1) {
    const counts = at + height * channels * 2
    need(counts)
    let source = counts
    // Byte counts for every row of every channel come first; the extra channels (after the planes we keep) are skipped over.
    for (let plane = 0; plane < channels; plane++) {
      for (let row = 0; row < height; row++) {
        const length = view.getUint16(at + (plane * height + row) * 2)
        need(source + length)
        if (plane < planes) {
          let out = (plane * height + row) * rowBytes
          const end = out + rowBytes
          for (let i = source; i < source + length && out < end;) {
            const n = view.getInt8(i++)
            if (n >= 0) { for (let k = 0; k <= n && out < end; k++) rows[out++] = bytes[i++] }
            else if (n !== -128) { const value = bytes[i++]; for (let k = 0; k < 1 - n && out < end; k++) rows[out++] = value }
          }
        }
        source += length
      }
    }
  } else {
    throw new Error('This Photoshop file is compressed in a way that is not supported.')
  }
  const data = new Uint8ClampedArray(width * height * 4)
  const sample = (plane, pixel) => rows[(plane * height * width + pixel) * bytesPer] // 16 bit: the high byte
  const hasAlpha = planes > colours
  for (let pixel = 0; pixel < width * height; pixel++) {
    const r = sample(0, pixel)
    data[pixel * 4] = r
    data[pixel * 4 + 1] = colours === 3 ? sample(1, pixel) : r
    data[pixel * 4 + 2] = colours === 3 ? sample(2, pixel) : r
    data[pixel * 4 + 3] = hasAlpha ? sample(colours, pixel) : 255
  }
  return { width, height, data }
}
