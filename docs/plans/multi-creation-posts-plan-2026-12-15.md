# Multi-creation posts: plan

Status (2026-12-15): plan only. Nothing is built. This plan replaces a first draft that had a comparison view. The owner cut the scope the same day: "there is no need of a comparison view or anything just having the the creations altogether is fine enogh right . we ddont want to make it complicated". The decisions that are the owner's to make are listed at the end, each with a recommendation. Everything else has been decided here, and the reason is given beside it.

Status (2026-12-22): the hold of 2026-12-17 is lifted. The owner answered decisions 1, 2 and 4 (a creation may be on several posts; the recipe may be paid; no bar to keep it) and asked for one thing above the rest: "the design the ui ux should be great thats the one im going for". Sections 1 to 6, 8, 11 and the PR sequence are rewritten for those answers.

Status (2026-12-22, later): the owner said "build it i will check in local how it is". The server and the web screens are written on branch `feat/multi-creation-posts` (unverified in a browser at that point). The build differs from sections 1 to 4 and 6 below in four ways, each simpler than the plan:
- **Storage.** A group post holds its own copies of its creations' files, as an uploaded gallery does, in place of the creation's shared public derivative. The gallery's previews, renditions, public copies and deletion then serve it as they are, and the creation's `is_public`, its own post and its derivative are never touched. No `creationShownPublicly`, no gallery-RPC guard, no `remove_post_creation_item`.
- **Gate.** A creation of a group post is reached only by naming that post, as a link-only post is. "No post named: any public post answers" is not built.
- **Recipe.** Free only for now. A creation's post offers Free and Paid today, never No recipe, so a group post will offer those two once Paid is built.
- **A deleted creation** leaves the post its copy of the media, without the label and Remix, as a single creation's post keeps its copy.

The record, with what is checked and what is not, is the workspace's `archive/multi-creation-posts-2026-12-22/README.md`.

Status (2026-12-22, evening): the server, the web screens and the app screens are built and were run for real on a local database, in a browser and on the iPhone simulator (publish, edit, Remix as the owner and as a second account). Still open from this plan: a paid recipe on such a post, the agents' `publish_post` with `generation_ids`, the web reel's Remix per creation, reorder and remove in the editor, an E2E spec, and the app's Android check and OTA.

Status (2026-12-23): the fresh-context max review of PR 1156 reported 15 findings; each is fixed on the branch, and the PR's description lists them with what was answered and not changed. Three things here differ from the text below. The Story is the post's text (`body`, 2,000 characters), not its description, and both composers carry the mature switch. A second migration, `20261222192119`, adds `generations.remix_source_post_id`: the run records the post it was started through, so a finished remix is counted, announced and credited on the post of several and not on the creation's own post (decision 4 said so; the first build did not do it). And "paid stays paid" is held in both orders: a creation's own post is refused a paid recipe while a post of several holds the creation. One question is the owner's before a merge: a post keeps its own copy of up to five outputs with no byte accounting, and the same creations can be posted again at no credit cost.

Moderation, after the second and third reviews (2026-12-23): an operator's removal of a creation hides every post that holds it, the creation's own and each post of several, whatever its state, and the creation's restore brings those posts back (`hidePostsShowingRemovedCreation`, `restorePostsHiddenForCreation`; the runbook's "Removing a creation, and the posts that hold it"). A post hidden that way is no ruling on its other creations. A post going on show is asked about its creations on every creator path: the create, the single publish, an edit that names a wider visibility, and a restore from the archive.

## What it is

A **multi-creation post** holds 2 to 5 of a creator's own finished creations. Pictures and clips can be mixed, in any order. A creation may also be posted on its own, and sit in more than one of these posts (owner, 2026-12-22).

- **Where it shows:** the gallery viewer the app and web already have, on the web post page, the feed cards, and the app's reel and details.
- **Each item is labelled** with its model, its settings and what it cost: "Kling 4.0 · 16:9 · 1080P · 143 credits".
- **Each item has its own "Remix with this model".**
- **Made with** lists Magic Booklet and every model the items used.
- **The recipe** holds each item's prompt. It is Free, Paid or off, the three choices of any creation post; Paid is one price for every item (owner, 2026-12-22).
- **An agent can publish one:** `publish_post` takes `generation_ids`.

