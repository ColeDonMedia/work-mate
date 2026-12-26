// Which pieces of each model the person has hidden, kept in settings by model file. Capped, because the page sends it.
const MAX_MODELS = 200, MAX_PARTS = 300, MAX_ID = 120

const asMap = value => (value && typeof value === 'object' && !Array.isArray(value) ? value : {})
const cleanIds = ids => [...new Set(ids.filter(id => typeof id === 'string' && id && id.length <= MAX_ID))].slice(0, MAX_PARTS)

// null means nothing was ever chosen for this model (its own defaults apply); [] means everything is shown.
const readParts = (stored, path) => (Object.hasOwn(asMap(stored), path) && Array.isArray(stored[path]) ? cleanIds(stored[path]) : null)

// The stored map with this model's choice as the newest entry; the oldest entries go once there are too many.
// null forgets the choice, so the model's own defaults apply again.
function writeParts(stored, path, hidden) {
  if (typeof path !== 'string' || !path || (hidden !== null && !Array.isArray(hidden))) return asMap(stored)
  const rest = Object.entries(asMap(stored)).filter(([key]) => key !== path)
  if (hidden === null) return Object.fromEntries(rest)
  return Object.fromEntries([...rest, [path, cleanIds(hidden)]].slice(-MAX_MODELS))
}

// Keeps a choice with its model when the files are found again in a new folder.
function moveParts(stored, move) {
  return Object.fromEntries(Object.entries(asMap(stored)).map(([path, ids]) => [move(path), ids]))
}

module.exports = { readParts, writeParts, moveParts, MAX_MODELS }
