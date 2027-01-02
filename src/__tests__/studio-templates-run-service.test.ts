import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const ledger = vi.hoisted(() => {
  class AiUsageLedgerError extends Error {
    constructor(message: string, readonly status: number, readonly code: string) {
      super(message);
    }
  }
  return {
    AiUsageLedgerError,
    startAiUsageLedger: vi.fn(),
    markAiUsageSucceeded: vi.fn(async () => ({ status: 'succeeded' })),
    refundAiUsageLedger: vi.fn(async () => ({ status: 'refunded' })),
    readCreditBalance: vi.fn(async () => 1000),
  };
});
vi.mock('@/lib/ai-usage-ledger', () => ledger);
vi.mock('@/lib/unified-generation-start-service', () => ({ startUnifiedGenerationForRoute: vi.fn() }));
vi.mock('@/lib/generation-model-catalog-store', () => ({ quotePublishedGenerationModel: vi.fn() }));
vi.mock('@/lib/server-helpers', () => ({ resolveOwnedStoredMediaUrl: vi.fn(async (_c: unknown, url: string) => `${url}?signed`) }));

// Two templates beside Anime Studio's: one draws its frame from the person's picture, one films
// their first picture as it is. No real template is named, so none can change what is held here.
const recipes = vi.hoisted(() => ({ drawn: {} as StudioRecipe, direct: {} as StudioRecipe, list: [] as StudioRecipe[] }));
vi.mock('@/lib/studio-recipes', async (original) => {
  const { STUDIO_RECIPES } = await original<typeof import('@/lib/studio-recipes')>();
  recipes.drawn = {
    id: 'test-drawn', name: 'Drawn Test',
    takes: { idea: 'optional', frames: false, pictures: { min: 0, max: 2 } },
    frame: { modelId: 'gpt-image-2', resolution: '2K' },
    filmsWithoutRefusedFrame: true,
    film: { modelId: 'kling-4.5-preview' },
    aspectRatios: ['9:16', '1:1'],
    write: vi.fn(),
    words: {
      nothingGiven: 'Type a name or add a picture.',
      stages: { writing: 'Reading the picture' },
      frameDropped: 'filmed it from words alone',
      failures: { refused: 'Nothing we wrote was allowed.' },
      pictureRefusals: { 'no-character': 'There is nobody in this picture.' },
    },
  };
  recipes.direct = {
    ...recipes.drawn,
    id: 'test-direct', name: 'Direct Test',
    takes: { idea: 'optional', frames: false, pictures: { min: 1, max: 4 } },
    frame: null,
    write: vi.fn(),
    words: { nothingGiven: 'Add a page.' },
  };
  recipes.list = [...STUDIO_RECIPES, recipes.drawn, recipes.direct];
  return {
    STUDIO_RECIPES: recipes.list,
    findStudioRecipe: (id: string) => recipes.list.find((recipe) => recipe.id === id) ?? null,
    studioTemplateIds: () => recipes.list.map((recipe) => recipe.id),
  };
});

import {
  animeStudioStartKey,
  createAnimeStudioRun,
  driveAnimeStudioRun,
  hasDueAnimeStudioRuns,
  processAnimeStudioRuns,
  quoteAnimeStudioRun,
  readAnimeStudioRun,
  resumeAnimeStudioRun,
  toAnimeStudioRunDto,
  type AnimeStudioQuote,
  type AnimeStudioRunRow,
} from '@/lib/anime-studio-run-service';
import type { AnimeStudioScene } from '@/lib/anime-studio-writer';
import { quoteGenerationModel } from '@/lib/generation-model-catalog';
import { GENERATION_PICTURE_UNCHECKED_MESSAGE, GENERATION_PROMPT_BLOCKED_MESSAGE } from '@/lib/generation-public-failure';
import { GenerationServiceError } from '@/lib/generation-service-core';
import { describeProviderFailure } from '@/lib/provider-failure-messages';
import { StudioPicturesRefusedError, type StudioRecipe } from '@/lib/studio-recipe';
import { ANIME_STUDIO_FAILURE_WORDS, REFUSED_UNEDITED_WORDS } from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';
import mobileApiContract from '../../contracts/mobile-api-v1.json';
import { fakeStudioDatabase, type StudioRow } from './studio-run-test-support';

const USER = '00000000-0000-4000-8000-0000000000aa';
const KEY = '11111111-1111-4111-8111-111111111111';
const QUOTE: AnimeStudioQuote = { writer: 2, frame: 10, video: 88, total: 100, catalogRevision: 'rev-1' };
const uploaded = (name: string, owner = USER) => (
  { url: `https://x.supabase.co/storage/v1/object/sign/uploads/${owner}/${name}?token=t`, storagePath: `uploads/${owner}/${name}` }
);
const PICTURE = uploaded('one.png');
const SECOND = uploaded('two.png');
const REFUSAL = describeProviderFailure('The input or output was flagged as sensitive.');
const REAL_PERSON = describeProviderFailure('The input image may contain real person.');

const SCENE: AnimeStudioScene = {
  title: 'THE BALD HERO on the block',
  cast: [{ sourceNames: ['One Punch Man'], screenName: 'THE BALD HERO', look: 'Bald, yellow suit.', realPerson: false }],
  sourceWorks: [],
  scene: 'THE BALD HERO stands on a busy street.',
  drawsFrame: true,
  framePrompt: 'THE BALD HERO on a busy street, as in the picture.',
  brief: 'SCENE: a street. SHOT 1: ...',
};

type Database = ReturnType<typeof fakeStudioDatabase>;

function create(db: Database, template: string | undefined, body: StudioRow = {}, quote = vi.fn(async () => QUOTE)) {
  return createAnimeStudioRun({
    client: db.client, userId: USER, surface: 'web', ...(template ? { template } : {}),
    body: { idempotencyKey: KEY, settings: { durationSeconds: 10, quality: '480p' }, ...body },
  }, { quote, readBalance: async () => 1000 });
}

async function refusal(promise: Promise<unknown>) {
  const error = await promise.then(() => null, (reason: { status: number; code: string; message: string }) => reason);
  return error && { status: error.status, body: { code: error.code, error: error.message } };
}

/** A pass's stand-ins. The writer is the recipe's own, so what each test sets on it is what runs. */
function passDeps(db: Database) {
  let clock = Date.now();
  let films = 0;
  let frames = 0;
  return {
    now: () => (clock += 1000),
    start: vi.fn(async ({ body }: { body: StudioRow }) => {
      const id = body.kind === 'image' ? `frame-${frames += 1}` : `film-${films += 1}`;
      db.tables.generations.push({ id, status: 'processing', output_url: null, error_message: null, cost: null });
      return { success: true, generationId: id };
    }),
    signMedia: vi.fn(async (_client: unknown, url: string): Promise<string | null> => `${url}?signed`),
    quote: vi.fn(async () => QUOTE),
  };
}

type Deps = ReturnType<typeof passDeps>;

async function drive(db: Database, deps: Deps): Promise<AnimeStudioRunRow> {
  const runId = db.tables.anime_studio_runs[0].id as string;
  const row = await driveAnimeStudioRun({ client: db.client, runId, lockedBy: 'test-pass', passEndsAt: Date.now() + 10 * 60_000, force: true }, deps as never);
  return row!;
}

const settle = (db: Database, id: string, patch: StudioRow) => Object.assign(db.tables.generations.find((row) => row.id === id)!, patch);
const bodyOf = (deps: Deps, call: number) => deps.start.mock.calls[call][0].body;
const view = (db: Database, row: AnimeStudioRunRow) => toAnimeStudioRunDto(db.client, row, { signMedia: async (_client, url) => `${url}?signed` });

beforeEach(() => {
  vi.clearAllMocks();
  ledger.startAiUsageLedger.mockResolvedValue({ eventId: 'event-1', cost: 2, userId: USER, remainingCredits: 998 });
  vi.mocked(recipes.drawn.write).mockReset().mockResolvedValue(SCENE);
  vi.mocked(recipes.direct.write).mockReset().mockResolvedValue({ ...SCENE, drawsFrame: false, framePrompt: '' });
});

