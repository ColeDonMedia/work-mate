// Tests for scripts/fuses.cjs: reading and setting Electron fuses in an exe's bytes.
const test = require('node:test')
const assert = require('node:assert/strict')
const { readFuses, setFuses, SHIPPED } = require('../scripts/fuses.cjs')

const SENTINEL = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX'
const exe = (states = '10111101', extra = '') => Buffer.concat([Buffer.from('MZ-padding-'), Buffer.from(SENTINEL), Buffer.from([1, states.length]), Buffer.from(states, 'latin1'), Buffer.from('-tail' + extra)])

test('readFuses reads on, off and removed', () => {
  assert.deepEqual(readFuses(exe('10r1')), { runAsNode: true, cookieEncryption: false, nodeOptionsEnvironmentVariable: 'removed', nodeCliInspectArguments: true })
})

test('setFuses flips only the named fuses and leaves the rest of the file alone', () => {
  const bytes = exe('11111111')
  const before = Buffer.from(bytes)
  setFuses(bytes, { runAsNode: false, fileProtocolExtraPrivileges: false })
  const after = readFuses(bytes)
  assert.equal(after.runAsNode, false)
  assert.equal(after.fileProtocolExtraPrivileges, false)
  assert.equal(after.onlyLoadAppFromAsar, true)
  let changed = 0
  for (let i = 0; i < bytes.length; i++) if (bytes[i] !== before[i]) changed++
  assert.equal(changed, 2)
})

test('the shipped set turns the Node-abuse fuses off and keeps inspect on', () => {
  const bytes = setFuses(exe('11111111'), SHIPPED)
  const state = readFuses(bytes)
  assert.equal(state.runAsNode, false)
  assert.equal(state.nodeOptionsEnvironmentVariable, false)
  assert.equal(state.onlyLoadAppFromAsar, true)
  assert.equal(state.nodeCliInspectArguments, true)
})

test('a missing, doubled, removed or unknown fuse is an error', () => {
  assert.throws(() => readFuses(Buffer.from('no fuses here')), /no Electron fuse block/)
  assert.throws(() => readFuses(Buffer.concat([exe(), exe()])), /more than one/)
  assert.throws(() => setFuses(exe('r1111111'), { runAsNode: false }), /removed/)
  assert.throws(() => setFuses(exe('11'), { onlyLoadAppFromAsar: true }), /no fuse/)
  assert.throws(() => setFuses(exe(), { nonsense: true }), /Unknown fuse/)
})
