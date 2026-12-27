<p align="center">
  <img src="assets/brand/logo.png" alt="Work Mate logo" width="128" height="128">
</p>

<h1 align="center">Work Mate: Desktop Avatar Companion</h1>

<p align="center">
  A free, open-source animated companion for your Windows desktop.<br>
  Load a VRM, Live2D or glTF character, then let it keep you company while you work: focus timer, to-dos, gentle nudges.<br>
  <strong>No account. No telemetry. Keys stay encrypted on your PC. MIT licensed.</strong>
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-389AF5"></a>
  <img alt="Platform: Windows 10/11" src="https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-0752F1">
  <img alt="Version: 0.3.2" src="https://img.shields.io/badge/version-0.3.2-4ED2FB">
  <img alt="Languages: 20" src="https://img.shields.io/badge/languages-20-19C59A">
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#build-from-source">Build from source</a> ·
  <a href="#license-and-sharing-a-build">License</a>
</p>

> **Version 0.3.2.** [**Download for Windows**](https://github.com/ColeDonMedia/work-mate/releases/latest/download/WorkMate-single.exe) (one .exe, 141 MB). It isn't code-signed, so Windows may warn you the first time.
> Everything listed is implemented and covered by automated tests. Machine-made translations in 19 languages still need a native-speaker review. Only the Windows build has been run.

## Features

- **Any avatar:** VRM 0.x and 1.0, Live2D Cubism 4, glTF/GLB, MMD (.pmx), still images and WebM or MP4 loops, each in its own transparent, always-on-top window. No limit on how many characters you load.
- **Work Mate:** a focus timer, a to-do list with one goal for today, weekly stats, break and "drink water" nudges, optional spoken reminders, and a quiet mode for meetings.
- **AI helper:** connect an AI service, or a free local model such as Ollama or LM Studio, for livelier lines, a chat box with memory and file drop, personalities, faces that match the answer, and an assistant that can run Tempo and Frostcap for you (it asks before changing anything). A private calendar link is optional. Nothing is sent until you connect one.
- **Make ready to use:** turns an FBX or GLB model with a human skeleton into a VRM, with faces, hair and cloth movement, so more models can be used.
- **Animations:** built-in motions, `.vrma` and MMD `.vmd` files, dances with playlists and music.
- **Safe for games:** no input hooks of any kind, so it cannot trip anti-cheat.
- **20 languages** and a glassmorphism look with solid mode, light and dark themes.

## Screenshots

**Avatar gallery:** every character in one place; drag one onto your desktop.

![Avatar gallery](assets/screenshots/gallery.png)

**Work Mate panel**

| Timer | To-do | Stats |
| --- | --- | --- |
| ![Timer](assets/screenshots/panel-timer.png) | ![To-do](assets/screenshots/panel-todo.png) | ![Stats](assets/screenshots/panel-stats.png) |

| Connect | Settings |
| --- | --- |
| ![Connect](assets/screenshots/panel-connect.png) | ![Settings](assets/screenshots/panel-settings.png) |

**Avatar window:** a transparent character over your desktop.

![Avatar window](assets/screenshots/avatar.png)

<sub>Screenshots use a plain built-in test character, not third-party artwork, so nothing here is someone else's model.</sub>

---

## About

Work Mate is a standalone desktop avatar viewer for Windows and Linux x64. It opens a transparent, always-on-top companion window. Extract the portable build and launch `WorkMate.exe` on Windows or `WorkMate` on Linux. Linux transparency and click-through depend on your desktop compositor.

Work Mate reopens your characters and remembers each window's position and size, and each character's frame rate, Motion setting, animation and expression. It also remembers **Always on top**, **Pass clicks** and the Cubism Core file. Only one copy runs at a time; launching it again brings every window forward and restores mouse input.

Click **Open** to choose an avatar. Click **+** in the top strip to add another character in its own window; there is no limit on how many you can load. Click **×** to close one character; closing the last one quits and keeps it for next time. Drag the top strip to move a window. **Pass clicks** makes every window click-through. Use the tray menu or the click-through hotkey (**Ctrl+Shift+F10** unless you change it) to restore mouse input. **Hide all** in the tray menu (or **Ctrl+Shift+F9** unless you change it) hides every window at once and **Show all** brings them back; a left-click on the tray icon also shows them while hidden. The tray tooltip and the empty window show the version number.

| Format | What to open |
| --- | --- |
| Live2D Cubism 4-compatible | Open the `.model3.json` and keep the MOC3, textures, and other referenced files in their original relative folders. When prompted, select `Core/live2dcubismcore.min.js` from the official [Cubism SDK for Web](https://www.live2d.com/en/sdk/download/web/). Work Mate remembers where the file is, so you only select it once; if you move or delete the file it asks again. |
| VRM 0.x and 1.0 | Open the `.vrm`. Models without an embedded glTF animation open in their rest pose. Choose a built-in motion or import a .vrma file from the Animation menu. |
| glTF 2.0 | Open a `.glb` or `.gltf`. Keep external buffers and textures alongside the selected file or in its subfolders. Draco and Meshopt geometry compression and Basis Universal KTX2 textures are supported. |
| Static images | Open a PNG, JPEG, WebP, or AVIF. Images display a single frame and preserve transparency. |
| WebM and MP4 loops | Open a .webm or .mp4 to play it as a silent loop. An MP4 has no transparency, so it shows as a rectangle. Motion pauses it. The video uses its encoded frame rate. |

## Play animations

- **VRM:** Open your avatar and choose a built-in motion (**Gentle idle**, **Wave**, **Cheer**, **Stretch**, **Nod**, **Jump**, **Bow**, **Clap**, **Shrug**, **Think**, **Look around** or **Dance**) under **Animation**, or select **Import .vrma or .vmd…**. Imported clips are kept in an **Imported clips** list (up to 100, any number at once) and are retargeted to the current avatar. Choose **Rest pose** to stop playback and return to the bind pose. The **VRoid motion pack** section shows all seven official choices. To enable them, [download the official pack](https://booth.pm/ja/items/5512385), extract the ZIP, and choose **Animation → Add VRoid pack…**. Select the extracted folder or its `vrma` subfolder. Work Mate remembers the folder across launches. Use **Change VRoid pack…** if you move the files.
- **Shapeweld:** The 12 [free .vrma clips](https://shapeweld.com/tools/vrm-animations) work offline under **Animation → Shapeweld** whenever the `motions/shapeweld` folder is present (the clips are not in this repository, see `motions/README.md`): in a source checkout, or in a build made with `npm run package:win:personal`. They are for a personal copy only, so a build made for sharing (`npm run package:win`) leaves them out and the Shapeweld group does not appear.
- **Your animation folder:** Extract any packs that come as ZIP files. Choose **Animation → Add animation folder…** once to list every .vrma and .vmd underneath it. The app rescans when you open a VRM avatar. Use **Refresh animation folder** to discover new files while the avatar is open. This works with BOOTH downloads such as [Fancy Dress Party](https://booth.pm/en/items/8993591) and the [in-place jog](https://booth.pm/ja/items/9095783).
- **MMD dances (.vmd):** Choose **Animation → Import .vrma or .vmd…** and pick one or more `.vmd` files, or drop them on the avatar. Bone motion is retargeted to the current VRM: body, head, arms, hips movement, and legs (leg IK is solved so feet follow the dance). Fingers, eyes, face morphs, camera and physics are ignored. MMD models rest in an A-pose, so arm angles are compensated; results depend on how closely the VRM matches the MMD skeleton. Dances are limited to 10 minutes.
- **glTF/GLB:** Choose from the model's embedded clips. The first clip plays by default.
- **Live2D:** Choose one of the motion groups declared in the model's `.model3.json`. Keep the referenced `.motion3.json` files in their original folders.
- **Motion** pauses and resumes playback. Selecting a playable animation turns Motion on and uses the configured frame-rate cap.

### Dances, playlists and music

Right-click the avatar (or open the tray menu) and choose **Dance**. The settings are the same for every window.

- **Speed:** 0.5× to 2×. It applies to your own clips (imported, dropped or from the animation folder), not to the built-in animations, and changes the clip and its music while they play.
- **Playlist:** **Repeat one clip** (the default), **Play clips in order** or **Shuffle clips**. The playlist uses your imported clips and the clips in your animation folder, and starts when you pick one of them. **Loops per clip** (1, 2, 3, 5 or 10) says how many times each plays before the next. With fewer than two clips it repeats the one you chose.
- **Dance music:** If a sound file with the same name sits next to a clip (`dance.vmd` and `dance.mp3`; `.mp3`, `.ogg` or `.wav`, up to 64 MiB), it plays with the dance. It starts only when you pick, import or drop the clip, or when the playlist moves on, never on start-up, after a quality change or with a random move. It stops when you choose another animation or character, and it waits while the character is hidden or Motion is off. Only one song plays at a time across windows. Turn **Dance music** off to dance in silence. Clips with a song show **(music)** in the list.
- **Forget imported clips** empties the **Imported clips** list. It never deletes a file. A clip whose file has moved shows **(file missing)** until the file is back.
- Random moves wait while a song plays or a playlist is running.

## Interaction, screenshots and reminders

- **Headpats:** Rub the head of the character with the mouse (a quick back-and-forth), or tap it. The avatar reacts with a happy expression and hearts. A 3D model's head is found from its head bone and a Live2D model's from its own hit areas (a name like Head or Face). A model with neither falls back to the top half of the picture.
- **Screenshot:** Press **Ctrl+S** in a window or use **Save screenshot** in the tray. A transparent PNG (long side 1536 px) is saved to `PicturesMateScreenshots`. Only the avatar canvas is captured, never your screen.
- **Timers and alarms:** The clock button in the title strip opens the panel. Timers run 1 minute to 24 h 59 min; alarms repeat on the chosen weekdays (none selected means every day). They ring as a speech bubble and a desktop notification, and persist across restarts. An alarm missed while the PC was asleep or off is skipped; a timer that ran out in that time still rings.

## Languages

English, Español, Français, Deutsch, Português (Brasil), Italiano, Nederlands, Polski, Svenska, Русский, Українська, Türkçe, العربية, हिन्दी, Bahasa Indonesia, Tiếng Việt, ไทย, 日本語, 한국어, 简体中文 and 繁體中文. Choose one under **Language** in the tray or right-click menu; **Auto** follows Windows. The translations are machine-made and have not been reviewed by native speakers, so corrections are welcome: edit `src/locales/<code>.json` and run `npm test`. `node scripts/extract-strings.cjs` lists every text the app shows.

## Size, expressions, drag-and-drop, auto-start

- **Size:** Use the slider in each window's title strip, or scroll the mouse wheel over the character (not over the buttons or panels). Double-click the slider to reset. Each character remembers its own size.
- **Opacity and Brightness:** The right-click menu has **Opacity** (100%, 90%, 75%, 50%, 25%) and **Brightness** (Dim, Normal, Bright). Opacity fades the picture, and it never goes below 25%, so a character cannot be made invisible. Brightness is a picture filter, not a real light: Dim and Bright make the whole picture darker or lighter and leave see-through areas alone. Both work for VRM, Live2D and image avatars, and each character remembers its own. A saved screenshot carries both: at 50% opacity the PNG is half see-through, and Dim or Bright darkens or lightens it.
- **Lighting (3D characters):** Open the sun button. Pick a style (Standard, Butterfly, Loop, Rembrandt, Split, Rim light, From below), set how strong it is and how much rim light there is, and give the main, fill and rim lights their own colours. Each character remembers its own. Live2D, pictures and videos have no lights, so these controls are hidden for them.
- **Effects:** Open the sun button and pick **Effect**: Sparkles, Hearts, Snow, Petals or Fireflies drift over the character. It is off until you pick one, clicks go straight through it, each character window keeps its own (it stays when you load another model there), and it is hidden while Motion is off or Windows asks for less animation. Saved screenshots do not include it.
- **Camera:** For VRM, other 3D characters and Live2D, the right-click menu has **Camera**. **Full body** shows the whole character (the default). **Waist up** is a closer view from the hips up, and **Head and shoulders** fills the window with the head and upper body. To step between the three without the menu, hold **Shift** and turn the mouse wheel over the character (up is closer), or press **+** and **-** while the character is focused; the wheel on its own still makes the window bigger or smaller. On 3D characters **Turn left** and **Turn right** swing the front of the character toward the left or right of the screen in 30° steps (as you see it, not the character's own left and right), and **Face front** puts it back; holding **Shift** while you drag across the character does the same, and a drag without Shift still moves the window. The camera view is remembered per character like opacity. The turn is not: a character always opens facing front, and the turn lasts until you pick **Face front** or close it. A saved screenshot is drawn with the chosen view and turn. The head-and-shoulders frame is worked out from the character's resting pose, so a dance or a raised arm can leave the head off-centre. On a Live2D character **Head and shoulders** is the same picture drawn about twice as big with the top of the model near the top of the window, so it suits a full-length model; there is no turning. Image characters have no Camera menu. An animation that moves the whole character's rotation would override the turn.
- **Snap to screen edges:** A checkbox in the right-click menu and the tray menu (off by default). While it is on, a window you drag within 16 px of a screen edge jumps to that edge (above the taskbar at the bottom). An edge that another display continues past is left alone, so a window can still move across. It snaps the window frame, not the character's own outline. Nothing about other windows or programs is read.
- **Expressions:** VRM avatars with expressions show an expression menu next to **Animation** (Happy, Angry, Sad and so on). **Neutral** clears it.
- **Idle by default:** A VRM with no embedded animation opens in **Gentle idle**, not the stiff rest pose.
- **Drag and drop:** Drop a `.vrma` or `.vmd` animation onto a VRM avatar to add it to **Imported clips** and play it. Drop a model or image onto a window to open it there. When you drop several files, or pick several in the Open dialog, the first opens in that window and each of the others gets its own new window. The title strip is a drag handle, so drop onto the avatar area.
- **Start with Windows:** In the packaged app, the tray menu has a **Start with Windows** toggle. It is hidden when running from source.

## Loading and remembering models

- **Load:** **Open** (or **Open avatar** on an empty window), **+** in the title strip for another character in a new window, or drag files onto a window.
- **Remembered:** Work Mate stores the file *path* of each open character (and its window position and size), not a copy of the model. If you move, rename or delete the file, Work Mate tells you (see **A model that moved** below) instead of failing quietly. Each character also keeps its own frame rate, Motion setting, animation and expression; a different model in the same window starts with its own animation and expression. The built-in, VRoid-pack, Shapeweld, library and imported animations are all remembered (an imported one by its file path, like a model). Music is not resumed after a restart.
- **Pass clicks** is brought back at start-up only when the tray icon or the click-through hotkey is available to undo it and a character is open. Launching Work Mate a second time always restores mouse input.
- **Work Mate:** a small desk companion, off by default. Turn it on from **Work Mate** in the right-click or tray menu. It says hello, checks in with a chat bubble when you have been away from the keyboard (**Idle check-in**: off, 3, 5, 10 or 15 minutes), dozes off (a "Zzz…" bubble and a calm face) if you stay away twice as long, plays an idle move while you are away, welcomes you back, cheers you on when you work steadily (a happy face, a celebration move and a bubble after 10, 20 and 35 minutes of busy work in a row; a pause of about 45 seconds or more starts the count again), can read its bubbles aloud with the system voice ("Speak aloud", off by default), and suggests a stretch after a stretch of work (**Break reminder**: off, 30, 45, 60 or 90 minutes; a long absence counts as a break). Only one character speaks when several are open. It knows you are away only from the time Windows reports since your last key or mouse use; it installs no keyboard or mouse hook and sees nothing you type (so it cannot count your clicks or key presses; "busy" simply means Windows saw input within the last few seconds, again and again), so it does not look like cheating software to online games. The choices are kept between runs; **Reset settings** does not change them.
- **Hotkeys:** **Hotkeys** in the right-click menu and the tray menu sets the key for **Click-through** and for **Hide or show all**, from Ctrl+Shift+F6 to Ctrl+Shift+F12 (the defaults are F10 and F9). Click-through always keeps a key, because it is the way back when mouse input is off; **Hide or show all** can be turned off. The two never share a key. A key another program already holds is refused, and the old key stays. If a saved key is held by another program at start-up, Work Mate uses the default for that run, says so once and keeps your choice. Work Mate only asks the system for these keys; it does not read what you type in other programs.
- **Safe settings:** Settings are written to a temporary file and renamed into place, and the last good copy is kept as `settings.json.bak`. If the settings file is ever damaged, it is kept aside as `settings.json.damaged-<time>` in the app data folder (never overwritten), the last good copy is restored, and the window tells you once.
- **Library:** The grid button in the title strip lists every model you have opened (newest first). Each entry shows a small preview (made when the model loads; older entries get one the next time you open them). Click a name to open it, tick several and choose **Remove** to forget them in bulk. This only edits the list; your model files are never deleted.
- **Avatar gallery:** **Show avatar gallery** (tray menu or right-click menu, or the **Gallery** button in the Library panel) opens one window with a rounded-square portrait for every model in the library, sorted by name, with search over name, folder and type.
  - **Add folder…** searches the chosen folder and everything below it for `.vrm`, `.glb`, `.gltf`, `.fbx`, `.obj`, `.dae`, `.pmx` and Live2D `.model3.json` files. Dropping folders or several models onto a character window adds them to the gallery the same way; a folder holding exactly one model opens it in that window instead. Nothing is copied, moved or changed (archives are the one exception: see below). The scan stops at 10 levels, 200,000 files and 1,000 models, and says so when it does.
  - **zip and rar files are unpacked.** Drop an archive (or a folder holding archives) on a character window or the gallery, or choose one with **Open**, and each archive is unpacked into the `unpacked` folder of Work Mate's app data folder; the models inside join the gallery. Your archive is never changed or moved. While the gallery unpacks, **Cancel unpacking** stops the one running and skips the rest (archives already finished stay added). Unpacked copies are kept, so adding the same archive again is instant, and Work Mate never deletes them: remove the `unpacked` folder yourself to get the space back. Only half-built copies of its own are cleaned up.
  - **Unity packages (.unitypackage)** are unpacked too: the VRM, GLB, FBX, OBJ, Live2D files and pictures inside come out and join the gallery. An FBX character that Unity had set up as a person is turned into a VRM on its own (up to 3 per package), using Unity's notes for which bone is which and which picture and colour go on which part; one that cannot be finished stays in the gallery, where you can press **Make ready to use**. Unity's special shaders are only approximated (shadow colour, outline and glow), and its outfit menus do not carry over; use **Parts** to switch pieces. For a package built from Unity's own meshes, moving hair, tails and clothing follow Unity's settings; for an FBX package they are worked out from bone names. A package that holds only Unity's own scenes or prefabs cannot be used; export the avatar from Unity as a VRM or FBX first. Unity project folders, VRChat `.vrca` files and Quest avatars are not supported.
  - **FBX, OBJ and DAE** files load as basic 3D models: no face shapes or built-in motions, and textures only when they sit beside the file or inside it.
  - **MMD models (`.pmx`)** open as basic 3D models (they stand still). Keep the texture folders beside the file. Select one in the gallery and press **Make ready to use** to turn it into a VRM that moves, blinks and changes expression. The converted VRM keeps MMD's toon shading, outlines and "add" shine pictures, and its solid physics shapes and swing settings for hair and clothing. It will look and move close to MMD, not identical: the sway is VRM's own, not MMD's physics engine, and "multiply" shine is left out. A model converted by an earlier version must be converted again to get this. `.pmd` files are not supported.
  - **Model detail** (right-click or tray, next to Quality): Full, Medium or Light keeps all, half or a quarter of a 3D model's triangles for lower graphics load. Small parts are left alone.
  - **What is not unpacked:** 7z files, archives inside archives (except a Unity package inside a zip or rar, which is opened), password-protected archives and split (multi-volume) archives. The gallery names each one and says what to do (unpack it with another program, then add what it holds). An archive is refused whole when it holds more than 20,000 files, more than 2 GB unpacked, or a file over 512 MB; one add unpacks at most 8 GB. Files with unsafe names (a path that climbs out of its folder, a drive or absolute path) and links are skipped and counted.
  - **File names in zips** are read as UTF-8, then Shift-JIS, then Latin-1, so names saved in another code page (such as GBK) can look garbled. The files still work.
  - **Portraits** come from the models you have opened, from the preview a VRM file carries inside it (read when it is added), or from **Make previews**, which you start yourself and which loads one model at a time at low quality (it can be stopped). A Live2D model gets a preview only after you have set up the Cubism Core once, so those are skipped and counted until then.
  - **A model that moved:** if a saved model file is no longer where it was, Work Mate says so. In the gallery the tile reads **Missing**, and selecting it shows **Find in a folder…** and **Remove from list**. In a character window a card appears at start-up (or when you pick the entry in the Library) with **Find in a folder…**, **Remove from library** and **Not now**. Find searches the folder you choose, and the folders inside it, for a file with the same name, then points the list and any saved character at the new place; it never moves or copies your file. If the folder does not hold it, it says so and you can try another. Remove only forgets the entry; your file is never deleted.
  - **Placing characters:** drag a portrait onto your desktop, or select some (click, Ctrl+click, Shift+click, or Select all) and choose **Add to desktop** or press Enter. Adding or removing more than 8 at once asks you to press the button a second time. **Remove from list** only forgets entries; model files are never deleted. The gallery stays open when you hide characters, and closing the last character closes it.

## Resource use

**Texture limit and memory.** A character's textures are usually far larger than its window can show (a typical VRM carries 2048 px textures; one Live2D model tested had two 8192 px textures, about 680 MB on the GPU). Each plain image texture is shrunk to a cap right after the file is read and before the first draw, so the full-size copy never reaches the GPU. The cap follows the `quality` setting in `settings.json`: `"low"` 512 px, `"normal"` 1024 px (the default), `"high"` 2048 px, `"max"` 4096 px, applied to the next model that loads. On the two models tested, memory per character fell by roughly 330 MB (VRM) and 660 MB (Live2D) of private memory at the default, with no visible change at window size. Not covered: Basis/KTX2 textures (already compressed on the GPU), and image and WebM avatars (images are already limited by the render buffer cap). Loading shows "Loading…" then "Preparing textures… n of m". When free memory is low and Work Mate itself holds over 1 GB, a short notice appears (at most once a minute); there is no limit on how many characters you can open.

Motion defaults to a 15 FPS cap, with 24 and 30 FPS options. Frame rate and motion are saved for each character. Turning **Motion** off pauses animation and continuous drawing. Static models render on load and resize. Images are decoded once into a still preview. Render buffers are capped at 768 pixels on either axis and 262,144 pixels total. The app loads the matching 2D or 3D renderer on demand, renders at 1× resolution, and releases GPU resources on avatar changes. The Electron runtime contributes the bulk of the download and has baseline memory overhead.

## AI helper, local models and personalities

Open the **Connect** tab in the Work Mate panel to link an AI service. Nothing is sent until you do. Keys are encrypted by Windows and never shown again. Only the short sentence being spoken, or your question, is sent. Window titles, keystrokes and screen contents are never read or sent.

- **Local models (private, free, no key):** pick **Ollama**, **LM Studio**, **llama.cpp server**, **Jan** or **KoboldCpp** (all "on this PC"), or **Other (OpenAI-style address)** for another local server. Start that program first, then click **Find installed models** and pick one from the Model box. Plain `http` is allowed only for `localhost`, `127.0.0.1` and `[::1]`; every other address must be `https`. Cloud services (OpenAI, Anthropic, Gemini, OpenRouter, Groq, Mistral and more) work too. A local voice server can speak the answers.
- **Personalities:** choose a preset (Cheerful, Calm, Sarcastic, Pirate, Coach, Gentle, Playful or Scholar), or type your own short line such as "calm, dry humour". It shapes reminders, cheers and answers.
- **Ask box:** ask a question, or summarize or reply to pasted text. It remembers the last few messages of the chat (in memory only, never saved), and **New chat** clears them. Drop a text, Markdown, CSV, JSON or code file onto the box to add it (up to 12,000 characters; PDFs and images are not supported). Pasted or dropped text is treated as material, never as instructions.
- **Expressions:** the AI picks a mood for each answer (happy, calm or surprised) and your character shows that face. If the AI gives none, Work Mate guesses from the words.
- **Do something in Tempo or Frostcap:** see below.

## Works with Frostcap and Tempo

Work Mate links to two other apps by Cole Don Media. The Connect tab (under "Other apps") has a **Download** button for each, which fetches the newest installer from the app's own GitHub release, checks it against the release checksum and saves it to Downloads. It never runs the installer. A **View on GitHub** button opens each project.

- **[Frostcap](https://github.com/ColeDonMedia/frostcap)** (screen recorder): Work Mate finds your recordings folder (`Videos\Frostcap`) and opens it from the panel.
- **[Tempo](https://github.com/ColeDonMedia/tempo-time-tracker)** (time tracker): Work Mate shows how much time you tracked today (it only reads Tempo's data file) and what you are working on. You can pick a project and start or stop Tempo's timer from Work Mate. That needs a Tempo build with the timer tools and Tempo's AI setting on.
- **AI helper:** with an AI service connected, choose the Ask box mode **Do something in Tempo or Frostcap**. Work Mate can look things up in those apps on its own, for example "what did I track today?". Before it starts or stops a timer, records, cuts or exports anything, it shows what it wants to do and waits for you to press **Approve** or **Cancel**. Frostcap needs version 0.3.2 or newer (its AI connection is built in), and Tempo needs its AI assistants setting on. Frostcap's audio and window titles stay off limits for the helper.
- Work Mate also writes a small `work-mate-status.json` file that other programs can read.

Apart from the update check below, nothing goes over the internet except what you ask for: the Download buttons, and the AI service you chose.

## Updates

The single exe keeps itself up to date (from version 0.3.1). Shortly after it starts, and then once a day, it asks GitHub whether there is a newer release. If there is, it downloads it, checks it against the checksum GitHub lists for that release, and adds **Restart to update** to the tray menu. It never restarts by itself. To stop this, untick **Update automatically** in the tray menu; **Check for updates** still works when you want it. A copy that is not the single exe (the plain folder) is only told about the new version and offered the download page. The check sends GitHub nothing about you or your files beyond what any web request shows, such as your IP address. The checksum catches a damaged or cut-off download; it cannot protect against someone taking over the GitHub account that publishes the releases.

**If a new version will not start**, open the exe you downloaded earlier: from 0.3.2, an update only takes over once it has started properly, and the previous version is kept until then. **If a new version starts but misbehaves**, close Work Mate, press Windows+R, type `%LOCALAPPDATA%\WorkMate`, delete the `app-…` folders there (your settings and models are stored elsewhere), then open the download of the version you want. Until a fixed release is out, untick **Update automatically** so it does not offer the same one again.

## Build from source

Use Node.js 24 and npm. From this directory, run `npm ci`, then `npm start`. Builds require network access to fetch dependencies and the Electron distribution. Live2D Cubism Core is supplied separately. Run `npm test` for the unit tests. The end-to-end probes in `test/e2e/` drive a built app over the Chrome DevTools protocol; they are not part of `npm test` (see `test/e2e/README.md`). `node scripts/make-icon.cjs` regenerates the app icon and tray image.

## Package a build

| Command | Result |
| --- | --- |
| `npm run package:win` | A Windows folder you can share, in `release/WorkMate-win32-x64/`. It leaves out the Shapeweld clips. |
| `npm run package:win:personal` | The same, with the Shapeweld clips. Do not pass it on. |
| `npm run package:linux` | A Linux folder, built the same way. It has not been built or run on Linux here. |

Add `-- --zip` (for example `npm run package:win -- --zip`) to also write the folder as a `.zip` beside it. A build keeps only the English language pack of Electron's own text, because the app's own text is English only. That saves about 48 MB. There is no installer.

**One file:** after `npm run package:win`, run `npm run package:win:single` to wrap that folder into `release/WorkMate-single.exe` with IExpress, which ships with Windows (nothing is downloaded). On the first run it unpacks about 140 MB into `%LOCALAPPDATA%\WorkMate\app-<id>` and starts the app (about 6 s); later runs start in about 2 s. Once a newer version has started properly, the older `app-*` folders there are removed (one still in use is skipped). Opening an older exe again starts the newer version already unpacked, not the older one (from 0.3.1). The current folder stays until you delete it yourself to get the space back. The exe is not code-signed, so Windows SmartScreen may warn the first time.

## License and sharing a build

Read [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) before you share a build. It lists what Work Mate includes and under which license, and every build carries it, with the license texts, next to the exe. Work Mate's own code is under the MIT license (`LICENSE`). RARLAB's UnRAR license text is included in `licenses/`.

---

<p align="center"><sub>Built by Cole at <a href="https://coledonmedia.com">Cole Don Media</a> with Claude Code</sub></p>
