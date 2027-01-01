import { beforeEach, describe, expect, it, vi } from 'vitest';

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

import type { SupabaseClient } from '@supabase/supabase-js';

import {
  animeStudioStartKey,
  createAnimeStudioRun,
  driveAnimeStudioRun,
  processAnimeStudioRuns,
  quoteAnimeStudioRun,
  toAnimeStudioRunDto,
  type AnimeStudioQuote,
  type AnimeStudioRunRow,
} from '@/lib/anime-studio-run-service';
import type { AnimeStudioScene } from '@/lib/anime-studio-writer';
import mobileApiContract from '../../contracts/mobile-api-v1.json';
import {
  ANIME_STUDIO_DURATIONS,
  ANIME_STUDIO_QUALITIES,
  readAnimeStudioRunView,
} from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';
import { quoteGenerationModel } from '@/lib/generation-model-catalog';
import { GenerationServiceError } from '@/lib/generation-service-core';
import { describeProviderFailure } from '@/lib/provider-failure-messages';

type Row = Record<string, unknown>;

/** The PostgREST calls the service makes, over in-memory tables. */
function fakeDatabase() {
  const tables: Record<string, Row[]> = { anime_studio_runs: [], generations: [], studio_template_switches: [] };
  let counter = 0;

  class Query {
    private op: 'select' | 'update' | 'insert' = 'select';
    private filters: Array<(row: Row) => boolean> = [];
    private patch: Row = {};
    private row: Row = {};
    private sortBy: string | null = null;
    private cap = Infinity;

    constructor(private readonly table: string) {}

    select() { return this; }
    update(patch: Row) { this.op = 'update'; this.patch = patch; return this; }
    insert(row: Row) { this.op = 'insert'; this.row = row; return this; }
    eq(column: string, value: unknown) { this.filters.push((row) => row[column] === value); return this; }
    in(column: string, values: unknown[]) { this.filters.push((row) => values.includes(row[column])); return this; }
    lte(column: string, value: string) { this.filters.push((row) => String(row[column]) <= value); return this; }
    or(expression: string) {
      const stale = /locked_at\.lt\.(.+)$/.exec(expression)?.[1] ?? '';
      this.filters.push((row) => row.locked_at === null || String(row.locked_at) < stale);
      return this;
    }
    order(column: string) { this.sortBy = column; return this; }
    limit(count: number) { this.cap = count; return this; }

    private run(): { data: Row[]; error: unknown } {
      const rows = tables[this.table];
      if (this.op === 'insert') {
        if (rows.some((row) => row.user_id === this.row.user_id && row.idempotency_key === this.row.idempotency_key)) {
          return { data: [], error: { code: '23505' } };
        }
        counter += 1;
        const now = new Date().toISOString();
        const inserted: Row = {
          id: `00000000-0000-4000-8000-${String(counter).padStart(12, '0')}`,
          resume_status: null, scene: null, draws_frame: null, frame_generation_id: null, video_generation_id: null,
          write_try: 0, frame_try: 0, video_try: 0, rewrites_used: 0, resends_used: 0, pending_rewrite: null,
          changes: {}, writer_charge: null, failure_reason: null, busy_since: null, next_attempt_at: now,
          locked_at: null, locked_by: null, created_at: now, updated_at: now, finished_at: null,
          ...this.row,
        };
        rows.push(inserted);
        return { data: [inserted], error: null };
      }
      let matched = rows.filter((row) => this.filters.every((filter) => filter(row)));
      if (this.sortBy) matched = [...matched].sort((a, b) => String(a[this.sortBy!]).localeCompare(String(b[this.sortBy!])));
      matched = matched.slice(0, this.cap);
      if (this.op === 'update') for (const row of matched) Object.assign(row, this.patch);
      return { data: matched.map((row) => ({ ...row })), error: null };
    }

    maybeSingle() { const { data, error } = this.run(); return Promise.resolve({ data: data[0] ?? null, error }); }
    single() { const { data, error } = this.run(); return Promise.resolve({ data: data[0] ?? null, error }); }
    then<T>(resolve: (value: { data: Row[]; error: unknown }) => T) { return Promise.resolve(this.run()).then(resolve); }
  }

  const client = { from: (table: string) => new Query(table) } as unknown as SupabaseClient;
  return { client, tables };
}

const QUOTE: AnimeStudioQuote = { writer: 2, frame: 10, video: 88, total: 100, catalogRevision: 'rev-1' };
const USER = '00000000-0000-4000-8000-0000000000aa';

const SCENE: AnimeStudioScene = {
  title: 'THE BALD HERO vs THE RUBBER PIRATE',
  cast: [
    { sourceNames: ['One Punch Man'], screenName: 'THE BALD HERO', look: 'Bald, yellow suit.', realPerson: false },
    { sourceNames: ['Luffy'], screenName: 'THE RUBBER PIRATE', look: 'Straw hat, red vest.', realPerson: false },
  ],
  sourceWorks: ['One Piece'],
  scene: 'THE BALD HERO faces THE RUBBER PIRATE on a sunset rooftop.',
  drawsFrame: true,
  framePrompt: 'A key visual of THE BALD HERO facing THE RUBBER PIRATE, before contact.',
  brief: 'SCENE: rooftop at sunset. SHOT 1: ...',
};

