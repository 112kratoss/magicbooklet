import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import LayoutInspector from '@/app/create-layout/LayoutInspector';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { FACE_EXPRESSIONS } from '@/lib/layout-face';
import { createLayoutStudioController } from '@/lib/layout-studio-controller';
import type { LayoutDeliver } from '@/lib/layout-studio-deliver';
import type { LayoutSaveCoordinator } from '@/lib/layout-studio-save-coordinator';
import { LayoutStudioActionsProvider, LayoutStudioProvider } from '@/lib/use-layout-studio';
import { takeOf } from '@/lib/layout-view-host';

import { sampleStudioStore } from './layout-studio-test-support';

// A person's own way to give a stand-in a face: the inspector of one that has one. The view is not
// drawn here (jsdom has no WebGL); tests/e2e/layout-studio.spec.ts draws it.
vi.mock('@/app/create-layout/LayoutViewport', () => ({ default: () => null }));

afterEach(cleanup);

/** The sample scene with an actor in it, walking, and selected. */
function withActor() {
  const store = sampleStudioStore();
  const controller = createLayoutStudioController(store);
  const { sceneId, shotId } = store.getState();
  controller.commit('Staged', [
    { op: 'add_entity', sceneId: sceneId!, entityId: 'ana', assetId: 'person.actor', x: 3, z: 3, label: 'ANA' },
    { op: 'set_marks', shotId: shotId!, entityId: 'ana', marks: [{ time: 0, x: 3, z: 3, gait: 'walk' }, { time: 4, x: 3, z: 0, gait: 'walk' }] },
  ]);
  store.setState({ selection: { kind: 'entity', entityId: 'ana' }, time: 0 });
  const track = () => takeOf(store.getState())!.tracks.find((one) => one.entityId === 'ana')!;
  const face = () => (track().layers?.face ?? []).map((beat) => [beat.time, beat.expression]);
  return { store, controller, track, face };
}

const show = ({ store, controller }: ReturnType<typeof withActor>) =>
  render(
    <LayoutStudioProvider value={store}>
      <LayoutStudioActionsProvider value={{ controller, saves: {} as LayoutSaveCoordinator, deliver: {} as LayoutDeliver }}>
        <LayoutInspector />
      </LayoutStudioActionsProvider>
    </LayoutStudioProvider>,
  );

