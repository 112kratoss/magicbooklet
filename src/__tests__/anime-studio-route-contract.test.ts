import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import mobileApiContract from '../../contracts/mobile-api-v1.json';
import {
  createAnimeStudioRunForRoute,
  quoteAnimeStudioForRoute,
  resumeAnimeStudioRunForRoute,
} from '@/lib/anime-studio-route-service';

// The switch answers before the request is read, so no request or client is needed here.
const input = {} as never;

describe('Anime Studio routes against the mobile contract', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('refuses a quote, a start and a resume while paused, as the contract pins, and leaves reads open', async () => {
    vi.stubEnv('ANIME_STUDIO_DISABLED', '1');
    const endpoints = mobileApiContract.endpoints;
    const answers = {
      quoteAnimeStudio: await quoteAnimeStudioForRoute(input),
      startAnimeStudioRun: await createAnimeStudioRunForRoute(input),
      resumeAnimeStudioRun: await resumeAnimeStudioRunForRoute(input, '44444444-4444-4444-8444-444444444444'),
    };
    for (const [key, answer] of Object.entries(answers)) {
      const pinned = endpoints[key as keyof typeof answers].errors.paused;
      expect(answer, key).toMatchObject({ ok: false, status: pinned.status, body: pinned.body });
    }
    // The switch stops new work only: a scene already started is read, and moved on, to its end.
    expect(endpoints.listAnimeStudioRuns.errors).not.toHaveProperty('paused');
    expect(endpoints.getAnimeStudioRun.errors).not.toHaveProperty('paused');
  });
});
