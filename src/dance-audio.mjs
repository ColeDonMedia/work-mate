// Music for a dance: a sound file of the user's own, read once into memory and played from there, because the page may
// only play blob: media. One track at a time; stopping always frees it.
export function createDanceAudio() {
  let element = null
  let address = null
  let turn = 0 // each play() and stop() takes a new turn, so a slow read that was replaced cannot start late
  let held = false

  function release() {
    if (element) {
      element.pause()
      element.removeAttribute('src')
      element.load()
      element = null
    }
    if (address) {
      URL.revokeObjectURL(address)
      address = null
    }
  }

  return {
    // Fetch the file and play it from the start at the given speed. True once it plays; false if it could not
    // (or if it was stopped or replaced before it was ready).
    async play(url, rate = 1) {
      const mine = ++turn
      release()
      try {
        const response = await fetch(url)
        if (!response.ok) return false
        const blob = await response.blob()
        if (mine !== turn) return false
        address = URL.createObjectURL(blob)
        element = new Audio(address)
        element.playbackRate = rate
        element.loop = false
        if (!held) await element.play()
        return mine === turn
      } catch {
        if (mine === turn) release()
        return false
      }
    },
    stop() {
      turn++
      release()
    },
    // Back to the start, in step with a clip that has just looped.
    restart() {
      if (!element) return
      element.currentTime = 0
      if (!held) element.play().catch(() => {})
    },
    setRate(rate) {
      if (element) element.playbackRate = rate
    },
    // Hold the sound while the character is hidden or paused; the track keeps its place.
    hold(value) {
      if (held === !!value) return // called with every frame, so a repeat must do nothing
      held = !!value
      if (!element) return
      if (held) element.pause()
      else if (!element.ended) element.play().catch(() => {}) // a song that has finished stays finished until the clip loops
    },
    get active() { return !!element },
    // Read-only: what the track is doing now. The end-to-end probe uses it.
    get state() {
      return element ? { paused: element.paused, time: element.currentTime, rate: element.playbackRate, ended: element.ended } : null
    },
  }
}
