# HappyWan Video and Video Prime — verified provider evidence (2026-12-12)

Captured on 2026-12-12 from `https://docs.kie.ai/market/happywan/video.md` and
`.../happywan/video-prime.md` (OpenAPI bodies, diffed: identical inputs; only the descriptions,
the billing tip and example ids differ) and the market page `https://kie.ai/happywan`
(`pricingDesc`). Raw copies: `UGC copy/archive/kie-models-2026-12-12/evidence/`
(`full_happywan_video.md`, `full_happywan_video-prime.md`, `pricing-happywan-2026-12-12.txt`).
Listed by Kie on 2026-12-07; the page names the maker "Alibaba" ("Alibaba Multimodal Video").

**Re-read on 2026-12-26**: Prime renders 4K, offered since release `kie-additions-20261226` (4K, below).
The other prices and both pages' fields were as captured. Raw copy of Prime's page:
`UGC copy/archive/kie-additions-2026-12-26/evidence/market__happywan__video-prime.md`.

**Re-read on 2026-12-28**: both pages still take 50 pictures, 10 clips and 10 tracks, and the app now
offers them all (release `happywan-50-pictures-20261228`; "Offered counts", below). Raw copies:
`UGC copy/archive/happywan-50-pictures-2026-12-28/evidence/`.

## Provider ids

| App id | `model` enum |
| --- | --- |
| `happywan` | `happywan/video` |
| `happywan-prime` | `happywan/video-prime` |

