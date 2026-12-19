// The hidden page that makes gallery portraits: it opens one model at a time, draws it once at low quality and sends
// the cropped picture back (see previewer.cjs). It never shows anything and keeps nothing between models.
import { portraitOf } from './portrait-canvas.mjs'

const LOW = { textureCap: 512, antialias: false }
let coreLoaded = false

async function loadCore() {
  await new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = './core/cubism.js'
    script.onload = () => { script.remove(); resolve() }
    script.onerror = () => { script.remove(); reject(new Error('Could not load Cubism Core.')) }
    document.head.append(script)
  })
  if (!window.Live2DCubismCore) throw new Error('This script did not initialize Cubism Core.')
  coreLoaded = true
}

async function portraitFor({ url, name, kind }) {
  let candidate
  if (kind === 'live2d') {
    if (!coreLoaded) await loadCore()
    const { loadLive2D } = await import('./live2d.js')
    candidate = await loadLive2D(url, { ...LOW, extras: null })
  } else if (kind === 'vrm' || kind === 'gltf' || kind === 'basic3d') {
    const { load3D } = await import('./models.js')
    candidate = await load3D(url, name.toLowerCase().endsWith('.vrm'), { ...LOW, format: /\.(fbx|obj|dae)$/i.exec(name)?.[1].toLowerCase() ?? null })
  } else {
    throw new Error('Not a model.')
  }
  try {
    candidate.draw(0, 330, 420)
    return portraitOf(candidate.view, { allowEmpty: false })
  } finally {
    candidate.dispose()
  }
}