describe('starting a run of another template', () => {
  it('stores the template, the pictures in order, and an idea only when there is one', async () => {
    const db = fakeStudioDatabase();
    const quote = vi.fn(async () => QUOTE);
    const { run } = await create(db, 'test-drawn', { pictures: [PICTURE, SECOND] }, quote);
    expect(run).toMatchObject({ template: 'test-drawn', idea: '', given_pictures: [PICTURE, SECOND], given_frame: null, idea_refused: false });
    expect(quote).toHaveBeenCalledWith(expect.objectContaining({ recipe: recipes.drawn, pictureCount: 2, hasGivenFrame: false }));
    expect((await create(fakeStudioDatabase(), 'test-drawn', { idea: 'a hero' })).run).toMatchObject({ idea: 'a hero', given_pictures: null });
  });

  it('is Anime Studio when it names no template, with no pictures', async () => {
    const { run } = await create(fakeStudioDatabase(), undefined, { idea: 'a duel' });
    expect(run).toMatchObject({ template: 'anime-studio', idea: 'a duel', given_pictures: null });
  });

  // Review of PR 1239: the answer to the start was lost, and the template was switched off before the
  // person pressed Try again. Their scene is being made and paid for, so it is what they are answered.
  it('makes nothing new of a template switched off, and still answers a repeat with the run already made', async () => {
    const db = fakeStudioDatabase();
    const { run } = await create(db, 'test-drawn', { idea: 'a hero' });
    db.tables.studio_template_switches.push({ template: 'test-drawn', is_on: false });
    expect(await create(db, 'test-drawn', { idea: 'a hero' })).toMatchObject({ run: { id: run.id }, replay: true });

    const quote = vi.fn(async () => QUOTE);
    expect(await refusal(create(db, 'test-drawn', { idea: 'a hero', idempotencyKey: '22222222-2222-4222-8222-222222222222' }, quote)))
      .toEqual({ status: 503, body: { code: 'ANIME_STUDIO_DISABLED', error: 'Drawn Test is not available right now.' } });
    expect(quote).not.toHaveBeenCalled();
    expect(db.tables.anime_studio_runs).toHaveLength(1);
  });

  it('films the first picture as it is where the template draws no frame', async () => {
    const quote = vi.fn(async () => QUOTE);
    const { run } = await create(fakeStudioDatabase(), 'test-direct', { pictures: [PICTURE, SECOND] }, quote);
    expect(run).toMatchObject({ given_frame: PICTURE, given_pictures: [PICTURE, SECOND] });
    expect(quote).toHaveBeenCalledWith(expect.objectContaining({ hasGivenFrame: true }));
  });

  it('takes no start or end frame in a template without them', async () => {
    const { run } = await create(fakeStudioDatabase(), 'test-drawn', { idea: 'a hero', startFrame: PICTURE, endFrame: SECOND });
    expect(run).toMatchObject({ given_frame: null, given_end_frame: null });
  });

  it('refuses too little, too much and a template it does not make, before anything is made', async () => {
    const db = fakeStudioDatabase();
    const pinned = mobileApiContract.endpoints.startAnimeStudioRun.templateErrors;
    expect(await refusal(create(db, 'test-drawn', { idea: ' ' })))
      .toEqual({ status: 400, body: { code: 'IDEA_REQUIRED', error: 'Type a name or add a picture.' } });
    expect(await refusal(create(db, 'test-direct', { idea: 'words alone' })))
      .toEqual({ status: pinned.pictureRequired.status, body: { code: pinned.pictureRequired.body.code, error: 'Add a page.' } });
    expect(await refusal(create(db, 'test-direct', { pictures: Array(5).fill(PICTURE) }))).toEqual(pinned.tooManyPictures);
    expect(await refusal(create(db, 'anime-studio', { idea: 'a duel', pictures: [PICTURE] })))
      .toMatchObject({ body: { code: 'TOO_MANY_PICTURES', error: 'Anime Studio takes no pictures.' } });
    expect(await refusal(create(db, 'nobody-makes-this', { idea: 'x' }))).toEqual(pinned.unknownTemplate);
    expect(db.tables.anime_studio_runs).toHaveLength(0);
  });

  it('refuses a picture that is not one file of the person\'s own, rather than going on without it', async () => {
    const db = fakeStudioDatabase();
    const { pictureUnreadable } = mobileApiContract.endpoints.startAnimeStudioRun.templateErrors;
    const unusable = [
      null, 'uploads', {}, { url: '' },
      // The start takes no outside address, and nobody else's file.
      { url: 'https://example.com/a.png' },
      uploaded('theirs.png', '00000000-0000-4000-8000-0000000000bb'),
      // The writer would judge one of these while the model drew from the other.
      { url: PICTURE.url, storagePath: SECOND.storagePath },
    ];
    for (const picture of unusable) {
      expect(await refusal(create(db, 'test-direct', { pictures: [PICTURE, picture] })), JSON.stringify(picture)).toEqual(pictureUnreadable);
    }
    expect(db.tables.anime_studio_runs).toHaveLength(0);
    // Named one way or both, it is the same file.
    for (const picture of [{ url: PICTURE.url }, { storagePath: PICTURE.storagePath }, PICTURE]) {
      expect((await create(fakeStudioDatabase(), 'test-drawn', { pictures: [picture] })).run.given_pictures).toHaveLength(1);
    }
  });

  it('answers a repeated key with its run even where this build no longer makes the template', async () => {
    const db = fakeStudioDatabase();
    const first = await create(db, 'test-drawn', { idea: 'a hero' });
    expect(await create(db, 'nobody-makes-this', { idea: 'x' })).toMatchObject({ replay: true, run: { id: first.run.id } });
  });
});

describe('the price of another template', () => {
  const settings = { durationSeconds: 10, quality: '480p' } as const;
  const catalog = vi.fn(async (input: never) => quoteGenerationModel(input));
  const quote = (input: Partial<Parameters<typeof quoteAnimeStudioRun>[0]>) => (
    quoteAnimeStudioRun({ settings, hasGivenFrame: false, platform: 'web', ...input }, { quote: catalog as never })
  );

  it('counts the pictures the frame is drawn from, in the shape the run is made in', async () => {
    expect(await quote({ recipe: recipes.drawn, pictureCount: 2, aspectRatio: '9:16' })).toMatchObject({ writer: 2, frame: 10, video: 118, total: 130 });
    expect(catalog.mock.calls.map(([input]) => input)).toEqual([
      expect.objectContaining({ kind: 'video', settings: { aspectRatio: '9:16', resolution: 'preview', duration: 10 } }),
      expect.objectContaining({ kind: 'image', settings: { aspectRatio: '9:16', resolution: '2K' }, inputCounts: { images: 2 } }),
    ]);
  });

  it('is the dearest of its shapes while the writer has yet to pick one', async () => {
    catalog.mockImplementation(async (input: never) => {
      const { kind, settings: { aspectRatio } } = input as { kind: string; settings: { aspectRatio: string } };
      const cost = kind === 'video' ? { '9:16': 88, '1:1': 95 } : { '9:16': 12, '1:1': 10 };
      return { costCredits: cost[aspectRatio as '9:16'], catalogRevision: 'rev-1' } as never;
    });
    expect(await quote({ recipe: recipes.drawn })).toMatchObject({ frame: 12, video: 95, total: 109 });
    expect(await quote({ recipe: recipes.drawn, aspectRatio: '1:1' })).toMatchObject({ frame: 10, video: 95, total: 107 });
    catalog.mockImplementation(async (input: never) => quoteGenerationModel(input));
  });

  it('asks for no frame where the template draws none', async () => {
    expect(await quote({ recipe: recipes.direct, pictureCount: 1 })).toMatchObject({ frame: 0, total: 120 });
  });
});

