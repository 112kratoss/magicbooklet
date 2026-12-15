import { useDecodedImageAspectRatio } from '@/lib/use-decoded-image-aspect-ratio';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from 'react';
import { Image } from 'expo-image';
import { useNavigation } from 'expo-router';
import { VideoView, type VideoPlayer } from 'expo-video';
import { Platform, StyleSheet, useWindowDimensions, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  makeMutable,
  runOnJS,
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useFrameCallback,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import {
  advanceZoomFlight,
  appleZoomPageFrame,
  beginTileOpen,
  beginZoomFlight,
  canOpenFromTile,
  claimTileOpen,
  clearHiddenZoomSources,
  clearPendingZoomOrigin,
  closesPictureAlone,
  computeZoomFrame,
  createZoomUncovering,
  endTileOpen,
  getHeldZoomPicture,
  getHeldZoomPictureToken,
  getZoomFlight,
  getZoomSource,
  holdZoomPicture,
  IOS_BACK_FLIES_PICTURE,
  isReturnableRect,
  isTileOpenCloseRequested,
  landZoomFlight,
  markZoomFlightDisplayed,
  peekPendingZoomOrigin,
  registerZoomSource,
  requestTileOpenClose,
  reverseZoomFlightTime,
  setPendingZoomOrigin,
  hideZoomSourceUntilLanding,
  setZoomSourceHidden,
  showZoomSourceAtLanding,
  subscribeToHeldZoomPicture,
  subscribeToZoomFlights,
  UNCOVERED,
  zoomCloseItemId,
  type ZoomFlight,
  type ZoomGeometry,
  type ZoomOrigin,
  type ZoomPreview,
  type ZoomRect,
  type ZoomSize,
  type ZoomStill,
  type ZoomUncovering,
  type ZoomVideo,
} from '@/lib/media-zoom-transition';
import { MediaZoomTileShapedContext } from '@/lib/media-zoom-tile-shape';
import { tileOpenTouchHold } from '@/lib/tile-open-touch-hold';
import {
  MediaZoomTileKeyContext,
  MediaZoomVideoOfferContext,
  type MediaZoomVideoOffer,
  type OfferMediaZoomVideo,
} from '@/lib/media-zoom-video-offer';
import {
  adoptVideoPlayer,
  endVideoReturn,
  handBackVideoPlayer,
  holdVideoLoan,
  isVideoPlayerHandedBack,
  isVideoPlayerUnusable,
  lendVideoPlayer,
  reclaimVideoPlayer,
  releaseAdoptedVideoPlayer,
  releaseVideoLoanHold,
  returnVideoPlayer,
  tileAcceptsVideoReturn,
  whenReturnedVideoDrawn,
  zoomTileKey,
} from '@/lib/video-player-loans';
import { hasVideoPlayerDrawn } from '@/lib/video-player-drawn';
import { FEED_VIDEO_VIEW_PROPS } from '@/lib/feed-video-view-props';
import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import { setZoomReelClosing, setZoomUnderlayHidden, useZoomReelRoute } from '@/lib/zoom-underlay';
import { listenToHardwareBack } from '@/lib/use-hardware-back';
import { listenToTransition } from '@/lib/use-screen-leaving';
import { signedMediaIdentity } from '@/lib/use-stable-signed-url';
import { useReducedMotion } from '@/lib/motion';
import { appleZoomOpenSourceId, appleZoomSourceId, type AppleZoomOpen } from '@/lib/apple-zoom';
import { isAppleZoomAvailable } from '@/lib/apple-zoom-available';
import { mediaColors } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import {
  AppleZoomReturnPictureView,
  AppleZoomSource,
  useAppleZoomReturnPicture,
  withholdAppleZoomSource,
  type AppleZoomReturnPicture,
} from '@/components/apple-zoom';
import { AppleZoomOpenGround } from '@/components/apple-zoom-progress';
import { forgetAppleZoomSurface, noteAppleZoomPopBegan, noteAppleZoomPopEnded, registerAppleZoomSurface } from '@/lib/apple-zoom-surface';
import { LetterboxBands } from '@/components/letterbox-bands';
import { crossesIntoPanel, reelScreenFor } from '@/lib/reel-panel-layout';
import { useSideInsets } from '@/lib/side-insets-context';
import { TopScrim } from '@/components/top-scrim';
import { resolvedTopInset } from '@/lib/safe-area';
import { listenForRouteRemoval } from '@/lib/route-removal';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * The zoom that carries a tapped tile into the full-screen reel and back.
 *
 * A tile hands over its rectangle (`useMediaZoomSource`), and the reel opens
 * inside a window that grows from it (`useMediaZoomStage` + `MediaZoomStage`).
 * The reel's own rail and caption sit inside that window, so they are revealed
 * by it opening rather than arriving after the media has landed — the failure
 * the first attempt at this (53f24df, reverted) was cut for.
 *
 * The movement itself does not belong to the reel. It runs in
 * `MediaZoomFlightLayer`, mounted once above the navigator, and starts on the
 * frame after the tap with the tile's own picture; the reel joins it whenever
 * it has mounted and takes over underneath. That is what makes the tap and the
 * growth one gesture on a device where the reel needs a few hundred
 * milliseconds to draw anything at all.
 *
 * `lib/media-zoom-transition.ts` holds the geometry, the clock and the register
 * of tiles.
 */

/**
 * How long the movement takes, in the frames it is given. Long enough to read
 * as the media growing rather than cutting, short enough that the reader is
 * never waiting on it. Instagram's grid-to-reel zoom lands in about 170 ms.
 */
const OPEN_MS = 220;
const CLOSE_MS = 200;
/**
 * Strength of the ease-out both directions run on: the movement is quickest
 * where the eye is, at the start, and settles into whatever it is landing on.
 * 3 is a cubic ease-out; higher is sharper off the mark and slower to settle.
 */
const ZOOM_EASE_POWER = 3;
/**
 * iOS: a picture closing alone sets off only once UIKit has put the screen
 * beneath back (`coverZoomCloseSource`), and on the cubic it took 40% of the
 * way in its first frame, a snap rather than a shrink (simulator,
 * 2026-11-07). It runs longer, on a softer ease-out, nearer the pace of
 * UIKit's own zoom.
 */
const PICTURE_CLOSE_MS_IOS = 300;
const PICTURE_CLOSE_EASE_POWER_IOS = 2;
/**
 * The flight is stepped by the frames the device actually delivers, not by the
 * clock, and a step is capped here. Mounting the reel blocks the UI thread for
 * a stretch on a slow device; a clock-timed animation would be most of the way
 * through by its first frame after that, while this one pauses and then plays
 * out in full.
 */
const MAX_FLIGHT_STEP_MS = 34;
/**
 * iOS: the longest a tile stays kept from UIKit's zoom for a picture-only
 * close, should the reel that took it never go.
 */
const ZOOM_SOURCE_WITHHELD_MS = 2000;
/** How long a picture closing alone is given to draw (see its use). */
const PICTURE_CLOSE_DRAW_DEADLINE_MS = 300;
/**
 * The flight moves once the layer has actually drawn its picture — a frame or
 * two after being asked for it, from memory — so the first thing seen moving
 * is the picture and not a placeholder. A picture that never arrives must not
 * hold the flight up for longer than this.
 */
const TAKEOFF_DEADLINE_MS = 50;
/**
 * The same wait for a flight carrying a playing video. Both platforms report
 * the layer's view drawing its first frame — Android too, since ExoPlayer
 * reports a first frame for every new surface — and the flight leaves on that;
 * this is only the net for a report that never comes. Until then the window is
 * see-through and the tile shows under it.
 */
const VIDEO_TAKEOFF_DEADLINE_MS = 90;
/**
 * How long the reel's own view has to draw a lent video before the layer's view
 * of it lets go. On Android taking the player moves its surface, and the view
 * it left keeps its last frame on screen in the meantime.
 */
const VIDEO_ATTACH_SETTLE_MS = 90;
/**
 * From which point of the flight the reel's black ground comes up around the
 * window — and below which it is gone again as the window shrinks. Until then
 * the screen the reel came from is what the movement plays over, as it is in
 * Instagram.
 */
const GROUND_RAMP_FROM = 0.8;
/** The rail and caption belong to a window that is the whole screen. */
const CHROME_FROM = 0.995;
/**
 * A closing post carries its rail and caption down into the tile, fading, the
 * way Instagram's does — rather than cutting them away on the collapse's first
 * frame, which read as the post being replaced by its picture.
 *
 * Read on the close's own clock (1 at the reel, 0 at the tile) and not on the
 * window, which is front-loaded: a fade tied to the window would be over within
 * two frames, while the picture still filled most of the screen.
 */
const CLOSE_CHROME_HOLD = 0.95;
const CLOSE_CHROME_GONE = 0.3;
/**
 * Where on the close's clock a video the tile will not take back starts to
 * dissolve into the tile. Such a tile — one that plays a long clip's teaser, or
 * one that never lent its player — shows its poster, the clip's first frame,
 * and starts its own clip over. A reel left standing over it until it let go
 * ended on a cut from wherever the reader had got to, which on a moving clip
 * read as the picture jumping, or growing. From here the window is within a
 * tenth of the tile (0.45³), so the two pictures barely part as they cross.
 */
const CLOSE_DISSOLVE_FROM = 0.45;
/**
 * How far the picture has grown before the reel is pushed: all the way. Mounting
 * the reel is the heaviest thing the app does, and the UI thread is held for a
 * stretch of it. Pushed at the tap, it would hold the flight's first frames;
 * pushed at 0.8, as it was, a traced S24 held one 42 ms frame in the flight's
 * last stretch — four frames of a 120 Hz screen, seen as the landing catching.
 * Landed, the picture is standing still, and the reel under it is not yet seen.
 */
const OPEN_PUSH_AT = 1;
/** The reel is pushed by this many ms after the flight begins, whatever its progress. */
const OPEN_PUSH_DEADLINE_MS = 450;
/** How long the layer's picture takes to give way to the reel underneath it. */
const HANDOFF_FADE_MS = 120;
/**
 * Last resort if that fade's callback never lands. Not a clock the fade is
 * expected to beat: it runs on the UI thread, which a reel can hold for a
 * stretch, and a reel declared open while its picture is still half over it
 * starts its video under that picture — the clip and its own poster, both on
 * screen, a few frames apart.
 */
const HANDOFF_FADE_SAFETY_MS = 1500;
/** How long the tile's picture inside the reel takes to give way to the reel's own. */
const CARRIED_FADE_MS = 90;
/** Two frames: long enough for a window that has been committed to have been drawn. */
const DRAWN_GRACE_MS = 120;
/** A reel that never says it has drawn anything is uncovered anyway after this. */
const DRAWN_DEADLINE_MS = 500;
/**
 * How long a landed reel waits for what it mounts on landing — its own rail and
 * caption, and the slides beside the one it opened on — to be drawn before it is
 * uncovered anyway. Mounting them holds the UI thread for a stretch; under the
 * landed picture that stretch is a still frame, while during the flight it is
 * the growing picture stuttering, and after the reel is uncovered it is the
 * reel's video stopping just after it started.
 */
const LANDED_WORK_DEADLINE_MS = 450;
/** And one whose navigator never reports its transition over is uncovered after this. */
const SETTLE_DEADLINE_MS = 700;
/**
 * A reel that never reports a painted picture — a slide whose media failed, a
 * source still loading — must not keep the tile's copy up forever.
 */
const CARRIED_DEADLINE_MS = 2500;
/** Nor may a push that never arrives leave a picture pinned over the app. */
const HOLD_DEADLINE_MS = 2500;
/** A reel with no tile to grow from or return to dissolves over this instead. */
const PLAIN_FADE_MS = 150;
/** Last resort if an animation callback never lands, so the reel cannot stick. */
const DISMISS_SAFETY_MS = CLOSE_MS + 220;
/**
 * A close landing a video in the tile it came from hands that tile the player
 * (`handBackVideoPlayer`) and lets go once the tile's own view has drawn it —
 * a frame or two of a video. A tile that never says so is uncovered after this.
 */
const RETURN_DRAWN_DEADLINE_MS = 250;
/**
 * A close whose tile has not drawn the clip handed back by that deadline fades
 * into it rather than cutting: the tile is showing that clip's frame or about
 * to, and a cut read as the picture jumping (max review of PR 1057, P8).
 */
const RETURN_MISSED_DISSOLVE_MS = 160;
/**
 * How many frames a close asks again for a tile that measured at nothing.
 * Written for a screen that was out of layout beneath a resting reel and came
 * back a frame after the close asked for it. It stays in layout since
 * 2026-11-28 (lib/zoom-underlay.ts); the second ask is kept for a tile that
 * has no size yet for any other reason.
 */
const TILE_REMEASURE_FRAMES = 4;
/**
 * How long a lent video goes on being drawn twice after UIKit reports its zoom
 * into the reel over (`MediaZoomLentVideo.landing`). The frame the second view
 * is there for comes before that report reaches JS — 0.1–0.4 s before it on
 * the simulator — so this only has to cover a report that arrives early.
 */
const LANDING_COPY_LINGER_MS = 250;
/** A push whose end is never reported stops drawing it twice after this. */
const LANDING_COPY_DEADLINE_MS = 3000;

/**
 * A tap that opens its screen without a zoom holds the other tiles off for at
 * least this long after the push — long enough for that screen to be on the
 * display and taking the touches itself — and then until the JS thread is next
 * idle (`endTileOpenWhenSettled`).
 */
const PLAIN_OPEN_SETTLE_MS = 300;
/**
 * On Android the navigator runs no animation for the reel (the zoom is the
 * animation), so a reel with no tile dissolves on its own instead of cutting.
 */
const PLAIN_DISSOLVE = Platform.OS === 'android';
/**
 * On iOS a reel pushed any other way than under a landed zoom arrives under the
 * navigator's fade (`viewerAnimation` in app/_layout.tsx). Its window must not be
 * uncovered until that fade is over, or the screen beneath shows through it.
 * Pushed with no animation, its transition is over as soon as it has begun.
 */
const WAIT_FOR_TRANSITION = Platform.OS === 'ios';
/**
 * Whether the layer's own flight carries a tile up into the reel and back.
 * Android only. On iOS a tapped tile hands the reel to UIKit's zoom transition
 * (lib/apple-zoom.ts), and a device without it — before iOS 18 — opens the
 * reel under the navigator's fade rather than under a flight the pushed card
 * cannot shrink back over.
 */
const LAYER_FLIGHT = Platform.OS === 'android';

// ---------------------------------------------------------------------------
// The flight, shared by the layer that steps it and the reel that follows it
// ---------------------------------------------------------------------------

const flightProgress = makeMutable(1);
const flightTime = makeMutable(1);
const flightGeometry = makeMutable<ZoomGeometry>({
  screen: { width: 0, height: 0 },
  tile: null,
  tileRadius: 0,
  aspectRatio: null,
});
const flightFlying = makeMutable(false);
/** The close's length and ease, which a picture closing alone on iOS changes. */
const flightCloseMs = makeMutable(CLOSE_MS);
const flightEasePower = makeMutable(ZOOM_EASE_POWER);
/**
 * iOS: the black over the screen a picture is closing into, until that screen
 * is back in the window (`revealZoomCloseSource`).
 */
const closeSourceCover = makeMutable(0);
/** Over which that screen comes back from under the cover. */
const CLOSE_SOURCE_REVEAL_MS = 160;
/** A screen that never says it is back is uncovered after this. */
const CLOSE_SOURCE_REVEAL_DEADLINE_MS = 450;
let closeSourcePending = false;
/** Gives a withheld tile back to UIKit's zoom (`withholdAppleZoomSource`). */
let closeSourceRestore: (() => void) | null = null;
/**
 * How long after the screen beneath is back the tile stays withheld: UIKit
 * looks for it as the pop begins, around when that screen says it is coming
 * back, and finding it a moment late it ran its zoom all the same.
 */
const ZOOM_SOURCE_RETURN_DELAY_MS = 300;

/** What a picture closing alone does once the screen beneath is back: set off. */
let closeSourceShown: (() => void) | null = null;

/**
 * Covers the screen a picture is closing into (iOS), and runs `onShown` once
 * that screen is back. UIKit takes the screen beneath out of the window while
 * a pushed reel is up and puts it back only as the pop begins: 100–130 ms
 * after Back for a pop the app starts (an iPhone 16e and the simulator,
 * 2026-11-06). Until then there is only the navigator's black round the
 * picture (lib/reel-backdrop.ts). A cover keyed to the flight instead had
 * thinned to nothing by the time the feed came back, which then cut in under
 * the landing picture. So the feed comes up from black as it arrives, and the
 * picture goes home over it.
 */
function coverZoomCloseSource(restoreSource: () => void, onShown?: () => void) {
  closeSourcePending = true;
  closeSourceRestore = restoreSource;
  closeSourceShown = onShown ?? null;
  closeSourceCover.set(1);
  setTimeout(revealZoomCloseSource, CLOSE_SOURCE_REVEAL_DEADLINE_MS);
}

function revealZoomCloseSource() {
  if (!closeSourcePending) return;
  closeSourcePending = false;
  closeSourceCover.set(withTiming(0, { duration: CLOSE_SOURCE_REVEAL_MS }));
  const restore = closeSourceRestore;
  closeSourceRestore = null;
  const shown = closeSourceShown;
  closeSourceShown = null;
  if (shown) requestAnimationFrame(shown);
  if (restore) setTimeout(restore, ZOOM_SOURCE_RETURN_DELAY_MS);
}

/**
 * For the root navigator's `screenListeners`: a screen of it begins to come
 * back into view (react-native-screens' `onWillAppear`), as the one a picture
 * is closing into does when the reel's pop begins.
 */
export function noteRootScreenTransitionStart(event: { data?: { closing?: boolean } }) {
  if (event.data?.closing !== false) return;
  revealZoomCloseSource();
  // iOS: a reel the app popped is landing its picture in a tile of this
  // screen (lib/apple-zoom-surface.ts).
  noteAppleZoomPopBegan();
}

/**
 * For the root navigator's `screenListeners`: a screen of it has finished
 * coming back into view (react-native-screens' `onAppear`), as the one a reel
 * closed into does when the reel's pop ends. A tile still holding its picture
 * for that pop lets it go (lib/apple-zoom-surface.ts).
 */
export function noteRootScreenTransitionEnd(event: { data?: { closing?: boolean } }) {
  if (event.data?.closing === false) noteAppleZoomPopEnded();
}
const flightClosing = makeMutable(false);
const flightId = makeMutable(0);
/** Whether the open flight has passed the point at which the reel is pushed. */
const flightPushed = makeMutable(false);
/** The layer's picture: 1 while it is carrying the media, fading at the hand-off. */
const stillOpacity = makeMutable(1);
/**
 * The layer's view of a lent video: 0 until the flight leaves. A new TextureView
 * is opaque and draws black until a frame reaches it, so it is shown only once
 * it has drawn — which is also what lets the flight leave.
 */
const videoSurfaceOpacity = makeMutable(1);
/**
 * Whether the held picture is a lent video, for the layer's UI-thread styles —
 * set with the flight, never derived from the layer's props (see
 * `startZoomFlight`). While it is still the tile, a video's window is
 * see-through, with no bands and no poster in it.
 */
const stillCarriesVideo = makeMutable(false);

/** Starts and stops the layer's frame callback; set while the layer is mounted. */
let tickerControl: ((active: boolean) => void) | null = null;
/**
 * What the app shell fetches for a post the moment a finger lands on its tile,
 * so the window the post grows in and the reel it opens can draw it from their
 * first frame: whom the reader follows (`ZoomPostPreparer`). The shell owns what
 * a post's chrome reads, as it does for `MediaZoomFlightLayer`'s `renderPost`.
 */
let postPreparer: ((post: ImmersivePreviewItem) => void) | null = null;

export function setZoomPostPreparer(preparer: (post: ImmersivePreviewItem) => void) {
  postPreparer = preparer;
  return () => {
    if (postPreparer === preparer) postPreparer = null;
  };
}

/** The layer's size and page position — the space every tile is measured in. */
let layerScreen: ZoomSize = { width: 0, height: 0 };
/**
 * The window's right inset as the layer last read it (W8): the details panel
 * takes it, so the reel's pane is asked for with it (`reelScreenFor`).
 */
let layerRightInset = 0;
let layerOrigin = { x: 0, y: 0 };
/** Re-reads both from the mounted layer; a tile asks when it finds them unset. */
let measureLayerNow: (() => void) | null = null;
/** What to do the moment the layer has drawn the current flight's picture. */
let onFlightDisplayed: { id: number; run: () => void } | null = null;
/** What to do once the open flight has grown far enough for the reel to be pushed. */
let onFlightProgressed: { id: number; run: () => void } | null = null;
/** The picture the layer has actually drawn, if it is the one it is holding. */
let displayedPreview: ZoomPreview | null = null;
/** Likewise the video player whose picture the layer's own view has drawn. */
let displayedVideo: VideoPlayer | null = null;

/** The exact tile picture to show if the viewer's first data load outlives
 * the zoom flight, and the post as the tile listed it, so the viewer can draw
 * the reel's rail and caption over that picture while the load runs. A deep
 * link cannot inherit an old tap after two seconds. */
let openingPreview: { itemId: string; preview: ZoomPreview; post: ImmersivePreviewItem | null; recordedAt: number } | null = null;
export function peekOpeningPreview(itemId: string, now: number): ZoomPreview | null {
  return openingPreview?.itemId === itemId && now - openingPreview.recordedAt < 2000
    ? openingPreview.preview : null;
}
/** The post the tapped tile handed over (`useMediaZoomSource`'s `post`), on the same terms. */
export function peekOpeningPost(itemId: string, now: number): ImmersivePreviewItem | null {
  return openingPreview?.itemId === itemId && now - openingPreview.recordedAt < 2000
    ? openingPreview.post : null;
}

/**
 * Ends a tile's open once the screen it pushed without a zoom has had time to
 * cover the one beneath, and every touch that screen took before it was covered
 * has been handled. Those touches queue behind the new screen's first render
 * and would each open the post again; an idle callback runs only once they have
 * all gone through, however long that render took.
 */
function endTileOpenWhenSettled(serial: number) {
  setTimeout(() => {
    const whenIdle = globalThis.requestIdleCallback;
    if (typeof whenIdle !== 'function') {
      endTileOpen(serial);
      return;
    }
    try {
      whenIdle(() => endTileOpen(serial));
    } catch {
      // The legacy runtime scheduler has no idle tasks.
      endTileOpen(serial);
    }
  }, PLAIN_OPEN_SETTLE_MS);
}

function samePicture(a: ZoomPreview | null | undefined, b: ZoomPreview | null | undefined) {
  return Boolean(a && b) && a!.url === b!.url && (a!.cacheKey ?? null) === (b!.cacheKey ?? null);
}

/** Whether the layer draws two holds identically: the same picture, laid out on the same screen. */
function drawsSameStill(a: ZoomStill, b: ZoomStill) {
  return samePicture(a.preview, b.preview)
    && (a.video?.player ?? null) === (b.video?.player ?? null)
    && (a.post?.id ?? null) === (b.post?.id ?? null)
    && a.geometry.screen.width === b.geometry.screen.width
    && a.geometry.screen.height === b.geometry.screen.height
    && (a.geometry.aspectRatio ?? null) === (b.geometry.aspectRatio ?? null);
}

/** Holds a picture in the layer, forgetting that the last one was drawn if this is a different one. */
function holdStill(still: ZoomStill | null) {
  const previous = getHeldZoomPicture();
  if (!samePicture(displayedPreview, still?.preview)) displayedPreview = null;
  if (displayedVideo !== (still?.video?.player ?? null)) displayedVideo = null;
  const token = holdZoomPicture(still);
  // A lent video the layer has stopped drawing ends its loan: back to the tile,
  // or released if the tile has gone. One the reel adopted is the reel's, and
  // the call leaves it alone.
  const lent = previous?.video?.player;
  if (lent && lent !== still?.video?.player) returnVideoPlayer(lent);
  return token;
}

/**
 * Gets the layer's copy of a tile's picture drawn before it is needed — on the
 * finger going down, so that by the time it lifts the picture is on screen and
 * the flight can leave on the very next frame.
 *
 * The tile drew this picture at the tile's size, and the image cache is keyed
 * by size: the layer's screen-sized copy is a fresh decode, some 60–100 ms on
 * a slow device. Spent under the finger it costs nothing; spent after the tap
 * it is exactly the pause this whole layer exists to remove.
 *
 * The letterbox bands are decoded here too — each is the picture blurred, a
 * decode of its own — so the media's shape comes along: bands are placed by
 * it, and a still held without one draws none. Held shapeless, the bands only
 * began loading as the flight left, and the window grew with black above and
 * below the picture until they arrived, around the landing.
 *
 * `standing` holds it for an open reel's close rather than for a finger (see
 * `ZoomStill.standing`).
 *
 * The post's rail and caption are laid out here too, for the same reason as the
 * picture: under the finger they cost nothing, and a flight that has to create
 * them after the tap leaves without them (`ZoomStill.post`).
 */
function prepareZoomPicture(
  preview: ZoomPreview,
  aspectRatio: number | null,
  standing = false,
  post: ImmersivePreviewItem | null = null,
  video: ZoomVideo | null = null
) {
  // Not while a post is opening either: a finger coming down on a tile then —
  // a repeated tap, or a second tile — would swap the picture filling the screen
  // for one kept out of sight, with the reel not yet drawn underneath it.
  if (!tickerControl || !canOpenFromTile(Date.now())) return;
  if (layerScreen.width <= 0) measureLayerNow?.();
  if (layerScreen.width <= 0) return;
  const held = getHeldZoomPicture();
  // By identity, not by id: a post whose counts or saved state have moved on is
  // a different drawing, and this copy is what a close puts on screen.
  if (
    samePicture(held?.preview, preview)
    && Boolean(held?.standing) === standing
    && (held?.post ?? null) === (post ?? null)
    && (held?.video?.player ?? null) === (video?.player ?? null)
  ) return;
  stillOpacity.set(0);
  stillCarriesVideo.set(Boolean(video));
  // On the reel's pane: the window, or the window less the details panel
  // beside it on an expanded window (lib/reel-panel-layout.ts).
  holdStill({ preview, geometry: { screen: reelScreenFor(layerScreen, layerRightInset), tile: null, tileRadius: 0, aspectRatio }, standing, post, video });
}

/**
 * Begins a flight. One that carries a picture waits to move until the layer
 * has drawn it (`whenDisplayed` runs then; by default it lets the flight go);
 * one that carries nothing moves at once. An open runs `whenProgressed` once
 * the window has grown past `OPEN_PUSH_AT` — or at the deadline, if the frames
 * never come — which is when the reel itself is pushed.
 */
function startZoomFlight(
  spec: Omit<ZoomFlight, 'id' | 'displayed'>,
  { whenDisplayed, whenProgressed, displayDeadlineMs }: {
    whenDisplayed?: () => void;
    whenProgressed?: () => void;
    /** How long a picture is given to draw before the flight goes without it. */
    displayDeadlineMs?: number;
  } = {}
): ZoomFlight {
  const started = beginZoomFlight(spec);
  flightGeometry.set(spec.geometry);
  flightId.set(started.id);
  flightFlying.set(false);
  flightPushed.set(spec.direction === 'close');
  onFlightProgressed = whenProgressed ? { id: started.id, run: whenProgressed } : null;
  if (whenProgressed) setTimeout(() => handleFlightProgressed(started.id), OPEN_PUSH_DEADLINE_MS);
  if (spec.direction === 'open') {
    flightTime.set(0);
    flightProgress.set(0);
  } else {
    // From wherever the window is — the screen after a landed open, part way
    // when a close cuts an open short — rather than jumping to the far end.
    flightTime.set(reverseZoomFlightTime(flightProgress.get(), ZOOM_EASE_POWER));
  }
  flightClosing.set(spec.direction === 'close');
  const softClose = Platform.OS === 'ios' && spec.direction === 'close' && Boolean(spec.geometry.pictureOnly);
  flightCloseMs.set(softClose ? PICTURE_CLOSE_MS_IOS : CLOSE_MS);
  flightEasePower.set(softClose ? PICTURE_CLOSE_EASE_POWER_IOS : ZOOM_EASE_POWER);
  // The screen beneath comes back with the flight's own values, so it is drawn
  // in the frame the close starts moving. (Set from `dismiss` alone, it reached
  // the UI thread with the commit that started the close: the same frame on
  // the S24, but only by that coincidence.)
  if (spec.direction === 'close') setZoomUnderlayHidden(false);
  // Before the reel is pushed: the rail beside a pushed screen stays hidden
  // under it from its first frame, and comes back as the close sets off.
  setZoomReelClosing(spec.direction === 'close');
  const still: ZoomStill | null = spec.still && spec.preview
    ? {
      preview: spec.preview,
      geometry: spec.geometry,
      video: spec.video ?? null,
      post: spec.post ?? null,
    }
    : null;
  const carriesVideo = Boolean(still?.video);
  // A picture the layer has already drawn — prepared under the finger, or
  // carried by the flight this one reverses — shows at once; a new one is kept
  // invisible until the layer says it has drawn it, so neither a blur nor the
  // window's black ground is ever seen in its place. A video is never already
  // showing — the layer's own view of it has to draw first — but its window is
  // up from the start: see-through until then, with the tile playing under it.
  // (Hidden until take-off instead, the layer's view of the video stalled and
  // the clip froze through the flight.) What makes it see-through is set here,
  // in the same breath: left to follow the layer's props, it reached the UI
  // thread only after React rendered them, and for the frames between the window
  // drew a picture flight's black ground over the tile — ~33 ms of black on
  // every tap on a playing video, on an S24.
  //
  // A close carrying a video goes the other way: its window starts full-screen
  // over the reel, so it is kept out of sight until the layer's view of the
  // video has drawn — unless that view has been drawing it all along, prepared
  // for the close (`prepareClosePicture`), and it is on screen at once.
  const alreadyShowing = carriesVideo
    ? spec.direction === 'close' && displayedVideo === still?.video?.player
    : Boolean(still) && samePicture(displayedPreview, still?.preview);
  stillCarriesVideo.set(carriesVideo);
  stillOpacity.set(alreadyShowing || (carriesVideo && spec.direction === 'open') ? 1 : 0);
  // A video the layer starts drawing now needs a frame before it can be seen;
  // one it is already drawing — a close turning an open round — does not.
  if (carriesVideo && spec.direction === 'open') videoSurfaceOpacity.set(0);
  // A picture the layer is already drawing, laid out as this flight lays it
  // out — a close's, drawn ahead for it — is kept rather than held again:
  // holding it again would re-render the layer and re-set its image and bands,
  // changing nothing on screen, on the very frames the close starts moving.
  const held = getHeldZoomPicture();
  if (!(alreadyShowing && still && held && drawsSameStill(held, still))) holdStill(still);
  if (!tickerControl) {
    // Nothing to step it — no layer mounted — so it lands at once.
    flightTime.set(spec.direction === 'open' ? 1 : 0);
    flightProgress.set(spec.direction === 'open' ? 1 : 0);
    finishZoomFlight(started.id);
    return started;
  }
  if (!still) {
    takeOffZoomFlight();
    return started;
  }
  onFlightDisplayed = { id: started.id, run: whenDisplayed ?? takeOffZoomFlight };
  if (alreadyShowing) markZoomFlightDisplayed(started.id);
  else setTimeout(() => markZoomFlightDisplayed(started.id), displayDeadlineMs ?? (carriesVideo ? VIDEO_TAKEOFF_DEADLINE_MS : TAKEOFF_DEADLINE_MS));
  return started;
}

function takeOffZoomFlight() {
  if (!tickerControl || !getZoomFlight()) return;
  // Whatever the flight carries is drawn by now, or has run out of time to be.
  videoSurfaceOpacity.set(1);
  flightFlying.set(true);
  tickerControl(true);
}

/** The layer's picture is on screen: whatever the flight was waiting for it to do. */
function handleFlightDisplayed(id: number) {
  const handler = onFlightDisplayed;
  if (!handler || handler.id !== id) return;
  onFlightDisplayed = null;
  handler.run();
}

/** The open flight has grown far enough: push the reel. */
function handleFlightProgressed(id: number) {
  const handler = onFlightProgressed;
  if (!handler || handler.id !== id) return;
  onFlightProgressed = null;
  handler.run();
}

// ---------------------------------------------------------------------------
// Android's back key while a tapped tile's post is opening
// ---------------------------------------------------------------------------

/**
 * How long the layer may hold Android's back key for one open: past the time
 * a reel may still take that open over (`ORIGIN_TTL_MS`, the hold
 * `beginTileOpen` gives it), with room for a picture turned round to land.
 */
const OPEN_BACK_HOLD_MS = 2500;

/**
 * The open whose Back the layer holds, from the tap until the reel the open
 * pushes has taken it over (`claimTileOpen`), or until its picture, turned
 * round, has landed in its tile again.
 */
let openBack: { serial: number; open: ZoomFlight; turnedRound: boolean; stop: () => void } | null = null;

/**
 * Android's back key while a tapped tile's post is opening. The reel is pushed
 * only as the picture lands (`OPEN_PUSH_AT`, or after `OPEN_PUSH_DEADLINE_MS`)
 * and answers the key only once it has mounted, so until then the focused
 * screen was the one beneath, and Back went to it: on the Pixel 9a emulator,
 * Back 0.51 s after a tap on a creator page popped that page, the reel landed
 * over Home, and the next Back closed it with a plain fade, its tile's screen
 * gone (2026-11-27). So the layer takes the key for this open from the tap:
 * before the push, the picture turns round into its tile and no reel is
 * pushed (it is already moving, and the reel would only be built to be taken
 * away); after the push and before that reel is up, the reel closes as soon as
 * it has taken the open over (`isTileOpenCloseRequested`, read by
 * `useMediaZoomStage`), setting off before it is popped, as any close before
 * the hand-off does; and a press while the picture goes home is swallowed
 * until it lands. Not on iOS, where the reel is pushed at the tap under
 * UIKit's zoom and there is no back key.
 */
function holdBackForOpen(serial: number, open: ZoomFlight) {
  openBack?.stop();
  const stopListening = listenToHardwareBack(() => answerBackForOpen(serial));
  const deadline = setTimeout(() => stopHoldingBackForOpen(serial), OPEN_BACK_HOLD_MS);
  openBack = {
    serial,
    open,
    turnedRound: false,
    stop: () => {
      stopListening();
      clearTimeout(deadline);
    },
  };
}

/** The layer lets the open's Back go: its reel answers the key from here, or the open is over. */
function stopHoldingBackForOpen(serial: number | null) {
  if (!openBack || openBack.serial !== serial) return;
  openBack.stop();
  openBack = null;
}

function answerBackForOpen(serial: number): boolean {
  const held = openBack;
  if (!held || held.serial !== serial) return false;
  if (held.turnedRound) return true;
  if (onFlightProgressed?.id === held.open.id) {
    turnOpenRound(held);
    return true;
  }
  if (requestTileOpenClose(serial, Date.now())) return true;
  // Taken over meanwhile, and the reel answers; or no reel can take it over
  // any more (a push refused, or one that brought up some other screen), and
  // the press is the navigator's again.
  stopHoldingBackForOpen(serial);
  return false;
}

/** Back before the push: no reel is pushed, and the picture goes back into its tile from where it is. */
function turnOpenRound(held: NonNullable<typeof openBack>) {
  held.turnedRound = true;
  onFlightProgressed = null;
  clearPendingZoomOrigin();
  // Listening before the close begins, which tells its id as it begins: with
  // no layer to step it, a close lands inside `startZoomFlight`, before its id
  // could be read back, and the key and the tiles would stay held until the
  // hold ran out.
  let closeId: number | null = null;
  const stopWaiting = subscribeToZoomFlights((event) => {
    if (event.type === 'begin' && closeId === null) closeId = event.flight.id;
    if (event.type !== 'landed' || event.flight.id !== closeId) return;
    stopWaiting();
    // Home: tiles open posts again, and Back is the screen's.
    endTileOpen(held.serial);
    stopHoldingBackForOpen(held.serial);
  });
  const { geometry, preview, video, post } = held.open;
  startZoomFlight({ direction: 'close', geometry, preview, video: video ?? null, post: post ?? null, still: true }, {
    // A clip's window is kept out of sight until the layer's view of it has
    // drawn (`startZoomFlight`), so it is shown again as the close takes off,
    // as `dismiss` does: left hidden, the close flew an empty window.
    whenDisplayed: () => {
      if (video) stillOpacity.set(1);
      takeOffZoomFlight();
    },
  });
}

function finishZoomFlight(id: number) {
  const landed = landZoomFlight(id);
  // Superseded: the newer flight owns the ticker now.
  if (!landed) return;
  tickerControl?.(false);
  if (landed.direction !== 'close') return;
  // A picture closing alone kept its tile hidden on the way down; it shows
  // under the picture now, before the picture lets go.
  const tileShown = showZoomSourceAtLanding();
  // Landed in the tile, which is drawn underneath by now — the screen it is
  // on has been there for the whole collapse — so the picture lets go at once.
  // Left any longer it would sit over whatever floats above the tile (the tab
  // bar a Home card scrolls under), which the reel never did.
  //
  // Except over a video the tile has just been handed back: its view took the
  // player during the collapse and lets go once that view has drawn it — a
  // frame or two — rather than uncover a tile still waiting for its picture.
  const returned = getHeldZoomPicture()?.video?.player;
  if (!returned || !isVideoPlayerHandedBack(returned)) {
    if (!tileShown) {
      holdStill(null);
      return;
    }
    // The tile shows by a shared value and the picture goes by a React
    // commit, which do not reach the screen in a set order: let go together,
    // the picture went first and the tile stood empty for a frame (Home and
    // Explore on the Pixel 9a emulator). So the picture lets go two frames on.
    // Only the picture this landing held, and only while no flight has
    // started since: one that reuses the same picture keeps the token (a
    // finger down on the same tile, a re-open that is already showing it).
    const held = getHeldZoomPictureToken();
    const heldPicture = getHeldZoomPicture();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (getHeldZoomPictureToken() === held && getHeldZoomPicture() === heldPicture && !getZoomFlight()) holdStill(null);
    }));
    return;
  }
  const token = getHeldZoomPictureToken();
  let done = false;
  let stopWaiting = () => {};
  const letGo = () => {
    if (done) return;
    done = true;
    stopWaiting();
    if (getHeldZoomPictureToken() === token) holdStill(null);
  };
  stopWaiting = whenReturnedVideoDrawn(returned, letGo);
  if (!done) setTimeout(letGo, RETURN_DRAWN_DEADLINE_MS);
}

