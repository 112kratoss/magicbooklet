# Generation-model catalog operations

Supabase is the curated source of truth for the production generation-model
catalog. Browser and mobile clients read the public projection through
Magicbooklet APIs; they never read Kie or the private catalog tables directly.

The release workflow is deliberately non-interactive and revision guarded:

1. Validate a version-controlled manifest locally.
2. Diff its fully materialized release against the active Supabase release.
3. Stage it atomically as an immutable `shadow` release.
4. Exercise the shadow release through application preview, quote, and provider
   payload tests.
5. Publish it atomically with the expected active revision.
6. Roll back atomically if post-publication checks fail.

Provider capability checks remain advisory. They can inform a new manifest, but
they never edit or publish a release.

## Files

- Release manifests:
  `config/generation-model-catalog/releases/`
- Operations CLI:
  `scripts/ops/generation-model-catalog.ts`
- Schema-v2 control plane:
  `supabase/migrations/20260724090000_generation_model_catalog_schema_v2.sql`
- Database contract test:
  `supabase/tests/database/generation_model_catalog_schema_v2.test.sql`

The initial v2 manifest is
`2026-07-24-seedance-2-hd.json`. It is pinned to production revision
`e271b74557d1e248`, asserts the complete 29-model inventory, upgrades every
legacy descriptor to v2, and replaces Seedance 2 with:

- 480p, 720p, 1080p, and 4K controls;
- 19/41/102/208 credits per output second without a reference video;
- 11.5/25/62/128 credits per input-plus-output second with reference video;
- a required reference-video duration plus a 15-second combined video limit;
- reference-audio count/per-file metadata remains advisory until clients can
  report audio duration reliably;
- the generic private `kie-task-v1` adapter mapping; and
- acceptance quotes of 714 credits for 7-second 1080p and 1,456 credits for
  7-second 4K generation.

The manifest keeps provider model IDs, mappings, validation rules, and pricing
outside `publicDescriptor`. API keys and arbitrary provider endpoints are
rejected.

## Prerequisites

Apply pending Supabase migrations before using any mutation command. Commands
that read Supabase require:

```text
SUPABASE_URL
SUPABASE_SERVICE_ROLE_KEY
```

`NEXT_PUBLIC_SUPABASE_URL` may be used instead of `SUPABASE_URL`. The service
role key must only exist in a trusted operator environment. Never put it in a
manifest, shell history, mobile build, browser bundle, issue, or command output.

Production application servers must use:

```text
GENERATION_MODEL_CATALOG_SOURCE=database
```

Do not publish until the backend’s schema-v1 projection and schema-v2 endpoint
both pass against the staged release.

## Validate

Validation is local, read-only, and does not require Supabase credentials:

```sh
npx tsx scripts/ops/generation-model-catalog.ts validate \
  --manifest config/generation-model-catalog/releases/2026-07-24-seedance-2-hd.json
```

Validation rejects, among other failures:

- an unexpected base revision or model inventory;
- invalid defaults or control defaults;
- incompatible descriptor schemas;
- unsupported adapters, pricing strategies, or validation rules;
- arbitrary adapter endpoints or embedded credentials;
- negative prices; and
- acceptance quotes that do not match the declarative pricing config.

Use `--json` for machine-readable, sanitized output.

## Diff

Diff reads the active release and materializes the complete target locally. It
never prints provider mappings, adapter payload mappings, or prices:

```sh
npx tsx --env-file-if-exists=.env.local \
  scripts/ops/generation-model-catalog.ts diff \
  --manifest config/generation-model-catalog/releases/2026-07-24-seedance-2-hd.json
```

The command fails if the active revision or model inventory differs from the
manifest guard. Update the manifest from a reviewed active snapshot instead of
overriding that guard.

## Stage

The first command is a read-only dry run:

