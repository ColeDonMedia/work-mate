import { createShaper } from './shaper.js'
import { moveDelay, moveHold, pickMove } from './idle-life.mjs'
import { bufferSize } from './buffer-size.mjs'
import { createPlaylist, inPool, poolChoices } from './playlist.mjs'
import { createDanceAudio } from './dance-audio.mjs'
import { portraitOf } from './portrait-canvas.mjs'
import { TURN_PER_PIXEL, TURN_STEP, normalizeFraming, stepFraming } from './framing.mjs'
import { LOOK_PRESETS, NEUTRAL_LOOK, lookFilter, normalizeLook, presetLook, presetNameOf, warmthSlopes } from './look.mjs'
import { t, tp, T, setLanguage, applyDocument } from './i18n.cjs'
import { LIGHT_STYLES, normalizeLighting } from './lighting.cjs'
import { EFFECTS, normalizeEffect } from './effects.cjs'
import { effectsLayer } from './effects-layer.js'
import { pickExpression } from './expression-match.mjs'

// The language is set before anything else runs; the module script is deferred, so the page's own text exists already.
setLanguage(window.mate.lang)
applyDocument(document)

const element = id => document.getElementById(id)
const shell = element('shell')
const stage = element('stage')
const fps = element('fps')
const motion = element('motion')
const animation = element('animation')
const expression = element('expression')
const zoom = element('zoom')
const libraryPanel = element('library')
const libraryList = element('library-list')
const libraryToggle = element('library-toggle')
const missingCard = element('missing')
const libraryRemove = element('library-remove')
const remindersPanel = element('reminders')
const remindersToggle = element('reminders-toggle')
const lookPanel = element('look')
const lookToggle = element('look-toggle')
const bubble = element('bubble')
const bubbleText = element('bubble-text')
const bubbleAction = element('bubble-action')
const bubbleBadge = element('bubble-badge')
const status = element('status')
const install = element('install-core')
const getCore = element('get-core')
const openButtons = [element('open'), element('welcome-open')]
let avatar, asset, pendingLive2D, coreLoaded = false, busy = false, builtInCount = 0
let timer, frame, previousTime
let needsFrame = false
let contextLost = false
let selectedAnimation = 0
let vroidMotions = []
let shapeweldMotions = []
let library = { configured: false, motions: [], imported: [] }
// Clips of the user's own can play one after another (the Dance menu: speed, playlist, loops, music).
let dance = { speed: 1, mode: 'single', loops: 1, music: true }
const playlist = createPlaylist()
const danceAudio = createDanceAudio()
// While the screen is locked or the computer sleeps nothing is drawn, so the character costs no power. Hidden windows are the same.
let systemPaused = false
const asleep = () => document.hidden || systemPaused

// True once the user has picked one of their own clips this session; the playlist never starts from a restore.
let playlistActive = false
let loopsPlayed = 0
let musicClip = null // the clip whose song is playing, if any
// Which part of the window catches the mouse (the "Click area" setting); see shaper.js.
const shaper = createShaper({ shell, getAvatar: () => avatar, panels: () => [libraryPanel, remindersPanel, lookPanel], isBusy: () => busy })

// Frame rate, motion, animation and expression belong to each character. The main process keeps them
// with the character's window, so two windows never overwrite each other. A value that an earlier
// version kept in browser storage only fills in for a character with nothing saved yet.
function rememberPrefs(patch) {
  window.mate.rememberPrefs(patch).catch(() => {})
}

function olderPreferences() {
  try {
    return JSON.parse(localStorage.getItem('render-options') || '{}')
  } catch {
    return {} // Defaults also work when storage is unavailable.
  }
}

// The saved animation and expression need the model, so they are applied when the first avatar loads.
let savedChoices = { animation: null, expression: null }
const prefsReady = window.mate.getPrefs().catch(() => ({})).then(saved => {
  const older = olderPreferences()
  const rate = saved.fps ?? (['15', '24', '30'].includes(older.fps) ? Number(older.fps) : null)
  if (rate) fps.value = String(rate)
  if ((saved.motion ?? (typeof older.motion === 'boolean' ? older.motion : null)) === false) {
    motion.setAttribute('aria-pressed', 'false')
  }
  savedChoices = { animation: saved.animation ?? null, expression: saved.expression ?? null }
  if (typeof saved.opacity === 'number') setOpacity(saved.opacity, false)
  if (typeof saved.brightness === 'number' || saved.look) {
    setLook({ ...(saved.look ? normalizeLook(saved.look) : {}), ...(typeof saved.brightness === 'number' ? { brightness: saved.brightness } : {}) }, false)
  }
  if (saved.backdrop) setBackdrop(saved.backdrop, false)
  if (typeof saved.shadow === 'boolean') setShadow(saved.shadow, false)
  if (saved.effect) setEffect(saved.effect, false)
  if (normalizeFraming(saved.camera)) setCameraView(saved.camera, false)
})

// The rendering limits of the chosen quality level (see quality.cjs): read again each time a model loads and when the
// level changes. This is what the app did before the setting existed, and is used only if the main process cannot answer.
const PLAIN_QUALITY = { level: 'normal', textureCap: 1024, antialias: false, minScale: 1, displayScale: false, maxSide: 768, maxPixels: 262144 }
let render = PLAIN_QUALITY

// How many pixels to draw for the window's picture box (see buffer-size.mjs).
function fitBuffer(width, height) {
  return bufferSize(width, height, render, window.devicePixelRatio)
}

// A still image is only ever shrunk to the level's limits, never enlarged, whatever the screen's scale.
const fitImage = (width, height) => bufferSize(width, height, { ...render, minScale: 1, displayScale: false })

function drawAvatar(candidate, elapsed) {
  candidate.draw(elapsed, ...fitBuffer(stage.clientWidth, stage.clientHeight))
  if (candidate === avatar) shaper.sample()
}

// An animated GIF, APNG or WebP plays frame by frame through the browser's ImageDecoder. Returns null for a
// single-frame picture (or when ImageDecoder is missing), so the still-image path handles it as before.
const ANIMATED_TYPES = { gif: 'image/gif', png: 'image/png', apng: 'image/png', webp: 'image/webp' }
async function loadAnimatedImage(url, name) {
  const type = ANIMATED_TYPES[/\.([a-z]+)$/.exec(name)?.[1]]
  if (!type || typeof ImageDecoder === 'undefined') return null
  const response = await fetch(url)
  if (!response.ok) return null
  let decoder
  try {
    decoder = new ImageDecoder({ data: await response.arrayBuffer(), type })
    await decoder.tracks.ready
    await decoder.completed
    const frames = decoder.tracks.selectedTrack.frameCount
    if (!(frames > 1)) { decoder.close(); return null }
    const first = await decoder.decode({ frameIndex: 0 })
    const [width, height] = fitImage(first.image.displayWidth, first.image.displayHeight)
    const view = document.createElement('canvas')
    view.width = width
    view.height = height
    const context = view.getContext('2d')
    context.drawImage(first.image, 0, 0, width, height)
    first.image.close()
    let index = 0, timer, closed = false, playing = false
    const step = async () => {
      timer = undefined
      if (closed || !playing) return
      index = (index + 1) % frames
      try {
        const { image } = await decoder.decode({ frameIndex: index })
        if (closed) { image.close(); return }
        context.clearRect(0, 0, width, height)
        context.drawImage(image, 0, 0, width, height)
        const wait = Math.max(20, (image.duration || 100000) / 1000)
        image.close()
        if (playing && !closed) timer = setTimeout(step, wait)
      } catch { /* a frame that will not decode ends the animation on the last good frame */ }
    }
    return {
      view, animated: true,
      dispose() { closed = true; playing = false; clearTimeout(timer); decoder.close(); view.width = view.height = 1 },
      setPlaying(on) {
        playing = on
        if (!on) { clearTimeout(timer); timer = undefined } else if (timer === undefined) timer = setTimeout(step, 20)
      },
    }
  } catch {
    try { decoder?.close() } catch { /* already closed */ }
    return null
  }
}

async function loadImage(url, name = '') {
  const animated = await loadAnimatedImage(url, name)
  if (animated) return animated
  const image = new Image()
  image.src = url
  let bitmap
  try {
    await image.decode()
    const [width, height] = fitImage(image.naturalWidth, image.naturalHeight)
    bitmap = await createImageBitmap(image, { resizeWidth: width, resizeHeight: height })
    const view = document.createElement('canvas')
    view.width = width
    view.height = height
    view.getContext('2d').drawImage(bitmap, 0, 0)
    return { view, dispose() { view.width = view.height = 1 } }
  } catch {
    throw new Error(t('Could not load this image.'))
  } finally {
    bitmap?.close()
    image.removeAttribute('src')
  }
}

async function loadVideo(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(t('Could not open this WebM/MP4 animation.'))
  const source = URL.createObjectURL(await response.blob())
  const view = document.createElement('video')
  view.loop = true
  view.muted = true
  view.playsInline = true
  view.preload = 'auto'
  const dispose = () => {
    view.pause()
    view.removeAttribute('src')
    view.load()
    URL.revokeObjectURL(source)
  }
  try {
    await new Promise((resolve, reject) => {
      view.addEventListener('loadeddata', resolve, { once: true })
      view.addEventListener('error', () => reject(new Error(t('Could not decode this WebM/MP4 animation.'))), { once: true })
      view.src = source
    })
  } catch (error) {
    dispose()
    throw error
  }
  return {
    view, animated: true, dispose,
    setPlaying(playing) {
      if (!playing) view.pause()
      else if (view.paused) view.play().catch(error => {
        if (error.name !== 'AbortError') message(t('Could not play this WebM/MP4 animation.'))
      })
    },
  }
}

// `busy` marks a line that changes many times a second (unpacking); a screen reader waits for the final one.
function message(text = '', busy = false) {
  status.setAttribute('aria-busy', busy ? 'true' : 'false')
  status.textContent = text
  status.hidden = !text
}

function setBusy(value) {
  busy = value
  for (const control of [...openButtons, install, animation, expression]) control.disabled = value
}

