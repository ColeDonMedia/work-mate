// The reminder chime: two soft bell notes made on the spot with the Web Audio API.
// There is no sound file, so there is nothing to license, ship or keep in step with the app.

export const CHIME = {
  peak: 0.2, // the loudest one note gets; full scale is 1, so this is a gentle sound at any system volume
  attack: 0.01, // seconds to rise, so there is no click at the start
  overtone: { ratio: 2, level: 0.25, shorter: 0.5 }, // a quiet octave above, which makes it bell-like
  notes: [
    { freq: 880, start: 0, length: 1.0 }, // A5
    { freq: 1318.51, start: 0.2, length: 1.3 }, // E6
  ],
}

export const chimeLength = () => Math.max(...CHIME.notes.map(note => note.start + note.length))

// Put the chime on any audio context (a live one to hear it, an offline one to measure it). Returns when it ends.
export function scheduleChime(context, destination = context.destination, at = context.currentTime) {
  for (const note of CHIME.notes) {
    for (const [ratio, level, length] of [[1, 1, note.length], [CHIME.overtone.ratio, CHIME.overtone.level, note.length * CHIME.overtone.shorter]]) {
      const oscillator = context.createOscillator()
      const gain = context.createGain()
      oscillator.type = 'sine'
      oscillator.frequency.value = note.freq * ratio
      const from = at + note.start, to = from + length
      gain.gain.setValueAtTime(0, from)
      gain.gain.linearRampToValueAtTime(CHIME.peak * level, from + CHIME.attack)
      gain.gain.exponentialRampToValueAtTime(0.0001, to)
      gain.gain.setValueAtTime(0, to) // exactly silent when the note ends
      oscillator.connect(gain)
      gain.connect(destination)
      oscillator.start(from)
      oscillator.stop(to + 0.02)
    }
  }
  return at + chimeLength()
}

// Play it now. A context is made for each chime and closed afterwards, so nothing holds the sound device between reminders.
// Resolves to the context's state: "running" when it was allowed to play.
export async function playChime(volume = 1) {
  const context = new AudioContext()
  const master = context.createGain()
  master.gain.value = Math.min(1, Math.max(0, volume)) // a volume setting scales the whole chime
  master.connect(context.destination)
  try {
    if (context.state === 'suspended') await context.resume()
  } catch {
    // The state below says it did not start.
  }
  const ends = scheduleChime(context, master)
  setTimeout(() => context.close().catch(() => {}), (ends - context.currentTime + 0.4) * 1000)
  return context.state
}
