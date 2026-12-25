import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Profiler, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import LayoutHelpPanel from '@/app/create-layout/LayoutHelpPanel';
import LayoutSceneOutline from '@/app/create-layout/LayoutSceneOutline';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { applyLayoutOps } from '@/lib/layout-ops';
import { runLayoutStudioCommand, runLayoutStudioEdit } from '@/lib/layout-studio-commands';
import LayoutTimeline from '@/app/create-layout/LayoutTimeline';
import LayoutInspector from '@/app/create-layout/LayoutInspector';
import LayoutMarkLane from '@/app/create-layout/LayoutMarkLane';
import LayoutShootPanel from '@/app/create-layout/LayoutShootPanel';
import LayoutStagePanel from '@/app/create-layout/LayoutStagePanel';
import LayoutStudioBar from '@/app/create-layout/LayoutStudioBar';
import { createLayoutStudioController } from '@/lib/layout-studio-controller';
import type { LayoutDeliver } from '@/lib/layout-studio-deliver';
import type { LayoutSaveCoordinator } from '@/lib/layout-studio-save-coordinator';
import type { LayoutStudioState, LayoutStudioStore } from '@/lib/layout-studio-store';
import type { LayoutStudioPictures } from '@/lib/layout-studio-pictures';
import { LayoutStudioActionsProvider, LayoutStudioProvider, type LayoutStudioActions } from '@/lib/use-layout-studio';
import { sceneOf, shotOf, takeOf } from '@/lib/layout-view-host';

import { sampleStudioStore } from './layout-studio-test-support';

// The studio's panels, drawn without its 3D view: jsdom has no WebGL, and the panels reach the
// view only through the store. LayoutStudioClient imports the view, so it is kept out of here.
vi.mock('@/app/create-layout/LayoutViewport', () => ({ default: () => null }));

// The bar's way back to the list asks the router to go there.
const routerPush = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: routerPush }) }));

// As the view-only studio was: nothing edits, and the Shoot step is up.
const store = (more: Partial<LayoutStudioState> = {}): LayoutStudioStore => sampleStudioStore({ mode: 'shoot', readOnly: true, ...more });

const inStudio = (studio: LayoutStudioStore, children: ReactNode) => (
  <LayoutStudioProvider value={studio}>
    {/* The timeline carries the film strip in Shoot, which edits. */}
    <LayoutStudioActionsProvider value={{ controller: createLayoutStudioController(studio), saves: {} as LayoutSaveCoordinator, deliver: {} as LayoutDeliver }}>
      {children}
    </LayoutStudioActionsProvider>
  </LayoutStudioProvider>
);

