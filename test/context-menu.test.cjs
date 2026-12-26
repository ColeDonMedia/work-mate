const test = require('node:test')
const assert = require('node:assert/strict')
const { menuTemplate, cleanModel } = require('../src/context-menu.cjs')
const { sanitizeRects } = require('../src/click-area.cjs')

const find = (items, label) => items.find(item => item.label === label)
const context = (extra = {}) => {
  const calls = []
  const ctx = {
    clickArea: 'window', canRecover: true, calls,
    pick: (kind, value) => calls.push(['pick', kind, value]),
    setClickArea: area => calls.push(['area', area]),
    setLifelike: on => calls.push(['life', on]), setIdleMoves: minutes => calls.push(['moves', minutes]),
    setReminderSound: on => calls.push(['sound', on]),
    addCharacter: () => calls.push(['add']), openGallery: () => calls.push(['gallery']), screenshot: () => calls.push(['shot']),
    hide: () => calls.push(['hide']), close: () => calls.push(['close']), ...extra,
  }
  return ctx
}
const model = {
  hasAvatar: true, zoom: 1,
  animations: [
    { label: 'Idle', value: '0', checked: true }, { label: 'Wave', value: '1' },
    { label: 'Walk', value: 'shapeweld:a', group: 'Shapeweld' }, { label: 'Run', value: 'shapeweld:b', group: 'Shapeweld', disabled: true },
    { label: 'Add animation folder…', value: 'folder' }, { label: 'Import .vrma or .vmd…', value: 'import' },
  ],
  expressions: [{ label: 'Neutral', value: '', checked: true }, { label: 'Happy', value: 'happy' }],
}

test('the menu offers animation, expression and size choices, grouped, with actions last', () => {
  const ctx = context()
  const menu = menuTemplate(model, ctx)
  const animations = find(menu, 'Animation').submenu
  assert.deepEqual(animations.map(i => i.label), ['Idle', 'Wave', 'Shapeweld', undefined, 'Add animation folder…', 'Import .vrma or .vmd…'])
  assert.equal(animations[0].checked, true)
  assert.equal(animations[3].type, 'separator')
  const shapeweld = animations[2].submenu
  assert.deepEqual(shapeweld.map(i => [i.label, i.enabled]), [['Walk', true], ['Run', false]])
  animations[1].click()
  shapeweld[0].click()
  animations[5].click()
  find(menu, 'Expression').submenu[1].click()
  assert.deepEqual(ctx.calls, [['pick', 'animation', '1'], ['pick', 'animation', 'shapeweld:a'], ['pick', 'animation', 'import'], ['pick', 'expression', 'happy']])
})

test('the neutral expression has an empty value and can be picked', () => {
  const ctx = context()
  find(menuTemplate(model, ctx), 'Expression').submenu[0].click()
  assert.deepEqual(ctx.calls, [['pick', 'expression', '']])
})

test('size steps mark the current size, and reset goes back to 100%', () => {
  const ctx = context()
  const size = find(menuTemplate({ ...model, zoom: 1.5 }, ctx), 'Size').submenu
  assert.deepEqual(size.filter(i => i.type === 'radio').map(i => [i.label, i.checked]),
    [['50%', false], ['75%', false], ['100%', false], ['150%', true], ['200%', false]])
  find(size, 'Reset size').click()
  size[0].click()
  assert.deepEqual(ctx.calls, [['pick', 'zoom', 1], ['pick', 'zoom', 0.5]])
})

test('opacity steps mark the current step and a pick sends the number', () => {
  const ctx = context()
  const opacity = find(menuTemplate({ ...model, opacity: 0.75 }, ctx), 'Opacity').submenu
  assert.deepEqual(opacity.map(i => [i.label, i.type, i.checked]),
    [['100%', 'radio', false], ['90%', 'radio', false], ['75%', 'radio', true], ['50%', 'radio', false], ['25%', 'radio', false]])
  opacity[0].click()
  opacity[4].click()
  assert.deepEqual(ctx.calls, [['pick', 'opacity', 1], ['pick', 'opacity', 0.25]])
})

