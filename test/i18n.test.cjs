// Tests for src/i18n.cjs (choosing a language, filling placeholders, plural forms) and for the language files:
// every language must hold a translation for every text in the app, with the same {placeholders} and the plural
// forms its language needs.
const test = require('node:test')
const assert = require('node:assert/strict')
const i18n = require('../src/i18n.cjs')
const { extract, placeholders } = require('../scripts/extract-strings.cjs')

test.afterEach(() => i18n.setLanguage('en'))

test('resolveLanguage: a saved choice wins, otherwise the system language is matched, otherwise English', () => {
  assert.equal(i18n.resolveLanguage('fr', 'ja'), 'fr')
  assert.equal(i18n.resolveLanguage('auto', 'de-AT'), 'de')
  assert.equal(i18n.resolveLanguage(undefined, 'es-MX'), 'es')
  assert.equal(i18n.resolveLanguage('auto', 'pt-PT'), 'pt-BR')
  assert.equal(i18n.resolveLanguage('auto', 'zh-Hant-TW'), 'zh-TW')
  assert.equal(i18n.resolveLanguage('auto', 'zh-HK'), 'zh-TW')
  assert.equal(i18n.resolveLanguage('auto', 'zh-CN'), 'zh-CN')
  assert.equal(i18n.resolveLanguage('auto', 'zh'), 'zh-CN')
  assert.equal(i18n.resolveLanguage('auto', 'nb-NO'), 'en')
  assert.equal(i18n.resolveLanguage('klingon', 'xx'), 'en')
  assert.equal(i18n.resolveLanguage('auto', 'en_GB'), 'en')
  assert.equal(i18n.resolveLanguage('qps', 'en'), 'qps')
})

test('normalizeLanguage keeps auto and known codes only', () => {
  assert.equal(i18n.normalizeLanguage('ja'), 'ja')
  assert.equal(i18n.normalizeLanguage('auto'), 'auto')
  assert.equal(i18n.normalizeLanguage('nope'), 'auto')
  assert.equal(i18n.normalizeLanguage(7), 'auto')
})

test('t returns the English text when a language has no entry, and fills placeholders', () => {
  assert.equal(i18n.t('Open avatar'), 'Open avatar')
  assert.equal(i18n.t('Loading {name}…', { name: 'Mia' }), 'Loading Mia…')
  assert.equal(i18n.t('Missing {x}', { y: 1 }), 'Missing {x}')
  i18n.CATALOGS.fr['__test hello {name}'] = 'Bonjour {name}'
  i18n.CATALOGS.fr['__test empty'] = ''
  i18n.setLanguage('fr')
  assert.equal(i18n.t('__test hello {name}', { name: 'Mia' }), 'Bonjour Mia')
  assert.equal(i18n.t('__test empty'), '__test empty', 'an empty translation falls back to English')
  delete i18n.CATALOGS.fr['__test hello {name}']
  delete i18n.CATALOGS.fr['__test empty']
})

test('numbers are formatted for the language', () => {
  assert.equal(i18n.t('{n} items', { n: 12345 }), '12,345 items')
  i18n.setLanguage('de')
  assert.equal(i18n.t('{n} items', { n: 12345 }), '12.345 items')
})