/** The layer's picture gives way to the reel underneath it, then is let go. */
function fadeOutZoomStill(onDone: () => void) {
  if (!getHeldZoomPicture()) {
    onDone();
    return;
  }
  const token = getHeldZoomPictureToken();
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    if (getHeldZoomPictureToken() === token) holdStill(null);
    onDone();
  };
  // The reel opens when the picture is actually gone from the screen, which
  // only the UI thread knows. A newer flight cuts the fade short; the reel it
  // was uncovering still opens, and the newer hold keeps its picture.
  stillOpacity.set(withTiming(0, { duration: HANDOFF_FADE_MS }, () => {
    'worklet';
    runOnJS(finish)();
  }));
  setTimeout(finish, HANDOFF_FADE_SAFETY_MS);
}

const MediaZoomSurfaceContext = createContext<string | null>(null);

/** The id of the surface a component is drawn on (`MediaZoomSurface`), or null off any. */
export function useMediaZoomSurfaceId() {
  return useContext(MediaZoomSurfaceContext);
}
/**
 * A style an Animated view takes. Since Reanimated 4.7 `useAnimatedStyle` answers a handle that
 * only Animated components accept, which `StyleProp<ViewStyle>` no longer describes.
 */
export type AnimatedViewStyle = ComponentProps<typeof Animated.View>['style'];
const MediaZoomChromeContext = createContext<AnimatedViewStyle>(null);
const MediaZoomPaintContext = createContext<(() => void) | null>(null);
const MediaZoomOpenedContext = createContext(true);
const MediaZoomLandedContext = createContext(true);

