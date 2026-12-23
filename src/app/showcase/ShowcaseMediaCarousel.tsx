'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CircleAlert, ChevronLeft, ChevronRight, Images, Maximize2, Play, RotateCcw } from 'lucide-react';

import { useInlineMediaPlayback } from '@/components/useInlineMediaPlayback';
import InlineVideoControls from '@/components/inline-video/InlineVideoControls';
import SeekPreview from '@/components/inline-video/SeekPreview';
import { createSeekCoalescer, type SeekCoalescer } from '@/components/inline-video/seek-preview';
import { isFeedSoundMuted, setFeedSoundMuted, useFeedSoundMuted } from '@/components/inline-video/feed-sound';
import { readFeedOverlayCount, useFeedOverlayCount } from '@/components/inline-video/feed-overlay';
import { OptimizedPreviewImage } from '@/components/OptimizedPreviewImage';
import { useMediaLoadingPreferences } from '@/components/useMediaLoadingPreferences';
import { resolvePlaybackUrl } from '@/lib/media-descriptor';
import { thumbHashToDataURL } from 'thumbhash';
import { buildOptimizedPreviewImageUrl } from '@/lib/preview-images';
import type { ShowcaseMediaItem } from '@/lib/showcase';
import UnavailableMediaNote from '@/components/UnavailableMediaNote';
import { CreationChip } from '@/app/showcase/CreationRail';
import ProjectChip from '@/app/showcase/ProjectChip';
import { holdTilePicture, releaseTilePicture, type TilePictureStandIn } from '@/app/showcase/tile-pictures';

interface ShowcaseMediaCarouselProps {
  mediaItems: ShowcaseMediaItem[];
  title: string;
  initialIndex?: number;
  mode?: 'feed' | 'detail' | 'reel';
  /** Overrides the mode's default frame ratio, e.g. a single-column feed that
   *  wants the cover's real shape instead of the grid's 4:5 tile. Pass 'auto'
   *  when the server did not record dimensions and the cover should be measured
   *  on load instead. */
  aspectRatio?: number | string | null;
  /** Overrides the mode's default object-fit for the same reason. */
  fit?: 'cover' | 'contain';
  /** Overrides the responsive `sizes` hint when the frame is not a grid cell. */
  sizes?: string;
  className?: string;
  viewportClassName?: string;
  allowFullscreen?: boolean;
  autoPlayVideo?: boolean;
  /**
   * Home's feed player, for a video slide in feed mode: a bar along the frame's
   * bottom with play or pause, a seek bar, the time and full screen, shown while
   * the pointer is over the frame or focus is inside it, and a sound button that
   * stays. The pointer no longer starts the clip: `autoPlayVideo` does, or the
   * viewer's press. Off by default, so every other frame keeps the grid's hover
   * preview and its Play badge.
   */
  inlineControls?: boolean;
  /**
   * On a post of several creations, name the creation in view where a gallery counts its place
   * (its model, then "2/3"). For a frame with room for a name: Home's feed card asks for it and
   * the reel always has it. A grid tile keeps the plain count, beside its recipe chip.
   */
  namesCreationInView?: boolean;
  priority?: boolean;
  priorityPoster?: {
    mediaId: string;
    dataUrl: string;
  } | null;
  onOpen?: (index: number) => void;
  onIndexChange?: (index: number) => void;
  onMediaReady?: (item: ShowcaseMediaItem) => void;
  onMediaError?: (item: ShowcaseMediaItem) => void;
  onMediaRetry?: (item: ShowcaseMediaItem) => void;
  /**
   * Asked when the active media fails to load, before the retry is offered: a
   * feed whose post has left public view removes the card instead and answers
   * `removed`. The frame keeps its placeholder until the answer; `retry`, or a
   * question that fails, offers the retry. Without it a failed feed image keeps
   * its placeholder, as Explore's and a profile's tiles do.
   */
  onMediaUnavailable?: (item: ShowcaseMediaItem) => Promise<'removed' | 'retry'>;
  /**
   * Playback position samples for the active video, as a share of the post's
   * video (0..1) and its length in ms. A feed teaser is measured against the
   * source (`sourceVideoProgress`).
   */
  onVideoProgress?: (progress: number, durationMs: number) => void;
  /**
   * The reel's: a grid tile's picture to draw under this media item's own copy while that loads
   * (`tilePictureStandIn` decides it, in the reel).
   */
  standIn?: TilePictureStandIn | null;
  /**
   * A grid tile's word about its post, at the frame's bottom left over a scrim of its own (a
   * creator page's view count): after a video's Play badge, which joins it in one row rather than
   * sit under it, and above the media dots when there are several. Feed mode only.
   */
  footerStart?: ReactNode;
  /**
   * Detail mode: drawn under the media in place of the plain thumbnail strip, and told which item
   * is in view and how to show another. A multi-creation post draws its creation rail here
   * (`CreationRail`), so the rail, the dots and the arrows move one index.
   */
  renderDetailFooter?: (state: {
    items: ShowcaseMediaItem[];
    activeIndex: number;
    selectIndex: (index: number) => void;
  }) => ReactNode;
}

const MEDIA_LOAD_TIMEOUT_MS = 15_000;
const HAVE_METADATA = 1;
/**
 * A clip that stopped this close to its end, in seconds, starts again from the
 * beginning when it comes back: put back there it would loop to the start at once.
 */
const RESUME_END_MARGIN_SECONDS = 0.5;

/**
 * Starts a clip. A feed player's clip with the feed's sound on that the browser
 * will not start with sound (nothing on the page has been pressed yet) starts
 * muted instead, and the feed's sound goes back to off, so the sound button
 * says what plays. `stillWanted` is asked first, since the refusal arrives
 * later: a clip whose start no longer stands by then is left as it is. Without
 * it a refusal leaves the clip paused, as browsers decline autoplay until the
 * page has been used.
 */
