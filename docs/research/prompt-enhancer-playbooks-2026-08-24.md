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

### Seedance 2 Fast and Mini, and Kling 3.0 Video, the same day

Read in live output on main first (ten probes of Seedance 2 Mini, the default video model, and
Kling 3.0 Video): a stray "Shot 1:" mid-paragraph in a single Seedance clip; a start frame described
back to the model ("The subject is still as pictured in the initial frame."); the creator's "no
text on screen, no logos" gone from a Kling prompt; the sound the planner scripted for a Kling
clip with sound on never written; and one shot of a Kling multi-shot run at 809 characters, where
Kie takes 500.

Sources, each read 2026-12-14 and given here in our own words:

- ByteDance, "Dreamina-Seedance-2.0 series prompt guide"
  (docs.byteplus.com/en/docs/modelark/seedance-2-0-prompt-guide, updated 2026-12-10) and its
  tutorial (docs.byteplus.com/en/docs/modelark/seedance-2-0, updated 2026-12-11). One grammar for
  the three 2.0 tiers, which differ in resolution, speed and price. One camera movement per shot.
  Slow, small, continuous movements with the body part and its degree, and feeling shown as
  behaviour. Exact timing is unreliable, shots are given in order. A file is named by its kind
  and its number within that kind, in request order (Image 1, Video 1, Audio 1). Exclusions are
  written in the prompt, and the guide's own templates are subtitles and watermarks.
- Kling, "Kling VIDEO 3.0 Model User Guide" (kling.ai/quickstart/klingai-video-3-model-user-guide,
  2026-02-06), the prompt guide (kling.ai/blog/kling-ai-prompt-guide, 2026-08-07) and the
  multi-shot guide (kling.ai/blog/kling-video-3-multi-shot-guide, 2026-07-28). Building blocks in
  the order subject, action, scene, camera, lighting and mood; the setting first is advice for a
  sequence. Each speaker is named and paired with their line, the delivery noted beside the name.
  Speech is native in five languages, and an accent is tagged on the speaker. Ambient sound is
  part of the scene. Kling's API page says a prompt may hold what is not wanted.
- Kie, `kling-3.0/video` (docs.kie.ai/market/kling/kling-3-0; our figures are in
  `ugc-mobile/lib/model-catalog/provider-prompt-limits.ts`): the prompt 2,500 characters, a
  multi-shot run at most five shots, each a prompt of its own of at most 500 characters and 1 to
  12 seconds, and each `@element` counted as 37 characters.

What changed:

- **Seedance 2 Fast and Mini lose the limits no source gives** ("at most three shots, one or two
  characters", "skip heavy VFX", "no pore-level detail") and get ByteDance's rules for every 2.0
  tier. The one rule of ours that stays is labelled as ours: fit the action to the clip, from
  published tests in which a four-beat brief was squeezed at 5 seconds. Seedance 2 and its Fast
  tier no longer say time stamps "break the output"; the guide says only that exact timing is
  unreliable.
- **No "Shot 1:" in a single clip**, for the playbooks whose compiler owns the labels
  (`ownsShotLabels`: Seedance 2, its Fast and Mini tiers, Kling 3.0 Video). Their planner is told
  to write no shot label at the head of a field, and one there is dropped. Only a label goes
  ("Shot 1:", "Shot 1 (5s):", "Shot 1 - "): "Shot 50-200mm zoom" stays, and so does a field that
  holds a sequence of its own (a second "Shot 2:" later in it). Kling O3, Seedance 1.5 Pro and
  LTX, whose own rules ask for labels in the text, are as they were.
- **A start frame is not described back.** With a frame attached, the planner of the shot that
  frame starts is told to leave `startState` and `environment` empty unless the creator asked
  for the place to change. A later shot of a multi-shot run is not told so.
- **The creator's exclusions are kept**, for the models whose vendor takes an exclusion in the
  prompt (`inlineExclusions`: Seedance 2, its Fast and Mini tiers, Kling 3.0 Video). Their plan
  has an `exclusions` list, compiled as a closing sentence ("No on-screen text, no logos."). An
  exclusion is kept only where every thing it names follows one negation of the creator's
  prompt, in that negation's own clause and outside quotation marks. So "a woman without makeup"
  keeps "no makeup" and not the planner's "no camera shake"; a negation inside a spoken line
  rules nothing out; "no more than three people" excludes nobody. A list after one negation is
  kept whole where it closes as a list does ("no text, logos or watermarks"), and "no hat, red
  scarf" rules out the hat alone. "Or" carries a negation on; "and" carries it only to a bare
  name ("no text and logos"), since after "and" a creator as often asks for something ("no
  music and add subtitles"), and a thing ends at "with", "add", "just", "only", "plus" or
  "instead" ("no music with subtitles"). Six at most, a repeat once (two wordings of one ban count as
  one), a shouted list in lower case. Every other model's plan is as it was.
- **How a Seedance 2 prompt closes.** A ban the creator wrote on subtitles, captions, on-screen
  text or a watermark is always written, whatever the planner listed; it is read from what
  their negations rule out, so "without a watermark" and "don't show any subtitles" count. The
  app's own "No subtitles" is the guide's ban for a talking clip, so it is added only where
  someone speaks, the creator's prompt has no word that may ask for words on the picture
  (caption, subs, text, sign, poster, price, credits, hashtag and the like, read outside
  quotation marks), the prompt reads as English (the word list is English), and every string
  they quote is the spoken line. "No watermark" closes the
  prompt unless the prompt speaks of a watermark. What the planner wrote in a field does not
  decide either half, except that a ban already written there is not written twice.
- **Kling 3.0 Video**: the playbook opens on the subject and calls no order official; the
  multi-shot rule gives Kie's limits in place of "2 to 4 seconds"; dialogue is
  `Speaker (delivery): "line"`; the unsourced "Immediately" for turn-taking is gone. The compiled
  prompt is held to 2,500 characters, and one shot of a multi-shot run to 500 (512 on Kling O3),
  by what each sentence is worth: the creator's line, their exclusions, a sentence that names
  one of their `@handles` and the first sentence of the action stay; the action's later
  sentences go before the camera's, and the planner's dressing first. What a safeguard will
  append (a handle no kept sentence names, a quoted string none holds) is given its room inside
  that fit, also for a shot that fits before the safeguard appends, and the safeguarded prompt
  is held to the cap once more for the model it was compiled for
  (`applyPromptEnhancementSafeguardsWithMetadata` takes the model; the hold is for the Kling
  shot models alone, whose caps are Kie's own, and no other model's budget is treated as a
  limit). A shot sent on
  its own no longer ends "Cut to shot 3.".
- **A Kling clip that makes sound is written its sound.** The shot compiler wrote no `audioCue`,
  so a clip with sound on got none of the planned ambience. It is written where the run has
  sound on, and for Kling 4.0, whose clips always have audio.

Not done here, each needing a paid run to settle: Seedance's `{line}` against quoted dialogue and
its `<effect>` and `(music)` marks, "Shot N:" beats for a longer Seedance clip, and compiling the
app's `@handle` legend to "Image 1" at the start. Kling O3's and Kling 4.0's own playbook rules
are untouched.

Known and left as on main: a whole Kling sequence compiled as one prompt (multi-shot with no shot
index) writes neither the spoken line nor the sound, since the plan does not say which shot
speaks, so the safeguard still appends the line as exact text; the gate on exclusions reads
English negations only; and a line narrated after a list of verbs ("turns off the valve, looks up
and says, …") can be written twice.

## Per-model quick reference

See `src/lib/prompt-enhancer-playbooks.ts` (the registry is the reference) and
the research memos for per-claim sources. The full per-model report with
templates lives in the "Enhancer Playbook 2.0" artifact from the research pass.
