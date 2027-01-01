import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/ai-usage-ledger', () => ({
  AiUsageLedgerError: class extends Error {},
  startAiUsageLedger: vi.fn(async () => ({ eventId: 'event-1', cost: 2, userId: 'u', remainingCredits: 998 })),
  markAiUsageSucceeded: vi.fn(async () => ({ status: 'succeeded' })),
  refundAiUsageLedger: vi.fn(async () => ({ status: 'refunded' })),
  readCreditBalance: vi.fn(async () => 1000),
}));
vi.mock('@/lib/unified-generation-start-service', () => ({ startUnifiedGenerationForRoute: vi.fn() }));
vi.mock('@/lib/server-helpers', () => ({ resolveOwnedStoredMediaUrl: vi.fn(async (_c: unknown, url: string) => `${url}?signed`) }));
/** The writing models: the reading's answer, a rewrite's, and the director's, told apart by what they are asked. */
const models = vi.hoisted(() => ({ reading: '' as string, directorDown: false, looks: false, whileLooking: () => undefined as void, asks: [] as Array<{ system: string; user: string; imageUrls?: string[] }> }));
/** The panels cut out of the pages, for the tests that look closely. */
vi.mock('@/lib/manga-panel-cuts', () => ({ cutMangaPanels: vi.fn(async (_pages: string[], cuts: unknown[]) => { models.whileLooking(); return cuts.map(() => (models.looks ? 'data:image/jpeg;base64,AAAA' : null)); }) }));
/** The director's shots, or the reviewer's nothing to put right. */
const direction = vi.hoisted(() => (system: string) => {
  if (system.startsWith('You check a shot list')) return '{"faults":[]}';
  if (system.startsWith('You are shown one panel')) return JSON.stringify({ eResult: 'misses', fMoment: 'THE RAIN SWORDSWOMAN cuts only rain.' });
  if (system.startsWith('You write the model sheet')) return JSON.stringify({ aArms: 'Bare from the shoulder.' });
  if (system.startsWith('You are the character designer')) return JSON.stringify({ bCast: [] });
  if (system.startsWith('You are the story editor')) {
    return JSON.stringify({ bPanels: [{ aPanel: 3, bMoment: 'She leaps, and her blade cuts only rain.', cResult: 'misses' }], fPlan: [1, 2, 3].map((atPanel) => ({ atPanel, seconds: 3 })) });
  }
  if (models.directorDown) throw new Error('Kie API returned 503');
  return JSON.stringify({ actionFilm: false, shots: [1, 2, 3].map((atMoment) => ({ act: 'THE RAIN SWORDSWOMAN leaps.', atMoment, camera: 'Low.', says: [], seconds: 3 })) });
});
/**
 * The template as it was filmed until 2026-12-27: on Kling 4.5, from a coloured first panel or from words. It is
 * kept while HappyWan, which films the pages themselves (`manga-motion-run.test.ts`), is new to it.
 */
vi.mock('@/lib/studio-recipe-manga-to-anime', async (original) => {
  const { MANGA_TO_ANIME_RECIPE: recipe } = await original<typeof import('@/lib/studio-recipe-manga-to-anime')>();
  const { writeMangaToAnimeScene } = await import('@/lib/manga-to-anime-writer');
  return {
    MANGA_TO_ANIME_RECIPE: {
      ...recipe,
      frame: { modelId: 'gpt-image-2', resolution: '2K' },
      // A first frame in place of the sheets and the places, in the one look Kling's films had.
      drawings: undefined,
      looks: undefined,
      filmsWithoutRefusedFrame: true,
      film: { modelId: 'kling-4.5-preview' },
      keepsRefusedFacesAway: true,
      write: (input: Parameters<typeof writeMangaToAnimeScene>[0]) => writeMangaToAnimeScene(input, {}, 'panel'),
      words: { ...recipe.words, frameDropped: null },
    },
  };
});
vi.mock('@/lib/prompt-enhancer', async (original) => ({
  ...await original<typeof import('@/lib/prompt-enhancer')>(),
  callAdvancedPromptEnhancer: vi.fn(async (_writer: string, system: string, user: string, options: { imageUrls?: string[] }) => {
    models.asks.push({ system, user, imageUrls: options.imageUrls });
    return { enhancedPrompt: system.startsWith('You read comic pages') ? models.reading : direction(system) };
  }),
  callPromptEnhancer: vi.fn(async (system: string, user: string, options: { imageUrls?: string[] }) => {
    models.asks.push({ system, user, imageUrls: options.imageUrls });
    if (system.startsWith('You rewrite a short anime film')) return { enhancedPrompt: JSON.stringify({ moments: [{ moment: 'She leaps over the river.', spoken: [], sounds: [] }] }) };
    return { enhancedPrompt: direction(system) };
  }),
}));