```sh
npx tsx --env-file-if-exists=.env.local \
  scripts/ops/generation-model-catalog.ts stage \
  --manifest config/generation-model-catalog/releases/2026-07-24-seedance-2-hd.json
```

After reviewing the diff, stage the full release atomically:

```sh
npx tsx --env-file-if-exists=.env.local \
  scripts/ops/generation-model-catalog.ts stage \
  --manifest config/generation-model-catalog/releases/2026-07-24-seedance-2-hd.json \
  --apply \
  --expected-active e271b74557d1e248 \
  --confirm-revision seedance2-hd-v2-20260724
```

The database repeats the policy checks inside the same transaction and marks
the successful release `shadow`. No partial release survives a failure.

## Shadow verification

Before publishing, exercise the staged revision without deducting real user
credits:

1. Fetch both public schema projections and confirm v1 hides v2-only models.
2. Confirm Seedance 2 exposes 480p/720p/1080p/4K to schema-v1 and schema-v2
   compatible clients.
3. Quote 7-second 1080p and 4K requests and confirm 714 and 1,456 credits.
4. Quote a reference-video request with known duration and confirm billing uses
   the reference-video duration plus output duration.
5. Build the Kie request and confirm `bytedance/seedance-2`, `1080p`/`4k`, and
   slot URLs are mapped correctly.
6. Confirm invalid settings, missing duration metadata, stale revisions, and
   unavailable adapters fail closed before any credit deduction.

Do not call Kie from a client or expose the shadow release’s private columns in
preview responses.

## Publish

Preview publication with a read-only command:

```sh
npx tsx --env-file-if-exists=.env.local \
  scripts/ops/generation-model-catalog.ts publish \
  --manifest config/generation-model-catalog/releases/2026-07-24-seedance-2-hd.json
```

Publishing requires the manifest, `--apply`, the exact active revision, and the
exact target revision:

```sh
npx tsx --env-file-if-exists=.env.local \
  scripts/ops/generation-model-catalog.ts publish \
  --manifest config/generation-model-catalog/releases/2026-07-24-seedance-2-hd.json \
  --apply \
  --expected-active e271b74557d1e248 \
  --confirm-revision seedance2-hd-v2-20260724
```

The RPC locks the target and active releases, validates the target again,
retires the previous release, and activates the target in one transaction.

After publication, force-refresh the API catalog cache and verify:

- `GET /api/generation-models?platform=mobile&schemaVersion=1`;
- `GET /api/generation-models?platform=mobile&schemaVersion=2`;
- ETag behavior;
- the 714/1,456-credit quotes; and
- a controlled provider payload build before enabling real generation traffic.

## Roll back

Preview the rollback target without mutating:

```sh
npx tsx --env-file-if-exists=.env.local \
  scripts/ops/generation-model-catalog.ts rollback \
  --target-revision e271b74557d1e248
```

Rollback also requires exact revision confirmation:

```sh
npx tsx --env-file-if-exists=.env.local \
  scripts/ops/generation-model-catalog.ts rollback \
  --target-revision e271b74557d1e248 \
  --expected-active seedance2-hd-v2-20260724 \
  --apply \
  --confirm-revision e271b74557d1e248
```

The RPC switches the active release atomically. Keep the failed release and its
provider-check history for audit; do not edit a staged, active, or retired
release in place.

## Adding later models

The end-to-end procedure for adding a model (provider checks, where it registers
in code, emitting and pinning its release, and deploying the code before
publishing) is [model-onboarding.md](model-onboarding.md). This section covers
only what the catalog allows.

A model using schema-v2 controls and an existing allowlisted server adapter can
be launched with another reviewed manifest and no mobile build. A new provider
protocol still requires a backend adapter deployment. It must never be modeled
as an arbitrary URL or executable payload template in the database.

The CLI also runs as `npm run ops:generation-model-catalog -- <command> …`,
which loads `.env.local` when it exists.

## The model lists

