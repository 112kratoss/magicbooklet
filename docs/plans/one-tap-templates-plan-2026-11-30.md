# One-tap templates (plan, 2026-11-30)

Status: agreed by the owner on 2026-12-01 ("Yes, build it"), with the five recommendations of section 11.

**The owner's goal (2026-11-30):** "just collect the input or reference from the user and show the end
results, like minimum effort from the user". A person picks a template, adds their photo and/or video,
sees the price, presses Generate, and gets the result in Studio, ready to post. Web and app. The first
template is a cosplay transition: the person's photo plus someone else's transition video becomes their
own version.

**The owner's decision, same day:** templates are presets on the existing single-generation path, not
canvas graphs. The workflow canvas (sibling session canvas-all-tools) stays the lab where a recipe is
tried before it becomes a preset. This work keeps out of `src/app/create-workflow/` and `src/lib/workflow-*`.

## 1. The shape in one paragraph

A preset is one generation with everything chosen in advance except the person's files: the model, the
settings, a prompt the person never sees, and the boxes they fill. Running one calls the same start the
creators call (`postUnifiedGenerationForRoute` → `startUnifiedGenerationForRoute`), with a request the
server builds from the preset and the files. So the price (including a clip's measured seconds), the Kie
admission queue, credit holds and refunds, the output import, Studio, posting, notifications and the
prompt and sexual-content gates of #982/#983 all apply unchanged. The new parts are the presets' tables,
an ops command to author them, four routes, one screen on each client, and the rules that keep the
hidden prompt hidden once the result exists.

**Words.** People see "Templates", the name they know from CapCut and Higgsfield. The code says
"preset" (`generation_presets`, `src/lib/generation-preset-*.ts`, `/api/presets`) so it never mixes with
the canvas-template engine, which already owns "template" in code (`media-template-*`, `template-run-*`,
the `templates` tables).

## 2. The preset's data

Two tables, service role only (no grant to `anon` or `authenticated`; clients read them through the
routes):

- `generation_presets`: one row per template. `slug` (unique, also the page address), `status`
  (`draft`, `live`, `disabled`), `live_version_id`, `available_web`, `available_mobile`, `sort_order`,
  `tester_user_ids` (accounts that may see and run it while it is a draft), `disabled_reason`.
- `generation_preset_versions`: immutable, one row per staged version, `unique (preset_id, version)`.
  - What people see: `name`, `tagline`, `description`, `output_kind` (`image` or `video`), the input
    boxes, the demo media.
  - What runs, never sent to a client: `model_kind`, `model_id`, `settings`, `prompt` (hidden), and per
    box the catalog slot and @handle it fills.
  - Record: `manifest_hash`, `verified_catalog_revision` (the release it was checked against),
    `created_at`.

**An input box** has a `key` (`photo`, `clip`), a `kind` (`image`, `video`, `audio`), a `role` from the
shared role list in `ugc-mobile/lib/remix-input-slots/` (`reference_image`, `reference_video`,
`character_image`, `motion_reference_video`, …), a `label` ("Your photo"), a `tip` ("A clear
head-and-shoulders photo, facing the camera"), `required` (every box, for now), and for a clip `minSeconds`/`maxSeconds`
read from the model's slot. Server-side only: the catalog `slot` it fills (`imageReferences`,
`videoReferences`, `characterImage`, …) and the `handle` the hidden prompt names it by.

**Derived settings.** Two, enough for the first presets: the output length can follow the clip (the
longest length the model allows that the clip covers), and the shape is fixed per preset (9:16 for
transitions). More rules wait for a preset that needs them.

**Demo media.** A before (the sample inputs) and an after (the sample result), each a file plus a poster
frame, stored with the version in Storage on a public path, since the demo is meant for everyone. The
sample person should be an AI-made face, not a real one.

**The price** is never stored. Each read prices the live version against the live catalog with the same
quote the start uses, so a catalog release that changes a model's price changes the template's price the
same minute:
- a flat price is exact before any upload ("168 credits");
- a per-second price shows a hint from a sample clip length kept on the version ("About 230 credits for a
  10-second clip") until the person's clip is measured.

## 3. Authoring and release

**By us only at first**, through an ops command; an admin form in `/admin` later, once there is more than
a handful of presets. `npm run ops:presets -- <step>` (`scripts/ops/generation-presets.ts`), read-only
unless `--apply`, like the other ops CLIs. The steps follow the model catalog's revision-guarded workflow
(`docs/generation-model-catalog-operations.md`), per preset instead of per release:

| Step | Does |
|---|---|
| `validate --manifest <file>` | Checks the manifest's shape, then quotes the run against the live catalog with sample files (the model exists on the platforms named, the settings are allowed, the boxes fill real slots, the prompt fits the model's Kie limit and passes the prompt gate). |
| `diff --manifest <file>` | What would change against the live version. |
| `stage --manifest <file> --apply` | Writes the next immutable version and uploads its demo files. The preset stays where it is (a new preset starts as `draft`). |
| `test` | Nothing to type: a staged version is runnable by its testers from the template's own page (`?version=<n>`), on their own credits, on the real path. This is the "shadow verification". |
| `publish --slug <s> --version <n> --expected-live <m> --apply` | Moves `live_version_id` in one transaction, refused if the live version is no longer `m`. A first publish also sets `status` to `live`. |
| `rollback --slug <s> --to-version <n> --expected-live <m> --apply` | The same switch, back to an earlier version. Nothing is edited in place. |
| `set --slug <s> --web on --mobile off`, `disable`, `enable`, `testers` | Availability per platform, taking a preset down, and who may test a draft. |

**The manifests stay out of the repo.** The repo is public, so a hidden prompt committed to it is not
hidden. The manifests live in the non-git `UGC copy/presets/` folder on the dev Mac, and the database
keeps every version. The repo holds the manifest's schema, its validator and an example with a
placeholder prompt (`config/generation-presets/example.json`).

**A catalog release can break a preset.** `scripts/ops/generation-model-catalog.ts publish` and
`rollback` will check every live preset against the new release, as they already review canvas
templates (`reviewActiveTemplatesForCatalog`), disable any that no longer quote, and print them. A run
of a preset whose model left the catalog is refused with the catalog's own `MODEL_UNAVAILABLE`, so
nothing is held or charged.

## 4. The run

`POST /api/presets/[slug]/runs`, a thin route like the others (`src/lib/generation-preset-run-route-adapter-service.ts`):

1. Read the body: `{ version, inputs: [{ box, url, storagePath, durationSeconds }], expectedCostCredits }`
   and the `Idempotency-Key` header, exactly as the creators send a start.
2. Load the preset: live and available on the caller's platform (`x-magicbooklet-client`), or a staged
   version for a tester. Refuse `404 PRESET_NOT_FOUND`, `409 PRESET_CHANGED` when `version` is no longer
   the live one (the page reloads it), `422 INVALID_PRESET_INPUTS` with an error per box (missing,
   wrong kind, a clip too long or too short, an extra box).
3. Build the creators' start body on the server: `kind`, `modelId`, the live `catalogRevision`, the
   preset's settings plus the derived ones, the hidden prompt, each file on its slot with its handle,
   and the caller's `expectedCostCredits`.
4. Hand it to `postUnifiedGenerationForRoute` through its existing `readRequestBody` hook, inside the
   same `postGenerationRouteResponse` wrapper `/api/generations` uses, and inside a preset scope
   (`AsyncLocalStorage`, as `generation-safety-surface.ts` does) that tells the start which version is
   running.
5. Answer what `/api/generations` answers (`predictionId`, `generationId`, `status`, `queued`, `cost`,
   `remainingCredits`) plus `preset: { slug, version }`. The page follows the run with
   `GET /api/generations/[id]`, as the creators do.

**What this gets for free:** the rate limit, the idempotent start, the measured clip seconds and
`REFERENCE_DURATION_CHANGED`, `cost_changed`, the Kie admission queue (`queued: true`), the hold and the
refund, the provider refusals in the creators' words, the output import and its retries, Studio, the
completion notification, and the prompt and sexual-content gates. A start with any picture or clip is
under every app rule on the web too (`generation-safety-surface.ts`), so every preset run is.

**What the run records:** `generations.preset_version_id` (new column, FK, indexed), written by
`start_generation` from the preset scope (a new `p_preset_version_id` argument with a default of null,
so the deployed code keeps working while the migration lands). Never read from a request body.

*Changed while building (2026-12-01):* the run's row never holds the hidden prompt. In the preset scope,
`startGenerationRecord` records `prompt` as null and drops every recorded setting whose name holds
"prompt" (a compiled prompt, a story's shots), as the template engine's private recipe already does.
The provider is still sent the full prompt. So no read of a creation, today's or a later one, has the
prompt to give out, and section 7 needs no per-read hiding.

**Guests** can run presets with their credits, as they can use the creators (`/api/generations` is on
the guest list). Signed-out visitors see the page and the price, and Generate asks them to sign in.

## 5. The price the person sees

- Before any upload: the price from the preset read (flat, or the hint).
- Once a clip is picked: the client measures it, as both creators do, and asks
  `POST /api/presets/[slug]/quote` with `{ version, inputs: [{ box, durationSeconds }] }`. The route reads
  no identity (like `/api/generation-models/quote`) and quotes with the start's own request builder, so
  the price shown is the price charged.
- On the button: "Generate · 168 credits", in the creators' words (`formatCreditCost`).
- The start measures the clip again. A longer clip than reported refuses with
  `REFERENCE_DURATION_CHANGED` and the measured length; the page re-quotes and shows the new price.
- A short balance opens the Top Up popup, as on the creators (owner, 2026-11-02).
- "Try again" on a result starts a new run with the same files and the price on the button; several
  tries are normal.

## 6. The screens

**Web**
- `/templates` lists the live presets (cards: demo poster that plays on hover, name, price).
- `/templates/[slug]` is the template's page:
  - the demo, before and after;
  - one empty box per input, with its label and tip;
  - the price, then Generate;
  - the run's progress, then the result with Post (`/post/new` with the generation), Open in Studio and
    Try again.
- It is built from the creators' parts in `src/components/CreatorColumn.tsx` (`CreatorUploadSlot`,
  `CreatorRemixSlotTile`, `CreatorTopUpNotice`, `CreatorVisitorNote`, `CreatorRunWaitLines`,
  `CreatorRunFailed`, `CreatorCanvasMedia`) and the creators' upload (`src/lib/temporary-media-upload.ts`:
  sign, upload, finalize).
