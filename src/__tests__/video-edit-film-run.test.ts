// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendRateLimitError } from '@/lib/backend-rate-limit';
import { routeIdentityPolicy } from '@/lib/route-identity-policy';
import { FilmStopped, type joinFilm, type makeFilmPiece } from '@/lib/video-edit-film-make';
import { getVideoEditFilmRouteResponse } from '@/lib/video-edit-film-route-adapter-service';
import { FILM_RUN_ENDS_MS, VIDEO_EDIT_FILM_DAY_LIMIT, runVideoEditFilm } from '@/lib/video-edit-film-run-service';
import { videoEditFilmId } from '@/lib/video-edit-film-service';
import { FilmFileMissing, FilmStorageAway } from '@/lib/video-edit-film-sources';
import type { StoredFilmFiles } from '@/lib/video-edit-film-storage';
import { FilmRefusedByFiles } from '@/lib/video-edit-film-files';
import { StagingCapacityError } from '@/lib/staging-workspace';
import type { VideoEditDoc } from '@/lib/video-edit-doc';

import { fakeLayoutSupabase as fakeSupabase } from './fixtures/layout-fake-supabase';
import { editOf } from './video-edit-test-support';

vi.mock('@/lib/backend-logger', () => ({ logBackendError: vi.fn(), logBackendEvent: vi.fn(), logBackendInfo: vi.fn(), logBackendWarning: vi.fn() }));

const USER = '00000000-0000-4000-9000-000000000001';
const EDIT = '00000000-0000-4000-9000-0000000000e1';
const REQUEST = '4d400000-0000-4000-8000-000000000004';
const FILM = '7a700000-0000-4000-8000-000000000007';
const FRAMES = 330;

type Row = Record<string, unknown> & { status: string; pieces: string[]; pictures_done: number; pictures: number | null; tries: number; claim_token: string | null };

