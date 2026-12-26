const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtemp, readFile, writeFile } = require('node:fs/promises')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { addToLibrary, mergeIntoLibrary, removeFromLibrary, MAX_LIBRARY, normalizeZoom, normalizePrefs, mergePrefs, SETTINGS_VERSION, restoreBounds, savedCharacters, charactersToSave, placeBeside, placeAt, spawnSpot } = require('../src/window-state.cjs')
const { LIMITS } = require('../src/model-scan.cjs')
const { createSettings } = require('../src/settings.cjs')

const min = { minWidth: 290, minHeight: 300 }
const noPrefs = { fps: null, motion: null, animation: null, expression: null, opacity: null, brightness: null, camera: null, backdrop: null, shadow: null, look: null, effect: null }
const screens = [{ x: 0, y: 0, width: 1920, height: 1040 }, { x: 1920, y: 0, width: 1280, height: 1024 }]

test('keeps bounds that sit on a display', () => {
  const saved = { x: 100, y: 50, width: 400, height: 500 }
  assert.deepEqual(restoreBounds(saved, screens, min), saved)
})

test('keeps bounds on a second display', () => {
  const saved = { x: 2500, y: 100, width: 330, height: 420 }
  assert.deepEqual(restoreBounds(saved, screens, min), saved)
})

test('rejects bounds saved on a display that is gone', () => {
  assert.equal(restoreBounds({ x: 4000, y: 100, width: 330, height: 420 }, screens, min), null)
  assert.equal(restoreBounds({ x: 100, y: 5000, width: 330, height: 420 }, screens, min), null)
})

test('rejects a window with only a sliver on screen', () => {
  assert.equal(restoreBounds({ x: -300, y: 100, width: 330, height: 420 }, screens, min), null)
})

test('allows partly off-screen windows while the drag strip stays reachable', () => {
  const saved = { x: -200, y: 100, width: 330, height: 420 }
  assert.deepEqual(restoreBounds(saved, screens, min), saved)
})

test('rejects missing or malformed values', () => {
  for (const saved of [undefined, null, {}, 'x', { x: 0, y: 0, width: '330', height: 420 }, { x: NaN, y: 0, width: 330, height: 420 }]) {
    assert.equal(restoreBounds(saved, screens, min), null)
  }
})

test('raises undersized bounds to the minimum', () => {
  assert.deepEqual(restoreBounds({ x: 10, y: 10, width: 50, height: 60 }, screens, min), { x: 10, y: 10, width: 290, height: 300 })
})

test('settings round-trip through disk', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'mate-')), 'settings.json')
  const first = createSettings(path)
  await first.load()
  await first.update({ lastAvatar: 'a.vrm' })
  await first.update({ bounds: { x: 1 } })
  const second = createSettings(path)
  await second.load()
  assert.equal(second.get('lastAvatar'), 'a.vrm')
  assert.deepEqual(second.get('bounds'), { x: 1 })
})

test('settings fall back to defaults when the file is corrupt or not an object', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mate-'))
  for (const content of ['{not json', '[1,2]', 'null']) {
    const path = join(dir, 'settings.json')
    await writeFile(path, content)
    const settings = createSettings(path)
    assert.deepEqual(await settings.load(), {})
    assert.equal(settings.get('lastAvatar'), undefined)
  }
})

test('flushSync writes the latest values immediately', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'mate-')), 'settings.json')
  const settings = createSettings(path)
  await settings.load()
  settings.update({ bounds: { x: 7 } })
  settings.flushSync()
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { bounds: { x: 7 } })
})

test('savedCharacters reads the list format', () => {
  const bounds = { x: 1, y: 2, width: 3, height: 4 }
  assert.deepEqual(savedCharacters({ characters: [{ path: 'a.vrm', bounds }, { path: 5 }, null, 'x'] }),
    [{ path: 'a.vrm', bounds, zoom: 1, prefs: noPrefs }, { path: null, bounds: null, zoom: 1, prefs: noPrefs }])
})