test('opacity reads as 100% when the page sends nothing usable, and is offered only with an avatar', () => {
  for (const opacity of [undefined, null, 'half', NaN, Infinity]) {
    assert.equal(find(menuTemplate({ ...model, opacity }, context()), 'Opacity').submenu[0].checked, true)
  }
  assert.equal(find(menuTemplate({ ...model, hasAvatar: false }, context()), 'Opacity'), undefined)
})

test('brightness presets mark the current one and a pick sends the number', () => {
  const ctx = context()
  const brightness = find(menuTemplate({ ...model, brightness: 1.3 }, ctx), 'Brightness').submenu
  assert.deepEqual(brightness.map(i => [i.label, i.type, i.checked]), [['Dim', 'radio', false], ['Normal', 'radio', false], ['Bright', 'radio', true]])
  brightness[0].click()
  brightness[1].click()
  assert.deepEqual(ctx.calls, [['pick', 'brightness', 0.7], ['pick', 'brightness', 1]])
})

test('brightness reads as Normal when the page sends nothing usable, and is offered only with an avatar', () => {
  for (const brightness of [undefined, null, 'bright', NaN, Infinity]) {
    assert.deepEqual(find(menuTemplate({ ...model, brightness }, context()), 'Brightness').submenu.map(i => i.checked), [false, true, false])
  }
  assert.equal(find(menuTemplate({ ...model, hasAvatar: false }, context()), 'Brightness'), undefined)
})

test('Brightness sits right after Opacity', () => {
  const labels = menuTemplate(model, context()).filter(i => i.label).map(i => i.label)
  assert.equal(labels.indexOf('Brightness'), labels.indexOf('Opacity') + 1)
})

test('the Camera menu marks the chosen view, and a pick sends the view or the turn by name', () => {
  const ctx = context()
  const camera = find(menuTemplate({ ...model, camera: true, turn: true, view: 'bust' }, ctx), 'Camera').submenu
  assert.deepEqual(camera.map(i => [i.label, i.type]), [
    ['Full body', 'radio'], ['Waist up', 'radio'], ['Head and shoulders', 'radio'], [undefined, 'separator'],
    ['Turn left', undefined], ['Turn right', undefined], ['Face front', undefined],
  ])
  assert.deepEqual([camera[0].checked, camera[1].checked, camera[2].checked], [false, false, true])
  for (const item of camera.filter(i => i.click)) item.click()
  assert.deepEqual(ctx.calls, [
    ['pick', 'camera', 'full'], ['pick', 'camera', 'waist'], ['pick', 'camera', 'bust'], ['pick', 'turn', 'left'], ['pick', 'turn', 'right'], ['pick', 'turn', 'front'],
  ])
})

test('the Camera menu reads as Full body when the page names no usable view, and is offered only for a 3D avatar', () => {
  for (const view of [undefined, null, 'close-up', 1, {}]) {
    const camera = find(menuTemplate({ ...model, camera: true, turn: true, view }, context()), 'Camera').submenu
    assert.deepEqual([camera[0].checked, camera[1].checked, camera[2].checked], [true, false, false], String(view))
  }
  assert.equal(find(menuTemplate(model, context()), 'Camera'), undefined, 'a model that cannot be framed has no Camera menu')
  for (const camera of [false, 'yes', 1, null]) assert.equal(find(menuTemplate({ ...model, camera }, context()), 'Camera'), undefined, String(camera))
  assert.equal(find(menuTemplate({ ...model, camera: true, hasAvatar: false }, context()), 'Camera'), undefined)
})

test('a Live2D character gets the three views but no Turn entries', () => {
  const camera = find(menuTemplate({ ...model, camera: true }, context()), 'Camera').submenu
  assert.deepEqual(camera.map(i => i.label), ['Full body', 'Waist up', 'Head and shoulders'])
})

test('Camera sits right after Size', () => {
  const labels = menuTemplate({ ...model, camera: true, turn: true }, context()).filter(i => i.label).map(i => i.label)
  assert.equal(labels.indexOf('Camera'), labels.indexOf('Size') + 1)
})

test('a list with a single choice is not worth a submenu', () => {
  const menu = menuTemplate({ hasAvatar: true, animations: [{ label: 'Idle', value: '0', checked: true }], expressions: [] }, context())
  assert.equal(find(menu, 'Animation'), undefined)
  assert.equal(find(menu, 'Expression'), undefined)
  assert.ok(find(menu, 'Size'))
})

