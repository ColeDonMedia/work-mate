// How the camera frames a 3D avatar, and how far the avatar is turned. Pure maths: nothing here touches three.js or the
// page, so every rule can be tested with plain numbers.

// From the widest view to the closest; stepFraming walks this list.
export const FRAMINGS = ['full', 'waist', 'bust']
export const normalizeFraming = value => (FRAMINGS.includes(value) ? value : null)

// The head bone sits at the base of the skull, so the head is the stretch from there to the top of the model. When the
// model has no head bone (or it is somewhere unreasonable) the head is taken as this share of the height.
const HEAD_SHARE = 0.13
// The bust window runs from a little above the head down to a bit more than one head below the neck, so it takes in the
// head, the neck and the shoulders.
const ABOVE_HEAD = 0.1, BELOW_NECK = 1.1
// Breathing room round the frame, as in the full-body view.
const MARGIN = 1.05

// Extra room round a close view, as a multiple of the frame's radius. A waving or stretching arm reaches well outside the
// head-and-shoulders (or waist-up) slice, and the window's edge would cut it off. The views stay in order: bust < waist < full.
const BUST_ROOM = 1.6, WAIST_ROOM = 1.3

const finite = value => Number.isFinite(value)

// Where the head bone is, when it can be trusted: a real position that is below the top of the model and in its upper half.
// Without one the head is taken as a fixed share of the height.
function findHead(box, head) {
  const height = box.max.y - box.min.y
  const usable = !!head && finite(head.x) && finite(head.y) && finite(head.z) &&
    head.y < box.max.y && head.y > box.min.y + height / 2
  return { usable, headY: usable ? head.y : box.max.y - HEAD_SHARE * height }
}

// The sphere the camera has to show for a head-and-shoulders view. `box` is the model's bounding box ({ min, max }, each
// with x, y and z) in its default pose, and `head` is the world position of the head bone, or null when there is none.
export function bustFrame(box, head) {
  const { usable, headY } = findHead(box, head)
  const headSize = box.max.y - headY
  const upper = box.max.y + ABOVE_HEAD * headSize
  const lower = Math.max(box.min.y, headY - BELOW_NECK * headSize)
  return {
    center: {
      x: usable ? head.x : (box.min.x + box.max.x) / 2,
      y: (upper + lower) / 2,
      z: usable ? head.z : (box.min.z + box.max.z) / 2,
    },
    radius: Math.max(0.001, (upper - lower) / 2),
    room: BUST_ROOM,
  }
}

// The waist-up sphere: from a little above the head down to the hips (the pelvis bone sits at about the waist). `hips` is the
// world position of the hips bone, or null. A bone that is missing, not a number or not in the middle of the body is not
// trusted, and the waist is then half the height. The head decides the top and the sideways middle as in bustFrame.
const WAIST_SHARE = 0.5
export function waistFrame(box, hips, head) {
  const height = box.max.y - box.min.y
  const { usable, headY } = findHead(box, head)
  const upper = box.max.y + ABOVE_HEAD * (box.max.y - headY)
  const trusted = !!hips && finite(hips.y) && hips.y > box.min.y + 0.3 * height && hips.y < box.min.y + 0.7 * height
  const lower = trusted ? hips.y : box.min.y + WAIST_SHARE * height
  return {
    center: {
      x: usable ? head.x : (box.min.x + box.max.x) / 2,
      y: (upper + lower) / 2,
      z: usable ? head.z : (box.min.z + box.max.z) / 2,
    },
    radius: Math.max(0.001, (upper - lower) / 2),
    room: WAIST_ROOM,
  }
}

// One step along FRAMINGS: direction 1 moves closer, -1 further away, and the ends stay put. A name that is not a view counts as the widest.
export function stepFraming(current, direction) {
  const index = Math.max(0, FRAMINGS.indexOf(current))
  return FRAMINGS[Math.min(FRAMINGS.length - 1, Math.max(0, index + (direction > 0 ? 1 : direction < 0 ? -1 : 0)))]
}

// Where the camera sits for a frame: how far from its centre, and the near and far planes. `fullRadius` is the radius of
// the whole model. The near plane stays clear of anything that could reach out toward the camera, so a close-up is not cut.
export function placement(frame, fullRadius, fov, aspect) {
  const halfFov = fov * Math.PI / 360
  const halfHorizontalFov = Math.atan(Math.tan(halfFov) * aspect)
  const distance = MARGIN * frame.radius * (frame.room ?? 1) / Math.sin(Math.min(halfFov, halfHorizontalFov))
  return {
    distance,
    near: Math.max(0.0001, 0.1 * distance, distance - 2 * fullRadius),
    far: distance + 3 * fullRadius,
  }
}

// Turning the avatar about its upright axis: radians, 0 facing the camera, positive moving the front toward the right of
// the screen. A step from the menu is a twelfth of a full turn; a drag turns by this much per pixel.
export const TURN_STEP = Math.PI / 6
export const TURN_PER_PIXEL = 0.01
const FULL_TURN = 2 * Math.PI

// Keeps a turn within half a turn either way, so repeated turns never grow without bound.
export const wrapTurn = angle => (finite(angle) ? angle - FULL_TURN * Math.round(angle / FULL_TURN) : 0)

// Where the model's origin goes when it is turned about an upright axis through `pivot`: `base` is its position with no
// turn (only x and z matter). Turning about the middle of the model, not its own origin, keeps it where the camera looks.
export function turnAbout(base, pivot, angle) {
  const cos = Math.cos(angle), sin = Math.sin(angle)
  const dx = base.x - pivot.x, dz = base.z - pivot.z
  return { x: pivot.x + dx * cos + dz * sin, z: pivot.z - dx * sin + dz * cos }
}

// A Live2D picture has no depth to move a camera through, so the views are sizes of the same picture. 'full' fits the
// whole model in the window. 'waist' shows it 1.6 times as big and 'bust' about twice as big, with the top of the model near the top of the window, which
// brings the head and shoulders of a full-length model into view. The model size is its size at scale 1.
// Returns the scale and where the model's middle goes in the window.
export const LIVE2D_BUST_ZOOM = 2.2
export const LIVE2D_WAIST_ZOOM = 1.6
const LIVE2D_TOP_GAP = 0.04
export function live2dFrame(view, width, height, modelWidth, modelHeight) {
  const fit = 0.97 * Math.min(width / modelWidth, height / modelHeight)
  if (view !== 'bust' && view !== 'waist') return { scale: fit, x: width / 2, y: height / 2 }
  const scale = fit * (view === 'bust' ? LIVE2D_BUST_ZOOM : LIVE2D_WAIST_ZOOM)
  return { scale, x: width / 2, y: LIVE2D_TOP_GAP * height + modelHeight * scale / 2 }
}
