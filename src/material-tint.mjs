// Decides whether an FBX material's own colour should still tint its picture. A coloured picture already carries the colour, so
// multiplying it by the file's default mid-grey makes skin, hair and boots far too dark; a plain white picture (a grey hoodie)
// gets its grey only from the material colour, so that colour must stay.

// pixels: RGBA bytes (a small downsized copy of the picture). True when the picture is nearly all white.
export function pictureIsWhite(pixels) {
  let sum = 0, count = 0
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] < 16) continue // see-through pixels say nothing about the colour
    sum += (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 765
    count++
  }
  return count === 0 || sum / count > 0.9
}
