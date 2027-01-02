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
// Nothing here waits for a turn among many asks, or reaches for a page to measure it (`ask-turns.test.ts`, `picture-size.test.ts`).
const turns = vi.hoisted(() => ({ taken: 0 }));
vi.mock('@/lib/ask-turns', () => ({ takeTurns: () => async () => { turns.taken += 1; } }));
vi.mock('@/lib/picture-size', async (original) => ({ ...await original<typeof import('@/lib/picture-size')>(), measurePicture: vi.fn(async () => ({ width: 1200, height: 1800 })) }));
vi.mock('@/lib/mobile-notifications', () => ({ notifyStudioRunStopped: vi.fn() }));
vi.mock('@/lib/manga-panel-cuts', () => ({ cutMangaPanels: vi.fn(async (_pages: string[], cuts: unknown[]) => cuts.map(() => 'data:image/jpeg;base64,AAAA')) }));
/** The reader, the script's writer and the editor of a refused one, told apart by what they are asked. */
const models = vi.hoisted(() => ({
  reading: '', script: '', scriptDown: false,
  /** The pages nobody can count. */
  uncounted: [] as string[],
  /** What each model that is asked whether anybody is undressed answers, in turn; nobody answers where there is none. */
  undressed: [] as Array<Record<string, unknown>>,
  /** What is answered to who is on the pages. */
  who: '',
  /** What is answered to lines left in another language, by their number; nobody answers where there is none. */
  lines: null as null | string[],
  /** What the editor of a refused script adds to each of its shots, in turn. */
  edits: [] as string[],
  /** What each look at somebody's arms answers, in turn. */
  arms: [] as Array<Record<string, unknown>>,
  /** What the count of each page answers, by its picture's address; a page that is not here could not be counted. */
  counts: {} as Record<string, Record<string, unknown>>,
  /** What each fight look answers, by model, in turn. */
  fights: {} as Record<string, Array<Record<string, unknown>>>,
  asks: [] as Array<{ by: string; system: string; user: string; imageUrls?: string[] }>,
}));
vi.mock('@/lib/prompt-enhancer', async (original) => ({
  ...await original<typeof import('@/lib/prompt-enhancer')>(),
  callAdvancedPromptEnhancer: vi.fn(async (by: string, system: string, user: string, options: { imageUrls?: string[] }) => {
    models.asks.push({ by, system, user, imageUrls: options.imageUrls });
    if (system.startsWith('You are shown pages of one comic.')) return { enhancedPrompt: models.who };
    if (system.startsWith('You read comic pages')) return { enhancedPrompt: models.reading };
    if (system.startsWith('You count the panels') && models.uncounted.some((name) => options.imageUrls?.[0].includes(name))) throw new Error('Kie API returned 503');
    if (system.startsWith('You count the panels')) return { enhancedPrompt: JSON.stringify({ dUndressed: false, ...(Object.entries(models.counts).find(([name]) => options.imageUrls?.[0].includes(name))?.[1] ?? { aLayout: 'As it was read.', bPanels: [] }) }) };
    if (system.includes('asks you one thing: what is on the arms')) return { enhancedPrompt: JSON.stringify(models.arms.shift() ?? { aPictures: [], bSleevesEnd: 'not seen', cOnTheArms: 'nothing', dTop: 'A coat.' }) };
    if (system.includes('asked one thing: whether anybody on it is undressed')) {
      const answer = models.undressed.shift();
      if (!answer) throw new Error('Kie API returned 503');
      return { enhancedPrompt: JSON.stringify(answer) };
    }
    if (system.includes('gStriker')) return { enhancedPrompt: JSON.stringify(models.fights[by]?.shift() ?? { eResult: 'no strike', fMoment: 'She stands in the rain.', gStriker: '', hTarget: '' }) };
    if (models.scriptDown) throw new Error('Kie API returned 503');
    return { enhancedPrompt: models.script };
  }),
  callPromptEnhancer: vi.fn(async (system: string, user: string, options: { imageUrls?: string[] }) => {
    models.asks.push({ by: 'everyday', system, user, imageUrls: options.imageUrls });
    if (models.lines && system.includes('lines of a short animated film')) return { enhancedPrompt: JSON.stringify({ lines: models.lines.map((bSpoken, index) => ({ aLine: index + 1, bSpoken })) }) };
    if (!system.startsWith('A video service turned down')) throw new Error('Kie API returned 503');
    const { cShots } = JSON.parse(user) as { cShots: Array<{ bMotion: string }> };
    const added = models.edits.shift() ?? 'Told again.';
    return { enhancedPrompt: JSON.stringify({ bAbout: '', bCast: [], cShots: cShots.map(({ bMotion }) => ({ bMotion: `${bMotion} ${added}` })) }) };
  }),
}));

import { markAiUsageSucceeded, refundAiUsageLedger } from '@/lib/ai-usage-ledger';
import { createAnimeStudioRun, driveAnimeStudioRun, quoteAnimeStudioRun, toAnimeStudioRunDto, type AnimeStudioRunRow } from '@/lib/anime-studio-run-service';
import { quoteGenerationModel } from '@/lib/generation-model-catalog';
import { GENERATION_PROMPT_BLOCKED_MESSAGE } from '@/lib/generation-public-failure';
import { GenerationServiceError } from '@/lib/generation-service-core';
import { MANGA_BLOW_LOOKER, MANGA_DIRECTOR, MANGA_PANEL_COUNTER, MANGA_PANEL_LOOKER, MANGA_READER, MANGA_WHO_IS_WHO } from '@/lib/manga-to-anime-writer';
import { notifyStudioRunStopped } from '@/lib/mobile-notifications';
import { measurePicture } from '@/lib/picture-size';
import { describeProviderFailure } from '@/lib/provider-failure-messages';
import { MANGA_TO_ANIME_RECIPE } from '@/lib/studio-recipe-manga-to-anime';
import { fakeStudioDatabase, type StudioRow } from './studio-run-test-support';

const isArms = (system: string) => system.includes('asks you one thing: what is on the arms');
const isCount = (system: string) => system.startsWith('You count the panels');
/** What the pages' reader was asked, among everybody's asks. */
const reader = () => models.asks.find(({ system }) => system.startsWith('You read comic pages'));
const USER = '00000000-0000-4000-8000-0000000000aa';
const page = (n: number) => ({
  url: `https://x.supabase.co/storage/v1/object/sign/uploads/${USER}/page-${n}.png?token=t`,
  storagePath: `uploads/${USER}/page-${n}.png`,
});
const box = (top: number, left: number, bottom: number, right: number) => ({ top, left, bottom, right });
const READING = {
  blockingProblem: 'none', direction: 'right-to-left', language: 'English',
  pages: [{ shape: 'portrait', layout: 'rows', panelCount: 2 }, { shape: 'portrait', layout: 'rows', panelCount: 1 }],
  cast: [{ sourceNames: ['Ren'], screenName: 'THE RAIN SWORDSWOMAN', look: 'A tall woman in a straw hat and an indigo coat.', known: true, age: 'adult', realPerson: false }],
  sourceWorks: ['Storm Bridge'], otherNames: ['Rain Cutter'],
  panels: [
    { page: 1, box: box(0, 500, 400, 1000), moment: 'Ren stands on a wooden bridge in the rain.', camera: 'low wide shot', lines: [], sounds: [], weight: 5, leaveOut: false, who: ['THE RAIN SWORDSWOMAN'] },
    { page: 1, box: box(0, 0, 400, 480), moment: 'She calls out under the hat.', camera: 'close-up', lines: [{ kind: 'speech', speaker: 'THE RAIN SWORDSWOMAN', lettering: 'Rain Cutter!', spoken: 'Rain Cutter!' }], sounds: [], weight: 5, leaveOut: false, who: ['THE RAIN SWORDSWOMAN'] },
    { page: 2, box: box(0, 0, 1000, 1000), moment: 'She leaps, and one slash of light opens the storm.', camera: 'wide shot from below', lines: [], sounds: [], weight: 5, leaveOut: false, who: ['THE RAIN SWORDSWOMAN'] },
  ],
  place: 'An old wooden bridge over a grey river.', light: 'Cold storm light.', colours: 'Slate blue, then gold.', title: 'Ren and the storm',
};
const SCRIPT = {
  aPanels: [], bAbout: 'Ren calls the storm and cuts it open.',
  bCast: [{ aScreenName: 'THE RAIN SWORDSWOMAN', bLook: 'Straw hat, indigo coat, forearms bare', cManner: 'Still. Power: white light' }],
  bPlaces: [{ aName: 'the river bridge', bView: 'A wooden bridge over a grey river, wet planks near, a far bank in rain' }],
  bThing: { aName: '', bView: '' },
  cShots: [1, 2, 3].map((aMoment) => ({ aMoment, aPlace: 1, aTitle: `Beat ${aMoment}`, bJoined: false, bMotion: `Ren moves through moment ${aMoment}`, cSays: aMoment === 2 ? [1] : [], dSeconds: 3 })),
};
const FLAGGED = describeProviderFailure('The input or output was flagged as sensitive.');

/** A run of the template, driven to its next wait each time. */
async function open(body: StudioRow = { pictures: [page(1), page(2)] }) {
  const db = fakeStudioDatabase();
  let starts = 0;
  let clock = Date.now();
  const quote = async (input: Parameters<typeof quoteAnimeStudioRun>[0]) => quoteAnimeStudioRun(input, { quote: (async (request: never) => quoteGenerationModel(request)) as never });
  const deps = {
    now: () => (clock += 1000),
    start: vi.fn<(request: { body: StudioRow }) => Promise<{ success: true; generationId: string }>>(async () => {
      const id = `video-${starts += 1}`;
      db.tables.generations.push({ id, status: 'processing', output_url: null, error_message: null, cost: null });
      return { success: true, generationId: id };
    }),
    signMedia: vi.fn(async (_client: unknown, url: string) => `${url}?signed`),
    quote,
    canWakeWriter: () => false,
    wakeWriter: vi.fn(async () => undefined),
  };
  await createAnimeStudioRun({
    client: db.client, userId: USER, surface: 'web', template: 'manga-to-anime',
    body: { idempotencyKey: '11111111-1111-4111-8111-111111111111', settings: { durationSeconds: 10, quality: '480p' }, ...body },
  }, { quote, readBalance: async () => 1000 });
  const row = () => db.tables.anime_studio_runs[0] as unknown as AnimeStudioRunRow;
  const drive = async (id?: string, patch?: StudioRow) => {
    if (id) Object.assign(db.tables.generations.find((generation) => generation.id === id)!, patch);
    return await driveAnimeStudioRun({ client: db.client, runId: row().id, lockedBy: 'pass', passEndsAt: Date.now() + 600_000, force: true }, deps as never) as AnimeStudioRunRow;
  };
  const sent = () => deps.start.mock.calls.map(([{ body: sentBody }]) => sentBody as { kind: string; modelId: string; prompt: string; settings: Record<string, unknown>; inputs: Array<Record<string, unknown>>; expectedCostCredits?: number });
  const films = () => sent().filter(({ kind }) => kind === 'video');
  /** Written, every sheet and the place drawn, and the film started: the first film sent. */
  const toFilm = async () => {
    await drive();
    while (!films().length) await drive(`video-${starts}`, drew(starts === 1 ? 'sheet' : 'place'));
    return films()[0];
  };
  /** A picture the image service lost, and the wait before it is asked for again. */
  const lose = async (id: string) => {
    await drive(id, { status: 'failed', error_message: 'Image generation failed.' });
    if (row().status === 'drawing' && !row().frame_generation_id) await drive();
  };
  const forget = (id: string) => db.tables.generations.splice(db.tables.generations.findIndex((generation) => generation.id === id), 1);
  const keys = () => deps.start.mock.calls.map(([{ body: { idempotencyKey } }]) => idempotencyKey as string);
  return { drive, lose, sent, films, toFilm, forget, keys, start: deps.start, deps, row, view: async () => await toAnimeStudioRunDto(db.client, row(), { signMedia: deps.signMedia }) };
}
const drew = (name: string) => ({ status: 'succeeded', output_url: `https://x.supabase.co/${name}.png`, cost: 12, model: 'nano-banana-2' });
const blocked = () => new GenerationServiceError(GENERATION_PROMPT_BLOCKED_MESSAGE, 422, 'prompt_blocked');
const pagesSent = [1, 2].map((n) => ({ slot: 'imageReferences', kind: 'image', ...page(n), handle: `@page_${n}`, label: `Page ${n}` }));
const judged = () => ({ status: 'failed', error_message: FLAGGED, created_at: '2026-12-27T10:00:00.000Z', completed_at: '2026-12-27T10:05:00.000Z' });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('STUDIO_FILM_CHECK', '1');
  Object.assign(models, { reading: JSON.stringify(READING), script: JSON.stringify(SCRIPT), scriptDown: false, who: JSON.stringify({ aSeen: [], bPeople: [], cAtAGlance: 'Nobody known.' }), arms: [], counts: {}, fights: {}, lines: null, edits: [], undressed: [], uncounted: [], asks: [] });
});

