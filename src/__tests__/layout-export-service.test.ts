// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { listLayoutExports, readLayoutExport, recordLayoutExport } from '@/lib/layout-export-service';
import { LAYOUT_STORAGE_LIMITS } from '@/lib/layout-projects';

import { LAYOUT_TEST_PROJECT as PROJECT, LAYOUT_TEST_USER as USER, fakeLayoutSupabase } from './fixtures/layout-fake-supabase';

vi.mock('@/lib/backend-logger', () => ({ logBackendError: vi.fn() }));

// An export's record names files. The one thing this service must never do is record a path that
// is not a staged upload of the caller's own: the video creator later opens on whatever it names.

const OTHER = '9f900000-0000-4000-8000-000000000009';
const EXPORT = '4d400000-0000-4000-8000-000000000004';
const input = (overrides: Record<string, unknown> = {}) => ({
  docVersion: 6,
  sceneId: 'sc1',
  shotId: 'sh1',
  durationS: 8,
  fps: 24,
  aspect: '16:9',
  width: 1280,
  height: 720,
  frameCount: 192,
  clipPath: `uploads/${USER}/layout/clip.mp4`,
  clipContentType: 'video/mp4',
  clipBytes: 250_000,
  ...overrides,
});
const storedRow = (overrides: Record<string, unknown> = {}) => ({
  id: EXPORT,
  project_id: PROJECT,
  doc_version: 6,
  scene_id: 'sc1',
  shot_id: 'sh1',
  duration_s: 8,
  fps: 24,
  aspect: '16:9',
  width: 1280,
  height: 720,
  frame_count: 192,
  clip_path: `uploads/${USER}/layout/clip.mp4`,
  clip_content_type: 'video/mp4',
  clip_bytes: 250_000,
  first_frame_path: null,
  last_frame_path: null,
  created_at: '2026-12-20T09:00:00+00:00',
  ...overrides,
});
const record = {
  id: EXPORT,
  projectId: PROJECT,
  docVersion: 6,
  sceneId: 'sc1',
  shotId: 'sh1',
  durationS: 8,
  fps: 24,
  aspect: '16:9',
  width: 1280,
  height: 720,
  frameCount: 192,
  clipPath: `uploads/${USER}/layout/clip.mp4`,
  clipContentType: 'video/mp4',
  clipBytes: 250_000,
  firstFramePath: null,
  lastFramePath: null,
  createdAt: '2026-12-20T09:00:00+00:00',
  clipAvailable: true,
};

