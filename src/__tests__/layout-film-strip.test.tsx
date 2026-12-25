import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import LayoutShootPanel from '@/app/create-layout/LayoutShootPanel';
import LayoutTimeline from '@/app/create-layout/LayoutTimeline';
import LayoutViewGuides, { LayoutGuidesButton } from '@/app/create-layout/LayoutViewGuides';
import { applyLayoutOps } from '@/lib/layout-ops';
import { runLayoutStudioCommand, runLayoutStudioEdit } from '@/lib/layout-studio-commands';
import { createLayoutStudioController } from '@/lib/layout-studio-controller';
import type { LayoutDeliver } from '@/lib/layout-studio-deliver';
import type { LayoutSaveCoordinator } from '@/lib/layout-studio-save-coordinator';
import type { LayoutStudioState } from '@/lib/layout-studio-store';
import { LayoutStudioActionsProvider, LayoutStudioProvider } from '@/lib/use-layout-studio';

import { sampleStudioStore } from './layout-studio-test-support';

// Drawn without the 3D view, as the studio's other panels are: jsdom has no WebGL.
function studio(more: Partial<LayoutStudioState> = {}) {
  const store = sampleStudioStore({ mode: 'shoot', ...more });
  const controller = createLayoutStudioController(store);
  render(
    <LayoutStudioProvider value={store}>
      <LayoutStudioActionsProvider value={{ controller, saves: {} as LayoutSaveCoordinator, deliver: {} as LayoutDeliver }}>
        <LayoutTimeline />
        <LayoutShootPanel />
        <LayoutViewGuides />
        <LayoutGuidesButton />
      </LayoutStudioActionsProvider>
    </LayoutStudioProvider>,
  );
  return { store, controller, film: () => store.getState().doc!.films?.[0] };
}
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const cuts = () => within(screen.getByRole('group', { name: /^Cuts of/ })).getAllByRole('button');

afterEach(cleanup);

describe('the shots of a layout, under the timeline in Shoot', () => {
  it('makes a second shot of the same action from the open camera, opens it, and opens the first again', () => {
    const { store } = studio({ time: 2, selection: { kind: 'entity', entityId: 'amara' } });
    expect(screen.getByRole('button', { name: 'Open shot 1A' }).getAttribute('aria-pressed')).toBe('true');
    press('New shot');
    const { shots } = store.getState().doc!.scenes[0]!;
    expect(shots.map((shot) => [shot.id, shot.name, shot.duration])).toEqual([['shot-1', '1A', 7], ['shot-2', '1B', 7]]);
    expect(shots[1]!.camera.marks[0]).toMatchObject({ position: shots[0]!.camera.marks[0]!.position });
    // The same moment and the same person, from the new camera.
    expect(store.getState()).toMatchObject({ shotId: 'shot-2', time: 2, selection: { kind: 'entity', entityId: 'amara' } });
    press('Open shot 1A');
    expect(store.getState().shotId).toBe('shot-1');
  });

  it('is Shoot’s alone', () => {
    const { store } = studio();
    expect(document.querySelector('[data-layout-studio-strip]')).not.toBeNull();
    act(() => store.setState({ mode: 'stage' }));
    expect(document.querySelector('[data-layout-studio-strip]')).toBeNull();
  });
});

