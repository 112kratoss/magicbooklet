// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { applyLayoutOps } from '@/lib/layout-ops';
import {
  createLayoutProject,
  deleteLayoutProject,
  listLayoutProjectHistory,
  listLayoutProjects,
  readLayoutProject,
  readLayoutProjectVersion,
  restoreLayoutProjectRevision,
  saveLayoutProject,
} from '@/lib/layout-project-service';
import { LAYOUT_STORAGE_LIMITS } from '@/lib/layout-projects';

import {
  LAYOUT_TEST_PROJECT as PROJECT,
  LAYOUT_TEST_REVISION as REVISION,
  LAYOUT_TEST_USER as USER,
  fakeLayoutSupabase,
} from './fixtures/layout-fake-supabase';

vi.mock('@/lib/backend-logger', () => ({ logBackendError: vi.fn() }));

// The services between `/api/layouts` and the database. What they owe: a document reaches storage
// only after the validator has passed it; a read goes out as the caller, so row-level security has
// the last word on whose rows come back; a write goes out as the service role and only through a
// function; and the creator's saves, never the assistant's or an agent's, are asked to share a revision.

const staged = (name = 'Jetty at dusk'): LayoutDoc => {
  const result = applyLayoutOps(createLayoutDoc({ name }), [
    { op: 'add_entity', sceneId: 'sc1', entityId: 'ana', assetId: 'person.woman', x: 0, z: 0 },
    { op: 'add_mark', shotId: 'sh1', entityId: 'ana', mark: { time: 3, x: 2, z: 0, gait: 'walk' } },
  ]);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};

const row = (overrides: Record<string, unknown> = {}) => ({
  id: PROJECT,
  title: 'Jetty at dusk',
  doc_version: 4,
  summary: { scenes: 1, shots: 1, subjects: 1 },
  created_at: '2026-12-20T08:00:00+00:00',
  updated_at: '2026-12-20T09:00:00+00:00',
  doc: staged(),
  ...overrides,
});

describe('reading', () => {
  it('lists the caller’s layouts, newest change first, without their documents', async () => {
    const { client, tableCalls } = fakeLayoutSupabase({ tables: { layout_projects: () => ({ data: [row()] }) } });
    const result = await listLayoutProjects({ supabase: client, userId: USER });
    expect(result).toEqual({
      ok: true,
      status: 200,
      body: {
        layouts: [
          {
            id: PROJECT,
            title: 'Jetty at dusk',
            docVersion: 4,
            summary: { scenes: 1, shots: 1, subjects: 1 },
            createdAt: '2026-12-20T08:00:00+00:00',
            updatedAt: '2026-12-20T09:00:00+00:00',
          },
        ],
        limit: LAYOUT_STORAGE_LIMITS.projectsPerAccount,
      },
    });
    expect(tableCalls[0]).toMatchObject({
      filters: [['user_id', USER]],
      order: ['updated_at', { ascending: false }],
      limit: LAYOUT_STORAGE_LIMITS.projectsPerAccount,
    });
    expect(tableCalls[0]!.columns).not.toMatch(/\bdoc\b(?!_)/u);
  });

  it('reads one layout with its document, by its id and the caller’s', async () => {
    const { client, tableCalls } = fakeLayoutSupabase({ tables: { layout_projects: () => ({ data: [row()] }) } });
    const result = await readLayoutProject({ supabase: client, userId: USER, projectId: PROJECT });
    expect(result.ok && result.body.layout).toMatchObject({ id: PROJECT, docVersion: 4, doc: staged() });
    expect(tableCalls[0]!.filters).toEqual([
      ['id', PROJECT],
      ['user_id', USER],
    ]);
  });

  it('says where a layout is without sending its document', async () => {
    const { client, tableCalls } = fakeLayoutSupabase({
      tables: { layout_project_revisions: () => ({ data: [{ doc_version: 4, actor: 'agent', updated_at: '2026-12-20T09:00:00+00:00' }] }) },
    });
    const result = await readLayoutProjectVersion({ supabase: client, userId: USER, projectId: PROJECT });
    expect(result.ok && result.body).toEqual({
      layout: { id: PROJECT, docVersion: 4, changedBy: 'agent', changedAt: '2026-12-20T09:00:00+00:00' },
    });
    // Asked every few seconds: one row, by the history's own key, and never a document.
    expect(tableCalls).toEqual([
      {
        table: 'layout_project_revisions', operation: 'select', columns: 'doc_version, actor, updated_at',
        filters: [['project_id', PROJECT], ['user_id', USER]], order: ['doc_version', { ascending: false }], limit: 1, single: true,
      },
    ]);
  });

  it('answers 404 for a layout that is not there, and for an id that is no id without asking the database', async () => {
    const missing = fakeLayoutSupabase();
    expect(await readLayoutProject({ supabase: missing.client, userId: USER, projectId: PROJECT })).toMatchObject({
      ok: false,
      status: 404,
      body: { code: 'LAYOUT_NOT_FOUND' },
    });
    const malformed = fakeLayoutSupabase();
    for (const id of ['', 'layout', "1' or '1'='1", `${PROJECT}x`]) {
      expect(await readLayoutProject({ supabase: malformed.client, userId: USER, projectId: id })).toMatchObject({
        status: 404,
      });
    }
    expect(malformed.tableCalls).toEqual([]);
  });

  it('answers 500, and says nothing of the cause, when the read fails', async () => {
    const { client } = fakeLayoutSupabase({
      tables: { layout_projects: () => ({ error: { message: 'relation "x" does not exist' } }) },
    });
    const result = await listLayoutProjects({ supabase: client, userId: USER });
    expect(result).toMatchObject({ ok: false, status: 500, body: { code: 'LAYOUT_STORAGE_FAILED' } });
    expect(JSON.stringify(result)).not.toContain('relation');
  });
});

