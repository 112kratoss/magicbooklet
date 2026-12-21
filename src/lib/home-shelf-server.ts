import 'server-only';

import { unstable_cache } from 'next/cache';

import { logBackendError } from '@/lib/backend-logger';
import {
  GENERATION_MODEL_CATALOG_SCHEMA_VERSION,
  type GenerationModelDescriptor,
} from '@/lib/generation-model-catalog';
import {
  loadPublishedGenerationModelCatalog,
  quotePublishedGenerationModel,
} from '@/lib/generation-model-catalog-store';
import { sanitizeWorkflowSettingsForRemix } from '@/lib/generation-input-media';
import type { FeedViewerRelations } from '@/lib/feed-visibility';
import {
  HOME_SHELF_MIN_CREATIONS,
  arrangeHomeShelf,
  poolHomeShelfCreations,
  selectHomeShelfActions,
  homeShelfPostTakesFreeRecipe,
  toHomeShelfCreation,
  type HomeShelfAction,
  type HomeShelfCreation,
  type HomeShelfItem,
  type HomeShelfPin,
  type HomeShelfPrice,
} from '@/lib/home-shelf';
import { HOME_SHELF_EARN_CARD_ENABLED, HOME_SHELF_PINS } from '@/lib/home-shelf-lineup';
import {
  HOME_SHELF_TREND_ACTIVITY_FILTER,
  HOME_SHELF_TREND_READ_ORDER,
  HOME_SHELF_TREND_STATS_COLUMNS,
  HOME_SHELF_TREND_WINDOWS,
  rankHomeShelfTrendingPosts,
  type HomeShelfTrendStatsRow,
} from '@/lib/home-shelf-trending';
import { loadBlockedCreatorIds } from '@/lib/moderation-service';
import { POST_RESOURCE_CREATOR_SHARE_PERCENT } from '@/lib/post-resource-commerce';
import { loadReferralProgramTerms } from '@/lib/referral-route-service';
import { createServiceClient } from '@/lib/server-helpers';
import type { ShowcaseFeedItem } from '@/lib/showcase';
import { getShowcaseFeedItemsByPostIds } from '@/lib/showcase-feed';
import { SHOWCASE_FEED_CACHE_TAG, SHOWCASE_FEED_REFRESH_TAG } from '@/lib/showcase-feed-cache';
import { loadViewerRelations } from '@/lib/showcase-feed-personalization';
import { loadWelcomeCreditAmount } from '@/lib/welcome-credit-program-server';
import { itemWithoutBlockedRemixCredit, remixCreditUserIds } from '../../ugc-mobile/lib/remix-credit/remix-credit';

/**
 * Server side of the "Make this" shelf (`home-shelf.ts`): reads the posts
 * trending this week (`home-shelf-trending.ts`) and the pinned ones, prices
 * each the way its creator page will, and works out which action cards a
 * viewer is offered. The web pages' loader degrades to an empty
 * shelf instead of throwing, as the other home loaders do: Home renders
 * without it. The app's loader throws instead, so the route answers an error
 * that neither the edge nor the app keeps, rather than an empty shelf both do.
 */

/** How long a built shelf is reused between rebuilds. */
export const HOME_SHELF_REVALIDATE_SECONDS = 300;

/**
 * Part of the build's cache key. The Data Cache outlives a deploy, so bump this
 * whenever what a build holds or which posts it lets in changes.
 */
const HOME_SHELF_BUILD_VERSION = 'home-shelf-creations-v7';

/**
 * How many trending posts a build checks: more than a row holds, since the
 * shelf's checks and each viewer's filter leave some out, and each creator page
 * fills its row with its own tool's first.
 */
export const HOME_SHELF_TRENDING_CANDIDATES = 30;

/**
 * The most rows the trending read takes (a post has two: its day and its week).
 * Far more than the posts acted on in a week today; past it, the read keeps
 * the rows with a qualifying act first (`HOME_SHELF_TREND_READ_ORDER`).
 */
