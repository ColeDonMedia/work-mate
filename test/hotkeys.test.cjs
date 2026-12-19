const test = require('node:test')
const assert = require('node:assert/strict')
const {
  HOTKEY_ACTIONS, HOTKEY_CHOICES, DEFAULT_HOTKEYS, hotkeyLabel, normalizeHotkeys, canChooseHotkey, hotkeyMenu,
} = require('../src/hotkeys.cjs')

const F = key => 'CommandOrControl+Shift+' + key

test('the defaults are the shortcuts the app has always had', () => {
  assert.deepEqual(DEFAULT_HOTKEYS, { clickThrough: F('F10'), hideAll: F('F9') })
  assert.ok(HOTKEY_CHOICES.includes(DEFAULT_HOTKEYS.clickThrough) && HOTKEY_CHOICES.includes(DEFAULT_HOTKEYS.hideAll))
})

test('every offered key is Ctrl+Shift plus a function key, so none can type text or clash with the system', () => {
  assert.equal(new Set(HOTKEY_CHOICES).size, HOTKEY_CHOICES.length)
  for (const key of HOTKEY_CHOICES) assert.match(key, /^CommandOrControl\+Shift\+F(6|7|8|9|10|11|12)$/)
})

test('labels read as Ctrl+Shift+F10, Cmd on a Mac, Off for none', () => {
  assert.equal(hotkeyLabel(F('F10'), 'win32'), 'Ctrl+Shift+F10')
  assert.equal(hotkeyLabel(F('F10'), 'linux'), 'Ctrl+Shift+F10')
  assert.equal(hotkeyLabel(F('F10'), 'darwin'), 'Cmd+Shift+F10')
  assert.equal(hotkeyLabel(null), 'Off')
})

test('nothing saved means the defaults, and a damaged value falls back to them', () => {
  for (const value of [undefined, null, 5, 'x', [], {}, { clickThrough: 'Ctrl+C', hideAll: 'Alt+Tab' }, { clickThrough: 7, hideAll: {} }]) {
    assert.deepEqual(normalizeHotkeys(value), DEFAULT_HOTKEYS)
  }
})

test('a saved choice is kept, per action', () => {
  assert.deepEqual(normalizeHotkeys({ clickThrough: F('F12'), hideAll: F('F7') }), { clickThrough: F('F12'), hideAll: F('F7') })
  assert.deepEqual(normalizeHotkeys({ clickThrough: F('F12') }), { clickThrough: F('F12'), hideAll: F('F9') })
  assert.deepEqual(normalizeHotkeys({ hideAll: F('F6') }), { clickThrough: F('F10'), hideAll: F('F6') })
})

test('hide or show can be off, and click-through never can', () => {
  assert.deepEqual(normalizeHotkeys({ clickThrough: F('F10'), hideAll: null }), { clickThrough: F('F10'), hideAll: null })
  assert.equal(normalizeHotkeys({ clickThrough: null, hideAll: F('F8') }).clickThrough, DEFAULT_HOTKEYS.clickThrough)
  // A missing hide key is the default, not off: only an explicit null turns it off.
  assert.equal(normalizeHotkeys({ clickThrough: F('F10') }).hideAll, DEFAULT_HOTKEYS.hideAll)
})

test('the two actions never share a key', () => {
  // Click-through keeps the key; hide goes back to its default.
  assert.deepEqual(normalizeHotkeys({ clickThrough: F('F7'), hideAll: F('F7') }), { clickThrough: F('F7'), hideAll: F('F9') })
  // When the default is the key in question, hide is off rather than sharing it.
  assert.deepEqual(normalizeHotkeys({ clickThrough: F('F9'), hideAll: F('F9') }), { clickThrough: F('F9'), hideAll: null })
  assert.deepEqual(normalizeHotkeys({ clickThrough: F('F9') }), { clickThrough: F('F9'), hideAll: null })
})

test('normalizing twice changes nothing', () => {
  for (const value of [undefined, { clickThrough: F('F9') }, { clickThrough: F('F7'), hideAll: F('F7') }, { hideAll: null }]) {
    const once = normalizeHotkeys(value)
    assert.deepEqual(normalizeHotkeys(once), once)
  }
})

test('canChooseHotkey allows an offered key the other action does not use', () => {
  assert.equal(canChooseHotkey(DEFAULT_HOTKEYS, 'clickThrough', F('F12')), true)
  assert.equal(canChooseHotkey(DEFAULT_HOTKEYS, 'hideAll', F('F6')), true)
  assert.equal(canChooseHotkey(DEFAULT_HOTKEYS, 'hideAll', null), true)
  assert.equal(canChooseHotkey(DEFAULT_HOTKEYS, 'clickThrough', DEFAULT_HOTKEYS.clickThrough), true)
})

