import { useIsFocused } from '@/lib/navigation-hooks';
import type { ImageProps } from 'expo-image';
import { createVideoPlayer, VideoView, type VideoPlayer } from 'expo-video';
import { Play, RotateCcw } from 'lucide-react-native';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Platform, Pressable, Text, View, type DimensionValue } from 'react-native';

import { FEED_VIDEO_VIEW_PROPS } from '@/components/feed-media-frame';
import { FeedMediaPlate } from '@/components/feed-media-plate';
import { StableMediaImage } from '@/components/media-preview';
import { MediaLoadingSketch } from '@/components/media-sketch';
import { useMediaZoomTileKey, useMediaZoomVideoOffer } from '@/lib/media-zoom-video-offer';
import {
  acceptVideoReturn,
  claimReturnedVideoPlayer,
  isVideoLoanHeld,
  isVideoPlayerOnLoan,
  isVideoPlayerUnusable,
  isVideoReturnPending,
  lenderUnmounting,
  reportReturnedVideoDrawn,
  subscribeToVideoLoanHolds,
  subscribeToVideoReturns,
} from '@/lib/video-player-loans';
import { markVideoPlayerDrawn } from '@/lib/video-player-drawn';
import { isAppForeground, subscribeToAppForeground, useAppForeground } from '@/lib/app-foreground';
import { recordMediaDiagnostic } from '@/lib/media-diagnostics';
import {
  FEED_PREVIEW_BUFFERING_INDICATOR_DELAY_MS,
  FEED_PREVIEW_FORWARD_BUFFER_SECONDS,
  PLAYER_RELEASE_GRACE_MS,
} from '@/lib/media-performance';
import { MEDIA_DISPLAY_DEADLINE_MS } from '@/lib/media-recovery';
import { createReaderMoveFilter } from '@/lib/reader-video-moves';
import { RETURNED_LONG_CLIP_CHECK_MS, returnedLongClipIsSpent } from '@/lib/returned-long-clip';
import { useMediaSource } from '@/lib/use-media-source';
import { hexWithAlpha } from '@/lib/eased-fade';
import { appTheme, mediaColors, themes } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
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
  type PlaybackSurface,
} from '@/lib/playback-metrics';
import { useVideoLoadRecovery } from '@/lib/use-video-load-recovery';
import { watchVideoLoadFailure } from '@/lib/video-load-failure-watch';
import { videoAttemptSource, type VideoLoadFailureCause } from '@/lib/video-load-recovery';
import { MEDIA_PLAYER_OPTIONS } from '@/lib/video-player-options';

const absoluteFill = {
  position: 'absolute' as const,
  inset: 0,
};

/**
 * How often a playing tile reports its time when asked to (`onPlaybackTime`):
 * the reel's own interval, fine enough for its progress milestones.
 */
const FEED_PREVIEW_TIME_UPDATE_INTERVAL_SECONDS = 0.25;

/** One attempt's failure: why, and whether its player had drawn a frame (the metrics' start kind). */
type FeedVideoFailure = { cause: VideoLoadFailureCause; kind: PlaybackStartKind };


/**
 * Asks a player the tile still holds the slot for to play again, after the app
 * or a loan paused it. Nothing to do when it already plays (iOS's `inactive`,
 * Control Center or a system alert, pauses nothing), unless the tile has just
 * paused it itself (`pausedHere`): `playing` says true until that pause has
 * reached the player. A player released under a hand-back race throws, and
 * then there is nothing to resume.
 */
function resumePlayer(player: VideoPlayer, pausedHere = false) {
  try {
    if (pausedHere || !player.playing) player.play();
  } catch {
    // Released already: its native side is gone.
  }
}

/**
 * Home's sound choice on one player (lib/feed-sound.ts). Silent is volume 0 as
 * well as muted, as the player is made; audible is the whole volume. Never on a
 * player out on loan: the reel that holds it says what it plays.
 */
function applyFeedSound(player: VideoPlayer, audible: boolean) {
  if (isVideoPlayerOnLoan(player)) return;
  try {
    player.muted = !audible;
    player.volume = audible ? 1 : 0;
  } catch {
    // Released, or its native side is gone.
  }
}

/** Where a player's clock stands, or NaN for one already released. */
function playerSeconds(player: VideoPlayer) {
  try {
    return player.currentTime;
  } catch {
    return Number.NaN;
  }
}

/**
 * How often a player reports its time; 0 stops the reports. Set here rather
 * than by an assignment in the layer: the layer holds its player in state, and
 * React Compiler skips a component that assigns to a value a hook gave it.
 */
function setTimeUpdateInterval(player: VideoPlayer, seconds: number) {
  player.timeUpdateEventInterval = seconds;
}

