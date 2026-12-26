import * as PIXI from 'pixi.js'
import { install } from '@pixi/unsafe-eval'
import { fitTexture, textureBytes } from './texture-limit.mjs'
import { createLife } from './idle-life.mjs'
import { addLooseFiles, encodePath, requiredFiles } from './live2d-extras.mjs'
import { widenMaskLayout } from './live2d-masks.mjs'
import { regionFromAreas } from './hit-regions.mjs'
import { live2dFrame, normalizeFraming } from './framing.mjs'
import { t, T } from './i18n.cjs'

// Use Pixi's handwritten uniform setters so the renderer's CSP can block eval.
install(PIXI)

// Live2D sheets are often 4096 or 8192 px square (hundreds of MB once uploaded). Each one shrinks to fit
// `cap` right after loading and before the first draw, so the full-size image is never uploaded.
// The model refers to its textures by 0..1 coordinates, so a smaller sheet draws the same picture.
// `bitmaps` lists the new images; they must stay open until the model is destroyed (a lost graphics
// context uploads them again).
async function limitTextures(textures, cap, onProgress) {
  const result = { textures: textures.length, shrunk: 0, failed: 0, bytesBefore: 0, bytesAfter: 0, bitmaps: [] }
  let done = 0
  for (const texture of textures) {
    const base = texture.baseTexture
    const resource = base?.resource
    const image = resource?.source
    if (image instanceof HTMLImageElement && image.naturalWidth > 0) {
      const fit = fitTexture(image.naturalWidth, image.naturalHeight, cap)
      result.bytesBefore += textureBytes(image.naturalWidth, image.naturalHeight)
      if (fit.changed) {
        try {
          // The same premultiplication Pixi would apply when it uploads the image.
          const bitmap = await createImageBitmap(image, {
            resizeWidth: fit.width, resizeHeight: fit.height, resizeQuality: 'high',
            premultiplyAlpha: base.alphaMode === PIXI.ALPHA_MODES.UNPACK ? 'premultiply' : 'none',
          })
          resource.source = bitmap
          resource.resize(fit.width, fit.height)
          image.removeAttribute('src') // Let go of the full-size picture.
          result.bitmaps.push(bitmap)
          result.shrunk++
          result.bytesAfter += textureBytes(fit.width, fit.height)
        } catch {
          result.failed++ // The sheet stays at full size; the model still works.
          result.bytesAfter += textureBytes(image.naturalWidth, image.naturalHeight)
        }
      } else {
        result.bytesAfter += textureBytes(image.naturalWidth, image.naturalHeight)
      }
    }
    onProgress?.({ stage: 'textures', done: ++done, total: textures.length })
  }
  return result
}

const MAX_VTUBE_CHARS = 8_000_000

async function fetchJSON(url, maxChars = Infinity) {
  const response = await fetch(url)
  if (!response.ok) throw new Error('HTTP ' + response.status)
  const text = await response.text()
  if (text.length > maxChars) throw new Error('too large')
  return JSON.parse(text.replace(/^﻿/, ''))
}

// Many models list no expressions or motions in the model3.json and keep the files beside it. When the folder scan
// (`extras`, from the main process) found some, the model file is read here, the lists are added to a copy of it,
// and the library is handed that copy instead of the address. Anything that goes wrong falls back to the plain
// address, so a model without the extras loads exactly as it did before.
async function readSettings(url, extras) {
  const plain = { source: url, labels: {} }
  if (!extras || !(extras.expressions?.length || extras.motions?.length)) return plain
  try {
    const json = await fetchJSON(url)
    let vtube = null
    if (extras.vtube) vtube = await fetchJSON(url.slice(0, url.lastIndexOf('/') + 1) + encodePath(extras.vtube), MAX_VTUBE_CHARS).catch(() => null)
    const merged = addLooseFiles(json, extras, vtube)
    if (!merged.added.expressions && !merged.added.motions) return plain
    merged.settings.url = url
    return { source: merged.settings, labels: merged.labels }
  } catch (error) {
    console.error('Live2D extra files were skipped: ' + (error?.message ?? error))
    return plain
  }
}

async function firstMissing(url) {
  const settings = await fetchJSON(url).catch(() => null)
  const folder = url.slice(0, url.lastIndexOf('/') + 1)
  for (const file of requiredFiles(settings)) {
    const response = await fetch(folder + encodePath(file)).catch(() => null)
    if (!response?.ok) return file
    await response.body?.cancel()
  }
  return null
}

