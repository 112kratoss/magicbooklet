'use client';

import { readJsonResponse } from '@/lib/read-json-response';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { MouseEvent, ReactNode } from 'react';
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  FileText,
  Heart,
  Images,
  Layers,
  Layers3,
  Loader2,
  LockKeyhole,
  RefreshCw,
  Repeat2,
} from 'lucide-react';

import { useAuth } from '@/components/AuthProvider';
import { SegmentedControl } from '@/components/DesignSystem';
import PostViewCount from '@/components/PostViewCount';
import { useOptimisticPostSave } from '@/components/useOptimisticPostSave';
import ProjectChip from '@/app/showcase/ProjectChip';
import ShowcaseMediaCarousel from '@/app/showcase/ShowcaseMediaCarousel';
import ShowcaseReel from '@/app/showcase/ShowcaseReel';
import { SHOWCASE_REEL_WARM_IDLE_TIMEOUT_MS, warmShowcaseReelViewer } from '@/app/showcase/showcase-reel-loader';
import { keepListPages, listReturnViewerHint, readReturnPages, useKeptListForgets, withLaterPages } from '@/lib/list-return';
import { scheduleIdleWork } from '@/lib/schedule-idle-work';
import { usePlaceOnReturn } from '@/lib/use-place-on-return';
import type { CreatorProfilePage, CreatorProfilePageData } from '@/lib/creator-profile';
import {
  blockCreatorAfterConfirmation,
  reportCreatorAfterConfirmation,
  reportPostAfterConfirmation,
  toastSafetyOutcome,
} from '@/lib/feed-safety-actions';
import { readInAppLinkClick } from '@/lib/link-clicks';
import {
  pushReelEntry,
  readCurrentReelHistoryMode,
  readReelHistoryMode,
  replaceReelEntry,
  type ReelHistoryMode,
} from '@/lib/reel-history-entry';
import { buildShowcaseDetailPath, getCurrentInternalPath } from '@/lib/share';
import { displaySourceToolLabel } from '@/lib/source-tools';
import { requestShowcaseRemix } from '@/lib/showcase-remix-client';
import { getShowcaseItemMediaItems, type ShowcaseFeedItem } from '@/lib/showcase';
import { getAssetAccessLabel, OWN_RECIPE_LABEL } from '@/lib/showcase-asset-labels';
import { fetchShowcaseViewerExclusions } from '@/lib/showcase-viewer-exclusions-client';
import ReelHostMark from '@/components/ReelHostMark';
import { CREATOR_TAB_HASHES, CREATOR_TAB_MARK, type CreatorTab } from '@/lib/address-first-paint';
import { useCreatorOwnership } from '@/lib/creator-ownership';
import { ownRecipeFirstPaintRules } from '@/lib/own-recipe-first-paint';
import { useFirstPaintMark } from '@/lib/use-first-paint-mark';
import { useViewerUnlockedRecipeIds, withViewerUnlockedRecipes } from '@/lib/viewer-unlocked-recipes';
import { PROJECT_WORDS, projectOfMedia } from '../../../../ugc-mobile/lib/post-project-policy/post-project-policy';
import { itemsWithoutBlockedRemixCredits } from '../../../../ugc-mobile/lib/remix-credit/remix-credit';
import { postViewCountLabels } from '../../../../ugc-mobile/lib/view-count/view-count';

const PAGE_SIZE = 24;

/** A creator's posts as drawn, every page loaded, for Back or Forward to their page to draw again. */
type CreatorPages = Pick<CreatorProfilePageData, 'items' | 'pageInfo'>;

const creatorPagesKey = (username: string) => `creator:${username}`;
const tabHashes: Record<CreatorTab, string> = CREATOR_TAB_HASHES;

function getTabFromHash(hash: string): CreatorTab {
  if (hash === tabHashes.projects) return 'projects';
  if (hash === tabHashes.unlocks) return 'unlocks';
  if (hash === tabHashes.tools) return 'tools';
  return 'creations';
}


/** What an empty tab says, by the tab. */
const EMPTY_TABS: Record<'creations' | 'projects' | 'unlocks', { title: string; body: string }> = {
  creations: { title: 'No posts yet', body: 'Published creator work will appear here.' },
  projects: { title: 'No projects yet', body: 'Finished work, with every shot it was made of, will appear here.' },
  unlocks: { title: 'No recipes yet', body: 'Reusable prompts, files, notes, and remix access will appear here.' },
};

function itemDisplayText(item: ShowcaseFeedItem) {
  return item.body?.trim() || item.prompt?.trim() || item.title || 'Creator note';
}

type CreatorContentTabsProps = {
  initialData: CreatorProfilePageData;
  profilePath: string;
};

/** What the page reads of its address: `?post=` and `?media=`, for the reel. */
type CreatorAddressParams = Pick<URLSearchParams, 'get'>;

const NO_ADDRESS_PARAMS: CreatorAddressParams = new URLSearchParams();

