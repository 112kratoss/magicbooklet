import { describe, expect, it } from 'vitest';

import mobileApiContract from '../../contracts/mobile-api-v1.json';
import {
  ANIME_STUDIO_DEFAULT_SETTINGS,
  ANIME_STUDIO_DURATIONS,
  ANIME_STUDIO_IDEA_MAX_CHARS,
  ANIME_STUDIO_VIDEO_MODEL_ID,
  animeStudioChangeNote,
  animeStudioIdeaCount,
  animeStudioRunToResume,
  animeStudioStageLabel,
  animeStudioStartBody,
  animeStudioStartFailure,
  isAnimeStudioIdeaTooLong,
  keepAnimeStudioRunMedia,
  normalizeAnimeStudioIdea,
  readAnimeStudioRunView,
  studioCreditsLine,
  studioRunClock,
  readAnimeStudioSettings,
  type AnimeStudioRunView,
} from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';
import { PROVIDER_PROMPT_RULES } from '../../ugc-mobile/lib/model-catalog/provider-prompt-limits';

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

describe('a run\'s messages', () => {
  it('are read from an answer that has them, and none from one that does not', () => {
    const run = { id: 'r', status: 'writing' };
    const update = { at: '2026-12-27T10:04:02.000Z', text: 'Drawing the first frame.' };
    expect(readAnimeStudioRunView({ ...run, updates: [update, { at: 'soon', text: 'x' }, { at: update.at }, null] })?.updates).toEqual([update]);
    for (const updates of [undefined, null, 'x', {}]) expect(readAnimeStudioRunView({ ...run, updates })?.updates).toEqual([]);
  });

  it('keep what a step made, charged and tells, and nothing that is not that', () => {
    const at = '2026-12-27T10:04:02.000Z';
    const media = { kind: 'image', generationId: 'g', url: 'https://x/a.png' };
    const read = (extras: object) => readAnimeStudioRunView({ id: 'r', status: 'filming', updates: [{ at, text: 'x', ...extras }] })?.updates[0];
    expect(read({ credits: 10, media, details: [{ label: 'Took', text: '0:52' }, { label: 'Took' }, null] }))
      .toEqual({ at, text: 'x', credits: 10, media, details: [{ label: 'Took', text: '0:52' }] });
    expect(read({ credits: 0, media: { ...media, kind: 'sound' }, details: 'x' })).toEqual({ at, text: 'x' });
    expect(read({ credits: '10', media: { kind: 'image' }, details: [] })).toEqual({ at, text: 'x' });
  });

  it('add up to what the run has charged, out of its price while it goes on', () => {
    const line = (status: string, credits: number[], quotedCredits = 189) => studioCreditsLine(readAnimeStudioRunView({
      id: 'r', status, quotedCredits, updates: credits.map((cost) => ({ at: '2026-12-27T10:00:00.000Z', text: `${cost}`, credits: cost })),
    })!);
    expect(line('filming', [2, 10])).toBe('12 of 189 credits used so far');
    expect(line('needs_credits', [2])).toBe('2 of 189 credits used so far');
    expect(line('succeeded', [2, 10, 177])).toBe('189 credits used');
    expect(line('failed', [1])).toBe('1 credit used');
    expect(line('filming', [1992], 2100)).toBe('1,992 of 2,100 credits used so far');
    expect(line('writing', [])).toBeNull();
  });

  it('keep the link a picture is already shown by when the run is read again', () => {
    const run = (token: string, ids: string[]) => readAnimeStudioRunView({
      id: 'r', status: 'filming', updates: ids.map((generationId) => ({ at: '2026-12-27T10:00:00.000Z', text: generationId, media: { kind: 'image', generationId, url: `https://x/${generationId}?${token}` } })),
    })!;
    const kept = keepAnimeStudioRunMedia(run('one', ['a']), run('two', ['a', 'b']));
    expect(kept.updates.map(({ media }) => media?.url)).toEqual(['https://x/a?one', 'https://x/b?two']);
  });

  it('are timed from the start, never before it', () => {
    const started = '2026-12-27T10:00:00.000Z';
    expect(studioRunClock(started, '2026-12-27T10:04:02.900Z')).toBe('4:02');
    expect(studioRunClock(started, Date.parse(started) - 3000)).toBe('0:00');
    expect(studioRunClock(started, Date.parse(started) + 3_725_000)).toBe('1:02:05');
    expect(studioRunClock('', Date.now())).toBe('0:00');
  });
});

