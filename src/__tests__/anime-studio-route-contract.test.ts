import { readFileSync } from 'node:fs';

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import mobileApiContract from '../../contracts/mobile-api-v1.json';
import { createAnimeStudioRun } from '@/lib/anime-studio-run-service';
import { MANGA_TO_ANIME_TEMPLATE_ID } from '../../ugc-mobile/lib/manga-to-anime-policy/manga-to-anime-policy';
import { fakeStudioDatabase } from './studio-run-test-support';
import {
  ANIME_STUDIO_PASS_BUDGET_MS,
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

  it('keeps the look and the language a template is started with, and takes a start of an app that sends neither', async () => {
    const start = async (change: Record<string, unknown>) => {
      const pinned = mobileApiContract.endpoints.startAnimeStudioRun.requestVariants.template;
      const user = '00000000-0000-4000-8000-0000000000aa';
      const { run } = await createAnimeStudioRun({
        client: fakeStudioDatabase().client, userId: user, surface: 'app', template: MANGA_TO_ANIME_TEMPLATE_ID,
        body: { ...pinned, pictures: [{ url: `https://x.supabase.co/storage/v1/object/sign/uploads/${user}/page-1.jpg?token=t`, storagePath: `uploads/${user}/page-1.jpg` }], ...change },
      }, { quote: async () => ({ writer: 2, frame: 80, video: 100, total: 182, catalogRevision: 'r' }), readBalance: async () => 1000, measure: async () => null });
      return [run.look, run.language];
    };
    expect(await start({})).toEqual(['film-3d', 'ja']);
    expect(await start({ look: undefined, language: undefined })).toEqual(['anime', null]);
    expect(await start({ look: 'oil paint', language: 'xx' })).toEqual(['anime', null]);
  });

  it('lets each route that drives a run live longer than the pass it starts, and no longer than Vercel allows', () => {
    for (const route of ['runs', 'runs/[id]', 'runs/[id]/resume']) {
      const [, seconds] = /export const maxDuration = (\d+);/.exec(readFileSync(`src/app/api/anime-studio/${route}/route.ts`, 'utf8')) ?? [];
      expect(Number(seconds) * 1_000, route).toBeGreaterThanOrEqual(ANIME_STUDIO_PASS_BUDGET_MS + 30_000);
      expect(Number(seconds), route).toBeLessThanOrEqual(800);
    }
  });
});
