const test = require('node:test')
const assert = require('node:assert/strict')

const lib = () => import('../src/playlist.mjs')
const clip = (id, url = 'mate://app/library-motion/' + id) => ({ id, name: id, url })

test('the pool lists playable clips of the user, imported ones first, each file once', async () => {
  const { poolChoices } = await lib()
  const pool = poolChoices({
    imported: [clip('a'), clip('gone', null), clip('b')],
    motions: [clip('b'), clip('c'), clip('d', null)],
  })
  assert.deepEqual(pool, ['clip:a', 'clip:b', 'library:c'])
})

test('a missing or odd library gives an empty pool', async () => {
  const { poolChoices } = await lib()
  for (const value of [undefined, null, {}, { imported: 'x', motions: 5 }, { imported: [null, 3, {}] }]) {
    assert.deepEqual(poolChoices(value), [])
  }
})

test('inPool compares clips by id, whichever list they came from', async () => {
  const { inPool } = await lib()
  assert.equal(inPool(['clip:a', 'library:b'], 'library:a'), true)
  assert.equal(inPool(['clip:a', 'library:b'], 'clip:z'), false)
})

test('in order: each clip follows the one before it and the last goes back to the first', async () => {
  const { createPlaylist } = await lib()
  const playlist = createPlaylist()
  const pool = ['clip:a', 'clip:b', 'library:c']
  assert.equal(playlist.next(pool, 'clip:a', 'order'), 'clip:b')
  assert.equal(playlist.next(pool, 'clip:b', 'order'), 'library:c')
  assert.equal(playlist.next(pool, 'library:c', 'order'), 'clip:a')
})

test('in order: a clip that is no longer in the pool starts the list again', async () => {
  const { createPlaylist } = await lib()
  assert.equal(createPlaylist().next(['clip:a', 'clip:b'], 'clip:gone', 'order'), 'clip:a')
})

test('nothing follows in single mode or with fewer than two clips', async () => {
  const { createPlaylist } = await lib()
  const playlist = createPlaylist()
  assert.equal(playlist.next(['clip:a', 'clip:b'], 'clip:a', 'single'), null)
  assert.equal(playlist.next(['clip:a', 'clip:b'], 'clip:a', undefined), null)
  assert.equal(playlist.next(['clip:a', 'clip:b'], 'clip:a', 'nonsense'), null)
  assert.equal(playlist.next(['clip:a'], 'clip:a', 'order'), null)
  assert.equal(playlist.next(['clip:a'], 'clip:a', 'shuffle'), null)
  assert.equal(playlist.next([], 'clip:a', 'shuffle'), null)
})

test('shuffle plays every clip once before any clip repeats, whatever the dice say', async () => {
  const { createPlaylist } = await lib()
  const pool = ['clip:a', 'clip:b', 'clip:c', 'clip:d', 'clip:e']
  for (const roll of [0, 0.37, 0.999, 0.5]) {
    const playlist = createPlaylist(() => roll)
    let current = pool[0]
    const played = [current]
    for (let i = 0; i < pool.length - 1; i++) {
      current = playlist.next(pool, current, 'shuffle')
      played.push(current)
    }
    assert.equal(new Set(played).size, pool.length, 'roll ' + roll + ': ' + played)
  }
})

test('shuffle never plays the same clip twice in a row, even when a new round starts', async () => {
  const { createPlaylist } = await lib()
  const pool = ['clip:a', 'clip:b', 'clip:c']
  const playlist = createPlaylist(() => 0)
  let current = 'clip:a'
  for (let i = 0; i < 60; i++) {
    const next = playlist.next(pool, current, 'shuffle')
    assert.ok(pool.includes(next))
    assert.notEqual(next, current)
    current = next
  }
})

test('shuffle with two clips alternates between them', async () => {
  const { createPlaylist } = await lib()
  const playlist = createPlaylist(Math.random)
  const pool = ['clip:a', 'library:b']
  assert.equal(playlist.next(pool, 'clip:a', 'shuffle'), 'library:b')
  assert.equal(playlist.next(pool, 'library:b', 'shuffle'), 'clip:a')
})

test('reset forgets which clips were heard', async () => {
  const { createPlaylist } = await lib()
  const playlist = createPlaylist(() => 0)
  const pool = ['clip:a', 'clip:b', 'clip:c']
  assert.equal(playlist.next(pool, 'clip:a', 'shuffle'), 'clip:b')
  playlist.reset()
  assert.equal(playlist.next(pool, 'clip:c', 'shuffle'), 'clip:a')
})

test('a random source that returns exactly 1 still picks a clip', async () => {
  const { createPlaylist } = await lib()
  assert.equal(createPlaylist(() => 1).next(['clip:a', 'clip:b', 'clip:c'], 'clip:a', 'shuffle'), 'clip:c')
})
