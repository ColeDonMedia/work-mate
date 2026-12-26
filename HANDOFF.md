# Handoff
Covers-through: d2a1050

## Done 2026-12-25 (release 0.3.0 prepared; see Do this first)
- MMD (`.pmx`): view, gallery, **Make ready to use**. Converted VRMs keep toon shading, outlines, "add" shine, physics shapes and swing values (f4c3be5, c5a61d4). 741/741 tests, built.
- Checked: all 72 owner files prepare; one model converted. Old/new compared under side light (new face is clean). Rest-pose sway: at most 0.7 cm drift, no jitter. Wave/Walk/Dance/Bow/Aa/Happy ran with 0 errors (before the c5a61d4 thickness fix).
- Settings-import and approval-card hardening; natural hands and palm direction in every built-in motion; new Jump move. Hands viewed on two models. 747/747 tests, built.
- Also: MP4, Maximum quality, six motions, five effects, lighting styles, Unity PhysBones, Unity package inside zip/rar. Details in CHANGELOG.

## Half-done
- Nothing. `test-box.vrm` in the repo root is untracked: leave it unstaged.

## Do this first
- Release 0.3.0: owner said yes ("Fix all do all"). Gates: full-scan, security-reviewer, ship-mark, then push and release from the public clone. Already converted `.pmx` models must be converted again.

## Questions waiting for the user
- Older: who can review translations. A new avatar Unity package with an FBX is needed for more conversion testing.

## Failed or not verified
- `.pmx` sway not compared with MMD; thin hair outline looks speckled up close; helper-bone links proven only on a made-up model (none of the owner's need one).
- Unity to VRM with an FBX never tried on a real package. One 138 MB GLB stalls at times; cause unknown.
- Effects and lighting not tried with a screen reader. `.claude/settings.json` secret deny rules not written (owner must add).
