// The cartoon-style settings a Unity material holds (shade colour, outline, glow), for the toon shaders whose meaning is
// known. A .mat keeps values left over from other shaders, so a setting counts only with a recognised shader and, where the
// shader has one, its own on switch. Colours stay as written (sRGB); outline widths come out in metres.

const MTOON = '1a97144e4ad27a04aafd70f7b915cedb'
const UTS = '9baf30ce95c751649b14d96da3a4b4d5'
const LIL = ['df12117ecd77c31469c224178886498e', '85d6126cae43b6847aff4b13f4adb8ec', '165365ab7100a044ca85fc8c33548a62']
const LIL_OUTLINE = ['efa77a80ca0344749b4f19fdd5891cbe', '3b4aa19949601f046a20ca8bdaee929f', '3c79b10c7e0b2784aaa4c2f8dd17d55e']
const MAX_OUTLINE = 0.02 // metres; anything wider turns a character into a blob

const kindOf = shader => (shader === MTOON ? 'mtoon' : shader === UTS ? 'uts' : LIL.includes(shader) || LIL_OUTLINE.includes(shader) ? 'lil' : null)

// floats, colors ([r,g,b,a]) and textures ({ guid }) are a .mat's saved properties. -> { shade?, outline?, glow?, color? } or null.
function toonSettings({ shader, floats, colors, textures, keywords }) {
  const kind = kindOf(shader)
  if (!kind) return null
  const rgb = name => (colors[name]?.slice(0, 3).every(Number.isFinite) ? colors[name].slice(0, 3) : null)
  const number = (name, fallback) => (Number.isFinite(floats[name]) ? floats[name] : fallback)
  const picture = name => textures[name]?.guid ?? null
  const out = {}

  // map: a texture guid, 'main' for the material's own picture, or null for a flat colour. tint: also scaled by its colour.
  if (kind === 'mtoon') {
    out.shade = { color: rgb('_ShadeColor') ?? [0.97, 0.81, 0.86], map: picture('_ShadeTexture'), tint: false, strength: 1 }
  } else if (kind === 'uts') {
    out.shade = { color: rgb('_1st_ShadeColor') ?? [1, 1, 1], map: number('_Use_BaseAs1st', 0) === 1 ? 'main' : picture('_1st_ShadeMap'), tint: false, strength: 1 }
    out.color = rgb('_BaseColor')
  } else if (number('_UseShadow', 0) === 1) {
    const own = picture('_ShadowColorTex')
    out.shade = { color: rgb('_ShadowColor') ?? [0.82, 0.76, 0.85], map: own ?? 'main', tint: !own, strength: Math.min(1, Math.max(0, number('_ShadowStrength', 1))) }
  }

  const width = kind === 'mtoon' ? (keywords.includes('MTOON_OUTLINE_WIDTH_WORLD') ? number('_OutlineWidth', 0.5) * 0.01 : 0)
    : kind === 'uts' ? number('_Outline_Width', 0) * 0.001
      : LIL_OUTLINE.includes(shader) ? number('_OutlineWidth', 0.08) * 0.01 : 0
  if (width > 0) {
    const color = kind === 'uts' ? rgb('_Outline_Color') ?? [0.5, 0.5, 0.5] : rgb('_OutlineColor') ?? (kind === 'lil' ? [0.6, 0.56, 0.73] : [0, 0, 0])
    out.outline = { width: Math.min(MAX_OUTLINE, width), color }
  }

  const glowColor = kind === 'uts' ? rgb('_Emissive_Color') : rgb('_EmissionColor')
  if (glowColor?.some(value => value > 0) && (kind !== 'lil' || number('_UseEmission', 0) === 1)) {
    const blend = kind === 'lil' ? Math.min(1, Math.max(0, number('_EmissionBlend', 1))) : 1
    // lilToon can also limit the glow with a separate mask. Without it the whole material would light up.
    const map = kind === 'uts' ? picture('_Emissive_Tex') : picture('_EmissionMap') ?? (kind === 'lil' ? picture('_EmissionBlendMask') : null)
    if (blend > 0) out.glow = { color: glowColor.map(value => value * blend), map }
  }
  if (!out.color) delete out.color
  return out.shade || out.outline || out.glow ? out : null
}

// Swaps each texture guid for the picture's path. A shade or glow whose picture is not in the package is left out, so a
// masked glow never lights up the whole material.
function placeToon(toon, rels) {
  if (!toon) return null
  const out = { ...toon }
  for (const key of ['shade', 'glow']) {
    const map = out[key]?.map
    if (!map || map === 'main') continue
    if (rels.has(map)) out[key] = { ...out[key], map: rels.get(map) }
    else delete out[key]
  }
  return out
}

module.exports = { toonSettings, placeToon, MTOON, UTS, LIL, LIL_OUTLINE }
