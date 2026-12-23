import {
    sanitizePostResourceBundleLockedPreview,
    type MarketplacePriceQuote,
    type PostRemixCapability,
    type PostRemixTarget,
    type PostResourceItemCounts,
    type PostResourceBundleLockedPreview,
    type PostResourceKind,
} from '@/lib/post-resource-bundles';
import { sanitizePublicPostContent } from '@/lib/post-public-content';
import type { GenerationSetupEntry } from '../../ugc-mobile/lib/generation-setup/generation-setup';
import type { RemixCredit } from '../../ugc-mobile/lib/remix-credit/remix-credit';
import type { PostMediaCreation } from '../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';
import type { ProjectRole, ProjectSummary } from '../../ugc-mobile/lib/post-project-policy/post-project-policy';

export const SHOWCASE_PAGE_SIZE = 12;
// A full page in the bootstrap keeps the grid from sitting near-empty while
// the client fills in. It matches SHOWCASE_PAGE_SIZE so every anonymous
// surface shares one cached feed entry, but stays a separate knob in case the
// bootstrap payload ever needs to shrink again.
export const SHOWCASE_INITIAL_PAGE_SIZE = 12;
// How many cards the pre-activation bootstrap shell paints, and therefore how
// many the interactive client must already show when it takes over — dropping
// back to one and ticking up would read as the grid emptying itself. Six fills
// a desktop row and a half without hydrating the whole page at once. The shell
// fetches only the priority poster; the remaining cards reserve stable space
// until the interactive client takes over.
export const SHOWCASE_INITIAL_RENDER_COUNT = 6;
/**
 * How many drawn posts a page may ask about at once when it checks them against
 * the viewer's own feed (`/api/showcase/viewer-exclusions`): two pages of the
 * grid, which is more than draws before the viewer's own feed arrives.
 */
export const SHOWCASE_VIEWER_EXCLUSIONS_MAX_ITEMS = 60;

export interface ShowcasePriorityPosterData {
    postId: string;
    mediaId: string;
    dataUrl: string;
}

export type ShowcaseCategory = 'all' | 'media' | 'image' | 'video' | 'text';
export type ShowcaseSort = 'for-you' | 'recent' | 'top-saves' | 'top-remixes' | 'top-sales';
export type ShowcaseUnlockFilter = 'all' | 'with-unlock' | 'free' | 'paid';
export type ShowcaseResourceFilter = 'all' | 'prompt' | 'workflow' | 'files' | 'notes' | 'remix';
export type ShowcaseItemCategory = Exclude<ShowcaseCategory, 'all' | 'media'>;
export const MAGICBOOKLET_SOURCE_KIND = 'magicbooklet' as const;
const LEGACY_EMPTYBOOKLET_SOURCE_KIND = 'emptybooklet' as const;
const LEGACY_UGC_COPY_SOURCE_KIND = 'ugc_copy' as const;
export type ShowcaseSourceKind = typeof MAGICBOOKLET_SOURCE_KIND | 'external' | 'manual';
export type RawShowcaseSourceKind =
    ShowcaseSourceKind
    | typeof LEGACY_EMPTYBOOKLET_SOURCE_KIND
    | typeof LEGACY_UGC_COPY_SOURCE_KIND;
export type ShowcaseVisibility = 'public' | 'unlisted' | 'private';
export type ShowcasePostFormat = 'text' | 'media' | 'mixed';
export type ShowcaseMediaKind = 'image' | 'video';
export type ShowcaseAssetType = 'workflow' | 'prompt_pack' | 'guide';
type ShowcaseResourceAccessMode = 'free' | 'paid';

export interface ShowcaseCreator {
    id: string | null;
    username: string | null;
    name: string;
    avatar: string | null;
}

