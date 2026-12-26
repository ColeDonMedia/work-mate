// Matches a skeleton's bones to VRM's standard humanoid bones by name and, where names are ambiguous, by position in the hierarchy.
// Pure data in, data out (no three.js), so it is easy to test. Input: [{ name, parent }] where parent is an index or -1.
// Output: { bones: { vrmBoneName: index }, missing: [required bones not found], complete: boolean }.

export const REQUIRED = [
  'hips', 'spine', 'head',
  'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot',
  'leftUpperArm', 'leftLowerArm', 'leftHand', 'rightUpperArm', 'rightLowerArm', 'rightHand',
]

const FINGERS = { thumb: 'Thumb', index: 'Index', middle: 'Middle', ring: 'Ring', pinky: 'Little', pinkie: 'Little', little: 'Little' }
const JOINTS = ['Proximal', 'Intermediate', 'Distal']
const THUMB_JOINTS = ['Metacarpal', 'Proximal', 'Distal']

// Lower-case words of a bone name, without namespaces and rig prefixes, plus the side it names (left, right or null).
export function words(raw) {
  let name = String(raw).replace(/^.*[:|]/, '') // "mixamorig:LeftArm", "Armature|Hips"
  name = name.replace(/^(mixamorig|bip0*1|j_bip_[clr]?_?|j_adj_[clr]?_?|cc_base_?|ch_)/i, match => (/_l_?$/i.test(match) ? 'left_' : /_r_?$/i.test(match) ? 'right_' : ''))
  name = name.replace(/([a-z])([A-Z])/g, '$1_$2').replace(/([A-Za-z])(\d)/g, '$1_$2').toLowerCase()
  let parts = name.split(/[\s_.\-]+/).filter(Boolean)
  let side = null
  const rest = []
  parts.forEach((part, i) => {
    if (part === 'left' || part === 'l') side = side ?? 'left'
    else if (part === 'right' || part === 'r') side = side ?? 'right'
    else rest.push(part)
  })
  return { words: rest, side, text: rest.join('') }
}

// What a bone is, from its name alone. { role, side, finger?, joint? } or null. Ambiguous "arm"/"leg" are settled later by depth.
// Unity-chan style finger names, CH_FingerIn0_L: In = index, Mid = middle, R = ring, P = pinky, Th = thumb, 0 to 2 base to tip.
// Handled before words(), which would take the "R" of FingerR0 for the right side.
const SHORT_FINGERS = { in: 'Index', mid: 'Middle', r: 'Ring', p: 'Little', th: 'Thumb' }
function classifyShortFinger(raw) {
  const match = /finger(in|mid|r|p|th)([0-2])[_.]?([lr])$/i.exec(String(raw).replace(/^.*[:|]/, ''))
  if (!match) return null
  return { role: 'finger', side: match[3].toLowerCase() === 'l' ? 'left' : 'right', finger: SHORT_FINGERS[match[1].toLowerCase()], joint: Number(match[2]) }
}

function classify(raw) {
  const short = classifyShortFinger(raw)
  if (short) return short
  const { words: parts, side, text } = words(raw)
  const SKIP = ['end', 'top', 'nub', 'tip', 'helper', 'twist', 'roll', 'dummy', 'ik', 'pole', 'target', 'cloth', 'skirt', 'hair', 'tail', 'ear', 'ears', 'breast', 'bust', 'collider', 'phys']
  if (!text || parts.some(part => SKIP.includes(part))) return null
  const finger = Object.keys(FINGERS).find(f => parts.includes(f))
  if (finger) {
    const number = parts.map(Number).find(n => Number.isInteger(n) && n >= 0)
    const word = JOINTS.findIndex(j => parts.includes(j.toLowerCase()))
    const index = word !== -1 ? word : number !== undefined ? number - 1 : -1
    if (index < 0 || index > 2) return null
    return { role: 'finger', side, finger: FINGERS[finger], joint: index }
  }
  if (/^(hips?|pelvis|center|centre)$/.test(text) || text === 'hip') return { role: 'hips', side: null }
  if (/upperchest|chest2|upper_chest/.test(text)) return { role: 'upperChest', side: null }
  if (/^(spine|chest|torso|abdomen|waist)\d*$/.test(text)) return { role: 'torso', side: null }
  if (/^neck\d*$/.test(text)) return { role: 'neck', side: null }
  if (/^head$/.test(text)) return { role: 'head', side: null }
  if (/^jaw$/.test(text)) return { role: 'jaw', side }
  if (/^eye(ball)?$/.test(text) || /^eye[lr]$/.test(text)) return { role: 'eye', side: side ?? (/l$/.test(text) ? 'left' : /r$/.test(text) ? 'right' : null) }
  // "shou", "uppe" and "for" are the cut-short arm names some Japanese rigs use (Unity-chan: CH_Shou_L, CH_Uppe_L, CH_For_L).
  if (/^(shoulder|clavicle|collar|shou)$/.test(text)) return { role: 'shoulder', side }
  if (/^(upperarm|uparm|armupper|uppe)$/.test(text)) return { role: 'upperArm', side }
  if (/^(lowerarm|forearm|lowarm|elbow|armlower|for)$/.test(text)) return { role: 'lowerArm', side }
  if (/^arm$/.test(text)) return { role: 'arm', side }
  if (/^(hand|wrist)$/.test(text)) return { role: 'hand', side }
  if (/^(upperleg|upleg|thigh|legupper)$/.test(text)) return { role: 'upperLeg', side }
  if (/^(lowerleg|calf|shin|knee|lowleg|leglower)$/.test(text)) return { role: 'lowerLeg', side }
  if (/^leg$/.test(text)) return { role: 'leg', side }
  if (/^(foot|ankle)$/.test(text)) return { role: 'foot', side }
  if (/^(toes?|toebase|ball)$/.test(text)) return { role: 'toes', side }
  return null
}

