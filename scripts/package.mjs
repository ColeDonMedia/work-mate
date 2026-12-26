// Builds a Work Mate release folder under release/.
//   node scripts/package.mjs [--platform win32|linux] [--with-motions] [--zip]
//
// The default is a build that is safe to share: the Shapeweld motion clips (motions/) are left out, because their terms
// have not been checked for sharing. --with-motions keeps them, for a personal copy that is never passed on.
// Every Electron language pack except en-US is dropped (the app's text is English only), which saves about 48 MB.
// The license texts (THIRD-PARTY-NOTICES.md, licenses/) are copied next to the exe so they can be opened without unpacking the asar.
import { packager } from '@electron/packager'
import { spawnSync } from 'node:child_process'
import { copyFile, cp, mkdir, readdir, rm, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
const { shipFuses } = createRequire(import.meta.url)('./fuses.cjs')
import { parseArgs } from 'node:util'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))

const { values } = parseArgs({
  options: { platform: { type: 'string', default: 'win32' }, 'with-motions': { type: 'boolean', default: false }, zip: { type: 'boolean', default: false } },
  strict: true,
})
if (!['win32', 'linux'].includes(values.platform)) throw new Error('--platform must be win32 or linux, not ' + values.platform)
const windows = values.platform === 'win32'
const keepLanguage = 'en-US.pak'

// The packager tests each path inside the app against this, so "test" also leaves out test-box.vrm. The license files are
// not packed into the asar: they go next to the exe instead.
const left = ['release', 'build[.]mjs', 'test', 'scripts', 'assets', 'package-lock[.]json', 'licenses', 'THIRD-PARTY-NOTICES[.]md', '[.]claude', 'CLAUDE[.]md', 'HANDOFF[.]md', 'PROJECT[.]md', 'DECISIONS[.]md', 'DESIGN[.]md', 'ROADMAP[.]md']
if (!values['with-motions']) left.push('motions')
const ignore = new RegExp('^/(' + left.join('|') + ')')

const countLanguages = async folder => (await readdir(join(folder, 'locales'))).filter(file => file.endsWith('.pak')).length

// Runs on the temporary copy of the Electron download, so node_modules/electron is never touched.
async function trimLanguages({ buildPath }) {
  const folder = join(buildPath, 'locales')
  const before = await countLanguages(buildPath)
  for (const file of await readdir(folder)) if (file.endsWith('.pak') && file !== keepLanguage) await rm(join(folder, file))
  const after = await countLanguages(buildPath)
  if (after !== 1 || !(await stat(join(folder, keepLanguage)).catch(() => null))) throw new Error('Language trim left ' + after + ' language packs and not just ' + keepLanguage)
  console.log('Language packs: ' + before + ' -> ' + after)
}

// Sets the exe's fuses (see fuses.cjs). Runs on the packed copy, so node_modules/electron is never touched.
async function lockDown({ buildPath }) {
  shipFuses(join(buildPath, windows ? 'WorkMate.exe' : 'WorkMate'))
  console.log('Fuses set: run-as-node off, NODE_OPTIONS off, asar only, file:// extra rights off')
}

async function addNotices({ buildPath }) {
  await copyFile('THIRD-PARTY-NOTICES.md', join(buildPath, 'THIRD-PARTY-NOTICES.md'))
  await copyFile('LICENSE', join(buildPath, 'LICENSE'))
  await mkdir(join(buildPath, 'licenses'), { recursive: true })
  await cp('licenses', join(buildPath, 'licenses'), { recursive: true })
  await cp(join('dist', 'licenses'), join(buildPath, 'licenses', 'npm'), { recursive: true })
}

const [folder] = await packager({
  dir: '.',
  name: 'WorkMate',
  platform: values.platform,
  arch: 'x64',
  out: 'release',
  overwrite: true,
  ...(windows ? { icon: 'assets/icon.ico' } : {}),
  ignore,
  afterExtract: [trimLanguages],
  afterComplete: [addNotices, lockDown],
})
console.log('Built ' + folder + (values['with-motions'] ? ' (keeps the Shapeweld clips: do not share it)' : ''))

if (values.zip) {
  const archive = folder + '.zip'
  await rm(archive, { force: true })
  // Windows 10 and later ship a tar.exe that writes zip files. It is called by its full path because Git for Windows puts a GNU tar
  // first on the PATH, and that one writes a plain tar file even when the name ends in .zip. Linux builds keep their permissions with the system zip.
  const made = windows
    ? spawnSync(join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'tar.exe'), ['-a', '-c', '-f', archive, '-C', 'release', basename(folder)], { stdio: 'inherit' })
    : spawnSync('zip', ['-r', '-q', archive, basename(folder)], { cwd: 'release', stdio: 'inherit' })
  if (made.status !== 0) throw new Error('Could not make ' + archive)
  console.log('Wrote ' + archive)
}
