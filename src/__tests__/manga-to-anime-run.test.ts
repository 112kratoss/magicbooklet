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
/** The writing models: the reading's answer, a rewrite's, and the brief's, told apart by what they are asked. */
const models = vi.hoisted(() => ({ reading: '' as string, asks: [] as Array<{ system: string; user: string; imageUrls?: string[] }> }));
vi.mock('@/lib/prompt-enhancer', async (original) => ({
  ...await original<typeof import('@/lib/prompt-enhancer')>(),
  callAdvancedPromptEnhancer: vi.fn(async (_writer: string, system: string, user: string, options: { imageUrls?: string[] }) => {
    models.asks.push({ system, user, imageUrls: options.imageUrls });
    return { enhancedPrompt: models.reading };
  }),
  callPromptEnhancer: vi.fn(async (system: string, user: string, options: { imageUrls?: string[] }) => {
    models.asks.push({ system, user, imageUrls: options.imageUrls });
    if (system.startsWith('You rewrite a short anime film')) return { enhancedPrompt: JSON.stringify({ moments: [{ moment: 'She leaps over the river.', spoken: [], sounds: [] }] }) };
    return { enhancedPrompt: 'THE RAIN SWORDSWOMAN leaps, and one slash of light opens the storm.' };
  }),
}));

import { refundAiUsageLedger } from '@/lib/ai-usage-ledger';
import { createAnimeStudioRun, driveAnimeStudioRun, quoteAnimeStudioRun, toAnimeStudioRunDto, type AnimeStudioRunRow } from '@/lib/anime-studio-run-service';
import { quoteGenerationModel } from '@/lib/generation-model-catalog';
import { describeProviderFailure } from '@/lib/provider-failure-messages';
import { MANGA_TO_ANIME_RECIPE } from '@/lib/studio-recipe-manga-to-anime';
import { MANGA_FRAME_DROPPED, MANGA_PAGE_REFUSALS } from '../../ugc-mobile/lib/manga-to-anime-policy/manga-to-anime-policy';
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
async function open(body: StudioRow, reading: Record<string, unknown> = READING) {
  models.asks = [];
  models.reading = JSON.stringify(reading);
  const db = fakeStudioDatabase();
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
  };
  await createAnimeStudioRun({
    client: db.client, userId: USER, surface: 'web', template: 'manga-to-anime',
    body: { idempotencyKey: '11111111-1111-4111-8111-111111111111', settings: { durationSeconds: 10, quality: '480p' }, ...body },
  }, { quote: async () => QUOTE, readBalance: async () => 1000 });
  const drive = async (id?: string, patch?: StudioRow) => {
    if (id) Object.assign(db.tables.generations.find((row) => row.id === id)!, patch);
    return await driveAnimeStudioRun({
      client: db.client, runId: db.tables.anime_studio_runs[0].id as string, lockedBy: 'pass', passEndsAt: Date.now() + 600_000, force: true,
    }, deps as never) as AnimeStudioRunRow;
  };
  const sent = () => deps.start.mock.calls.map(([{ body: { kind, inputs, prompt, settings } }]) => ({
    kind,
    prompt: prompt as string,
    shape: (settings as { aspectRatio?: string }).aspectRatio,
    inputs: (inputs as { slot: string; url: string }[]).map(({ slot, url }) => `${slot} ${url}`),
  }));
  const view = async () => await toAnimeStudioRunDto(db.client, db.tables.anime_studio_runs[0] as AnimeStudioRunRow, { signMedia: deps.signMedia });
  return { drive, sent, view };
}
const drew = { status: 'succeeded', output_url: 'https://x.supabase.co/frame.png' };
const filmed = { status: 'succeeded', output_url: 'https://x.supabase.co/clip.mp4' };
const refused = { status: 'failed', error_message: FLAGGED };

beforeEach(() => vi.clearAllMocks());

describe('a run of Manga to anime', () => {
  it('costs what Anime Studio does, with one page or four', async () => {
    for (const pictureCount of [1, 4]) {
      expect(await quoteAnimeStudioRun(
        { recipe: MANGA_TO_ANIME_RECIPE, settings: { durationSeconds: 10, quality: '480p' }, hasGivenFrame: false, pictureCount, platform: 'web' },
        { quote: (async (input: never) => quoteGenerationModel(input)) as never },
      )).toMatchObject({ writer: 2, frame: 10, video: 88, total: 100 });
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
    expect((await run.view()).stageLabel).toBe('Colouring the first panel');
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

  it('ends at once on pages it will not film, with its own words, and gives the writer back', async () => {
    const run = await open({ pictures: [page(1)] }, { ...READING, blockingProblem: 'sexual', panels: [] });
    await run.drive();
    expect(run.sent()).toEqual([]);
    expect(await run.view()).toMatchObject({ status: 'failed', failureMessage: MANGA_PAGE_REFUSALS['sexual-pages'] });
    expect(refundAiUsageLedger).toHaveBeenCalledTimes(1);
  });

  it('films from the story once the coloured panel is refused twice, and says so', async () => {
    const run = await open({ pictures: [page(1), page(2)] });
    await run.drive();
    await run.drive('image-1', refused);
    await run.drive('image-2', refused);
    expect(run.sent().map(({ kind, inputs }) => [kind, inputs.length])).toEqual([['image', 2], ['image', 2], ['video', 0]]);
    await run.drive('video-1', filmed);
    expect((await run.view()).changeNote).toContain(MANGA_FRAME_DROPPED);
  });
});
