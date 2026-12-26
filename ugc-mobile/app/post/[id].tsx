import { NsfwPostNotice } from '@/components/nsfw-post-notice';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Redirect, router, Stack, useLocalSearchParams } from 'expo-router';
import { useIsFocused } from '@/lib/navigation-hooks';
import { FileText, Heart, MessageCircle, MoreVertical, Repeat2 } from 'lucide-react-native';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  FlatList,
  Keyboard,
  Platform,
  Pressable,
  Share,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PostComments, type PostCommentsHandle } from '@/components/comments-sheet';
import { CreatorAvatar, IconButton, SecondaryButton } from '@/components/ui';
import { FeedCardAction } from '@/components/feed-card-shell';
import { PostDetailsPage } from '@/components/post-details-page';
import { PostViewCount } from '@/components/post-view-count';
import { ViewerActionSheet } from '@/components/viewer-action-sheet';
import { ViewerActionsMenu, ViewerActionsMenuProvider } from '@/components/viewer-actions-menu';
import { ApiError } from '@/lib/api-client';
import { env } from '@/lib/env';
import { useAuth } from '@/lib/auth';
import {
  buildImmersiveOwnerPostItems,
  buildImmersiveShowcaseItems,
  hasImmersiveDetailsPage,
  immersiveViewerHref,
  textPostViewerHref,
  type ImmersivePreviewItem,
} from '@/lib/immersive-preview-view-model';
import { readCachedImmersiveSourceData, readCachedProfile } from '@/lib/immersive-preview-source-data';
import { getCommentCountLabel } from '@/lib/comments-view-model';
import { creatorProfilePress } from '@/lib/creator-profile-opening';
import { canRevealNsfwInApp } from '@/lib/nsfw-reveal-policy';
import { readPostDetailsSection } from '@/lib/post-details-view-model';
import { projectOfMedia } from '@/lib/post-project-policy/post-project-policy';
import { readShotParam } from '@/lib/post-project-policy/project-page';
import { projectShotHref } from '@/lib/project-shot-viewer';
import { reelPanelLayout } from '@/lib/reel-panel-layout';
import { leadToRemixLink } from '@/lib/remix-link-state';
import { useContentFrame, useScreenSideInsets } from '@/lib/use-content-frame';
import { BackGlyph, ShareGlyph } from '@/lib/platform-glyphs';
import { isPostLookOnScreen, viewReportPostId } from '@/lib/post-view-look';
import { getProfileHandle } from '@/lib/profile-view-model';
import { resolvedBottomInset, resolvedTopInset } from '@/lib/safe-area';
import { createShowcasePostQueryKey } from '@/lib/showcase-feed-query';
import { shareLinkContent } from '@/lib/share-sheet-content';
import { buildTextPostPage } from '@/lib/text-post-page-view-model';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import type { ShowcasePostResponse } from '@/lib/types';
import { useHardwareBack } from '@/lib/use-hardware-back';
import { useInviteShareCapture } from '@/lib/use-invite-share-capture';
import { useNsfwReveal } from '@/lib/use-nsfw-reveal';
import { usePostViewLook } from '@/lib/use-post-view-look';
import { seedProject } from '@/lib/use-project-shots';
import { useShowcaseSaveMutation } from '@/lib/use-showcase-save-mutation';
import { getThemedSaveHeartIconProps, getViewerActionSlots, getViewerShareIntent, getViewerStateChip } from '@/lib/viewer-actions';
import { verticalHitSlop } from '@/lib/hit-target';

/** The creator byline reads as a single line of text; its reach is widened rather than its height. */
const CREATOR_ROW_HEIGHT = 32;

/**
 * A written post, read as a page.
 *
 * The immersive viewer is the showcase reel — a vertical swipe there pages
 * through other people's media — which is the wrong home for something whose
 * payload is prose. This screen keeps the one gesture that reel got right:
 * page 0 is the post, and a swipe left reaches the same details page media
 * posts have. There is no vertical reel, so the body simply scrolls.
 */