describe('making a run of another template', () => {
  it('shows its writer the pictures, draws from them, and films in the shape the scene names', async () => {
    const db = fakeStudioDatabase();
    await create(db, 'test-drawn', { pictures: [PICTURE, SECOND] });
    vi.mocked(recipes.drawn.write).mockResolvedValue({ ...SCENE, aspectRatio: '1:1' });
    const deps = passDeps(db);

    let row = await drive(db, deps);
    expect(recipes.drawn.write).toHaveBeenCalledWith(expect.objectContaining({
      idea: '', givenFrameUrl: null, pictureUrls: [`${PICTURE.storagePath}?signed`, `${SECOND.storagePath}?signed`], rewrite: null,
    }));
    // Each is signed as the run's owner's, which is what keeps another person's file unread.
    expect(deps.signMedia.mock.calls).toEqual([[db.client, PICTURE.storagePath, USER], [db.client, SECOND.storagePath, USER]]);
    expect(ledger.startAiUsageLedger).toHaveBeenCalledWith(db.client, expect.objectContaining({ inputPrompt: '', cost: 2 }));
    expect(bodyOf(deps, 0)).toMatchObject({
      kind: 'image', prompt: SCENE.framePrompt, settings: { aspectRatio: '1:1', resolution: '2K' },
      inputs: [{ slot: 'imageReferences', kind: 'image', ...PICTURE }, { slot: 'imageReferences', kind: 'image', ...SECOND }],
    });
    // The price is read again for what is about to be made.
    expect(deps.quote).toHaveBeenLastCalledWith(expect.objectContaining({ recipe: recipes.drawn, pictureCount: 2, aspectRatio: '1:1' }));

    settle(db, 'frame-1', { status: 'succeeded', output_url: 'https://x/frame.png' });
    row = await drive(db, deps);
    expect(bodyOf(deps, 1)).toMatchObject({
      kind: 'video', settings: { aspectRatio: '1:1', resolution: 'preview', duration: 10 },
      inputs: [{ slot: 'startFrame', url: 'https://x/frame.png', sourceGenerationId: 'frame-1' }],
    });
    expect(await view(db, row)).toMatchObject({
      template: 'test-drawn', aspectRatio: '1:1', pictures: [{ url: `${PICTURE.storagePath}?signed` }, { url: `${SECOND.storagePath}?signed` }],
    });
  });

  it('keeps the usual shape when a scene names one the template does not make', async () => {
    const db = fakeStudioDatabase();
    await create(db, 'test-drawn', { idea: 'a hero' });
    vi.mocked(recipes.drawn.write).mockResolvedValue({ ...SCENE, aspectRatio: '21:9' });
    const deps = passDeps(db);
    const row = await drive(db, deps);
    expect(bodyOf(deps, 0)).toMatchObject({ settings: { aspectRatio: '9:16' }, inputs: [] });
    expect((await view(db, row)).aspectRatio).toBe('9:16');
  });

  it('films the person\'s picture at once where the template draws no frame, whatever the writer says', async () => {
    const db = fakeStudioDatabase();
    await create(db, 'test-direct', { pictures: [PICTURE, SECOND] });
    vi.mocked(recipes.direct.write).mockResolvedValue(SCENE);
    const deps = passDeps(db);
    const row = await drive(db, deps);
    expect(deps.start).toHaveBeenCalledTimes(1);
    expect(bodyOf(deps, 0)).toMatchObject({ kind: 'video', inputs: [{ slot: 'startFrame', ...PICTURE }] });
    expect(row).toMatchObject({ status: 'filming', draws_frame: false });
  });

  it('hands a rewrite the whole of what the writer answered', async () => {
    const db = fakeStudioDatabase();
    await create(db, 'test-direct', { pictures: [PICTURE] });
    vi.mocked(recipes.direct.write).mockResolvedValue({ ...SCENE, drawsFrame: false, pagesRead: ['one'] } as AnimeStudioScene);
    const deps = passDeps(db);
    await drive(db, deps);
    settle(db, 'film-1', { status: 'failed', error_message: REFUSAL });
    await drive(db, deps);
    expect(vi.mocked(recipes.direct.write).mock.calls[1][0]).toMatchObject({
      pictureUrls: [`${PICTURE.storagePath}?signed`], rewrite: { level: 1, previous: { pagesRead: ['one'] } },
    });
  });

  it('ends at once, uncharged, when the writer turns the pictures down, and says why', async () => {
    const db = fakeStudioDatabase();
    await create(db, 'test-drawn', { pictures: [PICTURE] });
    vi.mocked(recipes.drawn.write).mockRejectedValue(new StudioPicturesRefusedError('no-character'));
    const deps = passDeps(db);
    const row = await drive(db, deps);
    expect(row).toMatchObject({ status: 'failed', failure_reason: 'input:no-character' });
    expect(recipes.drawn.write).toHaveBeenCalledTimes(1);
    expect(ledger.refundAiUsageLedger).toHaveBeenCalledTimes(1);
    expect(ledger.markAiUsageSucceeded).not.toHaveBeenCalled();
    expect(deps.start).not.toHaveBeenCalled();
    expect((await view(db, row)).failureMessage).toBe('There is nobody in this picture.');
  });

  it('waits for a picture it cannot read, and refunds the writer when it never can', async () => {
    const db = fakeStudioDatabase();
    await create(db, 'test-drawn', { pictures: [PICTURE] });
    const deps = passDeps(db);
    deps.signMedia.mockResolvedValue(null);
    expect(await drive(db, deps)).toMatchObject({ status: 'writing', write_try: 1 });
    await drive(db, deps);
    expect(await drive(db, deps)).toMatchObject({ status: 'failed', failure_reason: 'writer' });
    expect(recipes.drawn.write).not.toHaveBeenCalled();
    expect(ledger.refundAiUsageLedger).toHaveBeenCalledTimes(1);
  });

  it('films from words alone once the frame has been refused twice, where the template says so', async () => {
    const db = fakeStudioDatabase();
    await create(db, 'test-drawn', { pictures: [PICTURE] });
    vi.mocked(recipes.drawn.write).mockImplementation(async ({ rewrite }) => (
      rewrite?.filmWithoutFrame ? { ...SCENE, drawsFrame: false, filmWithoutFrame: true } : SCENE
    ));
    const deps = passDeps(db);
    await drive(db, deps);
    settle(db, 'frame-1', { status: 'failed', error_message: REFUSAL });
    let row = await drive(db, deps);
    expect(row).toMatchObject({ status: 'drawing', rewrites_used: 1, frame_generation_id: 'frame-2' });
    settle(db, 'frame-2', { status: 'failed', error_message: REFUSAL });
    row = await drive(db, deps);

    expect(deps.start.mock.calls.map(([{ body }]) => body.kind)).toEqual(['image', 'image', 'video']);
    expect(bodyOf(deps, 2).inputs).toEqual([]);
    expect(row).toMatchObject({ status: 'filming', rewrites_used: 2, changes: { frameDropped: true } });
    settle(db, 'film-1', { status: 'succeeded', output_url: 'https://x/film.mp4' });
    row = await drive(db, deps);
    expect(await view(db, row)).toMatchObject({
      status: 'succeeded', frame: { generationId: 'frame-2', url: null },
      changeNote: 'We filmed it from words alone.',
    });
  });

  it('shows a film made from words alone all of its pictures or none, never some in others\' places', async () => {
    const db = fakeStudioDatabase();
    await create(db, 'test-direct', { pictures: [PICTURE, SECOND] });
    const deps = passDeps(db);
    await drive(db, deps);
    for (const film of ['film-1', 'film-2']) {
      settle(db, film, { status: 'failed', error_message: REFUSAL });
      deps.signMedia.mockImplementation(async (_client, url) => (film === 'film-2' && url === PICTURE.storagePath ? null : `${url}?signed`));
      await drive(db, deps);
    }
    const shown = vi.mocked(recipes.direct.write).mock.calls.map(([{ pictureUrls, rewrite }]) => [pictureUrls?.length, Boolean(rewrite?.filmWithoutFrame)]);
    expect(shown).toEqual([[2, false], [2, false], [0, true]]);
  });

  /** What is sent to the models when `refusedStep` is refused, as often as given: each start's kind and pictures. */
  const sentAfterRefusal = async (template: 'test-drawn' | 'test-direct', scene: Partial<AnimeStudioScene>, refusedStep: 'frame' | 'film', refusal: string, times = 1, rewritten = scene) => {
    const db = fakeStudioDatabase();
    await create(db, template, { pictures: [PICTURE] });
    vi.mocked(template === 'test-direct' ? recipes.direct.write : recipes.drawn.write)
      .mockResolvedValue({ ...SCENE, ...rewritten }).mockResolvedValueOnce({ ...SCENE, ...scene });
    const deps = passDeps(db);
    let run = await drive(db, deps);
    if (template === 'test-drawn' && refusedStep === 'film') {
      settle(db, 'frame-1', { status: 'succeeded', output_url: 'https://x/frame.png' });
      run = await drive(db, deps);
    }
    for (let time = 1; time <= times; time += 1) {
      settle(db, `${refusedStep}-${time}`, { status: 'failed', error_message: refusal });
      run = await drive(db, deps);
    }
    const sent = deps.start.mock.calls.map(([{ body }]) => `${body.kind} ${(body.inputs as unknown[]).length}`);
    return { sent, status: run.status, reason: run.failure_reason };
  };

  // As each model words it: only Seedance names a person, and neither of the two here is Seedance.
  const REFUSALS = [
    REFUSAL,
    describeProviderFailure('Your request may violate OpenAI\'s content policies.'),
    REAL_PERSON,
  ];

  it.each(REFUSALS)('sends a photo of a real person to each model once: %s', async (refusal) => {
    const ended = { status: 'failed', reason: 'refused' };
    expect(await sentAfterRefusal('test-drawn', { photographed: true }, 'frame', refusal)).toEqual({ sent: ['image 1'], ...ended });
    expect(await sentAfterRefusal('test-drawn', { photographed: true }, 'film', refusal)).toEqual({ sent: ['image 1', 'video 1'], ...ended });
    expect(await sentAfterRefusal('test-direct', { photographed: true }, 'film', refusal)).toEqual({ sent: ['video 1'], ...ended });
  });

  it('writes such a scene again once after our own check, which sent nothing, and never films it without the person', async () => {
    for (const [step, sent] of [['frame', ['image 1', 'image 1']], ['film', ['image 1', 'video 1', 'video 1']]] as const) {
      expect((await sentAfterRefusal('test-drawn', { photographed: true }, step, GENERATION_PROMPT_BLOCKED_MESSAGE)).sent).toEqual(sent);
      expect(await sentAfterRefusal('test-drawn', { photographed: true }, step, GENERATION_PROMPT_BLOCKED_MESSAGE, 2)).toEqual({ sent, status: 'failed', reason: 'refused' });
    }
  });

  // In the Hood looks at the picture once. A template may look again on a rewrite (`read`).
  it('ends when a rewrite sees somebody real in what a model refused, or no longer shows whom it began with', async () => {
    const ended = { status: 'failed', reason: 'refused' };
    const photo = { photographed: true };
    const after = (first: Partial<AnimeStudioScene>, second: Partial<AnimeStudioScene>, step: 'frame' | 'film', refusal: string) => (
      sentAfterRefusal('test-drawn', first, step, refusal, 1, second)
    );
    expect(await after({}, photo, 'frame', REFUSAL)).toEqual({ sent: ['image 1'], ...ended });
    expect(await after({}, photo, 'film', REFUSAL)).toEqual({ sent: ['image 1', 'video 1'], ...ended });
    for (const left of [{}, { photographed: true, withoutPictures: true }]) {
      expect(await after(photo, left, 'frame', GENERATION_PROMPT_BLOCKED_MESSAGE)).toEqual({ sent: ['image 1'], ...ended });
    }
    // Our own check stopped the first one, so no model has had the photo yet.
    expect((await after({}, photo, 'frame', GENERATION_PROMPT_BLOCKED_MESSAGE)).sent).toEqual(['image 1', 'image 1']);
  });

  it('writes again after a refusal of anything that is not a photo of a person', async () => {
    expect((await sentAfterRefusal('test-drawn', {}, 'film', REFUSAL)).sent).toEqual(['image 1', 'video 1', 'video 1']);
    // The photo was left out, so the frame was drawn from words.
    expect((await sentAfterRefusal('test-drawn', { photographed: true, withoutPictures: true }, 'film', REFUSAL)).sent).toEqual(['image 0', 'video 1', 'video 1']);
  });

  it('draws from none of the pictures once its scene leaves them out, and says somebody was replaced', async () => {
    const db = fakeStudioDatabase();
    await create(db, 'test-drawn', { pictures: [PICTURE] });
    vi.mocked(recipes.drawn.write).mockResolvedValue({ ...SCENE, cast: [{ ...SCENE.cast[0], sourceNames: [] }], photographed: true, withoutPictures: true });
    const deps = passDeps(db);
    await drive(db, deps);
    expect(bodyOf(deps, 0)).toMatchObject({ kind: 'image', inputs: [] });
    settle(db, 'frame-1', { status: 'succeeded', output_url: 'https://x/frame.png' });
    await drive(db, deps);
    settle(db, 'film-1', { status: 'succeeded', output_url: 'https://x/film.mp4' });
    expect((await view(db, await drive(db, deps))).changeNote).toBe('We turned real people into original characters.');
  });

  it('draws Anime Studio\'s frame a third time in the same place, as it always has', async () => {
    const db = fakeStudioDatabase();
    await create(db, undefined, { idea: 'a duel' });
    const write = vi.fn(async () => SCENE);
    const deps = passDeps(db);
    const pass = () => drive(db, { ...deps, write } as never);
    await pass();
    settle(db, 'frame-1', { status: 'failed', error_message: REFUSAL });
    await pass();
    settle(db, 'frame-2', { status: 'failed', error_message: REFUSAL });
    expect(await pass()).toMatchObject({ status: 'drawing', frame_generation_id: 'frame-3' });
    settle(db, 'frame-3', { status: 'failed', error_message: REFUSAL });
    expect(await pass()).toMatchObject({ status: 'failed', failure_reason: 'refused' });
  });
});

