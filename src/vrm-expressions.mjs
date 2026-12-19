// Picks which face-shape (morph target) names of a model stand for VRM's standard expressions: mouth vowels, blink, moods.
// Pure data in, data out. Recognises VRChat visemes, VRoid "Fcl_" names, plain A/I/U/E/O and a few Japanese names.

const RULES = [
  ['blinkLeft', /^(vrc\.)?(blink_?l(eft)?|eyes?_?close_?l(eft)?|fcl_eye_close_l|ウィンク)$/],
  ['blinkRight', /^(vrc\.)?(blink_?r(ight)?|eyes?_?close_?r(ight)?|fcl_eye_close_r|ウィンク右)$/],
  ['blink', /^(vrc\.)?(blink|eyes?_?closed?|fcl_eye_close|まばたき)$/],
  ['aa', /^(vrc\.v_aa|fcl_mth_a|mouth_?a|viseme_?aa|a|あ)$/],
  ['ih', /^(vrc\.v_ih|fcl_mth_i|mouth_?i|viseme_?ih|i|い)$/],
  ['ou', /^(vrc\.v_ou|fcl_mth_u|mouth_?u|viseme_?ou|u|う)$/],
  ['ee', /^(vrc\.v_e|fcl_mth_e|mouth_?e|viseme_?e|e|え)$/],
  ['oh', /^(vrc\.v_oh|fcl_mth_o|mouth_?o|viseme_?oh|o|お)$/],
  ['happy', /^(fcl_all_joy|joy|happy|smile|笑い|にこり)$/],
  ['angry', /^(fcl_all_angry|angry|怒り)$/],
  ['sad', /^(fcl_all_sorrow|sorrow|sad|困る|悲しい)$/],
  ['relaxed', /^(fcl_all_fun|fun|relaxed)$/],
  ['surprised', /^(fcl_all_surprised|surprised|びっくり)$/],
]

// Names like Unity-chan's "Head_Mth_A", "Head_EyeCloseA_L", "Head_BR_Anger_R": drop the part-of-body prefix, then look at the rest.
// Only the "A" eye-close is used as a blink (B is a different, half-closed look), and brow shapes stand in for angry and sad.
function looseMatch(key) {
  const rest = key.replace(/^(head|face|body|fcl|facial|cheek)_/, '')
  const vowel = rest.match(/^(?:mth|mouth|m|viseme|v)_?(a|i|u|e|o)$/)
  if (vowel) return { a: 'aa', i: 'ih', u: 'ou', e: 'ee', o: 'oh' }[vowel[1]]
  const close = rest.match(/^eye_?clos(?:e|ed)_?a?(?:_(l|r))?$/)
  if (close) return close[1] === 'l' ? 'blinkLeft' : close[1] === 'r' ? 'blinkRight' : 'blink'
  if (/^br_?(anger|angry)(_[lr])?$/.test(rest)) return 'angry'
  if (/^br_?(sad|sorrow)(_[lr])?$/.test(rest)) return 'sad'
  return null
}

// morphNames: every morph target name in the model. -> { expressionName: [morph names that drive it] }
export function mapExpressions(morphNames) {
  const out = {}
  for (const name of new Set(morphNames)) {
    const key = String(name).trim().toLowerCase().replace(/\s+/g, '_')
    const preset = RULES.find(([, pattern]) => pattern.test(key))?.[0] ?? looseMatch(key)
    if (preset) (out[preset] ??= []).push(name)
  }
  // Auto-blinking uses "blink"; a model with only separate left and right eyes gets one that closes both.
  if (!out.blink && out.blinkLeft && out.blinkRight) out.blink = [...out.blinkLeft, ...out.blinkRight]
  return out
}

// Moods a model has no face shape for are mixed from shapes it does have (Unity-chan has no happy, relaxed or surprised, only
// separate mouth and eye shapes). Returns { mood: [[morph name, weight], ...] } for the missing moods only, so a model's own
// shapes always win. mapped is the result of mapExpressions; morphNames is every morph name in the model.
export function synthesizeMoods(morphNames, mapped) {
  const find = pattern => [...new Set(morphNames)].filter(name => pattern.test(String(name).trim().toLowerCase().replace(/\s+/g, '_')))
  const wideMouth = find(/(^|_)(mth_)?(wide|smile|egao|grin)$/)
  const smirk = find(/(^|_)mth_niya(_[lr])?$/)
  const softEyes = find(/(^|_)eye_?close_?b(_[lr])?$/)
  const out = {}
  const add = (mood, parts) => {
    const list = parts.flatMap(([names, weight]) => names.map(name => [name, weight]))
    if (list.length) out[mood] = list
  }
  if (!mapped.happy) add('happy', wideMouth.length ? [[wideMouth, 0.8], [softEyes, 0.4]] : [[smirk, 0.6], [softEyes, 0.4]])
  if (!mapped.relaxed) add('relaxed', [[softEyes, 0.6], [smirk, 0.2]])
  if (!mapped.surprised && mapped.oh) add('surprised', [[mapped.oh, 0.6]])
  return out
}
