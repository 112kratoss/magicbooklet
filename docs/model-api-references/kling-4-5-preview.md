# Kling 4.5 Preview — verified provider evidence (2026-12-16)

Captured on 2026-12-16 from `https://docs.kie.ai/market/kling/v4-5-preview-text-to-video.md` and
`https://docs.kie.ai/market/kling/v4-5-preview-image-to-video.md` (OpenAPI bodies) and the market
page `https://kie.ai/kling-4-5` (`pricingDesc`). Raw copies:
`UGC copy/archive/kling-4-5-preview-2026-12-16/evidence/`.

## Provider ids

| Shape | `model` enum | `required` |
| --- | --- | --- |
| Text | `kling-4.5-preview/text-to-video` | `prompt` |
| Start frame, optionally an end frame | `kling-4.5-preview/image-to-video` | `first_frame_url` |

Zero-cost probes on 2026-12-16 (`input: {}`): text-to-video answered 422 "prompt is required",
image-to-video 422 "first_frame_url is required" (live, no task created), and
`kling-4.5-preview/bogus` 422 "The model name you specified is not supported".

There is no reference-picture, clip, element or voice endpoint: the app offers text, a start
frame, and a start frame with an end frame.

## Inputs

### `kling-4.5-preview/text-to-video` (`additionalProperties: false`)

- `prompt` — `minLength: 1`, `maxLength: 52000` (t2v:127-148). "Up to 52,000 characters if the
  prompt is all English, up to 22,000 characters if it contains no English. For mixed text,
  (English characters ÷ 52,000) + (other characters ÷ 22,000) must be 1 or less." The app holds
  the prompt to its ceiling, 20,480 characters (`GENERATION_PROMPT_CEILING`), which is under both
  figures, so no prompt the app accepts is refused for its length.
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

Audio: "Audio is generated together with the video; there is no switch to turn it off" (both
pages' descriptions). No sound control, and the enhancer's playbook writes dialogue and sound.
Kie does not rewrite prompts on its side (no `expand_prompt` or `prompt_extend` field).

## Price (`pricingDesc`, 2026-12-16), credits per second of output

```
480P: 8.8 credits/s ($0.044), 1080P: 35.4 credits/s ($0.177) — 10% below Kling's current
official price. Billed per second of output video (3–45 s). If duration is omitted, billing uses
the length the model applies (the length stated in your prompt, or 30 s).

Limited-Time Offer: these prices follow Kling's current promotional pricing and will change when
the promotion ends. High-tier top-ups come with bonus credits that lower the effective price by
about 10%.
```

One rate per resolution, text and frames alike, audio always included.

**Pinned: 8.8 (480p) and 35.4 (1080p) credits per second**, the offer's figures. The page marks
them limited-time but states no full price and no end date, so README rule 5's undiscounted rate
cannot be worked out. The owner chose on 2026-12-16 to pin Kie's current rates and ship a
repricing release the day the offer ends: re-read `kie.ai/kling-4-5` daily until the qualifier
goes, and emit a release that lists only `kling-4.5-preview` when the figures change.

Examples: 5 s at 480p = 44 credits; 5 s at 1080p = ⌈177⌉ = 177; 45 s at 1080p = 1,593.

## Not offered

- `auto` aspect ratio: the six fixed shapes cover it, and `auto` reads a ratio from the prompt.
- An omitted `duration` (the prompt's length, or 30 s): it cannot be priced before the run.
- Rendering a 480p draft at 1080p from the draft (offered on other platforms; Kie's two endpoints
  have no draft id field), so a 1080p run is a fresh generation at the 1080p rate.

## Prompting

Kling publishes no prompt guide for 4.5 Preview (searched 2026-12-16 and 2026-12-17). Its page for
the model (kling.ai/feature/kling-4-5-preview, read 2026-12-17) says a prompt may run to 16,000
tokens and set the shot order, the framing, changes of view, each character's actions, the lines
and the pacing; a multi-shot sequence is written in order with where it cuts; each speaker's lines
can carry their language and accent; with frames, the prompt says how the subject and the camera
move from the opening toward the ending. Runware's and Pika's guides (read 2026-12-16, links in
`UGC copy/archive/kling-4-5-preview-2026-12-16/README.md`) agree, and settings (length, shape,
resolution) win over the text.

Since 2026-12-17 the enhancer's playbook (`kling-4.5-preview` in
`src/lib/prompt-enhancer-playbooks.ts`) writes a director's brief, the `sectioned-brief` compiler
in `src/lib/prompt-enhancer.ts`: the shape of two long prompts the owner judged to have made good
films on this model (`UGC copy/archive/kling-4-5-director-brief-2026-12-17/README.md`). Headed
sections, each left out when empty: SCENE, STYLE, LIGHTING, CHARACTERS (one `NAME: look` line each,
the name every shot uses), LOCATION, GEOGRAPHY, WORLD RULES, CAMERA, FIRST FRAME (not with a start
frame), SHOTS, PHYSICS, AUDIO and CONSTRAINTS, which closes on the line of what to leave out. Each
shot runs the seconds the planner gave it ("0-1.5s:", "1.5-4s:"), scaled to the clip and rounded to
half a second; a plain hard cut is said once under CONSTRAINTS, and any other transition opens its
shot. Until then it wrote the `timeline` compiler's equal beats, which MiniMax H3's runs from a frame
still use.