There is no comparison view, no synced playback, no slider, no vote and no "same prompt" rule. The items are simply posted together.

The first content already exists: the spider-verse look test of 2026-12-14 (owner decision 3). Its record, with the creation ids, stays in the workspace-level `archive/spider-verse-look-test-2026-12-14/README.md`, because this repository is public.

## What the design rests on (as of main, 2026-12-15)

- **Galleries already mix pictures and clips.** So mixing is allowed.
  - Each `post_media` row has its own `media_kind` (`image` or `video`), from migration `20260609094006`.
  - The web composer's picker takes `image/*,video/*`.
  - `ShowcaseMediaCarousel.tsx` plays a clip on its own page.
  - The app's reel handles "the cover may be an image while a later page of the same post is a video" (`hasImmersiveAudibleMedia` in `ugc-mobile/lib/immersive-preview-view-model.ts`).
  - Both feed cards already page through a post's items: the web `FeedPostCard` renders `ShowcaseMediaCarousel`, and the app's `home-feed-card.tsx` is given every `mediaItems`.
  - A post's `category` is its cover's kind (`resolveCategory` from item 0). A post with a picture first and clips after is filed under Images in Explore's filter, exactly as an uploaded mixed gallery is today.
- **Galleries hold up to 5 items** (`MAX_POST_MEDIA_ITEMS`). The uploaded-gallery replace RPCs accept only a post whose `generation_id IS NULL`.
- **A creation post already has a `post_media` row.** `ensureGenerationPostCoverMedia` (`src/lib/generation-post-media.ts`) gives it one cover row, pointing at the creation's public derivative under `showcase/<generationId>/`. That row feeds every media pipeline: previews, feed renditions, teasers, the repair sweeps, public copies and NSFW revocations.
- **A creation has one post.** `posts.generation_id` links them. `.eq('generation_id', …).maybeSingle()` appears in 13 files of `src/lib/`, the remix gate among them (`remix-access.ts`, and `source-generation.ts`'s `loadLinkOnlyPostId`).
- **Made with is stored as rows,** one per tool and model (`replacePostSourceTools`). For a creation post the rows come from `buildGenerationPostSourceTools` (`src/lib/generation-post-source-tools.ts`). A post can hold several rows, and both composers show a creation post's rows locked.
- **Publish checks** (`showcase-publish-service.ts`, `loadOwnedGeneration`):
  - ownership by `isOwnOrLinkedAccountId`, so a creation made under a guest identity later linked to the account counts;
  - `status = 'succeeded'`;
  - template and preset results are recipe-locked.
- **Settings line:** `buildPublicGenerationSetup` builds "9:16 · 1K · JPG", shared with the app through `ugc-mobile/lib/generation-setup/`.
- **Cost:** `generations.cost` is what a run cost.
- **Owner rules kept:**
  - Made with is the app plus the model, built by the server (2026-11-01).
  - A remix opens on the original's model whatever the balance (2026-11-02).
  - Creation posts carry a free recipe by default, with the exact prompt in it (2026-11-05).
  - A link-only post is on no list and is reached by its id (2026-12-02).

## Decisions

### 1. Data model: one column on `post_media`, no new table

- **The new column.** Add `post_media.generation_id uuid null references generations(id)`.
  - A multi-creation post has one row per item, in `sort_order` 0 to 4.
  - Each row's `storage_path` points at that item's public derivative, exactly as a creation post's cover row does today.
- **A creation can be on several posts** (owner decision 1, 2026-12-22: "i think its fine to have both"). `post_media(generation_id)` gets a plain partial index for the lookups, and a unique index on `(post_id, generation_id)` so a creation sits in one post once. Its own post, `posts.generation_id`, stays at most one.
- **No posts column.** `posts.generation_id IS NULL` plus at least one item row with a `generation_id` is enough to tell such a post apart from the other two kinds:
  - an uploaded gallery has `posts.generation_id` null and item rows without one;
  - a single creation post has `posts.generation_id` set.

  Every path that needs to know already has what it needs:
  - The read paths load the post's media rows anyway: the feed, the post page, the owner's reads, search thumbnails and `agent-post-read.ts`.
  - The write paths can afford one indexed `exists`: the gallery RPCs, the update service, the delete service and moderation.

  A posts column would be a second record of the same fact, to keep in step. The fact gets one name in each language: a SQL function `post_has_creation_items(p_post_id)` and a TypeScript helper `isMultiCreationPost(mediaRows)`.
- **Grants.** The new column gets the same column grants as the columns next to it. pgTAP asserts that.
- **The gallery-RPC guard.** The uploaded-gallery replace and reorder RPCs also refuse a post with creation items. Without it, the composer of an installed app could treat such a post as an uploaded gallery, because its `posts.generation_id` is null, and swap out its media.
- **Item removal.** One RPC, `remove_post_creation_item(p_post_id, p_post_media_id)`, removes an item and archives the post when it was the last one (section 6).

**Why `post_media` rather than a link table:** every media pipeline already keys on `post_media` rows. Installed apps already draw those rows as a gallery (section 10). A link table would have to repeat each of those joins.

### 2. Publishing: the composer's create takes creations

`POST /api/posts`, the composer's create, gains a third source: `generationIds`, 2 to 5 ids. The other two are uploads and words alone. The creation checks and the derivative work live in a new service, `src/lib/multi-creation-post-service.ts`, which `post-creation-submission-service.ts` calls in place of its upload handling.

This is not a new route because a multi-creation post *is* a gallery post. This route already makes gallery posts and owns the post rules:
- the `Idempotency-Key` and `post_create_claims`, so a retried publish answers the post already made;
- the title rules;
- visibility;
- the recipe authoring.

The agents' upload posts already go through it. One create path means one set of post rules. It also needs no new entry in `route-identity-policy.ts` and none in the CORS operations list.

The service refuses the publish, with a stable code, unless every item passes these checks:

1. **Count.** There are 2 to 5 distinct ids (`CREATION_ITEMS_COUNT`). One creation goes through the ordinary single publish.
2. **The creator's own.** `isOwnOrLinkedAccountId(caller, generation.user_id)` holds, as on the single path (`CREATION_ITEM_NOT_FOUND`). A creation that is not the caller's answers not-found, so nobody can probe which creations exist.
3. **Finished.**
   - `status = 'succeeded'`, not refunded, and the stored output present (`CREATION_ITEM_NOT_FINISHED`).
   - A run that a safety check blocked and refunded is refused here. The spider-verse image round had two of those.
4. **Live.**
   - Not archived and not removed by an operator (`CREATION_ITEM_NOT_AVAILABLE`).
   - Not a template or one-tap preset result (`CREATION_ITEM_RECIPE_LOCKED`), because those are never remixed.
5. **Paid stays paid.**
   - A version of someone's paid recipe (`remix_recipe_mode` paid) goes only in a post whose own recipe is Paid, the rule `paidTermsCloseRemix` holds a single post to (`CREATION_ITEM_NEEDS_PAID_RECIPE`).
   - A creation that sells its recipe on another of its posts (a live paid recipe there) goes only in a post whose recipe is Paid too (same code, naming that post). Otherwise the free post would hand out the prompt the other one sells.
   - The same check runs the other way when a post's recipe is switched to Paid: no creation on it may sit on a post that gives its prompt away (`CREATION_FREE_ELSEWHERE`, naming that post).
   - Not a remix of another creator's post (`CREATION_ITEM_REMIX_OF_OTHERS`), because the remix credit line is one per post. A remix of the creator's own creation is fine.
6. **Posted elsewhere is fine** (owner decision 1). A creation may already be on its own post or in other posts, and nothing here refuses it for that.

The items may be any mix of pictures and clips, in the order the creator chose.

When every item passes, one transaction (an RPC, as the single path's `publishGenerationPostWithResourceBundleAtomically` is one) does the following:
- **Writes the post** with `generation_id` null. Its `category` is item 0's kind, as for any gallery.
- **Writes one `post_media` row per item.** It carries `generation_id`, `media_kind` and the item's preview size, and points at a derivative made by the same `createGenerationShowcaseDerivative` the single path uses. The derivatives are made before the transaction and left pending for the sweeps, as `ensureGenerationPostCoverMedia` leaves them.
- **Sets `generations.is_public` per item:** true on a public post and false for an NSFW item, as the single path does. A link-only or private post leaves the flag as it is, because another public post may still show the creation. One helper, `creationShownPublicly(generationId)`, answers "does any public, live post show this creation" for every path that used to reset the flag.
- **Writes Made with:** a Magic Booklet row for each distinct model, in item order, from `buildGenerationPostSourceTools` per item. Duplicates are dropped. Tools sent in the request are ignored, as on any creation post.
- **Writes the recipe** (section 3).

The rest of the post's life:
- **Title.** The composer suggests the models in order ("Kling 4.0, Seedance 2 Fast and Kling 3.0"). The placeholder-title rule of `ugc-mobile/lib/post-publish-policy/` and the recipe title minimum apply.
- **Editing.**
  - Title, body and visibility are edited through the existing update route.
  - A visibility change runs the per-item derivative and `is_public` work through the new service, where the single path re-runs its publish.
  - Made with stays locked, as `GENERATION_DERIVED_FIELDS` keeps a creation post's.
  - Items cannot be added or reordered after publishing; a different set is a new post. The one item change allowed is removing one (section 6).

### 3. What each item shows, and what stays locked

| Shown to everyone, nothing to unlock | Behind the post's recipe (Free: one tap. Paid: one unlock) |
|---|---|
| The model's display name, from the catalog projection, so a rename follows | Each item's exact prompt, as a locked "Exact generation prompt" item titled by its model. Equal prompts are kept once, titled with every model that used it |
| The settings line (`buildPublicGenerationSetup`, unchanged) | Reference media, under the same `share_input_media_for_remix` and creation-recipe rules as a single creation |
| Credits the run cost: "143 credits" from `generations.cost`, what it cost then, not today's quote | Remix with this model, for each item |
| Made with: Magic Booklet and every model | |

The recipe (owner decision 2, 2026-12-22: "why not have both ?"):
- **Free, Paid or No recipe,** the three cards of any creation post (`RecipeAccessCards.tsx`). It starts on Free, with references on and remixes allowed.
- **Paid is one price for the whole post.** One unlock opens every item's prompt and every item's Remix. The price rules are the single post's (whole tokens, 10 or more in steps of 10), and so are the listing rules, the preview text and the money line.
- **The gate is the single post's.** A published recipe gates each item's Remix at its unlock. A post with no recipe shows the prompt of the item in view under the post, as a single post does.
- **It is read through `hydrateBundleRows`** like any other, and nothing is added to its field allowlist. Paid ships in a PR of its own (PR 4), so the paywall change gets its own review.

### 4. Remix with this model

Each item has **Remix with this model**, which reads **Recreate with this model** on the creator's own post. It opens that item's creator page (`/create-image`, `/create-video` or `/create-motion`, and the app's route) with `remix=<item creation>&remixPost=<post>`. The remix opens on the item's model and settings whatever the balance, and a short balance gets Top up (owner rule, 2026-11-02). The item is an ordinary creation, so the create pages need no change.

**The gate change (PR 3).**
- A creation can be on several posts, so the gate asks about **the post the viewer came from**. A new helper, `loadPostsShowingCreation(admin, generationId)` in `src/lib/creation-post.ts`, answers the creation's own post and every post that holds it as an item, read through the `post_media.generation_id` index.
- `resolveRemixAccess` (`remix-access.ts`):
  - **A post is named** (`requestedPostId`, or a start's `sourcePostId`): it must be one of those posts, and every check runs against it alone. Both clients already send `remixPost`.
  - **No post is named** (a reuse, or the purchase path of `generation-reference-copy-import.ts`): the checks run against each public post in turn, the creation's own first. The first that allows answers. Failing that, `unlock_required` if one asked for an unlock, and otherwise not found. A link-only post is still reached only by its id or a purchase.
- `loadLinkOnlyPostId` (`source-generation.ts`) reads the same helper. Each of the other 13 readers is audited, and the ones that mean "the creation's own post" stay as they are.
- For the post chosen, nothing changes:
  - visibility, archived state and review status are read from the post;
  - `paidTermsCloseRemix` is asked of that post's recipe, so a paid post asks for its unlock;
  - the remix credit lands on that post through `remix_parent_post_id`.
- **Why answering from any public post is safe:** check 5 of section 2 keeps a prompt that is sold on one post from being free on another, so no post opens what another one locks.
- Per-item remix counts need no column: they are the remixes whose `source_generation_id` is the item and whose `remix_parent_post_id` is the post.

**Which item a Remix button means.** The button on the feed card's action row and the reel's rail acts on the **item on screen**. The gallery already knows which page is in view. Where only the cover shows (a grid tile), it is item 0. No chooser sheet is needed.

### 5. Layouts: the existing gallery, with a label per item

This follows `docs/design/design-web.md` and `design-mobile.md`:
- shared tokens and Lucide icons;
- the public CSS sheet (`globals.css`) for the post page and the feed;
- 44pt touch areas;
- the theme hook in the app, with the reel staying dark.

**The idea** (owner, 2026-12-22: "the design the ui ux should be great thats the one im going for"): one control names the creations. It is the pager, the label and the Remix target at once, so a viewer never has to work out which creation a button means.

| Surface | What it shows |
|---|---|
| **Web post page** (`ShowcaseMediaCarousel.tsx`) | The **creation rail** takes the place of the plain thumbnail strip: one cell per item with its thumbnail, its model name and its kind, the item in view ringed in coral. Under it, one line for the item in view (the Made With tile, the model, the settings line, the credits) and the page's primary button, which names its target: **Remix with Kling 4.0**. Arrow keys move along the rail. The byline's Made with names every model |
| **Web feed card** (`FeedPostCard`) | The carousel and its dots as today, plus a chip on the media, "Kling 4.0 1/3", that follows the page in view. The action row's Remix acts on that page |
| **App home card** (`home-feed-card.tsx`) | The same as the web card |
| **App reel** (`viewer.tsx`, `reel-chrome.tsx`) | A label line above the caption for the page in view, "Kling 4.0 · 9:16 · 1080P · 143 credits", on the reel's dark chrome; the rail's Remix acts on that page |
| **App details** (swipe-left page and the wide-window panel) | One block per item: model, settings line, credits and Remix with this model. The prompt and recipe follow as today |
| **Grid tiles** (Explore, profile, search, Studio) | Unchanged: item 0 with the gallery count, as for any gallery |
| **Recipe panel** | One locked prompt per item, titled by its model, the item in view open. A paid one reads "Unlock all 3" with its price |

**How it should feel.** This is checked on phones, with recordings of each motion, before any screen is called done:
- The media follows the finger, and the rail's ring slides to the new cell (`--ui-duration-base` on `--ui-ease-standard`).
- The item line and the chip crossfade in `--ui-duration-fast`. Figures are tabular and the Remix button keeps one width, so nothing shifts when the name changes.
- The app gives a light selection haptic on each page change.
- A clip plays on its own page and stops when it leaves. A picture never shows a play mark.
- Reduced motion turns each of these into an instant change.

A mock of the post page, the home card, the reel and the Studio selection was shown to the owner in the session of 2026-12-22. It is not kept in the repository.

The label is built by one rule in the shared module (section 7), so both clients write it the same way. Screen readers hear it as "Kling 4.0, 16 by 9, 1080p, 143 credits".

**Making one.**
- On the web, in Studio (`/creations`), **Select** starts a selection. Each tap numbers the creation 1, 2, 3 in the order chosen, with a pop, and a bar rises from the bottom with the chosen thumbnails, "3 selected · up to 5" and **Post together**. Under two it reads "Select 2 to 5 creations".
- In the app, the library's selection does the same.
- The composer opens with the items as a strip of cards in that order: thumbnail, number, model, settings line and credits. Dragging a card reorders, and ✕ takes one out while two remain. The title is suggested from the models.
- The selection dims creations the server would refuse (still running, failed, a template result) and says why on hover or a long press. A creation already posted stays selectable (owner decision 1). The server stays the authority.

### 6. Moderation and deletion

- **The whole post.** Reporting, holding or removing it works as for any post (`review_status`, `ops:moderation`).
- **One item, by an operator.** A new `ops:moderation -- remove-item <postMediaId>` command, read-only unless `--confirm` is given, as the other actions are. It does three things:
  - removes the creation's row from every post that holds it, through `remove_post_creation_item`;
  - retires its public derivative under the rule `removeGenerationShowcaseDerivative` applies: only that creation's own prefix, never its private files;
  - sets the creation's `moderation_removed_at`, as removing a creation does today.
- **The creator deletes or archives a creation that is an item.** `generation-delete-service.ts` and the archive path take it out of every post that holds it. The confirmation says so first: "This creation is in 2 posts. Deleting it takes it out of them."
- **The creator removes an item** with the post's ⋯ menu, while two or more remain.
- **When the last item goes,** the post is archived in the same transaction and leaves every list. Its page tells the creator "This post has no creations left". One remaining item is fine: a post of one creation still reads as a post.
- **NSFW.** The post is mature when any item is. An NSFW item's `is_public` stays false, as on a single post, so the remix gate already refuses it publicly.
- **Deleting the post** takes its item rows away. An item's public derivative under `showcase/<generationId>/` is shared by every post that shows the creation, so it is retired, and `is_public` reset, only when `creationShownPublicly` says no other public post shows it. The same holds when a single creation post is deleted or made private while a group post still shows its creation: `showcase-publish-service.ts` and `post-update-service.ts` ask the helper before they call `removeGenerationShowcaseDerivative`. Nothing here touches a creation or its private files. PR 2 tests each of these.
- **Account deletion** removes the posts as it does today.

### 7. Contracts and the shared module

**New shared module `ugc-mobile/lib/multi-creation-post-policy/`.** It has a self-contained `tsconfig.json`, no React Native, Expo or Node imports, and both clients import it by relative path. It holds:
- `MULTI_CREATION_MIN_ITEMS = 2` and `MULTI_CREATION_MAX_ITEMS = 5`, with a web test holding the maximum equal to `MAX_POST_MEDIA_ITEMS`;
- `creationItemLabel(model, setup, cost)`, which returns the visible line and the spoken line;
- which creations a selection may take, on the facts the library has;
- the words:
  - "Remix with this model" and "Recreate with this model";
  - "Post together" and "Select 2 to 5 creations";
  - "This post has no creations left";
  - the composer's message for each code in section 2.

**`contracts/mobile-api-v1.json`:**
- `createPost` gains `generationIds`;
- the post read and the feed item gain the `creations` block: `{ items: [{ itemId, mediaIndex, generationId, model, modelLabel, setup, costCredits }] }`;
- one fixture of a mixed post (a picture and two clips), imported by both `src/__tests__` and `ugc-mobile/__tests__`.

**No other contract file changes.** There is no new route, so neither the operations list nor the route policy changes. `postFormat` keeps its three values on the wire, and a post is a multi-creation post when it carries `creations`.

### 8. MCP

- **`publish_post`** gains `generation_ids`: 2 to 5 creations, any mix of pictures and clips.
  - It is mutually exclusive with `generation_id`, `uploads`, and the title-and-body text post.
  - A title is required.
  - It goes through the same create, so the agent gets the codes of section 2.
  - It counts as one post toward `AGENT_PUBLISH_RATE_LIMIT`.
  - It writes one `agent_tool_calls` row.
  - `resource_price_tokens` prices the post's recipe, one price for every item, under the rules `publish_post` already holds a creation's recipe to: passed as given, never computed, with the person's yes. It is refused until PR 4 is live.
- **Both surfaces:** it is on `/api/mcp` and on the posting-only `/api/mcp/posts`. Publishing spends nothing.
- **`get_post`** lists each item's creation, model and credits.
- **`list_creations`** already marks a creation `posted`, and an item counts.
- **Docs and plugin:** `/developers/mcp/posting` and the post skill in `plugins/magicbooklet/` get a paragraph each, kept in step by `mcp-distribution-manifests.test.ts`. The plugin mirror's `push --confirm` stays on the owner's word.

### 9. Search

- **No search change is needed.**
  - Made with is stored as one row per model (section 2). So a `madeWith=model:<key>` filter already matches the post when any item used that model.
  - The text match covers the title and body.
  - The thumbnail is item 0.
  - An open is logged as `post`.
- **Embedding:** the `embed-post` edge function embeds the post's text with its cover, as for any gallery.

### 10. Installed apps (0.2.0 and 0.2.1)

Installed apps get the post as an ordinary gallery, with no change and no OTA: `postFormat: 'media'`, `media[]` of the item rows, and a null `generation_id`. Mixed pictures and clips already play there. They show no labels and no Remix, because a post with no creation offers none, and they ignore the new `creations` field.

Two things protect them, both in PR 2:
- the gallery-RPC guard of section 1;
- a mobile vitest case feeding the mixed fixture through the shipped feed view-model.

### 11. Usage report

**Dropped** (owner decision 4, 2026-12-22: "no need to wait we can have this feature"). The report existed to decide whether to keep the feature, and that is decided. What follows stays only as a note of where the numbers are.

There are no client events and no new tables: the data is already in the database.

| Question | Source |
|---|---|
| Multi-creation posts published, by surface (web, app, agent) | `posts` with `post_has_creation_items`; `agent_tool_calls` for the agent |
| Distinct creators who published one, excluding guests and the accounts passed with `--exclude` (the owner's seeding accounts, named on the command line, never in the repo) | `posts.user_id` with `profiles.is_anonymous` |
| Remixes started from an item, and how many were completed and posted | `generations.source_generation_id` plus `remix_parent_post_id` |
| Views, saves and comments per post, against the median of single creation posts published in the same window | the existing counters |

The report is one read-only service-role CLI: `npm run ops:multi-creation-usage -- --since <YYYY-MM-DD>` (`scripts/ops/multi-creation-usage.ts`), modelled on `ops:launch-funnel`. Running it against production is a production read, so it runs on the owner's word.

## PR sequence

Every PR follows the same process:
- the local gate (`.agents/skills/local-checks/scripts/run.sh`);
- one fresh-context `/code-review` at the level shown;
- a merge only on the owner's named word.

The app half reaches phones only by an OTA, published on the owner's word for that update. Nothing here is native, so no store build is needed. No paid run is needed: local fixtures cover the code, and the spider-verse creations already exist.

| # | PR | Review |
|---|---|---|
| 1 | Schema: `post_media.generation_id`, its two indexes, `post_has_creation_items`, the gallery-RPC guard, `remove_post_creation_item` | max (migration) |
| 2 | Create and read, Free and No recipe: `POST /api/posts` `generationIds`, the checks, the shared derivative and `creationShownPublicly`, Made with, the recipe, the `creations` block, one-item moderation and deletion, contracts, the shared module | max (credits-adjacent recipe authoring, > 300 lines) |
| 3 | Remix gate: `loadPostsShowingCreation`, the post named or any public post | max (remix gate beside the paywall) |
| 4 | Paid recipe on these posts: one price for every item, check 5 both ways, one unlock opening every item | max (paywall) |
| 5 | Web: the creation rail, the item line, Remix naming its model, the feed chip, Studio's Post together and the composer's strip | high, or max past 300 lines |
| 6 | App: the same on phones, the reel's label line, the library's Post together; then the OTA | high, or max past 300 lines |
| 7 | MCP: `publish_post` `generation_ids` and its price, `get_post`, docs and plugin skill | high |

What each PR proves, and how it is checked:

1. **Schema.**
   - **Proves:** a creation sits in one post once and may sit in several posts; the gallery RPCs refuse a post with creation items; removing the last item archives the post.
   - **Checked by:**
     - `db reset --local`, or the Homebrew Postgres check when Docker is down;
     - a pgTAP file covering those rules and the new column's grants;
     - `multi-creation-posts-migration.test.ts`.
   - Nothing reads the column yet, so it ships safely alone.
2. **Create and read.**
   - **Proves:**
     - every refusal in section 2: a linked guest identity's creation is accepted, and so is one already posted; unfinished, refunded, template, preset and someone else's remix are refused, and so is a version of a paid recipe while the post is not Paid;
     - a creation shown by two public posts keeps its public file and its `is_public` when one of them is deleted or made private, and loses them with the last;
     - a mixed post publishes in the chosen order;
     - Made with lists every model once;
     - the recipe holds each prompt;
     - a retry answers the same post;
     - one-item removal, deletion and archiving behave as in section 6;
     - deleting the post leaves every creation and its private files;
     - installed apps get a gallery.
   - **Checked by:** vitest on the service and the create; the contract fixture tests in both suites; the mobile vitest fallback case; a Playwright spec drawing the mixed fixture on today's post page.
3. **Remix gate.**
   - **Proves:**
     - an item of a public post is remixable, and its credit lands on the post it was remixed from, whichever of the creation's posts that is;
     - with no post named, any public post that shows the creation answers, its own first;
     - a link-only post's item needs the post's id;
     - an archived or held post refuses;
     - every single-post case is unchanged.
   - **Checked by:** vitest on `remix-access.ts` and `source-generation.ts`, with the existing gate tests (`link-only-purchase-access-guard.test.ts` among them) passing as they are.
4. **Paid recipe.**
   - **Proves:**
     - one price is taken once and opens every item's prompt and Remix;
     - someone who has not bought it gets `unlock_required` on every item;
     - a creation sold on one post cannot be published free on another, and a post cannot turn Paid while one of its creations is free elsewhere;
     - a buyer keeps what they got when the post is deleted or an item is removed, as on a single post.
   - **Checked by:** vitest on the publish, the update and the gate, with the existing paywall tests passing as they are; pgTAP for anything the purchase RPCs gain.
5. **Web.**
   - **Proves:**
     - the rail, the item line and the chip follow the page in view;
     - Remix names and opens the item's model;
     - Post together publishes from Studio, in the order chosen.
   - **Checked by:** Playwright specs under the E2E auth bypass, screenshots at desktop and phone widths, and a recording of paging through a mixed post and of the Studio selection.
6. **App.**
   - **Proves:** the same on phones, including a clip page after a picture cover.
   - **Checked by:**
     - mobile vitest on the label and selection rules, and the typecheck;
     - the S24 first, if the owner is not using it, then the iPhone simulator and the real iPhone in one batch, with recordings;
     - `publish-ota.mjs` dry run, `--publish` on the owner's word, and the footers read on both phones.
7. **MCP.**
   - **Proves:**
     - `generation_ids` publishes on both surfaces with the section 2 codes;
     - `resource_price_tokens` prices the whole post;
     - the audit row is written;
     - `get_post` lists the items.
   - **Checked by:** vitest on the tool and its schema; `mcp-distribution-manifests.test.ts`; the first live publish being the spider-verse posts, on the owner's word.

**Order:**
- PRs 1 → 2 → 3 come first, so the gate is live before any screen offers Remix on an item.
- Then 4, so the composer's Paid card has a server behind it.
- Then 5 and 6, which can run side by side since they touch different files.
- Then 7.

Create accepts `generationIds` from PR 2 with no screen sending it, which is harmless, so no feature flag is needed.

## Owner decisions

Decisions 1, 2 and 4 were answered on 2026-12-22. Decision 3 is still open.

1. **May a creation that is already posted on its own also be an item of a multi-creation post?**
   - **Owner, 2026-12-22: yes.** "i think its fine to have both".
   - **What it takes:** the gate asks about the post the viewer came from (section 4); the public file is shared between posts and counted (section 6); check 5 of section 2 keeps a prompt sold on one post from being free on another.
   - **Known side effect:** the same creation can appear twice in a feed, alone and in a group. Left as it is.
2. **Paid recipes on multi-creation posts?**
   - **Owner, 2026-12-22: both.** "why not have both ?". Free, Paid or No recipe, as on any creation post; Paid is one price for every item (section 3).
   - **What it takes:** PR 4, a paywall change with a max review of its own.
3. **The spider-verse rounds as the first multi-creation posts?**
   - **Recommendation: yes,** once PRs 1 to 5 are live, as three public posts from your account, one per round:
     - the image models on one prompt;
     - the restyle round;
     - the three video models.
   - **What goes in:** only the creations that succeeded. Any already posted alone stay out, under decision 1.
   - **Cost:** none, because the creations already exist.
4. **The bar for keeping it:**
   - **Owner, 2026-12-22: no bar.** "no need to wait we can have this feature". The feature stays, and the usage report (section 11, once PR 7) is dropped.

## Out of scope (later, only if the numbers ask)

- Items made by other creators, or remixes of other creators' posts. These need a remix credit per item.
- Adding or reordering items after publishing.
- Mixing uploaded media with creations in one post.
