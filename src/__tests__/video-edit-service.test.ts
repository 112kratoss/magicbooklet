// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { VIDEO_EDIT_LIMITS, createVideoEditDoc, type VideoEditDoc } from '@/lib/video-edit-doc';
import { addText } from '@/lib/video-edit-ops';
import {
  createVideoEdit, deleteVideoEdit, deleteVideoEditVersion, keepVideoEditVersion, listVideoEditVersions, listVideoEdits, readVideoEdit, readVideoEditVersion, saveVideoEdit,
} from '@/lib/video-edit-service';

import { fakeLayoutSupabase as fakeSupabase } from './fixtures/layout-fake-supabase';
import { creationId, editOf, made } from './video-edit-test-support';

vi.mock('@/lib/backend-logger', () => ({ logBackendError: vi.fn() }));

// Between `/api/edits` and the database: a document is stored only after it passed the check, a read
// goes out as the caller, and a write as the service role and only through a function.

const USER = '00000000-0000-4000-9000-000000000001';
const EDIT = '00000000-0000-4000-9000-0000000000e1';
const KEY = '00000000-0000-4000-9000-0000000000c1';
const doc = editOf(5, 6);
const SUMMARY = { shots: 2, seconds: 11, cover: creationId(1) };
const TIMES = { created_at: '2026-12-27T08:00:00+00:00', updated_at: '2026-12-27T09:00:00+00:00' };
const row = (overrides: Record<string, unknown> = {}) => ({ id: EDIT, title: 'Rooftop chase', doc_version: 4, summary: SUMMARY, ...TIMES, doc, ...overrides });
const item = { id: EDIT, title: 'Rooftop chase', docVersion: 4, summary: SUMMARY, createdAt: TIMES.created_at, updatedAt: TIMES.updated_at };

describe('reading edits', () => {
  it('lists the caller’s own, newest change first, without their documents', async () => {
    const { client, tableCalls } = fakeSupabase({ tables: { video_edits: () => ({ data: [row(), row({ summary: null })] }) } });
    const result = await listVideoEdits({ supabase: client, userId: USER });
    expect(result).toEqual({
      ok: true,
      status: 200,
      body: { edits: [item, { ...item, summary: { shots: 0, seconds: 0, cover: null } }], limit: VIDEO_EDIT_LIMITS.editsPerAccount },
    });
    expect(tableCalls[0]).toMatchObject({ filters: [['user_id', USER]], order: ['updated_at', { ascending: false }] });
    expect(tableCalls[0]!.columns).not.toMatch(/\bdoc\b(?!_)/u);
  });

  it('reads one by its id and its account, and asks for nothing by a name that is no id', async () => {
    const { client, tableCalls } = fakeSupabase({ tables: { video_edits: () => ({ data: row() }) } });
    expect(await readVideoEdit({ supabase: client, userId: USER, editId: EDIT })).toEqual({ ok: true, status: 200, body: { edit: { ...item, doc } } });
    expect(tableCalls[0]!.filters).toEqual([['id', EDIT], ['user_id', USER]]);
    expect(await readVideoEdit({ supabase: client, userId: USER, editId: "1' or 1=1" })).toMatchObject({ status: 404 });
    expect(tableCalls).toHaveLength(1);
  });
});

