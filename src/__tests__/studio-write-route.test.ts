import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { ANIME_STUDIO_PASS_BUDGET_MS } from '@/lib/anime-studio-route-service';
import { routeIdentityPolicy } from '@/lib/route-identity-policy';
import { MANGA_TO_ANIME_RECIPE } from '@/lib/studio-recipe-manga-to-anime';
import { getStudioWriteRouteResponse } from '@/lib/studio-write-route-adapter-service';
import { STUDIO_WRITE_ROUTE, wakeStudioWriter } from '@/lib/studio-write-wake';

const RUN = '11111111-1111-4111-8111-111111111111';

function ask(query: string, change: Record<string, unknown> = {}) {
  const after: Array<() => Promise<unknown>> = [];
  const drive = vi.fn(async () => null);
  const check = vi.fn(async () => null);
  const response = getStudioWriteRouteResponse(new Request(`https://magicbooklet.com${STUDIO_WRITE_ROUTE}${query}`), {
    isAuthorizedCronRequest: () => true,
    createServiceClient: (() => ({ client: true })) as never,
    driveAnimeStudioRun: drive as never,
    checkStudioFilm: check as never,
    runAfterResponse: (task) => { after.push(task as () => Promise<unknown>); },
    ...change,
  });
  return { response, drive, check, after };
}

describe('the call a studio write is made in', () => {
  it('answers at once, and writes behind its answer, for as long as a call may last', async () => {
    const began = Date.now();
    const { response, drive, after } = ask(`?run=${RUN}`);
    expect((await response).status).toBe(202);
    expect(drive).not.toHaveBeenCalled();
    await after[0]();
    expect(drive).toHaveBeenCalledTimes(1);
    const [[pass]] = drive.mock.calls as unknown as [[{ passEndsAt: number; lockedBy: string }]];
    // Forced: the run was put off a little, so nobody else would take it first.
    expect(pass).toMatchObject({ runId: RUN, writerCall: true, force: true });
    expect(pass.passEndsAt - began).toBeGreaterThanOrEqual(ANIME_STUDIO_PASS_BUDGET_MS);
    expect(pass.passEndsAt - began).toBeLessThan(ANIME_STUDIO_PASS_BUDGET_MS + 5_000);
    const route = readFileSync(`src/app${STUDIO_WRITE_ROUTE}/route.ts`, 'utf8');
    expect(Number(/maxDuration = (\d+);/.exec(route)?.[1]) * 1_000).toBeGreaterThanOrEqual(ANIME_STUDIO_PASS_BUDGET_MS + 30_000);
  });

  it('looks at the film of a run that is done, which is nobody\'s to drive, and of no other', async () => {
    const done = ask(`?run=${RUN}`);
    await done.response;
    await done.after[0]();
    const [[pass]] = done.drive.mock.calls as unknown as [[{ passEndsAt: number; lockedBy: string }]];
    expect(done.check).toHaveBeenCalledExactlyOnceWith({ client: { client: true }, runId: RUN, lockedBy: pass.lockedBy, endsAt: pass.passEndsAt });
    const writing = ask(`?run=${RUN}`, { driveAnimeStudioRun: async () => ({ id: RUN, status: 'writing' }) });
    await writing.response;
    await writing.after[0]();
    expect(writing.check).not.toHaveBeenCalled();
  });

  it('is behind the cron\'s secret, and takes one run by its id', async () => {
    const stranger = ask(`?run=${RUN}`, { isAuthorizedCronRequest: () => false });
    expect((await stranger.response).status).toBe(401);
    for (const query of ['', '?run=', '?run=everything']) {
      const { response, after } = ask(query);
      expect((await response).status).toBe(400);
      expect(after).toEqual([]);
    }
    expect(stranger.after).toEqual([]);
    expect(routeIdentityPolicy(STUDIO_WRITE_ROUTE)).toBe('service');
  });

  it('is woken with the secret in a header, and the run in the address', async () => {
    const sent: Array<{ url: string; authorization: string | null }> = [];
    const fetchImpl = (async (url: URL, init: RequestInit) => {
      sent.push({ url: String(url), authorization: new Headers(init.headers).get('authorization') });
      return new Response('{}', { status: 202 });
    }) as never;
    expect(await wakeStudioWriter(RUN, { siteUrl: 'https://magicbooklet.com', cronSecret: 's', fetchImpl })).toBe('answered');
    expect(sent).toEqual([{ url: `https://magicbooklet.com${STUDIO_WRITE_ROUTE}?run=${RUN}`, authorization: 'Bearer s' }]);
  });

  it('is what Manga to anime is written in', () => {
    expect(MANGA_TO_ANIME_RECIPE.writesInCallsOfItsOwn).toBe(true);
  });
});
