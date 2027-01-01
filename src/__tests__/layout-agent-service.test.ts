// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { createLayoutFromOps, editLayoutWithOps, findLandedLayoutBatch } from '@/lib/layout-agent-service';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { applyLayoutOps } from '@/lib/layout-ops';
import { LAYOUT_STORAGE_LIMITS } from '@/lib/layout-projects';

import {
  LAYOUT_TEST_PROJECT as PROJECT,
  LAYOUT_TEST_REVISION as REVISION,
  LAYOUT_TEST_USER as USER,
  fakeLayoutSupabase,
  type FakeTableCall,
} from './fixtures/layout-fake-supabase';

vi.mock('@/lib/backend-logger', () => ({ logBackendError: vi.fn() }));

const KEY = '5e500000-0000-4000-8000-000000000005';
const place = { op: 'add_entity', sceneId: 'sc1', entityId: 'ana', assetId: 'person.woman', x: 0, z: 0, label: 'Ana' };
const walk = { op: 'add_mark', shotId: 'sh1', entityId: 'ana', mark: { time: 3, x: 2, z: 0, gait: 'walk' } };
const tooFast = { op: 'add_mark', shotId: 'sh1', entityId: 'ana', mark: { time: 1, x: 300, z: 0, gait: 'run' } };
const after = (doc: LayoutDoc, ...ops: unknown[]): LayoutDoc => {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
/** As it comes back from the database: other objects, keys in an order of jsonb's own. */
const stored = (doc: LayoutDoc): LayoutDoc => {
  const sorted = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(sorted)
      : typeof value === 'object' && value !== null
        ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.length - b.length || (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)]))
        : value;
  return sorted(JSON.parse(JSON.stringify(doc))) as LayoutDoc;
};

const V4 = stored(after(createLayoutDoc({ name: 'Jetty' }), place));

/**
 * A database with one layout and its history, whose save function is the migration's rule: the
 * version named, or one behind with exactly what is stored.
 */
function database(layout: { version: number; doc: LayoutDoc }, history: Record<number, LayoutDoc> = {}, lastActor = 'agent') {
  const row = () => ({
    id: PROJECT, title: layout.doc.name, doc_version: layout.version, summary: { scenes: 1, shots: 1, subjects: 1 },
    created_at: '2026-12-20T08:00:00+00:00', updated_at: '2026-12-20T09:00:00+00:00', doc: layout.doc,
  });
  const only = (call: FakeTableCall, column: string) => call.filters.find(([name]) => name === column)?.[1];
  const user = fakeLayoutSupabase({
    tables: {
      layout_projects: () => ({ data: [row()] }),
      layout_project_revisions: (call) => {
        // The newest revision: who changed the layout last, and when.
        if (call.order) return { data: [{ doc_version: layout.version, actor: lastActor, updated_at: '2026-12-20T09:00:00+00:00' }] };
        const doc = history[only(call, 'doc_version') as number];
        return { data: doc ? [{ doc }] : [] };
      },
    },
  });
  const canonical = (doc: unknown) => JSON.stringify(stored(doc as LayoutDoc));
  const service = fakeLayoutSupabase({
    rpc: {
      save_layout_project: (args) => {
        const saved = { status: 'saved', updated_at: '2026-12-20T09:30:00+00:00', revision_id: REVISION, coalesced: false };
        if (args.p_expected_version === layout.version) return { data: { ...saved, doc_version: layout.version + 1 } };
        if (args.p_expected_version === layout.version - 1 && canonical(args.p_doc) === canonical(layout.doc) && args.p_title === layout.doc.name) {
          return { data: { ...saved, doc_version: layout.version, replayed: true } };
        }
        return { data: { status: 'conflict', doc_version: layout.version, updated_at: '2026-12-20T09:00:00+00:00' } };
      },
    },
  });
  const edit = (input: { docVersion: number; ops: unknown[]; title?: string; joinSeconds?: number }) =>
    editLayoutWithOps({ supabase: user.client, serviceClient: service.client, userId: USER, projectId: PROJECT, actor: 'agent', ...input });
  return { user, service, edit };
}