test('canChooseHotkey refuses the other action\'s key, a key that is not offered, an unknown action and click-through off', () => {
  assert.equal(canChooseHotkey(DEFAULT_HOTKEYS, 'clickThrough', DEFAULT_HOTKEYS.hideAll), false)
  assert.equal(canChooseHotkey(DEFAULT_HOTKEYS, 'hideAll', DEFAULT_HOTKEYS.clickThrough), false)
  for (const bad of ['Ctrl+C', 'Alt+Tab', '', 5, undefined, {}]) {
    assert.equal(canChooseHotkey(DEFAULT_HOTKEYS, 'hideAll', bad), false, String(bad))
    assert.equal(canChooseHotkey(DEFAULT_HOTKEYS, 'clickThrough', bad), false, String(bad))
  }
  assert.equal(canChooseHotkey(DEFAULT_HOTKEYS, 'clickThrough', null), false)
  assert.equal(canChooseHotkey(DEFAULT_HOTKEYS, 'volume', F('F6')), false)
  assert.equal(canChooseHotkey(DEFAULT_HOTKEYS, undefined, F('F6')), false)
})

const find = (menu, label) => menu.find(item => item.label === label)

test('the menu has one list of keys per action, in the same order as HOTKEY_ACTIONS', () => {
  const menu = hotkeyMenu(DEFAULT_HOTKEYS, () => {}, 'win32')
  assert.deepEqual(menu.map(item => item.label), ['Click-through', 'Hide or show all'])
  assert.equal(menu.length, HOTKEY_ACTIONS.length)
  assert.deepEqual(find(menu, 'Click-through').submenu.map(item => item.label), HOTKEY_CHOICES.map(key => hotkeyLabel(key, 'win32')))
  // Only hide or show gets an Off entry, after the keys.
  assert.equal(find(menu, 'Click-through').submenu.some(item => item.label === 'Off'), false)
  assert.equal(find(menu, 'Hide or show all').submenu.at(-1).label, 'Off')
})

test('the menu ticks the current key of each action', () => {
  const menu = hotkeyMenu({ clickThrough: F('F12'), hideAll: F('F7') }, () => {}, 'win32')
  const ticked = label => find(menu, label).submenu.filter(item => item.checked).map(item => item.label)
  assert.deepEqual(ticked('Click-through'), ['Ctrl+Shift+F12'])
  assert.deepEqual(ticked('Hide or show all'), ['Ctrl+Shift+F7'])
  assert.deepEqual(find(hotkeyMenu({ hideAll: null }, () => {}, 'win32'), 'Hide or show all').submenu.filter(item => item.checked).map(item => item.label), ['Off'])
})

test('every entry is a radio item', () => {
  for (const group of hotkeyMenu(DEFAULT_HOTKEYS, () => {}, 'win32')) for (const item of group.submenu) assert.equal(item.type, 'radio')
})

test('a key the other action uses is greyed out, and the current one is not', () => {
  const menu = hotkeyMenu(DEFAULT_HOTKEYS, () => {}, 'win32')
  const state = (group, label) => find(find(menu, group).submenu, label).enabled
  assert.equal(state('Click-through', 'Ctrl+Shift+F9'), false, 'hide uses F9')
  assert.equal(state('Click-through', 'Ctrl+Shift+F10'), true, 'its own key stays enabled')
  assert.equal(state('Click-through', 'Ctrl+Shift+F12'), true)
  assert.equal(state('Hide or show all', 'Ctrl+Shift+F10'), false, 'click-through uses F10')
  assert.equal(state('Hide or show all', 'Ctrl+Shift+F9'), true)
  assert.equal(state('Hide or show all', 'Off'), true)
})

test('picking an entry calls set with the action and the key (null for Off)', () => {
  const calls = []
  const menu = hotkeyMenu(DEFAULT_HOTKEYS, (action, key) => calls.push([action, key]), 'win32')
  find(find(menu, 'Click-through').submenu, 'Ctrl+Shift+F12').click()
  find(find(menu, 'Hide or show all').submenu, 'Ctrl+Shift+F6').click()
  find(find(menu, 'Hide or show all').submenu, 'Off').click()
  assert.deepEqual(calls, [['clickThrough', F('F12')], ['hideAll', F('F6')], ['hideAll', null]])
})

test('a damaged saved value still gives a working menu with the defaults ticked', () => {
  const menu = hotkeyMenu('broken', () => {}, 'win32')
  assert.deepEqual(find(menu, 'Click-through').submenu.filter(item => item.checked).map(item => item.label), ['Ctrl+Shift+F10'])
  assert.deepEqual(find(menu, 'Hide or show all').submenu.filter(item => item.checked).map(item => item.label), ['Ctrl+Shift+F9'])
})