/** A studio that edits: its store, its controller, and a stand-in for what stores it. */
function editing(more: Partial<LayoutStudioState> = {}, actions: Partial<LayoutStudioActions> = {}) {
  const studio = sampleStudioStore(more);
  const controller = createLayoutStudioController(studio);
  const saves = { retry: vi.fn(async () => {}) } as unknown as LayoutSaveCoordinator;
  const within_ = (children: ReactNode) => (
    <LayoutStudioProvider value={studio}>
      <LayoutStudioActionsProvider value={{ controller, saves, deliver: {} as LayoutDeliver, ...actions }}>{children}</LayoutStudioActionsProvider>
    </LayoutStudioProvider>
  );
  const entity = (id: string) => sceneOf(studio.getState())!.entities.find((candidate) => candidate.id === id);
  return { studio, controller, saves, show: within_, entity };
}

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
    const buttons = within(document.querySelector('[data-layout-studio-outline]') as HTMLElement).getAllByRole('button');
    // A row, and beside every subject's an eye. The set and the camera have none.
    const rows = buttons.filter((button) => !button.hasAttribute('data-layout-studio-eye'));
    expect(rows.map((row) => row.textContent)).toEqual(['City street', 'AMARA', 'KENJI', 'Sedan', 'Camera']);
    expect(buttons.length - rows.length).toBe(3);
  });

  it('adds a row to the selection, or takes it out, on a press with Shift, Ctrl or Cmd', () => {
    const studio = store();
    render(inStudio(studio, <LayoutSceneOutline />));
    fireEvent.click(screen.getByRole('button', { name: 'KENJI' }));
    fireEvent.click(screen.getByRole('button', { name: 'AMARA' }), { shiftKey: true });
    expect(studio.getState().selection).toEqual({ kind: 'entities', entityIds: ['kenji', 'amara'] });
    fireEvent.click(screen.getByRole('button', { name: 'Sedan' }), { metaKey: true });
    expect(studio.getState().selection).toEqual({ kind: 'entities', entityIds: ['kenji', 'amara', 'car'] });
    fireEvent.click(screen.getByRole('button', { name: 'KENJI' }), { ctrlKey: true });
    expect(studio.getState().selection).toEqual({ kind: 'entities', entityIds: ['amara', 'car'] });
    // A plain press is one subject again.
    fireEvent.click(screen.getByRole('button', { name: 'KENJI' }));
    expect(studio.getState().selection).toEqual({ kind: 'entity', entityId: 'kenji' });
  });

  it("puts a subject out of sight with its eye, lets it go, and brings it back by the eye or by its row", () => {
    const studio = store();
    render(inStudio(studio, <LayoutSceneOutline />));
    const eyeOf = (name: string) =>
      screen.getAllByRole('button').find((button) => button.hasAttribute('data-layout-studio-eye') && button.getAttribute('aria-describedby') === screen.getByText(name).id)!;
    fireEvent.click(screen.getByRole('button', { name: 'KENJI' }));
    expect(eyeOf('KENJI').getAttribute('aria-label')).toBe('Hide in the free view');
    fireEvent.click(eyeOf('KENJI'));
    expect(studio.getState()).toMatchObject({ hidden: ['kenji'], selection: null });
    expect(eyeOf('KENJI').getAttribute('aria-label')).toBe('Show in the free view');
    // Its name says what a press does: a pressed state beside it would read "Show, pressed".
    expect(eyeOf('KENJI').hasAttribute('aria-pressed')).toBe(false);
    // Not an edit of the layout.
    expect(studio.getState()).toMatchObject({ canUndo: false, saveState: 'local' });
    fireEvent.click(eyeOf('KENJI'));
    expect(studio.getState().hidden).toEqual([]);
    // Picked from the list, a hidden subject is one to work on: it comes back into sight.
    fireEvent.click(eyeOf('AMARA'));
    fireEvent.click(screen.getByRole('button', { name: 'AMARA' }));
    expect(studio.getState()).toMatchObject({ hidden: [], selection: { kind: 'entity', entityId: 'amara' } });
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

describe("the layout studio's bar", () => {
  it('switches between Stage and Shoot, putting the tool down', () => {
    const { studio, show } = editing({ tool: { kind: 'place', assetId: 'person.man' } });
    render(show(<LayoutStudioBar onOpenHelp={() => {}} helpButtonRef={null} />));
    const steps = screen.getByRole('radiogroup', { name: 'Step' });
    expect(within(steps).getByRole('radio', { name: 'Stage' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(within(steps).getByRole('radio', { name: 'Shoot' }));
    expect(studio.getState()).toMatchObject({ mode: 'shoot', tool: null });
  });

  it('undoes and redoes from its buttons, which say when there is nothing to undo', () => {
    const { controller, show, entity } = editing();
    render(show(<LayoutStudioBar onOpenHelp={() => {}} helpButtonRef={null} />));
    const undo = screen.getByRole('button', { name: 'Undo' });
    const redo = screen.getByRole('button', { name: 'Redo' });
    expect(undo.getAttribute('aria-disabled')).toBe('true');
    expect(redo.getAttribute('aria-disabled')).toBe('true');

    act(() => controller.setLabel('kenji', 'K'));
    expect(undo.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(undo);
    expect(entity('kenji')!.label?.text).toBe('KENJI');
    expect(undo.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(redo);
    expect(entity('kenji')!.label?.text).toBe('K');
  });

  it('goes back to the list of layouts once what is unsaved has been sent', async () => {
    routerPush.mockClear();
    const { studio, controller } = editing({ layoutId: 'layout-1', docVersion: 3, saveState: 'saved' });
    const flush = vi.fn(async () => {
      // The coordinator's flush: what was unsaved is stored by the time it answers.
      if (studio.getState().saveState === 'unsaved') studio.setState({ saveState: 'saved' });
    });
    const saves = { flush } as unknown as LayoutSaveCoordinator;
    render(
      <LayoutStudioProvider value={studio}>
        <LayoutStudioActionsProvider value={{ controller, saves, deliver: {} as LayoutDeliver }}>
          <LayoutStudioBar onOpenHelp={() => {}} helpButtonRef={null} />
        </LayoutStudioActionsProvider>
      </LayoutStudioProvider>,
    );
    const back = screen.getByRole('link', { name: 'Your layouts' });
    expect(back.getAttribute('href')).toBe('/create-layout');

    act(() => controller.setLabel('kenji', 'K'));
    fireEvent.click(back);
    await waitFor(() => expect(routerPush).toHaveBeenCalledWith('/create-layout'));
    expect(flush).toHaveBeenCalledTimes(1);

    // A save that was not stored does not hold the creator here. With no guard on the page the
    // link goes; in the studio the way out is handed to the studio's guard, which asks first
    // (layout-studio-leave-guard.test.tsx).
    routerPush.mockClear();
    flush.mockImplementation(async () => {
      studio.setState({ saveState: 'failed' });
    });
    act(() => controller.setLabel('kenji', 'KK'));
    fireEvent.click(back);
    await waitFor(() => expect(routerPush).toHaveBeenCalledWith('/create-layout'));
    expect(flush).toHaveBeenCalledTimes(2);

    // A press that asks for a new tab is the browser's to answer.
    fireEvent.click(back, { metaKey: true });
    expect(flush).toHaveBeenCalledTimes(2);
  });

  it('calls a blank layout nothing has been added to a new layout, not the sample', () => {
    const { controller, studio } = editing();
    render(
      <LayoutStudioProvider value={studio}>
        <LayoutStudioActionsProvider value={{ controller, saves: {} as LayoutSaveCoordinator, deliver: {} as LayoutDeliver, start: 'blank' }}>
          <LayoutStudioBar onOpenHelp={() => {}} helpButtonRef={null} />
        </LayoutStudioActionsProvider>
      </LayoutStudioProvider>,
    );
    expect(document.querySelector('[data-layout-studio-save]')!.textContent).toBe('New layout');
  });

  it('says where the layout stands with the server, and what the last edit was', () => {
    const { studio, controller, saves, show } = editing();
    render(show(<LayoutStudioBar onOpenHelp={() => {}} helpButtonRef={null} />));
    const save = document.querySelector('[data-layout-studio-save]')!;
    expect(save.textContent).toBe('Sample layout');
    act(() => controller.setLabel('kenji', 'K'));
    expect(save.textContent).toBe('Unsaved changes');
    expect(screen.getByRole('status').textContent).toBe('Named K');
    act(() => studio.setState({ saveState: 'saved' }));
    expect(save.textContent).toBe('Saved');
    act(() => studio.setState({ saveState: 'failed' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save again' }));
    expect(saves.retry).toHaveBeenCalledTimes(1);
  });
});

describe("the layout studio's inspector", () => {
  it('says what to do with nothing selected, and counts a group', () => {
    const { studio, show } = editing();
    render(show(<LayoutInspector />));
    const inspector = document.querySelector('[data-layout-studio-inspector]')!;
    expect(inspector.textContent).toBe('Select something in the scene to change it.');
    act(() => studio.setState({ selection: { kind: 'entities', entityIds: ['amara', 'kenji'] } }));
    expect(inspector.textContent).toBe('2 things selected');
    act(() => studio.setState({ selection: { kind: 'entity', entityId: 'scene-1-kit' } }));
    expect(inspector.textContent).toBe('The set is changed under Sets.');
  });

  it('reads a rider left behind in an older layout where it sits, not where it was stored', () => {
    const { studio, controller, show } = editing({ selection: { kind: 'entity', entityId: 'kenji' } });
    // A van that stands still, with KENJI seated 0.4 m along it.
    controller.commit('A van', [{ op: 'add_entity', sceneId: studio.getState().doc!.scenes[0]!.id, entityId: 'van', assetId: 'vehicle.sedan', x: 0, z: 0 }]);
    controller.commit('Seated', [
      { op: 'move_entity', entityId: 'kenji', x: 0.4, z: 0, headingDeg: 0 },
      { op: 'attach_entity', entityId: 'kenji', parentId: 'van' },
    ]);
    // As the operations left such a layout once: the van's place moved and turned, the rider's stored place not.
    const stale = JSON.parse(JSON.stringify(studio.getState().doc)) as NonNullable<ReturnType<typeof studio.getState>['doc']>;
    const van = stale.scenes[0]!.entities.find((candidate) => candidate.id === 'van')!;
    van.transform.position.x = 9;
    van.transform.rotationY = Math.PI / 2;
    studio.setState({ doc: stale });
    render(show(<LayoutInspector />));
    // The van faces -X now, and the rider's seat, 0.4 m to the van's right, is 0.4 m toward -Z.
    expect((screen.getByLabelText('Left / right (m)') as HTMLInputElement).value).toBe('9');
    expect((screen.getByLabelText('Forward / back (m)') as HTMLInputElement).value).toBe('-0.4');
    expect((screen.getByLabelText('Facing') as HTMLInputElement).value).toBe('90');
  });

  it('names, colours, moves, turns, sizes, duplicates and removes the selected subject', () => {
    const { studio, controller, show, entity } = editing({ selection: { kind: 'entity', entityId: 'kenji' } });
    render(show(<LayoutInspector />));

    const name = screen.getByLabelText('Name') as HTMLInputElement;
    expect(name.value).toBe('KENJI');
    fireEvent.change(name, { target: { value: 'DRIVER' } });
    fireEvent.blur(name);
    expect(entity('kenji')!.label).toEqual({ text: 'DRIVER', color: '#2f6fd6' });

    const colours = screen.getByRole('radiogroup', { name: 'Colour' });
    expect(within(colours).getByRole('radio', { name: 'Blue' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(within(colours).getByRole('radio', { name: 'Green' }));
    expect(entity('kenji')!.label).toEqual({ text: 'DRIVER', color: '#2fa35a' });

    const x = screen.getByLabelText('Left / right (m)') as HTMLInputElement;
    expect(x.value).toBe('5.6');
    fireEvent.change(x, { target: { value: '2.5' } });
    fireEvent.blur(x);
    expect(entity('kenji')!.transform.position.x).toBe(2.5);
    // Leaving a field as it was, or empty, writes nothing.
    const edits = () => studio.getState().doc;
    const before = edits();
    const z = screen.getByLabelText('Forward / back (m)') as HTMLInputElement;
    fireEvent.blur(z);
    fireEvent.change(z, { target: { value: '' } });
    fireEvent.blur(z);
    expect(edits()).toBe(before);
    expect(z.value).toBe('-1');

    // A drag of the slider is drawn at every step and is one undo.
    const facing = screen.getByLabelText('Facing') as HTMLInputElement;
    expect(facing.value).toBe('180');
    for (const value of ['150', '120', '90']) fireEvent.change(facing, { target: { value } });
    fireEvent.pointerUp(facing);
    expect(entity('kenji')!.transform.rotationY).toBeCloseTo(Math.PI / 2, 6);
    expect(facing.getAttribute('aria-valuetext')).toBe('90 degrees');
    act(() => controller.undo());
    expect(entity('kenji')!.transform.rotationY).toBeCloseTo(Math.PI, 6);

    // A drag let go outside the slider sends the slider no pointerup: its end is heard on the
    // window, so the next drag is a step of its own and not more of this one.
    fireEvent.pointerDown(facing);
    fireEvent.change(facing, { target: { value: '45' } });
    fireEvent.pointerUp(window);
    fireEvent.pointerDown(facing);
    fireEvent.change(facing, { target: { value: '10' } });
    fireEvent.pointerUp(window);
    act(() => controller.undo());
    expect(facing.value).toBe('45');
    act(() => controller.undo());
    expect(facing.value).toBe('180');
    // A heading that is no multiple of the slider's old step is shown as it is.
    act(() => controller.moveEntity('kenji', { headingDeg: 37 }));
    expect(facing.value).toBe('37');
    expect(facing.step).toBe('1');
    act(() => controller.undo());

    fireEvent.click(screen.getByRole('radio', { name: 'Turn' }));
    expect(studio.getState().gizmo).toBe('rotate');

    fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }));
    expect(studio.getState().selection).toEqual({ kind: 'entity', entityId: 'man-1' });
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(entity('man-1')).toBeUndefined();
    expect(studio.getState().selection).toBeNull();
  });

  it('keeps every number field as one field changes another, so Tab goes on from where it was', () => {
    const { studio, controller, show, entity } = editing();
    controller.commit('A wall', [{ op: 'add_entity', sceneId: studio.getState().sceneId!, entityId: 'wall', assetId: 'prim.wall', x: 0, z: 0 }]);
    act(() => studio.setState({ selection: { kind: 'entity', entityId: 'wall' } }));
    render(show(<LayoutInspector />));
    const field = (name: string) => document.querySelector<HTMLInputElement>(`[data-layout-studio-field="${name}"]`)!;
    const [size, width, tall] = [field('size'), field('size-x'), field('size-y')];
    size.focus();
    fireEvent.change(size, { target: { value: '2' } });
    // As Tab does: the next field is given the focus, and this one's edit is made on the way.
    act(() => width.focus());
    expect(entity('wall')!.transform.scale).toBe(2);
    expect(document.activeElement).toBe(width);
    expect(field('size-x')).toBe(width);
    expect([size.value, width.value, tall.value]).toEqual(['2', '6', '5.4']);
    // And on, from the width to the height.
    fireEvent.change(width, { target: { value: '9' } });
    act(() => tall.focus());
    expect(document.activeElement).toBe(tall);
    expect(entity('wall')!.params).toMatchObject({ sizeX: 9, sizeY: 5.4 });
    expect(size.value).toBe('1');

    // What is being typed is left alone by an edit from elsewhere, and a field that is only held is not.
    fireEvent.change(tall, { target: { value: '7.' } });
    const typing = tall.value;
    act(() => controller.moveEntity('wall', { size: { y: 3 } }));
    expect(tall.value).toBe(typing);
    act(() => width.focus());
    act(() => controller.moveEntity('wall', { size: { x: 4 } }));
    expect(width.value).toBe('4');
    // One the layout turns down goes back to what it holds.
    fireEvent.change(width, { target: { value: '99999' } });
    fireEvent.blur(width);
    expect(width.value).toBe('4');
    expect(studio.getState().notice?.tone).toBe('refused');
  });

  it('counts the steps of the arrow keys from a whole number, whatever the least is', () => {
    const { show } = editing({ selection: { kind: 'entity', entityId: 'kenji' } });
    render(show(<LayoutInspector />));
    const size = document.querySelector<HTMLInputElement>('[data-layout-studio-field="size"]')!;
    size.stepUp();
    expect(size.value).toBe('1.1');
  });

  it('follows an undo made elsewhere', () => {
    const { controller, show } = editing({ selection: { kind: 'entity', entityId: 'kenji' } });
    render(show(<LayoutInspector />));
    act(() => controller.setLabel('kenji', 'DRIVER'));
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('DRIVER');
    act(() => controller.undo());
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('KENJI');
  });
});

describe("the layout studio's mark", () => {
  it('of somebody told to lie where they fell reads Lie down, and Stand gets them up', () => {
    const person = (entityId: string, x: number) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId: 'person.man', x, z: 0, label: entityId });
    const fell = applyLayoutOps(createLayoutDoc(), [person('a', 0), person('b', 1.2), { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 2, by: 'b', on: 'a', move: 'cross', outcome: 'knocks_down' }] }]);
    if (!fell.ok) throw new Error('refused');
    const tracked = (doc: LayoutDoc) => doc.scenes[0]!.blocking[0]!.tracks.find((track) => track.entityId === 'a')!.marks;
    const { x, z } = tracked(fell.doc).at(-1)!.position;
    const lies = applyLayoutOps(fell.doc, [{ op: 'add_mark', shotId: 'sh1', entityId: 'a', mark: { time: 6, x, z, gait: 'lie' } }]);
    if (!lies.ok) throw new Error('refused');
    const markId = tracked(lies.doc).at(-1)!.id;
    const { studio, show } = editing({ doc: lies.doc, sceneId: 'sc1', shotId: 'sh1', mode: 'shoot', selection: { kind: 'mark', entityId: 'a', markId } });
    render(show(<LayoutShootPanel />));
    const gait = document.querySelector('[data-layout-studio-mark] select') as HTMLSelectElement;
    expect(gait.value).toBe('lie');
    fireEvent.change(gait, { target: { value: 'stand' } });
    const marks = tracked(studio.getState().doc as LayoutDoc);
    expect(marks.at(-1)).toMatchObject({ id: markId, gait: 'stand' });
    expect(marks.at(-1)!.joints).toBeUndefined();
    expect(marks.some((mark) => mark.fallen === 'rises')).toBe(true);
    expect(gait.value).toBe('stand');
  });

  it('that ends a fall reads Lie down, and Stand there says what to do', () => {
    const person = (entityId: string, x: number) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId: 'person.man', x, z: 0, label: entityId });
    const fell = applyLayoutOps(createLayoutDoc(), [{ op: 'update_shot', shotId: 'sh1', durationS: 9 }, person('a', 0), person('b', 1.2), { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 2, by: 'b', on: 'a', move: 'cross', outcome: 'knocks_down' }] }]);
    if (!fell.ok) throw new Error('refused');
    const markId = fell.doc.scenes[0]!.blocking[0]!.tracks.find((track) => track.entityId === 'a')!.marks.at(-1)!.id;
    const { studio, show } = editing({ doc: fell.doc, sceneId: 'sc1', shotId: 'sh1', mode: 'shoot', selection: { kind: 'mark', entityId: 'a', markId } });
    render(show(<LayoutShootPanel />));
    const gait = document.querySelector('[data-layout-studio-mark] select') as HTMLSelectElement;
    expect(gait.value).toBe('lie');
    fireEvent.change(gait, { target: { value: 'stand' } });
    expect(studio.getState().doc).toBe(fell.doc);
    expect(JSON.stringify(studio.getState().notice)).toContain('add a mark at 4.1 s or later');
    expect(gait.value).toBe('lie');
  });
});

describe("the layout studio's library", () => {
  const library = () => document.querySelector('[data-layout-studio-library]') as HTMLElement;

  it('picks a thing up as a tool, and adds it in the middle of the view without a pointer', () => {
    const { studio, show, entity } = editing();
    render(show(<LayoutStagePanel />));
    fireEvent.click(within(library()).getByRole('button', { name: 'Child' }));
    expect(studio.getState().tool).toEqual({ kind: 'place', assetId: 'person.child' });
    expect(within(library()).getByRole('button', { name: 'Child' }).getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('[data-layout-studio-armed]')!.textContent).toContain('Click the ground to add Child.');

    fireEvent.click(screen.getByRole('button', { name: 'Add it in the middle of the view' }));
    expect(entity('child-1')!.assetId).toBe('person.child');
    expect(studio.getState()).toMatchObject({ tool: null, selection: { kind: 'entity', entityId: 'child-1' } });
    expect(document.querySelector('[data-layout-studio-armed]')).toBeNull();

    // A second press on what is held puts it down.
    fireEvent.click(within(library()).getByRole('button', { name: 'Man' }));
    fireEvent.click(within(library()).getByRole('button', { name: 'Man' }));
    expect(studio.getState().tool).toBeNull();
  });

  it('changes group, searches, and says when nothing matches', () => {
    const { show } = editing();
    render(show(<LayoutStagePanel />));
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'vehicles' } });
    expect(within(library()).getByRole('button', { name: 'Sedan' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'sed' } });
    expect(within(library()).getAllByRole('button').map((row) => row.textContent)).toEqual(['Sedan']);
    // Said in a live region that was there before the search, so a screen reader hears it.
    const empty = document.querySelector('[data-layout-studio-library-empty]') as HTMLElement;
    expect(empty.getAttribute('role')).toBe('status');
    expect(empty.textContent).toBe('');
    fireEvent.change(screen.getByLabelText('Search'), { target: { value: 'zzz' } });
    expect(empty.textContent).toBe('Nothing by that name.');
  });

  it('changes the set in place of placing one, and can take it away', () => {
    const { studio, show } = editing();
    render(show(<LayoutStagePanel />));
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'sets' } });
    const kit = () => sceneOf(studio.getState())!.entities.find((candidate) => candidate.assetId.startsWith('env.'));
    expect(within(library()).getByRole('button', { name: 'City street' }).getAttribute('aria-pressed')).toBe('true');

    const other = within(library())
      .getAllByRole('button')
      .find((row) => row.dataset.asset && row.dataset.asset !== 'env.cityStreet')!;
    fireEvent.click(other);
    expect(kit()!.assetId).toBe(other.dataset.asset);
    expect(studio.getState().tool).toBeNull();
    expect(other.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(within(library()).getByRole('button', { name: 'No set' }));
    expect(kit()).toBeUndefined();
  });
});

