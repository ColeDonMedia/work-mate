// The launcher exactly as released in 0.3.1. Those downloads cannot be changed, so tests run it against what newer builds leave.
// The launch.cmd inside the single exe (see make-single-exe.mjs). It unpacks this build into %LOCALAPPDATA%\WorkMate\app-<id>
// and starts it, unless a newer version is already there: an old download opened again after an update must not undo it.

// A version as one number batch can compare: 0.3.1 is 3001.
export const buildNumber = version => version.split('.').reduce((total, part) => total * 1000 + Number(part), 0)

// start is replaced in tests so that nothing is really launched.
export function launcherScript(id, build, { start = 'start ""' } = {}) {
  return [
    '@echo off',
    'setlocal',
    'set "ROOT=%LOCALAPPDATA%\\WorkMate"',
    `set "DEST=%ROOT%\\app-${id}"`,
    `set "NEWEST=${build}"`,
    'set "RUN="',
    'for /d %%D in ("%ROOT%\\app-*") do if exist "%%D\\.complete" if exist "%%D\\.build" for /f "usebackq" %%B in ("%%D\\.build") do call :consider "%%~fD" %%B',
    `if defined RUN ${start} "%RUN%\\WorkMate.exe"`,
    'if defined RUN exit /b 0',
    'if not exist "%DEST%\\.complete" (',
    '  mkdir "%DEST%" 2>nul',
    '  "%SystemRoot%\\System32\\tar.exe" -xf "%~dp0WorkMate.zip" -C "%DEST%" --strip-components=1 || exit /b 1',
    // Electron refuses to start when the folder's inherited ACL names an app-container (packaged app) but not ALL APPLICATION
    // PACKAGES, which some PCs have under %LOCALAPPDATA%. Granting that read access (S-1-15-2-1) to the unpacked copy fixes it.
    '  "%SystemRoot%\\System32\\icacls.exe" "%DEST%" /grant "*S-1-15-2-1:(OI)(CI)RX" /T /Q >nul 2>&1',
    '  echo done> "%DEST%\\.complete"',
    ')',
    // The redirect comes first: "echo 3001> file" would read the last digit as a stream number.
    `> "%DEST%\\.build" echo ${build}`,
    `${start} "%DEST%\\WorkMate.exe"`,
    // Older builds' folders: renaming a folder fails while any file in it is open, so a copy that is still running is skipped
    // and never half-deleted. Only app-* folders inside WorkMate's own folder are touched.
    `for /d %%D in ("%ROOT%\\app-*") do if /i not "%%~nxD"=="app-${id}" ren "%%D" "%%~nxD.del" 2>nul && rd /s /q "%%D.del" 2>nul`,
    'exit /b 0',
    ':consider',
    'if %2 GTR %NEWEST% set "RUN=%~1"',
    'if %2 GTR %NEWEST% set "NEWEST=%2"',
    'exit /b 0',
    '',
  ].join('\r\n')
}
