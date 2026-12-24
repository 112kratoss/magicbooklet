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
import { unknownLayoutFeatures } from './layout-features';
import { layoutPlaceIn, type LayoutPlace } from './layout-studio-history';
import {
  layoutSaveOutlivesPage,
  type LayoutLoadAnswer,
  type LayoutSaveAnswer,
  type LayoutSendOptions,
  type LayoutStudioApi,
} from './layout-studio-api';
import { layoutExportIsUnfinished, type LayoutSaveProblem, type LayoutStudioState, type LayoutStudioStore } from './layout-studio-store';

export const LAYOUT_SAVE_DEBOUNCE_MS = 1500;

export interface LayoutSaveCoordinatorOptions {
  store: LayoutStudioStore;
  api: Pick<LayoutStudioApi, 'create' | 'save' | 'load'>;
  /** Told the id a layout was first stored under, to put it in the page's address. */
  onStored?: (id: string) => void;
  /**
   * Told the key of a new layout as its first create is sent. The page keeps it with its place in
   * history, so the same new layout, opened again before that create was answered (a reload, Back
   * and then Forward), asks after the layout the create made in place of starting another.
   */
  onCreateKey?: (key: string) => void;
  /** Hands a loaded document to the document's owner, which starts its history over. */
  replaceDocument: (doc: LayoutDoc, patch: Partial<LayoutStudioState>) => void;
  /** Hands over a newer version an agent or the assistant made, for the document's owner to take as one undo step. */
  takeDocument?: (doc: LayoutDoc, patch: Partial<LayoutStudioState>, by: 'agent' | 'assistant' | 'elsewhere') => void;
  /** Whether the creator is in the middle of something a new document would take from under them. */
  isBusy?: () => boolean;
  /** What a copy kept beside a newer version is called. */
  copyTitle: (title: string) => string;
  /** A new UUID, for one new layout's creates. */
  newKey?: () => string;
  debounceMs?: number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

export interface LayoutAssistantChange {
  docVersion: number;
  title?: string;
  doc?: LayoutDoc;
  /** The features the document uses, by name, where the answer named them. */
  features?: readonly string[];
  /** The layout the change was made to. */
  layoutId?: string;
  /** The version of that layout the change was made from. */
  fromVersion?: number;
  by?: 'assistant' | 'elsewhere';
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
   * did not load, and the choice is still open. `outdated`: this page cannot show it, and asks to
   * be reloaded.
   */
  loadNewer(): Promise<'loaded' | 'missing' | 'failed' | 'outdated'>;
  /**
   * An agent took the layout to `docVersion` on the server. With nothing unsaved here the newer
   * version is loaded in place (`taken`). With something unsaved it is never replaced: the choice a
   * refused save would have brought comes up now (`asked`). `later`: nothing could be done yet (a
   * save in flight, a clip being drawn or stored, a drag, a load that failed), and it is to be told
   * again. `outdated`: the newer version uses something this page does not know, so the layout is
   * put away and the page asks to be reloaded.
   */
  takeAgentChange(docVersion: number): Promise<'taken' | 'asked' | 'later' | 'outdated'>;
  /**
   * The assistant took the layout to `docVersion`, at the creator's own asking. The same rules as
   * an agent's change: taken in place as one step of Undo, never over something unsaved, `later`
   * while nothing can be done. Its answer carries the document; where it does not (an answer
   * repeated from the ledger), the layout is read.
   *
   * A change belongs to one layout: with `layoutId`, and `fromVersion` (the version it was made
   * from), it is never taken by another layout, nor by this one at a version from before it. A
   * copy kept meanwhile is another layout. The answer is then `elsewhere`, for good. `by` names
   * whose change it is to Undo: the assistant's, or (`elsewhere`) one made in another place that
   * a refused message found.
   */
  takeAssistantChange(change: LayoutAssistantChange): Promise<'taken' | 'asked' | 'later' | 'elsewhere' | 'outdated'>;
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
   * Opens a new layout whose first create may already have landed, by that create's key: the
   * create is sent again with what a new layout starts as. Answered as a repeat, the layout exists
   * and holds the work: it is opened. Answered as made, it had not landed, and the layout made now
   * is this one. Unanswered, the page opens as new and keeps the key.
   */
  resumeCreate(key: string, start: { title: string; doc: LayoutDoc; sceneId: string | null; shotId: string | null }): Promise<void>;
  /**
   * Starts watching the layout for changes, and gives back what stops it. A page effect calls it:
   * it can be started again after it was stopped, as React does to every effect in development.
   */
  start(): () => void;
}

/**
 * Whether leaving the studio for another page of the app has to be asked about: what is open is
 * not stored, and leaving would not store it. A save that was refused, a layout that is gone, a
 * newer version waiting for a choice, a save that failed, and what was changed since a save failed
 * (`saveFailing`). A change that is only unsaved, or on its way, is not asked about: it is sent as
 * the studio goes, and another page does not end a request.
 */
export function layoutLeavingNeedsAnAnswer(state: Pick<LayoutStudioState, 'doc' | 'readOnly' | 'saveState'> & Partial<Pick<LayoutStudioState, 'saveFailing'>>): boolean {
  if (state.doc === null || state.readOnly) return false;
  if (state.saveState === 'failed' || state.saveState === 'conflict') return true;
  // An edit after a save that failed reads "unsaved" again, but nothing says the next try will
  // land: it is asked about until a save has.
  return state.saveFailing === true && (state.saveState === 'unsaved' || state.saveState === 'saving');
}

/** The version a layout is created at (`create_layout_project`): a later one was written by a save. */
const LAYOUT_FIRST_DOC_VERSION = 1;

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
  // The key came with the page (`resumeCreate`), not from a create this studio sent: a repeat
  // under it is a layout holding other work than what is open here.
  let keyResumed = false;
  let resumeAsked = false;
  // The key of the copy asked for after a conflict, kept until that copy is stored.
  let copyKey: string | null = null;
  let copying = false;
  // The saves that were sent from one version and got no answer: any of them may have landed.
  // Kept until a save from that version is answered, so that what was changed since is not taken
  // for somebody else's change. More than one, because a save sent as the page was hidden goes
  // without the older one being asked about first. Only a save that was really sent is listed:
  // an autosave that stopped at an older one's second failure never left the page.
  let unanswered: { layoutId: string; docVersion: number; sent: Array<{ doc: LayoutDoc; title: string }> } | null = null;
  const UNANSWERED_KEPT = 6;

