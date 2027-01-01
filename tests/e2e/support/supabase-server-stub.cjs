// The Supabase reads the E2E dev server answers itself, so that a spec can draw a page whose
// server render reads its data.
//
// The E2E run points the app at a placeholder project, https://example.supabase.co
// (playwright.config.ts), a host with no DNS record: every read the server makes fails,
// and a page that reads its data on the server draws its error state. The creator page,
// /creators/<name>, reads its creator in getCreatorProfileSummary (src/lib/creator-profile.ts).
// Playwright's page.route answers only the browser's requests. So the dev server loads this file
// (through dev-server.cjs, which playwright.config.ts preloads), where it wraps fetch: a request that matches
// one of READS below is answered here, before anything leaves the process, and every other
// request goes on as before. A page no spec draws through this file fails offline as it did.
//
// The data is one creator, owned by the E2E user (`workflow-user`, src/lib/e2e-auth.ts), who has
// published nothing: the profiles row in fixtures/creator-profile.json, which the specs read too. And
// two post pages': a text post with a free recipe, by a creator of its own
// (fixtures/post-with-recipe.json), and an image post made from a creation, with no recipe, by
// another creator of its own (fixtures/creation-post.json), and an image post made from a creation
// whose free recipe brings its Remix, by a third creator (fixtures/creation-post-free-recipe.json),
// and one whose paid recipe locks its Remix at the recipe's price, by a fourth
// (fixtures/creation-post-paid-recipe.json), and a picture made elsewhere whose free recipe does not
// include the post's Remix, by a fifth (fixtures/upload-post-recipe-without-remix.json), and another
// of theirs whose recipe's stored remix switch is on (fixtures/upload-post-recipe-remix-switch-on.json).
// And one post editor's: an image post of
// the E2E user's with one picture and no recipe (fixtures/post-composer-saved-twice.json). And
// Pricing's referral terms: no active program, which Pricing drew from the failed read too. And
// the one-tap templates /templates lists: none. And the switches of the studio's templates: none touched,
// so every one is on. And a one-tap
// template's page, /templates/e2e-one-tap (fixtures/one-tap-template.json). And
// /api/search/suggest's two calls (its rate limit, by its scope, and its read, for one query:
// fixtures/search-suggestions.json), a route and not a page. And /api/search/starter's two
// (its rate limit, by its scope, and its read for a visitor: fixtures/search-starter.json). And
// POST /api/search/opened's three (its rate limit, by its scope: allowed, but for one network
// address that has had its share; the day's visitor key; the insert of the opened result). And the
// E2E user's recipe sales page, /marketplace/sell: two free recipes on text posts of theirs
// (fixtures/seller-recipes.json), with no unlock orders and no deleted posts. And Explore's Recent
// lane for one tool of its own (/showcase?sort=recent&tool=e2e-explore-reel): three pictures by a
// creator of their own (fixtures/explore-reel.json), and the same lane for another tool
// (/showcase?sort=recent&tool=e2e-explore-load-more): thirty pictures, more than two pages
// (fixtures/explore-load-more.json, the rows built below). And the storefront, /marketplace: its first
// page, four free recipes on picture posts by a creator of their own and a fifth the page reads to
// know there are more (fixtures/marketplace-recipes.json). Both read the source tools catalog,
// answered with no rows (below), which they draw as the app's own list. And the E2E user's
// mature-content setting, on, which their profile's Mature content row draws (below). And the
// "Make this" shelf's pins, which the image, video and motion creators draw as "Start from a post"
// and the signed-out Home as its shelf: three pictures made in the app by a creator of their own
// (fixtures/creator-start-posts.json), with what a signed-in viewer's shelf reads of the E2E user
// (none of them hidden, reported or blocked), and no posts trending this week, so the pins are
// the whole shelf. And a second creator page, /creators/e2e-recipe-page-creator:
// four pictures made elsewhere by a creator of their own, three with a recipe, two free and one paid
// (fixtures/creator-page-recipes.json), which creator-page-own-recipe-chips.spec.ts draws for that
// creator, another reader and a visitor.
// And a post shared by link with a paid recipe, by a creator of its own
// (fixtures/link-only-post-paid-recipe.json), whose page offers the unlock. And a creator page longer
// than its first page, /creators/e2e-long-page-creator: thirty pictures made elsewhere by a creator of
// their own (fixtures/creator-page-long.json, the rows built below), which
// back-keeps-loaded-lists.spec.ts loads more of, leaves and comes Back to.
// And a project's page: fourteen pictures under a final cut, by a creator of their own
// (fixtures/project-post.json, its shots and their creations built below), which project.spec.ts draws,
// and the editor of a private one of the E2E user's own, four pictures under a final cut.
// A page added here brings each of its reads, matched by method, path and the filters that name
// its own rows: a whole table answered with no rows would change what every other page draws.
//
//   E2E_SUPABASE_STUB_LOG=<file>  appends one line per request to the host, answered or passed on.
'use strict';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { appendFileSync } = require('node:fs');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { createHash } = require('node:crypto');

