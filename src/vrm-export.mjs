// Writes a VRM 1.0 file from a loaded plain 3D model (FBX/OBJ/DAE): standard bones from humanoid-map.mjs, face shapes from vrm-expressions.mjs.
// The model is turned to face +Z and scaled to metres if it clearly is not, because that is what a VRM must be.
import { Box3, Float32BufferAttribute, Group, Quaternion, Scene, Vector3 } from 'three'
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js'
import { mapHumanoid, REQUIRED } from './humanoid-map.mjs'
import { mapExpressions, synthesizeMoods } from './vrm-expressions.mjs'
import { findSpringChains, namedChains, SPRING_SETTINGS } from './vrm-springs.mjs'

// -> { complete, missing, bones } without exporting: the check the gallery makes before offering the conversion.
export function inspectSkeleton(root) {
  const objects = []
  root.traverse(node => { if (node.isBone) objects.push(node) })
  const bones = objects.map(node => ({ name: node.name, parent: objects.indexOf(node.parent) }))
  const result = mapHumanoid(bones)
  const byName = {}
  for (const [key, index] of Object.entries(result.bones)) byName[key] = objects[index]
  return { ...result, nodes: byName, hasMeshes: objectsHaveSkin(root) }
}

function objectsHaveSkin(root) {
  let skinned = false
  root.traverse(node => { if (node.isSkinnedMesh) skinned = true })
  return skinned
}

