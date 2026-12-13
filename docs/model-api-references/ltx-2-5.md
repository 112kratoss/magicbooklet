# LTX 2.5 Fast and Pro — verified provider evidence (2026-12-12)

Captured on 2026-12-12 from `https://docs.kie.ai/market/ltx/2-5-fast-text-to-video.md`,
`2-5-fast-image-to-video.md`, `2-5-pro-text-to-video.md` and `2-5-pro-image-to-video.md` (OpenAPI
bodies) and the market page `https://kie.ai/ltx-2-5` (`pricingDesc`). Raw copies:
`UGC copy/archive/kie-models-2026-12-12/evidence/` (`full_ltx_2-5-*.md`,
`pricing-ltx-2-5-2026-12-12.txt`). Listed by Kie on 2026-11-19. Maker: Lightricks ("Lightricks'
open-source LTX-2.5 video and audio model", market page), new to the app.

## Provider ids

| App id | Shape | `model` enum | `required` |
| --- | --- | --- | --- |
| `ltx-2.5-fast` | Text | `ltx/2-5-fast-text-to-video` | `prompt` |
| `ltx-2.5-fast` | Start frame | `ltx/2-5-fast-image-to-video` | `image_url`, `prompt` |
| `ltx-2.5-pro` | Text | `ltx/2-5-pro-text-to-video` | `prompt` |
| `ltx-2.5-pro` | Start frame | `ltx/2-5-pro-image-to-video` | `image_url`, `prompt` |

Zero-cost probes (`input: {}`) on 2026-12-12 answered `422 prompt is required` (text) and
`422 image_url is required` (start frame) for all four, and `ltx/2-5-nonexistent-probe` answered
"not supported": the four ids are live, no task was created (balance 4278.49 before and after;
`archive/kie-models-2026-12-12/probe-results.txt`). `ltx/2-5-fast-audio-to-video` (lips follow an
input track) is not offered: the creators have no required-track input.

## Inputs

- `prompt` — `minLength: 1`, `maxLength: 5000`; "Text inside quotes is spoken as dialogue";
  "Write 'Shot 1 / Shot 2 …' for multiple shots" (fast text :100-128, pro text :99-114, fast image
  :113-133, pro image :107-122).
- `image_url` (start frame only) — "JPG / PNG / WEBP, up to 10 MB. The output keeps the image's
  aspect ratio ... ratios beyond 3:1 are capped at 3:1" (fast image :100-112, pro image :99-106).
  The start-frame endpoints take no `aspect_ratio`.
- `aspect_ratio` (text only) — `16:9`, `9:16`, `1:1`, `3:2`, `2:3`; default `16:9`.
- `resolution` — Fast `720p`, `1080p`, `1440p`; Pro `720p`, `1080p`; default `1080p`.
- `duration` — Fast: 6–20 in steps of 2 "at 720p / 1080p with 24 / 25 fps; only 6, 8 or 10 at
  1440p or at 48 / 50 fps" (fast text :177-219); Pro: 6, 8 or 10 (pro text :157-176).
- `fps` — `24` (default), `25`, `48`, `50`; "Does not change the price". Not sent (24).
- `seed` — not sent.

Audio: every endpoint generates "synchronized native audio — dialogue, sound effects and ambience"
(descriptions :17-24); there is no switch to turn it off.

## Price (`pricingDesc`, 2026-12-12), credits per second of output

```
LTX 2.5 Fast: 10.8 / 15.6 / 22.8 credits ($0.054 / $0.078 / $0.114) per second of video at 720p / 1080p / 1440p — 40% below official LTX-2.5 Fast pricing. Frame rate does not change the price.
LTX 2.5 Pro: 14.4 / 20.4 credits ($0.072 / $0.102) per second of video at 720p / 1080p — 40% below official LTX-2.5 Pro pricing. Frame rate does not change the price.
```

| Resolution | Fast | Pro |
| --- | --- | --- |
| 720p | 10.8 | 14.4 |
| 1080p | 15.6 | 20.4 |
| 1440p | 22.8 | — |

Text and start-frame runs price alike. "40% below official ... pricing" is Kie's standing rate
against Lightricks' API, no "limited-time", "until" or "% off" wording; the spec bodies quote the
same figures.

## Shipped (2026-12-12)

- App ids `ltx-2.5-fast` and `ltx-2.5-pro`, provider `ltx`, maker Lightricks: **web only**
  (`WEB_ONLY_VIDEO_MODEL_IDS`) until an app update names Lightricks in the AI-data question, as
  Vidu Q4 was kept for ShengShu. The privacy policy named it "LTX, on the web".
- **On the apps from release `ltx-vidu-mobile-20261213`** (`2026-12-13-ltx-vidu-mobile.json`,
  pinned by `ltx-vidu-mobile-manifest.test.ts`): the apps name Lightricks from consent version 3
  (`AI_MODEL_MAKERS` and `AI_DATA_CONSENT_VERSION` in `ugc-mobile/lib/ai-data-consent.ts`,
  2026-12-13), the code's `WEB_ONLY_VIDEO_MODEL_IDS` is empty, and the policy says "LTX". The
  release is published only once that app update is in users' hands on both platforms.
- Text, or one start frame (which sets the shape, so the ratio control applies to text runs only).
- Fast: 720p and 1080p, 6–20 s in steps of 2. Pro: 720p and 1080p, 6, 8 or 10 s. Fast's 1440p
  is left out: it caps the length at 10 s, a per-resolution limit the duration control cannot show.
- Price per second of output by resolution, rounded up to whole credits.
- No Sound toggle (audio is always on); Enhance has its own playbook (5,000-character prompts,
  quoted dialogue, optional "Shot 1 / Shot 2").