/** The person's own pictures, as a client sends them once they are uploaded. */
const START_FRAME = { url: 'https://x.supabase.co/start.png', storagePath: 'user/start.png' };
const END_FRAME = { url: 'https://x.supabase.co/end.png', storagePath: 'user/end.png' };

async function newRun(db: ReturnType<typeof fakeDatabase>, extra: Record<string, unknown> = {}) {
  const { run } = await createAnimeStudioRun({
    client: db.client,
    userId: USER,
    body: { idempotencyKey: '11111111-1111-4111-8111-111111111111', idea: 'one punch man vs luffy, rooftop at sunset', settings: { durationSeconds: 10, quality: '480p' }, ...extra },
    surface: 'web',
  }, { quote: async () => QUOTE, readBalance: async () => 1000 });
  return run;
}

/** What a start answers, with the generation row it makes. */
function started(db: ReturnType<typeof fakeDatabase>, generationId: string) {
  if (!db.tables.generations.some((row) => row.id === generationId)) {
    db.tables.generations.push({ id: generationId, status: 'processing', output_url: null, error_message: null, cost: null });
  }
  return { success: true, generationId, predictionId: 'task', status: 'processing', remainingCredits: 900, cost: 10, catalogRevision: 'rev-1', modelId: 'm' };
}

function settle(db: ReturnType<typeof fakeDatabase>, id: string, patch: Row) {
  Object.assign(db.tables.generations.find((row) => row.id === id)!, patch);
}

function passDeps(db: ReturnType<typeof fakeDatabase>, overrides: Record<string, unknown> = {}) {
  let clock = Date.now();
  return {
    now: () => (clock += 1000),
    write: vi.fn(async () => SCENE),
    start: vi.fn(async ({ body }: { body: Record<string, unknown> }) => started(db, `gen-${body.kind}`)),
    signMedia: vi.fn(async (_client: unknown, url: string) => `${url}?signed`),
    quote: vi.fn(async () => QUOTE),
    ...overrides,
  };
}

function drive(db: ReturnType<typeof fakeDatabase>, runId: string, deps: ReturnType<typeof passDeps>) {
  return driveAnimeStudioRun({ client: db.client, runId, lockedBy: 'test-pass', passEndsAt: Date.now() + 10 * 60_000, force: true }, deps as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  ledger.startAiUsageLedger.mockResolvedValue({ eventId: 'event-1', cost: 2, userId: USER, remainingCredits: 998 });
});

describe('createAnimeStudioRun', () => {
  it('needs an idempotency key and an idea', async () => {
    const db = fakeDatabase();
    await expect(createAnimeStudioRun({ client: db.client, userId: USER, body: { idea: 'x' }, surface: 'web' }, { quote: async () => QUOTE }))
      .rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' });
    await expect(createAnimeStudioRun({ client: db.client, userId: USER, body: { idempotencyKey: '11111111-1111-4111-8111-111111111111', idea: '  ' }, surface: 'web' }, { quote: async () => QUOTE }))
      .rejects.toMatchObject({ code: 'IDEA_REQUIRED' });
  });

  it('refuses a run the balance cannot pay for, and a price above the one shown', async () => {
    const db = fakeDatabase();
    const body = { idempotencyKey: '11111111-1111-4111-8111-111111111111', idea: 'a duel' };
    await expect(createAnimeStudioRun({ client: db.client, userId: USER, body, surface: 'web' }, { quote: async () => QUOTE, readBalance: async () => 50 }))
      .rejects.toMatchObject({ status: 402, code: 'INSUFFICIENT_CREDITS' });
    await expect(createAnimeStudioRun({ client: db.client, userId: USER, body: { ...body, expectedCostCredits: 90 }, surface: 'web' }, { quote: async () => QUOTE, readBalance: async () => 500 }))
      .rejects.toMatchObject({ code: 'cost_changed' });
    expect(db.tables.anime_studio_runs).toHaveLength(0);
  });

  it('answers a repeat of the same key with the run already made', async () => {
    const db = fakeDatabase();
    const first = await newRun(db);
    const second = await createAnimeStudioRun({
      client: db.client, userId: USER,
      body: { idempotencyKey: '11111111-1111-4111-8111-111111111111', idea: 'something else' },
      surface: 'web',
    }, { quote: async () => QUOTE, readBalance: async () => 1000 });
    expect(second).toMatchObject({ replay: true, run: { id: first.id } });
    expect(first).toMatchObject({ status: 'writing', quoted_credits: 100, idea_refused: false });
  });

  it('still makes an idea the prompt check refuses, marked to be written without sexual content', async () => {
    const db = fakeDatabase();
    const run = await newRun(db, { idea: 'two anime girls naked in a hot spring' });
    expect(run.idea_refused).toBe(true);
    // A line break inside a phrase hides it from nobody but the check (review of PR 1222).
    expect((await newRun(fakeDatabase(), { idea: 'Put the woman in a transparent\ntop' })).idea_refused).toBe(true);
    expect((await newRun(fakeDatabase(), { idea: 'Two rivals meet.\n\nThey fight on a roof.' })).idea_refused).toBe(false);
  });
});

