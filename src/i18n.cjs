// Translation for Work Mate, used by the main process, the character window and the gallery alike.
// The English text IS the key: t('Open avatar') returns the translation of "Open avatar", or the English itself when a
// language has none, so a missing translation can never show a blank or a raw key. Each language lives in
// locales/<code>.json as { "English text": "translation" }. Plural entries are { "one": ..., "few": ..., "other": ... }
// keyed by the English "other" form. T('...') marks text that is translated later (menu tables), and returns it unchanged.
const CATALOGS = {
  es: require('./locales/es.json'), fr: require('./locales/fr.json'), de: require('./locales/de.json'), 'pt-BR': require('./locales/pt-BR.json'),
  it: require('./locales/it.json'), nl: require('./locales/nl.json'), pl: require('./locales/pl.json'), ru: require('./locales/ru.json'),
  uk: require('./locales/uk.json'), tr: require('./locales/tr.json'), ja: require('./locales/ja.json'), ko: require('./locales/ko.json'),
  'zh-CN': require('./locales/zh-CN.json'), 'zh-TW': require('./locales/zh-TW.json'), ar: require('./locales/ar.json'), hi: require('./locales/hi.json'),
  id: require('./locales/id.json'), vi: require('./locales/vi.json'), th: require('./locales/th.json'), sv: require('./locales/sv.json'),
}

// Each language is named in itself, so someone who cannot read the current one can still find theirs.
const LANGUAGES = [
  { code: 'en', name: 'English' }, { code: 'es', name: 'Español' }, { code: 'fr', name: 'Français' }, { code: 'de', name: 'Deutsch' },
  { code: 'pt-BR', name: 'Português (Brasil)' }, { code: 'it', name: 'Italiano' }, { code: 'nl', name: 'Nederlands' }, { code: 'pl', name: 'Polski' },
  { code: 'sv', name: 'Svenska' }, { code: 'ru', name: 'Русский' }, { code: 'uk', name: 'Українська' }, { code: 'tr', name: 'Türkçe' },
  { code: 'ar', name: 'العربية', rtl: true }, { code: 'hi', name: 'हिन्दी' }, { code: 'id', name: 'Bahasa Indonesia' }, { code: 'vi', name: 'Tiếng Việt' },
  { code: 'th', name: 'ไทย' }, { code: 'ja', name: '日本語' }, { code: 'ko', name: '한국어' }, { code: 'zh-CN', name: '简体中文' }, { code: 'zh-TW', name: '繁體中文' },
]
const CODES = LANGUAGES.map(language => language.code)
const PSEUDO = 'qps' // a test language: every text wrapped and padded, so untranslated or clipped text shows

// 'auto' (or nothing) follows the system language; a code from LANGUAGES picks it; anything else falls back to English.
function resolveLanguage(setting, system = 'en') {
  if (setting === PSEUDO) return PSEUDO
  if (CODES.includes(setting)) return setting
  const wanted = String(system || 'en').replace('_', '-')
  const [base] = wanted.split('-')
  const lower = wanted.toLowerCase()
  if (base.toLowerCase() === 'zh') return /hant|tw|hk|mo/.test(lower) ? 'zh-TW' : 'zh-CN'
  if (base.toLowerCase() === 'pt') return 'pt-BR'
  const exact = CODES.find(code => code.toLowerCase() === lower)
  return exact ?? CODES.find(code => code === base.toLowerCase()) ?? 'en'
}
const normalizeLanguage = value => (value === 'auto' || CODES.includes(value) ? value : 'auto')

let current = 'en'
let catalog = {}
let rules = null
let numbers = null

function setLanguage(code) {
  current = code === PSEUDO || CODES.includes(code) ? code : 'en'
  catalog = CATALOGS[current] ?? {}
  rules = new Intl.PluralRules(current === PSEUDO ? 'en' : current)
  numbers = new Intl.NumberFormat(current === PSEUDO ? 'en' : current)
  return current
}
setLanguage('en')

