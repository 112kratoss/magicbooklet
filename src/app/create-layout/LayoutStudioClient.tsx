'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { FileQuestion, MonitorUp, RefreshCw, TriangleAlert } from 'lucide-react';

import { useAuth } from '@/components/AuthProvider';
import { CreditTopUpHost } from '@/components/CreditTopUpSheet';
import { Button, StatusCallout } from '@/components/DesignSystem';
import { openCreditTopUp } from '@/lib/credit-top-up';
import { createLayoutDoc } from '@/lib/layout-doc';
import { AGENT_CONNECTED_KEY, agentConnectedAfter } from '@/lib/agent-connected-mark';
import { createLayoutAgentExport, type LayoutAgentExport } from '@/lib/layout-studio-agent-export';
import { createLayoutAgentFollower, type LayoutAgentFollower } from '@/lib/layout-studio-agent-follower';
import { createLayoutStudioAssistant, layoutAssistantIsOffered, type LayoutStudioAssistant } from '@/lib/layout-studio-assistant';
import { layoutLeaveReturnsToEntry, type LayoutStart, layoutStudioAddress, type LayoutStudioOpen } from '@/lib/layout-list';
import { createLayoutSessionFetch, type LayoutSession, type LayoutSessionFetch } from '@/lib/layout-session-fetch';
import { layoutSavesSettled, trackLayoutSave } from '@/lib/layout-saves-pending';
import {
  currentLayoutEntryPlace,
  forgetLayoutCreateKey,
  forgetLayoutShownOnLeave,
  keepLayoutCreateKey,
  keepLayoutMadeUnderKey,
  keepLayoutShownUnderGuard,
  LAYOUT_LEAVE_GUARD_KEY,
  layoutEntryIsLeaveQuestions,
  readLayoutCreateKey,
  storedLayoutEntryState,
  withLayoutCreateMark,
} from '@/lib/layout-studio-entry-state';
import { isLayoutStudioPageCommand, isLayoutStudioTransportCommand, runLayoutStudioCommand, runLayoutStudioEdit } from '@/lib/layout-studio-commands';
import { layoutCommandRepeats, layoutFieldTakesTyping, layoutStudioCommandFor, layoutStudioHearsKey, layoutStudioKeyTargetOf } from '@/lib/layout-studio-keymap';
import {
  buildSampleLayout,
  SAMPLE_LAYOUT_SCENE_ID,
  SAMPLE_LAYOUT_SHOT_ID,
  SAMPLE_LAYOUT_TITLE,
} from '@/lib/layout-studio-sample-scene';
import { createLayoutStudioApi } from '@/lib/layout-studio-api';
import { useLayoutAssistantStart } from '@/lib/use-layout-assistant-start';
import { createLayoutStudioController, type LayoutStudioController } from '@/lib/layout-studio-controller';
import { createLayoutDeliver, type LayoutDeliver } from '@/lib/layout-studio-deliver';
import { createLayoutStudioModal, type LayoutStudioModal } from '@/lib/layout-studio-modal';
import { createLayoutStudioPictures, type LayoutStudioPictures } from '@/lib/layout-studio-pictures';
import { createLayoutSaveCoordinator, layoutLeavingNeedsAnAnswer, type LayoutSaveCoordinator } from '@/lib/layout-studio-save-coordinator';
import { createLayoutStudioStore, creatorExportIsDrawing, initialLayoutStudioState, type LayoutStudioStore } from '@/lib/layout-studio-store';
import { holdForLeaveGuard, useLeaveGuard } from '@/lib/use-leave-guard';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { selectionSubjectIds } from '@/lib/layout-view-host';
import { LayoutStudioActionsProvider, LayoutStudioProvider } from '@/lib/use-layout-studio';

