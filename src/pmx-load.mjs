// Fetches a .pmx model in the page and builds it (pmx.mjs), finding its pictures beside the model file. `fallback(name)` may
// give another address for a picture that is not where the model says (the conversion's by-name search).
import { LoadingManager, TextureLoader } from 'three'
import { TGALoader } from 'three/addons/loaders/TGALoader.js'
import { parsePMX, buildPMX } from './pmx.mjs'

export async function loadPMX(url, { manager = new LoadingManager(), fallback = () => null } = {}) {
  if (!manager.getHandler('a.tga')) manager.addHandler(/\.tga$/i, new TGALoader(manager))
  const response = await fetch(url)
  if (!response.ok) throw new Error('The model file could not be read.')
  const read = address => (manager.getHandler(address) ?? new TextureLoader(manager)).loadAsync(address).catch(() => null)
  // `path` comes from safeTexturePath, so it stays inside the model's folder.
  return buildPMX(parsePMX(await response.arrayBuffer()), async path => {
    const beside = new URL(path.split('/').map(encodeURIComponent).join('/'), new URL(url, globalThis.location?.href)).href
    const found = await read(beside)
    if (found) return found
    const other = fallback(path.split('/').pop())
    return other ? read(other) : null
  })
}
