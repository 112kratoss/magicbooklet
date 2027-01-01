// @vitest-environment node
import { stat } from 'node:fs/promises';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { MediaEditInputError, withOwnedStoredMedia } from '@/lib/media-edit';
import { StagingCapacityError } from '@/lib/staging-workspace';
import { VIDEO_EDIT_FILM_LIMITS, readVideoEditFilm, requestVideoEditFilm, wakeFilmRun, wakeFilmRunAfter } from '@/lib/video-edit-film-request-service';
import { FilmFileMissing, FilmStorageAway, type FilmCreations, type FilmCreationState } from '@/lib/video-edit-film-sources';
import { openFilmFiles } from '@/lib/video-edit-film-storage';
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

/** The creations of a film as the library has them: all there, unless a test says otherwise of one. */
const creationsThere = ({ states = {}, rate = 30 }: { states?: Record<string, FilmCreationState>; rate?: number | 'away' } = {}) => vi.fn(async (): Promise<FilmCreations> => ({
  stateOf: (id) => states[id] ?? 'ready',
  fileOf: () => ({ link: 'x', userId: USER, kind: 'video' }),
  measure: async () => ({ seconds: 5, bytes: 9, points: 1, notShownHere: null }),
  picturesASecondOf: async () => { if (rate === 'away') throw new FilmStorageAway('away'); return rate; },
}));

function asking({ doc = editOf(5, 6) as VideoEditDoc, answers = [{ status: 'requested', request: row() }] as unknown[], missing = false, creations = creationsThere(), asked = null as Record<string, unknown> | null } = {}) {
  let version = 3;
  const user = fakeSupabase({ tables: { video_edits: () => ({ data: missing ? [] : [{ id: EDIT, title: 'x', doc_version: (version += 1), summary: { shots: 2, seconds: 11, cover: null }, ...TIMES, doc }] }) } });
  const removed: string[][] = [];
  const service = fakeSupabase({ tables: { video_edit_film_requests: () => ({ data: asked ? [asked] : [] }) }, rpc: { read_video_edit_film: () => ({ data: { status: 'read', request: asked } }), request_video_edit_film: () => { const next = answers.shift(); return next === 'fails' ? { error: { message: 'boom' } } : { data: next }; } } });
  const ask = (over: Partial<Parameters<typeof requestVideoEditFilm>[0]> = {}) => requestVideoEditFilm({ supabase: user.client, serviceClient: Object.assign(service.client, { storage: { from: () => ({ remove: async (paths: string[]) => { removed.push(paths); return { error: null }; } }) } }) as never, userId: USER, editId: EDIT, env: {}, canWake: () => true, readCreations: creations as never, ...over });
  return { ask, service, user, creations, removed };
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

  it('is cut by what its first clip was filmed at where no page has said so yet', async () => {
    for (const [rate, fps] of [[24, 24], [23.976, 24], [59.94, 60], [0, 30], ['away', 30]] as const) {
      const a = asking({ creations: creationsThere({ rate }) });
      expect(await a.ask(), String(rate)).toMatchObject({ ok: true, size: { fps } });
      expect(a.service.rpcCalls[0]!.args.p_fps, String(rate)).toBe(fps);
    }
    // Said by whoever asks, or by the edit, the clip is not read for it.
    const told = asking({ creations: creationsThere({ rate: 24 }) });
    await told.ask({ fps: 60 });
    expect(told.service.rpcCalls[0]!.args.p_fps).toBe(60);
  });

  it('asks for no film of a clip that has no file now, and says which', async () => {
    const doc = editOf(5, 6);
    const last = doc.shots[1]!.source.id;
    for (const why of ['filming', 'storing', 'failed', 'gone', 'missing'] as const) {
      const a = asking({ doc: doc as VideoEditDoc, creations: creationsThere({ states: { [last]: why } }) });
      expect(await a.ask(), why).toEqual({ ok: false, kind: 'creation', generationId: last, why });
      expect(a.service.rpcCalls, why).toEqual([]);
    }
    const away = asking();
    away.creations.mockRejectedValue(new FilmStorageAway('away'));
    expect(await away.ask()).toMatchObject({ kind: 'service', failure: { status: 500 } });
  });

  it('answers a repeat with the film it asked for, whatever became of the edit since', async () => {
    const words = { ...editOf(5), texts: [{ id: 't', shotId: editOf(5).shots[0]!.id, at: 0, seconds: 1, words: 'New' }] } as unknown as VideoEditDoc;
    const a = asking({ doc: words, asked: row({ status: 'making', request_key: KEY }) });
    expect(await a.ask({ requestKey: KEY })).toMatchObject({ ok: true, replayed: true, request: { id: REQUEST, status: 'making' } });
    expect(a.user.tableCalls).toEqual([]);
    for (const other of [{ side: 720 as const }, { captions: false }, { fps: 24 as const }, { editId: REQUEST }]) expect(await a.ask({ requestKey: KEY, ...other })).toEqual({ ok: false, kind: 'keyReused' });
  });

  it('clears away what earlier films of the account left lying', async () => {
    const a = asking({ answers: [{ status: 'requested', request: row(), left: ['one.mp4', 'two.mp4'] }] });
    await a.ask();
    expect(a.removed).toEqual([['one.mp4', 'two.mp4']]);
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
    wakeFilmRunAfter({ requestId: REQUEST, runAfterResponse: (task) => behind.push(task), wake });
    await behind[2]!();
    // A refused one is sent again, and given up after the third.
    const waits: number[] = [];
    const refused = vi.fn(async () => { throw new Error('boom'); });
    await wakeFilmRun(REQUEST, refused, async (ms) => { waits.push(ms); });
    expect([refused.mock.calls.length, waits]).toEqual([3, [1_000, 4_000]]);
  });
});

