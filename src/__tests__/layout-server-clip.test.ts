// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { BackendRateLimitError } from '@/lib/backend-rate-limit';
import { canWakeCronRoutes, wakeCronRoute } from '@/lib/cron-route-wake';
import { createLayoutDoc } from '@/lib/layout-doc';
import { getLayoutExportDrawRouteResponse } from '@/lib/layout-export-draw-route-adapter-service';
import { LAYOUT_DRAWING_ENDS_MS } from '@/lib/layout-export-draw-service';
import { LAYOUT_EXPORT_REQUEST_LIMITS } from '@/lib/layout-projects';
import {
  LAYOUT_EXPORT_DRAW_ROUTE,
  LAYOUT_SERVER_CLIP_DAY_LIMIT,
  LAYOUT_SERVER_CLIP_LIMITS,
  areLayoutServerClipsDisabled,
  chooseLayoutClipDrawer,
  isLayoutClipThisServers,
  wakeLayoutClipDrawing,
} from '@/lib/layout-server-clip';

import { LAYOUT_TEST_PROJECT as LAYOUT, fakeLayoutSupabase } from './fixtures/layout-fake-supabase';

const logger = vi.hoisted(() => ({ logBackendError: vi.fn(), logBackendEvent: vi.fn(), logBackendInfo: vi.fn(), logBackendWarning: vi.fn() }));
vi.mock('@/lib/backend-logger', () => logger);

const REQUEST = '4d400000-0000-4000-8000-000000000004';
const request = { id: REQUEST, projectId: LAYOUT, docVersion: 4, shotId: 'sh1' };
const service = fakeLayoutSupabase().client;
const choose = (over: Partial<Parameters<typeof chooseLayoutClipDrawer>[0]> = {}) => {
  const estimateMs = vi.fn(async () => 20_400);
  const enforceRateLimit = vi.fn(async () => ({}) as never);
  return {
    estimateMs,
    enforceRateLimit,
    drawer: chooseLayoutClipDrawer({ serviceClient: service, request, doc: createLayoutDoc({ name: 'x' }), env: {}, canWake: () => true, estimateMs, enforceRateLimit, ...over }),
  };
};

