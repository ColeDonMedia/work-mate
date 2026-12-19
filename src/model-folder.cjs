// Looks through a Live2D model's own folder for expression files, motion files and the VTube Studio file.
// Many models ship their model3.json with no expression or motion list and keep the files next to it,
// so the viewer needs to know what is there. Plain Node (no Electron), covered by unit tests.
const fs = require('node:fs')
const path = require('node:path')

const EXPRESSION = /\.exp3\.json$/i
const MOTION = /\.motion3\.json$/i
const VTUBE = /\.vtube\.json$/i

// scanModelFolder(dir, options) -> { expressions, motions, vtube, truncated }
//   - Paths are relative to `dir` and use "/" (they become parts of a mate://app URL).
//   - `vtube` is the VTube Studio file that belongs to the model (<model name>.vtube.json), else the first one found.
//   - Walks breadth-first, a few levels deep, and never follows links or opens folders whose name starts with a dot,
//     so a model folder cannot lead the scan out of itself or into a huge tree.
//   - `truncated` says the walk stopped early because a limit was reached.
function scanModelFolder(dir, { modelName = '', maxDepth = 3, maxEntries = 2000, maxFiles = 400 } = {}) {
  const result = { expressions: [], motions: [], vtube: '', truncated: false }
  const vtubes = []
  const queue = [{ rel: '', depth: 0 }]
  let seen = 0
  while (queue.length) {
    const { rel, depth } = queue.shift()
    let entries
    try {
      entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true })
    } catch {
      continue // A folder that cannot be read is skipped.
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    for (const entry of entries) {
      if (++seen > maxEntries) {
        result.truncated = true
        queue.length = 0
        break
      }
      if (entry.isSymbolicLink()) continue
      const relative = rel ? rel + '/' + entry.name : entry.name
      if (entry.isDirectory()) {
        if (depth < maxDepth && !entry.name.startsWith('.')) queue.push({ rel: relative, depth: depth + 1 })
      } else if (entry.isFile()) {
        if (EXPRESSION.test(entry.name)) {
          if (result.expressions.length < maxFiles) result.expressions.push(relative)
          else result.truncated = true
        } else if (MOTION.test(entry.name)) {
          if (result.motions.length < maxFiles) result.motions.push(relative)
          else result.truncated = true
        } else if (VTUBE.test(entry.name)) {
          vtubes.push(relative)
        }
      }
    }
  }
  const base = String(modelName).replace(/\.model3\.json$/i, '').toLowerCase()
  const own = base && vtubes.find(file => file.split('/').pop().toLowerCase() === base + '.vtube.json')
  result.vtube = own || vtubes[0] || ''
  return result
}

module.exports = { scanModelFolder }
