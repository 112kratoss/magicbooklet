import { coverNsfwContent } from '@/lib/nsfw-content';
import { loadNsfwPostIds, hasNsfwReveal } from '@/lib/nsfw-content-server';
import 'server-only';
import { createShowcaseLoadTiming } from '@/lib/showcase-load-timing';
import { logBackendError } from '@/lib/backend-logger';

import { unstable_cache } from 'next/cache';

import { getCreatorDisplayName } from '@/lib/profile';
import {
  deriveTitleFromBody,
  getMarketplaceAssetSummaryHydration,
  getPostMediaKind,
  isMissingPostTextColumnsError,
  isMissingPostsSchemaError,
  normalizeLegacyPostFormat,
  resolvePostMediaUrl,
} from '@/lib/posts-server';
import {
  buildLegacyPostMediaItems,
  loadPostMediaItemsMap,
  splitProjectMedia,
  type PostMediaSummary,
} from '@/lib/post-media';
import {
  createServiceClient,
  resolveOwnedStoredMediaUrl,
} from '@/lib/server-helpers';
import {
  countGenerationRecipeReferenceItemsByPostId,
  getPostResourceBundlePriceQuote,
} from '@/lib/post-resource-bundles-server';
import {
  addPostResourceItemCountsToLockedPreview,
  isMediaPostWithoutCreation,
  resolvePostRemixCapability,
} from '@/lib/post-resource-bundles';
import { loadPostCreationAnchors } from '@/lib/post-creation-items';
import {
  coverNeedsGenerationPreview,
  graftGenerationPreviewOntoCover,
  loadGenerationPreviewInfoMap,
  type GenerationPreviewInfo,
} from '@/lib/generation-preview-info';
import { toUsablePreviewSize } from '@/lib/preview-dimensions';
import { loadPublicGenerationSetupCatalog, publicPostGenerationSetup } from '@/lib/public-generation-setup';
import { isLinkOnlyPostRemixClosed } from '@/lib/remix-access';
import {
  MAGICBOOKLET_SOURCE_KIND,
  normalizeShowcaseSourceKind,
  sanitizeShowcaseFeedPage,
  type RawShowcaseSourceKind,
  type ShowcaseCategory,
  type ShowcaseFeedItem,
  type ShowcaseFeedPage,
  type ShowcaseResourceFilter,
  type ShowcaseItemCategory,
  type ShowcasePostFormat,
  type ShowcaseSort,
  type ShowcaseUnlockFilter,
} from '@/lib/showcase';
import { slugifySourceTool } from '@/lib/source-tools';
import {
  getPersonalizedShowcaseFeedPage,
  prepareRankedShowcaseFeedSession,
  type PreparedRankedFeedSession,
} from '@/lib/showcase-feed-personalization';
import {
  storePreparedShowcaseFeedSession,
  takePreparedShowcaseFeedSession,
} from '@/lib/showcase-feed-read-ahead';
import { SHOWCASE_FEED_CACHE_TAG, SHOWCASE_FEED_REFRESH_TAG } from '@/lib/showcase-feed-cache';
import { sanitizePublicPostContent } from '@/lib/post-public-content';
import { loadBlockedCreatorIds } from '@/lib/moderation-service';
import {
  POST_REMIX_CREDIT_COLUMNS,
  loadRemixCreditParents,
  postRemixCredit,
  postRemixCreditUserIds,
  remixCreditCreator,
} from '@/lib/post-remix-credit';
import { itemWithoutBlockedRemixCredit, remixCreditUserIds } from '../../ugc-mobile/lib/remix-credit/remix-credit';
import {
  SHOWCASE_FEED_BASE_PAGE_REVALIDATE_SECONDS,
  SHOWCASE_FOR_YOU_BOOTSTRAP_REVALIDATE_SECONDS,
  shouldCacheIdentitylessForYouBootstrap,
  shouldCacheViewerNeutralShowcaseBasePage,
} from '@/lib/showcase-feed-cache-policy';

interface ProfileSummary {
  id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
}

export interface PostRow {
  id: string;
  output_url: string | null;
  showcase_asset_path: string | null;
  prompt: string | null;
  title: string | null;
  body: string | null;
  /** Selected by the by-id read only; feed pages leave it out. */
  description?: string | null;
  category: ShowcaseItemCategory;
  creation_mode?: 'motion' | null;
  post_format: ShowcasePostFormat;
  save_count: number | null;
  /** Lifetime views; the legacy fallback reads leave it out. */
  view_count?: number | null;
  remix_count: number | null;
  comment_count?: number | null;
  created_at: string;
  user_id: string | null;
  source_kind: RawShowcaseSourceKind;
  source_tool: string | null;
  source_tool_slug: string | null;
  review_status?: string | null;
  generation_id: string | null;
  /** The post's own "Allow remixes" (owner, 2026-11-05); absent from a legacy read, which allows them. */
  remixes_allowed?: boolean | null;
  /** Whom a remix post credits (`post-remix-credit.ts`); the legacy reads leave them out. */
  remix_parent_post_id?: string | null;
  remix_parent_user_id?: string | null;
  remix_origin_user_id?: string | null;
}

interface LegacyPostRow {
  id: string;
  output_url: string | null;
  showcase_asset_path: string | null;
  prompt: string | null;
  title: string | null;
  category: ShowcaseItemCategory;
  save_count: number | null;
  remix_count: number | null;
  created_at: string;
  user_id: string | null;
  source_kind: RawShowcaseSourceKind;
  source_tool: string | null;
  source_tool_slug?: string | null;
  generation_id: string | null;
}

interface LegacyGenerationRow {
  id: string;
  output_url: string | null;
  showcase_asset_path?: string | null;
  preview_url?: string | null;
  preview_width?: number | null;
  preview_height?: number | null;
  model: string;
  prompt: string | null;
  title: string | null;
  category: string | null;
  save_count: number | null;
  remix_count: number | null;
  created_at: string;
  user_id: string | null;
}

const FILTERED_FEED_BATCH_SIZE = 48;
type ShowcaseFeedHydrationCache = Map<string, ShowcaseFeedItem | null>;

function resolveItemCategory(category: string | null): ShowcaseItemCategory {
  if (category === 'video' || category === 'motion' || category === 'ugc-ad') return 'video';
  if (category === 'text') return 'text';

  return 'image';
}

async function resolveLegacyGenerationPreviewUrl(
  adminSupabase: ReturnType<typeof createServiceClient>,
  generation: Pick<LegacyGenerationRow, 'user_id' | 'preview_url' | 'category'>,
  mediaUrl: string
) {
  const previewSource = generation.preview_url || null;
  if (previewSource && generation.user_id) {
    return resolveOwnedStoredMediaUrl(adminSupabase, previewSource, generation.user_id);
  }

  return resolveItemCategory(generation.category) === 'image' ? mediaUrl : null;
}

/**
 * Sizes a cover that shows its linked generation (one synthesised for a post
 * with no `post_media` row, or a creation's row whose own poster the sweep has
 * not built yet) from that generation's recorded preview size.
 *
 * The graft sizes only the cover's `preview` descriptor, but the web carousel
 * reads the cover's own `width`/`height` alone and the app reads them first:
 * without them web Home starts the card at 4:5 and resizes it once the image
 * loads. The preview is a `fit: inside` resize of the output, so its ratio is
 * the output's. A size the cover already has always wins.
 */
function withGenerationCoverSize(
  mediaItems: PostMediaSummary[],
  generationInfo: GenerationPreviewInfo | null | undefined,
): PostMediaSummary[] {
  const cover = mediaItems[0];
  const size = toUsablePreviewSize(generationInfo?.previewWidth, generationInfo?.previewHeight);
  if (!cover || !size || toUsablePreviewSize(cover.width, cover.height)) return mediaItems;

  return [
    {
      ...cover,
      width: size.width,
      height: size.height,
      preview: toUsablePreviewSize(cover.preview.width, cover.preview.height)
        ? cover.preview
        : { ...cover.preview, width: size.width, height: size.height },
    },
    ...mediaItems.slice(1),
  ];
}

async function fetchPostRows(
  category: ShowcaseCategory,
  sort: ShowcaseSort,
  offset: number,
  limit: number,
  toolSlug: string | null,
  mediaRowsOnly = false,
): Promise<PostRow[] | null> {
  const adminSupabase = createServiceClient();
  let query = adminSupabase
    .from('posts')
    .select(`id, output_url, showcase_asset_path, prompt, title, body, category, creation_mode, post_format, save_count, view_count, remix_count, comment_count, created_at, user_id, source_kind, source_tool, source_tool_slug, review_status, generation_id, remixes_allowed, ${POST_REMIX_CREDIT_COLUMNS}`)
    .eq('visibility', 'public')
    .is('archived_at', null);

  if (category === 'text') {
    query = query.or('category.eq.text,post_format.eq.mixed');
  } else if (category === 'media' && mediaRowsOnly) {
    // The rows `media` keeps once hydrated, so a page of them is the page the
    // filtered scan built: media and mixed posts carry a cover (the
    // public-surface check) and text posts none, hydration drops a post that
    // is not `visible`, and an NSFW post is drawn covered, as a text card the
    // media check leaves out.
    query = query
      .neq('post_format', 'text')
      .eq('review_status', 'visible')
      .eq('is_nsfw', false);
  } else if (category !== 'all' && category !== 'media' && category !== 'image' && category !== 'video') {
    query = query.eq('category', category);
  }

  if (toolSlug) {
    query = query.eq('source_tool_slug', toolSlug);
  }

  if (sort === 'top-saves') {
    query = query
      .order('save_count', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });
  } else if (sort === 'top-remixes') {
    query = query
      .order('remix_count', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });
  } else {
    query = query
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });
  }

  const result = await query.range(offset, offset + limit - 1);

  if (isMissingPostTextColumnsError(result.error) || (result.error?.code === '42703' && `${result.error.message ?? ''}`.match(/source_tool_slug|review_status|creation_mode|remixes_allowed|view_count/))) {
    if (category === 'text') {
      return [];
    }

    let legacyQuery = adminSupabase
      .from('posts')
      .select('id, output_url, showcase_asset_path, prompt, title, category, save_count, remix_count, created_at, user_id, source_kind, source_tool, generation_id')
      .eq('visibility', 'public')
      .is('archived_at', null);

    if (category !== 'all' && category !== 'media' && category !== 'image' && category !== 'video') {
      legacyQuery = legacyQuery.eq('category', category);
    }

    if (sort === 'top-saves') {
      legacyQuery = legacyQuery
        .order('save_count', { ascending: false })
        .order('created_at', { ascending: false })
        .order('id', { ascending: false });
    } else if (sort === 'top-remixes') {
      legacyQuery = legacyQuery
        .order('remix_count', { ascending: false })
        .order('created_at', { ascending: false })
        .order('id', { ascending: false });
    } else {
      legacyQuery = legacyQuery
        .order('created_at', { ascending: false })
        .order('id', { ascending: false });
    }

    const legacyResult = await legacyQuery.range(offset, offset + limit - 1);
    if (legacyResult.error) {
      logBackendError('error_fetching_showcase_feed', { error: legacyResult.error });
      throw legacyResult.error;
    }

    return ((legacyResult.data ?? []) as LegacyPostRow[]).map((row) => ({
      ...row,
      body: null,
      post_format: normalizeLegacyPostFormat(row.category),
      source_tool_slug: slugifySourceTool(row.source_tool),
    }));
  }

  if (result.error) {
    if (isMissingPostsSchemaError(result.error)) {
      return null;
    }

    logBackendError('error_fetching_showcase_feed', { error: result.error });
    throw result.error;
  }

  return (result.data ?? []) as PostRow[];
}