/**
 * A feed video tile: poster while idle, muted looping preview while active.
 *
 * Both states share ONE tree whose shape does not change with `active`. The
 * poster stays mounted and only crosses opacity; the player layer mounts and
 * unmounts beneath it. This matters because an earlier version returned two
 * different components for the two states, so every activation handoff
 * remounted the poster (replaying its 120ms transition) and tore down the
 * ExoPlayer plus its hardware decoder — the flicker seen while scrolling the
 * showcase, where the single autoplay slot changes hands as the feed moves.
 *
 * A `prepared` tile goes one step further, the way TikTok and Instagram keep
 * the next posts loaded: its player is created paused and draws its first frame
 * before the reader arrives, and a tile that stops playing keeps its player and
 * its frame for as long as it stays prepared. Activation is then a resume of a
 * picture already on screen rather than a load, and scrolling back continues
 * the clip instead of starting it again from the poster.
 *
 * A playback attempt that fails with an error, including one reported before
 * this tile subscribed, is followed by another by itself, a moment later, and
 * on iOS around expo-video's cache, whose 5-second limit on each request failed
 * clips that played on Retry (lib/video-load-recovery.ts, 2026-12-04). The
 * poster covers the failed player meanwhile and the wait carries on. An
 * attempt that has drawn no first frame by the deadline, or the last automatic
 * one, releases its player and leaves the poster with a Retry control. Before,
 * an early error was missed and a player that never rendered spun forever
 * (2026-09-16 Creations reliability audit, C9). Retry recreates only this
 * tile's player, so the feed still runs at most one active preview.
 */
