// The right-click menu on a character. The page lists its own animations and expressions and says
// which is chosen; this turns that list into a native menu. A choice goes back to the page by name,
// and the page checks it against its own lists, so the menu can only pick what the page offered.
const { CLICK_AREAS, CLICK_AREA_LABELS, normalizeClickArea, clickAreaAvailable } = require('./click-area.cjs')
const { IDLE_MOVES, IDLE_MOVE_LABELS, normalizeIdleMoves, normalizeLifelike } = require('./life-settings.cjs')
const { normalizeReminderSound, normalizeHourlyChime } = require('./reminders.cjs')
const { DETAIL_ORDER, DETAIL_LABELS, normalizeDetail } = require('./detail.cjs')
const { QUALITY_ORDER, QUALITY_LABELS, normalizeQuality } = require('./quality.cjs')
const i18n = require('./i18n.cjs')
const { t, T } = i18n
const { danceMenu } = require('./dance-settings.cjs')
const { normalizeEdgeSnap } = require('./snap.cjs')
const { hotkeyMenu } = require('./hotkeys.cjs')
const { workMateMenu } = require('./work-mate.cjs')
const { OPACITY_LEVELS, normalizeOpacity, BRIGHTNESS_LEVELS, normalizeBrightness, CAMERA_VIEWS, normalizeCamera, BACKDROPS, normalizeBackdrop, LOOK_PRESETS, normalizeLookPreset } = require('./view-settings.cjs')

// Entries in the animation list that open a dialog instead of playing something.
const ACTIONS = new Set(['folder', 'refresh-folder', 'pack', 'import', 'forget-clips'])
const MAX_ITEMS = 300
const MAX_SCANNED = 2000 // entries looked at, so a page that sends a huge list cannot make the scan slow
const MAX_TEXT = 120
const SIZES = [0.5, 0.75, 1, 1.5, 2]
const CAMERA_LABELS = { full: T('Full body'), waist: T('Waist up'), bust: T('Head and shoulders') }

const text = (value, max = MAX_TEXT) => String(value).slice(0, max)
// "&" marks a keyboard shortcut letter in a Windows menu, so a literal one is doubled.
const label = value => text(value).replaceAll('&', '&&')

// At most MAX_ITEMS entries. Entries that open a dialog (once each) are always kept: they sit after the clips in the
// list, and a long list of clips must not push them out of the menu.
function cleanItems(items) {
  const valid = []
  for (const item of Array.isArray(items) ? items.slice(0, MAX_SCANNED) : []) {
    if (!item || typeof item.label !== 'string' || typeof item.value !== 'string') continue
    valid.push({
      label: text(item.label), value: text(item.value, 200), group: typeof item.group === 'string' ? text(item.group) : null,
      checked: item.checked === true, disabled: item.disabled === true,
    })
  }
  const isAction = item => !item.group && ACTIONS.has(item.value)
  const seen = new Set()
  const actions = new Set(valid.filter(item => isAction(item) && !seen.has(item.value) && seen.add(item.value)))
  let room = MAX_ITEMS - actions.size
  return valid.filter(item => actions.has(item) || (!isAction(item) && room-- > 0))
}

function cleanModel(model) {
  const given = model && typeof model === 'object' ? model : {}
  return {
    animations: cleanItems(given.animations), expressions: cleanItems(given.expressions), parts: cleanItems(given.parts), ...(given.outfit === true ? { outfit: true } : {}),
    zoom: Number.isFinite(given.zoom) ? given.zoom : 1, hasAvatar: given.hasAvatar === true, opacity: normalizeOpacity(given.opacity) ?? 1,
    brightness: normalizeBrightness(given.brightness) ?? 1, look: normalizeLookPreset(given.look),
    backdrop: normalizeBackdrop(given.backdrop) ?? 'none', shadow: given.shadow === true,
    // What this avatar can do: blink and look around, play other animation files, and be framed (3D and Live2D) and turned (3D only).
    life: given.life === true, moves: given.moves === true, camera: given.camera === true, turn: given.turn === true, view: normalizeCamera(given.view) ?? 'full',
  }
}

const choice = (item, pick) => ({
  label: label(item.label), type: item.checked ? 'radio' : 'normal', checked: item.checked, enabled: !item.disabled, click: () => pick(item.value),
})

