// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import { SAMPLE_LAYOUT_SCENE_ID } from '@/lib/layout-studio-sample-scene';
import { shotOf } from '@/lib/layout-view-host';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { applyLayoutOps } from '@/lib/layout-ops';
import type { LayoutLoadAnswer, LayoutSaveAnswer, LayoutStudioApi } from '@/lib/layout-studio-api';
import { createLayoutStudioController } from '@/lib/layout-studio-controller';
import { createLayoutSaveCoordinator, LAYOUT_SAVE_DEBOUNCE_MS, layoutLeavingNeedsAnAnswer } from '@/lib/layout-studio-save-coordinator';
import { IDLE_LAYOUT_DELIVER, type LayoutStudioState } from '@/lib/layout-studio-store';

import { sampleStudioStore } from './layout-studio-test-support';

/** A promise the test settles by hand, to hold a save in flight. */
function held<Value>() {
  let settle!: (value: Value) => void;
  const promise = new Promise<Value>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

function studio(more: Partial<LayoutStudioState> = {}) {
  vi.useFakeTimers();
  const store = sampleStudioStore(more);
  const controller = createLayoutStudioController(store);
  const api = {
    create: vi.fn<LayoutStudioApi['create']>(async () => ({ ok: true, id: 'layout-1', docVersion: 1, replayed: false })),
    save: vi.fn<LayoutStudioApi['save']>(async (_id, input) => ({ ok: true, id: 'layout-1', docVersion: input.docVersion + 1, replayed: false })),
    load: vi.fn<LayoutStudioApi['load']>(async () => ({ ok: false, reason: 'missing' })),
  };
  const onStored = vi.fn();
  const busy = { now: false };
  const saves = createLayoutSaveCoordinator({
    store,
    api,
    onStored,
    replaceDocument: controller.replaceDocument,
    takeDocument: (doc, patch, by) => controller.takeDocument(doc, by === 'assistant' ? 'Changed by the assistant' : 'Updated by your agent', patch),
    isBusy: () => busy.now,
    copyTitle: (title) => `${title} (copy)`,
    newKey: () => 'a-key',
  });
  const stop = saves.start();
  const wait = () => vi.advanceTimersByTimeAsync(LAYOUT_SAVE_DEBOUNCE_MS);
  return { store, controller, api, saves, onStored, stop, wait, busy };
}

describe("the layout studio's autosave", () => {
  it('stores the sample as a new layout on its first change, after a pause, and names it in the address', async () => {
    const { store, controller, api, onStored, wait } = studio();
    controller.setLabel('kenji', 'K');
    expect(api.create).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(LAYOUT_SAVE_DEBOUNCE_MS - 1);
    expect(api.create).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(api.create).toHaveBeenCalledTimes(1);
    expect(api.create.mock.calls[0][0]).toEqual({ title: 'Street crossing', doc: store.getState().doc });
    expect(store.getState()).toMatchObject({ layoutId: 'layout-1', docVersion: 1, saveState: 'saved' });
    expect(onStored).toHaveBeenCalledWith('layout-1');

    // From then on a change is a save that names the version it was made from.
    controller.setLabel('kenji', 'KK');
    await wait();
    expect(api.save).toHaveBeenCalledWith('layout-1', { docVersion: 1, doc: store.getState().doc }, undefined);
    expect(store.getState()).toMatchObject({ docVersion: 2, saveState: 'saved' });
    expect(onStored).toHaveBeenCalledTimes(1);
  });

  it('makes one save of a run of edits', async () => {
    const { controller, api, wait } = studio({ layoutId: 'layout-1', docVersion: 3, saveState: 'saved' });
    for (const name of ['A', 'AB', 'ABC']) {
      controller.setLabel('kenji', name);
      await vi.advanceTimersByTimeAsync(500);
    }
    await wait();
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.save.mock.calls[0][1].docVersion).toBe(3);
  });

  it('keeps one save in flight, and sends what changed meanwhile after it', async () => {
    const { store, controller, api, wait } = studio({ layoutId: 'layout-1', docVersion: 1, saveState: 'saved' });
    const first = held<LayoutSaveAnswer>();
    api.save.mockImplementationOnce(() => first.promise);
    controller.setLabel('kenji', 'A');
    await wait();
    expect(store.getState().saveState).toBe('saving');

    controller.setLabel('kenji', 'AB');
    await wait();
    // The second change waits its turn: nothing is sent while the first is in flight.
    expect(api.save).toHaveBeenCalledTimes(1);

    first.settle({ ok: true, id: 'layout-1', docVersion: 2, replayed: false });
    await vi.advanceTimersByTimeAsync(0);
    await wait();
    expect(api.save).toHaveBeenCalledTimes(2);
    // Made from the version the first save produced, with the newest document.
    expect(api.save.mock.calls[1][1]).toEqual({ docVersion: 2, doc: store.getState().doc });
    expect(store.getState()).toMatchObject({ docVersion: 3, saveState: 'saved' });
  });

  it('stops at a newer version on the server and waits for a choice', async () => {
    const { store, controller, api, wait } = studio({ layoutId: 'layout-1', docVersion: 1, saveState: 'saved' });
    api.save.mockResolvedValueOnce({ ok: false, reason: 'conflict', docVersion: 5 });
    controller.setLabel('kenji', 'A');
    await wait();
    expect(store.getState().saveState).toBe('conflict');

    // Editing on does not send anything over the newer copy.
    controller.setLabel('kenji', 'AB');
    await wait();
    expect(api.save).toHaveBeenCalledTimes(1);
  });

  it('after a conflict, takes the newer version with an empty history', async () => {
    const { store, controller, api, saves, wait } = studio({ layoutId: 'layout-1', docVersion: 1, saveState: 'saved' });
    api.save.mockResolvedValueOnce({ ok: false, reason: 'conflict', docVersion: 5 });
    controller.setLabel('kenji', 'MINE');
    await wait();
    const newer = { ...store.getState().doc! } as LayoutDoc;
    api.load.mockResolvedValueOnce({ ok: true, id: 'layout-1', title: 'Theirs', docVersion: 5, doc: newer } satisfies LayoutLoadAnswer);

    await saves.loadNewer();
    expect(store.getState()).toMatchObject({ doc: newer, title: 'Theirs', docVersion: 5, saveState: 'saved', canUndo: false });
    await wait();
    expect(api.save).toHaveBeenCalledTimes(1);
  });

  it('after a conflict, keeps mine as a new layout and leaves the other alone', async () => {
    const { store, controller, api, saves, onStored, wait } = studio({ layoutId: 'layout-1', docVersion: 1, saveState: 'saved' });
    api.save.mockResolvedValueOnce({ ok: false, reason: 'conflict', docVersion: 5 });
    api.create.mockResolvedValueOnce({ ok: true, id: 'layout-2', docVersion: 1, replayed: false });
    controller.setLabel('kenji', 'MINE');
    await wait();

    await saves.keepMineAsCopy();
    // Named as the copy is titled, which is what the server stores it under.
    expect(api.create).toHaveBeenCalledWith(
      { title: 'Street crossing (copy)', doc: { ...store.getState().doc, name: 'Street crossing (copy)' } },
      { idempotencyKey: 'a-key' },
    );
    expect(store.getState()).toMatchObject({ layoutId: 'layout-2', docVersion: 1, title: 'Street crossing (copy)', saveState: 'saved' });
    expect(onStored).toHaveBeenCalledWith('layout-2');
    expect(api.save).toHaveBeenCalledTimes(1);
  });

  it('says a save failed, and sends it again when asked or at the next change', async () => {
    const { store, controller, api, saves, wait } = studio({ layoutId: 'layout-1', docVersion: 1, saveState: 'saved' });
    api.save.mockResolvedValueOnce({ ok: false, reason: 'failed', code: null, message: '' });
    controller.setLabel('kenji', 'A');
    await wait();
    expect(store.getState().saveState).toBe('failed');

    await saves.retry();
    expect(api.save).toHaveBeenCalledTimes(2);
    expect(store.getState()).toMatchObject({ docVersion: 2, saveState: 'saved' });

    api.save.mockResolvedValueOnce({ ok: false, reason: 'failed', code: null, message: '' });
    controller.setLabel('kenji', 'AB');
    await wait();
    const unanswered = store.getState().doc;
    controller.setLabel('kenji', 'ABC');
    await wait();
    // The save that got no answer goes again first (it may have landed), then what was changed since.
    expect(api.save).toHaveBeenNthCalledWith(4, 'layout-1', { docVersion: 2, doc: unanswered }, undefined);
    expect(api.save).toHaveBeenNthCalledWith(5, 'layout-1', { docVersion: 3, doc: store.getState().doc }, undefined);
    expect(store.getState()).toMatchObject({ docVersion: 4, saveState: 'saved' });
  });

  it('sends what is unsaved at once when the page is left', async () => {
    const { controller, api, saves } = studio({ layoutId: 'layout-1', docVersion: 1, saveState: 'saved' });
    controller.setLabel('kenji', 'A');
    await saves.flush({ leaving: true });
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.save.mock.calls[0][2]).toEqual({ leaving: true });
    // The pause that was waiting does not send it a second time.
    await vi.advanceTimersByTimeAsync(LAYOUT_SAVE_DEBOUNCE_MS * 2);
    expect(api.save).toHaveBeenCalledTimes(1);
    // With nothing unsaved, leaving sends nothing.
    await saves.flush({ leaving: true });
    expect(api.save).toHaveBeenCalledTimes(1);
  });

  it('opens a stored layout on its first scene and shot, saved and with nothing to undo', async () => {
    const { store, api, saves, wait } = studio();
    const doc = store.getState().doc!;
    api.load.mockResolvedValueOnce({ ok: true, id: 'layout-9', title: 'Stored', docVersion: 7, doc });
    store.setState({ doc: null, sceneId: null, shotId: null });

    await saves.open('layout-9');
    expect(store.getState()).toMatchObject({
      loadState: 'ready',
      doc,
      title: 'Stored',
      layoutId: 'layout-9',
      docVersion: 7,
      saveState: 'saved',
      sceneId: 'scene-1',
      shotId: 'shot-1',
    });
    await wait();
    expect(api.save).not.toHaveBeenCalled();
    expect(api.create).not.toHaveBeenCalled();

    api.load.mockResolvedValueOnce({ ok: false, reason: 'missing' });
    await saves.open('gone');
    expect(store.getState().loadState).toBe('missing');
  });

  it('stores the layout at once when an export needs a stored version, the untouched sample included', async () => {
    const sample = studio();
    expect(await sample.saves.ensureSaved()).toBe(true);
    expect(sample.api.create).toHaveBeenCalledTimes(1);
    expect(sample.store.getState()).toMatchObject({ layoutId: 'layout-1', docVersion: 1, saveState: 'saved' });
    // Already stored and unchanged: nothing is sent.
    expect(await sample.saves.ensureSaved()).toBe(true);
    expect(sample.api.create).toHaveBeenCalledTimes(1);
    expect(sample.api.save).not.toHaveBeenCalled();

    // An edit still waiting out its pause is sent now, not in a second and a half.
    sample.controller.setLabel('kenji', 'A');
    expect(await sample.saves.ensureSaved()).toBe(true);
    expect(sample.api.save).toHaveBeenCalledTimes(1);
    await sample.wait();
    expect(sample.api.save).toHaveBeenCalledTimes(1);

    const failing = studio();
    failing.api.create.mockResolvedValueOnce({ ok: false, reason: 'failed', code: null, message: '' });
    expect(await failing.saves.ensureSaved()).toBe(false);
    // A save that only failed is tried again by the next export, and what was said of it goes.
    expect(await failing.saves.ensureSaved()).toBe(true);
    expect(failing.api.create).toHaveBeenCalledTimes(2);
    expect(failing.store.getState()).toMatchObject({ saveState: 'saved', saveProblem: null });
    // A layout that is gone is not sent again: it is the notice's to offer what can be done.
    const gone = studio({ layoutId: 'layout-1', docVersion: 1, saveState: 'failed', saveProblem: { kind: 'missing' } });
    expect(await gone.saves.ensureSaved()).toBe(false);
    expect(gone.api.save).not.toHaveBeenCalled();
    expect(gone.store.getState().saveProblem).toEqual({ kind: 'missing' });
    const conflicted = studio({ layoutId: 'layout-1', docVersion: 1, saveState: 'conflict' });
    expect(await conflicted.saves.ensureSaved()).toBe(false);
    expect(conflicted.api.save).not.toHaveBeenCalled();
  });

  it('left in the middle of a save, sends what was changed during it from the version that save reached', async () => {
    // Back, or a link to another page of the app, while a save is in flight: the page is left as
    // the studio's cleanup runs (flush, then stop), and no `pagehide` fires.
    const { store, controller, api, saves, onStored, stop, wait } = studio({ layoutId: 'layout-1', docVersion: 4, saveState: 'saved' });
    const first = held<LayoutSaveAnswer>();
    api.save.mockImplementationOnce(() => first.promise);
    controller.setLabel('kenji', 'A');
    await wait();
    expect(api.save).toHaveBeenCalledTimes(1);
    // Changed again while that save flies, and the page is left at once.
    controller.setLabel('kenji', 'B');
    const leaving = saves.flush({ leaving: true });
    stop();
    first.settle({ ok: true, id: 'layout-1', docVersion: 5, replayed: false });
    await leaving;

    // The second save is made from version 5, not from the 4 the first one was made from, which
    // the server would have refused, losing the last change.
    expect(api.save).toHaveBeenCalledTimes(2);
    expect(api.save.mock.calls[1]).toEqual(['layout-1', { docVersion: 5, doc: store.getState().doc }, { leaving: true }]);
    expect(store.getState()).toMatchObject({ docVersion: 6, saveState: 'saved' });
    // Nothing is left ticking for a studio nobody is in.
    expect(vi.getTimerCount()).toBe(0);
    expect(onStored).not.toHaveBeenCalled();
  });

  it('left while a new layout is first being stored, saves the rest to that layout and leaves the address alone', async () => {
    const { store, controller, api, saves, onStored, stop, wait } = studio();
    const first = held<LayoutSaveAnswer>();
    api.create.mockImplementationOnce(() => first.promise);
    controller.setLabel('kenji', 'A');
    await wait();
    controller.setLabel('kenji', 'B');
    const leaving = saves.flush({ leaving: true });
    stop();
    first.settle({ ok: true, id: 'layout-9', docVersion: 1, replayed: false });
    await leaving;

    // One layout, not two: the rest is a save of the layout the create made.
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(api.save.mock.calls).toEqual([['layout-9', { docVersion: 1, doc: store.getState().doc }, { leaving: true }]]);
    // The page that was left is the list now: its address is not set to the layout's.
    expect(onStored).not.toHaveBeenCalled();
  });

  it('stops when the page is gone, and can be started again', async () => {
    const { controller, api, saves, stop, wait } = studio({ layoutId: 'layout-1', docVersion: 1, saveState: 'saved' });
    controller.setLabel('kenji', 'A');
    stop();
    await wait();
    expect(api.save).not.toHaveBeenCalled();

    // React runs every effect twice in development: the change made meanwhile is still owed a save.
    saves.start();
    await wait();
    expect(api.save).toHaveBeenCalledTimes(1);
  });
});

