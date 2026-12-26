// Quality levels. A level is a whole set of rendering limits, not only a texture size:
//   textureCap  the longer side a model's textures may keep, in pixels (bigger keeps more detail and uses more memory)
//   antialias   smooth the jagged edges of a 3D or Live2D model (chosen when the model loads)
//   minScale    the picture is never drawn smaller than this many pixels per window pixel
//   displayScale  also draw one pixel per screen pixel on a sharper (scaled) display
//   maxSide / maxPixels  the largest picture drawn, so a big window cannot cost more than the level allows
// "normal" is the default. "low" keeps what the app did before this setting existed (no smoothing, one pixel per
// window pixel) with smaller textures, for a weak computer.
const { T } = require('./i18n.cjs')
const QUALITY_LEVELS = {
  low: { textureCap: 512, antialias: false, minScale: 1, displayScale: false, maxSide: 512, maxPixels: 147456 },
  normal: { textureCap: 1024, antialias: true, minScale: 1, displayScale: true, maxSide: 768, maxPixels: 262144 },
  high: { textureCap: 2048, antialias: true, minScale: 1.5, displayScale: true, maxSide: 1536, maxPixels: 786432 },
  max: { textureCap: 4096, antialias: true, minScale: 2, displayScale: true, maxSide: 2048, maxPixels: 2097152 },
}
const QUALITY_ORDER = ['low', 'normal', 'high', 'max']
const QUALITY_LABELS = { low: T('Low (fastest)'), normal: T('Normal'), high: T('High (sharp)'), max: T('Maximum (sharpest)') }
const DEFAULT_QUALITY = 'normal'

function normalizeQuality(value) {
  return typeof value === 'string' && Object.hasOwn(QUALITY_LEVELS, value) ? value : DEFAULT_QUALITY
}

// What the renderer needs: the level's name and its limits.
function qualitySettings(value) {
  const level = normalizeQuality(value)
  return { level, ...QUALITY_LEVELS[level] }
}

module.exports = { QUALITY_LEVELS, QUALITY_ORDER, QUALITY_LABELS, DEFAULT_QUALITY, normalizeQuality, qualitySettings }