/**
 * The creator page is cached for everyone, and its render never sees the
 * address (`useSearchParams` makes the prerender skip what reads it). So the
 * cached HTML draws Posts as an address with no query would, the Suspense
 * fallback below, and the browser draws them again with the address once the
 * page is live, where a `?post=` link opens its reel. Anything that renders the
 * page per request (a dev server) draws the second one at once.
 */
export function CreatorContentTabs(props: CreatorContentTabsProps) {
  return (
    <Suspense fallback={<CreatorContentTabsView {...props} addressParams={NO_ADDRESS_PARAMS} />}>
      <CreatorContentTabsAtAddress {...props} />
    </Suspense>
  );
}

function CreatorContentTabsAtAddress(props: CreatorContentTabsProps) {
  const searchParams = useSearchParams();
  return <CreatorContentTabsView {...props} addressParams={searchParams ?? NO_ADDRESS_PARAMS} />;
}

function CreatorContentTabsView({
  initialData,
  profilePath,
  addressParams: searchParams,
}: CreatorContentTabsProps & { addressParams: CreatorAddressParams }) {
  const router = useRouter();
  const pathname = usePathname();
  const { session, user } = useAuth();
  // Whether this is the viewer's own page, decided as the post page decides a post is theirs: their
  // recipes read "Your recipe" from the first frame, while their session is still being checked. The
  // tiles asked the check alone (`useAuth().user`), and read "Free recipe" until it named them, about
  // half a second (sweep of 2026-11-17). In the server's HTML and the render that hydrates it both
  // are drawn, and the page's rule shows each their own (`ownRecipeFirstPaintRules`).
  const creatorId = initialData.profile.id;
  const ownership = useCreatorOwnership(creatorId);
  const viewerIsCreator = ownership === 'owner' || ownership === 'owner-checking';
  const ownRecipeMark = ownership === 'unread' ? creatorId : undefined;
  // The server draws Posts. A link that names another tab (`#creator-unlocks`)
  // picks it once the page is live (below), so hydration meets the markup the
  // server sent.
  const [activeTab, setActiveTab] = useState<CreatorTab>('creations');
  // The tab the address named was drawn from the first paint by the stylesheet; the page takes
  // it over once it draws that tab (src/lib/address-first-paint.ts).
  useFirstPaintMark(CREATOR_TAB_MARK, activeTab === 'creations' ? null : activeTab);
  // Back or Forward to the page draws every post it had loaded (owner, 2026-12-14: Back came to the
  // first 24, the place cut short; `list-return.ts`): the server's first page as Next kept it, then
  // the posts loaded after it. Never at the first load, which hydrates the server's markup.
  const [returned] = useState<CreatorPages | null>(() => {
    const kept = readReturnPages<CreatorPages>(creatorPagesKey(initialData.profile.username));
    if (!kept) return null;
    const items = withLaterPages(kept.items, initialData.items, (item) => item.id, initialData.pageInfo.hasMore);
    return items.length > initialData.items.length ? { items, pageInfo: kept.pageInfo } : null;
  });
  // The server's first page, as the page mounted with it: a fresh one (a refresh) starts the list again.
  const [mountedItems] = useState(initialData.items);
  const [pageInfo, setPageInfo] = useState(returned?.pageInfo ?? initialData.pageInfo);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [observerSupported, setObserverSupported] = useState(true);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  // A `?post=` link to a post outside the loaded pages: read on its own, and
  // the reel opens on the read (loading, gone, failed) rather than on nothing.
  const [directPostStatus, setDirectPostStatus] = useState<'loading' | 'unavailable' | 'failed' | null>(null);
  const [directPostAttempt, setDirectPostAttempt] = useState(0);
  const [selectedMediaIndex, setSelectedMediaIndex] = useState(() => {
    const value = Number(searchParams.get('media'));
    return Number.isInteger(value) && value >= 0 ? value : 0;
  });
  const loadingMoreRef = useRef(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  // How Creator, the reel's close, leaves history: read from the entry when
  // the page mounts and on popstate, and set by a tile.
  const reelHistoryModeRef = useRef<ReelHistoryMode>(null);
  const directPostRequestRef = useRef<string | null>(null);
  const {
    items: loadedItems,
    setItems,
    savedItemIds,
    addSavedItemIds,
    toggleSave,
  } = useOptimisticPostSave({
    initialItems: returned && initialData.items === mountedItems ? returned.items : initialData.items,
    accessToken: session?.access_token ?? null,
    isSignedIn: Boolean(user && session?.access_token),
    onAuthRequired: () => router.push(`/login?returnUrl=${encodeURIComponent(profilePath)}`),
    onError: (error) => console.error('Creator profile save failed:', error),
    sourceSurface: 'creator-profile',
  });
  // The first page is the server's, drawn once for every viewer, so it cannot say which recipes a
  // signed-in reader has: a buyer's read their price or "Free recipe" on the tiles and in the reel for
  // as long as the page was open (sweep of 2026-11-17), while a later page, read with their session,
  // said "Unlocked". Their own recipes are read apart, as the Marketplace reads them, and marked here;
  // a creator with no recipe has none to mark, and nothing is asked.
  const unlockedRecipeIds = useViewerUnlockedRecipeIds({ enabled: initialData.stats.unlocks > 0 });
  // Kept for Back or Forward to the page, for the account that read them (`list-return.ts`).
  const viewerId = user?.id ?? null;
  // A list on screen keeps its pages again when kept lists are forgotten (`list-return.ts`).
  const keptListForgets = useKeptListForgets();
  useEffect(() => {
    keepListPages<CreatorPages>(creatorPagesKey(initialData.profile.username), viewerId ?? listReturnViewerHint(), {
      items: loadedItems,
      pageInfo,
    });
  }, [initialData.profile.username, keptListForgets, loadedItems, pageInfo, viewerId]);
  // Drawn from the first render, so the place is put back as the page mounts.
  usePlaceOnReturn(true);
  const items = useMemo(
    () => withViewerUnlockedRecipes(loadedItems, unlockedRecipeIds),
    [loadedItems, unlockedRecipeIds],
  );

  const unlockItems = useMemo(() => items.filter((item) => Boolean(item.asset)), [items]);
  const projectItems = useMemo(() => items.filter((item) => projectOfMedia(item.mediaItems) !== null), [items]);
  const visibleItems = activeTab === 'unlocks' ? unlockItems : activeTab === 'projects' ? projectItems : items;
  const viewerItems = selectedItemId && !visibleItems.some((item) => item.id === selectedItemId)
    ? items
    : visibleItems;
  // Recipes and projects arrive among the posts, page by page, and their counts
  // say how many there are: the tab (and a reel opened on it) asks for pages
  // only while some are still to come, instead of walking every page under an
  // empty tab, and says "No recipes yet" only when none can come.
  const projectCount = initialData.stats.projects ?? 0;
  const recipesStillToCome = pageInfo.hasMore && unlockItems.length < initialData.stats.unlocks;
  const projectsStillToCome = pageInfo.hasMore && projectItems.length < projectCount;
  const tabWantsMore = activeTab === 'unlocks'
    ? recipesStillToCome
    : activeTab === 'projects' ? projectsStillToCome : pageInfo.hasMore;
  const isLookingForMore = visibleItems.length === 0 && (
    (activeTab === 'unlocks' && recipesStillToCome) || (activeTab === 'projects' && projectsStillToCome)
  );
  const tabWord = activeTab === 'unlocks' ? 'recipes' : activeTab === 'projects' ? 'projects' : 'posts';
  const reelHasMore = viewerItems === unlockItems
    ? recipesStillToCome
    : viewerItems === projectItems ? projectsStillToCome : pageInfo.hasMore;
  const tabs = [
    { id: 'creations' as const, label: 'Posts', count: initialData.stats.publicCreations },
    // Only on the page of a creator who has made one, or whose address asks for them.
    ...(projectCount > 0 || activeTab === 'projects'
      ? [{ id: 'projects' as const, label: PROJECT_WORDS.projects, count: projectCount }]
      : []),
    { id: 'unlocks' as const, label: 'Recipes', count: initialData.stats.unlocks },
    { id: 'tools' as const, label: 'Tools', count: initialData.stats.toolsUsed.length },
  ];

  const updateLocation = useCallback((postId: string | null, mode: 'push' | 'replace', mediaIndex = 0) => {
    const params = new URLSearchParams(window.location.search);
    if (postId) {
      params.set('post', postId);
      if (mediaIndex > 0) params.set('media', String(mediaIndex));
      else params.delete('media');
    } else {
      params.delete('post');
      params.delete('media');
    }

    const query = params.size ? `?${params.toString()}` : '';
    const nextUrl = `${pathname}${query}${tabHashes[activeTab]}`;
    // The reel's own entry says so on its state (`reel-history-entry.ts`), and
    // keeps saying so while the reel moves to another post or slide.
    if (mode === 'push') pushReelEntry('post', nextUrl);
    else replaceReelEntry(nextUrl);
  }, [activeTab, pathname]);

  const selectViewerItem = useCallback((id: string) => {
    setSelectedMediaIndex(0);
    setSelectedItemId(id);
    updateLocation(id, 'replace', 0);
  }, [updateLocation]);

  const openViewer = useCallback((item: ShowcaseFeedItem, mediaIndex = 0) => {
    reelHistoryModeRef.current = 'pushed';
    setSelectedMediaIndex(mediaIndex);
    setSelectedItemId(item.id);
    updateLocation(item.id, 'push', mediaIndex);
  }, [updateLocation]);

  const closeViewer = useCallback(() => {
    setSelectedItemId(null);
    setDirectPostStatus(null);
    if (reelHistoryModeRef.current === 'pushed') {
      reelHistoryModeRef.current = null;
      window.history.back();
      return;
    }
    reelHistoryModeRef.current = null;
    updateLocation(null, 'replace');
  }, [updateLocation]);

  // The reel's links to this creator's page, their name and their own
  // comments, lead to the page it is open on. Followed, one drew the page
  // again from the server (on a page entered with a query, back to its first
  // posts and its top), put an entry without the tab in history and could be
  // dropped by the reel's own address changes, with the reel open over it.
  // The reel closes instead, as Close does.
  const closeOnLinkToThisPage = (event: MouseEvent<HTMLElement>) => {
    if (!selectedItemId) return;
    const url = readInAppLinkClick(event.nativeEvent);
    if (!url || url.pathname !== pathname || url.search || url.hash) return;
    event.preventDefault();
    closeViewer();
  };

  // The tab the address names, before the first paint: read after it, Back from a recipe to the
  // Recipes tab drew a frame of Posts first.
  useLayoutEffect(() => {
    setActiveTab(getTabFromHash(window.location.hash));
  }, []);

  // The reel's code once the page is idle, as Explore loads it, so a press opens the reel at once
  // (`ShowcaseReel`); the grid's pointer and focus load it sooner.
  useEffect(() => (
    scheduleIdleWork(warmShowcaseReelViewer, SHOWCASE_REEL_WARM_IDLE_TIMEOUT_MS)
  ), []);

  useEffect(() => {
    const handleHashChange = () => setActiveTab(getTabFromHash(window.location.hash));
    // The entry the page mounts on says how its reel was opened: one a tile
    // pushed (a reload, or a Back from a page the reel linked to, brought the
    // reader back to it) closes by going Back to the entry under it; a post any
    // other entry names opened by address, and Creator replaces the entry.
    reelHistoryModeRef.current = readCurrentReelHistoryMode('post');
    const handlePopState = (event: PopStateEvent) => {
      const params = new URLSearchParams(window.location.search);
      const postId = params.get('post');
      const mediaIndex = Number(params.get('media'));
      setSelectedItemId(postId);
      if (!postId) setDirectPostStatus(null);
      setSelectedMediaIndex(Number.isInteger(mediaIndex) && mediaIndex >= 0 ? mediaIndex : 0);
      // The same for the entry Back or Forward reaches.
      reelHistoryModeRef.current = readReelHistoryMode('post', params, event.state);
      setActiveTab(getTabFromHash(window.location.hash));
    };
    window.addEventListener('hashchange', handleHashChange);
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('hashchange', handleHashChange);
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  // Whether the list holds the post the URL names. The URL effect follows
  // that, not the list: on the list it ran again at every page that landed,
  // which cut a linked post's read short and asked again each time, and
  // between Close and Back's popstate (the URL still names the post) opened
  // the reel again until the popstate.
  const urlPostId = searchParams.get('post');
  const isUrlPostLoaded = urlPostId !== null && items.some((item) => item.id === urlPostId);

  useEffect(() => {
    const postId = searchParams.get('post');
    // No post in the URL, no reel, as on Explore. Close and the popstate
    // listener clear the selection themselves: Next hands the page's own
    // history calls to `searchParams` a render later. This closes the reel for
    // any other way the address loses its post, and after a run that read the
    // query from before Close opened it again. While the address bar still
    // names a post, the query is the one from before a tile's pushState, and
    // the reel the tile opened stays. The history mode is left to whatever
    // opens the reel next.
    if (!postId) {
      directPostRequestRef.current = null;
      if (!new URLSearchParams(window.location.search).get('post')) setSelectedItemId(null);
      setDirectPostStatus(null);
      return;
    }
    if (isUrlPostLoaded) {
      // The URL can directly select an item already present in the client page.
      setSelectedItemId(postId);
      setDirectPostStatus(null);
      return;
    }
    if (directPostRequestRef.current === postId) return;
    directPostRequestRef.current = postId;
    setSelectedItemId(postId);
    setDirectPostStatus('loading');

    const controller = new AbortController();
    let settled = false;
    void fetch(`/api/showcase/posts/${encodeURIComponent(postId)}`, {
      headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : undefined,
      signal: controller.signal,
    }).then(async (response) => {
      const payload = await response.json().catch(() => null);
      // Cut short while its body was still on the way: `json()` rejected with
      // the abort, not a broken answer, and the run that aborted it has asked
      // again if the post is still wanted.
      if (controller.signal.aborted) return;
      const item = payload?.item as ShowcaseFeedItem | undefined;
      settled = true;
      if (!response.ok || !item) {
        // 404 is the server's answer for a post that is gone or hidden from
        // this viewer; any other failure may be brief.
        setDirectPostStatus(response.status === 404 ? 'unavailable' : 'failed');
        return;
      }
      // Someone else's post is not on this creator's page.
      if (item.creator.username !== initialData.profile.username) {
        setDirectPostStatus('unavailable');
        return;
      }
      setItems((current) => current.some((candidate) => candidate.id === item.id) ? current : [...current, item]);
      // A signed-in read says whether the viewer saved it.
      if (item.isSaved) addSavedItemIds([item.id]);
      setSelectedItemId(item.id);
      setDirectPostStatus(null);
    }).catch((error) => {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      settled = true;
      console.error('Failed to load creator post:', error);
      setDirectPostStatus('failed');
    });

    return () => {
      controller.abort();
      // A read cut short by a re-run is asked again, not left loading.
      if (!settled && directPostRequestRef.current === postId) {
        directPostRequestRef.current = null;
      }
    };
  }, [addSavedItemIds, directPostAttempt, initialData.profile.username, isUrlPostLoaded, searchParams, session?.access_token, setItems]);

  const retryDirectPost = useCallback(() => {
    directPostRequestRef.current = null;
    setDirectPostAttempt((attempt) => attempt + 1);
  }, []);

  // A thread read in the reel reports the post's comment count; the page's
  // copy follows it, so the reel opened on that post again says the same.
  const updateCommentCount = useCallback((postId: string, commentCount: number) => {
    setItems((current) => {
      const index = current.findIndex((candidate) => candidate.id === postId);
      if (index < 0 || current[index].commentCount === commentCount) return current;
      const next = current.slice();
      next[index] = { ...current[index], commentCount };
      return next;
    });
  }, [setItems]);

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !pageInfo.hasMore || pageInfo.nextOffset === null) return;
    loadingMoreRef.current = true;
    setIsLoadingMore(true);
    setLoadError(null);

    try {
      const params = new URLSearchParams({
        limit: String(PAGE_SIZE),
        offset: String(pageInfo.nextOffset),
      });
      const response = await fetch(
        `/api/creators/${encodeURIComponent(initialData.profile.username)}?${params.toString()}`,
        session?.access_token ? { headers: { Authorization: `Bearer ${session.access_token}` } } : undefined
      );
      // Later pages carry no totals; the first page's stay in `initialData`.
      const nextPage = await readJsonResponse(response) as CreatorProfilePage;
      if (!response.ok || !Array.isArray(nextPage.items)) {
        throw new Error('Could not load more posts.');
      }

      setItems((current) => [
        ...current,
        ...nextPage.items.filter((item) => !current.some((candidate) => candidate.id === item.id)),
      ]);
      // A signed-in read carries each post's saved state on every page; the
      // lookup the save hook makes covers the first page alone.
      addSavedItemIds(nextPage.items.filter((item) => item.isSaved).map((item) => item.id));
      setPageInfo(nextPage.pageInfo);
    } catch (error) {
      console.error('Failed to load more creator posts:', error);
      setLoadError(error instanceof Error ? error.message : 'Could not load more posts.');
    } finally {
      loadingMoreRef.current = false;
      setIsLoadingMore(false);
    }
  }, [addSavedItemIds, initialData.profile.username, pageInfo.hasMore, pageInfo.nextOffset, session, setItems]);

  // The first page is the server's, the same for everyone (later pages and a
  // `?post=` read come with the viewer's token and are already without them):
  // a remix credit names nobody a block stands between and the viewer, either
  // way. So the people its credits name are asked about once signed in, and a
  // page with no remix on it asks nothing.
  const accessToken = user ? session?.access_token ?? null : null;
  useEffect(() => {
    if (!accessToken) return;
    const credited = initialData.items.filter((item) => item.remixCredit);
    if (credited.length === 0) return;
    const controller = new AbortController();
    void fetchShowcaseViewerExclusions({
      items: credited,
      accessToken,
      signal: controller.signal,
    }).then((exclusions) => {
      if (!exclusions || controller.signal.aborted || exclusions.blockedCreatorIds.length === 0) return;
      const blocked = new Set(exclusions.blockedCreatorIds);
      setItems((current) => itemsWithoutBlockedRemixCredits(current, (id) => blocked.has(id)));
    });
    return () => controller.abort();
  }, [accessToken, initialData.items, setItems]);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') {
      // Record the browser capability after mount so server markup remains deterministic.
      setObserverSupported(false);
      return;
    }
    const sentinel = sentinelRef.current;
    if (!sentinel || !tabWantsMore || activeTab === 'tools') return;

    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void loadMore();
    }, { rootMargin: '900px 0px' });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [activeTab, loadMore, tabWantsMore]);

  const handleTabSelect = (tab: CreatorTab) => {
    setActiveTab(tab);
    const params = new URLSearchParams(window.location.search);
    params.delete('post');
    params.delete('media');
    const query = params.size ? `?${params.toString()}` : '';
    window.history.replaceState(null, '', `${pathname}${query}${tabHashes[tab]}`);
  };

  const handleRemix = async (id: string) => {
    if (!user || !session?.access_token) {
      router.push(`/login?returnUrl=${encodeURIComponent(profilePath)}`);
      return;
    }
    try {
      const { redirectTo } = await requestShowcaseRemix({
        accessToken: session.access_token,
        generationId: id,
      });
      router.push(redirectTo);
    } catch (error) {
      console.error('Creator profile remix failed:', error);
      // Rethrow so the reel viewer surfaces the reason to the user.
      throw error;
    }
  };

  // The reel's ⋯: Report content, Report user and Block user, asked for and
  // sent as a feed card's are (`lib/feed-safety-actions.ts`). No Not interested
  // or Hide: this page is one creator's list, not a feed to tune. The server
  // takes all three from registered accounts only, so a signed-out viewer is
  // sent to sign in, and comes back to the post they had open.
  const requireAccount = (): string | null => {
    if (user && session?.access_token) return session.access_token;
    router.push(`/login?returnUrl=${encodeURIComponent(getCurrentInternalPath(profilePath))}`);
    return null;
  };
  // A reported post stays in the creator's list: reporting it changes what
  // moderators see, not what this creator has published.
  const handleReportContent = async (reportedItem: ShowcaseFeedItem) => {
    const token = requireAccount();
    if (!token) return;
    toastSafetyOutcome(await reportPostAfterConfirmation({
      postId: reportedItem.id,
      accessToken: token,
      surface: 'creator-page',
    }));
  };
  const handleReportUser = async (reportedItem: ShowcaseFeedItem) => {
    const creatorId = reportedItem.creator.id;
    if (!creatorId || creatorId === user?.id) return;
    const token = requireAccount();
    if (!token) return;
    toastSafetyOutcome(await reportCreatorAfterConfirmation({
      userId: creatorId,
      accessToken: token,
      surface: 'creator-page',
    }));
  };
  const handleBlockUser = async (blockedItem: ShowcaseFeedItem) => {
    const creatorId = blockedItem.creator.id;
    if (!creatorId || creatorId === user?.id) return;
    const token = requireAccount();
    if (!token) return;
    const outcome = await blockCreatorAfterConfirmation({
      userId: creatorId,
      creatorName: blockedItem.creator.name,
      accessToken: token,
    });
    toastSafetyOutcome(outcome);
    // Every post here is theirs, so nothing on this page is left to show: the
    // viewer goes to Explore, as the app's creator screen sends them.
    if (outcome.status === 'done') router.replace('/showcase');
  };

  const buildDetailPath = (id: string, section?: string) => buildShowcaseDetailPath(id, {
    from: 'creator',
    returnTo: `${profilePath}${tabHashes[activeTab]}`,
    section,
  });

  return (
    <section className="mt-7" aria-label="Creator portfolio" onClickCapture={closeOnLinkToThisPage}>
      <ReelHostMark />
      {/* Ahead of the tiles whose chips it picks between, so none is painted before it applies. */}
      {ownRecipeMark ? <style>{ownRecipeFirstPaintRules(ownRecipeMark)}</style> : null}
      {/* Sticky under the top bar, and opaque, so the grid scrolls under it. */}
      <SegmentedControl
        role="tab"
        ariaLabel="Creator profile sections"
        options={tabs.map((tab) => ({
          value: tab.id,
          label: tab.label,
          count: tab.count,
          id: `creator-tab-${tab.id}`,
          controls: `creator-panel-${tab.id}`,
        }))}
        value={activeTab}
        onChange={handleTabSelect}
        hideCountsOnPhone={tabs.length > 3}
        className="sticky top-16 z-20 -mx-1 shadow-lg sm:top-20 sm:mx-0"
      />

      <div
        id={`creator-panel-${activeTab}`}
        role="tabpanel"
        aria-labelledby={`creator-tab-${activeTab}`}
        tabIndex={0}
        className="mt-6 outline-none"
      >
        {activeTab === 'tools' ? (
          <ToolsGrid tools={initialData.stats.toolsUsed} />
        ) : visibleItems.length > 0 ? (
          <div
            className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4"
            data-creator-grid
            // The reel's code, on the way to a press (`ShowcaseReel`).
            onPointerEnter={warmShowcaseReelViewer}
            onTouchStart={warmShowcaseReelViewer}
            onFocusCapture={warmShowcaseReelViewer}
          >
            {visibleItems.map((item) => (
              <CreatorCard
                key={item.id}
                item={item}
                isOwner={viewerIsCreator && item.creator.id === creatorId}
                ownRecipeMark={item.creator.id === creatorId ? ownRecipeMark : undefined}
                onOpen={openViewer}
              />
            ))}
          </div>
        ) : isLookingForMore ? null : (
          <EmptyState
            icon={activeTab === 'unlocks'
              ? <LockKeyhole className="h-6 w-6" />
              : activeTab === 'projects' ? <Layers className="h-6 w-6" /> : <Images className="h-6 w-6" />}
            {...EMPTY_TABS[activeTab]}
          />
        )}
      </div>

      {activeTab !== 'tools' && tabWantsMore ? (
        <div ref={sentinelRef} className="flex min-h-24 items-center justify-center py-6" aria-live="polite">
          {loadError ? (
            <div className="flex flex-col items-center gap-3 text-center">
              <div className="inline-flex items-center gap-2 text-sm font-semibold text-rose-300">
                <AlertCircle className="h-4 w-4" />
                {loadError}
              </div>
              <button type="button" onClick={() => void loadMore()} className="ui-focus-ring inline-flex min-h-11 items-center gap-2 rounded-full border border-white/12 bg-white/[0.05] px-4 text-sm font-bold text-white">
                <RefreshCw className="h-4 w-4" /> Retry
              </button>
            </div>
          ) : isLoadingMore || (isLookingForMore && observerSupported) ? (
            <div className="inline-flex items-center gap-2 text-sm font-semibold text-zinc-400">
              <Loader2 className="h-4 w-4 animate-spin" /> {`Loading ${tabWord}`}
            </div>
          ) : !observerSupported ? (
            <button type="button" onClick={() => void loadMore()} className="ui-focus-ring min-h-11 rounded-full border border-white/12 bg-white/[0.05] px-5 text-sm font-bold text-white">
              {`Load more ${tabWord}`}
            </button>
          ) : null}
        </div>
      ) : null}

      {selectedItemId ? (
        <ShowcaseReel
          isOpen
          items={viewerItems}
          selectedItemId={selectedItemId}
          initialMediaIndex={selectedMediaIndex}
          savedItemIds={savedItemIds}
          accessToken={session?.access_token ?? null}
          hasMoreItems={reelHasMore}
          isLoadingMoreItems={isLoadingMore}
          loadMoreError={loadError}
          onLoadMoreItems={loadMore}
          onClose={closeViewer}
          onSelectItemId={selectViewerItem}
          selectedItemStatus={directPostStatus}
          onRetrySelectedItem={retryDirectPost}
          onCommentCountChange={updateCommentCount}
          onMediaIndexChange={(index) => {
            setSelectedMediaIndex(index);
            updateLocation(selectedItemId, 'replace', index);
          }}
          onToggleSave={toggleSave}
          onRemix={handleRemix}
          onReportContent={handleReportContent}
          onReportUser={handleReportUser}
          onBlockUser={handleBlockUser}
          originLabel="Creator"
          buildDetailPath={buildDetailPath}
        />
      ) : null}
    </section>
  );
}