function motionGroup(label, prefix, motions) {
  const group = document.createElement('optgroup')
  group.label = label
  for (const { id, name, url, audio, missing } of motions) {
    const option = new Option(missing ? t('{name} (file missing)', { name }) : audio ? t('{name} (music)', { name }) : name, prefix + ':' + id)
    option.disabled = !url
    group.append(option)
  }
  return group
}

// The names the app gives its own animations; a clip's or a model's own name is shown as it is.
const BUILT_IN_NAMES = new Set([T('Automatic'), T('Rest pose'), T('Gentle idle'), T('Wave')])
const animationLabel = name => BUILT_IN_NAMES.has(name) ? t(name) : name

function updateAnimations() {
  const options = (avatar?.animations ?? []).map((name, index) => new Option(animationLabel(name), index))
  if (avatar?.playVRMA) {
    if (shapeweldMotions.length) options.push(motionGroup('Shapeweld', 'shapeweld', shapeweldMotions))
    options.push(motionGroup(t('VRoid motion pack'), 'vroid', vroidMotions))
    if (library.imported.length) options.push(motionGroup(t('Imported clips'), 'clip', library.imported))
    if (library.motions.length) {
      options.push(motionGroup(t('Animation folder'), 'library', library.motions))
    }
    options.push(new Option(library.configured ? t('Change animation folder…') : t('Add animation folder…'), 'folder'))
    if (library.configured) options.push(new Option(t('Refresh animation folder'), 'refresh-folder'))
    options.push(new Option(vroidMotions.some(motion => motion.url) ? t('Change VRoid pack…') : t('Add VRoid pack…'), 'pack'))
    options.push(new Option(t('Import .vrma or .vmd…'), 'import'))
    if (library.imported.length) options.push(new Option(t('Forget imported clips'), 'forget-clips'))
  }
  animation.replaceChildren(...options)
  animation.parentElement.hidden = options.length < 2
  animation.value = String(selectedAnimation)
  if (!animation.value && avatar?.animated) {
    animation.append(new Option(t('Current animation'), selectedAnimation))
    animation.value = String(selectedAnimation)
  }
}

function updateExpressions() {
  const names = avatar?.expressions ?? []
  expression.replaceChildren(new Option(t('Neutral'), ''), ...names.map(name => new Option(name[0].toUpperCase() + name.slice(1), name)))
  expression.value = ''
  expression.parentElement.hidden = !names.length
}

// How solid the picture is (0.25 to 1). Only the picture fades (CSS opacity on the stage), never the header, panels or
// speech bubbles, so the setting can always be changed back. A saved screenshot carries it too (see tonedPng).
let opacityLevel = 1
function setOpacity(value, save = true) {
  opacityLevel = Math.min(1, Math.max(0.25, Math.round(value * 100) / 100))
  stage.style.setProperty('--opacity', opacityLevel)
  if (save) rememberPrefs({ opacity: opacityLevel })
}

// A flat colour behind the character ('green' or 'blue') for chroma keying; 'none' is the see-through window.
let backdropChoice = 'none'
function setBackdrop(value, save = true) {
  backdropChoice = value === 'green' || value === 'blue' ? value : 'none'
  document.documentElement.dataset.backdrop = backdropChoice
  if (save) rememberPrefs({ backdrop: backdropChoice })
}

// A soft oval under the character, so it seems to stand on the desktop. Drawn by the page, not by the model, so it
// works for every kind of avatar and is not part of a saved screenshot.
let shadowOn = false
function setShadow(on, save = true) {
  shadowOn = on === true
  stage.classList.toggle('grounded', shadowOn)
  if (save) rememberPrefs({ shadow: shadowOn })
}

// The photo-style look of the picture: brightness, contrast, vibrance and warmth (see look.mjs), applied as ONE CSS filter on
// the stage, so it fits VRM, Live2D and image avatars alike and leaves the see-through parts see-through. A neutral look
// leaves the filter off, so the default costs nothing. A saved screenshot carries it too (see tonedPng).
let lookState = { ...NEUTRAL_LOOK }
const lookInputs = Object.fromEntries(Object.keys(NEUTRAL_LOOK).map(key => [key, element('look-' + key)]))
const lookOutputs = { brightness: v => Math.round(v * 100) + '%', contrast: v => Math.round(v * 100) + '%', vibrance: v => Math.round(v * 100) + '%', warmth: v => (v > 0 ? '+' : '') + Math.round(v * 100) }
function setLook(next, save = true) {
  lookState = normalizeLook({ ...lookState, ...next })
  const filter = lookFilter(lookState)
  stage.style.setProperty('--look-filter', filter || 'none')
  stage.classList.toggle('toned', filter !== '')
  const slopes = warmthSlopes(lookState.warmth)
  element('warm-red').setAttribute('slope', slopes.red)
  element('warm-blue').setAttribute('slope', slopes.blue)
  const preset = presetNameOf(lookState)
  for (const key of Object.keys(lookInputs)) {
    lookInputs[key].value = String(lookState[key])
    element('look-' + key + '-out').textContent = lookOutputs[key](lookState[key])
    lookInputs[key].setAttribute('aria-valuetext', lookOutputs[key](lookState[key])) // read as 104%, not 1.04
  }
  for (const button of element('look-presets').children) button.setAttribute('aria-pressed', String(button.dataset.preset === preset))
  if (save) rememberPrefs({ brightness: lookState.brightness, look: { preset, contrast: lookState.contrast, vibrance: lookState.vibrance, warmth: lookState.warmth } })
}
const PRESET_LABELS = { natural: T('Natural'), warm: T('Warm'), cool: T('Cool'), vivid: T('Vivid'), soft: T('Soft'), dramatic: T('Dramatic'), vintage: T('Vintage'), night: T('Night'), mono: T('Black & white') }
for (const value of Object.keys(LOOK_PRESETS)) {
  const button = document.createElement('button')
  button.type = 'button'
  button.dataset.preset = value
  button.setAttribute('aria-pressed', 'false')
  button.textContent = t(PRESET_LABELS[value])
  button.onclick = () => setLook(presetLook(value))
  element('look-presets').append(button)
}
for (const key of Object.keys(lookInputs)) lookInputs[key].oninput = () => setLook({ [key]: Number(lookInputs[key].value) })
setLook({}, false) // the numbers beside the sliders show from the start
element('look-reset').onclick = () => {
  setLook(NEUTRAL_LOOK)
  if (avatar?.setLighting) setLighting(normalizeLighting())
  setEffect('none')
}

// An effect drifts over the character (see effects.cjs). It belongs to the window, like the look above.
let effectChoice = 'none'
const effectSelect = element('effect')
const effects = effectsLayer(element('effects'), () => Number(fps.value))
const stillness = matchMedia('(prefers-reduced-motion: reduce)')
const EFFECT_LABELS = { none: T('None'), sparkles: T('Sparkles'), hearts: T('Hearts'), snow: T('Snow'), petals: T('Petals'), fireflies: T('Fireflies') }
for (const value of EFFECTS) effectSelect.append(new Option(t(EFFECT_LABELS[value]), value))
// Still while Motion is off, the window is not being looked at, or the computer asks for less movement.
function showEffect() {
  const moving = avatar && motion.getAttribute('aria-pressed') === 'true' && !asleep() && !stillness.matches
  // Quiet time (focus, Do not disturb) hides the layer in CSS; this stops the drawing too.
  effects.show(moving && !stage.classList.contains('quiet') ? effectChoice : 'none')
  element('effect-note').hidden = !avatar || moving || effectChoice === 'none'
}
function setEffect(value, save = true) {
  effectChoice = normalizeEffect(value) ?? 'none'
  effectSelect.value = effectChoice
  showEffect()
  if (save) rememberPrefs({ effect: effectChoice })
}
effectSelect.onchange = () => setEffect(effectSelect.value)
stillness.addEventListener('change', showEffect)

// How a 3D avatar is lit (see lighting.cjs). Unlike the look above, which tints the finished picture, this moves and
// colours the lights themselves, and it is kept with the model file rather than with the window.
let lighting = normalizeLighting()
const lightStyle = element('light-style'), lightStrength = element('light-strength'), lightRim = element('light-rim')
const lightColors = { main: element('light-main'), fill: element('light-fill'), rim: element('light-rim-colour') }
const STYLE_LABELS = { standard: T('Standard'), butterfly: T('Butterfly'), loop: T('Loop'), rembrandt: T('Rembrandt'), split: T('Split'), rim: T('Rim'), under: T('From below') }
for (const value of Object.keys(LIGHT_STYLES)) lightStyle.append(new Option(t(STYLE_LABELS[value]), value))
function showLighting() {
  element('lighting').hidden = !avatar?.setLighting
  lightStyle.value = lighting.style
  for (const [input, value] of [[lightStrength, lighting.strength], [lightRim, lighting.rim]]) {
    input.value = String(value)
    const text = Math.round(value * 100) + '%'
    element(input.id + '-out').textContent = text
    input.setAttribute('aria-valuetext', text)
  }
  for (const [name, input] of Object.entries(lightColors)) input.value = lighting.colors[name]
}
function setLighting(next, save = true) {
  lighting = normalizeLighting(next)
  avatar.setLighting(lighting)
  showLighting()
  refresh()
  if (save) window.mate.rememberLighting(asset.id, lighting).catch(() => {})
}
// A new style brings its own rim light; strength and colours stay as chosen.
lightStyle.onchange = () => setLighting({ ...lighting, style: lightStyle.value, rim: undefined })
// Dragging shows each step; only the value let go of is saved.
lightStrength.oninput = lightStrength.onchange = event => setLighting({ ...lighting, strength: Number(lightStrength.value) }, event.type === 'change')
lightRim.oninput = lightRim.onchange = event => setLighting({ ...lighting, rim: Number(lightRim.value) }, event.type === 'change')
for (const [name, input] of Object.entries(lightColors)) {
  input.oninput = input.onchange = event => setLighting({ ...lighting, colors: { ...lighting.colors, [name]: input.value } }, event.type === 'change')
}
function toggleLook(show = lookPanel.hidden) {
  if (show) { toggleLibrary(false); toggleReminders(false) }
  lookPanel.hidden = !show
  lookToggle.setAttribute('aria-expanded', String(show))
  if (show) { lookToggle.blur(); element('look-brightness').focus() }
}
lookToggle.onclick = () => toggleLook()
element('look-close').onclick = () => { toggleLook(false); lookToggle.focus() }