test('savedCharacters upgrades the older single-avatar format', () => {
  const bounds = { x: 1, y: 2, width: 3, height: 4 }
  assert.deepEqual(savedCharacters({ lastAvatar: 'a.vrm', bounds }), [{ path: 'a.vrm', bounds, zoom: 1, prefs: noPrefs }])
  assert.deepEqual(savedCharacters({ bounds }), [{ path: null, bounds, zoom: 1, prefs: noPrefs }])
})

test('savedCharacters returns nothing for empty or unusable settings', () => {
  for (const values of [undefined, {}, { characters: 'x' }, { lastAvatar: 0 }]) assert.deepEqual(savedCharacters(values), [])
})

test('charactersToSave drops empty windows unless nothing else is left', () => {
  const a = { path: 'a', bounds: 1 }, b = { path: 'b', bounds: 2 }, empty = { path: null, bounds: 3 }
  assert.deepEqual(charactersToSave([a, empty, b]), [a, b])
  assert.deepEqual(charactersToSave([empty, { path: null, bounds: 4 }]), [empty])
  assert.deepEqual(charactersToSave([]), [])
})

test('placeBeside puts the new window to the right when it fits, else offsets it', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 }
  assert.deepEqual(placeBeside({ x: 100, y: 50, width: 330, height: 420 }, area), { x: 440, y: 50, width: 330, height: 420 })
  assert.deepEqual(placeBeside({ x: 1500, y: 50, width: 330, height: 420 }, area), { x: 1540, y: 50, width: 330, height: 420 })
})

test('normalizeZoom clamps to the allowed range and defaults to 1', () => {
  assert.equal(normalizeZoom(1.234), 1.23)
  assert.equal(normalizeZoom(9), 2.5)
  assert.equal(normalizeZoom(0.01), 0.4)
  for (const bad of [undefined, null, 'x', NaN, Infinity]) assert.equal(normalizeZoom(bad), 1)
})

test('savedCharacters keeps a saved zoom and repairs a bad one', () => {
  assert.equal(savedCharacters({ characters: [{ path: 'a', zoom: 1.5 }] })[0].zoom, 1.5)
  assert.equal(savedCharacters({ characters: [{ path: 'a', zoom: 'big' }] })[0].zoom, 1)
})

test('addToLibrary puts the newest first without duplicates and ignores bad data', () => {
  assert.deepEqual(addToLibrary(['a', 'b'], 'b'), ['b', 'a'])
  assert.deepEqual(addToLibrary(undefined, 'a'), ['a'])
  assert.deepEqual(addToLibrary(['a', 5, ''], 'c'), ['c', 'a'])
  // The cap was 200; it is now 1000 so one folder scan (up to 1000 models) fits in the gallery.
  const full = addToLibrary(Array.from({ length: MAX_LIBRARY + 50 }, (_, i) => 'f' + i), 'new')
  assert.equal(full.length, MAX_LIBRARY)
  assert.equal(full[0], 'new')
})

test('the gallery holds at least as many models as one folder scan can return', () => {
  assert.ok(MAX_LIBRARY >= LIMITS.maxModels)
})

test('mergeIntoLibrary adds new files after the ones listed, once each, and counts the rest', () => {
  const merged = mergeIntoLibrary(['a', 'b'], ['c', 'a', 'd', 'c', 5, ''])
  assert.deepEqual(merged, { list: ['a', 'b', 'c', 'd'], added: 2, existing: 1, skipped: 0 })
  assert.deepEqual(mergeIntoLibrary(undefined, ['x']), { list: ['x'], added: 1, existing: 0, skipped: 0 })
  assert.deepEqual(mergeIntoLibrary(['a'], undefined), { list: ['a'], added: 0, existing: 0, skipped: 0 })
  assert.deepEqual(mergeIntoLibrary(['a', 7, ''], ['b']).list, ['a', 'b'])
})

