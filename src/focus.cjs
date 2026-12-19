// Focus sessions (Pomodoro style): a countdown of focused work, then a break, with a longer break after every few rounds.
// Pure state machine: the main process gives it the time and acts on the moments it returns. While a session runs, or in
// "quiet mode", Work Mate keeps its other comments to itself (see quiet()).
const FOCUS_CHOICES = [15, 25, 45, 60, 90]
const DEFAULTS = { focus: 25, short: 5, long: 15, every: 4 }

function createFocus(options = {}) {
  const cfg = { ...DEFAULTS, ...options }
  let phase = 'idle' // 'idle' | 'focus' | 'break'
  let endsAt = 0, startedAt = 0, minutes = 0
  let round = 0 // finished focus sessions in the current run (resets when stopped)
  let quietUntil = 0

  const status = now => ({
    phase, minutes, round, quiet: now < quietUntil, quietUntil: now < quietUntil ? quietUntil : 0,
    endsAt: phase === 'idle' ? 0 : endsAt, remaining: phase === 'idle' ? 0 : Math.max(0, Math.ceil((endsAt - now) / 1000)),
    total: phase === 'idle' ? 0 : Math.round((endsAt - startedAt) / 1000), long: phase === 'break' && round % cfg.every === 0,
  })

  return {
    status,
    start(now, length = cfg.focus) {
      const m = Math.max(1, Math.min(240, Math.round(Number(length) || cfg.focus)))
      phase = 'focus'; minutes = m; startedAt = now; endsAt = now + m * 60000
      return status(now)
    },
    stop(now) { phase = 'idle'; round = 0; return status(now) },
    // Skip straight to the break (or end the break early).
    skip(now) {
      if (phase === 'focus') return this.tick(now, true)
      phase = 'idle'
      return []
    },
    // Hush Work Mate for `minutes` (a meeting); 0 lifts it.
    quietFor(now, minutes) { quietUntil = minutes > 0 ? now + minutes * 60000 : 0 },
    quiet: now => phase === 'focus' || now < quietUntil,
    // Moments due: { kind: 'focus-done', minutes, long } then the break begins; { kind: 'break-done' } when it ends.
    tick(now, early = false) {
      if (phase === 'focus' && (early || now >= endsAt)) {
        round++
        const done = { kind: 'focus-done', minutes: early ? Math.max(1, Math.min(minutes, Math.round((now - startedAt) / 60000))) : minutes, long: round % cfg.every === 0 }
        const breakMinutes = done.long ? cfg.long : cfg.short
        phase = 'break'; minutes = breakMinutes; startedAt = now; endsAt = now + breakMinutes * 60000
        return [done]
      }
      if (phase === 'break' && now >= endsAt) { phase = 'idle'; return [{ kind: 'break-done' }] }
      return []
    },
  }
}

module.exports = { createFocus, FOCUS_CHOICES, DEFAULTS }
