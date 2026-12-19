// Pages whose CSP says style-src 'self' must not carry inline style attributes: the browser blocks them and logs an error.
const test = require('node:test')
const assert = require('node:assert/strict')
const { readdirSync, readFileSync } = require('node:fs')
const { join } = require('node:path')

test('no page in src/ uses an inline style attribute', () => {
  const dir = join(__dirname, '..', 'src')
  for (const name of readdirSync(dir).filter(file => file.endsWith('.html'))) {
    assert.doesNotMatch(readFileSync(join(dir, name), 'utf8'), /\sstyle\s*=/i, name)
  }
})
