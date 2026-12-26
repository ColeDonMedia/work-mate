// Tests for src/part-choices.cjs: remembering which pieces of each model are hidden.
const test = require('node:test')
const assert = require('node:assert')
const { readParts, writeParts, moveParts, MAX_MODELS } = require('../src/part-choices.cjs')

test('never chosen is null; showing everything is an empty list', () => {
  assert.strictEqual(readParts(undefined, 'a.vrm'), null)
  assert.strictEqual(readParts({}, 'constructor'), null)
  assert.deepStrictEqual(readParts(writeParts({}, 'a.vrm', []), 'a.vrm'), [])
})

test('a choice is cleaned, capped and kept per model', () => {
  let stored = writeParts({}, 'a.vrm', ['Hat#1', 'Hat#1', 7, 'x'.repeat(500)])
  stored = writeParts(stored, 'b.vrm', ['Shoe#1'])
  assert.deepStrictEqual(readParts(stored, 'a.vrm'), ['Hat#1'])
  assert.deepStrictEqual(readParts(stored, 'b.vrm'), ['Shoe#1'])
  assert.strictEqual(writeParts(stored, 'a.vrm', 'all'), stored)
})

test('the oldest models are forgotten past the limit', () => {
  let stored = {}
  for (let i = 0; i <= MAX_MODELS; i++) stored = writeParts(stored, `${i}.vrm`, ['Hat#1'])
  assert.strictEqual(Object.keys(stored).length, MAX_MODELS)
  assert.strictEqual(readParts(stored, '0.vrm'), null)
})

test('a choice moves with its model', () => {
  const moved = moveParts({ 'old/a.vrm': ['Hat#1'] }, path => path.replace('old/', 'new/'))
  assert.deepStrictEqual(readParts(moved, 'new/a.vrm'), ['Hat#1'])
})

test('null forgets a model choice, so its own defaults apply again', () => {
  const stored = writeParts(writeParts({}, 'a.vrm', []), 'b.vrm', ['Hat#1'])
  const cleared = writeParts(stored, 'a.vrm', null)
  assert.equal(readParts(cleared, 'a.vrm'), null)
  assert.deepEqual(readParts(cleared, 'b.vrm'), ['Hat#1'])
})