describe("the layout studio's Shoot panel", () => {
  it('sets the length and the shape of the shot', () => {
    const { studio, show } = editing({ mode: 'shoot' });
    render(show(<LayoutShootPanel />));
    const length = screen.getByLabelText('Length (s)') as HTMLInputElement;
    expect(length.value).toBe('7');
    fireEvent.change(length, { target: { value: '9' } });
    fireEvent.blur(length);
    expect(shotOf(studio.getState())!.duration).toBe(9);
    // A length the layout's rules turn down leaves the layout alone, and the field shows what it holds.
    const longer = screen.getByLabelText('Length (s)') as HTMLInputElement;
    fireEvent.change(longer, { target: { value: '2' } });
    fireEvent.blur(longer);
    expect(shotOf(studio.getState())!.duration).toBe(9);
    expect(studio.getState().notice?.tone).toBe('refused');
    expect((screen.getByLabelText('Length (s)') as HTMLInputElement).value).toBe('9');
    fireEvent.change(screen.getByLabelText('Shape'), { target: { value: '9:16' } });
    expect(shotOf(studio.getState())!.aspect).toBe('9:16');
  });

  it('sets the lens, frames a subject and applies a camera move only when Apply is pressed', () => {
    const { studio, show } = editing({ mode: 'shoot' });
    render(show(<LayoutShootPanel />));
    const camera = within(document.querySelector('[data-layout-studio-camera]') as HTMLElement);
    expect((camera.getByLabelText('Lens') as HTMLSelectElement).value).toBe('24');
    fireEvent.change(camera.getByLabelText('Lens'), { target: { value: '50' } });
    expect(shotOf(studio.getState())!.camera.marks.every((mark) => mark.focalLength === 50)).toBe(true);
    // With nothing selected the framing is of the first labelled subject, and the panel says who.
    expect(camera.getByText('Framing AMARA')).toBeTruthy();

    const before = studio.getState().doc;
    const [frameApply, moveApply] = camera.getAllByRole('button', { name: 'Apply' }) as HTMLButtonElement[];
    expect(frameApply.disabled).toBe(true);
    fireEvent.change(camera.getByLabelText('Frame'), { target: { value: 'CU' } });
    // Choosing is not applying: arrowing through a list must not fill the undo list.
    expect(studio.getState().doc).toBe(before);
    fireEvent.click(frameApply);
    // The sample's orbit follows her, and goes on doing so in the size asked for.
    expect(studio.getState().notice?.text).toBe('Framed AMARA: Close-Up');
    expect(shotOf(studio.getState())!.camera.trackEntityId).toBe('amara');

    fireEvent.change(camera.getByLabelText('Camera move'), { target: { value: 'orbit-180' } });
    fireEvent.click(moveApply);
    expect(studio.getState().notice?.text).toMatch(/^Camera move: /);
  });

  it('shows no lens as chosen for a shot with no camera key, and keys the camera with the one then chosen', () => {
    const { studio, controller, show } = editing({ mode: 'shoot' });
    controller.attachView({
      gizmoHeld: false,
      revertToDocument: () => {},
      viewCenterOnGround: () => ({ x: 0, z: 0, heading: 0 }),
      viewPose: () => ({ x: 3, y: 1.6, z: 4, pan: 0, tilt: 0, focalLength: 35 }),
      snapSelectionToGround: () => {},
      viewFrom: () => {},
      frameSelection: () => {},
      orbitBy: () => {},
      zoomBy: () => {},
    });
    for (const key of [...shotOf(studio.getState())!.camera.marks]) controller.removeMark('camera', key.id);
    act(() => studio.setState({ selection: null }));
    render(show(<LayoutShootPanel />));
    const lens = within(document.querySelector('[data-layout-studio-camera]') as HTMLElement).getByLabelText('Lens') as HTMLSelectElement;
    // Not the list's first lens, as a select with no matching option would show.
    expect(lens.value).toBe('');
    expect(lens.selectedOptions[0].textContent).toBe('No lens set');

    fireEvent.change(lens, { target: { value: '85' } });
    expect(shotOf(studio.getState())!.camera.marks.map((key) => key.focalLength)).toEqual([85]);
    expect(lens.value).toBe('85');
  });

  it('says that a lens chosen for a shot that zooms sets the whole shot', () => {
    const { studio, controller, show } = editing({ mode: 'shoot' });
    render(show(<LayoutShootPanel />));
    const camera = document.querySelector('[data-layout-studio-camera]') as HTMLElement;
    const hint = 'The camera changes lens during this shot. Choosing a lens here sets it for the whole shot.';
    expect(camera.textContent).not.toContain(hint);
    const keys = shotOf(studio.getState())!.camera.marks;
    expect(keys.length).toBeGreaterThan(1);
    act(() => {
      controller.commit('zoom', [{ op: 'update_camera_mark', shotId: shotOf(studio.getState())!.id, markId: keys[keys.length - 1].id, focalLengthMm: 85 }]);
    });
    expect(camera.textContent).toContain(hint);
    fireEvent.change(within(camera).getByLabelText('Lens'), { target: { value: '50' } });
    expect(camera.textContent).not.toContain(hint);
  });

  it('gives the selected subject marks and an action, and the camera keys', () => {
    const { studio, show } = editing({ mode: 'shoot' });
    render(show(<LayoutShootPanel />));
    const movement = () => within(document.querySelector('[data-layout-studio-movement]') as HTMLElement);
    expect(movement().getByText('Select a person or a thing to give it marks.')).toBeTruthy();

    act(() => studio.setState({ selection: { kind: 'entity', entityId: 'kenji' }, time: 2 }));
    fireEvent.click(movement().getByRole('button', { name: 'Add a mark here' }));
    expect(takeOf(studio.getState())!.tracks.find((track) => track.entityId === 'kenji')!.marks.map((mark) => mark.time)).toEqual([0, 2]);

    fireEvent.click(movement().getByRole('button', { name: 'Place marks by clicking the ground' }));
    expect(studio.getState().tool).toEqual({ kind: 'mark' });
    fireEvent.click(movement().getByRole('button', { name: 'Place marks by clicking the ground' }));
    expect(studio.getState().tool).toBeNull();

    fireEvent.change(movement().getByLabelText('Action'), { target: { value: 'wave' } });
    fireEvent.click(movement().getByRole('button', { name: 'Apply' }));
    expect(studio.getState().notice?.tone).toBe('done');

    // A car has marks, and no action of a person's.
    act(() => studio.setState({ selection: { kind: 'entity', entityId: 'car' } }));
    expect(movement().queryByLabelText('Action')).toBeNull();

    act(() => studio.setState({ selection: { kind: 'camera' }, time: 3 }));
    const keys = shotOf(studio.getState())!.camera.marks.length;
    expect(movement().getByRole('button', { name: 'Add a camera key here' })).toBeTruthy();
    expect(shotOf(studio.getState())!.camera.marks).toHaveLength(keys);
  });

  it('retimes, regaits and removes the selected mark', () => {
    const { studio, show } = editing({ mode: 'shoot' });
    const marks = () => takeOf(studio.getState())!.tracks.find((track) => track.entityId === 'amara')!.marks;
    const second = marks()[1];
    act(() => studio.setState({ selection: { kind: 'mark', entityId: 'amara', markId: second.id } }));
    render(show(<LayoutShootPanel />));
    const panel = within(document.querySelector('[data-layout-studio-mark]') as HTMLElement);

    const time = panel.getByLabelText('Time (s)') as HTMLInputElement;
    expect(time.value).toBe('5');
    fireEvent.change(time, { target: { value: '4.5' } });
    fireEvent.blur(time);
    expect(marks().find((mark) => mark.id === second.id)!.time).toBe(4.5);

    fireEvent.change(panel.getByLabelText('How they get there'), { target: { value: 'jog' } });
    expect(marks().find((mark) => mark.id === second.id)!.gait).toBe('jog');

    fireEvent.click(panel.getByRole('button', { name: 'Remove this mark' }));
    expect(marks().some((mark) => mark.id === second.id)).toBe(false);
    expect(studio.getState().selection).toEqual({ kind: 'entity', entityId: 'amara' });
    expect(document.querySelector('[data-layout-studio-mark]')).toBeNull();
  });

  it('says how the camera goes through its keys, and changes it as one step that can be undone', () => {
    const { studio, controller, show } = editing({ mode: 'shoot' });
    render(show(<LayoutShootPanel />));
    // The sample's camera orbits through keys of its own, and flows as every new shot does.
    const field = screen.getByLabelText('Between keys');
    expect(field).toHaveValue('flow');
    fireEvent.change(field, { target: { value: 'stops' } });
    expect(shotOf(studio.getState())!.camera).not.toHaveProperty('path');
    act(() => controller.undo());
    expect(shotOf(studio.getState())!.camera.path).toBe('flow');
    // With no key between two others there is nowhere to stop, and nothing to choose.
    act(() => {
      for (const key of shotOf(studio.getState())!.camera.marks.slice(2)) controller.removeMark('camera', key.id);
    });
    expect(screen.queryByLabelText('Between keys')).toBeNull();
  });
});