describe('who draws a clip an agent asks for', () => {
  it('is this server, once the site’s day has counted it', async () => {
    const { drawer, enforceRateLimit } = choose();
    expect(await drawer).toEqual({ by: 'server', expectedSeconds: 21 });
    // One count for everybody, never one an account could be given of its own.
    expect(enforceRateLimit).toHaveBeenNthCalledWith(1, service, { scope: 'layout-server-clip:site', limit: 60, windowSeconds: 86_400, key: 'site' });
    // And that it was said, under the request's own id.
    expect(enforceRateLimit).toHaveBeenNthCalledWith(2, service, expect.objectContaining({ scope: 'layout-server-clip:request', key: REQUEST }));
    expect(enforceRateLimit).toHaveBeenCalledTimes(2);
  });

  it('is a studio for a clip that would take too long, which spends nothing of the day', async () => {
    const at = async (ms: number) => {
      const { drawer, enforceRateLimit } = choose({ estimateMs: async () => ms });
      return [await drawer, enforceRateLimit.mock.calls.length];
    };
    expect(await at(200_000)).toEqual([{ by: 'server', expectedSeconds: 200 }, 2]);
    expect(await at(200_001)).toEqual([{ by: 'studio', why: 'too_long' }, 0]);
    expect(await at(Number.NaN)).toEqual([{ by: 'studio', why: 'too_long' }, 0]);
    // One of its frames is more than a clip's may be: that is another thing to be told.
    expect(await at(Infinity)).toEqual([{ by: 'studio', why: 'too_heavy' }, 0]);
  });

  it('is a studio for a shot this server ran out of time on, as the shot still stands', async () => {
    const tables = { layout_export_requests: () => ({ data: [{ id: 'before' }] }) };
    const before = fakeLayoutSupabase({ tables });
    const { drawer, estimateMs, enforceRateLimit } = choose({ serviceClient: before.client });
    expect(await drawer).toEqual({ by: 'studio', why: 'too_long' });
    expect(before.tableCalls[0]!.filters).toEqual([['project_id', LAYOUT], ['doc_version', 4], ['shot_id', 'sh1'], ['error_code', 'too_long']]);
    expect(estimateMs).not.toHaveBeenCalled();
    expect(enforceRateLimit).not.toHaveBeenCalled();
  });

  it('is a studio once the site’s day is spent, and where the day cannot be counted', async () => {
    const spent = new BackendRateLimitError({ allowed: false, limit: 60, remaining: 0, retryAfterSeconds: 60, resetAt: '2026-12-25T00:00:00Z' });
    expect(await choose({ enforceRateLimit: async () => { throw spent; } }).drawer).toEqual({ by: 'studio', why: 'day_used' });
    expect(await choose({ enforceRateLimit: async () => { throw new Error('database away'); } }).drawer).toEqual({ by: 'studio', why: 'off' });
    expect(await choose({ estimateMs: async () => { throw new Error('no such model'); } }).drawer).toEqual({ by: 'studio', why: 'off' });
  });

  it('is a studio where it is switched off or no wake can be sent, and nothing is drawn or counted to find out', async () => {
    for (const over of [{ env: { LAYOUT_SERVER_CLIPS_DISABLED: '1' } }, { env: { LAYOUT_SERVER_CLIPS_DISABLED: ' True ' } }, { canWake: () => false }]) {
      const { drawer, estimateMs, enforceRateLimit } = choose(over);
      expect(await drawer).toEqual({ by: 'studio', why: 'off' });
      expect(estimateMs).not.toHaveBeenCalled();
      expect(enforceRateLimit).not.toHaveBeenCalled();
    }
    expect(areLayoutServerClipsDisabled({ LAYOUT_SERVER_CLIPS_DISABLED: '0' })).toBe(false);
  });

  it('leaves the worst day bounded: every clip stopped at its time is four hours of drawing', () => {
    expect((LAYOUT_SERVER_CLIP_DAY_LIMIT.limit * LAYOUT_SERVER_CLIP_LIMITS.stopMs) / 3_600_000).toBe(4);
    // The stop leaves the route, which has 300 s, a minute to store the files; and one account cannot use up the day.
    expect(LAYOUT_SERVER_CLIP_LIMITS.expectedMs).toBeLessThan(LAYOUT_SERVER_CLIP_LIMITS.stopMs);
    expect(LAYOUT_SERVER_CLIP_LIMITS.stopMs).toBeLessThanOrEqual(240_000);
    expect(LAYOUT_EXPORT_REQUEST_LIMITS.perDay * 2).toBeLessThan(LAYOUT_SERVER_CLIP_DAY_LIMIT.limit);
  });
});