test('mergeIntoLibrary never drops an entry to make room; what does not fit is counted', () => {
  const merged = mergeIntoLibrary(['a', 'b', 'c'], ['d', 'e', 'f', 'a'], 5)
  assert.deepEqual(merged, { list: ['a', 'b', 'c', 'd', 'e'], added: 2, existing: 1, skipped: 1 })
  const crowded = mergeIntoLibrary(Array.from({ length: MAX_LIBRARY }, (_, i) => 'f' + i), ['new', 'f1'])
  assert.equal(crowded.list.length, MAX_LIBRARY)
  assert.equal(crowded.skipped, 1)
  assert.equal(crowded.existing, 1)
  assert.equal(crowded.list.at(-1), 'f' + (MAX_LIBRARY - 1))
})

test('placeAt puts the middle of a window under the cursor and keeps it inside the work area', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 }
  const size = { width: 330, height: 420 }
  assert.deepEqual(placeAt({ x: 800, y: 500 }, size, area), { x: 635, y: 290, width: 330, height: 420 })
  assert.deepEqual(placeAt({ x: 5, y: 5 }, size, area), { x: 0, y: 0, width: 330, height: 420 })
  assert.deepEqual(placeAt({ x: 1919, y: 1039 }, size, area), { x: 1590, y: 620, width: 330, height: 420 })
  // A work area that does not start at 0 (a second monitor to the left, a taskbar at the top).
  const second = { x: -1920, y: 40, width: 1920, height: 1000 }
  assert.deepEqual(placeAt({ x: -1900, y: 50 }, size, second), { x: -1920, y: 40, width: 330, height: 420 })
  assert.deepEqual(placeAt({ x: -10, y: 1000 }, size, second), { x: -330, y: 620, width: 330, height: 420 })
})

test('placeAt still returns a position when the window is larger than the work area', () => {
  const placed = placeAt({ x: 100, y: 100 }, { width: 500, height: 500 }, { x: 0, y: 0, width: 300, height: 300 })
  assert.equal(placed.x, 0)
  assert.equal(placed.y, 0)
})

test('removeFromLibrary removes only the listed paths', () => {
  assert.deepEqual(removeFromLibrary(['a', 'b', 'c'], ['a', 'c', 'zzz']), ['b'])
  assert.deepEqual(removeFromLibrary(['a'], 'a'), ['a'])
  assert.deepEqual(removeFromLibrary(undefined, ['a']), [])
})

test('normalizePrefs keeps valid values and turns everything else into "not chosen"', () => {
  assert.deepEqual(normalizePrefs({ fps: 24, motion: false, animation: 'shapeweld:wave', expression: 'happy', opacity: 0.5, brightness: 1.3, camera: 'bust', backdrop: null, shadow: null, look: null, effect: null }),
    { fps: 24, motion: false, animation: 'shapeweld:wave', expression: 'happy', opacity: 0.5, brightness: 1.3, camera: 'bust', backdrop: null, shadow: null, look: null, effect: null })
  assert.deepEqual(normalizePrefs({ fps: '30' }).fps, 30)
  for (const bad of [undefined, null, 'x', 5, [], { fps: 60, motion: 'yes', animation: '', expression: 7, opacity: '0.5', brightness: '1.3', camera: 'close', backdrop: null, shadow: null, look: null, effect: null }]) {
    assert.deepEqual(normalizePrefs(bad), noPrefs)
  }
  assert.equal(normalizePrefs({ animation: 'x'.repeat(201) }).animation, null)
})

