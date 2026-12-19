// How large a picture to draw for a box of window pixels, under a quality level (see quality.cjs).
//   scale        pixels per window pixel the level asks for: its minimum, or the display's own scale when the level
//                follows it, whichever is larger
//   maxSide / maxPixels  the level's limits on the picture. The picture only ever shrinks to fit them.
// The window shows the picture stretched to the box, so a picture larger than the box is a sharper one.
export function pixelScale(limits, displayScale = 1) {
  const display = limits.displayScale && Number.isFinite(displayScale) && displayScale > 0 ? displayScale : 1
  return Math.max(limits.minScale ?? 1, display)
}

export function bufferSize(width, height, limits, displayScale = 1) {
  const scale = pixelScale(limits, displayScale)
  const wanted = [Math.max(1, width * scale), Math.max(1, height * scale)]
  const fit = Math.min(1, limits.maxSide / Math.max(...wanted), Math.sqrt(limits.maxPixels / (wanted[0] * wanted[1])))
  return [Math.max(1, Math.floor(wanted[0] * fit)), Math.max(1, Math.floor(wanted[1] * fit))]
}
