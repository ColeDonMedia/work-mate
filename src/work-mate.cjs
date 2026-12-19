// Work Mate: the character keeps you company while you work. It notices when you have been away from the keyboard and mouse,
// says hello when you are back, and suggests a break after a long stretch of work. Pure functions and one small state
// machine: the main process owns the clock and the settings, the character window owns the bubble and the animation.
//
// "Away" is the number of seconds since the last key press or mouse move, as Windows reports it (Electron's
// powerMonitor.getSystemIdleTime). Nothing is hooked or recorded: no keys, no window titles, no screen contents.
const { t, T } = require('./i18n.cjs')

const IDLE_CHOICES = [0, 3, 5, 10, 15] // minutes without input before the character checks in; 0 is off
const BREAK_CHOICES = [0, 25, 30, 45, 60, 90] // minutes of steady work (25 is a Pomodoro-style stretch) before it suggests a break; 0 is off
const DEFAULT_WORK_MATE = { on: false, idle: 5, breaks: 45, voice: false, dnd: false }
const TICK_MS = 5000 // how often the main process asks for the idle time
const BREAK_RESET_SECONDS = 5 * 60 // being away this long counts as a break, so the work stretch starts again
const WELCOME_BACK_SECONDS = 10 * 60 // after this long away (a lock or a sleep too) it says welcome back even if it never checked in
const DOZE_FACTOR = 2 // it dozes off after twice the check-in time
const LULL_SECONDS = 45 // a pause this long in the typing and mouse use ends a run of focused work
const CHEER_MINUTES = [10, 20, 35] // minutes of focused work in a row that earn a cheer; each one is a little bigger
const GAP_SECONDS = 30 // ticks this far apart mean the computer was asleep or locked, which counts as being away

// Anything that is not one of the offered values falls back to the default, so a damaged settings file does no harm.
function normalizeWorkMate(value) {
  const given = value && typeof value === 'object' ? value : {}
  return {
    on: typeof given.on === 'boolean' ? given.on : DEFAULT_WORK_MATE.on,
    idle: IDLE_CHOICES.includes(given.idle) ? given.idle : DEFAULT_WORK_MATE.idle,
    breaks: BREAK_CHOICES.includes(given.breaks) ? given.breaks : DEFAULT_WORK_MATE.breaks,
    voice: typeof given.voice === 'boolean' ? given.voice : DEFAULT_WORK_MATE.voice,
    dnd: typeof given.dnd === 'boolean' ? given.dnd : DEFAULT_WORK_MATE.dnd, // do not disturb: no comments, no chimes, dimmed
  }
}

// What the character says. Several lines for each moment, so it does not repeat itself word for word.
const LINES = {
  hello: [T("Work Mate is on. I'll keep you company and remind you to take breaks.")],
  idle: [T("Still there? Come back to it when you're ready."), T('Hey, did you wander off? Your work is waiting!')],
  back: [T('Welcome back! Ready to dive in again?'), T("Good to see you again. Let's pick up where you left off.")],
  cheer1: [T('Nice focus! Ten minutes of steady work. Keep it going!')],
  cheer2: [T("You're on a roll! Twenty minutes without a stop. Amazing!")],
  cheer3: [T('Wow, what a streak! You are unstoppable today!')],
  break: [T("You've been at it for a while. Stand up, stretch and rest your eyes!"), T('Time for a short break. Drink some water and look away from the screen.'), T('Break time! Roll your shoulders, take a few deep breaths and sip some water.')],
  focusStart: [T('Focus time. I will stay quiet until it is done.')],
  focusDone: [T('Session done! Take a short break: stretch and breathe.')],
  focusDoneLong: [T('Four rounds done! Take a long break. You earned it.')],
  breakDone: [T('Break over. Ready for another round?')],
  water: [T('Water time! Take a few sips.')],
  stand: [T('Stand up and stretch for a minute.')],
  eyes: [T('Rest your eyes: look at something far away for 20 seconds.')],
  meeting: [T('Meeting in {n} minutes: {title}'), T('Heads up: {title} starts in {n} minutes.')],
  weekly: [T('Last 7 days: {focus} min focused, {tasks} tasks done. Best day: {best}.')],
  weekGoal: [T('Weekly goal reached: {focus} minutes of focus! Great week!')],
  goalAsk: [T("Good morning! What is the one thing you want to get done today?")],
  goalDone: [T("You finished today's goal! Fantastic!")],
  taskDone: [T('Task done! One step closer.'), T('Nice, that one is checked off!')],
  levelUp: [T('Level up! You are now level {level}: {name}.')],
  streak: [T('{n} days in a row of focused work. Keep the streak alive!')],
  recap: [T('Today: {focus} min focused, {tasks} tasks done, {sessions} sessions. Well done!')],
  moodMorning: [T('Good morning! Fresh start today.')],
  moodLunch: [T('Lunch time? A proper break helps you focus later.')],
  moodLate: [T("It is getting late. Maybe wrap up soon and get some rest.")],
}

