// Which part of a character a point on the picture is on. Pure maths and names: nothing here touches three.js, Pixi or the
// page, so each rule can be tested with plain numbers.

// A point is given as fractions of the picture: u from the left, v from the top (both 0 to 1).

// The head as a disc: its middle (u, v, as fractions of the picture) and its radius as a fraction of the picture's height.
// `aspect` is width over height, so the disc stays round. Anything else is the body.
export function regionFromHead(u, v, head, aspect) {
  const numbers = [u, v, head?.u, head?.v, head?.radius, aspect]
  if (!numbers.every(Number.isFinite) || head.radius <= 0 || aspect <= 0) return null
  return Math.hypot((u - head.u) * aspect, v - head.v) <= head.radius ? 'head' : 'body'
}

// A Live2D model names the parts it can be touched on (its hit areas). The head is any area named like one. A model that
// names no areas says nothing (null), and the page falls back to its own rough box. `hitNames` are the areas under the point.
const HEAD_NAME = /head|face|hair|kao|atama|頭|顔/i
export function regionFromAreas(definedNames, hitNames) {
  if (!Array.isArray(definedNames) || !definedNames.some(name => typeof name === 'string')) return null
  const hits = Array.isArray(hitNames) ? hitNames : []
  if (hits.some(name => typeof name === 'string' && HEAD_NAME.test(name))) return 'head'
  return 'body'
}