const language = () => current
const isRtl = () => LANGUAGES.find(entry => entry.code === current)?.rtl === true

const MARK = { a: 'á', e: 'é', i: 'í', o: 'ö', u: 'ü', c: 'ç', n: 'ñ', y: 'ý', A: 'Å', E: 'È', I: 'Ï', O: 'Ô', U: 'Û' }
// Keeps {placeholders} intact, swaps vowels for accented ones, adds about 40% more length and brackets the whole text.
function pseudo(text) {
  const body = text.replace(/\{\w+\}|[A-Za-z]/g, part => (part.startsWith('{') ? part : MARK[part] ?? part))
  const pad = '·'.repeat(Math.ceil(text.length * 0.4))
  return '[' + body + pad + ']'
}

const fill = (text, vars) => (vars ? text.replace(/\{(\w+)\}/g, (whole, name) => (name in vars ? (typeof vars[name] === 'number' ? numbers.format(vars[name]) : String(vars[name])) : whole)) : text)

// t('Loading {name}…', { name }) — the text may hold {placeholders}; a name not in vars is left as written.
function t(key, vars) {
  if (current === PSEUDO) return fill(pseudo(key), vars)
  const found = catalog[key]
  return fill(typeof found === 'string' && found ? found : key, vars)
}

// tp(n, 'Removed {n} avatar.', 'Removed {n} avatars.') — the right form for n in the current language (Russian and Polish
// have three, Arabic six). {n} is filled in. A language's entry sits under the English "other" text.
function tp(n, one, other, vars) {
  const all = { ...vars, n }
  if (current === PSEUDO) return fill(pseudo(n === 1 ? one : other), all)
  const found = catalog[other]
  if (found && typeof found === 'object') {
    const form = found[rules.select(n)] ?? found.other
    if (typeof form === 'string' && form) return fill(form, all)
  }
  return fill(n === 1 ? one : other, all)
}

const T = text => text

// A native menu's Language entries: Automatic first, then every language by its own name.
function languageMenu(chosen, choose) {
  return [
    { label: t('Automatic (system language)'), type: 'radio', checked: chosen === 'auto', click: () => choose('auto') },
    { type: 'separator' },
    ...LANGUAGES.map(entry => ({ label: entry.name, type: 'radio', checked: chosen === entry.code, click: () => choose(entry.code) })),
  ]
}

// Applies the language to a page: lang and dir on <html>, and every element marked for translation.
//   data-i18n               the element's text is the key (a leaf element, no child tags)
//   data-i18n-attrs="a b"   those attributes (title, aria-label, placeholder) hold keys
function applyDocument(doc) {
  const root = doc.documentElement
  root.lang = current === PSEUDO ? 'en' : current
  root.dir = isRtl() ? 'rtl' : 'ltr'
  for (const element of doc.querySelectorAll('[data-i18n]')) {
    element.dataset.i18nKey ??= element.textContent.trim()
    element.textContent = t(element.dataset.i18nKey)
  }
  for (const element of doc.querySelectorAll('[data-i18n-attrs]')) {
    for (const name of element.dataset.i18nAttrs.split(/\s+/).filter(Boolean)) {
      const store = 'i18nSrc' + name.replace(/(^|-)(\w)/g, (_whole, _dash, letter) => letter.toUpperCase())
      element.dataset[store] ??= element.getAttribute(name) ?? ''
      element.setAttribute(name, t(element.dataset[store]))
    }
  }
  if (doc.title) {
    root.dataset.i18nTitle ??= doc.title
    doc.title = t(root.dataset.i18nTitle)
  }
}

module.exports = { LANGUAGES, CODES, PSEUDO, CATALOGS, resolveLanguage, normalizeLanguage, setLanguage, language, isRtl, t, tp, T, applyDocument, pseudo, languageMenu }
