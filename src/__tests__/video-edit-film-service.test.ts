// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { EDITED_FILM_MODEL } from '@/lib/edited-film';
import { saveVideoEditFilm, videoEditFilmId } from '@/lib/video-edit-film-service';

// Save to Studio: a staged film becomes a creation once, whatever is lost on the way, and leaves nothing behind when it does not.

const uploads = vi.hoisted(() => ({ finalize: vi.fn(), clear: vi.fn(async () => true), complete: vi.fn(async () => ({ ok: true })), abort: vi.fn(async () => ({ ok: true })), consumed: vi.fn(async () => {}) }));
vi.mock('@/lib/backend-logger', () => ({ logBackendError: vi.fn(), logBackendWarning: vi.fn() }));
vi.mock('@/lib/upload-finalization', () => ({ finalizeUploadForConsumption: uploads.finalize, deleteReservedObjectAndConfirm: uploads.clear }));
vi.mock('@/lib/upload-byte-admission', async (original) => ({
  ...(await original<object>()), abortNullableUploadByteConsumption: uploads.abort, completeNullableUploadByteConsumption: uploads.complete,
}));
vi.mock('@/lib/media-upload-intents', () => ({ markMediaUploadIntentsConsumed: uploads.consumed }));

const USER = '00000000-0000-4000-9000-000000000001';
const EDIT = '00000000-0000-4000-9000-0000000000e1';
const KEY = '00000000-0000-4000-9000-0000000000c1';
const STAGED = `${USER}/1/film.mp4`;
const CLAIM = { uploadId: 'upload', userId: USER, leaseId: 'lease', disposition: 'delete' };
const FILM = videoEditFilmId(USER, KEY);
const FILE = `${USER}/film_${FILM}.mp4`;

type Row = Record<string, unknown>;
function world(over: { edit?: Row | null; films?: Row[]; copyError?: unknown; insert?: (row: Row, films: Row[]) => { error: unknown; status?: number } } = {}) {
  const films: Row[] = over.films ?? [];
  const reads = (rows: () => Row[]) => ({
    select: () => {
      const kept: Array<[string, unknown]> = [];
      const query = {
        eq: (column: string, value: unknown) => (kept.push([column, value]), query),
        maybeSingle: async () => ({ data: rows().find((row) => kept.every(([column, value]) => row[column] === value)) ?? null, error: null }),
      };
      return query;
    },
  });
  const edit = over.edit === undefined ? { id: EDIT, user_id: USER, title: 'Night chase' } : over.edit;
  const copy = vi.fn(async () => ({ error: over.copyError ?? null }));
  const remove = vi.fn(async () => ({ error: null }));
  const insert = vi.fn(async (row: Row) => {
    if (over.insert) return over.insert(row, films);
    films.push(row);
    return { error: null, status: 201 };
  });
  const supabase = { from: (table: string) => (expect(table).toBe('video_edits'), reads(() => (edit ? [edit] : []))) };
  const serviceClient = {
    from: (table: string) => (expect(table).toBe('generations'), { ...reads(() => films), insert }),
    storage: { from: (bucket: string) => ({ copy: (...given: unknown[]) => (copy as (...all: unknown[]) => unknown)(bucket, ...given), remove: (paths: string[]) => (remove as (...all: unknown[]) => unknown)(bucket, paths) }) },
  };
  const save = (input: Row = {}, editId = EDIT, admit?: () => Promise<void>) => saveVideoEditFilm({
    supabase: supabase as never, serviceClient: serviceClient as never, userId: USER, editId, admit,
    input: { storagePath: `uploads/${STAGED}`, seconds: 12.4, saveKey: KEY, ...input },
  });
  return { films, copy, remove, insert, save };
}
const staged = (over: Row = {}) => ({
  ok: true, canonicalPath: STAGED, reservationId: 'upload', consumptionClaim: CLAIM,
  descriptor: { contentType: 'video/mp4', sizeBytes: 1000 }, ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  uploads.finalize.mockResolvedValue(staged());
});