describe("an agent's change to the open layout", () => {
  const stored = { layoutId: 'layout-1', docVersion: 4, saveState: 'saved' as const };
  /** What the agent left: the open layout with one more person in it, two versions on. */
  const newer = (doc: LayoutDoc, more: Partial<Extract<LayoutLoadAnswer, { ok: true }>> = {}): LayoutLoadAnswer => {
    const added = applyLayoutOps(doc, [{ op: 'add_entity', sceneId: doc.scenes[0]!.id, entityId: 'agents-own', assetId: 'person.man', x: 4, z: 4 }]);
    if (!added.ok) throw new Error(JSON.stringify(added.errors));
    return { ok: true, id: 'layout-1', title: 'Named by the agent', docVersion: 6, doc: added.doc, ...more };
  };

  it('is taken in place when nothing is unsaved: said, one step of undo, with the place and the selection kept', async () => {
    const { store, controller, api, saves, wait } = studio(stored);
    const before = store.getState().doc!;
    store.setState({ selection: { kind: 'entity', entityId: 'kenji' }, time: 2 });
    const answer = newer(before);
    api.load.mockResolvedValue(answer);
    const { sceneId, shotId } = store.getState();

    expect(await saves.takeAgentChange(6)).toBe('taken');
    expect(store.getState()).toMatchObject({
      doc: answer.ok && answer.doc, docVersion: 6, title: 'Named by the agent', saveState: 'saved', sceneId, shotId, time: 2,
      selection: { kind: 'entity', entityId: 'kenji' }, canUndo: true, notice: { text: 'Updated by your agent', tone: 'done' },
    });
    // Nothing is sent for it: the server has it already.
    await wait();
    expect(api.save).not.toHaveBeenCalled();

    // Undo gives the layout back as it was, and that is stored from the agent's version on.
    controller.undo();
    expect(store.getState()).toMatchObject({ doc: before, saveState: 'unsaved', notice: { text: 'Undid: Updated by your agent' } });
    await wait();
    expect(api.save.mock.calls[0]![1]).toMatchObject({ docVersion: 6 });
    controller.redo();
    expect(store.getState().doc).toBe(answer.ok && answer.doc);
  });

  it('keeps the steps made before it: undo goes on to them', async () => {
    const { store, controller, api, saves, wait } = studio(stored);
    const first = store.getState().doc!;
    controller.setLabel('kenji', 'K');
    await wait();
    api.load.mockResolvedValue(newer(store.getState().doc!));
    await saves.takeAgentChange(6);
    controller.undo();
    controller.undo();
    expect(store.getState().doc).toBe(first);
  });

  it('is never put over something unsaved: the choice comes up at once, before any save is refused', async () => {
    const { store, controller, api, saves, wait } = studio(stored);
    controller.setLabel('kenji', 'Mine');
    const mine = store.getState().doc;
    expect(await saves.takeAgentChange(6)).toBe('asked');
    expect(store.getState()).toMatchObject({ doc: mine, saveState: 'conflict', docVersion: 4 });
    expect(api.load).not.toHaveBeenCalled();
    await wait();
    expect(api.save).not.toHaveBeenCalled();
  });

  it('is not put over an edit made while it loaded', async () => {
    const { store, controller, api, saves } = studio(stored);
    const loading = held<LayoutLoadAnswer>();
    api.load.mockReturnValue(loading.promise);
    const taking = saves.takeAgentChange(6);
    await vi.advanceTimersByTimeAsync(0);
    const answer = newer(store.getState().doc!);
    controller.setLabel('kenji', 'Mine');
    const mine = store.getState().doc;
    loading.settle(answer);
    expect(await taking).toBe('asked');
    expect(store.getState()).toMatchObject({ doc: mine, saveState: 'conflict' });
  });

  it('waits while a save is on its way, a clip is drawn, or something is held in the hand', async () => {
    const saving = studio(stored);
    const answered = held<LayoutSaveAnswer>();
    saving.api.save.mockReturnValue(answered.promise);
    saving.controller.setLabel('kenji', 'Mine');
    await saving.wait();
    // Its own save may be what took the layout on; an edit made meanwhile changes nothing of that.
    saving.controller.setLabel('kenji', 'Mine too');
    expect(await saving.saves.takeAgentChange(5)).toBe('later');
    expect(saving.store.getState().saveState).toBe('unsaved');
    answered.settle({ ok: true, id: 'layout-1', docVersion: 5, replayed: false });

    const drawing = studio({ ...stored, deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'drawing' } });
    expect(await drawing.saves.takeAgentChange(6)).toBe('later');

    const dragging = studio(stored);
    dragging.busy.now = true;
    dragging.api.load.mockResolvedValue(newer(dragging.store.getState().doc!));
    expect(await dragging.saves.takeAgentChange(6)).toBe('later');
    // What waits is on record, for Deliver to say of a clip that holds it back.
    expect(dragging.store.getState().agentChange).toEqual({ layoutId: 'layout-1', docVersion: 6 });
    const heard = dragging.store.getState();
    expect(await dragging.saves.takeAgentChange(6)).toBe('later');
    expect(dragging.store.getState()).toBe(heard);
    dragging.busy.now = false;
    expect(await dragging.saves.takeAgentChange(6)).toBe('taken');
  });

  it('opens on what is left when the agent took away the shot, the selection and the end of the shot', async () => {
    const { store, api, saves } = studio(stored);
    const doc = createLayoutDoc({ sceneId: 'elsewhere', shotId: 'other' });
    store.setState({ selection: { kind: 'entity', entityId: 'kenji' }, time: 999 });
    api.load.mockResolvedValue({ ok: true, id: 'layout-1', title: 'T', docVersion: 6, doc });
    await saves.takeAgentChange(6);
    expect(store.getState()).toMatchObject({ sceneId: 'elsewhere', shotId: 'other', selection: null, time: 8 });
  });

  it('gives Undo the shot, the time and the title that were open before it, and Redo the ones it opened', async () => {
    const { store, controller, api, saves } = studio(stored);
    const before = store.getState();
    const doc = createLayoutDoc({ sceneId: 'elsewhere', shotId: 'other' });
    api.load.mockResolvedValue({ ok: true, id: 'layout-1', title: 'Named by the agent', docVersion: 6, doc });
    await saves.takeAgentChange(6);
    store.setState({ time: 7.9 });
    controller.undo();
    expect(store.getState()).toMatchObject({ doc: before.doc, sceneId: before.sceneId, shotId: before.shotId, title: before.title, time: 7 });
    expect(shotOf(store.getState())).not.toBeNull();
    // The layout can be worked on again.
    controller.setShot({ durationS: 9 });
    expect(shotOf(store.getState())!.duration).toBe(9);
    controller.undo();
    controller.redo();
    expect(store.getState()).toMatchObject({ sceneId: before.sceneId, shotId: before.shotId });
    controller.undo();
    controller.undo();
    expect(store.getState().doc).toBe(before.doc);
  });

  it('gives Redo the shot it opened, after Undo went back to the one before', async () => {
    const { store, controller, api, saves } = studio(stored);
    const doc = createLayoutDoc({ sceneId: 'elsewhere', shotId: 'other' });
    api.load.mockResolvedValue({ ok: true, id: 'layout-1', title: 'Named by the agent', docVersion: 6, doc });
    await saves.takeAgentChange(6);
    controller.undo();
    controller.redo();
    expect(store.getState()).toMatchObject({ doc, sceneId: 'elsewhere', shotId: 'other', title: 'Named by the agent' });
  });

  it('leaves the name of a copy kept since when Undo crosses it', async () => {
    const { store, controller, api, saves } = studio(stored);
    const doc = createLayoutDoc({ sceneId: 'elsewhere', shotId: 'other' });
    api.load.mockResolvedValue({ ok: true, id: 'layout-1', title: 'Named by the agent', docVersion: 6, doc });
    await saves.takeAgentChange(6);
    store.setState({ title: 'Named by the agent (copy)' });
    controller.undo();
    expect(store.getState()).toMatchObject({ title: 'Named by the agent (copy)', sceneId: SAMPLE_LAYOUT_SCENE_ID });
  });

  it('waits while a clip is being stored, so that the clip is still of the layout that is open', async () => {
    const { store, api, saves } = studio({ ...stored, deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'ready', storing: 'storing' } });
    api.load.mockResolvedValue(newer(store.getState().doc!));
    expect(await saves.takeAgentChange(6)).toBe('later');
    expect(api.load).not.toHaveBeenCalled();
    store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'ready', storing: 'stored' } });
    expect(await saves.takeAgentChange(6)).toBe('taken');
  });

  it('waits while a clip that was not stored can be sent again from Deliver, and no longer once the creator is elsewhere', async () => {
    const { store, api, saves } = studio({ ...stored, mode: 'deliver' });
    const doc = store.getState().doc!;
    store.setState({ deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'ready', storing: 'failed', clip: { doc } as LayoutStudioState['deliver']['clip'] } });
    api.load.mockResolvedValue(newer(doc));
    expect(await saves.takeAgentChange(6)).toBe('later');
    store.setState({ mode: 'stage' });
    expect(await saves.takeAgentChange(6)).toBe('taken');
  });

  it('does not bring the choice up in the middle of a drag', async () => {
    const { controller, saves, busy } = studio(stored);
    controller.setLabel('kenji', 'Mine');
    busy.now = true;
    expect(await saves.takeAgentChange(6)).toBe('later');
    busy.now = false;
    expect(await saves.takeAgentChange(6)).toBe('asked');
  });

  it('is asked for again when it could not be loaded, and not loaded when it is here already', async () => {
    const { api, saves } = studio(stored);
    api.load.mockResolvedValue({ ok: false, reason: 'failed' });
    expect(await saves.takeAgentChange(6)).toBe('later');
    api.load.mockClear();
    expect(await saves.takeAgentChange(4)).toBe('taken');
    expect(api.load).not.toHaveBeenCalled();
  });
});

