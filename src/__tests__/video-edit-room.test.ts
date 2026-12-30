import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renameEdit } from '@/lib/video-edit-ops';
import { openEditRoom, type LostFromEdit } from '@/lib/video-edit-room';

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
