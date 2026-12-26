// The hidden page that makes gallery portraits: it opens one model at a time, draws it once at low quality and sends
// the cropped picture back (see previewer.cjs). It never shows anything and keeps nothing between models.
import { portraitOf } from './portrait-canvas.mjs'
import { hintNodes, materialNote, followsHead } from './unity-apply.mjs'
import { hiddenMeshes } from './unity-hidden.mjs'
import { HIDDEN_FLAG } from './parts.mjs'
import { REQUIRED } from './humanoid-map.mjs'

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
    candidate = await load3D(url, name.toLowerCase().endsWith('.vrm'), { ...LOW, format: /\.(fbx|obj|dae|pmx)$/i.exec(name)?.[1].toLowerCase() ?? null })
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
// Gives each material the picture and settings Unity had for it. Returns the materials whose colour Unity decided.
async function applyUnityMaterials(root, unity, dirUrl, manager) {
  const { TextureLoader, SRGBColorSpace, RepeatWrapping, DoubleSide, Color } = await import('three')
  const materials = new Set()
  root.traverse(node => { for (const material of [node.material].flat()) if (material) materials.add(material) })
  const loaded = new Map()
  const coloured = new Set()
  const toon = new Map(), glowing = new Set()
  const clamp = value => Math.min(1, Math.max(0, value))
  const linear = rgb => new Color().setRGB(clamp(rgb[0]), clamp(rgb[1]), clamp(rgb[2]), SRGBColorSpace).toArray()
  // A picture from the package, set up like the main one. null when the path is unsafe or it cannot be read.
  const pictureAt = async (path, note) => {
    if (!path || path.split('/').includes('..')) return null
    const url = dirUrl + path.split('/').map(encodeURIComponent).join('/')
    const loader = manager.getHandler(url) ?? new TextureLoader(manager)
    if (!loaded.has(url)) loaded.set(url, await loader.loadAsync(url).catch(() => null))
    const picture = loaded.get(url)
    if (!picture) return null
    const map = picture.clone()
    map.colorSpace = SRGBColorSpace
    map.wrapS = map.wrapT = RepeatWrapping
    map.repeat.fromArray(note.scale)
    map.offset.fromArray(note.offset)
    map.needsUpdate = true
    return map
  }
  for (const material of materials) {
    const note = materialNote(unity, material.name)
    if (!note) continue
    const picture = await pictureAt(note.texture, note)
    if (picture) material.map = picture
    const color = note.toon?.color ?? note.color
    if (color && material.color) {
      material.color.setRGB(clamp(color[0]), clamp(color[1]), clamp(color[2]), SRGBColorSpace)
      coloured.add(material)
    }
    const { shade, outline, glow } = note.toon ?? {}
    const extra = {}
    if (shade) {
      const map = shade.map === 'main' || !shade.map ? shade.map : await pictureAt(shade.map, note)
      // A shade picture that cannot be read leaves the usual shade rather than a flat colour.
      if (!shade.map || map) extra.shade = { color: linear(shade.color), map, tint: shade.tint === true, strength: clamp(shade.strength) }
    }
    if (outline && outline.width > 0) extra.outline = { width: Math.min(0.02, outline.width), color: linear(outline.color) }
    if (extra.shade || extra.outline) toon.set(material, extra)
    if (glow && material.emissive) {
      const map = glow.map ? await pictureAt(glow.map, note) : null
      if (!glow.map || map) {
        material.emissive.fromArray(linear(glow.color))
        material.emissiveMap = map
        material.emissiveIntensity = 1
        glowing.add(material)
      }
    }
    if (note.mode === 'cutout') { material.alphaTest = note.cutoff; material.transparent = false }
    else if (note.mode === 'blend') material.transparent = true
    if (note.doubleSided) material.side = DoubleSide
  }
  return { coloured, toon, glowing }
}

