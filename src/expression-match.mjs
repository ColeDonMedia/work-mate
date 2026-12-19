// Picks the face that fits a mood (happy, calm, surprised) from the names a model actually has. VRM models use standard
// names; Live2D models name faces however their author liked ("exp_smile", "f03", Japanese words), so match on name parts
// and return null when nothing fits rather than guess.
const WORDS = {
  happy: ['happy', 'joy', 'fun', 'smile', 'laugh', 'grin', 'delight', 'cheer', 'warai', 'egao', 'love', 'heart', '笑', '嬉', '喜', '楽'],
  calm: ['relax', 'calm', 'sad', 'sorrow', 'sleep', 'tired', 'sigh', 'shy', 'gentle', 'peace', 'content', '悲', '哀', '眠', '照'],
  surprised: ['surprise', 'shock', 'astonish', 'amaze', 'odoroki', 'wow', 'gasp', '驚'],
}

const squash = name => String(name).toLowerCase().replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff]+/g, '')

// The best face for a mood, or null. Earlier words in the list win; an exact name beats a name that merely contains the word.
export function pickExpression(mood, names) {
  const words = WORDS[mood]
  if (!words || !Array.isArray(names)) return null
  const pool = names.filter(name => typeof name === 'string' && name).map(name => ({ name, key: squash(name) }))
  for (const word of words) {
    const exact = pool.find(entry => entry.key === word)
    if (exact) return exact.name
  }
  for (const word of words) {
    const part = pool.find(entry => entry.key.includes(word))
    if (part) return part.name
  }
  return null
}

// One frame of a face fading toward its goal: closes a share of the gap each frame and lands exactly when it is close.
export function easeToward(now, goal, seconds, rate) {
  const step = Math.min(1, Math.max(0, seconds * rate))
  return Math.abs(goal - now) < 0.01 ? goal : now + (goal - now) * step
}