// A list of choices: plain entries first, each group as a submenu, then the entries that open a dialog.
function choiceMenu(items, pick) {
  const plain = items.filter(item => !item.group && !ACTIONS.has(item.value))
  const groups = [...new Set(items.filter(item => item.group).map(item => item.group))]
  const actions = items.filter(item => !item.group && ACTIONS.has(item.value))
  const out = plain.map(item => choice(item, pick))
  for (const group of groups) {
    const members = items.filter(item => item.group === group)
    if (members.length) out.push({ label: label(group), submenu: members.map(item => choice(item, pick)) })
  }
  if (actions.length) {
    if (out.length) out.push({ type: 'separator' })
    out.push(...actions.map(item => ({ label: label(item.label), click: () => pick(item.value) })))
  }
  return out
}

// ctx: { clickArea, canRecover, lifelike, idleMoves, workMate, setWorkMate(patch), reminderSound, quality, dance, pick(kind, value), setClickArea(area), setLifelike(on),
//        setIdleMoves(minutes), setReminderSound(on), hourlyChime, setHourlyChime(on), setQuality(level), setDance(patch), edgeSnap, setEdgeSnap(on), hotkeys,
//        setHotkey(action, accelerator), addCharacter(), openGallery(), screenshot(),
//        canShowInfo, showModelInfo(), hide(), close() }
function menuTemplate(model, ctx) {
  const clean = cleanModel(model)
  const current = normalizeClickArea(ctx.clickArea)
  const lifelike = normalizeLifelike(ctx.lifelike)
  const moves = normalizeIdleMoves(ctx.idleMoves)
  const out = []
  if (clean.animations.length > 1) out.push({ label: t('Animation'), submenu: choiceMenu(clean.animations, value => ctx.pick('animation', value)) })
  if (clean.expressions.length > 1) out.push({ label: t('Expression'), submenu: choiceMenu(clean.expressions, value => ctx.pick('expression', value)) })
  if (clean.hasAvatar) {
    out.push({
      label: t('Size'),
      submenu: [
        ...SIZES.map(size => ({
          label: Math.round(size * 100) + '%', type: 'radio', checked: Math.abs(clean.zoom - size) < 0.01, click: () => ctx.pick('zoom', size),
        })),
        { type: 'separator' },
        { label: t('Mini mode'), type: 'checkbox', checked: clean.zoom <= 0.5, click: () => ctx.pick('mini', null) },
        { label: t('Reset size'), click: () => ctx.pick('zoom', 1) },
      ],
    })
  }
  // How much of a 3D character is shown, and which way it faces. Turning is also a Shift-drag on the character; these
  // entries are the way to do it without dragging.
  if (clean.hasAvatar && clean.camera) {
    out.push({
      label: t('Camera'),
      submenu: [
        ...CAMERA_VIEWS.map(view => ({
          label: t(CAMERA_LABELS[view]), type: 'radio', checked: view === clean.view, click: () => ctx.pick('camera', view),
        })),
        ...(clean.turn ? [
          { type: 'separator' },
          { label: t('Turn left'), click: () => ctx.pick('turn', 'left') },
          { label: t('Turn right'), click: () => ctx.pick('turn', 'right') },
          { label: t('Face front'), click: () => ctx.pick('turn', 'front') },
        ] : []),
      ],
    })
  }
  if (clean.hasAvatar) {
    out.push({
      label: t('Opacity'),
      submenu: OPACITY_LEVELS.map(level => ({
        label: Math.round(level * 100) + '%', type: 'radio', checked: Math.abs(clean.opacity - level) < 0.01, click: () => ctx.pick('opacity', level),
      })),
    })
    out.push({
      label: t('Brightness'),
      submenu: BRIGHTNESS_LEVELS.map(({ value, label: name }) => ({
        label: t(name), type: 'radio', checked: Math.abs(clean.brightness - value) < 0.01, click: () => ctx.pick('brightness', value),
      })),
    })
  }
  if (clean.hasAvatar) {
    out.push({
      label: t('Look'),
      submenu: [
        ...LOOK_PRESETS.map(({ value, label: name }) => ({
          label: t(name), type: 'radio', checked: clean.look === value, click: () => ctx.pick('look', value),
        })),
        { type: 'separator' },
        { label: t('Fine-tune…'), click: () => ctx.pick('look', 'tune') },
      ],
    })
  }
  if (clean.hasAvatar) {
    out.push({
      label: t('Background'),
      submenu: BACKDROPS.map(({ value, label: name }) => ({
        label: t(name), type: 'radio', checked: clean.backdrop === value, click: () => ctx.pick('backdrop', value),
      })),
    })
  }
  // A model made of one piece has nothing to choose.
  if (clean.parts.length > 1) {
    out.push({
      label: t('Parts'),
      submenu: [
        ...clean.parts.map(item => ({ label: label(item.label), type: 'checkbox', checked: item.checked, enabled: !item.disabled, click: () => ctx.pick('part', item.value) })),
        { type: 'separator' },
        { label: t('Show all parts'), click: () => ctx.pick('part', null) },
        ...(clean.outfit ? [{ label: t('Original outfit'), click: () => ctx.pick('part', false) }] : []),
      ],
    })
  }
  if (clean.hasAvatar) out.push({ label: t('Ground shadow'), type: 'checkbox', checked: clean.shadow, click: () => ctx.pick('shadow', !clean.shadow) })
  if (clean.life) {
    out.push({ label: t('Blink and look around'), type: 'checkbox', checked: lifelike, click: () => ctx.setLifelike(!lifelike) })
  }
  if (clean.moves) {
    out.push({
      label: t('Random moves'),
      submenu: IDLE_MOVES.map(minutes => ({
        label: t(IDLE_MOVE_LABELS[minutes]), type: 'radio', checked: minutes === moves, click: () => ctx.setIdleMoves(minutes),
      })),
    })
    // Clips of the user's own can be sped up, played one after another and given music.
    out.push({ label: t('Dance'), submenu: danceMenu(ctx.dance, ctx.setDance) })
  }
  if (out.length) out.push({ type: 'separator' })
  out.push({
    label: t('Reminder sound'), type: 'checkbox', checked: normalizeReminderSound(ctx.reminderSound), click: () => ctx.setReminderSound(!normalizeReminderSound(ctx.reminderSound)),
  })
  out.push({ label: t('Work Mate'), submenu: workMateMenu(ctx.workMate, patch => ctx.setWorkMate(patch), ctx.openWorkPanel) })
  out.push({
    label: t('Hourly chime'), type: 'checkbox', checked: normalizeHourlyChime(ctx.hourlyChime), click: () => ctx.setHourlyChime(!normalizeHourlyChime(ctx.hourlyChime)),
  })
  out.push({
    label: t('Click area'),
    submenu: CLICK_AREAS.map(area => ({
      label: t(CLICK_AREA_LABELS[area]), type: 'radio', checked: area === current,
      enabled: clickAreaAvailable(area, ctx.canRecover), click: () => ctx.setClickArea(area),
    })),
  })
  out.push({
    label: t('Snap to screen edges'), type: 'checkbox', checked: normalizeEdgeSnap(ctx.edgeSnap), click: () => ctx.setEdgeSnap(!normalizeEdgeSnap(ctx.edgeSnap)),
  })
  out.push({ label: t('Hotkeys'), submenu: hotkeyMenu(ctx.hotkeys, ctx.setHotkey) })
  out.push({
    label: t('Quality'),
    submenu: QUALITY_ORDER.map(level => ({
      label: t(QUALITY_LABELS[level]), type: 'radio', checked: level === normalizeQuality(ctx.quality), click: () => ctx.setQuality(level),
    })),
  })
  out.push({
    label: t('Model detail'),
    submenu: DETAIL_ORDER.map(level => ({
      label: t(DETAIL_LABELS[level]), type: 'radio', checked: level === normalizeDetail(ctx.detail), click: () => ctx.setDetail(level),
    })),
  })
  out.push({ label: i18n.t('Language'), submenu: i18n.languageMenu(ctx.languageSetting ?? 'auto', value => ctx.setLanguageSetting?.(value)) })
  out.push({ type: 'separator' })
  out.push({ label: t('Add another character'), click: () => ctx.addCharacter() })
  out.push({ label: t('Show avatar gallery'), click: () => ctx.openGallery() })
  if (clean.hasAvatar) out.push({ label: t('Save screenshot'), click: () => ctx.screenshot() })
  // Only a VRM file carries an author and a license to show.
  if (clean.hasAvatar && ctx.canShowInfo) out.push({ label: t('About this model…'), click: () => ctx.showModelInfo() })
  out.push({ type: 'separator' })
  if (ctx.canRecover) out.push({ label: t('Hide this character'), click: () => ctx.hide() })
  out.push({ label: t('Close this character'), click: () => ctx.close() })
  return out
}

module.exports = { ACTIONS, SIZES, cleanModel, menuTemplate }