test('without an avatar there is no size, screenshot, animation or expression', () => {
  const menu = menuTemplate({}, context())
  assert.deepEqual(menu.filter(i => i.label).map(i => i.label), ['Reminder sound', 'Work Mate', 'Hourly chime', 'Click area', 'Snap to screen edges', 'Hotkeys', 'Quality', 'Model detail', 'Language', 'Add another character', 'Show avatar gallery', 'Hide this character', 'Close this character'])
})

test('the Work Mate submenu is always offered, shows the saved settings and changes one at a time', () => {
  for (const hasAvatar of [false, true]) {
    const ctx = context({ workMate: { on: true, idle: 10, breaks: 60 }, setWorkMate: patch => ctx.calls.push(['workmate', patch]) })
    const sub = find(menuTemplate({ hasAvatar }, ctx), 'Work Mate').submenu
    assert.deepEqual(sub.filter(i => i.label).map(i => i.label), ['Work Mate is on', 'Idle check-in', 'Break reminder', 'Speak aloud', 'Do not disturb'])
    assert.equal(sub[0].checked, true)
    assert.deepEqual(find(sub, 'Idle check-in').submenu.filter(i => i.checked).map(i => i.label), ['10 min'])
    sub[0].click()
    find(sub, 'Break reminder').submenu.find(i => i.label === 'Off').click()
    find(sub, 'Do not disturb').click()
    assert.deepEqual(ctx.calls, [['workmate', { on: false }], ['workmate', { breaks: 0 }], ['workmate', { dnd: true }]])
  }
})

test('the reminder sound switch is always offered, shows the setting and flips it', () => {
  for (const hasAvatar of [false, true]) {
    const on = context({ reminderSound: true })
    const item = find(menuTemplate({ hasAvatar }, on), 'Reminder sound')
    assert.equal(item.type, 'checkbox')
    assert.equal(item.checked, true)
    item.click()
    const off = context({ reminderSound: false })
    const offItem = find(menuTemplate({ hasAvatar }, off), 'Reminder sound')
    assert.equal(offItem.checked, false)
    offItem.click()
    assert.deepEqual(on.calls, [['sound', false]])
    assert.deepEqual(off.calls, [['sound', true]])
  }
})

test('an unset or damaged reminder sound setting reads as on', () => {
  assert.equal(find(menuTemplate({}, context()), 'Reminder sound').checked, true)
  assert.equal(find(menuTemplate({}, context({ reminderSound: 'loud' })), 'Reminder sound').checked, true)
})

test('click area choices mark the current one and are disabled without a way to recover', () => {
  const ctx = context({ clickArea: 'box', canRecover: false })
  const area = find(menuTemplate(model, ctx), 'Click area').submenu
  assert.deepEqual(area.map(i => [i.label, i.checked, i.enabled]),
    [['Whole window', false, true], ['Box around character', true, false], ['Character outline', false, false]])
  area[0].click()
  assert.deepEqual(ctx.calls, [['area', 'window']])
})

test('hiding one character is only offered when it can be brought back', () => {
  assert.equal(find(menuTemplate(model, context({ canRecover: false })), 'Hide this character'), undefined)
  const ctx = context()
  find(menuTemplate(model, ctx), 'Hide this character').click()
  find(menuTemplate(model, ctx), 'Close this character').click()
  find(menuTemplate(model, ctx), 'Add another character').click()
  find(menuTemplate(model, ctx), 'Show avatar gallery').click()
  find(menuTemplate(model, ctx), 'Save screenshot').click()
  assert.deepEqual(ctx.calls, [['hide'], ['close'], ['add'], ['gallery'], ['shot']])
})

test('"About this model" is offered only for a loaded VRM file, and opens the details', () => {
  const ctx = context({ canShowInfo: true, showModelInfo: () => ctx.calls.push(['info']) })
  const menu = menuTemplate(model, ctx)
  const labels = menu.filter(i => i.label).map(i => i.label)
  assert.ok(labels.indexOf('About this model…') > labels.indexOf('Save screenshot'), 'it sits after the screenshot entry')
  assert.ok(labels.indexOf('About this model…') < labels.indexOf('Close this character'))
  find(menu, 'About this model…').click()
  assert.deepEqual(ctx.calls, [['info']])
  assert.equal(find(menuTemplate(model, context()), 'About this model…'), undefined, 'not a VRM file (a Live2D model, say)')
  assert.equal(find(menuTemplate({}, context({ canShowInfo: true })), 'About this model…'), undefined, 'no model loaded yet')
})