import { markAiUsageSucceeded, refundAiUsageLedger } from '@/lib/ai-usage-ledger';
import { createAnimeStudioRun, driveAnimeStudioRun, quoteAnimeStudioRun, toAnimeStudioRunDto, type AnimeStudioRunRow } from '@/lib/anime-studio-run-service';
import type { FilmTry } from '@/lib/film-refusal-memory';
import { quoteGenerationModel } from '@/lib/generation-model-catalog';
import { describeProviderFailure } from '@/lib/provider-failure-messages';
import { MANGA_TO_ANIME_RECIPE } from '@/lib/studio-recipe-manga-to-anime';
import { MANGA_PAGE_REFUSALS } from '../../ugc-mobile/lib/manga-to-anime-policy/manga-to-anime-policy';
import { fakeStudioDatabase, type StudioRow } from './studio-run-test-support';

const USER = '00000000-0000-4000-8000-0000000000aa';
/** A page in the person's own storage, by its signed address and its path, as both clients send it. */
const page = (n: number) => ({
  url: `https://x.supabase.co/storage/v1/object/sign/uploads/${USER}/page-${n}.png?token=t`,
  storagePath: `uploads/${USER}/page-${n}.png`,
});
const QUOTE = { writer: 2, frame: 10, video: 88, total: 100, catalogRevision: 'rev-1' };
const FLAGGED = describeProviderFailure('The input or output was flagged as sensitive.');

// An invented page of two square panels and a wide one, read right to left.
const box = (top: number, left: number, bottom: number, right: number) => ({ top, left, bottom, right });
const READING = {
  blockingProblem: 'none', direction: 'right-to-left', language: 'English',
  pages: [{ shape: 'portrait', layout: 'rows', panelCount: 3 }, { shape: 'portrait', layout: 'rows', panelCount: 1 }],
  cast: [{ sourceNames: ['Ren'], screenName: 'THE RAIN SWORDSWOMAN', look: 'A tall woman in a straw hat and an indigo coat.', realPerson: false }],
  sourceWorks: [], otherNames: [],
  panels: [
    { page: 1, box: box(0, 500, 400, 1000), moment: 'Ren stands on a wooden bridge in the rain.', camera: 'low wide shot', lines: [], sounds: [], weight: 5, leaveOut: false },
    { page: 1, box: box(0, 0, 400, 480), moment: 'One eye narrows under the hat.', camera: 'extreme close-up', lines: [{ kind: 'speech', speaker: 'THE RAIN SWORDSWOMAN', lettering: 'You are late.', spoken: 'You are late.' }], sounds: [], weight: 3, leaveOut: false },
    { page: 2, box: box(0, 0, 1000, 1000), moment: 'She leaps, and one slash of light opens the storm.', camera: 'wide shot from below', lines: [], sounds: [], weight: 5, leaveOut: false },
  ],
  place: 'An old wooden bridge over a grey river.', light: 'Cold storm light.', colours: 'Slate blue, then gold.', title: 'Ren and the storm',
};