/** The queue as the database keeps it, for one request; what lies in Storage; and a clock moved by the work. */
function server({ doc = editOf(5, 6) as VideoEditDoc, msAPicture = 100, request = {}, room = true, dayUsed = false, stage, save, fails = {}, lost = {}, library = [] }: {
  doc?: VideoEditDoc; msAPicture?: number; request?: Partial<Row>; room?: boolean; dayUsed?: boolean;
  stage?: unknown; save?: unknown;
  /** How many calls of a name fail before they are heard, and how many are heard and lose their answer. */
  fails?: Record<string, number>; lost?: Record<string, number>;
  /** The creations there are by id. */
  library?: string[];
} = {}) {
  const row: Row = { id: REQUEST, user_id: USER, edit_id: EDIT, doc_version: 4, side: 1080, fps: 30, captions: true, doc, status: 'waiting', pictures: null, pictures_done: 0, pieces: [], tries: 0, claim_token: null, film_id: null, error_code: null, ...request };
  const stored = new Map<string, number>();
  let clock = 0;
  const [failing, losing] = [{ ...fails }, { ...lost }];
  const next = (counts: Record<string, number>, name: string) => (counts[name] ?? 0) > 0 && (counts[name] -= 1) >= 0;
  const BROKEN = { error: { message: 'connection reset' } };
  const answer = (name: string, act: (args: Record<string, unknown>) => unknown) => (args: Record<string, unknown>) => {
    if (next(failing, name)) return BROKEN;
    const data = act(args);
    return next(losing, name) ? BROKEN : { data };
  };
  const db = fakeSupabase({
    tables: {
      video_edit_film_requests: () => ({ data: [{ user_id: USER, status: row.status, pieces: [...row.pieces] }] }),
      generations: ({ filters }) => ({ data: library.filter((id) => filters.some(([, value]) => value === id)).map((id) => ({ id })) }),
    },
    rpc: {
      claim_video_edit_film: answer('claim', ({ p_claim_token: token, p_renew: renew }) => {
        if (row.status === 'done' || row.status === 'failed') return { status: 'over', request: { ...row, pieces: [...row.pieces] } };
        if ((row.status === 'making' || renew) && row.claim_token !== token) return { status: 'taken' };
        if (row.status === 'waiting' && !renew) row.tries += 1;
        Object.assign(row, { status: 'making', claim_token: token });
        return { status: 'claimed', request: { ...row, pieces: [...row.pieces] } };
      }),
      hand_on_video_edit_film: answer('hand_on', ({ p_claim_token: token, p_pictures_from: came, p_piece: piece, p_pictures_done: done, p_pictures: pictures }) => {
        if (row.pieces.includes(piece as string)) return { status: 'handed_on' };
        if (piece === null && row.status === 'waiting' && row.claim_token === null) return { status: 'handed_on' };
        if (row.status !== 'making' || row.claim_token !== token) return { status: 'not_claimed' };
        if (piece === null) { Object.assign(row, { status: 'waiting', claim_token: null }); return { status: 'handed_on' }; }
        expect(came).toBe(row.pictures_done);
        Object.assign(row, { status: 'waiting', claim_token: null, tries: 0, pieces: [...row.pieces, piece as string], pictures_done: done as number, pictures: pictures as number });
        return { status: 'handed_on' };
      }),
      finish_video_edit_film: answer('finish', ({ p_claim_token: token, p_film_id: film, p_error_code: why }) => {
        if (row.claim_token !== token) return { status: 'not_claimed' };
        Object.assign(row, { status: film ? 'done' : 'failed', film_id: film, error_code: why });
        return { status: 'finished' };
      }),
    },
  });
  const storage = {
    from: () => ({
      upload: async (to: string, blob: Blob) => { if (next(failing, 'upload')) return BROKEN; stored.set(to, blob.size); return { error: null }; },
      remove: async (paths: string[]) => { for (const one of paths) stored.delete(one); return { error: null }; },
    }),
  };
  const files = { hold: vi.fn(), secondsOf: vi.fn(), clear: vi.fn(async () => {}), close: vi.fn(async () => {}) } as unknown as StoredFilmFiles;
  const openFiles = vi.fn(async () => files);
  const size = { width: 1920, height: 1080, fps: 30, frames: FRAMES, seconds: 11, videoBits: 8e6, soundBits: 192e3, bytes: 11e6 };
  const makePiece = vi.fn<typeof makeFilmPiece>(async ({ from = 0, isTimeUp = () => false, mayGoOn }) => {
    let next = from;
    for (; next < FRAMES && !(next > from && isTimeUp()); next++) {
      const go = mayGoOn();
      if (go !== 'yes') throw new FilmStopped(go);
      clock += msAPicture;
    }
    return { size, piece: Buffer.alloc(100 + next - from), next };
  });
  const joined: number[] = [];
  const join = vi.fn<typeof joinFilm>(async ({ pieces }) => { for (const piece of pieces) await piece(); joined.push(pieces.length); clock += 5_000; return { size, film: Buffer.alloc(900) }; });
  const stageBytes = vi.fn(async () => (stage ?? { ok: true, uploadId: 'u', descriptor: { storagePath: `uploads/${USER}/film.mp4` } }) as never);
  const saveFilm = vi.fn(async () => (save ?? { ok: true, status: 201, body: { film: { id: FILM } } }) as never);
  const woken: string[] = [];
  const enforceRateLimit = vi.fn(async () => {
    if (dayUsed) throw new BackendRateLimitError({ allowed: false, limit: 40, remaining: 0, retryAfterSeconds: 42, resetAt: '2027-01-01T00:00:00Z' });
    return {} as never;
  });
  const hasRoom = vi.fn(async () => room);
  const readPiece = vi.fn(async (_: unknown, piece: string) => { expect(stored.has(piece)).toBe(true); if (next(failing, 'download')) throw new FilmStorageAway('away'); return new Uint8Array(1); });
  const waits: number[] = [];
  const run = (over: Partial<Parameters<typeof runVideoEditFilm>[0]> = {}) => {
    clock += 1_000_000;
    return runVideoEditFilm({
      serviceClient: Object.assign(db.client, { storage }) as never, requestId: REQUEST, env: {}, now: () => clock, pause: async (ms) => { waits.push(ms); clock += ms; },
      wake: async (id) => { woken.push(id); }, enforceRateLimit: enforceRateLimit as never, hasRoom, openFiles, makePiece, join, readPiece, stage: stageBytes, save: saveFilm, ...over,
    });
  };
  const told = (name: string) => db.rpcCalls.filter((call) => call.name === name).map(({ args }) => args);
  return { run, row, stored, waits, readPiece, woken, openFiles, files, makePiece, join, joined, stageBytes, saveFilm, enforceRateLimit, hasRoom, told, db };
}

