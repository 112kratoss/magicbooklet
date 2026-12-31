// @vitest-environment node
import { stat } from 'node:fs/promises';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { MediaEditInputError, withOwnedStoredMedia } from '@/lib/media-edit';
import { StagingCapacityError } from '@/lib/staging-workspace';
import { VIDEO_EDIT_FILM_LIMITS, readVideoEditFilm, requestVideoEditFilm, wakeFilmRunAfter } from '@/lib/video-edit-film-request-service';
import { FilmFileMissing, openFilmFiles } from '@/lib/video-edit-film-storage';
import { stockSource, type VideoEditDoc, type VideoEditSource } from '@/lib/video-edit-doc';

import { fakeLayoutSupabase as fakeSupabase } from './fixtures/layout-fake-supabase';
import { creationId, editOf } from './video-edit-test-support';

vi.mock('@/lib/backend-logger', () => ({ logBackendError: vi.fn(), logBackendEvent: vi.fn(), logBackendInfo: vi.fn(), logBackendWarning: vi.fn() }));
vi.mock('@/lib/media-edit', async (original) => ({ ...(await original<object>()), withOwnedStoredMedia: vi.fn() }));

const USER = '00000000-0000-4000-9000-000000000001';
const EDIT = '00000000-0000-4000-9000-0000000000e1';
const REQUEST = '4d400000-0000-4000-8000-000000000004';
const KEY = '5e500000-0000-4000-8000-000000000005';
const TIMES = { created_at: '2026-12-31T08:00:00+00:00', updated_at: '2026-12-31T09:00:00+00:00' };

const row = (over: Record<string, unknown> = {}) => ({ id: REQUEST, user_id: USER, edit_id: EDIT, doc_version: 4, side: 1080, fps: 30, captions: true, status: 'waiting', pictures: null, pictures_done: 0, pieces: [], tries: 0, film_id: null, error_code: null, created_at: TIMES.created_at, waiting_since: TIMES.created_at, ...over });

function asking({ doc = editOf(5, 6) as VideoEditDoc, answers = [{ status: 'requested', request: row() }] as unknown[], missing = false } = {}) {
  let version = 3;
  const user = fakeSupabase({ tables: { video_edits: () => ({ data: missing ? [] : [{ id: EDIT, title: 'x', doc_version: (version += 1), summary: { shots: 2, seconds: 11, cover: null }, ...TIMES, doc }] }) } });
  const service = fakeSupabase({ rpc: { request_video_edit_film: () => { const next = answers.shift(); return next === 'fails' ? { error: { message: 'boom' } } : { data: next }; } } });
  const ask = (over: Partial<Parameters<typeof requestVideoEditFilm>[0]> = {}) => requestVideoEditFilm({ supabase: user.client, serviceClient: service.client, userId: USER, editId: EDIT, env: {}, canWake: () => true, ...over });
  return { ask, service, user };
}

