/**
 * What is read out of a file besides the film itself: the pictures along each clip and the shape of
 * each sound, which the row is drawn with, and whether a clip holds one picture at an end. Each is
 * made once and kept while the edit is open. One at a time, so they never hold up the film.
 */
import { sourceKey, type VideoEditSource } from './video-edit-doc';
import type { EditSources } from './video-edit-sources';
import type { StillEnds } from './video-edit-still';
import type { EditSoundPeaks } from './video-edit-wave';

export interface EditStrip {
  /** Pictures side by side, evenly from along so many `seconds` of the source from one of its moments on. */
  image: HTMLCanvasElement;
  count: number;
  pictureWidth: number;
  from: number;
  seconds: number;
}

export interface EditStrips {
  /** Pictures from the part of a clip that is used, and around it. Null while there are none yet, and where there can be none. */
  pictures(source: VideoEditSource, start: number, end: number): EditStrip | null;
  /** How loud a clip or a sound is from one of its moments to another, and a little around. Null until some of it is read. */
  peaks(source: VideoEditSource, start: number, end: number): EditSoundPeaks | null;
  /** Where a clip holds one picture before or after it moves. Null while that is being looked at. */
  holds(source: VideoEditSource): StillEnds | null;
  subscribe(listener: () => void): () => void;
  /** Changes whenever something was made: what a drawing hangs on. */
  version(): number;
  dispose(): void;
}

const HEIGHT = 88;
/** Pictures are taken from this much of a clip at a time: a long one has more in it than a strip can hold. */
const STRIP_S = 30;
/** As many as the row has bars for a second at its closest. */
const PEAKS_A_SECOND = 80;
/** A sound is read a minute at a time, and only the minutes that are used: a file from the computer may be two hours long. */
const MINUTE = 60;
type Media = typeof import('./video-edit-media');

export function createEditStrips(sources: EditSources, media: () => Promise<Media>): EditStrips {
  const strips = new Map<string, EditStrip | null>();
  /** The last strip made of each clip: shown while one of another part of it is on its way. */
  const latest = new Map<string, EditStrip>();
  /** The minutes of each source that were asked for: null while one is being read. */
  const minutes = new Map<string, Map<number, readonly number[] | null>>();
  /** Those minutes put together as they were asked for, so that the same question has the same answer. */
  const peaks = new Map<string, EditSoundPeaks>();
  const holds = new Map<string, StillEnds | null>();
  const listeners = new Set<() => void>();
  let queue: Promise<void> = Promise.resolve();
  let made = 0;
  let over = false;

  const later = (make: () => Promise<void>) => {
    queue = queue.then(async () => {
      if (over) return;
      await new Promise((resolve) => setTimeout(resolve, 30));
      await make().catch(() => {});
      if (over) return;
      made += 1;
      for (const listener of listeners) listener();
    });
  };

  return {
    pictures(source, start, end) {
      const from = sources.get(source);
      if (from.state !== 'ready' || from.width === 0 || from.seconds === 0) return null;
      const { file, seconds } = from;
      const begins = seconds <= STRIP_S ? 0 : Math.min(Math.floor(start / STRIP_S), Math.ceil(seconds / STRIP_S) - 1) * STRIP_S;
      const ends = seconds <= STRIP_S ? seconds : Math.min(seconds, Math.max(begins + STRIP_S, Math.ceil(end / STRIP_S) * STRIP_S));
      const whole = sourceKey(source);
      const key = `${whole}:${begins}-${ends}`;
      const known = strips.get(key);
      if (known === undefined) {
        strips.set(key, null);
        const count = Math.min(48, Math.max(3, Math.ceil((ends - begins) * 1.6)));
        later(async () => {
          const image = await (await media()).clipStrip(file, begins, ends, count, HEIGHT);
          if (!image) return;
          const strip = { image, count, pictureWidth: image.width / count, from: begins, seconds: ends - begins };
          strips.set(key, strip);
          latest.set(whole, strip);
        });
      }
      return known ?? latest.get(whole) ?? null;
    },
    peaks(source, start, end) {
      const from = sources.get(source);
      if (from.state !== 'ready' || from.seconds === 0) return null;
      const { file, seconds } = from;
      const last = Math.ceil(seconds / MINUTE);
      const first = Math.min(last - 1, Math.max(0, Math.floor(start / MINUTE)));
      const after = Math.min(last, Math.max(first + 1, Math.ceil(end / MINUTE)));
      const whole = sourceKey(source);
      const key = `${whole}:${first}-${after}`;
      const known = peaks.get(key);
      if (known) return known;
      const read = minutes.get(whole) ?? new Map<number, readonly number[] | null>();
      minutes.set(whole, read);
      const spans = Array.from({ length: after - first }, (_, index) => {
        const minute = first + index;
        const [begins, ends] = [minute * MINUTE, Math.min(seconds, (minute + 1) * MINUTE)];
        return { minute, begins, ends, count: Math.max(1, Math.round((ends - begins) * PEAKS_A_SECOND)) };
      });
      for (const { minute, begins, ends, count } of spans) {
        if (read.has(minute)) continue;
        read.set(minute, null);
        later(async () => {
          read.set(minute, await (await media()).fileSoundPeaks(file, begins, ends, count));
          for (const made of peaks.keys()) if (made.startsWith(`${whole}:`)) peaks.delete(made);
        });
      }
      if (!spans.some(({ minute }) => read.get(minute))) return null;
      // One that is still being read is drawn as nothing until it is there.
      const values = spans.flatMap(({ minute, count }) => read.get(minute) ?? new Array<number>(count).fill(0));
      const made = { values, from: spans[0].begins, seconds: spans[spans.length - 1].ends - spans[0].begins };
      peaks.set(key, made);
      return made;
    },
    holds(source) {
      const known = holds.get(sourceKey(source));
      if (known !== undefined) return known;
      const from = sources.get(source);
      if (from.state !== 'ready' || from.width === 0 || from.seconds === 0) return null;
      holds.set(sourceKey(source), null);
      const { file, seconds } = from;
      later(async () => {
        holds.set(sourceKey(source), await (await media()).clipHolds(file, seconds));
      });
      return null;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    version: () => made,
    dispose() {
      over = true;
      listeners.clear();
      strips.clear();
      latest.clear();
      minutes.clear();
      peaks.clear();
      holds.clear();
    },
  };
}
