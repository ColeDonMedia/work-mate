// Cuts a gallery portrait out of a rendered picture (a canvas, an image canvas or a video): a PORTRAIT_SIZE square with
// the figure's head and shoulders in it (see portrait.mjs for the rule). It must run right after a draw, while a WebGL
// canvas still holds its pixels. Returns a PNG data address, or null if the picture cannot be read (or, with
// allowEmpty false, if nothing in it is visible).
import { PORTRAIT_SIZE, opaqueBounds, portraitRect } from './portrait.mjs'

const PROBE_SIDE = 192 // the figure's outline is found on a copy this large, which is plenty and cheap

function canvasOf(width, height) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

export function portraitOf(view, { allowEmpty = true } = {}) {
  try {
    const width = view.videoWidth || view.width, height = view.videoHeight || view.height
    if (!width || !height) return null
    const shrink = Math.min(1, PROBE_SIDE / Math.max(width, height))
    const probeWidth = Math.max(1, Math.round(width * shrink)), probeHeight = Math.max(1, Math.round(height * shrink))
    const probe = canvasOf(probeWidth, probeHeight)
    const probeContext = probe.getContext('2d', { willReadFrequently: true })
    probeContext.drawImage(view, 0, 0, probeWidth, probeHeight)
    const bounds = opaqueBounds(probeContext.getImageData(0, 0, probeWidth, probeHeight).data, probeWidth, probeHeight)
    if (!bounds && !allowEmpty) return null
    const rect = portraitRect(bounds, probeWidth, probeHeight)
    const scale = 1 / shrink
    const out = canvasOf(PORTRAIT_SIZE, PORTRAIT_SIZE)
    const context = out.getContext('2d')
    context.imageSmoothingQuality = 'high'
    // A square that reaches past the picture is clipped by the canvas: that part stays transparent.
    context.drawImage(view, rect.x * scale, rect.y * scale, rect.size * scale, rect.size * scale, 0, 0, PORTRAIT_SIZE, PORTRAIT_SIZE)
    return out.toDataURL('image/png')
  } catch {
    return null
  }
}