- The page is indexable with its demo, like today's template pages.
- The creators' Templates tile and "Browse templates" are always drawn: `/templates` always lists Anime Studio (they waited for a live template until 2026-12-22).

**App**
- `templates/index` and `templates/[slug]` (the routes exist in `ugc-mobile/app/_layout.tsx`) draw the
  same catalog and page.
- The upload goes through `ugc-mobile/lib/upload-file.ts`, the pickers the creators use
  (expo-image-picker, which is Apple's `PHPickerViewController` and Android's photo picker), and
  expo-video for the demo and the result.
- The Create menu always has a Templates row (it waited for a live preset until 2026-12-22).
- Native APIs checked (`.claude/rules/mobile-ui.md`): the pickers and the player above are the platform's
  own and already in the 0.1.9 and 0.1.10 binaries, so nothing here needs a native build.

**Shared rules** (`ugc-mobile/lib/preset-policy/`, pure TypeScript with its own `tsconfig.json`, imported
by the server and both clients like the other shared folders):
- the reader of a preset answer;
- a box's rules (kind, clip length, required) and its call to action, the remix boxes' words from
  `remixInputSlotAction` ("Add your image", "Add your video");
- the price line and the button label;
- the consent line (section 9);
- the words for each refusal code.

## 7. The result: Studio, the post, Remix and recipes

