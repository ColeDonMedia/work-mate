// Settings for dances (the user's own animation clips), the same for every character window.
//   speed  how fast a clip plays, from half speed to double
//   mode   single: the chosen clip repeats; order and shuffle: play the user's clips one after another
//   loops  how many times each clip plays before the next one starts (order and shuffle only)
//   music  play the sound file that sits next to a clip, when there is one
const { t, T } = require('./i18n.cjs')
const DANCE_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2]
const DANCE_SPEED_LABELS = { 0.5: '0.5×', 0.75: '0.75×', 1: T('Normal (1×)'), 1.25: '1.25×', 1.5: '1.5×', 2: '2×' }
const DANCE_MODES = ['single', 'order', 'shuffle']
const DANCE_MODE_LABELS = { single: T('Repeat one clip'), order: T('Play clips in order'), shuffle: T('Shuffle clips') }
const DANCE_LOOPS = [1, 2, 3, 5, 10]
const DANCE_LOOP_LABELS = { 1: T('1 loop'), 2: T('2 loops'), 3: T('3 loops'), 5: T('5 loops'), 10: T('10 loops') }
const DEFAULT_DANCE = { speed: 1, mode: 'single', loops: 1, music: true }

// Anything that is not one of the offered values falls back to the default, so a damaged settings file does no harm.
function normalizeDance(value) {
  const given = value && typeof value === 'object' ? value : {}
  return {
    speed: DANCE_SPEEDS.includes(given.speed) ? given.speed : DEFAULT_DANCE.speed,
    mode: DANCE_MODES.includes(given.mode) ? given.mode : DEFAULT_DANCE.mode,
    loops: DANCE_LOOPS.includes(given.loops) ? given.loops : DEFAULT_DANCE.loops,
    music: typeof given.music === 'boolean' ? given.music : DEFAULT_DANCE.music,
  }
}

// The "Dance" submenu, the same in the right-click menu and the tray. `set(patch)` changes one or more settings.
function danceMenu(value, set) {
  const dance = normalizeDance(value)
  const radios = (values, labels, current, key) => values.map(item => ({
    label: t(labels[item]), type: 'radio', checked: item === current, click: () => set({ [key]: item }),
  }))
  return [
    { label: t('Speed'), submenu: radios(DANCE_SPEEDS, DANCE_SPEED_LABELS, dance.speed, 'speed') },
    { label: t('Playlist'), submenu: radios(DANCE_MODES, DANCE_MODE_LABELS, dance.mode, 'mode') },
    { label: t('Loops per clip'), enabled: dance.mode !== 'single', submenu: radios(DANCE_LOOPS, DANCE_LOOP_LABELS, dance.loops, 'loops') },
    { label: t('Dance music'), type: 'checkbox', checked: dance.music, click: () => set({ music: !dance.music }) },
  ]
}

module.exports = {
  DANCE_SPEEDS, DANCE_SPEED_LABELS, DANCE_MODES, DANCE_MODE_LABELS, DANCE_LOOPS, DANCE_LOOP_LABELS, DEFAULT_DANCE,
  normalizeDance, danceMenu,
}
