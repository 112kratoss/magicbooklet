# Gemini Omni 1.1 Flash — verified provider evidence (2026-10-08)

Captured from `https://docs.kie.ai/market/google/gemini-omni-flash-1-1.md` (OpenAPI body) and the
market page `https://kie.ai/gemini-omni-1-1-flash` (`pricingDesc`, read with
`scripts/ops/kie-evidence.mjs price gemini-omni-1-1-flash`). Credits are Kie credits 1:1
(1 credit = $0.005). Listed by Kie on 2026-08-28; first scanned 2026-09-11, prices unchanged on
2026-10-07 and 2026-10-08.

## Provider id

`google/gemini-omni-flash-1-1` — the sole entry of the `model` enum, for text, frames and
references alike. Endpoint `POST /api/v1/jobs/createTask`, the shared status and callback path.
The docs path and the id agree.

## Inputs

- `prompt` — required, up to 20,000 characters.
- `duration` — required, string enum `4`, `6`, `8`, `10`. "This parameter only takes effect when
  there is no video input. If video input is used, the output duration is determined by the
  model".
- `aspect_ratio` — `16:9`, `9:16`.
- `resolution` — `360p`, `720p`, `1080p`, `4k` (default `720p`).
- `image_urls` — array, "Maximum of 7 images", each ≤ 20 MB. "This field is mutually exclusive
  with the first-frame image (`first_frame_url`)".
- `first_frame_url` — "mutually exclusive with `image_urls`, `audio_ids`, `video_list`, and
  `character_ids`".
- `last_frame_url` — "cannot be used alone and must be provided together with the first-frame
  image".
- `video_list` — array of `{ url, start, ends }`: "Maximum of 1 item, occupying two image slots";
  each file ≤ 100 MB and ≤ 30 s, `ends - start` ≤ 10 s; mutually exclusive with the first frame.
- `audio_ids`, `character_ids` — ids from the `gemini-omni-audio` and `gemini-omni-character`
  helper endpoints, which carry no published price. Not offered.
- `seed` — integer; not sent.

Against `gemini-omni-video` (`docs/model-api-references/reference-audit-2026-09-04.md`): the same
prompt, image_urls, video_list, duration, aspect_ratio and resolution body, plus the frame pair
and the 360p tier.

**2026-10-20 re-check**: prices unchanged on both pages (with video input "360P/720P/1080P: 168
credits ($0.84) per generation", "4K: 252 credits ($1.26) per generation"; Gemini Omni Video
lists the same from 720P). Both specs cap the one clip at 30 s: Flash "the video duration must
not exceed `30s`" (lines 211-212 and 239 of the saved spec), Omni Video "no longer than `30s`"
(lines 176-177 and 203). The catalog offered the clip with no length cap; both models' reference
clip slot now carries `maxDurationSeconds: 30` with required duration metadata, and the server
measures the clip before a start and refuses a longer one.

**2026-12-16 re-check: edit runs.** Kie moved the model to per-second billing. Its whole
`pricingDesc` on `https://kie.ai/gemini-omni-1-1-flash` now reads "360P: 4 credits/s ($0.02) /
720P: 9 credits/s ($0.045) / 1080P: 10 credits/s ($0.05) / 4K: 22 credits/s ($0.11). Billed per
second of output. Text, image and first/last-frame requests are billed for the selected duration;
video editing is billed for the length of the input video at the same rates." The page's FAQ says
the same ("Video editing is billed on the input video length at the same rates"). The flat
168 / 252 "per generation" with a video input is gone from the page. Kie's public price table
(`POST https://api.kie.ai/client/v1/model-pricing/page`, the `google/gemini-omni-flash-1-1` rows, saved 2026-12-16) lists only the four
per-second rows, with no separate edit row. What the words settle and what they do not:

- **Billed**: the input clip's seconds × the resolution's rate. The output seconds are not added
  (unlike Kling's and Wan's reference-video pricing), and there is no minimum, cap or
  per-generation fee.
- **The words left open** which "length of the input video" Kie counts: the clip travels as a
  trim, `video_list: [{ url, start, ends }]`, with the file ≤ 30 s and `ends − start` ≤ 10 s, and
  the app sends `start: 0, ends: <the chosen duration>`. It could have been the trim
  (`ends − start`), the part of the trim the file covers, or the whole file.
