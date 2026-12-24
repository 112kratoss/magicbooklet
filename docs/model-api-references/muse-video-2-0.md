# Muse Video 2.0 — verified provider evidence (2026-12-19)

Captured on 2026-12-19 from `https://docs.kie.ai/market/muse/video-2-0.md` (OpenAPI body) and the
market page `https://kie.ai/muse-video-2` (`pricingDesc`). Raw copies:
`UGC copy/archive/kie-models-2026-12-19/evidence/` (`full_muse_video-2-0.md`,
`pricingDesc-2026-12-19.txt`). Listed by Kie on 2026-12-18 (sitemap `lastmod`). Maker: Meta
(Meta's launch post "Introducing Muse Video 2 and Muse Image 2", `research.meta.ai/blog/muse-video2-and-image2`,
dated 2026-12-16), new to the app.

## Provider id

| App id | Shapes | `model` enum | `required` |
| --- | --- | --- | --- |
| `muse-video-2.0` | Text, reference pictures | `muse/video-2-0` | `prompt` |

A zero-cost probe (`input: {}`) on 2026-12-19 answered `422 prompt is required`, and
`not-a-model/xyz` answered "not supported": the id is live and no task was created.

## Inputs

The input object has `additionalProperties: false`: any field it does not name is refused.

- `prompt` — `minLength: 1`, `maxLength: 32000`, "cannot be blank" (:142-157). Reference media are
  named `@Image1`, `@Video1`, `@Audio1` …, "numbered from 1 in array order and are case-sensitive;
  they must match the arrays you send" (description, :36-40).
- `reference_images` — up to 20 links (:162-176). "Use one image plus a prompt such as 'use
  @Image1 as the first frame' for image-to-video." No file size is documented.
- `reference_videos` (up to 5, MP4/MOV, 30 s together), `reference_audios` (up to 5) and
  `previous_video` (continue a shot) — not sent (below).
- `ratio` — `16:9`, `9:16`, `1:1`, `4:3`, `3:4`, `21:9`, `auto`; default `16:9`. Sizes 1280×720,
  720×1280, 720×720, 960×720, 720×960 and 1344×576 for 21:9 ("about 7:3"); `auto` is "Not fixed"
  (description, :50-66).
- `resolution` — `720p` only.
- `duration` — integer 4–30, or `-1` to let the model decide; default about 10. "The actual
  length is reported in the task result and may differ from the request."
- `nsfw_checker` — boolean, default `false` ("no additional content filtering is applied").

Audio: every clip is generated "with sound" (description, :19); there is no switch.

## Price (`pricingDesc`, 2026-12-19)

```
Muse Video 2.0 is billed per second of generated video at 720p: 6 credits ($0.03)/s — 62% below official pricing.
```

6 credits per second of output. "62% below official pricing" is Kie's standing rate against
Meta's API, no "limited-time", "until" or "% off" wording.

## Shipped (2026-12-19)

- App id `muse-video-2.0`, provider `muse` (a branch of its own), maker Meta: **web only**
  (`WEB_ONLY_VIDEO_MODEL_IDS`) until an app update names Meta in the AI-data question, as LTX 2.5
  was kept for Lightricks. The privacy policy named it "Muse Video, on the web".
- **On the apps from release `muse-magi-mobile-20261225`** (`2026-12-25-muse-magi-mobile.json`,
  pinned by `muse-magi-mobile-manifest.test.ts`): the apps name Meta from consent version 5
  (`ugc-mobile/lib/ai-data-consent.ts`), `WEB_ONLY_VIDEO_MODEL_IDS` is empty, and the policy says
  "Muse Video". Someone who allowed sharing before that is asked about Meta alone, at their first
  run on it, and nobody else is asked again (owner, 2026-12-25). The release is published only
  once that app update is out on both platforms: it is also the one that teaches the app to ask
  about a company the server names, so a later company's model waits for none.
- Text, or up to **ten** reference pictures (Kie takes 20) sent as `reference_images`; the start
  rewrites each picture's @name to the `@ImageN` of its place (`src/lib/muse-video-prompt.ts`), so
  the prompt Kie reads names its pictures as Meta's grammar asks. A start frame is refused: a
  picture opens the clip only when the prompt says so.
- 720p, the six fixed ratios, 4–30 s in whole seconds (default 10, Meta's sweet spot), always
  sent, so the quote is the bill. `nsfw_checker: true`, as for the other models that offer a
  content check. No Sound toggle (audio is always on).
- Not offered: Kie's `auto` ratio and `duration: -1` (neither can be priced before the run),
  reference clips and tracks (free on Kie's page, not yet wired for this model), and
  `previous_video`.
- Known risk: Kie says the actual length "may differ from the request"; the app charges the
  requested seconds.
- Enhance has its own playbook (timeline profile): Meta's "Video Generation Prompting: Best
  Practices" (`dev.meta.ai/docs/skills/muse-video-2-guide.md`, linked from the launch post, read
  2026-12-19), with Runware's (`runware.ai/docs/models/meta-muse-video-2/guides/prompting.md`) and
  fal's (`fal.ai/learn/devs/muse-image-2-and-muse-video-2`, 2026-12-16) guides, read 2026-12-19.
  Our summary: brief it like a crew on set (who, where, what happens, what the camera does), about
  ten seconds is best, "Hard cut to" at a scene change, each spoken line once in quotes beside its
  speaker, "no speech" or "no music" when wanted (characters may talk unasked), each picture's
  role at its first mention, positive phrasing, and keep the creator's own words (Meta warns that
  heavy rewriting makes results worse).