const depthOf = (bones, i) => { let d = 0; for (let p = bones[i].parent; p >= 0; p = bones[p].parent) d++; return d }
const isUnder = (bones, i, ancestor) => { for (let p = bones[i].parent; p >= 0; p = bones[p].parent) if (p === ancestor) return true; return false }

export function mapHumanoid(bones) {
  // Shallowest first: hair and clothing can carry their own copy of the skeleton, hung deeper than the real one.
  const found = bones.map((b, i) => ({ i, ...classify(b.name) })).filter(b => b.role)
    .sort((a, b) => depthOf(bones, a.i) - depthOf(bones, b.i))
  const out = {}
  const put = (name, index) => { if (index !== undefined && !(name in out) && !Object.values(out).includes(index)) out[name] = index }
  const shallowest = list => list.slice().sort((a, b) => depthOf(bones, a.i) - depthOf(bones, b.i))[0]

  // Hips are found by name only; a skeleton with no hips bone comes back incomplete and the person is asked.
  const hips = found.find(b => b.role === 'hips')
  put('hips', hips?.i)
  const hipsIndex = out.hips

  // A spine chain: the torso bones that sit under the hips, top to bottom by depth. 1 bone -> spine; 2 -> spine, chest; 3+ -> spine, chest, upperChest.
  let torso = found.filter(b => (b.role === 'torso' || b.role === 'upperChest') && (hipsIndex === undefined || isUnder(bones, b.i, hipsIndex)))
  // Where the head hangs from some of them, those are the spine; the others belong to something else.
  const head = found.find(b => b.role === 'head')
  const carrying = head ? torso.filter(b => isUnder(bones, head.i, b.i)) : []
  if (carrying.length) torso = carrying
  if (torso.length) {
    put('spine', torso[0].i)
    if (torso.length === 2) put('chest', torso[1].i)
    if (torso.length >= 3) { put('chest', torso[1].i); put('upperChest', torso[torso.length - 1].i) }
  }
  const named = found.find(b => b.role === 'upperChest')
  if (named && !out.upperChest && out.chest !== named.i) out.upperChest = named.i
  put('neck', found.find(b => b.role === 'neck')?.i)
  put('head', found.find(b => b.role === 'head')?.i)
  put('jaw', found.find(b => b.role === 'jaw')?.i)
  for (const side of ['left', 'right']) {
    const cap = side === 'left' ? 'left' : 'right'
    const mine = role => found.filter(b => b.role === role && b.side === side)
    put(cap + 'Eye', mine('eye')[0]?.i)
    put(cap + 'Shoulder', mine('shoulder')[0]?.i)
    // Plain "Arm" / "Leg" names: the shallower one is the upper part.
    const arms = mine('arm').concat(mine('upperArm'), mine('lowerArm')).sort((a, b) => depthOf(bones, a.i) - depthOf(bones, b.i))
    const upperArm = mine('upperArm')[0] ?? mine('arm').sort((a, b) => depthOf(bones, a.i) - depthOf(bones, b.i))[0]
    put(cap + 'UpperArm', upperArm?.i)
    put(cap + 'LowerArm', mine('lowerArm')[0]?.i ?? arms.find(b => b.i !== upperArm?.i && b.role === 'arm')?.i)
    put(cap + 'Hand', mine('hand')[0]?.i)
    const upperLeg = mine('upperLeg')[0] ?? mine('leg').sort((a, b) => depthOf(bones, a.i) - depthOf(bones, b.i))[0]
    put(cap + 'UpperLeg', upperLeg?.i)
    put(cap + 'LowerLeg', mine('lowerLeg')[0]?.i ?? mine('leg').find(b => b.i !== upperLeg?.i)?.i)
    put(cap + 'Foot', mine('foot')[0]?.i)
    put(cap + 'Toes', mine('toes')[0]?.i)
    for (const f of mine('finger')) put(cap + f.finger + (f.finger === 'Thumb' ? THUMB_JOINTS[f.joint] : JOINTS[f.joint]), f.i)
  }
  // A limb whose side the name does not give is left unmapped: better to ask than to guess a side.
  const missing = REQUIRED.filter(name => !(name in out))
  return { bones: out, missing, complete: missing.length === 0 }
}
