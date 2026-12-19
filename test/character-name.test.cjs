// Tests for the window title made from a model's file name.
const test = require('node:test')
const assert = require('node:assert/strict')
const { characterName, windowTitle } = require('../src/character-name.cjs')

test('a file name becomes a readable name', () => {
  assert.equal(characterName('C:\\models\\Aoi.vrm'), 'Aoi')
  assert.equal(characterName('/x/6245c85b-Marin_bunny.vrm'), 'Marin bunny')
  assert.equal(characterName('/x/my__fox   girl.glb'), 'my fox girl')
})

test('a name that is only an id keeps it, and nothing gives an empty name', () => {
  assert.equal(characterName('/x/6245c85b-.vrm'), '6245c85b-')
  assert.equal(characterName(''), '')
  assert.equal(characterName(null), '')
})

test('long names are cut and the app name is the fallback title', () => {
  assert.equal(characterName('/x/' + 'a'.repeat(100) + '.vrm').length, 60)
  assert.equal(windowTitle(null), 'Work Mate')
  assert.equal(windowTitle('/x/Aoi.vrm'), 'Aoi - Work Mate')
})