describe('an idea', () => {
  it('is kept whole, its lines with it: a long one is a plan with rules', () => {
    const plan = ' ONE:  a duel \r\n\r\n\r\n\r\nRULES\t1.  no weapons\n2. he  wins ';
    expect(normalizeAnimeStudioIdea(plan)).toBe('ONE: a duel\nRULES 1. no weapons\n2. he wins');
    const long = 'x'.repeat(ANIME_STUDIO_IDEA_MAX_CHARS + 50);
    expect(normalizeAnimeStudioIdea(long)).toBe(long);
    expect(normalizeAnimeStudioIdea(null)).toBe('');
  });

  it('may be as long as the prompt the film\'s model takes, as in its own creator', () => {
    expect(ANIME_STUDIO_IDEA_MAX_CHARS).toBe(PROVIDER_PROMPT_RULES[ANIME_STUDIO_VIDEO_MODEL_ID].maxLength);
  });

  it('is counted near the limit, and said to be too long past it, on what would be sent', () => {
    const count = (length: number) => animeStudioIdeaCount('x'.repeat(length));
    expect(count(ANIME_STUDIO_IDEA_MAX_CHARS - 301)).toBeNull();
    expect(count(19_850)).toEqual({ tooLong: false, label: '19,850 of 20,000 characters' });
    expect(count(20_000)).toEqual({ tooLong: false, label: '20,000 of 20,000 characters' });
    expect(count(20_001)).toEqual({ tooLong: true, label: 'Your text is 1 character too long.' });
    expect(count(21_200)).toEqual({ tooLong: true, label: 'Your text is 1,200 characters too long.' });
    expect(isAnimeStudioIdeaTooLong(`${'x'.repeat(20_000)}   `)).toBe(false);
    expect(isAnimeStudioIdeaTooLong('x'.repeat(20_001))).toBe(true);
  });
});

describe('animeStudioStartBody', () => {
  it('sends the key, the trimmed idea, the settings, the tick box, a frame only when given and the price shown', () => {
    expect(animeStudioStartBody({
      idempotencyKey: 'k', idea: '  luffy vs zoro  ', settings: ANIME_STUDIO_DEFAULT_SETTINGS, editIfRefused: true, startFrame: null, endFrame: null, expectedCostCredits: 100,
    })).toEqual({ idempotencyKey: 'k', idea: 'luffy vs zoro', settings: { durationSeconds: 10, quality: '480p' }, editIfRefused: true, expectedCostCredits: 100 });
    expect(animeStudioStartBody({
      idempotencyKey: 'k', idea: 'x', settings: ANIME_STUDIO_DEFAULT_SETTINGS, editIfRefused: false, startFrame: { url: 'https://s/f', storagePath: 'u/f.png' }, endFrame: null, expectedCostCredits: null,
    })).toEqual({ idempotencyKey: 'k', idea: 'x', settings: { durationSeconds: 10, quality: '480p' }, editIfRefused: false, startFrame: { url: 'https://s/f', storagePath: 'u/f.png' } });
  });

  it('sends an end frame beside a start frame, and never alone: the model refuses one', () => {
    const base = { idempotencyKey: 'k', idea: 'x', settings: { durationSeconds: 45, quality: '1080p' } as const, editIfRefused: true, expectedCostCredits: 1595 };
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
      ideaTooLong: 'refused',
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

  it('reads what a clip can be made final with, whole or not at all, and keeps it beside the address on screen', () => {
    const preview = { model: 'kling-4.5-preview', createdAt: '2026-12-27T06:00:00.000Z' };
    const clip = (extra: object, token = 1) => view('r', 'succeeded', null, { generationId: 'g2', url: `https://x/v.mp4?token=${token}`, ...extra });
    expect(clip({ preview }).video?.preview).toEqual(preview);
    for (const extra of [{}, { preview: null }, { preview: { model: 'kling-4.5-preview' } }]) expect(clip(extra).video).not.toHaveProperty('preview');
    expect(keepAnimeStudioRunMedia(clip({}), clip({ preview }, 2)).video).toEqual({ generationId: 'g2', url: 'https://x/v.mp4?token=1', preview });
  });

  it('picks up a run still being made or waiting on credits, never a finished one', () => {
    expect(animeStudioRunToResume([view('a', 'succeeded'), view('b', 'failed')])).toBeNull();
    expect(animeStudioRunToResume([view('a', 'succeeded'), view('b', 'needs_credits')])?.id).toBe('b');
    expect(animeStudioRunToResume([view('a', 'writing'), view('b', 'needs_credits')])?.id).toBe('a');
  });
});