// eslint-disable-next-line @typescript-eslint/no-require-imports
const creator = require('../fixtures/creator-profile.json');
// A text post with a free recipe, by a creator of its own (not the E2E user, whose profile row the
// other pages read): the post page, /showcase/<id>, reads it in getPublicPostDetail
// (src/lib/public-posts.ts) and its recipe in getPostResourceBundleDetailByPostId.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const recipePost = require('../fixtures/post-with-recipe.json');
// An image post the E2E user owns, with one picture and no recipe: the post editor,
// /post/<id>/edit, reads it in getOwnerPostDetail (src/lib/owner-posts.ts).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ownPost = require('../fixtures/post-composer-saved-twice.json');
// An image post made from a creation, with no recipe, by a creator of its own: its post page reads
// the post, its picture, its creator, its recipe (none) and its creation, whose settings the page
// shows under Made with (getPublicPostDetail, src/lib/public-posts.ts).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const creationPost = require('../fixtures/creation-post.json');
// The same kind of post shared by link ("Anyone with the link", stored `unlisted`), by a creator of
// its own: its post page reads what a public one's does, and, since its Remix is open, the remix
// gate's paid-terms rule (isPostRemixClosedByPaidTerms: its recipe, none, and its creation's terms).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const linkOnlyPost = require('../fixtures/link-only-post.json');
// Another post shared by link, by a creator of its own, with a paid recipe (decision D5, 2026-12-04):
// its recipe is on offer from the link, so its page reads the recipe as a public post's does, its
// post through the one read that takes a post shared by link (readPostOnShowByLink), and its Remix
// is locked at the recipe's price.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const linkOnlyRecipePost = require('../fixtures/link-only-post-paid-recipe.json');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const oneTapTemplate = require('../fixtures/one-tap-template.json');
// An image post made from a creation, with a published free recipe that comes with its Remix, by a
// creator of its own: the post page draws "Remix · Free" for a viewer who has not taken the recipe.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const freeRemixPost = require('../fixtures/creation-post-free-recipe.json');
// The same kind of post with a paid recipe, which locks its Remix at the recipe's price, by a creator
// of its own: post-page-signed-in-rail.spec.ts draws it for that creator and for another reader.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const paidRecipePost = require('../fixtures/creation-post-paid-recipe.json');
// A picture made elsewhere (no creation), whose free recipe holds a reference picture and does not
// include the post's Remix (`allow_remix` off): with no creation there is nothing to remix, and nobody
// is offered a Remix, its creator included. post-page-signed-in-rail.spec.ts draws it for that
// creator and for another reader.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const uploadRecipePost = require('../fixtures/upload-post-recipe-without-remix.json');
// Another picture of that creator's made elsewhere, its free recipe a reference picture with its
// stored remix switch on, which no read takes for a Remix since 2026-11-17 (the owner: "Yes, hide
// it"). post-page-no-remix-without-creation.spec.ts draws both for a visitor, a reader who has the
// recipe and their creator. Its creator's reads are the one above's.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const uploadRecipeSwitchOnPost = require('../fixtures/upload-post-recipe-remix-switch-on.json');
// A third picture of that creator's made elsewhere, whose free recipe holds a remix link: the
// address on the platform that made it, which is the post's Remix (owner, 2026-12-24).
// post-page-platform-remix.spec.ts draws it for a visitor, a reader who has the recipe and its
// creator. Its creator's reads are the first one's.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const uploadRecipeRemixLinkPost = require('../fixtures/upload-post-recipe-remix-link.json');
// The E2E user's two free recipes, each on a text post of theirs: the older one unlocked five times,
// the newer one never. Recipe sales, /marketplace/sell, reads them in
// getSellerPostResourceBundleDashboard (src/lib/post-resource-bundles-server.ts).
// eslint-disable-next-line @typescript-eslint/no-require-imports
const sellerRecipes = require('../fixtures/seller-recipes.json');
// What search_suggestions answers for one query, so that search-typeahead.spec.ts can send a
// request through the real proxy and the real /api/search/suggest and read the headers of its 200.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const searchSuggestions = require('../fixtures/search-suggestions.json');
// What search_starter answers a visitor, so that search-starter.spec.ts can send a request through
// the real proxy and the real /api/search/starter and read the headers of its 200.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const searchStarter = require('../fixtures/search-starter.json');
// Explore's Recent lane for one tool of its own, three pictures by a creator of their own: the grid,
// its reel and the way back to the grid (explore-reel-open.spec.ts). The lane is the one address
// whose posts read names the fixture (`source_tool_slug`), so no other page's read is answered.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const exploreReel = require('../fixtures/explore-reel.json');
// Explore's Recent lane for another tool of its own: thirty pictures by a creator of their own,
// more than two pages, so the grid loads more as it is scrolled (explore-load-more-steady.spec.ts).
// The fixture names the lane; its rows are built here, in the shape of explore-reel.json's.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const exploreLoadMore = require('../fixtures/explore-load-more.json');
const exploreLoadMorePosts = Array.from({ length: exploreLoadMore.postCount }, (_, index) => {
  const number = String(index + 1).padStart(2, '0');
  return {
    id: `${exploreLoadMore.postIdPrefix}${number}`,
    user_id: exploreLoadMore.creator.id,
    generation_id: null,
    visibility: 'public',
    output_url: null,
    showcase_asset_path: null,
    prompt: `A picture for the load-more lane, number ${number}.`,
    title: `${exploreLoadMore.titlePrefix}${number}`,
    body: '',
    category: 'image',
    creation_mode: null,
    post_format: 'media',
    save_count: 0,
    remix_count: 0,
    comment_count: 0,
    // Newest first, as the Recent lane orders them.
    created_at: new Date(Date.UTC(2026, 10, 3, 10, 0, 0) - index * 60_000).toISOString(),
    source_kind: 'external',
    source_tool: 'E2E Explore Load More',
    source_tool_slug: exploreLoadMore.toolSlug,
    review_status: 'visible',
    remixes_allowed: true,
    remix_parent_post_id: null,
    remix_parent_user_id: null,
    remix_origin_user_id: null,
    is_nsfw: false,
    archived_at: null,
  };
});
const exploreLoadMoreMedia = exploreLoadMorePosts.map((post, index) => {
  const number = String(index + 1).padStart(2, '0');
  const path = `${exploreLoadMore.creator.id}/load-more-${number}`;
  return {
    id: `e2e-load-more-cover-${number}`,
    post_id: post.id,
    storage_path: `${path}.png`,
    external_url: null,
    media_kind: 'image',
    content_type: 'image/png',
    original_name: `load-more-${number}.png`,
    width: 1080,
    height: 1350,
    duration_seconds: null,
    sort_order: 0,
    posts: { user_id: exploreLoadMore.creator.id },
    media_key: 'media-1',
    preview_storage_path: `${path}.preview.e2e10ad0.webp`,
    preview_thumbhash: null,
    preview_status: 'ready',
    preview_attempt_count: 1,
    preview_error: null,
    preview_generated_at: post.created_at,
    rendition_storage_path: null,
    rendition_status: 'skipped',
    rendition_attempt_count: 0,
    rendition_error: null,
    rendition_generated_at: null,
    rendition_bytes: null,
    teaser_storage_path: null,
    teaser_bytes: null,
    teaser_generated_at: null,
    teaser_error: null,
    source_unavailable_at: null,
    display_storage_path: `${path}.display.e2e10ad0.webp`,
  };
});
// The storefront's first page, newest first: four free recipes on picture posts and the fifth that
// says more follow, by one creator. /marketplace reads them in getMarketplaceResourceList
// (src/lib/post-resource-bundles-server.ts); marketplace-keeps-place.spec.ts draws it, and
// recipe-labels-viewer.spec.ts for its seller and a visitor.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const marketplaceRecipes = require('../fixtures/marketplace-recipes.json');
// The "Make this" shelf's pinned posts (HOME_SHELF_PINS, src/lib/home-shelf-lineup.ts, which
// e2e-smoke-readiness.test.ts holds the fixture's list to): three of the five answer, pictures made
// in the app by a creator of their own, each a creation on Nano Banana 2 whose remix is open to
// everyone. The creators read them as "Start from a post" (loadCreatorStartPosts), and Home as its
// shelf. Offline the read failed after supabase-js's three retries (1 + 2 + 4 s), and a creator
// page's document stayed open for those seven seconds on every navigation (2026-11-17);
// creator-arrival-steady.spec.ts draws the posts and their pictures.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const startPosts = require('../fixtures/creator-start-posts.json');
// A creator page with recipes on it: four pictures made elsewhere (no creation, so no creation is
// read), three of them with a published recipe, by a creator who is not the E2E user. The page
// reads its creator by handle, the posts and the totals, then hydrates the posts as a feed does
// (src/lib/creator-profile.ts, resolvePostRowsToFeedItems); creator-page-own-recipe-chips.spec.ts
// draws it for its creator, another reader and a visitor, and recipe-labels-viewer.spec.ts for a
// reader who has one of its recipes.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const recipePage = require('../fixtures/creator-page-recipes.json');
// In the order the page asks for them: its recipes' posts as its read lists the recipes, newest
// first, and the posts' covers as that read answers (the fixture's posts are in the same order).
const sellerPostIds = `in.(${sellerRecipes.bundles.map((bundle) => bundle.post_id).join(',')})`;
const sellerBundleIds = `in.(${sellerRecipes.bundles.map((bundle) => bundle.id).join(',')})`;
// The lane's posts as the hydration names them, in the order its read answered them.
const exploreReelPostIds = `in.(${exploreReel.posts.map(({ id }) => id).join(',')})`;
const exploreLoadMorePostIds = `in.(${exploreLoadMorePosts.map(({ id }) => id).join(',')})`;
const marketplacePostIds = `in.(${marketplaceRecipes.posts.map((post) => post.id).join(',')})`;
const marketplaceBundleIds = `in.(${marketplaceRecipes.bundles.map((bundle) => bundle.id).join(',')})`;
// The shelf reads its pins in their order, then hydrates the posts its read answered, in theirs.
const startPostPinIds = `in.(${startPosts.pinnedPostIds.join(',')})`;
const startPostIds = `in.(${startPosts.posts.map(({ id }) => id).join(',')})`;
const startPostGenerationIds = `in.(${startPosts.generations.map(({ id }) => id).join(',')})`;
// The creator page's posts, newest first, as its read answers them and the hydration names them.
const recipePagePostIds = `in.(${recipePage.posts.map(({ id }) => id).join(',')})`;

// A creator page longer than its first page: thirty pictures made elsewhere, newest first. The page
// asks for its first page and one more (fetchCreatorPostRows), keeps the first 24 and hydrates
// those, so its later reads name those 24; the browser asks for the rest itself, which the spec
// answers. The fixture names the creator; its rows are built here, in creator-page-recipes.json's shape.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const longPage = require('../fixtures/creator-page-long.json');
const longPagePosts = Array.from({ length: longPage.postCount }, (_, index) => {
  const number = String(index + 1).padStart(2, '0');
  return {
    id: `${longPage.postIdPrefix}${number}`,
    user_id: longPage.creator.id,
    generation_id: null,
    visibility: 'public',
    output_url: null,
    showcase_asset_path: null,
    prompt: `A picture for the long creator page, number ${number}.`,
    title: `${longPage.titlePrefix}${number}`,
    body: '',
    category: 'image',
    creation_mode: null,
    post_format: 'media',
    save_count: 0,
    remix_count: 0,
    comment_count: 0,
    created_at: new Date(Date.UTC(2026, 11, 1, 10, 0, 0) - index * 60_000).toISOString(),
    source_kind: 'external',
    source_tool: longPage.toolLabel,
    source_tool_slug: longPage.toolSlug,
    review_status: 'visible',
    remixes_allowed: true,
    remix_parent_post_id: null,
    remix_parent_user_id: null,
    remix_origin_user_id: null,
    is_nsfw: false,
    archived_at: null,
  };
});
const longPageFirstPage = longPagePosts.slice(0, longPage.pageSize);
const longPageFirstPageIds = `in.(${longPageFirstPage.map(({ id }) => id).join(',')})`;
const longPageMedia = longPageFirstPage.map((post, index) => {
  const number = String(index + 1).padStart(2, '0');
  const path = `${longPage.creator.id}/long-${number}`;
  return {
    id: `e2e-long-page-cover-${number}`,
    post_id: post.id,
    storage_path: `${path}.png`,
    external_url: null,
    media_kind: 'image',
    content_type: 'image/png',
    original_name: `long-${number}.png`,
    width: 1080,
    height: 1350,
    duration_seconds: null,
    sort_order: 0,
    posts: { user_id: longPage.creator.id },
    media_key: 'media-1',
    preview_storage_path: `${path}.preview.e2e5a9e0.webp`,
    preview_thumbhash: null,
    preview_status: 'ready',
    preview_attempt_count: 1,
    preview_error: null,
    preview_generated_at: post.created_at,
    rendition_storage_path: null,
    rendition_status: 'skipped',
    rendition_attempt_count: 0,
    rendition_error: null,
    rendition_generated_at: null,
    rendition_bytes: null,
    teaser_storage_path: null,
    teaser_bytes: null,
    teaser_generated_at: null,
    teaser_error: null,
    source_unavailable_at: null,
    display_storage_path: null,
  };
});
const longPageStats = {
  publicCreations: longPage.postCount,
  totalSaves: 0,
  totalRemixes: 0,
  unlocks: 0,
  totalUnlockSales: 0,
  toolsUsed: [{ slug: longPage.toolSlug, label: longPage.toolLabel, count: longPage.postCount }],
};

// Two requests of the app's own authorization server, as its consent page reads them for the E2E
// user (loadAgentConsent, src/lib/agent-oauth-server-service.ts): one for the full MCP server from
// a client that returns to a program on the person's computer, one for the posting server from a
// hosted client. oauth-consent.spec.ts draws both.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const consentRequests = require('../fixtures/oauth-consent-requests.json');

const HOST = 'example.supabase.co';