describe('a shake of the camera, in the camera card', () => {
  it('is put at the playhead, changed by its time and kind, and removed', () => {
    const { store } = studio({ time: 2.01 });
    const shakes = () => store.getState().doc!.scenes[0]!.shots[0]!.camera.shakes;
    press('Shake the camera here');
    // On the frame the playhead is nearest to.
    expect(shakes()).toEqual([{ time: 2, duration: 0.5, strength: 0.7, feel: 'hit' }]);
    fireEvent.change(screen.getByRole('combobox', { name: 'How' }), { target: { value: 'rumble' } });
    const at = screen.getByRole('spinbutton', { name: 'Shake at (s)' });
    fireEvent.change(at, { target: { value: '4' } });
    fireEvent.blur(at);
    expect(shakes()).toEqual([{ time: 4, duration: 1.5, strength: 0.6, feel: 'rumble' }]);
    press('Remove this shake');
    expect(shakes()).toBeUndefined();
  });

  it('says what of the scene shakes it by itself, and stops that and lets it again', () => {
    const { store } = studio({ time: 2 });
    const state = () => document.querySelector('[data-layout-studio-shakes-by-effects]')?.getAttribute('data-layout-studio-shakes-by-effects');
    const shakes = () => store.getState().doc!.scenes[0]!.shots[0]!.camera.shakes;
    expect(state()).toBeUndefined();
    const { doc } = store.getState();
    const burst = applyLayoutOps(doc!, [{ op: 'set_effect', sceneId: 'scene-1', effectId: 'boom', kind: 'explosion', startS: 3, at: { x: 0, y: 0, z: 0 } }]);
    if (!burst.ok) throw new Error(JSON.stringify(burst.errors));
    act(() => store.setState({ doc: burst.doc }));
    expect(screen.getByText(/shake a camera near them by themselves: here at 3 s\./u)).toBeTruthy();
    press('Keep this camera still');
    expect([shakes(), state()]).toEqual([[], 'off']);
    press('Let them shake it');
    expect([shakes(), state()]).toEqual([undefined, 'on']);
    // One too far off to be felt is not said to shake it, as the report does not.
    const far = applyLayoutOps(burst.doc, [{ op: 'set_effect', sceneId: 'scene-1', effectId: 'far', kind: 'explosion', startS: 5, at: { x: 0, y: 0, z: -90 } }]);
    if (!far.ok) throw new Error(JSON.stringify(far.errors));
    act(() => store.setState({ doc: far.doc }));
    expect(screen.getByText(/by themselves: here at 3 s\./u)).toBeTruthy();
    // With a shake of its own the list is the camera's, and its last one gone leaves the scene's.
    press('Shake the camera here');
    expect(screen.queryByRole('button', { name: 'Keep this camera still' })).toBeNull();
    press('Remove this shake');
    expect([shakes(), state()]).toEqual([undefined, 'on']);
  });
});

