'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { FileQuestion, MonitorUp, TriangleAlert } from 'lucide-react';

import { Button, StatusCallout } from '@/components/DesignSystem';
import { isLayoutStudioTransportCommand, runLayoutStudioCommand, runLayoutStudioEdit } from '@/lib/layout-studio-commands';
import { layoutStudioCommandFor, layoutStudioHearsKey, layoutStudioKeyTargetOf } from '@/lib/layout-studio-keymap';
import {
  buildSampleLayout,
  SAMPLE_LAYOUT_SCENE_ID,
  SAMPLE_LAYOUT_SHOT_ID,
  SAMPLE_LAYOUT_TITLE,
} from '@/lib/layout-studio-sample-scene';
import { createLayoutStudioApi } from '@/lib/layout-studio-api';
import { createLayoutStudioController, type LayoutStudioController } from '@/lib/layout-studio-controller';
import { createLayoutDeliver, type LayoutDeliver } from '@/lib/layout-studio-deliver';
import { createLayoutSaveCoordinator, type LayoutSaveCoordinator } from '@/lib/layout-studio-save-coordinator';
import { createLayoutStudioStore, initialLayoutStudioState, type LayoutStudioStore } from '@/lib/layout-studio-store';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { LayoutStudioActionsProvider, LayoutStudioProvider } from '@/lib/use-layout-studio';

import { LAYOUT_STUDIO_FRAME_CLASS, LAYOUT_STUDIO_FRAME_STYLE, LAYOUT_STUDIO_SIDE_CLASS } from './layout-studio-frame';
import LayoutHelpPanel from './LayoutHelpPanel';
import LayoutSaveNotice from './LayoutSaveNotice';
import LayoutSceneOutline from './LayoutSceneOutline';
import LayoutDeliverPanel from './LayoutDeliverEntry';
import LayoutShootPanel from './LayoutShootPanel';
import LayoutStagePanel from './LayoutStagePanel';
import { STUDIO_STACK_STYLE } from './layout-studio-styles';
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
  /** The stored layout the page's address names, to be opened once the studio is up. */
  openId: string | null;
}

/** The address of a stored layout: the studio's own page with the layout's id. */
const layoutAddress = (id: string): string => `${window.location.pathname}?id=${encodeURIComponent(id)}`;

/**
 * One studio: its store, the one writer of its document, and what stores it. An address with `?id=`
 * opens that layout. Without one the page opens on the sample, which is stored as a layout of the
 * creator's own by the first change they make to it.
 */
function createStudio(): LayoutStudio {
  const openId = new URLSearchParams(window.location.search).get('id');
  const store = createLayoutStudioStore(
    initialLayoutStudioState(
      openId
        ? { loadState: 'loading' }
        : { title: SAMPLE_LAYOUT_TITLE, doc: buildSampleLayout(), sceneId: SAMPLE_LAYOUT_SCENE_ID, shotId: SAMPLE_LAYOUT_SHOT_ID },
    ),
  );
  const controller = createLayoutStudioController(store);
  const api = createLayoutStudioApi();
  const saves = createLayoutSaveCoordinator({
    store,
    api,
    replaceDocument: controller.replaceDocument,
    copyTitle: LAYOUT_STUDIO_WORDS.bar.copyTitle,
    // The address then names the layout, so a reload opens it and not the sample.
    onStored: (id) => window.history.replaceState(window.history.state, '', layoutAddress(id)),
  });
  const deliver = createLayoutDeliver({ store, api, saves });
  return { store, controller, saves, deliver, openId };
}

export default function LayoutStudioClient() {
  // One studio for this page, made once: nothing about it lives at module level.
  const [studio] = useState(createStudio);
  const { store, saves, openId } = studio;
  const loadState = useSyncExternalStore(store.subscribe, () => store.getState().loadState, () => store.getState().loadState);
  const mode = useSyncExternalStore(store.subscribe, () => store.getState().mode, () => store.getState().mode);

  useEffect(() => {
    const stop = saves.start();
    if (openId && store.getState().loadState === 'loading') void saves.open(openId);
    // Leaving the page sends what is unsaved, as a request the browser finishes after the page.
    const onLeave = () => void saves.flush({ leaving: true });
    const onHidden = () => {
      if (document.visibilityState === 'hidden') onLeave();
    };
    // Where leaving would lose work (a save that was not stored, a choice not made, a change too
    // large for the browser to finish after the page), the browser asks first, in its own words.
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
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
      stop();
    };
  }, [saves, store, openId]);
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
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !layoutStudioHearsKey(event.target, root)) return;
      const command = layoutStudioCommandFor(
        {
          key: event.key,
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
      if (command.kind === 'openHelp') setHelpOpen(true);
      else if (isLayoutStudioTransportCommand(command)) runLayoutStudioCommand(store, command);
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
              <Button variant="primary" href="/create-layout" prefetch={false}>
                {LAYOUT_STUDIO_WORDS.notFound.startNew}
              </Button>
            ) : (
              <Button variant="primary" onClick={() => (openId ? void saves.open(openId) : undefined)}>
                {LAYOUT_STUDIO_WORDS.openFailed.retry}
              </Button>
            )
          }
          className="max-w-xl"
        />
      </div>
    );
  }

  return (
    <LayoutStudioProvider value={store}>
      <LayoutStudioActionsProvider value={studio}>
        <div
          ref={rootRef}
          className={LAYOUT_STUDIO_FRAME_CLASS}
          style={LAYOUT_STUDIO_FRAME_STYLE}
          data-layout-studio={loadState === 'loading' ? 'opening' : 'ready'}
        >
          <h1 className="sr-only">{LAYOUT_STUDIO_WORDS.pageTitle}</h1>
          <LayoutStudioBar onOpenHelp={() => setHelpOpen(true)} helpButtonRef={helpButtonRef} />
          <div className={LAYOUT_STUDIO_SIDE_CLASS} style={STUDIO_STACK_STYLE} data-layout-studio-side={mode}>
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
            overlay={<LayoutSaveNotice />}
          />
          <LayoutTimeline />
        </div>
        {helpOpen ? <LayoutHelpPanel onClose={closeHelp} /> : null}
      </LayoutStudioActionsProvider>
    </LayoutStudioProvider>
  );
}
