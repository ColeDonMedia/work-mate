// What a VRM file says about itself: its author, license and who may use it, for the "About this model" box.
// Only the JSON part of the file is read (no WebGL, no model data), and everything in it is treated as untrusted text:
// values are shown as plain text, never opened or followed, and are cut to a safe length.
const { open, stat } = require('node:fs/promises')
const { t, tp, T } = require('./i18n.cjs')

const GLB_MAGIC = 0x46546c67 // "glTF"
const CHUNK_JSON = 0x4e4f534a // "JSON"
const MAX_JSON_BYTES = 16 * 1024 * 1024
const MAX_VALUE = 200
const MAX_AUTHORS = 10

// Control, zero-width and direction-override characters, which could reorder or hide text in a dialog.
const UNSAFE = [[0x00, 0x1f], [0x7f, 0x9f], [0x200b, 0x200f], [0x2028, 0x202e], [0x2066, 0x2069], [0xfeff, 0xfeff]]
const unsafe = character => { const code = character.codePointAt(0); return UNSAFE.some(([from, to]) => code >= from && code <= to) }

// A value from the file as one short line of plain text, or '' if it is not text.
function clean(value, max = MAX_VALUE) {
  if (typeof value === 'number' && Number.isFinite(value)) value = String(value)
  if (typeof value !== 'string') return ''
  const text = Array.from(value.slice(0, max * 4), character => (unsafe(character) ? ' ' : character)).join('').replace(/\s+/g, ' ').trim()
  if (text.length <= max) return text
  return text.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '') + '…'
}

const choose = (table, value) => (typeof value === 'string' && Object.hasOwn(table, value) ? t(table[value]) : clean(value))
const allowance = value => (value === true ? t('Allowed') : value === false ? t('Not allowed') : '')

const WHO = {
  Everyone: T('Everyone'), ExplicitlyLicensedPerson: T('Only people the author has licensed'), OnlyAuthor: T('Only the author'),
  everyone: T('Everyone'), onlySeparatelyLicensedPerson: T('Only people the author has licensed'), onlyAuthor: T('Only the author'),
}
const LICENSE_V0 = {
  CC0: T('CC0 (public domain)'), CC_BY: 'CC BY', CC_BY_NC: 'CC BY-NC', CC_BY_NC_ND: 'CC BY-NC-ND', CC_BY_NC_SA: 'CC BY-NC-SA',
  CC_BY_ND: 'CC BY-ND', CC_BY_SA: 'CC BY-SA', Other: T('Other (see the link below)'), Redistribution_Prohibited: T('Redistribution prohibited'),
}
const COMMERCIAL_V1 = {
  personalNonProfit: T('Personal, non-profit use only'), personalProfit: T('Personal use, including for profit'), corporation: T('Companies too'),
}
const MODIFICATION_V1 = {
  prohibited: T('Not allowed'), allowModification: T('Allowed'), allowModificationRedistribution: T('Allowed, and the changed model may be shared'),
}
const ALLOW_V0 = { Allow: T('Allowed'), Disallow: T('Not allowed') }
const CREDIT_V1 = { required: T('Required'), unnecessary: T('Not required') }

function authorList(value) {
  const names = (Array.isArray(value) ? value : [value]).map(name => clean(name)).filter(Boolean)
  if (names.length <= MAX_AUTHORS) return names.join(', ')
  return tp(names.length - MAX_AUTHORS, '{names} and 1 more', '{names} and {n} more', { names: names.slice(0, MAX_AUTHORS).join(', ') })
}

// The details of a parsed glTF JSON as { vrm: '0' | '1', title, lines: [{ label, value, terms }] }, or null if it has no VRM details.
// `terms` marks the lines that say who may use the model and how, so a file that gives none can be called out.
function describeVrmMeta(json) {
  const v1 = json?.extensions?.VRMC_vrm?.meta
  const v0 = json?.extensions?.VRM?.meta
  const lines = []
  const add = (label, value, terms = false) => { if (value) lines.push({ label, value, terms }) }
  if (v1 && typeof v1 === 'object') {
    add(t('Author'), authorList(v1.authors))
    add(t('Version'), clean(v1.version))
    add(t('Copyright'), clean(v1.copyrightInformation))
    add(t('Contact'), clean(v1.contactInformation))
    add(t('License'), clean(v1.licenseUrl), true)
    add(t('Other terms'), clean(v1.otherLicenseUrl), true)
    add(t('Who may use it'), choose(WHO, v1.avatarPermission), true)
    add(t('Commercial use'), choose(COMMERCIAL_V1, v1.commercialUsage), true)
    add(t('Credit'), choose(CREDIT_V1, v1.creditNotation), true)
    add(t('Sharing the model'), allowance(v1.allowRedistribution), true)
    add(t('Changing the model'), choose(MODIFICATION_V1, v1.modification), true)
    add(t('Violent content'), allowance(v1.allowExcessivelyViolentUsage), true)
    add(t('Sexual content'), allowance(v1.allowExcessivelySexualUsage), true)
    add(t('Political or religious use'), allowance(v1.allowPoliticalOrReligiousUsage), true)
    add(t('Hateful use'), allowance(v1.allowAntisocialOrHateUsage), true)
    add(t('Third-party licenses'), clean(v1.thirdPartyLicenses))
    return { vrm: '1', title: clean(v1.name), lines }
  }
  if (v0 && typeof v0 === 'object') {
    add(t('Author'), authorList(v0.author))
    add(t('Version'), clean(v0.version))
    add(t('Contact'), clean(v0.contactInformation))
    add(t('License'), choose(LICENSE_V0, v0.licenseName), true)
    add(t('Other terms'), clean(v0.otherLicenseUrl), true)
    add(t('Other permissions'), clean(v0.otherPermissionUrl), true)
    add(t('Who may use it'), choose(WHO, v0.allowedUserName), true)
    // The 0.x field names really are spelled "Ussage".
    add(t('Commercial use'), choose(ALLOW_V0, v0.commercialUssageName), true)
    add(t('Violent content'), choose(ALLOW_V0, v0.violentUssageName), true)
    add(t('Sexual content'), choose(ALLOW_V0, v0.sexualUssageName), true)
    return { vrm: '0', title: clean(v0.title), lines }
  }
  return null
}