  /**
   * A new layout gets its create's key at its first change, while the page is still on the entry
   * it was opened on, and the page is told then: sent a moment later, the create may go as the
   * page is left.
   */
  const claimCreateKey = (): void => {
    if (createKey !== null || store.getState().layoutId !== null) return;
    createKey = newKey();
    if (!disposed) options.onCreateKey?.(createKey);
  };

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
    if (creating) claimCreateKey();
    let fromVersion = sent.docVersion;
    let answer: LayoutSaveAnswer | null = null;
    const layoutId = sent.layoutId;
    const owed = layoutId !== null && unanswered && unanswered.layoutId === layoutId && unanswered.docVersion === sent.docVersion ? unanswered : null;
    // The saves from this version that got no answer, other than the one about to be sent.
    const others = owed ? owed.sent.filter((one) => one.doc !== doc || one.title !== sent.title) : [];
    // What is open goes before them where it is itself one of those saves (the server answers it
    // as stored if it is the one that landed, which asking about the others first would never
    // find out), and as the page is left.
    const openFirst = Boolean(sendOptions?.leaving) || (owed !== null && others.length < owed.sent.length);
    /** What is open was sent and got no answer: it may have landed. */
    let openLost = false;
    /**
     * Asks about the saves that got no answer, newest first, until the server takes one: it
     * answers a save it already holds as stored, and stores one that never arrived. The version
     * to save from then, or the answer that ends this save (somebody else did change the layout,
     * or the server is still not answering).
     */
    const settleOwed = async (id: string): Promise<{ from: number } | { answer: Extract<LayoutSaveAnswer, { ok: false }> }> => {
      let conflict: Extract<LayoutSaveAnswer, { ok: false }> | null = null;
      for (const one of [...others].reverse()) {
        const again = await api.save(id, { docVersion: sent.docVersion, doc: named(one.doc, one.title) }, sendOptions);
        if (again.ok) return { from: again.docVersion };
        // Turned down, so it never landed (too large, say, and since made smaller); a conflict
        // says this one is not what the layout holds, and another of them may be.
        if (again.reason === 'refused') continue;
        if (again.reason === 'conflict') {
          conflict = again;
          continue;
        }
        return { answer: again };
      }
      return conflict ? { answer: conflict } : { from: sent.docVersion };
    };
    const settled = (from: number): void => {
      unanswered = null;
      fromVersion = from;
      if (from !== sent.docVersion) store.setState({ docVersion: from });
    };
    const sendOpen = async (): Promise<LayoutSaveAnswer> => {
      const answered = await (layoutId === null
        ? api.create({ title: sent.title, doc: named(doc, sent.title) }, { ...sendOptions, idempotencyKey: createKey ?? undefined })
        : api.save(layoutId, { docVersion: fromVersion, doc: named(doc, sent.title) }, sendOptions));
      openLost = !answered.ok && answered.reason === 'failed';
      return answered;
    };

