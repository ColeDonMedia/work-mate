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
- `src/parts.mjs`, `src/part-choices.cjs`: the right-click Parts list (show/hide pieces of a 3D model, saved per model file).
- `src/mcp-client.cjs`: tiny stdio MCP caller used to run Tempo (`Tempo.exe --mcp`, tools list_projects/start_timer/stop_timer).
- `src/agent.cjs`: the AI helper loop (ask AI, run read-only app tools, pause for Approve before anything that changes state; step, call and daily caps). Tool calling per AI family lives in `connectors.cjs` (`agentRequest`/`agentTurn`) and `connect.cjs` (`turn`); `mcp-client.cjs` `openSession` keeps an app's MCP program open for a run.
- `src/apps.cjs`: Frostcap/Tempo connectors (status file, Tempo minutes, Frostcap folder) and the checksum-verified installer download from their GitHub releases (saved to Downloads, never run). Tests: `test/apps.test.cjs`.
- `src/pmx.mjs`, `src/pmx-load.mjs`, `src/pmx-look.mjs`, `src/pmx-physics.mjs`: MMD models: parser and three.js build, loading, shading carried to MToon, physics shapes and sway values.
- `scripts/package.mjs`: packaging. `licenses/`, `THIRD-PARTY-NOTICES.md`: third-party notices.

## Boundaries
TODO

## Decisions
- 2026-12-26 — A version counts only once it has started: the launcher writes `.try`, the app renames it to `.build` when its page script has run, and older copies are removed only after that. Chosen because the 0.3.1 launcher already looks for `.build`.
- 2026-12-26 — Updates use our own small updater, not a library: it checks GitHub releases, verifies the download against the asset's SHA-256, downloads by default (tray switch turns it off) and restarts only when the person picks it. Only the public single exe replaces itself; an older exe starts the newer unpacked version.
- 2026-12-26 — Limits so a hostile file is much less able to freeze or fill the computer: `.pmx` 8 million face-shape steps and 1000 solid bodies; Unity packages 8 GiB unpacked, 100000 files, 512 MiB built model.
- 2026-12-25 — `.pmx` is read by our own parser (`src/pmx.mjs`) into three.js and exported through the same VRM path as FBX. Sway is taken from the physics bones; breast bones are not swayed; `.pmx` is not auto-converted.
- 2026-12-25 — MMD features are carried over as their nearest VRM 1.0 features (`pmx-look.mjs`: ramp to MToon shade, "add" sphere to matcap, outline; `pmx-physics.mjs`: solid bodies to spring colliders, per-bone spring values; partial helper bones to node constraints), with no MMD physics engine, so the VRM stays portable. IK and multiply shine are not converted; the direct `.pmx` view is unchanged.
- Lighting moves the real 3D lights and materials, because a picture filter cannot bring back detail already clipped to white. It is saved per model file (the picture sliders stay per window), and the default equals the old lights. Cartoon-shaded models get a deeper shade per style and a rim glow drawn by the material, since a back lamp only washes them out.
- 2026-12-25 — Unity's PhysBones become the VRM spring bones; name guessing is only the fallback and never mixed in, because it missed most chains.
- 2026-12-25 — A package built from Unity's own meshes by an older converter gets a new folder (`UNITY_BUILD` in `src/unpack.cjs`); a copy with an FBX character is reused; nothing old is deleted or overwritten. Raise the number when the conversion improves.
- 2026-12-25 — A character's files are read with Node, not Electron's `net.fetch`, which held their bytes in the main process.
- 2026-12-25 — Unity's own `.asset` meshes are built into a model, because the owner asked to fix all and these packages have no FBX.
- 2026-12-25 — Zips inside zips are not unpacked: the owner's nested ones hold only clothing. A Unity package inside a zip or rar is opened (one level), because avatars are often sold that way.
- 2026-12-25 — A picture or video dropped with a folder or archive counts as a character only when given itself; images inside folders are textures.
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
- Effects over the character (`src/effects.cjs`, `src/effects-layer.js`): a flat canvas above the stage, not part of the 3D scene, so it costs no 3D work and stays out of screenshots. Saved per window with the other look settings (it stays when another model is loaded there). Hidden with Motion off, Windows reduced motion and quiet time. Local only.
- Built-in VRM motions now include Bow, Clap, Shrug, Think, Look around and Dance (`src/motion-poses.mjs`). MP4 opens like WebM; there is a Maximum quality level. Local only.
- Lighting styles, strength, rim light and light colours for 3D characters, per character (`src/lighting.cjs`, `src/light-rig.mjs`). Local only.
Camera has three views (Full body, Waist up, Head and shoulders: `src/framing.mjs`, `stepFraming`) and Work Mate (`src/work-mate.cjs`, ticked every 5 s from `main.cjs`, sent to the viewer on the `work-mate` channel). 520 unit tests pass; the Work Mate panel (`work-hub.cjs`, `panel.cjs`) holds timer, to-do, stats and AI connectors (`connectors.cjs`, keys in `key-store.cjs`, all HTTP in the main process); Work Mate has a logo in its bubbles, Speak aloud and a 25 min break choice; close views keep `room` for waving arms; probe `test/e2e/work-mate.mjs` passes on the box model.
Localization is built: 21 languages, picker in the tray and right-click menu, 20 machine translations not reviewed by natives. Also since 58576d0: favourites and sort, Background, Ground shadow, missed-alarm note, permission checks, tile name on focus, Sort focus ring, animated images, Undo remove, Electron fuses on the packaged exe (the single-file exe has not been rebuilt with them).
Hit areas, multi-pick, cancel unpacking, screenshot opacity/brightness and a Live2D Camera menu are built and committed locally. Since then: keyboard move and headpat, high-contrast styles, one-time alarms, hourly chime, model-named window titles, tray Reset settings, drawing paused while the screen is locked or the computer sleeps (main.cjs powerMonitor sends system-paused; viewer.js asleep()). 431 unit tests pass.

## Known problems
- A Live2D model whose `.moc3` or texture files are missing on disk does not load. Complete models at paths over 260 characters are read with Node, because Electron's `net.fetch` cannot open them. Unity packages that ship only Unity's own `.asset` meshes are now built into a model (`src/unity-model.cjs`, `unity-mesh.cjs`), chosen because the owner asked to fix all and these have no FBX; proven on one real avatar package. Packages holding only clothing give no character, including those in zips inside a zip, so inner archives are not unpacked. `.7z` is not supported.
- `.pmx` (local only): the carried-over shading and physics (2026-12-25) are lightly tested; sway was not compared with MMD.
- `.unitypackage.gz` is accepted and models in shader folders are skipped (5fc2639).
- Unity packages auto-convert (`src/auto-convert.cjs`, `unity-notes.cjs`, `unity-apply.mjs`; unreleased): the FBX route is only tried on an invented package, never a real avatar. Prefabs are read only for switched-off pieces (ID format inferred), shaders only for shade, outline and glow (`unity-toon.cjs`; no outline masks); Unity's outfit menus are not read; physics settings (PhysBones) are read only for packages built from Unity's own meshes.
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
0. Check the first real self-update from GitHub (0.3.1 to 0.3.2).
1. Owner: installer decision, someone to review translations.
2. Find why the window-tuning Camera checks fail.
3. Try the Live2D Camera on a real model.