// Turns an FBX model into a VRM file. Textures sit in other folders of a Unity package, so each file the model asks for is
// looked up by its name among the pictures found under the model's folder. -> { bytes } | { needs } | { error }
async function convertFor({ url, name, dirUrl, textures = {}, picks = {} }) {
  const { LoadingManager } = await import('three')
  const { inspectSkeleton, exportVRM } = await import('./vrm-export.mjs')
  const { matchTexture } = await import('./texture-match.mjs')
  const manager = new LoadingManager()
  manager.setURLModifier(requested => {
    if (/^(data|blob):/.test(requested)) return requested
    const file = decodeURIComponent(requested.split(/[?#]/)[0]).split(/[\\/]/).pop().toLowerCase()
    const key = matchTexture(textures, file)
    const found = key ? textures[key] : null
    return found ? dirUrl + found.split('/').map(encodeURIComponent).join('/') : requested
  })
  // Photoshop textures (common in Unity projects): read the flattened picture and shrink it to at most 2048 px.
  const { Loader, Texture } = await import('three')
  const { decodePsd } = await import('./psd.mjs')
  class PsdLoader extends Loader {
    load(fileUrl, onLoad, onProgress, onError) {
      const texture = new Texture()
      fetch(this.manager.resolveURL(fileUrl)).then(r => r.arrayBuffer()).then(buffer => {
        const { width, height, data } = decodePsd(new Uint8Array(buffer))
        const full = document.createElement('canvas')
        full.width = width; full.height = height
        full.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0)
        const scale = Math.min(1, 2048 / Math.max(width, height))
        const small = document.createElement('canvas')
        small.width = Math.max(1, Math.round(width * scale)); small.height = Math.max(1, Math.round(height * scale))
        small.getContext('2d').drawImage(full, 0, 0, small.width, small.height)
        texture.image = small
        texture.needsUpdate = true
        onLoad?.(texture)
      }).catch(error => { console.warn('Picture not read:', fileUrl.split('/').pop(), error?.message); onError?.(error) })
      return texture
    }
  }
  manager.addHandler(/\.psd$/i, new PsdLoader(manager))
  // A plain GLB/glTF (not yet a VRM) loads through its own loader; its pictures are inside the file, the rest is the same.
  let root
  if (/\.(glb|gltf)$/i.test(name)) {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
    root = (await new GLTFLoader(manager).loadAsync(url)).scene
  } else {
    const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js')
    root = await new FBXLoader(manager).loadAsync(url)
  }
  // The loader is done before the pictures it asked for are: wait for every picture still being read (a big avatar has several
  // large ones), and give up on them after 20 s.
  const unread = map => !(map.image && (map.image.width || map.image.naturalWidth))
  const maps = []
  // Meshes often share one material; list each (material, slot) once, or the unreadable-picture pass below would meet a slot it
  // already emptied and fail.
  const seenMaterials = new Set()
  root.traverse(node => {
    for (const material of [node.material].flat()) {
      if (!material || seenMaterials.has(material)) continue
      seenMaterials.add(material)
      for (const key of Object.keys(material)) if (material[key]?.isTexture) maps.push([material, key])
    }
  })
  if (maps.some(([material, key]) => unread(material[key]))) {
    await new Promise(resolve => {
      const timer = setTimeout(resolve, 20000)
      const check = () => { if (!maps.some(([material, key]) => unread(material[key]))) { clearTimeout(timer); resolve() } else setTimeout(check, 100) }
      check()
    })
  }
  // A picture that could not be read is left out rather than stopping the conversion, and counted so the person is told.
  let dropped = 0
  for (const [material, key] of maps) if (unread(material[key])) { material[key] = null; dropped++ }
  // FBX files often carry a white emissive colour with no picture; exported, it would make the whole model glow white.
  root.traverse(node => {
    for (const material of [node.material].flat()) if (material?.emissive && !material.emissiveMap) material.emissive.setRGB(0, 0, 0)
  })
  // A coloured picture already carries its colour; the file's default grey on top of it would turn skin and hair muddy dark.
  const { pictureIsWhite } = await import('./material-tint.mjs')
  const sample = document.createElement('canvas')
  sample.width = sample.height = 16
  const sampler = sample.getContext('2d', { willReadFrequently: true })
  for (const material of seenMaterials) {
    const image = material.map?.image
    if (!image || !material.color) continue
    try {
      sampler.clearRect(0, 0, 16, 16)
      sampler.drawImage(image, 0, 0, 16, 16)
      if (!pictureIsWhite(sampler.getImageData(0, 0, 16, 16).data)) material.color.setRGB(1, 1, 1)
    } catch { /* picture not readable: keep the colour as it is */ }
  }
  // Some FBX files load with a whole skeleton per mesh; fold them into one so every part follows the same bones.
  const { dedupeSkeleton } = await import('./skeleton-dedupe.mjs')
  dedupeSkeleton(root)
  const found = inspectSkeleton(root)
  const bones = []
  root.traverse(node => { if (node.isBone) bones.push(node) })
  if (!bones.length) return { error: 'This model has no skeleton, so it cannot become a VRM avatar.' }
  const nodes = {}
  for (const [bone, boneName] of Object.entries(picks)) {
    const node = bones.find(candidate => candidate.name === boneName)
    if (node) nodes[bone] = node
  }
  const missing = found.missing.filter(bone => !nodes[bone])
  if (missing.length) return { needs: { missing, bones: [...new Set(bones.map(bone => bone.name))] } }
  const bytes = await exportVRM(root, { title: name.replace(/\.[^.]+$/, ''), nodes })
  return { bytes, dropped }
}

window.preview.onLoad(async job => {
  if (job.mode === 'convert') {
    let answer
    try {
      answer = await convertFor(job)
    } catch (cause) {
      answer = { error: String(cause?.message ?? cause).slice(0, 200) }
    }
    await window.preview.converted(job.token, answer)
    return
  }
  let dataUrl = null, error = null
  try {
    dataUrl = await portraitFor(job)
    if (!dataUrl) error = 'The model drew nothing.'
  } catch (cause) {
    error = String(cause?.message ?? cause).slice(0, 200)
  }
  await window.preview.result(job.token, dataUrl, error)
})
window.preview.ready()
