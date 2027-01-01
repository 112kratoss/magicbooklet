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
vi.mock('@/lib/manga-panel-cuts', () => ({ cutMangaPanels: vi.fn(async (_pages: string[], cuts: unknown[]) => cuts.map(() => 'data:image/jpeg;base64,AAAA')) }));
/** The reader, the script's writer and the editor of a refused one, told apart by what they are asked. */
const models = vi.hoisted(() => ({
  reading: '', script: '', scriptDown: false,
  /** What is answered to who is on the pages. */
  who: '',
  /** What is answered to lines left in another language, by their number; nobody answers where there is none. */
  lines: null as null | string[],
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
    if (system.startsWith('You count the panels')) return { enhancedPrompt: JSON.stringify(Object.entries(models.counts).find(([name]) => options.imageUrls?.[0].includes(name))?.[1] ?? { aLayout: 'As it was read.', bPanels: [] }) };
    if (system.includes('asks you one thing: what is on the arms')) return { enhancedPrompt: JSON.stringify(models.arms.shift() ?? { aPictures: [], bSleevesEnd: 'not seen', cOnTheArms: 'nothing', dTop: 'A coat.' }) };
    if (system.includes('gStriker')) return { enhancedPrompt: JSON.stringify(models.fights[by]?.shift() ?? { eResult: 'no strike', fMoment: 'She stands in the rain.', gStriker: '', hTarget: '' }) };
    if (models.scriptDown) throw new Error('Kie API returned 503');
    return { enhancedPrompt: models.script };
  }),
  callPromptEnhancer: vi.fn(async (system: string, user: string, options: { imageUrls?: string[] }) => {
    models.asks.push({ by: 'everyday', system, user, imageUrls: options.imageUrls });
    if (models.lines && system.includes('lines of a short animated film')) return { enhancedPrompt: JSON.stringify({ lines: models.lines.map((bSpoken, index) => ({ aLine: index + 1, bSpoken })) }) };
    if (!system.startsWith('A video service turned down')) throw new Error('Kie API returned 503');
    const { cShots } = JSON.parse(user) as { cShots: Array<{ bMotion: string }> };
    return { enhancedPrompt: JSON.stringify({ bAbout: '', bCast: [], cShots: cShots.map(({ bMotion }) => ({ bMotion: `${bMotion} Told again.` })) }) };
  }),
}));

import { markAiUsageSucceeded } from '@/lib/ai-usage-ledger';
import { createAnimeStudioRun, driveAnimeStudioRun, quoteAnimeStudioRun, toAnimeStudioRunDto, type AnimeStudioRunRow } from '@/lib/anime-studio-run-service';
import { quoteGenerationModel } from '@/lib/generation-model-catalog';
import { GENERATION_PROMPT_BLOCKED_MESSAGE } from '@/lib/generation-public-failure';
import { GenerationServiceError } from '@/lib/generation-service-core';
import { MANGA_BLOW_LOOKER, MANGA_DIRECTOR, MANGA_PANEL_COUNTER, MANGA_PANEL_LOOKER, MANGA_READER, MANGA_WHO_IS_WHO } from '@/lib/manga-to-anime-writer';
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
  const forget = (id: string) => db.tables.generations.splice(db.tables.generations.findIndex((generation) => generation.id === id), 1);
  const keys = () => deps.start.mock.calls.map(([{ body: { idempotencyKey } }]) => idempotencyKey as string);
  return { drive, sent, films, toFilm, forget, keys, start: deps.start, deps, row, view: async () => await toAnimeStudioRunDto(db.client, row(), { signMedia: deps.signMedia }) };
}
const drew = (name: string) => ({ status: 'succeeded', output_url: `https://x.supabase.co/${name}.png`, cost: 12, model: 'nano-banana-2' });
const blocked = () => new GenerationServiceError(GENERATION_PROMPT_BLOCKED_MESSAGE, 422, 'prompt_blocked');
const pagesSent = [1, 2].map((n) => ({ slot: 'imageReferences', kind: 'image', ...page(n), handle: `@page_${n}`, label: `Page ${n}` }));
const judged = () => ({ status: 'failed', error_message: FLAGGED, created_at: '2026-12-27T10:00:00.000Z', completed_at: '2026-12-27T10:05:00.000Z' });

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(models, { reading: JSON.stringify(READING), script: JSON.stringify(SCRIPT), scriptDown: false, who: JSON.stringify({ aSeen: [], bPeople: [], cAtAGlance: 'Nobody known.' }), arms: [], counts: {}, fights: {}, lines: null, asks: [] });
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

  it('sends a picture the image service lost once more, and one our own check refused as it was sent too', async () => {
    const run = await open();
    await run.drive();
    await run.drive('video-1', { status: 'failed', error_message: 'The provider timed out.' });
    expect(run.sent()).toHaveLength(2);
    expect(run.row()).toMatchObject({ resends_used: 1, frame_generation_id: 'video-2' });
    expect(run.row().drawings ?? null).toBeNull();
    // Refused before it is made, twice: the film goes on without the place.
    run.start.mockRejectedValueOnce(blocked()).mockRejectedValueOnce(blocked());
    await run.drive('video-2', drew('sheet'));
    expect(run.row()).toMatchObject({ status: 'filming', drawings: [{ handle: '@sheet_1', generationId: 'video-2' }, { handle: '@place_1', generationId: null, refusals: 2 }] });
    expect(run.films()[0].prompt).toContain('Place for 0-10s, the river bridge: A wooden bridge over a grey river');
    // Every send is a try of its own, so no picture answers for another.
    expect(new Set(run.keys()).size).toBe(run.keys().length);
  });

  it('draws nothing in a run that was priced without pictures, and never more than the price holds', async () => {
    const before = await open();
    before.row().quote = { writer: 2, frame: 10, video: 100 };
    await before.drive();
    expect(before.sent().map(({ kind }) => kind)).toEqual(['video']);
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
    expect(await run.view()).toMatchObject({ status: 'failed', failureMessage: expect.stringContaining('A character sheet or a place was deleted before filming.') });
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

  it('films the pages as they were read when nobody could count them, or what was counted may not be filmed', async () => {
    const bad = { aLayout: 'One.', bPanels: [{ aBox: box(0, 0, 200, 1000), bSeen: 'She stands nude in the rain.', cWho: [], dLines: [], eLeaveOut: false }, { aBox: box(210, 0, 1000, 1000), bSeen: 'She leaps.', cWho: [], dLines: [], eLeaveOut: false }] };
    for (const counts of [{ 'page-2.png': { aLayout: '' } }, { 'page-2.png': bad }] as Array<typeof models.counts>) {
      models.counts = counts;
      const run = await open();
      await run.toFilm();
      expect(run.row().scene).toMatchObject({ counted: { panels: 0, lines: 0 }, moments: { length: 3 } });
    }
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
