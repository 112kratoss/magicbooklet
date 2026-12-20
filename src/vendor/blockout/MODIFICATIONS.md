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

None. Every file listed above is byte-identical to the pinned commit.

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
