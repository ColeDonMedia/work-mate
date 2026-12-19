# Third-party notices

Work Mate includes the software below. Each part keeps its own license. This file says what is included, under which license, and where the full text is.

## Where to find the full texts

| In | Folder |
| --- | --- |
| A built copy (the folder with `WorkMate.exe`) | `licenses/` next to the exe, and `LICENSE` and `LICENSES.chromium.html` for Electron and Chromium |
| The source | `licenses/` for the two Apache decoders, and `dist/licenses/` (made by `npm run build`) for every npm package |

`licenses/npm/INDEX.txt` in a built copy (`dist/licenses/INDEX.txt` in the source) lists every npm package with its version, license and text file. The build stops if a package that goes into the app has no license file, so that list cannot fall behind.

## What is included

| Software | Used for | License |
| --- | --- | --- |
| [Electron](https://www.electronjs.org/) and Chromium | The app shell and web engine | MIT for Electron; Chromium's many licenses are in `LICENSES.chromium.html` |
| [three.js](https://threejs.org/) | 3D drawing | MIT |
| [@pixiv/three-vrm](https://github.com/pixiv/three-vrm) and three-vrm-animation | VRM models and `.vrma` animations | MIT |
| [PixiJS](https://pixijs.com/) 6, its `@pixi/*` parts and `@pixi/unsafe-eval` | 2D drawing for Live2D | MIT |
| [pixi-live2d-display](https://github.com/guansss/pixi-live2d-display) | Live2D models in PixiJS | MIT |
| Small helper packages that PixiJS and three.js pull in (for example `earcut`, `qs`, `url`) | Internal use | MIT, ISC or BSD-3-Clause, as listed in `INDEX.txt` |
| [Draco](https://github.com/google/draco) decoder | Compressed glTF geometry | Apache-2.0 (`licenses/Apache-2.0.txt`) |
| [Basis Universal](https://github.com/BinomialLLC/basis_universal) transcoder | Compressed glTF textures | Apache-2.0 (`licenses/Apache-2.0.txt`) |
| [fflate](https://github.com/101arrowz/fflate) | Opening zip files | MIT |
| [node-unrar-js](https://github.com/YuJianrong/node-unrar.js) | Opening rar files | MIT |
| UnRAR, by Alexander Roshal (RARLAB), inside node-unrar-js | Reading rar files | RARLAB's UnRAR license, see below |

## UnRAR

node-unrar-js is MIT licensed, but the file `unrar.wasm` inside it is RARLAB's UnRAR code compiled to WebAssembly, and that code has its own license from RARLAB. Our summary, which is not the license itself: RARLAB owns UnRAR; the code may be used in other software to read RAR archives, free of charge; it may not be used to build a RAR compressor; and it comes with no warranty. Work Mate only reads (extracts) rar files and never creates them.

The text that governs is RARLAB's `license.txt`, taken from its UnRAR 7.3.2 source download (rarlab.com/rar/unrarsrc-7.3.2.tar.gz). It is included unchanged as `licenses/UnRAR-license.txt` and travels with every build.

## Not included

- **Live2D Cubism Core** (`live2dcubismcore.min.js`) is not in Work Mate. You get it from Live2D yourself (the **Get Cubism Core** button opens their download page) and choose the file. Live2D's own license covers that file.
- **Your models, animations and music** keep the license their authors gave them. Work Mate does not grant any rights to them. **About this model...** in the right-click menu shows what a VRM file says about its author and what it allows.
- **Shapeweld motion clips.** The 12 `.vrma` clips in `motions/` are from the [Shapeweld motion library](https://shapeweld.com/tools/vrm-animations) and are for the owner's personal copy only. Shapeweld's terms have not been checked for sharing, so a share build leaves them out (`npm run package:win`; `npm run package:win:personal` keeps them).

## Work Mate's own code

Work Mate's own code is under the MIT license (see `LICENSE`). That covers the files written for this project only. It does not cover the third-party packages listed above, the Shapeweld clips, or any model you load, which keep their own terms.
