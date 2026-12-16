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
- **Scorecard** (2026-12-15): `npm run eval:enhancer:scorecard`
  (scripts/ops/enhancer-scorecard.ts, cases in `enhancer-scorecard-cases.ts`, checks in
  `enhancer-scorecard-checks.ts`). A fixed prompt set with a case or more for every playbook,
  each answer scored by code: the plan follows its schema, exact text and a spoken line are
  kept (the line once), the creator's handles are kept and none is invented, what was asked for
  is still there, nothing is drawn that was not asked for, a silent run has no sound, the word
  budget and the provider's character cap hold, and the prompt is in its profile's grammar. The
  same cases every run, so two branches, two writers (`--writer gemini-3.6-flash,gpt-6.1-terra`)
  or two days compare, and an ask the provider fails is counted, not skipped. `--dry` calls
  nothing. It needs only `KIE_AI_API_KEY`, spends language-model calls and no media run, and
  records nothing in any database. What a writer kept (exact text, a spoken line, handles) is
  read on the compiled prompt, before the safeguards put back what it lost. A playbook the set
  has no case for is scored by a generic case (its id ends in "/generic") until it gets its
  own. Read the summary's "Failed checks" by eye before acting on a number: a check is a
  pattern, and the eval above is still where a change is read.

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

### HappyWan, Wan 3.0 and MiniMax H3: their own grammars, the same day

Each of the three publishes a prompt grammar of its own, and all three were written the Wan 2.2
open-source rewriter's single paragraph (HappyWan, Wan 3.0) or a "0-5s:" timeline with one
"Audio:" line (MiniMax H3). Read in live output on main: a 20-second HappyWan story as one
paragraph of 200 words, the creator's "no subtitles" gone, two speakers' lines after the scene
with no shot to say them in, and H3 told "accurate lip sync", a phrase no MiniMax page has.

Sources, each read 2026-12-14 and given here in our own words:

- Alibaba, "HappyWan: A Practical Guide" (the DingTalk document the owner linked,
  alidocs.dingtalk.com/i/nodes/R1zknDm0WR6XzZ4LtdwoeGKlWBQEx5rG, last edited 2026-12-08) and its
  Model Studio mirror. A prompt is an overview sentence, the overall setup, then shots by number
  or time, each with its subject, action, camera and audio; exclusions are plain phrases in the
  prompt. Speech goes in corner brackets after the speaker and the delivery, effects in braces,
  and straight quotes are kept for words on the picture. At most about five English words a
  second.
- Alibaba, "wan3.0 Video Generation Prompt Guide" (Model Studio, updated 2026-12-11). An overall
  description, then shots written `Shot 1 [0-3s]`, two to five seconds each and end to end; a
  one-take clip says "Generate single shot" on its first line; a line is the speaker, "says",
  the tone in parentheses and the line in quotes, followed by "Lip sync"; "No dialogue" is
  written out where nobody is to speak, since the model may add speech; exclusions close the
  prompt.
- MiniMax, the H3 prompt-writing guide published with the open weights
  (huggingface.co/MiniMaxAI/MiniMax-H3, `docs/VIDEO_PROMPT_WRITING_GUIDE_base_en.md`) and the
  model card beside it. Three labelled fields: the shots (`[Shot 1]` with no time, each later one
  opened by its cut time), the soundscape, and the score. A speaker has an id and the line sits
  in a dialogue mark with its language. The model card says the form is what the model was built
  to read. Kie's H3 pages expose no rewrite step and say audio cannot be turned off.

What changed:

- **Two compiler profiles.** `shot-script` (HappyWan, Wan 3.0): what holds for the whole clip
  (the overview, the place, the look, the pace), then one numbered shot per beat with its
  seconds, the sound, and the closing exclusions; a clip of one beat is one paragraph with no
  label, opened by its overview. `h3-fields` (MiniMax H3): the three fields, the light and the
  look in the first shot. The planner writes the sentences. The labels, the seconds or cut
  times, the field names and the marks around a spoken line are written by the compiler, in
  each model's own dialect.