async function fetchPostRowsByIds(
  postIds: string[],
  adminSupabase = createServiceClient()
): Promise<PostRow[] | null> {
  if (postIds.length === 0) return [];

  const result = await adminSupabase
    .from('posts')
    .select(`id, output_url, showcase_asset_path, prompt, title, body, category, creation_mode, post_format, save_count, view_count, remix_count, comment_count, created_at, user_id, source_kind, source_tool, source_tool_slug, review_status, generation_id, remixes_allowed, ${POST_REMIX_CREDIT_COLUMNS}`)
    .in('id', postIds)
    .eq('visibility', 'public')
    .is('archived_at', null);

  if (isMissingPostTextColumnsError(result.error) || (result.error?.code === '42703' && `${result.error.message ?? ''}`.match(/source_tool_slug|review_status|creation_mode|remixes_allowed|view_count/))) {
    const legacyResult = await adminSupabase
      .from('posts')
      .select('id, output_url, showcase_asset_path, prompt, title, category, save_count, remix_count, created_at, user_id, source_kind, source_tool, generation_id')
      .in('id', postIds)
      .eq('visibility', 'public')
      .is('archived_at', null);
    if (legacyResult.error) {
      if (isMissingPostsSchemaError(legacyResult.error)) return null;
      throw legacyResult.error;
    }
    const rowById = new Map(((legacyResult.data ?? []) as LegacyPostRow[]).map((row) => [row.id, row]));
    return postIds.flatMap((postId) => {
      const row = rowById.get(postId);
      return row ? [{
        ...row,
        body: null,
        creation_mode: null,
        post_format: normalizeLegacyPostFormat(row.category),
        source_tool_slug: slugifySourceTool(row.source_tool),
        review_status: 'visible',
      }] : [];
    });
  }

  if (result.error) {
    if (isMissingPostsSchemaError(result.error)) return null;
    throw result.error;
  }

  const rowById = new Map(((result.data ?? []) as PostRow[]).map((row) => [row.id, row]));
  return postIds.flatMap((postId) => {
    const row = rowById.get(postId);
    return row ? [row] : [];
  });
}

function itemMatchesFeedFilters(
  item: ShowcaseFeedItem,
  category: ShowcaseCategory,
  unlockFilter: ShowcaseUnlockFilter,
  resourceFilter: ShowcaseResourceFilter
): boolean {
  if (!itemMatchesCategory(item, category)) {
    return false;
  }

  return itemMatchesUnlockFilters(item, unlockFilter, resourceFilter);
}

function itemMatchesCategory(item: ShowcaseFeedItem, category: ShowcaseCategory): boolean {
  if (category === 'all') {
    return true;
  }

  if (category === 'media') {
    return Boolean(item.mediaItems?.length || item.mediaUrl);
  }

  if (category === 'image' || category === 'video') {
    return item.mediaItems?.some((mediaItem) => mediaItem.mediaKind === category)
      || item.mediaKind === category;
  }

  if (category === 'text') {
    return item.category === 'text' || item.postFormat === 'mixed';
  }

  return item.category === category;
}

function itemMatchesUnlockFilters(
  item: ShowcaseFeedItem,
  unlockFilter: ShowcaseUnlockFilter,
  resourceFilter: ShowcaseResourceFilter
): boolean {
  if (unlockFilter === 'with-unlock' && !item.asset) {
    return false;
  }

  if ((unlockFilter === 'free' || unlockFilter === 'paid') && item.asset?.accessMode !== unlockFilter) {
    return false;
  }

  if (resourceFilter !== 'all') {
    const resourceKinds = item.asset?.resourceKinds ?? (item.asset?.allowRemix ? ['remix'] : []);
    // `remix` means "you can remix it" on both clients: the app badges a post
    // with no recipe and an open remix "Remixable", so its Remixable chip has
    // to find that post. A recipe that keeps remix behind its unlock still
    // matches through its kinds.
    const remixIsOpen = resourceFilter === 'remix' && item.canRemix;
    if (!resourceKinds.includes(resourceFilter) && !remixIsOpen) {
      return false;
    }
  }

  return true;
}

function compareByTopSales(left: ShowcaseFeedItem, right: ShowcaseFeedItem) {
  return (right.asset?.salesCount ?? 0) - (left.asset?.salesCount ?? 0)
    || right.createdAt.localeCompare(left.createdAt)
    || right.id.localeCompare(left.id);
}

function isMissingShowcaseTopSalesRpcError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { code?: string; message?: string };
  return (
    candidate.code === '42883'
    || candidate.code === 'PGRST202'
    || Boolean(candidate.message?.includes('list_showcase_top_sales_post_ids'))
  );
}

/** Stays within the RPC's own LIMIT clamp of 101. */
const TOP_SALES_FILTER_SCAN_BATCH = 100;

async function getShowcaseTopSalesPage(params: {
  adminSupabase: ReturnType<typeof createServiceClient>;
  category: ShowcaseCategory;
  limit: number;
  offset: number;
  toolSlug: string | null;
  unlockFilter: ShowcaseUnlockFilter;
  resourceFilter: ShowcaseResourceFilter;
  hydrationCache?: ShowcaseFeedHydrationCache;
}): Promise<ShowcaseFeedPage | null> {
  const {
    adminSupabase,
    category,
    limit,
    offset,
    toolSlug,
    unlockFilter,
    resourceFilter,
    hydrationCache,
  } = params;
  if (typeof (adminSupabase as unknown as { rpc?: unknown }).rpc !== 'function') return null;

  if (resourceFilter === 'all' && category !== 'media') {
    // The unlock filter rides the RPC: it is pure column predicates on the
    // bundle join the function already makes.
    const { data, error } = await adminSupabase.rpc('list_showcase_top_sales_post_ids', {
      p_category: category,
      p_tool_slug: toolSlug,
      p_offset: offset,
      p_limit: limit + 1,
      p_unlock_filter: unlockFilter,
    });

    if (error) {
      if (isMissingShowcaseTopSalesRpcError(error)) return null;
      throw error;
    }

    const postIds = ((data ?? []) as Array<{ post_id?: string | null }>)
      .map((row) => row.post_id)
      .filter((postId): postId is string => Boolean(postId));
    const hasMore = postIds.length > limit;
    const pagePostIds = postIds.slice(0, limit);
    const rows = await fetchPostRowsByIds(pagePostIds, adminSupabase);
    if (rows === null) return null;

    const resolvedItems = await resolvePostRowsToFeedItems(rows, adminSupabase, hydrationCache);
    const itemById = new Map(resolvedItems.map((item) => [item.id, item]));
    const items = pagePostIds.flatMap((postId) => {
      const item = itemById.get(postId);
      return item ? [item] : [];
    });
    return {
      items,
      availableTools: buildAvailableTools(items),
      pageInfo: {
        hasMore,
        nextOffset: hasMore ? offset + limit : null,
        limit,
        offset,
      },
    };
  }

  // Media-presence and resource-kind filtering stay in JS — getPostResourceKinds is a
  // multi-fallback derivation over the bundle's resource JSON, and duplicating
  // it in SQL would fork business logic. What changed is why that no longer
  // forces a catalog scan: the old path had to fetch and hydrate every public
  // post because it sorted AFTER filtering. The RPC already returns ids in
  // global sales order, so filtering preserves that order and this loop can
  // stop as soon as it has a page worth of matches. The worst case (a filter
  // matching nothing) walks the same catalog the old scan always walked; the
  // common case reads a batch or two.
  const targetMatchCount = offset + limit + 1;
  const matchedItems: ShowcaseFeedItem[] = [];
  let scanOffset = 0;

  for (;;) {
    const { data, error } = await adminSupabase.rpc('list_showcase_top_sales_post_ids', {
      p_category: category === 'media' ? 'all' : category,
      p_tool_slug: toolSlug,
      p_offset: scanOffset,
      p_limit: TOP_SALES_FILTER_SCAN_BATCH,
      p_unlock_filter: unlockFilter,
    });

    if (error) {
      if (isMissingShowcaseTopSalesRpcError(error)) return null;
      throw error;
    }

    const batchIds = ((data ?? []) as Array<{ post_id?: string | null }>)
      .map((row) => row.post_id)
      .filter((postId): postId is string => Boolean(postId));
    if (batchIds.length === 0) break;
    scanOffset += batchIds.length;

    const rows = await fetchPostRowsByIds(batchIds, adminSupabase);
    if (rows === null) return null;

    const resolvedItems = await resolvePostRowsToFeedItems(rows, adminSupabase, hydrationCache);
    const itemById = new Map(resolvedItems.map((item) => [item.id, item]));
    for (const postId of batchIds) {
      const item = itemById.get(postId);
      // Media presence is determined after hydration, including attachments
      // on mixed posts. Re-check the remaining category and unlock predicates
      // from SQL here too, using the shared feed-filter semantics.
      if (item && itemMatchesFeedFilters(item, category, unlockFilter, resourceFilter)) {
        matchedItems.push(item);
      }
    }

    if (matchedItems.length >= targetMatchCount) break;
    if (batchIds.length < TOP_SALES_FILTER_SCAN_BATCH) break;
  }

  const items = matchedItems.slice(offset, offset + limit);
  const hasMore = matchedItems.length > offset + limit;
  return {
    items,
    // Built from the matches scanned so far, not the whole catalog — same
    // page-scoped property the unfiltered RPC path already has.
    availableTools: buildAvailableTools(matchedItems),
    pageInfo: {
      hasMore,
      nextOffset: hasMore ? offset + limit : null,
      limit,
      offset,
    },
  };
}

function buildAvailableTools(items: ShowcaseFeedItem[]) {
  const availableToolCounts = new Map<string, number>();
  for (const item of items) {
    if (item.sourceToolSlug) {
      availableToolCounts.set(item.sourceToolSlug, (availableToolCounts.get(item.sourceToolSlug) ?? 0) + 1);
    }
  }

  return Array.from(availableToolCounts.entries()).map(([slug, count]) => ({
    slug,
    label: items.find((item) => item.sourceToolSlug === slug)?.sourceTool ?? slug,
    count,
  }));
}