describe('asking for a film', () => {
  it('asks for the edit as it stands, at the size and rate it was asked for or the editor’s own', async () => {
    const a = asking();
    const asked = await a.ask({ requestKey: KEY });
    expect(asked).toMatchObject({ ok: true, replayed: false, request: { id: REQUEST, editId: EDIT, status: 'waiting', picturesDone: 0 }, size: { width: 1920, height: 1080, fps: 30 } });
    expect(a.service.rpcCalls).toEqual([{ name: 'request_video_edit_film', args: { p_user_id: USER, p_edit_id: EDIT, p_request_key: KEY, p_doc_version: 4, p_side: 1080, p_fps: 30, p_captions: true, p_per_day: VIDEO_EDIT_FILM_LIMITS.perDay, p_keep: VIDEO_EDIT_FILM_LIMITS.kept } }]);
    const cut = asking({ doc: { ...editOf(5), rate: 24 } as VideoEditDoc });
    await cut.ask({ side: 720, captions: false });
    expect(cut.service.rpcCalls[0]!.args).toMatchObject({ p_side: 720, p_fps: 24, p_captions: false });
    // A key of its own where none was given: two asks are two.
    expect(cut.service.rpcCalls[0]!.args.p_request_key).toMatch(/^[0-9a-f-]{36}$/u);
  });

  it('refuses by name what only the editor can make, before anything is asked for', async () => {
    const doc = editOf(5, 6);
    const a = asking({ doc: { ...doc, shots: [{ ...doc.shots[0]!, source: { ...doc.shots[0]!.source, back: true } }] } as VideoEditDoc });
    expect(await a.ask()).toEqual({ ok: false, kind: 'refused', why: ['backwards'], docVersion: 4 });
    expect(await a.ask({ env: { EDIT_SERVER_FILMS_DISABLED: 'true' } })).toEqual({ ok: false, kind: 'off' });
    // A server that cannot wake a run would leave the film waiting for nobody.
    expect(await a.ask({ canWake: () => false })).toEqual({ ok: false, kind: 'off' });
    expect(a.service.rpcCalls).toEqual([]);
  });

  it('reads the edit once more where a save came between, and no more than that', async () => {
    const once = asking({ answers: [{ status: 'version_moved', doc_version: 5 }, { status: 'requested', request: row({ doc_version: 5 }) }] });
    expect(await once.ask()).toMatchObject({ ok: true, request: { docVersion: 5 } });
    expect(once.service.rpcCalls.map(({ args }) => args.p_doc_version)).toEqual([4, 5]);
    const twice = asking({ answers: [{ status: 'version_moved' }, { status: 'version_moved' }] });
    expect(await twice.ask()).toEqual({ ok: false, kind: 'moving' });
  });

  it('gives each of the database’s answers its own name', async () => {
    expect(await asking({ answers: [{ status: 'requested', request: row(), replayed: true }] }).ask()).toMatchObject({ ok: true, replayed: true });
    expect(await asking({ answers: [{ status: 'busy', request: row({ status: 'making' }) }] }).ask()).toMatchObject({ kind: 'busy', request: { status: 'making' } });
    expect(await asking({ answers: [{ status: 'key_reused' }] }).ask()).toEqual({ ok: false, kind: 'keyReused' });
    expect(await asking({ answers: [{ status: 'limit', limit: 20 }] }).ask()).toEqual({ ok: false, kind: 'limit', limit: 20 });
    for (const a of [asking({ missing: true }), asking({ answers: [{ status: 'not_found' }] })]) expect(await a.ask()).toMatchObject({ kind: 'service', failure: { status: 404 } });
    for (const odd of ['fails', { status: 'surprise' }, null]) expect(await asking({ answers: [odd] }).ask()).toMatchObject({ kind: 'service', failure: { status: 500 } });
  });
});

describe('reading and waking a film', () => {
  it('reads the account’s own, and clears away what a run that was gone left', async () => {
    const removed: string[][] = [];
    const reading = (data: unknown, error: unknown = null) => Object.assign(fakeSupabase({ rpc: { read_video_edit_film: () => ({ data, error }) } }).client, { storage: { from: () => ({ remove: async (paths: string[]) => { removed.push(paths); return { error: null }; } }) } });
    const read = (client: ReturnType<typeof reading>) => readVideoEditFilm({ serviceClient: client as never, userId: USER, requestId: REQUEST });
    expect(await read(reading({ status: 'read', request: row({ status: 'making', pieces: ['a'], pictures: 100, pictures_done: 40 }) }))).toMatchObject({ ok: true, request: { status: 'making', pictures: 100, picturesDone: 40 } });
    expect(removed).toEqual([]);
    expect(await read(reading({ status: 'read', request: row({ status: 'failed', error_code: 'maker_gone', pieces: ['a', 'b'] }) }))).toMatchObject({ ok: true, request: { errorCode: 'maker_gone' } });
    expect(removed).toEqual([['a', 'b']]);
    expect(await read(reading({ status: 'not_found' }))).toEqual({ ok: false, status: 404 });
    expect(await read(reading(null, { message: 'boom' }))).toEqual({ ok: false, status: 500 });
  });

  it('wakes behind the answer, or at once for one who waits, and a wake that fails is only logged', async () => {
    const behind: Array<() => Promise<unknown>> = [];
    const wake = vi.fn(async () => 'started' as never);
    wakeFilmRunAfter({ requestId: REQUEST, runAfterResponse: (task) => behind.push(task), wake });
    expect(wake).not.toHaveBeenCalled();
    await behind[0]!();
    expect(wake).toHaveBeenCalledExactlyOnceWith(REQUEST);
    wakeFilmRunAfter({ requestId: REQUEST, runAfterResponse: (task) => behind.push(task), atOnce: true, wake });
    expect(wake).toHaveBeenCalledTimes(2);
    await behind[1]!();
    expect(wake).toHaveBeenCalledTimes(2);
    wakeFilmRunAfter({ requestId: REQUEST, runAfterResponse: (task) => behind.push(task), wake: async () => { throw new Error('boom'); } });
    await expect(behind[2]!()).resolves.toBeUndefined();
  });
});

