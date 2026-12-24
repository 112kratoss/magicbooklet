import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A phone on a bundle older than Meta and Sand AI in the app's AI-data question (0.2.1, which
 * takes no update over the air, or any phone before it restarts) would send them a person's
 * prompt and pictures unasked. The server refuses its start before anything is held or sent.
 */
const start = vi.hoisted(() => vi.fn());
vi.mock('@/lib/unified-generation-start-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/unified-generation-start-service')>()),
  startUnifiedGenerationForRoute: start,
}));

import { appAsksAboutModelAlone, refuseUnnamedModelMaker } from '@/lib/app-model-maker-consent';
import { postUnifiedGenerationForRoute } from '@/lib/unified-generation-route-service';

/** The app as it was before consent version 5, which sent no such header. */
const OLD_APP = { 'x-magicbooklet-client': 'mobile', 'x-magicbooklet-app-version': '0.2.1' };
const NEW_APP = { ...OLD_APP, 'x-magicbooklet-app-version': '0.2.3', 'x-magicbooklet-ai-consent-version': '5' };

const request = (headers: Record<string, string>) => new Request('http://localhost/api/generations', { method: 'POST', headers });

function routeInput(headers: Record<string, string>, body: Record<string, unknown>) {
  return {
    request: request(headers),
    createUserSupabase: () => ({
      auth: { getUser: async () => ({ data: { user: { id: 'user-1' } }, error: null }) },
    }),
    createAdminSupabase: () => ({}),
    kieApiKey: 'configured',
    readRequestBody: async () => body,
  };
}

const NEEDS_UPDATE = { ok: false, status: 422, body: { code: 'APP_UPDATE_NEEDED_FOR_MODEL' } };

beforeEach(() => {
  start.mockReset().mockResolvedValue({ success: true, predictionId: 'task-1' });
});

describe('a start from the app on a maker it asks about alone', () => {
  it('knows those models and no other', () => {
    expect(['muse-video-2.0', 'magi-2'].every(appAsksAboutModelAlone)).toBe(true);
    expect(['seedance-2-mini', 'kling-4.5-preview', 'no-such-model', '', null, undefined, 7].some(appAsksAboutModelAlone)).toBe(false);
  });

  it.each(['muse-video-2.0', 'magi-2'])('is refused on %s for a bundle that does not name its maker, with words the old app shows', async (modelId) => {
    const answer = await postUnifiedGenerationForRoute(routeInput(OLD_APP, { kind: 'video', modelId, prompt: 'A cat' }));
    expect(answer).toMatchObject(NEEDS_UPDATE);
    expect(answer.body.error).toMatch(/newest version of the app.*No credits were used/);
    expect(start).not.toHaveBeenCalled();
  });

  it('goes ahead for a bundle that does, on the website, and on every other model', async () => {
    const send = async (headers: Record<string, string>, modelId: string) => (
      (await postUnifiedGenerationForRoute(routeInput(headers, { kind: 'video', modelId, prompt: 'A cat' }))).ok
    );
    expect(await send(NEW_APP, 'muse-video-2.0')).toBe(true);
    expect(await send({}, 'muse-video-2.0')).toBe(true);
    expect(await send(OLD_APP, 'seedance-2-mini')).toBe(true);
    expect(start).toHaveBeenCalledTimes(3);
  });

  it('reads an older version, or one it cannot read, as not naming the maker', () => {
    for (const version of ['4', '0', '', 'five', '5.5', '-5']) {
      expect(refuseUnnamedModelMaker(request({ ...NEW_APP, 'x-magicbooklet-ai-consent-version': version }), 'magi-2'), version).not.toBeNull();
    }
    expect(refuseUnnamedModelMaker(request({ ...NEW_APP, 'x-magicbooklet-ai-consent-version': '6' }), 'magi-2')).toBeNull();
  });

  it('is told the version by every request the app makes', () => {
    expect(readFileSync('ugc-mobile/lib/auth.tsx', 'utf8')).toContain('aiConsentVersion: AI_DATA_CONSENT_VERSION');
  });
});
