const test = require('node:test')
const assert = require('node:assert/strict')

// Web Audio does not exist in Node, so this is a recording stand-in for an audio context: it keeps what was
// scheduled (frequency, start, stop, the gain curve) and the real sound is measured in test/e2e/reminders.mjs.
function recordingContext(currentTime = 0) {
  const voices = []
  return {
    currentTime, destination: { name: 'destination' }, voices,
    createOscillator() {
      const osc = { type: '', frequency: { value: 0 }, started: null, stopped: null, target: null }
      osc.connect = gain => { osc.gain = gain }
      osc.start = at => { osc.started = at }
      osc.stop = at => { osc.stopped = at }
      voices.push(osc)
      return osc
    },
    createGain() {
      const events = []
      const gain = {
        events, target: null, connect(to) { gain.target = to },
        gain: {
          setValueAtTime: (value, at) => events.push(['set', value, at]),
          linearRampToValueAtTime: (value, at) => events.push(['linear', value, at]),
          exponentialRampToValueAtTime: (value, at) => events.push(['exp', value, at]),
        },
      }
      return gain
    },
  }
}

async function load() {
  return import('../src/chime.mjs')
}

test('the chime is two notes, each with a quiet overtone, so four voices', async () => {
  const { scheduleChime, CHIME } = await load()
  const context = recordingContext()
  scheduleChime(context)
  assert.equal(context.voices.length, CHIME.notes.length * 2)
  assert.ok(context.voices.every(osc => osc.type === 'sine'))
  const base = context.voices.filter((_, index) => index % 2 === 0).map(osc => osc.frequency.value)
  const overtones = context.voices.filter((_, index) => index % 2 === 1).map(osc => osc.frequency.value)
  assert.deepEqual(base, CHIME.notes.map(note => note.freq))
  assert.deepEqual(overtones, CHIME.notes.map(note => note.freq * CHIME.overtone.ratio))
})

test('the second note comes after the first, and everything stays in a pleasant range', async () => {
  const { CHIME, chimeLength } = await load()
  const [first, second] = CHIME.notes
  assert.ok(second.start > first.start, 'a rising pair')
  assert.ok(second.freq > first.freq)
  for (const note of CHIME.notes) {
    assert.ok(note.freq >= 400 && note.freq * CHIME.overtone.ratio <= 4000, 'inside the range small speakers play well')
  }
  assert.ok(chimeLength() > 0.8 && chimeLength() < 2, 'about a second or so, never a long alarm: ' + chimeLength())
})

test('every note rises over a few milliseconds, never starts or stops with a click, and is silent at its end', async () => {
  const { scheduleChime, CHIME } = await load()
  const context = recordingContext(3)
  scheduleChime(context)
  for (const voice of context.voices) {
    const events = voice.gain.events
    assert.deepEqual(events[0].slice(0, 2), ['set', 0], 'starts from silence')
    const rise = events.find(event => event[0] === 'linear')
    assert.ok(rise[2] - events[0][2] >= 0.005, 'attack of at least 5 ms')
    assert.ok(rise[2] - events[0][2] <= 0.05, 'and no more than 50 ms')
    const last = events[events.length - 1]
    assert.deepEqual(last.slice(0, 2), ['set', 0], 'ends exactly silent')
    assert.ok(voice.stopped > last[2], 'the oscillator stops after the gain reached silence')
    assert.equal(voice.started, events[0][2], 'the oscillator starts when the gain curve does')
    assert.ok(rise[1] <= CHIME.peak * 1.0001, 'no voice is louder than the peak')
  }
})

test('the loudest possible sum of all voices stays well under full scale', async () => {
  const { CHIME } = await load()
  const worst = CHIME.notes.length * CHIME.peak * (1 + CHIME.overtone.level)
  assert.ok(worst < 0.6, 'even if every voice peaked at once: ' + worst)
  assert.ok(CHIME.peak <= 0.3)
})

test('the chime is placed relative to the time it was asked for, and reports when it ends', async () => {
  const { scheduleChime, chimeLength } = await load()
  const context = recordingContext(10)
  const ends = scheduleChime(context, context.destination, 12)
  assert.equal(ends, 12 + chimeLength())
  assert.ok(Math.min(...context.voices.map(osc => osc.started)) >= 12)
  assert.ok(context.voices.every(osc => osc.gain.target === context.destination))
  // With no time given it uses the context's own clock.
  const later = recordingContext(5)
  assert.equal(scheduleChime(later), 5 + chimeLength())
})

test('a custom destination is honoured (an offline render or a gain stage)', async () => {
  const { scheduleChime } = await load()
  const context = recordingContext()
  const sink = { name: 'sink' }
  scheduleChime(context, sink)
  assert.ok(context.voices.every(osc => osc.gain.target === sink))
})
