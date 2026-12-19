// Electron "fuses": switches baked into the exe that cannot be flipped once it ships. This file reads and sets them
// directly in the exe's bytes (the format is Electron's published one), so no extra package is needed.
// Layout in the binary: SENTINEL, one version byte, one length byte, then one byte per fuse: '1' on, '0' off, 'r' removed.
const { readFileSync, writeFileSync } = require('node:fs')

const SENTINEL = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX')
const FUSES = { runAsNode: 0, cookieEncryption: 1, nodeOptionsEnvironmentVariable: 2, nodeCliInspectArguments: 3, asarIntegrity: 4, onlyLoadAppFromAsar: 5, browserProcessSnapshot: 6, fileProtocolExtraPrivileges: 7 }

// What a shipped Work Mate sets. Everything not named is left as Electron built it.
//   runAsNode off:               ELECTRON_RUN_AS_NODE=1 could turn the exe into a plain Node that runs any script.
//   nodeOptionsEnvironmentVariable off: the NODE_OPTIONS variable could inject code into the app.
//   onlyLoadAppFromAsar on:      the app must come from app.asar, not from a loose folder placed beside it.
//   fileProtocolExtraPrivileges off: pages loaded from file:// get no extra rights (the app uses its own mate:// scheme).
// nodeCliInspectArguments stays on because the unpack probe attaches to the packaged exe with --inspect.
const SHIPPED = { runAsNode: false, nodeOptionsEnvironmentVariable: false, onlyLoadAppFromAsar: true, fileProtocolExtraPrivileges: false }

function locate(bytes) {
  const at = bytes.indexOf(SENTINEL)
  if (at < 0) throw new Error('This exe has no Electron fuse block.')
  if (bytes.indexOf(SENTINEL, at + 1) >= 0) throw new Error('This exe has more than one fuse block.')
  const length = bytes[at + SENTINEL.length + 1]
  return { first: at + SENTINEL.length + 2, length }
}

// The fuses as { name: true | false | 'removed' }.
function readFuses(bytes) {
  const { first, length } = locate(bytes)
  const state = {}
  for (const [name, index] of Object.entries(FUSES)) {
    if (index >= length) continue
    const byte = bytes[first + index]
    state[name] = byte === 0x31 ? true : byte === 0x30 ? false : 'removed'
  }
  return state
}

// Sets the named fuses in place. A fuse the build removed, or one this Electron does not have, is an error, not a skip.
function setFuses(bytes, wanted) {
  const { first, length } = locate(bytes)
  for (const [name, on] of Object.entries(wanted)) {
    const index = FUSES[name]
    if (index === undefined) throw new Error('Unknown fuse ' + name)
    if (index >= length) throw new Error('This Electron has no fuse ' + name)
    if (bytes[first + index] === 0x72) throw new Error('Fuse ' + name + ' was removed from this build')
    bytes[first + index] = on ? 0x31 : 0x30
  }
  return bytes
}

function shipFuses(exePath) {
  const bytes = readFileSync(exePath)
  setFuses(bytes, SHIPPED)
  writeFileSync(exePath, bytes)
}

module.exports = { FUSES, SHIPPED, readFuses, setFuses, shipFuses }