describe('one run of a film', () => {
  it('makes a film there is time for whole, and keeps it as the page’s save does, by the request’s own id', async () => {
    const s = server();
    expect(await s.run()).toEqual({ outcome: 'made', filmId: FILM, pictures: FRAMES, bytes: 900 });
    expect(s.makePiece).toHaveBeenCalledOnce();
    expect(s.makePiece.mock.calls[0]![0]).toMatchObject({ from: 0, doc: s.row.doc, settings: { side: 1080, fps: 30, captions: true } });
    expect(s.joined).toEqual([1]);
    expect(s.stageBytes).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ userId: USER, kind: 'video', contentType: 'video/mp4' }));
    expect(s.saveFilm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ userId: USER, editId: EDIT, input: { storagePath: `uploads/${USER}/film.mp4`, seconds: 11, saveKey: REQUEST } }));
    expect(s.row).toMatchObject({ status: 'done', film_id: FILM });
    // Nothing was put by, nobody was woken, and its files were let go of.
    expect([s.stored.size, s.woken]).toEqual([0, []]);
    expect(s.files.close).toHaveBeenCalledOnce();
  });

  it('is made by one run after another where it is long: each goes on from the last piece, and the last lays them in order', async () => {
    // 330 pictures of 1.5 s: a run has time for 127 of them.
    const s = server({ msAPicture: 1_500 });
    expect(await s.run()).toEqual({ outcome: 'handed_on', picturesDone: 127, pictures: FRAMES });
    expect(s.row).toMatchObject({ status: 'waiting', pictures: FRAMES, pictures_done: 127, claim_token: null });
    expect([...s.stored.keys()]).toEqual(s.row.pieces);
    expect(s.row.pieces[0]).toMatch(new RegExp(`^${USER}/film_piece_${REQUEST}_0_[0-9a-f]{8}\\.mp4$`, 'u'));
    expect(await s.run()).toMatchObject({ outcome: 'handed_on', picturesDone: 254 });
    // The rest takes 114 s: too late in this run to join it here.
    expect(await s.run()).toMatchObject({ outcome: 'handed_on', picturesDone: FRAMES });
    expect(s.woken).toEqual([REQUEST, REQUEST, REQUEST]);
    expect(await s.run()).toMatchObject({ outcome: 'made', filmId: FILM });
    expect(s.makePiece.mock.calls.map(([{ from }]) => from)).toEqual([0, 127, 254]);
    expect(s.joined).toEqual([3]);
    // The day and the room were asked once, by the run that began it.
    expect([s.enforceRateLimit.mock.calls.length, s.hasRoom.mock.calls.length]).toEqual([1, 1]);
    expect(s.enforceRateLimit).toHaveBeenCalledWith(expect.anything(), { ...VIDEO_EDIT_FILM_DAY_LIMIT, key: 'site' });
    expect([s.row.status, s.stored.size, s.woken.length]).toEqual(['done', 0, 3]);
  });

  it('joins what is left of a film in the run that makes it, where there is time', async () => {
    const s = server({ request: { pieces: [`${USER}/one.mp4`], pictures: FRAMES, pictures_done: 200 } });
    s.stored.set(`${USER}/one.mp4`, 9);
    expect(await s.run()).toMatchObject({ outcome: 'made' });
    expect(s.makePiece.mock.calls[0]![0].from).toBe(200);
    expect(s.joined).toEqual([2]);
    expect(s.stored.size).toBe(0);
  });

  it('is not begun where the day’s films are made, there is no room, or the edit is not one for here', async () => {
    const card = editOf(5, 6);
    for (const [over, failure] of [
      [{ dayUsed: true }, 'day_used'],
      [{ room: false }, 'no_room'],
      [{ doc: { ...card, shots: [{ ...card.shots[0]!, source: { ...card.shots[0]!.source, back: true } }] } as VideoEditDoc }, 'not_made_here'],
    ] as const) {
      const s = server(over);
      expect(await s.run(), failure).toEqual({ outcome: 'failed', failure });
      expect(s.row, failure).toMatchObject({ status: 'failed', error_code: failure });
      expect(s.openFiles, failure).not.toHaveBeenCalled();
    }
    // A run in the place of one that died has the day's film already.
    const again = server({ dayUsed: true, request: { tries: 1 } });
    expect(await again.run()).toMatchObject({ outcome: 'made' });
  });

  it('says why there is none, and leaves nothing behind', async () => {
    const piece = `${USER}/one.mp4`;
    const cases: Array<[Parameters<typeof server>[0], (s: ReturnType<typeof server>) => void, string]> = [
      [{}, (s) => s.makePiece.mockRejectedValue(new Error('ffmpeg exited with code 1')), 'make_failed'],
      [{}, (s) => s.makePiece.mockRejectedValue(new FilmStopped('out_of_time')), 'too_long'],
      [{}, (s) => s.openFiles.mockRejectedValue(new FilmFileMissing(FILM, 'gone')), 'file_missing'],
      [{ stage: { ok: false, code: 'UPLOAD_BYTES_LIMIT' } }, () => {}, 'no_room'],
      [{ stage: { ok: false, code: 'UNSUPPORTED_MEDIA' } }, () => {}, 'store_failed'],
      [{ save: { ok: false, status: 404, body: { code: 'EDIT_NOT_FOUND', error: 'x' } } }, () => {}, 'edit_deleted'],
      [{}, (s) => s.makePiece.mockRejectedValue(new FilmRefusedByFiles('not_made_here', 'HDR')), 'not_made_here'],
      [{}, (s) => s.makePiece.mockRejectedValue(new FilmRefusedByFiles('too_heavy', 'four at 4K')), 'too_heavy'],
      [{ save: { ok: false, status: 409, body: { code: 'EDIT_FILM_INVALID', error: 'x' } } }, () => {}, 'store_failed'],
    ];
    for (const [over, break_, failure] of cases) {
      const s = server({ ...over, request: { pieces: [piece], pictures: FRAMES, pictures_done: 100 } });
      s.stored.set(piece, 9);
      break_(s);
      expect(await s.run(), failure).toEqual({ outcome: 'failed', failure });
      expect(s.row, failure).toMatchObject({ status: 'failed', error_code: failure });
      expect([s.stored.size, s.woken], failure).toEqual([0, []]);
    }
  });

  it('asks again where the database or the save did not answer, and makes nothing twice', async () => {
    const s = server({ fails: { claim: 2, finish: 2 } });
    s.saveFilm.mockResolvedValueOnce({ ok: false, status: 500, body: { code: 'EDIT_STORAGE_FAILED' } } as never);
    expect(await s.run()).toMatchObject({ outcome: 'made' });
    expect([s.saveFilm.mock.calls.length, s.makePiece.mock.calls.length]).toEqual([2, 1]);
  });

  it('keeps a piece whose hand-on was heard and whose answer was lost', async () => {
    const s = server({ msAPicture: 1_500, lost: { hand_on: 1 } });
    expect(await s.run()).toMatchObject({ outcome: 'handed_on', picturesDone: 127 });
    expect([...s.stored.keys()]).toEqual(s.row.pieces);
    expect(s.row.pieces).toHaveLength(1);
    // Never heard at all: the piece stays where it is, and the next run finds out.
    const deaf = server({ msAPicture: 1_500, lost: { hand_on: 4 } });
    expect(await deaf.run()).toEqual({ outcome: 'lost' });
    expect([...deaf.stored.keys()]).toEqual(deaf.row.pieces);
  });

  it('goes on past a Storage that does not answer for a moment, and gives the film back where it stays away', async () => {
    const s = server({ msAPicture: 1_500, fails: { upload: 2 } });
    expect(await s.run()).toMatchObject({ outcome: 'handed_on' });
    expect(s.makePiece).toHaveBeenCalledOnce();

    const away = server({ request: { pieces: [`${USER}/one.mp4`], pictures: FRAMES, pictures_done: 200 }, fails: { download: 4 } });
    away.stored.set(`${USER}/one.mp4`, 9);
    expect(await away.run()).toEqual({ outcome: 'given_back', failure: 'storage_away' });
    // Nothing that was made is lost, and the next run is woken after a while.
    expect(away.row).toMatchObject({ status: 'waiting', pieces: [`${USER}/one.mp4`], pictures_done: 200, tries: 1 });
    expect([away.stored.size, away.woken, away.waits.at(-1)]).toEqual([1, [REQUEST], 20_000]);
    expect(await away.run()).toMatchObject({ outcome: 'made' });

    // Three in a row, and it is said.
    const gone = server();
    gone.openFiles.mockRejectedValue(new FilmStorageAway('away'));
    expect([await gone.run(), await gone.run(), await gone.run()].map(({ outcome }) => outcome)).toEqual(['given_back', 'given_back', 'failed']);
    expect(gone.row).toMatchObject({ status: 'failed', error_code: 'storage_away' });
    expect(gone.enforceRateLimit).toHaveBeenCalledOnce();
  });

  it('tries a save again that still holds its own upload, and gives the film back before it loses it', async () => {
    const busy = { ok: false, status: 409, body: { code: 'EDIT_FILM_BEING_SAVED', error: 'x' } } as never;
    const s = server();
    s.saveFilm.mockResolvedValueOnce({ ok: false, status: 500, body: { code: 'EDIT_STORAGE_FAILED' } } as never).mockResolvedValueOnce(busy);
    expect(await s.run()).toMatchObject({ outcome: 'made' });
    expect(s.saveFilm).toHaveBeenCalledTimes(3);

    const held = server({ save: busy });
    held.stored.set(`${USER}/film.mp4`, 900);
    expect(await held.run()).toEqual({ outcome: 'given_back', failure: 'store_failed' });
    // The upload somebody holds goes, or it would keep its place in the account's own.
    expect(held.stored.size).toBe(0);
    const unstaged = server({ stage: { ok: false, code: 'UPLOAD_FAILED' } });
    expect(await unstaged.run()).toEqual({ outcome: 'given_back', failure: 'store_failed' });
  });

  it('gives the film back where there is no room on the disk for a moment, and calls it too heavy only where that stays so', async () => {
    const pieces = [`${USER}/one.mp4`];
    const s = server({ request: { pieces, pictures: FRAMES, pictures_done: 200 } });
    s.stored.set(pieces[0], 9);
    s.join.mockRejectedValueOnce(new StagingCapacityError('Staging admission is busy; retry later.'));
    expect(await s.run()).toEqual({ outcome: 'given_back', failure: 'too_heavy' });
    expect([s.row.status, s.stored.size, s.woken]).toEqual(['waiting', 1, [REQUEST]]);
    expect(await s.run()).toMatchObject({ outcome: 'made' });

    const full = server();
    full.makePiece.mockRejectedValue(new StagingCapacityError());
    expect([await full.run(), await full.run(), await full.run()].map(({ outcome }) => outcome)).toEqual(['given_back', 'given_back', 'failed']);
    expect(full.row.error_code).toBe('too_heavy');
  });

  it('wakes the next run also where the film was given back and the answer to that was lost', async () => {
    const s = server({ lost: { hand_on: 1 } });
    s.openFiles.mockRejectedValueOnce(new FilmStorageAway('away'));
    expect(await s.run()).toEqual({ outcome: 'given_back', failure: 'storage_away' });
    expect([s.row.status, s.woken]).toEqual(['waiting', [REQUEST]]);
  });

  it('finds the film of a run that kept it and died before it said so, and makes no other', async () => {
    const kept = videoEditFilmId(USER, REQUEST);
    const s = server({ library: [kept], request: { tries: 1, pieces: [`${USER}/one.mp4`], pictures: FRAMES, pictures_done: 200 } });
    s.stored.set(`${USER}/one.mp4`, 9);
    expect(await s.run()).toMatchObject({ outcome: 'made', filmId: kept });
    expect(s.row).toMatchObject({ status: 'done', film_id: kept });
    expect([s.openFiles.mock.calls.length, s.stageBytes.mock.calls.length, s.stored.size]).toEqual([0, 0, 0]);
  });

  it('begins no film that the day could not count, which the next run would take to be counted', async () => {
    const s = server();
    s.enforceRateLimit.mockRejectedValueOnce(new Error('connection reset'));
    expect(await s.run()).toMatchObject({ outcome: 'made' });
    expect(s.enforceRateLimit).toHaveBeenCalledTimes(2);
    const uncounted = server();
    uncounted.enforceRateLimit.mockRejectedValue(new Error('connection reset'));
    expect(await uncounted.run()).toEqual({ outcome: 'failed', failure: 'storage_away' });
    expect([uncounted.row.status, uncounted.makePiece.mock.calls.length]).toEqual(['failed', 0]);
  });

  it('clears everything where the edit was deleted while it was made, whoever finds out', async () => {
    const piece = `${USER}/one.mp4`;
    const s = server({ request: { pieces: [piece], pictures: FRAMES, pictures_done: 100 }, msAPicture: 1_500 });
    s.stored.set(piece, 9);
    s.makePiece.mockImplementationOnce(async () => {
      Object.assign(s.row, { status: 'failed', error_code: 'edit_deleted' });
      return { size: { frames: FRAMES } as never, piece: Buffer.alloc(9), next: 200 };
    });
    expect(await s.run()).toEqual({ outcome: 'lost' });
    expect([s.stored.size, s.row.error_code]).toEqual([0, 'edit_deleted']);
    // Between two runs: the one that was woken finds it over.
    s.stored.set(piece, 9);
    expect(await s.run()).toEqual({ outcome: 'over' });
    expect(s.stored.size).toBe(0);
  });

  it('leaves a film that is another run’s, over or gone, and one while this process makes another', async () => {
    const taken = server({ request: { status: 'making', claim_token: 'other' } });
    expect(await taken.run()).toEqual({ outcome: 'taken' });
    expect(await server({ request: { status: 'done' } }).run()).toEqual({ outcome: 'over' });
    const off = server();
    expect(await off.run({ env: { EDIT_SERVER_FILMS_DISABLED: '1' } })).toEqual({ outcome: 'off' });
    expect(off.db.rpcCalls).toEqual([]);

    let end!: () => void;
    const first = server();
    first.makePiece.mockImplementationOnce(() => new Promise((_, stop) => { end = () => stop(new FilmStopped('lost')); }));
    const making = first.run();
    await vi.waitFor(() => expect(first.makePiece).toHaveBeenCalled());
    const second = server();
    expect(await second.run()).toEqual({ outcome: 'busy' });
    expect(second.row.status).toBe('waiting');
    // One past the route's end is over, whatever became of it.
    expect(await second.run({ now: () => 1_000_000 + FILM_RUN_ENDS_MS })).toMatchObject({ outcome: 'made' });
    // And one that was turned away is woken for once this process is free.
    const third = server();
    const late = server();
    late.makePiece.mockImplementationOnce(() => new Promise((_, stop) => { end2 = () => stop(new FilmStopped('lost')); }));
    let end2!: () => void;
    const other = late.run({ now: () => 9_000_000 });
    await vi.waitFor(() => expect(late.makePiece).toHaveBeenCalled());
    expect(await third.run({ requestId: FILM, now: () => 9_000_000 })).toEqual({ outcome: 'busy' });
    end2();
    await other;
    expect(late.woken).toEqual([FILM]);
    end();
    expect(await making).toEqual({ outcome: 'lost' });
  });

  it('takes its own piece back where the request passed to another while it was stored', async () => {
    const s = server({ msAPicture: 1_500 });
    s.makePiece.mockImplementationOnce(async () => {
      s.row.claim_token = 'other';
      return { size: { frames: FRAMES } as never, piece: Buffer.alloc(9), next: 50 };
    });
    expect(await s.run()).toEqual({ outcome: 'lost' });
    expect([s.stored.size, s.row.pieces, s.woken]).toEqual([0, [], []]);
  });
});

