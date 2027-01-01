# Workflow canvas: every tool the app offers (audit and plan, 2026-11-30)

Status: steps 1–7 shipped. Steps 1, 2, 3 and 7 shipped on 2026-12-01 (#987, #989, #993, #994). Steps 4, 5 and 6 shipped on 2026-12-02 (#1002: take a frame, trim; #1004: join, add an audio track; #1009: split at the cut), built on the owner's §5 answers of that day ("Yes, build them": the three proposals stand, recorded there). #1015 (2026-12-02) fixed a race that could leave a card's points unusable right after a canvas loaded. Step 8 (a canvas output into Creations) waits until the owner asks.

Owner's goal (2026-11-30): "the canvas should be available for many things, like all the tools that's possible should also be included in it". Two tracks were split that day: the canvas becomes the power tool (this plan), and one-tap templates are built as code presets on the generation path by a sibling session ("Templates as code-based presets"). The canvas stays the lab where a preset's recipe is tried first. Nothing here touches the presets' tables, screens or the `/templates` pages.

PR #985 (merged 2026-11-30 as `8447c027f`) is the base of everything below: it draws IMAGES, VIDEOS and AUDIO points on the video step where the connection rules take them, refuses image references in multi-shot, counts clips as references on every model and uses each model's own clip limit.

## 1. What the app offers

| Tool | Where | Models | Inputs |
|---|---|---|---|
| Image | `/create-image` | 28 (Nano Banana ×4, GPT Image ×4, Seedream ×5, Qwen ×4, Wan ×2, Imagen ×3, Ideogram ×2, FLUX ×2, Grok ×2, Z-Image, MiniMax H3 Image) | prompt; 0–16 reference pictures by model, each nameable as an @handle; quality mode (Ideogram, Grok); Ideogram Character needs one picture |
| Video | `/create-video` | 25 | prompt or multi-shot prompts; per model a Frames side (start, end) and a References side (pictures, clips, tracks), see the table in §3; Kling 3.0 named video elements beside frames; Kling O3 named subjects (2–4 pictures each, up to 3, also across multi-shot shots); Gemini Omni Video prepared voices and characters; Gemini Omni Video and 1.1 Flash take one clip up to 30 s (the edit case) |
| Motion | `/create-motion` | Kling 2.6, Kling 3.0 | one picture, one clip (3–30 s), prompt, orientation, 720p/1080p |
| Prompt enhancer | every creator | — | per medium and model |
| Audio | canvas only | ElevenLabs TTS Turbo 2.5, Multilingual v2, Dialogue v3, Sound Effects v2 | text or dialogue turns; SFX length, loop, influence, format. No creator page has audio, and the app has no music model |

All 55 production models (release `2026-11-14-kie-models`) are in the code registry, and the canvas's model pickers list every published one (`getModelOptions`, from the catalog summaries).

## 2. What the canvas does today, by layer

| Layer | Where | State |
|---|---|---|
| Node kinds | `WorkflowNodeKind` | text, image/video/audio input, image/video/motion generate, voiceover, sound effects, approval, note, group. `music-generate` exists but is not in the palette and its run is blocked |
| Points drawn | `WorkflowCanvasNodes.tsx` | image step: prompt, references. Video step: per PR #985. Motion: picture, clip, prompt |
| Connection rules | `validateWorkflowConnectionForGraph` | per-model pictures, clips, tracks (PR #985); frames by a hand list, see gaps |
| Run check | `inspectWorkflowNodeCapabilities` | counts, multi-shot, Seedance clip seconds, motion clip ceiling |
| Runner | `executeWorkflowRunnableNode` | image, video, motion through the start services or the catalog path; voiceover and SFX; music refused |
| Canvas price | `planWorkflowStepPrice` | image, video, motion quoted; voiceover and SFX "priced when they start"; a clip of unknown length leaves its step unpriced |
| Published templates | `validateWorkflowTemplateAuthoringGraph`, `template-graph-compiler.ts` | text, image/video input, image/video generate, approval only; the price is fixed at publish, so a step billed by input seconds cannot be priced |

## 3. Gaps

### 3.1 Video frames do not follow each model (14 of 25 models)

The canvas decides frames by a hand rule ("Start for all but Seedance 2; End also not for Grok Imagine Video or multi-shot"). The server's table (`VIDEO_INPUT_LIMITS`, `getVideoInputLimits`) says otherwise:

| Model | Server frames | Canvas draws | Effect today |
|---|---|---|---|
| Seedance 2, 2 Fast, 2 Mini, 2.5 | start, end | neither | a frames run the server prices and sends (`first_frame_url`/`last_frame_url`; 95 credits for 5 s 480p) cannot be drawn |
| Kling 3 Turbo, HappyHorse 1.1, Hailuo 2.3, Kling O3, PixVerse V6 Max, Vidu Q4, Kling 4.0 Flash | start only | start, end | an end frame is accepted, then the start refuses the step ("supports a start frame only") |
| Gemini Omni Video | none | start, end | frames accepted on a model with no frame slot |
| Wan 2.7, Grok Imagine Video 1.5 | start beside references | start or references | the canvas refuses the combination the server sends |

The other 11 models match. The pictures, clips and tracks columns match the server for all 25 (PR #985).

### 3.2 Run check misses rules the start enforces

All refused only once the step starts:
- clip and track length caps: Seedance 2 family 15 s combined (2.5: 30 s) is checked; MiniMax H3 15 s, Wan 3.0 15 s, Gemini Omni Video and 1.1 Flash one clip of 30 s, Wan 2.7 one voice of 10 s are not;
- Wan 2.7's five references in total, and Gemini Omni's seven weighted slots (a clip takes two);
- a model that needs a picture: Hailuo 2.3 (start image), Vidu Q4 (start frame or a picture), Ideogram Character (one picture);
- Wan 3.0 reference runs at most 15 s; Wan 3.0 and Gemini 1.1 Flash take clips or frames, not both; Gemini 1.2 Flash's frame pair at most 10 s;
- an end frame with no start frame (every model but MiniMax H3).

### 3.3 Inputs the creators have and the canvas lacks

- Kling O3 named subjects (2–4 pictures per @subject, up to 3), and references across multi-shot shots;
- Gemini Omni Video prepared voices and characters;
- music: no tool anywhere in the app, so nothing to add.

### 3.4 Price

- voiceover and sound effects show no price before they run (server tables only, no quote route);
- a clip of unknown length leaves a Seedance 2 or motion step unpriced (expected: the creator sees "priced at run").

### 3.5 Utility steps (none exist)

The owner's template ideas (the cosplay transition and others) need steps that cut and assemble media, not just generate it. Each is a server ffmpeg step: free, no provider, finished inside the run worker. ffmpeg (`ffmpeg-static`) is already bundled into the media routes through `outputFileTracingIncludes`, and `src/lib/video-rendition.ts` and `video-poster.ts` already run it (probe, rendition, poster frame).

| Step | In → out | ffmpeg | Notes |
|---|---|---|---|
| Take a frame | clip → picture | `-ss <t> -frames:v 1` (first, last via `-sseof`, or at seconds) | the last frame of clip A becomes clip B's start frame: chained clips, an "extend" |
| Trim | clip → clip | `-ss/-to`, re-encoded for an exact cut | the output length is known before the run, so the next step can be priced |
| Split at the cut | clip → two clips | scene detection (`select='gt(scene,T)'`, `showinfo`), then two trims | the cosplay "before / after" halves; falls back to a time the creator sets; needs two outputs of one kind |
| Join | 2–4 clips → clip | concat filter after scaling to the first clip's size, fps and sample rate; silent audio filled in where a clip has none | different models make different sizes |
| Add an audio track | clip + track → clip | replace or mix; the track cut or looped to the clip's length | voiceover or SFX over a generated clip |

What every utility step needs:
- a node kind, its points and editor, palette entry, normalisation and serialisation (share and template sanitizers), the planner assistant's vocabulary and the library preview's kind map;
- a run path in `advanceWorkflowRunProgress`: run inline once its inputs are ready, read the inputs through `resolveGenerationMediaSource`, write the output to the creator's storage, end the step `succeeded` with its `outputUrl`, under a time limit; a failure ends the step with a plain reason;
- `FFMPEG_TRACE` added to every route that advances a run: `/api/workflow-canvases/*/run`, `/api/workflow-canvases/*/runs/*`, `/api/webhooks/kie`, `/api/cron/workflow-run-steps` (`/api/cron/backend-jobs` has it), and `build:verify` extended to them;
- caps on input length and size so a step fits the function's time (the cron and webhook routes allow 300 s);
- outputs counted and cleaned up like canvas uploads (`workflow-upload-consumption.ts`, `workflow-upload-cleanup.ts`);
- price 0 on the canvas, and still refused by published templates (their `supportedKinds` stays as it is).

The ffmpeg operations go in one server module (`src/lib/media-edit.ts`, pure argument builders plus one runner) so the presets engine can call the same code for its two-clip recipes instead of writing its own.

## 4. Plan, in order

Each is its own PR on top of #985 until #985 merges, with tests, the local gate, a browser check of what a person sees, a single fresh-context review sized by `AGENTS.md`, and the owner's word before merging.

1. **Frames follow each model** (small, clearly correct; first). `getWorkflowVideoStepInputSides` reads the video creator's own rule (`videoInputSides` over `getVideoInputAffordances` with no descriptor, whose table `generation-model-affordances.test.ts` holds to every model's published slots), with a parity test drawing every model's Start and End against `getVideoInputLimits`; the video step draws Start and End by it, the connection rules and the run check read it; Seedance 2's frames side (frames or references, as the create page); Wan 2.7 and Grok 1.5 keep a start frame beside references; PR #985's "drawn exactly where accepted" test extended to every model.
2. **Run check reads the start's rules** (small). §3.2's limits, said on the step before Run, with tests per rule. Built from the code tables (the run check has no descriptor): the creator's fallback affordances for a required start frame, the shared reference count and the clips' combined length (their parity with the published descriptors is now tested), and `VIDEO_RUN_DURATION_CAPS` for the output lengths of a Wan reference run and a Gemini 1.2 Flash frame pair (held equal to the server's constants); Ideogram Character's picture too. Not checkable before the run: Wan 2.7's 10 s voice, as an audio input carries no length (the runner measures it).
3. **Audio prices on the canvas** (small). Voiceover and SFX priced before they run, from the same tables the start charges by.
4. **Utility steps 1: take a frame, trim** (large: shown to the owner first). `src/lib/media-edit.ts`, the two node kinds, the inline run path, storage, tracing, caps, E2E. As built (2026-12-02): node kinds `video-frame` (first, last, or at a time) and `video-trim` (start, and an end or the clip's end), one clip in each; the worker runs them in `advanceWorkflowRunProgress` through `executeWorkflowUtilityNode` (`workflow-utility-steps.ts`), reading only the account's own stored clip and keeping the result as `<user>/workflow-output-<run>-<step>` in `generated_images` or `generated_videos`; a deleted canvas's outputs are read from its runs and removed under the input files' check (`listWorkflowStepOutputs`); a trim's length is known before its run, so the step after it is checked and priced by it. A cut starts only while its whole time limit fits in the function it runs in, counted from that function's start (`latestWorkflowUtilityStepStartMs`: a trim by 120 s, a frame by 210 s), which every caller passes (the crons, the Kie webhook, the run and approval routes, which say `maxDuration = 300`); it is checked again once the clip is staged, before ffmpeg starts. A cut past it waits for the worker's next pass, and its run's job is kept for that pass even while the run awaits an approval. Not in the AI planner, whose blueprint lays out shot cards only.
5. **Utility steps 2: join, add an audio track** (large). As built (2026-12-02, its own PR on step 4's): `video-join` takes two to four clips on its CLIP 1 to CLIP 4 points and plays them in that order, each fitted to the first clip's size and frame rate (whole with black bars, or cropped to fill), its sound kept and silence where a clip has none; each clip is held to 60 s and all of them together to one upload's worth (staged one after another). A join of up to 60 s is made as a trim is (1920 long edge, `veryfast`); a longer one at 1280 with `ultrafast`, measured to fit its 180 s limit on a shared vCPU (`joinEncodingFor`). A join reads one clip per point, the first, whatever a saved graph holds, and a phone clip stored on its side is read at the size it is shown (its display rotation). `video-audio` takes a clip and a track (an audio upload or a voiceover, music or sound render, read only from the account's `generated_audio`) and puts the track in the clip's sound's place or over it, once or repeated (`aloop`: `-stream_loop` hangs ffmpeg 6 when the clip is a whole number of plays), at a volume from 0 to 200%, always at the clip's length. A join, with its 180 s limit, starts only up to 60 s into its function, and Add audio up to 120 s (step 4's `latestWorkflowUtilityStepStartMs`).
6. **Utility steps 3: split at the cut** (large: a step with two outputs of one kind). As built (2026-12-02, its own PR on step 5's): `video-split` takes one clip and puts the part before its cut on its `video` point (BEFORE) and the rest on a new `video-after` point (AFTER), which every rule reads as a clip (`workflowSourceMedia`). It cuts at the clip's strongest change of picture (ffmpeg's scene score, at least 0.3, scored at a small size, never within 0.5 s of an end) or at a time the creator sets, which is also the fallback when no change is strong enough or the scan runs out of time. The cut falls half a frame before the new shot's first frame; the parts are made one after the other as two trims sharing one trim's time and room, and each must have a picture. A node now has outputs per point: the AFTER part is kept in `runState.outputs['video-after']` and the step's `output_snapshot.outputs`, read by `getNodeOutputUrlForHandle` wherever an edge's source is read (inputs, references, readiness, a utility step's clip), and removed with the canvas. Each part's length is known before the run when the creator set the cut, so the step after it is checked and priced by it.
7. **Kling O3 named subjects and multi-shot references** (medium). Built as a SUBJECTS point on a Kling O3 step: pictures whose sources share an @handle make one subject (2 to 4 pictures, up to 3, 12 in all), named in the prompt and in every shot by its handle, replacing frames and reference pictures as the start requires; quoted in the `subjects` mode by its pictures and sent as `klingSubjects`, as the creators send them.
8. **A canvas output into Creations** so it can be posted (needs a decision, below).

Not planned: Gemini Omni prepared voices and characters (one model, ids made elsewhere; on request); music (no model in the app); utility, motion and audio steps in published canvas templates (one-tap templates are presets now).

## 5. Decisions for the owner

Answered 2026-12-02: asked "Build canvas steps 4–6 on my three proposals?", the owner said "Yes, build them", so each proposal below is now the decision.

1. Utility steps are free, with caps: a clip in is at most 60 s, and a join takes at most four clips. (`MEDIA_EDIT_MAX_INPUT_SECONDS` in `media-edit.ts`, held equal to the canvas's `WORKFLOW_UTILITY_MAX_INPUT_SECONDS`.)
2. A utility step's output stays on the canvas with a download for now (steps 4 to 6); into Creations, so it can be posted, is step 8, later, since posts, remixes and recipes read the generations table.
3. Published canvas templates stay limited to image, video and approval steps (`supportedKinds` in `validateWorkflowTemplateAuthoringGraph` unchanged); the presets cover one-tap templates.

## 6. Coordination

- The presets session needs the same ffmpeg operations for its two-clip way (find the cut, split, a frame, join). They are built once, in step 4's `src/lib/media-edit.ts`.
- Paid runs: `.env.local` points at production, so canvas behaviour is proven with unit tests, the Playwright harness and a signed-in look in the browser; no paid generation runs without the owner's word.
