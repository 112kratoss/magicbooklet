/**
 * Keeps an open edit stored: a moment after the last change, one save at a time, each naming the
 * version it was made from. A save that did not arrive is sent again by itself; one refused because
 * the edit was changed in another window waits for the creator to say which to keep.
 */
import type { EditApi } from './video-edit-api';
import type { VideoEditDoc } from './video-edit-doc';
import type { EditStudio } from './video-edit-studio';

export type EditSaveState = 'saved' | 'unsaved' | 'saving' | 'retrying' | 'conflict' | 'signed_out' | 'refused' | 'gone';

export interface EditSaves {
  getState(): EditSaveState;
  subscribe(listener: () => void): () => void;
  /**
   * `tell` puts a fact about the edit's files into it: how long a clip is, how many pictures a second it
   * has. That is no change of anybody's, so it goes with the next one and is not sent by itself: an edit
   * that is only opened, here and in another window, is the same edit in both.
   */
  learn(tell: () => void): void;
  /** Saves now what is not saved yet. `leaving`: the page is going, and nothing will wait for the answer. */
  flush(leaving?: boolean): Promise<void>;
  /** After a conflict: the other window's edit, or this one over it. */
  resolve(keep: 'theirs' | 'mine'): Promise<boolean>;
  dispose(): void;
}

const SETTLE_MS = 1_200;
const RETRY_MS = [2_000, 5_000, 15_000, 30_000];

export function createEditSaves({ api, studio, id, docVersion }: { api: EditApi; studio: EditStudio; id: string; docVersion: number }): EditSaves {
  let version = docVersion;
  let stored: VideoEditDoc = studio.getState().doc;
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
  const schedule = (after: number) => {
    if (timer) clearTimeout(timer);
    timer = over ? null : setTimeout(() => void send(), after);
  };

  const send = async (leaving = false): Promise<void> => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (running) {
      await running;
      if (studio.getState().doc !== stored && !stopped() && !timer) await send(leaving);
      return;
    }
    const { doc } = studio.getState();
    if (doc === stored || stopped()) return;
    show('saving');
    running = (async () => {
      const answer = await api.save(id, version, doc, leaving);
      if (answer.ok) {
        version = answer.body.edit.docVersion;
        stored = doc;
        failures = 0;
        if (studio.getState().doc === stored) show('saved');
        else {
          show('unsaved');
          schedule(SETTLE_MS);
        }
        return;
      }
      if (answer.status === 409) show('conflict');
      else if (answer.status === 404) show('gone');
      else if (answer.status === 401 || answer.status === 403) {
        show('signed_out');
        schedule(RETRY_MS[RETRY_MS.length - 1]);
      } else if (answer.status === 413 || answer.status === 422 || answer.status === 400) show('refused');
      else {
        show('retrying');
        schedule(RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]);
        failures += 1;
      }
    })();
    try {
      await running;
    } finally {
      running = null;
    }
  };

  const off = studio.subscribe(() => {
    if (learning) return;
    if (studio.getState().doc === stored) {
      // Back where it was stored, by going back: nothing to send.
      if (state === 'unsaved' && !running) {
        if (timer) clearTimeout(timer);
        timer = null;
        show('saved');
      }
      return;
    }
    if (stopped() || running) return;
    if (state !== 'retrying' && state !== 'signed_out') show('unsaved');
    schedule(state === 'unsaved' ? SETTLE_MS : RETRY_MS[0]);
  });

  return {
    getState: () => state,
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
    flush: (leaving) => send(leaving),
    async resolve(keep) {
      const answer = await api.read(id);
      if (!answer.ok) return false;
      version = answer.body.edit.docVersion;
      if (keep === 'theirs') {
        stored = answer.body.edit.doc;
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
      if (timer) clearTimeout(timer);
      timer = null;
      listeners.clear();
    },
  };
}
