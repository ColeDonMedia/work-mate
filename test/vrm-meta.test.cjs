const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, writeFileSync, rmSync, realpathSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { describeVrmMeta, readVrmInfo, aboutDialog, MAX_JSON_BYTES } = require('../src/vrm-meta.cjs')

const v1 = meta => ({ extensions: { VRMC_vrm: { specVersion: '1.0', meta } } })
const v0 = meta => ({ extensions: { VRM: { meta } } })
const text = info => Object.fromEntries(info.lines.map(line => [line.label, line.value]))

const pad = (buffer, fill) => Buffer.concat([buffer, Buffer.alloc((4 - (buffer.length % 4)) % 4, fill)])
// A GLB file holding this JSON and a few bytes of binary data.
function glb(json, { jsonLength } = {}) {
  const jsonBytes = pad(Buffer.from(JSON.stringify(json), 'utf8'), 0x20)
  const bin = pad(Buffer.from('model-data'), 0)
  const head = Buffer.alloc(12)
  head.writeUInt32LE(0x46546c67, 0)
  head.writeUInt32LE(2, 4)
  head.writeUInt32LE(12 + 8 + jsonBytes.length + 8 + bin.length, 8)
  const chunk = (type, data, length = data.length) => {
    const top = Buffer.alloc(8)
    top.writeUInt32LE(length, 0)
    top.writeUInt32LE(type, 4)
    return Buffer.concat([top, data])
  }
  return Buffer.concat([head, chunk(0x4e4f534a, jsonBytes, jsonLength), chunk(0x004e4942, bin)])
}
const sandbox = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'mate-vrmmeta-')))
  return { root, write: (name, bytes) => { const path = join(root, name); writeFileSync(path, bytes); return path }, done: () => rmSync(root, { recursive: true, force: true }) }
}

test('a VRM 1.0 file is described in plain words, in a fixed order', () => {
  const info = describeVrmMeta(v1({
    name: 'Rabbit', version: '1.2', authors: ['Ada', 'Bo'], copyrightInformation: '(c) Ada', contactInformation: 'ada@example.com',
    licenseUrl: 'https://vrm.dev/licenses/1.0/', avatarPermission: 'onlyAuthor', commercialUsage: 'personalNonProfit', creditNotation: 'required',
    allowRedistribution: false, modification: 'allowModification', allowExcessivelyViolentUsage: false, allowExcessivelySexualUsage: true,
    allowPoliticalOrReligiousUsage: false, allowAntisocialOrHateUsage: false, thirdPartyLicenses: 'Texture pack by Cy',
  }))
  assert.equal(info.vrm, '1')
  assert.equal(info.title, 'Rabbit')
  assert.deepEqual(info.lines.map(line => line.label), [
    'Author', 'Version', 'Copyright', 'Contact', 'License', 'Who may use it', 'Commercial use', 'Credit', 'Sharing the model', 'Changing the model',
    'Violent content', 'Sexual content', 'Political or religious use', 'Hateful use', 'Third-party licenses',
  ])
  assert.deepEqual(text(info), {
    Author: 'Ada, Bo', Version: '1.2', Copyright: '(c) Ada', Contact: 'ada@example.com', License: 'https://vrm.dev/licenses/1.0/',
    'Who may use it': 'Only the author', 'Commercial use': 'Personal, non-profit use only', Credit: 'Required', 'Sharing the model': 'Not allowed',
    'Changing the model': 'Allowed', 'Violent content': 'Not allowed', 'Sexual content': 'Allowed', 'Political or religious use': 'Not allowed',
    'Hateful use': 'Not allowed', 'Third-party licenses': 'Texture pack by Cy',
  })
})

test('every VRM 1.0 choice has its own wording', () => {
  const ask = meta => text(describeVrmMeta(v1(meta)))
  assert.equal(ask({ avatarPermission: 'everyone' })['Who may use it'], 'Everyone')
  assert.equal(ask({ avatarPermission: 'onlySeparatelyLicensedPerson' })['Who may use it'], 'Only people the author has licensed')
  assert.equal(ask({ commercialUsage: 'personalProfit' })['Commercial use'], 'Personal use, including for profit')
  assert.equal(ask({ commercialUsage: 'corporation' })['Commercial use'], 'Companies too')
  assert.equal(ask({ creditNotation: 'unnecessary' }).Credit, 'Not required')
  assert.equal(ask({ allowRedistribution: true })['Sharing the model'], 'Allowed')
  assert.equal(ask({ modification: 'prohibited' })['Changing the model'], 'Not allowed')
  assert.equal(ask({ modification: 'allowModificationRedistribution' })['Changing the model'], 'Allowed, and the changed model may be shared')
})

