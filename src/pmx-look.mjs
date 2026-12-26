// MikuMikuDance's look (toon ramp, outline, "add" shine picture) worked out as VRM MToon settings, for vrm-export.mjs.
// Multiply and sub-picture shine have no MToon counterpart and are left out.

// The ten ramps built into MMD (toon01.bmp to toon10.bmp): the colour of the shaded end, and where light turns to shade.
// `at` is the turning point from the top (lit) to the bottom (shaded) of the picture, `width` how much of it is gradual.
const SHARED = [
  { color: [205, 205, 205], at: 0.5, width: 0 },
  { color: [245, 225, 225], at: 0.5, width: 0 },
  { color: [154, 154, 154], at: 0.5, width: 0 },
  { color: [248, 239, 235], at: 0.5, width: 0 },
  { color: [255, 231, 221], at: 0.72, width: 0.25 },
  { color: [195, 172, 3], at: 0.72, width: 0.25 },
  null, null, null, null, // toon07 to toon10 are plain white: no shade at all
]
const PLAIN = { color: [255, 255, 255], at: 0.5, width: 0 }

// A toon picture's middle column, top row first, as [r, g, b] -> the same three things.
export function rampFromColumn(column) {
  if (!column.length) return null
  const top = column[0], bottom = column.at(-1)
  const span = [0, 1, 2].map(k => bottom[k] - top[k])
  const size = span.reduce((sum, v) => sum + v * v, 0)
  if (size < 36) return { color: [...bottom], at: 0.5, width: 0 }
  // How far each row has gone from the lit colour to the shaded one.
  const gone = column.map(row => row.reduce((sum, v, k) => sum + (v - top[k]) * span[k], 0) / size)
  const first = level => { const i = gone.findIndex(v => v >= level); return (i < 0 ? column.length : i) / column.length }
  return { color: [...bottom], at: first(0.5), width: first(0.9) - first(0.1) }
}

const linear = value => { const v = value / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
const clamp = (v, low, high) => Math.min(high, Math.max(low, v))

// MMD picks a ramp row by how the surface faces the light (top = facing it). MToon shades around `-shift`, over 2 x (1 - toony).
export function shadeFromRamp(ramp) {
  return {
    shade: { map: 'main', color: ramp.color.map(linear), strength: 1, tint: true },
    shift: clamp(2 * ramp.at - 1, -0.9, 0.9),
    toony: clamp(1 - ramp.width, 0.5, 0.95),
  }
}

// `material` as parsed, `ramp` from its own toon picture (null when it has none), `edgeScale` the average over its corners.
export function mmdToon(material, ramp, sphere, edgeScale) {
  const shared = material.sharedToon !== undefined ? SHARED[material.sharedToon] ?? PLAIN : null
  const settings = shadeFromRamp(ramp ?? shared ?? PLAIN)
  const [red, green, blue, alpha] = material.edgeColor ?? [0, 0, 0, 0]
  // Edge size 1 is a thin line: about a millimetre on a person-sized model.
  // MikuMikuDance's line keeps its thickness on screen (share of half the window's height); a width in the model's own units
  // gets thinner than a pixel and speckles.
  const width = Math.min(2, material.edgeSize ?? 0) * Math.min(1, edgeScale) * 0.003
  if (material.flags & 0x10 && alpha > 0.2 && width > 0.0001) settings.outline = { width, screen: true, color: [red, green, blue].map(v => linear(v * 255)) }
  if (sphere && material.sphereMode === 2) settings.matcap = sphere
  return settings
}

// The middle column of a loaded picture, or null where it cannot be read (no page, no picture).
export function imageColumn(image) {
  if (typeof document === 'undefined' || !image?.width) return null
  let source = image
  if (image.data) { // a TGA loaded by three.js is raw pixels, which drawImage refuses
    source = document.createElement('canvas')
    source.width = image.width
    source.height = image.height
    source.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(image.data.buffer, image.data.byteOffset, image.data.length), image.width, image.height), 0, 0)
  }
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 64
  const context = canvas.getContext('2d', { willReadFrequently: true })
  context.drawImage(source, image.width >> 1, 0, 1, image.height, 0, 0, 1, 64)
  const { data } = context.getImageData(0, 0, 1, 64)
  return Array.from({ length: 64 }, (_, y) => [data[y * 4], data[y * 4 + 1], data[y * 4 + 2]])
}