/**
 * The items a response serves, each recipe teaser counting what its unlock
 * adds from the creation's saved inputs, so the reel's "Recipe includes …" and
 * every card's chips name what the unlock gives (recipe reading review B3).
 * One read for the page, made once the page is cut, as a buyer would unlock
 * (the feed is the same for everyone): a scan hydrating batch after batch
 * waits on it once, and which posts a filter keeps is decided on what recipes
 * store, never on this best-effort read. A page with no published creation
 * recipe reads nothing, and a read that fails keeps the stored counts.
 */
export async function addCreationReferenceCountsToFeedItems(
  items: ShowcaseFeedItem[],
  adminSupabase: ReturnType<typeof createServiceClient>,
): Promise<ShowcaseFeedItem[]> {
  return applyCreationReferenceCounts(items, await readCreationReferenceCounts(items, adminSupabase));
}

type CreationReferenceCounts = Awaited<ReturnType<typeof countGenerationRecipeReferenceItemsByPostId>>;

/**
 * The posts `readCreationReferenceCounts` asks about: only a creation recipe
 * can gain any, and the read asks only of one whose creator shares the inputs
 * (the stored switch). Not the summary's `allowRemix`, which a post whose
 * "Allow remixes" is off reports false while its unlock still hands those
 * inputs over.
 */
function creationReferenceCountPostIds(items: ShowcaseFeedItem[]): string[] {
  return items.flatMap((item) => (
    item.generationId && item.asset?.lockedPreview ? [item.id] : []
  ));
}

/** The read behind `addCreationReferenceCountsToFeedItems`, of these items alone. */
async function readCreationReferenceCounts(
  items: ShowcaseFeedItem[],
  adminSupabase: ReturnType<typeof createServiceClient>,
): Promise<CreationReferenceCounts> {
  const postIds = creationReferenceCountPostIds(items);
  if (postIds.length === 0) {
    return new Map();
  }

  return countGenerationRecipeReferenceItemsByPostId({
    adminSupabase,
    postIds,
    ownerUserId: null,
  });
}

function applyCreationReferenceCounts(
  items: ShowcaseFeedItem[],
  creationReferenceCounts: CreationReferenceCounts,
): ShowcaseFeedItem[] {
  if (creationReferenceCounts.size === 0) {
    return items;
  }

  return items.map((item) => {
    const counts = creationReferenceCounts.get(item.id);
    if (!counts || !item.asset?.lockedPreview) {
      return item;
    }

    const lockedPreview = addPostResourceItemCountsToLockedPreview(item.asset.lockedPreview, counts);
    return {
      ...item,
      asset: {
        ...item.asset,
        lockedPreview,
        itemCounts: lockedPreview.itemCounts,
        resourceKinds: lockedPreview.resourceKinds,
      },
    };
  });
}

/** A page whose recipe teasers count what each unlock adds (B3). */
async function withCreationReferenceCounts(
  page: ShowcaseFeedPage,
  adminSupabase: ReturnType<typeof createServiceClient>,
): Promise<ShowcaseFeedPage> {
  return { ...page, items: await addCreationReferenceCountsToFeedItems(page.items, adminSupabase) };
}

export async function resolvePostRowsToFeedItems(
  rows: PostRow[],
  adminSupabase: ReturnType<typeof createServiceClient>,
  hydrationCache?: ShowcaseFeedHydrationCache,
  onPhaseTiming?: (phase: string, durationMs: number) => void,
  revealedNsfwIds: Set<string> = new Set(),
): Promise<ShowcaseFeedItem[]> {
  const timed = async <T>(phase: string, work: () => Promise<T>): Promise<T> => {
    const startedAt = performance.now();
    try { return await work(); }
    finally { onPhaseTiming?.(phase, performance.now() - startedAt); }
  };
  const visibleRows = rows.filter((row) => !row.review_status || row.review_status === 'visible');
  const pendingPostIds = new Set<string>();
  const rowsToHydrate = hydrationCache
    ? visibleRows.filter((row) => {
        if (hydrationCache.has(row.id) || pendingPostIds.has(row.id)) return false;
        pendingPostIds.add(row.id);
        return true;
      })
    : visibleRows;
  if (rowsToHydrate.length === 0) {
    return visibleRows.flatMap((row) => {
      const item = hydrationCache?.get(row.id);
      return item ? [item] : [];
    });
  }

  // A remix post's credit names people too (`post-remix-credit.ts`): read in the same profile query.
  const userIds = Array.from(new Set([
    ...rowsToHydrate.map((row) => row.user_id),
    ...postRemixCreditUserIds(rowsToHydrate),
  ].filter(Boolean))) as string[];
  const generationIds = Array.from(new Set(rowsToHydrate.map((row) => row.generation_id).filter(Boolean))) as string[];

  const loadProfiles = async () => {
    const profilesMap: Record<string, ProfileSummary> = {};
    if (userIds.length === 0) return profilesMap;

    const { data: profiles, error: profilesError } = await adminSupabase
      .from('profiles')
      .select('id, username, display_name, avatar_url')
      .in('id', userIds);

    if (profilesError) {
      logBackendError('error_fetching_showcase_creator_profiles', { error: profilesError });
    } else {
      for (const profile of profiles ?? []) {
        profilesMap[profile.id] = profile;
      }
    }
    return profilesMap;
  };

  // Each card carries its post's line (the settings its creator chose, owner 2026-11-03), built
  // from the creation's read below against the published catalog, which loads beside it.
  const generationSetupCatalog = generationIds.length > 0 ? loadPublicGenerationSetupCatalog() : null;
  const loadGenerationInfo = (mediaItemsPromise: Promise<Map<string, PostMediaSummary[]>>) =>
    loadGenerationPreviewInfoMap(adminSupabase, generationIds, {
      signPreviewFor: mediaItemsPromise.then((mediaItemsMap) => new Set(
        rowsToHydrate
          .filter((row) => row.generation_id && coverNeedsGenerationPreview(mediaItemsMap.get(row.id)))
          .map((row) => row.generation_id as string),
      )),
      ...(generationSetupCatalog ? { generationSetupCatalog } : {}),
    });

  const loadSourceTools = async () => {
    const sourceToolsMap = new Map<string, Array<{
      toolLabel: string;
      toolSlug?: string | null;
      modelLabel?: string | null;
      modelSlug?: string | null;
    }>>();
    try {
    const postIds = rowsToHydrate.map((row) => row.id);
    if (postIds.length === 0) return sourceToolsMap;
    const { data: sourceToolsRows, error: sourceToolsError } = await adminSupabase
      .from('post_source_tools')
      .select('post_id, tool_label, tool_slug, model_label, model_slug')
      .in('post_id', postIds)
      .order('sort_order', { ascending: true });
    if (sourceToolsError) {
      // Table may not exist yet; skip silently.
    } else {
      for (const row of (sourceToolsRows ?? []) as Array<{
        post_id: string; tool_label: string; tool_slug?: string | null;
        model_label?: string | null; model_slug?: string | null;
      }>) {
        const list = sourceToolsMap.get(row.post_id) ?? [];
        list.push({
          toolLabel: row.tool_label,
          toolSlug: row.tool_slug ?? null,
          modelLabel: row.model_label ?? null,
          modelSlug: row.model_slug ?? null,
        });
        if (!sourceToolsMap.has(row.post_id)) {
          sourceToolsMap.set(row.post_id, list);
        }
      }
    }
    } catch {
      // Non-critical; fall back to no source tools.
    }
    return sourceToolsMap;
  };

  const postIds = rowsToHydrate.map((row) => row.id);
  // What recipes store: what an unlock adds from a creation's inputs is
  // counted on the page a caller serves (addCreationReferenceCountsToFeedItems).
  // A post whose creator turned "Allow remixes" off sells no Remix with its
  // recipe (the review of phase 2): its card's chips, its reel line and the
  // Remix filter leave it out, as the marketplace does. Nor does a post with
  // media and no creation, which has nothing to remix (owner, 2026-11-17).
  // A post of several creations links none itself and has them to remix all the same
  // (`post_media.generation_id`): read only on a page that could hold such a post, and started
  // with the reads below. Only the recipes wait on it, since they are told which posts sell no
  // Remix; nothing else does.
  const creationAnchorsPromise = loadPostCreationAnchors(adminSupabase, rowsToHydrate);
  const assetHydrationPromise = timed('hydrate_bundles', async () => {
    const anchors = await creationAnchorsPromise;
    const remixesClosedPostIds = new Set(rowsToHydrate.flatMap((row) => (
      row.remixes_allowed === false || isMediaPostWithoutCreation({
        generationId: row.generation_id ?? anchors.get(row.id) ?? null,
        postFormat: row.post_format,
        category: row.category,
      })
        ? [row.id]
        : []
    )));
    return getMarketplaceAssetSummaryHydration(postIds, adminSupabase, { remixesClosedPostIds });
  });
  // Every read still starts together. Only the preview signing inside
  // `loadGenerationInfo` waits on the media rows, because only it needs to
  // know which covers already have a poster of their own — this function runs
  // once per batch inside the filtering scan below, so a sequential read here
  // would cost a round trip per batch.
  const mediaItemsPromise = timed('hydrate_media', () => loadPostMediaItemsMap(adminSupabase, postIds));
  const [
    profilesMap,
    { assetMap, unreadRecipePostIds },
    mediaItemsMap,
    sourceToolsMap,
    generationInfoMap,
    nsfwIds,
    remixCreditParents,
  ] = await Promise.all([
    timed('hydrate_profiles', loadProfiles),
    assetHydrationPromise,
    mediaItemsPromise,
    timed('hydrate_tools', loadSourceTools),
    timed('hydrate_generations', () => loadGenerationInfo(mediaItemsPromise)),
    // Needs only the ids, so it runs beside the reads above, not after them.
    loadNsfwPostIds(adminSupabase, postIds),
    // The posts remixed, beside the rest: their ids are on the rows. No query
    // at all for a batch with no remix in it.
    loadRemixCreditParents(adminSupabase, rowsToHydrate),
  ]);
  const creationAnchors = await creationAnchorsPromise;
  const remixCreditCreatorOf = (userId: string) => remixCreditCreator(profilesMap[userId]);

  const resolvedItems = await Promise.all(
    rowsToHydrate.map(async (post): Promise<ShowcaseFeedItem | null> => {
      let mediaItems = mediaItemsMap.get(post.id) ?? await buildLegacyPostMediaItems({
        supabase: adminSupabase,
        postId: post.id,
        row: post,
      });
      const generationInfo = post.generation_id ? generationInfoMap.get(post.generation_id) : null;
      // Read before the graft, which gives such a cover a poster of its own.
      const coverShowsGeneration = coverNeedsGenerationPreview(mediaItems);
      mediaItems = graftGenerationPreviewOntoCover(mediaItems, generationInfo);
      if (coverShowsGeneration) mediaItems = withGenerationCoverSize(mediaItems, generationInfo);
      const coverMedia = mediaItems[0] ?? null;
      const mediaUrl = coverMedia?.url ?? await resolvePostMediaUrl(adminSupabase, post);
      const mediaKind = coverMedia?.mediaKind ?? getPostMediaKind(post.category, post.post_format);
      if (post.post_format !== 'text' && !mediaUrl) {
        return null;
      }

      const profile = post.user_id ? profilesMap[post.user_id] : undefined;
      const asset = assetMap.get(post.id) ?? null;
      // A recipe that could not be read may sell this post's prompt, which the
      // post can still store from before it had one: served as a paid recipe
      // nobody has unlocked, never as a post without a recipe.
      const recipeUnread = !asset && unreadRecipePostIds.has(post.id);
      const publicContent = sanitizePublicPostContent({
        prompt: post.prompt?.trim() || '',
        body: post.body?.trim() || '',
        description: post.description?.trim() || '',
        hasRecipe: Boolean(asset) || recipeUnread,
        isPaidRecipe: asset?.accessMode === 'paid' || recipeUnread,
      });
      const body = publicContent.body;
      // A template result's reads as Studio's `template-workflow` (`loadGenerationPreviewInfoMap`).
      const model = post.generation_id
        ? generationInfo?.model ?? MAGICBOOKLET_SOURCE_KIND
        : post.source_kind === 'manual'
          ? 'manual'
          : post.source_tool ?? 'external';

      // Left out where the creation or the catalog could not be read: unknown, never none.
      const generationSetup = publicPostGenerationSetup(
        { postFormat: post.post_format, generationId: post.generation_id },
        generationInfo?.generationSetup,
      );

      // Built for everyone: a caller that knows the viewer leaves out anyone
      // blocked either way (attachViewerStateToFeed).
      const remixCredit = postRemixCredit(post, remixCreditParents, remixCreditCreatorOf);

      const remix = resolvePostRemixCapability({
        // A post of several creations links none itself: its items are what Remix opens, each
        // under the post's own recipe and switch (`mediaItems[n].creation`).
        generationId: post.generation_id
          ?? creationAnchors.get(post.id)
          ?? mediaItems.find((media) => media.creation)?.creation?.generationId
          ?? null,
        postFormat: post.post_format,
        category: post.category,
        creationMode: post.creation_mode,
        remixesAllowed: post.remixes_allowed,
        sourceKind: normalizeShowcaseSourceKind(post.source_kind),
        templateResult: generationInfo?.templateResult === true,
        resourceBundle: asset
          ? {
              // Built without a viewer, so nothing is unlocked here; a caller
              // that knows the viewer adds their access (attachViewerStateToFeed).
              viewerCanAccess: false,
              allowRemix: asset.allowRemix,
              items: asset.lockedPreview?.itemPreviews ?? [],
            }
          : recipeUnread
            ? { viewerCanAccess: false, allowRemix: false, items: [] }
            : null,
      });

      const item: ShowcaseFeedItem = {
        isNsfw: nsfwIds.has(post.id),
        nsfwRevealed: revealedNsfwIds.has(post.id),
        id: post.id,
        mediaUrl,
        mediaKind,
        mediaItems,
        model,
        title: post.title?.trim() || deriveTitleFromBody(body) || (post.post_format === 'text' ? 'Untitled Note' : 'Untitled Creation'),
        prompt: publicContent.prompt,
        body,
        // The creator's caption, which the web post page prints as its lede;
        // only a row read with the column (the by-id read) carries it.
        ...(post.description === undefined ? {} : { description: publicContent.description }),
        category: resolveItemCategory(post.category),
        creationMode: post.creation_mode ?? ((post.category as string) === 'motion' ? 'motion' : null),
        postFormat: post.post_format,
        saveCount: post.save_count || 0,
        ...(post.view_count === undefined ? {} : { viewCount: Math.max(0, Number(post.view_count) || 0) }),
        remixCount: post.remix_count || 0,
        commentCount: post.comment_count || 0,
        createdAt: post.created_at,
        creator: {
          id: profile?.id ?? post.user_id ?? null,
          username: profile?.username ?? null,
          name: getCreatorDisplayName({
            displayName: profile?.display_name ?? null,
            username: profile?.username ?? null,
          }),
          avatar: profile?.avatar_url ?? null,
        },
        sourceKind: normalizeShowcaseSourceKind(post.source_kind),
        sourceTool: post.source_tool,
        sourceToolSlug: post.source_tool_slug ?? slugifySourceTool(post.source_tool),
        sourceTools: sourceToolsMap.get(post.id),
        generationId: post.generation_id,
        asset,
        canRemix: remix.capability === 'public' && remix.target !== 'workflow' && remix.target !== 'text_template',
        remixCapability: remix.capability,
        remixTarget: remix.target,
        ...(generationSetup ? { generationSetup } : {}),
        ...(remixCredit ? { remixCredit } : {}),
      };
      return nsfwIds.has(post.id) && !revealedNsfwIds.has(post.id) ? coverNsfwContent(item) : item;
    })
  );

  if (!hydrationCache) {
    return resolvedItems.filter((item): item is ShowcaseFeedItem => item !== null);
  }

  resolvedItems.forEach((item, index) => {
    const postId = rowsToHydrate[index]?.id;
    if (postId) hydrationCache.set(postId, item);
  });
  return visibleRows.flatMap((row) => {
    const item = hydrationCache.get(row.id);
    return item ? [item] : [];
  });
}

