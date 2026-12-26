// The avatar gallery page: portraits of every remembered model, a search box, and ways to put models on the desktop.
// Dragging a portrait out of this window is done with the pointer (see startDrag): the main process moves a small
// picture with the cursor and opens the character where the button is let go.
import { t, tp, T, setLanguage, applyDocument } from './i18n.cjs'

setLanguage(window.shelf.lang) // before anything is written to the page
applyDocument(document)

const grid = document.getElementById('grid')
const search = document.getElementById('search')
const countLabel = document.getElementById('count')
const statusLine = document.getElementById('status')
const progress = document.getElementById('progress')
const hint = document.getElementById('hint')
const previewsButton = document.getElementById('previews')
const addFolderButton = document.getElementById('add-folder')
const cancelButton = document.getElementById('cancel-unpack')
const undoButton = document.getElementById('undo-remove')
let removedPaths = []
const missingRow = document.getElementById('missing-row')
const missingText = document.getElementById('missing-text')
const missingFind = document.getElementById('missing-find')
const missingRemove = document.getElementById('missing-remove')
const addButton = document.getElementById('add')
const removeButton = document.getElementById('remove')
const favoriteButton = document.getElementById('favorite')
const sortSelect = document.getElementById('sort')
const selectAllButton = document.getElementById('select-all')
const clearButton = document.getElementById('clear')
const convertButton = document.getElementById('convert')
const pickDialog = document.getElementById('pick')
const pickRows = document.getElementById('pick-rows')
const dropZone = document.getElementById('drop')
const empty = document.getElementById('empty')
const emptyTitle = document.getElementById('empty-title')
const emptyText = document.getElementById('empty-text')
const emptyAction = document.getElementById('empty-action')

const KIND_LABEL = { vrm: 'VRM', live2d: 'Live2D', gltf: 'glTF', basic3d: T('3D (basic)'), video: 'WebM/MP4', image: T('Image') }
const DRAG_START_PX = 6 // how far a press must move before it becomes a drag
const CONFIRM_ABOVE = 8 // adding or removing more than this many at once asks for a second press
const CONFIRM_MS = 7000
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

let items = [] // everything in the library, as main describes it
let visible = [] // what the search lets through, in display order
let capacity = 1000
let previewState = { running: false, done: 0, total: 0, failed: 0, skipped: 0, name: '' }
let previewable = 0
let live2dWaiting = false
const tiles = new Map() // path -> its <li>
const selected = new Set()
let anchor = null // the tile a Shift-click range starts from
let focused = null
let loading = false, loadAgain = false
let armed = null // { action, count, timer }: a bulk action that waits for a second press

// The name a tile shows for a kind of model; the format names stay as they are.
const kindLabel = kind => (KIND_LABEL[kind] ? t(KIND_LABEL[kind]) : '')
// `busy` marks a line that changes many times a second (unpacking); a screen reader waits for the final one.
const say = (text, busy = false) => {
  statusLine.setAttribute('aria-busy', busy ? 'true' : 'false')
  statusLine.textContent = text
  undoButton.hidden = true // only the message that follows a removal offers Undo
  // Cancel shows only while an unpack is running; a pressed one stays disabled until the next unpack starts.
  if (busy && cancelButton.hidden) cancelButton.disabled = false
  if (!busy && !cancelButton.hidden && document.activeElement === cancelButton) addFolderButton.focus()
  cancelButton.hidden = !busy
}

function nameOf(item) {
  return item.name || item.path.split(/[\\/]/).pop()
}

function matches(item, query) {
  if (!query) return true
  const haystack = `${nameOf(item)} ${item.folder ?? ''} ${kindLabel(item.kind)}`.toLowerCase()
  return query.split(/\s+/).every(word => haystack.includes(word))
}

// ---- the tiles -----------------------------------------------------------------------------------------------------

function makeTile(path) {
  const li = document.createElement('li')
  li.setAttribute('role', 'option')
  li.tabIndex = -1
  li.dataset.path = path
  const portrait = document.createElement('div')
  portrait.className = 'portrait'
  const label = document.createElement('span')
  label.className = 'name'
  const kind = document.createElement('span')
  kind.className = 'kind'
  li.append(portrait, label, kind)
  return li
}

