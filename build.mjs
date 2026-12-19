import { build } from 'esbuild'
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'

await rm('dist', { recursive: true, force: true })
const { metafile } = await build({
  entryPoints: ['src/viewer.js', 'src/preview.js', 'src/shelf.js', 'src/ghost.js', 'src/panel.js'],
  bundle: true,
  splitting: true,
  format: 'esm',
  minify: true,
  outdir: 'dist',
  target: 'chrome130',
  legalComments: 'linked',
  metafile: true,
})
await Promise.all(['index.html', 'viewer.css', 'shelf.html', 'shelf.css', 'ghost.html', 'preview.html', 'work-mate.png', 'panel.html', 'panel.css'].map(file => cp('src/' + file, 'dist/' + file)))

const libs = 'node_modules/three/examples/jsm/libs'
const decoders = {
  draco: ['draco_wasm_wrapper.js', 'draco_decoder.wasm'],
  basis: ['basis_transcoder.js', 'basis_transcoder.wasm'],
}
await Promise.all(Object.entries(decoders).map(async ([name, files]) => {
  const destination = 'dist/decoders/' + name
  const source = name === 'draco' ? libs + '/draco/gltf' : libs + '/basis'
  await mkdir(destination, { recursive: true })
  await Promise.all(files.map(file => cp(source + '/' + file, destination + '/' + file)))
}))

// Every npm package that ended up in the bundle keeps its own license text next to the app, because MIT, ISC and
// BSD licenses require the notice to travel with the code. The list comes from the bundle itself, so a new package
// cannot slip in without one, and the build stops if a bundled package has no license file to copy.
await mkdir('dist/licenses', { recursive: true })
const marker = 'node_modules/'
const bundled = new Map()
for (const listed of Object.keys(metafile.inputs)) {
  const input = listed.replace(/^\(disabled\):/, '') // esbuild marks a module a package turns off for browsers this way
  const at = input.lastIndexOf(marker)
  if (at < 0) continue
  const parts = input.slice(at + marker.length).split('/')
  const name = parts.slice(0, parts[0].startsWith('@') ? 2 : 1).join('/')
  bundled.set(input.slice(0, at + marker.length) + name, name)
}
// The packages the main process loads straight from node_modules (the archive readers) are not in the bundle but ship too.
const { dependencies } = JSON.parse(await readFile('package.json', 'utf8'))
for (const name of Object.keys(dependencies ?? {})) bundled.set(marker + name, name)
const index = []
await Promise.all([...bundled].map(async ([directory, name]) => {
  const { version, license } = JSON.parse(await readFile(directory + '/package.json', 'utf8'))
  const file = (await readdir(directory)).find(entry => /^(licen[cs]e|copying)/i.test(entry))
  if (!file) throw new Error('No license file for bundled package ' + name + ' (' + directory + ')')
  const target = name.replace('/', '-') + '-' + version + '.txt'
  await writeFile('dist/licenses/' + target, name + ' ' + version + ' (' + license + ')\n\n' + (await readFile(directory + '/' + file, 'utf8')))
  index.push(name + ' ' + version + '  ' + license + '  ' + target)
}))
await writeFile('dist/licenses/INDEX.txt', index.sort().join('\n') + '\n')
