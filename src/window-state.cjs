// Decide whether saved window bounds can be reused. Returns bounds, or null to use the defaults.
// The window must overlap a display's work area enough to grab its drag strip, so a layout saved
// on a monitor that is no longer connected never leaves the window stranded off screen.
const { normalizeOpacity, normalizeBrightness, normalizeCamera, normalizeBackdrop, normalizeLookPrefs } = require('./view-settings.cjs')
const { normalizeEffect } = require('./effects.cjs')
const MIN_VISIBLE_WIDTH = 80
const MIN_VISIBLE_HEIGHT = 40

function restoreBounds(saved, workAreas, { minWidth, minHeight }) {
  if (!saved || ![saved.x, saved.y, saved.width, saved.height].every(Number.isFinite)) return null
  const bounds = {
    x: Math.round(saved.x),
    y: Math.round(saved.y),
    width: Math.max(minWidth, Math.round(saved.width)),
    height: Math.max(minHeight, Math.round(saved.height)),
  }
  const reachable = workAreas.some(area =>
    Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x) >= MIN_VISIBLE_WIDTH &&
    Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y) >= MIN_VISIBLE_HEIGHT)
  return reachable ? bounds : null
}

// A character's zoom is a plain multiplier; anything unusable becomes 1.
const MIN_ZOOM = 0.4
const MAX_ZOOM = 2.5
function normalizeZoom(value) {
  return Number.isFinite(value) ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100)) : 1
}

// Settings file format. 1 (no version field): characters hold { path, bounds, zoom }.
// 2: characters also hold prefs, and the file carries this number. Older files load as they are.
const SETTINGS_VERSION = 2

// What a character remembers besides its file and window: frame rate, whether motion is on, and the
// chosen animation and expression, how solid (opacity) and how light (brightness) it is drawn, and how much of a 3D
// model the picture shows (camera: 'full' or 'bust'). A field that was never saved is null, so the window can tell
// "not chosen yet" from "chose the default". Animation and expression are the menu's own value
// strings, and are checked against the model's own lists when they are restored.
const FPS_CHOICES = [15, 24, 30]
function normalizePrefs(value) {
  const input = value && typeof value === 'object' ? value : {}
  const choice = item => (typeof item === 'string' && item.length > 0 && item.length <= 200 ? item : null)
  return {
    fps: FPS_CHOICES.includes(Number(input.fps)) ? Number(input.fps) : null,
    motion: typeof input.motion === 'boolean' ? input.motion : null,
    animation: choice(input.animation),
    expression: choice(input.expression),
    opacity: normalizeOpacity(input.opacity),
    brightness: normalizeBrightness(input.brightness),
    look: normalizeLookPrefs(input.look),
    camera: normalizeCamera(input.camera),
    backdrop: normalizeBackdrop(input.backdrop),
    shadow: typeof input.shadow === 'boolean' ? input.shadow : null,
    effect: normalizeEffect(input.effect),
  }
}

// Apply a partial update: only the fields named in `patch` change.
function mergePrefs(current, patch) {
  const merged = normalizePrefs(current)
  const next = normalizePrefs(patch)
  for (const key of Object.keys(merged)) {
    if (patch && typeof patch === 'object' && key in patch) merged[key] = next[key]
  }
  return merged
}

// Read the characters to reopen from saved settings: [{ path, bounds, zoom, prefs }]. Understands the older
// single-avatar format ({ lastAvatar, bounds }) so an upgrade keeps your avatar and position.
function savedCharacters(values) {
  const text = value => (typeof value === 'string' && value ? value : null)
  if (Array.isArray(values?.characters)) {
    return values.characters
      .filter(entry => entry && typeof entry === 'object')
      .map(entry => ({ path: text(entry.path), bounds: entry.bounds ?? null, zoom: normalizeZoom(entry.zoom), prefs: normalizePrefs(entry.prefs) }))
  }
  if (values?.lastAvatar || values?.bounds) {
    return [{ path: text(values.lastAvatar), bounds: values.bounds ?? null, zoom: 1, prefs: normalizePrefs() }]
  }
  return []
}

