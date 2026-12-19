// Idle life: blinking, where the eyes look, and when to play a random move. These are timing rules only.
// Nothing here touches three.js or the page, so every rule can be tested with a seeded random source.

const clamp = (value, low, high) => Math.min(high, Math.max(low, value))
const between = (random, low, high) => low + (high - low) * random()
const smooth = t => t * t * (3 - 2 * t)

// A blink takes about a fifth of a second: the lids close fast and open a little slower.
export const BLINK = { gapMin: 2.2, gapMax: 6, close: 0.07, open: 0.12, doubleChance: 0.12, doubleGap: 0.14 }

// Returns the blink weight, 0 (open) to 1 (closed), for each step of `dt` seconds.
export function createBlinker(random = Math.random) {
  let wait = between(random, BLINK.gapMin, BLINK.gapMax)
  let t = null // seconds into the current blink, or null while the eyes are open
  let again = false
  return {
    update(dt) {
      if (!(dt > 0)) return t === null ? 0 : value(t)
      if (t === null) {
        wait -= dt
        if (wait > 0) return 0
        t = -wait // carry over what a long step went past
        again = random() < BLINK.doubleChance
      } else {
        t += dt
      }
      if (t >= BLINK.close + BLINK.open) {
        t = null
        wait = again ? BLINK.doubleGap : between(random, BLINK.gapMin, BLINK.gapMax)
        again = false
        return 0
      }
      return value(t)
    },
  }
  function value(seconds) {
    return seconds < BLINK.close ? smooth(seconds / BLINK.close) : 1 - smooth((seconds - BLINK.close) / BLINK.open)
  }
}

export const GAZE = { follow: 5, glanceMin: 1.4, glanceMax: 4.2, rate: 9, reach: 0.55, rise: 0.25 }

// Where the eyes point, as x and y in -1..1 (x to the right, y up), eased toward the target so the look
// never snaps. While the pointer has moved in the last few seconds the eyes follow it; after that they make
// small random glances and drift back to the front.
export function createGaze(random = Math.random) {
  let x = 0, y = 0, targetX = 0, targetY = 0
  let clock = 0, seenAt = -Infinity, pointerX = 0, pointerY = 0, glanceIn = 0
  return {
    // Called with the pointer position over the window; null means it is not over the window any more.
    pointer(nextX, nextY) {
      if (nextX == null || !Number.isFinite(nextX) || !Number.isFinite(nextY)) {
        seenAt = -Infinity
        return
      }
      pointerX = clamp(nextX, -1, 1)
      pointerY = clamp(nextY, -1, 1)
      seenAt = clock
    },
    update(dt) {
      if (!(dt > 0)) return { x, y }
      clock += dt
      if (clock - seenAt <= GAZE.follow) {
        targetX = pointerX
        targetY = pointerY
        glanceIn = 0.8 // a glance soon after the pointer is lost, not a long stare at the last spot
      } else if ((glanceIn -= dt) <= 0) {
        glanceIn = between(random, GAZE.glanceMin, GAZE.glanceMax)
        if (random() < 0.45) {
          targetX = targetY = 0
        } else {
          targetX = (random() < 0.5 ? -1 : 1) * between(random, 0.15, GAZE.reach)
          targetY = between(random, -GAZE.rise, GAZE.rise)
        }
      }
      const ease = 1 - Math.exp(-GAZE.rate * dt)
      x += (targetX - x) * ease
      y += (targetY - y) * ease
      return { x, y }
    },
  }
}

// One object for an avatar to keep: blink and gaze together, switched on or off as a unit.
export function createLife(random = Math.random) {
  const blinker = createBlinker(random)
  const gaze = createGaze(random)
  return {
    blink: dt => blinker.update(dt),
    look: (nextX, nextY) => gaze.pointer(nextX, nextY),
    gaze: dt => gaze.update(dt),
  }
}

// Random moves: how long to wait, which clip, and how long to hold it.
export const MOVE_HOLD = { min: 4000, max: 45000 }

// Waits a little under or over the chosen interval so two characters do not move in step.
export const moveDelay = (minutes, random = Math.random) => Math.round(minutes * 60000 * between(random, 0.75, 1.25))

export const moveHold = seconds => clamp(Math.round((Number.isFinite(seconds) ? seconds : 0) * 1000), MOVE_HOLD.min, MOVE_HOLD.max)

// Picks a clip at random, but never the same one twice in a row when there is a choice.
export function pickMove(candidates, last, random = Math.random) {
  const pool = candidates.length > 1 ? candidates.filter(entry => entry !== last) : candidates
  return pool.length ? pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))] : null
}
