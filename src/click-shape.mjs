// Which parts of a character window should catch the mouse?
// The window is a transparent rectangle, but most of it is empty. These helpers turn "where the picture
// is not transparent" into a short list of rectangles (window pixels) for BrowserWindow.setShape(), so
// clicks in the empty parts reach whatever is behind. Everything here is pure; the page supplies pixels.

// The picture is mapped onto a fixed 64 x 64 grid. A fixed grid keeps remembered cells valid when the
// window is resized or zoomed, because a cell always means "this part of the picture".
export const GRID = 64

// A cell is set when any pixel inside it has alpha above `threshold`. `rgba` is image data of any size.
// The threshold is low so thin parts (hair, a finger) still count after the picture was shrunk.
export function maskFromAlpha(rgba, width, height, { grid = GRID, threshold = 8 } = {}) {
  const mask = new Uint8Array(grid * grid)
  if (!(width > 0 && height > 0) || rgba.length < width * height * 4) return mask
  for (let y = 0; y < height; y++) {
    const row = Math.min(grid - 1, Math.floor(y * grid / height)) * grid
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] > threshold) mask[row + Math.min(grid - 1, Math.floor(x * grid / width))] = 1
    }
  }
  return mask
}

// Remembers when each cell was last seen set. A character that waves or dances moves its limbs, so the
// shape keeps a cell for `holdMs` after it was last covered, and so spans the whole swing of a looping motion.
export function createTracker({ grid = GRID, holdMs = 1500 } = {}) {
  const seen = new Float64Array(grid * grid).fill(-Infinity)
  return {
    add(mask, now) {
      for (let index = 0; index < seen.length; index++) if (mask[index]) seen[index] = now
    },
    active(now) {
      const out = new Uint8Array(seen.length)
      for (let index = 0; index < seen.length; index++) out[index] = now - seen[index] <= holdMs ? 1 : 0
      return out
    },
    clear() { seen.fill(-Infinity) },
  }
}

// Grow every set cell by `rx` cells sideways and `ry` cells up and down, never past the grid.
export function growMask(mask, grid, rx, ry) {
  rx = Math.max(0, Math.floor(rx))
  ry = Math.max(0, Math.floor(ry))
  const across = new Uint8Array(mask.length)
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      if (!mask[y * grid + x]) continue
      for (let nx = Math.max(0, x - rx); nx <= Math.min(grid - 1, x + rx); nx++) across[y * grid + nx] = 1
    }
  }
  const out = new Uint8Array(mask.length)
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      if (!across[y * grid + x]) continue
      for (let ny = Math.max(0, y - ry); ny <= Math.min(grid - 1, y + ry); ny++) out[ny * grid + x] = 1
    }
  }
  return out
}

// The smallest box (in cells) holding every set cell, or null when none is set.
export function maskBounds(mask, grid) {
  let x0 = grid, y0 = grid, x1 = -1, y1 = -1
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      if (!mask[y * grid + x]) continue
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }
}

// Rows [y0, y1) combined: the runs of columns where any of those rows has a set cell.
function runsOf(mask, grid, y0, y1) {
  const runs = []
  let start = -1
  for (let x = 0; x <= grid; x++) {
    let on = false
    if (x < grid) {
      for (let y = y0; y < y1; y++) {
        if (mask[y * grid + x]) { on = true; break }
      }
    }
    if (on && start < 0) start = x
    else if (!on && start >= 0) { runs.push([start, x]); start = -1 }
  }
  return runs
}

// Rows are read `band` at a time; a run that repeats in the next band extends the same rectangle.
function bandRects(mask, grid, band) {
  const rects = []
  let open = new Map()
  for (let y = 0; y < grid; y += band) {
    const end = Math.min(grid, y + band)
    const next = new Map()
    for (const [x0, x1] of runsOf(mask, grid, y, end)) {
      const key = x0 + ':' + x1
      const above = open.get(key)
      if (above) {
        above.height = end - above.y
        next.set(key, above)
      } else {
        const rect = { x: x0, y, width: x1 - x0, height: end - y }
        rects.push(rect)
        next.set(key, rect)
      }
    }
    open = next
  }
  return rects
}

