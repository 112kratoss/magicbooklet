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
import { isAiMakerName } from '../../ugc-mobile/lib/model-catalog/protocol';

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

  // Every bundle in people's hands puts one question that names these, and an answer from version 4
  // on holds for them (`OLDEST_ANSWER_THAT_HOLDS`). A company that joined later is not in that answer.
  const NAMED_BY_EVERY_ANSWER = [
    'Google', 'OpenAI', 'ByteDance', 'Kuaishou', 'Alibaba', 'MiniMax',
    'xAI', 'Ideogram', 'Black Forest Labs', 'PixVerse', 'ShengShu', 'Lightricks',
    'Anthropic',
  ];

  it('has the apps ask by name about every maker their one question did not name', () => {
    // A new company's model reaches phones with no app update: the server names it to the app, and
    // refuses a run that comes without its name. Left off the set, an old bundle would send to it unasked.
    for (const maker of new Set(mobileModelIds.map((id) => makerOf[id]))) {
      expect(MAKERS_THE_APPS_ASK_ABOUT_ALONE.has(maker as never), maker).toBe(!NAMED_BY_EVERY_ANSWER.includes(maker));
    }
    // Enhancing names no maker, so its writers' makers are ones every answer that holds has named.
    for (const maker of [...PROMPT_ENHANCER_MAKERS, ...ADVANCED_ENHANCER_MAKERS]) expect(NAMED_BY_EVERY_ANSWER).toContain(maker);
  });

  it('gives each maker a name the app can put in its question', () => {
    // The app drops any other name, asks nothing, and the server then refuses every run on that maker.
    for (const { maker } of AI_MODEL_MAKERS) expect(isAiMakerName(maker), maker).toBe(true);
  });

  it('spells each maker as the app does, and names no company in the app that receives nothing', () => {
    // Another spelling would put a question about a company the person has already allowed.
    const receiving = new Set([...mobileModelIds.map((id) => makerOf[id]), ...PROMPT_ENHANCER_MAKERS, ...ADVANCED_ENHANCER_MAKERS]);
    for (const maker of mobileMakers()) expect(receiving, maker).toContain(maker);
    for (const maker of NAMED_BY_EVERY_ANSWER) expect(mobileMakers(), maker).toContain(maker);
  });

  it('knows its later makers’ models by their ids where the server has not said', () => {
    const version = Number(/export const AI_DATA_CONSENT_VERSION = (\d+);/.exec(readFileSync('ugc-mobile/lib/ai-data-consent.ts', 'utf8'))?.[1]);
    const makers = laterMakers();
    expect(makers.map(({ maker }) => maker).sort()).toEqual([...mobileMakers()].filter((maker) => !NAMED_BY_EVERY_ANSWER.includes(maker)).sort());
    for (const { maker, since, modelIds } of makers) {
      expect(since, maker).toBeLessThanOrEqual(version);
      expect(mobileModelIds.filter((id) => modelIds.test(id)), maker).toEqual(mobileModelIds.filter((id) => makerOf[id] === maker));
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
    // Enhance is shown a run's pictures, not its words alone.
    expect(page).toMatch(/For Enhance prompt, the text of your prompt, and the frames or reference pictures/);
    expect(readFileSync('ugc-mobile/app/ai-data-sharing.tsx', 'utf8')).toContain('/privacy#ai-processing');
  });
});
