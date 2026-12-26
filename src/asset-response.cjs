// Answers the page's request for one of a character's files, read through Node rather than Electron's net.fetch.
// net.fetch left each file's bytes in the main process until some later cleanup that rarely came (about 76 MB for every
// five Live2D characters switched to). Node counts the memory of what it reads, so it is given back. It also opens paths
// of 260 characters or more, which net.fetch cannot on Windows.
const { open } = require('node:fs/promises')
const { extname } = require('node:path')
const { Readable } = require('node:stream')

const TYPES = { json: 'application/json', png: 'image/png', apng: 'image/apng', gif: 'image/gif', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', avif: 'image/avif', webm: 'video/webm', mp4: 'video/mp4' }

// Opening first means a missing or locked file fails here, not halfway through the answer.
async function assetResponse(file) {
  const handle = await open(file)
  const { size } = await handle.stat()
  // Without the length, the video player cannot play a video.
  const headers = { 'Content-Type': TYPES[extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream', 'Content-Length': String(size) }
  return new Response(Readable.toWeb(handle.createReadStream()), { headers })
}

module.exports = { assetResponse }