// A visitor is counted by its hashed network address (hashFeedIdentity, src/lib/showcase-feed-identity.ts,
// with the salt the E2E server runs on). search-open-log.spec.ts sends one request as this address
// (x-vercel-forwarded-for), which the limit below refuses: the route's 429 shows its 204s were counted.
const SEARCH_OPENED_LIMITED_ADDRESS = '203.0.113.77';
const feedIdentitySalt = process.env.FEED_ANALYTICS_SALT || process.env.SUPABASE_SERVICE_ROLE_KEY || 'local-feed-identity-only';
const searchOpenedLimitedKey = createHash('sha256')
  .update(`${feedIdentitySalt}:network:${SEARCH_OPENED_LIMITED_ADDRESS}`)
  .digest('hex');

function json(body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });
}

// A project: a post whose media rows are its final cut and the shots it was made of, each naming
// its creation, by a creator of its own. Its post page reads it whole, the creations' models and
// settings too (loadPostMediaItemsMap, src/lib/post-media.ts), and its recipe, one prompt a shot.
// The fixture holds what is the project's own; the rows are built here.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const project = require('../fixtures/project-post.json');
const projectShots = Array.from({ length: project.shotCount }, (_, index) => {
  const number = String(index + 1).padStart(2, '0');
  return { number, generationId: `e2ef9201-0000-4000-8000-0000000001${number}`, title: project.shotTitles[index + 1] ?? null };
});
const projectMediaRow = (overrides) => ({
  external_url: null,
  media_kind: 'image',
  content_type: 'image/png',
  original_name: null,
  width: 1280,
  height: 720,
  duration_seconds: null,
  preview_storage_path: null,
  preview_thumbhash: null,
  preview_status: 'pending',
  preview_attempt_count: 0,
  preview_error: null,
  preview_generated_at: null,
  rendition_storage_path: null,
  rendition_status: 'skipped',
  rendition_attempt_count: 0,
  rendition_error: null,
  rendition_generated_at: null,
  rendition_bytes: null,
  teaser_storage_path: null,
  teaser_bytes: null,
  teaser_generated_at: null,
  teaser_error: null,
  source_unavailable_at: null,
  display_storage_path: null,
  generation_id: null,
  shot_title: null,
  ...overrides,
});
/** A project's rows: its final cut (`<name>-cut`), then its shots (`<name>-shot-01` and on). */
const projectRows = (name, post, shots) => {
  const owned = { post_id: post.id, posts: { user_id: post.user_id } };
  return [
    projectMediaRow({ ...owned, id: `${name}-cut`, media_key: 'final-cut', project_role: 'final_cut', sort_order: 0, storage_path: `${post.user_id}/cut.png` }),
    ...shots.map(({ number, generationId, title }, index) => projectMediaRow({
      ...owned,
      id: `${name}-shot-${number}`,
      media_key: `creation-${number}`,
      project_role: 'shot',
      sort_order: index + 1,
      generation_id: generationId,
      shot_title: title,
      storage_path: `${post.user_id}/shot-${number}.png`,
    })),
  ];
};
// What a read's other filters leave of such rows, as the Data API answers: one that asks for too few
// of them, or too many, draws what it would really draw.
const rowsAsked = (rows, params) => {
  const kept = rows.filter((row) => [...params].every(([column, value]) => (
    value.startsWith('lt.') ? row[column] < Number(value.slice(3))
      : value.startsWith('eq.') ? String(row[column]) === value.slice(3)
        : value !== 'not.is.null' || row[column] !== null
  )));
  return json(kept, { 'content-range': kept.length > 0 ? `0-${kept.length - 1}/${kept.length}` : '*/0' });
};
const projectMedia = projectRows('e2e-project', project.post, projectShots);
const ownProjectPost = { ...project.post, ...project.own.post };
const ownProjectShots = projectShots.slice(0, project.own.shotCount);
const ownProject = { post: ownProjectPost, media: projectRows('e2e-own', ownProjectPost, ownProjectShots) };
const projectGenerations = projectShots.map(({ generationId }) => ({
  id: generationId,
  model: 'nano-banana-2',
  cost: 8,
  creation_mode: null,
  archived_at: null,
  moderation_removed_at: null,
  template_run_id: null,
  template_run_step_id: null,
  preset_version_id: null,
}));
const projectBundle = {
  ...project.bundle,
  resource_items: projectShots.map(({ number, title }, index) => ({
    id: `prompt-${number}`,
    type: 'prompt',
    role: 'primary',
    title: [`Shot ${index + 1}`, title, 'Nano Banana 2.0'].filter(Boolean).join(' · '),
    textContent: `The exact prompt of shot ${index + 1}.`,
    scope: { kind: 'media', mediaKeys: [`creation-${number}`] },
  })),
};

