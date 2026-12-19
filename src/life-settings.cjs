// Settings for idle life, the same for every character window.
//   lifelike    blink and look around (on by default)
//   idleMoves   play a random animation from the user's own clips every few minutes (off by default)
const { T } = require('./i18n.cjs')
const DEFAULT_LIFELIKE = true
const IDLE_MOVES = [0, 2, 5, 10] // minutes between moves; 0 is off
const IDLE_MOVE_LABELS = { 0: T('Off'), 2: T('Every 2 minutes'), 5: T('Every 5 minutes'), 10: T('Every 10 minutes') }

// Only a real boolean counts, so a damaged settings file falls back to the default.
const normalizeLifelike = value => (typeof value === 'boolean' ? value : DEFAULT_LIFELIKE)
const normalizeIdleMoves = value => (IDLE_MOVES.includes(value) ? value : 0)

module.exports = { DEFAULT_LIFELIKE, IDLE_MOVES, IDLE_MOVE_LABELS, normalizeLifelike, normalizeIdleMoves }