One id each for text, frames and references. Endpoint `POST /api/v1/jobs/createTask`, the shared
status and callback path. The schema lists no required field ("Provide a `prompt` or at least one
image, video or audio input"), so the empty-input id probe would start a paid run and was not sent.

## Inputs (both ids) — Wan 3.0's field names

Every field the app sends to Wan 3.0 (`docs/model-api-references/wan-3-0.md`) exists here under
the same name and value spelling, with wider ranges:

- `prompt` — `maxLength: 20000`; references named Image1 / Video1 / Audio1 in array order
  (video :138-152).
- `first_frame_url`, `last_frame_url` — "You can send only the first frame, only the last frame,
  or both"; "Cannot be used together with `reference_image_urls`, `reference_video_urls` or
  `reference_audio_urls`" (:153-175). Pictures up to 30 MB, each side 240–8000 px.
- `reference_image_urls` — `maxItems: 50` (:176-188).
- `reference_video_urls` — `maxItems: 10`, "MP4 / MOV; each 2–45 seconds, up to 100 MB", "total
  duration of the reference videos must not exceed 45 seconds, and the total input video duration
  plus the output duration must not exceed 90 seconds"; "The duration of the input videos is also
  billed" (:189-204).
- `reference_audio_urls` — `maxItems: 10`, "MP3 / WAV; each 2–45 seconds, up to 15 MB", total
  ≤ 45 s (:205-219).
- `reference_task_type` — `auto` (default), `reference`, `edit`, `extend` (:220-245). Not sent:
  `edit` and `extend` need `duration: -1` or `adaptive` and have no creator surface.
- `resolution` — `480P`, `720P`, `1080P` (uppercase P), default `1080P` (:246-265).
- `aspect_ratio` — `adaptive` (default), `21:9`, `16:9`, `4:3`, `1:1`, `3:4`, `9:16` (:266-302).
- `duration` — integer, `-1` (default, "the model picks") or 2–45 (:303-316). `-1` cannot be
  priced before the run, so the app always sends a whole number from its control.
- `audio` — boolean, default true (:317-322).
- `output_format` (`mp4`), `return_last_frame`, `nsfw_checker` — not sent (Kie's defaults).

## Price (`pricingDesc`, 2026-12-12), credits per second

```
HappyWan Video is billed per second of generated video: 10 credits ($0.05)/s at 480P, 20 credits ($0.10)/s at 720P, 40 credits ($0.20)/s at 1080P. With input videos, input video seconds are billed at the same rate as output seconds.

HappyWan Video Prime is billed per second: generated video 13.6 credits ($0.068)/s at 480P, 28 credits ($0.14)/s at 720P, 56 credits ($0.28)/s at 1080P; input reference video 8.16 credits ($0.0408)/s at 480P, 16.8 credits ($0.084)/s at 720P, 33.6 credits ($0.168)/s at 1080P.
```

| Resolution | HappyWan (output and input clips) | Prime output | Prime input clips |
| --- | --- | --- | --- |
| 480P | 10 | 13.6 | 8.16 |
| 720P | 20 | 28 | 16.8 |
| 1080P | 40 | 56 | 33.6 |

No discount wording on either block. Each block names its own model, so attribution does not
depend on page order.

## 4K on Prime (read 2026-12-26)

- `resolution: 4K` on `happywan/video-prime` alone: 3840×2160 at 16:9, "10-bit color depth with
  H.265/HEVC encoding", `output_format` `mp4` only, which is the default and is not sent (:85-108).
  Feed copies of H.265 are already made as H.264 (`post-media-rendition.ts`), as for Seedance 2.5's 4k.
- Price (`pricingDesc`): "102 credits ($0.51)/s at 4K, 118 credits ($0.59)/s at 4K HDR; input
  reference video … 62 credits ($0.31)/s at 4K and 4K HDR". No discount wording. A 5 s clip is 510
  credits and a 45 s one 4,590.
- Offered: 4K at 102 a second, text, frames and references, 2 to 45 s; the model still opens on the
  size it opened on.
- Not offered: `dynamic_range: hdr` (HDR may look washed out on a screen without it, as for Kling
  4.0's), and the 4K-only shapes `UHD`, the same video as 16:9, and `DCI` (17:9).
- A file over 250 MB cannot be stored (`MAX_REMOTE_MEDIA_BYTES`), and such a run is refunded. How large
  a long 4K clip is has not been measured.

## Offered counts (2026-12-28)

| | HappyWan | HappyWan Prime |
| --- | --- | --- |
| Reference pictures | 50 (10 until 2026-12-28) | 50 (10) |
| Reference clips | 10 (5), 45 s in total | none: a rate of their own |
| Tracks | 10 (5), 45 s in total | 10 (5), 45 s in total |

HappyWan was added with Wan 3.0's counts beside Wan 3.0's request body; nothing at Kie asked for
fewer. Fifty pictures needed four more limits raised with the counts, and
`generation-input-asset-cap.test.ts` holds them to whatever a model takes: the files one start may
name (`MAX_INPUT_ASSETS`, 80), the pictures the safety check reads (`MAX_MODERATED_IMAGES`, 50, with
longer for their copies), and the uploads, finalizations and links an account may ask for in ten
minutes. Not measured: how well a clip follows more than ten pictures. Enhance reads the first nine
pictures (`MAX_REFERENCE_PICTURES`) and names the rest by their @handles.

## Spoken languages (read 2027-01-02)

- Kie's own description of the model (kie.ai/blog/what-is-happywan): character dialogue "across dozens of languages",
  and by name English, Mandarin, Japanese, Korean, French, German and Hindi, with lip synchronization.
- Runware's prompting guide for the same model (runware.ai/docs/models/alibaba-happywan/guides/prompting): write the
  prompt in English and the line in the language it is spoken in, and name that language before the quote. Its own
  examples speak Japanese and Spanish.
- No request field names a language: it is the prompt's alone. Neither page lists the "dozens", so the product offers
  only what is named: the seven above and Spanish (`MANGA_LANGUAGES` in
  `ugc-mobile/lib/manga-to-anime-policy/manga-to-anime-policy.ts`).
- Heard in films of our own: Japanese in most, English in a few. The other six have not been tried.

## Shipped (2026-12-12)

- App ids `happywan` and `happywan-prime`, maker Alibaba (already named), provider `wan-3`: Wan
  3.0's request branch, whose fields this spec shares name for name.
- Resolutions 480P, 720P, 1080P; duration 2–45 s; ratios 16:9, 9:16, 1:1, 4:3, 3:4, 21:9; the
  Sound toggle.
- Inputs, as shipped that day (the counts are now as above): a start frame with an optional end
  frame, or up to 10 reference pictures and 5 audio tracks (2–45 s each, 45 s in total). HappyWan
  also took up to 5 reference clips (2–45 s each, 45 s in total; 45 s of clips plus a 45 s output
  stays within the spec's 90).
- HappyWan Prime is offered without reference clips: its clip seconds bill at a rate of their
  own, which the catalog's reference-adjustment pricing (one rate for output and clip seconds)
  cannot express. Pictures and audio cost nothing extra on either id.
- Price: HappyWan `reference-adjustment` per second (clips at the output rate, as billed); Prime
  per second of output.
- Enhancer: a `happywan` playbook, Wan 3.0's Image1 / Video1 / Audio1 grammar with the 2–45 s
  range (Wan 3.0's own says 30); `happywan-prime` is its alias.