test('ampersands in names are doubled so they are not read as shortcut keys', () => {
  const menu = menuTemplate({ hasAvatar: true, animations: [{ label: 'Rock & Roll', value: '0' }, { label: 'B', value: '1' }] }, context())
  assert.equal(find(menu, 'Animation').submenu[0].label, 'Rock && Roll')
})

test('whatever the page sends is bounded and cleaned', () => {
  const huge = Array.from({ length: 1000 }, (_, i) => ({ label: 'x'.repeat(500), value: String(i) }))
  const clean = cleanModel({ animations: [...huge, null, 5, { label: 3, value: 'a' }, { label: 'a' }], expressions: 'nope', zoom: 'big', hasAvatar: 'yes' })
  assert.equal(clean.animations.length, 300)
  assert.equal(clean.animations[0].label.length, 120)
  assert.deepEqual(clean.expressions, [])
  assert.equal(clean.zoom, 1)
  assert.equal(clean.hasAvatar, false)
  assert.deepEqual(cleanModel(undefined), { animations: [], expressions: [], parts: [], zoom: 1, hasAvatar: false, opacity: 1, brightness: 1, look: null, backdrop: 'none', shadow: false, life: false, moves: false, camera: false, turn: false, view: 'full' })
  assert.equal(cleanModel({ opacity: 0 }).opacity, 0.25, 'an out-of-range opacity is held at the lowest step')
  assert.equal(cleanModel({ brightness: 0 }).brightness, 0.5, 'an out-of-range brightness is held at the darkest allowed')
  assert.deepEqual(cleanModel('text').animations, [])
})

test('shape rectangles from the page are cleaned before they reach the window', () => {
  assert.deepEqual(sanitizeRects([{ x: 1.2, y: 2.7, width: 10.1, height: 5 }], 100, 100), [{ x: 1, y: 2, width: 11, height: 6 }])
  assert.deepEqual(sanitizeRects([{ x: -20, y: -20, width: 500, height: 500 }], 100, 80), [{ x: 0, y: 0, width: 100, height: 80 }])
  assert.deepEqual(sanitizeRects([{ x: 500, y: 0, width: 5, height: 5 }, { x: 0, y: 0, width: 0, height: 5 }], 100, 100), [])
  assert.deepEqual(sanitizeRects([{ x: NaN, y: 0, width: 5, height: 5 }, { x: 0, y: 0, width: '5', height: 5 }, null, 7, 'x'], 100, 100), [])
  assert.deepEqual(sanitizeRects([], 100, 100), [])
})

test('shape input that is not a short enough list is refused, not partly used', () => {
  const rect = { x: 0, y: 0, width: 1, height: 1 }
  assert.equal(sanitizeRects('rects', 100, 100), null)
  assert.equal(sanitizeRects({ length: 1 }, 100, 100), null)
  assert.equal(sanitizeRects(Array(161).fill(rect), 100, 100), null)
  assert.equal(sanitizeRects(Array(160).fill(rect), 100, 100).length, 160)
  assert.equal(sanitizeRects([rect], 0, 100), null)
})

test('blink and look around is a checkbox that flips, and only shows for a character that can do it', () => {
  const ctx = context({ lifelike: true })
  const entry = find(menuTemplate({ ...model, life: true }, ctx), 'Blink and look around')
  assert.equal(entry.type, 'checkbox')
  assert.equal(entry.checked, true)
  entry.click()
  const off = find(menuTemplate({ ...model, life: true }, context({ lifelike: false })), 'Blink and look around')
  assert.equal(off.checked, false)
  const ctxOff = context({ lifelike: false })
  find(menuTemplate({ ...model, life: true }, ctxOff), 'Blink and look around').click()
  assert.deepEqual(ctx.calls, [['life', false]])
  assert.deepEqual(ctxOff.calls, [['life', true]])
  assert.equal(find(menuTemplate(model, context()), 'Blink and look around'), undefined)
  assert.equal(find(menuTemplate({ ...model, life: 'yes' }, context()), 'Blink and look around'), undefined)
})

