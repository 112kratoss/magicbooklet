import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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
    fireEvent.click(within(list).getByRole('button', { name: '2.5 s · Grin' }));
    expect(studio.store.getState()).toMatchObject({ time: 2.5, playing: false });
    fireEvent.click(within(list).getByRole('button', { name: 'Remove Grin at 2.5 s' }));
    expect(studio.face()).toEqual([]);
  });
});