describe('creating', () => {
  const created = {
    status: 'created',
    id: PROJECT,
    doc_version: 1,
    created_at: '2026-12-20T08:00:00+00:00',
    updated_at: '2026-12-20T08:00:00+00:00',
  };

  it('makes an empty layout when no document is sent, named by the title', async () => {
    const { client, rpcCalls, tableCalls } = fakeLayoutSupabase({ rpc: { create_layout_project: () => ({ data: created }) } });
    const result = await createLayoutProject({ serviceClient: client, userId: USER, input: { title: '  Jetty at dusk ' } });

    expect(result).toMatchObject({ ok: true, status: 201 });
    const { args } = rpcCalls[0]!;
    expect(args).toMatchObject({
      p_user_id: USER,
      p_title: 'Jetty at dusk',
      p_create_key: null,
      p_actor: 'user',
      p_max_projects: LAYOUT_STORAGE_LIMITS.projectsPerAccount,
      p_account_bytes: LAYOUT_STORAGE_LIMITS.accountBytes,
      p_summary: { scenes: 1, shots: 1, subjects: 0 },
    });
    expect((args.p_doc as LayoutDoc).name).toBe('Jetty at dusk');
    expect(validateLayoutDoc(args.p_doc)).toEqual([]);
    expect(result.ok && result.body.layout).toMatchObject({ id: PROJECT, title: 'Jetty at dusk', docVersion: 1 });
    // A write never goes out through a table.
    expect(tableCalls).toEqual([]);
  });

  it('stores a document that is a layout, under its own name when no title is given', async () => {
    const { client, rpcCalls } = fakeLayoutSupabase({ rpc: { create_layout_project: () => ({ data: created }) } });
    const doc = staged('The crossing');
    const result = await createLayoutProject({ serviceClient: client, userId: USER, input: { doc }, actor: 'agent' });
    expect(rpcCalls[0]!.args).toMatchObject({ p_title: 'The crossing', p_doc: doc, p_actor: 'agent' });
    expect(result.ok && result.body.layout.summary).toEqual({ scenes: 1, shots: 1, subjects: 1 });
  });

  it('refuses a document that is not a layout, with the validator’s own findings, and calls nothing', async () => {
    const { client, rpcCalls } = fakeLayoutSupabase();
    const broken = staged() as unknown as { scenes: Array<{ shots: Array<{ camera: { rig: string } }> }> };
    broken.scenes[0]!.shots[0]!.camera.rig = 'unicycle';
    const result = await createLayoutProject({ serviceClient: client, userId: USER, input: { doc: broken } });
    expect(result).toMatchObject({ ok: false, status: 422, body: { code: 'LAYOUT_INVALID' } });
    expect(!result.ok && (result.body.issues as Array<{ path: string }>)[0]!.path).toMatch(/camera\.rig$/u);
    for (const doc of [null, 'a layout', [staged()], 7]) {
      expect(await createLayoutProject({ serviceClient: client, userId: USER, input: { doc } })).toMatchObject({
        status: 400,
        body: { code: 'LAYOUT_REQUEST_INVALID' },
      });
    }
    expect(rpcCalls).toEqual([]);
  });

  it('refuses a title that is not 1 to 60 characters of plain text', async () => {
    const { client, rpcCalls } = fakeLayoutSupabase();
    for (const title of ['', '   ', 'a'.repeat(61), '<b>bold</b>', 'two\nlines', 7, null]) {
      expect(await createLayoutProject({ serviceClient: client, userId: USER, input: { title } })).toMatchObject({
        status: 400,
        body: { code: 'LAYOUT_REQUEST_INVALID' },
      });
    }
    expect(rpcCalls).toEqual([]);
  });

  it('refuses a document nested deeper than a layout can be as not a layout, and not with a stack overflow', async () => {
    const { client, rpcCalls } = fakeLayoutSupabase();
    // Small to send (well under the body's cap) and tens of thousands of levels deep: counting
    // its bytes followed it all the way down, before the validator had seen it.
    let deep: unknown = 0;
    for (let level = 0; level < 50_000; level++) deep = [deep];
    const result = await createLayoutProject({ serviceClient: client, userId: USER, input: { doc: { ...staged(), padding: deep } } });
    expect(result).toMatchObject({ ok: false, status: 422, body: { code: 'LAYOUT_INVALID' } });
    expect(rpcCalls).toEqual([]);
  });

  it('refuses a document over the size cap before validating it', async () => {
    const { client, rpcCalls } = fakeLayoutSupabase();
    const result = await createLayoutProject({
      serviceClient: client,
      userId: USER,
      input: { doc: { ...staged(), padding: 'x'.repeat(LAYOUT_STORAGE_LIMITS.docBytes) } },
    });
    expect(result).toMatchObject({
      ok: false,
      status: 413,
      body: { code: 'LAYOUT_TOO_LARGE', limit: LAYOUT_STORAGE_LIMITS.docBytes },
    });
    expect(rpcCalls).toEqual([]);
  });

  it('refuses a document of very small numbers that is short to send and long to store: 413, never a storage failure', async () => {
    const { client, rpcCalls } = fakeLayoutSupabase();
    // 10,000 numbers of six characters each: 70 KB of JSON, and 3.3 MB as jsonb writes them.
    const doc = { ...staged(), padding: Array.from({ length: 10_000 }, () => 5e-324) };
    expect(JSON.stringify(doc).length).toBeLessThan(100_000);
    const result = await createLayoutProject({ serviceClient: client, userId: USER, input: { doc } });
    expect(result).toMatchObject({ ok: false, status: 413, body: { code: 'LAYOUT_TOO_LARGE', limit: LAYOUT_STORAGE_LIMITS.docBytes } });
    expect(!result.ok && result.body.bytes).toBeGreaterThan(3_000_000);
    expect(rpcCalls).toEqual([]);
  });

  it('answers 413 if the tables\' own size check ever refuses a document, not 500', async () => {
    const refusedByCheck = {
      code: '23514',
      message: 'new row for relation "layout_projects" violates check constraint "layout_projects_doc_bytes_check"',
    };
    const { client } = fakeLayoutSupabase({ rpc: { create_layout_project: () => ({ error: refusedByCheck }) } });
    expect(await createLayoutProject({ serviceClient: client, userId: USER, input: {} })).toMatchObject({
      status: 413,
      body: { code: 'LAYOUT_TOO_LARGE' },
    });
    // Another check failing is still a failure of ours.
    const other = { code: '23514', message: 'violates check constraint "layout_projects_title_is_doc_name"' };
    const second = fakeLayoutSupabase({ rpc: { create_layout_project: () => ({ error: other }) } });
    expect(await createLayoutProject({ serviceClient: second.client, userId: USER, input: {} })).toMatchObject({ status: 500 });
  });

  const KEY = '5e500000-0000-4000-8000-000000000005';

  it('sends the key its client made for this layout, so a repeat finds the layout already made', async () => {
    const { client, rpcCalls } = fakeLayoutSupabase({ rpc: { create_layout_project: () => ({ data: created }) } });
    const result = await createLayoutProject({ serviceClient: client, userId: USER, input: { createKey: KEY.toUpperCase() } });
    expect(result).toMatchObject({ ok: true, status: 201 });
    expect(rpcCalls[0]!.args.p_create_key).toBe(KEY);
    expect(result.ok && 'replayed' in result.body).toBe(false);
  });

  it('answers the layout a key already made, as it is stored now, and says it is a repeat', async () => {
    const stored = staged('Made the first time');
    const exists = {
      status: 'exists',
      id: PROJECT,
      title: 'Made the first time',
      doc: stored,
      doc_version: 3,
      summary: { scenes: 1, shots: 1, subjects: 1 },
      created_at: '2026-12-20T08:00:00+00:00',
      updated_at: '2026-12-20T08:20:00+00:00',
    };
    const { client } = fakeLayoutSupabase({ rpc: { create_layout_project: () => ({ data: exists }) } });
    const result = await createLayoutProject({
      serviceClient: client,
      userId: USER,
      input: { createKey: KEY, title: 'Sent the second time', doc: staged('Sent the second time') },
    });
    expect(result).toEqual({
      ok: true,
      status: 200,
      body: {
        layout: {
          id: PROJECT,
          title: 'Made the first time',
          docVersion: 3,
          summary: { scenes: 1, shots: 1, subjects: 1 },
          createdAt: '2026-12-20T08:00:00+00:00',
          updatedAt: '2026-12-20T08:20:00+00:00',
          doc: stored,
        },
        replayed: true,
      },
    });
  });

  it('refuses a key that is not a UUID rather than create without one', async () => {
    const { client, rpcCalls } = fakeLayoutSupabase();
    for (const createKey of ['', 'first-layout', '5e500000-0000-4000-8000', 7, {}]) {
      expect(await createLayoutProject({ serviceClient: client, userId: USER, input: { createKey } })).toMatchObject({
        status: 400,
        body: { code: 'LAYOUT_REQUEST_INVALID' },
      });
    }
    expect(rpcCalls).toEqual([]);
  });

  it('says so when the account’s layouts fill their storage', async () => {
    const full = { status: 'budget', bytes: 100_400_000, limit: LAYOUT_STORAGE_LIMITS.accountBytes };
    const { client } = fakeLayoutSupabase({ rpc: { create_layout_project: () => ({ data: full }) } });
    expect(await createLayoutProject({ serviceClient: client, userId: USER, input: {} })).toMatchObject({
      ok: false,
      status: 413,
      body: { code: 'LAYOUT_STORAGE_FULL', limit: LAYOUT_STORAGE_LIMITS.accountBytes },
    });
  });

  it('says so when the account holds as many layouts as it may', async () => {
    const { client } = fakeLayoutSupabase({ rpc: { create_layout_project: () => ({ data: { status: 'limit', count: 50 } }) } });
    expect(await createLayoutProject({ serviceClient: client, userId: USER, input: {} })).toMatchObject({
      ok: false,
      status: 409,
      body: { code: 'LAYOUT_LIMIT_REACHED', limit: LAYOUT_STORAGE_LIMITS.projectsPerAccount },
    });
  });

  it('answers 500 when the function fails or answers something it should not', async () => {
    for (const rpc of [() => ({ error: { message: 'boom' } }), () => ({ data: { status: 'saved' } }), () => ({ data: null })]) {
      const { client } = fakeLayoutSupabase({ rpc: { create_layout_project: rpc } });
      expect(await createLayoutProject({ serviceClient: client, userId: USER, input: {} })).toMatchObject({
        status: 500,
        body: { code: 'LAYOUT_STORAGE_FAILED' },
      });
    }
  });
});

