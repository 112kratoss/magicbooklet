// The chat assistant as the studio holds it: the conversation, and what sending a message does.
//
// A message changes the stored layout on the server, so the page saves first and names the version
// it saved; while the assistant works nothing is edited (`assistantBusy`, which the controller
// holds edits by), so its answer is a change to exactly what is on the screen. The changed layout
// is taken as an agent's change is, by the save coordinator: one step that Undo takes back, never
// over something unsaved. No React, no DOM.
//
// The conversation lives here and nowhere else: it is sent with each message and is gone when the
// studio is left.
import { isLayoutAssistantPricing, LAYOUT_ASSISTANT_LIMITS, LAYOUT_ASSISTANT_PRICING, type LayoutAssistantTurn } from './layout-assistant';
import type { LayoutAssistantSend, LayoutAssistantSendAnswer } from './layout-assistant-client';
import type { LayoutSaveCoordinator } from './layout-studio-save-coordinator';
import { layoutExportIsUnfinished, type LayoutStudioStore } from './layout-studio-store';
import { LAYOUT_STUDIO_WORDS } from './layout-studio-words';

const WORDS = LAYOUT_STUDIO_WORDS.assistant;

/**
 * Whether the studio offers the assistant: once its price is set (layout-assistant.ts). Until then
 * no way to it is drawn, and its route answers that it is not ready. `forTests` is the E2E
 * server's switch, which a production build never has.
 */
export function layoutAssistantIsOffered(forTests = false): boolean {
  return isLayoutAssistantPricing(LAYOUT_ASSISTANT_PRICING) || forTests;
}

export interface LayoutAssistantEntry {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  /** A message that was not answered, or an answer that changed nothing against the creator's wish. */
  tone?: 'refused';
  /** What each operation did, for an answer that changed the layout. */
  applied?: string[];
  /** What the open shot's report finds wrong after the change. */
  problems?: string[];
  /** What the message cost, once it is charged. */
  credits?: number;
  /** The change this answer made is the newest step of Undo. */
  undoable?: boolean;
  /** The message can be sent again as it is. */
  retry?: boolean;
  /** More credits would let the message through: the page offers its top-up. */
  topUp?: boolean;
}

export interface LayoutStudioAssistantState {
  entries: LayoutAssistantEntry[];
  /** A message is on its way or being answered. */
  pending: boolean;
}

export interface LayoutStudioAssistant {
  getState(): LayoutStudioAssistantState;
  subscribe(listener: () => void): () => void;
  /** Sends what the creator typed. False when it was not taken: empty, or one is already being answered. */
  send(text: string): boolean;
  /** Sends the last message again, after an answer that said it could be. */
  retry(): boolean;
  /** Opens the page's top-up, from an answer that offered one. */
  topUp(): void;
  /**
   * Whether a message is being answered, or its change is made on the server and still waits to
   * be shown here. Part of what the studio calls "at work": an agent's clip does not begin then.
   */
  isAtWork(): boolean;
  /**
   * Begins, and gives back what stops it. A page effect calls it: it can be started again after it
   * was stopped, as React does to every effect in development. `tell` is told the balance after a
   * charge, for the page's own count of it.
   */
  start(tell?: { balance?: (remainingCredits: number) => void }): () => void;
}

export interface LayoutStudioAssistantOptions {
  store: LayoutStudioStore;
  saves: Pick<LayoutSaveCoordinator, 'ensureSaved' | 'takeAssistantChange' | 'loadNewer'>;
  send: LayoutAssistantSend;
  /** A new UUID, one for each message. */
  newKey?: () => string;
  /** A message the account has no credits for: the page offers a top-up. */
  onOutOfCredits?: (need: { cost: number; balance: number }) => void;
}

type Problem = keyof typeof WORDS.problems;

