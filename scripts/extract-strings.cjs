// Finds every translatable text in src/: t('...'), T('...'), tp(n, 'one', 'other') in code, and data-i18n elements and
// data-i18n-attrs attributes in the HTML pages. Used by test/i18n.test.cjs (every language must cover all of them) and
// by `node scripts/extract-strings.cjs` (prints the list as JSON, ready to hand to a translator).
const { readdirSync, readFileSync } = require('node:fs')
const { join } = require('node:path')

const SRC = join(__dirname, '..', 'src')
const LITERAL = String.raw`(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|\x60((?:[^\x60\\$]|\\.)*)\x60)`
const unescape = text => text.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_whole, code) => (code[0] === 'u' && code.length === 5 ? String.fromCharCode(parseInt(code.slice(1), 16)) : { n: '\n', t: '\t' }[code] ?? code))
const pick = match => unescape(match[1] ?? match[2] ?? match[3] ?? '')
const ENTITIES = { '&amp;': '&', '&middot;': '·', '&hellip;': '…', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': '\u00a0' }
const decode = text => text.replace(/&#?\w+;/g, entity => ENTITIES[entity] ?? entity)

// Returns { singles: Set of keys, plurals: Map of other-form key -> one-form text, where: Map of key -> first file }.
function extract() {
  const singles = new Set(), plurals = new Map(), where = new Map()
  const add = (key, file) => { if (key) { singles.add(key); if (!where.has(key)) where.set(key, file) } }
  for (const file of readdirSync(SRC).filter(name => /\.(js|cjs|mjs|html)$/.test(name))) {
    const text = readFileSync(join(SRC, file), 'utf8')
    if (/\.(js|cjs|mjs)$/.test(file) && file !== 'i18n.cjs') {
      for (const match of text.matchAll(new RegExp(String.raw`(?<![\w.$])[tT]\(\s*` + LITERAL, 'g'))) add(pick(match), file)
      for (const match of text.matchAll(new RegExp(String.raw`(?<![\w.$])tp\(\s*(?:[^,()]|\([^()]*\))+,\s*` + LITERAL + String.raw`\s*,\s*` + LITERAL, 'g'))) {
        const other = unescape(match[4] ?? match[5] ?? match[6] ?? '')
        plurals.set(other, unescape(match[1] ?? match[2] ?? match[3] ?? ''))
        if (!where.has(other)) where.set(other, file)
      }
    } else if (file.endsWith('.html')) {
      for (const match of text.matchAll(/<(\w+)\b([^>]*\bdata-i18n(?=[\s=>])[^>]*)>([^<]*)<\/\1>/g)) add(decode(match[3].trim()), file)
      for (const match of text.matchAll(/<\w+\b([^>]*\bdata-i18n-attrs="([^"]*)"[^>]*)>/g)) {
        for (const name of match[2].split(/\s+/).filter(Boolean)) {
          const value = new RegExp('\\s' + name + '="([^"]*)"').exec(match[1])
          if (value) add(decode(value[1]), file)
        }
      }
      const title = /<title>([^<]*)<\/title>/.exec(text)
      if (title) add(decode(title[1].trim()), file)
    }
  }
  return { singles, plurals, where }
}

// The {placeholders} in a text, sorted, for checking that a translation kept every one.
const placeholders = text => [...new Set([...String(text).matchAll(/\{(\w+)\}/g)].map(match => match[1]))].sort()

module.exports = { extract, placeholders }

if (require.main === module) {
  const { singles, plurals } = extract()
  const keys = [...singles, ...plurals.keys()].sort()
  console.log(JSON.stringify({ count: keys.length, plural: [...plurals.keys()], keys }, null, 2))
}
