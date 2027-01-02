import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import { filmModels, type FilmAsk } from '@/lib/video-edit-filming';
import { removeItems, removeShots, renameEdit } from '@/lib/video-edit-ops';
import { openEditRoom, type LostFromEdit, type OpenRoom } from '@/lib/video-edit-room';

import { creationId, editOf } from './video-edit-test-support';

vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } }));

// What the page of an edit has to tell once it is left: changes the server never took. The one who was
// asked before leaving, and left, knows; anybody else is told, however long the next page took to come.
describe('an edit whose page is left with a change that is not stored', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const saved = (docVersion: number) => () => Response.json({ edit: { docVersion } });
  const lineIsCut = () => {
    throw new TypeError('Failed to fetch');
  };
  /** An open edit whose server answers each save with the next of `answers`, and with the last of them from then on. */
  function open(...answers: Array<() => Response>) {
    const lost: LostFromEdit[] = [];
    let sent = 0;
    vi.stubGlobal('fetch', vi.fn(async () => answers[Math.min(sent++, answers.length - 1)]()));
    const room = openEditRoom({
      edit: { id: creationId(9), docVersion: 3, doc: editOf(), createdAt: '', updatedAt: '' } as unknown as Parameters<typeof openEditRoom>[0]['edit'],
      session: { access_token: 'token', user: { id: 'creator' } },
      onLost: (what) => lost.push(what),
    });
    room.begin();
    room.studio.change((doc) => renameEdit(doc, 'Night run'));
    return { room, lost };
  }

  it('is told of it where the page went at once', async () => {
    const { room, lost } = open(lineIsCut);
    expect(room.saves.getState()).toBe('unsaved');
    await room.dispose();
    expect(lost).toEqual(['changes']);
  });

  it('is told of it where the save failed while the next page was still on its way', async () => {
    const { room, lost } = open(lineIsCut);
    // Left here, and nobody is asked: the save had not failed yet.
    await vi.advanceTimersByTimeAsync(1_300);
    expect(room.saves.getState()).toBe('retrying');
    await room.dispose();
    expect(lost).toEqual(['changes']);
  });

  it('is told nothing more once they were asked, and left all the same', async () => {
    const { room, lost } = open(lineIsCut);
    await vi.advanceTimersByTimeAsync(1_300);
    room.leaveUnsaved();
    await room.dispose();
    expect(lost).toEqual([]);
  });

  it('is told of a later one, where they were asked but the page stayed and what it held was stored', async () => {
    const { room, lost } = open(lineIsCut, saved(4), lineIsCut);
    await vi.advanceTimersByTimeAsync(1_300);
    expect(room.saves.getState()).toBe('retrying');
    room.leaveUnsaved();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(room.saves.getState()).toBe('saved');
    room.studio.change((doc) => renameEdit(doc, 'Night run, again'));
    await room.dispose();
    expect(lost).toEqual(['changes']);
  });

  it('is told of a later one, where the page stayed and nothing was stored in between', async () => {
    const { room, lost } = open(() => Response.json({ error: 'too large' }, { status: 413 }));
    await vi.advanceTimersByTimeAsync(1_300);
    expect(room.saves.getState()).toBe('too_large');
    room.leaveUnsaved();
    room.studio.change((doc) => renameEdit(doc, 'Night run, again'));
    await room.dispose();
    expect(lost).toEqual(['changes']);
  });

  it('is told nothing where it was stored after all', async () => {
    const { room, lost } = open(lineIsCut, saved(4));
    await vi.advanceTimersByTimeAsync(1_300);
    await room.dispose();
    expect(lost).toEqual([]);
  });
});

