// Picks the square of a character's picture that becomes its gallery portrait. Pure: it works on pixel numbers, so the
// rule can be tested without a canvas. A tall figure is cropped to the head and shoulders; anything else (a bust,
// an icon, a picture) is kept whole inside a square.

export const PORTRAIT_SIZE = 128
// A figure counts as tall when it is clearly taller than it is wide.
const TALL = 1.25
// How much of a tall figure, measured from the top, the portrait shows.
const HEAD_AND_SHOULDERS = 0.42

// The box around the visible pixels of an RGBA image, or null when it is empty. `data` is a Uint8ClampedArray.
export function opaqueBounds(data, width, height, alphaMin = 12) {
  let left = width, top = height, right = -1, bottom = -1
  for (let y = 0; y < height; y++) {
    const row = y * width * 4
    for (let x = 0; x < width; x++) {
      if (data[row + x * 4 + 3] <= alphaMin) continue
      if (x < left) left = x
      if (x > right) right = x
      if (y < top) top = y
      if (y > bottom) bottom = y
    }
  }
  return right < 0 ? null : { left, top, right, bottom }
}

// The square to cut, in pixels of the source: { x, y, size }. It can reach past the picture's edge; the canvas then
// leaves that part transparent, so a figure stays in the middle of its portrait.
export function portraitRect(bounds, width, height) {
  if (!bounds) {
    const size = Math.max(1, Math.min(width, height))
    return { x: Math.round((width - size) / 2), y: Math.round((height - size) / 2), size }
  }
  const boxWidth = bounds.right - bounds.left + 1
  const boxHeight = bounds.bottom - bounds.top + 1
  const middle = bounds.left + boxWidth / 2
  if (boxHeight / boxWidth <= TALL) {
    const size = Math.max(boxWidth, boxHeight)
    return { x: Math.round(middle - size / 2), y: Math.round(bounds.top + boxHeight / 2 - size / 2), size }
  }
  const size = Math.max(boxWidth, Math.round(boxHeight * HEAD_AND_SHOULDERS))
  return { x: Math.round(middle - size / 2), y: Math.round(bounds.top - size * 0.05), size }
}