// How much of a 3D avatar the picture shows: 'full' (the whole model), 'waist' (waist up) or 'bust' (head and shoulders). It is kept for the
// window and given to each 3D and Live2D avatar it loads; image avatars have nothing to frame and ignore it. How far a
// model is turned is not kept: it lasts until the model is closed or "Face front" is picked.
let cameraView = 'full'
function setCameraView(view, save = true) {
  const next = normalizeFraming(view)
  if (!next) return
  cameraView = next
  if (avatar?.setFraming?.(next)) refresh()
  if (save) rememberPrefs({ camera: next })
}

// One view closer (direction 1) or further away (-1), for Shift + wheel and the + and - keys. A rest between steps keeps one
// wheel notch, or a trackpad's burst of them, to a single step.
let cameraStepAt = 0
function stepCamera(direction, now = performance.now()) {
  if (!avatar?.setFraming || now - cameraStepAt < 250) return
  cameraStepAt = now
  setCameraView(stepFraming(cameraView, direction))
}

// Show or hide one piece of a 3D model (null shows everything) and remember it for this model file.
function changePart(id) {
  // false: the maker's own outfit again, which also forgets the saved choice.
  if (id === false && !avatar?.originalParts) return
  const hidden = id === false ? (avatar.originalParts(), null) : id === null ? avatar?.showAllParts?.() : avatar?.togglePart?.(id)
  if (hidden === undefined || (hidden === null && id !== false)) return
  window.mate.rememberParts(asset.id, hidden).catch(() => {})
  shaper.reset() // the outline that catches the mouse is read again
  needsFrame = true
  refresh()
}

// Turn a 3D avatar about its upright axis (radians; 0 faces the front). Anything but a finite number is ignored.
function turnAvatar(angle) {
  if (!avatar?.setTurn || !Number.isFinite(angle)) return
  avatar.setTurn(angle)
  refresh()
}

let zoomLevel = 1, zoomTimer, sizeBeforeMini = 1
function setZoom(value, save = true) {
  zoomLevel = Math.min(2.5, Math.max(0.4, Math.round(value * 100) / 100))
  stage.style.setProperty('--zoom', zoomLevel)
  zoom.value = zoomLevel
  shaper.update() // the picture grows or shrinks without being redrawn
  if (!save) return
  clearTimeout(zoomTimer)
  zoomTimer = setTimeout(() => window.mate.rememberZoom(zoomLevel).catch(() => {}), 300)
}

function stop() {
  clearTimeout(timer)
  cancelAnimationFrame(frame)
  timer = frame = undefined
  previousTime = undefined
}

function schedule() {
  const animate = avatar?.animated && motion.getAttribute('aria-pressed') === 'true'
  danceAudio.hold(!animate || asleep()) // the song waits while the dance does
  if (avatar?.setPlaying) {
    avatar.setPlaying(animate && !asleep())
    return
  }
  if (!avatar?.draw || contextLost || asleep() || (!animate && !needsFrame)) return
  const draw = time => {
    frame = undefined
    const elapsed = previousTime === undefined ? 0 : (time - previousTime) / 1000
    previousTime = time
    needsFrame = false
    try {
      drawAvatar(avatar, animate ? Math.min(elapsed, 0.1) : 0)
      schedule()
    } catch (error) {
      stop()
      message(error.message)
    }
  }
  if (!animate || previousTime === undefined) {
    frame = requestAnimationFrame(draw)
  } else {
    timer = setTimeout(() => {
      timer = undefined
      draw(performance.now())
    }, Math.max(1, Math.ceil(1000 / Number(fps.value) - (performance.now() - previousTime))))
  }
}

function refresh() {
  stop()
  showEffect()
  needsFrame = true
  schedule()
}

function watchContext(candidate) {
  candidate.view.addEventListener('webglcontextlost', event => {
    if (candidate !== avatar) return
    event.preventDefault()
    contextLost = true
    stop()
    message(t('The graphics context was lost. Waiting for it to recover.'))
  })
  candidate.view.addEventListener('webglcontextrestored', () => {
    if (candidate !== avatar) return
    contextLost = false
    message()
    refresh()
  })
}

// The two buttons that appear when a Live2D model is waiting for the Cubism Core. The model is already chosen, so the
// "Choose an avatar" card steps aside; kept, it pushes the buttons below the bottom edge of a small window.
function showCorePrompt(visible) {
  install.hidden = getCore.hidden = !visible
  element('welcome').hidden = visible || shell.classList.contains('has-avatar')
}

async function retirePending() {
  if (pendingLive2D) await window.mate.releaseModel(pendingLive2D.id)
  pendingLive2D = undefined
  showCorePrompt(false)
}

async function loadCore() {
  await new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = './core/cubism.js'
    script.onload = () => { script.remove(); resolve() }
    script.onerror = () => { script.remove(); reject(new Error(t('Could not load Cubism Core.'))) }
    document.head.append(script)
  })
  if (!window.Live2DCubismCore) throw new Error(t('This script did not initialize Cubism Core.'))
  coreLoaded = true
}

// Shows how far a model has got. Large models take seconds, and without this the screen looks stuck.
function showProgress(name, progress) {
  if (progress.stage !== 'textures') return message(t('Loading {name}…', { name }))
  // The status line is a live region, so a screen reader would read every count. Every fourth is enough.
  if (progress.done === 1 || progress.done === progress.total || progress.done % 4 === 0) {
    message(t('Preparing textures for {name}… {done} of {total}', { name, done: progress.done, total: progress.total }))
  }
}

async function useAvatar(next) {
  const name = next.name.toLowerCase()
  if (name.endsWith('.model3.json') && !coreLoaded && await window.mate.hasCore().catch(() => false)) {
    await loadCore().catch(() => {}) // The remembered Core could not be used; the prompt below asks for it again.
  }
  if (name.endsWith('.model3.json') && !coreLoaded) {
    pendingLive2D = next
    showCorePrompt(true)
    const label = next.name.replace(/.model3.json$/i, '')
    const shown = label.length > 40 ? label.slice(0, 39) + '…' : label
    message(t(`"{label}" is a Live2D model, and Live2D needs its Cubism Core file. Get the Cubism SDK for Web from live2d.com, then choose its live2dcubismcore.min.js here.`, { label: shown }))
    return
  }
  let candidate
  // Quality picks how large a texture may be (the loaders shrink anything bigger before it reaches the GPU), whether
  // edges are smoothed, and how many pixels the picture gets.
  render = await window.mate.getQuality().catch(() => PLAIN_QUALITY)
  const options = { textureCap: render.textureCap, antialias: render.antialias, triangleRatio: render.triangleRatio ?? 1, onProgress: progress => showProgress(next.name, progress) }
  if (name.endsWith('.model3.json')) {
    const { loadLive2D } = await import('./live2d.js')
    // Expressions and motions kept as loose files beside the model (see live2d-extras.mjs).
    const extras = await window.mate.getModelExtras(next.id).catch(() => null)
    candidate = await loadLive2D(next.url, { ...options, extras })
  } else if (/\.(vrm|glb|gltf|fbx|obj|dae|pmx)$/.test(name)) {
    const { load3D } = await import('./models.js')
    candidate = await load3D(next.url, name.endsWith('.vrm'), { ...options, format: /\.(fbx|obj|dae|pmx)$/.exec(name)?.[1] ?? null })
  } else if (/\.(png|apng|gif|jpe?g|webp|avif)$/.test(name)) {
    candidate = await loadImage(next.url, name)
  } else if (/\.(webm|mp4)$/.test(name)) {
    candidate = await loadVideo(next.url)
  } else {
    throw new Error(t('Choose a VRM, glTF, GLB, WebM/MP4, image, or Live2D .model3.json file.'))
  }

  let thumbnail = null
  if (!candidate.draw) thumbnail = portraitOf(candidate.view)
  // Applied before the first picture, so the gallery portrait and the click outline match what is shown.
  candidate.applyParts?.(await window.mate.getParts(next.id).catch(() => null))
  const nextLighting = normalizeLighting(await window.mate.getLighting(next.id).catch(() => null))
  candidate.setLighting?.(nextLighting)
  // Only for a character never drawn before. With its shaders already cached, preparing them made a large model about
  // half a second slower.
  if (!next.seen) await candidate.prepare?.().catch(() => {}) // The first draw compiles whatever is left.
  if (candidate.draw) {
    try {
      drawAvatar(candidate, 0)
      thumbnail = portraitOf(candidate.view)
      watchContext(candidate)
    } catch (error) {
      candidate.dispose()
      throw error
    }
  }
  if (candidate.playVRMA) {
    try {
      const [pack, shapeweld, listing] = await Promise.all([
        window.mate.getVRoidPack(), window.mate.getShapeweldMotions(), window.mate.getAnimationLibrary(),
      ])
      vroidMotions = pack
      shapeweldMotions = shapeweld
      setLibrary(listing)
    } catch (error) {
      candidate.dispose()
      throw error
    }
  }
  if (candidate.textureStats) console.info('[mate] textures', JSON.stringify(candidate.textureStats))
  if (candidate.detailStats) console.info('[mate] detail', JSON.stringify(candidate.detailStats))
  stop()
  const previousAsset = asset
  const previousAvatar = avatar
  avatar = candidate
  asset = next
  lighting = nextLighting
  showLighting()
  cancelMoves()
  lastMove = null
  // A different character starts without a playlist or a song; both come back only from a pick.
  stopMusic()
  playlistActive = false
  loopsPlayed = 0
  playlist.reset()
  avatar.onClipLoop?.(onClipLoop)
  avatar.setLifelike?.(lifelike)
  avatar.setFraming?.(cameraView)
  fps.disabled = !!candidate.setPlaying
  builtInCount = candidate.animations?.length ?? 0
  selectedAnimation = candidate.defaultAnimation ?? 0
  updateAnimations()
  updateExpressions()
  contextLost = false
  stage.replaceChildren(avatar.view)
  element('welcome').hidden = true
  shell.classList.add('has-avatar')
  previousAvatar?.dispose()
  if (previousAsset) await window.mate.releaseModel(previousAsset.id)
  shaper.reset()
  if (next.restore) await restoreChoices(next.restore)
  message()
  needsFrame = shaper.area !== 'window' // the outline is read from a fresh frame
  schedule()
  armMoves()
  window.mate.rememberAvatar(next.id)
    .then(() => thumbnail && window.mate.saveThumbnail(next.id, thumbnail))
    .catch(() => {})
  // Each added character costs memory; warn while there is still room to act on it.
  window.mate.getMemoryNotice().then(notice => { if (notice) say(notice) }).catch(() => {})
}

