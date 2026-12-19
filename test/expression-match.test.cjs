// Tests for the mood-to-face matcher (src/expression-match.mjs).
const test = require('node:test')
const assert = require('node:assert')

test('picks faces by mood from VRM and Live2D style names', async () => {
  const { pickExpression } = await import('../src/expression-match.mjs')
  assert.equal(pickExpression('happy', ['angry', 'happy', 'sad']), 'happy')
  assert.equal(pickExpression('happy', ['exp_01_Smile', 'exp_02_cry']), 'exp_01_Smile')
  assert.equal(pickExpression('happy', ['笑顔', '怒り']), '笑顔')
  assert.equal(pickExpression('calm', ['angry', 'relaxed']), 'relaxed')
  assert.equal(pickExpression('calm', ['happy', 'sorrow']), 'sorrow')
  assert.equal(pickExpression('surprised', ['Surprised', 'happy']), 'Surprised')
  assert.equal(pickExpression('happy', ['f01', 'f02', 'f03']), null)
  assert.equal(pickExpression('happy', []), null)
  assert.equal(pickExpression('nope', ['happy']), null)
  assert.equal(pickExpression('happy', undefined), null)
})

test('a face fades toward its goal and lands exactly on it', async () => {
  const { easeToward } = await import('../src/expression-match.mjs')
  const first = easeToward(0, 1, 1 / 30, 7)
  assert.ok(first > 0 && first < 0.3, 'moves a little in one frame, not all at once')
  let value = 0
  for (let i = 0; i < 90; i++) value = easeToward(value, 1, 1 / 30, 7)
  assert.equal(value, 1)
  value = 1
  for (let i = 0; i < 90; i++) value = easeToward(value, 0, 1 / 30, 7)
  assert.equal(value, 0)
  assert.equal(easeToward(0.3, 0.7, 1, 100), 0.7, 'a long frame never overshoots')
})
