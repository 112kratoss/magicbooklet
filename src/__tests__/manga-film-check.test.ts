import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import type { AnimeStudioScene } from '@/lib/anime-studio-writer';
import {
  checkMangaFilm, evenly, filmFaults, lineFaults, MANGA_FILM_HEARD_PROMPT, MANGA_FILM_LISTENER, MANGA_FILM_LOOK_PROMPT, MANGA_FILM_LOOKER, MANGA_FILM_SAID_PROMPT, readFilmLook,
} from '@/lib/manga-film-check';

const HERON = 'THE HERON';
const ANVIL = 'THE ANVIL';
const moment = (page: number, told: string, who: string[], lines: Array<{ speaker: string; spoken: string }> = []) => ({
  page, box: { top: 0, left: 0, bottom: 500, right: 1000 }, moment: told, camera: '', who, sounds: [], weight: 3, leaveOut: false, seconds: 3,
  lines: lines.map((line) => ({ kind: 'speech', words: line.spoken, ...line })),
});
/** Three panels over nine seconds: a threat, a blow and a fall. */
const SCENE = {
  title: 'x', cast: [], scene: '', brief: 'the film', framePrompt: '', opening: 'pictures', aspectRatio: '16:9', filmed: [], sourceWorks: [], look: 'anime',
  reading: {
    cast: [HERON, ANVIL].map((screenName) => ({ sourceNames: [], screenName, look: `${screenName} in grey.`, marks: '', voice: '', realPerson: false, age: 'adult' })),
    pages: [{}, {}], panels: [], direction: 'right-to-left', language: 'Japanese',
  },
  moments: [
    moment(1, 'A threat', [HERON], [{ speaker: HERON, spoken: '終わりだ' }]),
    moment(1, 'A blow', [HERON, ANVIL]),
    moment(2, 'A fall', [ANVIL], [{ speaker: ANVIL, spoken: 'まさか' }]),
  ],
  motion: { about: '', cast: [HERON, ANVIL].map((screenName) => ({ screenName, look: `${screenName} in colour` })), places: [], shots: [0, 1, 2].map((index) => ({ moment: index, motion: 'x', says: [], seconds: 3 })) },
} as unknown as AnimeStudioScene;

const SAME = { dPerson: 'same', dAct: 'same', dTurned: 'same', dPlace: 'same', dWounds: 'cannot tell', eWrong: '' };
const seen = (cFrom: number, change: Record<string, unknown> = {}) => ({ aPanel: 'p', bFilm: 'f', cShown: 'yes', cFrom, ...SAME, ...change });
const none = (eWrong = 'Nobody falls.') => ({ aPanel: 'p', bFilm: 'f', cShown: 'no', cFrom: 0, dPerson: 'cannot tell', dAct: 'cannot tell', dTurned: 'cannot tell', dPlace: 'cannot tell', dWounds: 'cannot tell', eWrong });

const world = {
  /** What each look at a panel answers, by its moment, in turn; an error for one that fails. */
  looks: {} as Record<number, Array<Record<string, unknown> | null>>,
  heard: null as Record<string, unknown> | null,
  said: {} as Record<string, unknown>,
  asks: [] as Array<{ by: string; system: string; user: string; imageUrls: string[] }>,
};
const check = (change: Record<string, unknown> = {}) => checkMangaFilm({
  scene: SCENE, filmUrl: 'https://x.test/film.mp4', pageUrls: ['https://x.test/1.png', 'https://x.test/2.png'],
  drawings: [{ handle: '@sheet_1', url: 'https://x.test/heron.png' }, { handle: '@sheet_2', url: 'https://x.test/anvil.png' }, { handle: '@place_1', url: 'https://x.test/place.png' }],
  answerBy: Date.now() + 280_000,
}, {
  now: () => Date.now(),
  frames: async () => Array.from({ length: 27 }, (_, index) => ({ at: index / 3, url: `still-${index}` })),
  cut: async (_pages: readonly string[], cuts: readonly { page: number }[]) => cuts.map((_cut, index) => `panel-${index + 1}`),
  read: async (by: string, system: string, user: string, options: { imageUrls: string[] }) => {
    world.asks.push({ by, system, user, imageUrls: options.imageUrls });
    const answer = system === MANGA_FILM_HEARD_PROMPT ? world.heard : world.looks[Number(/panel-(\d)/.exec(options.imageUrls[0])?.[1])]?.shift();
    if (!answer) throw new Error('no answer');
    return { enhancedPrompt: JSON.stringify(answer) };
  },
  call: async (system: string, user: string) => {
    world.asks.push({ by: 'everyday', system, user, imageUrls: [] });
    return { enhancedPrompt: JSON.stringify(world.said) };
  },
  ...change,
} as never);

