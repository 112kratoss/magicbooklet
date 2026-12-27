/** What a change to an edit answers, and the few words every one of them is written with. */
import { EDIT_TIME_GRAIN, VIDEO_EDIT_LIMITS, videoEditSeconds, type VideoEditDoc } from './video-edit-doc';

export type VideoEditRefusal = 'too_many' | 'too_long' | 'too_short' | 'joined' | 'gone' | 'no_shots' | 'not_words' | 'sped' | 'no_beats' | 'long_file';
export type VideoEditChange = { ok: true; doc: VideoEditDoc; made: string[] } | { ok: false; why: VideoEditRefusal };

export const no = (why: VideoEditRefusal): VideoEditChange => ({ ok: false, why });
export const yes = (doc: VideoEditDoc, ...made: string[]): VideoEditChange => ({ ok: true, doc, made });
export const clamp = (value: number, least: number, most: number): number => Math.min(most, Math.max(least, value));
export const swap = <Item extends { id: string }>(items: readonly Item[], next: Item): Item[] => items.map((item) => (item.id === next.id ? next : item));

/** A number inside what it may be, or the one that was there where none was given. */
export const within = (value: number | undefined, least: number, most: number, now: number): number => (
  value === undefined || !Number.isFinite(value) ? now : Math.round(clamp(value, least, most) * 1000) / 1000
);

/** Without the settings that were left out: an edit holds what was done to it and nothing else. */
export function lean<Item extends object>(item: Item): Item {
  return Object.fromEntries(Object.entries(item).filter(([, value]) => value !== undefined)) as Item;
}

/** A film past its limit is refused as a whole: nothing is cut to fit behind the person's back. */
export const held = (doc: VideoEditDoc, before: VideoEditDoc, ...made: string[]): VideoEditChange => {
  const most = VIDEO_EDIT_LIMITS.lengthS + EDIT_TIME_GRAIN;
  // One already over (a limit that came down) may still be made shorter.
  return videoEditSeconds(doc) > most && videoEditSeconds(doc) > videoEditSeconds(before) ? no('too_long') : yes(doc, ...made);
};