// Bring back the animation and expression this character had last time. A choice that no longer
// exists (a moved clip, a different model) is skipped and the model's default stays.
async function restoreChoices(saved) {
  if (saved.expression && (avatar.expressions ?? []).includes(saved.expression)) {
    expression.value = saved.expression
    avatar.setExpression(saved.expression)
  }
  if (!saved.animation) return
  try {
    await playChoice(saved.animation, { quiet: true })
  } catch {
    // The default animation stays.
  }
  updateAnimations()
}

// A folder, zip or rar is searched, not opened: the answer is a message, and the gallery opens when it found models.
function searched(result) {
  if (!result?.notice) return result
  message(result.gallery ? '' : result.notice)
  return null
}
const pickAvatar = async () => searched(await window.mate.pickModel())
window.mate.onUnpackProgress(text => message(text, true))

async function openAvatar(choose = pickAvatar) {
  if (busy) return
  setBusy(true)
  let next
  try {
    next = await choose()
    if (!next) return
    await retirePending()
    message(t('Loading {name}…', { name: next.name }))
    await useAvatar(next)
  } catch (error) {
    if (next && next !== asset && next !== pendingLive2D) await window.mate.releaseModel(next.id)
    message(error.message)
  } finally {
    setBusy(false)
    if (reloadWanted) reloadAvatar()
  }
}

// A change of quality arrives as an event. Sizes follow at once (the next frame uses them), but smoothing is chosen when
// a model loads, so the open character is loaded again from its file, with the animation and expression it had.
// A video has nothing to change. A change that arrives mid-load is applied when that load ends.
let reloadWanted = false
async function reloadAvatar() {
  if (!asset || avatar?.setPlaying) return
  const saved = await window.mate.getPrefs().catch(() => ({}))
  if (busy) {
    reloadWanted = true
    return
  }
  reloadWanted = false
  const current = asset
  await openAvatar(async () => {
    const again = await window.mate.reopenAvatar(current.id)
    if (again) again.restore = { animation: saved.animation ?? null, expression: saved.expression ?? null }
    return again
  })
}

for (const button of openButtons) button.onclick = () => openAvatar()

function setLibrary(listing) {
  library = { configured: !!listing?.configured, motions: listing?.motions ?? [], imported: listing?.imported ?? [] }
}

// The clip a "<source>:<id>" choice names, from whichever list it belongs to.
function findClip(choice) {
  const colon = choice.indexOf(':')
  const lists = { vroid: vroidMotions, shapeweld: shapeweldMotions, library: library.motions, clip: library.imported }
  const source = choice.slice(0, colon)
  return colon > 0 && Object.hasOwn(lists, source) ? lists[source].find(entry => entry.id === choice.slice(colon + 1)) ?? null : null
}

// Plays one animation: a menu index, a saved "name:<built-in name>", or "<source>:<id>" for a clip file.
// `remembered` is the text to save so the choice can come back next time; `seconds` is how long the clip runs at the
// chosen speed, when that is known, and `clip` is the clip file's entry (null for a built-in animation).
// `fade` blends from the clip that was playing. `transient` plays it without making it the character's chosen
// animation (a random move).
async function playChoice(choice, { quiet = false, fade = false, transient = false } = {}) {
  const names = avatar.animations ?? []
  if (choice.startsWith('name:') || /^\d+$/.test(choice)) {
    const index = choice.startsWith('name:') ? names.indexOf(choice.slice(5)) : Number(choice)
    if (!(index >= 0 && index < names.length)) throw new Error(t('This animation is unavailable.'))
    const seconds = await avatar.playAnimation(index, fade)
    if (!transient) selectedAnimation = index
    return { remembered: index < builtInCount ? 'name:' + names[index] : null, seconds, clip: null }
  }
  const clip = avatar.playVRMA ? findClip(choice) : null
  if (!clip?.url) throw new Error(t('This animation file is unavailable.'))
  if (!quiet) message(t('Loading {name}…', { name: clip.name }))
  const played = await avatar.playVRMA(clip.url, clip.format === 'vmd' ? 'vmd' : undefined, fade, dance.speed)
  if (!transient) selectedAnimation = choice
  return { remembered: choice, seconds: played?.duration / dance.speed, clip }
}

// A pick the user made on purpose (the menu, an import, a drop): it is remembered, turns motion on, and decides whether
// a playlist and a song follow. Random moves and restores never come through here.
async function playPicked(choice) {
  const { remembered, clip } = await playChoice(choice, { fade: true })
  cancelMoves()
  playlistActive = /^(clip|library):/.test(choice) && inPool(poolChoices(library), choice)
  loopsPlayed = 0
  playlist.reset()
  rememberPrefs({ animation: remembered })
  if (avatar.animated) {
    motion.setAttribute('aria-pressed', 'true')
    rememberPrefs({ motion: true })
  }
  startMusic(clip)
  message()
  refresh()
}

// The song of a dance: the same-name sound file beside the clip. It starts only from a pick, and stops when anything
// else is chosen, the character changes, or another window starts its own.
function stopMusic() {
  musicClip = null
  danceAudio.stop()
}

function startMusic(clip) {
  stopMusic()
  if (!dance.music || !clip?.audio || !avatar?.animated || motion.getAttribute('aria-pressed') !== 'true') return
  musicClip = clip
  window.mate.claimMusic()
  danceAudio.play(clip.audio, dance.speed).then(played => {
    if (played || musicClip !== clip) return
    musicClip = null
    message(t('Could not play the music for {name}. Check the sound file next to the clip.', { name: clip.name }))
  })
}

// Several of the user's clips play one after another when the Dance menu says so. The count follows the clip's own
// time, so it waits while motion is off or the window is hidden.
const sequencing = () => playlistActive && dance.mode !== 'single' && poolChoices(library).length > 1
function onClipLoop(count) {
  if (sequencing() && (loopsPlayed += count) >= dance.loops) {
    loopsPlayed = 0
    setTimeout(advancePlaylist, 0) // not inside the mixer's own update
  } else if (musicClip) {
    danceAudio.restart() // the song starts over with the clip
  }
}

async function advancePlaylist() {
  if (busy || !sequencing()) return
  const choice = playlist.next(poolChoices(library), String(selectedAnimation), dance.mode)
  if (!choice) return
  setBusy(true)
  try {
    const { remembered, clip } = await playChoice(choice, { quiet: true, fade: true })
    rememberPrefs({ animation: remembered })
    startMusic(clip)
    refresh()
  } catch (error) {
    playlistActive = false
    message(t('{message} The playlist stopped.', { message: error.message }))
  } finally {
    updateAnimations()
    setBusy(false)
    armMoves()
  }
}

// The Dance settings changed (from any window or the tray). Speed applies to the clip playing now and to its song.
function setDance(value) {
  const before = dance
  dance = value
  if (value.speed !== before.speed) {
    avatar?.setSpeed?.(value.speed)
    danceAudio.setRate(value.speed)
  }
  if (value.mode !== before.mode) {
    loopsPlayed = 0
    playlist.reset()
  }
  if (!value.music) stopMusic()
  else if (!before.music && playlistActive && avatar?.animated) startMusic(findClip(String(selectedAnimation)))
}

// Random moves: every few minutes an animation of the user's own plays for a while, then the chosen one comes back.
// Nothing here is saved, so a move never replaces what the character remembers.
let lifelike = true, idleMinutes = 0, moveTimer, returnTimer, lastMove = null
// While a random move plays the shell carries its name, as a hook for styling and for the end-to-end probe.
const cancelMoves = () => {
  clearTimeout(moveTimer)
  clearTimeout(returnTimer)
  moveTimer = returnTimer = undefined
  delete shell.dataset.move
}
// The next move is due unless the setting is off, the character is still, or a move is already playing.
function armMoves() {
  clearTimeout(moveTimer)
  moveTimer = undefined
  if (returnTimer || !idleMinutes || !avatar?.animated || !avatar.playAnimation) return
  moveTimer = setTimeout(playMove, moveDelay(idleMinutes))
}
async function playMove() {
  moveTimer = undefined
  // A dance with a song, or clips playing one after another, is not interrupted.
  if (busy || asleep() || motion.getAttribute('aria-pressed') !== 'true' || !avatar?.animated || musicClip || sequencing()) return armMoves()
  const base = String(selectedAnimation)
  // The first entry is the still pose (or "Automatic"), and "Gentle idle" is what a move returns to.
  const resting = avatar.restingAnimations ?? []
  const own = (avatar.animations ?? []).flatMap((name, index) => index === 0 || name === 'Gentle idle' || resting.includes(index) ? [] : [String(index)])
  const files = avatar.playVRMA ? poolChoices(library) : []
  const choice = pickMove([...own, ...files].filter(entry => entry !== base), lastMove)
  if (!choice) return armMoves()
  lastMove = choice
  setBusy(true)
  try {
    const { seconds } = await playChoice(choice, { quiet: true, fade: true, transient: true })
    refresh()
    // A move whose length is unknown (a Live2D motion) ends by itself, so there is nothing to return from.
    if (Number.isFinite(seconds)) {
      shell.dataset.move = choice
      returnTimer = setTimeout(returnFromMove, moveHold(seconds))
    }
  } catch {
    // This clip would not play, so the character keeps what it had.
  } finally {
    setBusy(false)
    armMoves()
  }
}
async function returnFromMove() {
  returnTimer = undefined
  if (busy) {
    returnTimer = setTimeout(returnFromMove, 2000)
    return
  }
  setBusy(true)
  try {
    await playChoice(String(selectedAnimation), { quiet: true, fade: true, transient: true })
    delete shell.dataset.move
    refresh()
  } catch {
    // The clip that was chosen can no longer be played; the move keeps playing until the next one.
  } finally {
    setBusy(false)
    armMoves()
  }
}