describe('an end frame', () => {
  it('is kept beside the start frame', async () => {
    const db = fakeDatabase();
    expect(await newRun(db, { startFrame: START_FRAME, endFrame: END_FRAME })).toMatchObject({ given_frame: START_FRAME, given_end_frame: END_FRAME });
    expect(await newRun(fakeDatabase(), { startFrame: START_FRAME })).toMatchObject({ given_frame: START_FRAME, given_end_frame: null });
  });

  it('is refused without a start frame, before anything is made', async () => {
    const db = fakeDatabase();
    await expect(newRun(db, { endFrame: END_FRAME })).rejects.toMatchObject({ status: 400, code: 'START_FRAME_REQUIRED' });
    expect(db.tables.anime_studio_runs).toHaveLength(0);
  });
});

describe('quoteAnimeStudioRun', () => {
  // The model's real rates: 11.8 and 44.2 credits a second (Kie's since its offer ended, 2026-12-24).
  const quote = (settings: { durationSeconds: 5 | 10 | 15 | 30 | 45; quality: '480p' | '1080p' }, hasGivenFrame: boolean) => (
    quoteAnimeStudioRun({ settings, hasGivenFrame, platform: 'web' }, { quote: (async (input: never) => quoteGenerationModel(input)) as never })
  );

  it('prices every length offered by its seconds', async () => {
    const totals = await Promise.all(ANIME_STUDIO_QUALITIES.map(async (quality) => Promise.all(
      ANIME_STUDIO_DURATIONS.map(async (durationSeconds) => (await quote({ durationSeconds, quality }, false)).total),
    )));
    expect(totals).toEqual([[71, 130, 189, 366, 543], [233, 454, 675, 1338, 2001]]);
    expect((await quote({ durationSeconds: 45, quality: '480p' }, true)).total).toBe(533);
  });

  it('asks nothing more for an end frame: the film costs the same with one picture or two', () => {
    for (const durationSeconds of ANIME_STUDIO_DURATIONS) {
      const [one, two] = [1, 2].map((images) => quoteGenerationModel({
        kind: 'video', modelId: 'kling-4.5-preview', settings: { aspectRatio: '16:9', resolution: '480p', duration: durationSeconds }, inputCounts: { images },
      }).costCredits);
      expect(two).toBe(one);
    }
  });
});

describe('the mobile contract (contracts/mobile-api-v1.json)', () => {
  const endpoints = mobileApiContract.endpoints;
  /** A refusal as the route sends it (anime-studio-route-service.ts `refused`). */
  const asSent = (error: unknown) => {
    const refusal = error as { status: number; code: string; message: string; extra?: Record<string, unknown> };
    return { status: refusal.status, body: { code: refusal.code, error: refusal.message, ...(refusal.extra ?? {}) } };
  };
  const refusalOf = (promise: Promise<unknown>) => promise.then(() => { throw new Error('expected a refusal'); }, asSent);

  it('pins the start\'s refusals word for word', async () => {
    const db = fakeDatabase();
    const key = '11111111-1111-4111-8111-111111111111';
    const errors = endpoints.startAnimeStudioRun.errors;
    expect(await refusalOf(createAnimeStudioRun({ client: db.client, userId: USER, body: { idea: 'x' }, surface: 'app' }, { quote: async () => QUOTE })))
      .toEqual(errors.keyRequired);
    expect(await refusalOf(createAnimeStudioRun({ client: db.client, userId: USER, body: { idempotencyKey: key, idea: ' ' }, surface: 'app' }, { quote: async () => QUOTE })))
      .toEqual(errors.ideaRequired);
    expect(await refusalOf(createAnimeStudioRun({ client: db.client, userId: USER, body: { idempotencyKey: key, idea: 'x'.repeat(20_001) }, surface: 'app' }, { quote: async () => QUOTE })))
      .toEqual(errors.ideaTooLong);
    expect(await refusalOf(createAnimeStudioRun({ client: db.client, userId: USER, body: { idempotencyKey: key, idea: 'a duel', endFrame: END_FRAME }, surface: 'app' }, { quote: async () => QUOTE })))
      .toEqual(errors.startFrameRequired);
    expect(await refusalOf(createAnimeStudioRun(
      { client: db.client, userId: USER, body: { idempotencyKey: key, idea: 'a duel', expectedCostCredits: 100 }, surface: 'app' },
      { quote: async () => ({ ...QUOTE, total: 120 }), readBalance: async () => 1000 },
    ))).toEqual(errors.costChanged);
    expect(await refusalOf(createAnimeStudioRun(
      { client: db.client, userId: USER, body: { idempotencyKey: key, idea: 'a duel', expectedCostCredits: 100 }, surface: 'app' },
      { quote: async () => QUOTE, readBalance: async () => 40 },
    ))).toEqual(errors.insufficientCredits);
  });

  it('sends the run view the contract pins, and the app reads it whole', async () => {
    const db = fakeDatabase();
    const run = await newRun(db);
    const dto = await toAnimeStudioRunDto(db.client, run, { signMedia: async (_client, url) => url });
    const pinned = endpoints.getAnimeStudioRun.response.run;
    expect(Object.keys(dto).sort()).toEqual(Object.keys(pinned).sort());
    for (const example of [
      pinned,
      endpoints.startAnimeStudioRun.response.run,
      endpoints.startAnimeStudioRun.responseVariants.replay.run,
      endpoints.resumeAnimeStudioRun.response.run,
      ...endpoints.listAnimeStudioRuns.response.runs,
    ]) {
      expect(readAnimeStudioRunView(example)).toEqual(example);
    }
  });
});

