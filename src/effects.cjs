// Drifting effects drawn over a character (snow, hearts and so on): which ones exist, and where each piece is at a
// given moment. A piece's place depends only on its number and the time, so nothing has to be remembered between
// frames and it can be tested without a screen. Places are fractions of the layer: 0,0 top left, 1,1 bottom right.
const EFFECTS = ['none', 'sparkles', 'hearts', 'snow', 'petals', 'fireflies']
const COUNTS = { none: 0, sparkles: 16, hearts: 10, snow: 40, petals: 18, fireflies: 12 }

const normalizeEffect = value => (EFFECTS.includes(value) ? value : null)

// A repeatable "random" number from 0 to 1 for a piece and one of its properties.
const chance = (index, salt) => {
  const x = Math.sin(index * 127.1 + salt * 311.7) * 43758.5453
  return x - Math.floor(x)
}
const frac = x => x - Math.floor(x)
// Steps of the golden ratio: however few pieces there are, they cover the width instead of bunching on one side.
const across = (index, shift) => frac(shift + index * 0.618034)

// size is in CSS pixels, angle in radians.
function particle(kind, index, seconds) {
  const r = salt => chance(index, salt)
  const turn = Math.PI * 2
  if (kind === 'sparkles') {
    const beat = seconds / (1.4 + r(1) * 1.6) + r(2)
    const cycle = Math.floor(beat) // each twinkle happens somewhere new
    return { x: chance(index, 10 + cycle), y: chance(index, 20 + cycle), size: 5 + r(3) * 7, alpha: Math.sin(frac(beat) * Math.PI) ** 2, angle: 0 }
  }
  if (kind === 'fireflies') {
    return {
      x: 0.1 + across(index, 0.3) * 0.8 + 0.08 * Math.sin(seconds * (0.3 + r(2) * 0.4) + r(3) * turn),
      y: 0.15 + r(4) * 0.75 + 0.06 * Math.sin(seconds * (0.4 + r(5) * 0.4) + r(6) * turn),
      size: 6 + r(7) * 5, alpha: 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(seconds * (1 + r(8)) + r(9) * turn)), angle: 0,
    }
  }
  // The rest travel the whole height and start again, faded out at both ends so the restart is not seen.
  const rising = kind === 'hearts'
  const pace = { hearts: 0.06, snow: 0.05, petals: 0.07 }[kind] * (0.7 + r(1) * 0.6)
  const along = frac(r(2) + seconds * pace)
  const sway = Math.sin(seconds * (0.6 + r(3)) + r(4) * turn)
  return {
    x: 0.04 + across(index, 0.1) * 0.92 + sway * (kind === 'petals' ? 0.06 : 0.025),
    y: rising ? 1.05 - along * 1.1 : -0.05 + along * 1.1,
    size: kind === 'snow' ? 1.5 + r(6) * 3 : 5 + r(6) * 5,
    alpha: Math.min(1, Math.min(along, 1 - along) * 8),
    angle: kind === 'snow' ? 0 : kind === 'hearts' ? sway * 0.25 : seconds * (0.5 + r(7)) + r(8) * turn,
  }
}

module.exports = { EFFECTS, COUNTS, normalizeEffect, particle }