function paint(li, item) {
  const portrait = li.firstElementChild
  const name = nameOf(item)
  li.classList.toggle('missing', !!item.missing)
  li.title = item.missing ? t('{path}\nThe file is missing.', { path: item.path }) : item.path
  li.classList.toggle('favorite', !!item.favorite)
  const spoken = [name, kindLabel(item.kind) || t('model')]
  if (item.favorite) spoken.push(t('favourite'))
  if (item.missing) spoken.push(t('file missing'))
  li.setAttribute('aria-label', spoken.join(', '))
  li.children[1].textContent = name
  li.children[2].textContent = item.missing ? t('Missing') : kindLabel(item.kind)
  const current = portrait.querySelector('img')
  if (item.thumb) {
    if (current?.dataset.src === item.thumb) return
    const image = current ?? document.createElement('img')
    image.alt = ''
    image.draggable = false
    image.decoding = 'async'
    image.loading = 'lazy'
    image.dataset.src = item.thumb
    image.onerror = () => { image.remove(); portrait.textContent = initial(name) }
    image.src = item.thumb
    if (!current) { portrait.textContent = ''; portrait.append(image) }
  } else {
    current?.remove()
    portrait.textContent = initial(name)
  }
}

function initial(name) {
  const first = [...name.trim()][0]
  return first ? first.toUpperCase() : '?'
}

// Brings the grid in line with `visible` without rebuilding tiles that did not change, so scrolling and focus stay put.
function reconcile() {
  const wanted = new Set(visible.map(item => item.path))
  for (const [path, li] of tiles) {
    if (!wanted.has(path)) { li.remove(); tiles.delete(path); selected.delete(path) }
  }
  let previous = null
  for (const item of visible) {
    let li = tiles.get(item.path)
    if (!li) { li = makeTile(item.path); tiles.set(item.path, li) }
    paint(li, item)
    const expected = previous ? previous.nextElementSibling : grid.firstElementChild
    if (li !== expected) grid.insertBefore(li, expected)
    previous = li
  }
  if (focused && !tiles.has(focused)) focused = null
  if (anchor && !tiles.has(anchor)) anchor = null
  syncSelection()
  syncFocus()
}

function syncSelection() {
  for (const [path, li] of tiles) li.setAttribute('aria-selected', selected.has(path) ? 'true' : 'false')
  const n = selected.size
  addButton.disabled = n === 0
  removeButton.disabled = n === 0
  favoriteButton.disabled = n === 0
  const picked = visible.filter(item => selected.has(item.path))
  favoriteButton.textContent = picked.length && picked.every(item => item.favorite) ? t('Unfavourite') : t('Favourite')
  clearButton.disabled = n === 0
  convertButton.hidden = !picked.some(isFbx)
  selectAllButton.disabled = visible.length === 0 || n === visible.length
  showMissing()
  if (!armed) {
    addButton.textContent = n ? t('Add to desktop ({n})', { n }) : t('Add to desktop')
    removeButton.textContent = n ? t('Remove from list ({n})', { n }) : t('Remove from list')
  }
}

// Files that moved or were deleted: the person is told, and can point at the folder they went to or forget them.
const missingPaths = () => items.filter(item => item.missing).map(item => item.path)
const missingSelected = () => visible.filter(item => item.missing && selected.has(item.path))
function showMissing() {
  const all = missingPaths().length
  const picked = missingSelected()
  missingRow.hidden = all === 0
  missingFind.hidden = missingRemove.hidden = picked.length === 0
  if (!armed) missingRemove.textContent = t('Remove from list')
  if (!all) return
  if (!picked.length) {
    missingText.textContent = tp(all, '{n} avatar can’t be found. They may have been moved, renamed or deleted. Select one to find it again or remove it.', '{n} avatars can’t be found. They may have been moved, renamed or deleted. Select one to find it again or remove it.')
  } else if (picked.length === 1) {
    missingText.textContent = t('“{name}” can’t be found where it was saved. It may have been moved, renamed or deleted.', { name: nameOf(picked[0]) })
  } else {
    missingText.textContent = tp(picked.length, '{n} of the selected avatars can’t be found. Find them one at a time, starting with “{name}”, or remove them from the list.', '{n} of the selected avatars can’t be found. Find them one at a time, starting with “{name}”, or remove them from the list.', { name: nameOf(picked[0]) })
  }
}

