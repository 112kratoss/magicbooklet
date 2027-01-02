/**
 * Keeps an open edit stored: a moment after the last change, one save at a time, each naming the
 * version it was made from. A save that did not arrive is sent again by itself; one refused because
 * the edit was changed in another window waits for the creator to say which to keep.
 *
 * A save that got no answer may have landed all the same. What it carried is remembered until the server
 * says: sent again from the version it was made from, the same document is answered as stored. Without
 * that, the next save would be refused, and the creator's own work called somebody else's.
 */
import type { EditApi, EditApiAnswer } from './video-edit-api';
import type { VideoEditDoc } from './video-edit-doc';
import type { EditStudio } from './video-edit-studio';
import type { VideoEditListItem } from './video-edits';

export type EditSaveState = 'saved' | 'unsaved' | 'saving' | 'retrying' | 'conflict' | 'signed_out' | 'too_large' | 'refused' | 'gone';

/** The states in which what is on the screen is not stored and going away would not store it. */
export const editIsHeldBack = (state: EditSaveState): boolean => state !== 'saved' && state !== 'unsaved' && state !== 'saving' && state !== 'gone';

export interface EditSaves {
  getState(): EditSaveState;
  /** The edit as the server is known to hold it. A save that got no answer is not in it, though it may have landed. */
  getStored(): VideoEditDoc;
  subscribe(listener: () => void): () => void;
  /**
   * `tell` puts a fact about the edit's files into it: how long a clip is, how many pictures a second it
   * has. That is no change of anybody's, so it goes with the next one and is not sent by itself: an edit
   * that is only opened, here and in another window, is the same edit in both.
   */
  learn(tell: () => void): void;
  /**
   * Saves now what is not saved yet, and says whether the server holds what is on the screen. `leaving`:
   * the page is going, so what is newest goes first: only a request begun now outlives it.
   */
  flush(leaving?: boolean): Promise<boolean>;
  /** After a conflict: the other window's edit, or this one over it. */
  resolve(keep: 'theirs' | 'mine'): Promise<boolean>;
  dispose(): void;
}

const SETTLE_MS = 1_200;
/** A save that is out for longer than this may never come. Until it has, the edit is not saved yet, and the page says so. */
const SLOW_MS = 4_000;
const RETRY_MS = [2_000, 5_000, 15_000, 30_000];
/** How many saves with no answer are remembered. The first is the likeliest to have landed, and stays. */
const UNANSWERED_KEPT = 6;
/** After this many tries to settle them, what is newest is sent past them. */
const SETTLE_TRIES = 3;

type Answer = EditApiAnswer<{ edit: VideoEditListItem }>;
type Failure = Extract<Answer, { ok: false }>;

/** Nobody can say whether it was stored. A refusal, or a sign-in that ended, says it was not. */
const isUnanswered = ({ status }: Failure): boolean => status === 0 || status === 408 || status >= 500;
const isTurnedDown = ({ status }: Failure): boolean => status === 400 || status === 413 || status === 422;
const isOffline = (): boolean => typeof navigator !== 'undefined' && navigator.onLine === false;

