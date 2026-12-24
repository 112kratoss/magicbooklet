// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { LayoutClipStopped, type makeLayoutClip } from '@/lib/layout-clip-make';
import { scriptOfShot } from '@/lib/layout-clip-render';
import { createLayoutDoc } from '@/lib/layout-doc';
import { getLayoutExportDrawRouteResponse } from '@/lib/layout-export-draw-route-adapter-service';
import { drawRequestedLayoutClip } from '@/lib/layout-export-draw-service';
import { routeIdentityPolicy } from '@/lib/route-identity-policy';

import { LAYOUT_TEST_PROJECT as LAYOUT, LAYOUT_TEST_USER as USER, fakeLayoutSupabase } from './fixtures/layout-fake-supabase';

vi.mock('@/lib/backend-logger', () => ({ logBackendError: vi.fn(), logBackendEvent: vi.fn(), logBackendInfo: vi.fn(), logBackendWarning: vi.fn() }));

const REQUEST = '4d400000-0000-4000-8000-000000000004';
const EXPORT = '7a700000-0000-4000-8000-000000000007';
const doc = createLayoutDoc({ name: 'Jetty' });
type Make = typeof makeLayoutClip;

/** One request, a clock moved by hand, a drawing that asks `frames` times whether to go on, and what the database is told. */
function drawing({
  request = {}, layoutVersion = 4, claims = [], finish = 'finished', frameMs = 1_000, frames = 3, make, store, env = {},
}: {
  request?: Record<string, unknown> | null; layoutVersion?: number; claims?: string[]; finish?: string; frameMs?: number; frames?: number;
  make?: Make; store?: () => Promise<{ ok: true; exportId: string } | { ok: false; error: unknown }>; env?: Record<string, string>;
} = {}) {
  const row = request && { id: REQUEST, project_id: LAYOUT, user_id: USER, doc_version: 4, scene_id: 'sc1', shot_id: 'sh1', status: 'pending', client_id: null, ...request };
  const service = fakeLayoutSupabase({
    tables: {
      layout_export_requests: () => ({ data: row }),
      layout_projects: () => ({ data: { id: LAYOUT, title: 'Jetty', doc_version: layoutVersion, summary: {}, created_at: 'a', updated_at: 'b', doc } }),
    },
    rpc: {
      claim_layout_export_request: () => { const status = claims.shift() ?? 'claimed'; return { data: { status, ...(status === 'claimed' ? { request: row } : {}) } }; },
      finish_layout_export_request: () => ({ data: { status: finish } }),
    },
  });
  let clock = 0;
  const makeClip = vi.fn<Make>(make ?? (async ({ mayGoOn }) => {
    for (let frame = 0; frame < frames; frame++) {
      const answer = await mayGoOn();
      if (answer !== 'yes') throw new LayoutClipStopped(answer);
      clock += frameMs;
    }
    const { plan, sceneId } = scriptOfShot(doc, 'sh1');
    return { plan, sceneId, clip: Buffer.alloc(900), firstFrame: Buffer.alloc(9), lastFrame: Buffer.alloc(9) };
  }));
  const storeClip = vi.fn(store ?? (async () => ({ ok: true as const, exportId: EXPORT })));
  const result = drawRequestedLayoutClip({ serviceClient: service.client, requestId: REQUEST, env, now: () => clock, makeClip, store: storeClip });
  const told = (name: string) => service.rpcCalls.filter((call) => call.name === name).map((call) => call.args);
  return { service, result, makeClip, storeClip, claimed: () => told('claim_layout_export_request'), finished: () => told('finish_layout_export_request') };
}

