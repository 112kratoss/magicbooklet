# Seedance 2.6 Flash — verified provider evidence (2026-12-24)

Captured on 2026-12-24 from `https://docs.kie.ai/market/bytedance/seedance-2-6-flash.md` (OpenAPI
body) and the market page `https://kie.ai/seedance-2-6-flash` (`pricingDesc`). Raw copies:
`UGC copy/archive/kie-models-2026-12-24/evidence/` (`full_bytedance_seedance-2-6-flash.md`,
`pricingDesc-2026-12-24.txt`, `probe-2026-12-24.txt`, `slugs-2026-12-24.txt`). The page joined Kie's
sitemap after the 2026-12-21 scan. Maker: ByteDance, already named by the app. Line numbers are
the captured file's.

Not to be confused with Seedance 2.5 Flash, or with the catalog release
`seedance-2-6-flash-20261221`, which added Seedance 2.6 and Seedance **2.5** Flash
([seedance-2-6.md](seedance-2-6.md)).

## Provider id

| App id | `model` enum | `required` in `input` |
| --- | --- | --- |
| `seedance-2-6-flash` | `bytedance/seedance-2-6-flash` | none |

One id for text, frames and references. The spec lists no required input field, so the runbook's
`input: {}` probe could start a paid task. The probes sent values no model accepts instead, which
Kie's schema check refuses before any task, on 2026-12-24:

```
bytedance/seedance-2-6-flash {"prompt":"probe","resolution":"none","aspect_ratio":"none","duration":999} -> 200 422 resolution is not within the range of allowed options
bytedance/seedance-2-6-flash {"prompt":"probe","resolution":"720p","aspect_ratio":"none","duration":999} -> 200 422 aspect_ratio is not within the range of allowed options
not-a-model/xyz {} -> 200 422 The model name you specified is not supported. ...
```

The id is live and no task was created (Kie's balance read 543.78 before and after).

## Inputs

The body is Seedance 2.6's field for field. A line-by-line diff of the two `input` schemas on
2026-12-24 differs only in these:

| | Seedance 2.6 | Seedance 2.6 Flash |
| --- | --- | --- |
| `resolution` | 720p, 1080p, 4k | 720p, 1080p (default 720p) |
| `reference_image_urls` `maxItems` | 30 | 10 (:206) |
| `reference_video_urls` `maxItems` | 10 | 5 (:233) |
| `reference_audio_urls` `maxItems` | 10 | 5 (:257) |

The rest, as Seedance 2.6's:

- `prompt` — `maxLength: 20480`, no minimum (:160).
- `first_frame_url`, `last_frame_url` (only with the first), mutually exclusive with references.
  No rule ties a frames run to `adaptive`, which Seedance 2.5 Flash has.
- Each picture jpeg, png or webp, "less than 30 MB" (:201), (0.4, 2.5) aspect, 300–6000 px a side.
- Each clip mp4, mov or mkv (:220), at most 200 MB, 24–60 fps, 2–30 s (:226), 30 s in total. No
  resolution or pixel rule, which is why this Flash takes clips where 2.5 Flash is offered none.
- Each track wav, mp3, aac or ogg (:245), at most 15 MB, 2–30 s (:249), 30 s in total. A prompt
  with reference audio alone is allowed.
- `aspect_ratio` — `1:1`, `4:3`, `3:4`, `16:9`, `9:16`, `21:9`, `adaptive` (default `adaptive`).
- `duration` — integer 4–30, default 5; `-1` lets the model choose, billed on what it makes (:387).
- `generate_audio` — default `true`. `return_last_frame` — default `false`.
- Kie notes that its 1080p output is 10-bit H.265 (HEVC), as 2.6's 1080p and 4k are.

## Price (`kie.ai/seedance-2-6-flash`, 2026-12-24), credits per second

```
🔥 Limited-time offer: 20% off all resolutions until January 31, 2027, 24:00 (UTC+8). Regular prices apply afterwards.
720P: 13.2 credits/s (with video) | 22 credits/s (no video)
1080P: 27.2 credits/s (with video) | 45.2 credits/s (no video)
(Regular: 720P 16.5 | 27.5 credits/s, 1080P 34 | 56.5 credits/s)
```

The app charges the **regular** price from the first day, because a release never reprices itself
when an offer ends.

| Resolution | No clip (credits/s) | With a clip (credits/s, × clip + output seconds) |
| --- | --- | --- |
| 720p | 27.5 | 16.5 |
| 1080p | 56.5 | 34 |

A run's total rounds up to whole credits: 720p for 5 s is 138 credits, 1080p for 5 s is 283, and
720p for 5 s with a 4 s clip is 149. Pictures and tracks add nothing.

## Shipped (2026-12-24)

- App id `seedance-2-6-flash`, provider `seedance`, in the Seedance 2 family
  (`isSeedance2VideoModelId`): 2.6's request body, prepared assets and reference pricing.
- 720p and 1080p; 10 pictures, 5 clips, 5 tracks; start and end frames; 4–30 s, default 5; the six
  fixed ratios; Sound on or off. Not offered, as for 2.6: `duration: -1` (cannot be priced before
  the run), `adaptive` as a choice, and `omni_reference_task_type`.
- Enhance aliases it to Seedance 2.5's playbook, as 2.6 is (same body, one ByteDance prompt guide).
- **Rollout order**, as for 2.6: merge, then the app OTA that carries `isSeedance2VideoModelId`
  with the id, then publish the release. An app without that OTA never offers to prepare a Seedance
  asset for it, so a real person's picture or clip goes as a plain link, which Kie refuses after
  the hold (refunded).
