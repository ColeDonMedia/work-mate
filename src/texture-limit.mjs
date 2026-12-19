// How big a texture may be. A model's textures are often far larger than a desktop window can show
// (a 2048 px atlas for an avatar drawn 400 px tall; two 8192 px sheets for a Live2D model), and each
// one costs width x height x 4 bytes on the CPU and again on the GPU, plus about a third more for mipmaps.

// The size a texture shrinks to so its longer side fits `cap`. The aspect ratio is kept, a texture
// that already fits is left alone, and nothing is ever enlarged. A cap of 0 (or anything unusable)
// means "no limit".
export function fitTexture(width, height, cap) {
  const w = Math.max(1, Math.floor(width) || 1)
  const h = Math.max(1, Math.floor(height) || 1)
  if (!(cap >= 1) || Math.max(w, h) <= cap) return { width: w, height: h, changed: false }
  const scale = cap / Math.max(w, h)
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)), changed: true }
}

// Memory one texture takes once uploaded: four bytes a pixel, a third more for its mipmaps.
export function textureBytes(width, height) {
  return Math.round(Math.max(0, width) * Math.max(0, height) * 4 * (4 / 3))
}