describe("the assistant's change to the open layout", () => {
  const changed = (doc: LayoutDoc): LayoutDoc => {
    const result = applyLayoutOps(doc, [{ op: 'move_entity', entityId: 'kenji', x: 1, z: 1 }]);
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    return result.doc;
  };

  it('is taken from its answer, with no read, as one step that Undo takes back, said as the assistant\'s', async () => {
    const { store, controller, api, saves } = studio({ layoutId: 'layout-1', docVersion: 5, saveState: 'saved' });
    const before = store.getState().doc!;
    const doc = changed(before);
    expect(await saves.takeAssistantChange({ docVersion: 6, title: 'Street crossing', doc })).toBe('taken');
    expect(api.load).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({ doc, docVersion: 6, saveState: 'saved', canUndo: true });
    expect(store.getState().notice?.text).toBe('Changed by the assistant');
    controller.undo();
    expect(store.getState().doc).toBe(before);
    expect(store.getState().notice?.text).toContain('Changed by the assistant');
  });

  it('is read from the server when the answer carries no document: a repeat of a message answered before', async () => {
    const { store, api, saves } = studio({ layoutId: 'layout-1', docVersion: 5, saveState: 'saved' });
    const doc = changed(store.getState().doc!);
    api.load.mockResolvedValueOnce({ ok: true, id: 'layout-1', title: 'Street crossing', docVersion: 6, doc });
    expect(await saves.takeAssistantChange({ docVersion: 6 })).toBe('taken');
    expect(api.load).toHaveBeenCalledWith('layout-1');
    expect(store.getState()).toMatchObject({ doc, docVersion: 6 });
    // A version the studio already has is not taken again.
    expect(await saves.takeAssistantChange({ docVersion: 6 })).toBe('taken');
    expect(api.load).toHaveBeenCalledTimes(1);
  });

  it('never replaces something unsaved: the choice a refused save brings comes up', async () => {
    const { store, controller, saves } = studio({ layoutId: 'layout-1', docVersion: 5, saveState: 'saved' });
    controller.setLabel('kenji', 'K');
    const mine = store.getState().doc;
    expect(await saves.takeAssistantChange({ docVersion: 6, title: 'Street crossing', doc: changed(mine!) })).toBe('asked');
    expect(store.getState()).toMatchObject({ doc: mine, docVersion: 5, saveState: 'conflict' });
  });

  it('waits while a clip is being made, and is taken once it can be', async () => {
    const { store, saves } = studio({ layoutId: 'layout-1', docVersion: 5, saveState: 'saved', deliver: { ...IDLE_LAYOUT_DELIVER, phase: 'drawing', done: 1, total: 168 } });
    const doc = changed(store.getState().doc!);
    expect(await saves.takeAssistantChange({ docVersion: 6, title: 'Street crossing', doc })).toBe('later');
    expect(store.getState().docVersion).toBe(5);
    store.setState({ deliver: IDLE_LAYOUT_DELIVER });
    expect(await saves.takeAssistantChange({ docVersion: 6, title: 'Street crossing', doc })).toBe('taken');
  });
});

