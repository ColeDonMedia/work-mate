// Studio lighting for a 3D character: a style (where the lights stand), a strength, a rim light and a colour per light,
// kept in settings by model file. Shared by the page (what to light) and the main process (what to save).
const MAX_MODELS = 200
const MIN_STRENGTH = 0.3, MAX_STRENGTH = 1.5, MAX_RIM = 1

// A point the light shines from, as degrees round from the camera (positive is the right of the picture) and degrees up.
const from = (around, up) => {
  const a = around * Math.PI / 180, u = up * Math.PI / 180
  return [6 * Math.sin(a) * Math.cos(u), 6 * Math.sin(u), 6 * Math.cos(a) * Math.cos(u)]
}

// main: the light that shapes the face. fill: the even light that reaches the shadows. shade: how much of a cartoon-shaded
// model's own shadow colour is left (1 is as the model was made; lower is a deeper shadow) - such a model ignores most of a
// light's direction without it. rim: how strong the glowing edge starts out, 0 to 1. 'standard' is the app's plain
// lighting and must stay as it is.
const LIGHT_STYLES = {
  standard: { main: 2.2, fill: 1.3, shade: 1, rim: 0, at: [2, 4, 4] },
  butterfly: { main: 2.2, fill: 0.8, shade: 0.7, rim: 0, at: from(0, 50) },
  loop: { main: 2.2, fill: 0.8, shade: 0.65, rim: 0, at: from(35, 35) },
  rembrandt: { main: 2.4, fill: 0.45, shade: 0.45, rim: 0, at: from(55, 45) },
  split: { main: 2.4, fill: 0.35, shade: 0.3, rim: 0, at: from(90, 0) },
  rim: { main: 0.7, fill: 0.5, shade: 0.5, rim: 0.8, at: from(20, 20) },
  under: { main: 2, fill: 0.5, shade: 0.5, rim: 0, at: from(0, -50) },
}
const LIGHTS = ['main', 'fill', 'rim']

const clamp = (value, low, high, fallback) =>
  (typeof value === 'number' && Number.isFinite(value) ? Math.min(high, Math.max(low, Math.round(value * 100) / 100)) : fallback)
const colour = value => (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : '#ffffff')

// Always a whole, usable set, whatever was given.
function normalizeLighting(value) {
  const input = value && typeof value === 'object' ? value : {}
  const style = Object.hasOwn(LIGHT_STYLES, input.style) ? input.style : 'standard'
  return {
    style,
    strength: clamp(input.strength, MIN_STRENGTH, MAX_STRENGTH, 1),
    rim: clamp(input.rim, 0, MAX_RIM, LIGHT_STYLES[style].rim),
    colors: Object.fromEntries(LIGHTS.map(name => [name, colour(input.colors?.[name])])),
  }
}

const NEUTRAL = JSON.stringify(normalizeLighting())

// What to put in the scene: the two lamps (colour, strength, place), the depth of the shadows and the glow of the edge.
function sceneLights(value) {
  const { style, strength, rim, colors } = normalizeLighting(value)
  const chosen = LIGHT_STYLES[style]
  return {
    main: { color: colors.main, intensity: chosen.main * strength, position: chosen.at },
    fill: { color: colors.fill, intensity: chosen.fill * strength },
    rim: { color: colors.rim, strength: rim },
    shade: chosen.shade,
  }
}

const asMap = value => (value && typeof value === 'object' && !Array.isArray(value) ? value : {})

// null means nothing was ever chosen for this model.
const readLighting = (stored, path) => (Object.hasOwn(asMap(stored), path) ? normalizeLighting(stored[path]) : null)

// The stored map with this model's lighting as the newest entry; the oldest go once there are too many. Plain lighting is
// not stored at all.
function writeLighting(stored, path, value) {
  if (typeof path !== 'string' || !path) return asMap(stored)
  const rest = Object.entries(asMap(stored)).filter(([key]) => key !== path)
  const clean = normalizeLighting(value)
  if (JSON.stringify(clean) === NEUTRAL) return Object.fromEntries(rest)
  return Object.fromEntries([...rest, [path, clean]].slice(-MAX_MODELS))
}

module.exports = { LIGHT_STYLES, MIN_STRENGTH, MAX_STRENGTH, MAX_RIM, MAX_MODELS, normalizeLighting, sceneLights, readLighting, writeLighting }