/**
 * Whether the reel is the thing on screen: the layer's picture has given way
 * to it. Anything the reel can put off until then — a player to create, a
 * badge that would flash over a still — reads it.
 */
export function useMediaZoomOpened() {
  return useContext(MediaZoomOpenedContext);
}

/**
 * Whether the flight the reel grew in has landed and the reel has drawn its
 * picture. What the flight does not show — the rail, the caption, the video's
 * own view — waits for this, so that no frame both moves the picture and creates
 * them, nor creates them together with the reel itself; and the reel is not
 * uncovered until they have been drawn (`reportChromeDrawn`).
 */
export function useMediaZoomLanded() {
  return useContext(MediaZoomLandedContext);
}

const MediaZoomUncoveringContext = createContext<ZoomUncovering>(UNCOVERED);

/**
 * When the reel starts to be uncovered (`ZoomUncovering`): a slide that plays
 * its own player waits for this, not for `useMediaZoomOpened`.
 */
export function useMediaZoomUncovering() {
  return useContext(MediaZoomUncoveringContext);
}

/** A video the tile lent the reel, and whether the reel's own view may take its player yet. */
export interface MediaZoomLentVideo {
  video: ZoomVideo;
  /**
   * The reel's view may take the player — from the hand-off on, not before. On
   * Android taking a player moves its surface out of the layer's view, and a
   * picture still growing over the reel would freeze on its last frame.
   */
  attached: boolean;
  /**
   * Under UIKit's zoom (iOS), from the hand-off until the push has landed.
   * UIKit shows the pushed screen through a portal of it (the real view is
   * hidden as the portal's source) inside a morph container whose spring
   * settles with a long sub-pixel tail. While that tail runs — the picture
   * looks still, 0.8–1.1 s after the tap, before the portals go as the push
   * completes — the video layer inside the portal can miss one frame, and the
   * poster beneath it, the clip's first frame, flashes up in the middle of the
   * clip: 18 of 244 opens on the simulator (2026-09-26). Nothing the app holds
   * changes at that frame: a per-frame native probe of the view, its ancestors
   * and the portals saw no change. The slide draws the player a second time
   * under that view until then, and the frame one view misses the other
   * shows: 0 of 73 opens.
   */
  landing: boolean;
  /**
   * Counts the times the reel has taken the player back from its tile after a
   * dismissal that was let go of (iOS). A dismissal begun with a gesture hands
   * the player to the tile as the gesture begins; the tile then holds it the
   * way it holds any player of its own, silent and reporting no progress, so a
   * slide that gets it back sets it up again.
   */
  reclaimed: number;
}

const MediaZoomLentVideoContext = createContext<MediaZoomLentVideo | null>(null);

const MediaZoomReclaimedContext = createContext(0);

/**
 * Counts the times the reel has taken back the player it handed to its tile as
 * a close began, because the close was let go of (iOS). The tile held it as one
 * of its own meanwhile, silent and reporting no time, so the reel's playing
 * slide sets it up again on each count, whether the tile had lent it or the
 * reel had built it.
 */
export function useMediaZoomReclaims() {
  return useContext(MediaZoomReclaimedContext);
}

/**
 * The tapped tile's picture, carried into the reel until the slide it belongs
 * to has painted its own; see `MediaZoomCarriedPicture`.
 */
export interface MediaZoomCarried {
  /** The post it is the picture of: the one the reel opened on. */
  itemId: string;
  preview: ZoomPreview;
  /** Its fade as the slide's own picture takes over (`CARRIED_FADE_MS`). */
  style: AnimatedViewStyle;
  /** It has been drawn: the reel's window is on screen. */
  reportDrawn: () => void;
  /**
   * For the slide drawing it, for as long as it does: the reel waits for the
   * copy to be drawn only while a slide is drawing it. Returns the release.
   */
  claim: () => () => void;
}

const MediaZoomCarriedContext = createContext<MediaZoomCarried | null>(null);

/**
 * For the reel's video slide: the player the tile lent, when this slide plays
 * the same file — to use in place of building one. Null for every other slide,
 * and for this one too once a hand-off could not adopt it.
 *
 * The same file under another signature is still the same file. A library read
 * re-signs every address it hands over, the tile's and the reel's among them:
 * matched address for address, a read landing while the reel played dropped
 * the lent player for one of the slide's own, and the clip started over.
 */
export function useMediaZoomLentVideo(url: string) {
  return mediaZoomLentVideoFor(useContext(MediaZoomLentVideoContext), url);
}

/** The same rule for a caller that holds the stage itself: the reel, which builds less under a clip that plays as it lands. */
export function mediaZoomLentVideoFor(lent: MediaZoomLentVideo | null, url: string | null | undefined) {
  if (!lent || !url) return null;
  return lent.video.url === url || signedMediaIdentity(lent.video.url) === signedMediaIdentity(url) ? lent : null;
}

const reportNothing = () => {};

/**
 * Handed to the reel's media so it can say when it has drawn something. Until
 * then the window shows the tile's own picture.
 */
export function useMediaZoomPaintReport() {
  return useContext(MediaZoomPaintContext) ?? reportNothing;
}

/**
 * Marks a screen whose tiles a reel can grow out of and return to. The id is
 * per mounted screen, so two surfaces showing the same post (Home and Explore,
 * or two creator profiles) never return a reel to the wrong one.
 */
export function MediaZoomSurface({ children, revealItem }: { children: ReactNode; revealItem?: (itemId: string) => void }) {
  const surfaceId = useId();
  useEffect(() => revealItem ? registerAppleZoomSurface(surfaceId, revealItem) : undefined, [revealItem, surfaceId]);
  useEffect(() => () => forgetAppleZoomSurface(surfaceId), [surfaceId]);
  return (
    <MediaZoomSurfaceContext.Provider value={surfaceId}>
      {children}
      <TileOpenTouchShield surfaceId={surfaceId} />
    </MediaZoomSurfaceContext.Provider>
  );
}

const takeTileOpenTouch = () => true;
/** Over the whole of the surface's parent. Spelt out: several screens' suites stand in for React Native without its StyleSheet. */
const TILE_OPEN_TOUCH_SHIELD_STYLE: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };

/**
 * Over a screen whose tile is opening a post: takes every touch until the
 * screen that open brings up can be touched, so a swipe meant for the post
 * does not scroll the grid beneath.
 *
 * Always there, and let through until an open begins. It is switched on the
 * UI thread by a value set inside the tap's own handler, not by a render, nor
 * by anything that waits for that handler to end: a view put up by a render
 * arrived after a quick swipe had begun (about 100 ms after the tap, on the
 * Pixel 9a emulator), and a scroll that has begun goes on under a view that
 * arrives over it. It fills the surface's parent, which holds the surface's
 * tiles, and is on for the tapped tile's own surface only (`lib/tile-open-touch-hold.ts`).
 */
function TileOpenTouchShield({ surfaceId }: { surfaceId: string }) {
  const shieldProps = useAnimatedProps(() => ({
    pointerEvents: tileOpenTouchHold.value === surfaceId ? ('auto' as const) : ('none' as const),
  }));
  return (
    <Animated.View
      accessible={false}
      animatedProps={shieldProps}
      collapsable={false}
      importantForAccessibility="no-hide-descendants"
      onStartShouldSetResponder={takeTileOpenTouch}
      style={TILE_OPEN_TOUCH_SHIELD_STYLE}
      testID="tile-open-touch-shield"
    />
  );
}

export interface MediaZoomSource {
  ref: RefObject<View | null>;
  hiddenStyle: AnimatedViewStyle;
  /** For the finger going down: gets the picture the flight will carry drawn. */
  prepare: () => void;
  /**
   * Measures this tile, starts the flight out of it, then runs `open` — or, on
   * iOS 18, hands the open to UIKit's zoom, which `open` carries in the push
   * (`AppleZoomOpen`; null when the reel opens under no zoom).
   */
  capture: (open: (zoom: AppleZoomOpen | null) => void) => void;
  /** Where the tile's video layer offers its player; see `lib/media-zoom-video-offer.ts`. */
  offerVideo: OfferMediaZoomVideo;
  /**
   * This tile's address (`zoomTileKey`), under which a reel closing into it
   * hands back the player it carried away; null for a tile outside a surface.
   */
  tileKey: string | null;
  /** The identifier this tile's view is registered with UIKit's zoom under (iOS 18); null elsewhere. */
  appleZoomId: string | null;
  /** Rounded edge of the native source snapshot. */
  radius?: number;
  /** width / height of the media as the reel draws it, as the tile was given it. */
  aspectRatio: number | null;
  /**
   * iOS 18: the tile's picture, drawn in the view a close shrinks the reel
   * into while a reel showing that picture is up (`useAppleZoomReturnPicture`).
   */
  returnPicture?: AppleZoomReturnPicture;
}

/**
 * The tile half of the hand-off: registers this tile under the post it shows,
 * measures it when it is tapped, and hides it while the reel stands in for it.
 */
