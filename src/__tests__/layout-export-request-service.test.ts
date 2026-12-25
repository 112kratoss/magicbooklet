// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import {
  openLayoutExportRequest,
  readLayoutExportRequest,
  readRequestedLayoutClip,
  requestLayoutExport,
  updateLayoutExportRequest,
} from '@/lib/layout-export-request-service';
import { LAYOUT_EXPORT_FAILURES } from '@/lib/layout-projects';

import { LAYOUT_TEST_PROJECT as LAYOUT, LAYOUT_TEST_USER as USER, fakeLayoutSupabase } from './fixtures/layout-fake-supabase';

vi.mock('@/lib/backend-logger', () => ({ logBackendError: vi.fn() }));

const REQUEST = '4d400000-0000-4000-8000-000000000004';
const TOKEN = '6f600000-0000-4000-8000-000000000006';
const EXPORT = '7a700000-0000-4000-8000-000000000007';
const NOW = Date.UTC(2026, 11, 22, 10, 0, 0);
const at = (seconds: number) => new Date(NOW + seconds * 1000).toISOString();
const row = (over: Record<string, unknown> = {}) => ({
  id: REQUEST, project_id: LAYOUT, user_id: USER, doc_version: 4, scene_id: 'sc1', shot_id: 'sh1', status: 'pending', client_id: 'client-claude',
  claim_token: TOKEN, claimed_at: null, error_code: null, export_id: null, created_at: at(-5), expires_at: at(595), ...over,
});
const layoutRow = (docVersion = 4) => ({ id: LAYOUT, title: 'Jetty', doc_version: docVersion, summary: {}, created_at: 'a', updated_at: 'b', doc: createLayoutDoc({ name: 'Jetty' }) });