// A shot and a sound are paid for as they are sent. Where the edit that took one in was not stored, it is in
// the library alone, and the question before leaving spoke of changes: nobody was told where it is.
describe('a shot or a sound that was paid for, in an edit that was not stored', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    window.sessionStorage.clear();
  });

  const catalog = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 });
  const [model] = filmModels(catalog.models, 'next');
  const filmAsk: FilmAsk = { kind: 'next', model, revision: catalog.revision, words: 'They leap.', seconds: 6, quality: model.quality, aspect: '16:9', fromPicture: false };
  const CUT = 'cut';

  /** An edit of one shot, whose saves go as `line` says, and whose paid start is answered when `answer` is called. */
  function open() {
    const lost: LostFromEdit[] = [];
    const line = { save: CUT as typeof CUT | 'up' | 'hangs', made: 'processing' };
    let version = 3;
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    const starts = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async (address: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        if (line.save === 'hangs') return new Promise<Response>(() => {});
        if (line.save === CUT) throw new TypeError('Failed to fetch');
        version += 1;
        return Response.json({ edit: { docVersion: version } });
      }
      if (init?.method === 'POST' && (address === '/api/generations' || address === '/api/edits/sounds')) {
        starts(address);
        await answered;
        return Response.json({ success: true, generationId: creationId(70), predictionId: creationId(70), catalogRevision: catalog.revision, modelId: model.id, cost: 12, remainingCredits: 40 });
      }
      if (address.startsWith('/api/generations?')) {
        return Response.json({ generations: [{ id: creationId(70), category: 'video', status: line.made, prompt: 'They leap.' }], pagination: { nextCursor: null } });
      }
      return Response.json({}, { status: 404 });
    }));
    const room = openEditRoom({
      edit: { id: creationId(9), docVersion: version, doc: editOf(5), createdAt: '', updatedAt: '' } as unknown as Parameters<typeof openEditRoom>[0]['edit'],
      session: { access_token: 'token', user: { id: 'creator' } },
      onLost: (what) => lost.push(what),
    });
    room.begin();
    return { room, lost, line, starts, answer };
  }
  const pay = {
    shot: (room: OpenRoom) => room.filming.film({ kind: 'next', shotId: room.studio.getState().doc.shots[0]!.id, nextId: null }, filmAsk, (run) => run),
    sound: (room: OpenRoom) => room.making.make({ time: 1 }, { kind: 'effect', words: 'A heavy door slams' }, 3),
  };
  /** A change that is held back: the editor asks before it is left now. */
  const holdBack = async (room: OpenRoom) => {
    room.studio.change((doc) => renameEdit(doc, 'Night run'));
    await vi.advanceTimersByTimeAsync(1_300);
    expect(room.saves.getState()).toBe('retrying');
  };

  describe.each(['shot', 'sound'] as const)('a %s', (kind) => {
    it('is told of to somebody who was asked, and left while it was being sent', async () => {
      const { room, lost, starts, answer } = open();
      const paid = pay[kind](room);
      await vi.waitFor(() => expect(starts).toHaveBeenCalledOnce());
      await holdBack(room);
      room.leaveUnsaved();
      const over = room.dispose();
      answer();
      await expect(paid).resolves.toBe(true);
      await over;
      expect(lost).toEqual([kind]);
    });

    it('is told of where it came while the question was up', async () => {
      const { room, lost, starts, answer } = open();
      const paid = pay[kind](room);
      await vi.waitFor(() => expect(starts).toHaveBeenCalledOnce());
      await holdBack(room);
      answer();
      await expect(paid).resolves.toBe(true);
      room.leaveUnsaved();
      await room.dispose();
      expect(lost).toEqual([kind]);
    });

    it('is told of after the changes to somebody who was asked nothing', async () => {
      const { room, lost, answer } = open();
      answer();
      await expect(pay[kind](room)).resolves.toBe(true);
      await room.dispose();
      expect(lost).toEqual(['changes', kind]);
    });

    it('is told of where the edit was opened anew without it, before its save had an answer', async () => {
      const { room, lost, line, answer } = open();
      line.save = 'hangs';
      answer();
      await expect(pay[kind](room)).resolves.toBe(true);
      const over = room.dispose();
      room.letGo();
      await vi.advanceTimersByTimeAsync(120_000);
      await over;
      expect(lost).toEqual([kind]);
    });

    it('is not told of where it was stored, and only what came after it was not', async () => {
      const { room, lost, line, answer } = open();
      line.save = 'up';
      answer();
      await expect(pay[kind](room)).resolves.toBe(true);
      await vi.waitFor(() => expect(room.saves.getState()).toBe('saved'));
      line.save = CUT;
      await holdBack(room);
      room.leaveUnsaved();
      await room.dispose();
      expect(lost).toEqual([]);
    });

    it('is not told of where it was seen to fail: its credits are back, and it is in no library', async () => {
      const { room, lost, line, answer } = open();
      answer();
      await expect(pay[kind](room)).resolves.toBe(true);
      await vi.waitFor(() => expect(room.sources.listed(creationId(70))?.state).toBe('filming'));
      line.made = 'failed';
      await vi.advanceTimersByTimeAsync(30_000);
      expect(room.sources.listed(creationId(70))?.state).toBe('failed');
      room.leaveUnsaved();
      await room.dispose();
      expect(lost).toEqual([]);
    });

    it('is not told of where it was taken out again', async () => {
      const { room, lost, answer } = open();
      answer();
      await expect(pay[kind](room)).resolves.toBe(true);
      const { doc } = room.studio.getState();
      room.studio.change((now) => (kind === 'shot' ? removeShots(now, [doc.shots[1]!.id]) : removeItems(now, [doc.sounds[0]!.id])));
      await holdBack(room);
      room.leaveUnsaved();
      await room.dispose();
      expect(lost).toEqual([]);
    });
  });
});