describe('the claim of a run', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('is said again every 45 seconds, stops the run that has lost it, and never takes back a film handed on', async () => {
    const s = server();
    let go!: () => void;
    s.makePiece.mockImplementationOnce(async ({ mayGoOn }) => {
      await new Promise<void>((resolve) => { go = resolve; });
      expect(mayGoOn()).toBe('yes');
      return { size: { frames: FRAMES } as never, piece: Buffer.alloc(9), next: 50 };
    });
    const running = s.run();
    await vi.advanceTimersByTimeAsync(91_000);
    expect(s.told('claim_video_edit_film')).toHaveLength(3);
    expect(new Set(s.told('claim_video_edit_film').map((args) => args.p_claim_token)).size).toBe(1);
    go();
    expect(await running).toMatchObject({ outcome: 'handed_on', picturesDone: 50 });
    await vi.advanceTimersByTimeAsync(200_000);
    expect(s.told('claim_video_edit_film')).toHaveLength(3);
    expect(s.row.status).toBe('waiting');

    const lost = server();
    lost.makePiece.mockImplementationOnce(async ({ mayGoOn }) => {
      await new Promise<void>((resolve) => { go = resolve; });
      throw new FilmStopped(mayGoOn() as 'lost');
    });
    const losing = lost.run();
    await vi.advanceTimersByTimeAsync(10);
    lost.row.claim_token = 'other';
    await vi.advanceTimersByTimeAsync(46_000);
    go();
    expect(await losing).toEqual({ outcome: 'lost' });
    expect(lost.told('finish_video_edit_film')).toEqual([]);
  });

  it('is waited for before a film is handed on: one still on its way would take it back', async () => {
    const s = server();
    const order: string[] = [];
    let land!: () => void;
    const rpc = s.db.client.rpc.bind(s.db.client) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<unknown>;
    let claims = 0;
    (s.db.client as unknown as { rpc: typeof rpc }).rpc = (name, args) => {
      if (name === 'claim_video_edit_film' && (claims += 1) === 2) return new Promise((resolve) => { land = () => { order.push('beat landed'); resolve(rpc(name, args)); }; });
      if (name === 'hand_on_video_edit_film') order.push('handed on');
      return rpc(name, args);
    };
    let go!: () => void;
    s.makePiece.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => { go = resolve; });
      return { size: { frames: FRAMES } as never, piece: Buffer.alloc(9), next: 50 };
    });
    const running = s.run();
    await vi.advanceTimersByTimeAsync(46_000);
    go();
    await vi.advanceTimersByTimeAsync(100);
    expect(order).toEqual([]);
    land();
    expect(await running).toMatchObject({ outcome: 'handed_on' });
    expect(order).toEqual(['beat landed', 'handed on']);
    expect(s.row.status).toBe('waiting');
  });
});