describe('the starts of an Anime Studio scene', () => {
  // A start is known by its key and a hash of all it holds. A scene caught between two sends of one
  // start by a release must send the same again, so each is held here whole, as it was sent before
  // the engine made other templates.
  const ideaOf = (body: StudioRow) => ({ idea: 'a duel', ...body });
  const from = async (body: StudioRow) => {
    const db = fakeStudioDatabase();
    const { run } = await create(db, undefined, ideaOf(body));
    const deps = passDeps(db);
    const pass = () => drive(db, { ...deps, write: vi.fn(async () => SCENE) } as never);
    return { db, deps, pass, key: (step: 'frame' | 'video') => animeStudioStartKey(run.id, step, 1) };
  };

  it('draw a frame from its prompt, and film from that frame', async () => {
    const { db, deps, pass, key } = await from({});
    await pass();
    settle(db, 'frame-1', { status: 'succeeded', output_url: 'https://x/frame.png' });
    await pass();
    expect(bodyOf(deps, 0)).toEqual({
      kind: 'image', modelId: 'gpt-image-2', catalogRevision: 'rev-1', prompt: SCENE.framePrompt,
      settings: { aspectRatio: '16:9', resolution: '2K' }, inputs: [], expectedCostCredits: 10, idempotencyKey: key('frame'),
    });
    expect(bodyOf(deps, 1)).toEqual({
      kind: 'video', modelId: 'kling-4.5-preview', catalogRevision: 'rev-1', prompt: SCENE.brief,
      settings: { aspectRatio: '16:9', resolution: 'preview', duration: 10 },
      inputs: [{ slot: 'startFrame', kind: 'image', url: 'https://x/frame.png', sourceGenerationId: 'frame-1' }],
      expectedCostCredits: 88, idempotencyKey: key('video'),
    });
  });

  it('film from the person\'s own frames as they were sent, with a path only where one was given', async () => {
    const { deps, pass, key } = await from({ startFrame: PICTURE, endFrame: { url: SECOND.url } });
    await pass();
    expect(deps.start).toHaveBeenCalledTimes(1);
    expect(bodyOf(deps, 0)).toEqual({
      kind: 'video', modelId: 'kling-4.5-preview', catalogRevision: 'rev-1', prompt: SCENE.brief,
      settings: { aspectRatio: '16:9', resolution: 'preview', duration: 10 },
      inputs: [
        { slot: 'startFrame', kind: 'image', url: PICTURE.url, storagePath: PICTURE.storagePath },
        { slot: 'endFrame', kind: 'image', url: SECOND.url },
      ],
      expectedCostCredits: 88, idempotencyKey: key('video'),
    });
  });
});

describe('what a run of another template says', () => {
  const rowOf = async (template: string, patch: Partial<AnimeStudioRunRow>) => {
    const db = fakeStudioDatabase();
    const { run } = await create(db, template, { pictures: [PICTURE] });
    return view(db, { ...run, ...patch });
  };

  it('names a stage its own way on the first try, and the studio\'s way after a refusal', async () => {
    expect((await rowOf('test-drawn', {})).stageLabel).toBe('Reading the picture');
    expect((await rowOf('test-drawn', { status: 'filming' })).stageLabel).toBe('Filming');
    expect((await rowOf('test-drawn', { rewrites_used: 1 })).stageLabel).toBe('Adjusting the scene');
  });

  it('ends in its own words where it has them, and in the studio\'s where it does not', async () => {
    const failed = async (template: string, failure_reason: AnimeStudioRunRow['failure_reason']) => (
      (await rowOf(template, { status: 'failed', failure_reason })).failureMessage
    );
    expect(await failed('test-drawn', 'refused')).toBe('Nothing we wrote was allowed.');
    expect(await failed('test-drawn', 'provider')).toBe(ANIME_STUDIO_FAILURE_WORDS.provider);
    expect(await failed('test-direct', 'refused')).toBe(ANIME_STUDIO_FAILURE_WORDS.refused);
    expect(await failed('test-direct', 'input:something-new')).toMatch(/could not work from this picture/);
  });
});