describe("the layout studio's lane of marks", () => {
  it('shows the marks of what is selected at their times, and a press selects one and goes to it', () => {
    const studio = sampleStudioStore({ playing: true });
    render(inStudio(studio, <LayoutMarkLane />));
    expect(document.querySelector('[data-layout-studio-lane]')!.textContent).toBe('Select a person, a thing or the camera to see its marks here.');

    act(() => studio.setState({ selection: { kind: 'entity', entityId: 'amara' } }));
    const lane = screen.getByRole('group', { name: 'Marks of AMARA' });
    const chips = within(lane).getAllByRole('button');
    expect(chips.map((chip) => chip.getAttribute('aria-label'))).toEqual(['Mark at 0 s', 'Mark at 5 s', 'Mark at 5.3 s']);
    expect(chips[1].style.left).toBe('71.429%');

    fireEvent.click(chips[1]);
    const marks = takeOf(studio.getState())!.tracks.find((track) => track.entityId === 'amara')!.marks;
    expect(studio.getState()).toMatchObject({ selection: { kind: 'mark', entityId: 'amara', markId: marks[1].id }, time: 5, playing: false });
    // The lane stays the subject's while one of its marks is selected.
    expect(within(screen.getByRole('group', { name: 'Marks of AMARA' })).getAllByRole('button')[1].getAttribute('aria-pressed')).toBe('true');

    act(() => studio.setState({ selection: { kind: 'entity', entityId: 'kenji' } }));
    expect(screen.getByRole('group', { name: 'Marks of KENJI' }).textContent).toBe('No marks yet.');

    act(() => studio.setState({ selection: { kind: 'camera' } }));
    expect(within(screen.getByRole('group', { name: 'Camera keys' })).getAllByRole('button').length).toBeGreaterThan(1);
  });

  it('does not render again for the clock', () => {
    const studio = sampleStudioStore({ selection: { kind: 'entity', entityId: 'amara' } });
    const onRender = vi.fn();
    render(
      inStudio(
        studio,
        <Profiler id="lane" onRender={onRender}>
          <LayoutMarkLane />
        </Profiler>,
      ),
    );
    const rendersAtRest = onRender.mock.calls.length;
    for (let frame = 1; frame <= 30; frame++) act(() => studio.setState({ time: frame / 24 }));
    expect(onRender.mock.calls.length).toBe(rendersAtRest);
  });
});