// `nodes` may carry the person's own picks for bones the names did not settle (vrmName -> Object3D).
// `colliders` ({ bone, shape } from the model's maker) and `follows` ({ bone, source, weight }) come from a .pmx.
export async function exportVRM(root, { title = 'Avatar', nodes: picks = {}, mapped = null, toon = new Map(), physics = [], colliders: own = [], follows = [] } = {}) {
  const found = inspectSkeleton(root)
  const humanNodes = { ...(mapped ?? found.nodes), ...picks } // `mapped`: a complete map from the model's maker replaces the guess
  const missing = REQUIRED.filter(name => !humanNodes[name])
  if (missing.length) { const error = new Error('Missing bones: ' + missing.join(', ')); error.missing = missing; throw error }

  // The model is moved into a scene of its own (turned and scaled there), so pass one the caller is finished with.
  const scene = new Scene()
  const holder = new Group()
  holder.add(root)
  scene.add(holder)
  scene.updateMatrixWorld(true)
  const size = new Box3().setFromObject(root).getSize(new Vector3())
  if (size.y > 10) holder.scale.setScalar(0.01) // centimetres
  scene.updateMatrixWorld(true)
  const left = new Vector3(), right = new Vector3()
  humanNodes.leftHand.getWorldPosition(left)
  humanNodes.rightHand.getWorldPosition(right)
  if (left.x < right.x) holder.rotation.y = Math.PI // a VRM faces +Z, so its left hand is on +X
  scene.updateMatrixWorld(true)

  const morphNames = []
  root.traverse(node => { if (node.isMesh && node.morphTargetDictionary) morphNames.push(...Object.keys(node.morphTargetDictionary)) })
  const expressionMap = mapExpressions(morphNames)
  const mixedMoods = synthesizeMoods(morphNames, expressionMap)
  pruneMorphs(root, new Set([...Object.values(expressionMap).flat(), ...Object.values(mixedMoods).flat().map(([name]) => name)])) // face shapes nothing uses only make the file bigger
  const height = new Box3().setFromObject(scene).getSize(new Vector3()).y || 1.6 // metres, after scaling
  const colliders = own.length ? own : bodyColliders(humanNodes, height, holder.scale.x)

  shrinkTextures(root)
  const allMeshes = []
  root.traverse(node => { if (node.isMesh) allMeshes.push(node) })
  const allBones = []
  root.traverse(node => { if (node.isBone) allBones.push(node) })
  const boneList = allBones.map(node => ({ name: node.name, original: node.userData?.name, parent: allBones.indexOf(node.parent) }))
  const humanIndices = Object.values(humanNodes).map(node => allBones.indexOf(node))
  // What the model's maker set to sway is used whole; only without it is it guessed from bone names.
  const made = namedChains(boneList, physics, humanIndices)
  const springChains = made.length ? made : findSpringChains(boneList, humanIndices)

  const exporter = new GLTFExporter()
  // three-vrm draws only the first third of an outlined piece whose triangles are not indexed (FBX pieces usually are not).
  root.traverse(node => {
    const geometry = node.isMesh ? node.geometry : null
    if (geometry && !geometry.index && [node.material].flat().some(material => toon.get(material)?.outline)) {
      geometry.setIndex(Array.from({ length: geometry.attributes.position.count }, (_, i) => i))
    }
  })
  const unityToon = new Map() // exported material -> its Unity toon settings, with the shade picture already written
  exporter.register(writer => ({
    async writeMaterialAsync(material, materialDef) {
      const settings = toon.get(material)
      if (!settings) return
      const map = settings.shade?.map
      let shadeMap
      if (map && map !== 'main') {
        shadeMap = { index: await writer.processTextureAsync(map) }
        writer.applyTextureTransform(shadeMap, map)
      }
      const matcap = settings.matcap ? { index: await writer.processTextureAsync(settings.matcap) } : undefined
      unityToon.set(materialDef, { ...settings, shadeMap, matcap })
    },
    afterParse() {
      const json = writer.json
      const index = object => writer.nodeMap.get(object)
      const humanBones = {}
      for (const [key, object] of Object.entries(humanNodes)) if (index(object) !== undefined) humanBones[key] = { node: index(object) }
      const preset = {}
      for (const [expression, names] of Object.entries(expressionMap)) {
        const binds = []
        root.traverse(node => {
          if (!node.isMesh || !node.morphTargetDictionary || index(node) === undefined) return
          for (const name of names) if (name in node.morphTargetDictionary) binds.push({ node: index(node), index: node.morphTargetDictionary[name], weight: 1 })
        })
        if (binds.length) preset[expression] = { morphTargetBinds: binds }
      }
      for (const [expression, parts] of Object.entries(mixedMoods)) {
        const binds = []
        root.traverse(node => {
          if (!node.isMesh || !node.morphTargetDictionary || index(node) === undefined) return
          for (const [name, weight] of parts) if (name in node.morphTargetDictionary) binds.push({ node: index(node), index: node.morphTargetDictionary[name], weight })
        })
        if (binds.length) preset[expression] = { morphTargetBinds: binds }
      }
      json.extensions = json.extensions ?? {}
      const vrm = {
        specVersion: '1.0',
        // The real licence is unknown, so the strictest answers are written; the owner can loosen them in a VRM editor.
        meta: {
          name: title, version: '1', authors: ['Unknown'], licenseUrl: 'https://vrm.dev/licenses/1.0/',
          avatarPermission: 'onlyAuthor', commercialUsage: 'personalNonProfit', creditNotation: 'required', allowRedistribution: false, modification: 'prohibited',
        },
        firstPerson: { meshAnnotations: allMeshes.filter(mesh => index(mesh) !== undefined).map(mesh => ({ node: index(mesh), type: 'auto' })) },
        humanoid: { humanBones },
        expressions: { preset },
      }
      // Eyes that follow a look target, when the model has eye bones to turn.
      if (humanBones.leftEye && humanBones.rightEye) {
        const range = { inputMaxValue: 90, outputScale: 10 }
        vrm.lookAt = { type: 'bone', offsetFromHeadBone: [0, 0.06, 0], rangeMapHorizontalInner: range, rangeMapHorizontalOuter: range, rangeMapVerticalDown: range, rangeMapVerticalUp: range }
      }
      json.extensions.VRMC_vrm = vrm
      writer.extensionsUsed.VRMC_vrm = true
      const springs = springChains.map(chain => ({ name: chain.name, chain, joints: chain.joints.map(i => index(allBones[i])) }))
        .filter(spring => spring.joints.every(joint => joint !== undefined))
        .map(({ name, chain, joints }) => ({
          name,
          collide: chain.collide ?? true,
          solids: chain.solids,
          joints: joints.map((node, i) => ({ node, hitRadius: chain.hitRadius ?? 0.02, gravityDir: [0, chain.up ? 1 : -1, 0], ...(chain.settings ?? SPRING_SETTINGS[chain.kind]), ...chain.each?.[i] })),
        }))
      if (springs.length) {
        const shapes = colliders.map(c => ({ node: index(c.bone), shape: c.shape }))
        const kept = shapes.filter(c => c.node !== undefined)
        // Chains that avoid the same shapes share a group. A chain with no list of its own avoids all of them.
        const groups = [], seen = new Map()
        const group = solids => {
          const list = (solids ?? shapes.map((_, i) => i)).map(i => kept.indexOf(shapes[i])).filter(i => i >= 0)
          if (!list.length) return undefined
          const key = list.join()
          if (!seen.has(key)) { seen.set(key, groups.length); groups.push({ name: groups.length ? `body ${groups.length + 1}` : 'body', colliders: list }) }
          return seen.get(key)
        }
        const written = springs.map(({ collide, solids, ...spring }) => {
          const n = collide ? group(solids) : undefined
          return n === undefined ? spring : { ...spring, colliderGroups: [n] }
        })
        json.extensions.VRMC_springBone = { specVersion: '1.0', springs: written }
        if (kept.length) json.extensions.VRMC_springBone.colliders = kept
        if (groups.length) json.extensions.VRMC_springBone.colliderGroups = groups
        writer.extensionsUsed.VRMC_springBone = true
      }
      for (const { bone, source, weight } of follows) {
        if (index(bone) === undefined || index(source) === undefined) continue
        const node = json.nodes[index(bone)]
        node.extensions = { ...node.extensions, VRMC_node_constraint: { specVersion: '1.0', constraint: { rotation: { source: index(source), weight } } } }
        writer.extensionsUsed.VRMC_node_constraint = true
      }
      // A toon look: lit colour is the picture, shaded colour is the same picture a little darker.
      const mtoon = (json.materials ?? []).length > 0
      for (const material of json.materials ?? []) {
        const base = material.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1]
        const texture = material.pbrMetallicRoughness?.baseColorTexture
        const { shade, shadeMap, outline, shift = -0.1, toony = 0.85, matcap } = unityToon.get(material) ?? {}
        material.extensions = { ...material.extensions, VRMC_materials_mtoon: {
          specVersion: '1.0',
          ...shadeSettings(shade, shadeMap, base, texture),
          shadingToonyFactor: toony,
          shadingShiftFactor: shift,
          ...(matcap ? { matcapTexture: matcap, matcapFactor: [1, 1, 1] } : {}),
          ...(outline ? { outlineWidthMode: outline.screen ? 'screenCoordinates' : 'worldCoordinates', outlineWidthFactor: outline.width, outlineColorFactor: outline.color, outlineLightingMixFactor: 0 } : {}),
        } }
      }
      if (mtoon) writer.extensionsUsed.VRMC_materials_mtoon = true
    },
  }))
  return await new Promise((resolve, reject) => exporter.parse(scene, resolve, reject, { binary: true, onlyVisible: false, trs: false, maxTextureSize: 2048 }))
}

