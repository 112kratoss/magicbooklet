// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { createLayoutStudioApi, layoutSaveOutlivesPage, type LayoutLoadAnswer, type LayoutSaveAnswer, type LayoutStudioApi } from '@/lib/layout-studio-api';
import { createLayoutStudioController } from '@/lib/layout-studio-controller';
import { createLayoutSaveCoordinator, LAYOUT_SAVE_DEBOUNCE_MS } from '@/lib/layout-studio-save-coordinator';
import type { LayoutStudioState } from '@/lib/layout-studio-store';
import { sceneOf } from '@/lib/layout-view-host';

import { sampleStudioStore } from './layout-studio-test-support';

// What the studio's saves owe the layout routes since their reviews (Track B's record, "What Track
// C's studio code must follow"), and what the review of pull request 1129 found in the save path.

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const doc = { id: 'd', name: 'T' } as unknown as LayoutDoc;
const KEY = '0b9f6a52-6a0e-4c5e-9a53-0d6a6f0c9a11';

function held<Value>() {
  let settle!: (value: Value) => void;
  const promise = new Promise<Value>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

describe('the calls, as the routes now answer them', () => {
  it('sends a create’s key as Idempotency-Key, and none when there is none', async () => {
    const fetchImpl = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => json(201, { layout: { id: 'layout-1', docVersion: 1 } }));
    const api = createLayoutStudioApi(fetchImpl);
    expect(await api.create({ title: 'T', doc }, { idempotencyKey: KEY })).toEqual({ ok: true, id: 'layout-1', docVersion: 1, replayed: false });
    expect(new Headers(fetchImpl.mock.calls[0][1]!.headers).get('Idempotency-Key')).toBe(KEY);
    await api.create({ title: 'T', doc });
    expect(new Headers(fetchImpl.mock.calls[1][1]!.headers).has('Idempotency-Key')).toBe(false);
    // A save names a version, which is its own guard: it carries no key.
    await api.save('layout-1', { docVersion: 1, doc });
    expect(new Headers(fetchImpl.mock.calls[2][1]!.headers).has('Idempotency-Key')).toBe(false);
  });

  it('reads a repeat of a create, and of a save that had landed, as stored and replayed', async () => {
    const fetchImpl = vi
      .fn()
      // The first create landed and its answer was lost: 200, the layout as it is stored now.
      .mockResolvedValueOnce(json(200, { layout: { id: 'layout-1', title: 'T', docVersion: 3, doc }, replayed: true }))
      .mockResolvedValueOnce(json(200, { layout: { id: 'layout-1', docVersion: 4 }, replayed: true, coalesced: false }));
    const api = createLayoutStudioApi(fetchImpl);
    expect(await api.create({ title: 'T', doc }, { idempotencyKey: KEY })).toEqual({ ok: true, id: 'layout-1', docVersion: 3, replayed: true });
    expect(await api.save('layout-1', { docVersion: 3, doc })).toEqual({ ok: true, id: 'layout-1', docVersion: 4, replayed: true });
  });

  it('keeps a refusal’s code, and takes too many requests, or a session that ended, for a failure to try again', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json(413, { error: 'Your layouts have filled their storage.', code: 'LAYOUT_STORAGE_FULL', limit: 100_000_000 }))
      .mockResolvedValueOnce(json(409, { error: 'You can keep 50 layouts.', code: 'LAYOUT_LIMIT_REACHED', limit: 50 }))
      .mockResolvedValueOnce(json(413, { error: 'The layout is too large to save.', code: 'LAYOUT_TOO_LARGE', limit: 2_500_000 }))
      .mockResolvedValueOnce(json(404, { error: 'Layout not found.', code: 'LAYOUT_NOT_FOUND' }))
      .mockResolvedValueOnce(json(429, { error: 'Too many requests.', code: 'RATE_LIMITED' }))
      .mockResolvedValueOnce(json(401, { error: 'Unauthorized', code: 'UNAUTHORIZED' }))
      .mockResolvedValueOnce(new Response('<html>502</html>', { status: 502 }));
    const api = createLayoutStudioApi(fetchImpl);
    const save = () => api.save('layout-1', { docVersion: 1, doc });
    expect(await save()).toEqual({ ok: false, reason: 'refused', code: 'LAYOUT_STORAGE_FULL', message: 'Your layouts have filled their storage.' });
    // A cap reached is a 409 too, and is not a newer version on the server.
    expect(await save()).toEqual({ ok: false, reason: 'refused', code: 'LAYOUT_LIMIT_REACHED', message: 'You can keep 50 layouts.' });
    expect(await save()).toEqual({ ok: false, reason: 'refused', code: 'LAYOUT_TOO_LARGE', message: 'The layout is too large to save.' });
    expect(await save()).toEqual({ ok: false, reason: 'missing', code: 'LAYOUT_NOT_FOUND', message: 'Layout not found.' });
    expect(await save()).toEqual({ ok: false, reason: 'failed', code: 'RATE_LIMITED', message: 'Too many requests.' });
    expect(await save()).toEqual({ ok: false, reason: 'failed', code: 'UNAUTHORIZED', message: 'Unauthorized' });
    expect(await save()).toEqual({ ok: false, reason: 'failed', code: null, message: '' });
  });

  it('counts a leaving save in bytes, which is what the browser’s budget is in', async () => {
    const fetchImpl = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => json(200, { layout: { id: 'layout-1', docVersion: 2 } }));
    const api = createLayoutStudioApi(fetchImpl);
    // 25,000 characters of three bytes each: under 60,000 characters, over 60,000 bytes.
    const wide = { id: 'd', name: '字'.repeat(25_000) } as unknown as LayoutDoc;
    await api.save('layout-1', { docVersion: 1, doc: wide }, { leaving: true });
    expect(fetchImpl.mock.calls[0][1]).toMatchObject({ keepalive: false });
    expect(layoutSaveOutlivesPage({ docVersion: 1, doc: wide })).toBe(false);
    const small = { id: 'd', name: '字'.repeat(1_000) } as unknown as LayoutDoc;
    await api.save('layout-1', { docVersion: 1, doc: small }, { leaving: true });
    expect(fetchImpl.mock.calls[1][1]).toMatchObject({ keepalive: true });
    expect(layoutSaveOutlivesPage({ docVersion: 1, doc: small })).toBe(true);
  });
});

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
  let keys = 0;
  const saves = createLayoutSaveCoordinator({
    store,
    api,
    onStored,
    replaceDocument: controller.replaceDocument,
    copyTitle: (title) => `${title} (copy)`,
    newKey: () => `key-${++keys}`,
  });
  const stop = saves.start();
  const wait = () => vi.advanceTimersByTimeAsync(LAYOUT_SAVE_DEBOUNCE_MS);
  return { store, controller, api, saves, onStored, stop, wait };
}