describe("the layout studio's editing keys", () => {
  it('undo, redo, duplicate and remove do what the buttons do', () => {
    const { studio, controller, entity } = editing({ selection: { kind: 'entity', entityId: 'car' } });
    const run = (command: Parameters<typeof runLayoutStudioEdit>[1]) => runLayoutStudioEdit({ store: studio, controller }, command);
    run({ kind: 'duplicate' });
    expect(entity('sedan-1')).toBeTruthy();
    run({ kind: 'remove' });
    expect(entity('sedan-1')).toBeUndefined();
    run({ kind: 'undo' });
    expect(entity('sedan-1')).toBeTruthy();
    run({ kind: 'redo' });
    expect(entity('sedan-1')).toBeUndefined();
    // Delete with nothing selected is a slip: nothing is said about it.
    const notice = studio.getState().notice;
    run({ kind: 'remove' });
    expect(studio.getState().notice).toBe(notice);
  });

  it('G and R set what a drag does, 1 and 2 the step, M the mark tool, Escape lets go', () => {
    const { studio, controller } = editing({ selection: { kind: 'entity', entityId: 'kenji' } });
    const run = (command: Parameters<typeof runLayoutStudioEdit>[1]) => runLayoutStudioEdit({ store: studio, controller }, command);
    run({ kind: 'gizmo', gizmo: 'rotate' });
    expect(studio.getState().gizmo).toBe('rotate');
    run({ kind: 'toggleMarkTool' });
    // The mark tool belongs to Shoot, so asking for it goes there.
    expect(studio.getState()).toMatchObject({ tool: { kind: 'mark' }, mode: 'shoot' });
    run({ kind: 'mode', mode: 'stage' });
    expect(studio.getState()).toMatchObject({ tool: null, mode: 'stage' });
    run({ kind: 'toggleMarkTool' });
    run({ kind: 'letGo' });
    expect(studio.getState()).toMatchObject({ tool: null, selection: { kind: 'entity', entityId: 'kenji' } });
    run({ kind: 'letGo' });
    expect(studio.getState().selection).toBeNull();
  });
});

