# Prompt Enhancer Playbooks — 2026-08-24 rebuild

Supersedes the 2026-04-03 playbook snapshot (removed 2026-09-12; see git history). Source research:
`docs/research/prompt-enhancer-2026-08-24/` (seven memos: per-family official
guidance, Kie endpoint specs, labeled community consensus, competitor teardown,
LLM comparison, and published prompt-rewriting evals).

## What changed

1. **Provider LLM**: `gemini-3-flash` → `gemini-3.6-flash` via Kie's
   OpenAI-compatible endpoint (`/gemini-3-6-flash-openai/v1/chat/completions`).
   Same payload shape, roughly double the generation throughput, positioned by
   Google on instruction following. Verified live on 2026-08-24: plain,
   `response_format: json_schema`, and `image_url` vision calls all return 200,
   and the schema-constrained call returns schema-valid JSON.
2. **One registry, one grammar per model** (`src/lib/prompt-enhancer-playbooks.ts`).
   Every live model id resolves to its own playbook + agent; `MODEL_ALIASES` is
   reserved for true grammar twins (qwen3-pro→qwen3, wan-2.7-image-pro→wan-2.7-image,
   imagen fast/ultra→imagen-4, seedance-2-mini→seedance-2-fast, and the
   kling-3.0-video id spelling). The old cross-provider aliases (hailuo→kling,
   qwen→seedream, seedance-2-5→seedance-2, …) are gone — each was teaching the
   model a wrong grammar (bracket camera commands, timestamp support, audio
   behavior all differ).
3. **Dialect compilers**. Image: narrative (nano-banana-2), design-brief
   (pro/seedream/qwen/wan-image/grok-2), labeled-sections (gpt-image-2),
   caption-tail (imagen), prose-photo (flux/grok/z-image), intent-compact
   (ideogram). Video: veo, kling-shot, seedance, single-clip
   (turbo/omni/wan/happyhorse/grok), timeline (minimax-h3, seedance-2-5),
   bracket-camera (hailuo). Word budgets are enforced in code (z-image's hard
   1,000-char cap is sentence-trimmed by the compiler).
4. **Vision-grounded image-to-video**: the web video client uploads the attached
   start/end frames at enhance time (`context.frameImageUrls`, sanitized
   server-side) and the enhancer sees the real frames — the Wan i2v contract
   (dynamics only, delete what the frame shows) is in the scenario rules.
5. **Schema-enforced planning**: planner calls send `response_format:
   json_schema` (ImagePromptSpec / VideoScenePlan); regex extraction survives
   only as a logged fallback (`promptenhancer_plan_parse_fallback`), with a
   retry-without-schema path if the provider ever rejects it.
6. **Audio routing encoded per model**: grok-imagine-video, wan-2.7, minimax-h3,
   happyhorse-1.1, veo-3.1 generate audio unconditionally → compilers always
   script a soundscape or state "no music"; kling-3.0-turbo and hailuo-2.3 are
   silent routes → dialogue/audio cues are stripped.
7. **Negative-prompt routing**: wan-2.7 video now always sends the condensed
   default negative stack (`WAN_VIDEO_DEFAULT_NEGATIVE_PROMPT`); Ideogram's
   server-side Magic Prompt (`expand_prompt`) is disabled whenever the compiled
   prompt quotes literal text (the double-rewrite threat to exact typography);
   everything else stays positive-phrasing-only per official guidance.
8. **ElevenLabs enhancement (backend-ready)**: `medium: 'audio'` is accepted by
   the enhance endpoint with playbooks for TTS normalization (turbo 2.5 /
   multilingual v2 — numbers/dates/symbols expanded, no stage directions),
   v3 dialogue tagging, and SFX foley vocabulary. No UI surface yet: the
   workflow voiceover node takes its script from an upstream prompt node, so
   wiring a button is a workflow-graph design question.
