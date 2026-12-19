// Tests for src/work-mate.cjs: the saved settings, the lines it says, the menu and the idle/break state machine
// (driven with a fake clock, so nothing here waits or touches Windows).
const test = require('node:test')
const assert = require('node:assert/strict')
const mate = require('../src/work-mate.cjs')

const MIN = 60000
const settings = (idle = 5, breaks = 45) => ({ idle, breaks })
// Runs the machine with one reading per tick and returns the events with the minute each came at.
function run(readings, config = settings(), tickMs = mate.TICK_MS, start = 0) {
  const machine = mate.createWorkMate(start)
  const out = []
  readings.forEach((idle, index) => {
    const now = start + (index + 1) * tickMs
    for (const event of machine.tick(idle, now, config)) out.push([event, Math.round(now / MIN * 10) / 10])
  })
  return out
}
// Idle readings for `minutes` of nobody touching anything, then input again.
const idleFor = (minutes, tickMs = mate.TICK_MS) => Array.from({ length: Math.round(minutes * MIN / tickMs) }, (_, i) => (i + 1) * tickMs / 1000)
const busyFor = (minutes, tickMs = mate.TICK_MS) => Array.from({ length: Math.round(minutes * MIN / tickMs) }, () => 0)

test('normalizeWorkMate keeps only offered values and falls back to the defaults', () => {
  assert.deepEqual(mate.normalizeWorkMate(undefined), { on: false, idle: 5, breaks: 45, voice: false, dnd: false })
  assert.deepEqual(mate.normalizeWorkMate({ on: true, idle: 10, breaks: 0, voice: true, dnd: true }), { on: true, idle: 10, breaks: 0, voice: true, dnd: true })
  assert.deepEqual(mate.normalizeWorkMate({ on: 'yes', idle: 7, breaks: -1, voice: 1 }), { on: false, idle: 5, breaks: 45, voice: false, dnd: false })
  for (const bad of [null, 5, 'x', [], true]) assert.deepEqual(mate.normalizeWorkMate(bad), mate.DEFAULT_WORK_MATE)
})

test('every moment that has words has several or at least one line, and dozing has none', () => {
  for (const kind of ['hello', 'idle', 'back', 'break']) {
    assert.ok(mate.workMateLine(kind, () => 0).length > 10, kind)
    assert.ok(mate.workMateLine(kind, () => 0.999).length > 10, kind)
  }
  assert.equal(mate.workMateLine('doze'), null)
  assert.equal(mate.workMateLine('nonsense'), null)
  assert.notEqual(mate.workMateLine('idle', () => 0), mate.workMateLine('idle', () => 0.99), 'lines vary')
})

test('after the check-in time without input it checks in once, then dozes at twice that', () => {
  const events = run(idleFor(12), settings(5, 0))
  assert.deepEqual(events.map(e => e[0]), ['idle', 'doze'])
  assert.ok(events[0][1] >= 5 && events[0][1] < 5.2, 'check-in at five minutes')
  assert.ok(events[1][1] >= 10 && events[1][1] < 10.2, 'doze at ten')
})

test('coming back after a check-in says welcome back once, and a short pause says nothing', () => {
  const events = run([...idleFor(6), 0, 1, 2, 0, 0], settings(5, 0))
  assert.deepEqual(events.map(e => e[0]), ['idle', 'back'])
  assert.deepEqual(run([...idleFor(2), 0, 0, 0], settings(5, 0)), [], 'two minutes away is not worth a word')
})

test('a check-in time of 0 turns idle talk off', () => {
  assert.deepEqual(run([...idleFor(20), 0], settings(0, 0)), [])
})

test('a break is suggested after a long stretch of work and again after the next stretch', () => {
  const events = run(busyFor(100), settings(0, 45)).filter(e => !e[0].startsWith('cheer')) // cheers have their own test
  assert.deepEqual(events.map(e => e[0]), ['break', 'break'])
  assert.ok(Math.abs(events[0][1] - 45) < 0.2 && Math.abs(events[1][1] - 90) < 0.2)
})