export function createLayoutStudioAssistant(options: LayoutStudioAssistantOptions): LayoutStudioAssistant {
  const { store, saves } = options;
  const newKey = options.newKey ?? (() => crypto.randomUUID());
  let state: LayoutStudioAssistantState = { entries: [], pending: false };
  const listeners = new Set<() => void>();
  let nextId = 1;
  let disposed = true;
  let tellBalance: ((remainingCredits: number) => void) | undefined;
  /** The last message sent, and the key it went under while its answer may still be had by it. */
  /**
   * The newest message and its key. The key is the message's for every retry of the same words,
   * whatever the refusal was: the server knows what a key did (it answers a message it already
   * applied and charged with that answer), and a new key would be a new message, applied and
   * charged again. It is let go only when an answer came, or when the server says it is spent.
   */
  let last: { text: string; key: string | null; resent: boolean } | null = null;
  /** The server said the message's key is spent and nothing was charged: it goes again under a new one, once, by itself. */
  let resend = false;
  /** A waiting change is offered to the studio again this often without a change of its state, this many times (a minute). */
  const TAKE_AGAIN_MS = 500;
  const TAKE_AGAIN_TIMES = 120;
  /** A change made on the server that the studio could not take yet, and what stops waiting for the moment it can. */
  let stopWaiting: (() => void) | null = null;
  /** What stops watching for the edit that makes the assistant's change no longer the next step of Undo. */
  let stopWatchingUndo: (() => void) | null = null;

  const set = (patch: Partial<LayoutStudioAssistantState>): void => {
    state = { ...state, ...patch };
    for (const listener of [...listeners]) listener();
  };
  const add = (entry: Omit<LayoutAssistantEntry, 'id'>): LayoutAssistantEntry => {
    const added = { ...entry, id: nextId++ };
    // Only the newest answer's change is the next step of Undo, and only the newest message is sent again.
    set({
      entries: [
        ...state.entries.map((earlier) => (earlier.undoable || earlier.retry || earlier.topUp ? { ...earlier, undoable: false, retry: false, topUp: false } : earlier)),
        added,
      ],
    });
    return added;
  };
  /** How many more credits would send the message that something else is holding up, where the server said. */
  let shortfall: number | null = null;
  /** A message that was not sent or not answered, in the studio's words. */
  const say = (text: string, { retry = true, topUp = false }: { retry?: boolean; topUp?: boolean } = {}): void => {
    add({ role: 'assistant', tone: 'refused', text, retry, ...(topUp ? { topUp } : {}) });
  };
  const refuse = (problem: Exclude<Problem, 'limited' | 'accountBusy' | 'coolingDown' | 'movedLoaded'>, more: { retry?: boolean } = {}): void => say(WORDS.problems[problem], more);

  /** The earlier turns a model is given: what was said, and what was answered in words. */
  const history = (): LayoutAssistantTurn[] =>
    state.entries
      .filter((entry) => entry.tone !== 'refused' && entry.text.trim() !== '')
      .map((entry) => ({ role: entry.role, text: entry.text }))
      .slice(-LAYOUT_ASSISTANT_LIMITS.historyTurns);

  /**
   * Takes the change the assistant made on the server. Where the studio cannot take it yet (a clip
   * being made, a save on its way), it is taken at the first change of the studio's state that
   * lets it be: the server already holds it, and a save from here would only be told so.
   */
  const take = async (
    change: { docVersion: number; title?: string; doc?: Parameters<LayoutSaveCoordinator['takeAssistantChange']>[0]['doc'] },
    /** The change was shown after all, later than its answer. */
    onShownLater: () => void,
  ): Promise<boolean> => {
    stopWaiting?.();
    stopWaiting = null;
    const taken = await saves.takeAssistantChange(change);
    if (taken !== 'later' || disposed) return taken === 'taken';
    let trying = false;
    const again = (): void => {
      if (trying) return;
      // It is here already: loaded as the newer version of a conflict, or taken some other way.
      if (store.getState().docVersion >= change.docVersion) return finish();
      trying = true;
      void saves.takeAssistantChange(change).then((result) => {
        trying = false;
        if (result === 'later') return;
        finish();
        if (result === 'taken' && !disposed) onShownLater();
      });
    };
    const stop = store.subscribe(again);
    // Not everything that frees the studio changes its state: a pointer held down in the view as
    // the answer came, and then let go. So it is offered again on a short timer too, for a while;
    // after that a change of the studio's state still brings it in.
    let asked = 0;
    const timer = setInterval(() => {
      if (++asked > TAKE_AGAIN_TIMES) clearInterval(timer);
      else again();
    }, TAKE_AGAIN_MS);
    const finish = (): void => {
      stop();
      clearInterval(timer);
      if (stopWaiting === finish) stopWaiting = null;
    };
    stopWaiting = finish;
    return false;
  };

  /** "Undo this" undoes the newest step: once anything else changes the document it is no longer this. */
  const watchUndo = (): void => {
    stopWatchingUndo?.();
    stopWatchingUndo = store.subscribe((now, previous) => {
      if (now.doc === previous.doc) return;
      stopWatchingUndo?.();
      stopWatchingUndo = null;
      if (state.entries.some((entry) => entry.undoable)) set({ entries: state.entries.map((entry) => (entry.undoable ? { ...entry, undoable: false } : entry)) });
    });
  };

  const answered = async (result: LayoutAssistantSendAnswer): Promise<void> => {
    // An answer to a studio that is gone is nobody's: the layout it changed is read when it is opened again.
    if (disposed) return;
    if (!result.ok) {
      if (result.reason === 'keyUsed' && last) {
        last.key = null;
        if (!last.resent) {
          // Nothing is said: the message is on its way again as soon as this try has ended.
          last.resent = true;
          resend = true;
          return;
        }
      }
      switch (result.reason) {
        case 'credits':
          refuse('credits');
          options.onOutOfCredits?.({ cost: result.requiredCredits, balance: result.remainingCredits ?? 0 });
          if (result.remainingCredits !== null) tellBalance?.(result.remainingCredits);
          return;
        case 'moved': {
          // The page is behind the server: sending again from here would be refused again. Nothing
          // here is unsaved (it was stored before the message went), so the newer version is opened.
          const loaded = store.getState().saveState === 'saved' ? await saves.loadNewer() : 'failed';
          if (disposed) return;
          return say(loaded === 'loaded' ? WORDS.problems.movedLoaded : WORDS.problems.moved);
        }
        case 'limited':
          return say(WORDS.problems.limited(Math.max(1, Math.ceil(result.retryAfterSeconds / 60))));
        case 'coolingDown':
          return say(WORDS.problems.coolingDown(Math.max(1, Math.ceil(result.retryAfterSeconds / 60))));
        case 'accountBusy':
          // Not out of credits, so no sheet is opened: the way to more is offered beside "Try again".
          shortfall = result.creditShortfall;
          return say(WORDS.problems.accountBusy(result.creditShortfall), { topUp: result.creditShortfall !== null });
        case 'notReady':
        case 'tooLarge':
        case 'signedOut':
          return refuse(result.reason, { retry: false });
        case 'refused':
          return refuse('failed', { retry: false });
        case 'keyUsed':
          return refuse('failed');
        default:
          return refuse(result.reason);
      }
    }
    if (last) last.key = null;
    const { answer } = result;
    if (answer.charge?.remainingCredits != null) tellBalance?.(answer.charge.remainingCredits);
    const credits = answer.charge && answer.charge.credits > 0 ? { credits: answer.charge.credits } : {};
    if (answer.outcome !== 'applied') {
      add({ role: 'assistant', text: answer.reply, ...(answer.outcome === 'not_applied' ? { tone: 'refused' as const, retry: true } : {}), ...credits });
      return;
    }
    // Where the page already has this version (an agent's later change was taken meanwhile, and
    // holds it), nothing is taken now and the newest step of Undo is not the assistant's.
    const behind = store.getState().docVersion < answer.docVersion;
    let answerId: number | null = null;
    let waitingId: number | null = null;
    const shown = await take({ docVersion: answer.docVersion, ...(answer.layout ? { title: answer.layout.title, doc: answer.layout.doc } : {}) }, () => {
      // Shown after all: the promise is kept, so it is no longer made, and the change can be undone from here.
      const newest = state.entries.at(-1)?.id === waitingId || state.entries.at(-1)?.id === answerId;
      set({ entries: state.entries.filter((entry) => entry.id !== waitingId).map((entry) => (entry.id === answerId && newest ? { ...entry, undoable: true } : entry)) });
      if (newest) watchUndo();
    });
    if (disposed) return;
    answerId = add({
      role: 'assistant',
      text: answer.reply || WORDS.changedNoWords,
      ...(answer.applied.length > 0 ? { applied: answer.applied } : {}),
      ...(answer.problems.length > 0 ? { problems: answer.problems.map((problem) => problem.message) } : {}),
      ...credits,
      undoable: shown && behind,
    }).id;
    if (shown && behind) watchUndo();
    // The server holds the change; the studio shows it when it can, and says that it will.
    if (!shown && store.getState().saveState !== 'conflict') waitingId = add({ role: 'assistant', text: WORDS.problems.waiting }).id;
  };

  const run = async (text: string, key: string): Promise<void> => {
    try {
      const before = store.getState();
      if (before.loadState !== 'ready' || before.doc === null || before.readOnly) return refuse('readOnly', { retry: false });
      // An agent's clip is being drawn or sent: it is of the version that is open, and a message
      // would change it. One that still waits for the creator to be free is not in the way.
      if (before.agentExport !== null && before.agentExport.phase !== 'waiting') return refuse('agentClip');
      if (layoutExportIsUnfinished(before)) return refuse('exporting');
      // The server changes what it holds: it has to hold what is on the screen.
      if (!(await saves.ensureSaved())) return refuse(store.getState().saveState === 'conflict' ? 'conflict' : 'notStored');
      if (disposed) return;
      const saved = store.getState();
      if (saved.layoutId === null) return refuse('notStored');
      const turns = history();
      await answered(
        await options.send(
          saved.layoutId,
          // The message itself is the newest entry: the turns before it are the conversation.
          { message: text, docVersion: saved.docVersion, ...(saved.shotId ? { shotId: saved.shotId } : {}), history: turns.slice(0, -1) },
          key,
        ),
      );
    } catch {
      if (!disposed) refuse('failed');
    } finally {
      if (!disposed) {
        store.setState({ assistantBusy: false });
        set({ pending: false });
        if (resend) {
          resend = false;
          begin(text, newKey(), false, true);
        }
      }
    }
  };

  const begin = (text: string, key: string, show: boolean, resent = false): boolean => {
    if (state.pending || disposed) return false;
    last = { text, key, resent };
    if (show) add({ role: 'user', text });
    set({ pending: true });
    store.setState({ assistantBusy: true });
    void run(text, key);
    return true;
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    isAtWork: () => state.pending || stopWaiting !== null,
    topUp() {
      // The need is the credits the server said would let the message through now.
      if (shortfall !== null) options.onOutOfCredits?.({ cost: shortfall, balance: 0 });
    },
    send(text) {
      const said = text.trim();
      if (said === '' || [...said].length > LAYOUT_ASSISTANT_LIMITS.messageCharacters) return false;
      return begin(said, newKey(), true);
    },
    retry() {
      if (!last || !state.entries.some((entry) => entry.retry)) return false;
      // The refusal is taken away: the message is being tried again, and its answer takes its place.
      if (state.pending) return false;
      set({ entries: state.entries.filter((entry) => !entry.retry) });
      return begin(last.text, last.key ?? newKey(), false, last.resent);
    },
    start(tell) {
      disposed = false;
      tellBalance = tell?.balance;
      return () => {
        disposed = true;
        tellBalance = undefined;
        stopWaiting?.();
        stopWaiting = null;
        stopWatchingUndo?.();
        stopWatchingUndo = null;
        // A message still being answered is not waited for by a studio that is gone.
        if (store.getState().assistantBusy) store.setState({ assistantBusy: false });
        if (state.pending) set({ pending: false });
      };
    },
  };
}
