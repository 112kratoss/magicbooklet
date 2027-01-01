# Model onboarding

How to add a generation model to Magicbooklet, or a new tier of a model we already run, from
Kie's spec to production. This page is the order of work and the checklist. The release
mechanics are in [generation-model-catalog-operations.md](generation-model-catalog-operations.md),
and the rules for capturing provider evidence are in
[model-api-references/README.md](model-api-references/README.md). Agents load this page through
the `add-generation-model` skill (`.agents/skills/add-generation-model/SKILL.md`).

`src/__tests__/model-onboarding-runbook.test.ts` fails when a file, symbol, test or npm script
named here stops existing, so a change that moves one updates this page in the same PR.

## How it fits together

Production reads each model's controls, prices and Kie routing from the Supabase catalog, not
from code. A model therefore ships in two halves, always in this order:

1. **Code** that can price, validate and call the model. It deploys like any other change, and
   users see nothing yet.
2. **A catalog release** that switches the model on. Web and the installed mobile apps pick it up
   with no app release.

If the release is published before the code is live, the pickers list a model the server cannot
run. Deploying first leaves the new code unused until the release, and `rollback` undoes a
release in one command.

## 1. Check the provider

Capture evidence first. Never guess an id or a price.

```bash
node scripts/ops/kie-evidence.mjs spec <vendor>/<model>
```

`slugs` lists every market model, and `price <slug>` prints the credit lines from its market page.
Write what you find to `docs/model-api-references/<model>.md` with the capture date and source
URLs; [gpt-image-2-5.md](model-api-references/gpt-image-2-5.md) is the template. Then check:

- [ ] **Live and priced.** `kie.ai/<slug>` shows a credit price for every option we will offer.
  "Upcoming", "Coming soon", or an option with no price (Grok Imagine 1.5 at 1080p) means that
  option does not ship.
- [ ] **The model id.** Copy the `model` enum from the spec body. The docs path is not the id:
  `market/qwen3-pro/*` documents `qwen3/pro-*`.
- [ ] **Inputs from the schema.** Field names, enums, `maxItems`, resolution caps per aspect ratio,
  and `anyOf`/`allOf` rules about which fields must go together. The script prints `required`
  but not those rules. Marketing copy overstates: Seedance 2.5's page says 50 references and 4K,
  and its schema says 30 and 1080p.