const refused = (code: string, message: string): LayoutSaveAnswer => ({ ok: false, reason: 'refused', code, message });
const failed: LayoutSaveAnswer = { ok: false, reason: 'failed', code: null, message: '' };
const conflict: LayoutSaveAnswer = { ok: false, reason: 'conflict', docVersion: 5 };

describe('a new layout’s create', () => {
  it('carries one key, the same on every retry of it', async () => {
    const { controller, api, saves, wait } = studio();
    api.create.mockResolvedValueOnce(failed).mockResolvedValueOnce(failed);
    controller.setLabel('kenji', 'K');
    await wait();
    await saves.retry();
    controller.setLabel('kenji', 'KK');
    await wait();
    expect(api.create).toHaveBeenCalledTimes(3);
    expect(api.create.mock.calls.map((call) => call[1])).toEqual([{ idempotencyKey: 'key-1' }, { idempotencyKey: 'key-1' }, { idempotencyKey: 'key-1' }]);
    // Stored: the saves that follow are saves, with no key.
    controller.setLabel('kenji', 'KKK');
    await wait();
    expect(api.save.mock.calls[0][2]).toBeUndefined();
  });

  it('answered as a repeat, saves what is open at the version the server holds', async () => {
    // The first create landed and its answer was lost; the creator went on editing; the retry is
    // answered with the layout as stored, which is not what is open.
    const { store, controller, api, onStored, wait } = studio();
    api.create.mockResolvedValueOnce(failed).mockResolvedValueOnce({ ok: true, id: 'layout-1', docVersion: 1, replayed: true });
    controller.setLabel('kenji', 'K');
    await wait();
    controller.setLabel('kenji', 'KK');
    await wait();
    expect(api.create).toHaveBeenCalledTimes(2);
    expect(onStored).toHaveBeenCalledWith('layout-1');
    // The answer says nothing of whether the stored document is this one: it is saved, at once.
    expect(store.getState().saveState).toBe('unsaved');
    await vi.advanceTimersByTimeAsync(1);
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.save.mock.calls[0].slice(0, 2)).toEqual(['layout-1', { docVersion: 1, doc: store.getState().doc }]);
    expect(store.getState()).toMatchObject({ layoutId: 'layout-1', docVersion: 2, saveState: 'saved' });
  });
});