// One tile is in the tab order (the one last used), so Tab enters and leaves the grid in a single stop.
function syncFocus() {
  const first = visible[0]?.path
  const target = focused ?? [...selected][0] ?? first
  for (const [path, li] of tiles) li.tabIndex = path === target ? 0 : -1
}

function refreshView() {
  const query = search.value.trim().toLowerCase()
  // Favourites come first; then the chosen order (by name, or the most recently added first).
  const byName = (a, b) => names.compare(nameOf(a), nameOf(b)) || names.compare(a.folder ?? '', b.folder ?? '')
  const newest = sortSelect.value === 'newest'
  visible = items.filter(item => matches(item, query)).sort((a, b) => (b.favorite === true) - (a.favorite === true) || (newest ? b.order - a.order : 0) || byName(a, b))
  for (const path of [...selected]) if (!visible.some(item => item.path === path)) selected.delete(path)
  reconcile()
  countLabel.textContent = !items.length ? '' : query ? tp(items.length, '{shown} of {n} avatar', '{shown} of {n} avatars', { shown: visible.length }) : tp(items.length, '{n} avatar', '{n} avatars')
  showEmpty(query)
  showMissing()
  showPreviewControls()
}

function showEmpty(query) {
  empty.hidden = visible.length > 0
  grid.hidden = visible.length === 0
  if (visible.length) return
  if (!items.length) {
    emptyTitle.textContent = t('No avatars yet')
    emptyText.textContent = t('Drop a folder of models here, or add one. Subfolders are searched too, and your files stay where they are.')
    emptyAction.textContent = t('Add folder…')
    emptyAction.onclick = addFolder
  } else {
    emptyTitle.textContent = t('No avatars match “{query}”', { query: search.value.trim() })
    emptyText.textContent = t('Check the spelling, or search for part of a name or a folder.')
    emptyAction.textContent = t('Clear search')
    emptyAction.onclick = () => { search.value = ''; refreshView(); search.focus() }
  }
}

function showPreviewControls() {
  const running = previewState.running
  previewsButton.hidden = !running && previewable === 0
  previewsButton.textContent = running ? t('Stop previews') : t('Make previews ({n})', { n: previewable })
  previewsButton.title = running ? '' : t('Opens each avatar without a portrait, one at a time, to take its picture')
  progress.hidden = !running
  hint.hidden = running || !live2dWaiting
  if (running) {
    progress.max = Math.max(1, previewState.total)
    progress.value = previewState.done
    const progressVars = { done: previewState.done, total: previewState.total, name: previewState.name }
    say(previewState.name ? t('Making previews: {done} of {total} · {name}', progressVars) : t('Making previews: {done} of {total}', progressVars))
  }
}

// ---- loading -------------------------------------------------------------------------------------------------------

async function load() {
  if (loading) { loadAgain = true; return }
  loading = true
  try {
    do {
      loadAgain = false
      const result = await window.shelf.list()
      items = result.items
      capacity = result.capacity
      previewable = result.previewable
      live2dWaiting = result.live2dWaiting
      previewState = result.previews
      if (result.status) say(result.status)
      refreshView()
    } while (loadAgain)
  } catch (error) {
    say(t('The gallery could not be read. Close it and open it again.'))
  } finally {
    loading = false
  }
}

// ---- selection -----------------------------------------------------------------------------------------------------

function disarm() {
  if (!armed) return
  clearTimeout(armed.timer)
  armed = null
  syncSelection()
}

function setSelection(paths, nextAnchor = anchor) {
  disarm()
  selected.clear()
  for (const path of paths) selected.add(path)
  anchor = nextAnchor
  syncSelection()
}