export default function PostScreen() {
  const theme = useAppTheme();
  const params = useLocalSearchParams<{ id: string; source?: string; comments?: string; replyTo?: string; deliveryId?: string; s?: string; r?: string; page?: string; section?: string; shot?: string }>();
  const postId = Array.isArray(params.id) ? params.id[0] : params.id;
  const source = Array.isArray(params.source) ? params.source[0] : params.source;
  const requestedCommentsPostId = Array.isArray(params.comments) ? params.comments[0] : params.comments;
  const requestedReplyToId = Array.isArray(params.replyTo) ? params.replyTo[0] : params.replyTo;
  // The feed delivery a Home card opened this post from: its comments are credited to it.
  const deliveryId = (Array.isArray(params.deliveryId) ? params.deliveryId[0] : params.deliveryId) || null;
  // A shared URL carries `?s=<surface>` and in-app links never do, so its
  // presence is what makes this open a share visit, as on the web post page
  // (`src/app/showcase/[id]/page.tsx`). Sent as it came: the server counts a
  // surface it does not know as the detail page.
  const shareVisitSurface = (Array.isArray(params.s) ? params.s[0] : params.s)?.trim() || null;
  // A shared URL also carries its sharer's invite, `?r=<code>`: kept for
  // someone with no account yet, as the web post page records it. Nothing on
  // this page waits for it.
  useInviteShareCapture(params.r, postId ? `/showcase/${postId}` : null);
  // A link that asks for the post's Details page, and the part of it to lead
  // with: a Home card's recipe chip opens the recipe (audit B-F6), as it does
  // over the reel.
  const requestedPage = (Array.isArray(params.page) ? params.page[0] : params.page) === 'details' ? 'details' : undefined;
  const requestedSection = requestedPage
    ? readPostDetailsSection(Array.isArray(params.section) ? params.section[0] : params.section)
    : undefined;
  const isOwnerPost = source === 'profile-posts';
  const showcaseSource = source === 'profile-saved' ? 'profile-saved' : 'showcase-feed';
  const { api, user, identityUserId } = useAuth();
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const topInset = resolvedTopInset(insets.top);
  const bottomInset = resolvedBottomInset(insets.bottom);
  const isFocused = useIsFocused();
  const { height } = useWindowDimensions();
  // The page and its details stand inside the window's side insets (W8: the
  // iPhone Duo's 84pt column on the right, a camera cutout turned to a side);
  // its ground runs under them. A phone held upright has none. Beside the rail
  // or the sidebar the page is the room beside them, which keeps clear of the
  // insets itself (W7, `components/pushed-screen-shell.tsx`).
  const sides = useScreenSideInsets();
  const { width: pageWidth } = useContentFrame();
  // What the page's ground spans: the window on a phone, the room beside the navigation.
  const groundWidth = pageWidth + sides.left + sides.right;
  // On an expanded window the details stand beside the post, as beside the
  // reel (lib/reel-panel-layout.ts): the post and its thread take the rest of
  // the window, and there is no page to swipe to. A post with no details keeps
  // the whole window (`width`, below).
  const detailsPanel = reelPanelLayout({ width: groundWidth, height }, sides.right);
  const pagerRef = useRef<FlatList<'post' | 'details'>>(null);
  // The arrow belongs to the post page: on the way to Details it leaves with
  // that page, under the finger, instead of standing over the Details header,
  // and comes back with it. Followed on the native side, as the reel's is.
  const [pagerScrollX] = useState(() => new Animated.Value(0, { useNativeDriver: true }));
  // The pager pages only where the details are a page of their own, a page as
  // wide as the room between the insets: the window, on a phone.
  const backShift = useMemo(() => pagerScrollX.interpolate({
    inputRange: [0, pageWidth],
    outputRange: [0, -pageWidth],
    extrapolate: 'clamp',
  }), [pagerScrollX, pageWidth]);
  const onPagerScroll = useMemo(() => Animated.event(
    [{ nativeEvent: { contentOffset: { x: pagerScrollX } } }],
    { useNativeDriver: true },
  ), [pagerScrollX]);
  const commentsRef = useRef<PostCommentsHandle>(null);
  const restoredCommentContextRef = useRef<string | null>(null);
  const recordedShareVisitRef = useRef<string | null>(null);
  const followedPostIdRef = useRef<string | null>(null);

  const [actionsVisible, setActionsVisible] = useState(false);
  const [pageIndex, setPageIndex] = useState(0);
  const [commentCountOverride, setCommentCountOverride] = useState<number | null>(null);
  const [restoredReplyToId, setRestoredReplyToId] = useState<string | null>(null);
  // The revealed post's "View recipe" asked for Details at the recipe.
  const [recipeRequested, setRecipeRequested] = useState(false);
  const openedDetailsRef = useRef<string | null>(null);

  const profileQuery = useQuery({
    queryKey: ['profile', user?.id],
    enabled: isOwnerPost && Boolean(user),
    initialData: () => readCachedProfile(queryClient, user?.id),
    queryFn: api.getProfile,
    staleTime: 1000 * 60 * 5,
  });

  const showcasePostQuery = useQuery({
    queryKey: createShowcasePostQueryKey(postId, user?.id),
    enabled: Boolean(postId) && !isOwnerPost,
    initialData: () => {
      if (!postId || showcaseSource !== 'profile-saved') return undefined;
      const post = readCachedImmersiveSourceData(
        queryClient,
        showcaseSource,
        user?.id,
        postId
      )?.showcaseItems?.find((candidate) => candidate.id === postId);
      return post ? { success: true, item: post } : undefined;
    },
    // Saved's copy is shown at once and read again by id straight away: Saved
    // does not say whether a post is public, which its views wait for (review
    // of #929), and the read by id does.
    initialDataUpdatedAt: 0,
    queryFn: () => api.getShowcasePost(postId!) as Promise<ShowcasePostResponse>,
    staleTime: 1000 * 45,
  });

  const ownerPostQuery = useQuery({
    queryKey: ['owner-text-post', postId, user?.id],
    enabled: Boolean(postId) && isOwnerPost && Boolean(user),
    initialData: () => {
      if (!postId || !user) return undefined;
      const post = readCachedImmersiveSourceData(
        queryClient,
        'profile-posts',
        user.id,
        postId
      )?.ownerPosts?.find((candidate) => candidate.id === postId);
      return post ? { success: true, post } : undefined;
    },
    queryFn: () => api.getOwnerPost(postId!),
    staleTime: 1000 * 45,
  });

  // Home seeds the public showcase query before navigating. Profile-owned posts
  // use the authenticated owner endpoint so private text posts can share this UI.
  const item = useMemo(() => {
    if (isOwnerPost) {
      const post = ownerPostQuery.data?.post;
      if (!post) return null;
      return buildImmersiveOwnerPostItems('profile-posts', [post], {
        creatorLabel: getProfileHandle(profileQuery.data, user?.email),
        creatorAvatar: profileQuery.data?.avatarUrl ?? null,
        creatorId: user?.id ?? null,
      })[0] ?? null;
    }

    const post = showcasePostQuery.data?.item;
    if (!post) return null;
    // With the viewer's id, as the reel builds it: the creator gets Edit post
    // on their own post wherever they opened it from.
    return buildImmersiveShowcaseItems(showcaseSource, [post], user?.id ?? null)[0] ?? null;
  }, [isOwnerPost, ownerPostQuery.data, profileQuery.data, showcasePostQuery.data, showcaseSource, user]);

  const postQueryIsError = isOwnerPost ? ownerPostQuery.isError : showcasePostQuery.isError;
  const postQueryError = isOwnerPost ? ownerPostQuery.error : showcasePostQuery.error;
  // A 404 is the post being gone: deleted, made private, or behind a block.
  // Anything else (offline, a timeout, a 429, a 5xx) may answer next time.
  const postIsGone = postQueryError instanceof ApiError && postQueryError.status === 404;
  const refetchPost = isOwnerPost ? ownerPostQuery.refetch : showcasePostQuery.refetch;

  // An old link names a generation, which the by-id read does not find; the
  // web's post page has always followed one to its post, and the server's
  // resolver does the same for the app. Asked only after that 404: it names a
  // post (a post id answers with itself) and checks no block, so the by-id read
  // of the post it names still decides what is shown.
  const resolvedPostQuery = useQuery({
    queryKey: ['showcase-post-resolve', postId],
    enabled: Boolean(postId) && !isOwnerPost && postIsGone,
    queryFn: () => api.resolveShowcasePost(postId!),
    // A second 404 is the same answer; the by-id read already reached the server.
    retry: false,
  });
  const resolvedPostId = postIsGone && !isOwnerPost ? resolvedPostQuery.data?.postId ?? null : null;
  const followsResolvedPost = Boolean(resolvedPostId && resolvedPostId !== postId);
  // Waiting on the resolver, or on the page it names: no verdict to show yet.
  const resolvingPost = postIsGone && !isOwnerPost && (
    followsResolvedPost || (!resolvedPostQuery.data && !resolvedPostQuery.isError)
  );

  useEffect(() => {
    if (!followsResolvedPost || !resolvedPostId || followedPostIdRef.current === resolvedPostId) return;
    followedPostIdRef.current = resolvedPostId;
    // In place of this page, with the link's own params (its `s` included).
    router.replace({ pathname: '/post/[id]', params: { ...params, id: resolvedPostId } } as never);
  }, [followsResolvedPost, params, resolvedPostId]);

  // One visit per open of a shared link, for a public post (the server counts
  // nothing else); a media post's open counts too, before the reel takes it.
  const sharedPost = isOwnerPost ? null : showcasePostQuery.data?.item ?? null;
  const sharedPostId = sharedPost?.id ?? null;
  const sharedPostIsPublic = Boolean(sharedPost) && sharedPost?.visibility !== 'unlisted';
  useEffect(() => {
    if (!shareVisitSurface || !sharedPostId || !sharedPostIsPublic) return;
    const visit = `${sharedPostId}:${shareVisitSurface}`;
    if (recordedShareVisitRef.current === visit) return;
    recordedShareVisitRef.current = visit;
    // Fire and forget: nothing on the page waits for a count.
    void api.recordShareVisit(sharedPostId, shareVisitSurface).catch(() => undefined);
  }, [api, shareVisitSurface, sharedPostId, sharedPostIsPublic]);

  useEffect(() => {
    setCommentCountOverride(null);
    setRestoredReplyToId(null);
    setRecipeRequested(false);
    restoredCommentContextRef.current = null;
  }, [item?.id]);

  // A covered post's original while it is shown: the thread waits for it, and
  // its Details page and its recipe are drawn from it (D4, 2026-10-27).
  const reveal = useNsfwReveal(item?.id ?? null);
  const revealedPost = reveal.item;
  // As the reel builds a post, its recipe included.
  const { until: uncoveredUntil } = reveal;
  const revealedItem = useMemo(() => {
    const [built] = revealedPost ? buildImmersiveShowcaseItems(showcaseSource, [revealedPost], user?.id ?? null) : [];
    return built ? { ...built, uncoveredUntil: uncoveredUntil ?? undefined } : null;
  }, [revealedPost, showcaseSource, uncoveredUntil, user?.id]);

  const displayItem = useMemo(() => {
    if (!item || commentCountOverride == null) return item;
    return {
      ...item,
      commentCount: commentCountOverride,
      commentLabel: getCommentCountLabel(commentCountOverride),
    };
  }, [commentCountOverride, item]);

  // Where sign-in comes back to from every action on this screen (save,
  // comment, report, block, unlock): this post, opened the way it was.
  const authReturnTo = postId
    ? textPostViewerHref({
        postId,
        source: isOwnerPost
          ? 'profile-posts'
          : showcaseSource === 'profile-saved'
            ? 'profile-saved'
            : undefined,
      })
    : undefined;

  const { toggleSave, isSaving } = useShowcaseSaveMutation({ sourceSurface: 'mobile-post-page', authReturnTo });

  // A covered NSFW post has no details page: everything one would show is
  // what the cover leaves out. Once revealed it has the original's (D4).
  const detailsItem = item && isCoveredNsfwPost(item) ? revealedItem : item;
  const hasDetails = Boolean(detailsItem && hasImmersiveDetailsPage(detailsItem));
  const detailsBeside = Boolean(detailsPanel) && hasDetails;
  const width = detailsBeside && detailsPanel ? detailsPanel.reelWidth - sides.left : pageWidth;
  const pages = useMemo<Array<'post' | 'details'>>(
    () => (hasDetails && !detailsBeside ? ['post', 'details'] : ['post']),
    [detailsBeside, hasDetails]
  );

  const goToPage = useCallback((index: number, { animated = true }: { animated?: boolean } = {}) => {
    if (index >= pages.length) return;
    // A turn the finger does not drag never reaches the pager's on-drag: TalkBack's double tap on
    // Details opened the details page under the comment keyboard (Pixel_9a, 2026-10-22), and so
    // would the ••• menu's View details. The keyboard goes here instead.
    if (index > 0) Keyboard.dismiss();
    setPageIndex(index);
    pagerRef.current?.scrollToOffset({ offset: index * width, animated });
  }, [pages.length, width]);

  // Covered again (Hide, the expiry, the app leaving): the details page goes
  // with the original, and the pager comes back to the post.
  useEffect(() => {
    if (pageIndex < pages.length) return;
    setPageIndex(0);
    pagerRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [pageIndex, pages.length]);

  // A link that asks for Details opens on it, once per post, after the pager
  // has laid out its pages (as the comment link below waits a frame).
  const itemId = item?.id ?? null;
  const canOpenDetails = pages.length > 1;
  useEffect(() => {
    if (requestedPage !== 'details' || !itemId || !canOpenDetails || openedDetailsRef.current === itemId) return undefined;
    const frame = requestAnimationFrame(() => {
      openedDetailsRef.current = itemId;
      goToPage(1, { animated: false });
    });
    return () => cancelAnimationFrame(frame);
  }, [canOpenDetails, goToPage, itemId, requestedPage]);
  const detailsSection = recipeRequested ? 'resources' : requestedSection;
  const showPost = useCallback(() => goToPage(0), [goToPage]);
  const onDetailsPage = pageIndex === 1;
  // Back from the details page returns to the post; only from the post does it
  // leave the screen. Focus-gated so a pushed profile keeps its own back key.
  useHardwareBack(isFocused && onDetailsPage, showPost);

  // The post's view (post view counts, step 3): half of the post on screen, or
  // across the screen's middle, for a second while the app is in front. The
  // post heads the thread's list, so its place is read from its layout and the
  // list's scroll, and only a change in the answer draws the page again. A
  // media post goes on to the reel, which reports its own.
  const postLookGeometryRef = useRef({ top: 0, height: 0, scrollOffset: 0, viewportHeight: height });
  const [postInView, setPostInView] = useState(false);
  const measurePostInView = useCallback(() => {
    setPostInView(isPostLookOnScreen(postLookGeometryRef.current));
  }, []);
  const onPostLayout = useCallback((layout: { y: number; height: number }) => {
    postLookGeometryRef.current = { ...postLookGeometryRef.current, top: layout.y, height: layout.height };
    measurePostInView();
  }, [measurePostInView]);
  const onThreadScroll = useCallback((scroll: { offset?: number; viewportHeight: number }) => {
    const geometry = postLookGeometryRef.current;
    postLookGeometryRef.current = { ...geometry, scrollOffset: scroll.offset ?? geometry.scrollOffset, viewportHeight: scroll.viewportHeight };
    measurePostInView();
  }, [measurePostInView]);
  usePostViewLook({
    postId: item && item.previewKind === 'text' && !isOwnerPost
      ? viewReportPostId(item, { viewerIdentity: identityUserId })
      : null,
    surface: 'post-page',
    onScreen: postInView && isFocused && !onDetailsPage,
  });

  const openComments = useCallback(() => {
    if (pageIndex !== 0) {
      goToPage(0);
      requestAnimationFrame(() => commentsRef.current?.scrollToComments());
      return;
    }
    commentsRef.current?.scrollToComments();
  }, [goToPage, pageIndex]);

  useEffect(() => {
    if (!displayItem?.showcasePostId || requestedCommentsPostId !== displayItem.showcasePostId) return;
    const restoreKey = `${requestedCommentsPostId}:${requestedReplyToId ?? ''}`;
    if (restoredCommentContextRef.current === restoreKey) return;
    restoredCommentContextRef.current = restoreKey;
    setRestoredReplyToId(requestedReplyToId ?? null);
    const frame = requestAnimationFrame(() => {
      openComments();
      router.setParams({ comments: undefined, replyTo: undefined } as never);
    });
    return () => cancelAnimationFrame(frame);
  }, [displayItem?.showcasePostId, openComments, requestedCommentsPostId, requestedReplyToId]);

  const shareItem = useCallback(async () => {
    if (!item) return;
    // The link names this page, as the click recorded below does.
    const intent = getViewerShareIntent(item, env.siteUrl, 'detail-page');
    if (intent.kind === 'unavailable') return;

    if (intent.kind === 'publish') {
      router.push({ pathname: '/post/new', params: { generationId: intent.generationId, shareAfterPublish: '1' } } as never);
      return;
    }
    if (intent.kind === 'make-public') {
      router.push({ pathname: '/post/new', params: { postId: intent.postId, shareAfterPublish: '1' } } as never);
      return;
    }

    const result = await Share.share(shareLinkContent(intent.content, Platform.OS));
    if (result.action === Share.sharedAction && item.showcasePostId) {
      await api.shareShowcasePost(item.showcasePostId, { sourceSurface: 'detail-page' }).catch(() => null);
    }
  }, [api, item]);

  if (!item) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.colors.app }}>
        <BackControl topInset={topInset} left={sides.left} />
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingLeft: appTheme.spacing.panel + sides.left, paddingRight: appTheme.spacing.panel + sides.right, gap: appTheme.spacing.gap }}>
          {postQueryIsError && postIsGone && !resolvingPost ? (
            <>
              <Text style={{ color: theme.colors.text, ...appTheme.type.cardTitle, fontWeight: '800', textAlign: 'center' }}>
                This post isn&apos;t available
              </Text>
              <Text style={{ color: theme.colors.muted, ...appTheme.type.bodySm, textAlign: 'center' }}>
                It may have been deleted or made private.
              </Text>
            </>
          ) : postQueryIsError && !postIsGone ? (
            <>
              <Text style={{ color: theme.colors.text, ...appTheme.type.cardTitle, fontWeight: '800', textAlign: 'center' }}>
                Couldn&apos;t load this post
              </Text>
              <Text style={{ color: theme.colors.muted, ...appTheme.type.bodySm, textAlign: 'center' }}>
                Check your connection and try again.
              </Text>
              <SecondaryButton label="Try again" onPress={() => void refetchPost()} />
            </>
          ) : (
            <ActivityIndicator color={theme.colors.primary} />
          )}
        </View>
      </View>
    );
  }

  // This route is the canonical post resolver — shared links land here without
  // knowing the post's kind. Prose stays; media belongs to the reel.
  if (item.previewKind !== 'text') {
    // A link to one shot of a project opens on that shot.
    const shot = readShotParam(
      Array.isArray(params.shot) ? params.shot[0] : params.shot,
      projectOfMedia(item.mediaItems)?.shotCount ?? 0,
    );
    if (shot !== null) return <ShotOfLink item={item} shot={shot} />;
    return (
      <Redirect
        href={immersiveViewerHref({
          source: isOwnerPost ? 'profile-posts' : showcaseSource,
          initialId: item.id,
          // The reel's Details page takes the same request.
          ...(requestedPage ? { initialPage: requestedPage, initialSection: requestedSection } : {}),
        }) as never}
      />
    );
  }

  const resolvedItem = displayItem ?? item;
  // Gate the content, not the page: a covered NSFW post keeps its byline, the
  // ⋮ (Report, Block, owner tools), save and share, with the notice where its
  // text would be. Its thread stays hidden until the notice reveals it.
  const nsfwCovered = isCoveredNsfwPost(resolvedItem);
  const commentsHidden = nsfwCovered && !revealedPost;
  const commentsHiddenMessage = canRevealNsfwInApp(Platform.OS)
    ? 'Comments appear once you reveal this post.'
    : 'Comments stay hidden on mature posts in this app.';

  // The screen's side of the post's actions, for the native menu on its ⋮
  // (`components/viewer-actions-menu.tsx`) and for the sheet below, which
  // stands in for it where native menus are missing.
  const actionCallbacks = {
    authReturnTo,
    onComments: openComments,
    onDetails: () => { if (!detailsBeside) goToPage(1); },
    // The one Remix this page can have is a remix link, on its owner's own mature post once
    // revealed: its Details page holds the button and the link.
    onRecreate: () => {
      if (!resolvedItem.platformRemix && !revealedItem?.platformRemix) return;
      leadToRemixLink(resolvedItem.id);
      if (!detailsBeside) goToPage(1);
    },
    onShare: () => void shareItem(),
    onSourceRefresh: () => void refetchPost(),
    onDeleted: leavePost,
  };

  // The post's details: the page a swipe left reaches, or the panel beside the
  // post on an expanded window, which has no page to go back from.
  const renderDetails = ({ active, onBack, width: detailsWidth }: { active: boolean; onBack?: () => void; width: number }) => (
    <PostDetailsPage
      active={active}
      authReturnTo={authReturnTo}
      bottomInset={bottomInset}
      height={height}
      hostRendersPostText
      initialSection={detailsSection}
      item={nsfwCovered && revealedItem ? revealedItem : resolvedItem}
      onActionsOpen={() => setActionsVisible(true)}
      onBack={onBack}
      onComments={openComments}
      onCreatorOpen={() => {
        if (resolvedItem.creatorUsername) {
          router.push(`/creators/${encodeURIComponent(resolvedItem.creatorUsername)}` as never);
        }
      }}
      onRecreate={() => undefined}
      onSave={() => {
        if (!resolvedItem.showcasePostId) return;
        toggleSave({
          postId: resolvedItem.showcasePostId,
          isSaved: resolvedItem.isSaved,
          saveCount: resolvedItem.details?.saveCount ?? 0,
        });
      }}
      onShare={() => void shareItem()}
      saveLoading={isSaving}
      shareSurface="detail-page"
      topInset={topInset}
      width={detailsWidth}
    />
  );

  return (
    <ViewerActionsMenuProvider callbacksFor={() => actionCallbacks}>
    <View style={{ flex: 1, backgroundColor: theme.colors.app }}>
      {/* The pager's drag keeps the full-screen back pan off: the navigator
          does that (`ROOT_ROUTES_WITH_OWN_HORIZONTAL_DRAGS`), and beside the
          rail moves the edge swipe into the room. */}
      <Stack.Screen options={{ gestureEnabled: !onDetailsPage }} />
      {/* First in the tree, on top by z-order. VoiceOver reads a screen in
          hierarchy order, and behind the pager this arrow — the only visible
          way off the screen — came after the post and every one of its
          comments. The details page carries its own header and its own way
          back to the post, so the arrow steps aside there. */}
      <BackControl topInset={topInset} shift={backShift} hidden={onDetailsPage} left={sides.left} />

      <View style={{ flex: 1, flexDirection: 'row', marginLeft: sides.left, marginRight: sides.right }}>
      <Animated.FlatList
        ref={pagerRef}
        style={{ width, flexGrow: 0 }}
        data={pages}
        keyExtractor={(page) => page}
        horizontal
        onScroll={onPagerScroll}
        scrollEventThrottle={16}
        // The pager holds the comment field, and at the default its first tap with that keyboard up
        // only put the keyboard away, wherever it landed: Cancel reply, in the composer row with Post
        // comment, did on the Pixel_9a (2026-10-22). What a tap in the post or its thread does is
        // the comments list's to say (`PostComments`). A swipe puts the keyboard away as it begins,
        // and `goToPage` a turn it was not dragged to, so neither opens the details page under it.
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={(event) => {
          setPageIndex(Math.round(event.nativeEvent.contentOffset.x / width));
        }}
        renderItem={({ item: page }) => (
          page === 'post' ? (
            <View style={{ width, height }}>
              <PostComments
                ref={commentsRef}
                authReturnTo={authReturnTo}
                commentCount={resolvedItem.commentCount}
                deliveryId={deliveryId}
                onListScroll={onThreadScroll}
                contentHeader={(
                  <TextPostContent
                    item={resolvedItem}
                    commentsHidden={commentsHidden}
                    hasDetailsPage={pages.length > 1}
                    onLayout={onPostLayout}
                    nsfwNotice={nsfwCovered ? (
                      <NsfwPostNotice
                        key={resolvedItem.id}
                        postId={resolvedItem.id}
                        width={width - appTheme.spacing.panel * 2}
                        reveal={reveal}
                        onOpenRecipe={() => {
                          setRecipeRequested(true);
                          goToPage(1);
                        }}
                        // Beside the post, on an expanded window, the details are on screen already.
                        onOpenShots={detailsBeside ? undefined : () => goToPage(1)}
                      />
                    ) : null}
                    topInset={topInset}
                    saving={isSaving}
                    onActionsOpen={() => setActionsVisible(true)}
                    onComments={openComments}
                    onCreatorOpen={() => {
                      if (resolvedItem.creatorUsername) {
                        router.push(`/creators/${encodeURIComponent(resolvedItem.creatorUsername)}` as never);
                      }
                    }}
                    onDetails={() => goToPage(1)}
                    onSave={() => {
                      if (!resolvedItem.showcasePostId) return;
                      toggleSave({
                        postId: resolvedItem.showcasePostId,
                        isSaved: resolvedItem.isSaved,
                        saveCount: resolvedItem.details?.saveCount ?? 0,
                      });
                    }}
                    onShare={() => void shareItem()}
                  />
                )}
                enabled={resolvedItem.canComment && Boolean(resolvedItem.showcasePostId) && !commentsHidden}
                initialReplyToId={restoredReplyToId}
                onCommentCountChange={setCommentCountOverride}
                postCreatorId={resolvedItem.creatorId ?? null}
                postId={resolvedItem.showcasePostId ?? resolvedItem.id}
                postTitle={resolvedItem.title}
                presentation="inline"
                unavailableMessage={resolvedItem.canComment
                  ? commentsHidden ? commentsHiddenMessage : null
                  : resolvedItem.archivedAt
                    ? 'Comments are unavailable while this post is archived.'
                    : 'Comments become available when this post is public.'}
              />
            </View>
          ) : (
            renderDetails({ active: pageIndex === 1, onBack: showPost, width })
          )
        )}
      />
      {detailsBeside && detailsPanel ? (
        <View style={{ width: detailsPanel.panelWidth - detailsPanel.panelInset, borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: theme.colors.border }}>
          {renderDetails({ active: true, width: detailsPanel.panelWidth - detailsPanel.panelInset })}
        </View>
      ) : null}
      </View>

      <ViewerActionSheet
        item={resolvedItem}
        visible={actionsVisible}
        onClose={() => setActionsVisible(false)}
        {...actionCallbacks}
      />
    </View>
    </ViewerActionsMenuProvider>
  );
}

