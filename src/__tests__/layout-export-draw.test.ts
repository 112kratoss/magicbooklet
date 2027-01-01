// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { LayoutClipStopped, type makeLayoutClip } from '@/lib/layout-clip-make';
import { scriptOfShot } from '@/lib/layout-clip-render';
import { createLayoutDoc } from '@/lib/layout-doc';
import { getLayoutExportDrawRouteResponse } from '@/lib/layout-export-draw-route-adapter-service';
import { drawRequestedLayoutClip, storeLayoutClip } from '@/lib/layout-export-draw-service';
import { createTemporaryMediaUploadIntent } from '@/lib/temporary-media-upload-sign';
import { finalizeUploadById } from '@/lib/upload-finalization';
import { routeIdentityPolicy } from '@/lib/route-identity-policy';

import { LAYOUT_TEST_PROJECT as LAYOUT, LAYOUT_TEST_USER as USER, fakeLayoutSupabase } from './fixtures/layout-fake-supabase';

vi.mock('@/lib/backend-logger', () => ({ logBackendError: vi.fn(), logBackendEvent: vi.fn(), logBackendInfo: vi.fn(), logBackendWarning: vi.fn() }));
// The two halves of a signed upload, which have tests of their own.
vi.mock('@/lib/temporary-media-upload-sign', async (original) => ({ ...(await original<object>()), createTemporaryMediaUploadIntent: vi.fn() }));
vi.mock('@/lib/upload-finalization', async (original) => ({ ...(await original<object>()), finalizeUploadById: vi.fn() }));

const REQUEST = '4d400000-0000-4000-8000-000000000004';
const EXPORT = '7a700000-0000-4000-8000-000000000007';
const doc = createLayoutDoc({ name: 'Jetty' });
type Make = typeof makeLayoutClip;
const FAILS = { error: { message: 'connection reset' } };

/**
 * One request, a clock moved by hand and by the pauses, a drawing that asks `frames` times whether to go
 * on, and what the database is told. `fails` in place of a status is a call that failed.
 */
