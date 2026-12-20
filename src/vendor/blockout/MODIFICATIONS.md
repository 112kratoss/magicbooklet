# Modifications

This distribution is derived from Blockout by Sam Wasserman and retains the
original `LICENSE`, `NOTICE`, credits, and citation metadata.

Frozen upstream base: `6a85105101a0504e38c330b0caae010c957b2321`.

Portable desktop work added in 2026, contributed by
**Gumbii Digital** ([github.com/GumbiiDigital](https://github.com/GumbiiDigital)):

- Windows 11 x64 packaging with a per-user NSIS installer and native window chrome.
- Portable project-relative paths, Windows-safe filenames, and cross-platform UI labels.
- Shared platform configuration and FFmpeg discovery with deterministic asset checks.
- Versioned local-control discovery compatible with existing unversioned descriptors.
- Process-tree-aware export cancellation and cross-platform FFmpeg concat files.
- Windows/macOS/Linux CI, packaging provenance, third-party notices, and SBOM generation.

Downstream distributors should append their own branding and behavioral changes
to this file rather than replacing the original attribution.

Every upstream file changed by this port and capable of carrying comments has
a prominent first-lines notice pointing back to this manifest. The following
changed structured/generated files cannot accept comments without invalidating
their format, so this manifest is their file-level change notice:

- `package.json`
- `package-lock.json`
- `tsconfig.json`
- `tsconfig.node.json`

New binary and structured release artifacts are likewise identified here:
`build/icon.ico` and `ASSET_MANIFEST.json`. Patch inputs retain their exact
patch syntax and are documented by path under `third_party/ffmpeg/`.

A stable or commercial distribution remains gated on upstream/trademark
permission, platform code signing/notarization, a final FFmpeg/H.264
distribution review, and the ordinary complete third-party compliance review.

---

# Magic Booklet's changes

Everything above the line is upstream's `MODIFICATIONS.md`, byte for byte. This
section is ours, appended as that file asks of downstream distributors.

## Source

- Work: Blockout by Sam Wasserman (wassermanproductions.com), Apache-2.0.
- Repository: https://github.com/wassermanproductions/blockout
- Pinned commit: `3f2d0564fd575f70fc28e9bfaa7e94b05e3955d9`, taken on 2026-12-20.
- `LICENSE` and `NOTICE` in this folder are upstream's files, unchanged.

## Files taken

Twenty source files, at the paths they have upstream under `src/`:

- `engine/action-presets.ts`, `engine/assets.ts`, `engine/camera-moves.ts`,
  `engine/camera.ts`, `engine/choreography.ts`, `engine/easing.ts`,
  `engine/evaluate.ts`, `engine/gaits.ts`, `engine/ids.ts`, `engine/motions.ts`,
  `engine/path.ts`, `engine/profiles.ts`, `engine/prompt.ts`, `engine/random.ts`,
  `engine/rigs.ts`, `engine/schema.ts`, `engine/sequences.ts`,
  `engine/strings.ts`, `engine/types.ts`
- `shared/portable-paths.ts`, which `engine/schema.ts` imports

Nothing else of upstream is in this repository: not its interface, its desktop
shell, its control server, its build scripts or its other `src/shared` files.

## Files changed from the pin

Eighteen of the twenty files are byte-identical to the pinned commit. Two are
changed, and each says so in its first line:

- `engine/choreography.ts`: the sixteen removed presets (below) are no longer
  named in the dance move lists `DANCE_VOCAB` and `FREEZE_MOVES`, and the dance
  style `robot` is gone from `DanceStyle`, `DANCE_VOCAB`, the style check in
  `danceRoutine` and `choreoStyles('dance')`. A routine asked for that style is
  staged as `mixed`, which is what upstream already does for a style it does
  not know. Nothing else in the file differs.
- `engine/motions.ts`: sixteen dance presets removed, whole object literals
  and nothing else. The 178 presets that remain are unchanged and in
  upstream's order.

## Removed motion presets

Magic Booklet ships the motion library without the presets named after
well-known dances (the owner's decision, 2026-12-20). Upstream has 194 presets,
40 of them in the `dance` category. A preset was removed when its id or its
title is the proper name of one particular dance: doing "the X" means one
recognisable routine or signature move. Sixteen were:

| Preset id | Upstream title | Named after |
|---|---|---|
| `macarena` | Macarena | the Macarena, the dance to the song of that name |
| `moonwalk-lean` | Moonwalk Lean | the Moonwalk, the step Michael Jackson made famous |
| `floss-dance` | Floss Dance | the Floss, the viral dance of 2017 |
| `dab` | Dab | the Dab, the pose that spread from hip-hop in 2015 |
| `twist` | The Twist | the Twist, the dance craze of the early 1960s |
| `charleston` | Charleston | the Charleston, the dance of the 1920s |
| `c-walk` | C-Walk | the Crip Walk |
| `running-man` | Running Man | the Running Man |
| `robot` | Robot | the Robot |
| `robot-wave` | Robot Wave | the Robot |
| `vogue-pose-chain` | Vogue Pose Chain | Vogue, the ballroom dance style and the 1990 song |
| `vogue-frames` | Vogue Frames | Vogue |
| `sprinkler` | Sprinkler | the Sprinkler |
| `swim-dance` | Swim Dance | the Swim, a dance craze of the 1960s |
| `shopping-cart` | Shopping Cart | the Shopping Cart |
| `raise-the-roof` | Raise the Roof | Raise the Roof |

The 24 dance presets that stay are named in one of three other ways:

- by description: `groove-loop`, `arms-up-party`, `mosh-jump`, `slow-sway`,
  `headbang`, `freestyle-dance`, `body-roll`, `chest-pop`, `arm-wave`,
  `shoulder-bounce`, `hip-sway-groove`, `spin-freeze`, `clap-groove`,
  `slow-sway-partner`;
- by a genre and a description: `disco-point`, `hip-hop-bounce`, `salsa-step`,
  `breakdance-freeze`;
- by a step that dance classes teach under that name: `grapevine`, `two-step`,
  `shuffle-step`, `top-rock`, `kick-ball-change`, `jazz-square`.

`src/__tests__/layout-engine-removed-presets.test.ts` keeps the sixteen out by
id and by title.

## Tests ported

Upstream's twelve engine-only unit test files live in `src/__tests__/`, flat, as
this repository keeps its tests. Each carries a first-lines notice. They differ
from upstream in three ways only: that notice, a line selecting the `node` test
environment upstream ran them under, and the engine import paths (`@engine/*`
became `@/vendor/blockout/engine/*`).

| Upstream `tests/unit/` | Here, `src/__tests__/` |
|---|---|
| `action-presets.test.ts` | `layout-engine-action-presets.test.ts` |
| `audit-fixes.test.ts` | `layout-engine-audit-fixes.test.ts` |
| `camera-moves.test.ts` | `layout-engine-camera-moves.test.ts` |
| `camera.test.ts` | `layout-engine-camera.test.ts` |
| `choreography.test.ts` | `layout-engine-choreography.test.ts` |
| `engine.test.ts` | `layout-engine-primitives.test.ts` |
| `evaluate.test.ts` | `layout-engine-evaluate.test.ts` |
| `round3.test.ts` | `layout-engine-round3.test.ts` |
| `round4.test.ts` | `layout-engine-round4.test.ts` |
| `schema.test.ts` | `layout-engine-schema.test.ts` |
| `sequences.test.ts` | `layout-engine-sequences.test.ts` |
| `tracking.test.ts` | `layout-engine-tracking.test.ts` |

Not ported: `platform-portability.test.ts` (desktop paths and FFmpeg) and
`sbom-utils.test.ts` (a build script), which test code that was not taken.

## Code adapted from upstream outside this folder

Two of Magic Booklet's own modules re-implement logic of upstream's editor,
which was not taken as files. They are Magic Booklet's code, written against
this folder's engine, and each says in its header what it follows:

- `src/lib/layout-ops.ts`: applying a camera move, a motion or an action preset
  and staging a routine follow what `applyCameraMove`
  (`src/renderer/viewport/SceneManager.ts`) and `spawnChoreography`,
  `choreographEntities`, `applyMotionToEntities` and `applyActionToEntities`
  (`src/renderer/store.ts`) do with the engine's generators. Changed: the
  subject is named by id where the editor took the selection, and ids and
  seeds are given or derived where the editor drew them at random.
- `src/lib/layout-camera-framing.ts`: the two-shot, over-the-shoulder and
  top-down framing rules follow `applyFraming`
  (`src/renderer/viewport/SceneManager.ts`), as plain maths with no three.js.

## How a change to this folder is made

`PINS.json` records, for every file here, its SHA-256 and git blob id at the
pinned commit and its SHA-256 now. `src/__tests__/layout-engine-vendor-pins.test.ts`
fails when a file's bytes stop matching its pin, when a file is added or removed
without its pin, when a changed file is missing from "Files changed from the
pin" above or lacks its first-lines notice, and when `LICENSE`, `NOTICE` or
upstream's part of this file change at all. So a change here has four parts:

1. the edit;
2. a first-lines notice in the edited file: `Modified by Magic Booklet in <year>; see MODIFICATIONS.md.`
   (the notices upstream's contributors left stay where they are);
3. the file's path and what changed, under "Files changed from the pin";
4. the file's new SHA-256 in `PINS.json`.