export async function loadLive2D(url, { textureCap = 1024, antialias = false, onProgress, extras } = {}) {
  window.PIXI = PIXI
  const { Live2DModel, MotionPriority, config } = await import('pixi-live2d-display/cubism4')
  config.sound = false
  onProgress?.({ stage: 'reading' })
  const { source, labels } = await readSettings(url, extras)
  let model
  try {
    model = await Live2DModel.from(source, { autoUpdate: false, autoInteract: false })
  } catch (error) {
    // The library only says "Network error." when a file the model names is not there: say which one.
    const file = await firstMissing(url)
    throw file ? new Error(t('This model is incomplete: "{file}" is missing from its folder. Download or unzip it again.', { file })) : error
  }
  let limited
  try {
    limited = await limitTextures(model.textures ?? [], textureCap, onProgress)
  } catch (error) {
    model.destroy({ children: true, texture: true, baseTexture: true })
    throw error
  }
  let renderer
  try {
    renderer = new PIXI.Renderer({
      backgroundAlpha: 0, antialias, resolution: 1, powerPreference: 'low-power',
    })
    renderer.plugins.interaction.useSystemTicker = false
  } catch (error) {
    model.destroy({ children: true, texture: true, baseTexture: true })
    limited.bitmaps.forEach(bitmap => bitmap.close())
    renderer?.destroy(true)
    throw error
  }
  widenMaskLayout(model.internalModel.renderer?._clippingManager)
  model.anchor.set(0.5)
  const modelWidth = model.width
  const modelHeight = model.height
  const manager = model.internalModel.motionManager
  const motions = Object.entries(manager.definitions).flatMap(([group, entries]) => (
    entries.map((_entry, index) => ({ group, index, name: labels[group] ?? (entries.length === 1 ? group : t('{group} {n}', { group, n: index + 1 })) }))
  ))
  // The model's own resting loop: the manager starts it by itself, so a random move should not pick it.
  const resting = motions.flatMap((motion, index) => motion.group === manager.groups.idle ? [index + 1] : [])
  const expressionManager = manager.expressionManager
  const expressions = [...new Set((expressionManager?.definitions ?? []).map(entry => entry?.Name).filter(name => typeof name === 'string' && name))]
  // The model blinks by itself if it defines an eye blink; only the gaze is added here.
  const life = createLife()
  const focus = model.internalModel.focusController
  let lifelike = true, gazeShown = false
  let width, height, framing = 'full'
  const layout = () => {
    const frame = live2dFrame(framing, width, height, modelWidth, modelHeight)
    model.scale.set(frame.scale)
    model.position.set(frame.x, frame.y)
  }
  return {
    view: renderer.view,
    animated: true,
    animations: [T('Automatic'), ...motions.map(motion => motion.name)],
    defaultAnimation: 0,
    restingAnimations: resting,
    expressions,
    // What the texture limit did: how many sheets there were, how many shrank, and the memory they take.
    textureStats: { ...limited, bitmaps: undefined },
    supportsLife: !!focus,
    setLifelike(on) { lifelike = !!on },
    // Where the pointer is over the window, from -1 to 1 across and up (null when it is elsewhere).
    look(x, y) { life.look(x, y) },
    // '' goes back to the neutral face. A file that will not load is logged and the face stays as it was.
    setExpression(name) {
      if (!expressionManager) return
      if (!name) expressionManager.resetExpression()
      else Promise.resolve(model.expression(name)).catch(error => console.error('Live2D expression "' + name + '" failed: ' + (error?.message ?? error)))
    },
    async playAnimation(index) {
      const motion = motions[index - 1]
      if (!motion) {
        manager.stopAllMotions()
      } else if (!await model.motion(motion.group, motion.index, MotionPriority.FORCE)) {
        throw new Error(t('Could not play this Live2D motion.'))
      }
    },
    // Which part of the picture a point is on: 'head' or 'body' from the model's own hit areas, or null when the model names
    // none (or has not been drawn yet), so the page falls back to its rough box. u and v are fractions across and down.
    hitRegion(u, v) {
      if (!width || !height) return null
      return regionFromAreas(Object.keys(model.internalModel.hitAreas ?? {}), model.hitTest(u * width, v * height))
    },
    // 'full' or 'bust' (see live2dFrame). Anything else is refused and the view stays as it was.
    get framing() { return framing },
    setFraming(name) {
      const next = normalizeFraming(name)
      if (!next) return false
      framing = next
      if (width) layout()
      return true
    },
    draw(seconds, nextWidth, nextHeight) {
      if (width !== nextWidth || height !== nextHeight) {
        width = nextWidth
        height = nextHeight
        renderer.resize(width, height)
        layout()
      }
      if (seconds > 0 && focus) {
        if (lifelike) {
          const { x, y } = life.gaze(seconds)
          focus.focus(x, y)
          gazeShown = true
        } else if (gazeShown) {
          focus.focus(0, 0)
          gazeShown = false
        }
      }
      model.update(seconds * 1000)
      renderer.render(model)
    },
    dispose() {
      model.destroy({ children: true, texture: true, baseTexture: true })
      limited.bitmaps.forEach(bitmap => bitmap.close())
      renderer.destroy(true)
    },
  }
}
