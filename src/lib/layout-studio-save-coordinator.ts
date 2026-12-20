// Stores the open layout as it changes.
//
// A change waits a moment (1.5 s) for the next one, so a run of edits is one save. One save is in
// flight at a time, and what changed while it flew is sent after it. Every save names the version
// it was made from, and the server refuses one made from an older version: the layout then waits
// for its creator to choose between the newer copy and their own. A layout that was never stored
// (the sample) is created by its first change. No React and no DOM: timers and the API are handed in.
import type { LayoutDoc } from './layout-doc-limits';
import type { LayoutLoadAnswer, LayoutSaveAnswer, LayoutSendOptions, LayoutStudioApi } from './layout-studio-api';
import type { LayoutStudioState, LayoutStudioStore } from './layout-studio-store';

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
  debounceMs?: number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

export interface LayoutSaveCoordinator {
  /** Sends what is unsaved now. `leaving` asks the browser to finish the request after the page. */
  flush(options?: LayoutSendOptions): Promise<void>;
  /** Tries again after a save that failed. */
  retry(): Promise<void>;
  /**
   * Stores the layout now, the sample included, and answers whether the server holds exactly what
   * is open. An export is recorded against a stored version, so it asks this first.
   */
  ensureSaved(): Promise<boolean>;
  /** After a conflict: takes the server's newer version, dropping what was not stored. */
  loadNewer(): Promise<void>;
  /** After a conflict: stores what is open as a new layout and leaves the other as it is. */
  keepMineAsCopy(): Promise<void>;
  /** Opens a stored layout. */
  open(id: string): Promise<LayoutLoadAnswer>;
  /**
   * Starts watching the layout for changes, and gives back what stops it. A page effect calls it:
   * it can be started again after it was stopped, as React does to every effect in development.
   */
  start(): () => void;
}

export function createLayoutSaveCoordinator(options: LayoutSaveCoordinatorOptions): LayoutSaveCoordinator {
  const { store, api } = options;
  const debounceMs = options.debounceMs ?? LAYOUT_SAVE_DEBOUNCE_MS;
  const setTimer = options.setTimer ?? ((run: () => void, ms: number) => setTimeout(run, ms));
  const clearTimer = options.clearTimer ?? ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>));

  let timer: unknown = null;
  let inFlight: Promise<void> | null = null;
  // True while nothing watches: an answer that arrives then is for a page that is gone.
  let disposed = true;

  const cancelTimer = (): void => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  const schedule = (): void => {
    cancelTimer();
    timer = setTimer(() => {
      timer = null;
      void run();
    }, debounceMs);
  };

  const sendOnce = async (sendOptions?: LayoutSendOptions): Promise<void> => {
    const sent = store.getState();
    const doc = sent.doc;
    if (!doc || sent.readOnly) return;
    store.setState({ saveState: 'saving' });
    const answer: LayoutSaveAnswer =
      sent.layoutId === null
        ? await api.create({ title: sent.title, doc }, sendOptions)
        : await api.save(sent.layoutId, { docVersion: sent.docVersion, doc }, sendOptions);
    if (answer.ok) {
      const now = store.getState();
      // What was edited while the save flew is not stored yet.
      const settled = now.doc === doc;
      // Kept also once the studio has stopped: a studio left in the middle of a save still owes
      // what was changed during it, and that save is made from the version this one reached
      // (`flush`, as the page is left, waits for this answer and then sends the rest).
      store.setState({ layoutId: answer.id, docVersion: answer.docVersion, saveState: settled ? 'saved' : 'unsaved' });
      // The page that was left is another page now: its address is not this layout's to set, and
      // nothing is scheduled for a studio nobody is in.
      if (disposed) return;
      if (sent.layoutId === null) options.onStored?.(answer.id);
      if (!settled) schedule();
      return;
    }
    if (disposed) return;
    if (answer.reason === 'conflict') {
      cancelTimer();
      store.setState({ saveState: 'conflict' });
      return;
    }
    store.setState({ saveState: 'failed' });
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
      // `run` waits for a save in flight and then sends what it left unsaved.
      if (store.getState().saveState === 'unsaved' || inFlight) await run(sendOptions);
    },
    async ensureSaved() {
      const before = store.getState();
      // A layout nobody has changed was never sent: the sample, as it opened.
      if (before.saveState === 'local' || before.saveState === 'failed') store.setState({ saveState: 'unsaved' });
      await run();
      const after = store.getState();
      return after.saveState === 'saved' && after.layoutId !== null;
    },
    async retry() {
      if (store.getState().saveState !== 'failed') return;
      store.setState({ saveState: 'unsaved' });
      await run();
    },
    async loadNewer() {
      const id = store.getState().layoutId;
      if (id === null) return;
      const answer = await api.load(id);
      if (disposed || !answer.ok) return;
      options.replaceDocument(answer.doc, { title: answer.title, docVersion: answer.docVersion, saveState: 'saved' });
    },
    async keepMineAsCopy() {
      const state = store.getState();
      if (state.saveState !== 'conflict') return;
      // A layout of its own from here on: no id until the server gives it one.
      store.setState({ layoutId: null, docVersion: 0, title: options.copyTitle(state.title), saveState: 'unsaved' });
      await run();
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