/**
 * The way off this screen, wherever the screen happens to be — loaded, loading
 * or unable to load. A shared link lands here without knowing whether the post
 * still exists, so the states that show no post still show the way back.
 *
 * A cold launch from that link may leave nothing behind this screen, and
 * `router.back()` on an empty stack does nothing at all — which would make the
 * one visible exit a control that answers a press by not moving. The viewer's
 * `leaveViewer` settled the fallback: go where the post came from.
 */
function leavePost() {
  if (router.canGoBack()) {
    router.back();
    return;
  }
  router.replace('/(tabs)/showcase' as never);
}

function BackControl({ topInset, shift, hidden = false, left = 0 }: {
  topInset: number;
  /** The window's left inset, which the arrow stands clear of (W8). */
  left?: number;
  /** How far the pager has slid the post page away (`backShift`); the arrow goes with it. */
  shift?: Animated.AnimatedInterpolation<number>;
  /**
   * On Details, where the page draws its own header and way back. The arrow is
   * then off the screen with the post page, and out of a screen reader's reach.
   */
  hidden?: boolean;
}) {
  return (
    <Animated.View
      pointerEvents={hidden ? 'none' : 'box-none'}
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      style={{ position: 'absolute', zIndex: 2, left: appTheme.spacing.gap + left, top: topInset + appTheme.spacing.compact, transform: shift ? [{ translateX: shift }] : undefined }}
    >
      <IconButton icon={BackGlyph} label="Go back" onPress={leavePost} />
    </Animated.View>
  );
}

