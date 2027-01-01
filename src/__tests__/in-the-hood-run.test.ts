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
/** The two writing models: the casting's answer, then the brief's, for each write. */
const models = vi.hoisted(() => ({ casting: {} as Record<string, unknown>, asked: [] as string[] }));
vi.mock('@/lib/prompt-enhancer', async (original) => ({
  ...await original<typeof import('@/lib/prompt-enhancer')>(),
  callPromptEnhancer: vi.fn(async (system: string) => {
    models.asked.push(system);
    return { enhancedPrompt: system.includes('attachedPictureShows') || system.includes('In the Hood') ? JSON.stringify(models.casting) : 'THE NEW FACE nods to the beat.' };
  }),
}));

import { refundAiUsageLedger } from '@/lib/ai-usage-ledger';
import { createAnimeStudioRun, driveAnimeStudioRun, quoteAnimeStudioRun, toAnimeStudioRunDto, type AnimeStudioRunRow } from '@/lib/anime-studio-run-service';
import { quoteGenerationModel } from '@/lib/generation-model-catalog';
import { describeProviderFailure } from '@/lib/provider-failure-messages';
import { IN_THE_HOOD_RECIPE } from '@/lib/studio-recipe-in-the-hood';
import { fakeStudioDatabase, type StudioRow } from './studio-run-test-support';

const USER = '00000000-0000-4000-8000-0000000000aa';
const PHOTO = { url: `https://x.supabase.co/storage/v1/object/sign/uploads/${USER}/me.png?token=t`, storagePath: `uploads/${USER}/me.png` };
const QUOTE = { writer: 2, frame: 10, video: 88, total: 100, catalogRevision: 'rev-1' };
/** How the image model and the film model word a refusal; neither says when it is over a person. */
const REFUSED_BY = {
  image: describeProviderFailure('Your request may violate OpenAI\'s content policies.'),
  video: describeProviderFailure('The input or output was flagged as sensitive.'),
};

/** A run of the template, driven to its next wait each time. */
async function open(body: StudioRow, casting: Record<string, unknown> = {}) {
  models.asked = [];
  models.casting = {
    title: 'On the block', sourceWorks: [], scene01: 'THE NEW FACE strolls down a busy street at sunset.', scene02: 'THE NEW FACE gets a haircut.', scene03: 'THE NEW FACE loses at chess.', drawsFrame: true,
    framePrompt: 'THE NEW FACE on a busy street.', cast: [{ sourceNames: [], screenName: 'THE NEW FACE', look: 'Short hair, chains.', realPerson: false }],
    ...casting,
  };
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
    client: db.client, userId: USER, surface: 'web', template: 'in-the-hood',
    body: { idempotencyKey: '11111111-1111-4111-8111-111111111111', settings: { durationSeconds: 10, quality: '480p' }, ...body },
  }, { quote: async () => QUOTE, readBalance: async () => 1000 });
  const drive = async (id?: string, patch?: StudioRow) => {
    if (id) Object.assign(db.tables.generations.find((row) => row.id === id)!, patch);
    return await driveAnimeStudioRun({
      client: db.client, runId: db.tables.anime_studio_runs[0].id as string, lockedBy: 'pass', passEndsAt: Date.now() + 600_000, force: true,
    }, deps as never) as AnimeStudioRunRow;
  };
  const sent = () => deps.start.mock.calls.map(([{ body: { kind, inputs, prompt } }]) => ({ kind, prompt, inputs: (inputs as { slot: string; url: string }[]).map(({ slot, url }) => `${slot} ${url}`) }));
  const said = async (row: AnimeStudioRunRow) => {
    const { status, changeNote, failureMessage } = await toAnimeStudioRunDto(db.client, row, { signMedia: deps.signMedia });
    return { status, words: changeNote ?? failureMessage };
  };
  return { drive, sent, said };
}
const drew = { status: 'succeeded', output_url: 'https://x.supabase.co/frame.png' };
const filmed = { status: 'succeeded', output_url: 'https://x.supabase.co/clip.mp4' };
const refusedAs = (error_message: string) => ({ status: 'failed', error_message });

beforeEach(() => vi.clearAllMocks());