const READS = [
  // /oauth/consent for a request of the app's own authorization server: the page binds the pending
  // request to the signed-in account (an update that answers the row), then reads its client.
  ...[consentRequests.full, consentRequests.posts].flatMap(({ authorization, client }) => [
    {
      methods: ['PATCH'],
      path: '/rest/v1/agent_oauth_authorizations',
      filters: { id: `eq.${authorization.id}`, status: 'eq.pending', or: `(user_id.is.null,user_id.eq.${consentRequests.userId})` },
      answer: () => json([authorization]),
    },
    {
      methods: ['GET'],
      path: '/rest/v1/agent_oauth_clients',
      filters: { client_id: `eq.${client.client_id}` },
      answer: ({ wantsObject }) => json(wantsObject ? client : [client]),
    },
  ]),
  {
    // GET /api/search/suggest: its own rate limit (enforceBackendRateLimit), allowed. Matched by the
    // scope, so every other route's limit still fails offline as it did.
    methods: ['POST'],
    path: '/rest/v1/rpc/check_backend_rate_limit',
    body: { p_scope: 'public-search:suggest' },
    answer: () => json({ allowed: true, limit: 120, remaining: 119, retryAfterSeconds: 0, resetAt: '2026-11-12T12:00:00.000Z' }),
  },
  {
    // ... and its one read (suggestSearch), for the one query the spec sends the real route.
    methods: ['POST'],
    path: '/rest/v1/rpc/search_suggestions',
    body: { p_query: searchSuggestions.query },
    answer: () => json(searchSuggestions.rows),
  },
  {
    // GET /api/search/starter: its own rate limit, allowed, matched by its scope ...
    methods: ['POST'],
    path: '/rest/v1/rpc/check_backend_rate_limit',
    body: { p_scope: 'public-search:starter' },
    answer: () => json({ allowed: true, limit: 60, remaining: 59, retryAfterSeconds: 0, resetAt: '2026-11-13T12:00:00.000Z' }),
  },
  {
    // ... and its one read, for a visitor (no viewer).
    methods: ['POST'],
    path: '/rest/v1/rpc/search_starter',
    body: { p_viewer_user_id: null },
    answer: () => json(searchStarter.rows),
  },
  {
    // POST /api/search/opened: its own rate limit, spent for the one address above ...
    methods: ['POST'],
    path: '/rest/v1/rpc/check_backend_rate_limit',
    body: { p_scope: 'public-search:opened', p_subject_key: searchOpenedLimitedKey },
    answer: () => json({ allowed: false, limit: 120, remaining: 0, retryAfterSeconds: 30, resetAt: '2026-11-15T12:00:00.000Z' }),
  },
  {
    // ... and allowed for every other caller, matched by its scope ...
    methods: ['POST'],
    path: '/rest/v1/rpc/check_backend_rate_limit',
    body: { p_scope: 'public-search:opened' },
    answer: () => json({ allowed: true, limit: 120, remaining: 119, retryAfterSeconds: 0, resetAt: '2026-11-15T12:00:00.000Z' }),
  },
  {
    // ... the day's key for the visitor code (search_visitor_day_key), behind the answer ...
    methods: ['POST'],
    path: '/rest/v1/rpc/search_visitor_day_key',
    answer: () => json('e'.repeat(64)),
  },
  {
    // ... and the insert of the opened result, which PostgREST answers 201 with no body.
    methods: ['POST'],
    path: '/rest/v1/search_result_opens',
    answer: () => new Response(null, { status: 201 }),
  },
  {
    // loadCreatorProfileRow: the creator by handle. maybeSingle() asks for a list.
    methods: ['GET'],
    path: '/rest/v1/profiles',
    filters: { username: `eq.${creator.username}` },
    answer: ({ wantsObject }) => json(wantsObject ? creator : [creator], { 'content-range': '0-0/1' }),
  },
  {
    // fetchCreatorPostRows, and getCreatorPublicPostCount's head count: none published.
    methods: ['GET', 'HEAD'],
    path: '/rest/v1/posts',
    filters: { user_id: `eq.${creator.id}`, visibility: 'eq.public' },
    answer: ({ method }) => (method === 'HEAD'
      ? new Response(null, { status: 200, headers: { 'content-range': '*/0' } })
      : json([], { 'content-range': '*/0' })),
  },
  {
    // loadCreatorStats: the page's totals.
    methods: ['POST'],
    path: '/rest/v1/rpc/get_creator_profile_stats',
    body: { p_creator_id: creator.id },
    answer: () => json({ publicCreations: 0, totalSaves: 0, totalRemixes: 0, unlocks: 0, totalUnlockSales: 0, toolsUsed: [] }),
  },
  {
    // fetchPublicPostRow: the post by id.
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: `eq.${recipePost.post.id}` },
    answer: ({ wantsObject }) => json(wantsObject ? recipePost.post : [recipePost.post], { 'content-range': '0-0/1' }),
  },
  {
    // loadPostMediaItemsMap: a text post has none.
    methods: ['GET'],
    path: '/rest/v1/post_media',
    filters: { post_id: `in.(${recipePost.post.id})` },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // loadPublicPostCreator.
    methods: ['GET'],
    path: '/rest/v1/profiles',
    filters: { id: `eq.${recipePost.creator.id}` },
    answer: ({ wantsObject }) => json(wantsObject ? recipePost.creator : [recipePost.creator], { 'content-range': '0-0/1' }),
  },
  {
    // The post's recipe.
    methods: ['GET'],
    path: '/rest/v1/post_resource_bundles',
    filters: { post_id: `eq.${recipePost.post.id}` },
    answer: ({ wantsObject }) => json(wantsObject ? recipePost.bundle : [recipePost.bundle], { 'content-range': '0-0/1' }),
  },
  {
    // hydrateBundleRows: the recipe's seller (loadProfileMap)...
    methods: ['GET'],
    path: '/rest/v1/profiles',
    filters: { id: `in.(${recipePost.creator.id})` },
    answer: () => json([recipePost.creator], { 'content-range': '0-0/1' }),
  },
  {
    // ...and the post it belongs to (loadLinkedPostMap).
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: `in.(${recipePost.post.id})` },
    answer: () => json([recipePost.post], { 'content-range': '0-0/1' }),
  },
  {
    // fetchPublicPostRow: the creation post by id.
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: `eq.${creationPost.post.id}` },
    answer: ({ wantsObject }) => json(wantsObject ? creationPost.post : [creationPost.post], { 'content-range': '0-0/1' }),
  },
  {
    // loadPostMediaItemsMap: its one picture, in the public bucket.
    methods: ['GET'],
    path: '/rest/v1/post_media',
    filters: { post_id: `in.(${creationPost.post.id})` },
    answer: () => json(creationPost.media, { 'content-range': `0-${creationPost.media.length - 1}/${creationPost.media.length}` }),
  },
  {
    // loadPublicPostCreator.
    methods: ['GET'],
    path: '/rest/v1/profiles',
    filters: { id: `eq.${creationPost.creator.id}` },
    answer: ({ wantsObject }) => json(wantsObject ? creationPost.creator : [creationPost.creator], { 'content-range': '0-0/1' }),
  },
  {
    // getPostResourceBundleDetailByPostId: no recipe.
    methods: ['GET'],
    path: '/rest/v1/post_resource_bundles',
    filters: { post_id: `eq.${creationPost.post.id}` },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // loadPublicPostGeneration: the creation's model, and the settings its line reads, each under
    // its alias as PostgREST answers the paths the read selects (PUBLIC_GENERATION_SETUP_PATHS).
    methods: ['GET'],
    path: '/rest/v1/generations',
    filters: { id: `eq.${creationPost.post.generation_id}` },
    answer: ({ wantsObject }) => json(wantsObject ? creationPost.generation : [creationPost.generation], { 'content-range': '0-0/1' }),
  },
  {
    // fetchPublicPostRow: the post shared by link, by its own id.
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: `eq.${linkOnlyPost.post.id}` },
    answer: ({ wantsObject }) => json(wantsObject ? linkOnlyPost.post : [linkOnlyPost.post], { 'content-range': '0-0/1' }),
  },
  {
    // loadPostMediaItemsMap: its one picture.
    methods: ['GET'],
    path: '/rest/v1/post_media',
    filters: { post_id: `in.(${linkOnlyPost.post.id})` },
    answer: () => json(linkOnlyPost.media, { 'content-range': `0-${linkOnlyPost.media.length - 1}/${linkOnlyPost.media.length}` }),
  },
  {
    // loadPublicPostCreator.
    methods: ['GET'],
    path: '/rest/v1/profiles',
    filters: { id: `eq.${linkOnlyPost.creator.id}` },
    answer: ({ wantsObject }) => json(wantsObject ? linkOnlyPost.creator : [linkOnlyPost.creator], { 'content-range': '0-0/1' }),
  },
  {
    // getPostResourceBundleDetailByPostId and the remix gate's rule: no recipe.
    methods: ['GET'],
    path: '/rest/v1/post_resource_bundles',
    filters: { post_id: `eq.${linkOnlyPost.post.id}` },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // loadPublicPostGeneration, and the remix gate's rule (its remix terms: none).
    methods: ['GET'],
    path: '/rest/v1/generations',
    filters: { id: `eq.${linkOnlyPost.post.generation_id}` },
    answer: ({ wantsObject }) => json(wantsObject ? linkOnlyPost.generation : [linkOnlyPost.generation], { 'content-range': '0-0/1' }),
  },
  {
    // fetchPublicPostRow: the post shared by link that has a paid recipe, by its own id. The
    // recipe's read of its post (readPostOnShowByLink) names it the same way, and is answered here.
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: `eq.${linkOnlyRecipePost.post.id}` },
    answer: ({ wantsObject }) => json(wantsObject ? linkOnlyRecipePost.post : [linkOnlyRecipePost.post], { 'content-range': '0-0/1' }),
  },
  {
    // loadPostMediaItemsMap: its one picture.
    methods: ['GET'],
    path: '/rest/v1/post_media',
    filters: { post_id: `in.(${linkOnlyRecipePost.post.id})` },
    answer: () => json(linkOnlyRecipePost.media, { 'content-range': `0-${linkOnlyRecipePost.media.length - 1}/${linkOnlyRecipePost.media.length}` }),
  },
  {
    // loadPublicPostCreator.
    methods: ['GET'],
    path: '/rest/v1/profiles',
    filters: { id: `eq.${linkOnlyRecipePost.creator.id}` },
    answer: ({ wantsObject }) => json(wantsObject ? linkOnlyRecipePost.creator : [linkOnlyRecipePost.creator], { 'content-range': '0-0/1' }),
  },
  {
    // getPostResourceBundleDetailByPostId, and the remix gate's rule: its paid recipe, published.
    methods: ['GET'],
    path: '/rest/v1/post_resource_bundles',
    filters: { post_id: `eq.${linkOnlyRecipePost.post.id}` },
    answer: ({ wantsObject }) => json(wantsObject ? linkOnlyRecipePost.bundle : [linkOnlyRecipePost.bundle], { 'content-range': '0-0/1' }),
  },
  {
    // hydrateBundleRows: the recipe's seller (loadProfileMap).
    methods: ['GET'],
    path: '/rest/v1/profiles',
    filters: { id: `in.(${linkOnlyRecipePost.creator.id})` },
    answer: () => json([linkOnlyRecipePost.creator], { 'content-range': '0-0/1' }),
  },
  {
    // ...with no revision since it went up (loadLatestContentRevisionTimes).
    methods: ['GET'],
    path: '/rest/v1/post_resource_bundle_revisions',
    filters: { bundle_id: `in.(${linkOnlyRecipePost.bundle.id})` },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // loadNsfwPostIds, when the recipe is read through its route: not mature. Named by its
    // select, so that no read of the post by a list of ids is answered a post shared by link.
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { select: 'id,is_nsfw', id: `in.(${linkOnlyRecipePost.post.id})` },
    answer: () => json([{ id: linkOnlyRecipePost.post.id, is_nsfw: false }], { 'content-range': '0-0/1' }),
  },
  {
    // countGenerationRecipeReferenceItemsByPostId: the saved inputs its unlock would hand over.
    // The creation was made from a prompt alone, so there are none to count.
    methods: ['GET'],
    path: '/rest/v1/post_resource_bundles',
    filters: { post_id: `in.(${linkOnlyRecipePost.post.id})`, allow_remix: 'eq.true' },
    answer: () => json([{
      post_id: linkOnlyRecipePost.post.id,
      owner_user_id: linkOnlyRecipePost.bundle.owner_user_id,
      post: {
        id: linkOnlyRecipePost.post.id,
        user_id: linkOnlyRecipePost.post.user_id,
        generation_id: linkOnlyRecipePost.post.generation_id,
        category: linkOnlyRecipePost.post.category,
        visibility: linkOnlyRecipePost.post.visibility,
        archived_at: linkOnlyRecipePost.post.archived_at,
        review_status: linkOnlyRecipePost.post.review_status,
        source_kind: linkOnlyRecipePost.post.source_kind,
        generation: {
          id: linkOnlyRecipePost.post.generation_id,
          user_id: linkOnlyRecipePost.post.user_id,
          // A creation shared by link is not public: its post is what is on show.
          is_public: false,
          category: linkOnlyRecipePost.post.category,
          workflow_settings: null,
          inputs: [],
        },
      },
    }], { 'content-range': '0-0/1' }),
  },
  {
    // loadPublicPostGeneration, and the remix gate's rule (its remix terms: none).
    methods: ['GET'],
    path: '/rest/v1/generations',
    filters: { id: `eq.${linkOnlyRecipePost.post.generation_id}` },
    answer: ({ wantsObject }) => json(wantsObject ? linkOnlyRecipePost.generation : [linkOnlyRecipePost.generation], { 'content-range': '0-0/1' }),
  },
  {
    // fetchPublicPostRow: the creation post with a free recipe, by id.
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: `eq.${freeRemixPost.post.id}` },
    answer: ({ wantsObject }) => json(wantsObject ? freeRemixPost.post : [freeRemixPost.post], { 'content-range': '0-0/1' }),
  },
  {
    // loadPostMediaItemsMap: its one picture, in the public bucket.
    methods: ['GET'],
    path: '/rest/v1/post_media',
    filters: { post_id: `in.(${freeRemixPost.post.id})` },
    answer: () => json(freeRemixPost.media, { 'content-range': `0-${freeRemixPost.media.length - 1}/${freeRemixPost.media.length}` }),
  },
  {
    // loadPublicPostCreator.
    methods: ['GET'],
    path: '/rest/v1/profiles',
    filters: { id: `eq.${freeRemixPost.creator.id}` },
    answer: ({ wantsObject }) => json(wantsObject ? freeRemixPost.creator : [freeRemixPost.creator], { 'content-range': '0-0/1' }),
  },
  {
    // getPostResourceBundleDetailByPostId: its free recipe.
    methods: ['GET'],
    path: '/rest/v1/post_resource_bundles',
    filters: { post_id: `eq.${freeRemixPost.post.id}` },
    answer: ({ wantsObject }) => json(wantsObject ? freeRemixPost.bundle : [freeRemixPost.bundle], { 'content-range': '0-0/1' }),
  },
  {
    // hydrateBundleRows: the recipe's seller (loadProfileMap)...
    methods: ['GET'],
    path: '/rest/v1/profiles',
    filters: { id: `in.(${freeRemixPost.creator.id})` },
    answer: () => json([freeRemixPost.creator], { 'content-range': '0-0/1' }),
  },
  {
    // ...and the post it belongs to (loadLinkedPostMap).
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: `in.(${freeRemixPost.post.id})` },
    answer: () => json([freeRemixPost.post], { 'content-range': '0-0/1' }),
  },
  {
    // loadPublicPostGeneration: the creation's model and settings.
    methods: ['GET'],
    path: '/rest/v1/generations',
    filters: { id: `eq.${freeRemixPost.post.generation_id}` },
    answer: ({ wantsObject }) => json(wantsObject ? freeRemixPost.generation : [freeRemixPost.generation], { 'content-range': '0-0/1' }),
  },
  {
    // fetchPublicPostRow: the project, by id.
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: `eq.${project.post.id}` },
    answer: ({ wantsObject }) => json(wantsObject ? project.post : [project.post], { 'content-range': '0-0/1' }),
  },
  {
    // loadPostMediaItemsMap: its final cut and every shot, and then which of them name a creation
    // (attachPostMediaCreations asks the same rows for the ones that do).
    methods: ['GET'],
    path: '/rest/v1/post_media',
    filters: { post_id: `in.(${project.post.id})` },
    answer: ({ params }) => rowsAsked(projectMedia, params),
  },
  {
    // ... whose models and settings each shot is labelled with.
    methods: ['GET'],
    path: '/rest/v1/generations',
    filters: { id: `in.(${projectShots.map(({ generationId }) => generationId).join(',')})` },
    answer: () => json(projectGenerations, { 'content-range': `0-${projectGenerations.length - 1}/${projectGenerations.length}` }),
  },
  {
    // ... and those of the E2E user's own project, whose other reads are any own post's, below.
    methods: ['GET'],
    path: '/rest/v1/generations',
    filters: { id: `in.(${ownProjectShots.map(({ generationId }) => generationId).join(',')})` },
    answer: () => json(projectGenerations.slice(0, ownProjectShots.length)),
  },
  {
    // loadPublicPostCreator.
    methods: ['GET'],
    path: '/rest/v1/profiles',
    filters: { id: `eq.${project.creator.id}` },
    answer: ({ wantsObject }) => json(wantsObject ? project.creator : [project.creator], { 'content-range': '0-0/1' }),
  },
  {
    // getPostResourceBundleDetailByPostId: its free recipe, a prompt for every shot.
    methods: ['GET'],
    path: '/rest/v1/post_resource_bundles',
    filters: { post_id: `eq.${project.post.id}` },
    answer: ({ wantsObject }) => json(wantsObject ? projectBundle : [projectBundle], { 'content-range': '0-0/1' }),
  },
  {
    // The recipe's versions: none stored.
    methods: ['GET'],
    path: '/rest/v1/post_resource_bundle_revisions',
    filters: { bundle_id: `in.(${project.bundle.id})` },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // What a recipe's unlock adds from the saved inputs of its post's one creation: a project has none.
    methods: ['GET'],
    path: '/rest/v1/post_resource_bundles',
    filters: { post_id: `in.(${project.post.id})`, allow_remix: 'eq.true' },
    answer: () => json([{
      post_id: project.post.id,
      owner_user_id: project.creator.id,
      post: { ...project.post, generation: null },
    }], { 'content-range': '0-0/1' }),
  },
  {
    // hydrateBundleRows: the recipe's seller (loadProfileMap)...
    methods: ['GET'],
    path: '/rest/v1/profiles',
    filters: { id: `in.(${project.creator.id})` },
    answer: () => json([project.creator], { 'content-range': '0-0/1' }),
  },
  {
    // ...and the post it belongs to (loadLinkedPostMap).
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: `in.(${project.post.id})` },
    answer: () => json([project.post], { 'content-range': '0-0/1' }),
  },
  {
    // fetchPublicPostRow: the creation post with a paid recipe, by id.
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: `eq.${paidRecipePost.post.id}` },
    answer: ({ wantsObject }) => json(wantsObject ? paidRecipePost.post : [paidRecipePost.post], { 'content-range': '0-0/1' }),
  },
  {
    // loadPostMediaItemsMap: its one picture, in the public bucket.
    methods: ['GET'],
    path: '/rest/v1/post_media',
    filters: { post_id: `in.(${paidRecipePost.post.id})` },
    answer: () => json(paidRecipePost.media, { 'content-range': `0-${paidRecipePost.media.length - 1}/${paidRecipePost.media.length}` }),
  },
  {
    // loadPublicPostCreator.
    methods: ['GET'],
    path: '/rest/v1/profiles',
    filters: { id: `eq.${paidRecipePost.creator.id}` },
    answer: ({ wantsObject }) => json(wantsObject ? paidRecipePost.creator : [paidRecipePost.creator], { 'content-range': '0-0/1' }),
  },
  {
    // getPostResourceBundleDetailByPostId: its paid recipe.
    methods: ['GET'],
    path: '/rest/v1/post_resource_bundles',
    filters: { post_id: `eq.${paidRecipePost.post.id}` },
    answer: ({ wantsObject }) => json(wantsObject ? paidRecipePost.bundle : [paidRecipePost.bundle], { 'content-range': '0-0/1' }),
  },
  {
    // hydrateBundleRows: the recipe's seller (loadProfileMap)...
    methods: ['GET'],
    path: '/rest/v1/profiles',
    filters: { id: `in.(${paidRecipePost.creator.id})` },
    answer: () => json([paidRecipePost.creator], { 'content-range': '0-0/1' }),
  },
  {
    // ...and the post it belongs to (loadLinkedPostMap).
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: `in.(${paidRecipePost.post.id})` },
    answer: () => json([paidRecipePost.post], { 'content-range': '0-0/1' }),
  },
  {
    // loadPublicPostGeneration: the creation's model and settings.
    methods: ['GET'],
    path: '/rest/v1/generations',
    filters: { id: `eq.${paidRecipePost.post.generation_id}` },
    answer: ({ wantsObject }) => json(wantsObject ? paidRecipePost.generation : [paidRecipePost.generation], { 'content-range': '0-0/1' }),
  },
  {
    // fetchPublicPostRow: the picture made elsewhere, by id. It has no creation to read.
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: `eq.${uploadRecipePost.post.id}` },
    answer: ({ wantsObject }) => json(wantsObject ? uploadRecipePost.post : [uploadRecipePost.post], { 'content-range': '0-0/1' }),
  },
  {
    // loadPostMediaItemsMap: its one picture, in the public bucket.
    methods: ['GET'],
    path: '/rest/v1/post_media',
    filters: { post_id: `in.(${uploadRecipePost.post.id})` },
    answer: () => json(uploadRecipePost.media, { 'content-range': `0-${uploadRecipePost.media.length - 1}/${uploadRecipePost.media.length}` }),
  },
  {
    // loadPublicPostCreator.
    methods: ['GET'],
    path: '/rest/v1/profiles',
    filters: { id: `eq.${uploadRecipePost.creator.id}` },
    answer: ({ wantsObject }) => json(wantsObject ? uploadRecipePost.creator : [uploadRecipePost.creator], { 'content-range': '0-0/1' }),
  },
  {
    // getPostResourceBundleDetailByPostId: its free recipe, a reference picture.
    methods: ['GET'],
    path: '/rest/v1/post_resource_bundles',
    filters: { post_id: `eq.${uploadRecipePost.post.id}` },
    answer: ({ wantsObject }) => json(wantsObject ? uploadRecipePost.bundle : [uploadRecipePost.bundle], { 'content-range': '0-0/1' }),
  },
  {
    // ...with no revision since it went up (loadLatestContentRevisionTimes), so "Updated" is the
    // row's own time. Unanswered, this read failed on every render of the post's page and of its
    // recipe's route, and its logged error came back in the browser's console, where the dev
    // overlay sends it to the server to look up its stack (2026-11-25).
    methods: ['GET'],
    path: '/rest/v1/post_resource_bundle_revisions',
    filters: { bundle_id: `in.(${uploadRecipePost.bundle.id})` },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // hydrateBundleRows: the recipe's seller (loadProfileMap)...
    methods: ['GET'],
    path: '/rest/v1/profiles',
    filters: { id: `in.(${uploadRecipePost.creator.id})` },
    answer: () => json([uploadRecipePost.creator], { 'content-range': '0-0/1' }),
  },
  {
    // ...and the post it belongs to (loadLinkedPostMap).
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: `in.(${uploadRecipePost.post.id})` },
    answer: () => json([uploadRecipePost.post], { 'content-range': '0-0/1' }),
  },
  {
    // fetchPublicPostRow: the second picture made elsewhere, its recipe's stored switch on. Its creator
    // is the one above, whose two profile reads answer for it too.
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: `eq.${uploadRecipeSwitchOnPost.post.id}` },
    answer: ({ wantsObject }) => json(
      wantsObject ? uploadRecipeSwitchOnPost.post : [uploadRecipeSwitchOnPost.post],
      { 'content-range': '0-0/1' },
    ),
  },
  {
    // loadPostMediaItemsMap: its one picture, in the public bucket.
    methods: ['GET'],
    path: '/rest/v1/post_media',
    filters: { post_id: `in.(${uploadRecipeSwitchOnPost.post.id})` },
    answer: () => json(
      uploadRecipeSwitchOnPost.media,
      { 'content-range': `0-${uploadRecipeSwitchOnPost.media.length - 1}/${uploadRecipeSwitchOnPost.media.length}` },
    ),
  },
  {
    // getPostResourceBundleDetailByPostId: its free recipe, a reference picture, its switch on.
    methods: ['GET'],
    path: '/rest/v1/post_resource_bundles',
    filters: { post_id: `eq.${uploadRecipeSwitchOnPost.post.id}` },
    answer: ({ wantsObject }) => json(
      wantsObject ? uploadRecipeSwitchOnPost.bundle : [uploadRecipeSwitchOnPost.bundle],
      { 'content-range': '0-0/1' },
    ),
  },
  {
    // ...with no revision since it went up, as the first's.
    methods: ['GET'],
    path: '/rest/v1/post_resource_bundle_revisions',
    filters: { bundle_id: `in.(${uploadRecipeSwitchOnPost.bundle.id})` },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // ...and the post it belongs to (loadLinkedPostMap; loadNsfwPostIds when the recipe is read
    // through its route).
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: `in.(${uploadRecipeSwitchOnPost.post.id})` },
    answer: () => json([uploadRecipeSwitchOnPost.post], { 'content-range': '0-0/1' }),
  },
  {
    // fetchPublicPostRow: the third picture made elsewhere, whose free recipe holds a remix link.
    // Its creator is the same one, whose two profile reads answer for it too.
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: `eq.${uploadRecipeRemixLinkPost.post.id}` },
    answer: ({ wantsObject }) => json(
      wantsObject ? uploadRecipeRemixLinkPost.post : [uploadRecipeRemixLinkPost.post],
      { 'content-range': '0-0/1' },
    ),
  },
  {
    // loadPostMediaItemsMap: its one picture, in the public bucket.
    methods: ['GET'],
    path: '/rest/v1/post_media',
    filters: { post_id: `in.(${uploadRecipeRemixLinkPost.post.id})` },
    answer: () => json(
      uploadRecipeRemixLinkPost.media,
      { 'content-range': `0-${uploadRecipeRemixLinkPost.media.length - 1}/${uploadRecipeRemixLinkPost.media.length}` },
    ),
  },
  {
    // getPostResourceBundleDetailByPostId: its free recipe, one remix link.
    methods: ['GET'],
    path: '/rest/v1/post_resource_bundles',
    filters: { post_id: `eq.${uploadRecipeRemixLinkPost.post.id}` },
    answer: ({ wantsObject }) => json(
      wantsObject ? uploadRecipeRemixLinkPost.bundle : [uploadRecipeRemixLinkPost.bundle],
      { 'content-range': '0-0/1' },
    ),
  },
  {
    // ...with no revision since it went up, as the first's.
    methods: ['GET'],
    path: '/rest/v1/post_resource_bundle_revisions',
    filters: { bundle_id: `in.(${uploadRecipeRemixLinkPost.bundle.id})` },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // ...and the post it belongs to (loadLinkedPostMap; loadNsfwPostIds when the recipe is read
    // through its route).
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: `in.(${uploadRecipeRemixLinkPost.post.id})` },
    answer: () => json([uploadRecipeRemixLinkPost.post], { 'content-range': '0-0/1' }),
  },
  // The editors of the E2E user's own posts: the picture post's, and the project's.
  ...[ownPost, ownProject].flatMap(({ post, media }) => [
    {
      // fetchOwnerPostRow: the post by id and owner. maybeSingle() asks for a list.
      methods: ['GET'],
      path: '/rest/v1/posts',
      filters: { id: `eq.${post.id}`, user_id: `eq.${post.user_id}` },
      answer: ({ wantsObject }) => json(wantsObject ? post : [post], { 'content-range': '0-0/1' }),
    },
    {
      // loadPostMediaItemsMap: its one picture, or every shot.
      methods: ['GET'],
      path: '/rest/v1/post_media',
      filters: { post_id: `in.(${post.id})` },
      answer: ({ params }) => rowsAsked(media, params),
    },
    {
      // loadSourceToolsMap: no Made with rows.
      methods: ['GET'],
      path: '/rest/v1/post_source_tools',
      filters: { post_id: `in.(${post.id})` },
      answer: () => json([], { 'content-range': '*/0' }),
    },
    {
      // loadBundleMap: no recipe, in the compact summaries...
      methods: ['POST'],
      path: '/rest/v1/rpc/get_owner_post_bundle_summaries',
      body: { p_post_ids: [post.id] },
      answer: () => json([]),
    },
    {
      // ...nor in the listing fields read beside them (loadBundleListingFields)...
      methods: ['GET'],
      path: '/rest/v1/post_resource_bundles',
      filters: { post_id: `in.(${post.id})` },
      answer: () => json([], { 'content-range': '*/0' }),
    },
    {
      // ...nor in the editor's recipe (getPostResourceBundleDetailByPostId).
      methods: ['GET'],
      path: '/rest/v1/post_resource_bundles',
      filters: { post_id: `eq.${post.id}` },
      answer: () => json([], { 'content-range': '*/0' }),
    },
  ]),
  {
    // loadWelcomeCreditAmount: the welcome grant, which the creators tell a signed-out
    // visitor (creator-signed-out.spec.ts) and Home's shelf marks "Free to try" by.
    methods: ['GET'],
    path: '/rest/v1/credit_grant_programs',
    filters: { program_key: 'eq.welcome_credits_v1' },
    answer: ({ wantsObject }) => {
      const program = { amount: 25, enabled: true };
      return json(wantsObject ? program : [program], { 'content-range': '0-0/1' });
    },
  },
  {
    // listLivePresetVersions (src/lib/generation-preset-store.ts): the one-tap templates /templates
    // lists above the community formats. None, so the catalog the specs draw is the one it was,
    // without the offline read's retries; matched by its filters and its limit of fifty.
    methods: ['GET'],
    path: '/rest/v1/generation_presets',
    filters: { status: 'eq.live', available_web: 'eq.true', live_version_id: 'not.is.null', limit: '50' },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // listStudioTemplateSwitches (src/lib/studio-template-switches.ts): which of the studio's templates
    // an operator has switched off, for /templates, their own pages and the sitemap. No row, so all on,
    // as the failed read has them, without its retries.
    methods: ['GET'],
    path: '/rest/v1/studio_template_switches',
    filters: { select: 'template,is_on,changed_at' },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // /templates/e2e-one-tap, a one-tap template (fixtures/one-tap-template.json, drawn by
    // one-tap-template-page.spec.ts): its preset row, read by its address...
    methods: ['GET'],
    path: '/rest/v1/generation_presets',
    filters: { slug: `eq.${oneTapTemplate.preset.slug}` },
    answer: ({ wantsObject }) => json(wantsObject ? oneTapTemplate.preset : [oneTapTemplate.preset], { 'content-range': '0-0/1' }),
  },
  {
    // ...and its live version.
    methods: ['GET'],
    path: '/rest/v1/generation_preset_versions',
    filters: { preset_id: `eq.${oneTapTemplate.preset.id}`, id: `eq.${oneTapTemplate.version.id}` },
    answer: ({ wantsObject }) => json(wantsObject ? oneTapTemplate.version : [oneTapTemplate.version], { 'content-range': '0-0/1' }),
  },
  {
    // readActiveReferralProgramTerms: the Invite & Earn terms Pricing's banner prints. No active
    // program leaves the numbers out, as the failed read did, without the 9 seconds that read
    // spent giving up on every Pricing a spec drew. maybeSingle() asks for a list.
    methods: ['GET'],
    path: '/rest/v1/referral_programs',
    filters: { status: 'eq.active' },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // getSellerPostResourceBundleDashboard: the seller's recipes, newest first.
    methods: ['GET'],
    path: '/rest/v1/post_resource_bundles',
    filters: { owner_user_id: `eq.${sellerRecipes.bundles[0].owner_user_id}`, order: 'created_at.desc' },
    answer: () => json(sellerRecipes.bundles, { 'content-range': `0-${sellerRecipes.bundles.length - 1}/${sellerRecipes.bundles.length}` }),
  },
  {
    // hydrateBundleRows: their posts (loadLinkedPostMap)...
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: sellerPostIds },
    answer: () => json(sellerRecipes.posts, { 'content-range': `0-${sellerRecipes.posts.length - 1}/${sellerRecipes.posts.length}` }),
  },
  {
    // ...whose covers a text post has none of (loadPostMediaItemsMap).
    methods: ['GET'],
    path: '/rest/v1/post_media',
    filters: { post_id: sellerPostIds },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // loadSellerRecentUnlocks: no paid orders, in either of its two reads (sales and free opens).
    methods: ['GET'],
    path: '/rest/v1/post_resource_bundle_orders',
    filters: { bundle_id: sellerBundleIds, status: 'eq.paid' },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // loadSellerDeletedSnapshots: no deleted post had a recipe.
    methods: ['GET'],
    path: '/rest/v1/post_deletion_audits',
    filters: { owner_user_id: `eq.${sellerRecipes.bundles[0].owner_user_id}`, bundle_access_mode: 'not.is.null' },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // Explore's Recent lane for the fixture's tool (fetchPostRows, src/lib/showcase-feed.ts): its
    // three posts, newest first, in the filtered scan's one batch.
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { source_tool_slug: `eq.${exploreReel.toolSlug}`, offset: '0' },
    answer: () => json(exploreReel.posts, { 'content-range': `0-${exploreReel.posts.length - 1}/${exploreReel.posts.length}` }),
  },
  {
    // resolvePostRowsToFeedItems: their pictures (loadPostMediaItemsMap), one each, in the public
    // bucket with a grid preview and a display copy, as the media workers leave them...
    methods: ['GET'],
    path: '/rest/v1/post_media',
    filters: { post_id: exploreReelPostIds },
    answer: () => json(exploreReel.media, { 'content-range': `0-${exploreReel.media.length - 1}/${exploreReel.media.length}` }),
  },
  {
    // ...their creator...
    methods: ['GET'],
    path: '/rest/v1/profiles',
    filters: { id: `in.(${exploreReel.creator.id})` },
    answer: () => json([exploreReel.creator], { 'content-range': '0-0/1' }),
  },
  {
    // ...no Made with rows...
    methods: ['GET'],
    path: '/rest/v1/post_source_tools',
    filters: { post_id: exploreReelPostIds },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // ...none marked NSFW (loadNsfwPostIds)...
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: exploreReelPostIds, select: 'id,is_nsfw' },
    answer: () => json(exploreReel.posts.map(({ id }) => ({ id, is_nsfw: false })), { 'content-range': `0-${exploreReel.posts.length - 1}/${exploreReel.posts.length}` }),
  },
  {
    // ...and no recipe, in the public summaries (getMarketplaceAssetSummaryHydration)...
    methods: ['POST'],
    path: '/rest/v1/rpc/get_public_post_resource_bundle_summaries',
    body: { p_post_ids: exploreReel.posts.map(({ id }) => id) },
    answer: () => json([]),
  },
  {
    // ...nor in which of them has a published recipe at all.
    methods: ['GET'],
    path: '/rest/v1/post_resource_bundles',
    filters: { post_id: exploreReelPostIds },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // Explore's Recent lane for the load-more fixture's tool: all thirty posts in the filtered
    // scan's one batch (48), so every page of the lane, the first and each Load More, is cut from
    // them (collectFilteredFeedItems, src/lib/showcase-feed.ts).
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { source_tool_slug: `eq.${exploreLoadMore.toolSlug}`, offset: '0' },
    answer: () => json(exploreLoadMorePosts, { 'content-range': `0-${exploreLoadMorePosts.length - 1}/${exploreLoadMorePosts.length}` }),
  },
  {
    // Their pictures, one each, as explore-reel.json's...
    methods: ['GET'],
    path: '/rest/v1/post_media',
    filters: { post_id: exploreLoadMorePostIds },
    answer: () => json(exploreLoadMoreMedia, { 'content-range': `0-${exploreLoadMoreMedia.length - 1}/${exploreLoadMoreMedia.length}` }),
  },
  {
    // ...their creator...
    methods: ['GET'],
    path: '/rest/v1/profiles',
    filters: { id: `in.(${exploreLoadMore.creator.id})` },
    answer: () => json([exploreLoadMore.creator], { 'content-range': '0-0/1' }),
  },
  {
    // ...no Made with rows...
    methods: ['GET'],
    path: '/rest/v1/post_source_tools',
    filters: { post_id: exploreLoadMorePostIds },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // ...none marked NSFW...
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: exploreLoadMorePostIds, select: 'id,is_nsfw' },
    answer: () => json(exploreLoadMorePosts.map(({ id }) => ({ id, is_nsfw: false })), { 'content-range': `0-${exploreLoadMorePosts.length - 1}/${exploreLoadMorePosts.length}` }),
  },
  {
    // ...and no recipe, in the public summaries...
    methods: ['POST'],
    path: '/rest/v1/rpc/get_public_post_resource_bundle_summaries',
    body: { p_post_ids: exploreLoadMorePosts.map(({ id }) => id) },
    answer: () => json([]),
  },
  {
    // ...nor in which of them has a published recipe at all.
    methods: ['GET'],
    path: '/rest/v1/post_resource_bundles',
    filters: { post_id: exploreLoadMorePostIds },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // getMarketplaceResourceListBase: the storefront's first page (four, and one more to know more
    // follow), as the page and the list API ask for it.
    methods: ['POST'],
    path: '/rest/v1/rpc/list_marketplace_resource_bundles',
    body: {
      p_access_filter: 'all',
      p_resource_filter: 'all',
      p_tool_slug: null,
      p_query: null,
      p_sort: 'recent',
      p_offset: 0,
      p_limit: marketplaceRecipes.bundles.length,
    },
    answer: () => json(marketplaceRecipes.bundles),
  },
  {
    // hydrateRecipes: none of their posts is marked NSFW (loadNsfwPostIds)...
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { select: 'id,is_nsfw', id: marketplacePostIds },
    answer: () => json(marketplaceRecipes.posts.map((post) => ({ id: post.id, is_nsfw: false }))),
  },
  {
    // ...their seller (loadProfileMap)...
    methods: ['GET'],
    path: '/rest/v1/profiles',
    filters: { id: `in.(${marketplaceRecipes.creator.id})` },
    answer: () => json([marketplaceRecipes.creator], { 'content-range': '0-0/1' }),
  },
  {
    // ...their posts (loadLinkedPostMap)...
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: marketplacePostIds, review_status: 'eq.visible' },
    answer: () => json(marketplaceRecipes.posts, { 'content-range': `0-${marketplaceRecipes.posts.length - 1}/${marketplaceRecipes.posts.length}` }),
  },
  {
    // ...whose covers are one picture each, with its preview (loadPostMediaItemsMap)...
    methods: ['GET'],
    path: '/rest/v1/post_media',
    filters: { post_id: marketplacePostIds },
    answer: () => json(marketplaceRecipes.media, { 'content-range': `0-${marketplaceRecipes.media.length - 1}/${marketplaceRecipes.media.length}` }),
  },
  {
    // ...and no revision since the recipes went up (loadLatestContentRevisionTimes).
    methods: ['GET'],
    path: '/rest/v1/post_resource_bundle_revisions',
    filters: { bundle_id: marketplaceBundleIds },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // listSourceToolsCatalog (src/lib/source-tools-server.ts), which Explore's server render waits
    // for beside the feed and the storefront's render reads beside its first page: no rows, so the
    // catalog is the app's own fallback list, as it is where the table is missing. Answered without
    // a fixture row, as the welcome grant and the referral terms are, because the other pages the
    // specs draw that read it draw the same as its failure did: Explore's other lanes fail on their
    // own feed reads first ("Could not load Explore"), and the post composer, which asks for it
    // through /api/source-tools, is answered that call by its specs, but for the media reorder's and
    // bottom-nav-overlays' signed-in /post/new, which never open the list (2026-11-16).
    methods: ['GET'],
    path: '/rest/v1/source_tools',
    filters: { is_active: 'eq.true' },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // loadMatureContentPreference (src/app/profile/load-mature-content-preference.ts): the E2E
    // user's mature-content setting, on, which the profile's Mature content row draws from its first
    // frame (profile-mature-setting-first-paint.spec.ts). Answered without a fixture row: no other
    // page reads the table on the server, and /api/content-preferences refuses the E2E user offline
    // before its own read (its identity check fails), so nothing else draws differently.
    // maybeSingle() asks for a list.
    methods: ['GET'],
    path: '/rest/v1/content_preferences',
    filters: { user_id: 'eq.workflow-user', select: 'show_mature' },
    answer: ({ wantsObject }) => json(wantsObject ? { show_mature: true } : [{ show_mature: true }], { 'content-range': '0-0/1' }),
  },
  {
    // /create-layout with a studio open: whether an agent can act for the E2E user on the full MCP
    // server (hasUsableFullAgentGrant, src/lib/agent-oauth-store.ts). None, as the failed read
    // answered too, without its retries and its logged error on every studio a spec opens.
    methods: ['GET'],
    path: '/rest/v1/agent_oauth_grants',
    filters: { user_id: 'eq.workflow-user', surface: 'eq.full', select: 'id' },
    answer: () => json([]),
  },
  {
    // The shelf's trending read (loadTrendingPostIds, src/lib/home-shelf-server.ts): the posts acted
    // on in the last day and week, from the feed's counts. None, so the shelf the specs draw is its
    // pins, as before 2026-12-21; unanswered, the read fails offline after supabase-js's retries and
    // every creator a spec draws waits for it. Matched by its windows and its order: no other read
    // of the table leaves the database's own functions.
    methods: ['GET'],
    path: '/rest/v1/post_feed_stats',
    filters: { window_key: 'in.(24h,7d)', order: 'remix_complete_count.desc,purchase_count.desc,save_count.desc,post_id.asc,window_key.desc' },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // The shelf's build (buildHomeShelfCreations, src/lib/home-shelf-server.ts) reads its pins as the
    // feed does (getShowcaseFeedItemsByPostIds): public and not archived. Three of the five answer.
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: startPostPinIds, visibility: 'eq.public', archived_at: 'is.null' },
    answer: () => json(startPosts.posts, { 'content-range': `0-${startPosts.posts.length - 1}/${startPosts.posts.length}` }),
  },
  {
    // resolvePostRowsToFeedItems: their pictures, one each, with a grid preview, as the media workers
    // leave them...
    methods: ['GET'],
    path: '/rest/v1/post_media',
    filters: { post_id: startPostIds },
    answer: () => json(startPosts.media, { 'content-range': `0-${startPosts.media.length - 1}/${startPosts.media.length}` }),
  },
  {
    // ...their creator...
    methods: ['GET'],
    path: '/rest/v1/profiles',
    filters: { id: `in.(${startPosts.creator.id})` },
    answer: () => json([startPosts.creator], { 'content-range': '0-0/1' }),
  },
  {
    // ...no Made with rows...
    methods: ['GET'],
    path: '/rest/v1/post_source_tools',
    filters: { post_id: startPostIds },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // ...none marked NSFW...
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: startPostIds, select: 'id,is_nsfw' },
    answer: () => json(startPosts.posts.map(({ id }) => ({ id, is_nsfw: false }))),
  },
  {
    // ...no recipe, in the public summaries...
    methods: ['POST'],
    path: '/rest/v1/rpc/get_public_post_resource_bundle_summaries',
    body: { p_post_ids: startPosts.posts.map(({ id }) => id) },
    answer: () => json([]),
  },
  {
    // ...nor in which of them has a published recipe at all...
    methods: ['GET'],
    path: '/rest/v1/post_resource_bundles',
    filters: { post_id: startPostIds },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // ...and their creations: the card's model (loadGenerationPreviewInfoMap), the settings its
    // remix opens on, which the shelf prices on the code catalog (loadGenerations), and the model the
    // creators order their posts by (buildStartPostModels, which asks for the runs in id order), in
    // all three reads.
    methods: ['GET'],
    path: '/rest/v1/generations',
    filters: { id: startPostGenerationIds },
    answer: () => json(startPosts.generations, { 'content-range': `0-${startPosts.generations.length - 1}/${startPosts.generations.length}` }),
  },
  {
    // A signed-in viewer's shelf leaves out what the feed leaves out for them (loadViewerRelations,
    // src/lib/showcase-feed-personalization.ts). The E2E user has marked none of the posts Not
    // interested...
    methods: ['GET'],
    path: '/rest/v1/feed_user_post_feedback',
    filters: { user_id: 'eq.workflow-user', post_id: startPostIds },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // ...hidden none of their creator's...
    methods: ['GET'],
    path: '/rest/v1/feed_user_creator_feedback',
    filters: { user_id: 'eq.workflow-user', creator_user_id: `in.(${startPosts.creator.id})` },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // ...reported none...
    methods: ['GET'],
    path: '/rest/v1/post_reports',
    filters: { reporter_user_id: 'eq.workflow-user', post_id: startPostIds },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // ...and neither has blocked the other (loadBlockedCreatorIds), asked both ways.
    methods: ['GET'],
    path: '/rest/v1/user_blocks',
    filters: { blocker_user_id: 'eq.workflow-user', blocked_user_id: `in.(${startPosts.creator.id})` },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    methods: ['GET'],
    path: '/rest/v1/user_blocks',
    filters: { blocked_user_id: 'eq.workflow-user', blocker_user_id: `in.(${startPosts.creator.id})` },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // The second creator page (loadCreatorProfileRow): its creator by handle. maybeSingle() asks for
    // a list.
    methods: ['GET'],
    path: '/rest/v1/profiles',
    filters: { username: `eq.${recipePage.creator.username}` },
    answer: ({ wantsObject }) => json(wantsObject ? recipePage.creator : [recipePage.creator], { 'content-range': '0-0/1' }),
  },
  {
    // fetchCreatorPostRows: the four posts, newest first, and a head count of them.
    methods: ['GET', 'HEAD'],
    path: '/rest/v1/posts',
    filters: { user_id: `eq.${recipePage.creator.id}`, visibility: 'eq.public' },
    answer: ({ method }) => (method === 'HEAD'
      ? new Response(null, { status: 200, headers: { 'content-range': `*/${recipePage.posts.length}` } })
      : json(recipePage.posts, { 'content-range': `0-${recipePage.posts.length - 1}/${recipePage.posts.length}` })),
  },
  {
    // loadCreatorStats: the page's totals.
    methods: ['POST'],
    path: '/rest/v1/rpc/get_creator_profile_stats',
    body: { p_creator_id: recipePage.creator.id },
    answer: () => json(recipePage.stats),
  },
  {
    // resolvePostRowsToFeedItems: their pictures, one each, with a grid preview...
    methods: ['GET'],
    path: '/rest/v1/post_media',
    filters: { post_id: recipePagePostIds },
    answer: () => json(recipePage.media, { 'content-range': `0-${recipePage.media.length - 1}/${recipePage.media.length}` }),
  },
  {
    // ...their creator...
    methods: ['GET'],
    path: '/rest/v1/profiles',
    filters: { id: `in.(${recipePage.creator.id})` },
    answer: () => json([recipePage.creator], { 'content-range': '0-0/1' }),
  },
  {
    // ...no Made with rows...
    methods: ['GET'],
    path: '/rest/v1/post_source_tools',
    filters: { post_id: recipePagePostIds },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // ...none marked NSFW...
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: recipePagePostIds, select: 'id,is_nsfw' },
    answer: () => json(recipePage.posts.map(({ id }) => ({ id, is_nsfw: false }))),
  },
  {
    // ...and three recipes, in the public summaries (getMarketplaceAssetSummaryHydration).
    methods: ['POST'],
    path: '/rest/v1/rpc/get_public_post_resource_bundle_summaries',
    body: { p_post_ids: recipePage.posts.map(({ id }) => id) },
    answer: () => json(recipePage.bundles),
  },
  {
    // The long creator page (loadCreatorProfileRow): its creator by handle.
    methods: ['GET'],
    path: '/rest/v1/profiles',
    filters: { username: `eq.${longPage.creator.username}` },
    answer: ({ wantsObject }) => json(wantsObject ? longPage.creator : [longPage.creator], { 'content-range': '0-0/1' }),
  },
  {
    // fetchCreatorPostRows: all thirty, of which the page keeps its first 24 and learns more follow.
    methods: ['GET', 'HEAD'],
    path: '/rest/v1/posts',
    filters: { user_id: `eq.${longPage.creator.id}`, visibility: 'eq.public' },
    answer: ({ method }) => (method === 'HEAD'
      ? new Response(null, { status: 200, headers: { 'content-range': `*/${longPagePosts.length}` } })
      : json(longPagePosts, { 'content-range': `0-${longPagePosts.length - 1}/${longPagePosts.length}` })),
  },
  {
    methods: ['POST'],
    path: '/rest/v1/rpc/get_creator_profile_stats',
    body: { p_creator_id: longPage.creator.id },
    answer: () => json(longPageStats),
  },
  {
    // resolvePostRowsToFeedItems, for the first page: a picture each...
    methods: ['GET'],
    path: '/rest/v1/post_media',
    filters: { post_id: longPageFirstPageIds },
    answer: () => json(longPageMedia, { 'content-range': `0-${longPageMedia.length - 1}/${longPageMedia.length}` }),
  },
  {
    // ...their creator...
    methods: ['GET'],
    path: '/rest/v1/profiles',
    filters: { id: `in.(${longPage.creator.id})` },
    answer: () => json([longPage.creator], { 'content-range': '0-0/1' }),
  },
  {
    // ...no Made with rows...
    methods: ['GET'],
    path: '/rest/v1/post_source_tools',
    filters: { post_id: longPageFirstPageIds },
    answer: () => json([], { 'content-range': '*/0' }),
  },
  {
    // ...none marked NSFW...
    methods: ['GET'],
    path: '/rest/v1/posts',
    filters: { id: longPageFirstPageIds, select: 'id,is_nsfw' },
    answer: () => json(longPageFirstPage.map(({ id }) => ({ id, is_nsfw: false }))),
  },
  {
    // ...and no recipes.
    methods: ['POST'],
    path: '/rest/v1/rpc/get_public_post_resource_bundle_summaries',
    body: { p_post_ids: longPageFirstPage.map(({ id }) => id) },
    answer: () => json([]),
  },
];

