// Makes characters out of a freshly unpacked Unity package without being asked: one model after another, quietly. Anything
// it cannot finish stays in the gallery for the "Make ready to use" button; it never opens a question.
const { relative, sep, isAbsolute } = require('node:path')
const { t, tp } = require('./i18n.cjs')

const PER_PACKAGE = 3 // more rigged models than this in one package are variants and parts, left to the person
const WAIT_MS = 500

// The unpacked folder a file is in (one per archive), or null when it is not from an unpacked archive.
function packageOf(path, unpackedRoot) {
  if (!unpackedRoot) return null
  const rel = relative(unpackedRoot, path)
  return !rel || rel.startsWith('..') || isAbsolute(rel) ? null : rel.split(sep)[0]
}

function createAutoConvert({ unpackedRoot, convertedDir, settings, library, say, log, readNotes, exists, busy, convert, add }) {
  let queue = Promise.resolve()

  async function run(models) {
    const withVrm = new Set(models.filter(path => /\.vrm$/i.test(path)).map(path => packageOf(path, unpackedRoot)))
    const counts = new Map()
    let left = 0
    for (const path of models) {
      const from = packageOf(path, unpackedRoot)
      if (!from || !/\.(fbx|glb)$/i.test(path) || withVrm.has(from) || !library().includes(path)) continue
      // Only what Unity itself set up as a human character: this also means it came from a Unity package.
      // A .glb counts only when we built it from such a package's own meshes.
      const notes = await readNotes(path)
      if (!notes?.humanoid || (/\.glb$/i.test(path) && !notes.built)) continue
      const made = settings.get('converted') ?? {}
      if (typeof made[path] === 'string' && await exists(made[path])) {
        if (!library().includes(made[path])) await add([made[path]])
        continue
      }
      if ((counts.get(from) ?? 0) >= PER_PACKAGE) { left++; continue }
      while (busy()) await new Promise(resolve => setTimeout(resolve, WAIT_MS))
      say(t('Making “{name}” ready…', { name: path.split(/[\\/]/).pop() }), true)
      const result = await convert(path)
      if (result.status === 'skip') continue
      counts.set(from, (counts.get(from) ?? 0) + 1)
      if (result.status === 'done') {
        settings.update({ converted: { ...(settings.get('converted') ?? {}), [path]: result.path } })
        say(result.notice)
      } else left++
    }
    if (left) say(tp(left, '{n} model could not be made ready on its own. Select it and press “Make ready to use”.', '{n} models could not be made ready on their own. Select them and press “Make ready to use”.'))
  }

  return {
    // Returns at once; the work queues behind any earlier call. The promise is for tests.
    consider(models) {
      if (!unpackedRoot || !convertedDir) return queue
      const given = [...models]
      queue = queue.then(() => run(given)).catch(error => log('auto-convert', error?.stack ?? error))
      return queue
    },
  }
}

module.exports = { createAutoConvert, packageOf, PER_PACKAGE }
