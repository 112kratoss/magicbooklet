'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { MonitorUp } from 'lucide-react';

import { StatusCallout } from '@/components/DesignSystem';
import { runLayoutStudioCommand } from '@/lib/layout-studio-commands';
import { layoutStudioCommandFor, layoutStudioHearsKey, layoutStudioKeyTargetOf } from '@/lib/layout-studio-keymap';
import {
  buildSampleLayout,
  SAMPLE_LAYOUT_SCENE_ID,
  SAMPLE_LAYOUT_SHOT_ID,
  SAMPLE_LAYOUT_TITLE,
} from '@/lib/layout-studio-sample-scene';
import { createLayoutStudioStore, type LayoutStudioStore } from '@/lib/layout-studio-store';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { LayoutStudioProvider } from '@/lib/use-layout-studio';

import { LAYOUT_STUDIO_FRAME_CLASS, LAYOUT_STUDIO_FRAME_STYLE } from './layout-studio-frame';
import LayoutHelpPanel from './LayoutHelpPanel';
import LayoutSceneOutline from './LayoutSceneOutline';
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

function createSampleStore(): LayoutStudioStore {
  return createLayoutStudioStore({
    title: SAMPLE_LAYOUT_TITLE,
    mode: 'shoot',
    // Until editing lands the view only shows and plays the layout.
    readOnly: true,
    doc: buildSampleLayout(),
    sceneId: SAMPLE_LAYOUT_SCENE_ID,
    shotId: SAMPLE_LAYOUT_SHOT_ID,
    selection: null,
    tool: null,
    lookThrough: false,
    pipSize: 'small',
    showMarks: true,
    showPaths: true,
    playing: false,
    time: 0,
    loop: true,
  });
}

export default function LayoutStudioClient() {
  // One store for this studio, made once: nothing about it lives at module level.
  const [store] = useState(createSampleStore);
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
      else runLayoutStudioCommand(store, command);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [store, roomy, helpOpen]);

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

  return (
    <LayoutStudioProvider value={store}>
      <div ref={rootRef} className={LAYOUT_STUDIO_FRAME_CLASS} style={LAYOUT_STUDIO_FRAME_STYLE} data-layout-studio="ready">
        <h1 className="sr-only">{LAYOUT_STUDIO_WORDS.pageTitle}</h1>
        <LayoutStudioBar onOpenHelp={() => setHelpOpen(true)} helpButtonRef={helpButtonRef} />
        <LayoutSceneOutline />
        <LayoutViewport />
        <LayoutTimeline />
      </div>
      {helpOpen ? <LayoutHelpPanel onClose={closeHelp} /> : null}
    </LayoutStudioProvider>
  );
}