function playVideo(video: HTMLVideoElement, stillWanted: (() => boolean) | null = null) {
  const playResult = video.play();
  void playResult?.catch((error: unknown) => {
    if (!stillWanted || video.muted || (error as { name?: unknown } | null)?.name !== 'NotAllowedError') return;
    if (!stillWanted()) return;
    video.muted = true;
    setFeedSoundMuted(true);
    void video.play()?.catch(() => {});
  });
}

/**
 * A playback sample as a share of the post's own video. A feed may stream the
 * server's teaser, the first eight seconds of a long clip, and a loop of that is
 * not the video watched to its end: it is measured against the source's length,
 * and not at all when that is unknown. Anything else that plays is the clip.
 */
export function sourceVideoProgress({
  currentTime,
  streamDuration,
  teaser,
  sourceDurationSeconds,
}: {
  /** Seconds into what is playing. */
  currentTime: number;
  /** Length in seconds of what is playing. */
  streamDuration: number;
  /** What is playing is the teaser rather than the clip. */
  teaser: boolean;
  /** The post's video length in seconds, as the server recorded it. */
  sourceDurationSeconds: number | null | undefined;
}): { progress: number; durationMs: number } | null {
  if (!Number.isFinite(currentTime) || currentTime < 0) return null;
  const durationSeconds = teaser ? sourceDurationSeconds : streamDuration;
  if (typeof durationSeconds !== 'number' || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return null;
  }
  return {
    progress: Math.min(1, currentTime / durationSeconds),
    durationMs: durationSeconds * 1000,
  };
}

/**
 * The server's preview thumbhash (base64) as a data URL, drawn under the media
 * while it loads: the app draws the same blur in a pre-sized frame, the web
 * frame used to sit on black.
 */
function decodeThumbhash(hash: string | null | undefined): string | null {
  if (!hash || typeof atob !== 'function') return null;
  try {
    const binary = atob(hash);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return thumbHashToDataURL(bytes);
  } catch {
    return null;
  }
}

function clampIndex(index: number, itemCount: number) {
  return Math.min(Math.max(index, 0), Math.max(0, itemCount - 1));
}

/**
 * The picture the grid's tile drew for this media item, under the reel's own copy until that has
 * loaded (`tile-pictures.ts`). Copied from the tile's decoded element before the reel's first paint,
 * so the reel opens on the picture the reader pressed rather than on black, whatever the network
 * and the cache do; the reel's copy, drawn over it in the same contained box, takes its place.
 */
function TilePictureCanvas({ image }: { image: HTMLImageElement }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    try {
      const context = canvas.getContext('2d');
      if (!context) return;
      context.drawImage(image, 0, 0);
      canvas.dataset.drawn = 'true';
    } catch {
      // A picture that cannot be copied leaves the frame as it was, until the reel's copy loads.
    }
  }, [image]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-tile-picture-stand-in=""
      className="absolute inset-0 h-full w-full object-contain"
    />
  );
}