export function useMediaZoomSource({
  itemId,
  radius = 0,
  aspectRatio: declaredAspectRatio,
  preview = null,
  post = null,
  enabled = true,
}: {
  itemId: string;
  radius?: number;
  /**
   * width / height of the media as the reel draws it (`mediaItemAspectRatio`
   * on the media the reel opens on), or null when the tile cannot know it.
   * Required, so that no tile leaves it out: a flight without it takes the
   * tile's crop for the media's shape, grows and bands a picture that is not
   * the one the reel shows, and is corrected only once the reel mounts, most of
   * the way through.
   */
  aspectRatio: number | null;
  /** What this tile is showing, so the reel can carry it while it builds. */
  preview?: ZoomPreview | null;
  /**
   * The post as the reel will list it (`buildImmersiveShowcaseItems` with the
   * source the tile opens), so the flight can draw its rail and caption from
   * the first frame; see `ZoomStill.post`. Null flies the picture alone.
   */
  post?: ImmersivePreviewItem | null;
  enabled?: boolean;
}): MediaZoomSource {
  const aspectRatio = useDecodedImageAspectRatio(declaredAspectRatio, preview?.url);
  const surfaceId = useContext(MediaZoomSurfaceContext);
  const ref = useRef<View | null>(null);
  const hidden = useSharedValue(0);
  const hiddenStyle = useAnimatedStyle(() => ({ opacity: 1 - hidden.value }));
  const active = Boolean(surfaceId) && enabled && Boolean(itemId);
  // iOS 18: the tile's view is registered with UIKit's zoom under this
  // identifier (`AppleZoomSource`), and a tap sends it along in the push.
  const appleZoomId = active && surfaceId && isAppleZoomAvailable() ? appleZoomSourceId(surfaceId, itemId) : null;

  const measure = useCallback((report: (rect: ZoomRect | null) => void) => {
    const node = ref.current;
    if (!node || typeof node.measure !== 'function') {
      report(null);
      return;
    }
    // In the layer's own coordinates: page position minus the layer's. Not
    // `measureInWindow` — on Android that window begins below the status bar
    // and cutout, which put every tile some 54dp higher than it was drawn.
    node.measure((_x, _y, width, height, pageX, pageY) => {
      if (!(width > 0 && height > 0) || !Number.isFinite(pageX) || !Number.isFinite(pageY)) {
        report(null);
        return;
      }
      report({ x: pageX - layerOrigin.x, y: pageY - layerOrigin.y, width, height });
    });
  }, []);

  // Registered on what the tile *is*, not on the identity of the object
  // describing it: a preview built during render is a new object every time,
  // and re-registering on every render would churn the whole list.
  const previewUrl = preview?.url ?? null;
  const previewCacheKey = preview?.cacheKey ?? null;
  const previewThumbhash = preview?.thumbhash ?? null;
  useEffect(() => {
    if (!active || !surfaceId) return;
    return registerZoomSource(surfaceId, itemId, {
      radius,
      aspectRatio,
      preview: previewUrl ? { url: previewUrl, cacheKey: previewCacheKey, thumbhash: previewThumbhash } : null,
      measure,
      setHidden: (value) => hidden.set(value ? 1 : 0),
    });
  }, [active, aspectRatio, hidden, itemId, measure, previewCacheKey, previewThumbhash, previewUrl, radius, surfaceId]);

  const prepare = useCallback(() => {
    if (!active) return;
    if (post) postPreparer?.(post);
    if (LAYER_FLIGHT && preview) prepareZoomPicture(preview, aspectRatio, false, post);
  }, [active, aspectRatio, post, preview]);

  // A ref, not state: the offer changes as players come and go while the feed
  // scrolls, and nothing renders from it — only a tap reads it.
  const videoOfferRef = useRef<MediaZoomVideoOffer | null>(null);
  const offerVideo = useCallback<OfferMediaZoomVideo>((offer) => {
    videoOfferRef.current = offer;
    return () => {
      // A replacement player can mount before the one it replaces unmounts.
      if (videoOfferRef.current === offer) videoOfferRef.current = null;
    };
  }, []);

  const capture = useCallback((open: (zoom: AppleZoomOpen | null) => void) => {
    // One tap opens one post: a tap while an earlier tap's post is still
    // opening, or while a close is still landing, opens nothing
    // (`beginTileOpen`). A zoomed open lasts until the reel it pushes can be
    // touched; one without a zoom until its screen has covered this one.
    const openSerial = beginTileOpen(Date.now(), undefined, surfaceId);
    if (openSerial === null) return;
    openingPreview = active && preview ? { itemId, preview, post: post ?? null, recordedAt: Date.now() } : null;
    const openPlainly = () => {
      clearPendingZoomOrigin();
      open(null);
      endTileOpenWhenSettled(openSerial);
    };
    // Nothing to grow: no surface, or no picture to grow with.
    if (!active || !surfaceId || !preview) {
      openPlainly();
      return;
    }
    if (!LAYER_FLIGHT) {
      // iOS: UIKit grows the reel out of this very view (lib/apple-zoom.ts),
      // so nothing is measured and nothing flies. A playing video is lent all
      // the same — the reel plays on with the tile's player instead of starting
      // the clip over — and the tile keeps drawing it under UIKit's crossfade
      // until the push has landed (`holdVideoLoan`). Without the zoom (before
      // iOS 18) the reel simply opens under the navigator's fade.
      if (!appleZoomId) {
        openPlainly();
        return;
      }
      const offer = videoOfferRef.current;
      const video = offer && offer.hasFrame() && lendVideoPlayer(offer.player, offer.reattach)
        ? { player: offer.player, url: offer.url }
        : null;
      if (video) holdVideoLoan(video.player, zoomTileKey(surfaceId, itemId), video.url);
      setPendingZoomOrigin({
        surfaceId,
        itemId,
        rect: null,
        radius,
        aspectRatio,
        preview,
        video,
        flightId: null,
        native: true,
        recordedAt: Date.now(),
      });
      // The reel grows out of the page-shaped view beside the tile (`MediaZoomSourceView`).
      open({ sourceId: appleZoomOpenSourceId(appleZoomId) });
      endTileOpenWhenSettled(openSerial);
      return;
    }
    let handled = false;
    const start = (rect: ZoomRect | null) => {
      if (handled) return;
      handled = true;
      // The layer measures itself when it is laid out; a module reloaded since
      // (development) has forgotten, and asks again.
      if (layerScreen.width <= 0) measureLayerNow?.();
      // The reel's pane: the window, or the window less the details panel.
      const screen = reelScreenFor(layerScreen, layerRightInset);
      if (!rect || screen.width <= 0 || screen.height <= 0) {
        openPlainly();
        return;
      }
      // A video playing in the tile flies itself, not its poster: the poster is
      // the clip's first frame, and the tile has been showing a later one. Only
      // a player that has drawn something can stand in for the tile.
      const offer = videoOfferRef.current;
      const video = offer && offer.hasFrame() && lendVideoPlayer(offer.player, offer.reattach)
        ? { player: offer.player, url: offer.url }
        : null;
      // The reel is pushed once the picture is most of the way to the screen,
      // from a later task than this tap's: a push made here would render the
      // reel inside this very event, and every UI-thread update queued behind
      // it — the flight's own start included — would wait on that render.
      const flight = startZoomFlight({
        direction: 'open',
        geometry: {
          screen,
          tile: rect,
          tileRadius: radius,
          // A tile that does not know its media's shape is taken at its own.
          aspectRatio: aspectRatio ?? rect.width / rect.height,
        },
        preview,
        video,
        post,
        still: true,
      }, { whenProgressed: () => open(null) });
      setPendingZoomOrigin({
        surfaceId,
        itemId,
        rect,
        radius,
        aspectRatio,
        preview,
        video,
        flightId: flight.id,
        recordedAt: Date.now(),
      });
      // Android's back key is this open's until its reel can answer it.
      holdBackForOpen(openSerial, flight);
    };
    measure(start);
    // Fabric answers `measureInWindow` before it returns. A host that does not
    // must never swallow the tap, so the plain open runs instead.
    start(null);
  }, [active, appleZoomId, aspectRatio, itemId, measure, post, preview, radius, surfaceId]);

  const tileKey = active && surfaceId ? zoomTileKey(surfaceId, itemId) : null;
  // iOS 18: the picture a reel closing into this tile lands on (lib/apple-zoom-surface.ts).
  const returnPicture = useAppleZoomReturnPicture(appleZoomId ? surfaceId : null, itemId, preview);

  return { ref, hiddenStyle, prepare, capture, offerVideo, tileKey, appleZoomId, aspectRatio, radius, returnPicture };
}

/**
 * Wraps the part of a tile that is the media — the rectangle the reel grows out
 * of, and the one that empties while the reel holds its content.
 */
export function MediaZoomSourceView({
  source,
  style,
  children,
}: {
  source: MediaZoomSource;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  // Under UIKit's zoom the tile works out where on the reel's screen it lines
  // up (`AppleZoomSource`), from its size. Listened for from the first mount
  // wherever the zoom runs: a view given `onLayout` later hears nothing until
  // its size next changes.
  const [appleZoomTile, setAppleZoomTile] = useState<ZoomSize | null>(null);
  const measureAppleZoomTile = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setAppleZoomTile((current) => (current?.width === width && current.height === height ? current : { width, height }));
  }, []);
  const zoomed = Boolean(source.appleZoomId);
  const radius = source.radius ?? 0;
  // The view UIKit's zoom grows the reel out of: the reel's whole screen at the
  // tile's scale, placed so that its picture covers the tile
  // (`appleZoomPageFrame`), so that the zoom lines up with the whole screen and
  // its first frame has nothing to move. Until the tile has a size, the tile's
  // own rectangle.
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const { right: rightInset } = useSideInsets();
  const pageFrame = useMemo(
    () => (zoomed && appleZoomTile ? appleZoomPageFrame(reelScreenFor({ width: screenWidth, height: screenHeight }, rightInset), source.aspectRatio, appleZoomTile) : null),
    [appleZoomTile, rightInset, screenHeight, screenWidth, source.aspectRatio, zoomed]
  );
  return (
    // Both wrappers stay out of the layout's way: `flexBasis: 'auto'` keeps a
    // tile that sizes itself from its media (a feed card) at its own height,
    // while `flexGrow` lets one that fills a slot its parent sized (a profile
    // tile, which is `flex: 1` inside a fixed cell) still fill it. Without the
    // grow those tiles collapse to nothing.
    <Animated.View collapsable={false} style={[ZOOM_SOURCE_FILL, style, source.hiddenStyle]}>
      <View
        ref={source.ref}
        collapsable={false}
        onLayout={isAppleZoomAvailable() ? measureAppleZoomTile : undefined}
        // Clipped to the tile's corners under the zoom, as the views beside it
        // are drawn with. Hidden while the picture a close lands on stands in
        // for it (`AppleZoomReturnPicture.covers`).
        style={[
          ZOOM_SOURCE_FILL,
          zoomed ? { borderRadius: radius, borderCurve: 'continuous', overflow: 'hidden' } : null,
          source.returnPicture?.covers ? ZOOM_SOURCE_COVERED : null,
        ]}
      >
        <MediaZoomVideoOfferContext.Provider value={source.offerVideo}>
          <MediaZoomTileKeyContext.Provider value={source.tileKey}>
            <MediaZoomTileShapedContext.Provider value={zoomed}>
              {children}
            </MediaZoomTileShapedContext.Provider>
          </MediaZoomTileKeyContext.Provider>
        </MediaZoomVideoOfferContext.Provider>
        {zoomed && source.returnPicture ? (
          // Keyed on the tile's post: a list cell handed another post starts
          // with no picture of the last one to fade.
          <ZoomReturnVeil key={source.appleZoomId} returnPicture={source.returnPicture} />
        ) : null}
      </View>
      {/*
        iOS 18: UIKit's zoom (lib/apple-zoom.ts) is given two views beside the
        tile, never the tile itself. It resizes the view it grows or shrinks
        the reel with to the window, and React Native content keeps the size
        and place Yoga gave it: given the tile, its picture dropped inside its
        own frame as an open began, and a see-through copy of the card rode
        over the growing reel (owner's iPhone, 2026-11-07). The view an open
        grows out of is empty, so there is nothing in it UIKit could move, and
        the tile stays where it is under the window, playing on. The one a
        close shrinks into is empty too until a reel showing the tile's still
        picture is up, and then draws that picture in an image view, which
        fills its bounds as UIKit changes them: the reel's page crossfades into
        it on the way down, so the picture is there all the way into the tile
        (lib/apple-zoom-surface.ts).
      */}
      {zoomed ? (
        // The view a close shrinks the reel into: the tile's own rectangle and
        // corners, lined up with the part of the picture the tile shows, so the
        // page comes down into the tile's shape and lands on the tile itself.
        <AppleZoomSource identifier={source.appleZoomId} aspectRatio={source.aspectRatio} tile={appleZoomTile}>
          <AppleZoomReturnPictureView returnPicture={source.returnPicture} radius={radius} />
        </AppleZoomSource>
      ) : null}
      {zoomed && source.appleZoomId ? (
        // The view an open grows the reel out of (`appleZoomOpenSourceId`).
        <AppleZoomSource identifier={appleZoomOpenSourceId(source.appleZoomId)} aspectRatio={source.aspectRatio} tile={appleZoomTile} pageShaped={pageFrame !== null}>
          <View
            pointerEvents="none"
            collapsable={false}
            style={pageFrame
              ? { position: 'absolute', left: pageFrame.page.x, top: pageFrame.page.y, width: pageFrame.page.width, height: pageFrame.page.height }
              : StyleSheet.absoluteFill}
          />
        </AppleZoomSource>
      ) : null}
    </Animated.View>
  );
}

const ZOOM_SOURCE_FILL = { flexGrow: 1, flexBasis: 'auto' } as const;
const ZOOM_SOURCE_COVERED = { opacity: 0 } as const;

/** How long a tile's own marks take to come back over the picture a close landed. */
export const ZOOM_RETURN_VEIL_FADE_MS = 160;

/**
 * The picture a close landed (lib/apple-zoom-surface.ts) once more, over the
 * tile it landed in, fading: the tile's badges, shade and names come back
 * through it instead of all at once a moment after the picture has stopped.
 *
 * The picture UIKit flew cannot do this itself. It is drawn over the tile
 * until the reel lets it go, and a copy UIKit flies takes no opacity from its
 * view (components/apple-zoom.ios.tsx), so it goes in one frame, with the tile
 * shown under it in the same commit. This one is the tile's own child, in the
 * tile's own place and at its scale, so the two never part by a pixel while it
 * fades; it is there from the moment the picture is held, under the same cover
 * as the rest of the tile.
 */
function ZoomReturnVeil({ returnPicture }: { returnPicture: AppleZoomReturnPicture }) {
  const { picture } = returnPicture;
  // The picture last held, kept on while it fades.
  const [veil, setVeil] = useState<ZoomPreview | null>(picture);
  if (picture && picture !== veil) setVeil(picture);
  const fading = picture === null && veil !== null;
  useEffect(() => {
    if (!fading) return undefined;
    // A little past the fade, which runs off this thread.
    const done = setTimeout(() => setVeil(null), ZOOM_RETURN_VEIL_FADE_MS + 40);
    return () => clearTimeout(done);
  }, [fading]);
  return veil ? <ZoomReturnVeilPicture picture={veil} fading={fading} /> : null;
}

/** Apart from `ZoomReturnVeil` so that only a tile with a picture to fade makes a shared value. */
function ZoomReturnVeilPicture({ picture, fading }: { picture: ZoomPreview; fading: boolean }) {
  const opacity = useSharedValue(1);
  useEffect(() => {
    opacity.set(fading ? withTiming(0, { duration: ZOOM_RETURN_VEIL_FADE_MS }) : 1);
  }, [fading, opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, style]}>
      <Image
        accessible={false}
        source={{ uri: picture.url, cacheKey: picture.cacheKey ?? undefined }}
        contentFit="cover"
        transition={0}
        cachePolicy="memory-disk"
        style={StyleSheet.absoluteFill}
      />
    </Animated.View>
  );
}

export interface MediaZoomStageValue {
  /** True while the reel is growing out of, or shrinking back into, a tile. */
  zooming: boolean;
  /**
   * The reel came up under UIKit's own zoom (iOS, lib/apple-zoom.ts), which
   * grows it out of the tile: its black comes in behind its picture as the
   * push runs (`AppleZoomOpenGround`). Fixed for the reel's life.
   */
  nativeZoom: boolean;
  /** Latches once the reel is the thing on screen: work it can defer waits on this. */
  opened: boolean;
  /**
   * Latches once the flight has landed, before the reel is uncovered. The
   * picture on screen is standing still from here, so heavy work the reel has
   * put off — its neighbouring slides and their players, which hold the UI
   * thread for a stretch — is done now, unseen, rather than once the reel is up
   * and its video has started moving.
   */
  landed: boolean;
  /** The moment the reel starts to be uncovered; see `ZoomUncovering`. */
  uncovering: ZoomUncovering;
  /**
   * Latches once the reel has drawn its picture, or stopped waiting for it. The
   * reel is pushed as the flight lands, and what it mounts after its picture —
   * the rail, the caption, the video's own view — waits for this as well as for
   * `landed`: mounted with the reel, they made its one long frame longer still.
   */
  drawn: boolean;
  /**
   * For a slide beside the one the reel opened on, when it has been laid out:
   * the neighbours have been mounted and drawn, and the reel can be uncovered.
   */
  reportNeighbourDrawn: () => void;
  /**
   * For the slide the reel is on, when the rail and caption it mounts on landing
   * have been laid out: they fade in with the reel, so it waits for them.
   */
  reportChromeDrawn: () => void;
  /**
   * Latches once that rail and caption have been drawn (or the wait for them
   * has run out). The neighbouring slides mount after it rather than with it:
   * together they held an S24's UI thread for one 59 ms frame, two frames of a
   * video still playing in the landed picture.
   */
  chromeDrawn: boolean;
  /**
   * Touch handling for the stage and its window, switched on the UI thread: a
   * reel in flight takes every touch itself and answers none, without the
   * React re-render of the whole reel that flipping a prop would cost.
   */
  stageProps: Partial<{ pointerEvents: 'box-none' | 'auto' }>;
  clipProps: Partial<{ pointerEvents: 'box-none' | 'none' }>;
  stageStyle: AnimatedViewStyle;
  groundStyle: AnimatedViewStyle;
  clipStyle: AnimatedViewStyle;
  pageStyle: AnimatedViewStyle;
  chromeStyle: AnimatedViewStyle;
  /**
   * The tile's picture, for the slide of the post the reel opened on to draw
   * over its own media until that has painted (`MediaZoomCarriedPicture`).
   * Null once it has, and for a tile that lent its playing video instead.
   */
  carried: MediaZoomCarried | null;
  /** The tile's playing video, for the slide that plays it; see `useMediaZoomLentVideo`. */
  lentVideo: MediaZoomLentVideo | null;
  /**
   * Counts the times the reel has taken back a player it handed to its tile
   * for a close that was let go of (iOS), the reel's own player as well as one
   * the tile lent (`useMediaZoomReclaims`).
   */
  reclaimed: number;
  reportPainted: () => void;
  /** Closes the reel: shrinks it back into the current post's tile, then leaves. */
  dismiss: () => void;
}

/**
 * The reel half of the hand-off. Returns the styles `MediaZoomStage` draws with
 * and the dismissal the reel's own exits run through.
 */