describe('what a save sends and keeps', () => {
  it('names the document as the layout is titled, so a copy keeps its name at its next save', async () => {
    const { store, controller, api, saves, wait } = studio({ layoutId: 'layout-1', docVersion: 1, saveState: 'saved' });
    api.save.mockResolvedValueOnce(conflict);
    api.create.mockResolvedValueOnce({ ok: true, id: 'layout-2', docVersion: 1, replayed: false });
    controller.setLabel('kenji', 'MINE');
    await wait();
    await saves.keepMineAsCopy();
    expect(api.create.mock.calls[0][0].title).toBe('Street crossing (copy)');
    expect(api.create.mock.calls[0][0].doc.name).toBe('Street crossing (copy)');

    // The save after it carries no title, and the server names the layout after its document.
    controller.setLabel('kenji', 'MINE 2');
    await wait();
    expect(api.save).toHaveBeenCalledTimes(2);
    expect(api.save.mock.calls[1][0]).toBe('layout-2');
    expect(api.save.mock.calls[1][1].doc.name).toBe('Street crossing (copy)');
    expect(store.getState()).toMatchObject({ title: 'Street crossing (copy)', saveState: 'saved' });
    // What was edited is what was sent, name aside.
    expect(sceneOf({ ...store.getState(), doc: api.save.mock.calls[1][1].doc })!.entities.find((entity) => entity.id === 'kenji')!.label!.text).toBe('MINE 2');
  });

  it('keeps why a save was refused, and takes the reason away once a save lands', async () => {
    const { store, controller, api, saves, wait } = studio({ layoutId: 'layout-1', docVersion: 1, saveState: 'saved' });
    api.save.mockResolvedValueOnce(refused('LAYOUT_STORAGE_FULL', 'Your layouts have filled their storage.'));
    controller.setLabel('kenji', 'A');
    await wait();
    expect(store.getState()).toMatchObject({
      saveState: 'failed',
      saveProblem: { kind: 'refused', code: 'LAYOUT_STORAGE_FULL', message: 'Your layouts have filled their storage.' },
    });
    await saves.retry();
    expect(store.getState()).toMatchObject({ saveState: 'saved', saveProblem: null });

    api.save.mockResolvedValueOnce(failed);
    controller.setLabel('kenji', 'AB');
    await wait();
    expect(store.getState()).toMatchObject({ saveState: 'failed', saveProblem: { kind: 'failed' } });
    // The next change is a new try, and what was wrong with the last one is no longer said.
    controller.setLabel('kenji', 'ABC');
    expect(store.getState().saveProblem).toBeNull();
    await wait();
    expect(store.getState().saveState).toBe('saved');
  });

  it('says a layout deleted elsewhere is gone, and keeps what is open as a copy when asked', async () => {
    const { store, controller, api, saves, onStored, wait } = studio({ layoutId: 'layout-1', docVersion: 1, saveState: 'saved' });
    api.save.mockResolvedValueOnce({ ok: false, reason: 'missing', code: 'LAYOUT_NOT_FOUND', message: 'Layout not found.' });
    controller.setLabel('kenji', 'A');
    await wait();
    expect(store.getState()).toMatchObject({ saveState: 'failed', saveProblem: { kind: 'missing' } });
    // Saving the same thing to a layout that is gone again would only fail again.
    await saves.retry();
    expect(api.save).toHaveBeenCalledTimes(1);

    api.create.mockResolvedValueOnce({ ok: true, id: 'layout-9', docVersion: 1, replayed: false });
    expect(await saves.keepMineAsCopy()).toBe(true);
    expect(store.getState()).toMatchObject({ layoutId: 'layout-9', docVersion: 1, title: 'Street crossing (copy)', saveState: 'saved', saveProblem: null });
    expect(onStored).toHaveBeenCalledWith('layout-9');
  });
});