function select(path, { toggle = false, range = false } = {}) {
  focused = path
  if (range && anchor && tiles.has(anchor)) {
    const order = visible.map(item => item.path)
    const [from, to] = [order.indexOf(anchor), order.indexOf(path)].sort((a, b) => a - b)
    setSelection(order.slice(from, to + 1), anchor)
  } else if (toggle) {
    const next = new Set(selected)
    next.has(path) ? next.delete(path) : next.add(path)
    setSelection(next, path)
  } else {
    setSelection([path], path)
  }
  syncFocus()
}

function focusTile(path) {
  focused = path
  syncFocus()
  tiles.get(path)?.focus()
}

grid.addEventListener('click', event => {
  if (suppressClick) { suppressClick = false; return }
  const li = event.target.closest('li')
  if (!li) return
  select(li.dataset.path, { toggle: event.ctrlKey || event.metaKey, range: event.shiftKey })
  li.focus()
})

grid.addEventListener('dblclick', event => {
  const li = event.target.closest('li')
  if (!li || li.classList.contains('missing')) return
  addToDesktop([li.dataset.path])
})

function columns() {
  const list = [...tiles.values()]
  if (list.length < 2) return 1
  const top = list[0].offsetTop
  const index = list.findIndex(li => li.offsetTop !== top)
  return index === -1 ? list.length : index
}

grid.addEventListener('keydown', event => {
  const li = event.target.closest('li')
  if (!li) return
  const order = visible.map(item => item.path)
  const at = order.indexOf(li.dataset.path)
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns(), ArrowDown: columns() }[event.key]
  let target = null
  if (step) target = Math.max(0, Math.min(order.length - 1, at + step))
  else if (event.key === 'Home') target = 0
  else if (event.key === 'End') target = order.length - 1
  if (target !== null) {
    event.preventDefault()
    const path = order[target]
    if (event.ctrlKey || event.metaKey) focusTile(path)
    else { select(path, { range: event.shiftKey }); focusTile(path) }
    return
  }
  if (event.key === ' ') { event.preventDefault(); select(li.dataset.path, { toggle: true }) }
  else if (event.key === 'Enter') { event.preventDefault(); addToDesktop() }
  else if (event.key.toLowerCase() === 'f' && !event.ctrlKey && !event.metaKey && !event.altKey) { event.preventDefault(); toggleFavorite(li.dataset.path) }
  else if (event.key === 'Delete') { event.preventDefault(); removeSelected() }
  else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') { event.preventDefault(); setSelection(order) }
})

// Marks the selected models (or the focused one) as favourites, or unmarks them when they all already are.
async function toggleFavorite(fallback) {
  const picked = visible.filter(item => selected.has(item.path))
  const targets = picked.length ? picked : visible.filter(item => item.path === fallback)
  if (!targets.length) return
  const on = !targets.every(item => item.favorite)
  await window.shelf.setFavorite(targets.map(item => item.path), on)
  say(on ? t('Marked as favourite.') : t('Removed from favourites.'))
}
favoriteButton.addEventListener('click', () => toggleFavorite())
sortSelect.value = localStorage.getItem('shelf-sort') === 'newest' ? 'newest' : 'name'
sortSelect.addEventListener('change', () => { localStorage.setItem('shelf-sort', sortSelect.value); refreshView() })

// ---- actions -------------------------------------------------------------------------------------------------------

// A bulk action asks for a second press, with the same button, so many windows or entries are never made by accident.
function needsConfirm(action, n, button, label, question) {
  if (n <= CONFIRM_ABOVE) return false
  if (armed?.action === action && armed.count === n) { disarm(); return false }
  disarm()
  armed = { action, count: n, timer: setTimeout(disarm, CONFIRM_MS) }
  button.textContent = label
  say(question)
  return true
}

