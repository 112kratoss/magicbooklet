import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Profiler, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import LayoutHelpPanel from '@/app/create-layout/LayoutHelpPanel';
import LayoutSceneOutline from '@/app/create-layout/LayoutSceneOutline';
import { runLayoutStudioCommand } from '@/app/create-layout/LayoutStudioClient';
import LayoutTimeline from '@/app/create-layout/LayoutTimeline';
import {
  buildSampleLayout,
  SAMPLE_LAYOUT_SCENE_ID,
  SAMPLE_LAYOUT_SHOT_ID,
} from '@/lib/layout-studio-sample-scene';
import { createLayoutStudioStore, type LayoutStudioState, type LayoutStudioStore } from '@/lib/layout-studio-store';
import { LayoutStudioProvider } from '@/lib/use-layout-studio';

// The studio's panels, drawn without its 3D view: jsdom has no WebGL, and the panels reach the
// view only through the store. LayoutStudioClient imports the view, so it is kept out of here.
vi.mock('@/app/create-layout/LayoutViewport', () => ({ default: () => null }));

const store = (more: Partial<LayoutStudioState> = {}): LayoutStudioStore =>
  createLayoutStudioStore({
    title: 'Street crossing',
    mode: 'shoot',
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
    ...more,
  });

const inStudio = (studio: LayoutStudioStore, children: ReactNode) => <LayoutStudioProvider value={studio}>{children}</LayoutStudioProvider>;

afterEach(cleanup);