describe('drawing the clip of one request', () => {
  it('claims that request, draws the version it was asked of, stores it and hands it over, all under one token', async () => {
    const h = drawing();
    expect(await h.result).toEqual({ outcome: 'drawn', exportId: EXPORT, frames: 192, bytes: 900 });
    expect(h.service.tableCalls[0]).toMatchObject({ table: 'layout_export_requests', filters: [['id', REQUEST]], single: true });
    expect(h.service.tableCalls[1]).toMatchObject({ table: 'layout_projects', filters: [['id', LAYOUT], ['user_id', USER]] });
    expect(h.makeClip.mock.calls[0]![0]).toMatchObject({ doc, shotId: 'sh1' });
    // Once to take it, and once for the time the storing takes.
    expect(h.claimed()).toHaveLength(2);
    expect(h.claimed()[0]).toMatchObject({ p_user_id: USER, p_project_id: LAYOUT, p_request_id: REQUEST, p_claim_token: expect.stringMatching(/^[0-9a-f-]{36}$/u) });
    expect(h.finished()).toEqual([expect.objectContaining({ p_request_id: REQUEST, p_export_id: EXPORT, p_error_code: null })]);
    expect(new Set([...h.claimed(), ...h.finished()].map((args) => args.p_claim_token)).size).toBe(1);
    // A token of its own each time: two wakes of one request cannot both hold it.
    const again = drawing();
    await again.result;
    expect(again.claimed()[0]!.p_claim_token).not.toBe(h.claimed()[0]!.p_claim_token);
  });

  it('draws nothing for a request that is gone, taken, settled, or of a layout that has changed', async () => {
    for (const [over, outcome] of [
      [{ request: null }, 'not_found'],
      [{ request: { status: 'claimed' } }, 'not_open'],
      [{ request: { status: 'done' } }, 'not_open'],
      [{ layoutVersion: 5 }, 'layout_changed'],
      [{ claims: ['taken'] }, 'taken'],
      [{ claims: ['settled'] }, 'taken'],
      [{ env: { LAYOUT_SERVER_CLIPS_DISABLED: '1' } }, 'off'],
    ] as const) {
      const h = drawing(over as Parameters<typeof drawing>[0]);
      expect(await h.result, outcome).toEqual({ outcome });
      expect(h.makeClip, outcome).not.toHaveBeenCalled();
      expect(h.finished(), outcome).toEqual([]);
    }
  });

  it('says every 45 seconds that it is still at it, and stops when the request is no longer its own', async () => {
    const long = drawing({ frames: 20, frameMs: 10_000 });
    expect(await long.result).toMatchObject({ outcome: 'drawn' });
    // Taken, then at 50, 100 and 150 seconds, then for the storing.
    expect(long.claimed()).toHaveLength(5);

    const lost = drawing({ frames: 20, frameMs: 10_000, claims: ['claimed', 'taken'] });
    expect(await lost.result).toEqual({ outcome: 'lost' });
    expect(lost.storeClip).not.toHaveBeenCalled();
    expect(lost.finished()).toEqual([]);
  });

  it('stops at 240 seconds with nothing stored and nothing said, so its hold lapses and a studio can take it', async () => {
    const h = drawing({ frames: 100, frameMs: 10_000 });
    expect(await h.result).toEqual({ outcome: 'out_of_time' });
    expect(h.storeClip).not.toHaveBeenCalled();
    expect(h.finished()).toEqual([]);
  });

  it('ends the request where the clip could not be made, or not stored', async () => {
    const broken = drawing({ make: async () => { throw new Error('ffmpeg exited with code 1'); } });
    expect(await broken.result).toEqual({ outcome: 'failed', failure: 'export_failed' });
    expect(broken.finished()).toEqual([expect.objectContaining({ p_export_id: null, p_error_code: 'export_failed' })]);
    for (const store of [async () => ({ ok: false as const, error: 'UPLOAD_BYTES_LIMIT' }), async () => { throw new Error('storage away'); }]) {
      const h = drawing({ store });
      expect(await h.result).toEqual({ outcome: 'failed', failure: 'store_failed' });
      expect(h.finished()).toEqual([expect.objectContaining({ p_export_id: null, p_error_code: 'store_failed' })]);
    }
  });
});

describe('the route that draws it', () => {
  const url = (query: string) => new Request(`https://magicbooklet.example/api/cron/layout-export-draw${query}`);
  const ask = async (query: string, authorized = true, draw = vi.fn(async () => ({ outcome: 'taken' as const }))) => {
    const response = await getLayoutExportDrawRouteResponse(url(query), {
      isAuthorizedCronRequest: () => authorized, createServiceClient: () => ({}) as never, drawRequestedLayoutClip: draw as never, logEvent: vi.fn(),
    });
    return { response, body: await response.json(), draw };
  };

  it('is a service’s route, behind the cron’s bearer', async () => {
    expect(routeIdentityPolicy('/api/cron/layout-export-draw')).toBe('service');
    const { response, draw } = await ask(`?request=${REQUEST}`, false);
    expect(response.status).toBe(401);
    expect(draw).not.toHaveBeenCalled();
    // As it is, with no secret set in this process, nobody is let in.
    expect((await getLayoutExportDrawRouteResponse(url(`?request=${REQUEST}`))).status).toBe(401);
  });

  it('draws the request it names, and none where it names none', async () => {
    const named = await ask(`?request=${REQUEST}`);
    expect(named.response.status).toBe(200);
    expect(named.response.headers.get('cache-control')).toContain('no-store');
    expect(named.body).toEqual({ outcome: 'taken' });
    expect(named.draw).toHaveBeenCalledExactlyOnceWith({ serviceClient: {}, requestId: REQUEST });
    for (const query of ['', '?request=', '?request=all', '?request=1']) {
      const { response, draw } = await ask(query);
      expect(response.status, query).toBe(400);
      expect(draw, query).not.toHaveBeenCalled();
    }
  });

  it('says it failed without saying how', async () => {
    const { response, body } = await ask(`?request=${REQUEST}`, true, vi.fn(async () => { throw new Error('relation "x" does not exist'); }));
    expect(response.status).toBe(500);
    expect(body).toEqual({ error: 'The clip could not be drawn.' });
  });
});
