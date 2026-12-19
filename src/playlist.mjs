// Which clip comes next when the user's own clips play one after another.
// A choice is "<source>:<id>" ("clip" for an imported clip, "library" for one in the animation folder). The same file can
// be listed in both places, so clips are told apart by id alone.
const idOf = choice => String(choice).slice(String(choice).indexOf(':') + 1)

// Every clip of the user's own that can play now, imported ones first, each file once.
export function poolChoices(library) {
  const seen = new Set()
  const pool = []
  for (const [source, clips] of [['clip', library?.imported], ['library', library?.motions]]) {
    for (const clip of Array.isArray(clips) ? clips : []) {
      if (!clip?.url || seen.has(clip.id)) continue
      seen.add(clip.id)
      pool.push(source + ':' + clip.id)
    }
  }
  return pool
}

export const inPool = (pool, choice) => pool.some(entry => idOf(entry) === idOf(choice))

// In order: the next clip in the list, then round to the start. Shuffle: a random clip that has not played yet in this
// round, so nothing repeats until every clip has played. Fewer than two clips, or "single", gives null (nothing follows).
export function createPlaylist(random = Math.random) {
  let heard = new Set()
  return {
    reset() { heard = new Set() },
    next(pool, current, mode) {
      if (mode === 'single' || mode === undefined || pool.length < 2) return null
      const here = pool.findIndex(entry => idOf(entry) === idOf(current))
      if (mode === 'order') return pool[(here + 1) % pool.length]
      if (mode !== 'shuffle') return null
      heard.add(idOf(current))
      let fresh = pool.filter(entry => !heard.has(idOf(entry)))
      if (!fresh.length) {
        heard = new Set([idOf(current)])
        fresh = pool.filter(entry => idOf(entry) !== idOf(current))
      }
      return fresh[Math.min(fresh.length - 1, Math.floor(random() * fresh.length))]
    },
  }
}