describe("the layout studio's timeline", () => {
  it('shows the time and the length, and follows the clock without React rendering it', () => {
    const studio = store();
    const onRender = vi.fn();
    render(
      inStudio(
        studio,
        <Profiler id="timeline" onRender={onRender}>
          <LayoutTimeline />
        </Profiler>,
      ),
    );
    const readout = document.querySelector('[data-layout-studio-timecode]')!;
    const scrubber = screen.getByRole('slider', { name: 'Time in the shot' }) as HTMLInputElement;
    expect(readout.textContent).toBe('00:00.0 / 00:07.0');
    expect(scrubber.max).toBe('168');
    const rendersAtRest = onRender.mock.calls.length;

    // A shot playing moves the clock every frame. The timeline is written to, never re-rendered.
    for (let frame = 1; frame <= 60; frame++) act(() => studio.setState({ time: frame / 24 }));
    expect(onRender.mock.calls.length).toBe(rendersAtRest);
    expect(readout.textContent).toBe('00:02.5 / 00:07.0');
    expect(scrubber.value).toBe('60');
    expect(scrubber.getAttribute('aria-valuetext')).toBe('2.5 seconds of 7');
  });

  it('scrubs by whole frames, stops the shot, and changes nothing but the clock', () => {
    const studio = store({ playing: true });
    render(inStudio(studio, <LayoutTimeline />));
    const before = studio.getState();
    fireEvent.input(screen.getByRole('slider', { name: 'Time in the shot' }), { target: { value: '84' } });
    const after = studio.getState();
    expect(after.time).toBe(3.5);
    expect(after.playing).toBe(false);
    // Scrubbing is not an edit: the document is the same object.
    expect(after.doc).toBe(before.doc);
  });

  it('plays, pauses, steps and jumps from its buttons', () => {
    const studio = store();
    render(inStudio(studio, <LayoutTimeline />));
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(studio.getState().playing).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(studio.getState().playing).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Forward one frame' }));
    fireEvent.click(screen.getByRole('button', { name: 'Forward one frame' }));
    expect(studio.getState().time).toBeCloseTo(2 / 24, 9);
    fireEvent.click(screen.getByRole('button', { name: 'Back one frame' }));
    expect(studio.getState().time).toBeCloseTo(1 / 24, 9);
    fireEvent.click(screen.getByRole('button', { name: 'To the end' }));
    expect(studio.getState().time).toBe(7);
    fireEvent.click(screen.getByRole('button', { name: 'Back to the start' }));
    expect(studio.getState().time).toBe(0);
  });

  it('says whether the shot loops, and switches it', () => {
    const studio = store();
    render(inStudio(studio, <LayoutTimeline />));
    const loop = screen.getByRole('button', { name: 'Loop' });
    expect(loop.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(loop);
    expect(studio.getState().loop).toBe(false);
    expect(loop.getAttribute('aria-pressed')).toBe('false');
  });
});

describe("the layout studio's transport commands", () => {
  it('starts a shot again when Play is pressed at its end', () => {
    const studio = store({ time: 7 });
    runLayoutStudioCommand(studio, { kind: 'togglePlay' });
    expect(studio.getState()).toMatchObject({ playing: true, time: 0 });
  });

  it('plays on from where the shot was paused', () => {
    const studio = store({ time: 3 });
    runLayoutStudioCommand(studio, { kind: 'togglePlay' });
    expect(studio.getState()).toMatchObject({ playing: true, time: 3 });
    runLayoutStudioCommand(studio, { kind: 'togglePlay' });
    expect(studio.getState()).toMatchObject({ playing: false, time: 3 });
  });

  it('steps a second at a time onto a frame, held to the shot', () => {
    const studio = store({ time: 6.5, playing: true });
    runLayoutStudioCommand(studio, { kind: 'stepSeconds', seconds: 1 });
    expect(studio.getState()).toMatchObject({ playing: false, time: 7 });
    runLayoutStudioCommand(studio, { kind: 'stepSeconds', seconds: -1 });
    expect(studio.getState().time).toBe(6);
  });

  it('changes between the free view and the camera', () => {
    const studio = store();
    runLayoutStudioCommand(studio, { kind: 'toggleCameraView' });
    expect(studio.getState().lookThrough).toBe(true);
    runLayoutStudioCommand(studio, { kind: 'toggleCameraView' });
    expect(studio.getState().lookThrough).toBe(false);
  });
});

describe("the layout studio's outline", () => {
  it('lists every subject by its label, and the camera', () => {
    render(inStudio(store(), <LayoutSceneOutline />));
    const rows = within(document.querySelector('[data-layout-studio-outline]') as HTMLElement).getAllByRole('button');
    expect(rows.map((row) => row.textContent)).toEqual(['City street', 'AMARA', 'KENJI', 'Sedan', 'Camera']);
  });

  it('selects from the list, which is how to select without a pointer on the canvas', () => {
    const studio = store();
    render(inStudio(studio, <LayoutSceneOutline />));
    const kenji = screen.getByRole('button', { name: 'KENJI' });
    fireEvent.click(kenji);
    expect(studio.getState().selection).toEqual({ kind: 'entity', entityId: 'kenji' });
    expect(kenji.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Camera' }));
    expect(studio.getState().selection).toEqual({ kind: 'camera' });
    expect(kenji.getAttribute('aria-pressed')).toBe('false');
    // A second press on what is selected lets it go.
    fireEvent.click(screen.getByRole('button', { name: 'Camera' }));
    expect(studio.getState().selection).toBeNull();
  });

  it('shows what the view picked', () => {
    const studio = store();
    render(inStudio(studio, <LayoutSceneOutline />));
    act(() => studio.setState({ selection: { kind: 'entities', entityIds: ['amara', 'car'] } }));
    const pressed = screen.getAllByRole('button').filter((row) => row.getAttribute('aria-pressed') === 'true');
    expect(pressed.map((row) => row.textContent)).toEqual(['AMARA', 'Sedan']);
  });

  it('does not render again for the clock', () => {
    const studio = store();
    const onRender = vi.fn();
    render(
      inStudio(
        studio,
        <Profiler id="outline" onRender={onRender}>
          <LayoutSceneOutline />
        </Profiler>,
      ),
    );
    const rendersAtRest = onRender.mock.calls.length;
    for (let frame = 1; frame <= 30; frame++) act(() => studio.setState({ time: frame / 24 }));
    expect(onRender.mock.calls.length).toBe(rendersAtRest);
  });
});

describe("the layout studio's help", () => {
  it('names the keys and carries the credit', () => {
    render(<LayoutHelpPanel onClose={() => {}} />);
    const dialog = screen.getByRole('dialog', { name: 'Layout Studio' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(within(dialog).getByText('Space or K')).toBeTruthy();
    expect(within(dialog).getByText('Play or pause')).toBeTruthy();
    expect(dialog.querySelector('[data-layout-studio-credit]')!.textContent).toBe(
      'The 3D engine is based on Blockout by Sam Wasserman (wassermanproductions.com), used under the Apache License 2.0.',
    );
  });

  it('takes the focus as it opens and closes on Escape and on its button', () => {
    const onClose = vi.fn();
    render(<LayoutHelpPanel onClose={onClose} />);
    const close = screen.getByRole('button', { name: 'Close' });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('closes on a press beside it, not on a press inside it', () => {
    const onClose = vi.fn();
    render(<LayoutHelpPanel onClose={onClose} />);
    fireEvent.click(screen.getByRole('dialog'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(document.querySelector('[data-layout-studio-help]')!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps Tab inside itself', () => {
    render(<LayoutHelpPanel onClose={() => {}} />);
    const close = screen.getByRole('button', { name: 'Close' });
    // The one control: Tab from it stays on it.
    const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    document.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(close);
  });
});