async function collectFilteredFeedItems(params: {
  category: ShowcaseCategory;
  sort: ShowcaseSort;
  offset: number;
  limit: number;
  toolSlug: string | null;
  unlockFilter: ShowcaseUnlockFilter;
  resourceFilter: ShowcaseResourceFilter;
  adminSupabase: ReturnType<typeof createServiceClient>;
  hydrationCache?: ShowcaseFeedHydrationCache;
}): Promise<ShowcaseFeedPage | null> {
  const {
    category,
    sort,
    offset,
    limit,
    toolSlug,
    unlockFilter,
    resourceFilter,
    adminSupabase,
    hydrationCache,
  } = params;
  const matchingItems: ShowcaseFeedItem[] = [];
  const batchSize = Math.max(FILTERED_FEED_BATCH_SIZE, limit * 4);
  const targetMatchCount = offset + limit + 1;
  const mustScanAllCandidates = sort === 'top-sales';
  let scanOffset = 0;
  let exhausted = false;

  while (!exhausted && (mustScanAllCandidates || matchingItems.length < targetMatchCount)) {
    const rows = await fetchPostRows(category, sort, scanOffset, batchSize, toolSlug);
    if (rows === null) {
      return null;
    }

    exhausted = rows.length < batchSize;
    scanOffset += rows.length;

    if (rows.length === 0) {
      break;
    }

    const items = await resolvePostRowsToFeedItems(rows, adminSupabase, hydrationCache);
    matchingItems.push(
      ...items.filter((item) => itemMatchesFeedFilters(item, category, unlockFilter, resourceFilter))
    );
  }

  if (sort === 'top-sales') {
    matchingItems.sort(compareByTopSales);
  }

  const items = matchingItems.slice(offset, offset + limit);
  const hasMore = matchingItems.length > offset + limit;

  return {
    items,
    availableTools: buildAvailableTools(matchingItems),
    pageInfo: {
      hasMore,
      nextOffset: hasMore ? offset + limit : null,
      limit,
      offset,
    },
  };
}

/**
 * A sort lane's page, its recipe teasers counted once it is cut (B3). For
 * you's pool builds on `buildShowcaseFeedPage` and counts its own page.
 */
async function getShowcaseFeedPageBase(
  category: ShowcaseCategory,
  sort: ShowcaseSort,
  offset: number,
  limit: number,
  toolSlug: string | null,
  unlockFilter: ShowcaseUnlockFilter,
  resourceFilter: ShowcaseResourceFilter,
): Promise<ShowcaseFeedPage> {
  return withCreationReferenceCounts(
    await buildShowcaseFeedPage(category, sort, offset, limit, toolSlug, unlockFilter, resourceFilter),
    createServiceClient(),
  );
}

/**
 * Whether `buildShowcaseFeedPage` fills a page by scanning batches of rows and
 * keeping those that match once hydrated (`collectFilteredFeedItems`: as many
 * round trips as it takes to find enough), rather than with one ranged read.
 */
function showcaseFeedPageNeedsFilteredScan({
  category,
  sort,
  unlockFilter,
  resourceFilter,
  mediaRowsOnly,
}: {
  category: ShowcaseCategory;
  sort: ShowcaseSort;
  unlockFilter: ShowcaseUnlockFilter;
  resourceFilter: ShowcaseResourceFilter;
  mediaRowsOnly: boolean;
}) {
  return sort === 'top-sales'
    || unlockFilter !== 'all'
    || resourceFilter !== 'all'
    || (category === 'media' && !mediaRowsOnly)
    || category === 'image'
    || category === 'video';
}

/**
 * A page as its posts and recipes store them, nothing counted from creations'
 * inputs. `forYouPool` is set only when For you fills its candidate pool from
 * this page.
 */
async function buildShowcaseFeedPage(
  category: ShowcaseCategory,
  sort: ShowcaseSort,
  offset: number,
  limit: number,
  toolSlug: string | null,
  unlockFilter: ShowcaseUnlockFilter,
  resourceFilter: ShowcaseResourceFilter,
  forYouPool?: { hydrationCache: ShowcaseFeedHydrationCache },
): Promise<ShowcaseFeedPage> {
  const adminSupabase = createServiceClient();
  const hydrationCache = forYouPool?.hydrationCache;
  // Every top-sales variant goes through the RPC now, filters included. A null
  // means the database has not applied the function yet, and the legacy scan
  // below still serves those.
  if (sort === 'top-sales') {
    const topSalesPage = await getShowcaseTopSalesPage({
      adminSupabase,
      category,
      limit,
      offset,
      toolSlug,
      unlockFilter,
      resourceFilter,
      hydrationCache,
    });
    if (topSalesPage) return topSalesPage;
  }

  // A sort lane's `media` page with nothing else to filter reads its rows in
  // SQL (fetchPostRows), one ranged query, instead of scanning from the top
  // and hydrating every earlier page again. For you's pool keeps the scan,
  // which fills it to its target whatever hydration drops: the ranked lane's
  // candidates are left exactly as they were.
  const mediaRowsOnly = category === 'media'
    && !forYouPool
    && unlockFilter === 'all'
    && resourceFilter === 'all'
    && !toolSlug;

  const needsFilteredScan = showcaseFeedPageNeedsFilteredScan({
    category,
    sort,
    unlockFilter,
    resourceFilter,
    mediaRowsOnly,
  });

  if (needsFilteredScan) {
    const filteredPage = await collectFilteredFeedItems({
      category,
      sort,
      offset,
      limit,
      toolSlug,
      unlockFilter,
      resourceFilter,
      adminSupabase,
      hydrationCache,
    });

    if (filteredPage === null) {
      return getLegacyShowcaseFeedPageBase(category, sort, offset, limit);
    }

    return filteredPage;
  }

  const posts = await fetchPostRows(category, sort, offset, limit + 1, toolSlug, mediaRowsOnly);
  if (posts === null) {
    return getLegacyShowcaseFeedPageBase(category, sort, offset, limit);
  }

  const hasMore = posts.length > limit;
  const resolvedItems = await resolvePostRowsToFeedItems(
    posts.slice(0, limit),
    adminSupabase,
    hydrationCache,
  );
  const items = resolvedItems.filter((item) => itemMatchesCategory(item, category));

  return {
    items,
    availableTools: buildAvailableTools(items),
    pageInfo: {
      hasMore,
      nextOffset: hasMore ? offset + limit : null,
      limit,
      offset,
    },
  };
}


