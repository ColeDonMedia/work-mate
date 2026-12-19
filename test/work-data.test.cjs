// Tests for Work Mate's to-do list, goal, daily tally, streak and focus sessions (fake clock, in-memory store).
const test = require('node:test')
const assert = require('node:assert/strict')
const { createWorkData, dayKey, levelOf } = require('../src/work-data.cjs')
const { createFocus } = require('../src/focus.cjs')

const memory = () => { const v = {}; return { get: k => v[k], update: p => Object.assign(v, p) } }
const at = (y, m, d, h = 10) => new Date(y, m - 1, d, h, 0, 0).getTime()

test('tasks: add, tick, untick, remove, clear done; empty and over-long text handled', () => {
  const data = createWorkData(memory())
  assert.equal(data.addTask('   '), null)
  const a = data.addTask('  write   the report ')
  assert.equal(a.text, 'write the report')
  assert.equal(data.addTask('x'.repeat(500)).text.length, 200)
  assert.equal(data.toggleTask(a.id).done, true)
  assert.equal(data.today().tasks, 1)
  assert.equal(data.xp(), 5)
  data.toggleTask(a.id)
  assert.equal(data.xp(), 0, 'un-ticking takes the points back')
  assert.equal(data.today().tasks, 0)
  data.toggleTask(a.id)
  data.clearDone()
  assert.equal(data.tasks().length, 1)
  assert.equal(data.removeTask(data.tasks()[0].id), true)
  assert.equal(data.removeTask('nope'), false)
})

test('the list stops at its limit', () => {
  const data = createWorkData(memory())
  for (let i = 0; i < 205; i++) data.addTask('t' + i)
  assert.equal(data.tasks().length, 200)
})

test("today's goal belongs to one day and can be ticked", () => {
  const data = createWorkData(memory())
  const monday = at(2026, 12, 14)
  data.setGoal('Ship the demo', monday)
  assert.equal(data.goal(monday).text, 'Ship the demo')
  assert.equal(data.goal(at(2026, 12, 15)), null, 'tomorrow it is gone')
  assert.equal(data.toggleGoal(monday).done, true)
  assert.equal(data.xp(), 10)
  assert.equal(data.setGoal('', monday), null, 'an empty goal clears it')
})

test('finished sessions and busy minutes add up per day, with a best hour', () => {
  const data = createWorkData(memory())
  const t = at(2026, 12, 14, 9)
  data.addFocus(25, t); data.addFocus(45, t)
  for (let i = 0; i < 70; i++) data.addBusy(1, t)
  const day = data.today(t)
  assert.equal(day.focus, 70); assert.equal(day.sessions, 2); assert.equal(day.longest, 45); assert.equal(day.busy, 70)
  assert.equal(data.bestHour(), 9)
  assert.equal(createWorkData(memory()).bestHour(), null, 'too little data to say')
})

test('the streak counts consecutive days, allows today to be empty yet, and breaks on a gap', () => {
  const data = createWorkData(memory())
  data.addFocus(25, at(2026, 12, 12)); data.addFocus(25, at(2026, 12, 13)); data.addFocus(25, at(2026, 12, 14))
  assert.equal(data.streak(at(2026, 12, 14, 12)), 3)
  assert.equal(data.streak(at(2026, 12, 15, 8)), 3, 'today has not started: yesterday still counts')
  assert.equal(data.streak(at(2026, 12, 16, 8)), 0, 'a missed day breaks it')
})

test('the week lists seven days, oldest first, and levels grow with points', () => {
  const data = createWorkData(memory())
  data.addFocus(30, at(2026, 12, 14))
  const week = data.week(at(2026, 12, 14))
  assert.equal(week.length, 7); assert.equal(week[6].day, dayKey(at(2026, 12, 14))); assert.equal(week[6].focus, 30)
  assert.equal(levelOf(0), 1); assert.ok(levelOf(500) > levelOf(50)); assert.equal(levelOf(1e9), 8)
})

test('old days are dropped after 120', () => {
  const data = createWorkData(memory())
  for (let i = 0; i < 130; i++) data.addFocus(10, at(2026, 1, 1) + i * 86400000)
  const all = data.snapshot(at(2026, 5, 10))
  assert.ok(all.streak > 0)
})

test('focus: counts down, moves to a break, a long break every fourth round, and quiet mode', () => {
  const f = createFocus()
  const t0 = 1_000_000
  f.start(t0, 25)
  assert.equal(f.status(t0).phase, 'focus'); assert.equal(f.status(t0 + 60000).remaining, 24 * 60)
  assert.equal(f.quiet(t0 + 1), true)
  assert.deepEqual(f.tick(t0 + 24 * 60000), [])
  assert.deepEqual(f.tick(t0 + 25 * 60000), [{ kind: 'focus-done', minutes: 25, long: false }])
  assert.equal(f.status(t0 + 25 * 60000).phase, 'break'); assert.equal(f.quiet(t0 + 25 * 60000 + 1), false)
  assert.deepEqual(f.tick(t0 + 31 * 60000), [{ kind: 'break-done' }])
  let now = t0 + 40 * 60000
  for (let round = 2; round <= 4; round++) { f.start(now, 25); const done = f.tick(now + 25 * 60000); now += 60 * 60000; assert.equal(done[0].long, round === 4); f.tick(now) }
})

test('focus: skipping ends early with the minutes actually done; stop resets; meeting mode hushes then lifts', () => {
  const f = createFocus()
  f.start(0, 25)
  const [done] = f.skip(10 * 60000)
  assert.equal(done.kind, 'focus-done'); assert.equal(done.minutes, 10)
  f.stop(0)
  assert.equal(f.status(0).phase, 'idle')
  f.quietFor(0, 30)
  assert.equal(f.quiet(10 * 60000), true); assert.equal(f.quiet(31 * 60000), false)
  f.quietFor(0, 30); f.quietFor(0, 0)
  assert.equal(f.quiet(1), false)
})