function CreatorCard({
  item,
  isOwner,
  ownRecipeMark,
  onOpen,
}: {
  item: ShowcaseFeedItem;
  /** The viewer's own page: their recipe reads "Your recipe", not a price. */
  isOwner: boolean;
  /**
   * The page's creator, in the server's HTML and the render that hydrates it only, where no cookie
   * can be read: the chip draws their words beside everyone else's, and the page's rule shows each
   * their own (`ownRecipeFirstPaintRules`).
   */
  ownRecipeMark?: string;
  onOpen: (item: ShowcaseFeedItem, mediaIndex?: number) => void;
}) {
  const mediaItems = getShowcaseItemMediaItems(item);
  const isText = item.postFormat === 'text';
  // The label Explore and the feed give the same recipe, so a credits-only one
  // is priced in credits here too, and one the viewer has reads "Unlocked".
  const unlockLabel = item.asset ? getAssetAccessLabel(item.asset, { isOwner }) : null;
  // The post's views, bottom left over the tile's scrim (post view counts); none at 0.
  const viewLabels = postViewCountLabels(item);
  const viewCount = viewLabels ? (
    <PostViewCount
      labels={viewLabels}
      className="inline-flex items-center text-xs font-bold text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.6)]"
      figureClassName="inline-flex items-center gap-1"
      iconClassName="h-3.5 w-3.5 shrink-0"
    />
  ) : null;

  return (
    // A recipe and a project say so, for their tab drawn from the address before the page's script
    // (src/lib/address-first-paint.ts).
    <article
      data-creator-card
      data-creator-recipe={item.asset ? '' : undefined}
      data-creator-project={projectOfMedia(item.mediaItems) ? '' : undefined}
      className="group min-w-0 overflow-hidden rounded-ui-xl border border-white/8 bg-[#111215] transition hover:border-white/18 hover:bg-[#15161a] has-[:focus-visible:not([data-quiet-focus])]:border-white/24"
    >
      <div className="relative aspect-[4/5] overflow-hidden bg-black">
        {isText ? (
          <button
            type="button"
            onClick={() => onOpen(item, 0)}
            aria-label={`Open ${item.title}`}
            className="ui-focus-ring flex h-full w-full flex-col justify-between bg-[linear-gradient(145deg,#211613,#111215_55%,#0a1118)] p-4 text-left sm:p-5"
          >
            <FileText className="h-6 w-6 text-[var(--ui-primary)]" />
            {/* A count of views takes the tile's foot: the writing ends above it. */}
            <span className={`${viewCount ? 'mb-6 ' : ''}line-clamp-7 text-sm font-bold leading-6 text-zinc-100 sm:text-base`}>
              {itemDisplayText(item)}
            </span>
          </button>
        ) : mediaItems.length > 0 ? (
          <ShowcaseMediaCarousel
            mediaItems={mediaItems}
            title={item.title}
            mode="feed"
            onOpen={(mediaIndex) => onOpen(item, mediaIndex)}
            className="h-full"
            footerStart={viewCount}
          />
        ) : (
          <button type="button" onClick={() => onOpen(item, 0)} className="ui-focus-ring flex h-full w-full items-center justify-center text-zinc-600" aria-label={`Open ${item.title}`}>
            <Images className="h-9 w-9" />
          </button>
        )}

        {/* The carousel draws a picture's count over its scrim. A text tile's sits under its writing,
            in line with it; a tile with no media at all draws it over a scrim of its own. */}
        {viewCount && isText ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[5] flex p-4 sm:p-5">{viewCount}</div>
        ) : viewCount && mediaItems.length === 0 ? (
          <>
            <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 z-[3] h-16 bg-gradient-to-t from-black/70 via-black/25 to-transparent" />
            <div className="pointer-events-none absolute bottom-3 left-3 z-[5] flex">{viewCount}</div>
          </>
        ) : null}

        {/* Its count alone, in the corner across from the recipe's badge and the views: beside the
            badge the two did not fit on a phone's narrow card. */}
        <ProjectChip mediaItems={mediaItems} countOnly className="absolute bottom-3 right-3 z-[5]" />
        {unlockLabel ? (
          <div className="pointer-events-none absolute left-2.5 top-2.5 z-[5] inline-flex max-w-[75%] items-center gap-1.5 rounded-full border border-amber-300/20 bg-black/75 px-2.5 py-1 text-[11px] font-black text-amber-300 backdrop-blur-md">
            <LockKeyhole className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              {ownRecipeMark && unlockLabel !== OWN_RECIPE_LABEL ? (
                <>
                  <span data-creator-recipe-pitch={ownRecipeMark}>{unlockLabel}</span>
                  <span data-creator-recipe-owner={ownRecipeMark}>{OWN_RECIPE_LABEL}</span>
                </>
              ) : unlockLabel}
            </span>
          </div>
        ) : null}
      </div>

      <button type="button" onClick={() => onOpen(item, 0)} className="ui-focus-ring block w-full p-3 text-left sm:p-4" aria-label={`Open ${item.title}`}>
        <h3 className="line-clamp-2 min-h-10 text-sm font-black leading-5 text-white sm:text-base sm:leading-6">
          {item.title || itemDisplayText(item)}
        </h3>
        <div className="mt-2 min-h-4 truncate text-[11px] font-semibold text-zinc-500 sm:text-xs">
          {item.sourceTool ? `Made with ${displaySourceToolLabel(item.sourceTool)}` : '\u00a0'}
        </div>
        <div className="mt-3 flex items-center justify-between text-xs font-semibold text-zinc-500">
          <span className="inline-flex items-center gap-1.5"><Heart className="h-3.5 w-3.5" /> {item.saveCount}</span>
          <span className="inline-flex items-center gap-1.5"><Repeat2 className="h-3.5 w-3.5" /> {item.remixCount}</span>
        </div>
      </button>
    </article>
  );
}

