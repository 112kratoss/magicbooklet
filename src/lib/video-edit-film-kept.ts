/**
 * How each clip was filmed, read once and kept while the edit is open. The site answers sixty such reads in
 * ten minutes, for the creators' Recreate as well: a form that is open always reads, and the row beside a
 * shot, which only wants its price, stops well before that.
 */
import type { RemixSourceBundle } from './remix-source';
import { inTime } from './video-edit-api';
import { filmKept, type FilmKept } from './video-edit-film-references';

/** `unknown`: it could not be read. */
export type FilmKeptState = { state: 'reading' } | { state: 'known'; kept: FilmKept; at: number } | { state: 'unknown' };

export interface FilmKeptReads {
  /** Undefined until somebody wants it. */
  get(id: string): FilmKeptState | undefined;
  /** A form that opens reads again what is old, or had pictures that could not be had: what is known stands until the answer. */
  want(id: string, by: 'row' | 'form'): void;
  subscribe(listener: () => void): () => void;
}

/** The links to the pictures are good for an hour. */
export const FILM_KEPT_GOOD_MS = 30 * 60_000;
/** Reads the rows may ask for in ten minutes. */
export const FILM_KEPT_ROW_READS = 20;
const ROW_WINDOW_MS = 10 * 60_000;
/** A clip is filmed again from its first picture where no answer comes by then. */
export const FILM_KEPT_WAIT_MS = 15_000;
/** When the rows last asked. One count for the page, whichever edit is open: the site counts by account. */
const ROWS_ASKED: number[] = [];

export function createFilmKeptReads(read: (id: string) => Promise<RemixSourceBundle>, now: () => number = Date.now, rowsAsked: number[] = ROWS_ASKED): FilmKeptReads {
  const states = new Map<string, FilmKeptState>();
  const going = new Set<string>();
  const listeners = new Set<() => void>();
  const set = (id: string, state: FilmKeptState) => {
    states.set(id, state);
    for (const listener of listeners) listener();
  };
  const ask = (id: string): void => {
    if (going.has(id)) return;
    going.add(id);
    const before = states.get(id);
    if (before?.state !== 'known') set(id, { state: 'reading' });
    void inTime(FILM_KEPT_WAIT_MS, () => read(id))
      .then((bundle) => set(id, { state: 'known', kept: filmKept(bundle), at: now() }))
      // What was known stays known: its pictures are signed anew from where they are stored.
      .catch(() => before?.state !== 'known' && set(id, { state: 'unknown' }))
      .finally(() => going.delete(id));
  };
  return {
    get: (id) => states.get(id),
    want(id, by) {
      const state = states.get(id);
      if (by === 'form') {
        if (state?.state !== 'known' || state.kept.lost > 0 || state.kept.startLost || now() - state.at >= FILM_KEPT_GOOD_MS) ask(id);
        return;
      }
      if (state) return;
      while (rowsAsked.length > 0 && now() - rowsAsked[0] >= ROW_WINDOW_MS) rowsAsked.shift();
      if (rowsAsked.length >= FILM_KEPT_ROW_READS) return;
      rowsAsked.push(now());
      ask(id);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
