// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { createLayoutStudioModal, type LayoutModalView } from '@/lib/layout-studio-modal';
import { applyLayoutOps } from '@/lib/layout-ops';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';
import type { LayoutModalDelta, LayoutModalSample } from '@/lib/layout-view-modal';

import { sampleStudioStore } from './layout-studio-test-support';

const plain = (key: string) => ({ key, ctrlKey: false, metaKey: false, altKey: false });
const at = (clientX: number, clientY: number, more: { ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean } = {}) => ({
  clientX,
  clientY,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  ...more,
});

/** A view whose ground is the page: a pixel is a centimetre, and the held thing is at (100, 100). */
function fakeView(target: 'subjects' | 'camera' | null = 'subjects') {
  const drawn: LayoutModalDelta[] = [];
  const ended: boolean[] = [];
  let holding = false;
  const view: LayoutModalView = {
    beginModal: vi.fn(() => {
      if (!target) return null;
      holding = true;
      return { target };
    }),
    modalSample: (clientX, clientY): LayoutModalSample => ({ ground: { x: clientX / 100, z: clientY / 100 }, height: -clientY / 100, screen: { x: clientX, y: clientY } }),
    modalPivot: () => (holding ? { x: 100, y: 100 } : null),
    previewModal: (delta) => void drawn.push(delta),
    endModal: (commit) => {
      holding = false;
      ended.push(commit);
    },
  };
  return { view, drawn, ended, last: () => drawn[drawn.length - 1] };
}

function session(target: 'subjects' | 'camera' | null = 'subjects') {
  const store = sampleStudioStore({ selection: { kind: 'entity', entityId: 'kenji' } });
  const modal = createLayoutStudioModal(store);
  const fake = fakeView(target);
  modal.attachView(fake.view);
  return { store, modal, ...fake };
}