describe('making an edit', () => {
  const created = { status: 'created', id: EDIT, doc_version: 1, ...TIMES };

  it('stores the checked document through the function, with what the list says of it', async () => {
    const { client, rpcCalls } = fakeSupabase({ rpc: { create_video_edit: () => ({ data: created }) } });
    const result = await createVideoEdit({ serviceClient: client, userId: USER, input: { doc, title: '  Chase  ', createKey: KEY.toUpperCase() } });
    expect(result).toMatchObject({ ok: true, status: 201, body: { edit: { id: EDIT, title: 'Chase', docVersion: 1, summary: SUMMARY } } });
    expect(rpcCalls).toEqual([{ name: 'create_video_edit', args: {
      p_user_id: USER, p_create_key: KEY, p_title: 'Chase', p_doc: { ...doc, name: 'Chase' }, p_summary: SUMMARY, p_max_edits: VIDEO_EDIT_LIMITS.editsPerAccount,
    } }]);
  });

  it('starts an empty one when it is sent none', async () => {
    const { client, rpcCalls } = fakeSupabase({ rpc: { create_video_edit: () => ({ data: created }) } });
    await createVideoEdit({ serviceClient: client, userId: USER, input: {} });
    expect(rpcCalls[0]!.args).toMatchObject({ p_doc: createVideoEditDoc(), p_create_key: null });
  });

  it('answers a create sent twice with the edit as it is now', async () => {
    const { client } = fakeSupabase({ rpc: { create_video_edit: () => ({ data: row({ status: 'exists' }) }) } });
    expect(await createVideoEdit({ serviceClient: client, userId: USER, input: { createKey: KEY } })).toEqual({ ok: true, status: 200, body: { edit: { ...item, doc }, replayed: true } });
  });

  it.each([
    ['a document that breaks a rule', { doc: { ...doc, link: 'https://example.com' } }, 422, 'EDIT_INVALID'],
    ['a document of something else', { doc: 'an edit' }, 400, 'EDIT_REQUEST_INVALID'],
    ['a title of nothing', { title: '   ' }, 400, 'EDIT_REQUEST_INVALID'],
    ['a key that is no id', { createKey: 'mine' }, 400, 'EDIT_REQUEST_INVALID'],
    ['a document over its size', { doc: { ...doc, name: 'x'.repeat(VIDEO_EDIT_LIMITS.docBytes) } }, 413, 'EDIT_TOO_LARGE'],
  ])('refuses %s before the database is asked', async (_, input, status, code) => {
    const { client, rpcCalls } = fakeSupabase({});
    expect(await createVideoEdit({ serviceClient: client, userId: USER, input })).toMatchObject({ ok: false, status, body: { code } });
    expect(rpcCalls).toHaveLength(0);
  });

  it('counts a number as the database writes it out: one of six characters can be 326 of them there', async () => {
    const { client, rpcCalls } = fakeSupabase();
    let words: VideoEditDoc = editOf(...Array.from({ length: 100 }, () => 1.6));
    for (let index = 0; index < 150; index++) words = made(addText(words, index, 'a'));
    const tiny = 5e-324;
    const heavy = {
      ...words,
      shots: words.shots.map((shot) => ({ ...shot, volume: tiny, fadeIn: tiny, fadeOut: tiny, frame: { ...shot.frame, x: tiny, y: tiny }, look: { light: tiny, contrast: tiny, colour: tiny, warmth: tiny } })),
      texts: words.texts.map((text) => ({ ...text, at: tiny, x: tiny, y: tiny })),
    };
    expect(JSON.stringify(heavy).length).toBeLessThan(VIDEO_EDIT_LIMITS.docBytes / 2);
    expect(await createVideoEdit({ serviceClient: client, userId: USER, input: { doc: heavy } })).toMatchObject({ status: 413 });
    expect(rpcCalls).toHaveLength(0);
  });

  it('says so at the limit, and of a failure says only that', async () => {
    const full = fakeSupabase({ rpc: { create_video_edit: () => ({ data: { status: 'limit', count: 50 } }) } });
    expect(await createVideoEdit({ serviceClient: full.client, userId: USER, input: {} })).toMatchObject({ status: 409, body: { code: 'EDIT_LIMIT_REACHED', limit: 50 } });
    const broken = fakeSupabase({ rpc: { create_video_edit: () => ({ data: null, error: { code: '08006', message: 'connection to server lost at 10.0.0.1' } }) } });
    const answer = await createVideoEdit({ serviceClient: broken.client, userId: USER, input: {} });
    expect(answer).toMatchObject({ status: 500, body: { code: 'EDIT_STORAGE_FAILED' } });
    expect(JSON.stringify(answer)).not.toContain('10.0.0.1');
  });
});