describe('answers that were lost, and writers that came between', () => {
  const lost: LayoutSaveAnswer = { ok: false, reason: 'failed', code: null, message: '' };

  it("does not take the creator's own save for somebody else's change when its answer was lost and they edited again", async () => {
    const { store, controller, api, wait } = studio({ layoutId: 'layout-1', docVersion: 5, saveState: 'saved' });
    api.save.mockResolvedValueOnce(lost);
    controller.setLabel('kenji', 'Y');
    await wait();
    const landed = JSON.stringify(store.getState().doc);
    expect(store.getState()).toMatchObject({ saveState: 'failed', docVersion: 5 });

    // The server as it stands: that save landed as version 6. It answers the same document from 5
    // as stored, and any other document from 5 as a conflict.
    api.save.mockImplementation(async (_id, input) => {
      if (input.docVersion !== 5) return { ok: true, id: 'layout-1', docVersion: input.docVersion + 1, replayed: false };
      return JSON.stringify(input.doc) === landed ? { ok: true, id: 'layout-1', docVersion: 6, replayed: true } : { ok: false, reason: 'conflict', docVersion: 6 };
    });
    controller.setLabel('kenji', 'Z');
    await wait();
    expect(store.getState()).toMatchObject({ saveState: 'saved', docVersion: 7 });
    expect(api.save).toHaveBeenLastCalledWith('layout-1', { docVersion: 6, doc: store.getState().doc }, undefined);
  });

  it('remembers a second save that got no answer under the version it was sent from', async () => {
    // Review of 1175: after one resend the next lost save was kept under the version from before
    // the resend, so the one after it was not preceded by a resend and read as a conflict again.
    const { store, controller, api, wait } = studio({ layoutId: 'layout-1', docVersion: 5, saveState: 'saved' });
    const text = (doc: unknown) => JSON.stringify(doc);
    // The server: it holds whatever was last sent from its own version, and answers that again as stored.
    const server = { version: 5, doc: '', lose: 0 };
    api.save.mockImplementation(async (_id, input) => {
      const landed = (): LayoutSaveAnswer => (server.lose-- > 0 ? lost : { ok: true, id: 'layout-1', docVersion: server.version, replayed: false });
      if (input.docVersion === server.version) {
        server.version++;
        server.doc = text(input.doc);
        return landed();
      }
      if (input.docVersion === server.version - 1 && text(input.doc) === server.doc) return { ok: true, id: 'layout-1', docVersion: server.version, replayed: true };
      return { ok: false, reason: 'conflict', docVersion: server.version };
    });
    for (const [name, lose] of [['A', 1], ['B', 1], ['C', 0]] as const) {
      server.lose = lose;
      controller.setLabel('kenji', name);
      await wait();
    }
    // A landed as 6 and B as 7, each unanswered; C is stored as 8 and nothing was asked.
    expect(store.getState()).toMatchObject({ saveState: 'saved', docVersion: 8 });
    expect(server.doc).toBe(text(store.getState().doc));
  });

  it('sends what is open, and not the older save, as the page is left', async () => {
    const { store, controller, api, saves, stop, wait } = studio({ layoutId: 'layout-1', docVersion: 5, saveState: 'saved' });
    api.save.mockResolvedValueOnce(lost);
    controller.setLabel('kenji', 'A');
    await wait();
    controller.setLabel('kenji', 'B');
    // Of a page that is closing only the request begun now outlives it.
    const leaving = saves.flush({ leaving: true });
    stop();
    await leaving;
    expect(api.save).toHaveBeenCalledTimes(2);
    expect(api.save).toHaveBeenLastCalledWith('layout-1', { docVersion: 5, doc: store.getState().doc }, { leaving: true });
  });

  // The server as the migration has it: a save from its own version is stored, the document it
  // already holds sent again from one behind is answered as stored, and anything else is a conflict.
  const aServer = (version: number) => {
    const text = (doc: unknown) => JSON.stringify(doc);
    // `downAfter`: the network drops once that many more requests have been answered.
    // `refuse`: that many requests are turned down as they come, whatever they hold.
    const server = { version, doc: '', lose: 0, down: false, downAfter: -1, refuse: 0 };
    const save: LayoutStudioApi['save'] = async (_id, input) => {
      if (server.downAfter === 0) {
        server.down = true;
        server.downAfter = -1;
      }
      if (server.down) return lost;
      if (server.downAfter > 0) server.downAfter--;
      if (server.refuse-- > 0) return { ok: false, reason: 'refused', code: 'LAYOUT_TOO_LARGE', message: 'Too large' };
      const answered = (answer: LayoutSaveAnswer): LayoutSaveAnswer => (server.lose-- > 0 ? lost : answer);
      if (input.docVersion === server.version) {
        server.version++;
        server.doc = text(input.doc);
        return answered({ ok: true, id: 'layout-1', docVersion: server.version, replayed: false });
      }
      if (input.docVersion === server.version - 1 && text(input.doc) === server.doc) return answered({ ok: true, id: 'layout-1', docVersion: server.version, replayed: true });
      return { ok: false, reason: 'conflict', docVersion: server.version };
    };
    return { server, save, text };
  };

  it("does not take the creator's own save for somebody else's when a tab is put behind another", async () => {
    // Sweep of 1175: "leaving" is also a tab that is hidden, where the studio lives on. Skipping
    // the older save there sent what was open from the old version, into a conflict with it.
    const { store, controller, api, saves, wait } = studio({ layoutId: 'layout-1', docVersion: 5, saveState: 'saved' });
    const { server, save, text } = aServer(5);
    api.save.mockImplementation(save);
    server.lose = 1;
    controller.setLabel('kenji', 'A');
    await wait();
    // A landed as 6 unanswered. The network is down for the autosave of B.
    server.down = true;
    controller.setLabel('kenji', 'B');
    await wait();
    expect(store.getState().saveState).toBe('failed');
    // It comes back, and the creator switches tabs: the studio is not stopped.
    server.down = false;
    await saves.flush({ leaving: true });
    expect(store.getState()).toMatchObject({ saveState: 'saved', docVersion: 7 });
    expect(server.doc).toBe(text(store.getState().doc));
  });

  it('remembers a save sent as the page was hidden beside the older one, whichever of them landed', async () => {
    const { store, controller, api, saves, wait } = studio({ layoutId: 'layout-1', docVersion: 5, saveState: 'saved' });
    const { server, save, text } = aServer(5);
    api.save.mockImplementation(save);
    // A never reaches the server.
    server.down = true;
    controller.setLabel('kenji', 'A');
    await wait();
    // B, sent as the tab is hidden, lands as 6 and its answer is lost.
    server.down = false;
    server.lose = 1;
    controller.setLabel('kenji', 'B');
    await saves.flush({ leaving: true });
    expect(store.getState()).toMatchObject({ saveState: 'failed', docVersion: 5 });
    // C: the two that got no answer are asked about, and the one the layout holds is found.
    controller.setLabel('kenji', 'C');
    await wait();
    expect(store.getState()).toMatchObject({ saveState: 'saved', docVersion: 7 });
    expect(server.doc).toBe(text(store.getState().doc));
  });

  it('keeps hold of the save that landed through an outage of many autosaves', async () => {
    // Check of the sweep's fix: an autosave that was never sent (the older one got no answer
    // again) was listed as sent, and four of them pushed the one that had landed off the list.
    const { store, controller, api, wait } = studio({ layoutId: 'layout-1', docVersion: 5, saveState: 'saved' });
    const { server, save, text } = aServer(5);
    api.save.mockImplementation(save);
    server.lose = 1;
    controller.setLabel('kenji', 'A');
    await wait();
    server.down = true;
    for (const label of ['B', 'C', 'D', 'E']) {
      controller.setLabel('kenji', label);
      await wait();
    }
    expect(store.getState()).toMatchObject({ saveState: 'failed', docVersion: 5 });
    server.down = false;
    controller.setLabel('kenji', 'F');
    await wait();
    expect(store.getState()).toMatchObject({ saveState: 'saved', docVersion: 7 });
    expect(server.doc).toBe(text(store.getState().doc));
  });

  it('asks first about what is open when that is itself a save that got no answer', async () => {
    const { store, controller, api, saves, wait } = studio({ layoutId: 'layout-1', docVersion: 5, saveState: 'saved' });
    const { server, save, text } = aServer(5);
    api.save.mockImplementation(save);
    // A never reaches the server; B, sent as the tab is hidden, lands as 6 and its answer is lost.
    server.down = true;
    controller.setLabel('kenji', 'A');
    await wait();
    server.down = false;
    server.lose = 1;
    controller.setLabel('kenji', 'B');
    await saves.flush({ leaving: true });
    expect(store.getState()).toMatchObject({ saveState: 'failed', docVersion: 5 });
    // "Save again" with nothing changed: asked about A first, the answer was a conflict with
    // the creator's own B, which the layout holds.
    await saves.retry();
    expect(store.getState()).toMatchObject({ saveState: 'saved', docVersion: 6 });
    expect(server.doc).toBe(text(store.getState().doc));
  });

  it('stays a save to try again when the network drops between a hidden tab’s save and the check of an earlier one', async () => {
    const { store, controller, api, saves, wait } = studio({ layoutId: 'layout-1', docVersion: 5, saveState: 'saved' });
    const { server, save, text } = aServer(5);
    api.save.mockImplementation(save);
    server.lose = 1;
    controller.setLabel('kenji', 'A');
    await wait();
    // B is answered (a conflict, with A), and the question about A is not.
    controller.setLabel('kenji', 'B');
    server.downAfter = 1;
    await saves.flush({ leaving: true });
    expect(store.getState()).toMatchObject({ saveState: 'failed', docVersion: 5 });
    server.down = false;
    await saves.retry();
    expect(store.getState()).toMatchObject({ saveState: 'saved', docVersion: 7 });
    expect(server.doc).toBe(text(store.getState().doc));
  });

  it('still knows its own earlier save after a hidden tab’s save was turned down', async () => {
    const { store, controller, api, saves, wait } = studio({ layoutId: 'layout-1', docVersion: 5, saveState: 'saved' });
    const { server, save, text } = aServer(5);
    api.save.mockImplementation(save);
    server.lose = 1;
    controller.setLabel('kenji', 'A');
    await wait();
    // B, sent first as the tab is hidden, is turned down: that says nothing of A.
    controller.setLabel('kenji', 'B');
    server.refuse = 1;
    await saves.flush({ leaving: true });
    controller.setLabel('kenji', 'C');
    await wait();
    expect(store.getState()).toMatchObject({ saveState: 'saved', docVersion: 7 });
    expect(server.doc).toBe(text(store.getState().doc));
  });

  it('sends what is open when the save that got no answer is turned down on its second try', async () => {
    const { store, controller, api, wait } = studio({ layoutId: 'layout-1', docVersion: 5, saveState: 'saved' });
    api.save.mockResolvedValueOnce(lost);
    controller.setLabel('kenji', 'A');
    await wait();
    // Too large, say: it never landed, and the smaller layout now open is not held up by it.
    api.save.mockResolvedValueOnce({ ok: false, reason: 'refused', code: 'LAYOUT_TOO_LARGE', message: 'Too large.' });
    controller.setLabel('kenji', 'B');
    await wait();
    expect(api.save).toHaveBeenLastCalledWith('layout-1', { docVersion: 5, doc: store.getState().doc }, undefined);
    expect(store.getState()).toMatchObject({ saveState: 'saved', docVersion: 6 });
  });

  it('goes on asking about leaving a layout that is gone, also after an edit', async () => {
    const { store, controller, api, wait } = studio({ layoutId: 'layout-1', docVersion: 5, saveState: 'saved' });
    api.save.mockResolvedValue({ ok: false, reason: 'missing', code: null, message: '' });
    controller.setLabel('kenji', 'A');
    await wait();
    expect(store.getState()).toMatchObject({ saveState: 'failed', saveProblem: { kind: 'missing' } });
    controller.setLabel('kenji', 'B');
    expect(store.getState().saveState).toBe('unsaved');
    expect(layoutLeavingNeedsAnAnswer(store.getState())).toBe(true);
  });

  it('asks, and saves nothing, when a repeated copy answers a layout that somebody else has moved on', async () => {
    const { store, controller, api, saves, wait } = studio({ layoutId: 'layout-1', docVersion: 5, saveState: 'saved' });
    api.save.mockResolvedValueOnce({ ok: false, reason: 'conflict', docVersion: 6 });
    controller.setLabel('kenji', 'A');
    await wait();
    expect(store.getState().saveState).toBe('conflict');
    // The copy was made by an earlier press whose answer was lost, and has been changed since.
    api.create.mockResolvedValueOnce({ ok: true, id: 'layout-2', docVersion: 3, replayed: true });
    expect(await saves.keepMineAsCopy()).toBe(true);
    expect(store.getState()).toMatchObject({ layoutId: 'layout-2', docVersion: 3, saveState: 'conflict' });
    await wait();
    expect(api.save).toHaveBeenCalledTimes(1);
  });

  it('still asks when the layout really was changed elsewhere after a save that got no answer', async () => {
    const { store, controller, api, wait } = studio({ layoutId: 'layout-1', docVersion: 5, saveState: 'saved' });
    api.save.mockResolvedValueOnce(lost);
    controller.setLabel('kenji', 'Y');
    await wait();
    // An agent wrote version 6 and 7 meanwhile: nothing from 5 is taken.
    api.save.mockResolvedValue({ ok: false, reason: 'conflict', docVersion: 7 });
    controller.setLabel('kenji', 'Z');
    await wait();
    expect(store.getState()).toMatchObject({ saveState: 'conflict', docVersion: 5 });
    // One request said so: what is open is not sent after the refusal.
    expect(api.save).toHaveBeenCalledTimes(2);
  });

  it('asks, and saves nothing, when a repeated create answers a layout that somebody else has moved on', async () => {
    const { store, controller, api, onStored, wait } = studio();
    // The first create landed, and its answer was lost.
    api.create.mockResolvedValueOnce(lost);
    controller.setLabel('kenji', 'A');
    await wait();
    expect(store.getState()).toMatchObject({ saveState: 'failed', layoutId: null });

    // Opened from the list in another tab and changed there: it stands at version 2.
    api.create.mockResolvedValueOnce({ ok: true, id: 'layout-1', docVersion: 2, replayed: true });
    controller.setLabel('kenji', 'AB');
    await wait();
    expect(store.getState()).toMatchObject({ layoutId: 'layout-1', docVersion: 2, saveState: 'conflict' });
    expect(onStored).toHaveBeenCalledWith('layout-1');
    await wait();
    expect(api.save).not.toHaveBeenCalled();
  });

  it('saves what is open over a repeated create that nobody else has touched', async () => {
    const { store, controller, api, wait } = studio();
    api.create.mockResolvedValueOnce(lost);
    controller.setLabel('kenji', 'A');
    await wait();
    api.create.mockResolvedValueOnce({ ok: true, id: 'layout-1', docVersion: 1, replayed: true });
    controller.setLabel('kenji', 'AB');
    await wait();
    // The repeat stored nothing of what is open: it is sent at once, from the version the repeat named.
    await wait();
    expect(api.save).toHaveBeenCalledWith('layout-1', { docVersion: 1, doc: store.getState().doc }, undefined);
    expect(store.getState()).toMatchObject({ docVersion: 2, saveState: 'saved' });
  });

  it('sends what is open as the studio is left when the create it leaves with is answered as a repeat', async () => {
    const { store, controller, api, saves, stop, wait } = studio();
    api.create.mockResolvedValueOnce(lost);
    controller.setLabel('kenji', 'A');
    await wait();
    controller.setLabel('kenji', 'AB');
    api.create.mockResolvedValueOnce({ ok: true, id: 'layout-1', docVersion: 1, replayed: true });
    // The page's unmount: the flush is begun, and the studio stops watching at once.
    const leaving = saves.flush({ leaving: true });
    stop();
    await leaving;
    expect(api.save).toHaveBeenCalledWith('layout-1', { docVersion: 1, doc: store.getState().doc }, { leaving: true });
    expect(store.getState()).toMatchObject({ docVersion: 2, saveState: 'saved' });
  });

  it('goes on asking about leaving after a save failed, until a save has landed', async () => {
    const { store, controller, api, wait } = studio({ layoutId: 'layout-1', docVersion: 1, saveState: 'saved' });
    controller.setLabel('kenji', 'A');
    // Only unsaved, with nothing failing: sent as the studio goes, not asked about.
    expect(layoutLeavingNeedsAnAnswer(store.getState())).toBe(false);
    api.save.mockResolvedValueOnce(lost);
    await wait();
    expect(layoutLeavingNeedsAnAnswer(store.getState())).toBe(true);

    // An edit makes it "unsaved" again, which says nothing of whether the next try will land.
    controller.setLabel('kenji', 'AB');
    expect(store.getState().saveState).toBe('unsaved');
    expect(layoutLeavingNeedsAnAnswer(store.getState())).toBe(true);

    await wait();
    expect(store.getState().saveState).toBe('saved');
    expect(layoutLeavingNeedsAnAnswer(store.getState())).toBe(false);
  });

  it('tells a second caller the layout is saved once the save it waited behind has landed', async () => {
    const { controller, api, saves } = studio({ layoutId: 'layout-1', docVersion: 1, saveState: 'saved' });
    const first = held<LayoutSaveAnswer>();
    const second = held<LayoutSaveAnswer>();
    api.save.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    controller.setLabel('kenji', 'A');
    const one = saves.flush();
    controller.setLabel('kenji', 'AB');
    // Two callers wait on the first save: the autosave, and one that asks whether it is saved.
    const two = saves.flush();
    const asked = saves.ensureSaved();
    first.settle({ ok: true, id: 'layout-1', docVersion: 2, replayed: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(api.save).toHaveBeenCalledTimes(2);
    second.settle({ ok: true, id: 'layout-1', docVersion: 3, replayed: false });
    expect(await asked).toBe(true);
    await Promise.all([one, two]);
  });

  it('names a resumed layout before it is read, so that a read that fails can be tried again', async () => {
    const { store, api, saves } = studio();
    const { doc, title, sceneId, shotId } = store.getState();
    api.create.mockResolvedValueOnce({ ok: true, id: 'layout-7', docVersion: 3, replayed: true });
    api.load.mockResolvedValueOnce({ ok: false, reason: 'failed' });
    await saves.resumeCreate('the-entry-key', { doc: doc!, title, sceneId: sceneId!, shotId: shotId! });
    expect(store.getState()).toMatchObject({ loadState: 'failed', layoutId: 'layout-7' });
  });
});

// A tab stays open over releases, and what an agent, the assistant or another tab stores meanwhile
// may use something this page's code has never heard of (layout-features.ts).
describe('a layout that uses something this page does not know', () => {
  const stored = { layoutId: 'layout-1', docVersion: 4, saveState: 'saved' as const };
  const loaded = (features: string[] | undefined): LayoutLoadAnswer => ({ ok: true, id: 'layout-1', title: 'Newer', docVersion: 6, doc: createLayoutDoc(), ...(features ? { features } : {}) });
  /** Nothing of the layout is open, nothing holds the reload back, and nothing here can write to it any more. */
  const isPutAway = async ({ store, controller, api, saves, wait }: ReturnType<typeof studio>) => {
    expect(store.getState()).toMatchObject({ loadState: 'outdated', doc: null, playing: false, selection: null, layoutId: 'layout-1', saveState: 'saved', saveProblem: null, saveFailing: false });
    expect(saves.leavingLosesWork()).toBe(false);
    expect(layoutLeavingNeedsAnAnswer(store.getState())).toBe(false);
    api.save.mockClear();
    controller.undo();
    controller.redo();
    controller.setLabel('kenji', 'Mine');
    await wait();
    await saves.flush({ leaving: true });
    expect(store.getState().doc).toBeNull();
    expect(api.save).not.toHaveBeenCalled();
    expect(api.create).not.toHaveBeenCalled();
  };

  it('is not opened', async () => {
    const world = studio({ layoutId: null, doc: null, loadState: 'loading' });
    world.store.setState({ layoutId: 'layout-1' });
    world.api.load.mockResolvedValue(loaded(['fight', 'from-tomorrow']));
    await world.saves.open('layout-1');
    await isPutAway(world);
  });

  it('is not taken from an agent, and the older version that was open can no longer be edited or played', async () => {
    const world = studio(stored);
    world.controller.setLabel('kenji', 'K');
    await world.wait();
    world.store.setState({ playing: true, selection: { kind: 'entity', entityId: 'kenji' } });
    world.api.load.mockResolvedValue(loaded(['from-tomorrow']));
    expect(await world.saves.takeAgentChange(6)).toBe('outdated');
    await isPutAway(world);
  });

  it('is not taken from the assistant’s answer, nor read for it', async () => {
    const answered = studio(stored);
    expect(await answered.saves.takeAssistantChange({ docVersion: 5, title: 'T', doc: createLayoutDoc(), features: ['from-tomorrow'] })).toBe('outdated');
    await isPutAway(answered);
    const read = studio(stored);
    read.api.load.mockResolvedValue(loaded(['from-tomorrow']));
    expect(await read.saves.takeAssistantChange({ docVersion: 6 })).toBe('outdated');
    await isPutAway(read);
  });

  it('never takes the creator’s unsaved work with it: the choice comes first, and the copy can still be kept', async () => {
    const world = studio(stored);
    world.api.load.mockResolvedValue(loaded(['from-tomorrow']));
    world.controller.setLabel('kenji', 'Mine');
    const mine = world.store.getState().doc;
    expect(await world.saves.takeAgentChange(6)).toBe('asked');
    expect(world.store.getState()).toMatchObject({ doc: mine, loadState: 'ready', saveState: 'conflict' });
    expect(await world.saves.keepMineAsCopy()).toBe(true);
    expect(world.store.getState()).toMatchObject({ doc: mine, loadState: 'ready', saveState: 'saved' });

    const other = studio(stored);
    other.api.load.mockResolvedValue(loaded(['from-tomorrow']));
    other.api.save.mockResolvedValueOnce({ ok: false, reason: 'conflict', docVersion: 6 });
    other.controller.setLabel('kenji', 'Mine');
    await other.wait();
    expect(await other.saves.loadNewer()).toBe('outdated');
    await isPutAway(other);
  });

  it('is told from one that uses only what the page knows, or whose server names nothing', async () => {
    for (const features of [undefined, [], ['fight']]) {
      const { store, api, saves } = studio(stored);
      api.load.mockResolvedValue(loaded(features));
      expect(await saves.takeAgentChange(6)).toBe('taken');
      expect(store.getState()).toMatchObject({ loadState: 'ready', docVersion: 6 });
    }
  });
});