async function addToDesktop(only) {
  const paths = only ?? visible.map(item => item.path).filter(path => selected.has(path))
  const usable = paths.filter(path => !tiles.get(path)?.classList.contains('missing'))
  if (!paths.length) return
  if (!usable.length) { say(paths.length === 1 ? t('That file is missing, so it cannot be added.') : t('Those files are missing, so they cannot be added.')); return }
  if (!only && needsConfirm('add', usable.length, addButton, t('Add {n} now', { n: usable.length }), tp(usable.length, 'Add {n} character to the desktop? Press the button again to confirm.', 'Add {n} characters to the desktop? Press the button again to confirm.'))) return
  try {
    const made = await window.shelf.spawn(usable)
    const skipped = paths.length - made
    say(skipped > 0
      ? tp(skipped, 'Added {made}. {n} file is missing and was skipped.', 'Added {made}. {n} files are missing and were skipped.', { made })
      : tp(made, 'Added {n} character to the desktop.', 'Added {n} characters to the desktop.'))
  } catch {
    say(t('Those characters could not be added. Try again.'))
  }
}

// "Make ready to use": an FBX or PMX model with a human skeleton becomes a VRM. When some bones' names are not recognised the person
// matches them in a small dialog (the bones are named for people: the VRM names are shown as plain words).
const isFbx = item => (item.kind === 'basic3d' ? /\.(fbx|pmx)$/i : item.kind === 'gltf' ? /\.(glb|gltf)$/i : /^$/).test(item.path) && !item.missing
const BONE_WORDS = {
  hips: T('Hips'), spine: T('Spine'), head: T('Head'),
  leftUpperLeg: T('Left thigh'), leftLowerLeg: T('Left shin'), leftFoot: T('Left foot'), rightUpperLeg: T('Right thigh'), rightLowerLeg: T('Right shin'), rightFoot: T('Right foot'),
  leftUpperArm: T('Left upper arm'), leftLowerArm: T('Left forearm'), leftHand: T('Left hand'), rightUpperArm: T('Right upper arm'), rightLowerArm: T('Right forearm'), rightHand: T('Right hand'),
}
const boneWord = bone => (BONE_WORDS[bone] ? t(BONE_WORDS[bone]) : bone)

// Resolves with { bone: boneName } or null when the person cancels.
function askBones(missing, bones) {
  pickRows.replaceChildren()
  const selects = []
  for (const bone of missing) {
    const label = document.createElement('label')
    const text = document.createElement('span')
    text.textContent = boneWord(bone)
    const select = document.createElement('select')
    select.dataset.bone = bone
    select.append(new Option(t('Choose a bone'), ''))
    for (const name of bones) select.append(new Option(name, name))
    label.append(text, select)
    pickRows.append(label)
    selects.push(select)
  }
  return new Promise(resolve => {
    const done = value => { pickDialog.removeEventListener('close', onClose); resolve(value) }
    const onClose = () => {
      if (pickDialog.returnValue !== 'go') return done(null)
      const picks = {}
      for (const select of selects) if (select.value) picks[select.dataset.bone] = select.value
      done(Object.keys(picks).length ? picks : null)
    }
    pickDialog.addEventListener('close', onClose)
    pickDialog.returnValue = ''
    pickDialog.showModal()
    selects[0]?.focus()
  })
}
document.getElementById('pick-cancel').onclick = () => pickDialog.close('cancel')
document.getElementById('pick-form').addEventListener('submit', () => { pickDialog.returnValue = 'go' })

let converting = false
async function convertSelected() {
  const targets = visible.filter(item => selected.has(item.path) && isFbx(item))
  if (!targets.length || converting) return
  converting = true
  convertButton.disabled = true
  try {
    for (const item of targets) {
      say(t('Making “{name}” ready to use…', { name: nameOf(item) }), true)
      let result = await window.shelf.convert(item.path)
      while (result.status === 'needs') {
        const picks = await askBones(result.missing, result.bones)
        if (!picks) { say(t('Cancelled. “{name}” was not changed.', { name: nameOf(item) })); result = null; break }
        say(t('Making “{name}” ready to use…', { name: nameOf(item) }), true)
        result = await window.shelf.convert(item.path, picks)
        if (result.status === 'needs' && result.missing.every(bone => !picks[bone])) { say(t('Those bones were not matched, so “{name}” was not converted.', { name: nameOf(item) })); result = null; break }
      }
      if (result) say(result.notice)
    }
    await load()
  } catch {
    say(t('This model could not be converted.'))
  } finally {
    converting = false
    convertButton.disabled = false
  }
}
convertButton.addEventListener('click', convertSelected)

