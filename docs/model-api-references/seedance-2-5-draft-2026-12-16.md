# Seedance 2.5 draft mode — provider evidence (2026-12-16)

Captured 2026-12-16 between 10:39 and 10:46 UTC for the owner's request to offer Seedance 2.5's
draft mode. Raw bodies, with their sha256, are kept outside the repository in
`archive/seedance-2-5-draft-2026-12-16/evidence/raw/` of the `UGC copy` folder.

| Source | Saved as | sha256 (first 16) |
|---|---|---|
| `https://docs.kie.ai/market/bytedance/seedance-2-5.md` | `spec-seedance-2-5.md` | `ea4e58ec40e96c57` |
| `https://docs.kie.ai/market/bytedance/seedance-2-5-draft.md` | `spec-seedance-2-5-draft.md` | `a7b1fefdc4adb129` |
| Kie's price table (`POST api.kie.ai/client/v1/model-pricing/page`, 732 rows) | `price-table.json` | `6faa1585a2dc4ece` |
| `kie.ai/blog/seedance-2-5-pricing` ("As of October 2026") | `kie-blog-seedance-2-5-pricing.html` | `d35b54428776d2bd` |
| ByteDance (Volcengine Ark) model pricing, zh | `volc-model-pricing.html` | `065fd03e5d4d99be` |
| ByteDance video task API, zh (HTML and `.md`) | `volc-create-video-task.{html,md}` | `3555757952b70860`, `d33adb68b7d31814` |
| ByteDance Seedance 2.5 guide, zh (`.md`), section 样片模式支持 | `volc-seedance-2-5-guide.md` | `3eaf2d6f9b59be5f` |
| `dreamina.capcut.com/seedance/seedance-2-5-draft` | `dreamina-seedance-2-5-draft.html` | `1fa286bde10c03f4` |

`kie.ai/seedance-2-5`, the market page `video-reference-caps-2026-09-03.md` priced the model
from, now answers 308 to `kie.ai/`; Kie's changelog and pricing pages say nothing of draft mode.

## Two Kie tasks

Draft mode is two separate provider tasks, each created through `jobs/createTask` with the shared
callback path, and each reported on the same callback shape (`code` 200 or 501, `resultJson`
with `resultUrls`, `failMsg`).

### Step 1 — the draft: `bytedance/seedance-2-5` with `input.draft: true`

`draft` is a boolean on the model the app already runs, default `false`. Kie's description: when
on, "only 480p resolution is allowed", and the draft task id is valid "for 7 days from draft
creation". Every other input is the normal Seedance 2.5 request (prompt, frames or references,
duration, aspect ratio, `generate_audio`).

ByteDance's own API agrees on 480p (any other resolution is an error) and gives the reason for
the mode: a preview to confirm scene structure, camera work, subject motion and the prompt's
intent before paying for the final. It sets a **14-day** life for draft ids created from
2026-10-28 10:00 UTC+8 (7 days before that). Kie's spec still says 7 days; build to Kie's 7.

### Step 2 — the finish: `bytedance/seedance-2-5-draft` (a new model id)

Listed in `docs.kie.ai/llms.txt`; the 2026-12-16 sync's evidence (`kie-sync-2026-12-16.md`) has
no mention of it. Its `input`:

| Field | Type | Rule |
|---|---|---|
| `draft_task_id` | string, required | the Seedance 2.5 draft's task id; valid 7 days from the draft |
| `resolution` | `1080p` \| `4k`, required | "Defaults to 1080p"; no 480p or 720p |
| `output_format` | `mp4` \| `mov` | optional |
| `return_last_frame` | boolean, default false | the last frame as a JPEG in `resultJson.lastFrameUrl` |
| `nsfw_checker` | boolean, default false | Kie's extra filter |

There is no prompt, duration, aspect ratio, sound or reference field. ByteDance's guide says why:
the final reuses the draft's prompt, reference images, clips and audio, duration, ratio,
`generate_audio` and task type, and refuses any of them sent again, even with the same value.
Only the resolution (required, `1080p` or `4k`) and output options may be set. Dreamina's page
describes the finish as a fresh native render that keeps the draft's composition, motion and
camera path, not an upscale.

The spec's example sends `draft_task_id: '37'`, so it does not say whether the id is Kie's own
`taskId` (what the app stores) or ByteDance's upstream id. Only a run answers that.

Both specs list `creditsConsumed` in the task details ("Credits consumed by the task; 0 for
failed tasks"), so a run reports its own charge.

## Price

Kie's price table has no draft row. Its `bytedance/seedance-2-5` rows, credits a second, none
marked discounted, anchor `kie.ai/seedance-2-5`:

| Resolution | No clip | With a clip |
|---|---|---|
| 480p | 28 | 17 |
| 720p | 63 | 38 |
| 1080p | 158 | 95 |
| 4k | 251 | 155 |

ByteDance's pricing page and guide (official): the two tasks bill separately. The draft bills
exactly as a normal 480p video ("token 用量和单价，均与正常生成 480p 视频一致" — the same token use and
unit price). The finish bills at its target resolution; its unit price follows whether the
draft had an input clip; its billable input seconds are the draft's input clip, and the draft
video itself is not counted.

Kie's blog (October 2026, attributed to Kie's price card) says the same for the finish: the
standard Seedance 2.5 rate, the draft's with-clip or no-clip mode, rate × (clip + output
seconds) with a clip and rate × output seconds without. It also says the card lists no rate for
the 480p draft itself.

So, by the documents:

- **Draft** = 480p rate × seconds (28 a second, or 17 × (clip + output) with a clip). Stated
  upstream by ByteDance; **not published by Kie**.
- **Finish** = 1080p or 4k rate × the draft's seconds, in the draft's clip mode (5 s without a
  clip: 790 at 1080p, 1,255 at 4k). Published by Kie only in a blog post, not the price table.

Worked comparison, 5 s, no clip: a draft (140) plus a 1080p finish (790) is 930, against 790 for
a direct 1080p run; three drafts and one finish is 1,210, against 2,370 for three direct 1080p
tries.

Under the README's rule 2 (a silent or ambiguous price page means do not ship), neither price
is pinned until a run's `creditsConsumed` confirms it.

## Not verified

1. Kie's charge for a draft (expected 28 a second without a clip).
2. Kie's charge for a finish (expected the target rate × the draft's seconds).
3. Which id `draft_task_id` takes: Kie's `taskId` or ByteDance's.
4. Whether Kie honours ByteDance's 14 days or its own documented 7.

Also on the price table and not run by the app: `bytedance/seedance-2-5-flash` (480p 18.5 /
11.5, 720p 41 / 25.5; ByteDance says Flash has no draft mode).