// The dark side of a material: Unity's own shade when it was noted, otherwise the same picture a little darker.
function shadeSettings(shade, shadeMap, base, texture) {
  if (!shade) {
    return {
      // Always scaled by the material's own colour: a grey hoodie on a white picture must shade darker than it lights, or
      // the lit side looks dim and the underside looks bright (it read as lit from below).
      shadeColorFactor: [base[0] * 0.78, base[1] * 0.74, base[2] * 0.82],
      ...(texture ? { shadeMultiplyTexture: { index: texture.index } } : {}),
    }
  }
  const map = shade.map === 'main' ? texture : shadeMap
  return {
    // A strength under 1 lets some of the lit colour through, as the Unity shader does.
    shadeColorFactor: shade.color.map((value, i) => base[i] * (1 - shade.strength) + (shade.tint ? base[i] : 1) * value * shade.strength),
    ...(map ? { shadeMultiplyTexture: map } : {}),
  }
}

// Pictures without see-through parts are stored as JPEG, which is far smaller than PNG for painted textures. A picture used by any
// see-through material stays PNG so its edges keep their cut-out.
function shrinkTextures(root) {
  const needsAlpha = new Set(), seen = new Set()
  root.traverse(node => {
    for (const material of [node.material].flat()) {
      if (!material || !material.map) continue
      seen.add(material.map)
      if (material.transparent || material.alphaTest > 0) needsAlpha.add(material.map)
    }
  })
  for (const map of seen) map.userData.mimeType = needsAlpha.has(map) ? 'image/png' : 'image/jpeg'
}

// Removes morph targets whose name is not in `keep`, from every mesh (the model is thrown away after export).
function pruneMorphs(root, keep) {
  root.traverse(node => {
    if (!node.isMesh || !node.morphTargetDictionary) return
    const names = Object.keys(node.morphTargetDictionary)
    const kept = names.filter(name => keep.has(name))
    const geometry = node.geometry
    for (const key of Object.keys(geometry.morphAttributes)) {
      const old = geometry.morphAttributes[key]
      geometry.morphAttributes[key] = kept.map(name => old[node.morphTargetDictionary[name]])
      if (!kept.length) delete geometry.morphAttributes[key]
    }
    node.morphTargetDictionary = kept.length ? Object.fromEntries(kept.map((name, i) => [name, i])) : undefined
    node.morphTargetInfluences = kept.length ? kept.map(() => 0) : undefined
  })
}

// Invisible shapes on the head, body and upper legs that hair and cloth cannot swing through. Sizes follow the model's height;
// a collider's radius is in metres but its offset is in the bone's own units, which are centimetres when the model was scaled.
function bodyColliders(humanNodes, height, scale) {
  const out = []
  const q = new Quaternion(), up = new Vector3(), p = new Vector3(), a = new Vector3()
  const local = (bone, towards, length) => { // `length` metres along world direction `towards`, in the bone's local units
    bone.getWorldQuaternion(q).invert()
    return up.copy(towards).applyQuaternion(q).multiplyScalar(length / scale).toArray()
  }
  const worldUp = new Vector3(0, 1, 0)
  if (humanNodes.head) out.push({ bone: humanNodes.head, shape: { sphere: { offset: local(humanNodes.head, worldUp, 0.05 * height), radius: 0.045 * height } } })
  const body = humanNodes.spine
  if (body) out.push({ bone: body, shape: { capsule: { offset: [0, 0, 0], radius: 0.05 * height, tail: local(body, worldUp, 0.2 * height) } } })
  for (const side of ['left', 'right']) {
    const upper = humanNodes[side + 'UpperLeg'], lower = humanNodes[side + 'LowerLeg']
    if (!upper || !lower) continue
    upper.getWorldPosition(p); lower.getWorldPosition(a)
    const length = p.distanceTo(a)
    out.push({ bone: upper, shape: { capsule: { offset: [0, 0, 0], radius: 0.04 * height, tail: local(upper, a.sub(p).normalize(), length) } } })
  }
  return out
}
