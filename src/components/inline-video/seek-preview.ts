/**
 * The seek bar's hover preview without React: where its box sits over the
 * track, the shape it takes, and the seeks that move its picture.
 *
 * The picture comes from a second <video> on the card's own stream that never
 * plays: it is only ever seeked, and what it shows is the frame its last seek
 * landed on. Kept out of `SeekPreview.tsx` so each rule is tested against a
 * fake element, without a DOM that decodes video.
 */

/** The box at its largest, in px: a clip takes its own shape inside it. */
export const SEEK_PREVIEW_MAX_WIDTH = 160;
export const SEEK_PREVIEW_MAX_HEIGHT = 120;

export interface FrameSize {
  width: number;
  height: number;
}

/** The shape the box takes until the clip's own is known: 16:9, the shape most clips come in. */
const UNKNOWN_FRAME: FrameSize = { width: 16, height: 9 };

/**
 * The largest box of the clip's shape inside 160 × 120: a landscape clip is as
 * wide as the box may be, a portrait one as tall, and so narrower.
 */
export function fitPreviewBox(frame: FrameSize | null): FrameSize {
  const { width, height } = frame && frame.width > 0 && frame.height > 0 ? frame : UNKNOWN_FRAME;
  const scale = Math.min(SEEK_PREVIEW_MAX_WIDTH / width, SEEK_PREVIEW_MAX_HEIGHT / height);
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/**
 * The box's left edge, in px from the track's: centred on the pointer, and held
 * inside the track at either end. A track narrower than the box cannot hold it,
 * so the box is centred on the track instead, hanging over both ends alike
 * rather than over one.
 */
export function clampPreviewLeft(x: number, boxWidth: number, trackWidth: number): number {
  const room = trackWidth - boxWidth;
  if (!Number.isFinite(room)) return 0;
  if (room <= 0) return room / 2;
  const centred = (Number.isFinite(x) ? x : 0) - boxWidth / 2;
  return Math.min(Math.max(centred, 0), room);
}

/**
 * How many streams' frame sizes are remembered. The parent mounts the preview
 * only while the pointer is over the track, so each time it comes back the
 * preview starts again with a new element; remembered, the box opens in the
 * clip's shape instead of opening 16:9 and changing shape when the metadata is in.
 */
export const REMEMBERED_FRAME_SIZES = 64;
const rememberedFrameSizes = new Map<string, FrameSize>();

export function rememberFrameSize(src: string, size: FrameSize) {
  // Taken out and put back so the map's order is the order of use, oldest first.
  rememberedFrameSizes.delete(src);
  rememberedFrameSizes.set(src, size);
  if (rememberedFrameSizes.size > REMEMBERED_FRAME_SIZES) {
    const oldest = rememberedFrameSizes.keys().next().value;
    if (oldest !== undefined) rememberedFrameSizes.delete(oldest);
  }
}

export function rememberedFrameSize(src: string): FrameSize | null {
  return rememberedFrameSizes.get(src) ?? null;
}

/**
 * How far before the end a seek stops, in seconds. A clip's last frame starts
 * before its duration is over (its audio can run on a few ms longer still), so
 * a seek to the end itself can land past every frame.
 */
export const SEEK_END_MARGIN_SECONDS = 0.05;

/** `time` held inside [0, duration): the span the clip has frames for. */
export function clampSeekTime(time: number, duration: number): number {
  // A stream whose length is unknown (Infinity) has no end to hold the time to.
  const end = Number.isFinite(duration) ? Math.max(duration - SEEK_END_MARGIN_SECONDS, 0) : Infinity;
  return Math.min(Math.max(time, 0), end);
}

type SeekEvent = 'loadedmetadata' | 'seeked' | 'timeupdate' | 'emptied';

/** What the coalescer needs of a media element: a <video>, or a fake one in a test. */
export interface SeekableMedia {
  currentTime: number;
  readonly duration: number;
  /** Absent on an element that never plays, like the preview's. */
  readonly paused?: boolean;
  addEventListener(type: SeekEvent, listener: () => void): void;
  removeEventListener(type: SeekEvent, listener: () => void): void;
}

export interface SeekCoalescerOptions {
  /**
   * Holds every seek short of the end (`clampSeekTime`), for an element that
   * only shows the frame it lands on: the preview. A clip that plays (Home's
   * player) is sent to the end itself, so its bar says it is there and its loop
   * carries it on. Default true.
   */
  holdBeforeEnd?: boolean;
}

export interface SeekCoalescer {
  /** Shows `time`: at once, or once the metadata, or the seek under way, is in. */
  request(time: number): void;
  /**
   * Where the element is being sent: the latest time asked for that has not
   * landed yet (waiting, or the seek under way), or null when none is. A step
   * (an arrow key) counts from here, not from the frame still showing.
   */
  latest(): number | null;
  /** Takes the coalescer's listeners off the element; a request after it does nothing. */
  dispose(): void;
}

/**
 * Seeks `media` to the times asked of it as fast as it can show them, and no
 * faster. A pointer moving along the track asks for a new time every frame,
 * and a seek started before the last one lands cancels it, so seeking on every
 * request would show nothing until the pointer stopped. So while a seek is
 * under way only the latest time asked for is kept, and the element seeks to
 * it once the first lands (`seeked`). A time asked for before the metadata is
 * in waits for `loadedmetadata`: until then there is no duration to hold it to.
 *
 * Home's player seeks its playing clip through one too, for a drag along its
 * bar. A clip that plays moves on from the frame a seek landed on, and one
 * whose source is taken away (`emptied`) drops the seek under way without a
 * `seeked`: neither leaves the coalescer sure of the frame, or waiting.
 */
export function createSeekCoalescer(
  media: SeekableMedia,
  { holdBeforeEnd = true }: SeekCoalescerOptions = {},
): SeekCoalescer {
  const clamp = holdBeforeEnd
    ? clampSeekTime
    : (time: number, duration: number) => Math.min(Math.max(time, 0), Number.isFinite(duration) ? duration : Infinity);
  /** Where the seek under way goes, while there is one. */
  let seeking: number | null = null;
  /** Where the last seek landed: the frame the element shows. */
  let shown: number | null = null;
  /** The latest time asked for, waiting for the metadata or for the seek under way. */
  let waiting: number | null = null;
  let disposed = false;

  const seekToWaiting = () => {
    if (waiting === null || seeking !== null || Number.isNaN(media.duration)) return;
    const target = clamp(waiting, media.duration);
    waiting = null;
    // The element shows that frame already: a seek would only decode it again.
    if (target === shown) return;
    seeking = target;
    media.currentTime = target;
  };
  const onSeeked = () => {
    // A seek this coalescer did not start (none is under way) leaves the frame unknown.
    shown = seeking;
    seeking = null;
    seekToWaiting();
  };
  // Playing, the element has left the frame the last seek landed on.
  const onTimeUpdate = () => {
    if (media.paused === false) shown = null;
  };
  // Its source went: the seek under way will not land, and no frame shows.
  const onEmptied = () => {
    seeking = null;
    shown = null;
  };
  media.addEventListener('loadedmetadata', seekToWaiting);
  media.addEventListener('seeked', onSeeked);
  media.addEventListener('timeupdate', onTimeUpdate);
  media.addEventListener('emptied', onEmptied);

  return {
    request(time) {
      if (disposed || !Number.isFinite(time)) return;
      // The seek under way goes there already, so nothing waits after it.
      if (seeking !== null && clamp(time, media.duration) === seeking) {
        waiting = null;
        return;
      }
      waiting = time;
      seekToWaiting();
    },
    latest() {
      return waiting ?? seeking;
    },
    dispose() {
      disposed = true;
      waiting = null;
      media.removeEventListener('loadedmetadata', seekToWaiting);
      media.removeEventListener('seeked', onSeeked);
      media.removeEventListener('timeupdate', onTimeUpdate);
      media.removeEventListener('emptied', onEmptied);
    },
  };
}