- **One paid run settled it: the whole file.** On the owner's word (2026-12-16), one task
  sent the app's exact body: `resolution: 720p`,
  `aspect_ratio: 9:16`, `duration: "6"`, and `video_list: [{ start: 0, ends: 6 }]` on a
  12.00 s, 720×1280 clip (the LTX tea-stall clip already posted on `@magicbooklet`). It
  succeeded in 329 s. `recordInfo` gave `creditsConsumed: 108`, and the account balance fell by
  exactly 108 (the task id and both balance readings are kept in the work's archive record,
  outside this repository). That is 12 s × 9: the whole file, not the 6 s trim (54),
  and not the old flat 168.
- **What came back**: a 12.03 s, 720×1280 MP4 with the source's sound. The trimmed 0–6 s are
  restyled as the prompt asked, and 6–12 s are the source footage passed through. So `ends` picks
  which part is edited, but the output keeps the clip's full length, and the charge follows it.
- **Pricing that follows**: a run with a clip costs ceil(clip seconds × the resolution's rate),
  4 / 9 / 10 / 22 a second at 360p / 720p / 1080p / 4k. The chosen duration plays no part, and
  output seconds are not added on top. A run without a clip stays duration × rate. The clip is
  ≤ 30 s, so the most a clip run costs is 120 / 270 / 300 / 660.
- Not measured: how Kie rounds a fractional clip length (this file was exactly 12.00 s; Kie's
  `creditsConsumed` allows decimals). The app rounds the product up, as it does for Wan 3.0's and
  MiniMax's clip seconds.

Record, log, prompt and output: `archive/kie-omni-edit-pricing-2026-12-16/` (outside the repo).

The spec is unchanged since 2026-10-20 apart from that: `video_list` 1 item (two image slots),
file ≤ 100 MB and ≤ 30 s, `ends` greater than `start`, `ends − start` ≤ 10 s, and `duration`
"only takes effect when there is no video input".

## Price (`pricingDesc`, 2026-10-08, superseded 2026-12-16)

- 360P / 720P / 1080P: 4 s 63, 6 s 84, 8 s 105, 10 s 126 credits.
- 4K: 4 s 147, 6 s 168, 8 s 189, 10 s 210 credits.
- With a video input the price is flat, "per generation": 168 credits at 360P / 720P / 1080P,
  252 at 4K.

Identical to Gemini Omni Video's table, with 360p priced like 720p and 1080p. No promotional
qualifier.

## Shipped (2026-10-08)

- App id `gemini-omni-1.1-flash`, provider `gemini-omni`, on `video-v1`. Resolutions 360p, 720p,
  1080p, 4k; durations 4, 6, 8, 10; ratios 16:9 and 9:16.
- Inputs: 7 reference images, 1 reference clip (two of the seven slots), a start frame with an
  optional end frame. Frames and references are the catalog's either/or (`referenceMode`), which
  is the spec's mutual exclusion; a lone end frame is refused on the quote and the start path.
- Request body (`startVideoGeneration`): `prompt`, `duration` as a string, `aspect_ratio`,
  `resolution`; frames as `first_frame_url` / `last_frame_url`; otherwise `image_urls` when
  pictures are attached and `video_list: [{ url, start: 0, ends: <duration> }]` for a clip.
  `audio_ids`, `character_ids` and `seed` are never sent.
- Price: the table above (`gemini-omni-1.1-flash` in `getVideoCost` and
  `videoPricingExpression`); a run with a clip quotes the flat figure.
- Enhancer: alias of `gemini-omni-video` (same body and prompt grammar).

## Probes (2026-10-08)

The empty-input probe answered "This field is required" and no task. The exact text body
(`prompt`, `duration: "4"`, `aspect_ratio: 16:9`, `resolution: 360p`) ran once: task
`187a1ef3184d12f74fdb257fc0403d92` was accepted (`code 200`), ran for 64 s and ended in
`state: fail`, `failCode: 500`, `failMsg: "Internal Error, Please try again later."`, with
Kie's `param` echoing exactly that body. A schema problem answers `422` at creation, so this
reads as a provider-side failure. The same body ran again at 07:4x IST: task
`151e384fcf0b2bc134b11eb301c72360` succeeded in 34 s and delivered a 640×360, 4.0 s MP4 with an
AAC audio track from `tempfile.aiquickdraw.com` (`archive/kie-video-models-2026-10-08/`), so the
first failure was transient on Kie's side.