export function FeedVideoPreview({
  url,
  streamUrl = null,
  lendableStreamUrl = null,
  returnStreamUrl = null,
  previewUrl,
  previewCacheKey,
  previewThumbhash,
  onPosterLoad,
  active,
  prepared = false,
  onReadyChange,
  height,
  radius,
  outlined = true,
  accent,
  videoBackdrop = 'solid',
  videoContentFit = 'contain',
  watchdog = false,
  diagnosticsSurface = 'feed',
  loadingSketch = true,
  onPlaybackTime,
  retryable = true,
  metricsSurface = 'feed',
  onPlaybackFailed,
  audible = false,
}: {
  /** Source of record — identity, cache keys, downloads. Never streamed here. */
  url: string;
  /**
   * What this tile may stream when active — the server-decided feed stream
   * (teaser or rendition; see getShowcaseFeedStreamUrl). Deliberately NOT
   * defaulted to `url`: the old `renditionUrl || url` fallback is how a long
   * video whose transcode failed streamed its raw source into the feed. Null
   * renders the poster with a play glyph instead.
   */
  streamUrl?: string | null;
  /**
   * `streamUrl` again, when the reel plays that very file — then a tile inside a
   * zoom source offers its playing player to the reel it opens, which carries
   * on with it instead of starting the clip over. Null for a teaser.
   */
  lendableStreamUrl?: string | null;
  /**
   * The file the reel plays for this clip, where the tile streams another: a
   * long clip's tile streams its teaser. The tile lends the reel nothing then,
   * and still takes the reel's own player back when the reel closes into it,
   * so the whole clip carries on here from the reel's frame instead of the
   * teaser starting over. It plays on for thirty seconds of the clip at most
   * and never past its end, then the tile is its teaser again
   * (lib/returned-long-clip.ts). Null where the tile streams the reel's file.
   */
  returnStreamUrl?: string | null;
  previewUrl?: string | null;
  previewCacheKey?: string;
  previewThumbhash?: string | null;
  onPosterLoad?: ImageProps['onLoad'];
  active: boolean;
  /**
   * Hold a paused player with its first frame drawn while not active. The feed
   * sets it for the videos around the playing one (see
   * selectPreparedShowcaseVideoIds); it changes nothing while `active`.
   */
  prepared?: boolean;
  /**
   * Told whether this tile could start without mounting anything: its player
   * has drawn and has not failed. A feed elects while scrolling only among
   * tiles that say so, because starting a drawn player is a resume rather than
   * a mount (lib/home-feed-playback.ts). Withdrawn on unmount.
   */
  onReadyChange?: (ready: boolean) => void;
  /** Points, or `'100%'` inside a frame that sizes the tile (a Home shelf card that grew to its row). */
  height: DimensionValue;
  radius: number;
  /**
   * The thin accent line round the tile. Off inside a tile UIKit's zoom shapes
   * (lib/media-zoom-tile-shape.ts), which draws the tile above the reel as the
   * reel shrinks into it: the line stood in the middle of the picture there.
   */
  outlined?: boolean;
  accent: string;
  /** Where a `contain`-fitted video leaves the tile empty once it plays: `solid` plain black (`mediaColors.mediaGround`), `none` the placeholder. */
  videoBackdrop?: 'solid' | 'none';
  videoContentFit?: 'cover' | 'contain';
  /** Arms the poster image's display deadline; see `StableMediaImage`. */
  watchdog?: boolean;
  /** Where the tile is drawn, for the media diagnostics log. */
  diagnosticsSurface?: string;
  /**
   * The pencil sketch while the poster loads or the clip is slow to start
   * (`MediaLoadingSketch`). Off where a caption already fills the middle of
   * the tile (a Home shelf card): a slow start then shows the small spinner.
   */
  loadingSketch?: boolean;
  /**
   * Playback samples while this tile plays: seconds into the stream and the
   * stream's length. Home reports how far its inline clips play with them.
   * Without it the player reports no time, as a tile always has.
   */
  onPlaybackTime?: (currentTimeSeconds: number, durationSeconds: number) => void;
  /**
   * Offer Retry over a failed clip. Off where the whole tile is already a
   * button for something else (a Home shelf card opens its remix): the poster
   * simply stays.
   */
  retryable?: boolean;
  /**
   * Where this tile's starts and stalls are filed in the fleet's playback
   * metrics (`lib/playback-metrics.ts`), or null to leave them out: a Home
   * shelf card is not a feed card, and its starts would be read as the feed's.
   */
  metricsSurface?: PlaybackSurface | null;
  /**
   * Told when a playback attempt fails: an error, or no first frame by the
   * deadline. Where there is no Retry, the tile's owner hands the playing slot
   * to another clip with it.
   */
  onPlaybackFailed?: () => void;
  /**
   * Heard while it plays: Home's sound is on (lib/feed-sound.ts) and this
   * stream carries sound. Only the playing tile is heard; a prepared one stays
   * silent. Off everywhere else, where previews are silent by construction.
   */
  audible?: boolean;
}) {
  const theme = useAppTheme();
  const { source: streamSource, requestKey } = useMediaSource(streamUrl || '');
  const { requestKey: posterRequestKey } = useMediaSource(previewUrl || '');
  // Keep navigation focus at the player boundary. Making it list extraData
  // rerendered every mounted feed card on each tab switch just to pause one video.
  const isFocused = useIsFocused();
  // A reel closing into this tile is handing back the player it carried away
  // (lib/video-player-loans.ts). Until that reel has gone the tile holds a player
  // without its screen's focus, so it can take this one over from under the reel.
  const tileKey = useMediaZoomTileKey();
  // The file a hand-back comes under: the one the tile lends, or the reel's
  // own where the tile streams another (`returnStreamUrl`).
  const returnUrl = lendableStreamUrl ?? returnStreamUrl;
  const returning = useSyncExternalStore(
    subscribeToVideoReturns,
    () => Boolean(tileKey && returnUrl && isVideoReturnPending(tileKey, returnUrl)),
  );
  // And a tile whose player iOS's own zoom is carrying up keeps drawing it
  // until the push has landed: UIKit grows this very view into the reel, and
  // the reel's view of the same player fades in over it (lib/apple-zoom.ts).
  const lending = useSyncExternalStore(
    subscribeToVideoLoanHolds,
    () => Boolean(tileKey && returnUrl && isVideoLoanHeld(tileKey, returnUrl)),
  );
  const canStream = (isFocused || returning || lending) && Boolean(streamUrl);
  const canPlay = active && canStream;
  const wantsPlayer = (active || prepared) && canStream;
  const foreground = useAppForeground(canPlay);

  // The clip's loads, attempt after attempt (lib/use-video-load-recovery.ts).
  // A recycled cell's next post, or this tile wanted again after it let its
  // player go, starts a fresh round.
  const loadSubject = wantsPlayer && streamUrl ? `${streamUrl}|${requestKey}` : '';
  const loads = useVideoLoadRecovery(loadSubject);
  const { attempt, tries, fail, retry } = loads;

  // Every latch is keyed to one player rather than being a boolean. The key
  // carries the stream and its credentials, the generation — each player the
  // tile mounts is a new one, so neither a recycled instance nor a player
  // created after an earlier one was released inherits a frame it has not
  // drawn, which would lift the poster off a bare surface — and the attempt,
  // so a retry never inherits the failed attempt's error or stall. The wait
  // for a slow start is keyed without the attempt: it carries on across the
  // attempts the tile makes by itself.
  const [playerSlot, setPlayerSlot] = useState({ mounted: false, generation: 0 });
  const playerLoadKey = `${streamUrl}|${requestKey}|${playerSlot.generation}`;
  const playerKey = `${playerLoadKey}#${attempt}`;

  const [failedPosterUrl, setFailedPosterUrl] = useState<string | null>(null);
  const [firstFrameKey, setFirstFrameKey] = useState<string | null>(null);
  const [playbackErrorKey, setPlaybackErrorKey] = useState<string | null>(null);
  const [stalledKey, setStalledKey] = useState<string | null>(null);
  const [slowStartKey, setSlowStartKey] = useState<string | null>(null);

  const hasPlaybackError = Boolean(streamUrl) && playbackErrorKey === playerKey;
  const stalled = Boolean(streamUrl) && stalledKey === playerKey;
  const playbackFailed = hasPlaybackError || stalled;
  // The tile has given up: no attempt is on its way by itself. Only while it
  // wants a player: one let go of mid-retry (scrolled away, a shelf moving on)
  // has given up on nothing, and its failure goes with the player.
  const failureShown = playbackFailed && !loads.retrying && wantsPlayer;
  // Once the tile gives up it releases its player; the poster and Retry take
  // its place. Until then the failed player stays under the poster, so the
  // next attempt keeps this generation.
  const playerMounted = wantsPlayer && !failureShown;
  // Whether this tile would take back the player of a reel closing into it: it
  // would hold a player on this stream anyway, were its screen focused.
  const takesReturn = Boolean(tileKey && returnUrl && streamUrl) && (active || prepared) && !playbackFailed;
  useEffect(() => {
    if (!takesReturn || !tileKey || !returnUrl) return undefined;
    return acceptVideoReturn(tileKey, returnUrl);
  }, [returnUrl, takesReturn, tileKey]);
  // The whole clip a reel handed this tile has played on for as long as it may
  // (lib/returned-long-clip.ts): the next player is the tile's own, on its
  // teaser, under the poster until it has drawn.
  const endReturnedClip = useCallback(() => {
    setPlayerSlot((slot) => (slot.mounted ? { mounted: true, generation: slot.generation + 1 } : slot));
  }, []);
  if (playerSlot.mounted !== playerMounted) {
    setPlayerSlot({
      mounted: playerMounted,
      generation: playerMounted ? playerSlot.generation + 1 : playerSlot.generation,
    });
  }

  const usablePreviewUrl = previewUrl && previewUrl !== failedPosterUrl ? previewUrl : null;
  const hasFirstFrame = playerMounted && firstFrameKey === playerKey;
  // The poster covers the tile until the tile's own player has drawn, and comes
  // back on a failure or once the player is gone. Posters are the clip's first
  // frame, so handing over to a player's first frame changes nothing visible.
  const posterVisible = !hasFirstFrame || playbackFailed;
  // Nothing to show but the play badge: keep the borderless dark tile this
  // state has always rendered rather than framing an empty box.
  const posterless = !usablePreviewUrl && !canPlay && !hasFirstFrame;
  const loading = canPlay && !hasFirstFrame && !failureShown;
  const slowStart = loading && slowStartKey === playerLoadKey;
  const ready = hasFirstFrame && !playbackFailed;

  useEffect(() => {
    if (!onReadyChange) return undefined;
    onReadyChange(ready);
    return () => {
      if (ready) onReadyChange(false);
    };
  }, [onReadyChange, ready]);

  useEffect(() => {
    if (failureShown) onPlaybackFailed?.();
  }, [onPlaybackFailed, failureShown]);

  // Fleet metrics (lib/playback-metrics): one key per tile, kept across the
  // attempts it makes by itself so a retry's start counts from the first ask,
  // and let go with the player.
  const [metricsKey] = useState(() => `feed:${(feedPlaybackSequence += 1)}`);
  useEffect(() => {
    if (!playerMounted) return undefined;
    return () => forgetPlayback(metricsKey);
  }, [metricsKey, playerMounted, requestKey, streamUrl]);
  // The bucket of the failure an automatic retry is making up for, until it draws.
  const recoveringKindRef = useRef<PlaybackStartKind | null>(null);
  // The bucket of a give-up not yet filed as shown: it is, once the reader can see it.
  const shownKindRef = useRef<PlaybackStartKind | null>(null);
  // An attempt is on since a retry, by itself or pressed: its first frame is a recovery.
  const retriedRef = useRef(false);
  useEffect(() => {
    recoveringKindRef.current = null;
    shownKindRef.current = null;
    retriedRef.current = false;
  }, [loadSubject]);

  /**
   * Tells the round and the fleet that attempt `forAttempt` failed. False when
   * there was nothing to tell: told already, or an attempt that is over.
   */
  const reportFailure = useCallback((forAttempt: number, { cause, kind }: FeedVideoFailure) => {
    const told = fail(cause, forAttempt);
    if (!told) return false;
    // The failed player's buffering is the failure's, counted by its cause.
    cancelPlaybackStall(metricsKey);
    if (metricsSurface) notePlaybackFailure({ surface: metricsSurface, kind, cause });
    if (told.shown) {
      // A load the reader is shown failing is no start: Retry asks afresh.
      cancelPlaybackStart(metricsKey);
      recoveringKindRef.current = null;
      retriedRef.current = false;
      shownKindRef.current = kind;
    } else {
      retriedRef.current = true;
      // Not `??=`: React Compiler cannot lower it, and skips the whole component.
      if (recoveringKindRef.current === null) recoveringKindRef.current = kind;
    }
    return true;
  }, [fail, metricsKey, metricsSurface]);

  // A give-up is shown once the reader can see it: the playing tile's Retry,
  // or a shelf card's poster left standing. One given up while prepared, and
  // let go of before its turn came, was never seen.
  const failureOnScreen = canPlay && failureShown;
  useEffect(() => {
    if (!failureOnScreen) return;
    const kind = shownKindRef.current;
    if (!kind) return;
    shownKindRef.current = null;
    if (metricsSurface) notePlaybackFailureShown({ surface: metricsSurface, kind });
  }, [failureOnScreen, metricsSurface]);

  useEffect(() => {
    setFailedPosterUrl(null);
  }, [previewUrl, url, posterRequestKey]);

  // A tile that has left the playing and prepared windows has released its
  // player, and a failure it recorded belongs to that player: the next time it
  // is wanted it tries afresh, rather than showing Retry for a player long gone.
  useEffect(() => {
    if (wantsPlayer) return;
    setPlaybackErrorKey(null);
    setStalledKey(null);
  }, [wantsPlayer]);

  // Foreground time only: a tile left behind the app switcher is not stalled.
  // Nor is a prepared tile waiting its turn: only a playing tile has a deadline.
  useEffect(() => {
    if (!playerMounted || !canPlay || hasFirstFrame || playbackFailed || !foreground) return;
    const timer = setTimeout(() => {
      // Not tried again by itself: the reader has waited long enough.
      if (!reportFailure(attempt, { cause: 'deadline', kind: 'cold' })) return;
      setStalledKey(playerKey);
      recordMediaDiagnostic({
        kind: 'video',
        event: 'stall',
        surface: diagnosticsSurface,
        subject: url,
        attempt: tries,
        stage: 'no-first-frame',
      });
    }, MEDIA_DISPLAY_DEADLINE_MS);
    return () => clearTimeout(timer);
  }, [attempt, canPlay, diagnosticsSurface, foreground, hasFirstFrame, playbackFailed, playerKey, playerMounted, reportFailure, tries, url]);

  // Dimming the tile under a spinner on every activation was the blink the feed
  // showed while scrolling: each handoff flashed dark for as long as a new
  // player took to draw. The poster already shows what is coming, so the
  // spinner waits for a start that is genuinely slow.
  useEffect(() => {
    if (!loading) return undefined;
    const timer = setTimeout(() => setSlowStartKey(playerLoadKey), FEED_PREVIEW_BUFFERING_INDICATOR_DELAY_MS);
    return () => clearTimeout(timer);
  }, [loading, playerLoadKey]);

  const handleFirstFrame = useCallback(() => {
    setFirstFrameKey(playerKey);
    // Once per retry that drew: a loop restart, or the next post in a recycled
    // cell, is no recovery.
    if (retriedRef.current) {
      retriedRef.current = false;
      recordMediaDiagnostic({ kind: 'video', event: 'recovered', surface: diagnosticsSurface, subject: url, attempt: tries });
    }
    const kind = recoveringKindRef.current;
    if (!kind) return;
    recoveringKindRef.current = null;
    if (metricsSurface) notePlaybackRecovery({ surface: metricsSurface, kind });
  }, [diagnosticsSurface, metricsSurface, playerKey, tries, url]);

  // Each layer is keyed to its attempt, so the callback it holds names that
  // attempt: a late error from a layer that has gone names one that is over.
  const handlePlaybackError = useCallback((failure: FeedVideoFailure) => {
    if (!reportFailure(attempt, failure)) return;
    setPlaybackErrorKey(playerKey);
    recordMediaDiagnostic({ kind: 'video', event: 'error', surface: diagnosticsSurface, subject: url, attempt: tries, stage: 'player' });
  }, [attempt, diagnosticsSurface, playerKey, reportFailure, tries, url]);

  const retryPlayback = () => {
    recordMediaDiagnostic({
      kind: 'video',
      event: 'retry',
      surface: diagnosticsSurface,
      subject: url,
      attempt: tries + 1,
      stage: stalled ? 'stalled' : 'error',
    });
    recoveringKindRef.current = null;
    shownKindRef.current = null;
    retriedRef.current = true;
    retry();
  };

  return (
    <View
      pointerEvents={playerMounted ? 'none' : undefined}
      style={{
        height,
        overflow: 'hidden',
        borderRadius: radius,
        borderCurve: 'continuous',
        borderWidth: posterless || !outlined ? 0 : 1,
        borderColor: `${accent}4d`,
        backgroundColor: theme.colors.mediaPlaceholder,
      }}
    >
      {playerMounted && videoBackdrop === 'solid' ? (
        <View pointerEvents="none" style={[absoluteFill, { backgroundColor: mediaColors.mediaGround }]} />
      ) : null}

      {playerMounted && streamUrl ? (
        <FeedVideoPlayerLayer
          key={playerKey}
          source={streamSource}
          lendableUrl={lendableStreamUrl}
          returnUrl={returnUrl}
          returnKey={tileKey}
          returning={returning}
          onReturnedClipSpent={endReturnedClip}
          contentFit={videoContentFit}
          playing={canPlay}
          audible={audible}
          uncached={loads.uncached}
          onFirstFrame={handleFirstFrame}
          onPlaybackError={handlePlaybackError}
          onPlaybackTime={onPlaybackTime}
          metricsKey={metricsKey}
          metricsSurface={metricsSurface}
        />
      ) : null}

      {usablePreviewUrl ? (
        <StableMediaImage
          url={usablePreviewUrl}
          // One identity across activation flips. Anything that varies with
          // `active` here would remount the image and replay its transition,
          // which is the flicker this component exists to avoid.
          cacheKey={previewCacheKey ?? `${url}:poster`}
          thumbhash={previewThumbhash}
          onLoad={onPosterLoad}
          contentFit={playerMounted ? videoContentFit : 'cover'}
          onError={() => setFailedPosterUrl(usablePreviewUrl)}
          watchdog={watchdog && posterVisible}
          diagnosticsSurface={diagnosticsSurface}
          // Only while the poster is what the tile shows (under a playing clip it
          // is hidden), and not while a slow start draws the tile's own sketch.
          loadingSketch={loadingSketch && posterVisible && !slowStart}
          style={[absoluteFill, { backgroundColor: 'transparent', opacity: posterVisible ? 1 : 0 }]}
        />
      ) : null}

      {posterless ? (
        <View pointerEvents="none" style={[absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
          <FeedMediaPlate accent={accent} glyph={Play} filled />
        </View>
      ) : null}

      {slowStart && loadingSketch ? (
        // A clip slow to start gets the same pencil as a picture slow to load.
        <MediaLoadingSketch />
      ) : slowStart ? (
        <View pointerEvents="none" style={[absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
          <View
            style={{
              width: 36,
              height: 36,
              borderRadius: appTheme.radii.pill,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: hexWithAlpha(mediaColors.mediaGround, 0.55),
            }}
          >
            {/* On the video's dark chip, so the dark scheme's ink in both schemes. */}
            <ActivityIndicator color={themes.dark.colors.text} />
          </View>
        </View>
      ) : null}

      {canPlay && failureShown && retryable ? (
        <View pointerEvents="box-none" style={[absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Video couldn’t load. Retry"
            onPress={retryPlayback}
            style={({ pressed }) => ({
              minHeight: 44,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 16,
              borderRadius: appTheme.radii.pill,
              borderWidth: 1,
              borderColor: hexWithAlpha(mediaColors.onMedia, 0.18),
              backgroundColor: hexWithAlpha(mediaColors.mediaGround, 0.72),
              opacity: pressed ? appTheme.opacity.pressed : 1,
            })}
          >
            <RotateCcw size={appTheme.icon.sm} color={mediaColors.onMedia} />
            <Text style={{ color: mediaColors.onMedia, ...appTheme.type.label }}>Retry video</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

let feedPlaybackSequence = 0;

function FeedVideoPlayerLayer({
  source,
  lendableUrl,
  returnUrl,
  returnKey,
  returning,
  onReturnedClipSpent,
  contentFit,
  playing,
  audible,
  uncached,
  onFirstFrame,
  onPlaybackError,
  onPlaybackTime,
  metricsKey,
  metricsSurface,
}: {
  source: { uri: string; headers?: Record<string, string> };
  /** Offered to the zoom out of this tile under this stream; null offers nothing. */
  lendableUrl: string | null;
  /** The file a reel closing into the tile hands its player back under: `lendableUrl`, or the reel's own for a teaser tile. */
  returnUrl: string | null;
  /** The zoom tile this is (`zoomTileKey`), for taking back a reel's player; null outside one. */
  returnKey: string | null;
  /** A reel is handing this tile its player back and has not gone yet. */
  returning: boolean;
  /** The whole clip a reel handed a teaser tile has played on for as long as it may. */
  onReturnedClipSpent: () => void;
  contentFit: 'cover' | 'contain';
  playing: boolean;
  /** Heard while playing (FeedVideoPreview's `audible`). */
  audible: boolean;
  /** Whether this attempt goes around expo-video's cache (lib/video-load-recovery.ts), read when it starts. */
  uncached: boolean;
  onFirstFrame: () => void;
  /** The attempt failed: once, from the player's error. */
  onPlaybackError: (failure: FeedVideoFailure) => void;
  onPlaybackTime?: (currentTimeSeconds: number, durationSeconds: number) => void;
  /** The tile's key in the fleet metrics, kept across its attempts. */
  metricsKey: string;
  /** Where the fleet metrics file this player's starts; null files none (and so no stalls). */
  metricsSurface: PlaybackSurface | null;
}) {
  // The player a reel closing into this tile handed back is carried on with in
  // place of a new one. A new one showed the poster — the clip's first frame —
  // until it drew, then started the clip from wherever it was told: a flash of
  // frame zero and a jump, on every return from a playing video.
  //
  // `carried`: the player handed back is on another file than this tile
  // streams, the whole of a long clip where the tile's own would be on its
  // teaser. The tile plays on with it all the same, and offers it to the next
  // reel under the reel's file; what ends it is below.
  const [{ player, returned, carried, takenAtSeconds }] = useState<{
    player: VideoPlayer; returned: boolean; carried: boolean; takenAtSeconds: number;
  }>(() => {
    const taken = returnKey && returnUrl ? claimReturnedVideoPlayer(returnKey, returnUrl) : null;
    // Through the cache unless an earlier attempt failed on iOS: a clip that
    // loops downloads again each time round without it, a cost only those pay.
    const instance = taken ?? createVideoPlayer(videoAttemptSource({ ...source, useCaching: true }, uncached), MEDIA_PLAYER_OPTIONS);
    // The reel listened to its progress; a tile does not.
    if (taken) instance.timeUpdateEventInterval = 0;
    instance.loop = true;
    instance.muted = true;
    instance.volume = 0;
    instance.showNowPlayingNotification = false;
    instance.staysActiveInBackground = false;
    // Playing audio: "don't make people stop listening to music from another app
    // if you don't need to." These previews are silent by construction, and
    // `auto` keeps them out of the audio session; expo-video's iOS default
    // (`doNotMix`) would seize it anyway, while its Android default is `auto`.
    instance.audioMixingMode = 'auto';
    // Assigned as a whole object: the individual fields are readonly. Once, for
    // the player's whole life: changing it on a handoff stalls iOS scrolling
    // (see FEED_PREVIEW_FORWARD_BUFFER_SECONDS). So never on a player a reel
    // hands back, the reel's own included, whose item is playing as the close
    // lands (max review of PR 1057, finding 13).
    if (!taken) instance.bufferOptions = { preferredForwardBufferDuration: FEED_PREVIEW_FORWARD_BUFFER_SECONDS };
    const onAnotherFile = taken !== null && returnUrl !== lendableUrl;
    return { player: instance, returned: taken !== null, carried: onAnotherFile, takenAtSeconds: onAnotherFile ? playerSeconds(instance) : 0 };
  });
  const releaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playingRef = useRef(playing);
  const returningRef = useRef(returning);
  const audibleRef = useRef(audible);

  // Offered to the zoom out of the tile, which lends it to the flight and the
  // reel when the tile is tapped (see lib/video-player-loans.ts).
  const offerVideo = useMediaZoomVideoOffer();
  // A player handed back has drawn this clip in this tile before.
  const hasFrameRef = useRef(returned);
  // The player failed: it is lent to no reel, and its loading from then on is
  // the failure's, not a stall.
  const failedRef = useRef(false);
  // A failure while the player is out on loan is its borrower's to tell: a reel
  // that adopts it watches it too. One that comes back failed, from a loan the
  // reel never took up, is told as it comes back.
  const failedOnLoanRef = useRef<VideoLoadFailureCause | null>(null);
  const playbackErrorRef = useRef(onPlaybackError);
  useEffect(() => {
    playbackErrorRef.current = onPlaybackError;
  }, [onPlaybackError]);
  // A new native view, for taking the player back: on Android a player draws in
  // one view at a time, and a view it has left does not reclaim it on its own.
  const [surfaceGeneration, setSurfaceGeneration] = useState(0);
  const offerUrl = carried ? returnUrl : lendableUrl;
  useEffect(() => {
    if (!offerVideo || !offerUrl) return undefined;
    return offerVideo({
      player,
      url: offerUrl,
      // A failed player waiting for the next attempt under the poster stands in
      // for nothing: the zoom flies the poster instead.
      hasFrame: () => hasFrameRef.current && !failedRef.current,
      reattach: () => {
        setSurfaceGeneration((generation) => generation + 1);
        const cause = failedOnLoanRef.current;
        if (cause) {
          failedOnLoanRef.current = null;
          playbackErrorRef.current({ cause, kind: hasFrameRef.current ? 'warm' : 'cold' });
          return;
        }
        // A loan that ends with the tile still holding the slot hands back a
        // player the app may have paused meanwhile (a trip away mid-flight).
        if (playingRef.current && !returningRef.current && isAppForeground()) resumePlayer(player);
        // The loan's end left it silent (lib/video-player-loans.ts): Home's
        // choice again, now that it is this tile's.
        if (!returningRef.current) applyFeedSound(player, playingRef.current && audibleRef.current);
      },
    });
  }, [offerUrl, offerVideo, player]);

  // A long clip handed back plays on for thirty seconds of itself at most, and
  // never past its end (lib/returned-long-clip.ts): the tile is then its teaser
  // again. Read from the player's own clock, once a second and only while this
  // tile plays it: a clip held paused spends nothing, and one lent to the reel
  // again is the reel's to loop.
  const spentRef = useRef(onReturnedClipSpent);
  useEffect(() => {
    spentRef.current = onReturnedClipSpent;
  }, [onReturnedClipSpent]);
  useEffect(() => {
    // Not during a hand-back. A close held under the finger can be let go back
    // into the reel, which then takes this player again: ending the carry at
    // the clip's end would have released it under the reel. A clip that ended
    // in that window has started over by the time the hand-back is done, and
    // the clock below reads that as spent.
    if (!carried || returning) return undefined;
    const ended = player.addListener('playToEnd', () => {
      if (!isVideoPlayerOnLoan(player)) spentRef.current();
    });
    return () => ended.remove();
  }, [carried, player, returning]);
  useEffect(() => {
    if (!carried || !playing || returning) return undefined;
    const timer = setInterval(() => {
      if (isVideoPlayerOnLoan(player)) return;
      if (returnedLongClipIsSpent({ takenAtSeconds, currentSeconds: playerSeconds(player) })) spentRef.current();
    }, RETURNED_LONG_CLIP_CHECK_MS);
    return () => clearInterval(timer);
  }, [carried, player, playing, returning, takenAtSeconds]);

  const handleFirstFrameRender = useCallback(() => {
    hasFrameRef.current = true;
    markVideoPlayerDrawn(player);
    completePlaybackStart(metricsKey);
    onFirstFrame();
    // What the closing reel waits on before it lets the tile be seen.
    if (returned) reportReturnedVideoDrawn(player);
  }, [metricsKey, onFirstFrame, player, returned]);

  // The clip a player handed back is showing is already under way: its poster,
  // the first frame, must not come back over it while this view takes it on.
  // The closing reel covers the tile until this view has drawn.
  // One that failed on its way back is no picture to keep: the poster stays,
  // and the failure is told as any other.
  useLayoutEffect(() => {
    if (returned && !isVideoPlayerUnusable(player)) onFirstFrame();
    // Once, for the player this layer was created with: the layer is keyed to it.
  }, [returned]);

  useEffect(() => {
    if (releaseTimerRef.current) {
      clearTimeout(releaseTimerRef.current);
      releaseTimerRef.current = null;
    }
    return () => {
      // Out on loan, the player is the flight's or the reel's now — this tile
      // unmounts exactly because the reel it opened took its screen's focus.
      if (lenderUnmounting(player)) return;
      try {
        player.pause();
      } catch {
        // The native player may already be gone during a development reload.
      }
      releaseTimerRef.current = setTimeout(() => {
        releaseTimerRef.current = null;
        try {
          player.release();
        } catch {
          // Release is idempotent from the preview's point of view.
        }
      }, PLAYER_RELEASE_GRACE_MS);
    };
  }, [player]);

  // One player serves both states, prepared and playing, and a handoff between
  // them only resumes or pauses it: nothing else about the player changes.
  // A player taken back while the reel that handed it back is still on screen
  // — a dismissal begun with a gesture hands it back as the gesture begins, and
  // a gesture let go of brings the reel back — plays or pauses as that reel
  // says until the reel has gone; only then does this tile's own decision apply.
  useEffect(() => {
    playingRef.current = playing;
    returningRef.current = returning;
    if (returning) return;
    if (playing) {
      // Given the slot after the app has gone (Home settles its election as
      // the app leaves): it starts when the app comes back, below, and not
      // behind the launcher, where Android would run it.
      if (!isAppForeground()) return;
      // Asked to move: a player that has drawn is a warm start, one that has not is cold.
      if (metricsSurface) beginPlaybackStart(metricsKey, { surface: metricsSurface, kind: hasFrameRef.current ? 'warm' : 'cold' });
      player.play();
    } else {
      cancelPlaybackStart(metricsKey);
      endPlaybackStall(metricsKey);
      player.pause();
    }
  }, [metricsKey, metricsSurface, player, playing, returning]);

  // Heard only while it plays, and only once a reel handing it back has gone:
  // until then the reel's own sound choice holds.
  useEffect(() => {
    audibleRef.current = audible;
    if (returning) return;
    applyFeedSound(player, playing && audible);
  }, [audible, player, playing, returning]);

  // Both platforms pause a playing clip as the app leaves the foreground
  // (expo-video's VideoManager.onAppBackgrounded) and start none again when it
  // comes back, and the effect above calls play() only when `playing` changes.
  // So a tile still holding the playing slot sat on one frame after every
  // return to the app: the shelf clip on top of Home, on the owner's iPhone
  // (2026-10-27). While the tile holds the slot it hears the app go and come
  // back, from the events themselves, so a trip React would batch into no
  // change of state is not lost. Going withdraws a start or a stall still being
  // timed, as scrolling away does: time away is not start-up time. Coming back
  // asks the player to play again, unless the reel has it on loan.
  //
  // On Android going also pauses the player, unless the reel has it on loan.
  // expo-video pauses every view's player as the activity pauses, playing or
  // waiting for data (PictureInPictureManager.onAppBackgrounded), but JS hears
  // of the leaving only once its thread is free: a play() sent by work already
  // under way (Home electing this tile as Home was pressed) reached the player
  // after that pause, and the clip ran muted behind the launcher once its data
  // came (Pixel 9a emulator, 2026-10-27). That pause is queued like play(), so
  // coming back plays without asking `playing` first. Not on iOS, where Control
  // Center or a system alert makes the app `inactive`, a leaving here too, and
  // the clip plays on under it.
  useEffect(() => {
    if (!playing || returning) return undefined;
    let pausedOnLeave = false;
    return subscribeToAppForeground((foreground) => {
      if (!foreground) {
        cancelPlaybackStart(metricsKey);
        endPlaybackStall(metricsKey);
        pausedOnLeave = Platform.OS === 'android' && !isVideoPlayerOnLoan(player);
        if (pausedOnLeave) player.pause();
      } else if (!isVideoPlayerOnLoan(player)) {
        resumePlayer(player, pausedOnLeave);
      }
    });
  }, [metricsKey, player, playing, returning]);

  useEffect(() => {
    const subscription = player.addListener('playingChange', (event) => {
      if (event.isPlaying) completePlaybackStart(metricsKey);
    });
    return () => {
      subscription.remove();
    };
  }, [metricsKey, player]);

  // The time, for whoever asked for it, only while this tile itself plays: a
  // prepared tile stays silent (on Android the player's clock ticks whether or
  // not the clip moves), and a reel still handing the player back reads it
  // itself until it has gone.
  const playbackTimeRef = useRef(onPlaybackTime);
  useEffect(() => {
    playbackTimeRef.current = onPlaybackTime;
  }, [onPlaybackTime]);
  const reportsPlaybackTime = Boolean(onPlaybackTime);
  useEffect(() => {
    if (!reportsPlaybackTime || !playing || returning) return undefined;
    setTimeUpdateInterval(player, FEED_PREVIEW_TIME_UPDATE_INTERVAL_SECONDS);
    // A reel that closed into this tile may hand over a clip the reader dragged
    // ahead with its progress bar: that place is not watched here, so nothing
    // is reported until the clip starts over (`lib/reader-video-moves.ts`).
    const admits = createReaderMoveFilter(player);
    const subscription = player.addListener('timeUpdate', (event) => {
      if (!admits(event.currentTime)) return;
      playbackTimeRef.current?.(event.currentTime, player.duration);
    });
    return () => {
      subscription.remove();
      // Out on loan, the player is the reel's now, and the reel reads its time.
      if (isVideoPlayerOnLoan(player)) return;
      try {
        setTimeUpdateInterval(player, 0);
      } catch {
        // The native player may already be gone during a development reload.
      }
    };
  }, [player, playing, reportsPlaybackTime, returning]);

  // A failure, by its cause, including one from before this subscribed.
  useEffect(() => watchVideoLoadFailure(player, (cause) => {
    failedRef.current = true;
    if (isVideoPlayerOnLoan(player)) {
      // The first cause stands, as the watch's mark on the player does
      // (lib/video-player-failures.ts): a reel that subscribes later hears it there.
      if (failedOnLoanRef.current === null) failedOnLoanRef.current = cause;
      return;
    }
    onPlaybackError({ cause, kind: hasFrameRef.current ? 'warm' : 'cold' });
  }), [onPlaybackError, player]);

  useEffect(() => {
    const subscription = player.addListener('statusChange', (event) => {
      // Loading again after motion, while asked to play, is a stall; a failed
      // player's is not (iOS reports its emptied buffer after the error), and
      // a stall that ends in an error is the failure's, counted by its cause.
      if (event.status === 'loading' && playingRef.current && hasFrameRef.current && !failedRef.current) beginPlaybackStall(metricsKey);
      else if (event.status === 'error') cancelPlaybackStall(metricsKey);
      else if (event.status !== 'loading') endPlaybackStall(metricsKey);
    });
    return () => {
      subscription.remove();
    };
  }, [metricsKey, player]);

  return (
    <VideoView
      {...FEED_VIDEO_VIEW_PROPS}
      key={surfaceGeneration}
      player={player}
      contentFit={contentFit}
      onFirstFrameRender={handleFirstFrameRender}
      pointerEvents="none"
      style={[absoluteFill, { backgroundColor: 'transparent' }]}
    />
  );
}
