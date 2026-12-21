# Work Mate — master document
## What it is
A small Windows desktop app that puts a character (VRM/GLB 3D, Live2D or a picture) in a transparent window on the desktop. It has a gallery for managing many characters, right-click menus, dances, reminders and screenshots.

## Stack and why
- Electron 45: transparent windows and a tray on the desktop.
- three.js + three-vrm: 3D avatars. pixi-live2d-display (Cubism 4): Live2D. The Cubism Core is not bundled; the user supplies it.
- esbuild (`build.mjs`): bundles the page code into `dist/`.
- fflate and node-unrar-js: unpack zip and rar files that hold models. `.unitypackage` (gzip tar) is read by our own `src/unitypackage.cjs`.
- VRM converter core (`src/humanoid-map.mjs`, `vrm-expressions.mjs`, `vrm-export.mjs`): name-based bone matching, expression mapping, GLTFExporter plus a hand-written VRMC_vrm block. Wired in: gallery "Make ready to use" (`shelf.js` > `shelf-convert` > `previewer.convert` > hidden window `preview.js` `convertFor`), bone-picker dialog, texture lookup in `convert-model.cjs`. Output goes to `userData/converted`.
- Model detail (`src/detail.cjs`, `src/mesh-detail.mjs`): meshoptimizer simplifier from three.js lowers triangles; FBX/OBJ/DAE load through three's loaders as "basic" models.
- Node's test runner: unit tests; Electron probes drive the real app.

## How to run it
- Install: `npm ci`. Run: `npm start`. Tests: `npm test`. Build: `npm run build`.
- Package (Windows): `npm run package:win` (share build) or `package:win:personal`. `npm run package:win:single` wraps the share build into `release/WorkMate-single.exe` (IExpress, `scripts/make-single-exe.mjs`; needs `AppLaunched=launch.cmd`, not `cmd /c ...`). No installer.
- Probes: see `test/e2e/README.md`.

## Architecture map
- `src/main.cjs`: main process, windows, tray, IPC.
- `src/index.html`, `src/viewer.js`: the character window. `src/models.js` (3D), `src/live2d.js` (Live2D), `src/framing.mjs` (camera maths).
- `src/shelf.*`, `src/gallery.cjs`, `src/model-scan.cjs`, `src/unpack*.cjs`: the avatar gallery and archive unpacking.
- `src/i18n.cjs`, `src/locales/*.json`, `scripts/extract-strings.cjs`: translations. English text is the key; `t()`, `tp()` (Intl plurals), `data-i18n` in the HTML. `MATE_LANG=qps` gives a pseudo-language for probes.
- `src/context-menu.cjs`, `src/view-settings.cjs`, `src/settings.cjs`: menus and saved settings.
- `src/mcp-client.cjs`: tiny stdio MCP caller used to run Tempo (`Tempo.exe --mcp`, tools list_projects/start_timer/stop_timer).
- `src/agent.cjs`: the AI helper loop (ask AI, run read-only app tools, pause for Approve before anything that changes state; step, call and daily caps). Tool calling per AI family lives in `connectors.cjs` (`agentRequest`/`agentTurn`) and `connect.cjs` (`turn`); `mcp-client.cjs` `openSession` keeps an app's MCP program open for a run.
- `src/apps.cjs`: Frostcap/Tempo connectors (status file, Tempo minutes, Frostcap folder) and the checksum-verified installer download from their GitHub releases (saved to Downloads, never run). Tests: `test/apps.test.cjs`.
- `scripts/package.mjs`: packaging. `licenses/`, `THIRD-PARTY-NOTICES.md`: third-party notices.

## Boundaries
TODO