const removeSelected = () => removePaths(visible.map(item => item.path).filter(path => selected.has(path)), removeButton)

async function removePaths(paths, button) {
  if (!paths.length) return
  if (needsConfirm('remove', paths.length, button, t('Remove {n} now', { n: paths.length }), tp(paths.length, 'Remove {n} avatar from the list? Your files are not deleted. Press the button again to confirm.', 'Remove {n} avatars from the list? Your files are not deleted. Press the button again to confirm.'))) return
  try {
    const n = await window.shelf.remove(paths)
    for (const path of paths) selected.delete(path)
    say(tp(n, 'Removed {n} avatar from the list. Your files were not deleted.', 'Removed {n} avatars from the list. Your files were not deleted.'))
    removedPaths = paths
    undoButton.hidden = n === 0
    await load()
    if (!document.activeElement || document.activeElement === document.body) grid.querySelector('[tabindex="0"]')?.focus()
  } catch {
    say(t('Those avatars could not be removed. Try again.'))
  }
}

undoButton.onclick = async () => {
  const back = removedPaths
  removedPaths = []
  undoButton.hidden = true
  try {
    const n = await window.shelf.restore(back)
    await load()
    say(n ? tp(n, 'Put {n} avatar back in the list.', 'Put {n} avatars back in the list.') : t('Nothing to put back.'))
    grid.querySelector('[tabindex="0"]')?.focus()
  } catch {
    say(t('Those avatars could not be put back. Add them again from their folder.'))
  }
}

async function findMissing() {
  const [item] = missingSelected()
  if (!item) return
  missingFind.disabled = true
  try {
    const result = await window.shelf.locate(item.path)
    if (result.status === 'found') {
      selected.delete(item.path)
      say(t('Found “{name}”. The list now points at its new place.', { name: nameOf(item) }))
      await load()
      if (tiles.has(result.path)) { setSelection([result.path], result.path); focusTile(result.path) }
    } else if (result.status === 'none') {
      say(result.notice)
    }
  } catch {
    say(t('That folder could not be searched. Try another one.'))
  } finally {
    missingFind.disabled = false
  }
}

async function addFolder() {
  addFolderButton.disabled = true
  try {
    const result = await window.shelf.addFolder()
    if (result?.notice) say(result.notice)
    await load()
  } catch {
    say(t('That folder could not be read. Check that it still exists.'))
  } finally {
    addFolderButton.disabled = false
  }
}

async function addDropped(paths) {
  say(t('Looking for models…'))
  try {
    const result = await window.shelf.addPaths(paths)
    say(result?.notice ?? t('Nothing was added.'))
    await load()
  } catch {
    say(t('Those files could not be read. Check that they still exist.'))
  }
}

missingFind.onclick = findMissing
missingRemove.onclick = () => removePaths(missingSelected().map(item => item.path), missingRemove)
addButton.onclick = () => addToDesktop()
removeButton.onclick = removeSelected
addFolderButton.onclick = addFolder
selectAllButton.onclick = () => { setSelection(visible.map(item => item.path)); grid.querySelector('[tabindex="0"]')?.focus() }
clearButton.onclick = () => setSelection([])
previewsButton.onclick = async () => {
  try {
    if (previewState.running) { await window.shelf.stopPreviews(); say(t('Stopping previews…')) }
    else {
      say(t('Starting previews…'))
      await window.shelf.startPreviews()
    }
  } catch {
    say(t('Previews could not be started. Try again.'))
  }
}

search.addEventListener('input', () => { disarm(); refreshView() })
search.addEventListener('keydown', event => {
  if (event.key === 'Escape' && search.value) { event.preventDefault(); search.value = ''; refreshView() }
  else if (event.key === 'ArrowDown' && visible.length) { event.preventDefault(); focusTile(focused && tiles.has(focused) ? focused : visible[0].path) }
})

