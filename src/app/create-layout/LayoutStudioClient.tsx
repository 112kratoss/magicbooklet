'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { MonitorUp } from 'lucide-react';

import { StatusCallout } from '@/components/DesignSystem';
import { layoutStudioCommandFor, layoutStudioKeyTargetOf, type LayoutStudioCommand } from '@/lib/layout-studio-keymap';
import {
  buildSampleLayout,
  SAMPLE_LAYOUT_SCENE_ID,
  SAMPLE_LAYOUT_SHOT_ID,
  SAMPLE_LAYOUT_TITLE,
} from '@/lib/layout-studio-sample-scene';
import {
  clampToShot,
  createLayoutStudioStore,
  shotDuration,
  shotFps,
  type LayoutStudioStore,
} from '@/lib/layout-studio-store';
import { snapToFrame, stepFrames } from '@/lib/layout-studio-timeline-math';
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

/** Runs a transport command against the store. The one place the clock is moved from the page. */
export function runLayoutStudioCommand(store: LayoutStudioStore, command: Exclude<LayoutStudioCommand, { kind: 'openHelp' }>): void {
  const state = store.getState();
  const duration = shotDuration(state);
  const fps = shotFps(state);
  switch (command.kind) {
    case 'togglePlay':
      // Play from the end starts the shot again.
      store.setState(
        state.playing ? { playing: false } : { playing: true, time: state.time >= duration ? 0 : state.time },
      );
      return;
    case 'stepFrames':
      store.setState({ playing: false, time: stepFrames(state.time, command.frames, fps, duration) });
      return;
    case 'stepSeconds':
      store.setState({ playing: false, time: snapToFrame(clampToShot(state, state.time + command.seconds), fps, duration) });
      return;
    case 'toStart':
      store.setState({ playing: false, time: 0 });
      return;
    case 'toEnd':
      store.setState({ playing: false, time: duration });
      return;
    case 'toggleCameraView':
      store.setState({ lookThrough: !state.lookThrough });
      return;
  }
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
    if (!root) return;
    // On the studio's own root, not the window: a key pressed elsewhere in the app is not ours.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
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
    root.addEventListener('keydown', onKeyDown);
    return () => root.removeEventListener('keydown', onKeyDown);
  }, [store, roomy]);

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
