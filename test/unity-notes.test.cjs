// Tests for Unity's notes: reading the FBX .meta and .mat files (src/unity-notes.cjs), finding them again for one model
// (readUnityNotes) and putting them to use (src/unity-apply.mjs).
const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, writeFile, rm } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { parseMeta, parseMat, buildNotes, vrmBone, scalar, NOTES_FILE } = require('../src/unity-notes.cjs')
const { readUnityNotes } = require('../src/convert-model.cjs')

const GUID = 'a'.repeat(32)
const TEX = 'b'.repeat(32)
const META = `fileFormatVersion: 2
ModelImporter:
  externalObjects:
  - first:
      type: UnityEngine:Material
      assembly: UnityEngine.CoreModule
      name: Body
    second: {fileID: 2100000, guid: ${GUID}, type: 2}
  humanDescription:
    serializedVersion: 3
    human:
    - boneName: J_Hips
      humanName: Hips
      limit:
        min: {x: 0, y: 0, z: 0}
    - boneName: "\\u9996"
      humanName: Neck
    - boneName: thumb_01_L
      humanName: Left Thumb Proximal
    skeleton:
    - name: humanName
  animationType: 3
`
const MAT = `%YAML 1.1
--- !u!21 &2100000
Material:
  m_Name: Body
  m_CustomRenderQueue: 2450
  m_SavedProperties:
    m_TexEnvs:
    - _BumpMap:
        m_Texture: {fileID: 0}
    - _MainTex:
        m_Texture: {fileID: 2800000, guid: ${TEX}, type: 3}
        m_Scale: {x: 2, y: 1}
        m_Offset: {x: 0, y: 0.5}
    m_Floats:
    - _Cutoff: 0.3
    - _Cull: 0
    m_Colors:
    - _Color: {r: 1, g: 0.5, b: 0, a: 1}
`

test('bone and material links are read from an FBX .meta, with Unity thumb names moved to VRM ones', () => {
  assert.deepEqual(parseMeta(META), { humanoid: true, bones: { hips: 'J_Hips', neck: '首', leftThumbMetacarpal: 'thumb_01_L' }, materials: { Body: GUID } })
  assert.equal(vrmBone('Right Index Distal'), 'rightIndexDistal')
  assert.equal(vrmBone('__proto__'), null)
  assert.equal(scalar("'it''s'"), "it's")
  assert.deepEqual(parseMeta('nothing here'), { humanoid: false, bones: {}, materials: {} })
})

test('a .mat gives the picture, colour, cut-out and two-sidedness; anything else gives nothing', () => {
  assert.deepEqual(parseMat(MAT), { name: 'Body', texture: TEX, scale: [2, 1], offset: [0, 0.5], color: [1, 0.5, 0, 1], mode: 'cutout', cutoff: 0.3, doubleSided: true })
  assert.equal(parseMat('\0\0binary'), null)
})

test('notes for one model are found again, with picture paths from the archive folder', async () => {
  const notes = buildNotes({ metas: [{ rel: 'Mia/mia.fbx', text: META }], mats: [{ guid: GUID, file: 'Body', text: MAT }], rels: new Map([[TEX, 'Mia/tex.png']]) })
  const unpacked = await mkdtemp(join(tmpdir(), 'mate-notes-'))
  const stem = join(unpacked, 'hash', 'pack')
  await mkdir(join(stem, 'Mia'), { recursive: true })
  await writeFile(join(stem, NOTES_FILE), JSON.stringify(notes))
  const read = await readUnityNotes(join(stem, 'Mia', 'mia.fbx'), unpacked)
  assert.equal(read.humanoid, true)
  assert.equal(read.bones.hips, 'J_Hips')
  assert.equal(read.materials.Body.texture, 'pack/Mia/tex.png')
  assert.equal(read.byName.body.texture, 'pack/Mia/tex.png')
  assert.equal((await readUnityNotes(join(stem, 'Mia', 'other.fbx'), unpacked)).humanoid, false)
  assert.equal(await readUnityNotes(join(tmpdir(), 'elsewhere', 'mia.fbx'), unpacked), null)
  await writeFile(join(stem, NOTES_FILE), 'damaged')
  assert.equal(await readUnityNotes(join(stem, 'Mia', 'mia.fbx'), unpacked), null)
})