describe('an edit by operations', () => {
  it('applies the batch to the stored document and saves it as the agent’s own revision', async () => {
    const { edit, service, user } = database({ version: 4, doc: V4 });
    const result = await edit({ docVersion: 4, ops: [walk] });

    expect(result).toMatchObject({ ok: true, replayed: false, layout: { id: PROJECT, docVersion: 5 }, applied: ['Marked ana at 3s (walk)'] });
    expect(result.ok && result.layout.doc).toEqual(after(V4, walk));
    expect(service.rpcCalls).toHaveLength(1);
    expect(service.rpcCalls[0]!.args).toMatchObject({
      p_user_id: USER,
      p_project_id: PROJECT,
      p_expected_version: 4,
      p_doc: after(V4, walk),
      p_actor: 'agent',
      p_kind: 'save',
      // A revision of its own unless its caller says it may join the one before.
      p_coalesce_seconds: 0,
      p_account_bytes: LAYOUT_STORAGE_LIMITS.accountBytes,
    });
    // Read as the account, by its id, whatever client it is given.
    for (const call of user.tableCalls) expect(call.filters).toContainEqual(['user_id', USER]);
  });

  it('is whole or nothing: a refused batch names the operation and writes nothing', async () => {
    const { edit, service } = database({ version: 4, doc: V4 });
    const result = await edit({ docVersion: 4, ops: [walk, tooFast] });
    expect(result).toMatchObject({ ok: false, kind: 'operations' });
    expect(!result.ok && result.kind === 'operations' && result.errors[0]).toMatchObject({ index: 1, op: 'add_mark' });
    expect(service.rpcCalls).toEqual([]);
  });

  it('renames, with a batch or alone', async () => {
    const { edit, service } = database({ version: 4, doc: V4 });
    const result = await edit({ docVersion: 4, ops: [], title: 'Pier' });
    expect(result).toMatchObject({ ok: true, layout: { title: 'Pier', doc: { name: 'Pier' } } });
    expect(service.rpcCalls[0]!.args).toMatchObject({ p_title: 'Pier', p_doc: { ...V4, name: 'Pier' } });
  });
});

describe('an edit sent twice', () => {
  const V5 = stored(after(V4, walk));

  it('reads the history as the account: on a service-role client that filter is the only wall', async () => {
    // From one behind, where another change moved it on: the version's own document, then who did it.
    const other = stored(after(V4, { op: 'move_entity', entityId: 'ana', x: 9 }));
    const { edit, user } = database({ version: 5, doc: other }, { 4: V4, 5: other }, 'user');
    await edit({ docVersion: 4, ops: [walk] });
    const history = user.tableCalls.filter((call) => call.table === 'layout_project_revisions');
    expect(history.map((call) => (call.order ? 'newest' : 'by version'))).toEqual(['by version', 'newest']);
    for (const call of user.tableCalls) {
      expect(call.filters, call.table).toContainEqual(['user_id', USER]);
      expect(call.filters, call.table).toContainEqual([call.table === 'layout_projects' ? 'id' : 'project_id', PROJECT]);
    }
  });

  it('answers the edit that had landed, from the version it was made for, and writes nothing', async () => {
    const { edit, service } = database({ version: 5, doc: V5 }, { 4: V4, 5: V5 });
    const result = await edit({ docVersion: 4, ops: [walk] });
    expect(result).toMatchObject({ ok: true, replayed: true, layout: { docVersion: 5 } });
    expect(result.ok && stored(result.layout.doc)).toEqual(V5);
    expect(service.rpcCalls[0]!.args).toMatchObject({ p_expected_version: 4 });
  });

  it('is a conflict when it was another change that moved the layout on, and says whose and when', async () => {
    const other = stored(after(V4, { op: 'move_entity', entityId: 'ana', x: 9 }));
    const { edit } = database({ version: 5, doc: other }, { 4: V4, 5: other }, 'user');
    for (const ops of [[walk], [tooFast]]) {
      expect(await edit({ docVersion: 4, ops })).toEqual({
        ok: false,
        kind: 'conflict',
        // The layout as it is, for its caller to see what it holds.
        layout: expect.objectContaining({ id: PROJECT, docVersion: 5, doc: other }),
        lastChange: { actor: 'user', at: '2026-12-20T09:00:00+00:00' },
      });
    }
  });

  // Edits joined into one revision leave only the last document: the version the second was made
  // for is gone, so it cannot be told from another change. It is still never applied twice.
  it('is a conflict that shows the edit there, when the version it was made for has been joined away', async () => {
    const { edit, service } = database({ version: 5, doc: V5 }, { 5: V5 });
    const result = await edit({ docVersion: 4, ops: [walk] });
    expect(result).toMatchObject({ ok: false, kind: 'conflict', layout: { docVersion: 5, doc: V5 }, lastChange: { actor: 'agent' } });
    expect(service.rpcCalls).toEqual([]);
  });

  it('is a conflict from further back, or from a version not reached', async () => {
    const { edit, service } = database({ version: 5, doc: V5 }, { 5: V5 });
    for (const docVersion of [2, 6]) {
      expect(await edit({ docVersion, ops: [walk] }), String(docVersion)).toMatchObject({ kind: 'conflict', layout: { docVersion: 5 } });
    }
    expect(service.rpcCalls).toEqual([]);
  });

  it('asks to join the revision before only when its caller allows it', async () => {
    const { edit, service } = database({ version: 4, doc: V4 });
    await edit({ docVersion: 4, ops: [walk], joinSeconds: 60 });
    expect(service.rpcCalls[0]!.args).toMatchObject({ p_actor: 'agent', p_coalesce_seconds: 60 });
  });
});

