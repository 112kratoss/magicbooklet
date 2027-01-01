# Kling 4.5 Preview — verified provider evidence (2026-12-16, re-read 2026-12-24 and 2026-12-26)

Captured on 2026-12-16 from `https://docs.kie.ai/market/kling/v4-5-preview-text-to-video.md` and
`https://docs.kie.ai/market/kling/v4-5-preview-image-to-video.md` (OpenAPI bodies) and the market
page `https://kie.ai/kling-4-5` (`pricingDesc`). Raw copies:
`UGC copy/archive/kling-4-5-preview-2026-12-16/evidence/`.

Re-read on 2026-12-24, with every other Kling page Kie lists. Two things had changed, both here:
the limited-time offer is over and both rates are higher (Price, below), and Kie added a draft
mode, a `draft` field on both endpoints and a third endpoint that renders a draft again at 1080p
(Draft mode, below). The 2026-12-24 line numbers are cited as `t2v'`, `i2v'` and `d2v`. Raw
copies: `UGC copy/archive/kling-4-5-reprice-2026-12-24/evidence/`. No other Kling model's ids,
fields or prices differed from the code that day (the record's README lists each page read).

Re-read on 2026-12-26 for draft mode, which the app sends since release `kling-4-5-draft-20261226`.
The draft pages' rules and both rates were as on 2026-12-24. Two things had changed: Kie added
`kling-4.5-preview/reference-to-video` (1 to 9 pictures; it takes `draft` too), offered since release
`kie-additions-20261226`, and the prompt's limit for a script other than English went from 22,000 to
20,000 characters. Raw copies: `UGC copy/archive/kling-4-5-draft-2026-12-26/evidence/` and, for the
reference page, `UGC copy/archive/kie-additions-2026-12-26/evidence/` (cited as `r2v`).

## Provider ids

| Shape | `model` enum | `required` |
| --- | --- | --- |
| Text | `kling-4.5-preview/text-to-video` | `prompt` |
| Start frame, optionally an end frame | `kling-4.5-preview/image-to-video` | `first_frame_url` |
| 1 to 9 reference pictures | `kling-4.5-preview/reference-to-video` | `prompt`, `image_urls` |
| A draft rendered again at 1080p (the finish of a Preview) | `kling-4.5-preview/draft-to-video` | `draft_task_id` |

Zero-cost probes on 2026-12-16 (`input: {}`): text-to-video answered 422 "prompt is required",
image-to-video 422 "first_frame_url is required" (live, no task created), and
`kling-4.5-preview/bogus` 422 "The model name you specified is not supported". On 2026-12-24
`kling-4.5-preview/draft-to-video` answered 422 "draft_task_id is required" (live, no task
created), and on 2026-12-26 `kling-4.5-preview/reference-to-video` 422 "prompt is required".

There is no clip, element or voice endpoint. The app offers text, a start frame, a start frame with
an end frame, and reference pictures (never beside a frame: the reference page refuses
`first_frame_url`, r2v:161-163).

## Inputs

### `kling-4.5-preview/text-to-video` (`additionalProperties: false`)

- `prompt` — `minLength: 1`, `maxLength: 52000` (t2v:127-148). "Up to 52,000 characters if the
  prompt is all English, up to 22,000 characters if it contains no English. For mixed text,
  (English characters ÷ 52,000) + (other characters ÷ 22,000) must be 1 or less." The app holds
  the prompt to its ceiling, 20,480 characters (`GENERATION_PROMPT_CEILING`), which was under both
  figures on 2026-12-16. Since 2026-12-26 Kie's figure for a prompt with no English is 20,000, which
  is also the reference endpoint's limit in any script, so the app holds the model to 20,000.
- `resolution` — `480p`, `1080p`, default `1080p` (t2v:149-155).
- `duration` — integer 3–45, "Optional, no default". "When omitted, the model uses the length
  stated in the prompt … or 30 seconds if the prompt does not state one. When omitted, you are
  billed for the actual length of the video" (t2v:156-176). The app always sends it, so the
  quoted price is the billed one.
- `aspect_ratio` — `auto`, `21:9`, `16:9`, `4:3`, `1:1`, `3:4`, `9:16`, default `auto`
  (t2v:177-200). The app offers the six fixed shapes.

### `kling-4.5-preview/image-to-video` (`additionalProperties: false`)

- `prompt` — optional, `maxLength: 52000`, same script rule (i2v:128-144).
- `first_frame_url` — required; "JPG, JPEG or PNG, up to 30 MB, width and height at least 300 px,
  aspect ratio between 2:5 and 5:2" (i2v:145-154).
- `last_frame_url` — optional; "It can only be used together with `first_frame_url`; an end
  frame alone is not supported. Same format limits as `first_frame_url`" (i2v:155-163).
- `resolution`, `duration` — as text-to-video (i2v:164-190).
- No `aspect_ratio` field, and `additionalProperties: false`: the output takes the first frame's
  shape, and sending a ratio would be refused. The app sends none.

### `kling-4.5-preview/reference-to-video` (`additionalProperties: false`, read 2026-12-26)

- `prompt` — required, 1 to 20,000 characters. Pictures are named `@image_1` … `@image_9` in array
  order; "`@image1` and `@image 1` are not recognized as a reference and are treated as plain text"
  (r2v:256-277). The start rewrites each picture's @name to its place's, as for Kling 4.0.
- `image_urls` — required, 1 to 9; "PNG or JPEG, up to 30 MB per image, width and height at least
  300 px, aspect ratio between 0.40 and 2.50" (r2v:278-297), the frames' own limits.
- `aspect_ratio` — the six fixed shapes, default `16:9`; no `auto` (r2v:302-317).
- `resolution`, `duration` — as above; an omitted duration is the prompt's length or 10 s
  (r2v:318-346). The app always sends it.
- `draft` — as below, with one rule more: "The prompt must mention every image in `image_urls`
  (`@image_1`, `@image_2` …), even if there is only one" (r2v:347-362). So a Preview whose prompt
  leaves a picture out is sent with a last line naming it, "Reference picture: @image_2."
  (`kling45ReferencePrompt`); any other run keeps the creator's words alone.
- **"The opening may show the reference images"** (r2v:24-33): the clip may open on them for some
  frames, which vary, and Kie does not trim them. Nor does the app.

Audio: "Audio is generated together with the video; there is no switch to turn it off" (every
page's description). No sound control, and the enhancer's playbook writes dialogue and sound.
Kie does not rewrite prompts on its side (no `expand_prompt` or `prompt_extend` field).

## Price (`pricingDesc`, 2026-12-24), credits per second of output

```
480P: 11.8 credits/s ($0.059), 1080P: 44.2 credits/s ($0.221) — 10% below Kling's official
price. Billed per second of output video (3–45 s). If duration is omitted, billing uses the
length the model applies (the length stated in your prompt, or 30 s).

High-tier top-ups come with bonus credits that lower the effective price by about 10%.
```

One rate per resolution, for text, frames and reference pictures alike (the reference endpoint's
`pricingDesc`, 2026-12-26, is the same two rates), audio always included.

**Pinned: 11.8 (480p) and 44.2 (1080p) credits per second**, Kie's standing rates. The page no
longer carries "Limited-Time Offer" anywhere (the whole page was searched on 2026-12-24), so
these are full prices and README rule 5 has nothing to undo. Release
`kling-4-5-reprice-20261224` lists only `kling-4.5-preview`, as the owner asked on 2026-12-16
for the day the offer ended.

Examples: 5 s at 480p = 59 credits; 5 s at 1080p = 221; 3 s at 480p = ⌈35.4⌉ = 36; 45 s at
1080p = 1,989.

### While the offer ran (2026-12-16 to, at the latest, 2026-12-24)

```
480P: 8.8 credits/s ($0.044), 1080P: 35.4 credits/s ($0.177) — 10% below Kling's current
official price. …

Limited-Time Offer: these prices follow Kling's current promotional pricing and will change when
the promotion ends. …
```

The page stated no full price and no end date, so the owner chose on 2026-12-16 to pin the
offer's figures (release `kling-4-5-preview-20261216`) and reprice the day it ended. The day Kie
changed the page is not recorded: a run between that day and the repricing release was charged
8.8 / 35.4 and billed by Kie at 11.8 / 44.2.

## Draft mode (added by Kie by 2026-12-24; the app's Preview since 2026-12-26)

Both endpoints gained `draft`, and a third endpoint takes a draft's task id:

- `draft` — boolean, default `false` (t2v':223-236, i2v':217-230). "`true`: generates a draft.
  `resolution` must be `480p` or omitted; `1080p` returns an error. Within 14 days after the task
  succeeds, pass its `taskId` to `kling-4.5-preview/draft-to-video`." "`false`: generates a
  regular video. It cannot be converted later, even at 480p." `resolution`'s default is "`1080p`,
  or `480p` when `draft` is `true`" (t2v':172-180).
- "A draft costs the same as a regular 480p video, and its 1080p conversion is billed separately"
  (t2v':50-51).
- `kling-4.5-preview/draft-to-video` (`additionalProperties: false`, d2v:159-176): `input` is
  `draft_task_id` alone, a string of 1–100 characters, "the `taskId` of the 480p draft to
  convert". "The final video is based on the draft and keeps its prompt, images, duration and
  aspect ratio, so this endpoint takes no prompt, images, duration or aspect ratio" (d2v:17-20).
  The draft must have been made with `draft: true`, have succeeded, and have succeeded "no more
  than 14 days ago" (d2v:46-56). "The same draft can be converted more than once; each
  conversion is a new task" (d2v:59-60). It starts on `jobs/createTask` and answers on the
  shared status and callback path, `resultUrls` as the other two.
- Its price (`pricingDesc`, 2026-12-24): "1080P: 44.2 credits/s ($0.221) — 10% below Kling's
  official price. Billed for the same number of seconds as the source 480P draft. The draft
  itself is billed separately when it is generated, and each conversion of the same draft is
  billed again." So a 5 s draft and its final cost 59 + 221 = 280 credits, against 221 for a
  5 s run straight at 1080p: the draft pays for seeing the shot before the 1080p charge.

How the app sends it (owner, 2026-12-26: "Build it"), the way Seedance 2.5's draft mode works
(`ugc-mobile/lib/seedance-preview/`): the resolution `preview`, named Preview, offered after 480p and
1080p, goes out as `resolution: 480p, draft: true` on any of the three at the 480p price, and its row
keeps `preview`. Make final (`/api/generations/:id/finish`) sends the draft's task id, and nothing
else, to `kling-4.5-preview/draft-to-video` as a creation of its own at the 1080p price. It is
offered until 30 minutes before 14 days from the run's own start, which is never later than Kie's
count from the draft's success. A 480p run is still a regular one: whether a draft looks the same is
not known, so the default was left alone. The studio templates (Anime Studio, In the hood, Manga to
anime) are the exception since 2026-12-27: their 480p film goes out as `preview`, so the clip can be
made final from the scene's own card (`videoSettings`, `src/lib/anime-studio-run-service.ts`).

Run from this account on 2026-12-27: the four 15 s test films behind the studio templates' writer
went out as `resolution: 480p, draft: true` from a start frame. Each cost 177 credits, the price of
a regular 480p run, and came back at 848 × 480 and 24 fps with its sound; two sends that were turned
down cost nothing. Not verified by a run: a draft made final (15 s: 663 credits), and so how close
the 1080p final stays to its draft, nor a draft and a regular 480p run of one prompt side by side.

## Not offered

- `auto` aspect ratio: the six fixed shapes cover it, and `auto` reads a ratio from the prompt.
- An omitted `duration` (the prompt's length, or 30 s): it cannot be priced before the run.
- A finish of a 480p run: only a run sent `draft: true` can be converted, so a regular 480p run
  cannot be rendered again at 1080p.

## Prompting

Kling publishes no prompt guide for 4.5 Preview (searched 2026-12-16 and 2026-12-17). Its page for
the model (kling.ai/feature/kling-4-5-preview, read 2026-12-17) says a prompt may run to 16,000
tokens and set the shot order, the framing, changes of view, each character's actions, the lines
and the pacing; a multi-shot sequence is written in order with where it cuts; each speaker's lines
can carry their language and accent; with frames, the prompt says how the subject and the camera
move from the opening toward the ending. Runware's and Pika's guides (read 2026-12-16, links in
`UGC copy/archive/kling-4-5-preview-2026-12-16/README.md`) agree, and settings (length, shape,
resolution) win over the text.

The enhancer writes a director's brief for this model (`kling-4.5-preview` in
`src/lib/prompt-enhancer-playbooks.ts`, the craft; `src/lib/sectioned-brief-planner.ts`, what the
writer is asked and the plan it answers with; `compileSectionedBriefPrompt` in
`src/lib/prompt-enhancer.ts`, which writes the brief from the plan). Anime Studio writes its scenes
through the same playbook. The headed sections, each left out when empty: SCENE, REFERENCES, STYLE,
LIGHTING, CHARACTERS (one `NAME: look` line each, the name every shot uses), LOCATION, GEOGRAPHY,
WORLD RULES, CAMERA, SHOTS, AUDIO and CONSTRAINTS, which closes on the line of what to leave out.
The first version (2026-12-17) had the shape of two long prompts the owner judged to have made good
films on this model.

### What the version of 2026-12-26 rests on

- **Our own 149 runs.** 106 were made and 43 refused by the model's safety check. 62 of the clips
  were measured cut by cut against the times their prompts asked for: 78 of 81 cuts came within half
  a second where the clip opened on a picture sheet, 94 of 119 for other shot lists, and 58 of 92
  where the prompt asked for one unbroken take or a camera that never stops. The sheet clips were
  also the ones written picture by picture, so the two cannot be told apart. Their prompts had a
  median of 791 words, half of them in the shots, and 7.9 shots for each 10 seconds; the others had
  941 words, a fifth of them in the shots, and 4.4 shots.
- **1,174 public prompts for this model, and the 78 behind 18 films that judges picked**, nine of
  those films watched as frames. The judged films have a median of 6.7 shots for each 10 seconds
  where there is a shot list, and every one of them gave the model pictures.
- **280 public clips made with this model** (Higgsfield's Shots gallery, read 2026-12-27, all it
  listed), 40 of them with reference pictures; 14 were watched as frames, ten of them beside their
  reference pictures. Nine of the ten kept their people and place, for up to 45 seconds (the tenth
  shows another man than its pictures do), and none showed a character sheet. The clearest finding:
  in the three clips that tied a picture of something happening to the shot it belongs to, it came
  back as that shot. Against the 112 least liked, the prompts of the 56
  most liked put something close to the lens (79% to 33%), place people on thirds or a diagonal (68%
  to 24%), use an ultra-wide lens (68% to 13%) and say what moves on twos (63% to 16%). Many of the
  liked share one template; without those the gaps are smaller and still there (72%, 47%, 56% and
  38%). Likes also follow names, so these are habits of liked clips, not proven causes.
- **What the enhancer wrote until then**, on eight prompts: 3 shots for each 10 seconds of a fight,
  about a quarter of the words in the shots. Its shared rules asked for that ("Avoid shot-list
  phrasing", "keep the clip grounded in one scene", nothing the creator did not name), so the brief
  has an ask of its own. With reference pictures it saw none of them: three drawn anime pictures
  came back as a live-action film.

No clip has been made from this version's prompts yet, and none of the 149 runs used reference
pictures: those rules rest on the endpoint's own page, on other makers' clips and on the writers'
answers.

### What it asks for

- **A shot is a picture:** its size and the camera's place, who is on which third, what is blurred
  close to the lens, one event, how it ends. The size jumps at every cut. One camera idea a shot. In
  a fight at most half are locked and in the others the camera takes part, for one move and a stop:
  asked to lock "about half", the writers locked 8 of 9. The floor-level ultra-wide view is for
  action only: asked of every film, it filmed the punchline of a talk from the floor.
- **Shots:** 0.5 to 0.7 a second in action up to 20 seconds, 0.4 to 0.5 up to 30 and 0.35 to 0.4 from
  there, 0.2 to 0.35 in a drama or a product film (`briefShotCounts`). Each runs the seconds the
  planner gave it ("0-1.2s:"), scaled to the clip, to a tenth of a second and a fifth at least. An impact drawing is held to 0.4
  seconds or so, and a shot with a line gets the seconds the line needs unless the creator timed the
  shots.
- **One unbroken take** is a run of timed beats of the same move, with no cuts, where it was one
  untimed shot.
- **Speech:** the line is written right after its shot's camera, before the action, since the voice
  comes first in a shot whatever the text says. Japanese names and techniques are in kana.
- **A start frame that is a sheet** (panels, a turnaround, a storyboard) is held for one second and
  cut away from, with a line saying what each panel is; the film's shots start at 1 second. A start
  frame that is one picture is the opening of shot 1.
- **Reference pictures** each get a line with one job ("her face, hair and red coat; not her pose or
  the room") under their @name, which the start rewrites to `@image_N`. The writer is shown them
  (`seesReferencePictures`, `enhancerVisionUrls`): both clients send each picture's address as
  `imageUrl` beside its @name for the models `enhanceSeesReferencePictures` lists. One it cannot see
  it is told not to guess about. A picture of something happening is a moment: one shot names it in
  its `picture` field, and the brief opens that shot on "As in @name." and tells the model to move
  through it (a field, because two of four writers left it out of every shot when it was only a rule).
  A picture a character's look is taken from is never one. Where the pictures are not all drawn
  alike, the main character's decides the medium and the others are redrawn in it.
- **Not asked for:** a rule that lights or frames every shot alike ("every face lit, never a
  silhouette"), which 79 of our 149 prompts carried and the judged films do not.
- **Kept out, because the safety check refuses it:** a character or a world from an existing film,
  show, game or comic by name, minors in action, gore.

A brief for 30 seconds or more is asked for in 800 words: the first Fast writer took 30 to 57 seconds
over 45-second duels (2026-12-26), and an Enhance not followed in the background has 53.