document.addEventListener('keydown', event => {
  const typing = event.target === search
  if (!typing && (event.key === '/' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f'))) { event.preventDefault(); search.focus(); search.select() }
  else if (event.key === 'Escape' && !typing) {
    if (drag) cancelDrag()
    else if (selected.size) setSelection([])
  }
})

// ---- dragging a portrait out onto the desktop ----------------------------------------------------------------------

let press = null // { path, li, id, x, y }: the button is down on a tile
let drag = null // { path, li }: a drag is in progress (main is moving the picture)
let suppressClick = false

grid.addEventListener('pointerdown', event => {
  if (event.button !== 0) return
  const li = event.target.closest('li')
  if (!li || li.classList.contains('missing')) return
  press = { path: li.dataset.path, li, id: event.pointerId, x: event.clientX, y: event.clientY }
})

grid.addEventListener('dragstart', event => event.preventDefault()) // no browser drag: it would carry nothing useful

grid.addEventListener('pointermove', event => {
  if (drag && event.buttons === 0) return cancelDrag() // the button came up where this window could not see it
  if (!press || event.pointerId !== press.id || drag) return
  if (event.buttons === 0) { press = null; return }
  if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_START_PX) return
  startDrag()
})

function startDrag() {
  const { path, li, id } = press
  press = null
  try { li.setPointerCapture(id) } catch { return } // without capture the release outside this window would be lost
  drag = { path, li }
  li.classList.add('dragging')
  window.shelf.dragStart(path)
}

function finishDrag(cancelled) {
  if (!drag) return
  const { li } = drag
  drag = null
  suppressClick = true // the release that ends a drag must not also select the tile
  setTimeout(() => { suppressClick = false }, 0)
  li.classList.remove('dragging')
  window.shelf.dragEnd(cancelled)
}

function cancelDrag() { finishDrag(true) }

grid.addEventListener('pointerup', event => {
  if (event.button !== 0) return
  press = null
  if (drag) {
    try { drag.li.releasePointerCapture(event.pointerId) } catch { /* already released */ }
    finishDrag(false)
  }
})
grid.addEventListener('pointercancel', () => { press = null; cancelDrag() })
grid.addEventListener('lostpointercapture', () => cancelDrag())
window.addEventListener('blur', () => { press = null; cancelDrag() })

// ---- files dropped from outside ------------------------------------------------------------------------------------

const hasFiles = event => [...(event.dataTransfer?.types ?? [])].includes('Files')
document.addEventListener('dragover', event => {
  if (!hasFiles(event)) return
  event.preventDefault()
  dropZone.hidden = false
})
document.addEventListener('dragleave', event => { if (!event.relatedTarget) dropZone.hidden = true })
document.addEventListener('drop', event => { event.preventDefault(); dropZone.hidden = true })
window.shelf.onFilesDropped(addDropped)
cancelButton.addEventListener('click', () => {
  if (document.activeElement === cancelButton) addFolderButton.focus()
  cancelButton.disabled = true
  say(t('Cancelling…'), true)
  window.shelf.cancelUnpack().catch(() => {})
})

// ---- messages from the main process --------------------------------------------------------------------------------

window.shelf.onChanged(() => load())
window.shelf.onStatus((text, busy) => say(text, busy === true))
window.shelf.onPreviews(state => {
  previewState = state
  showPreviewControls()
})

load()

// The tile shows a shortened name. On keyboard focus (where there is no hover tooltip) the hint line below the grid
// carries the full name, then goes back to the usual hint.
const tipText = document.getElementById('tip')
const tipDefault = tipText.textContent
grid.addEventListener('focusin', event => {
  const li = event.target.closest?.('li')
  const name = li?.querySelector('.name')?.textContent
  if (name) tipText.textContent = name.replace(/^\u2605\s*/, '')
})
grid.addEventListener('focusout', () => { tipText.textContent = tipDefault })
