// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { layoutSavesSettled, trackLayoutSave } from '@/lib/layout-saves-pending';
import {
  forgetLayoutCreateKey,
  keepLayoutCreateKey,
  forgetLayoutShownOnLeave,
  keepLayoutMadeUnderKey,
  keepLayoutShownUnderGuard,
  readLayoutCreateKey,
  readLayoutShownFromEntry,
  readLayoutCreateMark,
  storedLayoutEntryState,
  withLayoutCreateMark,
  type LayoutEntryPlace,
} from '@/lib/layout-studio-entry-state';
import type { LayoutSaveAnswer, LayoutStudioApi } from '@/lib/layout-studio-api';
import { createLayoutStudioController } from '@/lib/layout-studio-controller';
import { createLayoutSaveCoordinator, LAYOUT_SAVE_DEBOUNCE_MS, layoutLeavingNeedsAnAnswer } from '@/lib/layout-studio-save-coordinator';
import { buildSampleLayout, SAMPLE_LAYOUT_SCENE_ID, SAMPLE_LAYOUT_SHOT_ID } from '@/lib/layout-studio-sample-scene';
import { createLayoutStudioStore, initialLayoutStudioState, type LayoutStudioState } from '@/lib/layout-studio-store';

import { sampleStudioStore } from './layout-studio-test-support';

// What the review of pull request 1132 found in the ways out of the studio and back into it.

afterEach(() => vi.useRealTimers());

function studio(more: Partial<LayoutStudioState> = {}, store = sampleStudioStore(more)) {
  vi.useFakeTimers();
  const controller = createLayoutStudioController(store);
  const api = {
    create: vi.fn<LayoutStudioApi['create']>(async () => ({ ok: true, id: 'layout-1', docVersion: 1, replayed: false })),
    save: vi.fn<LayoutStudioApi['save']>(async (_id, input) => ({ ok: true, id: 'layout-1', docVersion: input.docVersion + 1, replayed: false })),
    load: vi.fn<LayoutStudioApi['load']>(async () => ({ ok: false, reason: 'missing' })),
  };
  const onStored = vi.fn();
  const onCreateKey = vi.fn();
  let keys = 0;
  const saves = createLayoutSaveCoordinator({
    store,
    api,
    onStored,
    onCreateKey,
    replaceDocument: controller.replaceDocument,
    copyTitle: (title) => `${title} (copy)`,
    newKey: () => `key-${++keys}`,
  });
  const stop = saves.start();
  const wait = () => vi.advanceTimersByTimeAsync(LAYOUT_SAVE_DEBOUNCE_MS);
  return { store, controller, api, saves, onStored, onCreateKey, stop, wait };
}

const failed: LayoutSaveAnswer = { ok: false, reason: 'failed', code: null, message: '' };

describe('whether leaving the studio has to be asked about', () => {
  const state = (more: Partial<LayoutStudioState>) => sampleStudioStore(more).getState();

  it('is asked where what is open is not stored and leaving would not store it', () => {
    expect(layoutLeavingNeedsAnAnswer(state({ saveState: 'conflict' }))).toBe(true);
    expect(layoutLeavingNeedsAnAnswer(state({ saveState: 'failed', saveProblem: { kind: 'failed' } }))).toBe(true);
    expect(layoutLeavingNeedsAnAnswer(state({ saveState: 'failed', saveProblem: { kind: 'missing' } }))).toBe(true);
    expect(layoutLeavingNeedsAnAnswer(state({ saveState: 'failed', saveProblem: { kind: 'refused', code: 'LAYOUT_STORAGE_FULL', message: '' } }))).toBe(true);
  });

  it('is not asked where leaving sends what is unsaved, or there is nothing to lose', () => {
    // Another page of the app does not end a request: what is unsaved is sent as the studio goes.
    for (const saveState of ['local', 'saved', 'unsaved', 'saving'] as const) {
      expect(layoutLeavingNeedsAnAnswer(state({ saveState })), saveState).toBe(false);
    }
    expect(layoutLeavingNeedsAnAnswer(state({ saveState: 'failed', readOnly: true }))).toBe(false);
    expect(layoutLeavingNeedsAnAnswer({ ...state({ saveState: 'conflict' }), doc: null })).toBe(false);
  });
});