export function createEditSaves({ api, studio, id, docVersion }: { api: Pick<EditApi, 'save' | 'read'>; studio: EditStudio; id: string; docVersion: number }): EditSaves {
  let version = docVersion;
  let stored: VideoEditDoc = studio.getState().doc;
  /** Sent from `version`, with no answer: any of them may be what the server holds by now. */
  let unanswered: VideoEditDoc[] = [];
  let settling = 0;
  let state: EditSaveState = 'saved';
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: Promise<void> | null = null;
  let failures = 0;
  let over = false;
  let learning = false;
  const listeners = new Set<() => void>();

  const show = (next: EditSaveState) => {
    if (next === state) return;
    state = next;
    for (const listener of listeners) listener();
  };
  /** Waiting for a person: nothing is sent again by itself. */
  const stopped = () => state === 'conflict' || state === 'gone';
  const isStored = () => studio.getState().doc === stored && unanswered.length === 0;
  const unschedule = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const schedule = (after: number) => {
    unschedule();
    if (!over) timer = setTimeout(() => void send(), after);
  };

  const save = async (doc: VideoEditDoc): Promise<Failure | null> => {
    const answer: Answer = await api.save(id, version, doc);
    const landed = answer.ok ? answer.body.edit?.docVersion : undefined;
    if (typeof landed === 'number') {
      version = landed;
      stored = doc;
      unanswered = [];
      settling = 0;
      return null;
    }
    const failure: Failure = answer.ok ? { ok: false, status: 0, code: null, body: {} } : answer;
    if (isUnanswered(failure) && !unanswered.includes(doc)) {
      unanswered = [...unanswered, doc];
      if (unanswered.length > UNANSWERED_KEPT) unanswered.splice(1, 1);
    }
    return failure;
  };
  /** Asks about the saves nobody answered, newest first, until the server takes one: it knows the one it holds, and stores one that never came. */
  const settle = async (doc: VideoEditDoc): Promise<Failure | null> => {
    settling += 1;
    let conflict: Failure | null = null;
    for (const one of unanswered.filter((other) => other !== doc).reverse()) {
      const failure = await save(one);
      if (!failure) return null;
      if (failure.status === 409) conflict = failure;
      else if (isTurnedDown(failure)) unanswered = unanswered.filter((other) => other !== one);
      else return failure;
    }
    return conflict;
  };
  const fail = (failure: Failure) => {
    if (failure.status === 409) show('conflict');
    else if (failure.status === 404) show('gone');
    else if (failure.status === 401 || failure.status === 403) {
      show('signed_out');
      schedule(RETRY_MS[RETRY_MS.length - 1]);
    } else if (isTurnedDown(failure)) show(failure.status === 413 ? 'too_large' : 'refused');
    else {
      show('retrying');
      schedule(RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]);
      failures += 1;
    }
  };

  const run = async (leaving: boolean): Promise<void> => {
    const { doc } = studio.getState();
    const owed = () => unanswered.some((other) => other !== doc);
    // One that may be the very save that landed is asked about by being sent.
    const newestFirst = leaving || unanswered.includes(doc) || settling >= SETTLE_TRIES;
    let failure = owed() && !newestFirst ? await settle(doc) : null;
    if (!failure && (doc !== stored || owed())) {
      failure = await save(doc);
      // Refused over a save of the creator's own, maybe: then it goes again, from where that one left the edit.
      if (failure?.status === 409 && owed()) failure = (await settle(doc)) ?? (await save(doc));
    }
    if (failure) {
      fail(failure);
      return;
    }
    failures = 0;
    if (isStored()) show('saved');
    else {
      show('unsaved');
      schedule(SETTLE_MS);
    }
  };

  const send = async (leaving = false): Promise<void> => {
    if (over) return;
    unschedule();
    if (running) {
      await running;
      if (!isStored() && !stopped() && !timer) await send(leaving);
      return;
    }
    if (isStored() || stopped()) return;
    // One that is tried again is not saved until it is: whoever leaves meanwhile is asked.
    if (!editIsHeldBack(state)) show('saving');
    const slow = setTimeout(() => {
      if (state === 'saving') show('retrying');
    }, SLOW_MS);
    running = run(leaving);
    try {
      await running;
    } finally {
      clearTimeout(slow);
      running = null;
    }
  };

  const off = studio.subscribe(() => {
    if (learning || stopped() || running) return;
    if (isStored()) {
      // Back where it was stored, by going back: nothing to send, and nothing to be sorry for.
      unschedule();
      failures = 0;
      show('saved');
      return;
    }
    if (state !== 'retrying' && state !== 'signed_out') show(isOffline() ? 'retrying' : 'unsaved');
    schedule(state === 'unsaved' ? SETTLE_MS : RETRY_MS[0]);
  });

  return {
    getState: () => state,
    getStored: () => stored,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    learn(tell) {
      learning = studio.getState().doc === stored;
      const all = learning;
      tell();
      learning = false;
      if (all) stored = studio.getState().doc;
    },
    async flush(leaving = false) {
      while (running) await running;
      // What is learned of a clip while its save is on its way is one more to send.
      for (let turn = 0; turn < 3 && !isStored() && !stopped() && !over; turn++) {
        await send(leaving);
        if (editIsHeldBack(state)) break;
      }
      return isStored();
    },
    async resolve(keep) {
      const answer = await api.read(id);
      if (!answer.ok) return false;
      version = answer.body.edit.docVersion;
      stored = answer.body.edit.doc;
      unanswered = [];
      settling = 0;
      if (keep === 'theirs') {
        show('saved');
        studio.replace(stored);
        return true;
      }
      show('unsaved');
      await send();
      return state === 'saved';
    },
    dispose() {
      over = true;
      off();
      unschedule();
      listeners.clear();
    },
  };
}