export function useMediaZoomStage({
  screen,
  besidePanel = false,
  initialItemId,
  activeItemId,
  aspectRatio,
  activePicture = null,
  activePost = null,
  reducedMotion,
  ready,
  expectsNeighbours,
  activeVideoUrl = null,
  playerFor,
  onCloseStart,
  onExit,
}: {
  screen: ZoomSize;
  /**
   * The reel stands beside the details panel of an expanded window
   * (lib/reel-panel-layout.ts), the viewer's own answer: `screen` is then the
   * pane left of it. Without it every close is judged on `screen` alone, as on
   * a phone; the flight layer's measured size is not asked, since on Android 14
   * and older it takes in the navigation bar and a cutout that the window
   * leaves out (review of #1011).
   */
  besidePanel?: boolean;
  /** The post the reel was opened on, which is what a hand-off is keyed to. */
  initialItemId: string;
  /**
   * The post the reader is on now. A close returns to the tile the reel was
   * opened from, and to this post's tile only once that one has gone
   * (`zoomCloseItemId`).
   */
  activeItemId: string | null;
  /** width / height of the media the reel is drawing, so the flight lands on it. */
  aspectRatio: number | null;
  /** The picture the reel is drawing now, for a close that has to leave the reel behind. */
  activePicture?: ZoomPreview | null;
  /**
   * The post the reel is on, so a close carries its rail and caption down into
   * the tile instead of shrinking a bare picture (`ZoomStill.post`).
   */
  activePost?: ImmersivePreviewItem | null;
  reducedMotion: boolean;
  /** The reel has its first slide in place. */
  ready: boolean;
  /**
   * The reel has slides beside the one it opens on, which it mounts once the
   * flight lands and which report `reportNeighbourDrawn`. A reel of one post
   * has none to wait for.
   */
  expectsNeighbours: boolean;
  /** The stream of the video the reel is showing now, if it is showing one. */
  activeVideoUrl?: string | null;
  /**
   * The player the reel's slide for this post and stream is drawing with. A close
   * into the tile hands it back only when it is still the one the tile lent.
   */
  playerFor?: (itemId: string, url: string) => VideoPlayer | null;
  /**
   * The close has set off: the reel has gone out of sight, or its window has
   * begun to shrink, and the screen beneath is what the reader sees round it.
   * Told once. The reel is popped later, as late as its landing (`onExit`).
   */
  onCloseStart?: () => void;
  onExit: () => void;
}): MediaZoomStageValue {
  const [origin] = useState<ZoomOrigin | null>(() => (
    reducedMotion ? null : peekPendingZoomOrigin(initialItemId, Date.now())
  ));
  // The reel came up under UIKit's own zoom (lib/apple-zoom.ts): the picture
  // and its movement are UIKit's, and only a lent video is the stage's to take.
  const nativeZoom = Boolean(origin?.native);
  const zooming = Boolean(origin) && !nativeZoom;
  const navigation = useNavigation();

  // 1 while this reel's window is the flight's window; 0 when it is simply the screen.
  const following = useSharedValue(zooming ? 1 : 0);
  const localGeometry = useSharedValue<ZoomGeometry>({ screen, tile: null, tileRadius: 0, aspectRatio: null });
  const stageOpacity = useSharedValue(zooming || reducedMotion || !PLAIN_DISSOLVE ? 1 : 0);
  // Whether the close under way dissolves the reel into its tile (`CLOSE_DISSOLVE_FROM`).
  const closeDissolves = useSharedValue(false);

  // A lent video is drawn by the reel's own slide from the moment it is
  // adopted, so there is no copy of the tile's poster to carry over it — a
  // poster left there would sit on top of the video it stands in for.
  const lentVideo = origin?.video ?? null;
  const [videoHandoff, setVideoHandoff] = useState<'pending' | 'attached' | 'failed'>(lentVideo ? 'pending' : 'failed');
  const adoptedVideoRef = useRef<VideoPlayer | null>(null);
  const [videoLanding, setVideoLanding] = useState(nativeZoom && Boolean(lentVideo));
  const carriedPreview = lentVideo ? null : origin?.preview ?? null;
  const [carried, setCarried] = useState<ZoomPreview | null>(carriedPreview);
  const carryingRef = useRef(Boolean(carriedPreview));
  const carriedOpacity = useSharedValue(carriedPreview ? 1 : 0);
  // How many slides are drawing that copy (`MediaZoomCarriedPicture`): only a
  // media page of the post the reel opened on does.
  const copiesDrawnRef = useRef(0);
  const claimCarried = useCallback(() => {
    copiesDrawnRef.current += 1;
    return () => {
      copiesDrawnRef.current -= 1;
    };
  }, []);

  const [opened, setOpened] = useState(!zooming);
  const interactive = useSharedValue(zooming ? 0 : 1);
  const openedRef = useRef(!zooming);
  // The flight may have landed before this reel could listen for it.
  const landedRef = useRef(!origin || getZoomFlight()?.id !== origin.flightId);
  const [landed, setLanded] = useState(landedRef.current);
  const neighboursDrawnRef = useRef(!zooming);
  const chromeDrawnRef = useRef(!zooming);
  const [chromeDrawn, setChromeDrawn] = useState(!zooming);
  const expectsNeighboursRef = useRef(expectsNeighbours);
  expectsNeighboursRef.current = expectsNeighbours;
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const drawnRef = useRef(false);
  const [drawn, setDrawn] = useState(!zooming);
  const settledRef = useRef(!zooming || !WAIT_FOR_TRANSITION);
  const handoffRef = useRef(!zooming);
  const [uncovering] = useState(() => createZoomUncovering(!zooming));
  const dismissingRef = useRef(false);
  const leftRef = useRef(false);
  /**
   * The close under way. `popsAtLanding`: a picture's close on Android, flying
   * home alone or turned round before the hand-off, whose reel is popped once
   * the picture has landed and let go (`leaveOnceReleased`).
   */
  const closeRef = useRef<{ id: number; live: boolean; dissolves: boolean; popsAtLanding: boolean } | null>(null);
  /** Gives the tile back to UIKit's zoom after a picture-only close (`withholdAppleZoomSource`). */
  const restoreZoomSourceRef = useRef<(() => void) | null>(null);
  /** The flight this reel follows and may reshape: its open, then its close. */
  const ownFlightRef = useRef<number | null>(origin?.flightId ?? null);
  const hiddenItemRef = useRef<string | null>(null);
  const activeItemRef = useRef(activeItemId ?? initialItemId);
  activeItemRef.current = activeItemId ?? initialItemId;
  const screenRef = useRef(screen);
  screenRef.current = screen;
  const besidePanelRef = useRef(besidePanel);
  besidePanelRef.current = besidePanel;
  const aspectRef = useRef(aspectRatio);
  aspectRef.current = aspectRatio;
  const pictureRef = useRef(activePicture);
  pictureRef.current = activePicture;
  const postRef = useRef(activePost);
  postRef.current = activePost;
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;
  const onCloseStartRef = useRef(onCloseStart);
  onCloseStartRef.current = onCloseStart;
  const closeStartedRef = useRef(false);
  const activeVideoUrlRef = useRef(activeVideoUrl);
  activeVideoUrlRef.current = activeVideoUrl;
  const playerForRef = useRef(playerFor);
  playerForRef.current = playerFor;
  /** The player this reel handed back to its tile, which it must leave alone. */
  const handedBackRef = useRef<VideoPlayer | null>(null);
  /**
   * The tap's open that pushed this reel, which this reel ends: once it can be
   * touched — straight away for a reel that did not grow out of a tile, once the
   * hand-off is over for one that did — or once it has gone. Until then taps on
   * the tiles it does not yet cover open nothing. Claimed before any other
   * effect here runs, so a hand-off finished on mount still ends it.
   */
  const tileOpenRef = useRef<number | null>(null);
  /** Back was pressed after this reel was pushed and before it could answer it: it closes as soon as it is up. */
  const closeOnArrivalRef = useRef(false);
  useEffect(() => {
    const claimed = claimTileOpen(Date.now());
    if (claimed === null) return;
    tileOpenRef.current = claimed;
    // The layer held Android's back key for this open until now
    // (`holdBackForOpen`); the reel's own takes it from here.
    closeOnArrivalRef.current = isTileOpenCloseRequested(claimed);
    stopHoldingBackForOpen(claimed);
    if (openedRef.current) endTileOpenWhenSettled(claimed);
    return () => endTileOpen(claimed);
  }, []);

  const updateGeometry = useCallback((patch: Partial<ZoomGeometry>) => {
    localGeometry.set({ ...localGeometry.get(), ...patch });
    // Only the flight this reel is part of; never one another tile has started.
    if (ownFlightRef.current !== null && ownFlightRef.current === flightId.get()) {
      flightGeometry.set({ ...flightGeometry.get(), ...patch });
    }
  }, [localGeometry]);

  useEffect(() => {
    updateGeometry({ screen });
  }, [screen.height, screen.width, updateGeometry]);

  useEffect(() => {
    if (aspectRatio) updateGeometry({ aspectRatio });
  }, [aspectRatio, updateGeometry]);

  // The reel stands in for one tile at a time: the one it opened from until the
  // reader swipes, then whichever post they are on. Both swaps happen under a
  // reel that covers the screen, so neither is visible.
  const holdTile = useCallback((itemId: string | null) => {
    // Never under a native zoom: the tile is the view UIKit shrinks the reel back into.
    const surfaceId = nativeZoom ? null : origin?.surfaceId;
    if (!surfaceId || hiddenItemRef.current === itemId) return;
    if (hiddenItemRef.current) setZoomSourceHidden(surfaceId, hiddenItemRef.current, false);
    hiddenItemRef.current = itemId;
    if (itemId) setZoomSourceHidden(surfaceId, itemId, true);
  }, [nativeZoom, origin]);

  // The close has set off (`onCloseStart`), once, however it closes.
  const closeSetsOff = useCallback(() => {
    if (closeStartedRef.current) return;
    closeStartedRef.current = true;
    onCloseStartRef.current?.();
  }, []);

  // Under UIKit's zoom: what the pop asked for below hands to the tile first
  // (`handBackForNativeClose`, set further down).
  const handBackOnLeaveRef = useRef<(() => void) | null>(null);
  const leave = useCallback(() => {
    if (leftRef.current) return;
    leftRef.current = true;
    closeSetsOff();
    clearHiddenZoomSources();
    setZoomUnderlayHidden(false);
    handBackOnLeaveRef.current?.();
    setZoomReelClosing(true);
    onExitRef.current();
  }, [closeSetsOff]);

  // A picture that flew home alone lets go of its tile a frame or two after it
  // lands (`finishZoomFlight`), and its reel is popped once it has: popped at
  // the landing, the route's removal, a render that holds the JS thread
  // (~120 ms on the S24), ran before the release could, and the landed picture
  // stood over its tile, and over the tab bar or status strip in front of it,
  // for that long (review of #947). A frame after the release, so the layer's
  // commit is on screen before that render starts. The safety net
  // (`armCloseBackstop`) still pops a reel whose picture is never let go.
  const releaseWaitRef = useRef<(() => void) | null>(null);
  const leaveOnceReleased = useCallback(() => {
    const landed = getHeldZoomPicture();
    if (!landed) {
      requestAnimationFrame(leave);
      return;
    }
    releaseWaitRef.current?.();
    const stopWaiting = subscribeToHeldZoomPicture(() => {
      if (getHeldZoomPicture() === landed) return;
      stopWaiting();
      releaseWaitRef.current = null;
      requestAnimationFrame(leave);
    });
    releaseWaitRef.current = stopWaiting;
  }, [leave]);
  useEffect(() => () => releaseWaitRef.current?.(), []);

  // The net that keeps a closing reel from sticking: `leave`, once, if
  // nothing else has by then. Armed at the press for a close that never takes
  // off (a tile that never answers its measure, a flight another one
  // replaced), and armed again from the take-off of a close that pops at its
  // landing. Timed from the press alone, it reached a picture whose copy took
  // its whole draw deadline, flew ~200 ms and waited ~3 frames for the release
  // (~600–650 ms at 60 Hz) before it had landed on a busy thread, and popped
  // the reel mid-flight or before the picture let go (review of #947).
  // Never armed for a reel that has left, or has gone some other way: a
  // take-off asked for a frame before a stack reset could re-arm it after the
  // unmount below had cleared it, and 670 ms later its `leave` showed every
  // tile a reel opened since was holding hidden (`clearHiddenZoomSources` is
  // the whole app's) and told a dead screen to close (review of #949).
  const closeBackstopRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unmountedRef = useRef(false);
  const armCloseBackstop = useCallback(() => {
    if (unmountedRef.current || leftRef.current) return;
    if (closeBackstopRef.current) clearTimeout(closeBackstopRef.current);
    closeBackstopRef.current = setTimeout(() => {
      closeBackstopRef.current = null;
      leave();
    }, DISMISS_SAFETY_MS + RETURN_DRAWN_DEADLINE_MS);
  }, [leave]);
  useEffect(() => () => {
    unmountedRef.current = true;
    if (closeBackstopRef.current) clearTimeout(closeBackstopRef.current);
  }, []);

  // A reel that goes without closing brings the screen beneath it back, in the
  // commit that removes it (`lib/route-removal.ts`), and one that comes back
  // into view is not closing (`useZoomReelRoute`).
  useZoomReelRoute(navigation);
  useEffect(() => () => setZoomUnderlayHidden(false), []);
  // The rail beside a pushed screen, drawn over this reel, stays hidden until
  // the reel's close begins (`useZoomReelClosing`). A reel opened without a
  // flight clears the last close here.
  useEffect(() => setZoomReelClosing(false), []);

  /**
   * The player to hand back to the tile a close lands in: the one the opening
   * tile lent, or one the reel created, if the tile accepts that exact stream.
   */
  const returnableVideo = useCallback((): (ZoomVideo & { tileKey: string }) | null => {
    const adopted = adoptedVideoRef.current;
    // A player created in the reel goes to the tile the close lands in, when
    // that is the post on screen (`zoomCloseItemId`): a tile that was not
    // playing when it was tapped, or a poster-only one. Another post's tile is
    // somewhere the reel is not going. Android handed back only a lent player
    // until 2026-12-09, and a tile tapped while it was not playing started its
    // clip over once the reel had dissolved into it (filmed on the emulator).
    const itemId = activeItemRef.current;
    if (
      origin && activeVideoUrlRef.current
      && zoomCloseItemId(origin.itemId, itemId, Boolean(getZoomSource(origin.surfaceId, origin.itemId))) === itemId
    ) {
      const url = activeVideoUrlRef.current;
      const tileKey = zoomTileKey(origin.surfaceId, itemId);
      const player = playerForRef.current?.(itemId, url);
      // A player that failed is not handed back: its tile would lift its poster
      // off a surface that never draws (lib/use-video-load-recovery.ts). Nor
      // one that has not drawn yet (Back before the clip appeared): the tile
      // lifts its poster for a player handed back, and stood bare until that
      // player's first frame, for good on a stalled load. It keeps its own
      // player and poster, and the close dissolves into it
      // (lib/video-player-drawn.ts).
      if (player && !isVideoPlayerUnusable(player) && hasVideoPlayerDrawn(player) && tileAcceptsVideoReturn(tileKey, url)) return { player, url, tileKey };
    }
    if (!origin || !lentVideo || adopted !== lentVideo.player || isVideoPlayerUnusable(adopted)) return null;
    if (activeItemRef.current !== origin.itemId || activeVideoUrlRef.current !== lentVideo.url) return null;
    if (playerForRef.current?.(origin.itemId, lentVideo.url) !== adopted) return null;
    const tileKey = zoomTileKey(origin.surfaceId, origin.itemId);
    if (!tileAcceptsVideoReturn(tileKey, lentVideo.url)) return null;
    return { player: adopted, url: lentVideo.url, tileKey };
  }, [lentVideo, origin]);

  // Under iOS's own zoom the reel is the thing on screen from its first frame,
  // so a lent player is taken at once: the reel's slide draws it while the
  // tile's own view keeps drawing it under UIKit's crossfade, until the push
  // has landed (`holdVideoLoan`). It goes back the moment a pop begins —
  // whether Back, the edge swipe, a pinch or a drag began it — so the tile
  // shows the clip carrying on while the reel shrinks into it.
  useLayoutEffect(() => {
    if (!nativeZoom || !lentVideo || adoptedVideoRef.current === lentVideo.player) return;
    if (adoptVideoPlayer(lentVideo.player)) {
      adoptedVideoRef.current = lentVideo.player;
      setVideoHandoff('attached');
    } else {
      setVideoHandoff('failed');
    }
  }, [lentVideo, nativeZoom]);
  // Landed, the tile's view lets go at once, and the slide's second view of the
  // player (`MediaZoomLentVideo.landing`) a moment later.
  useEffect(() => {
    if (!nativeZoom || !lentVideo) return;
    const player = lentVideo.player;
    let landed: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = listenToTransition(navigation, 'transitionEnd', (event) => {
      if (event.data?.closing) return;
      releaseVideoLoanHold(player);
      clearTimeout(landed);
      landed = setTimeout(() => setVideoLanding(false), LANDING_COPY_LINGER_MS);
    });
    const deadline = setTimeout(() => setVideoLanding(false), LANDING_COPY_DEADLINE_MS);
    return () => {
      unsubscribe();
      clearTimeout(landed);
      clearTimeout(deadline);
      releaseVideoLoanHold(player);
    };
  }, [lentVideo, nativeZoom, navigation]);
  const handBackForNativeClose = useCallback((still = false) => {
    const video = returnableVideo();
    if (video && handBackVideoPlayer(video.player, video.tileKey, video.url, still)) handedBackRef.current = video.player;
  }, [returnableVideo]);
  // Back: the pop the reel asks for (`leave`) takes it out of React before the
  // pop runs, and react-native-screens pops a picture of it in its place. The
  // reel is one frame from then on, so the player goes to the tile as the pop
  // is asked for, standing still, and the tile holds that frame until UIKit
  // has crossfaded to it (`VIDEO_RETURN_STILL_MS`). React Navigation said a
  // removal was coming (`beforeRemove`); Expo Router 58 says so only once it
  // is committed (`lib/route-removal.ts`), and runs `router.back()` from a
  // queue, a render later. Handed over here, the player is the tile's before
  // the reel's removal is rendered; the reel no longer answers to it
  // (`isVideoPlayerHandedBack` in app/viewer.tsx), so it draws nothing new.
  handBackOnLeaveRef.current = nativeZoom ? () => handBackForNativeClose(true) : null;
  // The reel taken away some other way (a replace, a reset, a deep link) hands
  // the player over as that removal is reported. On React Native that is before
  // the slides let their players go (their `useEffect` cleanups); were it after
  // them, nothing would be handed over, and the tile would start from its
  // poster as it did before hand-backs. A Back or a gesture has handed it over
  // already, and this hands nothing.
  useEffect(() => {
    if (!nativeZoom) return;
    return listenForRouteRemoval(navigation, () => handBackForNativeClose(true));
  }, [handBackForNativeClose, nativeZoom, navigation]);
  // A dismissal the reader begins with a gesture — the edge swipe, a drag, a
  // pinch — removes the reel only once its transition is over, which UIKit
  // reports up to a second after the reel has visibly landed in its tile (the
  // spring's sub-pixel tail). Handed back only then, the player left the tile
  // on its poster — the clip's first frame — from the landing until then, and
  // the tile jumped ahead when it took the player up. So the player goes to the
  // tile as the gesture begins: the tile, the view UIKit shrinks the reel into,
  // draws the clip carrying on under the shrinking reel and is showing it when
  // UIKit crossfades to it. It comes back to the reel should the gesture be let
  // go of. The same `transitionStart` announces a screen pushed on top, when
  // this reel is no longer the focused route; that one keeps its player. Back
  // hands the player over as it asks for its pop (`leave`), and is left alone
  // here.
  const [reclaimed, setReclaimed] = useState(0);
  useEffect(() => {
    if (!nativeZoom) return;
    let gestureClose = false;
    const letGoOf = () => {
      if (!gestureClose) return;
      gestureClose = false;
      const player = handedBackRef.current;
      if (player && reclaimVideoPlayer(player)) {
        handedBackRef.current = null;
        setReclaimed((count) => count + 1);
      }
    };
    const unsubscribers = [
      listenToTransition(navigation, 'transitionStart', (event) => {
        if (event.data?.closing !== true) {
          // The push has begun, or a close has been let go of.
          if (event.data?.closing === false) letGoOf();
          return;
        }
        if (!navigation.isFocused()) return;
        // The rail and caption stay on the page UIKit shrinks under the finger,
        // as Instagram keeps them (filmed 2026-11-08), and go with it into the
        // tile in UIKit's crossfade.
        if (handedBackRef.current) return;
        gestureClose = true;
        handBackForNativeClose();
      }),
      listenToTransition(navigation, 'transitionEnd', (event) => {
        if (event.data?.closing === false) letGoOf();
      }),
      listenToTransition(navigation, 'gestureCancel', letGoOf),
    ];
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, [handBackForNativeClose, nativeZoom, navigation]);

  /**
   * A live close has landed: the reel's window lies exactly over its tile. Handed
   * the player, the tile takes it over underneath — Android draws a player in
   * one view at a time, so the reel's own view holds its last frame meanwhile —
   * and the reel lets go once the tile's view has drawn. Popped at once instead,
   * the reel uncovered a tile building a new player: its poster, the clip's
   * first frame, and then the clip from an earlier moment.
   */
  const leaveIntoTile = useCallback(() => {
    const video = returnableVideo();
    if (!video || !handBackVideoPlayer(video.player, video.tileKey, video.url)) {
      leave();
      return;
    }
    handedBackRef.current = video.player;
    let done = false;
    let stopWaiting = () => {};
    const letGo = (drawn: boolean) => {
      if (done) return;
      done = true;
      stopWaiting();
      if (!drawn) {
        // Not drawn in time: fade into the tile rather than cut to it.
        stageOpacity.set(withTiming(0, { duration: RETURN_MISSED_DISSOLVE_MS, easing: Easing.out(Easing.quad) }, () => {
          'worklet';
          runOnJS(leave)();
        }));
        return;
      }
      // Gone on the next frame, over a tile showing the same video, and popped
      // only then. Reanimated holds its own commits while React commits, so a
      // hide set in the same breath as the pop was drawn with the pop: traced on
      // the S24, the reel stood over the tile ~50 ms after the tile had drawn.
      stageOpacity.set(withTiming(0, { duration: 0 }, () => {
        'worklet';
        runOnJS(leave)();
      }));
    };
    stopWaiting = whenReturnedVideoDrawn(video.player, () => letGo(true));
    if (!done) setTimeout(() => letGo(false), RETURN_DRAWN_DEADLINE_MS);
  }, [leave, returnableVideo, stageOpacity]);

  // The reel is the thing on screen now.
  const finishOpen = useCallback(() => {
    if (openedRef.current) return;
    openedRef.current = true;
    setOpened(true);
    if (!dismissingRef.current) interactive.set(1);
    // The reel takes the touches now; the tiles beneath can open posts again.
    endTileOpen(tileOpenRef.current);
    // Only a reel still on its way in stands in for its tile. This runs when the
    // hand-off fade ends — or is cut short, or its safety timer fires — which a
    // close begun meanwhile can outlast: hidden then, after the close had shown
    // the tile again and the reel had gone, the tile stayed empty until some
    // other close happened to clear it (filmed on the S24 after two quick taps).
    if (!dismissingRef.current && !leftRef.current) holdTile(activeItemRef.current);
    if (landedRef.current) following.set(0);
    // Nothing of the screen beneath shows any more, so it stops being drawn
    // under every video frame until a close needs it back.
    if (!dismissingRef.current && !leftRef.current) setZoomUnderlayHidden(true);
  }, [following, holdTile, interactive]);

  /**
   * Uncovers the reel: once the flight has landed, the reel's window has been
   * drawn and the navigator has finished bringing the screen in, the layer's
   * picture fades and the reel — the same picture, in the same place, with its
   * rail and caption — is what is left.
   */
  const handoff = useCallback(() => {
    if (handoffRef.current || dismissingRef.current) return;
    // Nothing to uncover under a native zoom: the reel was the picture all along.
    if (nativeZoom) return;
    // A route can mount before its first post arrives. Keep the original tile
    // visible through the transparent viewer while its loading shell is up.
    if (!readyRef.current) return;
    if (!landedRef.current || !drawnRef.current || !settledRef.current) return;
    // Its rail, caption and neighbours mount once the flight lands, holding the
    // UI thread; the reel is uncovered after that, not into it.
    if (!chromeDrawnRef.current) return;
    if (!neighboursDrawnRef.current && expectsNeighboursRef.current) return;
    handoffRef.current = true;
    uncovering.mark();
    // A lent video: the reel adopts the player and its slide's view takes it,
    // and the layer's view lets go once that view has had a frame to draw. A
    // loan that has already ended — the reel took too long — leaves the slide
    // to build a player of its own, as it would have without one.
    if (lentVideo && adoptVideoPlayer(lentVideo.player)) {
      adoptedVideoRef.current = lentVideo.player;
      setVideoHandoff('attached');
      setTimeout(() => fadeOutZoomStill(finishOpen), VIDEO_ATTACH_SETTLE_MS);
      return;
    }
    if (lentVideo) setVideoHandoff('failed');
    fadeOutZoomStill(finishOpen);
  }, [finishOpen, lentVideo, nativeZoom, uncovering]);

  useEffect(() => {
    if (ready) handoff();
  }, [handoff, ready]);

  // Nothing more of the reel is built once a close has begun (`dismiss`): a
  // close before the hand-off flies with the reel still standing under it,
  // out of sight, and its rail and caption (mounted once it has drawn) and its
  // neighbours (once those are laid out) would each hold the UI thread the
  // flight's frames are made on, for a reel that is about to go.
  const markDrawn = useCallback(() => {
    if (drawnRef.current || dismissingRef.current) return;
    drawnRef.current = true;
    setDrawn(true);
    handoff();
  }, [handoff]);

  const markSettled = useCallback(() => {
    if (settledRef.current) return;
    settledRef.current = true;
    handoff();
  }, [handoff]);

  // Every layout of a neighbour lands here while the reel is used, so all but
  // the first cost one comparison.
  const reportNeighbourDrawn = useCallback(() => {
    if (neighboursDrawnRef.current) return;
    neighboursDrawnRef.current = true;
    handoff();
  }, [handoff]);

  const reportChromeDrawn = useCallback(() => {
    if (chromeDrawnRef.current || dismissingRef.current) return;
    chromeDrawnRef.current = true;
    setChromeDrawn(true);
    handoff();
  }, [handoff]);

  // What is slow to mount on landing does not keep the reel covered for long.
  useEffect(() => {
    if (!zooming || !landed) return;
    const deadline = setTimeout(() => {
      if (dismissingRef.current) return;
      chromeDrawnRef.current = true;
      setChromeDrawn(true);
      reportNeighbourDrawn();
      handoff();
    }, LANDED_WORK_DEADLINE_MS);
    return () => clearTimeout(deadline);
  }, [handoff, landed, reportNeighbourDrawn, zooming]);

  // A reel that turns out to have no neighbours after all has nothing to wait for.
  useEffect(() => {
    if (!expectsNeighbours) handoff();
  }, [expectsNeighbours, handoff]);

  // What the flight reports: its first frame, and its landing.
  useEffect(() => {
    if (!origin || nativeZoom) return;
    if (getZoomFlight()?.id !== origin.flightId) {
      landedRef.current = true;
      setLanded(true);
    }
    return subscribeToZoomFlights((event) => {
      const close = closeRef.current;
      if (close && event.flight.id === close.id) {
        // The reel itself has landed in the tile: dissolved into it, or over it,
        // handing it the video it lent. Out of sight either way from here, even
        // should another flight move the clock before the pop has gone through.
        if (event.type === 'landed' && close.live) {
          if (close.dissolves) {
            stageOpacity.set(0);
            leave();
          } else {
            leaveIntoTile();
          }
        }
        // A picture's close has landed, flown home alone or turned round
        // before the hand-off: the reel, out of sight since it set off
        // (`whenDisplayed` below), goes once the picture has let go of the tile.
        if (event.type === 'landed' && close.popsAtLanding) leaveOnceReleased();
        return;
      }
      if (event.flight.id !== origin.flightId || event.type !== 'landed') return;
      landedRef.current = true;
      setLanded(true);
      if (openedRef.current) following.set(0);
      else handoff();
    });
  }, [following, handoff, leave, leaveIntoTile, leaveOnceReleased, nativeZoom, origin, stageOpacity]);

  // The navigator's own transition. Its length differs by platform and
  // direction; the event is the honest signal, the timer the safety net.
  useEffect(() => {
    if (!zooming || !WAIT_FOR_TRANSITION) return;
    const unsubscribe = listenToTransition(navigation, 'transitionEnd', (event) => {
      if (!event.data?.closing) markSettled();
    });
    const deadline = setTimeout(markSettled, SETTLE_DEADLINE_MS);
    return () => {
      unsubscribe();
      clearTimeout(deadline);
    };
  }, [markSettled, navigation, zooming]);

  // A reel with nothing to draw — a status slide, media that failed, a source
  // still loading — is uncovered on this instead.
  useEffect(() => {
    if (!zooming) return;
    const deadline = setTimeout(markDrawn, DRAWN_DEADLINE_MS);
    return () => clearTimeout(deadline);
  }, [markDrawn, zooming]);

  // With no picture carried, the reel having a slide in place is the signal
  // that its window has something in it. So it is with a picture no slide
  // draws: an audio, text or status page, or Details, has nothing for it to lie
  // over, and the reel waited for the deadline instead. The slide that draws
  // the copy mounts with the list, a frame before the reel is `ready`.
  useEffect(() => {
    if (!zooming || !ready || (carryingRef.current && copiesDrawnRef.current > 0)) return;
    const grace = setTimeout(markDrawn, DRAWN_GRACE_MS);
    return () => clearTimeout(grace);
  }, [markDrawn, ready, zooming]);

  const reportCarriedDrawn = useCallback(() => {
    markDrawn();
  }, [markDrawn]);

  // The reel has drawn its own picture: the tile's copy gives way to it.
  const reportPainted = useCallback(() => {
    if (dismissingRef.current) return;
    markDrawn();
    if (!carryingRef.current) return;
    carryingRef.current = false;
    carriedOpacity.set(withTiming(0, { duration: CARRIED_FADE_MS }, (done) => {
      'worklet';
      if (done) runOnJS(setCarried)(null);
    }));
  }, [carriedOpacity, markDrawn]);

  useEffect(() => {
    if (!carryingRef.current) return;
    const deadline = setTimeout(() => {
      carryingRef.current = false;
      carriedOpacity.set(0);
      setCarried(null);
    }, CARRIED_DEADLINE_MS);
    return () => clearTimeout(deadline);
  }, [carriedOpacity]);

  // A reel with no tile arrives by dissolving where the navigator would cut.
  useEffect(() => {
    if (zooming || reducedMotion || !PLAIN_DISSOLVE) return;
    stageOpacity.set(withTiming(1, { duration: PLAIN_FADE_MS }));
  }, [reducedMotion, stageOpacity, zooming]);

  useEffect(() => {
    if (openedRef.current && !dismissingRef.current) holdTile(activeItemId);
  }, [activeItemId, holdTile]);

  // However the reel leaves — a collapse, a plain pop, a screen replaced under
  // it — every tile it was holding comes back. A reel torn down before the
  // layer's picture was handed over takes that picture with it; a close leaves
  // the layer to finish its own.
  useEffect(() => () => {
    clearHiddenZoomSources();
    const close = closeRef.current;
    const stillClosing = Boolean(close) && !close!.live;
    // Taken along: a picture not yet handed over, or one drawn for a close that never came.
    if (!stillClosing && (!openedRef.current || getHeldZoomPicture()?.standing)) holdStill(null);
    // The reel owns a video it adopted, for as long as the reel is up — unless it
    // handed it back to its tile, whose it is again.
    if (adoptedVideoRef.current) releaseAdoptedVideoPlayer(adoptedVideoRef.current);
    if (handedBackRef.current) endVideoReturn(handedBackRef.current);
  }, []);

  // Nothing to shrink into.
  const plainLeave = useCallback(() => {
    // A reel left before the layer's picture was handed over takes it along.
    if (!openedRef.current) holdStill(null);
    if (!PLAIN_DISSOLVE || reducedMotion || !openedRef.current) {
      leave();
      return;
    }
    closeSetsOff();
    stageOpacity.set(withTiming(0, { duration: PLAIN_FADE_MS }, () => {
      'worklet';
      runOnJS(leave)();
    }));
    setTimeout(leave, PLAIN_FADE_MS + 100);
  }, [closeSetsOff, leave, reducedMotion, stageOpacity]);

  const dismiss = useCallback(() => {
    if (dismissingRef.current || leftRef.current) return;
    dismissingRef.current = true;
    interactive.set(0);
    // A recycled/detached source's native measure callback may never arrive.
    // Arm recovery before asking for geometry, otherwise dismissal disables
    // interaction forever while its only safety timer waits inside the callback.
    armCloseBackstop();
    // The screen beneath is drawn again from the close's first frame.
    setZoomUnderlayHidden(false);
    setZoomReelClosing(true);
    // Into the tile the reader tapped, whatever post they have moved to since,
    // as Instagram's close goes (`zoomCloseItemId`); into the tile of the post
    // on screen only once that one has gone.
    const closeItemId = zoomCloseItemId(
      origin?.itemId,
      activeItemRef.current,
      Boolean(origin && getZoomSource(origin.surfaceId, origin.itemId))
    ) ?? activeItemRef.current;
    // That tile shows another post than the reel: the reel shrinks into it
    // whole and dissolves into it as it lands (`closeDissolves`), the way
    // Instagram's page crossfades into the tile it was opened from. Its own
    // picture flown alone would land on another post's tile and cut to it.
    const intoAnotherPost = closeItemId !== activeItemRef.current;
    // A picture closes alone (`ZoomGeometry.pictureOnly`): the layer carries it
    // from where it sits down into its tile, and the reel goes from under it at
    // once. A video keeps its own close for now: its poster in the layer would
    // stand in for the frame it was showing.
    const pictureOnly = !intoAnotherPost && closesPictureAlone({
      picture: pictureRef.current,
      videoUrl: activeVideoUrlRef.current,
      reducedMotion,
      fromTile: Boolean(origin),
    });
    // iOS: anything else, and any close the picture cannot fly, is UIKit's
    // zoom: it shrinks the reel into the tile the reel points it at (the one
    // tapped, `useAppleZoomRetarget` in app/viewer.tsx), and the pop is all the
    // reel does (handing a lent player back as it begins).
    // On iOS 18 the picture does not fly on its own (`IOS_BACK_FLIES_PICTURE`).
    if (nativeZoom && (!IOS_BACK_FLIES_PICTURE || !pictureOnly)) {
      leave();
      return;
    }
    if (!origin || reducedMotion) {
      plainLeave();
      return;
    }
    // iOS: the pop under the flight must not run UIKit's zoom as well, so the
    // tile is kept from it (`withholdAppleZoomSource`) until the pop is under
    // way (`revealZoomCloseSource`).
    // Kept from it here, a frame or more before the pop: renamed in the same
    // commit as the pop, the tile was still found under its old name, and
    // UIKit shrank it from the reel's size into its cell under the flight
    // (simulator, 2026-11-07).
    if (nativeZoom) {
      // Reached only with `IOS_BACK_FLIES_PICTURE` on (off since 2026-11-08),
      // and kept so that the one switch brings the picture-only Back back.
      // Both of the tile's views: the reel closes into the tile's own view once
      // it has landed, and into the page-shaped view it grew out of until then.
      const tileSourceId = appleZoomSourceId(origin.surfaceId, closeItemId);
      const restoreTileSource = withholdAppleZoomSource(tileSourceId);
      const restoreOpenSource = withholdAppleZoomSource(appleZoomOpenSourceId(tileSourceId));
      restoreZoomSourceRef.current = () => {
        restoreTileSource();
        restoreOpenSource();
      };
      setTimeout(() => restoreZoomSourceRef.current?.(), ZOOM_SOURCE_WITHHELD_MS);
    }
    // A close the picture cannot fly. On iOS that is UIKit's zoom after all,
    // given the tile back first and popped once that has been committed.
    const cannotFly = nativeZoom
      ? () => {
        restoreZoomSourceRef.current?.();
        requestAnimationFrame(() => requestAnimationFrame(leave));
      }
      : plainLeave;
    // Closed before the layer's picture was ever handed over: that picture is
    // still up, so it simply turns round, whatever the platform.
    const beforeHandoff = !openedRef.current;
    const handle = getZoomSource(origin.surfaceId, closeItemId);
    if (!handle) {
      cannotFly();
      return;
    }
    // A tile that measures at nothing is asked again, a frame later
    // (`TILE_REMEASURE_FRAMES`): answered at once, every such close was a
    // plain fade instead of a shrink into the tile.
    const measureTile = (framesLeft: number) => handle.measure((rect) => {
      // Recovery may already have popped this viewer while measurement waited.
      if (leftRef.current) return;
      if (!rect && framesLeft > 0) {
        requestAnimationFrame(() => measureTile(framesLeft - 1));
        return;
      }
      const alone = pictureOnly && !beforeHandoff;
      const live = !beforeHandoff && !alone;
      // Where the close can fly. With no panel, the reel's screen, as ever.
      // Beside the details panel (lib/reel-panel-layout.ts) a picture flown by
      // the layer (alone, or before the hand-off) crosses the whole layer, so a
      // tile on the panel's side is in reach. The reel shrinking itself (a clip,
      // a post swiped to) does so inside its stage, the pane: a tile reaching
      // into the panel would have it slide under the panel and be cut at the
      // pane's edge, so that close is the plain fade (review of #1011).
      const panelBeside = besidePanelRef.current;
      const reach = panelBeside && !live && layerScreen.width > 0 ? layerScreen : screenRef.current;
      const intoPanel = panelBeside && live && rect !== null && crossesIntoPanel(rect, screenRef.current);
      if (!isReturnableRect(rect, reach) || intoPanel) {
        // That tile is on screen, beside the pane: shown again under the
        // fade, not an empty cell until the reel has gone.
        if (intoPanel) {
          clearHiddenZoomSources();
          hiddenItemRef.current = null;
        }
        cannotFly();
        return;
      }
      if (nativeZoom && !alone) {
        cannotFly();
        return;
      }
      const geometry: ZoomGeometry = {
        screen: screenRef.current,
        tile: rect,
        tileRadius: handle.radius,
        aspectRatio: aspectRef.current ?? handle.aspectRatio ?? rect.width / rect.height,
        pictureOnly: alone,
      };
      // What shrinks when the reel cannot: what the reader was looking at, or
      // the tile's own picture when the reel was never uncovered.
      const preview = beforeHandoff ? origin.preview : (pictureRef.current ?? handle.preview);
      // The window contains the tile at every step of a collapse, so the tile
      // can come back now, under cover, and be there when the reel lets go.
      clearHiddenZoomSources();
      hiddenItemRef.current = null;
      // Except for a picture closing alone: its window starts where the picture
      // sits and need not contain the tile, which would show beside the copy
      // flying into it. That tile stays hidden until the picture lands.
      if (alone) {
        hideZoomSourceUntilLanding(origin.surfaceId, closeItemId);
        setTimeout(showZoomSourceAtLanding, ZOOM_SOURCE_WITHHELD_MS);
      }
      // Both platforms keep the origin mounted beneath the viewer. Once the
      // hand-off has finished, shrink the live reel and pop after it lands.
      // Before hand-off, reverse the layer's still-growing tile picture.
      following.set(live ? 1 : 0);
      // Closed before the hand-off, a lent video is still the layer's to draw,
      // so it turns round with the flight rather than giving way to a poster.
      // A live close hands the player to the tile at landing (`leaveIntoTile`).
      const video = beforeHandoff ? lentVideo : null;
      // The post shrinks whole: the layer draws its rail and caption over the
      // picture and fades them out as the window comes down. A live close has
      // the reel's own chrome to fade instead (`chromeStyle`). Before the
      // hand-off it is the post the layer's own picture carries, the one on
      // screen: a reel that has only just mounted (one closing as it comes up,
      // `closeOnArrivalRef`) may not hold its post yet, and the picture would
      // lose its rail and caption at the close's first frame.
      const post = live || alone ? null : getHeldZoomPicture()?.post ?? postRef.current;
      // A video the tile will not take back, or another post than the tile's,
      // is not what the tile goes on to show, so the reel dissolves into the
      // tile as it lands rather than standing over it until it lets go.
      const dissolves = live && (intoAnotherPost || (Boolean(activeVideoUrlRef.current) && !returnableVideo()));
      closeDissolves.set(dissolves);
      // Android: every close leaves the reel standing, out of sight, until it
      // has landed: a live close until its hand-back (`leaveIntoTile`), a
      // picture flying home alone and a close begun before the hand-off until
      // the picture has let go of its tile (`leaveOnceReleased`). Popped
      // first, the flight waited for the route's removal to be rendered (the
      // reel's unmount, the screen beneath taking the focus) before its first
      // frame: 100–133 ms on an iPhone 16e when iOS had the same order (#718),
      // and ~160 ms from Back to the first movement on the S24, both out of a
      // reel at rest (feel audit, 2026-11-27) and for Back pressed while the
      // reel was still being built under the landed picture, which stood as
      // if Back had not been heard (the owner: "fix the back mid-opening wait
      // too"). A reel still being built builds no more once its close has
      // begun (`markDrawn`), so its flight's frames have only what it had
      // already started to share the UI thread with. iOS pops at once
      // (`whenDisplayed`), under UIKit's zoom or the flight's cover.
      const popsAtLanding = !live && !nativeZoom;
      const flight = startZoomFlight({ direction: 'close', geometry, preview, video, post, still: !live }, live ? {} : {
        // A picture closing alone has the reel hidden (and on iOS the screen
        // covered) once it is up, so going on the usual deadline before it had
        // drawn left nothing on screen: on the Pixel 9a emulator, after a cold
        // start, the reel went and the picture came 250 ms later, mid-flight.
        // The reel stays up meanwhile, so waiting costs nothing to see.
        displayDeadlineMs: alone ? PICTURE_CLOSE_DRAW_DEADLINE_MS : undefined,
        whenDisplayed: () => {
          // A video's window waited out of sight for its first frame.
          if (video) stillOpacity.set(1);
          stageOpacity.set(0);
          closeSetsOff();
          // iOS: the reel is popped now, and the picture sets off once UIKit
          // has put the screen beneath back (`coverZoomCloseSource`). The pop
          // holds the main thread for about 100 ms as it begins, wherever it
          // falls, and the flight's frames are drawn there too. Set off with
          // the pop, the picture moved within 10–40 ms of the finger lifting
          // and then stood still mid-flight for 100 ms; set off after it, it
          // waits 100–150 ms with the reel's buttons gone and then goes home in
          // one unbroken movement while the feed comes up round it (simulator,
          // 2026-11-07). Popped before the picture here was drawn, to save
          // that wait, UIKit began on the reel itself: its buttons and caption
          // shrank for a frame or two before the picture covered them.
          if (nativeZoom) {
            // The cover goes under the picture now that the picture is there to
            // be seen; raised earlier it blanked the screen for two frames.
            const restore = restoreZoomSourceRef.current;
            coverZoomCloseSource(() => restore?.(), takeOffZoomFlight);
            leave();
            return;
          }
          // Out of sight from this frame, and moving from the next: the copy
          // covers the picture's place for a frame first, as it did. The pop
          // comes once it has landed (the flight's `landed`, above), and the
          // net is timed from the take-off, not the press.
          requestAnimationFrame(() => {
            takeOffZoomFlight();
            armCloseBackstop();
          });
        },
      });
      // A picture closing alone starts where it sits, whatever the last flight
      // left behind. Set after the flight has begun, which reverses from the
      // progress it reads back: read on this thread just after being set
      // here, that was still the last close's landing, so every close after
      // the first started landed and went into its tile in one frame
      // (simulator, 2026-11-07).
      if (alone) {
        flightTime.set(1);
        flightProgress.set(1);
      }
      closeRef.current = { id: flight.id, live, dissolves, popsAtLanding };
      ownFlightRef.current = flight.id;
      // A live close is moving already: the reel's own window shrinks from
      // here, and pops at its landing, so the net is timed from here too.
      if (live) {
        closeSetsOff();
        armCloseBackstop();
      }
      // With no layer to step it the flight has already landed.
      if ((live || popsAtLanding) && !getZoomFlight()) leave();
    });
    measureTile(TILE_REMEASURE_FRAMES);
  }, [armCloseBackstop, closeDissolves, closeSetsOff, following, interactive, leave, lentVideo, nativeZoom, origin, plainLeave, reducedMotion, returnableVideo, stageOpacity]);

  // Back was pressed after this reel was pushed and before it could answer it
  // (`holdBackForOpen`): it closes now, before anything more of it is built.
  useEffect(() => {
    if (!closeOnArrivalRef.current) return;
    closeOnArrivalRef.current = false;
    dismiss();
  }, [dismiss]);

  const stageProps = useAnimatedProps(() => ({
    pointerEvents: interactive.value ? ('box-none' as const) : ('auto' as const),
  }));

  const clipProps = useAnimatedProps(() => ({
    pointerEvents: interactive.value ? ('box-none' as const) : ('none' as const),
  }));

  const frame = useDerivedValue(() => (
    following.value
      ? computeZoomFrame(flightGeometry.value, flightProgress.value)
      : computeZoomFrame(localGeometry.value, 1)
  ));

  const stageStyle = useAnimatedStyle(() => ({
    opacity: closeDissolves.value
      ? stageOpacity.value * interpolate(flightTime.value, [0, CLOSE_DISSOLVE_FROM], [0, 1], Extrapolation.CLAMP)
      : stageOpacity.value,
  }));

  const groundStyle = useAnimatedStyle(() => ({
    opacity: following.value
      ? interpolate(flightProgress.value, [GROUND_RAMP_FROM, 1], [0, 1], Extrapolation.CLAMP)
      : 1,
  }));

  const clipStyle = useAnimatedStyle(() => ({
    left: frame.value.clip.x,
    top: frame.value.clip.y,
    width: frame.value.clip.width,
    height: frame.value.clip.height,
    borderRadius: frame.value.radius,
  }));

  const pageStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: frame.value.translateX },
      { translateY: frame.value.translateY },
      { scale: frame.value.scale },
    ],
  }));

  // The chrome belongs to a reel that is the whole screen: it is uncovered with
  // the reel once the flight has landed, and on a collapse the reel shrinks with
  // it — fading, not cut away (`CLOSE_CHROME_HOLD`).
  const chromeStyle = useAnimatedStyle(() => {
    if (!following.value) return { opacity: 1 };
    if (flightClosing.value) {
      return {
        opacity: interpolate(flightTime.value, [CLOSE_CHROME_GONE, CLOSE_CHROME_HOLD], [0, 1], Extrapolation.CLAMP),
      };
    }
    return { opacity: flightProgress.value < CHROME_FROM ? 0 : 1 };
  });

  const carriedStyle = useAnimatedStyle(() => ({ opacity: carriedOpacity.value }));
  // Handed to the slides through the stage (`MediaZoomCarriedPicture`), so it
  // keeps one identity while it lasts: a new one re-renders the slide drawing it.
  const carriedPicture = useMemo<MediaZoomCarried | null>(() => (
    carried && origin
      ? { itemId: origin.itemId, preview: carried, style: carriedStyle, reportDrawn: reportCarriedDrawn, claim: claimCarried }
      : null
  ), [carried, carriedStyle, claimCarried, origin, reportCarriedDrawn]);

  const lentVideoValue = useMemo<MediaZoomLentVideo | null>(() => (
    lentVideo && videoHandoff !== 'failed'
      ? { video: lentVideo, attached: videoHandoff === 'attached', landing: videoLanding, reclaimed }
      : null
  ), [lentVideo, reclaimed, videoHandoff, videoLanding]);

  return {
    zooming,
    nativeZoom,
    opened,
    landed,
    uncovering: uncovering.signal,
    drawn,
    reportNeighbourDrawn,
    reportChromeDrawn,
    chromeDrawn,
    stageProps,
    clipProps,
    stageStyle,
    groundStyle,
    clipStyle,
    pageStyle,
    chromeStyle,
    carried: carriedPicture,
    lentVideo: lentVideoValue,
    reclaimed,
    reportPainted,
    dismiss,
  };
}