import { LAYOUT_STUDIO_FRAME_CLASS, LAYOUT_STUDIO_FRAME_STYLE, LAYOUT_STUDIO_SIDE_CLASS } from './layout-studio-frame';
import LayoutAgentExportNotice from './LayoutAgentExportNotice';
import LayoutAssistantPanel from './LayoutAssistantPanel';
import LayoutHelpPanel from './LayoutHelpPanel';
import LayoutSaveNotice from './LayoutSaveNotice';
import LayoutSceneOutline from './LayoutSceneOutline';
import LayoutDeliverPanel from './LayoutDeliverEntry';
import LayoutShootPanel from './LayoutShootPanel';
import LayoutStagePanel from './LayoutStagePanel';
import { STUDIO_SPLIT_STYLE, STUDIO_STACK_STYLE } from './layout-studio-styles';
import LayoutStudioBar from './LayoutStudioBar';
import LayoutTimeline from './LayoutTimeline';
import LayoutViewport from './LayoutViewport';

// The studio is for a laptop or a desktop: a wide page and a pointer that can aim.
const ROOMY_SCREEN = '(min-width: 1024px) and (any-pointer: fine)';

function subscribeToScreen(onChange: () => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => {};
  const query = window.matchMedia(ROOMY_SCREEN);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

const screenIsRoomy = (): boolean => (typeof window.matchMedia === 'function' ? window.matchMedia(ROOMY_SCREEN).matches : true);

export interface LayoutStudio {
  store: LayoutStudioStore;
  controller: LayoutStudioController;
  saves: LayoutSaveCoordinator;
  deliver: LayoutDeliver;
  /** Follows an agent's changes to the open layout, for an account an agent can act for. */
  follower: LayoutAgentFollower;
  /** The chat assistant. */
  assistant: LayoutStudioAssistant;
  /** The transform the keyboard holds: G, R or S, until it is kept or put back. */
  modal: LayoutStudioModal;
  /** Makes the clips an agent asks for, which the follower hears of. */
  agentExport: LayoutAgentExport;
  /** The creator's own pictures, for the looks. */
  pictures: LayoutStudioPictures;
  /** Carries the session on the studio's requests, for the account it was opened by. */
  requests: LayoutSessionFetch;
  /** The stored layout the page's address names, to be opened once the studio is up. */
  openId: string | null;
  /** What a new layout began as, or null for a stored one. */
  start: LayoutStart | null;
  /** Leaving was chosen at the leave question: forgets what this studio's history entries were kept as showing. */
  forgetEntries: (to: string | null) => void;
  /**
   * A new layout whose history entry carries a create key: it was changed here before, and its
   * first create may have landed. Asked about once, as the studio comes up.
   */
  resume: { key: string; start: ReturnType<typeof newLayoutState> } | null;
}

/** The history entry the page is on, as the create key's keeping needs it. */
const entryPlace = currentLayoutEntryPlace;

const BLANK_SCENE_ID = 'scene-1';
const BLANK_SHOT_ID = 'shot-1';

/** A new layout before anything is changed: the sample's finished shot, or one empty scene. */
function newLayoutState(from: LayoutStart) {
  if (from === 'sample') {
    return { title: SAMPLE_LAYOUT_TITLE, doc: buildSampleLayout(), sceneId: SAMPLE_LAYOUT_SCENE_ID, shotId: SAMPLE_LAYOUT_SHOT_ID };
  }
  const title = LAYOUT_STUDIO_WORDS.layouts.untitled;
  return {
    title,
    doc: createLayoutDoc({ docId: 'new-layout', name: title, sceneId: BLANK_SCENE_ID, shotId: BLANK_SHOT_ID }),
    sceneId: BLANK_SCENE_ID,
    shotId: BLANK_SHOT_ID,
  };
}

let pointerIsDown = false;

/**
 * Whether the creator is holding something (a drag in the view, a slider) or has typed something
 * that is not in the layout yet: neither is an edit so far, and a new document would undo it under
 * their hand. The studio's fields write to the layout when they are left, so what is typed and not
 * written differs from what the field was given. The library's search (`type="search"`) is no part
 * of the layout, and words left in it hold nothing back.
 */
function creatorIsMidGesture(): boolean {
  if (pointerIsDown) return true;
  const field = document.activeElement;
  // The assistant's box is a text area too, and is never one of these: React keeps its two values the same.
  const isWritten = field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement && (field.type === 'number' || field.type === 'text'));
  return isWritten && field.value !== field.defaultValue;
}