async function convertFor({ url, name, dirUrl, textures = {}, picks = {}, unity = null, auto = false }) {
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
  // Photoshop and TGA textures (common in Unity projects): read the picture and shrink it to at most 2048 px.
  const { Loader, Texture } = await import('three')
  const { decodePsd } = await import('./psd.mjs')
  const { TGALoader } = await import('three/addons/loaders/TGALoader.js')
  class CanvasLoader extends Loader {
    constructor(loadingManager, decode) { super(loadingManager); this.decode = decode }
    load(fileUrl, onLoad, onProgress, onError) {
      const texture = new Texture()
      fetch(this.manager.resolveURL(fileUrl)).then(r => r.arrayBuffer()).then(buffer => {
        const { width, height, data } = this.decode(buffer)
        const full = document.createElement('canvas')
        full.width = width; full.height = height
        full.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), width, height), 0, 0)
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
  // Pictures named by Unity's material notes are exact paths, so they get a manager that does not rename by file name.
  const exact = new LoadingManager()
  for (const target of [manager, exact]) {
    target.addHandler(/\.psd$/i, new CanvasLoader(target, buffer => decodePsd(new Uint8Array(buffer))))
    target.addHandler(/\.tga$/i, new CanvasLoader(target, buffer => new TGALoader().parse(buffer)))
  }
  // A plain GLB/glTF (not yet a VRM) loads through its own loader; its pictures are inside the file, the rest is the same.
  let root, pmx = null
  if (/\.pmx$/i.test(name)) {
    const { loadPMX } = await import('./pmx-load.mjs')
    pmx = await loadPMX(url, { manager: exact, fallback: file => {
      const key = matchTexture(textures, file.toLowerCase())
      return key ? dirUrl + textures[key].split('/').map(encodeURIComponent).join('/') : null
    } })
    root = pmx.root
  } else if (/\.(glb|gltf)$/i.test(name)) {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js')
    root = (await new GLTFLoader(manager).loadAsync(url)).scene
  } else {
    const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js')
    root = await new FBXLoader(manager).loadAsync(url)
  }
  const fromUnity = unity ? await applyUnityMaterials(root, unity, dirUrl, exact) : { coloured: new Set(), toon: new Map(), glowing: new Set() }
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
  let dropped = pmx?.dropped ?? 0
  for (const [material, key] of maps) if (unread(material[key])) { material[key] = null; dropped++ }
  // FBX files often carry a white emissive colour with no picture; exported, it would make the whole model glow white.
  root.traverse(node => {
    for (const material of [node.material].flat()) if (material?.emissive && !material.emissiveMap && !fromUnity.glowing.has(material)) material.emissive.setRGB(0, 0, 0)
  })
  // A coloured picture already carries its colour; the file's default grey on top of it would turn skin and hair muddy dark.
  const { pictureIsWhite } = await import('./material-tint.mjs')
  const sample = document.createElement('canvas')
  sample.width = sample.height = 16
  const sampler = sample.getContext('2d', { willReadFrequently: true })
  for (const material of seenMaterials) {
    const image = material.map?.image
    if (!image || !material.color || fromUnity.coloured.has(material)) continue
    try {
      sampler.clearRect(0, 0, 16, 16)
      sampler.drawImage(image, 0, 0, 16, 16)
      if (!pictureIsWhite(sampler.getImageData(0, 0, 16, 16).data)) material.color.setRGB(1, 1, 1)
    } catch { /* picture not readable: keep the colour as it is */ }
  }
  // Some FBX files load with a whole skeleton per mesh; fold them into one so every part follows the same bones.
  const { dedupeSkeleton } = await import('./skeleton-dedupe.mjs')
  if (!pmx) dedupeSkeleton(root) // a PMX is built with one skeleton
  const found = inspectSkeleton(root)
  const bones = []
  root.traverse(node => { if (node.isBone) bones.push(node) })
  if (!bones.length) return { error: 'This model has no skeleton, so it cannot become a VRM avatar.' }
  const mapped = pmx ? pmx.nodes : unity?.humanoid ? hintNodes(bones, unity.bones, REQUIRED) : null
  const nodes = {}
  for (const [bone, boneName] of Object.entries(picks)) {
    const node = bones.find(candidate => candidate.name === boneName)
    if (node) nodes[bone] = node
  }
  const human = { ...(mapped ?? found.nodes), ...nodes }
  const missing = REQUIRED.filter(bone => !human[bone])
  if (missing.length) return { needs: { missing, bones: [...new Set(bones.map(bone => bone.name))] } }
  // Converting without being asked: only something with a face to show, not a piece of clothing on a full skeleton.
  if (auto) {
    const meshes = []
    root.traverse(node => { if (node.isSkinnedMesh) meshes.push({ skinIndex: node.geometry.attributes.skinIndex.array, skinWeight: node.geometry.attributes.skinWeight.array, bones: node.skeleton.bones }) })
    if (!followsHead(meshes, human.head)) return { skip: true }
  }
  // What Unity had switched off stays in the file, marked, so it starts hidden and can be shown from the Parts menu.
  for (const mesh of hiddenMeshes(root, unity?.hidden)) mesh.userData[HIDDEN_FLAG] = true
  const bytes = await exportVRM(root, { title: name.replace(/\.[^.]+$/, ''), nodes, mapped, toon: pmx ? pmx.toon : fromUnity.toon, physics: pmx ? pmx.physics : unity?.physics, colliders: pmx?.colliders, follows: pmx?.follows })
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
