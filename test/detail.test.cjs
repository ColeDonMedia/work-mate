// Tests for the model detail levels (detail.cjs).
const test = require('node:test')
const assert = require('node:assert/strict')
const { DETAIL_ORDER, DETAIL_LABELS, DETAIL_LEVELS, normalizeDetail, detailSettings } = require('../src/detail.cjs')

test('levels go from most to least detail and each has a label', () => {
  assert.deepEqual(DETAIL_ORDER, ['full', 'medium', 'light'])
  for (const level of DETAIL_ORDER) assert.equal(typeof DETAIL_LABELS[level], 'string')
  assert.ok(DETAIL_LEVELS.full.triangleRatio > DETAIL_LEVELS.medium.triangleRatio)
  assert.ok(DETAIL_LEVELS.medium.triangleRatio > DETAIL_LEVELS.light.triangleRatio)
  assert.equal(DETAIL_LEVELS.full.triangleRatio, 1)
})

test('anything unknown becomes full detail', () => {
  for (const value of [undefined, null, 'ultra', '', 3, 'constructor', '__proto__', {}]) assert.equal(normalizeDetail(value), 'full')
  assert.deepEqual(detailSettings('light'), { detail: 'light', triangleRatio: 0.25 })
  assert.equal(detailSettings('nope').detail, 'full')
})