export interface ShowcaseAssetSummary {
    id: string;
    postId: string;
    title: string;
    accessMode: ShowcaseResourceAccessMode;
    priceUsdCents: number;
    priceQuote?: MarketplacePriceQuote;
    previewText: string;
    allowRemix: boolean;
    /**
     * True when the signed-in viewer has unlocked this recipe (paid or free).
     * Left out for signed-out viewers and on reads that do not load ownership.
     */
    viewerHasUnlocked?: boolean;
    /** Paid unlocks; left out when there are none. */
    salesCount?: number;
    /** Free unlocks (a free recipe's "N opened"); left out when there are none. */
    freeUnlockCount?: number;
    resourceKinds?: PostResourceKind[];
    lockedPreview?: PostResourceBundleLockedPreview;
    itemCounts?: PostResourceItemCounts;
}

export interface ShowcaseMediaItem {
    id: string;
    /** Stable across edits/reordering; legacy clients may omit it during rollout. */
    mediaKey?: string;
    url: string;
    /**
     * Small faststart copy, streamed by every surface that plays the clip.
     * Absent until the rendition pipeline has produced one, so clients must
     * fall back to `url` — which also stays what downloads and remixes use.
     */
    renditionUrl?: string | null;
    /** Present when the media's only source is gone; render an explicit unavailable state, never the address. */
    sourceUnavailableAt?: string | null;
    /**
     * 8s head of a long clip, cut without its audio; feed-only. What a feed
     * streams while the clip has no full-length copy it can stream. Absent
     * until encoded.
     */
    teaserUrl?: string | null;
    /**
     * Server-computed feed-stream decision (the rendition; a provably-lean
     * source, which for a long clip must be an MP4; else a long clip's teaser;
     * or null for poster-only; `resolvePostVideoFeedStreamUrl`). Clients that understand it
     * must not re-derive the fallback chain — and must never autoplay `url` in a
     * feed.
     */
    feedStreamUrl?: string | null;
    previewUrl?: string | null;
    /**
     * The 1440px WebP an image is viewed at full frame (`media-display-rendition.ts`),
     * between the 720px preview and the source. Null or absent when none was worth
     * storing: the slide then shows `url`, which stays the download, the zoom
     * target and the fullscreen fallback either way. The app has read it since
     * it existed; the web's post page, reel and lightbox read it too since
     * 2026-11-04, where they ran the uploaded original through the optimizer.
     */
    displayUrl?: string | null;
    previewThumbhash?: string | null;
    previewStatus?: 'pending' | 'processing' | 'ready' | 'failed';
    gridReady?: boolean;
    // The server's media rows also carry SHOWCASE_APP_ONLY_MEDIA_FIELDS for the
    // app. They stay off this type so no web code reads them: Explore's first
    // page leaves them out, while /api/showcase/feed still sends them.
    mediaKind: ShowcaseMediaKind;
    contentType: string | null;
    originalName: string | null;
    width: number | null;
    height: number | null;
    durationSeconds: number | null;
    sortOrder: number;
    /**
     * On a multi-creation post, the creation this item is (owner, 2026-12-22): its
     * model, the settings its creator chose and what it cost. The item's label, and
     * what its Remix opens. Absent on every other item.
     */
    creation?: PostMediaCreation;
    /** On the cover of a project (owner, 2026-12-23), what stands behind it: "Project · 28 shots". */
    project?: ProjectSummary;
    /** On a project's own page and in its editor: what this item is to it, and a shot's title. */
    projectRole?: ProjectRole;
    shotTitle?: string;
    /** On a shot whose creation was deleted. A creation that is archived or could not be read is not named, and nothing is said of it. */
    creationDeleted?: true;
}