/**
 * Whether a second or two of a held layout would lose what the creator is doing: a drag, a number,
 * or a text they are typing in this window. A field left focused behind another window is not that,
 * and neither is the assistant's box (`layoutFieldTakesTyping`).
 */
function creatorIsAtWork(): boolean {
  if (creatorIsMidGesture()) return true;
  if (!document.hasFocus()) return false;
  return layoutFieldTakesTyping(document.activeElement);
}

/**
 * One studio: its store, the one writer of its document, and what stores it. It opens a stored
 * layout, or a new one (blank, or the sample), which is stored as a layout of the creator's own by
 * the first change they make to it.
 */
function createStudio(open: LayoutStudioOpen, session: LayoutSession | null, agentConnected: boolean, onStored?: (id: string) => void): LayoutStudio {
  const openId = open.kind === 'layout' ? open.id : null;
  const start = open.kind === 'new' ? open.from : null;
  // The entry of a new layout that was changed on an earlier visit (before a reload, or before
  // Back and Forward) carries that layout's create key: the layout may exist, holding the work.
  const resumeKey = open.kind === 'new' ? readLayoutCreateKey(entryPlace()) : null;
  const resume = open.kind === 'new' && resumeKey ? { key: resumeKey, start: newLayoutState(open.from) } : null;
  // The key the layout of this entry is made under, until that layout is stored.
  let entryCreateKey: string | null = resumeKey;
  // The key that layout was first stored under: what says, by that key, whose an entry is.
  let madeUnderKey: string | null = null;
  // The leave question's id a layout's address was last written under (`keepLayoutShownUnderGuard`).
  let shownUnderGuardId: string | null = null;
  // What the page's own history entry asks for. What the studio was opened as, until a layout's
  // address is written on that entry itself: a new layout first stored with no leave question
  // up. Written on the question's entry, it leaves the page's own entry as it was.
  let entryOpen: LayoutStudioOpen = open;
  const store = createLayoutStudioStore(
    initialLayoutStudioState(open.kind === 'layout' || resume ? { loadState: 'loading' } : newLayoutState(open.from)),
  );
  const controller = createLayoutStudioController(store);
  const modal = createLayoutStudioModal(store, (text, tone) => controller.announce(text, tone));
  const requests = createLayoutSessionFetch(session);
  const api = createLayoutStudioApi(requests.fetch);
  const saves = createLayoutSaveCoordinator({
    store,
    api,
    replaceDocument: controller.replaceDocument,
    takeDocument: (doc, patch, by) =>
      controller.takeDocument(
        doc,
        by === 'assistant' ? LAYOUT_STUDIO_WORDS.assistant.changed : by === 'agent' ? LAYOUT_STUDIO_WORDS.updatedByAgent : LAYOUT_STUDIO_WORDS.updatedElsewhere,
        patch,
      ),
    // A selection held by the keyboard is under the hand as a drag is.
    // So is one held by the view's handles, also where the window was left with the button down.
    isBusy: () => creatorIsMidGesture() || modal.active || controller.gizmoHeld,
    copyTitle: LAYOUT_STUDIO_WORDS.bar.copyTitle,
    // The address then names the layout, so a reload opens it and not a new one. The page is told
    // first, so it knows this studio by the new address; and the address is written by a state
    // without Next's own fields, which is how Next's router comes to hold it too (a state passed
    // on as it is would change the address bar alone, and the router would write the old address
    // back at its next commit).
    onStored: (id) => {
      const place = entryPlace();
      // The first time this entry's key has a layout: kept by the key, for the entry a leave
      // question may have left under this one, still saying "new".
      if (entryCreateKey) {
        keepLayoutMadeUnderKey(place, entryCreateKey, id);
        madeUnderKey = entryCreateKey;
      }
      entryCreateKey = null;
      // And every time the address is written on the leave question's entry: a layout first
      // stored, or kept as a copy, while leaving was being asked about.
      shownUnderGuardId = keepLayoutShownUnderGuard(place, id) ?? shownUnderGuardId;
      if (!layoutEntryIsLeaveQuestions(place)) entryOpen = { kind: 'layout', id };
      forgetLayoutCreateKey(place);
      onStored?.(id);
      window.history.replaceState(storedLayoutEntryState(window.history.state), '', layoutStudioAddress({ kind: 'layout', id }));
    },
    // Kept on the entry the new layout was opened on: read above when that entry is opened again.
    onCreateKey: (key) => {
      entryCreateKey = key;
      keepLayoutCreateKey(entryPlace(), key);
      window.history.replaceState(withLayoutCreateMark(window.history.state, key), '', window.location.href);
    },
  });
  const deliver = createLayoutDeliver({ store, api, saves, accountId: session?.user.id });
  const agentWords = LAYOUT_STUDIO_WORDS.agentExport;
  const agentExport = createLayoutAgentExport({
    store,
    api,
    deliver,
    // The assistant is the creator's work too: a message being answered, or its change still to be shown.
    isBusy: () => creatorIsAtWork() || modal.active || controller.gizmoHeld || assistant.isAtWork(),
    say: (outcome, askedBy) => controller.announce(agentWords[outcome](askedBy ?? agentWords.anAgent), outcome === 'failed' ? 'refused' : 'done'),
  });
  const follower = createLayoutAgentFollower({
    store,
    api,
    saves,
    offerExport: (request) => void agentExport.offer(request),
    connected: agentConnected,
    connectedAfter: agentConnectedAfter,
    // On a screen too small for the studio the page shows a notice in its place.
    isVisible: () => document.visibilityState === 'visible' && screenIsRoomy(),
  });
  const assistant = createLayoutStudioAssistant({
    store,
    saves,
    // By the studio's one api object, as every request of the studio's is.
    send: api.assistant,
    // A short balance is sold credits on the page, as the creators do (owner, 2026-11-02). The sheet
    // is opened for no run: a message costs what it uses, which is not known before it is asked.
    onOutOfCredits: () => openCreditTopUp(null),
  });
  const pictures = createLayoutStudioPictures(requests.fetch);
  // Leaving was chosen at the leave question, for the address this studio's own entry has now
  // (`entryOpen`, which is not what the studio was opened as once a new layout was stored): the
  // entry is taken at its address from here on, so the layout it names is the one that opens
  // there. Not for any other way out (another page, the list, Back): the studio stays this
  // entry's until the page it is left for is drawn.
  const forgetEntries = (to: string | null): void => {
    if (layoutLeaveReturnsToEntry(entryOpen, to)) forgetLayoutShownOnLeave(entryPlace(), shownUnderGuardId, madeUnderKey);
  };
  return { store, controller, saves, deliver, follower, assistant, modal, agentExport, pictures, requests, openId, start, resume, forgetEntries };
}

