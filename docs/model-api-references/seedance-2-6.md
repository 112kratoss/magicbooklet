# Seedance 2.6 and Seedance 2.5 Flash — verified provider evidence (2026-12-21)

Captured on 2026-12-21 from `https://docs.kie.ai/market/bytedance/seedance-2-6.md` and
`https://docs.kie.ai/market/bytedance/seedance-2-5-flash.md` (OpenAPI bodies) and the market pages
`https://kie.ai/seedance-2-6` and `https://kie.ai/seedance-2-5-flash`. Raw copies:
`UGC copy/archive/seedance-2-6-2026-12-21/evidence/` (`full_seedance-2-6.md`,
`full_seedance-2-5-flash.md`, `pricing-2026-12-21.txt`, `slugs-1221.txt`). Both pages joined Kie's
sitemap after the 2026-12-19 scan. Maker: ByteDance, already named by the app (Seedance 2, 2.5).

## Provider ids

| App id | `model` enum | `required` in `input` |
| --- | --- | --- |
| `seedance-2-6` | `bytedance/seedance-2-6` | none |
| `seedance-2-5-flash` | `bytedance/seedance-2-5-flash` | none |

One id each for text, frames and references, as Seedance 2.5. Neither spec lists a required input
field, so the runbook's `input: {}` probe could start a paid task. The probe sent instead a
resolution outside each enum, which Kie's schema check refuses before any task
(`kie-zero-cost-probes`), on 2026-12-21:

```
bytedance/seedance-2-6 {"prompt":"probe","resolution":"480p"} -> 200 422 resolution is not within the range of allowed options
bytedance/seedance-2-5-flash {"prompt":"probe","resolution":"1080p"} -> 200 422 resolution is not within the range of allowed options
bytedance/seedance-2-7 {"prompt":"probe","resolution":"480p"} -> 200 422 The model name you specified is not supported. ...
```

Both ids are live, the control id is unknown, and no task was created.

## Inputs

Both bodies are Seedance 2.5's field for field (`prompt`, `first_frame_url`, `last_frame_url`,
`reference_image_urls`, `reference_video_urls`, `reference_audio_urls`,
`omni_reference_task_type`, `return_last_frame`, `generate_audio`, `resolution`, `aspect_ratio`,
`duration`, `output_format`, `web_search`, `nsfw_checker`). The differences from 2.5:

| | Seedance 2.5 | Seedance 2.6 | Seedance 2.5 Flash |
| --- | --- | --- | --- |
| `resolution` | 480p, 720p, 1080p, 4k | 720p, 1080p, 4k (default 720p) | 480p, 720p |
| `draft` | yes | no | no |
| `reference_image_urls` `maxItems` | 30 | 30 (2-6:184-207) | 10 (2-5-flash:187-211) |
| `reference_video_urls` `maxItems` | 10 | 10 | 5 |
| `reference_audio_urls` `maxItems` | 10 | 10 | 5 |
| Track formats | wav, mp3, aac, ogg | wav, mp3, aac, ogg (2-6:243) | wav, mp3 (2-5-flash:258) |
| Frames and `aspect_ratio` | any ratio | any ratio | "First-frame and first-and-last-frame requests only support `adaptive`" (2-5-flash:376-378) |
| Reference clips | mp4, mov, mkv; 480p or 720p, 409,600–927,408 pixels | mp4, mov, mkv; no resolution or pixel rule | mp4, mov; 480p or 720p, 409,600–927,408 pixels; 24–60 fps; 200 MB (2-5-flash:213-243) |

Common to all three:

- `prompt` — `maxLength: 20480`, no minimum (2-6:160, 2-5-flash:162).
- Frames and references are mutually exclusive; `last_frame_url` only with `first_frame_url`.
- Each picture "less than 30 MB", (0.4, 2.5) aspect, 300–6000 px a side (2-6:201,
  2-5-flash:205).
- Each clip and track 2–30 s, 30 s of each kind in total (2-6:226, :247; 2-5-flash:238, :262).
- `aspect_ratio` — `1:1`, `4:3`, `3:4`, `16:9`, `9:16`, `21:9`, `adaptive` (default `adaptive`).
- `duration` — integer 4–30, default 5; `-1` lets the model choose, billed on what it makes.
- `generate_audio` — default `true`.
- 2.6 and Flash also take a prompt with reference audio alone, no picture or clip.

## Price (`kie.ai/<slug>`, 2026-12-21), credits per second

```
seedance-2-6
720P: 40.5 credits/s ($0.2025/s, with video) | 66.5 credits/s ($0.3325/s, no video)
1080P: 100.5 credits/s ($0.5025/s, with video) | 167.5 credits/s ($0.8375/s, no video)
4K: 165.5 credits/s ($0.8275/s, with video) | 267 credits/s ($1.335/s, no video)
seedance-2-5-flash
480P: 11.5 credits/s ($0.0575/s, with video) | 18.5 credits/s ($0.0925/s, no video)
720P: 25.5 credits/s ($0.1275/s, with video) | 41 credits/s ($0.205/s, no video)
```

No "limited-time" or "% off" wording on either page (their `priceInfoJson` discount is empty). The
spec's billing note is 2.5's: "With reference video(s), billing uses a lower per-second price ×
(total reference-video duration + output duration); reference images and reference audio do not
add billable seconds."

| App id | Resolution | No clip (credits/s) | With a clip (credits/s, × clip + output seconds) |
| --- | --- | --- | --- |
| `seedance-2-6` | 720p | 66.5 | 40.5 |
| `seedance-2-6` | 1080p | 167.5 | 100.5 |
| `seedance-2-6` | 4k | 267 | 165.5 |
| `seedance-2-5-flash` | 480p | 18.5 | 11.5 |
| `seedance-2-5-flash` | 720p | 41 | 25.5 |

A run's total rounds up to whole credits: 2.6 at 720p for 5 s is 333 credits, Flash at 480p for
5 s is 93.

## Shipped (2026-12-21)

- App ids `seedance-2-6` and `seedance-2-5-flash`, provider `seedance`, in the Seedance 2 family
  (`isSeedance2VideoModelId`): 2.5's request body, prepared assets, reference pricing and caps.
- 2.6: 720p, 1080p, 4k; 30 pictures, 10 clips, 10 tracks. Flash: 480p, 720p; 10 pictures and 5
  tracks; a frames run is sent `aspect_ratio: adaptive`.
- Flash is offered **no reference clip** (review of PR 1138, 2026-12-21): Kie takes its clips at
  480p or 720p only, and nothing measures a clip's size before the hold, so a phone's 1080p clip
  would hold credits, fail at Kie and be refunded. A clip slot returns once the start checks a
  clip's size or scales it to 720p. Seedance 2.5's spec states the same clip rule and the app
  does not check it either (unchanged here).
- **Rollout order:** merge, then the app OTA that carries `isSeedance2VideoModelId` with the two
  ids, then publish the release. An app without that OTA never offers to prepare a Seedance asset
  for these ids, so a real person's picture or clip goes as a plain link and Kie refuses it after
  the hold (refunded). Prices and ordinary references are right either way.
- 4–30 s, default 5; the six fixed ratios (not `adaptive` as a choice); Sound on or off. Not
  offered: `duration: -1` (cannot be priced before the run), `omni_reference_task_type`, draft.
- Enhance aliases both to Seedance 2.5's playbook (same body, same ByteDance prompt guide).