Which models people see first, which are folded away as older versions, the word beside a name and
the line under it are one file, `src/lib/model-list-order.ts` (`MODEL_LISTS`), laid over the code
catalog wherever it is emitted or served. Every client follows the published `sortOrder`, `badge`,
`recommended` and `description`, so a change to the lists is a catalog release and needs no web
deploy and no app update. `src/__tests__/model-list-order.test.ts` holds the rules:

- **Recommended:** the owner's picks, in the owner's order, the tool's default model first.
- **More models, newest first:** every other current model.
- **Older versions:** a model whose newer version we run. Its line names that version, and the
  list folds these away.
- One word beside a name at most, where it helps a person choose ("Anime", "With sound"). `New` is
  on four models at most, over all tools, because What's new shows four.
- Price, balance and usage never decide the order (owner, 2026-12-20 and 2026-12-25).

The short line leaves out most of what a model does, so each row of `/models` also carries `about`,
the model's sentence from the code (`src/lib/model-about.ts`). No list draws it; the search of every
list reads it, so "audio", "Google" or "typography" still finds a model whose line does not say so.
It is served, not published: a change to it is a web deploy, which people who already loaded this
release's list see at the next release, since a list is cached for good under its revision. A model
the server's code does not know falls back to its published line.

To change the lists:

1. Edit `MODEL_LISTS` and run its test. It checks every figure a line names against the model's own
   settings.
2. Run `src/__tests__/generation-model-catalog-drift.test.ts`: it fails for each model whose place,
   word or line now differs from its newest release. Emit a release with those models, pin it, then
   stage and publish it as any other.

A pick's number counts up from 0 (`MORE_MODELS_FROM` and `OLDER_MODELS_FROM` in
`ugc-mobile/lib/model-list-sections/` are where the other two parts begin). The other parts count
down from the end of their range by launch, so launching a model or making one an older version
moves no other model's number. The web, the app and the canvas menus read the parts from those
numbers with that same shared module; a list with no number in the second range is drawn whole,
with no headings.

The published line is written for a list row, so a page that shows one model on its own, the cost
table and the agents' MCP tools read the model's full sentence instead (`src/lib/model-about.ts`).

## Every release is emitted, then pinned

Manifests come from `npm run ops:generation-model-catalog:emit` (see the header of
`scripts/ops/emit-generation-model-catalog-entries.ts`), never from editing JSON by hand, and
each committed release gets a test under `src/__tests__/*-manifest.test.ts` asserting its
entries equal the code build (`buildListedGenerationModelCatalog`, or
`buildGenerationModelCatalog` in the releases before `model-lists-20261225`, and
`buildCodeGenerationModelOperations`). The 2026-09-04 MiniMax release showed why: its
pricing strategy was changed in the manifest alone, so the code build still emitted the
previous shape and the next emitted release would have carried production back to it. A
pinned test fails the moment a manifest and the code disagree, whichever side moved.

A release that introduces models names them with `--adds`. Staging refuses any entry that is
neither in the base release's inventory (`expectedModelIds`) nor declared in `addsModelIds`, and
`expectedModelIds` describes the release being cloned, so the emitter writes the added ids to
`addsModelIds` and leaves them out of `expectedModelIds`. Until 2026-09-11 this needed a
throwaway script, since removed.

## Scalable public transport (v1)

The additive `/api/model-catalog/v1` transport retains descriptor schema 3 and
leaves `/api/generation-models` schemas 1–3 available for installed clients.
Supabase remains the published authority for both platforms. Every read takes
`platform=web|mobile` (default `web`) and returns only the entries enabled for
that platform, with that platform's defaults, so web-only or mobile-only
availability and per-platform defaults stay a supported release shape. The CLI
measures each platform's byte budgets on the fully materialized release during
staging and rechecks the stored draft before publish. Provider adapters must
deploy before a catalog release that uses them.

