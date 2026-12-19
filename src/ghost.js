// The picture that follows the cursor while a portrait is dragged out of the gallery. It takes its portrait and name
// from the address it was opened with; only a portrait from this app's own cache is ever shown.
const params = new URLSearchParams(location.hash.slice(1))
const name = (params.get('n') ?? '').trim()
const text = params.get('t') ?? ''

function ownPortrait(value) {
  try {
    const url = new URL(value)
    return url.origin === location.origin && url.pathname.startsWith('/thumb/') ? url.href : ''
  } catch {
    return ''
  }
}

const src = ownPortrait(text)
const tile = document.createElement('div')
tile.className = 'portrait'
if (src) {
  const image = document.createElement('img')
  image.alt = ''
  image.draggable = false
  image.addEventListener('error', () => { image.remove(); tile.textContent = initial() })
  image.src = src
  tile.append(image)
} else {
  tile.textContent = initial()
}
document.body.append(tile)

function initial() {
  const first = [...name][0]
  return first ? first.toUpperCase() : '?'
}
