/**
 * What is read out of a file besides the film itself: the pictures along each clip and the shape of
 * each sound, which the row is drawn with, and whether a clip holds one picture at an end. Each is
 * made once for a source and kept while the edit is open. One at a time, so they never hold up the film.
 */
import type { VideoEditSource } from './video-edit-doc';
import type { EditSources } from './video-edit-sources';
import type { StillEnds } from './video-edit-still';
import type { EditSoundPeaks } from './video-edit-wave';

export interface EditStrip {
  /** Pictures side by side, evenly from along the whole source. */
  image: HTMLCanvasElement;
  count: number;
  pictureWidth: number;
  seconds: number;
}

export interface EditStrips {
  /** Null while it is being made, and where it cannot be. */
  pictures(source: VideoEditSource): EditStrip | null;
  /** How loud a source is all along, whether it is a clip or a sound. Null while that is being read. */
  peaks(source: VideoEditSource): EditSoundPeaks | null;
  /** Where a clip holds one picture before or after it moves. Null while that is being looked at. */
  holds(source: VideoEditSource): StillEnds | null;
  subscribe(listener: () => void): () => void;
  /** Changes whenever something was made: what a drawing hangs on. */
  version(): number;
  dispose(): void;
}

const HEIGHT = 88;
/** As many a second as the row has bars at its closest, and no more than this for a long one. */
const PEAKS_A_SECOND = 80;
const MOST_PEAKS = 12_000;
type Media = typeof import('./video-edit-media');

export function createEditStrips(sources: EditSources, media: () => Promise<Media>): EditStrips {
  const strips = new Map<string, EditStrip | null>();
  const peaks = new Map<string, EditSoundPeaks | null>();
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
    pictures(source) {
      const known = strips.get(source.id);
      if (known !== undefined) return known;
      const from = sources.get(source);
      if (from.state !== 'ready' || from.width === 0 || from.seconds === 0) return null;
      strips.set(source.id, null);
      const { file, seconds } = from;
      const count = Math.min(48, Math.max(3, Math.ceil(seconds * 1.6)));
      later(async () => {
        const image = await (await media()).clipStrip(file, 0, seconds, count, HEIGHT);
        if (image) strips.set(source.id, { image, count, pictureWidth: image.width / count, seconds });
      });
      return null;
    },
    peaks(source) {
      const known = peaks.get(source.id);
      if (known !== undefined) return known;
      const from = sources.get(source);
      if (from.state !== 'ready' || from.seconds === 0) return null;
      peaks.set(source.id, null);
      const { file, seconds } = from;
      later(async () => {
        const values = await (await media()).fileSoundPeaks(file, 0, seconds, Math.min(MOST_PEAKS, Math.max(40, Math.round(seconds * PEAKS_A_SECOND))));
        peaks.set(source.id, { values, seconds });
      });
      return null;
    },
    holds(source) {
      const known = holds.get(source.id);
      if (known !== undefined) return known;
      const from = sources.get(source);
      if (from.state !== 'ready' || from.width === 0 || from.seconds === 0) return null;
      holds.set(source.id, null);
      const { file, seconds } = from;
      later(async () => {
        holds.set(source.id, await (await media()).clipHolds(file, seconds));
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
      peaks.clear();
      holds.clear();
    },
  };
}