describe('saving', () => {
  const saved = (version: number, coalesced = false) => ({
    status: 'saved',
    doc_version: version,
    updated_at: '2026-12-20T09:30:00+00:00',
    revision_id: REVISION,
    coalesced,
  });
  const clients = (rpc: (args: Record<string, unknown>) => { data?: unknown; error?: unknown }, stored = row()) => {
    const user = fakeLayoutSupabase({ tables: { layout_projects: () => ({ data: [stored] }) } });
    const service = fakeLayoutSupabase({ rpc: { save_layout_project: rpc } });
    return { user, service };
  };
  const save = (
    { user, service }: ReturnType<typeof clients>,
    input: Record<string, unknown>,
    actor?: 'user' | 'assistant' | 'agent',
  ) =>
    saveLayoutProject({
      supabase: user.client,
      serviceClient: service.client,
      userId: USER,
      projectId: PROJECT,
      input,
      ...(actor ? { actor } : {}),
    });

  it('writes the document from the version the caller saw, as a save the creator’s next can join', async () => {
    const both = clients(() => ({ data: saved(5, true) }));
    const doc = staged();
    const result = await save(both, { docVersion: 4, doc });

    expect(result).toEqual({
      ok: true,
      status: 200,
      body: {
        layout: {
          id: PROJECT,
          title: 'Jetty at dusk',
          docVersion: 5,
          summary: { scenes: 1, shots: 1, subjects: 1 },
          createdAt: '2026-12-20T08:00:00+00:00',
          updatedAt: '2026-12-20T09:30:00+00:00',
        },
        revisionId: REVISION,
        coalesced: true,
      },
    });
    expect(both.service.rpcCalls).toEqual([
      {
        name: 'save_layout_project',
        args: {
          p_user_id: USER,
          p_project_id: PROJECT,
          p_expected_version: 4,
          p_title: 'Jetty at dusk',
          p_doc: doc,
          p_summary: { scenes: 1, shots: 1, subjects: 1 },
          p_actor: 'user',
          p_kind: 'save',
          p_coalesce_seconds: LAYOUT_STORAGE_LIMITS.revisionCoalesceSeconds,
          p_keep_revisions: LAYOUT_STORAGE_LIMITS.revisionsKept,
          p_keep_revision_bytes: LAYOUT_STORAGE_LIMITS.revisionBytesKept,
          p_account_bytes: LAYOUT_STORAGE_LIMITS.accountBytes,
        },
      },
    ]);
    // The row is read as the caller, and without its document when the save brings one.
    expect(both.user.tableCalls[0]).toMatchObject({ filters: [['id', PROJECT], ['user_id', USER]] });
    expect(both.user.tableCalls[0]!.columns).not.toMatch(/\bdoc\b(?!_)/u);
    expect(both.service.tableCalls).toEqual([]);
  });

  it.each(['assistant', 'agent'] as const)('asks for a revision of its own when the %s saves', async (actor) => {
    const both = clients(() => ({ data: saved(5) }));
    await save(both, { docVersion: 4, doc: staged() }, actor);
    expect(both.service.rpcCalls[0]!.args).toMatchObject({ p_actor: actor, p_coalesce_seconds: 0 });
  });

  it('says where the layout is when it has moved on, and writes nothing more', async () => {
    const both = clients(() => ({ data: { status: 'conflict', doc_version: 9, updated_at: '2026-12-20T09:10:00+00:00' } }));
    expect(await save(both, { docVersion: 4, doc: staged() })).toEqual({
      ok: false,
      status: 409,
      body: {
        error: 'The layout has newer changes. Reload it and try again.',
        code: 'LAYOUT_VERSION_CONFLICT',
        docVersion: 9,
        updatedAt: '2026-12-20T09:10:00+00:00',
      },
    });
  });

  // A save lands and its answer is lost; the studio sends it again from the version before. The
  // function knows its own save (the layout is one version on and holds exactly this document)
  // and answers saved, so the creator is not told someone else changed their layout.
  it('answers a save that had already landed as saved, where the layout is, and says it is a repeat', async () => {
    const both = clients(() => ({ data: { ...saved(5), replayed: true } }));
    const result = await save(both, { docVersion: 4, doc: staged() });
    expect(result).toMatchObject({
      ok: true,
      status: 200,
      body: { layout: { id: PROJECT, docVersion: 5 }, revisionId: REVISION, coalesced: false, replayed: true },
    });
    // An ordinary save says nothing of it.
    const plain = await save(clients(() => ({ data: saved(5) })), { docVersion: 4, doc: staged() });
    expect(plain.ok && 'replayed' in plain.body).toBe(false);
  });

  it('says so when the account’s layouts fill their storage, and when the tables refuse the size', async () => {
    const full = clients(() => ({ data: { status: 'budget', bytes: 100_400_000, limit: LAYOUT_STORAGE_LIMITS.accountBytes } }));
    expect(await save(full, { docVersion: 4, doc: staged() })).toMatchObject({
      ok: false,
      status: 413,
      body: { code: 'LAYOUT_STORAGE_FULL', limit: LAYOUT_STORAGE_LIMITS.accountBytes },
    });
    const check = clients(() => ({
      error: { code: '23514', message: 'violates check constraint "layout_project_revisions_doc_bytes_check"' },
    }));
    expect(await save(check, { docVersion: 4, doc: staged() })).toMatchObject({ status: 413, body: { code: 'LAYOUT_TOO_LARGE' } });
  });

  it('renames a layout by its title alone: the stored document, with the new name', async () => {
    const both = clients(() => ({ data: saved(5) }));
    const result = await save(both, { docVersion: 4, title: 'Jetty at dawn' });
    expect(result.ok && result.body.layout.title).toBe('Jetty at dawn');
    expect(both.user.tableCalls[0]!.columns).toMatch(/\bdoc\b(?!_)/u);
    expect(both.service.rpcCalls[0]!.args).toMatchObject({
      p_title: 'Jetty at dawn',
      p_doc: { ...staged(), name: 'Jetty at dawn' },
    });
  });

  // A title and a document together are a save of that document under that name: from a version
  // behind, the function judges it, and can only call it a repeat if the layout holds exactly both.
  it('sends a title with a document from a version behind to the function, which answers a repeat or a conflict', async () => {
    const sent = { docVersion: 3, doc: staged('Old name'), title: 'New name' };
    const landed = clients(() => ({ data: { ...saved(4), replayed: true } }));
    expect(await save(landed, sent)).toMatchObject({ ok: true, body: { replayed: true, layout: { title: 'New name', docVersion: 4 } } });
    expect(landed.service.rpcCalls[0]!.args).toMatchObject({ p_expected_version: 3, p_title: 'New name', p_doc: { ...staged(), name: 'New name' } });
    const moved = clients(() => ({ data: { status: 'conflict', doc_version: 4, updated_at: '2026-12-20T09:10:00+00:00' } }));
    expect(await save(moved, sent)).toMatchObject({ ok: false, status: 409, body: { docVersion: 4 } });
  });

  // Another tab changed the document and this one, still at the version before, sends only a name.
  // The document of a rename is read from the stored row, so the function, which calls a save it
  // finds already stored a repeat, would compare that document with itself and answer saved. This
  // tab would then hold the new version with its old document, and its next save would put the
  // old document over the other tab's work.
  it('refuses a rename from a version behind, even to the name the layout already has, and calls nothing', async () => {
    for (const title of ['Jetty at dawn', 'Jetty at dusk']) {
      const both = clients(() => ({ data: { ...saved(4), replayed: true } }));
      expect(await save(both, { docVersion: 3, title })).toEqual({
        ok: false,
        status: 409,
        body: {
          error: 'The layout has newer changes. Reload it and try again.',
          code: 'LAYOUT_VERSION_CONFLICT',
          docVersion: 4,
          updatedAt: '2026-12-20T09:00:00+00:00',
        },
      });
      expect(both.service.rpcCalls).toEqual([]);
    }
  });

  it('still lets the function judge a save that carries its document, from whatever version', async () => {
    const both = clients(() => ({ data: { ...saved(4), replayed: true } }));
    expect(await save(both, { docVersion: 3, doc: staged() })).toMatchObject({ ok: true, body: { replayed: true } });
    expect(both.service.rpcCalls[0]!.args).toMatchObject({ p_expected_version: 3 });
  });

  it('gives a document the title sent with it', async () => {
    const both = clients(() => ({ data: saved(5) }));
    await save(both, { docVersion: 4, doc: staged('Old name'), title: 'New name' });
    expect(both.service.rpcCalls[0]!.args).toMatchObject({ p_title: 'New name' });
    expect((both.service.rpcCalls[0]!.args.p_doc as LayoutDoc).name).toBe('New name');
  });

  it('refuses a save with no version, or with nothing to save, before reading anything', async () => {
    const both = clients(() => ({ data: saved(5) }));
    for (const input of [{ doc: staged() }, { docVersion: 0, doc: staged() }, { docVersion: '4', doc: staged() }, { docVersion: 4 }]) {
      expect(await save(both, input)).toMatchObject({ status: 400, body: { code: 'LAYOUT_REQUEST_INVALID' } });
    }
    expect(both.user.tableCalls).toEqual([]);
    expect(both.service.rpcCalls).toEqual([]);
  });

  it('refuses a document that is not a layout and leaves the stored one alone', async () => {
    const both = clients(() => ({ data: saved(5) }));
    const fast = staged() as unknown as { scenes: Array<{ blocking: Array<{ tracks: Array<{ marks: Array<{ position: { x: number } }> }> }> }> };
    fast.scenes[0]!.blocking[0]!.tracks[0]!.marks[1]!.position.x = 400;
    expect(await save(both, { docVersion: 4, doc: fast })).toMatchObject({ status: 422, body: { code: 'LAYOUT_INVALID' } });
    expect(both.service.rpcCalls).toEqual([]);
  });

  it('answers 404 for a layout that is not the caller’s, whichever side finds out', async () => {
    const unseen = { user: fakeLayoutSupabase(), service: fakeLayoutSupabase() };
    expect(await save(unseen, { docVersion: 4, doc: staged() })).toMatchObject({ status: 404 });
    expect(unseen.service.rpcCalls).toEqual([]);
    // Deleted between the read and the write: the function says so.
    const gone = clients(() => ({ data: { status: 'not_found' } }));
    expect(await save(gone, { docVersion: 4, doc: staged() })).toMatchObject({ status: 404, body: { code: 'LAYOUT_NOT_FOUND' } });
  });
});

