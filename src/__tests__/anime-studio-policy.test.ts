import { describe, expect, it } from 'vitest';

import mobileApiContract from '../../contracts/mobile-api-v1.json';
import {
  ANIME_STUDIO_DEFAULT_SETTINGS,
  ANIME_STUDIO_DURATIONS,
  animeStudioChangeNote,
  animeStudioRunToResume,
  animeStudioStageLabel,
  animeStudioStartBody,
  animeStudioStartFailure,
  keepAnimeStudioRunMedia,
  readAnimeStudioRunView,
  readAnimeStudioSettings,
  type AnimeStudioRunView,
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
      idempotencyKey: 'k', idea: '  luffy vs zoro  ', settings: ANIME_STUDIO_DEFAULT_SETTINGS, startFrame: null, endFrame: null, expectedCostCredits: 100,
    })).toEqual({ idempotencyKey: 'k', idea: 'luffy vs zoro', settings: { durationSeconds: 10, quality: '480p' }, expectedCostCredits: 100 });
    expect(animeStudioStartBody({
      idempotencyKey: 'k', idea: 'x', settings: ANIME_STUDIO_DEFAULT_SETTINGS, startFrame: { url: 'https://s/f', storagePath: 'u/f.png' }, endFrame: null, expectedCostCredits: null,
    })).toEqual({ idempotencyKey: 'k', idea: 'x', settings: { durationSeconds: 10, quality: '480p' }, startFrame: { url: 'https://s/f', storagePath: 'u/f.png' } });
  });

  it('sends an end frame beside a start frame, and never alone: the model refuses one', () => {
    const base = { idempotencyKey: 'k', idea: 'x', settings: { durationSeconds: 45, quality: '1080p' } as const, expectedCostCredits: 1595 };
    const start = { url: 'https://s/a', storagePath: 'u/a.png' };
    const end = { url: 'https://s/b', storagePath: null };
    expect(animeStudioStartBody({ ...base, startFrame: start, endFrame: end })).toMatchObject({ startFrame: start, endFrame: { url: 'https://s/b' } });
    expect(animeStudioStartBody({ ...base, startFrame: null, endFrame: end })).not.toHaveProperty('endFrame');
  });
});

describe('readAnimeStudioSettings', () => {
  it('takes every length offered, and opens on 10 seconds for one that is not', () => {
    for (const durationSeconds of ANIME_STUDIO_DURATIONS) {
      expect(readAnimeStudioSettings({ durationSeconds, quality: '480p' })).toEqual({ durationSeconds, quality: '480p' });
    }
    expect(readAnimeStudioSettings({ durationSeconds: 20, quality: '480p' })).toEqual(ANIME_STUDIO_DEFAULT_SETTINGS);
  });
});

describe('animeStudioStartFailure', () => {
  it('lets a key go only for a refusal made after the server looked at it', () => {
    const pinned = Object.entries(mobileApiContract.endpoints.startAnimeStudioRun.errors)
      .map(([name, { status, body }]) => [name, animeStudioStartFailure(status, body.code)]);
    expect(Object.fromEntries(pinned)).toEqual({
      signedOut: 'unread',
      paused: 'unread',
      keyRequired: 'refused',
      ideaRequired: 'refused',
      startFrameRequired: 'refused',
      costChanged: 'refused',
      insufficientCredits: 'refused',
    });
    // Answers of the proxy's or the platform's own never reached the key either.
    for (const [status, code] of [
      [403, 'REGISTRATION_REQUIRED'],
      [429, 'RATE_LIMITED'],
      [409, 'MOBILE_SERVER_UPDATE_REQUIRED'],
      [426, 'MOBILE_UPDATE_REQUIRED'],
      [409, 'SESSION_MERGED'],
      [402, null],
      [404, null],
    ] as const) {
      expect(animeStudioStartFailure(status, code), `${status} ${code}`).toBe('unread');
    }
  });

  it('counts no answer, one that cannot be read and any fault as a scene that may have started', () => {
    expect(animeStudioStartFailure(0, null)).toBe('unknown');
    expect(animeStudioStartFailure(200, null)).toBe('unknown');
    expect(animeStudioStartFailure(500, 'ANIME_STUDIO_FAILED')).toBe('unknown');
    expect(animeStudioStartFailure(502, null)).toBe('unknown');
    expect(animeStudioStartFailure(503, 'IDENTITY_CHECK_UNAVAILABLE')).toBe('unknown');
  });
});

