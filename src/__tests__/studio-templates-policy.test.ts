import { existsSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import mobileApiContract from '../../contracts/mobile-api-v1.json';
import { STUDIO_TEMPLATE_CARDS } from '@/components/templates/studio-template-cards';
import { NameCorpus, isObjectNamed } from '@/lib/storage-orphans';
import { STUDIO_CRON_PASS_MS, StudioPicturesRefusedError } from '@/lib/studio-recipe';
import { STUDIO_RECIPES, findStudioRecipe, studioTemplateIds } from '@/lib/studio-recipes';
import { STUDIO_TEMPLATE_PAGES } from '@/lib/studio-template-pages';
import {
  ANIME_STUDIO_DEFAULT_SETTINGS,
  animeStudioStartBody,
  animeStudioStartFailure,
  keepAnimeStudioRunMedia,
  readAnimeStudioRunView,
  studioFailureText,
  studioPath,
  studioSceneShape,
  type AnimeStudioRunView,
} from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';

describe('the words of a scene that could not be made', () => {
  it('says what happened, and what to do about it apart from that', () => {
    expect(studioFailureText('The model refused it. Try another one. Nothing was charged.'))
      .toEqual({ title: 'The model refused it', body: 'Try another one. Nothing was charged.' });
    expect(studioFailureText('The model refused it.')).toEqual({ title: 'The model refused it.' });
    expect(studioFailureText(null)).toEqual({ title: 'This one could not be made.' });
  });

  it('leaves what was charged out of the title, whatever a template says', () => {
    const own = STUDIO_RECIPES.flatMap(({ words }) => [...Object.values(words.failures ?? {}), ...Object.values(words.pictureRefusals ?? {})]);
    expect(own.length).toBeGreaterThan(4);
    for (const message of own) {
      const { title, body } = studioFailureText(message);
      expect(title, message).not.toMatch(/charged/);
      // Two lines of a phone's title type.
      expect(title.length, title).toBeLessThanOrEqual(60);
      expect(body, message).toMatch(/charged/);
    }
  });
});

describe('the templates the engine makes', () => {
  it('each has a name of its own, words for giving it nothing, and something to film from', () => {
    expect(new Set(studioTemplateIds()).size).toBe(STUDIO_RECIPES.length);
    for (const recipe of STUDIO_RECIPES) {
      expect(findStudioRecipe(recipe.id)).toBe(recipe);
      expect(recipe.name && recipe.words.nothingGiven, recipe.id).toBeTruthy();
      expect(recipe.takes.pictures.min, recipe.id).toBeLessThanOrEqual(recipe.takes.pictures.max);
      // With no frame drawn, the film opens on a picture the person must then have given.
      if (!recipe.frame) expect(recipe.takes.pictures.min, recipe.id).toBeGreaterThan(0);
    }
  });

  it('each has a page search engines are told of, and a card on Templates, in one order', () => {
    expect(STUDIO_TEMPLATE_PAGES).toEqual(STUDIO_RECIPES.map(({ id, name }) => ({ slug: id, name })));
    for (const { slug } of STUDIO_TEMPLATE_PAGES) expect(existsSync(`src/app/templates/${slug}/page.tsx`), slug).toBe(true);
    // Manga to anime's card waits for its preview clip, and this goes when the card comes.
    const waiting = ['manga-to-anime'];
    expect([...STUDIO_TEMPLATE_CARDS.map(({ template }) => template), ...waiting]).toEqual(studioTemplateIds());
  });

  it('each writes in less time than the cron\'s pass has, or a run nobody watches would never be written', () => {
    for (const { id, writeBudgetMs = 110_000 } of STUDIO_RECIPES) {
      expect(writeBudgetMs, id).toBeGreaterThanOrEqual(110_000);
      expect(writeBudgetMs, id).toBeLessThanOrEqual(STUDIO_CRON_PASS_MS - 20_000);
    }
  });

  it('knows no other', () => {
    for (const id of ['', 'nobody-makes-this', null, undefined]) expect(findStudioRecipe(id)).toBeNull();
  });
});

describe('asking for a template', () => {
  it('names it in the address, and leaves Anime Studio\'s addresses as installed apps send them', () => {
    expect(studioPath('/api/anime-studio/runs', 'test-template')).toBe('/api/anime-studio/runs?template=test-template');
    expect(studioPath('/api/anime-studio/runs', 'anime-studio')).toBe('/api/anime-studio/runs');
  });

  it('sends pictures in order, and nothing of them when there are none', () => {
    const body = (pictures?: Parameters<typeof animeStudioStartBody>[0]['pictures']) => animeStudioStartBody({
      idempotencyKey: 'k', idea: ' a hero ', settings: ANIME_STUDIO_DEFAULT_SETTINGS, editIfRefused: true, startFrame: null, endFrame: null, expectedCostCredits: 100, pictures,
    });
    expect(body([{ url: 'https://x/1.png', storagePath: 'u/1.png' }, { url: 'https://x/2.png', storagePath: null }]).pictures)
      .toEqual([{ url: 'https://x/1.png', storagePath: 'u/1.png' }, { url: 'https://x/2.png' }]);
    expect(body()).toEqual(body([]));
    expect(body()).not.toHaveProperty('pictures');
  });

  it('lets a key go after each refusal of a template\'s own', () => {
    for (const { status, body } of Object.values(mobileApiContract.endpoints.startAnimeStudioRun.templateErrors)) {
      expect(animeStudioStartFailure(status, body.code), body.code).toBe('refused');
    }
  });
});

describe('drawing a scene', () => {
  it('tells a tall one from a wide one, and draws a shape it cannot read as Anime Studio\'s', () => {
    expect(studioSceneShape('9:16')).toEqual({ width: 9, height: 16, tall: true });
    expect(studioSceneShape('1:1')).toEqual({ width: 1, height: 1, tall: false });
    for (const odd of ['16:9', '', 'auto', '16:0', '16/9', '9:16:1']) expect(studioSceneShape(odd), odd).toEqual({ width: 16, height: 9, tall: false });
  });
});

describe('reading a run of a template', () => {
  const view = (extra: Record<string, unknown>) => readAnimeStudioRunView({ id: 'r', status: 'filming', ...extra }) as AnimeStudioRunView;

  it('reads its template, its shape and its pictures, and a server that sends none as Anime Studio', () => {
    expect(view({ template: 'test-template', aspectRatio: '9:16', pictures: [{ url: 'https://x/1.png' }, { url: null }, 'nonsense'] }))
      .toMatchObject({ template: 'test-template', aspectRatio: '9:16', pictures: [{ url: 'https://x/1.png' }, { url: null }] });
    expect(view({})).toMatchObject({ template: 'anime-studio', aspectRatio: '16:9', pictures: [] });
  });

  it('keeps the pictures already on screen when a read signs them again, and takes one that could not be signed before', () => {
    const pictures = (...urls: Array<string | null>) => view({ pictures: urls.map((url) => ({ url })) });
    expect(keepAnimeStudioRunMedia(pictures('https://x/1.png?token=1', null), pictures('https://x/1.png?token=2', 'https://x/2.png?token=2')).pictures)
      .toEqual([{ url: 'https://x/1.png?token=1' }, { url: 'https://x/2.png?token=2' }]);
  });
});

describe('pictures a writer turns down', () => {
  it('keeps the reason to what the table takes', () => {
    expect(new StudioPicturesRefusedError('no-character').reason).toBe('no-character');
    expect(new StudioPicturesRefusedError('Something Else!').reason).toBe('other');
  });
});

describe('storage', () => {
  it('counts a picture given to a run as named, so the orphan sweep leaves it', () => {
    const corpus = new NameCorpus(Date.now());
    corpus.addRow({ id: 'r', given_pictures: [{ url: 'https://x/other', storagePath: 'user-1/page.png' }] });
    expect(isObjectNamed(corpus, 'uploads', 'user-1/page.png')).toBe(true);
    expect(isObjectNamed(corpus, 'uploads', 'user-1/nobody.png')).toBe(false);
  });
});