describe('recording an export', () => {
  /** The upload bookkeeping's row for a staged file: what was signed for, and whether the file was cleared. */
  const upload = (file: string, overrides: Record<string, unknown> = {}) => ({
    storage_path: `${USER}/layout/${file}`,
    kind: file.endsWith('.png') ? 'image' : 'video',
    content_type: file.endsWith('.png') ? 'image/png' : 'video/mp4',
    declared_bytes: file.endsWith('.png') ? 40_000 : 250_000,
    storage_cleared_at: null,
    ...overrides,
  });
  const uploaded = [upload('clip.mp4'), upload('first.png'), upload('last.png')];
  /** The upload path's own record of a file: signed for (`issued`), then sent and checked (`finalized`). */
  const sent = (file: string, status = 'finalized') => ({ storage_path: `${USER}/layout/${file}`, finalization_status: status, released_at: null });
  const arrived = [sent('clip.mp4'), sent('first.png'), sent('last.png')];
  const run = (
    body: unknown,
    rpc = () => ({ data: { status: 'recorded', export: storedRow() } as unknown }),
    uploads: { data?: unknown; error?: unknown } = { data: uploaded },
    reservations: { data?: unknown; error?: unknown } = { data: arrived },
  ) => {
    const service = fakeLayoutSupabase({
      rpc: { record_layout_export: rpc },
      tables: { media_upload_intents: () => uploads, upload_byte_reservations: () => reservations },
    });
    return {
      service,
      result: recordLayoutExport({ serviceClient: service.client, userId: USER, projectId: PROJECT, input: body }),
    };
  };

  it('records the clip of a shot of a version, through the function, and answers the record with its clip there', async () => {
    const { service, result } = run(
      input({ firstFramePath: `uploads/${USER}/layout/first.png`, lastFramePath: `uploads/${USER}/layout/last.png` }),
    );
    expect(await result).toEqual({ ok: true, status: 201, body: { export: record } });
    expect(service.rpcCalls).toEqual([
      {
        name: 'record_layout_export',
        args: {
          p_user_id: USER,
          p_project_id: PROJECT,
          p_doc_version: 6,
          p_scene_id: 'sc1',
          p_shot_id: 'sh1',
          p_duration_s: 8,
          p_fps: 24,
          p_aspect: '16:9',
          p_width: 1280,
          p_height: 720,
          p_frame_count: 192,
          p_clip_path: `uploads/${USER}/layout/clip.mp4`,
          p_clip_content_type: 'video/mp4',
          p_clip_bytes: 250_000,
          p_first_frame_path: `uploads/${USER}/layout/first.png`,
          p_last_frame_path: `uploads/${USER}/layout/last.png`,
          p_keep: LAYOUT_STORAGE_LIMITS.exportsKept,
        },
      },
    ]);
    // It looked before it said the clip is there: the uploads of all three files, as this account's.
    expect(service.tableCalls).toEqual([
      expect.objectContaining({
        table: 'media_upload_intents',
        filters: [
          ['user_id', USER],
          ['storage_path', [`${USER}/layout/clip.mp4`, `${USER}/layout/first.png`, `${USER}/layout/last.png`]],
        ],
      }),
      // And that each of them was sent, not only signed for.
      expect.objectContaining({
        table: 'upload_byte_reservations',
        filters: [
          ['user_id', USER],
          ['bucket_id', 'uploads'],
          ['storage_path', [`${USER}/layout/clip.mp4`, `${USER}/layout/first.png`, `${USER}/layout/last.png`]],
        ],
      }),
    ]);
  });

  // Left open by the review of the whole feature (2026-12-24). Signing for an upload writes its
  // bookkeeping row; the file may never follow. Such a path was recorded, and answered as a clip
  // that is there.
  it('refuses a clip, or a still, whose upload was signed for and never sent', async () => {
    const stills = { firstFramePath: `uploads/${USER}/layout/first.png`, lastFramePath: `uploads/${USER}/layout/last.png` };
    for (const status of ['reserved', 'issued', 'finalizing']) {
      const { service, result } = run(input(), undefined, undefined, { data: [sent('clip.mp4', status)] });
      expect(await result, status).toMatchObject({ ok: false, status: 400, body: { code: 'LAYOUT_EXPORT_INVALID', field: 'clipPath' } });
      expect(service.rpcCalls, status).toEqual([]);
    }
    // No record of the upload at all, or one that was given up, is no file either.
    const unknown = run(input(), undefined, undefined, { data: [] });
    expect(await unknown.result).toMatchObject({ status: 400, body: { field: 'clipPath' } });
    const released = run(input(), undefined, undefined, { data: [{ ...sent('clip.mp4'), released_at: '2026-12-20T09:00:00+00:00' }] });
    expect(await released.result).toMatchObject({ status: 400, body: { field: 'clipPath' } });
    const still = run(input(stills), undefined, undefined, { data: [sent('clip.mp4'), sent('first.png'), sent('last.png', 'issued')] });
    expect(await still.result).toMatchObject({ status: 400, body: { field: 'lastFramePath' } });
    for (const { service } of [unknown, released, still]) expect(service.rpcCalls).toEqual([]);
  });

  it('takes a clip that a run has since taken its copy of: it was sent', async () => {
    for (const status of ['finalized', 'consuming', 'consumed']) {
      const { result } = run(input(), undefined, undefined, { data: [sent('clip.mp4', status)] });
      expect(await result, status).toMatchObject({ ok: true, status: 201 });
    }
  });

  it('answers 500, and records nothing, when whether the files were sent cannot be read', async () => {
    const { service, result } = run(input(), undefined, undefined, { error: { message: 'boom' } });
    expect(await result).toMatchObject({ ok: false, status: 500, body: { code: 'LAYOUT_STORAGE_FAILED' } });
    expect(service.rpcCalls).toEqual([]);
  });

  // The studio records an export, the answer is lost, and it records the same clip again. A clip
  // is one file and has one record: the second call is answered with the first's.
  it('answers the record a clip already has, for the same layout, as 200 and a repeat', async () => {
    const { result } = run(input(), () => ({ data: { status: 'recorded', export: storedRow(), replayed: true } }));
    expect(await result).toEqual({ ok: true, status: 200, body: { export: record, replayed: true } });
    // A first record says nothing of it.
    const first = await run(input()).result;
    expect(first).toMatchObject({ ok: true, status: 201 });
    expect(first.ok && 'replayed' in first.body).toBe(false);
  });

  it('refuses a clip that is already the export of another layout', async () => {
    const { result } = run(input(), () => ({ data: { status: 'clip_taken' } }));
    expect(await result).toEqual({
      ok: false,
      status: 409,
      body: {
        error: 'This clip is already recorded as an export of another layout. Export the shot again.',
        code: 'LAYOUT_EXPORT_CLIP_IN_USE',
      },
    });
  });

  it('refuses a clip that was never uploaded, or whose file is gone, and records nothing', async () => {
    for (const uploads of [[], [upload('clip.mp4', { storage_cleared_at: '2026-12-20T09:00:00+00:00' })]]) {
      const { service, result } = run(input(), undefined, { data: uploads });
      expect(await result).toMatchObject({ ok: false, status: 400, body: { code: 'LAYOUT_EXPORT_INVALID', field: 'clipPath' } });
      expect(service.rpcCalls).toEqual([]);
    }
  });

  it('refuses a clip that is not a video upload, and a still that is missing or is not a picture', async () => {
    const notVideo = run(input(), undefined, { data: [upload('clip.mp4', { kind: 'image' })] });
    expect(await notVideo.result).toMatchObject({ status: 400, body: { field: 'clipPath' } });

    const stills = { firstFramePath: `uploads/${USER}/layout/first.png`, lastFramePath: `uploads/${USER}/layout/last.png` };
    const missing = run(input(stills), undefined, { data: [upload('clip.mp4'), upload('first.png')] });
    expect(await missing.result).toMatchObject({ status: 400, body: { field: 'lastFramePath' } });
    const notPicture = run(input(stills), undefined, { data: [upload('clip.mp4'), upload('first.png', { kind: 'video' }), upload('last.png')] });
    expect(await notPicture.result).toMatchObject({ status: 400, body: { field: 'firstFramePath' } });
    for (const { service } of [notVideo, missing, notPicture]) expect(service.rpcCalls).toEqual([]);
  });

  it('holds what the record says of the clip to what its upload was signed for', async () => {
    const size = run(input({ clipBytes: 250_001 }));
    expect(await size.result).toMatchObject({ status: 400, body: { code: 'LAYOUT_EXPORT_INVALID', field: 'clipBytes' } });
    const type = run(input({ clipContentType: 'video/webm' }));
    expect(await type.result).toMatchObject({ status: 400, body: { field: 'clipContentType' } });
    for (const { service } of [size, type]) expect(service.rpcCalls).toEqual([]);

    // An upload signed with codecs in its type, or with no size or type on record, says nothing against the record.
    const codecs = run(input({ clipContentType: 'video/webm' }), undefined, {
      data: [upload('clip.mp4', { content_type: 'Video/WebM; codecs=vp9' })],
    });
    expect(await codecs.result).toMatchObject({ ok: true, status: 201 });
    const unsaid = run(input({ clipBytes: 7 }), undefined, { data: [upload('clip.mp4', { content_type: null, declared_bytes: null })] });
    expect(await unsaid.result).toMatchObject({ ok: true, status: 201 });
  });

  it('answers 500, and records nothing, when the upload bookkeeping cannot be read', async () => {
    const { service, result } = run(input(), undefined, { error: { message: 'boom' } });
    expect(await result).toMatchObject({ ok: false, status: 500, body: { code: 'LAYOUT_STORAGE_FAILED' } });
    expect(service.rpcCalls).toEqual([]);
  });

  it.each([
    ['another account’s upload', `uploads/${OTHER}/layout/clip.mp4`],
    ['a file of another bucket', `generated_videos/${USER}/clip.mp4`],
    ['a path that climbs out of the folder', `uploads/${USER}/../${OTHER}/clip.mp4`],
    ['an encoded separator', `uploads/${USER}%2F..%2F${OTHER}/clip.mp4`],
    ['an encoded owner', `uploads/${USER.replace('1a', '%31a')}/clip.mp4`],
    ['a link', `https://example.com/storage/v1/object/public/uploads/${USER}/clip.mp4`],
    ['a path with no bucket', `${USER}/clip.mp4`],
  ])('refuses %s as the clip, and as a still, and records nothing', async (_what, path) => {
    for (const body of [input({ clipPath: path }), input({ firstFramePath: path }), input({ lastFramePath: path })]) {
      const { service, result } = run(body);
      expect(await result).toMatchObject({ ok: false, status: 400, body: { code: 'LAYOUT_EXPORT_INVALID' } });
      expect(service.rpcCalls).toEqual([]);
    }
  });

  it('names the field of a description that is not allowed', async () => {
    const { service, result } = run(input({ fps: 60 }));
    expect(await result).toMatchObject({ status: 400, body: { code: 'LAYOUT_EXPORT_INVALID', field: 'fps' } });
    expect(service.rpcCalls).toEqual([]);
  });

  it('says to save first when the clip is of a version the layout never reached', async () => {
    const { result } = run(input({ docVersion: 9 }), () => ({ data: { status: 'version_unknown', doc_version: 6 } }));
    expect(await result).toMatchObject({
      ok: false,
      status: 409,
      body: { code: 'LAYOUT_EXPORT_VERSION_UNKNOWN', docVersion: 6 },
    });
  });

  it('answers 404 for a layout that is not the caller’s or is no id, and 500 when the function fails', async () => {
    expect(await run(input(), () => ({ data: { status: 'not_found' } })).result).toMatchObject({ status: 404 });
    const { client, rpcCalls } = fakeLayoutSupabase();
    expect(await recordLayoutExport({ serviceClient: client, userId: USER, projectId: 'x', input: input() })).toMatchObject({
      status: 404,
    });
    expect(rpcCalls).toEqual([]);
    expect(await run(input(), () => ({ error: { message: 'boom' } }) as never).result).toMatchObject({ status: 500 });
    // The clip's record kept changing under the function: nothing was written, and a 500 is what the studio sends again.
    expect(await run(input(), () => ({ error: { code: 'LAY02', message: 'try again' } }) as never).result).toMatchObject({ status: 500, body: { code: 'LAYOUT_STORAGE_FAILED' } });
  });
});