function ToolsGrid({ tools }: { tools: CreatorProfilePageData['stats']['toolsUsed'] }) {
  if (!tools.length) {
    return <EmptyState icon={<Layers3 className="h-6 w-6" />} title="No tagged tools yet" body="Tools will appear when this creator tags where a post was made." />;
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {tools.map((tool) => (
        <Link
          key={tool.slug}
          href={`/showcase?tool=${encodeURIComponent(tool.slug)}`}
          className="ui-focus-ring flex min-h-20 items-center gap-3 rounded-2xl border border-white/8 bg-[#111215] px-4 transition hover:border-sky-300/25 hover:bg-[#15161a]"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-sky-400/10 text-sky-300">
            <Layers3 className="h-5 w-5" />
          </span>
          <span className="min-w-0">
            <span className="block truncate font-bold text-white">{tool.label}</span>
            <span className="mt-1 block text-xs font-semibold text-zinc-500">{tool.count} post{tool.count === 1 ? '' : 's'}</span>
          </span>
        </Link>
      ))}
    </div>
  );
}

function EmptyState({ icon, title, body }: { icon: ReactNode; title: string; body: string }) {
  return (
    <div className="flex min-h-56 flex-col items-center justify-center border-y border-white/8 px-6 text-center">
      <div className="text-zinc-500">{icon}</div>
      <h2 className="mt-4 text-lg font-bold text-white">{title}</h2>
      <p className="mt-2 max-w-md text-sm leading-6 text-zinc-500">{body}</p>
    </div>
  );
}