test('a VRM 0.x file is described too, including its "Ussage" field names', () => {
  const info = describeVrmMeta(v0({
    title: 'Bunny', version: '2', author: 'Marin', contactInformation: 'https://example.com/contact', licenseName: 'Redistribution_Prohibited',
    otherLicenseUrl: 'https://example.com/terms', otherPermissionUrl: 'https://example.com/ask', allowedUserName: 'OnlyAuthor',
    commercialUssageName: 'Disallow', violentUssageName: 'Allow', sexualUssageName: 'Disallow',
  }))
  assert.equal(info.vrm, '0')
  assert.equal(info.title, 'Bunny')
  assert.deepEqual(text(info), {
    Author: 'Marin', Version: '2', Contact: 'https://example.com/contact', License: 'Redistribution prohibited',
    'Other terms': 'https://example.com/terms', 'Other permissions': 'https://example.com/ask', 'Who may use it': 'Only the author',
    'Commercial use': 'Not allowed', 'Violent content': 'Allowed', 'Sexual content': 'Not allowed',
  })
  assert.equal(text(describeVrmMeta(v0({ licenseName: 'CC_BY_NC' }))).License, 'CC BY-NC')
  assert.equal(text(describeVrmMeta(v0({ allowedUserName: 'ExplicitlyLicensedPerson' })))['Who may use it'], 'Only people the author has licensed')
})

test('a file with both versions is read as VRM 1.0, and a file with neither gives nothing', () => {
  const both = { extensions: { ...v1({ name: 'New' }).extensions, ...v0({ title: 'Old' }).extensions } }
  assert.equal(describeVrmMeta(both).title, 'New')
  for (const json of [null, undefined, 5, 'text', [], {}, { extensions: {} }, { extensions: { VRM: {} } }, { extensions: { VRMC_vrm: { meta: 'x' } } }]) {
    assert.equal(describeVrmMeta(json), null, JSON.stringify(json))
  }
})