describe('animeStudioChangeNote', () => {
  it('says nothing of a film of the same characters, whatever a run stored before says of names and details', () => {
    expect(animeStudioChangeNote({ realPeopleReplaced: false, madeNonSexual: false })).toBeNull();
    const stored = { renamed: ['THE RUBBER PIRATE'], softened: true, realPeopleReplaced: false, madeNonSexual: false };
    expect(animeStudioChangeNote(stored)).toBeNull();
  });

  it('says which of the person\'s pictures a refused film was made without', () => {
    const changes = { realPeopleReplaced: false, madeNonSexual: false, frameDropped: true };
    expect(animeStudioChangeNote(changes)).toBe('We filmed it without the start frame, which the model would not film from.');
    expect(animeStudioChangeNote({ ...changes, endFrameDropped: true }))
      .toBe('We filmed it without the start and end frames, which the model would not film from.');
  });
});

describe('a film the model refused', () => {
  it('is said to be filmed again, as it was or after a rewrite, and only while it is filmed', () => {
    expect(animeStudioStageLabel('filming', 0)).toBe('Filming');
    expect(animeStudioStageLabel('filming', 0, true)).toBe('Filming it again');
    expect(animeStudioStageLabel('filming', 1, true)).toBe('Adjusting the scene and filming again');
    expect(animeStudioStageLabel('succeeded', 0, true)).toBe('Ready');
  });

  it('is told of when it was made without somebody\'s face, beside whatever else was changed', () => {
    const changes = { realPeopleReplaced: false, madeNonSexual: false };
    for (const [facesAway, words] of [['one', 'one character without showing their face'], ['some', 'some of the characters without showing their faces'], ['all', 'the characters without showing their faces']] as const) {
      expect(animeStudioChangeNote({ ...changes, facesAway })).toBe(`We filmed ${words}, which the film model keeps turning down.`);
    }
    expect(animeStudioChangeNote({ ...changes, madeNonSexual: true, facesAway: 'one' })).toMatch(/^We .+; filmed one character without showing their face/);
  });
});

describe('keepAnimeStudioRunMedia and animeStudioRunToResume', () => {
  const view = (id: string, status: string, frame: unknown = null, video: unknown = null) => readAnimeStudioRunView({
    id, status, idea: 'a duel', settings: { durationSeconds: 10, quality: '480p' }, frame, video,
  }) as AnimeStudioRunView;

  it('keeps an address on screen while its generation is the same, and takes a new step as it comes', () => {
    const before = view('r', 'filming', { generationId: 'g1', url: 'https://x/f.png?token=1' }, { generationId: 'g2' });
    const again = view('r', 'filming', { generationId: 'g1', url: 'https://x/f.png?token=2' }, { generationId: 'g2' });
    expect(keepAnimeStudioRunMedia(before, again).frame?.url).toBe('https://x/f.png?token=1');
    const done = view('r', 'succeeded', { generationId: 'g1', url: 'https://x/f.png?token=3' }, { generationId: 'g2', url: 'https://x/v.mp4?token=3' });
    expect(keepAnimeStudioRunMedia(before, done)).toMatchObject({
      frame: { url: 'https://x/f.png?token=1' },
      video: { url: 'https://x/v.mp4?token=3' },
    });
    // A redrawn frame is a new generation: its own address.
    const redrawn = view('r', 'drawing', { generationId: 'g3', url: 'https://x/f2.png' });
    expect(keepAnimeStudioRunMedia(before, redrawn).frame?.url).toBe('https://x/f2.png');
    // Another run keeps nothing of this one.
    const other = view('s', 'filming', { generationId: 'g1', url: 'https://x/other.png' });
    expect(keepAnimeStudioRunMedia(before, other).frame?.url).toBe('https://x/other.png');
  });

  it('picks up a run still being made or waiting on credits, never a finished one', () => {
    expect(animeStudioRunToResume([view('a', 'succeeded'), view('b', 'failed')])).toBeNull();
    expect(animeStudioRunToResume([view('a', 'succeeded'), view('b', 'needs_credits')])?.id).toBe('b');
    expect(animeStudioRunToResume([view('a', 'writing'), view('b', 'needs_credits')])?.id).toBe('a');
  });
});
