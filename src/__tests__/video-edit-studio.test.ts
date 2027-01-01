import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EditApi, EditApiAnswer } from '@/lib/video-edit-api';
import type { VideoEditDoc } from '@/lib/video-edit-doc';
import { addLayer, addText, removeShots, renameEdit, setLayer, setShot, settleSource, trimShot, type ShotPatch } from '@/lib/video-edit-ops';
import { createEditSaves, editIsHeldBack } from '@/lib/video-edit-saves';
import { createEditStudio } from '@/lib/video-edit-studio';

import { creationId, editOf, fromDatabase } from './video-edit-test-support';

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

  it('counts a drag from where it began: out and back leaves nothing behind', () => {
    const studio = createEditStudio(editOf(5, 6));
    studio.change((doc) => addText(doc, 6, 'Here'));
    const { doc: before } = studio.getState();
    const [, { id }] = before.shots;
    const trimTo = (from: number) => studio.change((doc) => trimShot(doc, id, { in: from }), { gesture: 'trim' });
    trimTo(3);
    // What stood on a picture that is trimmed away waits at the start of what is left.
    expect(studio.getState().doc.texts[0].at).toBe(0);
    trimTo(0.5);
    expect(studio.getState().doc.texts[0].at).toBe(0.5);
    trimTo(0);
    expect(studio.getState().doc).toBe(before);
    studio.settle();
    studio.undo();
    expect(studio.getState().doc.texts).toEqual([]);
  });

  it('takes no step for a press that leaves all as it is: one Undo always takes something back', () => {
    const studio = createEditStudio(editOf(5));
    studio.change((doc) => addLayer(doc, 0, { media: 'clip', source: { kind: 'creation', id: creationId(9) }, seconds: 3 }));
    const [{ id, x, width }] = studio.getState().doc.layers;
    const fill = () => {
      studio.change((doc) => setLayer(doc, id, { x: 0.5, y: 0.5, width: 1 }), { gesture: 'fill' });
      studio.settle();
    };
    fill();
    const { doc: filled } = studio.getState();
    fill();
    fill();
    expect(studio.getState().doc).toBe(filled);
    studio.undo();
    expect(studio.getState().doc.layers[0]).toMatchObject({ x, width });
    // Nor does one take away what can be done again.
    studio.change((doc) => setLayer(doc, id, { x }));
    expect(studio.getState().canRedo).toBe(true);
    studio.redo();
    expect(studio.getState().doc.layers[0].width).toBe(1);
    studio.undo();
    studio.undo();
    expect(studio.getState()).toMatchObject({ doc: { layers: [] }, canUndo: false });
  });

  it.each([['just made', (doc: VideoEditDoc) => doc], ['opened again', fromDatabase]])('counts a slider that is put back where it stood as no step, in an edit %s', (_, as) => {
    const studio = createEditStudio(as(editOf(5)));
    const { id } = studio.getState().doc.shots[0];
    const sliders: Array<[name: string, patches: ShotPatch[]]> = [
      ['volume', [{ volume: 0.4 }, { volume: 1 }]],
      ['light', [{ look: { light: 30 } }, { look: { light: 0 } }]],
      ['zoom', [{ frame: { zoom: 2 } }, { frame: { zoom: 1 } }]],
    ];
    for (const [name, patches] of sliders) {
      for (const patch of patches) studio.change((doc) => setShot(doc, id, patch), { gesture: name });
      studio.settle();
      expect([name, studio.getState().canUndo]).toEqual([name, false]);
    }
  });

  it('leaves what can be done again to a slider that is put back, with what its files have said since', () => {
    const studio = createEditStudio(editOf(5, 5));
    const [{ id }] = studio.getState().doc.shots;
    studio.change((doc) => renameEdit(doc, 'Other'));
    studio.undo();
    studio.change((doc) => setShot(doc, id, { volume: 0.4 }), { gesture: 'volume' });
    expect(studio.getState().canRedo).toBe(false);
    studio.correct((doc) => settleSource(doc, creationId(2), 5.04));
    studio.change((doc) => setShot(doc, id, { volume: 1 }), { gesture: 'volume' });
    studio.settle();
    expect(studio.getState()).toMatchObject({ canUndo: false, canRedo: true });
    studio.redo();
    expect(studio.getState().doc).toMatchObject({ name: 'Other', shots: [{ long: 5 }, { long: 5.04 }] });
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

  it('says that it is not saved yet where a save stays out, and goes on saying so until it is: the page asks before it is left', async () => {
    const lands: Array<(answer: EditApiAnswer<never>) => void> = [];
    const hangs = () => new Promise<EditApiAnswer<never>>((resolve) => void lands.push(resolve));
    const { name, sent, saves } = open([hangs(), hangs(), hangs()]);
    const said: string[] = [];
    saves.subscribe(() => said.push(saves.getState()));
    name('A');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(saves.getState()).toBe('saving');
    await vi.advanceTimersByTimeAsync(3_500);
    expect(editIsHeldBack(saves.getState())).toBe(true);
    // Given up on, sent again, and out again: at no moment does it look as if it were as good as saved.
    lands[0](refused(0));
    await vi.advanceTimersByTimeAsync(2_100);
    expect(sent()).toHaveLength(2);
    name('B');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(said).toEqual(['unsaved', 'saving', 'retrying']);
    lands[1](saved(4));
    await vi.advanceTimersByTimeAsync(1_300);
    // What was changed meanwhile goes like any other change.
    expect(sent().at(-1)).toEqual([4, 'B']);
    lands[2](saved(5));
    await vi.advanceTimersByTimeAsync(100);
    expect(said).toEqual(['unsaved', 'saving', 'retrying', 'unsaved', 'saving', 'saved']);
  });

  it('says so of a change at once where there is no connection', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const { name, saves } = open([refused(0), saved(4)]);
    name('A');
    expect(saves.getState()).toBe('retrying');
    online.mockReturnValue(true);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(saves.getState()).toBe('saved');
    online.mockRestore();
  });

  /** A server that keeps an edit as the real one does: a save names the version it was made from, and the last one said again is answered as stored. */
  function server(lost: number[] = []) {
    const studio = createEditStudio(editOf(5));
    let version = 3;
    let held = studio.getState().doc;
    let calls = 0;
    const save = vi.fn(async (_id: string, from: number, doc: VideoEditDoc) => {
      calls += 1;
      const again = from === version - 1 && JSON.stringify(doc) === JSON.stringify(held);
      if (from !== version && !again) return refused(409);
      if (!again) {
        version += 1;
        held = doc;
      }
      return lost.includes(calls) ? refused(0) : saved(version);
    });
    const saves = createEditSaves({ api: { save, read: vi.fn() } as unknown as EditApi, studio, id: 'e1', docVersion: 3 });
    return { studio, saves, save, holds: () => held.name, name: (title: string) => studio.change((doc) => renameEdit(doc, title)) };
  }

  it.each([
    ['one more change', (edit: ReturnType<typeof server>) => void edit.name('B'), 'B'],
    ['going back', (edit: ReturnType<typeof server>) => edit.studio.undo(), 'Rooftop chase'],
    ['nothing more', () => {}, 'A'],
  ])('knows a save of its own whose answer was lost, after %s: it is nobody else’s', async (_, next, name) => {
    const edit = server([1]);
    edit.name('A');
    await vi.advanceTimersByTimeAsync(1300);
    expect(edit.saves.getState()).toBe('retrying');
    next(edit);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(edit.saves.getState()).toBe('saved');
    expect(edit.holds()).toBe(name);
  });

  it('knows them also where one after the other was lost, and where the page goes in the middle of it', async () => {
    const edit = server([1, 2, 3]);
    for (const title of ['A', 'B', 'C', 'D']) {
      edit.name(title);
      await vi.advanceTimersByTimeAsync(2_500);
      expect(edit.saves.getState(), title).not.toBe('conflict');
    }
    await vi.advanceTimersByTimeAsync(60_000);
    expect([edit.saves.getState(), edit.holds()]).toEqual(['saved', 'D']);

    const leaving = server([1]);
    leaving.name('A');
    await vi.advanceTimersByTimeAsync(1300);
    leaving.name('B');
    await expect(leaving.saves.flush(true)).resolves.toBe(true);
    expect(leaving.holds()).toBe('B');
  });

  it('says that all is stored once the creator went back to what is stored, also after a save that did not go through', async () => {
    const { studio, name, saves } = open([refused(503)]);
    name('A');
    await vi.advanceTimersByTimeAsync(1300);
    expect(saves.getState()).toBe('retrying');
    // It may have been stored all the same, so what is on the screen is sent once more before that is said.
    studio.undo();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(saves.getState()).toBe('saved');
  });

  it('says of a flush whether the server holds what is on the screen: also what changed while a save was under way', async () => {
    let land: (answer: EditApiAnswer<never>) => void = () => {};
    const { name, sent, saves } = open([new Promise((resolve) => { land = resolve; }), saved(5)]);
    name('A');
    await vi.advanceTimersByTimeAsync(1300);
    name('B');
    const whole = saves.flush();
    land(saved(4));
    await expect(whole).resolves.toBe(true);
    expect(sent()).toEqual([[3, 'A'], [4, 'B']]);

    for (const status of [0, 401, 409, 413, 422]) {
      const held = open([refused(status), refused(status)]);
      held.name('A');
      await expect(held.saves.flush(), String(status)).resolves.toBe(false);
    }
  });

  it('says which it is where the server will not take it: too large, or refused for another reason', async () => {
    for (const [status, state] of [[413, 'too_large'], [422, 'refused'], [400, 'refused'], [404, 'gone'], [401, 'signed_out']] as const) {
      const { name, saves } = open([refused(status)]);
      name('A');
      await vi.advanceTimersByTimeAsync(1300);
      expect(saves.getState()).toBe(state);
      expect(editIsHeldBack(saves.getState())).toBe(state !== 'gone');
    }
  });

  it('tries a save that was refused again with the next change: it may be what was refused that is gone', async () => {
    const { studio, name, saves, sent } = open([refused(422), saved(4)]);
    name('A');
    await vi.advanceTimersByTimeAsync(1300);
    studio.undo();
    name('B');
    await vi.advanceTimersByTimeAsync(1300);
    expect(sent()).toEqual([[3, 'A'], [3, 'B']]);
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
    expect(save).toHaveBeenCalledExactlyOnceWith('e1', 3, expect.objectContaining({ name: 'A' }));
  });
});