const read = async (handle, length, position) => {
  const { bytesRead, buffer } = await handle.read(Buffer.alloc(length), 0, length, position)
  return bytesRead === length ? buffer : null
}

// The JSON of a GLB/VRM file, or null if the file is not a usable GLB.
async function readGlbJson(file) {
  let handle
  try {
    const size = (await stat(file)).size
    handle = await open(file, 'r')
    const head = await read(handle, 20, 0)
    if (!head || head.readUInt32LE(0) !== GLB_MAGIC || head.readUInt32LE(4) !== 2) return null
    const jsonLength = head.readUInt32LE(12)
    if (head.readUInt32LE(16) !== CHUNK_JSON || jsonLength > MAX_JSON_BYTES || 20 + jsonLength > size) return null
    return JSON.parse((await read(handle, jsonLength, 20)).toString('utf8'))
  } catch {
    return null
  } finally {
    await handle?.close().catch(() => {})
  }
}

const readVrmInfo = async file => describeVrmMeta(await readGlbJson(file))

// What the model is built with, for the same box: which of the common faces it has, how many body, finger and hair/cloth
// parts it carries, and whether the eyes can follow. Counts only; the names come from a fixed list, never from the file.
const FACES = ['happy', 'relaxed', 'surprised', 'sad', 'angry', 'aa', 'ih', 'ou', 'ee', 'oh', 'blink']
function describeVrmParts(json) {
  const v1 = json?.extensions?.VRMC_vrm
  const v0 = json?.extensions?.VRM
  if (!v1 && !v0) return null
  const faces = new Set()
  let bones = [], chains = 0, eyes = false
  if (v1) {
    const preset = v1.expressions?.preset
    for (const name of FACES) if (preset && typeof preset === 'object' && preset[name]) faces.add(name)
    bones = Object.keys(v1.humanoid?.humanBones ?? {})
    chains = Array.isArray(json.extensions?.VRMC_springBone?.springs) ? json.extensions.VRMC_springBone.springs.length : 0
    eyes = Boolean(v1.lookAt) && bones.some(name => /eye/i.test(name))
  } else {
    const groups = v0.blendShapeMaster?.blendShapeGroups
    for (const group of Array.isArray(groups) ? groups : []) {
      const name = typeof group?.presetName === 'string' ? ({ joy: 'happy', fun: 'relaxed', sorrow: 'sad' }[group.presetName.toLowerCase()] ?? group.presetName.toLowerCase()) : ''
      if (FACES.includes(name)) faces.add(name)
    }
    const list = v0.humanoid?.humanBones
    bones = (Array.isArray(list) ? list : []).map(bone => String(bone?.bone ?? ''))
    chains = Array.isArray(v0.secondaryAnimation?.boneGroups) ? v0.secondaryAnimation.boneGroups.length : 0
    eyes = bones.some(name => /eye/i.test(name))
  }
  const fingers = bones.filter(name => /thumb|index|middle|ring|little/i.test(name)).length
  const lines = [t('Faces: {have} of {total} common ones', { have: faces.size, total: FACES.length })]
  const missing = FACES.filter(name => !faces.has(name))
  if (missing.length) lines.push(t('Missing faces: {names}', { names: missing.join(', ') }))
  lines.push(t('Body bones: {n}', { n: bones.length }), t('Finger bones: {n}', { n: fingers }), t('Hair and clothes chains: {n}', { n: chains }),
    t('Eyes can follow: {value}', { value: eyes ? t('Yes') : t('No') }))
  return lines
}

// Two short lines, because one long line wraps in the box and leaves a single word on its own.
const footer = () => [t('Shown as the file states it.'), t("The license link and the author's own terms decide what you may do.")]

// The options for the "About this model" box: the title as the heading, one line per detail, and a Copy button for the text,
// since a link in the file is never opened for you.
function aboutDialog(info, fileName, parts = null) {
  const name = clean(fileName, 120) || t('This model')
  const text = []
  if (!info) text.push(t("This file doesn't include details about its author or license."), t('Ask whoever you got it from what you may do with it.'))
  else {
    text.push(...info.lines.map(line => t('{label}: {value}', { label: line.label, value: line.value })))
    if (!info.lines.some(line => line.terms)) text.push(t("The file doesn't say what you may do with it. Ask whoever you got it from."))
    text.push('', ...footer())
  }
  if (parts?.length) text.push('', t('What this model has'), ...parts)
  return {
    type: 'info', title: t('About this model'), message: (info && info.title) || name, detail: text.join('\n'),
    buttons: [t('Copy details'), t('Close')], defaultId: 1, cancelId: 1, noLink: true,
  }
}

module.exports = { describeVrmMeta, describeVrmParts, readGlbJson, readVrmInfo, aboutDialog, MAX_JSON_BYTES }
