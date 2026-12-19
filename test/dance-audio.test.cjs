const test = require('node:test')
const assert = require('node:assert/strict')

// A stand-in for the browser's Audio element and fetch: enough to see what dance-audio asks of them.
function fakes({ ok = true, gate } = {}) {
  const log = { elements: [], fetches: [], revoked: [] }
  class FakeAudio {
    constructor(src) {
      this.src = src
      this.paused = true
      this.ended = false
      this.currentTime = 0
      this.playbackRate = 1
      this.playCalls = 0
      log.elements.push(this)
    }
    async play() { this.playCalls++; this.paused = false }
    pause() { this.paused = true }
    load() {}
    removeAttribute(name) { if (name === 'src') this.src = null }
  }
  globalThis.Audio = FakeAudio
  globalThis.fetch = async url => {
    log.fetches.push(url)
    if (gate) await gate
    return { ok, blob: async () => new Blob(['song']) }
  }
  const create = URL.createObjectURL
  const revoke = URL.revokeObjectURL
  let next = 0
  URL.createObjectURL = () => 'blob:song-' + ++next
  URL.revokeObjectURL = address => log.revoked.push(address)
  log.restore = () => {
    URL.createObjectURL = create
    URL.revokeObjectURL = revoke
    delete globalThis.Audio
    delete globalThis.fetch
  }
  return log
}

const load = () => import('../src/dance-audio.mjs')

test('a song is fetched into memory and played from the blob at the given speed', async () => {
  const log = fakes()
  try {
    const { createDanceAudio } = await load()
    const audio = createDanceAudio()
    assert.equal(await audio.play('mate://app/clip-audio/abc', 1.5), true)
    assert.deepEqual(log.fetches, ['mate://app/clip-audio/abc'])
    assert.equal(log.elements.length, 1)
    assert.match(log.elements[0].src, /^blob:/)
    assert.equal(log.elements[0].paused, false)
    assert.equal(log.elements[0].playbackRate, 1.5)
    assert.equal(log.elements[0].loop, false)
    assert.deepEqual(audio.state, { paused: false, time: 0, rate: 1.5, ended: false })
    assert.equal(audio.active, true)
  } finally { log.restore() }
})

test('stopping frees the song and its memory', async () => {
  const log = fakes()
  try {
    const { createDanceAudio } = await load()
    const audio = createDanceAudio()
    await audio.play('mate://app/clip-audio/abc')
    audio.stop()
    assert.equal(audio.active, false)
    assert.equal(audio.state, null)
    assert.equal(log.elements[0].paused, true)
    assert.equal(log.elements[0].src, null)
    assert.equal(log.revoked.length, 1)
  } finally { log.restore() }
})

test('a song that was replaced or stopped before it was read never starts', async () => {
  let open
  const gate = new Promise(resolve => { open = resolve })
  const log = fakes({ gate })
  try {
    const { createDanceAudio } = await load()
    const audio = createDanceAudio()
    const first = audio.play('mate://app/clip-audio/one')
    const second = audio.play('mate://app/clip-audio/two')
    open()
    assert.equal(await first, false, 'the replaced song')
    assert.equal(await second, true)
    assert.equal(log.elements.length, 1, 'only one element was ever made')
    const third = audio.play('mate://app/clip-audio/three')
    audio.stop()
    assert.equal(await third, false, 'a song stopped while it was being read')
    assert.equal(audio.active, false)
  } finally { log.restore() }
})

test('a song that cannot be read gives false and leaves nothing playing', async () => {
  const log = fakes({ ok: false })
  try {
    const { createDanceAudio } = await load()
    const audio = createDanceAudio()
    assert.equal(await audio.play('mate://app/clip-audio/missing'), false)
    assert.equal(audio.active, false)
  } finally { log.restore() }
})

test('hold pauses the song and lets it go on; repeating it does nothing', async () => {
  const log = fakes()
  try {
    const { createDanceAudio } = await load()
    const audio = createDanceAudio()
    await audio.play('mate://app/clip-audio/abc')
    const element = log.elements[0]
    assert.equal(element.playCalls, 1)
    audio.hold(false)
    audio.hold(false)
    assert.equal(element.playCalls, 1, 'holding off while not held is a no-op')
    audio.hold(true)
    audio.hold(true)
    assert.equal(element.paused, true)
    audio.hold(false)
    assert.equal(element.paused, false)
    assert.equal(element.playCalls, 2)
  } finally { log.restore() }
})

test('a song that starts while held waits, then plays when the hold ends', async () => {
  const log = fakes()
  try {
    const { createDanceAudio } = await load()
    const audio = createDanceAudio()
    audio.hold(true)
    assert.equal(await audio.play('mate://app/clip-audio/abc'), true)
    assert.equal(log.elements[0].paused, true)
    audio.hold(false)
    assert.equal(log.elements[0].paused, false)
  } finally { log.restore() }
})

test('a finished song stays finished after a hold, and restart plays it again from the start', async () => {
  const log = fakes()
  try {
    const { createDanceAudio } = await load()
    const audio = createDanceAudio()
    await audio.play('mate://app/clip-audio/abc')
    const element = log.elements[0]
    element.ended = true
    element.paused = true
    element.currentTime = 30
    audio.hold(true)
    audio.hold(false)
    assert.equal(element.paused, true, 'the hold did not replay a finished song')
    audio.restart()
    assert.equal(element.currentTime, 0)
    assert.equal(element.paused, false)
  } finally { log.restore() }
})

test('restart while held rewinds but stays quiet, and setRate changes the speed live', async () => {
  const log = fakes()
  try {
    const { createDanceAudio } = await load()
    const audio = createDanceAudio()
    await audio.play('mate://app/clip-audio/abc')
    const element = log.elements[0]
    element.currentTime = 12
    audio.hold(true)
    audio.restart()
    assert.equal(element.currentTime, 0)
    assert.equal(element.paused, true)
    audio.setRate(0.5)
    assert.equal(element.playbackRate, 0.5)
  } finally { log.restore() }
})

test('restart, setRate and hold with no song do nothing and do not throw', async () => {
  const log = fakes()
  try {
    const { createDanceAudio } = await load()
    const audio = createDanceAudio()
    audio.restart()
    audio.setRate(2)
    audio.hold(true)
    audio.hold(false)
    audio.stop()
    assert.equal(audio.active, false)
  } finally { log.restore() }
})