animation.onchange = async () => {
  if (busy) return
  const choice = animation.value
  setBusy(true)
  try {
    let target = choice
    if (choice === 'folder' || choice === 'refresh-folder') {
      const updated = await (choice === 'folder' ? window.mate.pickAnimationLibrary() : window.mate.getAnimationLibrary())
      if (updated) {
        setLibrary(updated)
        message(tp(library.motions.length, 'Animation folder: {n} clip found.', 'Animation folder: {n} clips found.'))
      }
      return
    } else if (choice === 'pack') {
      const installed = await window.mate.pickVRoidPack()
      if (installed) {
        vroidMotions = installed
        message(t('VRoid pack added. Choose a motion from the Animation menu.'))
      }
      return
    } else if (choice === 'forget-clips') {
      setLibrary(await window.mate.forgetClips())
      message(t('Imported clips forgotten. The files are still on your computer.'))
      return
    } else if (choice === 'import') {
      const updated = await window.mate.pickClips()
      if (!updated) return
      setLibrary(updated)
      // Several clips can be chosen at once; the first one plays, and "Play clips in order" carries on from there.
      if (!updated.added?.length) throw new Error(t('Choose a .vrma or .vmd animation file.'))
      target = 'clip:' + updated.added[0]
    }
    await playPicked(target)
  } catch (error) {
    message(error.message)
  } finally {
    updateAnimations()
    setBusy(false)
    armMoves()
  }
}

expression.onchange = () => {
  avatar?.setExpression?.(expression.value)
  rememberPrefs({ expression: expression.value || null })
  refresh()
}
zoom.oninput = () => setZoom(Number(zoom.value))
zoom.ondblclick = () => setZoom(1)
// Only the avatar area zooms, so scrolling a panel or a menu never resizes the character.
stage.addEventListener('wheel', event => {
  // Shift + wheel moves the camera in and out (Chromium may report a Shift + wheel turn sideways, hence deltaX).
  if (event.shiftKey) {
    const turn = event.deltaY || event.deltaX
    if (turn) stepCamera(turn < 0 ? 1 : -1)
    return
  }
  if (event.deltaY) setZoom(zoomLevel * (event.deltaY < 0 ? 1.08 : 1 / 1.08))
}, { passive: true })

// Drop a model or image onto a window to open it there; extra files open in new windows.
const hasFiles = event => [...(event.dataTransfer?.types ?? [])].includes('Files')
let dragDepth = 0
document.addEventListener('dragenter', event => {
  if (!hasFiles(event)) return
  event.preventDefault()
  dragDepth++
  shell.classList.add('drop-target')
})
document.addEventListener('dragover', event => {
  if (hasFiles(event)) event.preventDefault()
})
document.addEventListener('dragleave', () => {
  if (--dragDepth <= 0) {
    dragDepth = 0
    shell.classList.remove('drop-target')
  }
})
document.addEventListener('drop', event => {
  if (!hasFiles(event)) return
  event.preventDefault()
  dragDepth = 0
  shell.classList.remove('drop-target')
})
// Animation clips dropped on the window are kept (like Import) and the first one plays. A drop that also holds an
// avatar opens the avatar first, so the clip plays on it.
const CLIP_FILE = /\.(vrma|vmd)$/i
async function dropClips(paths) {
  if (!avatar?.playVRMA) return message(t('Open a VRM avatar first, then drop the animation on it.'))
  if (busy) return
  setBusy(true)
  try {
    const updated = await window.mate.addClips(paths)
    setLibrary(updated)
    if (!updated.added?.length) throw new Error(t('Could not read this animation file.'))
    await playPicked('clip:' + updated.added[0])
  } catch (error) {
    message(error.message)
  } finally {
    updateAnimations()
    setBusy(false)
    armMoves()
  }
}

window.mate.onFilesDropped(async paths => {
  const list = Array.isArray(paths) ? paths : []
  const clips = list.filter(path => typeof path === 'string' && CLIP_FILE.test(path))
  const rest = list.filter(path => !clips.includes(path))
  if (!clips.length || rest.length) {
    await openAvatar(async () => {
      const dropped = await window.mate.openDropped(rest.length ? rest : list)
      if (dropped?.notice) return searched(dropped)
      if (!dropped && !clips.length) throw new Error(t('Drop a VRM, glTF, GLB, WebM/MP4, image, Live2D .model3.json, .vrma or .vmd file.'))
      return dropped
    })
  }
  if (clips.length) await dropClips(clips)
})

// Library: remembered model files. Removing only forgets entries; files on disk are never touched.
function syncLibrarySelection() {
  const boxes = [...libraryList.querySelectorAll('input')]
  const chosen = boxes.filter(box => box.checked).length
  libraryRemove.disabled = !chosen
  libraryRemove.textContent = chosen ? t('Remove ({n})', { n: chosen }) : t('Remove')
  element('library-all').textContent = boxes.length && chosen === boxes.length ? t('Select none') : t('Select all')
  element('library-all').disabled = !boxes.length
}

// A long file name is clipped in the row, and a tooltip needs a mouse: on keyboard focus the note below the list
// carries the full name instead, then goes back to its usual text.
const libraryNote = document.querySelector('.library-note')
let libraryNoteDefault = ''
libraryList.addEventListener('focusin', event => {
  const full = event.target.dataset?.full
  if (!full) return
  libraryNoteDefault ||= libraryNote.textContent
  libraryNote.textContent = full
})
libraryList.addEventListener('focusout', () => { if (libraryNoteDefault) libraryNote.textContent = libraryNoteDefault })

async function showLibrary() {
  const items = await window.mate.getLibrary()
  libraryList.replaceChildren(...items.map(item => {
    const row = document.createElement('li')
    if (item.missing) row.className = 'missing'
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.value = item.path
    box.setAttribute('aria-label', t('Select {name}', { name: item.name }))
    box.onchange = syncLibrarySelection
    const open = document.createElement('button')
    open.className = 'open'
    open.textContent = item.name
    open.title = item.missing ? t('File not found: {path}', { path: item.path }) : item.path
    if (item.missing) open.setAttribute('aria-label', `${item.name}, ${t('Missing')}`)
    open.dataset.full = item.missing ? t('File not found: {path}', { path: item.path }) : item.name
    open.onclick = () => {
      toggleLibrary(false)
      if (item.missing) { showMissingCard(item.path, item.name); return }
      openAvatar(async () => {
        const next = await window.mate.openLibraryItem(item.path)
        if (!next) throw new Error(t('Could not open {name}. The file may have moved.', { name: item.name }))
        return next
      })
    }
    const picture = document.createElement('span')
    picture.className = 'thumb'
    if (item.thumb) {
      const image = new Image()
      image.alt = ''
      image.src = item.thumb
      picture.append(image)
    } else {
      picture.textContent = item.name[0].toUpperCase()
    }
    row.append(box, picture, open)
    return row
  }))
  element('library-count').textContent = tp(items.length, '{n} model', '{n} models')
  element('library-empty').hidden = items.length > 0
  syncLibrarySelection()
}

// ---- a model whose file moved ---------------------------------------------------------------------------------------

// Says the file is not where it was saved and offers the two ways out: look in a folder, or forget the entry.
function showMissingCard(path, name) {
  missingCard.dataset.path = path
  missingCard.dataset.name = name
  element('missing-title').textContent = t('Can’t find {name}', { name })
  element('missing-detail').textContent = t('It is not at the place it was saved. It may have been moved, renamed or deleted. Choose the folder it is in now, or remove it from the library.')
  element('missing-note').textContent = ''
  element('missing-find').disabled = false
  missingCard.hidden = false
  element('missing-find').focus()
}
function hideMissingCard() {
  missingCard.hidden = true
  delete missingCard.dataset.path
  delete missingCard.dataset.name
}
element('missing-find').onclick = async () => {
  const path = missingCard.dataset.path
  const note = element('missing-note')
  const find = element('missing-find')
  if (!path) return
  find.disabled = true
  note.textContent = ''
  try {
    const result = await window.mate.locateModel(path)
    if (result.status === 'found') {
      hideMissingCard()
      openAvatar(async () => searched(result.asset))
    } else if (result.status === 'none') {
      note.textContent = result.notice
    }
  } catch {
    note.textContent = t('That folder could not be searched. Try another one.')
  } finally {
    find.disabled = false
  }
}
element('missing-forget').onclick = async () => {
  const path = missingCard.dataset.path
  const name = missingCard.dataset.name
  if (!path) return
  try {
    await window.mate.forgetMissingAvatar(path)
    hideMissingCard()
    message(t('Removed {name} from the library. Your file was not touched.', { name }))
    if (!libraryPanel.hidden) await showLibrary()
  } catch {
    element('missing-note').textContent = t('It could not be removed. Try again.')
  }
}
element('missing-close').onclick = () => hideMissingCard()

