import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  AppUpdateNeededForModelError,
  appAsksAboutModelAlone,
  assertAppNamedModelMaker,
} from '@/lib/app-model-maker-consent';
import { STUDIO_RECIPES } from '@/lib/studio-recipes';
import { mapGenerationStartRouteError } from '@/lib/unified-generation-route-service';

/**
 * A phone on a bundle older than Meta and Sand AI in the app's AI-data question (0.2.1, which
 * takes no update over the air, or any phone before it restarts) would send them a person's
 * prompt and pictures unasked. The server refuses its new run before anything is held or sent;
 * unified-generation-start-service.test.ts holds where in the start that happens.
 */
const OLD_APP = { 'x-magicbooklet-client': 'mobile', 'x-magicbooklet-app-version': '0.2.1' };
const NEW_APP = { ...OLD_APP, 'x-magicbooklet-app-version': '0.2.3', 'x-magicbooklet-ai-consent-version': '5' };

const check = (headers: Record<string, string>, modelId: string) => () => assertAppNamedModelMaker(
  new Request('http://localhost/api/generations', { method: 'POST', headers }),
  modelId,
);

describe('a run from the app on a maker it asks about alone', () => {
  it('knows those models and no other', () => {
    expect(['muse-video-2.0', 'magi-2'].every(appAsksAboutModelAlone)).toBe(true);
    expect(['seedance-2-mini', 'kling-4.5-preview', 'no-such-model', '', null, undefined, 7].some(appAsksAboutModelAlone)).toBe(false);
  });

  it('is refused for a bundle that does not name the maker, and for no other caller or model', () => {
    for (const modelId of ['muse-video-2.0', 'magi-2']) {
      expect(check(OLD_APP, modelId), modelId).toThrow(AppUpdateNeededForModelError);
      expect(check(NEW_APP, modelId), modelId).not.toThrow();
      expect(check({}, modelId), modelId).not.toThrow();
    }
    expect(check(OLD_APP, 'seedance-2-mini')).not.toThrow();
  });

  it('reads an older version, or one it cannot read, as not naming the maker', () => {
    for (const version of ['4', '0', '', 'five', '5.5', '-5']) {
      expect(check({ ...NEW_APP, 'x-magicbooklet-ai-consent-version': version }, 'magi-2'), version).toThrow(AppUpdateNeededForModelError);
    }
    expect(check({ ...NEW_APP, 'x-magicbooklet-ai-consent-version': '6' }, 'magi-2')).not.toThrow();
  });

  it('is answered with words an old bundle shows as they are', () => {
    const answer = mapGenerationStartRouteError(new AppUpdateNeededForModelError(), { logEvent: 'x', fallbackMessage: 'x' });
    expect(answer).toMatchObject({ ok: false, status: 422, body: { code: 'APP_UPDATE_NEEDED_FOR_MODEL' } });
    expect(answer.body.error).toMatch(/newest version of the app.*No credits were used/);
  });

  it('is told the version by every request the app makes', () => {
    expect(readFileSync('ugc-mobile/lib/auth.tsx', 'utf8')).toContain('aiConsentVersion: AI_DATA_CONSENT_VERSION');
  });

  // Their steps start on the server, below that check, and the app asks about no model for them.
  it('is never a studio template, which the app starts without naming a model', () => {
    expect(STUDIO_RECIPES.length).toBeGreaterThan(0);
    for (const recipe of STUDIO_RECIPES) {
      expect(appAsksAboutModelAlone(recipe.film.modelId), recipe.id).toBe(false);
      expect(appAsksAboutModelAlone(recipe.frame?.modelId), recipe.id).toBe(false);
    }
  });
});