async function fetchLegacyGenerationRows(
  adminSupabase: ReturnType<typeof createServiceClient>,
  category: ShowcaseCategory,
  sort: ShowcaseSort,
  offset: number,
  limit: number
) {
  if (category === 'text') {
    return [] as LegacyGenerationRow[];
  }

  // Single canonical column list. This used to be a probe ladder that led with
  // a retired `thumbnail_url` column, so every legacy showcase read logged a
  // guaranteed 42703 before falling back — noise that would bury a real schema
  // fault. The preview columns have long since shipped; a missing column here
  // is now a genuine error and must surface.
  const generationSelect = 'id, output_url, showcase_asset_path, preview_url, preview_width, preview_height, model, prompt, title, category, save_count, remix_count, created_at, user_id';

  const buildQuery = (selectClause: string) => {
    let query = adminSupabase
      .from('generations')
      .select(selectClause)
      .eq('is_public', true)
      .eq('status', 'succeeded');

    if (category !== 'all' && category !== 'media') {
      query = query.eq('category', category);
    }

    if (sort === 'top-saves') {
      query = query
        .order('save_count', { ascending: false })
        .order('created_at', { ascending: false })
        .order('id', { ascending: false });
    } else if (sort === 'top-remixes') {
      query = query
        .order('remix_count', { ascending: false })
        .order('created_at', { ascending: false })
        .order('id', { ascending: false });
    } else {
      query = query
        .order('created_at', { ascending: false })
        .order('id', { ascending: false });
    }

    return query.range(offset, offset + limit);
  };

  const result = await buildQuery(generationSelect);

  if (result.error) {
    logBackendError('error_fetching_legacy_showcase_feed', { error: result.error });
    throw result.error;
  }

  return (result.data ?? []) as unknown as LegacyGenerationRow[];
}

async function getLegacyShowcaseFeedPageBase(
  category: ShowcaseCategory,
  sort: ShowcaseSort,
  offset: number,
  limit: number
): Promise<ShowcaseFeedPage> {
  const adminSupabase = createServiceClient();
  const generations = await fetchLegacyGenerationRows(adminSupabase, category, sort, offset, limit);
  const hasMore = generations.length > limit;
  const visibleRows = hasMore ? generations.slice(0, limit) : generations;
  const userIds = Array.from(new Set(visibleRows.map((row) => row.user_id).filter(Boolean))) as string[];

  const profilesMap: Record<string, ProfileSummary> = {};
  if (userIds.length > 0) {
    const { data: profiles, error: profilesError } = await adminSupabase
      .from('profiles')
      .select('id, username, display_name, avatar_url')
      .in('id', userIds);

    if (profilesError) {
      logBackendError('error_fetching_legacy_showcase_creator_profiles', { error: profilesError });
    } else {
      for (const profile of profiles ?? []) {
        profilesMap[profile.id] = profile;
      }
    }
  }

  const resolvedItems = await Promise.all(
    visibleRows
      .map(async (generation): Promise<ShowcaseFeedItem | null> => {
        const mediaUrl = generation.showcase_asset_path
          ? adminSupabase.storage.from('showcase_media').getPublicUrl(generation.showcase_asset_path).data.publicUrl
          : generation.output_url && generation.user_id
            ? await resolveOwnedStoredMediaUrl(adminSupabase, generation.output_url, generation.user_id)
            : null;

        if (!mediaUrl) {
          return null;
        }

        const resolvedCategory = resolveItemCategory(generation.category);
        const previewUrl = await resolveLegacyGenerationPreviewUrl(adminSupabase, generation, mediaUrl);
        // The stored preview is a `fit: inside` resize of this output, so its
        // recorded size is the cover's shape. Without one the card is laid out
        // at a guessed height and resized once the client has measured it.
        const coverSize = toUsablePreviewSize(generation.preview_width, generation.preview_height);
        const profile = generation.user_id ? profilesMap[generation.user_id] : undefined;

        return {
          id: generation.id,
          mediaUrl,
          mediaKind: getPostMediaKind(resolvedCategory, 'media'),
          mediaItems: [{
            id: `${generation.id}:cover`,
            mediaKey: 'media-1',
            url: mediaUrl,
            previewUrl,
            // Synthetic generation covers have no post_media row: no rendition,
            // no teaser, and no feed stream (poster-only in the feed).
            teaserUrl: null,
            feedStreamUrl: null,
            mediaKind: getPostMediaKind(resolvedCategory, 'media') ?? 'image',
            contentType: null,
            originalName: null,
            width: coverSize?.width ?? null,
            height: coverSize?.height ?? null,
            durationSeconds: null,
            sortOrder: 0,
          }],
          model: generation.model,
          title: generation.title || 'Untitled Creation',
          prompt: generation.prompt || '',
          body: '',
          category: resolvedCategory,
          postFormat: 'media',
          saveCount: generation.save_count || 0,
          remixCount: generation.remix_count || 0,
          commentCount: 0,
          createdAt: generation.created_at,
          creator: {
            id: profile?.id ?? generation.user_id ?? null,
            username: profile?.username ?? null,
            name: getCreatorDisplayName({
              displayName: profile?.display_name ?? null,
              username: profile?.username ?? null,
            }),
            avatar: profile?.avatar_url ?? null,
          },
          sourceKind: MAGICBOOKLET_SOURCE_KIND,
          sourceTool: null,
          sourceToolSlug: 'magicbooklet',
          generationId: generation.id,
          asset: null,
          canRemix: true,
        };
      })
  );

  const items = resolvedItems.filter((item): item is ShowcaseFeedItem => item !== null);

  return {
    items,
    pageInfo: {
      hasMore,
      nextOffset: hasMore ? offset + limit : null,
      limit,
      offset,
    },
  };
}

const getCachedShowcaseFeedPageBase = unstable_cache(
  getShowcaseFeedPageBase,
  ['showcase-feed-base-v3'],
  { revalidate: SHOWCASE_FEED_BASE_PAGE_REVALIDATE_SECONDS, tags: [SHOWCASE_FEED_CACHE_TAG, SHOWCASE_FEED_REFRESH_TAG] }
);

/**
 * Whether a ranked candidate's post row could pass the lane's own checks once
 * hydrated: `itemMatchesCategory` for a Notes lane and the tool check, read
 * from the same columns the card is built from (`resolveItemCategory`, the
 * post format, the tool's slug or, for a post stored without one, its name).
 * Only those two are exact at the row; every other category keeps hydrating.
 */
function postRowCanMatchForYouLane(row: PostRow, category: ShowcaseCategory, toolSlug: string | null) {
  if (toolSlug && (row.source_tool_slug ?? slugifySourceTool(row.source_tool)) !== toolSlug) return false;
  if (category === 'text') return resolveItemCategory(row.category) === 'text' || row.post_format === 'mixed';
  return true;
}

function isMissingIncrementalCacheError(error: unknown): boolean {
  return error instanceof Error && error.message.includes('incrementalCache missing');
}

type ShowcaseForYouLaneParams = {
  category: ShowcaseCategory;
  toolSlug: string | null;
  unlockFilter: ShowcaseUnlockFilter;
  resourceFilter: ShowcaseResourceFilter;
  onPhaseTiming?: (phase: string, durationMs: number) => void;
};

/**
 * Where a For you lane's candidates come from, for one request: its ranked
 * pool hydrated and filtered to the lane, and the recent pool that tops it up.
 * One hydration cache serves both, so a post in each is read once.
 */
function createForYouCandidateSources(
  params: ShowcaseForYouLaneParams,
  adminSupabase: ReturnType<typeof createServiceClient>,
) {
  const hydrationCache: ShowcaseFeedHydrationCache = new Map();
  return {
    filters: {
      category: params.category,
      toolSlug: params.toolSlug,
      unlockFilter: params.unlockFilter,
      resourceFilter: params.resourceFilter,
    },
    hydratePostIds: async (postIds: string[]) => {
      const rows = await fetchPostRowsByIds(postIds, adminSupabase);
      if (rows === null) return [];
      // The pool is retrieved for every category, so a Notes page used to
      // hydrate whole batches of media posts only to drop each one below.
      // A row its lane cannot keep is left out before the reads; the
      // filter below still decides every row that is hydrated.
      const lanePostIds = new Set(postIds);
      const laneRows = rows.filter((row) => {
        if (postRowCanMatchForYouLane(row, params.category, params.toolSlug)) return true;
        lanePostIds.delete(row.id);
        return false;
      });
      const items = await resolvePostRowsToFeedItems(laneRows, adminSupabase, hydrationCache, params.onPhaseTiming);
      // Read and found unusable (or not public at all), never asked again. A
      // row the lane skipped is not marked: nothing here hydrated it.
      for (const postId of lanePostIds) {
        if (!hydrationCache.has(postId)) hydrationCache.set(postId, null);
      }
      return items.filter((item) => (
        !item.isNsfw && (!params.toolSlug || item.sourceToolSlug === params.toolSlug)
        && itemMatchesFeedFilters(
          item,
          params.category,
          params.unlockFilter,
          params.resourceFilter
        )
      ));
    },
    fallbackItems: async (target: number) => {
      const fallbackPage = await buildShowcaseFeedPage(
        params.category,
        'recent',
        0,
        target,
        params.toolSlug,
        params.unlockFilter,
        params.resourceFilter,
        { hydrationCache },
      );
      return fallbackPage.items.filter((item) => !item.isNsfw);
    },
    // The recent top-up is one ranged read only on a lane with nothing to
    // filter after hydration (For you's pool never takes the media rows-only
    // read, so `media` scans too). Only there may the ranking start it before
    // it knows the pool falls short: a scan it then threw away would hold the
    // pool's hydration behind several round trips.
    fallbackIsOneRead: !showcaseFeedPageNeedsFilteredScan({
      category: params.category,
      sort: 'recent',
      unlockFilter: params.unlockFilter,
      resourceFilter: params.resourceFilter,
      mediaRowsOnly: false,
    }),
  };
}

