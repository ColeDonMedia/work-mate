// How a character looks on the desktop, kept per character in its prefs (see window-state.cjs).
// opacity: how solid the picture is. 1 is fully solid. The controls around the picture are never faded, so the
// setting can always be undone, and the lowest step still leaves the character plainly visible.
const { T } = require('./i18n.cjs')
const OPACITY_LEVELS = [1, 0.9, 0.75, 0.5, 0.25]
const MIN_OPACITY = 0.25

// A number from MIN_OPACITY to 1 (to two places), or null for "not chosen" and for anything unusable.
function normalizeOpacity(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.min(1, Math.max(MIN_OPACITY, Math.round(value * 100) / 100))
}

// brightness: how light or dark the picture is drawn. 1 is the model as made. It is a picture filter on the stage, so it
// works the same for VRM, Live2D and image avatars, and it never changes how see-through the picture is.
const BRIGHTNESS_LEVELS = [
  { value: 0.7, label: T('Dim') },
  { value: 1, label: T('Normal') },
  { value: 1.3, label: T('Bright') },
]
const MIN_BRIGHTNESS = 0.5
const MAX_BRIGHTNESS = 1.5

// A number from MIN_BRIGHTNESS to MAX_BRIGHTNESS (to two places), or null for "not chosen" and for anything unusable.
function normalizeBrightness(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.min(MAX_BRIGHTNESS, Math.max(MIN_BRIGHTNESS, Math.round(value * 100) / 100))
}

// look: photo-style presets and the sliders behind them (contrast, vibrance, warmth; brightness is the setting above).
// The numbers live in look.mjs, which the page uses; here are only the names, labels and ranges the main process needs
// (a test keeps them equal to look.mjs).
const LOOK_PRESETS = [
  { value: 'natural', label: T('Natural') }, { value: 'warm', label: T('Warm') }, { value: 'cool', label: T('Cool') },
  { value: 'vivid', label: T('Vivid') }, { value: 'soft', label: T('Soft') }, { value: 'dramatic', label: T('Dramatic') },
  { value: 'vintage', label: T('Vintage') }, { value: 'night', label: T('Night') }, { value: 'mono', label: T('Black & white') },
]
const LOOK_RANGES = { contrast: [0.5, 1.5], vibrance: [0, 2], warmth: [-1, 1] }
const normalizeLookPreset = value => (LOOK_PRESETS.some(item => item.value === value) ? value : null)
// { preset, contrast, vibrance, warmth } with each number clamped (to two places), or null when nothing usable was given.
function normalizeLookPrefs(value) {
  if (!value || typeof value !== 'object') return null
  const out = { preset: normalizeLookPreset(value.preset) }
  let any = out.preset !== null
  for (const [key, [low, high]] of Object.entries(LOOK_RANGES)) {
    const given = value[key]
    if (typeof given === 'number' && Number.isFinite(given)) { out[key] = Math.min(high, Math.max(low, Math.round(given * 100) / 100)); any = true }
    else out[key] = key === 'warmth' ? 0 : 1
  }
  return any ? out : null
}

// camera: how much of a 3D avatar the picture shows. 'full' is the whole model, 'waist' is waist up, 'bust' is the head and
// shoulders. The same names are in framing.mjs, which the page uses (a test keeps the two lists equal).
const CAMERA_VIEWS = ['full', 'waist', 'bust']

// One of the CAMERA_VIEWS, or null for "not chosen" and for anything else.
function normalizeCamera(value) {
  return CAMERA_VIEWS.includes(value) ? value : null
}

// backdrop: a flat colour behind the character instead of the see-through window, so a streaming or recording program can
// cut it out again (chroma key). 'none' is the normal see-through window.
const BACKDROPS = [
  { value: 'none', label: T('Transparent'), color: null },
  { value: 'green', label: T('Green screen'), color: '#00b140' },
  { value: 'blue', label: T('Blue screen'), color: '#0047bb' },
]
// One of the values above, or null for "not chosen" and for anything unusable.
function normalizeBackdrop(value) {
  return BACKDROPS.some(item => item.value === value) ? value : null
}

module.exports = {
  BACKDROPS, normalizeBackdrop,
  OPACITY_LEVELS, MIN_OPACITY, normalizeOpacity, BRIGHTNESS_LEVELS, MIN_BRIGHTNESS, MAX_BRIGHTNESS, normalizeBrightness,
  CAMERA_VIEWS, normalizeCamera, LOOK_PRESETS, LOOK_RANGES, normalizeLookPreset, normalizeLookPrefs,
}
