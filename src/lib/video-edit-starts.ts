/**
 * What an edit pays for, one start at a time: a shot to film (video-edit-filming-run.ts), or a voice or a
 * sound to make (video-edit-sound-run.ts). Outside React: a press goes on whatever is chosen meanwhile.
 *
 * Money rules. One start at a time. A start whose answer never came is kept and sent again under its own
 * key, which starts nothing twice; until it is answered nothing else is sent, or something that was paid
 * for would be forgotten. What was started is put in the edit at once, still being made.
 */
import type { VideoEditRefusal } from './video-edit-change';

export type StartAnswer =
  | { ok: true; creationId: string | null }
  | { ok: false; why: 'credits' | 'price' | 'models' | 'refused' | 'unsure'; message: string };

export type StartTrouble =
  /** It would not fit in the film, so nothing was sent. */
  | { why: 'room'; refusal: VideoEditRefusal }
  /** The site refused it before it cost anything, in its own words. */
  | { why: 'credits' | 'price' | 'models' | 'refused'; message: string }
  /** No answer came: it may have started. */
  | { why: 'unsure' };

export interface StartState<Place, Trouble> {
  /** Where what is on its way to be sent goes. */
  starting: Place | null;
  trouble: (Trouble & { place: Place }) | null;
}

/** A stand-in for a creation, to ask whether it would fit before it is paid for. */
export const NOBODY = '00000000-0000-4000-8000-000000000000';

export interface EditStarts<Place, Run, Trouble> {
  getState(): StartState<Place, Trouble>;
  subscribe(listener: () => void): () => void;
  /** `prepare` makes what is sent, or says what stopped it. Resolves true once what was started is in the edit. */
  start(place: Place, prepare: () => Promise<{ run: Run } | { trouble: Trouble }>): Promise<boolean>;
  /** Asks again after a start with no answer: under the same key, so nothing starts twice. */
  again(): Promise<boolean>;
  forget(): void;
  /** Resolves once nothing is on its way to be sent: what is left of a start whose page was left. */
  settled(): Promise<void>;
}

export interface EditStartsDeps<Place, Run> {
  send: (run: Run, key: string) => Promise<StartAnswer>;
  /** Puts what was started where it was asked for. False where the edit would not take it. */
  put: (place: Place, run: Run, creationId: string) => boolean;
  /** It was put in the edit, or could not be: `lost` is in the library but not in the film. */
  started: (outcome: 'placed' | 'lost') => void;
  newKey: () => string;
}

export function createEditStarts<Place, Run, Trouble extends { why: string } = StartTrouble>({ send, put, started, newKey }: EditStartsDeps<Place, Run>): EditStarts<Place, Run, Trouble | StartTrouble> {
  type State = StartState<Place, Trouble | StartTrouble>;
  let state: State = { starting: null, trouble: null };
  let kept: { place: Place; run: Run; key: string } | null = null;
  let going: Promise<void> = Promise.resolve();
  const listeners = new Set<() => void>();
  const show = (next: State) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const stop = (place: Place, trouble: Trouble | StartTrouble): false => {
    show({ starting: null, trouble: { ...trouble, place } });
    return false;
  };

  const deliver = async (sent: NonNullable<typeof kept>): Promise<boolean> => {
    const answer = await send(sent.run, sent.key);
    if (!answer.ok) {
      kept = answer.why === 'unsure' ? sent : null;
      return stop(sent.place, answer.why === 'unsure' ? { why: 'unsure' } : { why: answer.why, message: answer.message });
    }
    kept = null;
    show({ starting: null, trouble: null });
    const placed = answer.creationId !== null && put(sent.place, sent.run, answer.creationId);
    started(placed ? 'placed' : 'lost');
    return placed;
  };
  /** Remembers what is under way, for whoever has to wait for it. */
  const follow = (work: Promise<boolean>): Promise<boolean> => {
    going = work.then(() => {}, () => {});
    return work;
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async start(place, prepare) {
      if (state.starting || kept) return false;
      show({ starting: place, trouble: null });
      return follow(prepare().then((made) => ('trouble' in made ? stop(place, made.trouble) : deliver({ place, run: made.run, key: newKey() }))));
    },
    async again() {
      if (!kept || state.starting) return false;
      show({ starting: kept.place, trouble: null });
      return follow(deliver(kept));
    },
    settled: () => going,
    forget() {
      if (state.trouble && state.trouble.why !== 'unsure') show({ starting: state.starting, trouble: null });
    },
  };
}