function drawing({
  request = {}, layoutVersion = 4, claims = [], finishes = [], frameMs = 1_000, frames = 3, make, store, env = {}, room = true, beganMs = 0,
}: {
  request?: Record<string, unknown> | null; layoutVersion?: number; claims?: string[]; finishes?: string[]; frameMs?: number; frames?: number; room?: boolean;
  make?: Make; store?: typeof storeLayoutClip; env?: Record<string, string>; beganMs?: number;
} = {}) {
  const row = request && { id: REQUEST, project_id: LAYOUT, user_id: USER, doc_version: 4, scene_id: 'sc1', shot_id: 'sh1', status: 'pending', client_id: null, ...request };
  const service = fakeLayoutSupabase({
    tables: {
      layout_export_requests: () => ({ data: row }),
      layout_projects: () => ({ data: { id: LAYOUT, title: 'Jetty', doc_version: layoutVersion, summary: {}, created_at: 'a', updated_at: 'b', doc } }),
    },
    rpc: {
      claim_layout_export_request: () => { const status = claims.shift() ?? 'claimed'; return status === 'fails' ? FAILS : { data: { status, ...(status === 'claimed' ? { request: row } : {}) } }; },
      finish_layout_export_request: () => { const status = finishes.shift() ?? 'finished'; return status === 'fails' ? FAILS : { data: { status } }; },
    },
  });
  let clock = beganMs;
  const makeClip = vi.fn<Make>(make ?? (async ({ mayGoOn }) => {
    for (let frame = 0; frame < frames; frame++) {
      const answer = await mayGoOn();
      if (answer !== 'yes') throw new LayoutClipStopped(answer);
      clock += frameMs;
    }
    const { plan, sceneId } = scriptOfShot(doc, 'sh1');
    return { plan, sceneId, clip: Buffer.alloc(900), firstFrame: Buffer.alloc(9), lastFrame: Buffer.alloc(9) };
  }));
  const pause = vi.fn(async (ms: number) => { clock += ms; });
  const hasRoom = vi.fn(async () => room);
  const storeClip = vi.fn<typeof storeLayoutClip>(store ?? (async () => ({ ok: true as const, exportId: EXPORT })));
  const result = drawRequestedLayoutClip({ serviceClient: service.client, requestId: REQUEST, env, now: () => clock, pause, hasRoom, makeClip, store: storeClip });
  const told = (name: string) => service.rpcCalls.filter((call) => call.name === name).map((call) => call.args);
  return { service, result, pause, hasRoom, makeClip, storeClip, claimed: () => told('claim_layout_export_request'), finished: () => told('finish_layout_export_request') };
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

  it('ends the request at once where it is more than this server draws, in a word of its own', async () => {
    const slow = drawing({ frames: 100, frameMs: 10_000 });
    expect(await slow.result).toEqual({ outcome: 'out_of_time' });
    const heavy = drawing({ make: async () => { throw new LayoutClipStopped('too_heavy'); } });
    expect(await heavy.result).toEqual({ outcome: 'too_heavy' });
    for (const h of [slow, heavy]) {
      expect(h.storeClip).not.toHaveBeenCalled();
      expect(h.finished()).toEqual([expect.objectContaining({ p_request_id: REQUEST, p_export_id: null, p_error_code: 'too_long' })]);
    }
  });

  it('looks for room before it draws, and says so where there is none', async () => {
    const full = drawing({ room: false });
    expect(await full.result).toEqual({ outcome: 'failed', failure: 'no_room' });
    expect(full.hasRoom).toHaveBeenCalledExactlyOnceWith(full.service.client, USER);
    expect(full.makeClip).not.toHaveBeenCalled();
    expect(full.finished()).toEqual([expect.objectContaining({ p_error_code: 'no_room' })]);
    // Filled while it was drawn.
    const since = drawing({ store: async () => ({ ok: false, failure: 'no_room', error: 'UPLOAD_BYTES_LIMIT' }) });
    expect(await since.result).toEqual({ outcome: 'failed', failure: 'no_room' });
    expect(since.finished()).toEqual([expect.objectContaining({ p_error_code: 'no_room' })]);
  });

  it('draws one clip at a time in a process, and leaves another’s request as it was', async () => {
    let go = () => {};
    const first = drawing({ make: () => new Promise((_, stop) => { go = () => stop(new LayoutClipStopped('lost')); }) });
    await vi.waitFor(() => expect(first.makeClip).toHaveBeenCalled());
    const second = drawing();
    expect(await second.result).toEqual({ outcome: 'busy' });
    expect(second.service.tableCalls).toEqual([]);
    expect(second.claimed()).toEqual([]);
    go();
    expect(await first.result).toEqual({ outcome: 'lost' });
    // However the first ended, the next one is drawn.
    expect(await drawing().result).toMatchObject({ outcome: 'drawn' });
  });

  it('waits for no drawing past the route’s own end, and lets one that ends late open nothing', async () => {
    const waiting = (beganMs: number) => {
      let go = () => {};
      const h = drawing({ beganMs, make: () => new Promise((_, stop) => { go = () => stop(new LayoutClipStopped('lost')); }) });
      return { h, end: async () => { go(); expect(await h.result).toEqual({ outcome: 'lost' }); } };
    };
    // A call that is never answered: nothing ends this one.
    const stuck = waiting(0);
    await vi.waitFor(() => expect(stuck.h.makeClip).toHaveBeenCalled());
    expect(await drawing({ beganMs: 299_000 }).result).toEqual({ outcome: 'busy' });
    const next = waiting(300_000);
    await vi.waitFor(() => expect(next.h.makeClip).toHaveBeenCalled());
    await stuck.end();
    expect(await drawing({ beganMs: 301_000 }).result).toEqual({ outcome: 'busy' });
    await next.end();
    expect(await drawing({ beganMs: 302_000 }).result).toMatchObject({ outcome: 'drawn' });
  });

  it('makes a call that failed again, and throws no finished drawing away for it', async () => {
    const first = drawing({ claims: ['fails', 'fails'] });
    expect(await first.result).toMatchObject({ outcome: 'drawn' });
    expect(first.pause.mock.calls.map(([ms]) => ms)).toEqual([1_000, 4_000]);

    // Said again at 50 s and failed: the drawing goes on, and it is said once more at the next frame.
    const renewal = drawing({ frames: 10, frameMs: 10_000, claims: ['claimed', 'fails'] });
    expect(await renewal.result).toMatchObject({ outcome: 'drawn' });
    expect(renewal.pause).not.toHaveBeenCalled();
    expect(renewal.claimed()).toHaveLength(4);

    const last = drawing({ claims: ['claimed', 'fails'], finishes: ['fails', 'fails', 'fails'] });
    expect(await last.result).toMatchObject({ outcome: 'drawn', exportId: EXPORT });
    expect(last.storeClip).toHaveBeenCalledOnce();
    expect(last.finished()).toHaveLength(4);
    expect(new Set(last.finished().map((args) => args.p_export_id))).toEqual(new Set([EXPORT]));
  });

  it('takes a refusal at its word, and leaves a request it could never claim open', async () => {
    const gone = drawing({ finishes: ['not_claimed'] });
    expect(await gone.result).toEqual({ outcome: 'lost' });
    expect(gone.finished()).toHaveLength(1);
    const away = drawing({ claims: ['fails', 'fails', 'fails', 'fails'] });
    await expect(away.result).rejects.toThrow('The request could not be claimed.');
    expect(away.makeClip).not.toHaveBeenCalled();
    expect(away.finished()).toEqual([]);
  });

  it('begins nothing again so late that the route would end in the middle of it', async () => {
    // 230 seconds of drawing, then a store that never works, tried for as long as it may be.
    const late = drawing({ frames: 23, frameMs: 10_000, finishes: ['fails', 'fails'], store: async (_client, _row, _made, again) => {
      for (let call = 0; call < 5; call++) await again!(async () => 'no', () => true);
      return { ok: true, exportId: EXPORT };
    } });
    expect(await late.result).toEqual({ outcome: 'lost' });
    expect(230_000 + late.pause.mock.calls.reduce((sum, [ms]) => sum + ms, 0)).toBe(270_000);
    expect(late.finished()).toHaveLength(1);
  });

  it('ends the request where the clip could not be made, or not stored', async () => {
    const broken = drawing({ make: async () => { throw new Error('ffmpeg exited with code 1'); } });
    expect(await broken.result).toEqual({ outcome: 'failed', failure: 'export_failed' });
    expect(broken.finished()).toEqual([expect.objectContaining({ p_export_id: null, p_error_code: 'export_failed' })]);
    for (const store of [async () => ({ ok: false as const, failure: 'store_failed' as const, error: 'UPLOAD_FAILED' }), async () => { throw new Error('storage away'); }]) {
      const h = drawing({ store });
      expect(await h.result).toEqual({ outcome: 'failed', failure: 'store_failed' });
      expect(h.finished()).toEqual([expect.objectContaining({ p_export_id: null, p_error_code: 'store_failed' })]);
    }
  });
});

