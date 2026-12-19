// Click areas: keeps the window's clickable shape in step with the character (see click-shape.mjs).
//
// With the "box" or "outline" click area the window only catches the mouse over the character and its small
// controls; everywhere else a click reaches whatever is behind. The window turns fully clickable ("engaged")
// while the pointer is on the character or its controls, while a panel is open, or while something needs
// the whole window, so the controls can appear and be reached. It lets go a moment after the pointer leaves.
import { GRID, maskFromAlpha, createTracker, shapeFor, containRect, sameRects, inRects } from './click-shape.mjs'

const SAMPLE_MS = 125 // how often the character's outline is read (8 per second at most)
const RELEASE_MS = 700 // how long the whole window stays clickable after the pointer leaves the character
const PAT_HOLD_MS = 2000 // a headpat's hearts float outside the character, so the whole window stays drawn for them
const SAMPLE_SIDE = 128 // the outline is read from a copy no larger than this
const ALPHA_THRESHOLD = 6
const HOLD_MS = 1500 // a limb that swung away stays covered this long, so a looping dance keeps its whole reach

export function createShaper({ shell, getAvatar, panels, isBusy }) {
  const tracker = createTracker({ grid: GRID, holdMs: HOLD_MS })
  const scratch = [document.createElement('canvas'), document.createElement('canvas')]
  const contexts = scratch.map(canvas => canvas.getContext('2d', { willReadFrequently: true }))
  let area = 'window', ignored = false
  let hasSample = false, lastSample = -Infinity, lastSampleAt = 0
  let rest = null // the shape when nothing needs the whole window, in window pixels (null: no shape)
  let sent = null // what the main process holds, null for none
  let pointer = null // where the pointer was last seen over this window
  let pointerHot = false, dragging = false, patUntil = 0
  let engaged = false, releaseTimer, queued = false

  const shapedMode = () => area !== 'window' && !ignored
  const sizeOf = view => [view?.videoWidth || view?.width || 0, view?.videoHeight || view?.height || 0]

  // The picture is read right after it was drawn, while a WebGL canvas still holds its pixels.
  // It is halved exactly until it is small, so a thin part (a finger, a strand of hair) still colours a cell.
  function sample(force = false) {
    if (!shapedMode()) return
    const now = performance.now()
    if (!force && now - lastSample < SAMPLE_MS) return
    const view = getAvatar()?.view
    let [width, height] = sizeOf(view)
    if (!(width > 0 && height > 0)) return
    lastSample = now
    try {
      let source = view, index = 0
      do {
        const halve = Math.max(width, height) > SAMPLE_SIDE
        const nextWidth = halve ? Math.ceil(width / 2) : width, nextHeight = halve ? Math.ceil(height / 2) : height
        const target = scratch[index]
        target.width = nextWidth // resizing also clears it
        target.height = nextHeight
        contexts[index].drawImage(source, 0, 0, width, height, 0, 0, nextWidth, nextHeight)
        source = target
        width = nextWidth
        height = nextHeight
        index ^= 1
      } while (Math.max(width, height) > SAMPLE_SIDE)
      const pixels = contexts[index ^ 1].getImageData(0, 0, width, height)
      tracker.add(maskFromAlpha(pixels.data, width, height, { threshold: ALPHA_THRESHOLD }), now)
      hasSample = true
      lastSampleAt = now
    } catch {
      return // a lost graphics context or a blank frame: keep what was known
    }
    update()
  }

  // A new character starts with nothing known, so the whole window stays clickable until it has been read.
  function reset() {
    tracker.clear()
    hasSample = false
    lastSample = -Infinity
    update()
  }

  const visibleRect = element => {
    if (!element || !element.getClientRects().length) return null
    const box = element.getBoundingClientRect()
    return box.width > 0 && box.height > 0 ? { x: box.left, y: box.top, width: box.width, height: box.height } : null
  }

  // Things that must stay clickable wherever the character is: the title strip's controls, the toolbar, the
  // message line, a speech bubble, the welcome card and any open panel. The strip and toolbar stay clickable
  // even while faded out, because reaching them is how they are brought back.
  function interfaceRects() {
    const parts = [
      ...shell.querySelectorAll('.handle > *'), shell.querySelector('.controls'),
      shell.querySelector('#bubble'), shell.querySelector('#welcome'), ...panels(),
    ]
    return parts.map(visibleRect).filter(Boolean)
  }

  function pictureBox() {
    const view = getAvatar()?.view
    if (!view || !hasSample) return null
    const box = view.getBoundingClientRect() // includes the size scaling, which is a transform on the picture
    const [width, height] = sizeOf(view)
    return containRect({ left: box.left, top: box.top, width: box.width, height: box.height }, width, height)
  }

  const holds = () =>
    dragging || performance.now() < patUntil || isBusy() || panels().some(panel => !panel.hidden) ||
    shell.classList.contains('drop-target') || shell.matches(':has(:focus-visible)')

  function toggleClass(name, on) {
    if (shell.classList.contains(name) !== on) shell.classList.toggle(name, on)
  }

  function send(shape) {
    if (shape === null ? sent === null : sent !== null && sameRects(sent, shape)) return
    sent = shape
    window.mate.setShape(shape)
  }

  function apply() {
    queued = false
    const width = window.innerWidth, height = window.innerHeight
    const active = shapedMode() && !!getAvatar()
    rest = active
      ? shapeFor({ mode: area, engaged: false, mask: tracker.active(lastSampleAt), content: pictureBox(), ui: interfaceRects(), width, height })
      : null
    const shaped = active && rest !== null
    if (!shaped) {
      engaged = false
      clearTimeout(releaseTimer)
      releaseTimer = undefined
    }
    toggleClass('shaped', shaped)
    toggleClass('engaged', shaped && engaged)
    // While engaged the whole window is live, so no shape is sent: a shape does not follow a resize.
    send(shaped && !engaged ? rest : null)
    // The character may have moved out from under a pointer that has not moved.
    const hot = !!pointer && rest !== null && inRects(rest, pointer.x, pointer.y)
    if (hot !== pointerHot) {
      pointerHot = hot
      evaluate()
    }
  }

  // Changes are batched into one pass per frame. Nothing is sent unless the rectangles really changed.
  function update() {
    if (queued) return
    queued = true
    requestAnimationFrame(apply)
  }

  function evaluate() {
    if (!shapedMode() || rest === null) return
    if (pointerHot || holds()) {
      clearTimeout(releaseTimer)
      releaseTimer = undefined
      if (!engaged) {
        engaged = true
        update()
      }
    } else if (engaged && releaseTimer === undefined) {
      releaseTimer = setTimeout(() => {
        releaseTimer = undefined
        if (pointerHot || holds()) return evaluate()
        engaged = false
        update()
      }, RELEASE_MS)
    }
  }

  // The pointer is hot while it is over the character or its controls.
  function onPointer(event) {
    pointer = { x: event.clientX, y: event.clientY }
    pointerHot = rest !== null && inRects(rest, pointer.x, pointer.y)
    evaluate()
  }
  function onLeave() {
    pointer = null
    pointerHot = false
    evaluate()
  }
  document.addEventListener('pointermove', onPointer, true)
  document.addEventListener('pointerdown', onPointer, true)
  document.documentElement.addEventListener('pointerleave', onLeave)
  document.addEventListener('mouseleave', onLeave)
  document.addEventListener('focusin', evaluate)
  document.addEventListener('focusout', () => setTimeout(evaluate)) // the new focus is only settled after the event
  new ResizeObserver(update).observe(shell)
  new MutationObserver(() => {
    update()
    evaluate()
  }).observe(shell, {
    subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden', 'class', 'disabled'],
  })
  // A picture that is not redrawn by the app (an image, a video) is read on a timer instead.
  setInterval(() => {
    const avatar = getAvatar()
    if (avatar && !avatar.draw && !document.hidden) sample()
  }, SAMPLE_MS)

  return {
    get area() { return area },
    sample, reset, update,
    setArea(value, redraw) {
      if (value === area) return
      area = value
      pointerHot = engaged = false
      reset()
      redraw?.() // the outline is read from the next frame
    },
    setIgnored(value) {
      ignored = value
      update()
    },
    setDragging(value) {
      dragging = value
      if (value) pointerHot = true
      evaluate()
    },
    // Hearts float outside the character, so the whole window stays drawn until they are gone.
    notePat() {
      patUntil = performance.now() + PAT_HOLD_MS
      evaluate()
      setTimeout(evaluate, PAT_HOLD_MS + 50)
    },
  }
}