describe('deleting', () => {
  it('deletes the caller’s layout as the service role, by both ids', async () => {
    const { client, tableCalls, rpcCalls } = fakeLayoutSupabase({ rpc: { delete_layout_project: () => ({ data: { status: 'deleted' } }) } });
    expect(await deleteLayoutProject({ serviceClient: client, userId: USER, projectId: PROJECT })).toEqual({
      ok: true,
      status: 200,
      body: { deleted: true },
    });
    // Through the function, which takes the account's lock: a plain delete of the row does not.
    expect(rpcCalls).toEqual([{ name: 'delete_layout_project', args: { p_user_id: USER, p_project_id: PROJECT } }]);
    expect(tableCalls).toEqual([]);
  });

  it('answers 404 when nothing was deleted', async () => {
    const { client, rpcCalls } = fakeLayoutSupabase({ rpc: { delete_layout_project: () => ({ data: { status: 'not_found' } }) } });
    expect(await deleteLayoutProject({ serviceClient: client, userId: USER, projectId: PROJECT })).toMatchObject({ status: 404 });
    expect(await deleteLayoutProject({ serviceClient: client, userId: USER, projectId: 'nope' })).toMatchObject({ status: 404 });
    expect(rpcCalls).toHaveLength(1);
  });

  it.each([
    ['an error', { error: { message: 'boom' } }],
    ['no answer', { data: null }],
    ['an answer it does not know', { data: { status: 'maybe' } }],
  ])('does not say that a layout is deleted on %s', async (_what, answer) => {
    const { client } = fakeLayoutSupabase({ rpc: { delete_layout_project: () => answer } });
    expect(await deleteLayoutProject({ serviceClient: client, userId: USER, projectId: PROJECT })).toMatchObject({ ok: false, status: 500 });
  });
});