describe('a copy that could not be made', () => {
  it('leaves the choice open, says why, and tries again under the same key', async () => {
    const { store, controller, api, saves, onStored, wait } = studio({ layoutId: 'layout-1', docVersion: 1, saveState: 'saved' });
    api.save.mockResolvedValueOnce(conflict);
    controller.setLabel('kenji', 'MINE');
    await wait();
    const mine = store.getState().doc;

    api.create.mockResolvedValueOnce(refused('LAYOUT_LIMIT_REACHED', 'You can keep 50 layouts. Delete one to make another.'));
    expect(await saves.keepMineAsCopy()).toBe(false);
    // Still the layout it was, still waiting on the choice: the newer version can still be taken.
    expect(store.getState()).toMatchObject({
      layoutId: 'layout-1',
      title: 'Street crossing',
      saveState: 'conflict',
      saveProblem: { kind: 'refused', code: 'LAYOUT_LIMIT_REACHED' },
      doc: mine,
    });
    expect(onStored).not.toHaveBeenCalled();

    api.create.mockResolvedValueOnce({ ok: true, id: 'layout-2', docVersion: 1, replayed: false });
    expect(await saves.keepMineAsCopy()).toBe(true);
    expect(api.create.mock.calls.map((call) => call[1])).toEqual([{ idempotencyKey: 'key-1' }, { idempotencyKey: 'key-1' }]);
    expect(store.getState()).toMatchObject({ layoutId: 'layout-2', title: 'Street crossing (copy)', saveState: 'saved', saveProblem: null });
  });
});

describe('taking the newer version', () => {
  const conflicted = async () => {
    const made = studio({ layoutId: 'layout-1', docVersion: 1, saveState: 'saved' });
    made.api.save.mockResolvedValueOnce(conflict);
    made.controller.setLabel('kenji', 'MINE');
    await made.wait();
    return made;
  };

  it('keeps the scene and the shot that were open when the newer version still has them', async () => {
    const { store, api, saves } = await conflicted();
    const newer = structuredClone(store.getState().doc!) as LayoutDoc;
    api.load.mockResolvedValueOnce({ ok: true, id: 'layout-1', title: 'Theirs', docVersion: 5, doc: newer } satisfies LayoutLoadAnswer);
    expect(await saves.loadNewer()).toBe('loaded');
    expect(store.getState()).toMatchObject({ doc: newer, sceneId: 'scene-1', shotId: 'shot-1', saveState: 'saved', saveProblem: null });
  });

  it('opens the first scene and shot when the one that was open is gone from it', async () => {
    const { store, api, saves } = await conflicted();
    const newer = structuredClone(store.getState().doc!) as LayoutDoc;
    newer.scenes[0].id = 'scene-b';
    newer.scenes[0].shots[0].id = 'shot-b';
    api.load.mockResolvedValueOnce({ ok: true, id: 'layout-1', title: 'Theirs', docVersion: 5, doc: newer } satisfies LayoutLoadAnswer);
    expect(await saves.loadNewer()).toBe('loaded');
    expect(store.getState()).toMatchObject({ sceneId: 'scene-b', shotId: 'shot-b' });

    // The scene is there, the shot is not: its first shot.
    const again = await conflicted();
    const other = structuredClone(again.store.getState().doc!) as LayoutDoc;
    other.scenes[0].shots[0].id = 'shot-z';
    again.api.load.mockResolvedValueOnce({ ok: true, id: 'layout-1', title: 'Theirs', docVersion: 5, doc: other } satisfies LayoutLoadAnswer);
    await again.saves.loadNewer();
    expect(again.store.getState()).toMatchObject({ sceneId: 'scene-1', shotId: 'shot-z' });
  });

  it('says when it did not load, and when the layout is gone, and keeps the choice open', async () => {
    const { store, api, saves } = await conflicted();
    const mine = store.getState().doc;
    api.load.mockResolvedValueOnce({ ok: false, reason: 'failed' });
    expect(await saves.loadNewer()).toBe('failed');
    expect(store.getState()).toMatchObject({ saveState: 'conflict', doc: mine });
    api.load.mockResolvedValueOnce({ ok: false, reason: 'missing' });
    expect(await saves.loadNewer()).toBe('missing');
    // Gone: what is open can only be kept as a copy now.
    expect(store.getState()).toMatchObject({ saveState: 'failed', saveProblem: { kind: 'missing' }, doc: mine });
  });
});