describe('saving an edit', () => {
  const save = (answer: unknown, input: Parameters<typeof saveVideoEdit>[0]['input'], tables: Record<string, () => { data: unknown }> = {}) => {
    const service = fakeSupabase({ rpc: { save_video_edit: () => ({ data: answer }) } });
    const caller = fakeSupabase({ tables });
    return { service, caller, result: saveVideoEdit({ supabase: caller.client, serviceClient: service.client, userId: USER, editId: EDIT, input }) };
  };

  it('names the version its page saw, and answers the next one', async () => {
    const { service, caller, result } = save({ status: 'saved', doc_version: 5, ...TIMES }, { docVersion: 4, doc });
    expect(await result).toEqual({ ok: true, status: 200, body: { edit: { ...item, docVersion: 5 } } });
    expect(service.rpcCalls).toEqual([{ name: 'save_video_edit', args: { p_user_id: USER, p_edit_id: EDIT, p_expected_version: 4, p_title: 'Rooftop chase', p_doc: doc, p_summary: SUMMARY, p_max_versions: VIDEO_EDIT_LIMITS.versions } }]);
    expect(caller.tableCalls).toHaveLength(0);
  });

  it('refuses a page that fell behind, and says where the edit is', async () => {
    const { result } = save({ status: 'conflict', doc_version: 9, updated_at: TIMES.updated_at }, { docVersion: 4, doc });
    expect(await result).toMatchObject({ ok: false, status: 409, body: { code: 'EDIT_VERSION_CONFLICT', docVersion: 9 } });
  });

  it('renames alone by the stored document, at the version the page saw and no other', async () => {
    const stored = { video_edits: () => ({ data: row() }) };
    const renamed = save({ status: 'saved', doc_version: 5, ...TIMES }, { docVersion: 4, title: 'Part 4' }, stored);
    expect(await renamed.result).toMatchObject({ ok: true, body: { edit: { title: 'Part 4' } } });
    expect(renamed.service.rpcCalls[0]!.args).toMatchObject({ p_doc: { ...doc, name: 'Part 4' }, p_title: 'Part 4' });
    const behind = save(null, { docVersion: 3, title: 'Part 4' }, stored);
    expect(await behind.result).toMatchObject({ status: 409, body: { docVersion: 4 } });
    expect(behind.service.rpcCalls).toHaveLength(0);
  });

  it('finds no edit of another account, and saves nothing without a version or a change', async () => {
    expect(await save({ status: 'not_found' }, { docVersion: 4, doc }).result).toMatchObject({ status: 404 });
    for (const input of [{ doc }, { docVersion: 0, doc }, { docVersion: 4 }]) expect(await save(null, input).result).toMatchObject({ status: 400 });
  });
});

describe('deleting an edit', () => {
  it('deletes by id and account together, and says when there was none', async () => {
    const some = fakeSupabase({ tables: { video_edits: () => ({ data: [{ id: EDIT }] }) } });
    expect(await deleteVideoEdit({ serviceClient: some.client, userId: USER, editId: EDIT })).toEqual({ ok: true, status: 200, body: { deleted: true } });
    expect(some.tableCalls[0]!.filters).toEqual([['id', EDIT], ['user_id', USER]]);
    const none = fakeSupabase({ tables: { video_edits: () => ({ data: [] }) } });
    expect(await deleteVideoEdit({ serviceClient: none.client, userId: USER, editId: EDIT })).toMatchObject({ status: 404 });
  });
});

