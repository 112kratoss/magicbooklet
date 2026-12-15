'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { Maximize2, Minimize2, Pause, Play, Volume2, VolumeX } from 'lucide-react';

import { useFeedSoundMuted } from '@/components/inline-video/feed-sound';
import { formatMediaTime } from '@/components/inline-video/media-time';
import { useMediaQuery } from '@/lib/use-media-query';

const HAVE_METADATA = 1;
/** How far an arrow key moves the clip, in seconds. */
const SEEK_STEP_SECONDS = 5;

/** Where the pointer is over the seek bar, for what is drawn above it there. */
export interface SeekHover {
  /** Seconds into the clip under the pointer. */
  time: number;
  /** The pointer's distance from the track's left edge, in px. */
  x: number;
  /** The track's width, in px. */
  trackWidth: number;
  /** `time` as the bar writes it, e.g. 0:06. */
  label: string;
}

interface MediaSnapshot {
  paused: boolean;
  currentTime: number;
  duration: number;
}

const IDLE_MEDIA: MediaSnapshot = { paused: true, currentTime: 0, duration: Number.NaN };
const MEDIA_EVENTS = [
  'play',
  'pause',
  'timeupdate',
  'durationchange',
  'loadedmetadata',
  'seeking',
  'seeked',
  'emptied',
  'ended',
] as const;
/**
 * What each element last read as, so React is handed the same object until an
 * event changes it: an element's own `currentTime` moves between events while
 * it plays.
 */
const mediaSnapshots = new WeakMap<HTMLMediaElement, MediaSnapshot>();

function readMediaSnapshot(media: HTMLMediaElement): MediaSnapshot {
  const previous = mediaSnapshots.get(media);
  // A source attached again starts at 0 with no length until its metadata is
  // back, when the carousel returns it to where it stopped: the bar keeps that
  // place meanwhile rather than flashing 0:00.
  const reloading = previous !== undefined && media.readyState < HAVE_METADATA;
  const next: MediaSnapshot = {
    paused: media.paused,
    currentTime: reloading ? previous.currentTime : media.currentTime,
    duration: reloading ? previous.duration : media.duration,
  };
  if (
    previous
    && previous.paused === next.paused
    && previous.currentTime === next.currentTime
    && Object.is(previous.duration, next.duration)
  ) {
    return previous;
  }
  mediaSnapshots.set(media, next);
  return next;
}

/** The element's play state, position and length, drawn again on its media events. */
function useMediaSnapshot(media: HTMLVideoElement | null): MediaSnapshot {
  const subscribe = useCallback((onStoreChange: () => void) => {
    if (!media) return () => {};
    const refresh = () => {
      const previous = mediaSnapshots.get(media);
      if (readMediaSnapshot(media) !== previous) onStoreChange();
    };
    for (const type of MEDIA_EVENTS) media.addEventListener(type, refresh);
    // Whatever changed between the first read and this subscription.
    refresh();
    return () => {
      for (const type of MEDIA_EVENTS) media.removeEventListener(type, refresh);
    };
  }, [media]);
  const getSnapshot = useCallback(
    () => (media ? mediaSnapshots.get(media) ?? readMediaSnapshot(media) : IDLE_MEDIA),
    [media],
  );
  return useSyncExternalStore(subscribe, getSnapshot, () => IDLE_MEDIA);
}

function subscribeFullscreen(onChange: () => void) {
  document.addEventListener('fullscreenchange', onChange);
  return () => document.removeEventListener('fullscreenchange', onChange);
}

function readFullscreenElement(): Element | null {
  return document.fullscreenElement ?? null;
}

const BAR_BUTTON_CLASS = 'ui-focus-ring inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white transition duration-200 hover:bg-white/15';

interface InlineVideoControlsProps {
  /** The clip's element, or null while none is mounted. */
  video: HTMLVideoElement | null;
  /**
   * The clip has its source: the feed's pick, or a clip the viewer played or
   * paused. Only then is the sound button drawn (and while it has focus): the
   * sound is one choice for the whole feed, and a button on every still card
   * would set it from clips nobody is watching.
   */
  active: boolean;
  /** The pointer is over the frame, or focus is inside it: the bar shows. */
  revealed: boolean;
  /**
   * What plays is the server's teaser, the head of a longer clip, not the clip:
   * no seek bar, no time, and no sound button, as a teaser has no sound.
   */
  teaser: boolean;
  /** The clip's length as the server recorded it, until the element reads its own. */
  durationSeconds: number | null;
  /** The frame draws its media dots along the bottom: the bar sits above them. */
  aboveDots: boolean;
  onTogglePlay: () => void;
  /** Moves the clip to a time in seconds, within its length. */
  onSeek: (seconds: number) => void;
  /**
   * Where the clip is being sent while its seeks wait their turn, or null: an
   * arrow key steps from there, so presses faster than the seeks land add up.
   */
  seekTarget?: () => number | null;
  onToggleSound: () => void;
  onFullscreen: () => void;
  /** Draws what shows above the seek bar at the pointer, inside the track's positioned box. */
  renderSeekHover: (hover: SeekHover) => ReactNode;
}