test('mergePrefs changes only the fields named in the patch', () => {
  const current = { fps: 15, motion: true, animation: 'a', expression: 'happy', opacity: 0.75, brightness: 0.7, camera: 'full', backdrop: null, shadow: null, look: null, effect: null }
  assert.deepEqual(mergePrefs(current, { expression: 'sad' }), { fps: 15, motion: true, animation: 'a', expression: 'sad', opacity: 0.75, brightness: 0.7, camera: 'full', backdrop: null, shadow: null, look: null, effect: null })
  assert.deepEqual(mergePrefs(current, { opacity: 0.5 }), { ...current, opacity: 0.5 })
  assert.equal(mergePrefs(current, { opacity: null }).opacity, null)
  assert.equal(mergePrefs(current, { fps: 30 }).opacity, 0.75, 'a patch that does not name opacity leaves it alone')
  assert.deepEqual(mergePrefs(current, { brightness: 1.3 }), { ...current, brightness: 1.3 })
  assert.equal(mergePrefs(current, { brightness: null }).brightness, null)
  assert.equal(mergePrefs(current, { opacity: 0.5 }).brightness, 0.7, 'a patch that does not name brightness leaves it alone')
  assert.equal(mergePrefs(current, { brightness: 0.7 }).opacity, 0.75, 'and brightness does not touch opacity')
  assert.deepEqual(mergePrefs(current, { camera: 'bust', backdrop: null, shadow: null, look: null, effect: null }), { ...current, camera: 'bust', backdrop: null, shadow: null, look: null, effect: null })
  assert.equal(mergePrefs(current, { camera: 'sideways', backdrop: null, shadow: null, look: null, effect: null }).camera, null, 'a value that is not a framing is "not chosen"')
  assert.equal(mergePrefs(current, { brightness: 1.3 }).camera, 'full', 'a patch that does not name the camera leaves it alone')
  assert.deepEqual(mergePrefs(current, { animation: null, expression: null }), { fps: 15, motion: true, animation: null, expression: null, opacity: 0.75, brightness: 0.7, camera: 'full', backdrop: null, shadow: null, look: null, effect: null })
  assert.deepEqual(mergePrefs(undefined, { fps: 30 }), { ...noPrefs, fps: 30 })
  assert.deepEqual(mergePrefs(current, undefined), current)
})

test('savedCharacters carries each character\'s prefs and repairs bad ones', () => {
  const saved = savedCharacters({ characters: [
    { path: 'a', prefs: { fps: 30, motion: false, animation: 'library:x', expression: 'happy', opacity: 0.9, brightness: 1.3, camera: 'bust', backdrop: null, shadow: null, look: null, effect: null } },
    { path: 'b', prefs: { fps: 99, animation: 12 } },
    { path: 'c' },
  ] })
  assert.deepEqual(saved[0].prefs, { fps: 30, motion: false, animation: 'library:x', expression: 'happy', opacity: 0.9, brightness: 1.3, camera: 'bust', backdrop: null, shadow: null, look: null, effect: null })
  assert.deepEqual(saved[1].prefs, noPrefs)
  assert.deepEqual(saved[2].prefs, noPrefs)
})

test('a settings file with prefs survives a save and reload and carries the version', async () => {
  const path = join(await mkdtemp(join(tmpdir(), 'mate-')), 'settings.json')
  const first = createSettings(path, { version: SETTINGS_VERSION })
  await first.load()
  await first.update({ characters: [{ path: 'a.vrm', bounds: null, zoom: 1, prefs: { fps: 24, motion: true, animation: '2', expression: 'happy', opacity: 0.5, brightness: 0.7, camera: 'bust', backdrop: null, shadow: null, look: null, effect: null } }] })
  const onDisk = JSON.parse(await readFile(path, 'utf8'))
  assert.equal(onDisk.version, SETTINGS_VERSION)
  const second = createSettings(path, { version: SETTINGS_VERSION })
  await second.load()
  assert.deepEqual(savedCharacters({ characters: second.get('characters') })[0].prefs,
    { fps: 24, motion: true, animation: '2', expression: 'happy', opacity: 0.5, brightness: 0.7, camera: 'bust', backdrop: null, shadow: null, look: null, effect: null })
})