/**
 * A read a page makes of its own items once they are cut, needing nothing but
 * the items. A page ranked afresh knows them before its session is written, so
 * `start` begins the read there, beside the write (`onRankedPageItems`), and
 * `take` hands it back when the page's items ask the same of the database
 * (`inputsOf`: every field the read reads, in order); for any others, or when
 * nothing was started, `take` reads then, as before. A started read never
 * rejects unobserved: `take` rethrows its failure where reading then would
 * have thrown. The phase is the read's own time, whenever it ran.
 */
function createPageItemsRead<T>(
  read: (items: ShowcaseFeedItem[]) => Promise<T>,
  inputsOf: (items: ShowcaseFeedItem[]) => string,
  phase: string,
  onPhaseTiming?: (phase: string, durationMs: number) => void,
) {
  type Settled = { durationMs: number } & ({ ok: true; value: T } | { ok: false; error: unknown });
  const begin = (items: ShowcaseFeedItem[]): Promise<Settled> => {
    const startedAt = performance.now();
    return (async () => read(items))().then(
      (value): Settled => ({ ok: true, value, durationMs: performance.now() - startedAt }),
      (error: unknown): Settled => ({ ok: false, error, durationMs: performance.now() - startedAt }),
    );
  };
  let started: { inputs: string; settled: Promise<Settled> } | null = null;

  return {
    start: (items: ShowcaseFeedItem[]) => {
      const inputs = inputsOf(items);
      if (started?.inputs === inputs) return;
      started = { inputs, settled: begin(items) };
    },
    take: async (items: ShowcaseFeedItem[]): Promise<T> => {
      const early = started;
      const settled = await (early?.inputs === inputsOf(items) ? early.settled : begin(items));
      onPhaseTiming?.(phase, settled.durationMs);
      if (!settled.ok) throw settled.error;
      return settled.value;
    },
  };
}

async function getShowcaseForYouFeedPage(params: ShowcaseForYouLaneParams & {
  offset: number;
  limit: number;
  viewerUserId: string | null;
  anonymousKeyHash: string | null;
  cursor: string | null;
  prepared?: PreparedRankedFeedSession | null;
  /** Called when the page is `prepared`'s, served in place of a new ranking. */
  onPreparedServed?: () => void;
  /** The previous page's `pageInfo.seedBucket`, for a ranking the shared seed drives. */
  seedBucket?: number | null;
  /** A first page the reader asked for again: ranked afresh (`getPersonalizedShowcaseFeedPage`). */
  fresh?: boolean;
  adminSupabase?: ReturnType<typeof createServiceClient>;
  /**
   * Handed the page's items as soon as they are known, for the caller to start
   * the reads it makes of them (`createPageItemsRead`): before the session is
   * written for a page ranked afresh, else once the page is read.
   */
  onPageItems?: (items: ShowcaseFeedItem[]) => void;
}): Promise<ShowcaseFeedPage> {
  const adminSupabase = params.adminSupabase ?? createServiceClient();
  const { filters, hydratePostIds, fallbackItems, fallbackIsOneRead } = createForYouCandidateSources(params, adminSupabase);
  // Ranked and cut first, then its recipe teasers counted once (B3): the
  // hydrated pool holds what recipes store, which is what its filters read.
  const referenceCounts = createPageItemsRead(
    (items) => readCreationReferenceCounts(items, adminSupabase),
    (items) => creationReferenceCountPostIds(items).join(','),
    'recipe_reference_counts',
    params.onPhaseTiming,
  );
  const startPageReads = (items: ShowcaseFeedItem[]) => {
    referenceCounts.start(items);
    params.onPageItems?.(items);
  };

  const page = await getPersonalizedShowcaseFeedPage({
    anonymousKeyHash: params.anonymousKeyHash,
    cursor: params.cursor,
    filters,
    hydratePostIds,
    fallbackIsOneRead,
    fallbackItems,
    limit: params.limit,
    offset: params.offset,
    onRankedPageItems: startPageReads,
    prepared: params.prepared ?? null,
    ...(params.onPreparedServed ? { onPreparedServed: params.onPreparedServed } : {}),
    seedBucket: params.seedBucket ?? null,
    serviceClient: adminSupabase,
    viewerUserId: params.viewerUserId,
    onPhaseTiming: params.onPhaseTiming,
    ...(params.fresh ? { fresh: true } : {}),
  });
  // Already under way for a page ranked afresh. A page served from a session
  // written before (a cursor page, a reused session) is known only now, and
  // its reads start here, together.
  startPageReads(page.items);
  return { ...page, items: applyCreationReferenceCounts(page.items, await referenceCounts.take(page.items)) };
}

/**
 * Ranks a viewer's For you first page ahead of showing it and holds the
 * ranking under a token, writing nothing to the feed (the app's Explore
 * read-ahead; `prepareRankedShowcaseFeedSession`). The read that shows the
 * page passes the token back as `readAheadToken`. Null when there is nothing
 * to hold, and the app then reads the page the ordinary way.
 */
export async function prepareShowcaseFeedReadAhead(options: {
  category: ShowcaseCategory;
  viewerUserId: string | null;
  anonymousKeyHash?: string | null;
  tool?: string | null;
  unlock?: ShowcaseUnlockFilter;
  resource?: ShowcaseResourceFilter;
  onPhaseTiming?: (phase: string, durationMs: number) => void;
}): Promise<{ token: string; expiresInMs: number } | null> {
  const adminSupabase = createServiceClient();
  const { filters, hydratePostIds, fallbackItems, fallbackIsOneRead } = createForYouCandidateSources({
    category: options.category,
    toolSlug: slugifySourceTool(options.tool),
    unlockFilter: options.unlock ?? 'all',
    resourceFilter: options.resource ?? 'all',
    onPhaseTiming: options.onPhaseTiming,
  }, adminSupabase);
  const prepared = await prepareRankedShowcaseFeedSession({
    anonymousKeyHash: options.anonymousKeyHash ?? null,
    fallbackIsOneRead,
    fallbackItems,
    filters,
    hydratePostIds,
    serviceClient: adminSupabase,
    viewerUserId: options.viewerUserId,
    onPhaseTiming: options.onPhaseTiming,
  });
  return prepared ? storePreparedShowcaseFeedSession(prepared) : null;
}

const getCachedIdentitylessShowcaseForYouBootstrap = unstable_cache(
  async (
    category: ShowcaseCategory,
    limit: number,
    unlockFilter: ShowcaseUnlockFilter,
    resourceFilter: ShowcaseResourceFilter,
  ) => {
    const timing = createShowcaseLoadTiming('feed_refill');
    try {
      return await timing.measure('load', () => getShowcaseForYouFeedPage({
        category,
        offset: 0,
        limit,
        toolSlug: null,
        unlockFilter,
        resourceFilter,
        viewerUserId: null,
        anonymousKeyHash: null,
        cursor: null,
        onPhaseTiming: (phase, durationMs) => { timing.record(phase, durationMs); },
      }));
    } finally {
      timing.finish();
    }
  },
  ['showcase-for-you-bootstrap-v3'],
  { revalidate: SHOWCASE_FOR_YOU_BOOTSTRAP_REVALIDATE_SECONDS, tags: [SHOWCASE_FEED_CACHE_TAG, SHOWCASE_FEED_REFRESH_TAG] }
);

async function loadIdentitylessShowcaseForYouBootstrap(
  category: ShowcaseCategory,
  limit: number,
  unlockFilter: ShowcaseUnlockFilter,
  resourceFilter: ShowcaseResourceFilter,
) {
  try {
    return await getCachedIdentitylessShowcaseForYouBootstrap(
      category,
      limit,
      unlockFilter,
      resourceFilter,
    );
  } catch (error) {
    if (isMissingIncrementalCacheError(error)) {
      return getShowcaseForYouFeedPage({
        category,
        offset: 0,
        limit,
        toolSlug: null,
        unlockFilter,
        resourceFilter,
        viewerUserId: null,
        anonymousKeyHash: null,
        cursor: null,
      });
    }

    throw error;
  }
}

async function loadShowcaseFeedPageBase(
  category: ShowcaseCategory,
  sort: ShowcaseSort,
  offset: number,
  limit: number,
  toolSlug: string | null,
  unlockFilter: ShowcaseUnlockFilter,
  resourceFilter: ShowcaseResourceFilter
): Promise<ShowcaseFeedPage> {
  try {
    return await getCachedShowcaseFeedPageBase(category, sort, offset, limit, toolSlug, unlockFilter, resourceFilter);
  } catch (error) {
    if (isMissingIncrementalCacheError(error)) {
      return getShowcaseFeedPageBase(category, sort, offset, limit, toolSlug, unlockFilter, resourceFilter);
    }

    throw error;
  }
}

async function measureReadAheadTake<T>(
  work: () => Promise<T>,
  onPhaseTiming?: (phase: string, durationMs: number) => void,
) {
  const startedAt = performance.now();
  try {
    return await work();
  } finally {
    onPhaseTiming?.('read_ahead_take', performance.now() - startedAt);
  }
}