// The line for a moment, in the app's language, or null when the moment has no words (dozing off is a face and a "Zzz").
function workMateLine(kind, random = Math.random, params = undefined) {
  const lines = LINES[kind]
  return lines ? t(lines[Math.floor(random() * lines.length) % lines.length], params) : null
}

// The state machine. `tick(idleSeconds, now, settings)` is called every TICK_MS and returns the moments to react to, in
// order: 'idle' (no input for the check-in time), 'doze' (twice that), 'back' (input again after being away), 'break'
// (a long stretch of work), 'cheer1' to 'cheer3' (steady, busy work with no long pause). `settings` is { idle, breaks } in minutes. `now` is in milliseconds.
function createWorkMate(now = Date.now()) {
  let away = false // the check-in was made and the person has not come back yet
  let dozing = false
  let peak = 0 // the longest idle time seen since the last input
  let stretchStart = now // when the current stretch of work began
  let lastTick = now
  let focusStart = null // when the current run of busy work began (no pause of LULL_SECONDS or more)
  let cheers = 0 // how many cheers this run has had
  return {
    tick(idleSeconds, at, settings) {
      const events = []
      const gap = (at - lastTick) / 1000
      lastTick = at
      if (idleSeconds >= LULL_SECONDS || gap > GAP_SECONDS) { focusStart = null; cheers = 0 } else if (focusStart === null) focusStart = at
      // The idle time only ever grows while nobody touches anything, so a drop means there was input: the away spell is over.
      if (idleSeconds < peak || gap > GAP_SECONDS) {
        const awaySeconds = Math.max(peak, gap > GAP_SECONDS ? gap : 0)
        if (awaySeconds >= BREAK_RESET_SECONDS) stretchStart = at - idleSeconds * 1000
        // With the check-in switched off the character stays quiet about absences too.
        if (settings.idle > 0 && (away || awaySeconds >= WELCOME_BACK_SECONDS)) events.push('back')
        away = false
        dozing = false
        peak = idleSeconds
      } else {
        peak = Math.max(peak, idleSeconds)
      }
      const checkIn = settings.idle * 60
      if (checkIn > 0 && idleSeconds >= checkIn && !away) {
        away = true
        events.push('idle')
      }
      if (checkIn > 0 && away && !dozing && idleSeconds >= checkIn * DOZE_FACTOR) {
        dozing = true
        events.push('doze')
      }
      if (settings.breaks > 0 && !away && at - stretchStart >= settings.breaks * 60000) {
        stretchStart = at
        events.push('break')
        focusStart = at // the stretch starts again after the reminder, and so does the run of cheers
        cheers = 0
      }
      // Busy work in a row earns a cheer, unless the character is away or has just suggested a break.
      if (focusStart !== null && !away && !events.includes('break') && cheers < CHEER_MINUTES.length && at - focusStart >= CHEER_MINUTES[cheers] * 60000) {
        cheers++
        events.push('cheer' + cheers)
      }
      return events
    },
  }
}

// The "Work Mate" submenu, the same in the right-click menu and the tray. `set(patch)` changes one or more settings.
function workMateMenu(value, set, open = null) {
  const mate = normalizeWorkMate(value)
  const choices = (values, current, key) => values.map(minutes => ({
    label: minutes ? t('{n} min', { n: minutes }) : t('Off'), type: 'radio', checked: minutes === current, click: () => set({ [key]: minutes }),
  }))
  return [
    ...(open ? [{ label: t('Open Work Mate panel…'), click: () => open() }, { label: t('Add a task…'), click: () => open('todo') }, { label: t('Ask Work Mate…'), click: () => open('connect') }, { type: 'separator' }] : []),
    { label: t('Work Mate is on'), type: 'checkbox', checked: mate.on, click: () => set({ on: !mate.on }) },
    { type: 'separator' },
    { label: t('Idle check-in'), submenu: choices(IDLE_CHOICES, mate.idle, 'idle') },
    { label: t('Break reminder'), submenu: choices(BREAK_CHOICES, mate.breaks, 'breaks') },
    { label: t('Speak aloud'), type: 'checkbox', checked: mate.voice, click: () => set({ voice: !mate.voice }) },
    { label: t('Do not disturb'), type: 'checkbox', checked: mate.dnd, click: () => set({ dnd: !mate.dnd }) },
  ]
}

module.exports = {
  IDLE_CHOICES, BREAK_CHOICES, DEFAULT_WORK_MATE, TICK_MS, BREAK_RESET_SECONDS, WELCOME_BACK_SECONDS, DOZE_FACTOR, LULL_SECONDS, CHEER_MINUTES,
  normalizeWorkMate, workMateLine, createWorkMate, workMateMenu,
}
