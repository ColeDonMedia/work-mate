// Draws the chosen effect (see effects.cjs) on its own see-through canvas above the character, at the chosen frame
// rate. It is a flat overlay: the 3D scene, saved screenshots and clicks are not touched.
import { COUNTS, particle } from './effects.cjs'

const shapes = {
  heart: new Path2D('M0 .9C-1.4 0 -.9 -1 0 -.35C.9 -1 1.4 0 0 .9Z'),
  petal: new Path2D('M0 -1C.9 -.5 .7 .7 0 1C-.7 .7 -.9 -.5 0 -1Z'),
  star: new Path2D('M0 -1L.22 -.22L1 0L.22 .22L0 1L-.22 .22L-1 0L-.22 -.22Z'),
}
// A thin darker edge keeps pale pieces visible over a light desktop.
const STYLES = {
  sparkles: { shape: shapes.star, fill: '#ffe27a', edge: '#a87400' },
  hearts: { shape: shapes.heart, fill: '#ff6b9a', edge: '#9c1f4c' },
  snow: { fill: '#ffffff', edge: '#6d8fb8' },
  petals: { shape: shapes.petal, fill: '#ffc1d6', edge: '#c2557e' },
  fireflies: { glow: '#d9ff66' },
}

function drawPiece(context, style, { size, alpha, angle }) {
  context.globalAlpha = alpha
  if (style.glow) {
    const light = context.createRadialGradient(0, 0, 0, 0, 0, size)
    light.addColorStop(0, '#fffde0')
    light.addColorStop(0.3, style.glow)
    light.addColorStop(1, 'rgba(160, 220, 40, 0)')
    context.fillStyle = light
    context.beginPath()
    context.arc(0, 0, size, 0, Math.PI * 2)
    context.fill()
    return
  }
  context.rotate(angle)
  context.scale(size, size)
  context.fillStyle = style.fill
  context.strokeStyle = style.edge
  context.lineWidth = 1 / size
  let shape = style.shape
  if (!shape) {
    shape = new Path2D()
    shape.arc(0, 0, 1, 0, Math.PI * 2)
  }
  context.fill(shape)
  context.stroke(shape)
}

// rate: frames a second to draw at. Call show() again whenever the choice or anything that pauses it changes.
export function effectsLayer(canvas, rate) {
  const context = canvas.getContext('2d')
  let kind = 'none', timer

  function draw() {
    const scale = Math.min(window.devicePixelRatio || 1, 2)
    const width = canvas.clientWidth, height = canvas.clientHeight
    if (canvas.width !== Math.round(width * scale) || canvas.height !== Math.round(height * scale)) {
      canvas.width = Math.round(width * scale)
      canvas.height = Math.round(height * scale)
    }
    context.setTransform(scale, 0, 0, scale, 0, 0)
    context.clearRect(0, 0, width, height)
    const seconds = performance.now() / 1000
    for (let index = 0; index < COUNTS[kind]; index++) {
      const piece = particle(kind, index, seconds)
      context.save()
      context.translate(piece.x * width, piece.y * height)
      drawPiece(context, STYLES[kind], piece)
      context.restore()
    }
    timer = setTimeout(draw, 1000 / rate())
  }

  return {
    show(next) {
      clearTimeout(timer)
      kind = next
      canvas.hidden = next === 'none'
      if (!canvas.hidden) draw()
    },
  }
}