test('a damaged life setting falls back to blinking on', () => {
  assert.equal(find(menuTemplate({ ...model, life: true }, context({ lifelike: 'no' })), 'Blink and look around').checked, true)
})

test('random moves lists the intervals, marks the current one and picks by minutes', () => {
  const ctx = context({ idleMoves: 5 })
  const submenu = find(menuTemplate({ ...model, moves: true }, ctx), 'Random moves').submenu
  assert.deepEqual(submenu.map(i => [i.label, i.checked]), [['Off', false], ['Every 2 minutes', false], ['Every 5 minutes', true], ['Every 10 minutes', false]])
  submenu[1].click()
  submenu[0].click()
  assert.deepEqual(ctx.calls, [['moves', 2], ['moves', 0]])
  assert.equal(find(menuTemplate(model, context()), 'Random moves'), undefined)
})

test('an unknown moves setting reads as off', () => {
  const submenu = find(menuTemplate({ ...model, moves: true }, context({ idleMoves: 7 })), 'Random moves').submenu
  assert.deepEqual(submenu.filter(i => i.checked).map(i => i.label), ['Off'])
})

test('the edge snap switch is always offered, starts off, shows the setting and flips it', () => {
  for (const hasAvatar of [false, true]) {
    const off = context({ setEdgeSnap: on => off.calls.push(['snap', on]) })
    const item = find(menuTemplate({ hasAvatar }, off), 'Snap to screen edges')
    assert.equal(item.type, 'checkbox')
    assert.equal(item.checked, false, 'an unset setting reads as off')
    item.click()
    const on = context({ edgeSnap: true, setEdgeSnap: value => on.calls.push(['snap', value]) })
    const onItem = find(menuTemplate({ hasAvatar }, on), 'Snap to screen edges')
    assert.equal(onItem.checked, true)
    onItem.click()
    assert.deepEqual(off.calls, [['snap', true]])
    assert.deepEqual(on.calls, [['snap', false]])
  }
})

test('a damaged edge snap setting reads as off', () => {
  for (const bad of ['true', 1, {}, null]) assert.equal(find(menuTemplate({}, context({ edgeSnap: bad })), 'Snap to screen edges').checked, false)
})

test('the Hotkeys submenu is always offered, shows the saved keys and sends a pick to setHotkey', () => {
  for (const hasAvatar of [false, true]) {
    const ctx = context({ hotkeys: { clickThrough: 'CommandOrControl+Shift+F12', hideAll: null }, setHotkey: (action, key) => ctx.calls.push(['hotkey', action, key]) })
    const hotkeys = find(menuTemplate({ hasAvatar }, ctx), 'Hotkeys').submenu
    assert.deepEqual(hotkeys.map(i => i.label), ['Click-through', 'Hide or show all'])
    const ticked = group => find(hotkeys, group).submenu.filter(i => i.checked).map(i => i.label)
    assert.deepEqual(ticked('Click-through'), ['Ctrl+Shift+F12'].map(label => label.replace('Ctrl', process.platform === 'darwin' ? 'Cmd' : 'Ctrl')))
    assert.deepEqual(ticked('Hide or show all'), ['Off'])
    find(find(hotkeys, 'Hide or show all').submenu, 'Off').click()
    find(find(hotkeys, 'Click-through').submenu, process.platform === 'darwin' ? 'Cmd+Shift+F7' : 'Ctrl+Shift+F7').click()
    assert.deepEqual(ctx.calls, [['hotkey', 'hideAll', null], ['hotkey', 'clickThrough', 'CommandOrControl+Shift+F7']])
  }
})

test('the Hotkeys submenu with nothing saved ticks the default keys', () => {
  const hotkeys = find(menuTemplate({}, context()), 'Hotkeys').submenu
  const ticked = group => find(hotkeys, group).submenu.filter(i => i.checked).map(i => i.label.replace('Cmd', 'Ctrl'))
  assert.deepEqual(ticked('Click-through'), ['Ctrl+Shift+F10'])
  assert.deepEqual(ticked('Hide or show all'), ['Ctrl+Shift+F9'])
})

