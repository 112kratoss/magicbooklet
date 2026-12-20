# Third-party notices

Code written by other people that is kept inside this repository's source tree, with its licence and the credit it asks for. Packages installed from npm are not listed here: they carry their own licence files in `node_modules`.

## Blockout by Sam Wasserman

The layout engine in `src/vendor/blockout/` is based on **Blockout by Sam Wasserman (wassermanproductions.com)**, used under the Apache License 2.0.

- **Upstream:** https://github.com/wassermanproductions/blockout
- **Taken at:** commit `3f2d0564fd575f70fc28e9bfaa7e94b05e3955d9`, on 2026-12-20.
- **What was taken:** the engine only. The 19 files of upstream's `src/engine/` (the scene document, the evaluator that says where everything is at a given time, the camera and lens maths, the camera-move, motion, routine and action-path presets) and the one helper they import, `src/shared/portable-paths.ts`. Upstream's twelve engine unit test files were ported into `src/__tests__/layout-engine-*.test.ts`.
- **What was left out of what was taken:** 16 motion presets named after well-known dances (the Macarena, the Floss, the Moonwalk and the like), and the one dance style built on them. `MODIFICATIONS.md` lists each.
- **What was not taken:** its interface, its desktop shell, its control server, its build scripts, its name and its logo.
- **Licence:** [`src/vendor/blockout/LICENSE`](../src/vendor/blockout/LICENSE), the Apache License 2.0, unchanged.
- **Notice:** [`src/vendor/blockout/NOTICE`](../src/vendor/blockout/NOTICE), unchanged. It reads:

  > Blockout — a previs tool for AI-native filmmaking
  > Copyright 2026 Sam Wasserman
  > https://wassermanproductions.com · https://wasserman.ai
  >
  > This product was created by Sam Wasserman. If you use, fork, or
  > redistribute this software or derivative works, you must retain this
  > NOTICE file and credit "Sam Wasserman (wassermanproductions.com)" in
  > your documentation and any about/credits surface, per Section 4(d) of
  > the Apache License 2.0.

- **Code that follows upstream's without being its files:** `src/lib/layout-ops.ts` and `src/lib/layout-camera-framing.ts` re-implement what upstream's editor does with the engine's generators and its framing rules (its `store.ts` and `SceneManager.ts`), as code of our own with the editor's selection, three.js and randomness taken out. Each says so in its header, and `MODIFICATIONS.md` lists the functions.
- **Changes:** [`src/vendor/blockout/MODIFICATIONS.md`](../src/vendor/blockout/MODIFICATIONS.md) keeps upstream's own change record and lists every file Magic Booklet changed. Each changed file says so in its first lines.
- **How the copy is held to upstream:** `src/vendor/blockout/PINS.json` records each file's SHA-256 and git blob id at the pinned commit and its SHA-256 now. `src/__tests__/layout-engine-vendor-pins.test.ts` fails on an edit that does not update the pin, the file's notice and `MODIFICATIONS.md` together, and `src/__tests__/layout-engine-purity.test.ts` fails if the engine starts to import anything but its own files or to name a browser, Node or three.js global.

"Blockout" is its author's name for his work. Magic Booklet's interface and marketing do not use it; this credit is where it appears.