describe('asking for a clip', () => {
  const ask = (answers: Array<Record<string, unknown>>, over: Record<string, unknown> = {}) => {
    const user = fakeLayoutSupabase({ tables: { layout_projects: () => ({ data: [layoutRow()] }) } });
    const service = fakeLayoutSupabase({ rpc: { request_layout_export: () => ({ data: answers.shift() }) } });
    return { user, service, result: requestLayoutExport({ supabase: user.client, serviceClient: service.client, userId: USER, clientId: 'client-claude', projectId: LAYOUT, ...over }) };
  };

  it('asks for the first shot of the layout as it stands, with a key of its own', async () => {
    const { service, result } = ask([{ status: 'requested', request: row() }]);
    expect(await result).toMatchObject({ ok: true, replayed: false, request: { id: REQUEST, projectId: LAYOUT, docVersion: 4, shotId: 'sh1', status: 'pending' } });
    expect(service.rpcCalls[0]!.args).toMatchObject({ p_user_id: USER, p_project_id: LAYOUT, p_client_id: 'client-claude', p_doc_version: 4, p_scene_id: 'sc1', p_shot_id: 'sh1', p_per_day: 20, p_keep: 50 });
    expect(service.rpcCalls[0]!.args.p_request_key).toMatch(/^[0-9a-f-]{36}$/u);
  });

  it('never hands out the token a studio claimed it with', async () => {
    expect(JSON.stringify(await ask([{ status: 'requested', request: row({ status: 'claimed' }), replayed: true }]).result)).not.toContain(TOKEN);
  });

  it('asks for no shot the layout does not have', async () => {
    const { service, result } = ask([], { shotId: 'sh9' });
    expect(await result).toEqual({ ok: false, kind: 'noShot', docVersion: 4, shots: ['sh1'], films: [] });
    expect(service.rpcCalls).toEqual([]);
  });

  it('reads the layout once more when a save lands in between, and then says it is moving', async () => {
    const once = ask([{ status: 'version_moved', doc_version: 5 }, { status: 'requested', request: row() }]);
    expect(await once.result).toMatchObject({ ok: true });
    expect(once.user.tableCalls).toHaveLength(2);
    const twice = ask([{ status: 'version_moved' }, { status: 'version_moved' }]);
    expect(await twice.result).toEqual({ ok: false, kind: 'moving' });
    // The key is one request's, however often it is sent.
    expect(new Set(twice.service.rpcCalls.map((call) => call.args.p_request_key)).size).toBe(1);
  });

  it('says each refusal apart', async () => {
    expect(await ask([{ status: 'busy', request: row({ shot_id: 'sh2' }) }]).result).toMatchObject({ kind: 'busy', request: { shotId: 'sh2' } });
    expect(await ask([{ status: 'key_reused' }]).result).toEqual({ ok: false, kind: 'keyReused' });
    expect(await ask([{ status: 'limit', limit: 20 }]).result).toEqual({ ok: false, kind: 'limit', limit: 20 });
    expect(await ask([{ status: 'not_found' }]).result).toMatchObject({ kind: 'service', failure: { status: 404 } });
    expect(await ask([]).result).toMatchObject({ kind: 'service', failure: { status: 500 } });
  });

  // Left open by the review of the whole feature (2026-12-24). The function counts the day's
  // requests in its own table, and a layout that is deleted takes its requests with it: twenty
  // asked for, the layout deleted, and the day began again.
  describe('once the audit of agents has a whole day\'s requests', () => {
    /** `asked` in the audit today, `kept` of them still in the table, and the rows this call's key is known by. */
    const askAt = (asked: number, kept: number, known: Array<Record<string, unknown>> = [], open: Array<Record<string, unknown>> = [], { shotId, films }: { shotId?: string; films?: LayoutDoc['films'] } = {}) => {
      const stored = layoutRow();
      if (films) stored.doc.films = films;
      const user = fakeLayoutSupabase({ tables: { layout_projects: () => ({ data: [stored] }) } });
      const service = fakeLayoutSupabase({
        rpc: { request_layout_export: () => ({ data: { status: 'requested', request: row() } }) },
        tables: {
          layout_export_requests: (call) => ({
            data: call.filters.some(([column]) => column === 'request_key')
              ? known
              : call.filters.some(([column]) => column === 'status')
                ? open
                : Array.from({ length: kept }, (_, index) => ({ id: `kept-${index}` })),
          }),
        },
      });
      const result = requestLayoutExport({ supabase: user.client, serviceClient: service.client, userId: USER, clientId: 'client-claude', projectId: LAYOUT, askedToday: asked, now: NOW, ...(shotId ? { shotId } : {}) });
      return { service, result };
    };

    // Review of the film (B1). This path looked for shots only: a film's own open clip was answered
    // as an id the layout does not have, and with no list of films the tool that reads it threw.
    it('answers the open clip of a film, and names the films where the id is neither', async () => {
      const films: LayoutDoc['films'] = [{ id: 'film1', name: 'Film 1', cuts: [{ shotId: 'sh1', from: 0, to: 2 }] }];
      const { service, result } = askAt(20, 3, [], [row({ shot_id: 'film1' })], { shotId: 'film1', films });
      expect(await result).toMatchObject({ ok: true, replayed: true, request: { id: REQUEST, shotId: 'film1' } });
      expect(service.rpcCalls).toEqual([]);
      expect(await askAt(20, 3, [], [row()], { shotId: 'nothing', films }).result).toEqual({ ok: false, kind: 'noShot', docVersion: 4, shots: ['sh1'], films: ['film1'] });
    });

    it('asks for no new clip where the table no longer holds the day\'s requests', async () => {
      const { service, result } = askAt(20, 3);
      expect(await result).toEqual({ ok: false, kind: 'limit', limit: 20 });
      expect(service.rpcCalls).toEqual([]);
      // What it looked at: this account's rows of the UTC day, and the request this key made.
      expect(service.tableCalls.map((call) => [call.table, call.filters])).toEqual([
        ['layout_export_requests', [['user_id', USER], ['created_at from', '2026-12-22T00:00:00.000Z']]],
        ['layout_export_requests', [['user_id', USER], ['request_key', expect.stringMatching(/^[0-9a-f-]{36}$/u)]]],
        ['layout_export_requests', [['user_id', USER], ['project_id', LAYOUT], ['status', ['pending', 'claimed']]]],
      ]);
    });

    // A repeat that carries no key is a new key every time, so the key cannot say it is one. The
    // function answers the clip that is still open before it counts, and so does this.
    it('answers the clip that is still open for the same shot of the same version, and asks for nothing', async () => {
      const { service, result } = askAt(20, 3, [], [row()]);
      expect(await result).toMatchObject({ ok: true, replayed: true, request: { id: REQUEST, shotId: 'sh1', docVersion: 4 } });
      expect(service.rpcCalls).toEqual([]);
    });

    it('says the layout is busy where the open clip is another shot\'s, and that the day is spent where it is an older version\'s', async () => {
      const other = askAt(20, 3, [], [row({ shot_id: 'sh2' })]);
      expect(await other.result).toMatchObject({ ok: false, kind: 'busy', request: { id: REQUEST } });
      expect(other.service.rpcCalls).toEqual([]);
      // The function would end that request (its layout has moved on) and count for a new one.
      const older = askAt(20, 3, [], [row({ doc_version: 3 })]);
      expect(await older.result).toEqual({ ok: false, kind: 'limit', limit: 20 });
      expect(older.service.rpcCalls).toEqual([]);
    });

    // Check of the gap fixes (R1). The function leaves a request alone while a studio's claim on
    // it is fresh, whatever the clock and the layout do. Read as open only until `expires_at`
    // and only at the layout's own version, such a request had its repeat told the day was spent
    // while its clip was being drawn.
    it('answers a clip a studio is drawing now, past the time it was to wait until', async () => {
      const drawing = row({ status: 'claimed', claimed_at: '2026-12-22T09:59:30.000Z', expires_at: '2026-12-22T09:59:50.000Z' });
      const { service, result } = askAt(20, 3, [], [drawing]);
      expect(await result).toMatchObject({ ok: true, replayed: true, request: { id: REQUEST } });
      expect(service.rpcCalls).toEqual([]);
    });

    it('says the layout is busy where a studio is drawing a clip of a version the layout has left', async () => {
      const drawing = row({ status: 'claimed', claimed_at: '2026-12-22T09:59:30.000Z', doc_version: 3 });
      expect(await askAt(20, 3, [], [drawing]).result).toMatchObject({ ok: false, kind: 'busy', request: { id: REQUEST } });
    });

    it('takes a claim that has lapsed, on a request past its time, for no open clip', async () => {
      const lapsed = row({ status: 'claimed', claimed_at: '2026-12-22T09:50:00.000Z', expires_at: '2026-12-22T09:59:50.000Z' });
      expect(await askAt(20, 3, [], [lapsed]).result).toEqual({ ok: false, kind: 'limit', limit: 20 });
      // And a request that only waits is open until its time, as before.
      expect(await askAt(20, 3, [], [row({ expires_at: '2026-12-22T09:59:50.000Z' })]).result).toEqual({ ok: false, kind: 'limit', limit: 20 });
    });

    it('still answers the repeat of a request, which the function knows by its key and writes nothing for', async () => {
      const { service, result } = askAt(20, 3, [{ id: REQUEST }]);
      expect(await result).toMatchObject({ ok: true });
      expect(service.rpcCalls).toHaveLength(1);
    });

    it('leaves the count to the function while the table holds the whole day', async () => {
      const { service, result } = askAt(20, 20);
      expect(await result).toMatchObject({ ok: true });
      expect(service.rpcCalls).toHaveLength(1);
    });

    it('looks nothing up under the limit, or when it is not told the count', async () => {
      const under = askAt(19, 0);
      expect(await under.result).toMatchObject({ ok: true });
      expect(under.service.tableCalls).toEqual([]);
      const { service, result } = ask([{ status: 'requested', request: row() }]);
      expect(await result).toMatchObject({ ok: true });
      expect(service.tableCalls).toEqual([]);
    });

    it('answers 500, and asks for nothing, where the table cannot be read', async () => {
      const user = fakeLayoutSupabase({ tables: { layout_projects: () => ({ data: [layoutRow()] }) } });
      const service = fakeLayoutSupabase({ tables: { layout_export_requests: () => ({ error: { message: 'boom' } }) } });
      const result = await requestLayoutExport({ supabase: user.client, serviceClient: service.client, userId: USER, clientId: 'client-claude', projectId: LAYOUT, askedToday: 20, now: NOW });
      expect(result).toMatchObject({ ok: false, kind: 'service', failure: { status: 500 } });
      expect(service.rpcCalls).toEqual([]);
    });
  });
});