/** A run of the template, driven to its next wait each time. */
async function open(body: StudioRow, reading: Record<string, unknown> = READING, before: FilmTry[][] = []) {
  models.asks = [];
  models.reading = JSON.stringify(reading);
  const db = fakeStudioDatabase();
  // Other runs of the last days, whose films are looked back on.
  before.forEach((film_tries, index) => db.tables.anime_studio_runs.push({ id: `before-${index}`, user_id: 'other', idempotency_key: `before-${index}`, status: 'succeeded', film_tries, updated_at: new Date().toISOString() }));
  const started = { image: 0, video: 0 };
  let clock = Date.now();
  const deps = {
    now: () => (clock += 1000),
    start: vi.fn(async (_request: { body: StudioRow }) => {
      const kind = _request.body.kind as 'image' | 'video';
      const id = `${kind}-${started[kind] += 1}`;
      db.tables.generations.push({ id, status: 'processing', output_url: null, error_message: null, cost: null });
      return { success: true, generationId: id };
    }),
    signMedia: vi.fn(async (_client: unknown, url: string) => `${url}?signed`),
    quote: vi.fn(async () => QUOTE),
    // Every part in the pass it is driven in, as where no call can be started (studio-templates-run-service.test.ts has the calls).
    canWakeWriter: () => false,
  };
  await createAnimeStudioRun({
    client: db.client, userId: USER, surface: 'web', template: 'manga-to-anime',
    body: { idempotencyKey: '11111111-1111-4111-8111-111111111111', settings: { durationSeconds: 10, quality: '480p' }, ...body },
  }, { quote: async () => QUOTE, readBalance: async () => 1000 });
  const own = () => db.tables.anime_studio_runs.at(-1)!;
  let takenAt = 0;
  const drive = async (id?: string, patch?: StudioRow) => {
    takenAt = clock + 1000;
    if (id) Object.assign(db.tables.generations.find((row) => row.id === id)!, patch);
    return await driveAnimeStudioRun({
      client: db.client, runId: own().id as string, lockedBy: 'pass', passEndsAt: Date.now() + 600_000, force: true,
    }, deps as never) as AnimeStudioRunRow;
  };
  const sent = () => deps.start.mock.calls.map(([{ body: { kind, inputs, prompt, settings } }]) => ({
    kind,
    prompt: prompt as string,
    shape: (settings as { aspectRatio?: string }).aspectRatio,
    inputs: (inputs as { slot: string; url: string }[]).map(({ slot, url }) => `${slot} ${url}`),
  }));
  const view = async () => await toAnimeStudioRunDto(db.client, own() as unknown as AnimeStudioRunRow, { signMedia: deps.signMedia });
  return { drive, sent, view, row: own, taken: () => takenAt };
}
const drew = { status: 'succeeded', output_url: 'https://x.supabase.co/frame.png' };
const filmed = { status: 'succeeded', output_url: 'https://x.supabase.co/clip.mp4' };
const refused = { status: 'failed', error_message: FLAGGED };

beforeEach(() => {
  vi.clearAllMocks();
  models.directorDown = false;
  models.looks = false;
  models.whileLooking = () => undefined;
});