- **Studio:** the result is an ordinary creation. Where its prompt would be, Studio shows the template's
  name ("Cosplay transition"); the owner read (`owner-generations-route-service.ts`) answers
  `prompt: null` and `template: { slug, name }` for it. An app or web build from before draws no prompt.
- **The post:** Made with stays the app plus the model, by the locked rule of 2026-11-01. A line
  "Template: Cosplay transition" with "Use template" opens the template. It is drawn from a `template`
  field on the post answers (`getShowcasePost`, the feed cards), which older builds ignore.
- **Remix:** a preset result cannot be remixed; Remix would hand over the hidden prompt.
  `remix-access.ts` refuses it with the template result's existing words ("Template results cannot be
  remixed. Use the template again to make another."), and new builds, told the template by the post's
  `template` field, draw "Use template" in Remix's place.
- **Recipes:** a preset result's post offers no "Exact generation prompt" item and copies no inputs into
  a recipe (`creation-recipe.ts`, `post-resource-bundles-server.ts`).
- **Every other read of a prompt** (the remix source, the post's generation setup, the MCP server's
  `get_generation` and `list_creations`) has nothing to drop: the row holds no prompt (section 4).
  `src/lib/preset-result.ts` tells a preset result apart where a read must treat it differently, and
  the remix gate's reads must select `preset_version_id` (a required field of `RemixAccessGeneration`).

