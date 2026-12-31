/**
 * How each clip was filmed, read once and kept while the edit is open. The site answers sixty such reads in
 * ten minutes, for the creators' Recreate as well: a form that is open always reads, and the row beside a
 * shot, which only wants its price, stops well before that.
 */
import type { RemixSourceBundle } from './remix-source';
import { filmKept, type FilmKept } from './video-edit-film-references';

/** `unknown`: it could not be read. */
export type FilmKeptState = { state: 'reading' } | { state: 'known'; kept: FilmKept; at: number } | { state: 'unknown' };

export interface FilmKeptReads {
  /** Undefined until somebody wants it. */
  get(id: string): FilmKeptState | undefined;
  want(id: string, by: 'row' | 'form'): void;
  /** The same with links that are good for the run about to be sent, read anew where they are old. */
  fresh(id: string): Promise<FilmKept | null>;
  subscribe(listener: () => void): () => void;
}

/** The links to the pictures are good for an hour. */
export const FILM_KEPT_GOOD_MS = 30 * 60_000;
/** Reads the rows may ask for in ten minutes. */
export const FILM_KEPT_ROW_READS = 20;
const ROW_WINDOW_MS = 10 * 60_000;

export function createFilmKeptReads(read: (id: string) => Promise<RemixSourceBundle>, now: () => number = Date.now): FilmKeptReads {
  const states = new Map<string, FilmKeptState>();
  const going = new Map<string, Promise<FilmKept | null>>();
  const listeners = new Set<() => void>();
  let rows: number[] = [];
  const set = (id: string, state: FilmKeptState) => {
    states.set(id, state);
    for (const listener of listeners) listener();
  };
  const ask = (id: string): Promise<FilmKept | null> => {
    const under = going.get(id);
    if (under) return under;
    const before = states.get(id);
    if (before?.state !== 'known') set(id, { state: 'reading' });
    const asked = read(id).then((bundle) => {
      const kept = filmKept(bundle);
      set(id, { state: 'known', kept, at: now() });
      return kept;
    }).catch(() => {
      // What was known stays known: its pictures are named by where they are stored as well.
      if (before?.state === 'known') return before.kept;
      set(id, { state: 'unknown' });
      return null;
    }).finally(() => going.delete(id));
    going.set(id, asked);
    return asked;
  };
  return {
    get: (id) => states.get(id),
    want(id, by) {
      const state = states.get(id)?.state;
      if (state === 'known' || state === 'reading' || (state === 'unknown' && by === 'row')) return;
      if (by === 'row') {
        rows = rows.filter((at) => now() - at < ROW_WINDOW_MS);
        if (rows.length >= FILM_KEPT_ROW_READS) return;
        rows.push(now());
      }
      void ask(id);
    },
    fresh(id) {
      const state = states.get(id);
      return state?.state === 'known' && now() - state.at < FILM_KEPT_GOOD_MS ? Promise.resolve(state.kept) : ask(id);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
