# Handoff
Covers-through: 75dd17a

## Done 2026-12-27 (version 0.3.3)
- A character never drawn before has its shaders prepared before its first draw (`src/viewer.js`, `src/models.js`); a `.drawn` file beside the portrait records that it has been drawn (`src/main.cjs`).
- 778 tests and the persistence check passed on the development copy.

## Done 2026-12-26 (release 0.3.2)
- A version that cannot start no longer takes over (`scripts/launcher.mjs`, `markStarted` in `src/updater.cjs`).
- The installed app works from `%LOCALAPPDATA%\WorkMate`, so it can start Windows programs after a reopen.
- Checked with throwaway single exes and a local server in place of GitHub: a good update and a broken update.
- Not covered: a version that starts and later misbehaves (manual steps in README).

## Done 2026-12-26 (release 0.3.1)
- Auto-update from GitHub releases (`src/updater.cjs`, `scripts/launcher.mjs`).
- A crafted `.pmx` model is now limited much more tightly; Unity packages have size limits; build-tool advisories fixed; settings backup is written before load returns.
- Old-to-new update checked with two throwaway single exes and a local server in place of GitHub.
- Release rule: the tag must equal the `package.json` version, or the updater loops.

## Half-done
- Nothing.

## Do this first
- Nothing pending.

## Questions waiting for the user
- Who can review translations. A new avatar Unity package with an FBX is needed for more conversion testing.

## Failed or not verified
- `.pmx` sway not compared with MMD; thin hair outline looks speckled up close; helper-bone links proven only on a made-up model.
- Unity to VRM with an FBX never tried on a real package. A large GLB can stall; cause unknown.
- The tray menu's update items were not seen on screen. Screen reader not checked; speed never measured.
- `.claude/settings.json` secret deny rules not written (owner must add).
