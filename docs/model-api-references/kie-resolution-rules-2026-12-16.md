# Kie per-resolution rules — Grok Imagine Video 1080p and GPT Image 2's shapes (2026-12-16)

The two options the 2026-12-16 sync left out because each needed a rule first
(`kie-sync-2026-12-16.md`, "Left out"). Re-read on 2026-12-16 from Kie's docs (OpenAPI bodies) and
market pages (`scripts/ops/kie-evidence.mjs spec|price`). No task was created on Kie: nothing here
was run.

| Page | sha256 of the saved body |
|---|---|
| `https://docs.kie.ai/market/grok-imagine/text-to-video.md` | `7301b4e5e5f994a676ed323b7a276f375320b40563a832298503ba6dd60a64a4` |
| `https://docs.kie.ai/market/grok-imagine/image-to-video.md` | `72e91bfca361717ed501ee9c1fb0d0015f9446376f8101b0dfc2bd506d278a1d` |
| `https://docs.kie.ai/market/grok-imagine/1-5-preview.md` | `fabcd764e29f047ba1a205de3acfd2fb6a4174b4ae3f5f02ce39f8772c6106a1` |
| `https://docs.kie.ai/market/gpt/gpt-image-2-text-to-image.md` | `6ad78ebfd4e6a14519dadc62abdfb487767fbaa924ee89526e989f824828d466` |
| `https://docs.kie.ai/market/gpt/gpt-image-2-image-to-image.md` | `3e6ab75a3d7306fc335b47f394378198b163cb0ca33d771b1fe1e2e2a0798d56` |

The GPT Image 2 pages live under `market/gpt/`, not `market/gpt-image-2/` (that path answers 404);
`https://docs.kie.ai/llms.txt` lists them.

## Grok Imagine Video (`grok-imagine/text-to-video`, `grok-imagine/image-to-video`)

- `resolution`: `480p`, `720p`, `1080p`.
- `image_urls` (image-to-video): `maxItems: 7`, and "Only one is supported when the resolution is
  1080p."
- Price, both ids (`price grok-imagine`): "480p Output: 2.4 credits / sec • 720p Output: 4.5
  credits / sec • 1080p Output: 8 credits / sec". The page's only qualifier is the top-up bonus
  ("High-tier top-ups (+10% bonus)"), not a discount on these rates.

The app sends the start frame in `image_urls` too (frames mode: the start frame alone; references
mode: the pictures alone), so at 1080p the run takes one picture in either mode.

## Grok Imagine Video 1.5 (`grok-imagine-video-1-5-preview`)

- `resolution`: `480p`, `720p`, `1080p` (default `480p`).
- `image_urls`: `maxItems: 1`, "Supports multi-file upload, up to 1 file.Only one is supported
  when the resolution is 1080p." The 1-file cap is still not what Kie runs at 480p and 720p (seven
  pictures taken in paid runs, `kie-catalog-inputs-2026-10-29.md`); the 1080p sentence is the
  rule this change follows.
- `first_frame_url` and `last_frame_url` are fields of their own, not `image_urls`: "Can be passed
  together with image_urls, or sent on its own".
- Price (`price grok-imagine-video-1.5`): "480p: 2.4 credits per second …, 720p: 4.5 …, 1080p: 8
  credits per second (≈ $0.04)".

**Superseded by Kie's own answer, 2026-12-18.** Paid runs at 1080p (record:
`UGC copy/archive/kie-rules-2026-12-16/`) were refused for a picture beside a start frame and for a
start frame with an end frame, both with: "1080p is only supported for text-to-video or a single
image used as the first frame". Neither run was charged. So Video 1.5 at 1080p takes text or a start
frame alone, with no picture (`image_urls`) and no end frame (`last_frame_url`). The page's "only one
[picture]" does not hold for this id. The app holds 1.5 to that with two caps of 0 at 1080p: pictures
in references mode, and the end frame. The older id's cap stays one picture, which a paid run took
(G1, 6 s, charged 48). Both caps name the mode their slot lives in, as Wan 2.7's does, because
workflows and templates quote by kind and count a frames run's frames as pictures there. The server
also refuses these runs before any hold, for routes that quote without the input counts
(`src/lib/generation-services.ts`).

## GPT Image 2 (`gpt-image-2-text-to-image`, `gpt-image-2-image-to-image`)

Both pages, the same words:

- `aspect_ratio` enum: `auto`, `1:1`, `3:2`, `2:3`, `4:3`, `3:4`, `5:4`, `4:5`, `16:9`, `9:16`,
  `2:1`, `1:2`, `3:1`, `1:3`, `21:9`, `9:21`. "Note: for 2K resolution, the following aspect
  ratios are not supported: 5:4, 4:5, 3:1, 1:3, and 9:21. for 4K resolution, the following
  aspect ratios are not supported: 3:1, 1:3, and 9:21."
- `resolution`: "Output resolution: 1K, 2K or 4K. Set this field explicitly. 2K does not support
  5:4, 4:5, 3:1, 1:3 or 9:21; 4K does not support 3:1, 1:3 or 9:21."
- `input_urls` (image-to-image): `maxItems: 16`, as before.
- Price unchanged (`price gpt-image-2`): "billed per image: 6 credits (about $0.03) for 1K, 10
  credits (about $0.05) for 2K, and 16 credits (about $0.08) for 4K." The page also carries a
  second "now just" line of 3 / 5 / 8 that nothing else on it backs; the catalog keeps 6 / 10 / 16,
  the full prices, and this change touches no price of GPT Image 2.

Against what the app shipped (`reference-audit-2026-09-04.md`, from the September pages, which
ruled 5:4 and 4:5 out at 2K and 4K alike): 5:4 and 4:5 now render at 4K but still not at 2K, and
the five new shapes are offered.

The April pages' two other rules, "Images with a 1:1 aspect ratio cannot be converted to 4K" and
"auto … will only be converted to 1K … otherwise, the task will fail to create", are no longer on
the pages, and nothing on them says the opposite. The app keeps both (auto at 1K, 1:1 at 1K or 2K)
until a paid run shows Kie takes more.

## What the app offers (from this change)

| Model | Shape or setting | Offered |
|---|---|---|
| Grok Imagine Video | `1080p` | 8 credits a second; one picture |
| Grok Imagine Video 1.5 | `1080p` | 8 credits a second; text or a start frame alone |
| GPT Image 2 | `auto` | 1K |
| GPT Image 2 | `1:1` | 1K, 2K |
| GPT Image 2 | `5:4`, `4:5` | 1K, 4K |
| GPT Image 2 | `3:1`, `1:3`, `9:21` | 1K |
| GPT Image 2 | `2:1`, `1:2` and the other shapes | 1K, 2K, 4K |

## Paid runs (2026-12-18)

GPT Image 2 at `5:4` 4K and `2:1` 4K: both rendered, charged 16 each (our quote 16). Grok Imagine
Video at 1080p with one picture: rendered, charged 48 (our quote 48). Grok Imagine Video 1.5 at 1080p
with a picture and a start frame, and with a start and end frame: both refused, as above. Retest the
same day, Video 1.5 at 1080p with a start frame alone: rendered 1664×1248, charged 64 (our quote 64).