export default function ShowcaseMediaCarousel({
  mediaItems,
  title,
  initialIndex = 0,
  mode = 'feed',
  aspectRatio = null,
  fit,
  sizes,
  className = '',
  viewportClassName = '',
  allowFullscreen = false,
  autoPlayVideo,
  inlineControls = false,
  namesCreationInView = false,
  priority = false,
  priorityPoster = null,
  onOpen,
  onIndexChange,
  onMediaReady,
  onMediaError,
  onMediaRetry,
  onMediaUnavailable,
  onVideoProgress,
  standIn = null,
  footerStart = null,
  renderDetailFooter,
}: ShowcaseMediaCarouselProps) {
  const items = useMemo(
    () => mediaItems.slice().sort((left, right) => left.sortOrder - right.sortOrder),
    [mediaItems]
  );
  const [activeIndex, setActiveIndex] = useState(() => clampIndex(initialIndex, items.length));
  const [coverAspectRatio, setCoverAspectRatio] = useState<number | null>(() => {
    const cover = items[0];
    return cover?.width && cover?.height ? cover.width / cover.height : null;
  });
  const [isInViewport, setIsInViewport] = useState(mode !== 'feed');
  const [isNearViewport, setIsNearViewport] = useState(mode !== 'feed');
  const [isInteracting, setIsInteracting] = useState(false);
  // What the viewer last pressed on the feed player's clip: it holds until the
  // clip leaves the view or the slide changes, over what the feed asks for. A
  // play also ends when the feed opens a post over its cards (`feed-overlay.ts`):
  // the clip stops under the post, and once the post closes the feed's own pick
  // plays rather than whichever press came last. A pause outlasts the post.
  // The carousel's height while its frame is shown full screen (see the effect below).
  const [fullscreenHeight, setFullscreenHeight] = useState<number | null>(null);
  const [viewerPress, setViewerPress] = useState<{ intent: 'play' | 'pause'; overlays: number } | null>(null);
  const feedOverlays = useFeedOverlayCount(inlineControls && viewerPress?.intent === 'play');
  const viewerIntent = viewerPress && (viewerPress.intent === 'pause' || viewerPress.overlays === feedOverlays)
    ? viewerPress.intent
    : null;
  const setViewerIntent = (intent: 'play' | 'pause' | null) => {
    setViewerPress(intent ? { intent, overlays: readFeedOverlayCount() } : null);
  };
  const carouselRef = useRef<HTMLDivElement | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const activeVideoRef = useRef<HTMLVideoElement | null>(null);
  const attachVideo = useInlineMediaPlayback(activeVideoRef);
  // The feed player draws from the element itself, so it is kept as state, and
  // only where there is a player: no other frame re-renders for its element.
  const [activeVideoElement, setActiveVideoElement] = useState<HTMLVideoElement | null>(null);
  const tracksVideoElement = inlineControls && mode === 'feed';
  // The player's seeks go one at a time (`createSeekCoalescer`): a drag along
  // the bar asks for a new time every pointer move, and each seek started
  // before the last landed would cancel it, leaving the picture still.
  const seekCoalescerRef = useRef<SeekCoalescer | null>(null);
  const attachActiveVideo = useCallback((media: HTMLVideoElement | null) => {
    const detach = attachVideo(media);
    if (!tracksVideoElement) return detach;
    setActiveVideoElement(media);
    const coalescer = media ? createSeekCoalescer(media, { holdBeforeEnd: false }) : null;
    seekCoalescerRef.current = coalescer;
    return () => {
      detach?.();
      coalescer?.dispose();
      if (seekCoalescerRef.current === coalescer) seekCoalescerRef.current = null;
      setActiveVideoElement((current) => (current === media ? null : current));
    };
  }, [attachVideo, tracksVideoElement]);
  // Where each source stopped, by `activeSourceKey`: a feed detaches a clip that
  // leaves the view, and attaching it again starts the element over at 0.
  const resumePositionsRef = useRef<Map<string, number>>(new Map());
  // Only a frame with the player plays the feed's sound, so only it is drawn again when that changes.
  const feedSoundMuted = useFeedSoundMuted(tracksVideoElement);
  const lifecycleStatusRef = useRef<Map<string, 'ready' | 'error'>>(new Map());
  const [failedLoadKeys, setFailedLoadKeys] = useState<Set<string>>(new Set());
  // The failed loads whose retry waits on `onMediaUnavailable`'s answer, one
  // per slide, so a reader who swipes between failed slides sees none early.
  const [askingLoadKeys, setAskingLoadKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [loadAttempts, setLoadAttempts] = useState<Record<string, number>>({});
  const { prefersReducedMotion, saveData } = useMediaLoadingPreferences();
  const requestedAutoPlay = autoPlayVideo ?? mode !== 'feed';
  const canPlayMotion = !prefersReducedMotion && !saveData;
  const activeItem = items[activeIndex] ?? items[0] ?? null;
  // Every mode streams the small rendition when one exists — feed, detail and
  // reel alike. Detail and reel used to keep the source for full quality, which
  // the 2026-08 scaling audit measured as the bulk of all storage egress at
  // ~23 Mbps a stream. Downloads and remixes still read `url` directly.
  //
  // In a feed the server has already decided what may stream (the rendition, a
  // provably lean source, a long clip's teaser while it has no full-length copy
  // it can stream, or nothing): `feedStreamUrl` is that contract, and `url`
  // must never autoplay there. A page from before the field (undefined) keeps
  // the fallback chain; null means poster only.
  //
  // Under Save-Data, as under Reduce Motion, nothing starts by itself
  // (`canPlayMotion`), and a press, the viewer's own choice to spend the data,
  // plays what the server sends: the whole clip where there is one (owner,
  // 2026-12-15).
  //
  // Keying on the played URL matters: a rendition can appear mid-session, and
  // reusing the source key would leave the element's terminal error state
  // attached to what is now a different source.
  const activePlaybackUrl = activeItem
    ? (mode === 'feed' && activeItem.feedStreamUrl !== undefined
      ? activeItem.feedStreamUrl ?? ''
      : resolvePlaybackUrl({
        url: activeItem.url,
        renditionUrl: activeItem.renditionUrl ?? null,
      }))
    : '';
  // The server's teaser is the head of a long clip, not the clip: progress
  // through it is measured against the source (`sourceVideoProgress`).
  const activeTeaserUrl = activeItem?.teaserUrl ?? null;
  const playingTeaser = Boolean(activeTeaserUrl) && activePlaybackUrl === activeTeaserUrl;
  // Home's feed player, on a slide with something to stream: a poster-only clip
  // keeps the grid's Play badge, since its player would have nothing to play.
  const inlineVideo = inlineControls
    && mode === 'feed'
    && activeItem?.mediaKind === 'video'
    && !activeItem.sourceUnavailableAt
    && Boolean(activePlaybackUrl);
  // The grid's preview plays under the pointer; the player only shows its bar there.
  const hoverPlays = isInteracting && !inlineVideo;
  // A viewer's press plays even under reduced motion or Save-Data, which only
  // keep motion from starting by itself.
  const viewerPlays = inlineVideo && viewerIntent === 'play';
  const viewerPauses = inlineVideo && viewerIntent === 'pause';
  const autoPlays = canPlayMotion && !viewerPauses && (hoverPlays || (requestedAutoPlay && isInViewport));
  const shouldPlayVideo = Boolean(activePlaybackUrl) && (
    mode === 'feed'
      ? viewerPlays || autoPlays
      : canPlayMotion && requestedAutoPlay
  );
  // A clip the viewer paused keeps its source, so its frame stays and it can still be moved.
  const shouldAttachVideo = Boolean(activePlaybackUrl) && (
    mode !== 'feed' || viewerPlays || viewerPauses || autoPlays
  );
  const placeholderUrl = useMemo(
    () => (mode === 'reel' ? null : decodeThumbhash(activeItem?.previewThumbhash)),
    [activeItem?.previewThumbhash, mode],
  );
  const activeSourceKey = activeItem ? JSON.stringify([activeItem.id, activePlaybackUrl]) : '';
  const activeLoadAttempt = activeSourceKey ? loadAttempts[activeSourceKey] ?? 0 : 0;
  const activeLoadKey = activeItem
    ? JSON.stringify([activeItem.id, activePlaybackUrl, activeLoadAttempt])
    : '';
  const hasActiveMediaError = Boolean(activeLoadKey && failedLoadKeys.has(activeLoadKey));
  const showsRetry = hasActiveMediaError && !askingLoadKeys.has(activeLoadKey);
  const shouldActuallyPlayVideo = shouldPlayVideo && !hasActiveMediaError;

  const reportMediaReady = useCallback((mediaItem: ShowcaseMediaItem, loadKey: string) => {
    // An error is terminal for this exact source attempt. Retry creates a new
    // load key, so late canplay/playing events from the failed element cannot
    // dismiss the recovery UI or restart audio behind it.
    if (lifecycleStatusRef.current.has(loadKey)) {
      return;
    }

    lifecycleStatusRef.current.set(loadKey, 'ready');
    setFailedLoadKeys((currentKeys) => {
      if (!currentKeys.has(loadKey)) {
        return currentKeys;
      }

      const nextKeys = new Set(currentKeys);
      nextKeys.delete(loadKey);
      return nextKeys;
    });
    onMediaReady?.(mediaItem);
  }, [onMediaReady]);

  const reportActiveVideoReady = useCallback((video: HTMLVideoElement) => {
    if (!activeItem || activeItem.mediaKind !== 'video' || !activeLoadKey) {
      return;
    }

    // Audio can be playable even when the browser cannot decode a visual track.
    // Keep the recovery path active until the element proves it has video frames.
    if (video.videoWidth <= 0 || video.videoHeight <= 0) {
      return;
    }

    if (activeIndex === 0) {
      setCoverAspectRatio(video.videoWidth / video.videoHeight);
    }
    reportMediaReady(activeItem, activeLoadKey);
  }, [activeIndex, activeItem, activeLoadKey, reportMediaReady]);

  const reportActiveMediaError = useCallback(() => {
    if (!activeItem || !activeLoadKey || lifecycleStatusRef.current.get(activeLoadKey) === 'error') {
      return;
    }

    activeVideoRef.current?.pause();
    lifecycleStatusRef.current.set(activeLoadKey, 'error');
    setFailedLoadKeys((currentKeys) => {
      if (currentKeys.has(activeLoadKey)) {
        return currentKeys;
      }

      const nextKeys = new Set(currentKeys);
      nextKeys.add(activeLoadKey);
      return nextKeys;
    });
    onMediaError?.(activeItem);
    if (!onMediaUnavailable) return;
    const failedLoadKey = activeLoadKey;
    const offerRetry = () => setAskingLoadKeys((current) => {
      if (!current.has(failedLoadKey)) return current;
      const next = new Set(current);
      next.delete(failedLoadKey);
      return next;
    });
    setAskingLoadKeys((current) => new Set(current).add(failedLoadKey));
    onMediaUnavailable(activeItem).then((answer) => {
      // A removed card unmounts; its frame keeps the placeholder until then.
      if (answer !== 'removed') offerRetry();
    }, offerRetry);
  }, [activeItem, activeLoadKey, onMediaError, onMediaUnavailable]);

  const retryActiveMedia = useCallback(() => {
    if (!activeItem || !activeSourceKey || !activeLoadKey) {
      return;
    }

    lifecycleStatusRef.current.delete(activeLoadKey);
    setFailedLoadKeys((currentKeys) => {
      if (!currentKeys.has(activeLoadKey)) {
        return currentKeys;
      }

      const nextKeys = new Set(currentKeys);
      nextKeys.delete(activeLoadKey);
      return nextKeys;
    });
    setLoadAttempts((currentAttempts) => ({
      ...currentAttempts,
      [activeSourceKey]: (currentAttempts[activeSourceKey] ?? 0) + 1,
    }));
    onMediaRetry?.(activeItem);
  }, [activeItem, activeLoadKey, activeSourceKey, onMediaRetry]);

  // A feed tile holds the picture it draws for the reel opened from it (`tile-pictures.ts`).
  const tileMediaItemId = mode === 'feed' ? activeItem?.id ?? null : null;
  const heldTilePictureRef = useRef<{ mediaItemId: string; image: HTMLImageElement } | null>(null);
  const holdFeedTilePicture = useCallback((image: HTMLImageElement | null) => {
    const held = heldTilePictureRef.current;
    if (held) {
      releaseTilePicture(held.mediaItemId, held.image);
      heldTilePictureRef.current = null;
    }
    if (image && tileMediaItemId) {
      holdTilePicture(tileMediaItemId, image);
      heldTilePictureRef.current = { mediaItemId: tileMediaItemId, image };
    }
  }, [tileMediaItemId]);

  // The frame shown full screen leaves the page's flow, and the carousel would
  // fold to nothing in its place: the cards under it would move up, and what
  // measures the carousel, its own view observer and the feed choosing the clip
  // most in view, would find a box of no size, most often out of view, and stop
  // the very clip being watched. Its place keeps its height until full screen
  // is over: ended, or refused.
  useEffect(() => {
    if (fullscreenHeight === null) return;
    const release = () => {
      const shown = document.fullscreenElement;
      if (!shown || !carouselRef.current?.contains(shown)) setFullscreenHeight(null);
    };
    document.addEventListener('fullscreenchange', release);
    document.addEventListener('fullscreenerror', release);
    return () => {
      document.removeEventListener('fullscreenchange', release);
      document.removeEventListener('fullscreenerror', release);
    };
  }, [fullscreenHeight]);

  useEffect(() => {
    const carousel = carouselRef.current;
    if (mode !== 'feed' || !carousel || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        setIsInViewport(Boolean(entry?.isIntersecting && entry.intersectionRatio >= 0.45));
        // A viewer's play or pause holds until the clip has left the view.
        if (!entry?.isIntersecting) setViewerPress(null);
      },
      { threshold: [0, 0.45, 1] }
    );
    observer.observe(carousel);

    return () => {
      observer.disconnect();
    };
  }, [mode]);

  useEffect(() => {
    const carousel = carouselRef.current;
    if (mode !== 'feed' || !carousel || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => setIsNearViewport(Boolean(entry?.isIntersecting)),
      { rootMargin: '320px 0px', threshold: 0 }
    );
    observer.observe(carousel);
    return () => observer.disconnect();
  }, [mode]);

  useEffect(() => {
    const video = activeVideoRef.current;
    if (!video) {
      return;
    }

    let standing = true;
    if (shouldActuallyPlayVideo) {
      playVideo(video, inlineVideo ? () => standing : null);
    } else {
      video.pause();
    }

    return () => {
      standing = false;
      video.pause();
    };
  }, [activeIndex, activeLoadKey, inlineVideo, shouldActuallyPlayVideo, shouldAttachVideo]);

  // Leaving the tab pauses the clip that plays (`useInlineMediaPlayback`), and
  // nothing above changes as the viewer comes back: on Home's feed player that
  // clip plays again then, from where it stopped. Only that one, read as the
  // page goes, before the hook's own listener on the document pauses it (this
  // one listens on the window, in the capture phase). A clip another's start
  // had paused keeps the feed's wish to play it, and starting it too would have
  // its start pause the one that played; a clip in picture-in-picture plays on
  // in its window, where the viewer pauses or closes it (reviews of #1084 and
  // #1088, 2026-12-15).
  useEffect(() => {
    if (!inlineVideo || !shouldActuallyPlayVideo) return;
    let standing = true;
    let playedAsPageWent = false;
    const followPage = () => {
      const video = activeVideoRef.current;
      if (document.hidden) {
        playedAsPageWent = Boolean(video && !video.paused && document.pictureInPictureElement !== video);
        return;
      }
      const played = playedAsPageWent;
      playedAsPageWent = false;
      if (played && video?.paused) playVideo(video, () => standing);
    };
    window.addEventListener('visibilitychange', followPage, { capture: true });
    return () => {
      standing = false;
      window.removeEventListener('visibilitychange', followPage, { capture: true });
    };
  }, [inlineVideo, shouldActuallyPlayVideo]);

  useEffect(() => {
    if (!activeItem || activeItem.mediaKind !== 'video' || !shouldAttachVideo) {
      return;
    }

    const reconcileReadyState = () => {
      const video = activeVideoRef.current;
      if (
        video
        && video.readyState >= HAVE_METADATA
        && video.videoWidth > 0
        && video.videoHeight > 0
      ) {
        reportActiveVideoReady(video);
      }
    };

    // A cached video may already be ready before React observes loadedmetadata.
    // Reconcile after commit and once more on the next paint to close that race.
    reconcileReadyState();
    if (typeof window.requestAnimationFrame !== 'function') {
      return;
    }

    const frameId = window.requestAnimationFrame(reconcileReadyState);
    return () => window.cancelAnimationFrame(frameId);
  }, [activeItem, activeLoadKey, reportActiveVideoReady, shouldAttachVideo]);

  useEffect(() => {
    if (
      mode === 'feed'
      || !activeItem
      || activeItem.mediaKind !== 'video'
      || !shouldAttachVideo
      || hasActiveMediaError
    ) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      if (lifecycleStatusRef.current.get(activeLoadKey)) {
        return;
      }

      const video = activeVideoRef.current;
      if (
        video
        && video.readyState >= HAVE_METADATA
        && video.videoWidth > 0
        && video.videoHeight > 0
      ) {
        reportActiveVideoReady(video);
        return;
      }

      reportActiveMediaError();
    }, MEDIA_LOAD_TIMEOUT_MS);

    return () => window.clearTimeout(timeoutId);
  }, [
    activeItem,
    activeLoadKey,
    hasActiveMediaError,
    mode,
    reportActiveMediaError,
    reportActiveVideoReady,
    shouldAttachVideo,
  ]);

  const selectIndex = (nextIndex: number) => {
    const clamped = clampIndex(nextIndex, items.length);
    if (clamped === activeIndex) {
      return;
    }

    setActiveIndex(clamped);
    setViewerPress(null);
    onIndexChange?.(clamped);
  };

  const openFullscreen = () => {
    const carousel = carouselRef.current;
    const mediaViewport = carousel?.querySelector<HTMLElement>('[data-showcase-media-viewport]');

    if (!carousel || !mediaViewport?.requestFullscreen) {
      window.open(activeItem?.url ?? '', '_blank', 'noopener,noreferrer');
      return;
    }

    setFullscreenHeight(carousel.getBoundingClientRect().height);
    void mediaViewport.requestFullscreen().catch(() => {
      setFullscreenHeight(null);
      window.open(activeItem?.url ?? '', '_blank', 'noopener,noreferrer');
    });
  };

  const toggleInlinePlayback = () => {
    const video = activeVideoRef.current;
    if (video && !video.paused) {
      setViewerIntent('pause');
      video.pause();
      return;
    }
    setViewerIntent('play');
    // A clip another clip's start paused keeps its source and the feed's wish
    // to play it, so nothing would restart it: it starts here, in the press,
    // which also lets it play with sound. A clip without its source starts
    // once the press has attached it (the play effect above).
    if (video && shouldAttachVideo) playVideo(video, () => video.isConnected && video.hasAttribute('src'));
  };

  const seekInlineVideo = (seconds: number) => {
    if (!activeSourceKey) return;
    const target = Math.max(0, seconds);
    resumePositionsRef.current.set(activeSourceKey, target);
    if (!shouldAttachVideo) {
      // Nothing is loaded to move yet: the clip starts there.
      setViewerIntent('play');
      return;
    }
    // An element without its metadata cannot move yet; it is put there once it
    // has it (`restoreStopPosition`).
    const video = activeVideoRef.current;
    if (!video || video.readyState < HAVE_METADATA) return;
    if (seekCoalescerRef.current) seekCoalescerRef.current.request(target);
    else video.currentTime = target;
  };

  const toggleFeedSound = () => {
    const muted = !isFeedSoundMuted();
    // Set on the element in the press itself, where the browser counts it as the viewer's.
    const video = activeVideoRef.current;
    if (video) video.muted = muted;
    setFeedSoundMuted(muted);
  };

  // Puts a returning clip back where it stopped, once the element can move:
  // Home's player only. Explore's tiles and a profile's start from the top.
  const restoreStopPosition = (video: HTMLVideoElement) => {
    if (!inlineVideo || !activeSourceKey) return;
    const positions = resumePositionsRef.current;
    const stoppedAt = positions.get(activeSourceKey);
    if (stoppedAt === undefined) return;
    if (Number.isFinite(video.duration) && stoppedAt >= video.duration - RESUME_END_MARGIN_SECONDS) {
      positions.delete(activeSourceKey);
      return;
    }
    if (stoppedAt > 0) video.currentTime = stoppedAt;
  };

  const openFromFrame = (target: Element) => {
    // A frame shown full screen covers the page the post would open over: a
    // press on it plays or pauses the clip, as a player's does.
    if (inlineVideo && target.closest('[data-showcase-media-viewport]') === document.fullscreenElement) {
      toggleInlinePlayback();
      return;
    }
    onOpen?.(activeIndex);
  };

  if (items.length === 0) {
    return null;
  }

  // The empty state above guarantees an active item for the render below.
  const renderedActiveItem = activeItem ?? items[0];
  const isDetail = mode === 'detail';
  const isReel = mode === 'reel';
  const showControls = isDetail || isReel;
  const frameAspectRatio = aspectRatio === 'auto'
    ? coverAspectRatio ?? '4 / 5'
    : aspectRatio ?? (mode === 'feed' ? '4 / 5' : coverAspectRatio ?? '16 / 10');
  // Published as a custom property so a height-capped frame can also cap its
  // width: without it a tall portrait keeps full width and pillarboxes.
  const numericFrameRatio = typeof frameAspectRatio === 'number' ? frameAspectRatio : null;
  const frameFit = fit ?? (mode === 'feed' ? 'cover' : 'contain');
  const previewUrl = renderedActiveItem.previewUrl ?? null;
  const posterUrl = priorityPoster?.mediaId === renderedActiveItem.id
    ? priorityPoster.dataUrl
    : previewUrl
      ? buildOptimizedPreviewImageUrl(previewUrl)
      : null;
  const shouldLoadPoster = mode !== 'feed'
    || priority
    || isNearViewport
    || isInViewport
    || isInteracting;
  // The tile's picture the reel hands down, for the media item drawn here only.
  const tileStandIn = isReel && standIn?.mediaItemId === renderedActiveItem.id ? standIn.image : null;
  const hasFooter = mode === 'feed' && footerStart !== null && footerStart !== undefined && footerStart !== false;
  // A grid's clip is marked as one: at the frame's bottom left, or first in the tile's footer row.
  const playBadge = (
    <span className="pointer-events-none inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/10 bg-black/65 text-white backdrop-blur-md">
      <Play className="h-4 w-4 fill-current" />
    </span>
  );

  return (
    <div ref={carouselRef} className={className} style={fullscreenHeight === null ? undefined : { minHeight: fullscreenHeight }}>
      <div
        data-showcase-media-viewport
        className={`group/carousel relative overflow-hidden bg-black ${isDetail ? 'rounded-ui-xl' : ''} ${isReel ? 'h-full' : ''} ${onOpen ? 'cursor-pointer' : ''} ${viewportClassName}`}
        style={isReel ? undefined : {
          aspectRatio: frameAspectRatio,
          ...(numericFrameRatio ? { '--media-ratio': numericFrameRatio } as React.CSSProperties : {}),
          ...(placeholderUrl ? { backgroundImage: `url(${placeholderUrl})`, backgroundSize: 'cover', backgroundPosition: 'center' } : {}),
        }}
        onClick={(event) => {
          // `Element`: a click on a button's icon lands on an <svg> or a <path>,
          // which are not HTMLElements (the retry icon opened the media too).
          // The feed player's bar is no click on the media either, gaps and all.
          if (
            !onOpen
            || event.target instanceof Element
            && event.target.closest('button, video[controls], [data-inline-video-controls]')
          ) {
            return;
          }

          openFromFrame(event.currentTarget);
        }}
        onTouchStart={(event) => {
          const touch = event.touches[0];
          touchStartRef.current = touch ? { x: touch.clientX, y: touch.clientY } : null;
        }}
        onTouchEnd={(event) => {
          const start = touchStartRef.current;
          const touch = event.changedTouches[0];
          touchStartRef.current = null;
          if (!start || !touch || items.length < 2) {
            return;
          }

          const deltaX = touch.clientX - start.x;
          const deltaY = touch.clientY - start.y;
          if (Math.abs(deltaX) < 42 || Math.abs(deltaX) <= Math.abs(deltaY)) {
            return;
          }

          selectIndex(activeIndex + (deltaX < 0 ? 1 : -1));
        }}
        onMouseEnter={() => {
          if (mode === 'feed') {
            setIsInteracting(true);
          }
        }}
        onMouseLeave={() => {
          if (mode === 'feed') {
            setIsInteracting(false);
          }
        }}
        onFocusCapture={() => {
          if (mode === 'feed') {
            setIsInteracting(true);
          }
        }}
        onBlurCapture={(event) => {
          if (mode === 'feed' && !event.currentTarget.contains(event.relatedTarget)) {
            setIsInteracting(false);
          }
        }}
      >
        <div className="absolute inset-0 z-[1] h-full w-full">
          {renderedActiveItem.sourceUnavailableAt ? (
            // The only source is gone: no element, no error overlay, no retry.
            <UnavailableMediaNote className="h-full w-full" />
          ) : renderedActiveItem.mediaKind === 'video' ? (
            <>
              <video
                ref={attachActiveVideo}
                key={activeLoadKey}
                src={shouldAttachVideo ? activePlaybackUrl : undefined}
                poster={shouldLoadPoster ? posterUrl ?? undefined : undefined}
                // The feed player plays the feed's sound choice (`feed-sound.ts`);
                // any other frame without controls is a preview, always muted.
                muted={inlineVideo ? feedSoundMuted || hasActiveMediaError : !showControls || hasActiveMediaError}
                controls={showControls && !hasActiveMediaError}
                // A clip the viewer started is theirs: when another clip's start
                // pauses it, the hand-back (`useInlineMediaPlayback`) passes it by.
                autoPlay={shouldActuallyPlayVideo && !viewerPlays}
                loop
                playsInline
                aria-label={title}
                aria-hidden={hasActiveMediaError || undefined}
                tabIndex={hasActiveMediaError ? -1 : undefined}
                preload={mode === 'feed' ? 'none' : 'metadata'}
                onLoadedMetadata={(event) => {
                  restoreStopPosition(event.currentTarget);
                  reportActiveVideoReady(event.currentTarget);
                }}
                onLoadedData={(event) => reportActiveVideoReady(event.currentTarget)}
                onCanPlay={(event) => reportActiveVideoReady(event.currentTarget)}
                onPlaying={(event) => reportActiveVideoReady(event.currentTarget)}
                onTimeUpdate={(event) => {
                  const media = event.currentTarget;
                  // Only an element with its metadata is somewhere: one whose
                  // source was just attached again reads 0 until then.
                  if (inlineVideo && activeSourceKey && media.readyState >= HAVE_METADATA) {
                    resumePositionsRef.current.set(activeSourceKey, media.currentTime);
                  }
                  if (!onVideoProgress) return;
                  const sample = sourceVideoProgress({
                    currentTime: media.currentTime,
                    streamDuration: media.duration,
                    teaser: playingTeaser,
                    sourceDurationSeconds: renderedActiveItem.durationSeconds,
                  });
                  if (sample) onVideoProgress(sample.progress, sample.durationMs);
                }}
                onError={reportActiveMediaError}
                className={`h-full w-full ${frameFit === 'cover' ? 'object-cover' : 'object-contain'}`}
              />
              {!showControls && !hasFooter && !inlineVideo ? (
                <span className="pointer-events-none absolute bottom-3 left-3 flex">{playBadge}</span>
              ) : null}
            </>
          ) : mode === 'feed' ? (
            <OptimizedPreviewImage
              key={activeLoadKey}
              previewSrc={posterUrl ?? renderedActiveItem.url}
              fallbackSrc={renderedActiveItem.url}
              alt={title}
              sizes={sizes ?? '(min-width: 1280px) 25vw, (min-width: 768px) 33vw, (min-width: 640px) 50vw, 100vw'}
              priority={priority}
              imageRef={holdFeedTilePicture}
              onLoad={(event) => {
                // Only the cover defines the frame, and only when the server did
                // not already record dimensions.
                const image = event.currentTarget;
                if (activeIndex === 0 && image.naturalWidth && image.naturalHeight) {
                  setCoverAspectRatio(image.naturalWidth / image.naturalHeight);
                }
                reportMediaReady(renderedActiveItem, activeLoadKey);
              }}
              // Only a feed that asks why (`onMediaUnavailable`) hears of a
              // failure; anywhere else the frame keeps its placeholder.
              onError={onMediaUnavailable ? reportActiveMediaError : undefined}
              className={frameFit === 'cover' ? 'object-cover' : 'object-contain'}
            />
          ) : (
            // Detail and reel used to render the source through a raw <img>,
            // shipping the uploaded original at full resolution whatever the
            // frame measured, and then ran it through the optimizer. The 1440px
            // display rendition is the frame's own size (the app's slide since it
            // existed): it is read straight from storage, and the source stays
            // the fallback when there is none or it fails to load.
            <>
              {tileStandIn ? <TilePictureCanvas key={`tile:${activeLoadKey}`} image={tileStandIn} /> : null}
              <OptimizedPreviewImage
                key={activeLoadKey}
                previewSrc={renderedActiveItem.displayUrl || renderedActiveItem.url}
                fallbackSrc={renderedActiveItem.url}
                alt={title}
                sizes={sizes ?? '(min-width: 1280px) 60vw, 100vw'}
                // The reel draws one picture, the one in view: asked for at once.
                loading={isDetail || isReel ? 'eager' : 'lazy'}
                // A cached image can finish before React attaches `onLoad`, which
                // would strand the frame on its fallback ratio and letterbox the
                // media in black. `complete` is the only signal for that case.
                imageRef={(image) => {
                  if (!image?.complete || activeIndex !== 0) return;
                  if (image.naturalWidth && image.naturalHeight) {
                    setCoverAspectRatio(image.naturalWidth / image.naturalHeight);
                  }
                }}
                onLoad={(event) => {
                  if (activeIndex === 0 && event.currentTarget.naturalWidth && event.currentTarget.naturalHeight) {
                    setCoverAspectRatio(event.currentTarget.naturalWidth / event.currentTarget.naturalHeight);
                  }
                  reportMediaReady(renderedActiveItem, activeLoadKey);
                }}
                onError={reportActiveMediaError}
                className="object-contain"
              />
            </>
          )}
        </div>

        {showsRetry ? (
          <div
            role="status"
            aria-live="polite"
            className="absolute inset-0 z-[6] flex items-center justify-center bg-black/90 px-6 text-center"
          >
            <div className="max-w-sm">
              <CircleAlert className="mx-auto h-7 w-7 text-amber-300" aria-hidden="true" />
              <p className="mt-3 text-sm font-semibold text-white">
                {renderedActiveItem.mediaKind === 'video' ? 'Video couldn\u2019t be loaded' : 'Image couldn\u2019t be loaded'}
              </p>
              <p className="mt-1 text-xs leading-5 text-zinc-400">Check your connection, then try again.</p>
              <button
                type="button"
                onClick={retryActiveMedia}
                aria-label={renderedActiveItem.mediaKind === 'video' ? 'Retry video' : 'Retry image'}
                className="ui-focus-ring mx-auto mt-4 inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-white/15 bg-white/10 px-4 text-sm font-semibold text-white transition hover:bg-white/15"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                Try again
              </button>
            </div>
          </div>
        ) : null}

        {onOpen ? (
          <button
            type="button"
            onClick={(event) => openFromFrame(event.currentTarget)}
            className="absolute inset-0 z-[2] h-full w-full"
            aria-label={title}
          />
        ) : null}

        {inlineVideo && !hasActiveMediaError ? (
          <InlineVideoControls
            video={activeVideoElement}
            revealed={isInteracting}
            active={shouldAttachVideo}
            teaser={playingTeaser}
            durationSeconds={renderedActiveItem.durationSeconds}
            aboveDots={items.length > 1}
            onTogglePlay={toggleInlinePlayback}
            onSeek={seekInlineVideo}
            seekTarget={() => seekCoalescerRef.current?.latest() ?? null}
            onToggleSound={toggleFeedSound}
            onFullscreen={openFullscreen}
            renderSeekHover={(hover) => (
              // A picture of the clip at the point under the pointer, with its
              // time: the stream that plays, seeked by an element of its own.
              <SeekPreview
                src={activePlaybackUrl}
                time={hover.time}
                x={hover.x}
                trackWidth={hover.trackWidth}
                label={hover.label}
                posterUrl={posterUrl}
              />
            )}
          />
        ) : null}

        {hasFooter ? (
          <>
            {/* Its own scrim, so the words read on a white picture; taller over the media dots. */}
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-x-0 bottom-0 z-[3] bg-gradient-to-t from-black/70 via-black/25 to-transparent ${
                items.length > 1 ? 'h-24' : 'h-16'
              }`}
            />
            <div
              data-media-footer-start
              className={`pointer-events-none absolute left-3 z-[5] flex max-w-[calc(100%-1.5rem)] items-center gap-2 ${
                items.length > 1 ? 'bottom-12' : 'bottom-3'
              }`}
            >
              {renderedActiveItem.mediaKind === 'video' && !renderedActiveItem.sourceUnavailableAt && !inlineVideo ? playBadge : null}
              {footerStart}
            </div>
          </>
        ) : null}

        {items.length > 1 || allowFullscreen || namesCreationInView ? (
          <div className="absolute right-3 top-3 z-[5] flex items-center gap-2">
            {namesCreationInView ? <ProjectChip mediaItems={items} /> : null}
            {items.length > 1 && (isReel || namesCreationInView) && renderedActiveItem.creation ? (
              // A post of several creations names the one in view where a gallery counts its
              // place: its model, then "2/3". The post page's rail names it instead, and a grid
              // tile has no room for a name.
              <div role="status" aria-live="polite" className="pointer-events-none flex min-w-0 max-w-xs">
                <CreationChip
                  key={renderedActiveItem.creation.generationId}
                  creation={renderedActiveItem.creation}
                  index={activeIndex}
                  total={items.length}
                />
              </div>
            ) : items.length > 1 ? (
              <div
                role="status"
                aria-live="polite"
                aria-label={`Media ${activeIndex + 1} of ${items.length}`}
                className="pointer-events-none inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/65 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-md"
              >
                <Images className="h-3.5 w-3.5" />
                {activeIndex + 1}/{items.length}
              </div>
            ) : null}
            {allowFullscreen ? (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  openFullscreen();
                }}
                aria-label="Open media full screen"
                className="ui-focus-ring inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/10 bg-black/65 text-white backdrop-blur-md transition hover:bg-black/85"
              >
                <Maximize2 size={16} className="h-4 w-4 shrink-0" />
              </button>
            ) : null}
          </div>
        ) : null}

        {items.length > 1 ? (
          <>
            <button
              type="button"
              // Marked so a surrounding dialog can bind arrow keys to the
              // carousel without owning its index (see FeedMediaLightbox).
              data-carousel-prev="true"
              onClick={(event) => {
                event.stopPropagation();
                selectIndex(activeIndex - 1);
              }}
              disabled={activeIndex === 0}
              aria-label="Previous media"
              className="ui-focus-ring absolute left-3 top-1/2 z-[4] hidden h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-black/65 text-white backdrop-blur-md transition hover:bg-black/85 disabled:opacity-25 group-hover/carousel:flex sm:flex"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button
              type="button"
              data-carousel-next="true"
              onClick={(event) => {
                event.stopPropagation();
                selectIndex(activeIndex + 1);
              }}
              disabled={activeIndex === items.length - 1}
              aria-label="Next media"
              className="ui-focus-ring absolute right-3 top-1/2 z-[4] hidden h-12 w-12 -translate-y-1/2 items-center justify-center rounded-full border border-white/10 bg-black/65 text-white backdrop-blur-md transition hover:bg-black/85 disabled:opacity-25 group-hover/carousel:flex sm:flex"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
            <div role="group" className="absolute inset-x-0 bottom-0 z-[4] flex justify-center gap-0.5" aria-label="Choose media">
              {items.map((item, index) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    selectIndex(index);
                  }}
                  aria-label={`Show media ${index + 1}`}
                  aria-pressed={index === activeIndex}
                  className="ui-focus-ring group flex h-12 min-w-8 items-center justify-center rounded-full"
                >
                  <span
                    aria-hidden
                    className={`h-1.5 rounded-full transition ${
                      index === activeIndex ? 'w-5 bg-white' : 'w-1.5 bg-white/45 group-hover:bg-white/70'
                    }`}
                  />
                </button>
              ))}
            </div>
          </>
        ) : null}
      </div>

      {isDetail && renderDetailFooter ? renderDetailFooter({ items, activeIndex, selectIndex }) : null}
      {isDetail && !renderDetailFooter && items.length > 1 ? (
        <div className="mt-3 flex gap-2 overflow-x-auto pb-1" aria-label="Media thumbnails">
          {items.map((item, index) => (
            <button
              key={item.id}
              type="button"
              onClick={() => selectIndex(index)}
              aria-label={`Show media ${index + 1}`}
              className={`relative h-20 w-16 shrink-0 overflow-hidden rounded-xl border bg-black ${
                index === activeIndex ? 'border-emerald-300/70' : 'border-white/10'
              }`}
            >
              {item.mediaKind === 'video' ? (
                item.previewUrl ? (
                  <OptimizedPreviewImage
                    previewSrc={item.previewUrl}
                    alt=""
                    sizes="64px"
                    className="object-cover"
                  />
                ) : (
                  <span className="flex h-full w-full items-center justify-center text-white/70">
                    <Play className="h-5 w-5 fill-current" />
                  </span>
                )
              ) : (
                <OptimizedPreviewImage
                  previewSrc={item.previewUrl ?? item.url}
                  fallbackSrc={item.url}
                  alt=""
                  sizes="64px"
                  className="object-cover"
                />
              )}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
