'use client';

import { Loader2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { useAuth } from '@/components/AuthProvider';
import { feedChipClassName, HOME_FEED_COLUMN_CLASS, HOME_FEED_DETAIL_CONTEXT } from '@/components/HomeFeedSkeleton';
import NewPostsPill, { newPostsScrollBehavior } from '@/components/NewPostsPill';
import { useOptimisticPostSave } from '@/components/useOptimisticPostSave';
import { publishNavigationStart } from '@/components/navigation-progress-state';
import FeedMediaLightbox from '@/app/feed/FeedMediaLightbox';
import FeedPostCard, { type FeedDetailContext } from '@/app/feed/FeedPostCard';
import { countFeedOverlayOpen } from '@/components/inline-video/feed-overlay';
import WindowedFeedList from '@/app/feed/WindowedFeedList';
import SkeletonLoader from '@/components/SkeletonLoader';
import { FEED_CHIPS, FEED_PAGE_SIZE, getFeedChip, type FeedChipId } from '@/lib/post-feed-chips';
import { LOAD_MORE_ROOT_MARGIN, loadMoreRetryDelayMs } from '@/lib/load-more-policy';
import { HOME_CHIP_MARK } from '@/lib/address-first-paint';
import { useFirstPaintMark } from '@/lib/use-first-paint-mark';
import {
    blockCreatorAfterConfirmation,
    reportCreatorAfterConfirmation,
    reportPostAfterConfirmation,
    type FeedSafetyOutcome,
} from '@/lib/feed-safety-actions';
import { createPostFeedCardBuilder } from '@/lib/post-feed-card';
import type { PostFeedCard } from '@/lib/post-feed-presentation';
import { claimFreeRecipe } from '@/lib/free-recipe-claim-client';
import {
    FEED_REMOVAL_UNDO_MS,
    FEED_UNDO_FAILED_MESSAGE,
    FeedRemovalUndoRow,
    feedRemovalLabel,
    flushShowcaseFeedEventsBeforeRefresh,
    getShowcaseFeedSessionId,
    getShowcaseRecommendation,
    putBackRemovedFeedItems,
    QualifiedImpressionBoundary,
    sendShowcaseFeedEvent,
    sendShowcaseResourceOpenEvent,
    undoShowcaseFeedFeedbackAfterHide,
    type FeedRemoval,
    type ShowcaseFeedbackAction,
} from '@/app/showcase/ShowcaseFeedInteraction';
import { useMostVisibleVideoTile } from '@/app/showcase/use-most-visible-video-tile';
import { feedNewestCategoryFor, newestCreatedAtOf, useNewPostsProbe, type NewPostsProbeLane } from '@/lib/feed-newest-probe';
import { onHomeFeedRefresh } from '@/lib/home-feed-refresh';
import { checkMediaAvailability } from '@/lib/media-availability-client';
import { removeFromHomeShelf } from '@/lib/home-shelf-removals';
import { buildShowcaseDetailPath, getCurrentInternalPath } from '@/lib/share';
import { REMIX_UNLOCK_REQUIRED_CODE, requestShowcaseRemix, ShowcaseRemixRequestError } from '@/lib/showcase-remix-client';
import type { ShowcaseFeedItem, ShowcaseFeedPage, ShowcaseMediaItem } from '@/lib/showcase';
import {
    buildShowcaseClientCacheKey,
    readShowcaseClientSnapshotToRestore,
    writeShowcaseClientSnapshot,
    type ShowcaseClientSnapshot,
} from '@/lib/showcase-client-cache';
import { mergeShowcaseFeedKeepingVisibleItems } from '@/lib/showcase-feed-stability';
import { scheduleIdleDebouncedWork } from '@/lib/schedule-idle-work';
import { itemsWithoutBlockedRemixCredits } from '../../../ugc-mobile/lib/remix-credit/remix-credit';

const FEED_SNAPSHOT_QUIET_PERIOD_MS = 1_000;
const FEED_SNAPSHOT_IDLE_TIMEOUT_MS = 1_000;
// A lane left and come back to within this long shows what it showed, as the
// app's per-lane query cache does; after it the lane loads afresh.
const LANE_CACHE_TTL_MS = 5 * 60_000;

/**
 * How a request for a lane's posts lands:
 * - `replace`: the lane's page one, behind the lane's spinner;
 * - `append`: the next page, after the posts already there;
 * - `merge`: page one again, under the posts already drawn (a guest's own
 *   page one). They keep their places and take the page's copies, with its
 *   deliveries, and the rest of the page follows them. No spinner and no
 *   alert: the lane as drawn works without it.
 */
type FeedFetchMode = 'replace' | 'append' | 'merge';

// One function for the life of the module: a new one each render re-keyed the
// windowed list, which then subscribed its scroll and resize listeners again.
const getCardKey = (card: PostFeedCard) => card.id;

// Where the top of an embedded lane lands when the pill takes the reader
// there: a rem under the shell's sticky top bar, 80px at the default text size.
// The bar is `--app-shell-topbar-height`, 4rem, so it grows with a larger text
// size and is measured; a fixed 80px put the lane's top under it.
function embeddedFeedTopOffset() {
    const bar = document.querySelector('.app-shell-header')?.getBoundingClientRect().height || 64;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    return bar + rem;
}

type LaneCacheEntry = {
    items: ShowcaseFeedItem[];
    nextOffset: number | null;
    nextCursor: string | null;
    /** The seed bucket the lane's last page named, for its next offset page. */
    nextSeedBucket: number | null;
    feedSessionId: string | null;
    cachedAt: number;
    /** When the lane's page one was fetched; null for the page the feed opened with. */
    fetchedAt: number | null;
};

type FeedbackNotice = { tone: 'success' | 'error'; message: string } | null;

type HiddenFromLane = {
    postIds: Set<string>;
    creatorIds: Set<string>;
    /**
     * Media addresses found gone when they failed to load. The address, not
     * the post: a post edited with new media comes back with that media, and
     * one archived keeps the address a cached page still names.
     */
    goneMediaUrls: Set<string>;
};

function emptyHiddenFromLane(): HiddenFromLane {
    return { postIds: new Set(), creatorIds: new Set(), goneMediaUrls: new Set() };
}

/**
 * A post the viewer removed this visit (not interested, hidden, reported or
 * blocked), or one that still holds media found gone when it failed to load.
 */
function isHiddenFromLane(hidden: HiddenFromLane, item: ShowcaseFeedItem) {
    return hidden.postIds.has(item.id)
        || Boolean(item.creator.id && hidden.creatorIds.has(item.creator.id))
        || Boolean(hidden.goneMediaUrls.size && item.mediaItems?.some((media) => hidden.goneMediaUrls.has(media.url)));
}

/**
 * What the card menu removed this visit, per viewer as the lane snapshots are
 * kept. Module state, not the feed's: opening a post unmounts the feed, and
 * the page one it comes back to would draw again a post a signed-out viewer
 * was told was gone "for this visit". A page load starts a new visit.
 */
const removedThisVisit = new Map<string, HiddenFromLane>();

function getRemovedThisVisit(viewerId: string | null): HiddenFromLane {
    // The server renders the feed for every visitor; only a browser has a
    // visit, and a server-wide map would keep one entry per viewer for good.
    if (typeof window === 'undefined') return emptyHiddenFromLane();
    const key = viewerId ?? 'signed-out';
    let removed = removedThisVisit.get(key);
    if (!removed) {
        removed = emptyHiddenFromLane();
        removedThisVisit.set(key, removed);
    }
    return removed;
}

/** Test helper: each case starts a new visit. */
export function forgetFeedRemovalsForTests() {
    removedThisVisit.clear();
}

function emptyFeedPage(): ShowcaseFeedPage {
    return { items: [], pageInfo: { hasMore: false, nextOffset: 0, nextCursor: null } as ShowcaseFeedPage['pageInfo'] };
}

/**
 * A snapshot's page with its save set put back on the posts: `isSaved` rides
 * on the item, so a save made before navigating away would come back undone.
 */
function feedFromSnapshot(snapshot: ShowcaseClientSnapshot): ShowcaseFeedPage {
    const savedItemIds = new Set(snapshot.savedItemIds);
    return {
        ...snapshot.feed,
        items: snapshot.feed.items.map((item) => ({ ...item, isSaved: savedItemIds.has(item.id) })),
    };
}

/** A kept page as a lane to show: where it goes on from, its session, when it was kept. */
function laneFromKept({ feed, cachedAt }: { feed: ShowcaseFeedPage; cachedAt: number }): LaneCacheEntry {
    return {
        items: feed.items,
        nextOffset: feed.pageInfo.hasMore ? feed.pageInfo.nextOffset : null,
        nextCursor: feed.pageInfo.hasMore ? feed.pageInfo.nextCursor ?? null : null,
        nextSeedBucket: feed.pageInfo.seedBucket ?? null,
        feedSessionId: getShowcaseFeedSessionId(feed),
        cachedAt,
        // Kept after its page one came, so its page is no younger.
        fetchedAt: cachedAt,
    };
}

function savedItemIdsOf(items: readonly ShowcaseFeedItem[]): string[] {
    return items.filter((item) => item.isSaved).map((item) => item.id);
}

/** Keeps `?chip=` in step with the lane, so a reload or Back lands on it. */
function writeLaneToUrl(laneId: FeedChipId) {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (laneId === 'for-you') url.searchParams.delete('chip'); else url.searchParams.set('chip', laneId);
    window.history.replaceState(window.history.state, '', url);
}

/** The lane `?chip=` names, For you when it names none. */
function readLaneFromUrl(): FeedChipId {
    return getFeedChip(new URLSearchParams(window.location.search).get('chip')).id;
}

/** The post page's way back, to the lane the post was opened from. */
function withLaneInReturnTo(context: FeedDetailContext, laneId: FeedChipId): FeedDetailContext {
    const url = new URL(context.returnTo, 'https://return.invalid');
    if (laneId === 'for-you') url.searchParams.delete('chip'); else url.searchParams.set('chip', laneId);
    const returnTo = `${url.pathname}${url.search}${url.hash}`;
    return returnTo === context.returnTo ? context : { ...context, returnTo };
}

/**
 * The open lightbox, held as a snapshot rather than a lookup by id: switching
 * lanes clears `items` and paging replaces them, either of which would leave a
 * derived lookup resolving to nothing while the viewer is still looking at it.
 */
type FeedLightboxState = {
    postId: string;
    title: string;
    mediaItems: ShowcaseMediaItem[];
    index: number;
} | null;

interface FeedClientProps {
    /**
     * Page one from the server, or null when its loader failed: the lane then
     * starts empty and fetches page one itself, with its own Retry.
     */
    initialFeed: ShowcaseFeedPage | null;
    /**
     * The lane the page drew. The address's `?chip=` is the lane the reader
     * is on, and where the two differ the feed switches to the address's after
     * mount (below): the static signed-out `/` cannot read the address, and
     * Back draws the render Next kept, from before the lane last changed.
     */
    initialChipId: FeedChipId;
    /** Where a post opened from the feed leads back to: Home's lane by default. */
    detailContext?: FeedDetailContext;
    /** One bounded server-inlined cover for the anonymous home LCP. */
    initialPriorityPreview?: {
        postId: string;
        mediaId: string;
        dataUrl: string;
    } | null;
    /**
     * The moment the server drew `initialFeed`'s ages at (`relativeTimeLabelsInstant`). The cards
     * are drawn at it while React hydrates the server's HTML, and at the browser's clock from the
     * render after: the signed-out `/` is cached for up to 15 minutes, and a card whose age had
     * moved on by the visit ("now" drawn as "15m") failed the hydration (React's #418).
     */
    renderedAt?: number | null;
}

/** Nothing changes this store: it tells the hydration render apart from every render after it. */
function subscribeToNothing() {
    return () => undefined;
}

function isBrowserRender() {
    return true;
}

function isServerHtmlRender() {
    return false;
}

function toggleInSet(current: Set<string>, id: string) {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
}

export default function FeedClient({
    initialFeed,
    initialChipId,
    detailContext = HOME_FEED_DETAIL_CONTEXT,
    initialPriorityPreview = null,
    renderedAt = null,
}: FeedClientProps) {
    const router = useRouter();
    const { session, user, isLoading: authLoading } = useAuth();
    const accessToken = session?.access_token ?? null;

    const [chipId, setChipId] = useState<FeedChipId>(initialChipId);
    // The lane the address named was drawn from the first paint by the stylesheet; the feed
    // takes it over once it draws that lane (src/lib/address-first-paint.ts).
    useFirstPaintMark(HOME_CHIP_MARK, chipId === FEED_CHIPS[0].id ? null : chipId);
    const viewerId = user?.id ?? null;
    // Posts and creators removed through the card menu. Pages and lanes that
    // arrive afterwards are filtered the same way, for the rest of the visit.
    const removedForViewer = useMemo(() => getRemovedThisVisit(viewerId), [viewerId]);
    // "Back to Home" from a post lands on the lane it was opened from.
    const laneDetailContext = useMemo(() => withLaneInReturnTo(detailContext, chipId), [chipId, detailContext]);

    // Opening a post unmounts this feed, so everything paged in after the server's
    // first page lives only in React state and dies on the way out. Coming back
    // then re-renders page one and immediately re-fetches, losing the reader's
    // place. A session snapshot — the same one the showcase grid keeps — restores
    // what was already loaded instead. One key per lane: `?chip=` brings the
    // reader back to the lane they left, and its snapshot is the one restored.
    const buildLaneCacheKey = useCallback((laneId: FeedChipId) => {
        const chip = getFeedChip(laneId);
        return buildShowcaseClientCacheKey({
            surface: 'home-feed',
            viewerId,
            category: chip.category,
            sort: chip.sort,
            tool: null,
            unlock: chip.unlock,
            resource: 'all',
        });
    }, [viewerId]);
    const cacheKey = useMemo(() => buildLaneCacheKey(chipId), [buildLaneCacheKey, chipId]);
    // False on the server and while React hydrates its HTML, true from the render after (React
    // renders once more when the browser's answer differs) and on a feed first drawn in the browser.
    const drawnInBrowser = useSyncExternalStore(subscribeToNothing, isBrowserRender, isServerHtmlRender);
    // Read once: a later read could pick up a snapshot this component just wrote
    // and clobber live state with a stale copy of itself.
    const [keptLane] = useState(() => {
        const snapshot = readShowcaseClientSnapshotToRestore(buildLaneCacheKey(initialChipId));
        if (!snapshot || snapshot.feed.items.length <= (initialFeed?.items.length ?? 0)) return null;
        return { feed: feedFromSnapshot(snapshot), cachedAt: snapshot.cachedAt };
    });
    // A feed mounted in the browser (Back to Home inside the app) opens on the kept lane, so the
    // reader is among their posts from its first frame. A feed React takes over from the server's
    // HTML (Home's address loaded again, Back from another site) opens on the lane the server drew,
    // and the kept lane is drawn over it before the browser paints again (the layout effect below):
    // drawn in its place, the longer lane failed the hydration (React's #418), and React drew the
    // whole page again.
    const [restoredSnapshot] = useState(() => (drawnInBrowser ? keptLane : null));
    // The server's lane is on screen in the kept lane's place: nothing pages it, keeps it or asks
    // for its page one again.
    const [keptLaneWaits, setKeptLaneWaits] = useState(() => keptLane !== null && !drawnInBrowser);
    const restoredFeed = restoredSnapshot?.feed ?? null;
    // The viewer the feed mounted for: signing in or out elsewhere must not
    // swap the seed, which would reset the lane under the reader.
    const [removedAtMount] = useState(() => getRemovedThisVisit(viewerId));
    const seedFeed = useMemo(() => {
        const feed = restoredFeed ?? initialFeed ?? emptyFeedPage();
        // The server's page one still holds what was removed before this mount.
        const items = feed.items.filter((item) => !isHiddenFromLane(removedAtMount, item));
        return items.length === feed.items.length ? feed : { ...feed, items };
    }, [initialFeed, removedAtMount, restoredFeed]);
    // Page one is asked for when the server could not read it and no kept lane stands in for it.
    const needsInitialFetch = initialFeed === null && !keptLane;
    // The posts whose saves are read from the server as the feed mounts. A kept lane's hearts are
    // the ones it was kept with, so a post saved on its own page since then would draw an empty
    // heart: the kept lane is read, also when it is drawn over the server's page rather than
    // seeding the feed.
    const savedStateItems = keptLane && !restoredSnapshot ? keptLane.feed.items : seedFeed.items;

    const [nextOffset, setNextOffset] = useState<number | null>(
        seedFeed.pageInfo.hasMore ? seedFeed.pageInfo.nextOffset : null
    );
    // Offset alone re-runs the whole ranking for every page loaded outside the
    // server's two-minute session-reuse window, persisting a fresh session and
    // up to 121 rows each time -- three pages could write ~363 rows instead of
    // 121. It is also why items repeated across pages, which the id guard in
    // `fetchPage` was papering over. The cursor continues the ranking that
    // produced page one instead of ranking again.
    const [nextCursor, setNextCursor] = useState<string | null>(
        seedFeed.pageInfo.hasMore ? seedFeed.pageInfo.nextCursor ?? null : null
    );
    // A page with no cursor that For you ranked from the shared seed names the
    // seed's bucket. The next offset page sends it back and is ranked from the
    // same seed, so it continues the order this page was cut from: a page one
    // from the static `/` or the server's cache can be older than its bucket.
    const [nextSeedBucket, setNextSeedBucket] = useState<number | null>(
        seedFeed.pageInfo.seedBucket ?? null
    );
    const [loadingMore, setLoadingMore] = useState(false);
    // The ranker groups a viewer's events into one session. It arrives on the
    // feed page rather than the item, so it has to be carried forward as pages
    // load or every event after the first page lands in a stale session.
    const [feedSessionId, setFeedSessionId] = useState(() => getShowcaseFeedSessionId(seedFeed));
    // A lane the server could not read is drawn loading, by the server and by the hydration.
    const [switching, setSwitching] = useState(initialFeed === null && !restoredFeed);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [feedbackNotice, setFeedbackNotice] = useState<FeedbackNotice>(null);
    // When the lane's page one was fetched, for the "New posts" probe (D2): a
    // snapshot's is no later than when it was kept; the server's page counts
    // from the mount (null).
    const [laneFetchedAt, setLaneFetchedAt] = useState<number | null>(() => restoredSnapshot?.cachedAt ?? null);
    // The card a Not interested or Hide just took out, while its place offers Undo.
    const [pendingRemoval, setPendingRemoval] = useState<FeedRemoval<ShowcaseFeedItem> | null>(null);
    const removalIdRef = useRef(0);
    // Removals the reader took back: their hide's answer, when it comes, changes nothing on screen.
    const undoneRemovalIdsRef = useRef(new Set<number>());
    const rootRef = useRef<HTMLDivElement | null>(null);
    const [remixingId, setRemixingId] = useState<string | null>(null);
    const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
    const [commentsOpenIds, setCommentsOpenIds] = useState<Set<string>>(() => new Set());
    // One lightbox for the whole feed, not one per card: a paginated feed
    // accumulates 50+ cards, and each would otherwise carry its own Escape
    // listener, scroll lock and focus trap.
    const [lightbox, setLightbox] = useState<FeedLightboxState>(null);
    // The clip most in view plays by itself, muted, one at a time, on every
    // device, as Reddit's feed does: a mouse no longer has to hover a card to
    // start it, and a phone no longer shows posters until one is tapped open.
    // None while the lightbox is open over the feed, as Explore plays none
    // under its reel: a card under it would stream unseen.
    const [mostVisibleVideoCardId, observeVideoTile] = useMostVisibleVideoTile(true);
    const playingCardId = lightbox ? null : mostVisibleVideoCardId;
    // Hovering the same card repeatedly must not re-issue the prefetch. Keyed
    // by address: the post's way back names the lane it is opened from.
    const prefetchedHrefsRef = useRef<Set<string>>(new Set());
    const requestIdRef = useRef(0);
    const activeRequestRef = useRef<AbortController | null>(null);
    const pendingLoadMoreKeyRef = useRef<string | null>(null);
    // State updates commit after the current event. This ref closes the small
    // gap in which an old IntersectionObserver callback can otherwise abort a
    // lane-replacement request before `switching` reaches the observer effect.
    const pagingBlockedRef = useRef(false);
    // Load more pages that failed in a row; any page that loads resets it.
    const loadMoreFailuresRef = useRef(0);
    const sentinelRef = useRef<HTMLDivElement | null>(null);
    // Lanes left this visit, restored on return instead of refetched.
    const laneCacheRef = useRef(new Map<FeedChipId, LaneCacheEntry>());
    // The last page one of the current lane; a snapshot carries its session.
    const lanePageRef = useRef<ShowcaseFeedPage | null>(initialFeed);
    // For you's page one has been read by this client for this viewer, so a
    // guest's own page one is not asked for again.
    const forYouFetchedRef = useRef(false);
    const pendingFeedSnapshotRef = useRef<{
        key: string;
        snapshot: Omit<ShowcaseClientSnapshot, 'cachedAt'>;
    } | null>(null);
    const flushFeedSnapshot = useCallback(() => {
        const pending = pendingFeedSnapshotRef.current;
        if (!pending) return;
        pendingFeedSnapshotRef.current = null;
        writeShowcaseClientSnapshot(pending.key, pending.snapshot);
    }, []);
    // The lane's posts as last rendered, for the save event the request's
    // answer sends: it arrives after the render that started it.
    const feedItemsForEventsRef = useRef<ShowcaseFeedItem[]>(seedFeed.items);

    const {
        items,
        setItems,
        savedItemIds,
        addSavedItemIds,
        toggleSave,
    } = useOptimisticPostSave<ShowcaseFeedItem>({
        // The seed page only, and it never changes identity. The hook resets its
        // optimistic save state whenever `initialItems` does, so later pages go
        // through `setItems` — otherwise loading page 2 would roll back a save the
        // viewer just made on page 1.
        initialItems: seedFeed.items,
        savedStateItems,
        accessToken,
        isSignedIn: Boolean(user),
        // With the way back: a bare /login landed the viewer on /create afterwards.
        onAuthRequired: () => { router.push(`/login?returnUrl=${encodeURIComponent(getCurrentInternalPath('/'))}`); },
        onError: (error) => {
            console.error('Failed to save feed post:', error);
            // The notice, not the load alert: that alert's Retry loads a page,
            // and at the end of a lane it reloads the lane from the top.
            setFeedbackNotice({ tone: 'error', message: 'Could not update that save. Try again.' });
        },
        // The ranker hears a save from the Home feed as it does from Explore and
        // the reel. Best effort: the hook never undoes a save for its failure.
        onSuccess: ({ id, isSaved }) => {
            const index = feedItemsForEventsRef.current.findIndex((candidate) => candidate.id === id);
            if (index < 0) return;
            return sendShowcaseFeedEvent({
                item: feedItemsForEventsRef.current[index],
                eventType: isSaved ? 'save' : 'unsave',
                sourceSurface: 'feed',
                accessToken,
                feedSessionId,
                fallbackPosition: index,
            });
        },
        sourceSurface: 'feed',
    });
    useEffect(() => {
        feedItemsForEventsRef.current = items;
    }, [items]);

    // An item that did not change keeps its card, and the memoised card skips
    // its render: a save re-renders the saved card alone, and a page only its
    // own cards.
    const [buildCards] = useState(() => createPostFeedCardBuilder());
    const cards = useMemo(
        () => buildCards(items, drawnInBrowser || renderedAt === null ? new Date() : new Date(renderedAt)),
        [buildCards, drawnInBrowser, items, renderedAt],
    );

    const fetchPage = useCallback(async (
        targetChipId: FeedChipId,
        offset: number,
        mode: FeedFetchMode,
        cursor: string | null = null,
        seedBucket: number | null = null,
    ) => {
        const append = mode === 'append';
        if (append && pagingBlockedRef.current) return;

        // Page one always restarts the ranking, so it never carries a cursor
        // forward from the lane it is leaving.
        const continuationCursor = append ? cursor : null;
        const requestKey = `${targetChipId}:${continuationCursor ?? offset}`;
        if (append && pendingLoadMoreKeyRef.current === requestKey) return;

        const requestId = ++requestIdRef.current;
        activeRequestRef.current?.abort();
        const controller = new AbortController();
        activeRequestRef.current = controller;
        pagingBlockedRef.current = true;

        if (append) pendingLoadMoreKeyRef.current = requestKey;
        if (mode === 'replace') {
            setSwitching(true);
            // The lane is drawn afresh: a removal still offering Undo stands.
            setPendingRemoval(null);
        }
        if (append) setLoadingMore(true);
        if (mode !== 'merge') setLoadError(null);

        try {
            const chip = getFeedChip(targetChipId);
            const params = new URLSearchParams({
                limit: String(FEED_PAGE_SIZE),
                sort: chip.sort,
            });
            // Either/or, not both: the server zeroes the offset whenever a
            // cursor is present, so sending both only invites confusion when
            // reading a request log. Non-ranked sorts never produce a cursor
            // and keep paging by offset exactly as before.
            if (continuationCursor) {
                params.set('cursor', continuationCursor);
            } else {
                params.set('offset', String(offset));
                // Only For you ranks from a seed, and only a later page needs it.
                if (append && chip.sort === 'for-you' && seedBucket !== null) {
                    params.set('seedBucket', String(seedBucket));
                }
            }
            if (chip.unlock !== 'all') params.set('unlock', chip.unlock);
            if (chip.category !== 'all') params.set('category', chip.category);

            // A For you page one starts a new ranked session, which reads the
            // impressions recorded by then; Recent has no seen check to wait for.
            if (!append && chip.sort === 'for-you') {
                await flushShowcaseFeedEventsBeforeRefresh();
                if (requestId !== requestIdRef.current) return;
            }
            const response = await fetch(
                `/api/showcase/feed?${params.toString()}`,
                {
                    ...(accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : {}),
                    signal: controller.signal,
                }
            );
            if (!response.ok) throw new Error(`Feed request failed with ${response.status}`);

            const page = await response.json() as ShowcaseFeedPage;
            if (requestId !== requestIdRef.current) return;
            loadMoreFailuresRef.current = 0;

            const visibleItems = page.items.filter((item) => !isHiddenFromLane(removedForViewer, item));
            if (!append) {
                lanePageRef.current = page;
                setLaneFetchedAt(Date.now());
            }
            if (!append && targetChipId === 'for-you') forYouFetchedRef.current = true;
            setItems((current) => {
                if (mode === 'replace') return visibleItems;
                if (mode === 'merge') {
                    const merged = mergeShowcaseFeedKeepingVisibleItems(current, visibleItems, current.length);
                    // Nothing new keeps the array, and with it every card.
                    return merged.length === current.length && merged.every((item, index) => item === current[index])
                        ? current
                        : merged;
                }
                // The ranker can repeat an item across pages; the id guard keeps
                // React keys unique rather than trusting the page boundary.
                return [...current, ...visibleItems.filter((item) => !current.some((existing) => existing.id === item.id))];
            });
            addSavedItemIds(visibleItems.filter((item) => item.isSaved).map((item) => item.id));
            setNextOffset(page.pageInfo.hasMore ? page.pageInfo.nextOffset : null);
            setNextCursor(page.pageInfo.hasMore ? page.pageInfo.nextCursor ?? null : null);
            setNextSeedBucket(page.pageInfo.seedBucket ?? null);
            // Page one starts a new session and adopts whatever the page says,
            // including nothing. Paging within a lane keeps the session it
            // already has rather than dropping it for an unranked page.
            const nextFeedSessionId = getShowcaseFeedSessionId(page);
            if (!append || nextFeedSessionId) {
                setFeedSessionId(nextFeedSessionId);
            }
        } catch (error) {
            if (error instanceof Error && error.name === 'AbortError') return;
            if (requestId !== requestIdRef.current) return;

            console.error('Failed to load feed page:', error);
            if (mode === 'merge') {
                // The lane as drawn still works; asking again would fail again.
                forYouFetchedRef.current = true;
            } else if (mode === 'replace') {
                setItems([]);
                setNextOffset(null);
                setNextCursor(null);
                setNextSeedBucket(null);
                setLoadError('Could not load this lane.');
            } else {
                loadMoreFailuresRef.current += 1;
                setLoadError('Could not load more posts. What you already loaded is still here.');
            }
        } finally {
            if (pendingLoadMoreKeyRef.current === requestKey) {
                pendingLoadMoreKeyRef.current = null;
            }
            if (requestId === requestIdRef.current) {
                activeRequestRef.current = null;
                pagingBlockedRef.current = false;
                setLoadingMore(false);
                setSwitching(false);
            }
        }
    }, [accessToken, addSavedItemIds, removedForViewer, setItems]);

    useEffect(() => () => {
        requestIdRef.current += 1;
        activeRequestRef.current?.abort();
    }, []);

    useEffect(() => {
        // Keyed on the lane still being empty rather than a one-shot flag: an
        // effect cleanup (strict mode, Fast Refresh) aborts the request in
        // flight, and the re-run has to start it again.
        if (!needsInitialFetch || items.length > 0 || loadError) return;
        // Another lane the address names is fetched by the switch after mount.
        if (readLaneFromUrl() !== initialChipId) return;
        void fetchPage(initialChipId, 0, 'replace');
        // `items` and `loadError` are read, not reacted to: a token refresh
        // mid-request must not start a second one.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [fetchPage, initialChipId, needsInitialFetch]);

    // A guest's page one on the static `/` is
    // built for everyone: it has no session and no card has a delivery, so
    // nothing on it reaches the ranker and the menu's feedback has nothing to
    // name. The guest's own page one, asked for once the page is live (the
    // request sets the feed cookie and starts the session), gives the cards
    // already drawn their deliveries in place, and the lane its cursor. Keyed
    // on what the lane shows, as the fetch above is: a cleanup that aborts the
    // request lets the re-run ask again.
    useEffect(() => {
        if (authLoading || viewerId || chipId !== 'for-you' || feedSessionId) return;
        // The server's page in a kept lane's place: the run after it sees the kept lane's session.
        if (switching || loadError || forYouFetchedRef.current || keptLaneWaits) return;
        // Another lane the address names is switched to after mount, and this
        // run still sees For you.
        if (readLaneFromUrl() !== chipId) return;
        void fetchPage('for-you', 0, 'merge');
    }, [authLoading, chipId, feedSessionId, fetchPage, keptLaneWaits, loadError, switching, viewerId]);

    useEffect(() => {
        // An empty list is the transient state mid chip-switch, never a
        // snapshot worth coming back to, and the server's page is not the lane
        // kept over it.
        if (items.length === 0 || keptLaneWaits) return;

        pendingFeedSnapshotRef.current = {
            key: cacheKey,
            snapshot: {
                feed: {
                    ...(lanePageRef.current ?? seedFeed),
                    items,
                    feedSessionId,
                    pageInfo: {
                        ...seedFeed.pageInfo,
                        // hasMore keys on either continuation, or restoring a
                        // snapshot whose last page returned a cursor but no offset
                        // would look like the end of the feed.
                        hasMore: nextOffset !== null || nextCursor !== null,
                        nextOffset,
                        nextCursor,
                        ...(nextSeedBucket === null ? { seedBucket: undefined } : { seedBucket: nextSeedBucket }),
                    },
                },
                renderedItemCount: items.length,
                savedItemIds: [...savedItemIds],
            },
        };
        return scheduleIdleDebouncedWork(
            flushFeedSnapshot,
            FEED_SNAPSHOT_QUIET_PERIOD_MS,
            FEED_SNAPSHOT_IDLE_TIMEOUT_MS,
        );
    }, [cacheKey, feedSessionId, flushFeedSnapshot, items, keptLaneWaits, nextCursor, nextOffset, nextSeedBucket, savedItemIds, seedFeed]);

    useEffect(() => flushFeedSnapshot, [flushFeedSnapshot]);

    // A page that failed to load more: a lane that failed has no continuation left.
    const pageFailed = Boolean(loadError) && (nextOffset !== null || nextCursor !== null);
    const retryLoad = () => void fetchPage(
        chipId,
        nextOffset ?? 0,
        // Nothing left to continue from means retrying has to restart the lane
        // rather than page on.
        nextOffset === null && nextCursor === null ? 'replace' : 'append',
        nextCursor,
        nextSeedBucket,
    );

    // The network coming back asks for the failed page again, its retries anew.
    useEffect(() => {
        if (!pageFailed) return undefined;
        const onOnline = () => {
            loadMoreFailuresRef.current = 0;
            setLoadError(null);
        };
        window.addEventListener('online', onOnline);
        return () => window.removeEventListener('online', onOnline);
    }, [pageFailed]);

    useEffect(() => {
        const sentinel = sentinelRef.current;
        // A ranked lane can hand back a cursor and no offset, so either
        // continuation means there is more to load.
        if (
            !sentinel
            || switching
            || loadingMore
            || keptLaneWaits
            || (nextOffset === null && nextCursor === null)
        ) return;

        // After a failed page the observer is made again only once a wait has
        // passed, longer each time, and after the last wait not at all: the
        // alert's Retry asks then (load-more-policy, as Marketplace's list waits).
        const delay = loadMoreRetryDelayMs(loadError ? loadMoreFailuresRef.current : 0);
        if (delay === null) return;

        let observer: IntersectionObserver | null = null;
        const observe = () => {
            observer = new IntersectionObserver((entries) => {
                if (
                    !pagingBlockedRef.current
                    && entries.some((entry) => entry.isIntersecting)
                ) {
                    void fetchPage(chipId, nextOffset ?? 0, 'append', nextCursor, nextSeedBucket);
                }
            }, { rootMargin: LOAD_MORE_ROOT_MARGIN });
            observer.observe(sentinel);
        };
        const timer = delay > 0 ? window.setTimeout(observe, delay) : null;
        if (timer === null) observe();
        return () => {
            if (timer !== null) window.clearTimeout(timer);
            observer?.disconnect();
        };
    }, [chipId, fetchPage, keptLaneWaits, loadError, loadingMore, nextCursor, nextOffset, nextSeedBucket, switching]);

    // A lane drawn as it was kept, with no spinner, in place of the one on
    // screen: a request still in flight for that one lands nowhere.
    const showKeptLane = useCallback((kept: LaneCacheEntry) => {
        requestIdRef.current += 1;
        activeRequestRef.current?.abort();
        activeRequestRef.current = null;
        pagingBlockedRef.current = false;
        setSwitching(false);
        setLoadingMore(false);
        setLoadError(null);
        loadMoreFailuresRef.current = 0;
        // A post removed from another lane since this one was kept stays gone.
        setItems(kept.items.filter((item) => !isHiddenFromLane(removedForViewer, item)));
        setNextOffset(kept.nextOffset);
        setNextCursor(kept.nextCursor);
        setNextSeedBucket(kept.nextSeedBucket);
        setFeedSessionId(kept.feedSessionId);
        setLaneFetchedAt(kept.fetchedAt);
    }, [removedForViewer, setItems]);

    // `snapshot`: the lane as an earlier mount of the feed left it, shown when
    // this mount has no fresher copy of its own.
    const selectChip = useCallback((nextChipId: FeedChipId, snapshot: LaneCacheEntry | null = null) => {
        if (nextChipId === chipId) {
            // The active chip again is the one way to refresh from the top.
            void fetchPage(chipId, 0, 'replace');
            return;
        }
        laneCacheRef.current.set(chipId, {
            items,
            nextOffset,
            nextCursor,
            nextSeedBucket,
            feedSessionId,
            cachedAt: Date.now(),
            fetchedAt: laneFetchedAt,
        });
        setChipId(nextChipId);
        setExpandedIds(new Set());
        setCommentsOpenIds(new Set());
        setLightbox(null);
        setFeedbackNotice(null);
        // Another lane: a removal still offering Undo stands.
        setPendingRemoval(null);
        writeLaneToUrl(nextChipId);

        const cached = laneCacheRef.current.get(nextChipId);
        const kept = cached && cached.items.length > 0 && Date.now() - cached.cachedAt < LANE_CACHE_TTL_MS
            ? cached
            : snapshot;
        if (kept && kept.items.length > 0) {
            // Back to a lane seen minutes ago: show it as it was, no spinner.
            // Its saves need no adding back: the saved set is shared by every
            // lane and already holds what this lane's pages brought, while the
            // posts' own flags are as old as the cache and would bring back a
            // save undone since.
            showKeptLane(kept);
            return;
        }
        setItems([]);
        setNextOffset(null);
        setNextCursor(null);
        setNextSeedBucket(null);
        void fetchPage(nextChipId, 0, 'replace');
    }, [chipId, feedSessionId, fetchPage, items, laneFetchedAt, nextCursor, nextOffset, nextSeedBucket, setItems, showKeptLane]);

    // The address names the lane the reader is on, and the page can have drawn
    // another: the static `/` renders For you whatever `?chip=` says, and Back
    // from a post draws the render Next kept, from before `writeLaneToUrl`
    // changed the lane without its knowing (owner's report, 2026-11-15: a note
    // opened from Notes came back to For you, by Back and by "Back to Home").
    // So the address's lane is shown after mount, as it was left when its
    // snapshot is still fresh. Before the first paint: a frame of the other
    // lane would flash under the lane's chip. The lane kept over the one the
    // server drew comes back here too, once React has taken over the server's
    // HTML: on screen, or for its chip when the address names another lane.
    useLayoutEffect(() => {
        const urlLaneId = readLaneFromUrl();
        const kept = keptLaneWaits ? keptLane : null;
        if (kept) {
            addSavedItemIds(savedItemIdsOf(kept.feed.items));
            setKeptLaneWaits(false);
        }
        if (urlLaneId === initialChipId) {
            if (kept) showKeptLane(laneFromKept(kept));
            return;
        }

        const snapshot = readShowcaseClientSnapshotToRestore(buildLaneCacheKey(urlLaneId));
        if (!snapshot || snapshot.feed.items.length === 0) {
            selectChip(urlLaneId);
        } else {
            const feed = feedFromSnapshot(snapshot);
            lanePageRef.current = feed;
            addSavedItemIds(savedItemIdsOf(feed.items));
            selectChip(urlLaneId, laneFromKept({ feed, cachedAt: snapshot.cachedAt }));
        }
        // Left as the reader had left it, not as the server drew it.
        if (kept) laneCacheRef.current.set(initialChipId, { ...laneFromKept(kept), cachedAt: Date.now() });
        // Once, on mount: from then on the address follows the lane.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const toggleExpanded = useCallback((id: string) => {
        setExpandedIds((current) => toggleInSet(current, id));
    }, []);

    const toggleComments = useCallback((id: string) => {
        setCommentsOpenIds((current) => toggleInSet(current, id));
    }, []);

    // An open thread reports its count after every page it loads, mostly
    // unchanged. A new items array rebuilds every card and re-renders the
    // whole feed, so it is made only when this post's count moved.
    const applyCommentCount = useCallback((postId: string, commentCount: number) => {
        const nextCount = Math.max(0, commentCount);
        setItems((current) => {
            const index = current.findIndex((item) => item.id === postId);
            if (index < 0 || current[index].commentCount === nextCount) return current;
            const next = [...current];
            next[index] = { ...current[index], commentCount: nextCount };
            return next;
        });
    }, [setItems]);

    // The save hook returns a new toggleSave on every render; the cards get one
    // function that reads the latest through a ref.
    const toggleSaveRef = useRef(toggleSave);
    toggleSaveRef.current = toggleSave;
    const handleToggleSave = useCallback((postId: string) => {
        void toggleSaveRef.current(postId);
    }, []);
    const cardsRef = useRef(cards);
    cardsRef.current = cards;
    // The 'recent' lane is unranked, so its cards carry no deliveryId and
    // sendShowcaseFeedEvent drops the event. That is correct, not a bug to fix:
    // an unranked impression has nothing to attribute the share to.
    const handleShared = useCallback((postId: string, cardIndex: number) => {
        const card = cardsRef.current.find((candidate) => candidate.id === postId);
        if (!card) return;
        void sendShowcaseFeedEvent({
            item: card.item,
            eventType: 'share',
            sourceSurface: 'feed',
            accessToken,
            feedSessionId,
            fallbackPosition: cardIndex,
        }).catch(() => undefined);
    }, [accessToken, feedSessionId]);
    // The recipe chip opens the post at its resources: the ranker hears it once
    // per delivery, as `resource_open`.
    const handleOpenResources = useCallback((postId: string) => {
        const cardIndex = cardsRef.current.findIndex((candidate) => candidate.id === postId);
        if (cardIndex < 0) return;
        sendShowcaseResourceOpenEvent({
            item: cardsRef.current[cardIndex].item,
            sourceSurface: 'feed',
            accessToken,
            feedSessionId,
            fallbackPosition: cardIndex,
        });
    }, [accessToken, feedSessionId]);
    const handleOpenMedia = useCallback((postId: string, mediaIndex: number) => {
        const card = cardsRef.current.find((candidate) => candidate.id === postId);
        if (!card) return;
        // A clip the viewer started stops under the post (`feed-overlay.ts`).
        countFeedOverlayOpen();
        setLightbox({
            postId: card.id,
            title: card.title,
            // Sorted to match the card's own carousel, so the index refers to
            // the slide that was clicked.
            mediaItems: (card.item.mediaItems ?? [])
                .slice()
                .sort((left, right) => left.sortOrder - right.sortOrder),
            index: mediaIndex,
        });
    }, []);
    // Every way into a post sends `open`: the card, its title link, a new tab,
    // Read more. The ranker counts it toward the post's usefulness and the
    // viewer's interests; seen-suppression reads impressions only.
    const recordOpen = useCallback((postId: string) => {
        const cardIndex = cardsRef.current.findIndex((candidate) => candidate.id === postId);
        if (cardIndex < 0) return;
        void sendShowcaseFeedEvent({
            item: cardsRef.current[cardIndex].item,
            eventType: 'open',
            sourceSurface: 'feed',
            accessToken,
            feedSessionId,
            fallbackPosition: cardIndex,
        }).catch(() => undefined);
    }, [accessToken, feedSessionId]);
    // The post's address carries the card's delivery, so a report or a comment
    // filed on the post page is credited to it. Opened and warmed alike: the
    // prefetch has to be of the address the click opens.
    const buildPostPath = useCallback((postId: string, section?: 'resources') => {
        const item = cardsRef.current.find((card) => card.id === postId)?.item;
        return buildShowcaseDetailPath(postId, {
            ...laneDetailContext,
            section,
            deliveryId: item ? getShowcaseRecommendation(item)?.deliveryId : null,
        });
    }, [laneDetailContext]);
    const handleOpenPost = useCallback((postId: string) => {
        recordOpen(postId);
        // An imperative push raises no link status, so the progress bar has to
        // be told the click happened. Client-side navigation keeps the shell
        // alive; a full document load here made every post click pay for a
        // cold reload out and another one back.
        const postPath = buildPostPath(postId);
        publishNavigationStart(postPath);
        router.push(postPath);
    }, [buildPostPath, recordOpen, router]);
    const handlePrefetchPost = useCallback((postId: string) => {
        const href = buildPostPath(postId);
        if (prefetchedHrefsRef.current.has(href)) return;
        prefetchedHrefsRef.current.add(href);
        router.prefetch(href);
    }, [buildPostPath, router]);
    // Not interested / Hide creator, as the app's card menu and the showcase
    // grid offer: the post (or the creator's posts) leave the lane at once, the
    // ranker hears why, and a failed save puts them back. For five seconds the
    // card's place offers Undo (D7).
    const handleFeedback = useCallback(async (postId: string, action: ShowcaseFeedbackAction) => {
        // The lane through the ref, as the other card handlers read it: with
        // `items` among its deps, every save and page made a new handler, and
        // every mounted card rendered again for it.
        const lane = cardsRef.current.map((card) => card.item);
        const target = lane.find((candidate) => candidate.id === postId);
        if (!target) return;
        if (action === 'hide_creator' && (!target.creator.id || target.creator.id === user?.id)) return;

        const removed = lane
            .map((item, index) => ({ item, index }))
            .filter(({ item }) => (action === 'hide_creator'
                ? item.creator.id === target.creator.id
                : item.id === postId));
        if (removed.length === 0) return;

        const hidden = removedForViewer;
        if (action === 'hide_creator' && target.creator.id) hidden.creatorIds.add(target.creator.id);
        else hidden.postIds.add(postId);
        // Home's shelf, drawn above this lane, lets them go as well.
        removeFromHomeShelf(action === 'hide_creator' ? { creatorId: target.creator.id } : { postId });
        const removedIds = new Set(removed.map(({ item }) => item.id));
        setFeedbackNotice(null);
        setItems((current) => current.filter((item) => !removedIds.has(item.id)));
        setLightbox((current) => (current && removedIds.has(current.postId) ? null : current));

        const doneMessage = !user
            ? action === 'hide_creator'
                ? `Posts from ${target.creator.name} are hidden for this visit.`
                : 'Post removed for this visit.'
            : action === 'hide_creator'
                ? `Posts from ${target.creator.name} are now hidden.`
                : 'Thanks. We\u2019ll show you fewer posts like that.';
        // Signed out, the server takes feedback only on a post it delivered,
        // and refuses the rest: page one of the static `/` and the Recent lane
        // carry no delivery. The removal stays with this visit; nothing is sent.
        const hideRequest = !user && !getShowcaseRecommendation(target)?.deliveryId
            ? null
            : sendShowcaseFeedEvent({
                item: target,
                eventType: action,
                sourceSurface: 'feed',
                accessToken,
                feedSessionId,
                fallbackPosition: removed[0].index,
                metadata: { creatorId: target.creator.id },
            }).then(() => true, (error: unknown) => {
                console.error('Failed to save feed feedback:', error);
                return false;
            });
        // The row stands where the card stood, among the cards left: a hidden
        // creator's posts above it go too.
        const anchorAt = removed.findIndex(({ item }) => item.id === postId);
        const removal: FeedRemoval<ShowcaseFeedItem> = {
            id: ++removalIdRef.current,
            postId,
            label: feedRemovalLabel(action, target.creator.name),
            target: action === 'hide_creator' && target.creator.id
                ? { feedbackType: 'hide_creator', creatorId: target.creator.id }
                : { feedbackType: 'not_interested', postId },
            removed,
            rowIndex: removed[anchorAt].index - anchorAt,
            hideRequest,
        };
        setPendingRemoval(removal);

        if (!hideRequest || await hideRequest) {
            if (!undoneRemovalIdsRef.current.has(removal.id)) {
                setFeedbackNotice({ tone: 'success', message: doneMessage });
            }
            return;
        }
        // Taken back already: the posts are on screen and nothing was stored.
        if (undoneRemovalIdsRef.current.has(removal.id)) return;

        if (action === 'hide_creator' && target.creator.id) hidden.creatorIds.delete(target.creator.id);
        else hidden.postIds.delete(postId);
        setPendingRemoval((current) => (current?.id === removal.id ? null : current));
        setItems((current) => putBackRemovedFeedItems(current, removed));
        setFeedbackNotice({
            tone: 'error',
            message: 'We couldn\u2019t save that preference, so the post was restored. Please try again.',
        });
    }, [accessToken, feedSessionId, removedForViewer, setItems, user]);
    // Undo: the posts go back where they were and this visit forgets the
    // removal. A signed-in viewer's preference is deleted on the server once
    // the hide it takes back has settled; a guest's removal lived on this page
    // alone, and there is nothing to send.
    const undoRemoval = useCallback((removal: FeedRemoval<ShowcaseFeedItem>) => {
        undoneRemovalIdsRef.current.add(removal.id);
        setPendingRemoval((current) => (current?.id === removal.id ? null : current));
        // "Fewer posts like that" no longer holds.
        setFeedbackNotice(null);
        if (removal.target.feedbackType === 'hide_creator') removedForViewer.creatorIds.delete(removal.target.creatorId);
        else removedForViewer.postIds.delete(removal.target.postId);
        setItems((current) => putBackRemovedFeedItems(current, removal.removed));
        if (!user || !accessToken || !removal.hideRequest) return;
        void undoShowcaseFeedFeedbackAfterHide({
            hideRequest: removal.hideRequest,
            accessToken,
            target: removal.target,
        }).then((undone) => {
            // The post stays on screen; the server will leave it out next time.
            if (!undone) setFeedbackNotice({ tone: 'error', message: FEED_UNDO_FAILED_MESSAGE });
        });
    }, [accessToken, removedForViewer, setItems, user]);
    useEffect(() => {
        if (!pendingRemoval) return;
        const timeout = window.setTimeout(() => {
            setPendingRemoval((current) => (current?.id === pendingRemoval.id ? null : current));
        }, FEED_REMOVAL_UNDO_MS);
        return () => window.clearTimeout(timeout);
    }, [pendingRemoval]);
    // Remix starts from the card, as it does in the app and on the showcase
    // grid; the pill used to be a link to the post page, one page short.
    const handleRemix = useCallback(async (postId: string, generationId?: string) => {
        if (!user || !accessToken) {
            router.push(`/login?returnUrl=${encodeURIComponent(getCurrentInternalPath(laneDetailContext.returnTo))}`);
            return;
        }
        const cardIndex = cardsRef.current.findIndex((candidate) => candidate.id === postId);
        const card = cardIndex >= 0 ? cardsRef.current[cardIndex] : null;
        setRemixingId(postId);
        setFeedbackNotice(null);
        try {
            // A remix the creator sells with a recipe that costs nothing: the
            // tap takes the recipe on its way, as the app's Remix does. A paid
            // one is the card's link to the recipe, never this tap.
            if (card?.remixAccess === 'free-unlock') await claimFreeRecipe(postId, accessToken);
            // Of a post of several creations, the one the card had in view.
            const { redirectTo } = await requestShowcaseRemix({ accessToken, postId, ...(generationId ? { generationId } : {}) });
            if (card) {
                void sendShowcaseFeedEvent({
                    item: card.item,
                    eventType: 'remix_start',
                    sourceSurface: 'feed',
                    accessToken,
                    feedSessionId,
                    fallbackPosition: cardIndex,
                    metadata: { redirectTo },
                }).catch(() => undefined);
            }
            publishNavigationStart(redirectTo);
            router.push(redirectTo);
        } catch (error) {
            if (error instanceof ShowcaseRemixRequestError
                && (error.code === REMIX_UNLOCK_REQUIRED_CODE || error.status === 403)) {
                // The creator put the remix behind an unlock; the post page sells it.
                if (card) {
                    sendShowcaseResourceOpenEvent({
                        item: card.item,
                        sourceSurface: 'feed',
                        accessToken,
                        feedSessionId,
                        fallbackPosition: cardIndex,
                    });
                }
                const resourcesPath = buildPostPath(postId, 'resources');
                publishNavigationStart(resourcesPath);
                router.push(resourcesPath);
                return;
            }
            setFeedbackNotice({
                tone: 'error',
                message: error instanceof Error && error.message ? error.message : 'Could not start the remix. Please try again.',
            });
        } finally {
            setRemixingId(null);
        }
    }, [accessToken, buildPostPath, feedSessionId, laneDetailContext, router, user]);
    // Report content, Report user and Block user, asked for and sent as
    // Explore's tile and the reel send them (`lib/feed-safety-actions.ts`). The
    // server takes them from registered accounts only, so a signed-out viewer
    // is asked to sign in first, and comes back here.
    const requireAccount = useCallback((): string | null => {
        if (user && accessToken) return accessToken;
        router.push(`/login?returnUrl=${encodeURIComponent(getCurrentInternalPath(laneDetailContext.returnTo))}`);
        return null;
    }, [accessToken, laneDetailContext.returnTo, router, user]);
    const removeFromLane = useCallback((predicate: (item: ShowcaseFeedItem) => boolean) => {
        setItems((current) => current.filter((item) => !predicate(item)));
        setLightbox((current) => {
            const open = current ? cardsRef.current.find((card) => card.id === current.postId)?.item : null;
            return open && predicate(open) ? null : current;
        });
    }, [setItems]);
    // A card whose media failed: when its media is gone for this viewer, the
    // post having left public reading since the lane loaded (archived, made
    // private, hidden, marked NSFW, deleted), the card goes quietly, as a feed
    // drops a post that is no longer there; otherwise the card offers a retry
    // (`media-availability-client.ts`).
    const handleMediaUnavailable = useCallback(async (
        postId: string,
        mediaItem: ShowcaseMediaItem,
    ): Promise<'removed' | 'retry'> => {
        if (await checkMediaAvailability(mediaItem.url) !== 'gone') return 'retry';
        removedForViewer.goneMediaUrls.add(mediaItem.url);
        removeFromLane((item) => item.id === postId);
        removeFromHomeShelf({ postId });
        return 'removed';
    }, [removeFromLane, removedForViewer]);
    const clearNotice = useCallback(() => setFeedbackNotice(null), []);
    const showOutcome = useCallback((outcome: FeedSafetyOutcome) => {
        if (outcome.status === 'cancelled') return;
        setFeedbackNotice({ tone: outcome.status === 'done' ? 'success' : 'error', message: outcome.message });
    }, []);
    const handleReportContent = useCallback(async (postId: string) => {
        const token = requireAccount();
        if (!token) return;
        // The card's delivery, so the ranker hears the report; the unranked
        // 'recent' lane has none to send.
        const deliveryId = cardsRef.current.find((card) => card.id === postId)?.item.recommendation?.deliveryId;
        const outcome = await reportPostAfterConfirmation({
            postId,
            accessToken: token,
            surface: 'feed',
            onSend: clearNotice,
            deliveryId,
        });
        if (outcome.status === 'done') {
            removedForViewer.postIds.add(postId);
            removeFromLane((item) => item.id === postId);
            removeFromHomeShelf({ postId });
        }
        showOutcome(outcome);
    }, [clearNotice, removeFromLane, removedForViewer, requireAccount, showOutcome]);
    const handleReportUser = useCallback(async (postId: string) => {
        const creatorId = cardsRef.current.find((card) => card.id === postId)?.item.creator.id;
        if (!creatorId || creatorId === user?.id) return;
        const token = requireAccount();
        if (!token) return;
        showOutcome(await reportCreatorAfterConfirmation({ userId: creatorId, accessToken: token, surface: 'feed', onSend: clearNotice }));
    }, [clearNotice, requireAccount, showOutcome, user?.id]);
    const handleBlockUser = useCallback(async (postId: string) => {
        const creator = cardsRef.current.find((card) => card.id === postId)?.item.creator;
        const creatorId = creator?.id;
        if (!creator || !creatorId || creatorId === user?.id) return;
        const token = requireAccount();
        if (!token) return;
        const outcome = await blockCreatorAfterConfirmation({
            userId: creatorId,
            creatorName: creator.name,
            accessToken: token,
            onSend: clearNotice,
        });
        if (outcome.status === 'done') {
            removedForViewer.creatorIds.add(creatorId);
            removeFromLane((item) => item.creator.id === creatorId);
            // Their name leaves the credits of the posts that stay (owner, 2026-11-05).
            setItems((current) => itemsWithoutBlockedRemixCredits(current, (id) => id === creatorId));
            removeFromHomeShelf({ creatorId });
        }
        showOutcome(outcome);
    }, [clearNotice, removeFromLane, removedForViewer, requireAccount, setItems, showOutcome, user?.id]);
    const priorityPoster = useMemo(() => (initialPriorityPreview
        ? { mediaId: initialPriorityPreview.mediaId, dataUrl: initialPriorityPreview.dataUrl }
        : null), [initialPriorityPreview]);

    // "New posts" (D2): ranked lanes only. Recent has its own order to come
    // back to, and Unlocks is a filter the probe cannot name, so the newest
    // post there is rarely an unlock.
    const probeLane = useMemo<NewPostsProbeLane | null>(() => {
        const chip = getFeedChip(chipId);
        return chip.sort === 'for-you' && chip.unlock === 'all'
            ? { key: chipId, category: feedNewestCategoryFor(chip.category) }
            : null;
    }, [chipId]);
    const newestKnownAt = useMemo(() => newestCreatedAtOf(items), [items]);
    const { hasNewer: hasNewerPosts, dismiss: dismissNewPosts } = useNewPostsProbe({
        lane: switching || loadError || items.length === 0 ? null : probeLane,
        laneFetchedAt,
        newestKnownAt,
    });
    // The pill's tap is the lane's own refresh, the active chip tapped again:
    // page one afresh, from the top of the lane.
    const showNewPosts = useCallback(() => {
        dismissNewPosts();
        const root = rootRef.current;
        if (root) {
            const top = root.getBoundingClientRect().top + window.scrollY - embeddedFeedTopOffset();
            if (window.scrollY > top) window.scrollTo({ top: Math.max(0, top), behavior: newPostsScrollBehavior() });
        }
        selectChip(chipId);
    }, [chipId, dismissNewPosts, selectChip]);

    // Home, or the brand, pressed on Home already at its top asks the same:
    // the shell has nothing to scroll, so the lane starts again from page one
    // (src/lib/home-feed-refresh.ts).
    useEffect(() => onHomeFeedRefresh(() => {
        dismissNewPosts();
        selectChip(chipId);
    }), [chipId, dismissNewPosts, selectChip]);

    // The "Hidden · Undo" row stands where the card stood: above the card that
    // followed it, or below the last. It shares that card's place in the
    // windowed list rather than taking one: a place of its own would count as
    // a card's height until measured, and push the cards after it out of the
    // window. The card keeps its own place in the tree beside it, so a thread
    // open on it, or a draft, lives on.
    const removalRowAt = pendingRemoval ? Math.min(pendingRemoval.rowIndex, cards.length) : -1;
    const removalRow = pendingRemoval ? (
        <FeedRemovalUndoRow label={pendingRemoval.label} onUndo={() => undoRemoval(pendingRemoval)} />
    ) : null;

    const chipRow = (
        <div className="flex flex-wrap items-center gap-2">
            {FEED_CHIPS.map((chip) => (
                <button
                    key={chip.id}
                    type="button"
                    onClick={() => selectChip(chip.id)}
                    aria-pressed={chipId === chip.id}
                    data-feed-chip={chip.id}
                    // The same classes as the row Home's skeleton holds in its place.
                    className={`ui-focus-ring transition ${feedChipClassName(chipId === chip.id)}${
                        chipId === chip.id ? '' : ' hover:border-[var(--ui-border-default)] hover:text-[var(--ui-text-primary)]'
                    }`}
                >
                    {chip.label}
                </button>
            ))}
        </div>
    );

    return (
        <div ref={rootRef} className={HOME_FEED_COLUMN_CLASS}>
            {chipRow}

            {/* A lane that failed to load, under the chips. A page that failed to load
                more is told at the end of the list, where the reader is (below). */}
            {loadError && !pageFailed ? (
                <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[rgba(255,124,139,0.34)] bg-[rgba(255,124,139,0.10)] px-4 py-3 text-sm text-[#ff7c8b]"
                >
                    <span>{loadError}</span>
                    <button
                        type="button"
                        onClick={retryLoad}
                        className="ui-focus-ring min-h-11 rounded-full border border-current px-4 text-xs font-bold"
                    >
                        Retry
                    </button>
                </div>
            ) : null}

            {feedbackNotice ? (
                <p
                    role="status"
                    className={`rounded-2xl border px-4 py-3 text-sm ${
                        feedbackNotice.tone === 'error'
                            ? 'border-[rgba(255,124,139,0.34)] bg-[rgba(255,124,139,0.10)] text-[#ff7c8b]'
                            : 'border-[var(--ui-border-subtle)] bg-[var(--ui-surface-1)] text-[var(--ui-text-secondary)]'
                    }`}
                >
                    {feedbackNotice.message}
                </p>
            ) : null}

            {switching ? (
                <p className="flex items-center justify-center gap-2 py-10 text-sm text-[var(--ui-text-muted)]">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Loading this lane…
                </p>
            ) : cards.length === 0 ? (
                // A lane that failed to load is not an empty one: the alert
                // above says so, with its Retry, and nothing invites a post.
                removalRow ?? (loadError ? null : (
                    <div className="rounded-3xl border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-1)] px-6 py-16 text-center">
                        <p className="text-lg font-bold text-[var(--ui-text-primary)]">Nothing in this lane yet</p>
                        <p className="mt-2 text-sm text-[var(--ui-text-muted)]">
                            Switch lanes, or share a note, prompt, or creation to start it.
                        </p>
                        <Link
                            href={`/post/new?${new URLSearchParams({ from: laneDetailContext.from, returnTo: laneDetailContext.returnTo })}`}
                            className="ui-focus-ring mt-5 inline-flex min-h-12 items-center rounded-full bg-[var(--ui-primary)] px-5 text-sm font-extrabold text-[var(--ui-primary-on)]"
                        >
                            Share the first post
                        </Link>
                    </div>
                ))
            ) : (
                // The lane's posts, left out while the address names another lane before the
                // page's script runs (src/lib/address-first-paint.ts).
                <div className="relative" data-feed-lane-list data-feed-lane={chipId}>
                    {hasNewerPosts ? (
                        // Floats over the top of the lane and stays under the
                        // shell's bar as the reader scrolls; takes no room.
                        <div className="pointer-events-none sticky top-[calc(var(--app-shell-topbar-height)+0.75rem)] z-40 flex h-0 justify-center">
                            <NewPostsPill onPress={showNewPosts} className="pointer-events-auto translate-y-3" />
                        </div>
                    ) : null}
                    <WindowedFeedList
                        items={cards}
                        getKey={getCardKey}
                        // Comment threads own fetched pages, reply expansion and an
                        // unsent draft. Keep an open conversation alive even after
                        // its card scrolls beyond the ordinary 24-card window.
                        pinnedKeys={commentsOpenIds}
                        renderItem={(card, cardIndex, drawnBefore) => (
                            <>
                                {cardIndex === removalRowAt ? <div className="mb-3">{removalRow}</div> : null}
                                <QualifiedImpressionBoundary
                                    key={card.id}
                                    item={card.item}
                                    position={cardIndex}
                                    feedSessionId={feedSessionId}
                                    accessToken={accessToken}
                                    sourceSurface="feed"
                                    trackAttention
                                    // Every reader's Home card reports its view: a
                                    // web guest's views count only this way.
                                    viewSurface="feed"
                                    viewReady={!authLoading}
                                >
                                <FeedPostCard
                                    card={card}
                                    isSaved={savedItemIds.has(card.id)}
                                    expanded={expandedIds.has(card.id)}
                                    commentsOpen={commentsOpenIds.has(card.id)}
                                    accessToken={accessToken}
                                    priorityMedia={cardIndex === 0}
                                    priorityPoster={card.id === initialPriorityPreview?.postId ? priorityPoster : null}
                                    detailContext={laneDetailContext}
                                    viewerIsOwner={Boolean(user && card.item.creator.id === user.id)}
                                    signedIn={Boolean(user)}
                                    remixing={remixingId === card.id}
                                    autoPlayMedia={card.id === playingCardId}
                                    observeVideoTile={observeVideoTile}
                                    cardIndex={cardIndex}
                                    laidOutInFull={drawnBefore}
                                    onToggleExpanded={toggleExpanded}
                                    onToggleComments={toggleComments}
                                    onToggleSave={handleToggleSave}
                                    onShared={handleShared}
                                    onCommentCountChange={applyCommentCount}
                                    onOpenMedia={handleOpenMedia}
                                    onMediaUnavailable={handleMediaUnavailable}
                                    onOpenPost={handleOpenPost}
                                    onRecordOpen={recordOpen}
                                    onPrefetchPost={handlePrefetchPost}
                                    onFeedback={handleFeedback}
                                    onRemix={handleRemix}
                                    onOpenResources={handleOpenResources}
                                    onReportContent={handleReportContent}
                                    onReportUser={handleReportUser}
                                    onBlockUser={handleBlockUser}
                                />
                                </QualifiedImpressionBoundary>
                                {removalRowAt === cards.length && cardIndex === cards.length - 1
                                    ? <div className="mt-3">{removalRow}</div>
                                    : null}
                            </>
                        )}
                    />
                </div>
            )}

            {loadingMore ? (
                <div aria-hidden="true" className="flex flex-col gap-3" data-feed-load-more-skeleton="true">
                    {[0, 1].map((placeholder) => (
                        <SkeletonLoader key={placeholder} className="h-64 rounded-3xl" />
                    ))}
                </div>
            ) : null}

            <div ref={sentinelRef} aria-hidden="true" />

            {!switching && !loadingMore && cards.length > 0 && nextOffset === null && nextCursor === null ? (
                // A personalised lane stops at 60 posts; the bottom used to be silent.
                <div className="flex flex-col items-center gap-3 py-8 text-center">
                    <p className="text-sm font-semibold text-[var(--ui-text-muted)]">You&apos;re all caught up.</p>
                    <button
                        type="button"
                        onClick={() => void fetchPage(chipId, 0, 'replace')}
                        className="ui-focus-ring inline-flex min-h-11 items-center rounded-full border border-[var(--ui-border-default)] px-4 text-xs font-bold text-[var(--ui-text-secondary)] transition hover:text-[var(--ui-text-primary)]"
                    >
                        Refresh this lane
                    </button>
                </div>
            ) : null}

            {loadingMore ? (
                <p className="flex items-center justify-center gap-2 py-4 text-sm text-[var(--ui-text-muted)]">
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Loading more posts…
                </p>
            ) : null}

            {pageFailed && !loadingMore ? (
                // After its automatic retries a failed page waits for this Retry, here
                // at the end, or for the network to come back (`online`).
                <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[rgba(255,124,139,0.34)] bg-[rgba(255,124,139,0.10)] px-4 py-3 text-sm text-[#ff7c8b]"
                >
                    <span>{loadError}</span>
                    <button
                        type="button"
                        onClick={retryLoad}
                        className="ui-focus-ring min-h-11 rounded-full border border-current px-4 text-xs font-bold"
                    >
                        Retry
                    </button>
                </div>
            ) : null}

            {lightbox ? (
                // Keyed so reopening on another post — or another slide of the
                // same one — remounts and reseeds the carousel's initial index.
                <FeedMediaLightbox
                    key={`${lightbox.postId}:${lightbox.index}`}
                    title={lightbox.title}
                    mediaItems={lightbox.mediaItems}
                    initialIndex={lightbox.index}
                    onClose={() => setLightbox(null)}
                />
            ) : null}
        </div>
    );
}
