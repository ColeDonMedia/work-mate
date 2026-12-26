// Puts a lighting choice (see lighting.cjs) onto a loaded 3D model: the two lamps, the depth of a cartoon-shaded model's
// shadows, and a glowing edge drawn by the materials themselves. A lamp behind the model cannot make that edge: cartoon
// shading adds its shadow colour under a lamp from any side, so it would only wash the front out.
import { sceneLights } from './lighting.cjs'

// How tight the glow hugs the outline: higher is thinner.
const RIM_POWER = 2.5

// Adds the edge glow to a material that is lit the ordinary (not cartoon) way; it adds nothing while the colour is black.
function addGlow(material, glow) {
  const before = material.onBeforeCompile, key = material.customProgramCacheKey
  material.onBeforeCompile = function (shader, renderer) {
    before.call(this, shader, renderer)
    shader.uniforms.edgeGlow = { value: glow }
    shader.fragmentShader = 'uniform vec3 edgeGlow;\n' + shader.fragmentShader.replace('#include <opaque_fragment>',
      `outgoingLight += edgeGlow * pow(1.0 - saturate(dot(normalize(vViewPosition), normal)), ${RIM_POWER.toFixed(1)});\n#include <opaque_fragment>`)
  }
  material.customProgramCacheKey = function () { return key.call(this) + ':edge-glow' }
}

// Returns setLighting(choice). Call it once before the first picture, so the shaders are built with the glow in them.
export function lightRig(root, key, fill) {
  const materials = new Set()
  root.traverse(node => { for (const material of [node.material].flat()) if (material) materials.add(material) })
  const cartoon = [], glow = key.color.clone().setRGB(0, 0, 0)
  for (const material of materials) {
    if (material.isOutline) continue
    if (material.isMToonMaterial) {
      cartoon.push({ material, shade: material.shadeColorFactor.clone(), rim: material.parametricRimColorFactor.clone(),
        power: material.parametricRimFresnelPowerFactor, mix: material.rimLightingMixFactor })
    } else if (material.isMeshStandardMaterial || material.isMeshPhongMaterial || material.isMeshLambertMaterial) {
      addGlow(material, glow)
    }
  }
  return choice => {
    const lights = sceneLights(choice)
    for (const [lamp, { color, intensity, position }] of [[key, lights.main], [fill, lights.fill]]) {
      lamp.color.set(color)
      lamp.intensity = intensity
      if (position) lamp.position.set(...position)
    }
    glow.set(lights.rim.color).multiplyScalar(lights.rim.strength)
    for (const own of cartoon) {
      const { material } = own, lit = lights.rim.strength > 0
      material.shadeColorFactor.copy(own.shade).multiplyScalar(lights.shade)
      // With no rim light the model's own edge glow, if its maker gave it one, is left exactly as it was.
      material.parametricRimColorFactor.copy(own.rim)
      if (lit) material.parametricRimColorFactor.add(glow)
      material.parametricRimFresnelPowerFactor = lit ? RIM_POWER : own.power
      material.rimLightingMixFactor = lit ? 0 : own.mix
    }
  }
}