export async function getShowcaseFeedPage(options: {
  category: ShowcaseCategory;
  sort: ShowcaseSort;
  offset: number;
  limit: number;
  viewerUserId?: string | null;
  anonymousKeyHash?: string | null;
  cursor?: string | null;
  requestId?: string | null;
  tool?: string | null;
  unlock?: ShowcaseUnlockFilter;
  resource?: ShowcaseResourceFilter;
  countryCode?: string | null;
  bypassCache?: boolean;
  /**
   * The token of a For you first page ranked ahead for this viewer
   * (`prepareShowcaseFeedReadAhead`). Its ranking is persisted and served in
   * place of a new one; an unknown, spent or expired token ranks afresh.
   */
  readAheadToken?: string | null;
  /**
   * Told once the page is read, for a read whose `readAheadToken` was looked
   * up, whether the page served is the ranking held under it (`true`) or one
   * of its own (`false`: the token was unknown, spent or expired, or the held
   * ranking was set aside). The read-ahead's counts are kept from it.
   */
  onReadAheadClaim?: (claimed: boolean) => void;
  /**
   * The `pageInfo.seedBucket` of the For you page before this one, when the
   * reader pages on by offset: the next ranking uses that page's seed if the
   * bucket is recent, so it continues the same order.
   */
  seedBucket?: number | null;
  /**
   * A For you first page the reader asked for again (a pull to refresh, "New
   * posts"): ranked afresh rather than served from a session ranked within the
   * reuse window. Ignored on any other page.
   */
  fresh?: boolean;
  onPhaseTiming?: (phase: string, durationMs: number) => void;
}): Promise<ShowcaseFeedPage> {
  const { category, sort, offset, limit } = options;
  const adminSupabase = createServiceClient();
  const viewerUserId = options.viewerUserId ?? null;
  const toolSlug = slugifySourceTool(options.tool);
  const unlockFilter = options.unlock ?? 'all';
  const resourceFilter = options.resource ?? 'all';
  // Started from a For you page's items as soon as they are known (beside its
  // session write when it is ranked afresh); any other page reads it below.
  const viewerState = createPageItemsRead(
    (items) => readFeedViewerState(items, viewerUserId, adminSupabase),
    feedViewerStateInputs,
    'viewer_state',
    options.onPhaseTiming,
  );
  // Whether this read looked up its read-ahead token, and whether the page it
  // is served is the ranking held under it (`onReadAheadClaim`).
  const readAhead = { lookedUp: false, served: false };
  const baseFeed = sort === 'for-you'
    ? shouldCacheIdentitylessForYouBootstrap({
      sort,
      offset,
      limit,
      toolSlug,
      viewerUserId,
      anonymousKeyHash: options.anonymousKeyHash,
      cursor: options.cursor,
      bypassCache: options.bypassCache,
    })
      ? await loadIdentitylessShowcaseForYouBootstrap(
        category,
        limit,
        unlockFilter,
        resourceFilter,
      )
      : await getShowcaseForYouFeedPage({
        category,
        offset,
        limit,
        toolSlug,
        unlockFilter,
        resourceFilter,
        viewerUserId,
        anonymousKeyHash: options.anonymousKeyHash ?? null,
        cursor: options.cursor ?? null,
        seedBucket: options.seedBucket ?? null,
        fresh: Boolean(options.fresh) && offset === 0 && !options.cursor,
        prepared: options.readAheadToken && offset === 0 && !options.cursor
          ? await measureReadAheadTake(() => {
            readAhead.lookedUp = true;
            return takePreparedShowcaseFeedSession(options.readAheadToken as string, {
              anonymousKeyHash: options.anonymousKeyHash ?? null,
              viewerUserId,
            });
          }, options.onPhaseTiming)
          : null,
        onPreparedServed: () => {
          readAhead.served = true;
        },
        adminSupabase,
        onPageItems: viewerState.start,
        onPhaseTiming: options.onPhaseTiming,
      })
    : shouldCacheViewerNeutralShowcaseBasePage({
      offset,
      limit,
      toolSlug,
      bypassCache: options.bypassCache,
    })
      ? await loadShowcaseFeedPageBase(category, sort, offset, limit, toolSlug, unlockFilter, resourceFilter)
      : await getShowcaseFeedPageBase(category, sort, offset, limit, toolSlug, unlockFilter, resourceFilter);
  if (readAhead.lookedUp) options.onReadAheadClaim?.(readAhead.served);
  const measurePhase = async <T>(phase: string, work: () => Promise<T>) => {
    const startedAt = performance.now();
    try {
      return await work();
    } finally {
      options.onPhaseTiming?.(phase, performance.now() - startedAt);
    }
  };
  // Localized pricing and viewer safety/state only read the neutral base feed;
  // neither depends on the other's output. Merge their independent results
  // after both finish instead of paying for their database calls in series.
  const [pricedFeed, viewerFeed] = await Promise.all([
    measurePhase('pricing', () => attachLocalizedAssetPrices(baseFeed, options.countryCode)),
    viewerState.take(baseFeed.items).then((state) => applyFeedViewerState(baseFeed, viewerUserId, state)),
  ]);
  return sanitizeShowcaseFeedPage(mergePricedAndViewerFeed(pricedFeed, viewerFeed));
}

/**
 * The two passes over one neutral page, run side by side, as one page: the
 * viewer pass's items in the priced pass's order, each with its priced recipe
 * (the pricing pass changes nothing else). The viewer pass's item is taken
 * whole, so what it took out stays out: an item it left out, and a field it
 * removed, as it removes a credit naming someone blocked.
 */
export function mergePricedAndViewerFeed(
  pricedFeed: ShowcaseFeedPage,
  viewerFeed: ShowcaseFeedPage,
): ShowcaseFeedPage {
  const viewerItemById = new Map(viewerFeed.items.map((item) => [item.id, item]));
  return {
    ...pricedFeed,
    items: pricedFeed.items.flatMap((pricedItem) => {
      const viewerItem = viewerItemById.get(pricedItem.id);
      return viewerItem
        ? [{ ...viewerItem, asset: mergeViewerAssetState(pricedItem.asset, viewerItem.asset) }]
        : [];
    }),
  };
}

/**
 * The priced copy of a recipe (it carries the viewer's quote), with what the
 * viewer pass learned about it: whether this viewer has it.
 */
export function mergeViewerAssetState(
  pricedAsset: ShowcaseFeedItem['asset'],
  viewerAsset: ShowcaseFeedItem['asset'] | undefined,
): ShowcaseFeedItem['asset'] {
  if (!pricedAsset || typeof viewerAsset?.viewerHasUnlocked !== 'boolean') {
    return pricedAsset;
  }

  return { ...pricedAsset, viewerHasUnlocked: viewerAsset.viewerHasUnlocked };
}

export async function attachViewerStateToFeed(
  feed: ShowcaseFeedPage,
  viewerUserId: string | null,
  adminSupabase: ReturnType<typeof createServiceClient>
): Promise<ShowcaseFeedPage> {
  return applyFeedViewerState(feed, viewerUserId, await readFeedViewerState(feed.items, viewerUserId, adminSupabase));
}

/** What `attachViewerStateToFeed` reads about the viewer and a page's items. */
type FeedViewerState = {
  /** Null when the blocks could not be read: the page then shows nothing. */
  blockedCreatorIds: Set<string> | null;
  savedIds: Set<string>;
  /** Null when the purchases could not be read: then nothing is claimed either way. */
  purchasedBundleIds: Set<string> | null;
};

/**
 * Every field of the items `readFeedViewerState` reads, in order: a read
 * started for items that differ in any of them is never used for the page's
 * own (a blocks read built for other creators would let a blocked one through).
 */
function feedViewerStateInputs(items: ShowcaseFeedItem[]): string {
  return items.map((item) => [
    item.id,
    item.generationId ?? item.id,
    item.asset?.id ?? '',
    item.creator.id ?? '',
    ...remixCreditUserIds(item.remixCredit),
  ].join(' ')).join('\n');
}

/** Null when there is nothing to read: no viewer, or no items. */
async function readFeedViewerState(
  items: ShowcaseFeedItem[],
  viewerUserId: string | null,
  adminSupabase: ReturnType<typeof createServiceClient>
): Promise<FeedViewerState | null> {
  if (!viewerUserId || items.length === 0) {
    return null;
  }

  const feedItemIds = items.map((item) => item.id);
  // Every recipe on the page, not only those that sell the remix: a card says
  // "Unlocked" in place of the price of one the viewer has (audit B-F2).
  const bundleIds = Array.from(
    new Set(
      items
        .map((item) => item.asset?.id)
        .filter((bundleId): bundleId is string => Boolean(bundleId))
    )
  );
  const loadSavedIds = async () => {
    let savedItems: Array<{ post_id?: string; generation_id?: string }> | null = null;
    const { data: postSavedItems, error } = await adminSupabase
      .from('post_saves')
      .select('post_id')
      .eq('user_id', viewerUserId)
      .in('post_id', feedItemIds);

    if (error && isMissingPostsSchemaError(error)) {
      const legacySavedResult = await adminSupabase
        .from('showcase_saves')
        .select('generation_id')
        .eq('user_id', viewerUserId)
        .in('generation_id', items.map((item) => item.generationId ?? item.id));

      if (legacySavedResult.error) {
        logBackendError('error_fetching_legacy_showcase_saved_state_for_feed_page', { error: legacySavedResult.error });
        return new Set<string>();
      }
      savedItems = legacySavedResult.data as Array<{ generation_id: string }> | null;
    } else if (error) {
      logBackendError('error_fetching_showcase_saved_state_for_feed_page', { error: error });
      return new Set<string>();
    } else {
      savedItems = postSavedItems as Array<{ post_id: string }> | null;
    }

    return new Set(
      (savedItems ?? [])
        .map((row) => row.post_id ?? row.generation_id)
        .filter((itemId): itemId is string => Boolean(itemId))
    );
  };

  // Null when the purchases could not be read: then nothing is claimed either way.
  const loadPurchasedBundleIds = async (): Promise<Set<string> | null> => {
    if (bundleIds.length === 0) return new Set<string>();
    const { data: purchaseRows, error: purchaseError } = await adminSupabase
      .from('post_resource_bundle_purchases')
      .select('bundle_id')
      .eq('buyer_user_id', viewerUserId)
      .in('bundle_id', bundleIds);

    if (purchaseError) {
      logBackendError('error_fetching_post_resource_bundle_purchase_state_for_feed_page', { error: purchaseError });
      return null;
    }

    return new Set(
      ((purchaseRows ?? []) as Array<{ bundle_id?: string | null }>)
        .map((row) => row.bundle_id)
        .filter((bundleId): bundleId is string => Boolean(bundleId))
    );
  };

  const loadBlockedIds = async () => {
    try {
      return await loadBlockedCreatorIds({
        adminSupabase,
        // The people a remix credit names are asked about in the same read.
        creatorIds: items
          .flatMap((item) => [item.creator.id, ...remixCreditUserIds(item.remixCredit)])
          .filter((id): id is string => Boolean(id)),
        viewerUserId,
      });
    } catch (error) {
      // Blocking is a user-safety boundary. Fail closed for authenticated feeds
      // rather than returning content from a relationship we could not verify.
      logBackendError('error_filtering_blocked_creators_from_showcase_feed', { error });
      return null;
    }
  };

  // These viewer-state reads are independent. Running them together removes a
  // full PostgREST round trip from every authenticated feed response.
  const [blockedCreatorIds, savedIds, purchasedBundleIds] = await Promise.all([
    loadBlockedIds(),
    loadSavedIds(),
    loadPurchasedBundleIds(),
  ]);
  return { blockedCreatorIds, savedIds, purchasedBundleIds };
}

/**
 * The viewer's state on a page, from `readFeedViewerState` of its items. A
 * viewer's page with no state read for it shows nothing, as with blocks that
 * could not be read.
 */
