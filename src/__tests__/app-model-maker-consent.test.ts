import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  AppUpdateNeededForModelError,
  aiMakerForApps,
  appAsksAboutModelAlone,
  assertAppNamedModelMaker,
} from '@/lib/app-model-maker-consent';
import { STUDIO_RECIPES } from '@/lib/studio-recipes';
import { mapGenerationStartRouteError } from '@/lib/unified-generation-route-service';

/**
 * A phone on a bundle from before the app asked about a maker by name (0.2.1, which takes no
 * update over the air, or any phone before it restarts) would send Meta or Sand AI a person's
 * prompt and pictures unasked. The server refuses its new run before anything is held or sent;
 * unified-generation-start-service.test.ts holds where in the start that happens.
 */
const APP = { 'x-magicbooklet-client': 'mobile', 'x-magicbooklet-app-version': '0.2.3' };
const naming = (maker: string) => ({ ...APP, 'x-magicbooklet-ai-maker': encodeURIComponent(maker) });

const check = (headers: Record<string, string>, modelId: string) => () => assertAppNamedModelMaker(
  new Request('http://localhost/api/generations', { method: 'POST', headers }),
  modelId,
);

describe('a run from the app on a maker it asks about alone', () => {
  it('knows those models and no other', () => {
    expect(['muse-video-2.0', 'magi-2'].every(appAsksAboutModelAlone)).toBe(true);
    expect(['seedance-2-mini', 'kling-4.5-preview', 'no-such-model', '', null, undefined, 7].some(appAsksAboutModelAlone)).toBe(false);
  });

  it('runs only when the app names its maker, which it does once the person has allowed it', () => {
    for (const [modelId, maker] of [['muse-video-2.0', 'Meta'], ['magi-2', 'Sand AI']]) {
      expect(aiMakerForApps(modelId)).toBe(maker);
      expect(check(APP, modelId), modelId).toThrow(AppUpdateNeededForModelError);
      expect(check(naming(maker), modelId), modelId).not.toThrow();
      // Another company's name, or nothing, is no permission for this one.
      for (const other of ['ByteDance', maker === 'Meta' ? 'Sand AI' : 'Meta', '']) {
        expect(check(naming(other), modelId), `${modelId}: ${other}`).toThrow(AppUpdateNeededForModelError);
      }
    }
  });

  it('is held to that for no other caller or model', () => {
    expect(check({}, 'muse-video-2.0')).not.toThrow();
    expect(check(APP, 'seedance-2-mini')).not.toThrow();
    expect(aiMakerForApps('no-such-model')).toBeNull();
  });

  it('is answered with words an old bundle shows as they are', () => {
    const answer = mapGenerationStartRouteError(new AppUpdateNeededForModelError(), { logEvent: 'x', fallbackMessage: 'x' });
    expect(answer).toMatchObject({ ok: false, status: 422, body: { code: 'APP_UPDATE_NEEDED_FOR_MODEL' } });
    expect(answer.body.error).toMatch(/newest version of the app.*No credits were used/);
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