describe('a layout made by operations', () => {
  const created = { status: 'created', id: PROJECT, doc_version: 1, created_at: 'a', updated_at: 'a' };
  const create = (answer: unknown, input: { ops?: unknown[]; title?: string } = {}) => {
    const service = fakeLayoutSupabase({ rpc: { create_layout_project: () => ({ data: answer }) } });
    return { service, result: createLayoutFromOps({ serviceClient: service.client, userId: USER, createKey: KEY, actor: 'agent', ...input }) };
  };

  it('needs no key: without one it is a new layout each time', async () => {
    const service = fakeLayoutSupabase({ rpc: { create_layout_project: () => ({ data: created }) } });
    expect(await createLayoutFromOps({ serviceClient: service.client, userId: USER, actor: 'agent' })).toMatchObject({ ok: true, replayed: false });
    expect(service.rpcCalls[0]!.args).toMatchObject({ p_create_key: null });
  });

  it('is stored with its first batch, its title and its key, as the agent’s', async () => {
    const { service, result } = create(created, { title: 'Jetty', ops: [place, walk] });
    expect(await result).toMatchObject({ ok: true, replayed: false, layout: { id: PROJECT, title: 'Jetty', docVersion: 1 }, applied: ['Placed Ana', 'Marked ana at 3s (walk)'] });
    expect(service.rpcCalls[0]!.args).toMatchObject({ p_create_key: KEY, p_title: 'Jetty', p_actor: 'agent', p_doc: { ...after(createLayoutDoc(), place, walk), name: 'Jetty' } });
  });

  it('is not made at all when its first batch is refused', async () => {
    const { service, result } = create(created, { ops: [place, tooFast] });
    expect(await result).toMatchObject({ ok: false, kind: 'operations', errors: [{ index: 1, op: 'add_mark' }] });
    expect(service.rpcCalls).toEqual([]);
  });

  it('asked for again with its key, is the layout as it is stored, with nothing said to be applied', async () => {
    const now = { ...created, status: 'exists', title: 'Later name', doc: V4, doc_version: 7, summary: {} };
    expect(await create(now, { ops: [place] }).result).toMatchObject({ ok: true, replayed: true, applied: [], layout: { title: 'Later name', docVersion: 7, doc: V4 } });
  });
});

describe('whether a batch is what took a layout on', () => {
  const V5 = stored(after(V4, walk));
  const asked = (history: Record<number, LayoutDoc>, ops: unknown[], failing = false) => {
    const { user } = database({ version: 6, doc: V5 }, history);
    if (failing) user.client.from = (() => ({ select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: new Error('down') }) }) }) }) }) })) as never;
    return { user, answer: findLandedLayoutBatch({ supabase: user.client, userId: USER, projectId: PROJECT, base: V4, docVersion: 4, ops }) };
  };

  it('is told by what the next version holds: the very document the batch gives, in whatever order its keys come back', async () => {
    const { user, answer } = asked({ 5: V5 }, [walk]);
    expect(await answer).toMatchObject({ state: 'landed', doc: after(V4, walk) });
    expect((await answer as { applied: string[] }).applied.length).toBe(1);
    // Read as the account, at the version asked about, whatever the layout has moved on to since.
    const [read] = user.tableCalls.filter((call) => call.table === 'layout_project_revisions');
    expect(read!.filters).toEqual(expect.arrayContaining([['user_id', USER], ['project_id', PROJECT], ['doc_version', 5]]));
  });

  it('is not, where the next version holds something else, nothing, or a batch the version refuses', async () => {
    // Another message's change is one version on and the assistant's too: it is not this batch.
    const other = stored(after(V4, { op: 'move_entity', entityId: 'ana', x: 9 }));
    expect(await asked({ 5: other }, [walk]).answer).toEqual({ state: 'absent' });
    expect(await asked({}, [walk]).answer).toEqual({ state: 'absent' });
    expect(await asked({ 5: V5 }, [tooFast]).answer).toEqual({ state: 'absent' });
  });

  it('says so where the history cannot be read, which is not the same as not there', async () => {
    expect(await asked({ 5: V5 }, [walk], true).answer).toEqual({ state: 'unknown' });
  });
});