/**
 * Home's feed player: play or pause, a seek bar, the time, full screen and
 * sound, along the frame's bottom over a scrim of its own. It shows while the
 * pointer is over the frame or focus is inside it, and fades (not under reduced
 * motion, which stills every transition). The sound button stays when it hides.
 * The carousel owns what each control does; this draws them and says what the
 * clip is doing.
 */
export default function InlineVideoControls({
  video,
  active,
  revealed,
  teaser,
  durationSeconds,
  aboveDots,
  onTogglePlay,
  onSeek,
  seekTarget,
  onToggleSound,
  onFullscreen,
  renderSeekHover,
}: InlineVideoControlsProps) {
  // Without hover (a phone, a tablet) nothing would show the bar or hide it
  // again: the sound button alone stays, and a tap on the frame opens the post.
  const canHover = useMediaQuery('(hover: hover)');
  const muted = useFeedSoundMuted();
  const media = useMediaSnapshot(video);
  const fullscreenElement = useSyncExternalStore(subscribeFullscreen, readFullscreenElement, () => null);
  const [controls, setControls] = useState<HTMLDivElement | null>(null);
  const [hover, setHover] = useState<{ time: number; x: number } | null>(null);
  const [trackWidth, setTrackWidth] = useState(0);
  const [dragTime, setDragTime] = useState<number | null>(null);
  // Keyboard focus on the sound button keeps the button: removed under it,
  // focus would fall back to the page. A click or a tap focuses it too, in
  // Chrome, but that keeps nothing: left on a still card, the button would set
  // the sound of whichever clip plays now.
  const [soundFocused, setSoundFocused] = useState(false);
  const fillRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);

  const shown = canHover && revealed;
  const duration = Number.isFinite(media.duration) && media.duration > 0
    ? media.duration
    : durationSeconds !== null && durationSeconds > 0
      ? durationSeconds
      : 0;
  // A teaser is not the clip, and a length nobody knows yet gives the bar no scale.
  const seekable = canHover && !teaser && duration > 0;
  // Where a seek still landing, or waiting its turn, sends the clip: the bar does not jump back meanwhile.
  const currentTime = Math.min(Math.max(dragTime ?? seekTarget?.() ?? media.currentTime, 0), duration);
  const progress = duration > 0 ? (currentTime / duration) * 100 : 0;
  const playing = !media.paused;
  const isFullscreen = Boolean(controls && fullscreenElement?.contains(controls));
  const scrubbing = hover !== null || dragTime !== null;
  const visibility = shown ? 'opacity-100' : 'opacity-0';
  const following = shown && seekable && playing && dragTime === null;

  // The element's time events come about four times a second, a visible step
  // along a wide bar: while the bar shows a playing clip, its fill follows
  // every frame, written straight to the two elements rather than re-rendered.
  useEffect(() => {
    if (!following || !video || typeof window.requestAnimationFrame !== 'function') return;
    let frame = 0;
    const follow = () => {
      // A source attached again reads 0 until its metadata is back (`readMediaSnapshot`).
      if (video.readyState >= HAVE_METADATA) {
        const time = seekTarget?.() ?? video.currentTime;
        const share = `${Math.min(1, Math.max(0, time / duration)) * 100}%`;
        if (fillRef.current) fillRef.current.style.width = share;
        if (thumbRef.current) thumbRef.current.style.left = share;
      }
      frame = window.requestAnimationFrame(follow);
    };
    frame = window.requestAnimationFrame(follow);
    return () => window.cancelAnimationFrame(frame);
  }, [duration, following, seekTarget, video]);

  const pointAt = (track: HTMLElement, clientX: number) => {
    const rect = track.getBoundingClientRect();
    const x = Math.min(Math.max(clientX - rect.left, 0), rect.width);
    return { x, width: rect.width, time: rect.width > 0 ? (x / rect.width) * duration : 0 };
  };

  const showHover = (point: { x: number; width: number; time: number }) => {
    setHover({ time: point.time, x: point.x });
    setTrackWidth(point.width);
  };

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const point = pointAt(event.currentTarget, event.clientX);
    // Captured, so a drag that strays off the thin track keeps seeking.
    event.currentTarget.setPointerCapture?.(event.pointerId);
    showHover(point);
    setDragTime(point.time);
    onSeek(point.time);
  };

  const followPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const point = pointAt(event.currentTarget, event.clientX);
    showHover(point);
    if (dragTime === null) return;
    setDragTime(point.time);
    onSeek(point.time);
  };

  const endDrag = () => setDragTime(null);

  const seekByKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    // Where the clip is going, else where it is: a held key repeats faster than its seeks land.
    const now = seekTarget?.() ?? (video && video.readyState >= HAVE_METADATA ? video.currentTime : currentTime);
    let target: number;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        target = now + SEEK_STEP_SECONDS;
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        target = now - SEEK_STEP_SECONDS;
        break;
      case 'Home':
        target = 0;
        break;
      case 'End':
        target = duration;
        break;
      default:
        return;
    }
    // The keys move the clip, not the page.
    event.preventDefault();
    event.stopPropagation();
    onSeek(Math.min(Math.max(target, 0), duration));
  };

  return (
    <>
      {canHover ? (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-0 bottom-0 z-[3] bg-gradient-to-t from-black/70 via-black/25 to-transparent transition-opacity duration-200 ${
            aboveDots ? 'h-32' : 'h-24'
          } ${visibility}`}
        />
      ) : null}
      <div
        ref={setControls}
        // The frame opens the post on a click anywhere else; the bar is never that click.
        data-inline-video-controls=""
        // Nor is it a swipe to the next media item.
        onTouchStart={(event) => event.stopPropagation()}
        className={`absolute inset-x-0 z-[5] flex flex-col gap-1 px-3 pb-3 ${aboveDots ? 'bottom-12' : 'bottom-0'} ${
          shown ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
      >
        {seekable ? (
          <div
            role="slider"
            tabIndex={0}
            aria-label="Seek"
            aria-valuemin={0}
            aria-valuemax={Math.floor(duration)}
            aria-valuenow={Math.floor(currentTime)}
            aria-valuetext={`${formatMediaTime(currentTime)} of ${formatMediaTime(duration)}`}
            onPointerDown={startDrag}
            onPointerMove={followPointer}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
            onPointerLeave={() => setHover(null)}
            onKeyDown={seekByKey}
            onClick={(event) => event.stopPropagation()}
            className={`ui-focus-ring relative flex h-4 w-full cursor-pointer touch-none items-center rounded-full transition-opacity duration-200 ${visibility}`}
          >
            <div className={`relative w-full rounded-full bg-white/20 transition-all duration-150 ${scrubbing ? 'h-1.5' : 'h-1'}`}>
              <div ref={fillRef} className="absolute inset-y-0 left-0 rounded-full bg-white" style={{ width: `${progress}%` }} />
              <div
                ref={thumbRef}
                className={`absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white transition-opacity duration-150 ${
                  scrubbing ? 'opacity-100' : 'opacity-0'
                }`}
                style={{ left: `${progress}%` }}
              />
            </div>
            {hover ? renderSeekHover({ ...hover, trackWidth, label: formatMediaTime(hover.time) }) : null}
          </div>
        ) : null}
        <div className="flex items-center gap-1">
          {canHover ? (
            <>
              <button
                type="button"
                aria-label={playing ? 'Pause' : 'Play'}
                onClick={(event) => {
                  event.stopPropagation();
                  onTogglePlay();
                }}
                className={`${BAR_BUTTON_CLASS} ${visibility}`}
              >
                {playing ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 fill-current" />}
              </button>
              {seekable ? (
                <span className={`text-xs font-medium tabular-nums text-white transition-opacity duration-200 ${visibility}`}>
                  {`${formatMediaTime(currentTime)} / ${formatMediaTime(duration)}`}
                </span>
              ) : null}
            </>
          ) : null}
          <div className="ml-auto flex items-center gap-1">
            {canHover ? (
              <button
                type="button"
                aria-label={isFullscreen ? 'Exit full screen' : 'Full screen'}
                onClick={(event) => {
                  event.stopPropagation();
                  if (isFullscreen) {
                    void document.exitFullscreen?.().catch(() => {});
                    return;
                  }
                  onFullscreen();
                }}
                className={`${BAR_BUTTON_CLASS} ${visibility}`}
              >
                {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
            ) : null}
            {/* A teaser is cut without its audio track: a sound button there would turn on nothing. */}
            {!teaser && (active || soundFocused) ? (
              <button
                type="button"
                aria-label={muted ? 'Unmute' : 'Mute'}
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleSound();
                }}
                onFocus={(event) => setSoundFocused(event.currentTarget.matches(':focus-visible'))}
                onBlur={() => setSoundFocused(false)}
                // Alone over the picture it carries a backdrop of its own; in the bar it sits on the scrim.
                className={`ui-focus-ring pointer-events-auto inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-white transition duration-200 ${
                  shown
                    ? 'border-transparent bg-transparent hover:bg-white/15'
                    : 'border-white/10 bg-black/65 backdrop-blur-md hover:bg-black/85'
                }`}
              >
                {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </>
  );
}
