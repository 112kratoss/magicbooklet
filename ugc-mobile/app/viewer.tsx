import { useDecodedImageAspectRatio } from '@/lib/use-decoded-image-aspect-ratio';
import { hashKey, useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { router, Stack, useCanGoBack, useLocalSearchParams, useNavigation } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { type VideoPlayer, type VideoPlayerStatus } from 'expo-video';
import { useViewerVideoPlayer } from '@/lib/use-viewer-video-player';
import { useReelBackdrop } from '@/lib/reel-backdrop';
import { AudioLines, ImageOff, Play, Volume2, VolumeX } from 'lucide-react-native';
import { useIsFocused, useRoute } from '@/lib/navigation-hooks';
import { createContext, memo, useContext, useCallback, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { isLiquidGlassAvailable } from 'expo-glass-effect';
import { AccessibilityInfo, ActivityIndicator, Animated, AppState, Easing, FlatList, Linking, Platform, Pressable, Share, Text, useWindowDimensions, View, type GestureResponderEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Defs, LinearGradient as SvgLinearGradient, Path, Stop } from 'react-native-svg';

import { AudioCreationPlayer } from '@/components/audio-creation-player';
import { DoubleTapPressable } from '@/components/double-tap-pressable';
import { AppleZoomReturnLandingCue, AppleZoomTopControlsCue } from '@/components/apple-zoom-progress';
import { AppleZoomFollowsSourceParam, AppleZoomTarget, useAppleZoomRetarget, useAppleZoomSourceId } from '@/components/apple-zoom';
import { parseAppleZoomSourceId } from '@/lib/apple-zoom';
import type { SideInsets } from '@/lib/app-shell-layout';
import { createReelTouches } from '@/lib/reel-touches';
import { popToRemixCreator, remixCreatorBelowReel, removeRemixCreator, type RemixStackState } from '@/lib/remix-creator-under-reel';
import { MediaZoomCarriedPicture, MediaZoomChrome, MediaZoomStage, mediaZoomLentVideoFor, peekOpeningPost, peekOpeningPreview, useMediaZoomLanded, useMediaZoomLentVideo, useMediaZoomOpened, useMediaZoomPaintReport, useMediaZoomReclaims, useMediaZoomStage, useMediaZoomUncovering, type MediaZoomLentVideo } from '@/components/media-zoom';
import { closesPictureAlone, IOS_BACK_FLIES_PICTURE, mediaItemAspectRatio, mediaRectInScreen, showcaseMediaZoomPreview, showcaseViewerMediaPicture, zoomCloseItemId, type ZoomPreview } from '@/lib/media-zoom-transition';
import { useMediaSource } from '@/lib/use-media-source';
import { useVideoLoadDeadline } from '@/lib/use-video-load-deadline';
import { playbackPositionOf, restoreVideoPlayback } from '@/lib/video-playback-continuity';
import {
  beginPlaybackStall,
  beginPlaybackStart,
  cancelPlaybackStall,
  cancelPlaybackStart,
  completePlaybackStart,
  endPlaybackStall,
  forgetPlayback,
  notePlaybackFailure,
  notePlaybackFailureShown,
  notePlaybackRecovery,
  type PlaybackStartKind,
} from '@/lib/playback-metrics';
import { videoAttemptSource, type VideoLoadFailureCause } from '@/lib/video-load-recovery';
import { watchVideoLoadFailure } from '@/lib/video-load-failure-watch';
import { useVideoLoadRecovery } from '@/lib/use-video-load-recovery';
import { createViewerPlaybackHandoff } from '@/lib/viewer-playback-handoff';
import { isRemovedFromViewer, reconcileViewerSessionItems, removeViewerSessionItems } from '@/lib/viewer-session-items';
import { markVideoPlayerDrawn } from '@/lib/video-player-drawn';
import { isVideoPlayerHandedBack } from '@/lib/video-player-loans';
import { FeedMediaFrame } from '@/components/feed-media-frame';
import { MediaLoadingSparkle } from '@/components/media-loading-sparkle';
import { mediaSparkleStateFor } from '@/lib/media-loading-sparkle';
import { LetterboxBands } from '@/components/letterbox-bands';
import { PostDetailsPage } from '@/components/post-details-page';
import { SecondaryButton, StatusBlock } from '@/components/ui';
import { UnlockRemixPrompt } from '@/components/unlock-remix-prompt';
import { AppSchemeScope } from '@/components/app-scheme-scope';
import { CommentsSheet } from '@/components/comments-sheet';
import { FeedUndoNotice, type FeedUndoNoticeModel } from '@/components/feed-undo-notice';
import { ViewerActionSheet } from '@/components/viewer-action-sheet';
import { ViewerActionsMenuProvider } from '@/components/viewer-actions-menu';
import type { ViewerActionCallbacks } from '@/lib/use-viewer-action-handlers';
import { useAuth } from '@/lib/auth';
import { openSignUpSheet } from '@/lib/join-navigation';
import { applyCommentCountToSourceData } from '@/lib/comments-view-model';
import { env } from '@/lib/env';
import { TopScrim } from '@/components/top-scrim';
import { ViewerTopControl } from '@/components/viewer-top-control';
import { IconShadow, ReelSlideChrome } from '@/components/reel-chrome';
import { ReelNotesSlide } from '@/components/reel-notes-slide';
import {
  REEL_SEEK_LOAD_WINDOW_MS,
  ReelProgressBar,
  ReelScrubChromeFade,
  ReelScrubberContext,
  useReelResumingFor,
  useReelScrubberStore,
  useReelScrubbingFor,
} from '@/components/reel-progress-bar';
import { wasVideoMovedByReader } from '@/lib/reader-video-moves';
import { createReelWatchVisit, reelCaptionSlopBelow } from '@/lib/reel-progress-view-model';
import { ZoomPostChrome } from '@/components/zoom-post-chrome';
import { ReelDetailsPanel, ReelDetailsPanelGround } from '@/components/reel-details-panel';
import {
  getImmersiveInitialIndex,
  getImmersiveStatusSlide,
  hasImmersiveAudibleMedia,
  immersiveViewerReturnPath,
  isImmersiveSelectionMissing,
  selectActiveImmersiveVideoId,
  unnameCreatorInImmersiveItems,
  type ImmersivePreviewItem,
} from '@/lib/immersive-preview-view-model';
import { itemsWithoutBlockedRemixCredits } from '@/lib/remix-credit/remix-credit';
import { createLeavesMediaReport, leavesMediaPage, reelUsesNativeBar, viewerNativeBackOptions, viewerNativeBarSoundOptions } from '@/lib/viewer-native-back';
import { createReelHandoffPage, useReelChromePage, type ReelHandoffPage } from '@/lib/reel-chrome-page';
import { compactReelChromeLayout, reelChromeLayoutFor, type ReelChromeLayout } from '@/lib/reel-chrome-layout';
import { reelPanelLayout, reelStageSides } from '@/lib/reel-panel-layout';
import { ReelStageSidesContext, useReelStageSides } from '@/lib/reel-stage-sides';
import { createReelClosing, useReelClosing, type ReelClosing } from '@/lib/reel-closing';
import { reelLeaveFor } from '@/lib/reel-leave';
import {
  createReelMotion,
  isReelSlideBuiltTo,
  REEL_SLIDE_BUILD_STEP_MS,
  reelSlideBuild,
  reelSlideBuildsDrawn,
  reelSlideDetailsParts,
  reelSlideIdsForDrag,
  reelSlideRestBuilds,
  reelSlidesStaged,
  withoutReelSlideBuild,
  withReelSlidesBuilt,
  type ReelScrollEvent,
  type ReelSlideBuild,
  type ReelSlideBuilds,
} from '@/lib/reel-slide-build';
import { hydrateViewerAudioMuted, isViewerAudioMuted, toggleViewerAudioMuted, useViewerAudioMuted } from '@/lib/viewer-audio';
import { viewerTopBadgeTop } from '@/lib/viewer-chrome';
import { useViewerRefreshSpinner } from '@/lib/viewer-refresh-indicator';
import { BackGlyph } from '@/lib/platform-glyphs';
import { createShowcaseFeedViewerQueryKey } from '@/lib/showcase-feed-query';
import { shareLinkContent } from '@/lib/share-sheet-content';
import {
  buildImmersiveSlidePages,
  getImmersiveVideoBlockerId,
  isImmersiveDetailsSlidePageIndex,
  type ImmersiveSlidePage,
} from '@/lib/immersive-slide-pages';
import { getReelFollowAttribution, getReelFollowTarget, reelCaptionLastRow } from '@/lib/reel-overlay-view-model';
import { announceRecipeUnlocked } from '@/lib/recipe-unlocked-notice';
import { launchShowcaseRemix, showcaseRemixCreateHref, startShowcaseRemix } from '@/lib/remix-start';
import { resolvedBottomInset, resolvedTopInset } from '@/lib/safe-area';
import { useSideInsets } from '@/lib/side-insets-context';
import { prefetchCreatorFollowState, useCreatorFollow } from '@/lib/use-creator-follow';
import { useHardwareBack } from '@/lib/use-hardware-back';
import { isAppForeground } from '@/lib/app-foreground';
import { createPostViewLook, isReelSlideOnScreen, viewReportPostId, type PostViewLook } from '@/lib/post-view-look';
import { leadToRemixLink } from '@/lib/remix-link-state';
import { usePlatformRemixPress } from '@/lib/use-platform-remix-press';
import { usePostViewLook } from '@/lib/use-post-view-look';
import {
  buildViewerItems,
  type ImmersiveSourceData,
  isGenerationSource,
  isLinkedPostAlone,
  keepReelPagePosts,
  linkReelEndSlideState,
  loadImmersiveSourceData,
  loadShowcaseReelNeighbours,
  normalizeParam,
  normalizeViewerSource,
  readCachedImmersiveSourceSnapshot,
  readCachedProfile,
} from '@/lib/immersive-preview-source-data';
import { getProfileHandle } from '@/lib/profile-view-model';
import { showConfirmDialog, showErrorDialog, showMessageDialog } from '@/lib/dialog';
import { announceQueued } from '@/lib/accessibility-announcement';
import { haptic } from '@/lib/haptics';
import { creatorSeesSaverFields, type SaverNoticeFields } from '@/lib/saver-notice';
import { useReducedMotion } from '@/lib/motion';
import {
  applyShowcaseSaveStateToInfiniteFeed,
  applyShowcaseSaveStateToPostResponse,
  applyShowcaseSaveStateToSourceData,
  scheduleShowcaseSaveCompletionEffects,
  type ShowcaseSaveStateResult,
} from '@/lib/showcase-save-cache';
import { SHOWCASE_SAVE_MUTATION_SCOPE, showcaseSaveIntents } from '@/lib/showcase-save-intent';
import { IMMERSIVE_HORIZONTAL_LIST_TUNING, IMMERSIVE_VERTICAL_LIST_TUNING } from '@/lib/media-performance';
import {
  SHOWCASE_QUALIFIED_IMPRESSION_VIEWABILITY,
  buildShowcaseFeedEventRequest,
  canRecordShowcaseFeedEvent,
  createShowcaseFeedClientEventId,
  feedFeedbackUndoMessage,
  filterAnonymousSessionShowcaseFeedItems,
  findShowcaseFeedItemPositions,
  forgetAnonymousShowcaseFeedRemoval,
  getQualifiedImpressionKey,
  rememberAnonymousShowcaseFeedRemoval,
  removeShowcaseFeedItems,
  removeShowcaseFeedItemsFromInfiniteData,
  restoreShowcaseFeedItemsToInfiniteData,
  unnameCreatorInInfiniteData,
  trackFeedFeedbackRequest,
  undoFeedFeedback,
  type ShowcaseFeedEventDetails,
  type ShowcaseFeedFeedbackTarget,
  type ShowcaseFeedFeedbackType,
  type ShowcaseFeedRemovalTarget,
} from '@/lib/showcase-feed-events';
import { getReelEndSlideState, readViewerLane, type ReelEndSlideState } from '@/lib/showcase-feed-lane';
import { useShowcaseLaneSource } from '@/lib/use-showcase-lane-source';
import { reelLeaveEventType, resourceOpenGate } from '@/lib/reel-feed-events';
import {
  enqueueShowcaseFeedEvent,
  flushShowcaseFeedEvents,
  isBatchedShowcaseFeedEventType,
} from '@/lib/feed-event-queue';
import {
  getShowcasePlaybackUrl,
  resolveShowcaseViewerImageSource,
} from '@/lib/showcase-media';
import {
  createShowcaseMediaProgressTracker,
  reportShowcaseMediaProgress,
  setShowcaseMediaProgressSink,
} from '@/lib/showcase-media-progress';
import { appTheme, mediaColors } from '@/lib/theme';
import { useNavigationBarSurface } from '@/lib/system-bars';
import { ThemeScope, useAppTheme } from '@/lib/theme-context';
import type { ShowcaseFeedEventType, ShowcaseFeedItem, ShowcaseFeedResponse, ShowcaseMediaItem, ShowcasePostResponse } from '@/lib/types';
import { refreshUnlockedBundleCaches } from '@/lib/unlock-cache';
import { REMIX_NEEDS_WEB_BODY, REMIX_NEEDS_WEB_TITLE, canSaveViewerItemOnDoubleTap, getDoubleTapSaveHeartAnimationSpec, getDoubleTapSaveHeartPalette, getDoubleTapSaveHeartPosition, getNativeRemixCreateHref, getRemixSourceContext, getViewerShareIntent, getViewerShareSourceSurface, isViewerOwnGeneration } from '@/lib/viewer-actions';
import {
  changePostVisibility,
  pickPostVisibility,
  resolveLinkedLifecyclePost,
  toPostLifecyclePost,
  type PostLifecyclePost,
} from '@/lib/post-lifecycle';
import type { PostLifecycleVisibility } from '@/lib/post-lifecycle-policy';
import { POST_VISIBILITY_WORDS } from '@/lib/post-publish-policy/post-visibility';
import { readPostDetailsSection, type PostDetailsSection } from '@/lib/post-details-view-model';
import { flattenProfileOwnerPostPages, profileOwnerPostsQueryOptions } from '@/lib/profile-media-query';
import { isProfileLibrarySource, useProfileLibrarySource } from '@/lib/use-profile-library-source';
import { removeFromCachedCreatorGrid, updateCachedCreatorGridPost, useCreatorReelSource } from '@/lib/use-creator-reel-source';
import { applyPostVisibilityToCaches } from '@/lib/viewer-media-cache';
import { createViewerTopControls, ViewerTopControlsContext } from '@/lib/viewer-top-controls';
import { useScreenLeaving } from '@/lib/use-screen-leaving';
import { useScreenReturn } from '@/lib/use-screen-return';
import { useViewerPlaybackGate } from '@/lib/use-viewer-playback-gate';
import { useStableSignedUrl } from '@/lib/use-stable-signed-url';
import { verticalHitSlop } from '@/lib/hit-target';
import { buildReelList, closeReachedNoteSets } from '@/lib/reel-note-sets';
import { immersiveItemForCreation } from '@/lib/post-creations';
import type { PostMediaCreation } from '@/lib/multi-creation-post-policy/multi-creation-post-policy';
import { changeViewerPage, initialViewerPosition, isDetailsPageCovering, mediaAtViewerPosition, pickViewerItemAfterRemoval, resolveViewerPosition, settleViewerItem, slidePageKey, type ViewerPosition } from '@/lib/viewer-position';

type ViewerParams = {
  algorithmVersion?: string | string[];
  comments?: string | string[];
  creatorUsername?: string | string[];
  feedSessionId?: string | string[];
  source?: string | string[];
  initialId?: string | string[];
  initialPage?: string | string[];
  initialSection?: string | string[];
  replyTo?: string | string[];
  mediaOnly?: string | string[];
  /** The grid lane the reel was opened from (`serializeShowcaseFeedLane`). */
  lane?: string | string[];
};

type SaveMutationVariables = {
  item: ImmersivePreviewItem;
  postId: string;
  previousSaveCount: number;
  shouldSave: boolean;
  sourceSurface: string;
  trigger: 'double-tap' | 'rail';
  /** Which tap this was, per post. See `showcaseSaveIntents`. */
  intentSeq: number;
  /** Decided at the tap, however long the request waits in the queue (`lib/saver-notice.ts`). */
  saverFields: SaverNoticeFields;
};

type SaveItemHandler = (
  item: ImmersivePreviewItem,
  trigger?: SaveMutationVariables['trigger']
) => void;

/** What a slide can ask the screen to do. Each handler names the item it acts on. */
type ImmersiveSlideHandlers = {
  onActionsOpen: (itemId: string) => void;
  onComments: (item: ImmersivePreviewItem) => void;
  onCreatorOpen: (item: ImmersivePreviewItem) => void;
  onOwnerAction: (action: string, item: ImmersivePreviewItem) => void;
  onPageChange: (itemId: string, pageKey: string) => void;
  /** `media` is the picture the press was on, where the button knows it. */
  onRecreate: (item: ImmersivePreviewItem, media?: ShowcaseMediaItem | null) => void;
  onSave: SaveItemHandler;
  onShare: (item: ImmersivePreviewItem) => void;
  onUnlockRemix: (item: ImmersivePreviewItem) => void;
};

type DoubleTapSavePosition = {
  x: number;
  y: number;
};

type FeedEventContext = {
  feedSessionId: string | null;
  algorithmVersion: string | null;
};

/**
 * The feed session and ranking version the reel's events are filed under,
 * written after each commit and read as each event is sent. A holder kept in
 * state rather than a ref: React Compiler took a ref read by the event
 * callback to be mutable to the end of the reel's render, and could not keep
 * the callback's memo (`submitViewerFeedEvent`).
 */
function createFeedEventContext(initial: FeedEventContext) {
  let current = initial;
  return {
    read: () => current,
    write: (next: FeedEventContext) => {
      current = next;
    },
  };
}

const DOUBLE_TAP_SAVE_HEART_SIZE = 90;
const VIEWER_PLAY_BADGE_SIZE = 72;
/** How long after a zoom has uncovered the reel its neighbours' players are made. */
const NEIGHBOUR_PLAYERS_DELAY_MS = 400;
/**
 * The loading sparkles of the black "Loading preview" screen and of a post's
 * clip share this hand-off: when the post arrives mid-wait, the page's carry
 * straight on from the screen's (`MediaLoadingSparkle`'s `handoff`).
 */
const VIEWER_SPARKLE_HANDOFF = 'viewer';

const ViewerPlaybackContext = createContext<ReturnType<typeof createViewerPlaybackHandoff> | null>(null);
/** The reel has started to go off screen (lib/use-screen-leaving.ts): its videos are silent from then on. */
const ViewerLeavingContext = createContext(false);
/** The reel's black. */
const REEL_GROUND = '#000';
/**
 * What the reel draws behind its media: its black, or clear over the stage's
 * own black (`groundClear` in the screen): on Android, where a close into a
 * tile shrinks the picture alone, and on iOS under UIKit's zoom, whose open
 * brings that black in behind the picture.
 */
const ViewerGroundContext = createContext<string>(REEL_GROUND);

/**
 * The reel stays dark in both schemes: it is an immersive media surface, and
 * its chrome, scrims and icon rasters are all drawn against video. Its status
 * bar is light only while the reel is in front (`ReelSystemBars`) — a screen
 * pushed over it (a creator's profile) keeps the reel mounted underneath and
 * brings its own.
 */
export default function ImmersivePreviewViewerScreen() {
  // Out of a tile by UIKit's zoom, Back and sound come in once it has
  // crossfaded to the reel; held here, so the loading shell and the reel that
  // replaces it share the moment, and read by those controls alone, so the reel
  // is not drawn again as they come and go (lib/viewer-top-controls.ts).
  const followsZoom = Boolean(useAppleZoomSourceId());
  const [topControls] = useState(() => createViewerTopControls(!followsZoom));
  // Whether the reel's close has set off, told by its zoom stage and read by
  // the system bars alone (lib/reel-closing.ts).
  const [closing] = useState(createReelClosing);
  return (
    <ThemeScope scheme="dark">
      <ReelSystemBars closing={closing} />
      <ViewerTopControlsContext.Provider value={topControls}>
        {followsZoom ? <AppleZoomTopControlsCue onShownChange={topControls.setShown} /> : null}
        <ImmersivePreviewViewer closing={closing} />
      </ViewerTopControlsContext.Provider>
    </ThemeScope>
  );
}

/**
 * The reel's say over the system bars: light status-bar icons, and on Android
 * a dark navigation bar, while it is the thing in front. Not under a screen
 * pushed over it, which brings its own, nor once its close has set off: an
 * Android close keeps the reel's route until it has landed, and with focus
 * alone the white icons stood over the light grid for ~300 ms (review of
 * #947). A clip's close and a picture's alike.
 */
function ReelSystemBars({ closing }: { closing: ReelClosing }) {
  const isFocused = useIsFocused();
  const closed = useReelClosing(closing);
  const inFront = isFocused && !closed;
  useNavigationBarSurface(inFront ? 'dark' : null);
  return inFront ? <StatusBar style="light" /> : null;
}

/**
 * Takes this reel's own route away, for its zoom's exits (lib/reel-leave.ts):
 * back the usual way while it is in front, and by its key from under a screen
 * pushed while it closed.
 */
function useLeaveReel() {
  const navigation = useNavigation();
  const routeKey = useRoute().key;
  return useCallback(() => {
    const leaveBy = reelLeaveFor(navigation.getState?.(), routeKey);
    if (leaveBy.kind === 'back') leaveViewer();
    else if (leaveBy.kind === 'dispatch') navigation.dispatch(leaveBy.action);
  }, [navigation, routeKey]);
}

/**
 * A Remix tap's way to a creator already remixing the post shown, somewhere under this
 * reel (`remixCreatorBelowReel`): the remix row opened the post from there. Answers
 * whether it took the tap.
 */
function useRemixCreatorBelowReel(dismissReel: () => void) {
  const navigation = useNavigation();
  const routeKey = useRoute().key;
  return (item: ImmersivePreviewItem, { afterUnlock }: { afterUnlock: boolean }) => {
    const state = navigation.getState?.() as RemixStackState | undefined;
    const creator = remixCreatorBelowReel(state, routeKey, { postId: item.showcasePostId, generationId: item.generationId });
    if (!state || !creator) return false;
    if (afterUnlock) {
      // It could not read the recipe before this unlock: a new creator reads it in its place.
      navigation.dispatch(removeRemixCreator(state, creator));
      return false;
    }
    // Right under the reel, the way Back goes; under other screens, back past them all.
    if (creator.depth === 1) dismissReel();
    else navigation.dispatch(popToRemixCreator(state, routeKey, creator));
    return true;
  };
}

function ImmersivePreviewViewer({ closing }: { closing: ReelClosing }) {
  const theme = useAppTheme();
  const params = useLocalSearchParams<ViewerParams>();
  const source = normalizeViewerSource(params.source);
  const mediaOnly = normalizeParam(params.mediaOnly) === '1';
  const initialId = normalizeParam(params.initialId);
  const [openingPreview] = useState(() => peekOpeningPreview(initialId, Date.now()));
  // The post as the tapped tile listed it: the shell below draws its rail and
  // caption from this while the window's first load runs (`ViewerShell`).
  const [openingPost] = useState(() => peekOpeningPost(initialId, Date.now()));
  // iOS 18: pushed out of a tile by UIKit's zoom (lib/apple-zoom.ts), which the pop reverses.
  const nativeZoomSourceId = useAppleZoomSourceId();
  // Black behind the navigator while this reel shows or a pop reveals it (lib/reel-backdrop.ts).
  useReelBackdrop();
  const creatorUsername = normalizeParam(params.creatorUsername) || null;
  const laneParam = normalizeParam(params.lane) || null;
  const lane = useMemo(() => readViewerLane(source, laneParam), [laneParam, source]);
  const routeFeedSessionId = normalizeParam(params.feedSessionId) || null;
  const routeAlgorithmVersion = normalizeParam(params.algorithmVersion) || null;
  const requestedCommentsPostId = normalizeParam(params.comments) || null;
  const initialPage = normalizeParam(params.initialPage) === 'details' ? 'details' : undefined;
  // The section the Details page of the opened post leads with, kept from the
  // first render: sign-in comes back here through `dismissTo`, which replaces
  // this route's params with the return path's, and the page would reorder
  // under the reader — the resources card they signed in from moving down.
  const [openedSection] = useState(() => {
    const section = initialPage ? readPostDetailsSection(normalizeParam(params.initialSection)) : undefined;
    return section ? { itemId: initialId, section } : null;
  });
  const requestedReplyToId = normalizeParam(params.replyTo) || null;
  // `user` is the registered account (saves, follows, owner actions). The feed
  // lanes are keyed by `identityUserId`, a guest's included, as Home and Explore
  // key theirs: the reel reads and edits the grid's own pages.
  const { api, user, identityUserId } = useAuth();
  const queryClient = useQueryClient();
  const isFocused = useIsFocused();
  const [playbackHandoff] = useState(createViewerPlaybackHandoff);
  const leaving = useScreenLeaving();
  const reducedMotion = useReducedMotion();
  const { width, height } = useWindowDimensions();
  // On an expanded window a post's details stand in a panel beside the reel
  // (lib/reel-panel-layout.ts): the reel, and the zoom into and out of it, take
  // the rest, and its slides have no details page to swipe to.
  // The panel takes the window's right inset, where it stands (W8: the iPhone
  // Duo's 84pt column); the reel's pane keeps its chrome clear of the rest
  // (`useReelStageSides`).
  const windowSides = useSideInsets();
  const detailsPanel = reelPanelLayout({ width, height }, windowSides.right);
  const reelWidth = detailsPanel?.reelWidth ?? width;
  const reelScreen = useMemo(() => ({ width: reelWidth, height }), [height, reelWidth]);
  const detailsPage = !detailsPanel;
  const stageSides = useMemo(() => reelStageSides(windowSides, !detailsPage), [detailsPage, windowSides]);
  const insets = useSafeAreaInsets();
  const topInset = resolvedTopInset(insets.top);
  const bottomInset = resolvedBottomInset(insets.bottom);
  // iOS: the navigation bar's own Back, which UIKit pops at once. Only with a
  // screen to go back to: a reel opened first (a link) keeps its own Back,
  // which replaces it with Explore. Only with Liquid Glass too: before iOS 26
  // the bar draws a bare chevron, where ours draws a disc that reads over any
  // picture.
  //
  // Asked of the hook, which reads the navigation state this render is drawn
  // from. `router.canGoBack()` asks the navigation container's ref, and during
  // the reel's first render that still answers for the state before the push:
  // false until some other navigation had happened in the session, so the
  // first post opened after a launch, from Home, kept the reel's own Back and
  // its slower JS pop (measured on the simulator, 2026-12-09: 86 to 114 ms
  // from the press to the zoom's start, against the bar's 15 to 43 ms on an
  // iPhone 16e, `lib/viewer-native-back.ts`), and every later one had the bar's.
  const canGoBack = useCanGoBack();
  const [nativeBack] = useState(() => Platform.OS === 'ios' && isLiquidGlassAvailable() && canGoBack);
  // The states drawn instead of the reel keep their own Back and Mute: the bar
  // the loaded reel set up stays until it is told to go.
  const shellHidesBar = nativeBack ? <Stack.Screen options={{ headerShown: false }} /> : null;
  useEffect(() => {
    void hydrateViewerAudioMuted();
  }, []);
  const listRef = useRef<FlatList<ImmersivePreviewItem>>(null);
  const [savedPosition, setSavedPosition] = useState<ViewerPosition | null>(null);
  const [initialPositionReady, setInitialPositionReady] = useState(false);
  // The slide under the finger. Only it is ever driven from up here — back
  // and the ⋮ sheet act on what the reader is looking at, never on a neighbour
  // the list keeps mounted off-screen.
  const activeSlideRef = useRef<ImmersiveSlideHandle | null>(null);
  // The page whose video was last handed playback by the scroll handlers.
  // Tracks activeIndex, but leads it during a fling (see onScroll below). The
  // top controls follow it too (lib/reel-chrome-page.ts), so it is held where
  // they can hear it change without the reel being drawn again.
  const [handoffPage] = useState(createReelHandoffPage);
  const [actionsOpenItemId, setActionsOpenItemId] = useState<string | null>(null);
  const [commentsOpenItemId, setCommentsOpenItemId] = useState<string | null>(null);
  const [commentsReplyToId, setCommentsReplyToId] = useState<string | null>(null);
  const [unlockRemixOpenItemId, setUnlockRemixOpenItemId] = useState<string | null>(null);
  // The price a press on a remix link has just read, for the sheet it opens on that post.
  const [remixLinkPrice, setRemixLinkPrice] = useState<{ itemId: string; priceUsdCents: number | null } | null>(null);
  // Remixing is two round trips — this endpoint, then the restore on the
  // create screen — and the tap has to look like it landed for both.
  const [remixingItemId, setRemixingItemId] = useState<string | null>(null);
  const [ownerActionPending, setOwnerActionPending] = useState<string | null>(null);
  // The Undo offered after Not interested or Hide; one at a time (`dismissRecommendation`).
  const [undoNotice, setUndoNotice] = useState<FeedUndoNoticeModel | null>(null);
  const [isHorizontalScrolling, setIsHorizontalScrolling] = useState(false);
  // How far the slide on screen has slid its chrome towards Details (ImmersiveSlide).
  const [activeChromeShift, setActiveChromeShift] = useState<Animated.AnimatedInterpolation<number> | null>(null);
  // The post whose swipe has left its media page for Details, if any: the
  // navigation bar's Back and Mute go as it starts, as the rest of the chrome
  // slides away with the media, rather than standing over Details' header
  // until the page settles.
  const [leavingMediaItemId, setLeavingMediaItemId] = useState<string | null>(null);
  const qualifiedImpressionsRef = useRef(new Set<string>());
  const skipInitialRankedFeedRefreshRef = useRef(Boolean(routeFeedSessionId));
  const restoredCommentContextRef = useRef<string | null>(null);

  const profileQuery = useQuery({
    queryKey: ['profile', user?.id],
    enabled: Boolean(user),
    initialData: () => readCachedProfile(queryClient, user?.id),
    queryFn: api.getProfile,
    staleTime: 1000 * 60 * 5,
  });

  const sourceQueryKey = useMemo(
    () => ['immersive-preview-source', source, user?.id ?? 'guest', initialId, creatorUsername ?? '', routeFeedSessionId ?? '', mediaOnly, laneParam ?? ''] as const,
    [creatorUsername, initialId, laneParam, mediaOnly, routeFeedSessionId, source, user?.id]
  );
  const viewerFeedQueryKey = useMemo(
    () => createShowcaseFeedViewerQueryKey(identityUserId),
    [identityUserId]
  );

  const ownerInfo = useMemo(() => ({
    creatorLabel: user ? getProfileHandle(profileQuery.data, user.email) : '@creator',
    creatorAvatar: profileQuery.data?.avatarUrl ?? null,
    creatorId: user?.id ?? null,
  }), [profileQuery.data, user]);

  // Owned libraries read the Profile grid's own pages, so a reel opened from a
  // card holds the grid's items in the grid's order and pages on through its
  // cursor (audit C3, C8). A reel opened from an Explore or Home tile does the
  // same with the lane it was tapped in (audit 03-2, 03-4), and one opened on
  // a creator's page with that page's grid (audit 02-6). Every other source,
  // a link or a notification among them, loads its own window below.
  const libraryBacked = isProfileLibrarySource(source);
  const library = useProfileLibrarySource({
    api,
    userId: user?.id,
    source,
    initialId,
    owner: ownerInfo,
    enabled: libraryBacked,
  });
  const laneBacked = !libraryBacked && Boolean(lane);
  const laneSource = useShowcaseLaneSource({
    api,
    userId: identityUserId,
    lane,
    initialId,
    mediaOnly,
    enabled: laneBacked,
  });
  const creatorBacked = source === 'creator-profile' && Boolean(creatorUsername);
  const creatorReel = useCreatorReelSource({
    api,
    username: creatorUsername,
    initialId,
    viewerUserId: user?.id ?? null,
    mediaOnly,
    enabled: creatorBacked,
  });
  const grid = libraryBacked ? library : laneBacked ? laneSource : creatorBacked ? creatorReel : null;
  const gridBacked = Boolean(grid);

  // A For you reel opened on one post with no grid under it: a shared link, a
  // push or a deep link (through the post page), or a recipe from search. It
  // draws the post from the read that found it (the post page's, through the
  // snapshot below) and asks for the For you page it swipes on into only once
  // the reader's first swipe comes to rest (`loadShowcaseReelNeighbours` says why).
  // Decided by what the reel holds, not by the route alone: the same route can
  // open on a whole list (`isLinkedPostAlone`), which is read and drawn as before.
  const linkRoute = source === 'showcase-feed' && !gridBacked && !routeFeedSessionId;
  const neighbours = useMutation({
    mutationFn: async ({ selected, key }: { selected: ShowcaseFeedItem; key: typeof sourceQueryKey }) => {
      const data = await loadShowcaseReelNeighbours({ api, selected, mediaOnly });
      // A read of the post alone still on its way would land over the page.
      await queryClient.cancelQueries({ queryKey: key, exact: true });
      queryClient.setQueryData<ImmersiveSourceData>(key, data);
    },
  });

  // The neighbours read belongs to the reel's source as it was asked: another
  // one (a guest who signs in here) starts with the post alone again, its
  // page read only at its own first swipe, and the read is let go.
  const sourceKeyHash = hashKey(sourceQueryKey);
  const neighboursStatus = neighbours.variables && hashKey(neighbours.variables.key) === sourceKeyHash
    ? neighbours.status
    : 'idle';
  const resetNeighbours = neighbours.reset;
  useEffect(() => {
    resetNeighbours();
  }, [resetNeighbours, sourceKeyHash]);

  const loaderQuery = useQuery({
    queryKey: sourceQueryKey,
    enabled: Boolean(source) && !gridBacked,
    // Cached data opens the viewer at once and keeps the age of the caches it
    // came from, so an hour-old snapshot refetches straight away instead of
    // passing for fresh (audit C4).
    initialData: () => (gridBacked
      ? undefined
      : readCachedImmersiveSourceSnapshot(queryClient, source, user?.id, initialId, routeFeedSessionId, identityUserId)?.data),
    initialDataUpdatedAt: () => (gridBacked
      ? undefined
      : readCachedImmersiveSourceSnapshot(queryClient, source, user?.id, initialId, routeFeedSessionId, identityUserId)?.updatedAt),
    queryFn: async () => {
      const data = await loadImmersiveSourceData({
        api,
        source,
        initialId,
        mediaOnly,
        withNeighbours: !linkRoute || neighboursStatus === 'success' || !isLinkedPostAlone(queryClient.getQueryData(sourceQueryKey)),
      });
      // A For you refetch is a new ranked page: the posts the reel holds stay
      // where they are (`keepReelPagePosts`), read as the answer lands.
      return source === 'showcase-feed'
        ? keepReelPagePosts(queryClient.getQueryData<ImmersiveSourceData>(sourceQueryKey), data, initialId)
        : data;
    },
    staleTime: 1000 * 45,
  });
  // The post a link opened, once it is in hand and alone, or with the page
  // this reel read around it: what its neighbours are asked around.
  const linkedPost = linkRoute && (neighboursStatus !== 'idle' || isLinkedPostAlone(loaderQuery.data))
    ? loaderQuery.data?.showcaseItems?.find((item) => item.id === initialId) ?? null
    : null;
  // Once the reader's first swipe has come to rest, on the page under the
  // post or back on it. Not as the swipe starts: a request then, or its
  // answer, landing while the list was still moving cost Android its snap,
  // and the first swipe sprang back to the post instead of reaching the page
  // below (Pixel_9a, 2026-11-24).
  const askForNeighbours = () => {
    if (!linkedPost || neighboursStatus !== 'idle' || neighbours.isPending) return;
    neighbours.mutate({ selected: linkedPost, key: sourceQueryKey });
  };
  const retryNeighbours = () => {
    if (!linkedPost || neighboursStatus !== 'error') return;
    neighbours.mutate({ selected: linkedPost, key: sourceQueryKey });
  };

  // Linked-post details for the creations a loader window holds. Enrichment
  // only: when it fails the creations still show (audit C5).
  const postEnrichmentQuery = useInfiniteQuery({
    ...profileOwnerPostsQueryOptions(api, user?.id),
    enabled: Boolean(user) && !libraryBacked && isGenerationSource(source),
  });
  const enrichmentPosts = useMemo(
    () => flattenProfileOwnerPostPages(postEnrichmentQuery.data?.pages),
    [postEnrichmentQuery.data]
  );

  const sourceQuery = grid
    ? {
      data: undefined as ImmersiveSourceData | undefined,
      isLoading: grid.isLoading || grid.selection === 'loading',
      isError: grid.isError || grid.selection === 'error',
      isFetching: grid.isFetching,
      refetch: grid.selection === 'error' && !grid.isError ? grid.retrySelection : grid.refetch,
    }
    : loaderQuery;

  const refetchLoader = loaderQuery.refetch;
  useEffect(() => {
    if (!isFocused || gridBacked) return;
    if (source === 'showcase-feed' && skipInitialRankedFeedRefreshRef.current) {
      skipInitialRankedFeedRefreshRef.current = false;
      return;
    }
    // Only data that has gone stale: a viewer returned to with fresh data does
    // not ask again, and a first load already under way is not restarted (C4).
    const state = queryClient.getQueryState(sourceQueryKey);
    if (!state || state.status === 'pending' || state.fetchStatus === 'fetching') return;
    if (!state.isInvalidated && Date.now() - state.dataUpdatedAt < 1000 * 45) return;
    void refetchLoader?.();
  }, [gridBacked, isFocused, queryClient, refetchLoader, source, sourceQueryKey]);

  // A warm library or lane is not proof that the requested item exists. Keep
  // unrelated pages out of the renderer and position/playback effects until
  // selection resolves. After landing, the reader's own position owns the reel.
  const awaitingGridSelection = Boolean(grid) && !initialPositionReady
    && grid?.selection !== 'none' && grid?.selection !== 'found';
  // The hooks keep their item arrays stable; the objects around them are new
  // on every render, and a memo keyed on those would rebuild every render.
  const gridItems = grid?.items ?? null;
  const sourceItems = useMemo(() => {
    if (gridItems) return awaitingGridSelection ? [] : gridItems;
    const data = isGenerationSource(source) && loaderQuery.data
      ? { ...loaderQuery.data, ownerPosts: enrichmentPosts }
      : loaderQuery.data;
    const builtItems = buildViewerItems(source, data, ownerInfo, initialId)
      .filter((item) => !mediaOnly || Boolean(item.mediaItems.length || item.mediaUrl));
    if (user || source !== 'showcase-feed') return builtItems;

    const visiblePostIds = new Set(
      filterAnonymousSessionShowcaseFeedItems(loaderQuery.data?.showcaseItems ?? [])
        .map((item) => item.id)
    );
    return builtItems.filter((item) => (
      !item.showcasePostId || visiblePostIds.has(item.showcasePostId)
    ));
  }, [awaitingGridSelection, enrichmentPosts, gridItems, initialId, loaderQuery.data, mediaOnly, ownerInfo, source, user]);
  // A stale grid snapshot can refresh as UIKit is still opening the viewer.
  // Keep its row order for this opening: moving the playing cell to the new
  // ranking briefly exposes another post at the old native scroll offset.
  // Reconcile before commit, rather than letting an effect paint stale data.
  // A lane's refresh is a new session that leaves out the posts already seen,
  // so those stay; the reel takes out what the reader removes (`removeFromReel`).
  const [sessionItems, setSessionItems] = useState({ key: sourceQueryKey, input: sourceItems, ordered: sourceItems });
  if (sessionItems.input !== sourceItems || sessionItems.key !== sourceQueryKey) {
    setSessionItems({
      key: sourceQueryKey,
      input: sourceItems,
      ordered: sessionItems.key === sourceQueryKey
        ? reconcileViewerSessionItems(sessionItems.ordered, sourceItems, { keepMissing: laneBacked })
        : sourceItems,
    });
  }
  // Notes near each other in a lane share one page, as a row of cards
  // (lib/reel-note-sets.ts). The page is held in this list by the note in front,
  // carrying its set: every index below stays one page, one item, and the
  // reel's current post on that page is the card the reader is looking at, so
  // its impression, save and comments are that note's own. Owned libraries are
  // left alone: a text creation there is a slide of its own.
  const clubsNotes = source === 'showcase-feed' || source === 'creator-profile';
  const [frontNoteIds, setFrontNoteIds] = useState<Record<string, string>>({});
  // The sets the reader has reached: closed to newcomers, so a note from the
  // lane's next page gets a page ahead, not a card behind.
  const [closedNoteGroups, setClosedNoteGroups] = useState<ReadonlyMap<string, string>>(() => new Map());
  const currentItemId = savedPosition?.itemId ?? null;
  const items = useMemo(() => {
    const ordered = sessionItems.ordered;
    if (!clubsNotes) return ordered;
    const list = buildReelList(ordered, {
      isNote: isReelNote,
      anchorId: initialId,
      // A recipe opened from search lands on its post's Details page, which a
      // row of cards does not have: that note keeps a slide of its own.
      soloId: initialPage === 'details' ? initialId : null,
      closedGroups: closedNoteGroups,
      currentId: currentItemId,
      frontNoteIds,
    });
    return list.some((entry) => entry.noteSet) ? list : ordered;
  }, [closedNoteGroups, clubsNotes, currentItemId, frontNoteIds, initialId, initialPage, sessionItems.ordered]);
  // The item the route named did not load: deleted, archived elsewhere, or no
  // longer the reader's. Shown as that, never replaced by the first item (C1).
  const selectionMissing = grid
    ? grid.selection === 'missing'
    : loaderQuery.data !== undefined && isImmersiveSelectionMissing(items, initialId);
  const openCreatorProfile = useCallback((item: ImmersivePreviewItem) => {
    if (!item.creatorUsername) return;
    router.push(`/creators/${encodeURIComponent(item.creatorUsername)}` as never);
  }, []);
  const initialIndex = useMemo(() => getImmersiveInitialIndex(items, initialId), [items, initialId]);
  // UIKit's zoom shows the reel live from its first frame (lib/apple-zoom.ts),
  // so the list has to start on the tapped post natively rather than jump
  // there after mounting: VirtualizedList scrolls to `initialScrollIndex` only
  // once the content has been laid out, and that jump read as the reel
  // scrolling into place, with the frame before it showing whatever post sat at
  // offset 0. A `contentOffset` is applied as the scroll view is created, and
  // makes VirtualizedList skip its late scroll. Latched on the render the list
  // first mounts with, so a later reorder of the feed cannot re-apply it under
  // a reader who has moved on.
  const [initialContentOffset, setInitialContentOffset] = useState<{ x: number; y: number } | null>(null);
  if (initialContentOffset === null && items.length > 0) {
    setInitialContentOffset({ x: 0, y: initialIndex * height });
  }
  const position = useMemo(() => {
    const resolved = resolveViewerPosition(items, savedPosition, initialId, detailsPage ? initialPage : undefined);
    // Beside the panel a slide has no details page: a place kept on one (the
    // reader turned a tablet with Details open) is its media page, and comes
    // back as Details when the panel goes.
    return resolved && !detailsPage && resolved.pageKey === 'details'
      ? { ...resolved, pageKey: resolved.mediaPageKey }
      : resolved;
  }, [detailsPage, items, savedPosition, initialId, initialPage]);
  const activeIndex = Math.max(0, items.findIndex((item) => item.id === position?.itemId));
  useEffect(() => {
    if (!clubsNotes) return;
    // The same map comes back when nothing new was reached, and React keeps the state.
    setClosedNoteGroups((current) => closeReachedNoteSets(current, items, activeIndex));
  }, [activeIndex, clubsNotes, items]);
  // ExoPlayer creation can block Android's handoff commit for hundreds of ms.
  // First activate the already-prepared player; refresh the neighbouring player
  // range in a lower-priority render. iOS keeps its existing preparation timing.
  const deferredVideoIndex = useDeferredValue(activeIndex);
  const preparedVideoIndex = Platform.OS === 'android' ? deferredVideoIndex : activeIndex;
  const detailsPageOpenItemId = detailsPage && isDetailsPageCovering(items[activeIndex], position) ? position?.itemId ?? null : null;
  const setActiveIndex = useCallback((next: number | ((current: number) => number)) => {
    setSavedPosition((saved) => {
      const current = resolveViewerPosition(items, saved, initialId, initialPage);
      const index = Math.max(0, items.findIndex((item) => item.id === current?.itemId));
      const target = items[typeof next === 'function' ? next(index) : next];
      return target ? settleViewerItem(current, target) : current;
    });
  }, [items, initialId, initialPage]);
  // A sideways swipe on a page of notes: the card that landed becomes the page's
  // item and the reel's current post, in one commit, so the position never
  // names a note the list no longer holds.
  const showFrontNote = useCallback((setKey: string, note: ImmersivePreviewItem) => {
    setFrontNoteIds((current) => (current[setKey] === note.id ? current : { ...current, [setKey]: note.id }));
    setSavedPosition((saved) => settleViewerItem(saved, note));
  }, []);
  const changePage = useCallback((itemId: string, pageKey: string) => {
    setSavedPosition((saved) => {
      const current = resolveViewerPosition(items, saved, initialId, initialPage);
      return current ? changeViewerPage(current, itemId, pageKey) : current;
    });
  }, [items, initialId, initialPage]);
  // Returning from a pushed screen may refresh/reorder the feed. Follow the
  // post's identity, including its Details page, rather than the old row index.
  // Where the native list already sits, so a page the reader just landed on
  // themselves is never re-scrolled — a second flick that starts inside the
  // same frame would otherwise be yanked back to the page they just left.
  const nativeRowRef = useRef<{ index: number; height: number } | null>(null);
  useEffect(() => {
    handoffPage.settle(activeIndex);
  }, [activeIndex, handoffPage]);
  useEffect(() => {
    if (!initialPositionReady) return;
    if (nativeRowRef.current?.index === activeIndex && nativeRowRef.current.height === height) return;
    const frame = requestAnimationFrame(() => {
      nativeRowRef.current = { index: activeIndex, height };
      listRef.current?.scrollToOffset({ offset: height * activeIndex, animated: false });
    });
    return () => cancelAnimationFrame(frame);
  }, [activeIndex, height, initialPositionReady]);

  // A lane, or a creator's grid, pages on from the reel's end and closes with
  // a slide of its own.
  const pagedGrid = laneBacked ? laneSource : creatorBacked ? creatorReel : null;
  // What stands after its last post, and whether the reader is on it: the
  // native page past the last post. No post is on screen there, so nothing
  // plays and no post's time is counted.
  // A reel a link opened has one of its own under the post until the
  // For you page it swipes on into has come.
  const endSlide = pagedGrid ? getReelEndSlideState({
    hasData: pagedGrid.hasData,
    itemCount: items.length,
    hasNextPage: pagedGrid.hasNextPage,
    isFetchNextPageError: pagedGrid.isFetchNextPageError,
    isFetchingNextPage: pagedGrid.isFetchingNextPage,
  }) : linkedPost ? linkReelEndSlideState({ status: neighboursStatus, itemCount: items.length }) : null;
  const [endSlidePage, setEndSlidePage] = useState<number | null>(null);
  const onEndSlide = endSlide !== null && endSlidePage !== null && endSlidePage >= items.length;
  // Posts that arrive while the reader is on that slide (a page retried from
  // it) take its place on screen: the first of them is the post they are on.
  useEffect(() => {
    if (endSlidePage === null || endSlidePage >= items.length) return;
    const landed = items[endSlidePage];
    setEndSlidePage(null);
    nativeRowRef.current = { index: endSlidePage, height };
    handoffPage.handTo(endSlidePage);
    playbackHandoff.handoff({ from: null, to: landed?.id });
    setActiveIndex(endSlidePage);
  }, [endSlidePage, handoffPage, height, items, playbackHandoff, setActiveIndex]);

  const overlayOpenItemId = getImmersiveVideoBlockerId({
    actionsOpenItemId,
    // The thread beside the reel covers nothing: the video plays on.
    commentsOpenItemId: detailsPanel ? null : commentsOpenItemId,
    detailsPageOpenItemId,
    unlockRemixOpenItemId,
  });
  const activeVideoId = isFocused && !onEndSlide
    ? selectActiveImmersiveVideoId(items, activeIndex, overlayOpenItemId)
    : null;
  const handoffAutoplayAllowed = isFocused && !reducedMotion && !overlayOpenItemId && !onEndSlide;
  useLayoutEffect(() => {
    playbackHandoff.setAutoplayAllowed(handoffAutoplayAllowed);
    return () => playbackHandoff.setAutoplayAllowed(false);
  }, [handoffAutoplayAllowed, playbackHandoff]);
  const activeItem = items[activeIndex];
  const detailsOpenForActive = Boolean(activeItem) && detailsPageOpenItemId === activeItem.id;
  // The shape of the picture on screen, so a reel growing out of a tile — or
  // shrinking back into one — lines up with the media rather than beside it;
  // and the picture itself, for a close that has to shrink a copy of it.
  const activeMedia = useMemo(() => {
    if (!activeItem) return { aspectRatio: null, picture: null, playbackUrl: null, cover: false };
    const pages = buildImmersiveSlidePages(activeItem);
    const page = pages.find((candidate) => slidePageKey(candidate) === position?.mediaPageKey) ?? pages[0];
    if (page?.type !== 'media') return { aspectRatio: null, picture: null, playbackUrl: null, cover: false };
    return {
      aspectRatio: mediaItemAspectRatio(page.mediaItem),
      picture: showcaseViewerMediaPicture(page.mediaItem),
      playbackUrl: page.mediaItem.mediaKind === 'video' ? getShowcasePlaybackUrl(page.mediaItem) : null,
      // The post's first media, which is what its tile shows.
      cover: page === pages.find((candidate) => candidate.type === 'media'),
    };
  }, [activeItem, position?.mediaPageKey]);
  // The zoom's close lands in the tile the reader tapped, whatever post they
  // have moved to since, as Instagram's does (`zoomCloseItemId`), or in the
  // tile of the post on screen once the tapped post has left the reel (a hide
  // or a block made from it).
  const [zoomOriginItemId] = useState(() => parseAppleZoomSourceId(nativeZoomSourceId)?.itemId ?? null);
  const zoomOriginInReel = Boolean(zoomOriginItemId) && items.some((item) => item.id === zoomOriginItemId);
  const zoomCloseId = zoomCloseItemId(zoomOriginItemId, activeItem?.id ?? null, zoomOriginInReel);
  // That tile holds its own picture for the close to land on
  // (components/apple-zoom.ios.tsx): on its own post while the reel shows the
  // same still picture, and on any other post for as long as the reel is
  // there, so UIKit crossfades the page into the tapped tile's picture all the
  // way down, as Instagram's page crossfades into its card. With nothing held,
  // the page faded out at about two-thirds of its size (lib/apple-zoom-surface.ts).
  const onCloseTilesPost = zoomCloseId === (activeItem?.id ?? null);
  const pictureReturns = !reducedMotion && Boolean(zoomCloseId) && (onCloseTilesPost
    ? !onEndSlide && activeMedia.cover && Boolean(activeMedia.picture) && !activeMedia.playbackUrl
    : true);
  useAppleZoomRetarget(zoomCloseId, pictureReturns);
  // The surface of the tile the reel came out of, and whether a finger is on
  // the reel: what tells when a close has landed (`AppleZoomReturnLandingCue`).
  const zoomSurfaceId = parseAppleZoomSourceId(nativeZoomSourceId)?.surfaceId ?? null;
  const [reelTouches] = useState(createReelTouches);
  // iOS: a still picture out of a tile closes by flying home alone
  // (components/media-zoom.tsx), which the reel has to start before the pop, so
  // it keeps the reel's own Back: the bar's pops before the app hears of it,
  // under UIKit's zoom. A bar button of the app's own in its place took the
  // back swipe away with the system Back (simulator, 2026-11-07); hidden, the
  // bar leaves the swipe as it was. Off on iOS since 2026-11-08
  // (`IOS_BACK_FLIES_PICTURE`): every post has the bar's own Back, and UIKit's
  // zoom shrinks the page into the tile, as Instagram's Back does.
  const flownBack = IOS_BACK_FLIES_PICTURE && Boolean(nativeZoomSourceId) && !onEndSlide && closesPictureAlone({
    picture: activeMedia.picture,
    videoUrl: activeMedia.playbackUrl,
    reducedMotion,
    fromTile: true,
  });
  const barBack = reelUsesNativeBar({ nativeBack, flownBack, besidePanel: Boolean(detailsPanel) });
  const leaveReel = useLeaveReel();
  const zoom = useMediaZoomStage({
    screen: reelScreen,
    besidePanel: Boolean(detailsPanel),
    initialItemId: initialId,
    activeItemId: activeItem?.id ?? null,
    aspectRatio: activeMedia.aspectRatio,
    // Nothing to fly from the end slide, which shows no media: its close
    // shrinks the window (Android) or is UIKit's zoom (iOS), as it was.
    activePicture: onEndSlide ? null : activeMedia.picture,
    // What a close shrinks: this post, rail and caption included.
    activePost: activeItem ?? null,
    reducedMotion,
    ready: items.length > 0 && initialPositionReady,
    expectsNeighbours: items.length > 1,
    // A close into the tile this video came from hands the tile its player back.
    activeVideoUrl: activeMedia.playbackUrl,
    playerFor: playbackHandoff.playerFor,
    // The system bars are the screen beneath's from the moment a close sets off.
    onCloseStart: closing.setClosing,
    // By the reel's own route: a screen can be pushed while a close lands.
    onExit: leaveReel,
  });
  // Remix from a reel the remix row opened goes back to that creator, by the reel's own Back.
  const backToRemixCreator = useRemixCreatorBelowReel(zoom.dismiss);
  // iOS: the reel keeps its black behind its media, and UIKit's zoom grows and
  // shrinks that page, black, buttons and all, as Instagram's does (filmed on
  // the owner's iPhone 16e beside ours, 2026-11-08), over a page left lit, into
  // and out of the tile's shape
  // (`useAppleZoomRetarget`). With nothing black behind its media, as the reel
  // was from 2026-11-07, its page showed UIKit's own ground in the bands round
  // a picture that does not fill the screen: white in the light scheme, a
  // black slab in the dark one. On a reel UIKit's zoom opened, that black is
  // the stage's screen-wide ground alone, with the slides clear over it, so
  // that it can come in behind the picture as the zoom grows the reel
  // (`AppleZoomOpenGround`): drawn by the slides too, it came up with them,
  // solid round a picture still the tile's size (2026-12-09). It is whole
  // from the end of the push, so the closes shrink the same black page.
  const groundClear = Platform.OS === 'ios'
    ? zoom.nativeZoom
    // Android shrinks the reel itself (components/media-zoom.tsx), window and
    // all, in about three frames: too fast for a re-render to clear it as the
    // shrink begins (filmed on the Pixel 9a emulator). So it is always clear
    // there: the stage's own ground is the reel's black at rest, and it fades
    // as a shrink runs, inside the window and out of it alike.
    : true;
  const ground = groundClear ? 'transparent' : REEL_GROUND;
  // A zoom into the reel lands in steps, each a frame or two of the UI thread
  // rather than one long hold — traced on an S24, doing it all at once held one
  // 59 ms frame, two frames of a video still playing in the landed picture: the
  // slide's own rail and caption as it lands (`useMediaZoomLanded`), the
  // neighbouring slides once those are drawn, and the neighbours' players a
  // moment after the reel is uncovered. By then its own video is playing, and a
  // player's view created during playback costs a display frame, not a video one.
  const neighbourSlidesAllowed = zoom.landed && zoom.chromeDrawn;
  const [neighbourPlayersAllowed, setNeighbourPlayersAllowed] = useState(zoom.opened);
  useEffect(() => {
    if (neighbourPlayersAllowed || !zoom.opened) return undefined;
    const timer = setTimeout(() => setNeighbourPlayersAllowed(true), NEIGHBOUR_PLAYERS_DELAY_MS);
    return () => clearTimeout(timer);
  }, [neighbourPlayersAllowed, zoom.opened]);
  // What each slide beside the one in view has built (lib/reel-slide-build.ts).
  // A slide entering the window mid-swipe mounts as a shell, its media page
  // alone; its chrome and then its details page are added one step at a time
  // while the reel rests, so no swipe builds a whole slide as it moves. Android
  // only: iOS draws every slide whole and records nothing.
  const slidesStaged = reelSlidesStaged(Platform.OS);
  const [slideBuilds, setSlideBuilds] = useState<ReelSlideBuilds>(() => new Map());
  const activeItemId = activeItem?.id ?? null;
  const nextSlideId = items[activeIndex + 1] && !items[activeIndex + 1].noteSet ? items[activeIndex + 1].id : null;
  const previousSlideId = items[activeIndex - 1] && !items[activeIndex - 1].noteSet ? items[activeIndex - 1].id : null;
  const slideNeighbourIds = useMemo(
    () => [nextSlideId, previousSlideId].filter((itemId): itemId is string => Boolean(itemId)),
    [nextSlideId, previousSlideId],
  );
  // What the slides draw: the one in view whole and, until a tile's zoom has
  // uncovered the reel, its neighbours whole too, built under the landed
  // picture as they always were. Recorded, so a slide keeps what it drew.
  // Under a clip the tile was already playing nothing is built unseen (it
  // plays on in the landed picture, and stood still for 80 ms on the S24 as
  // the reel was built under it): the neighbours, most of that work, land as
  // shells and are built by the steps at rest below, once the reel has opened.
  // Read once, as the reel is first drawn: a loan can end before the reel has
  // opened (a hand-off that failed), a neighbour drawn whole in that render is
  // never made a shell again, and the landing would do the work after all.
  const [underPlayingClip] = useState(() => mediaZoomLentVideoFor(zoom.lentVideo, activeMedia.playbackUrl) !== null);
  const builds = slidesStaged
    ? reelSlideBuildsDrawn({ builds: slideBuilds, activeItemId, neighbourIds: slideNeighbourIds, opened: zoom.opened, underPlayingClip })
    : slideBuilds;
  useEffect(() => {
    if (!slidesStaged) return;
    setSlideBuilds((current) => reelSlideBuildsDrawn({ builds: current, activeItemId, neighbourIds: slideNeighbourIds, opened: zoom.opened, underPlayingClip }));
  }, [activeItemId, slideNeighbourIds, slidesStaged, underPlayingClip, zoom.opened]);
  // Whether the reel and its sideways lists are still (lib/reel-slide-build.ts):
  // a finger on the reel or on a slide's pages or a page of notes, and their
  // momentum (a snap after the let-go, Back from Details) each hold the steps.
  // Android sends a momentum end once the last release has settled
  // (ReactScrollView's post-touch check). `reelRestTick` counts the rests that
  // left something to build, so each of those looks again.
  const [reelMotion] = useState(createReelMotion);
  const reelRestWorkRef = useRef(false);
  const [reelRestTick, setReelRestTick] = useState(0);
  const markReelRest = useCallback(() => {
    if (reelRestWorkRef.current) setReelRestTick((tick) => tick + 1);
  }, []);
  const onSidewaysScroll = useCallback((event: ReelScrollEvent) => {
    reelMotion.sideways(event);
    if (event === 'momentumEnded' && reelMotion.still()) markReelRest();
  }, [markReelRest, reelMotion]);
  // A slide that leaves the window forgets what it built, so it comes back a
  // shell: a quick back-and-forth brought one back whole mid-swipe from a
  // record the rest had not yet cleared (emulator, 2026-11-30).
  const forgetSlideBuild = useCallback((itemId: string) => {
    setSlideBuilds((current) => withoutReelSlideBuild(current, itemId));
  }, []);
  // A sideways swipe and a sheet on the move are motion too: nothing is built under them.
  const reelHeldStill = isHorizontalScrolling || Boolean(overlayOpenItemId);
  useEffect(() => {
    const rested = slidesStaged ? reelSlideRestBuilds({ builds, activeItemId, neighbourIds: slideNeighbourIds }) : builds;
    reelRestWorkRef.current = rested !== builds;
    // Nor under a screen pushed over the reel, nor once it is leaving.
    if (!slidesStaged || !zoom.opened || !neighbourSlidesAllowed || !isFocused || leaving || reelHeldStill) return undefined;
    if (!reelMotion.still() || rested === builds) return undefined;
    const timer = setTimeout(() => {
      // Nor once a close has set off: the window shrinks for ~200 ms (components/media-zoom.tsx).
      if (!reelMotion.still() || closing.isClosing()) return;
      setSlideBuilds((current) => reelSlideRestBuilds({ builds: current, activeItemId, neighbourIds: slideNeighbourIds }));
    }, REEL_SLIDE_BUILD_STEP_MS);
    return () => clearTimeout(timer);
  }, [activeItemId, builds, closing, isFocused, leaving, neighbourSlidesAllowed, reelHeldStill, reelMotion, reelRestTick, slideNeighbourIds, slidesStaged, zoom.opened]);
  // Posts that arrive while the reel moves (a lane's next page as the reader
  // swipes onto its closing slide, a linked post's For you page) can be swiped
  // in at once: they get their chrome now, as at a drag's start.
  useEffect(() => {
    if (!slidesStaged || !reelMotion.moving()) return;
    setSlideBuilds((current) => withReelSlidesBuilt(current, slideNeighbourIds, 'chrome'));
  }, [reelMotion, slideNeighbourIds, slidesStaged]);
  // Whom the reader follows, asked ahead for the posts either side of the one
  // on screen, so a slide lands with its Follow pill already right. A slide
  // asks for itself only once it is the one on screen (`useCreatorFollow`):
  // asked then, the pill on a creator the reader follows went blank for the
  // round trip, after reading "Follow" from the answer the slide did not have
  // (device audit, S24, 2026-11-27). One read a creator, kept five minutes and
  // shared by every slide of theirs; asked once the neighbours themselves are
  // drawn, never during a zoom into the reel.
  useEffect(() => {
    if (!user || !neighbourSlidesAllowed) return;
    for (const index of [activeIndex - 1, activeIndex + 1]) {
      const neighbour = items[index];
      // A page of notes draws no Follow pill.
      const target = neighbour && !neighbour.noteSet ? getReelFollowTarget(neighbour, user.id) : null;
      if (target) void prefetchCreatorFollowState(queryClient, api, target.creatorId);
    }
  }, [activeIndex, api, items, neighbourSlidesAllowed, queryClient, user]);
  // The source's refetch spinner waits for a fetch to have lasted a while
  // (`lib/viewer-refresh-indicator`), unless the reader asked for the refresh.
  const [manualRefreshes, setManualRefreshes] = useState(0);
  const refreshSpinnerDue = useViewerRefreshSpinner({ fetching: sourceQuery.isFetching, manualRefreshes });
  const showMediaForActive = useCallback(() => {
    // Android's back gesture takes the touch from the pages it began on, which then never say it ended.
    reelMotion.sidewaysTaken();
    activeSlideRef.current?.showMedia();
  }, [reelMotion]);
  // Back from the details page is back to the media, not out of the reel.
  // Gated on focus: the listener would otherwise outlive a push to a creator
  // profile or the sign-in screen and swallow their back key.
  useHardwareBack(isFocused && detailsOpenForActive, showMediaForActive);
  // Beside the details panel the thread is open in the panel, over no media:
  // Back is back to the details, not out of the reel, and only while the reel
  // has the screen (a profile pushed from the thread keeps its own back key).
  const panelThreadOpen = Boolean(detailsPanel) && Boolean(activeItem) && commentsOpenItemId === activeItem?.id;
  const closePanelThread = useCallback(() => {
    setCommentsReplyToId(null);
    setCommentsOpenItemId(null);
  }, []);
  useHardwareBack(isFocused && panelThreadOpen, closePanelThread);
  // Android's back key leaves the reel the way its own Back control does, so
  // the post shrinks into the tile it came from instead of being cut away. A
  // sheet, the details page or the panel's thread answers the key first and
  // keeps this switched off.
  useHardwareBack(
    isFocused && !detailsOpenForActive && !overlayOpenItemId && !panelThreadOpen,
    zoom.dismiss
  );
  const feedSessionId = (laneBacked ? laneSource.feedSessionId : sourceQuery.data?.feedSessionId) ?? routeFeedSessionId ?? null;
  const algorithmVersion = (laneBacked ? laneSource.algorithmVersion : sourceQuery.data?.algorithmVersion) ?? routeAlgorithmVersion ?? null;
  // Where sign-in brings a signed-out reader back to: this reel, on this post.
  const returnPathFor = (item: ImmersivePreviewItem) => immersiveViewerReturnPath({
    mediaOnly,
    source,
    initialId: item.id,
    feedSessionId,
    algorithmVersion,
    creatorUsername,
    lane: laneParam,
  });
  // A forced sign-in (the session ended elsewhere) brings the reel back on the
  // post the person is on. The route's `initialId` stays the post it opened on:
  // `setParams` would refetch the reel, `initialId` being in its source's key.
  // On that post the route's own params stand, and so they do until the reel
  // lands on it: behind the notice that it is missing (C1), the active post is
  // only the first the source sent.
  useScreenReturn(initialPositionReady && activeItem && activeItem.id !== initialId ? returnPathFor(activeItem) : null);
  // Read as each event is sent rather than captured: a new session gave
  // `submitViewerFeedEvent` a new identity, which restarted the attention
  // effect and filed a skip or a dwell for the post on screen (audit 03-2).
  const [feedEventContext] = useState(() => createFeedEventContext({ feedSessionId, algorithmVersion }));
  useEffect(() => {
    feedEventContext.write({ feedSessionId, algorithmVersion });
  }, [algorithmVersion, feedEventContext, feedSessionId]);
  const submitViewerFeedEvent = useCallback((
    item: ImmersivePreviewItem,
    eventType: ShowcaseFeedEventType,
    details: ShowcaseFeedEventDetails = {}
  ) => {
    if (!item.showcasePostId) return Promise.resolve();
    if (!canRecordShowcaseFeedEvent({
      postId: item.showcasePostId,
      recommendation: item.recommendation,
    }, eventType)) return Promise.resolve();
    const context = feedEventContext.read();
    const request = buildShowcaseFeedEventRequest({
      postId: item.showcasePostId,
      recommendation: item.recommendation,
    }, eventType, {
      feedSessionId: context.feedSessionId,
      algorithmVersion: item.recommendation?.algorithmVersion ?? context.algorithmVersion,
      sourceSurface: 'showcase-reel',
    }, details);
    return isBatchedShowcaseFeedEventType(eventType)
      ? enqueueShowcaseFeedEvent(request).then(() => undefined)
      : api.recordShowcaseFeedEvent(request).then(() => undefined);
  }, [api, feedEventContext]);
  useEffect(() => {
    if (!isFocused) void flushShowcaseFeedEvents();
  }, [isFocused]);
  const recordViewerFeedEvent = useCallback((
    item: ImmersivePreviewItem,
    eventType: ShowcaseFeedEventType,
    details: ShowcaseFeedEventDetails = {}
  ) => {
    void submitViewerFeedEvent(item, eventType, details).catch(() => null);
  }, [submitViewerFeedEvent]);
  const unlockRemixItem = useMemo(
    () => items.find((item) => item.id === unlockRemixOpenItemId) ?? null,
    [items, unlockRemixOpenItemId]
  );
  // A feed refetch can drop the item from `items` while the sheet is open,
  // which would blank the sheet mid-interaction. Keep the last resolved item
  // so an open sheet always has content to render. State rather than a ref,
  // because render reads it.
  const [lastUnlockRemixItem, setLastUnlockRemixItem] = useState<ImmersivePreviewItem | null>(null);
  useEffect(() => {
    if (unlockRemixItem) {
      setLastUnlockRemixItem(unlockRemixItem);
    } else if (!unlockRemixOpenItemId) {
      setLastUnlockRemixItem(null);
    }
  }, [unlockRemixItem, unlockRemixOpenItemId]);
  const unlockRemixSheetItem = unlockRemixOpenItemId
    ? unlockRemixItem ?? lastUnlockRemixItem
    : null;

  // A post's resources opened in the reel, on its Details page (the card is
  // there whenever the post has a recipe) or in the unlock sheet: once per
  // delivery, through the gate Home's recipe chip shares.
  const recordResourceOpen = useCallback((item: ImmersivePreviewItem) => {
    if (source !== 'showcase-feed' || !resourceOpenGate.pass(item.recommendation?.deliveryId)) return;
    recordViewerFeedEvent(item, 'resource_open');
  }, [recordViewerFeedEvent, source]);
  const resourcesCardItem = detailsOpenForActive && activeItem?.details?.unlock ? activeItem : null;
  useEffect(() => {
    if (resourcesCardItem) recordResourceOpen(resourcesCardItem);
  }, [recordResourceOpen, resourcesCardItem]);
  useEffect(() => {
    if (unlockRemixSheetItem) recordResourceOpen(unlockRemixSheetItem);
  }, [recordResourceOpen, unlockRemixSheetItem]);

  useEffect(() => {
    // A missing selection has no position to settle on; settling on item 0
    // would put the reader on an item they never opened.
    if (!items.length || initialPositionReady || selectionMissing) return;
    const frame = requestAnimationFrame(() => {
      setActiveIndex(initialIndex);
      listRef.current?.scrollToIndex({ index: initialIndex, animated: false });
      setInitialPositionReady(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [initialIndex, initialPositionReady, items.length, selectionMissing]);

  useEffect(() => {
    if (!requestedCommentsPostId || !items.length) return;
    const restoreKey = `${requestedCommentsPostId}:${requestedReplyToId ?? ''}`;
    if (restoredCommentContextRef.current === restoreKey) return;
    const targetIndex = items.findIndex(
      (item) => item.showcasePostId === requestedCommentsPostId && item.canComment
    );
    if (targetIndex < 0) return;

    const target = items[targetIndex];
    restoredCommentContextRef.current = restoreKey;
    setActiveIndex(targetIndex);
    setCommentsReplyToId(requestedReplyToId);
    setCommentsOpenItemId(target.id);
    requestAnimationFrame(() => {
      listRef.current?.scrollToIndex({ index: targetIndex, animated: false });
    });
    router.setParams({ comments: undefined, replyTo: undefined } as never);
  }, [items, requestedCommentsPostId, requestedReplyToId]);

  // The reel's posts as last drawn. A linked post's neighbours read swaps in
  // the page's served copy of the post on screen (the same id, now with its
  // delivery): the events below are filed for that copy without restarting
  // their timing. The list, not the active post: by the time the effect lets
  // go of a post, the next one is already the active one.
  const latestItemsRef = useRef<ImmersivePreviewItem[]>([]);
  useLayoutEffect(() => {
    latestItemsRef.current = items;
  });
  // Whether Details, the comments or a sheet covers the slide, for the
  // impression's second below, which is counted as the post's view: it runs
  // only while the slide is uncovered and the app in front, as the reel's own
  // view does (review of #929). The stretch the dwell measures is unchanged.
  const slideCoveredRef = useRef(false);
  const impressionLookRef = useRef<PostViewLook | null>(null);
  useEffect(() => {
    slideCoveredRef.current = Boolean(overlayOpenItemId);
    impressionLookRef.current?.setOnScreen(!overlayOpenItemId);
  }, [overlayOpenItemId]);
  useEffect(() => {
    if (!initialPositionReady || !isFocused || onEndSlide || source !== 'showcase-feed' || !activeItem?.showcasePostId) return;
    const first = activeItem;
    const postId = activeItem.showcasePostId;
    const current = () => latestItemsRef.current.find((candidate) => candidate.id === first.id) ?? first;
    const startedAt = Date.now();
    const recordQualifiedImpression = () => {
      const item = current();
      // `feedEventContext` is one holder for the reel's whole life, read here as
      // the ref was: left out of this effect's dependencies on purpose.
      const impressionKey = getQualifiedImpressionKey({
        postId,
        recommendation: item.recommendation,
      }, feedEventContext.read().feedSessionId);
      if (qualifiedImpressionsRef.current.has(impressionKey)) return;
      qualifiedImpressionsRef.current.add(impressionKey);
      recordViewerFeedEvent(item, 'impression', {
        durationMs: SHOWCASE_QUALIFIED_IMPRESSION_VIEWABILITY.minimumViewTime,
        metadata: {
          visiblePercentThreshold: SHOWCASE_QUALIFIED_IMPRESSION_VIEWABILITY.itemVisiblePercentThreshold,
          qualification: 'active-reel',
        },
      });
    };
    // A second on screen while uncovered and in front, not just a second since
    // the slide landed: time under Details or in the background is no look.
    const impressionLook = createPostViewLook({
      onLooked: recordQualifiedImpression,
      qualifyMs: SHOWCASE_QUALIFIED_IMPRESSION_VIEWABILITY.minimumViewTime,
    });
    impressionLookRef.current = impressionLook;
    impressionLook.setForeground(isAppForeground());
    impressionLook.setOnScreen(!slideCoveredRef.current);

    // Max playback progress for this delivery: flushed at milestone crossings,
    // on app-background (app kills would lose an exit-only flush), and on item
    // exit. The server upserts with GREATEST, so repeats are harmless.
    const mediaProgressTracker = createShowcaseMediaProgressTracker();
    const flushMediaProgress = () => {
      const flush = mediaProgressTracker.takeFlush();
      if (!flush) return;
      recordViewerFeedEvent(current(), 'media_progress', {
        progress: flush.progress,
        ...(flush.durationMs !== null ? { durationMs: flush.durationMs } : {}),
      });
    };
    setShowcaseMediaProgressSink((progress, durationMs) => {
      if (mediaProgressTracker.record(progress, durationMs)) {
        flushMediaProgress();
      }
    });
    const appStateSubscription = AppState.addEventListener('change', (state) => {
      impressionLook.setForeground(state === 'active');
      if (state !== 'active') {
        flushMediaProgress();
      }
    });

    return () => {
      // Its second may be up with its timer still to run (a busy thread).
      if (impressionLook.hasQualified()) recordQualifiedImpression();
      impressionLook.dispose();
      if (impressionLookRef.current === impressionLook) impressionLookRef.current = null;
      appStateSubscription.remove();
      setShowcaseMediaProgressSink(null);
      flushMediaProgress();
      const durationMs = Date.now() - startedAt;
      // A landing under 250 ms is a flick passing through, not a skip.
      const leaveEvent = reelLeaveEventType(durationMs);
      if (leaveEvent) recordViewerFeedEvent(current(), leaveEvent, { durationMs });
    };
  }, [activeItem?.id, initialPositionReady, isFocused, onEndSlide, recordViewerFeedEvent, source]);

  // The view of the post on screen (post view counts, step 3), on every
  // slide, as the web's reel reports: a post a feed delivered too, whose
  // impression above may be refused (a lane's expired session, a device with
  // no session) or filed as a repeat of the grid's (Explore), so counts
  // nothing (review of #929). The server keeps one a person, post and day.
  // Its second is the impression's own, the post on screen while the app is
  // in front, and it stops while Details, the comments or a sheet covers it.
  usePostViewLook({
    postId: initialPositionReady && activeItem
      ? viewReportPostId(activeItem, { viewerIdentity: identityUserId })
      : null,
    surface: 'reel',
    onScreen: isReelSlideOnScreen({
      initialPositionReady,
      focused: isFocused,
      onEndSlide,
      overlayOpen: Boolean(overlayOpenItemId),
    }),
  });

  const reconcileShowcaseSave = useCallback((
    result: ShowcaseSaveStateResult,
    options: { removeWhenUnsaved?: boolean } = {}
  ) => {
    queryClient.setQueryData<ImmersiveSourceData>(sourceQueryKey, (data) =>
      applyShowcaseSaveStateToSourceData(data, result, options)
    );
    queryClient.setQueriesData<InfiniteData<ShowcaseFeedResponse>>({ queryKey: viewerFeedQueryKey }, (data) =>
      applyShowcaseSaveStateToInfiniteFeed(data, result)
    );
    queryClient.setQueriesData<ShowcasePostResponse>({ queryKey: ['showcase-post', result.postId] }, (data) =>
      applyShowcaseSaveStateToPostResponse(data, result)
    );
    // A creator's grid shows the count on the post's tile, and a reel opened
    // on the grid draws its heart from the grid's pages.
    updateCachedCreatorGridPost(queryClient, result.postId, (item) => ({
      ...item,
      isSaved: result.isSaved,
      saveCount: Math.max(0, result.saveCount),
    }));
    queryClient.setQueryData<InfiniteData<ShowcaseFeedResponse>>(['profile-saved-media', user?.id], (data) =>
      applyShowcaseSaveStateToInfiniteFeed(data, result, {
        removeWhenUnsaved: true,
      })
    );
  }, [queryClient, sourceQueryKey, user?.id, viewerFeedQueryKey]);

  // The rail and the details button already refuse a second tap while one is in
  // flight, so the viewer never raced itself. It raced the *feed*: a card saved
  // on the way in can still be on the wire when the viewer it opened into is
  // tapped, and those are two mutations with two independent pending flags. The
  // shared scope puts both surfaces in one queue; the shared ledger keeps the
  // overtaken one from reconciling a truth the viewer has already replaced.
  const saveMutation = useMutation({
    scope: SHOWCASE_SAVE_MUTATION_SCOPE,
    mutationFn: ({ postId, shouldSave, sourceSurface, saverFields }: SaveMutationVariables) =>
      api.saveShowcasePost(postId, { shouldSave, sourceSurface, ...saverFields }),
    onMutate: async (variables) => {
      const optimisticSaveCount = Math.max(
        0,
        variables.previousSaveCount + (variables.shouldSave ? 1 : -1)
      );
      reconcileShowcaseSave({
        postId: variables.postId,
        isSaved: variables.shouldSave,
        saveCount: optimisticSaveCount,
      });
    },
    onError: (_error, variables) => {
      if (showcaseSaveIntents.isOvertaken(variables.postId, variables.intentSeq)) return;
      reconcileShowcaseSave({
        postId: variables.postId,
        isSaved: !variables.shouldSave,
        saveCount: variables.previousSaveCount,
      });
      haptic.error();
      // Queued on iOS, as "Saved" is: behind the saver notice the tap may have brought up.
      announceQueued(
        variables.shouldSave
          ? 'Could not save. Please try again.'
          : 'Could not remove from saved. Please try again.'
      );
    },
    onSuccess: (result, variables) => {
      // Guards the feed event and the saved-collection removal too: an overtaken
      // tap should neither report itself to ranking nor pull a card out from
      // under a viewer who has since put it back.
      if (showcaseSaveIntents.isOvertaken(variables.postId, variables.intentSeq)) return;
      reconcileShowcaseSave({
        postId: variables.postId,
        isSaved: result.isSaved,
        saveCount: result.saveCount,
      }, {
        removeWhenUnsaved: source === 'profile-saved' && !result.isSaved,
      });
      scheduleShowcaseSaveCompletionEffects({
        postId: variables.postId,
        userId: user?.id,
        invalidateQueries: (filters) => queryClient.invalidateQueries(filters),
      });
      // Queued on iOS: the saver notice that may have just appeared is read first.
      announceQueued(result.isSaved ? 'Saved' : 'Removed from saved');
      if (source === 'showcase-feed') {
        recordViewerFeedEvent(variables.item, result.isSaved ? 'save' : 'unsave');
      }
    },
    onSettled: (_result, _error, variables) => {
      showcaseSaveIntents.close(variables.postId, variables.intentSeq);
    },
  });

  const saveItem: SaveItemHandler = (item, trigger = 'rail') => {
    if (!item.canSave || !item.showcasePostId) return;
    if (!user) {
      // The heart and a double-tap are a guest's likeliest first action:
      // the sign-up sheet, which comes back to this post rather than to Home.
      openSignUpSheet(router, returnPathFor(item));
      return;
    }
    // The rail button owns its tick the way the double-tap gesture already
    // does — at the tap, not a round trip later.
    if (trigger !== 'double-tap') haptic.light();
    const shouldSave = !item.isSaved;
    saveMutation.mutate({
      item,
      postId: item.showcasePostId,
      previousSaveCount: item.saveCount,
      shouldSave,
      sourceSurface: source === 'profile-saved' ? 'mobile-profile-saved' : 'mobile-viewer',
      trigger,
      intentSeq: showcaseSaveIntents.open(item.showcasePostId),
      saverFields: creatorSeesSaverFields(user.id, shouldSave),
    });
  };

  const shareItem = async (item: ImmersivePreviewItem) => {
    const intent = getViewerShareIntent(item, env.siteUrl);
    if (intent.kind === 'unavailable') return;

    if (intent.kind === 'publish') {
      router.push({ pathname: '/post/new', params: { generationId: intent.generationId, shareAfterPublish: '1' } } as never);
      return;
    }
    if (intent.kind === 'make-public') {
      router.push({ pathname: '/post/new', params: { postId: intent.postId, shareAfterPublish: '1' } } as never);
      return;
    }

    // A dismissed share sheet is not an error worth surfacing. `.catch` rather
    // than try…catch, which React Compiler cannot compile around the check below.
    const shareResult = await Share.share(shareLinkContent(intent.content, Platform.OS)).catch(() => null);
    // Android's share intent cannot report a dismissal (it answers "shared" either way), so only iOS counts a share.
    if (Platform.OS !== 'ios' || shareResult?.action !== Share.sharedAction) return;
    if (item.showcasePostId) {
      await api
        .shareShowcasePost(item.showcasePostId, { sourceSurface: getViewerShareSourceSurface(source) })
        .catch(() => null);
      if (source === 'showcase-feed') {
        recordViewerFeedEvent(item, 'share');
      }
    }
  };

  const pressRemixLink = usePlatformRemixPress(activeItem && !onEndSlide
    ? { id: activeItem.id, media: mediaAtViewerPosition(activeItem, position) }
    : null);
  /** The Remix of media made on another platform: its recipe's link, for the picture pressed (owner, 2026-12-24). */
  const remixElsewhere = (item: ImmersivePreviewItem, media: ShowcaseMediaItem | null, afterUnlock: boolean) => {
    void pressRemixLink({ item, media, afterUnlock }).then((next) => {
      if (!next) return;
      if (next.kind === 'sign-in') {
        openSignUpSheet(router, returnPathFor(item));
        return;
      }
      if (next.kind === 'locked' && item.platformRemix?.accessMode === 'paid') {
        setRemixLinkPrice({ itemId: item.id, priceUsdCents: next.priceUsdCents });
        setUnlockRemixOpenItemId(item.id);
        return;
      }
      // The link is at an address the app will not name, or a recipe the list says is free has a
      // price by now: the Details page, which reads the recipe, leads to it.
      leadToRemixLink(item.id);
      // Beside the panel, its thread makes way for that page.
      closePanelThread();
      if (detailsPage) activeSlideRef.current?.openDetails();
    });
  };

  const recreateItem = async (item: ImmersivePreviewItem, { afterUnlock = false, media }: { afterUnlock?: boolean; media?: ShowcaseMediaItem | null } = {}) => {
    if (item.platformRemix) {
      remixElsewhere(item, media ?? mediaAtViewerPosition(item, position), afterUnlock);
      return;
    }
    // Opened from a creator's remix row: Remix goes back to that creator rather than
    // stacking a second one on the same remix draft.
    if (backToRemixCreator(item, { afterUnlock })) return;
    // A guest can generate, so its own creation opens in the creator as an
    // account's does; anything else asks a guest to sign in first.
    if (!user && !isViewerOwnGeneration(item, identityUserId)) {
      // Send them back to this exact item, so signing up does not cost them
      // their place in the reel and a second hunt for the post.
      openSignUpSheet(router, returnPathFor(item));
      return;
    }

    const context = getRemixSourceContext(item);
    const createToolHref = () => getNativeRemixCreateHref({
      generationId: item.sourceType !== 'showcase' ? item.generationId : null,
      recreateTool: item.recreateTool,
      prompt: item.recreatePrompt,
      context,
    }) ?? `/create/${item.recreateTool}`;

    const showcasePostId = item.sourceType === 'showcase' ? item.showcasePostId : null;
    if (!showcasePostId) {
      router.push(createToolHref() as never);
      return;
    }

    const unlock = item.details?.unlock ?? null;
    // The creator opens now, on the link the start is expected to answer with, and the
    // answer then carries it on, sends it to its own link or closes it (`launchShowcaseRemix`).
    const remixLaunch = launchShowcaseRemix({ api, item, navigate: (href) => router.push(href as never) });
    const startRemix = async () => {
      // A free unlock is taken by this same tap. A paid one never is: the rail
      // sends those to the unlock sheet, which calls back here once it is paid —
      // with the slide still reading as locked until it refetches.
      const started = await startShowcaseRemix({
        api,
        postId: showcasePostId,
        // Named for a post of several creations, where it is the one in view (the rail hands the
        // post over read as that creation); a post with a creation of its own is read by the post.
        generationId: item.generationId,
        claimFreeUnlock: item.remixAccess === 'free-unlock',
        onSourceReadable: remixLaunch.sourceReadable,
      });
      if (started.kind === 'unlock-required') {
        // This slide was loaded before the creator put remix behind an unlock.
        if (unlock) {
          // The sheet is the reel's, so it waits for the creator to be gone.
          await remixLaunch.close();
          setUnlockRemixOpenItemId(item.id);
          return;
        }
        void remixLaunch.close();
        void queryClient.invalidateQueries({ queryKey: ['immersive-preview-source'] });
        showMessageDialog({
          title: 'Unlock needed',
          message: 'The creator has put this remix behind a recipe. Open the post’s details to get it.',
        });
        return;
      }
      if (started.claimedFreeUnlock && unlock) {
        // Not awaited: the editor opens now, and the reel learns that this
        // viewer holds the unlock behind it.
        void refreshUnlockedBundleCaches(queryClient, unlock);
        // The recipe is theirs now, said as every unlock is (B-F9).
        announceRecipeUnlocked();
      }
      const response = started.response;
      if (source === 'showcase-feed') {
        recordViewerFeedEvent(item, 'remix_start');
      }
      const nativeHref = showcaseRemixCreateHref(item, response);
      if (nativeHref) {
        remixLaunch.land(nativeHref);
        return;
      }
      if (response.redirectTo) {
        void remixLaunch.close();
        // Leaving the app is the viewer's call, not a silent hand-off.
        const webUrl = `${env.siteUrl}${response.redirectTo}`;
        void showConfirmDialog({
          title: REMIX_NEEDS_WEB_TITLE,
          message: REMIX_NEEDS_WEB_BODY,
          cancelLabel: 'Not now',
          confirmLabel: 'Open web',
        }).then((openWeb) => {
          if (openWeb) void Linking.openURL(webUrl);
        });
        return;
      }
      remixLaunch.land(createToolHref());
    };
    setRemixingItemId(item.id);
    // `.catch` and `.finally` rather than try…finally, which React Compiler
    // cannot compile; this screen re-renders on every swipe.
    void startRemix()
      .catch((error) => {
        void remixLaunch.close();
        haptic.error();
        showErrorDialog('Could not start remix', error);
      })
      .finally(() => setRemixingItemId(null));
  };

  const applyPostVisibility = (
    post: PostLifecyclePost,
    visibility: PostLifecycleVisibility,
    action: string
  ) => {
    const apply = async () => {
      const outcome = await changePostVisibility({ api, post, visibility });
      if (outcome !== 'done') return;
      // Patched into the loaded pages without collapsing them; the invalidation
      // inside refreshes a loader window that is showing.
      await applyPostVisibilityToCaches(queryClient, user?.id, post.id, visibility);
      void AccessibilityInfo.announceForAccessibility(POST_VISIBILITY_WORDS[visibility].changed);
    };
    setOwnerActionPending(action);
    return apply().finally(() => setOwnerActionPending(null));
  };

  /**
   * The rail's ownership slots reuse the same action ids the More sheet dispatches,
   * so publishing from the rail and publishing from the sheet take one code path.
   */
  const runOwnerAction = (action: string, item: ImmersivePreviewItem) => {
    if (!user) {
      router.push({ pathname: '/auth', params: { returnTo: returnPathFor(item) } } as never);
      return;
    }

    if (action === 'publish') {
      router.push({ pathname: '/post/new', params: { generationId: item.id } } as never);
      return;
    }

    if (action === 'edit-linked-resources' && item.linkedPostId) {
      router.push({
        pathname: '/post/new',
        params: { postId: item.linkedPostId, focus: 'resources' },
      } as never);
      return;
    }

    if (action === 'change-visibility') {
      const post = toPostLifecyclePost({
        id: item.id,
        visibility: item.visibility,
        archivedAt: item.archivedAt,
        bundle: item.ownerPostBundle ?? null,
      });
      pickPostVisibility(post.visibility, (next) => void applyPostVisibility(post, next, action));
      return;
    }

    if (action === 'change-linked-visibility' && item.linkedPostId) {
      // Whether the change needs a confirmation depends on the linked post's
      // bundle; read the post first when its details never loaded (C5).
      void resolveLinkedLifecyclePost({ api, item }).then((post) => {
        if (post) pickPostVisibility(post.visibility, (next) => void applyPostVisibility(post, next, action));
      });
    }
  };

  /**
   * Takes posts out of the reel under the reader, and out of the reel's source,
   * every feed lane and the creator's grid a reel opened on a creator's page
   * reads, and moves the reader on to the next post that stays.
   * The target is chosen from the reel's own list before anything is removed
   * (`pickViewerItemAfterRemoval`). Returns whether any post is left, and how
   * to put the posts back: for a removal the server then refuses, and for an
   * Undo (product decision D7, 2026-10-14).
   *
   * They go back to the indices they left, in the lists as those are by then.
   * Copies of the lists taken here would also take back what came after the
   * removal: a page loaded, a save, another removal that stands. An Undo
   * comes seconds later, held for as long as a screen reader runs.
   */
  const removeFromReel = (target: ShowcaseFeedRemovalTarget) => {
    const next = pickViewerItemAfterRemoval(items, activeIndex, (candidate) => isRemovedFromViewer(candidate, target));
    const positionBefore = savedPosition;
    const removedFromReel = indexedEntries(sessionItems.ordered, (item) => isRemovedFromViewer(item, target));
    const sourceShowcaseItems = queryClient.getQueryData<ImmersiveSourceData>(sourceQueryKey)?.showcaseItems ?? [];
    const keptInSource = new Set(removeShowcaseFeedItems(sourceShowcaseItems, target));
    const removedFromSource = indexedEntries(sourceShowcaseItems, (item) => !keptInSource.has(item));
    const removedFromLanes = queryClient.getQueriesData<InfiniteData<ShowcaseFeedResponse>>({ queryKey: viewerFeedQueryKey })
      .map(([cachedQueryKey, cachedData]) => [cachedQueryKey, findShowcaseFeedItemPositions(cachedData, target)] as const);
    if (next) setSavedPosition(initialViewerPosition(next));
    setSessionItems((current) => ({ ...current, ordered: removeViewerSessionItems(current.ordered, target) }));
    queryClient.setQueryData<ImmersiveSourceData>(sourceQueryKey, (data) => data ? {
      ...data,
      showcaseItems: removeShowcaseFeedItems(data.showcaseItems ?? [], target),
    } : data);
    queryClient.setQueriesData<InfiniteData<ShowcaseFeedResponse>>(
      { queryKey: viewerFeedQueryKey },
      (data) => removeShowcaseFeedItemsFromInfiniteData(data, target)
    );
    const restoreCreatorGrid = creatorBacked && creatorUsername
      ? removeFromCachedCreatorGrid(queryClient, creatorUsername, target)
      : null;
    return {
      remaining: Boolean(next),
      // Puts the posts back and the reader on the one they were on. Running it
      // twice puts nothing back twice.
      restore: () => {
        // Only the caches a post left: writing one dates it as fetched now.
        if (removedFromSource.length) {
          queryClient.setQueryData<ImmersiveSourceData>(sourceQueryKey, (data) => data ? {
            ...data,
            showcaseItems: putBackAtIndices(data.showcaseItems ?? [], removedFromSource),
          } : data);
        }
        removedFromLanes.forEach(([cachedQueryKey, positions]) => {
          if (!positions.length) return;
          queryClient.setQueryData<InfiniteData<ShowcaseFeedResponse>>(
            cachedQueryKey,
            (data) => restoreShowcaseFeedItemsToInfiniteData(data, positions)
          );
        });
        restoreCreatorGrid?.();
        setSessionItems((current) => ({ ...current, ordered: putBackAtIndices(current.ordered, removedFromReel) }));
        setSavedPosition(positionBefore);
      },
    };
  };

  const dismissUndoNotice = (id: string) => setUndoNotice((current) => (current?.id === id ? null : current));

  const dismissRecommendation = (
    item: ImmersivePreviewItem,
    eventType: ShowcaseFeedFeedbackType
  ) => {
    if (!item.showcasePostId) return;
    if (eventType === 'hide_creator' && (!item.creatorId || item.creatorId === user?.id)) return;
    const target = eventType === 'hide_creator' && item.creatorId
      ? { creatorId: item.creatorId }
      : { postId: item.showcasePostId };
    const feedbackTarget: ShowcaseFeedFeedbackTarget = { ...target, feedbackType: eventType };
    const noticeId = createShowcaseFeedClientEventId();
    // Set when the choice failed to send and the post was put back and said
    // so. An Undo pressed while it was on its way then has nothing to report.
    const sendOutcome = { restored: false };

    if (!user) rememberAnonymousShowcaseFeedRemoval(target);

    setActionsOpenItemId(null);
    const removal = removeFromReel(target);
    // Tracked so an Undo waits for it: sent first, the delete could land
    // before the row it deletes. The notice speaks for a choice that went
    // through (VoiceOver announces it, TalkBack reads its live region).
    void trackFeedFeedbackRequest(feedbackTarget, submitViewerFeedEvent(item, eventType))
      .then(() => {
        if (!removal.remaining) requestAnimationFrame(leaveViewer);
      })
      .catch(() => {
        sendOutcome.restored = true;
        dismissUndoNotice(noticeId);
        if (!user) forgetAnonymousShowcaseFeedRemoval(target);
        removal.restore();
        showMessageDialog({
          title: 'Couldn’t update your feed',
          message: 'The post was restored. Check your connection and try again.',
        });
        void AccessibilityInfo.announceForAccessibility(
          'Couldn’t update your feed. The post was restored.'
        );
      });
    // Undo for five seconds (D7). The session is the identity's, a guest's
    // included: a guest's choice is stored under its id and taken back there;
    // a device with no session undoes from its own memory and sends nothing.
    // A removal that empties the reel leaves it and offers none, as before; a
    // notice still up from an earlier choice goes with it, and that one stands.
    setUndoNotice(removal.remaining ? {
      id: noticeId,
      message: feedFeedbackUndoMessage(eventType),
      onUndo: () => {
        void undoFeedFeedback(api, feedbackTarget, { hasSession: Boolean(identityUserId) })
          .then(() => removal.restore())
          .catch(() => {
            if (sendOutcome.restored) return;
            haptic.error();
            showMessageDialog({
              title: 'Couldn’t undo',
              message: feedbackTarget.feedbackType === 'hide_creator'
                ? 'The creator is still hidden. Check your connection and try again.'
                : 'The post is still hidden. Check your connection and try again.',
            });
          });
      },
    } : null);
  };

  // A report went through: the post leaves the reel and the reader moves on,
  // as on the web, rather than staying on what they just reported.
  const takeOutReportedPost = (reported: ImmersivePreviewItem) => {
    if (!reported.showcasePostId) return;
    const removal = removeFromReel({ postId: reported.showcasePostId });
    if (!removal.remaining) requestAnimationFrame(leaveViewer);
  };

  // A block went through: every post by the creator leaves the reel and the
  // lanes behind it, and the reader moves on to the next post by someone else,
  // as Explore's tile and the web reel do (audit 02-4). The reel used to close
  // and have every lane re-ranked behind it. A reel opened on the blocked
  // creator's own page, which the block empties, goes on to Explore, as the
  // page's Block and the web's reel do: going back landed on the page of the
  // person just blocked (audit 02-5).
  const takeOutBlockedCreator = (creatorId: string) => {
    const removal = removeFromReel({ creatorId });
    unnameBlockedCreator(creatorId);
    if (removal.remaining) return;
    requestAnimationFrame(creatorBacked && creatorReel.creatorId === creatorId ? leaveToExplore : leaveViewer);
  };

  // Their name leaves the credits of the posts that stay, in the reel and the lanes behind it
  // (owner, 2026-11-05: nobody a block stands between the viewer and is named), as the server
  // leaves them at the next read. A block is not undone from the reel, so nothing puts it back.
  const unnameBlockedCreator = (creatorId: string) => {
    setSessionItems((current) => {
      const ordered = unnameCreatorInImmersiveItems(current.ordered, creatorId);
      return ordered === current.ordered ? current : { ...current, ordered };
    });
    queryClient.setQueryData<ImmersiveSourceData>(sourceQueryKey, (data) => {
      if (!data?.showcaseItems) return data;
      const showcaseItems = itemsWithoutBlockedRemixCredits(data.showcaseItems, (id) => id === creatorId);
      return showcaseItems === data.showcaseItems ? data : { ...data, showcaseItems };
    });
    queryClient.setQueriesData<InfiniteData<ShowcaseFeedResponse>>(
      { queryKey: viewerFeedQueryKey },
      (data) => unnameCreatorInInfiniteData(data, creatorId)
    );
  };

  // A creation deleted from its ••• leaves the reel as a blocked creator's
  // posts do: the reader moves on to the next item, or out of a reel with
  // nothing left. The handler takes it out of the caches the reel reads.
  const takeOutDeletedCreation = (generationId: string) => {
    const isDeleted = (candidate: ImmersivePreviewItem) => candidate.id === generationId;
    const next = pickViewerItemAfterRemoval(items, activeIndex, isDeleted);
    if (next) setSavedPosition(initialViewerPosition(next));
    setSessionItems((current) => ({ ...current, ordered: current.ordered.filter((entry) => !isDeleted(entry)) }));
    if (!next) requestAnimationFrame(leaveViewer);
  };

  // One set of handlers for every slide, the same functions for the life of the
  // reel: each takes the item it acts on and calls the screen's latest function
  // through a ref written after commit. With ImmersiveSlide memoised, a swipe
  // re-renders only the slides whose own props changed (the one leaving, the one
  // arriving, a neighbour entering the prepared window). Measured on the lab
  // emulator, 2026-10-16: the inline per-slide closures made every viewer render
  // re-render all four mounted slides, 14-18 slide renders per swipe.
  const slideHandlersRef = useRef<ImmersiveSlideHandlers | null>(null);
  useLayoutEffect(() => {
    slideHandlersRef.current = {
      onActionsOpen: (itemId) => setActionsOpenItemId(itemId),
      onComments: (item) => {
        setCommentsReplyToId(null);
        setCommentsOpenItemId(item.id);
      },
      onCreatorOpen: openCreatorProfile,
      onOwnerAction: runOwnerAction,
      onPageChange: changePage,
      onRecreate: (item, media) => void recreateItem(item, { media }),
      onSave: saveItem,
      onShare: (item) => void shareItem(item),
      onUnlockRemix: (nextItem) => setUnlockRemixOpenItemId(nextItem.id),
    };
  });
  const slideHandlers = useMemo<ImmersiveSlideHandlers>(() => ({
    onActionsOpen: (itemId) => slideHandlersRef.current?.onActionsOpen(itemId),
    onComments: (item) => slideHandlersRef.current?.onComments(item),
    onCreatorOpen: (item) => slideHandlersRef.current?.onCreatorOpen(item),
    onOwnerAction: (action, item) => slideHandlersRef.current?.onOwnerAction(action, item),
    onPageChange: (itemId, pageKey) => slideHandlersRef.current?.onPageChange(itemId, pageKey),
    onRecreate: (item, media) => slideHandlersRef.current?.onRecreate(item, media),
    onSave: (item, trigger) => slideHandlersRef.current?.onSave(item, trigger),
    onShare: (item) => slideHandlersRef.current?.onShare(item),
    onUnlockRemix: (item) => slideHandlersRef.current?.onUnlockRemix(item),
  }), []);

  if (selectionMissing && !savedPosition) {
    return (
      <ViewerShell topInset={topInset} bottomInset={bottomInset} panelWidth={detailsPanel?.panelWidth} sides={stageSides}>
        {shellHidesBar}
        <View style={{ width: '100%', maxWidth: 420, gap: 12 }}>
          <StatusBlock
            title="This isn’t available anymore"
            body="It may have been deleted or archived, or it’s no longer shared with you."
          />
          <SecondaryButton label="Go back" onPress={leaveViewer} />
        </View>
      </ViewerShell>
    );
  }

  if (!items.length && sourceQuery.isLoading) {
    return (
      <ViewerShell topInset={topInset} bottomInset={bottomInset} preview={openingPreview} video={zoom.lentVideo} post={openingPost} panelWidth={detailsPanel?.panelWidth} sides={stageSides}>
        {shellHidesBar}
        {/* The logo's three sparkles on the black screen while the post is on its way (owner, 2026-11-23). */}
        <MediaLoadingSparkle state="loading" label="Loading preview" handoff={VIEWER_SPARKLE_HANDOFF} />
      </ViewerShell>
    );
  }

  if (!items.length && sourceQuery.isError) {
    return (
      <ViewerShell topInset={topInset} bottomInset={bottomInset} panelWidth={detailsPanel?.panelWidth} sides={stageSides}>
        {shellHidesBar}
        <View style={{ width: '100%', maxWidth: 420, gap: 12 }}>
          <StatusBlock
            tone="danger"
            title="Couldn't load this preview"
            body="Check your connection and try again."
          />
          <SecondaryButton
            label="Try again"
            onPress={() => void sourceQuery.refetch()}
          />
        </View>
      </ViewerShell>
    );
  }

  if (!items.length) {
    // Loaded, and nothing left to show: the posts here were removed, or none
    // of them can be drawn in this reel. A final state, so it offers a way on.
    return (
      <ViewerShell topInset={topInset} bottomInset={bottomInset} panelWidth={detailsPanel?.panelWidth} sides={stageSides}>
        {shellHidesBar}
        <View style={{ width: '100%', maxWidth: 420, gap: 12 }}>
          <StatusBlock
            title="Nothing to show here"
            body="These posts may have been removed. Try again, or go back."
          />
          <SecondaryButton label="Try again" onPress={() => void sourceQuery.refetch()} />
        </View>
      </ViewerShell>
    );
  }

  // The screen's side of an item's actions: the rail's native menu asks for it
  // per slide (`components/viewer-actions-menu.tsx`), and the sheet below — the
  // fallback where native menus are missing — takes it for the open item.
  // A thread's count, from the sheet or the panel's thread, written where the
  // reel reads it: the lanes and reel sources, and a creator's grid, which a
  // reel opened on it reads and is the reel's to write. Never by reranking the
  // source feed.
  const applyCommentCount = (item: ImmersivePreviewItem, commentCount: number) => {
    if (!item.showcasePostId) return;
    queryClient.setQueryData<ImmersiveSourceData>(
      sourceQueryKey,
      (current) => applyCommentCountToSourceData(current, {
        postId: item.showcasePostId!,
        commentCount,
      })
    );
    updateCachedCreatorGridPost(queryClient, item.showcasePostId, (cached) => ({
      ...cached,
      commentCount: Math.max(0, commentCount),
    }));
  };

  const actionCallbacksFor = (item: ImmersivePreviewItem): ViewerActionCallbacks => ({
    authReturnTo: returnPathFor(item),
    onComments: item.canComment ? () => {
      setActionsOpenItemId(null);
      setCommentsReplyToId(null);
      setCommentsOpenItemId(item.id);
    } : undefined,
    onDetails: () => {
      setActionsOpenItemId(null);
      if (detailsPanel) {
        setCommentsOpenItemId(null);
        return;
      }
      activeSlideRef.current?.openDetails();
    },
    // On a post of several creations, the creation in view, as the rail's button starts
    // (max review of PR 1156, finding 10: the menu started the post's first, whatever was shown).
    onRecreate: () => void recreateItem(immersiveItemForCreation(item, mediaAtViewerPosition(item, position))),
    // The rail's own optimistic Save, which tells the ranker, rather than a
    // round trip and a refresh of every feed.
    onSave: (saved) => saveItem(saved),
    onReported: takeOutReportedPost,
    onNotInterested: source === 'showcase-feed' && item.sourceType === 'showcase'
      ? () => dismissRecommendation(item, 'not_interested')
      : undefined,
    onHideCreator: source === 'showcase-feed'
      && item.sourceType === 'showcase'
      && Boolean(item.creatorId)
      && item.creatorId !== user?.id
      ? () => dismissRecommendation(item, 'hide_creator')
      : undefined,
    onShare: () => void shareItem(item),
    onUnlockRemix: () => {
      setActionsOpenItemId(null);
      setUnlockRemixOpenItemId(item.id);
    },
    onDeleted: () => {
      setActionsOpenItemId(null);
      if (item.sourceType === 'generation') {
        takeOutDeletedCreation(item.id);
        return;
      }
      router.replace({
        pathname: '/(tabs)/profile',
        params: { tab: 'posts' },
      } as never);
    },
    onBlocked: takeOutBlockedCreator,
    onSourceRefresh: () => {
      setManualRefreshes((count) => count + 1);
      // A lane is the grid's: the invalidation that comes before this has
      // already refreshed it, and a second refresh is a second new session.
      if (!laneBacked) void sourceQuery.refetch();
    },
  });

  return (
    <ReelStageSidesContext.Provider value={stageSides}>
    <ViewerPlaybackContext.Provider value={playbackHandoff}>
    <ViewerLeavingContext.Provider value={leaving}>
    <ViewerGroundContext.Provider value={ground}>
    <ViewerActionsMenuProvider callbacksFor={actionCallbacksFor}>
    {/* The reel is drawn inside a window that grows out of the tapped tile and
        shrinks back into it, so opening a post reads as that post getting
        bigger rather than as another screen arriving. */}
    {/* Beside the details panel on an expanded window, a row: the reel's
        stage takes what the panel leaves. One view either way, so a turn
        between the two keeps the reel mounted, and its place. */}
    <View style={{ flex: 1, flexDirection: detailsPanel ? 'row' : 'column' }}>
    <MediaZoomStage stage={zoom} screen={reelScreen} groundClear={groundClear}>
    {/* The touch handlers only read whether a finger is on the reel, which a
        close UIKit's zoom is dragging tells nothing else (lib/reel-touches.ts). */}
    <View style={{ flex: 1, backgroundColor: ground }} {...reelTouches.handlers}>
      {zoomSurfaceId ? <AppleZoomReturnLandingCue surfaceId={zoomSurfaceId} itemId={zoomCloseId} touches={reelTouches} /> : null}
      {/* Has UIKit's zoom close into the tile the param names now, not the
          view the reel grew out of (Expo Router 58; `AppleZoomFollowsSourceParam`). */}
      {zoomSurfaceId ? <AppleZoomFollowsSourceParam /> : null}
      {/* iOS: a reel pushed out of a tile keeps the navigator's default
          animation, which is how react-native-screens leaves the pop to UIKit's
          zoom back into the tile (lib/apple-zoom.ts); its dismissal gestures go
          with `gestureEnabled`. One pushed any other way fades out as it faded
          in — set once the reel is up, so it is not folded into the push. */}
      <Stack.Screen
        options={{
          gestureEnabled: !detailsOpenForActive,
          fullScreenGestureEnabled: false,
          // iOS: Back and Mute are the navigation bar's own items, so Back pops
          // at once (lib/viewer-native-back.ts). Beside the Details panel, and
          // with `IOS_BACK_FLIES_PICTURE` on for a picture out of a tile
          // (`flownBack`), the reel has its own instead: said outright, since a
          // bar set up before the window widened would otherwise stay.
          ...(nativeBack && !barBack ? { headerShown: false } : null),
          ...(barBack ? viewerNativeBackOptions({
            // Gone as a close begins: UIKit drew the bar black over the top of
            // the shrinking reel.
            hidden: detailsOpenForActive || (activeItem != null && leavingMediaItemId === activeItem.id),
          }) : null),
          ...(Platform.OS === 'ios' && !nativeZoomSourceId && !reducedMotion && zoom.opened ? { animation: 'fade' as const } : null),
        }}
      />
      {/* The bar's Mute, for the page that has the screen (lib/reel-chrome-page.ts). */}
      {barBack ? <ReelBarSound items={items} settledIndex={activeIndex} handoff={handoffPage} /> : null}
      <FlatList
        keyboardShouldPersistTaps="never"
        ref={listRef}
        data={items}
        decelerationRate="fast"
        getItemLayout={(_, index) => ({ length: height, offset: height * index, index })}
        initialNumToRender={IMMERSIVE_VERTICAL_LIST_TUNING.initialNumToRender}
        initialScrollIndex={initialIndex}
        contentOffset={initialContentOffset ?? undefined}
        // A page of notes keeps its row mounted as the card in front changes.
        keyExtractor={(item) => `${item.source}-${item.noteSet?.key ?? item.id}`}
        maxToRenderPerBatch={IMMERSIVE_VERTICAL_LIST_TUNING.maxToRenderPerBatch}
        onScrollBeginDrag={(event) => {
          if (!slidesStaged) return;
          reelMotion.reel('dragBegan');
          // The slides this drag can bring in get their chrome now, when the
          // reel has not yet built them at rest, or the drag starts while the
          // last swipe still settles (reelSlideIdsForDrag).
          const dragIds = reelSlideIdsForDrag(items, activeIndex, event.nativeEvent.contentOffset.y / height);
          if (withReelSlidesBuilt(builds, dragIds, 'chrome') !== builds) {
            setSlideBuilds((current) => withReelSlidesBuilt(current, dragIds, 'chrome'));
          }
        }}
        onScrollEndDrag={() => {
          reelMotion.reel('dragEnded');
        }}
        onMomentumScrollBegin={() => {
          reelMotion.reel('momentumBegan');
        }}
        onMomentumScrollEnd={(event) => {
          reelMotion.reel('momentumEnded');
          // iOS builds every slide whole and has no rest to mark (lib/reel-slide-build.ts).
          if (slidesStaged && reelMotion.still()) markReelRest();
          const nextIndex = Math.round(event.nativeEvent.contentOffset.y / height);
          // Under a post a link opened: the list is at rest, so its For you
          // page is asked for now, whichever page the swipe came to rest on.
          askForNeighbours();
          if (endSlide && nextIndex >= items.length) {
            // The closing slide. The last post stays the active one underneath,
            // paused, and the alignment effect has nothing to correct.
            nativeRowRef.current = { index: activeIndex, height };
            playbackHandoff.handoff({ from: items[handoffPage.page() ?? activeIndex]?.id, to: null });
            handoffPage.handTo(items.length);
            setEndSlidePage(items.length);
            setActionsOpenItemId(null);
            setUnlockRemixOpenItemId(null);
            if (detailsPanel) closePanelThread();
            return;
          }
          if (endSlidePage !== null) setEndSlidePage(null);
          const clampedIndex = Math.max(0, Math.min(items.length - 1, nextIndex));
          // No haptic as a page settles (owner, 2026-11-27: "having haptic on
          // opening the media and swiping to other is not needed"). The tick it
          // was waited for this event, 100–125 ms after the page had visibly
          // landed, and Samsung plays `soft` as strongly as a button press
          // (device feel audit, 2026-11-27). Like and save keep theirs.
          // The reader put the list here, so the alignment effect has nothing
          // to correct.
          nativeRowRef.current = { index: clampedIndex, height };
          if (clampedIndex === activeIndex) return;
          // Swap playback now, on the scroll-end event, rather than after the
          // reel re-renders: on Android that render is a few hundred ms during
          // which the landed video would otherwise sit frozen on its first frame.
          playbackHandoff.handoff({
            from: items[handoffPage.page() ?? activeIndex]?.id,
            to: items[clampedIndex]?.id,
          });
          handoffPage.handTo(clampedIndex);
          setActiveIndex(clampedIndex);
          setActionsOpenItemId(null);
          setUnlockRemixOpenItemId(null);
          // Beside the panel the reel swipes with a thread open. It belongs to
          // the post it was opened on: the next post lands with its details,
          // and a reply named for the last one is not carried to it.
          if (detailsPanel) closePanelThread();
        }}
        onScrollToIndexFailed={({ index }) => {
          requestAnimationFrame(() => {
            listRef.current?.scrollToOffset({ offset: height * index, animated: false });
          });
        }}
        // An owned library, the lane a tile was tapped in, or the creator's
        // grid continues through the grid's cursor instead of stopping at
        // whatever was loaded when the reel opened.
        onEndReached={grid?.hasNextPage ? () => {
          if (pagedGrid) {
            pagedGrid.fetchNextPage();
            return;
          }
          if (!library.isFetchingNextPage) void library.fetchNextPage();
        } : undefined}
        onEndReachedThreshold={2}
        ListFooterComponent={endSlide ? (
          <ReelEndSlide
            state={endSlide}
            width={reelWidth}
            height={height}
            onRetry={pagedGrid ? pagedGrid.retryNextPage : retryNeighbours}
            onBack={zoom.dismiss}
          />
        ) : null}
        // Hand playback over as soon as the landing page owns most of the
        // screen, the moment Instagram and TikTok switch, rather than at
        // momentum end. On Android that event trails the visible stop by
        // ~150-200ms (the scroll view polls for stable frames). On iOS it is
        // prompt, but a phone still needs ~100-200ms to resume a paused player
        // and render, and that gap showed as the poster, then frame zero.
        // Paging on iOS and momentum-free interval snapping on Android both
        // stop at a neighbour, so the rounded page always has a prepared player.
        onScroll={(event) => {
          // One page past the last post is the closing slide, when there is
          // one: handing over to it stops the last post's video.
          const lastPage = endSlide ? items.length : items.length - 1;
          const page = Math.max(0, Math.min(lastPage, Math.round(event.nativeEvent.contentOffset.y / height)));
          const previous = handoffPage.page() ?? activeIndex;
          if (page === previous) return;
          playbackHandoff.handoff({
            from: items[previous]?.id,
            to: items[page]?.id,
          });
          // The sound control goes with the sound: it is drawn for this page
          // from here, not once the list has come to rest and the reel has
          // drawn again (lib/reel-chrome-page.ts).
          handoffPage.handTo(page);
        }}
        scrollEventThrottle={16}
        // iOS scrolls this list to offset 0 on a tap of the status bar, which
        // in a reel throws the reader back to the first post (the band above
        // the Back button is the status bar). Instagram and TikTok ignore that
        // tap in their reels; so does this one. No effect on Android.
        scrollsToTop={false}
        // Android's default paging restarts a fixed-duration animation at release.
        // Interval snapping uses its native fling and limits momentum to the next page.
        pagingEnabled={Platform.OS !== 'android'}
        snapToInterval={Platform.OS === 'android' ? height : undefined}
        disableIntervalMomentum={Platform.OS === 'android'}
        // Detaching a TextureView discards the frame we prepared offscreen.
        // Virtualization still bounds mounted rows through windowSize.
        removeClippedSubviews={false}
        renderItem={({ item, index }) => (item.noteSet ? (
          <ReelNotesSlide
            active={index === activeIndex}
            setKey={item.noteSet.key}
            notes={item.noteSet.notes}
            frontNoteId={item.id}
            label={source === 'creator-profile' ? `Notes by ${item.creatorLabel}` : 'Notes for you'}
            width={reelWidth}
            height={height}
            topInset={topInset}
            bottomInset={bottomInset}
            savingPostId={saveMutation.isPending ? saveMutation.variables?.postId ?? null : null}
            onFrontNoteChange={showFrontNote}
            onSave={slideHandlers.onSave}
            onComments={slideHandlers.onComments}
            onShare={slideHandlers.onShare}
            onCreatorOpen={slideHandlers.onCreatorOpen}
            onActionsOpen={slideHandlers.onActionsOpen}
            onHorizontalScrollToggle={setIsHorizontalScrolling}
            onSidewaysScroll={slidesStaged ? onSidewaysScroll : undefined}
            onLayoutAsNeighbour={index === activeIndex ? undefined : zoom.reportNeighbourDrawn}
            onChromeLayout={index === activeIndex ? zoom.reportChromeDrawn : undefined}
          />
        ) : (
          <ImmersiveSlide
            active={index === activeIndex}
            build={slidesStaged ? reelSlideBuild({ itemId: item.id, active: index === activeIndex, builds }) : 'full'}
            /* Creating a player is the most expensive thing the reel mounts, so
               while the reel is still growing out of a tile the neighbours'
               players wait (see `neighbourPlayersAllowed`). The slide it opens on
               cannot wait at all: a player made only once the reel had opened left
               the landed picture standing still for as long as that player took to
               load. It loads under the tile's picture instead, held on its first
               frame until the reel opens (`ImmersiveMedia`) — and a slide the tile
               lent its playing video to has nothing to create at all. */
            prepareVideo={(index === activeIndex || neighbourPlayersAllowed) && Math.abs(index - activeIndex) <= 1 && (index === activeIndex || Math.abs(index - preparedVideoIndex) <= 1)}
            activeSlideRef={activeSlideRef}
            onLayoutAsNeighbour={index === activeIndex ? undefined : zoom.reportNeighbourDrawn}
            onChromeLayout={index === activeIndex ? zoom.reportChromeDrawn : undefined}
            // Only the slide that owns the playing video sees its id: the others keep
            // an unchanged null, so the swipe does not re-render them.
            activeVideoId={activeVideoId === item.id ? activeVideoId : null}
            authReturnTo={returnPathFor(item)}
            bottomInset={bottomInset}
            chromeHidden={actionsOpenItemId === item.id}
            height={height}
            item={item}
            initialSection={item.id === openedSection?.itemId ? openedSection.section : undefined}
            onActionsOpen={slideHandlers.onActionsOpen}
            onComments={slideHandlers.onComments}
            onCreatorOpen={slideHandlers.onCreatorOpen}
            pageKey={index === activeIndex ? position?.pageKey : undefined}
            mediaPageKey={index === activeIndex ? position?.mediaPageKey : undefined}
            onPageChange={slideHandlers.onPageChange}
            onHorizontalScrollToggle={setIsHorizontalScrolling}
            onSidewaysScroll={slidesStaged ? onSidewaysScroll : undefined}
            onLeaveWindow={slidesStaged ? forgetSlideBuild : undefined}
            onActiveChromeShift={setActiveChromeShift}
            onLeavesMedia={barBack ? setLeavingMediaItemId : undefined}
            onOwnerAction={slideHandlers.onOwnerAction}
            onRecreate={slideHandlers.onRecreate}
            onSave={slideHandlers.onSave}
            onShare={slideHandlers.onShare}
            onUnlockRemix={slideHandlers.onUnlockRemix}
            ownerActionPending={index === activeIndex ? ownerActionPending : null}
            remixLoading={remixingItemId === item.id}
            saveLoading={saveMutation.isPending && saveMutation.variables?.postId === item.showcasePostId}
            topInset={topInset}
            width={reelWidth}
            detailsPage={detailsPage}
          />
        ))}
        scrollEnabled={!overlayOpenItemId && !isHorizontalScrolling}
        showsVerticalScrollIndicator={false}
        style={{ flex: 1, backgroundColor: ground }}
        // Neighbouring slides mount on the UI thread, and a reel that is still
        // growing out of a tile cannot afford that thread: they wait for it to
        // land and for the slide's own rail to be drawn (`neighbourSlidesAllowed`),
        // by which time the reader has seen one page and no more.
        windowSize={neighbourSlidesAllowed ? IMMERSIVE_VERTICAL_LIST_TUNING.windowSize : 1}
      />
      {/* Status bars: "Obscure content under the status bar ... Be sure to keep
          the status bar readable." The reel is the app's one full-bleed screen,
          and the strip behind the clock is a blurred *cover* crop of the media,
          so on bright media it is white on white. Same scrim the four scrolling
          screens draw, in the same place in the tree: after the scroller, before
          any sheet. */}
      <MediaZoomChrome>
      <TopScrim topInset={topInset} over="media" />
      {/* Both buttons, like the slides' rails, mount once a zoom into the reel
          has landed (`useMediaZoomLanded`); the shade above is part of the
          picture the flight shows. */}
      {zoom.landed && zoom.drawn ? (
      // They sit on the media like the rail does, and slide off with it on the
      // way to Details instead of standing over that page's header.
      <Animated.View
        pointerEvents="box-none"
        style={{ position: 'absolute', inset: 0, transform: [{ translateX: activeChromeShift ?? 0 }] }}
      >
      {/* The details page draws its own header with its own way back; the
          reel's arrow would be a second back button that leaves the reel. */}
      {detailsOpenForActive || barBack ? null : (
        <ViewerTopControl label="Go back" onPress={zoom.dismiss} topInset={topInset} side="left">
          <IconShadow><BackGlyph size={appTheme.icon.feature} color="#ffffff" /></IconShadow>
        </ViewerTopControl>
      )}
      {/* Going full screen: "Continue to provide access to essential features and
          controls so people can complete their task without exiting full-screen
          mode." The reel is entered from a silent grid and is the only surface
          that makes a sound, so silencing it must not mean leaving it. */}
      {detailsOpenForActive || barBack ? null : (
        <ReelSoundControl items={items} settledIndex={activeIndex} handoff={handoffPage} topInset={topInset} />
      )}
      </Animated.View>
      ) : null}
      {/* Undo after Not interested or Hide. The reel has no tab bar, so it
          stands just above the safe area, over the caption, under the rail;
          part of the chrome, so a close into the tile fades it with the rest. */}
      <FeedUndoNotice
        notice={undoNotice}
        onDismiss={dismissUndoNotice}
        bottomOffset={bottomInset + appTheme.spacing.gap}
      />
      </MediaZoomChrome>
      <AppSchemeScope>
      {activeItem ? (
        <ViewerActionSheet
          item={activeItem}
          onClose={() => setActionsOpenItemId(null)}
          {...actionCallbacksFor(activeItem)}
          visible={actionsOpenItemId === activeItem.id}
        />
      ) : null}
      {!detailsPanel && activeItem?.canComment && activeItem.showcasePostId ? (
        <CommentsSheet
          key={activeItem.showcasePostId}
          authReturnTo={returnPathFor(activeItem)}
          postId={activeItem.showcasePostId}
          postCreatorId={activeItem.creatorId ?? null}
          commentCount={activeItem.commentCount}
          // A post the reel reached through a ranked feed credits its comments to that delivery.
          deliveryId={activeItem.recommendation?.deliveryId ?? null}
          initialReplyToId={commentsReplyToId}
          onClose={() => {
            setCommentsReplyToId(null);
            setCommentsOpenItemId(null);
          }}
          onCommentCountChange={(commentCount) => applyCommentCount(activeItem, commentCount)}
          visible={commentsOpenItemId === activeItem.id}
        />
      ) : null}
      <UnlockRemixPrompt
        authReturnTo={unlockRemixSheetItem ? returnPathFor(unlockRemixSheetItem) : undefined}
        bottomInset={bottomInset}
        item={unlockRemixSheetItem}
        onClose={() => setUnlockRemixOpenItemId(null)}
        onUnlocked={(item) => recreateItem(item, { afterUnlock: true })}
        priceNow={remixLinkPrice && remixLinkPrice.itemId === unlockRemixSheetItem?.id ? remixLinkPrice.priceUsdCents : null}
        visible={Boolean(unlockRemixOpenItemId)}
      />
      </AppSchemeScope>
      {/* Leading side, under Back: the trailing side of the badge row belongs to
          the slide's media counter, and the two used to be drawn on top of each
          other — the spinner from `topInset + 24`, the counter from a flat 68. */}
      {sourceQuery.isFetching && activeItem && refreshSpinnerDue ? (
        <MediaZoomChrome pointerEvents="none">
          <View style={{ position: 'absolute', top: viewerTopBadgeTop(topInset), left: 30 + stageSides.left }}>
            <ActivityIndicator color="rgba(255,255,255,0.72)" />
          </View>
        </MediaZoomChrome>
      ) : null}
    </View>
    </MediaZoomStage>
    {detailsPanel ? (
      // The closing slide is no post's: the panel stands empty beside it.
      activeItem && !onEndSlide ? (
        <ReelDetailsPanel
          item={activeItem}
          width={detailsPanel.panelWidth}
          inset={detailsPanel.panelInset}
          height={height}
          topInset={topInset}
          bottomInset={bottomInset}
          // In as the reel lands, out as its close sets off.
          landed={zoom.landed && zoom.drawn}
          closing={closing}
          reelStill={reelMotion.still}
          groundStyle={zoom.groundStyle}
          stageStyle={zoom.stageStyle}
          nativeZoom={zoom.nativeZoom}
          commentsOpen={commentsOpenItemId === activeItem.id}
          onOpenComments={() => {
            setCommentsReplyToId(null);
            setCommentsOpenItemId(activeItem.id);
          }}
          onCloseComments={() => {
            setCommentsReplyToId(null);
            setCommentsOpenItemId(null);
          }}
          authReturnTo={returnPathFor(activeItem)}
          deliveryId={activeItem.recommendation?.deliveryId ?? null}
          initialReplyToId={commentsReplyToId}
          initialSection={activeItem.id === openedSection?.itemId ? openedSection.section : undefined}
          mediaInView={mediaAtViewerPosition(activeItem, position)}
          onCommentCountChange={(commentCount) => applyCommentCount(activeItem, commentCount)}
          onActionsOpen={() => slideHandlers.onActionsOpen(activeItem.id)}
          onCreatorOpen={slideHandlers.onCreatorOpen}
          onRecreate={(item) => slideHandlers.onRecreate(immersiveItemForCreation(item, mediaAtViewerPosition(item, position)))}
          remixCreation={mediaAtViewerPosition(activeItem, position)?.creation ?? null}
          onSave={(item) => slideHandlers.onSave(item)}
          onShare={slideHandlers.onShare}
          remixLoading={remixingItemId === activeItem.id}
          saveLoading={saveMutation.isPending && saveMutation.variables?.postId === activeItem.showcasePostId}
        />
      ) : <ReelDetailsPanelGround width={detailsPanel.panelWidth} groundStyle={zoom.groundStyle} stageStyle={zoom.stageStyle} nativeZoom={zoom.nativeZoom} />
    ) : null}
    </View>
    </ViewerActionsMenuProvider>
    </ViewerGroundContext.Provider>
    </ViewerLeavingContext.Provider>
    </ViewerPlaybackContext.Provider>
    </ReelStageSidesContext.Provider>
  );
}

/**
 * The reel before its first post has arrived. It shows the tapped tile's own
 * picture meanwhile, at the size the slide will draw it — and the tile's own
 * playing video when the tile lent its player, drawn by a view of the same
 * player, so a zoom that lands before the data does lands on the clip the
 * reader was watching rather than on its poster or a spinner. The slide that
 * mounts takes that same player over, so nothing restarts. While UIKit's zoom
 * lands a second view lies under the first, as on the slide, so the frame the
 * first misses does not show the tile's picture (`MediaZoomLentVideo.landing`).
 */
function ViewerShell({ topInset, bottomInset, preview = null, video = null, post = null, panelWidth = 0, sides, children }: {
  topInset: number;
  bottomInset: number;
  /** The reel's pane's side insets (`reelStageSides`), which what the shell draws keeps clear of. */
  sides: SideInsets;
  preview?: ZoomPreview | null;
  video?: MediaZoomLentVideo | null;
  post?: ImmersivePreviewItem | null;
  /**
   * The details panel's width on an expanded window (lib/reel-panel-layout.ts):
   * the shell stands in the reel's pane beside the panel's place, so the reel
   * that replaces it does not move over.
   */
  panelWidth?: number;
  children: React.ReactNode;
}) {
  // Only over the tile's own picture: the post is drawn as the reel draws it.
  const chromePost = preview ? post : null;
  if (panelWidth > 0) {
    return (
      <View style={{ flex: 1, flexDirection: 'row', backgroundColor: '#000' }}>
        <ViewerShell topInset={topInset} bottomInset={bottomInset} preview={preview} video={video} post={post} sides={sides}>{children}</ViewerShell>
        <ReelDetailsPanelGround width={panelWidth} />
      </View>
    );
  }
  return (
    <ReelStageSidesContext.Provider value={sides}>
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#000', paddingTop: topInset, paddingBottom: bottomInset, paddingLeft: 24 + sides.left, paddingRight: 24 + sides.right }}>
      {preview ? <Image
        pointerEvents="none"
        source={{ uri: preview.url, cacheKey: preview.cacheKey ?? undefined }}
        recyclingKey={`viewer-loading:${preview.url}:${preview.cacheKey ?? ''}`}
        placeholder={preview.thumbhash ? { thumbhash: preview.thumbhash } : undefined}
        placeholderContentFit="contain"
        contentFit="contain"
        cachePolicy="memory-disk"
        priority="high"
        transition={0}
        style={{ position: 'absolute', inset: 0 }}
      /> : null}
      {video?.attached && video.landing ? (
        <FeedMediaFrame
          kind="video"
          player={video.video.player}
          backgroundColor="transparent"
          videoBackdrop="none"
          style={{ position: 'absolute', inset: 0 }}
        />
      ) : null}
      {video?.attached ? (
        <FeedMediaFrame
          kind="video"
          player={video.video.player}
          backgroundColor="transparent"
          videoBackdrop="none"
          style={{ position: 'absolute', inset: 0 }}
        />
      ) : null}
      {/* The rail, caption and top shade the reel will draw, drawn now from the
          post the tile handed over, so a first load that outlives the zoom does
          not land the reader on a bare picture with the menus arriving after it
          (filmed 2026-09-27: 0.58 s after the open began). They take no touches;
          the slide that replaces the shell answers them. The Back and sound
          controls over them are the reel's own, and work. */}
      {chromePost ? (
        <View pointerEvents="none" style={{ position: 'absolute', inset: 0 }}>
          <ZoomPostChrome post={chromePost} controls={false} />
        </View>
      ) : null}
      <ViewerTopControl label="Go back" onPress={leaveViewer} topInset={topInset} side="left">
        <IconShadow><BackGlyph size={appTheme.icon.feature} color="#ffffff" /></IconShadow>
      </ViewerTopControl>
      {chromePost && hasImmersiveAudibleMedia(chromePost) ? <SoundTopControl topInset={topInset} /> : null}
      {children}
    </View>
    </ReelStageSidesContext.Provider>
  );
}

/** The sound control's press: the one choice every clip in the reel plays by (lib/viewer-audio.ts). */
function toggleReelSound() {
  haptic.select();
  toggleViewerAudioMuted();
}

/** The reel's own round sound control, top right, saying which way it goes. */
function SoundTopControl({ topInset }: { topInset: number }) {
  const audioMuted = useViewerAudioMuted();
  return (
    <ViewerTopControl
      label={audioMuted ? 'Unmute video' : 'Mute video'}
      selected={audioMuted}
      onPress={toggleReelSound}
      topInset={topInset}
      side="right"
    >
      <IconShadow>
        {audioMuted
          ? <VolumeX size={appTheme.icon.feature} color="#ffffff" />
          : <Volume2 size={appTheme.icon.feature} color="#ffffff" />}
      </IconShadow>
    </ViewerTopControl>
  );
}

/**
 * The reel's sound control, there only while the post on the page that has
 * the screen can make a sound. That page is the one playback has been handed
 * to (lib/reel-chrome-page.ts), so the control comes and goes with the clip's
 * own sound as a swipe passes half way, and is drawn again alone: a swipe
 * from a clip to a picture left the clip's control up ~200 ms after the
 * picture landed (S24), and a clip's came ~190 ms late (audit, 2026-11-27).
 * Unmounted rather than faded, as before: a fade starting at half way would
 * still be going when the page lands.
 */
function ReelSoundControl({ items, settledIndex, handoff, topInset }: {
  items: ImmersivePreviewItem[];
  settledIndex: number;
  handoff: ReelHandoffPage;
  topInset: number;
}) {
  const page = useReelChromePage(handoff, settledIndex);
  return hasImmersiveAudibleMedia(items[page]) ? <SoundTopControl topInset={topInset} /> : null;
}

/**
 * iOS 26: the navigation bar's Mute (lib/viewer-native-back.ts), for the page
 * that has the screen, as `ReelSoundControl` is. Its own options, beside the
 * reel's: set from the reel's, it waited for the list to come to rest and the
 * reel to draw again, and stood at least 300 ms over the picture a swipe had
 * reached from a clip (iPhone 16e, 2026-11-27).
 */
function ReelBarSound({ items, settledIndex, handoff }: {
  items: ImmersivePreviewItem[];
  settledIndex: number;
  handoff: ReelHandoffPage;
}) {
  const page = useReelChromePage(handoff, settledIndex);
  const audible = hasImmersiveAudibleMedia(items[page]);
  const audioMuted = useViewerAudioMuted();
  const options = useMemo(
    () => viewerNativeBarSoundOptions(audible ? { muted: audioMuted, onPress: toggleReelSound } : null),
    [audible, audioMuted]
  );
  return <Stack.Screen options={options} />;
}

/** A post of writing in someone's lane or grid: what a page of notes gathers. */
function isReelNote(item: ImmersivePreviewItem) {
  return item.previewKind === 'text' && item.sourceType === 'showcase' && Boolean(item.showcasePostId);
}

function leaveViewer() {
  if (router.canGoBack()) {
    router.back();
    return;
  }
  router.replace('/(tabs)/showcase' as never);
}

/** Out of the reel to Explore, where a block made on a creator's page leaves it (`creator-profile-screen`). */
function leaveToExplore() {
  router.replace('/(tabs)/showcase' as never);
}

/** The entries of a list a removal takes out, each with the index it held. */
function indexedEntries<T>(list: readonly T[], taken: (entry: T) => boolean) {
  return list.flatMap((item, index) => (taken(item) ? [{ index, item }] : []));
}

/**
 * Puts entries a removal took out of a list back at the indices they held,
 * lowest first so each lands where it was before any of them left, as
 * `restoreShowcaseFeedItemsToInfiniteData` does for a lane's pages. One the
 * list holds again is not added twice.
 */
function putBackAtIndices<T extends { id: string }>(list: T[], removed: readonly { index: number; item: T }[]) {
  const held = new Set(list.map((entry) => entry.id));
  const returning: { index: number; item: T }[] = [];
  for (const entry of removed) {
    if (held.has(entry.item.id)) continue;
    held.add(entry.item.id);
    returning.push(entry);
  }
  if (!returning.length) return list;
  const next = [...list];
  for (const { index, item } of returning.sort((left, right) => left.index - right.index)) {
    next.splice(Math.min(index, next.length), 0, item);
  }
  return next;
}

/**
 * The page after a lane's last post: the end of the lane, or the page that
 * would have come next and failed, with its retry. The reel used to stop at
 * its last post with nothing to say why (audit 03-4).
 */
function ReelEndSlide({
  state,
  width,
  height,
  onRetry,
  onBack,
}: {
  state: ReelEndSlideState;
  width: number;
  height: number;
  onRetry: () => void;
  onBack: () => void;
}) {
  const theme = useAppTheme();
  const sides = useReelStageSides();
  return (
    <View style={{ width, height, alignItems: 'center', justifyContent: 'center', paddingLeft: 24 + sides.left, paddingRight: 24 + sides.right, backgroundColor: '#000' }}>
      {state === 'loading' ? (
        <ActivityIndicator accessibilityLabel="Loading more posts" color={theme.colors.primary} />
      ) : (
        <View style={{ width: '100%', maxWidth: 420, gap: 12 }}>
          {state === 'error' ? (
            <>
              <StatusBlock tone="danger" title="Couldn't load more posts" body="Check your connection and try again." />
              <SecondaryButton label="Try again" onPress={onRetry} />
            </>
          ) : (
            <>
              <StatusBlock title="You're all caught up" body="That's every post here for now." />
              <SecondaryButton label="Go back" onPress={onBack} />
            </>
          )}
        </View>
      )}
    </View>
  );
}

/** What the reel can ask of the slide the reader is on. */
interface ImmersiveSlideHandle {
  openDetails: () => void;
  showMedia: () => void;
}

// Memoised: the reel's renderItem gives a slide that did not change the same
// props on every viewer render (see `slideHandlers`), so it skips the render.
const ImmersiveSlide = memo(function ImmersiveSlide({
  active,
  build,
  initialSection,
  prepareVideo,
  activeSlideRef,
  onLayoutAsNeighbour,
  onChromeLayout,
  activeVideoId,
  authReturnTo,
  bottomInset,
  chromeHidden,
  height,
  item,
  onActionsOpen,
  onComments,
  onCreatorOpen,
  pageKey,
  mediaPageKey,
  onPageChange,
  onOwnerAction,
  onRecreate,
  onSave,
  onShare,
  onUnlockRemix,
  ownerActionPending,
  remixLoading,
  saveLoading,
  topInset,
  width,
  onHorizontalScrollToggle,
  onSidewaysScroll,
  onLeaveWindow,
  onActiveChromeShift,
  onLeavesMedia,
  detailsPage = true,
}: {
  active: boolean;
  /** How much of the slide is built (lib/reel-slide-build.ts); the slide in view is always whole. */
  build: ReelSlideBuild;
  /**
   * Whether the post's details are a page a swipe left reaches: false beside
   * the details panel of an expanded window (lib/reel-panel-layout.ts).
   */
  detailsPage?: boolean;
  initialSection?: PostDetailsSection;
  prepareVideo: boolean;
  activeSlideRef: MutableRefObject<ImmersiveSlideHandle | null>;
  /**
   * The slide on screen hands the reel how far its chrome has slid towards
   * Details, so the reel's Back and sound controls leave with the media too.
   */
  onActiveChromeShift?: (shift: Animated.AnimatedInterpolation<number> | null) => void;
  /** Told the post's id once its swipe leaves the media page for Details, and null when it is back. */
  onLeavesMedia?: (itemId: string | null) => void;
  /**
   * For a slide beside the one on screen: laid out means mounted and drawn,
   * which a reel growing out of a tile waits for before it is uncovered.
   */
  onLayoutAsNeighbour?: () => void;
  /**
   * For the slide on screen: its rail and caption, mounted once a zoom into the
   * reel has landed, have been laid out — the reel fades in with them.
   */
  onChromeLayout?: () => void;
  activeVideoId: string | null;
  /** Where sign-in should land the viewer back: this reel, on this item. */
  authReturnTo: string;
  bottomInset: number;
  /** Native glass controls otherwise composite above a taller modal sheet. */
  chromeHidden: boolean;
  height: number;
  item: ImmersivePreviewItem;
  onActionsOpen: ImmersiveSlideHandlers['onActionsOpen'];
  onComments: ImmersiveSlideHandlers['onComments'];
  onCreatorOpen: ImmersiveSlideHandlers['onCreatorOpen'];
  pageKey?: string;
  mediaPageKey?: string;
  onPageChange: (itemId: string, pageKey: string) => void;
  onOwnerAction: ImmersiveSlideHandlers['onOwnerAction'];
  onRecreate: (item: ImmersivePreviewItem, media?: ShowcaseMediaItem | null) => void;
  onSave: SaveItemHandler;
  onShare: (item: ImmersivePreviewItem) => void;
  onUnlockRemix: (item: ImmersivePreviewItem) => void;
  ownerActionPending?: string | null;
  remixLoading: boolean;
  saveLoading: boolean;
  topInset: number;
  width: number;
  onHorizontalScrollToggle?: (scrolling: boolean) => void;
  /**
   * The pages' drag and momentum (a snap, Back from Details scrolling them from
   * code), as they begin and end (Android: the reel builds nothing meanwhile).
   */
  onSidewaysScroll?: (event: ReelScrollEvent) => void;
  /** The slide has left the reel's window (Android: it forgets what it built). */
  onLeaveWindow?: (itemId: string) => void;
}) {
  const ground = useContext(ViewerGroundContext);
  // The system text size, which the rail's fit in a short window counts with.
  const { fontScale } = useWindowDimensions();
  const sides = useReelStageSides();
  // Where the chrome follows the media: the whole slide on a phone, the
  // picture's frame on a wider window (lib/reel-chrome-layout.ts), inside the
  // window's side insets. The progress bar keeps to it with the caption, as
  // `ReelSlideChrome` lays it out.
  const chromeProgress = useMemo(
    () => reelChromeLayoutFor(item, { width, height, topInset, bottomInset, fontScale, sides }, { detailsPage }).progress,
    [bottomInset, detailsPage, fontScale, height, item, sides, topInset, width],
  );
  // Joins the progress bar in this slide's chrome to the video playing on one
  // of its media pages (components/reel-progress-bar.tsx).
  const scrubber = useReelScrubberStore();
  // The bar's touch area reaches up to the touch areas of the caption's last row.
  const captionSlopBelow = reelCaptionSlopBelow(reelCaptionLastRow(item));
  const horizontalRef = useRef<FlatList<ImmersiveSlidePage>>(null);
  // The chrome and the pages take closures over this item; they are made once
  // per item here, so the memoised slide hands its children stable functions.
  const openActions = useCallback(() => onActionsOpen(item.id), [item.id, onActionsOpen]);
  const openComments = useMemo(
    () => (item.canComment ? () => onComments(item) : undefined),
    [item, onComments],
  );
  const ownerAction = useCallback((action: string) => onOwnerAction(action, item), [item, onOwnerAction]);
  const reducedMotion = useReducedMotion();
  // The rail, caption and double-tap heart are no part of the picture a zoom
  // into the reel flies, yet each of their views — the rail's icons alone are a
  // few dozen SVG views, drawn twice for their shadow — is created on the thread
  // that moves that picture: traced on an S24, mounting them with the reel cost
  // 15–29 ms frames in the flight's last stretch. They mount once it has landed,
  // under the still picture, and the reel is uncovered once they are laid out.
  const zoomLanded = useMediaZoomLanded();

  // The settled index drives what the *reel* believes — which page blocks video,
  // which one hardware back returns from — so it may only move once a page has
  // landed. The counter is feedback for the finger and has to answer sooner;
  // Gestures asks for feedback that "helps them predict its results".
  const [draggedPageIndex, setDraggedPageIndex] = useState(0);
  const [saveHeartPopTrigger, setSaveHeartPopTrigger] = useState(0);
  const nativePageRef = useRef<{ index: number; width: number } | null>(null);
  const doubleTapHeart = useDoubleTapSaveHeartAnimation({ height, width });
  const { user } = useAuth();
  const followTarget = getReelFollowTarget(item, user?.id ?? null);
  const follow = useCreatorFollow({
    creatorId: followTarget?.creatorId ?? null,
    enabled: active && Boolean(followTarget),
    // The post the Follow is pressed on, and the feed delivery that showed it.
    attribution: getReelFollowAttribution(item),
  });
  const [captionExpanded, setCaptionExpanded] = useState(false);
  useEffect(() => {
    setCaptionExpanded(false);
  }, [active, item.id]);
  const { toggle: toggleFollow } = follow;
  const onFollowPress = useCallback(() => {
    if (!user) {
      openSignUpSheet(router, authReturnTo);
      return;
    }
    toggleFollow();
  }, [authReturnTo, toggleFollow, user]);

  const pages = useMemo(() => buildImmersiveSlidePages(item, { detailsPage }), [detailsPage, item]);
  // A turn across an expanded window takes the details page out of the slide or
  // puts it back. The slide keeps the shape a phone draws it in, a pager with its
  // details page or a page alone, so its media page stays mounted and a clip
  // keeps its place through the turn instead of starting over (review of #1011).
  const paged = useMemo(() => buildImmersiveSlidePages(item).length > 1, [item]);
  const currentHorizontalIndex = Math.max(0, pages.findIndex((page) => slidePageKey(page) === pageKey));
  // Apply the requested page when the native scroll view is created, so Read
  // more never flashes the media page before its first layout.
  const [initialHorizontalOffset] = useState(() => ({ x: currentHorizontalIndex * width, y: 0 }));
  const currentPageIsDetails = isImmersiveDetailsSlidePageIndex(pages, currentHorizontalIndex);
  // The rail, caption and counter belong to the media, not to the screen: on
  // the way to Details they leave with the last media page, under the finger,
  // and come back with it. Between media pages of a carousel they stay put.
  // The scroll position is followed on the native side, so the chrome moves in
  // the same frame as the page it sits on.
  const [horizontalScrollX] = useState(() => new Animated.Value(initialHorizontalOffset.x, { useNativeDriver: true }));
  const detailsPageIndex = pages.findIndex((page) => page.type === 'details');
  const chromeShift = useMemo(() => (detailsPageIndex > 0
    ? horizontalScrollX.interpolate({
      inputRange: [(detailsPageIndex - 1) * width, detailsPageIndex * width],
      outputRange: [0, -width],
      extrapolate: 'clamp',
    })
    : null), [detailsPageIndex, horizontalScrollX, width]);
  // Where this slide's swipe stands against Details, for the navigation bar
  // (lib/viewer-native-back.ts); a slide opened on Details starts there.
  const [leavesMediaReport] = useState(() => createLeavesMediaReport({
    leaving: leavesMediaPage(initialHorizontalOffset.x, detailsPageIndex, width),
    active,
    onLeavesMedia,
  }));
  useEffect(() => {
    leavesMediaReport.update({ active, onLeavesMedia });
  });
  const onHorizontalScroll = useMemo(() => Animated.event(
    [{ nativeEvent: { contentOffset: { x: horizontalScrollX } } }],
    {
      useNativeDriver: true,
      listener: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        const offset = event.nativeEvent.contentOffset.x;
        const page = Math.round(offset / width);
        setDraggedPageIndex(Math.max(0, Math.min(pages.length - 1, page)));
        const leaving = leavesMediaPage(offset, detailsPageIndex, width);
        leavesMediaReport.scrolled(leaving, item.id);
      },
    },
  ), [detailsPageIndex, horizontalScrollX, item.id, leavesMediaReport, pages.length, width]);
  // A slide that becomes the active one says where its own swipe stands.
  useEffect(() => {
    if (active) leavesMediaReport.announce(item.id);
  }, [active, item.id, leavesMediaReport]);
  useEffect(() => {
    if (!active) return;
    onActiveChromeShift?.(chromeShift);
  }, [active, chromeShift, onActiveChromeShift]);
  // On a post of several creations the details page's Remix starts from the creation that was in
  // view when it was opened: the media page the slide remembers (`lib/post-creations.ts`).
  const rememberedMediaPage = pages.find((page) => slidePageKey(page) === mediaPageKey);
  const rememberedMedia = rememberedMediaPage?.type === 'media' ? rememberedMediaPage.mediaItem : null;
  const recreateFromDetails = (target: ImmersivePreviewItem) => onRecreate(immersiveItemForCreation(target, rememberedMedia));
  // Details pauses the remembered media page without discarding its frame.
  const preparedMediaIndex = currentPageIsDetails
    ? Math.max(0, pages.findIndex((page) => slidePageKey(page) === mediaPageKey))
    : currentHorizontalIndex;
  const updateCurrentHorizontalIndex = useCallback((pageIndex: number) => {
    if (!active || !pages[pageIndex]) return;
    nativePageRef.current = { index: pageIndex, width };
    setDraggedPageIndex(pageIndex);
    onPageChange(item.id, slidePageKey(pages[pageIndex]));
  }, [active, item.id, onPageChange, pages, width]);

  const openDetailsPage = useCallback(() => {
    const detailsIndex = pages.findIndex((page) => page.type === 'details');
    if (detailsIndex < 0) return;

    updateCurrentHorizontalIndex(detailsIndex);
    horizontalRef.current?.scrollToIndex({ index: detailsIndex, animated: !reducedMotion });
  }, [pages, reducedMotion, updateCurrentHorizontalIndex]);

  const showMediaPage = useCallback(() => {
    const index = Math.max(0, pages.findIndex((page) => slidePageKey(page) === mediaPageKey));
    updateCurrentHorizontalIndex(index);
    horizontalRef.current?.scrollToIndex({ index, animated: !reducedMotion });
  }, [mediaPageKey, pages, reducedMotion, updateCurrentHorizontalIndex]);

  // Only the active slide answers the reel. A neighbour that the list keeps
  // mounted must never be scrolled from outside: activation resets its page
  // position, and only the active row owns the viewer navigation handle.
  useEffect(() => {
    if (!active) return;
    const handle: ImmersiveSlideHandle = { openDetails: openDetailsPage, showMedia: showMediaPage };
    activeSlideRef.current = handle;
    return () => {
      if (activeSlideRef.current === handle) activeSlideRef.current = null;
    };
  }, [active, activeSlideRef, openDetailsPage, showMediaPage]);

  useEffect(() => {
    if (nativePageRef.current?.index === currentHorizontalIndex && nativePageRef.current.width === width) return;
    const frame = requestAnimationFrame(() => {
      nativePageRef.current = { index: currentHorizontalIndex, width };
      setDraggedPageIndex(currentHorizontalIndex);
      horizontalRef.current?.scrollToIndex({ index: currentHorizontalIndex, animated: false });
    });
    return () => cancelAnimationFrame(frame);
  }, [active, currentHorizontalIndex, width]);

  const videoPlaybackActive = active && activeVideoId === item.id && !currentPageIsDetails;
  const saveFromDoubleTap = useCallback((position: DoubleTapSavePosition) => {
    doubleTapHeart.play(position);
    setSaveHeartPopTrigger((current) => current + 1);
    haptic.light();
    if (!canSaveViewerItemOnDoubleTap({
      canSave: item.canSave,
      isSaved: item.isSaved,
      saveLoading,
    })) return;
    onSave(item, 'double-tap');
  }, [doubleTapHeart, item, onSave, saveLoading]);

  // Leaving the reel's window, the slide forgets what it built, so it comes back a shell.
  useEffect(() => () => onLeaveWindow?.(item.id), [item.id, onLeaveWindow]);
  // Every mounted slide keeps its rail and caption drawn. Hiding the neighbours'
  // chrome at rest (`display: none`, shown again as a drag began) took ~2 ms
  // off each resting video frame, which has 33 ms to spare, but showing it again
  // was a layout pass over both neighbours' chrome at the first touch: on an S24
  // the reel followed the finger after a median 47 ms with the hiding and 33 ms
  // without (alternated runs, 2026-09-24).
  // A slide built as a shell draws its media page alone until the reel rests.
  const chromeBuilt = isReelSlideBuiltTo(build, 'chrome');
  const detailsBuilt = isReelSlideBuiltTo(build, 'details1');
  const renderChrome = () => (zoomLanded && !chromeHidden && chromeBuilt ? (
    <View pointerEvents="box-none" onLayout={onChromeLayout} style={{ position: 'absolute', inset: 0 }}>
      {/* Always the same wrapper, so a post that gains or loses its Details
          page keeps its chrome mounted. */}
      <Animated.View
        pointerEvents="box-none"
        // Moved off the screen while Details is up, so out of reach of a
        // screen reader as well as of a finger.
        accessibilityElementsHidden={currentPageIsDetails}
        importantForAccessibility={currentPageIsDetails ? 'no-hide-descendants' : 'auto'}
        style={{ position: 'absolute', inset: 0, transform: [{ translateX: chromeShift ?? 0 }] }}
      >
        {/* The rail and caption step aside while the progress bar is dragged. */}
        <ReelScrubChromeFade store={scrubber}>{renderOverlays()}</ReelScrubChromeFade>
        {/* Outside the fade, so it stays while the rail and caption step
            aside (their shade goes with them: the time it shows while dragged
            sits on a chip of its own). It has nothing to draw until a video on
            this slide plays. */}
        <MediaZoomChrome>
          <ReelProgressBar store={scrubber} bottomInset={bottomInset} captionSlopBelow={captionSlopBelow} frame={chromeProgress} />
        </MediaZoomChrome>
      </Animated.View>
      <DoubleTapSaveHeart
        opacity={doubleTapHeart.opacity}
        palette={doubleTapHeart.palette}
        position={doubleTapHeart.position}
        scale={doubleTapHeart.scale}
      />
    </View>
  ) : null);

  const renderOverlays = () => {
    // With a Details page the chrome stays mounted there, slid off with the
    // media, so a swipe back brings it in with the page rather than after it.
    if (currentPageIsDetails && !chromeShift) {
      return null;
    }

    // No pill while whom the reader follows is not known, on this slide or on
    // one beside it (`follow.loading`): never "Follow" for a creator they may
    // follow. Gone or there, it moves nothing else: the creator row keeps the
    // avatar's height, and the pill sits after the name. A signed-out reader
    // always has it, to sign up.
    const showFollowPill = Boolean(followTarget) && (!user || !follow.loading);

    // Rail, caption and scrims ride inside the zoom window with the media, so
    // they are revealed as it opens instead of arriving after it.
    return (
      <MediaZoomChrome>
        <ReelSlideChrome
          item={item}
          width={width}
          height={height}
          fontScale={fontScale}
          detailsPage={detailsPage}
          topInset={topInset}
          bottomInset={bottomInset}
          pageIndex={draggedPageIndex}
          follow={showFollowPill
            ? { following: Boolean(user) && follow.following, pending: follow.pending, onPress: onFollowPress }
            : null}
          captionExpanded={captionExpanded}
          onToggleCaption={() => setCaptionExpanded((current) => !current)}
          saveLoading={saveLoading}
          saveHeartPopTrigger={saveHeartPopTrigger}
          remixLoading={remixLoading}
          ownerActionPending={ownerActionPending}
          onSave={onSave}
          onComments={openComments}
          onShare={onShare}
          onOpenDetails={openDetailsPage}
          onUnlockRemix={onUnlockRemix}
          onRecreate={onRecreate}
          onOwnerAction={ownerAction}
          onActionsOpen={openActions}
          actionsMenuEnabled={active}
          onCreatorOpen={onCreatorOpen}
        />
      </MediaZoomChrome>
    );
  };

  if (!paged) {
    return (
      <ReelScrubberContext.Provider value={scrubber}>
      <View collapsable={false} onLayout={onLayoutAsNeighbour} accessibilityElementsHidden={!active} importantForAccessibility={active ? 'auto' : 'no-hide-descendants'} style={{ width, height }}>
        <MediaSlidePage
          active={videoPlaybackActive}
          slideActive={active}
          onScreen={active}
          prepareVideo={prepareVideo}
          authReturnTo={authReturnTo}
          bottomInset={bottomInset}
          detailsPage={detailsPage}
          height={height}
          item={item}
          initialSection={initialSection}
          onRecreate={onRecreate}
          onSave={onSave}
          onDoubleTapSave={saveFromDoubleTap}
          onShare={onShare}
          page={pages[0] ?? { type: 'text' }}
          remixLoading={remixLoading}
          saveLoading={saveLoading}
          topInset={topInset}
          width={width}
        />
        {renderChrome()}
      </View>
      </ReelScrubberContext.Provider>
    );
  }

  return (
    <ReelScrubberContext.Provider value={scrubber}>
    <View collapsable={false} onLayout={onLayoutAsNeighbour} accessibilityElementsHidden={!active} importantForAccessibility={active ? 'auto' : 'no-hide-descendants'} style={{ width, height, backgroundColor: ground }}>
      <Animated.FlatList
        ref={horizontalRef}
        data={pages}
        decelerationRate="fast"
        getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
        horizontal
        keyboardShouldPersistTaps="handled"
        initialNumToRender={IMMERSIVE_HORIZONTAL_LIST_TUNING.initialNumToRender}
        initialScrollIndex={currentHorizontalIndex}
        contentOffset={initialHorizontalOffset}
        keyExtractor={slidePageKey}
        maxToRenderPerBatch={IMMERSIVE_HORIZONTAL_LIST_TUNING.maxToRenderPerBatch}
        onScroll={onHorizontalScroll}
        onScrollBeginDrag={() => {
          onHorizontalScrollToggle?.(true);
          onSidewaysScroll?.('dragBegan');
        }}
        onScrollEndDrag={() => {
          onHorizontalScrollToggle?.(false);
          onSidewaysScroll?.('dragEnded');
        }}
        // Back from Details scrolls from code: Android animates the page for 250 ms,
        // with a momentum begin as it starts and an end when it stops.
        onMomentumScrollBegin={() => onSidewaysScroll?.('momentumBegan')}
        scrollEventThrottle={16}
        onMomentumScrollEnd={(event) => {
          const page = Math.round(event.nativeEvent.contentOffset.x / width);
          updateCurrentHorizontalIndex(Math.max(0, Math.min(pages.length - 1, page)));
          onHorizontalScrollToggle?.(false);
          onSidewaysScroll?.('momentumEnded');
        }}
        onScrollToIndexFailed={({ index }) => {
          requestAnimationFrame(() => {
            horizontalRef.current?.scrollToOffset({ offset: width * index, animated: false });
          });
        }}
        pagingEnabled
        removeClippedSubviews={false}
        renderItem={({ item: page, index: pageIndex }) => (page.type === 'details' && !detailsBuilt ? (
          // Built while the reel rests, long before the reader can reach it.
          <View style={{ width, height, backgroundColor: ground }} />
        ) : (
          <View collapsable={false} accessibilityElementsHidden={!active || currentHorizontalIndex !== pageIndex} importantForAccessibility={active && currentHorizontalIndex === pageIndex ? 'auto' : 'no-hide-descendants'} style={{ width, height }}>
          <MediaSlidePage
            active={active && currentHorizontalIndex === pageIndex && (page.type !== 'media' || videoPlaybackActive)}
            slideActive={active}
            // The page on screen is where the zoom's close shrinks the reel out of.
            zoomTarget
            detailsParts={reelSlideDetailsParts(build)}
            onScreen={active && currentHorizontalIndex === pageIndex}
            prepareVideo={prepareVideo && preparedMediaIndex === pageIndex}
            authReturnTo={authReturnTo}
            bottomInset={bottomInset}
            detailsPage={detailsPage}
            height={height}
            item={item}
            initialSection={initialSection}
            onActionsOpen={openActions}
            onComments={openComments}
            onCreatorOpen={onCreatorOpen}
            onRecreate={page.type === 'details' ? recreateFromDetails : onRecreate}
            mediaInView={page.type === 'details' ? rememberedMedia : null}
            remixCreation={page.type === 'details' ? rememberedMedia?.creation ?? null : null}
            onSave={onSave}
            onDoubleTapSave={saveFromDoubleTap}
            onShare={onShare}
            onShowMedia={showMediaPage}
            page={page}
            remixLoading={remixLoading}
            saveLoading={saveLoading}
            topInset={topInset}
            width={width}
          />
          </View>
        ))}
        // Beside the details panel a slide may be its media page alone, with
        // nowhere to go sideways.
        scrollEnabled={active && pages.length > 1}
        showsHorizontalScrollIndicator={false}
        style={{ width, height, backgroundColor: ground }}
        windowSize={IMMERSIVE_HORIZONTAL_LIST_TUNING.windowSize}
      />
      {renderChrome()}
    </View>
    </ReelScrubberContext.Provider>
  );
});

function useDoubleTapSaveHeartAnimation({
  height,
  width,
}: {
  height: number;
  width: number;
}) {
  const reducedMotion = useReducedMotion();
  const [playCount, setPlayCount] = useState(0);
  const nextPlayCountRef = useRef(0);
  const [opacity] = useState(() => new Animated.Value(0));
  const [position] = useState(() => new Animated.ValueXY({
    x: width / 2,
    y: height / 2,
  }));
  const [scale] = useState(() => new Animated.Value(1));
  const animationRef = useRef<ReturnType<typeof Animated.sequence> | null>(null);

  useEffect(() => () => {
    animationRef.current?.stop();
  }, []);

  const play = useCallback((tapPosition: DoubleTapSavePosition) => {
    const spec = getDoubleTapSaveHeartAnimationSpec(reducedMotion);
    position.setValue(getDoubleTapSaveHeartPosition({
      ...tapPosition,
      width,
      height,
      heartSize: DOUBLE_TAP_SAVE_HEART_SIZE,
    }));
    const currentPlayCount = nextPlayCountRef.current;
    setPlayCount(currentPlayCount);
    nextPlayCountRef.current = currentPlayCount + 1;
    animationRef.current?.stop();
    opacity.setValue(0);
    scale.setValue(spec.startScale);

    const animation = Animated.sequence([
      Animated.parallel([
        Animated.timing(opacity, {
          toValue: 1,
          duration: spec.entryDurationMs,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(scale, {
          toValue: spec.peakScale,
          duration: spec.entryDurationMs,
          easing: reducedMotion ? Easing.linear : Easing.out(Easing.back(1.35)),
          useNativeDriver: true,
        }),
      ]),
      Animated.timing(scale, {
        toValue: spec.settleScale,
        duration: spec.settleDurationMs,
        easing: reducedMotion ? Easing.linear : Easing.inOut(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.timing(scale, {
        toValue: spec.restingScale,
        duration: spec.reboundDurationMs,
        easing: reducedMotion ? Easing.linear : Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
      Animated.delay(spec.holdDurationMs),
      Animated.parallel([
        Animated.timing(opacity, {
          toValue: 0,
          duration: spec.exitDurationMs,
          easing: Easing.in(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(scale, {
          toValue: spec.exitScale,
          duration: spec.exitDurationMs,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
      ]),
    ]);

    animationRef.current = animation;
    animation.start(() => {
      if (animationRef.current === animation) {
        animationRef.current = null;
      }
    });
  }, [height, opacity, position, reducedMotion, scale, width]);

  return useMemo(() => ({
    opacity,
    palette: getDoubleTapSaveHeartPalette(playCount),
    play,
    position,
    scale,
  }), [opacity, play, playCount, position, scale]);
}

function DoubleTapSaveHeart({
  opacity,
  palette,
  position,
  scale,
}: {
  opacity: Animated.Value;
  palette: ReturnType<typeof getDoubleTapSaveHeartPalette>;
  position: Animated.ValueXY;
  scale: Animated.Value;
}) {
  const gradientId = useId().replace(/:/g, '');

  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', inset: 0 }}
    >
      <Animated.View
        style={{
          position: 'absolute',
          left: -DOUBLE_TAP_SAVE_HEART_SIZE / 2,
          top: -DOUBLE_TAP_SAVE_HEART_SIZE / 2,
          width: DOUBLE_TAP_SAVE_HEART_SIZE,
          height: DOUBLE_TAP_SAVE_HEART_SIZE,
          opacity,
          transform: [
            { translateX: position.x },
            { translateY: position.y },
            { scale },
          ],
          shadowColor: '#000000',
          shadowOffset: { width: 0, height: 3 },
          shadowOpacity: 0.22,
          shadowRadius: 6,
          elevation: 7,
        }}
      >
        <Svg height={DOUBLE_TAP_SAVE_HEART_SIZE} viewBox="0 0 24 24" width={DOUBLE_TAP_SAVE_HEART_SIZE}>
          <Defs>
            <SvgLinearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
              <Stop offset="0" stopColor={palette.startColor} />
              <Stop offset="1" stopColor={palette.endColor} />
            </SvgLinearGradient>
          </Defs>
          <Path
            d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78a5.5 5.5 0 0 0 1.06-8.84Z"
            fill={`url(#${gradientId})`}
          />
        </Svg>
      </Animated.View>
    </View>
  );
}

/** A media or details page draws no plate; it is handed the phone's, unused. */
const PHONE_PLATE = compactReelChromeLayout(0).plate;

function MediaSlidePage({
  active,
  detailsPage = true,
  detailsParts,
  initialSection,
  slideActive,
  zoomTarget = false,
  onScreen = false,
  prepareVideo,
  authReturnTo,
  bottomInset,
  height,
  item,
  onActionsOpen,
  onComments,
  onCreatorOpen,
  onDoubleTapSave,
  onRecreate,
  mediaInView = null,
  remixCreation = null,
  onSave,
  onShare,
  onShowMedia,
  page,
  remixLoading,
  saveLoading,
  topInset,
  width,
}: {
  active: boolean;
  /** False beside the details panel, where the rail draws no Details (lib/reel-panel-layout.ts). */
  detailsPage?: boolean;
  /** How many parts of a details page to draw (lib/reel-slide-build.ts); whole when left out. */
  detailsParts?: number;
  initialSection?: PostDetailsSection;
  /** The reader is on this slide, overlays included -- see ActiveVideo's rewind. */
  slideActive: boolean;
  /** While on screen, this page marks where the zoom's close shrinks out of (iOS 18). */
  zoomTarget?: boolean;
  /**
   * This page is the one on screen, on the slide the reader is on: a media page
   * draws the tapped tile's picture there until its own has painted.
   */
  onScreen?: boolean;
  prepareVideo: boolean;
  /** Where the Details page's "Sign in to unlock" comes back to. */
  authReturnTo: string;
  bottomInset: number;
  height: number;
  item: ImmersivePreviewItem;
  onActionsOpen?: () => void;
  onComments?: () => void;
  onCreatorOpen?: (item: ImmersivePreviewItem) => void;
  onDoubleTapSave: (position: DoubleTapSavePosition) => void;
  onRecreate: (item: ImmersivePreviewItem) => void;
  /** For the details page: the picture the reader came from. */
  mediaInView?: ShowcaseMediaItem | null;
  /** For the details page of a post of several creations: the creation its Remix starts from. */
  remixCreation?: PostMediaCreation | null;
  onSave: (item: ImmersivePreviewItem) => void;
  onShare: (item: ImmersivePreviewItem) => void;
  /** The details page's way back: the media page of the same slide. */
  onShowMedia?: () => void;
  page: ImmersiveSlidePage;
  remixLoading: boolean;
  saveLoading: boolean;
  topInset: number;
  width: number;
}) {
  const ground = useContext(ViewerGroundContext);
  const { fontScale } = useWindowDimensions();
  // Inside the window's side insets: the plate and the details page's text
  // keep clear of them, the picture runs under them (W8).
  const sides = useReelStageSides();
  // A written, audio or status page draws its plate in the frame the chrome
  // follows: the phone's 22pt and 90pt, or a phone's width beside the rail on
  // a wider window (lib/reel-chrome-layout.ts). Worked out for those pages only.
  const plate = page.type === 'text' || page.type === 'audio' || page.type === 'status'
    ? reelChromeLayoutFor(item, { width, height, topInset, bottomInset, fontScale, sides }, { detailsPage }).plate
    : PHONE_PLATE;
  return (
    <View style={{ width, height, backgroundColor: ground }}>
      {page.type === 'details' ? (
        <PostDetailsPage
          active={active}
          parts={detailsParts}
          authReturnTo={authReturnTo}
          bottomInset={bottomInset}
          height={height}
          item={item}
          initialSection={initialSection}
          mediaInView={mediaInView}
          onActionsOpen={onActionsOpen}
          onBack={onShowMedia}
          onComments={onComments}
          onCreatorOpen={onCreatorOpen}
          onRecreate={onRecreate}
          remixCreation={remixCreation}
          onSave={onSave}
          onShare={onShare}
          remixLoading={remixLoading}
          saveLoading={saveLoading}
          sideInsets={sides}
          topInset={topInset}
          width={width}
        />
      ) : page.type === 'text' ? (
        <TextSlide item={item} width={width} height={height} plate={plate} />
      ) : page.type === 'audio' ? (
        <AudioSlide item={item} active={active} width={width} height={height} plate={plate} />
      ) : page.type === 'status' ? (
        <StatusSlide item={item} width={width} height={height} plate={plate} />
      ) : (
        <ImmersiveMedia
          postId={item.id}
          mediaItem={page.mediaItem}
          active={active}
          slideActive={slideActive}
          zoomTarget={zoomTarget}
          onScreen={onScreen}
          prepareVideo={prepareVideo}
          onDoubleTapSave={onDoubleTapSave}
          width={width}
          height={height}
        />
      )}
    </View>
  );
}


/**
 * The reel's "this is not playing" mark. It was drawn inline four times in this
 * file at three different treatments — with a hairline border and without, and
 * with an optical nudge on one of them — which Icons rules out: "all interface
 * icons in your app need to use a consistent size, level of detail, stroke
 * thickness (or weight), and perspective". The glyph is centred optically here,
 * once, because a triangle's visual centre is left of its bounding box.
 */
function ViewerPlayBadge() {
  return (
    <View pointerEvents="none" style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center' }}>
      <View
        style={{
          width: VIEWER_PLAY_BADGE_SIZE,
          height: VIEWER_PLAY_BADGE_SIZE,
          borderRadius: VIEWER_PLAY_BADGE_SIZE / 2,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: 'rgba(0,0,0,0.42)',
          borderWidth: 1,
          borderColor: 'rgba(255,255,255,0.15)',
        }}
      >
        <Play size={appTheme.icon.hero} color="#fff" fill="#fff" style={{ marginLeft: 3 }} />
      </View>
    </View>
  );
}

function ImmersiveMedia({
  postId,
  mediaItem,
  active,
  slideActive,
  zoomTarget = false,
  onScreen = false,
  prepareVideo,
  onDoubleTapSave,
  width,
  height,
}: {
  postId: string;
  mediaItem: ShowcaseMediaItem;
  active: boolean;
  slideActive: boolean;
  /** While on screen, this page marks where the zoom's close shrinks out of (iOS 18). */
  zoomTarget?: boolean;
  /** This page is the one on screen, on the slide the reader is on; see `MediaSlidePage`. */
  onScreen?: boolean;
  prepareVideo: boolean;
  onDoubleTapSave: (position: DoubleTapSavePosition) => void;
  width: number;
  height: number;
}) {
  const handleDoublePress = useCallback((event: GestureResponderEvent) => {
    onDoubleTapSave({
      x: event.nativeEvent.locationX,
      y: event.nativeEvent.locationY,
    });
  }, [onDoubleTapSave]);
  // A display rendition that will not load falls back to the original rather
  // than leaving the slide on a retry tile (audit C2).
  const [failedDisplayUrl, setFailedDisplayUrl] = useState<string | null>(null);
  const isFocused = useIsFocused();
  // While the reel is growing out of a tile it carries that tile's picture;
  // this is the slide saying it has drawn its own, so the copy can go.
  const reportPainted = useMediaZoomPaintReport();
  const zoomOpened = useMediaZoomOpened();
  const reportSlidePainted = useCallback(() => {
    if (slideActive) reportPainted();
  }, [reportPainted, slideActive]);
  // While the reel grows out of a tile, this slide's player loads under the
  // tile's picture and holds its first frame — the frame the poster is — so the
  // landing uncovers the same picture, which then starts moving. Played any
  // earlier it would be some frames on by then, and the tile's copy fading over
  // it would show the clip twice. A player the tile lent is moving already, and
  // carries on.
  const playbackUrl = getShowcasePlaybackUrl(mediaItem);
  const lentVideo = useMediaZoomLentVideo(playbackUrl);
  // It starts a frame after the reel begins to be uncovered. By then what the
  // landing mounts — the rail, the caption, the neighbouring slides and their
  // players, which hold the UI thread — has been laid out, so the clip does not
  // stall on its first frames. Waiting until the reel had opened also held the
  // first frame through the uncovering fade, which shows that same frame, and a
  // player's next frame takes about the fade's length to arrive anyway. A slide
  // mounted once the reel is uncovered has nothing to wait for.
  const zoomUncovering = useMediaZoomUncovering();
  const [openingDrawn, setOpeningDrawn] = useState(() => zoomOpened || zoomUncovering.uncovered());
  const holdsItsPlayer = mediaItem.mediaKind === 'video' && lentVideo === null;
  useEffect(() => {
    // Only a slide holding its own player waits: rendering every slide again
    // as the reel is uncovered would land in the very stretch it avoids.
    if (!holdsItsPlayer || openingDrawn) return undefined;
    let frame = 0;
    const start = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setOpeningDrawn(true));
    };
    const unsubscribe = zoomUncovering.subscribe(start);
    if (zoomOpened || zoomUncovering.uncovered()) start();
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
    };
  }, [holdsItsPlayer, openingDrawn, zoomOpened, zoomUncovering]);
  const videoActive = active && (openingDrawn || lentVideo !== null);

  // The bands around a picture that does not fill the slide are plain black
  // (components/letterbox-bands.tsx). They take the frame's backdrop slot, under
  // the picture. A picture of unknown shape gets the frame's own black backdrop.
  const declaredAspectRatio = mediaItemAspectRatio(mediaItem);
  const mediaAspectRatio = useDecodedImageAspectRatio(
    declaredAspectRatio,
    showcaseMediaZoomPreview(mediaItem)?.url,
    mediaItem.mediaKind === 'image' ? resolveShowcaseViewerImageSource(mediaItem, failedDisplayUrl).url : null,
  );
  // Black bands around a picture that does not fill the page: none while the
  // reel's ground is clear, where the stage's own ground is the black.
  const ground = useContext(ViewerGroundContext);
  const groundClear = ground !== REEL_GROUND;
  const letterboxBands = mediaAspectRatio && !groundClear ? (
    <LetterboxBands frame={{ width, height }} aspectRatio={mediaAspectRatio} />
  ) : null;

  // Where the media sits on the page, for UIKit's zoom to grow the tile into
  // and shrink the reel back out of (lib/apple-zoom.ts).
  const zoomTargetRect = zoomTarget && onScreen ? <AppleZoomTarget rect={mediaRectInScreen({ width, height }, mediaAspectRatio)} /> : null;

  // The thumbhash shown while the picture loads goes in the picture's own place:
  // drawn across the page at its own, approximate shape, it stood out above and
  // below a 3:4, 3:2 or 5:4 picture (see `StableMediaImage`). Only from the
  // declared size, which a slide keeps for its life; a decoded size arrives
  // mid-load and would make the image start over.
  const placeholderFrame = declaredAspectRatio ? mediaRectInScreen({ width, height }, declaredAspectRatio) : null;

  // The tapped tile's picture, over this page's own until that has painted,
  // when the reel opened on this post. It goes straight over the picture, so
  // everything drawn over that — the video's view, its badges, and the rail,
  // caption and Back the slide and the reel add on top — is over it as well.
  const carriedPicture = onScreen ? <MediaZoomCarriedPicture itemId={postId} /> : null;

  if (mediaItem.mediaKind === 'video') {
    return (
      <View style={{ width, height, backgroundColor: ground }}>
        {zoomTargetRect}
        {/* This image stays mounted while players enter and leave the prepared
            range. Even a fast swipe that outruns decoding keeps a sharp poster
            under the transparent video surface instead of flashing its backdrop. */}
        {mediaItem.previewUrl ? (
          <FeedMediaFrame
            kind="image"
            // The clip's own loading sparkles say it is loading; a pencil on its poster would draw under them.
            loadingSketch={false}
            onImageDisplay={reportSlidePainted}
            url={mediaItem.previewUrl}
            backgroundColor={ground}
            imageBackdrop={groundClear ? 'none' : 'solid'}
            imageBackdropContent={letterboxBands}
            cacheKey={mediaItem.preview?.cacheKey ?? mediaItem.previewCacheKey}
            thumbhash={mediaItem.preview?.thumbhash ?? mediaItem.previewThumbhash}
            placeholderFrame={placeholderFrame}
            transition={0}
            recyclingKey={`viewer:${mediaItem.id}`}
            style={{ position: 'absolute', width, height }}
          />
        ) : null}
        {carriedPicture}
        {prepareVideo && mediaItem.url ? (
          <ActiveVideo
            key={mediaItem.id}
            postId={postId}
            active={videoActive}
            slideActive={slideActive}
            url={playbackUrl}
            onDoublePress={handleDoublePress}
            width={width}
            height={height}
          />
        ) : (
          <DoubleTapPressable
            accessible={false}
            onDoublePress={handleDoublePress}
            style={{ width, height }}
          >
            {/* No badge over a reel that is still growing: its player is on the
                way, and a paused mark there reads as a stalled video. */}
            {zoomOpened ? <ViewerPlayBadge /> : null}
          </DoubleTapPressable>
        )}
      </View>
    );
  }

  if (mediaItem.url) {
    const image = resolveShowcaseViewerImageSource(mediaItem, failedDisplayUrl);
    return (
      <DoubleTapPressable
        accessible={false}
        onDoublePress={handleDoublePress}
        style={{ width, height }}
      >
        <FeedMediaFrame
          kind="image"
          onImageDisplay={reportSlidePainted}
          url={image.url}
          backgroundColor={ground}
          imageBackdrop={groundClear ? 'none' : 'solid'}
          imageBackdropContent={letterboxBands}
          cacheKey={image.cacheKey}
          thumbhash={mediaItem.preview?.thumbhash ?? mediaItem.previewThumbhash}
          placeholderFrame={placeholderFrame}
          onImageError={image.rendition === 'display' ? () => setFailedDisplayUrl(image.url) : undefined}
          // The page on screen, on a focused reel: a covered screen's views are
          // detached and cannot start loading, so they are not timed.
          watchdog={active && isFocused}
          diagnosticsSurface="viewer"
          // The zoom stage owns the reveal. onDisplay fires when the native
          // fade starts, so another fade here exposes a partly transparent
          // image as the carried preview disappears.
          transition={0}
          recyclingKey={`viewer:${mediaItem.id}`}
          style={{ width, height }}
        />
        {carriedPicture}
        {zoomTargetRect}
      </DoubleTapPressable>
    );
  }

  return (
    <DoubleTapPressable
      accessible={false}
      onDoublePress={handleDoublePress}
      style={{ width, height, backgroundColor: '#07070c' }}
    >
      <View style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center' }}>
        <ImageOff size={34} color="rgba(255,255,255,0.68)" />
      </View>
    </DoubleTapPressable>
  );
}

type ActiveVideoProps = {
  postId: string;
  active: boolean;
  slideActive: boolean;
  url: string;
  onDoublePress: (event: GestureResponderEvent) => void;
  width: number;
  height: number;
};

/**
 * What a load tried again by itself takes over from the attempt that failed:
 * whether it may play, read from the failed attempt's gate as the next one
 * starts (so a trip out of the app meanwhile still counts), and where the
 * clip had got to.
 */
type ViewerVideoCarry = { allowed: () => boolean; currentTime: number };

type VideoAttemptFailure = {
  cause: VideoLoadFailureCause;
  kind: PlaybackStartKind;
  /** The attempt that failed: one that is over is not told. */
  attempt: number;
  carry: ViewerVideoCarry;
};

type ActiveVideoAttemptProps = ActiveVideoProps & {
  attempt: number;
  /** Whether this attempt goes around expo-video's cache (lib/video-load-recovery.ts), read when it starts. */
  uncached: boolean;
  /** Whether the next attempt starts by itself: the failed one keeps its sparkles meanwhile, not the card. */
  retrying: boolean;
  /** What this attempt takes over from the one that failed before it; null for the first and after Retry. */
  carry: ViewerVideoCarry | null;
  /** The attempt failed: once per player, from the player's error or the load deadline. */
  onFailure: (failure: VideoAttemptFailure) => void;
  /** "Video couldn’t load" is on the slide on screen. */
  onFailureSeen: () => void;
  /** The attempt showed motion: its first frame, or the player playing. */
  onMotion: () => void;
  onRetry: () => void;
};

function ActiveVideo(props: ActiveVideoProps) {
  // play() cannot revive a failed native source. A new attempt releases the
  // failed player and resolves the URL again, including an expired signature.
  // A failed attempt is followed by another by itself, a moment later, before
  // the reader is shown "Video couldn’t load", and on iOS every attempt after
  // a failure goes around expo-video's cache loader, whose 5-second limit on
  // each request failed it (lib/video-load-recovery.ts).
  const loads = useVideoLoadRecovery();
  const { fail } = loads;
  // What the next attempt takes over from the one that failed, when it starts
  // by itself: paused if the reader or the app had paused that one, and from
  // where it had got to. None after Retry, which is the reader asking to play.
  const [carry, setCarry] = useState<ViewerVideoCarry | null>(null);
  // The bucket of the failure an automatic retry is making up for, until it shows motion.
  const recoveringKindRef = useRef<PlaybackStartKind | null>(null);
  // The bucket of a give-up not yet filed as shown: it is, once its slide is on screen.
  const shownKindRef = useRef<PlaybackStartKind | null>(null);
  // Fleet metrics (lib/playback-metrics): keyed as the handoff keys this slide,
  // and kept across attempts, so an automatic retry's start counts from the
  // reader's first ask.
  const metricsKey = `viewer:${props.postId}`;
  useEffect(() => () => forgetPlayback(metricsKey), [metricsKey]);

  // Stable, so an attempt's player listeners stay subscribed across renders.
  const handleFailure = useCallback(({ cause, kind, attempt, carry: next }: VideoAttemptFailure) => {
    const told = fail(cause, attempt);
    // Nothing to tell: told already (a second player within the attempt), or an attempt that is over.
    if (!told) return;
    setCarry(next);
    // The failed player's buffering is the failure's, counted by its cause.
    cancelPlaybackStall(metricsKey);
    notePlaybackFailure({ surface: 'viewer', kind, cause });
    if (told.shown) {
      // A load the reader is shown failing is no start: Retry asks afresh.
      cancelPlaybackStart(metricsKey);
      recoveringKindRef.current = null;
      shownKindRef.current = kind;
    } else {
      // Not `??=`: React Compiler cannot lower it, and skips the whole component.
      if (recoveringKindRef.current === null) recoveringKindRef.current = kind;
    }
  }, [fail, metricsKey]);

  // A give-up is shown once the reader can see it: a neighbour that gave up
  // while prepared, and is never swiped to, was not.
  const handleFailureSeen = useCallback(() => {
    const kind = shownKindRef.current;
    if (!kind) return;
    shownKindRef.current = null;
    notePlaybackFailureShown({ surface: 'viewer', kind });
  }, []);

  const handleMotion = useCallback(() => {
    const kind = recoveringKindRef.current;
    if (!kind) return;
    recoveringKindRef.current = null;
    notePlaybackRecovery({ surface: 'viewer', kind });
  }, []);

  const retryNow = () => {
    recoveringKindRef.current = null;
    shownKindRef.current = null;
    setCarry(null);
    loads.retry();
  };

  return (
    <ActiveVideoAttempt
      {...props}
      // A refreshed signature is still the same media. Keep this component's
      // previous-player ref so URL renewal preserves pause and position.
      key={loads.attempt}
      attempt={loads.attempt}
      uncached={loads.uncached}
      retrying={loads.retrying}
      carry={carry}
      onFailure={handleFailure}
      onFailureSeen={handleFailureSeen}
      onMotion={handleMotion}
      onRetry={retryNow}
    />
  );
}

function ActiveVideoAttempt({
  postId,
  active,
  slideActive,
  url,
  onDoublePress,
  width,
  height,
  attempt,
  uncached,
  retrying,
  carry,
  onFailure,
  onFailureSeen,
  onMotion,
  onRetry,
}: ActiveVideoAttemptProps) {
  const theme = useAppTheme();
  // A load tried again by itself carries on as the attempt that failed would
  // have: paused if the reader or the app had paused it (its gate), and from
  // where it had got to. Read once, as this attempt starts: a clip paused
  // before its load failed would otherwise come back playing from 0:00.
  const [carried] = useState(() => (carry ? { allowed: carry.allowed(), currentTime: carry.currentTime } : null));
  const carriedAllowed = carried ? carried.allowed : true;
  const [hasFrame, setHasFrame] = useState(false);
  // Fleet metrics (lib/playback-metrics): keyed as the handoff keys this slide.
  const hasFrameRef = useRef(false);
  const metricsKey = `viewer:${postId}`;
  const zoomLanded = useMediaZoomLanded();
  const [hasError, setHasError] = useState(false);
  const reducedMotion = useReducedMotion();
  const audioMuted = useViewerAudioMuted();
  // A refetch re-signing the same object must not restart the download.
  const playbackUrl = useStableSignedUrl(url);
  const { source, requestKey } = useMediaSource(playbackUrl);
  // Optimistic: playback is requested below, and the native player reports
  // `playing` only once it is actually rendering — often a frame or two after
  // the first frame has already been drawn. Reading `player.playing` here
  // would flash the paused badge over that first frame; `playingChange` still
  // corrects this the moment the player really is paused. A gate revoke and a
  // player replacement are the two pauses the native player never reports for
  // a source that has not started, so both update this state directly.
  const [isPlaying, setIsPlaying] = useState(active && !reducedMotion && carriedAllowed);
  // The paused badge must not flash when a slide becomes active. The native
  // playingChange event arrives only after the activation render has painted,
  // and correcting the state from the activation effect costs a second render
  // of the whole reel, so on a phone the badge sat over the first frames of
  // every video. Adjust the state during render instead: the first frame the
  // reader sees of the active slide already reads as playing, and
  // playingChange still corrects it if the player really stays paused.
  const [activeSeen, setActiveSeen] = useState(active);
  if (active !== activeSeen) {
    setActiveSeen(active);
    setIsPlaying(active && !reducedMotion && (!AppState.currentState || AppState.currentState === 'active'));
  }
  const previousPlayer = useRef<VideoPlayer | null>(null);
  const playbackAllowed = useViewerPlaybackGate(previousPlayer, () => setIsPlaying(false), carriedAllowed);
  const playbackRequested = useRef(active);
  // The feed tile this reel grew out of lent the player it was already playing
  // this file on (lib/video-player-loans.ts). Using it instead of building one
  // is what keeps the picture moving through the zoom: nothing reloads, and the
  // clip carries on from the frame the reader was watching. Only a first
  // attempt adopts — a retry wants a fresh player, as it always did.
  const lentVideo = useMediaZoomLentVideo(url);
  const lentPlayer = attempt === 0 ? lentVideo?.video.player ?? null : null;
  const lentPlayerRef = useRef<VideoPlayer | null>(null);
  if (lentPlayer) lentPlayerRef.current = lentPlayer;
  // Decided when the attempt starts: the failure that turns the cache off for
  // the next attempt must not rebuild this one's player under it.
  const [cacheOff] = useState(uncached);
  const ownPlayer = useViewerVideoPlayer(lentPlayer ? null : videoAttemptSource({ ...source, useCaching: true }, cacheOff), (instance) => {
    instance.loop = true;
    instance.muted = !active || isViewerAudioMuted();
    instance.volume = 1.0;
    instance.showNowPlayingNotification = false;
    instance.staysActiveInBackground = false;
    instance.timeUpdateEventInterval = 0.25;
    // Playing audio: "don't make people stop listening to music from another app
    // if you don't need to." `auto` holds the session only while a player is
    // actually outputting sound; expo-video's iOS default is `doNotMix`, which
    // takes it the moment anything plays — muted previews included — while its
    // Android default is already `auto`. Setting it makes the platforms agree.
    instance.audioMixingMode = 'auto';
    // A neighbour is prepared paused; only the active slide may resume, and
    // a replaced player on the active slide carries the previous decision over.
    // A lent player that could not be kept is not one to carry on from: by now
    // it is back with its tile or released.
    const previous = previousPlayer.current === lentPlayerRef.current ? null : previousPlayer.current;
    // The attempt before failed at this place: this one carries on from it.
    if (!previous && carried && carried.currentTime > 0) instance.currentTime = carried.currentTime;
    playbackRequested.current = restoreVideoPlayback(instance, previous, active && !reducedMotion,
      active && playbackAllowed.current && !reducedMotion && (!AppState.currentState || AppState.currentState === 'active'));
  });
  const player = lentPlayer ?? ownPlayer;
  previousPlayer.current = player;
  const [status, setStatus] = useState<VideoPlayerStatus>(player.status);
  const timedOut = useVideoLoadDeadline(player, status);
  // Each player's failure is told once, by its cause, whichever way it came.
  const failedPlayerRef = useRef<VideoPlayer | null>(null);
  const [reportedPlayer, setReportedPlayer] = useState<VideoPlayer | null>(null);
  // Failed stays failed once told. A failed player's status does not stay
  // `error` (lib/video-player-failures.ts), and a slide that read it as
  // playable again put it back in the register, for a close to hand back to
  // its tile: a surface that never draws, with no Retry.
  const playbackFailed = hasError || timedOut || reportedPlayer === player;
  const reportFailure = useCallback((failedPlayer: VideoPlayer, cause: VideoLoadFailureCause) => {
    if (failedPlayerRef.current === failedPlayer) return;
    failedPlayerRef.current = failedPlayer;
    setReportedPlayer(failedPlayer);
    onFailure({
      cause,
      kind: lentPlayerRef.current || hasFrameRef.current ? 'warm' : 'cold',
      attempt,
      carry: { allowed: () => playbackAllowed.current, currentTime: playbackPositionOf(failedPlayer) },
    });
  }, [attempt, onFailure, playbackAllowed]);
  // The card waits for the failure to be told (a player found failed waits a
  // moment for its cause), and then while the next attempt is on its way by itself.
  const failureShown = reportedPlayer === player && !retrying;
  const awaitingAttempt = retrying || (playbackFailed && reportedPlayer !== player);
  useEffect(() => {
    if (timedOut) reportFailure(player, 'deadline');
  }, [player, reportFailure, timedOut]);
  useEffect(() => watchVideoLoadFailure(player, (cause) => reportFailure(player, cause)), [player, reportFailure]);
  // Filed as shown once the reader can see the card: its slide is the one on screen.
  useEffect(() => {
    if (failureShown && active) onFailureSeen();
  }, [active, failureShown, onFailureSeen]);
  // The slide's progress bar draws and scrubs this player while it plays
  // (components/reel-progress-bar.tsx).
  const scrubber = useContext(ReelScrubberContext);
  const scrubbing = useReelScrubbingFor(scrubber, player);
  const resuming = useReelResumingFor(scrubber, player);

  // Silent as soon as the reel starts to leave. A back swipe or a zoom's drag
  // removes the reel only once its transition is over, and until then this
  // player kept its sound: on the iPhone it went on for up to a second after
  // the reel had gone. Only the sound stops: the picture keeps moving into the
  // tile the reel shrinks back to, and a swipe let go of early brings it back.
  const leaving = useContext(ViewerLeavingContext);
  useEffect(() => {
    player.muted = !active || audioMuted || leaving;
  }, [active, audioMuted, leaving, player]);

  // Lets the reel's scroll-end handler start this player before the
  // activation render reaches it (see lib/viewer-playback-handoff.ts).
  const playbackHandoff = useContext(ViewerPlaybackContext);
  // A lent player joins the reel's register once the reel has taken it: until
  // then it is still the flight's picture, and the register stops every player
  // it holds whenever autoplay is disallowed, even for a moment.
  // A player that failed leaves it: a close hands back nothing that cannot draw
  // (`returnableVideo` in components/media-zoom.tsx), and a swipe starts
  // nothing that cannot play.
  const awaitingLentPlayer = Boolean(lentPlayer) && !lentVideo?.attached;
  useEffect(() => (
    awaitingLentPlayer || playbackFailed ? undefined : playbackHandoff?.register(postId, player, url)
  ), [awaitingLentPlayer, playbackFailed, playbackHandoff, player, postId, url]);

  // What the reader sees, playing or the Play mark: the bar asks it whether a
  // clip it moves means to play, which the player's own `playing` cannot say
  // while the clip loads.
  const isPlayingRef = useRef(isPlaying);
  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  // Handed to the progress bar while this is the video playing on the slide,
  // and only once the reel holds it: a lent player is the zoom's picture until then.
  useEffect(() => {
    if (!scrubber || !active || playbackFailed || awaitingLentPlayer) return;
    return scrubber.attach(player, () => isPlayingRef.current);
  }, [active, awaitingLentPlayer, playbackFailed, player, scrubber]);

  // Watch progress over the slide's stay (`createReelWatchVisit`): kept
  // through an overlay over it, started over when the slide is left.
  const [watchVisit] = useState(() => createReelWatchVisit(scrubber?.seekGeneration() ?? 0));

  // A post the reader scrolled away from starts over when they come back, as
  // it does in Instagram and TikTok. Rewind on leaving rather than on return,
  // so the frame the prepared player shows while scrolling back is the clip's
  // real first frame. Keyed to the slide, not to playback: the details page,
  // comments and the actions sheet pause but must not restart. This effect
  // runs after the activation commit, so the slide is already off-screen and
  // the seek is invisible. A fresh neighbour is at zero already, so only a
  // player that was on-screen is rewound.
  const wasOnSlideRef = useRef(false);
  useEffect(() => {
    if (slideActive) {
      wasOnSlideRef.current = true;
      return;
    }
    if (!wasOnSlideRef.current) return;
    wasOnSlideRef.current = false;
    player.currentTime = 0;
  }, [player, slideActive]);

  // Leaving the slide ends its visit: the next one counts its watch progress
  // from nothing, as the clip starts over.
  useEffect(() => {
    if (slideActive) return;
    watchVisit.leave(scrubber?.seekGeneration() ?? 0);
  }, [scrubber, slideActive, watchVisit]);

  // Reduce Motion turning on while the slide is active stops the video and
  // keeps it stopped until the reader presses Play.
  useEffect(() => {
    if (!reducedMotion) return;
    player.pause();
    setIsPlaying(false);
  }, [player, reducedMotion]);

  // Preparing a neighbour decodes its first frame without playing audio or
  // advancing its timeline. Activation resumes that same player and surface,
  // and counts as a fresh intent: it re-arms the background gate that may have
  // been revoked while this player waited as a neighbour, the way a fresh
  // mount would. A player replaced on the same slide (a re-signed source)
  // already carried the previous pause/position decision over in its setup
  // callback; a replaced player that stays paused reports no playingChange,
  // so the badge follows that decision instead of the optimistic state.
  // An attempt taking over on the slide on screen is no new activation: it
  // plays or stays paused as the failed attempt was asked (`carried`).
  const wasActiveRef = useRef(Boolean(carried) && active);
  useEffect(() => {
    const becameActive = active && !wasActiveRef.current;
    wasActiveRef.current = active;
    if (!active) {
      setIsPlaying(false);
      cancelPlaybackStart(metricsKey);
      endPlaybackStall(metricsKey);
      // Handed back to the tile a close landed in, it plays on there.
      if (!isVideoPlayerHandedBack(player)) player.pause();
      return;
    }
    if (!becameActive) {
      setIsPlaying(playbackRequested.current);
      return;
    }
    playbackAllowed.current = !AppState.currentState || AppState.currentState === 'active';
    const play = playbackAllowed.current && !reducedMotion;
    setIsPlaying(play);
    // A cold open builds its player here; a lent or prepared one is warm. A
    // swipe's start was already timed by the handoff, and that earlier ask stands.
    if (play) beginPlaybackStart(metricsKey, { surface: 'viewer', kind: lentPlayerRef.current || hasFrameRef.current ? 'warm' : 'cold' });
    if (play) player.play();
  }, [active, metricsKey, player]);

  useEffect(() => {
    setHasFrame(false);
    hasFrameRef.current = false;
    setHasError(false);
  }, [player, playbackUrl, requestKey]);

  // The surface reveals itself with a short fade on its first frame rather
  // than a cut, the way Instagram brings a reel in over its cover. A prepared
  // neighbour fades while it is still off-screen, so a swipe lands on a fully
  // shown surface; the fade is only ever seen on a cold open, or when a
  // source is still loading as its page arrives, and there it turns the
  // poster-to-video moment into a dissolve. A new native player (a re-signed
  // source, a retry) starts hidden again; a loop restart re-fires the first
  // frame event and must not blink, so the reveal runs once per player.
  const surfaceOpacity = useRef(new Animated.Value(0)).current;
  const revealedPlayerRef = useRef<VideoPlayer | null>(null);
  useEffect(() => {
    if (revealedPlayerRef.current !== player) surfaceOpacity.setValue(0);
  }, [player, surfaceOpacity]);
  // A lent player drew its first frame long ago, in the tile, and reports none
  // to a view that takes it now. The layer still covers this slide at that
  // moment, so the surface is simply shown rather than faded in.
  const lentAttached = Boolean(lentPlayer && lentVideo?.attached);
  useEffect(() => {
    if (!lentAttached || !lentPlayer) return;
    lentPlayer.volume = 1.0;
    lentPlayer.timeUpdateEventInterval = 0.25;
    // The reel loops what it plays. A poster grid that took a long clip back
    // stopped its looping, to rest at the end rather than on the first frame
    // (components/returned-video-preview.tsx).
    lentPlayer.loop = true;
    setHasFrame(true);
    hasFrameRef.current = true;
    setHasError(false);
    revealedPlayerRef.current = lentPlayer;
    surfaceOpacity.setValue(1);
  }, [lentAttached, lentPlayer, surfaceOpacity]);
  // Taken back from its tile after a dismissal was let go of
  // (`MediaZoomLentVideo.reclaimed`): the tile had made it a preview of its own
  // again, silent and reporting no progress.
  const lentReclaimed = lentVideo?.reclaimed ?? 0;
  useEffect(() => {
    if (!lentReclaimed || !lentAttached || !lentPlayer) return;
    lentPlayer.volume = 1.0;
    lentPlayer.timeUpdateEventInterval = 0.25;
    lentPlayer.loop = true;
  }, [lentAttached, lentPlayer, lentReclaimed]);
  // iOS also hands the reel's own player to a poster-only tile as a close
  // begins (`returnableVideo` in components/media-zoom.tsx), and takes it back
  // the same way when the close is let go of: the playing slide sets it up
  // again, whichever player it is, with its time reports (the progress bar,
  // watch progress) and its sound as the reel has it. Once per take-back.
  const zoomReclaims = useMediaZoomReclaims();
  const seenReclaimsRef = useRef(zoomReclaims);
  useEffect(() => {
    if (zoomReclaims === seenReclaimsRef.current) return;
    seenReclaimsRef.current = zoomReclaims;
    if (!active) return;
    try {
      player.volume = 1.0;
      player.timeUpdateEventInterval = 0.25;
      player.muted = isViewerAudioMuted() || leaving;
    } catch {
      // Released under the reel: nothing left to set up.
    }
  }, [active, leaving, player, zoomReclaims]);
  // While UIKit's zoom lands, a second view of the lent player lies under the
  // surface: the frame the surface's own view misses as the transition
  // completes shows the clip there, not the poster (`MediaZoomLentVideo.landing`).
  const landingCopy = lentAttached && lentVideo?.landing === true;

  const revealSurface = () => {
    if (revealedPlayerRef.current === player) return;
    revealedPlayerRef.current = player;
    if (reducedMotion) {
      surfaceOpacity.setValue(1);
      return;
    }
    Animated.timing(surfaceOpacity, {
      toValue: 1,
      duration: 160,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start();
  };

  useEffect(() => {
    const subscription = player.addListener('playingChange', (event) => {
      // Handed back to a feed tile, it plays or pauses as that tile says.
      if (isVideoPlayerHandedBack(player)) return;
      // The progress bar pauses the clip for the length of a scrub and plays it
      // again where the finger lets go, once it has loaded there; that pause is
      // not the reader's, so the Play mark does not flash in as the scrub ends.
      const scrub = scrubber?.getSnapshot();
      if (!event.isPlaying && scrub?.player === player && (scrub.scrubbing || scrub.resuming)) return;
      // The gate polices the active slide only: the reel's scroll handoff
      // starts a neighbour before its active prop flips, and activation
      // re-arms a gate that neighbour may still hold from a background trip.
      if (event.isPlaying && active && !playbackAllowed.current) {
        player.pause();
        setIsPlaying(false);
        return;
      }
      setIsPlaying(event.isPlaying);
      if (event.isPlaying) {
        completePlaybackStart(metricsKey);
        onMotion();
      }
    });
    return () => {
      subscription.remove();
    };
  }, [active, metricsKey, onMotion, playbackAllowed, player, scrubber]);

  // A clip that did not play again within the scrub's grace says what it is
  // doing now: the "not playing" ignored meanwhile reported no change.
  const wasResumingRef = useRef(false);
  useEffect(() => {
    if (resuming) {
      wasResumingRef.current = true;
      return;
    }
    if (!wasResumingRef.current) return;
    wasResumingRef.current = false;
    setIsPlaying(player.playing);
  }, [player, resuming]);

  useEffect(() => {
    // A cached/native failure can arrive before this effect subscribes; its
    // cause is told by watchVideoLoadFailure above.
    setHasError(player.status === 'error');
    setStatus(player.status);
    const subscription = player.addListener('statusChange', (event) => {
      setHasError(event.status === 'error');
      setStatus(event.status);
      // Loading again after motion, on the active slide, is a stall, unless the
      // reader just moved the clip with the progress bar.
      // Not a failed player's: iOS reports its emptied buffer after the error,
      // and a stall that ends in an error is the failure's, counted by its cause.
      if (event.status === 'loading' && wasActiveRef.current && hasFrameRef.current && failedPlayerRef.current !== player) {
        if (!scrubber?.seekedWithin(Date.now(), REEL_SEEK_LOAD_WINDOW_MS)) beginPlaybackStall(metricsKey);
      } else if (event.status === 'error') cancelPlaybackStall(metricsKey);
      else if (event.status !== 'loading') endPlaybackStall(metricsKey);
    });
    return () => {
      subscription.remove();
    };
  }, [metricsKey, player, scrubber]);

  useEffect(() => {
    if (!active) return;
    // Watch progress is what was played: a place the reader dragged or tapped
    // the progress bar to is not watched, through any overlay over the slide
    // (`createReelWatchVisit`, lib/reel-progress-view-model.ts).
    const subscription = player.addListener('timeUpdate', (event) => {
      const scrub = scrubber?.getSnapshot();
      const watched = watchVisit.report({
        seconds: event.currentTime,
        durationSeconds: player.duration,
        now: Date.now(),
        rate: player.playbackRate,
        scrubbing: Boolean(scrub && scrub.player === player && scrub.scrubbing),
        seekGeneration: scrubber?.seekGeneration() ?? 0,
        movedByReader: wasVideoMovedByReader(player),
      });
      if (watched) reportShowcaseMediaProgress(watched.progress, watched.durationMs);
    });
    return () => {
      subscription.remove();
    };
  }, [active, player, scrubber, watchVisit]);

  const togglePlayback = () => {
    // A tap that lands while the reel is leaving — a dismissal gesture has
    // begun, or Back was pressed — must not pause the clip the tile is about
    // to carry on with, nor start one that is going away.
    if (!active || leaving) return;
    // A tap ends a seek's wait for the clip to play again: what it does next is the reader's.
    if (resuming) scrubber?.setResuming(false);
    // What the reader sees decides, not the player's own `playing`, which is
    // false while a clip that means to play loads (after a seek, or at first):
    // a tap there means pause.
    if (isPlaying) {
      playbackAllowed.current = false;
      player.pause();
    } else {
      playbackAllowed.current = !AppState.currentState || AppState.currentState === 'active';
      if (!playbackAllowed.current) return;
      player.play();
    }
  };

  return (
    <View style={{ width, height, alignItems: 'center', justifyContent: 'center' }}>
      <DoubleTapPressable
        accessibilityRole="button"
        accessibilityLabel={isPlaying ? 'Pause video' : 'Play video'}
        accessibilityHint={reducedMotion ? 'Playback is paused because reduced motion is enabled' : 'Toggles video playback'}
        accessibilityState={{ selected: isPlaying }}
        onDoublePress={onDoublePress}
        onSinglePress={togglePlayback}
        style={{ width, height, alignItems: 'center', justifyContent: 'center' }}
      >
        {/* Under the surface while UIKit's zoom lands: see `landingCopy`. */}
        {zoomLanded && landingCopy ? (
          <FeedMediaFrame
            kind="video"
            player={player}
            backgroundColor="transparent"
            videoBackdrop="none"
            style={{ position: 'absolute', left: 0, top: 0, width, height }}
          />
        ) : null}
        {/* The video's own view — the priciest view the reel creates, some
            10 ms on an S24 — waits for a zoom into the reel to land. The player
            is loading without it, and draws its frame into it the moment it
            mounts, still under the landed picture. */}
        {zoomLanded ? (
          <Animated.View
            // The native texture and its container must fade as one surface;
            // applying alpha through the hierarchy darkens the poster beneath
            // it just as playback takes over.
            needsOffscreenAlphaCompositing
            renderToHardwareTextureAndroid
            style={{ width, height, opacity: surfaceOpacity }}
          >
            <FeedMediaFrame
              kind="video"
              // A lent player stays out of this view until the hand-off: taking it
              // earlier would move its surface out from under the growing picture.
              player={lentPlayer && !lentVideo?.attached ? null : player}
              backgroundColor="transparent"
              videoBackdrop="none"
              onFirstFrameRender={() => {
                // A close may hand this player to its tile from now on (components/media-zoom.tsx).
                markVideoPlayerDrawn(player);
                setHasFrame(true);
                hasFrameRef.current = true;
                completePlaybackStart(metricsKey);
                onMotion();
                setHasError(false);
                revealSurface();
              }}
              style={{ width, height }}
            />
          </Animated.View>
        ) : null}
        {/* Not while the progress bar is dragged: the scrub pauses the clip, and a Play mark would read as stopped. */}
        {active && !isPlaying && hasFrame && !playbackFailed && !scrubbing && !resuming ? <ViewerPlayBadge /> : null}
      </DoubleTapPressable>
      {/* The logo's three sparkles until the clip can play, fading as it does (owner, 2026-11-23). */}
      <MediaLoadingSparkle
        // Not for the loads a scrub causes: the frame under the finger is already there.
        // Still waiting while the next attempt is on its way: its own sparkles carry on from these.
        state={mediaSparkleStateFor(awaitingAttempt ? 'loading' : status, { shown: zoomLanded && !scrubbing && !resuming, failed: failureShown })}
        label="Loading video"
        handoff={VIEWER_SPARKLE_HANDOFF}
      />
      {/* Centred on the screen like the loading spinner and the paused badge.
          The trailing inset keeps the card clear of the rail, and the leading
          inset must match it or the card sits off-centre. */}
      {failureShown ? (
        <View style={{ position: 'absolute', left: 80, right: 80, alignItems: 'center' }}>
          <View style={{ backgroundColor: theme.colors.panel, padding: 20, borderRadius: appTheme.radii.xl, borderCurve: 'continuous', gap: 12 }}>
            <Text accessibilityRole="alert" style={{ color: theme.colors.text, fontSize: 16, textAlign: 'center' }}>
              Video couldn’t load
            </Text>
            <SecondaryButton label="Retry video" onPress={onRetry} />
          </View>
        </View>
      ) : null}
    </View>
  );
}

/**
 * The page a creation with nothing to play sits on. Same plate as `TextSlide`
 * -- this is the reel's way of drawing a slide that is words rather than media
 * -- tinted by whether the run failed or is simply not finished.
 */
function StatusSlide({ item, width, height, plate }: { item: ImmersivePreviewItem; width: number; height: number; plate: ReelChromeLayout['plate'] }) {
  const theme = useAppTheme();
  const { title, body } = getImmersiveStatusSlide(item);
  const tone = item.runStatus === 'failed' ? theme.semantic.danger : theme.semantic.info;

  return (
    <View
      style={{ width, height, justifyContent: 'center', paddingLeft: plate.left, paddingRight: plate.right, paddingBottom: 120, backgroundColor: theme.colors.app }}
    >
      <View style={{ borderRadius: appTheme.radii.xl, borderCurve: 'continuous', borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.panel, padding: 20, gap: 13, overflow: 'hidden' }}>
        <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, backgroundColor: tone.foreground }} />
        <View
          style={{
            alignSelf: 'flex-start',
            borderRadius: appTheme.radii.pill,
            backgroundColor: tone.background,
            borderWidth: 1,
            borderColor: tone.border,
            paddingHorizontal: 11,
            paddingVertical: 6,
          }}
        >
          <Text numberOfLines={1} style={{ color: tone.foreground, fontSize: 11, lineHeight: 13, fontWeight: '800' }}>
            {item.badge}
          </Text>
        </View>
        <Text numberOfLines={3} style={{ color: '#fff', fontSize: 25, lineHeight: 31, fontWeight: '800' }}>
          {title}
        </Text>
        <Text numberOfLines={10} style={{ color: theme.colors.textSecondary, fontSize: 16, lineHeight: 23 }}>
          {body}
        </Text>
      </View>
    </View>
  );
}

/**
 * The page an audio creation plays on. The same plate as `TextSlide` and
 * `StatusSlide`: a slide that is not a picture. It holds the player, and the
 * reel's own caption underneath carries the script or the prompt.
 *
 * It never starts by itself, unlike the reel's video. A voice starting because
 * a notification was tapped is not what "open it" asked for, and the reel's
 * mute control, which is what makes autoplaying video acceptable, is not drawn
 * for sound.
 */
function AudioSlide({ item, active, width, height, plate }: { item: ImmersivePreviewItem; active: boolean; width: number; height: number; plate: ReelChromeLayout['plate'] }) {
  const theme = useAppTheme();
  const isFocused = useIsFocused();
  if (!item.audio) return null;

  return (
    <View
      style={{ width, height, justifyContent: 'center', paddingLeft: plate.left, paddingRight: plate.right, paddingBottom: 120, backgroundColor: theme.colors.app }}
    >
      <View style={{ borderRadius: appTheme.radii.xl, borderCurve: 'continuous', borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.panel, padding: 20, gap: 18, overflow: 'hidden' }}>
        <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, backgroundColor: theme.colors.motion }} />
        <View style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: appTheme.radii.pill, backgroundColor: theme.colors.surfaceStrong, paddingHorizontal: 11, paddingVertical: 6 }}>
          <AudioLines size={appTheme.icon.xs} color={theme.colors.motion} />
          <Text numberOfLines={1} style={{ color: theme.colors.text, fontSize: 11, lineHeight: 13, fontWeight: '800' }}>
            {item.badge}
          </Text>
        </View>
        <AudioCreationPlayer
          itemId={item.id}
          audio={item.audio}
          label={item.badge}
          // Out of reach behind another screen, on a neighbouring slide, or with Details over it.
          reachable={active && isFocused}
          size="slide"
        />
      </View>
    </View>
  );
}

function TextSlide({ item, width, height, plate }: { item: ImmersivePreviewItem; width: number; height: number; plate: ReelChromeLayout['plate'] }) {
  const theme = useAppTheme();
  return (
    <View
      style={{ width, height, justifyContent: 'center', paddingLeft: plate.left, paddingRight: plate.right, paddingBottom: 120, backgroundColor: theme.colors.app }}
    >
      <View style={{ borderRadius: appTheme.radii.xl, borderCurve: 'continuous', borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.panel, padding: 20, gap: 13, overflow: 'hidden' }}>
        <View style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 4, backgroundColor: theme.colors.primary }} />
        <View style={{ alignSelf: 'flex-start', borderRadius: appTheme.radii.pill, backgroundColor: theme.colors.surfaceStrong, paddingHorizontal: 11, paddingVertical: 6 }}>
          <Text numberOfLines={1} style={{ color: '#fff', fontSize: 11, lineHeight: 13, fontWeight: '800' }}>
            {item.badge}
          </Text>
        </View>
        <Text numberOfLines={3} style={{ color: '#fff', fontSize: 25, lineHeight: 31, fontWeight: '800' }}>
          {item.title}
        </Text>
        <Text numberOfLines={8} style={{ color: theme.colors.textSecondary, fontSize: 16, lineHeight: 23 }}>
          {item.displayText}
        </Text>
        {/* The slide clamps; the post page does not. A reel encounter with a
            long note needs a way out to actually read it. */}
        {item.showcasePostId ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Read the full post ${item.title}`}
            onPress={() => router.push(`/post/${item.showcasePostId}` as never)}
            hitSlop={verticalHitSlop(32)}
            style={({ pressed }) => ({
              alignSelf: 'flex-start',
              minHeight: 32,
              justifyContent: 'center',
              opacity: pressed ? appTheme.opacity.pressed : 1,
            })}
          >
            <Text style={{ color: theme.colors.primary, ...appTheme.type.caption, fontWeight: '800' }}>
              Read full post
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
