# PixVerse V7 — verified provider evidence (2026-12-19)

Captured on 2026-12-19 from `https://docs.kie.ai/market/pixverse-v7/text-to-video.md`,
`image-to-video.md` and `reference-to-video.md` (OpenAPI bodies) and the market page
`https://kie.ai/pixverse-v7` (`pricingDesc`). Raw copies:
`UGC copy/archive/kie-models-2026-12-19/evidence/` (`full_pixverse_v7-*.md`,
`pricingDesc-2026-12-19.txt`). Listed by Kie on 2026-12-15 (sitemap `lastmod`). Maker: PixVerse,
already named by the app (PixVerse V6).

## Provider ids

| App id | Shape | `model` enum | `required` |
| --- | --- | --- | --- |
| `pixverse-v7` | Text | `pixverse-v7/text-to-video` | `prompt` |
| `pixverse-v7` | Start frame | `pixverse-v7/image-to-video` | `image_urls` |
| `pixverse-v7` | Named pictures | `pixverse-v7/reference-to-video` | `prompt` |

Zero-cost probes (`input: {}`) on 2026-12-19 answered `422 prompt is required` (text,
references) and `422 image_urls is required` (start frame), and `not-a-model/xyz` answered "not
supported": the three ids are live and no task was created. V7 has no transition (frame pair)
endpoint.

## Inputs

- `prompt` — text and references: `minLength: 1`, `maxLength: 20000` (text :119-122, references
  :151-154); start frame: `maxLength: 20000`, optional (:137-139).
- `image_urls` (start frame) — `minItems: 1`, `maxItems: 1`; "JPG, JPEG, PNG or WEBP, up to 20 MB,
  each side up to 10,000 px. The output aspect ratio follows this image" (:123-136). No
  `aspect_ratio` on this endpoint.
- `image_references` (references) — up to 30 items `{ image_url, ref_name }`; each picture "JPG,
  JPEG, PNG or WEBP, up to 10 MB, each side up to 4,096 px"; `ref_name` is "Name used to call this
  reference in the prompt as `@` + the name, followed by a space", unique across the request
  (:163-195). At least one image or video reference is required.
- `video_references` (up to 5, MP4/MOV, 3–30 s each, 30 s together) and `audio_references` (up to
  5, MP3/M4A/WAV, 3–30 s, 30 s together, only beside a picture or clip) — not sent (below).
- `aspect_ratio` (text, references) — `16:9`, `4:3`, `3:2`, `21:9`, `1:1`, `9:16`, `3:4`, `2:3`;
  references add `auto`. Default `16:9`.
- `duration` — integer 3–60, default 10.
- `quality` — `480p`, `720p`, `1080p`, `2k`; default `1080p`.
- `generate_audio_switch` — boolean, default `true`.

## Price (`pricingDesc`, 2026-12-19), credits per second of output

```
PixVerse V7 Text-to-Video is billed per second of generated video: 7.2 credits ($0.036)/s at 480p, 14.2 credits ($0.071)/s at 720p, 28.4 credits ($0.142)/s at 1080p, 53.4 credits ($0.267)/s at 2K. Generating audio adds no extra charge.
PixVerse V7 Reference-to-Video is billed per second: 7.2 credits ($0.036)/s at 480p, 14.2 credits ($0.071)/s at 720p, 28.4 credits ($0.142)/s at 1080p, 53.4 credits ($0.267)/s at 2K. Billable seconds = output seconds + the total length of all reference videos (added together, then rounded up to a whole second once), up to 90 billable seconds per request. Without reference videos, only output seconds are billed. Reference images, reference audio and generated audio add no extra charge.
```

Image-to-video's block is the text block's figures. No "limited-time" or "% off" wording.

| Resolution | Credits/s |
| --- | --- |
| 480p | 7.2 |
| 720p | 14.2 |
| 1080p | 28.4 |
| 2k | 53.4 |

## Shipped (2026-12-19)

- App id `pixverse-v7`, provider `pixverse` (V6's branch, with V7's ids), maker PixVerse; on web
  and mobile (PixVerse is already in the apps' AI-data question).
- Text, one start frame (no ratio sent), or up to **ten** named pictures (Kie takes 30; ten as for
  Wan 3.0 and HappyWan). Each picture's @name goes as its `ref_name`; V7's items carry no `type`
  (V6's did). Since V7 matches a name only with a space after it, a named picture's @name typed
  straight into punctuation, or ending the prompt, is sent with a space after it
  (`src/lib/pixverse-v7-prompt.ts`), and the prompt is held to the 20,000 characters as sent. A
  start frame and pictures never travel together, and no end frame is offered.
- All four resolutions, 3–60 s, the Sound toggle. One rate per second by resolution, sound on or
  off, rounded up to whole credits.
- Not offered yet: reference clips (each clip's seconds are billed on top of the output, which the
  app's clip handling does not yet send for this model) and tracks, and Kie's `auto` ratio.
- Enhance has its own playbook (timeline profile): PixVerse's V7 prompt guide and its 60-second
  guide (`pixverse.ai/en/blog/pixverse-v7-prompt-guide` and
  `pixverse.ai/en/blog/how-to-make-a-60-second-ai-video-with-pixverse-v7`, both dated
  2026-12-13, read 2026-12-19), with Runware's V7 guides (`runware.ai/docs/models/pixverse-v7/guides/`,
  read 2026-12-19) for start frames and named references. Our summary: the format and a one-line
  concept first, then what stays fixed, beats as time ranges with a physically possible camera
  route, the sound as named sources, exclusions last; no stated word count, length goes into
  timed beats rather than adjectives; `@name` followed by a space.