- **Seconds only where they are known.** A shot's seconds are written where the run or the plan
  states the clip's length and every shot gets a second or more; otherwise the shots are
  numbered and given none. A shot the planner left empty gets no label. H3's cut times need the
  length, so an H3 clip of unstated length, or with more shots than seconds, is the timeline.
- **Each shot has its own `dialogue`** in these plans, and the compiler writes the line after
  the shot's action: HappyWan's in corner brackets, Wan 3.0's in quotes with "Lip sync." after,
  H3's in its dialogue mark with its language (the planner's tag where it names one, else read
  from the line's script, else English). A line the shot's text already speaks, by the proof
  the other compilers use, is marked there and not written again, and the text is read before
  its label is put in front, since behind "Shot 2 (4-8s):" none of the proof's shapes held. A
  form that proof does not know leaves the line written twice at worst, never lost.
- **What is a line.** Only a `dialogue` with a quoted line or the shape `Speaker: line`. A field
  that says nobody speaks ("No dialogue.", "(no speech)", "Silent.") is dropped; any other
  field with neither is written as the sentence it is; and words for the picture, which the
  planner's own rule sends to `dialogue` when the creator quoted them ('The sign on the door
  reads "OPEN TODAY"'), stay a sentence in straight quotes: that is a lead whose subject is
  something words are written on, so a person who shows, reads or stands by such a thing still
  speaks ("The presenter, showing the bottle, says"). None of the three counts as someone
  speaking. A line written in its own language's marks (「…」, «…», „…“, single quotes, a
  full-width colon, or the planner's own `<d>` mark) is read as the line and marked once.
- **Exclusions**: both Alibaba models keep the creator's own (`inlineExclusions`) and close as
  Seedance does (the creator's own bans, "No subtitles" for a talking clip under the narrow
  rule, "No watermark"). Wan 3.0 adds "No dialogue" only where the creator ruled speech out
  ("no dialogue", "no talking", "nobody speaks"; not "no voice-over" or "no narration", whose
  creator wants the people in the scene heard) and the run makes sound: the app does not judge a clip silent by itself, since most prompts in
  which people talk give no line and name no verb of speech.
- **Budgets**: the word target follows the clip's length (`wordsBySeconds`; the figures are
  ours, the guides give none), and each prompt is held inside Kie's limit (HappyWan and Wan 3.0
  19,000 of 20,000 characters, H3 6,500 of 7,000).
- **Gone**, with no source: "at most four aesthetic settings", "one beat per five seconds", "a
  single unbroken scene", "rewrite legible in-video text and word-accurate lip-sync" (HappyWan,
  Wan 3.0, from the Wan 2.2 rewriter); "accurate lip sync for [speaker] only" and "this model
  honors closing exclusion sentences" (H3); "no server-side extender runs" (Wan 3.0, unproven).

Kept as it was, each for want of a paid run: how an attached file is named (`Image1`; HappyWan's
guide says `@Image1`, which the start would refuse as an unknown mention, and Wan 3.0's says
`Image 1`); and an H3 run from a frame or from reference files, which has more grammar in
MiniMax's guide (an alignment line, subject definitions) that nothing has shown Kie's endpoints
to read. Those H3 runs compile to the timeline they had, from a plan made ready for it
(`h3PlanForTimeline`): the score joins the audio line, a line held only in a shot is written,
and the `(S1)` voice ids are taken out.

Known and left: H3 has no place for a creator's exclusions (MiniMax's guide gives none, and the
timeline before it wrote none); a prompt cut at its character cap is cut from the end, which
for these three is the sound and the exclusions (it takes a plan several times the word target);
two speakers' lines repeated in the sound cue are written in both places, as before; and a
quotation inside a spoken line is read as a second line.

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

### The rest of the December research, 2026-12-15