/** On to the shot a link names, with the project this page has just read: the shot asks the server nothing. */
function ShotOfLink({ item, shot }: { item: ImmersivePreviewItem; shot: number }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  // In the layout pass, which is before the redirect's own effect sends the reader on.
  useLayoutEffect(() => seedProject(queryClient, item, user?.id), [item, queryClient, user?.id]);
  return <Redirect href={projectShotHref(item, shot) as never} />;
}

/**
 * A post its creator marked NSFW, as the server sends it before a reveal: the
 * creator, the counts and the post's own actions, none of its content.
 */
function isCoveredNsfwPost(item: { isNsfw?: boolean; nsfwRevealed?: boolean }) {
  return Boolean(item.isNsfw && !item.nsfwRevealed);
}

function TextPostContent({
  item,
  commentsHidden = false,
  hasDetailsPage,
  onLayout,
  nsfwNotice,
  topInset,
  saving,
  onActionsOpen,
  onComments,
  onCreatorOpen,
  onDetails,
  onSave,
  onShare,
}: {
  item: Parameters<typeof buildTextPostPage>[0] & Pick<ImmersivePreviewItem, 'viewLabels'>;
  /** The thread is held back, so nothing here offers to open it. */
  commentsHidden?: boolean;
  /** The screen has a details page to turn to: a covered post has one only once revealed. */
  hasDetailsPage: boolean;
  /** Where the post sits at the head of the thread, for its view. */
  onLayout?: (layout: { y: number; height: number }) => void;
  /**
   * Drawn in place of the title and body while the post is an NSFW cover. The
   * cover has no details page until it is revealed (`hasDetailsPage`).
   */
  nsfwNotice?: React.ReactNode;
  topInset: number;
  saving: boolean;
  onActionsOpen: () => void;
  onComments: () => void;
  onCreatorOpen: () => void;
  onDetails: () => void;
  onSave: () => void;
  onShare: () => void;
}) {
  const theme = useAppTheme();
  const content = buildTextPostPage(item);
  const stateChip = getViewerStateChip(item);
  const slots = getViewerActionSlots(item);
  const hasDetails = hasDetailsPage;
  // Menu rows for what the page is not showing: a details page it does not
  // have, a thread it is holding back.
  const excludeActions = [
    ...(hasDetails ? [] : ['view-details', 'view-shots']),
    ...(commentsHidden ? ['comment'] : []),
  ];

  const renderSlot = (slot: (typeof slots)[number]) => {
    if (slot.id === 'save') {
      const heart = getThemedSaveHeartIconProps({ isSaved: item.isSaved, enabled: item.canSave, colors: theme.colors });
      return (
        <FeedCardAction
          key={slot.id}
          accessibilityLabel={slot.a11yLabel ?? slot.label}
          disabled={saving}
          icon={<Heart size={appTheme.icon.compact} color={heart.color} fill={heart.fill} />}
          label={slot.label}
          onPress={onSave}
        />
      );
    }
    if (slot.id === 'comment') {
      if (commentsHidden) return null;
      return (
        <FeedCardAction
          key={slot.id}
          accessibilityLabel={slot.a11yLabel ?? slot.label}
          icon={<MessageCircle size={appTheme.icon.compact} color={theme.colors.faint} />}
          label={slot.label}
          onPress={onComments}
        />
      );
    }
    if (slot.id === 'share') {
      return (
        <FeedCardAction
          key={slot.id}
          accessibilityLabel={slot.a11yLabel ?? slot.label}
          icon={<ShareGlyph size={appTheme.icon.compact} color={theme.colors.faint} />}
          label={slot.label}
          onPress={onShare}
        />
      );
    }
    if (slot.id === 'details' && hasDetails) {
      return (
        <FeedCardAction
          key={slot.id}
          accessibilityLabel={slot.a11yLabel ?? slot.label}
          icon={<FileText size={appTheme.icon.compact} color={theme.colors.faint} />}
          label={slot.label}
          onPress={onDetails}
        />
      );
    }
    if (slot.id === 'create') {
      return (
        <FeedCardAction
          key={slot.id}
          accessibilityLabel={slot.a11yLabel ?? slot.label}
          icon={<Repeat2 size={appTheme.icon.compact} color={theme.colors.primary} />}
          label={slot.label}
          onPress={onActionsOpen}
          tone="primary"
        />
      );
    }
    return null;
  };

  return (
    <View
      onLayout={onLayout ? (event) => onLayout(event.nativeEvent.layout) : undefined}
      style={{
        paddingTop: topInset + 66,
        paddingBottom: appTheme.spacing.panel,
        paddingHorizontal: appTheme.spacing.panel,
        gap: appTheme.spacing.gap,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: appTheme.spacing.compact }}>
        {/* Labelled in both states: Android never clears a label that goes
            back to undefined, so "Open …" would outlive the link. */}
        <Pressable
          accessibilityRole={item.creatorUsername ? 'button' : undefined}
          accessibilityLabel={item.creatorUsername
            ? `Open ${content.handle}`
            : [content.handle, content.timeLabel].filter(Boolean).join(' · ')}
          disabled={!item.creatorUsername}
          // Their page is read once the finger has rested here (`creatorProfilePress`).
          {...creatorProfilePress(item.creatorUsername, onCreatorOpen)}
          hitSlop={verticalHitSlop(CREATOR_ROW_HEIGHT)}
          style={({ pressed }) => ({ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: CREATOR_ROW_HEIGHT, opacity: pressed ? appTheme.opacity.pressed : 1 })}
        >
          <CreatorAvatar name={content.handle} uri={item.creatorAvatar} size={26} />
          <Text numberOfLines={1} style={{ color: theme.colors.textSecondary, ...appTheme.type.caption, fontWeight: '800' }}>
            {content.handle}
          </Text>
          {content.timeLabel ? (
            <Text style={{ color: theme.colors.faint, ...appTheme.type.caption }}>
              {`· ${content.timeLabel}`}
            </Text>
          ) : null}
        </Pressable>
        <ViewerActionsMenu
          item={item}
          excludeActions={excludeActions}
          accessibilityLabel={`More options for ${content.title}`}
          trigger={{
            width: 28,
            height: 32,
            iconSize: appTheme.icon.compact,
            iconColor: theme.colors.faint,
            vertical: true,
            alignment: 'trailing',
            hitSlop: 10,
          }}
          onFallbackPress={onActionsOpen}
          renderButton={(onPress) => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`More options for ${content.title}`}
              hitSlop={10}
              onPress={onPress}
              style={({ pressed }) => ({
                height: 32,
                width: 28,
                alignItems: 'flex-end',
                justifyContent: 'center',
                opacity: pressed ? appTheme.opacity.pressed : 1,
              })}
            >
              <MoreVertical size={appTheme.icon.compact} color={theme.colors.faint} />
            </Pressable>
          )}
        />
      </View>

      {nsfwNotice ?? (
        <>
          {/* The same size the details page gives the same post's title: 25/31 was
              a step the ramp does not have, and the two pages of one screen were
              setting one title two ways. */}
          <Text selectable style={{ color: theme.colors.text, ...appTheme.type.pageTitle, fontWeight: '800' }}>
            {content.title}
          </Text>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            <View
              style={{
                alignSelf: 'flex-start',
                borderRadius: appTheme.radii.pill,
                backgroundColor: theme.colors.surfaceStrong,
                paddingHorizontal: 10,
                paddingVertical: 5,
              }}
            >
              <Text style={{ color: theme.colors.textSecondary, fontSize: 11, lineHeight: 13, fontWeight: '800' }}>
                {content.flairLabel}
              </Text>
            </View>
            {stateChip ? (
              <View
                style={{
                  alignSelf: 'flex-start',
                  borderRadius: appTheme.radii.pill,
                  borderWidth: 1,
                  borderColor: theme.semantic[stateChip.tone].border,
                  backgroundColor: theme.semantic[stateChip.tone].background,
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                }}
              >
                <Text style={{ color: theme.semantic[stateChip.tone].foreground, fontSize: 11, lineHeight: 13, fontWeight: '800' }}>
                  {stateChip.label}
                </Text>
              </View>
            ) : null}
          </View>

          {content.body ? (
            <Text selectable style={{ color: theme.colors.text, ...appTheme.type.body, lineHeight: 26 }}>
              {content.body}
            </Text>
          ) : null}
        </>
      )}

      <View style={{ height: 1, backgroundColor: theme.colors.borderSubtle, marginTop: 4 }} />

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' }}>
        {slots.map(renderSlot)}
        {/* The views end the row, right-aligned (post view counts): after
            Comment they pushed Details alone onto a second line on a 360pt
            phone. Where the actions fill the line, the count goes under them
            on the right, and never takes an action's place on its line. */}
        <PostViewCount labels={item.viewLabels} style={{ marginLeft: 'auto' }} />
      </View>

    </View>
  );
}
