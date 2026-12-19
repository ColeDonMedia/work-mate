const { join, relative, isAbsolute, sep } = require('node:path')
const { readdir, readFile, realpath } = require('node:fs/promises')
const { saveFile } = require('./save-file.cjs')
const { t, T } = require('./i18n.cjs')

const names = [T('Show full body'), T('Greeting'), T('Peace sign'), T('Shoot'), T('Spin'), T('Model pose'), T('Squat')]
const motions = names.map((name, index) => ({
  id: '0' + (index + 1),
  name,
  filename: 'VRMA_0' + (index + 1) + '.vrma',
}))

async function findPack(folder) {
  const root = await realpath(folder)
  for (const subfolder of ['vrma', join('VRMA_MotionPack', 'vrma'), '.']) {
    try {
      const directory = await realpath(join(root, subfolder))
      const path = relative(root, directory)
      if (isAbsolute(path) || path === '..' || path.startsWith('..' + sep)) continue
      const entries = await readdir(directory, { withFileTypes: true })
      const files = new Map(entries.filter(entry => entry.isFile()).map(entry => [entry.name.toLowerCase(), entry.name]))
      if (motions.every(motion => files.has(motion.filename.toLowerCase()))) {
        return { directory, files }
      }
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error
    }
  }
  throw new Error(t('Select the extracted VRoid animation pack or its vrma folder containing all seven files.'))
}

function createVRoidPack(settingsPath, base) {
  let installed
  let checked = false

  function choices() {
    return motions.map(({ id, name }) => ({ id, name: t(name), url: installed ? base + '/vroid-motion/' + id : null }))
  }

  return {
    async getChoices() {
      if (!checked) {
        try {
          installed = await findPack(await readFile(settingsPath, 'utf8'))
        } catch {
          // The saved folder may have been moved or removed.
        }
        checked = true
      }
      return choices()
    },
    async install(folder) {
      const pack = await findPack(folder)
      await saveFile(settingsPath, pack.directory)
      installed = pack
      checked = true
      return choices()
    },
    async fileFor(id) {
      const motion = motions.find(choice => choice.id === id)
      if (!installed || !motion) return null
      const file = join(installed.directory, installed.files.get(motion.filename.toLowerCase()))
      return await realpath(file) === file ? file : null
    },
  }
}

module.exports = { createVRoidPack }
