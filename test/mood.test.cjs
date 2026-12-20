// Tests for src/mood.cjs: reading a mood tag off the front of an AI reply, and the plain-words fallback.
const test = require('node:test')
const assert = require('node:assert/strict')
const { splitMood, moodOf } = require('../src/mood.cjs')

test('a leading mood tag is read and removed, in any case and spacing', () => {
  assert.deepEqual(splitMood('[happy] Great job!'), { text: 'Great job!', mood: 'happy' })
  assert.deepEqual(splitMood('  [ Calm ]Take a breath.'), { text: 'Take a breath.', mood: 'calm' })
  assert.deepEqual(splitMood('[SURPRISED]\nWow.'), { text: 'Wow.', mood: 'surprised' })
  assert.equal(splitMood('[neutral] Ok.').mood, 'neutral')
})
test('an unknown tag is left in the text, and a missing tag falls back to the words', () => {
  assert.equal(splitMood('[angry] No.').text, '[angry] No.')
  assert.equal(splitMood('Congratulations, nice work').mood, 'happy')
  assert.equal(splitMood('Sorry, take it easy today').mood, 'calm')
  assert.equal(splitMood('Wow, no way?!').mood, 'surprised')
  assert.equal(splitMood('The file is in the folder.').mood, null)
  assert.equal(moodOf(undefined), null)
})
