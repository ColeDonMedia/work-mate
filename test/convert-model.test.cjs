// Tests for the file-system side of "Make ready to use": the texture search root, the picture map and the saved name.
const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, writeFile, readFile, symlink } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join, parse } = require('node:path')
const { textureRoot, findTextures, saveVrm } = require('../src/convert-model.cjs')

test('a model unpacked from an archive searches the whole archive folder, any other model only its own folder', async () => {
  const unpacked = join(tmpdir(), 'mate-unpacked')
  assert.equal(textureRoot(join(unpacked, 'pack', 'Models', 'girl.fbx'), unpacked), join(unpacked, 'pack'))
  assert.equal(textureRoot(join(tmpdir(), 'elsewhere', 'Models', 'girl.fbx'), unpacked), join(tmpdir(), 'elsewhere'))
  assert.equal(textureRoot(join(tmpdir(), 'elsewhere', 'girl.fbx'), null), join(tmpdir(), 'elsewhere')) // a loose file never steps up
  const top = parse(tmpdir()).root
  assert.equal(textureRoot(join(top, 'girl.fbx'), null), top)
  assert.equal(textureRoot(join(top, 'Models', 'girl.fbx'), null), join(top, 'Models'))
  const pack = await mkdtemp(join(tmpdir(), 'mate-pack-'))
  await mkdir(join(pack, 'Textures'))
  await mkdir(join(pack, 'Odd'))
  assert.equal(textureRoot(join(pack, 'Odd', 'girl.fbx'), null), pack) // a Textures folder next to it marks a pack
})

test('textures are found by lower-case name in sub-folders, shallowest first, pictures only', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mate-tex-'))
  await mkdir(join(root, 'Textures', 'Deep'), { recursive: true })
  await writeFile(join(root, 'Face.PNG'), 'x')
  await writeFile(join(root, 'Textures', 'Face.png'), 'y')
  await writeFile(join(root, 'Textures', 'Deep', 'Body.jpg'), 'z')
  await writeFile(join(root, 'Textures', 'script.cs'), 'no')
  await writeFile(join(root, 'Textures', 'skin.tga'), 'no')
  const map = await findTextures(root)
  assert.deepEqual(map, { 'face.png': 'Face.PNG', 'body.jpg': 'Textures/Deep/Body.jpg' })
})

test('links are not followed when looking for textures', async t => {
  const root = await mkdtemp(join(tmpdir(), 'mate-tex-'))
  const outside = await mkdtemp(join(tmpdir(), 'mate-out-'))
  await writeFile(join(outside, 'secret.png'), 'x')
  try { await symlink(outside, join(root, 'link'), 'junction') } catch { return t.skip('links not allowed here') }
  assert.deepEqual(await findTextures(root), {})
})

test('the VRM is saved under a safe name and never over an existing file', async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'mate-out-')), 'converted')
  const first = await saveVrm(dir, 'My: Girl?.fbx', Buffer.from('one'))
  const second = await saveVrm(dir, 'My: Girl?.fbx', Buffer.from('two'))
  assert.match(first, /My_ Girl_\.vrm$/)
  assert.match(second, /My_ Girl_ \(2\)\.vrm$/)
  assert.equal(await readFile(first, 'utf8'), 'one')
})
