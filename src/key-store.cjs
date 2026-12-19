// Key store: keeps API keys encrypted on this PC with Windows' own protection (Electron safeStorage), in a file of its own,
// never in settings.json. Only the main process reads it; keys are never sent to a page, never logged, never shown again
// once saved (the pages only learn "a key is saved"). If encryption is not available, keys are refused rather than stored in the clear.
const { readFile, writeFile, rename, rm } = require('node:fs/promises')
const { randomUUID } = require('node:crypto')

// deps: path (the key file), safeStorage ({ isEncryptionAvailable, encryptString, decryptString })
function createKeyStore({ path, safeStorage }) {
  let cache = null // { id: base64 ciphertext }

  const available = () => { try { return !!safeStorage?.isEncryptionAvailable() } catch { return false } }
  async function load() {
    if (cache) return cache
    try {
      const parsed = JSON.parse(await readFile(path, 'utf8'))
      cache = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
    } catch { cache = {} }
    return cache
  }
  async function save() {
    const temp = path + '.' + randomUUID()
    await writeFile(temp, JSON.stringify(cache), 'utf8')
    await rename(temp, path).catch(async error => { await rm(temp, { force: true }).catch(() => {}); throw error })
  }

  return {
    available,
    async has(id) { return typeof (await load())[id] === 'string' },
    async ids() { return Object.keys(await load()) },
    // Saves a key; returns false when encryption is unavailable or the key is empty.
    async set(id, key) {
      const clean = String(key ?? '').trim()
      if (!clean || !available()) return false
      await load()
      cache[id] = safeStorage.encryptString(clean).toString('base64')
      await save()
      return true
    },
    // The key, or '' when there is none or it cannot be decrypted. Main process only.
    async get(id) {
      const stored = (await load())[id]
      if (typeof stored !== 'string' || !available()) return ''
      try { return safeStorage.decryptString(Buffer.from(stored, 'base64')) } catch { return '' }
    },
    async remove(id) {
      await load()
      if (!(id in cache)) return false
      delete cache[id]
      await save()
      return true
    },
  }
}

module.exports = { createKeyStore }