test('Unity bones are used only when they name every required bone', async () => {
  const { hintNodes, materialNote, followsHead } = await import('../src/unity-apply.mjs')
  const bones = [{ name: 'JHips', userData: { originalName: 'J:Hips' } }, { name: 'Head', userData: {} }]
  assert.deepEqual(hintNodes(bones, { hips: 'J:Hips', head: 'Head' }, ['hips', 'head']), { hips: bones[0], head: bones[1] })
  assert.equal(hintNodes(bones, { hips: 'J:Hips' }, ['hips', 'head']), null)

  const notes = { materials: { Body: 1 }, byName: { hair: 2 } }
  assert.equal(materialNote(notes, 'Body'), 1)
  assert.equal(materialNote(notes, 'Hair'), 2)
  assert.equal(materialNote(notes, 'constructor'), null)

  const head = { parent: null }
  const hat = { parent: head }
  const leg = { parent: null }
  const mesh = bone => ({ skinIndex: [0, 0, 0, 0], skinWeight: [1, 0, 0, 0], bones: [bone] })
  assert.equal(followsHead([mesh(leg), mesh(hat)], head), true)
  assert.equal(followsHead([mesh(leg)], head), false)
})

const MODEL = 'c'.repeat(32)
const object = (id, name, active = 1) => `--- !u!1 &${id}\nGameObject:\n  m_Name: ${name}\n  m_IsActive: ${active}\n`
const transform = (id, owner, father = 0) => `--- !u!4 &${id}\nTransform:\n  m_GameObject: {fileID: ${owner}}\n  m_Father: {fileID: ${father}}\n`
const renderer = (id, owner, enabled = 1) => `--- !u!137 &${id}\nSkinnedMeshRenderer:\n  m_GameObject: {fileID: ${owner}}\n  m_Enabled: ${enabled}\n  m_Mesh: {fileID: 4300000, guid: ${MODEL}, type: 3}\n`
// Wrapped over two lines, as Unity writes long references.
const change = (id, path, value) => `    - target: {fileID: ${id}, guid: ${MODEL},\n        type: 3}\n      propertyPath: ${path}\n      value: ${value}\n      objectReference: {fileID: 0}\n`
const variant = changes => `--- !u!1001 &1\nPrefabInstance:\n  m_Modification:\n    m_Modifications:\n${changes}  m_SourcePrefab: {fileID: 100100000, guid: ${MODEL}, type: 3}\n`

test('a prefab switches off what is inactive, under something inactive, or not drawn', () => {
  const { parsePrefab } = require('../src/unity-prefab.cjs')
  const text = object(1, 'Extras', 0) + transform(2, 1)
    + object(3, 'Cape') + transform(4, 3, 2) + renderer(5, 3)
    + object(6, '"\\u5E3D"') + transform(7, 6) + renderer(8, 6, 0)
    + object(9, 'Body') + transform(10, 9) + renderer(11, 9)
    + transform(12, 13, 14) + transform(14, 15, 12) // parents going in a circle must not hang
    + object(13, 'Loop') + object(15, 'Back') + renderer(16, 13)
  const found = parsePrefab(text)
  assert.deepEqual(found.off, ['Cape', '帽'])
  assert.deepEqual(found.on, ['Body', 'Loop'])
})

test('changes laid over the model count only when they switch a piece off', () => {
  const { switchedOff } = require('../src/unity-prefab.cjs')
  const text = variant(change(111, 'm_IsActive', 0) + change(222, 'm_IsActive', 1) + change(333, 'm_Name', 0) + change(-444, 'm_Enabled', 0))
  assert.deepEqual(switchedOff({ prefabs: [{ file: 'Mia', text }], guid: MODEL, stem: 'mia', metaText: '' }), { names: [], ids: ['-444', '111'] })
  // An older .meta names the ID itself, in either of its two layouts.
  const old = 'ModelImporter:\n  fileIDToRecycleName:\n    100000: //RootNode\n    111: Jacket\n  externalObjects: {}\n  internalIDToNameTable:\n  - first:\n      1: -444\n    second: Hat\n'
  assert.deepEqual(switchedOff({ prefabs: [{ file: 'Mia', text }], guid: MODEL, stem: 'mia', metaText: old }), { names: ['Hat', 'Jacket'], ids: [] })
})

