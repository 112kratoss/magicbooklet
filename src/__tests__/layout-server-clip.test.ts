// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import { BackendRateLimitError } from '@/lib/backend-rate-limit';
import { canWakeCronRoutes, wakeCronRoute } from '@/lib/cron-route-wake';
import { createLayoutDoc } from '@/lib/layout-doc';
import { LAYOUT_EXPORT_REQUEST_LIMITS } from '@/lib/layout-projects';
import {
  LAYOUT_EXPORT_DRAW_ROUTE,
  LAYOUT_SERVER_CLIP_DAY_LIMIT,
  LAYOUT_SERVER_CLIP_LIMITS,
  areLayoutServerClipsDisabled,
  chooseLayoutClipDrawer,
  wakeLayoutClipDrawing,
} from '@/lib/layout-server-clip';

const logger = vi.hoisted(() => ({ logBackendError: vi.fn(), logBackendInfo: vi.fn(), logBackendWarning: vi.fn() }));
vi.mock('@/lib/backend-logger', () => logger);

const service = {} as SupabaseClient;
const choose = (over: Partial<Parameters<typeof chooseLayoutClipDrawer>[0]> = {}) => {
  const estimateMs = vi.fn(async () => 20_400);
  const enforceRateLimit = vi.fn(async () => ({}) as never);
  return {
    estimateMs,
    enforceRateLimit,
    drawer: chooseLayoutClipDrawer({ serviceClient: service, doc: createLayoutDoc({ name: 'x' }), shotId: 'sh1', env: {}, canWake: () => true, estimateMs, enforceRateLimit, ...over }),
  };
};

describe('who draws a clip an agent asks for', () => {
  it('is this server, once the site’s day has counted it', async () => {
    const { drawer, enforceRateLimit } = choose();
    expect(await drawer).toEqual({ by: 'server', expectedSeconds: 21 });
    // One count for everybody, never one an account could be given of its own.
    expect(enforceRateLimit).toHaveBeenCalledExactlyOnceWith(service, { scope: 'layout-server-clip:site', limit: 60, windowSeconds: 86_400, key: 'site' });
  });

  it('is a studio for a clip that would take too long, which spends nothing of the day', async () => {
    const at = async (ms: number) => {
      const { drawer, enforceRateLimit } = choose({ estimateMs: async () => ms });
      return [await drawer, enforceRateLimit.mock.calls.length];
    };
    expect(await at(200_000)).toEqual([{ by: 'server', expectedSeconds: 200 }, 1]);
    expect(await at(200_001)).toEqual([{ by: 'studio', why: 'too_long' }, 0]);
    expect(await at(Number.NaN)).toEqual([{ by: 'studio', why: 'too_long' }, 0]);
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

  it('says when it could not be queued, and a wake that fails is only logged', async () => {
    expect(wakeLayoutClipDrawing({ requestId: 'r-1', runAfterResponse: undefined })).toBe(false);
    expect(wakeLayoutClipDrawing({ requestId: 'r-1', runAfterResponse: () => { throw new Error('no request'); } })).toBe(false);
    const tasks: Array<() => Promise<unknown>> = [];
    wakeLayoutClipDrawing({ requestId: 'r-1', runAfterResponse: (task) => void tasks.push(task), wake: async () => { throw new Error('401'); } });
    await expect(tasks[0]!()).resolves.toBeUndefined();
    expect(logger.logBackendError).toHaveBeenCalledWith('failed_to_wake_layout_clip_drawing', expect.objectContaining({ requestId: 'r-1' }));
  });
});
