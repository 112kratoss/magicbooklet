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
import type { LayoutDoc } from './layout-doc-limits';
import { layoutFilmById } from './layout-film-frames';
import { layoutStudioAddress } from './layout-list';
import { openLayoutShot } from './layout-studio-commands';
import type { LayoutAssistantChange, LayoutSaveCoordinator } from './layout-studio-save-coordinator';
import { layoutExportIsUnfinished, type LayoutStudioStore } from './layout-studio-store';
import { LAYOUT_STUDIO_WORDS } from './layout-studio-words';

const WORDS = LAYOUT_STUDIO_WORDS.assistant;

const shotIdsOf = (doc: LayoutDoc | null): string[] => (doc?.scenes ?? []).flatMap((scene) => scene.shots.map((shot) => shot.id));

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
  /** A way to another layout, from an answer that names one. */
  link?: { href: string; label: string };
  /** The studio's own word beside the conversation (a change still to be shown): no turn of it, and not sent to a model. */
  aside?: boolean;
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
  saves: Pick<LayoutSaveCoordinator, 'ensureSaved' | 'takeAssistantChange'>;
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
   *
   * A key is one layout's: the one the message was first sent to (`layoutId`, with its title). Once
   * another layout is open (a copy the creator kept), the message is not sent under it again, and
   * not under a new key by itself either: the server would refuse the old key as spent, which there
   * does not mean that nothing was charged.
   */
  let last: { text: string; key: string | null; resent: boolean; layoutId: string | null; title: string } | null = null;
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
  const refuse = (problem: Exclude<Problem, 'limited' | 'accountBusy' | 'coolingDown'>, more: { retry?: boolean } = {}): void => say(WORDS.problems[problem], more);

  /** The earlier turns a model is given: what was said, and what was answered in words. */
  const history = (): LayoutAssistantTurn[] =>
    state.entries
      .filter((entry) => entry.tone !== 'refused' && !entry.aside && entry.text.trim() !== '')
      .map((entry) => ({ role: entry.role, text: entry.text }))
      .slice(-LAYOUT_ASSISTANT_LIMITS.historyTurns);

  /**
   * Takes the change the assistant made on the server. Where the studio cannot take it yet (a clip
   * being made, a save on its way, the choice a refused save brings), it is taken at the first
   * change of the studio's state that lets it be: the server already holds it, and a save from
   * here would only be told so. It waits for its own layout only: once another one is open (a
   * copy the creator kept meanwhile), it is let go, and `onEnd` says so. `outdated`: this page
   * cannot show it, and asks to be reloaded in place of the whole studio.
   */
  const take = async (
    change: LayoutAssistantChange & { layoutId: string; fromVersion: number },
    /** How a change that waited ended: shown after all, here by another way (the newer version loaded), or its layout no longer the open one. */
    onEnd: (how: 'shown' | 'here' | 'elsewhere') => void,
  ): Promise<'shown' | 'waiting' | 'elsewhere' | 'outdated'> => {
    stopWaiting?.();
    stopWaiting = null;
    const first = await saves.takeAssistantChange(change);
    if (first === 'taken') return 'shown';
    if (first === 'elsewhere' || first === 'outdated') return first;
    if (disposed) return 'waiting';
    let trying = false;
    const end = (how: 'shown' | 'here' | 'elsewhere'): void => {
      finish();
      if (!disposed) onEnd(how);
    };
    const again = (): void => {
      if (trying) return;
      const now = store.getState();
      if (now.layoutId !== change.layoutId || now.docVersion < change.fromVersion) return end('elsewhere');
      // It is here already: loaded as the newer version of a conflict, or taken some other way.
      if (now.docVersion >= change.docVersion) return end('here');
      trying = true;
      void saves.takeAssistantChange(change).then((result) => {
        trying = false;
        // `asked`: the choice is the creator's now, and what they choose ends the wait above.
        if (result === 'taken') end('shown');
        else if (result === 'elsewhere') end('elsewhere');
        else if (result === 'outdated') end('here');
      });
    };
    const stop = store.subscribe(again);
    // Not everything that frees the studio changes its state: a pointer held down in the view as
    // the answer came, and then let go. So it is offered again on a short timer too, for a while;
    // after that a change of the studio's state still brings it in. A change that has to be read
    // from the server (a repeat's) is offered a tenth as often: each offer is a request.
    const every = change.doc ? 1 : 10;
    let asked = 0;
    const timer = setInterval(() => {
      if (++asked > TAKE_AGAIN_TIMES) clearInterval(timer);
      else if (asked % every === 0) again();
    }, TAKE_AGAIN_MS);
    const finish = (): void => {
      stop();
      clearInterval(timer);
      if (stopWaiting === finish) stopWaiting = null;
    };
    stopWaiting = finish;
    return 'waiting';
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

  const answered = async (result: LayoutAssistantSendAnswer, sent: { layoutId: string; docVersion: number }): Promise<void> => {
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
          // Usually the page has the newer version already: an agent's change, followed while the
          // message was answered. Nothing is opened then, and Undo keeps every step.
          const here = store.getState();
          if (here.layoutId !== sent.layoutId) return refuse('moved');
          if (result.docVersion !== null && here.docVersion >= result.docVersion) return refuse('movedHere');
          // The page is behind the server, and sending again from here would be refused again. The
          // newer version is taken as any change made elsewhere is: one step of Undo, never over
          // something unsaved, and not while a clip is being made.
          const took = await saves.takeAssistantChange({
            docVersion: result.docVersion ?? here.docVersion + 1,
            layoutId: sent.layoutId,
            fromVersion: sent.docVersion,
            by: 'elsewhere',
          });
          if (disposed) return;
          return refuse(took === 'taken' ? 'movedLoaded' : took === 'asked' ? 'conflict' : took === 'later' ? 'movedBusy' : 'moved');
        }
        case 'limited':
          return say(WORDS.problems.limited(Math.max(1, Math.ceil(result.retryAfterSeconds / 60))));
        case 'coolingDown':
          return say(WORDS.problems.coolingDown(Math.max(1, Math.ceil(result.retryAfterSeconds / 60)), result.slow));
        case 'accountBusy':
          // Not out of credits, so no sheet is opened: the way to more is offered beside "Try again".
          shortfall = result.creditShortfall;
          return say(WORDS.problems.accountBusy(result.creditShortfall), { topUp: result.creditShortfall !== null });
        case 'notReady':
        case 'tooLarge':
        case 'signedOut':
          return refuse(result.reason, { retry: false });
        case 'refused':
          return refuse('refused', { retry: false });
        case 'keyUsed':
          return refuse('failed');
        default:
          return refuse(result.reason);
      }
    }
    const { answer } = result;
    if (answer.charge?.remainingCredits != null) tellBalance?.(answer.charge.remainingCredits);
    const credits = answer.charge && answer.charge.credits > 0 ? { credits: answer.charge.credits } : {};
    if (answer.outcome !== 'applied') {
      if (last) last.key = null;
      add({ role: 'assistant', text: answer.reply, ...(answer.outcome === 'not_applied' ? { tone: 'refused' as const, retry: true } : {}), ...credits });
      return;
    }
    // Where the page already has this version (an agent's later change was taken meanwhile, and
    // holds it), nothing is taken now and the newest step of Undo is not the assistant's.
    const behind = store.getState().docVersion < answer.docVersion;
    let answerId: number | null = null;
    let waitingId: number | null = null;
    const change = {
      docVersion: answer.docVersion,
      layoutId: sent.layoutId,
      fromVersion: sent.docVersion,
      ...(answer.layout ? { title: answer.layout.title, doc: answer.layout.doc, features: answer.layout.features } : {}),
    };
    // A shot the message asked for is opened as it arrives: the creator would else see nothing of it.
    const known = new Set(shotIdsOf(store.getState().doc));
    const openMade = (): void => {
      // Not over a film in Deliver: the panel and the clip stay on it, and so does the view.
      const { mode, doc, deliverFilmId } = store.getState();
      if (mode === 'deliver' && layoutFilmById(doc, deliverFilmId ?? '')) return;
      const made = shotIdsOf(doc).find((id) => !known.has(id));
      if (made !== undefined) openLayoutShot(store, made);
    };
    const took = await take(change, (how) => {
      if (how === 'shown') openMade();
      // The promise that it will show here is kept or void, so it is no longer made.
      const newest = state.entries.at(-1)?.id === waitingId || state.entries.at(-1)?.id === answerId;
      const undoable = how === 'shown' && newest;
      set({ entries: state.entries.filter((entry) => entry.id !== waitingId).map((entry) => (entry.id === answerId && undoable ? { ...entry, undoable: true } : entry)) });
      if (undoable) watchUndo();
      if (how === 'elsewhere') refuse('waitingElsewhere', { retry: false });
    });
    // The key is the message's until its change is here or waits to be: should taking it fail,
    // "Try again" is the same message, which the server answers without a second charge.
    if (last) last.key = null;
    if (disposed) return;
    const shown = took === 'shown';
    if (shown) openMade();
    answerId = add({
      role: 'assistant',
      text: answer.reply || WORDS.changedNoWords,
      ...(answer.applied.length > 0 ? { applied: answer.applied } : {}),
      ...(answer.problems.length > 0 ? { problems: answer.problems.map((problem) => problem.message) } : {}),
      ...credits,
      undoable: shown && behind,
    }).id;
    if (shown && behind) watchUndo();
    if (took === 'elsewhere') return refuse('waitingElsewhere', { retry: false });
    // The server holds the change; the studio shows it when it can, and says that it will. Still
    // waiting, that is: a change taken or let go in the meantime has said its own.
    if (took === 'waiting' && stopWaiting !== null && store.getState().saveState !== 'conflict') {
      waitingId = add({ role: 'assistant', text: WORDS.problems.waiting, aside: true }).id;
    }
  };

  const run = async (text: string, key: string): Promise<void> => {
    /** The message has left the page: from here on the server may have applied and charged it. */
    let asked = false;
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
      if (last && last.layoutId !== null && last.layoutId !== saved.layoutId) {
        // "Try again" in another layout than the message went to. It may have been applied and
        // charged there, so nothing is sent here in its name: said, with the way to that layout.
        const first = { id: last.layoutId, title: last.title };
        last = null;
        add({
          role: 'assistant',
          tone: 'refused',
          text: WORDS.sentElsewhere(first.title),
          link: { href: layoutStudioAddress({ kind: 'layout', id: first.id }), label: WORDS.openLayout(first.title) },
        });
        return;
      }
      if (last && last.layoutId === null) {
        last.layoutId = saved.layoutId;
        last.title = saved.title;
      }
      const sent = { layoutId: saved.layoutId, docVersion: saved.docVersion };
      asked = true;
      await answered(
        await options.send(
          sent.layoutId,
          // The message itself is the newest entry: the turns before it are the conversation.
          { message: text, docVersion: sent.docVersion, ...(saved.shotId ? { shotId: saved.shotId } : {}), history: turns.slice(0, -1) },
          key,
        ),
        sent,
      );
    } catch {
      // Before anything was sent, nothing was changed or charged. After that it is not known here:
      // an applied and charged answer may be what failed to show.
      if (!disposed) refuse(asked ? 'unknown' : 'failed');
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
    // The same key again is the same message: it stays the layout's it was first sent to.
    last = { text, key, resent, layoutId: last?.key === key ? last.layoutId : null, title: last?.key === key ? last.title : '' };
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
      // A press is the creator's: a key found spent is again sent once more by itself, so that no
      // press asks nobody.
      return begin(last.text, last.key ?? newKey(), false);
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