describe('the route a run is woken by', () => {
  const url = (query: string) => new Request(`https://magicbooklet.test/api/cron/video-edit-film${query}`);

  it('is behind the cron’s bearer, takes the one request it is given, and has the five minutes a run counts on', async () => {
    expect(routeIdentityPolicy('/api/cron/video-edit-film')).toBe('service');
    const run = vi.fn(async () => ({ outcome: 'made' as const, filmId: FILM, pictures: 1, bytes: 1 }));
    const deps = { isAuthorizedCronRequest: () => true, createServiceClient: () => ({}) as never, runVideoEditFilm: run, logEvent: vi.fn() };
    expect((await getVideoEditFilmRouteResponse(url(`?request=${REQUEST}`), { ...deps, isAuthorizedCronRequest: () => false })).status).toBe(401);
    for (const bad of ['', '?request=all', '?request=']) expect((await getVideoEditFilmRouteResponse(url(bad), deps)).status, bad).toBe(400);
    expect(run).not.toHaveBeenCalled();
    const answer = await getVideoEditFilmRouteResponse(url(`?request=${REQUEST}`), deps);
    expect([answer.status, await answer.json()]).toEqual([200, { outcome: 'made' }]);
    expect(run).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ requestId: REQUEST }));
    expect(deps.logEvent).toHaveBeenCalledWith('info', 'video_edit_film_run', expect.objectContaining({ filmRequestId: REQUEST, outcome: 'made' }));
    run.mockRejectedValueOnce(new Error('boom'));
    expect((await getVideoEditFilmRouteResponse(url(`?request=${REQUEST}`), deps)).status).toBe(500);
    const route = await import('@/app/api/cron/video-edit-film/route');
    expect(route.maxDuration * 1000).toBe(FILM_RUN_ENDS_MS);
  });
});
