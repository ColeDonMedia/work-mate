// The two global shortcuts: one turns click-through on and off, one hides and shows every character. A person picks each
// from a short list rather than typing a combination, so a settings file can never ask for a key that types text or
// that the system keeps for itself (Ctrl+C, Alt+Tab, Ctrl+Alt+F1 on Linux). They are registered with the system's
// shortcut list only; no key press is read from any other program.
const { t, T } = require('./i18n.cjs')
const HOTKEY_ACTIONS = ['clickThrough', 'hideAll']
const HOTKEY_ACTION_LABELS = { clickThrough: T('Click-through'), hideAll: T('Hide or show all') }
const HOTKEY_CHOICES = ['F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12'].map(key => 'CommandOrControl+Shift+' + key)
const DEFAULT_HOTKEYS = { clickThrough: 'CommandOrControl+Shift+F10', hideAll: 'CommandOrControl+Shift+F9' }
// Click-through must keep a shortcut: on Linux it is the only way back from a window that ignores the mouse.
const CAN_BE_OFF = { clickThrough: false, hideAll: true }

// What the person sees: "Ctrl+Shift+F10" (or "Cmd+Shift+F10" on a Mac), "Off" for none.
const hotkeyLabel = (accelerator, platform = process.platform) =>
  accelerator ? accelerator.replace('CommandOrControl', platform === 'darwin' ? 'Cmd' : 'Ctrl') : t('Off')

// Anything that is not one of the offered keys falls back to the default, and an explicit null is kept only where an
// action may be off. The two actions never share a key: if they do, click-through keeps it and hide goes back to its
// default (or off, when that is the same key).
function normalizeHotkeys(value) {
  const given = value && typeof value === 'object' ? value : {}
  const pick = action => {
    if (given[action] === null && CAN_BE_OFF[action]) return null
    return HOTKEY_CHOICES.includes(given[action]) ? given[action] : DEFAULT_HOTKEYS[action]
  }
  const out = { clickThrough: pick('clickThrough'), hideAll: pick('hideAll') }
  if (out.hideAll !== null && out.hideAll === out.clickThrough) {
    out.hideAll = DEFAULT_HOTKEYS.hideAll !== out.clickThrough ? DEFAULT_HOTKEYS.hideAll : null
  }
  return out
}

// Whether `value` may be given to `action` right now: an offered key, not the other action's, and null only where allowed.
function canChooseHotkey(hotkeys, action, value) {
  if (!HOTKEY_ACTIONS.includes(action)) return false
  const next = { ...normalizeHotkeys(hotkeys), [action]: value }
  const clean = normalizeHotkeys(next)
  return HOTKEY_ACTIONS.every(name => clean[name] === next[name])
}

// The "Hotkeys" submenu, the same in the right-click menu and the tray: one list of keys per action. A key the other
// action uses is shown but greyed out. `set(action, accelerator)` makes the change (null turns an action off).
function hotkeyMenu(value, set, platform = process.platform) {
  const hotkeys = normalizeHotkeys(value)
  return HOTKEY_ACTIONS.map(action => {
    const other = HOTKEY_ACTIONS.find(name => name !== action)
    const keys = HOTKEY_CHOICES.map(accelerator => ({
      label: hotkeyLabel(accelerator, platform), type: 'radio', checked: hotkeys[action] === accelerator,
      enabled: accelerator === hotkeys[action] || accelerator !== hotkeys[other], click: () => set(action, accelerator),
    }))
    if (CAN_BE_OFF[action]) keys.push({ label: t('Off'), type: 'radio', checked: hotkeys[action] === null, enabled: true, click: () => set(action, null) })
    return { label: t(HOTKEY_ACTION_LABELS[action]), submenu: keys }
  })
}

module.exports = {
  HOTKEY_ACTIONS, HOTKEY_ACTION_LABELS, HOTKEY_CHOICES, DEFAULT_HOTKEYS, hotkeyLabel, normalizeHotkeys, canChooseHotkey, hotkeyMenu,
}
