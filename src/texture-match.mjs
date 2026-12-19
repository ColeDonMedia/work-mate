// Finds the picture an FBX means when its exact file name is not in the package. Unity links textures through its own material
// files, so an FBX can ask for "body.psd" while the package holds "UCSSU_Body_Base.psd". Pure function, easy to test.
// textures: { 'lower-case name.ext': 'path' } -> the matching key, or null.
const stemOf = name => name.replace(/\.[^.]+$/, '')

export function matchTexture(textures, requested) {
  const wanted = requested.toLowerCase()
  if (Object.hasOwn(textures, wanted)) return wanted
  const names = Object.keys(textures)
  // Try the full stem, then the stem without a trailing "_xx" tag ("hair_pk" -> "hair"), as whole words of the candidate's name.
  const stems = [stemOf(wanted)]
  const trimmed = stems[0].replace(/_[a-z]{1,3}$/, '')
  if (trimmed !== stems[0]) stems.push(trimmed)
  for (const stem of stems) {
    if (stem.length < 3) continue
    const words = candidate => stemOf(candidate).split(/[^a-z0-9]+/).filter(Boolean)
    const hits = names.filter(candidate => {
      const parts = words(candidate)
      return stem.includes('_') ? stemOf(candidate).includes(stem) : parts.includes(stem)
    })
    if (!hits.length) continue
    // A main picture ("base") beats helper maps (rim, normal, mask...); then the shorter name.
    const helper = /(rim|mask|nrm|normal|spec|sss|outline|coat|1st|2nd|hl|sgm|led|bk)/
    hits.sort((a, b) => (helper.test(stemOf(a)) - helper.test(stemOf(b))) || (/base/.test(b) - /base/.test(a)) || a.length - b.length)
    return hits[0]
  }
  return null
}