test('prefabs that disagree change nothing unless one is named like the model', () => {
  const { switchedOff } = require('../src/unity-prefab.cjs')
  const off = { file: 'Summer', text: variant(change(111, 'm_IsActive', 0)) }
  const other = { file: 'Winter', text: variant(change(222, 'm_IsActive', 0)) }
  const ask = prefabs => switchedOff({ prefabs, guid: MODEL, stem: 'Mia', metaText: '' })
  assert.equal(ask([off, other]), null)
  assert.deepEqual(ask([off, { ...off, file: 'Copy' }]), { names: [], ids: ['111'] })
  assert.deepEqual(ask([off, other, { file: 'mia', text: other.text }]), { names: [], ids: ['222'] })
  assert.equal(ask([{ file: 'Elsewhere', text: 'no such model' }]), null)
})

test('a package keeps what its prefab switched off with the model it belongs to', () => {
  const prefab = variant(change(111, 'm_IsActive', 0))
  const notes = buildNotes({ metas: [{ rel: 'Mia/mia.fbx', text: META }], mats: [], rels: new Map([[MODEL, 'Mia/mia.fbx']]), prefabs: [{ file: 'mia', text: prefab }] })
  assert.deepEqual(notes.models['Mia/mia.fbx'].hidden, { names: [], ids: ['111'] })
})

test('file IDs use the published xxHash64', async () => {
  const { xxh64, fileId } = await import('../src/unity-hidden.mjs')
  assert.equal(xxh64(''), 0xEF46DB3751D8E999n)
  assert.equal(xxh64('abc'), 0x44BC2CF5AD770999n)
  assert.equal(xxh64('Nobody inspects the spammish repetition'), 0xFBCEA83C8A378BF1n)
  assert.equal(fileId(''), '-1205034819632174695') // signed, as Unity writes it
})

test('switched-off pieces are found by name or by hashed path, and never all of them', async () => {
  const { hiddenMeshes, fileId } = await import('../src/unity-hidden.mjs')
  const node = (name, children = [], isMesh = false) => {
    const made = { name, userData: {}, isMesh, children, traverse(visit) { visit(made); children.forEach(child => child.traverse(visit)) } }
    children.forEach(child => { child.parent = made })
    return made
  }
  const hat = node('Hat', [], true)
  const cape = node('Cape', [], true)
  const body = node('Body', [], true)
  const root = node('', [hat, node('Extras', [cape]), body])
  assert.deepEqual(hiddenMeshes(root, { names: ['Hat'], ids: [] }), [hat])
  // Both readings Unity can have of the path, for an object and for its renderer; a parent takes its pieces with it.
  assert.deepEqual(hiddenMeshes(root, { ids: [fileId('Type:GameObject->//RootNode/root/Extras0')] }), [cape])
  assert.deepEqual(hiddenMeshes(root, { ids: [fileId('Type:SkinnedMeshRenderer->//RootNode/root/Hat/SkinnedMeshRenderer0')] }), [hat])
  assert.deepEqual(hiddenMeshes(root, { ids: ['123'] }), [])
  assert.deepEqual(hiddenMeshes(root, { names: ['Hat', 'Cape', 'Body'] }), [])
  assert.deepEqual(hiddenMeshes(root, null), [])
})

const { toonSettings, MTOON, UTS, LIL, LIL_OUTLINE } = require('../src/unity-toon.cjs')
const toonOf = (shader, floats = {}, colors = {}, textures = {}, keywords = []) => toonSettings({ shader, floats, colors, textures, keywords })

test('leftover toon values count only under a recognised shader with its own switch on', () => {
  const colors = { _ShadowColor: [0.5, 0.4, 0.3, 1], _EmissionColor: [1, 1, 1, 1], _OutlineColor: [0, 0, 0, 1] }
  assert.equal(toonOf('c'.repeat(32), { _UseShadow: 1, _UseEmission: 1, _OutlineWidth: 0.5 }, colors), null)
  assert.equal(toonOf(LIL[0], { _UseShadow: 0, _UseEmission: 0, _OutlineWidth: 0.5 }, colors), null)
  assert.equal(toonOf(MTOON, { _OutlineWidth: 0.5 }, {}).outline, undefined)
})

test('lilToon: shade tints the main picture, outline only from the outline variants, widths in metres', () => {
  const lil = toonOf(LIL_OUTLINE[0], { _UseShadow: 1, _ShadowStrength: 0.5, _OutlineWidth: 0.08, _UseEmission: 1 }, { _ShadowColor: [0.8, 0.7, 0.9, 1], _EmissionColor: [1, 0, 0, 1] })
  assert.deepEqual(lil.shade, { color: [0.8, 0.7, 0.9], map: 'main', tint: true, strength: 0.5 })
  assert.ok(Math.abs(lil.outline.width - 0.0008) < 1e-9)
  assert.deepEqual(lil.glow, { color: [1, 0, 0], map: null })
})

