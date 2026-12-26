// Room for Live2D models with more mask groups than the renderer library can lay out.
// A mask group is a cut-out shape (it keeps an iris inside its eye). pixi-live2d-display stops at 16 per colour
// channel (64 in all) and then crashes on the first frame, so larger models get a finer grid on a bigger mask image.

const CHANNELS = 4
const LIBRARY_LIMIT = 64
const CELL = 256 // pixels per mask: as sharp as the library's own single 256 mask image
const LARGEST = 2048 // about 16 MB of video memory

export function widenMaskLayout(manager) {
  const groups = manager?._clippingContextListForMask
  if (!(groups?.length > LIBRARY_LIMIT)) return false
  const perChannel = Math.ceil(groups.length / CHANNELS)
  const columns = Math.ceil(Math.sqrt(perChannel))
  manager.setClippingMaskBufferSize(Math.min(LARGEST, columns * CELL))
  // Every group gets a place, not only those in use this frame: the library draws them all.
  manager.setupLayoutBounds = () => {
    for (let index = 0; index < groups.length; index++) {
      const group = groups[index], slot = Math.floor(index / CHANNELS)
      group._layoutChannelNo = index % CHANNELS
      group._layoutBounds.x = (slot % columns) / columns
      group._layoutBounds.y = Math.floor(slot / columns) / columns
      group._layoutBounds.width = group._layoutBounds.height = 1 / columns
    }
  }
  return true
}