describe('saving a film to Studio', () => {
  it('copies the file to where a creation’s is kept and writes a finished creation that cost nothing', async () => {
    const { films, copy, remove, save } = world();
    expect(await save()).toEqual({ ok: true, status: 201, body: { film: { id: FILM, title: 'Night chase' } } });
    expect(uploads.finalize).toHaveBeenCalledWith(expect.anything(), { bucket: 'uploads', storagePath: STAGED, userId: USER, disposition: 'delete' });
    expect(copy).toHaveBeenCalledWith('uploads', STAGED, FILE, { destinationBucket: 'generated_videos' });
    expect(films).toEqual([expect.objectContaining({
      id: FILM, user_id: USER, model: EDITED_FILM_MODEL, category: 'video', status: 'succeeded', cost: 0, prompt: '', title: 'Night chase',
      output_url: `generated_videos/${FILE}`, duration: 12, workflow_settings: { videoEditId: EDIT },
    })]);
    expect(uploads.clear).toHaveBeenCalledWith(expect.anything(), 'uploads', STAGED);
    expect(uploads.consumed).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ storagePaths: [STAGED], userId: USER, storageCleared: true }));
    expect(uploads.complete).toHaveBeenCalledWith(expect.anything(), { claim: CLAIM, disposition: 'delete' });
    expect(uploads.abort).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });

  it('gives the creation an id every reader of ids takes, one for each save', () => {
    expect(FILM).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
    expect(videoEditFilmId(USER, KEY)).toBe(FILM);
    expect(videoEditFilmId(USER, EDIT)).not.toBe(FILM);
    expect(videoEditFilmId(EDIT, KEY)).not.toBe(FILM);
  });

  it('leaves a film without a name of its own unnamed, and keeps the shortest one a second long', async () => {
    const { films, save } = world({ edit: { id: EDIT, user_id: USER, title: 'Untitled edit' } });
    expect((await save({ seconds: 0.2 })).body).toEqual({ film: { id: FILM, title: null } });
    expect(films[0]).toMatchObject({ title: null, duration: 1 });
  });

  it('answers a save sent again with the film it made, and clears the upload an earlier try left', async () => {
    const again = () => world({ films: [{ id: FILM, user_id: USER, title: 'Night chase' }], edit: null });
    const replayed = { ok: true, status: 200, body: { film: { id: FILM, title: 'Night chase' }, replayed: true } };
    const { copy, insert, remove, save } = again();
    expect(await save()).toEqual(replayed);
    expect(uploads.clear).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'uploads', STAGED);
    expect(uploads.complete).toHaveBeenCalledWith(expect.anything(), { claim: CLAIM, disposition: 'delete' });
    // One held by the try that saved the film, or by one that died: its file goes, and the hold ends by itself.
    uploads.complete.mockClear();
    uploads.finalize.mockResolvedValueOnce({ ok: false, status: 409, code: 'UPLOAD_NOT_READY', error: 'held', inUseSince: new Date().toISOString() });
    expect(await again().save()).toEqual(replayed);
    expect(uploads.clear).toHaveBeenCalledTimes(2);
    expect(uploads.complete).not.toHaveBeenCalled();
    // Gone already, or not to be read now: the film is answered all the same.
    uploads.finalize.mockResolvedValueOnce({ ok: false, status: 404, code: 'UPLOAD_NOT_FOUND', error: 'gone' });
    expect(await again().save()).toEqual(replayed);
    uploads.finalize.mockRejectedValueOnce(new Error('socket hang up'));
    expect(await again().save()).toEqual(replayed);
    expect(uploads.clear).toHaveBeenCalledTimes(2);
    for (const untouched of [copy, insert, remove]) expect(untouched).not.toHaveBeenCalled();
  });

  it('goes on from a copy an earlier try left, and from a row it wrote unheard', async () => {
    const left = world({ copyError: { statusCode: '409', message: 'The resource already exists' } });
    expect((await left.save()).status).toBe(201);
    const wrote = world({ insert: (row, films) => (films.push(row), { error: { code: '23505' }, status: 409 }) });
    expect(await wrote.save()).toMatchObject({ ok: true, status: 200, body: { film: { id: FILM }, replayed: true } });
    expect(wrote.remove).not.toHaveBeenCalled();
    expect(uploads.abort).not.toHaveBeenCalled();
  });

  it('takes the copy back, and then lets the upload go, when the creation is refused', async () => {
    const { remove, save } = world({ insert: () => ({ error: { code: '23514' }, status: 400 }) });
    expect(await save()).toMatchObject({ ok: false, status: 500, body: { code: 'EDIT_STORAGE_FAILED' } });
    expect(remove).toHaveBeenCalledWith('generated_videos', [FILE]);
    expect(uploads.abort).toHaveBeenCalledWith(expect.anything(), CLAIM);
    // In this order: once the hold is gone another try may write the same file.
    expect(remove.mock.invocationCallOrder[0]).toBeLessThan(uploads.abort.mock.invocationCallOrder[0]!);
  });

  it('keeps the copy where the creation may have been written after all, and lets the next try find out', async () => {
    for (const insert of [() => ({ error: { message: 'gateway' }, status: 503 }), () => { throw new Error('socket hang up'); }]) {
      uploads.abort.mockClear();
      const { remove, save } = world({ insert });
      expect((await save()).status).toBe(500);
      expect(remove).not.toHaveBeenCalled();
      expect(uploads.abort).toHaveBeenCalledExactlyOnceWith(expect.anything(), CLAIM);
    }
  });

  it('undoes a copy that failed', async () => {
    const { insert, remove, save } = world({ copyError: { statusCode: '500', message: 'timeout' } });
    expect((await save()).status).toBe(500);
    expect(insert).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledWith('generated_videos', [FILE]);
    expect(uploads.abort).toHaveBeenCalledWith(expect.anything(), CLAIM);
  });

  it('takes an MP4 of the creator’s own, no larger than a post does', async () => {
    const { copy, save } = world();
    for (const over of [
      { descriptor: { contentType: 'video/webm', sizeBytes: 1000 } },
      { descriptor: { contentType: 'video/mp4', sizeBytes: 250 * 1024 * 1024 + 1 } },
      { descriptor: null, reservationId: null, consumptionClaim: null },
    ]) {
      uploads.finalize.mockResolvedValueOnce(staged(over));
      expect(await save()).toMatchObject({ ok: false, status: 400, body: { code: 'EDIT_FILM_REFUSED' } });
    }
    for (const storagePath of [`uploads/${EDIT}/1/film.mp4`, `generated_videos/${STAGED}`, `uploads/${USER}/../x.mp4`, 'https://example.com/a.mp4', 7]) {
      expect(await save({ storagePath }), String(storagePath)).toMatchObject({ ok: false, status: 400, body: { code: 'EDIT_REQUEST_INVALID' } });
    }
    expect(copy).not.toHaveBeenCalled();
  });

  it('says so while another try of it is under way, and when the upload is gone', async () => {
    uploads.finalize.mockResolvedValueOnce({ ok: false, status: 409, code: 'UPLOAD_NOT_READY', error: 'held', inUseSince: new Date().toISOString() });
    expect(await world().save()).toMatchObject({ ok: false, status: 409, body: { code: 'EDIT_FILM_BEING_SAVED' } });
    expect(uploads.clear).not.toHaveBeenCalled();
    // One held for longer than a request can run is held by nobody: the film goes up again, and the old upload is given up.
    uploads.finalize.mockResolvedValueOnce({ ok: false, status: 409, code: 'UPLOAD_NOT_READY', error: 'held', inUseSince: new Date(Date.now() - 6 * 60_000).toISOString() });
    expect(await world().save()).toMatchObject({ ok: false, status: 400, body: { code: 'EDIT_FILM_REFUSED' } });
    expect(uploads.clear).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'uploads', STAGED);
    uploads.finalize.mockResolvedValueOnce({ ok: false, status: 404, code: 'UPLOAD_NOT_FOUND', error: 'gone' });
    expect(await world().save()).toMatchObject({ ok: false, status: 400, body: { code: 'EDIT_FILM_REFUSED' } });
    uploads.finalize.mockResolvedValueOnce({ ok: false, status: 500, code: 'UPLOAD_FINALIZATION_UNAVAILABLE', error: 'down' });
    expect(await world().save()).toMatchObject({ ok: false, status: 500, body: { code: 'EDIT_STORAGE_FAILED' } });
  });

  it('answers with the film where another try saved it while this one asked for the upload', async () => {
    const films: Row[] = [];
    uploads.finalize.mockImplementationOnce(async () => {
      films.push({ id: FILM, user_id: USER, title: 'Night chase' });
      return { ok: false, status: 404, code: 'UPLOAD_NOT_FOUND', error: 'gone' };
    });
    expect(await world({ films }).save()).toEqual({ ok: true, status: 200, body: { film: { id: FILM, title: 'Night chase' }, replayed: true } });
  });

  it('counts a film before it takes the upload, and never one that is saved already', async () => {
    const full = vi.fn(async () => { throw new Error('the day is full'); });
    const { copy, save } = world();
    await expect(save({}, EDIT, full)).rejects.toThrow('the day is full');
    expect(uploads.finalize).not.toHaveBeenCalled();
    expect(copy).not.toHaveBeenCalled();
    full.mockClear();
    expect((await world({ films: [{ id: FILM, user_id: USER, title: null }] }).save({}, EDIT, full)).status).toBe(200);
    expect((await world({ edit: null }).save({}, EDIT, full)).status).toBe(404);
    expect((await world().save({ seconds: 0 }, EDIT, full)).status).toBe(400);
    expect(full).not.toHaveBeenCalled();
  });

  it('refuses an edit that is not the caller’s, a key that is none and a length no film has, before it takes the upload', async () => {
    expect(await world({ edit: null }).save()).toMatchObject({ status: 404, body: { code: 'EDIT_NOT_FOUND' } });
    expect(await world().save({}, 'nothing')).toMatchObject({ status: 404 });
    for (const saveKey of [undefined, 'film', 3]) expect(await world().save({ saveKey }), String(saveKey)).toMatchObject({ status: 400 });
    for (const seconds of [undefined, 0, -1, Number.NaN, 601, '12']) expect(await world().save({ seconds }), String(seconds)).toMatchObject({ status: 400 });
    expect(uploads.finalize).not.toHaveBeenCalled();
  });
});
