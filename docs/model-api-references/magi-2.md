# MAGI-2 — verified provider evidence (2026-12-24)

Captured on 2026-12-24 from `https://docs.kie.ai/market/magi-2/text-to-video.md`,
`.../image-to-video.md` and `.../reference-to-video.md` (OpenAPI bodies) and the market page
`https://kie.ai/magi-2` (`pricingDesc`, form and README). Raw copies:
`UGC copy/archive/kie-models-2026-12-24/evidence/` (`full_magi-2_*.md`,
`pricingDesc-2026-12-24.txt`, `probe-2026-12-24.txt`; the market page's text, which holds the size
limits, is `market-page-magi-2.txt`). The page joined Kie's sitemap after the
2026-12-21 scan. Line numbers are cited as `t2v`, `i2v` and `r2v`.

Maker: **Sand AI**, new to the app. Kie's market page files the model under "Sand AI" and says it is
"a video generation model from Sand AI"; Sand AI's own repository for the earlier research preview
is `github.com/SandAI-org/MAGI-2-preview`.

## Provider ids

| Shape | `model` enum | `required` in `input` |
| --- | --- | --- |
| Text | `magi-2/text-to-video` | `prompt` |
| Start frame, optionally an end frame | `magi-2/image-to-video` | `first_frame_url`, `prompt` |
| References | `magi-2/reference-to-video` | `prompt`, and at least one reference |

Zero-cost probes (`input: {}`) on 2026-12-24: text-to-video and reference-to-video answered 422
"prompt is required", image-to-video 422 "first_frame_url is required", and `not-a-model/xyz`
"The model name you specified is not supported". All three ids are live and no task was created
(Kie's balance read 543.78 before and after).

## Inputs

- `prompt` — required on all three, `minLength: 1`, `maxLength: 15000` (t2v:92-93, i2v:112-123,
  r2v:99-100).
- `duration` — integer 4–30, default 5, "any whole number", "Billed per second of video"
  (t2v:113-114, i2v:126-127, r2v:159-160). There is no automatic length.
- `resolution` — `1080p` only.
- `aspect_ratio` — `21:9`, `16:9`, `4:3`, `1:1`, `3:4`, `9:16`, default `16:9`, on text and
  references. Image-to-video has no such field: "the output follows its aspect ratio" (i2v:17-19).
- `generate_audio` — default `true`: dialogue, effects and ambience; `false` for a silent clip, "the
  price is the same" (t2v:171).
- `seed` — 0–2147483647, random if left out.
- `first_frame_url`, `last_frame_url` (i2v) — JPG, PNG or WEBP. Up to 30 MB each by the market
  page's form; the spec names no size.
- `reference_image_urls` (r2v:117-120) — up to 10, JPG, PNG or WEBP; up to 30 MB each by the form.
- `reference_video_urls` (r2v:131-135) — up to 5, MP4 or MOV, each 2–30 s, 30 s together; up to
  200 MB each by the form. No resolution or frame-rate rule.
- `reference_audio_urls` (r2v:145-149) — up to 5, MP3 or WAV, each 2–30 s, 30 s together; up to
  15 MB each by the form.

Frames and references are separate endpoints, so a run is one or the other. Kie warns of a busy
service: "the task fails and the credits are refunded" (t2v:21-22), which the app's own refund
covers.

## Price (`pricingDesc`, 2026-12-24)

```
MAGI-2 Text to Video: 17.6 credits ($0.088) per second of 1080p video, audio included.
MAGI-2 Image to Video: 17.6 credits ($0.088) per second of 1080p video, audio included.
MAGI-2 Reference to Video: 17.6 credits ($0.088) per second of 1080p video, audio included; reference images, videos and audio do not add to the price.
```

One rate on all three endpoints, on output seconds alone: 17.6 credits. No "limited-time", "until"
or "% off" wording. A run's total rounds up: 5 s is 88 credits, 8 s is 141, 30 s is 528.

## Shipped (2026-12-24)

- App id `magi-2`, provider `magi` (a branch of its own), maker Sand AI: **web only**
  (`WEB_ONLY_VIDEO_MODEL_IDS`) until an app update names Sand AI in the AI-data question, as Muse
  Video 2.0 is for Meta. The privacy policy named it "MAGI-2, on the web".
- **On the apps from release `muse-magi-mobile-20261225`**, with Muse Video 2.0 and on the same
  terms (`muse-video-2-0.md`): consent version 5 names Sand AI, and the policy says "MAGI-2".
- Text; a start frame with an optional end frame; or up to 10 pictures, 5 clips and 5 tracks. 1080p,
  the six ratios, 4–30 s in whole seconds (default 5), always sent, so the quote is the bill. Sound
  on or off at one price. A frames run sends no ratio.
- The start holds a run to one or the other of frames and references, to the counts above, and to
  15,000 characters as sent. `seed` is not offered.
- Named pictures go with the app's usual legend ("@hero = attached reference image 1"): Kie's own
  example says "the first reference image", and Runware's guide numbers each kind on its own
  (Image 1, Video 1, Audio 1). A layout clip is therefore named "Video 1", as Seedance's is.
- Enhance has its own playbook (`shot-script`). Sources, read 2026-12-24, our summary: Kie's README
  (numbered shots with framing, action and sound; spoken lines in quotes; a `Sound:` line; name a
  reference by what it shows; repeat key appearance details in every shot) and Runware's six guides
  (`runware.ai/docs/models/sandai-magi-2/guides/`: prompting, dialogue-and-sound,
  long-takes-and-multi-shot, reference-images, video-and-audio-references, first-and-last-frame):
  one clause per decision, one or two actions and one camera move a shot, each move with an end
  point, shot times that add up to the clip, a recurring character described once before the first
  shot, one speaker at a time, and what to leave out said last. Runware adds that Sand AI names very
  fast motion as the model's weak spot. The two differ on a recurring character: Runware describes
  them once and refers back, Kie repeats the details, so the playbook does both, a full description
  up front and the same two or three details in each shot. Only Runware ends on exclusions.
- Sand AI's own prompt templates are not followed. The README of its open preview says the training
  captions are long and structured, so a short prompt underuses the model, and names one template
  for text and one for a first frame (`sandai-pe-t2v.md`, `sandai-pe-i2v.md`). Both have a language
  model write a JSON caption of a 10-second clip; the text one asks for 350 to 700 words for one or
  two segments, 600 to 1,100 for three or four and 900 to 1,500 for five or six, in affirmative
  wording only. That is several times our length at 10 seconds (90 to 220 words), and it rules out
  closing exclusions. Kie's own examples for the hosted model are prose: 107 words for two shots in
  5 seconds, 66 with references, 39 from a frame. Which serves the hosted model better is open:
  compare the two in the first paid runs.
- Not run yet: a paid clip on any of the three endpoints.
