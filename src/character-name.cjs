// The name a character window shows in the taskbar and Alt+Tab, made from its model's file name.
const { basename, extname } = require('node:path')

const APP_NAME = 'Work Mate'

// "6245c85b-Marin_bunny.vrm" -> "Marin bunny". Download sites prefix a short hex id and use underscores; neither belongs
// in a name. A file that is nothing but an id keeps it, so the title is never empty.
function characterName(path) {
  if (typeof path !== 'string' || !path) return ''
  const file = basename(path)
  let name = file.slice(0, file.length - extname(file).length)
  const stripped = name.replace(/^[0-9a-f]{8}[-_ ]+/i, '')
  if (stripped.trim()) name = stripped
  return name.replace(/_+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
}

const windowTitle = path => {
  const name = characterName(path)
  return name ? name + ' - ' + APP_NAME : APP_NAME
}

module.exports = { APP_NAME, characterName, windowTitle }
