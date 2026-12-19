// Edge snapping for a character window that is being dragged. When an edge of the window comes within SNAP_DISTANCE
// of an edge of the work area (the screen minus the taskbar), the window jumps onto that edge. Only display geometry
// goes in: nothing about other windows or other programs is read.
const SNAP_DISTANCE = 16

// Off unless the user turned it on: it changes how every drag feels, so it is never a surprise.
const normalizeEdgeSnap = value => value === true

const overlaps = (from, to, otherFrom, otherTo) => from < otherTo && to > otherFrom

// The new position along one axis, or null when no edge is close enough. `edges` is [near, far] of the area on this
// axis, `shared` says whether another display lies beyond each of them (a seam is not an edge to stop at).
function snapAxis(start, size, [near, far], [nearShared, farShared], distance) {
  if (size > far - near) return null
  const toNear = Math.abs(start - near)
  const toFar = Math.abs(start + size - far)
  const useNear = !nearShared && toNear <= distance
  const useFar = !farShared && toFar <= distance
  if (useNear && (!useFar || toNear <= toFar)) return near
  if (useFar) return far - size
  return null
}

// bounds: the window as it would be placed ({ x, y, width, height }). area: the work area of the display it is mostly
// on. others: the work areas of the other displays. Returns the window with x and y moved onto a close edge; the size
// never changes. An edge that another display continues past is left alone, so a window can still cross to it.
function snapBounds(bounds, area, others = [], distance = SNAP_DISTANCE) {
  const numbers = [bounds?.x, bounds?.y, bounds?.width, bounds?.height, area?.x, area?.y, area?.width, area?.height]
  if (!numbers.every(Number.isFinite)) return bounds
  const right = bounds.x + bounds.width, bottom = bounds.y + bounds.height
  const left = area.x, areaRight = area.x + area.width, top = area.y, areaBottom = area.y + area.height
  // Another display is "beyond" an edge when it touches that edge (within the snap distance) and shares part of the window's span.
  const beyond = edge => others.some(other => {
    if (!other || !Object.values(other).every(Number.isFinite)) return false
    const otherRight = other.x + other.width, otherBottom = other.y + other.height
    if (edge === 'left') return Math.abs(otherRight - left) <= distance && overlaps(bounds.y, bottom, other.y, otherBottom)
    if (edge === 'right') return Math.abs(other.x - areaRight) <= distance && overlaps(bounds.y, bottom, other.y, otherBottom)
    if (edge === 'top') return Math.abs(otherBottom - top) <= distance && overlaps(bounds.x, right, other.x, otherRight)
    return Math.abs(other.y - areaBottom) <= distance && overlaps(bounds.x, right, other.x, otherRight)
  })
  const x = snapAxis(bounds.x, bounds.width, [left, areaRight], [beyond('left'), beyond('right')], distance)
  const y = snapAxis(bounds.y, bounds.height, [top, areaBottom], [beyond('top'), beyond('bottom')], distance)
  return { ...bounds, x: x ?? bounds.x, y: y ?? bounds.y }
}

module.exports = { SNAP_DISTANCE, normalizeEdgeSnap, snapBounds }
