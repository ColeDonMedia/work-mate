const test = require('node:test')
const assert = require('node:assert/strict')

const lib = () => import('../src/hit-regions.mjs')

test('regionFromHead: inside the disc is head, outside is body', async () => {
  const { regionFromHead } = await lib()
  const head = { u: 0.5, v: 0.2, radius: 0.1 }
  assert.equal(regionFromHead(0.5, 0.2, head, 1), 'head')
  assert.equal(regionFromHead(0.5, 0.29, head, 1), 'head')
  assert.equal(regionFromHead(0.5, 0.31, head, 1), 'body')
  assert.equal(regionFromHead(0.9, 0.9, head, 1), 'body')
})

test('regionFromHead keeps the disc round on a wide picture', async () => {
  const { regionFromHead } = await lib()
  const head = { u: 0.5, v: 0.5, radius: 0.1 }
  // aspect 2: a step of 0.05 across is 0.1 of the height (points are kept off the exact edge, where float noise decides)
  assert.equal(regionFromHead(0.54, 0.5, head, 2), 'head')
  assert.equal(regionFromHead(0.56, 0.5, head, 2), 'body')
  assert.equal(regionFromHead(0.5, 0.61, head, 2), 'body')
})

test('regionFromHead returns null for unusable input', async () => {
  const { regionFromHead } = await lib()
  const head = { u: 0.5, v: 0.5, radius: 0.1 }
  assert.equal(regionFromHead(NaN, 0.5, head, 1), null)
  assert.equal(regionFromHead(0.5, 0.5, null, 1), null)
  assert.equal(regionFromHead(0.5, 0.5, { ...head, radius: 0 }, 1), null)
  assert.equal(regionFromHead(0.5, 0.5, head, 0), null)
  assert.equal(regionFromHead(0.5, 0.5, { u: 0.5, v: 0.5 }, 1), null)
})

test('regionFromAreas: a head-like area is head, other areas are body, no areas is null', async () => {
  const { regionFromAreas } = await lib()
  assert.equal(regionFromAreas(['Head', 'Body'], ['Head']), 'head')
  assert.equal(regionFromAreas(['Head', 'Body'], ['Body']), 'body')
  assert.equal(regionFromAreas(['Head', 'Body'], []), 'body')
  assert.equal(regionFromAreas(['Face'], ['Face']), 'head')
  assert.equal(regionFromAreas([], ['Head']), null)
  assert.equal(regionFromAreas(undefined, ['Head']), null)
  assert.equal(regionFromAreas(['Body'], undefined), 'body')
})