/**
 * Draws the reel inside the window that grows out of the tile. Outside the
 * window is the reel's own ground, which comes up as the window fills the
 * screen and goes again as it shrinks, so the screen the reel came from is
 * what the movement plays over.
 *
 * The tile's picture the reel carries is drawn by the slide it belongs to
 * (`MediaZoomCarriedPicture`), not here over the whole page.
 */
export function MediaZoomStage({
  groundClear = false,
  stage,
  screen,
  children,
}: {
  stage: MediaZoomStageValue;
  screen: ZoomSize;
  children: ReactNode;
  /**
   * Clear behind the reel's media (`groundClear` in app/viewer.tsx), the
   * window included. The screen-wide ground stays: it is the reel's black at
   * rest, fades as the flight's shrink runs, and comes in behind the picture
   * as UIKit's zoom grows the reel (`AppleZoomOpenGround`).
   */
  groundClear?: boolean;
}) {
  const ground = (
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { backgroundColor: '#000' }, stage.groundStyle]}
    />
  );
  return (
    // While the reel is not interactive the stage takes every touch itself, so
    // nothing reaches the screen showing through underneath it.
    <Animated.View
      collapsable={false}
      animatedProps={stage.stageProps}
      // Faded as one surface — a close dissolving into its tile, a plain fade.
      // Android's per-child alpha otherwise draws the window's black ground and
      // letterbox at the same alpha under the picture, and the reel darkened as
      // it went. Offscreen only while translucent, as the layer's window is.
      needsOffscreenAlphaCompositing
      style={[{ flex: 1 }, stage.stageStyle]}
    >
      {stage.nativeZoom ? <AppleZoomOpenGround>{ground}</AppleZoomOpenGround> : ground}
      <Animated.View
        collapsable={false}
        animatedProps={stage.clipProps}
        style={[{ position: 'absolute', overflow: 'hidden', backgroundColor: groundClear ? 'transparent' : '#000' }, stage.clipStyle]}
      >
        <Animated.View
          collapsable={false}
          style={[{ position: 'absolute', left: 0, top: 0, width: screen.width, height: screen.height }, stage.pageStyle]}
        >
          <MediaZoomChromeContext.Provider value={stage.chromeStyle}>
            <MediaZoomPaintContext.Provider value={stage.reportPainted}>
              <MediaZoomCarriedContext.Provider value={stage.carried}>
                <MediaZoomOpenedContext.Provider value={stage.opened}>
                  <MediaZoomLandedContext.Provider value={stage.landed && stage.drawn}>
                    <MediaZoomLentVideoContext.Provider value={stage.lentVideo}>
                      <MediaZoomReclaimedContext.Provider value={stage.reclaimed}>
                        <MediaZoomUncoveringContext.Provider value={stage.uncovering}>
                          {children}
                        </MediaZoomUncoveringContext.Provider>
                      </MediaZoomReclaimedContext.Provider>
                    </MediaZoomLentVideoContext.Provider>
                  </MediaZoomLandedContext.Provider>
                </MediaZoomOpenedContext.Provider>
              </MediaZoomCarriedContext.Provider>
            </MediaZoomPaintContext.Provider>
          </MediaZoomChromeContext.Provider>
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}