describe('a frame the person deletes', () => {
  /** Deletes a creation as Studio does: the table empties the run's reference to it. */
  const remove = (db: Database, id: string) => {
    db.tables.generations = db.tables.generations.filter((row) => row.id !== id);
    for (const run of db.tables.anime_studio_runs) if (run.frame_generation_id === id) run.frame_generation_id = null;
  };
  const begin = async () => {
    const db = fakeStudioDatabase();
    await create(db, 'test-drawn', { pictures: [PICTURE] });
    vi.mocked(recipes.drawn.write).mockImplementation(async ({ rewrite }) => ({ ...SCENE, ...(rewrite?.filmWithoutFrame ? { filmWithoutFrame: true } : {}) }));
    const deps = passDeps(db);
    await drive(db, deps);
    settle(db, 'frame-1', { status: 'succeeded', output_url: 'https://x/frame.png' });
    const refuse = (film: string) => settle(db, film, { status: 'failed', error_message: REFUSAL });
    return { db, deps, refuse, films: () => deps.start.mock.calls.filter(([{ body }]) => body.kind === 'video').map(([{ body }]) => (body.inputs as unknown[]).length) };
  };
  const ENDED = { status: 'failed', failure_reason: 'input:frame-deleted' };

  it('ends a run that had yet to film it, rather than film anybody from words, and says why', async () => {
    const { db, deps, films } = await begin();
    // The run waited for credits, or for a busy provider.
    Object.assign(db.tables.anime_studio_runs[0], { status: 'filming', started_generation_id: null });
    remove(db, 'frame-1');
    const row = await drive(db, deps);
    expect(row).toMatchObject(ENDED);
    expect(films()).toEqual([]);
    expect((await view(db, row)).failureMessage).toBe('The picture this clip opens on was deleted before it was filmed. Start it again. You were charged only for what was made.');
  });

  it('ends a run whose film was refused since', async () => {
    const { db, deps, refuse, films } = await begin();
    await drive(db, deps);
    remove(db, 'frame-1');
    refuse('film-1');
    expect(await drive(db, deps)).toMatchObject(ENDED);
    expect(films()).toEqual([1]);
  });

  it('is not missed by a film that no longer opens on it', async () => {
    const { db, deps, refuse, films } = await begin();
    await drive(db, deps);
    refuse('film-1');
    await drive(db, deps);
    remove(db, 'frame-1');
    refuse('film-2');
    expect(await drive(db, deps)).toMatchObject({ status: 'filming', failure_reason: null });
    expect(films()).toEqual([1, 1, 0]);
  });
});

describe('a template that needs longer to write', () => {
  const LONG = 170_000;
  const USUAL = 110_000;
  // A clock that stands still, so what a pass has left is what each test says.
  const at = Date.now();
  const still = (db: Database) => ({ ...passDeps(db), now: () => at });
  /** When each write of a run was to be answered by, in a pass with this much time left. */
  const answersBy = async (template: 'test-drawn' | 'test-direct', left: number) => {
    const db = fakeStudioDatabase();
    const write = vi.mocked((template === 'test-drawn' ? recipes.drawn : recipes.direct).write);
    write.mockClear();
    await create(db, template, { pictures: [PICTURE] });
    const runId = db.tables.anime_studio_runs[0].id as string;
    await driveAnimeStudioRun({ client: db.client, runId, lockedBy: 'test-pass', passEndsAt: at + left, force: true }, still(db) as never);
    return write.mock.calls.map(([{ answerBy }]) => answerBy - at);
  };
  beforeEach(() => { Object.assign(recipes.drawn, { writeBudgetMs: LONG }); });
  afterEach(() => { Object.assign(recipes.drawn, { writeBudgetMs: undefined }); });

  it('is given the time it names, and any other the usual time', async () => {
    expect(await answersBy('test-drawn', LONG)).toEqual([LONG - 5_000]);
    expect(await answersBy('test-direct', LONG)).toEqual([USUAL - 5_000]);
  });

  it('is not begun in a pass that would end before the write does', async () => {
    expect(await answersBy('test-drawn', LONG - 1)).toEqual([]);
    expect(await answersBy('test-direct', USUAL)).toEqual([USUAL - 5_000]);
    expect(await answersBy('test-direct', USUAL - 1)).toEqual([]);
  });

  it('keeps its place in line when a batch has too little time left for it, and goes first in the next', async () => {
    const db = fakeStudioDatabase();
    await create(db, 'test-drawn', { idea: 'a hero' });
    await create(db, 'test-direct', { pictures: [PICTURE], idempotencyKey: '22222222-2222-4222-8222-222222222222' });
    const [long, quick] = db.tables.anime_studio_runs;
    const first = '2026-01-01T00:00:00.000Z';
    Object.assign(long, { next_attempt_at: first });
    Object.assign(quick, { next_attempt_at: '2026-01-02T00:00:00.000Z' });
    const batch = (left: number) => processAnimeStudioRuns({ client: db.client, lockedBy: 'cron', passEndsAt: at + left }, still(db) as never);

    expect(await batch(LONG - 1)).toEqual({ driven: 1 });
    expect(quick.status).toBe('filming');
    expect(long).toMatchObject({ status: 'writing', next_attempt_at: first, locked_at: null, writer_charge: null });

    expect(await batch(LONG)).toEqual({ driven: 1 });
    expect(long.status).toBe('drawing');
  });

  it('does not keep the runs behind it from a batch, however many are waiting, nor makes one longer', async () => {
    const db = fakeStudioDatabase();
    const key = (index: number) => `33333333-3333-4333-8333-3333333333${String(index).padStart(2, '0')}`;
    for (let index = 0; index < 13; index += 1) {
      const long = index < 6;
      await create(db, long ? 'test-drawn' : 'test-direct', { pictures: [PICTURE], idempotencyKey: key(index) });
      Object.assign(db.tables.anime_studio_runs[index], { next_attempt_at: `2026-01-01T00:00:${String(index).padStart(2, '0')}.000Z` });
    }
    expect(await processAnimeStudioRuns({ client: db.client, lockedBy: 'cron', passEndsAt: at + LONG - 1 }, still(db) as never)).toEqual({ driven: 5 });
    expect(db.tables.anime_studio_runs.map(({ status }) => status)).toEqual([...Array(6).fill('writing'), ...Array(5).fill('filming'), 'writing', 'writing']);
  });

  it('waits for a longer pass only to write: its frame is filmed in any', async () => {
    const db = fakeStudioDatabase();
    await create(db, 'test-drawn', { idea: 'a hero' });
    const deps = still(db);
    await drive(db, deps as never);
    settle(db, 'frame-1', { status: 'succeeded', output_url: 'https://x.supabase.co/frame.png' });
    const [run] = db.tables.anime_studio_runs;
    Object.assign(run, { next_attempt_at: '2026-01-01T00:00:00.000Z' });
    expect(await processAnimeStudioRuns({ client: db.client, lockedBy: 'cron', passEndsAt: at + USUAL }, deps as never)).toEqual({ driven: 1 });
    expect(run.status).toBe('filming');
  });
});