async function toggleLibrary(show = libraryPanel.hidden) {
  if (show) { toggleReminders(false); toggleLook(false) }
  libraryPanel.hidden = !show
  libraryToggle.setAttribute('aria-expanded', String(show))
  if (show) {
    await showLibrary()
    libraryToggle.blur()
    element('library-close').focus()
  }
}
libraryToggle.onclick = () => toggleLibrary()
element('library-close').onclick = () => { toggleLibrary(false); libraryToggle.focus() }
element('library-gallery').onclick = () => { window.mate.openGallery().catch(() => message(t('The avatar gallery could not be opened.'))) }
element('library-all').onclick = () => {
  const boxes = [...libraryList.querySelectorAll('input')]
  const all = boxes.some(box => !box.checked)
  for (const box of boxes) box.checked = all
  syncLibrarySelection()
}
libraryRemove.onclick = async () => {
  const paths = [...libraryList.querySelectorAll('input:checked')].map(box => box.value)
  if (!paths.length) return
  await window.mate.removeLibraryItems(paths)
  await showLibrary()
}
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !missingCard.hidden) hideMissingCard()
  else if (event.key === 'Escape' && !libraryPanel.hidden) { toggleLibrary(false); libraryToggle.focus() }
  else if (event.key === 'Escape' && !lookPanel.hidden) { toggleLook(false); lookToggle.focus() }
  else if (event.key === 'Escape' && !remindersPanel.hidden) { toggleReminders(false); remindersToggle.focus() }
  else if (event.key === 'Escape' && !bubble.hidden) hideBubble()
  else if (event.key.toLowerCase() === 's' && (event.ctrlKey || event.metaKey) && !event.altKey) {
    event.preventDefault()
    takeScreenshot()
  }
})

// Speech bubble and quick reactions, used by reminders and headpats.
let bubbleTimer, reactToken = 0
// action: { label, run } adds one button after the words (the Snooze button on a reminder). Without one the bubble is words only.
// badge: shows the Work Mate logo before the words (used for Work Mate's own lines).
function say(text, duration = 12000, action = null, badge = false) {
  clearTimeout(bubbleTimer)
  bubbleBadge.hidden = !badge
  bubbleText.textContent = text
  bubble.title = text
  bubbleAction.hidden = !action
  bubbleAction.textContent = action ? action.label : ''
  bubbleAction.onclick = action ? async event => {
    event.stopPropagation() // the bubble itself closes on a click; the button decides for itself
    bubbleAction.disabled = true
    try {
      await action.run()
    } finally {
      bubbleAction.disabled = false
    }
  } : null
  bubble.hidden = false
  bubbleTimer = setTimeout(expireBubble, duration)
}
function hideBubble() {
  clearTimeout(bubbleTimer)
  bubble.hidden = true
  bubble.dataset.theme = ''
}
// The time limit waits while the pointer is over the bubble or focus is inside it, so the Snooze button
// cannot vanish under a hand that is on its way. Checked when the timer fires, so there is no state to go stale.
function expireBubble() {
  if (bubble.matches(':hover, :focus-within')) bubbleTimer = setTimeout(expireBubble, 3000)
  else hideBubble()
}
bubble.onclick = hideBubble

// Show a face for a moment (a happy one unless `faces` lists others, first match wins), then go back to whatever expression was chosen.
const HAPPY_FACES = ['happy', 'relaxed', 'joy', 'fun']
function react(duration = 2500, faces = HAPPY_FACES) {
  const names = avatar?.expressions ?? []
  const calm = faces === CALM_FACES, surprised = faces === SURPRISED_FACES
  // A model that has none of the standard names (most Live2D ones) is matched on the words in its own face names.
  const face = faces.find(name => names.includes(name)) ?? pickExpression(calm ? 'calm' : surprised ? 'surprised' : 'happy', names)
  if (!face) return
  const token = ++reactToken
  avatar.setExpression(face, calm ? 0.7 : 1) // calm moods show a gentler face
  refresh()
  setTimeout(() => {
    if (token !== reactToken || !avatar?.setExpression) return
    avatar.setExpression(expression.value)
    refresh()
  }, duration)
}

function sprinkleHearts(x, y) {
  const layer = element('hearts')
  for (let index = 0; index < 4; index++) {
    const heart = document.createElement('span')
    heart.className = 'heart'
    heart.textContent = '\u2665'
    heart.style.left = x + (Math.random() - 0.5) * 60 + 'px'
    heart.style.top = y - Math.random() * 14 + 'px'
    heart.style.setProperty('--drift', (Math.random() - 0.5) * 36 + 'px')
    heart.style.animationDelay = index * 90 + 'ms'
    layer.append(heart)
    setTimeout(() => heart.remove(), 1700)
  }
  shaper.notePat() // the hearts drift out of the character's outline, so keep the whole window drawn for them
}

// Headpats: stroke the pointer back and forth over the avatar's head, or tap it. This only reads the pointer while it is over this window.
let patX = null, patDirection = 0, patTurns = [], lastPat = 0
// The avatar says where its head is when it can (the head bone for a 3D model, the hit areas for a Live2D one); otherwise
// the top half of the picture, across the middle, counts.
const overHead = event => {
  const area = stage.getBoundingClientRect()
  const fromTop = (event.clientY - area.top) / area.height
  const across = (event.clientX - area.left) / area.width
  const region = avatar?.hitRegion?.(across, fromTop)
  if (region) return region === 'head'
  return fromTop >= 0 && fromTop <= 0.5 && across >= 0.2 && across <= 0.8
}
function pat(x, y) {
  lastPat = performance.now()
  patTurns = []
  const shellBox = shell.getBoundingClientRect()
  sprinkleHearts(x - shellBox.left, y - shellBox.top)
  react()
}
// The eyes follow the pointer only while it is over this window, from -1 to 1 across the avatar area (up is positive).
// Nothing outside the window is read: the page never hears about a pointer that is somewhere else.
shell.addEventListener('pointermove', event => {
  if (!avatar?.look) return
  const area = stage.getBoundingClientRect()
  if (!area.width || !area.height) return
  avatar.look((event.clientX - area.left - area.width / 2) / (area.width / 2), -(event.clientY - area.top - area.height / 2) / (area.height / 2))
})
document.documentElement.addEventListener('pointerleave', () => avatar?.look?.(null))
shell.addEventListener('pointermove', event => {
  if (!avatar || shell.classList.contains('click-through')) return
  // Dragging the character moves the window under the pointer; that is not a stroke.
  if ((event.buttons & 1) || !overHead(event)) {
    patX = null
    patDirection = 0
    return
  }
  if (patX === null) patX = event.clientX
  const moved = event.clientX - patX
  if (Math.abs(moved) < 8) return
  const direction = Math.sign(moved)
  patX = event.clientX
  const now = performance.now()
  if (patDirection && direction !== patDirection) patTurns.push(now)
  patDirection = direction
  patTurns = patTurns.filter(time => now - time < 1500)
  if (patTurns.length >= 4 && now - lastPat > 2500) pat(event.clientX, event.clientY)
})

// Drag the character by its body to move the window. A press that hardly moves is a tap, and a tap on the head is a headpat.
// Holding Shift when the press starts turns a 3D character instead (sideways, TURN_PER_PIXEL radians a pixel) and leaves
// the window where it is. Which of the two it is stays fixed until the press ends, so letting go of Shift mid-drag does not switch.
const DRAG_START = 4, TAP_MS = 350
let press = null
stage.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !avatar || press || shell.classList.contains('click-through')) return
  press = {
    id: event.pointerId, x: event.screenX, y: event.screenY, at: performance.now(), head: overHead(event), clientX: event.clientX, clientY: event.clientY, moved: false,
    turning: event.shiftKey && !!avatar.setTurn, turnFrom: avatar.turn ?? 0,
  }
  stage.setPointerCapture(event.pointerId)
})
stage.addEventListener('pointermove', event => {
  if (!press || event.pointerId !== press.id) return
  const dx = event.screenX - press.x, dy = event.screenY - press.y
  if (!press.moved) {
    if (Math.hypot(dx, dy) < DRAG_START) return
    press.moved = true
    if (!press.turning) {
      shell.classList.add('dragging')
      shaper.setDragging(true)
      window.mate.dragStart()
    }
  }
  if (press.turning) turnAvatar(press.turnFrom + dx * TURN_PER_PIXEL)
  else window.mate.dragMove(dx, dy)
})
function endPress(event) {
  if (!press || event.pointerId !== press.id) return
  const finished = press
  press = null
  if (finished.moved) {
    if (finished.turning) return
    window.mate.dragEnd()
    shell.classList.remove('dragging')
    shaper.setDragging(false)
  } else if (event.type === 'pointerup' && finished.head && performance.now() - finished.at < TAP_MS && performance.now() - lastPat > 2500) {
    pat(finished.clientX, finished.clientY)
  }
}
for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) stage.addEventListener(type, endPress)

// The keyboard way to move the window (dragging is pointer-only): arrow keys, Shift for larger steps. It goes through the
// same drag messages as the pointer, so edge snapping and saving the position work the same.
const KEY_STEP = 10, KEY_STEP_BIG = 50
const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
stage.addEventListener('keydown', event => {
  // Enter or Space is a headpat, the keyboard version of tapping the head (same 2.5 s rest between pats).
  if ((event.key === 'Enter' || event.key === ' ') && avatar && !event.repeat && !event.altKey && !event.ctrlKey && !event.metaKey && !shell.classList.contains('click-through')) {
    event.preventDefault()
    if (performance.now() - lastPat > 2500) {
      const area = stage.getBoundingClientRect()
      pat(area.left + area.width / 2, area.top + area.height * 0.25)
    }
    return
  }
  if ((event.key === '+' || event.key === '=' || event.key === '-') && !event.altKey && !event.ctrlKey && !event.metaKey) {
    stepCamera(event.key === '-' ? -1 : 1)
    return
  }
  const direction = ARROWS[event.key]
  if (!direction || !avatar || press || event.altKey || event.ctrlKey || event.metaKey || shell.classList.contains('click-through')) return
  event.preventDefault()
  const step = event.shiftKey ? KEY_STEP_BIG : KEY_STEP
  window.mate.dragStart()
  window.mate.dragMove(direction[0] * step, direction[1] * step)
  window.mate.dragEnd()
})