// A JSON body as supabase-js sends it (a string in init), or null for one this cannot read
// without using it up.
async function readJsonBody(input, init) {
  try {
    if (typeof init?.body === 'string') return JSON.parse(init.body);
    if (init?.body == null && input instanceof Request) return JSON.parse(await input.clone().text());
  } catch {
    // Not JSON: no read here matches it.
  }
  return null;
}

async function answer(method, url, input, init) {
  for (const read of READS) {
    if (!read.methods.includes(method) || url.pathname !== read.path) continue;
    if (!Object.entries(read.filters ?? {}).every(([key, value]) => url.searchParams.get(key) === value)) continue;
    if (read.body) {
      const body = await readJsonBody(input, init);
      // By their JSON, so that a list of ids (p_post_ids) matches the same list.
      if (!body || !Object.entries(read.body).every(([key, value]) => JSON.stringify(body[key]) === JSON.stringify(value))) continue;
    }
    const accept = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).get('accept') ?? '';
    return read.answer({ method, params: url.searchParams, wantsObject: accept.includes('application/vnd.pgrst.object+json') });
  }
  return null;
}

if (typeof globalThis.fetch === 'function' && !globalThis.__e2eSupabaseServerStub) {
  globalThis.__e2eSupabaseServerStub = true;
  const realFetch = globalThis.fetch;
  const log = process.env.E2E_SUPABASE_STUB_LOG;

  globalThis.fetch = async function fetchWithE2ESupabaseReads(input, init) {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.host !== HOST) return realFetch(input, init);
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const response = await answer(method, url, input, init);
    if (log) {
      try {
        appendFileSync(log, `${new Date().toISOString()} ${process.pid} ${response ? 'answered' : 'passed on'} ${method} ${url.pathname}${url.search}\n`);
      } catch {
        // The log is a convenience; the request is not.
      }
    }
    return response ?? realFetch(input, init);
  };
}
