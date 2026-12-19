// A gentle warning when the computer is running low on memory as characters are added.
// It never stops anything: there is no limit on how many characters can be open.
const { t, tp } = require('./i18n.cjs')
const GB = 1024 ** 3
const MIN_FREE = 1.5 * GB // below this much free memory, adding more is likely to slow the computer
const MIN_FREE_SHARE = 0.1 // or below this share of all memory, for machines with plenty
const MIN_APP = 1 * GB // below this, other programs are the cause and closing a character would not help

function gigabytes(bytes) {
  return (Math.round(bytes / GB * 10) / 10).toFixed(1) + ' GB'
}

// { appBytes, freeBytes, totalBytes, characters } -> a short message, or null when memory is fine.
function memoryNotice({ appBytes, freeBytes, totalBytes, characters }) {
  const numbers = [appBytes, freeBytes, totalBytes]
  if (!numbers.every(value => Number.isFinite(value) && value >= 0) || !(totalBytes > 0)) return null
  if (freeBytes >= MIN_FREE && freeBytes / totalBytes >= MIN_FREE_SHARE) return null
  if (appBytes < MIN_APP) return null
  const several = Number.isFinite(characters) && characters > 1
  const vars = { free: gigabytes(freeBytes), used: gigabytes(appBytes) }
  if (!several) return t('Memory is running low: {free} free. Work Mate uses about {used}.', vars)
  return tp(characters, 'Memory is running low: {free} free. {n} character uses about {used}. Closing a character frees it.', 'Memory is running low: {free} free. {n} characters use about {used}. Closing a character frees it.', vars)
}

module.exports = { memoryNotice, MIN_FREE, MIN_FREE_SHARE, MIN_APP }