beforeEach(() => {
  Object.assign(world, {
    looks: { 1: [seen(0.3)], 2: [seen(3.3)], 3: [seen(6)] },
    heard: { aHeard: 'Two voices.', bLines: [{ aAt: 0.5, bWords: 'おわりだ', cWho: HERON }, { aAt: 7, bWords: 'まさか', cWho: ANVIL }] },
    said: { aLines: [{ aLine: 1, bHeard: 1, cSaid: 'whole' }, { aLine: 2, bHeard: 2, cSaid: 'whole' }] },
    asks: [],
  });
});

describe('a finished film held against its pages', () => {
  it('has nothing wrong with it when every panel and every line is there, each looked at once', async () => {
    expect(await check()).toEqual({ moments: 3, seen: 3, heard: true, faults: [] });
    const looks = world.asks.filter(({ system }) => system === MANGA_FILM_LOOK_PROMPT);
    expect(looks.map(({ by }) => by)).toEqual([MANGA_FILM_LOOKER, MANGA_FILM_LOOKER, MANGA_FILM_LOOKER]);
    // The panel, the sheets of whoever is in it, and the stills around the time its script gave it.
    const blow = looks.find(({ imageUrls }) => imageUrls[0] === 'panel-2')!;
    expect(blow.imageUrls.slice(0, 3)).toEqual(['panel-2', 'https://x.test/heron.png', 'https://x.test/anvil.png']);
    expect(blow.imageUrls.length).toBeLessThanOrEqual(3 + 16);
    expect(blow.user).toContain(`Picture 3 is a sheet of ${ANVIL}`);
    expect(blow.user).toMatch(/still by still: picture 4 at 1\.7 s, picture 5 at [\d.]+ s/);
    expect(looks.find(({ imageUrls }) => imageUrls[0] === 'panel-1')!.imageUrls).not.toContain('https://x.test/anvil.png');
  });

  it('has the film heard by somebody who is not told what it was to say', async () => {
    await check();
    const listener = world.asks.find(({ system }) => system === MANGA_FILM_HEARD_PROMPT)!;
    expect(listener).toMatchObject({ by: MANGA_FILM_LISTENER, imageUrls: ['https://x.test/film.mp4'] });
    expect(listener.user).not.toMatch(/終わりだ|まさか/);
    expect(world.asks.find(({ system }) => system === MANGA_FILM_SAID_PROMPT)!.user).toBe('The script:\n1. 終わりだ\n2. まさか\n\nHeard:\n1. おわりだ\n2. まさか');
  });

  it('counts only what two looks saw, and says what it is', async () => {
    world.looks = {
      1: [seen(0.3, { dTurned: 'different', dPlace: 'different', eWrong: 'She faces left.' }), seen(0.3, { dTurned: 'different', eWrong: 'The panel has her facing right, the film left.' })],
      2: [seen(3.3, { dPerson: 'different', eWrong: 'The other one strikes.' }), seen(3.3)],
      3: [seen(6)],
    };
    expect(await check()).toMatchObject({ seen: 3, faults: [{ kind: 'turned', moment: 1, at: 0.3, told: 'The panel has her facing right, the film left.' }] });
  });

  it('looks for a panel that is not where it should be in all of the film before it is missing', async () => {
    world.looks = { 1: [none(), seen(8)], 2: [seen(3.3)], 3: [none(), none('The fall is not in the film.')] };
    const found = await check();
    expect(found!.faults).toEqual([
      { kind: 'order', moment: 1, at: 8, told: 'It is seen at 8 s, out of the pages\' order.' },
      { kind: 'missing', moment: 3, told: 'The fall is not in the film.' },
    ]);
    const again = world.asks.filter(({ imageUrls }) => imageUrls[0] === 'panel-3')[1];
    expect(again.imageUrls.filter((url) => url.startsWith('still-'))).toHaveLength(27);
  });

  it('says which lines are not said, or by the wrong one', async () => {
    world.heard = { aHeard: 'One voice.', bLines: [{ aAt: 0.5, bWords: 'おわり', cWho: ANVIL }] };
    world.said = { aLines: [{ aLine: 1, bHeard: 1, cSaid: 'partly' }, { aLine: 2, bHeard: 0, cSaid: 'no' }] };
    expect((await check())!.faults).toEqual([
      { kind: 'line', moment: 1, at: 0.5, told: 'Said as “おわり”, for “終わりだ”' },
      { kind: 'speaker', moment: 1, at: 0.5, told: `${ANVIL} says “終わりだ”, which is ${HERON}'s` },
      { kind: 'line', moment: 3, told: 'Not said: “まさか”' },
    ]);
  });

  it('asks nobody which line is which where nothing was heard', async () => {
    world.heard = { aHeard: 'Only the wind.', bLines: [] };
    expect((await check())!.faults.map(({ kind, moment }) => [kind, moment])).toEqual([['line', 1], ['line', 3]]);
    expect(world.asks.some(({ by }) => by === 'everyday')).toBe(false);
  });

  it('calls nothing wrong that nobody could look at or hear', async () => {
    world.looks = { 1: [null, null], 2: [seen(3.3, { dAct: 'different' }), null, null], 3: [seen(6)] };
    world.heard = null;
    expect(await check()).toEqual({ moments: 3, seen: 1, heard: false, faults: [] });
    world.looks = {};
    expect(await check()).toBeNull();
    expect(await check({ frames: async () => [] })).toBeNull();
    expect(await checkMangaFilm({ scene: { ...SCENE, motion: undefined } as never, filmUrl: 'x', pageUrls: [], drawings: [], answerBy: Date.now() + 1_000 })).toBeNull();
  });
});