describe('leaving the page', () => {
  it('tries a save that failed once more, and does not send one the server refused or a conflict', async () => {
    const { controller, api, saves, wait } = studio({ layoutId: 'layout-1', docVersion: 1, saveState: 'saved' });
    api.save.mockResolvedValueOnce(failed);
    controller.setLabel('kenji', 'A');
    await wait();
    await saves.flush({ leaving: true });
    expect(api.save).toHaveBeenCalledTimes(2);
    expect(api.save.mock.calls[1][2]).toEqual({ leaving: true });

    api.save.mockResolvedValueOnce(refused('LAYOUT_TOO_LARGE', 'The layout is too large to save.'));
    controller.setLabel('kenji', 'AB');
    await wait();
    await saves.flush({ leaving: true });
    expect(api.save).toHaveBeenCalledTimes(3);

    const waiting = studio({ layoutId: 'layout-1', docVersion: 1, saveState: 'saved' });
    waiting.api.save.mockResolvedValueOnce(conflict);
    waiting.controller.setLabel('kenji', 'A');
    await waiting.wait();
    await waiting.saves.flush({ leaving: true });
    expect(waiting.api.save).toHaveBeenCalledTimes(1);
  });

  it('knows when leaving would lose work, so the page can ask first', async () => {
    const { store, controller, api, saves, wait } = studio({ layoutId: 'layout-1', docVersion: 1, saveState: 'saved' });
    expect(saves.leavingLosesWork()).toBe(false);
    // A small change not yet sent: the browser finishes that request after the page.
    controller.setLabel('kenji', 'A');
    expect(saves.leavingLosesWork()).toBe(false);
    await wait();
    expect(saves.leavingLosesWork()).toBe(false);

    api.save.mockResolvedValueOnce(failed);
    controller.setLabel('kenji', 'AB');
    await wait();
    expect(saves.leavingLosesWork()).toBe(true);
    await saves.retry();
    expect(saves.leavingLosesWork()).toBe(false);

    api.save.mockResolvedValueOnce(conflict);
    controller.setLabel('kenji', 'ABC');
    await wait();
    expect(saves.leavingLosesWork()).toBe(true);

    // A layout too big for a request that outlives its page, with a change not yet stored.
    const big = studio({ layoutId: 'layout-1', docVersion: 1, saveState: 'saved' });
    const heavy = structuredClone(big.store.getState().doc!) as LayoutDoc;
    heavy.scenes[0].entities[0].label = { text: 'x'.repeat(70_000), color: '#ffffff' };
    big.store.setState({ doc: heavy, saveState: 'unsaved' });
    expect(big.saves.leavingLosesWork()).toBe(true);
    // The untouched sample is nobody's work.
    expect(studio().saves.leavingLosesWork()).toBe(false);
    expect(store.getState().readOnly).toBe(false);
  });

  it('in the middle of a save, sends what was changed during it from the version that save reached', async () => {
    const { store, controller, api, saves, onStored, stop, wait } = studio({ layoutId: 'layout-1', docVersion: 4, saveState: 'saved' });
    const first = held<LayoutSaveAnswer>();
    api.save.mockImplementationOnce(() => first.promise);
    controller.setLabel('kenji', 'A');
    await wait();
    controller.setLabel('kenji', 'B');
    const leaving = saves.flush({ leaving: true });
    stop();
    first.settle({ ok: true, id: 'layout-1', docVersion: 5, replayed: false });
    await leaving;
    expect(api.save).toHaveBeenCalledTimes(2);
    expect(api.save.mock.calls[1]).toEqual(['layout-1', { docVersion: 5, doc: store.getState().doc }, { leaving: true }]);
    expect(vi.getTimerCount()).toBe(0);
    expect(onStored).not.toHaveBeenCalled();
  });
});