## Decisions
- 2026-12-20 — Ask-box chat memory lives only in the main process (12 messages, never written to disk); only plain questions continue a chat, summaries and drafts stand alone. The AI is asked to start replies with a [mood] tag (src/mood.cjs); a word-based guess covers models that forget. Dropped files are read in the panel, text-like only, capped at 12,000 characters.
- 2026-12-20 security review (Opus) of v0.2.5..HEAD: fixed Downloads-exe start, approval-card truncation, imported-base key redirect, asset-name hardening. Left for later (low): one global pending slot needs a run token; close the apps when an unanswered card expires; daily limit on plain Ask modes; Connect-tab privacy note should also mention chat history, dropped files and app results; check what Frostcap list_sources returns with window titles off.
- 2026-12-20 competitor pass (MateEngine, Desktop Mate, AIRI, Open-LLM-VTuber, Bongo Cat, focus-pet niche): most suggested gaps already existed (petting hearts, focus timer, bubbles, autostart, tray, speech, tasks). Built only the AI personality line. Later: chat memory, expression switching from AI replies, file drop to Ask. Left out: window perching, calendar OAuth, system-audio dance, DLC/Workshop.
- Frostcap's connector: use `Frostcap.exe --mcp` (built in since 0.3.2); prefer a separate frostcap-mcp.exe when one exists so 0.3.1 still works.
- 2026-12-19 — AI helper: reads run freely, anything that changes state asks first (Approve/Cancel); Frostcap audio and window titles stay off for it — the owner chose option B.
- 2026-12-07 — Work Mate's own code is MIT-licensed — the owner deferred the choice and asked for MIT.
- 2026-12-07 — Dance music does not resume after a restart — README promises music never starts on start-up.
- 2026-12-07 — Nothing in the app deletes unpacked files — no deletion without the owner's instruction.
- 2026-12-16 — Languages: English text is the translation key, one Intl-based layer, 20 machine translations — the fastest route to the major languages; native review still owed.
- 2026-12-16 — Work Mate: off by default; detects "away" only through `powerMonitor.getSystemIdleTime()` (no input hooks, anti-cheat-safe); one speaking window; not part of Reset settings; cheers come from "busy streaks" in the idle time, never from counting clicks or keys (that needs an input hook, which could trip anti-cheat); camera zoom is three presets plus Shift+wheel stepping, not continuous.

## Current state
Camera has three views (Full body, Waist up, Head and shoulders: `src/framing.mjs`, `stepFraming`) and Work Mate (`src/work-mate.cjs`, ticked every 5 s from `main.cjs`, sent to the viewer on the `work-mate` channel). 520 unit tests pass; the Work Mate panel (`work-hub.cjs`, `panel.cjs`) holds timer, to-do, stats and AI connectors (`connectors.cjs`, keys in `key-store.cjs`, all HTTP in the main process); Work Mate has a logo in its bubbles, Speak aloud and a 25 min break choice; close views keep `room` for waving arms; probe `test/e2e/work-mate.mjs` passes on the box model.
Localization is built: 21 languages, picker in the tray and right-click menu, 20 machine translations not reviewed by natives. Also since 58576d0: favourites and sort, Background, Ground shadow, missed-alarm note, permission checks, tile name on focus, Sort focus ring, animated images, Undo remove, Electron fuses on the packaged exe (the single-file exe has not been rebuilt with them).
Hit areas, multi-pick, cancel unpacking, screenshot opacity/brightness and a Live2D Camera menu are built and committed locally. Since then: keyboard move and headpat, high-contrast styles, one-time alarms, hourly chime, model-named window titles, tray Reset settings, drawing paused while the screen is locked or the computer sleeps (main.cjs powerMonitor sends system-paused; viewer.js asleep()). 431 unit tests pass.

## Known problems
- Missing or moved model files: `src/relocate.cjs` (pure helpers), `locateModel` / `applyRelocation` in `src/main.cjs`, a row in the gallery and a card in the character window. Probe: `test/e2e/missing-model.mjs` (ports 9361/9362).
- `test/e2e/window-tuning.mjs` fails its Camera quarter-turn and restart checks (also at older commits); cause not established.
- Live2D is thinly tested (one model); the Live2D bust view was never run on a real model.
- No real mouse/keyboard, high-DPI, Linux or macOS testing. No UI to free `userData/unpacked`.
- The 20 translations are machine-made, unreviewed by native speakers; translated text was rendered only in English, a pseudo-language, German and Arabic.
- Both exes were rebuilt at ba22d0d; the folder exe passed the packaged smoke test, the single exe was not launched.
- Not verified: 200% zoom of the panel (320 px reflow passes); the better-interface skill on the meeting toggle and "Add a task…"; real calendar feed; the idle-life probe fails on a CSP inline-style error not yet investigated.
- Added since 53af4e6: meeting mode (calendar end times), tray "Add a task…", About-model parts list (`describeVrmParts` in `src/vrm-meta.cjs`), extra-part sway (`src/extra-sway.mjs`), converter mood mixing, `test/e2e/panel-narrow.mjs`.

## Data inventory
No personal data is collected. Settings and models stay on the computer.

## Success measures
TODO

## Risks
TODO

## Next steps
0. Rebuild the exe and publish v0.2.5 with the Download buttons and the Tempo timer box (owner's go-ahead pending).
1. Owner: ripper.store sign-in, installer decision, someone to review translations.
2. Find why the window-tuning Camera checks fail.
3. Try the Live2D Camera on a real model.