describe('a new layout that the page is opened on again before its first save was answered', () => {
  const start = () => ({ title: 'Untitled layout', doc: buildSampleLayout(), sceneId: SAMPLE_LAYOUT_SCENE_ID, shotId: SAMPLE_LAYOUT_SHOT_ID });
  const opening = () => studio({}, createLayoutStudioStore(initialLayoutStudioState({ loadState: 'loading' })));

  it('tells the page the key of a new layout at its first change, before anything is sent, once', async () => {
    const { controller, api, onCreateKey, saves, wait } = studio();
    api.create.mockResolvedValueOnce(failed);
    expect(onCreateKey).not.toHaveBeenCalled();
    // At the change, not at the send: a creator who leaves within the save's pause has left by
    // the time the create goes, and the entry they left could no longer be written on.
    controller.setLabel('kenji', 'K');
    expect(onCreateKey).toHaveBeenCalledTimes(1);
    expect(onCreateKey).toHaveBeenCalledWith('key-1');
    expect(api.create).not.toHaveBeenCalled();
    await wait();
    expect(api.create.mock.calls[0][1]).toMatchObject({ idempotencyKey: 'key-1' });
    await saves.retry();
    expect(api.create.mock.calls[1][1]).toMatchObject({ idempotencyKey: 'key-1' });
    expect(onCreateKey).toHaveBeenCalledTimes(1);

    // A stored layout has no create, and so no key.
    const kept = studio({ layoutId: 'layout-1', docVersion: 2, saveState: 'saved' });
    kept.controller.setLabel('kenji', 'K');
    await kept.wait();
    expect(kept.onCreateKey).not.toHaveBeenCalled();
  });

  it('keeps the key with the history entry, and lets it go when the entry names the stored layout', () => {
    const next = { __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: ['', {}], layoutStudioLeaveGuardPage: 'g1' };
    expect(readLayoutCreateMark(null)).toBeNull();
    expect(readLayoutCreateMark(next)).toBeNull();
    expect(readLayoutCreateMark({ layoutStudioCreate: '' })).toBeNull();
    const marked = withLayoutCreateMark(next, 'key-1');
    // Everything of the entry stays, Next's fields included: the write is not a navigation.
    expect(marked).toEqual({ ...next, layoutStudioCreate: 'key-1' });
    expect(readLayoutCreateMark(marked)).toBe('key-1');
    expect(withLayoutCreateMark(null, 'key-1')).toEqual({ layoutStudioCreate: 'key-1' });
    // Stored: no key, and without Next's fields, so Next writes them back and its router hears the address.
    expect(storedLayoutEntryState(marked)).toEqual({ layoutStudioLeaveGuardPage: 'g1' });
    expect(storedLayoutEntryState(null)).toEqual({});
  });

  it('keeps the key by the entry itself too, which outlasts a rewrite of the entry\'s state', () => {
    // Next writes an entry's state again after a navigation onto it or a refresh, without what
    // others put there: on a slow runner the key written on the state was gone by the reload.
    const kept = new Map<string, string>();
    const storage = {
      getItem: (name: string) => kept.get(name) ?? null,
      setItem: (name: string, value: string) => void kept.set(name, value),
      removeItem: (name: string) => void kept.delete(name),
    };
    const place = (state: unknown, entryKey: string | null = 'entry-7'): LayoutEntryPlace => ({ state, entryKey, storage });
    expect(readLayoutCreateKey(place(null))).toBeNull();

    keepLayoutCreateKey(place({ __NA: true }), 'key-1');
    // The state was rewritten without the mark: the entry still has its key.
    expect(readLayoutCreateKey(place({ __NA: true }))).toBe('key-1');
    // Another entry of the same address, a later "Blank layout", has none.
    expect(readLayoutCreateKey(place({ __NA: true }, 'entry-8'))).toBeNull();
    // Stored: forgotten, for this entry alone.
    keepLayoutCreateKey(place(null, 'entry-9'), 'key-9');
    forgetLayoutCreateKey(place({ __NA: true }));
    expect(readLayoutCreateKey(place({ __NA: true }))).toBeNull();
    expect(readLayoutCreateKey(place(null, 'entry-9'))).toBe('key-9');

    // A browser with no key for its entries, or no storage, has the mark on the state and no more.
    const bare: LayoutEntryPlace = { state: withLayoutCreateMark(null, 'key-2'), entryKey: null, storage: null };
    keepLayoutCreateKey(bare, 'key-2');
    expect(readLayoutCreateKey(bare)).toBe('key-2');
    expect(readLayoutCreateKey({ state: null, entryKey: null, storage })).toBeNull();
    // Storage that throws (a tab that forbids it) is no storage.
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    const denied: LayoutEntryPlace = { state: withLayoutCreateMark(null, 'key-3'), entryKey: 'entry-7', storage: broken };
    expect(() => keepLayoutCreateKey(denied, 'key-3')).not.toThrow();
    expect(() => forgetLayoutCreateKey(denied)).not.toThrow();
    expect(readLayoutCreateKey(denied)).toBe('key-3');
  });

  // Left open by the review of the whole feature (2026-12-24), then seen in a browser. A leave
  // question's entry was on top when the new layout was first stored, so the address that names
  // the layout was written there, and the entry under it still says "new". Back steps onto it.
  it('says which layout an entry\'s key made, so the entry left under a leave question is known for that layout\'s', () => {
    const kept = new Map<string, string>();
    const storage = {
      getItem: (name: string) => kept.get(name) ?? null,
      setItem: (name: string, value: string) => void kept.set(name, value),
      removeItem: (name: string) => void kept.delete(name),
    };
    // The entry the new layout was opened on keeps its key, by its mark and under its own name.
    const under: LayoutEntryPlace = { state: withLayoutCreateMark({ __NA: true }, 'key-1'), entryKey: 'entry-1', storage };
    keepLayoutCreateKey(under, 'key-1');
    expect(readLayoutShownFromEntry(under)).toBeNull();
    // Stored from the entry on top of it, as layout-7.
    const onTop: LayoutEntryPlace = { state: withLayoutCreateMark({ layoutStudioLeaveGuard: 'g1' }, 'key-1'), entryKey: 'entry-2', storage };
    keepLayoutMadeUnderKey(onTop, 'key-1', 'layout-7');
    forgetLayoutCreateKey(onTop);
    expect(readLayoutShownFromEntry(under)).toBe('layout-7');
    // Also once its state was rewritten without the mark: the entry's own name still has the key.
    expect(readLayoutShownFromEntry({ ...under, state: { __NA: true } })).toBe('layout-7');
    // An entry with no key, or with the key of a layout this tab has not stored, names none.
    expect(readLayoutShownFromEntry({ state: { __NA: true }, entryKey: 'entry-3', storage })).toBeNull();
    expect(readLayoutShownFromEntry({ state: withLayoutCreateMark(null, 'key-2'), entryKey: 'entry-4', storage })).toBeNull();
    // No storage, or storage that throws, names none and breaks nothing.
    const bare: LayoutEntryPlace = { state: withLayoutCreateMark(null, 'key-1'), entryKey: null, storage: null };
    expect(() => keepLayoutMadeUnderKey(bare, 'key-1', 'layout-7')).not.toThrow();
    expect(readLayoutShownFromEntry(bare)).toBeNull();
    const broken = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => {
        throw new Error('denied');
      },
    };
    const denied: LayoutEntryPlace = { state: withLayoutCreateMark(null, 'key-1'), entryKey: 'entry-1', storage: broken };
    expect(() => keepLayoutMadeUnderKey(denied, 'key-1', 'layout-7')).not.toThrow();
    expect(readLayoutShownFromEntry(denied)).toBeNull();
  });

  it('says which layout the studio of an entry shows once it was kept as a copy under a leave question', () => {
    const kept = new Map<string, string>();
    const storage = {
      getItem: (name: string) => kept.get(name) ?? null,
      setItem: (name: string, value: string) => void kept.set(name, value),
      removeItem: (name: string) => void kept.delete(name),
    };
    // The page's entry, which names the original, and the question's entry over it.
    const under: LayoutEntryPlace = { state: { __NA: true, layoutStudioLeaveGuardPage: 'g1' }, entryKey: 'entry-1', storage };
    const onTop: LayoutEntryPlace = { state: { __NA: true, layoutStudioLeaveGuard: 'g1' }, entryKey: 'entry-2', storage };
    expect(readLayoutShownFromEntry(under)).toBeNull();
    // The copy's address is written on the question's entry.
    keepLayoutShownUnderGuard(onTop, 'layout-copy');
    expect(readLayoutShownFromEntry(under)).toBe('layout-copy');
    // The page's entry under another question, or under none, says nothing.
    expect(readLayoutShownFromEntry({ ...under, state: { __NA: true, layoutStudioLeaveGuardPage: 'g2' } })).toBeNull();
    expect(readLayoutShownFromEntry({ ...under, state: { __NA: true } })).toBeNull();
    // An address written on an entry that is no question's keeps nothing.
    keepLayoutShownUnderGuard({ state: { __NA: true }, entryKey: 'entry-3', storage }, 'layout-other');
    expect([...kept.values()]).toEqual(['layout-copy']);
    // A new layout first stored and then kept as a copy, both under one question: the copy.
    const first: LayoutEntryPlace = { state: withLayoutCreateMark({ layoutStudioLeaveGuardPage: 'g3' }, 'key-1'), entryKey: 'entry-4', storage };
    keepLayoutMadeUnderKey(first, 'key-1', 'layout-7');
    expect(readLayoutShownFromEntry(first)).toBe('layout-7');
    keepLayoutShownUnderGuard({ state: { layoutStudioLeaveGuard: 'g3' }, entryKey: 'entry-5', storage }, 'layout-7-copy');
    expect(readLayoutShownFromEntry(first)).toBe('layout-7-copy');
    // No storage: nothing kept, nothing read, nothing thrown.
    expect(() => keepLayoutShownUnderGuard({ ...onTop, storage: null }, 'layout-copy')).not.toThrow();
    expect(readLayoutShownFromEntry({ ...under, storage: null })).toBeNull();
  });

  // The review of that fix (2026-12-24): the record outlived a leave. A link to the layout the
  // entry under the question still names, pressed with unsaved work and answered "Leave", stepped
  // back onto that entry, where the record kept the studio that was being left under the address
  // of the layout asked for.
  it('forgets what its entries show once leaving is chosen: the address then says what is opened', () => {
    const kept = new Map<string, string>();
    const storage = {
      getItem: (name: string) => kept.get(name) ?? null,
      setItem: (name: string, value: string) => void kept.set(name, value),
      removeItem: (name: string) => void kept.delete(name),
    };
    const under: LayoutEntryPlace = { state: { __NA: true, layoutStudioLeaveGuardPage: 'g1' }, entryKey: 'entry-1', storage };
    const onTop: LayoutEntryPlace = { state: { layoutStudioLeaveGuard: 'g1' }, entryKey: 'entry-2', storage };
    // The studio is told the question's id the record went under, and remembers it.
    expect(keepLayoutShownUnderGuard(onTop, 'layout-copy')).toBe('g1');
    expect(readLayoutShownFromEntry(under)).toBe('layout-copy');
    // By the time leaving is reported the question has taken its mark off its entry: the id the
    // studio remembered is what finds the record, not the entry.
    forgetLayoutShownOnLeave({ storage }, 'g1', null);
    expect(readLayoutShownFromEntry(under)).toBeNull();
    // Kept nowhere, it answers no id.
    expect(keepLayoutShownUnderGuard({ ...onTop, state: { __NA: true } }, 'layout-copy')).toBeNull();

    // A new layout first stored under a question: the entry that says "new" is its studio's by its key.
    const opened: LayoutEntryPlace = { state: withLayoutCreateMark({ __NA: true, layoutStudioLeaveGuardPage: 'g2' }, 'key-1'), entryKey: 'entry-3', storage };
    keepLayoutCreateKey(opened, 'key-1');
    const question: LayoutEntryPlace = { state: { layoutStudioLeaveGuard: 'g2' }, entryKey: 'entry-4', storage };
    keepLayoutMadeUnderKey(question, 'key-1', 'layout-7');
    keepLayoutShownUnderGuard(question, 'layout-7');
    expect(readLayoutShownFromEntry(opened)).toBe('layout-7');
    forgetLayoutShownOnLeave({ storage }, 'g2', 'key-1');
    expect(readLayoutShownFromEntry(opened)).toBeNull();
    // The key itself stays with the entry: opened again, it asks for the layout that key made.
    expect(readLayoutCreateKey(opened)).toBe('key-1');
    // No storage, or none that can be written, breaks nothing.
    expect(() => forgetLayoutShownOnLeave({ storage: null }, 'g2', 'key-1')).not.toThrow();
  });

  it('opens the layout the first create made, which holds the work, in place of starting another', async () => {
    // A reload while it said Saving, or Back and then Forward: the create landed, and the page is
    // on the new layout's address again with that create's key.
    const { store, api, saves, onStored } = opening();
    const stored = { ...buildSampleLayout(), name: 'Untitled layout' } as LayoutDoc;
    api.create.mockResolvedValueOnce({ ok: true, id: 'layout-7', docVersion: 3, replayed: true });
    api.load.mockResolvedValueOnce({ ok: true, id: 'layout-7', title: 'Untitled layout', docVersion: 3, doc: stored });
    await saves.resumeCreate('key-from-the-entry', start());

    expect(api.create).toHaveBeenCalledTimes(1);
    expect(api.create.mock.calls[0][1]).toMatchObject({ idempotencyKey: 'key-from-the-entry' });
    expect(api.load).toHaveBeenCalledWith('layout-7');
    expect(onStored).toHaveBeenCalledWith('layout-7');
    expect(store.getState()).toMatchObject({ loadState: 'ready', layoutId: 'layout-7', docVersion: 3, saveState: 'saved', doc: stored });
  });

  it('keeps the layout its question made, when the first create had not landed', async () => {
    const { store, api, saves, onStored } = opening();
    const begin = start();
    api.create.mockResolvedValueOnce({ ok: true, id: 'layout-8', docVersion: 1, replayed: false });
    await saves.resumeCreate('key-from-the-entry', begin);
    expect(api.load).not.toHaveBeenCalled();
    expect(onStored).toHaveBeenCalledWith('layout-8');
    expect(store.getState()).toMatchObject({ loadState: 'ready', title: 'Untitled layout', layoutId: 'layout-8', docVersion: 1, saveState: 'saved', doc: begin.doc });
  });

  it('opens as new when it cannot ask, and never writes over the earlier layout if that turns out to exist', async () => {
    const { store, controller, api, saves, onStored, wait } = opening();
    api.create.mockResolvedValueOnce(failed);
    await saves.resumeCreate('key-from-the-entry', start());
    expect(store.getState()).toMatchObject({ loadState: 'ready', layoutId: null, saveState: 'local' });
    expect(onStored).not.toHaveBeenCalled();

    // The next change is a create under the same key. It is answered with the layout the first
    // create made, which holds other work than what is open: a choice, not an overwrite.
    api.create.mockResolvedValueOnce({ ok: true, id: 'layout-7', docVersion: 3, replayed: true });
    controller.setLabel('kenji', 'LATER');
    await wait();
    expect(api.create.mock.calls[1][1]).toMatchObject({ idempotencyKey: 'key-from-the-entry' });
    expect(store.getState()).toMatchObject({ layoutId: 'layout-7', docVersion: 3, saveState: 'conflict' });
    expect(onStored).toHaveBeenCalledWith('layout-7');
    await wait();
    expect(api.save).not.toHaveBeenCalled();
  });
});

