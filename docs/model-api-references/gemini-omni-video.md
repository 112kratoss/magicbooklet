# Gemini Omni Video — verified provider evidence (2026-12-16)

Captured from `https://docs.kie.ai/market/gemini-omni-video.md` (OpenAPI body) and the market page
`https://kie.ai/gemini-omni` (`pricingDesc`). Credits are Kie credits 1:1 (1 credit = $0.005).
The earlier record of this model is the 2026-09-04 reference audit
(`reference-audit-2026-09-04.md`) and the 2026-10-20 re-check in `gemini-omni-1-1-flash.md`,
which covers both models.

## Provider id

`gemini-omni-video`, on `POST /api/v1/jobs/createTask` with the shared status and callback path.
The market page's slug is `gemini-omni`, not the model id.

## Inputs (spec read 2026-12-16)

- `prompt`, `duration` (string enum `4`, `6`, `8`, `10`), `aspect_ratio`, `resolution` (`720p`,
  `1080p`, `4k`), `image_urls`.
- `video_list` — 1 item of `{ url, start, ends }`: the file "not larger than `100MB` and no longer
  than `30s`", `ends` greater than `start`, and "The difference between the end time and the start
  time must not exceed `10s`". The app sends `start: 0, ends: <the chosen duration>`.
- `duration` takes effect only without a video; with one, the model sets the output length.
- `audio_ids`, `character_ids` (helper endpoints with no published price) and `seed` are not sent.

## Price (`pricingDesc`, 2026-12-16)

"720P: 9 credits/s ($0.045) / 1080P: 10 credits/s ($0.05) / 4K: 22 credits/s ($0.11). Billed per
second of output. Text and image requests are billed for the selected duration; video editing is
billed for the length of the input video at the same rates." The page's FAQ: "Video editing is
billed on the input video length at the same rates". Kie's public price table
(`POST https://api.kie.ai/client/v1/model-pricing/page`, saved 2026-12-16) lists three
`gemini-omni-video, video` rows, 22 / 10 / 9 credits per second, and no separate edit row. The
flat 168 / 252 "per generation" for a run with a clip, recorded on 2026-10-20, is gone.

- **No clip**: duration × rate, shipped in release `kie-sync-20261216` (720p 36 / 54 / 72 / 90,
  1080p 40 / 60 / 80 / 100, 4k 88 / 132 / 176 / 220).
- **With a clip**: the input clip's seconds × the same rate. Output seconds are not added, and no
  minimum, cap or per-generation fee is stated.
- **Which length**: the whole file. The words leave open whether "the length of the input video"
  means the trim (`ends − start`) or the file. A paid Gemini Omni 1.1 Flash edit on 2026-12-16
  (`gemini-omni-1-1-flash.md`) sent a 12 s clip with a 6 s trim. It was charged 108 = 12 × 9,
  and it returned the full 12 s with only the trimmed part edited. That run was on 1.1 Flash, the
  one paid run the owner approved. This model's page uses the same sentence, and its spec takes
  the same trim, so this model is priced the same way: ceil(clip seconds × 9 / 10 / 22) with a
  clip, at most 270 / 300 / 660 for the 30 s cap. That is an inference from identical wording;
  no Gemini Omni Video edit task has been billed and read.