describe('a server with a setting missing', () => {
  it.each([
    ['no site address', { siteUrl: undefined, cronSecret: 'secret' }],
    ['an address that is none', { siteUrl: 'magicbooklet', cronSecret: 'secret' }],
    ['no cron secret', { siteUrl: 'https://example.com', cronSecret: ' ' }],
  ])('leaves the clip to a studio and throws nothing: %s', async (_, settings) => {
    const fetchImpl = vi.fn();
    expect(canWakeCronRoutes(settings)).toBe(false);
    expect(await choose({ canWake: () => canWakeCronRoutes(settings) }).drawer).toEqual({ by: 'studio', why: 'off' });
    await expect(wakeCronRoute({ route: LAYOUT_EXPORT_DRAW_ROUTE, params: {}, name: 'x' }, { ...settings, fetchImpl })).resolves.toBe('not_configured');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('a request that waits', () => {
  const asked = (rows: unknown[] | 'fails', over: Partial<Parameters<typeof isLayoutClipThisServers>[0]['request']> = {}, env: Record<string, string> = {}) => {
    const h = fakeLayoutSupabase({ tables: { backend_rate_limits: () => (rows === 'fails' ? { error: { message: 'away' } } : { data: rows }) } });
    return { ...h, answer: isLayoutClipThisServers({ serviceClient: h.client, request: { id: REQUEST, status: 'pending', taken: false, ...over }, env }) };
  };

  it('is this server’s where it said so and nobody has taken it, and no other', async () => {
    const said = asked([{ scope: 'layout-server-clip:request' }]);
    expect(await said.answer).toBe(true);
    // Also once it has run out waiting, which is what the asker is then told.
    expect(await asked([{ scope: 'layout-server-clip:request' }], { status: 'expired' }).answer).toBe(true);
    // Looked up, and never counted: a wait costs nobody a place.
    expect(said.tableCalls[0]!.filters).toEqual([['scope', 'layout-server-clip:request'], ['subject_key', REQUEST]]);
    expect(said.rpcCalls).toEqual([]);

    expect(await asked([]).answer).toBe(false);
    expect(await asked('fails').answer).toBe(false);
    for (const [over, env] of [[{ taken: true }], [{ status: 'claimed' }], [{ status: 'failed' }], [{ status: 'expired', taken: true }], [{}, { LAYOUT_SERVER_CLIPS_DISABLED: '1' }]] as const) {
      const other = asked([{ scope: 'layout-server-clip:request' }], over, env);
      expect(await other.answer).toBe(false);
      expect(other.tableCalls).toEqual([]);
    }
  });
});

describe('waking the drawing', () => {
  it('goes out behind the answer, for that request alone', async () => {
    const tasks: Array<() => Promise<unknown>> = [];
    const wake = vi.fn(async () => 'handed_off' as const);
    expect(wakeLayoutClipDrawing({ requestId: 'r-1', runAfterResponse: (task) => void tasks.push(task), wake })).toBe(true);
    expect(wake).not.toHaveBeenCalled();
    await tasks[0]!();
    expect(wake).toHaveBeenCalledExactlyOnceWith('r-1');
    expect(LAYOUT_EXPORT_DRAW_ROUTE).toBe('/api/cron/layout-export-draw');
  });

  it('goes out at once for one who waits on the clip, and once', async () => {
    const tasks: Array<() => Promise<unknown>> = [];
    const wake = vi.fn(async () => 'answered' as const);
    expect(wakeLayoutClipDrawing({ requestId: 'r-1', runAfterResponse: (task) => void tasks.push(task), atOnce: true, wake })).toBe(true);
    await vi.waitFor(() => expect(wake).toHaveBeenCalledOnce());
    await tasks[0]!();
    expect(wake).toHaveBeenCalledOnce();
  });

  it('reaches the route as the route reads it: its address, its bearer, and that one request', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://magicbooklet.example');
    vi.stubEnv('CRON_SECRET', 'a-cron-secret');
    const draw = vi.fn(async () => ({ outcome: 'taken' as const }));
    const seen: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: URL, init: RequestInit) => {
      seen.push(url.pathname);
      return getLayoutExportDrawRouteResponse(new Request(url, init), { createServiceClient: () => service as never, drawRequestedLayoutClip: draw as never, logEvent: vi.fn() });
    }));
    try {
      const tasks: Array<() => Promise<unknown>> = [];
      wakeLayoutClipDrawing({ requestId: REQUEST, runAfterResponse: (task) => void tasks.push(task) });
      await tasks[0]!();
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
    expect(draw).toHaveBeenCalledExactlyOnceWith({ serviceClient: service, requestId: REQUEST });
    expect(logger.logBackendInfo).toHaveBeenCalledWith('layout_clip_drawing_wake', { outcome: 'answered', requestId: REQUEST });
    // The address is the route's own file, and the route has the time the drawing and the storing take.
    const route = await import('@/app/api/cron/layout-export-draw/route');
    expect(seen).toEqual(['/api/cron/layout-export-draw']);
    expect(route.GET).toBeTypeOf('function');
    expect(route.maxDuration * 1000).toBeGreaterThanOrEqual(LAYOUT_SERVER_CLIP_LIMITS.stopMs + 60_000);
    expect(route.maxDuration * 1000).toBe(LAYOUT_DRAWING_ENDS_MS);
  });

  it('says when it could not be queued, and a wake that fails is only logged', async () => {
    expect(wakeLayoutClipDrawing({ requestId: 'r-1', runAfterResponse: undefined })).toBe(false);
    expect(wakeLayoutClipDrawing({ requestId: 'r-1', runAfterResponse: () => { throw new Error('no request'); } })).toBe(false);
    const tasks: Array<() => Promise<unknown>> = [];
    wakeLayoutClipDrawing({ requestId: 'r-1', runAfterResponse: (task) => void tasks.push(task), wake: async () => { throw new Error('401'); } });
    await expect(tasks[0]!()).resolves.toBeUndefined();
    expect(logger.logBackendError).toHaveBeenCalledWith('failed_to_wake_layout_clip_drawing', expect.objectContaining({ requestId: 'r-1' }));
  });
});