/**
 * The flight itself: the tapped tile's picture inside the window, stepped
 * frame by frame from the tile to the screen and back. Mounted once, above the
 * navigator, so no screen change can take it away mid-movement; it draws
 * nothing at all unless a post is opening or closing.
 */
export function MediaZoomFlightLayer({
  renderPost,
}: {
  /**
   * Draws a post's rail, caption and controls, laid out on the whole screen as
   * the reel lays them out (`ZoomStill.post`). The app shell supplies it, as it
   * owns what that chrome reads — the signed-in reader, whom they follow — and
   * the flight stays a picture in a window.
   */
  renderPost?: (post: ImmersivePreviewItem) => ReactNode;
} = {}) {
  const still = useSyncExternalStore(subscribeToHeldZoomPicture, getHeldZoomPicture, getHeldZoomPicture);
  const layerRef = useRef<View | null>(null);
  const { right: rightInset } = useSideInsets();
  useLayoutEffect(() => {
    layerRightInset = rightInset;
  }, [rightInset]);

  // Where the layer is on the page, and how big: the space tiles are measured
  // in. Re-read whenever the layer is laid out again (a rotation, a fold).
  const measureLayer = useCallback(() => {
    layerRef.current?.measure((_x, _y, width, height, pageX, pageY) => {
      if (!(width > 0 && height > 0)) return;
      layerScreen = { width, height };
      layerOrigin = { x: pageX, y: pageY };
    });
  }, []);

  useLayoutEffect(() => {
    measureLayerNow = measureLayer;
    return () => {
      if (measureLayerNow === measureLayer) measureLayerNow = null;
    };
  }, [measureLayer]);

  const ticker = useFrameCallback((frame) => {
    'worklet';
    if (!flightFlying.value) return;
    const id = flightId.value;
    const step = Math.min(frame.timeSincePreviousFrame ?? 16, MAX_FLIGHT_STEP_MS);
    const closing = flightClosing.value;
    const next = advanceZoomFlight(
      flightTime.value,
      closing,
      step,
      closing ? flightCloseMs.value : OPEN_MS,
      closing ? flightEasePower.value : ZOOM_EASE_POWER
    );
    flightTime.value = next.time;
    flightProgress.value = next.progress;
    const push = !flightPushed.value && next.progress >= OPEN_PUSH_AT;
    if (push) flightPushed.value = true;
    if (next.done) {
      flightFlying.value = false;
      runOnJS(finishZoomFlight)(id);
    }
    // Landed first when both fall on one frame, so the navigator rendering the
    // push already sees a picture that fills the screen (`arrivesUnderLandedZoom`).
    if (push) runOnJS(handleFlightProgressed)(id);
  }, false);

  useLayoutEffect(() => {
    const control = (active: boolean) => ticker.setActive(active);
    tickerControl = control;
    return () => {
      if (tickerControl === control) tickerControl = null;
    };
  }, [ticker]);

  useEffect(() => subscribeToZoomFlights((event) => {
    if (event.type === 'displayed') handleFlightDisplayed(event.flight.id);
  }), []);

  // A push that never arrives — a refused navigation, a crash on the way — or
  // a finger that pressed and then scrolled away must not leave a picture
  // pinned over the app.
  useEffect(() => {
    if (!still || still.standing) return;
    const deadline = setTimeout(() => holdStill(null), HOLD_DEADLINE_MS);
    return () => clearTimeout(deadline);
  }, [still]);

  // The picture is on screen. A flight carrying it shows it now; one merely
  // prepared under a finger stays out of sight until a flight wants it.
  const expectedPreview = still?.preview ?? null;
  const expectedVideo = still?.video?.player ?? null;
  const reportDisplayed = useCallback(() => {
    // A poster prepared under the finger can finish drawing just after the tap
    // has made the hold a lent video's. That flight waits on the video's own
    // frame: shown or taken off on the poster's, it would flash frame zero over
    // the playing tile, or fly an empty window.
    const held = getHeldZoomPicture();
    if (held?.video || !samePicture(held?.preview, expectedPreview)) return;
    displayedPreview = expectedPreview;
    const current = getZoomFlight();
    if (!current || !samePicture(current.preview, expectedPreview) || current.video) return;
    stillOpacity.set(1);
    markZoomFlightDisplayed(current.id);
  }, [expectedPreview]);

  // The layer's view of a lent video has drawn (iOS says so; Android relies on
  // the deadline). The poster was never drawn here, so it is not recorded as shown.
  const reportVideoDisplayed = useCallback(() => {
    if (!expectedVideo || getHeldZoomPicture()?.video?.player !== expectedVideo) return;
    displayedVideo = expectedVideo;
    const current = getZoomFlight();
    if (current?.video?.player === expectedVideo) markZoomFlightDisplayed(current.id);
  }, [expectedVideo]);

  const videoSurfaceStyle = useAnimatedStyle(() => ({ opacity: videoSurfaceOpacity.value }));

  // The reel's top shade comes up with the reel's own ground, over the last
  // stretch of an open; a close carries none, as the reel's chrome cuts away on
  // a collapse's first frame.
  const topInset = resolvedTopInset(useSafeAreaInsets().top);
  const scrimStyle = useAnimatedStyle(() => ({
    opacity: flightClosing.value
      ? 0
      : interpolate(flightProgress.value, [GROUND_RAMP_FROM, 1], [0, 1], Extrapolation.CLAMP),
  }));
  // Beside the reel's pane on an expanded window, the details panel's side
  // (lib/reel-panel-layout.ts): it comes up with the reel's own ground over the
  // last stretch of an open and goes with it at a close's start, so the screen
  // beneath never shows beside a landed picture, and the reel's own panel
  // takes over from it at the hand-off with nothing changing.
  const theme = useAppTheme();
  const { width: windowWidth } = useWindowDimensions();
  const panelGroundStyle = useAnimatedStyle(() => ({
    opacity: stillOpacity.value * interpolate(flightProgress.value, [GROUND_RAMP_FROM, 1], [0, 1], Extrapolation.CLAMP),
  }));
  // The bands stay out of a video's window while it is still the tile: the
  // tile shows through that window until the layer's video has drawn.
  const bandStyle = useAnimatedStyle(() => ({
    opacity: flightGeometry.value.pictureOnly || (stillCarriesVideo.value && flightProgress.value <= 0) ? 0 : 1,
  }));
  // A close of the picture alone (`ZoomGeometry.pictureOnly`) leaves the reel
  // at once; the reel's black stays behind the picture and thins out as it
  // goes down into its tile, so the feed comes back round it rather than all
  // at once.
  const pictureOnlyDimStyle = useAnimatedStyle(() => ({
    opacity: flightGeometry.value.pictureOnly ? flightProgress.value * stillOpacity.value : 0,
  }));
  // iOS keys that black to the screen beneath being back instead
  // (`coverZoomCloseSource`), and outlives the picture's landing.
  const closeSourceCoverStyle = useAnimatedStyle(() => ({ opacity: closeSourceCover.value }));
  // Nor does the poster drawn under the finger show in it, for the frame or two
  // before React swaps it for the video's view: the tile has moved on from it.
  const stillPictureStyle = useAnimatedStyle(() => ({
    opacity: stillCarriesVideo.value ? 0 : 1,
  }));

  const frame = useDerivedValue(() => computeZoomFrame(flightGeometry.value, flightProgress.value));
  const postChrome = still?.post && renderPost ? renderPost(still.post) : null;
  const carriesPost = postChrome !== null;

  // The post's own chrome: kept off a video's tile until the layer's view of it
  // has drawn, as the bands are, and faded out as a close comes down.
  const postChromeStyle = useAnimatedStyle(() => {
    if (stillCarriesVideo.value && flightProgress.value <= 0) return { opacity: 0 };
    if (!flightClosing.value) return { opacity: 1 };
    return {
      opacity: interpolate(flightTime.value, [CLOSE_CHROME_GONE, CLOSE_CHROME_HOLD], [0, 1], Extrapolation.CLAMP),
    };
  });

  const clipStyle = useAnimatedStyle(() => ({
    left: frame.value.clip.x,
    top: frame.value.clip.y,
    width: frame.value.clip.width,
    height: frame.value.clip.height,
    borderRadius: frame.value.radius,
    opacity: stillOpacity.value,
    // A video's window is see-through while it is still the tile: its own view
    // of the player may not have drawn yet, and the tile under it — exactly the
    // same rectangle then — is still showing that video. The black ground is
    // needed only once the window outgrows the tile.
    backgroundColor: flightGeometry.value.pictureOnly || (stillCarriesVideo.value && flightProgress.value <= 0) ? 'transparent' : '#000',
  }));

  const pageStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: frame.value.translateX },
      { translateY: frame.value.translateY },
      { scale: frame.value.scale },
    ],
  }));

  // The layer's own view is always there, so its place on the page is known
  // before any tile is tapped; it draws nothing until one is.
  return (
    <View ref={layerRef} pointerEvents="none" style={StyleSheet.absoluteFill} onLayout={measureLayer}>
      {Platform.OS === 'ios' ? (
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#000' }, closeSourceCoverStyle]} />
      ) : still?.geometry.pictureOnly ? (
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#000' }, pictureOnlyDimStyle]} />
      ) : null}
      {still ? (
        // The window is the reel's frame, black ground included: a picture
        // that does not fill the screen leaves the same bands here that the
        // reel draws, so the hand-off between the two changes nothing.
        <Animated.View
          collapsable={false}
          // Fade the picture and its black letterbox as one surface. Android's
          // per-child alpha otherwise lets the black ground darken the image
          // underneath halfway through the handoff. Offscreen only while it is
          // translucent — not a standing hardware layer
          // (`renderToHardwareTextureAndroid`): a layer is as big as this window,
          // which changes size every frame of the flight, and a traced S24 spent
          // up to 7 ms of each of those frames allocating a new one on the GPU.
          needsOffscreenAlphaCompositing
          style={[{ position: 'absolute', overflow: 'hidden' }, clipStyle]}
        >
          {/* The same page the reel draws its media on, at the same transform,
              so the picture here and the reel's are one picture at the
              hand-off. No placeholder: the picture is in memory, and the flight
              waits for it rather than showing a blur in its place. */}
          <Animated.View
            collapsable={false}
            style={[
              { position: 'absolute', left: 0, top: 0, width: still.geometry.screen.width, height: still.geometry.screen.height },
              pageStyle,
            ]}
          >
            {/* The bands around a picture that does not fill the screen, drawn
                as the reel draws them, in plain black, so nothing changes under
                them at the hand-off. Prepared with the picture, under the
                finger. */}
            <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, bandStyle]}>
              <LetterboxBands frame={still.geometry.screen} aspectRatio={still.geometry.aspectRatio} />
            </Animated.View>
            {/* Keyed apart, so a hold that turns from the poster into the video
                — the finger's poster, then the tap's lent video — mounts a new
                view rather than handing the poster's one another animated style.
                React's development build diffs a re-rendered view's props to
                three levels for its performance track; that enumerated a
                Reanimated style handle, whose development-only
                `_requiresAnimatedComponent` getter throws, from inside the
                commit, and every render after it failed with "Should not already
                be working": the app froze on whatever it last drew. */}
            {still.video ? (
              // The tile's own player, still playing: the flight is the video
              // the reader was watching, not its first frame.
              <Animated.View key={`video:${still.video.url}`} collapsable={false} pointerEvents="none" style={[StyleSheet.absoluteFill, videoSurfaceStyle]}>
                <VideoView
                  {...FEED_VIDEO_VIEW_PROPS}
                  player={still.video.player}
                  contentFit="contain"
                  onFirstFrameRender={reportVideoDisplayed}
                  pointerEvents="none"
                  style={StyleSheet.absoluteFill}
                />
              </Animated.View>
            ) : (
              <Animated.View key={`picture:${still.preview.url}:${still.preview.cacheKey ?? ''}`} pointerEvents="none" style={[StyleSheet.absoluteFill, stillPictureStyle]}>
                <Image
                  source={{ uri: still.preview.url, cacheKey: still.preview.cacheKey ?? undefined }}
                  recyclingKey={`flight:${still.preview.url}:${still.preview.cacheKey ?? ''}`}
                  placeholder={still.preview.thumbhash ? { thumbhash: still.preview.thumbhash } : undefined}
                  placeholderContentFit="contain"
                  contentFit="contain"
                  cachePolicy="memory-disk"
                  priority="high"
                  transition={0}
                  onDisplay={reportDisplayed}
                  style={StyleSheet.absoluteFill}
                />
              </Animated.View>
            )}
            {carriesPost ? (
              // The post itself — its rail, caption, top shade and controls, on
              // the page the picture is on and scaled with it — so the window
              // opens on the whole post rather than on a picture the reel
              // dresses once it lands — and the one a close carries back down
              // into the tile, fading (`postChromeStyle`).
              //
              // A drawing, not the post: the reel underneath owns every control
              // here, so a screen reader must find them there and never twice.
              <Animated.View
                pointerEvents="none"
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
                style={[StyleSheet.absoluteFill, postChromeStyle]}
              >
                {postChrome}
              </Animated.View>
            ) : null}
          </Animated.View>
          {/* The reel's top shade, arriving with the window: measured without
              it, the top of the screen darkened by some 77 levels as the reel
              took over, because the shade is the reel's and only appeared as
              this picture let go. Screen-fixed, so outside the page's transform.
              A flight carrying the post draws the shade with it instead. */}
          {carriesPost ? null : (
            <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, scrimStyle]}>
              <TopScrim topInset={topInset} over="media" />
            </Animated.View>
          )}
        </Animated.View>
      ) : null}
      {still && still.geometry.screen.width < windowWidth ? (
        <Animated.View
          pointerEvents="none"
          style={[{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: still.geometry.screen.width,
            right: 0,
            borderLeftWidth: StyleSheet.hairlineWidth,
            borderLeftColor: theme.colors.border,
            backgroundColor: theme.colors.app,
          }, panelGroundStyle]}
        />
      ) : null}
    </View>
  );
}

