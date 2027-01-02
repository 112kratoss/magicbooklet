// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { canWakeCronRoutes, wakeCronRoute } from '@/lib/cron-route-wake';

// A film of an edit and a studio template's writer are started by a wake: where none could be sent,
// whoever asks has to be told so, and nothing may be accepted that would then never start.
describe('waking a cron route', () => {
  it.each([
    ['no site address', { siteUrl: undefined, cronSecret: 'secret' }],
    ['an address that is none', { siteUrl: 'magicbooklet', cronSecret: 'secret' }],
    ['no cron secret', { siteUrl: 'https://example.com', cronSecret: ' ' }],
  ])('cannot be done with %s: it says so, sends nothing and throws nothing', async (_what, settings) => {
    const fetchImpl = vi.fn();
    expect(canWakeCronRoutes(settings)).toBe(false);
    await expect(wakeCronRoute({ route: '/api/cron/video-edit-film', params: {}, name: 'x' }, { ...settings, fetchImpl })).resolves.toBe('not_configured');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('can be done with both set', () => {
    expect(canWakeCronRoutes({ siteUrl: 'https://example.com', cronSecret: 'secret' })).toBe(true);
  });
});
