import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EditApi, EditApiAnswer } from '@/lib/video-edit-api';
import type { VideoEditDoc } from '@/lib/video-edit-doc';
import { addText, removeShots, renameEdit, setShot, settleSource, trimShot } from '@/lib/video-edit-ops';
import { createEditSaves } from '@/lib/video-edit-saves';
import { createEditStudio } from '@/lib/video-edit-studio';

import { creationId, editOf } from './video-edit-test-support';

describe('an open edit', () => {
  it('goes back and forward through its changes, and picks what a change made', () => {
    const studio = createEditStudio(editOf(5, 6));
    const first = studio.getState().doc;
    studio.change((doc) => addText(doc, 1, 'Hi'));
    expect(studio.getState()).toMatchObject({ canUndo: true, canRedo: false, selection: { kind: 'text' } });
    studio.undo();
    expect(studio.getState()).toMatchObject({ doc: first, canUndo: false, canRedo: true, selection: null });
    studio.redo();
    expect(studio.getState().doc.texts).toHaveLength(1);
    studio.undo();
    studio.change((doc) => renameEdit(doc, 'Other'));
    expect(studio.getState().canRedo).toBe(false);
  });

  it('takes a whole drag back in one step, and the next drag in another', () => {
    const studio = createEditStudio(editOf(5));
    const { id } = studio.getState().doc.shots[0];
    for (const out of [4, 3, 2]) studio.change((doc) => trimShot(doc, id, { out }), { gesture: 'trim' });
    studio.settle();
    for (const out of [1.5, 1]) studio.change((doc) => trimShot(doc, id, { out }), { gesture: 'trim' });
    expect(studio.getState().doc.shots[0].out).toBe(1);
    studio.undo();
    expect(studio.getState().doc.shots[0].out).toBe(2);
    studio.undo();
    expect(studio.getState().doc.shots[0].out).toBe(5);
    expect(studio.getState().canUndo).toBe(false);
  });

  it('says what could not be done, twice when it was asked twice, and changes nothing', () => {
    const studio = createEditStudio(editOf(5));
    const { doc } = studio.getState();
    expect(studio.change((now) => removeShots(now, ['snone']))).toBe(false);
    expect(studio.getState()).toMatchObject({ doc, refused: { why: 'gone', count: 1 }, canUndo: false });
    studio.change((now) => removeShots(now, ['snone']));
    expect(studio.getState().refused?.count).toBe(2);
    studio.change((now) => renameEdit(now, 'Fine'));
    expect(studio.getState().refused).toBeNull();
  });

  it('keeps a shot’s sound chosen while it is changed, until the shot is gone', () => {
    const studio = createEditStudio(editOf(5, 5));
    const { id } = studio.getState().doc.shots[1];
    studio.select({ kind: 'own-sound', id });
    for (const volume of [0.8, 0.4]) studio.change((doc) => setShot(doc, id, { volume }), { gesture: 'volume' });
    expect(studio.getState().selection).toEqual({ kind: 'own-sound', id });
    // What another change makes is chosen, as ever.
    studio.change((doc) => addText(doc, 1, 'Hi'));
    expect(studio.getState().selection?.kind).toBe('text');
    studio.select({ kind: 'own-sound', id });
    studio.change((doc) => removeShots(doc, [id]));
    expect(studio.getState().selection).toBeNull();
  });

  it('keeps a clip’s real length through undo', () => {
    const studio = createEditStudio(editOf(5, 5));
    studio.change((doc) => setShot(doc, doc.shots[1].id, { volume: 0.5 }));
    studio.correct((doc) => settleSource(doc, creationId(1), 5.04));
    studio.undo();
    expect(studio.getState().doc.shots[0].long).toBe(5.04);
    expect(studio.getState().canUndo).toBe(false);
  });
});