/**
 * The tapped tile's picture, drawn by the reel's slide for the post it opened
 * on, in the place that slide draws its own media, until the slide's own has
 * painted (`useMediaZoomPaintReport`) or `CARRIED_DEADLINE_MS` has passed. Being
 * drawn is also how the reel says its window is on screen at all, so the slide
 * claims it while it draws it: a reel whose opened page draws none (audio,
 * text, status) goes by its grace instead.
 *
 * The slide lays it directly over its own picture and under everything drawn
 * over that picture: the video's view and badges, then the rail, caption, top
 * shade and Back. Drawn by the stage over the whole reel instead, it hid all of
 * those for as long as the slide's picture took to paint — a larger rendition
 * than the tile's, which starts loading only as the slide mounts — and on the
 * Pixel 9a emulator a creation opened from Profile still had Publish and
 * Details missing, and Recreate half covered, 2.5 s after the tap (2026-11-03).
 *
 * Over the slide's picture, not under it: until that picture has loaded, the
 * slide draws the post's thumbhash in the picture's place (`StableMediaImage`'s
 * `placeholderFrame`, or the image's own placeholder when the media's size is
 * not known), a blur that would hide the sharp copy beneath. Nor can the blur
 * be left out only while the copy is up, because expo-image starts a load over
 * when its placeholder changes (Android's `rerenderIfNeeded`), and the slide's
 * picture would load twice.
 */
export function MediaZoomCarriedPicture({ itemId }: { itemId: string }) {
  const context = useContext(MediaZoomCarriedContext);
  const carried = context?.itemId === itemId ? context : null;
  const claim = carried?.claim;
  useEffect(() => claim?.(), [claim]);
  if (!carried) return null;
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, carried.style]}>
      <Image
        source={{ uri: carried.preview.url, cacheKey: carried.preview.cacheKey ?? undefined }}
        placeholder={carried.preview.thumbhash ? { thumbhash: carried.preview.thumbhash } : undefined}
        placeholderContentFit="contain"
        contentFit="contain"
        cachePolicy="memory-disk"
        priority="high"
        transition={0}
        onDisplay={carried.reportDrawn}
        style={StyleSheet.absoluteFill}
      />
    </Animated.View>
  );
}

/**
 * A layer of reel chrome — scrims, controls, the rail, the caption — that fades
 * in with the window and out with it. Always a full-bleed layer, so the
 * absolutely-placed controls inside keep their own coordinates.
 */
export function MediaZoomChrome({
  children,
  pointerEvents = 'box-none',
}: {
  children: ReactNode;
  pointerEvents?: 'box-none' | 'none';
}) {
  const chromeStyle = useContext(MediaZoomChromeContext);
  return (
    <Animated.View collapsable={false} pointerEvents={pointerEvents} style={[{ position: 'absolute', inset: 0 }, chromeStyle]}>
      {children}
    </Animated.View>
  );
}
