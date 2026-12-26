# Handoff
Covers-through: 9ff9826

## Done 2026-12-26 (release 0.3.1)
- Auto-update from GitHub releases (`src/updater.cjs`, `scripts/launcher.mjs`).
- A crafted `.pmx` can no longer freeze the app; Unity packages have size limits; build-tool advisories fixed; settings backup is written before load returns.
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