test('being away for a while counts as the break and the work stretch starts again', () => {
  // 30 minutes of work, 6 minutes away, then 30 more: never 45 in a row, so no break is called for.
  const events = run([...busyFor(30), ...idleFor(6), ...busyFor(30)], settings(0, 45))
  assert.deepEqual(events.filter(e => e[0] === 'break'), [])
  // 30 minutes of work and a 3 minute pause is not a break: the 45 minutes still come.
  const short = run([...busyFor(30), ...idleFor(3), ...busyFor(20)], settings(0, 45))
  assert.equal(short.filter(e => e[0] === 'break').length, 1)
})

test('it does not suggest a break while the person is away', () => {
  assert.deepEqual(run(idleFor(60), settings(5, 30)).filter(e => e[0] === 'break'), [])
})

test('a long gap between ticks (sleep or a locked screen) is welcomed back and resets the work stretch', () => {
  const machine = mate.createWorkMate(0)
  assert.deepEqual(machine.tick(0, 5000, settings(5, 45)), [])
  // The computer slept for 40 minutes; the first reading afterwards is fresh input.
  assert.deepEqual(machine.tick(1, 5000 + 40 * MIN, settings(5, 45)), ['back'])
  // The work stretch began again at wake-up, so there is no break due right after.
  assert.deepEqual(machine.tick(0, 5000 + 41 * MIN, settings(5, 45)), [])
})

test('a short gap between ticks is not mistaken for sleep', () => {
  const machine = mate.createWorkMate(0)
  assert.deepEqual(machine.tick(0, 5000, settings()), [])
  assert.deepEqual(machine.tick(0, 5000 + 20000, settings()), [])
})

test('the menu shows the saved choices and each entry changes one setting', () => {
  const calls = []
  const menu = mate.workMateMenu({ on: false, idle: 3, breaks: 90 }, patch => calls.push(patch))
  assert.equal(menu[0].label, 'Work Mate is on')
  assert.equal(menu[0].checked, false)
  const idle = menu.find(i => i.label === 'Idle check-in').submenu
  const breaks = menu.find(i => i.label === 'Break reminder').submenu
  assert.deepEqual(idle.map(i => i.label), ['Off', '3 min', '5 min', '10 min', '15 min'])
  assert.deepEqual(idle.filter(i => i.checked).map(i => i.label), ['3 min'])
  assert.deepEqual(breaks.filter(i => i.checked).map(i => i.label), ['90 min'])
  menu[0].click()
  idle[3].click()
  breaks[0].click()
  menu.find(i => i.label === 'Speak aloud').click()
  assert.deepEqual(calls, [{ on: true }, { idle: 10 }, { breaks: 0 }, { voice: true }])
  assert.ok(breaks.some(i => i.label === '25 min'), 'a 25 minute stretch is offered')
})

test('steady busy work earns three growing cheers, then a break reminder, and nothing while idle', () => {
  const events = run(busyFor(50), settings(5, 45))
  assert.deepEqual(events.map(e => e[0]), ['cheer1', 'cheer2', 'cheer3', 'break'])
  assert.deepEqual(events.map(e => Math.round(e[1])), [10, 20, 35, 45])
  assert.deepEqual(run(idleFor(20)).map(e => e[0]).filter(k => k.startsWith('cheer')), [])
})

test('a pause of 45 seconds or more ends the run, so the cheers start again from the first', () => {
  const readings = [...busyFor(8), 50, ...busyFor(8)]
  assert.deepEqual(run(readings, settings(0, 0)), [])
  const longer = [...busyFor(9), 50, ...busyFor(11)]
  assert.deepEqual(run(longer, settings(0, 0)).map(e => e[0]), ['cheer1'])
  // a short pause (under 45 s) does not end it
  assert.deepEqual(run([...busyFor(5), 20, ...busyFor(6)], settings(0, 0)).map(e => e[0]), ['cheer1'])
})

test('every cheer has a line in each level', () => {
  for (const kind of ['cheer1', 'cheer2', 'cheer3']) assert.ok(mate.workMateLine(kind))
})