describe('what an open studio hears', () => {
  const open = async (over: Record<string, unknown> | null, error?: unknown) => {
    const user = fakeLayoutSupabase({ tables: { layout_export_requests: () => (error ? { error } : { data: over ? [row(over)] : [] }) } });
    return { user, notice: await openLayoutExportRequest({ supabase: user.client, userId: USER, projectId: LAYOUT, now: NOW }) };
  };

  it('is a request that waits, by one read of its own account', async () => {
    const { user, notice } = await open({});
    expect(notice).toEqual({ id: REQUEST, docVersion: 4, sceneId: 'sc1', shotId: 'sh1' });
    expect(user.tableCalls).toHaveLength(1);
    expect(user.tableCalls[0]!.filters).toEqual([['project_id', LAYOUT], ['user_id', USER], ['status', ['pending', 'claimed']]]);
  });

  it('is not one another studio holds, until its lease has lapsed', async () => {
    expect((await open({ status: 'claimed', claimed_at: at(-119) })).notice).toBeNull();
    expect((await open({ status: 'claimed', claimed_at: at(-120) })).notice).not.toBeNull();
  });

  it('is nothing past the request’s time, with none open, or when it cannot be read', async () => {
    expect((await open({ expires_at: at(0) })).notice).toBeNull();
    expect((await open(null)).notice).toBeNull();
    expect((await open(null, { message: 'boom' })).notice).toBeNull();
  });
});