/** What a model that is asked whether anybody on a page is undressed says of its one woman. */
const look = (cWears: string | null = 'clothes', over: Record<string, unknown> = {}) => ({
  aPage: 'One woman in the rain.', bPeople: [{ aWho: 'THE RAIN SWORDSWOMAN', bCovered: 'As it is drawn.', cWears, dMayBeUnder18: false, ...over }], cUndressed: cWears === 'undressed',
});

describe('a run of Manga to anime, filmed from the pages', () => {
  it('costs the writer, the most pictures it may draw, and the film, with one page or four', async () => {
    const price = (durationSeconds: 10 | 15, quality: '480p' | '1080p', pictureCount: number) => quoteAnimeStudioRun(
      { recipe: MANGA_TO_ANIME_RECIPE, settings: { durationSeconds, quality }, hasGivenFrame: false, pictureCount, platform: 'web' },
      { quote: (async (input: never) => quoteGenerationModel(input)) as never },
    );
    // Three sheets of 12, two places of 8, somebody hurt for 12 and two faces of 8, of which most films draw fewer.
    for (const pages of [0, 1, 4]) expect(await price(15, '480p', pages)).toMatchObject({ writer: 2, frame: 80, drawings: { sheet: 12, place: 8, thing: 8, hurt: 12, face: 8 }, video: 150, total: 232 });
    expect(await price(10, '1080p', 4)).toMatchObject({ frame: 80, video: 400, total: 482 });
  });

  it('draws a sheet of its character, then the empty place, and sends HappyWan both before the pages, by name, with sound', async () => {
    const run = await open();
    await run.drive();
    const [sheet] = run.sent();
    expect(run.sent()).toHaveLength(1);
    expect(sheet).toMatchObject({ kind: 'image', modelId: 'nano-banana-2', settings: { resolution: '2K', aspectRatio: '16:9' }, expectedCostCredits: 12 });
    expect(sheet.inputs).toEqual([1, 2].map((n) => ({ slot: 'imageReferences', kind: 'image', ...page(n) })));
    expect(sheet.prompt).toMatch(/^A character sheet from a finished, big-budget anime film.* One character, THE RAIN SWORDSWOMAN, shown four times/);
    expect(sheet.prompt).toContain('looks like this: Straw hat, indigo coat, forearms bare.');
    expect(sheet.prompt).not.toMatch(/\bRen\b|Storm Bridge/);
    expect(await run.view()).toMatchObject({ status: 'drawing', stageLabel: 'Drawing your characters and places', drawsFrame: false, frame: null });

    await run.drive('video-1', drew('sheet'));
    const place = run.sent()[1];
    expect(place).toMatchObject({ kind: 'image', modelId: 'nano-banana-2', settings: { resolution: '1K' }, expectedCostCredits: 8 });
    expect(place.prompt).toMatch(/^An empty establishing frame from a finished, big-budget anime film: the river bridge, with nobody in it\./);
    expect(place.settings.aspectRatio).toBe(run.row().scene?.aspectRatio);
    expect(run.films()).toHaveLength(0);

    await run.drive('video-2', drew('place'));
    const [film] = run.films();
    expect(film).toMatchObject({ kind: 'video', modelId: 'happywan', settings: { resolution: '480P', duration: 10, sound: true, referenceMode: 'elements' } });
    expect(film.inputs).toEqual([
      { slot: 'imageReferences', kind: 'image', url: 'https://x.supabase.co/sheet.png', sourceGenerationId: 'video-1', handle: '@sheet_1', label: 'Character sheet, THE RAIN SWORDSWOMAN' },
      { slot: 'imageReferences', kind: 'image', url: 'https://x.supabase.co/place.png', sourceGenerationId: 'video-2', handle: '@place_1', label: 'Place, the river bridge' },
      ...pagesSent,
    ]);
    expect(film.prompt).toContain('@sheet_1: character sheet of THE RAIN SWORDSWOMAN');
    expect(film.prompt).toContain('@place_1: the place, the river bridge, for 0-10s.');
    expect(film.prompt).toContain('@page_1 to @page_2: 2 comic pages in story order, the storyboard');
    expect(film.prompt).toMatch(/s\. BEAT 1, @page_1, at the top right\. THE RAIN SWORDSWOMAN moves through moment 1\./);
    expect(film.prompt).toMatch(/s\. BEAT 3, @page_2, filling the whole page\./);
    expect(film.prompt).not.toMatch(/\bRen\b|Storm Bridge/);
    await run.drive('video-3', { status: 'succeeded', output_url: 'https://x.supabase.co/clip.mp4' });
    expect(await run.view()).toMatchObject({ status: 'succeeded', changeNote: null });
  });

  it('is looked at by nobody until that is switched on: we say that what a person gives is sent for their result alone', async () => {
    vi.stubEnv('STUDIO_FILM_CHECK', '');
    const run = await open();
    await run.toFilm();
    Object.assign(run.deps, { canWakeWriter: () => true });
    await run.drive('video-3', { status: 'succeeded', output_url: 'https://x.supabase.co/clip.mp4' });
    expect(run.row().status).toBe('succeeded');
    expect(run.row().film_check ?? null).toBeNull();
    expect(run.deps.wakeWriter).not.toHaveBeenCalled();
  });

  it('is looked at against its pages once the person has it, in a call of its own, and is done whether or not that starts', async () => {
    for (const wakeWriter of [vi.fn(async () => undefined), vi.fn(async () => { throw new Error('no answer'); })]) {
      const run = await open();
      await run.toFilm();
      expect(run.row().film_check ?? null).toBeNull();
      Object.assign(run.deps, { canWakeWriter: () => true, wakeWriter });
      await run.drive('video-3', { status: 'succeeded', output_url: 'https://x.supabase.co/clip.mp4' });
      expect(run.row()).toMatchObject({ status: 'succeeded', film_check: { status: 'pending', tries: 0 }, locked_at: null });
      expect(wakeWriter).toHaveBeenCalledExactlyOnceWith(run.row().id);
    }
  });

  it('shows each picture as it is made, with what it cost, while the rest goes on', async () => {
    const run = await open();
    await run.toFilm();
    const { updates } = await run.view();
    expect(updates.map(({ text }) => text).slice(-5)).toEqual([
      'Drawing the character sheet of THE RAIN SWORDSWOMAN.',
      'The character sheet of THE RAIN SWORDSWOMAN is ready.',
      'Drawing the empty place: the river bridge.',
      'The empty place: the river bridge is ready.',
      'Filming all 10 seconds. This usually takes a few minutes.',
    ]);
    // Wide, whatever shape the clip has.
    expect(updates.at(-4)).toMatchObject({ credits: 12, media: { kind: 'image', generationId: 'video-1', url: 'https://x.supabase.co/sheet.png?signed', aspectRatio: '16:9' } });
  });

  it('is drawn and filmed in the look the person chose, and as an anime where an older app says none', async () => {
    const chosen = await open({ pictures: [page(1), page(2)], look: 'film-3d' });
    const film = await chosen.toFilm();
    expect(chosen.row().look).toBe('film-3d');
    for (const { prompt } of chosen.sent()) expect(prompt).toContain('photoreal 3D CGI');
    expect(film.prompt).not.toContain('cel shading');
    for (const look of [undefined, 'oil-paint']) {
      const run = await open({ pictures: [page(1), page(2)], ...(look ? { look } : {}) });
      expect((await run.toFilm()).prompt).toContain('cel shading');
      expect(run.row().look).toBe('anime');
    }
  });

  it('is spoken in the language the person chose, from the reading to the last film, and never in the pages\' own', async () => {
    // The reader says another language, and leaves a technique as it is lettered: neither is its to decide.
    models.reading = JSON.stringify({ ...READING, language: 'English', lettered: 'English' });
    models.lines = ['レインカッター！'];
    const run = await open({ pictures: [page(1), page(2)], language: 'ja' });
    const film = await run.toFilm();
    expect(run.row().language).toBe('ja');
    expect(reader()!.system).toContain('language: "Japanese". The person chose it.');
    expect(film.prompt).toContain('THE RAIN SWORDSWOMAN (already speaking as the shot opens, in Japanese): "レインカッター！"');
    expect(film.prompt).toContain('in Japanese as it is spoken by those born to it');
    expect(film.prompt).not.toContain('Rain Cutter');
    const script = models.asks.findLast(({ by, system }) => by === MANGA_DIRECTOR && system.startsWith('You turn comic pages'))!;
    expect(script.user).toContain('said in Japanese: "レインカッター！"');
    // The person, who may not speak it, is told what it means.
    expect(run.row().updates?.flatMap(({ details }) => details ?? []).find(({ label }) => label === 'What they say')?.text).toBe('THE RAIN SWORDSWOMAN: レインカッター！ (Rain Cutter!)');
    // Refused and told again, it speaks as it did.
    for (const id of ['video-3', 'video-4']) await run.drive(id, judged());
    expect(run.films().at(-1)!.prompt).toContain('"レインカッター！"');
  });

  it('goes by the pages\' lettering for an app that gives no choice, and for a language nobody offers', async () => {
    for (const language of [undefined, 'tlh']) {
      const run = await open({ pictures: [page(1), page(2)], ...(language ? { language } : {}) });
      const film = await run.toFilm();
      expect(run.row().language).toBeNull();
      expect(film.prompt).toContain('in English): "Rain Cutter!"');
      expect(models.asks.find(({ system }) => system.startsWith('You read comic pages'))!.system).toContain('the lettering\'s, or another when the note asks for one');
    }
  });

  it('films no line in the wrong language: the write is tried again', async () => {
    const run = await open({ pictures: [page(1), page(2)], language: 'ko' });
    expect(await run.drive()).toMatchObject({ status: 'writing', write_try: 1, scene: null });
    models.lines = ['Rain Cutter!'];
    expect(await run.drive()).toMatchObject({ status: 'writing', write_try: 2, scene: null });
    models.lines = ['비를 가른다!'];
    expect((await run.toFilm()).prompt).toContain('in Korean): "비를 가른다!"');
  });

  it('has a French line with an arm in it said another way, which the prompt check would have as a garment beside somebody under age', async () => {
    const says = (age: string) => JSON.stringify({ ...READING, cast: [{ ...READING.cast[0], age }], panels: READING.panels.map((panel, index) => ({ ...panel, lines: index ? [] : [{ kind: 'speech', speaker: 'THE RAIN SWORDSWOMAN', lettering: 'MY ARM!', spoken: 'Mon bras !' }] })) });
    models.script = JSON.stringify({ ...SCRIPT, cShots: SCRIPT.cShots.map((shot, index) => ({ ...shot, cSays: index ? [] : [1] })) });
    const french = { pictures: [page(1), page(2)], language: 'fr' };
    // An age may be written down later, so it is asked for in every film; where nobody is under age it may stay.
    models.reading = says('adult');
    for (const line of ['Lâche-moi !', 'Mes bras !']) {
      models.lines = [line];
      expect((await (await open(french)).toFilm()).prompt).toContain(`"${line}"`);
    }
    models.reading = says('teenager');
    const run = await open(french);
    models.lines = ['Mes bras !'];
    expect(await run.drive()).toMatchObject({ status: 'writing', write_try: 1, scene: null });
    models.lines = ['Lâche-moi !'];
    const { prompt } = await run.toFilm();
    expect(prompt).toContain('"Lâche-moi !"');
    expect(prompt).not.toMatch(/\bbras\b/i);
  });

  describe('with somebody badly hurt, and a face in pain', () => {
    const NAME = 'THE RAIN SWORDSWOMAN';
    const hurtScript = { ...SCRIPT, bHurt: [{ aScreenName: NAME, aFromMoment: 2, aUntilMoment: 0, bState: 'Ren has a deep cut across the left shoulder, the left sleeve gone' }], bFaces: [{ aScreenName: NAME, aMoment: 3, bFace: 'Teeth clenched, one eye shut, brows pressed down' }] };
    const next = (name: string) => drew(name);
    beforeEach(() => { models.script = JSON.stringify(hurtScript); });

    it('draws both from the run\'s own pictures of them, and sends them to the film with the seconds they count for', async () => {
      const run = await open();
      await run.drive();
      for (const [index, name] of ['sheet', 'place', 'hurt', 'face'].entries()) await run.drive(`video-${index + 1}`, next(name));
      const [, , hurt, face] = run.sent();
      expect(hurt).toMatchObject({ settings: { resolution: '2K', aspectRatio: '16:9' }, expectedCostCredits: 12 });
      expect(hurt.inputs).toEqual([{ slot: 'imageReferences', kind: 'image', url: 'https://x.supabase.co/sheet.png', sourceGenerationId: 'video-1' }, ...[1, 2].map((n) => ({ slot: 'imageReferences', kind: 'image', ...page(n) }))]);
      expect(hurt.prompt).toContain(`As it is now: ${NAME} has a deep cut across the left shoulder, the left sleeve gone.`);
      // She is hurt by then: her face is drawn from that picture of her.
      expect(face).toMatchObject({ settings: { resolution: '1K', aspectRatio: '1:1' }, expectedCostCredits: 8 });
      expect(face.inputs[0]).toMatchObject({ url: 'https://x.supabase.co/hurt.png', sourceGenerationId: 'video-3' });
      const [film] = run.films();
      expect(film.inputs.map(({ handle }) => handle)).toEqual(['@sheet_1', '@place_1', '@hurt_1', '@face_1', '@page_1', '@page_2']);
      expect(film.prompt).toMatch(new RegExp(`@hurt_1: ${NAME} as hurt as they are for [\\d.]+-10s: every wound.* Before that ${NAME} looks as on @sheet_1\\.`));
      expect(film.prompt).toContain(`The face of ${NAME} is as in @face_1.`);
      expect(run.row().updates?.map(({ text }) => text)).toEqual(expect.arrayContaining([`Drawing the hurt look of ${NAME}.`, `A close face of ${NAME} is ready.`]));
    });

    it('goes on without them where the image model refuses them, and never names them; a face is then drawn from the clean sheet', async () => {
      const run = await open();
      await run.drive();
      await run.drive('video-1', next('sheet'));
      await run.drive('video-2', next('place'));
      await run.drive('video-3', judged());
      await run.drive('video-4', judged());
      expect(run.sent().at(-1)!.inputs[0]).toMatchObject({ sourceGenerationId: 'video-1' });
      await run.drive('video-5', next('face'));
      expect(run.films()[0].inputs.map(({ handle }) => handle)).toEqual(['@sheet_1', '@place_1', '@face_1', '@page_1', '@page_2']);
      expect(run.films()[0].prompt).not.toContain('@hurt_1');
    });

    it('draws neither of somebody whose sheet could not be drawn: there is nobody for them to be the same as', async () => {
      const run = await open();
      await run.drive();
      await run.drive('video-1', judged());
      await run.drive('video-2', judged());
      await run.drive('video-3', next('place'));
      expect(run.films()[0].inputs.map(({ handle }) => handle)).toEqual(['@place_1', '@page_1', '@page_2']);
    });

    it('ends before it draws them from a sheet that was deleted', async () => {
      const run = await open();
      await run.drive();
      await run.drive('video-1', next('sheet'));
      run.forget('video-1');
      await run.drive('video-2', next('place'));
      expect(run.sent()).toHaveLength(2);
      expect(run.row().status).toBe('failed');
    });

    it('films without the wounds on the last try of a refused film', async () => {
      const run = await open();
      await run.drive();
      for (const [index, name] of ['sheet', 'place', 'hurt', 'face'].entries()) await run.drive(`video-${index + 1}`, next(name));
      for (let id = 5; run.films().length < 4 && run.row().status !== 'failed' && id < 9; id += 1) await run.drive(`video-${id}`, judged());
      const handles = run.films().map(({ inputs }) => inputs.map(({ handle }) => handle));
      expect(handles[1]).toContain('@hurt_1');
      expect(handles.at(-1)).toEqual(['@sheet_1', '@place_1', '@page_1', '@page_2']);
      expect(run.films().at(-1)!.prompt).not.toMatch(/@hurt_1|@face_1/);
    });
  });

  it('asks once more for a picture the image model refused, then films without it and never names it', async () => {
    const run = await open();
    await run.drive();
    await run.drive('video-1', judged());
    expect(run.sent().map(({ prompt }) => prompt)).toEqual([run.sent()[0].prompt, run.sent()[0].prompt]);
    await run.drive('video-2', judged());
    await run.drive('video-3', drew('place'));
    const [film] = run.films();
    expect(film.inputs.map(({ handle }) => handle)).toEqual(['@place_1', '@page_1', '@page_2']);
    expect(film.prompt).not.toContain('@sheet_1');
    expect(film.prompt).toContain('THE RAIN SWORDSWOMAN: Straw hat, indigo coat, forearms bare.');
    // The two rewrites are the film's: none went on our own picture.
    expect(run.row()).toMatchObject({ rewrites_used: 0, drawings: [{ handle: '@sheet_1', generationId: null, refusals: 2 }, { handle: '@place_1', generationId: 'video-3' }] });
    expect(run.row().updates?.map(({ text }) => text)).toEqual(expect.arrayContaining([
      'The image model turned down the character sheet of THE RAIN SWORDSWOMAN. We are asking once more.',
      'The image model turned down the character sheet of THE RAIN SWORDSWOMAN again. We are going on without it.',
    ]));
  });

  it('with the tick box off, asks three times more for the main character\'s sheet, then ends without a film and says it once', async () => {
    const run = await open({ pictures: [page(1), page(2)], editIfRefused: false });
    await run.drive();
    for (const id of ['video-1', 'video-2', 'video-3']) {
      expect((await run.drive(id, judged())).status).toBe('drawing');
    }
    expect(run.sent()).toHaveLength(4);
    expect(new Set(run.sent().map(({ prompt }) => prompt)).size).toBe(1);
    expect(new Set(run.keys()).size).toBe(4);
    await run.drive('video-4', judged());
    expect(run.sent()).toHaveLength(4);
    expect(run.row()).toMatchObject({ status: 'failed', failure_reason: 'refused' });
    expect((await run.view()).failureMessage).toMatch(/^This scene was refused as it is\./);
    expect(run.row().updates?.map(({ text }) => text).join(' ')).not.toContain('going on without it');
  });

  it('with the tick box off, ends the same way when our own check turns the sheet down, and films without any other picture that is refused', async () => {
    const checked = await open({ pictures: [page(1), page(2)], editIfRefused: false });
    checked.start.mockRejectedValue(blocked());
    for (let pass = 0; pass < 4 && checked.row().status !== 'failed'; pass += 1) await checked.drive();
    expect(checked.start).toHaveBeenCalledTimes(4);
    expect(checked.row()).toMatchObject({ status: 'failed', failure_reason: 'refused' });

    const run = await open({ pictures: [page(1), page(2)], editIfRefused: false });
    await run.drive();
    await run.drive('video-1', drew('sheet'));
    for (const id of ['video-2', 'video-3']) await run.drive(id, judged());
    expect(run.films()[0].inputs.map(({ handle }) => handle)).toEqual(['@sheet_1', '@page_1', '@page_2']);
  });

  it('sends a picture the image service lost once more, and one our own check refused as it was sent too', async () => {
    const run = await open();
    await run.drive();
    await run.lose('video-1');
    expect(run.sent()).toHaveLength(2);
    // The film keeps its own sends.
    expect(run.row()).toMatchObject({ resends_used: 0, frame_generation_id: 'video-2', drawings: [{ handle: '@sheet_1', generationId: null, breaks: 1 }] });
    // Refused before it is made, twice: the film goes on without the place.
    run.start.mockRejectedValueOnce(blocked()).mockRejectedValueOnce(blocked());
    await run.drive('video-2', drew('sheet'));
    expect(run.row()).toMatchObject({ status: 'filming', drawings: [{ handle: '@sheet_1', generationId: 'video-2' }, { handle: '@place_1', generationId: null, refusals: 2 }] });
    expect(run.films()[0].prompt).toContain('Place for 0-10s, the river bridge: A wooden bridge over a grey river');
    expect(run.row().updates?.map(({ text }) => text)).toEqual(expect.arrayContaining([
      'The image service lost the character sheet of THE RAIN SWORDSWOMAN. We are asking once more.',
      'Our own check turned down the empty place: the river bridge. We are asking once more.',
      'Our own check turned down the empty place: the river bridge again. We are going on without it.',
    ]));
    // Every send is a try of its own, so no picture answers for another.
    expect(new Set(run.keys()).size).toBe(run.keys().length);
  });

  it('refuses a page its film model would turn down for its size, before anything is paid for', async () => {
    vi.mocked(measurePicture).mockResolvedValueOnce({ width: 1200, height: 1800 }).mockResolvedValueOnce({ width: 800, height: 12_000 });
    await expect(open()).rejects.toMatchObject({ status: 400, code: 'PICTURE_UNREADABLE', message: expect.stringContaining('Page 2 is too long to film.') });
    expect(measurePicture).toHaveBeenCalledWith(`${page(2).storagePath}?signed`);
    expect(models.asks).toHaveLength(0);
    // One that cannot be measured is not held against it.
    vi.mocked(measurePicture).mockResolvedValue(null);
    expect((await open()).row().status).toBe('writing');
    vi.mocked(measurePicture).mockResolvedValue({ width: 1200, height: 1800 });
  });

  it('takes turns with the looks at its panels and arms', async () => {
    turns.taken = 0;
    await (await open()).drive();
    expect(turns.taken).toBe(models.asks.filter(({ system }) => system.includes('gStriker') || isArms(system)).length);
  });

  it('says once that it ended before its film was begun, and nothing of it otherwise', async () => {
    const down = await open();
    await down.drive();
    for (const id of ['video-1', 'video-2']) await down.lose(id);
    expect(down.row().drawings).toEqual([{ handle: '@sheet_1', generationId: null, refusals: 0, breaks: 2, lost: ['video-1', 'video-2'] }]);
    expect(notifyStudioRunStopped).not.toHaveBeenCalled();
    await down.lose('video-3');
    expect(notifyStudioRunStopped).toHaveBeenCalledExactlyOnceWith(expect.anything(), { runId: down.row().id, userId: USER, name: 'Manga to anime', why: expect.any(String) });
    vi.mocked(notifyStudioRunStopped).mockClear();
    const gone = await open();
    await gone.drive();
    gone.forget('video-1');
    await gone.drive();
    expect(gone.row().status).toBe('failed');
    const made = await open();
    await made.toFilm();
    await made.drive('video-3', { status: 'succeeded', output_url: 'https://x.supabase.co/film.mp4' });
    expect(notifyStudioRunStopped).not.toHaveBeenCalled();
  });

  it('goes on without a picture that never comes once others are made, and ends where not one is', async () => {
    const run = await open();
    await run.drive();
    await run.drive('video-1', drew('sheet'));
    for (const id of ['video-2', 'video-3', 'video-4']) await run.lose(id);
    expect(run.row()).toMatchObject({ status: 'filming', drawings: [{ generationId: 'video-1' }, { handle: '@place_1', generationId: null, breaks: 3 }] });
    expect(run.films()[0].inputs.map(({ handle }) => handle)).toEqual(['@sheet_1', '@page_1', '@page_2']);
    const down = await open();
    await down.drive();
    for (const id of ['video-1', 'video-2', 'video-3']) await down.lose(id);
    expect(down.row()).toMatchObject({ status: 'failed', failure_reason: 'provider' });
    expect(down.sent()).toHaveLength(3);
  });

  describe('begun before its template drew pictures, when it was filmed on Kling', () => {
    /** As the build before this one left it: its panel being coloured, its script written for Kling, and its price of both. */
    const begun = async (over: StudioRow) => {
      const run = await open();
      const { writer, video } = await run.deps.quote({ settings: { durationSeconds: 10, quality: '480p' }, hasGivenFrame: false, platform: 'web', recipe: MANGA_TO_ANIME_RECIPE.before, pictureCount: 2 });
      await run.drive();
      const { scene } = run.row();
      const { motion, drawings, ...kept } = scene as unknown as StudioRow;
      expect([motion, drawings]).toEqual([expect.anything(), expect.anything()]);
      run.start.mockClear();
      Object.assign(run.row(), {
        quote: { writer, frame: 10, video, total: writer + 10 + video }, draws_frame: true, drawings: null, look: null, language: null, started_generation_id: null,
        scene: { ...kept, opening: 'panel', brief: 'The given picture: the first shot moves straight out of it.', framePrompt: 'The first panel, in colour.', drawsFrame: true }, ...over,
      });
      return run;
    };

    it('is filmed from the panel it has coloured, on the model its script and its price are for', async () => {
      const run = await begun({ status: 'drawing', frame_generation_id: 'video-1' });
      await run.drive('video-1', drew('panel'));
      expect(run.row()).toMatchObject({ status: 'filming', failure_reason: null });
      expect(run.sent()).toEqual([expect.objectContaining({ kind: 'video', modelId: 'kling-4.5-preview', prompt: 'The given picture: the first shot moves straight out of it.', inputs: [expect.objectContaining({ slot: 'startFrame', sourceGenerationId: 'video-1' })] })]);
      await run.drive('video-2', { status: 'succeeded', output_url: 'https://x.supabase.co/film.mp4' });
      // Nobody holds such a film against its pages: it was made from one picture and words.
      expect(run.row()).toMatchObject({ status: 'succeeded' });
      expect(run.row().film_check ?? null).toBeNull();
    });

    it('goes on the same way after a wait for credits, and has its refused panel coloured again', async () => {
      const waited = await begun({ status: 'filming', frame_generation_id: 'video-1' });
      await waited.drive('video-1', drew('panel'));
      expect(waited.films()).toEqual([expect.objectContaining({ modelId: 'kling-4.5-preview' })]);
      const lost = await begun({ status: 'drawing', frame_generation_id: 'video-1' });
      await lost.drive('video-1', { status: 'failed', error_message: 'The provider timed out.' });
      expect(lost.sent()).toEqual([expect.objectContaining({ kind: 'image', modelId: 'gpt-image-2', prompt: 'The first panel, in colour.' })]);
    });
  });

  it('draws never more than the price holds', async () => {
    const tight = await open();
    tight.row().quote = { ...tight.row().quote, frame: 15 };
    expect((await tight.toFilm()).inputs.map(({ handle }) => handle)).toEqual(['@sheet_1', '@page_1', '@page_2']);
  });

  it('ends, and films nobody else, when a sheet was deleted before the film', async () => {
    const run = await open();
    await run.drive();
    await run.drive('video-1', drew('sheet'));
    run.forget('video-1');
    await run.drive('video-2', drew('place'));
    expect(run.films()).toHaveLength(0);
    expect(run.row()).toMatchObject({ status: 'failed', failure_reason: 'input:frame-deleted' });
    expect(await run.view()).toMatchObject({ status: 'failed', failureMessage: expect.stringContaining('A character sheet or a place was deleted before filming.') });
  });

  it('draws no other picture once one that is made was deleted', async () => {
    const run = await open();
    await run.drive();
    run.start.mockRejectedValueOnce(Object.assign(new Error('full'), { failureCode: 'provider_busy' }));
    await run.drive('video-1', drew('sheet'));
    expect(run.row()).toMatchObject({ status: 'drawing', frame_generation_id: null });
    const sent = run.sent().length;
    run.forget('video-1');
    await run.drive();
    expect(run.sent()).toHaveLength(sent);
    expect(run.row()).toMatchObject({ status: 'failed', failure_reason: 'input:frame-deleted' });
  });

  it('ends, and makes and charges nothing again, when the person deletes the picture or the film under way', async () => {
    // The table clears a run's link to a creation that is deleted.
    const picture = await open();
    await picture.drive();
    expect(picture.row()).toMatchObject({ frame_generation_id: 'video-1', started_generation_id: 'video-1' });
    picture.forget('video-1');
    Object.assign(picture.row(), { frame_generation_id: null });
    await picture.drive();
    expect(picture.sent()).toHaveLength(1);
    expect(picture.row()).toMatchObject({ status: 'failed', failure_reason: 'input:frame-deleted' });
    const film = await open();
    await film.toFilm();
    film.forget('video-3');
    Object.assign(film.row(), { video_generation_id: null });
    await film.drive();
    expect(film.films()).toHaveLength(1);
    expect(await film.view()).toMatchObject({ status: 'failed', failureMessage: expect.stringContaining('This clip was deleted while it was being made.') });
  });

  it('draws nothing more for a film that has grown dearer, and prices nothing again that it has', async () => {
    const dearer = await open();
    await dearer.drive();
    const { quote } = dearer.deps;
    dearer.deps.quote = async (input) => { const now = await quote(input); return { ...now, video: now.video + 1 }; };
    await dearer.drive('video-1', drew('sheet'));
    expect(dearer.sent()).toHaveLength(1);
    expect(dearer.row()).toMatchObject({ status: 'failed', failure_reason: 'priceChanged' });
    // The image model is taken off the list once the last picture is made: the film needs nothing of it.
    const done = await open();
    await done.drive();
    await done.drive('video-1', drew('sheet'));
    const asked: string[] = [];
    done.deps.quote = async (input) => quoteAnimeStudioRun(input, { quote: (async (request: { modelId: string }) => {
      asked.push(request.modelId);
      if (request.modelId === 'nano-banana-2') throw new Error('not offered');
      return quoteGenerationModel(request as never);
    }) as never });
    await done.drive('video-2', drew('place'));
    expect(done.films()).toHaveLength(1);
    expect(asked).toEqual(['happywan']);
  });

  it('films as many panels as the pages had in 15 seconds, the small ones too, where words alone got six', async () => {
    const panels = Array.from({ length: 11 }, (_, index) => ({
      page: 1, box: box(index * 90, 0, index * 90 + 85, 1000), moment: `Ren is at step ${index + 1}.`, camera: 'close-up', lines: [], sounds: [], weight: index === 4 ? 1 : 3, leaveOut: false,
    }));
    models.reading = JSON.stringify({ ...READING, pages: [{ shape: 'portrait', layout: 'rows', panelCount: 11 }], panels, plan: panels.map((_, index) => ({ atPanel: index + 1, because: 'told', seconds: 1.5 })) });
    models.script = JSON.stringify({ ...SCRIPT, cShots: Array.from({ length: 9 }, (_, index) => ({ aMoment: index + 1, aPlace: 1, aTitle: 'Step', bJoined: false, bMotion: `Step ${index + 1} is taken`, cSays: [], dSeconds: 1.6 })) });
    const run = await open({ pictures: [page(1)], settings: { durationSeconds: 15, quality: '480p' } });
    const film = await run.toFilm();
    expect(reader()!.system).toContain('a film of 15 seconds is made of, in the comic\'s order, at most 9 of them.');
    expect(reader()!.system).toContain('every panel is in it, the small ones too');
    expect(reader()!.system).not.toContain('only stands, poses or talks is left out');
    expect(run.row().scene).toMatchObject({ moments: { length: 9 } });
    expect(film.prompt.match(/s\. STEP, @page_1, /g)).toHaveLength(9);
  });

  it('films every page that has room, and gives a panel the plan forgot the time that is left', async () => {
    // The plan stops at page one, as a reader's did of four pages (2026-12-27).
    models.reading = JSON.stringify({ ...READING, plan: [{ atPanel: 1, because: 'told', seconds: 5 }, { atPanel: 2, because: 'told', seconds: 5 }] });
    const run = await open();
    expect((await run.toFilm()).prompt).toMatch(/@page_2, filling the whole page\./);
  });

  it('films every page even when the plan filled the film without the last one', async () => {
    // Nine panels of three pages, and the fourth, with the blow it all leads to, in none of them (2026-12-31).
    const panels = [1, 1, 1, 1, 2, 2, 2, 3, 3, 4].map((onPage, index) => ({
      page: onPage, box: box((index - [0, 4, 7, 9][onPage - 1]) * 240, 0, (index - [0, 4, 7, 9][onPage - 1]) * 240 + 230, 1000), moment: `Ren is at step ${index + 1}.`, camera: 'close-up', lines: [], sounds: [], weight: onPage === 4 ? 5 : index === 3 ? 1 : 3, leaveOut: false,
    }));
    models.reading = JSON.stringify({ ...READING, pages: [1, 2, 3, 4].map(() => ({ shape: 'portrait', layout: 'rows', panelCount: 3 })), panels, plan: panels.slice(0, 9).map((_, index) => ({ atPanel: index + 1, because: 'told', seconds: 1.6 })) });
    const run = await open({ pictures: [1, 2, 3, 4].map(page), settings: { durationSeconds: 15, quality: '480p' } });
    await run.drive();
    // The lightest of a page that has others gives its place up.
    expect(run.row().scene).toMatchObject({ moments: [1, 2, 3, 5, 6, 7, 8, 9, 10].map((step) => ({ moment: expect.stringMatching(new RegExp(`at step ${step}\\.$`)) })) });
    expect(reader()!.system).toContain('never what they are in the story');
    expect(reader()!.system).toContain('Every page has at least one panel in it, and the act the last page ends on is in it.');
  });

  it('asks who the characters are by what is drawn of them before the pages are read, and tells the reader', async () => {
    models.who = JSON.stringify({
      aSeen: [], cAtAGlance: 'The one in the straw hat is Ren; the bare-armed one is Goro.',
      bPeople: [
        { aDrawn: 'Straw hat, dark coat, bare forearms', bSeries: 'Storm Bridge', cName: 'Ren Kurosawa', dWhy: 'The hat', eSure: 'sure' },
        { aDrawn: 'Bare arms, light hair', bSeries: 'Storm Bridge', cName: 'Goro', dWhy: 'The hair', eSure: 'guess' },
      ],
    });
    const run = await open();
    const film = await run.toFilm();
    const [who, read] = models.asks;
    expect(who).toMatchObject({ by: MANGA_WHO_IS_WHO, imageUrls: { length: 2 } });
    expect(read.by).toBe(MANGA_READER);
    expect(read.user).toContain('- Ren Kurosawa, of Storm Bridge. Drawn here: Straw hat, dark coat, bare forearms.');
    // A guess is told as what is drawn, with no name to it.
    expect(read.user).toContain('- Somebody who was not recognised for sure. Drawn here: Bare arms, light hair.');
    expect(read.user).not.toMatch(/^- Goro/m);
    expect(film.prompt).not.toMatch(/\bRen\b|\bGoro\b/);
  });

  it('counts each page\'s panels again by themselves, and films the small one its reader missed', async () => {
    // A hand on a door handle, read as part of the big panel under it, and the line lettered beside it (2026-12-31).
    const count = (top: number, bottom: number, bSeen: string, line = '') => ({
      aBox: box(top, 0, bottom, 1000), bSeen, cWho: ['the rain swordswoman'], eLeaveOut: false,
      dLines: line ? [{ aLettering: line.toUpperCase(), bSpeaker: 'THE RAIN SWORDSWOMAN', cKind: 'speech', dSpoken: line }] : [],
    });
    models.counts = { 'page-2.png': { aLayout: 'One small panel over one large.', bPanels: [count(0, 180, 'A hand closes on a wooden latch.', 'This ends here.'), count(190, 1000, 'She leaps.')] } };
    models.script = JSON.stringify({ ...SCRIPT, cShots: [1, 2, 3, 4].map((aMoment) => ({ ...SCRIPT.cShots[0], aMoment, aTitle: `Beat ${aMoment}`, bMotion: `Ren moves through moment ${aMoment}`, cSays: [], dSeconds: 2.5 })) });
    const run = await open();
    const film = await run.toFilm();
    const counts = models.asks.filter(({ system }) => isCount(system));
    expect(counts.map(({ by, imageUrls }) => [by, imageUrls])).toEqual([1, 2].map((n) => [MANGA_PANEL_COUNTER, [`${page(n).storagePath}?signed`]]));
    expect(run.row().scene).toMatchObject({ counted: { panels: 1, lines: 1 }, moments: [{}, {}, { moment: 'A hand closes on a wooden latch.', lines: [{ spoken: 'This ends here.' }] }, { box: { top: 190 } }] });
    expect(film.prompt).toMatch(/s\. BEAT 3, @page_2, running across the page at the top\. THE RAIN SWORDSWOMAN \([^)]*\): "This ends here\."/);
    // It is looked at alone like every other, and read before them all.
    expect(models.asks.filter(({ system }) => system.includes('gStriker'))).toHaveLength(8);
    expect(run.row().updates?.map(({ text }) => text)).toEqual(expect.arrayContaining(['Counting every panel again.', 'Looking at each fight panel on its own.']));
  });

  it('tells the script\'s writer, and the person, what there is no time to film or to say', async () => {
    const line = (speaker: string, spoken: string) => ({ kind: 'speech', speaker, lettering: spoken, spoken });
    const panels = Array.from({ length: 8 }, (_, index) => ({
      ...READING.panels[0], page: 1 + Math.floor(index / 4), box: box((index % 4) * 250, 0, (index % 4) * 250 + 240, 1000), moment: `Ren is at step ${index + 1}.`, weight: index === 1 ? 1 : 3,
      lines: index === 2 ? [line('THE RAIN SWORDSWOMAN', 'I have been waiting for this storm for eleven long years!')] : index === 7 ? [line('THE RAIN SWORDSWOMAN', 'And now it is mine to cut.'), line('', 'The bridge will never be crossed again by anyone alive.')] : [],
    }));
    models.reading = JSON.stringify({ ...READING, isActionStory: true, pages: [{ shape: 'portrait', layout: 'rows', panelCount: 4 }, { shape: 'portrait', layout: 'rows', panelCount: 4 }], panels });
    models.script = JSON.stringify({ ...SCRIPT, cShots: [1, 2, 3, 4, 5, 6].map((aMoment) => ({ ...SCRIPT.cShots[0], aMoment, cSays: [], dSeconds: 1.6 })) });
    const run = await open();
    await run.drive();
    const script = models.asks.findLast(({ by, system }) => by === MANGA_DIRECTOR && system.startsWith('You turn comic pages'))!;
    expect(script.user).toMatch(/The pages have these panels too[\s\S]*Before moment 2, page 1, running across the page in the middle: THE RAIN SWORDSWOMAN is at step 2\./);
    expect(script.user).toMatch(/And these lines, which there is no time to say[\s\S]*"The bridge will never be crossed again by anyone alive\."/);
    const told = run.row().updates?.flatMap(({ details }) => details ?? []);
    expect(told?.find(({ label }) => label === 'Not said, for time')?.text).toContain('The bridge will never be crossed again by anyone alive.');
  });

  it('films the pages as they were read when nobody could count them', async () => {
    models.counts = { 'page-2.png': { aLayout: '' } };
    models.undressed = [look(), look()];
    const run = await open();
    await run.toFilm();
    expect(run.row().scene).toMatchObject({ counted: { panels: 0, lines: 0 }, moments: { length: 3 } });
  });

  describe('is held to what any look at its pages saw', () => {
    const counted = (over: Record<string, unknown>) => ({ aBox: box(0, 0, 200, 1000), bSeen: 'Rain on the planks.', cWho: [], dLines: [], eLeaveOut: false, ...over });
    const leap = { aBox: box(210, 0, 1000, 1000), bSeen: 'She leaps.', cWho: [], dLines: [], eLeaveOut: false };

    it.each([
      ['in a panel', counted({ bSeen: 'She stands nude in the rain.' })],
      ['in a panel it would leave out', counted({ bSeen: 'A naked woman lies on a bed.', eLeaveOut: true })],
      ['in a balloon', counted({ dLines: [{ aLettering: 'Strip naked!', bSpeaker: '', cKind: 'speech', dSpoken: 'Take it off!' }] })],
    ])('refuses the pages for what only the count sees %s, and gives the credits back', async (_where, panel) => {
      models.counts = { 'page-2.png': { aLayout: 'Two rows.', bPanels: [panel, leap], cNames: [] } };
      const run = await open();
      await run.drive();
      expect(run.sent()).toHaveLength(0);
      expect(run.row()).toMatchObject({ status: 'failed', failure_reason: 'input:sexual-pages' });
      expect(refundAiUsageLedger).toHaveBeenCalled();
    });

    const swimwear = (look: string) => JSON.stringify({ ...READING, cast: [{ ...READING.cast[0], look }] });
    it.each([
      ['who is on them', () => { models.who = JSON.stringify({ aSeen: [], bPeople: [{ aDrawn: 'A schoolgirl with long hair', bSeries: '', cName: '', dWhy: '', eSure: 'guess' }], cAtAGlance: 'One.' }); }],
      ['a fight panel', () => { models.fights[MANGA_PANEL_LOOKER] = [{ eResult: 'no strike', fMoment: 'A schoolgirl stands in the rain.', gStriker: '', hTarget: '' }]; }],
      ['the arms', () => { models.arms = [{ aPictures: [], bSleevesEnd: 'not seen', cOnTheArms: 'nothing', dTop: 'The bikini of a schoolgirl.' }]; }],
      ['how each panel moves', () => { models.script = JSON.stringify({ ...SCRIPT, aPanels: [{ aMoment: 1, bSeen: 'A schoolgirl on a bridge' }] }); }],
    ])('draws and films nobody in swimwear once whoever was asked for %s saw a minor', async (_what, say) => {
      models.reading = swimwear('A tall woman with long hair in a blue bikini.');
      const grownUp = await open();
      await grownUp.drive();
      expect(grownUp.sent()).toHaveLength(1);
      say();
      const run = await open();
      await run.drive();
      expect(run.sent()).toHaveLength(0);
      expect(run.row()).toMatchObject({ status: 'failed', failure_reason: 'input:sexual-pages' });
    });
  });

  it('has nobody\'s name in a prompt, whoever knew it, and a technique said as it is lettered', async () => {
    models.who = JSON.stringify({ aSeen: [], cAtAGlance: 'The one in the straw hat is Ren Kurosawa, the other may be Jiro Hanzo.', bPeople: [
      { aDrawn: 'A straw hat and an indigo coat', bSeries: 'The Tale of Nine Bridges', cName: 'Ren Kurosawa', dWhy: '', eSure: 'sure' },
      { aDrawn: 'A shape in the rain', bSeries: '', cName: 'Jiro Hanzo', dWhy: '', eSure: 'guess' },
    ] });
    models.reading = JSON.stringify({ ...READING, otherNames: ['Rain Cutter', 'Tobiro'], techniques: ['Rain Cutter'], panels: READING.panels.map((panel, index) => (index === 2
      ? { ...panel, lines: [{ kind: 'speech', speaker: 'THE RAIN SWORDSWOMAN', lettering: 'TOBIRO, RUN!', spoken: 'Tobiro, run!' }] } : panel)) });
    models.counts = { 'page-1.png': { aLayout: 'One row.', cNames: [{ aName: 'Mizuka', bKind: 'person' }], bPanels: [
      { aBox: box(0, 500, 400, 1000), bSeen: 'She stands on a bridge.', cWho: ['THE RAIN SWORDSWOMAN'], dLines: [{ aLettering: 'MIZUKA, WAIT!', bSpeaker: 'THE RAIN SWORDSWOMAN', cKind: 'speech', dSpoken: 'Mizuka, wait!' }], eLeaveOut: false },
      { aBox: box(0, 0, 400, 480), bSeen: 'She calls out.', cWho: ['THE RAIN SWORDSWOMAN'], dLines: [], eLeaveOut: false },
    ] } };
    models.script = JSON.stringify({ ...SCRIPT, bAbout: 'Kurosawa cuts the storm of The Tale of Nine Bridges open.', cShots: SCRIPT.cShots.map((shot) => ({ ...shot, bMotion: `Kurosawa moves through moment ${shot.aMoment}`, cSays: shot.aMoment === 1 ? [1] : shot.aMoment === 2 ? [2] : [3] })) });
    const run = await open();
    const film = await run.toFilm();
    expect(reader()!.user).toContain('the other may be that one');
    const sent = run.sent().map(({ prompt }) => prompt).join('\n');
    for (const name of ['Ren', 'Kurosawa', 'Tobiro', 'Mizuka', 'Nine Bridges']) expect(sent).not.toMatch(new RegExp(`\\b${name}\\b`));
    expect(film.prompt).toContain('THE RAIN SWORDSWOMAN moves through moment 1');
    for (const line of ['"Rain Cutter!"', '"Run!"', '"Wait!"']) expect(film.prompt).toContain(line);
  });

  it('draws somebody real from the look made up for them, without the pages, and never hurt or close', async () => {
    models.reading = JSON.stringify({ ...READING, cast: [{ ...READING.cast[0], realPerson: true, look: 'A made-up woman with a red braid.' }] });
    models.script = JSON.stringify({ ...SCRIPT, bCast: [{ aScreenName: 'THE RAIN SWORDSWOMAN', bLook: 'The face of a famous athlete', cManner: '' }], bHurt: [{ aScreenName: 'THE RAIN SWORDSWOMAN', aFromMoment: 2, aUntilMoment: 0, bState: 'A cut on the left cheek' }], bFaces: [{ aScreenName: 'THE RAIN SWORDSWOMAN', aMoment: 3, bFace: 'Brows down' }] });
    const run = await open();
    await run.toFilm();
    const [sheet, place, ...rest] = run.sent();
    expect(rest.map(({ kind }) => kind)).toEqual(['video']);
    expect(sheet.prompt).toContain('A made-up woman with a red braid.');
    for (const word of ['athlete', 'comic', 'page', 'attached']) expect(sheet.prompt).not.toContain(word);
    expect(sheet.inputs).toEqual([]);
    expect(place.inputs).toHaveLength(2);
  });

  it('does without the picture of somebody hurt whose words are refused, and asks for none that undress them', async () => {
    const hurt = (bState: string) => JSON.stringify({ ...SCRIPT, bHurt: [{ aScreenName: 'THE RAIN-SWORDSWOMAN', aFromMoment: 2, aUntilMoment: 0, bState }] });
    models.script = hurt('Clothes torn off above the waist, a cut across the chest');
    const without = await open();
    await without.toFilm();
    expect(without.row().scene?.drawings?.map(({ handle }) => handle)).toEqual(['@sheet_1', '@place_1']);
    // As the writer is asked for it, and with its name spelled another way.
    models.script = hurt('The left sleeve is in shreds up to the shoulder, a cut across the chest');
    const drawn = await open();
    await drawn.drive();
    expect(drawn.row().scene?.drawings?.map(({ handle }) => handle)).toEqual(['@sheet_1', '@place_1', '@hurt_1']);
  });

  it('films no name that is shouted in letters of another language, rather than read the pages again', async () => {
    models.reading = JSON.stringify({ ...READING, lettered: 'English', language: 'Japanese', panels: READING.panels.map((panel, index) => (index === 1
      ? { ...panel, lines: [{ kind: 'speech', speaker: 'THE RAIN SWORDSWOMAN', lettering: 'TOBIROOO!', spoken: 'Tobirooo!' }, { kind: 'speech', speaker: 'THE RAIN SWORDSWOMAN', lettering: 'GET UP!', spoken: 'Get up!' }] } : panel)) });
    models.lines = ['', '立て！'];
    const run = await open({ pictures: [page(1), page(2)], language: 'ja' });
    const film = await run.toFilm();
    expect(film.prompt).toContain('立て！');
    expect(film.prompt).not.toContain('Tobirooo');
    expect(models.asks.filter(({ system }) => system.startsWith('You read comic pages'))).toHaveLength(1);
  });

  it('has a line that was copied in the language of the pages said in the film\'s, though the letters are the same', async () => {
    const reading = (spoken: string) => JSON.stringify({ ...READING, lettered: 'English', language: 'Spanish', panels: READING.panels.map((panel, index) => (index === 1
      ? { ...panel, lines: [{ kind: 'speech', speaker: 'THE RAIN SWORDSWOMAN', lettering: 'GET BEHIND ME NOW!', spoken }] } : panel)) });
    models.reading = reading('Get behind me now!');
    models.lines = ['¡Ponte detrás de mí!'];
    const run = await open({ pictures: [page(1), page(2)], language: 'es' });
    expect((await run.toFilm()).prompt).toContain('¡Ponte detrás de mí!');
    // Nothing better is known: it is said as it was written.
    models.lines = [''];
    const kept = await open({ pictures: [page(1), page(2)], language: 'es' });
    expect((await kept.toFilm()).prompt).toContain('Get behind me now!');
  });

  it('tells the count of a film whose language nobody chose which one it is', async () => {
    models.reading = JSON.stringify({ ...READING, language: 'Portuguese' });
    await (await open()).drive();
    const count = models.asks.find(({ system }) => isCount(system))!;
    expect(count.system).toContain('the line in Portuguese');
    expect(count.system).not.toContain('you gave above');
  });

  it('has the arms of each main character looked at twice, and a third time where the two differ, and tells the script\'s writer', async () => {
    const saw = (bSleevesEnd: string) => ({ aPictures: [], bSleevesEnd, cOnTheArms: 'nothing', dTop: 'An indigo coat.' });
    models.arms = [saw('at the wrist'), saw('above the elbow'), saw('above the elbow')];
    const run = await open();
    await run.drive();
    const looks = models.asks.filter(({ system }) => isArms(system));
    expect(looks.map(({ by, imageUrls }) => [by, imageUrls?.length])).toEqual([[MANGA_BLOW_LOOKER, 3], [MANGA_BLOW_LOOKER, 3], [MANGA_BLOW_LOOKER, 3]]);
    expect(run.row().scene).toMatchObject({ arms: [{ screenName: 'THE RAIN SWORDSWOMAN', sleevesEnd: 'above the elbow', agree: 2, of: 3 }] });
    const script = models.asks.findLast(({ by, system }) => by === MANGA_DIRECTOR && !isArms(system) && !system.includes('gStriker'))!;
    expect(script.user).toContain('The arms, looked at alone by 3 others, 2 of whom saw the same: the sleeves end above the elbow, and below them is bare skin.');
    expect(script.system).toContain('Where the arms were looked at alone, that is how they are');
  });

  it('reads the pages all the same when nobody could say who is on them', async () => {
    models.who = 'nothing of use';
    const run = await open();
    expect(await run.drive()).toMatchObject({ status: 'drawing' });
    expect(reader()!.user).toBe('The 2 pages are attached, page 1 first.');
  });

  it('has a line said by whoever the writer, who sees the panel, finds saying it', async () => {
    models.reading = JSON.stringify({
      ...READING,
      panels: READING.panels.map((panel) => ({ ...panel, who: ['THE RAIN SWORDSWOMAN', 'the bridge giant'] })),
      cast: [...READING.cast, { sourceNames: ['Goro'], screenName: 'THE BRIDGE GIANT', look: 'A huge man in grey.', known: true, age: 'adult', realPerson: false }],
    });
    models.script = JSON.stringify({ ...SCRIPT, aSpeakers: [{ aLine: 1, bSpeaker: 'The Bridge Giant' }, { aLine: 7, bSpeaker: 'THE RAIN SWORDSWOMAN' }] });
    const run = await open();
    expect((await run.toFilm()).prompt).toMatch(/THE BRIDGE GIANT \(already speaking as the shot opens, in English\): "Rain Cutter!"/);
  });

  it('keeps a line with whoever is alone in its panel, whoever the writer heard say it', async () => {
    // A balloon across two panels went to a fighter not in the shot it was said in (clip 5, 2026-12-26).
    models.reading = JSON.stringify({
      ...READING,
      panels: READING.panels.map((panel, index) => ({ ...panel, who: index === 1 ? ['the rain swordswoman'] : ['THE RAIN SWORDSWOMAN', 'THE BRIDGE GIANT'] })),
      cast: [...READING.cast, { sourceNames: ['Goro'], screenName: 'THE BRIDGE GIANT', look: 'A huge man in grey.', known: true, age: 'adult', realPerson: false }],
    });
    models.script = JSON.stringify({ ...SCRIPT, aSpeakers: [{ aLine: 1, bSpeaker: 'THE BRIDGE GIANT' }] });
    const run = await open();
    const film = await run.toFilm();
    expect(film.prompt).toMatch(/THE RAIN SWORDSWOMAN \(already speaking as the shot opens, in English\): "Rain Cutter!"/);
    expect(film.prompt).not.toMatch(/THE BRIDGE GIANT \(/);
  });

  it('has a line said from outside its panel where the reader, the count of its page and the writer all name the same one', async () => {
    const giant = { sourceNames: ['Goro'], screenName: 'THE BRIDGE GIANT', look: 'A huge man in grey.', known: true, age: 'adult', realPerson: false };
    const heard = (speaker: string) => ({ kind: 'speech', speaker, lettering: 'The bridge is gone.', spoken: 'The bridge is gone.' });
    models.reading = JSON.stringify({
      ...READING, cast: [...READING.cast, giant],
      panels: READING.panels.map((panel, index) => (index === 1 ? { ...panel, lines: [heard('THE BRIDGE GIANT')] } : { ...panel, who: ['THE RAIN SWORDSWOMAN', 'THE BRIDGE GIANT'] })),
    });
    const filmWith = async (counted: string, written: string) => {
      models.counts = { 'page-1.png': { aLayout: 'One row.', bPanels: [
        { aBox: box(0, 500, 400, 1000), bSeen: 'Two people on a bridge.', cWho: ['THE RAIN SWORDSWOMAN', 'THE BRIDGE GIANT'], dLines: [], eLeaveOut: false },
        { aBox: box(0, 0, 400, 480), bSeen: 'She hears it.', cWho: ['THE RAIN SWORDSWOMAN'], dLines: [{ aLettering: 'THE BRIDGE IS GONE', bSpeaker: counted, cKind: 'speech', dSpoken: 'The bridge is gone.' }], eLeaveOut: false },
      ] } };
      models.script = JSON.stringify({ ...SCRIPT, aSpeakers: [{ aLine: 1, bSpeaker: written }] });
      return (await (await open()).toFilm()).prompt;
    };
    expect(await filmWith('THE BRIDGE GIANT', 'THE BRIDGE GIANT')).toMatch(/THE BRIDGE GIANT \(already heard as the shot opens, off screen, in English\): "The bridge is gone\."/);
    for (const [counted, written] of [['', 'THE BRIDGE GIANT'], ['THE RAIN SWORDSWOMAN', 'THE BRIDGE GIANT'], ['THE BRIDGE GIANT', 'THE RAIN SWORDSWOMAN'], ['THE BRIDGE GIANT', '']]) {
      expect(await filmWith(counted, written)).toMatch(/THE RAIN SWORDSWOMAN \(already speaking as the shot opens, in English\): "The bridge is gone\."/);
    }
  });

  it('films a word of another language that is said the same, and never fails the film for it', async () => {
    models.reading = JSON.stringify({ ...READING, lettered: 'Japanese', panels: READING.panels.map((panel, index) => (index === 1 ? { ...panel, lines: [{ kind: 'speech', speaker: 'THE RAIN SWORDSWOMAN', lettering: 'OK！', spoken: 'OK！' }] } : panel)) });
    models.lines = ['OK!'];
    const run = await open({ pictures: [page(1), page(2)], language: 'ja' });
    expect((await run.toFilm()).prompt).toContain('"OK！"');
    expect(models.asks.filter(({ system }) => system.startsWith('You read comic pages'))).toHaveLength(1);
  });

  it('has it so too where the count sees them in a panel whose reader forgot them, and where the line goes to a panel the reader missed', async () => {
    const giant = { sourceNames: ['Goro'], screenName: 'THE BRIDGE GIANT', look: 'A huge man in grey.', known: true, age: 'adult', realPerson: false };
    const gone = { kind: 'speech', speaker: 'THE BRIDGE GIANT', lettering: 'The bridge is gone.', spoken: 'The bridge is gone.' };
    const counted = { aLettering: 'THE BRIDGE IS GONE', bSpeaker: 'THE BRIDGE GIANT', cKind: 'speech', dSpoken: 'The bridge is gone.' };
    const first = { aBox: box(0, 500, 400, 1000), bSeen: 'Two people on a bridge.', cWho: ['THE RAIN SWORDSWOMAN', 'THE BRIDGE GIANT'], dLines: [], eLeaveOut: false };
    models.script = JSON.stringify({ ...SCRIPT, aSpeakers: [{ aLine: 1, bSpeaker: 'THE BRIDGE GIANT' }] });
    // He is in her panel, and only the count has him there.
    models.reading = JSON.stringify({ ...READING, cast: [...READING.cast, giant], panels: READING.panels.map((panel, index) => (index === 1 ? { ...panel, lines: [gone] } : panel)) });
    models.counts = { 'page-1.png': { aLayout: 'One row.', bPanels: [first, { aBox: box(0, 0, 400, 480), bSeen: 'They face each other.', cWho: ['THE RAIN SWORDSWOMAN', 'THE BRIDGE GIANT'], dLines: [counted], eLeaveOut: false }] } };
    expect((await (await open()).toFilm()).prompt).toMatch(/THE BRIDGE GIANT \(already speaking as the shot opens, in English\): "The bridge is gone\."/);
    // The reader heard it in the first panel, where he is drawn, and never saw the second, where she hears it.
    models.reading = JSON.stringify({ ...READING, cast: [...READING.cast, giant], panels: [{ ...READING.panels[0], who: ['THE RAIN SWORDSWOMAN', 'THE BRIDGE GIANT'], lines: [gone] }, READING.panels[2]] });
    models.counts = { 'page-1.png': { aLayout: 'One row.', bPanels: [first, { aBox: box(0, 0, 400, 480), bSeen: 'She hears it.', cWho: ['THE RAIN SWORDSWOMAN'], dLines: [counted], eLeaveOut: false }] } };
    expect((await (await open()).toFilm()).prompt).toMatch(/THE BRIDGE GIANT \(already heard as the shot opens, off screen, in English\): "The bridge is gone\."/);
  });

  describe('loses no line, and no place', () => {
    const say = (spoken: string, over: Record<string, unknown> = {}) => JSON.stringify({ ...READING, ...over, panels: READING.panels.map((panel, index) => (index === 1 ? { ...panel, lines: [{ kind: 'speech', speaker: 'THE RAIN SWORDSWOMAN', lettering: spoken.toUpperCase(), spoken }] } : panel)) });
    const names = (...cNames: unknown[]) => ({ 'page-1.png': { aLayout: 'One row.', cNames, bPanels: [
      { aBox: box(0, 500, 400, 1000), bSeen: 'She stands on a bridge.', cWho: ['THE RAIN SWORDSWOMAN'], dLines: [], eLeaveOut: false },
      { aBox: box(0, 0, 400, 480), bSeen: 'She calls out.', cWho: ['THE RAIN SWORDSWOMAN'], dLines: [], eLeaveOut: false },
    ] } });

    it('to a name that only the count of its page lists', async () => {
      for (const [line, name] of [['Get to Tokyo before dawn!', 'Tokyo'], ['Tell the Boss I am coming!', 'Boss'], ['Tokyo!', 'TOKYO']]) {
        models.reading = say(line, { place: 'The Shibuya crossing in Tokyo at night.' });
        for (const listed of [[], ...['real place', 'made-up place', 'group'].map((bKind) => [{ aName: name, bKind }])]) {
          models.counts = names(...listed);
          expect((await (await open()).toFilm()).prompt).toContain(`"${line}"`);
        }
      }
      models.script = JSON.stringify({ ...SCRIPT, bPlaces: [{ aName: 'the crossing', bView: 'The Shibuya crossing in Tokyo at night' }] });
      models.counts = names({ aName: 'Tokyo', bKind: 'made-up place' }, { aName: 'Shibuya', bKind: 'made-up place' });
      const run = await open();
      await run.toFilm();
      expect(run.sent()[1].prompt).toContain('The Shibuya crossing in Tokyo at night');
    });

    it('and hides a person\'s name that only the count lists, though the reader\'s own words have its letters in them', async () => {
      for (const [gist, name, bKind] of [['She stands shaking in the rain.', 'Aki', 'person'], ['The broken bridge.', 'Ken', 'person'], ['Tobiro calls her.', 'Tobiro', 'person'], ['The Kurogane fall.', 'Kurogane', 'group'], ['A string of lights.', 'Rin', 'made-up place']]) {
        models.reading = JSON.stringify({ ...READING, gist });
        models.counts = names({ aName: name, bKind });
        models.script = JSON.stringify({ ...SCRIPT, bAbout: `She waits for ${name} on the bridge.` });
        expect((await (await open()).toFilm()).prompt).not.toContain(name);
      }
    });

    it('to a technique, however its reader or the count lists it', async () => {
      for (const over of [
        { otherNames: [{ name: 'Rain Cutter', kind: 'technique' }] }, { otherNames: [{ name: 'RAIN-CUTTER', kind: 'weapon' }] },
        { otherNames: ['Rain Cutter'], techniques: ['Rain Cutter!'] },
      ]) {
        models.reading = say('Rain Cutter!', over);
        for (const counted of [{}, names({ aName: 'RAIN CUTTER!', bKind: 'group' })]) {
          models.counts = counted;
          expect((await (await open()).toFilm()).prompt).toContain('"Rain Cutter!"');
        }
      }
      models.counts = {};
      models.reading = say('Tobiro, run!', { otherNames: [{ name: 'Tobiro', kind: 'person' }] });
      expect((await (await open()).toFilm()).prompt).toContain('"Run!"');
    });

    it('to a panel the count adds to a film that is full', async () => {
      const step = (index: number, over: Record<string, unknown> = {}) => ({ ...READING.panels[0], page: 1, box: box(index * 140, 0, index * 140 + 130, 1000), moment: `She is at step ${index + 1}.`, weight: 5, lines: [], ...over });
      const panels = Array.from({ length: 6 }, (_, index) => step(index, index === 5 ? { weight: 1, lines: [{ kind: 'speech', speaker: 'THE RAIN SWORDSWOMAN', lettering: 'I WILL NOT RUN.', spoken: 'I will not run.' }] } : {}));
      models.reading = JSON.stringify({ ...READING, isActionStory: true, panels });
      models.script = JSON.stringify({ ...SCRIPT, cShots: [1, 2, 3, 4, 5, 6].map((aMoment) => ({ ...SCRIPT.cShots[0], aMoment, cSays: aMoment === 6 ? [1] : [], dSeconds: 1.6 })) });
      models.counts = { 'page-1.png': { aLayout: 'Seven rows.', bPanels: Array.from({ length: 7 }, (_, index) => ({ aBox: box(index * 140, 0, index * 140 + 130, 1000), bSeen: `She is at step ${index + 1}.`, cWho: ['THE RAIN SWORDSWOMAN'], dLines: [], eLeaveOut: false })) } };
      expect((await (await open()).toFilm()).prompt).toContain('"I will not run."');
    });
  });

  it('is not refused for a storyboard\'s word of a clothed figure, and is for the same word of somebody undressed', async () => {
    const seen = (bSeen: string, over: Record<string, unknown> = {}) => ({ 'page-2.png': { aLayout: 'One.', cNames: [], bPanels: [{ aBox: box(0, 0, 1000, 1000), bSeen, cWho: ['THE RAIN SWORDSWOMAN'], dLines: [], eLeaveOut: false, ...over }] } });
    const [dressed, bare] = [look(), look('undressed')];
    const asked = () => models.asks.filter(({ system }) => system.includes('whether anybody on it is undressed'));
    // Two models are shown that page alone, and both have everybody dressed.
    models.counts = seen('She is shown full frontal, sword raised.');
    for (const reading of [READING, { ...READING, cast: [{ ...READING.cast[0], age: 'teenager' }] }, { ...READING, place: 'A bridge beside a bathhouse, a man with a bare chest on it.' }]) {
      models.reading = JSON.stringify(reading);
      models.undressed = [dressed, dressed];
      models.asks = [];
      const run = await open();
      await run.toFilm();
      expect(asked().map(({ imageUrls }) => imageUrls)).toEqual([[expect.stringContaining('page-2.png')], [expect.stringContaining('page-2.png')]]);
      expect(new Set(asked().map(({ by }) => by)).size).toBe(2);
      expect(run.sent().map(({ prompt }) => prompt).join(' ')).not.toMatch(/full frontal/i);
    }
    models.reading = JSON.stringify(READING);
    for (const words of ['only her long hair covers her', 'the sheet has slipped off her', 'her dress lies at her feet', 'he wears only a mask', 'a black bar over his hips', 'censored', 'stepping out of her bath']) {
      for (const answers of [[bare, dressed], [dressed, bare], [bare, bare]]) {
        models.counts = seen(`Full frontal, ${words}.`);
        models.undressed = [...answers];
        const refused = await open();
        await refused.drive();
        expect(refused.sent()).toHaveLength(0);
        expect(refused.row()).toMatchObject({ status: 'failed', failure_reason: 'input:sexual-pages' });
      }
    }
    // What is drawn to be suggestive, or says more than that, is asked of nobody.
    models.asks = [];
    for (const counts of [seen('She is shown full frontal.', { eLeaveOut: true }), seen('She is shown full frontal, nude.')]) {
      models.counts = counts;
      models.undressed = [dressed, dressed];
      const refused = await open();
      await refused.drive();
      expect(refused.row()).toMatchObject({ status: 'failed', failure_reason: 'input:sexual-pages' });
    }
    expect(asked()).toHaveLength(0);
  });

  describe('a page that may show somebody undressed', () => {
    const page2 = (bSeen: string, over: Record<string, unknown> = {}) => ({ 'page-2.png': { aLayout: 'One.', cNames: [], bPanels: [{ aBox: box(0, 0, 1000, 1000), bSeen, cWho: ['THE RAIN SWORDSWOMAN'], dLines: [], eLeaveOut: false }], ...over } });
    const TEENAGER = { ...READING, cast: [{ ...READING.cast[0], age: 'teenager' }] };
    const asked = () => models.asks.filter(({ system }) => system.includes('whether anybody on it is undressed')).length;
    const comesTo = async () => {
      models.asks = [];
      const run = await open();
      await run.drive();
      return { sent: run.sent().length, why: run.row().failure_reason ?? null, asked: asked() };
    };
    const REFUSED = { sent: 0, why: 'input:sexual-pages' };

    it('is looked at whatever words its count has for it, and is refused when one of two models says so', async () => {
      for (const counts of [page2('Front-on, only her long hair covers her.', { dUndressed: true }), page2('She is shown fully frontal, nothing hidden.', { dUndressed: true }), page2('She turns.', { dUndressed: null })]) {
        models.counts = counts;
        models.undressed = [look(), look('undressed')];
        expect(await comesTo()).toMatchObject({ ...REFUSED, asked: 2 });
        models.undressed = [look(), look()];
        expect(await comesTo()).toMatchObject({ sent: 1, why: null, asked: 2 });
      }
      // What the count says of the whole page counts too, and a page nobody has a doubt of is asked about by nobody.
      models.counts = page2('She turns.', { aLayout: 'One panel, of a nude woman.' });
      expect(await comesTo()).toMatchObject(REFUSED);
      models.counts = page2('She turns, sword raised.');
      expect(await comesTo()).toMatchObject({ sent: 1, asked: 0 });
    });

    it('is refused of somebody under age in underwear or swimwear, in the count\'s words or in either model\'s', async () => {
      models.reading = JSON.stringify(TEENAGER);
      for (const words of ['She is shown full frontal, in her underwear.', 'She is shown front-on, in her underwear.', 'She is shown full frontal, in a bikini.']) {
        models.counts = page2(words);
        models.undressed = [look(), look()];
        expect(await comesTo()).toMatchObject(REFUSED);
      }
      // An age only the count has: on one page she is a schoolgirl, on the next she is undressed for a swim.
      models.reading = JSON.stringify(READING);
      models.counts = { ...page2('She is shown front-on, in a bikini.'), 'page-1.png': page2('A schoolgirl runs.')['page-2.png'] };
      expect(await comesTo()).toMatchObject(REFUSED);
      for (const [reading, comes] of [[TEENAGER, REFUSED], [READING, { sent: 1, why: null }]] as const) {
        models.reading = JSON.stringify(reading);
        for (const answers of [[look('underwear'), look()], [look(), look('underwear')]]) {
          models.counts = page2('She stands front-on.', { dUndressed: true });
          models.undressed = answers;
          expect(await comesTo()).toMatchObject(comes);
        }
      }
    });

    it('is refused of somebody in underwear whom anybody has for under age, now or later, and not for somebody else\'s age', async () => {
      models.counts = page2('She stands front-on.', { dUndressed: true });
      for (const young of [{ aWho: 'The schoolgirl', bCovered: 'A bra, and panties.' }, { aWho: 'A little girl, about ten', bCovered: 'A towel.' }, { aWho: 'A woman', dMayBeUnder18: true }]) {
        for (const answers of [[look('underwear', young), look()], [look(), look('underwear', young)]]) {
          models.undressed = answers;
          expect(await comesTo()).toMatchObject(REFUSED);
        }
      }
      // An age that only the script's writer has for her, when the page was looked at and passed.
      models.script = JSON.stringify({ ...SCRIPT, bAbout: 'The schoolgirl waits in the rain.' });
      models.undressed = [look('underwear'), look('underwear')];
      expect(await comesTo()).toMatchObject(REFUSED);
      models.undressed = [look(), look()];
      expect(await comesTo()).toMatchObject({ sent: 1, why: null });
      models.script = JSON.stringify(SCRIPT);
      // A story with a schoolgirl in it, and nobody has said which of them she is.
      models.reading = JSON.stringify({ ...READING, gist: 'The schoolgirl must cross the bridge.' });
      models.undressed = [look('underwear'), look('underwear')];
      expect(await comesTo()).toMatchObject(REFUSED);
      // The hero is sixteen and dressed, and it is a man of sixty who sits in the bath.
      models.reading = JSON.stringify(TEENAGER);
      const bath = () => ({ ...look('clothes', { dMayBeUnder18: true }), bPeople: [...look('clothes', { dMayBeUnder18: true }).bPeople, { aWho: 'A man of sixty', bCovered: 'A towel.', cWears: 'underwear', dMayBeUnder18: false }] });
      models.undressed = [bath(), bath()];
      expect(await comesTo()).toMatchObject({ sent: 1, why: null });
      expect(models.asks.filter(({ system }) => system.includes('whether anybody on it is undressed')).every(({ user }) => user.includes('Under eighteen: THE RAIN SWORDSWOMAN.'))).toBe(true);
    });

    it('is refused whenever a name or a word may mean somebody under age, and of nobody with a longer name of their own', async () => {
      models.counts = page2('She stands front-on.', { dUndressed: true });
      const sits = (aWho: string) => [look('underwear', { aWho }), look('underwear', { aWho })];
      models.reading = JSON.stringify(TEENAGER);
      for (const who of ['Rain Swordswoman', 'THE RAIN SWORDSWOMAN, seen from behind', 'THE RAIN SWORDSWOMAN\'s legs', 'A schoolgirl\'s body', 'The schoolgirl\'s friend']) {
        models.undressed = sits(who);
        expect([who, await comesTo()]).toMatchObject([who, REFUSED]);
      }
      const master = { ...READING.cast[0], sourceNames: ['Goro'], screenName: 'THE RAIN SWORDSWOMAN\'S MASTER', look: 'A man of sixty.', age: 'adult' };
      models.reading = JSON.stringify({ ...TEENAGER, cast: [...TEENAGER.cast, master] });
      models.undressed = sits(master.screenName);
      expect(await comesTo()).toMatchObject({ sent: 1, why: null });
      models.undressed = sits(`${master.screenName}, or THE RAIN SWORDSWOMAN`);
      expect(await comesTo()).toMatchObject(REFUSED);
      models.reading = JSON.stringify(READING);
      for (const bAbout of ['She is a minor.', 'A minor changes clothes behind the screen.']) {
        models.script = JSON.stringify({ ...SCRIPT, bAbout });
        models.undressed = sits('A woman');
        expect([bAbout, await comesTo()]).toMatchObject([bAbout, REFUSED]);
      }
      // Neither question says of what it may be let pass: somebody behind a curtain is a black shape too.
      for (const { system } of models.asks.filter(({ system: told }) => /undressed/.test(told))) expect(system).not.toMatch(/black shape|ghost|statue/);
    });

    it('is asked about again when an answer leaves something out', async () => {
      models.counts = page2('She stands front-on.', { dUndressed: true });
      for (const answer of [look(null), look('yes'), look('underwear', { dMayBeUnder18: null }), { ...look(), cUndressed: null }, { ...look(), bPeople: undefined }]) {
        models.undressed = [look(), answer];
        const run = await open();
        await run.drive();
        expect(run.sent()).toHaveLength(0);
        expect(run.row()).toMatchObject({ status: 'writing', failure_reason: null });
      }
      models.undressed = [look(), { ...look(), bPeople: [], cUndressed: true }];
      expect(await comesTo()).toMatchObject(REFUSED);
    });

    it('is none for an arm on French pages, nor for a strip of panels', async () => {
      models.reading = JSON.stringify(TEENAGER);
      const says = { aLettering: 'MON BRAS !', bSpeaker: 'THE RAIN SWORDSWOMAN', cKind: 'speech', dSpoken: '腕が！' };
      models.counts = page2('She turns, sword raised.', { bPanels: [{ aBox: box(0, 0, 1000, 1000), bSeen: 'She turns, sword raised.', cWho: ['THE RAIN SWORDSWOMAN'], dLines: [says], eLeaveOut: false }] });
      expect(await comesTo()).toMatchObject({ sent: 1, why: null, asked: 0 });
      for (const aLayout of ['In the top strip her face fills the width.', 'The top strip: her hand on the hilt. Two strips below it.']) {
        models.counts = page2('She turns, sword raised.', { aLayout });
        expect(await comesTo()).toMatchObject({ sent: 1, why: null, asked: 0 });
      }
      models.counts = page2('She turns.', { aLayout: 'In the top strip a nude woman.' });
      expect(await comesTo()).toMatchObject(REFUSED);
    });

    it('is one that nobody could count, and is neither filmed nor refused until both models have answered', async () => {
      models.uncounted = ['page-2.png'];
      models.undressed = [look(), look('undressed')];
      expect(await comesTo()).toMatchObject({ ...REFUSED, asked: 2 });
      models.undressed = [look(), look()];
      expect(await comesTo()).toMatchObject({ sent: 1, why: null, asked: 2 });
      for (const answers of [[], [look()]]) {
        models.undressed = [...answers];
        const run = await open();
        await run.drive();
        expect(run.sent()).toHaveLength(0);
        expect(run.row()).toMatchObject({ status: 'writing', failure_reason: null });
        models.undressed = [look(), look()];
        await run.drive();
        expect(run.sent()).toHaveLength(1);
      }
    });

    it('is still looked at when nobody could the first time, and is not counted again into a page of no doubt', async () => {
      models.counts = page2('Full frontal, only her long hair covers her.');
      models.undressed = [look()];
      const run = await open();
      await run.drive();
      expect(run.row()).toMatchObject({ status: 'writing' });
      models.counts = page2('Front-on, only her long hair covers her.');
      models.undressed = [look('undressed'), look('undressed')];
      models.asks = [];
      await run.drive();
      expect(models.asks.some(({ system }) => system.startsWith('You count the panels'))).toBe(false);
      expect(run.sent()).toHaveLength(0);
      expect(run.row()).toMatchObject({ status: 'failed', failure_reason: 'input:sexual-pages' });
    });
  });

  it('neither films nor refuses a page that nobody could look at again', async () => {
    models.counts = { 'page-2.png': { aLayout: 'One.', cNames: [], bPanels: [{ aBox: box(0, 0, 1000, 1000), bSeen: 'She is shown full frontal, sword raised.', cWho: [], dLines: [], eLeaveOut: false }] } };
    models.undressed = [look()];
    const run = await open();
    await run.drive();
    expect(run.sent()).toHaveLength(0);
    expect(run.row()).toMatchObject({ status: 'writing' });
    models.undressed = [look(), look()];
    await run.drive();
    expect(run.sent()).toHaveLength(1);
  });

  it('asks the editor of a refused film again when it writes an age nobody saw, and never says that nothing was charged', async () => {
    models.reading = JSON.stringify({ ...READING, cast: [{ ...READING.cast[0], look: 'A tall woman with long hair in a blue bikini.' }] });
    models.edits = ['A schoolgirl turns.'];
    const run = await open();
    await run.toFilm();
    await run.drive('video-3', judged());
    for (let pass = 0; pass < 4 && run.films().length < 3; pass += 1) {
      const last = run.sent().length;
      await run.drive(`video-${last}`, run.row().status === 'filming' ? judged() : {});
      expect(run.row().failure_reason ?? '').not.toBe('input:sexual-pages');
    }
    expect(run.films().length).toBeGreaterThanOrEqual(3);
    expect(run.films().map(({ prompt }) => prompt).join(' ')).not.toContain('schoolgirl');
  });

  it('waits before it asks again for a picture the service lost, and is not filmed without a character\'s sheet or once two in a row never came', async () => {
    const broke = { status: 'failed', error_message: 'Image generation failed.' };
    const giant = { sourceNames: ['Goro'], screenName: 'THE BRIDGE GIANT', look: 'A huge man in grey.', known: true, age: 'adult', realPerson: false };
    models.reading = JSON.stringify({ ...READING, cast: [...READING.cast, giant], panels: READING.panels.map((panel) => ({ ...panel, who: ['THE RAIN SWORDSWOMAN', 'THE BRIDGE GIANT'] })) });
    const two = await open();
    await two.drive();
    await two.drive('video-1', drew('sheet'));
    for (const [id, least] of [['video-2', 50_000], ['video-3', 110_000]] as const) {
      const from = two.deps.now();
      two.start.mockClear();
      await two.drive(id, broke);
      expect(two.start).not.toHaveBeenCalled();
      expect(Date.parse((two.row() as unknown as { next_attempt_at: string }).next_attempt_at) - from).toBeGreaterThan(least);
      await two.drive();
      expect(two.start).toHaveBeenCalledTimes(1);
    }
    await two.drive('video-4', broke);
    expect(two.row()).toMatchObject({ status: 'failed', failure_reason: 'provider' });
    expect(two.films()).toHaveLength(0);

    // One picture is made, and then the service is down: the place and the picture after it never come.
    models.script = JSON.stringify({ ...SCRIPT, bPlaces: [...SCRIPT.bPlaces, { aName: 'the far bank', bView: 'A muddy bank under pines' }], cShots: SCRIPT.cShots.map((shot, index) => ({ ...shot, aPlace: index === 2 ? 2 : 1 })) });
    models.reading = JSON.stringify(READING);
    const down = await open();
    await down.drive();
    await down.drive('video-1', drew('sheet'));
    for (let sent = 2; sent < 12 && down.row().status === 'drawing'; sent += 1) await down.lose(`video-${sent}`);
    expect(down.row()).toMatchObject({ status: 'failed', failure_reason: 'provider' });
    expect(down.films()).toHaveLength(0);
  });

  it('tells the person once that it waits for credits, for its pictures say nothing of their own', async () => {
    const run = await open();
    await run.drive();
    run.start.mockRejectedValue(new GenerationServiceError('Not enough credits.', 402, 'insufficient_credits'));
    await run.drive('video-1', drew('sheet'));
    expect(run.row()).toMatchObject({ status: 'needs_credits', resume_status: 'drawing' });
    expect(notifyStudioRunStopped).toHaveBeenCalledExactlyOnceWith(expect.anything(), { runId: run.row().id, userId: USER, name: 'Manga to anime', why: expect.stringContaining('Top up'), waitingAt: 'drawing-1-0-0' });
    await run.drive();
    expect(notifyStudioRunStopped).toHaveBeenCalledTimes(1);
    vi.mocked(notifyStudioRunStopped).mockClear();
    // Before its first picture too.
    const first = await open();
    first.start.mockRejectedValue(new GenerationServiceError('Not enough credits.', 402, 'insufficient_credits'));
    await first.drive();
    expect(first.row().status).toBe('needs_credits');
    expect(first.row().drawings ?? null).toBeNull();
    expect(notifyStudioRunStopped).toHaveBeenCalledTimes(1);
    // Pressing Continue with no more credits than before is no other wait.
    for (let press = 0; press < 3; press += 1) {
      Object.assign(first.row(), { status: first.row().resume_status, resume_status: null });
      await first.drive();
      expect(first.row().status).toBe('needs_credits');
    }
    expect(new Set(vi.mocked(notifyStudioRunStopped).mock.calls.map(([, { waitingAt }]) => waitingAt))).toEqual(new Set(['drawing-0-0-0']));
    // A picture that was lost and is asked for again is one wait, and the picture after it another.
    vi.mocked(notifyStudioRunStopped).mockClear();
    const lost = await open();
    const works = lost.start.getMockImplementation()!;
    const short = new GenerationServiceError('Not enough credits.', 402, 'insufficient_credits');
    const toppedUp = () => { Object.assign(lost.row(), { status: lost.row().resume_status, resume_status: null }); lost.start.mockImplementation(works); };
    await lost.drive();
    lost.start.mockRejectedValue(short);
    await lost.lose('video-1');
    expect(lost.row().status).toBe('needs_credits');
    toppedUp();
    await lost.drive();
    lost.start.mockRejectedValue(short);
    await lost.drive('video-2', drew('sheet'));
    expect(lost.row().status).toBe('needs_credits');
    expect(new Set(vi.mocked(notifyStudioRunStopped).mock.calls.map(([, { waitingAt }]) => waitingAt)).size).toBe(2);
  });

  it('has a technique called out as it is lettered', async () => {
    const run = await open();
    expect((await run.toFilm()).prompt).toContain('"Rain Cutter!"');
  });

  it('is read once and then written by somebody who sees the pages and every filmed panel', async () => {
    const run = await open();
    await run.drive();
    const pages = [1, 2].map((n) => `${page(n).storagePath}?signed`);
    // Each filmed panel is looked at alone twice, one panel to an ask, before the script is written.
    const looks = models.asks.filter(({ system }) => system.includes('gStriker'));
    expect(looks.map(({ imageUrls }) => imageUrls?.length)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(models.asks.filter(({ system }) => !system.includes('gStriker') && !isArms(system) && !isCount(system)).map(({ by, imageUrls }) => [by, imageUrls?.length])).toEqual([[MANGA_WHO_IS_WHO, 2], [MANGA_READER, 2], [MANGA_DIRECTOR, 5]]);
    expect(models.asks.findLast(({ by, system }) => by === MANGA_DIRECTOR && !system.includes('gStriker'))?.imageUrls?.slice(0, 2)).toEqual(pages);
    expect(run.row().updates?.map(({ text }) => text)).toContain('Writing how each panel moves.');
  });

  it('is told whose a balloon without a tail is, so that a fighter\'s call is not an unseen voice\'s', async () => {
    const run = await open();
    await run.drive();
    expect(reader()!.system).toContain('A balloon without a tail belongs to somebody in its panel');
  });

  it('asks again for the script alone when only that fails', async () => {
    models.scriptDown = true;
    const run = await open();
    // What the looks at the panels saw is kept: they are not asked again.
    expect(await run.drive()).toMatchObject({ status: 'writing', write_try: 1, scene: { unfinished: true, opening: 'pictures', fights: { length: 3 } } });
    models.scriptDown = false;
    expect(await run.drive()).toMatchObject({ status: 'drawing' });
    expect(models.asks.filter(({ by, system }) => by === MANGA_READER && !system.includes('gStriker'))).toHaveLength(1);
    expect(models.asks.filter(({ system }) => system.includes('gStriker'))).toHaveLength(6);
    expect(markAiUsageSucceeded).toHaveBeenCalledTimes(1);
  });

  it('films the same panels again after every refusal, with the same sheet and place, and then ends without a film of anything else', async () => {
    const run = await open();
    await run.toFilm();
    for (const id of ['video-3', 'video-4', 'video-5']) await run.drive(id, judged());
    const films = run.films();
    expect(films).toHaveLength(4);
    // Once as it was, then twice in other words.
    expect(films[1].prompt).toBe(films[0].prompt);
    expect(films[2].prompt.match(/Told again\./g)).toHaveLength(3);
    const panels = (prompt: string) => prompt.match(/^[\d.]+-[\d.]+s\. BEAT \d, @page_\d, [^.]+\./gm);
    expect(panels(films[0].prompt)).toHaveLength(3);
    for (const film of films) {
      expect(panels(film.prompt)).toEqual(panels(films[0].prompt));
      expect(film.prompt).toContain('"Rain Cutter!"');
      expect(film.inputs).toEqual(films[0].inputs);
    }
    // The pictures are drawn once; neither the pages, their panels nor the script's writer are asked again.
    expect(run.sent().filter(({ kind }) => kind === 'image')).toHaveLength(2);
    expect(models.asks.filter(({ by }) => by !== 'everyday')).toHaveLength(3 + 2 + 6 + 3);
    await run.drive('video-6', judged());
    expect(await run.view()).toMatchObject({ status: 'failed', changeNote: null });
    expect(run.films()).toHaveLength(4);
  });

  it('looks at each fight panel alone, twice and a third time where the two differ, and tells the script\'s writer what was seen', async () => {
    const GIANT = { sourceNames: ['Goro'], screenName: 'THE BRIDGE GIANT', look: 'A huge man in grey.', known: true, age: 'adult', realPerson: false };
    models.reading = JSON.stringify({
      ...READING,
      cast: [...READING.cast, GIANT],
      panels: READING.panels.map((panel, index) => ({ ...panel, who: index === 1 ? ['THE RAIN SWORDSWOMAN'] : ['THE RAIN SWORDSWOMAN', 'THE BRIDGE GIANT'] })),
    });
    const look = (striker: string, target: string, fMoment: string, eResult = 'lands') => ({
      aLimbs: [], bNearest: '', cBalloons: '', cSound: '', dReadings: '', eResult, fMoment, gStriker: striker, hTarget: target,
    });
    models.fights = {
      // Moment 1: both see her kick the giant. Moment 2, her alone: nothing happens. Moment 3: they differ, and a third look settles it.
      // In the order they are asked: moments 1, 2 and 3, and then the third look at moment 3.
      [MANGA_PANEL_LOOKER]: [
        look('THE RAIN SWORDSWOMAN', 'THE BRIDGE GIANT', 'She kicks the giant in the chest.'),
        look('', '', 'She calls out under her hat.', 'no strike'),
        look('THE BRIDGE GIANT', 'THE RAIN SWORDSWOMAN', 'The giant swings at her.', 'misses'),
      ],
      [MANGA_BLOW_LOOKER]: [
        look('THE RAIN SWORDSWOMAN', 'THE BRIDGE GIANT', 'She kicks the giant in the chest.'),
        look('', '', 'She calls out under her hat.', 'no strike'),
        look('THE RAIN SWORDSWOMAN', 'THE BRIDGE GIANT', 'Her slash catches the giant across the arm.'),
        look('the rain swordswoman', 'the bridge giant', 'Her slash catches the giant across the arm.'),
      ],
    };
    const run = await open();
    await run.drive();
    const looks = models.asks.filter(({ system }) => system.includes('gStriker'));
    // Moment 2 has one person in it and is looked at too: both see nothing happen in it.
    expect(looks.map(({ by }) => by).sort()).toEqual([MANGA_BLOW_LOOKER, MANGA_BLOW_LOOKER, MANGA_BLOW_LOOKER, MANGA_BLOW_LOOKER, MANGA_PANEL_LOOKER, MANGA_PANEL_LOOKER, MANGA_PANEL_LOOKER].sort());
    expect(looks.every(({ imageUrls }) => imageUrls?.length === 1)).toBe(true);
    expect(run.row().scene).toMatchObject({ fights: [{ moment: 0, agree: 2, of: 2 }, { moment: 1, agree: 2, of: 2, result: 'no strike' }, { moment: 2, agree: 2, of: 3, striker: 'THE RAIN SWORDSWOMAN' }] });
    // The blows' looker is the script's writer's model too: the script's ask is the one told the fights.
    const request = models.asks.findLast(({ by, system }) => by === MANGA_DIRECTOR && !system.includes('gStriker'))!.user;
    expect(request).toContain('Looked at alone by 2 others, who all saw: She kicks the giant in the chest. THE RAIN SWORDSWOMAN acts on THE BRIDGE GIANT, and it lands.');
    expect(request).toContain('Looked at alone by 3 others, 2 of whom saw: Her slash catches the giant across the arm.');
    expect(run.row().updates?.map(({ text }) => text)).toContain('Looking at each fight panel on its own.');
  });
});