describe('a run of In the Hood', () => {
  it('costs what Anime Studio does, with a picture or without one', async () => {
    for (const pictureCount of [0, 1]) {
      expect(await quoteAnimeStudioRun(
        { recipe: IN_THE_HOOD_RECIPE, settings: { durationSeconds: 10, quality: '480p' }, hasGivenFrame: false, pictureCount, platform: 'web' },
        { quote: (async (input: never) => quoteGenerationModel(input)) as never },
      )).toMatchObject({ writer: 2, frame: 10, video: 118, total: 130 });
    }
  });

  it('draws a name from words and a picture from itself, then films from that frame', async () => {
    const named = await open({ idea: 'a jackal god' });
    await named.drive();
    await named.drive('image-1', drew);
    expect(named.sent()).toEqual([
      { kind: 'image', prompt: expect.stringMatching(/^THE NEW FACE on a busy street\. Everybody here is full-grown\. Every person/), inputs: [] },
      { kind: 'video', prompt: expect.any(String), inputs: ['startFrame https://x.supabase.co/frame.png'] },
    ]);
    const pictured = await open({ pictures: [PHOTO] }, { attachedPictureShows: 'character' });
    await pictured.drive();
    expect(pictured.sent()[0].inputs).toEqual([`imageReferences ${PHOTO.url}`]);
  });

  it('sends somebody\'s photo to each model once, and stops when one refuses it', async () => {
    const stopped = { status: 'failed', words: expect.stringMatching(/^The model refused to make this one.+charged only for the writing, and for the first frame if one was drawn\.$/) };
    const undrawn = await open({ pictures: [PHOTO] }, { attachedPictureShows: 'adult' });
    await undrawn.drive();
    expect(await undrawn.said(await undrawn.drive('image-1', refusedAs(REFUSED_BY.image)))).toEqual(stopped);
    expect(undrawn.sent().map(({ kind }) => kind)).toEqual(['image']);

    const unfilmed = await open({ pictures: [PHOTO] }, { attachedPictureShows: 'adult' });
    await unfilmed.drive();
    await unfilmed.drive('image-1', drew);
    expect(await unfilmed.said(await unfilmed.drive('video-1', refusedAs(REFUSED_BY.video)))).toEqual(stopped);
    expect(unfilmed.sent().map(({ kind }) => kind)).toEqual(['image', 'video']);
  });

  it('never draws from an actor\'s picture in a role, and says so', async () => {
    const run = await open({ idea: 'a film villain', pictures: [PHOTO] }, { attachedPictureShows: 'role' });
    await run.drive();
    expect(run.sent()[0].inputs).toEqual([]);
    await run.drive('image-1', drew);
    expect(await run.said(await run.drive('video-1', filmed))).toEqual({ status: 'succeeded', words: 'We turned real people into original characters.' });
  });

  it('makes nothing from a picture its writer turns down or cannot sort, and gives the charge back', async () => {
    const child = await open({ pictures: [PHOTO] }, { attachedPictureShows: 'child' });
    expect(await child.said(await child.drive())).toEqual({ status: 'failed', words: expect.stringMatching(/under 18.+Nothing was charged/) });
    expect(refundAiUsageLedger).toHaveBeenCalledTimes(1);

    const unsorted = await open({ pictures: [PHOTO] });
    let row = await unsorted.drive();
    for (let pass = 0; row.status === 'writing' && pass < 5; pass += 1) row = await unsorted.drive();
    expect(await unsorted.said(row)).toEqual({ status: 'failed', words: expect.stringMatching(/with a different picture or name/) });
    expect(models.asked.length).toBeGreaterThan(1);
    expect(refundAiUsageLedger).toHaveBeenCalledTimes(2);
    expect([...child.sent(), ...unsorted.sent()]).toEqual([]);
  });

  it('films a character\'s frame a second time after a refusal, and the third time from words, saying so', async () => {
    const run = await open({ pictures: [PHOTO] }, { attachedPictureShows: 'character' });
    await run.drive();
    await run.drive('image-1', drew);
    await run.drive('video-1', refusedAs(REFUSED_BY.video));
    await run.drive('video-2', refusedAs(REFUSED_BY.video));
    expect(run.sent().filter(({ kind }) => kind === 'video').map(({ inputs }) => inputs.length)).toEqual([1, 1, 0]);
    expect((await run.said(await run.drive('video-3', filmed))).words).toMatch(/filmed it from a description alone, so the character may look a little different\.$/);
  });
});