describe('saves still on their way as the studio is left', () => {
  it('are waited for by whoever reads the list next, for a while and no longer', async () => {
    vi.useFakeTimers();
    // Nothing on its way: no wait.
    expect(await layoutSavesSettled(4000)).toBe(true);

    let land!: () => void;
    trackLayoutSave(new Promise<void>((resolve) => (land = resolve)));
    let answered: boolean | null = null;
    void layoutSavesSettled(4000).then((settled) => (answered = settled));
    await vi.advanceTimersByTimeAsync(1000);
    expect(answered).toBeNull();
    land();
    await vi.advanceTimersByTimeAsync(0);
    expect(answered).toBe(true);

    // A save that hangs does not hold the list: it is read, and read again when the save lands.
    let late!: () => void;
    trackLayoutSave(new Promise<void>((resolve) => (late = resolve)));
    let first: boolean | null = null;
    void layoutSavesSettled(4000).then((settled) => (first = settled));
    await vi.advanceTimersByTimeAsync(4000);
    expect(first).toBe(false);
    let second: boolean | null = null;
    void layoutSavesSettled().then((settled) => (second = settled));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(second).toBeNull();
    late();
    await vi.advanceTimersByTimeAsync(0);
    expect(second).toBe(true);
    // A save that fails has settled too.
    trackLayoutSave(Promise.reject(new Error('offline')));
    expect(await layoutSavesSettled(4000)).toBe(true);
  });
});
