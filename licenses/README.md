The app includes the Draco (Google) decoder and Basis Universal (Binomial) transcoder distributed with Three.js. Both are licensed under the Apache License 2.0, reproduced in this directory.

- [Draco](https://github.com/google/draco)
- [Basis Universal](https://github.com/BinomialLLC/basis_universal)

Every npm package that goes into the app keeps its own license text. `npm run build` writes them to `dist/licenses/`, with an `INDEX.txt` that lists each package, its version and its license, and a built copy has them in `licenses/npm/` next to the exe. [THIRD-PARTY-NOTICES.md](../THIRD-PARTY-NOTICES.md) lists everything that is included and what is not.