describe('the film strip', () => {
  const filmed = () => {
    const s = studio();
    press('New shot');
    press('Make a film');
    return s;
  };

  it('cuts the shots together, and a cut opens its shot where it starts with its settings beside it', () => {
    const { store, film } = filmed();
    expect(film()!.cuts).toEqual([{ shotId: 'shot-1', from: 0, to: 3.5 }, { shotId: 'shot-2', from: 3.5, to: 7 }]);
    expect(cuts().map((cut) => cut.getAttribute('aria-label'))).toEqual(['Cut 1, shot 1A, 3.5 s', 'Cut 2, shot 1B, 3.5 s']);
    fireEvent.click(cuts()[1]!);
    expect(store.getState()).toMatchObject({ shotId: 'shot-2', time: 3.5, filmCut: { filmId: 'film-1', index: 1 } });
    expect(screen.getByRole('heading', { name: 'Cut 2: shot 1B' })).toBeTruthy();
  });

  it('sets a cut by its fields: its window, how it comes in, its speed and its place', () => {
    const { store, film } = filmed();
    fireEvent.click(cuts()[1]!);
    const from = screen.getByRole('spinbutton', { name: 'From (s)' });
    fireEvent.change(from, { target: { value: '5' } });
    fireEvent.blur(from);
    fireEvent.change(screen.getByRole('combobox', { name: 'Comes in with' }), { target: { value: 'dissolve' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Speed' }), { target: { value: 'half' } });
    expect(film()!.cuts[1]).toEqual({ shotId: 'shot-2', from: 5, to: 7, in: { kind: 'dissolve', s: 0.5 }, speed: [{ at: 5, rate: 0.5 }] });
    // Two seconds at half speed.
    expect(cuts()[1]!.getAttribute('aria-label')).toBe('Cut 2, shot 1B, 4 s');
    press('Move earlier');
    expect(film()!.cuts.map((cut) => cut.shotId)).toEqual(['shot-2', 'shot-1']);
    expect(store.getState().filmCut!.index).toBe(0);
    // First, it has nothing to dissolve from, and is not offered to.
    expect(film()!.cuts[0]!.in).toBeUndefined();
    expect(within(screen.getByRole('combobox', { name: 'Comes in with' })).queryByRole('option', { name: 'A dissolve' })).toBeNull();
    press('Remove this cut');
    expect(film()!.cuts).toEqual([{ shotId: 'shot-1', from: 0, to: 3.5 }]);
    expect(screen.queryByRole('heading', { name: /^Cut / })).toBeNull();
    press('Add this shot');
    expect(film()!.cuts[1]).toEqual({ shotId: 'shot-2', from: 0, to: 7 });
  });

  it('plays the film with the timeline as its clock, and Pause and the shot are one press away', () => {
    const { store } = filmed();
    press('Play film');
    expect(store.getState()).toMatchObject({ playing: false, filmView: { id: 'film-1', time: 0, playing: true } });
    expect((screen.getByRole('slider', { name: 'Time in the film' }) as HTMLInputElement).max).toBe('168');
    act(() => store.setState({ filmView: { id: 'film-1', time: 2.5, playing: true } }));
    expect(document.querySelector('[data-layout-studio-timecode]')!.textContent).toBe('00:02.5 / 00:07.0');
    press('Pause film');
    expect(store.getState().filmView).toEqual({ id: 'film-1', time: 2.5, playing: false });
    press('Open shot 1A');
    expect(store.getState().filmView).toBeNull();
    expect(screen.getByRole('slider', { name: 'Time in the shot' })).toBeTruthy();
  });

  // The review of the film, 2026-12-25: each of these was acted out against the strip as it was.
  describe('as the review found it', () => {
    const type = (label: string, value: string) => {
      const field = screen.getByRole('spinbutton', { name: label });
      field.focus();
      fireEvent.change(field, { target: { value } });
    };
    const drag = (index: number, to: number, before: () => void = () => {}) => {
      [...document.querySelectorAll<HTMLElement>('[data-layout-studio-cut]')].forEach((block, at) => vi.spyOn(block, 'getBoundingClientRect').mockReturnValue({ left: at * 100, width: 100 } as DOMRect));
      const face = cuts()[index]!;
      face.setPointerCapture = vi.fn();
      fireEvent.pointerDown(face, { button: 0, clientX: index * 100 + 50 });
      fireEvent.pointerMove(face, { clientX: to });
      before();
      return face;
    };
    const edgeOf = (cut: number, edge: 'from' | 'to') => {
      const block = document.querySelector<HTMLElement>(`[data-layout-studio-cut="${cut}"]`)!;
      Object.defineProperty(block, 'offsetWidth', { value: 350, configurable: true });
      const handle = block.querySelector<HTMLElement>(`[data-layout-studio-trim="${edge}"]`)!;
      handle.setPointerCapture = vi.fn();
      return handle;
    };
    const people = (store: ReturnType<typeof studio>['store']) => store.getState().doc!.scenes[0]!.entities.map((entity) => entity.id);

    it('S1: Delete is the selected cut’s and never the person’s who was selected before it', () => {
      const { store, controller, film } = filmed();
      const everybody = people(store);
      act(() => store.setState({ selection: { kind: 'entity', entityId: 'amara' } }));
      fireEvent.click(cuts()[1]!);
      act(() => runLayoutStudioEdit({ store, controller }, { kind: 'remove' }));
      expect(film()!.cuts.map((cut) => cut.shotId)).toEqual(['shot-1']);
      // Pressed again it is about nothing.
      act(() => runLayoutStudioEdit({ store, controller }, { kind: 'remove' }));
      expect(film()!.cuts).toHaveLength(1);
      expect(people(store)).toEqual(everybody);
      // Somebody selected after the cut is the newer of the two, and Stage shows no cut to remove.
      fireEvent.click(cuts()[0]!);
      act(() => store.setState({ mode: 'stage' }));
      act(() => runLayoutStudioEdit({ store, controller }, { kind: 'remove' }));
      expect(film()!.cuts).toHaveLength(1);
      act(() => store.setState({ mode: 'shoot', selection: { kind: 'entity', entityId: 'amara' } }));
      act(() => runLayoutStudioEdit({ store, controller }, { kind: 'remove' }));
      expect(people(store)).not.toContain('amara');
      expect(film()!.cuts).toHaveLength(1);
    });

    it('S1, S7: the key on a cut’s own button removes that cut once, and the focus goes to the cut in its place', () => {
      const { store, film } = filmed();
      const everybody = people(store);
      act(() => store.setState({ selection: { kind: 'entity', entityId: 'amara' } }));
      cuts()[0]!.focus();
      expect(fireEvent.keyDown(cuts()[0]!, { key: 'Delete' })).toBe(false);
      fireEvent.keyDown(document.activeElement!, { key: 'Delete', repeat: true });
      expect(film()!.cuts.map((cut) => cut.shotId)).toEqual(['shot-2']);
      expect(document.activeElement).toBe(cuts()[0]);
      fireEvent.keyDown(cuts()[0]!, { key: 'Backspace' });
      expect(film()).toBeUndefined();
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open shot 1A' }));
      expect(people(store)).toEqual(everybody);
    });

    it('S2: the open shot’s controls are held while a film is on screen, and the cut’s are not', () => {
      const { store } = filmed();
      fireEvent.click(cuts()[1]!);
      const held = (name: string) => screen.getByRole('button', { name }).closest('[inert]') !== null;
      expect(held('Shake the camera here')).toBe(false);
      press('Play film');
      for (const name of ['Shake the camera here', 'Focus on AMARA here']) expect(held(name)).toBe(true);
      expect(screen.getByRole('combobox', { name: 'Lens' }).closest('[inert]')).not.toBeNull();
      expect(held('Remove this cut')).toBe(false);
      expect(document.querySelector('[data-layout-studio-film-on-screen]')!.textContent).toContain('Go back to the shot');
      act(() => store.setState({ filmView: null }));
      expect(held('Shake the camera here')).toBe(false);
    });

    it('S3: a film is made of shots too long for one, and says what it has no room for; a full one takes no more', () => {
      const { store, controller, film } = studio();
      press('New shot');
      act(() => void controller.commit('Long', [{ op: 'update_shot', shotId: 'shot-1', durationS: 50 }, { op: 'create_scene', sceneId: 's2', shotId: 'x2' }, { op: 'update_shot', shotId: 'x2', durationS: 58 }]));
      press('Make a film');
      expect(film()!.cuts.at(-1)).toEqual({ shotId: 'x2', from: 0, to: 53 });
      expect(store.getState().notice!.text).toMatch(/A film holds 60 s and 40 cuts, so shot \S+ is cut short$/);
      press('Add this shot');
      expect(film()!.cuts).toHaveLength(3);
      expect(store.getState().notice).toMatchObject({ tone: 'refused', text: expect.stringContaining('The film is full') });
    });

    it('S4: a number being typed is written before a drag or a trim reads the film', () => {
      const { film } = filmed();
      fireEvent.click(cuts()[1]!);
      type('From (s)', '5');
      const face = drag(0, 170);
      fireEvent.pointerUp(face, { clientX: 170 });
      fireEvent.click(face);
      expect(film()!.cuts.map((cut) => [cut.shotId, cut.from])).toEqual([['shot-2', 5], ['shot-1', 0]]);
      fireEvent.click(cuts()[0]!);
      type('From (s)', '4');
      const edge = edgeOf(1, 'to');
      fireEvent.pointerDown(edge, { button: 0, clientX: 350 });
      expect(film()!.cuts[0]!.from).toBe(4);
      fireEvent.pointerMove(edge, { clientX: 175 });
      fireEvent.pointerUp(edge, { clientX: 175 });
      // Half of the three seconds it has now.
      expect(film()!.cuts[0]).toMatchObject({ from: 4, to: 5.5 });
    });

    it('S4: a drop or a trim writes nothing over a film that changed under it', () => {
      const { controller, film } = filmed();
      fireEvent.click(cuts()[0]!);
      type('To (s)', '2');
      fireEvent.blur(document.activeElement!);
      const face = drag(0, 170, () => act(() => controller.undo()));
      fireEvent.pointerUp(face, { clientX: 170 });
      expect(film()!.cuts.map((cut) => [cut.shotId, cut.to])).toEqual([['shot-1', 3.5], ['shot-2', 7]]);
      const edge = edgeOf(1, 'to');
      fireEvent.pointerDown(edge, { button: 0, clientX: 350 });
      fireEvent.pointerMove(edge, { clientX: 250 });
      act(() => controller.undo());
      fireEvent.pointerMove(edge, { clientX: 240 });
      fireEvent.pointerUp(edge, { clientX: 240 });
      expect(film()!.cuts[0]!.to).toBe(3.5);
    });

    it('gives up a drag or a trim with Escape, and a press after one the page took is a press', () => {
      const { store, film } = filmed();
      const face = drag(0, 170);
      expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(false);
      fireEvent.pointerUp(face, { clientX: 170 });
      fireEvent.click(face);
      expect(film()!.cuts.map((cut) => cut.shotId)).toEqual(['shot-1', 'shot-2']);
      const edge = edgeOf(1, 'to');
      fireEvent.pointerDown(edge, { button: 0, clientX: 350 });
      fireEvent.pointerMove(edge, { clientX: 250 });
      expect(film()!.cuts[0]!.to).toBe(2.5);
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(film()!.cuts[0]!.to).toBe(3.5);
      act(() => store.setState({ filmCut: null }));
      fireEvent.pointerCancel(drag(1, 20));
      fireEvent.click(cuts()[1]!);
      expect(store.getState().filmCut).toMatchObject({ index: 1 });
    });

    it('S6: plays again from the start once the film has ended', () => {
      const { store } = filmed();
      act(() => store.setState({ loop: false, filmView: { id: 'film-1', time: 7, playing: false } }));
      press('Play film');
      expect(store.getState().filmView).toEqual({ id: 'film-1', time: 0, playing: true });
      act(() => runLayoutStudioCommand(store, { kind: 'togglePlay' }));
      expect(store.getState().filmView!.playing).toBe(false);
    });

    it('S7: the focus stays: over a shake’s new time, a step that runs out and a row that goes', () => {
      const { store } = filmed();
      press('Shake the camera here');
      type('Shake at (s)', '4');
      const kind = screen.getByRole('combobox', { name: 'How' });
      act(() => kind.focus());
      expect(store.getState().doc!.scenes[0]!.shots[1]!.camera.shakes![0]!.time).toBe(4);
      expect(document.activeElement).toBe(kind);
      const remove = screen.getByRole('button', { name: 'Remove this shake' });
      remove.focus();
      fireEvent.click(remove);
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Shake the camera here' }));

      fireEvent.click(cuts()[1]!);
      const earlier = screen.getByRole('button', { name: 'Move earlier' });
      earlier.focus();
      fireEvent.click(earlier);
      expect(earlier.getAttribute('aria-disabled')).toBe('true');
      expect((earlier as HTMLButtonElement).disabled).toBe(false);
      expect(document.activeElement).toBe(earlier);
      fireEvent.click(earlier);
      expect(store.getState().filmCut!.index).toBe(0);
      press('Remove this cut');
      expect(document.activeElement).toBe(cuts()[0]);
    });

    it('S7: a double press on Make a film makes one and adds nothing to it', () => {
      const { film } = studio();
      const make = screen.getByRole('button', { name: 'Make a film' });
      make.focus();
      fireEvent.click(make, { detail: 1 });
      expect(document.activeElement).toBe(cuts()[0]);
      const add = screen.getByRole('button', { name: 'Add this shot' });
      expect(add).not.toBe(make);
      fireEvent.click(add, { detail: 2 });
      expect(film()!.cuts).toHaveLength(1);
      fireEvent.click(add, { detail: 1 });
      fireEvent.click(add, { detail: 2 });
      expect(film()!.cuts).toHaveLength(3);
    });

    it('S8: Undo of a move takes the panel back with the cut', () => {
      const { store, controller } = filmed();
      fireEvent.click(cuts()[0]!);
      press('Move later');
      expect(screen.getByRole('heading', { name: 'Cut 2: shot 1A' })).toBeTruthy();
      act(() => controller.undo());
      expect(store.getState()).toMatchObject({ shotId: 'shot-1', filmCut: { index: 0 } });
      expect(screen.getByRole('heading', { name: 'Cut 1: shot 1A' })).toBeTruthy();
    });
  });

  it('gives shots of two shapes one shape by a press, and says what an editor would', () => {
    const { controller, store } = filmed();
    act(() => void controller.commit('Shape', [{ op: 'update_shot', shotId: 'shot-2', aspect: '9:16' }]));
    fireEvent.click(cuts()[1]!);
    press('Make every shot 16:9');
    expect(store.getState().doc!.scenes[0]!.shots.map((shot) => shot.aspect)).toEqual(['16:9', '16:9']);
    expect(screen.queryByRole('button', { name: /^Make every shot/ })).toBeNull();
    // Both shots have one camera, so the cut between them is a jump cut.
    expect(document.querySelector('[data-layout-studio-film-notes]')!.textContent).toMatch(/Cut 2 is a jump cut on /);
  });

  it('moves a dragged cut to where it is let go, as one step of Undo, and opens nothing', () => {
    const { store, controller, film } = filmed();
    const { shotId } = store.getState();
    const blocks = [...document.querySelectorAll<HTMLElement>('[data-layout-studio-cut]')];
    blocks.forEach((block, index) => vi.spyOn(block, 'getBoundingClientRect').mockReturnValue({ left: index * 100, width: 100 } as DOMRect));
    const face = cuts()[0]!;
    face.setPointerCapture = vi.fn();
    fireEvent.pointerDown(face, { button: 0, clientX: 50 });
    fireEvent.pointerMove(face, { clientX: 53 });
    expect(face.setPointerCapture).not.toHaveBeenCalled();
    fireEvent.pointerMove(face, { clientX: 170 });
    fireEvent.pointerUp(face, { clientX: 170 });
    fireEvent.click(face);
    expect(film()!.cuts.map((cut) => cut.shotId)).toEqual(['shot-2', 'shot-1']);
    expect(store.getState().shotId).toBe(shotId);
    act(() => controller.undo());
    expect(film()!.cuts.map((cut) => cut.shotId)).toEqual(['shot-1', 'shot-2']);
  });

  it('trims a cut by its edge, the whole drag one step of Undo', () => {
    const { controller, film } = filmed();
    const block = document.querySelector<HTMLElement>('[data-layout-studio-cut="1"]')!;
    Object.defineProperty(block, 'offsetWidth', { value: 350 });
    const edge = block.querySelector<HTMLElement>('[data-layout-studio-trim="to"]')!;
    edge.setPointerCapture = vi.fn();
    fireEvent.pointerDown(edge, { button: 0, clientX: 350 });
    for (const clientX of [340, 300, 250]) fireEvent.pointerMove(edge, { clientX });
    fireEvent.pointerUp(edge, { clientX: 250 });
    expect(film()!.cuts[0]).toEqual({ shotId: 'shot-1', from: 0, to: 2.5 });
    act(() => controller.undo());
    expect(film()!.cuts[0]!.to).toBe(3.5);
  });
});

describe('the focus of the shot, in the camera card', () => {
  it('goes to the one selected from the playhead on, once a moment, and can be taken back', () => {
    const { store } = studio({ selection: { kind: 'entity', entityId: 'kenji' } });
    const focus = () => store.getState().doc!.scenes[0]!.shots[0]!.camera.focus;
    press('Focus on KENJI here');
    act(() => store.setState({ time: 3, selection: { kind: 'entity', entityId: 'amara' } }));
    press('Focus on AMARA here');
    expect(focus()).toEqual([{ time: 0, entityId: 'kenji', duration: 0 }, { time: 3, entityId: 'amara', duration: 0.4 }]);
    press('Focus on AMARA here');
    expect(focus()).toHaveLength(2);
    fireEvent.click(within(screen.getByRole('group', { name: 'Focus 1' })).getByRole('button', { name: 'Remove this focus' }));
    expect(focus()).toEqual([{ time: 3, entityId: 'amara', duration: 0 }]);
  });
});

describe('a camera move with a cut open', () => {
  it('is that cut’s: the camera before and after it is as it was', () => {
    const { store, controller } = studio({ selection: { kind: 'entity', entityId: 'amara' } });
    act(() => void controller.commit('Film', [{ op: 'set_film', filmId: 'f', name: 'Film', cuts: [{ shotId: 'shot-1', toS: 2 }, { shotId: 'shot-1', fromS: 3, toS: 5 }] }]));
    const keys = () => store.getState().doc!.scenes[0]!.shots[0]!.camera.marks;
    const last = keys().at(-1)!;
    act(() => store.setState({ filmCut: { filmId: 'f', index: 1 } }));
    fireEvent.change(screen.getByLabelText('Camera move, in this cut'), { target: { value: 'slow-push-in' } });
    fireEvent.click(within(document.querySelector<HTMLElement>('[data-layout-studio-camera]')!).getAllByRole('button', { name: 'Apply' })[1]!);
    expect(keys().filter((key) => key.time > 2.99 && key.time < 5.01).length).toBeGreaterThan(1);
    expect(keys().at(-1)).toMatchObject({ time: last.time, position: last.position });
  });
});

describe('the guides over the framed picture', () => {
  it('are offered where a picture is framed, gone through with one button, and drawn in the picture’s shape', () => {
    const { store, controller } = studio();
    const drawn = () => document.querySelector('[data-layout-studio-guides]');
    expect(screen.queryByRole('button', { name: /^Guides/ })).toBeNull();
    act(() => store.setState({ lookThrough: true }));
    press('Guides: off');
    expect(drawn()!.getAttribute('data-layout-studio-guides')).toBe('thirds');
    expect(drawn()!.getAttribute('viewBox')).toBe('0 0 1280 720');
    press('Guides: thirds');
    // A wide picture has no phone's buttons over it.
    press('Guides: safe area');
    expect(drawn()).toBeNull();
    act(() => controller.setShot({ aspect: '9:16' }));
    for (const now of ['off', 'thirds', 'safe area']) press(`Guides: ${now}`);
    expect(drawn()!.getAttribute('data-layout-studio-guides')).toBe('phone');
    act(() => controller.setShot({ aspect: '1:1' }));
    expect(drawn()).toBeNull();
    screen.getByRole('button', { name: 'Guides: off' });
    // What Deliver shows is the clip, and nothing is laid over it.
    act(() => store.setState({ mode: 'deliver' }));
    expect(screen.queryByRole('button', { name: /^Guides/ })).toBeNull();
  });
});