test('the Quality submenu lists every level, marks the current one and sets the one picked', () => {
  const ctx = context({ quality: 'high', setQuality: level => ctx.calls.push(['quality', level]) })
  const quality = find(menuTemplate(model, ctx), 'Quality').submenu
  assert.deepEqual(quality.map(i => [i.label, i.type, i.checked]), [
    ['Low (fastest)', 'radio', false], ['Normal', 'radio', false], ['High (sharp)', 'radio', true], ['Maximum (sharpest)', 'radio', false],
  ])
  quality[0].click()
  quality[1].click()
  assert.deepEqual(ctx.calls, [['quality', 'low'], ['quality', 'normal']])
})

test('the Quality submenu is there with no model open, and an unknown level shows as Normal', () => {
  const quality = find(menuTemplate({ hasAvatar: false }, context({ quality: 'ultra', setQuality: () => {} })), 'Quality').submenu
  assert.deepEqual(quality.filter(i => i.checked).map(i => i.label), ['Normal'])
})

test('a model that can play files gets a Dance submenu with the saved dance settings', () => {
  const ctx = context({ dance: { speed: 1.5, mode: 'shuffle', loops: 2, music: false }, setDance: patch => ctx.calls.push(['dance', patch]) })
  const dance = find(menuTemplate({ ...model, moves: true }, ctx), 'Dance').submenu
  assert.deepEqual(dance.map(i => i.label), ['Speed', 'Playlist', 'Loops per clip', 'Dance music'])
  assert.deepEqual(dance[0].submenu.filter(i => i.checked).map(i => i.label), ['1.5×'])
  assert.deepEqual(dance[1].submenu.filter(i => i.checked).map(i => i.label), ['Shuffle clips'])
  assert.equal(dance[2].enabled, true)
  assert.equal(dance[3].checked, false)
  dance[0].submenu[0].click()
  dance[3].click()
  assert.deepEqual(ctx.calls, [['dance', { speed: 0.5 }], ['dance', { music: true }]])
})

test('there is no Dance submenu for a model that cannot play animation files', () => {
  assert.equal(find(menuTemplate(model, context({ dance: {}, setDance: () => {} })), 'Dance'), undefined)
  assert.equal(find(menuTemplate({ hasAvatar: false }, context({ dance: {}, setDance: () => {} })), 'Dance'), undefined)
})

test('a missing dance setting shows the defaults', () => {
  const dance = find(menuTemplate({ ...model, moves: true }, context({ setDance: () => {} })), 'Dance').submenu
  assert.deepEqual(dance[0].submenu.filter(i => i.checked).map(i => i.label), ['Normal (1×)'])
  assert.deepEqual(dance[1].submenu.filter(i => i.checked).map(i => i.label), ['Repeat one clip'])
  assert.equal(dance[2].enabled, false)
  assert.equal(dance[3].checked, true)
})

test('a long list of clips never pushes the entries that open a dialog out of the menu', () => {
  const clips = Array.from({ length: 1000 }, (_, i) => ({ label: 'clip ' + i, value: 'clip:' + i }))
  const actions = [
    { label: 'Add animation folder…', value: 'folder' }, { label: 'Import .vrma or .vmd…', value: 'import' },
    { label: 'Forget imported clips', value: 'forget-clips' }, { label: 'Import again', value: 'import' },
  ]
  const clean = cleanModel({ animations: [...clips.slice(0, 500), ...actions, ...clips.slice(500)] })
  assert.equal(clean.animations.length, 300, 'the total stays at the cap')
  assert.deepEqual(clean.animations.filter(i => ['folder', 'import', 'forget-clips'].includes(i.value)).map(i => i.label),
    ['Add animation folder…', 'Import .vrma or .vmd…', 'Forget imported clips'], 'one of each action, in order')
  assert.equal(clean.animations.filter(i => i.value.startsWith('clip:')).length, 297)
  assert.equal(clean.animations[0].value, 'clip:0', 'the first clips are the ones kept')
  const menu = find(menuTemplate({ hasAvatar: true, animations: [...clips, ...actions] }, context()), 'Animation').submenu
  assert.deepEqual(menu.slice(-3).map(i => i.label), ['Add animation folder…', 'Import .vrma or .vmd…', 'Forget imported clips'])
})

test('only the first part of an enormous list is looked at', () => {
  const huge = Array.from({ length: 50000 }, (_, i) => ({ label: 'x', value: 'v' + i }))
  huge.push({ label: 'Import', value: 'import' })
  const clean = cleanModel({ animations: huge })
  assert.equal(clean.animations.length, 300)
  assert.equal(clean.animations.some(i => i.value === 'import'), false, 'an action far past the scan limit is not found')
})

