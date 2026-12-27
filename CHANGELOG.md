# Changelog
## 0.3.3 (2026-12-27)
- A character you pick for the first time now appears about 0.4 to 0.8 seconds sooner (measured on two VRM models on one PC). Going back to a character used before takes the same time as before, except once right after updating: each one is prepared one more time, so a large one may take about half a second longer that one time.

## 0.3.2 (2026-12-26)
- A new version that cannot start no longer takes over: it is used only once it has started properly, and the previous one is kept until then. This also protects people updating from 0.3.1. A copy whose program file has gone (removed by antivirus, say) is unpacked again.
- Fixed: after reopening the single exe, the installed copy could no longer start other Windows programs (seen as **Start with Windows** not being moved to the new version).
## 0.3.1 (2026-12-26)
- Work Mate now updates itself from new GitHub releases: it checks after start and once a day, downloads the new version, and switches when you choose **Restart to update** in the tray menu. Turn it off with **Update automatically**. Version 0.3.0 cannot do this, so download 0.3.1 by hand once.
- A damaged or hostile `.pmx` model is now limited much more tightly, and Unity packages have size limits.
- Fixed a rare case where the settings backup was not yet written when the app started.
- Updated two build tools with known low-risk flaws.
## 0.3.0 (2026-12-25)
- Livelier built-in motions: faces that match the move, hands and head that follow through, knees that bounce and a small hop in Cheer, and smoother movement. Cheer and Stretch keep the arms clear of the face. Every move now has a natural hand shape with the thumb tucked in, and there is a new Jump move.
- Security: an imported settings file can no longer point a saved AI key at a new address, and invisible or text-reordering characters are written out on the approval card.
- MMD models (`.pmx`) can be opened, listed in the gallery, and made into a VRM with **Make ready to use**. Toon shading, outlines, "add" shine pictures, helper bones that partly follow a body bone (none of the tried files had one that needed it; wrist-twist and both-eyes helpers are not converted) and the physics shapes and swing settings are carried into the VRM as their nearest VRM features; multiply shine, IK and MMD's physics engine are not. Outlines keep their thickness on screen. Checked on screen with one real model; a model converted before this must be converted again (f4c3be5, c5a61d4).
- A Unity package inside a zip or rar is now opened too. Before, it was left out.
- Effects over the character (sun button, Effect): Sparkles, Hearts, Snow, Petals or Fireflies. Off by default, kept by each character window (it stays when you load another model there), clicks pass through, hidden while Motion is off or Windows asks for less animation. Not included in saved screenshots.
- Six more built-in motions for 3D characters: Bow, Clap, Shrug, Think, Look around and Dance. Random moves use them too.
- MP4 videos can be opened and play as silent loops, like WebM. They have no transparency, so they show as a rectangle.
- A new Quality level, Maximum: keeps textures up to 4096 pixels and draws a sharper picture. It uses much more memory.
- Lighting for 3D characters (sun button, Look panel): a style (Standard, Butterfly, Loop, Rembrandt, Split, Rim light, From below), strength, rim light, and a colour for each of the three lights. Remembered for each character. Standard at 100% is the same as before; lower Strength if a pale character looks all white. Tried on one real converted avatar.
- Unity packages built from their own meshes: hair, tails and clothing that move in Unity (PhysBones) now move the same parts here, instead of guessing from bone names. Body collision is kept only where Unity had colliders; Unity's own collider shapes are not copied. Such a package (one with no FBX character) unpacked by an earlier version is built again when added, and the older copy stays in the gallery too. Tried on one real package. FBX packages still guess from names.
- Memory no longer keeps growing when switching characters, mainly Live2D ones (9e19298).
- A picture or video dropped together with a folder or archive is kept; before, it vanished without a message (67295b2).
- The top buttons stay on screen in the smallest window; before, Close was cut off with a character loaded (eaed141).
- Unity packages that hold no FBX, only Unity's own mesh files, can now become a character (b27e5ab). Tried on one real package; compressed meshes and meshes with invalid indices are refused.
- A damaged model file now says it may be damaged, and to download it again, instead of showing a program error (f5a0625, 37b26d9). The message stays visible in the smallest window.
- Models in very long folder paths (260+ characters) now load instead of showing "Network error." (1a9a634).
- Unity packages ending in .unitypackage.gz can now be dropped or opened (5fc2639).
- Unity packages: small prop models that belong to shaders are no longer added to the gallery (5fc2639).
- Live2D: a model with a file missing now says which file, instead of a vague loading error (5fc2639).
- Live2D: large models (more than 64 mask groups) no longer fail to load (079a46b).
- Parts list: right-click a 3D character, Parts, and tick the pieces to show. The choice is remembered per character. "Show all parts" and "Original outfit" (the maker's own selection).
- Unity packages: pieces the maker had switched off start unticked.
- Unity packages: shadow colour, outline and glow are copied from MToon, lilToon and Unity Toon Shader materials. It looks closer to Unity, not identical; outline masks and other extras are not copied. Only tried on an invented package.
- Unity packages: an FBX character that Unity set up as a person is made into a VRM on its own, with no button press. Unity's bone notes (.fbx.meta) and material notes (.mat: picture, colour, cut-out, two-sided) are used; TGA pictures are now read. Clothing files are skipped; what cannot be finished is counted once in the gallery. Checked on a real launch with an invented package (test/e2e/unity-package.mjs); not tried on a real avatar package.
## 0.2.6 (2026-12-20, 417a8b9)
- Security: Work Mate no longer starts a frostcap-mcp.exe found in Downloads; the approval card now shows every argument the tool declares (undeclared ones are dropped, and a request too long to show is refused rather than cut short); a saved cloud-service address in an imported settings file can no longer redirect that service's key; installer file names are checked. Two dev-tool packages with known flaws (cross-spawn, gh-pages) are upgraded.
- Ask box: it now remembers the chat (last six back-and-forths, in memory only, never saved) with a New chat button; you can drop a text, Markdown, CSV, JSON or code file onto the box (up to 12,000 characters; PDFs and images are not supported). Answers can set the character's face (happy, calm, surprised) from a mood tag the AI starts with, or from the words when it forgets.
- Connect tab: eight ready-made personalities (Cheerful, Calm, Sarcastic, Pirate, Coach, Gentle, Playful, Scholar); local AI programs llama.cpp, Jan and KoboldCpp join Ollama and LM Studio (no key needed); a Find installed models button lists what a local program has.
- Connect tab: new optional "Personality" line (for example "calm, dry humour"). When an AI service is connected, it shapes how Work Mate words reminders and cheers, answers in the Ask box, and replies from the app helper. Empty by default; kept in settings, never in the key store.
- Ask Work Mate: new "Do something in Tempo or Frostcap" mode. With an AI service connected, Work Mate can look things up in those apps on its own and asks you to press Approve before it starts or stops a timer, records, cuts or exports. Needs Tempo's "AI assistants" setting on, and Frostcap 0.3.2 or newer for Frostcap (its connector is built into `Frostcap.exe --mcp`; an older separate `frostcap-mcp.exe` is still used if present).
- Connect tab: Work Mate can open Tempo and Frostcap, and start or stop a Tempo timer for a project you pick (works through Tempo's own AI program; needs a Tempo with the timer tools and "AI changes" on). What you are working on is also written to the status file.
- Connect tab: Frostcap and Tempo each get a Download button ("Get the latest …" once installed) and a "View on GitHub" button. It fetches the newest installer from the app's own GitHub release, checks it against the release's SHA256SUMS.txt, saves it to Downloads and shows it in the folder. It never runs the installer, and a file that fails the check is not saved. Tested against the real releases (Frostcap 0.3.1, Tempo 2.9.37).
- Make ready to use now also works on plain .glb / .gltf models that have a human skeleton, not only FBX. Checked on a real launch (test/e2e/convert-glb.mjs): a VRM with a humanoid and face shapes is written and added to the list; the button's visibility is not probe-tested.
- Faces: Work Mate reactions (cheer, break, sleepy) now work on Live2D characters by matching words in the model's own face names, and 3D faces fade in and out instead of snapping, with a gentler face for calm moods.
- 3D characters get three hand-written motions, Cheer, Stretch and Nod, in the animation list and in the random moves. They are built from maths on the bones, so they fit any VRM.
- Converted models that lack happy, relaxed or surprised faces get them mixed from their own mouth and eye shapes (Unity-chan now has all three).
- Extra moving parts no animation touches (a robot arm, a tail) now sway gently, on top of the pose they were made in.
- Meeting mode: while a calendar meeting is on, Work Mate stays quiet and dimmed (a switch in the Work Mate panel, on by default; needs the calendar link).
- Quick add: "Add a task…" in the Work Mate menu opens the To-do tab with the cursor in the new-task box. Also fixed: choosing a Work Mate menu item while the panel is already open now switches its tab (it did nothing before).
- "About this model…" now also lists what the model has: how many of the 11 common faces, body, finger and hair/clothes parts, whether the eyes can follow, and which faces are missing.
- Fixed converted models looking dark and muddy: a coloured picture is no longer also multiplied by the FBX file's default grey. Skin, hair and boots now show their real colours. Convert old models again to get it.
- Make ready to use now finds fingers named the short Unity-chan way (FingerIn, FingerMid, FingerR, FingerP, FingerTh), so her hands get all 30 finger bones instead of none.
- Fixed converted models looking lit from below: the shaded colour now follows each material's own colour, so shaded sides are always darker than lit sides. Convert old models again to get it.
- Make ready to use now gives a properly usable VRM for FBX models: one shared skeleton, face expressions (mouth, blink, angry, sad) found from many naming styles, hair/ribbon/tail/skirt physics found automatically, eye look-at, a toon (anime) shading look, and much smaller textures, body colliders so hair does not pass through, first-person setup, cautious licence defaults and smaller files.

## Unreleased (Work companion)
- Do not disturb, calendar meeting warnings (private ICS link), weekly summary and goal, Morning plan, Ask modes (answer, summarize, draft a reply), spoken reminders, break-time moves, dimming while focusing, Mini mode and bubble text size. 37 new texts in all 20 languages (machine translated).

## Unreleased (Look)
- Look panel now scrolls in short windows so Close is never cut off; sliders read as percentages; weekly bars list each day for screen readers.
- New Look panel and right-click Look menu: photo-style presets (warm, cool, vivid, soft, dramatic, vintage, night, black & white) and sliders for brightness, contrast, vibrance and warmth. Saved per character and included in saved screenshots.

## Unreleased (PSD textures)
- Make ready to use now reads Photoshop (.psd) pictures (Unity-chan) and finds the right file when the model asks for a short name like body.psd. Seed-san and Haru checked in the app.

## Unreleased

- 2026-12-17 — "Make ready to use" now works on a real Unity avatar (Unity-chan): fixed a crash on models whose parts share materials, and recognises more bone naming styles (277f83f).

- 2026-12-16 — The app is now called Work Mate everywhere (windows, tray, menus, docs, WorkMate.exe). Your saved models and settings stay where they were; matelite:// links still work.

- 2026-12-16 — Gallery "Make ready to use": turns a basic 3D FBX into a VRM avatar inside the app (no Blender), asks which bone is which when names are unclear, and finds the textures in the unpacked package (4d07d32).

- 2026-12-16 — Started the built-in "Unity package to VRM" converter (engine only, no button yet): matches a model's bones to VRM's standard bones, maps mouth and blink shapes to VRM expressions and writes a VRM file; needs no Blender or Unity (771bc44).

- 2026-12-16 — Unity packages (.unitypackage) now unpack to the avatars inside; FBX, OBJ and DAE models load as basic 3D (no face shapes); new Model detail setting (Full, Medium, Light) lowers a 3D model's triangle count (cda372b).

- 2026-12-16 — Work Mate: evening recap, chime with volume, four bubble styles, confetti, first-run tips, settings export/import, focus CSV, and opt-in matelite:// links (0405907).

- 2026-12-16 — Work Mate panel: focus timer, to-do, daily goal, stats, levels and streaks, water/stand/eye nudges, moods. New Connect tab: link OpenAI, Anthropic, Gemini, OpenRouter, local models and more for AI-worded lines and answers, and AI voices (OpenAI, ElevenLabs, Azure, Google and others) instead of the Windows voice. Keys are encrypted by Windows and never shown again. This is the first time the app uses the internet, and only when you connect a service. Frostcap and Tempo can read Work Mate's status file. Untested against real services.

- 2026-12-16 — New Work Mate logo picture (no caption) in the bubbles (6a47a28).

- 2026-12-16 — The Work Mate logo shows beside its chat bubbles. Waist up and head-and-shoulders views now keep extra room round the frame so a waving arm is not cut off by the window edge (they are a little less zoomed than before; unverified on a real model with arms).

- 2026-12-16 — Work Mate: "Speak aloud" reads its bubbles with the system voice (off by default); a 25-minute break stretch (Pomodoro-style) joins the Break reminder choices. 1 new string in 20 languages.

- 2026-12-16 — Work Mate cheers you on: after 10, 20 and 35 minutes of busy work in a row (no pause of 45 s or more) it shows a happy face, plays a move and says a bigger cheer each time. Busy is judged from Windows' idle time only, not from counting clicks or keys (that would need an input hook). 3 new strings in 20 languages (machine translated).

- 2026-12-16 (4fc6a8f) — New **Waist up** camera view between Full body and Head and shoulders; Shift + wheel and the + / - keys step through the views (a plain wheel still resizes the window). Live2D gets a milder close-up for Waist up.
- 2026-12-16 (4fc6a8f) — New **Work Mate** (off by default; right-click and tray menus): hello, idle check-in, dozing, welcome-back and break-reminder bubbles with idle moves. Reads only Windows' idle time, no input hooks. 13 new strings in all 20 languages (machine translations).

- 2026-12-16 (fc83b09) — Library panel: long file names wrap to two lines, keyboard focus shows the full name (or the missing path) in the note below, and a missing model is announced as "Missing" to screen readers.
- 2026-12-16 (8576556, 9213cef) — Mate Lite now speaks 21 languages (English plus es fr de pt-BR it nl pl sv ru uk tr ar hi id vi th ja ko zh-CN zh-TW). Pick one in the tray or right-click menu under Language, or leave it on Auto to follow Windows. Arabic lays out right to left. The 20 translations are machine-made and not yet checked by native speakers.
- 2026-12-16 — Counts like "1 avatar / 2 avatars" now follow each language's own plural rules. The title strip wraps instead of spilling when a translation is long.
- 2026-12-15 — Packaged exe now has Electron fuses set: ELECTRON_RUN_AS_NODE and NODE_OPTIONS no longer work on it, the app loads only from app.asar, file:// pages get no extra rights. Done by scripts/fuses.cjs (no new package). Tests: 4 unit, 2 new package-gate checks (9/9); a fused build starts and shows an avatar.
- 2026-12-15 — Gallery: after "Remove from list" an Undo remove button puts the avatars back; Remove no longer uses the red danger colour, because it never deletes files. Probe: 4 new checks in shelf.mjs (98/98).
- 2026-12-15 — Animated GIF, APNG and WebP now play as characters (the Motion button pauses them; a screenshot saves the current frame). Probe: test/e2e/animated-image.mjs (2 checks).
- 2026-12-15 — Gallery: the Sort box gets the same keyboard focus ring and high-contrast border as the other controls (source review of the new gallery and reminder controls; nothing else found).
- 2026-12-15 — Right-click "Ground shadow": a soft oval under the character (off by default, kept per character, not in saved screenshots).
- 2026-12-15 — Gallery: focusing a portrait with the keyboard shows its full name in the hint line.
- 2026-12-15 — Alarms that came due while the computer slept are now announced once as "Missed alarm" instead of being skipped silently.
- 2026-12-15 — Pages are now refused permission checks as well as permission requests (camera, microphone, location, notifications).
- 2026-12-15 — Right-click "Background": green or blue screen behind the character, for chroma-key capture (kept per character).
- 2026-12-15 — Gallery: mark favourites (button or F key; starred, kept at the top) and sort by name or newest added.
- 2026-12-15 — Characters stop drawing while the screen is locked or the computer sleeps, and resume on unlock/wake (saves power). Commit 58576d0.
- 2026-12-15 — Tray "Reset settings…" puts the menu switches back to their defaults (asks first; characters, library, reminders and shortcuts are kept).
- 2026-12-15 — Each character window is titled after its model ("Aoi - Mate Lite") so the taskbar and Alt+Tab tell several characters apart.
- 2026-12-15 — "Hourly chime" switch (right-click and tray menus, off by default): a bubble and the reminder chime at the top of each hour.
- 2026-12-15 — One-time alarms ("Ring once, then remove"); they also ring late if the computer slept past them. Gallery: selected tile stays visible in Windows high-contrast.
- 2026-12-15 — Headpat from the keyboard: Enter or Space on the focused avatar area (commit 155619e)
- 2026-12-15 — Keyboard way to move a character window (arrow keys, Shift for bigger steps); the avatar area is now a labelled, focusable group; high-contrast and Windows high-contrast (forced colours) styles (commit 1f287e2)
- A single-file Windows exe: `npm run package:win:single` wraps the packaged folder with IExpress (built into Windows). It unpacks to `%LOCALAPPDATA%\MateLite\app-<id>` on first run and is not code-signed (commit 7297a32). Starting a newer exe deletes older `app-*` folders in that location; one still running is left alone.
- 2026-12-07 — A model file that moved or was deleted is now reported, with Find in a folder and Remove from library, in the gallery and the character window
- 2026-12-07 — UnRAR licence text added to the third-party notices (commit adef0a6)
- 2026-12-07 — Mate Lite's own code is now MIT-licensed (commit 2a23afb)
- 2026-12-07 — Camera menu for Live2D characters: Full body and Head and shoulders (commit ceceb65)
- 2026-12-07 — Saved screenshots now include the picture's opacity and brightness (commit 502ff1e)
- 2026-12-07 — Cancel button while unpacking archives in the gallery (commit 48f9e12)
- 2026-12-07 — Pick several models at once (commit 4874922)
- 2026-12-07 — Head and body click areas (commit 700e85a)
