/**
 * What an edit pays for, one start at a time: a shot to film (video-edit-filming-run.ts), or a voice or a
 * sound to make (video-edit-sound-run.ts). Outside React: a press goes on whatever is chosen meanwhile.
 *
 * Money rules. One start at a time. A start whose answer never came is kept and sent again under its own
 * key, which starts nothing twice; until it is answered nothing else is sent, or something that was paid
 * for would be forgotten. It is kept from before it is sent, in the tab's own storage, so a page that is
 * loaded again asks about it with the same key. Only an answer to that key ends it, or the person, who is
 * told where to look. What was started is put in the edit at once, still being made.
 */
import type { VideoEditRefusal } from './video-edit-change';

export type StartAnswer =
  | { ok: true; creationId: string | null }
  | {
    ok: false;
    why: 'credits' | 'price' | 'models' | 'refused' | 'unsure';
    message: string;
    /** Turned away before the site looked for what the key had started: a sign-in that ended, too many requests. Of a start that is asked about again it says nothing. */
    unread?: true;
  };

export type StartTrouble =
  /** It would not fit in the film, so nothing was sent. */
  | { why: 'room'; refusal: VideoEditRefusal }
  /** The site refused it before it cost anything, in its own words. */
  | { why: 'credits' | 'price' | 'models' | 'refused'; message: string }
  /** No answer came: it may have started. `asked`: it was asked about again, and there still is none. */
  | { why: 'unsure'; asked?: true };

export interface StartState<Place, Trouble> {
  /** Where what is on its way to be sent goes. */
  starting: Place | null;
  trouble: (Trouble & { place: Place }) | null;
}

/** A stand-in for a creation, to ask whether it would fit before it is paid for. */
export const NOBODY = '00000000-0000-4000-8000-000000000000';

/** A start that was sent, until it is answered. */
export interface KeptStart<Place, Run> {
  place: Place;
  run: Run;
  key: string;
}

/** Where one is kept: video-edit-start-keeper.ts, or nowhere but this page. */
export interface StartKeeper<Place, Run> {
  read(): KeptStart<Place, Run> | null;
  write(kept: KeptStart<Place, Run> | null): void;
}

export interface EditStarts<Place, Run, Trouble> {
  getState(): StartState<Place, Trouble>;
  subscribe(listener: () => void): () => void;
  /** `prepare` makes what is sent, or says what stopped it. Resolves true once what was started is in the edit. */
  start(place: Place, prepare: () => Promise<{ run: Run } | { trouble: Trouble }>): Promise<boolean>;
  /** Asks again after a start with no answer: under the same key, so nothing starts twice. */
  again(): Promise<boolean>;
  /** Stops asking about it, because the person said so. If it did start, it is in their library. */
  leave(): void;
  forget(): void;
  /** Resolves once nothing is on its way to be sent: what is left of a start whose page was left. */
  settled(): Promise<void>;
  /** The edit is open anew elsewhere: whatever is still heard here is left to that page, which has the start as well. */
  letGo(): void;
}

export type StartOutcome = 'placed' | 'lost' | 'unsent';

export interface EditStartsDeps<Place, Run> {
  send: (run: Run, key: string) => Promise<StartAnswer>;
  /** Puts what was started where it was asked for. False where the edit would not take it. */
  put: (place: Place, run: Run, creationId: string) => boolean;
  /** It was put in the edit, or could not be: `lost` is in the library but not in the film. `unsent`: its page was left while it was made ready, so nothing was started. */
  started: (outcome: StartOutcome) => void;
  newKey: () => string;
  keeper?: StartKeeper<Place, Run>;
}

export function createEditStarts<Place, Run, Trouble extends { why: string } = StartTrouble>({ send, put, started, newKey, keeper }: EditStartsDeps<Place, Run>): EditStarts<Place, Run, Trouble | StartTrouble> {
  type State = StartState<Place, Trouble | StartTrouble>;
  let kept = keeper?.read() ?? null;
  let state: State = { starting: null, trouble: kept && { why: 'unsure', place: kept.place } };
  let going: Promise<void> = Promise.resolve();
  let over = false;
  const listeners = new Set<() => void>();
  const show = (next: State) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const stop = (place: Place, trouble: Trouble | StartTrouble): false => {
    show({ starting: null, trouble: { ...trouble, place } });
    return false;
  };
  const keep = (next: typeof kept) => {
    kept = next;
    keeper?.write(next);
  };

  const deliver = async (sent: KeptStart<Place, Run>, asked = false): Promise<boolean> => {
    keep(sent);
    const answer = await send(sent.run, sent.key);
    if (over) return false;
    if (!answer.ok) {
      if (answer.why === 'unsure' || (asked && answer.unread)) return stop(sent.place, { why: 'unsure', ...(asked ? { asked: true } : {}) });
      keep(null);
      return stop(sent.place, { why: answer.why, message: answer.message });
    }
    keep(null);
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
      return follow(prepare().then((made) => {
        // Nothing was sent yet, and nobody here would see it come: nothing is.
        if (over) {
          started('unsent');
          return false;
        }
        return 'trouble' in made ? stop(place, made.trouble) : deliver({ place, run: made.run, key: newKey() });
      }, (error: unknown) => {
        // Nothing was sent, and the next press must not find this one still on its way.
        show({ starting: null, trouble: null });
        throw error;
      }));
    },
    async again() {
      if (!kept || state.starting) return false;
      // Still in doubt until there is an answer, and said so all the while.
      show({ starting: kept.place, trouble: state.trouble });
      return follow(deliver(kept, true));
    },
    leave() {
      if (!kept || state.starting) return;
      keep(null);
      show({ starting: null, trouble: null });
    },
    settled: () => going,
    forget() {
      if (state.trouble && state.trouble.why !== 'unsure') show({ starting: state.starting, trouble: null });
    },
    letGo() {
      over = true;
      listeners.clear();
    },
  };
}