/** How long the bar's way back waits for a save before it goes all the same. */
const LEAVE_WAIT_MS = 4000;

export default function LayoutStudioClient({
  open,
  agentConnected = false,
  onStored,
}: {
  open: LayoutStudioOpen;
  /** Whether an agent can act for the account, read on the server as the page opened. Read once. */
  agentConnected?: boolean;
  /** Told the id a new layout is first stored under. Read once, as the studio is made. */
  onStored?: (id: string) => void;
}) {
  // One studio for this page, made once, from what the address asked for as the page opened:
  // nothing about it lives at module level. The page gives each layout a studio of its own (a key).
  const { session } = useAuth();
  const [studio] = useState(() => createStudio(open, session, agentConnected, onStored));
  useEffect(() => {
    studio.requests.hold(session);
    if (session) studio.follower.sessionChanged();
  }, [studio, session]);
  const { store, saves, follower, openId } = studio;

  // Leaving for another page of the app, by a link or by Back, asks first where it would lose
  // work: a save that was not stored and will not be by leaving, or a clip being drawn. The
  // app's own guard asks (`use-leave-guard.ts`): it holds links, Back, and a closed tab.
  const needsAnAnswer = useSyncExternalStore(
    store.subscribe,
    () => layoutLeavingNeedsAnAnswer(store.getState()),
    () => false,
  );
  const drawing = useSyncExternalStore(
    store.subscribe,
    // The creator's own: a clip for an agent is nothing they would lose by leaving.
    () => creatorExportIsDrawing(store.getState()),
    () => false,
  );
  const { leave } = useLeaveGuard({
    isDirty: needsAnAnswer || drawing,
    question: drawing && !needsAnAnswer ? LAYOUT_STUDIO_WORDS.leave.duringExport : LAYOUT_STUDIO_WORDS.leave.unsaved,
    historyKey: LAYOUT_LEAVE_GUARD_KEY,
    onLeave: studio.forgetEntries,
  });
  // A way out that is no link's own click. Asked about if the page is guarded now; else it steps
  // off the guard's entry, where there is one, and goes.
  const leaveStudio = useCallback(
    (navigate: () => void) => {
      if (!holdForLeaveGuard(navigate)) leave(navigate);
    },
    [leave],
  );
  const actions = useMemo(() => ({ ...studio, leaveStudio }), [studio, leaveStudio]);
  const loadState = useSyncExternalStore(store.subscribe, () => store.getState().loadState, () => store.getState().loadState);
  const mode = useSyncExternalStore(store.subscribe, () => store.getState().mode, () => store.getState().mode);

  useEffect(() => {
    const stop = saves.start();
    if (openId && store.getState().loadState === 'loading') void saves.open(openId);
    const resume = studio.resume;
    // Asked once, however often this effect runs (the coordinator takes the first call only), and
    // after a save an earlier studio sent as it was left: its create is the one being asked about.
    if (resume) void layoutSavesSettled(LEAVE_WAIT_MS).then(() => saves.resumeCreate(resume.key, resume.start));
    // Leaving the page sends what is unsaved, as a request the browser finishes after the page.
    // It is registered for whoever reads the list of layouts next, which waits for it.
    // What the keyboard holds is put back first: a copy that was being placed is not stored where
    // it was made, inside its original.
    const onLeave = () => {
      studio.modal.cancel();
      trackLayoutSave(saves.flush({ leaving: true }));
    };
    const onHidden = () => {
      if (document.visibilityState === 'hidden') onLeave();
    };
    // A closed tab or a reload ends requests, so it can lose what another page of the app would
    // not: a change waiting behind a save in flight, or one too large for the browser to finish
    // after the page. The browser asks first, in its own words. Where the guard above is up it
    // asks itself, and this stays quiet: two questions would follow a Back that leaves the site.
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      const state = store.getState();
      if (layoutLeavingNeedsAnAnswer(state) || creatorExportIsDrawing(state)) return;
      if (!saves.leavingLosesWork()) return;
      event.preventDefault();
      // Chrome before 119 and Safari ask only when this is set.
      event.returnValue = LAYOUT_STUDIO_WORDS.saveProblems.leave;
    };
    window.addEventListener('pagehide', onLeave);
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('pagehide', onLeave);
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('visibilitychange', onHidden);
      // Leaving for another page of the app (the list, by Back) fires no `pagehide`: what is
      // unsaved is sent now, before the coordinator stops listening.
      onLeave();
      stop();
    };
  }, [saves, store, openId, studio]);

  // An agent's changes are followed, and the clips it asks for heard of (layout-studio-agent-follower.ts).
  useEffect(() => {
    const stop = follower.start();
    const onVisibility = () => follower.visibilityChanged();
    const stopScreen = subscribeToScreen(onVisibility);
    // Fired by a write of another page of this browser: the consent page, in a window beside this one.
    const onStorage = (event: StorageEvent) => {
      if (event.key === AGENT_CONNECTED_KEY) follower.agentAllowed();
    };
    const onDown = () => {
      pointerIsDown = true;
    };
    const onUp = () => {
      pointerIsDown = false;
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('storage', onStorage);
    // Captured: the view stops some of its own presses on their way up.
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
    window.addEventListener('blur', onUp);
    return () => {
      stop();
      stopScreen();
      pointerIsDown = false;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
      window.removeEventListener('blur', onUp);
    };
  }, [follower]);
  // The assistant is offered once its price is set; the E2E server's studio offers it to its specs.
  const assistantOffered = layoutAssistantIsOffered(process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_E2E_AUTH_BYPASS === '1');
  const { assistant } = studio;
  const { updateCredits } = useAuth();
  // The app's own count of the balance is told what a message left of it. Started once for the
  // studio: `updateCredits` is new on every render of the app's provider, and is no reason to stop.
  useLayoutAssistantStart(assistant, updateCredits);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const assistantButtonRef = useRef<HTMLButtonElement | null>(null);
  const closeAssistant = useCallback(() => {
    setAssistantOpen(false);
    assistantButtonRef.current?.focus();
  }, []);
  const [helpOpen, setHelpOpen] = useState(false);
  const helpButtonRef = useRef<HTMLButtonElement | null>(null);
  const roomy = useSyncExternalStore(subscribeToScreen, screenIsRoomy, () => true);

  const closeHelp = useCallback(() => {
    setHelpOpen(false);
    helpButtonRef.current?.focus();
  }, []);

  const rootRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const root = rootRef.current;
    // Help is a dialog of its own outside the root: while it is open its keys are its own.
    if (!root || helpOpen) return;
    // Heard on the document, acted on only when pressed in the studio or with nothing focused: a
    // key pressed elsewhere in the app is not ours, and a key pressed before anything in the
    // studio has the focus (it goes to the body, never to the root) still is.
    /** Gives the focus to a field of the studio's, now or once the step that draws it is on the page. */
    const focusField = (name: string): void => {
      const find = (): boolean => {
        const field = root.querySelector<HTMLInputElement>(`[data-layout-studio-field="${name}"]`);
        if (!field) return false;
        field.focus();
        field.select?.();
        return true;
      };
      // The step that draws the field may not be on the page yet: asked again on each of the
      // next frames, so a letter typed straight after the key is typed into the field.
      let tries = 0;
      const again = (): void => {
        if (!find() && ++tries < 30) window.requestAnimationFrame(again);
      };
      if (!find()) window.requestAnimationFrame(again);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !layoutStudioHearsKey(event.target, root)) return;
      // A held transform hears every key first: its axis letters and its digits are other
      // things' keys, and none of them may remove, play or change step under the hand.
      if (studio.modal.active) {
        if (studio.modal.key({ key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey, repeat: event.repeat })) event.preventDefault();
        return;
      }
      const command = layoutStudioCommandFor(
        {
          key: event.key,
          code: event.code,
          shiftKey: event.shiftKey,
          altKey: event.altKey,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          isComposing: event.isComposing || event.keyCode === 229,
        },
        layoutStudioKeyTargetOf(document.activeElement),
      );
      if (!command) return;
      event.preventDefault();
      // A key held down steps and turns on; it removes, copies and hides once.
      if (event.repeat && !layoutCommandRepeats(command)) return;
      if (isLayoutStudioPageCommand(command)) {
        if (command.kind === 'openHelp') setHelpOpen(true);
        // A save that failed is tried again by this key, as by "Save again": `flush` sends only what is unsaved.
        else if (command.kind === 'saveNow') void (store.getState().saveState === 'failed' ? studio.saves.retry() : studio.saves.flush());
        // The name is Stage's to change: with one subject selected the step comes first, as for the library.
        else if (command.kind === 'rename') {
          if (selectionSubjectIds(store.getState().selection).length === 1 && studio.controller.enterMode('stage')) focusField('name');
        }
        // The library is Stage's: the step comes first, and its search takes the focus once drawn.
        else if (studio.controller.enterMode('stage')) focusField('library-search');
      } else if (isLayoutStudioTransportCommand(command)) runLayoutStudioCommand(store, command);
      else runLayoutStudioEdit(studio, command);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [store, studio, roomy, loadState, helpOpen]);

  if (!roomy) {
    return (
      <div className="flex h-screen items-center justify-center bg-[var(--ui-bg-page)] p-6" data-layout-studio="small-screen">
        <StatusCallout
          icon={MonitorUp}
          title={LAYOUT_STUDIO_WORDS.smallScreen.title}
          body={LAYOUT_STUDIO_WORDS.smallScreen.body}
          // The list of layouts works on any screen, and every way into the studio starts there.
          action={
            <Button variant="secondary" href={layoutStudioAddress(null)} prefetch={false}>
              {LAYOUT_STUDIO_WORDS.notFound.toLayouts}
            </Button>
          }
          className="max-w-xl"
        />
      </div>
    );
  }

  if (loadState === 'outdated') {
    return (
      <div className="flex h-screen items-center justify-center bg-[var(--ui-bg-page)] p-6" data-layout-studio="outdated">
        <StatusCallout
          icon={RefreshCw}
          title={LAYOUT_STUDIO_WORDS.outdated.title}
          body={LAYOUT_STUDIO_WORDS.outdated.body}
          action={
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" onClick={() => window.location.reload()}>
                {LAYOUT_STUDIO_WORDS.outdated.reload}
              </Button>
              <Button variant="secondary" href={layoutStudioAddress(null)} prefetch={false}>
                {LAYOUT_STUDIO_WORDS.notFound.toLayouts}
              </Button>
            </div>
          }
          className="max-w-xl"
        />
      </div>
    );
  }

  if (loadState === 'missing' || loadState === 'failed') {
    const words = loadState === 'missing' ? LAYOUT_STUDIO_WORDS.notFound : LAYOUT_STUDIO_WORDS.openFailed;
    return (
      <div className="flex h-screen items-center justify-center bg-[var(--ui-bg-page)] p-6" data-layout-studio={loadState}>
        <StatusCallout
          tone={loadState === 'missing' ? 'neutral' : 'danger'}
          icon={loadState === 'missing' ? FileQuestion : TriangleAlert}
          title={words.title}
          body={words.body}
          action={
            loadState === 'missing' ? (
              <Button variant="primary" href={layoutStudioAddress(null)} prefetch={false}>
                {LAYOUT_STUDIO_WORDS.notFound.toLayouts}
              </Button>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="primary"
                  onClick={() => {
                    // The layout the address names, or the one a new layout's first create turned out to have made.
                    const id = openId ?? store.getState().layoutId;
                    if (id) void saves.open(id);
                  }}
                >
                  {LAYOUT_STUDIO_WORDS.openFailed.retry}
                </Button>
                <Button variant="secondary" href={layoutStudioAddress(null)} prefetch={false}>
                  {LAYOUT_STUDIO_WORDS.notFound.toLayouts}
                </Button>
              </div>
            )
          }
          className="max-w-xl"
        />
      </div>
    );
  }

  return (
    <LayoutStudioProvider value={store}>
      <LayoutStudioActionsProvider value={actions}>
        <div
          ref={rootRef}
          className={LAYOUT_STUDIO_FRAME_CLASS}
          style={LAYOUT_STUDIO_FRAME_STYLE}
          data-layout-studio={loadState === 'loading' ? 'opening' : 'ready'}
        >
          <h1 className="sr-only">{LAYOUT_STUDIO_WORDS.pageTitle}</h1>
          <LayoutStudioBar
            onOpenHelp={() => setHelpOpen(true)}
            helpButtonRef={helpButtonRef}
            assistantOpen={assistantOffered ? assistantOpen : undefined}
            onToggleAssistant={() => setAssistantOpen((open) => !open)}
            assistantButtonRef={assistantButtonRef}
          />
          {/* Deliver's column does not scroll as one: its cards do, over its actions (LayoutDeliverPanel). */}
          <div
            className={LAYOUT_STUDIO_SIDE_CLASS}
            style={mode === 'deliver' ? STUDIO_SPLIT_STYLE : STUDIO_STACK_STYLE}
            data-layout-studio-side={mode}
          >
            {/* Deliver has no outline: its view is the clip, and nothing in it is selected or edited. */}
            {mode === 'deliver' ? (
              <LayoutDeliverPanel />
            ) : (
              <>
                <LayoutSceneOutline />
                {mode === 'shoot' ? <LayoutShootPanel /> : <LayoutStagePanel />}
              </>
            )}
          </div>
          <LayoutViewport
            overlay={
              <>
                <LayoutSaveNotice />
                {assistantOffered && assistantOpen ? <LayoutAssistantPanel onClose={closeAssistant} /> : null}
                <LayoutAgentExportNotice />
              </>
            }
          />
          <LayoutTimeline />
        </div>
        {helpOpen ? <LayoutHelpPanel onClose={closeHelp} /> : null}
        {/* The sheet a message with no credits for it opens. */}
        {assistantOffered ? <CreditTopUpHost /> : null}
      </LayoutStudioActionsProvider>
    </LayoutStudioProvider>
  );
}