// The set cells as rectangles (in cells). A busy outline is read in thicker bands until it fits
// `maxRects`; combining rows only ever adds cells, so the result still covers every set cell.
export function maskRects(mask, grid = GRID, maxRects = 96) {
  for (let band = 1; band <= grid; band++) {
    const rects = bandRects(mask, grid, band)
    if (rects.length <= maxRects) return rects
  }
  const box = maskBounds(mask, grid)
  return box ? [box] : []
}

// Scale rectangles in cells onto the rectangle the picture occupies in the window (CSS pixels).
export function placeRects(rects, grid, content) {
  const cellWidth = content.width / grid
  const cellHeight = content.height / grid
  return rects.map(rect => ({
    x: content.left + rect.x * cellWidth,
    y: content.top + rect.y * cellHeight,
    width: rect.width * cellWidth,
    height: rect.height * cellHeight,
  }))
}

// Whole pixels, clipped to the window. Edges round outward, so a rectangle never shrinks.
export function clampRects(rects, width, height) {
  const out = []
  for (const rect of rects) {
    if (![rect?.x, rect?.y, rect?.width, rect?.height].every(Number.isFinite)) continue
    const x0 = Math.max(0, Math.floor(rect.x))
    const y0 = Math.max(0, Math.floor(rect.y))
    const x1 = Math.min(width, Math.ceil(rect.x + rect.width))
    const y1 = Math.min(height, Math.ceil(rect.y + rect.height))
    if (x1 > x0 && y1 > y0) out.push({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 })
  }
  return out
}

// A thin frame around the window, so its edges can still be grabbed to resize it.
export function edgeRects(width, height, thickness) {
  const t = Math.min(Math.floor(thickness), Math.floor(Math.min(width, height) / 2))
  if (!(t >= 1)) return width > 0 && height > 0 ? [{ x: 0, y: 0, width, height }] : []
  return [
    { x: 0, y: 0, width, height: t },
    { x: 0, y: height - t, width, height: t },
    { x: 0, y: t, width: t, height: height - 2 * t },
    { x: width - t, y: t, width: t, height: height - 2 * t },
  ]
}

export function sameRects(a, b) {
  return a.length === b.length && a.every((rect, index) =>
    rect.x === b[index].x && rect.y === b[index].y && rect.width === b[index].width && rect.height === b[index].height)
}

export function inRects(rects, x, y) {
  return rects.some(rect => x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height)
}

// The list to hand to setShape, in window pixels, or null for "no shape" (the whole window catches clicks).
//   mode     'box' (one rectangle around the character), 'outline' (follows its silhouette) or anything else for none
//   engaged  the pointer is on the character or its controls: the whole window is live, so the controls
//            can appear and be reached
//   mask     cells where the picture is covered (already held over time); content  where the picture sits in the window
//   ui       rectangles of other things that must stay clickable and visible (a speech bubble, a message)
// A shape is never empty: with no picture to go by, nothing is clipped.
export function shapeFor({ mode, engaged, mask, content, ui = [], width, height, padPx = 12, edge = 8, grid = GRID, maxRects = 96 }) {
  if (mode !== 'box' && mode !== 'outline') return null
  if (!(width > 0 && height > 0)) return null
  if (engaged) return [{ x: 0, y: 0, width, height }]
  if (!mask || !content || !(content.width > 0 && content.height > 0)) return null
  const grown = growMask(mask, grid, Math.ceil(padPx * grid / content.width), Math.ceil(padPx * grid / content.height))
  let cells
  if (mode === 'box') {
    const box = maskBounds(grown, grid)
    cells = box ? [box] : []
  } else {
    cells = maskRects(grown, grid, maxRects)
  }
  if (!cells.length) return null
  const rects = clampRects([...placeRects(cells, grid, content), ...ui, ...edgeRects(width, height, edge)], width, height)
  return rects.length ? rects : null
}

// Where a picture of `sourceWidth` x `sourceHeight` appears inside its element, which scales it to fit
// without cropping (CSS object-fit: contain). `box` is the element's rectangle in the window.
export function containRect(box, sourceWidth, sourceHeight) {
  if (!(box.width > 0 && box.height > 0 && sourceWidth > 0 && sourceHeight > 0)) return null
  const scale = Math.min(box.width / sourceWidth, box.height / sourceHeight)
  const width = sourceWidth * scale
  const height = sourceHeight * scale
  return { left: box.left + (box.width - width) / 2, top: box.top + (box.height - height) / 2, width, height }
}
