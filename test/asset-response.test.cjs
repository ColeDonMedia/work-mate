// The bytes and type the app hands its own page for a character's files.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, mkdir, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { assetResponse } = require('../src/asset-response.cjs')

test('a character file comes back whole, with the type the page needs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mate-asset-'))
  const cases = { 'a.model3.json': 'application/json', 'b.PNG': 'image/png', 'c.jpg': 'image/jpeg', 'd.webm': 'video/webm', 'g.mp4': 'video/mp4', 'e.apng': 'image/apng', 'f.moc3': 'application/octet-stream' }
  for (const [name, type] of Object.entries(cases)) {
    await writeFile(join(dir, name), name)
    const response = await assetResponse(join(dir, name))
    assert.equal(response.headers.get('content-type'), type, name)
    assert.equal(response.headers.get('content-length'), String(name.length), name)
    assert.equal(await response.text(), name)
  }
})

test('a file on a path past 260 characters is read too', async () => {
  let dir = await mkdtemp(join(tmpdir(), 'mate-asset-'))
  while (dir.length < 270) dir = join(dir, 'a-folder-with-a-long-name')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'x.vrm'), 'long')
  assert.equal(await (await assetResponse(join(dir, 'x.vrm'))).text(), 'long')
})

test('a file that is not there fails before any answer is given', async () => {
  await assert.rejects(assetResponse(join(tmpdir(), 'mate-asset-none', 'x.vrm')))
})
