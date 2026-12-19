// Tests for matching an FBX's texture request to the picture the package really holds (texture-match.mjs).
const test = require('node:test')
const assert = require('node:assert/strict')

const pack = ['ucssu_body_base.psd', 'ucssu_body_1st.psd', 'ucssu_body_rimmask.psd', 'ucssu_head_base.psd', 'ucssu_hair.psd', 'ucssu_hair_1st.psd', 'ucssu_shirt2a.psd', 'skin.png']
const textures = Object.fromEntries(pack.map(n => [n, 'T/' + n]))

test('an exact name always wins', async () => {
  const { matchTexture } = await import('../src/texture-match.mjs')
  assert.equal(matchTexture(textures, 'Skin.PNG'), 'skin.png')
})

test('a short request finds the main picture, not a helper map', async () => {
  const { matchTexture } = await import('../src/texture-match.mjs')
  assert.equal(matchTexture(textures, 'body.psd'), 'ucssu_body_base.psd')
  assert.equal(matchTexture(textures, 'head.psd'), 'ucssu_head_base.psd')
  assert.equal(matchTexture(textures, 'hair_PK.psd'), 'ucssu_hair.psd')
  assert.equal(matchTexture(textures, 'Shirt2a.psd'), 'ucssu_shirt2a.psd')
})

test('an unrelated or too-short name matches nothing', async () => {
  const { matchTexture } = await import('../src/texture-match.mjs')
  assert.equal(matchTexture(textures, 'cape.psd'), null)
  assert.equal(matchTexture(textures, 'a.png'), null)
})
