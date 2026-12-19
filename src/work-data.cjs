// Work Mate's own records: the to-do list, today's goal, and a day-by-day tally of focused time, finished sessions and
// tasks done. Pure logic over a small store (get/update, as settings.cjs offers), so it is easy to test. Only counts are kept:
// never what you typed, which windows were open or what was on screen. Task and goal text is yours and stays on this PC.
const { T } = require('./i18n.cjs')
const MAX_TASKS = 200, MAX_TEXT = 200, KEEP_DAYS = 120
const STREAK_MINUTES = 10 // a day counts toward the streak with this many focused minutes or one finished session

const pad = n => String(n).padStart(2, '0')
const dayKey = at => { const d = new Date(at); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }
const clean = text => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT)
const EMPTY_DAY = { focus: 0, busy: 0, sessions: 0, longest: 0, tasks: 0, breaks: 0 }

const LEVELS = [T('Newcomer'), T('Regular'), T('Steady'), T('Focused'), T('Pro'), T('Expert'), T('Master'), T('Legend')]

// xp: one point per focused minute, five per finished session or task. Levels get further apart (about 30 * n^2 points).
const levelOf = xp => Math.min(LEVELS.length, Math.floor(Math.sqrt(Math.max(0, xp) / 30)) + 1)

// store: { get(key), update(patch) }. now(): the current time in milliseconds.
function createWorkData(store, now = Date.now) {
  const tasks = () => (Array.isArray(store.get('tasks')) ? store.get('tasks') : [])
  const days = () => (store.get('days') && typeof store.get('days') === 'object' ? store.get('days') : {})
  const hours = () => { const h = store.get('hours'); return Array.isArray(h) && h.length === 24 ? h : Array(24).fill(0) }

  function bumpDay(patch, at = now()) {
    const all = { ...days() }
    const key = dayKey(at)
    const day = { ...EMPTY_DAY, ...all[key] }
    for (const [name, amount] of Object.entries(patch)) day[name] = name === 'longest' ? Math.max(day.longest, amount) : day[name] + amount
    all[key] = day
    const keep = Object.keys(all).sort().slice(-KEEP_DAYS)
    store.update({ days: Object.fromEntries(keep.map(k => [k, all[k]])) })
  }

  function streakOf(at = now()) {
    const all = days()
    const counts = key => { const d = all[key]; return !!d && (d.focus >= STREAK_MINUTES || d.sessions > 0) }
    let run = 0
    const cursor = new Date(at)
    if (!counts(dayKey(cursor.getTime()))) cursor.setDate(cursor.getDate() - 1) // today may still be coming
    while (counts(dayKey(cursor.getTime()))) { run++; cursor.setDate(cursor.getDate() - 1) }
    return run
  }

  const xpOf = () => Number(store.get('xp')) || 0

  return {
    tasks,
    addTask(text) {
      const value = clean(text)
      if (!value || tasks().length >= MAX_TASKS) return null
      const task = { id: now().toString(36) + Math.random().toString(36).slice(2, 6), text: value, done: false }
      store.update({ tasks: [...tasks(), task] })
      return task
    },
    // Returns the task, or null. Finishing a task is worth points and counts toward the day; un-ticking takes them back.
    toggleTask(id) {
      const list = tasks()
      const task = list.find(item => item.id === id)
      if (!task) return null
      const done = !task.done
      store.update({ tasks: list.map(item => (item.id === id ? { ...item, done } : item)), xp: Math.max(0, xpOf() + (done ? 5 : -5)) })
      bumpDay({ tasks: done ? 1 : -1 })
      return { ...task, done }
    },
    removeTask(id) {
      const list = tasks()
      if (!list.some(item => item.id === id)) return false
      store.update({ tasks: list.filter(item => item.id !== id) })
      return true
    },
    clearDone() { store.update({ tasks: tasks().filter(item => !item.done) }) },
    // Today's one goal. A goal from an earlier day is not shown any more.
    goal(at = now()) {
      const goal = store.get('goal')
      return goal && goal.day === dayKey(at) ? goal : null
    },
    setGoal(text, at = now()) {
      const value = clean(text)
      store.update({ goal: value ? { day: dayKey(at), text: value, done: false } : null })
      return this.goal(at)
    },
    toggleGoal(at = now()) {
      const goal = this.goal(at)
      if (!goal) return null
      store.update({ goal: { ...goal, done: !goal.done }, xp: Math.max(0, xpOf() + (goal.done ? -10 : 10)) })
      return this.goal(at)
    },
    // A finished focus session of `minutes`.
    addFocus(minutes, at = now()) {
      const m = Math.max(0, Math.round(minutes))
      store.update({ xp: xpOf() + m + 5 })
      bumpDay({ focus: m, sessions: 1, longest: m }, at)
    },
    // One minute of steady work seen by the idle clock (counted only while Work Mate is on).
    addBusy(minutes, at = now()) {
      const h = hours().slice()
      h[new Date(at).getHours()] += minutes
      store.update({ hours: h })
      bumpDay({ busy: minutes }, at)
    },
    addBreak(at = now()) { bumpDay({ breaks: 1 }, at) },
    // Level before and after a change, so the caller can celebrate a level-up.
    level: () => levelOf(xpOf()),
    levelName: () => LEVELS[levelOf(xpOf()) - 1],
    xp: xpOf,
    streak: streakOf,
    // Every kept day, oldest first, as { day, focus, sessions, tasks, busy, breaks } (for the CSV export).
    allDays() { return Object.entries(days()).sort(([a], [b]) => a.localeCompare(b)).map(([day, d]) => ({ day, ...EMPTY_DAY, ...d })) },
    today(at = now()) { return { ...EMPTY_DAY, ...days()[dayKey(at)] } },
    // The last seven days, oldest first, for a small chart.
    week(at = now()) {
      const out = []
      for (let back = 6; back >= 0; back--) {
        const date = new Date(at); date.setDate(date.getDate() - back)
        const day = { ...EMPTY_DAY, ...days()[dayKey(date.getTime())] }
        out.push({ day: dayKey(date.getTime()), weekday: date.getDay(), focus: day.focus, busy: day.busy, sessions: day.sessions, tasks: day.tasks })
      }
      return out
    },
    // The hour of the day with the most steady work, or null with too little to say.
    bestHour() {
      const h = hours()
      const total = h.reduce((a, b) => a + b, 0)
      if (total < 60) return null
      return h.indexOf(Math.max(...h))
    },
    // Everything the panel shows, in one object.
    snapshot(at = now()) {
      return {
        tasks: tasks(), goal: this.goal(at), today: this.today(at), week: this.week(at), streak: streakOf(at), bestHour: this.bestHour(),
        xp: xpOf(), level: levelOf(xpOf()), levelName: LEVELS[levelOf(xpOf()) - 1], nextLevelAt: 30 * levelOf(xpOf()) ** 2,
        weekFocus: this.week(at).reduce((sum, d) => sum + d.focus, 0),
      }
    },
  }
}

module.exports = { createWorkData, dayKey, levelOf, LEVELS, MAX_TASKS, MAX_TEXT, STREAK_MINUTES }