describe('a face set by hand', () => {
  it('is set at the playhead in time order, one undo step each, and leaves the walk alone', () => {
    const studio = withActor();
    const { store, controller, face, track } = studio;
    const walk = track().marks;
    store.setState({ time: 3 });
    controller.setFace('ana', 'shock');
    store.setState({ time: 1 });
    controller.setFace('ana', 'smile');
    expect(face()).toEqual([[1, 'smile'], [3, 'shock']]);
    expect(store.getState().notice?.text).toBe('Smile for ANA at 1 s');
    // Another where one is, is instead of it.
    store.setState({ time: 3.02 });
    controller.setFace('ana', 'scream');
    expect(face().map(([, expression]) => expression)).toEqual(['smile', 'scream']);
    expect(track().marks).toEqual(walk);
    expect(validateLayoutDoc(store.getState().doc)).toEqual([]);
    controller.undo();
    expect(face()).toEqual([[1, 'smile'], [3, 'shock']]);
    controller.removeFace('ana', 1);
    controller.removeFace('ana', 3);
    expect(face()).toEqual([]);
    expect(track().layers).toBeUndefined();
    expect(track().marks).toEqual(walk);
  });

  it('keeps what an agent gave the other beats: their strength, their pace and the turn of the head', () => {
    const { store, controller, track } = withActor();
    const { shotId } = store.getState();
    controller.commit('By an agent', [
      { op: 'perform_face', shotId: shotId!, entityId: 'ana', beats: [{ atS: 2, expression: 'frown', strength: 0.4, overS: 1.1, headTurnDeg: -17 }] },
    ]);
    const [given] = track().layers!.face!;
    store.setState({ time: 5 });
    controller.setFace('ana', 'smile');
    expect(track().layers!.face![0]).toEqual(given);
  });

  it('is offered in the inspector of someone who has a face, and of nobody else', () => {
    const studio = withActor();
    show(studio);
    const choice = screen.getByLabelText('Expression') as HTMLSelectElement;
    expect([...choice.options].slice(1).map((option) => option.text)).toEqual(FACE_EXPRESSIONS.map((expression) => expression.name));
    expect(screen.getByRole('button', { name: 'Set now' })).toBeDisabled();
    expect(screen.getByText(/It lasts until the next one/)).toBeInTheDocument();
    cleanup();
    studio.store.setState({ selection: { kind: 'entity', entityId: 'kenji' } });
    show(studio);
    expect(screen.queryByLabelText('Expression')).toBeNull();
  });

  it('sets, goes to and removes an expression from the panel', () => {
    const studio = withActor();
    studio.store.setState({ time: 2.5 });
    show(studio);
    fireEvent.change(screen.getByLabelText('Expression'), { target: { value: 'grin' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set now' }));
    expect(studio.face()).toEqual([[2.5, 'grin']]);
    const list = screen.getByRole('list', { name: 'Expressions in this scene' });
    studio.store.setState({ time: 0, playing: true });
    fireEvent.click(within(list).getByRole('button', { name: 'Go to 2.5 s · Grin' }));
    expect(studio.store.getState()).toMatchObject({ time: 2.5, playing: false });
    fireEvent.click(within(list).getByRole('button', { name: 'Remove Grin at 2.5 s' }));
    expect(studio.face()).toEqual([]);
  });

  /** ANA with three expressions, drawn, with the studio's own Delete listening on the page as it does. */
  const withThree = () => {
    const studio = withActor();
    for (const [time, expression] of [[1, 'smile'], [2, 'shock'], [3, 'angry']] as const) {
      studio.store.setState({ time });
      studio.controller.setFace('ana', expression);
    }
    show(studio);
    const reached = vi.fn();
    const listen = (event: KeyboardEvent) => { if (!event.defaultPrevented) reached(event.key); };
    document.addEventListener('keydown', listen);
    return { studio, reached, done: () => document.removeEventListener('keydown', listen) };
  };

  it('is what Delete, Backspace and X remove while its row has the focus, and never the person', () => {
    const { studio, reached, done } = withThree();
    screen.getByRole('button', { name: 'Go to 1 s · Smile' }).focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Delete' });
    expect(studio.face()).toEqual([[2, 'shock'], [3, 'angry']]);
    // The next row has the focus, so the key again removes that one.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Go to 2 s · Shock' }));
    fireEvent.keyDown(document.activeElement!, { key: 'x' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Go to 3 s · Angry' }));
    fireEvent.keyDown(screen.getByRole('button', { name: 'Remove Angry at 3 s' }), { key: 'Backspace' });
    expect(studio.face()).toEqual([]);
    expect(document.activeElement).toBe(screen.getByLabelText('Expression'));
    expect(reached).not.toHaveBeenCalled();
    expect(studio.store.getState().doc!.scenes[0].entities.some(({ id }) => id === 'ana')).toBe(true);
    // Every other key is the studio's as before.
    studio.controller.setFace('ana', 'smile');
    done();
  });

  it('keeps the focus in the list when a row is removed with its button, the last one too', () => {
    const { studio, done } = withThree();
    fireEvent.click(screen.getByRole('button', { name: 'Remove Angry at 3 s' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Go to 2 s · Shock' }));
    fireEvent.keyDown(document.activeElement!, { key: 'z', metaKey: true });
    fireEvent.keyDown(document.activeElement!, { key: 'Delete', metaKey: true });
    expect(studio.face()).toHaveLength(2);
    done();
  });

  it('leaves the focus alone where an edit is refused, then and when the list changes later', () => {
    const { studio, done } = withThree();
    act(() => studio.store.setState({ assistantBusy: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove Smile at 1 s' }));
    expect(studio.face()).toHaveLength(3);
    act(() => studio.store.setState({ assistantBusy: false }));
    // The creator goes on to type, and the assistant's change to this very face arrives.
    const name = screen.getByLabelText('Name');
    act(() => name.focus());
    act(() => void studio.controller.setFace('ana', 'grin'));
    expect(document.activeElement).toBe(name);
    done();
  });

  it('keeps the focus after an Undo that takes the row, or the whole list, so that Delete is never of the person', () => {
    const { studio, reached, done } = withThree();
    act(() => screen.getByRole('button', { name: 'Go to 3 s · Angry' }).focus());
    act(() => void studio.controller.undo());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Go to 2 s · Shock' }));
    act(() => studio.store.setState({ selection: { kind: 'entity', entityId: 'kenji' } }));
    fireEvent.click(screen.getByRole('button', { name: 'Give them a face' }));
    act(() => void studio.controller.undo());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Give them a face' }));
    for (const key of ['Delete', 'Backspace', 'x']) fireEvent.keyDown(document.activeElement!, { key });
    expect(reached).not.toHaveBeenCalled();
    done();
  });

  it('keeps the place of the focus while the creator is in another window', () => {
    const { studio, reached, done } = withThree();
    act(() => screen.getByRole('button', { name: 'Go to 3 s · Angry' }).focus());
    fireEvent.blur(document.activeElement!);
    act(() => void studio.controller.undo());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Go to 2 s · Shock' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Delete' });
    expect(reached).not.toHaveBeenCalled();
    expect(studio.face()).toEqual([[1, 'smile']]);
    done();
  });

  it('says so where a face given to somebody in a fight leaves a blow short', () => {
    const studio = withActor();
    const { sceneId, shotId } = studio.store.getState();
    const fighters = (...people: string[]) =>
      studio.controller.commit('Staged', [
        ...people.map((assetId, index) => ({ op: 'add_entity' as const, sceneId: sceneId!, entityId: `f${index}`, assetId, x: 6 + 1.2 * index, z: 6, label: `F${index}` })),
        { op: 'perform_fight', shotId: shotId!, beats: [{ atS: 1, by: 'f0', on: 'f1', move: 'jab', at: 'head', outcome: 'lands' }] },
      ]);
    fighters('person.man', 'person.elderly');
    studio.controller.giveFace('f0');
    expect(studio.store.getState().notice?.text).toBe('F0 has a face now');
    studio.controller.giveFace('f1');
    expect(studio.store.getState().notice?.text).toBe('F1 has a face now. One blow of the fight misses now: ask the assistant to set the fight again.');
  });

  it('goes no further than the end of the shot, where another shot films an expression after it', () => {
    const studio = withActor();
    const { sceneId, shotId } = studio.store.getState();
    studio.controller.commit('Longer', [{ op: 'create_shot', sceneId: sceneId!, shotId: 'long', durationS: 30 }, { op: 'perform_face', shotId: 'long', entityId: 'ana', beats: [{ atS: 28, expression: 'smile' }] }]);
    studio.store.setState({ shotId: shotId! });
    show(studio);
    fireEvent.click(screen.getByRole('button', { name: 'Go to 28 s · Smile' }));
    expect(studio.store.getState().time).toBe(studio.store.getState().doc!.scenes[0].shots.find(({ id }) => id === shotId)!.duration);
  });

  it('keeps nothing chosen for the next person who is selected', () => {
    const studio = withActor();
    studio.controller.commit('Another', [{ op: 'add_entity', sceneId: studio.store.getState().sceneId!, entityId: 'cam', assetId: 'person.actor', x: 5, z: 3, label: 'CAM' }]);
    studio.store.setState({ selection: { kind: 'entity', entityId: 'ana' } });
    show(studio);
    fireEvent.change(screen.getByLabelText('Expression'), { target: { value: 'scream' } });
    act(() => studio.store.setState({ selection: { kind: 'entity', entityId: 'cam' } }));
    expect(screen.getByLabelText('Expression')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Set now' })).toBeDisabled();
  });

  it('is had by anybody else once they are given a face, with their marks kept', () => {
    const studio = withActor();
    act(() => studio.store.setState({ selection: { kind: 'entity', entityId: 'kenji' } }));
    const marks = () => takeOf(studio.store.getState())!.tracks.find((one) => one.entityId === 'kenji')?.marks;
    const before = marks();
    show(studio);
    fireEvent.click(screen.getByRole('button', { name: 'Give them a face' }));
    expect(document.activeElement).toBe(screen.getByLabelText('Expression'));
    expect(marks()).toEqual(before);
    expect(studio.store.getState().doc!.scenes[0].entities.find(({ id }) => id === 'kenji')!.assetId).toBe('person.actor');
    studio.controller.undo();
    expect(studio.store.getState().doc!.scenes[0].entities.find(({ id }) => id === 'kenji')!.assetId).not.toBe('person.actor');
  });
});
