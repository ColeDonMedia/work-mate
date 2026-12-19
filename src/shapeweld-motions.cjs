const { join } = require('node:path')
const { readFile, readdir } = require('node:fs/promises')
const { t, T } = require('./i18n.cjs')

const catalog = new Map([
  ['Male_Idle', T('Idle')],
  ['Male_HappyIdle', T('Happy idle')],
  ['Catwalk_Idle', T('Catwalk')],
  ['Standard_Walk', T('Walk')],
  ['Happy', T('Happy')],
  ['Bashful', T('Bashful')],
  ['samba_dancing', T('Samba')],
  ['Male_WaveDance', T('Wave dance')],
  ['Bboy_Uprock', T('Uprock')],
  ['Male_Breakdance', T('Breakdance')],
  ['Backflip', T('Backflip')],
  ['Male_Run2Flip', T('Run and flip')],
])

// The clips ship in a `motions` folder that a build for sharing leaves out (their terms allow a personal copy only),
// so the list is whatever is on disk: no folder means no clips and no menu entry, never a broken one.
function createShapeweldMotions(directory, base) {
  // The files on disk by lower-case name, so a clip is found whatever the case of its file name; none if the folder is missing.
  async function filesOnDisk() {
    try {
      return new Map((await readdir(directory)).map(name => [name.toLowerCase(), name]))
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return new Map()
      throw error
    }
  }
  return {
    async getChoices() {
      const files = await filesOnDisk()
      return [...catalog]
        .filter(([id]) => files.has(id.toLowerCase() + '.vrma'))
        .map(([id, name]) => ({ id, name: t(name), url: base + '/shapeweld-motion/' + id }))
    },
    async load(id) {
      const file = catalog.has(id) ? (await filesOnDisk()).get(id.toLowerCase() + '.vrma') : null
      return file ? readFile(join(directory, file)) : null
    },
  }
}

module.exports = { createShapeweldMotions }