describe('a template whose writers are waited for', () => {
  const LONG = 170_000;
  const CALL = 570_000;
  const at = Date.now();
  const PART: AnimeStudioScene = { ...SCENE, brief: '', unfinished: true };
  type Pass = Partial<Parameters<typeof driveAnimeStudioRun>[0]>;
  /** A run of it, a clock that moves only when a test says so, and the calls it was handed on to. */
  const begin = async (wake: (runId: string) => Promise<unknown> = async () => 'answered') => {
    const db = fakeStudioDatabase();
    await create(db, 'test-drawn', { pictures: [PICTURE] });
    const [run] = db.tables.anime_studio_runs;
    let clock = at;
    const woken: string[] = [];
    const deps = {
      ...passDeps(db),
      now: () => clock,
      canWakeWriter: () => true,
      wakeWriter: vi.fn(async (runId: string) => {
        // Nobody holds the run by then, or the call it wakes could not take it.
        expect(run.locked_at).toBeNull();
        woken.push(runId);
        return wake(runId);
      }),
    };
    const pass = (change: Pass = {}) => driveAnimeStudioRun(
      { client: db.client, runId: run.id as string, lockedBy: 'a-pass', passEndsAt: clock + CALL, force: true, ...change }, deps as never,
    );
    return { db, run, deps, woken, pass, tick: (ms: number) => { clock += ms; }, dueIn: () => Date.parse(run.next_attempt_at as string) - clock };
  };
  const write = () => vi.mocked(recipes.drawn.write);
  beforeEach(() => { Object.assign(recipes.drawn, { writeBudgetMs: LONG, writesInCallsOfItsOwn: true }); });
  afterEach(() => { Object.assign(recipes.drawn, { writeBudgetMs: undefined, writesInCallsOfItsOwn: undefined }); vi.useRealTimers(); });

  it('hands each write on to a server call of its own, whoever finds the run due', async () => {
    // A person's own pass, the cron's with 200 s, and the webhook's, which never writes.
    for (const change of [{}, { passEndsAt: at + 200_000 }, { passEndsAt: at + 60_000 }, { noWrites: true }]) {
      const { run, woken, pass, dueIn } = await begin();
      await pass(change);
      expect(write()).not.toHaveBeenCalled();
      expect(woken).toEqual([run.id]);
      expect(run).toMatchObject({ status: 'writing', locked_at: null });
      // Left alone while that call starts; a call that never came is made up for by the next pass.
      expect(dueIn()).toBe(20_000);
    }
  });

  it('gives a part all the time its call has, and starts the next call as soon as the part is saved', async () => {
    const { run, deps, woken, pass } = await begin();
    write().mockResolvedValueOnce(PART).mockResolvedValueOnce(SCENE);
    await pass({ writerCall: true });
    expect(write().mock.calls.map(([{ answerBy }]) => answerBy - at)).toEqual([CALL - 5_000]);
    expect(run).toMatchObject({ status: 'writing', scene: { unfinished: true }, locked_at: null });
    expect(woken).toEqual([run.id]);
    expect(deps.start).not.toHaveBeenCalled();
    // The last part's call goes straight on to the frame.
    await pass({ writerCall: true });
    expect(write().mock.calls[1][0].begun).toMatchObject({ unfinished: true });
    expect(run).toMatchObject({ status: 'drawing', frame_generation_id: 'frame-1' });
    expect(woken).toHaveLength(1);
  });

  it('has the frame started by a call of its own when the last part took all the time of this one', async () => {
    const { run, deps, woken, pass, tick } = await begin();
    write().mockImplementationOnce(async () => { tick(CALL - 30_000); return SCENE; });
    await pass({ writerCall: true });
    expect(deps.start).not.toHaveBeenCalled();
    expect(woken).toEqual([run.id]);
    await pass({ writerCall: true });
    expect(run.status).toBe('drawing');
  });

  it('hands on a write that comes up once its own call has too little time left for it (review of PR 1222)', async () => {
    const { run, deps, woken, pass, tick, dueIn } = await begin();
    write().mockImplementationOnce(async () => { tick(CALL - 90_000); return SCENE; });
    deps.start.mockRejectedValueOnce(new GenerationServiceError(GENERATION_PROMPT_BLOCKED_MESSAGE, 422, 'prompt_blocked'));
    await pass({ writerCall: true });
    expect(write()).toHaveBeenCalledTimes(1);
    expect(run).toMatchObject({ status: 'writing', pending_rewrite: { refusal: 'prompt_gate' }, locked_at: null });
    expect(woken).toEqual([run.id]);
    expect(dueIn()).toBe(20_000);
    await pass({ writerCall: true });
    expect(write()).toHaveBeenCalledTimes(2);
  });

  it('writes here when no call could be started, so a run is never handed round for ever', async () => {
    const { run, woken, pass } = await begin(async () => { throw new Error('The studio write route answered the wake with 500.'); });
    write().mockResolvedValueOnce(PART);
    await pass();
    expect(woken).toHaveLength(1);
    expect(write()).toHaveBeenCalledTimes(2);
    expect(run.status).toBe('drawing');
    // The webhook has no time for it: the run waits for the next pass.
    const webhook = await begin(async () => { throw new Error('refused'); });
    write().mockClear();
    await webhook.pass({ noWrites: true });
    expect(write()).not.toHaveBeenCalled();
    expect(webhook.run).toMatchObject({ status: 'writing', locked_at: null });
  });

  it('writes in the pass it is in where no call can be started, as in local development', async () => {
    const { run, deps, woken, pass } = await begin();
    Object.assign(deps, { canWakeWriter: () => false });
    write().mockResolvedValueOnce(PART);
    await pass();
    expect(woken).toEqual([]);
    expect(write()).toHaveBeenCalledTimes(2);
    expect(run.status).toBe('drawing');
  });

  it('keeps its run for as long as an answer takes: nobody takes one that is still being written', async () => {
    vi.useFakeTimers({ now: at });
    const { db, run, pass, deps } = await begin();
    Object.assign(deps, { now: () => Date.now() });
    let answer: (scene: AnimeStudioScene) => void = () => undefined;
    write().mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const writing = pass({ writerCall: true });
    await vi.advanceTimersByTimeAsync(9 * 60_000);
    expect(await hasDueAnimeStudioRuns(db.client, Date.now())).toBe(false);
    expect(await driveAnimeStudioRun({ client: db.client, runId: run.id as string, lockedBy: 'another', passEndsAt: Date.now() + CALL, force: true, writerCall: true }, deps as never)).toBeNull();
    answer(PART);
    await writing;
    expect(run).toMatchObject({ scene: { unfinished: true }, locked_at: null });
    // A call that died holds nothing for long: it renews no more.
    Object.assign(run, { locked_at: new Date(Date.now()).toISOString(), locked_by: 'dead' });
    await vi.advanceTimersByTimeAsync(6 * 60_000);
    expect(await hasDueAnimeStudioRuns(db.client, Date.now())).toBe(true);
  });

  it('is started by the cron however little time that has, for a person who closed the page', async () => {
    const { db, run, deps, woken } = await begin();
    Object.assign(run, { next_attempt_at: '2026-01-01T00:00:00.000Z' });
    expect(await processAnimeStudioRuns({ client: db.client, lockedBy: 'cron', passEndsAt: at + LONG - 1 }, deps as never)).toEqual({ driven: 1 });
    expect(woken).toEqual([run.id]);
    expect(write()).not.toHaveBeenCalled();
  });

  it('changes nothing for a template that does not ask for it', async () => {
    Object.assign(recipes.drawn, { writesInCallsOfItsOwn: undefined });
    const { run, woken, pass } = await begin();
    write().mockResolvedValueOnce(PART);
    await pass();
    expect(woken).toEqual([]);
    expect(write().mock.calls.map(([{ answerBy }]) => answerBy - at)).toEqual([LONG - 5_000, LONG - 5_000]);
    expect(run.status).toBe('drawing');
  });
});

