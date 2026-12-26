'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { TriangleAlert } from 'lucide-react';

import { Button, SegmentedControl, StatusCallout, Text, type SegmentedControlOption } from '@/components/DesignSystem';
import { createLayoutFilmPlayer } from '@/lib/layout-film-player';
import { createViewportHost, layoutExportIsDrawing, layoutViewLost } from '@/lib/layout-studio-store';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import { useLayoutStudio, useLayoutStudioActions, useLayoutStudioStore } from '@/lib/use-layout-studio';
import { layoutClipSize } from '@/lib/layout-export-plan';
import { isKitAsset, sceneOf, selectedEntityIds, shotOf, type LayoutCleanFrameSource, type ViewportGesture } from '@/lib/layout-view-host';
import { createCleanFrameTarget, renderCleanFrame, type CleanFrameTarget } from '@/lib/layout-view-stills';
import type { LayoutModalHud } from '@/lib/layout-studio-modal';
import { SceneManager } from '@/vendor/blockout/viewport/SceneManager';

import LayoutViewGuides, { LayoutGuidesButton } from './LayoutViewGuides';
import { LAYOUT_STUDIO_VIEW_CLASS } from './layout-studio-frame';
import {
  STUDIO_HOLD_FIGURE_STYLE,
  STUDIO_HOLD_FIGURES_STYLE,
  STUDIO_HOLD_READOUT_STYLE,
  STUDIO_HOLD_TYPED_STYLE,
  STUDIO_KEYS_LINE_STYLE,
  STUDIO_OVER_PICTURE_STYLE,
} from './layout-studio-styles';

type WhichView = 'free' | 'camera';

const CANVAS_FOCUS_RING = { outline: '2px solid var(--ui-focus)', outlineOffset: '-2px' } as const;

const VIEW_OPTIONS: readonly SegmentedControlOption<WhichView>[] = [
  { value: 'free', label: LAYOUT_STUDIO_WORDS.view.freeView },
  { value: 'camera', label: LAYOUT_STUDIO_WORDS.view.cameraView },
];

/**
 * What a transform held by the keyboard is doing and by how much, in the view's top right corner.
 * Not a live region: it changes with every move of the pointer, and the edit is said once, when kept.
 */
function HoldReadout({ hold }: { hold: LayoutModalHud }) {
  const words = LAYOUT_STUDIO_WORDS.hold;
  const hint = hold.kind === 'move' ? words.moveHint : hold.kind === 'turn' ? words.turnHint : hold.shapes ? words.sizeShapeHint : words.sizeHint;
  return (
    <div style={STUDIO_HOLD_READOUT_STYLE} data-layout-studio-hold={hold.kind} data-layout-studio-hold-axis={hold.axis ?? ''}>
      <div style={STUDIO_HOLD_FIGURES_STYLE}>
        <Text as="strong" variant="label">
          {words.kinds[hold.kind]}
        </Text>
        {hold.values.map((value) => (
          <span key={value.axis ?? 'all'} style={STUDIO_HOLD_FIGURE_STYLE} data-layout-studio-hold-value={value.axis ?? ''}>
            <Text as="span" variant="code">
              {value.axis ? `${words.axes[value.axis]} ` : ''}
              {value.text}
            </Text>
          </span>
        ))}
        {hold.axis ? (
          <Text as="span" variant="caption">
            {words.along(words.axes[hold.axis])}
          </Text>
        ) : null}
        {hold.typed !== '' ? (
          <span className="text-xs font-semibold" style={STUDIO_HOLD_TYPED_STYLE}>
            {words.typing(hold.typed)}
          </span>
        ) : null}
      </div>
      <Text as="span" variant="caption">
        {hint}
      </Text>
      <Text as="span" variant="caption">
        {words.hint}
      </Text>
    </div>
  );
}

/**
 * The 3D view's place on the page. It makes one canvas and one SceneManager for as long as it is
 * mounted, and nothing about the studio's modes or panels ever remounts it: the manager is a plain
 * class that reads the store itself, so React has nothing to re-render here when the scene changes.
 *
 * The canvas is made here rather than drawn by React, one per manager, because a manager gives its
 * WebGL context back when it is disposed and a canvas whose context is gone cannot be given another.
 */
