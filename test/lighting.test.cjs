// Studio lighting: plain lighting stays as it always was, unusable input is replaced, and each model keeps its own.
const test = require('node:test')
const assert = require('node:assert/strict')
const { LIGHT_STYLES, MAX_MODELS, normalizeLighting, sceneLights, readLighting, writeLighting } = require('../src/lighting.cjs')

test('plain lighting is the lighting the app always had', () => {
  const lights = sceneLights(null)
  assert.deepEqual(lights.main, { color: '#ffffff', intensity: 2.2, position: [2, 4, 4] })
  assert.deepEqual(lights.fill, { color: '#ffffff', intensity: 1.3 })
  assert.equal(lights.rim.strength, 0)
  assert.equal(lights.shade, 1, 'the model keeps its own shadow colour')
})

test('strength scales the main and fill lights, and each light takes its own colour', () => {
  const lights = sceneLights({ strength: 0.5, rim: 1, colors: { main: '#FF0000', fill: '#00ff00', rim: '#0000ff' } })
  assert.equal(lights.main.intensity, 1.1)
  assert.equal(lights.fill.intensity, 0.65)
  assert.equal(lights.rim.strength, 1)
  assert.deepEqual([lights.main.color, lights.fill.color, lights.rim.color], ['#ff0000', '#00ff00', '#0000ff'])
})

test('anything unusable becomes the plain value, and numbers are held in range', () => {
  for (const bad of [undefined, null, 'x', 5, []]) assert.deepEqual(normalizeLighting(bad), normalizeLighting({ style: 'standard' }))
  const clean = normalizeLighting({ style: '__proto__', strength: 99, rim: -4, colors: { main: 'red', fill: 7 } })
  assert.deepEqual(clean, { style: 'standard', strength: 1.5, rim: 0, colors: { main: '#ffffff', fill: '#ffffff', rim: '#ffffff' } })
})

test('each style starts with its own rim light, which can be changed', () => {
  for (const [style, chosen] of Object.entries(LIGHT_STYLES)) assert.equal(normalizeLighting({ style }).rim, chosen.rim)
  assert.equal(normalizeLighting({ style: 'rim', rim: 0.2 }).rim, 0.2)
})

test('each model file keeps its own lighting, plain lighting is not stored, and the oldest entry goes first', () => {
  let stored = writeLighting(undefined, 'a.vrm', { style: 'rembrandt' })
  stored = writeLighting(stored, 'b.vrm', { strength: 0.8 })
  assert.equal(readLighting(stored, 'a.vrm').style, 'rembrandt')
  assert.equal(readLighting(stored, 'b.vrm').strength, 0.8)
  assert.equal(readLighting(stored, 'c.vrm'), null)
  assert.equal(readLighting(stored, 'toString'), null)
  assert.equal(readLighting(writeLighting(stored, 'a.vrm', {}), 'a.vrm'), null)
  assert.equal(writeLighting(stored, '', { style: 'split' }), stored)
  for (let i = 0; i < MAX_MODELS; i++) stored = writeLighting(stored, `${i}.vrm`, { style: 'loop' })
  assert.equal(Object.keys(stored).length, MAX_MODELS)
  assert.equal(readLighting(stored, 'a.vrm'), null)
})
