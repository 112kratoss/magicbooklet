---
paths:
  - "**/src/app/admin/**"
  - "**/src/app/api/admin/**"
  - "**/src/lib/admin-*"
---

# Admin console (`/admin`)

Moved unchanged from `AGENTS.md` on 2026-10-18 so it loads only where it applies; the core file keeps a summary and points here.

A browser-only operator console living in the same Next.js app under the
`src/app/admin/(console)/` route group; `/admin/login` sits outside the group so
it renders without the console chrome. Areas: overview (reuses the
`/api/ops/*` collectors), insights, moderation queue, support (the contact form's messages too),
updates and the roadmap, users & credits, generations, posts, templates, revenue, payouts, referrals, operator
activity, system. (`/admin/content` was split into Generations and Posts on 2026-12-25 and redirects
to Posts; the contact queue left System for Support the same day, and its old address follows it.)

- **It is read by the owner, not by a developer** (2026-12-25: "find is there anything that we can
  add to improve our admin panel"). Alerts, jobs and reasons are said in plain words:
  `admin-alert-words.ts` gives every alert code a title, a next step and whose it is (the owner's, a
  developer's, nobody's), and `admin-job-words.ts` names the background jobs. A new alert code or
  job without words fails its test. The alert's own message stays one press away.
- **Overview leads with "Needs you"**: only what is waiting on the operator, most urgent first, each
  row a link to where it is dealt with, if the console has such a place. A new queue that waits for a person gets a row there, and
  a way to say "looked at, nothing to change": without one its row never goes.
- **System** lists the runs that did something. What a job skips with when there was nothing to do is
  `ADMIN_IDLE_SKIP_REASONS` (`admin-job-words.ts`); `runs=all` shows those too, and `runs=failed` the
  failures alone, whole errors and all. `job=` keeps to one job, since a job that fails at every run
  fills the sixty rows that are listed: that is where an alert about a failed run leads, and a job's
  count of the day, with `when=24h`.

- **Lists and filters** (owner, 2026-12-25: "including more filters to the
  users, to see generations, posts and so on"): Users, Generations, Posts and
  Operator activity keep their filters in the address, so a filtered list can
  be bookmarked, linked and gone Back to; the number cards and the failure
  reasons are links into them. `FilterBar.tsx` is the one form, a plain GET
  that works before the page has hydrated, and `admin-filter-params.ts` reads
  the address back: a value the page does not offer is no filter, never an
  error. Users is `admin_list_users` (one read for the list, its filters, its
  counts and its order), and refuses a filter it does not know;
  `admin_search_users` stays for the build that was live before it. Generations and Posts are PostgREST reads
  (`admin-generations-service.ts`, `admin-posts-service.ts`) through
  `runPagedQuery`, whose page past the end lands on the first. Free text goes
  into a PostgREST filter only through `admin-postgrest-text.ts`.
- **Insights** (`/admin/insights`, `admin-insights-service.ts`) is the last 7, 30 or 90 days against
  the same stretch before. The counting is SQL (`admin_insights`, `admin_new_account_steps`,
  `admin_model_usage`, `admin_feature_usage`): over people, never over ids. The period is the filters'
  own rolling window, so a figure and the list it links to agree; days are India's, so the first and
  the last are days in part and drawn lighter. "Active" leans on `app_opened`, recorded only since
  December 2026, so it is compared with an earlier stretch only when that one was recorded whole.
- **Our own accounts** are the ones an operator marks under Actions on a person's page
  (`admin_own_accounts`, `POST /api/admin/users/own`) and the official account, which always is.
  A mark belongs to the person: a guest's holds for the account it signs in to, and taking it off that
  account clears both. Insights leaves ours out unless asked (`ours=1`), Generations, Posts and Revenue can
  (`whose=others`), and Users lists either side (`state=own`, `state=others`). `admin_list_own_accounts` says who they are;
  a function that counts joins to it, and `admin_is_own`, a column of `posts` and `generations` to
  PostgREST, is for a list's filter, since it costs a lookup for each row.
- **What counts as an order for money** is `admin_money_orders`: Revenue's rules, once, for the
  functions that need them. A checkout opened and left is `unpaid`, money given back is `returned`:
  not a sale, and not "never paid" either. An order for credits and an app purchase outlive their
  buyer's account (a recipe's or an asset's order does not), so a count over people keeps the ones
  that name nobody. `show=web` and `show=app` on Revenue are what Insights counts as checkouts and
  as app purchases.
- **One person is several ids.** What a guest made keeps the guest's `user_id`
  after it signs in, so a person's page (tabs: Overview, Generations, Posts,
  Credits & purchases, Actions) counts and lists over `memberIds`, never the
  account's id alone. Every form that changes the account is under Actions.
- **What is not on show stays covered** (owner, 2026-12-25). On show means
  everyone can see it now, uncovered: a post that is public, visible to
  moderation, not archived and not sensitive, and a creation that such a post
  holds, as its own or as one of several. Anything else is listed by what
  happened to it, a link-only post and one flagged for review included. The page gets its stored
  blur and no address, and its words are neither sent nor matched by a search.
  A post's title is the one exception: it is printed and found while the
  creator keeps the post public, one moderation holds included, and covered
  otherwise (`readTitle`), because a private creation's post is titled with the
  opening of its prompt. Opening one goes through `POST /api/admin/media/open`,
  which writes who looked at whose to `admin_media_views` first and hands
  nothing over when that write fails. The table is append-only, to the server
  as well. Operator activity pages through the looks under "Private media
  opened", and lists them only there.
- **The rule itself is SQL**, `admin_on_show` over a row of `posts` or of
  `generations`, so PostgREST reads it as a column of either: `on_show:admin_on_show`
  in a select, `admin_on_show.is.true` in a filter (after the words it goes
  with, since it costs a lookup for each row it is asked of). Never read
  `generations.is_public` for this: it stays true while a post is flagged, and
  is never true for a creation that only a post of several shows. A new page
  that shows someone's work takes its pictures from `admin-media-service.ts`,
  and a new column of theirs asks `isOnShow` first.
- **Failures** are grouped by model and reason. `admin_failure_reason` writes
  `[n]` for a number and `[id]` for an id so that one fault is one row; the
  groups are counted by it and a group's link lists by it, so the two agree.
  In the address `0` stands for "none was recorded", of a reason or a model.
- **Search** (⌘K, or the button at the top) finds people, posts and generations
  from any page through `POST /api/admin/search`; it is counted by
  `admin-console-read` in `backend-rate-limit.ts`, with the opener.
- Times are printed in India time by `AdminUi.tsx` (`formatTimestamp`,
  `DateCell`), never by the server's or the browser's own zone.
- What an action did is said through `useAdminNotice()` in the console's corner
  notice, not in the row: a decided report leaves the queue, and a line in it
  that says "ACTION STILL REQUIRED" left with it. Every form that sends an action
  calls `say(null)` as it begins, which takes a finished answer away
  (`admin-notice.test.tsx` finds the forms). One that says "STILL REQUIRED" or
  "STILL ON SHOW" stays until it is closed, until another action changes the
  same post or creation (`about`; a dismissed report changes neither), or until
  later actions have done all it asks: it names the posts or the creation in
  `waitsFor`, and an action names what it took down or restored in `dealtWith`.
  Name nothing in `waitsFor` when it also asks for work outside the console.

- **Support** (`/admin/support`, owner 2026-11-21: "first do a simple version";
  2026-11-22: "make the functionalities close to whatsapp as much as
  possible"): each account's one conversation with support, which it opens
  from Help & support in the app or `/support` on the web. The inbox is a chat
  app's list (unread count, the latest message with its ticks, "typing…"),
  read again every 15 s while visible; the ones waiting on a reply
  (`support_conversations.awaiting_reply`; the menu counts them with the contact
  messages nobody has handled) come first, oldest first. The thread is the web's shared `SupportChat` as support
  (`GET /api/admin/support?conversationId=`, read again every 3 to 20 s while
  visible): a reply goes through `send_support_message` and tells the account
  with a `support_reply` alert that opens `/support`; `POST /api/admin/support`
  also takes `read`, `typing`, `edit` (support's own message, 15 minutes),
  `delete` (for everyone, 48 hours) and `react`, each through its function in
  `src/lib/support-conversations.ts`. A reply may carry a photo (owner,
  2026-11-22: "Yes, build photos"): sent as multipart form data (`photo`, with
  the text as its caption), shrunk first in the browser to 2560 px and under
  4 MB, the host's request cap (`shrink-console-photo.ts`); the server
  re-encodes it as the account's are and keeps it under the account's folder
  of `support_attachments`, so it goes with the account. The list says
  "📷 Photo" for a photo without a caption (`last_message_has_photo`).
  Resolving is a switch; the account writing again reopens it. A resolve
  names the time of the account's latest message the operator was shown
  (`seenLastUserMessageAt`), and one that came in since refuses it with 409
  CONVERSATION_CHANGED, so a new question is never resolved away unread
  (#900's review). The lists page by offset with their true totals (a page
  past the end lands on the first), an ended console session or a thread
  that could not be read says so above the chat, and support deleting or
  editing a reply takes away or rewords the account's alert about it. The web's
  `/contact` form stays for visitors without an account.

- **Updates** (`/admin/updates`, owner 2026-11-26: Help & Support's three tabs,
  Chat · Updates · Roadmap; plan `docs/plans/help-support-updates-roadmap-plan-2026-11-26.md`):
  `GET`/`POST /api/admin/support-hub` (`admin-support-hub-route-adapter-service.ts`,
  `admin-support-hub-service.ts`). Publishing an update makes a public text post of
  the official account (the profile holding the reserved handle `magicbooklet`;
  none, and publishing refuses) through the composer's own create
  (`createOwnerPostForRoute`, the path an agent's text post takes), then marks it
  with `set_support_update` (`posts.support_update_kind`, announcement or shipped;
  a post that cannot be marked is archived again). The console names the post's
  id for the update being written, the same on every try, so a retry (a lost
  answer, a draft the composer could not make public) never posts it twice; a
  try that was taken down answers `DRAFT_TAKEN_DOWN` and the console starts a
  new post. The operator chooses who hears: Quiet (the dot only) or Alert (an
  in-app alert to every registered, active account). There is no push (#939's
  review, 2026-11-27): a push of news needs an opt-in of its own under App Store
  guideline 4.5.4, which the app does not ask for. An announced update's alerts
  go out behind the response, `support_update_alert_batch` a batch at a time,
  each account once by the alert's dedupe key; the run stops at 40 s, pauses
  while the update is down, and "Continue sending" resumes it. An update's
  comments can be turned off (`posts.comments_locked`; the trigger on
  `post_comments` and the comment service refuse a new one, 403
  `COMMENTS_LOCKED`; edits stay). Take down, Put back up and Edit go through the
  owner's own post services (`archiveOwnerPostForRoute`,
  `restoreOwnerPostForRoute`, `updateOwnerPostForRoute`), so the cached feeds
  and the post page every alert opens follow at once, and an update keeps a
  post's limits (100-character title, 2,000-character text). The roadmap's
  items are kept here (Exploring, Building; ordered by hand; archived to leave
  it); "Mark shipped" names the published update that announced the item, and
  `ship_support_roadmap_item` alerts everyone who reacted, in the app, once.

- **Templates** (`/admin/templates`, owner 2026-12-31: "a toggle in the admin panel . if turned off
  it should disappear from the app"): one switch for each of the studio's templates (Anime Studio, In
  the Hood, Manga to anime), through `POST /api/admin/templates` into `studio_template_switches` (no
  row means on). Off, it leaves Templates on the website and in both apps, and a new run is refused
  with the pause's code, `ANIME_STUDIO_DISABLED`, which every installed app reads. A run already
  started goes on, and its page still opens it. The website's ready-made pages are drawn again at
  once. The apps read `studioTemplates` in `GET /api/presets` when Templates opens and keep the last
  answer (a request with no token takes the edge's copy, up to six minutes old); their cards ship with the app, so a new template still needs an update to arrive, and can be
  switched off before it does. One-tap templates pushed with `npm run ops:presets` and creators' own
  are not here: each has a status of its own.

- **Auth is a single master operator**, not per-person accounts: `ADMIN_USERNAME`
  plus a scrypt `ADMIN_PASSWORD_HASH`, an HMAC session cookie signed with
  `ADMIN_SESSION_SECRET`, and `ADMIN_REVIEWER_USER_ID` — which **must be a real
  `auth.users` id** because moderation writes it to `reviewed_by`, a foreign key.
  Missing or malformed values fail closed. Mint them with `npm run admin:credentials`.
- `ADMIN_PASSWORD_HASH` is dot-delimited base64url, **never** the conventional
  `$`-delimited MCF form — Next.js loads `.env` through dotenv-expand, which
  would read `$16384`/`$<salt>` as variable references and silently corrupt it.
- **Two gates, deliberately.** `src/proxy.ts` rejects unauthenticated `/admin` and
  `/api/admin` traffic at the edge (Web Crypto only — `admin-password.ts` uses
  `node:crypto` and must never be imported there), and every page and route
  re-checks via `admin-auth.ts`. Middleware is convenience; the route check is
  the boundary.
- Identity resolution is isolated in `admin-identity.ts` so adding per-person
  admin accounts later changes that module, not the console.
- Moderation actions reuse `moderation-ops.ts`, so the console and
  `npm run ops:moderation` share one transactional take-down path.
- Credit adjustments go through `apply_admin_credit_adjustment` (idempotency
  key, row lock, mandatory reason) with the balance policy in
  `admin-credit-adjustment-service.ts`: goodwill → promotional, refund →
  purchased, clawback → negative promotional. Reversing a real payment stays
  with `reconcile_credit_purchase_adjustment`, not the console.
- Referral decisions (`/admin/referrals`: block or unblock one referral's
  rewards, switch an inviter's link off or on) go through
  `set_referral_attribution_reward_state` and `set_referral_code_enabled`, which
  write the append-only `referral_review_events` trail in the same transaction
  (mandatory reason, reviewer from the session). The abuse guard writes its own
  blocks there as `source = 'system'`, and never overwrites an operator's
  decision. Keeping the guard's block is a decision too ("Keep blocked": the same
  block, now the operator's), which takes it off "Needs you". A blocked referral writes no purchase event, so an unblock is paid
  by the hourly reconciliation, not by the console. Taking back credits already
  paid is a credit adjustment. The runbook's "The abuse guard and the
  operator's controls" has the rules.
- Creator partners (owner, 2026-12-16: "I approve in admin"): "Creator
  partner" under Actions on a registered account's page (`/admin/users/[userId]`) makes it
  earn 20% of its friends' top-ups instead of the program's 5%, or ends that,
  through `POST /api/admin/users/referral-partner` and
  `set_referral_partner_rate` (mandatory reason, reviewer from the session, a
  repeat answers `unchanged`). The form sends only yes or no; the rate is
  `CREATOR_PARTNER_INVITER_REWARD_BPS` in `admin-referral-partner-service.ts`.
  Decisions are appended to `referral_partner_rates`, which settlement reads
  as of the moment the friend paid. The runbook's "Creator partners" has the
  rules.
- Revenue reporting must exclude `transactions.mobile_product_id IS NOT NULL`:
  a mobile IAP writes **both** a `transactions` row and a
  `mobile_store_transactions` row (linked by `source_record_id`), so counting
  `transactions` wholesale double-counts every mobile purchase.
- An app purchase shows what the store charged, in the buyer's currency
  (`store_reported_price`, `store_reported_currency`), with the buyer's country
  (`store_country_code`), read by `readAdminStoreCharge` in `admin-store-charge.ts`
  on Revenue and on a person's page (owner, 2026-12-27). `amount_subunits` there
  is the catalog's INR list price, never what was paid: it is the fallback, and
  says "our list price". The RevenueCat webhook writes all three through
  `record_mobile_store_charge` after every settlement, whoever settled it, and
  only where they are missing.
- A purchase made in Apple's or Google's own test environment (App Review,
  TestFlight, Play internal testing) settles as `app_store` or `play_store` and
  is marked `mobile_store_transactions.is_test` from RevenueCat's `is_sandbox`,
  wherever it settles (the app's sync, a restore, the webhook). Revenue, the
  Overview's paid orders and `admin_money_orders` (Insights, "paid" on Users)
  leave out those and what the store charged nothing for; a person's page still
  lists them and says which are tests. Rows from before 2026-12-27 are unmarked
  until they are filled in.
- **Credits people hold against the balance at Kie** (Overview, "Credits";
  owner, 2026-12-27: "so that i would know shold i recharge or no"): the total
  is `profiles.credits` of everyone, guests included, from
  `admin_credit_totals`; the Kie side is the `kie-account-balance` job's last
  hourly reading, never a live read. A model's price here is Kie's own, so the
  two compare one for one. The badge says "Recharge Kie" when Kie holds less
  than people active in the last 30 days do (active as the Users list's "last
  active" counts it), or when the low-balance alert is open
  (`admin-credit-cover.ts`): many credits sit with people who are gone, so
  holding Kie to all of them would always say to recharge. Our own accounts
  count, since their runs are paid from the same balance. No reading is said,
  never shown as 0, and one older than 2.5 hours never says there is enough.