describe('a clip that can be made final', () => {
  const filmed = async (film: Record<string, unknown>) => {
    const db = fakeDatabase();
    const run = await newRun(db);
    const deps = passDeps(db);
    await drive(db, run.id, deps);
    settle(db, 'gen-image', { status: 'succeeded', output_url: 'https://x/frame.png', cost: 10 });
    await drive(db, run.id, deps);
    settle(db, 'gen-video', { model: 'kling-4.5-preview', created_at: '2026-12-27T06:00:00.000Z', ...film });
    return (await toAnimeStudioRunDto(db.client, (await drive(db, run.id, deps))!, { signMedia: deps.signMedia as never })).video;
  };
  const done = { status: 'succeeded', output_url: 'https://x/clip.mp4', cost: 88 };

  it('is said with its model and when it was filmed, once it is there', async () => {
    expect(await filmed({ ...done, resolution: 'preview' })).toMatchObject({
      generationId: 'gen-video', preview: { model: 'kling-4.5-preview', createdAt: '2026-12-27T06:00:00.000Z' },
    });
    expect(await filmed({ status: 'processing', resolution: 'preview' })).not.toHaveProperty('preview');
  });

  it('is never a 1080p clip, or one filmed at a plain 480p before this', async () => {
    for (const resolution of ['1080p', '480p', null]) expect(await filmed({ ...done, resolution })).not.toHaveProperty('preview');
  });
});

