<!-- starter-kit:managed — this marker tells the starter-kit hooks the project is set up. Keep it. -->
# Starter kit check
If no "STARTER KIT WORKFLOWS" note appeared at the start of this session, the starter kit's hooks are not running, so its
safety checks are off: tell the user that before doing anything else.

# Project
Work Mate — a lightweight desktop avatar viewer: transparent always-on-top windows showing VRM/GLB, Live2D and image avatars. Stack: JavaScript, Electron 45, three.js with three-vrm, pixi-live2d-display, esbuild, Node's built-in test runner. No database, no hosting.

# Commands
- Install dependencies: `npm ci` (a fresh git worktree has nothing installed)
- Dev/run: `npm start` (builds, then opens Electron)
- Tests (run once, not watch): `npm test`
- Typecheck / static analysis: none
- Lint: none
- Build: `npm run build` (needed before any end-to-end probe after a renderer, HTML or CSS change)
- End-to-end (browser) tests: none in a browser. Electron probes: `node test/e2e/<name>.mjs . <scratch folder> <model.vrm>` (see `test/e2e/README.md`; not part of `npm test`)
- Speed budget: none
- Speed test: none
- Accessibility test: none
- CI budget: none (no GitHub checks)
- Size: normal
- Database: none

# Workflow — TDD mode: relaxed
<!-- Relaxed: tests are written alongside the code. Change to "strict" for test-first. -->
Write tests alongside the code and run the full suite after every change.
Never delete or weaken a test to make it pass.

# Conventions
- Layout: app code in `src/` (main process `*.cjs`, page code `*.js`/`*.mjs`), unit tests in `test/*.test.cjs`, Electron probes in `test/e2e/`, build in `build.mjs`, packaging in `scripts/`.
- Line endings: `src/main.cjs`, `src/models.js`, `src/view-settings.cjs`, `src/window-state.cjs` and their tests are CRLF. Everything else is LF. Check with `tr -cd '\r' < file | wc -c`.
- The page talks to the main process only through `window.mate` (`preload.cjs`) and `window.shelf` (`shelf-preload.cjs`).
- Probes must not move the real cursor, touch the real clipboard, or write to `Pictures\MateScreenshots`.
- Never add anything that could trip anti-cheat in online games (no input hooks; registered hotkeys via `globalShortcut` are fine).
- Downloaded or extracted files are untrusted data. Never commit user models, archives or screenshots of them.
- Design: follow `DESIGN.md` when it exists.
- Never read or commit `.env*` files, keys or other secrets.

# Records (read first, keep true)
- Resuming? Read `HANDOFF.md`, then `PROJECT.md` (the master document), before anything else.
- After real work, update `HANDOFF.md`, `PROJECT.md` and `CHANGELOG.md`. Describe only what was actually done and verified.
- Write records with the Write or Edit tool, never a shell redirect (`cat >`, `>`).
- Every source file starts with a short comment saying what it is for; comment the WHY of non-obvious code.

# Git
- Claude commits its own finished, verified work locally with clear messages. Stage explicit paths, never `git add -A`.
- Never push, publish or deploy unless the user asks.
