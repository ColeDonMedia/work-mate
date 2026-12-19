// The photo-style "look" of a character: brightness, contrast, vibrance and warmth, plus named presets (Warm, Cool...).
// Pure maths and strings, so every rule is testable without a page. The page turns a look into one CSS filter on the stage
// (see lookFilter); main-process code keeps only the names and ranges (view-settings.cjs), and a test keeps the two equal.

// 1 is "as made" for the three multipliers; warmth 0 is neutral, -1 is the coolest and 1 the warmest.
export const LOOK_RANGES = { brightness: [0.5, 1.5], contrast: [0.5, 1.5], vibrance: [0, 2], warmth: [-1, 1] }
export const NEUTRAL_LOOK = { brightness: 1, contrast: 1, vibrance: 1, warmth: 0 }

// Each preset only names what it changes; the rest stays neutral. Kept gentle so a face never turns an odd colour.
export const LOOK_PRESETS = {
  natural: {},
  warm: { warmth: 0.5, vibrance: 1.1, brightness: 1.04 },
  cool: { warmth: -0.5, vibrance: 1.05 },
  vivid: { vibrance: 1.5, contrast: 1.1 },
  soft: { contrast: 0.85, vibrance: 0.9, brightness: 1.08 },
  dramatic: { contrast: 1.3, vibrance: 1.1, brightness: 0.92 },
  vintage: { warmth: 0.4, vibrance: 0.7, contrast: 0.9 },
  night: { brightness: 0.75, warmth: -0.4, vibrance: 0.9 },
  mono: { vibrance: 0, contrast: 1.1 },
}

const clamp = (value, [low, high]) => Math.min(high, Math.max(low, Math.round(value * 100) / 100))

// A complete look from any partial or damaged input: every missing or unusable field falls back to neutral.
export function normalizeLook(value) {
  const input = value && typeof value === 'object' ? value : {}
  const out = {}
  for (const key of Object.keys(NEUTRAL_LOOK)) {
    out[key] = typeof input[key] === 'number' && Number.isFinite(input[key]) ? clamp(input[key], LOOK_RANGES[key]) : NEUTRAL_LOOK[key]
  }
  return out
}

export const presetLook = name => (Object.hasOwn(LOOK_PRESETS, name) ? normalizeLook(LOOK_PRESETS[name]) : null)

// The name of the preset a look equals, or null when it is a custom mix.
export function presetNameOf(look) {
  const clean = normalizeLook(look)
  return Object.keys(LOOK_PRESETS).find(name => Object.keys(NEUTRAL_LOOK).every(key => presetLook(name)[key] === clean[key])) ?? null
}

// How strongly warmth pushes red up and blue down (and the reverse when cool). Blue moves a little more, as the eye reads it.
export const warmthSlopes = warmth => ({ red: Math.round((1 + 0.2 * warmth) * 1000) / 1000, blue: Math.round((1 - 0.25 * warmth) * 1000) / 1000 })

// The CSS filter for a look: only the parts that differ from neutral, so a neutral look is '' (no filter, no cost) and a
// brightness-only look is exactly "brightness(x)". The warmth part points at the page's SVG filter (id look-warmth).
export function lookFilter(value) {
  const look = normalizeLook(value)
  const parts = []
  if (look.brightness !== 1) parts.push(`brightness(${look.brightness})`)
  if (look.contrast !== 1) parts.push(`contrast(${look.contrast})`)
  if (look.vibrance !== 1) parts.push(`saturate(${look.vibrance})`)
  if (look.warmth !== 0) parts.push('url(#look-warmth)')
  return parts.join(' ')
}