describe("the studio's held transform", () => {
  it('holds nothing without a view, or where the view has nothing to hold', () => {
    const store = sampleStudioStore();
    expect(createLayoutStudioModal(store).begin('move')).toBe(false);
    const { modal, store: other } = session(null);
    expect(modal.begin('move')).toBe(false);
    expect(modal.active).toBe(false);
    expect(other.getState().modal).toBeNull();
  });

  it('follows the pointer from where it was last heard of, and shows how far', () => {
    const { modal, store, last } = session();
    modal.pointerMoved(at(200, 300));
    expect(modal.begin('move')).toBe(true);
    expect(store.getState().modal).toMatchObject({ kind: 'move', axis: null, typed: '' });

    modal.pointerMoved(at(350, 250));
    expect(last()).toMatchObject({ dx: 1.5, dz: -0.5, dy: 0 });
    expect(store.getState().modal?.values).toEqual([
      { axis: 'x', text: '1.5 m' },
      { axis: 'z', text: '-0.5 m' },
    ]);
  });

  it('starts from the first place it hears of where the pointer was never over the view', () => {
    const { modal, last } = session();
    expect(modal.begin('move')).toBe(true);
    modal.pointerMoved(at(500, 500));
    expect(last()).toMatchObject({ dx: 0, dz: 0 });
    modal.pointerMoved(at(600, 500));
    expect(last()).toMatchObject({ dx: 1, dz: 0 });
  });

  it('takes its keys: an axis, a number, and Enter to keep', () => {
    const { modal, store, last, ended } = session();
    modal.pointerMoved(at(200, 200));
    modal.begin('move');
    expect(modal.key(plain('x'))).toBe(true);
    expect(modal.key(plain('2'))).toBe(true);
    expect(last()).toMatchObject({ dx: 2, dy: 0, dz: 0 });
    expect(store.getState().modal).toMatchObject({ axis: 'x', typed: '2', values: [{ axis: 'x', text: '2 m' }] });

    expect(modal.key(plain('Enter'))).toBe(true);
    expect(ended).toEqual([true]);
    expect(modal.active).toBe(false);
    expect(store.getState().modal).toBeNull();
    // With nothing held a key is not the hold's.
    expect(modal.key(plain('x'))).toBe(false);
  });

  it('puts everything back on Esc and on cancel', () => {
    const { modal, ended, store } = session();
    modal.begin('turn');
    modal.key(plain('Escape'));
    modal.begin('size');
    modal.cancel();
    expect(ended).toEqual([false, false]);
    expect(store.getState().modal).toBeNull();
  });

  it('clears its readout before the view reports what was kept, so the edit lands on a studio that holds nothing', () => {
    const { modal, store, view } = session();
    let shownAtEnd: unknown = 'unset';
    view.endModal = () => {
      shownAtEnd = store.getState().modal;
    };
    modal.begin('move');
    modal.confirm();
    expect(shownAtEnd).toBeNull();
  });

  it('snaps with Ctrl or Cmd held on the move that follows', () => {
    const { modal, last } = session();
    modal.pointerMoved(at(0, 0));
    modal.begin('move');
    modal.pointerMoved(at(146, 262, { metaKey: true }));
    expect(last()).toMatchObject({ dx: 1, dz: 3 });
    modal.pointerMoved(at(146, 262));
    expect(last()).toMatchObject({ dx: 1.46, dz: 2.62 });
  });

  it('moves the camera where S was pressed with the camera held: a camera has no size', () => {
    const { modal, store } = session('camera');
    modal.begin('size');
    expect(store.getState().modal?.kind).toBe('move');
  });

  it('begins no size of a crowd, says where a crowd is changed, and moves and turns it', () => {
    const say = vi.fn();
    const store = sampleStudioStore();
    const { sceneId } = store.getState();
    const result = applyLayoutOps(store.getState().doc!, [{ op: 'add_crowd', sceneId, entityId: 'fans', count: 30, x: 0, z: -9 }]);
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    store.setState({ doc: result.doc });
    const modal = createLayoutStudioModal(store, say);
    const { view } = fakeView();
    modal.attachView(view);
    for (const selection of [{ kind: 'entity' as const, entityId: 'fans' }, { kind: 'entities' as const, entityIds: ['kenji', 'fans'] }]) {
      store.setState({ selection });
      expect(modal.begin('size')).toBe(false);
      expect(say).toHaveBeenLastCalledWith(LAYOUT_STUDIO_WORDS.hold.crowdSize, 'refused');
      expect(view.beginModal).not.toHaveBeenCalled();
    }
    // S in the middle of a move does not turn it into a size either.
    expect(modal.begin('move')).toBe(true);
    modal.key(plain('s'));
    expect(store.getState().modal?.kind).toBe('move');
    modal.key(plain('r'));
    expect(store.getState().modal?.kind).toBe('turn');
    modal.cancel();
    store.setState({ selection: { kind: 'entity', entityId: 'kenji' } });
    expect(modal.begin('size')).toBe(true);
  });

  it('says when a hold begins and when it is put back, and leaves a kept one to the edit it becomes', () => {
    const store = sampleStudioStore({ selection: { kind: 'entity', entityId: 'kenji' } });
    const said: string[] = [];
    const modal = createLayoutStudioModal(store, (text) => said.push(text));
    modal.attachView(fakeView().view);
    modal.begin('turn');
    modal.cancel();
    modal.begin('move');
    modal.confirm();
    expect(said).toEqual(['Turning. Move the pointer, or type degrees.', 'Put back.', 'Moving. Move the pointer, or type metres.']);
  });

  it('finds its start on the ground when it began with the pointer on the sky', () => {
    const { modal, view, last } = session();
    const sky = (clientX: number, clientY: number) => ({ ground: null, height: null, screen: { x: clientX, y: clientY } });
    const ground = view.modalSample;
    view.modalSample = sky;
    modal.pointerMoved(at(300, 20));
    modal.begin('move');
    modal.pointerMoved(at(300, 40));
    expect(last()).toMatchObject({ dx: 0, dz: 0 });
    // The first place the pointer finds on the ground is where the move is measured from.
    view.modalSample = ground;
    modal.pointerMoved(at(300, 300));
    expect(last()).toMatchObject({ dx: 0, dz: 0 });
    modal.pointerMoved(at(400, 350));
    expect(last()).toMatchObject({ dx: 1, dz: 0.5 });
    // And the same for a lift, whose plane the first sample missed: measured from where the
    // pointer first met it (y 300), half a metre up at y 250.
    modal.key(plain('y'));
    modal.pointerMoved(at(400, 250));
    expect(last()).toMatchObject({ dx: 0, dz: 0, dy: 0.5 });
  });

  it('is put back when the layout, the selection, the step or the view changes under it', () => {
    for (const change of [
      { selection: null },
      { mode: 'shoot' as const },
      { lookThrough: true },
      { readOnly: true },
      { shotId: 'another-shot' },
    ]) {
      const { modal, store, ended } = session();
      modal.begin('move');
      store.setState(change);
      expect(modal.active, JSON.stringify(change)).toBe(false);
      expect(ended).toEqual([false]);
      expect(store.getState().modal).toBeNull();
    }
    // Another document of the same layout: a newer copy that was loaded.
    const { modal, store, ended } = session();
    modal.begin('size');
    store.setState({ doc: structuredClone(store.getState().doc!) });
    expect(ended).toEqual([false]);
    // What does not touch the held selection leaves the hold alone: a save that landed, the clock.
    const quiet = session();
    quiet.modal.begin('move');
    quiet.store.setState({ saveState: 'saved', docVersion: 4, time: 1, notice: { text: 'Saved', tone: 'done', n: 9 } });
    expect(quiet.modal.active).toBe(true);
  });

  it('keeps a hold once: the edit its keeping makes is not a change under it', () => {
    const { modal, store, view, ended } = session();
    // As the real view does: a kept hold becomes an edit of the document before endModal returns.
    view.endModal = (commit) => {
      ended.push(commit);
      if (commit) store.setState({ doc: structuredClone(store.getState().doc!) });
    };
    modal.begin('move');
    modal.confirm();
    expect(ended).toEqual([true]);
  });

  it('is not begun while the assistant is answering, and says why', () => {
    const store = sampleStudioStore({ selection: { kind: 'entity', entityId: 'kenji' }, assistantBusy: true });
    const said: [string, string | undefined][] = [];
    const modal = createLayoutStudioModal(store, (text, tone) => said.push([text, tone]));
    const { view } = fakeView();
    modal.attachView(view);
    expect(modal.begin('size')).toBe(false);
    expect(view.beginModal).not.toHaveBeenCalled();
    expect(said).toEqual([[expect.stringContaining('assistant'), 'refused']]);
  });

  it('stops the shot as it begins: what is held is the shot at one moment', () => {
    const { modal, store } = session();
    store.setState({ playing: true });
    modal.begin('move');
    expect(store.getState().playing).toBe(false);
    expect(modal.active).toBe(true);
  });

  it("runs what it was given when the creator puts it back, and not when the layout changed under it", () => {
    const first = session();
    const putBack = vi.fn();
    first.modal.begin('move', putBack);
    first.modal.key(plain('Escape'));
    expect(putBack).toHaveBeenCalledTimes(1);
    // The view was put back before it ran: what it undoes is drawn from the document.
    expect(first.ended).toEqual([false]);

    const second = session();
    const other = vi.fn();
    second.modal.begin('move', other);
    second.store.setState({ selection: null });
    expect(second.ended).toEqual([false]);
    expect(other).not.toHaveBeenCalled();

    const third = session();
    const kept = vi.fn();
    third.modal.begin('move', kept);
    third.modal.confirm();
    expect(kept).not.toHaveBeenCalled();
  });

  it("shows the size that was drawn, where the layout's limits held it short of the one typed", () => {
    const { modal, store, view } = session();
    // A subject already at twice its size: the view can draw it at 4 at most, which is twice again.
    view.previewModal = () => 2;
    modal.begin('size');
    modal.key(plain('3'));
    expect(store.getState().modal).toMatchObject({ typed: '3', values: [{ axis: null, text: '× 2' }] });
  });

  it('does not begin a second hold over the first', () => {
    const { modal, view } = session();
    expect(modal.begin('move')).toBe(true);
    expect(modal.begin('turn')).toBe(false);
    expect(view.beginModal).toHaveBeenCalledTimes(1);
  });

  it('lets go when its view goes away, as put back by the hand', () => {
    const { modal, store } = session();
    const putBack = vi.fn();
    modal.begin('move', putBack);
    modal.attachView(null);
    expect(modal.active).toBe(false);
    expect(store.getState().modal).toBeNull();
    // A copy that was being placed is not left where it was made.
    expect(putBack).toHaveBeenCalledTimes(1);
  });
});