describe('storing it', () => {
  const again = async <T>(ask: () => PromiseLike<T>, failed: (answer: T) => boolean): Promise<T> => { const answer = await ask(); return failed(answer) ? ask() : answer; };
  const row = { project_id: LAYOUT, user_id: USER, doc_version: 4, shot_id: 'sh1' };
  const [clip, firstFrame, lastFrame] = [Buffer.from('the clip'), Buffer.from('the first'), Buffer.from('the last one')];

  /** The real store over a database and a Storage that remember. `fail` names files whose first upload does not go through; `lose`, whose never does. */
  const storing = async ({ fail = [], lose = [], records = [] }: { fail?: string[]; lose?: string[]; records?: string[] } = {}) => {
    const files = new Map<string, { bytes: string; type: string; tries: number }>();
    const type = (name: string) => (name.endsWith('.png') ? 'image/png' : 'video/mp4');
    const pathOf = (name: string) => `${USER}/up-${name}`;
    vi.mocked(createTemporaryMediaUploadIntent).mockReset().mockImplementation(async ({ body, userId }) => {
      const { fileName } = body as { fileName: string };
      expect(userId).toBe(USER);
      return { ok: true, response: { success: true, uploadId: fileName, bucket: 'uploads', path: pathOf(fileName), storagePath: `uploads/${pathOf(fileName)}`, token: 't', signedUploadUrl: null, expiresInSeconds: 60, contentType: type(fileName) } } as never;
    });
    vi.mocked(finalizeUploadById).mockReset().mockImplementation(async (_client, { uploadId }) =>
      ({ ok: true, descriptor: { bucket: 'uploads', path: pathOf(uploadId), storagePath: `uploads/${pathOf(uploadId)}`, contentType: type(uploadId), sizeBytes: 1 } }) as never);
    const names = ['layout.mp4', 'layout-first.png', 'layout-last.png'];
    const kept = () => names.filter((name) => files.has(pathOf(name)) && !lose.includes(name));
    const service = fakeLayoutSupabase({
      tables: {
        media_upload_intents: () => ({ data: kept().map((name) => ({ storage_path: pathOf(name), kind: name.endsWith('.png') ? 'image' : 'video', content_type: type(name), declared_bytes: Buffer.byteLength(files.get(pathOf(name))!.bytes), storage_cleared_at: null })) }),
        upload_byte_reservations: () => ({ data: kept().map((name) => ({ storage_path: pathOf(name), finalization_status: 'finalized', released_at: null })) }),
      },
      rpc: {
        record_layout_export: (args) => (records.shift() === 'fails' ? FAILS : { data: { status: 'recorded', export: { id: EXPORT, project_id: LAYOUT, doc_version: args.p_doc_version, scene_id: args.p_scene_id, shot_id: args.p_shot_id } } }),
      },
    });
    const upload = vi.fn(async (path: string, body: Blob, options: { contentType: string }) => {
      const name = names.find((candidate) => pathOf(candidate) === path)!;
      const tries = (files.get(path)?.tries ?? 0) + 1;
      files.set(path, { bytes: await body.text(), type: options.contentType, tries });
      return lose.includes(name) || (tries === 1 && fail.includes(name)) ? { data: null, error: { message: 'timeout' } } : { data: { path }, error: null };
    });
    Object.assign(service.client, { storage: { from: () => ({ upload }) } });
    const { plan, sceneId } = scriptOfShot(doc, 'sh1');
    const stored = await storeLayoutClip(service.client, row, { plan, sceneId, clip, firstFrame, lastFrame }, again);
    return { stored, files, upload, recorded: service.rpcCalls.filter(({ name }) => name === 'record_layout_export').map(({ args }) => args), at: (name: string) => `uploads/${pathOf(name)}` };
  };

  it('puts each file in the creator’s own folder and records it for what it is', async () => {
    const { stored, files, recorded, at } = await storing();
    expect(stored).toEqual({ ok: true, exportId: EXPORT });
    expect([...files].map(([path, { bytes, type }]) => [path, bytes, type])).toEqual([
      [`${USER}/up-layout.mp4`, 'the clip', 'video/mp4'], [`${USER}/up-layout-first.png`, 'the first', 'image/png'], [`${USER}/up-layout-last.png`, 'the last one', 'image/png'],
    ]);
    const { plan } = scriptOfShot(doc, 'sh1');
    expect(recorded).toEqual([expect.objectContaining({
      p_user_id: USER, p_project_id: LAYOUT, p_doc_version: 4, p_scene_id: 'sc1', p_shot_id: 'sh1',
      p_duration_s: plan.durationS, p_fps: plan.fps, p_aspect: plan.aspect, p_width: plan.width, p_height: plan.height, p_frame_count: plan.frameCount,
      p_clip_path: at('layout.mp4'), p_clip_content_type: 'video/mp4', p_clip_bytes: clip.length,
      p_first_frame_path: at('layout-first.png'), p_last_frame_path: at('layout-last.png'),
    })]);
  });

  it('sends a file that did not go through again under the one signed upload, and its record again', async () => {
    const { stored, upload, recorded } = await storing({ fail: ['layout.mp4'], records: ['fails'] });
    expect(stored).toEqual({ ok: true, exportId: EXPORT });
    expect(upload).toHaveBeenCalledTimes(4);
    // A second signed upload would hold a second of the creator's four places.
    expect(createTemporaryMediaUploadIntent).toHaveBeenCalledTimes(3);
    expect(recorded).toHaveLength(2);
    expect(recorded[1]).toEqual(recorded[0]);
  });

  it('keeps the clip where a still cannot be stored, and nothing where the clip cannot', async () => {
    const { stored, recorded, at } = await storing({ lose: ['layout-first.png'] });
    expect(stored).toEqual({ ok: true, exportId: EXPORT });
    expect(recorded[0]).toMatchObject({ p_first_frame_path: null, p_last_frame_path: at('layout-last.png') });

    const lost = await storing({ lose: ['layout.mp4'] });
    expect(lost.stored).toMatchObject({ ok: false, failure: 'store_failed' });
    expect(lost.recorded).toEqual([]);
    vi.mocked(createTemporaryMediaUploadIntent).mockResolvedValue({ ok: false, status: 429, code: 'UPLOAD_BYTES_LIMIT', error: 'full' } as never);
    const { plan, sceneId } = scriptOfShot(doc, 'sh1');
    expect(await storeLayoutClip(fakeLayoutSupabase().client, row, { plan, sceneId, clip, firstFrame, lastFrame })).toMatchObject({ ok: false, failure: 'no_room' });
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