- [ ] **Price.** App credits are Kie credits 1:1 (1 credit = $0.005), copied into `models.ts`
  unchanged. Read `pricingDesc`, never `pricingDescCn`. On a page with several models, each price
  block belongs to the model id that comes after it. When the page marks a price "limited-time"
  or "% off", pin the full price, because a release never reprices itself when an offer ends.
  Match how the model bills: per image, per second, with or without audio, or input plus output
  seconds. A setting that cannot be priced before the run (Wan 3.0's `duration: -1`) must be
  refused.
- [ ] **Limits Kie refuses only after the hold.** Kie validates some inputs after the app has held
  the run's credits, so the run fails and is refunded. Record each in the module that refuses it
  first: the prompt's `maxLength`/`minLength` (and per shot) in
  `ugc-mobile/lib/model-catalog/provider-prompt-limits.ts`, which both creators count against,
  above the shared 10,000 as well as below it (a model with no entry keeps the shared 10,000;
  nothing goes past `GENERATION_PROMPT_CEILING`, 20,480, and a model that documents more means
  raising it, which its test says, with a new migration that raises the same number in
  `start_generation`, or the end of a longer prompt is not saved:
  `whole-prompt-saved-migration.test.ts` fails until both agree);
  reference clip and track minimums in `src/lib/provider-input-limits.ts`, and, for a model that
  takes tracks, the formats its page lists in `REFERENCE_TRACK_FORMATS` there (a track in any
  other is converted to WAV before the hold; its test fails for a track-taking model with no
  entry). Cite the spec line for each value.
- [ ] **Documented image sizes.** Record each image field's documented size limit in
  `src/lib/provider-image-limits.ts` (its test fails for an endpoint that is neither limited nor
  listed as having no documented limit), citing the spec line. Nothing refuses on these: a start
  logs a picture over its limit (`generation_input_image_over_provider_limit`) until a run shows
  Kie refuses one.
- [ ] **What the prompt enhancer needs.** Does the model always generate audio? Does Kie rewrite
  prompts on its side (`expand_prompt`, `prompt_extend`)? Both change the model's playbook.
- [ ] **Endpoint.** Market models use `jobs/createTask` and the shared status and callback path.
  Every video model starts there now, Veo 3.1 included since 2026-10-20 (#504; before that it had
  its own `veo/generate`, whose rows are still polled at `veo/record-info` by the marker in
  `src/lib/veo-provider-api.ts`). A model on an endpoint of its own needs status work in both
  readers: `src/lib/generation-status-sync.ts` (webhooks, the cron, template and workflow runs)
  and `src/lib/video-generation-status-service.ts` (the status route).
- [ ] **Probe.** Send `{"model":"<id>","input":{}}` to `jobs/createTask`. An unknown id comes back
  as `code: 422` with "not supported"; a known id fails on its missing fields and creates no task.
  A model whose spec has no required fields starts a real, paid task on this probe, so read the
  spec first. Then send the exact payload once, in the cheapest configuration. Kie reports a
  schema error as `code: 422` inside an HTTP 200, and a failed task's reason is in
  `data.failMsg`, not in `msg`.

The id probe reads the key from `.env.local` and prints only Kie's code, message and task id:

```bash
node --env-file=.env.local -e "fetch('https://api.kie.ai/api/v1/jobs/createTask',{method:'POST',headers:{Authorization:'Bearer '+process.env.KIE_AI_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({model:process.argv[1],input:{}})}).then(r=>r.json()).then(j=>console.log(j.code,j.msg,j.data?.taskId??''))" '<model-id>'
```

## 2. Register it in code

The compiler and the tests below name anything left out. This is where each fact lives:

| What | File | Symbols |
| --- | --- | --- |
| Registry entry: name, options, credits | `src/lib/models.ts` | `IMAGE_MODELS`, `VIDEO_MODELS` |
| Video cost on the start path | `src/lib/models.ts` | `getVideoCost` |
| Browser copy of the entry, without credits | `src/lib/client-generation-models.ts` | `IMAGE_MODELS`, `VIDEO_MODELS` |
| Kie model ids | `src/lib/generation-model-runtime.ts` | `IMAGE_PROVIDER_MODELS`, `VIDEO_PROVIDER_MODELS` |
| Image ids on the hand-written path | `src/lib/generation-services.ts` | `getKieImageModelId` |
| Image request body, declarative | `src/lib/generation-model-runtime.ts` | `KIE_TASK_IMAGE_ADAPTER_CONFIGS` |
| Request body, hand-written | `src/lib/generation-services.ts` | `startImageGeneration`, `startVideoGeneration` |
| Video price in the catalog | `src/lib/generation-model-runtime.ts` | `videoPricingExpression` |
| Extra quote rules | `src/lib/generation-model-runtime.ts` | `validationConfigForModel` |
| Video input slots and caps | `src/lib/generation-model-catalog.ts` | `VIDEO_INPUT_LIMITS` |
| Progress bar estimate | `src/lib/generation-timing.ts` | `IMAGE_MODEL_BASE_ESTIMATE_MS`, `VIDEO_MODEL_BASE_ESTIMATE_MS` |
| Prompt enhancer | `src/lib/prompt-enhancer-playbooks.ts` | `ENHANCER_PLAYBOOKS` |
| Prompt enhancer aliases, and the prompt length limit the creators warn from (`prompt-enhancer-model-limits.test.ts` fails until each playbook's `budget.maxChars` and label match) | `src/lib/prompt-enhancer-model-limits.ts` | `MODEL_ALIASES`, `ENHANCER_PROMPT_LIMITS` |
| "Made with" attribution | `src/lib/source-tools.ts` | `APP_SOURCE_TOOL` |
| The model's name in the app: feed cards, Details, the composer's Made with (`src/__tests__/app-model-display-names.test.ts` fails until it matches the browser copy) | `ugc-mobile/lib/model-display-names.ts` | `MODEL_DISPLAY_NAMES` |
| Its place in the model lists, the word beside its name and the line under it (`model-list-order.test.ts` fails until every offered model has one) | `src/lib/model-list-order.ts` | `MODEL_LISTS` |
| Who receives the prompt and media: the model's maker, named in the privacy policy | `src/lib/ai-data-recipients.ts` | `AI_MODEL_MAKER_BY_MODEL_ID` |

A maker new to us needs no app update (owner, 2026-12-25), but it needs three entries, because App Review requires the app and the privacy policy to name everyone who receives a person's data (guidelines 5.1.1(i) and 5.1.2(i)):

- `AI_MODEL_MAKER_BY_MODEL_ID` and `AI_MODEL_MAKERS` (the policy's list) in `src/lib/ai-data-recipients.ts`. The catalog's details tell the apps each model's maker from the first (`maker`, `src/lib/model-catalog-read-service.ts`), and a one-tap template says its own (`aiMaker`).
- `MAKERS_THE_APPS_ASK_ABOUT_ALONE` in the same file. The app asks a person about a company their answer does not cover, by the name the server sent, once, at their first run on its model, and nobody else is asked again; the run then names the company in `x-magicbooklet-ai-maker`, and `POST /api/generations` refuses it without (`src/lib/app-model-maker-consent.ts`), which stops a bundle from before that question.

Spell the maker the same everywhere: another spelling is another company to the app. Keep the name to one line of at most 40 letters, digits, spaces and `. , & + / ( ) ' ’ -` (`isAiMakerName` in `ugc-mobile/lib/model-catalog/protocol.ts`): the app drops any other, so it could not ask, and every run would be refused. When the app is next updated for some other reason, add the maker to `AI_MODEL_MAKERS` in `ugc-mobile/lib/ai-data-consent.ts` with a line in its `LATER_MAKERS`, and raise `AI_DATA_CONSENT_VERSION`: a first answer then names it with the rest. `src/__tests__/ai-data-recipients.test.ts` fails until the server's lists are complete.

Ask the owner three things about the lists before you write its row
([The model lists](generation-model-catalog-operations.md#the-model-lists)): is it a pick, and in
place of which one; which model does it make an older version; and which model loses `New`, once four
carry it. The answers change other models' rows, so those models go in the release too (`--models`).

Only when it applies:

| When | File | Symbols |
| --- | --- | --- |
| Image resolutions depend on the aspect ratio | `src/lib/models.ts`, `src/lib/client-generation-models.ts` | `getImageResolutionOptions` |
| The model joins the GPT Image 2.5 family | `src/lib/models.ts` | `isGptImage25ModelId` |
| The model joins the Seedance 2 family | `ugc-mobile/lib/model-catalog/seedance-assets.ts` (shared; `src/lib/seedance-assets.ts` re-exports it) | `isSeedance2VideoModelId` |
| Reference clips or audio have a length cap | `src/lib/generation-model-catalog.ts` | `referenceAssetCapSeconds` |
| It takes reference clips: the words it reads one by ("Video 1", "Video1"), which the start writes in place of the creator's @handle and which make its slots `supportsNaming` | `ugc-mobile/lib/layout-reference/layout-reference.ts` | `LAYOUT_GRAMMAR_BY_MODEL` |
| It takes reference tracks and no clip: the same words for a track (`reference-media-names.test.ts` fails until every model that takes either has them) | `src/lib/reference-media-names.ts` | `TRACK_ONLY_GRAMMAR` |

- **Image request body.** When the body is settings mapped to fields, reference images as one URL
  array, and a text or reference variant, give the model a `KIE_TASK_IMAGE_ADAPTER_CONFIGS` entry.
  It then runs on the declarative `kie-task-v1` adapter, which skips the branches in
  `startImageGeneration`, so it needs none. Pin its request body in
  `kie-task-image-adapter-parity.test.ts`. Any other body is a branch in `startImageGeneration`.
- **Video request body.** Video models stay on `video-v1` until a video dispatch seam exists, and
  `model-registration-completeness.test.ts` enforces that. Most branches in
  `startVideoGeneration` match on the entry's `provider`, so a new model in an existing family
  (Wan 3.0 under `wan`) compiles and silently reuses that family's body. Compare that body with
  the new schema field by field.
- **Two video prices.** `getVideoCost` prices a start that arrives without a catalog quote, and
  `videoPricingExpression` becomes the published price production charges. Keep them equal.
- **Enhancer.** Use an alias only when the model has the same request schema and prompt grammar
  as its target. `prompt-enhancer-playbook-contract.test.ts` pins the alias table, so add the
  pair there, with the evidence, too. Anything else gets its own playbook.
- **Settings the web page lacks.** The web create pages draw a fixed set of controls from the
  registry entry (aspect ratio, resolution, quality mode, duration, sound, mode); mobile draws
  whatever the catalog descriptor declares. A setting outside that set, such as GPT Image 2.5's
  `background`, needs web UI work or stays unsent.

Tests that name what is missing:

- `model-registration-completeness.test.ts`: the enhancer, the progress bar and the attribution
  entry; video stays on `video-v1`.
- `model-registry-parity.test.ts`: the server and browser copies agree field by field.
- `kie-image-model-id-mapping.test.ts`: every image model's Kie ids, against a table that cites
  the evidence file.
- `kie-task-image-adapter-parity.test.ts`: declarative image request bodies.
- `prompt-enhancer-playbook-contract.test.ts`: every model resolves to a model-specific playbook
  with a word budget, and the alias table matches exactly.
- `models.test.ts`: add the new model's prices and caps.
- `model-catalog-client-parity.test.ts`: every input shape a video descriptor opens, on every option
  of its `mode` control (the other settings at their defaults), quotes with an input in each slot it
  opens. A quote rule that refuses a slot on some options of `mode` needs the descriptor's input mode
  gated on the same options, as Veo 3.1's references are on the variants that take them
  (`VEO_REFERENCE_MODES` in `src/lib/models.ts`, which the start reads too; Lite alone since Kie
  retired Fast and Quality, release `veo-lite-only-20261214`). The web creator reads
  input-mode conditions with the run's `mode` and reference shape only, so a gate on another setting
  needs `src/lib/generation-model-affordances.ts` to carry that setting first; until then, such a rule
  refuses at the quote.
- `npm run typecheck`: a new video model does not compile until `getVideoCost`,
  `videoPricingExpression`, `VIDEO_INPUT_LIMITS` and `VIDEO_PROVIDER_MODELS` handle it.

## 3. Emit the catalog release

Never write or edit a release file by hand. The emitter builds the entries from the code, and a
manifest test pins them to it, so the code and the release cannot drift apart. The 2026-09-04
MiniMax release changed pricing in the JSON alone, and the next emitted release would have
quietly put production back on the old pricing.

```bash
npm run ops:generation-model-catalog:emit -- --models <ids> --adds <new-ids> --revision <name-YYYYMMDD> --based-on <active-revision> --change-note "<why>" --out config/generation-model-catalog/releases/<YYYY-MM-DD>-<name>.json
```

- `--models` lists the entries this release adds or changes, and `--adds` the new ones among them.
- `--based-on` is the revision production runs now; `/api/model-catalog/v1/current` reports it.
- `--acceptance-quotes <file>` records prices that `validate` recomputes, but only for
  `reference-adjustment` pricing. Pin every model's prices in the manifest test instead.

Add `src/__tests__/<release>-manifest.test.ts`, copied from `gpt-image-2-5-manifest.test.ts`. It
checks that the release chains onto the one production runs, adds exactly the new ids, equals the
code build entry by entry, quotes the prices in the evidence file, refuses what Kie cannot render,
and uses only control types that installed apps already read. Then:

```bash
npm run ops:generation-model-catalog -- validate --manifest config/generation-model-catalog/releases/<file>.json
```

## 4. Ship

1. **Code.** Open a PR, wait for Quality, squash-merge. `production-release.yml` deploys `main`;
   wait until `/api/app-version` reports the merge commit.
2. **Catalog.** The CLI takes its Supabase key from `.env.local`, so first check which block is
   active: that is the database you release to. Then run each command with
   `--manifest <file>`:
   - `diff`, and read the list of changed models.
   - `stage` (read-only), then `stage --apply --expected-active <active> --confirm-revision <new>`.
     The CLI measures every response's byte budget on the full release, and the database re-runs
     the policy checks in the same transaction that stores the `shadow` release.
   - Work through the runbook's
     [Shadow verification](generation-model-catalog-operations.md#shadow-verification) list.
   - `publish` (read-only), then `publish --apply --expected-active <active> --confirm-revision <new>`.
3. **Check it live.**
   - `/api/model-catalog/v1/current?platform=web`, then `platform=mobile`, report the new
     revision and counts. `/api/generation-models?refresh=1` refreshes the older endpoint.
   - Quote the model's main settings on web and compare the credits with the evidence file.
   - Run one real generation per mode (text only, and with references) on web and on a phone. The
     output imports into Storage, credits settle, the progress bar moves, and Enhance works. An
     import that fails with "Remote media host is not allowlisted" means the model serves media
     from a new host: add it to `MEDIA_IMPORT_HOST_ALLOWLIST` in Vercel.
   - `/models` and `/models/<id>` (dots become dashes) pick the model up from the catalog within
     an hour; both revalidate hourly.
4. **Roll back** if anything is wrong:
   `rollback --target-revision <previous> --expected-active <new> --apply --confirm-revision <previous>`.
   The code can stay deployed, because nothing reaches the model without the release.

## Mobile

A model needs no store build and no OTA update when installed apps can read its descriptor.
Mobile validates a creation against the catalog (`validateCatalogCreationDraft` in
`ugc-mobile/lib/generation-model-draft.ts`), and its parser in
`ugc-mobile/lib/generation-model-catalog.ts` drops any descriptor that uses a value it does not
know. A mobile release is needed only for:

- a new control type, input slot kind or role, or constraint type;
- a new model kind;
- a `minClientSchemaVersion` above what the shipped apps read;
- a new default model for a tool, a new name for one, or a new published default for one of its settings
  (`APP_CREATOR_OPENINGS` in `ugc-mobile/lib/app-creator-opening/`, which the creators draw before their catalog
  arrives; see "Changing a model we already run").

New optional keys are fine.

One thing reaches phones only with an OTA, though the model works without it: its name in the app.
The app names models from `MODEL_DISPLAY_NAMES` (`ugc-mobile/lib/model-display-names.ts`), so until an
OTA carries the new line, installed apps leave the model unnamed (never its id) on feed cards, in Details
and in the composer's Made with, while the web and the stored Made with row name it. Ship the line with the
next OTA, and say in the hand-off that the name arrives with it.

The first of those is also a web change: both creators render only what the shared lists in
`ugc-mobile/lib/model-catalog/protocol.ts` name (`CLIENT_RENDERED_CONTROL_TYPES`,
`CLIENT_RENDERED_INPUT_MODE_KEYS`, `CLIENT_RENDERED_INPUT_SLOT_KINDS`, `CLIENT_RENDERED_INPUT_SLOT_ROLES`,
`CLIENT_RENDERED_INPUT_CONSTRAINT_TYPES`), and `src/__tests__/model-catalog-client-parity.test.ts` fails a
catalog build that publishes anything else. Teach both creators the new value, add it to the list, then
emit the release that uses it. A value that an input mode is gated on (`referenceMode: subjects`) counts as
supported by the quote and by the native draft whether or not an `Input mode` control lists it.

## Changing a model we already run

A new price, cap or option follows the same path without the id work: change the code, emit a
release that lists only the changed model, pin it with a manifest test, deploy, then stage and
publish.

The app's guided first video, a new account's first run, opens on the catalog's default video model at its
published settings, so a release that changes the default changes it too, with no app update (since 2026-12-25;
a bundle from before that starts on Seedance 2 Mini at 480p for 5 s, written into the app). A new account has
only its welcome credits, and many people press Enhance before their first run, so keep the default and one
Enhance within the `welcome_credits_v1` grant (`src/__tests__/default-video-price.test.ts` prices both with the
code catalog).

The catalog's default model is also the one each creator opens on when nothing else chose one. The web
creators draw it from their first paint: each page's server reads the published default, or a link's model,
with its control defaults and the run's price (`loadCreatorOpening` in `src/lib/creator-page-server.ts`,
from the catalog store's own copy, at most a minute old), and the page opens on that run (motion unpriced: its price
waits for a clip). So a changed default reaches the web's first paint with the release and no code change.
Each web creator's first pick then waits for the revision the network confirms; on a later revision the video
creator moves to the new default with its published control defaults (`CreateVideoClient.tsx`'s first pick),
and the image and motion creators to the new model, resetting only a setting it does not offer. The app
has no server render: its creators draw the default it was built with, by name and at its published settings,
until their catalog arrives (`APP_CREATOR_OPENINGS` in `ugc-mobile/lib/app-creator-opening/`), and the catalog
then settles a new draft on the default it names (`normalizeCreationDraftForCatalog`, which waits for the
default's details). `src/__tests__/app-creator-opening.test.ts` holds that table to the code catalog, so a
changed default, a new name for it or a new published setting means changing the table in the same piece of
work and shipping it to phones with an app OTA. Until then an installed app opens on the old default and moves
to the new one once the network confirms the catalog's revision (a revision the phone stored never settles a
new draft), with any words typed meanwhile: the opening's model was the app's choice, never the creator's
(`seededModelIds`). A saved draft that holds nothing and is still at its model's published defaults follows a
changed default too, the first time it is opened after the change (the app for every tool, the web video
creator; the web image and motion creators keep a saved draft's model). A draft with words, files or a changed
setting keeps its model. So a changed default reaches existing accounts' untouched drafts, at its own price.

## Background

- `docs/audits/model-onboarding-audit-2026-08-16.md`: why the registration tests and the
  exhaustive video checks exist.
- `docs/audits/kie-new-models-2026-12-26.md`: the latest scan of Kie models we do not run yet
  (the 2026-10-07, 2026-11-05, 2026-11-14, 2026-12-12, 2026-12-19, 2026-12-21 and 2026-12-24 scans
  are beside it).
- Worked examples: GPT Image 2.5 (#148, two image tiers on the declarative adapter) and commit
  `c4ab9b10` (seven models, video included).