describe('the versions of an edit', () => {
  const VERSION = '00000000-0000-4000-9000-0000000000f1';
  const kept = { id: VERSION, title: null, summary: SUMMARY, as_of: TIMES.updated_at };
  const version = { id: VERSION, title: null, summary: SUMMARY, asOf: TIMES.updated_at };

  it('are the caller’s own, newest first, without their documents', async () => {
    const { client, tableCalls } = fakeSupabase({ tables: { video_edit_versions: () => ({ data: [kept] }) } });
    expect(await listVideoEditVersions({ supabase: client, userId: USER, editId: EDIT })).toEqual({ ok: true, status: 200, body: { versions: [version], limit: VIDEO_EDIT_LIMITS.versions } });
    expect(tableCalls[0]).toMatchObject({ filters: [['edit_id', EDIT], ['user_id', USER]], order: ['as_of', { ascending: false }], limit: VIDEO_EDIT_LIMITS.versions });
    expect(tableCalls[0]!.columns).not.toMatch(/\bdoc\b/u);
    expect(await listVideoEditVersions({ supabase: client, userId: USER, editId: 'mine' })).toMatchObject({ status: 404 });
    expect(tableCalls).toHaveLength(1);
  });

  it('are read one at a time by the version, the edit and the account together', async () => {
    const { client, tableCalls } = fakeSupabase({ tables: { video_edit_versions: () => ({ data: { ...kept, doc } }) } });
    expect(await readVideoEditVersion({ supabase: client, userId: USER, editId: EDIT, versionId: VERSION })).toEqual({ ok: true, status: 200, body: { version: { ...version, doc } } });
    expect(tableCalls[0]!.filters).toEqual([['id', VERSION], ['edit_id', EDIT], ['user_id', USER]]);
    const none = fakeSupabase({ tables: { video_edit_versions: () => ({ data: [] }) } });
    expect(await readVideoEditVersion({ supabase: none.client, userId: USER, editId: EDIT, versionId: VERSION })).toMatchObject({ status: 404 });
  });

  it('are put by through the function, by a name or without one', async () => {
    const { client, rpcCalls } = fakeSupabase({ rpc: { keep_video_edit_version: (args) => ({ data: { status: 'kept', ...kept, title: args.p_title } }) } });
    expect(await keepVideoEditVersion({ serviceClient: client, userId: USER, editId: EDIT, input: { title: '  Before the cut ' } })).toEqual({ ok: true, status: 201, body: { version: { ...version, title: 'Before the cut' } } });
    expect(await keepVideoEditVersion({ serviceClient: client, userId: USER, editId: EDIT, input: {} })).toMatchObject({ ok: true, body: { version: { title: null } } });
    expect(rpcCalls.map(({ args }) => args)).toEqual(['Before the cut', null].map((p_title) => ({ p_user_id: USER, p_edit_id: EDIT, p_title, p_max_versions: VIDEO_EDIT_LIMITS.versions })));
    expect(await keepVideoEditVersion({ serviceClient: client, userId: USER, editId: EDIT, input: { title: 'x'.repeat(61) } })).toMatchObject({ status: 400 });
    expect(rpcCalls).toHaveLength(2);
  });

  it('say when there is no room, no edit, or no answer', async () => {
    const says = async (answer: unknown) => {
      const { client } = fakeSupabase({ rpc: { keep_video_edit_version: () => answer as { data: unknown } } });
      return keepVideoEditVersion({ serviceClient: client, userId: USER, editId: EDIT, input: {} });
    };
    expect(await says({ data: { status: 'limit', count: 20 } })).toMatchObject({ status: 409, body: { code: 'EDIT_VERSION_LIMIT_REACHED', limit: 20 } });
    expect(await says({ data: { status: 'not_found' } })).toMatchObject({ status: 404 });
    expect(await says({ data: null, error: { message: 'lost' } })).toMatchObject({ status: 500, body: { code: 'EDIT_STORAGE_FAILED' } });
  });

  it('are deleted by the version, the edit and the account together', async () => {
    const some = fakeSupabase({ tables: { video_edit_versions: () => ({ data: [{ id: VERSION }] }) } });
    expect(await deleteVideoEditVersion({ serviceClient: some.client, userId: USER, editId: EDIT, versionId: VERSION })).toMatchObject({ ok: true, body: { deleted: true } });
    expect(some.tableCalls[0]).toMatchObject({ operation: 'delete', filters: [['id', VERSION], ['edit_id', EDIT], ['user_id', USER]] });
    const none = fakeSupabase({ tables: { video_edit_versions: () => ({ data: [] }) } });
    expect(await deleteVideoEditVersion({ serviceClient: none.client, userId: USER, editId: EDIT, versionId: VERSION })).toMatchObject({ status: 404 });
  });
});