// Characters to save: every one with an avatar, or just the first window's position if none has one.
function charactersToSave(entries) {
  const withAvatar = entries.filter(entry => entry.path)
  return withAvatar.length ? withAvatar : entries.slice(0, 1)
}

// Where a new character's window goes: beside the one it was added from, else slightly offset.
function placeBeside(near, workArea, gap = 10) {
  const right = near.x + near.width + gap
  const x = right + near.width <= workArea.x + workArea.width ? right : near.x + 40
  return { x, y: near.y, width: near.width, height: near.height }
}

// Where a window of `size` goes when it is dropped with its middle at `point` (screen pixels): the middle is under the
// cursor, and the window is moved back inside the work area if it would hang off an edge.
function placeAt(point, size, workArea) {
  const fit = (start, length, areaStart, areaLength) => Math.max(areaStart, Math.min(Math.round(start), areaStart + areaLength - length))
  return {
    x: fit(point.x - size.width / 2, size.width, workArea.x, workArea.width),
    y: fit(point.y - size.height / 2, size.height, workArea.y, workArea.height),
    width: size.width, height: size.height,
  }
}

// Where the index-th character added from the gallery goes: right of the gallery window (left of it if the right side is
// off the screen), each one a little lower and further along than the one before, so they can all be seen.
function spawnSpot(index, gallery, size, workArea, gap = 10, step = 40) {
  const fit = (start, length, areaStart, areaLength) => Math.max(areaStart, Math.min(Math.round(start), areaStart + areaLength - length))
  const room = workArea.x + workArea.width
  const right = gallery.x + gallery.width + gap
  const start = right + size.width <= room ? right : gallery.x - size.width - gap
  const offset = (Math.max(0, index) % 8) * step
  return {
    x: fit(start + offset, size.width, workArea.x, workArea.width),
    y: fit(gallery.y + step + offset, size.height, workArea.y, workArea.height),
    width: size.width, height: size.height,
  }
}

// The library is the remembered list of model files, newest first, without duplicates. It also holds the models
// found by adding a folder, so the cap is as large as one folder scan can return (see model-scan.cjs).
const MAX_LIBRARY = 1000
function addToLibrary(list, path) {
  const current = Array.isArray(list) ? list.filter(item => typeof item === 'string' && item) : []
  return [path, ...current.filter(item => item !== path)].slice(0, MAX_LIBRARY)
}

// Adds many files at once, after the ones already listed so what was opened lately stays at the top. A full library
// never drops an entry to make room: files that do not fit are counted in `skipped` for the person to be told.
function mergeIntoLibrary(list, paths, max = MAX_LIBRARY) {
  const current = Array.isArray(list) ? list.filter(item => typeof item === 'string' && item) : []
  const known = new Set(current)
  const fresh = []
  let existing = 0, skipped = 0
  for (const path of new Set(Array.isArray(paths) ? paths.filter(item => typeof item === 'string' && item) : [])) {
    if (known.has(path)) existing++
    else if (current.length + fresh.length < max) fresh.push(path)
    else skipped++
  }
  return { list: [...current, ...fresh], added: fresh.length, existing, skipped }
}

function removeFromLibrary(list, paths) {
  const drop = new Set(Array.isArray(paths) ? paths : [])
  return (Array.isArray(list) ? list : []).filter(item => !drop.has(item))
}

module.exports = {
  addToLibrary, mergeIntoLibrary, removeFromLibrary, MAX_LIBRARY, MIN_ZOOM, MAX_ZOOM, SETTINGS_VERSION, normalizeZoom, normalizePrefs, mergePrefs,
  restoreBounds, savedCharacters, charactersToSave, placeBeside, placeAt, spawnSpot,
}
