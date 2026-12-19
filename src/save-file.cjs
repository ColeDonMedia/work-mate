const { dirname } = require('node:path')
const { randomUUID } = require('node:crypto')
const { mkdir, rename, rm, writeFile } = require('node:fs/promises')

// On Windows, renaming over a file that another program has open at that moment (a scanner, a sync tool, a backup) fails
// with one of these and works a moment later. Giving up at once would silently lose the save.
const BUSY = new Set(['EPERM', 'EBUSY', 'EACCES'])
const ATTEMPTS = 6, WAIT_MS = 20
const pause = ms => new Promise(done => setTimeout(done, ms))

async function renameWhenFree(from, to) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await rename(from, to)
    } catch (error) {
      if (!BUSY.has(error?.code) || attempt >= ATTEMPTS) throw error
      await pause(WAIT_MS * attempt)
    }
  }
}

async function saveFile(path, data) {
  await mkdir(dirname(path), { recursive: true })
  const temporary = path + '.' + randomUUID()
  try {
    await writeFile(temporary, data)
    await renameWhenFree(temporary, path)
  } finally {
    await rm(temporary, { force: true })
  }
}

module.exports = { saveFile }
