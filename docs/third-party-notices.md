# Third-party notices

Code written by other people that is kept inside this repository's source tree, with its licence and the credit it asks for. Packages installed from npm are not listed here, since they carry their own licence files in `node_modules`, with one exception at the end: Mediabunny, whose licence is not one of the permissive ones the rest carry.

## Blockout by Sam Wasserman

The layout engine and the 3D viewport in `src/vendor/blockout/` are based on **Blockout by Sam Wasserman (wassermanproductions.com)**, used under the Apache License 2.0.

- **Upstream:** https://github.com/wassermanproductions/blockout
- **Taken at:** commit `3f2d0564fd575f70fc28e9bfaa7e94b05e3955d9`, on 2026-12-20.
- **What was taken:** the engine and the viewport. The 19 files of upstream's `src/engine/` (the scene document, the evaluator that says where everything is at a given time, the camera and lens maths, the camera-move, motion, routine and action-path presets) and the one helper they import, `src/shared/portable-paths.ts`. Upstream's twelve engine unit test files were ported into `src/__tests__/layout-engine-*.test.ts`. And the two files of its three.js viewport, `src/renderer/viewport/SceneManager.ts` (the class that draws a scene and plays a shot) and `builders.ts` (the code that builds every asset's grey-box geometry), here under `viewport/`.
- **What was left out of what was taken:** 16 motion presets named after well-known dances (the Macarena, the Floss, the Moonwalk and the like), and the one dance style built on them. `MODIFICATIONS.md` lists each.
- **What was changed in the viewport:** it is driven by a host and never writes the document, its desktop-editor features are removed (scans, custom models, hand recording), and four defects are fixed. `MODIFICATIONS.md`, "The viewport", lists each.
- **What was not taken:** its panels, styles and other interface code, its exporter, its desktop shell, its control server, its build scripts, its name and its logo.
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

- **Upstream's code outside its files:** `src/lib/layout-scene-pose.ts` holds lines of upstream's `SceneManager.ts` (`applyTime`: posing the stand-ins, attached ones riding their parent, aiming the shot's camera), moved out of the copy above and made into functions. They stay under the Apache License 2.0. Its header says so, and `MODIFICATIONS.md` lists what was changed.
- **Code that follows upstream's without being its files:** `src/lib/layout-ops.ts` and `src/lib/layout-camera-framing.ts` re-implement what upstream's editor does with the engine's generators and its framing rules (its `store.ts` and `SceneManager.ts`), as code of our own with the editor's selection, three.js and randomness taken out. Each says so in its header, and `MODIFICATIONS.md` lists the functions.
- **Changes:** [`src/vendor/blockout/MODIFICATIONS.md`](../src/vendor/blockout/MODIFICATIONS.md) keeps upstream's own change record and lists every file Magic Booklet changed. Each changed file says so in its first lines.
- **How the copy is held to upstream:** `src/vendor/blockout/PINS.json` records each file's SHA-256 and git blob id at the pinned commit and its SHA-256 now. `src/__tests__/layout-engine-vendor-pins.test.ts` fails on an edit that does not update the pin, the file's notice and `MODIFICATIONS.md` together, and `src/__tests__/layout-engine-purity.test.ts` fails if the engine starts to import anything but its own files or to name a browser, Node or three.js global.

"Blockout" is its author's name for his work. Magic Booklet's interface and marketing do not use it. It appears in this credit and in the one the licence asks for inside the product: Layout Studio's Help, under Credits (`src/lib/layout-studio-words.ts`, held there by `layout-studio-words.test.ts`).

## Mediabunny (Layout Studio's clip file)

- **What:** the `mediabunny` npm package, pinned at `1.66.8`, by Vanilagy (https://mediabunny.dev, https://github.com/Vanilagy/mediabunny). Layout Studio uses it to write the layout clip: it takes the frames the browser's own H.264 encoder makes and writes them into an MP4.
- **How it is used:** unmodified, as a dependency. No file of it is copied into this repository or changed. It is imported by one file, `src/lib/layout-export.ts`, which is fetched only when a clip is made (`src/__tests__/layout-studio-lazy-boundary.test.ts`).
- **Licence:** the Mozilla Public License 2.0 (`node_modules/mediabunny/LICENSE`). Its source is public at the address above. A change to one of its files, if one is ever made, would have to be published under the same licence; code of ours that only imports it is not covered.