test('the hourly chime switch shows the setting (off by default) and flips it', () => {
  let flipped
  const base = context({ hourlyChime: undefined, setHourlyChime: value => { flipped = value } })
  const item = find(menuTemplate({}, base), 'Hourly chime')
  assert.equal(item.type, 'checkbox')
  assert.equal(item.checked, false)
  item.click()
  assert.equal(flipped, true)
  assert.equal(find(menuTemplate({}, context({ hourlyChime: true })), 'Hourly chime').checked, true)
})

test('Background offers transparent, green and blue, marks the current one and sends the pick', () => {
  const ctx = context()
  const backdrop = find(menuTemplate({ ...model, backdrop: 'green' }, ctx), 'Background').submenu
  assert.deepEqual(backdrop.map(i => [i.label, i.type, i.checked]), [['Transparent', 'radio', false], ['Green screen', 'radio', true], ['Blue screen', 'radio', false]])
  backdrop[2].click()
  assert.deepEqual(ctx.calls, [['pick', 'backdrop', 'blue']])
  assert.deepEqual(find(menuTemplate({ ...model, backdrop: 'pink' }, context()), 'Background').submenu.map(i => i.checked), [true, false, false], 'unknown reads as transparent')
  assert.equal(find(menuTemplate({ ...model, hasAvatar: false }, context()), 'Background'), undefined)
})

test('Ground shadow is a checkbox, offered with an avatar, and a pick sends the opposite', () => {
  const ctx = context()
  const item = find(menuTemplate({ ...model, shadow: false }, ctx), 'Ground shadow')
  assert.deepEqual([item.type, item.checked], ['checkbox', false])
  item.click()
  const on = find(menuTemplate({ ...model, shadow: true }, ctx), 'Ground shadow')
  assert.equal(on.checked, true)
  on.click()
  assert.deepEqual(ctx.calls, [['pick', 'shadow', true], ['pick', 'shadow', false]])
  assert.equal(find(menuTemplate({ ...model, hasAvatar: false }, context()), 'Ground shadow'), undefined)
})

test('the Model detail submenu lists three levels, marks the current one and sets the one picked', () => {
  const ctx = context({ detail: 'medium', setDetail: level => ctx.calls.push(['detail', level]) })
  const detail = find(menuTemplate(model, ctx), 'Model detail').submenu
  assert.deepEqual(detail.map(i => [i.label, i.type, i.checked]), [
    ['Full detail', 'radio', false], ['Medium detail', 'radio', true], ['Light detail (fastest)', 'radio', false],
  ])
  detail[2].click()
  assert.deepEqual(ctx.calls, [['detail', 'light']])
})

test('a model with several parts gets a tick box for each, and a way to show them all', () => {
  const ctx = context(), picks = []
  ctx.pick = (kind, value) => picks.push([kind, value])
  const parts = [{ label: 'Hat', value: 'Hat#1', checked: false }, { label: 'A & B', value: 'A#1', checked: true }]
  const menu = find(menuTemplate({ ...model, parts }, ctx), 'Parts').submenu
  assert.deepEqual(menu.map(item => [item.label, item.type, item.checked]), [['Hat', 'checkbox', false], ['A && B', 'checkbox', true], [undefined, 'separator', undefined], ['Show all parts', undefined, undefined]])
  menu[0].click()
  menu[3].click()
  assert.deepEqual(picks, [['part', 'Hat#1'], ['part', null]])
  assert.equal(find(menuTemplate({ ...model, parts: parts.slice(0, 1) }, context()), 'Parts'), undefined, 'one part is nothing to choose')
})

test('a model with an outfit of its own can be put back to it', () => {
  const parts = [{ label: 'Body', value: 'Body#1', checked: true }, { label: 'Hat', value: 'Hat#1', checked: false }]
  const picks = []
  const menu = find(menuTemplate({ hasAvatar: true, parts, outfit: true }, context({ pick: (...args) => picks.push(args) })), 'Parts').submenu
  menu.at(-1).click()
  assert.equal(menu.at(-1).label, 'Original outfit')
  assert.deepEqual(picks, [['part', false]])
})