The changes the research's summary listed after the first five pull requests, each from the
vendor's own guide where one exists (the memos are in the December research archive), and
labelled as ours where none does.

Images:

- GPT Image 2: OpenAI's guide orders a brief scene, subject, details, constraints. The compiler
  no longer closes every brief with "Use case: polished creative image."; a run with a stated
  purpose says it in the Scene line ("Intended for a creator-style social ad."). The rules add
  OpenAI's photography wording, numbered pictures with one role each, and that masks,
  transparency, resolution, quality and image counts are settings, never words. Cap 19,000
  characters, under Kie's 20,000 (a safeguard's restored text may follow the trim).
- Seedream 5 Pro (and Flash and 5.5, which read its rules): flaws named in positive words; an
  exclusion is a plain fact of the picture, never "unless specified" or a note to the app.
- Seedream 5 Lite: "Generate four images: Scene 1…" returned one picture split into a 2×2 grid
  with "SCENE 1" to "SCENE 4" drawn on it (paid test T7). Asked for a set, the planner now
  describes one picture of unlabelled panels.
- FLUX.3 Klein: 80 to 200 words (BFL's guide reads whole captions). A 170-word caption was
  followed nearly item by item with Kie's rewrite on and off (paid test T4).
- MiniMax H3 Image: 120 to 350 words, as MiniMax's examples run.
- Qwen 3: edit references are "image 1", "image 2" (Alibaba's wording; "Picture N" had no
  source); a layout may run to about 600 words, under the 4,800-character cap, with real words
  for a menu or sign the creator left unwritten.
- Wan 2.7 Image: "text renders in 12 languages" was a press release's figure; the rule now keeps
  the creator's language and script.
- Ideogram Character: no source says hair is inside the identity mask; the rule now says to
  state hair either way.
- Nano Banana 2, Lite, Pro and 3: the word budgets are labelled ours (Google publishes none),
  and an edit is short (20 to 70 words; Lite 15 to 50; Pro 25 to 80).

Video:

- PixVerse V6: its own guide's three sentences in 50 to 80 words (subject and action; one camera
  move with a light or lens cue; what stays steady), dialogue as language, speaker, tone and
  quoted line, styles as visible traits, praise words replaced by what is seen. Cap 4,800.