describe('keeping it stored', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const saved = (docVersion: number): EditApiAnswer<never> => ({ ok: true, body: { edit: { docVersion } } as never });
  const refused = (status: number): EditApiAnswer<never> => ({ ok: false, status, code: null, body: {} });
  function open(answers: Array<EditApiAnswer<never> | Promise<EditApiAnswer<never>>>, stored?: { docVersion: number; doc: VideoEditDoc }) {
    const studio = createEditStudio(editOf(5));
    const save = vi.fn<(...given: unknown[]) => Promise<unknown>>(async () => (await answers.shift()) ?? saved(99));
    const read = vi.fn(async () => ({ ok: true, body: { edit: stored } }) as never);
    const saves = createEditSaves({ api: { save, read } as unknown as EditApi, studio, id: 'e1', docVersion: 3 });
    const name = (title: string) => studio.change((doc) => renameEdit(doc, title));
    return { studio, save, saves, name, sent: () => save.mock.calls.map((call) => [call[1], (call[2] as VideoEditDoc).name]) };
  }

  it('waits for the hand to stop, then saves once from the version it knows', async () => {
    const { saves, name, sent } = open([saved(4), saved(5)]);
    name('A');
    await vi.advanceTimersByTimeAsync(800);
    name('B');
    expect(saves.getState()).toBe('unsaved');
    await vi.advanceTimersByTimeAsync(800);
    expect(sent()).toEqual([]);
    await vi.advanceTimersByTimeAsync(800);
    expect(sent()).toEqual([[3, 'B']]);
    expect(saves.getState()).toBe('saved');
    name('C');
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent()[1]).toEqual([4, 'C']);
  });

  it('never sends two at once: what changed meanwhile goes next, from the new version', async () => {
    let land: (answer: EditApiAnswer<never>) => void = () => {};
    const { name, sent, saves } = open([new Promise((resolve) => { land = resolve; }), saved(5)]);
    name('A');
    await vi.advanceTimersByTimeAsync(1300);
    name('B');
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent()).toEqual([[3, 'A']]);
    land(saved(4));
    await vi.advanceTimersByTimeAsync(1300);
    expect(sent()).toEqual([[3, 'A'], [4, 'B']]);
    expect(saves.getState()).toBe('saved');
  });

  it('sends again by itself when nothing answered, and more slowly each time', async () => {
    const { name, sent, saves } = open([refused(0), refused(503), saved(4)]);
    name('A');
    await vi.advanceTimersByTimeAsync(1300);
    expect(saves.getState()).toBe('retrying');
    await vi.advanceTimersByTimeAsync(2100);
    expect(sent()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(2100);
    expect(sent()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(3000);
    expect(sent()).toHaveLength(3);
    expect(saves.getState()).toBe('saved');
  });

  it('stops at a change made in another window until it is told which to keep', async () => {
    const theirs = { docVersion: 9, doc: { ...editOf(5, 6), name: 'Theirs' } };
    const mine = open([refused(409), saved(10)], theirs);
    mine.name('Mine');
    await vi.advanceTimersByTimeAsync(1300);
    expect(mine.saves.getState()).toBe('conflict');
    mine.name('Mine still');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mine.sent()).toHaveLength(1);
    expect(await mine.saves.resolve('mine')).toBe(true);
    expect(mine.sent()[1]).toEqual([9, 'Mine still']);

    const other = open([refused(409)], theirs);
    other.name('Mine');
    await vi.advanceTimersByTimeAsync(1300);
    expect(await other.saves.resolve('theirs')).toBe(true);
    expect(other.studio.getState()).toMatchObject({ doc: { name: 'Theirs' }, canUndo: false });
    expect(other.saves.getState()).toBe('saved');
    expect(other.sent()).toHaveLength(1);
  });

  it('sends nothing for a change that was taken back, and nothing once it is put away', async () => {
    const { studio, name, sent, saves } = open([]);
    name('A');
    studio.undo();
    expect(saves.getState()).toBe('saved');
    await vi.advanceTimersByTimeAsync(5000);
    name('B');
    saves.dispose();
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent()).toEqual([]);
  });

  it('keeps a fact about its files for the next change: opened in two windows it is one edit in both', async () => {
    const { studio, name, sent, saves } = open([saved(4)]);
    const learn = () => saves.learn(() => studio.correct((doc) => settleSource(doc, creationId(1), 5.04)));
    learn();
    expect(studio.getState().doc.shots[0].long).toBe(5.04);
    expect(saves.getState()).toBe('saved');
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent()).toEqual([]);
    name('Mine');
    studio.undo();
    expect(saves.getState()).toBe('saved');
    name('Mine');
    // One that is learned while a change waits goes with it.
    saves.learn(() => studio.correct((doc) => settleSource(doc, creationId(2), 6.04)));
    await vi.advanceTimersByTimeAsync(1300);
    expect(sent()).toEqual([[3, 'Mine']]);
    expect(saves.getState()).toBe('saved');
  });

  it('saves at once when the page is left', async () => {
    const { name, save, saves } = open([saved(4)]);
    name('A');
    await saves.flush(true);
    expect(save).toHaveBeenCalledWith('e1', 3, expect.objectContaining({ name: 'A' }), true);
  });
});