const HOME_SHELF_TREND_ROWS_READ = 1000;

/** The shelf could not be read, or not filtered for its viewer; the app's route answers an error. */
export class HomeShelfUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HomeShelfUnavailableError';
  }
}

type FailureMode = 'empty' | 'throw';

/**
 * Who asked. No id is a signed-out visitor; a guest's id is read for its
 * blocks and feed choices but offered what a signed-out visitor is.
 */
export interface HomeShelfIdentity {
  viewerUserId: string | null;
  isAnonymous: boolean;
}

const SIGNED_OUT: HomeShelfIdentity = { viewerUserId: null, isAnonymous: false };

/** A creation card with the post it came from: the app's remix flow takes the post itself. */
export type HomeShelfCreationWithPost = HomeShelfCreation & { post: ShowcaseFeedItem };

/** What `/api/home/shelf` sends per item: creations carry their post for the app. */
export type HomeShelfApiItem = HomeShelfCreationWithPost | HomeShelfAction;

export interface ShelfGenerationRow {
  id: string;
  model: string | null;
  workflow_settings: Record<string, unknown> | null;
  share_input_media_for_remix: boolean | null;
}

/** The published catalogs a card's model must be in: the web's and the app's. */
interface ShelfCatalogs {
  web: GenerationModelDescriptor[];
  mobile: GenerationModelDescriptor[];
}

export interface HomeShelfCreationDependencies {
  /** The trending posts' ids, best first (`rankHomeShelfTrendingPosts`). */
  loadTrendingPostIds: () => Promise<string[]>;
  /** Which of these posts have a report still waiting in the moderation queue (`post_reports`). */
  loadOpenReportPostIds: (postIds: string[]) => Promise<Set<string>>;
  getPosts: (postIds: string[]) => Promise<ShowcaseFeedItem[]>;
  /** Which of these posts are versions of someone's paid recipe (`posts.remix_recipe_mode`). */
  loadPaidVersionPostIds: (postIds: string[]) => Promise<Set<string>>;
  loadGenerations: (generationIds: string[]) => Promise<ShelfGenerationRow[]>;
  loadCatalogs: () => Promise<ShelfCatalogs>;
  quote: typeof quotePublishedGenerationModel;
  loadWelcomeCredits: () => Promise<number | null>;
}

async function loadCatalogModels(platform: 'web' | 'mobile') {
  const snapshot = await loadPublishedGenerationModelCatalog({
    platform,
    schemaVersion: GENERATION_MODEL_CATALOG_SCHEMA_VERSION,
  });
  return snapshot.catalog.models;
}

