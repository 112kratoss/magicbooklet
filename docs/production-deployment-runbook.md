# Production Deployment And Operations Runbook

Last updated: 2026-08-10

## Production Topology

- Web and shared API: Vercel Pro project `ugc-app`.
- Function region: `bom1` (Mumbai), version-controlled in `vercel.json`.
- Database, Auth, and Storage: Supabase Pro project `ildfmhozpibwiopeavfg` in `ap-south-1` (Mumbai).
- Production branch: `main`.
- Production domains: `magicbooklet.com` and `www.magicbooklet.com`.
- Background scheduling: `/api/cron/backend-jobs` every ten minutes for the
  lightweight registry, plus dedicated ten-minute
  `/api/cron/generation-completions` and `/api/cron/media-preview-repair`
  invocations so network/FFmpeg work cannot kill the shared scheduler.
- Manga to anime's and Anime Studio's writing: each part of a run's write is made in a call of its own to
  `/api/cron/studio-write?run=<id>` (600 s), which is no cron. The server wakes it itself
  with `CRON_SECRET` at `NEXT_PUBLIC_SITE_URL` (`src/lib/studio-write-wake.ts`), and each
  part wakes the next. With either of the two missing, or when the wake fails
  (`anime_studio_writer_call_not_started` in the logs), the pass that found the write due
  makes it in its own time, as before. With `STUDIO_FILM_CHECK=1` (off until the privacy
  page and the app's AI data question cover it), the same call looks at a finished Manga to
  anime film against its pages instead (`src/lib/studio-film-check.ts`): what is wrong is kept in
  `anime_studio_runs.film_check` and logged as `studio_film_checked`, and nothing is made or
  charged again. The pass that ends the run wakes it, and the backend-jobs cron wakes one
  that is still to be made, one film a pass and three tries at the most.

`.github/workflows/production-release.yml` owns normal production releases. It runs
only after every `Quality` job succeeds for the current `main` SHA, applies
Supabase migrations, deploys the Edge Function, creates a production-configured
Vercel deployment without assigning the domains, verifies that deployment, and
only then promotes it. Vercel Git integration may continue to create previews,
but it must not independently move the production domains for `main`.

The same workflow has a guarded manual entry point for configuration-only
redeployments. It ignores the branch selected in the GitHub Actions UI, resolves
the current remote `main` SHA, and requires a successful push-triggered `Quality`
run for that exact SHA before it can enter the protected `production`
environment. The operator must declare whether abandoned-upload reclaim is
expected to be effectively enabled; the staged protected health response must
match that declaration before promotion.

## Required Environment Contract

The protected backend health endpoint reports only missing capability names, never values. Production requires:

- Supabase URL: `NEXT_PUBLIC_SUPABASE_URL` or `SUPABASE_URL`.
- Supabase client key: `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
- Supabase privileged key: `SUPABASE_SERVICE_ROLE_KEY`.
- Proxy-to-route identity assertion: `IDENTITY_ADMISSION_SECRET` (at least 32
  random bytes, server-only, configured identically for the proxy and route
  runtime).
- Canonical origin: `NEXT_PUBLIC_SITE_URL`.
- Scheduler authentication: `CRON_SECRET`. `CRON_SECRET_PREVIOUS` is a temporary rotation-only variable (see the rotation procedure below).
- Protected ops dashboard authentication: `OPS_READ_SECRET`. `OPS_READ_SECRET_PREVIOUS` is a temporary rotation-only variable (see the rotation procedure below).
- Generation provider: `KIE_AI_API_KEY`.
- Generation model catalog: `GENERATION_MODEL_CATALOG_SOURCE` set to `shadow` while comparing a candidate database release, then `database` after the active release is verified. `code` is the emergency fallback.
- Generation webhook ingress: `KIE_PROVIDER_WEBHOOK_SECRET` (with legacy `WEBHOOK_SECRET` accepted only during rotation). KIE callbacks go to the Supabase `kie-webhook` Edge Function, never directly to the HMAC-only application endpoint.
- Generation webhook forwarding authentication: `KIE_WEBHOOK_HMAC_KEY`; the Edge Function signs the provider task id and a five-minute timestamp before forwarding to Vercel. `KIE_PROVIDER_WEBHOOK_SECRET_PREVIOUS`, `KIE_WEBHOOK_HMAC_KEY_PREVIOUS`, and `WEBHOOK_SECRET_PREVIOUS` are temporary rotation-only variables and should be removed after in-flight jobs expire.

Kie only supports a callback URL for this integration, so the provider ingress
credential remains in that URL's query string. Treat the entire callback URL as
a secret: it must not be copied into application logs, tickets, analytics, or
error payloads. The Edge Function accepts the current and previous provider
secret for rotation, compares fixed-length digests, bounds the request body,
and applies a 15-second timeout to the signed Vercel forward.
- Provider media import allowlist: `MEDIA_IMPORT_HOST_ALLOWLIST` (comma-separated HTTPS hostnames; `*.example.com` matches subdomains only). Include every provider CDN host that can appear in temporary generation output URLs. Imports fail closed when a host is absent, redirects leave the allowlist, DNS resolves privately, the media type is invalid, or the response exceeds its byte limit.
- Razorpay: `NEXT_PUBLIC_RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET`.
- RevenueCat: `REVENUECAT_SECRET_API_KEY` or `REVENUECAT_REST_API_KEY`, plus `REVENUECAT_WEBHOOK_AUTH_TOKEN`. Both are production-validated: backend health reports invalid commerce config when either is unset, which fails release verification.
- Creator payouts: `CREATOR_PAYOUT_DETAILS_ENCRYPTION_KEY` (base64 of 32 random bytes, `openssl rand -base64 32`). Encrypts `creator_payout_requests.payout_details` at rest. Deliberately not deploy-blocking, but payout requests fail closed in production until it is set.
- Invite attribution hashing: `REFERRAL_ATTRIBUTION_HASH_SECRET` set to a dedicated long random secret.
- One-time promotion claim ledger: `ACCOUNT_IDENTITY_FINGERPRINT_SECRET` set to a dedicated long random secret and then never rotated — the digests are durable, and rotation resets the ledger's memory of past welcome-credit claims (the service-role-derived fallback works but ties that memory to the service-role key). Use the same value when running `npm run backfill:welcome-credit-fingerprints`.
- Verified iOS links: `APPLE_TEAM_ID` and `IOS_BUNDLE_ID`.
- Sign in with Apple account deletion: `APPLE_SIGN_IN_KEY_ID` and the sensitive
  `APPLE_SIGN_IN_PRIVATE_KEY` `.p8` value. The backend uses these with
  `APPLE_TEAM_ID` and `IOS_BUNDLE_ID` to exchange the native one-time code,
  bind it to the authenticated Apple identity, and revoke Apple authorization
  before deleting account data. Never expose the private key through a
  `NEXT_PUBLIC_` or Expo variable.
- Sign in with Apple account deletion on the website:
  `NEXT_PUBLIC_APPLE_SERVICES_ID`, the website's Services ID (public, it is in
  every Apple authorize URL). The deletion page sends an account with an Apple
  identity through Apple with it, and the backend redeems and revokes that
  code with it, signed by the same key. Unset, `/delete-account` sends such an
  account to the iPhone app. Set it only once Apple takes the page's return
  URL (`--probe-apple-web-deletion`, "Sign in with Apple on the web" below);
  the page reads it at build, so a change needs a deploy.
- Verified Android links: `ANDROID_APP_SHA256_FINGERPRINTS` and `ANDROID_PACKAGE_NAME`.
- Release identity: `RELEASE_GIT_SHA` is injected by the production release
  workflow. Do not configure it manually in Vercel.

`NEXT_PUBLIC_APP_STORE_URL` and `NEXT_PUBLIC_PLAY_STORE_URL` are optional: both listings are live and `src/lib/app-store-links.ts` carries their links, which the variables override when set. They are where the invite pages send a visitor for the app (`src/components/InviteHandoffBar.tsx`); the Play link gains the invite as its install `referrer`.

Optional alert delivery can be enabled with `BACKEND_ALERT_DELIVERY_URL`, plus optional `BACKEND_ALERT_DELIVERY_AUTH_HEADER`. The protected backend dashboard is the no-extra-vendor monitoring baseline, so the external alert hook is not a required production capability.

`KIE_BALANCE_ALERT_CREDITS` is optional: the Kie.ai credit balance, in Kie credits, below which the `kie-account-balance` job alerts the operator (default `2000`; a value that is not a positive number falls back to the default and logs `kie_balance_alert_threshold_invalid`). The job reads the balance with `KIE_AI_API_KEY` and pushes its alert through `BACKEND_ALERT_DELIVERY_URL`; with that unset the alert is only recorded (job run summary, the `Kie credit balance` panel of `/api/ops/backend-dashboard` and the `/admin` overview, and the `kie_balance_alert_raised` log event), so set the delivery URL if a low balance should reach anyone. See "Kie credit balance" under Production Alert Delivery Wiring.

`MEDIA_UPLOAD_RECLAIM_ABANDONED` is an optional, deliberately-off gate on the
`media-upload-reclaim` job — see "Staged Upload Reclaim" below before setting it.

`RECIPE_COPY_SWEEP_DELETE` is an optional, deliberately-off gate on the
`recipe-copy-sweep` job: unset, the job only reports what it would remove — see
"Recipe Copy Sweep" below before setting it to `true`.

`MCP_SERVER_DISABLED` is the optional kill switch for the agents' MCP server
(`/api/mcp` and its posting-only form, `/api/mcp/posts`): `1` answers every call 503 with `Retry-After` before any token is
read. Leave it unset; see `docs/mcp-server-operations.md`.

`LAYOUT_SERVER_CLIPS_DISABLED` is the optional switch for the layout clips this server draws for an
agent (`/api/cron/layout-export-draw`): `1` leaves every clip an agent asks for to the creator's own
open Layout Studio, and the agent is told to have it opened. Leave it unset; see "The kill switch"
in `docs/mcp-server-operations.md`.

`EDIT_SERVER_FILMS_DISABLED` is the optional switch for the films of video edits this server makes for an
agent (`/api/cron/video-edit-film`): `1` refuses new ones and begins no run, and the editor's own Export goes
on. Leave it unset; see "The kill switch" in `docs/mcp-server-operations.md`. That route alone ships the
canvas films are drawn on (`@napi-rs/canvas`, some 30 MB), which `npm run build:verify` holds it to.

`PROMPT_ENHANCER_FALLBACK_DISABLED` is the optional kill switch for the prompt enhancer's second
writer. Enhance asks GPT 6.1 Terra, on Kie's Responses endpoint (the first writer since 2026-12-17,
when Kie's Gemini endpoint had failed for hours on four days in two weeks); when an ask fails on
Kie's side (a server error, a dropped connection, an unreadable answer, an error object) it asks
Gemini 3.6 Flash at Kie with the same prompts, pictures and plan schema, and logs
`promptenhancer_answered_by_fallback` when that answer is the one kept. Gemini is asked the same
way when Terra declines the request: no plan (an answer cut short or with no text), or a 400 or
422 that survives the ask without the schema, such as a HEIC or AVIF picture Terra cannot read or
a prompt its policy stops. Gemini is also asked when Terra has not answered in twelve seconds
(since 2026-12-19): Terra that slow is writing a long plan, 24 to 42 s for a Kling 4.5 Preview
brief that day against Gemini's 9 to 13 s, so a second Terra ask could not overtake the first;
the first answer of the two is kept. Terra still gets its second ask after a failure on Kie's
side, though not after a decline: when Gemini fails in its turn, when Gemini has not answered in
twelve seconds after a failure (sooner where the deadline is near), or after a slow first ask
only once thirteen seconds of the wait are left, and when under fourteen seconds of the wait are
left, which is too little for Gemini to answer in. So an Enhance makes three asks at most, each sent a second time without its schema
where Kie refuses the schema, and can leave three provider rows where it left two. `1` or `true` (trimmed, any case) takes the second writer out, and a slow Terra is then asked again, as before. Leave it unset.
Both writers bill the same Kie account and are recorded under the one provider service name,
`KIE prompt enhancer`, so backend health reads them together. Two things an operator should
know: a failure Kie answers inside an HTTP 200 leaves no provider row for either writer, so how
often Gemini is answering shows only in that log line; and the usage row of an Enhance names
Terra as its model whichever writer answered, since it is written before the ask.

Vercel environment values are captured when a deployment is built. Adding,
changing, or removing a Production environment value does not alter the running
deployment: complete a verified configuration-only redeployment after every
such change. This includes both setting and removing
`MEDIA_UPLOAD_RECLAIM_ABANDONED`.

Keep secrets scoped to Production unless a separate preview environment has isolated provider credentials and an isolated database. Never connect untrusted preview branches to production service-role credentials.

### Rotating `CRON_SECRET` And `OPS_READ_SECRET`

Both secrets support dual-key rotation, mirroring the KIE `*_PREVIOUS` webhook pattern, so rotation is a two-step deploy instead of a hard cutover:

1. Copy the current value into `CRON_SECRET_PREVIOUS` (or `OPS_READ_SECRET_PREVIOUS`) in the Vercel Production environment.
2. Set a new value in `CRON_SECRET` (or `OPS_READ_SECRET`) and redeploy. Both values now authenticate, so Vercel cron and any external monitor keep working mid-rotation.
3. Move every external consumer to the new value. Vercel cron reads `CRON_SECRET` from the same environment and follows automatically; uptime monitors and operator scripts that call `/api/ops/*` must be updated by hand.
4. Remove the `*_PREVIOUS` variable and redeploy. Confirm the old value now receives `401` and the new value still receives `200`.

Authorization stays fail-closed: when neither the primary nor the `*_PREVIOUS` variable is configured, every request is rejected. Do not leave `*_PREVIOUS` values in place after rotation completes.

## Pre-Deployment Gate

1. Confirm the intended branch and worktree scope with `git status --short --branch`.
2. Review migration parity with `supabase migration list --linked`.
3. Preview database changes with `supabase db push --linked --dry-run`.
4. Run the focused tests for changed domains.
5. Run the broad gates:

```bash
npm ci
npm test
npm run lint
npm run build
npm audit --omit=dev
cd ugc-mobile
npm ci
npm test
npm run typecheck
```

6. List production environment variable names without pulling values:

```bash
npx --yes vercel@57.0.0 env ls production --format=json
```

7. Confirm Supabase security and performance advisors. Leaked-password protection must be enabled before broad public launch. Use percentage-based Auth database connections before increasing compute size.

## External Dashboard Gates

These settings are intentionally verified against the provider dashboards/advisors because they are outside the application codebase:

- GitHub `production` environment: configure `SUPABASE_ACCESS_TOKEN`,
  `SUPABASE_PROJECT_REF`, `VERCEL_ORG_ID`,
  `VERCEL_PROJECT_ID`, `VERCEL_TOKEN`, and `OPS_READ_SECRET`; set
  `PRODUCTION_BASE_URL` as an environment variable. Protect the environment
  with the repository's chosen release approvers.
- Vercel project: keep Git previews if useful, but disable independent automatic
  production-domain assignment for `main`. Configure the `Quality` GitHub
  Actions workflow as a required Deployment Check as a second guard. Verify
  with a harmless release that a failed or still-running `Quality` workflow
  cannot move `magicbooklet.com`; only `Production release` may promote it.
- Supabase project `ildfmhozpibwiopeavfg`: enable leaked-password protection in Auth Email/password settings, then re-run security advisors until `auth_leaked_password_protection` is gone. Supabase docs: `https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection`.
- Supabase project `ildfmhozpibwiopeavfg`: switch Auth database connections from the fixed `10` connection strategy to percentage-based allocation before increasing compute size, then re-run performance advisors until `auth_db_connections_absolute` is gone. Supabase docs: `https://supabase.com/docs/guides/deployment/going-into-prod`.
- Google Auth Platform (Google Cloud project `magicbooklet`): done on 2026-11-28. The app is published (In production) and its brand is verified and shown. The brand is made of:
  - the name `Magicbooklet` and the logo;
  - the home page `https://magicbooklet.com/`, the privacy policy `https://magicbooklet.com/privacy` and the terms `https://magicbooklet.com/terms`. Keep those pages public.
  - `magicbooklet.com` as the only authorized domain.

  Keep the production Google OAuth client connected in Supabase Dashboard > Auth > Providers > Google. Changing the name, the logo, the home page, the privacy policy link or the domains means verifying the brand again; Google saves the change as draft branding until then. Google fails any domain it cannot verify as ours, such as a `supabase.co` host or an old site. Supabase docs: `https://supabase.com/docs/guides/auth/social-login/auth-google`.
- Supabase project `ildfmhozpibwiopeavfg`: the custom domain `auth.magicbooklet.com` is active since 2026-11-28. Its DNS records, the return URLs registered at Google and Apple, the repository variable `SUPABASE_AUTH_CALLBACK_URL`, the checks and the rollback are under "Custom auth domain" below. Supabase docs: `https://supabase.com/docs/guides/platform/custom-domains`.
- Apple Services ID, the Supabase Apple provider, and the repository secrets `APPLE_SIGN_IN_PRIVATE_KEY` and `SUPABASE_AUTH_CONFIG_TOKEN` that the monthly client-secret renewal reads: under "Sign in with Apple on the web" below.
- Before this repository goes private on GitHub Free: environment secrets stop being readable there. The `production` environment's secrets (`SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`, `VERCEL_TOKEN`, `OPS_READ_SECRET`) and `mobile-production`'s `EXPO_TOKEN` need repository copies under the same names, with `vars.TESTFLIGHT_INTERNAL_GROUP` checked too, and environment protection rules stop applying. Do this before the switch.
- RevenueCat project `proj4a602455`: send a production test webhook for integration `whintgr1689ecfb68` to `https://magicbooklet.com/api/mobile/commerce/revenuecat-webhook`, then verify Vercel logs show the route accepted the signed event. Current configured event types are `cancellation`, `non_renewing_purchase`, and `refund_reversed`.

The local Supabase config baseline is intentionally stricter than the original project default: `minimum_password_length = 8`, `password_requirements = "lower_upper_letters_digits_symbols"`, and `secure_password_change = true`. Do not push a Supabase config change that weakens those values.

Google's sign-in page changed twice on 2026-11-28, both times on the server, for the website and every installed app at once:
- **Custom domain:** without a verified brand, the page names the site of the return URL Supabase gives Google, which is Supabase Auth's own callback. It read "to continue to ildfmhozpibwiopeavfg.supabase.co" until the custom domain went live, then "to continue to magicbooklet.com".
- **Verified brand:** once the brand was verified and published that evening, the page shows the Magicbooklet logo and reads "to continue to Magicbooklet", with the privacy policy and terms on magicbooklet.com.

Leave production `NEXT_PUBLIC_SUPABASE_URL` (and the app's `EXPO_PUBLIC_SUPABASE_URL`) on `ildfmhozpibwiopeavfg.supabase.co`: "Custom auth domain" below says why a switch would sign everyone out.

The Google Auth Platform app is External and In production. Sign-in asks Google only for `email profile`, so it needs no data-access review. Adding a sensitive or restricted scope would need Google's review first, and until then users see Google's unverified-app warning.

Use the repeatable production gate helper after each external change:

```bash
npm run ops:external-gates
```

For Supabase Auth, prefer the narrow Management API patch over `supabase config push`. The local `supabase/config.toml` also contains development rate-limit and email-confirmation settings, so a broad config push can unintentionally mutate production. With a scoped Supabase Management API token, this command applies only leaked-password protection and the Auth DB connection strategy:

```bash
SUPABASE_MANAGEMENT_API_TOKEN=... npm run ops:external-gates -- --apply-supabase-auth
```

The default patch is `password_hibp_enabled = true`, `db_max_pool_size_unit = "percent"`, `db_max_pool_size = 17`, and `external_anonymous_users_enabled = true`. The `17%` value preserves the current effective Auth cap of roughly 10 connections on the current 60-connection database while allowing the cap to scale with future compute upgrades. Override it with `SUPABASE_AUTH_DB_POOL_PERCENT` only after reviewing live connection telemetry or Supabase support guidance.

### Guest checkout ordering (App Review 5.1.1(v))

`external_anonymous_users_enabled` and migration `20260811100000` must land in this order, and the order is not interchangeable:

1. **Apply `20260811100000` first.** It takes the 25-credit grant out of `handle_new_user()` and moves it to the `welcome_credits_v1` program, which only pays out once a real username and display name exist. Until it lands, every anonymous sign-in mints 25 credits — one API call each, repeatable on every reinstall.
2. **Then flip the Auth setting** with `--apply-supabase-auth`.

`supabase/config.toml` governs the local stack only, so the production flip is this Management API patch and nothing else. Between the two steps, mobile guest bootstrap fails closed: `signInAnonymously()` errors, the app stays signed out, and it behaves exactly as it did before guests existed. That is a safe intermediate state; the reverse order is not.

Rolling back is the same rule inverted — turn the Auth setting off before reverting the migration, or new guests will keep arriving into a schema that pays them.

For RevenueCat, first verify that the deployed endpoint accepts the same configured authorization header without mutating purchase state. This sends a harmless `TEST` event that the backend intentionally ignores with `200` and private no-store headers:

```bash
REVENUECAT_WEBHOOK_AUTH_TOKEN='Bearer ...' npm run ops:external-gates -- --probe-revenuecat-webhook
```

This probe does not replace the provider-dashboard gate. After it passes, send the RevenueCat dashboard test webhook for integration `whintgr1689ecfb68` and verify Vercel logs show a provider-delivered `POST /api/mobile/commerce/revenuecat-webhook` returning `200`.

## Deployment Order

1. Keep schema changes additive and compatible with the currently released web and mobile clients.
2. Commit and push the reviewed code to `main` once.
3. `Quality` replays all migrations, runs database behavior tests, and verifies the web, E2E, and mobile gates.
4. A successful `Quality` run triggers `Production release` for its exact SHA.
5. The release workflow refuses stale SHAs, previews and applies Supabase migrations, and deploys both edge functions (`kie-webhook`, `embed-post`).
6. It creates a production-configured Vercel deployment with `--skip-domain` and `--force`, then verifies public and protected health plus `/api/app-version` and checks that `buildId` equals the quality-verified SHA. `--force` builds without Vercel's build cache: a restored cache once shipped #151's route-only stylesheet without the new `/models` classes, which a fresh build of the same commit had.
7. It re-checks that `main` has not advanced, promotes the staged deployment, and verifies the production domain serves the same SHA.
   Protected health must identify that exact SHA and report `ok`. The staged
   check rejects missing IDs immediately. After promotion, a valid different
   build ID can be retried for at most 60 seconds and 12 requests; each request
   times out within five seconds. Missing/malformed IDs, HTTP/auth failures,
   redirects, invalid JSON and unhealthy current-build responses fail immediately.
   The verifier never treats missing identity as success or an exhausted wait as
   a successful release. A passing public version check does not replace this gate.
8. Monitor runtime errors, backend alerts, provider failures, and payment reconciliation for at least one scheduler interval.

If the release workflow fails before promotion, production domains remain on the
last known-good deployment. Do not manually promote the staged deployment until
the failed gate is understood. Ad-hoc production deployment is recovery-only and
must be recorded in the change history.

### Configuration-only redeployment

Use the manual `Production release` workflow after changing a Vercel Production
environment value. Do not run `vercel --prod` locally and do not promote a
deployment from the Vercel dashboard.

1. Confirm the intended environment change is saved in Vercel Production.
2. Confirm current `main` has a successful push-triggered `Quality` run.
3. In GitHub Actions, run `Production release`. Set
   `expected_abandoned_reclaim_effective` to the state that should be reported
   after all gates are applied: `true` only when the environment flag is set and
   the code-controlled minimum app version permits abandoned reclaim; otherwise
   `false`.
4. The workflow resolves current remote `main`, stages a new deployment using
   Production values, authenticates to `/api/ops/backend-health`, and refuses to
   promote unless `reclaimPolicy.abandonedReclaimEffective` matches the declared
   state.
5. After promotion, confirm the production domain serves the workflow's exact
   SHA and perform the applicable smoke tests.

Selecting another branch in the Actions UI cannot deploy it: the workflow always
resolves and checks out current remote `main`. A changed or missing effective
reclaim state leaves the deployment staged and production untouched.

## Generation Model Catalog Control Plane

The active Supabase release is the authoritative source for web and mobile model names, controls, lifecycle, provider IDs, and pricing when `GENERATION_MODEL_CATALOG_SOURCE=database`. Clients receive only the sanitized public descriptor through `/api/generation-models`; they never read the catalog tables or private provider configuration directly.

Manage releases through Supabase Studio SQL or another service-role session. There is intentionally no public admin UI in v1:

1. Clone the active revision with `clone_generation_model_catalog(active_revision, new_revision, change_note, operator)`.
2. Edit only the new draft release and its entries. Keep model identity and kind unchanged.
3. Review web/mobile defaults, public descriptors, adapter allowlists, provider IDs, pricing, and verification configuration.
4. Set the release to `shadow`, run application checks with `GENERATION_MODEL_CATALOG_SOURCE=shadow`, and review `generation_model_catalog_shadow_mismatch` logs.
5. Publish atomically with `publish_generation_model_catalog(release_id, expected_active_revision)` and switch the application to `database` after verification.
6. Roll back without destructive edits using `rollback_generation_model_catalog(target_revision, expected_active_revision)`.

Provider verification runs daily as `generation-model-verification`, records sanitized results in `generation_model_provider_checks`, and never publishes or retires a model automatically. Two consecutive discrepancies mark the check degraded for operator review.

## Post-Deployment Smoke Tests

Store `OPS_READ_SECRET` and `CRON_SECRET` in temporary shell environments without printing them. Use `OPS_READ_SECRET` for read-only ops dashboard smoke tests and `CRON_SECRET` only for scheduler/cron tests. Do not place either value in documentation or command history.

### Build And Region

- Confirm the deployment commit SHA matches the intended release.
- Confirm Vercel reports Node.js 24.x and Fluid Compute enabled.
- Confirm `x-vercel-id` routes function execution through `bom1`, matching the Supabase Mumbai region.
- Confirm project cron definitions contain only `/api/cron/backend-jobs` with `*/10 * * * *`.

### Public Cache Contract

```bash
curl -sS -D - -o /dev/null \
  'https://magicbooklet.com/api/generation-models?platform=web&schemaVersion=1'
```

Expect `200`, an `ETag`, and public five-minute caching with stale revalidation.

### Private Cache Contract

```bash
curl -sS -D - -o /dev/null \
  https://magicbooklet.com/api/ops/backend-health
```

Expect `401`, `Cache-Control: private, no-store`, and no shared-cache hit. Repeat for a private mobile endpoint such as `/api/mobile/notifications`.

### Scheduler And Health

```bash
curl -sS \
  -H "Authorization: Bearer $OPS_READ_SECRET" \
  https://magicbooklet.com/api/ops/backend-health

curl -sS \
  -H "Authorization: Bearer $OPS_READ_SECRET" \
  https://magicbooklet.com/api/ops/backend-dashboard

curl -sS \
  -H "Authorization: Bearer $OPS_READ_SECRET" \
  https://magicbooklet.com/api/ops/backend-alerts
```

Expect a configured environment, a current build id, no stale scheduler, no settlement backlog, and no missing required capability. A degraded response blocks release promotion until understood.

## Identity Policy: OAuth Only

Decided 2026-07-25. Magicbooklet authenticates through Google and Apple only. No
SMTP sender is provisioned, and none is planned.

This is a deliberate choice rather than an outstanding task. Without an SMTP
sender, Supabase Auth cannot send password-reset, address-confirmation, or
email-change mail. An email/password account created in that state has no
recovery path: a forgotten password becomes a permanently inaccessible account.
Offering it would be worse than not offering it, so `hook_block_password_signups_until_smtp`
rejects `provider = 'email'` sign-ups with a 403 and the message
"Email sign-up is temporarily unavailable. Continue with Google or Apple."

Keep `auth.email.enable_confirmations = false` while this policy holds; enabling
confirmations without a sender would silently block every affected sign-in.

### Custom auth domain (`auth.magicbooklet.com`)

Live since 2026-11-28 12:21 UTC, on the owner's word that day ("our company
profile instead of the supabase one … i know its a paid one but its okay").
Supabase Auth gives Google and Apple `https://auth.magicbooklet.com/auth/v1/callback`
as the return address, so Google's sign-in page read "to continue to
magicbooklet.com". It has read "to continue to Magicbooklet" since the brand was
verified later that day. Both apply to the website and to every installed app at
once. They all still call `https://ildfmhozpibwiopeavfg.supabase.co`, which keeps
working, and neither client changed.

What it is made of:

- Supabase's Custom Domain add-on on `ugc-app` (Project Settings → Add-ons),
  $10 a month, billed by the hour and not covered by the spend cap.
- DNS at GoDaddy, which serves `magicbooklet.com` (nameservers
  `ns73`/`ns74.domaincontrol.com`):
  - CNAME `auth` → `ildfmhozpibwiopeavfg.supabase.co.`
  - TXT `_acme-challenge.auth`, for the certificate Supabase issues and renews
    (Google Trust Services; the first one runs to 2027-02-26).

  Keep both records: without the CNAME the domain stops answering, and without
  the TXT the next renewal can fail.
- Return URLs registered with the providers:
  - Google Cloud project `magicbooklet` → Google Auth Platform → Clients →
    "magicbooklet" (the web client `811753998986-…`, the project's only client):
    - Authorized redirect URIs: `https://auth.magicbooklet.com/auth/v1/callback`
      and the local stack's two `:54321` URIs.
    - JavaScript origins: `http://localhost:3000`.

    The project's own callback came off this client on 2026-11-28 so Google could
    verify the brand, which needs every domain to be ours. The client also lost
    the `https://ugccopy.com` origin, which no sign-in used, and Branding →
    Authorized domains lost `ildfmhozpibwiopeavfg.supabase.co` and `ugccopy.com`.
    A rollback starts by putting the callback back. Google's policy says a
    production client should hold no URIs only its developers use. The local
    `:54321` callbacks and the `localhost:3000` origin passed the 2026-11-28
    check, but if a later verification flags them, move them to a client of
    their own.
  - Apple Services ID `com.magicbooklet.mobile.web`:
    - Domains: `auth.magicbooklet.com`, `ildfmhozpibwiopeavfg.supabase.co` and
      `magicbooklet.com`
    - Return URLs: `https://auth.magicbooklet.com/auth/v1/callback`,
      `https://ildfmhozpibwiopeavfg.supabase.co/auth/v1/callback` (kept for the
      rollback) and `https://magicbooklet.com/delete-account`
- The repository variable `SUPABASE_AUTH_CALLBACK_URL`, set to
  `https://auth.magicbooklet.com/auth/v1/callback`, is the callback the monthly
  Apple workflow's probe expects. `scripts/ops/production-external-gates.mjs`
  defaults to the same.

Checks. None needs a token, and nothing signs in:

- `npm run ops:external-gates -- --probe-google-sign-in`: Supabase sends
  Continue with Google back to that callback, Google takes it there for the
  client, and the callback's host answers for the project. That last check sees
  a missing CNAME and a certificate that has lapsed or names another host. It
  cannot see a missing TXT record or a failed renewal before the certificate
  lapses (the first one on 2027-02-26), and its only scheduled run is the
  monthly Apple workflow's. The same request with a return URL
  nobody registered goes first and must be refused, so a pass means the probe
  can see a refusal.
- `npm run ops:external-gates -- --probe-apple-web-sign-in`: Supabase sends
  Continue with Apple to the Services ID and back to that callback, and the
  callback's host answers ("Sign in with Apple on the web", step 4). The monthly
  Apple workflow runs it. It does not ask Apple whether it takes the callback;
  the next probe does.
- `npm run ops:external-gates -- --probe-auth-callback-registrations`: whether
  Google and Apple both take `SUPABASE_AUTH_CALLBACK_URL` for Supabase's clients,
  whatever Supabase sends them today. Run it before `supabase domains activate`
  and before `delete`, with the variable set to the callback that will take over.
  Activation sends every sign-in to the new callback at once. It does not ask the
  callback's host, which answers only once its domain is active.

What did not change, and why (checked on 2026-11-28):

- Client URLs. `NEXT_PUBLIC_SUPABASE_URL` and the app's
  `EXPO_PUBLIC_SUPABASE_URL` stay on `ildfmhozpibwiopeavfg.supabase.co`. Don't
  switch them for looks. Both the website's session cookie and the app's stored
  session take their name from the URL's first label
  (`sb-ildfmhozpibwiopeavfg-auth-token`: `src/lib/supabase-auth-cookie.ts`,
  `ugc-mobile/lib/supabase.ts`), so a new host signs every user out unless the
  old name is pinned. Storage URLs written from then on would also carry the new
  host. `src/lib/remote-media-security.ts`, `next.config.ts` (images and CSP) and
  the storage-URL readers recognize the host from that same variable.
- Tokens. The issuer is still `https://ildfmhozpibwiopeavfg.supabase.co/auth/v1`
  (the project's OpenID configuration, read after activation), and nothing here
  checks `iss`. auth-js `getClaims()` checks only the signature and the expiry,
  and no RLS policy or Edge Function reads the claim.
- Storage, Realtime, the REST API and both Edge Functions. They are called at the
  project's address by both clients, the scripts and Kie's callback (`kie-webhook`),
  and Supabase keeps serving that address.
- The agents' MCP server and its OAuth server are the app's own, on
  `magicbooklet.com`. Only the consent page's sign-in goes through Supabase, the
  same way the website's does.
- Auth mail. No Auth mail is sent (the identity policy above), so no mail link
  carries the host.

How activation went, for a repeat:

1. `supabase domains create --project-ref ildfmhozpibwiopeavfg --custom-hostname auth.magicbooklet.com`
   only works once the CNAME resolves (about a minute after it was saved at GoDaddy).
2. Run `supabase domains reverify` until it says "ready for activation". That took
   about two minutes after the TXT resolved.
3. `--probe-auth-callback-registrations` green.
4. `supabase domains activate`.
5. `--probe-google-sign-in` and `--probe-apple-web-sign-in` green, with the
   variable set to the new callback. Retry through the first minute, while the
   new host still answers 400.

Before activation the custom host answers 400 "Project not specified". It went on
answering that for about a minute after activation, so a sign-in finishing in that
minute fails at the callback. None did (auth logs), but activate at a quiet hour.

Rollback (never run). Supabase's docs warn that removing an active custom domain
"may cause some issues" for OAuth, so every provider must take the project's own
callback before the domain goes. Apple still does. Google stopped on 2026-11-28,
for the brand verification:

1. Add `https://ildfmhozpibwiopeavfg.supabase.co/auth/v1/callback` back to the
   Google client's Authorized redirect URIs, and check that it saved.
   - The client page says it adds a URI's domain to the authorized domains
     itself. Google's help says to add the domain first. If the save is
     refused, add `ildfmhozpibwiopeavfg.supabase.co` under Branding →
     Authorized domains, then add the callback.
   - Google cannot verify that domain as ours. Its docs say a domain change on
     a published brand is kept as draft branding, so the published brand may
     stay, but this was never tried. Look at the sign-in page after step 4.
2. `SUPABASE_AUTH_CALLBACK_URL=https://ildfmhozpibwiopeavfg.supabase.co/auth/v1/callback npm run ops:external-gates -- --probe-auth-callback-registrations`:
   both providers must take the project's own callback.
   - Google applies a change over five minutes to a few hours, and one pass
     from one machine doesn't show every Google server has it. Once it passes,
     wait a few hours and run it again before step 3.
   - If it hasn't passed after a few hours, re-check step 1 and stop.
   - If the custom host is already down, skip the wait: Google sign-in fails
     either way, and Apple recovers at once.
3. At a quiet hour, `supabase domains delete --project-ref ildfmhozpibwiopeavfg`.
   Auth should then give Google and Apple the project's own callback again, as
   before activation. Supabase's docs don't say so outright, so step 4 checks
   it. A sign-in already at Google or Apple at that moment comes back to the
   custom host and can fail.
4. With the same variable, `--probe-google-sign-in` and
   `--probe-apple-web-sign-in` must pass.
5. In the same sitting, set the repository variable `SUPABASE_AUTH_CALLBACK_URL`
   to that callback: the monthly Apple workflow's probe reads it. Then, in a PR,
   put the same callback back as the default in
   `scripts/ops/production-external-gates.mjs`; until it merges, give local
   runs the variable.
6. Remove the add-on (Project Settings → Add-ons): it is billed by the hour
   until then.
7. Only after that, and only if wanted, take `auth.magicbooklet.com` out of the
   Google client's redirect URIs and the Apple Services ID, and delete the two
   DNS records at GoDaddy. Removing a provider's entry while the domain is still
   active fails every sign-in through that provider.

### Sign in with Apple on the web

Set up on 2026-11-02: Services ID `com.magicbooklet.mobile.web` ("Magicbooklet
Web", primary App ID `5HNNML93ST.com.magicbooklet.mobile`), its client secret
signed with the Sign in with Apple key `6924Q753C6` of team `5HNNML93ST`, and
Client IDs `com.magicbooklet.mobile.web,com.magicbooklet.mobile`. The secret
minted by hand that day expires 2027-05-01, unless the workflow below replaces
it first.

**Renewal is automatic.** On the 1st of every month,
`.github/workflows/apple-web-client-secret.yml` mints a fresh 180-day secret and
applies it to the Supabase Apple provider through the Management API, so the
live secret is never more than about a month old. It reads two **repository**
secrets: on GitHub Free a private repository cannot read environment secrets,
and this one goes private after launch.

- `APPLE_SIGN_IN_PRIVATE_KEY`: the same `.p8` as Vercel's. Install it with
  `gh secret set APPLE_SIGN_IN_PRIVATE_KEY --repo 112kratoss/ugc-copy < AuthKey_6924Q753C6.p8`.
  The workflow holds the key to `APPLE_SIGN_IN_KEY_SHA256`, the SHA-256 of its
  public half, so a wrong `.p8` (APNs and App Store Connect keys are P-256 too)
  is refused before anything is minted.
- `SUPABASE_AUTH_CONFIG_TOKEN`: a scoped Supabase access token for `ugc-app`
  only, with **Auth Config** and **Project Settings** both at read-write.
  Supabase grants the Auth config update only with both. With Project Settings
  at read, the token reads the config (enough for the probe) but not the update.
  Project Settings read-write also covers pausing, restarting, changing and
  deleting the project, so the token lives nowhere but this secret. Install it
  from the clipboard with
  `pbpaste | gh secret set SUPABASE_AUTH_CONFIG_TOKEN --repo 112kratoss/ugc-copy`.
  A token with an expiry fails the run with HTTP 401 once it ends; the
  incident issue opens, and the live secret still has about five months.

Both were installed on 2026-11-03. The token, "GitHub Actions: Apple client
secret renewal" in Supabase's Access Tokens, never expires (the owner's choice).

Before it applies the new secret, the script checks four things, and with any of
them wrong it leaves the live secret alone:

- the provider is on;
- the Services ID is first in Client IDs;
- the key matches its pin;
- when Supabase shows the live secret, that secret was signed by the same key
  for the same key id, team and Services ID.

After the update it reads the config back, then the probe checks the redirect
and that the bundle id is still listed.

A failed or timed-out run does two things:

- it emails whoever last edited the schedule;
- it opens the issue "Apple web client secret renewal is failing", which closes
  on the next good run.

A failure leaves about five months before the live secret ends. The run's
summary says when the secret it applied expires.

**A green run does not prove Apple takes the secret.** Nothing can, short of a
real sign-in (step 2 says why). Once both secrets are installed and the
workflow is on `main`, run it by hand (Actions → Apple web client secret → Run
workflow) and sign in on the website with Apple. That way the first scheduled
run replaces a secret the same code has already proved. Do the same after any
change to the key, its pin, the ids or the script.

A switched-off workflow raises no alert: GitHub does it on a public repository
after 60 days without activity, and anyone can do it by hand. Switching it back
on restarts it.

On a private repository each run bills about one Actions minute. It installs
no packages: the script signs with Node's own crypto, so no third-party code
runs beside the key.

**Rotating the key** (a leak, or a key revoked by mistake): revoking
`6924Q753C6` ends the live secret and the account deletion's revocation at
once, so do the steps in this order:

1. Make a new Sign in with Apple key for the primary App ID in Apple Developer
   → Keys.
2. Run step 2 with the new key. It prints the key's SHA-256, the new pin.
3. In this repository, change `APPLE_SIGN_IN_KEY_ID` and
   `APPLE_SIGN_IN_KEY_SHA256` in the workflow and in
   `src/__tests__/apple-web-client-secret-workflow.test.ts` if it names them,
   then merge.
4. Replace the repository secret `APPLE_SIGN_IN_PRIVATE_KEY`.
5. Run the workflow by hand with **rotate** ticked. It applies over the old
   key's secret, which a normal run refuses to do. Then sign in on the website
   with Apple.
6. Set Vercel's `APPLE_SIGN_IN_PRIVATE_KEY` and `APPLE_SIGN_IN_KEY_ID`, then do
   a configuration-only redeploy, for the account deletion.
7. Revoke the old key last.

The iPhone app signs in with Apple natively (`signInWithIdToken`, audience the
bundle id). The website's Continue with Apple buttons (on the sign-in page,
`/login`, its choices and its email form) use Supabase's web OAuth flow, which needs its own
Apple client, a Services ID. The buttons are drawn whatever the dashboard holds,
so these steps come before the deploy that brings them: until then a press ends
on Supabase's JSON 400 ("Unsupported provider: missing OAuth secret") or on
Apple's invalid_client page.

1. Apple Developer → Certificates, Identifiers & Profiles → Identifiers → add a
   Services ID (an identifier of its own, such as the bundle id with `.web`).
   Enable Sign in with Apple and configure it with the iPhone app's App ID as
   its primary App ID, so the website and the app are one entry in a person's
   Apple ID settings. Apple's user id is the same for every app of the team,
   which is what makes an account made on an iPhone sign in on the website as
   itself. Domains: `ildfmhozpibwiopeavfg.supabase.co` and `auth.magicbooklet.com`.
   Return URLs: `https://ildfmhozpibwiopeavfg.supabase.co/auth/v1/callback` and
   `https://auth.magicbooklet.com/auth/v1/callback`. Supabase has sent Apple the
   custom domain's callback since its activation ("Custom auth domain" above),
   and Apple refuses a return URL it was not given.
   For deleting an account on the website, also add the domain
   `magicbooklet.com` and the return URL `https://magicbooklet.com/delete-account`
   (the deletion page's own Continue with Apple, below).
2. Mint the client secret on the Mac that holds the Sign in with Apple key, so
   the key never goes into a web page:
   `node scripts/ops/apple-web-client-secret.mjs --p8 <AuthKey_….p8> --key-id <key id> --team-id <APPLE_TEAM_ID> --client-id <Services ID>`.
   It puts the secret on the clipboard (or in a new file with `--out`), never on
   the screen, and prints its expiry and the key's public SHA-256. The key file
   can be Apple's download or the one-line form `.env` files keep.
   With `--apply-supabase` (plus `--key-sha256`, and `SUPABASE_MANAGEMENT_API_TOKEN`
   in the environment) it applies the secret to Supabase itself, the way the
   monthly workflow does, and `--rotate` lets it apply over a secret from another
   key. The `.p8` behind `APPLE_SIGN_IN_KEY_ID` serves; rotating it is above.
   The secret lives 180 days (Apple's ceiling is six months), and every web
   Apple sign-in fails from that day. Nothing can check a secret before a real
   web sign-in, because Apple answers a made-up code the same way whoever signed
   it. So a wrong key id, team or Services ID shows only then, in production logs
   as `auth_callback_provider_error` from `/auth/callback`, as a lapse does.
3. Supabase Dashboard → Authentication → Providers → Apple: Client IDs is a
   comma-separated list with the Services ID first, then the bundle id.
   Supabase sends the first entry to Apple for the web flow and accepts any of
   them as the audience of a native sign-in, so the bundle id must stay listed:
   without it every Sign in with Apple in the iPhone app fails at once. Paste
   the secret into the secret field and save.
4. Check before the deploy, and after any change to these settings:
   `npm run ops:external-gates -- --probe-apple-web-sign-in` reads where
   Supabase sends a press of Continue with Apple, with no token, and fails
   unless it is Apple's authorize page for a client other than the bundle id,
   returning to the custom domain's callback, and the callback's host answers
   for the project. That callback is
   `https://auth.magicbooklet.com/auth/v1/callback`, the script's default and
   the value of the repository variable `SUPABASE_AUTH_CALLBACK_URL`, which the
   monthly workflow passes. After a rollback, set the variable to the project's
   own callback ("Custom auth domain" above). With `SUPABASE_MANAGEMENT_API_TOKEN` it
   also checks that the bundle id is still in Client IDs; without one, sign in
   with Apple in the iPhone app. It cannot see the secret. After the deploy, sign
   in on the website with the Apple ID of an iPhone account and check that it is
   the same account (handle and credits): that sign-in is the secret's check.
5. Deletion on the website (below): run
   `NEXT_PUBLIC_APPLE_SERVICES_ID=<Services ID> NEXT_PUBLIC_SITE_URL=<Vercel's value> npm run ops:external-gates -- --probe-apple-web-deletion`.
   It reads Apple's own authorize page, which carries Apple's verdict in its
   `boot_args`, for three requests: Supabase's sign-in request, which Apple must
   take; a return URL nobody registered on the site's host, which Apple must
   refuse (the two controls); and the deletion page's request, back to
   `/delete-account` on `NEXT_PUBLIC_SITE_URL` (`https://magicbooklet.com` when
   unset, which the probe says it did not check). Until step 1's deletion return
   URL is in, it fails on Apple's `Invalid web redirect url. (invalid_request)`
   (2026-11-02). The Services ID must be Supabase's. Once it passes, set
   `NEXT_PUBLIC_APPLE_SERVICES_ID` to that Services ID in Vercel's production
   environment and deploy: the deletion page reads it at build. Then check three
   accounts, each deleted on `/delete-account`, against the Apple ID's list of
   apps using Sign in with Apple (account.apple.com, Sign-In and Security),
   which must no longer show the app afterwards: one made with Continue with
   Apple on the website; a Google account that has signed in with Apple on the
   website by the same email; and one made with Sign in with Apple in the iPhone
   app. The last is the one that shows the cross-client revoke: its
   authorization was issued to the bundle id, and the website revokes as the
   Services ID. If the app is still listed after it, unset the variable and
   redeploy, which sends such accounts back to the iPhone app, until the
   website can revoke them too.

Apple sends a person's name only the first time they authorize Magicbooklet,
web or app, and Supabase keeps it then; an account made on the website without
one gets it from the profile setup that follows.

Deleting an account with an Apple identity needs a one-time code from Apple:
the deletion redeems it, checks that Apple's user id (`sub`) is the account's
Apple identity, and revokes Apple's authorization before anything is deleted
(`apple-account-deletion-service.ts`). Supabase's web sign-in redeems its own
code, so the website asks Apple for one of its own
(`src/lib/apple-web-reauthentication.ts`): `/delete-account`'s Continue with
Apple sends the person to Apple's authorize page as the Services ID, with no
scope, and Apple returns them to `/delete-account` with the code in the
address's fragment. The page uses it only with the state its tab kept when the
person pressed the button, for the same signed-in account, so a link to
Apple's page from anywhere else cannot bring a deletion; the person then types
DELETE, and `DELETE /api/account` sends the code with
`appleAuthorizationClient: 'web'`. The backend redeems it as the Services ID
with the return URL Apple requires again and revokes as the Services ID, the
client Apple issued the code to. The website and the app are one group in
Apple's configuration, which should disconnect the app's authorization with
it; step 5's iPhone-made account is the check. This serves every account with an Apple identity: one
made in the app, one made with Apple on the website, and a Google account that
Supabase linked an Apple sign-in to because both carry the same verified
email. The iPhone app keeps its native path (no client named, the bundle id).
Apple returns only to that registered address, so on another origin of the site
(`www.magicbooklet.com`, which serves the site without redirecting, or a
preview) the page links to `magicbooklet.com/delete-account` instead, where the
person signs in again. Before leaving for Apple, the page asks Supabase whether
its session is still live: auth-js keeps using a stored session that a
deletion elsewhere has ended, and Apple would confirm for a request refused
before its code is used, leaving a new authorization that nothing revokes. The
start stays in the tab for ten minutes, so going Back to Apple's page and
confirming again still lands. The code is kept through an answer that leaves
the form up from before Apple was asked (one that could not say whether the
deletion started, or Apple's service unavailable), so the retry sends it again:
a deletion that did start answers it as under way. A refusal after the backend
redeemed it says so (`appleCodeSpent: true`), and the page asks for Apple
again, as it does for a code older than Apple's five minutes, rather than spend
one of the hour's three attempts on a code Apple will refuse. Without `NEXT_PUBLIC_APPLE_SERVICES_ID` the page sends
such an account to the iPhone app, and the email request remains for anyone who
cannot use their Apple ID. A website failure logs its client and what Apple or
the configuration refused (`Apple account deletion authorization failed (web:
token endpoint 400 invalid_client)`), never the code. The Android app still
offers such an account no way to delete it
(`ugc-mobile/lib/account-reauthentication.ts`): the website is that way.

### Legacy email/password accounts

Accounts created with the `email` provider *before* the hook was installed still
exist and are still able to sign in. As of 2026-07-25 there were six, of which
two had never confirmed their address. **These accounts have no self-service
password reset.**

If one of them is locked out, recovery is a manual, staff-run process:

1. Confirm the request is genuine out of band. There is no confirmed email
   address to verify against for the unconfirmed accounts, so identity has to be
   established some other way — a prior support thread, a purchase record, or
   ownership of published content.
2. Prefer migrating the account to Google or Apple over restoring password
   access, so it stops depending on this manual path.
3. Record the action and its rationale, as with any privileged account change.

Do not restore self-service reset by enabling SMTP piecemeal for these accounts.
Either the OAuth-only policy holds, or SMTP is provisioned properly and this
whole section is retired along with the hook.

### Reversing this decision

If email/password sign-up is ever wanted:

1. Provision an SMTP sender in Supabase Dashboard → Auth → SMTP Settings.
2. Set `auth.email.enable_confirmations = true` in `supabase/config.toml`.
3. Drop or disable `hook_block_password_signups_until_smtp`.
4. Re-run the Supabase Auth advisors and confirm no warnings remain.
5. Give the legacy accounts above a reset path before announcing the change.

## Guest Data: Self-Deletion And Idle-Guest Retention

Decided 2026-10-15 (D5). A guest deletes its own data through `DELETE /api/account` with its own token and no reauthentication (a guest has no provider identity to sign in again with); `prepare_guest_account_deletion` refuses a guest linked to an account with 409 `SESSION_MERGED`, and every other guest goes down the account-deletion pipeline unchanged. Separately, the daily `operational-data-retention` run ends by deleting at most `IDLE_GUEST_RETENTION_BATCH_LIMIT` (100) idle guests, in at most 60 s and never past 270 s into the run: `list_idle_guest_identities` names anonymous users that are unlinked, hold no credits, have no purchase, creation, upload, link or deletion on record, and show no use for 90 days (creation or sign-in, a session created, updated or refreshed, a refresh token, a feed session, event or delivery, a Hide or Not interested, an onboarding event, a share), longest unused first; the job asks about each one again on its own and then deletes it with the Auth admin API, which cascades its feed preferences and telemetry. The run summary reports `idleGuestCandidates`, `idleGuestsDeleted`, `idleGuestsSkipped` (in use again at the re-check, or already gone), `idleGuestDeletionFailures`, `idleGuestBatchLimitReached` and `idleGuestTimeBudgetReached`; a failure names `list_idle_guest_identities` or `delete_idle_guest_identity` in `supplementaryPruneFailures` and logs `operational_retention_idle_guest_failed`, and three failed deletes in a row end the step for that run. The SQL function only reads, so pausing the step is a code change to `pruneOperationalBackendData`, never a grant change in production.

**Idle guests with content** (usage audit, 2026-11-04; the 180-day window is the owner's decision, set in the SQL function). The first list never names a guest that made or uploaded anything, so those were kept for good with their files. After the idle-guest step, the same run retires at most `IDLE_CONTENT_GUEST_RETIREMENT_BATCH_LIMIT` (10) of them, in at most 60 s and never past 270 s into the run: `list_idle_guest_identities_with_content` (20261104135818) names anonymous users with a generation, generation input, start request, spend audit, AI usage, template run, workflow canvas or run, upload intent or upload reservation that show no use for 180 days by the same traces, made nothing in that time, are unlinked, hold no balance, have no purchase, sale or wallet, nothing public (post, comment, recipe, listing, template, shared workflow) and nothing moderated. Each is asked about again on its own and then goes down the account-deletion pipeline exactly as a guest's own deletion does (`retireGuestThroughAccountDeletion`: `prepare_guest_account_deletion`, the storage sweep, the Auth delete, the scheduled resweep), so its files go too. A failure after the deletion began marks the job `failed`, which the `account-deletion-resweeps` job finishes. The summary reports `contentGuestCandidates`, `contentGuestsRetired`, `contentGuestsSkipped` (in use again, linked meanwhile, or already deleted), `contentGuestRetirementFailures`, `contentGuestBatchLimitReached` and `contentGuestTimeBudgetReached`; failures name `list_idle_guest_identities_with_content`, `start_content_guest_retirement` or `retire_idle_guest_with_content` in `supplementaryPruneFailures`. Pausing it is a code change to `pruneOperationalBackendData`. To change the window, a migration replaces the function with another `interval`.

The same daily `operational-data-retention` run also prunes the mobile app's error reports in `mobile_client_errors` after 30 days (`prune_mobile_client_errors`) and the composer's create claims in `post_create_claims` after a day (`prune_post_create_claims`), in batches until a batch comes back short. The summary reports `mobileClientErrorsDeleted` and `postCreateClaimsDeleted`.

## Staged Upload Reclaim

`uploads` is the shared staging bucket: the post composer and the generation
input pipeline both sign objects into it and copy the bytes elsewhere once the
work is claimed. `media_upload_intents` records every signed upload, and the
daily `media-upload-reclaim` job deletes staged objects nothing needs any more —
48 hours after they were signed.

The job also repairs before it reclaims, because some staged objects are not
redundant at all — see "Legacy generation references" below.

A run reclaims in batches of 500 until one comes back short or two minutes have
passed (`reclaimMediaUploadsWithinBudget`), so a backlog no longer waits a day
per 500. Each batch passes by the rows the run's earlier batches read
(`reclaim_checked_at`), so a head of kept rows cannot hold the run in place. A
batch whose protected set cannot be proven, or whose Storage removal fails,
ends the run and says so in the summary's `halted`; `batches` counts them.

The reclaim half runs in two parts, and only one of them is on by default.

**Consumed intents (on by default).** A generation input is copied into
`generation_inputs` and the staging object is deliberately left in place, because
an unchanged picker selection can be submitted twice and the second run re-sends
the same path. These were previously never deleted at all, so every generation
with an uploaded input left a permanent duplicate. Nothing client-side depends on
them, so the sweep collects them from day one.

**Never-consumed intents (`MEDIA_UPLOAD_RECLAIM_ABANDONED=true`).** These are
abandoned composer drafts. **Do not enable this until the mobile build that
verifies draft media on resume has reached the installed base.** Mobile persists
composer drafts — storage paths included — and builds without that fix restore a
draft without checking whether its staged objects still exist. Reclaiming one
makes the draft fail at publish with `Failed to load uploaded media` and no
recovery path, while the composer still looks completely intact.

Raising the reclaim TTL is *not* a substitute for waiting. Those builds refresh a
draft's expiry every time the composer is opened, so a draft can outlive its
media by an unbounded margin. The fix is client-side or nothing.

**The flag is not the only path to deletion.** It governs the intent sweep in
`media-upload-reclaim`. The reservation sweep in `operational-data-retention`
carries its own carve-out: `mayReclaimExplicitAbandon` treats a row whose client
explicitly finalized the upload and then never consumed it for
`RECLAIM_AFTER_HOURS` as known-abandoned, and stops protecting it regardless of
`MEDIA_UPLOAD_RECLAIM_ABANDONED`. Those objects are therefore reachable by
deletion while the gate still reads closed, which is why the compatibility floor
— not the flag — is the control that actually protects a resumed draft. Raise
the floor before, or in the same change as, any fix that restores reservation
sweep throughput.

That throughput was restored on 2026-11-04 with the floor already at `0.1.7`
(`MOBILE_CLIENT_COMPATIBILITY_POLICY`, against the `0.0.5` that
`ABANDONED_RECLAIM_SAFE_MINIMUM_APP_VERSION` requires): the sweep's action
limit went from 500 a run to `EXPIRED_UPLOAD_RESERVATION_RECLAIM_LIMIT` (5,000),
bounded by the time left to 210 s into the run, and which rows it may act on did
not change. Do not lower the floor below `0.0.5` while it stands.

### Legacy generation references

`persistGenerationInputMedia` catches per-candidate failures and only logs them,
so a transient error leaves a generation with **zero** `generation_input_media`
rows while its `workflow_settings` still name the staged paths. Three read paths
then fall back to `buildLegacyGenerationInputMedia` and serve those staging
objects directly: the owner inputs view, remix source, and paid-bundle recipe
inputs. For those generations the staged file is load-bearing, not garbage.

Two mechanisms handle this, both inside the `media-upload-reclaim` job:

- **The guard** loads every staged path named by a generation with no durable
  rows and refuses to reclaim it, counted as `protectedLegacyReferences`. It is
  path-based rather than consumption-based on purpose: a repair that persists
  and then rolls back leaves an intent marked consumed while its generation is
  legacy-only again. If the guard scan fails or looks truncated, the run
  reclaims **nothing** — an unproven answer never authorises a delete.
- **The repair** runs first each night, healing up to five such generations by
  persisting exactly what the legacy view renders. It is all-or-nothing per
  generation: a partial set would *degrade* the view, because the read paths flip
  to durable rows the moment one exists, so an incomplete repair deletes its own
  rows (before its objects — a row whose object is missing blocks account
  deletion) and records a failed attempt. After three attempts a generation is
  left alone permanently and stays guarded. Cross-user source references are a
  terminal skip: those bytes cannot be copied into this owner's bucket.

Watch `repair.completed` / `repair.failed` and `protectedLegacyReferences`.
`protectedLegacyReferences` should fall toward zero as repairs land; a number
that stops falling means repair is stuck on something worth reading the logs for.

### Rollout order

1. Ship the server side. Watch `repair.*` and `protectedLegacyReferences` drain.
2. Backfill the pre-migration backlog once, so the sweep can see it at all:
   `npm run backfill:media-upload-intents` (dry run) then
   `-- --execute --project-ref=<ref>`. It re-derives categories at run time,
   seeds only durable-backed objects as consumed, and reports both directions of
   `generation_inputs` drift without changing anything.
3. Ship mobile `0.0.5` with draft-media verification through
   `mobile-store-release`. Do not start the adoption clock until both TestFlight
   and closed Alpha are installable and one tester has installed and opened each
   platform build.
4. Allow a 72-hour adoption window and confirm every current internal tester has
   installed and opened `0.0.5`.
5. In a separate reviewed change, raise the code-controlled
   `minimumAppVersion` to `0.0.5`. Verify `/api/app-version`, a real `0.0.4`
   forced-update flow, HTTP 426 for identified `0.0.4` API requests, and normal
   access for `0.0.5`, web, and unidentified clients. Observe production for 24
   hours. Rolling the minimum back below `0.0.5` disables abandoned reclaim even
   if the environment flag remains set.
6. **Check the deletion preconditions** across at least three healthy daily
   reclaim runs: no rollback failures, no unverifiable guard skips, and
   `protectedLegacyReferences` is zero or the stable attempt-exhausted remainder
   is documented and understood.
7. Set `MEDIA_UPLOAD_RECLAIM_ABANDONED=true` in Vercel Production, then run the
   guarded configuration-only redeployment with
   `expected_abandoned_reclaim_effective=true`. The environment edit alone does
   not change the running application.
8. Monitor `reclaimed`, `rowsDropped`, `bytesReclaimed`, repair results,
   `protectedLegacyReferences`, and `storage_cleared_at` until the eligible
   tracked backlog reaches zero. Re-run the backfill dry run and durable-copy
   drift report. Do not delete an uploads folder or wildcard; any exceptional
   cleanup must use an explicitly reviewed exact-path manifest.

To roll back, unset the variable and run the guarded configuration-only
redeployment with `expected_abandoned_reclaim_effective=false`; the consumed half
and the repair keep running. Removing the variable without redeploying does not
disable it in the already-built deployment.

## Showcase Media Revocations

A generation-backed post's public derivative lives in the public `showcase_media` bucket, which serves whatever is in it. The posts trigger `posts_sync_generation_exposure` keeps `generations.is_public` and `generations.showcase_asset_path` in step with the post inside the post write's own transaction, for every writer (update, publish, archive, restore, moderation, tombstone, delete). The same trigger queues a derivative in `showcase_media_revocations` whenever an unexposed post drops it or a post is deleted directly, and on a delete `posts_queue_deleted_post_media` (BEFORE DELETE, while the post's `post_media` rows still exist) queues what those rows name in the creation's folder: the preview, display, feed rendition and teaser built from the copy. A media sweep (preview, feed rendition, teaser, and the poster regeneration) uploads before its row update names the object, so whatever no update records (the update matched no row because the post was deleted or made private, its cover row repointed, or the sweep's lease taken over meanwhile; or the attempt failed after the upload) goes from the creation's folder to the same queue through `queue_unrecorded_showcase_media` (reason `sweep_unrecorded`), the service role's only way to add to it. A private post's media removal does the same for what its rows came to name after it read them. The post update, publish and delete routes still delete what they drop inline; the hourly `showcase-media-revocations` job retries whatever they miss, backing off from ten minutes to a day. A path the creation or its post names as the copy, or that a media row of a public post of the creation still names (a creation published again at once gets the same content-addressed names), or of a tombstoned one that still names its copy, is left alone; a private post's leftover rows go with the copy. While a sweep builds media for such a post, the job tries again later, because a sweep uploads before its row names the object. Only objects under `showcase/<generation_id>/` are ever removed. Archived and tombstoned posts are deliberately not queued: restore, and buyers, still need their copy. Account-erasure cascades are left to the deletion sweep.

Search's row thumbs (`post_media.thumb_storage_path`, a 144 px WebP beside a creation cover's preview, `docs/search-ranking-operations.md` "Row pictures") are the one exception to that last rule: they live only in a creation's public folder and are not in the erasure manifest (`prepare_account_deletion`). The trigger `post_media_queue_deleted_thumb` queues each one as the cascade deletes its row (reason `sweep_unrecorded`), so an erased account's thumbs leave the public bucket on the job's next runs, not with the rest of its files; the same trigger, with `post_media_thumb_follows_its_preview`, queues a thumb any write stops naming.

A run takes due rows 50 at a time until none is left or two minutes have passed, then drains the uploaded-media outboxes (`uploaded_media_private_copies`, `post_media_object_cleanup`) 20 rows a page for up to a minute; a batch or page started is always finished.

**Public copies of uploaded post media** (migration `20261123153250_post_media_public_copies.sql`, `src/lib/post-media-public-copies.ts`). A post anyone signed out may read (public, not archived, review status visible, not tombstoned, not NSFW, its owner active: the rule `/api/media` signs by) has each of its own `private-posts/<post>/` objects copied inside Storage to `public-posts/<post>/` in `showcase_media`, and its readers are handed those CDN URLs instead of `/api/media` once the copy is recorded on the row (`post_media.public_copy_paths`). Publish, a save that leaves the post public and a restore make the copies; a deferred constraint refuses any transaction that leaves a copy recorded on a post nobody signed out may read. Every write that ends that clears the records in its own transaction and queues the copies in `post_media_public_copy_queue` (posts, post_media and profiles triggers); the update, archive, delete and moderation paths then remove them before they answer. After the two passes above, the run removes every due queued copy no row records (claim under the post's lock, remove, verify gone, finish with the claim's token; a failure backs off from ten minutes to an hour, and a row a day old fails the run), then copies what posts already served are missing, the derivatives a sweep built since (page by page, newest first, for up to a minute; their pages refreshed), and nothing for a post never copied. A copy being made is queued 15 minutes ahead, stamped `copy_began_at`, before any object exists: one whose function died is removed then, and a removal that verifies a path gone while a copy of it began under 15 minutes ago keeps the row until that window has passed, because the copy may still land. A copy two syncs of one post made at once is recorded by the first and committed as it stands by the second, never removed. A source Storage no longer holds, or a feed rendition not yet `ready`, is not a copy source. Public copies never go through `/_next/image`, whose cache no takedown can purge.

**Rolling back past this migration's code** (a build from before it) leaves the queue undrained: nothing removes the public copies of a post made private, archived, hidden or deleted after the rollback, so they stay fetchable by URL. The database keeps clearing the records, so the app names none of them. Once the rollback is live (again if you ran it before), clear the records first (`update public.post_media set public_copy_paths = '{}' where cardinality(public_copy_paths) > 0`, with the service role), then empty `public-posts/` in `showcase_media`, then empty `post_media_public_copy_queue`, which needs the postgres role (the service role can only read it): the private originals stay the record and `/api/media` serves every post again. Run the backfill once this code is back.

Existing posts are copied only by the backfill, on the owner's word: `npm run backfill:post-media-public-copies` lists every post that would get copies and how many objects each (read only, nothing queued); `-- --execute --project-ref=<ref>` makes and records them through the same path publish takes. Re-running is safe. Their pages name the copies at their next revalidation (post pages 300 s), and the `/api/media` URLs cached pages hold until then keep working.

A queued copy still present a day after it was queued fails the job's run, which surfaces as `JOB_LATEST_RUN_FAILED` for `showcase-media-revocations`. Read the row's `last_error` with the service role before intervening; setting `next_attempt_at` to now makes the next hourly run pick the row up again.

## Welcome Credit Amount

What a new account is given is one row, `credit_grant_programs` where `program_key = 'welcome_credits_v1'`: `amount`, `promotional_amount` (never above `amount`, so change the two together) and `enabled`. A change needs no deploy and no app update. It applies to every claim made after it, an account that signed up before the change and has not claimed included, and never to credits already claimed.

The texts follow it (2026-12-27). `GET /api/credits/welcome/offer` answers the amount to anyone, `{"credits": null}` while the program is off, and the edge keeps it a minute. The web's top bar and the app's Home and sign-in page ask it when they open and when they are come back to, not within five minutes of an answer, only where no account is known to have signed in, and keep the last answer on the device. A failed answer changes nothing they say, and the next page load, or the app's next return, asks again. Until a device has had one, it says `WELCOME_OFFER_OPENING_CREDITS` (`ugc-mobile/lib/welcome-popup-policy/welcome-offer.ts`), so after a lasting change set that figure too and let it ride with the next release. App versions from before this shipped say 25 whatever the row says.

## Search Dictionary

The `search-dictionary` job (`src/lib/search-dictionary.ts`, hourly at :00 on the shared scheduler) calls `rebuild_search_terms()`, which makes the spelling dictionary `search_terms` exactly the words that unlabelled public posts show now; no post save writes that table, so this job keeps it current. Then, as a second call with the statement timeout to itself, it calls `rebuild_search_phrases()` (migration `20261115105944_search_content_suggestions.sql`), which makes `search_phrases` (the two- and three-word phrases and the model and tool names that unlabelled public posts of two creators show, read from the first 500 characters of each post's search document) and `search_popularity` (each model's, tool's and creator's last 7 days and average week of the three before, one row per creator) exactly what the posts show now. A run logs `search_dictionary_completed` with `added`, `removed`, `phrases` and `subjects` (the rows each table holds after it). When the second call fails the dictionary is already rebuilt and the run fails, which surfaces as `JOB_LATEST_RUN_FAILED` for `search-dictionary`. Each successful rebuild stamps `search_phrases_state.rebuilt_at`, and every read of the two tables asks `search_phrases_are_fresh()` first: for three hours after the last rebuild typeahead, the starter and related searches go on reading them as that run left them, and past three hours they stop reading them and answer what they did before the tables existed (completions from the dictionary alone, the all-time lists and the hand-picked searches, no picture picked at a rebuild, no related search). A phrase is checked against the posts only at a rebuild, so this is what keeps a stopped job, or code rolled back without the migration, from suggesting phrases of posts since labelled or removed. `select rebuilt_at, public.search_phrases_are_fresh() from search_phrases_state` says where it stands. **Stopping the phrases rebuild alone:** `SEARCH_PHRASES_REBUILD_DISABLED=1` in the Vercel Production environment with a configuration-only redeployment skips the second call (the run logs `phrasesRebuilt: false`) while the dictionary is still rebuilt; three hours later the reads fall back as above. Unset and redeploy, or call `/api/cron/search-dictionary`, to bring the phrases back at the next run. A phrase longer than 60 characters is never read (three long words are read as their two-word halves), so the table's own length check cannot stop a rebuild. Manual trigger route: `/api/cron/search-dictionary`. Local timings on 5,000 posts (2026-11-15): 0.7 s for the dictionary, 2.2 s for the phrases and popularity (3,900 phrases, 6,500 popularity rows); the second grows with the posts, about 0.45 s per 1,000, so it nears the API role's 8 s statement timeout around 17,000 public posts, where the read should move to posts changed since the last run.

## Search Suggestions

`GET /api/search/suggest?q=…` is the typeahead in front of `/api/search` (`src/lib/search-suggest-route-adapter-service.ts`, `search-suggest-service.ts`; migrations `20261112144018_search_suggestions_typeahead.sql` and `20261112192423_search_suggestions_entities.sql`). One database call, `search_suggestions`, answers at most 5 creators (handle or name starting with the query, in Creators search's order; never a guest, a suspended or deleting account, or either side of a block), at most 4 models and tools (3 until 2026-11-15; from three characters, and from two for a known name asked for with `catalog=1`, below), and at most 6 completions: the word being typed, and since 2026-11-15 phrases and names that hold it. Both search boxes on the web (the search page's and the top bar's) and the app's search overlay draw it, by one set of rules (`ugc-mobile/lib/public-search-policy/search-typeahead.ts`): a request after a 140 ms pause in typing, the one before it aborted, with the rows of the text before left on show until its answer lands; a client keeps an answer to draw again for 30 seconds at most and only while its box keeps the focus, so a follow, an unfollow or a block shows in the next answer asked for. It is a public route admitted as `/api/search` is, with its own rate limit, `public-search:suggest` (120 a minute per account, or per network for a visitor with no token), and it writes no row to `search_query_events`. An answer to a token is `private, no-store`. A visitor's is `public, s-maxage=60, stale-while-revalidate=300` with `Vary: Authorization`: the edge serves it fresh for a minute and may serve it stale for five more while it fetches a new one, so a visitor can be offered a creator just suspended, or a word just withdrawn, for about six minutes after the database stops offering it. A signed-in viewer never is.

Models and tools are `search_public_entities`' own answer for the query and the viewer, the call `/api/search` makes for its Top tab, so one is offered only if a post that viewer may see names it and pressing it opens at least one post; a template result has no model. Both routes name one through `searchEntityLabel` (`src/lib/search-entity-label.ts`): a model made here by its catalog name, found by the catalog's id or by the provider's id as the database keys them (a motion creation is stored under the provider's id, `kling-2.6/motion-control`, keyed `kling-2.6-motion-control`, and read "kling-2.6/motion-control" in the box until 2026-11-13); a model nothing here knows by the name its posts print, a path-like id spelled as words; a tool as its posts print it. A suggestion adds two rules that only take entities away: unlabelled posts of two different creators must be made with it (a tool's name is whatever one creator typed into Made with; search itself still shows a one-creator tool to someone who searched for it; a name the product maintains is exempt, "Known names" below; a creator on either side of a block with the viewer is never the second creator, so a viewer who blocked one of a tool's two creators is not offered it), and its name must hold no withdrawn word (below). The same migration holds `search_public_entities` to nested-loop joins (`ALTER FUNCTION … SET enable_hashjoin = off`, `enable_mergejoin = off`): without it the planner sometimes counted an entity's posts by scanning every search document (35 to 50 ms on 5,000 posts against 2 to 4). `CREATE OR REPLACE` resets a function's settings, so a migration that re-creates that function must set them again (`search-suggest-migration.test.ts` fails one that does not).

Completions come from `search_terms`, so they are as fresh as the `search-dictionary` job above: a word is offered only once a rebuild has counted it in the public text (title, caption, prompt) of unlabelled posts by two or more creators (`creator_count >= 2`), and it stops being offered at the first rebuild after it falls below that. A post whose tool or model name holds the word is not counted (a template result's model is read as `template-workflow`, as its document reads it). To see why a word is or is not offered: `select term, post_count, creator_count, in_posts from search_terms where term = '…'`, and `select * from search_suggestion_denylist where term = '…'`.

**Phrases, names, pictures (2026-11-15, migration `20261115105944`).** Completions are no longer only the word being typed. `search_suggest_completions` also offers the phrases and names of `search_phrases` that hold every typed word, the last as the start of any of their words ("port" and "cinematic po" both offer "cinematic portrait"): one the text starts first, then by the posts that hold it with a 30-day half-life (`recent_weight`: added up by creator, a creator's posts counting whole up to one post's worth and past that by their square root, to ten, so a phrase five creators write once each stands ahead of one a single account writes thirty times), with at most three single words ahead of the phrases, six in all. When nothing completes the text as typed, its misspelt words are read as search reads them (`search_corrected_query`) and that reading is offered and completed ("portrt" offers "portrait"). So a completion need not start with what was typed. For a viewer who has a block those two posts must be of two creators they may see. A phrase is kept only while posts of two creators hold it, never from a labelled, private, hidden or archived post, a paid recipe's caption or prompt, or a template result's model, and never the app's own name; a phrase holding a withdrawn word is not offered. For a viewer who has a block (either way), each completion is offered only while two posts that viewer may see hold its words, so it never opens a page of one. Creators are also found by any later word of the display name, from two typed characters (`@x` is still the handle's start alone). Each model or tool row carries `thumbnail`: the cover preview (a video's poster) of the post made with it that the viewer may see and that accounts other than its creator saved and commented on most in the 28 days before the last rebuild, the newest of equals (never by the post's own `save_count`, `comment_count` or `remix_count`: a creator's comments on their own post raise those, and one account could otherwise put its picture on a model's row for everyone; a name one creator alone posts with is still pictured by that creator's post, the post its search shows), `{postId, url, thumbhash, width, height, mediaKind}`, or null. It is built from the post's stored preview path by `postMediaReadUrl`, the function a post result's `previewUrl` is built by, inside the one database call (`src/lib/search-thumbnail.ts`); never of a labelled post, a post in the private bucket, or a creator blocked with the viewer, each checked at the read and not only at the hourly rebuild. To see why a phrase is or is not offered: `select phrase, post_count, creator_count, recent_weight, week_activity, in_text, is_name from search_phrases where phrase = '…'`.

**Known names (2026-11-15, same migration; the owner: typing "see" must offer Seedance, then "seedance was an example, I want ideal solutions").** `suggest?q=see` answered nothing while a search for "seedance" found a tool one creator names and our own Seedance model on another creator's post: a typeahead row needed unlabelled posts of two creators, and each had one. That rule is there so one account cannot plant a made-up name, so the names the product itself maintains are exempt from it. `search_suggest_known_names` lists them, from two sources:

- *The product's own models*: the catalog as `/api/model-catalog/v1` reads it, the entries of the active release (`generation_model_catalog_releases.status = 'active'`, the newest by schema version) that are enabled on the web or in the app, by their public `displayName`. A model no longer in that release, switched off on both, or whose descriptor needs a newer catalog transport than the one served (`minClientSchemaVersion` over 3, the figure the three reads of `20260914054905` hold) is not known, and no provider mapping or price is read.
- *The tools people name in Made with, and those tools' models*: `public.source_tools` and `public.source_tool_models` (the list `/api/source-tools` serves), but only the rows an operator keeps: `is_active`, `last_verified_at` set and `created_by_user_id` null. That catalog also takes rows from creators: naming a tool or a model of one's own in Made with inserts it (`save_post_source_tools_with_catalog`, ten tools and thirty models a day, active at once). Such a row is a made-up name like any other and keeps the two-creator rule; it is never verified, and it stays unverified when its account is deleted and `created_by_user_id` becomes null. **To make a new tool or model a known name, set its `last_verified_at`** (and keep `created_by_user_id` null). **To retire one for good, clear its `last_verified_at` as well as `is_active`:** a creator who names an existing tool in Made with switches its row back on (`save_post_source_tools_with_catalog` sets `is_active = true` on a row it finds), and a verified row switched back on is a known name again. If a retired tool reappears in the typeahead, that is why: `update source_tools set is_active = false, last_verified_at = null where slug = '…'` (the same for `source_tool_models`), or withdraw its name's word (below) for an immediate effect. The app's own tool is never offered, and the models listed under it are known by the catalog alone. A tool or model is also named by its `aliases` ("sdxl" names Stability AI, "niji" Niji 7).

A known name is named by a typed text when every typed word but the last is a word of its name, id or alias and the last starts one, read as written ("kling 2.", "gen-4") or with letters and digits apart ("veo3", "kling 3"), or when the text as one word starts the name as one word ("nanobanana", "gptimage"), from two characters. The match is made over the names alone (about 150 rows, a pre-filter then the word reading: 2 ms), never over posts or documents. The search a row carries (`search_starter_entity_offer`, about 3 ms a row) is asked only for a row added for `catalog=1`: for a client that sends no parameter that function never starts (the lateral that calls it is fenced with `OFFSET 0`; without the fence the planner makes its test a join condition and the function runs for every row, which is how the first version cost every keystroke 3 ms a row). Two cases, by a request parameter, `catalog=1` (any other value is a 400, `catalog must be 1.`):

- *Without it* (every client live before 2026-11-15): a known name that search itself answers for the text is offered though one creator alone posts with it. Nothing else changes: still from three characters, still only a row with posts to open.
- *With it* (a client that opens the creator for a row with no posts and searches the `query` a row carries): every known name the text names is offered, from two characters. A model of the product's own whatever its posts (`postCount` is the posts this viewer may see that are made with it, 0 when there are none: a template result's hidden model and a labelled post never count). A tool or a tool's model only where it has posts: with none it has nothing to open. `query` is the Posts search that opens exactly a row's posts when the typed text is not it (two letters typed, a misspelling, or a name the posts do not hold). And when the answer would otherwise be empty (no creator, no row, no completion) and the text is four characters or more, the known names it names with **one mistake** a word are offered: one letter wrong, left out or added, or two neighbours swapped, never in the first letter ("seedence", "klnig", "midjurney", `search_one_mistake_prefix`).

Every entity row says `inCatalog`, true only for a model of the product's own, and such a row `catalogModel` (`{id, kind, web, mobile}`: the catalog id, which creator makes with it, where it is offered); a known tool reads `inCatalog: false` and is named as the list names it, whatever a post prints. A known name the text starts stands first, then the name that is the text, then the most posts; **four** rows at most (three before 2026-11-15), so a family ("Seedance", "Seedance 2", "Seedance 2 Mini") fits. A withdrawn word takes a known name out like any other. A made-up tool one creator names is still not offered, and a retired model is offered only as any model is, when two creators' public posts are made with it. The word "seedance" is still no *completion* for "see", by the dictionary's own rule: a word is counted only where a post writes it, never where it is that post's tool or model name (`select term, post_count, creator_count from search_terms where term = 'seedance'` reads 0 and 0), so the entity row is what offers it. Two limits: a motion creation is stored under the provider's id, so its catalog model reads 0 posts on its own key (the service leaves that row out when a row of the same name holds the posts); and the replay stack and local development have an active release only because the migrations seed one. To see what a text names: `select kind, key, label, starts from search_suggest_known_names('see') where matches;` (add `, true` for the one-mistake reading).

**Typeahead coverage.** `npm run ops:search-coverage` (read only, service role) asks `search_suggestions` for a fixed list of 65 typed prefixes (model and tool names, their squashed and split forms, styles, subjects, creator names, typos, two-word starts: `SEARCH_COVERAGE_PREFIXES` in `scripts/ops/search-coverage.ts`) and prints per prefix how many creators, entities and completions came back, then how many prefixes got at least one row and at least three, and the ones that got none with the reason the list expects. `--no-catalog` asks as an installed client does. To compare two builds on the same rows, replay each on a throwaway stack (a copy of `supabase/` with its own `project_id` and ports, `--workdir`), load `scripts/ops/search-coverage-seed.sql` with psql (5,000 posts, 1,200 creators; it refuses a database that holds posts, and must never be run on one with real data), and run the script with `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` of that stack. On 2026-11-15 the seed read: origin/main 46 of 65 with a row and 8 with three; this migration 55 and 35 for an installed client (`--no-catalog`), 62 and 46 with `catalog=1`, the three left being the list's own expected empties (two texts nothing holds, and a made-up tool one creator names). The property behind it is held for every name by pgTAP (`search_content_suggestions.test.sql`, "Known names"): each known name is answered for every prefix, from two characters, of every word of its label and of the label as one word.

**Related searches.** `/api/search?relatedSearches=1` (any other value is a 400) adds `relatedSearches`, at most six `{text}`, on the first page of a Top or Posts search: the phrases, and after them at most two model or tool names, that at least two of that page's posts hold (`search_related_searches`, a function of its own: `search_public_posts` is not touched, and a request without the parameter makes no extra call and gets no field). Each post is read again as search reads one for the viewer, never the query or its corrected reading, never a withdrawn word. Since migration `20261116200234_search_whole_words_first.sql`, once a post of the page holds the query's words whole (as corrected, where the posts were), a post that search found only inside a longer word, as a run of characters or by a near-miss title or tool is not read, so a search for "cat" is no longer offered the phrases of posts that say "delicate" or "catching"; a post that matches no word of the query (a blended answer's post found by meaning) is still read. While no post of the page holds the words whole (a word still being typed, a page found by meaning alone) every post of the page is read, as before. A phrase that holds the query ("black cat") comes before one that leads away from it. A read that fails answers an empty list and logs `public_search_related_searches_failed`. `SEARCH_RELATED_SEARCHES_DISABLED=1` with a configuration-only redeployment answers no field and makes no call.

**Withdrawing a word.** Two accounts are enough to make a word a completion. To take one out, in the Supabase SQL editor (or any service-role connection):

```sql
insert into public.search_suggestion_denylist (term, note)
values ('theword', 'why, and who asked')
on conflict (term) do update set note = excluded.note;
```

The term is one lowercase word, as `search_terms` holds it. From that statement on the database never offers it, alone or as a word of a phrase, offers no phrase to a query that holds it, and offers no model or tool whose name or key holds it (a tool named "Lumen Forge" goes with `forge`; to withdraw a tool, deny a word of its name); search, spelling correction and creator suggestions are unaffected. Signed-in viewers see the change at once; visitors within about six minutes, as the edge's copies of the answers that held it expire (above). `delete from public.search_suggestion_denylist where term = 'theword'` puts it back. The other way is to remove the cause: hide or label the posts (`npm run ops:moderation`), then run the rebuild without waiting for the hour, `/api/cron/search-dictionary` with the cron secret, and wait out the same six minutes. A creator who should not be suggested is a suspension (`/admin`), which the database reads on every request it answers.

**Switching it off.** `SEARCH_SUGGEST_DISABLED=1` in the Vercel Production environment, followed by a configuration-only redeployment, makes the route answer every request `200` with its three lists empty, `private, no-store`, without verifying a token, counting a rate limit or reading the database; search boxes show no suggestions and search itself is untouched. Unset it and redeploy to bring suggestions back. Answers the edge already holds for visitors are still served until they expire (about six minutes).

Local timings on 5,000 posts, 3,300 creators and a 20,000-word dictionary (2026-11-12, with models and tools): 2 to 6 ms a call once a connection has planned it, 6 to 12 ms for a connection's first; the rebuild 0.9 s (0.97 s before the counts).

## Search Starter

`GET /api/search/starter` is what both search screens show before anything is typed, and on a search that finds nothing (`src/lib/search-starter-route-adapter-service.ts`, `search-starter-service.ts`; migration `20261113100423_search_starter.sql`). It takes no parameter. One database call, `search_starter`, answers three lists, whose shape, caps and headings are the clients' shared rules (`ugc-mobile/lib/public-search-policy/search-starter.ts`):

- **Popular models and tools** (at most 8): the models and tools with the most posts among the newest 2,000 posts a search may show the viewer, used there by two creators' unlabelled posts, with no withdrawn word in the name (the typeahead's two rules, above), and never the app's own tool (`magicbooklet`, `emptybooklet`, "Magic Booklet": every post made here names it; left out before the candidate cut, by identity, not through the denylist; search's own Top tab and the typeahead still offer it to someone who types its name, migration `20261113152020`). Each carries `query`, the Posts search a press runs with the `madeWith` filter: of the name most of its posts print and its key, lowercased, the one whose search opens more of its posts (the name on a tie). A model's printed name is often the catalog's on the posts with a Made with row ("Nano Banana 2.0"), while its creations without one hold only its key's forms (`nano-banana-2`), so the key can open three times as many; never the catalog's name a client draws, which can hold words the posts do not ("Qwen Image 3.0" for qwen3). Its count is what that search finds for the viewer, by search's own match (to 200, "200+" past that), most first, so a row never opens fewer posts than it says (but for the posts the search route itself drops after the database answers: a block made a moment before, a post labelled since); a row whose query `/api/search` would read as other words (full-width letters, ², a leading "@") is left out by the service; one whose search finds nothing (a two-character name, which search does not search) is not offered. A template result's hidden model is never one.
- **Creators to follow** (at most 6): accounts with an unlabelled public post among those 2,000 posted in the last 30 days, ordered by those posts (counted up to 10), then followers (up to 1,000, as creator search counts them), then the newest post. Never a guest, a suspended or deleting account, either side of a block with the viewer, someone the viewer follows, or the viewer.
- **Try searching for** (at most 8 phrases of a week; filled to six, not eight, with the hand-picked list since 2026-11-15, for installed clients too): the hand-picked list is `SEARCH_STARTER_SUGGESTED_SEARCHES` in `src/lib/search-starter.ts`, in its order; **edit that list and deploy to change it**. A term is offered only while at least one post a search may show the viewer holds every word of it (so it never opens an empty search), never when it holds a withdrawn word, and never when it shares a word with a phrase already offered above it. At most 20 are read; list a few more than six so a term with nothing behind it leaves room. No query anyone typed feeds it yet.

**This week's lists (2026-11-15, migration `20261115105944`).** Each list is now made from this week where the week has enough in it, and the answer says which in `periods` (`{entities, creators, searches}`, each `week` or `all`), so a screen says "this week" only when that is true (`searchStarterHeading` in the shared rules). Models and tools, and creators, are ordered by `search_week_score`: the last 7 days' activity (new unlabelled public posts, counted to 10 a creator, plus the saves and the commenters those posts received from other accounts; a save is the heart a card shows, there is no separate like) times the square root of that week against the subject's own average week of the three before, held between a half and three. The sums are made per viewer from `search_popularity`, without the creators on either side of a block with them, and a model or tool still needs two creators. With fewer than three rows active this week a list is the all-time one above, unchanged, and says `all`. Searches are the phrases posts write (`search_phrases`, never a model's or tool's name), the most active this week first (a creator's new posts count toward a phrase's week up to 10, as toward a model's, so one account's volume does not lead the list), no two sharing a word, each held by two posts the viewer may see (written by two creators they may see, for a viewer who has a block); six of them active this week make the list this week's, and with fewer the hand-picked terms follow until there are six, and the list says `all`. Every model, tool and search row carries `thumbnail` (as the typeahead's, above; a hand-picked term's is, of up to 300 posts that hold its words, the one other accounts saved most in the last 28 days), or null. While the last rebuild is over three hours old (Search Dictionary, above) every list is the all-time one, the searches are the hand-picked terms, and only a hand-picked term carries a picture. A row still opens exactly the posts it counts: the count and `query` come from `search_starter_entity_offer`, untouched. To read the week: `select subject, key, sum(week_activity) as week, sum(base_activity) as base, count(*) as creators from search_popularity group by 1, 2 order by 3 desc limit 20`.

It is a public route admitted as `/api/search` is, with its own rate limit, `public-search:starter` (60 a minute per account, or per network for a visitor), and it writes no row to `search_query_events`. A token's answer is `private, no-store`; a visitor's is `public, s-maxage=60, stale-while-revalidate=300` with `Vary: Authorization`, so a visitor can see a creator just suspended, or a word just withdrawn, for about six minutes. Withdrawing a word (above, "Withdrawing a word") takes it out of this answer too: a model or tool whose name holds it, and a suggested search that holds it.

**Switching it off.** `SEARCH_STARTER_DISABLED=1` in the Vercel Production environment, followed by a configuration-only redeployment, makes the route answer `200` with three empty lists, `private, no-store`, without verifying a token, counting a rate limit or reading the database; both screens then open as they did before it. Unset and redeploy to bring it back.

Cost. The models, tools and creators are bounded however many posts there are: the window reads at most the newest 10,000 public posts through `posts_public_review_recent_idx` to find its 2,000 (when more than 8,000 of those are posts a visitor cannot see, labelled or without a search document, or blocked with the viewer, the lists come from the fewer that pass, shorter or empty: the one place posts a visitor cannot see can shape this answer, by shortening it; accepted for now, and the cure if it is ever reached is a partial index on unlabelled public posts, built concurrently in a migration of its own); at most 12 entities are counted, each by its key for its query (`search_starter_entity_offer`: its name from the first 201 of its posts the plan reads, so a very large entity's name, and query, can change with a plan, its count until 201 match; planned for its own values, about 3 ms a query and at most two queries an entity, most of it planning); followers are counted for at most 50 creators. The suggested searches are not bounded the same way: each term is checked on the documents' word index alone (`search_starter_term_finds_post`, steered off sequential and plain index scans, because asked "is there one?" the planner otherwise walks every document), which reads the whole posting list of each of its words, so its cost grows with how many posts hold the word: about 2.5 ms for 'portrait' in 25,000 of 50,000 posts, so tens of ms a common word at a million posts, for up to 20 terms. If that ever shows, check the terms against the visitor's answer and filter blocks only for a viewer who has some. The app sends its token on every request, a guest's included, so every app opening of search is a private read the edge does not keep: a screen asks once per opening of search. Local timings, warm, 2026-11-13, after `20261113152020`: about 25 ms on 5,000 posts and 42 to 54 ms on 50,000 (models and tools 22 to 31, searches 1 to 9, creators 4 to 9); a connection's first call 34 to 115 ms.

## Search By Meaning

When a client asks for them and a search finds few posts by their words, `/api/search` adds the posts that mean the same in a field of their own, `related` (search phase 4; migration `20261112215420_search_semantic_related_posts.sql`, `src/lib/search-embeddings.ts`, the `search` and `query` modes of the `embed-post` Edge Function). A client asks with `related=1` (any other value is a 400), and sends it for a query a person settled on, never for a step of typing. Without the parameter the server does nothing of this: no read, no count, no function call. With it, on the first page of a Top or Posts search in the ranked order, with no filter and not read as typed, from three characters, when the search's own answer shows fewer than 6 posts, the answer carries up to 8 posts not already in it, hydrated as every card is. The lookup starts beside the hydration of the search's own posts, so its wait is not added to theirs. The answer's own posts are never reordered or shortened, and an answer where related posts were not looked for has no `related` field.

**What it reads.** `post_search_embeddings` holds a `gte-small` vector of each post's public search text (`post_search_documents.search_text`) and of nothing else. It is not the feed's `post_content_embeddings`, which are made from the prompt too and must never be read by search. A vector is read only while its `content_hash` is the sha256 of the post's current search text, so the moment a post is edited, gets a recipe, or stops being searchable its old vector matches nothing; no post save writes the table. A post is embedded only if its public text has words of its own: a title that is not a placeholder (`marketplace_text_is_placeholder`), or a word of public caption or public prompt. One with neither ("Untitled" made with Kling, a paid recipe's post under a stand-in title) shows a visitor only tool and model names, and its vector would sit beside every other such post and every query that names a tool. `search_related_posts` measures every vector exactly and the table has no vector index: an index scan returns its nearest rows whatever the rules then make of them, and on a local stack one returned none of 8 live rows while the index held entries of rolled-back rows. Posts are related at cosine similarity 0.84 or above; how that was set, and how to set it again, is `docs/research/search-semantic-calibration-2026-11-13.md`.

**The job.** `search-embeddings` (every ten minutes on the shared scheduler; manual trigger `/api/cron/search-embeddings`) asks the database which posts search could return have words of their own and no vector, or one of an older text, newest first, and sends up to 96 a run to `embed-post`, 8 a request, no request started after 45 s. Then it deletes the vectors of posts that left search or lost their own words, cached query vectors older than 7 days and daily counts older than a week (`prune_search_embeddings`). A run with nothing waiting is skipped after one read (`no_posts_pending_search_embedding`). A run logs `search_embeddings_completed` with `pending`, `embedded`, `skipped`, `skippedUnsearchable`, `deferred`, `failed`, `batches`, `batchesFailed` and `pruned`; `deferred` posts (the function's 1.2 s budget, or the run's) are picked up ten minutes later and are not failures. A run whose every request failed fails (`JOB_LATEST_RUN_FAILED` for `search-embeddings`): the function is unreachable, or still the one from before the search mode. After the first release the table is empty and fills at up to 576 posts an hour.

**The caps and the timeouts.** A query's vector is cached under sha256 of the model and the lowercased query (`search_query_embeddings`; the text is not stored) and read for 7 days. A cached query costs nothing and is counted against nobody. A query not in the cache passes these limits, in this order, before the function is called:

1. *the viewer's allowance*: 40 new queries a UTC day per viewer key, the key search's own rate limit counts (the account, or the network of a visitor), through `check_backend_rate_limit` under the scope `public-search:related-embedding` (`SEARCH_QUERY_EMBEDDING_VIEWER_DAILY_LIMIT`). Past it that viewer's searches go without related posts until the next UTC day, and nothing of the shared day is spent;
2. *a guest session's network*: a guest (anonymous) session is counted a second time, against the hashed network it asks from, 120 new queries a UTC day for all the guest sessions of that network together (`SEARCH_QUERY_EMBEDDING_GUEST_NETWORK_DAILY_LIMIT`, scope `public-search:related-embedding-guest-network`). A guest's own key is new with every anonymous sign-in, so without this fifty sign-ins from one machine emptied the day for everyone; 120 is three guests' whole allowances, so a home or an office behind one address is not starved by one phone. A registered account is counted by its own key only, and a visitor with no token is the network already (limit 1). One network's guests and visitors together reach 160 a day;
3. *the day's cap for everyone*: 2,000 new queries a UTC day (`SEARCH_QUERY_EMBEDDING_DAILY_CAP`; the database refuses more than 5,000 whatever the code asks), counted in `search_query_embedding_days.requested`.

A request that brought no vector (the function refused, did not answer within its ten seconds, threw, or answered something unreadable) gives the day's place back (`release_search_query_embedding`, counted in `released`), so a function that is down for an hour does not leave the rest of the day without related posts. At most as many places are given back a day as the cap, so the function is asked `requested + released` times, never more than 4,000. The viewer's and the network's places are not given back: the rate limit has no refund, and a viewer who meets a failing function 40 times goes without until the next day. A lookup that has started is not cut short when the search stops waiting for it (2026-11-15): past the cache it takes the allowance, the day's place and makes the request, and the vector is kept for the next search of those words, so an allowance is never spent without its request. One search makes one lookup, shared by the blended order and related posts (`createSearchQueryVectors`).

To read them: `select day, requested, released from public.search_query_embedding_days order by day desc;` and `select scope, subject_key, request_count from public.backend_rate_limits where scope like 'public-search:related-embedding%' order by request_count desc limit 20;`. A `released` that climbs is the function failing (`public_search_related_skipped` with `embedding_failed` in the log). The search waits 1.2 s for a new vector; a slower answer is kept behind the response for the next search of the same words (the keep-alive is handed to `after()` when the lookup starts, while the request is open), and the whole lookup gives up after 2.5 s. Edge-function use is bounded by those numbers: at most 12 requests a job run while posts are waiting, none when none are, and at most 2,000 query requests a day that brought a vector plus as many that did not. The cache holds at most 14,000 rows at the code's cap; `get_operational_table_growth` counts it and `post_search_embeddings` (budgets in `src/lib/operational-table-growth.ts`).

**The function's key check.** `embed-post` takes the runtime's own service-role key at once, and any other bearer only after PostgREST confirms it can do what the service role can (Vercel's spelling of the credential need not be the runtime's). That confirmation is a round trip, so an isolate remembers a bearer it confirmed, by its SHA-256, for ten minutes; a bearer that fails is asked about, and refused, every time. A credential revoked meanwhile is refused by a warm isolate at most ten minutes later. Local timings of the `query` mode (2026-11-13, model already on disk): 60 to 66 ms warm with either credential (the probe itself is 2 to 5 ms there, and is now paid on the first call only), 0.43 to 0.53 s for a cold isolate, 4 ms for a refusal; the very first call after the runtime starts fetched the model and took 28 s. Production's figures were not measured.

**When it goes without.** Each of these answers the search as it would have been without related posts and logs one line, `public_search_related_skipped`, with a `reason` and never the query: `viewer_cap_reached` (info: the allowance working), and as warnings `daily_cap_reached`, `embedding_timeout` (the function was slow, usually cold), `embedding_failed` (the function refused or is the one from before the modes), `lookup_failed` and `related_failed` (the database: before the migration, or an error), `not_configured`, `no_viewer_key`, `timeout`. `public_search_related_failed` is the same for a failure while the cards were being built. The search log's `related_count` says how many related posts a first-page answer carried, null when none were looked for.

**Switching it off.** `SEARCH_SEMANTIC_DISABLED=1` in the Vercel Production environment, followed by a configuration-only redeployment, stops both halves: `/api/search` looks for no related posts whatever a client asks and makes no extra database or function call, and the job is skipped, so nothing asks `embed-post` for a search vector. Search itself is untouched. The vectors already stored stay; unset the variable and redeploy, and the job catches up with whatever changed meanwhile.

**Re-embedding everything.**

- *What `search_text` holds changed* (a migration re-created the documents' projection): nothing to do. Every post whose text changed has another hash, is unread at once and is listed by the job, which re-embeds 96 a run. Old vectors are never read in the meantime.
- *All of them, for any reason*: in the Supabase SQL editor, `delete from public.post_search_embeddings;` (the service role cannot write the table; the editor's role can). Related posts are empty until the job refills it. `delete from public.search_query_embeddings;` empties the query cache the same way; each query is then embedded again on its next search, under both limits.
- *Another model*: change `EMBEDDING_MODEL` in `supabase/functions/embed-post/index.ts` (which the feed shares) and `SEARCH_EMBEDDING_MODEL` in `src/lib/search-embeddings.ts`, and re-create `search_related_posts` in a migration with the new default model and a bar calibrated for it (a bar is a property of its model; the research file says how). Vectors of another model are never read and are listed as pending, and cached query vectors are keyed by model, so nothing of the old model is compared with the new. Switch the feature off for the release and until the job reports nothing pending. A model of another width also needs the two `vector(384)` columns changed.

**Release order.** Migrations apply, then both Edge Functions deploy, then the app is promoted. The app and function live meanwhile call nothing this adds, and no client sends `related=1` until one draws the posts. The new app with the old function (a function deploy that failed or was rolled back) goes without related posts: the old function answers a `query` request 400, and answers a `search` request as the feed's, which the job reads as unsupported and stops at.

Local timings on 5,204 posts with vectors (2026-11-13): `search_related_posts` 4 to 5 ms for a visitor and for a viewer with eight blocks, 1 ms for a query near nothing; a cache read, the day's reservation and the viewer's allowance under 0.1 ms each; the job's read with nothing pending 15 ms (it hashes every document: about 0.3 s at 100,000), its listing 6 ms and its prune 7 ms. `search_public_posts` and a post save measured the same with and without the migration (it adds no trigger). The exact read grows with the table, about 1 ms of measuring per 5,000 vectors: an index-backed read is worth designing when the table nears 250,000 vectors, where `post_search_embeddings`'s growth budget warns.

**The blended Posts order (2026-11-15).** A client that sends `blend=1` has the same vectors merged into the Posts order itself, word matches and meaning matches in one list (`search_blended_posts`): its rules, constants, relevance check, latency and the vector-index decision are `docs/search-ranking-operations.md`. It shares everything above: the same vectors and job, the same cache of query vectors, the same allowances and daily cap, and the same switch, so `SEARCH_SEMANTIC_DISABLED=1` returns blended searches to the word order with no extra read. A blended answer looks for no related posts, since it already holds them.

## Recipe Copy Sweep

"Include creation references" copies a creation's saved inputs into its publisher's recipe files (`post_resource_files/<publisher>/generation-references/<generation>/<file>`), and a run start imports a bought recipe's copy into the buyer's inputs (`generation_inputs/<buyer>/recipe-imports/<seller>/<generation>/<file>`). The `recipe-copy-sweep` job (`src/lib/recipe-copy-sweep.ts`, every six hours at :50 on the shared scheduler) removes those nothing names any more: a copy left by a save refused or failing after the copy, the copies of a recipe or post deleted since, and an import whose run kept no input row.

`list_recipe_file_sweep_candidates` (migration `20261103232038_recipe_copy_sweep.sql`) reads 2,000 objects of each bucket a run, in name order on from where the last run stopped (`recipe_file_sweep_cursors`), and starts over at the end. Of those, it keeps every file younger than seven days (the database refuses under one), and every file something names in any form (bare, bucket-prefixed or in a link), read through keys taken from the path: the recipes of the publisher, buyer and seller in it and those on the creation's posts, every revision of them (sold or not, retired or not), their supplements, escrow mappings and purchase snapshots, those people's legacy marketplace rows, kept `generation_input_media` rows (those people's, the creation's, and anyone's that recorded the copy or ran from it, through two small partial indexes), and those people's generations and workflow canvases. It also keeps an import a run start used in the last six hours: each start records its use in `recipe_import_uses` before it copies or signs the file, and a start whose record fails answers "try again" instead. At most 200 files go per run. Since every revision is kept, a copy an edit took out of a recipe stays as long as the recipe does.

Unset `RECIPE_COPY_SWEEP_DELETE` (the default), a run removes nothing and logs `recipe_copy_sweep_report` with the counts (`scanned`, `examined`, `keptTooRecent`, `keptNamed`, `keptImportInUse`, `wouldDelete`, `batchLimitReached`) and up to five sample paths. With `RECIPE_COPY_SWEEP_DELETE=true` (then a configuration-only redeployment), a run records each file in `recipe_file_sweep_deletions` before removing it and logs `recipe_copy_sweep_completed` with `deletedCopies`, `deletedImports`, `alreadyGone`, `failed` and `kept`. Each run first looks at up to 200 of the past two weeks' removals (a run that cannot read them logs `recipe_copy_sweep_restore_read_failed` and removes nothing), least recently looked at first, and copies back any that something names again, from its saved input or, where that is gone, a buyer's surviving import of it found by index (`recipe_copy_sweep_copy_restored`); a run also puts back at once an import it removed that a run start used after its read. A save copies again any copy its composer sent that the stored recipe does not hold, with "Include creation references" on or off. `recipe_copy_sweep_restore_unavailable` means something names a removed copy with nothing left to copy it back from: read the path it logs. Unsetting the variable (and redeploying) stops removal; restores keep running.

## Post View Counts

A post's views (`posts.view_count`; migrations `20261123070740_post_view_counts.sql`, which records views, and `20261123070741_post_view_count_totals.sql`, which adds the totals; plan `docs/plans/post-view-counts-2026-11-23.md`) are one mark per post, viewer and UTC day in `post_view_marks`, made two ways:

- a trigger on `feed_events` counts the qualified impressions of Home (`feed`) and the feed reel (`showcase-reel`) by a viewer with an account, an app guest's anonymous one included;
- `POST /api/showcase/views` (`src/lib/post-views-route-adapter-service.ts`) takes the post page's, a non-feed reel's and every web guest's views.

Only a public, visible post counts, never its creator's own view. A web guest counts only with its hashed network, at most 20 guests of one network for a post in a day. A web guest's feed impression never counts, since a script can mint a new cookie for each one.

**The job.** `post-view-counts` (`src/lib/post-view-counts.ts`, every ten minutes on the shared scheduler; manual trigger `/api/cron/post-view-counts`) calls `rollup_post_views`. It adds the uncounted marks to `view_count` and `post_view_days` in batches of 5,000 within 30 s, then prunes counted or held-back marks two days after their day and daily totals older than 400 days.

- **It never waits on a lock.** It locks a batch's posts and marks with `SKIP LOCKED`, so a post an edit, save or delete holds is counted on a later run.
- **It never moves `updated_at`.** `posts_set_updated_at` skips an update that moves `view_count`.
- **What a run logs.** `post_view_counts_completed` with `views_counted`, `posts_counted`, `posts_failed`, `marks_pruned`, `days_pruned`, `batches` and `batch_limit_reached`.
- **`posts_failed` above 0** means a post's own checks refused its write (the deferred NSFW media check, run at once inside the rollup, or the account-deletion freeze). Its marks sit out the batches for an hour (`retry_after`) while every other post is counted; they are tried again after the hour, and pruned two days after their day if still refused. The run's warning names the post.
- **A run that fails outright** surfaces as `JOB_LATEST_RUN_FAILED` for `post-view-counts`, and marks wait uncounted until it runs again.

**Seeing where a post stands.** Its days: `select view_date, views from post_view_days where post_id = '…' order by view_date desc`. Its last days' marks: `select view_date, surface, viewer_user_id is null as guest, counted_at is not null as counted, retry_after from post_view_marks where post_id = '…' order by id desc limit 50`.

## Storage Orphans

`npm run ops:storage-orphans -- list [--out <file>]` (service role, reads only) writes, to the system's temporary directory unless `--out` names a file (it names accounts and their files; `.gitignore` covers it), a reviewable list of the stored objects that nothing names: every object of every bucket (`src/lib/storage-buckets.ts`) whose name appears in no row of the content tables `src/lib/storage-orphans.ts` reads whole (each table a migration creates is either read or skipped there with a reason, held by a test), plain, bucket-prefixed or URL-encoded. A derived file (`.preview.`, `.display.`, `.normalized.`, `.feed.`, `.teaser.`, `<user>/playback/<creation>/`) counts as named when its base is. It leaves out objects written in the last seven days, objects a live upload intent or reservation tracks, the recipe-copy sweep's two folders, and retained buyer copies (`post_resource_files/retained/`). Staged uploads (the whole `uploads` bucket, intent or not) and objects of expired upload bookkeeping are listed only with `--include-expired-uploads`, under reason `expired_upload`, and both steps refuse that flag unless the reclaim interlock is on (`MEDIA_UPLOAD_RECLAIM_ABANDONED=true` and the app floor at its safe version, `getMediaUploadReclaimPolicy`): an app's draft can hold an uploads path no row records.

Review the file (delete a line to keep its object), then `npm run ops:storage-orphans -- --confirm <file>`. It refuses a list made for another project or more than three days ago, and removes exactly the listed objects through the Storage API, each only after checking it again: the same object id, still unwritten for seven days, still outside the exclusions, named by no exact path column (creations, posts, post media, kept inputs, purchase snapshots, revision files) and by no row of a corpus read at most a minute before. It prints one outcome a line (`removed`, `gone`, `changed`, `too_young`, `excluded`, `named`, `failed`) and the counts.

## Durable Queue Graduation Decision

Current decision: keep the Vercel cron orchestrator for `account-deletion-resweeps`, `backend-alert-delivery`, `feed-embeddings`, `feed-maintenance`, `generation-completions`, `generation-model-verification`, `kie-account-balance`, `media-preview-repair`, `media-upload-reclaim`, `mobile-push-receipts`, `operational-data-retention`, `post-view-counts`, `recipe-copy-sweep`, `referral-reward-reconciliation`, `search-dictionary`, `search-embeddings`, `showcase-media-revocations`, and `workflow-run-steps`.

This is the cost-efficient production baseline for the current workload because the jobs are idempotent, lock-protected in Supabase, bounded by 300-second function limits, and tolerant of the current ten-minute or hourly cadence. The single `/api/cron/backend-jobs` scheduler keeps Vercel cron invocations at 144 per day while logical jobs can still run at their own cadence.

Two jobs have **already graduated their work** to a durable Supabase queue and use the cron only as a dispatcher, so read them against the thresholds below differently from the rest: `generation-completions` drains `generation_completion_jobs`, and `workflow-run-steps` drains `workflow_run_step_jobs`. Both carry per-item claims with `SKIP LOCKED`, lease TTLs, attempt caps with backoff, and poison-item isolation — the fourth graduation condition below, met in-place rather than by moving to an external queue service. `workflow-run-steps` exists because workflow runs previously had no server-side recovery at all: progress depended on a process-local monitor map in a single function instance plus a `GET` that advanced state as a side effect of polling, so a recycled instance stranded a paid run permanently.

`workflow-run-steps` drains `template_run_jobs` in the same invocation, one ticket per template run. A ticket is spent after five failed passes of the worker, counted over the run's whole life, and a spent ticket is never claimed again. So every call of the template processor (the cron job, a provider callback, and the start, approve and retry routes) first sweeps for runs that are `queued` or `processing` with no live ticket for two minutes. A run that had a working pass within the last 30 minutes gets its ticket written again (`template_run_adopted` in the logs). A run that has gone 30 minutes without one is ended as `failed` with a message the run page shows, and its owner gets a notification (`template_run_abandoned`). The clock is `template_runs.updated_at`, which every working pass moves. With the ten-minute cron as the only caller, a run that can never finish is ended roughly 40 to 60 minutes after its last working pass: five failed passes, one per tick, spend the ticket, and the sweep on the tick after that ends the run.

A canvas run's job in `workflow_run_step_jobs` has five attempts over the run's whole life (a retry is a new row at the next attempt), and a run may be 24 hours old. Past either the queue gives the run up. Every call of the canvas processor (the cron job, a provider callback, and the run and approval routes) sweeps for runs that are `processing` with no live ticket for two minutes: one with attempts left gets a ticket, and one with none is handed to `endGivenUpWorkflowRun`. That first links any generation a step started and never got, which it finds by the step's request key. While a render of the run is still going it leaves the run `processing` and the next sweep comes back, so the canvas shows the render when it lands. When nothing is going it closes each step that never ran as `blocked` with a note, stores the run as what its steps add up to, logs `workflow_run_given_up`, and notifies the owner when the run failed with something left unfinished. A run past its 24 hours is ended on the tick that finds it so, without waiting. Once a run is stored as `failed` the run read reports that, and no longer derives the status from the steps.

A run whose ticket is live can still hold a step that will never start, and the sweep does not look at such a run. The worker settles those itself, in the pass that meets them. A step that is in line while its row already has a generation is not started again: the database keeps one generation per step row, so the step follows that generation and takes its result or its failure (`template_run_step_followed_its_generation` in the logs). A step the database refuses to start with nothing behind it fails at once with a message the run page shows, and its owner gets a notification (`template_run_step_start_refused`). A refusal whose row another pass has taken, or whose run has just been ended, is the race between two passes and is left alone.

Graduate a job to a durable queue or workflow service only when one of these conditions is repeatedly true after provider incidents and obvious configuration faults are ruled out:

- User-facing completion needs become sub-five-minute instead of eventually consistent.
- A job spends more than 70% of `maxDuration` for three consecutive healthy scheduler runs.
- Pending work stays older than two health windows for the same job after two scheduler intervals.
- The job needs parallel workers, per-item retries, or poison-message isolation that would make one cron tick risky.
- A job's retries or polling cost becomes material in `/api/ops/backend-costs` compared with the cost of durable queue infrastructure.

Until one of those thresholds is met, prefer optimizing the current path first: tighter batch sizes, better indexes, provider timeout tuning, and clearer backend alerts.

### Payments And Webhooks

- Send provider dashboard test webhooks for KIE, Razorpay, and RevenueCat.
- Confirm invalid signatures receive `401` and valid test events are accepted idempotently.
- In Razorpay, subscribe the production endpoint to `payment.captured`, `refund.processed`, and the `payment.dispute.*` lifecycle events. Referral and base-credit reversals use provider cumulative amounts, so do not substitute a custom one-off refund callback.
- In RevenueCat, keep `CANCELLATION` and `REFUND_REVERSED` enabled for credit products; verified purchases are also settled through the signed mobile purchase-sync path.
- Confirm RevenueCat no longer returns `Webhook is not configured.`
- Verify payment and refund reconciliation in Supabase without relying only on the provider dashboard.
- Confirm the referral reward reconciliation job has no unsettled verified credit purchases before release promotion.

### App Links

```bash
curl -fsS https://magicbooklet.com/.well-known/apple-app-site-association
curl -fsS https://magicbooklet.com/.well-known/assetlinks.json
```

- Confirm both association documents return `200` directly over HTTPS without a redirect and contain the production app identifiers/signing fingerprints.
- Confirm the AASA `paths` list matches `contracts/universal-links-v1.json` — currently `/r/*`, `/showcase/*`, and `/creators/*`. The Android side of the same contract lives in `ugc-mobile/app.json` `intentFilters`, one entry per path family.
- Open a real `/r/<code>`, `/showcase/<id>`, and `/creators/<username>` link on desktop, iOS, and Android. Confirm the web fallback works everywhere, and that installed apps open the native route rather than the browser.
- **Test iOS on a fresh install.** Apple's CDN caches the association document, so a device that already has the app may keep the previous, narrower path list for a while. A link that still opens Safari on an existing install is not evidence the change failed.

### Invite And Earn

- Complete a new-account referral in the release environment, then make one verified test credit-pack purchase. Confirm the invitee receives the one-time 5% promotional bonus and the inviter receives 5% promotional credits. **Use two devices**: the abuse guard below blocks a friend who signs up on the inviter's own phone or browser, which is what a one-device test looks like.
- Refund that test purchase through the provider, then restore/reverse the refund when the provider supports it. Confirm base and referral balances change atomically and notification entries use one idempotent provider event key.
- Confirm promotional credits can fund creation but do not increase paid-credit marketplace spending power.

#### The abuse guard and the operator's controls

The program pays on a friend's paid top-up, so its abuse is one person on both sides. The guard (migration `20261110070035`, `src/lib/referral-device.ts`) records every referral and decides whether it may pay:

- **Blocked, by the guard**: the friend signed up on a device the inviter uses (the same app installation, or the same browser), or on a device another friend of that inviter already used (read from the referrals themselves too, so deleting that friend's account does not free the device). The friend is known by two devices, the one that opened the link and the one that claimed it; if neither named a device the referral is held (`no_device`), and so are the friends of an inviter whose device list reached its cap of 50 (`inviter_device_cap`). It is checked when the invite is claimed and again at each top-up, with whatever the two accounts' devices show by then: every web sign-in records its browser, and the app records its installation on Invite & Earn requests. A blocked referral pays nothing and writes no purchase event; the friend is told the bonus is on hold, and the Overview counts the referrals waiting for an operator.
- **Refused as not new** (`existing_account`): the account's sign-in had an account before. The digest of a deleted account's sign-in is kept in `deleted_account_identity_fingerprints` for this; the welcome-credit ledger is read too. Each refusal writes a `refuse_claim` event naming the inviter's link. When the account's identity cannot be read, the claim waits for the next sign-in rather than skipping the check.
- **Flagged, not blocked**: the friend is on the inviter's network, or on a device another account uses. Friends share rooms, so these are hints for the operator.
- A browser on another site cannot record a visit: `/api/referrals/visit` refuses a cross-site request.

The guard cannot tell one person with two devices on two networks from two people. Those referrals look clean; block them by hand when the accounts show it.

`/admin/referrals` lists every referral with its state, the guard's reason, the flags, and what it has paid. Each decision needs a reason and is written to `referral_review_events` (append-only; the operator's decisions also appear under Operator activity):

- **Block rewards / Unblock rewards** on one referral. Unblocking pays nothing by itself: the top-ups it skipped are settled by the hourly `referral-reward-reconciliation` job. An operator's decision is never overwritten by the guard.
- **Switch link off / on** for an inviter: off, the link takes no new visit or claim, the inviter is told their link is switched off, and every referral the link made is held (no purchase event, so nothing is lost). On again, the hourly job pays what was held.
- Credits already paid are taken back with a credit adjustment (clawback) on the account, under Users & credits.

#### Creator partners

An inviter earns the program's rate (5%) of every top-up a friend makes. An operator can make a registered account a **creator partner** under "Creator partner" on the Actions tab of its page in Users & credits (owner, 2026-12-16: "LETS GO WITH 20", "I approve in admin"). A partner then earns 20% instead (`CREATOR_PARTNER_INVITER_REWARD_BPS` in `src/lib/admin-referral-partner-service.ts`), and their Invite & Earn screen on the web and in the app says 20%, since both print the dashboard's rate. "End creator partner" puts the account back on the program's rate. Each decision needs a reason and is appended to `referral_partner_rates` (migration `20261216115516`), whose newest row is the account's rate; the page lists the decisions.

- The rate is the one in force **when the friend paid**, read by `settle_referral_purchase_rewards` (or the program's, if that is ever higher). A top-up settled late, for example one the hourly job pays after an unblock, is paid at the rate of the day it was bought.
- A reward keeps the rate it was paid at (`referral_rewards.rate_bps`), so a refund after the partnership ends takes back exactly what was paid.
- The friend's own first-top-up bonus stays the program's (5%) for everyone.
- The database refuses a partner rate above 50%: a credit costs about half its price, so a higher rate would pay out more than the top-up brings in. A 20% reward costs about 10% of what the partner's friends spend.
- Partners are not exempt from the abuse guard: a blocked referral pays a partner nothing either.

Retention: the daily `operational-data-retention` job calls `prune_referral_risk_signals`, which clears the network, user-agent and device digests of visits older than 90 days once they can no longer be claimed (the rows stay, so visit counts do not move), a claim's device digest 90 days after the claim, and an account's device rows unseen for 90 days. The guard reads onboarding installations of the last 90 days only. That is the 90 days the Privacy Policy states.

### Mobile Compatibility

- Open Create Media with the released mobile build and confirm catalog refresh, quote, and generation still work.
- Test an offline cached catalog and a retired-model draft.
- Exercise mobile purchase restore and notification registration.
- Do not remove an API field or model schema version while a released mobile client still depends on it.

The shared API treats requests without mobile compatibility headers as legacy API v1. The current mobile release advertises app, API, and catalog schema versions on every request. To retire an old client safely:

1. Deploy support for the new API/catalog behavior while the minimum versions still allow the released client.
2. Ship the mobile update and monitor adoption plus `MOBILE_UPDATE_REQUIRED` responses.
3. Raise `minimumApiVersion` or `minimumAppVersion` only after the support window has elapsed.
4. Keep the stable `426 MOBILE_UPDATE_REQUIRED` response and compatibility policy available to retired clients.
5. Never ship a mobile API/catalog version before the backend supports it; a future version receives retryable `409 MOBILE_SERVER_UPDATE_REQUIRED`.

**`minimumAppVersion` stays below 0.1.11 while 0.1.10 serves iOS 15.1 to 16.3.** 0.1.10 is the last build on Expo SDK 55, whose iOS floor is 15.1; from 0.1.11 (SDK 58) the floor is 16.4 (`ugc-mobile/__tests__/ios-deployment-floor.test.ts`). An iPhone on iOS 15.1 to 16.3 cannot install 0.1.11, and no update from an SDK 58 `main` reaches its SDK 55 runtime, so it keeps 0.1.10 for good. A `minimumAppVersion` of 0.1.11 or later would tell those phones to install a version they cannot: raise it there only on the owner's word, with App Store Connect's share of iOS below 16.4 in hand. The server's policy has no per-OS rule.

**Critical update lever.** `/api/app-version` serves `criticalUpdate: { runtimeVersions, publishedAfter }` when both optional Production variables are set: `MOBILE_CRITICAL_UPDATE_RUNTIME`, a comma-separated list of expo-updates runtimes (the fingerprints `ugc-mobile/ota-targets.json` records for the store binaries), and `MOBILE_CRITICAL_UPDATE_AFTER`, an ISO 8601 instant with its offset (`2026-10-15T07:40:00Z`). Otherwise it serves `criticalUpdate: null`, and so it does when either value does not parse; one malformed runtime in the list voids the whole list. An app whose runtime is listed treats a downloaded update created at or after that instant as critical. Every downloaded update asks someone using the app to restart (since 2026-12-26, `ugc-mobile/lib/app-update-policy.ts`), but a routine one only on Home, Explore, Alerts or Profile and once a session; a critical one asks on any screen, says it is an important fix, and asks even after Not now to a routine one. Android and iOS run different fingerprints and the app sends neither its platform nor its runtime, so to flag a fix on both platforms list both store runtimes: the `android` and the `ios` fingerprint from `ota-targets.json`, separated by a comma. Set the instant just before publishing the fix, so that no earlier update qualifies. Like every Vercel value, both reach users only through a verified configuration-only redeployment, and that redeployment must be live, with the field checked on `/api/app-version`, **before** the OTA is published: the app asks the endpoint when an update finishes downloading, once for that update (and again at the next return to the app only if that read failed), not once at launch. A phone that downloads the update before the lever is live reads `null` for it and treats it as routine. Remove both, with another redeployment, once the update has spread.

## Rollback

### Application Rollback

Use Vercel rollback or promote the last known-good deployment. Verify custom domains, runtime logs, cron definitions, cache headers, and health immediately afterward.

**Never roll back past the Veo jobs-API move (#504, merged 2026-10-20).** A Veo 3.1 run started since then is a task on Kie's `jobs/createTask`, marked `workflow_settings.providerApi = 'jobs'`. A build from before #504 polls every Veo row at the legacy `veo/record-info`, where a jobs task never reads as finished: each such run is refunded after five completion attempts (about 15 minutes) while Kie keeps its credits, and rolling forward again does not recover those rows. If something else needs a rollback, roll forward with a fix instead.

**Rolling back past the generation queue (#814).** A build from before #814 knows no queue: starts waiting in `generation_queued_submissions` are never sent by it, and each holds its creator's credits until the reaper refunds it 45 minutes after it began. They also stand ahead of new starts at the gate for up to 15 minutes after they were queued, so starts made in that time wait out their 45 seconds and are refused. Straight after such a rollback is live, and not before (while the queue's code is still running, a start it has just taken to send would be refunded and sent all the same), end the queued starts by hand (SQL editor, service role). The first statement refunds each and marks it failed, which removes its queue row; the second shows what is left, which should be nothing:

```sql
select generation_id, public.settle_generation_start_failed(
  generation_id, 'This generation could not be started in time. Your credits were returned.'
) from public.generation_queued_submissions;
select count(*) from public.generation_queued_submissions;
```

**Rolling back past the fights told beat by beat (Layout Studio).** A build from before them refuses every edit of a layout that has a new fight, and draws it wrongly. Nothing stored is lost, but reloading the page does not help while the old build is live: roll forward with a fix instead (`docs/mcp-server-operations.md`, "After a release that adds a field to the layout document").

### Database Recovery

Production migrations are forward-only. Do not run destructive down migrations during an incident. Prefer a corrective additive migration, restore a feature flag/default, or temporarily disable the affected route.

Supabase scheduled daily physical database backups are active for the production
project. They provide a database recovery point with a worst-case recovery point
objective of roughly 24 hours. Point-in-time recovery is available only as a
paid provider add-on and is not enabled for the lean launch.

Supabase database backups do not restore deleted Storage objects. There is no
independent Storage backup for the lean launch, so accidental or malicious
deletion of uploaded/generated media may be irreversible. This is an explicitly
accepted launch risk. During a real incident, freeze writes, preserve provider
webhooks, contact Supabase support when appropriate, restore the selected
database backup into an isolated project first, and prefer forward corrective
migrations over destructive rollback.

### Provider And Spend Containment

- Disable the affected generation model in the server catalog before removing provider code.
- Preserve pending generation records and credit settlement history.
- Stop new paid work before interrupting reconciliation jobs.
- Keep webhook endpoints available during provider incidents so delayed events can still reconcile.

## Alert Response Guide

| Signal | Initial threshold | Immediate response |
| --- | --- | --- |
| Failed generation settlement | Any unreconciled paid generation older than 15 minutes | Disable affected model if systemic, inspect provider task and idempotency record, reconcile or refund. |
| Stalled active generation (`GENERATION_STALLED_ACTIVE`, `GENERATION_PENDING_WITHOUT_PROVIDER_TASK`) | Any active generation older than 60 minutes, or pending without a provider task after 5 minutes | Remediation is automatic: every `generation-completions` tick reaps stalled work in bounded batches — re-polling provider status for stalled `waiting`/`processing` generations that have a provider task (after 30 minutes) and settling/refunding `pending` generations that never received one (after 45 minutes). The re-poll takes the rows it tried least recently first (`generations.provider_sync_attempted_at`, written before each attempt), so rows that never resolve cannot keep it from a newer one whose callback was lost. A row the provider still reports as running, or no longer knows, 24 hours after it began is failed and refunded through `settle_generation_failed` and its creator is told; a callback that arrives after that changes nothing. A generation whose provider finished and whose output import is still being retried inside its 24-hour window is left out of `GENERATION_STALLED_ACTIVE` and reported as `GENERATION_OUTPUT_IMPORT_FAILING` instead (row below). Follow up manually only if the signal persists across two scheduler intervals: check `stalled_generation_*` log events, KIE webhook forwarding, provider status, and the `generation-completions` job-run ledger. |
| `GENERATION_COMPLETION_QUEUE_OVER_ATTEMPT_CAP` | Any `pending` or `processing` row in `generation_completion_jobs` with `attempt_count` above 5 | A job is closed as `failed` once it has used 5 attempts, so one that is still open above that was claimed again without being closed: its processing throws, or its worker dies, before `finish_generation_completion_job` runs. Each sweep then reclaims it with a new `locked_at`, so its lock never looks stale and the queue-age probe sees it only between its lease running out and the next sweep. An attempt count of 6 can be a single worker lost on the last attempt and clears at the next sweep; a count that rises by one per sweep is a job no sweep can close. Find the rows (`status in ('pending','processing') and attempt_count > 5`). Each sweep logs `generation_completion_job_processing_failed` with the job, its provider task and the error, and the failed `generation-completions` runs in `backend_job_runs` carry the first such error as `error_message`; `last_error` on the job is from its last closed attempt, not from the throw. Fix the cause and the next sweep closes the job. Do not close the row by hand while its generation is unsettled: the job is what fails and refunds it. |
| `GENERATION_OUTPUT_IMPORT_FAILING` (degraded, on `/api/ops/backend-alerts` only) | Any output import job updated in the last 24 hours that has used all ten tries, has not succeeded, and whose generation is still `waiting` or `processing`; or a full sample of 200 such jobs whose generations had all ended | A render finished at the provider and its file could not be stored. Nothing is owed by hand: the `generation-completions` run reopens each such import about once an hour and, 24 hours after the provider finished (or after the import was queued, if that is earlier or the finish time is unknown), fails the generation, refunds it through `settle_generation_failed` and tells the creator (`generation_output_import_abandoned` log event). A fix deployed inside the window still delivers the file at the next hourly retry. The message counts the jobs by error class with the next step for each: `host_not_allowed`, add the host to `MEDIA_IMPORT_HOST_ALLOWLIST`; `file_too_large`, check the media size cap against the model's output; `provider_fetch_failed`, check the provider's file URLs and status; `storage_failed`, check Supabase Storage; `other`, read `last_error` on `generation_output_import_jobs`. A read that fails logs `generation_output_import_alert_unreadable` and raises nothing. Not a backend health issue, so it never holds a release, the fix's included; the watchdog fails until the imports end. |
| `PAYMENT_CAPTURE_UNMATCHED` (degraded, on `/api/ops/backend-alerts` only) | Any row in `payment_capture_anomalies` created in the last 72 hours | A Razorpay `payment.captured` did not match its order (amount, currency or buyer, or the payment was not captured after all), or matched no order. The webhook answered 200 so Razorpay stopped retrying, and nothing was credited. The message lists up to five payment ids with their purchase kind and reason; the table has them all, one row per payment and reason. Refund or credit each by hand in Razorpay and the admin console. The rows are append-only, so the alert stays until 72 hours after the last one whatever is done. A row that could not be written is logged as `payment_capture_anomaly_record_failed` instead. Not a backend health issue, so it never holds a release. |
| Stale AI usage charge (`AI_USAGE_STALE_PENDING`, degraded backend health) | Any non-generation AI usage charge still `pending` after 35 minutes | Remediation is automatic: the `generation-completions` run refunds every prompt-enhancement or workflow-assistant charge still `pending` after ten minutes, up to 25 a run, through the same idempotent `settle_ai_usage_event` the services call (`ai_usage_stale_pending_refunded` log event), so a request that settles it later is never charged or refunded twice. The run comes every ten minutes and reaches the refund within its first three and a half, and a charge made just after a run is ten minutes old only at the run after next: so a charge is refunded by minute 23.5, or 33.5 when one run fails or defers it. Health speaks only past that (it spoke at 15 minutes until 2026-11-27, of charges their refund was about to clear). So when this shows, the run is not running, the refund fails, or more than 25 charges are waiting at once: read `ai_usage_stale_pending_refund_failed` and `ai_usage_stale_pending_sweep_failed` and the `generation-completions` job-run ledger. It is a backend health issue, so while it shows it holds a release. |
| Start priced apart from its quote (`generation_start_quote_drift` log event) | Any `error`; `warn` events repeating on one model | A start came with the price the creator was shown (`expectedCostCredits`), and the start's own quote of the same run at the same catalog revision (`quotedCostCredits`) differed from it. At `error` that quote was above the price shown, and nothing above it was charged: the start was refused before any hold (`cost_changed`, or `REFERENCE_DURATION_CHANGED` when the measured references raised it further), or measuring the references brought its price (`costCredits`) within it. At `warn` it was below, and the start charged its own price (`costCredits`), unless measuring the references raised that above the price shown, when it was refused with `REFERENCE_DURATION_CHANGED` and nothing was held. Either way the creator's quote and the start no longer price a run alike. Look first for a deploy that changed pricing or validation code without a new catalog revision (`src/lib/generation-model-*`, `src/lib/unified-generation-start-service.ts`, `ugc-mobile/lib/model-catalog/protocol.ts`), then for app builds whose quote request predates a change to how a run is quoted (`client: mobile`, every event on one model or setting). The web video, image and motion creators send the price too (`client: web`). A shown creator page checks for a new deploy once a minute, and at once when it is shown again (a hidden one does not check), and reloads onto it at the next press, so a steady run of `client: web` events points at the server's own pricing rather than at out-of-date pages. The exceptions are an image or motion remix, which sends from the page it is on, and a page that has not heard of the deploy yet (one served stale never does): after a deploy that changed how its run is quoted, such a page meets the refusal. A web creator refused this way asks the price again: when the price moves, the next press sends the new one; when it comes back unmoved for the very run the start refused, the page and the start price that run apart, so the page says it is out of date, offers a reload and holds Generate until then (`useCreatorQuote`, `src/lib/use-creator-quote.ts`); a reload that brings the same build back (a page served stale) is said as such, with no second reload offered (`reloadBroughtBackThisBuild`, `src/lib/use-deployment-refresh.ts`). An out-of-date page therefore leaves one `error` per creator and run, not one per press; until 2026-10-20 it looped, a refusal at every press, until the creator reloaded. An app whose own quote request is out of date keeps meeting it until an OTA reaches it. |
| Template run ended on our side (`template_run_abandoned` log event) | Any | The run went 30 minutes with no live ticket and no working pass, so the worker ended it as `failed` and told its owner. Read `lastError` on the event, then the `template_run_pass_failed` events for the same `runId`: they carry the error of every failed pass. Fix that cause first, because every run that reaches the same state ends the same way. Ending a run moves no credits: steps that finished stay charged, so return them from `/admin` when the fault was ours. One event is one run. Several within an hour point at a deploy or an outage, not at the runs. |
| Template run ended with part of its tidying undone (`template_run_cancel_cleanup_failed`, `template_run_abandon_cleanup_failed`, `failed_to_clean_up_template_inputs` log events) | Any | The run is over: its owner cancelled it, or the worker gave up on it. One of the writes that tidy it afterwards was refused, by the database or by storage, and the event carries the `runId` and what was answered. The person needs nothing: the run reads as ended to them. A step that was not closed keeps `queued`, `awaiting_approval` or `processing` in `template_run_steps`, and both clients show it as not finished. Uploads that could not be deleted, or whose deletion could not be recorded, keep their paths in `template_runs.input_storage_paths` with `inputs_deleted_at` empty. Nothing tries again for a run that has ended, so they stay in the `template_inputs` bucket under `<user id>/<run id>/` until that folder is removed by hand or the account is deleted. A cancellation whose own write is refused is a different case: the run is not cancelled, no step is closed, the request answers 500 (`media_template_api_error`) and the person can cancel again. Several of these within an hour point at the database or at storage, not at the runs. |
| Template step the database refused to start (`template_run_step_start_refused` log event) | Any | `start_template_generation` refused a step row that was still in line and had no generation, so the worker failed the step and told its owner. No credits were held for it. `refusal` on the event is the function's answer. `template_step_already_started` and `key_already_used` mean the row or its request key is spent: the person's retry is a new row with a new key, and it starts. `invalid_template_context` means the row's kind does not match what its node starts: the step cannot be retried, so compare the run's step rows with its `graph_snapshot`, because a new run of the same template version meets the same refusal if the stored graph is the cause. A `template_run_step_followed_its_generation` warning is the neighbouring case and needs no action by itself: a row was back in line after it had been started (an edit by hand, or a pass that lost its lease), and the worker put it behind its generation. Several of either in an hour point at a deploy. |
| Stale scheduler/job | No healthy run within the job health window | Check cron manifest, `CRON_SECRET`, function logs, job lock expiry, and Supabase connectivity. |
| Payment reconciliation failure | Any failed verified payment/refund event | Stop the affected purchase path if repeated, preserve event payload/id, reconcile idempotently. |
| Provider errors | Five failures or three timeouts in one hour | Check provider status and latency, reduce retries, disable only the affected model/provider when necessary. |
| Provider call failed or slow (`PROVIDER_DEPENDENCY_FAILURES`, `PROVIDER_DEPENDENCY_SLOW_CALLS`, warning backend health; five failures, three timeouts or five slow calls in the hour are a `…_SPIKE`, degraded) | Any provider call in the last 60 minutes that failed, or ran past 15 s (30 s for the prompt enhancer) | A warning fails the release's verify step, so it holds a release until the row is an hour old. Two things are not counted by backend health, since they are a healthy prompt enhancer at work (`src/lib/provider-dependency-rules.ts`, 2026-12-14): the ask its hedge lets go when the other answers (`timeout` named `AbandonedSlowRequest`, under 30 s; shown as `let_go_by_caller` in `countsByOutcome`), and its answers under 30 s. An Enhance that runs out its budget (53 s at most, 45 s until 2026-12-20; 25 s for a caller that states no wait) is a failure and a timeout as before. Both exceptions are backend health's alone: `/api/ops/backend-alerts` reads the same table over 24 hours without them, so a let-go row is still a provider failure there, and five in a day make that page degraded. A script that calls a provider with production's Supabase config in its environment writes these rows too, so give such a script the provider's key alone. |
| Kie credit balance low (`KIE_BALANCE_LOW`, degraded; `kie_balance_alert_raised` log event) | The `kie-account-balance` job read a balance below `KIE_BALANCE_ALERT_CREDITS` (default 2000 Kie credits) | Every generation is paid from this one prepaid balance, so top the Kie.ai account up by hand before it runs out. Sent once per episode, not at every hourly check; the episode closes once a reading is back at 10% above the threshold, which sends an `ok` event under the same dedupe key when `BACKEND_ALERT_DELIVERY_NOTIFY_OK=true` (`kie_balance_alert_resolved` log event either way). The last reading is on the `Kie credit balance` panel of `/api/ops/backend-dashboard` and the `/admin` overview. Deliberately not a backend health issue, so a low balance never blocks a release. |
| Kie credits exhausted (`KIE_BALANCE_EXHAUSTED`, degraded) | Any generation start Kie refuses for insufficient credits | Generations are failing now: each start is refunded and the creator reads "provider unavailable". Top up the Kie.ai account. Raised behind the first such refusal on `POST /api/generations` (at most one check per ten minutes), or escalates the open `KIE_BALANCE_LOW` episode under its dedupe key; template and workflow steps refused the same way are caught by the next hourly poll as `KIE_BALANCE_LOW`. |
| Kie balance check failing (`KIE_BALANCE_CHECK_FAILING`, degraded; `kie_balance_read_failed`, `kie_balance_alert_delivery_failed` log events) | Three failed checks in a row | Failed reads or alert posts are retried by the next check and keep the alert state. The run never fails for them (a failed run is a backend health issue, and health would then hold every release, this fix included); from the third in a row `/api/ops/backend-alerts` reports `KIE_BALANCE_CHECK_FAILING`, so the watchdog fails. Read `reason`/`httpStatus`/`providerCode` on the event: `provider_error` with `providerCode` 401 means `KIE_AI_API_KEY` was rejected, a 429 (as `httpStatus` or `providerCode`) is Kie's account-wide rate limit, and `timeout` or `network_error` is Kie itself. A failed delivery keeps the raise pending and retries it under the same dedupe key. |
| Canvas run step given up as busy (`workflow_run_step_busy_wait_ended` log event) | Any | The provider, or our own gate in front of it, turned a canvas run step away as busy or unavailable on every try for 30 minutes (`WORKFLOW_RUN_STEP_BUSY_RETRY_WINDOW_MS`), so the worker failed the step under that note, and its run with it, and told the owner when the last try had held credits. Read `errorMessage` on the event: it is what the last refusal said before the public wording replaced it. The provider's words, or our gate's, mean an outage or a rate limit that outlasted the window: check provider status and the admission state. An error of ours that only says "unavailable" (a catalog revision no release has, a release default the release does not list, a pricing selector or duration, a provider model mapping) is read as an outage by the public classifier, and no retry gets past it: fix the release or the code, because every step that meets it waits the 30 minutes and ends the same way. Nothing is left to refund: each try that reached the credit hold returned the credits, and left a failed generation in the creator's library. |
| Canvas run ended on our side (`workflow_run_given_up` log event) | Any | The run's job used its five attempts, or the run passed 24 hours (`pastLifetime`), so the queue ended it. `status` is what it was stored as: `failed`, with a notification to its owner when something of the run was left unfinished, or `succeeded` when all that was outstanding was a render that came in. Read `lastError` on the event, then `last_error` on the run's rows in `workflow_run_step_jobs`, where each failed tick keeps its own. Fix that cause first, because every run that meets it ends the same way. `closedStepIds` are the steps that never ran and were closed as `blocked`. `unlinkedStepIds` are steps whose render was started and charged and still could not be linked (`workflow_run_step_link_refused_at_give_up` names the generation): the render is in the creator's library, and its step says so. Ending a run moves no credits, so return them from `/admin` when the fault was ours. A `workflow_run_adopt_failed` event for the same `runId` on every sweep is a run that cannot be ended yet, because a read or a write it needs is refused: it stays `processing` and each sweep tries again, until it passes 24 hours and is ended with whatever could be done (`workflow_run_given_up_steps_unread`, `workflow_run_given_up_steps_unclosed`). One event is one run. Several within an hour point at a deploy or an outage, not at the runs. |
| Media repair backlog | Repairable assets remain after two hourly repair windows | Check storage read/write access, source URL expiry, FFmpeg/runtime limits, and job locks. |
| `MEDIA_RENDITION_ATTEMPTS_EXHAUSTED` / `MEDIA_PREVIEW_ATTEMPTS_EXHAUSTED` | Rows used all 3 attempts, so the repair sweep skips them and reports "no work" forever | Read `rendition_error` / `preview_error` first — it names the real cause. Fix that, then requeue by clearing the attempt count (see `20260729210000_reset_failed_media_rendition_attempts.sql`). Exhausted video means the feed streams full-size source, so this is an egress cost issue, not only a quality one. |
| `MEDIA_RENDITION_FAILURES` | Renditions failed but retries remain | Usually self-heals within three hourly windows. Watch that it does not escalate to exhausted. |
| `MEDIA_RENDITION_BACKLOG_STALE` | Oldest unresolved rendition older than 6h | Confirm `media-preview-repair` is actually running (not just reporting skipped) and that ffmpeg resolves — `npm run build:verify` gates the bundling failure mode. |
| `ORPHANED_MEDIA_SHELL_POSTS` | Any media/mixed post older than 1 hour with no `post_media` rows | Publishing creates the post private, writes media, then promotes; a failed media write triggers a compensating `posts.delete()` whose own failure is only warned. Read `failed_to_remove_post_after_media_failure` / `failed_to_remove_post_after_source_tool_metadata_failure` logs for the underlying cause. Each row is private with zero media and unreachable by any reader. Before deleting, confirm the matching `failed_to_remove_*` log line exists — a media post from the gallery migration's own release window (2026-06-09) can be a legacy single-asset post rather than a shell. Then delete the `posts` rows — no storage sweep is needed. |
| `SHELL_POST_PROBE_FAILED` | The shell-post probe read could not run | Check grants and policies on `public.posts` and `public.post_media`; the probe reads through a `post_media!left(id)` anti-join and a revoke on either table breaks it. |
| Moderation queue age or volume | Oldest report reaches 4 hours, or 10 reports remain open | Page the staffed moderation role, review the oldest/highest-risk reports first, and follow `docs/moderation-operations.md`. A 24-hour-old report or 25 open reports is degraded. |
| `UPLOAD_RECLAIM_BACKLOG` | Eligible-but-unreclaimed rows reach 24h (warning) or 96h (degraded), 20,000 rows, or the sample cap | Age is measured from when a row became **actionable** (`greatest(expires_at, reclaim_after)`), not from when its signed URL expired — the two are ~46 hours apart for a never-consumed reservation. Four daily runs have to pass before this degrades. **Count the right table with the right job:** this alert reads `upload_byte_reservations` via `get_upload_reclaim_health`, which `reclaimExpiredUploadReservations` drains inside **`operational-data-retention`** — *not* `media-upload-reclaim`, which sweeps `media_upload_intents`. A reclaim job that reports `skipped: no_reclaimable_media_uploads` every night is consistent with this alert firing, and is not evidence the backlog has no consumer. Read the retention run's `expiredUploadReservationFailures` against `expiredUploadReservationsHandled` first: equal non-zero numbers with `expiredUploadObjectsDeleted: 0` mean every claim is being rejected, and `upload_reservation_state_transition_failed` logs carry the database's reason. Reservations stuck in `finalized`/`consumed` with `reclaim_not_before` still NULL have never passed a first claim. |
| `UPLOAD_RECLAIM_WITHHELD` | Any eligible never-consumed staged upload while abandoned reclaim is not effective | Not an incident and never self-clearing: `MEDIA_UPLOAD_RECLAIM_ABANDONED` plus the code-controlled minimum app version deliberately withhold these rows from the sweep, so no run can collect them. The number is the storage cost of leaving the gate closed. Clear it only by completing the rollout in [Staged Upload Reclaim](#staged-upload-reclaim) — never by widening the health query. |
| Missing environment capability | Any item in backend health `environment.missing` | Treat as a release blocker for the affected capability and restore the production variable. |
| Spend anomaly | Daily provider spend exceeds its configured budget | Disable new paid work for the affected provider, preserve reconciliation, and investigate pricing or abuse. |
| Paid generations failing (`FAILED_PAID_GENERATION_SPIKE`, degraded; `FAILED_PAID_GENERATIONS`, warning) | In 24 hours, at least 5 failed paid runs (`BACKEND_BUDGET_FAILED_PAID_GENERATIONS_DEGRADED`) that held at least 100 credits (`BACKEND_BUDGET_FAILED_PAID_GENERATION_CREDITS_DEGRADED`), both; fewer is the warning | Read `error_message` on the failed rows. One model: check it on Kie and hide it if it lasts. Every model: check the Kie balance first. Refusals are not in this count (next row). |
| Models refusing creations (`PROVIDER_REFUSED_GENERATIONS`, warning only) | Any paid run in 24 hours that ended on a content check: a real person, a copyrighted work, the model's own filter, or our prompt gate | Nothing to repair: the runs were refunded. A model that refuses most of its runs is a poor default, so compare refusals by model before the next catalog release. What counts as a refusal is `src/lib/provider-failure-messages.ts`: wording it does not know is counted as a failure, so add the wording there when a refusal shows up under the row above. |

The protected `/api/ops/backend-dashboard`, `/api/ops/backend-health`, `/api/ops/backend-costs`, and `/api/ops/backend-alerts` endpoints are the canonical operational views. Check the dashboard after each release and on every incident. Configure external alert delivery when you want push notifications to a monitored incident channel.

Storage growth in `/api/ops/backend-costs` counts the bytes created in the last 24 hours in every bucket (`src/lib/storage-buckets.ts`), by bucket. `STORAGE_GROWTH_ELEVATED` warns from 1.5 GiB and degrades from 7.5 GiB (`BACKEND_BUDGET_STORAGE_BYTES_WARNING` and `_DEGRADED`): the 1 and 5 GiB the four generated buckets had, scaled by all stored bytes over theirs on 2026-11-04 (709 MB to 466 MB). An environment that sets those variables keeps its own values.

## Production Alert Delivery Wiring

The internal `/api/ops/backend-dashboard` endpoint is the cost-conscious production dashboarding baseline. It aggregates health, costs, and alerts behind the `Authorization: Bearer $OPS_READ_SECRET` guard and must remain private with `Cache-Control: private, no-store`. The ops endpoints continue to accept `CRON_SECRET` for compatibility, but monitors should use `OPS_READ_SECRET` so read-only checks do not share scheduler credentials.

Optionally wire a monitored destination such as Better Stack, PagerDuty, Slack workflow, or another incident channel through `BACKEND_ALERT_DELIVERY_URL`. The `backend-alert-delivery` logical job runs under the existing `/api/cron/backend-jobs` scheduler every 30 minutes (on the :00 and :30 ticks), twice as often as the hourly watchdog (see External Monitoring) polls, so this does not add another Vercel cron invocation. Configured, each run is a full health and cost sweep even when it posts nothing, which is why it is not run on every ten-minute tick. It posts only warning/degraded summaries by default; set `BACKEND_ALERT_DELIVERY_NOTIFY_OK=true` only when the destination needs explicit recovery events. Use `BACKEND_ALERT_DELIVERY_AUTH_HEADER` when the destination requires an authorization header.

Set `BACKEND_ALERT_PUSH_USER_ID` to an account's id to have the alerts on that account's phones, as a push from the app itself, with or without the webhook. It costs nothing and needs no other service. The phones hear only of degraded alerts, in the words the admin console uses, six to a push, each problem at most once in twelve hours (a phone cannot group repeats; the job's own run summary, `phone.toldAt`, keeps the count by the alert's code and what it names, so a second job or model failing is told apart from the first), and of a low or used-up Kie balance once per episode. Every device signed in to that account with notifications allowed gets it, whatever the account's notification settings, and no alert is written to its Alerts. A push that fails is recorded on the run (`phone.error`, `backend_alert_phone_push_failed` log event) and tried again by the next run, and where the last run's summary cannot be read everything is told again; neither fails the run, because a failed run would hold every release. Signing out of the app on every device silences it, so the GitHub watchdog stays the backstop.

A successful job records that the receiver returned a `2xx` HTTP response; it
cannot prove that a person was notified. A rejected response, network loss or
five-second request timeout marks the job failed and releases its lease. The
next scheduled dispatch collects a fresh summary and may send it again. If the
receiver accepted an earlier request but its acknowledgement was lost, delivery
can repeat. Group repeats by `delivery.dedupeKey` (also sent as
`x-magicbooklet-alert-dedupe-key`). There is no exactly-once delivery guarantee
or persistent queue of every transient alert snapshot. A killed worker leaves
a started job record and its lease until expiry; a later dispatcher can then run.

As a secondary check, a monitor may also call `/api/ops/backend-dashboard` or `/api/ops/backend-alerts` with `Authorization: Bearer $OPS_READ_SECRET` after production deployment. Treat non-`2xx` responses as alertable; `503` means the backend is degraded and the response body still contains the normalized dashboard or alert payload.

The endpoint must remain private: expect `Cache-Control: private, no-store`, an `x-request-id`, and no shared-cache hit. Do not expose `OPS_READ_SECRET` or `CRON_SECRET` to browser clients, mobile clients, or public monitor pages.

External alert delivery should route on the stable outbound payload:

- `event`: `backend_alerts`.
- `delivery.severity`: page on `degraded`, notify on `warning`, resolve on explicit `ok` notifications only if enabled.
- `delivery.dedupeKey`: group repeated events without hiding a changed root cause.
- `delivery.summary`: use as the human-readable incident body.
- `delivery.runbookPath`: link responders back to this runbook.
- `delivery.monitorEndpoints`: include the protected follow-up endpoints to inspect.

Use `/api/ops/backend-dashboard` as the primary dashboard feed. Use `/api/ops/backend-health` and `/api/ops/backend-costs` as drill-down panels. Use `/api/ops/backend-alerts` as the paging source because it combines health, cost, spend, provider, scheduler, media, and settlement signals into one normalized contract, plus the alerts that are deliberately not health issues (the Kie credit balance, `GENERATION_OUTPUT_IMPORT_FAILING` and `PAYMENT_CAPTURE_UNMATCHED`).

### Kie credit balance

Kie.ai bills every generation against one prepaid credit balance, and when it runs out Kie refuses every start: the creator is refunded and told the provider is unavailable, which looks like an outage from everywhere else. The `kie-account-balance` job reads the balance (`GET https://api.kie.ai/api/v1/chat/credit`, ten-second timeout, no retries, because Kie rate-limits the whole account) once an hour, on the `/api/cron/backend-jobs` tick at ten past, so it adds no Vercel cron invocation, and tells the destinations that are set, the phones of `BACKEND_ALERT_PUSH_USER_ID` and the webhook: the same `backend_alerts` envelope through `BACKEND_ALERT_DELIVERY_URL`, with the same headers, auth and five-second timeout as the summary above. An open episode is part of `/api/ops/backend-alerts` as a degraded alert, so that endpoint answers 503 and the hourly watchdog fails, which has GitHub mail the owner until the account is topped up; the half-hourly summary push leaves the episode out (the job posts its own events once per episode). It is never a backend health issue, because the release gate requires health to be strictly ok while a low balance waits on a top-up by hand.

- **Once per episode.** An episode opens when a reading falls below `KIE_BALANCE_ALERT_CREDITS` (`KIE_BALANCE_LOW`, `degraded`) and closes when a reading is back at 10% above it, so a refund of a few credits near the line cannot reopen it. Readings in between change nothing, and so does a failed read.
- **Provider refusals.** The first start Kie refuses for insufficient credits on `POST /api/generations` schedules a balance check behind the creator's answer, latched to one check per ten minutes across all instances (`backend_job_locks` row `kie-account-balance:provider-refusal`, left to expire). It opens the episode as `KIE_BALANCE_EXHAUSTED` (`degraded`), or escalates an open `KIE_BALANCE_LOW` one once. Later refusals and polls in the same episode send nothing.
- **De-duplication.** Every event of an episode (raise, escalation, recovery) carries `delivery.dedupeKey` `kie-account-balance:<episode start>`, also sent as `x-magicbooklet-alert-dedupe-key`. Sender-side, the episode state is the job's own run summary in `backend_job_runs`, written onto the run row while the job lock is held, so the poll and a refusal check never both raise one episode.
- **Recovery.** Recorded on the run and logged (`kie_balance_alert_resolved`) always; posted as a `severity: ok` event under the episode's key only when `BACKEND_ALERT_DELIVERY_NOTIFY_OK=true`, the same opt-in as the summary's recovery events.
- **Failures.** A raise that no destination took stays pending and the next check retries it under the same key; one that either took counts as told, so neither hears it twice. No failed read or post fails the run: a failed run is a backend health issue, and the release gate would then refuse every release, the fix included. From the third failed check in a row (about three hours of hourly checks), `/api/ops/backend-alerts` reports `KIE_BALANCE_CHECK_FAILING` (degraded), so the watchdog mails the owner, and the half-hourly push tells the phones. The read itself records no provider dependency event either, since one such event turns backend health to `warning` for an hour.
- **Without a destination.** With `BACKEND_ALERT_DELIVERY_URL` and `BACKEND_ALERT_PUSH_USER_ID` both unset nothing is pushed: the episode is recorded as raised, logged as `kie_balance_alert_raised` (`error`), reported by `/api/ops/backend-alerts` (so the watchdog fails), and shown on the dashboard's `Kie credit balance` panel, which the `/admin` overview renders too. The panel reads the last run summary, never Kie, and is at most `warning`, so the dashboard itself never answers 503 for it.

## External Monitoring

**Standing decision: no third-party monitoring services and no paid platform add-ons.** Observability is built from what the existing GitHub, Vercel, and Supabase plans already provide. The accepted blind spots this leaves are recorded below — they are deliberate, not oversights, and should be revisited if the product starts carrying meaningful revenue.

### 1. Watchdog (repository-controlled; activation must be verified)

The scheduler cannot report its own death: alert generation *and* alert delivery both run inside `/api/cron/backend-jobs`, so a dead cron, broken deploy, or bad `CRON_SECRET` silences the very thing that would report it.

`.github/workflows/backend-alert-watchdog.yml` closes that loop. It is scheduled hourly on GitHub's infrastructure — outside Vercel and outside Supabase — and polls the paging endpoint. GitHub starts scheduled runs late and drops some (most of all at minute 0, where this one was until 2026-12-30), so read it as the backstop, not as the fast channel:

```bash
curl -fsS -m 20 \
  -H "Authorization: Bearer $OPS_READ_SECRET" \
  https://magicbooklet.com/api/ops/backend-alerts
```

A failing run sends GitHub's standard workflow-failure email to the repo owner; that email **is** the alert channel. The workflow fails on: no response (platform or deploy down), `401`/`403` (the secret drifted from production), `503` (the app itself reporting degraded health), or any other non-`200`.

**Operator setup — the watchdog fails until this is done.** Add `OPS_READ_SECRET` under *Settings → Secrets and variables → Actions* with the same value as the Vercel Production variable. Without it the workflow exits with an error so missing configuration cannot appear green. Optionally set a valid HTTPS `PRODUCTION_BASE_URL` repository variable to override the default domain. When rotating `OPS_READ_SECRET`, update the GitHub secret before removing `OPS_READ_SECRET_PREVIOUS` from Vercel. A launch sign-off must link a successful manual watchdog run; the workflow file alone is not evidence that monitoring is active.

Cost: each run bills roughly one GitHub Actions minute on a private repo (hourly ≈ 720/month against the 2,000-minute free allowance, leaving headroom for CI); public repos bill nothing. Adjust the `cron:` expression to trade detection latency against minutes.

### 2. `BACKEND_ALERT_PUSH_USER_ID` and `BACKEND_ALERT_DELIVERY_URL` (optional)

Outbound alert *push* silently no-ops while both are unset: the `backend-alert-delivery` job records a skipped run with `alert_delivery_not_configured`, and the watchdog above is the only channel. That is slow for a balance that can run out within hours of going low, and a watchdog already red for something else says nothing new. `BACKEND_ALERT_PUSH_USER_ID` puts the alerts on the owner's phone through the app ("Production Alert Delivery Wiring" above). If a webhook destination that costs nothing is ever available (a Slack or Discord incoming webhook, for example), set the variable to get faster notification than the hourly poll, and confirm the job reports `succeeded` rather than `skipped` in `/api/ops/backend-dashboard`.

### Accepted blind spots

These are known gaps, consciously left open under the no-third-party, no-paid-add-on decision:

- **Mobile error tracking is the app's own, and covers JS errors only.** Browser and Node runtime
  exceptions are reported through Sentry with production source maps. The app has
  no crash vendor: the JS errors it catches (its root error boundary, its global
  JS error handler, an unhandled rejection) are sent to `POST /api/mobile/client-errors`
  and kept 30 days in `mobile_client_errors`, and nothing alerts on them, so read
  them under System in the admin console (`/admin/system`, "Errors in the app":
  the last 7 days; older reports are in the table alone)
  when looking into an app fault. Review native iOS crashes in App Store
  Connect and Android crashes in Google Play Console. Backend faults are also covered by
  `backend-health` and the watchdog.
- **No log drain.** Vercel function logs expire with the plan's retention, so post-incident reconstruction is limited to that window. When an incident happens, capture the relevant logs *before* they age out. The app emits single-line structured JSON via `backend-logger`, so copying the raw lines out of the Vercel log view preserves everything needed.
- **No PITR until the paid provider add-on is activated.** Supabase scheduled
  physical database backups have a daily RPO; they are not continuous recovery.
- **No independent Storage recovery.** Supabase database backups do not cover
  Storage objects, and the lean launch has no off-platform media backup.
- **A native fix needs a store release.** A JS-only fix ships as an OTA update with `ugc-mobile/scripts/publish-ota.mjs`, to the binaries whose runtime fingerprint `ugc-mobile/ota-targets.json` lists. A fix that touches a native input (a package, a plugin, a patch, the app config) needs a store build and its review; for those the server-side 426 gate is the only fast lever, and it can only push users toward a build that must already be approved.

## Performance Monitoring And Load Budgets

Vercel Speed Insights is the canonical browser real-user monitoring source. Enable Speed Insights for the `ugc-app` Vercel project first, then set `NEXT_PUBLIC_SPEED_INSIGHTS_ENABLED=1` and redeploy. The root layout deliberately injects no monitoring script while that flag is absent, which prevents a failed script request when the paid project feature is disabled. `NEXT_PUBLIC_SPEED_INSIGHTS_SAMPLE_RATE` controls the collection ratio (default `1`). Review production mobile and desktop data separately. The release budgets in `config/performance-budgets.json` use the standard P75 Core Web Vitals thresholds: LCP at most 2.5 seconds, CLS at most 0.1, INP at most 200 milliseconds, FCP at most 1.8 seconds, and TTFB at most 800 milliseconds.

The read-only production load harness measures both TTFB and complete response time, records the Vercel cache status, enforces target-specific P95/P99/error-rate budgets, caps normal edge runs at 300 seconds, concurrency 20, and 50 requests per second, and never exercises mutations, authentication, generation providers, payments, or webhooks. The default rate cap is 25 requests per second. Production access requires an explicit opt-in.

Run a ten-second smoke locally:

```bash
PERF_ALLOW_PRODUCTION=1 npm run perf:load:smoke
```

Run the default 30-second bounded check and retain a machine-readable report:

```bash
PERF_ALLOW_PRODUCTION=1 npm run perf:load -- --output performance-load-results.json
```

The `Production Performance` GitHub workflow runs for 90 seconds at concurrency 4 every Monday and can also be dispatched manually. Any error-rate, minimum-sample, P95, or P99 violation fails the workflow and its job summary identifies the affected route. The full JSON report is retained as an artifact for 30 days. Treat a single failure as an investigation trigger; treat two consecutive failures as a release blocker until the regression or upstream incident is understood.

The same workflow runs three Lighthouse samples for `/`, `/showcase`, and `/marketplace` under both mobile and desktop emulation, applying the network and CPU constraints directly in Chrome so streamed server content is measured from the browser trace. Median LCP, CLS, FCP, server response time, and Total Blocking Time must meet the budgets in `config/performance-budgets.json`; Lighthouse Total Blocking Time is the lab responsiveness proxy because INP requires real-user interaction data. The performance score is an advisory warning, while the individual user-centric metrics are release gates. HTML and JSON reports are retained for 30 days. Run one local production audit with `LHCI_FORM_FACTOR=mobile PERF_LIGHTHOUSE_RUNS=1 npm run perf:lighthouse`.

The scheduled `edge` profile validates the experience users receive through Vercel and application caches. It is not a database saturation test. Reports retain `x-vercel-cache`, `age`, `cache-control`, and `x-matched-path` observations and summarize edge-served (`HIT`, `STALE`, `REVALIDATED`) separately from naturally origin-served (`MISS`, `BYPASS`) latency. This keeps production misses visible without deliberately defeating production caches.

The cache-bypassing `origin` profile is restricted to localhost backed by an isolated non-production dataset. Every remote hostname is rejected, requests do not follow redirects, and the explicit non-production-data acknowledgement is mandatory. It uses only the viewer-neutral recent showcase feed, a unique cache key, a duration of at most 60 seconds, concurrency at most 2, and at most 2 requests per second. Localhost accepts the absent Vercel cache header.

```bash
PERF_ALLOW_ORIGIN_LOAD=1 PERF_ORIGIN_NON_PRODUCTION_DATA=1 \
  PERF_BASE_URL=http://localhost:3000 \
  npm run perf:load -- --profile origin --duration-seconds 30 --concurrency 1 \
  --output performance-load-results.json
```

Use Vercel Speed Insights for field regressions and the scheduled workflow for synthetic latency regressions. Configure Vercel project error/usage alerts and spend management when available on the active plan; the repository-owned workflow remains the plan-independent latency alert.

## Routine Review

- Weekly: provider failures, paid-generation refunds, job health, storage growth, and bandwidth-heavy reads.
- Monthly: unused-index evidence after a representative traffic window, dependency audit, provider pricing, model retirement, and mobile API compatibility.
- Before scaling compute: verify function/database region alignment, query plans, connection strategy, and measured saturation. Do not increase compute as the first response to application-level inefficiency.
