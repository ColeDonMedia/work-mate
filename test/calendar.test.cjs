// Tests for the calendar reader (calendar.cjs): meeting times, repeats, ignored events and address checks.
const test = require('node:test')
const assert = require('node:assert/strict')
const cal = require('../src/calendar.cjs')

const ics = body => ['BEGIN:VCALENDAR', ...body, 'END:VCALENDAR'].join('\r\n')
const at = (y, m, d, h = 0, mi = 0) => new Date(y, m - 1, d, h, mi).getTime()

test('a UTC meeting inside the window is found, with unfolded and unescaped text', () => {
  const text = ics(['BEGIN:VEVENT', 'SUMMARY:Plan\\, review', ' ing', 'DTSTART:20261217T093000Z', 'END:VEVENT'])
  const [event] = cal.parseIcs(text, Date.UTC(2026, 11, 17, 9, 0), Date.UTC(2026, 11, 17, 10, 0))
  assert.equal(event.start, Date.UTC(2026, 11, 17, 9, 30))
  assert.equal(event.title, 'Plan, reviewing')
})

test('floating times use this computer\'s clock; a TZID is honoured', () => {
  const text = ics(['BEGIN:VEVENT', 'SUMMARY:Local', 'DTSTART:20261217T100000', 'END:VEVENT', 'BEGIN:VEVENT', 'SUMMARY:Paris', 'DTSTART;TZID=Europe/Paris:20261217T100000', 'END:VEVENT'])
  const found = cal.parseIcs(text, at(2026, 12, 16), at(2026, 12, 19))
  assert.equal(found.find(e => e.title === 'Local').start, at(2026, 12, 17, 10))
  assert.equal(found.find(e => e.title === 'Paris').start, Date.UTC(2026, 11, 17, 9, 0)) // Paris is UTC+1 in December
})

test('all-day, cancelled and out-of-window events are ignored', () => {
  const text = ics(['BEGIN:VEVENT', 'SUMMARY:Holiday', 'DTSTART;VALUE=DATE:20261217', 'END:VEVENT',
    'BEGIN:VEVENT', 'SUMMARY:Off', 'STATUS:CANCELLED', 'DTSTART:20261217T100000', 'END:VEVENT',
    'BEGIN:VEVENT', 'SUMMARY:Later', 'DTSTART:20270101T100000', 'END:VEVENT'])
  assert.deepEqual(cal.parseIcs(text, at(2026, 12, 17), at(2026, 12, 18)), [])
})

test('a daily repeat from weeks ago lands on today, and EXDATE skips a day', () => {
  const text = ics(['BEGIN:VEVENT', 'SUMMARY:Standup', 'DTSTART:20261101T090000', 'RRULE:FREQ=DAILY', 'EXDATE:20261218T090000', 'END:VEVENT'])
  const found = cal.parseIcs(text, at(2026, 12, 17, 8), at(2026, 12, 19, 8))
  assert.deepEqual(found.map(e => e.start), [at(2026, 12, 17, 9)])
})

test('a weekly repeat honours BYDAY, INTERVAL and UNTIL', () => {
  const rule = (extra) => ics(['BEGIN:VEVENT', 'SUMMARY:Sync', 'DTSTART:20261201T140000', `RRULE:${extra}`, 'END:VEVENT'])
  // 2026-12-17 is a Thursday; 2026-12-01 a Tuesday.
  const window = [at(2026, 12, 17, 0), at(2026, 12, 18, 0)]
  assert.equal(cal.parseIcs(rule('FREQ=WEEKLY;BYDAY=TU,TH'), ...window).length, 1)
  assert.equal(cal.parseIcs(rule('FREQ=WEEKLY;BYDAY=TU'), ...window).length, 0)
  assert.equal(cal.parseIcs(rule('FREQ=WEEKLY;INTERVAL=2;BYDAY=TH'), ...window).length, 1) // two weeks after the first start
  assert.equal(cal.parseIcs(rule('FREQ=WEEKLY;INTERVAL=3;BYDAY=TH'), ...window).length, 0) // not every third week
  assert.equal(cal.parseIcs(rule('FREQ=WEEKLY;BYDAY=TH;UNTIL=20261210T000000'), ...window).length, 0)
})

test('only https addresses are accepted, webcal becomes https, and bad input is refused', () => {
  assert.equal(cal.cleanCalendarUrl('webcal://example.com/a.ics'), 'https://example.com/a.ics')
  assert.equal(cal.cleanCalendarUrl(' https://example.com/a.ics '), 'https://example.com/a.ics')
  for (const bad of ['http://example.com/a.ics', 'file:///c:/x.ics', 'javascript:alert(1)', '', null, 'x'.repeat(3000)]) assert.equal(cal.cleanCalendarUrl(bad), null)
  assert.equal(cal.normalizeWarn(10), 10)
  assert.equal(cal.normalizeWarn(7), 0)
})

test('oversized or non-text input gives no meetings', () => {
  assert.deepEqual(cal.parseIcs(null, 0, 1), [])
  assert.deepEqual(cal.parseIcs('x'.repeat(cal.MAX_TEXT + 1), 0, 1), [])
})

test('a meeting carries its end, from DTEND or DURATION; a missing or silly length gives no end', () => {
  const text = ics(['BEGIN:VEVENT', 'SUMMARY:A', 'DTSTART:20261217T100000Z', 'DTEND:20261217T110000Z', 'END:VEVENT',
    'BEGIN:VEVENT', 'SUMMARY:B', 'DTSTART:20261217T120000Z', 'DURATION:PT1H30M', 'END:VEVENT',
    'BEGIN:VEVENT', 'SUMMARY:C', 'DTSTART:20261217T140000Z', 'END:VEVENT',
    'BEGIN:VEVENT', 'SUMMARY:D', 'DTSTART:20261217T150000Z', 'DTEND:20261218T150000Z', 'END:VEVENT'])
  const found = cal.parseIcs(text, Date.UTC(2026, 11, 17, 0), Date.UTC(2026, 11, 18, 0))
  const hour = h => Date.UTC(2026, 11, 17, h)
  assert.equal(found.find(e => e.title === 'A').end, hour(11))
  assert.equal(found.find(e => e.title === 'B').end, hour(13) + 30 * 60000)
  assert.equal(found.find(e => e.title === 'C').end, hour(14)) // no end: zero length, so never quiet
  assert.equal(found.find(e => e.title === 'D').end, hour(15)) // a day-long block is not a meeting
})