describe('reading exports', () => {
  const CLIP = `${USER}/layout/clip.mp4`;
  // The upload bookkeeping, which only the service role reads. Its paths have no bucket in front.
  const uploads = (rows: Array<{ storage_path: string; storage_cleared_at: string | null }> | 'fails') =>
    fakeLayoutSupabase({
      tables: { media_upload_intents: () => (rows === 'fails' ? { error: { message: 'boom' } } : { data: rows }) },
    });
  const staged = [{ storage_path: CLIP, storage_cleared_at: null }];
  const cleared = [{ storage_path: CLIP, storage_cleared_at: '2026-12-21T09:00:00+00:00' }];

  it('lists a layout’s exports, newest first, as the caller, and says of each whether its clip is still stored', async () => {
    const gone = `uploads/${USER}/layout/older.mp4`;
    const user = fakeLayoutSupabase({
      tables: {
        layout_projects: () => ({ data: [{ id: PROJECT }] }),
        // A numeric and a bigint column can arrive as text.
        layout_exports: () => ({
          data: [storedRow({ duration_s: '8.000', clip_bytes: '250000' }), storedRow({ id: OTHER, clip_path: gone })],
        }),
      },
    });
    const service = uploads([
      ...staged,
      { storage_path: `${USER}/layout/older.mp4`, storage_cleared_at: '2026-12-19T09:00:00+00:00' },
    ]);
    expect(await listLayoutExports({ supabase: user.client, serviceClient: service.client, userId: USER, projectId: PROJECT })).toEqual({
      ok: true,
      status: 200,
      body: { exports: [record, { ...record, id: OTHER, clipPath: gone, clipAvailable: false }] },
    });
    expect(user.tableCalls[1]).toMatchObject({
      table: 'layout_exports',
      filters: [['project_id', PROJECT], ['user_id', USER]],
      order: ['created_at', { ascending: false }],
      limit: LAYOUT_STORAGE_LIMITS.exportsKept,
    });
    // One read of the bookkeeping for the whole list, as the service role, for this account's uploads only.
    expect(service.tableCalls).toHaveLength(1);
    expect(service.tableCalls[0]).toMatchObject({
      table: 'media_upload_intents',
      filters: [['user_id', USER], ['storage_path', [CLIP, `${USER}/layout/older.mp4`]]],
    });
    expect(user.tableCalls.map((call) => call.table)).not.toContain('media_upload_intents');
  });

  it('answers 404 for a layout that is not the caller’s', async () => {
    const { client, tableCalls } = fakeLayoutSupabase();
    const service = uploads(staged);
    expect(await listLayoutExports({ supabase: client, serviceClient: service.client, userId: USER, projectId: PROJECT })).toMatchObject({ status: 404 });
    expect(tableCalls.map((call) => call.table)).toEqual(['layout_projects']);
    expect(service.tableCalls).toEqual([]);
  });

  const read = (rows: Parameters<typeof uploads>[0], found = true, extra: { projectId?: string } = {}) => {
    const user = fakeLayoutSupabase({ tables: { layout_exports: () => ({ data: found ? [storedRow()] : [] }) } });
    const service = uploads(rows);
    return {
      user,
      service,
      result: readLayoutExport({ supabase: user.client, serviceClient: service.client, userId: USER, exportId: EXPORT, ...extra }),
    };
  };

  it('reads one export by its id, for the page the video creator opens on', async () => {
    const { user, result } = read(staged);
    expect(await result).toEqual({ ok: true, status: 200, body: { export: record } });
    expect(user.tableCalls[0]!.filters).toEqual([['id', EXPORT], ['user_id', USER]]);
  });

  it('holds the export to a layout when one is named', async () => {
    const { user, result } = read(staged, true, { projectId: PROJECT });
    expect(await result).toMatchObject({ ok: true });
    expect(user.tableCalls[0]!.filters).toEqual([['id', EXPORT], ['user_id', USER], ['project_id', PROJECT]]);
  });

  it('says plainly that the clip is gone, with the record, so the shot can be exported again', async () => {
    // Reclaimed unused, or cleared after a run took its copy: either way the staged file is not there.
    expect(await read(cleared).result).toEqual({
      ok: false,
      status: 410,
      body: {
        error: 'This export’s clip is no longer stored. Export the shot again.',
        code: 'LAYOUT_EXPORT_CLIP_GONE',
        export: { ...record, clipAvailable: false },
      },
    });
  });

  it('counts a clip with no upload record, or another account’s record, as gone', async () => {
    expect(await read([]).result).toMatchObject({ status: 410, body: { code: 'LAYOUT_EXPORT_CLIP_GONE' } });
    // The bookkeeping is asked for this account's rows only, so another's can never vouch for the clip.
    const { service, result } = read(staged);
    await result;
    expect(service.tableCalls[0]!.filters[0]).toEqual(['user_id', USER]);
  });

  it('answers 404, a different code, for an export that is not the caller’s or is no id', async () => {
    const missing = read(staged, false);
    expect(await missing.result).toEqual({
      ok: false,
      status: 404,
      body: { error: 'Export not found.', code: 'LAYOUT_EXPORT_NOT_FOUND' },
    });
    expect(missing.service.tableCalls).toEqual([]);

    const user = fakeLayoutSupabase();
    const service = uploads(staged);
    for (const ids of [{ exportId: 'latest' }, { exportId: EXPORT, projectId: 'mine' }]) {
      expect(await readLayoutExport({ supabase: user.client, serviceClient: service.client, userId: USER, ...ids })).toMatchObject({
        status: 404,
        body: { code: 'LAYOUT_EXPORT_NOT_FOUND' },
      });
    }
    expect(user.tableCalls).toEqual([]);
  });

  it('answers 500, and never "gone", when the bookkeeping cannot be read', async () => {
    expect(await read('fails').result).toMatchObject({ ok: false, status: 500, body: { code: 'LAYOUT_STORAGE_FAILED' } });
    const user = fakeLayoutSupabase({
      tables: { layout_projects: () => ({ data: [{ id: PROJECT }] }), layout_exports: () => ({ data: [storedRow()] }) },
    });
    expect(
      await listLayoutExports({ supabase: user.client, serviceClient: uploads('fails').client, userId: USER, projectId: PROJECT }),
    ).toMatchObject({ ok: false, status: 500 });
  });
});