describe('what an open studio says', () => {
  const say = async (input: Record<string, unknown>, answer: unknown, client: unknown = { client_id: 'client-claude', client_name: 'Claude' }) => {
    const service = fakeLayoutSupabase({
      tables: { agent_oauth_clients: () => ({ data: client }) },
      rpc: { claim_layout_export_request: () => ({ data: answer }), finish_layout_export_request: () => ({ data: answer }) },
    });
    return { service, result: await updateLayoutExportRequest({ serviceClient: service.client, userId: USER, projectId: LAYOUT, requestId: REQUEST, input }) };
  };
  const claim = { action: 'claim', claimToken: TOKEN };

  it('takes a request, and is told whose it is', async () => {
    const { service, result } = await say(claim, { status: 'claimed', request: row({ status: 'claimed' }) });
    expect(result).toEqual({ ok: true, status: 200, body: { request: { id: REQUEST, docVersion: 4, sceneId: 'sc1', shotId: 'sh1' }, askedBy: 'Claude' } });
    expect(service.rpcCalls).toEqual([{ name: 'claim_layout_export_request', args: { p_user_id: USER, p_project_id: LAYOUT, p_request_id: REQUEST, p_claim_token: TOKEN } }]);
    expect((await say(claim, { status: 'claimed', request: row() }, null)).result).toMatchObject({ body: { askedBy: null } });
  });

  it('is told when it cannot take it', async () => {
    expect((await say(claim, { status: 'taken' })).result).toMatchObject({ status: 409, body: { code: 'LAYOUT_EXPORT_REQUEST_TAKEN' } });
    expect((await say(claim, { status: 'settled' })).result).toMatchObject({ status: 409, body: { code: 'LAYOUT_EXPORT_REQUEST_SETTLED' } });
    expect((await say(claim, { status: 'not_found' })).result).toMatchObject({ status: 404 });
    expect((await say(claim, null)).result).toMatchObject({ status: 500 });
  });

  it('finishes with the clip, or with a word of its own', async () => {
    const finish = { action: 'finish', claimToken: TOKEN };
    const made = await say({ ...finish, exportId: EXPORT }, { status: 'finished' });
    expect(made.result).toEqual({ ok: true, status: 200, body: { finished: true } });
    expect(made.service.rpcCalls[0]!.args).toMatchObject({ p_export_id: EXPORT, p_error_code: null });
    for (const failure of LAYOUT_EXPORT_FAILURES) {
      expect((await say({ ...finish, failure }, { status: 'finished' })).service.rpcCalls[0]!.args).toMatchObject({ p_export_id: null, p_error_code: failure });
    }
    expect((await say({ ...finish, exportId: EXPORT }, { status: 'export_mismatch' })).result).toMatchObject({ status: 400 });
    expect((await say({ ...finish, exportId: EXPORT }, { status: 'not_claimed' })).result).toMatchObject({ status: 409 });
  });

  it('asks nothing of the database for a request that says nothing it can use', async () => {
    for (const input of [
      {}, { action: 'claim' }, { action: 'claim', claimToken: 'mine' }, { action: 'delete', claimToken: TOKEN },
      { action: 'finish', claimToken: TOKEN }, { action: 'finish', claimToken: TOKEN, failure: 'no_editor' },
      { action: 'finish', claimToken: TOKEN, failure: 'stopped', exportId: EXPORT },
    ]) {
      const { service, result } = await say(input, { status: 'finished' });
      expect(result, JSON.stringify(input)).toMatchObject({ ok: false, status: 400 });
      expect(service.rpcCalls, JSON.stringify(input)).toEqual([]);
    }
  });
});

