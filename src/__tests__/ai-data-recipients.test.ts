import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  ADVANCED_ENHANCER_MAKERS,
  AI_MODEL_MAKER_BY_MODEL_ID,
  AI_MODEL_MAKERS,
  MAKERS_THE_APPS_ASK_ABOUT_ALONE,
  PROMPT_ENHANCER_MAKERS,
} from '@/lib/ai-data-recipients';
import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import { IMAGE_MODELS, MOTION_MODELS, SOUND_EFFECT_MODELS, VIDEO_MODELS, VOICEOVER_MODELS } from '@/lib/models';

/**
 * App Review rejected iOS 0.1.6 (55) under guidelines 5.1.1(i) and 5.1.2(i):
 * the app sent prompts and media to third-party AI services without naming
 * them and asking first. The app now asks before sending, and the privacy
 * policy lists who receives what. These cases keep both lists complete as
 * models are added.
 */

const makerOf = AI_MODEL_MAKER_BY_MODEL_ID as Record<string, string>;
const policyMakers = new Set<string>(AI_MODEL_MAKERS.map(({ maker }) => maker));

// The mobile app names the makers of the models it can send to: the catalog's mobile
// build, which leaves out a model whose `availability` keeps it on the web (PixVerse V6
// until an app update names its maker). It offers no voice or sound models, so their
// maker is left out there.
const mobileModelIds = buildGenerationModelCatalog({ platform: 'mobile', schemaVersion: 2 }).models.map((model) => model.id);
const allModelIds = [
  ...Object.keys(IMAGE_MODELS),
  ...Object.keys(VIDEO_MODELS),
  ...Object.keys(MOTION_MODELS),
  ...Object.keys(VOICEOVER_MODELS),
  ...Object.keys(SOUND_EFFECT_MODELS),
];

function mobileMakers() {
  const source = readFileSync('ugc-mobile/lib/ai-data-consent.ts', 'utf8');
  const list = source.match(/export const AI_MODEL_MAKERS = \[([\s\S]*?)\] as const;/)?.[1];
  if (!list) throw new Error('AI_MODEL_MAKERS not found in ugc-mobile/lib/ai-data-consent.ts');
  return new Set([...list.matchAll(/'([^']+)'/g)].map((match) => match[1]));
}

/** The app's makers asked about on their own, with the rule that recognises their models. */
function laterMakers() {
  const source = readFileSync('ugc-mobile/lib/ai-data-consent.ts', 'utf8');
  const list = source.match(/const LATER_MAKERS = \[([\s\S]*?)\] as const;/)?.[1];
  if (!list) throw new Error('LATER_MAKERS not found in ugc-mobile/lib/ai-data-consent.ts');
  return [...list.matchAll(/\{ maker: '([^']+)', since: (\d+), modelIds: \/(.+?)\/ \}/g)]
    .map(([, maker, since, pattern]) => ({ maker, since: Number(since), modelIds: new RegExp(pattern) }));
}

describe('who receives a person’s prompts and media', () => {
  it.each(allModelIds)('%s names its maker', (id) => {
    expect(makerOf[id]).toBeTruthy();
  });

  it('names no model that the catalog no longer has', () => {
    expect(Object.keys(makerOf).sort()).toEqual([...allModelIds].sort());
  });

  it('lists every maker in the privacy policy, once', () => {
    for (const maker of Object.values(makerOf)) expect(policyMakers).toContain(maker);
    for (const maker of PROMPT_ENHANCER_MAKERS) expect(policyMakers).toContain(maker);
    for (const maker of ADVANCED_ENHANCER_MAKERS) expect(policyMakers).toContain(maker);
    expect(policyMakers.size).toBe(AI_MODEL_MAKERS.length);
  });

  it('names exactly the makers the mobile app can send to, in the question it asks first', () => {
    const expected = new Set([...mobileModelIds.map((id) => makerOf[id]), ...PROMPT_ENHANCER_MAKERS, ...ADVANCED_ENHANCER_MAKERS]);
    expect([...mobileMakers()].sort()).toEqual([...expected].sort());
  });

  it('asks about each later maker by exactly its own models, for someone who answered before it joined', () => {
    // A model of Meta's the app did not recognise would go to Meta without the question; one of
    // another maker's would put a question about a company that receives nothing.
    const makers = laterMakers();
    // The version as well: the server refuses a run for a bundle older than it.
    expect(new Map(makers.map(({ maker, since }) => [maker, since]))).toEqual(MAKERS_THE_APPS_ASK_ABOUT_ALONE);
    const version = Number(/export const AI_DATA_CONSENT_VERSION = (\d+);/.exec(readFileSync('ugc-mobile/lib/ai-data-consent.ts', 'utf8'))?.[1]);
    for (const { maker, since, modelIds } of makers) {
      expect(since, maker).toBeLessThanOrEqual(version);
      expect(mobileModelIds.filter((id) => modelIds.test(id)), maker).toEqual(mobileModelIds.filter((id) => makerOf[id] === maker));
      expect(mobileModelIds.some((id) => makerOf[id] === maker), maker).toBe(true);
    }
    // Enhancing passes no model, so its writers' makers are ones every answer that holds has named.
    for (const maker of [...PROMPT_ENHANCER_MAKERS, ...ADVANCED_ENHANCER_MAKERS]) {
      expect(MAKERS_THE_APPS_ASK_ABOUT_ALONE.has(maker), maker).toBe(false);
    }
  });

  it('says the enhancer is GPT, and Gemini when GPT fails, as the app and the policy do', async () => {
    const { PROMPT_ENHANCER_PROVIDER_MODEL, PROMPT_ENHANCER_FALLBACK_MODEL } = await import('@/lib/prompt-enhancer');
    expect(PROMPT_ENHANCER_PROVIDER_MODEL).toMatch(/^gpt-/);
    expect(PROMPT_ENHANCER_FALLBACK_MODEL).toMatch(/^gemini-/);
    expect(PROMPT_ENHANCER_MAKERS).toEqual(['OpenAI', 'Google']);
    // The app's module loads React Native storage, so its words are read from the source, as its list is above.
    expect(readFileSync('ugc-mobile/lib/ai-data-consent.ts', 'utf8')).toContain('Enhance prompt uses OpenAI’s GPT, or Google’s Gemini');
    const policyLine = (maker: string) => AI_MODEL_MAKERS.find((entry) => entry.maker === maker)?.models ?? '';
    expect(policyLine('OpenAI')).toContain('GPT for Enhance prompt');
    expect(policyLine('Google')).toContain('Gemini for Enhance prompt');
  });

  it('gives the policy an AI section the app can link to, naming Kie.ai and reading the maker list', () => {
    const page = readFileSync('src/app/privacy/page.tsx', 'utf8');
    expect(page).toContain('id="ai-processing"');
    expect(page).toContain('Kie.ai');
    expect(page).toContain('AI_MODEL_MAKERS.map');
    expect(readFileSync('ugc-mobile/app/ai-data-sharing.tsx', 'utf8')).toContain('/privacy#ai-processing');
  });
});