- Vidu Q4: 60 to 200 words, beats in order with "then" (the "at N seconds" beats are Scenario's
  tested prompts, not a Vidu guide's: see 2026-12-16 below), one
  continuous camera path unless the creator asks for a cut, an Audio line tying each sound to
  its source and "no music" unless music is wanted. Cap 19,000.
- LTX 2.5: the `prose-cuts` profile, one paragraph in Lightricks' order — the first shot's scale
  and viewpoint, the scene and its light, then each planned shot in turn (from the second on its
  cut named in prose, "A hard cut to a close-up of…" where the shot opens on a framing, "A match
  cut." before a shot that opens on a sentence, then its action, its camera and the line said in
  it), then the sound as a sentence with no "Audio:" label. The planner is asked for one shot, or two to four when the
  creator asks for cuts. On Kie the "Shot 1/2/3" form invented a spoken line and moved one
  character's raincoat onto another (paid test T6). Word target 100 to 220.
- A run whose sound the creator switched off no longer gets its spoken line written as a sentence
  (a line no one hears is drawn as mouthing or a caption). A request that says nothing of the
  sound, as an agent's `enhance_prompt` does, keeps the line.
- Veo 3.1: "one primary subject" had no source and is gone; "one scene per clip" is Google's.
- Hailuo 2.3: "at most two camera phases" had no source; moves run in the order written.
- HappyHorse 1.1: cap 4,800 with a Chinese character counted as two (Alibaba and Kie take
  5,000 characters, or 2,500 of Chinese). The trim finds its cut by that count and cuts text
  written without spaces at its last sentence or clause mark.
- Kling 3.0 Motion Control: the "official stabilizer sentence" is Kie's default prompt text,
  not Kling's guidance, and may close a short prompt but never replace the scene.
- Wan 2.7, Grok Imagine Video, Kling 4.0 and Kling O3: the beat rates and O3's four-shot cap are
  labelled house pacing rules.

Audio: Text-to-Dialogue V3 keeps its 40 to 700-word target and 4,900 cap: the creator's script
is tagged, never shortened, even where ElevenLabs calls about 2,000 characters a request
reliable.

What the paid tests settled besides (archive `paid-tests-2026-12-15`): Kie's rewrite switches
did no harm to a full prompt (FLUX.3 Klein's `enhance_prompt` and Qwen 3's `prompt_extend`,
each on and off with the same prompt: both read every quoted line exactly, and the rewrite-on
runs held the described objects at least as well), so the app keeps them on and no catalog
release is needed. Seedream 5.5 with `background: transparent` returned a PNG with an alpha
channel (39% of its pixels fully transparent).

### Kling 4.0 and Seedance 2.5 as shot scripts; Vidu Q4 stays one clip, 2026-12-16

The last piece of the owner's per-model work (2026-12-14: "very specific and accurate prompt
based on each of the models"): a shot-by-shot prompt for each model whose own guide lays a clip
out in timed parts. Read on main first: Kling 4.0 was one paragraph with every spoken line at its
end, after the sound; Seedance 2.5 a "0-5s:" timeline whose lines all went into one "Audio:" line
after the last beat (in a live run the line was said twice and the next sentence ran on from its
closing quote).

Sources, each read 2026-12-16 and given here in our own words:

- Kling AI, "Kling 4.0 Model User Guide" (kling.ai/quickstart/kling-4-model-user-guide, dated
  2026-11-04). Write what should appear, with few abstract words and few negatives; the two
  exclusions it names as worth writing are subtitles and background music, which the model may
  otherwise add. A prompt is laid out as the assets' roles, the overall setting (the scene and
  its textures, the style, the camera's tone), a sequence of events in segments of seconds
  (what is seen, the action and the emotion, then the camera and details, then the closing
  shot), then the audio (dialogue or voice-over, ambience, music, effects). Clips run 3 to 30
  seconds and its storyboard splits a clip into shots by default, with no switch: its single-take
  and first-and-last-frame examples say in words that the clip is one continuous shot with no
  cuts, and its multi-shot examples open a segment on "Cut to". A line is quoted in its own
  language after a sentence naming who says it and how, one speaker at a time; a clip with no
  speech says so in its audio. Its FAQ: a longer prompt is not always a better one.
- Kie, Kling 4.0 reference-to-video and keyframe-to-video (docs.kie.ai/market/kling/…): a prompt
  of up to 8,000 characters and its `@` mentions; nothing about segments.
- ByteDance, "Seedance 2.5 Prompt Guide" (BytePlus ModelArk,
  docs.byteplus.com/en/docs/modelark/seedance-2-5-prompt-guide, updated 2026-12-15, after the
  December memo's read). Assets referenced in upload order with their purpose, a one-sentence
  summary, then the plot as a shot list ("Shot N") or a timeline in whole seconds, either one,
  each part with its picture, camera, action, line and sound; ranges end to end, neither too
  full (extra cuts) nor too thin (the model improvises); no time stamps for a fast repeated
  action. Negatives work for subtitles and sound ("No subtitles"; "No BGM", the scene's own sound
  only; "No audio") and, in its storyboard example, as a block of looks to exclude. Its longest
  example is a shot list, `Shot 1 (0-3s):` and the shot size, each line in its shot as
  `Dialogue (speaker): "…"`. Its FAQ on burnt-in subtitles: never repeat a line's words after it,
  never give single words a tone or action of their own, and where lines want different
  deliveries write `<speaker>'s line (<emotion>): …`. Seedance 2.0 reads shot numbers only; 2.5
  also reads whole-second stamps.
- Kie, Seedance 2.5 (docs.kie.ai/market/bytedance/seedance-2-5): up to 20,480 characters,
  `generate_audio` on by default; no prompt grammar.
- Vidu Q4: Vidu's own Q4 pages (platform.vidu.com, the Q4 preview's reference-to-video and
  image-to-video, and its update notices, the newest of 2026-10-07, Q4's launch) give limits
  (20,000 characters) and call its camera switching automatic, and no Q4 prompt guide has been
  published since the December memo looked (`13-vidu.md`). Kie's Q4 page asks for inputs by
  order ("reference image 2"). The timed beats ("at two seconds…") are Scenario's tested prompts,
  a host's, not Vidu's.

What changed:

- **Kling 4.0** (and Kling 4.0 Flash, which reads its playbook) is a `shot-script` with a dialect
  of its own. A clip of two beats or more: the overall setting, then one segment per beat
  labelled with its seconds (`0-5s:`), its action and camera and, in the segment it is said in,
  the line as `Speaker (delivery): "line"`; a cut the planner names in a shot's transition opens
  the next segment (`5-10s: Cut to …`); then `Audio:` and the sound, what stays the same, and the
  creator's exclusions with, for a talking clip, no subtitles. A clip of one beat is one
  paragraph opened by "One continuous shot, no cuts.", unless the creator or the plan names a
  cut; "No dialogue" closes a clip whose creator ruled speech out. Word targets by length are
  ours (Kling gives none): 40 to 100 words up to 5 seconds, 90 to 250 up to 15, 180 to 350 up
  to 30. Gone: the house rate of a beat per five seconds, the `[Speaker, tone] says:` form, and
  "fold avoidances into positive phrasing" (the guide names two exclusions worth writing).
- **Seedance 2.5** is a `shot-script` with ByteDance's shot list: `Shot N (a-bs):`, each line in
  its shot as `Dialogue (speaker): "…"`, or `<speaker>'s line (<emotion>): "…"` where the planner
  gave a delivery; a line the planner already wrote with its own verb of speech stays as written.
  The sound closes the script as a sentence with no label, as the guide's examples close; with
  sound on and nothing scripted, "Natural ambient sound only, no BGM.". The planner is told the
  FAQ's two rules against burnt-in subtitles.
- **Vidu Q4** keeps `single-clip`: its maker publishes no grammar of shots for Q4, and the brief
  was to follow each model's own guide. Scenario's timed beats would need a same-prompt paid test
  before they replace "then".
- In every shot script (HappyWan and Wan 3.0 too), a line quoted with no stop of its own now ends
  its sentence, so the next sentence no longer runs on from its closing quote.
- The `timeline` profile keeps Kling 4.5 Preview (added on main the same day) and MiniMax H3's
  fallback for a run from a frame, where the tests that read Seedance 2.5 as a timeline now point.
  The scorecard reads Kling 4.0's segments and has three new cases (`kling-4.0/one-take`,
  `kling-4.0/sequence`, `seedance-2-5/dialogue`).

How it was judged: the scorecard, seven cases of the three models, three runs each, on main and
on the branch, language-model calls only, with the Kie key alone in the process. Kie's Gemini 3.6
Flash, the enhancer's first writer, answered every ask that morning (07:30 to 08:00 IST) with an
internal error, so the runs used GPT 6.1 Terra, the enhancer's fallback writer. Main passed 20 of 21 (a Seedance talking
run wrote its line twice); the branch passed 21 of 21. By eye, the branch's first Kling run with
a cut asked for ("…, then cut to her sprinting…") left the cut out: the planner had named it in
the shot's transition, which the shot script did not write. Written at the next segment's head,
it appeared in three runs of three, and no other Kling case gained a cut. Every plan and prompt
is in the December research archive, `shot-scripts-2026-12-16/`.

## Per-model quick reference

See `src/lib/prompt-enhancer-playbooks.ts` (the registry is the reference) and
the research memos for per-claim sources. The full per-model report with
templates lives in the "Enhancer Playbook 2.0" artifact from the research pass.
