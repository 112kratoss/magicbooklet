import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { Volume2, VolumeX } from 'lucide-react-native';
import { useEffect } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { setZoomPostPreparer } from '@/components/media-zoom';
import { IconShadow, ReelSlideChrome } from '@/components/reel-chrome';
import { TopScrim } from '@/components/top-scrim';
import { useAuth } from '@/lib/auth';
import { setCreatorProfilePreparer } from '@/lib/creator-profile-opening';
import { hasImmersiveAudibleMedia, type ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import { BackGlyph } from '@/lib/platform-glyphs';
import { drawsPreparedFollowPill, getReelFollowTarget } from '@/lib/reel-overlay-view-model';
import { reelPanelLayout, reelScreenFor, reelStageSides } from '@/lib/reel-panel-layout';
import { ReelStageSidesContext } from '@/lib/reel-stage-sides';
import { resolvedBottomInset, resolvedTopInset } from '@/lib/safe-area';
import { useSideInsets } from '@/lib/side-insets-context';
import { appTheme } from '@/lib/theme';
import { creatorFollowStateQueryKey, prefetchCreatorFollowState } from '@/lib/use-creator-follow';
import { creatorProfileGridQueryOptions } from '@/lib/use-creator-reel-source';
import { useViewerAudioMuted } from '@/lib/viewer-audio';
import { viewerTopControlTop, VIEWER_TOP_CONTROL_SIZE } from '@/lib/viewer-chrome';
import { viewerTopControlsHaveSurface } from '@/lib/viewer-top-control-surface';

const ignore = () => {};

/**
 * Asks, as a finger lands on a post's tile, whom the signed-in reader follows,
 * so the Follow pill can be drawn with the post from the window's first frames
 * and the reel's: asked only once the reel was up, the answer took a round trip
 * after it and the pill appeared a second or more into the post.
 *
 * And, as a finger rests on a creator's avatar or handle, reads their page
 * when the app holds none of it (`creatorProfilePress`), so the page finds its
 * first read under way or done.
 */
export function ZoomPostPreparer() {
  const { api, user } = useAuth();
  const queryClient = useQueryClient();
  const viewerId = user?.id ?? null;
  useEffect(() => {
    if (!viewerId) return undefined;
    return setZoomPostPreparer((post) => {
      const target = getReelFollowTarget(post, viewerId);
      if (target) void prefetchCreatorFollowState(queryClient, api, target.creatorId);
    });
  }, [api, queryClient, viewerId]);
  // Guests open creator pages too. The page's own query, under its key, page
  // size and freshness. Only a page the app holds nothing of is read: a held
  // grid, fresh or not, the page draws at once and refreshes itself as it
  // mounts. Read here, a grid older than its minute was read again page by
  // page, at every touch and under any reel reading those pages (review of
  // #679). Not while a change is on its way (a Follow pressed in the reel,
  // say): a page read under it can carry the answer from before it, and land
  // after the change has written its own answer into the cached pages.
  useEffect(() => setCreatorProfilePreparer((username) => {
    if (queryClient.isMutating() > 0) return;
    const options = creatorProfileGridQueryOptions(api, username);
    if (queryClient.getQueryData(options.queryKey) !== undefined) return;
    void queryClient.prefetchInfiniteQuery(options);
  }), [api, queryClient]);
  return null;
}

/**
 * A post as the reel draws it, for the window the post grows in out of its tile
 * (`MediaZoomFlightLayer`): the slide's rail and caption, the reel's top shade,
 * and its Back and mute controls — the reel's own components, placed by the same
 * geometry, so that when the reel is uncovered underneath nothing on screen
 * moves. The window takes no touches, so nothing here answers one.
 */
export function ZoomPostChrome({ post, controls = true }: {
  post: ImmersivePreviewItem;
  /**
   * The reel's Back and sound controls, drawn inert. False where the screen
   * draws working ones of its own over the post (`ViewerShell`).
   */
  controls?: boolean;
}) {
  const insets = useSafeAreaInsets();
  // The reel's slides are the window's size, or the window less the details
  // panel on an expanded window (lib/reel-panel-layout.ts), and so is the page
  // this draws on; beside the panel the rail draws no Details.
  const window = useWindowDimensions();
  // The window's side insets, as the reel reads them (W8): the panel takes the
  // right one, and the pane keeps its chrome clear of the rest.
  const windowSides = useSideInsets();
  const { width, height } = reelScreenFor(window, windowSides.right);
  const { fontScale } = window;
  const detailsPage = !reelPanelLayout(window, windowSides.right);
  const stageSides = reelStageSides(windowSides, !detailsPage);
  const topInset = resolvedTopInset(insets.top);
  const bottomInset = resolvedBottomInset(insets.bottom);
  const { user } = useAuth();
  const audioMuted = useViewerAudioMuted();

  // The reel draws no pill until it knows whom the reader follows
  // (`ImmersiveSlide`), and neither does this window: only an answer in the
  // cache is drawn, so the pill never appears here to vanish at the hand-off.
  // It is asked for as the finger lands on the tile (`ZoomPostPreparer`), and
  // drawn here the moment it arrives, while the window is still growing,
  // rather than once the reel under it has asked again.
  const followTarget = getReelFollowTarget(post, user?.id ?? null);
  const followState = useQuery<{ following: boolean }>({
    queryKey: creatorFollowStateQueryKey(followTarget?.creatorId ?? null),
    queryFn: skipToken,
  }).data;
  const follow = drawsPreparedFollowPill({ followTarget, signedIn: Boolean(user), followKnown: followState !== undefined })
    ? { following: Boolean(user) && Boolean(followState?.following), pending: false, onPress: ignore }
    : null;

  // The tile hands the post over read for nobody. Its creator has the recipe by having written it,
  // and the rail the window lands on says so: no lock and price that go as it lands.
  const item = post.platformRemix && user && post.creatorId === user.id
    ? { ...post, platformRemix: { ...post.platformRemix, viewerHasIt: true } }
    : post;

  return (
    <ReelStageSidesContext.Provider value={stageSides}>
      <ReelSlideChrome
        item={item}
        width={width}
        height={height}
        fontScale={fontScale}
        detailsPage={detailsPage}
        topInset={topInset}
        bottomInset={bottomInset}
        pageIndex={0}
        follow={follow}
        captionExpanded={false}
        onToggleCaption={ignore}
        saveLoading={false}
        remixLoading={false}
        ownerActionPending={null}
        onSave={ignore}
        onComments={post.canComment ? ignore : undefined}
        onShare={ignore}
        onOpenDetails={ignore}
        onUnlockRemix={ignore}
        onRecreate={ignore}
        onOwnerAction={ignore}
        onActionsOpen={ignore}
        onCreatorOpen={ignore}
      />
      <TopScrim topInset={topInset} over="media" />
      {controls ? (
        <View style={[topControlStyle(topInset), { left: 16 + stageSides.left }]}>
          <IconShadow><BackGlyph size={appTheme.icon.feature} color="#ffffff" /></IconShadow>
        </View>
      ) : null}
      {controls && hasImmersiveAudibleMedia(post) ? (
        <View style={[topControlStyle(topInset), { right: 16 + stageSides.right }]}>
          <IconShadow>
            {audioMuted
              ? <VolumeX size={appTheme.icon.feature} color="#ffffff" />
              : <Volume2 size={appTheme.icon.feature} color="#ffffff" />}
          </IconShadow>
        </View>
      ) : null}
    </ReelStageSidesContext.Provider>
  );
}

/**
 * The reel's top control, as `app/viewer.tsx` places it and as
 * `ViewerTopControl` draws it: on a dark disc where the reel's own stands on
 * glass, a bare glyph everywhere else (`lib/viewer-top-control-surface.ts`).
 */
function topControlStyle(topInset: number) {
  return {
    position: 'absolute' as const,
    top: viewerTopControlTop(topInset),
    width: VIEWER_TOP_CONTROL_SIZE,
    height: VIEWER_TOP_CONTROL_SIZE,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    borderRadius: VIEWER_TOP_CONTROL_SIZE / 2,
    ...(viewerTopControlsHaveSurface() ? { backgroundColor: 'rgba(0,0,0,0.3)' } : null),
  };
}