export interface ShowcaseFeedItem {
    isNsfw?: boolean;
    nsfwRevealed?: boolean;
    id: string;
    mediaUrl: string | null;
    mediaKind: ShowcaseMediaKind | null;
    mediaItems?: ShowcaseMediaItem[];
    /** A project's shots in play order (owner, 2026-12-23): on a read by its id alone; a list holds its cover. */
    projectShots?: ShowcaseMediaItem[];
    /**
     * A creation's catalog model id, or `template-workflow` for a template's
     * result, whose model is the template's (`template-result.ts`); a post with
     * no creation says `manual`, the outside tool it names, or `external`.
     */
    model: string;
    title: string;
    prompt: string;
    body: string;
    /** The creator's caption. Set by the by-id read; feed pages leave it out. */
    description?: string;
    category: ShowcaseItemCategory;
    creationMode?: 'motion' | null;
    postFormat: ShowcasePostFormat;
    saveCount: number;
    /**
     * Lifetime views: one per viewer per UTC day while the post was public,
     * never its creator's own (migration 20261123070740). Left out where the
     * read carries none (a legacy fallback read).
     */
    viewCount?: number;
    remixCount: number;
    commentCount: number;
    createdAt: string;
    creator: ShowcaseCreator;
    isSaved?: boolean;
    sourceKind: ShowcaseSourceKind;
    sourceTool: string | null;
    sourceToolSlug?: string | null;
    sourceTools?: Array<{
      toolLabel: string;
      toolSlug?: string | null;
      modelLabel?: string | null;
      modelSlug?: string | null;
    }>;
    generationId: string | null;
    asset: ShowcaseAssetSummary | null;
    canRemix: boolean;
    remixCapability?: PostRemixCapability;
    remixTarget?: PostRemixTarget;
    savedAt?: string;
    recommendation?: ShowcaseRecommendationContext;
    /** Set by the by-id read; feed pages list public posts only. */
    visibility?: 'public' | 'unlisted';
    /**
     * The settings the post's creator chose for its creation, as everyone may
     * see them (`buildPublicGenerationSetup`), carried by every card from the
     * read that hydrates it: empty where there are none to show (a written post,
     * an upload, a template's result, a post under its NSFW cover), and left out
     * where the creation or the catalog could not be read, which the app's
     * Details reads the post again for.
     */
    generationSetup?: GenerationSetupEntry[];
    /**
     * A remix post's credit (`ugc-mobile/lib/remix-credit`): the post it
     * remixed while that post is public and visible, and the chain's first
     * creator when someone else. Carried by every card from the read that
     * hydrates it, without a read of its own; absent on a post that is no
     * remix, and on one whose credit has nothing it may show this viewer.
     */
    remixCredit?: RemixCredit;
}

interface ShowcaseFeedPageInfo {
    hasMore: boolean;
    nextOffset: number | null;
    nextCursor?: string | null;
    limit: number;
    offset: number;
    /**
     * For you only, on a page ranked from the shared seed (an identity-less
     * page, or any page past the first ranked without a cursor): the
     * ten-minute bucket of that seed. A reader paging on by offset sends it
     * back as `seedBucket`, so the next page is cut from the same order even
     * when this page came from a cache older than its bucket. Optional: a
     * reader that never sends it, the app included, gets the current bucket.
     */
    seedBucket?: number;
}

export interface ShowcaseFeedPage {
    items: ShowcaseFeedItem[];
    pageInfo: ShowcaseFeedPageInfo;
    availableTools?: Array<{ slug: string; label: string; count: number }>;
    feedSessionId?: string | null;
    algorithmVersion?: string;
}

export type ShowcaseFeedCandidateSource =
    | 'affinity'
    | 'following'
    | 'fresh'
    | 'trending'
    | 'exploration'
    | 'semantic'
    | 'cold';

export interface ShowcaseRecommendationContext {
    deliveryId: string;
    position: number;
    reason: string;
    algorithmVersion: string;
    candidateSource?: ShowcaseFeedCandidateSource;
}

export type ShowcaseFeedEventType =
    | 'impression'
    | 'open'
    | 'dwell'
    | 'media_progress'
    | 'quick_skip'
    | 'save'
    | 'unsave'
    | 'share'
    | 'follow'
    | 'remix_start'
    | 'remix_complete'
    | 'resource_open'
    | 'purchase'
    | 'not_interested'
    | 'hide_creator'
    | 'report';