test('details the file leaves out are left out, and a file with none of the terms says so', () => {
  const info = describeVrmMeta(v1({ name: 'Plain', authors: ['Ada'] }))
  assert.deepEqual(info.lines.map(line => line.label), ['Author'])
  assert.equal(info.lines.some(line => line.terms), false)
  assert.match(aboutDialog(info, 'plain.vrm').detail, /The file doesn't say what you may do with it\. Ask whoever you got it from\./)
  const stated = aboutDialog(describeVrmMeta(v1({ name: 'Plain', avatarPermission: 'everyone' })), 'plain.vrm')
  assert.doesNotMatch(stated.detail, /doesn't say/)
})

test('text from the file is shown as plain, short, single-line text', () => {
  const nasty = 'A' + String.fromCharCode(0x202e) + 'B' + String.fromCharCode(0x200b) + 'C\n\r\tD\u0000E' + String.fromCharCode(0x2028) + 'F'
  assert.equal(describeVrmMeta(v1({ name: nasty })).title, 'A B C D E F')
  const long = describeVrmMeta(v1({ name: 'x'.repeat(5000), copyrightInformation: 'y'.repeat(300) }))
  assert.equal(long.title.length, 200)
  assert.ok(long.title.endsWith('…'))
  assert.equal(text(long).Copyright.length, 200)
  // A cut never leaves half of an emoji.
  const emoji = describeVrmMeta(v1({ name: '😀'.repeat(300) })).title
  assert.equal(emoji.endsWith('…'), true)
  assert.equal(/[\ud800-\udbff]…$/.test(emoji), false)
  assert.equal(describeVrmMeta(v1({ name: '   ' })).title, '', 'blank text counts as missing')
})

test('only text is taken from the file: objects, arrays, and wrong types in a field are ignored', () => {
  const info = describeVrmMeta(v1({
    name: { toString: 'x' }, version: 3, copyrightInformation: ['a'], contactInformation: true, licenseUrl: { a: 1 },
    avatarPermission: ['everyone'], commercialUsage: 7, creditNotation: null, allowRedistribution: 'yes', modification: {},
    allowExcessivelyViolentUsage: 1, allowAntisocialOrHateUsage: 'false', authors: { 0: 'Ada' },
  }))
  assert.equal(info.title, '')
  // Only a number is kept (as text); a yes/no field must be a real boolean to count.
  assert.deepEqual(text(info), { Version: '3', 'Commercial use': '7' })
})

test('a choice the app does not know is shown as the file wrote it, and names like constructor are not looked up', () => {
  const info = describeVrmMeta(v1({ avatarPermission: 'constructor', commercialUsage: '__proto__', creditNotation: 'someday' }))
  assert.deepEqual(text(info), { 'Who may use it': 'constructor', 'Commercial use': '__proto__', Credit: 'someday' })
})

test('a long list of authors is cut, and blank names are skipped', () => {
  const authors = Array.from({ length: 25 }, (_, index) => 'Artist ' + (index + 1))
  const value = text(describeVrmMeta(v1({ authors: ['', '   ', ...authors] }))).Author
  assert.equal(value, authors.slice(0, 10).join(', ') + ' and 15 more')
  assert.equal(text(describeVrmMeta(v0({ author: 'Solo' }))).Author, 'Solo')
  assert.equal(describeVrmMeta(v1({ authors: [] })).lines.length, 0)
})

test('the details are read from the JSON part of a real file', async () => {
  const box = sandbox()
  try {
    const info = await readVrmInfo(box.write('a.vrm', glb(v1({ name: 'Rabbit', authors: ['Ada'], avatarPermission: 'everyone' }))))
    assert.equal(info.title, 'Rabbit')
    assert.deepEqual(text(info), { Author: 'Ada', 'Who may use it': 'Everyone' })
    assert.equal((await readVrmInfo(box.write('b.vrm', glb(v0({ title: 'Old', author: 'Bo' }))))).title, 'Old')
  } finally {
    box.done()
  }
})

test('a file that is not a usable VRM gives nothing, and never throws', async () => {
  const box = sandbox()
  try {
    const good = glb(v1({ name: 'Rabbit' }))
    assert.equal(await readVrmInfo(join(box.root, 'missing.vrm')), null, 'no such file')
    assert.equal(await readVrmInfo(box.write('empty.vrm', Buffer.alloc(0))), null)
    assert.equal(await readVrmInfo(box.write('text.vrm', Buffer.from('not a model at all, just some words'))), null)
    assert.equal(await readVrmInfo(box.write('short.vrm', good.subarray(0, 19))), null, 'ends inside the header')
    assert.equal(await readVrmInfo(box.write('cut.vrm', good.subarray(0, 40))), null, 'ends inside the JSON')
    const version1 = Buffer.from(good)
    version1.writeUInt32LE(1, 4)
    assert.equal(await readVrmInfo(box.write('v1.vrm', version1)), null, 'the older container version')
    assert.equal(await readVrmInfo(box.write('huge.vrm', glb(v1({ name: 'x' }), { jsonLength: MAX_JSON_BYTES + 4 }))), null, 'a JSON part over the cap')
    assert.equal(await readVrmInfo(box.write('past.vrm', glb(v1({ name: 'x' }), { jsonLength: 5000 }))), null, 'a JSON part longer than the file')
    const broken = Buffer.from(good)
    broken.write('{{{{', 20)
    assert.equal(await readVrmInfo(box.write('broken.vrm', broken)), null, 'JSON that does not parse')
    assert.equal(await readVrmInfo(box.write('plain.vrm', glb({ asset: { version: '2.0' } }))), null, 'a GLB with no VRM data')
    assert.equal(await readVrmInfo(box.root), null, 'a folder')
  } finally {
    box.done()
  }
})

test('the box shows the title, one line per detail, a note, and a Copy button', () => {
  const info = describeVrmMeta(v1({ name: 'Rabbit', authors: ['Ada'], licenseUrl: 'https://vrm.dev/licenses/1.0/', avatarPermission: 'onlyAuthor' }))
  const box = aboutDialog(info, 'rabbit.vrm')
  assert.equal(box.title, 'About this model')
  assert.equal(box.message, 'Rabbit')
  assert.equal(box.detail, [
    'Author: Ada', 'License: https://vrm.dev/licenses/1.0/', 'Who may use it: Only the author', '',
    'Shown as the file states it.', "The license link and the author's own terms decide what you may do.",
  ].join('\n'))
  assert.ok(box.detail.split('\n').every(line => line.length <= 80), 'no line is long enough to wrap in the box')
  assert.deepEqual(box.buttons, ['Copy details', 'Close'])
  assert.equal(box.defaultId, 1, 'Enter closes the box and never copies')
  assert.equal(box.cancelId, 1, 'Escape closes it too')
  assert.equal(box.noLink, true)
})

test('a file with no title is named by its file name, and a file with no details says so', () => {
  assert.equal(aboutDialog(describeVrmMeta(v1({ authors: ['Ada'] })), 'rabbit.vrm').message, 'rabbit.vrm')
  const none = aboutDialog(null, 'mystery.vrm')
  assert.equal(none.message, 'mystery.vrm')
  assert.match(none.detail, /^This file doesn't include details about its author or license\./)
  assert.match(none.detail, /Ask whoever you got it from what you may do with it\.$/)
  assert.doesNotMatch(none.detail, /license link/, 'no link to point at when the file has no details')
  assert.equal(aboutDialog(null, '').message, 'This model')
  assert.equal(aboutDialog(null, 'a'.repeat(500)).message.length, 120)
})

test('the parts list counts faces, bones and hair chains, and names the missing faces', () => {
  const { describeVrmParts } = require('../src/vrm-meta.cjs')
  const preset = Object.fromEntries(['happy', 'aa', 'blink'].map(name => [name, { morphTargetBinds: [] }]))
  const lines = describeVrmParts({ extensions: {
    VRMC_vrm: { specVersion: '1.0', expressions: { preset }, humanoid: { humanBones: { hips: {}, leftEye: {}, leftIndexProximal: {}, leftThumbMetacarpal: {} } }, lookAt: {} },
    VRMC_springBone: { springs: [{}, {}] },
  } })
  assert.equal(lines[0], 'Faces: 3 of 11 common ones')
  assert.match(lines[1], /^Missing faces: relaxed, surprised, sad, angry, ih, ou, ee, oh$/)
  assert.deepEqual(lines.slice(2), ['Body bones: 4', 'Finger bones: 2', 'Hair and clothes chains: 2', 'Eyes can follow: Yes'])
  assert.equal(describeVrmParts({ asset: {} }), null)
  assert.match(aboutDialog(null, 'x.vrm', lines).detail, /What this model has\nFaces: 3 of 11/)
})