describe("the Stage step's light", () => {
  const environment = (studio: LayoutStudioStore) => sceneOf(studio.getState())!.environment;
  const choose = (name: string, value: string) => fireEvent.change(screen.getByRole('combobox', { name }), { target: { value } });

  it('is set by time of day, by the side of the picture it comes from, and by colour', () => {
    const { studio, controller, show } = editing({ mode: 'stage' });
    render(show(<LayoutStagePanel />));
    expect((screen.getByRole('combobox', { name: 'Light from' }) as HTMLSelectElement).value).toBe('');
    choose('Time of day', 'night');
    choose('Light from', 'back_left');
    choose('Colour', '#9fb6d8');
    expect(environment(studio)).toMatchObject({ lighting: 'night', sunColor: '#9fb6d8' });
    // What was chosen is what the card shows, read back from where the light stands.
    expect((screen.getByRole('combobox', { name: 'Light from' }) as HTMLSelectElement).value).toBe('back_left');
    act(() => controller.undo());
    expect(environment(studio)).not.toHaveProperty('sunColor');
  });

  it('adds up to four lamps, puts one on a subject, and takes them out', () => {
    const { studio, show } = editing({ mode: 'stage' });
    render(show(<LayoutStagePanel />));
    const add = () => fireEvent.click(screen.getByRole('button', { name: 'Add a lamp' }));
    add();
    const first = screen.getByRole('group', { name: 'Lamp 1' });
    const subject = sceneOf(studio.getState())!.entities.find((entity) => entity.label)!;
    fireEvent.change(within(first).getByRole('combobox', { name: 'Moves with' }), { target: { value: subject.id } });
    expect(environment(studio).lamps).toMatchObject([{ id: 'lamp-1', on: subject.id, x: 1, y: 2, z: 0 }]);
    fireEvent.change(within(screen.getByRole('group', { name: 'Lamp 1' })).getByRole('combobox', { name: 'Moves with' }), { target: { value: '' } });
    expect(environment(studio).lamps![0]).not.toHaveProperty('on');
    add();
    add();
    add();
    expect(screen.queryByRole('button', { name: 'Add a lamp' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove lamp 2' }));
    expect(environment(studio).lamps!.map((lamp) => lamp.id)).toEqual(['lamp-1', 'lamp-3', 'lamp-4']);
  });
});

describe("the Stage step's looks", () => {
  const JUNE = 'aaaaaaaa-0000-4000-8000-000000000001';
  const STREET = 'aaaaaaaa-0000-4000-8000-000000000002';
  const THEIRS = 'aaaaaaaa-0000-4000-8000-000000000009';
  const picture = (id: string, name: string) => ({ id, name, src: `https://media.example/${id}.png` });
  const scene = (studio: LayoutStudioStore) => sceneOf(studio.getState())!;
  const group = (name: string) => within(screen.getByRole('group', { name }));
  const write = (field: HTMLElement, value: string) => {
    fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);
  };
  const library = (more: Partial<LayoutStudioPictures> = {}): LayoutStudioPictures => ({
    page: vi.fn(async () => ({ pictures: [picture(JUNE, 'Red raincoat'), picture(STREET, '')], next: null })),
    find: vi.fn(async (ids: readonly string[]) => new Map(ids.map((id) => [id, id === THEIRS ? null : picture(id, 'Red raincoat')]))),
    ...more,
  });

  it('are words for whoever is selected and for the place, written when the field is left', () => {
    const { studio, controller, show, entity } = editing({ mode: 'stage' });
    render(show(<LayoutStagePanel />));
    expect(screen.getByText('Select a person or a thing to say how it looks.')).toBeTruthy();
    write(group('The place').getByRole('textbox', { name: 'In words' }), 'wet street,\n  neon signs ');
    expect(scene(studio).look).toEqual({ words: 'wet street, neon signs' });

    act(() => studio.setState({ selection: { kind: 'entity', entityId: 'amara' } }));
    const name = entity('amara')!.label!.text;
    const field = () => group(name).getByRole('textbox', { name: 'In words' }) as HTMLTextAreaElement;
    fireEvent.change(field(), { target: { value: 'red raincoat' } });
    // The Enter that accepts an input method's conversion is not the one that ends the field.
    field().focus();
    fireEvent.keyDown(field(), { key: 'Enter', isComposing: true });
    expect(entity('amara')).not.toHaveProperty('look');
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(entity('amara')!.look).toEqual({ words: 'red raincoat' });
    write(field(), '');
    expect(entity('amara')).not.toHaveProperty('look');
    act(() => controller.undo());
    expect(field().value).toBe('red raincoat');
    // With no library to choose from (a panel by itself), no picture is offered.
    expect(screen.queryByRole('button', { name: 'Choose a picture' })).toBeNull();
  });

  it('take a picture from the creator\'s own, show it, change it and take it out', async () => {
    const pictures = library();
    const { show, entity } = editing({ mode: 'stage', selection: { kind: 'entity', entityId: 'amara' } }, { pictures });
    render(show(<LayoutStagePanel />));
    const name = entity('amara')!.label!.text;
    fireEvent.click(group(name).getByRole('button', { name: 'Choose a picture' }));
    const dialog = () => screen.getByRole('dialog', { name: `A picture for ${name}` });
    // One with no title and no prompt still has a name to be found by.
    expect(await within(dialog()).findByRole('button', { name: 'A picture' })).toBeTruthy();
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Red raincoat' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    // What is stored is the id, and nothing of where the picture is shown from.
    expect(entity('amara')!.look).toEqual({ generationId: JUNE });
    expect((await screen.findByRole('img', { name: `The picture for ${name}` })).getAttribute('src')).toContain(JUNE);

    fireEvent.click(group(name).getByRole('button', { name: 'Change' }));
    expect((await within(dialog()).findByRole('button', { name: 'Red raincoat' })).getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(group(name).getByRole('button', { name: 'Take out' }));
    expect(entity('amara')).not.toHaveProperty('look');
  });

  it('say of a picture that is not the creator\'s only that it cannot be used', async () => {
    const { controller, show } = editing({ mode: 'stage' }, { pictures: library() });
    act(() => controller.setLook(null, { generationId: THEIRS }));
    render(show(<LayoutStagePanel />));
    expect(await group('The place').findByText('This picture cannot be used. Choose another.')).toBeTruthy();
    expect(group('The place').queryByRole('img')).toBeNull();
  });

  it('are read again where one does not load, and one that is gone since is said to be', async () => {
    const find = vi
      .fn<LayoutStudioPictures['find']>()
      .mockResolvedValueOnce(new Map([[JUNE, picture(JUNE, '')]]))
      .mockResolvedValueOnce(new Map([[JUNE, { ...picture(JUNE, ''), src: 'https://media.example/signed-again.png' }]]))
      .mockResolvedValueOnce(new Map([[JUNE, null]]));
    const { controller, show } = editing({ mode: 'stage' }, { pictures: library({ find }) });
    act(() => void controller.setLook(null, { generationId: JUNE }));
    render(show(<LayoutStagePanel />));
    const shown = () => group('The place').findByRole('img');
    fireEvent.error(await shown());
    await waitFor(async () => expect((await shown()).getAttribute('src')).toContain('signed-again'));
    expect(find.mock.calls).toEqual([[[JUNE], false], [[JUNE], true]]);
    fireEvent.error(await shown());
    expect(await group('The place').findByText('This picture cannot be used. Choose another.')).toBeTruthy();
  });

  it('load more pictures, list one that moved between two pages once, and try again where that failed', async () => {
    const page = vi
      .fn<LayoutStudioPictures['page']>()
      .mockRejectedValueOnce(new Error('down'))
      .mockResolvedValueOnce({ pictures: [picture(JUNE, 'one')], next: '48' })
      .mockResolvedValueOnce({ pictures: [picture(JUNE, 'one'), picture(STREET, 'two')], next: null });
    const { show } = editing({ mode: 'stage' }, { pictures: library({ page }) });
    render(show(<LayoutStagePanel />));
    fireEvent.click(group('The place').getByRole('button', { name: 'Choose a picture' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Could not load your pictures. Try again' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByRole('button', { name: 'two' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'one' })).toHaveLength(1);
    expect(page.mock.calls.map(([cursor]) => cursor)).toEqual([null, null, '48']);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('go with a copy of who has them', () => {
    const { studio, controller } = editing({ mode: 'stage', selection: { kind: 'entity', entityId: 'amara' } });
    controller.setLook('amara', { words: 'red raincoat', generationId: JUNE });
    expect(controller.duplicateSelected()).toBe(true);
    expect(scene(studio).entities.filter((one) => one.look?.generationId === JUNE)).toHaveLength(2);
  });
});

describe("the Shoot step's sound", () => {
  const cuesOf = (studio: LayoutStudioStore) => shotOf(studio.getState())!.cues;
  const write = (field: HTMLElement, value: string) => {
    fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);
  };
  const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

  it('adds a line at the playhead for who is selected, once it has words', () => {
    const { studio, controller, show } = editing({ mode: 'shoot', time: 2, selection: { kind: 'entity', entityId: 'amara' } });
    render(show(<LayoutShootPanel />));
    press('Add a line');
    const field = screen.getByRole('textbox', { name: 'What do they say?' });
    expect(document.activeElement).toBe(field);
    press('Add');
    expect(cuesOf(studio)).toBeUndefined();
    fireEvent.change(field, { target: { value: 'Wait for\n me! ' } });
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
    expect(cuesOf(studio)).toBeUndefined();
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add a line' }));
    expect(cuesOf(studio)).toEqual([{ id: 'line-1', kind: 'line', at: 2, by: 'amara', text: 'Wait for me!' }]);

    const line = () => within(screen.getByRole('group', { name: /^Line at/ }));
    write(line().getByRole('textbox', { name: 'How they say it' }), 'out of breath');
    fireEvent.change(line().getByRole('combobox', { name: 'Who says it' }), { target: { value: 'kenji' } });
    write(line().getByRole('spinbutton', { name: 'Starts at (s)' }), '3.5');
    expect(cuesOf(studio)).toEqual([{ id: 'line-1', kind: 'line', at: 3.5, by: 'kenji', text: 'Wait for me!', delivery: 'out of breath' }]);
    write(line().getByRole('textbox', { name: 'How they say it' }), '');
    expect(cuesOf(studio)![0]).not.toHaveProperty('delivery');
    fireEvent.click(line().getByRole('button', { name: 'Go to it' }));
    expect(studio.getState().time).toBe(3.5);
    fireEvent.click(line().getByRole('button', { name: 'Remove' }));
    expect(cuesOf(studio)).toBeUndefined();
    act(() => controller.undo());
    expect(cuesOf(studio)).toHaveLength(1);
  });

  it('gives a sound a length and takes it back, and shows where each is on the timeline', () => {
    const { studio, show } = editing({ mode: 'shoot' });
    render(
      show(
        <>
          <LayoutShootPanel />
          <LayoutTimeline />
        </>,
      ),
    );
    expect(document.querySelector('[data-layout-studio-cues]')).toBeNull();
    press('Add a sound');
    fireEvent.change(screen.getByRole('textbox', { name: 'What is heard?' }), { target: { value: 'steady rain' } });
    press('Add');
    const length = () => screen.getByRole('spinbutton', { name: 'Length (s), 0 for a moment' });
    write(length(), '3.5');
    expect(cuesOf(studio)).toEqual([{ id: 'sound-1', kind: 'sound', at: 0, length: 3.5, text: 'steady rain' }]);
    const bar = document.querySelector('[data-layout-studio-cues] span') as HTMLElement;
    expect(bar.style.width).toBe('50%');
    write(length(), '0');
    expect(cuesOf(studio)![0]).not.toHaveProperty('length');
  });

  it('adds nothing when a new cue is cancelled, whatever was typed', () => {
    const { studio, show } = editing({ mode: 'shoot' });
    render(show(<LayoutShootPanel />));
    press('Add music');
    const field = screen.getByRole('textbox', { name: 'What music plays?' }) as HTMLInputElement;
    act(() => field.focus());
    fireEvent.change(field, { target: { value: 'slow piano' } });
    // As a press or Tab does it: the focus leaves the field for Cancel before Cancel is pressed.
    act(() => screen.getByRole('button', { name: 'Cancel' }).focus());
    expect(field.value).toBe('slow piano');
    press('Cancel');
    expect(cuesOf(studio)).toBeUndefined();
    expect(screen.queryByRole('textbox', { name: 'What music plays?' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add music' }));
  });

  it('keeps the words of a cue that is turned down, new or changed, and says why', () => {
    const { studio, show } = editing({ mode: 'shoot' });
    render(show(<LayoutShootPanel />));
    press('Add a line');
    const field = () => screen.getByRole('textbox', { name: 'What do they say?' }) as HTMLInputElement;
    const typed = 'I <3 you, wait for me at the station';
    act(() => field().focus());
    fireEvent.change(field(), { target: { value: typed } });
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(cuesOf(studio)).toBeUndefined();
    expect(field().value).toBe(typed);
    expect(document.activeElement).toBe(field());
    const why = document.getElementById(field().getAttribute('aria-describedby')!)!;
    expect(why.textContent).toMatch(/can't be made: .*angle brackets/u);
    fireEvent.change(field(), { target: { value: 'I love you, wait for me at the station' } });
    expect(field().getAttribute('aria-describedby')).toBeNull();
    press('Add');
    expect(cuesOf(studio)!.map(({ text }) => text)).toEqual(['I love you, wait for me at the station']);

    const said = () => screen.getByRole('textbox', { name: 'What they say' }) as HTMLInputElement;
    write(said(), typed);
    expect(said().value).toBe(typed);
    expect(studio.getState().notice).toMatchObject({ tone: 'refused', text: expect.stringMatching(/angle brackets/u) });
    write(said(), 'Wait for me!');
    expect(cuesOf(studio)![0]!.text).toBe('Wait for me!');
  });
});
