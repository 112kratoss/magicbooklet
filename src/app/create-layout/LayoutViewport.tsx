'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { TriangleAlert } from 'lucide-react';

import { Button, SegmentedControl, StatusCallout, type SegmentedControlOption } from '@/components/DesignSystem';
import { createViewportHost } from '@/lib/layout-studio-store';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { useLayoutStudio, useLayoutStudioStore } from '@/lib/use-layout-studio';
import type { ViewportGesture } from '@/lib/layout-view-host';
import { SceneManager } from '@/vendor/blockout/viewport/SceneManager';

import { LAYOUT_STUDIO_VIEW_CLASS } from './layout-studio-frame';

type WhichView = 'free' | 'camera';

const VIEW_OPTIONS: readonly SegmentedControlOption<WhichView>[] = [
  { value: 'free', label: LAYOUT_STUDIO_WORDS.view.freeView },
  { value: 'camera', label: LAYOUT_STUDIO_WORDS.view.cameraView },
];

/**
 * The 3D view's place on the page. It makes one canvas and one SceneManager for as long as it is
 * mounted, and nothing about the studio's modes or panels ever remounts it: the manager is a plain
 * class that reads the store itself, so React has nothing to re-render here when the scene changes.
 *
 * The canvas is made here rather than drawn by React, one per manager, because a manager gives its
 * WebGL context back when it is disposed and a canvas whose context is gone cannot be given another.
 */
export default function LayoutViewport() {
  const store = useLayoutStudioStore();
  const wellRef = useRef<HTMLDivElement | null>(null);
  const descriptionId = useId();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const lookThrough = useLayoutStudio((state) => state.lookThrough);

  useEffect(() => {
    const well = wellRef.current;
    if (!well) return;

    const canvas = document.createElement('canvas');
    canvas.className = 'absolute inset-0 block h-full w-full touch-none outline-none';
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'application');
    canvas.setAttribute('aria-label', LAYOUT_STUDIO_WORDS.view.label);
    canvas.setAttribute('aria-describedby', descriptionId);
    canvas.dataset.layoutStudioCanvas = '';
    well.prepend(canvas);

    // What the view reported, kept only for the E2E spec's handle (below).
    const reported: ViewportGesture[] = [];
    let view: SceneManager;
    try {
      view = new SceneManager(
        canvas,
        createViewportHost(store, (gesture) => {
          if (reported.length < 100) reported.push(gesture);
        }),
      );
    } catch (error) {
      // No WebGL here: the browser refused the canvas a 3D context.
      canvas.remove();
      setFailed(true);
      window.reportError?.(error);
      return;
    }

    // The sign that the page's script has run and the scene is on screen; the E2E spec waits for it.
    const markReady = () => {
      canvas.dataset.ready = 'true';
    };
    if (view.counts.frames > 0) markReady();
    else view.onFirstFrame = markReady;

    const onContextLost = (event: Event) => {
      event.preventDefault();
      setFailed(true);
    };
    canvas.addEventListener('webglcontextlost', onContextLost);

    // A handle for the E2E spec. The first test is one a production build settles to false, so the
    // branch, the import in it and the module it names are all left out of that build.
    let removeTestHandle: (() => void) | null = null;
    let unmounted = false;
    if (process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_E2E_AUTH_BYPASS === '1') {
      void import('@/lib/layout-studio-test-handle').then(({ createLayoutStudioTestHandle, LAYOUT_STUDIO_TEST_GLOBAL }) => {
        if (unmounted) return;
        const handle = createLayoutStudioTestHandle(view, store, reported);
        const globals = window as unknown as Record<string, unknown>;
        globals[LAYOUT_STUDIO_TEST_GLOBAL] = handle;
        removeTestHandle = () => {
          handle.dispose();
          if (globals[LAYOUT_STUDIO_TEST_GLOBAL] === handle) delete globals[LAYOUT_STUDIO_TEST_GLOBAL];
        };
      });
    }

    return () => {
      unmounted = true;
      // Before the manager gives its context back, or that would read as a lost context.
      canvas.removeEventListener('webglcontextlost', onContextLost);
      removeTestHandle?.();
      view.dispose();
      canvas.remove();
    };
  }, [store, descriptionId, attempt]);

  return (
    <div
      ref={wellRef}
      className={`${LAYOUT_STUDIO_VIEW_CLASS} bg-[var(--ui-surface-inset)] has-[canvas:focus-visible]:outline-2 has-[canvas:focus-visible]:-outline-offset-2 has-[canvas:focus-visible]:outline-[var(--ui-focus)]`}
      data-layout-studio-view
    >
      <p id={descriptionId} className="sr-only">
        {LAYOUT_STUDIO_WORDS.view.description}
      </p>
      {failed ? (
        <div className="absolute inset-0 flex items-center justify-center p-6">
          <StatusCallout
            tone="danger"
            icon={TriangleAlert}
            title={LAYOUT_STUDIO_WORDS.viewFailed.title}
            body={LAYOUT_STUDIO_WORDS.viewFailed.body}
            action={
              <Button
                variant="primary"
                onClick={() => {
                  setFailed(false);
                  setAttempt((count) => count + 1);
                }}
              >
                {LAYOUT_STUDIO_WORDS.viewFailed.retry}
              </Button>
            }
            className="max-w-xl"
          />
        </div>
      ) : (
        <div className="absolute left-3 top-3">
          <SegmentedControl<WhichView>
            options={VIEW_OPTIONS}
            value={lookThrough ? 'camera' : 'free'}
            onChange={(value) => store.setState({ lookThrough: value === 'camera' })}
            ariaLabel={LAYOUT_STUDIO_WORDS.view.whichView}
            size="compact"
            fill={false}
          />
        </div>
      )}
    </div>
  );
}