| GET endpoint (every one takes `platform=`) | Response | Decoded UTF-8 ceiling |
| --- | --- | --- |
| `/current?platform=…` | Revision, platform defaults, category counts | 2 KiB |
| `/models?platform=…&revision=…&kind=…&cursor=…&limit=…` | Ordered summaries, each with `about`, and `nextCursor` | 16 KiB |
| `/models/{id}?platform=…&revision=…` | One descriptor in a details envelope | 16 KiB |
| `/details?platform=…&revision=…&ids=…` | Up to eight descriptors and `missingIds` | 128 KiB |

Lists default to 32 and cap at 50. Cursors bind revision, platform, category,
sort order, and model ID. Keep using the same revision until paging completes,
including when another release becomes active. Model IDs and revisions share one
character set (`[A-Za-z0-9._-]`, at most 120 and 128 characters); clients treat
an ID outside it as missing instead of sending it, so one malformed selection
cannot fail the batch that carries the default. Missing batch IDs are explicit;
a missing single model is a 404. Invalid requests are 400; unpublished/unknown
revisions are 404. Error responses are not cached, and the server logs them as
warnings rather than backend errors.

`/current` has a 30-second edge lifetime and a 30-second origin lifetime, with
no stale-while-revalidate window. Published revision responses are immutable,
with weak/strong conditional ETag support. Public RPCs are service-role-only,
read active or previously activated retired releases, and never select provider
or pricing columns for public responses. Shadows remain operator-only.

Clients check on creation-screen entry and when model selection opens. There
is **no periodic polling or five-minute freshness guarantee**. An already open
picker may keep its revision until the customer closes and reopens it; restarting
the app also refreshes it. Offline clients retain validated cached data and retry
when the customer opens selection or uses Retry. Quotes and normal generation
starts continue rejecting a stale revision. Public historical descriptors never
authorize historical purchases; trusted template pins remain a separate path.

The web workflow editor makes one more check, immediately before it starts a
canvas run. A run stores the revision it is started with, and its steps are
priced later by the run worker, which can only end a step whose revision is no
longer the active one; it has no way to ask the page to refresh. So the editor
reads `/current` again, loads its canvas models' descriptors for that revision,
and does not start the run when one of them is gone or the revision cannot be
read. That closes the case of a tab left open across a release. It cannot close
the minute around a publication: `/current` may answer with the previous
revision for the cache lifetimes above, and each server instance keeps the
active release it prices against for up to 60 seconds, so a run started in that
minute, or a release published while a run is in progress, can still end a step
with the changed-catalog message.

Pickers progressively read summaries while open. Selected/default descriptors
load independently of list pages. Workflows request groups of eight with at most
two detail requests in flight. Persistence retains at most 100 descriptors across
two revisions, prioritizing open drafts; a workflow with more references retains
its live descriptors without expanding disk storage. Missing models preserve
drafts and require explicit replacements. Loading a descriptor cannot submit a
request or silently change its model.

Release payload measurements use UTF-8 bytes, including the full materialized
release. The old 57,344-byte aggregate ceiling remains a reported regression
signal rather than a reason to disable models. Legacy response status, parsing,
and latency are still gates. The performance harness discovers a published
revision before testing page/detail/batch targets; compressed sizes are reported
separately. Server logs record transport, revision, endpoint, status, decoded
bytes, latency, and errors through the existing backend logger.

Rollout sequence remains additive backend/migration → web → guarded mobile OTA.
Run Repository Quality, migration replay/database tests, browser checks, installed
iOS/Android checks, production health/performance checks, and the exact shipped
runtime fingerprint checks. Publish OTA only through `ugc-mobile/scripts/publish-ota.mjs`
at 10%, then increase to 100% after at least 24 hours of healthy telemetry and
successful device checks. Keep the activity locks and legacy endpoints. Roll back
a client release for client failures; use atomic catalog rollback for model
configuration failures. Do not edit fingerprints to make a preflight pass.
