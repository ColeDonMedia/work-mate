// Model detail: how many of a 3D model's triangles are kept when it loads. Separate from Quality (which is about
// textures and drawing); this one makes the model itself lighter, for heavy avatars or a weak computer.
const { T } = require('./i18n.cjs')
const DETAIL_LEVELS = {
  full: { triangleRatio: 1 },
  medium: { triangleRatio: 0.5 },
  light: { triangleRatio: 0.25 },
}
const DETAIL_ORDER = ['full', 'medium', 'light']
const DETAIL_LABELS = { full: T('Full detail'), medium: T('Medium detail'), light: T('Light detail (fastest)') }
const DEFAULT_DETAIL = 'full'

function normalizeDetail(value) {
  return typeof value === 'string' && Object.hasOwn(DETAIL_LEVELS, value) ? value : DEFAULT_DETAIL
}

// What the renderer needs: the level's name and its limit.
function detailSettings(value) {
  const detail = normalizeDetail(value)
  return { detail, ...DETAIL_LEVELS[detail] }
}

module.exports = { DETAIL_LEVELS, DETAIL_ORDER, DETAIL_LABELS, DEFAULT_DETAIL, normalizeDetail, detailSettings }