## 8. Beside the canvas templates

Today's canvas templates (`/templates`, `src/lib/media-template-*`, `template-run-*`, tables `templates`,
`template_versions`, `template_runs`, the app's `media-template-screens.tsx`) have 0 live templates and 4
runs ever (latest 2026-07-12).

- **The catalog page is shared.** `/templates` and the app's Templates list presets first, then any live
  canvas template, so nothing is taken away before the owner decides. There are none today.
- **One address space.** `/templates/[slug]` opens a preset when the slug is one, else the canvas
  template. `stage` refuses a slug a canvas template already uses.
- **The canvas engine, its tables and its run pages are not changed** by this work. Removing them is a
  separate decision (section 11), easy to make once presets are live.

## 9. Safety

- **The gates of #982 and #983 apply to every run.** The hidden prompt is checked when it is staged.
- **The person's photo is checked.** Since #983, OpenAI's moderation reads the prompt and every input
  picture of a start that has files in it, on the web too (`generation-content-moderation.ts`), before
  any credit is held. The output check parked on 2026-11-30 (Gemini 3.6 Flash on Kie, about
  $0.0005–0.001 a check) is the next safeguard for this template.
- **The cosplay template's costume comes from the clip.** A head-and-shoulders photo swaps the face and
  hair and keeps the clip's clothes, so whatever the clip shows, the result shows on the photo's face.
  Two risks follow: a revealing costume (the reason Play rejected the app on 2026-11-30) and someone
  else's face (a photo the person has no right to use).
- **The page carries a consent line** beside the photo box: "Use a photo of yourself, or of someone who
  agreed."
- **Provider filters** (Google's on Gemini Omni, ByteDance's on Seedance) may refuse some swaps. The
  test runs will show it, and a refusal is refunded like any other.
- **My recommendation:** the cosplay template goes live on the web first. It stays off in the apps
  (`available_mobile = false`) until Play's review has cleared and the output check is built. Turning
  it on in the apps then is one `set` command, with no release.

## 10. Contract and release

- **Contract.**
  - `contracts/mobile-api-v1.json` gains `listPresets` (`GET /api/presets?platform=`), `getPreset`,
    `quotePreset` and `startPresetRun`, with their answers and refusals.
  - It also gains the `template` field under `getShowcasePost`, the feed and `listGenerations`.
  - `contracts/mobile-api-operations-v1.json` gains the four operations (the mobile CORS allowlist).
  - `src/lib/route-identity-policy.ts`: the two reads are public, and a read of live presets is
    CDN-kept for a minute like the search starter; a tester's read of a staged version is per-viewer
    and never cached. The quote is public like the model quote, and the start is on the guest list.
  - Both suites read the new fixtures (`src/__tests__`, `ugc-mobile/__tests__`). `.vercelignore` already
    uploads `ugc-mobile/lib` whole.
- **Web:** merge to `main`; `production-release.yml` applies the migration and deploys. The routes
  answer nothing until a preset is staged.
- **App:** JS only, so an OTA through `ugc-mobile/scripts/publish-ota.mjs` (the `ship-ota` skill): a dry
  run, then `--publish` only on the owner's word in this chat.
  - Main's fingerprint moved with the 0.1.10 bump (#978), so an OTA from main reaches only 0.1.10
    binaries.
  - iOS 0.1.10 is in App Review, so the iPhone gets templates once Apple approves it and
    `ota-targets.json` lists its fingerprint.
  - Android 0.1.10 is not built until Play's review clears. If this merges before that build is cut,
    the build carries it natively.
  - The app learns presets from the server, so which templates the apps show never needs a release.

## 11. Open decisions for the owner

1. **Is a preset's prompt hidden?** I recommend yes: it is what the template is worth, and Higgsfield
   hides theirs. The cost is the read rules in section 7 and keeping manifests out of the public repo.
