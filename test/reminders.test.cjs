const test = require('node:test')
const assert = require('node:assert/strict')
const {
  MAX_TIMER_MINUTES, MAX_REMINDERS, SNOOZE_MINUTES, DEFAULT_REMINDER_SOUND,
  makeTimer, makeAlarm, makeSnooze, nextRing, normalize, collectDue, normalizeReminderSound, pickSpeaker,
} = require('../src/reminders.cjs')

const at = (day, hours, minutes) => new Date(2026, 11, day, hours, minutes, 0, 0).getTime() // Dec 2026; Dec 7 is a Monday

test('makes a timer and rejects bad lengths', () => {
  const timer = makeTimer(5, '  tea   ready ', 1000, 'a')
  assert.deepEqual(timer, { id: 'a', kind: 'timer', message: 'tea ready', due: 1000 + 300000 })
  assert.equal(makeTimer(0, '', 0, 'x'), null)
  assert.equal(makeTimer(MAX_TIMER_MINUTES + 1, '', 0, 'x'), null)
  assert.equal(makeTimer('abc', '', 0, 'x'), null)
  assert.ok(makeTimer(MAX_TIMER_MINUTES, '', 0, 'x'))
  assert.equal(makeTimer(1, '', 0, 'x').message, 'Timer finished')
})

test('makes an alarm and validates time and days', () => {
  assert.deepEqual(makeAlarm('07:30', [1, 3, 3, 9, -1, 'x'], 'Wake', 'b'), { id: 'b', kind: 'alarm', message: 'Wake', time: '07:30', days: [1, 3] })
  assert.deepEqual(makeAlarm('07:30', [0, 1, 2, 3, 4, 5, 6], '', 'c').days, [])
  assert.equal(makeAlarm('24:00', [], '', 'd'), null)
  assert.equal(makeAlarm('7:30', [], '', 'd'), null)
  assert.equal(makeAlarm(5, [], '', 'd'), null)
})

test('finds the next ring, skipping unlisted days', () => {
  const daily = makeAlarm('09:00', [], '', 'a')
  assert.equal(nextRing(daily, at(7, 8, 0)), at(7, 9, 0))
  assert.equal(nextRing(daily, at(7, 9, 0)), at(8, 9, 0)) // strictly after
  const mondays = makeAlarm('09:00', [1], '', 'b')
  assert.equal(nextRing(mondays, at(7, 10, 0)), at(14, 9, 0))
})

test('normalize drops junk and duplicates and caps the list', () => {
  const good = makeTimer(3, 'x', 0, 'one')
  const list = normalize([good, good, null, { id: 'bad', kind: 'timer' }, { id: 'al', kind: 'alarm', time: '99:99' }, 'text'])
  assert.deepEqual(list, [good])
  assert.deepEqual(normalize('nope'), [])
  const many = Array.from({ length: MAX_REMINDERS + 10 }, (_, index) => makeTimer(1, '', 0, 'id' + index))
  assert.equal(normalize(many).length, MAX_REMINDERS)
})

test('timers ring once and are removed; alarms ring and stay', () => {
  const timer = makeTimer(1, 'Tea', at(7, 8, 0), 't')
  const alarm = makeAlarm('08:01', [], 'Up', 'a')
  const early = collectDue([timer, alarm], at(7, 8, 0), at(7, 8, 0) + 30000)
  assert.equal(early.fired.length, 0)
  assert.equal(early.remaining.length, 2)
  const later = collectDue([timer, alarm], at(7, 8, 0) + 30000, at(7, 8, 1, 0) + 1000)
  assert.deepEqual(later.fired.map(item => item.id).sort(), ['a', 't'])
  assert.deepEqual(later.remaining.map(item => item.id), ['a'])
})

test('after sleep, old alarms are forgiven but overdue timers still ring', () => {
  const timer = makeTimer(1, 'Tea', at(7, 8, 0), 't')
  const alarm = makeAlarm('08:30', [], 'Up', 'a')
  const result = collectDue([timer, alarm], at(7, 8, 0), at(7, 11, 0))
  assert.deepEqual(result.fired.map(item => item.id), ['t'])
  assert.equal(result.remaining.length, 1)
  assert.deepEqual(result.missed.map(item => item.id), ['a'], 'the forgiven alarm is reported as missed')
})

test('an alarm that was not due in the gap, or rang normally, is not reported missed', () => {
  const later = makeAlarm('15:00', [], 'Late', 'b')
  assert.deepEqual(collectDue([later], at(7, 8, 0), at(7, 11, 0)).missed, [])
  const now = makeAlarm('08:01', [], 'Up', 'a')
  assert.deepEqual(collectDue([now], at(7, 8, 0), at(7, 8, 1, 0) + 1000).missed, [], 'a normal ring is fired, not missed')
})

