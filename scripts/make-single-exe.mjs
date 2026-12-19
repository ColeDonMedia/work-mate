// Wraps the packaged Windows folder (release/WorkMate-win32-x64) into ONE self-extracting exe, release/WorkMate-single.exe,
// using IExpress, which ships with Windows. Nothing is downloaded.
//   node scripts/make-single-exe.mjs        (run `npm run package:win` first)
//
// IExpress cannot keep folders, so the payload is WorkMate.zip plus a small launcher script. On the first run the launcher
// unpacks the zip into %LOCALAPPDATA%\WorkMate\app-<id> with Windows' own tar.exe, then starts WorkMate.exe from there. Later runs
// find the folder and start at once. Work Mate never deletes that folder (like the unpacked-archives folder); remove it yourself
// to get the space back. The exe is unsigned, so Windows SmartScreen may warn the first time it is opened.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
if (process.platform !== 'win32') throw new Error('IExpress exists only on Windows.')
const system = join(process.env.SystemRoot ?? 'C:/Windows', 'System32')
const iexpress = join(system, 'iexpress.exe')
const tar = join(system, 'tar.exe')
const folder = 'release/WorkMate-win32-x64'
if (!existsSync(join(folder, 'WorkMate.exe'))) throw new Error('Run `npm run package:win` first: ' + folder + ' is missing.')

const work = mkdtempSync(join(tmpdir(), 'single-exe-'))
const zip = join(work, 'WorkMate.zip')
// Called by full path because Git for Windows puts a GNU tar first on the PATH, and that one does not write zip files.
const made = spawnSync(tar, ['-a', '-c', '-f', zip, '-C', 'release', 'WorkMate-win32-x64'], { stdio: 'inherit' })
if (made.status !== 0) throw new Error('Could not make the zip')

// The folder name carries the zip's hash, so a new build never reuses an older unpacked copy.
const id = createHash('sha256').update(readFileSync(zip)).digest('hex').slice(0, 12)
const launcher = [
  '@echo off',
  'setlocal',
  `set "DEST=%LOCALAPPDATA%\\WorkMate\\app-${id}"`,
  'if not exist "%DEST%\\.complete" (',
  '  mkdir "%DEST%" 2>nul',
  `  "%SystemRoot%\\System32\\tar.exe" -xf "%~dp0WorkMate.zip" -C "%DEST%" --strip-components=1 || exit /b 1`,
  // Electron refuses to start when the folder's inherited ACL names an app-container (packaged app) but not ALL APPLICATION
  // PACKAGES, which some PCs have under %LOCALAPPDATA%. Granting that read access (S-1-15-2-1) to the unpacked copy fixes it.
  '  "%SystemRoot%\\System32\\icacls.exe" "%DEST%" /grant "*S-1-15-2-1:(OI)(CI)RX" /T /Q >nul 2>&1',
  '  echo done> "%DEST%\\.complete"',
  ')',
  'start "" "%DEST%\\WorkMate.exe"',
  // Older builds' folders: renaming a folder fails while any file in it is open, so a copy that is still running is skipped
  // and never half-deleted. Only app-* folders inside WorkMate's own folder are touched.
  `for /d %%D in ("%LOCALAPPDATA%\\WorkMate\\app-*") do if /i not "%%~nxD"=="app-${id}" ren "%%D" "%%~nxD.del" 2>nul && rd /s /q "%%D.del" 2>nul`,
  '',
].join('\r\n')
writeFileSync(join(work, 'launch.cmd'), launcher)

const target = join(process.cwd(), 'release', 'WorkMate-single.exe')
rmSync(target, { force: true })
const sed = [
  '[Version]', 'Class=IEXPRESS', 'SEDVersion=3',
  '[Options]', 'PackagePurpose=InstallApp', 'ShowInstallProgramWindow=1', 'HideExtractAnimation=1', 'UseLongFileName=1', 'InsideCompressed=0',
  'CAB_FixedSize=0', 'CAB_ResvCodeSigning=0', 'RebootMode=N', 'InstallPrompt=', 'DisplayLicense=', 'FinishMessage=',
  `TargetName=${target}`, 'FriendlyName=Work Mate', 'AppLaunched=launch.cmd', 'PostInstallCmd=<None>', 'AdminQuietInstCmd=', 'UserQuietInstCmd=',
  'SourceFiles=SourceFiles',
  '[SourceFiles]', `SourceFiles0=${work}`,
  '[SourceFiles0]', '%FILE0%=', '%FILE1%=',
  '[Strings]', 'FILE0="launch.cmd"', 'FILE1="WorkMate.zip"',
  '',
].join('\r\n')
const sedPath = join(work, 'WorkMate.sed')
writeFileSync(sedPath, sed)

const built = spawnSync(iexpress, ['/N', '/Q', sedPath], { stdio: 'inherit' })
if (built.status !== 0 || !existsSync(target)) throw new Error('IExpress did not make the exe (exit ' + built.status + ')')
console.log('Wrote ' + target + ' (' + Math.round(statSync(target).size / 1048576) + ' MB), unpacks to %LOCALAPPDATA%\\WorkMate\\app-' + id)
rmSync(work, { recursive: true, force: true })
