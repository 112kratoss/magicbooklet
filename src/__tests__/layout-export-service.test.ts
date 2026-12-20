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
};

describe('recording an export', () => {
  const run = (body: unknown, rpc = () => ({ data: { status: 'recorded', export: storedRow() } as unknown })) => {
    const service = fakeLayoutSupabase({ rpc: { record_layout_export: rpc } });
    return {
      service,
      result: recordLayoutExport({ serviceClient: service.client, userId: USER, projectId: PROJECT, input: body }),
    };
  };

  it('records the clip of a shot of a version, through the function, and answers the record', async () => {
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
    expect(service.tableCalls).toEqual([]);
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
  });
});

describe('reading exports', () => {
  it('lists a layout’s exports, newest first, as the caller', async () => {
    const { client, tableCalls } = fakeLayoutSupabase({
      tables: {
        layout_projects: () => ({ data: [{ id: PROJECT }] }),
        // A numeric and a bigint column can arrive as text.
        layout_exports: () => ({ data: [storedRow({ duration_s: '8.000', clip_bytes: '250000' })] }),
      },
    });
    expect(await listLayoutExports({ supabase: client, userId: USER, projectId: PROJECT })).toEqual({
      ok: true,
      status: 200,
      body: { exports: [record] },
    });
    expect(tableCalls[1]).toMatchObject({
      table: 'layout_exports',
      filters: [['project_id', PROJECT], ['user_id', USER]],
      order: ['created_at', { ascending: false }],
      limit: LAYOUT_STORAGE_LIMITS.exportsKept,
    });
  });

  it('answers 404 for a layout that is not the caller’s', async () => {
    const { client, tableCalls } = fakeLayoutSupabase();
    expect(await listLayoutExports({ supabase: client, userId: USER, projectId: PROJECT })).toMatchObject({ status: 404 });
    expect(tableCalls.map((call) => call.table)).toEqual(['layout_projects']);
  });

  it('reads one export by its id for the page the video creator opens on, or null', async () => {
    const found = fakeLayoutSupabase({ tables: { layout_exports: () => ({ data: [storedRow()] }) } });
    expect(await readLayoutExport({ supabase: found.client, userId: USER, exportId: EXPORT })).toEqual(record);
    expect(found.tableCalls[0]!.filters).toEqual([['id', EXPORT], ['user_id', USER]]);

    const none = fakeLayoutSupabase();
    expect(await readLayoutExport({ supabase: none.client, userId: USER, exportId: EXPORT })).toBeNull();
    expect(await readLayoutExport({ supabase: none.client, userId: USER, exportId: 'latest' })).toBeNull();
    expect(none.tableCalls).toHaveLength(1);
  });
});