const defaultCreationDependencies: HomeShelfCreationDependencies = {
  async loadTrendingPostIds() {
    let read = createServiceClient()
      .from('post_feed_stats')
      .select(HOME_SHELF_TREND_STATS_COLUMNS)
      .in('window_key', [...HOME_SHELF_TREND_WINDOWS])
      .or(HOME_SHELF_TREND_ACTIVITY_FILTER);
    for (const { column, ascending } of HOME_SHELF_TREND_READ_ORDER) read = read.order(column, { ascending });
    const { data, error } = await read.limit(HOME_SHELF_TREND_ROWS_READ);
    if (error) throw error;
    return rankHomeShelfTrendingPosts((data ?? []) as unknown as HomeShelfTrendStatsRow[], HOME_SHELF_TRENDING_CANDIDATES);
  },
  async loadOpenReportPostIds(postIds) {
    // Every report, wherever it was made: the feed's own count holds only those made from a
    // feed card. A report a moderator dismissed no longer holds a post back, and one they upheld
    // took the post down, so the posts read no longer finds it.
    const { data, error } = await createServiceClient()
      .from('post_reports')
      .select('post_id')
      .in('post_id', postIds)
      .eq('status', 'open');
    if (error) throw error;
    return new Set(((data ?? []) as Array<{ post_id: string }>).map((row) => row.post_id));
  },
  getPosts: (postIds) => getShowcaseFeedItemsByPostIds({ postIds, viewerUserId: null, countryCode: null }),
  async loadPaidVersionPostIds(postIds) {
    const { data, error } = await createServiceClient()
      .from('posts')
      .select('id')
      .in('id', postIds)
      .eq('remix_recipe_mode', 'paid');
    if (error) throw error;
    return new Set(((data ?? []) as Array<{ id: string }>).map((row) => row.id));
  },
  async loadGenerations(generationIds) {
    if (generationIds.length === 0) return [];
    const { data, error } = await createServiceClient()
      .from('generations')
      .select('id, model, workflow_settings, share_input_media_for_remix')
      .in('id', generationIds);
    if (error) throw error;
    return (data ?? []) as ShelfGenerationRow[];
  },
  async loadCatalogs() {
    const [web, mobile] = await Promise.all([loadCatalogModels('web'), loadCatalogModels('mobile')]);
    return { web, mobile };
  },
  quote: quotePublishedGenerationModel,
  loadWelcomeCredits: loadWelcomeCreditAmount,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * The settings every editor opens the remix with, or null when they would not
 * open with the same ones. The web's editors restore the generation's top-level
 * values; the app's reads a value under `settings` first and puts a control's
 * default in place of a boolean or number stored as text ("false", "4"), which
 * the web's would send on as text. Either way the card goes without a price
 * rather than show one an editor would not.
 */
export function remixQuoteSettings(
  descriptor: GenerationModelDescriptor,
  stored: Record<string, unknown>,
): Record<string, unknown> | null {
  // Without shared inputs the remix opens without the creator's media.
  const visible = sanitizeWorkflowSettingsForRemix(stored, 'without-inputs');
  const nested = isRecord(visible.settings) ? visible.settings : {};

  for (const control of descriptor.controls) {
    const value = visible[control.key];
    if (control.key in nested && nested[control.key] !== value) return null;
    if (typeof value === 'string' && (control.type === 'boolean' || control.type === 'integer')) return null;
  }

  return visible;
}

/**
 * The card's model and price, or null when the post should not be on the
 * shelf: a generation with no saved recipe opens an editor on its default model
 * (template outputs are saved that way), and a model missing from either
 * published catalog would open a creator that cannot run it.
 */
async function describeShelfPost(
  post: ShowcaseFeedItem,
  generation: ShelfGenerationRow | undefined,
  catalogs: ShelfCatalogs,
  quote: HomeShelfCreationDependencies['quote'],
): Promise<{ modelName: string; price: HomeShelfPrice | null } | null> {
  const kind = post.remixTarget;
  const stored = isRecord(generation?.workflow_settings) ? generation.workflow_settings : {};
  const modelId = typeof stored.model === 'string' ? stored.model.trim() : '';
  if (!generation || !modelId || (kind !== 'image' && kind !== 'video' && kind !== 'motion')) return null;

  const descriptor = catalogs.web.find((model) => model.id === modelId && model.kind === kind);
  const inAppCatalog = catalogs.mobile.some((model) => model.id === modelId && model.kind === kind);
  if (!descriptor || !inAppCatalog) return null;

  if (kind === 'motion') return { modelName: descriptor.displayName, price: { kind: 'clip-length' } };
  // A creator who shared their inputs hands them to every remix, and the editor
  // prices them; the shelf does not count them, so it shows no price rather
  // than a lower one (and never "Free to try" on it).
  if (generation.share_input_media_for_remix === true) return { modelName: descriptor.displayName, price: null };
  const settings = remixQuoteSettings(descriptor, stored);
  if (!settings) return { modelName: descriptor.displayName, price: null };

  try {
    const quoted = await quote({
      kind,
      modelId: descriptor.id,
      settings,
    }, { platform: 'web' });
    return { modelName: descriptor.displayName, price: { kind: 'credits', credits: quoted.costCredits } };
  } catch {
    return { modelName: descriptor.displayName, price: null };
  }
}

/**
 * The trending posts a build reads: the ranked ones less any with a report
 * still waiting in the moderation queue, which the shelf is no place to show
 * meanwhile. Throws if either read fails, so no unchecked post gets through.
 */
async function loadTrendingCandidates(resolved: HomeShelfCreationDependencies): Promise<string[]> {
  const ranked = await resolved.loadTrendingPostIds();
  if (ranked.length === 0) return ranked;
  const reported = await resolved.loadOpenReportPostIds(ranked);
  return ranked.filter((postId) => !reported.has(postId));
}

/**
 * Every qualifying post as a shelf card with its post, in the shelf's order
 * (`poolHomeShelfCreations`): the trending ones, best first and one per
 * creator, then the pins. A trending read that fails leaves the pins. Not
 * capped: a viewer's own filter runs after this shared build, then the Home
 * shelf caps what is left (`arrangeHomeShelf`) and each creator page picks its
 * own tool's first (`loadCreatorStartPosts`), so a post dropped for one viewer
 * lets the next one in. Uncached: `loadHomeShelfCreations` is the cached entry
 * point.
 */
export async function buildHomeShelfCreations(
  pins: readonly HomeShelfPin[],
  dependencies: Partial<HomeShelfCreationDependencies> = {},
): Promise<HomeShelfCreationWithPost[]> {
  const resolved = { ...defaultCreationDependencies, ...dependencies };
  const pinByPostId = new Map<string, HomeShelfPin>();
  for (const pin of pins) {
    if (pin.postId && !pinByPostId.has(pin.postId)) pinByPostId.set(pin.postId, pin);
  }

  // The posts read waits for the trending ids. The catalogs read is joined
  // only once the posts are in, so it is given a handler now: a posts read that
  // fails would otherwise leave its rejection unhandled.
  const trendingRead = loadTrendingCandidates(resolved).catch((error) => {
    logBackendError('home_shelf_trending_load_failed', { error });
    return [] as string[];
  });
  const catalogsRead = resolved.loadCatalogs();
  catalogsRead.catch(() => undefined);
  const welcomeRead = resolved.loadWelcomeCredits().catch((error) => {
    logBackendError('home_shelf_welcome_credits_load_failed', { error });
    return null;
  });
  const trendingIds = await trendingRead;
  const pinnedIds = [...pinByPostId.keys()];
  const postIds = [...new Set([...trendingIds, ...pinnedIds])];
  if (postIds.length === 0) return [];

  const posts = await resolved.getPosts(postIds);
  const postById = new Map(posts.map((post) => [post.id, post]));
  const generationIds = posts.flatMap((post) => (post.generationId ? [post.generationId] : []));
  // A free recipe on a version of someone's paid recipe is never given away (owner, 2026-11-05:
  // paid stays paid; `post-resource-bundle-free-unlock-service.ts`), so a card that takes one
  // would open a creator with nothing restored. Asked only of the posts whose remix comes with a
  // free recipe; if the read fails, they are left out.
  const freeRecipePostIds = posts.filter((post) => homeShelfPostTakesFreeRecipe(post)).map((post) => post.id);
  const paidVersionsRead = freeRecipePostIds.length === 0
    ? Promise.resolve(new Set<string>())
    : resolved.loadPaidVersionPostIds(freeRecipePostIds).catch((error) => {
      logBackendError('home_shelf_recipe_terms_load_failed', { error });
      return new Set(freeRecipePostIds);
    });
  const [generations, catalogs, welcomeCredits, paidVersionIds] = await Promise.all([
    resolved.loadGenerations(generationIds),
    catalogsRead,
    welcomeRead,
    paidVersionsRead,
  ]);
  const generationById = new Map(generations.map((generation) => [generation.id, generation]));

  // Each post once: a pinned one with its pin's badge, a trending one with none.
  const cardByPostId = new Map<string, HomeShelfCreationWithPost | null>(await Promise.all(postIds.map(async (
    postId,
  ): Promise<[string, HomeShelfCreationWithPost | null]> => {
    const post = postById.get(postId);
    if (!post || paidVersionIds.has(postId)) return [postId, null];
    const facts = await describeShelfPost(
      post,
      post.generationId ? generationById.get(post.generationId) : undefined,
      catalogs,
      resolved.quote,
    );
    const creation = facts
      ? toHomeShelfCreation(post, pinByPostId.get(postId) ?? { postId }, { ...facts, welcomeCredits })
      : null;
    return [postId, creation ? { ...creation, post } : null];
  })));
  const cards = (ids: readonly string[]) => ids.flatMap((id) => {
    const card = cardByPostId.get(id);
    return card ? [card] : [];
  });

  return poolHomeShelfCreations(cards(trendingIds), cards(pinnedIds));
}

/**
 * Shared by every viewer and both clients: the cards depend only on the pins
 * and what is trending, so one build serves all of them between rebuilds, and
 * each rebuild picks up what has risen since. The pins are part of the key, so
 * a deploy that changes them never reads an old build, and so is the build
 * version, for a deploy that changes the rules. It carries the feed's tag: a
 * moderation take-down, an archive or a delete invalidates it
 * (`invalidateShowcaseFeedCache`), and drops the post from the shelf at once.
 * A build that throws is not kept.
 */
const loadCachedHomeShelfCreations = unstable_cache(
  async (pinsKey: string) => buildHomeShelfCreations(JSON.parse(pinsKey) as HomeShelfPin[]),
  [HOME_SHELF_BUILD_VERSION],
  { revalidate: HOME_SHELF_REVALIDATE_SECONDS, tags: [SHOWCASE_FEED_CACHE_TAG, SHOWCASE_FEED_REFRESH_TAG] },
);

/**
 * Whether enough posts are pinned for a shelf at all: the one place this is
 * decided, read by the signed-in page before it holds the row's place. The
 * pins are what fills the row in a week when nothing is trending, so fewer than
 * three turns the shelf off, trending posts and all.
 */
export function homeShelfHasEnoughPins(): boolean {
  return HOME_SHELF_PINS.length >= HOME_SHELF_MIN_CREATIONS;
}

async function loadHomeShelfCreations(failure: FailureMode): Promise<HomeShelfCreationWithPost[]> {
  if (!homeShelfHasEnoughPins()) return [];
  try {
    return await loadCachedHomeShelfCreations(JSON.stringify(HOME_SHELF_PINS));
  } catch (error) {
    logBackendError('home_shelf_creations_load_failed', { error });
    if (failure === 'throw') throw new HomeShelfUnavailableError('The shelf could not be read.');
    return [];
  }
}

/**
 * What the feed leaves out for this viewer leaves the shelf too: creators with
 * a block either way, creators they hid, posts they marked Not interested, and
 * posts they reported. Their own posts stay: remaking your own creation is fine.
 */
function isExcludedForViewer(post: ShowcaseFeedItem, relations: FeedViewerRelations): boolean {
  const creatorId = post.creator?.id ?? null;
  if (creatorId && (relations.blockedCreatorIds.has(creatorId) || relations.hiddenCreatorIds.has(creatorId))) {
    return true;
  }
  return relations.hiddenPostIds.has(post.id) || relations.reportedPostIds.has(post.id);
}

/** Whether the member has a post on the feed: public, live, not hidden. */
async function hasPublicPost(viewerUserId: string): Promise<boolean> {
  const { data, error } = await createServiceClient()
    .from('posts')
    .select('id')
    .eq('user_id', viewerUserId)
    .eq('visibility', 'public')
    .eq('review_status', 'visible')
    .is('archived_at', null)
    .limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}

async function loadMemberActions(viewerUserId: string): Promise<HomeShelfAction[]> {
  const [hasPosted, terms] = await Promise.all([hasPublicPost(viewerUserId), loadReferralProgramTerms()]);
  return selectHomeShelfActions({ hasPosted }, {
    referral: terms
      ? { inviterPercent: terms.inviterPercent, inviteePercent: terms.inviteeFirstPurchasePercent }
      : null,
    earnEnabled: HOME_SHELF_EARN_CARD_ENABLED,
    creatorSharePercent: POST_RESOURCE_CREATOR_SHARE_PERCENT,
  });
}

interface ViewerShelf {
  creations: HomeShelfCreationWithPost[];
  actions: HomeShelfAction[];
}

/**
 * Every creation the shelf may show one viewer, each with its post, in the
 * shelf's order and uncapped, with the offers a member is made. The shared
 * build is filtered through the feed's own read of the viewer's relations
 * (`loadViewerRelations`), and like the feed, a read that fails shows nothing
 * rather than an unverified creator. A member's offers are read only when
 * there is a shelf to put them in.
 */
async function loadViewerShelf(
  identity: HomeShelfIdentity,
  failure: FailureMode,
  { withOffers = true, withFreeRecipePosts = true }: { withOffers?: boolean; withFreeRecipePosts?: boolean } = {},
): Promise<ViewerShelf> {
  const built = await loadHomeShelfCreations(failure);
  // Left out before the count and the cap, so the shelf is judged, and the
  // next post let in, on what this reader is shown.
  const creations = withFreeRecipePosts ? built : built.filter((creation) => !homeShelfPostTakesFreeRecipe(creation.post));
  if (creations.length < HOME_SHELF_MIN_CREATIONS || !identity.viewerUserId) {
    return { creations, actions: [] };
  }

  const viewerUserId = identity.viewerUserId;
  const [relations, actions] = await Promise.all([
    // Logs and answers null on a failed read.
    loadViewerRelations({
      followingCreatorIds: new Set(),
      items: creations.map((creation) => creation.post),
      serviceClient: createServiceClient(),
      viewerUserId,
    }),
    identity.isAnonymous || !withOffers
      ? Promise.resolve([])
      : loadMemberActions(viewerUserId).catch((error) => {
          // The offers wait for the next visit; the creations still render.
          logBackendError('home_shelf_actions_load_failed', { error });
          return [] as HomeShelfAction[];
        }),
  ]);
  if (!relations) {
    if (failure === 'throw') throw new HomeShelfUnavailableError('The shelf could not be filtered for its viewer.');
    return { creations: [], actions: [] };
  }

  const visible = creations.filter((creation) => !isExcludedForViewer(creation.post, relations));
  return { creations: await withoutBlockedCredits(visible, relations, viewerUserId), actions };
}

/** The Home shelf for one viewer, each creation with its post: the first six of theirs, and their offers. */
async function loadHomeShelfForViewer(
  identity: HomeShelfIdentity,
  failure: FailureMode,
  options: { withFreeRecipePosts?: boolean } = {},
): Promise<Array<HomeShelfCreationWithPost | HomeShelfAction>> {
  const { creations, actions } = await loadViewerShelf(identity, failure, options);
  return arrangeHomeShelf(creations, actions);
}

/**
 * The shelf's posts are its shared build, for every viewer alike, so their remix
 * credits name everyone (owner, 2026-11-05). For this viewer they name nobody a
 * block stands between them and the viewer, as the feed's viewer pass leaves its
 * cards: the people the credits name are asked about here (the posts' creators
 * were, above). A read that fails leaves the credits out rather than risk a name.
 */
async function withoutBlockedCredits(
  creations: HomeShelfCreationWithPost[],
  relations: FeedViewerRelations,
  viewerUserId: string | null,
): Promise<HomeShelfCreationWithPost[]> {
  if (!viewerUserId) return creations;
  const creditIds = [...new Set(creations.flatMap((creation) => remixCreditUserIds(creation.post.remixCredit)))]
    .filter((id) => !relations.blockedCreatorIds.has(id));
  let blocked: Set<string> | null = relations.blockedCreatorIds;
  if (creditIds.length > 0) {
    try {
      const creditBlocks = await loadBlockedCreatorIds({ adminSupabase: createServiceClient(), creatorIds: creditIds, viewerUserId });
      blocked = new Set([...relations.blockedCreatorIds, ...creditBlocks]);
    } catch (error) {
      logBackendError('home_shelf_credit_blocks_load_failed', { error });
      blocked = null;
    }
  }
  return creations.map((creation) => {
    if (!creation.post.remixCredit) return creation;
    let post: ShowcaseFeedItem;
    if (blocked) {
      const blockedIds = blocked;
      post = itemWithoutBlockedRemixCredit(creation.post, (id) => blockedIds.has(id));
    } else {
      post = { ...creation.post };
      delete post.remixCredit;
    }
    return post === creation.post ? creation : { ...creation, post };
  });
}

export function withoutPost({ post, ...creation }: HomeShelfCreationWithPost): HomeShelfCreation {
  void post;
  return creation;
}

/** The shelf as the web pages render it; no full posts reach the client. The signed-out page passes no viewer. */
export async function loadHomeShelf(identity: HomeShelfIdentity = SIGNED_OUT): Promise<HomeShelfItem[]> {
  const items = await loadHomeShelfForViewer(identity, 'empty');
  return items.map((item) => (item.kind === 'creation' ? withoutPost(item) : item));
}

/**
 * The shelf's shared build, for every viewer alike (none where there are too few
 * pins or it cannot be read): what the creators' remix forecasts are keyed by,
 * so a viewer's hides and blocks never make a build of their own.
 */
export async function loadSharedHomeShelfCreations(): Promise<HomeShelfCreationWithPost[]> {
  return loadHomeShelfCreations('empty');
}

/**
 * Every creation the shelf may show one viewer, each with its post, in the
 * shelf's order and uncapped, without the offers: the creators' "Start from a
 * post" (`creator-start-posts-server.ts`), which picks its own tool's first.
 * Empty where the web pages' shelf would draw nothing.
 */
export async function loadHomeShelfCreationsWithPosts(identity: HomeShelfIdentity): Promise<HomeShelfCreationWithPost[]> {
  const { creations } = await loadViewerShelf(identity, 'empty', { withOffers: false });
  return creations.length >= HOME_SHELF_MIN_CREATIONS ? creations : [];
}

/**
 * The shelf with each creation's post, from the read that throws
 * `HomeShelfUnavailableError` where the web pages' loader would draw nothing.
 * It has two readers, and each says which shelf it draws:
 *
 * - `/api/home/shelf`, the app's shelf. The posts whose remix comes with a free
 *   recipe (owner, 2026-11-13: they are on the shelf) go only to an app that
 *   asks for them (`HOME_SHELF_FREE_RECIPES_PARAM`): its member's tap takes the
 *   recipe, and its creator takes it for a guest who signs up from the card.
 *   An installed app from before cannot, so it is sent the shelf without them.
 * - the signed-out web page (`anonymous-home-data.ts`), with them: it reads
 *   here for the throw, so that its own cache never keeps a failed read, and
 *   its cards open the web's creators, which take the recipe after sign-in.
 */
export async function loadHomeShelfForApi(
  identity: HomeShelfIdentity,
  { withFreeRecipePosts }: { withFreeRecipePosts: boolean },
): Promise<HomeShelfApiItem[]> {
  return loadHomeShelfForViewer(identity, 'throw', { withFreeRecipePosts });
}