describe('history', () => {
  const revision = (overrides: Record<string, unknown> = {}) => ({
    id: REVISION,
    actor: 'assistant',
    kind: 'save',
    title: 'Jetty at dusk',
    doc_version: 3,
    save_count: 1,
    summary: { scenes: 1, shots: 2, subjects: 3 },
    created_at: '2026-12-20T08:30:00+00:00',
    updated_at: '2026-12-20T08:31:00+00:00',
    ...overrides,
  });

  it('lists a layout’s revisions, newest first, without their documents', async () => {
    const { client, tableCalls } = fakeLayoutSupabase({
      tables: { layout_projects: () => ({ data: [{ id: PROJECT }] }), layout_project_revisions: () => ({ data: [revision()] }) },
    });
    const result = await listLayoutProjectHistory({ supabase: client, userId: USER, projectId: PROJECT });
    expect(result.ok && result.body.history).toEqual([
      {
        id: REVISION,
        actor: 'assistant',
        kind: 'save',
        title: 'Jetty at dusk',
        docVersion: 3,
        saveCount: 1,
        summary: { scenes: 1, shots: 2, subjects: 3 },
        createdAt: '2026-12-20T08:30:00+00:00',
        updatedAt: '2026-12-20T08:31:00+00:00',
      },
    ]);
    expect(tableCalls[1]).toMatchObject({
      table: 'layout_project_revisions',
      filters: [['project_id', PROJECT], ['user_id', USER]],
      order: ['doc_version', { ascending: false }],
      limit: LAYOUT_STORAGE_LIMITS.revisionsKept,
    });
    expect(tableCalls[1]!.columns).not.toMatch(/\bdoc\b(?!_)/u);
  });

  it('answers 404 for a layout that is not the caller’s, not an empty history', async () => {
    const { client, tableCalls } = fakeLayoutSupabase();
    expect(await listLayoutProjectHistory({ supabase: client, userId: USER, projectId: PROJECT })).toMatchObject({ status: 404 });
    expect(tableCalls.map((call) => call.table)).toEqual(['layout_projects']);
  });

  const restoredAnswer = { status: 'saved', doc_version: 5, updated_at: 'later', revision_id: 'new', coalesced: false };
  const restore = (stored: unknown, rpc: () => { data?: unknown; error?: unknown } = () => ({ data: restoredAnswer })) => {
    const user = fakeLayoutSupabase({
      tables: {
        layout_projects: () => ({ data: [row({ doc: undefined })] }),
        layout_project_revisions: () => ({ data: stored === null ? [] : [{ id: REVISION, doc: stored }] }),
      },
    });
    const service = fakeLayoutSupabase({ rpc: { save_layout_project: rpc } });
    return {
      user,
      service,
      run: (input: Record<string, unknown> = { docVersion: 4 }, entryId = REVISION) =>
        restoreLayoutProjectRevision({
          supabase: user.client,
          serviceClient: service.client,
          userId: USER,
          projectId: PROJECT,
          entryId,
          input,
        }),
    };
  };

  it('restores a revision as a save of its document that no later save joins, and answers the document', async () => {
    const old = staged('Jetty, first pass');
    const { run, service, user } = restore(old);
    const result = await run();
    expect(result.ok && result.body).toMatchObject({
      layout: { id: PROJECT, title: 'Jetty, first pass', docVersion: 5, doc: old },
      coalesced: false,
    });
    expect(service.rpcCalls[0]!.args).toMatchObject({
      p_expected_version: 4,
      p_kind: 'restore',
      p_actor: 'user',
      p_doc: old,
      p_title: 'Jetty, first pass',
    });
    expect(user.tableCalls[1]).toMatchObject({
      table: 'layout_project_revisions',
      filters: [['id', REVISION], ['project_id', PROJECT], ['user_id', USER]],
    });
  });

  it('holds a stored revision to today’s validator before putting it back', async () => {
    // A document saved before a rule existed: here, a track without its count of marks.
    const old = staged() as unknown as { scenes: Array<{ blocking: Array<{ tracks: Array<Record<string, unknown>> }> }> };
    delete old.scenes[0]!.blocking[0]!.tracks[0]!.markSeq;
    const { run, service } = restore(old);
    expect(await run()).toMatchObject({ status: 422, body: { code: 'LAYOUT_INVALID' } });
    expect(service.rpcCalls).toEqual([]);
  });

  it('answers 404 for a revision that is gone or is no id, and 409 when the layout has moved on', async () => {
    expect(await restore(null).run()).toMatchObject({ status: 404, body: { code: 'LAYOUT_REVISION_NOT_FOUND' } });
    expect(await restore(staged()).run({ docVersion: 4 }, 'latest')).toMatchObject({
      status: 404,
      body: { code: 'LAYOUT_REVISION_NOT_FOUND' },
    });
    expect(await restore(staged()).run({})).toMatchObject({ status: 400 });
    const moved = restore(staged(), () => ({ data: { status: 'conflict', doc_version: 8, updated_at: 'now' } }));
    expect(await moved.run()).toMatchObject({ status: 409, body: { code: 'LAYOUT_VERSION_CONFLICT', docVersion: 8 } });
  });
});
