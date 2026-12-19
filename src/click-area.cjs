// Which part of a character window catches the mouse. The rest lets clicks through to what is behind it.
//   window   the whole window (the default: nothing changes)
//   box      a box around the character
//   outline  the character's outline
const { T } = require('./i18n.cjs')
const CLICK_AREAS = ['window', 'box', 'outline']
const DEFAULT_CLICK_AREA = 'window'
const CLICK_AREA_LABELS = { window: T('Whole window'), box: T('Box around character'), outline: T('Character outline') }

function normalizeClickArea(value) {
  return CLICK_AREAS.includes(value) ? value : DEFAULT_CLICK_AREA
}

// The shaped modes clip the window itself, so a bug could hide a character completely. They are only
// offered where the user can bring it back: a tray icon (not on Linux) or the global shortcut.
function clickAreaAvailable(area, canRecover) {
  return area === DEFAULT_CLICK_AREA || !!canRecover
}

// The page sends the rectangles; this is the only place they are trusted. Whole pixels, clipped to the
// window, at most `limit` of them. Returns null for anything that is not a list within the limit.
const MAX_SHAPE_RECTS = 160
function sanitizeRects(rects, width, height, limit = MAX_SHAPE_RECTS) {
  if (!Array.isArray(rects) || rects.length > limit || !(width > 0 && height > 0)) return null
  const out = []
  for (const rect of rects) {
    if (!rect || typeof rect !== 'object') continue
    const { x, y, width: w, height: h } = rect
    if (![x, y, w, h].every(Number.isFinite)) continue
    const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y))
    const x1 = Math.min(width, Math.ceil(x + w)), y1 = Math.min(height, Math.ceil(y + h))
    if (x1 > x0 && y1 > y0) out.push({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 })
  }
  return out
}

module.exports = {
  CLICK_AREAS, DEFAULT_CLICK_AREA, CLICK_AREA_LABELS, MAX_SHAPE_RECTS,
  normalizeClickArea, clickAreaAvailable, sanitizeRects,
}