2. **Who makes presets?** I recommend only us at first, through the ops command, with an admin form
   later. Creator-made presets (and paying their makers) can come once the first ones are used.
3. **What happens to the canvas templates?** I recommend they share the Templates page now, with their
   engine untouched (0 live, 4 runs ever). Once presets are live, retire them and keep the canvas as
   the lab. That removal would be its own PR.
4. **The sound of reused videos.** I recommend the result keeps only the model's own sound (silent on
   Gemini Omni; Seedance's sound switch off), and the page says "Add your music when you share". Putting
   the original clip's track back is easy with our ffmpeg, but it republishes someone else's music on
   our feed.
5. **Revealing costumes while Play's review is open.** I recommend web first, apps later (section 9).
   Then decide whether the output check comes before the web launch or after it.

## 12. The first preset: cosplay transition

Two candidates; both run from Create → Video today, which is the same start a preset uses. Prices are in
our credits (₹0.83 each), for a 10-second clip:

| | Gemini Omni Video, editing the clip | Seedance 2, photo and clip as references |
|---|---|---|
| How | The clip goes in as `video_list`; the prompt says to put the person from the photo into it. Closest to Higgsfield's Object Swap. | `@Image1` and `@Video1` in the Seedance prompt style; the model remakes the clip with the person. |
| Price | 168 flat with any clip at 720p or 1080p (≈ ₹139); 252 at 4K | (output + clip seconds) × 11.5 at 480p: 230 (≈ ₹191); 500 at 720p. Seedance 2 Fast: 136 at 480p |
| Limits | Clip ≤ 30 s, but only its first 4/6/8/10 s are used (`ends: duration`); 16:9 or 9:16; up to 5 pictures beside a clip | Up to 3 clips of ≤ 15 s; output 4–15 s; 480p–4K |
| Sound | No sound switch in our catalog; whether the clip's audio survives is unknown until the test | Sound switch (off by default) |

**The test.** Two transition clips of about 10 s in 9:16, one head-and-shoulders photo, each clip
through both models: about 800 credits (≈ ₹660).
- What to judge: the face's likeness, the costume kept, the cut landing on the beat, artefacts, and
  whether either provider refuses.
- The winner's settings and prompt become the preset's first version, staged as a draft with the owner
  as tester, run once on production from the template's own page, then published on the owner's word.

**What I need from the owner for it:**
- the photo, which must be the owner's own or a consenting person's;
- two clips;
- an OK for about 800 credits from their account, which had 100 on 2026-11-30 (or a top-up through
  `/admin`).

## 13. Build order and checks

Each PR is cut from `origin/main` in a worktree, passes the local gate
(`.agents/skills/local-checks/scripts/run.sh`), gets one fresh-context reviewer, and merges only on the
owner's word in this chat.

1. **PR 1, server.** The migration and its `*-migration.test.ts`, pgTAP for the grants and the
   `start_generation` argument, the preset service and the shared `preset-policy` folder, the ops command,
   the four routes, the prompt-hiding reads and their sweep test, the catalog publish check, and the
   contract with both suites. Credits, pricing and a migration: the max-sized review, as one Opus
   reviewer (owner, 2026-11-04).
2. **PR 2, web.** The catalog, the template page, Studio's template name, the post's "Use template", and
   a Playwright spec for the page (the E2E Supabase stub gains the preset reads). Checked in the browser.
3. **The cosplay preset.** The test above, then staged, test-run from the web page on production, and
   published for the web.
4. **PR 3, app.** The same screens, Studio's line, Details' "Use template", and view-model tests.
   Checked on the iOS simulator against production with a tester account, then an OTA on the owner's
   word once a 0.1.10 binary is live.

Done is the cosplay template live on the web, the app's screens shipped to the app, and both checked.

## 14. Later, not in this work

- Preset cards on Home's "Make this" shelf: an older app skips a card kind it does not know.
- A feed chip "Made with the Cosplay transition template" on results.
- An optional prompt line, appended to the hidden prompt and held by the prompt gate.
- Multi-step presets (the two-clip way: find the cut, swap each half, join), which need the template
  engine's steps or new ffmpeg steps.
- The admin form.
- Creator-made presets.
- Agent access through the MCP server.