    if (layoutId !== null && others.length > 0 && !openFirst) {
      // A save from this version got no answer, and the layout has been changed since. If it
      // landed, a save of what is open now would be answered as a conflict with the creator's own
      // work. So it is asked about first, and the next save is made from where that leaves it.
      const first = await settleOwed(layoutId);
      if ('from' in first) settled(first.from);
      else answer = first.answer;
    }
    answer ??= await sendOpen();
    if (layoutId !== null && others.length > 0 && openFirst && !answer.ok && answer.reason === 'conflict') {
      // As the page is left what is open goes first: of a page that is closing only the request
      // begun now outlives it, and that one has to carry the newest work. But "left" is also a
      // tab put behind another, and a page left inside the app, whose script lives on: there a
      // conflict may be with the creator's own earlier save, which is asked about now.
      const first = await settleOwed(layoutId);
      if ('answer' in first) {
        // Still a conflict, or no answer to the question: then that, and not a conflict nobody
        // has confirmed, is how this save ended, and the saves stay to be asked about.
        answer = first.answer;
      } else if (first.from !== sent.docVersion) {
        settled(first.from);
        answer = await sendOpen();
      }
    }
    if (answer.ok) {
      unanswered = null;
      const resumed = creating && keyResumed;
      if (creating) {
        createKey = null;
        keyResumed = false;
      }
      // A repeated create is answered with the layout as it stands. Made by this studio's own
      // earlier try, it stands at its first version; any later one was written by somebody else
      // (another tab, an agent), and a save from it would go over their work unseen.
      const movedOn = creating && answer.replayed && answer.docVersion > LAYOUT_FIRST_DOC_VERSION;
      if ((resumed && answer.replayed) || movedOn) {
        // The layout this key made exists, with work the page that made it was showing. What is
        // open here is something else: the creator chooses, as for any newer version.
        cancelTimer();
        store.setState({ layoutId: answer.id, docVersion: answer.docVersion, saveState: 'conflict', saveProblem: null, saveFailing: false });
        if (!disposed) options.onStored?.(answer.id);
        return;
      }
      const now = store.getState();
      // What was edited while the save flew is not stored yet. Nor, for all this answer says, is
      // what a repeated create carried: the layout was made by an earlier try, with what was open then.
      const stale = creating && answer.replayed;
      const settled = now.doc === doc && !stale;
      // Kept also once the studio has stopped: a studio left in the middle of a save still owes
      // what was changed during it, and that save is made from the version this one reached
      // (`flush`, as the page is left, waits for this answer and then sends the rest).
      store.setState({ layoutId: answer.id, docVersion: answer.docVersion, saveState: settled ? 'saved' : 'unsaved', saveFailing: false });
      // The page that was left is another page now: its address is not this layout's to set, and
      // nothing is scheduled for a studio nobody is in.
      if (disposed) return;
      if (creating) options.onStored?.(answer.id);
      if (!settled) schedule(stale ? 0 : debounceMs);
      return;
    }
    // Nothing is known of a save that was not answered: it may have landed.
    // Kept under the version it was sent from, which after an older one was settled is one on
    // from the version the store held when this began; beside any other from that version.
    if (openLost && layoutId !== null) {
      const same = unanswered !== null && unanswered.layoutId === layoutId && unanswered.docVersion === fromVersion ? unanswered.sent : [];
      const all = same.some((one) => one.doc === doc && one.title === sent.title) ? same : [...same, { doc, title: sent.title }];
      // Past the most that are kept, the oldest stays (sent while the network still worked, it
      // is the likeliest to have landed) with the newest.
      unanswered = { layoutId, docVersion: fromVersion, sent: all.length > UNANSWERED_KEPT ? [all[0]!, ...all.slice(1 - UNANSWERED_KEPT)] : all };
    }
    // A conflict or a layout that is gone settles what became of them. A save that was turned
    // down says nothing of the others: they stay, unless they were asked about before it.
    if (answer.reason !== 'failed' && answer.reason !== 'refused') unanswered = null;
    if (disposed) return;
    if (answer.reason === 'conflict') {
      cancelTimer();
      store.setState({ saveState: 'conflict', saveProblem: null, saveFailing: false });
      return;
    }
    // For a layout that is gone too: no save of it can land, and an edit would else read as
    // merely unsaved and be left without a word.
    store.setState({ saveState: 'failed', saveProblem: problemOf(answer), saveFailing: true });
  };

  /** One save at a time: a caller that arrives during one waits for it, then sends what is left. */
  const run = async (sendOptions?: LayoutSendOptions): Promise<void> => {
    // `while`, not `if`: of two callers that waited on one save, the first to wake starts the
    // next, and the second waits for that one too (it would else return while it flies, and a
    // caller that asked whether the layout is saved would be told no).
    while (inFlight) await inFlight;
    if (store.getState().saveState !== 'unsaved') return;
    cancelTimer();
    inFlight = sendOnce(sendOptions).finally(() => {
      inFlight = null;
    });
    await inFlight;
  };

  /**
   * Whether a document from the server uses something this page's code does not know. If so the
   * layout is put away and the page asks to be reloaded: it would play it wrongly, refuse every
   * edit of it and export a wrong clip. Nothing is unsaved then (the callers see to that), so
   * nothing holds the reload back.
   */
  const cannotShow = (from: { docVersion: number; features?: readonly string[] }): boolean => {
    if (unknownLayoutFeatures(from.features).length === 0) return false;
    cancelTimer();
    unanswered = null;
    store.setState({
      loadState: 'outdated',
      doc: null,
      docVersion: from.docVersion,
      selection: null,
      tool: null,
      playing: false,
      saveState: 'saved',
      saveProblem: null,
      saveFailing: false,
    });
    return true;
  };

  const openStored = async (id: string): Promise<LayoutLoadAnswer> => {
    store.setState({ loadState: 'loading' });
    const answer = await api.load(id);
    if (disposed) return answer;
    if (!answer.ok) {
      store.setState({ loadState: answer.reason });
      return answer;
    }
    if (cannotShow(answer)) return answer;
    const scene = answer.doc.scenes[0];
    options.replaceDocument(answer.doc, {
      loadState: 'ready',
      title: answer.title,
      layoutId: answer.id,
      docVersion: answer.docVersion,
      saveState: 'saved',
      saveProblem: null,
      saveFailing: false,
      sceneId: scene?.id ?? null,
      shotId: scene?.shots[0]?.id ?? null,
    });
    return answer;
  };

  /**
   * The scene and the shot that are open, where a newer version still has them: it may have been
   * written by an agent, which can delete a shot or a scene.
   */
  const placeIn = (doc: LayoutDoc): LayoutPlace => layoutPlaceIn(doc, store.getState());

  /** What can be done now about a version an agent made: take it, ask the creator, or neither yet. */
  const standing = (): 'free' | 'unsaved' | 'later' => {
    const state = store.getState();
    // A save in flight may be what moved the layout on, and its own answer says whether it was refused.
    if (disposed || inFlight || state.readOnly || layoutExportIsUnfinished(state) || options.isBusy?.()) return 'later';
    if (state.saveState === 'unsaved' || (state.saveState === 'failed' && state.saveProblem?.kind !== 'missing')) return 'unsaved';
    return state.saveState === 'saved' ? 'free' : 'later';
  };
  const askAboutNewer = (): 'asked' => {
    cancelTimer();
    store.setState({ saveState: 'conflict', saveProblem: null });
    return 'asked';
  };

  return {
    async takeAgentChange(docVersion) {
      const id = store.getState().layoutId;
      if (id === null || !options.takeDocument) return 'later';
      // Kept, so that what holds it back can say that it waits.
      const heard = store.getState().agentChange;
      if (heard?.layoutId !== id || heard.docVersion !== docVersion) store.setState({ agentChange: { layoutId: id, docVersion } });
      const before = standing();
      if (before === 'later') return 'later';
      if (store.getState().docVersion >= docVersion) return 'taken';
      if (before === 'unsaved') return askAboutNewer();
      const answer = await api.load(id);
      // The creator may have gone on working while it loaded, and what they did stays.
      const after = standing();
      if (!answer.ok || after === 'later' || store.getState().layoutId !== id) return 'later';
      if (after === 'unsaved') return askAboutNewer();
      // A save of their own landed meanwhile, or a version still older came back.
      if (answer.docVersion <= store.getState().docVersion) return 'later';
      if (cannotShow(answer)) return 'outdated';
      options.takeDocument(
        answer.doc,
        { title: answer.title, docVersion: answer.docVersion, saveState: 'saved', saveProblem: null, ...placeIn(answer.doc) },
        'agent',
      );
      return 'taken';
    },
    async takeAssistantChange(change) {
      const id = store.getState().layoutId;
      if (id === null || !options.takeDocument) return 'later';
      // Another layout is open (a copy the creator kept), or this one from before the change's own beginning.
      const elsewhere = (): boolean =>
        (change.layoutId !== undefined && store.getState().layoutId !== change.layoutId) ||
        (change.fromVersion !== undefined && store.getState().docVersion < change.fromVersion);
      if (elsewhere()) return 'elsewhere';
      if (store.getState().docVersion >= change.docVersion) return 'taken';
      const before = standing();
      if (before === 'later') return 'later';
      if (before === 'unsaved') return askAboutNewer();
      let taken: { doc: LayoutDoc; title: string; docVersion: number; features?: readonly string[] } | null =
        change.doc && change.title !== undefined ? { doc: change.doc, title: change.title, docVersion: change.docVersion, features: change.features } : null;
      if (taken === null) {
        const answer = await api.load(id);
        if (elsewhere()) return 'elsewhere';
        const after = standing();
        if (!answer.ok || after === 'later' || store.getState().layoutId !== id) return 'later';
        if (after === 'unsaved') return askAboutNewer();
        if (answer.docVersion <= store.getState().docVersion) return 'later';
        taken = answer;
      }
      if (cannotShow(taken)) return 'outdated';
      options.takeDocument(
        taken.doc,
        { title: taken.title, docVersion: taken.docVersion, saveState: 'saved', saveProblem: null, ...placeIn(taken.doc) },
        change.by ?? 'assistant',
      );
      return 'taken';
    },
    async flush(sendOptions) {
      const state = store.getState();
      if (sendOptions?.leaving && state.saveState === 'failed' && state.saveProblem?.kind === 'failed') {
        store.setState({ saveState: 'unsaved', saveProblem: null });
      }
      // `run` waits for a save in flight and then sends what it left unsaved.
      if (store.getState().saveState === 'unsaved' || inFlight) await run(sendOptions);
      // A create answered as a repeat stored nothing of what is open, and in a studio that has
      // been left no timer sends it: it goes now, from the version the repeat named.
      const left = store.getState();
      if (sendOptions?.leaving && left.saveState === 'unsaved' && left.layoutId !== null && state.layoutId === null) await run(sendOptions);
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
        store.setState({ saveState: 'failed', saveProblem: { kind: 'missing' }, saveFailing: true });
        return 'missing';
      }
      if (cannotShow(answer)) return 'outdated';
      unanswered = null;
      options.replaceDocument(answer.doc, {
        title: answer.title,
        docVersion: answer.docVersion,
        saveState: 'saved',
        saveProblem: null,
        saveFailing: false,
        ...placeIn(answer.doc),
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
      unanswered = null;
      // A repeated copy that has moved on since it was made was changed by somebody else: see `sendOnce`.
      const movedOn = answer.replayed && answer.docVersion > LAYOUT_FIRST_DOC_VERSION;
      const settled = store.getState().doc === doc && !answer.replayed;
      store.setState({
        layoutId: answer.id,
        docVersion: answer.docVersion,
        title,
        saveState: movedOn ? 'conflict' : settled ? 'saved' : 'unsaved',
        saveProblem: null,
        saveFailing: false,
      });
      options.onStored?.(answer.id);
      if (!settled && !movedOn) schedule(answer.replayed ? 0 : debounceMs);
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
    open: openStored,
    async resumeCreate(key, start) {
      // Once for a studio: an effect that runs twice asks once.
      if (resumeAsked) return;
      resumeAsked = true;
      store.setState({ loadState: 'loading' });
      const asNew = (patch: Partial<LayoutStudioState>): void =>
        options.replaceDocument(start.doc, { loadState: 'ready', title: start.title, sceneId: start.sceneId, shotId: start.shotId, saveProblem: null, ...patch });
      const answer = await api.create({ title: start.title, doc: named(start.doc, start.title) }, { idempotencyKey: key });
      if (disposed) return;
      if (!answer.ok) {
        // Unanswered, or turned down: the page opens as new. The key stays this layout's, and a
        // create under it that is answered as a repeat becomes a choice (`sendOnce`).
        createKey = key;
        keyResumed = true;
        asNew({ layoutId: null, docVersion: 0, saveState: 'local' });
        return;
      }
      options.onStored?.(answer.id);
      if (answer.replayed) {
        // The first create landed: the layout is there, with the work that was sent with it and after.
        // Named before it is read, so that a read that fails can be tried again by its id.
        store.setState({ layoutId: answer.id });
        await openStored(answer.id);
        return;
      }
      asNew({ layoutId: answer.id, docVersion: answer.docVersion, saveState: 'saved' });
    },
    start() {
      disposed = false;
      const unsubscribe = store.subscribe((state, previous) => {
        if (state.doc !== previous.doc && state.saveState === 'unsaved' && !state.readOnly) {
          claimCreateKey();
          schedule();
        }
      });
      // A change made before anything watched (or while nothing did) is still owed a save.
      if (store.getState().saveState === 'unsaved') {
        claimCreateKey();
        schedule();
      }
      return () => {
        disposed = true;
        cancelTimer();
        unsubscribe();
      };
    },
  };
}
