// The launch.cmd inside the single exe (see make-single-exe.mjs). It unpacks this build into %LOCALAPPDATA%\WorkMate\app-<id>
// and starts it, unless a newer version is already there: an old download opened again after an update must not undo it.
//
// A folder's .build file means "this version has started properly". This script only leaves .try, and the app renames it to
// .build once its window is up (updater.cjs, markStarted). So a version that fails at start is never preferred, not even by the
// 0.3.1 launcher already on people's computers, which looks for .build. Older folders stay until the new one has proved itself.

// A version as one number batch can compare: 0.3.1 is 3001.
export const buildNumber = version => version.split('.').reduce((total, part) => total * 1000 + Number(part), 0)

// start is replaced in tests so that nothing is really launched. wait: how many seconds to give the app to prove itself.
export function launcherScript(id, build, { start = 'start ""', wait = 600 } = {}) {
  return [
    '@echo off',
    'setlocal',
    'set "ROOT=%LOCALAPPDATA%\\WorkMate"',
    `set "DEST=%ROOT%\\app-${id}"`,
    `set "NEWEST=${build}"`,
    'set "RUN="',
    'for /d %%D in ("%ROOT%\\app-*") do if exist "%%D\\.complete" if exist "%%D\\WorkMate.exe" if exist "%%D\\.build" for /f "usebackq" %%B in ("%%D\\.build") do call :consider "%%~fD" %%B',
    `if defined RUN ${start} "%RUN%\\WorkMate.exe"`,
    'if defined RUN exit /b 0',
    // Also when the exe has gone from a finished folder (antivirus, say): without this the copy stays broken for good.
    'set "UNPACK="',
    'if not exist "%DEST%\\.complete" set "UNPACK=1"',
    'if not exist "%DEST%\\WorkMate.exe" set "UNPACK=1"',
    'if defined UNPACK (',
    '  mkdir "%DEST%" 2>nul',
    '  "%SystemRoot%\\System32\\tar.exe" -xf "%~dp0WorkMate.zip" -C "%DEST%" --strip-components=1 || exit /b 1',
    // Electron refuses to start when the folder's inherited ACL names an app-container (packaged app) but not ALL APPLICATION
    // PACKAGES, which some PCs have under %LOCALAPPDATA%. Granting that read access (S-1-15-2-1) to the unpacked copy fixes it.
    '  "%SystemRoot%\\System32\\icacls.exe" "%DEST%" /grant "*S-1-15-2-1:(OI)(CI)RX" /T /Q >nul 2>&1',
    '  echo done> "%DEST%\\.complete"',
    ')',
    // The redirect comes first: "echo 3001> file" would read the last digit as a stream number.
    `if not exist "%DEST%\\.build" (> "%DEST%\\.try" echo ${build})`,
    `${start} "%DEST%\\WorkMate.exe"`,
    'set "TRIES=0"',
    ':wait',
    'if exist "%DEST%\\.build" goto :clean',
    `if %TRIES% GEQ ${wait} exit /b 0`,
    'set /a TRIES+=1',
    // ping as a one-second pause: timeout.exe fails when there is no console to read from.
    '"%SystemRoot%\\System32\\ping.exe" -n 2 127.0.0.1 >nul',
    'goto :wait',
    ':clean',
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