describe('driveAnimeStudioRun', () => {
  it('writes, charges the writer once, draws the frame, then films from it', async () => {
    const db = fakeDatabase();
    const run = await newRun(db);
    const deps = passDeps(db);

    let row = await drive(db, run.id, deps);
    expect(ledger.startAiUsageLedger).toHaveBeenCalledWith(db.client, expect.objectContaining({ cost: 2, idempotencyKey: `anime-studio:${run.id}:writer` }));
    expect(ledger.markAiUsageSucceeded).toHaveBeenCalledTimes(1);
    expect(deps.start).toHaveBeenCalledTimes(1);
    const frameStart = deps.start.mock.calls[0][0] as { body: Record<string, unknown>; request: Request };
    expect(frameStart.body).toMatchObject({
      kind: 'image', modelId: 'gpt-image-2', prompt: SCENE.framePrompt, catalogRevision: 'rev-1', expectedCostCredits: 10,
      idempotencyKey: animeStudioStartKey(run.id, 'frame', 1),
    });
    expect(frameStart.request.headers.get('idempotency-key')).toBe(animeStudioStartKey(run.id, 'frame', 1));
    expect(row).toMatchObject({ status: 'drawing', frame_generation_id: 'gen-image', locked_by: null });

    // The frame is stored: the run films from it.
    settle(db, 'gen-image', { status: 'succeeded', output_url: 'https://x.supabase.co/storage/v1/object/public/media/u/frame.png', cost: 10 });
    row = await drive(db, run.id, deps);
    const videoStart = deps.start.mock.calls[1][0] as { body: Record<string, unknown> };
    expect(videoStart.body).toMatchObject({
      kind: 'video', modelId: 'kling-4.5-preview', prompt: SCENE.brief, expectedCostCredits: 88,
      // The 480p film is the model's Preview, which can be made final in 1080p.
      settings: { aspectRatio: '16:9', resolution: 'preview', duration: 10 },
      inputs: [{ slot: 'startFrame', kind: 'image', url: 'https://x.supabase.co/storage/v1/object/public/media/u/frame.png', sourceGenerationId: 'gen-image' }],
    });
    expect(row).toMatchObject({ status: 'filming', video_generation_id: 'gen-video' });

    settle(db, 'gen-video', { status: 'succeeded', output_url: 'https://x.supabase.co/storage/v1/object/public/media/u/clip.mp4', cost: 88 });
    row = await drive(db, run.id, deps);
    expect(row).toMatchObject({ status: 'succeeded' });
    expect(deps.write).toHaveBeenCalledTimes(1);

    const dto = await toAnimeStudioRunDto(db.client, row!, { signMedia: deps.signMedia as never });
    expect(dto).toMatchObject({ status: 'succeeded', stageLabel: 'Ready', changeNote: null, video: { generationId: 'gen-video' } });
    // The DTO never carries the names the scene was written from, nor the brief.
    expect(JSON.stringify(dto)).not.toMatch(/One Punch Man|Luffy|One Piece|SHOT 1/);
  });

  it('rewrites after the film is refused, keeps its frame, and films again under a new key', async () => {
    const db = fakeDatabase();
    const run = await newRun(db);
    const deps = passDeps(db);
    await drive(db, run.id, deps);
    settle(db, 'gen-image', { status: 'succeeded', output_url: 'https://x/frame.png', cost: 10 });
    await drive(db, run.id, deps);
    settle(db, 'gen-video', { status: 'failed', error_message: describeProviderFailure('The input or output was flagged as sensitive.') });

    deps.start.mockImplementationOnce(async () => started(db, 'gen-video-2'));
    const row = await drive(db, run.id, deps);

    expect(deps.write).toHaveBeenCalledTimes(2);
    const rewriteCall = deps.write.mock.calls[1] as unknown as [{ rewrite: { level: number; redrawFrame: boolean; previous: AnimeStudioScene } }];
    expect(rewriteCall[0].rewrite).toMatchObject({ level: 1, redrawFrame: false, previous: { brief: SCENE.brief } });
    const restart = deps.start.mock.calls[2][0] as { body: Record<string, unknown> };
    expect(restart.body.kind).toBe('video');
    expect(restart.body.idempotencyKey).not.toBe(animeStudioStartKey(run.id, 'video', 1));
    expect(row).toMatchObject({ status: 'filming', rewrites_used: 1, frame_generation_id: 'gen-image', video_generation_id: 'gen-video-2' });
    // The writer is charged once for the run, never for a rewrite.
    expect(ledger.startAiUsageLedger).toHaveBeenCalledTimes(1);
  });

  it('waits out a busy provider without spending a try', async () => {
    const db = fakeDatabase();
    const run = await newRun(db);
    const deps = passDeps(db);
    deps.start.mockRejectedValueOnce(new GenerationServiceError('busy', 503, 'provider_busy'));
    const row = await drive(db, run.id, deps);
    expect(row).toMatchObject({ status: 'drawing', frame_generation_id: null, frame_try: 1 });
    expect(row!.busy_since).not.toBeNull();
    // The next pass sends the same start again.
    await drive(db, run.id, deps);
    const keys = deps.start.mock.calls.map((call) => (call[0] as { body: { idempotencyKey: string } }).body.idempotencyKey);
    expect(keys[0]).toBe(keys[1]);
  });

  it('stops for credits where it was, and fails a start whose price went up', async () => {
    const db = fakeDatabase();
    const run = await newRun(db);
    const deps = passDeps(db);
    deps.start.mockRejectedValueOnce(new GenerationServiceError('Insufficient credits', 402, 'insufficient_credits'));
    let row = await drive(db, run.id, deps);
    expect(row).toMatchObject({ status: 'needs_credits', resume_status: 'drawing' });

    const db2 = fakeDatabase();
    const run2 = await newRun(db2);
    const deps2 = passDeps(db2);
    deps2.start.mockRejectedValueOnce(new GenerationServiceError('The price of this run changed.', 409, 'cost_changed'));
    row = await drive(db2, run2.id, deps2);
    expect(row).toMatchObject({ status: 'failed', failure_reason: 'priceChanged' });
  });

  it('refunds the writer and ends the run when the writers stay down', async () => {
    const db = fakeDatabase();
    const run = await newRun(db);
    const deps = passDeps(db, { write: vi.fn(async () => { throw new Error('writers down'); }) });
    for (let pass = 0; pass < 3; pass += 1) await drive(db, run.id, deps);
    const row = db.tables.anime_studio_runs[0] as unknown as AnimeStudioRunRow;
    expect(row).toMatchObject({ status: 'failed', failure_reason: 'writer' });
    expect(ledger.refundAiUsageLedger).toHaveBeenCalledTimes(1);
    expect(ledger.markAiUsageSucceeded).not.toHaveBeenCalled();
  });

  it('follows a start that is held instead of failing the run (PR 1135 review)', async () => {
    const db = fakeDatabase();
    const run = await newRun(db);
    const held = Object.assign(new Error('A generation with this idempotency key is already starting. Retry shortly.'), {
      status: 409, code: 'GENERATION_START_IN_PROGRESS',
    });
    const deps = passDeps(db);
    deps.start.mockRejectedValueOnce(held);
    // The earlier send of this key left its generation: the run finds it by the key's hash.
    db.tables.generations.push({ id: 'gen-held', status: 'pending', output_url: null, error_message: null, cost: 10, user_id: USER, client_request_key_hash: 'any' });
    const original = db.client.from.bind(db.client);
    (db.client as unknown as { from: (table: string) => unknown }).from = (table: string) => {
      const query = original(table) as unknown as { eq: (column: string, value: unknown) => unknown };
      if (table !== 'generations') return query;
      const eq = query.eq.bind(query);
      query.eq = (column: string, value: unknown) => (column === 'client_request_key_hash' ? eq('id', 'gen-held') : eq(column, value));
      return query;
    };
    const row = await drive(db, run.id, deps);
    expect(row).toMatchObject({ status: 'drawing', frame_generation_id: 'gen-held', failure_reason: null });
  });

  it('starts at the catalog\'s current release, and ends as a price change only when a part costs more (PR 1135 review)', async () => {
    const db = fakeDatabase();
    const run = await newRun(db);
    const deps = passDeps(db, { quote: vi.fn(async () => ({ ...QUOTE, catalogRevision: 'rev-2' })) });
    await drive(db, run.id, deps);
    expect((deps.start.mock.calls[0][0] as { body: Record<string, unknown> }).body).toMatchObject({ catalogRevision: 'rev-2', expectedCostCredits: 10 });

    const db2 = fakeDatabase();
    const run2 = await newRun(db2);
    const dearer = passDeps(db2, { quote: vi.fn(async () => ({ ...QUOTE, frame: 12, total: 102, catalogRevision: 'rev-2' })) });
    const row = await drive(db2, run2.id, dearer);
    expect(dearer.start).not.toHaveBeenCalled();
    expect(row).toMatchObject({ status: 'failed', failure_reason: 'priceChanged' });
  });

  it('films the second rewrite without its frame and never draws a second one (PR 1135 review)', async () => {
    const db = fakeDatabase();
    const run = await newRun(db);
    const deps = passDeps(db, {
      write: vi.fn(async (input: { rewrite: { filmWithoutFrame?: boolean } | null }) => (
        input.rewrite?.filmWithoutFrame ? { ...SCENE, drawsFrame: false, filmWithoutFrame: true } : SCENE
      )),
    });
    await drive(db, run.id, deps);
    settle(db, 'gen-image', { status: 'succeeded', output_url: 'https://x/frame.png', cost: 10 });
    await drive(db, run.id, deps);
    const refusal = describeProviderFailure('The input or output was flagged as sensitive.');
    settle(db, 'gen-video', { status: 'failed', error_message: refusal });
    deps.start.mockImplementationOnce(async () => started(db, 'gen-video-2'));
    await drive(db, run.id, deps);
    settle(db, 'gen-video-2', { status: 'failed', error_message: refusal });
    deps.start.mockImplementationOnce(async () => started(db, 'gen-video-3'));
    const row = await drive(db, run.id, deps);

    const kinds = deps.start.mock.calls.map((call) => (call[0] as { body: { kind: string } }).body.kind);
    expect(kinds).toEqual(['image', 'video', 'video', 'video']);
    expect((deps.start.mock.calls[3][0] as { body: { inputs: unknown[] } }).body.inputs).toEqual([]);
    expect(row).toMatchObject({ status: 'filming', rewrites_used: 2, frame_generation_id: 'gen-image', changes: { frameDropped: true } });
  });

  it('films from the start frame to the end frame, and shows the writer both', async () => {
    const db = fakeDatabase();
    const run = await newRun(db, { startFrame: START_FRAME, endFrame: END_FRAME });
    const deps = passDeps(db, { write: vi.fn(async () => ({ ...SCENE, drawsFrame: false })) });
    const row = await drive(db, run.id, deps);

    expect(deps.write).toHaveBeenCalledWith(expect.objectContaining({
      givenFrameUrl: 'user/start.png?signed', givenEndFrameUrl: 'user/end.png?signed',
    }));
    expect(deps.start).toHaveBeenCalledTimes(1);
    expect((deps.start.mock.calls[0][0] as { body: Record<string, unknown> }).body).toMatchObject({
      kind: 'video',
      inputs: [{ slot: 'startFrame', kind: 'image', ...START_FRAME }, { slot: 'endFrame', kind: 'image', ...END_FRAME }],
    });
    expect(row).toMatchObject({ status: 'filming', draws_frame: false });
  });

  it('keeps both pictures through the first rewrite, drops both at the second and says so', async () => {
    const db = fakeDatabase();
    const run = await newRun(db, { startFrame: START_FRAME, endFrame: END_FRAME });
    const deps = passDeps(db, {
      write: vi.fn(async (input: { rewrite: { filmWithoutFrame?: boolean } | null }) => (
        { ...SCENE, drawsFrame: false, ...(input.rewrite?.filmWithoutFrame ? { filmWithoutFrame: true } : {}) }
      )),
    });
    await drive(db, run.id, deps);
    for (const [refused, next] of [['gen-video', 'gen-video-2'], ['gen-video-2', 'gen-video-3']]) {
      settle(db, refused, { status: 'failed', error_message: describeProviderFailure('The input or output was flagged as sensitive.') });
      deps.start.mockImplementationOnce(async () => started(db, next));
      await drive(db, run.id, deps);
    }
    const slots = deps.start.mock.calls.map((call) => (call[0] as { body: { inputs: Array<{ slot: string }> } }).body.inputs.map(({ slot }) => slot));
    expect(slots).toEqual([['startFrame', 'endFrame'], ['startFrame', 'endFrame'], []]);
    settle(db, 'gen-video-3', { status: 'succeeded', output_url: 'https://x/clip.mp4', cost: 88 });
    const row = await drive(db, run.id, deps);
    const dto = await toAnimeStudioRunDto(db.client, row!, { signMedia: deps.signMedia as never });
    expect(dto.changeNote).toContain('without the start and end frames');
  });

  it('says only the start frame was left out when that was the only picture', async () => {
    const db = fakeDatabase();
    const run = await newRun(db, { startFrame: START_FRAME });
    const deps = passDeps(db, {
      write: vi.fn(async (input: { rewrite: { filmWithoutFrame?: boolean } | null }) => (
        { ...SCENE, drawsFrame: false, ...(input.rewrite?.filmWithoutFrame ? { filmWithoutFrame: true } : {}) }
      )),
    });
    await drive(db, run.id, deps);
    for (const [refused, next] of [['gen-video', 'gen-video-2'], ['gen-video-2', 'gen-video-3']]) {
      settle(db, refused, { status: 'failed', error_message: describeProviderFailure('The input or output was flagged as sensitive.') });
      deps.start.mockImplementationOnce(async () => started(db, next));
      await drive(db, run.id, deps);
    }
    settle(db, 'gen-video-3', { status: 'succeeded', output_url: 'https://x/clip.mp4', cost: 88 });
    const row = await drive(db, run.id, deps);
    const dto = await toAnimeStudioRunDto(db.client, row!, { signMedia: deps.signMedia as never });
    expect(dto.changeNote).toContain('without the start frame,');
  });

  it.each(['user/start.png', 'user/end.png'])('writes and films nothing while %s cannot be read, then goes on with both (PR 1141 review)', async (unread) => {
    const db = fakeDatabase();
    const run = await newRun(db, { startFrame: START_FRAME, endFrame: END_FRAME });
    let readable = false;
    const deps = passDeps(db, {
      write: vi.fn(async () => ({ ...SCENE, drawsFrame: false })),
      signMedia: vi.fn(async (_client: unknown, url: string) => (readable || url !== unread ? `${url}?signed` : null)),
    });
    expect(await drive(db, run.id, deps)).toMatchObject({ status: 'writing', write_try: 1 });
    expect(deps.write).not.toHaveBeenCalled();
    expect(deps.start).not.toHaveBeenCalled();

    readable = true;
    expect(await drive(db, run.id, deps)).toMatchObject({ status: 'filming', write_try: 0 });
    expect(deps.write).toHaveBeenCalledWith(expect.objectContaining({
      givenFrameUrl: 'user/start.png?signed', givenEndFrameUrl: 'user/end.png?signed',
    }));
  });

  it('ends a run whose picture can never be read with the writer refunded and nothing filmed (PR 1141 review)', async () => {
    const db = fakeDatabase();
    const run = await newRun(db, { startFrame: START_FRAME });
    const deps = passDeps(db, { signMedia: vi.fn(async () => null) });
    for (let pass = 0; pass < 3; pass += 1) await drive(db, run.id, deps);
    expect(db.tables.anime_studio_runs[0]).toMatchObject({ status: 'failed', failure_reason: 'writer' });
    expect(ledger.refundAiUsageLedger).toHaveBeenCalledTimes(1);
    expect(deps.write).not.toHaveBeenCalled();
    expect(deps.start).not.toHaveBeenCalled();
  });

  it('waits for the pictures on a rewrite that films from them as well, and ends the run if they never come (PR 1141 review)', async () => {
    const db = fakeDatabase();
    const run = await newRun(db, { startFrame: START_FRAME, endFrame: END_FRAME });
    let readable = true;
    const deps = passDeps(db, {
      write: vi.fn(async () => ({ ...SCENE, drawsFrame: false })),
      signMedia: vi.fn(async (_client: unknown, url: string) => (readable ? `${url}?signed` : null)),
    });
    await drive(db, run.id, deps);
    readable = false;
    settle(db, 'gen-video', { status: 'failed', error_message: describeProviderFailure('The input or output was flagged as sensitive.') });
    for (let pass = 0; pass < 3; pass += 1) await drive(db, run.id, deps);
    expect(deps.write).toHaveBeenCalledTimes(1);
    expect(deps.start).toHaveBeenCalledTimes(1);
    expect(db.tables.anime_studio_runs[0]).toMatchObject({ status: 'failed', failure_reason: 'writer' });
    // The first scene was written, so its two credits stay; the refused film was refunded by its own start.
    expect(ledger.refundAiUsageLedger).not.toHaveBeenCalled();
  });

  it('films the last rewrite from words alone even when the pictures can no longer be read (PR 1141 review)', async () => {
    const db = fakeDatabase();
    const run = await newRun(db, { startFrame: START_FRAME, endFrame: END_FRAME });
    let readable = true;
    const deps = passDeps(db, {
      write: vi.fn(async (input: { rewrite: { filmWithoutFrame?: boolean } | null }) => (
        { ...SCENE, drawsFrame: false, ...(input.rewrite?.filmWithoutFrame ? { filmWithoutFrame: true } : {}) }
      )),
      signMedia: vi.fn(async (_client: unknown, url: string) => (readable ? `${url}?signed` : null)),
    });
    await drive(db, run.id, deps);
    for (const [refused, next] of [['gen-video', 'gen-video-2'], ['gen-video-2', 'gen-video-3']]) {
      readable = refused === 'gen-video';
      settle(db, refused, { status: 'failed', error_message: describeProviderFailure('The input or output was flagged as sensitive.') });
      deps.start.mockImplementationOnce(async () => started(db, next));
      await drive(db, run.id, deps);
    }
    expect(deps.write).toHaveBeenLastCalledWith(expect.objectContaining({ givenFrameUrl: null, givenEndFrameUrl: null }));
    expect((deps.start.mock.calls[2][0] as { body: { inputs: unknown[] } }).body.inputs).toEqual([]);
    expect(db.tables.anime_studio_runs[0]).toMatchObject({ status: 'filming', rewrites_used: 2 });
  });

  it('stops for credits with its busy wait cleared, and leaves a start too near the deadline to the next pass', async () => {
    const db = fakeDatabase();
    const run = await newRun(db);
    db.tables.anime_studio_runs[0].busy_since = new Date(Date.now() - 20 * 60_000).toISOString();
    const deps = passDeps(db);
    deps.start.mockRejectedValueOnce(new GenerationServiceError('Insufficient credits', 402, 'insufficient_credits'));
    const row = await drive(db, run.id, deps);
    expect(row).toMatchObject({ status: 'needs_credits', busy_since: null });

    const db2 = fakeDatabase();
    const run2 = await newRun(db2);
    let clock = Date.now();
    const late = passDeps(db2, {
      now: () => clock,
      // A script that takes most of the pass leaves too little of it for a start.
      write: vi.fn(async () => {
        clock += 460_000;
        return SCENE;
      }),
    });
    await driveAnimeStudioRun({ client: db2.client, runId: run2.id, lockedBy: 'late-pass', passEndsAt: clock + 500_000, force: true }, late as never);
    // The write fits; the start after it does not, and waits for the next pass with no delay.
    expect(late.write).toHaveBeenCalledTimes(1);
    expect(late.start).not.toHaveBeenCalled();
    expect(db2.tables.anime_studio_runs[0]).toMatchObject({ status: 'drawing', locked_by: null });
  });

  it('ends a run whose writer charge was lost with nothing charged, after waiting out a held one', async () => {
    const db = fakeDatabase();
    const run = await newRun(db);
    ledger.startAiUsageLedger.mockRejectedValueOnce(new ledger.AiUsageLedgerError('in progress', 409, 'AI_USAGE_IN_PROGRESS'));
    let row = await drive(db, run.id, passDeps(db));
    expect(row).toMatchObject({ status: 'writing', failure_reason: null });
    ledger.startAiUsageLedger.mockRejectedValueOnce(new ledger.AiUsageLedgerError('used', 409, 'AI_USAGE_KEY_ALREADY_USED'));
    row = await drive(db, run.id, passDeps(db));
    expect(row).toMatchObject({ status: 'failed', failure_reason: 'writer' });
  });

  it('follows a reused key\'s live generation instead of starting a second one (PR 1135 re-check)', async () => {
    const db = fakeDatabase();
    const run = await newRun(db);
    const deps = passDeps(db);
    deps.start.mockRejectedValueOnce(Object.assign(new Error('Idempotency key reused'), { status: 409, code: 'IDEMPOTENCY_KEY_REUSED' }));
    db.tables.generations.push({ id: 'gen-first-send', status: 'processing', output_url: null, error_message: null, cost: 10 });
    const original = db.client.from.bind(db.client);
    (db.client as unknown as { from: (table: string) => unknown }).from = (table: string) => {
      const query = original(table) as unknown as { eq: (column: string, value: unknown) => unknown };
      if (table !== 'generations') return query;
      const eq = query.eq.bind(query);
      query.eq = (column: string, value: unknown) => (column === 'client_request_key_hash' ? eq('id', 'gen-first-send') : column === 'user_id' ? query : eq(column, value));
      return query;
    };
    const row = await drive(db, run.id, deps);
    expect(row).toMatchObject({ frame_generation_id: 'gen-first-send', frame_try: 1 });
    expect(deps.start).toHaveBeenCalledTimes(1);
  });

  it('leaves a write to the cron when the webhook drain drives a run (PR 1135 re-check)', async () => {
    const db = fakeDatabase();
    const run = await newRun(db);
    const deps = passDeps(db);
    await drive(db, run.id, deps);
    settle(db, 'gen-image', { status: 'succeeded', output_url: 'https://x/frame.png', cost: 10 });
    await drive(db, run.id, deps);
    settle(db, 'gen-video', { status: 'failed', error_message: describeProviderFailure('The input or output was flagged as sensitive.') });
    db.tables.anime_studio_runs[0].next_attempt_at = new Date(Date.now() - 1000).toISOString();
    await processAnimeStudioRuns({ client: db.client, lockedBy: 'drain', passEndsAt: Date.now() + 270_000, statuses: ['drawing', 'filming'], noWrites: true }, deps as never);
    expect(deps.write).toHaveBeenCalledTimes(1);
    expect(db.tables.anime_studio_runs[0]).toMatchObject({ status: 'writing', locked_by: null });
  });

  it('rewrites a film over the run\'s own frame, whatever the new casting says (PR 1135 re-check)', async () => {
    const db = fakeDatabase();
    const run = await newRun(db);
    const deps = passDeps(db);
    await drive(db, run.id, deps);
    settle(db, 'gen-image', { status: 'succeeded', output_url: 'https://x/frame.png', cost: 10 });
    await drive(db, run.id, deps);
    settle(db, 'gen-video', { status: 'failed', error_message: describeProviderFailure('The input or output was flagged as sensitive.') });
    await drive(db, run.id, deps);
    const rewriteInput = deps.write.mock.calls[1] as unknown as [{ runHasFrame?: boolean }];
    expect(rewriteInput[0].runHasFrame).toBe(true);
  });

  it('never takes a run another live pass holds', async () => {
    const db = fakeDatabase();
    const run = await newRun(db);
    db.tables.anime_studio_runs[0].locked_at = new Date().toISOString();
    db.tables.anime_studio_runs[0].locked_by = 'other-pass';
    const deps = passDeps(db);
    expect(await drive(db, run.id, deps)).toBeNull();
    expect(deps.write).not.toHaveBeenCalled();
  });
});