describe('the clip handed to the agent', () => {
  const PATH = `uploads/${USER}/clip.mp4`;
  const clip = async (over: { exportId?: string | null; cleared?: boolean; exports?: unknown[]; signed?: unknown } = {}) => {
    const user = fakeLayoutSupabase({ tables: { layout_exports: () => ({ data: over.exports ?? [{ id: EXPORT, project_id: LAYOUT, clip_path: PATH, duration_s: '7.000', clip_bytes: 9 }] }) } });
    const service = fakeLayoutSupabase({ tables: { media_upload_intents: () => ({ data: [{ storage_path: PATH.replace('uploads/', ''), storage_cleared_at: over.cleared ? 'x' : null }, { storage_path: PATH, storage_cleared_at: over.cleared ? 'x' : null }] }) } });
    const signReadUrl = vi.fn(async () => over.signed ?? { ok: true, response: { success: true, signedUrl: 'https://signed.test/clip', expiresInSeconds: 3600 } });
    const result = await readRequestedLayoutClip({
      supabase: user.client, serviceClient: service.client, userId: USER, signReadUrl: signReadUrl as never,
      request: { exportId: over.exportId === undefined ? EXPORT : over.exportId, projectId: LAYOUT },
    });
    return { result, signReadUrl };
  };

  it('is its staged path and a signed URL, read as the account', async () => {
    const { result, signReadUrl } = await clip();
    expect(result).toMatchObject({ kind: 'ready', url: 'https://signed.test/clip', expiresInSeconds: 3600, export: { clipPath: PATH, durationS: 7 } });
    expect(signReadUrl).toHaveBeenCalledWith(expect.objectContaining({ body: { storagePath: PATH }, userId: USER }));
  });

  it('is gone when its record or its file is, and unavailable when that cannot be told', async () => {
    expect((await clip({ exportId: null })).result).toEqual({ kind: 'gone' });
    expect((await clip({ exports: [] })).result).toEqual({ kind: 'gone' });
    expect((await clip({ cleared: true })).result).toEqual({ kind: 'gone' });
    expect((await clip({ signed: { ok: false, status: 404, error: '' } })).result).toEqual({ kind: 'gone' });
    expect((await clip({ signed: { ok: false, status: 500, error: '' } })).result).toEqual({ kind: 'unavailable' });
  });

  it('is read by the account and the request’s id alone', async () => {
    const service = fakeLayoutSupabase({ rpc: { read_layout_export_request: () => ({ data: { status: 'read', request: row({ status: 'failed', error_code: 'stopped' }) } }) } });
    expect(await readLayoutExportRequest({ serviceClient: service.client, userId: USER, requestId: REQUEST })).toMatchObject({ ok: true, body: { request: { status: 'failed', errorCode: 'stopped' } } });
    expect(service.rpcCalls[0]!.args).toEqual({ p_user_id: USER, p_request_id: REQUEST });
    expect(await readLayoutExportRequest({ serviceClient: service.client, userId: USER, requestId: 'nope' })).toMatchObject({ status: 404 });
    expect(service.rpcCalls).toHaveLength(1);
  });
});