// Right-click the character for the same choices as the controls, without having to reach them.
const menuActions = new Set(['folder', 'refresh-folder', 'pack', 'import', 'forget-clips'])
function menuChoices(select) {
  if (select.parentElement.hidden) return []
  return [...select.options].map(option => ({
    label: option.textContent, value: option.value,
    group: option.parentElement.tagName === 'OPTGROUP' ? option.parentElement.label : undefined,
    checked: option.selected && !menuActions.has(option.value),
    disabled: option.disabled || busy,
  }))
}
shell.addEventListener('contextmenu', event => {
  if (!event.target.closest('#stage, #welcome')) return
  event.preventDefault()
  window.mate.showContextMenu({
    animations: menuChoices(animation), expressions: menuChoices(expression), zoom: zoomLevel, opacity: opacityLevel, brightness: lookState.brightness, look: presetNameOf(lookState), backdrop: backdropChoice, shadow: shadowOn, hasAvatar: !!avatar,
    life: !!avatar?.supportsLife, moves: !!avatar?.playAnimation, camera: !!avatar?.setFraming, turn: !!avatar?.setTurn, view: cameraView,
    parts: avatar?.parts?.map(part => ({ label: part.label, value: part.id, checked: part.shown, disabled: busy })) ?? [],
    outfit: avatar?.hasOutfit === true,
  })
})
// The picked value comes back from the main process, so it is checked against what this page offers.
window.mate.onContextPick((kind, value) => {
  if (kind === 'zoom') {
    if (typeof value === 'number' && Number.isFinite(value)) setZoom(value)
    return
  }
  if (kind === 'mini') { // a small corner version: half size, and back to the earlier size on the next pick
    if (zoomLevel > 0.5) { sizeBeforeMini = zoomLevel; setZoom(0.5) } else setZoom(sizeBeforeMini)
    return
  }
  if (kind === 'opacity') {
    if (typeof value === 'number' && Number.isFinite(value)) setOpacity(value)
    return
  }
  if (kind === 'brightness') {
    if (typeof value === 'number' && Number.isFinite(value)) setLook({ ...lookState, brightness: value })
    return
  }
  if (kind === 'look') {
    if (value === 'tune') toggleLook(true)
    else if (typeof value === 'string' && presetLook(value)) setLook(presetLook(value))
    return
  }
  if (kind === 'part') {
    if (value === null || value === false || typeof value === 'string') changePart(value)
    return
  }
  if (kind === 'shadow') {
    setShadow(value === true)
    return
  }
  if (kind === 'backdrop') {
    setBackdrop(value)
    return
  }
  if (kind === 'camera') {
    setCameraView(value)
    return
  }
  if (kind === 'turn') {
    // "Right" is the viewer's right: the model's front swings toward the right-hand side of the screen.
    if (value === 'left') turnAvatar((avatar?.turn ?? 0) - TURN_STEP)
    else if (value === 'right') turnAvatar((avatar?.turn ?? 0) + TURN_STEP)
    else if (value === 'front') turnAvatar(0)
    return
  }
  const select = kind === 'animation' ? animation : kind === 'expression' ? expression : null
  if (!select || select.disabled || typeof value !== 'string' || ![...select.options].some(option => option.value === value && !option.disabled)) return
  select.value = value
  select.onchange()
})

// The picture as a PNG, with the window's brightness and opacity applied, so the file looks like the character does on the
// desktop. At the defaults (both 1) nothing is applied and `source` is read as it is.
function tonedPng(source, width, height) {
  if (opacityLevel === 1 && !lookFilter(lookState) && source.toDataURL) return source.toDataURL('image/png')
  const copy = document.createElement('canvas')
  copy.width = width
  copy.height = height
  const context = copy.getContext('2d')
  context.filter = lookFilter(lookState) || 'none'
  context.globalAlpha = opacityLevel
  context.drawImage(source, 0, 0, width, height)
  return copy.toDataURL('image/png')
}

// A larger transparent PNG of the avatar. A WebGL canvas must be read right after it draws, or it comes back blank.
function captureAvatar() {
  const view = avatar.view
  if (avatar.draw) {
    const scale = 1536 / Math.max(stage.clientWidth, stage.clientHeight, 1)
    const width = Math.max(1, Math.round(stage.clientWidth * scale)), height = Math.max(1, Math.round(stage.clientHeight * scale))
    avatar.draw(0, width, height)
    const url = tonedPng(view, view.width || width, view.height || height)
    refresh()
    return url
  }
  return tonedPng(view, view.videoWidth || view.width, view.videoHeight || view.height)
}

async function takeScreenshot() {
  if (!avatar || busy) return
  try {
    const file = await window.mate.saveScreenshot(captureAvatar())
    message(t('Screenshot saved to Pictures\\MateScreenshots.'))
    const shown = status.textContent
    setTimeout(() => status.textContent === shown && message(), 4000)
    return file
  } catch (error) {
    message(plainError(error))
  }
}
window.mate.onScreenshotRequest(takeScreenshot)

// A short line from the main process (for example "Model details copied."), shown the same way as the screenshot note.
// A sentence too long for the one-line status (a shortcut another program holds, with what happens instead) goes in the speech bubble.
window.mate.onNotice(text => {
  if (busy) return
  if (text.length > 40) return say(text, 15000)
  message(text)
  setTimeout(() => status.textContent === text && message(), 4000)
})

const plainError = error => String(error?.message ?? error).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

// Timers and alarms. The main process keeps the clock; this panel only edits the list.
const dayNames = [T('Sunday'), T('Monday'), T('Tuesday'), T('Wednesday'), T('Thursday'), T('Friday'), T('Saturday')]
const dayShort = [T('Sun'), T('Mon'), T('Tue'), T('Wed'), T('Thu'), T('Fri'), T('Sat')]
const dayButtons = dayNames.map((name, index) => {
  const button = document.createElement('button')
  button.type = 'button'
  const dayName = t(name)
  button.textContent = [...dayName][0] // the day's initial: S M T W T F S in English
  button.title = dayName
  button.setAttribute('aria-label', dayName)
  button.setAttribute('aria-pressed', 'false')
  button.onclick = () => button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'))
  return button
})
element('alarm-days').append(...dayButtons)

let reminderItems = [], reminderClock, refetching = false
const clockText = ms => {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const h = Math.floor(total / 3600), m = Math.floor(total % 3600 / 60), s = total % 60
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0')
}
const daysText = days => !days.length ? t('Every day') : days.map(day => t(dayShort[day])).join(', ')

function describe(item) {
  return item.kind === 'timer' ? t('{time} left', { time: clockText(item.due - Date.now()) }) : t('{time} · {when}', { time: item.time, when: item.once ? t('once') : daysText(item.days) })
}

function renderReminders() {
  remindersList_.replaceChildren(...reminderItems.map(item => {
    const row = document.createElement('li')
    row.dataset.id = item.id
    const what = document.createElement('span')
    what.className = 'what'
    const title = document.createElement('b')
    title.textContent = item.message
    title.title = item.message
    const detail = document.createElement('small')
    detail.className = 'when'
    detail.textContent = describe(item)
    what.append(title, detail)
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.textContent = '\u00d7'
    remove.title = t('Remove')
    remove.setAttribute('aria-label', item.kind === 'timer' ? t('Remove timer: {message}', { message: item.message }) : t('Remove alarm: {message}', { message: item.message }))
    remove.onclick = async () => {
      reminderItems = await window.mate.removeReminder(item.id)
      renderReminders()
    }
    row.append(what, remove)
    return row
  }))
  element('reminders-count').textContent = reminderItems.length ? t('{n} set', { n: reminderItems.length }) : ''
  element('reminders-empty').hidden = reminderItems.length > 0
}
const remindersList_ = element('reminders-list')

function tickReminders() {
  let finished = false
  for (const row of remindersList_.children) {
    const item = reminderItems.find(entry => entry.id === row.dataset.id)
    if (!item) continue
    row.querySelector('.when').textContent = describe(item)
    if (item.kind === 'timer' && item.due <= Date.now()) finished = true
  }
  if (finished && !refetching) {
    refetching = true
    setTimeout(async () => {
      refetching = false
      if (remindersPanel.hidden) return
      reminderItems = await window.mate.getReminders().catch(() => reminderItems)
      renderReminders()
    }, 1500)
  }
}

async function toggleReminders(show = remindersPanel.hidden) {
  if (show) { toggleLibrary(false); toggleLook(false) }
  remindersPanel.hidden = !show
  remindersToggle.setAttribute('aria-expanded', String(show))
  clearInterval(reminderClock)
  if (!show) return
  element('reminders-error').hidden = true
  reminderItems = await window.mate.getReminders().catch(() => [])
  renderReminders()
  reminderClock = setInterval(tickReminders, 1000)
  remindersToggle.blur()
  element('timer-minutes').focus()
}
remindersToggle.onclick = () => toggleReminders()
element('reminders-close').onclick = () => { toggleReminders(false); remindersToggle.focus() }

async function submitReminder(event, add) {
  event.preventDefault()
  const error = element('reminders-error')
  error.hidden = true
  try {
    reminderItems = await add()
    renderReminders()
  } catch (problem) {
    error.textContent = plainError(problem)
    error.hidden = false
  }
}
element('timer-form').onsubmit = event => submitReminder(event, () =>
  window.mate.addTimer(Number(element('timer-minutes').value), element('timer-message').value))
element('alarm-form').onsubmit = event => submitReminder(event, () => {
  const days = dayButtons.flatMap((button, index) => button.getAttribute('aria-pressed') === 'true' ? [index] : [])
  return window.mate.addAlarm(element('alarm-time').value, days, element('alarm-message').value, element('alarm-once').checked)
})

// The reminder chime is its own small module, loaded the first time one is needed.
const playChime = () => import('./chime.mjs').then(chime => chime.playChime()).catch(() => {})