test('tp: English one/other, and the forms of languages with three or six', () => {
  assert.equal(i18n.tp(1, '{n} avatar', '{n} avatars'), '1 avatar')
  assert.equal(i18n.tp(0, '{n} avatar', '{n} avatars'), '0 avatars')
  assert.equal(i18n.tp(5, '{n} avatar', '{n} avatars'), '5 avatars')
  i18n.CATALOGS.ru['__test {n} cats'] = { one: '{n} кот', few: '{n} кота', many: '{n} котов', other: '{n} кота' }
  i18n.setLanguage('ru')
  const ru = n => i18n.tp(n, '__test {n} cat', '__test {n} cats')
  assert.deepEqual([1, 2, 5, 11, 21, 22, 25].map(ru), ['1 кот', '2 кота', '5 котов', '11 котов', '21 кот', '22 кота', '25 котов'])
  delete i18n.CATALOGS.ru['__test {n} cats']
  i18n.CATALOGS.ar['__test {n} cats'] = { zero: 'z{n}', one: 'o{n}', two: 't{n}', few: 'f{n}', many: 'm{n}', other: 'x{n}' }
  i18n.setLanguage('ar')
  const ar = n => i18n.tp(n, '__test {n} cat', '__test {n} cats')
  assert.deepEqual([0, 1, 2, 3, 11, 100].map(ar), ['z٠'.replace('٠', i18n.t('{n}', { n: 0 })), 'o' + i18n.t('{n}', { n: 1 }), 't' + i18n.t('{n}', { n: 2 }), 'f' + i18n.t('{n}', { n: 3 }), 'm' + i18n.t('{n}', { n: 11 }), 'x' + i18n.t('{n}', { n: 100 })])
  delete i18n.CATALOGS.ar['__test {n} cats']
})

test('T marks text and returns it unchanged', () => {
  assert.equal(i18n.T('Low (lightest)'), 'Low (lightest)')
})

test('the pseudo language wraps, accents and lengthens text but keeps placeholders', () => {
  i18n.setLanguage('qps')
  const out = i18n.t('Loading {name}…', { name: 'Mia' })
  assert.match(out, /^\[.*\]$/)
  assert.ok(out.includes('Mia'))
  assert.ok(out.length > 'Loading Mia…'.length * 1.3)
  assert.doesNotMatch(out, /Loading/)
})

test('the language menu lists Automatic first and every language by its own name, with the chosen one checked', () => {
  const picked = []
  const menu = i18n.languageMenu('ja', value => picked.push(value))
  assert.equal(menu[0].checked, false)
  assert.equal(menu[1].type, 'separator')
  const checked = menu.filter(item => item.checked)
  assert.deepEqual(checked.map(item => item.label), ['日本語'])
  menu[0].click(); menu.find(item => item.label === 'Español').click()
  assert.deepEqual(picked, ['auto', 'es'])
  assert.equal(menu.length, i18n.LANGUAGES.length + 2)
})

test('Arabic is right-to-left and the others are not', () => {
  i18n.setLanguage('ar'); assert.equal(i18n.isRtl(), true)
  i18n.setLanguage('ja'); assert.equal(i18n.isRtl(), false)
})

const { singles, plurals } = extract()
const keys = [...singles, ...plurals.keys()]

test('the finder sees the app texts', () => {
  assert.ok(keys.length > 150, 'found ' + keys.length)
  assert.ok(singles.has('Open avatar'))
})

for (const { code, name } of i18n.LANGUAGES.filter(language => language.code !== 'en')) {
  test(`language ${code} (${name}): every text is translated, placeholders and plural forms are right, nothing is left over`, () => {
    const catalog = i18n.CATALOGS[code]
    const categories = new Intl.PluralRules(code).resolvedOptions().pluralCategories
    const missing = [], broken = [], notPlural = []
    for (const key of keys) {
      const entry = catalog[key]
      if (plurals.has(key)) {
        if (!entry || typeof entry !== 'object') { missing.push(key); continue }
        for (const category of categories) if (typeof entry[category] !== 'string' || !entry[category]) notPlural.push(key + ' → ' + category)
        for (const form of Object.values(entry)) if (placeholders(form).join() !== placeholders(key).join()) broken.push(key)
      } else {
        if (typeof entry !== 'string' || !entry) { missing.push(key); continue }
        if (placeholders(entry).join() !== placeholders(key).join()) broken.push(key)
      }
    }
    const stale = Object.keys(catalog).filter(key => !singles.has(key) && !plurals.has(key))
    assert.deepEqual(missing.slice(0, 5), [], missing.length + ' texts have no translation')
    assert.deepEqual(broken.slice(0, 5), [], 'placeholders differ from the English')
    assert.deepEqual(notPlural.slice(0, 5), [], 'plural forms missing')
    assert.deepEqual(stale.slice(0, 5), [], stale.length + ' translations belong to no text in the app')
  })
}
