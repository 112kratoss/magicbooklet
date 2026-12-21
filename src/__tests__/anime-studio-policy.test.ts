import { describe, expect, it } from 'vitest';

import {
  ANIME_STUDIO_DEFAULT_SETTINGS,
  animeStudioChangeNote,
  animeStudioStartBody,
  readAnimeStudioRunView,
} from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';

describe('readAnimeStudioRunView', () => {
  it('reads a run and refuses what is not one', () => {
    expect(readAnimeStudioRunView(null)).toBeNull();
    expect(readAnimeStudioRunView({ id: 'r', status: 'cooking' })).toBeNull();
    const run = readAnimeStudioRunView({
      id: 'r', status: 'filming', rewritesUsed: 1, idea: 'a duel',
      settings: { durationSeconds: 15, quality: '1080p' },
      cast: [{ screenName: 'THE RUBBER PIRATE' }, { name: 'dropped' }],
      frame: { generationId: 'g1', url: 'https://x/f.png' }, video: { generationId: 'g2' },
    });
    expect(run).toMatchObject({
      stageLabel: 'Adjusting the scene and filming again',
      settings: { durationSeconds: 15, quality: '1080p' },
      cast: [{ screenName: 'THE RUBBER PIRATE' }],
      frame: { generationId: 'g1', url: 'https://x/f.png' },
      video: { generationId: 'g2', url: null },
    });
  });
});

describe('animeStudioStartBody', () => {
  it('sends the key, the trimmed idea, the settings, a frame only when given and the price shown', () => {
    expect(animeStudioStartBody({
      idempotencyKey: 'k', idea: '  luffy vs zoro  ', settings: ANIME_STUDIO_DEFAULT_SETTINGS, startFrame: null, expectedCostCredits: 100,
    })).toEqual({ idempotencyKey: 'k', idea: 'luffy vs zoro', settings: { durationSeconds: 10, quality: '480p' }, expectedCostCredits: 100 });
    expect(animeStudioStartBody({
      idempotencyKey: 'k', idea: 'x', settings: ANIME_STUDIO_DEFAULT_SETTINGS, startFrame: { url: 'https://s/f', storagePath: 'u/f.png' }, expectedCostCredits: null,
    })).toMatchObject({ startFrame: { url: 'https://s/f', storagePath: 'u/f.png' } });
  });
});

describe('animeStudioChangeNote', () => {
  it('says nothing for a first try that only used descriptive names', () => {
    expect(animeStudioChangeNote({ renamed: ['THE RUBBER PIRATE'], realPeopleReplaced: false, softened: false, madeNonSexual: false }, 0)).toBeNull();
  });
});
