// Mood: works out how a reply feels so the character can show a matching face. The AI is asked to start its reply with a
// tag like [happy]; when it does not (small local models often forget), a few plain words and marks decide instead.
// Pure functions, no network. A mood of null means "no opinion": the character keeps its usual happy nod.
const TAG_INSTRUCTION = 'Begin your reply with one mood tag in square brackets: [happy], [calm], [surprised] or [neutral], then the reply itself.'
const TAG = /^\s*\[\s*(happy|calm|surprised|neutral)\s*\]\s*/i

// A guess from the words alone: 'surprised', 'calm', 'happy' or null.
function moodOf(text) {
  const s = String(text ?? '')
  if (/[?!]{2,}|!\?|\b(wow|whoa|no way|incredible|unbelievable|surprising)\b/i.test(s)) return 'surprised'
  if (/\b(sorry|sad|tired|rest|sleep|breathe|relax|gentle|unfortunately|take it easy|slow down)\b/i.test(s)) return 'calm'
  if (/!|\b(great|glad|happy|congrats|congratulations|nice|well done|awesome|love|yay|good job|proud)\b/i.test(s)) return 'happy'
  return null
}

// Splits a reply into its words and its mood: the tag when there is one (and it is removed), else a guess.
function splitMood(text) {
  const raw = String(text ?? '').trim()
  const tag = TAG.exec(raw)
  if (tag) return { text: raw.slice(tag[0].length).trim(), mood: tag[1].toLowerCase() }
  return { text: raw, mood: moodOf(raw) }
}

module.exports = { TAG_INSTRUCTION, moodOf, splitMood }
