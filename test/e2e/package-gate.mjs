// What a packaged Windows build must hold before it is passed on (it launches nothing but the exe's own Node, no window).
// args: <build folder, e.g. release/WorkMate-win32-x64> <share|personal>
//
// Checks, against the files that were really packed:
//   - the app code, the window and tray icons, the unpack code and both archive readers (with unrar.wasm) are inside app.asar;
//   - a share build has no Shapeweld clips anywhere (not in the asar, and the packed module finds none); a personal one has all 12;
//   - nothing that is only for building or testing is packed (tests, scripts, assets, release, the license files, devDependencies, working notes);
//   - the notices, the license texts, Electron's own LICENSE files and exactly one language pack (en-US) sit next to the exe;
//   - every package that goes into the app has a license text listed in licenses/npm/INDEX.txt, and every listed file exists.
// Not covered: starting the app (see unpack.mjs and smoke-packaged.mjs for that), Linux builds.
import { listPackage } from '@electron/asar'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const [folderArg, mode] = process.argv.slice(2)
if (!folderArg || !['share', 'personal'].includes(mode)) {
  console.error('usage: node test/e2e/package-gate.mjs <build folder> <share|personal>')
  process.exit(2)
}
const folder = resolve(folderArg)
const root = fileURLToPath(new URL('../..', import.meta.url))
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  [' + detail + ']' : '')) }

const asarFile = join(folder, 'resources', 'app.asar')
const backslash = String.fromCharCode(92)
const entries = listPackage(asarFile, { isPack: false }).map(entry => entry.split(backslash).join('/'))
const has = entry => entries.includes(entry)
const under = prefix => entries.filter(entry => entry === prefix || entry.startsWith(prefix + '/'))

const needed = [
  '/src/main.cjs', '/src/asset-response.cjs', '/src/shapeweld-motions.cjs', '/src/vrm-meta.cjs', '/src/unpack-core.cjs', '/src/unpack-worker.cjs', '/src/icon.png', '/src/tray.png',
  '/dist/index.html', '/dist/viewer.js', '/dist/licenses/INDEX.txt',
  '/node_modules/fflate/package.json', '/node_modules/node-unrar-js/package.json', '/node_modules/node-unrar-js/dist/js/unrar.wasm',
]
const missing = needed.filter(entry => !has(entry))
check('app.asar holds the app, the unpack code and both archive readers', missing.length === 0, missing.join(', '))

const clips = entries.filter(entry => entry.startsWith('/motions/') && entry.endsWith('.vrma'))
if (mode === 'share') check('a share build has no Shapeweld clips and no motions folder in the asar', clips.length === 0 && under('/motions').length === 0, clips.length + ' clips')
else check('a personal build has all 12 Shapeweld clips in the asar', clips.length === 12, clips.length + ' clips')

// The packager leaves empty scope folders such as node_modules/@electron behind, so a package only counts if a file is inside it.
const buildOnly = ['/scripts', '/assets', '/release', '/build.mjs', '/package-lock.json', '/licenses', '/THIRD-PARTY-NOTICES.md']
const devPackages = ['/node_modules/electron', '/node_modules/three', '/node_modules/esbuild', '/node_modules/@electron', '/node_modules/@pixi', '/node_modules/@pixiv']
const notes = ['/.claude', '/CLAUDE.md', '/HANDOFF.md', '/PROJECT.md', '/DECISIONS.md', '/DESIGN.md', '/ROADMAP.md']
buildOnly.push(...notes)
const stray = [
  ...entries.filter(found => found.startsWith('/test') || buildOnly.some(entry => found === entry || found.startsWith(entry + '/'))),
  ...devPackages.filter(entry => entries.some(found => found.startsWith(entry + '/'))),
]
check('nothing that is only for building or testing is packed', stray.length === 0, stray.join(', '))