export function sanitizeShowcaseAssetSummary(
    asset: ShowcaseAssetSummary | null | undefined
): ShowcaseAssetSummary | null {
    if (!asset) {
        return null;
    }

    const sanitized: ShowcaseAssetSummary = {
        id: asset.id,
        postId: asset.postId,
        title: asset.title,
        accessMode: asset.accessMode,
        priceUsdCents: asset.priceUsdCents,
        previewText: asset.previewText,
        allowRemix: asset.allowRemix,
    };

    if (asset.priceQuote) {
        sanitized.priceQuote = asset.priceQuote;
    }

    // Set only where a viewer is known (`attachViewerStateToFeed`).
    if (typeof asset.viewerHasUnlocked === 'boolean') {
        sanitized.viewerHasUnlocked = asset.viewerHasUnlocked;
    }

    if (typeof asset.salesCount === 'number') {
        sanitized.salesCount = asset.salesCount;
    }

    if (typeof asset.freeUnlockCount === 'number') {
        sanitized.freeUnlockCount = asset.freeUnlockCount;
    }

    if (asset.resourceKinds) {
        sanitized.resourceKinds = asset.resourceKinds;
    }

    if (asset.lockedPreview) {
        sanitized.lockedPreview = sanitizePostResourceBundleLockedPreview(asset.lockedPreview);
    }

    if (asset.itemCounts) {
        sanitized.itemCounts = asset.itemCounts;
    }

    return sanitized;
}

/**
 * The media a feed item carries, in display order: the post's media rows
 * when it has them, else its cover as a single item. One copy for the grid,
 * the bootstrap grid, the reel and the creator page, which each had their own
 * (and only the reel's sorted by sortOrder).
 */
export function getShowcaseItemMediaItems(item: ShowcaseFeedItem): ShowcaseMediaItem[] {
    if (item.mediaItems?.length) {
      return item.mediaItems.slice().sort((left, right) => left.sortOrder - right.sortOrder);
    }

    if (!item.mediaUrl || !item.mediaKind) {
      return [];
    }

    return [{
      id: `${item.id}:cover`,
      url: item.mediaUrl,
      mediaKind: item.mediaKind,
      contentType: null,
      originalName: null,
      width: null,
      height: null,
      durationSeconds: null,
      sortOrder: 0,
    }];
}

/**
 * Strips locked bundle metadata and paid recipe text from a single feed item.
 * Every surface that serves posts must map its items through this: the
 * showcase feed, the reads by id, creator profiles and saved media all do.
 * Sanitizing returns fresh objects, so callers may localize prices on the
 * result without mutating rows shared with a cache.
 */
export function sanitizeShowcaseFeedItem(item: ShowcaseFeedItem): ShowcaseFeedItem {
    const asset = sanitizeShowcaseAssetSummary(item.asset);
    const publicContent = sanitizePublicPostContent({
        prompt: item.prompt,
        body: item.body,
        description: item.description ?? '',
        hasRecipe: Boolean(asset),
        isPaidRecipe: asset?.accessMode === 'paid',
    });

    return {
        ...item,
        prompt: publicContent.prompt,
        body: publicContent.body,
        ...(item.description === undefined ? {} : { description: publicContent.description }),
        asset,
    };
}

export function sanitizeShowcaseFeedPage(feed: ShowcaseFeedPage): ShowcaseFeedPage {
    return {
        ...feed,
        items: feed.items.map(sanitizeShowcaseFeedItem),
    };
}

/**
 * What the server's media rows carry for the app alone: `preview`, a copy of
 * the item's own preview fields; `previewCacheKey`, the app's image-cache key;
 * and `renditionStatus`, which the server has already turned into
 * `feedStreamUrl`. None of them is on ShowcaseMediaItem, so the web cannot read
 * them. `displayUrl` left this list on 2026-11-04: the web's reel opens a first
 * page's image on it rather than on the original.
 */
export const SHOWCASE_APP_ONLY_MEDIA_FIELDS = ['preview', 'previewCacheKey', 'renditionStatus'] as const;

/**
 * What the server's cards carry for the app alone: `generationSetup`, the
 * post's settings line, which the app's Details draws off the card and the web
 * reads from its post page's own read instead.
 */
export const SHOWCASE_APP_ONLY_ITEM_FIELDS = ['generationSetup'] as const;