describe('what the looks come to', () => {
  it('puts only the panel that is out of place out of order, not those after it', () => {
    const at = (...seconds: number[]) => filmFaults(seconds.map((from) => ({ first: readFilmLook(seen(from)), second: null }))).faults.map(({ kind, moment }) => [kind, moment]);
    expect(at(0, 3, 6)).toEqual([]);
    expect(at(9, 1, 3, 6)).toEqual([['order', 1]]);
    // Two panels of one instant.
    expect(at(3, 2.7, 6)).toEqual([]);
  });

  it('judges no line its matcher left out', () => {
    expect(lineFaults([{ spoken: 'a', speaker: '', moment: 0 }], [], { aLines: [] })).toEqual([]);
  });

  it('takes stills evenly, the first and the last among them', () => {
    expect(evenly([0, 1, 2, 3, 4, 5, 6, 7, 8], 3)).toEqual([0, 4, 8]);
    expect(evenly([1, 2], 3)).toEqual([1, 2]);
  });

  it('holds the film\'s own look against nobody', () => {
    expect(MANGA_FILM_LOOK_PROMPT).toContain('the style, the colours and the finish are never wrong');
    expect(readFilmLook(seen(1, { dWounds: 'cannot tell' })).wrong.size).toBe(0);
  });
});