const beside = ['WorkMate.exe', 'THIRD-PARTY-NOTICES.md', 'LICENSE', 'LICENSES.chromium.html', 'licenses/Apache-2.0.txt', 'licenses/npm/INDEX.txt']
const absent = beside.filter(file => !existsSync(join(folder, file)))
check('the notices and license texts sit next to the exe', absent.length === 0, absent.join(', '))

const languages = readdirSync(join(folder, 'locales')).filter(file => file.endsWith('.pak'))
check('only the en-US language pack is kept', languages.length === 1 && languages[0] === 'en-US.pak', languages.length + ' packs')

const folderIndex = join(folder, 'licenses', 'npm', 'INDEX.txt')
if (!existsSync(folderIndex)) check('the license index lists the packages the app ships, and every file it names exists', false, 'licenses/npm/INDEX.txt is missing')
else {
  const lines = readFileSync(folderIndex, 'utf8').split('\n').filter(Boolean)
  const files = lines.map(line => line.split('  ').pop())
  const names = lines.map(line => line.split('  ')[0])
  const dependencies = Object.keys(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).dependencies ?? {})
  const unlisted = dependencies.filter(name => !names.some(entry => entry.startsWith(name + ' ')))
  const gone = files.filter(file => !existsSync(join(folder, 'licenses', 'npm', file)))
  const loose = readdirSync(join(folder, 'licenses', 'npm')).filter(file => file !== 'INDEX.txt' && !files.includes(file))
  check('the license index lists the packages the app ships, and every file it names exists', lines.length > 0 && unlisted.length === 0 && gone.length === 0 && loose.length === 0,
    lines.length + ' packages' + (unlisted.length ? '; unlisted ' + unlisted : '') + (gone.length ? '; missing ' + gone : '') + (loose.length ? '; not in the index ' + loose : ''))
}

// The exe's fuses were set, and it no longer runs as plain Node whatever the environment says.
const { readFuses } = createRequire(import.meta.url)('../../scripts/fuses.cjs')
const fuses = readFuses(readFileSync(join(folder, 'WorkMate.exe')))
check('the exe has run-as-node, NODE_OPTIONS and file:// extra rights off and loads only from the asar', fuses.runAsNode === false && fuses.nodeOptionsEnvironmentVariable === false && fuses.fileProtocolExtraPrivileges === false && fuses.onlyLoadAppFromAsar === true, JSON.stringify(fuses))
const asNode = spawnSync(join(folder, 'WorkMate.exe'), ['-e', 'console.log("RAN")'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', timeout: 15000 })
check('ELECTRON_RUN_AS_NODE no longer turns the exe into Node', !String(asNode.stdout).includes('RAN'), String(asNode.stdout).trim().slice(0, 60))

// The packed module, run by Electron's own Node, so this is what the app sees when it looks for clips.
const probe = "const p=require('node:path');const a=process.env.PACKED_ASAR;const {createShapeweldMotions:c}=require(p.join(a,'src','shapeweld-motions.cjs'));c(p.join(a,'motions','shapeweld'),'mate://app').getChoices().then(r=>console.log(r.length))"
const ran = spawnSync(join(root, 'node_modules', 'electron', 'dist', 'electron.exe'), ['-e', probe], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PACKED_ASAR: asarFile }, encoding: 'utf8', timeout: 30000 })
const found = Number(String(ran.stdout).trim())
check(mode === 'share' ? 'the packed app finds no Shapeweld clips, so the menu has no Shapeweld group' : 'the packed app finds all 12 Shapeweld clips',
  ran.status === 0 && found === (mode === 'share' ? 0 : 12), 'found ' + String(ran.stdout).trim() + (ran.stderr ? ' ' + ran.stderr.trim().slice(0, 120) : ''))

const failed = results.filter(result => !result.ok)
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' passed')
for (const failure of failed) console.log('FAILED: ' + failure.name + (failure.detail ? '  [' + failure.detail + ']' : ''))
process.exit(failed.length ? 1 : 0)