/**
 * The first feed page Explore hands its client, without
 * SHOWCASE_APP_ONLY_MEDIA_FIELDS: 15 of the 47 KB the twelve posts took in the
 * document on 2026-10-20. Nor SHOWCASE_APP_ONLY_ITEM_FIELDS.
 * `/api/showcase/feed` still sends them.
 */
export function toShowcaseBootstrapFeedPage(feed: ShowcaseFeedPage): ShowcaseFeedPage {
    return {
        ...feed,
        items: feed.items.map((item) => {
            const webItem: ShowcaseFeedItem = item.mediaItems
                ? { ...item, mediaItems: item.mediaItems.map(withoutAppOnlyMediaFields) }
                : { ...item };
            for (const field of SHOWCASE_APP_ONLY_ITEM_FIELDS) {
                delete webItem[field];
            }
            return webItem;
        }),
    };
}

function withoutAppOnlyMediaFields(mediaItem: ShowcaseMediaItem): ShowcaseMediaItem {
    const trimmed: ShowcaseMediaItem & Partial<Record<(typeof SHOWCASE_APP_ONLY_MEDIA_FIELDS)[number], unknown>> = {
        ...mediaItem,
    };
    for (const field of SHOWCASE_APP_ONLY_MEDIA_FIELDS) {
        delete trimmed[field];
    }
    return trimmed;
}

export function normalizeShowcaseCategory(value: string | null | undefined): ShowcaseCategory {
    if (value === 'motion' || value === 'ugc-ad') return 'video';
    if (value === 'media' || value === 'image' || value === 'video' || value === 'text') {
        return value;
    }

    return 'all';
}

export function normalizeShowcaseSourceKind(value: string | null | undefined): ShowcaseSourceKind {
    if (
        value === MAGICBOOKLET_SOURCE_KIND
        || value === LEGACY_EMPTYBOOKLET_SOURCE_KIND
        || value === LEGACY_UGC_COPY_SOURCE_KIND
    ) {
        return MAGICBOOKLET_SOURCE_KIND;
    }

    if (value === 'external' || value === 'manual') {
        return value;
    }

    return 'external';
}

export function isShowcaseItemCategory(value: string | null | undefined): value is ShowcaseItemCategory {
    return value === 'image' || value === 'video' || value === 'text';
}

export function getShowcaseMediaKind(
    category: ShowcaseItemCategory,
    postFormat: ShowcasePostFormat
): ShowcaseMediaKind | null {
    if (postFormat === 'text' || category === 'text') {
        return null;
    }

    return category === 'video' ? 'video' : 'image';
}

export function normalizeShowcaseSort(value: string | null | undefined): ShowcaseSort {
    if (
        value === 'recent'
        || value === 'top-saves'
        || value === 'top-remixes'
        || value === 'top-sales'
    ) {
        return value;
    }

    return 'for-you';
}

export function normalizeShowcaseUnlockFilter(value: string | null | undefined): ShowcaseUnlockFilter {
    if (value === 'with-unlock' || value === 'free' || value === 'paid') {
        return value;
    }

    return 'all';
}

export function normalizeShowcaseResourceFilter(value: string | null | undefined): ShowcaseResourceFilter {
    if (value === 'prompt' || value === 'workflow' || value === 'files' || value === 'notes' || value === 'remix') {
        return value;
    }

    return 'all';
}

export function parsePositiveInt(value: string | null | undefined, fallback: number): number {
    if (!value) {
        return fallback;
    }

    const parsed = Number.parseInt(value, 10);
    if (!Number.isFinite(parsed) || parsed < 0) {
        return fallback;
    }

    return parsed;
}

export function normalizeShowcaseOffset(
    offsetValue: string | null | undefined,
    pageValue: string | null | undefined,
    limit: number
): number {
    if (offsetValue) {
        return parsePositiveInt(offsetValue, 0);
    }

    if (!pageValue) {
        return 0;
    }

    const page = Math.max(1, parsePositiveInt(pageValue, 1));
    return (page - 1) * limit;
}