9. **Enhancement levels + undo**: `context.enhancementLevel: 'faithful' |
   'cinematic'` (HunyuanVideo's Normal/Master precedent); the web button gets a
   Full/Light toggle and an Undo chip that restores the pre-enhancement prompt.
10. **Catalog cap fixes** (code catalog + client mirror; the production DB
    catalog needs a release to match): qwen3/qwen3-pro maxImages 10→3,
    ideogram-character 4→1 (Kie uses only the first reference), Kling 3.0
    multi-shot quality gate 6→5 shots (Kie's `multi_prompt` cap; O3 stays 6).

## Follow-up status (updated 2026-08-24, second pass)

- **DONE — Production catalog release for the caps**: revision
  `enhancer-reference-caps-20260824` published and live-verified (qwen3 and
  qwen3-pro max 3, ideogram-character max 1). Serves both platforms via
  `/api/generation-models` with no app deploy.
- **DONE — Imagen 4 sunset handled**: live probes on 2026-08-24 failed with
  provider 500s on both `google/imagen4-fast` and `google/imagen4`, so revision
  `imagen-family-disable-20260824` disables the family on web and mobile
  (entries retained for a clean re-enable). The code catalog keeps them for
  code-source environments.
- **DONE — Hidden-audio affordance**: web shows an "always generates audio"
  note in the Audio settings section, keyed off `ALWAYS_ON_AUDIO_VIDEO_MODELS`
  in `src/lib/client-generation-models.ts`. The app shows no such note: its
  prompt-panel helper sat in a creator-screen branch that could never render
  (deleted 2026-08-27), and the app's copy of the list, left without a caller,
  was removed on 2026-10-13.
- **DONE — Audio enhancement UI**: workflow text-prompt nodes now offer
  voiceover and sound-effect branches as enhancement targets (medium `audio`);
  dialogue-mode voiceover nodes are excluded because they ignore connected
  prompt text at run time. Music nodes stay unsupported (no playbook).
- **DONE — Mobile parity**: enhancement level (Full/Light), Undo, and
  frame-vision URLs shipped in the mobile prompt panel and request builder.
  Reaches phones with the next store release; the backend behavior is live for
  the current app already.
- **Streaming the rewrite**: still rejected — plan-then-compile means the final
  prompt only exists after compilation, so token streaming would show raw JSON.
- **DONE — kling-o3 named multi-image subjects** (third pass, same day):
  provider contract live-verified on `kling-3.0-omni/text-to-video` (2-image
  subject, task 7da3646b6a8362b9aa783c2176d0c71e, successful video). Shipped as
  a `subjectImages` slot in a `subjects` input mode gated on
  `referenceMode=subjects` (catalog release `kling-o3-subjects-20260824`),
  grouped by shared handle in the unified start service, validated 2–4 images ×
  ≤3 subjects in generation-services, mapped to the provider `elements` field,
  and edited on web via the Named subjects card (session-only state; @handles
  feed prompt mentions and the enhancer's preservation safeguards). Mobile
  never sees the mode until its UI can group images — the gating setting is
  unreachable from the catalog-driven mobile UI by design.
- **Live eval harness**: `npm run eval:enhancer` (scripts/ops/enhancer-eval.ts)
  runs fixture prompts through the real provider and checks constraint
  obedience; not part of CI (costs money, needs `KIE_AI_API_KEY`).

## Corrections, 2026-12-14

From a re-read of each vendor's and Kie's current pages (one source line per rule: the page, the
day it was read, what it says in our words) and from reading live output of
`npm run eval:enhancer`.

- **Kling 3.0 Turbo makes sound.** Kie's `kling/v3-turbo-text-to-video` and
  `kling/v3-turbo-image-to-video` pages (docs.kie.ai, read 2026-12-14; our note of them is
  `docs/model-api-references/kling-3-0-turbo.md`) say the output always has an audio track and
  offer no switch for it. The playbook held the route silent, so Enhance took a
  creator's spoken line out. It is now `audioBehavior: 'always'`: the line stays and the sound is
  written, or quiet room tone and no music is asked for.
- **Seedance 2, 2 Fast and 2.5 have a sound switch.** Kie's Seedance pages
  (`docs/model-api-references/bytedance/seedance-2`) take `generate_audio`, and the start sends
  the creator's switch, off where a request does not say. The playbooks held audio unconditional,
  so a run with sound off was still given an audio line. They are now `audioBehavior: 'optional'`:
  with sound on the sound is scripted as before; with sound off, or left unsaid, there is no audio
  line. The creator's spoken line is written either way, once: it is theirs, and left out, the
  safeguard that holds quoted words put it back as "Include the exact text … verbatim", which a
  video model draws on the picture. The same reading of the switch holds for every model that has
  one.
- **A plan's sentences end as sentences.** The planner answers most fields as full, capitalised
  sentences; joined with commas they read "…behind the counter, The barista glides…". A field of
  six words or more that opens on a capital or an `@handle` is now its own sentence; short
  lowercase fragments are joined with commas as before.
- **A spoken line is written once.** The planner often wrote it into the action and the audio cue
  as well as into `dialogue`. A single clip's planner is now told to keep it in `dialogue` alone,
  and the compilers drop a repeat: where the narrative already speaks the line (its words after a
  verb of speech, or in quotes that nothing calls writing), it is kept there, in the wording of
  the `dialogue` field and in double quotes (none for Veo, which draws quoted speech as
  subtitles). Words that only occur in the narrative ("she waves hello") or on a sign are not the
  line being said.
- **A timeline model gets a timeline.** A single clip was planned as "at most one detailed shot",
  so Seedance 2.5 and MiniMax H3 got one time window around every beat, with the planner's own
  stamps nested inside. Their planner is now asked for one `shots` entry per beat (about one per
  3 to 5 seconds) and no time stamps, their playbook rules no longer ask for stamps, and a stamp
  the planner writes anyway is dropped where it is plainly one.
- **Left out of a compiled prompt:** a field that is only the clip's length ("5s"), which is a
  setting of the run, and a Kling shot's title, which is the planner's label for the shot.
- **The eval** has a live case for each of the sound rules and an `--only <text>` filter.
- **The eval writes nowhere.** The enhancer's provider wrapper records slow and failed calls in
  `provider_dependency_events` wherever a Supabase service config is in the environment, and the
  `.env.local` the eval is run with is often production's. On 2026-12-14 this eval's slow calls
  turned production's backend health to "warning" and a release failed on it. The script now
  drops the Supabase config before its first call.

Checked on live output on 2026-12-14 (11 cases, no hard failure). Not checked: what the video
models make of the new prompts, which needs paid runs.

### Images, the same day

Read in live output first: "make her jacket red" on an attached photo came back as 89 words that
described a new portrait, under a file name the planner made up ("input_file_0.png"), with
"Preserve Preserve…" and "Keep Keep…" and "in A serene…".

- **An edit stays an edit.** The image plan has `operation` (create, edit, combine) and `change`.
  An edit compiles to the picture, the one change and what stays the same, and none of a scene's
  fields. Source: Google's image generation guide for Gemini, its editing section (ai.google.dev,
  read 2026-12-14: name the input, change one element, end on what is kept), and OpenAI's image
  prompting guide (read 2026-12-14: "change only X", "keep everything else the same"), which is
  the wording GPT Image gets. A combine opens on how the pictures come together, and its scene
  fields stay empty unless the creator described a scene.
- **The planner is told it cannot see the picture** and how to name it: "the provided image", by
  order ("image 1", "image 2") or by the creator's `@handle`. A file name it makes up anyway is
  rewritten.
- **Each label once.** Anchors and constraints the planner wrote with their own "Preserve" or
  "Keep", or as instructions ("Do not add…", "no watermark"), are written as they read.
- **A scene's sentences end as sentences**, as for video; the planner is asked for full sentences
  (not for the caption-and-tail models), and a setting that is a sentence no longer gets "in".
- **Quoted words for the picture** go where the model's text belongs (GPT Image's `Text:` line)
  even where the planner planned none; before, the safeguard appended them at the prompt's end.

Checked on live output (7 image cases, no hard failure): the jacket edit is 46 words, the removal
53, the combine 31 to 36. Not checked: the pictures the models make from them.

### Seedream 5 Flash and 5.5 leave Lite's playbook, 2026-12-15

Both were aliases of Seedream 5 Lite's playbook ("the Seedream grammar with Lite's budget").

Sources, each read 2026-12-14 and given here in our own words:

- ByteDance's Seedream prompt guide for 4.0 to 5.0 (Volcengine, in Chinese) and its English
  counterpart: one prompt grammar for Seedream 5.0 Pro and Flash, coordinate tags (a point or a
  box) included. Neither covers Lite.
- ByteDance's Seedream 5.5 tutorial (BytePlus, updated 2026-12-11): text-to-image, edits and
  multi-reference work on 5.5 are written as for 5.0 Pro and Flash.
- Kie's pages for the three (our figures: `ugc-mobile/lib/model-catalog/provider-prompt-limits.ts`):
  a prompt of up to 5,000 characters for Flash and 5.5, 2,995 for Lite.

What the alias did: told both tiers Lite's rules, among them that coordinate tags are Pro's
alone, which no source says; cut their compiled prompt at Lite's 2,900 characters; and warned a
creator whose own prompt passed 2,900 that it "exceeds the limit for Seedream 5 Lite".

What changed: `seedream-5-flash` and `seedream-5.5` are playbooks of their own
(`seedream5ProGrammarTier`), each Seedream 5 Pro's rules under its own name with a 4,800
character cap. Lite and Pro are as they were.

Not done: Seedream 5.5's transparent output. Its tutorial says to ask for a transparent
background in the prompt, but the app does not send 5.5's `background` field and nothing has
shown what Kie returns without it, so no rule tells the planner to ask.

The other three aliases the December research called real differences stay aliases, because the
difference does not reach the prompt today:

- `qwen-image-2.1` (of `qwen3`): the two differ in a negative-prompt field, in how many
  references they take and in transparency. The app sends neither model a negative prompt, a
  run's reference count comes from the run, and no rule of the playbook states one.
- `grok-imagine-video-1.5` (of `grok-imagine-video`): 1.5 adds a frame pair and a switch for
  audio. The frame-pair rules come from the run, not the playbook, and the app does not send
  the switch, so every clip still has audio, as the playbook says.
- `pixverse-v6-max` (of `pixverse-v6`): Max takes no references, so the playbook's rules for a
  reference run never apply to it.

## Per-model quick reference

See `src/lib/prompt-enhancer-playbooks.ts` (the registry is the reference) and
the research memos for per-claim sources. The full per-model report with
templates lives in the "Enhancer Playbook 2.0" artifact from the research pass.
