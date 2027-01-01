/** What an exported film is: its size, its rate and how large the file may come out. Pure. */
import { VIDEO_EDIT_ASPECTS, VIDEO_EDIT_RATES, type VideoEditAspect, type VideoEditDoc, type VideoEditRate, type VideoEditSource } from './video-edit-doc';
import { itemsAt, screenAt, type VideoEditPlan } from './video-edit-time';

export const EDIT_EXPORT_SIDES = [480, 720, 1080] as const;
export type EditExportSide = (typeof EDIT_EXPORT_SIDES)[number];
export const EDIT_EXPORT_RATES = VIDEO_EDIT_RATES;
export type EditExportRate = VideoEditRate;

export interface EditExportSettings {
  /** The film's shorter side in pixels. */
  side: number;
  fps: EditExportRate;
  /** Whether its captions are drawn on it. They are unless told. */
  captions?: boolean;
  /** Whether its sound is brought to what sites play films at. It is unless told. */
  loud?: boolean;
}
export const EDIT_EXPORT_DEFAULTS: EditExportSettings & { side: EditExportSide } = { side: 1080, fps: 30, captions: true, loud: true };

/** What the site takes for an upload, with room for the file's own frame. */
const MOST_BYTES = 235_000_000;
const SOUND_BITS = 192_000;

/** The rate a film is cut by for a clip of so many pictures a second: the nearest a film can have. Null where the clip does not say. */
export const rateOfClip = (picturesASecond: number): VideoEditRate | null => (
  picturesASecond > 1 ? VIDEO_EDIT_RATES.reduce((best, known) => (Math.abs(known - picturesASecond) < Math.abs(best - picturesASecond) ? known : best)) : null
);

const even = (value: number): number => Math.round(value / 2) * 2;

export interface EditExportPlan {
  width: number;
  height: number;
  fps: number;
  frames: number;
  seconds: number;
  videoBits: number;
  soundBits: number;
  /** About how large the file will be. */
  bytes: number;
}

export function planEditExport(aspect: VideoEditAspect, seconds: number, settings: EditExportSettings): EditExportPlan {
  const ratio = VIDEO_EDIT_ASPECTS[aspect];
  const width = even(ratio >= 1 ? settings.side * ratio : settings.side);
  const height = even(ratio >= 1 ? settings.side : settings.side / ratio);
  const frames = Math.max(1, Math.round(seconds * settings.fps));
  // A wide shape has more to draw for the same shorter side.
  const wide = Math.min(1.35, (width * height) / (settings.side * settings.side * (16 / 9)));
  const wanted = (settings.side >= 1080 ? 8_000_000 : settings.side >= 720 ? 4_500_000 : 2_200_000) * (settings.fps === 60 ? 1.5 : 1) * Math.max(1, wide);
  const room = (MOST_BYTES * 8) / Math.max(1, seconds) - SOUND_BITS;
  const videoBits = Math.round(Math.min(wanted, room));
  return { width, height, fps: settings.fps, frames, seconds, videoBits, soundBits: SOUND_BITS, bytes: Math.round(((videoBits + SOUND_BITS) * seconds) / 8) };
}

/** A file's name from the edit's: what a computer takes, and never empty. */
export function editFileNameOf(name: string, ending = 'mp4'): string {
  // Marks belong to the letter before them: without them a word in Hindi or Japanese is another word.
  const plain = name.normalize('NFC').replace(/[^\p{L}\p{M}\p{N} _-]+/gu, '').replace(/\s+/gu, ' ').trim();
  return `${[...plain].slice(0, 60).join('').trim() || 'edit'}.${ending}`;
}

/** The film as it is to be written: without its captions where they go beside it as a file of their own. */
export const filmToWrite = (doc: VideoEditDoc, captions: boolean): VideoEditDoc => (captions ? doc : { ...doc, texts: doc.texts.filter((text) => !text.caption) });

/** What a film shows of one file: which moments of it, a picture of the film after another. */
export interface FilmReads {
  source: VideoEditSource;
  times: number[];
  /** A still picture, which has no moments. */
  picture: boolean;
}

/** Everything a film reads from one of its pictures on, by the shot or the thing on top that it is read for: known before any file is opened, so each is read once, in order. */
export function filmReads(plan: VideoEditPlan, { frames, fps }: Pick<EditExportPlan, 'frames' | 'fps'>, from = 0): Map<string, FilmReads> {
  const reads = new Map<string, FilmReads>();
  const note = (id: string, source: VideoEditSource, picture: boolean, at: number) => {
    const read = reads.get(id) ?? { source, times: [], picture };
    read.times.push(at);
    reads.set(id, read);
  };
  for (let frame = from; frame < frames; frame++) {
    const time = frame / fps;
    for (const { placed, at } of screenAt(plan, time).shots) note(placed.shot.id, placed.shot.source, placed.shot.media === 'picture' && placed.shot.of === undefined, at);
    for (const { item, start } of itemsAt(plan.layers, time)) note(item.id, item.source, item.media === 'picture', item.in + (time - start));
  }
  return reads;
}