describe('the files of a film', () => {
  const MB = 1024 * 1024;
  /** What is in the server's scratch space now, as it was brought and let go of. */
  let here: string[];
  let brought: string[];
  let sizes: Record<string, number>;
  let full: () => boolean;
  /** How many times Storage does not answer before it does. */
  let away: number;
  const GUEST = '00000000-0000-4000-9000-000000000009';
  beforeEach(() => {
    here = []; brought = []; sizes = {}; full = () => false; away = 0;
    vi.mocked(withOwnedStoredMedia).mockReset().mockImplementation((async ({ link, kind, userId }: { link: string; kind: string; userId: string }, work: (input: { path: string; leaseFd: number; bytes: number }) => Promise<unknown>) => {
      expect(userId).toBe(link === 'guests' ? GUEST : USER);
      if (away > 0) { away -= 1; throw new Error('The clip could not be linked for staging: 503'); }
      if (link === 'gone') throw new MediaEditInputError('unreadable', 'This clip is no longer in your files.');
      if (full()) throw new StagingCapacityError();
      here.push(link);
      brought.push(`${kind}:${link}`);
      try { return await work({ path: `/tmp/${link}`, leaseFd: 1, bytes: sizes[link] ?? MB }); } finally { here.splice(here.indexOf(link), 1); }
    }) as never);
  });
  const creation = (n: number): VideoEditSource => ({ kind: 'creation', id: creationId(n) }) as VideoEditSource;
  const open = async (rows: Array<{ n: number; url?: string | null; status?: string; category?: string; owner?: string; removed?: string }>) => {
    const doc = { ...editOf(5), shots: rows.map(({ n }) => ({ ...editOf(5).shots[0]!, id: `s${n}`, source: creation(n) })) } as VideoEditDoc;
    const db = fakeSupabase({ tables: { profiles: () => ({ data: [{ id: GUEST }] }), generations: () => ({ data: rows.map(({ n, url = `clip-${n}`, status = 'succeeded', category = 'video', owner = USER, removed = null }) => ({ id: creationId(n), user_id: owner, output_url: url, status, category, moderation_removed_at: removed })) }) } });
    const waits: number[] = [];
    return { db, waits, files: await openFilmFiles({ serviceClient: db.client, userId: USER, doc, pause: async (ms) => { waits.push(ms); } }) };
  };

  it('are the account’s own creations and no one else’s, each brought once for as long as it is held', async () => {
    const { db, files } = await open([{ n: 1 }, { n: 2, category: 'image' }]);
    // The account's, and those it made as a guest before it was one.
    expect(db.tableCalls.at(-1)!.filters).toEqual([['user_id', [USER, GUEST]], ['id', [creationId(1), creationId(2)]]]);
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
    const { files } = await open([{ n: 1, url: 'gone' }, { n: 2, url: null }, { n: 3, status: 'failed' }, { n: 4, removed: '2026-12-30T00:00:00Z' }]);
    // One an operator removed is not shown to anybody, and no film brings it back.
    for (const n of [1, 2, 3, 4, 9]) await expect(files.hold(creation(n)), String(n)).rejects.toMatchObject({ name: 'FilmFileMissing', generationId: creationId(n) });
    await expect(files.hold({ kind: 'file', id: creationId(5) } as VideoEditSource)).rejects.toBeInstanceOf(FilmFileMissing);
    await files.close();
  });

  it('are brought from the folder of the guest the creator was, and again where Storage did not answer', async () => {
    const { files, waits } = await open([{ n: 1, url: 'guests', owner: GUEST }, { n: 2 }]);
    (await files.hold(creation(1))).letGo();
    away = 2;
    (await files.hold(creation(2))).letGo();
    expect([brought, waits]).toEqual([['video:guests', 'video:clip-2'], [1_000, 4_000]]);
    await files.close();
    // And where it stays away, that is no word about the clip.
    const gone = await open([{ n: 3 }]);
    away = 3;
    await expect(gone.files.hold(creation(3))).rejects.toBeInstanceOf(FilmStorageAway);
    await gone.files.close();
  });

  it('are let go of by a film that ends while one is still on its way', async () => {
    const { files } = await open([{ n: 1 }, { n: 2 }]);
    let arrive!: () => void;
    const late = new Promise<void>((resolve) => { arrive = resolve; });
    const ofStorage = vi.mocked(withOwnedStoredMedia).getMockImplementation()!;
    vi.mocked(withOwnedStoredMedia).mockImplementation((async (...given: Parameters<typeof ofStorage>) => { await late; return ofStorage(...given); }) as never);
    files.coming!(creation(1));
    await vi.waitFor(() => expect(withOwnedStoredMedia).toHaveBeenCalledOnce());
    const closing = files.close();
    arrive();
    await closing;
    expect([brought, here]).toEqual([['video:clip-1'], []]);
    // And nothing is brought for a film that is over.
    await expect(files.hold(creation(2))).rejects.toThrow('over');
    expect(here).toEqual([]);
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
