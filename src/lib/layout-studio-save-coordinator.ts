// Stores the open layout as it changes.
//
// A change waits a moment (1.5 s) for the next one, so a run of edits is one save. One save is in
// flight at a time, and what changed while it flew is sent after it. Every save names the version
// it was made from, and the server refuses one made from an older version: the layout then waits
// for its creator to choose between the newer copy and their own. A layout that was never stored
// (the sample) is created by its first change, under one key for all the tries at it, so a try
// whose answer was lost does not make a second layout. A save that was not stored keeps its reason
// for the page to say. No React and no DOM: timers, keys and the API are handed in.
import type { LayoutDoc } from './layout-doc-limits';
import {
  layoutSaveOutlivesPage,
  type LayoutLoadAnswer,
  type LayoutSaveAnswer,
  type LayoutSendOptions,
  type LayoutStudioApi,
} from './layout-studio-api';
import type { LayoutSaveProblem, LayoutStudioState, LayoutStudioStore } from './layout-studio-store';

export const LAYOUT_SAVE_DEBOUNCE_MS = 1500;

export interface LayoutSaveCoordinatorOptions {
  store: LayoutStudioStore;
  api: Pick<LayoutStudioApi, 'create' | 'save' | 'load'>;
  /** Told the id a layout was first stored under, to put it in the page's address. */
  onStored?: (id: string) => void;
  /** Hands a loaded document to the document's owner, which starts its history over. */
  replaceDocument: (doc: LayoutDoc, patch: Partial<LayoutStudioState>) => void;
  /** What a copy kept beside a newer version is called. */
  copyTitle: (title: string) => string;
  /** A new UUID, for one new layout's creates. */
  newKey?: () => string;
  debounceMs?: number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

export interface LayoutSaveCoordinator {
  /**
   * Sends what is unsaved now. `leaving` says the page is being left: a save that failed for no
   * known reason is tried once more, since there will be no later.
   */
  flush(options?: LayoutSendOptions): Promise<void>;
  /**
   * Stores the layout now, the sample included, and answers whether the server holds exactly what
   * is open. An export is recorded against a stored version, so it asks this first.
   */
  ensureSaved(): Promise<boolean>;
  /** Tries again after a save that was not stored. A layout that is gone is not tried again. */
  retry(): Promise<void>;
  /**
   * After a conflict: takes the server's newer version, dropping what was not stored. `missing`:
   * the layout is gone from the server, and what is open can only be kept as a copy. `failed`: it
   * did not load, and the choice is still open.
   */
  loadNewer(): Promise<'loaded' | 'missing' | 'failed'>;
  /**
   * Stores what is open as a new layout: after a conflict, leaving the other as it is, or when the
   * layout was deleted elsewhere. False when the copy was not stored; the store says why.
   */
  keepMineAsCopy(): Promise<boolean>;
  /**
   * Whether leaving the page now would lose work: a save that was not stored, a choice not made, a
   * change waiting behind a save in flight, or one too large for the browser to finish after the page.
   */
  leavingLosesWork(): boolean;
  /** Opens a stored layout. */
  open(id: string): Promise<LayoutLoadAnswer>;
  /**
   * Starts watching the layout for changes, and gives back what stops it. A page effect calls it:
   * it can be started again after it was stopped, as React does to every effect in development.
   */
  start(): () => void;
}

/** The document as it is sent: named as the layout is titled, which is what the server stores it under. */
const named = (doc: LayoutDoc, title: string): LayoutDoc => (doc.name === title ? doc : { ...doc, name: title });

const problemOf = (answer: Extract<LayoutSaveAnswer, { ok: false }>): LayoutSaveProblem => {
  if (answer.reason === 'missing') return { kind: 'missing' };
  if (answer.reason === 'refused') return { kind: 'refused', code: answer.code, message: answer.message };
  return { kind: 'failed' };
};

export function createLayoutSaveCoordinator(options: LayoutSaveCoordinatorOptions): LayoutSaveCoordinator {
  const { store, api } = options;
  const debounceMs = options.debounceMs ?? LAYOUT_SAVE_DEBOUNCE_MS;
  const setTimer = options.setTimer ?? ((run: () => void, ms: number) => setTimeout(run, ms));
  const clearTimer = options.clearTimer ?? ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  const newKey = options.newKey ?? (() => crypto.randomUUID());

  let timer: unknown = null;
  let inFlight: Promise<void> | null = null;
  // True while nothing watches: an answer that arrives then is for a page that is gone.
  let disposed = true;
  // The key of the layout being created, kept until a create is answered as stored.
  let createKey: string | null = null;
  // The key of the copy asked for after a conflict, kept until that copy is stored.
  let copyKey: string | null = null;
  let copying = false;

  const cancelTimer = (): void => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  const schedule = (ms = debounceMs): void => {
    cancelTimer();
    timer = setTimer(() => {
      timer = null;
      void run();
    }, ms);
  };

  const sendOnce = async (sendOptions?: LayoutSendOptions): Promise<void> => {
    const sent = store.getState();
    const doc = sent.doc;
    if (!doc || sent.readOnly) return;
    store.setState({ saveState: 'saving', saveProblem: null });
    const creating = sent.layoutId === null;
    if (creating) createKey ??= newKey();
    const answer: LayoutSaveAnswer =
      sent.layoutId === null
        ? await api.create({ title: sent.title, doc: named(doc, sent.title) }, { ...sendOptions, idempotencyKey: createKey ?? undefined })
        : await api.save(sent.layoutId, { docVersion: sent.docVersion, doc: named(doc, sent.title) }, sendOptions);
    if (answer.ok) {
      if (creating) createKey = null;
      const now = store.getState();
      // What was edited while the save flew is not stored yet. Nor, for all this answer says, is
      // what a repeated create carried: the layout was made by an earlier try, with what was open then.
      const stale = creating && answer.replayed;
      const settled = now.doc === doc && !stale;
      // Kept also once the studio has stopped: a studio left in the middle of a save still owes
      // what was changed during it, and that save is made from the version this one reached
      // (`flush`, as the page is left, waits for this answer and then sends the rest).
      store.setState({ layoutId: answer.id, docVersion: answer.docVersion, saveState: settled ? 'saved' : 'unsaved' });
      // The page that was left is another page now: its address is not this layout's to set, and
      // nothing is scheduled for a studio nobody is in.
      if (disposed) return;
      if (creating) options.onStored?.(answer.id);
      if (!settled) schedule(stale ? 0 : debounceMs);
      return;
    }
    if (disposed) return;
    if (answer.reason === 'conflict') {
      cancelTimer();
      store.setState({ saveState: 'conflict', saveProblem: null });
      return;
    }
    store.setState({ saveState: 'failed', saveProblem: problemOf(answer) });
  };

  /** One save at a time: a caller that arrives during one waits for it, then sends what is left. */
  const run = async (sendOptions?: LayoutSendOptions): Promise<void> => {
    if (inFlight) await inFlight;
    if (store.getState().saveState !== 'unsaved') return;
    cancelTimer();
    inFlight = sendOnce(sendOptions).finally(() => {
      inFlight = null;
    });
    await inFlight;
  };

  return {
    async flush(sendOptions) {
      const state = store.getState();
      if (sendOptions?.leaving && state.saveState === 'failed' && state.saveProblem?.kind === 'failed') {
        store.setState({ saveState: 'unsaved', saveProblem: null });
      }
      // `run` waits for a save in flight and then sends what it left unsaved.
      if (store.getState().saveState === 'unsaved' || inFlight) await run(sendOptions);
    },
    async ensureSaved() {
      const before = store.getState();
      // A layout nobody has changed was never sent: the sample, as it opened. A save that was not
      // stored is tried again, unless its layout is gone.
      const untried = before.saveState === 'local' || (before.saveState === 'failed' && before.saveProblem?.kind !== 'missing');
      if (untried) store.setState({ saveState: 'unsaved', saveProblem: null });
      await run();
      const after = store.getState();
      return after.saveState === 'saved' && after.layoutId !== null;
    },
    async retry() {
      const state = store.getState();
      if (state.saveState !== 'failed' || state.saveProblem?.kind === 'missing') return;
      store.setState({ saveState: 'unsaved', saveProblem: null });
      await run();
    },
    async loadNewer() {
      const id = store.getState().layoutId;
      if (id === null) return 'failed';
      const answer = await api.load(id);
      if (disposed) return answer.ok ? 'loaded' : 'failed';
      if (!answer.ok) {
        if (answer.reason !== 'missing') return 'failed';
        // There is no newer version any more: the layout is gone, and says so.
        store.setState({ saveState: 'failed', saveProblem: { kind: 'missing' } });
        return 'missing';
      }
      // The scene and the shot that were open, where the newer version still has them: it may have
      // been written by an agent, which can delete a shot or a scene.
      const before = store.getState();
      const scene = answer.doc.scenes.find((candidate) => candidate.id === before.sceneId) ?? answer.doc.scenes[0];
      const shot = scene?.shots.find((candidate) => candidate.id === before.shotId) ?? scene?.shots[0];
      options.replaceDocument(answer.doc, {
        title: answer.title,
        docVersion: answer.docVersion,
        saveState: 'saved',
        saveProblem: null,
        sceneId: scene?.id ?? null,
        shotId: shot?.id ?? null,
      });
      return 'loaded';
    },
    async keepMineAsCopy() {
      const state = store.getState();
      const doc = state.doc;
      if (!doc || copying) return false;
      const title = options.copyTitle(state.title);

      if (state.saveState === 'failed' && state.saveProblem?.kind === 'missing') {
        // The layout is gone: there is nothing to go back to, so what is open becomes a new
        // layout by the ordinary way, and a failure of that is an ordinary failed save.
        store.setState({ layoutId: null, docVersion: 0, title, saveState: 'unsaved', saveProblem: null });
        await run();
        return store.getState().saveState === 'saved';
      }
      if (state.saveState !== 'conflict') return false;

      // The layout stays what it is until the copy is stored: if the copy cannot be made (the
      // account is at its number of layouts, or is offline), the newer version can still be taken.
      copying = true;
      copyKey ??= newKey();
      const answer = await api.create({ title, doc: named(doc, title) }, { idempotencyKey: copyKey });
      copying = false;
      if (disposed) return answer.ok;
      if (!answer.ok) {
        store.setState({ saveProblem: answer.reason === 'conflict' ? { kind: 'failed' } : problemOf(answer) });
        return false;
      }
      copyKey = null;
      const settled = store.getState().doc === doc && !answer.replayed;
      store.setState({
        layoutId: answer.id,
        docVersion: answer.docVersion,
        title,
        saveState: settled ? 'saved' : 'unsaved',
        saveProblem: null,
      });
      options.onStored?.(answer.id);
      if (!settled) schedule(answer.replayed ? 0 : debounceMs);
      return true;
    },
    leavingLosesWork() {
      const state = store.getState();
      if (!state.doc || state.readOnly) return false;
      if (state.saveState === 'failed' || state.saveState === 'conflict') return true;
      if (state.saveState !== 'unsaved' && state.saveState !== 'saving') return false;
      // A change made while a save flies can only be sent after that save's answer, which a page
      // being left will not be there to read.
      if (inFlight && state.saveState === 'unsaved') return true;
      return !layoutSaveOutlivesPage({ docVersion: state.docVersion, title: state.title, doc: named(state.doc, state.title) });
    },
    async open(id) {
      store.setState({ loadState: 'loading' });
      const answer = await api.load(id);
      if (disposed) return answer;
      if (!answer.ok) {
        store.setState({ loadState: answer.reason });
        return answer;
      }
      const scene = answer.doc.scenes[0];
      options.replaceDocument(answer.doc, {
        loadState: 'ready',
        title: answer.title,
        layoutId: answer.id,
        docVersion: answer.docVersion,
        saveState: 'saved',
        saveProblem: null,
        sceneId: scene?.id ?? null,
        shotId: scene?.shots[0]?.id ?? null,
      });
      return answer;
    },
    start() {
      disposed = false;
      const unsubscribe = store.subscribe((state, previous) => {
        if (state.doc !== previous.doc && state.saveState === 'unsaved' && !state.readOnly) schedule();
      });
      // A change made before anything watched (or while nothing did) is still owed a save.
      if (store.getState().saveState === 'unsaved') schedule();
      return () => {
        disposed = true;
        cancelTimer();
        unsubscribe();
      };
    },
  };
}