test('MToon and Unity Toon Shader read their own names, and a wild width is capped', () => {
  const mtoon = toonOf(MTOON, { _OutlineWidth: 50 }, { _ShadeColor: [0.1, 0.2, 0.3, 1] }, { _ShadeTexture: { guid: TEX } }, ['MTOON_OUTLINE_WIDTH_WORLD'])
  assert.deepEqual(mtoon.shade, { color: [0.1, 0.2, 0.3], map: TEX, tint: false, strength: 1 })
  assert.equal(mtoon.outline.width, 0.02)
  const uts = toonOf(UTS, { _Use_BaseAs1st: 1, _Outline_Width: 2 }, { _1st_ShadeColor: [0.5, 0.5, 0.5, 1], _BaseColor: [1, 0, 0, 1] })
  assert.equal(uts.shade.map, 'main')
  assert.deepEqual(uts.color, [1, 0, 0])
  assert.ok(Math.abs(uts.outline.width - 0.002) < 1e-9)
})

test('toon settings travel from a .mat to the converter; a missing glow mask drops the glow', async () => {
  const toonMat = (shader, extra) => `Material:\n  m_Name: Body\n  m_Shader: {fileID: 4800000, guid: ${shader}, type: 3}\n  m_SavedProperties:\n    m_TexEnvs:\n    - _ShadeTexture:\n        m_Texture: {fileID: 2800000, guid: ${TEX}, type: 3}\n    - _EmissionMap:\n        m_Texture: {fileID: 2800000, guid: ${'d'.repeat(32)}, type: 3}\n    m_Colors:\n    - _ShadeColor: {r: 0.5, g: 0.5, b: 0.5, a: 1}\n    - _EmissionColor: {r: 1, g: 1, b: 1, a: 1}\n${extra}`
  const notes = buildNotes({ metas: [{ rel: 'Mia/mia.fbx', text: META }], mats: [{ guid: GUID, file: 'Body', text: toonMat(MTOON, '') }], rels: new Map([[TEX, 'Mia/shade.png']]) })
  const unpacked = await mkdtemp(join(tmpdir(), 'mate-toon-'))
  const stem = join(unpacked, 'hash', 'pack')
  await mkdir(join(stem, 'Mia'), { recursive: true })
  await writeFile(join(stem, NOTES_FILE), JSON.stringify(notes))
  const read = await readUnityNotes(join(stem, 'Mia', 'mia.fbx'), unpacked)
  assert.equal(read.materials.Body.toon.shade.map, 'pack/Mia/shade.png')
  assert.equal(read.materials.Body.toon.glow, undefined)
})

test('a lilToon glow with only a mask glows through the mask, not everywhere', () => {
  const { toonSettings, LIL } = require('../src/unity-toon.cjs')
  const toon = toonSettings({
    shader: [...LIL][0], keywords: [], floats: { _UseEmission: 1 }, colors: { _EmissionColor: [2, 2, 2, 1] },
    textures: { _EmissionBlendMask: { guid: 'mask' } },
  })
  assert.equal(toon.glow.map, 'mask')
})

test('swaying chains in the notes are read with every value kept in range', async t => {
  const unpacked = await mkdtemp(join(tmpdir(), 'wm-sway-'))
  t.after(() => rm(unpacked, { recursive: true, force: true }))
  const stem = join(unpacked, 'id', 'Pack')
  await mkdir(stem, { recursive: true })
  const physics = [{ joints: ['a', 'b'], stiffness: 900, dragForce: -1, gravityPower: 'x', hitRadius: 5, collide: 'yes' }, { joints: ['lone'] }, null]
  await writeFile(join(stem, NOTES_FILE), JSON.stringify({ models: { 'm.glb': { humanoid: true, physics } }, materials: {} }))
  const read = await readUnityNotes(join(stem, 'm.glb'), unpacked)
  assert.deepEqual(read.physics, [{ joints: ['a', 'b'], stiffness: 4, dragForce: 0, gravityPower: 0, up: false, hitRadius: 0.1, collide: false }])
})