describe('what a run tells the person while it is made', () => {
  const said = (db: Database) => (db.tables.anime_studio_runs[0].updates as Array<{ text: string }>).map(({ text }) => text);

  it('is every step in order, with how far the writer is as it says so, and goes out with the run', async () => {
    const db = fakeStudioDatabase();
    let duringTheWrite: string[] = [];
    vi.mocked(recipes.drawn.write).mockImplementation(async ({ tell }) => {
      tell!('The story is worked out.');
      tell!('The story is worked out.');
      tell!('Planning the shots, one by one.');
      await new Promise((resolve) => { setTimeout(resolve, 0); });
      duringTheWrite = said(db);
      return SCENE;
    });
    await create(db, 'test-drawn', { idea: 'a hero' });
    const deps = passDeps(db);
    await drive(db, deps);
    // Not only once it is written: it is what there is to see while it is.
    expect(duringTheWrite).toEqual(['Got your idea.', 'Writing the scene.', 'The story is worked out.', 'Planning the shots, one by one.']);
    const took = { created_at: '2026-12-27T10:00:00Z', completed_at: '2026-12-27T10:00:52Z' };
    settle(db, 'frame-1', { status: 'succeeded', output_url: 'https://x/frame.png', cost: 10, model: 'gpt-image-2', ...took });
    await drive(db, deps);
    settle(db, 'film-1', { status: 'succeeded', output_url: 'https://x/film.mp4', cost: 177, model: 'a-model-since-gone', ...took });
    const row = await drive(db, deps);
    expect(said(db)).toEqual([
      ...duringTheWrite, `The script is ready: “${SCENE.title}”.`, 'Drawing the first frame.', 'The first frame is ready.',
      'Filming all 10 seconds. This usually takes a few minutes.', 'Your clip is ready.',
    ]);
    const { updates } = await view(db, row);
    expect(updates.map(({ text }) => text)).toEqual(said(db));
    expect(updates.map(({ at }) => at)).toEqual(updates.map(({ at }) => at).toSorted());

    // Each step that made something shows it, by the run's own link, and says what it charged.
    const by = (text: string) => updates.find((update) => update.text.startsWith(text))!;
    expect(by('The script')).toMatchObject({ credits: 2, details: [{ label: 'The story', text: SCENE.scene }] });
    expect(by('The first frame')).toMatchObject({
      credits: 10, media: { kind: 'image', generationId: 'frame-1', url: 'https://x/frame.png?signed' },
      details: [{ label: 'Made with', text: 'GPT Image 2' }, { label: 'Took', text: '0:52' }],
    });
    expect(by('Your clip')).toMatchObject({ credits: 177, media: { kind: 'video', generationId: 'film-1', url: 'https://x/film.mp4?signed' }, details: [{ label: 'Took', text: '0:52' }] });
    expect(updates.filter(({ credits }) => credits)).toHaveLength(3);
  });

  it('is begun by what was given, and is the writer\'s own to say where the template leaves it to it', async () => {
    const db = fakeStudioDatabase();
    Object.assign(recipes.direct, { words: { ...recipes.direct.words, writing: null } });
    await create(db, 'test-direct', { pictures: [PICTURE, SECOND] });
    await drive(db, passDeps(db));
    expect(said(db).slice(0, 2)).toEqual(['Got your pictures.', `The script is ready: “${SCENE.title}”.`]);
    Object.assign(recipes.direct, { words: { nothingGiven: 'Add a page.' } });
  });

  it('is headed by the idea until it has a title of its own', async () => {
    const db = fakeStudioDatabase();
    await create(db, 'test-direct', { pictures: [PICTURE] });
    const row = await drive(db, passDeps(db));
    expect((await view(db, row)).title).toBe(SCENE.title);
    // What the first part of a write leaves behind has none (`sceneOfCharacters`).
    expect((await view(db, { ...row, scene: { ...SCENE, title: '', unfinished: true } } as AnimeStudioRunRow)).title).toBeNull();
  });

  it('names no price for a write whose charge was given back (review of PR 1222)', async () => {
    const scripted = async () => {
      const db = fakeStudioDatabase();
      await create(db, 'test-drawn', { idea: 'a hero' });
      await drive(db, passDeps(db));
      return (db.tables.anime_studio_runs[0].updates as Array<{ text: string; credits?: number }>).find(({ text }) => text.startsWith('The script is ready'));
    };
    expect(await scripted()).toMatchObject({ credits: 2 });
    // It took longer than a charge is held for, and the sweep had refunded it.
    ledger.markAiUsageSucceeded.mockRejectedValueOnce(new Error('USAGE_EVENT_FAILED'));
    expect(await scripted()).not.toHaveProperty('credits');
  });

  it('never costs the write anything when it cannot be stored, and none of a run of before is needed', async () => {
    const db = fakeStudioDatabase();
    await create(db, 'test-drawn', { idea: 'a hero' });
    const [run] = db.tables.anime_studio_runs;
    delete run.updates;
    vi.mocked(recipes.drawn.write).mockImplementation(async ({ tell }) => { tell!('The story is worked out.'); return SCENE; });
    const from = db.client.from.bind(db.client);
    const client = { from: (table: string) => {
      const query = from(table) as unknown as { update: (patch: StudioRow) => unknown };
      const update = query.update.bind(query);
      query.update = (patch) => { if (Object.keys(patch).join() === 'updates') throw new Error('database away'); return update(patch); };
      return query;
    } };
    const row = await driveAnimeStudioRun({ client: client as never, runId: run.id as string, lockedBy: 'test-pass', passEndsAt: Date.now() + 600_000, force: true }, passDeps(db) as never);
    expect(row?.status).toBe('drawing');
    // What could not be stored on its own is stored with the step.
    expect(said(db)).toContain('The story is worked out.');
  });
});

describe('a prompt filmed as it was typed', () => {
  const PROMPT = '0-5s: low wide shot of a pier. 5-10s: she turns and runs at the lens.';
  const TYPED = { ...SCENE, scene: PROMPT, brief: PROMPT, cast: [], drawsFrame: false, framePrompt: '', asTyped: { changes: [] } };

  it('goes straight to the film with nothing drawn or charged for writing, and is changed only once refused', async () => {
    const db = fakeStudioDatabase();
    vi.mocked(recipes.drawn.write).mockResolvedValue(TYPED);
    await create(db, 'test-drawn', { idea: PROMPT });
    const deps = passDeps(db);
    expect(await drive(db, deps)).toMatchObject({ status: 'filming', draws_frame: false, frame_generation_id: null, video_generation_id: 'film-1' });
    expect(bodyOf(deps, 0)).toMatchObject({ kind: 'video', prompt: PROMPT, inputs: [] });
    expect(ledger.refundAiUsageLedger).toHaveBeenCalledTimes(1);
    expect(ledger.markAiUsageSucceeded).not.toHaveBeenCalled();
    const told = () => db.tables.anime_studio_runs[0].updates as Array<{ text: string; credits?: number; details?: unknown }>;
    expect(told().find(({ text }) => text.startsWith('Your prompt is complete'))).toEqual({ at: expect.any(String), text: 'Your prompt is complete, so it goes to the video model exactly as you wrote it.' });

    // Turned down at once, for its words: only those are changed.
    vi.mocked(recipes.drawn.write).mockResolvedValue({ ...TYPED, brief: 'changed', asTyped: { changes: [{ from: 'Rasengan', to: 'a blue sphere' }, { from: 'Bleach', to: '' }] } });
    settle(db, 'film-1', { status: 'failed', error_message: REFUSAL, created_at: '2026-12-27T10:00:00Z', completed_at: '2026-12-27T10:00:14Z' });
    expect(await drive(db, deps)).toMatchObject({ status: 'filming', video_generation_id: 'film-2', changes: { reworded: true } });
    expect(bodyOf(deps, 1)).toMatchObject({ prompt: 'changed' });
    expect(told().at(-2)).toMatchObject({ text: 'We changed only the words that had to go.', details: [{ label: 'What changed', text: '“Rasengan” is now “a blue sphere”\n“Bleach” is now left out' }] });

    settle(db, 'film-2', { status: 'succeeded', output_url: 'https://x/film.mp4', cost: 177 });
    const { changeNote, updates } = await view(db, await drive(db, deps));
    expect(changeNote).toBe('We changed only the words of your prompt that the video model turned down.');
    expect(updates.flatMap(({ credits }) => credits ?? [])).toEqual([177]);
  });

  it('is said to have been written again once a writer has told it anew, and not that a few words changed', async () => {
    const db = fakeStudioDatabase();
    vi.mocked(recipes.drawn.write).mockResolvedValueOnce(TYPED)
      .mockResolvedValueOnce({ ...TYPED, brief: 'changed', asTyped: { changes: [{ from: 'Rasengan', to: 'a blue sphere' }] } })
      .mockResolvedValue({ ...SCENE, drawsFrame: false, framePrompt: '' });
    await create(db, 'test-drawn', { idea: PROMPT });
    const deps = passDeps(db);
    await drive(db, deps);
    settle(db, 'film-1', { status: 'failed', error_message: REFUSAL, created_at: '2026-12-27T10:00:00Z', completed_at: '2026-12-27T10:00:14Z' });
    await drive(db, deps);
    settle(db, 'film-2', { status: 'failed', error_message: GENERATION_PROMPT_BLOCKED_MESSAGE });
    expect((await drive(db, deps)).changes).toEqual(expect.objectContaining({ madeNonSexual: true, retold: true }));
    settle(db, 'film-3', { status: 'succeeded', output_url: 'https://x/film.mp4' });
    expect((await view(db, await drive(db, deps))).changeNote).toBe(
      'We made a version of your idea without sexual content; wrote the scene again, since your prompt could not be filmed as you typed it.',
    );
  });
});

