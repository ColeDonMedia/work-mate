import {
  AmbientLight, Box3, DirectionalLight, Euler, Object3D, PerspectiveCamera, Quaternion, Scene, Sphere, Vector3,
  WebGLRenderer, AnimationMixer,
} from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { reduceDetail } from './mesh-detail.mjs'
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm'
import { fitTexture, textureBytes } from './texture-limit.mjs'
import { t, T } from './i18n.cjs'
import { createLife } from './idle-life.mjs'
import { bustFrame, waistFrame, normalizeFraming, placement, turnAbout, wrapTurn } from './framing.mjs'
import { regionFromHead } from './hit-regions.mjs'
import { easeToward } from './expression-match.mjs'
import { findSwayBones, swayAngles } from './extra-sway.mjs'
import { listParts, applyParts, togglePart, hiddenIds } from './parts.mjs'
import { lightRig } from './light-rig.mjs'

// Seconds one animation takes to blend into the next.
const FADE = 0.4
// How far the eyes may turn at the extremes of the pointer range: the sides of a gaze point at the
// distance of two radii, seen from the head (tan of about 28 degrees across, 16 up and down).
// How far the look-at point sits to the side and above or below, as a fraction of its distance: about 45 and 27 degrees at
// the extremes. Real models turn their eyes only a few degrees (VRoid: 10 degrees at 90), so a narrower aim would not show.
const GAZE_ACROSS = 1.0, GAZE_UP = 0.5
const FACE_RATE = 7 // how fast a face fades in or out: about a fifth of a second to settle
// A clip that moves the eyelids or the eyes itself is left alone while it plays.
const drivesBlink = clip => clip.tracks.some(track => /^VRMExpression_blink(Left|Right)?\.|\.morphTargetInfluences/i.test(track.name))
const drivesGaze = clip => clip.tracks.some(track => track.name.startsWith('VRMLookAtQuaternionProxy.'))

// A model's textures are often far larger than the window can show. Each one shrinks to fit `cap`
// right after the file is read and before the first draw, so the full-size copy never reaches the GPU.
// Only plain bitmaps are covered: KTX2 / Basis textures stay compressed on the GPU and are left alone.
// `bitmaps` lists every bitmap the model now holds, so the caller can close them when it is done.
async function limitTextures(parser, cap, onProgress) {
  const sources = new Set()
  for (const object of parser.associations.keys()) {
    if (object?.isTexture && object.source?.data instanceof ImageBitmap) sources.add(object.source)
  }
  const result = { textures: sources.size, shrunk: 0, failed: 0, bytesBefore: 0, bytesAfter: 0, bitmaps: [] }
  let done = 0
  for (const source of sources) {
    const original = source.data
    const fit = fitTexture(original.width, original.height, cap)
    result.bytesBefore += textureBytes(original.width, original.height)
    let kept = original
    if (fit.changed) {
      try {
        // Same options the loader used to decode it, so colours and transparency come out the same.
        kept = await createImageBitmap(original, {
          resizeWidth: fit.width, resizeHeight: fit.height, resizeQuality: 'high',
          premultiplyAlpha: 'none', colorSpaceConversion: 'none',
        })
        source.data = kept
        source.needsUpdate = true
        original.close()
        result.shrunk++
      } catch {
        kept = original // The texture stays at full size; the model still works.
        result.failed++
      }
    }
    result.bytesAfter += textureBytes(kept.width, kept.height)
    result.bitmaps.push(kept)
    onProgress?.({ stage: 'textures', done: ++done, total: sources.size })
  }
  return result
}

// FBX, OBJ and Collada files arrive as a plain group of meshes. This shapes the result like a glTF load, so the rest of the
// loader needs no special case. Textures are read from beside the file when the format points at them.
async function loadPlain(url, format) {
  let object
  if (format === 'fbx') {
    const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js')
    object = await new FBXLoader().loadAsync(url)
  } else if (format === 'pmx') {
    const { loadPMX } = await import('./pmx-load.mjs')
    object = (await loadPMX(url)).root
  } else if (format === 'obj') {
    const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js')
    object = await new OBJLoader().loadAsync(url)
  } else {
    const { ColladaLoader } = await import('three/addons/loaders/ColladaLoader.js')
    object = (await new ColladaLoader().loadAsync(url)).scene
  }
  return { scenes: [object], scene: object, animations: object.animations ?? [], parser: { associations: new Map() }, userData: {} }
}