export default function LayoutViewport({ overlay }: { overlay?: React.ReactNode }) {
  const store = useLayoutStudioStore();
  const { controller, deliver, modal } = useLayoutStudioActions();
  const wellRef = useRef<HTMLDivElement | null>(null);
  const descriptionId = useId();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [canvasFocused, setCanvasFocused] = useState(false);
  const lookThrough = useLayoutStudio((state) => state.lookThrough);
  const delivering = useLayoutStudio((state) => state.mode === 'deliver');
  const film = useLayoutStudio((state) => state.filmView !== null);
  const hold = useLayoutStudio((state) => state.modal);
  // The keys for what is selected, where they can be used: the free view of a layout that can change.
  const keysFor = useLayoutStudio((state) =>
    state.readOnly || state.lookThrough || state.mode === 'deliver' || state.filmView !== null
      ? null
      : state.selection?.kind === 'camera'
        ? 'camera'
        : // The set is the place: none of the keys moves, sizes or hides it.
          selectedEntityIds(state.selection).some((id) => !isKitAsset(sceneOf(state)?.entities.find((entity) => entity.id === id)?.assetId))
          ? 'subject'
          : null,
  );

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
    // Only a focus that came from the keyboard draws a ring, as everywhere else in the app.
    const onFocus = () => setCanvasFocused(canvas.matches(':focus-visible'));
    const onBlur = () => setCanvasFocused(false);
    canvas.addEventListener('focus', onFocus);
    canvas.addEventListener('blur', onBlur);
    well.prepend(canvas);

    // What the view reported, kept only for the E2E spec's handle (below).
    const reported: ViewportGesture[] = [];
    let view: SceneManager;
    try {
      view = new SceneManager(
        canvas,
        createViewportHost(store, (gesture) => {
          if (reported.length < 100) reported.push(gesture);
          // The view says what the hand did; the controller decides what it does to the layout.
          controller.gesture(gesture);
        }),
      );
    } catch (error) {
      // No WebGL here: the browser refused the canvas a 3D context.
      canvas.remove();
      setFailed(true);
      window.reportError?.(error);
      return;
    }

    controller.attachView(view);
    modal?.attachView(view);
    // The pointer is heard wherever it is on the page: a hold begun from a key starts from where
    // the pointer is then, which after a press on a row of the outline is not over the view.
    const onPointerMove = (event: PointerEvent) => modal?.pointerMoved(event);
    // A press while something is held ends the hold and does nothing else: the left button keeps
    // it and the right one puts it back, wherever on the page it lands. Heard before the page's
    // own listeners, and the click or the menu that would follow is stopped with it.
    let stopSwallowing: (() => void) | null = null;
    const swallowWhatFollows = () => {
      const swallow = (after: Event) => {
        after.preventDefault();
        after.stopPropagation();
        // The click was the press's last word. A menu is not: on a Mac, Ctrl with the left button
        // brings the menu up at the press, and the release is still to come.
        if (after.type === 'click') stop();
      };
      let timer = 0;
      const stop = () => {
        window.removeEventListener('mousedown', swallow, true);
        window.removeEventListener('click', swallow, true);
        window.removeEventListener('contextmenu', swallow, true);
        window.removeEventListener('pointerup', released, true);
        window.removeEventListener('pointercancel', released, true);
        window.clearTimeout(timer);
        if (stopSwallowing === stop) stopSwallowing = null;
      };
      // A click follows its release at once from a mouse and a little later from a finger or a pen.
      const released = () => {
        window.clearTimeout(timer);
        timer = window.setTimeout(stop, 400);
      };
      // The mouse's own press too, where the browser still sends one: it is what would put the
      // caret in a field the press landed on, and the next key would then be typed into it.
      window.addEventListener('mousedown', swallow, true);
      window.addEventListener('click', swallow, true);
      window.addEventListener('contextmenu', swallow, true);
      window.addEventListener('pointerup', released, true);
      window.addEventListener('pointercancel', released, true);
      // A release that never comes (a menu took it) must not leave the next click swallowed.
      timer = window.setTimeout(stop, 2000);
      stopSwallowing = stop;
    };
    // A field writes what was typed in it as it loses the focus, and a press on the view takes
    // the focus only at the mouse's own press, after the gizmo has taken hold of what it was
    // pressed on: the field's write then met a held gizmo, was refused, and the typed name or
    // number was gone. So a press on the view finishes the field first, before the view hears it.
    // Where that changed the layout the press is spent on it, as a press beside a field is: the
    // view has not drawn the change yet, and the handles under the pointer are where the subject
    // was. Taken by them, the press began a move measured from two places at once.
    const finishFieldFirst = (event: PointerEvent): boolean => {
      if (event.target !== canvas) return false;
      const focused = document.activeElement;
      if (!(focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement)) return false;
      const before = store.getState().doc;
      focused.blur();
      if (store.getState().doc === before) return false;
      event.preventDefault();
      event.stopPropagation();
      swallowWhatFollows();
      return true;
    };
    const onPressWhileHeld = (event: PointerEvent) => {
      // A new press is its own: whatever an earlier one was still waiting to swallow is let go.
      stopSwallowing?.();
      if (finishFieldFirst(event)) return;
      if (!modal?.active || event.button === 1) return;
      event.preventDefault();
      event.stopPropagation();
      swallowWhatFollows();
      if (event.button === 0) modal.confirm();
      else modal.cancel();
    };
    // A window that is left takes its hold with it: the press that comes back to it would keep a
    // move to wherever it landed.
    const onWindowLeft = () => modal?.cancel();
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerdown', onPressWhileHeld, true);
    window.addEventListener('blur', onWindowLeft);
    view.setGizmoMode(store.getState().gizmo);
    const unsubscribeGizmo = store.subscribe((state, previous) => {
      if (state.gizmo !== previous.gizmo) view.setGizmoMode(state.gizmo);
    });

    // The clip's own picture. One target for as long as the view lives, made when first asked for:
    // Deliver shows its canvas, the export encodes it, and the spec's handle reads it.
    let cleanTarget: CleanFrameTarget | null = null;
    const targets = { get: (): CleanFrameTarget => (cleanTarget ??= createCleanFrameTarget()), made: () => cleanTarget !== null };
    const frames: LayoutCleanFrameSource = {
      get canvas() {
        return targets.get().canvas;
      },
      draw(time, width, height) {
        renderCleanFrame(view, targets.get(), { time, width, height, look: 'flat' });
      },
      showShot(place) {
        // The view hears of it, and has the shot's scene built, before this returns.
        if (place && !shotOf({ doc: store.getState().doc, ...place })) return false;
        store.setState({ viewShot: place });
        return true;
      },
    };
    deliver.attachFrames(frames);

    // Deliver: the live view stands down and the clip's canvas takes its place, drawn again
    // whenever the playhead or the layout changes. What is on screen is what is exported.
    // A film on screen (layout-film-player.ts) takes the same place, over whichever is there.
    let filmCanvas: HTMLCanvasElement | null = null;
    const asPicture = (picture: HTMLCanvasElement, label: string) => {
      picture.className = 'absolute inset-0 block h-full w-full';
      picture.style.objectFit = 'contain';
      picture.setAttribute('role', 'img');
      picture.setAttribute('aria-label', label);
      well.prepend(picture);
    };
    const showClip = (on: boolean) => {
      const still = on || filmCanvas !== null;
      view.suspendLive = still;
      canvas.style.display = still ? 'none' : '';
      if (on) {
        const clip = frames.canvas;
        asPicture(clip, LAYOUT_STUDIO_WORDS.deliver.viewLabel);
        clip.style.display = filmCanvas ? 'none' : '';
        clip.dataset.layoutStudioClipCanvas = '';
      } else cleanTarget?.canvas.remove();
      if (!still) view.requestRender();
    };
    const drawClip = () => {
      const state = store.getState();
      const shot = shotOf(state);
      if (!shot) return;
      const { width, height } = layoutClipSize(shot.aspect);
      frames.draw(state.time, width, height);
    };
    if (store.getState().mode === 'deliver') {
      showClip(true);
      drawClip();
    }
    const unsubscribeDeliver = store.subscribe((state, previous) => {
      const on = state.mode === 'deliver';
      const was = previous.mode === 'deliver';
      if (on !== was) showClip(on);
      // While an export draws, the canvas is the export's.
      if (!on || layoutExportIsDrawing(state) || state.viewShot) return;
      if (!was || state.time !== previous.time || state.doc !== previous.doc || state.shotId !== previous.shotId || previous.viewShot || layoutExportIsDrawing(previous)) {
        drawClip();
      }
    });

    const filmPlayer = createLayoutFilmPlayer({
      store,
      frames,
      show(picture) {
        filmCanvas?.remove();
        filmCanvas = picture;
        const delivers = store.getState().mode === 'deliver';
        if (picture) {
          asPicture(picture, LAYOUT_STUDIO_WORDS.film.viewLabel);
          picture.dataset.layoutStudioFilmCanvas = '';
        }
        showClip(delivers);
        if (!picture && delivers && !layoutExportIsDrawing(store.getState())) drawClip();
      },
    });

    // The sign that the page's script has run and the scene is on screen; the E2E spec waits for it.
    const markReady = () => {
      canvas.dataset.ready = 'true';
    };
    if (view.counts.frames > 0) markReady();
    else view.onFirstFrame = markReady;

    // A handle for the E2E spec, set further down.
    let removeTestHandle: (() => void) | null = null;
    let unmounted = false;
    let takenDown = false;
    /** Takes the view off the page, once: by the cleanup, or at once when its context is lost. */
    const takeDown = () => {
      if (takenDown) return;
      takenDown = true;
      // Before the manager gives its context back, or that would read as a lost context.
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('focus', onFocus);
      canvas.removeEventListener('blur', onBlur);
      setCanvasFocused(false);
      removeTestHandle?.();
      removeTestHandle = null;
      unsubscribeGizmo();
      unsubscribeDeliver();
      filmPlayer.stop();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPressWhileHeld, true);
      window.removeEventListener('blur', onWindowLeft);
      stopSwallowing?.();
      // A view that is gone holds nothing.
      modal?.attachView(null);
      // The export draws its frames with this view: with the view gone it has none to draw.
      deliver.attachFrames(null);
      store.setState({ viewShot: null });
      // The controller asks the view where it is looking: a view that is gone is no longer its view.
      controller.attachView(null);
      cleanTarget?.canvas.remove();
      cleanTarget?.dispose();
      view.dispose();
      canvas.remove();
    };

    const onContextLost = (event: Event) => {
      event.preventDefault();
      // A view that says it failed must not go on running under its own message: the clock stops,
      // and the dead canvas leaves the page, so nothing draws, nothing ticks, and a keyboard or a
      // screen reader finds no "application" behind the card. Reload makes a new one.
      store.setState(layoutViewLost(store.getState()));
      takeDown();
      setFailed(true);
    };
    canvas.addEventListener('webglcontextlost', onContextLost);

    // The handle for the E2E spec. The first test is one a production build settles to false, so
    // the branch, the import in it and the module it names are all left out of that build.
    if (process.env.NODE_ENV !== 'production' && process.env.NEXT_PUBLIC_E2E_AUTH_BYPASS === '1') {
      void import('@/lib/layout-studio-test-handle').then(({ createLayoutStudioTestHandle, LAYOUT_STUDIO_TEST_GLOBAL }) => {
        if (unmounted || takenDown) return;
        const handle = { ...createLayoutStudioTestHandle(view, store, reported, controller, targets), deliver };
        const globals = window as unknown as Record<string, unknown>;
        globals[LAYOUT_STUDIO_TEST_GLOBAL] = handle;
        removeTestHandle = () => {
          if (globals[LAYOUT_STUDIO_TEST_GLOBAL] === handle) delete globals[LAYOUT_STUDIO_TEST_GLOBAL];
        };
      });
    }

    return () => {
      unmounted = true;
      takeDown();
    };
  }, [store, controller, deliver, modal, descriptionId, attempt]);

  return (
    <div
      ref={wellRef}
      className={`${LAYOUT_STUDIO_VIEW_CLASS} bg-[var(--ui-surface-inset)]`}
      // The canvas's focus ring, drawn on the well inside its rounded corners: the canvas fills
      // the well, so a ring of its own would be cut off by it.
      style={canvasFocused ? CANVAS_FOCUS_RING : undefined}
      data-layout-studio-view
    >
      {failed ? null : <LayoutViewGuides />}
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
      ) : delivering ? null : film ? (
        <div className="absolute left-3 top-3 flex gap-2">
          <span style={STUDIO_OVER_PICTURE_STYLE}>
            <Button variant="secondary" onClick={() => store.setState({ filmView: null })}>
              {LAYOUT_STUDIO_WORDS.film.toShot}
            </Button>
          </span>
          <LayoutGuidesButton />
        </div>
      ) : (
        <div className="absolute left-3 top-3 flex gap-2">
          <SegmentedControl<WhichView>
            options={VIEW_OPTIONS}
            value={lookThrough ? 'camera' : 'free'}
            onChange={(value) => store.setState({ lookThrough: value === 'camera' })}
            ariaLabel={LAYOUT_STUDIO_WORDS.view.whichView}
            size="compact"
            fill={false}
          />
          <LayoutGuidesButton />
        </div>
      )}
      {hold && !failed ? (
        <HoldReadout hold={hold} />
      ) : keysFor && !failed ? (
        // For the eye alone: Help lists every key, and reads them out.
        <p aria-hidden style={STUDIO_KEYS_LINE_STYLE} data-layout-studio-keys={keysFor}>
          <Text as="span" variant="caption">
            {keysFor === 'camera' ? LAYOUT_STUDIO_WORDS.view.keysForCamera : LAYOUT_STUDIO_WORDS.view.keysForSubject}
          </Text>
        </p>
      ) : null}
      {/* What the studio has to say over the view: a save that waits on a choice. */}
      {overlay}
    </div>
  );
}
