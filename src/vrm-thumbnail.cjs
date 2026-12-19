// Reads the picture a VRM file carries for itself (VRoid Studio and most VRM tools embed one), so the gallery can show
// a portrait without opening the model. Only the part of the file that holds the picture is read, never the whole model.
// Nothing here runs the file's content: it is parsed as a binary container and the bytes are checked before use.
const { open, stat } = require('node:fs/promises')

const GLB_MAGIC = 0x46546c67 // "glTF"
const CHUNK_JSON = 0x4e4f534a // "JSON"
const CHUNK_BIN = 0x004e4942 // "BIN\0"
const MAX_JSON_BYTES = 16 * 1024 * 1024
const MAX_IMAGE_BYTES = 4 * 1024 * 1024
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47])
const JPEG = Buffer.from([0xff, 0xd8, 0xff])

const whole = value => Number.isInteger(value) && value >= 0

// The index of the embedded picture in `json.images`, or -1. VRM 0.x names a texture, VRM 1.0 names the image.
function thumbnailImage(json) {
  const images = Array.isArray(json?.images) ? json.images : []
  const v1 = json?.extensions?.VRMC_vrm?.meta?.thumbnailImage
  if (whole(v1)) return v1 < images.length ? v1 : -1
  const v0 = json?.extensions?.VRM?.meta?.texture
  const textures = Array.isArray(json?.textures) ? json.textures : []
  if (whole(v0) && v0 < textures.length && whole(textures[v0]?.source) && textures[v0].source < images.length) return textures[v0].source
  return -1
}

// The square to cut from a picture of this size: the whole picture if it is square, else the largest centred square,
// taken from the top of a tall picture so a head is not lost.
function squareOf(width, height) {
  const size = Math.max(1, Math.min(width, height))
  return { x: Math.floor((width - size) / 2), y: 0, size }
}

const read = async (handle, length, position) => {
  const { bytesRead, buffer } = await handle.read(Buffer.alloc(length), 0, length, position)
  return bytesRead === length ? buffer : null
}

// The bytes of the embedded picture (PNG or JPEG), or null when the file has none or is not a usable GLB.
async function readVrmThumbnail(file) {
  let handle
  try {
    const size = (await stat(file)).size
    handle = await open(file, 'r')
    const head = await read(handle, 20, 0)
    if (!head || head.readUInt32LE(0) !== GLB_MAGIC || head.readUInt32LE(4) !== 2) return null
    const jsonLength = head.readUInt32LE(12)
    if (head.readUInt32LE(16) !== CHUNK_JSON || jsonLength > MAX_JSON_BYTES || 20 + jsonLength > size) return null
    const json = JSON.parse((await read(handle, jsonLength, 20)).toString('utf8'))
    const index = thumbnailImage(json)
    if (index < 0) return null
    const view = json.bufferViews?.[json.images[index]?.bufferView]
    if (!view || (view.buffer ?? 0) !== 0 || !whole(view.byteLength) || view.byteLength < 8 || view.byteLength > MAX_IMAGE_BYTES) return null
    const offset = view.byteOffset ?? 0
    if (!whole(offset)) return null
    // The binary chunk follows the JSON chunk (which is padded to four bytes).
    const binHead = await read(handle, 8, 20 + jsonLength)
    if (!binHead || binHead.readUInt32LE(4) !== CHUNK_BIN) return null
    const start = 20 + jsonLength + 8 + offset
    if (offset + view.byteLength > binHead.readUInt32LE(0) || start + view.byteLength > size) return null
    const bytes = await read(handle, view.byteLength, start)
    if (!bytes || !(bytes.subarray(0, 4).equals(PNG) || bytes.subarray(0, 3).equals(JPEG))) return null
    return bytes
  } catch {
    return null
  } finally {
    await handle?.close().catch(() => {})
  }
}

module.exports = { readVrmThumbnail, thumbnailImage, squareOf, MAX_IMAGE_BYTES }
