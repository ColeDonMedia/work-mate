const test = require('node:test')
const assert = require('node:assert/strict')
const { mkdtempSync, readFileSync, readdirSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

// save-file.cjs takes `rename` from node:fs/promises when it loads, so the stand-in goes in first.
const fsp = require('node:fs/promises')
const realRename = fsp.rename
let calls = 0, failures = []
fsp.rename = async (...args) => {
  calls++
  const failure = failures.shift()
  if (failure) throw Object.assign(new Error(failure + ': the file is in use'), { code: failure })
  return realRename(...args)
}
const { saveFile } = require('../src/save-file.cjs')

const folder = mkdtempSync(join(tmpdir(), 'mate-save-file-'))
test.after(() => { fsp.rename = realRename; rmSync(folder, { recursive: true, force: true }) })
const reset = (...codes) => { calls = 0; failures = [...codes] }
const leftovers = () => readdirSync(folder).filter(name => name !== 'a.json')

test('a save goes through at once when nothing has the file open', async () => {
  reset()
  await saveFile(join(folder, 'a.json'), '{"n":1}')
  assert.equal(readFileSync(join(folder, 'a.json'), 'utf8'), '{"n":1}')
  assert.equal(calls, 1)
})

test('a save that finds the file busy for a moment tries again and lands, whatever the error code says', async () => {
  for (const code of ['EPERM', 'EBUSY', 'EACCES']) {
    reset(code, code)
    await saveFile(join(folder, 'a.json'), JSON.stringify({ after: code }))
    assert.equal(readFileSync(join(folder, 'a.json'), 'utf8'), JSON.stringify({ after: code }))
    assert.equal(calls, 3, code + ': two refusals and then the save')
    assert.deepEqual(leftovers(), [], 'no temporary file is left behind')
  }
})

test('a file that stays busy is reported after a handful of tries, and the temporary file is removed', async () => {
  reset(...Array(20).fill('EPERM'))
  await assert.rejects(saveFile(join(folder, 'a.json'), '{"n":2}'), { code: 'EPERM' })
  assert.equal(calls, 6)
  assert.equal(readFileSync(join(folder, 'a.json'), 'utf8'), JSON.stringify({ after: 'EACCES' }), 'the old file is untouched')
  assert.deepEqual(leftovers(), [])
})

test('an error that waiting cannot fix is not retried', async () => {
  reset('ENOSPC')
  await assert.rejects(saveFile(join(folder, 'a.json'), '{"n":3}'), { code: 'ENOSPC' })
  assert.equal(calls, 1)
  assert.deepEqual(leftovers(), [])
})