// Snooze: a new timer with the same words, set by the main process. The bubble then says so, without a button.
async function snooze(text, minutes) {
  try {
    reminderItems = await window.mate.snoozeReminder(text)
    say(tp(minutes, 'Snoozed for {n} minute', 'Snoozed for {n} minutes'), 4000)
    if (!remindersPanel.hidden) renderReminders()
  } catch (problem) {
    say(plainError(problem), 8000)
  }
}

// Every character window hears about a reminder, but only the one the main process picked as the speaker shows the
// bubble, reacts and chimes. The others just refresh a list they may have open.
window.mate.onReminder(({ kind, message: text, speak, chime, snoozeMinutes, voice, audio, audioType }) => {
  if (!remindersPanel.hidden) window.mate.getReminders().then(items => { reminderItems = items; renderReminders() }).catch(() => {})
  if (!speak) return
  if (kind === 'missed') { say(t('Missed alarm: {text}', { text }), 20000); return }
  if (kind === 'hour') { say(text, 6000); react(2500); if (chime) playChime(); return }
  say(kind === 'timer' ? t('Timer: {text}', { text }) : t('Alarm: {text}', { text }), 20000, { label: t('Snooze {n} min', { n: snoozeMinutes }), run: () => snooze(text, snoozeMinutes) })
  react(4000)
  if (chime) playChime()
  if (voice) { if (audio) speakAudio(audio, audioType, text); else speak(text) }
})
window.mate.onChimePreview(playChime)

// Work Mate (see work-mate.cjs): only the character the main process picked as the speaker hears this. A bubble, a face and,
// when you have been away, one of the character's own animations (the same ones as Random moves, whatever that is set to).
const CALM_FACES = ['relaxed', 'sad', 'sorrow']
const SURPRISED_FACES = ['surprised', 'surprise', 'shocked']
// The face a spoken line asked for (its mood), or the usual one when it asked for none. 'neutral' keeps the current face.
const moodFaces = (mood, usual) => mood === 'calm' ? CALM_FACES : mood === 'surprised' ? SURPRISED_FACES : usual
const BREAK_KINDS = new Set(['break', 'water', 'stand', 'eyes'])

// Work Mate's look: bubble text size, and a slightly dimmed picture while a focus timer runs or Do not disturb is on.
const TEXT_SCALES = { normal: 1, large: 1.25, xlarge: 1.5 }
function applyWorkConfig(config) {
  document.documentElement.style.setProperty('--bubble-scale', TEXT_SCALES[config?.scale] ?? 1)
  stage.classList.toggle('quiet', config?.dim === true)
  showEffect()
}
window.mate.getWorkConfig().then(applyWorkConfig).catch(() => {})
window.mate.onWorkConfig(applyWorkConfig)
// Reads a Work Mate line aloud with the system voice (the browser's built-in speech; nothing leaves the computer).
function speak(text) {
  if (!('speechSynthesis' in window) || !text) return
  speechSynthesis.cancel()
  speechSynthesis.speak(new SpeechSynthesisUtterance(text))
}
// An AI voice arrives as sound bytes from the main process; if it cannot play, the computer's own voice reads the line instead.
let voiceAudio = null
function speakAudio(bytes, type, text) {
  try {
    if (voiceAudio) { voiceAudio.pause(); URL.revokeObjectURL(voiceAudio.src) }
    const audio = new Audio(URL.createObjectURL(new Blob([bytes], { type: type || 'audio/mpeg' })))
    voiceAudio = audio
    audio.addEventListener('ended', () => URL.revokeObjectURL(audio.src), { once: true })
    audio.play().catch(() => speak(text))
  } catch { speak(text) }
}
// Looks of the Work Mate bubble (set per line; any other bubble goes back to the default look).
function celebrate() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const colors = ['#ffd166', '#ef476f', '#06d6a0', '#118ab2', '#c77dff']
  for (let i = 0; i < 24; i++) {
    const piece = document.createElement('i')
    piece.className = 'confetti'
    piece.style.cssText = `left:${10 + Math.random() * 80}%;background:${colors[i % colors.length]};animation-delay:${Math.random() * 0.4}s;--drift:${Math.round(Math.random() * 80 - 40)}px`
    document.body.append(piece)
    setTimeout(() => piece.remove(), 2600)
  }
}
window.mate.onWorkMate(({ kind, text, voice, audio, audioType, theme, chime, mood }) => {
  bubble.dataset.theme = theme && theme !== 'night' ? theme : ''
  if (chime) import('./chime.mjs').then(m => m.playChime(chime / 100)).catch(() => {})
  if (kind === 'levelUp' || kind === 'streak' || kind === 'goalDone') { celebrate(); react(5000); if (!returnTimer) playMove() }
  if (kind === 'doze') { say('Zzz\u2026', 15000, null, true); react(15000, CALM_FACES); return }
  if (!text) return
  const plan = kind === 'goalAsk' ? { label: t('Plan my day'), run: () => window.mate.openWorkPanel('todo') } : null
  say(text, kind === 'break' ? 20000 : 12000, plan, true)
  if (voice) { if (audio) speakAudio(audio, audioType, text); else speak(text) }
  if (mood === 'neutral') return // the line asked for no special face
  if (kind === 'idle') {
    react(4000, CALM_FACES)
    if (!returnTimer) playMove()
    return
  }
  if (kind.startsWith('cheer')) {
    // Busy work earns a bigger cheer each time: a happy face (or the one the line asked for), and an animation to celebrate with.
    react(5000, moodFaces(mood, HAPPY_FACES))
    if (!returnTimer) playMove()
    return
  }
  if (kind === 'back' && returnTimer) { clearTimeout(returnTimer); returnFromMove() }
  if (BREAK_KINDS.has(kind) && !returnTimer) playMove() // a stretch or a sip of water: the character moves along
  react(kind === 'break' ? 3500 : 3000, moodFaces(mood, HAPPY_FACES))
})

// Opens the model that was waiting for the Cubism Core, now that the Core is available to this window.
async function openPending() {
  await loadCore()
  const next = pendingLive2D
  if (!next) return
  pendingLive2D = undefined
  showCorePrompt(false)
  try {
    await useAvatar(next)
  } catch (error) {
    await window.mate.releaseModel(next.id)
    throw error
  }
}

install.onclick = async () => {
  if (busy) return
  setBusy(true)
  try {
    if (!await window.mate.pickCore()) return
    await openPending()
  } catch (error) {
    message(error.message)
  } finally {
    setBusy(false)
  }
}
getCore.onclick = () => { window.mate.openCorePage().catch(() => {}) }
// The Core was chosen in another window. Every window that was waiting for it opens its model, so it is picked once.
window.mate.onCoreReady(async () => {
  for (let tries = 0; busy && tries < 20; tries++) await new Promise(resolve => setTimeout(resolve, 500))
  if (!pendingLive2D || busy) return
  setBusy(true)
  try {
    await openPending()
  } catch (error) {
    message(error.message)
  } finally {
    setBusy(false)
  }
})

element('add').onclick = () => window.mate.addCharacter()
element('quit').onclick = () => window.mate.closeCharacter()
const setClickThrough = active => {
  shell.classList.toggle('click-through', active)
  shaper.setIgnored(active)
}
window.mate.onClickThroughChanged(setClickThrough)
// A window opened while click-through is on (or restored in that state) never saw the change event.
window.mate.getClickThrough().then(setClickThrough).catch(() => {})
const setLifelike = on => {
  lifelike = on
  avatar?.setLifelike?.(on)
}
const setIdleMinutes = minutes => {
  idleMinutes = minutes
  armMoves()
}
window.mate.onLifelikeChanged(setLifelike)
window.mate.onIdleMovesChanged(setIdleMinutes)
window.mate.getLife().then(({ lifelike: on, idleMoves }) => { setLifelike(on); setIdleMinutes(idleMoves) }).catch(() => {})
window.mate.onDanceChanged(setDance)
// The first avatar waits for this, so its saved clip plays at the saved speed from the start.
const danceReady = window.mate.getDance().then(setDance).catch(() => {})
window.mate.onMusicClaimed(stopMusic)
window.mate.onQualityChanged(level => {
  render = level
  reloadAvatar()
})
const setClickArea = area => shaper.setArea(area, refresh)
window.mate.onClickAreaChanged(setClickArea)
window.mate.getClickArea().then(setClickArea).catch(() => {})
element('pass').onclick = async () => {
  if (await window.mate.clickThrough()) document.activeElement.blur()
  else message(t('Click-through needs a recovery shortcut or a visible tray menu.'))
}
motion.onclick = () => {
  motion.setAttribute('aria-pressed', motion.getAttribute('aria-pressed') === 'false')
  rememberPrefs({ motion: motion.getAttribute('aria-pressed') === 'true' })
  refresh()
}
fps.onchange = () => {
  rememberPrefs({ fps: Number(fps.value) })
  refresh()
}
new ResizeObserver(refresh).observe(stage)
document.addEventListener('visibilitychange', refresh)
window.mate.onSystemPaused(paused => { systemPaused = paused; refresh() })

// Reopen the avatar from the last session. The welcome card stays hidden until we know there is none.
window.mate.getZoom().then(value => setZoom(value, false)).catch(() => {})
window.mate.getVersion().then(version => { element('version').textContent = t('Version {version}', { version }) }).catch(() => {})
const welcome = element('welcome')
welcome.hidden = true
openAvatar(async () => {
  await Promise.all([prefsReady, danceReady])
  const first = searched(await window.mate.getInitialAvatar())
  if (first) first.restore = savedChoices
  else {
    // A saved model that could not be found is not dropped silently: the person is told and can find or forget it.
    const gone = await window.mate.getMissingAvatar().catch(() => null)
    if (gone) showMissingCard(gone.path, gone.name)
  }
  return first
}).finally(() => {
  welcome.hidden = shell.classList.contains('has-avatar') || !install.hidden
})
// Tell the user once if the saved settings had to be repaired.
window.mate.getNotices().then(notices => { if (notices.length) say(notices.join(' '), 30000) }).catch(() => {})

// Last, so that it is only reached when the whole page script has run (see onStarted in main.cjs).
window.mate.started().catch(() => {})