describe('the files of a film', () => {
  const MB = 1024 * 1024;
  /** What is in the server's scratch space now, as it was brought and let go of. */
  let here: string[];
  let brought: string[];
  let sizes: Record<string, number>;
  let full: () => boolean;
  beforeEach(() => {
    here = []; brought = []; sizes = {}; full = () => false;
    vi.mocked(withOwnedStoredMedia).mockReset().mockImplementation((async ({ link, kind, userId }: { link: string; kind: string; userId: string }, work: (input: { path: string; leaseFd: number; bytes: number }) => Promise<unknown>) => {
      expect(userId).toBe(USER);
      if (link === 'gone') throw new MediaEditInputError('unreadable', 'This clip is no longer in your files.');
      if (full()) throw new StagingCapacityError();
      here.push(link);
      brought.push(`${kind}:${link}`);
      try { return await work({ path: `/tmp/${link}`, leaseFd: 1, bytes: sizes[link] ?? MB }); } finally { here.splice(here.indexOf(link), 1); }
    }) as never);
  });
  const creation = (n: number): VideoEditSource => ({ kind: 'creation', id: creationId(n) }) as VideoEditSource;
  const open = async (rows: Array<{ n: number; url?: string | null; status?: string; category?: string }>) => {
    const doc = { ...editOf(5), shots: rows.map(({ n }) => ({ ...editOf(5).shots[0]!, id: `s${n}`, source: creation(n) })) } as VideoEditDoc;
    const db = fakeSupabase({ tables: { generations: () => ({ data: rows.map(({ n, url = `clip-${n}`, status = 'succeeded', category = 'video' }) => ({ id: creationId(n), output_url: url, status, category })) }) } });
    return { db, files: await openFilmFiles({ serviceClient: db.client, userId: USER, doc }) };
  };

  it('are the account’s own creations and no one else’s, each brought once for as long as it is held', async () => {
    const { db, files } = await open([{ n: 1 }, { n: 2, category: 'image' }]);
    expect(db.tableCalls[0]!.filters).toEqual([['user_id', USER], ['id', [creationId(1), creationId(2)]]]);
    const [one, same] = await Promise.all([files.hold(creation(1)), files.hold(creation(1))]);
    expect(one.path).toBe(same.path);
    await files.hold(creation(2));
    expect(brought).toEqual(['video:clip-1', 'image:clip-2']);
    // Held by one still: it stays, whoever else let go, and however often.
    one.letGo(); one.letGo();
    await files.clear();
    expect(here).toEqual(['clip-1', 'clip-2']);
    same.letGo();
    await files.clear();
    expect(here).toEqual(['clip-2']);
    await files.close();
    expect(here).toEqual([]);
  });

  it('go when others come, the one not asked for the longest first, and all of them where the disk is full', async () => {
    const { files } = await open([1, 2, 3, 4].map((n) => ({ n })));
    sizes = { 'clip-1': 70 * MB, 'clip-2': 70 * MB };
    for (const n of [1, 2]) (await files.hold(creation(n))).letGo();
    expect(here).toEqual(['clip-1', 'clip-2']);
    const three = await files.hold(creation(3));
    expect(here).toEqual(['clip-2', 'clip-3']);
    // No room at all until the one that lies here unused has gone.
    full = () => here.includes('clip-2');
    await files.hold(creation(4));
    expect(here).toEqual(['clip-3', 'clip-4']);
    // And where even that is not enough, it is said.
    full = () => true;
    three.letGo();
    await expect(files.hold(creation(2))).rejects.toBeInstanceOf(StagingCapacityError);
    await files.close();
  });

  it('are refused where one is missing, unfinished or only on its creator’s computer', async () => {
    const { files } = await open([{ n: 1, url: 'gone' }, { n: 2, url: null }, { n: 3, status: 'failed' }]);
    for (const n of [1, 2, 3, 9]) await expect(files.hold(creation(n)), String(n)).rejects.toMatchObject({ name: 'FilmFileMissing', generationId: creationId(n) });
    await expect(files.hold({ kind: 'file', id: creationId(5) } as VideoEditSource)).rejects.toBeInstanceOf(FilmFileMissing);
    await files.close();
  });

  it('are made here for the editor’s own sounds, which are nobody’s creation', async () => {
    const { files } = await open([{ n: 1 }]);
    const sound = await files.hold(stockSource('whoosh'));
    expect((await stat(sound.path)).size).toBeGreaterThan(10_000);
    expect(await files.secondsOf(stockSource('whoosh'))).toBeGreaterThan(0);
    expect(brought).toEqual([]);
    sound.letGo();
    await files.close();
    await expect(stat(sound.path)).rejects.toThrow();
  });
});
