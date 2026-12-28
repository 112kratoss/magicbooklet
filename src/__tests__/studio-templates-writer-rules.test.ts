import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const models = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('@/lib/prompt-enhancer', async (original) => ({
  ...await original<typeof import('@/lib/prompt-enhancer')>(),
  callPromptEnhancer: models.call,
  callAdvancedPromptEnhancer: (_writer: string, ...ask: unknown[]) => models.call(...ask),
}));

import {
  CAST_RULES,
  NO_SEXUAL_CONTENT_RULE,
  SOURCE_WORKS_RULE,
  rewriteRules,
  type AnimeStudioScene,
  type AnimeStudioWriteInput,
} from '@/lib/anime-studio-writer';
import { StudioPicturesRefusedError, type StudioRecipe } from '@/lib/studio-recipe';
import { STUDIO_RECIPES } from '@/lib/studio-recipes';

const SCENE: AnimeStudioScene = {
  title: 'A duel', cast: [{ sourceNames: ['Kuro'], screenName: 'THE BLACK FOX', look: 'A fox in black armour.', realPerson: false }],
  sourceWorks: [], scene: 'THE BLACK FOX draws a sword.', drawsFrame: true, framePrompt: 'THE BLACK FOX on a roof.', brief: 'SHOT 1: ...',
};

/** Has a template write, and answers what stopped it, if anything did. */
async function write(recipe: StudioRecipe, input: Partial<AnimeStudioWriteInput> = {}): Promise<unknown> {
  models.call.mockReset().mockResolvedValue({ enhancedPrompt: JSON.stringify(SCENE) });
  const asked: AnimeStudioWriteInput = {
    idea: 'a fox', durationSeconds: 10, quality: '480p', givenFrameUrl: null, ideaRefused: false, rewrite: null, answerBy: Date.now() + 90_000,
    ...(recipe.takes.pictures.max ? { pictureUrls: ['https://x.supabase.co/1.png'] } : {}),
    ...input,
  };
  // A template may write in two parts: what the first one found is what the second goes on from.
  return recipe.write(asked).then((scene) => (scene.unfinished ? recipe.write({ ...asked, begun: scene }) : scene)).then(() => null, (error: unknown) => error);
}

/** The instructions a template casts its scene by, whatever it asks the models before that. */
async function castingAsk(recipe: StudioRecipe, input: Partial<AnimeStudioWriteInput> = {}): Promise<string> {
  await write(recipe, input);
  return models.call.mock.calls.map(([system]) => String(system)).find((system) => system.includes(CAST_RULES[0])) ?? '';
}

/** A template's writer is its own, and nothing else in the engine would miss these if it left them out. */
describe.each(STUDIO_RECIPES.map((recipe) => [recipe.id, recipe] as const))('the writer of %s', (_id, recipe) => {
  beforeEach(() => vi.clearAllMocks());

  it('is told how to rename a cast, to replace real people, and to write nothing sexual', async () => {
    const ask = await castingAsk(recipe);
    // A template may ask for more of a look than the studio's one sentence, never for less.
    expect(ask).toMatch(/^- look: /m);
    for (const rule of [...CAST_RULES.filter((rule) => !rule.startsWith('- look: ')), SOURCE_WORKS_RULE, NO_SEXUAL_CONTENT_RULE]) expect(ask).toContain(rule);
  });

  it('is told when the words asked for something sexual, or turns them down unasked', async () => {
    if (await write(recipe, { ideaRefused: true }) instanceof StudioPicturesRefusedError) {
      expect(models.call).not.toHaveBeenCalled();
      return;
    }
    const said = (text: string) => text.split('\n').filter((line) => /sexual/i.test(line)).length;
    expect(said(await castingAsk(recipe, { ideaRefused: true }))).toBeGreaterThan(said(await castingAsk(recipe)));
  });

  it('is told what a refusal means, and what was refused', async () => {
    for (const refusal of ['content_filter', 'real_person', 'prompt_gate'] as const) {
      const rewrite = { level: 2 as const, refusedStep: 'video' as const, refusal, redrawFrame: false, previous: SCENE };
      const ask = await castingAsk(recipe, { rewrite, runHasFrame: true });
      for (const line of rewriteRules(rewrite, null)) expect(ask, refusal).toContain(line);
    }
  });
});