// `antialias` smooths the model's edges; it can only be chosen here, so a change of quality loads the model again.
// The picture's size is set by draw(): the caller passes the pixel size it wants, so the pixel ratio stays 1.
// `format` is 'fbx', 'obj', 'dae' or 'pmx' for a model that is not glTF (loaded plainly: no face shapes or built-in motions).
// `triangleRatio` is the share of triangles to keep (see detail.cjs); 1 keeps them all.
export async function load3D(url, requireVrm, { textureCap = 1024, antialias = false, triangleRatio = 1, format = null, onProgress } = {}) {
  const renderer = new WebGLRenderer({ alpha: true, antialias, powerPreference: 'low-power' })
  renderer.setPixelRatio(1)
  const loader = new GLTFLoader()
  loader.register(parser => new VRMLoaderPlugin(parser, { autoUpdateHumanBones: false }))
  const draco = new DRACOLoader().setDecoderPath({
    js: './decoders/draco/draco_wasm_wrapper.js',
    wasm: './decoders/draco/draco_decoder.wasm',
  }).setWorkerLimit(1)
  const ktx2 = new KTX2Loader().setTranscoderPath('./decoders/basis/').setWorkerLimit(1).detectSupport(renderer)
  loader.setDRACOLoader(draco).setKTX2Loader(ktx2).setMeshoptDecoder(MeshoptDecoder)
  let scenes = [], root, mixer, activeClip, limited
  // How fast the active clip plays when it is a clip of the user's own (null for the built-in motions, which keep their pace),
  // and who to tell each time that clip has played through once.
  let activeScale = null, loopListener = null
  const dispose = () => {
    if (mixer) {
      mixer.stopAllAction()
      mixer.uncacheRoot(root)
    }
    const bitmaps = new Set()
    const rememberBitmap = value => {
      if (value?.isTexture && value.source.data instanceof ImageBitmap) bitmaps.add(value.source.data)
    }
    for (const scene of scenes) {
      scene.traverse(node => {
        if (!node.material) return
        for (const material of [node.material].flat()) {
          Object.values(material).forEach(rememberBitmap)
          for (const uniform of Object.values(material.uniforms ?? {})) rememberBitmap(uniform.value)
        }
      })
      VRMUtils.deepDispose(scene)
    }
    for (const bitmap of [...bitmaps, ...(limited?.bitmaps ?? [])]) bitmap.close()
    renderer.dispose()
    renderer.forceContextLoss()
  }

  try {
    onProgress?.({ stage: 'reading' })
    const gltf = format ? await loadPlain(url, format) : await loader.loadAsync(url)
    scenes = gltf.scenes
    limited = await limitTextures(gltf.parser, textureCap, onProgress)
    const vrm = gltf.userData.vrm
    root = vrm?.scene ?? gltf.scene
    if (requireVrm && !vrm) throw new Error(t('This file does not contain a VRM avatar.'))
    if (!root) throw new Error(t('The file contains no default scene.'))
    const detailStats = await reduceDetail(root, triangleRatio)
    if (vrm) VRMUtils.rotateVRM0(vrm)
    const motions = [{ name: T('Rest pose') }, ...gltf.animations.map((clip, index) => ({
      name: clip.name || t('Clip {n}', { n: index + 1 }), clip,
    }))]
    if (vrm) {
      motions.push({ name: T('Gentle idle'), preset: false }, { name: T('Wave'), preset: true },
        { name: T('Cheer'), preset: 'cheer' }, { name: T('Stretch'), preset: 'stretch' }, { name: T('Nod'), preset: 'nod' }, { name: T('Jump'), preset: 'jump' },
        { name: T('Bow'), preset: 'bow' }, { name: T('Clap'), preset: 'clap' }, { name: T('Shrug'), preset: 'shrug' },
        { name: T('Think'), preset: 'think' }, { name: T('Look around'), preset: 'look' }, { name: T('Dance'), preset: 'dance' })
    }
    // A VRM with no clips of its own starts in the gentle idle instead of a stiff rest pose.
    const idleIndex = vrm && !gltf.animations.length ? motions.findIndex(motion => motion.name === 'Gentle idle') : -1
    const defaultAnimation = idleIndex !== -1 ? idleIndex : gltf.animations.length ? 1 : 0
    if (idleIndex !== -1) {
      const { makeVRMMotion } = await import('./vrm-motions.js')
      motions[idleIndex].clip = makeVRMMotion(vrm, false)
    }
    // Idle life: eyelids and eyes are moved here unless the clip that is playing moves them itself.
    const life = createLife()
    let lifelike = true, blinkDriven = false, gazeDriven = false, blinkShown = false, gazeShown = false
    // Clips that are blending out. Each is stopped once its fade has run, so a clip never plays on unseen.
    let fading = []
    const settleFading = all => {
      const ended = all ? fading : fading.filter(entry => mixer.time >= entry.end)
      for (const entry of ended) {
        entry.action.stop()
        mixer.uncacheClip(entry.clip)
      }
      fading = all ? [] : fading.filter(entry => !ended.includes(entry))
    }
    // `scale` is the playing speed of a clip of the user's own; the model's own and the built-in motions pass null.
    const chooseClip = (clip, retargeted, fade = false, scale = null) => {
      const wasRetargeted = vrm?.humanoid.autoUpdateHumanBones
      // Two clips of the same kind blend. A switch between retargeted and plain clips resets the pose, so it cuts.
      const leaving = activeClip && clip && clip !== activeClip && fade && !!wasRetargeted === !!retargeted ? mixer.existingAction(activeClip) : null
      if (leaving) {
        leaving.fadeOut(FADE)
        fading.push({ action: leaving, clip: activeClip, end: mixer.time + FADE })
      } else if (activeClip) {
        mixer.stopAllAction()
        settleFading(true)
        mixer.uncacheClip(activeClip)
      }
      // A clip chosen again while it is still blending out is the same action, so it must not be stopped later.
      fading = fading.filter(entry => entry.clip !== clip)
      blinkDriven = !!clip && drivesBlink(clip)
      gazeDriven = !!clip && drivesGaze(clip)
      // A clip that moves the eyes itself takes over from here, so our blink and gaze target step aside without a reset.
      if (blinkDriven) blinkShown = false
      if (gazeDriven) {
        gazeShown = false
        if (vrm?.lookAt) vrm.lookAt.target = null
      }
      if (vrm) {
        if (wasRetargeted && !leaving) {
          vrm.humanoid.resetNormalizedPose()
          vrm.humanoid.resetRawPose()
          vrm.lookAt?.reset()
        }
        vrm.humanoid.autoUpdateHumanBones = !!retargeted
      }
      activeClip = clip
      activeScale = clip ? scale : null
      if (clip) {
        if (!mixer) {
          mixer = new AnimationMixer(root)
          // A looping clip reports each time it wraps round; only the clip that is playing now is passed on.
          mixer.addEventListener('loop', event => {
            if (event.action.getClip() === activeClip) loopListener?.(Math.max(1, Math.abs(event.loopDelta ?? 1)))
          })
        }
        const action = mixer.clipAction(clip)
        if (leaving) action.reset().fadeIn(FADE)
        if (scale) action.setEffectiveTimeScale(scale)
        action.play()
        mixer.update(0)
      }
      vrm?.update(0)
      if (wasRetargeted || retargeted) {
        root.updateMatrixWorld(true)
        // A blend keeps moving, so hair and cloth carry on instead of snapping back.
        if (!leaving) vrm.springBoneManager?.reset()
      }
    }
    chooseClip(motions[defaultAnimation].clip, idleIndex !== -1)
    root.updateMatrixWorld(true)
    const bounds = new Box3().setFromObject(root)
    if (bounds.isEmpty()) throw new Error(t('The model contains no visible geometry.'))
    const center = bounds.getCenter(new Vector3())
    const radius = Math.max(0.001, bounds.getBoundingSphere(new Sphere()).radius)
    // What the camera shows: the whole model, or (from the default pose) the head and shoulders. The head bone, when
    // there is one, says where the head is.
    const headBone = vrm?.humanoid?.getRawBoneNode('head')
    const headAt = new Vector3()
    const bust = bustFrame(bounds, headBone ? headBone.getWorldPosition(headAt) : null)
    const headBase = headBone ? headAt.y : 0 // the head bone's height in the default pose, to tell how tall the head is
    const hipsBone = vrm?.humanoid?.getRawBoneNode('hips')
    const waist = waistFrame(bounds, hipsBone ? hipsBone.getWorldPosition(new Vector3()) : null, headBone ? headAt : null)
    const frames = {
      full: { center, radius },
      waist: { center: new Vector3(waist.center.x, waist.center.y, waist.center.z), radius: waist.radius },
      bust: { center: new Vector3(bust.center.x, bust.center.y, bust.center.z), radius: bust.radius },
    }
    let framing = 'full', placed = false
    // The model turns about an upright axis through the middle of its bounds while the camera stays put, so the eyes
    // (which aim at the camera) keep looking at it and the whole-model frame stays valid at every angle.
    const baseYaw = root.rotation.y, basePosition = root.position.clone()
    let turn = 0
    const scene = new Scene()
    const fillLight = new AmbientLight(), key = new DirectionalLight()
    scene.add(root, fillLight, key)
    const setLighting = lightRig(root, key, fillLight)
    setLighting()
    const camera = new PerspectiveCamera(30)

    const playVRMA = vrm && (async (url, format, fade = false, scale = null) => {
      const { importVRMAnimation } = await import('./vrm-motions.js')
      const clip = await importVRMAnimation(url, vrm, format)
      chooseClip(clip, true, fade, scale)
      return clip
    })

    // Extra moving parts (a robot arm, a tail) that no animation moves get a slow sway on top of the pose they were made in.
    const swaying = []
    if (vrm) {
      const bones = []
      vrm.scene.traverse(node => { if (node.isBone) bones.push(node) })
      const human = new Set(Object.keys(vrm.humanoid.humanBones).map(name => bones.indexOf(vrm.humanoid.getRawBoneNode(name))))
      const spring = new Set([...(vrm.springBoneManager?.joints ?? [])].map(joint => bones.indexOf(joint.bone)))
      const chosen = findSwayBones(bones.map(node => ({ name: node.name, parent: bones.indexOf(node.parent) })), human, spring)
      for (const { index, depth } of chosen) swaying.push({ node: bones[index], depth, rest: bones[index].quaternion.clone(), seed: index * 0.7 })
    }
    const swayEuler = new Euler(), swayQuat = new Quaternion()
    let swayClock = 0
    const sway = seconds => {
      if (!swaying.length) return
      swayClock += seconds
      for (const part of swaying) {
        const [x, y, z] = swayAngles(swayClock, part.depth, part.seed)
        swayQuat.setFromEuler(swayEuler.set(x, y, z))
        part.node.quaternion.copy(part.rest).multiply(swayQuat)
      }
    }
    // The eyes look at a point in front of the head. It is not part of the scene, only a place for the look-at to aim at.
    const eyeTarget = vrm?.lookAt ? new Object3D() : null
    const canBlink = !!vrm?.expressionManager?.getExpression('blink')
    const eyePoint = new Vector3()
    // Where each face weight is heading. Moving a little each frame makes a smile fade in and out; blink and the look presets
    // belong to the life code and are set directly.
    const faceTarget = new Map()
    const easeFace = seconds => {
      const manager = vrm?.expressionManager
      if (!manager) return
      for (const [key, goal] of faceTarget) {
        if (['blink', 'blinkLeft', 'blinkRight'].includes(key)) { manager.setValue(key, goal); continue }
        const now = manager.getValue(key) ?? 0
        const next = easeToward(now, goal, seconds, FACE_RATE)
        manager.setValue(key, next)
        if (next === goal) faceTarget.delete(key)
      }
    }
    const showLife = seconds => {
      if (!vrm) return
      const manager = vrm.expressionManager
      if (canBlink) {
        if (lifelike && !blinkDriven) {
          manager.setValue('blink', life.blink(seconds))
          blinkShown = true
        } else if (blinkShown) {
          manager.setValue('blink', 0)
          blinkShown = false
        }
      }
      if (eyeTarget) {
        if (lifelike && !gazeDriven) {
          const { x, y } = life.gaze(seconds)
          const reach = 2 * radius
          vrm.lookAt.getLookAtWorldPosition(eyePoint)
          eyeTarget.position.set(eyePoint.x + x * reach * GAZE_ACROSS, eyePoint.y + y * reach * GAZE_UP, eyePoint.z + reach)
          vrm.lookAt.target = eyeTarget
          gazeShown = true
        } else if (gazeShown) {
          vrm.lookAt.target = null
          vrm.lookAt.reset()
          gazeShown = false
        }
      }
    }

    const parts = listParts(root)
    applyParts(parts, null)

    let width, height
    return {
      view: renderer.domElement,
      setLighting,
      get animated() { return !!activeClip },
      get animations() { return motions.map(motion => motion.name) },
      defaultAnimation,
      // The pieces of the model that can be shown or hidden. `applyParts` takes the saved list of hidden ids (null: the
      // model's own defaults); the two that change something answer with the list to save, or null when refused.
      get parts() { return parts.map(part => ({ id: part.id, label: part.label, shown: part.shown() })) },
      applyParts(hidden) { applyParts(parts, hidden) },
      togglePart(id) { return togglePart(parts, id) ? hiddenIds(parts) : null },
      showAllParts() { applyParts(parts, []); return [] },
      // Back to what the model's maker had switched on; `hasOutfit` says whether that differs from showing everything.
      hasOutfit: parts.some(part => part.hiddenByDefault),
      originalParts() { applyParts(parts, null) },
      // What the texture limit did: how many textures there were, how many shrank, and the memory they take.
      textureStats: { ...limited, bitmaps: undefined },
      // Triangles before and after the model-detail setting (nothing changes at full detail).
      detailStats,
      async playAnimation(index, fade = false) {
        const motion = motions[index]
        if ('preset' in motion && !motion.clip) {
          const { makeVRMMotion, makeExtraMotion } = await import('./vrm-motions.js')
          motion.clip = typeof motion.preset === 'string' ? makeExtraMotion(vrm, motion.preset) : makeVRMMotion(vrm, motion.preset)
        }
        chooseClip(motion.clip, 'preset' in motion, fade)
        return motion.clip?.duration
      },
      // Blink and look around. Models without a blink expression or eyes simply do nothing.
      get supportsLife() { return canBlink || !!eyeTarget },
      setLifelike(on) { lifelike = !!on },
      // Where the pointer is over the window, from -1 to 1 across and up (null when it is elsewhere).
      look(x, y) { life.look(x, y) },
      // Read-only: height of the head and both hands in the world (null without a skeleton). The end-to-end probe uses it.
      get swaying() { return swaying.map(part => ({ name: part.node.name, turned: part.node.quaternion.angleTo(part.rest) })) },
      get pose() {
        if (!vrm) return null
        const at = bone => { const node = vrm.humanoid.getNormalizedBoneNode(bone); return node ? node.getWorldPosition(new Vector3()).y : null }
        return { head: at('head'), left: at('leftHand'), right: at('rightHand') }
      },
      // Read-only: what the blink and the eyes are doing right now. Nothing in the app uses it; the end-to-end probe does.
      get lifeState() {
        const eye = vrm?.humanoid?.getRawBoneNode('leftEye')
        return {
          blink: canBlink ? vrm.expressionManager.getValue('blink') : null,
          yaw: vrm?.lookAt?.yaw ?? null, pitch: vrm?.lookAt?.pitch ?? null, aimed: !!vrm?.lookAt?.target,
          eye: eye ? eye.quaternion.toArray() : null, fading: fading.length,
        }
      },
      get expressions() {
        const names = Object.keys(vrm?.expressionManager?.expressionMap ?? {})
        // The menu has its own Neutral entry that clears the expression, so the model's neutral preset is not listed again.
        return names.filter(name => !['neutral', 'blink', 'blinkLeft', 'blinkRight', 'lookUp', 'lookDown', 'lookLeft', 'lookRight'].includes(name))
      },
      // What the face weights are right now (read-only; the end-to-end probe uses it).
      faceWeight(name) { return vrm?.expressionManager?.getValue(name) ?? null },
      // The face eases to its new strength over a moment (see easeFace) instead of snapping.
      setExpression(name, strength = 1) {
        const manager = vrm?.expressionManager
        if (!manager) return
        for (const key of Object.keys(manager.expressionMap)) faceTarget.set(key, key === name ? Math.max(0, Math.min(1, strength)) : 0)
      },
      // Plays an animation file of the user's own (.vrma, or .vmd with format 'vmd') at the given speed.
      playVRMA,
      // Changes the speed of the clip that is playing now, if it is a file of the user's own. True when it changed.
      setSpeed(scale) {
        const action = activeScale && activeClip && mixer?.existingAction(activeClip)
        if (!action) return false
        activeScale = scale
        action.setEffectiveTimeScale(scale)
        return true
      },
      // Called with the number of loops each time the clip that is playing has played through (in animation time).
      onClipLoop(callback) { loopListener = callback },
      // How much of the model the camera shows: 'full' (the whole model), 'waist' (waist up) or 'bust' (head and shoulders). Anything else
      // is refused and the framing stays as it was; the result says whether the framing is now the one asked for.
      get framing() { return framing },
      setFraming(name) {
        const next = normalizeFraming(name)
        if (!next) return false
        framing = next
        placed = false
        return true
      },
      // How far the model is turned about its upright axis, in radians (0 faces the camera). It is not kept with the
      // model: a new model starts facing the camera.
      get turn() { return turn },
      setTurn(angle) {
        turn = wrapTurn(angle)
        const spot = turnAbout(basePosition, center, turn)
        root.rotation.y = baseYaw + turn
        root.position.set(spot.x, basePosition.y, spot.z)
      },
      // Which part of the picture a point is on: 'head' or 'body', or null when the model has no head bone or has not been
      // drawn yet. u and v are fractions across and down the drawing area. The head is a disc found by projecting the head
      // bone (its base, so the middle is half a head higher); a head is about as tall as the gap from the bone to the top.
      hitRegion(u, v) {
        if (!headBone || !placed) return null
        camera.updateMatrixWorld()
        headBone.getWorldPosition(headAt)
        // Never smaller than a tenth of the model's height, for a rig whose head bone sits at the very top.
        const size = Math.max(0.02, bounds.max.y - headBase, (bounds.max.y - bounds.min.y) / 10)
        const middle = headAt.clone().setY(headAt.y + size / 2).project(camera)
        const edge = headAt.clone().setY(headAt.y + size / 2 + size * 0.6).project(camera)
        return regionFromHead(u, v, { u: (middle.x + 1) / 2, v: (1 - middle.y) / 2, radius: Math.abs(edge.y - middle.y) / 2 }, width / height)
      },
      // Compiles the shaders side by side before the first picture. The time limit is for a lost graphics context, where
      // three.js would wait for them for good.
      prepare: async () => Promise.race([renderer.compileAsync(scene, camera), new Promise(done => setTimeout(done, 5000))]),
      draw(seconds, nextWidth, nextHeight) {
        const resized = width !== nextWidth || height !== nextHeight
        if (resized || !placed) {
          width = nextWidth
          height = nextHeight
          placed = true
          camera.aspect = width / height
          const frame = frames[framing]
          const spot = placement(frame, radius, camera.fov, camera.aspect)
          camera.near = spot.near
          camera.far = spot.far
          camera.position.copy(frame.center)
          camera.position.z += spot.distance
          camera.lookAt(frame.center)
          camera.updateProjectionMatrix()
          if (resized) renderer.setSize(width, height, false)
        }
        if (seconds > 0) {
          mixer?.update(seconds)
          settleFading()
          easeFace(seconds)
          sway(seconds)
          showLife(seconds)
          vrm?.update(seconds)
        }
        renderer.render(scene, camera)
      },
      dispose,
    }
  } catch (error) {
    dispose()
    // Bad numbers inside a file surface as a crash deep in three.js, which says nothing to the person reading it.
    if (!(error instanceof TypeError || error instanceof RangeError)) throw error
    console.error(error)
    throw new Error(t('This model could not be read. The file may be damaged. Try downloading it again.'), { cause: error })
  } finally {
    draco.dispose()
    ktx2.dispose()
  }
}