describe('the tick box', () => {
  it('ends a refused run where it is when it is off, and says how to have it edited', async () => {
    const db = fakeStudioDatabase();
    await create(db, 'test-drawn', { idea: 'a pier', editIfRefused: false });
    const deps = passDeps(db);
    await drive(db, deps);
    settle(db, 'frame-1', { status: 'succeeded', output_url: 'https://x/frame.png', cost: 10 });
    await drive(db, deps);
    settle(db, 'film-1', { status: 'failed', error_message: REFUSAL });
    const ended = await drive(db, deps);
    expect(ended).toMatchObject({ status: 'failed', failure_reason: 'refused', rewrites_used: 0 });
    expect((await view(db, ended)).failureMessage).toBe(REFUSED_UNEDITED_WORDS);
    expect(recipes.drawn.write).toHaveBeenCalledTimes(1);
    // A photo of somebody real ends refused with the box on as well: nobody is told to pay for that again.
    const photo = { ...ended, scene: { ...ended.scene!, photographed: true } };
    expect((await view(db, photo)).failureMessage).toBe((await view(db, { ...photo, edit_if_refused: true })).failureMessage);
  });

  it('is on for an app that does not send it', async () => {
    const db = fakeStudioDatabase();
    await create(db, 'test-drawn', { idea: 'a pier' });
    expect(db.tables.anime_studio_runs[0]).toMatchObject({ edit_if_refused: true });
  });
});

describe('a picture our own check could not read', () => {
  const unchecked = () => new GenerationServiceError(GENERATION_PICTURE_UNCHECKED_MESSAGE, 422, 'invalid_input_media');

  /** A run about to be filmed, whose clock moves only when a test says so. */
  const filming = async () => {
    const db = fakeStudioDatabase();
    await create(db, 'test-drawn', { idea: 'a hero' });
    let clock = Date.now();
    const deps = { ...passDeps(db), now: () => clock };
    await drive(db, deps);
    settle(db, 'frame-1', { status: 'succeeded', output_url: 'https://x/frame.png' });
    const [run] = db.tables.anime_studio_runs;
    const minutesIn = () => Math.round((Date.parse(run.next_attempt_at as string) - clock) / 60_000);
    return { db, deps, run, pass: () => drive(db, deps), tick: (minutes: number) => { clock += minutes * 60_000; }, waits: minutesIn };
  };
  const drive = async (db: ReturnType<typeof fakeStudioDatabase>, deps: object) => (
    driveAnimeStudioRun({ client: db.client, runId: db.tables.anime_studio_runs[0].id as string, lockedBy: 'test-pass', passEndsAt: Date.now() + 86_400_000, force: true }, deps as never)
  );

  it('is asked about again rather than ending a run that is part made, each wait longer than the last, but not for ever', async () => {
    const { deps, run, pass, tick, waits } = await filming();
    deps.start.mockRejectedValueOnce(unchecked());
    expect(await pass()).toMatchObject({ status: 'filming', failure_reason: null, video_generation_id: null, busy_since: null });
    expect(run.unchecked_since).toEqual(expect.any(String));
    // The very same start, a minute later.
    tick(1);
    expect(await pass()).toMatchObject({ status: 'filming', video_generation_id: 'film-1', unchecked_since: null });
    expect(bodyOf(deps, 2)).toEqual(bodyOf(deps, 1));

    Object.assign(run, { video_generation_id: null, started_generation_id: null });
    deps.start.mockRejectedValue(unchecked());
    const waited: number[] = [];
    for (let tries = 0; tries < 10 && run.status === 'filming'; tries += 1) {
      await pass();
      if (run.status === 'filming') waited.push(waits());
      tick(waits());
    }
    expect(waited).toEqual([1, 1, 2, 4, 8]);
    expect(run).toMatchObject({ status: 'failed', failure_reason: 'provider' });
  });

  it('has its own time, whatever the run waited for before it (review of PR 1222)', async () => {
    const { deps, run, pass, tick } = await filming();
    deps.start.mockRejectedValueOnce(new GenerationServiceError('busy', 503, 'provider_busy'));
    await pass();
    expect(run).toMatchObject({ status: 'filming', busy_since: expect.any(String) });
    tick(20);
    deps.start.mockRejectedValueOnce(unchecked());
    expect(await pass()).toMatchObject({ status: 'filming', failure_reason: null });
    // The price could not be read for a while, which says nothing of the picture: its time begins over.
    deps.quote.mockRejectedValueOnce(new Error('catalog away'));
    expect(await pass()).toMatchObject({ status: 'filming', unchecked_since: null });
    // The provider's own wait goes on beside it, and ends the run in its time.
    tick(11);
    deps.start.mockRejectedValueOnce(new GenerationServiceError('busy', 503, 'provider_busy'));
    expect(await pass()).toMatchObject({ status: 'failed', failure_reason: 'provider' });
  });
});

describe('a template this build does not make', () => {
  it('is never driven, by its id or as due work, and can still be read by its owner', async () => {
    const db = fakeStudioDatabase();
    const { run } = await create(db, 'test-drawn', { idea: 'a hero' });
    db.tables.anime_studio_runs[0].template = 'made-by-a-later-build';
    const deps = passDeps(db);

    expect(await driveAnimeStudioRun({ client: db.client, runId: run.id, lockedBy: 'test-pass', passEndsAt: Date.now() + 600_000, force: true }, deps as never)).toBeNull();
    expect(await processAnimeStudioRuns({ client: db.client, lockedBy: 'cron', passEndsAt: Date.now() + 600_000 }, deps as never)).toEqual({ driven: 0 });
    expect(await hasDueAnimeStudioRuns(db.client, Date.now() + 60_000)).toBe(false);
    expect(ledger.startAiUsageLedger).not.toHaveBeenCalled();
    expect(await view(db, db.tables.anime_studio_runs[0] as unknown as AnimeStudioRunRow)).toMatchObject({ template: 'made-by-a-later-build', status: 'writing' });

    db.tables.anime_studio_runs[0].template = 'test-drawn';
    expect(await hasDueAnimeStudioRuns(db.client, Date.now() + 60_000)).toBe(true);
  });

  it('takes no place in a batch of due work', async () => {
    const db = fakeStudioDatabase();
    await create(db, 'test-drawn', { idea: 'a hero' });
    await create(db, 'test-drawn', { idea: 'another', idempotencyKey: '22222222-2222-4222-8222-222222222222' });
    // The older of the two, so the first in line.
    Object.assign(db.tables.anime_studio_runs[0], { template: 'made-by-a-later-build', next_attempt_at: '2026-01-01T00:00:00.000Z' });
    const due = { client: db.client, lockedBy: 'cron', limit: 1, passEndsAt: Date.now() + 600_000 };
    expect(await processAnimeStudioRuns(due, passDeps(db) as never)).toEqual({ driven: 1 });
    expect(db.tables.anime_studio_runs[1]).toMatchObject({ status: 'drawing' });
  });

  it('keeps a run of it waiting for credits, and in the shape it was made in', async () => {
    const db = fakeStudioDatabase();
    const { run } = await create(db, 'test-drawn', { idea: 'a hero' });
    const row = db.tables.anime_studio_runs[0];
    Object.assign(row, { template: 'made-by-a-later-build', status: 'needs_credits', resume_status: 'filming', scene: { ...SCENE, aspectRatio: '9:16' } });
    const resumed = await resumeAnimeStudioRun(db.client, USER, run.id, 'made-by-a-later-build');
    expect(resumed).toMatchObject({ status: 'needs_credits', resume_status: 'filming' });
    expect(await view(db, resumed!)).toMatchObject({ status: 'needs_credits', aspectRatio: '9:16' });

    // Once a build makes it again, it goes on; asked for as another template's, it is not found.
    row.template = 'test-drawn';
    expect(await readAnimeStudioRun(db.client, USER, run.id, 'anime-studio')).toBeNull();
    expect(await resumeAnimeStudioRun(db.client, USER, run.id, 'anime-studio')).toBeNull();
    expect(row.status).toBe('needs_credits');
    expect(await resumeAnimeStudioRun(db.client, USER, run.id, 'test-drawn')).toMatchObject({ status: 'filming', resume_status: null });
  });
});