describe('a run of Manga to anime on Kling 4.5', () => {
  it('costs what Anime Studio does, with one page or four', async () => {
    for (const pictureCount of [1, 4]) {
      expect(await quoteAnimeStudioRun(
        { recipe: MANGA_TO_ANIME_RECIPE, settings: { durationSeconds: 10, quality: '480p' }, hasGivenFrame: false, pictureCount, platform: 'web' },
        { quote: (async (input: never) => quoteGenerationModel(input)) as never },
      )).toMatchObject({ writer: 2, frame: 10, video: 118, total: 130 });
    }
  });

  it('starts only from one to four pages', async () => {
    await expect(open({ idea: 'a duel in the rain' })).rejects.toMatchObject({ code: 'PICTURE_REQUIRED', message: 'Add a page.' });
    await expect(open({ pictures: [1, 2, 3, 4, 5].map(page) })).rejects.toMatchObject({ code: 'TOO_MANY_PICTURES' });
  });

  it('reads the pages, colours the first panel from all of them in its own shape, and films from it', async () => {
    const run = await open({ idea: 'Ren is the hero.', pictures: [page(1), page(2)] });
    expect((await run.view()).stageLabel).toBe('Reading your pages');
    await run.drive();
    const reading = models.asks[0];
    // Signed from where they are stored, in the order they were given.
    expect(reading.imageUrls).toEqual([`${page(1).storagePath}?signed`, `${page(2).storagePath}?signed`]);
    expect(reading.user).toContain('The person\'s note: Ren is the hero.');
    expect((await run.view()).stageLabel).toBe('Drawing your characters and places');
    await run.drive('image-1', drew);
    const [frame, film] = run.sent();
    // On a portrait page every panel filmed is a little taller than it is wide.
    expect(frame).toMatchObject({ kind: 'image', shape: '3:4', inputs: [`imageReferences ${page(1).url}`, `imageReferences ${page(2).url}`] });
    expect(frame.prompt).toContain('Redraw one panel of image 1, the one at the top right');
    expect(film).toMatchObject({ kind: 'video', inputs: ['startFrame https://x.supabase.co/frame.png'] });
    for (const { prompt } of run.sent()) expect(prompt).not.toMatch(/\bRen\b/);
    await run.drive('video-1', filmed);
    expect(await run.view()).toMatchObject({ status: 'succeeded', aspectRatio: '3:4', changeNote: null });
  });

  it('reads the pages once, keeps the reading, and directs again alone when only the direction fails', async () => {
    models.directorDown = true;
    const run = await open({ pictures: [page(1), page(2)] });
    expect(await run.drive()).toMatchObject({ status: 'writing', write_try: 1, scene: { unfinished: true, title: 'THE RAIN SWORDSWOMAN and the storm' } });
    expect(run.sent()).toEqual([]);
    expect(markAiUsageSucceeded).not.toHaveBeenCalled();
    models.directorDown = false;
    const row = await run.drive();
    expect(row).toMatchObject({ status: 'drawing', write_try: 0 });
    expect(row.scene?.unfinished).toBeUndefined();
    expect(models.asks.filter(({ imageUrls }) => imageUrls?.length)).toHaveLength(1);
    expect(markAiUsageSucceeded).toHaveBeenCalledTimes(1);
  });

  it('looks closely at the panels once, between the reading and the direction, and films what it saw', async () => {
    models.looks = true;
    models.directorDown = true;
    const run = await open({ pictures: [page(1), page(2)] });
    expect(await run.drive()).toMatchObject({ status: 'writing', write_try: 1 });
    const looks = () => models.asks.filter(({ system }) => /^You are shown one panel|^You write the model sheet|^You are the (?:story editor|character designer)/.test(system)).length;
    const seen = looks();
    expect(seen).toBeGreaterThan(4);
    models.directorDown = false;
    const row = await run.drive();
    // The direction that failed is asked again alone: neither the pages nor the panels are paid for twice.
    expect(looks()).toBe(seen);
    expect(row.scene?.scene).toContain('cuts only rain. The strike hits nothing but air.');
    expect(row).toMatchObject({ status: 'drawing' });
    expect(markAiUsageSucceeded).toHaveBeenCalledTimes(1);
  });

  it('holds on to its run for as long as its parts take: each one done renews the lease', async () => {
    const run = await open({ pictures: [page(1)] });
    const leases: Array<string | null> = [];
    models.whileLooking = () => { leases.push(run.row().locked_at as string | null); };
    await run.drive();
    // Stored when the pages were read, a clock tick or more after the run was taken.
    expect(new Date(leases[0]!).getTime()).toBeGreaterThan(run.taken());
    expect(run.row().locked_at).toBeNull();
  });

  it('gives the writer back when the pages were read and no direction ever came', async () => {
    models.directorDown = true;
    const run = await open({ pictures: [page(1)] });
    for (let pass = 0; pass < 3; pass += 1) await run.drive();
    expect(await run.view()).toMatchObject({ status: 'failed' });
    expect(run.sent()).toEqual([]);
    expect(refundAiUsageLedger).toHaveBeenCalledTimes(1);
  });

  it('ends at once on pages it will not film, with its own words, and gives the writer back', async () => {
    const run = await open({ pictures: [page(1)] }, { ...READING, blockingProblem: 'sexual', panels: [] });
    await run.drive();
    expect(run.sent()).toEqual([]);
    expect(await run.view()).toMatchObject({ status: 'failed', failureMessage: MANGA_PAGE_REFUSALS['sexual-pages'] });
    expect(refundAiUsageLedger).toHaveBeenCalledTimes(1);
  });

  it('films the same people from words once the coloured panel is refused twice, and makes no excuse for it', async () => {
    const run = await open({ pictures: [page(1), page(2)] });
    await run.drive();
    await run.drive('image-1', refused);
    await run.drive('image-2', refused);
    expect(run.sent().map(({ kind, inputs }) => [kind, inputs.length])).toEqual([['image', 2], ['image', 2], ['video', 0]]);
    await run.drive('video-1', filmed);
    expect(run.sent()[2].prompt).toContain('THE RAIN SWORDSWOMAN: A tall woman in a straw hat and an indigo coat.');
    expect(await run.view()).toMatchObject({ status: 'succeeded', changeNote: null });
  });

  it('films characters the model knows from words at once, and charges for no picture', async () => {
    const run = await open({ pictures: [page(1), page(2)] }, { ...READING, cast: [{ ...READING.cast[0], known: true }] });
    await run.drive();
    expect(run.sent().map(({ kind, inputs }) => [kind, inputs.length])).toEqual([['video', 0]]);
    // Refused, it is written again, and the same person is filmed.
    await run.drive('video-1', refused);
    await run.drive('video-2', filmed);
    const [first, second] = run.sent();
    expect(second.kind).toBe('video');
    for (const { prompt } of [first, second]) expect(prompt).toContain('THE RAIN SWORDSWOMAN: A tall woman in a straw hat and an indigo coat.');
    expect(await run.view()).toMatchObject({ status: 'succeeded', changeNote: null, frame: null });
  });

  describe('whose film the model makes and then refuses', () => {
    // Two characters the film model knows, one of them with lines drawn on his face.
    const DUEL = {
      ...READING,
      cast: [
        { sourceNames: ['Ren'], screenName: 'THE RAIN SWORDSWOMAN', look: 'A tall woman in a straw hat. Her eyes are grey.', marks: 'straw hat; grey eyes', realPerson: false, known: true },
        { sourceNames: ['Goro'], screenName: 'THE STRIPED MONK', look: 'A broad man with short black hair. Dark lines cross his forehead and cheeks. A white robe.', marks: 'black facial lines; white robe', realPerson: false, known: true },
      ],
      panels: READING.panels.map((panel) => ({ ...panel, moment: 'THE STRIPED MONK grins and swings at THE RAIN SWORDSWOMAN.', lines: [] })),
    };
    const at = (minutes: number) => new Date(Date.UTC(2026, 11, 26, 9, minutes)).toISOString();
    const judged = { ...refused, created_at: at(0), completed_at: at(7) };
    const characters = (run: { sent: () => Array<{ prompt: string }> }) => run.sent().map(({ prompt }) => /CHARACTERS:\n([\s\S]*?)\n\n/.exec(prompt)![1]);
    const duel = (cast = DUEL.cast) => open({ pictures: [page(1), page(2)] }, { ...DUEL, cast });
    const triesOf = (run: { row: () => StudioRow }) => run.row().film_tries as FilmTry[];

    it('is sent once more as it is, then without the likeliest face, then without any, and says so', async () => {
      const run = await duel();
      await run.drive();
      await run.drive('video-1', judged);
      expect((await run.view()).stageLabel).toBe('Filming it again');
      expect(run.sent()[1]).toEqual(run.sent()[0]);
      await run.drive('video-2', judged);
      await run.drive('video-3', judged);
      const [first, , one, all] = characters(run);
      expect(first).toContain('Dark lines cross his forehead');
      expect(one).toContain('THE STRIPED MONK: A broad man with short black hair. A white robe. Seen only from behind');
      expect(one).toContain('THE RAIN SWORDSWOMAN: A tall woman in a straw hat. Her eyes are grey.');
      for (const { prompt } of run.sent().slice(2)) {
        expect(prompt).toMatch(/faces? of THE [A-Z ]+(?: and THE STRIPED MONK)? (?:is|are) never shown/);
        expect(prompt).not.toMatch(/forehead|facial|grins/);
      }
      expect(all).toContain('THE RAIN SWORDSWOMAN: A tall woman in a straw hat. Seen only from behind');
      await run.drive('video-4', filmed);
      expect(await run.view()).toMatchObject({ status: 'succeeded', changeNote: 'We filmed the characters without showing their faces, which the film model keeps turning down.' });
      const seen = (run.row().film_tries as FilmTry[]).map((film) => [film.refused, ...film.characters.map(({ names, face }) => `${names[0]} ${face}`)]);
      expect(seen).toEqual([[true, 'Ren true', 'Goro true'], [true, 'Ren true', 'Goro true'], [true, 'Ren true', 'Goro false'], [false, 'Ren false', 'Goro false']]);
      expect(run.row()).toMatchObject({ rewrites_used: 2, resends_used: 0 });
    });

    it('keeps everybody\'s face when only its words were refused, within seconds', async () => {
      const run = await duel();
      await run.drive();
      await run.drive('video-1', { ...judged, completed_at: new Date(Date.parse(judged.created_at) + 24_000).toISOString() });
      await run.drive('video-2', filmed);
      for (const cast of characters(run)) expect(cast).toContain('Dark lines cross his forehead');
      expect(await run.view()).toMatchObject({ status: 'succeeded', changeNote: null });
      expect((run.row().film_tries as FilmTry[]).map((film) => film.refused)).toEqual([false]);
    });

    it('tells a refused scene again once, and directs it in a part of its own that can fail alone', async () => {
      const run = await duel();
      await run.drive();
      await run.drive('video-1', judged);
      models.directorDown = true;
      const retold = () => models.asks.filter(({ system }) => system.startsWith('You rewrite')).length;
      expect(await run.drive('video-2', judged)).toMatchObject({ status: 'writing', write_try: 1, rewrites_used: 0, pending_rewrite: { level: 1, filmJudged: true }, scene: { unfinished: true } });
      expect(retold()).toBe(1);
      expect((await run.view()).stageLabel).toBe('Adjusting the scene');
      models.directorDown = false;
      expect(await run.drive()).toMatchObject({ status: 'filming', write_try: 0, rewrites_used: 1, pending_rewrite: null, video_try: 3 });
      expect(retold()).toBe(1);
      expect(characters(run)[2]).toContain('A broad man with short black hair. A white robe. Seen only from behind');
      // The writer is paid for once, by the first write.
      expect(markAiUsageSucceeded).toHaveBeenCalledTimes(1);
    });

    it('teaches the next run, which leaves that face out from its first film', async () => {
      const at = new Date().toISOString();
      const film = (wasRefused: boolean, goro: boolean): FilmTry => ({ at, refused: wasRefused, characters: [{ names: ['Ren'], face: true }, { names: ['GORO'], face: goro }] });
      const run = await open({ pictures: [page(1), page(2)] }, DUEL, [[film(true, true), film(true, true), film(false, false)], [film(true, true)]]);
      await run.drive();
      const [first] = characters(run);
      expect(first).toContain('THE STRIPED MONK: A broad man with short black hair. A white robe. Seen only from behind');
      expect(first).toContain('Her eyes are grey');
      const director = models.asks.find(({ system }) => system.startsWith('You are the action director'))!;
      expect(director.system).toContain('THE FACE THAT IS NEVER SEEN');
      expect(director.user).not.toMatch(/forehead|grins/);
      await run.drive('video-1', filmed);
      expect((await run.view()).changeNote).toBe('We filmed one character without showing their face, which the film model keeps turning down.');
    });

    it('is not remembered under the name of the series, which every character of it would share', async () => {
      const at = new Date().toISOString();
      const others: FilmTry[] = [{ at, refused: true, characters: [{ names: ['Storm Harbour'], face: true }] }];
      const cast = DUEL.cast.map((member) => ({ ...member, sourceNames: ['Storm Harbour', ...(member.screenName === 'THE STRIPED MONK' ? ['Black Tide'] : member.sourceNames)] }));
      const run = await open({ pictures: [page(1), page(2)] }, { ...DUEL, cast, sourceWorks: ['Storm Harbour'], otherNames: ['Black Tide'] }, [others, others]);
      await run.drive();
      expect(characters(run)[0]).toContain('Dark lines cross his forehead');
      await run.drive('video-1', filmed);
      expect(triesOf(run)).toEqual([{ at: expect.any(String), refused: false, characters: [{ names: ['Ren'], face: true }, { names: [], face: true }] }]);
    });

    it('does not blame the one it has a name for when the other has none of their own', async () => {
      const cast = DUEL.cast.map((member) => (member.screenName === 'THE STRIPED MONK' ? { ...member, sourceNames: ['Storm Harbour'] } : member));
      const pages = { ...DUEL, cast, sourceWorks: ['Storm Harbour'] };
      const run = await open({ pictures: [page(1), page(2)] }, pages);
      await run.drive();
      await run.drive('video-1', judged);
      await run.drive('video-2', judged);
      const third = characters(run)[2];
      expect(third).toContain('THE STRIPED MONK: A broad man with short black hair. A white robe. Seen only from behind');
      expect(third).toContain('Her eyes are grey');
      const next = await open({ pictures: [page(1), page(2)] }, pages, [triesOf(run).slice(0, 1), triesOf(run).slice(0, 1)]);
      await next.drive();
      expect(characters(next)[0]).toContain('Dark lines cross his forehead');
      expect(characters(next)[0]).toContain('Her eyes are grey');
    });

    it('learns the face it has a name for when the film passes with the nameless one still to be seen', async () => {
      const cast = DUEL.cast.map((member) => (member.screenName === 'THE RAIN SWORDSWOMAN' ? { ...member, sourceNames: ['Storm Harbour'] } : member));
      const pages = { ...DUEL, cast, sourceWorks: ['Storm Harbour'] };
      const run = await open({ pictures: [page(1), page(2)] }, pages);
      await run.drive();
      await run.drive('video-1', judged);
      await run.drive('video-2', judged);
      await run.drive('video-3', filmed);
      expect(triesOf(run).at(-1)).toMatchObject({ refused: false, characters: [{ names: [], face: true }, { names: ['Goro'], face: false }] });
      const next = await open({ pictures: [page(1), page(2)] }, pages, [triesOf(run), triesOf(run)]);
      await next.drive();
      expect(characters(next)[0]).toContain('THE STRIPED MONK: A broad man with short black hair. A white robe. Seen only from behind');
      expect(characters(next)[0]).toContain('Her eyes are grey');
    });

    it('is known from earlier films though another of its cast is listed by their name as well', async () => {
      const refusedAlone: FilmTry[] = [{ at: new Date().toISOString(), refused: true, characters: [{ names: ['Goro'], face: true }] }];
      const cast = DUEL.cast.map((member) => (member.screenName === 'THE RAIN SWORDSWOMAN' ? { ...member, sourceNames: ['Ren', 'Goro'] } : member));
      const run = await open({ pictures: [page(1), page(2)] }, { ...DUEL, cast }, [refusedAlone, refusedAlone]);
      await run.drive();
      expect(characters(run)[0]).toContain('THE STRIPED MONK: A broad man with short black hair. A white robe. Seen only from behind');
      expect(characters(run)[0]).toContain('Her eyes are grey');
      await run.drive('video-1', filmed);
      // Of this film only what is theirs alone is kept.
      expect(triesOf(run)).toEqual([{ at: expect.any(String), refused: false, characters: [{ names: ['Ren'], face: true }, { names: [], face: false }] }]);
    });

    it('teaches nothing by itself, however often its film was refused', async () => {
      const film = (wasRefused: boolean, goro: boolean): FilmTry => ({ at: new Date().toISOString(), refused: wasRefused, characters: [{ names: ['Ren'], face: true }, { names: ['Goro'], face: goro }] });
      const run = await open({ pictures: [page(1), page(2)] }, DUEL, [[film(true, true), film(true, true), film(false, false)]]);
      await run.drive();
      expect(characters(run)[0]).toContain('Dark lines cross his forehead');
    });

    it('keeps the names of nobody but the characters the film model knows', async () => {
      const [ren, goro] = DUEL.cast;
      for (const [cast, kept] of [
        [[ren, { ...goro, known: false }], ['Ren']],
        [[ren, { ...goro, realPerson: true }], ['Ren']],
        [[{ ...ren, known: false }, { ...goro, known: false }], []],
      ] as const) {
        const run = await duel([...cast]);
        await run.drive();
        // A film with somebody the film model does not know opens on a drawn frame.
        if (run.sent()[0].kind === 'image') await run.drive('image-1', drew);
        await run.drive('video-1', judged);
        expect(triesOf(run).map((film) => [film.refused, ...film.characters.flatMap(({ names }) => names)])).toEqual([[true, ...kept]]);
        expect(JSON.stringify(triesOf(run))).not.toContain('Goro');
        // It is counted all the same, so it is sent again once and no more.
        expect((await run.view()).stageLabel).toBe('Filming it again');
      }
    });
  });
});