test('a settings file from before the opacity setting loads with opacity "not chosen"', () => {
  const saved = savedCharacters({ characters: [{ path: 'a.vrm', zoom: 1.5, prefs: { fps: 24, motion: true, animation: '2', expression: 'happy' } }] })
  assert.deepEqual(saved[0].prefs, { fps: 24, motion: true, animation: '2', expression: 'happy', opacity: null, brightness: null, camera: null, backdrop: null, shadow: null, look: null, effect: null })
})

test('a settings file from before the brightness setting loads with brightness "not chosen" and keeps its opacity', () => {
  const saved = savedCharacters({ characters: [{ path: 'a.vrm', zoom: 1, prefs: { fps: 24, motion: true, animation: '2', expression: 'happy', opacity: 0.5 } }] })
  assert.deepEqual(saved[0].prefs, { fps: 24, motion: true, animation: '2', expression: 'happy', opacity: 0.5, brightness: null, camera: null, backdrop: null, shadow: null, look: null, effect: null })
})

test('a settings file from before the camera setting loads with the camera "not chosen" and keeps brightness', () => {
  const saved = savedCharacters({ characters: [{ path: 'a.vrm', zoom: 1, prefs: { fps: 24, motion: true, animation: '2', expression: 'happy', opacity: 0.5, brightness: 1.3 } }] })
  assert.deepEqual(saved[0].prefs, { fps: 24, motion: true, animation: '2', expression: 'happy', opacity: 0.5, brightness: 1.3, camera: null, backdrop: null, shadow: null, look: null, effect: null })
})

test('spawnSpot puts gallery characters right of the gallery, each a little lower and further along', () => {
  const area = { x: 0, y: 0, width: 2560, height: 1400 }
  const gallery = { x: 200, y: 100, width: 780, height: 600 }
  const size = { width: 330, height: 420 }
  assert.deepEqual(spawnSpot(0, gallery, size, area), { x: 990, y: 140, width: 330, height: 420 })
  assert.deepEqual(spawnSpot(1, gallery, size, area), { x: 1030, y: 180, width: 330, height: 420 })
  assert.deepEqual(spawnSpot(8, gallery, size, area), spawnSpot(0, gallery, size, area), 'the cascade starts again after eight')
})

test('spawnSpot goes left of the gallery when the right side is off the screen, and stays inside the work area', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 }
  const size = { width: 330, height: 420 }
  const left = spawnSpot(0, { x: 1300, y: 100, width: 600, height: 500 }, size, area)
  assert.equal(left.x, 960)
  const crowded = spawnSpot(7, { x: 1500, y: 700, width: 400, height: 300 }, size, area)
  assert.ok(crowded.x >= 0 && crowded.x + 330 <= 1920 && crowded.y >= 0 && crowded.y + 420 <= 1040)
  assert.ok(spawnSpot(-3, { x: 0, y: 0, width: 100, height: 100 }, size, area).x >= 0)
})

test('a backdrop is one of the known colours, or not chosen', () => {
  assert.equal(normalizePrefs({ backdrop: 'green' }).backdrop, 'green')
  assert.equal(normalizePrefs({ backdrop: 'blue' }).backdrop, 'blue')
  for (const bad of ['red', '', 5, null, undefined, {}]) assert.equal(normalizePrefs({ backdrop: bad }).backdrop, null)
  assert.equal(mergePrefs({ backdrop: 'green' }, { fps: 24 }).backdrop, 'green', 'other changes keep it')
  assert.equal(mergePrefs({ backdrop: 'green' }, { backdrop: 'none' }).backdrop, 'none')
})

test('shadow is on, off or not chosen', () => {
  assert.equal(normalizePrefs({ shadow: true }).shadow, true)
  assert.equal(normalizePrefs({ shadow: false }).shadow, false)
  for (const bad of ['yes', 1, null, undefined]) assert.equal(normalizePrefs({ shadow: bad }).shadow, null)
  assert.equal(mergePrefs({ shadow: true }, { fps: 24 }).shadow, true)
})