test('snooze is a timer of the fixed length with the same words', () => {
  assert.equal(SNOOZE_MINUTES, 5)
  const snooze = makeSnooze('Tea ready', 1000, 'z')
  assert.deepEqual(snooze, { id: 'z', kind: 'timer', message: 'Tea ready', due: 1000 + 5 * 60000 })
  // The words are cleaned the same way as any timer, and an empty or non-text message falls back to the default.
  assert.equal(makeSnooze('  a   b  ', 0, 'z').message, 'a b')
  assert.equal(makeSnooze('', 0, 'z').message, 'Timer finished')
  assert.equal(makeSnooze({ not: 'text' }, 0, 'z').message, 'Timer finished')
  assert.equal(makeSnooze('x'.repeat(200), 0, 'z').message.length, 80)
})

test('a snoozed timer survives normalize and rings once, five minutes on', () => {
  const list = normalize([makeSnooze('Stretch', 0, 's1')])
  assert.equal(list.length, 1)
  assert.equal(collectDue(list, 0, 299999).fired.length, 0)
  const ring = collectDue(list, 299999, 300000)
  assert.deepEqual(ring.fired.map(item => item.message), ['Stretch'])
  assert.deepEqual(ring.remaining, [])
})

test('the reminder sound is on unless a real false was saved', () => {
  assert.equal(DEFAULT_REMINDER_SOUND, true)
  assert.equal(normalizeReminderSound(true), true)
  assert.equal(normalizeReminderSound(false), false)
  for (const bad of [undefined, null, 0, 1, '', 'false', 'off', {}, []]) assert.equal(normalizeReminderSound(bad), true, String(bad))
})

test('one character speaks: the focused visible one, else the first visible, else the first', () => {
  const win = (id, visible, focused) => ({ id, visible, focused })
  assert.equal(pickSpeaker([win(1, true, false), win(2, true, true), win(3, true, false)]), 2)
  assert.equal(pickSpeaker([win(1, false, false), win(2, true, false), win(3, true, false)]), 2)
  // A focused window that is not visible (minimized, hidden) does not win over a visible one.
  assert.equal(pickSpeaker([win(1, false, true), win(2, true, false)]), 2)
  // Everything hidden: still exactly one place to chime from.
  assert.equal(pickSpeaker([win(7, false, false), win(8, false, false)]), 7)
  assert.equal(pickSpeaker([win(4, true, true)]), 4)
})

test('the speaker is never invented, and an id of 0 still counts', () => {
  assert.equal(pickSpeaker([]), null)
  assert.equal(pickSpeaker(undefined), null)
  assert.equal(pickSpeaker('nope'), null)
  assert.equal(pickSpeaker([null, {}, { id: null, visible: true }]), null)
  assert.equal(pickSpeaker([{ id: 0, visible: true, focused: false }]), 0)
})

test('a one-time alarm rings at the next matching moment, even late, then is removed', () => {
  const alarm = makeAlarm('08:30', [], 'Once', 'o', true, at(7, 8, 0))
  assert.equal(alarm.once, true)
  assert.equal(alarm.due, at(7, 8, 30))
  assert.deepEqual(normalize([alarm]), [alarm])
  assert.deepEqual(normalize([{ ...alarm, due: undefined }]), [])
  assert.equal(collectDue([alarm], at(7, 8, 0), at(7, 8, 29)).fired.length, 0)
  const late = collectDue([alarm], at(7, 8, 0), at(7, 11, 0)) // the computer slept past it
  assert.deepEqual(late.fired.map(item => item.id), ['o'])
  assert.equal(late.remaining.length, 0)
  const tomorrow = makeAlarm('07:00', [], 'Once', 'p', true, at(7, 8, 0))
  assert.equal(tomorrow.due, at(8, 7, 0))
})

test('the hourly chime is off unless switched on, and rings only just after the top of the hour', () => {
  const { normalizeHourlyChime, hourCrossed, hourText } = require('../src/reminders.cjs')
  assert.equal(normalizeHourlyChime(undefined), false)
  assert.equal(normalizeHourlyChime('yes'), false)
  assert.equal(normalizeHourlyChime(true), true)
  assert.equal(hourCrossed(at(7, 8, 59), at(7, 9, 0)), at(7, 9, 0))
  assert.equal(hourCrossed(at(7, 9, 0), at(7, 9, 1)), null) // already rang
  assert.equal(hourCrossed(at(7, 8, 0), at(7, 9, 30)), null) // the computer woke up late
  assert.equal(hourCrossed(at(7, 8, 0), at(7, 8, 30)), null)
  assert.match(hourText(at(7, 15, 0)), /^It is /)
})