function applyFeedViewerState(
  feed: ShowcaseFeedPage,
  viewerUserId: string | null,
  state: FeedViewerState | null,
): ShowcaseFeedPage {
  if (!viewerUserId || feed.items.length === 0) {
    return feed;
  }

  const blockedCreatorIds = state?.blockedCreatorIds;
  if (!state || !blockedCreatorIds) {
    return { ...feed, items: [] };
  }
  const { savedIds: savedIdSet, purchasedBundleIds } = state;
  const purchasedBundleIdSet = purchasedBundleIds ?? new Set<string>();
  const viewerSafeItems = feed.items.filter((item) => (
    !item.creator.id || !blockedCreatorIds.has(item.creator.id)
  ));
  if (viewerSafeItems.length === 0) {
    return { ...feed, items: [] };
  }

  return {
    ...feed,
    items: viewerSafeItems.map((viewerItem) => {
      // A credit names nobody with a block between them and the viewer, either way.
      const item = itemWithoutBlockedRemixCredit(viewerItem, (userId) => blockedCreatorIds.has(userId));
      if (item.isNsfw && !item.nsfwRevealed) return { ...item, isSaved: savedIdSet.has(item.id) };
      // A creator opens their own recipe even when its summary could not be
      // read (no asset, Remix locked); a buyer is known by the recipe's id.
      const viewerCanAccessBundle = item.creator.id === viewerUserId
        || Boolean(item.asset && purchasedBundleIdSet.has(item.asset.id));
      // The read without a viewer settled every rule but one: a recipe this
      // viewer may open (their own, or bought) no longer locks Remix. Only an
      // item read without that answer (a legacy generation row) is worked out
      // again here, from what the item carries.
      const remix: ReturnType<typeof resolvePostRemixCapability> = item.remixCapability === undefined
        ? resolvePostRemixCapability({
            generationId: item.generationId,
            postFormat: item.postFormat,
            category: item.category,
            creationMode: item.creationMode,
            sourceKind: item.sourceKind,
            resourceBundle: item.asset
              ? {
                  viewerCanAccess: viewerCanAccessBundle,
                  allowRemix: item.asset.allowRemix,
                  items: item.asset.lockedPreview?.itemPreviews ?? [],
                }
              : null,
          })
        : {
            capability: item.remixCapability === 'unlock_required' && viewerCanAccessBundle
              ? 'public'
              : item.remixCapability,
            target: item.remixTarget ?? null,
          };

      return {
        ...item,
        isSaved: savedIdSet.has(item.id) || (item.generationId ? savedIdSet.has(item.generationId) : false),
        canRemix: remix.capability === 'public' && remix.target !== 'workflow' && remix.target !== 'text_template',
        remixCapability: remix.capability,
        remixTarget: remix.target,
        ...(item.asset && purchasedBundleIds
          ? { asset: { ...item.asset, viewerHasUnlocked: purchasedBundleIds.has(item.asset.id) } }
          : {}),
      };
    }),
  };
}

/**
 * A project read by its id brings its shots beside its cover, as its post page's read does (owner,
 * 2026-12-23): every list holds the cover alone. One covered as mature has no cover here, nor shots.
 */
async function withProjectShots(
  item: ShowcaseFeedItem,
  adminSupabase: ReturnType<typeof createServiceClient>,
): Promise<ShowcaseFeedItem> {
  if (!item.mediaItems?.[0]?.project) return item;
  const whole = (await loadPostMediaItemsMap(adminSupabase, [item.id], { wholeProjects: true })).get(item.id) ?? [];
  const { mediaItems, projectShots } = splitProjectMedia(whole);
  return projectShots ? { ...item, mediaItems, projectShots } : item;
}

export async function getShowcaseFeedItemById(options: {
  postId: string;
  viewerUserId?: string | null;
  countryCode?: string | null;
  revealNsfw?: boolean;
}): Promise<ShowcaseFeedItem | null> {
  const { postId, viewerUserId = null, countryCode = null } = options;
  const adminSupabase = createServiceClient();
  let result = await adminSupabase
    .from('posts')
    .select(`id, output_url, showcase_asset_path, prompt, title, description, body, category, creation_mode, post_format, save_count, view_count, remix_count, comment_count, created_at, user_id, source_kind, source_tool, source_tool_slug, review_status, generation_id, visibility, remixes_allowed, ${POST_REMIX_CREDIT_COLUMNS}`)
    .eq('id', postId)
    // Unlisted means "anyone with the link": the web post page reads it, and
    // the app receives the same share links, so the by-id read does too.
    .in('visibility', ['public', 'unlisted'])
    .is('archived_at', null)
    .maybeSingle();

  if (isMissingPostTextColumnsError(result.error) || (result.error?.code === '42703' && `${result.error.message ?? ''}`.match(/source_tool_slug|review_status|creation_mode|remixes_allowed|view_count/))) {
    result = await adminSupabase
      .from('posts')
      .select('id, output_url, showcase_asset_path, prompt, title, description, category, save_count, remix_count, created_at, user_id, source_kind, source_tool, generation_id, visibility')
      .eq('id', postId)
      .in('visibility', ['public', 'unlisted'])
      .is('archived_at', null)
      .maybeSingle();

    if (!result.error && result.data) {
      result = {
        ...result,
        data: {
          ...(result.data as LegacyPostRow),
          description: (result.data as { description?: string | null }).description ?? null,
          body: null,
          // A legacy read has no view count: the item leaves viewCount out.
          view_count: undefined,
          comment_count: null,
          creation_mode: null,
          post_format: normalizeLegacyPostFormat((result.data as LegacyPostRow).category),
          source_tool_slug: slugifySourceTool((result.data as LegacyPostRow).source_tool),
          review_status: 'visible',
          visibility: (result.data as { visibility?: string | null }).visibility ?? 'public',
          remixes_allowed: null,
          remix_parent_post_id: null,
          remix_parent_user_id: null,
          remix_origin_user_id: null,
        },
      };
    }
  }

  if (result.error) {
    if (isMissingPostsSchemaError(result.error)) {
      return null;
    }

    logBackendError('error_fetching_showcase_post_detail', { error: result.error });
    throw result.error;
  }

  const row = result.data as PostRow | null;
  if (!row) {
    return null;
  }

  const revealed = options.revealNsfw && await hasNsfwReveal(adminSupabase, postId, viewerUserId);
  // The card carries its creation's settings from its hydration, as every feed card does.
  const [item] = await addCreationReferenceCountsToFeedItems(
    await resolvePostRowsToFeedItems([row], adminSupabase, undefined, undefined, revealed ? new Set([postId]) : new Set()),
    adminSupabase,
  );
  if (!item) {
    return null;
  }

  const pricedFeed = await attachLocalizedAssetPrices({
    items: [item],
    pageInfo: {
      hasMore: false,
      nextOffset: null,
      limit: 1,
      offset: 0,
    },
  }, countryCode);
  const hydratedFeed = await attachViewerStateToFeed(pricedFeed, viewerUserId, adminSupabase);
  const sanitizedFeed = sanitizeShowcaseFeedPage(hydratedFeed);
  const sanitizedItem = sanitizedFeed.items[0]
    ? await withProjectShots(sanitizedFeed.items[0], adminSupabase)
    : null;
  if (!sanitizedItem) return null;

  // Comments are public-only on the server; the client reads this to hide them.
  const visibility = (row as { visibility?: string | null }).visibility === 'unlisted' ? 'unlisted' : 'public';
  // A post shared by link offers no Remix the gate would refuse (the post page's rule,
  // `getPublicPostDetail`): a paid recipe that is not on offer closes it, a version of
  // a paid recipe is remixed only through a live paid one, a mature post's recipe
  // would pass the reveal, and a creation archived or removed lends nothing. Asked on
  // link-only reads that would offer it, for anyone but its creator.
  // A mature post of several creations offers none either, public or by link: it links no
  // creation itself, so the rule above never reads it, and the gate refuses every creation of
  // one (the recipe would hand the result over past the reveal). Its creator still remixes.
  const matureWithCreationItems = sanitizedItem.isNsfw === true
    && !row.generation_id
    && sanitizedItem.remixCapability !== 'none'
    && viewerUserId !== row.user_id;
  const closedByPaidTerms = matureWithCreationItems || (visibility === 'unlisted'
    && sanitizedItem.remixCapability !== 'none'
    && viewerUserId !== row.user_id
    && await isLinkOnlyPostRemixClosed(adminSupabase, {
      postId: row.id,
      generationId: row.generation_id ?? null,
      isNsfw: sanitizedItem.isNsfw === true,
    }));
  return closedByPaidTerms
    ? { ...sanitizedItem, visibility, canRemix: false, remixCapability: 'none', remixTarget: null }
    : { ...sanitizedItem, visibility };
}

/**
 * Hydrates an already-ranked list of public post ids through the same media,
 * creator, resource, pricing, saved-state and block policy as Showcase.
 * Search and other discovery surfaces should use this instead of rebuilding a
 * lighter result shape that can drift from the canonical public contract.
 */
export async function getShowcaseFeedItemsByPostIds(options: {
  postIds: string[];
  viewerUserId?: string | null;
  countryCode?: string | null;
}): Promise<ShowcaseFeedItem[]> {
  const uniquePostIds = Array.from(new Set(options.postIds.filter(Boolean)));
  if (uniquePostIds.length === 0) return [];

  const adminSupabase = createServiceClient();
  const rows = await fetchPostRowsByIds(uniquePostIds, adminSupabase);
  if (!rows) return [];

  const items = await addCreationReferenceCountsToFeedItems(
    await resolvePostRowsToFeedItems(rows, adminSupabase),
    adminSupabase,
  );
  const rankedItemById = new Map(items.map((item) => [item.id, item]));
  const rankedItems = uniquePostIds.flatMap((postId) => {
    const item = rankedItemById.get(postId);
    return item ? [item] : [];
  });
  const baseFeed: ShowcaseFeedPage = {
    items: rankedItems,
    pageInfo: {
      hasMore: false,
      nextOffset: null,
      limit: rankedItems.length,
      offset: 0,
    },
  };
  const pricedFeed = await attachLocalizedAssetPrices(baseFeed, options.countryCode ?? null);
  const viewerFeed = await attachViewerStateToFeed(
    pricedFeed,
    options.viewerUserId ?? null,
    adminSupabase,
  );
  return sanitizeShowcaseFeedPage(viewerFeed).items;
}

/** Each recipe's price in the viewer's currency; saved media prices its page with it too. */
export async function attachLocalizedAssetPrices(
  feed: ShowcaseFeedPage,
  countryCode?: string | null
): Promise<ShowcaseFeedPage> {
  const assets = Array.from(new Map(
    feed.items
      .map((item) => item.asset)
      .filter((asset): asset is NonNullable<ShowcaseFeedItem['asset']> => Boolean(asset))
      .map((asset) => [asset.id, asset] as const)
  ).values());

  if (assets.length === 0) {
    return feed;
  }

  const quoteByAssetId = new Map(
    await Promise.all(
      assets.map(async (asset) => [
        asset.id,
        await getPostResourceBundlePriceQuote(asset.priceUsdCents, countryCode),
      ] as const)
    )
  );

  return {
    ...feed,
    items: feed.items.map((item) => item.asset
      ? {
          ...item,
          asset: {
            ...item.asset,
            priceQuote: quoteByAssetId.get(item.asset.id),
          },
        }
      : item),
  };
}
