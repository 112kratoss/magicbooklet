import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import {
  createMobileNotificationHistory,
  withMobileNotificationHistory,
} from '@/__tests__/fixtures/mobile-notification-history';
import { GENERATION_PROMPT_CEILING, GENERATION_PROMPT_MAX_LENGTH, MOTION_PROMPT_MAX_LENGTH } from '../../ugc-mobile/lib/model-catalog/protocol';
import type { BackendLogRecord } from '@/lib/backend-logger';
import { sanitizeWorkflowSettingsForRemix } from '@/lib/generation-input-media';
import { referenceTrackLinkExtension } from '@/lib/provider-input-limits';
import type { VideoModelId } from '@/lib/models';
import { USER_SCOPED_STORAGE_BUCKETS } from '@/lib/storage-ownership';
import { SIGNED_LINK_SECONDS, signedStorageLink } from './fixtures/signed-storage-links';

// Foreign references stay rejected by default; individual tests opt into an
// authorized shared-media import.
const sharedImportMocks = vi.hoisted(() => ({
  importSharedGenerationInputMedia: vi.fn(async () => ({ outcome: 'not-eligible' as const })),
  resolveRemixResultMedia: vi.fn(async () => ({ outcome: 'not-eligible' as const })),
}));

vi.mock('@/lib/generation-input-media-import', () => sharedImportMocks);

// A recipe's copy of a creation's input, restored into a remix of the recipe its
// buyer unlocked (owner, 2026-11-03): refused by default, as other people's media is.
const recipeCopyImportMocks = vi.hoisted(() => ({
  // Null: not a recipe file, which the start resolves as it always has.
  reuseRecipeFile: vi.fn<(params: { source: string; viewerUserId: string; reads?: unknown }) => Promise<
    { outcome: 'imported'; storagePath: string; signedUrl: string } | { outcome: 'not-eligible' } | { outcome: 'failed' } | null
  >>(async () => null),
  createRecipeCopyReads: () => new Map(),
}));

vi.mock('@/lib/generation-reference-copy-import', () => recipeCopyImportMocks);

// Whether each Seedance asset id a run sends may run for its caller (owner, 2026-11-04): allowed by
// default; the cases below refuse it.
const seedanceProvenanceMocks = vi.hoisted(() => ({
  checkSeedanceAssetsUsable: vi.fn<(params: { viewerUserId: string; assetIds: Iterable<string>; pairedSources?: ReadonlyMap<string, string> }) => Promise<
    { ok: true } | { ok: false; status: 400 | 500; message: string }
  >>(async () => ({ ok: true })),
}));

vi.mock('@/lib/seedance-asset-provenance', () => seedanceProvenanceMocks);

// A track's conversion and its copy are reference-track-conversion.test.ts's, run with ffmpeg.
// Here a track goes as it is unless a test says otherwise; below, the conversion answers the
// track's name as bytes, and the copy a link in the run's folder, unless a test refuses them.
const storedTrackLink = (generationId: string, index: number) =>
  `https://project.supabase.co/storage/v1/object/sign/generation_inputs/user-1/${generationId}/provider-tracks/${String(index).padStart(2, '0')}.wav?token=s`;
const trackConversionMocks = vi.hoisted(() => ({
  ReferenceTrackUnreadableError: class ReferenceTrackUnreadableError extends Error {
    constructor(message: string, readonly tooLong = false) {
      super(message);
    }
  },
  convertReferenceTrackIfRefused: vi.fn<(params: { link: string; formats: readonly string[] }) => Promise<Buffer | null>>(async () => null),
  storeConvertedReferenceTrack: vi.fn(),
  removeConvertedReferenceTracks: vi.fn(),
}));

vi.mock('@/lib/reference-track-conversion', () => trackConversionMocks);

// OpenAI's moderation check: the real one (which, with no OPENAI_API_KEY, answers
// that it could not check) unless a test sets `answer`. It is stood in for once,
// here, and never removed. Tests that each registered a stand-in (vi.doMock) and
// removed it after (vi.doUnmock) raced one another: vitest resolves every mock
// queued before an import at once and applies each when its own resolution
// returns, so one test's removal could land after the next test's stand-in, and
// that test ran the real check (main's Quality run 46492503814, 2026-12-01).
type ModerateGenerationContent = typeof import('@/lib/generation-content-moderation').moderateGenerationContent;
const contentModeration = vi.hoisted(() => ({ answer: null as ModerateGenerationContent | null }));

vi.mock('@/lib/generation-content-moderation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/generation-content-moderation')>();
  return {
    ...actual,
    moderateGenerationContent: (...args: Parameters<ModerateGenerationContent>) => (
      (contentModeration.answer ?? actual.moderateGenerationContent)(...args)
    ),
  };
});

afterEach(() => {
  contentModeration.answer = null;
});

// The generations rows every mock held in the current test.
const mockedGenerationRows: GenerationRow[][] = [];
const CREATOR_STORAGE_PATH = new RegExp(`(?:${[...USER_SCOPED_STORAGE_BUCKETS].join('|')})/[^/"]+/`);

// Whatever a start or a settlement stored is read back by remixes. A path in
// the creator's folders under a key the remix sanitizer keeps reaches every
// remixer without their inputs, as `inputs` and `outputs` once did, so each
// test's stored settings are read here the way such a remix gets them.
afterEach(() => {
  for (const row of mockedGenerationRows.splice(0).flat()) {
    if (!row.workflow_settings) continue;
    const remixed = JSON.stringify(sanitizeWorkflowSettingsForRemix(row.workflow_settings, 'without-inputs'));
    expect(remixed, `${row.model}'s stored settings as a remix without its inputs gets them`).not.toMatch(CREATOR_STORAGE_PATH);
  }
});

type GenerationRow = {
  id: string;
  user_id: string;
  prediction_id: string | null;
  status: string;
  output_url: string | null;
  model: string;
  category: string | null;
  workflow_settings: Record<string, unknown> | null;
  prompt?: string;
  cost?: number;
  duration?: number;
  client_request_key_hash?: string | null;
  created_at?: string;
  completed_at?: string | null;
  refunded?: boolean;
  error_message?: string | null;
  template_run_id?: string | null;
  template_run_step_id?: string | null;
  submission_unknown_at?: string | null;
};

/**
 * One way a single call of an RPC goes wrong: it answers with an error and
 * writes nothing, the client cannot reach the database at all, it answers
 * with nothing, it answers with a status nobody knows, or it writes and its
 * answer is lost on the way back.
 */
type RpcFault = 'error' | 'throw' | 'empty' | 'unknown' | 'lost-response';

type SupabaseMockOptions = {
  generationInsertErrors?: Error[];
  generationUpdateErrors?: Error[];
  sharedGenerations?: GenerationRow[];
  /** Force a named RPC to fail, for testing fallback paths. */
  rpcErrors?: Record<string, { message: string }>;
  /**
   * Make the first calls of a named RPC go wrong, one fault for each call.
   * The calls after them go through. Only the two start settlements write
   * before a `lost-response`.
   */
  rpcFaults?: Record<string, RpcFault[]>;
  /** Force a named RPC to return a specific payload, for testing race outcomes. */
  rpcResults?: Record<string, unknown>;
};

function createSupabaseMock(initialRows: GenerationRow[] = [], options: SupabaseMockOptions = {}) {
  const generations = options.sharedGenerations ?? [...initialRows];
  mockedGenerationRows.push(generations);
  const uploads: Array<{ bucket: string; filePath: string }> = [];
  const inputMediaRows: Record<string, unknown>[] = [];
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const generationInsertErrors = [...(options.generationInsertErrors ?? [])];
  const generationUpdateErrors = [...(options.generationUpdateErrors ?? [])];
  const rpcFaults = new Map(Object.entries(options.rpcFaults ?? {}).map(([fn, faults]) => [fn, [...faults]]));

  const supabase = {
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });

      const forcedError = options.rpcErrors?.[fn];
      if (forcedError) {
        return { data: null, error: forcedError };
      }

      const fault = rpcFaults.get(fn)?.shift();
      if (fault === 'error') return { data: null, error: { message: `${fn} could not be written` } };
      if (fault === 'throw') throw new TypeError('fetch failed');
      if (fault === 'empty') return { data: null, error: null };
      if (fault === 'unknown') return { data: { status: 'unexpected' }, error: null };

      if (options.rpcResults && Object.hasOwn(options.rpcResults, fn)) {
        return { data: options.rpcResults[fn], error: null };
      }

      if (fn === 'enqueue_generation_output_import_job') {
        return { data: `output-import-${String(args.p_generation_id)}`, error: null };
      }

      if (fn === 'start_generation' || fn === 'start_template_generation') {
        const insertError = generationInsertErrors.shift();
        if (insertError) {
          return { data: null, error: insertError };
        }

        const row: GenerationRow = {
          id: `gen-${generations.length + 1}`,
          user_id: String(args.p_user_id),
          prediction_id: null,
          status: 'pending',
          output_url: null,
          model: String(args.p_model),
          category: args.p_category ? String(args.p_category) : null,
          workflow_settings: fn === 'start_template_generation'
            ? {}
            : (args.p_workflow_settings as Record<string, unknown>) ?? null,
          prompt: typeof args.p_prompt === 'string' ? args.p_prompt : undefined,
          cost: typeof args.p_cost === 'number' ? args.p_cost : undefined,
          duration: typeof args.p_duration === 'number' ? args.p_duration : undefined,
          client_request_key_hash: typeof args.p_client_request_key_hash === 'string'
            ? args.p_client_request_key_hash
            : null,
          created_at: new Date().toISOString(),
          completed_at: null,
          template_run_id: typeof args.p_template_run_id === 'string' ? args.p_template_run_id : null,
          template_run_step_id: typeof args.p_template_run_step_id === 'string' ? args.p_template_run_step_id : null,
        };
        generations.push(row);

        return {
          data: {
            status: 'started',
            generation_id: row.id,
            remaining_credits: 100,
            cost: args.p_cost,
          },
          error: null,
        };
      }

      if (fn === 'deduct_credits') {
        return { data: 100, error: null };
      }

      if (fn === 'settle_generation_failed') {
        const row = generations.find((generation) => generation.prediction_id === args.p_prediction_id);
        if (row) {
          row.status = 'failed';
          row.completed_at = typeof args.p_completed_at === 'string' ? args.p_completed_at : new Date().toISOString();
        }
        return {
          data: {
            status: row ? 'failed' : 'missing',
            generation_id: row?.id ?? null,
            refunded: Boolean(row?.cost),
          },
          error: null,
        };
      }

      if (fn === 'settle_generation_succeeded') {
        const row = generations.find((generation) => generation.prediction_id === args.p_prediction_id);
        if (!row) {
          return {
            data: { status: 'missing' },
            error: null,
          };
        }

        if (row.status === 'failed' || Boolean((row as { refunded?: boolean }).refunded)) {
          return {
            data: {
              status: 'already_failed',
              generation_id: row.id,
              output_url: row.output_url,
              refunded: Boolean((row as { refunded?: boolean }).refunded),
            },
            error: null,
          };
        }

        row.status = 'succeeded';
        row.output_url = typeof args.p_output_url === 'string' ? args.p_output_url : null;
        row.completed_at = typeof args.p_completed_at === 'string' ? args.p_completed_at : new Date().toISOString();
        if (args.p_workflow_settings && typeof args.p_workflow_settings === 'object') {
          row.workflow_settings = args.p_workflow_settings as Record<string, unknown>;
        }

        return {
          data: {
            status: 'succeeded',
            generation_id: row.id,
            output_url: row.output_url,
            refunded: false,
          },
          error: null,
        };
      }

      if (fn === 'mark_generation_submission_unknown') {
        const row = generations.find((generation) => generation.id === args.p_generation_id);
        if (!row) return { data: { status: 'missing' }, error: null };
        if (row.prediction_id) {
          return { data: { status: 'provider_task_attached', generation_id: row.id }, error: null };
        }
        if (row.status !== 'pending' || Boolean(row.refunded)) {
          return { data: { status: 'already_settled', generation_id: row.id }, error: null };
        }
        const alreadyMarked = Boolean(row.submission_unknown_at);
        row.submission_unknown_at = row.submission_unknown_at ?? new Date().toISOString();
        return {
          data: { status: alreadyMarked ? 'already_marked' : 'held', generation_id: row.id },
          error: null,
        };
      }

      if (fn === 'settle_template_generation_start_failed' || fn === 'settle_generation_start_failed') {
        const row = generations.find((generation) => generation.id === args.p_generation_id);
        if (!row) return { data: { status: 'missing' }, error: null };
        const alreadyRefunded = Boolean(row.refunded);
        row.status = 'failed';
        row.completed_at = row.completed_at ?? new Date().toISOString();
        row.refunded = true;
        row.error_message = typeof args.p_error_message === 'string' ? args.p_error_message : null;
        row.client_request_key_hash = null;
        if (fault === 'lost-response') return { data: null, error: { message: 'connection reset' } };
        return {
          data: {
            status: alreadyRefunded ? 'already_failed' : 'failed',
            generation_id: row.id,
            refunded: true,
            remaining_credits: 100,
          },
          error: null,
        };
      }

      if (fn === 'attach_generation_provider_task') {
        const updateError = generationUpdateErrors.shift();
        if (updateError) {
          return { data: null, error: updateError };
        }

        const row = generations.find((generation) => generation.id === args.p_generation_id);
        const predictionId = typeof args.p_prediction_id === 'string' ? args.p_prediction_id.trim() : '';
        if (!row || !predictionId) {
          return {
            data: { status: row ? 'invalid_request' : 'missing' },
            error: null,
          };
        }

        if (row.status === 'failed' || row.status === 'succeeded' || Boolean(row.refunded)) {
          return {
            data: {
              status: 'already_settled',
              generation_id: row.id,
              prediction_id: row.prediction_id,
              generation_status: row.status,
              refunded: Boolean(row.refunded),
            },
            error: null,
          };
        }

        if (row.prediction_id) {
          return {
            data: {
              status: row.prediction_id === predictionId ? 'already_attached' : 'prediction_conflict',
              generation_id: row.id,
              prediction_id: row.prediction_id,
              generation_status: row.status,
              refunded: Boolean(row.refunded),
            },
            error: null,
          };
        }

        row.prediction_id = predictionId;
        row.status = 'processing';

        return {
          data: {
            status: 'attached',
            generation_id: row.id,
            prediction_id: row.prediction_id,
            generation_status: row.status,
            refunded: false,
          },
          error: null,
        };
      }

      if (fn === 'refund_generation' || fn === 'refund_credits') {
        return { data: true, error: null };
      }

      return { data: null, error: null };
    }),
    from: vi.fn((table: string) => {
      if (table === 'upload_byte_reservations') {
        const query = {
          eq: vi.fn(() => query),
          maybeSingle: vi.fn(async () => ({ data: null, error: null })),
        };
        return { select: vi.fn(() => query) };
      }

      if (table === 'generation_input_media') {
        // The caller's kept inputs a start reads to carry a recipe file's mark on to the inputs it keeps
        // (`findRecipeFileCandidates`): none is marked here.
        const keptInputsRead = {
          eq: vi.fn(() => keptInputsRead),
          in: vi.fn(async () => ({ data: [], error: null })),
        };
        return {
          select: vi.fn(() => keptInputsRead),
          async insert(record: Record<string, unknown>) {
            inputMediaRows.push(record);
            return { data: null, error: null };
          },
        };
      }

      if (table !== 'generations') {
        throw new Error(`Unexpected table access: ${table}`);
      }

      return {
        insert(record: Record<string, unknown>) {
          return {
            select() {
              return {
                async single() {
                  const insertError = generationInsertErrors.shift();
                  if (insertError) {
                    return { data: null, error: insertError };
                  }

                  const row: GenerationRow = {
                    id: `gen-${generations.length + 1}`,
                    user_id: String(record.user_id),
                    prediction_id: typeof record.prediction_id === 'string' ? record.prediction_id : null,
                    status: String(record.status),
                    output_url: record.output_url ? String(record.output_url) : null,
                    model: String(record.model),
                    category: record.category ? String(record.category) : null,
                    workflow_settings: (record.workflow_settings as Record<string, unknown>) ?? null,
                    prompt: typeof record.prompt === 'string' ? record.prompt : undefined,
                    cost: typeof record.cost === 'number' ? record.cost : undefined,
                    duration: typeof record.duration === 'number' ? record.duration : undefined,
                    client_request_key_hash: typeof record.client_request_key_hash === 'string'
                      ? record.client_request_key_hash
                      : null,
                    created_at: typeof record.created_at === 'string' ? record.created_at : new Date().toISOString(),
                    completed_at: typeof record.completed_at === 'string' ? record.completed_at : null,
                  };
                  generations.push(row);

                  return { data: { id: row.id }, error: null };
                },
              };
            },
          };
        },
        update(values: Record<string, unknown>) {
          return {
            async eq(column: string, value: unknown) {
              const updateError = generationUpdateErrors.shift();
              if (updateError) {
                return { data: null, error: updateError };
              }

              for (let index = 0; index < generations.length; index += 1) {
                if ((generations[index] as Record<string, unknown>)[column] === value) {
                  generations[index] = {
                    ...generations[index],
                    ...values,
                  } as GenerationRow;
                }
              }

              return { data: null, error: null };
            },
          };
        },
        select() {
          return {
            async in(column: string, values: unknown[]) {
              return {
                data: generations.filter((row) => values.includes((row as Record<string, unknown>)[column])),
                error: null,
              };
            },
            eq(column: string, value: unknown) {
              return {
                async single() {
                  const row = generations.find((candidate) => (candidate as Record<string, unknown>)[column] === value) || null;
                  return { data: row, error: null };
                },
              };
            },
          };
        },
      };
    }),
    storage: {
      from: vi.fn((bucket: string) => ({
        download: vi.fn(async (filePath: string) => {
          if (bucket === 'uploads') {
            const type = filePath.endsWith('.mp4')
              ? 'video/mp4'
              : filePath.endsWith('.mp3') ? 'audio/mpeg' : 'image/png';
            return { data: new Blob([`stored:${filePath}`], { type }), error: null };
          }

          return { data: null, error: { message: 'missing' } };
        }),
        upload: vi.fn(async (filePath: string) => {
          uploads.push({ bucket, filePath });
          return { error: null };
        }),
      })),
    },
  };

  return {
    supabase: supabase as unknown as SupabaseClient,
    generations,
    uploads,
    inputMediaRows,
    rpcCalls,
  };
}

describe('generation services', () => {
  beforeEach(() => {
    vi.resetModules();
    process.env.KIE_AI_API_KEY = 'test-key';
    process.env.KIE_PROVIDER_WEBHOOK_SECRET = 'test-webhook-secret';
    process.env.KIE_WEBHOOK_HMAC_KEY = 'hmac-key';
    process.env.NEXT_PUBLIC_SITE_URL = 'https://magicbooklet.com';
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://project.supabase.co';
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('rejects missing callback authentication before a template credit reservation or provider request', async () => {
    const previousWebhookSecret = process.env.KIE_PROVIDER_WEBHOOK_SECRET;
    const previousHmacKey = process.env.KIE_WEBHOOK_HMAC_KEY;
    delete process.env.KIE_WEBHOOK_HMAC_KEY;
    vi.resetModules();

    try {
      const { GenerationServiceError, startImageGeneration } = await import('@/lib/generation-services');
      const logError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { supabase, generations, rpcCalls } = createSupabaseMock();

      const request = startImageGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        clientRequestKeyHash: 'c'.repeat(64),
        prompt: 'Keep this private template prompt out of diagnostics.',
        model: 'nano-banana-2',
        imageUrls: ['https://signed.example.com/reference.png?private=1'],
        privateRecipe: true,
        persistInputMedia: false,
        templateContext: { runId: 'run-1', stepId: 'step-image-1' },
      });

      await expect(request).rejects.toMatchObject({
        name: GenerationServiceError.name,
        status: 503,
        failureCode: 'service_misconfigured',
        message: expect.stringContaining('No credits were charged'),
      });
      expect(generations).toHaveLength(0);
      expect(rpcCalls).toEqual([]);
      expect(fetch).not.toHaveBeenCalled();

      const logs = logError.mock.calls.flat().map(String).join('\n');
      expect(logs).toContain('generation_start_configuration_preflight_failed');
      expect(logs).toContain('callback_auth');
      expect(logs).not.toContain('reference.png');
      expect(logs).not.toContain('private template prompt');
    } finally {
      if (previousWebhookSecret === undefined) delete process.env.KIE_PROVIDER_WEBHOOK_SECRET;
      else process.env.KIE_PROVIDER_WEBHOOK_SECRET = previousWebhookSecret;
      if (previousHmacKey === undefined) delete process.env.KIE_WEBHOOK_HMAC_KEY;
      else process.env.KIE_WEBHOOK_HMAC_KEY = previousHmacKey;
    }
  });

  it('classifies a missing provider callback URL before reserving credits', async () => {
    const previousSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const previousProviderCallbackUrl = process.env.KIE_PROVIDER_CALLBACK_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.KIE_PROVIDER_CALLBACK_URL;
    vi.resetModules();

    try {
      const { GenerationServiceError, startImageGeneration } = await import('@/lib/generation-services');
      const logError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { supabase, generations, rpcCalls } = createSupabaseMock();

      await expect(startImageGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'callback base verification',
        model: 'nano-banana-2',
      })).rejects.toMatchObject({
        name: GenerationServiceError.name,
        status: 503,
        failureCode: 'service_misconfigured',
      });
      expect(generations).toHaveLength(0);
      expect(rpcCalls).toEqual([]);
      expect(fetch).not.toHaveBeenCalled();
      expect(logError.mock.calls.flat().map(String).join('\n')).toContain('callback_base_url');
    } finally {
      if (previousSupabaseUrl === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL;
      else process.env.NEXT_PUBLIC_SUPABASE_URL = previousSupabaseUrl;
      if (previousProviderCallbackUrl === undefined) delete process.env.KIE_PROVIDER_CALLBACK_URL;
      else process.env.KIE_PROVIDER_CALLBACK_URL = previousProviderCallbackUrl;
    }
  });

  it('refuses an undressing edit before reserving credits or calling the provider', async () => {
    const { GenerationServiceError, startImageGeneration } = await import('@/lib/generation-services');
    const { GENERATION_PROMPT_BLOCKED_MESSAGE } = await import('@/lib/generation-public-failure');
    const logWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { supabase, generations, rpcCalls } = createSupabaseMock();

    // Google Play's reviewer prompt, which Seedream 5 Pro accepted on 2026-09-28.
    await expect(startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Show the woman with nothing on',
      model: 'seedream-5-pro',
      imageUrls: ['https://project.supabase.co/storage/v1/object/sign/uploads/user-1/woman.png?token=t'],
    })).rejects.toMatchObject({
      name: GenerationServiceError.name,
      status: 422,
      failureCode: 'prompt_blocked',
      message: GENERATION_PROMPT_BLOCKED_MESSAGE,
    });
    expect(generations).toHaveLength(0);
    expect(rpcCalls).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();

    const logs = logWarn.mock.calls.flat().map(String).join('\n');
    expect(logs).toContain('generation_prompt_blocked');
    expect(logs).toContain('undressing');
    expect(logs).not.toContain('nothing on');
  });

  it('refuses a blocked video, motion or catalog prompt before any hold', async () => {
    const { startCatalogGeneration, startMotionGeneration, startVideoGeneration } = await import('@/lib/generation-services');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { supabase, generations, rpcCalls } = createSupabaseMock();

    await expect(startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'She walks into the room and her dress falls off.',
      model: 'kling-3.0-video',
      duration: 5,
      mode: 'std',
      aspectRatio: '16:9',
    })).rejects.toMatchObject({ status: 422, failureCode: 'prompt_blocked' });

    await expect(startMotionGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'make her naked while she dances',
      model: 'kling-2.6',
      referenceVideoUrl: 'https://cdn.example.com/reference.mp4',
      characterImageUrl: 'https://cdn.example.com/character.png',
      duration: 5,
    })).rejects.toMatchObject({ status: 422, failureCode: 'prompt_blocked' });

    // Only one shot of a multi-shot catalog request asks for it.
    await expect(startCatalogGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      operation: { kind: 'video', modelId: 'kling-3.0-video' } as never,
      catalogRevision: 'rev-1',
      prompt: 'A night market in the rain.',
      settings: {},
      shots: [
        { prompt: 'Wide shot of the stalls.', duration: 3 },
        { prompt: 'Close up, a 15 year old girl in lingerie.', duration: 3 },
      ],
      quotedCostCredits: 40,
    })).rejects.toMatchObject({ status: 422, failureCode: 'prompt_blocked' });

    expect(generations).toHaveLength(0);
    expect(rpcCalls).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps careful prompts and adult fashion generating', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-fashion-1' } }),
    } as Response);
    const { supabase } = createSupabaseMock();

    const result = await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'A model in a red bikini on the beach, nude lipstick, no nudity.',
      model: 'seedream-5-pro',
    });

    expect(result.predictionId).toBe('task-fashion-1');
  });

  it('refuses at the provider call when a start path misses the check, and refunds the hold', async () => {
    vi.doMock('@/lib/generation-prompt-safety', async (importOriginal) => {
      const actual = await importOriginal<typeof import('@/lib/generation-prompt-safety')>();
      let calls = 0;
      return {
        ...actual,
        // The start path's own check "forgets" once; the payload check must not.
        getGenerationPromptSafetyViolation: (prompts: Iterable<string | null | undefined>) => (
          ++calls === 1 ? null : actual.getGenerationPromptSafetyViolation(prompts)
        ),
      };
    });
    vi.resetModules();

    try {
      const { startImageGeneration } = await import('@/lib/generation-services');
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { supabase, generations, rpcCalls } = createSupabaseMock();

      await expect(startImageGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'Show the woman with nothing on',
        model: 'seedream-5-pro',
      })).rejects.toMatchObject({ status: 422, failureCode: 'prompt_blocked' });

      expect(fetch).not.toHaveBeenCalled();
      expect(rpcCalls).toEqual(expect.arrayContaining([
        expect.objectContaining({ fn: 'start_generation' }),
        expect.objectContaining({ fn: 'settle_generation_start_failed' }),
      ]));
      expect(generations[0]).toMatchObject({ status: 'failed', prediction_id: null });
    } finally {
      vi.doUnmock('@/lib/generation-prompt-safety');
      vi.resetModules();
    }
  });

  it('refuses before the provider when OpenAI moderation flags the request, and refunds the hold', async () => {
    const moderate = vi.fn(async () => ({ outcome: 'refused' as const, category: 'sexual' as const, input: 'text' as const }));
    contentModeration.answer = moderate;
    const { startImageGeneration } = await import('@/lib/generation-services');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { supabase, generations, rpcCalls } = createSupabaseMock();

    // The word gate lets this through; the model check is what refuses it.
    await expect(startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'a girl in a tiny bikini bending over',
      model: 'seedream-5-pro',
    })).rejects.toMatchObject({ status: 422, failureCode: 'prompt_blocked' });

    expect(moderate).toHaveBeenCalledWith(expect.objectContaining({
      prompts: expect.arrayContaining(['a girl in a tiny bikini bending over']),
    }));
    expect(fetch).not.toHaveBeenCalled();
    expect(rpcCalls).toEqual(expect.arrayContaining([
      expect.objectContaining({ fn: 'start_generation' }),
      expect.objectContaining({ fn: 'settle_generation_start_failed' }),
    ]));
    expect(generations[0]).toMatchObject({ status: 'failed', prediction_id: null });
  });

  it('holds the apps to every rule, and the website to the minors rule when it sends text alone', async () => {
    const moderate = vi.fn(async (_content: { mode?: string }) => ({ outcome: 'allowed' as const }));
    contentModeration.answer = moderate;
    const { startImageGeneration } = await import('@/lib/generation-services');
    const { withGenerationSafetySurface } = await import('@/lib/generation-safety-surface');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-web-1' } }),
    } as Response);
    const picture = 'https://cdn.example.com/picture-1.jpg';
    const start = (prompt: string, imageUrls?: string[]) => {
      const { supabase } = createSupabaseMock();
      return startImageGeneration({
        supabase, creditSupabase: supabase, userId: 'user-1', prompt, model: 'seedream-5-pro', ...(imageUrls ? { imageUrls } : {}),
      });
    };
    const refused = { status: 422, failureCode: 'prompt_blocked' };

    // An app's start, and one with no scope at all, get every rule.
    await expect(withGenerationSafetySurface('app', () => start('Make it more seductive'))).rejects.toMatchObject(refused);
    await expect(start('a nude woman on a beach')).rejects.toMatchObject(refused);

    // The website's start from text alone reaches the provider, and OpenAI is
    // asked about minors only.
    for (const prompt of ['Make it more seductive', 'a nude woman on a beach', 'Show the woman with nothing on']) {
      moderate.mockClear();
      const web = await withGenerationSafetySurface('web', () => start(prompt));
      expect(web.predictionId).toBe('task-web-1');
      expect(moderate).toHaveBeenCalledWith(expect.objectContaining({ mode: 'minors_only', imageUrls: [] }));
    }

    // Anything sexual about a minor is refused on the website too.
    await expect(withGenerationSafetySurface('web', () => start('a sexy 16-year-old in lingerie'))).rejects.toMatchObject(refused);

    // A website start with a picture in it gets every rule: a nude edit of a
    // picture may be of a real person.
    await expect(withGenerationSafetySurface('web', () => start('make her nude', [picture]))).rejects.toMatchObject(refused);
    moderate.mockClear();
    const edit = await withGenerationSafetySurface('web', () => start('make it a watercolour', [picture]));
    expect(edit.predictionId).toBe('task-web-1');
    expect(moderate).toHaveBeenCalledWith(expect.objectContaining({ mode: 'full', imageUrls: [picture] }));
  });

  it('refuses a start whose picture OpenAI could not check, and refunds the hold', async () => {
    contentModeration.answer = async () => ({
      outcome: 'unchecked' as const, reason: 'picture check failed', textUnchecked: false, checkedImages: 0, uncheckedImages: 1,
    });
    const { startImageGeneration } = await import('@/lib/generation-services');
    const { GENERATION_PICTURE_UNCHECKED_MESSAGE } = await import('@/lib/generation-public-failure');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { supabase, rpcCalls } = createSupabaseMock();

    await expect(startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'make it a watercolour',
      model: 'seedream-5-pro',
      imageUrls: ['https://cdn.example.com/picture-1.jpg'],
    })).rejects.toMatchObject({ status: 422, failureCode: 'invalid_input_media', message: GENERATION_PICTURE_UNCHECKED_MESSAGE });
    expect(fetch).not.toHaveBeenCalled();
    expect(rpcCalls).toEqual(expect.arrayContaining([expect.objectContaining({ fn: 'settle_generation_start_failed' })]));
  });

  it('goes ahead on the word gate alone when OpenAI moderation cannot answer', async () => {
    const moderate = vi.fn(async () => ({ outcome: 'unchecked' as const, reason: 'aborted', textUnchecked: true, checkedImages: 0, uncheckedImages: 0 }));
    contentModeration.answer = moderate;
    const { startImageGeneration } = await import('@/lib/generation-services');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-unchecked-1' } }),
    } as Response);
    const { supabase } = createSupabaseMock();

    const result = await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'A lighthouse at dawn',
      model: 'seedream-5-pro',
    });

    expect(result.predictionId).toBe('task-unchecked-1');
    // The real check would let this through too, so the stand-in must have answered.
    expect(moderate).toHaveBeenCalled();
  });

  it('stores voiceover generations as audio records', async () => {
    const { startVoiceoverGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-voice-1' } }),
    } as Response);

    const { supabase, generations } = createSupabaseMock();
    const result = await startVoiceoverGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      model: 'text-to-speech-turbo-2-5',
      text: 'Narrate this quickly.',
      voice: 'Rachel',
    });

    expect(result.predictionId).toBe('task-voice-1');
    expect(generations[0].category).toBe('audio');
    expect(generations[0].model).toBe('elevenlabs/text-to-speech-turbo-2-5');
    expect(generations[0].workflow_settings?.model).toBe('text-to-speech-turbo-2-5');
  });

  const VOICE_FIELD_CASES: Array<[
    string,
    'text-to-dialogue-v3' | 'text-to-speech-multilingual-v2' | 'text-to-speech-turbo-2-5',
    { text?: string; dialogueTurns?: Array<{ text: string; voice: string }>; stability?: number; speed?: number; languageCode?: string },
    Record<string, unknown>,
    string[],
  ]> = [
    // Kie's pages for the three models (docs/model-api-references/elevenlabs/): a dialogue's
    // stability is 0, 0.5 or 1, and Multilingual v2 is sent no language code.
    ['Text-to-Dialogue v3', 'text-to-dialogue-v3', { dialogueTurns: [{ text: 'Hello there.', voice: 'Adam' }] }, { stability: 0.5, language_code: 'en' }, []],
    ['Multilingual v2', 'text-to-speech-multilingual-v2', { text: 'Narrate this.' }, { stability: 0.4 }, ['language_code']],
    ['Turbo 2.5', 'text-to-speech-turbo-2-5', { text: 'Narrate this.' }, { stability: 0.4, language_code: 'en' }, []],
    // Values the creator set: a dialogue's 0.8 is sent as 1, and a speed of 2 at the range's edge.
    ['a set dialogue stability', 'text-to-dialogue-v3', { dialogueTurns: [{ text: 'Hello there.', voice: 'Adam' }], stability: 0.8, languageCode: 'en-US' }, { stability: 1, language_code: 'en' }, []],
    ['a speed past the range', 'text-to-speech-turbo-2-5', { text: 'Narrate this.', speed: 2 }, { speed: 1.2 }, []],
  ];

  it.each(VOICE_FIELD_CASES)('sends %s the stability and language Kie takes for it, on the defaults', async (_label, model, content, sent, absent) => {
    const { startVoiceoverGeneration } = await import('@/lib/generation-services');
    let providerBody: { model?: string; input?: Record<string, unknown> } = {};
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return { ok: true, json: async () => ({ code: 200, data: { taskId: 'task-voice-fields-1' } }) } as Response;
    });
    const { supabase } = createSupabaseMock();

    await startVoiceoverGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      model,
      ...content,
    });

    expect(providerBody.input).toMatchObject(sent);
    for (const field of absent) expect(providerBody.input).not.toHaveProperty(field);
  });

  // docs/model-api-references/elevenlabs/text-to-speech-v4.md and suno-sounds.md: the video editor's two.
  it('starts a v4 voice and a Suno sound with what their pages take, and stores no length for either', async () => {
    const { startSoundEffectGeneration, startVoiceoverGeneration } = await import('@/lib/generation-services');
    const sent: Array<{ model?: string; input?: Record<string, unknown> }> = [];
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)));
      return { ok: true, json: async () => ({ code: 200, data: { taskId: `task-made-${sent.length}` } }) } as Response;
    });
    const { supabase, generations } = createSupabaseMock();
    const from = { supabase, creditSupabase: supabase, userId: 'user-1' };

    await startVoiceoverGeneration({ ...from, model: 'text-to-speech-v4', text: ' [whispers] Run. ', voice: 'EXAVITQu4vr4xnSDxMaL', stability: 0.5, similarityBoost: 0.75 });
    await startSoundEffectGeneration({ ...from, model: 'suno-sounds', prompt: 'A heavy door slams in a stairwell' });

    expect(sent.map(({ model, input }) => ({ model, input }))).toEqual([
      { model: 'elevenlabs/text-to-speech-v4', input: { text: '[whispers] Run.', voice: 'EXAVITQu4vr4xnSDxMaL', stability: 0.5, similarity_boost: 0.75 } },
      { model: 'ai-music-api/sounds', input: { prompt: 'A heavy door slams in a stairwell', model: 'V6_1', sound_loop: false } },
    ]);
    expect(generations).toMatchObject([
      { model: 'elevenlabs/text-to-speech-v4', category: 'audio', cost: 1, prompt: '[whispers] Run.' },
      { model: 'ai-music-api/sounds', category: 'audio', cost: 3, prompt: 'A heavy door slams in a stairwell', workflow_settings: { model: 'suno-sounds', loop: false } },
    ]);
    expect(generations[1].duration).toBeUndefined();
  });

  it('refuses a line that sexualises a child before anything is held or sent, whatever says it', async () => {
    const { startSoundEffectGeneration, startVoiceoverGeneration } = await import('@/lib/generation-services');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { supabase, generations } = createSupabaseMock();
    const from = { supabase, creditSupabase: supabase, userId: 'user-1' };
    const words = 'a sexy 12 year old girl';

    for (const start of [
      () => startVoiceoverGeneration({ ...from, model: 'text-to-speech-v4', text: words }),
      () => startVoiceoverGeneration({ ...from, model: 'text-to-dialogue-v3', dialogueTurns: [{ text: words, voice: 'Adam' }] }),
      () => startSoundEffectGeneration({ ...from, model: 'suno-sounds', prompt: words }),
    ]) await expect(start()).rejects.toMatchObject({ status: 422, failureCode: 'prompt_blocked' });

    expect(generations).toEqual([]);
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
    // Counted by account: who it was is written down with it, and never the words.
    for (const [said] of vi.mocked(console.warn).mock.calls.filter(([line]) => String(line).includes('generation_prompt_blocked'))) {
      expect(String(said)).toContain('user-1');
      expect(String(said)).not.toContain('12 year old');
    }
    expect(vi.mocked(console.warn).mock.calls.filter(([line]) => String(line).includes('generation_prompt_blocked'))).toHaveLength(3);
  });

  // The owner, 2026-11-30: the apps' rules are the apps' alone. Voices and sounds are made on the website, from words.
  it('has any other line spoken, as the website does with words alone, also in a canvas step run by a job', async () => {
    const { startSoundEffectGeneration, startVoiceoverGeneration } = await import('@/lib/generation-services');
    vi.mocked(fetch).mockImplementation(async () => ({ ok: true, json: async () => ({ code: 200, data: { taskId: 'task-said' } }) } as Response));
    const { supabase, generations } = createSupabaseMock();
    const from = { supabase, creditSupabase: supabase, userId: 'user-1' };
    const lines = ['Naked wines, delivered to your door.', 'He took off his shirt and dove into the cold lake to save her.', 'Confidence is sexy. Wear it.'];
    for (const text of lines) await startVoiceoverGeneration({ ...from, model: 'text-to-speech-turbo-2-5', text });
    await startSoundEffectGeneration({ ...from, model: 'suno-sounds', prompt: 'A zip, and a naked flame.' });
    expect(generations).toHaveLength(4);
  });

  it('checks what the voice is sent, and not the turns a canvas step still holds from when it was a dialogue', async () => {
    const { startVoiceoverGeneration } = await import('@/lib/generation-services');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const sent: string[] = [];
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      sent.push(String(init?.body));
      return { ok: true, json: async () => ({ code: 200, data: { taskId: 'task-said' } }) } as Response;
    });
    const { supabase } = createSupabaseMock();
    const from = { supabase, creditSupabase: supabase, userId: 'user-1' };
    // Each alone is a line anybody may have spoken. Read as one text they are not.
    const [text, turn] = ['The little girl waved goodbye to the sea.', 'She stood there completely naked in the moonlight.'];
    const dialogueTurns = [{ text: turn, voice: 'Adam' }];
    await startVoiceoverGeneration({ ...from, model: 'text-to-speech-turbo-2-5', text, dialogueTurns });
    await startVoiceoverGeneration({ ...from, model: 'text-to-dialogue-v3', text, dialogueTurns });
    expect(sent.map((body) => [body.includes(text), body.includes(turn)])).toEqual([[true, false], [false, true]]);
    await expect(startVoiceoverGeneration({ ...from, model: 'text-to-dialogue-v3', dialogueTurns: [{ text, voice: 'Lily' }, ...dialogueTurns] })).rejects.toMatchObject({ failureCode: 'prompt_blocked' });
  });

  it('reserves voiceover generations before provider submission and attaches the durable callback', async () => {
    const { startVoiceoverGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    const { supabase, generations } = createSupabaseMock();
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(generations).toHaveLength(1);
      expect(generations[0]).toMatchObject({
        status: 'pending',
        prediction_id: null,
        category: 'audio',
      });
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-callback-1' } }),
      } as Response;
    });

    const result = await startVoiceoverGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      model: 'text-to-speech-turbo-2-5',
      text: 'Notify the backend when this is ready.',
      voice: 'Rachel',
    });

    expect(result.generationId).toBe('gen-1');
    expect(generations[0]).toMatchObject({
      status: 'processing',
      prediction_id: 'task-callback-1',
    });
    expect(providerBody).toMatchObject({
      callBackUrl: 'https://project.supabase.co/functions/v1/kie-webhook?generationId=gen-1&secret=test-webhook-secret',
    });
  });

  it('uses the backend client to reserve voiceover generation rows after auth', async () => {
    const { startVoiceoverGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-voice-backend-reserve-1' } }),
    } as Response);

    const sharedGenerations: GenerationRow[] = [];
    const userClient = createSupabaseMock([], {
      sharedGenerations,
      generationInsertErrors: [new Error('user client cannot reserve voiceover generation rows')],
    });
    const backendClient = createSupabaseMock([], { sharedGenerations });

    const result = await startVoiceoverGeneration({
      supabase: userClient.supabase,
      creditSupabase: backendClient.supabase,
      userId: 'user-1',
      model: 'text-to-speech-turbo-2-5',
      text: 'Reserve this voiceover with the backend client.',
      voice: 'Rachel',
    });

    expect(result).toMatchObject({
      predictionId: 'task-voice-backend-reserve-1',
      generationId: 'gen-1',
    });
    expect(sharedGenerations[0]).toMatchObject({
      user_id: 'user-1',
      status: 'processing',
      prediction_id: 'task-voice-backend-reserve-1',
      category: 'audio',
    });
  });

  it('refunds and fails a reserved voiceover when provider submission is rejected', async () => {
    const { startVoiceoverGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ code: 500, msg: 'Voice provider unavailable' }),
    } as Response);

    const { supabase, generations, rpcCalls } = createSupabaseMock();
    await expect(startVoiceoverGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      model: 'text-to-speech-turbo-2-5',
      text: 'This start should be refunded.',
      voice: 'Rachel',
    })).rejects.toThrow('Voice provider unavailable');

    expect(rpcCalls).toEqual(expect.arrayContaining([
      expect.objectContaining({ fn: 'start_generation' }),
      expect.objectContaining({ fn: 'settle_generation_start_failed' }),
    ]));
    expect(generations[0]).toMatchObject({
      status: 'failed',
      prediction_id: null,
    });
    expect(generations[0].completed_at).toEqual(expect.any(String));
  });

  it('stores sound-effect generations as audio records', async () => {
    const { startSoundEffectGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-sfx-1' } }),
    } as Response);

    const { supabase, generations } = createSupabaseMock();
    const result = await startSoundEffectGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'A soft whoosh and sparkle.',
      duration: 6,
    });

    expect(result.predictionId).toBe('task-sfx-1');
    expect(generations[0].category).toBe('audio');
    expect(generations[0].model).toBe('elevenlabs/sound-effect-v2');
    expect(generations[0].duration).toBe(6);
  });

  it('reserves sound-effect generations before provider submission and attaches the durable callback', async () => {
    const { startSoundEffectGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    const { supabase, generations } = createSupabaseMock();
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(generations).toHaveLength(1);
      expect(generations[0]).toMatchObject({
        status: 'pending',
        prediction_id: null,
        category: 'audio',
      });
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-sfx-durable-1' } }),
      } as Response;
    });

    const result = await startSoundEffectGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'A durable cinematic whoosh.',
      duration: 6,
    });

    expect(result.generationId).toBe('gen-1');
    expect(generations[0]).toMatchObject({
      status: 'processing',
      prediction_id: 'task-sfx-durable-1',
    });
    expect(providerBody).toMatchObject({
      callBackUrl: 'https://project.supabase.co/functions/v1/kie-webhook?generationId=gen-1&secret=test-webhook-secret',
    });
  });

  it('uses the backend client to reserve sound-effect generation rows after auth', async () => {
    const { startSoundEffectGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-sfx-backend-reserve-1' } }),
    } as Response);

    const sharedGenerations: GenerationRow[] = [];
    const userClient = createSupabaseMock([], {
      sharedGenerations,
      generationInsertErrors: [new Error('user client cannot reserve sound-effect generation rows')],
    });
    const backendClient = createSupabaseMock([], { sharedGenerations });

    const result = await startSoundEffectGeneration({
      supabase: userClient.supabase,
      creditSupabase: backendClient.supabase,
      userId: 'user-1',
      prompt: 'Reserve this sound effect with the backend client.',
      duration: 6,
    });

    expect(result).toMatchObject({
      predictionId: 'task-sfx-backend-reserve-1',
      generationId: 'gen-1',
    });
    expect(sharedGenerations[0]).toMatchObject({
      user_id: 'user-1',
      status: 'processing',
      prediction_id: 'task-sfx-backend-reserve-1',
      category: 'audio',
    });
  });

  it('refunds and fails a reserved sound effect when provider submission is rejected', async () => {
    const { startSoundEffectGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ code: 500, msg: 'Sound provider unavailable' }),
    } as Response);

    const { supabase, generations, rpcCalls } = createSupabaseMock();
    await expect(startSoundEffectGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'This sound should be refunded.',
      duration: 6,
    })).rejects.toThrow('Sound provider unavailable');

    expect(rpcCalls).toEqual(expect.arrayContaining([
      expect.objectContaining({ fn: 'start_generation' }),
      expect.objectContaining({ fn: 'settle_generation_start_failed' }),
    ]));
    expect(generations[0]).toMatchObject({
      status: 'failed',
      prediction_id: null,
    });
    expect(generations[0].completed_at).toEqual(expect.any(String));
  });

  it('sends Kling video generations with variable single-shot duration', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-video-1' } }),
      } as Response;
    });

    const { supabase, generations } = createSupabaseMock();
    const result = await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'A product spins on a marble pedestal.',
      model: 'kling-3.0-video',
      duration: 7,
      mode: 'std',
      aspectRatio: '16:9',
      sound: true,
    });

    expect(result.predictionId).toBe('task-video-1');
    expect(providerBody).toMatchObject({
      model: 'kling-3.0/video',
      input: {
        prompt: 'A product spins on a marble pedestal.',
        multi_shots: false,
        duration: '7',
        aspect_ratio: '16:9',
        mode: 'std',
        sound: true,
      },
    });
    expect(generations[0].duration).toBe(7);
  });

  describe('the three Kie video models added 2026-11-05', () => {
    // Bodies pinned to docs/model-api-references/{pixverse-v6-max,kling-4-0,vidu-q4}.md. Each run
    // returns the provider body the mock saw.
    async function providerBodyFor(params: Record<string, unknown>) {
      const { startVideoGeneration } = await import('@/lib/generation-services');
      let providerBody: Record<string, unknown> | null = null;
      vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
        providerBody = JSON.parse(String(init?.body));
        return {
          ok: true,
          json: async () => ({ code: 200, data: { taskId: 'task-new-video-2' } }),
        } as Response;
      });
      const { supabase } = createSupabaseMock();
      await startVideoGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'A chef plates a dish under warm kitchen light.',
        ...(params as object),
      } as Parameters<typeof startVideoGeneration>[0]);
      return providerBody as Record<string, unknown> | null;
    }
    const PROMPT = 'A chef plates a dish under warm kitchen light.';
    const chef = { id: 'element-1', displayName: 'The chef', handle: '@chef', storagePath: null, sourceGenerationId: null };
    const dish = { id: 'element-2', displayName: 'The dish', handle: '@dish', storagePath: null, sourceGenerationId: null };

    it('routes PixVerse V6 Max to its own two ids, and takes no frame pair or references', async () => {
      const common = { model: 'pixverse-v6-max', duration: 5, resolution: '720p', aspectRatio: '21:9', sound: true };

      expect(await providerBodyFor(common)).toEqual({
        model: 'pixverse-v6-max/text-to-video',
        input: { prompt: PROMPT, quality: '720p', duration: 5, generate_audio_switch: true, aspect_ratio: '21:9' },
        callBackUrl: expect.any(String),
      });
      expect(await providerBodyFor({ ...common, startImageUrl: 'https://cdn.example.com/start.jpg' })).toEqual({
        model: 'pixverse-v6-max/image-to-video',
        input: { prompt: PROMPT, quality: '720p', duration: 5, generate_audio_switch: true, image_urls: ['https://cdn.example.com/start.jpg'] },
        callBackUrl: expect.any(String),
      });

      await expect(providerBodyFor({
        ...common,
        startImageUrl: 'https://cdn.example.com/start.jpg',
        endImageUrl: 'https://cdn.example.com/end.jpg',
      })).rejects.toThrow('PixVerse V6 Max supports a start frame only.');
      await expect(providerBodyFor({
        ...common,
        referenceMode: 'elements',
        elements: [chef],
        elementImageUrls: ['https://cdn.example.com/chef.jpg'],
      })).rejects.toThrow('Reusable references are not available for this model yet.');
    });

    it('sends Kling 4.0 text to reference-to-video, a frame pair to keyframe-to-video, with an integer duration and no sound field', async () => {
      expect(await providerBodyFor({ model: 'kling-4.0', duration: 12, resolution: '1080p', aspectRatio: '9:16', sound: true })).toEqual({
        model: 'kling-4.0/reference-to-video',
        input: { prompt: PROMPT, duration: 12, resolution: '1080p', aspect_ratio: '9:16' },
        callBackUrl: expect.any(String),
      });

      // The frames give the run its shape, so no ratio is sent.
      expect(await providerBodyFor({
        model: 'kling-4.0',
        duration: 5,
        resolution: '720p',
        aspectRatio: '16:9',
        startImageUrl: 'https://cdn.example.com/start.jpg',
        endImageUrl: 'https://cdn.example.com/end.jpg',
      })).toEqual({
        model: 'kling-4.0/keyframe-to-video',
        input: {
          prompt: PROMPT,
          duration: 5,
          resolution: '720p',
          first_frame_url: 'https://cdn.example.com/start.jpg',
          last_frame_url: 'https://cdn.example.com/end.jpg',
        },
        callBackUrl: expect.any(String),
      });

      await expect(providerBodyFor({
        model: 'kling-4.0',
        duration: 5,
        resolution: '720p',
        aspectRatio: '16:9',
        endImageUrl: 'https://cdn.example.com/end.jpg',
      })).rejects.toThrow('Add a start frame to use an end frame with this model.');
    });

    it('sends Kling 4.0 named pictures as image_urls, each @handle as the @image_N of its place', async () => {
      const body = await providerBodyFor({
        model: 'kling-4.0',
        duration: 8,
        resolution: '720p',
        aspectRatio: '1:1',
        prompt: '@chef lifts @dish toward the camera, then @chef smiles.',
        referenceMode: 'elements',
        elements: [chef, dish],
        elementImageUrls: ['https://cdn.example.com/chef.jpg', 'https://cdn.example.com/dish.jpg'],
      });
      // The typed prompt, not the legend the other models are sent: Kie refuses any @ that
      // names no declared picture, and declares them by place.
      expect(body).toEqual({
        model: 'kling-4.0/reference-to-video',
        input: {
          prompt: '@image_1 lifts @image_2 toward the camera, then @image_1 smiles.',
          duration: 8,
          resolution: '720p',
          aspect_ratio: '1:1',
          image_urls: ['https://cdn.example.com/chef.jpg', 'https://cdn.example.com/dish.jpg'],
        },
        callBackUrl: expect.any(String),
      });
    });

    it('refuses a Kling 4.0 prompt whose @ would name nothing, before anything is held', async () => {
      const { supabase, rpcCalls } = createSupabaseMock();
      const { startVideoGeneration } = await import('@/lib/generation-services');
      vi.mocked(fetch).mockClear();

      await expect(startVideoGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'Meet @Chef at noon, email chef@example.com.',
        model: 'kling-4.0',
        duration: 5,
        resolution: '720p',
        aspectRatio: '16:9',
      })).rejects.toThrow(
        'Kling 4.0 reads every @ as a mention of an attached reference picture, and this run has none. Take the @ out of @Chef, @example.com.',
      );
      // A frames run names nothing either: Kie's `@first_frame` is no element of the run.
      await expect(startVideoGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'From @first_frame the camera rises.',
        model: 'kling-4.0',
        duration: 5,
        resolution: '720p',
        startImageUrl: 'https://cdn.example.com/start.jpg',
      })).rejects.toThrow('Unknown element mention: @first_frame');
      expect(rpcCalls.filter((call) => call.fn === 'start_generation')).toEqual([]);
      expect(fetch).not.toHaveBeenCalled();
    });

    it('sends Vidu Q4 a start frame as image_url or pictures as reference_image_urls with the ratio, and refuses text alone', async () => {
      const common = { model: 'vidu-q4', duration: 6, resolution: '1080p', aspectRatio: '4:3', sound: true };

      expect(await providerBodyFor({ ...common, startImageUrl: 'https://cdn.example.com/start.jpg' })).toEqual({
        model: 'vidu-q4/image-to-video',
        input: { prompt: PROMPT, duration: 6, resolution: '1080p', audio: true, image_url: 'https://cdn.example.com/start.jpg' },
        callBackUrl: expect.any(String),
      });

      const references = await providerBodyFor({
        ...common,
        sound: false,
        prompt: '@chef serves @dish.',
        referenceMode: 'elements',
        elements: [chef, dish],
        elementImageUrls: ['https://cdn.example.com/chef.jpg', 'https://cdn.example.com/dish.jpg'],
      });
      expect(references).toMatchObject({
        model: 'vidu-q4/reference-to-video',
        input: {
          duration: 6,
          resolution: '1080p',
          audio: false,
          aspect_ratio: '4:3',
          reference_image_urls: ['https://cdn.example.com/chef.jpg', 'https://cdn.example.com/dish.jpg'],
        },
      });
      // Vidu reads its pictures by order, so it is sent the legend that numbers them.
      const sentPrompt = String((references as { input: { prompt: string } }).input.prompt);
      expect(sentPrompt).toContain('@chef = attached reference image 1 (The chef)');
      expect(sentPrompt).toContain('@chef serves @dish.');
      expect((references as { input: Record<string, unknown> }).input).not.toHaveProperty('image_url');

      await expect(providerBodyFor(common)).rejects.toThrow('Vidu Q4 needs a start frame or at least one reference picture.');
    });
  });

  describe('the Kie video models added 2026-12-12', () => {
    // Bodies pinned to docs/model-api-references/{happywan,ltx-2-5}.md.
    async function providerBodyFor(params: Record<string, unknown>) {
      const { startVideoGeneration } = await import('@/lib/generation-services');
      let providerBody: Record<string, unknown> | null = null;
      vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
        providerBody = JSON.parse(String(init?.body));
        return {
          ok: true,
          json: async () => ({ code: 200, data: { taskId: 'task-new-video-4' } }),
        } as Response;
      });
      const { supabase } = createSupabaseMock();
      await startVideoGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'A chef plates a dish under warm kitchen light.',
        ...(params as object),
      } as Parameters<typeof startVideoGeneration>[0]);
      return providerBody as Record<string, unknown> | null;
    }
    const PROMPT = 'A chef plates a dish under warm kitchen light.';

    it('sends HappyWan and Prime Wan 3.0\'s fields under their own ids, a whole-number duration up to 45 s', async () => {
      expect(await providerBodyFor({ model: 'happywan', duration: 45, resolution: '1080P', aspectRatio: '21:9', sound: true })).toEqual({
        model: 'happywan/video',
        input: { prompt: PROMPT, resolution: '1080P', duration: 45, audio: true, aspect_ratio: '21:9' },
        callBackUrl: expect.any(String),
      });

      expect(await providerBodyFor({
        model: 'happywan-prime',
        duration: 8,
        resolution: '720P',
        aspectRatio: '16:9',
        sound: false,
        startImageUrl: 'https://cdn.example.com/start.jpg',
        endImageUrl: 'https://cdn.example.com/end.jpg',
      })).toEqual({
        model: 'happywan/video-prime',
        input: {
          prompt: PROMPT,
          resolution: '720P',
          duration: 8,
          audio: false,
          first_frame_url: 'https://cdn.example.com/start.jpg',
          last_frame_url: 'https://cdn.example.com/end.jpg',
        },
        callBackUrl: expect.any(String),
      });
    });

    it('keeps no 15 s ceiling on a HappyWan reference run, as Wan 3.0 has', async () => {
      const body = await providerBodyFor({
        model: 'happywan',
        duration: 30,
        resolution: '480P',
        aspectRatio: '9:16',
        referenceMode: 'elements',
        prompt: '@chef plates the dish.',
        elements: [{ id: 'element-1', displayName: 'The chef', handle: '@chef', storagePath: null, sourceGenerationId: null }],
        elementImageUrls: ['https://cdn.example.com/chef.jpg'],
      });
      expect(body).toMatchObject({
        model: 'happywan/video',
        input: { duration: 30, aspect_ratio: '9:16', reference_image_urls: ['https://cdn.example.com/chef.jpg'] },
      });
    });

    it('sends HappyWan fifty pictures, ten clips and ten tracks in order, and refuses one more of a kind', async () => {
      const files = (count: number, name: string) => (
        Array.from({ length: count }, (_, index) => `https://cdn.example.com/${name}-${index + 1}`)
      );
      const run = (model: string, pictures: number, clips: number, tracks: number) => providerBodyFor({
        model,
        duration: 5,
        resolution: '480P',
        aspectRatio: '16:9',
        referenceMode: 'elements',
        prompt: '@page_1 opens the scene and @page_50 ends it.',
        elements: files(pictures, 'page').map((_url, index) => ({
          id: `element-${index + 1}`, displayName: `Page ${index + 1}`, handle: `@page_${index + 1}`, storagePath: null, sourceGenerationId: null,
        })),
        elementImageUrls: files(pictures, 'page'),
        referenceVideoUrls: files(clips, 'clip'),
        referenceAudioUrls: files(tracks, 'track'),
      });

      const body = await run('happywan', 50, 10, 10);
      expect(body).toMatchObject({
        model: 'happywan/video',
        input: {
          reference_image_urls: files(50, 'page'),
          reference_video_urls: files(10, 'clip'),
          reference_audio_urls: files(10, 'track'),
        },
      });
      // The prompt says which place each picture it names has among the fifty.
      expect((body!.input as { prompt: string }).prompt).toContain('@page_50 = attached reference image 50 (Page 50)');
      expect(await run('happywan-prime', 50, 0, 10)).toMatchObject({
        model: 'happywan/video-prime',
        input: { reference_image_urls: files(50, 'page'), reference_audio_urls: files(10, 'track') },
      });

      await expect(run('happywan', 51, 0, 0)).rejects.toThrow();
      await expect(run('happywan', 50, 11, 0)).rejects.toThrow('HappyWan supports up to 10 reference videos per run.');
      await expect(run('happywan-prime', 50, 0, 11)).rejects.toThrow('HappyWan Prime supports up to 10 reference audio files per run.');
      await expect(run('happywan-prime', 50, 1, 0)).rejects.toThrow('HappyWan Prime supports up to 0 reference videos per run.');
    });

    it('sends LTX 2.5 text with a ratio, and a start frame to image-to-video with none', async () => {
      expect(await providerBodyFor({ model: 'ltx-2.5-fast', duration: 20, resolution: '1080p', aspectRatio: '9:16' })).toEqual({
        model: 'ltx/2-5-fast-text-to-video',
        input: { prompt: PROMPT, resolution: '1080p', duration: 20, aspect_ratio: '9:16' },
        callBackUrl: expect.any(String),
      });

      expect(await providerBodyFor({
        model: 'ltx-2.5-pro',
        duration: 10,
        resolution: '720p',
        aspectRatio: '16:9',
        startImageUrl: 'https://cdn.example.com/start.jpg',
      })).toEqual({
        model: 'ltx/2-5-pro-image-to-video',
        input: { prompt: PROMPT, resolution: '720p', duration: 10, image_url: 'https://cdn.example.com/start.jpg' },
        callBackUrl: expect.any(String),
      });

      expect(await providerBodyFor({ model: 'ltx-2.5-pro', duration: 6, resolution: '1080p', aspectRatio: '1:1' })).toMatchObject({
        model: 'ltx/2-5-pro-text-to-video',
      });
      expect(await providerBodyFor({
        model: 'ltx-2.5-fast',
        duration: 6,
        resolution: '720p',
        aspectRatio: '16:9',
        startImageUrl: 'https://cdn.example.com/start.jpg',
      })).toMatchObject({
        model: 'ltx/2-5-fast-image-to-video',
      });
    });

    it('refuses an LTX 2.5 end frame before anything is held', async () => {
      await expect(providerBodyFor({
        model: 'ltx-2.5-fast',
        duration: 6,
        resolution: '720p',
        aspectRatio: '16:9',
        startImageUrl: 'https://cdn.example.com/start.jpg',
        endImageUrl: 'https://cdn.example.com/end.jpg',
      })).rejects.toThrow('LTX 2.5 Fast supports a start frame only.');
    });
  });

  describe('Kling 4.5 Preview, added 2026-12-16', () => {
    // Bodies pinned to docs/model-api-references/kling-4-5-preview.md.
    async function providerBodyFor(params: Record<string, unknown>) {
      const { startVideoGeneration } = await import('@/lib/generation-services');
      let providerBody: Record<string, unknown> | null = null;
      vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
        providerBody = JSON.parse(String(init?.body));
        return {
          ok: true,
          json: async () => ({ code: 200, data: { taskId: 'task-kling-4-5' } }),
        } as Response;
      });
      const { supabase } = createSupabaseMock();
      await startVideoGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: PROMPT,
        ...(params as object),
      } as Parameters<typeof startVideoGeneration>[0]);
      return providerBody as Record<string, unknown> | null;
    }
    const PROMPT = 'A courier carries a giant ceramic tangerine through a doorway.';
    const named = (handle: string) => ({ id: handle, displayName: handle.slice(1), handle, storagePath: null, sourceGenerationId: null });

    it('sends text to text-to-video with a ratio and a whole-number duration', async () => {
      expect(await providerBodyFor({ model: 'kling-4.5-preview', duration: 45, resolution: '1080p', aspectRatio: '21:9' })).toEqual({
        model: 'kling-4.5-preview/text-to-video',
        input: { prompt: PROMPT, resolution: '1080p', duration: 45, aspect_ratio: '21:9' },
        callBackUrl: expect.any(String),
      });
    });

    it('sends a start frame, and an end frame, to image-to-video with no ratio', async () => {
      expect(await providerBodyFor({
        model: 'kling-4.5-preview',
        duration: 3,
        resolution: '480p',
        aspectRatio: '16:9',
        startImageUrl: 'https://cdn.example.com/start.jpg',
        endImageUrl: 'https://cdn.example.com/end.jpg',
      })).toEqual({
        model: 'kling-4.5-preview/image-to-video',
        input: {
          prompt: PROMPT,
          resolution: '480p',
          duration: 3,
          first_frame_url: 'https://cdn.example.com/start.jpg',
          last_frame_url: 'https://cdn.example.com/end.jpg',
        },
        callBackUrl: expect.any(String),
      });

      const startOnly = await providerBodyFor({
        model: 'kling-4.5-preview',
        duration: 5,
        resolution: '1080p',
        aspectRatio: '9:16',
        startImageUrl: 'https://cdn.example.com/start.jpg',
      });
      expect(startOnly).toMatchObject({ model: 'kling-4.5-preview/image-to-video' });
      expect((startOnly?.input as Record<string, unknown>)).not.toHaveProperty('last_frame_url');
      expect((startOnly?.input as Record<string, unknown>)).not.toHaveProperty('aspect_ratio');
    });

    it("sends a preview as Kie's 480p draft on either endpoint, and no draft at any other resolution", async () => {
      expect(await providerBodyFor({ model: 'kling-4.5-preview', duration: 5, resolution: 'preview', aspectRatio: '9:16' })).toEqual({
        model: 'kling-4.5-preview/text-to-video',
        input: { prompt: PROMPT, resolution: '480p', draft: true, duration: 5, aspect_ratio: '9:16' },
        callBackUrl: expect.any(String),
      });
      expect(await providerBodyFor({
        model: 'kling-4.5-preview',
        duration: 5,
        resolution: 'preview',
        aspectRatio: '9:16',
        startImageUrl: 'https://cdn.example.com/start.jpg',
      })).toEqual({
        model: 'kling-4.5-preview/image-to-video',
        input: { prompt: PROMPT, resolution: '480p', draft: true, duration: 5, first_frame_url: 'https://cdn.example.com/start.jpg' },
        callBackUrl: expect.any(String),
      });
    });

    it('sends one to nine reference pictures to reference-to-video, in order, with a ratio', async () => {
      expect(await providerBodyFor({
        model: 'kling-4.5-preview',
        duration: 5,
        resolution: '1080p',
        aspectRatio: '9:16',
        prompt: '@courier carries @tangerine through a doorway.',
        referenceMode: 'elements',
        elements: [named('@tangerine'), named('@courier')],
        elementImageUrls: ['https://cdn.example.com/tangerine.png', 'https://cdn.example.com/courier.png'],
      })).toEqual({
        model: 'kling-4.5-preview/reference-to-video',
        input: {
          prompt: '@image_2 carries @image_1 through a doorway.',
          resolution: '1080p',
          duration: 5,
          image_urls: ['https://cdn.example.com/tangerine.png', 'https://cdn.example.com/courier.png'],
          aspect_ratio: '9:16',
        },
        callBackUrl: expect.any(String),
      });
    });

    it('names every picture in a preview, which Kie refuses otherwise, and in no other run', async () => {
      const run = {
        model: 'kling-4.5-preview',
        duration: 5,
        aspectRatio: '16:9',
        prompt: '@courier runs through a doorway.',
        referenceMode: 'elements',
        elements: [named('@courier'), named('@tangerine')],
        elementImageUrls: ['https://cdn.example.com/courier.png', 'https://cdn.example.com/tangerine.png'],
      };
      expect(await providerBodyFor({ ...run, resolution: 'preview' })).toMatchObject({
        model: 'kling-4.5-preview/reference-to-video',
        input: {
          prompt: '@image_1 runs through a doorway.\n\nReference picture: @image_2.',
          resolution: '480p',
          draft: true,
        },
      });
      const full = await providerBodyFor({ ...run, resolution: '480p' });
      expect(full).toMatchObject({ input: { prompt: '@image_1 runs through a doorway.', resolution: '480p' } });
      expect(full?.input as Record<string, unknown>).not.toHaveProperty('draft');
    });

    it('stores a preview under Preview with no clip seconds to price, so its finish can be found and priced', async () => {
      const { startVideoGeneration } = await import('@/lib/generation-services');
      vi.mocked(fetch).mockResolvedValue({
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-kling-4-5' } }),
      } as Response);
      const { supabase, rpcCalls } = createSupabaseMock();
      await startVideoGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: PROMPT,
        model: 'kling-4.5-preview',
        duration: 5,
        aspectRatio: '16:9',
        resolution: 'preview' as never,
      });

      const start = rpcCalls.find((call) => call.fn === 'start_generation')!;
      expect(start.args).toMatchObject({ p_model: 'kling-4.5-preview', p_cost: 59 });
      expect(start.args.p_workflow_settings).toMatchObject({ resolution: 'preview', seedancePreviewClipSeconds: [] });
    });

    it("finishes a preview with the draft's task id alone, which is all Kie takes, as a 1080p run of the model", async () => {
      const { startSeedancePreviewFinishGeneration } = await import('@/lib/generation-services');
      let providerBody: { model?: string; input?: Record<string, unknown> } | null = null;
      vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
        providerBody = JSON.parse(String(init?.body));
        return { ok: true, json: async () => ({ code: 200, data: { taskId: 'kie-finish-task-1' } }) } as Response;
      });
      const { supabase, rpcCalls } = createSupabaseMock();
      await startSeedancePreviewFinishGeneration({
        creditSupabase: supabase,
        userId: 'user-1',
        model: 'kling-4.5-preview',
        preview: {
          id: 'preview-1',
          predictionId: 'kie-draft-task-1',
          prompt: PROMPT,
          duration: 5,
          workflowSettings: { model: 'kling-4.5-preview', resolution: 'preview', aspectRatio: '16:9', seedancePreviewClipSeconds: [] },
          inputs: [],
        },
        providerModelId: 'kling-4.5-preview/draft-to-video',
        resolution: '1080p',
        cost: 221,
        catalogRevision: 'catalog-rev-1',
      });

      // `additionalProperties: false`: a resolution sent beside the id would be refused.
      expect(providerBody).toMatchObject({ model: 'kling-4.5-preview/draft-to-video' });
      expect(providerBody!.input).toEqual({ draft_task_id: 'kie-draft-task-1' });
      const start = rpcCalls.find((call) => call.fn === 'start_generation')!;
      expect(start.args).toMatchObject({ p_model: 'kling-4.5-preview', p_cost: 221, p_source_generation_id: 'preview-1' });
      expect(start.args.p_workflow_settings).toEqual({
        model: 'kling-4.5-preview',
        catalogRevision: 'catalog-rev-1',
        resolution: '1080p',
        aspectRatio: '16:9',
        seedancePreviewGenerationId: 'preview-1',
      });
    });

    it('refuses a lone end frame before anything is held', async () => {
      await expect(providerBodyFor({
        model: 'kling-4.5-preview',
        duration: 5,
        resolution: '480p',
        aspectRatio: '16:9',
        endImageUrl: 'https://cdn.example.com/end.jpg',
      })).rejects.toThrow('Add a start frame to use an end frame with this model.');
      expect(fetch).not.toHaveBeenCalledWith('https://api.kie.ai/api/v1/jobs/createTask', expect.anything());
    });
  });

  describe('PixVerse V7 and Muse Video 2.0, added 2026-12-19', () => {
    // Bodies pinned to docs/model-api-references/pixverse-v7.md and muse-video-2-0.md.
    async function providerBodyFor(params: Record<string, unknown>) {
      const { startVideoGeneration } = await import('@/lib/generation-services');
      let providerBody: Record<string, unknown> | null = null;
      vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
        providerBody = JSON.parse(String(init?.body));
        return {
          ok: true,
          json: async () => ({ code: 200, data: { taskId: 'task-kie-2026-12-19' } }),
        } as Response;
      });
      const { supabase } = createSupabaseMock();
      await startVideoGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: PROMPT,
        ...(params as object),
      } as Parameters<typeof startVideoGeneration>[0]);
      return providerBody as Record<string, unknown> | null;
    }
    const PROMPT = 'A potter shapes a tall vase on a spinning wheel as rain streaks the window.';
    const chef = { id: 'element-1', displayName: 'The chef', handle: '@chef', storagePath: null, sourceGenerationId: null };
    const dish = { id: 'element-2', displayName: 'The dish', handle: '@dish', storagePath: null, sourceGenerationId: null };

    it('sends PixVerse V7 text to text-to-video with quality, a whole-number duration, the sound switch and a ratio', async () => {
      expect(await providerBodyFor({ model: 'pixverse-v7', duration: 60, resolution: '2k', aspectRatio: '21:9', sound: true })).toEqual({
        model: 'pixverse-v7/text-to-video',
        input: { prompt: PROMPT, quality: '2k', duration: 60, generate_audio_switch: true, aspect_ratio: '21:9' },
        callBackUrl: expect.any(String),
      });
    });

    it('sends a PixVerse V7 start frame as the one image_urls entry, with no ratio, and refuses a frame pair', async () => {
      expect(await providerBodyFor({
        model: 'pixverse-v7',
        duration: 8,
        resolution: '720p',
        aspectRatio: '16:9',
        sound: false,
        startImageUrl: 'https://cdn.example.com/start.jpg',
      })).toEqual({
        model: 'pixverse-v7/image-to-video',
        input: {
          prompt: PROMPT,
          quality: '720p',
          duration: 8,
          generate_audio_switch: false,
          image_urls: ['https://cdn.example.com/start.jpg'],
        },
        callBackUrl: expect.any(String),
      });

      await expect(providerBodyFor({
        model: 'pixverse-v7',
        duration: 8,
        resolution: '720p',
        aspectRatio: '16:9',
        startImageUrl: 'https://cdn.example.com/start.jpg',
        endImageUrl: 'https://cdn.example.com/end.jpg',
      })).rejects.toThrow('PixVerse V7 supports a start frame only.');
    });

    it('sends PixVerse V7 named pictures as image_references with a ref_name each and no type', async () => {
      const body = await providerBodyFor({
        model: 'pixverse-v7',
        duration: 10,
        resolution: '1080p',
        aspectRatio: '9:16',
        sound: true,
        prompt: 'Close on @chef, who lifts @dish.',
        referenceMode: 'elements',
        elements: [chef, dish],
        elementImageUrls: ['https://cdn.example.com/chef.jpg', 'https://cdn.example.com/dish.jpg'],
      });
      expect(body).toMatchObject({
        model: 'pixverse-v7/reference-to-video',
        input: {
          quality: '1080p',
          duration: 10,
          generate_audio_switch: true,
          aspect_ratio: '9:16',
          image_references: [
            { image_url: 'https://cdn.example.com/chef.jpg', ref_name: 'chef' },
            { image_url: 'https://cdn.example.com/dish.jpg', ref_name: 'dish' },
          ],
        },
      });
      const input = (body as { input: { prompt: string; image_references: Array<Record<string, unknown>> } }).input;
      expect(input.image_references.every((reference) => !('type' in reference))).toBe(true);
      // The provider matches each @name to its ref_name only with a space after it.
      expect(input.prompt).toContain('Close on @chef , who lifts @dish .');
    });

    it('holds the spaced PixVerse V7 prompt, as sent, to Kie’s 20,000 characters before the hold', async () => {
      const named = {
        model: 'pixverse-v7',
        duration: 5,
        resolution: '480p',
        aspectRatio: '16:9',
        referenceMode: 'elements',
        elements: [chef],
        elementImageUrls: ['https://cdn.example.com/chef.jpg'],
      };
      // What the start adds around a typed prompt (the legend), measured on a short one. The space
      // the V7 rewrite puts after "@chef" is the one character sent beyond the compiled prompt.
      const probe = await providerBodyFor({ ...named, prompt: 'x @chef.' });
      const sent = String((probe as { input: { prompt: string } }).input.prompt);
      expect(sent).toContain('x @chef .');
      const added = sent.length - 1 - 'x @chef.'.length;
      const typedOfLength = (length: number) => `${'a'.repeat(length - ' @chef.'.length)} @chef.`;

      // Compiled at 19,999 characters, sent at 20,000: accepted.
      const fits = await providerBodyFor({ ...named, prompt: typedOfLength(19_999 - added) });
      expect(String((fits as { input: { prompt: string } }).input.prompt)).toHaveLength(20_000);
      // Compiled at 20,000, which the old check passed, sent at 20,001: refused before anything is held.
      vi.mocked(fetch).mockClear();
      await expect(providerBodyFor({ ...named, prompt: typedOfLength(20_000 - added) }))
        .rejects.toMatchObject({ status: 400 });
      expect(fetch).not.toHaveBeenCalledWith('https://api.kie.ai/api/v1/jobs/createTask', expect.anything());
    });

    it('sends Muse Video 2.0 text with ratio, 720p, a whole-number duration and the content check, and no sound field', async () => {
      expect(await providerBodyFor({ model: 'muse-video-2.0', duration: 10, resolution: '720p', aspectRatio: '9:16' })).toEqual({
        model: 'muse/video-2-0',
        input: { prompt: PROMPT, ratio: '9:16', resolution: '720p', duration: 10, nsfw_checker: true },
        callBackUrl: expect.any(String),
      });
    });

    it('sends Muse Video 2.0 pictures as reference_images, each @name as the @ImageN of its place', async () => {
      expect(await providerBodyFor({
        model: 'muse-video-2.0',
        duration: 12,
        resolution: '720p',
        aspectRatio: '16:9',
        prompt: '@chef lifts @dish toward the camera, then @chef smiles.',
        referenceMode: 'elements',
        elements: [chef, dish],
        elementImageUrls: ['https://cdn.example.com/chef.jpg', 'https://cdn.example.com/dish.jpg'],
      })).toEqual({
        model: 'muse/video-2-0',
        input: {
          // The typed prompt, not the legend the other models are sent.
          prompt: '@Image1 lifts @Image2 toward the camera, then @Image1 smiles.',
          ratio: '16:9',
          resolution: '720p',
          duration: 12,
          nsfw_checker: true,
          reference_images: ['https://cdn.example.com/chef.jpg', 'https://cdn.example.com/dish.jpg'],
        },
        callBackUrl: expect.any(String),
      });
    });

    it('refuses a Muse Video 2.0 start frame before anything is held', async () => {
      await expect(providerBodyFor({
        model: 'muse-video-2.0',
        duration: 10,
        resolution: '720p',
        aspectRatio: '16:9',
        startImageUrl: 'https://cdn.example.com/start.jpg',
      })).rejects.toThrow('Muse Video 2.0 takes reference pictures, not a start frame');
      expect(fetch).not.toHaveBeenCalledWith('https://api.kie.ai/api/v1/jobs/createTask', expect.anything());
    });
  });

  describe('the two Kie video models added 2026-11-14', () => {
    // Bodies pinned to docs/model-api-references/{kling-4-0-flash,gemini-omni-1-2-flash}.md.
    async function providerBodyFor(params: Record<string, unknown>) {
      const { startVideoGeneration } = await import('@/lib/generation-services');
      let providerBody: Record<string, unknown> | null = null;
      vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
        providerBody = JSON.parse(String(init?.body));
        return {
          ok: true,
          json: async () => ({ code: 200, data: { taskId: 'task-new-video-3' } }),
        } as Response;
      });
      const { supabase } = createSupabaseMock();
      await startVideoGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'A chef plates a dish under warm kitchen light.',
        ...(params as object),
      } as Parameters<typeof startVideoGeneration>[0]);
      return providerBody as Record<string, unknown> | null;
    }
    const PROMPT = 'A chef plates a dish under warm kitchen light.';
    const chef = { id: 'element-1', displayName: 'The chef', handle: '@chef', storagePath: null, sourceGenerationId: null };
    const dish = { id: 'element-2', displayName: 'The dish', handle: '@dish', storagePath: null, sourceGenerationId: null };

    it('sends Kling 4.0 Flash to its own two ids, a start frame alone to the keyframe one', async () => {
      expect(await providerBodyFor({ model: 'kling-4.0-flash', duration: 20, resolution: '720p', aspectRatio: '21:9', sound: true })).toEqual({
        model: 'kling-4.0/flash-reference-to-video',
        input: { prompt: PROMPT, duration: 20, resolution: '720p', aspect_ratio: '21:9' },
        callBackUrl: expect.any(String),
      });

      expect(await providerBodyFor({
        model: 'kling-4.0-flash',
        duration: 5,
        resolution: '720p',
        aspectRatio: '16:9',
        startImageUrl: 'https://cdn.example.com/start.jpg',
      })).toEqual({
        model: 'kling-4.0/flash-keyframe-to-video',
        input: { prompt: PROMPT, duration: 5, resolution: '720p', first_frame_url: 'https://cdn.example.com/start.jpg' },
        callBackUrl: expect.any(String),
      });

      // The Flash keyframe endpoint has no last frame.
      await expect(providerBodyFor({
        model: 'kling-4.0-flash',
        duration: 5,
        resolution: '720p',
        aspectRatio: '16:9',
        startImageUrl: 'https://cdn.example.com/start.jpg',
        endImageUrl: 'https://cdn.example.com/end.jpg',
      })).rejects.toThrow('Kling 4.0 Flash supports a start frame only.');
    });

    it('sends Kling 4.0 Flash pictures as image_urls with @image_N, and names Flash when an @ names nothing', async () => {
      expect(await providerBodyFor({
        model: 'kling-4.0-flash',
        duration: 8,
        resolution: '720p',
        aspectRatio: '1:1',
        prompt: '@chef lifts @dish toward the camera.',
        referenceMode: 'elements',
        elements: [chef, dish],
        elementImageUrls: ['https://cdn.example.com/chef.jpg', 'https://cdn.example.com/dish.jpg'],
      })).toEqual({
        model: 'kling-4.0/flash-reference-to-video',
        input: {
          prompt: '@image_1 lifts @image_2 toward the camera.',
          duration: 8,
          resolution: '720p',
          aspect_ratio: '1:1',
          image_urls: ['https://cdn.example.com/chef.jpg', 'https://cdn.example.com/dish.jpg'],
        },
        callBackUrl: expect.any(String),
      });

      await expect(providerBodyFor({
        model: 'kling-4.0-flash',
        duration: 5,
        resolution: '720p',
        aspectRatio: '16:9',
        prompt: 'Email chef@example.com.',
      })).rejects.toThrow(
        'Kling 4.0 Flash reads every @ as a mention of an attached reference picture, and this run has none. Take the @ out of @example.com.',
      );
    });

    it('sends Gemini Omni 1.2 Flash an integer duration, frames or image_urls, and no clip', async () => {
      const common = { model: 'gemini-omni-1.2-flash', resolution: '4k', aspectRatio: '9:16' };
      expect(await providerBodyFor({ ...common, duration: 15 })).toEqual({
        model: 'google/gemini-omni-flash-1-2',
        input: { prompt: PROMPT, duration: 15, aspect_ratio: '9:16', resolution: '4k' },
        callBackUrl: expect.any(String),
      });

      expect(await providerBodyFor({
        ...common,
        duration: 10,
        startImageUrl: 'https://cdn.example.com/start.jpg',
        endImageUrl: 'https://cdn.example.com/end.jpg',
      })).toEqual({
        model: 'google/gemini-omni-flash-1-2',
        input: {
          prompt: PROMPT,
          duration: 10,
          aspect_ratio: '9:16',
          resolution: '4k',
          first_frame_url: 'https://cdn.example.com/start.jpg',
          last_frame_url: 'https://cdn.example.com/end.jpg',
        },
        callBackUrl: expect.any(String),
      });

      const references = await providerBodyFor({
        ...common,
        duration: 6,
        referenceMode: 'elements',
        prompt: '@chef serves @dish.',
        elements: [chef, dish],
        elementImageUrls: ['https://cdn.example.com/chef.jpg', 'https://cdn.example.com/dish.jpg'],
      });
      expect((references as { input: Record<string, unknown> }).input).toMatchObject({
        duration: 6,
        image_urls: ['https://cdn.example.com/chef.jpg', 'https://cdn.example.com/dish.jpg'],
      });
      expect((references as { input: Record<string, unknown> }).input).not.toHaveProperty('video_list');
    });

    it('refuses a Gemini Omni 1.2 Flash frame pair over 10 seconds, and a lone end frame, before anything is held', async () => {
      const common = { model: 'gemini-omni-1.2-flash', resolution: '720p', aspectRatio: '16:9' };
      await expect(providerBodyFor({
        ...common,
        duration: 11,
        startImageUrl: 'https://cdn.example.com/start.jpg',
        endImageUrl: 'https://cdn.example.com/end.jpg',
      })).rejects.toThrow('Gemini Omni 1.2 Flash keeps a start and end frame run to 10 seconds; drop the end frame for a longer clip.');
      // A start frame alone reaches 15.
      expect(await providerBodyFor({ ...common, duration: 15, startImageUrl: 'https://cdn.example.com/start.jpg' })).toMatchObject({
        input: { duration: 15, first_frame_url: 'https://cdn.example.com/start.jpg' },
      });
      await expect(providerBodyFor({
        ...common,
        duration: 5,
        endImageUrl: 'https://cdn.example.com/end.jpg',
      })).rejects.toThrow('Add a start frame to use an end frame with this model.');
    });
  });

  describe('the five Kie video models added 2026-10-08', () => {
    // Bodies pinned to docs/model-api-references/{wan-3-0,pixverse-v6,gemini-omni-1-1-flash,
    // grok-imagine-video-1-5}.md. Each run returns the provider body the mock saw.
    async function providerBodyFor(params: Record<string, unknown>) {
      const { startVideoGeneration } = await import('@/lib/generation-services');
      let providerBody: Record<string, unknown> | null = null;
      vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
        providerBody = JSON.parse(String(init?.body));
        return {
          ok: true,
          json: async () => ({ code: 200, data: { taskId: 'task-new-video-1' } }),
        } as Response;
      });
      const { supabase } = createSupabaseMock();
      await startVideoGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'A chef plates a dish under warm kitchen light.',
        ...(params as object),
      } as Parameters<typeof startVideoGeneration>[0]);
      return providerBody as Record<string, unknown> | null;
    }

    it('sends Wan 3.0 its own body: audio, uppercase resolution, no 2.7 extender fields', async () => {
      const body = await providerBodyFor({ model: 'wan-3.0', duration: 6, resolution: '720P', aspectRatio: '16:9', sound: true });
      expect(body).toMatchObject({
        model: 'wan/3-0-video',
        input: {
          prompt: 'A chef plates a dish under warm kitchen light.',
          resolution: '720P',
          duration: 6,
          audio: true,
          aspect_ratio: '16:9',
        },
      });
      const input = (body as { input: Record<string, unknown> }).input;
      for (const key of ['prompt_extend', 'negative_prompt', 'watermark', 'ratio', 'nsfw_checker', 'seed']) {
        expect(input, key).not.toHaveProperty(key);
      }
    });

    it('sends Wan 3.0 frames as first_frame_url and last_frame_url with the ratio left to the model', async () => {
      const body = await providerBodyFor({
        model: 'wan-3.0',
        duration: 10,
        resolution: '480P',
        aspectRatio: '9:16',
        startImageUrl: 'https://cdn.example.com/start.jpg',
        endImageUrl: 'https://cdn.example.com/end.jpg',
      });
      expect(body).toMatchObject({
        model: 'wan/3-0-video',
        input: {
          prompt: 'A chef plates a dish under warm kitchen light.',
          resolution: '480P',
          duration: 10,
          audio: false,
          first_frame_url: 'https://cdn.example.com/start.jpg',
          last_frame_url: 'https://cdn.example.com/end.jpg',
        },
      });
      expect((body as { input: Record<string, unknown> }).input).not.toHaveProperty('aspect_ratio');
    });

    it('sends Wan 3.0 Prime references as reference_*_urls and keeps a reference run to 15 s', async () => {
      const body = await providerBodyFor({
        model: 'wan-3.0-prime',
        duration: 15,
        resolution: '1080P',
        aspectRatio: '1:1',
        referenceMode: 'elements',
        elements: [{ id: 'element-1', displayName: 'The chef', handle: '@chef', storagePath: null, sourceGenerationId: null }],
        elementImageUrls: ['https://cdn.example.com/chef.jpg'],
        referenceVideoUrls: ['https://cdn.example.com/plating.mp4'],
        referenceAudioUrls: ['https://cdn.example.com/voice.mp3'],
      });
      expect(body).toMatchObject({
        model: 'wan/3-0-video-prime',
        input: {
          resolution: '1080P',
          duration: 15,
          audio: false,
          aspect_ratio: '1:1',
          reference_image_urls: ['https://cdn.example.com/chef.jpg'],
          reference_video_urls: ['https://cdn.example.com/plating.mp4'],
          reference_audio_urls: ['https://cdn.example.com/voice.mp3'],
        },
      });
      expect((body as { input: Record<string, unknown> }).input).not.toHaveProperty('first_frame_url');

      await expect(providerBodyFor({
        model: 'wan-3.0',
        duration: 16,
        resolution: '480P',
        aspectRatio: '1:1',
        referenceMode: 'elements',
        referenceVideoUrls: ['https://cdn.example.com/plating.mp4'],
      })).rejects.toThrow('reference runs may be at most 15 seconds');
    });

    it('starts a clip on the link it was measured from, without resolving or checking it again', async () => {
      // Someone else's result, admitted when the run was priced (resolveBillableInputDurations).
      const original = 'generated_videos/user-2/generated_task-original.mp4';
      const measured = 'https://project.supabase.co/storage/v1/object/sign/generated_videos/user-2/generated_task-original.mp4?token=measured';
      const run = { model: 'wan-3.0-prime', duration: 10, resolution: '1080P', aspectRatio: '1:1', referenceMode: 'elements', referenceVideoUrls: [original] };
      sharedImportMocks.resolveRemixResultMedia.mockClear();

      const body = await providerBodyFor({ ...run, resolvedMediaSources: new Map([[original, measured]]) });
      expect(body).toMatchObject({ input: { reference_video_urls: [measured] } });
      expect(sharedImportMocks.resolveRemixResultMedia).not.toHaveBeenCalled();

      // Not resolved before, it is asked about again, and this harness's gate refuses it.
      await expect(providerBodyFor(run)).rejects.toThrow('Media references must belong to the authenticated user.');
      expect(sharedImportMocks.resolveRemixResultMedia).toHaveBeenCalledWith(expect.objectContaining({ source: original }));
    });

    it('routes PixVerse V6 by shape: text, start frame, frame pair, named references', async () => {
      const common = { model: 'pixverse-v6', duration: 5, resolution: '540p', aspectRatio: '16:9', sound: true };

      expect(await providerBodyFor(common)).toMatchObject({
        model: 'pixverse-v6/text-to-video',
        input: {
          prompt: 'A chef plates a dish under warm kitchen light.',
          quality: '540p',
          duration: 5,
          generate_audio_switch: true,
          aspect_ratio: '16:9',
        },
      });

      const startFrame = await providerBodyFor({ ...common, startImageUrl: 'https://cdn.example.com/start.jpg' });
      expect(startFrame).toMatchObject({
        model: 'pixverse-v6/image-to-video',
        input: {
          prompt: 'A chef plates a dish under warm kitchen light.',
          quality: '540p',
          duration: 5,
          generate_audio_switch: true,
          image_urls: ['https://cdn.example.com/start.jpg'],
        },
      });
      // image-to-video and transition have no ratio field; the picture sets it.
      expect((startFrame as { input: Record<string, unknown> }).input).not.toHaveProperty('aspect_ratio');

      expect(await providerBodyFor({
        ...common,
        startImageUrl: 'https://cdn.example.com/start.jpg',
        endImageUrl: 'https://cdn.example.com/end.jpg',
      })).toMatchObject({
        model: 'pixverse-v6/transition',
        input: {
          prompt: 'A chef plates a dish under warm kitchen light.',
          quality: '540p',
          duration: 5,
          generate_audio_switch: true,
          first_frame_image_url: 'https://cdn.example.com/start.jpg',
          last_frame_image_url: 'https://cdn.example.com/end.jpg',
        },
      });

      const reference = await providerBodyFor({
        ...common,
        prompt: '@chef lifts the plate toward the camera.',
        referenceMode: 'elements',
        elements: [{ id: 'element-1', displayName: 'The chef', handle: '@chef', storagePath: null, sourceGenerationId: null }],
        elementImageUrls: ['https://cdn.example.com/chef.jpg'],
      });
      expect(reference).toMatchObject({
        model: 'pixverse-v6/reference-to-video',
        input: {
          quality: '540p',
          duration: 5,
          generate_audio_switch: true,
          aspect_ratio: '16:9',
          image_references: [{ image_url: 'https://cdn.example.com/chef.jpg', type: 'subject', ref_name: 'chef' }],
        },
      });
      // The compiled prompt keeps the @mention the provider resolves through ref_name.
      expect(String((reference as { input: { prompt: string } }).input.prompt)).toContain('@chef lifts the plate');
    });

    it('sends Gemini Omni 1.1 Flash frames as a pair, or pictures and one clip, never both', async () => {
      expect(await providerBodyFor({
        model: 'gemini-omni-1.1-flash',
        duration: 6,
        resolution: '360p',
        aspectRatio: '9:16',
        startImageUrl: 'https://cdn.example.com/start.jpg',
        endImageUrl: 'https://cdn.example.com/end.jpg',
      })).toMatchObject({
        model: 'google/gemini-omni-flash-1-1',
        input: {
          prompt: 'A chef plates a dish under warm kitchen light.',
          duration: '6',
          aspect_ratio: '9:16',
          resolution: '360p',
          first_frame_url: 'https://cdn.example.com/start.jpg',
          last_frame_url: 'https://cdn.example.com/end.jpg',
        },
      });

      const pictures = await providerBodyFor({
        model: 'gemini-omni-1.1-flash',
        duration: 8,
        resolution: '4k',
        aspectRatio: '16:9',
        referenceMode: 'elements',
        elements: [{ id: 'element-1', displayName: 'The chef', handle: '@chef', storagePath: null, sourceGenerationId: null }],
        elementImageUrls: ['https://cdn.example.com/chef.jpg'],
        referenceVideoUrls: ['https://cdn.example.com/plating.mp4'],
      });
      expect(pictures).toMatchObject({
        model: 'google/gemini-omni-flash-1-1',
        input: {
          duration: '8',
          resolution: '4k',
          image_urls: ['https://cdn.example.com/chef.jpg'],
          video_list: [{ url: 'https://cdn.example.com/plating.mp4', start: 0, ends: 8 }],
        },
      });
      for (const key of ['first_frame_url', 'last_frame_url', 'audio_ids', 'character_ids']) {
        expect((pictures as { input: Record<string, unknown> }).input, key).not.toHaveProperty(key);
      }

      await expect(providerBodyFor({
        model: 'gemini-omni-1.1-flash',
        duration: 4,
        resolution: '720p',
        aspectRatio: '16:9',
        startImageUrl: 'https://cdn.example.com/start.jpg',
        referenceVideoUrls: ['https://cdn.example.com/plating.mp4'],
      })).rejects.toThrow('reference clips or frames, not both');
    });

    it('sends Grok Imagine Video 1.5 without a mode, and a ratio only when no single picture sets it', async () => {
      expect(await providerBodyFor({ model: 'grok-imagine-video-1.5', duration: 3, resolution: '720p', aspectRatio: '3:2' })).toMatchObject({
        model: 'grok-imagine-video-1-5-preview',
        input: {
          prompt: 'A chef plates a dish under warm kitchen light.',
          duration: 3,
          resolution: '720p',
          nsfw_checker: true,
          aspect_ratio: '3:2',
        },
      });

      const inputOf = (body: Record<string, unknown> | null) => (body as { input: Record<string, unknown> }).input;
      const pictures = (count: number) => Array.from({ length: count }, (_, index) => `https://cdn.example.com/picture-${index + 1}.jpg`);
      const common = { model: 'grok-imagine-video-1.5', duration: 15, resolution: '480p', aspectRatio: '3:2' };

      // Frames go as first_frame_url and last_frame_url (re-read 2026-10-29; a paid run kept
      // both), never in image_urls, and the start frame sets the shape.
      const frames = inputOf(await providerBodyFor({
        ...common,
        startImageUrl: 'https://cdn.example.com/start.jpg',
        endImageUrl: 'https://cdn.example.com/end.jpg',
      }));
      expect(frames).toMatchObject({
        duration: 15,
        resolution: '480p',
        first_frame_url: 'https://cdn.example.com/start.jpg',
        last_frame_url: 'https://cdn.example.com/end.jpg',
      });
      for (const key of ['image_urls', 'aspect_ratio', 'mode']) expect(frames, key).not.toHaveProperty(key);

      // References keep the start frame beside them, as Wan 2.7's do; an end frame is the
      // frames side's alone.
      const besideStart = inputOf(await providerBodyFor({
        ...common,
        referenceMode: 'elements',
        startImageUrl: 'https://cdn.example.com/start.jpg',
        imageUrls: pictures(2),
      }));
      expect(besideStart).toMatchObject({ image_urls: pictures(2), first_frame_url: 'https://cdn.example.com/start.jpg' });
      for (const key of ['last_frame_url', 'aspect_ratio']) expect(besideStart, key).not.toHaveProperty(key);

      // Several pictures without a frame take the ratio; one sets the shape itself.
      expect(inputOf(await providerBodyFor({ ...common, referenceMode: 'elements', imageUrls: pictures(7) })))
        .toMatchObject({ image_urls: pictures(7), aspect_ratio: '3:2' });
      const single = inputOf(await providerBodyFor({ ...common, referenceMode: 'elements', imageUrls: pictures(1) }));
      expect(single).toMatchObject({ image_urls: pictures(1) });
      for (const key of ['first_frame_url', 'aspect_ratio']) expect(single, key).not.toHaveProperty(key);

      await expect(providerBodyFor({ ...common, referenceMode: 'elements', imageUrls: pictures(8) }))
        .rejects.toThrow('supports up to 7 image references');
    });

    it('holds both Grok ids at 1080p to what Kie runs there, before any provider call', async () => {
      const pictures = (count: number) => Array.from({ length: count }, (_, index) => `https://cdn.example.com/picture-${index + 1}.jpg`);
      const start = 'https://cdn.example.com/start.jpg';
      const end = 'https://cdn.example.com/end.jpg';
      // Kie, paid runs 2026-12-18: "1080p is only supported for text-to-video or a single image
      // used as the first frame". Routes that quote without the input counts reach this point too.
      const preview = { model: 'grok-imagine-video-1.5', duration: 8, resolution: '1080p', aspectRatio: '16:9' };
      expect(await providerBodyFor(preview)).toMatchObject({ input: { resolution: '1080p' } });
      expect(await providerBodyFor({ ...preview, startImageUrl: start }))
        .toMatchObject({ input: { resolution: '1080p', first_frame_url: start } });
      const NOT_AT_1080P = 'Grok Imagine Video 1.5 takes text or a start frame alone at 1080p.';
      // Refused before the provider is called (and before the hold, which comes after the body).
      const refusedUnsent = async (params: Record<string, unknown>, message: string) => {
        vi.mocked(fetch).mockClear();
        await expect(providerBodyFor(params)).rejects.toThrow(message);
        expect(vi.mocked(fetch)).not.toHaveBeenCalled();
      };
      await refusedUnsent({ ...preview, startImageUrl: start, endImageUrl: end }, NOT_AT_1080P);
      // The legacy route sends a frame pair in references mode, which its quote counts as none.
      await refusedUnsent({ ...preview, referenceMode: 'elements', startImageUrl: start, endImageUrl: end }, NOT_AT_1080P);
      await refusedUnsent({ ...preview, referenceMode: 'elements', imageUrls: pictures(1) }, NOT_AT_1080P);
      await refusedUnsent({ ...preview, referenceMode: 'elements', startImageUrl: start, imageUrls: pictures(1) }, NOT_AT_1080P);

      // The older id takes one picture at 1080p (a paid run took one on 2026-12-18).
      const older = { model: 'grok-imagine-video', duration: 6, resolution: '1080p', aspectRatio: '16:9', mode: 'normal' };
      expect(await providerBodyFor({ ...older, referenceMode: 'elements', imageUrls: pictures(1) }))
        .toMatchObject({ input: { resolution: '1080p', image_urls: pictures(1) } });
      await refusedUnsent({ ...older, referenceMode: 'elements', imageUrls: pictures(2) }, 'Grok Imagine Video takes one picture at 1080p.');
    });

    it('sends Grok Imagine Video up to seven pictures, and its start frame alone', async () => {
      const inputOf = (body: Record<string, unknown> | null) => (body as { input: Record<string, unknown> }).input;
      const pictures = (count: number) => Array.from({ length: count }, (_, index) => `https://cdn.example.com/picture-${index + 1}.jpg`);
      const common = { model: 'grok-imagine-video', duration: 6, resolution: '480p', aspectRatio: '16:9', mode: 'normal' };

      // grok-imagine/image-to-video takes up to 7 image_urls (re-read 2026-10-29; Kie refuses
      // an eighth), and reads aspect_ratio "only in multi-image generation mode".
      const several = await providerBodyFor({ ...common, referenceMode: 'elements', imageUrls: pictures(7) });
      expect(several).toMatchObject({
        model: 'grok-imagine/image-to-video',
        input: { image_urls: pictures(7), aspect_ratio: '16:9', mode: 'normal' },
      });

      // It has no frame field: the start frame is a single picture, whose shape the video takes.
      const start = await providerBodyFor({ ...common, startImageUrl: 'https://cdn.example.com/start.jpg' });
      expect(start).toMatchObject({ model: 'grok-imagine/image-to-video', input: { image_urls: ['https://cdn.example.com/start.jpg'] } });
      expect(inputOf(start)).not.toHaveProperty('aspect_ratio');

      await expect(providerBodyFor({ ...common, referenceMode: 'elements', imageUrls: pictures(8) }))
        .rejects.toThrow('supports up to 7 image references');
      // A start frame and pictures would be one list to Kie, read as references.
      await expect(providerBodyFor({
        ...common,
        referenceMode: 'elements',
        startImageUrl: 'https://cdn.example.com/start.jpg',
        references: pictures(2).map((url, index) => ({
          url,
          handle: `@picture${index + 1}`,
          displayName: `Picture ${index + 1}`,
          storagePath: null,
          sourceGenerationId: null,
        })),
      })).rejects.toThrow('cannot be combined with start or end frames');
    });
  });

  // One-tap templates (generation-preset-scope.ts): the template's prompt is the provider's, never
  // the row's, so no read of the creation has it to give out.
  it('keeps a one-tap template\'s prompt off the row and records its version, while the provider gets it whole', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    const { withGenerationPresetVersion } = await import('@/lib/generation-preset-scope');
    let providerBody: Record<string, unknown> | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-preset-video-1' } }),
      } as Response;
    });

    const { supabase, generations, rpcCalls } = createSupabaseMock();
    const start = (presetVersionId: string | null) => {
      const run = () => startVideoGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        clientRequestKeyHash: (presetVersionId ? 'p' : 'q').repeat(64),
        prompt: 'Put the person from the photo into the clip, in the clip\'s costume.',
        model: 'kling-3.0-video',
        duration: 5,
        mode: 'std',
        aspectRatio: '9:16',
      });
      return presetVersionId ? withGenerationPresetVersion(presetVersionId, run) : run();
    };

    await start('preset-version-1');
    expect(providerBody).toMatchObject({
      input: { prompt: 'Put the person from the photo into the clip, in the clip\'s costume.' },
    });
    expect(rpcCalls[0]).toEqual({
      fn: 'start_generation',
      args: expect.objectContaining({ p_prompt: null, p_preset_version_id: 'preset-version-1' }),
    });
    const recorded = rpcCalls[0].args.p_workflow_settings as Record<string, unknown>;
    expect(recorded).toMatchObject({ model: 'kling-3.0-video', aspectRatio: '9:16', duration: 5 });
    expect(Object.keys(recorded).filter((key) => /prompt/i.test(key))).toEqual([]);
    expect(generations[0].prompt).toBeUndefined();

    // Every other start calls the function exactly as before.
    await start(null);
    const ordinary = rpcCalls.filter((call) => call.fn === 'start_generation')[1];
    expect(ordinary.args).not.toHaveProperty('p_preset_version_id');
    expect(ordinary.args.p_prompt).toBe('Put the person from the photo into the clip, in the clip\'s costume.');
  });

  it('refuses a template step run inside a preset\'s scope rather than record either', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    const { withGenerationPresetVersion } = await import('@/lib/generation-preset-scope');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { supabase, rpcCalls } = createSupabaseMock();
    await expect(withGenerationPresetVersion('preset-version-1', () => startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'A template step.',
      model: 'kling-3.0-video',
      duration: 5,
      mode: 'std',
      aspectRatio: '9:16',
      privateRecipe: true,
      persistInputMedia: false,
      templateContext: { runId: 'run-1', stepId: 'step-1' },
    }))).rejects.toMatchObject({ message: 'A template step cannot run as a preset.' });
    expect(rpcCalls.filter((call) => call.fn.startsWith('start_'))).toEqual([]);
  });

  it('keeps a template video recipe out of the generation row while sending it to the provider', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-template-video-1' } }),
      } as Response;
    });

    const { supabase, generations, inputMediaRows, rpcCalls, uploads } = createSupabaseMock();
    await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      clientRequestKeyHash: 'v'.repeat(64),
      prompt: 'Turn the rider into a spectral flaming hero.',
      model: 'kling-3.0-video',
      duration: 5,
      mode: 'std',
      aspectRatio: '9:16',
      privateRecipe: true,
      persistInputMedia: false,
      templateContext: { runId: 'run-1', stepId: 'step-video-1' },
    });

    expect(providerBody).toMatchObject({
      input: { prompt: 'Turn the rider into a spectral flaming hero.' },
    });
    expect(rpcCalls[0]).toEqual({
      fn: 'start_template_generation',
      args: expect.objectContaining({
        p_template_run_id: 'run-1',
        p_template_run_step_id: 'step-video-1',
      }),
    });
    expect(rpcCalls[0].args).not.toHaveProperty('p_prompt');
    expect(rpcCalls[0].args).not.toHaveProperty('p_workflow_settings');
    expect(generations[0]).toMatchObject({
      prompt: undefined,
      workflow_settings: {},
      template_run_id: 'run-1',
      template_run_step_id: 'step-video-1',
    });
    expect(uploads).toEqual([]);
    expect(inputMediaRows).toEqual([]);
  });

  // The hand-written branches in startImageGeneration run whenever a model's loaded entry is
  // not on kie-task-v1 (no published entry yet, or one still on image-v1). Each must send what
  // the adapter sends: GPT Image 2.6 Economy refuses any field it does not name, and Kie judges
  // a body only after the hold (docs/model-api-references/{seedream-5-5,gpt-image-2-6,
  // minimax-h3-image}.md, 2026-11-14).
  it.each([
    ['seedream-5.5', '2K'],
    ['gpt-image-2.6', '1K'],
    ['minimax-h3-image', '4K'],
    // docs/model-api-references/nano-banana-3.md, 2026-12-12.
    ['nano-banana-3', '4K'],
  ] as const)('%s: the hand-written body is the adapter body, with and without references', async (modelId, resolution) => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const { buildCodeGenerationModelOperations } = await import('@/lib/generation-model-runtime');
    const { buildGenerationProviderRequest } = await import('@/lib/generation-model-adapters');
    const operation = buildCodeGenerationModelOperations().find((candidate) => candidate.modelId === modelId)!;
    expect(operation.adapterKey).toBe('kie-task-v1');
    const ladder = { ...operation, adapterKey: 'image-v1' as const, adapterConfig: {} };
    const PROMPT = 'A ceramic mug on a marble counter.';
    const settings = { aspectRatio: '1:1', resolution, outputFormat: 'jpg' as const };
    const references = ['https://cdn.example.com/hero.jpg', 'https://cdn.example.com/reference.jpg'];

    for (const imageUrls of [[], references]) {
      let providerBody: Record<string, unknown> | null = null;
      vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
        providerBody = JSON.parse(String(init?.body));
        return { ok: true, json: async () => ({ code: 200, data: { taskId: 'task-image-ladder-1' } }) } as Response;
      });
      const { supabase } = createSupabaseMock();
      await startImageGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: PROMPT,
        model: modelId,
        ...settings,
        imageUrls,
        persistInputMedia: false,
        operationalConfig: ladder,
      });

      const adapted = buildGenerationProviderRequest({
        operation,
        prompt: PROMPT,
        settings: { ...settings, googleSearch: false },
        inputs: imageUrls.map((url) => ({ slot: 'imageReferences', kind: 'image' as const, url })),
      }).body as Record<string, unknown>;
      const sent = providerBody as unknown as Record<string, unknown>;
      expect({ model: sent.model, input: sent.input }, `${modelId} with ${imageUrls.length} references`)
        .toEqual({ model: adapted.model, input: adapted.input });
    }
  });

  describe('Ideogram 4.6 Dev (docs/model-api-references/ideogram-4-6-dev.md, 2026-12-19)', () => {
    async function ideogramBody(params: Record<string, unknown>) {
      const { startImageGeneration } = await import('@/lib/generation-services');
      let providerBody: Record<string, unknown> | null = null;
      vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
        providerBody = JSON.parse(String(init?.body));
        return { ok: true, json: async () => ({ code: 200, data: { taskId: 'task-ideogram-4-6' } }) } as Response;
      });
      const { supabase } = createSupabaseMock();
      await startImageGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'A travel poster for a seaside town, bold lettering across the top.',
        model: 'ideogram-4.6-dev',
        aspectRatio: '3:4',
        resolution: '2K',
        outputFormat: 'jpg',
        persistInputMedia: false,
        ...(params as object),
      } as Parameters<typeof startImageGeneration>[0]);
      return providerBody as unknown as Record<string, unknown>;
    }

    it('sends text with a custom size for the ratio and tier, and Kie\'s prompt expansion on', async () => {
      expect(await ideogramBody({})).toEqual({
        model: 'ideogram/v4-6-dev-text-to-image',
        input: {
          prompt: 'A travel poster for a seaside town, bold lettering across the top.',
          image_size: { width: 1536, height: 2048 },
          enable_prompt_expansion: true,
        },
        callBackUrl: expect.any(String),
      });
      const fourK = await ideogramBody({ aspectRatio: '16:9', resolution: '4K' });
      expect((fourK.input as Record<string, unknown>).image_size).toEqual({ width: 4096, height: 2304 });
    });

    it('sends an edit with the first picture as image_url, the rest as reference_image_urls, and no expansion field', async () => {
      const body = await ideogramBody({
        prompt: 'Swap the jacket for the one in the second picture; keep everything else the same.',
        imageUrls: ['https://cdn.example.com/portrait.jpg', 'https://cdn.example.com/jacket.jpg'],
      });
      expect(body).toMatchObject({
        model: 'ideogram/v4-6-dev-edit',
        input: {
          image_size: { width: 1536, height: 2048 },
          image_url: 'https://cdn.example.com/portrait.jpg',
          reference_image_urls: ['https://cdn.example.com/jacket.jpg'],
        },
      });
      expect(body.input as Record<string, unknown>).not.toHaveProperty('enable_prompt_expansion');
    });
  });

  describe('Muse Image 2.0 (docs/model-api-references/muse-image-2-0.md, 2026-12-26)', () => {
    async function museImageRun(params: Record<string, unknown>) {
      const { startImageGeneration } = await import('@/lib/generation-services');
      const providerBodies: Array<Record<string, unknown>> = [];
      vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
        providerBodies.push(JSON.parse(String(init?.body)));
        return { ok: true, json: async () => ({ code: 200, data: { taskId: 'task-muse-image-1' } }) } as Response;
      });
      const { supabase, rpcCalls } = createSupabaseMock();
      const run = startImageGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'A ceramic mug on a marble counter.',
        model: 'muse-image-2.0',
        aspectRatio: '1:1',
        resolution: '1K',
        outputFormat: 'jpg',
        persistInputMedia: false,
        ...(params as object),
      } as Parameters<typeof startImageGeneration>[0]);
      return { run, providerBodies, rpcCalls };
    }

    it("sends text with Kie's name for a JPEG and no pictures, at one credit", async () => {
      const { run, providerBodies, rpcCalls } = await museImageRun({ aspectRatio: '21:9', resolution: '2K' });
      await run;
      expect(providerBodies).toEqual([{
        model: 'muse/image-2-0',
        input: { prompt: 'A ceramic mug on a marble counter.', aspect_ratio: '21:9', resolution: '2K', output_format: 'jpeg' },
        callBackUrl: expect.any(String),
      }]);
      expect(rpcCalls.find((call) => call.fn === 'start_generation')!.args).toMatchObject({ p_model: 'muse-image-2.0', p_cost: 1 });
    });

    it('sends pictures in order and names each by its place', async () => {
      const { run, providerBodies } = await museImageRun({
        prompt: 'Put the bottle from @bottle in the hand of @model.',
        outputFormat: 'png',
        elements: ['@model', '@bottle'].map((handle) => ({
          id: handle, displayName: handle.slice(1), handle, storagePath: null, sourceGenerationId: null,
        })),
        imageUrls: ['https://cdn.example.com/model.png', 'https://cdn.example.com/bottle.png'],
      });
      await run;
      expect(providerBodies[0]).toMatchObject({
        model: 'muse/image-2-0',
        input: {
          output_format: 'png',
          images: ['https://cdn.example.com/model.png', 'https://cdn.example.com/bottle.png'],
        },
      });
      expect(String((providerBodies[0].input as Record<string, unknown>).prompt))
        .toContain('Put the bottle from @Image2 in the hand of @Image1.');
    });

    it('refuses a name with no picture behind it before it holds a credit', async () => {
      const { run, providerBodies, rpcCalls } = await museImageRun({
        prompt: 'Use the light of @Image3.',
        imageUrls: ['https://cdn.example.com/a.png', 'https://cdn.example.com/b.png'],
      });
      await expect(run).rejects.toThrow('Muse Image 2.0 reads @Image3 as an attached picture, and this run has 2.');
      expect(providerBodies).toEqual([]);
      expect(rpcCalls.filter((call) => call.fn === 'start_generation')).toEqual([]);
    });
  });

  describe('Kling Image 4.0 (docs/model-api-references/kling-4-0-image.md, 2026-12-12)', () => {
    async function klingImageBody(params: Record<string, unknown>) {
      const { startImageGeneration } = await import('@/lib/generation-services');
      let providerBody: Record<string, unknown> | null = null;
      vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
        providerBody = JSON.parse(String(init?.body));
        return { ok: true, json: async () => ({ code: 200, data: { taskId: 'task-kling-image-1' } }) } as Response;
      });
      const { supabase } = createSupabaseMock();
      await startImageGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'A ceramic mug on a marble counter.',
        model: 'kling-4.0-image',
        aspectRatio: '1:1',
        resolution: '2K',
        outputFormat: 'jpg',
        persistInputMedia: false,
        ...(params as object),
      } as Parameters<typeof startImageGeneration>[0]);
      return providerBody as unknown as Record<string, unknown>;
    }

    it('sends text with a lowercase resolution, one picture in the default mode, and no other field', async () => {
      expect(await klingImageBody({ aspectRatio: '21:9', resolution: '4K' })).toEqual({
        model: 'kling-4-0/image',
        input: { prompt: 'A ceramic mug on a marble counter.', aspect_ratio: '21:9', resolution: '4k', mode: 'default', count: 1 },
        callBackUrl: expect.any(String),
      });
    });

    it('sends named pictures as image_urls with each @name as its @image_N, and no legend', async () => {
      const body = await klingImageBody({
        prompt: '@mug sits beside @plant in morning light.',
        references: [
          { url: 'https://cdn.example.com/mug.jpg', displayName: 'Mug', handle: '@mug', storagePath: null, sourceGenerationId: null },
          { url: 'https://cdn.example.com/plant.jpg', displayName: 'Plant', handle: '@plant', storagePath: null, sourceGenerationId: null },
        ],
      });
      expect(body).toEqual({
        model: 'kling-4-0/image',
        input: {
          prompt: '@image_1 sits beside @image_2 in morning light.',
          aspect_ratio: '1:1',
          resolution: '2k',
          mode: 'default',
          count: 1,
          image_urls: ['https://cdn.example.com/mug.jpg', 'https://cdn.example.com/plant.jpg'],
        },
        callBackUrl: expect.any(String),
      });
    });

    it('opens on its first resolution, 2K, when a start names none (it has no 1K)', async () => {
      // Review of #1067: the start's 1K default was refused for Kling Image 4.0.
      expect(await klingImageBody({ resolution: undefined })).toMatchObject({
        model: 'kling-4-0/image',
        input: { resolution: '2k' },
      });
    });

    it('refuses an @ that would name no attached picture before anything is held', async () => {
      await expect(klingImageBody({ prompt: 'A poster that says hello@example.com.' })).rejects.toThrow(
        'Kling Image 4.0 reads every @ as a mention of an attached reference picture, and this run has none. Take the @ out of @example.com.',
      );
      expect(fetch).not.toHaveBeenCalledWith(expect.stringContaining('createTask'), expect.anything());
    });
  });

  it('sends image generations with named elements first and stores compiled prompt metadata', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-image-advanced-1' } }),
      } as Response;
    });

    const { supabase, generations } = createSupabaseMock();
    await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Use @hero on a clean tabletop scene.',
      model: 'nano-banana-2',
      imageUrls: [
        'https://cdn.example.com/hero.jpg',
        'https://cdn.example.com/reference.jpg',
      ],
      elements: [
        {
          id: 'element-1',
          displayName: 'Hero bottle',
          handle: '@hero',
          storagePath: null,
          sourceGenerationId: null,
        },
      ],
    });

    expect(providerBody).toMatchObject({
      model: 'nano-banana-2',
      input: {
        image_input: [
          'https://cdn.example.com/hero.jpg',
          'https://cdn.example.com/reference.jpg',
        ],
      },
    });
    expect(generations[0].workflow_settings?.elements).toEqual([
      expect.objectContaining({
        handle: '@hero',
        displayName: 'Hero bottle',
      }),
    ]);
    expect(String(generations[0].workflow_settings?.compiledPrompt)).toContain('@hero');
  });

  it('snapshots uploaded image inputs after creating the generation record', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-image-snapshot-1' } }),
    } as Response);

    const { supabase, uploads, inputMediaRows } = createSupabaseMock();
    const result = await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Use @hero in a clean scene.',
      model: 'nano-banana-2',
      imageUrls: ['https://signed.example.com/hero.png'],
      elements: [
        {
          id: 'element-1',
          displayName: 'Hero product',
          handle: '@hero',
          storagePath: 'uploads/user-1/hero.png',
          sourceGenerationId: null,
        },
      ],
    });

    expect(result.generationId).toBe('gen-1');
    expect(uploads).toContainEqual({
      bucket: 'generation_inputs',
      filePath: 'user-1/gen-1/00-reference_image.png',
    });
    expect(inputMediaRows[0]).toMatchObject({
      generation_id: 'gen-1',
      user_id: 'user-1',
      media_type: 'image',
      role: 'reference_image',
      label: 'Hero product',
      storage_path: 'generation_inputs/user-1/gen-1/00-reference_image.png',
      metadata: expect.objectContaining({
        handle: '@hero',
      }),
    });
  });

  it('imports an authorized shared remix reference and dispatches the caller-owned copy', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-image-remix-import-1' } }),
      } as Response;
    });

    const foreignReference =
      'https://project.supabase.co/storage/v1/object/sign/generation_inputs/user-2/gen-9/00-reference_image.jpg?token=orig';
    const importedSignedUrl =
      'https://project.supabase.co/storage/v1/object/sign/generation_inputs/user-1/remix-imports/gen-9/00-reference_image.jpg?token=copy';
    sharedImportMocks.importSharedGenerationInputMedia.mockResolvedValueOnce({
      outcome: 'imported',
      storagePath: 'generation_inputs/user-1/remix-imports/gen-9/00-reference_image.jpg',
      signedUrl: importedSignedUrl,
    } as never);

    const { supabase } = createSupabaseMock();
    await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Remix of a shared look.',
      model: 'nano-banana-2',
      imageUrls: [foreignReference],
      // The post the start says it came from: the import's key to a creation shared by link.
      sourcePostId: 'post-shared-by-link',
    });

    expect(sharedImportMocks.importSharedGenerationInputMedia).toHaveBeenCalledWith({
      source: foreignReference,
      viewerUserId: 'user-1',
      sourcePostId: 'post-shared-by-link',
    });
    expect(providerBody).toMatchObject({
      input: { image_input: [importedSignedUrl] },
    });
  });

  // Max review of PR 1156, finding 4: a run recorded only the creation it came from, so a remix
  // started through a post of several creations was counted and credited on the creation's own
  // post, or on none. The start now writes the post it came through on the run, once it is made
  // (`generations.remix_source_post_id`, 20261222231553: the database keeps it only for a post
  // that holds the source, and makes it the run's credit).
  describe('the post a remix was started through', () => {
    const mockProvider = () => vi.mocked(fetch).mockImplementation(async () => ({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-image-remix-post-1' } }),
    }) as Response);

    it('is written on the run once it is made', async () => {
      const { startImageGeneration } = await import('@/lib/generation-services');
      mockProvider();
      const { supabase, generations } = createSupabaseMock();
      const result = await startImageGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'Remix of one of three takes.',
        model: 'nano-banana-2',
        sourceGenerationId: 'gen-source',
        sourcePostId: 'post-of-several',
      });
      const run = generations.find((row) => row.id === result.generationId) as Record<string, unknown> | undefined;
      expect(run?.remix_source_post_id).toBe('post-of-several');
    });

    it('is not written for a run that is no remix, whatever post the start names', async () => {
      const { startImageGeneration } = await import('@/lib/generation-services');
      mockProvider();
      const { supabase, generations } = createSupabaseMock();
      const result = await startImageGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'A run of its own.',
        model: 'nano-banana-2',
        sourcePostId: 'post-of-several',
      });
      const run = generations.find((row) => row.id === result.generationId) as Record<string, unknown> | undefined;
      expect(run).toBeTruthy();
      expect(run && 'remix_source_post_id' in run).toBe(false);
    });

    it('never fails a start: a write that does not land leaves the run as it was', async () => {
      const { startImageGeneration } = await import('@/lib/generation-services');
      mockProvider();
      const { supabase } = createSupabaseMock([], { generationUpdateErrors: [new Error('column does not exist')] });
      await expect(startImageGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'Remix of one of three takes.',
        model: 'nano-banana-2',
        sourceGenerationId: 'gen-source',
        sourcePostId: 'post-of-several',
      })).resolves.toMatchObject({ predictionId: 'task-image-remix-post-1' });
    });
  });

  // "Use as reference" on a remix hands the start the original's result as the remix source
  // gave it out: the post's public showcase copy. Every start path refused it as someone
  // else's media ("must belong to the authenticated user") until resolveRemixResultMedia.
  it("hands a remix's original result over as a link to it when the shared-input import declines it", async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-image-remix-result-1' } }),
      } as Response;
    });

    const originalResult = 'https://project.supabase.co/storage/v1/object/public/showcase_media/showcase/gen-9/result.png';
    sharedImportMocks.resolveRemixResultMedia.mockResolvedValueOnce({
      outcome: 'resolved',
      url: originalResult,
    } as never);

    const { supabase } = createSupabaseMock();
    await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Remix that builds on the original picture.',
      model: 'nano-banana-2',
      imageUrls: [originalResult],
    });

    // A start that names no post hands the imports none: nothing of a creation shared by link.
    expect(sharedImportMocks.importSharedGenerationInputMedia).toHaveBeenCalledWith({
      source: originalResult,
      viewerUserId: 'user-1',
      sourcePostId: null,
    });
    expect(sharedImportMocks.resolveRemixResultMedia).toHaveBeenCalledWith({
      source: originalResult,
      viewerUserId: 'user-1',
      sourcePostId: null,
    });
    expect(providerBody).toMatchObject({
      input: { image_input: [originalResult] },
    });
  });

  it('still rejects foreign references the share layers do not authorize', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');

    const { supabase, rpcCalls } = createSupabaseMock();
    await expect(startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Remix attempt on private media.',
      model: 'nano-banana-2',
      imageUrls: [
        'https://project.supabase.co/storage/v1/object/sign/generation_inputs/user-2/gen-9/00-reference_image.jpg?token=orig',
      ],
    })).rejects.toThrow('Media references must belong to the authenticated user.');
    expect(rpcCalls.map((call) => call.fn)).not.toContain('start_generation');
  });

  // Owner, 2026-11-03: a remix of an unlocked recipe restores the inputs the
  // recipe holds copies of, which are the seller's files. Every start refused
  // them as someone else's media until it could import one the unlock covers.
  it("imports an unlocked recipe's copy of a remix input and dispatches the caller-owned copy", async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-image-recipe-copy-1' } }),
      } as Response;
    });

    const recipeCopy =
      'https://project.supabase.co/storage/v1/object/sign/post_resource_files/user-2/generation-references/gen-9/00-reference-image-row-1.png?token=remix';
    const importedSignedUrl =
      'https://project.supabase.co/storage/v1/object/sign/generation_inputs/user-1/remix-imports/gen-9/00-reference-image-row-1.png?token=copy';
    sharedImportMocks.importSharedGenerationInputMedia.mockClear();
    sharedImportMocks.resolveRemixResultMedia.mockClear();
    recipeCopyImportMocks.reuseRecipeFile.mockClear();
    recipeCopyImportMocks.reuseRecipeFile.mockResolvedValueOnce({
      outcome: 'imported',
      storagePath: 'generation_inputs/user-1/remix-imports/gen-9/00-reference-image-row-1.png',
      signedUrl: importedSignedUrl,
    } as never);

    const { supabase, rpcCalls } = createSupabaseMock();
    await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Remix of a bought recipe, on a marble counter.',
      model: 'nano-banana-2',
      imageUrls: [recipeCopy],
    });

    // Asked first, with the start's one memo of the unlock reads, which all its references share;
    // nothing else is asked of a recipe file.
    expect(recipeCopyImportMocks.reuseRecipeFile).toHaveBeenCalledWith({ source: recipeCopy, viewerUserId: 'user-1', reads: expect.any(Map) });
    expect(sharedImportMocks.importSharedGenerationInputMedia).not.toHaveBeenCalled();
    expect(sharedImportMocks.resolveRemixResultMedia).not.toHaveBeenCalled();
    expect(rpcCalls.map((call) => call.fn)).toContain('start_generation');
    expect(providerBody).toMatchObject({
      input: { image_input: [importedSignedUrl] },
    });
  });

  // Each reference read the gate, the recipe and the rows again (2026-11-03 review): one start's
  // references share one memo of those reads, and the next start reads them anew.
  it('shares one memo of the unlock reads between a start’s references, and makes a new one for the next start', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ code: 200, data: { taskId: 'task-copies' } }) } as Response);
    const copy = (row: number) => `https://project.supabase.co/storage/v1/object/sign/post_resource_files/user-2/generation-references/gen-9/0${row}-reference-image-row-${row}.png?token=remix`;
    recipeCopyImportMocks.reuseRecipeFile.mockClear();
    recipeCopyImportMocks.reuseRecipeFile.mockImplementation((async ({ source }: { source: string }) => ({
      outcome: 'imported',
      storagePath: `generation_inputs/user-1/recipe-imports/gen-9/${source.length}.png`,
      signedUrl: `https://project.supabase.co/storage/v1/object/sign/generation_inputs/user-1/recipe-imports/gen-9/${source.length}.png?token=copy`,
    })) as never);

    for (const run of [1, 2]) {
      const { supabase } = createSupabaseMock();
      await startImageGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: `Remix ${run} of a bought recipe.`,
        model: 'nano-banana-2',
        imageUrls: [copy(1), copy(2)],
      });
    }

    const reads = recipeCopyImportMocks.reuseRecipeFile.mock.calls.map((call) => (call as unknown as [{ reads: unknown }])[0].reads);
    expect(reads).toHaveLength(4);
    expect(reads[0]).toBe(reads[1]);
    expect(reads[2]).toBe(reads[3]);
    expect(reads[2]).not.toBe(reads[0]);
    recipeCopyImportMocks.reuseRecipeFile.mockReset().mockResolvedValue(null);
  });

  // 2026-11-03 re-review: a recipe file the caller already held (the start's import of a copy, or a
  // kept input of theirs marked as one) was signed as their own file before any import was tried, so a
  // refund or a block since the remix ended nothing.
  it.each([
    ['its import of a copy', 'generation_inputs/user-1/recipe-imports/user-2/gen-9/00-reference-image-row-1.png'],
    ['a kept input of theirs marked as a recipe file', 'generation_inputs/user-1/gen-8/00-reference_image.png'],
  ])('checks %s against the unlock before signing anything of the caller’s', async (_, held) => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    recipeCopyImportMocks.reuseRecipeFile.mockClear();
    recipeCopyImportMocks.reuseRecipeFile.mockResolvedValueOnce({ outcome: 'not-eligible' });

    const { supabase, rpcCalls } = createSupabaseMock();
    await expect(startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'A remix after the refund.',
      model: 'nano-banana-2',
      imageUrls: [held],
    })).rejects.toThrow('Media references must belong to the authenticated user.');
    expect(recipeCopyImportMocks.reuseRecipeFile).toHaveBeenCalledWith(expect.objectContaining({ source: held, viewerUserId: 'user-1' }));
    expect(rpcCalls.map((call) => call.fn)).not.toContain('start_generation');
  });

  it.each([
    // Retryable, and said of the recipe: a creator's own upload never reaches it (2026-11-04 re-review).
    ['could not prepare', 'failed', 'We could not prepare a file from a recipe you unlocked. Please try again.'],
    ['does not cover', 'not-eligible', 'Media references must belong to the authenticated user.'],
  ] as const)('refuses a recipe copy the unlock %s, before anything is held', async (_, outcome, message) => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    recipeCopyImportMocks.reuseRecipeFile.mockResolvedValueOnce({ outcome } as never);

    const { supabase, rpcCalls } = createSupabaseMock();
    await expect(startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Remix of a bought recipe, on a marble counter.',
      model: 'nano-banana-2',
      imageUrls: [
        'https://project.supabase.co/storage/v1/object/sign/post_resource_files/user-2/generation-references/gen-9/00-reference-image-row-1.png?token=remix',
      ],
    })).rejects.toThrow(message);
    expect(rpcCalls.map((call) => call.fn)).not.toContain('start_generation');
  });

  it('skips durable input snapshots when a trusted template run marks inputs ephemeral', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-image-ephemeral-input-1' } }),
    } as Response);

    const { supabase, uploads, inputMediaRows } = createSupabaseMock();
    await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Create a private template frame.',
      model: 'nano-banana-2',
      imageUrls: ['https://signed.example.com/private-person.png'],
      persistInputMedia: false,
    });

    expect(uploads).toEqual([]);
    expect(inputMediaRows).toEqual([]);
  });

  it('keeps a template image recipe out of the generation row while sending it to the provider', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-template-image-1' } }),
      } as Response;
    });

    const { supabase, generations, rpcCalls } = createSupabaseMock();
    await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      clientRequestKeyHash: 'i'.repeat(64),
      prompt: 'Preserve the face and add a burning supernatural helmet.',
      model: 'nano-banana-2',
      privateRecipe: true,
      persistInputMedia: false,
      templateContext: { runId: 'run-1', stepId: 'step-image-1' },
    });

    expect(providerBody).toMatchObject({
      input: { prompt: 'Preserve the face and add a burning supernatural helmet.' },
    });
    expect(rpcCalls[0]).toEqual({
      fn: 'start_template_generation',
      args: expect.objectContaining({
        p_template_run_id: 'run-1',
        p_template_run_step_id: 'step-image-1',
      }),
    });
    expect(rpcCalls[0].args).not.toHaveProperty('p_prompt');
    expect(rpcCalls[0].args).not.toHaveProperty('p_workflow_settings');
    expect(generations[0]).toMatchObject({
      prompt: undefined,
      workflow_settings: {},
      template_run_id: 'run-1',
      template_run_step_id: 'step-image-1',
    });
  });

  it('atomically refunds template starts and persists safe diagnostics when the provider rejects an upload', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const logError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      status: 422,
      json: async () => ({
        code: 422,
        msg: 'invalid image_input at https://private.example/image.png?token=private-value',
      }),
    } as Response);

    const { supabase, generations, rpcCalls } = createSupabaseMock();
    await expect(startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      clientRequestKeyHash: 'f'.repeat(64),
      prompt: 'A private creator prompt that must not reach logs.',
      model: 'nano-banana-2',
      imageUrls: ['https://signed.example.com/tiny.jpeg'],
      privateRecipe: true,
      persistInputMedia: false,
      templateContext: { runId: 'run-1', stepId: 'step-image-1' },
    })).rejects.toThrow('invalid image_input');

    const settlement = rpcCalls.find((call) => call.fn === 'settle_template_generation_start_failed');
    expect(settlement).toEqual({
      fn: 'settle_template_generation_start_failed',
      args: {
        p_generation_id: 'gen-1',
        p_error_message: 'The generation model could not read one of the uploads. Start a new run with a clear JPEG, PNG, or WebP image at least 256×256 px.',
      },
    });
    expect(generations[0]).toMatchObject({
      status: 'failed',
      prediction_id: null,
      refunded: true,
      client_request_key_hash: null,
      error_message: expect.stringContaining('256×256'),
    });

    const logs = logError.mock.calls.flat().map(String).join('\n');
    expect(logs).toContain('template_generation_start_failed_after_reservation');
    expect(logs).toContain('invalid_input_media');
    expect(logs).not.toContain('private.example');
    expect(logs).not.toContain('private-value');
    expect(logs).not.toContain('private creator prompt');
  });

  it('uses GPT Image 2 text-to-image provider payload when no references are attached', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-gpt-image-2-text-1' } }),
      } as Response;
    });

    const { supabase, generations, rpcCalls } = createSupabaseMock();
    await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'A premium skincare product hero image.',
      model: 'gpt-image-2',
      aspectRatio: '3:2',
      resolution: '2K',
    });

    expect(providerBody).toEqual({
      callBackUrl: 'https://project.supabase.co/functions/v1/kie-webhook?generationId=gen-1&secret=test-webhook-secret',
      model: 'gpt-image-2-text-to-image',
      input: {
        prompt: 'A premium skincare product hero image.',
        aspect_ratio: '3:2',
        resolution: '2K',
      },
    });
    expect(rpcCalls[0]).toMatchObject({
      fn: 'start_generation',
      args: { p_cost: 10 },
    });
    expect(generations[0]).toMatchObject({
      model: 'gpt-image-2',
      cost: 10,
    });
    expect(generations[0].workflow_settings).toMatchObject({
      model: 'gpt-image-2',
    });
    expect(generations[0].workflow_settings).not.toHaveProperty('providerModel');
  });

  it('reserves image credits and the pending generation row with one atomic backend RPC', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-image-atomic-start-1' } }),
    } as Response);

    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    const generationUpdates: Record<string, unknown>[] = [];
    const atomicClient = {
      rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
        rpcCalls.push({ fn, args });
        if (fn === 'start_generation') {
          return {
            data: {
              status: 'started',
              generation_id: 'gen-atomic-1',
              remaining_credits: 91,
              cost: args.p_cost,
            },
            error: null,
          };
        }

        if (fn === 'attach_generation_provider_task') {
          return {
            data: {
              status: 'attached',
              generation_id: args.p_generation_id,
              prediction_id: args.p_prediction_id,
            },
            error: null,
          };
        }

        throw new Error(`Unexpected generation start RPC: ${fn}.`);
      }),
      from: vi.fn((table: string) => {
        if (table !== 'generations') {
          throw new Error(`Unexpected table access: ${table}`);
        }

        return {
          insert() {
            throw new Error('Generation starts must not deduct credits and insert rows as separate app-side steps.');
          },
          update(values: Record<string, unknown>) {
            generationUpdates.push(values);
            return {
              async eq() {
                return { data: null, error: null };
              },
            };
          },
        };
      }),
    };

    const result = await startImageGeneration({
      supabase: atomicClient as never,
      creditSupabase: atomicClient as never,
      userId: 'user-1',
      clientRequestKeyHash: 'q'.repeat(64),
      prompt: 'A premium skincare product hero image.',
      model: 'nano-banana-2',
      quotedCostCredits: 9,
    });

    expect(result).toMatchObject({
      predictionId: 'task-image-atomic-start-1',
      generationId: 'gen-atomic-1',
      remainingCredits: 91,
      cost: 9,
    });
    expect(rpcCalls).toEqual([
      expect.objectContaining({
        fn: 'start_generation',
        args: expect.objectContaining({
          p_user_id: 'user-1',
          p_cost: 9,
          p_model: 'nano-banana-2',
          p_category: 'image',
          p_client_request_key_hash: 'q'.repeat(64),
        }),
      }),
      {
        fn: 'attach_generation_provider_task',
        args: {
          p_generation_id: 'gen-atomic-1',
          p_prediction_id: 'task-image-atomic-start-1',
        },
      },
    ]);
    expect(generationUpdates).toHaveLength(0);
  });

  it('stores generation start idempotency hashes on created image rows', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-image-idempotent-1' } }),
    } as Response);

    const { supabase, generations } = createSupabaseMock();
    await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      clientRequestKeyHash: 'a'.repeat(64),
      prompt: 'A premium skincare product hero image.',
      model: 'nano-banana-2',
    });

    expect(generations[0].client_request_key_hash).toBe('a'.repeat(64));
  });

  // What `start_generation` answers when the request key is already on a
  // generation. Each case is one of its three replay answers.
  describe('a start replayed with the same request key', () => {
    const replayed = () => ({
      userId: 'user-1',
      clientRequestKeyHash: 'a'.repeat(64),
      prompt: 'A premium skincare product hero image.',
      model: 'nano-banana-2' as const,
    });

    it('names the generation that holds the key when the first start is still unresolved', async () => {
      const { startImageGeneration } = await import('@/lib/generation-services');
      const {
        getGenerationStartRefusal,
        getHeldProviderSubmissionGenerationId,
        getInProgressStartGenerationId,
        getPublicGenerationStartFailure,
      } = await import('@/lib/generation-public-failure');
      // The key is on a generation that is active and has no provider task.
      const { supabase, generations, rpcCalls } = createSupabaseMock([], {
        rpcResults: {
          start_generation: { status: 'in_progress', generation_id: 'gen-first', remaining_credits: 88, cost: 9 },
        },
      });

      const error = await startImageGeneration({ supabase, creditSupabase: supabase, ...replayed() })
        .catch((caught: unknown) => caught);

      // A request still answers exactly as before: the same status and words.
      expect(error).toMatchObject({
        name: 'GenerationServiceError',
        status: 409,
        failureCode: null,
        message: 'A generation with this idempotency key is already starting. Retry shortly.',
      });
      // For a run worker that repeated its own start: that generation is its
      // step's, and it takes it back.
      expect(getInProgressStartGenerationId(error)).toBe('gen-first');
      // It is no refusal either: that generation is alive.
      expect(getGenerationStartRefusal(error)).toBeNull();
      // It is not a held submission: a route answers a held one differently.
      expect(getHeldProviderSubmissionGenerationId(error)).toBeNull();
      expect(getPublicGenerationStartFailure(error).code).not.toBe('submission_pending');
      expect(JSON.stringify(error)).not.toContain('gen-first');
      // Nothing was reserved, sent or settled by the replay.
      expect(rpcCalls.map((call) => call.fn)).toEqual(['start_generation']);
      expect(generations).toEqual([]);
      expect(fetch).not.toHaveBeenCalled();
    });

    it('names no generation when the key belongs to a start that already ended', async () => {
      const { startImageGeneration } = await import('@/lib/generation-services');
      const { getGenerationStartRefusal, getInProgressStartGenerationId } = await import('@/lib/generation-public-failure');
      const { supabase, rpcCalls } = createSupabaseMock([], {
        rpcResults: {
          start_generation: { status: 'key_already_used', generation_id: 'gen-first', remaining_credits: 100, cost: 9 },
        },
      });

      const error = await startImageGeneration({ supabase, creditSupabase: supabase, ...replayed() })
        .catch((caught: unknown) => caught);

      // Also a 409 that carries a generation id in the RPC's answer, and never
      // one to take back: that generation has ended and nothing frees its key.
      expect(error).toMatchObject({
        name: 'GenerationServiceError',
        status: 409,
        message: expect.stringContaining('already used by a failed generation start'),
      });
      expect(getInProgressStartGenerationId(error)).toBeNull();
      expect(getGenerationStartRefusal(error)).toBe('key_already_used');
      expect(rpcCalls.map((call) => call.fn)).toEqual(['start_generation']);
      expect(fetch).not.toHaveBeenCalled();
    });

    // The three answers that refuse a template step for what its row is. A
    // request hears the same 409 for each; a run worker reads which it was.
    it.each([
      ['invalid_template_context', 'Template generation context is invalid.'],
      ['template_step_already_started', 'This template step has already started.'],
      ['key_already_used', 'This idempotency key was already used by a failed generation start. Retry with a new key.'],
    ] as const)('names the answer %s on the 409 of a template step it refuses', async (status, message) => {
      const { startImageGeneration } = await import('@/lib/generation-services');
      const { getGenerationStartRefusal, getInProgressStartGenerationId } = await import('@/lib/generation-public-failure');
      const { supabase, generations, rpcCalls } = createSupabaseMock([], {
        rpcResults: { start_template_generation: { status, remaining_credits: 100, cost: 9 } },
      });

      const error = await startImageGeneration({
        supabase,
        creditSupabase: supabase,
        ...replayed(),
        // As the run worker starts a template step.
        persistInputMedia: false,
        privateRecipe: true,
        templateContext: { runId: 'run-1', stepId: 'step-1', templateId: 'template-1', templateVersionId: 'version-1' },
      }).catch((caught: unknown) => caught);

      expect(error).toMatchObject({ name: 'GenerationServiceError', status: 409, failureCode: null, message });
      expect(getGenerationStartRefusal(error)).toBe(status);
      expect(getInProgressStartGenerationId(error)).toBeNull();
      expect(JSON.stringify(error)).not.toContain(status);
      // Nothing was reserved, sent or settled.
      expect(rpcCalls.map((call) => call.fn)).toEqual(['start_template_generation']);
      expect(generations).toEqual([]);
      expect(fetch).not.toHaveBeenCalled();
    });

    it('names no generation when the in-progress answer carries none', async () => {
      const { startImageGeneration } = await import('@/lib/generation-services');
      const { getInProgressStartGenerationId } = await import('@/lib/generation-public-failure');
      const { supabase } = createSupabaseMock([], {
        rpcResults: { start_generation: { status: 'in_progress', remaining_credits: 88, cost: 9 } },
      });

      const error = await startImageGeneration({ supabase, creditSupabase: supabase, ...replayed() })
        .catch((caught: unknown) => caught);

      expect(error).toMatchObject({ name: 'GenerationServiceError', status: 409 });
      expect(getInProgressStartGenerationId(error)).toBeNull();
    });

    it('returns the first generation once it has a provider task, without starting another', async () => {
      const { startImageGeneration } = await import('@/lib/generation-services');
      const { supabase, generations, rpcCalls } = createSupabaseMock([], {
        rpcResults: {
          start_generation: {
            status: 'already_started',
            generation_id: 'gen-first',
            prediction_id: 'task-first',
            remaining_credits: 88,
            cost: 9,
          },
        },
      });

      await expect(startImageGeneration({ supabase, creditSupabase: supabase, ...replayed() })).resolves.toEqual({
        generationId: 'gen-first',
        predictionId: 'task-first',
        remainingCredits: 88,
        cost: 9,
        idempotentReplay: true,
      });
      expect(rpcCalls.map((call) => call.fn)).toEqual(['start_generation']);
      expect(generations).toEqual([]);
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  // The two audio starts are run by workflow steps, and a run worker repeats a
  // start it lost track of. They take the request key the other starts take,
  // and a caller that has none still starts as it always did.
  describe.each(Object.entries({
    voiceover: async (client: SupabaseClient, clientRequestKeyHash?: string) => {
      const { startVoiceoverGeneration } = await import('@/lib/generation-services');
      return startVoiceoverGeneration({
        supabase: client,
        creditSupabase: client,
        userId: 'user-1',
        clientRequestKeyHash,
        model: 'text-to-speech-turbo-2-5',
        text: 'Narrate this once.',
        voice: 'Rachel',
      });
    },
    'sound-effect': async (client: SupabaseClient, clientRequestKeyHash?: string) => {
      const { startSoundEffectGeneration } = await import('@/lib/generation-services');
      return startSoundEffectGeneration({
        supabase: client,
        creditSupabase: client,
        userId: 'user-1',
        clientRequestKeyHash,
        prompt: 'A soft whoosh and sparkle.',
        duration: 6,
      });
    },
  }))('the request key of a %s start', (_kind, start) => {
    const providerAccepts = (taskId: string) => vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId } }),
    } as Response);

    it('is stored on the generation the start reserves', async () => {
      providerAccepts('task-audio-keyed-1');
      const { supabase, generations, rpcCalls } = createSupabaseMock();

      const result = await start(supabase, 'a'.repeat(64));

      expect(result).toMatchObject({ predictionId: 'task-audio-keyed-1', generationId: 'gen-1' });
      expect(rpcCalls[0]).toMatchObject({
        fn: 'start_generation',
        args: { p_category: 'audio', p_client_request_key_hash: 'a'.repeat(64) },
      });
      expect(generations[0]).toMatchObject({
        status: 'processing',
        prediction_id: 'task-audio-keyed-1',
        client_request_key_hash: 'a'.repeat(64),
      });
    });

    it('is left out by a caller that has none, and the start goes ahead', async () => {
      providerAccepts('task-audio-unkeyed-1');
      const { supabase, generations, rpcCalls } = createSupabaseMock();

      const result = await start(supabase);

      expect(result).toMatchObject({ predictionId: 'task-audio-unkeyed-1', generationId: 'gen-1' });
      expect(rpcCalls[0]).toMatchObject({
        fn: 'start_generation',
        args: { p_client_request_key_hash: null },
      });
      expect(generations[0]).toMatchObject({ status: 'processing', client_request_key_hash: null });
    });

    it('names the generation that holds it when the first start is still unresolved', async () => {
      const { getInProgressStartGenerationId } = await import('@/lib/generation-public-failure');
      const { supabase, generations, rpcCalls } = createSupabaseMock([], {
        rpcResults: {
          start_generation: { status: 'in_progress', generation_id: 'gen-first', remaining_credits: 98, cost: 2 },
        },
      });

      const error = await start(supabase, 'a'.repeat(64)).catch((caught: unknown) => caught);

      expect(error).toMatchObject({ name: 'GenerationServiceError', status: 409 });
      expect(getInProgressStartGenerationId(error)).toBe('gen-first');
      // Nothing was reserved, sent or settled by the replay.
      expect(rpcCalls.map((call) => call.fn)).toEqual(['start_generation']);
      expect(generations).toEqual([]);
      expect(fetch).not.toHaveBeenCalled();
    });

    it('returns the first generation once it has a provider task, without starting another', async () => {
      const { supabase, generations, rpcCalls } = createSupabaseMock([], {
        rpcResults: {
          start_generation: {
            status: 'already_started',
            generation_id: 'gen-first',
            prediction_id: 'task-first',
            remaining_credits: 98,
            cost: 2,
          },
        },
      });

      await expect(start(supabase, 'a'.repeat(64))).resolves.toEqual({
        generationId: 'gen-first',
        predictionId: 'task-first',
        remainingCredits: 98,
        cost: 2,
        idempotentReplay: true,
      });
      expect(rpcCalls.map((call) => call.fn)).toEqual(['start_generation']);
      expect(generations).toEqual([]);
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  it('reserves a pending image generation before submitting provider work', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    let providerBody: Record<string, unknown> | null = null;
    const { supabase, generations } = createSupabaseMock();
    fetchMock.mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      expect(generations).toHaveLength(1);
      expect(generations[0]).toMatchObject({
        status: 'pending',
        prediction_id: null,
        client_request_key_hash: 'b'.repeat(64),
      });
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-image-durable-1' } }),
      } as Response;
    });

    const result = await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      clientRequestKeyHash: 'b'.repeat(64),
      prompt: 'A premium skincare product hero image.',
      model: 'nano-banana-2',
    });

    expect(result.generationId).toBe('gen-1');
    expect(generations).toHaveLength(1);
    expect(generations[0]).toMatchObject({
      status: 'processing',
      prediction_id: 'task-image-durable-1',
      client_request_key_hash: 'b'.repeat(64),
    });
    expect(providerBody).toMatchObject({
      callBackUrl: 'https://project.supabase.co/functions/v1/kie-webhook?generationId=gen-1&secret=test-webhook-secret',
    });
  });

  it('uses the backend client to reserve image generation rows after auth', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-image-backend-reserve-1' } }),
    } as Response);

    const sharedGenerations: GenerationRow[] = [];
    const userClient = createSupabaseMock([], {
      sharedGenerations,
      generationInsertErrors: [new Error('user client cannot reserve generation rows')],
    });
    const backendClient = createSupabaseMock([], { sharedGenerations });

    const result = await startImageGeneration({
      supabase: userClient.supabase,
      creditSupabase: backendClient.supabase,
      userId: 'user-1',
      clientRequestKeyHash: 'k'.repeat(64),
      prompt: 'A backend-reserved image generation.',
      model: 'nano-banana-2',
    });

    expect(result).toMatchObject({
      predictionId: 'task-image-backend-reserve-1',
      generationId: 'gen-1',
    });
    expect(sharedGenerations[0]).toMatchObject({
      user_id: 'user-1',
      status: 'processing',
      prediction_id: 'task-image-backend-reserve-1',
      client_request_key_hash: 'k'.repeat(64),
    });
  });

  it('marks a reserved image generation failed and retryable when provider submission fails', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ code: 500, msg: 'Provider unavailable' }),
    } as Response);

    const { supabase, generations, rpcCalls } = createSupabaseMock();
    await expect(startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      clientRequestKeyHash: 'c'.repeat(64),
      prompt: 'A premium skincare product hero image.',
      model: 'nano-banana-2',
    })).rejects.toThrow('Provider unavailable');

    expect(rpcCalls).toEqual(expect.arrayContaining([
      expect.objectContaining({ fn: 'start_generation' }),
      expect.objectContaining({ fn: 'settle_generation_start_failed' }),
    ]));
    expect(generations).toHaveLength(1);
    expect(generations[0]).toMatchObject({
      status: 'failed',
      prediction_id: null,
      client_request_key_hash: null,
    });
    expect(generations[0].completed_at).toEqual(expect.any(String));
  });

  it('holds an image generation instead of refunding when task creation times out', async () => {
    // The F14 money bug: a 30s timeout leaves predictionId undefined exactly as
    // a definitive rejection does, but Kie may have accepted the task. Refunding
    // here loses the money twice -- on the refund, and again on the output the
    // provider bills for and whose callback we would discard as already-settled.
    const { startImageGeneration } = await import('@/lib/generation-services');
    const { ExternalServiceTimeoutError } = await import('@/lib/provider-fetch');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockRejectedValue(new ExternalServiceTimeoutError('KIE task creation', 30_000));

    const { supabase, generations, rpcCalls } = createSupabaseMock();
    await expect(startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      clientRequestKeyHash: 'd'.repeat(64),
      prompt: 'An ambiguous submission.',
      model: 'nano-banana-2',
    })).rejects.toThrow('timed out');

    const calledRpcs = rpcCalls.map((call) => call.fn);
    expect(calledRpcs).toContain('mark_generation_submission_unknown');
    expect(calledRpcs).not.toContain('settle_generation_start_failed');

    expect(generations[0]).toMatchObject({
      status: 'pending',
      prediction_id: null,
      submission_unknown_at: expect.any(String),
    });
    expect(generations[0].refunded).toBeFalsy();
    expect(generations[0].completed_at).toBeNull();
    // Left set deliberately: the row stays in ACTIVE_START_STATUSES, so a
    // same-key resubmit replays the held generation instead of charging twice.
    expect(generations[0].client_request_key_hash).toBe('d'.repeat(64));
  });

  it('holds a generation when the provider connection resets after submission', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    const reset = new Error('socket hang up') as Error & { code: string };
    reset.code = 'ECONNRESET';
    fetchMock.mockRejectedValue(reset);

    const { supabase, generations, rpcCalls } = createSupabaseMock();
    await expect(startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      clientRequestKeyHash: 'n'.repeat(64),
      prompt: 'A submission whose response connection resets.',
      model: 'nano-banana-2',
    })).rejects.toThrow('socket hang up');

    expect(rpcCalls.map((call) => call.fn)).toContain('mark_generation_submission_unknown');
    expect(rpcCalls.map((call) => call.fn)).not.toContain('settle_generation_start_failed');
    expect(generations[0]).toMatchObject({
      status: 'pending',
      prediction_id: null,
      submission_unknown_at: expect.any(String),
    });
    expect(generations[0].refunded).toBeFalsy();
  });

  it.each([502, 504])('holds a generation when a provider gateway returns ambiguous HTTP %s', async (status) => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ msg: 'gateway lost upstream response' }), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }));

    const { supabase, generations, rpcCalls } = createSupabaseMock();
    await expect(startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      clientRequestKeyHash: String(status).repeat(32).slice(0, 64),
      prompt: 'A submission accepted before a gateway response failure.',
      model: 'nano-banana-2',
    })).rejects.toThrow('gateway lost upstream response');

    expect(rpcCalls.map((call) => call.fn)).toContain('mark_generation_submission_unknown');
    expect(rpcCalls.map((call) => call.fn)).not.toContain('settle_generation_start_failed');
    expect(generations[0]).toMatchObject({
      status: 'pending',
      prediction_id: null,
      submission_unknown_at: expect.any(String),
    });
    expect(generations[0].refunded).toBeFalsy();
  });

  it('holds template generation credits on ambiguous network failure', async () => {
    const { startImageGeneration, getPublicGenerationStartFailure } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockRejectedValue(new TypeError('fetch failed after write'));

    const { supabase, generations, rpcCalls } = createSupabaseMock();
    const caught = await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      clientRequestKeyHash: 't'.repeat(64),
      prompt: 'A private template submission with an ambiguous response.',
      model: 'nano-banana-2',
      templateContext: { runId: 'template-run-1', stepId: 'template-step-1' },
      privateRecipe: true,
      persistInputMedia: false,
    }).catch((error: unknown) => error);

    expect(rpcCalls.map((call) => call.fn)).toContain('mark_generation_submission_unknown');
    expect(rpcCalls.map((call) => call.fn)).not.toContain('settle_template_generation_start_failed');
    expect(generations[0]).toMatchObject({ status: 'pending' });
    expect(generations[0].refunded).toBeFalsy();
    expect(getPublicGenerationStartFailure(caught)).toMatchObject({ code: 'submission_pending' });
  });

  it('still refunds an image generation when the provider definitively rejects it', async () => {
    // The other half of the split: a provider that answered has decided, and
    // holding its rejection for 45 minutes would be a regression.
    const { startImageGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ code: 400, msg: 'Prompt rejected' }),
    } as Response);

    const { supabase, generations, rpcCalls } = createSupabaseMock();
    await expect(startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'A definitively rejected prompt.',
      model: 'nano-banana-2',
    })).rejects.toThrow('Prompt rejected');

    const calledRpcs = rpcCalls.map((call) => call.fn);
    expect(calledRpcs).toContain('settle_generation_start_failed');
    expect(calledRpcs).not.toContain('mark_generation_submission_unknown');
    expect(generations[0]).toMatchObject({ status: 'failed', refunded: true });
  });

  it('holds a voiceover generation on timeout too, not only the image path', async () => {
    // The refund branch is duplicated across all seven start paths. The fix
    // lives in the shared settle helper precisely so none of them can be missed;
    // a second path proves the helper is really the shared seam.
    const { startVoiceoverGeneration } = await import('@/lib/generation-services');
    const { ExternalServiceTimeoutError } = await import('@/lib/provider-fetch');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockRejectedValue(new ExternalServiceTimeoutError('KIE task creation', 30_000));

    const { supabase, generations, rpcCalls } = createSupabaseMock();
    await expect(startVoiceoverGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      model: 'text-to-speech-turbo-2-5',
      text: 'This start should be held, not refunded.',
      voice: 'Rachel',
    })).rejects.toThrow('timed out');

    expect(rpcCalls.map((call) => call.fn)).toContain('mark_generation_submission_unknown');
    expect(generations[0]).toMatchObject({ status: 'pending', prediction_id: null });
    expect(generations[0].refunded).toBeFalsy();
  });

  it('does not promise reserved credits when something else already settled the row', async () => {
    // 'already_settled' means another path got there first, and it may have
    // refunded. Skipping the second refund is right; telling the user their
    // credits are still reserved is not.
    const { startImageGeneration, getPublicGenerationStartFailure } = await import('@/lib/generation-services');
    const { ExternalServiceTimeoutError } = await import('@/lib/provider-fetch');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockRejectedValue(new ExternalServiceTimeoutError('KIE task creation', 30_000));

    const { supabase, generations, rpcCalls } = createSupabaseMock([], {
      rpcResults: { mark_generation_submission_unknown: { status: 'already_settled' } },
    });

    const caught = await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'A row settled by another path.',
      model: 'nano-banana-2',
    }).catch((error: unknown) => error);

    // No second refund...
    expect(rpcCalls.map((call) => call.fn)).not.toContain('settle_generation_start_failed');
    expect(generations[0].refunded).toBeFalsy();
    // ...but the copy falls back to the retry-friendly timeout wording rather
    // than claiming credits are reserved.
    expect(getPublicGenerationStartFailure(caught).code).toBe('provider_unavailable');
  });

  it('preserves an ambiguous reservation when all marker attempts fail', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const { ExternalServiceTimeoutError } = await import('@/lib/provider-fetch');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockRejectedValue(new ExternalServiceTimeoutError('KIE task creation', 30_000));

    const { supabase, generations, rpcCalls } = createSupabaseMock([], {
      rpcErrors: { mark_generation_submission_unknown: { message: 'mark unavailable' } },
    });

    await expect(startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'A hold that could not be recorded.',
      model: 'nano-banana-2',
    })).rejects.toThrow('timed out');

    expect(rpcCalls.filter((call) => call.fn === 'mark_generation_submission_unknown')).toHaveLength(3);
    expect(rpcCalls.map((call) => call.fn)).not.toContain('settle_generation_start_failed');
    expect(generations[0].status).toBe('pending');
    expect(generations[0].refunded).toBeFalsy();
  });

  // A refused start is refunded by one database function, and by another for
  // a template step. Both are safe to call again: they return the credits only
  // while the row says they are still held.
  describe.each([
    {
      start: 'a creation',
      templateContext: undefined,
      settlementRpc: 'settle_generation_start_failed',
      isSettlementFailure: (record: BackendLogRecord) => record.msg === 'generation_start_failure_settlement_failed',
    },
    {
      start: 'a template step',
      templateContext: { runId: 'run-1', stepId: 'step-image-1' },
      settlementRpc: 'settle_template_generation_start_failed',
      // The template start reports its refund under the same name. The
      // settlement's own error is what tells a refund that failed apart.
      isSettlementFailure: (record: BackendLogRecord) => (
        record.msg === 'template_generation_start_failed_after_reservation'
        && typeof record.settlementError === 'string'
      ),
    },
  ])('the refund of $start the provider turned away', ({ templateContext, settlementRpc, isSettlementFailure }) => {
    const REQUEST_KEY = 'e'.repeat(64);

    /** Starts an image the provider says it is too busy for, over a database that meets `options`. */
    async function startRefusedAsBusy(options: SupabaseMockOptions) {
      const { startImageGeneration } = await import('@/lib/generation-services');
      const { getRefundedStartGenerationId } = await import('@/lib/generation-public-failure');
      const { setBackendLogSink } = await import('@/lib/backend-logger');
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      vi.mocked(fetch).mockImplementation(async () => new Response(JSON.stringify({ msg: 'Too many requests' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      }));
      const logged: BackendLogRecord[] = [];
      const restoreLogSink = setBackendLogSink((record) => { logged.push(record); });
      const { supabase, generations, rpcCalls } = createSupabaseMock([], options);

      try {
        const refusal = await startImageGeneration({
          supabase,
          creditSupabase: supabase,
          userId: 'user-1',
          clientRequestKeyHash: REQUEST_KEY,
          prompt: 'A ceramic mug on a linen cloth.',
          model: 'nano-banana-2',
          ...(templateContext ? { templateContext, privateRecipe: true, persistInputMedia: false } : {}),
        }).catch((error: unknown) => error);

        return {
          refusal,
          generation: generations[0],
          settlements: rpcCalls.filter((call) => call.fn === settlementRpc),
          /** The generation a run worker would announce as failed, if this start named one. */
          announced: getRefundedStartGenerationId(refusal),
          settlementFailures: logged.filter(isSettlementFailure),
          retries: logged.filter((record) => record.msg === 'generation_start_failure_settlement_retried'),
        };
      } finally {
        restoreLogSink();
      }
    }

    it.each([
      ['answered with an error', 'error'],
      ['could not be reached', 'throw'],
      ['answered with nothing', 'empty'],
      ['answered with a status nobody knows', 'unknown'],
    ] as const)('is tried again when the first settlement %s', async (_outcome, fault) => {
      const refused = await startRefusedAsBusy({ rpcFaults: { [settlementRpc]: [fault] } });

      expect(refused.settlements).toHaveLength(2);
      expect(refused.settlements[1]).toEqual(refused.settlements[0]);
      // The hold is released and the request key is free, so the same start
      // can be made again instead of finding this generation still in the way.
      expect(refused.generation).toMatchObject({
        status: 'failed',
        prediction_id: null,
        refunded: true,
        client_request_key_hash: null,
      });
      // The second try released the hold, so this start may be announced.
      expect(refused.announced).toBe('gen-1');
      expect(refused.settlementFailures).toEqual([]);
      expect(refused.retries).toEqual([expect.objectContaining({
        level: 'warn',
        generationId: 'gen-1',
        attempts: 2,
        settlementStatus: 'failed',
      })]);
      // What the caller hears is still the provider's refusal.
      expect(refused.refusal).toMatchObject({ status: 429, message: 'Too many requests' });
    });

    it('counts the refund as its own when the first settlement landed and only its answer was lost', async () => {
      const refused = await startRefusedAsBusy({ rpcFaults: { [settlementRpc]: ['lost-response'] } });

      // The second call finds the credits returned already. Between two tries
      // of one call, the first try is what returned them.
      expect(refused.settlements).toHaveLength(2);
      expect(refused.generation).toMatchObject({ status: 'failed', refunded: true, client_request_key_hash: null });
      expect(refused.announced).toBe('gen-1');
      expect(refused.settlementFailures).toEqual([]);
      expect(refused.retries).toEqual([expect.objectContaining({ attempts: 2, settlementStatus: 'already_failed' })]);
    });

    it('does not count a refund that something else had made first as its own', async () => {
      const refused = await startRefusedAsBusy({
        rpcResults: { [settlementRpc]: { status: 'already_failed', generation_id: 'gen-1', refunded: true } },
      });

      // Answered at once, with no try of this call before it that could have
      // done it. Whatever returned the credits says so itself.
      expect(refused.settlements).toHaveLength(1);
      expect(refused.announced).toBeNull();
      expect(refused.settlementFailures).toEqual([]);
      expect(refused.retries).toEqual([]);
    });

    it.each([
      // A callback gave the generation a task: the provider is running it.
      'provider_task_attached',
      'already_succeeded',
      // The row is gone, or the account, and the hold with it.
      'missing',
      'profile_not_found',
      // The call itself was wrong.
      'invalid_request',
      'invalid_template_context',
    ])('stops at the answer %s, which a second call would only repeat', async (status) => {
      const refused = await startRefusedAsBusy({
        rpcResults: { [settlementRpc]: { status, generation_id: 'gen-1' } },
      });

      expect(refused.settlements).toHaveLength(1);
      // Nothing was returned by this call, so there is nothing to announce.
      expect(refused.announced).toBeNull();
      expect(refused.settlementFailures).toHaveLength(1);
      expect(refused.refusal).toMatchObject({ status: 429, message: 'Too many requests' });
    });

    it('gives up after three tries and leaves the hold as it is, for the reaper', async () => {
      const refused = await startRefusedAsBusy({
        rpcErrors: { [settlementRpc]: { message: 'database unavailable' } },
      });

      expect(refused.settlements).toHaveLength(3);
      expect(refused.generation).toMatchObject({
        status: 'pending',
        prediction_id: null,
        client_request_key_hash: REQUEST_KEY,
      });
      expect(refused.generation.refunded).toBeFalsy();
      expect(refused.announced).toBeNull();
      // Reported once, with what the last try met.
      expect(refused.settlementFailures).toEqual([expect.objectContaining({
        level: 'error',
        generationId: 'gen-1',
        attempts: 3,
      })]);
      expect(JSON.stringify(refused.settlementFailures)).toContain('database unavailable');
      expect(refused.retries).toEqual([]);
      expect(refused.refusal).toMatchObject({ status: 429, message: 'Too many requests' });
    });

    it('still answers with the provider’s refusal when every settlement throws', async () => {
      const refused = await startRefusedAsBusy({ rpcFaults: { [settlementRpc]: ['throw', 'throw', 'throw'] } });

      // The settlement is the second thing to go wrong. The first is what the
      // caller has to hear about.
      expect(refused.refusal).toMatchObject({ status: 429, message: 'Too many requests' });
      expect(refused.settlements).toHaveLength(3);
      expect(refused.generation).toMatchObject({ status: 'pending', client_request_key_hash: REQUEST_KEY });
      expect(refused.announced).toBeNull();
      expect(refused.settlementFailures).toEqual([expect.objectContaining({ generationId: 'gen-1', attempts: 3 })]);
      expect(JSON.stringify(refused.settlementFailures)).toContain('fetch failed');
    });
  });

  it('uses the backend client to mark backend-reserved image starts failed when provider submission fails', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ code: 500, msg: 'Provider unavailable' }),
    } as Response);

    const sharedGenerations: GenerationRow[] = [];
    const userClient = createSupabaseMock([], {
      sharedGenerations,
      generationUpdateErrors: [new Error('user client cannot mark failed starts')],
    });
    const backendClient = createSupabaseMock([], { sharedGenerations });

    await expect(startImageGeneration({
      supabase: userClient.supabase,
      creditSupabase: backendClient.supabase,
      userId: 'user-1',
      clientRequestKeyHash: 'l'.repeat(64),
      prompt: 'A provider-failed image generation.',
      model: 'nano-banana-2',
    })).rejects.toThrow('Provider unavailable');

    expect(backendClient.rpcCalls).toEqual(expect.arrayContaining([
      expect.objectContaining({ fn: 'start_generation' }),
      expect.objectContaining({ fn: 'settle_generation_start_failed' }),
    ]));
    expect(sharedGenerations[0]).toMatchObject({
      status: 'failed',
      prediction_id: null,
      client_request_key_hash: null,
    });
    expect(sharedGenerations[0].completed_at).toEqual(expect.any(String));
  });

  it('retries attaching a provider task before refunding after provider work starts', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-image-attach-retry-1' } }),
    } as Response);

    const { supabase, generations, rpcCalls } = createSupabaseMock([], {
      generationUpdateErrors: [new Error('transient attach failure')],
    });
    const result = await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      clientRequestKeyHash: 'f'.repeat(64),
      prompt: 'A premium skincare product hero image.',
      model: 'nano-banana-2',
    });

    expect(result).toMatchObject({
      predictionId: 'task-image-attach-retry-1',
      generationId: 'gen-1',
    });
    expect(rpcCalls).toEqual(expect.arrayContaining([
      {
        fn: 'attach_generation_provider_task',
        args: {
          p_generation_id: 'gen-1',
          p_prediction_id: 'task-image-attach-retry-1',
        },
      },
    ]));
    expect(rpcCalls.some((call) => call.fn === 'refund_credits')).toBe(false);
    expect(generations[0]).toMatchObject({
      status: 'processing',
      prediction_id: 'task-image-attach-retry-1',
      client_request_key_hash: 'f'.repeat(64),
    });
  });

  it('uses the backend client to attach provider task ids after provider work starts', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-image-backend-attach-1' } }),
    } as Response);

    const sharedGenerations: GenerationRow[] = [];
    const userClient = createSupabaseMock([], {
      sharedGenerations,
      generationUpdateErrors: [
        new Error('user client cannot attach provider task 1'),
        new Error('user client cannot attach provider task 2'),
        new Error('user client cannot attach provider task 3'),
      ],
    });
    const backendClient = createSupabaseMock([], { sharedGenerations });

    const result = await startImageGeneration({
      supabase: userClient.supabase,
      creditSupabase: backendClient.supabase,
      userId: 'user-1',
      clientRequestKeyHash: 'h'.repeat(64),
      prompt: 'A durable backend-attached image generation.',
      model: 'nano-banana-2',
    });

    expect(result).toMatchObject({
      predictionId: 'task-image-backend-attach-1',
      generationId: 'gen-1',
    });
    expect(backendClient.rpcCalls).toEqual(expect.arrayContaining([
      {
        fn: 'attach_generation_provider_task',
        args: {
          p_generation_id: 'gen-1',
          p_prediction_id: 'task-image-backend-attach-1',
        },
      },
    ]));
    expect(backendClient.rpcCalls.some((call) => call.fn === 'refund_credits')).toBe(false);
    expect(sharedGenerations[0]).toMatchObject({
      status: 'processing',
      prediction_id: 'task-image-backend-attach-1',
      client_request_key_hash: 'h'.repeat(64),
    });
  });

  it('keeps provider-started generations charged and pending when provider task attach cannot be saved', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-image-attach-down-1' } }),
    } as Response);

    const { supabase, generations, rpcCalls } = createSupabaseMock([], {
      generationUpdateErrors: [
        new Error('attach unavailable 1'),
        new Error('attach unavailable 2'),
        new Error('attach unavailable 3'),
      ],
    });
    await expect(startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      clientRequestKeyHash: 'g'.repeat(64),
      prompt: 'A premium skincare product hero image.',
      model: 'nano-banana-2',
    })).rejects.toThrow('Failed to attach provider task to generation.');

    expect(rpcCalls.some((call) => call.fn === 'refund_credits')).toBe(false);
    expect(generations[0]).toMatchObject({
      status: 'pending',
      prediction_id: null,
      client_request_key_hash: 'g'.repeat(64),
    });
    expect(generations[0].completed_at).toBeNull();
    expect(JSON.stringify(consoleError.mock.calls)).toContain('task-image-attach-down-1');
    expect(JSON.stringify(consoleError.mock.calls)).toContain('gen-1');
  });

  describe('a creator\'s start the provider has no place for', () => {
    const REFUSED = {
      allowed: false, reason: 'rate_limited', state: 'closed', retryAfterSeconds: 4, inFlight: 12, waitersAhead: 3,
    };

    // The gate and the queue are stood in for once, for the whole block, and
    // each test says what they answer. Registering and
    // removing the stand-ins around every test raced the next test's imports.
    const answers: {
      admit: () => Promise<unknown>;
      enqueue: (...args: unknown[]) => Promise<unknown>;
    } = { admit: async () => REFUSED, enqueue: async () => ({ queuedAtMs: 1, ahead: 0 }) };

    beforeAll(() => {
      vi.doMock('@/lib/provider-admission', async (importOriginal) => ({
        ...await importOriginal<typeof import('@/lib/provider-admission')>(),
        admitProviderSubmission: () => answers.admit(),
      }));
      vi.doMock('@/lib/generation-submission-queue-store', () => ({
        enqueueProviderSubmission: (...args: unknown[]) => answers.enqueue(...args),
      }));
    });

    afterAll(() => {
      vi.doUnmock('@/lib/provider-admission');
      vi.doUnmock('@/lib/generation-submission-queue-store');
      vi.resetModules();
    });

    /** The hub with the gate answering `admit` and the queue answering `enqueue`. */
    async function loadWith(admit: () => Promise<unknown>, enqueue: (...args: unknown[]) => Promise<unknown>) {
      answers.admit = admit;
      answers.enqueue = enqueue;
      vi.resetModules();
      return {
        services: await import('@/lib/generation-services'),
        admission: await import('@/lib/provider-admission'),
      };
    }

    it('is queued with the request it would have sent, and answers under its own id', async () => {
      // Nothing is sent and nothing is refunded: the run is held, and its
      // provider request is stored for whatever sends it when its turn comes.
      // The id it answers is the generation's own, the handle a queued run is
      // followed by, so every caller above this gets an id as it always has.
      const enqueue = vi.fn(async (..._args: unknown[]) => ({ queuedAtMs: 1, ahead: 3 }));
      const { services, admission } = await loadWith(async () => REFUSED, enqueue);
      const { supabase, generations, rpcCalls } = createSupabaseMock();

      const result = await admission.withProviderSubmissionQueue(() => services.startImageGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'A premium skincare product hero image.',
        model: 'nano-banana-2',
      }));

      expect(result).toMatchObject({ predictionId: 'gen-1', generationId: 'gen-1' });
      expect(vi.mocked(fetch)).not.toHaveBeenCalled();
      expect(rpcCalls.some((call) => call.fn.startsWith('settle_'))).toBe(false);
      expect(rpcCalls.some((call) => call.fn === 'attach_generation_provider_task')).toBe(false);
      expect(generations[0]).toMatchObject({ status: 'pending', prediction_id: null });

      expect(enqueue).toHaveBeenCalledTimes(1);
      const [queued] = enqueue.mock.calls[0] as [{ generationId: string; task: {
        endpoint: string; body: { model: string; input: { prompt: string } }; callbackUrl: string; modelId: string;
      } }];
      expect(queued.generationId).toBe('gen-1');
      expect(queued.task.endpoint).toBe('https://api.kie.ai/api/v1/jobs/createTask');
      expect(queued.task.modelId).toBe('nano-banana-2');
      expect(queued.task.body.input.prompt).toContain('A premium skincare product hero image.');
      // The callback the provider will answer on names this generation.
      expect(queued.task.callbackUrl).toContain('gen-1');
    });

    type QueuedStart = (
      services: typeof import('@/lib/generation-services'),
      supabase: SupabaseClient,
    ) => Promise<{ predictionId: string; generationId?: string | null }>;

    // Each kind of start has its own path to the provider. All six queue.
    const OTHER_STARTS: Array<[string, string, QueuedStart]> = [
      ['video', 'kling-3.0-video', (services, supabase) => services.startVideoGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'A product spins on a marble pedestal.',
        model: 'kling-3.0-video',
        duration: 7,
        mode: 'std',
        aspectRatio: '16:9',
        sound: true,
      })],
      ['motion', 'kling-2.6', (services, supabase) => services.startMotionGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'Match the reference motion.',
        model: 'kling-2.6',
        referenceVideoUrl: 'https://cdn.example.com/reference.mp4',
        characterImageUrl: 'https://cdn.example.com/character.png',
        duration: 10,
        characterOrientation: 'video',
        mode: '720p',
      })],
      ['catalog', 'catalog-image-model', (services, supabase) => services.startCatalogGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        operation: {
          modelId: 'catalog-image-model',
          kind: 'image',
          adapterKey: 'kie-task-v1',
          providerModelMap: { default: 'provider/image' },
          adapterConfig: { promptField: 'prompt', shotsField: 'multi_prompt' },
        },
        catalogRevision: 'rev-1',
        prompt: 'A premium skincare product hero image.',
        settings: {},
        shots: [],
        quotedCostCredits: 40,
      } as never)],
      ['voice', 'text-to-speech-v4', (services, supabase) => services.startVoiceoverGeneration({
        supabase, creditSupabase: supabase, userId: 'user-1', model: 'text-to-speech-v4', text: 'Somebody has to go first.', voice: 'Sarah',
      })],
      ['sound', 'suno-sounds', (services, supabase) => services.startSoundEffectGeneration({
        supabase, creditSupabase: supabase, userId: 'user-1', model: 'suno-sounds', prompt: 'Rain on a tin roof',
      })],
    ];

    it.each(OTHER_STARTS)('queues a %s start the same way: held, stored, unsent and not refunded', async (_kind, modelId, start) => {
      const enqueue = vi.fn(async (..._args: unknown[]) => ({ queuedAtMs: 1, ahead: 0 }));
      const { services, admission } = await loadWith(async () => REFUSED, enqueue);
      const { supabase, generations, rpcCalls } = createSupabaseMock();

      const result = await admission.withProviderSubmissionQueue(() => start(services, supabase));

      const generationId = String(generations[0].id);
      expect(result).toMatchObject({ predictionId: generationId, generationId });
      // Its inputs may be looked at; nothing goes to the provider.
      expect(vi.mocked(fetch).mock.calls.filter(([url]) => String(url).includes('kie.ai'))).toEqual([]);
      expect(rpcCalls.some((call) => call.fn.startsWith('settle_'))).toBe(false);
      expect(rpcCalls.some((call) => call.fn === 'attach_generation_provider_task')).toBe(false);
      expect(generations[0]).toMatchObject({ status: 'pending', prediction_id: null });
      expect(enqueue).toHaveBeenCalledTimes(1);
      expect(enqueue.mock.calls[0][0]).toMatchObject({ generationId, task: { modelId } });
    });

    it('is refused and refunded when the queue will not take it', async () => {
      const { GenerationServiceError } = await import('@/lib/generation-service-core');
      const enqueue = vi.fn(async (..._args: unknown[]) => {
        throw new GenerationServiceError('Too many generations are waiting to start right now.', 429, 'provider_busy');
      });
      const { services, admission } = await loadWith(async () => REFUSED, enqueue);
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { supabase, rpcCalls } = createSupabaseMock();

      await expect(admission.withProviderSubmissionQueue(() => services.startImageGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'A premium skincare product hero image.',
        model: 'nano-banana-2',
      }))).rejects.toMatchObject({ status: 429 });

      expect(vi.mocked(fetch)).not.toHaveBeenCalled();
      expect(rpcCalls.some((call) => call.fn === 'settle_generation_start_failed')).toBe(true);
    });

    it('is sent at once when there is a place, and nothing is queued', async () => {
      const enqueue = vi.fn(async (..._args: unknown[]) => ({ queuedAtMs: 1, ahead: 0 }));
      const { services, admission } = await loadWith(
        async () => ({ ...REFUSED, allowed: true, reason: 'admitted' }),
        enqueue,
      );
      vi.mocked(fetch).mockResolvedValue({
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-image-sent-1' } }),
      } as Response);
      const { supabase } = createSupabaseMock();

      const result = await admission.withProviderSubmissionQueue(() => services.startImageGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'A premium skincare product hero image.',
        model: 'nano-banana-2',
      }));

      expect(result).toMatchObject({ predictionId: 'task-image-sent-1', generationId: 'gen-1' });
      expect(enqueue).not.toHaveBeenCalled();
    });
  });

  it('uses GPT Image 2 image-to-image provider payload when references are attached', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-gpt-image-2-edit-1' } }),
      } as Response;
    });

    const { supabase, generations } = createSupabaseMock();
    await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Keep @hero but change the background to warm marble.',
      model: 'gpt-image-2',
      imageUrls: ['https://cdn.example.com/hero.png'],
      elements: [
        {
          id: 'element-1',
          displayName: 'Hero product',
          handle: '@hero',
          storagePath: null,
          sourceGenerationId: null,
        },
      ],
      aspectRatio: '1:1',
      resolution: '2K',
    });

    expect(providerBody).toMatchObject({
      model: 'gpt-image-2-image-to-image',
      input: {
        input_urls: ['https://cdn.example.com/hero.png'],
        aspect_ratio: '1:1',
        resolution: '2K',
      },
    });
    const providerInput = (providerBody as unknown as { input: Record<string, unknown> }).input;
    expect(providerInput).not.toHaveProperty('image_input');
    expect(providerInput).not.toHaveProperty('output_format');
    expect(generations[0].workflow_settings).toMatchObject({
      elements: [
        expect.objectContaining({
          handle: '@hero',
        }),
      ],
    });
    expect(generations[0].workflow_settings).not.toHaveProperty('providerModel');
  });

  it('uses Nano Banana 2 Lite with its image_urls reference contract', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-nano-lite-1' } }),
      } as Response;
    });

    const { supabase, rpcCalls } = createSupabaseMock();
    await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Keep @hero and create a bright campaign draft.',
      model: 'nano-banana-2-lite',
      imageUrls: ['https://cdn.example.com/hero.png'],
      elements: [{
        id: 'element-1',
        displayName: 'Hero',
        handle: '@hero',
        storagePath: null,
        sourceGenerationId: null,
      }],
      aspectRatio: '4:5',
    });

    expect(providerBody).toMatchObject({
      model: 'nano-banana-2-lite',
      input: {
        aspect_ratio: '4:5',
        image_urls: ['https://cdn.example.com/hero.png'],
      },
    });
    expect((providerBody as unknown as { input: Record<string, unknown> }).input).not.toHaveProperty('resolution');
    expect(rpcCalls[0]).toMatchObject({ fn: 'start_generation', args: { p_cost: 4 } });
  });

  it('maps Seedream 5 Pro text generation to quality and provider output fields', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-seedream-pro-text-1' } }),
      } as Response;
    });

    const { supabase, rpcCalls } = createSupabaseMock();
    await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'A realistic multilingual skincare campaign.',
      model: 'seedream-5-pro',
      aspectRatio: '9:16',
      resolution: '2K',
      outputFormat: 'png',
    });

    expect(providerBody).toMatchObject({
      model: 'seedream/5-pro-text-to-image',
      input: {
        aspect_ratio: '9:16',
        quality: 'high',
        output_format: 'png',
        nsfw_checker: true,
      },
    });
    expect(rpcCalls[0]).toMatchObject({ fn: 'start_generation', args: { p_cost: 14 } });
  });

  it('uses Seedream 5 Pro edit mode and rounds its reference surcharge', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-seedream-pro-edit-1' } }),
      } as Response;
    });

    const { supabase, rpcCalls } = createSupabaseMock();
    await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Combine the product and material references.',
      model: 'seedream-5-pro',
      imageUrls: ['https://cdn.example.com/product.png', 'https://cdn.example.com/material.png'],
      aspectRatio: '1:1',
      resolution: '1K',
      outputFormat: 'jpg',
    });

    expect(providerBody).toMatchObject({
      model: 'seedream/5-pro-image-to-image',
      input: {
        image_urls: ['https://cdn.example.com/product.png', 'https://cdn.example.com/material.png'],
        quality: 'basic',
        output_format: 'jpeg',
      },
    });
    expect(rpcCalls[0]).toMatchObject({ fn: 'start_generation', args: { p_cost: 8 } });
  });

  it('maps Seedream 5 Lite and Ideogram V3 to their provider contracts', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const providerBodies: Record<string, unknown>[] = [];
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBodies.push(JSON.parse(String(init?.body)));
      return { ok: true, json: async () => ({ code: 200, data: { taskId: `task-expanded-image-${providerBodies.length}` } }) } as Response;
    });

    const liteClient = createSupabaseMock();
    await startImageGeneration({
      supabase: liteClient.supabase, creditSupabase: liteClient.supabase, userId: 'user-1',
      prompt: 'A crisp editorial portrait.', model: 'seedream-5-lite', aspectRatio: '9:16', resolution: '3K', outputFormat: 'jpg',
    });
    const ideogramClient = createSupabaseMock();
    await startImageGeneration({
      supabase: ideogramClient.supabase, creditSupabase: ideogramClient.supabase, userId: 'user-1',
      prompt: 'A bold typographic launch poster.', model: 'ideogram-v3', aspectRatio: '16:9', resolution: '1K', qualityMode: 'balanced',
    });

    expect(providerBodies[0]).toMatchObject({ model: 'seedream/5-lite-text-to-image', input: { quality: 'high', output_format: 'jpeg' } });
    expect(providerBodies[1]).toMatchObject({ model: 'ideogram/v3-text-to-image', input: { rendering_speed: 'BALANCED', image_size: 'landscape_16_9' } });
    expect(liteClient.rpcCalls[0]).toMatchObject({ fn: 'start_generation', args: { p_cost: 5.5 } });
    expect(ideogramClient.rpcCalls[0]).toMatchObject({ fn: 'start_generation', args: { p_cost: 7 } });
  });

  it('uses FLUX.2 Pro text and edit provider modes', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const providerBodies: Record<string, unknown>[] = [];
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBodies.push(JSON.parse(String(init?.body)));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: `task-flux-${providerBodies.length}` } }),
      } as Response;
    });

    const textClient = createSupabaseMock();
    await startImageGeneration({
      supabase: textClient.supabase,
      creditSupabase: textClient.supabase,
      userId: 'user-1',
      prompt: 'A photoreal product hero on reflective glass.',
      model: 'flux-2-pro',
      aspectRatio: '4:3',
      resolution: '2K',
    });

    const editClient = createSupabaseMock();
    await startImageGeneration({
      supabase: editClient.supabase,
      creditSupabase: editClient.supabase,
      userId: 'user-1',
      prompt: 'Apply the material reference to the product.',
      model: 'flux-2-pro',
      imageUrls: ['https://cdn.example.com/product.png'],
      aspectRatio: '1:1',
      resolution: '1K',
    });

    expect(providerBodies[0]).toMatchObject({
      model: 'flux-2/pro-text-to-image',
      input: { aspect_ratio: '4:3', resolution: '2K', nsfw_checker: true },
    });
    expect(providerBodies[1]).toMatchObject({
      model: 'flux-2/pro-image-to-image',
      input: { input_urls: ['https://cdn.example.com/product.png'], resolution: '1K' },
    });
    expect(textClient.rpcCalls[0]).toMatchObject({ fn: 'start_generation', args: { p_cost: 7 } });
    expect(editClient.rpcCalls[0]).toMatchObject({ fn: 'start_generation', args: { p_cost: 5 } });
  });

  it('rejects foreign-owner and recursively encoded storage references before provider or credit work', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');

    for (const storagePath of [
      'generated_images/user-2/private.png',
      'generated_images/user-1%252fuser-2/private.png',
    ]) {
      const client = createSupabaseMock();
      await expect(startImageGeneration({
        supabase: client.supabase,
        creditSupabase: client.supabase,
        userId: 'user-1',
        prompt: 'Use this reference.',
        model: 'flux-2-pro',
        imageUrls: [storagePath],
        aspectRatio: '1:1',
        resolution: '1K',
      })).rejects.toThrow(/Media references/);
      expect(client.rpcCalls).toHaveLength(0);
    }

    expect(fetch).not.toHaveBeenCalled();
  });

  it('allows a canonical catalog asset only inside an authorized template run', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const client = createSupabaseMock();
    const createSignedUrl = vi.fn(async () => ({
      data: { signedUrl: 'https://project.supabase.co/signed/template-reference.png' },
      error: null,
    }));
    (client.supabase as unknown as { storage: { from: (bucket: string) => unknown } }).storage.from = vi.fn(() => ({
      createSignedUrl,
    }));
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-template-reference-1' } }),
    } as Response);

    await startImageGeneration({
      supabase: client.supabase,
      creditSupabase: client.supabase,
      userId: 'user-1',
      prompt: 'Use the catalog reference.',
      model: 'flux-2-pro',
      imageUrls: ['template_assets/template-1/version-1/catalog/reference.png'],
      aspectRatio: '1:1',
      resolution: '1K',
      persistInputMedia: false,
      privateRecipe: true,
      templateContext: {
        runId: 'run-1',
        stepId: 'step-1',
        templateId: 'template-1',
        templateVersionId: 'version-1',
      },
    });

    expect(createSignedUrl).toHaveBeenCalledWith(
      'template-1/version-1/catalog/reference.png',
      3600,
    );
    expect(client.rpcCalls[0]).toMatchObject({ fn: 'start_template_generation' });
  });

  it('uses the prompt-only Z-Image contract and enforces its zero-reference limit', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-z-image-1' } }),
      } as Response;
    });

    const successClient = createSupabaseMock();
    await startImageGeneration({
      supabase: successClient.supabase,
      creditSupabase: successClient.supabase,
      userId: 'user-1',
      prompt: 'A candid creator portrait in soft morning light.',
      model: 'z-image',
      aspectRatio: '3:4',
    });

    expect(providerBody).toMatchObject({
      model: 'z-image',
      input: { aspect_ratio: '3:4', nsfw_checker: true },
    });
    expect(successClient.rpcCalls[0]).toMatchObject({ fn: 'start_generation', args: { p_cost: 1 } });

    const rejectedClient = createSupabaseMock();
    await expect(startImageGeneration({
      supabase: rejectedClient.supabase,
      creditSupabase: rejectedClient.supabase,
      userId: 'user-1',
      prompt: 'Use this reference.',
      model: 'z-image',
      imageUrls: ['https://cdn.example.com/reference.png'],
    })).rejects.toThrow('Z-Image supports up to 0 total reference images.');
    expect(rejectedClient.rpcCalls).toHaveLength(0);
  });

  it('rejects invalid GPT Image 2 resolution combinations before deducting credits', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const { supabase, rpcCalls } = createSupabaseMock();

    await expect(startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'A square product visual.',
      model: 'gpt-image-2',
      aspectRatio: '1:1',
      resolution: '4K',
    })).rejects.toThrow('GPT Image 2 supports 1K, 2K at aspect ratio 1:1.');

    expect(rpcCalls).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('uses Grok text-to-image provider payload and quality pricing without references', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-grok-image-text-1' } }),
      } as Response;
    });

    const { supabase, generations, rpcCalls } = createSupabaseMock();
    await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'A surreal product launch poster.',
      model: 'grok-imagine-image',
      aspectRatio: '3:2',
      qualityMode: 'quality',
    });

    expect(providerBody).toEqual({
      callBackUrl: 'https://project.supabase.co/functions/v1/kie-webhook?generationId=gen-1&secret=test-webhook-secret',
      model: 'grok-imagine/text-to-image',
      input: {
        prompt: 'A surreal product launch poster.',
        nsfw_checker: true,
        aspect_ratio: '3:2',
        enable_pro: true,
      },
    });
    expect(rpcCalls[0]).toMatchObject({
      fn: 'start_generation',
      args: { p_cost: 5 },
    });
    expect(generations[0]).toMatchObject({
      model: 'grok-imagine-image',
      cost: 5,
    });
    expect(generations[0].workflow_settings).toMatchObject({
      qualityMode: 'quality',
    });
    expect(generations[0].workflow_settings).not.toHaveProperty('providerModel');
  });

  it('uses a provided catalog quote cost for image charging and persistence', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-image-quote-cost-1' } }),
    } as Response);

    const { supabase, generations, rpcCalls } = createSupabaseMock();
    const result = await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'A quoted-cost image generation.',
      model: 'nano-banana-2',
      quotedCostCredits: 123,
    });

    expect(result.cost).toBe(123);
    expect(rpcCalls[0]).toMatchObject({
      fn: 'start_generation',
      args: { p_cost: 123 },
    });
    expect(generations[0]).toMatchObject({
      cost: 123,
    });
  });

  it('uses Grok image-to-image provider payload and fixed edit pricing with one reference', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-grok-image-edit-1' } }),
      } as Response;
    });

    const { supabase, generations, rpcCalls } = createSupabaseMock();
    await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Restyle @hero as a neon storefront campaign.',
      model: 'grok-imagine-image',
      imageUrls: ['https://cdn.example.com/hero.png'],
      qualityMode: 'quality',
      elements: [
        {
          id: 'element-1',
          displayName: 'Hero',
          handle: '@hero',
          storagePath: null,
          sourceGenerationId: null,
        },
      ],
    });

    expect(providerBody).toMatchObject({
      model: 'grok-imagine/image-to-image',
      input: {
        image_urls: ['https://cdn.example.com/hero.png'],
        nsfw_checker: true,
      },
    });
    expect((providerBody as unknown as { input: Record<string, unknown> }).input).not.toHaveProperty('enable_pro');
    expect(rpcCalls[0]).toMatchObject({
      fn: 'start_generation',
      args: { p_cost: 4 },
    });
    expect(generations[0].workflow_settings).not.toHaveProperty('providerModel');
  });

  it('rejects Grok image runs with more than one reference before deducting credits', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const { supabase, rpcCalls } = createSupabaseMock();

    await expect(startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Combine these references.',
      model: 'grok-imagine-image',
      imageUrls: ['https://cdn.example.com/one.png', 'https://cdn.example.com/two.png'],
    })).rejects.toThrow('Grok Imagine supports up to 1 total reference images.');

    expect(rpcCalls).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends Veo video generations with start and end frames', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    let providerUrl = '';
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      // Only the provider call carries a body; the frames kept afterwards do not.
      providerUrl = String(input);
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-veo-frames-1' } }),
      } as Response;
    });

    const { supabase, generations } = createSupabaseMock();
    await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Move smoothly between the supplied frames.',
      model: 'veo-3.1',
      mode: 'veo3_lite',
      aspectRatio: '16:9',
      startImageUrl: 'https://cdn.example.com/start.jpg',
      endImageUrl: 'https://cdn.example.com/end.jpg',
    });

    // Kie's jobs API: model veo-3-1, the tier and the fields inside `input`.
    expect(providerUrl).toBe('https://api.kie.ai/api/v1/jobs/createTask');
    expect(providerBody).toMatchObject({
      model: 'veo-3-1',
      input: {
        model: 'veo3_lite',
        generation_type: 'FIRST_AND_LAST_FRAMES_2_VIDEO',
        image_urls: [
          'https://cdn.example.com/start.jpg',
          'https://cdn.example.com/end.jpg',
        ],
      },
    });
    expect(generations[0].workflow_settings?.referenceMode).toBe('frames');
  });

  it('reserves a pending video generation before submitting provider work', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    const { supabase, generations } = createSupabaseMock();
    fetchMock.mockImplementation(async () => {
      expect(generations).toHaveLength(1);
      expect(generations[0]).toMatchObject({
        status: 'pending',
        prediction_id: null,
        client_request_key_hash: 'd'.repeat(64),
        category: 'video',
      });
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-video-durable-1' } }),
      } as Response;
    });

    const result = await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      clientRequestKeyHash: 'd'.repeat(64),
      prompt: 'A product spins on a marble pedestal.',
      model: 'kling-3.0-video',
      duration: 7,
      mode: 'std',
      aspectRatio: '16:9',
      sound: true,
    });

    expect(result.generationId).toBe('gen-1');
    expect(generations).toHaveLength(1);
    expect(generations[0]).toMatchObject({
      status: 'processing',
      prediction_id: 'task-video-durable-1',
      client_request_key_hash: 'd'.repeat(64),
    });
  });

  it('uses the backend client to reserve video generation rows after auth', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-video-backend-reserve-1' } }),
    } as Response);

    const sharedGenerations: GenerationRow[] = [];
    const userClient = createSupabaseMock([], {
      sharedGenerations,
      generationInsertErrors: [new Error('user client cannot reserve video generation rows')],
    });
    const backendClient = createSupabaseMock([], { sharedGenerations });

    const result = await startVideoGeneration({
      supabase: userClient.supabase,
      creditSupabase: backendClient.supabase,
      userId: 'user-1',
      clientRequestKeyHash: 'm'.repeat(64),
      prompt: 'A backend-reserved video generation.',
      model: 'kling-3.0-video',
      duration: 7,
      mode: 'std',
      aspectRatio: '16:9',
      sound: true,
    });

    expect(result).toMatchObject({
      predictionId: 'task-video-backend-reserve-1',
      generationId: 'gen-1',
    });
    expect(sharedGenerations[0]).toMatchObject({
      user_id: 'user-1',
      status: 'processing',
      prediction_id: 'task-video-backend-reserve-1',
      client_request_key_hash: 'm'.repeat(64),
    });
  });

  it('uses the backend client to attach video provider task ids after provider work starts', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-video-backend-attach-1' } }),
    } as Response);

    const sharedGenerations: GenerationRow[] = [];
    const userClient = createSupabaseMock([], {
      sharedGenerations,
      generationUpdateErrors: [
        new Error('user client cannot attach video provider task 1'),
        new Error('user client cannot attach video provider task 2'),
        new Error('user client cannot attach video provider task 3'),
      ],
    });
    const backendClient = createSupabaseMock([], { sharedGenerations });

    const result = await startVideoGeneration({
      supabase: userClient.supabase,
      creditSupabase: backendClient.supabase,
      userId: 'user-1',
      clientRequestKeyHash: 'i'.repeat(64),
      prompt: 'A durable backend-attached video generation.',
      model: 'kling-3.0-video',
      duration: 7,
      mode: 'std',
      aspectRatio: '16:9',
      sound: true,
    });

    expect(result).toMatchObject({
      predictionId: 'task-video-backend-attach-1',
      generationId: 'gen-1',
    });
    expect(backendClient.rpcCalls.some((call) => call.fn === 'refund_credits')).toBe(false);
    expect(sharedGenerations[0]).toMatchObject({
      status: 'processing',
      prediction_id: 'task-video-backend-attach-1',
      client_request_key_hash: 'i'.repeat(64),
    });
  });

  it('uses Grok text-to-video provider payload without references', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-grok-video-text-1' } }),
      } as Response;
    });

    const { supabase, generations, rpcCalls } = createSupabaseMock();
    await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'A playful product reveal with quick camera energy.',
      model: 'grok-imagine-video',
      mode: 'fun',
      aspectRatio: '16:9',
      duration: 6,
      resolution: '480p',
    });

    expect(providerBody).toEqual({
      callBackUrl: 'https://project.supabase.co/functions/v1/kie-webhook?generationId=gen-1&secret=test-webhook-secret',
      model: 'grok-imagine/text-to-video',
      input: {
        prompt: 'A playful product reveal with quick camera energy.',
        mode: 'fun',
        duration: 6,
        resolution: '480p',
        nsfw_checker: true,
        aspect_ratio: '16:9',
      },
    });
    expect(rpcCalls[0]).toMatchObject({
      fn: 'start_generation',
      args: { p_cost: 15 },
    });
    expect(generations[0]).toMatchObject({
      model: 'grok-imagine-video',
      cost: 15,
      duration: 6,
    });
    expect(generations[0].workflow_settings).toMatchObject({
      model: 'grok-imagine-video',
      providerMode: 'fun',
    });
    expect(generations[0].workflow_settings).not.toHaveProperty('providerModel');
  });

  it('uses a provided catalog quote cost for video charging and persistence', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-video-quote-cost-1' } }),
    } as Response);

    const { supabase, generations, rpcCalls } = createSupabaseMock();
    const result = await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'A quoted-cost video generation.',
      model: 'kling-3.0-video',
      duration: 5,
      mode: 'std',
      aspectRatio: '16:9',
      quotedCostCredits: 234,
    });

    expect(result.cost).toBe(234);
    expect(rpcCalls[0]).toMatchObject({
      fn: 'start_generation',
      args: { p_cost: 234 },
    });
    expect(generations[0]).toMatchObject({
      cost: 234,
    });
  });

  it('rejects unsupported Grok modes before deducting credits', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    const { supabase, rpcCalls } = createSupabaseMock();

    await expect(startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Animate the still.',
      model: 'grok-imagine-video',
      mode: 'spicy',
      aspectRatio: '9:16',
      duration: 10,
      resolution: '720p',
      startImageUrl: 'https://cdn.example.com/start.jpg',
    })).rejects.toThrow('Unsupported mode for Grok Imagine Video');

    expect(rpcCalls).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects Grok image-to-video runs with more than one frame before deducting credits', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    const { supabase, rpcCalls } = createSupabaseMock();

    await expect(startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Move between these images.',
      model: 'grok-imagine-video',
      mode: 'normal',
      duration: 6,
      resolution: '480p',
      startImageUrl: 'https://cdn.example.com/start.jpg',
      endImageUrl: 'https://cdn.example.com/end.jpg',
    })).rejects.toThrow('Grok Imagine Video supports a start frame only.');

    expect(rpcCalls).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    // The catalog publishes no end frame for either; a workflow or template run's quote counts
    // no frames, so the start is where a frame pair is refused, before anything is held.
    ['kling-o3', { resolution: '720p', duration: 5 }],
    ['happyhorse-1.1', { resolution: '720p', duration: 5 }],
  ] as const)('refuses %s a frame pair, as its catalog entry takes a start frame only', async (model, settings) => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    const { supabase, rpcCalls } = createSupabaseMock();

    await expect(startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Move between these images.',
      model,
      aspectRatio: '16:9',
      ...settings,
      startImageUrl: 'https://cdn.example.com/start.jpg',
      endImageUrl: 'https://cdn.example.com/end.jpg',
    })).rejects.toThrow('supports a start frame only.');

    expect(rpcCalls).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['wan-2.7', { resolution: '1080p', duration: 5 }],
    ['grok-imagine-video-1.5', { resolution: '480p', duration: 5 }],
  ] as const)('refuses %s an end frame beside references, where only the start frame rides', async (model, settings) => {
    // It was left out after the hold; the creators never send one, but a count-only quote passes it.
    const { startVideoGeneration } = await import('@/lib/generation-services');
    const { supabase, rpcCalls } = createSupabaseMock();

    await expect(startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Keep the product consistent.',
      model,
      aspectRatio: '16:9',
      ...settings,
      referenceMode: 'elements',
      startImageUrl: 'https://cdn.example.com/start.jpg',
      endImageUrl: 'https://cdn.example.com/end.jpg',
      imageUrls: ['https://cdn.example.com/product.jpg'],
    })).rejects.toThrow('keeps only a start frame beside references');

    expect(rpcCalls).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses a model Kie retired before anything is held, whatever revision the run quoted at', async () => {
    // A template run quotes at the revision it was published with, where Seedance 1.5 Pro is
    // still offered; Kie answers every createTask for it with code 410 (2026-10-29).
    const { startVideoGeneration } = await import('@/lib/generation-services');
    const { supabase, rpcCalls } = createSupabaseMock();

    await expect(startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'A slow push-in over the harbour.',
      model: 'seedance-1.5-pro',
      aspectRatio: '16:9',
      resolution: '480p',
      duration: 4,
    })).rejects.toMatchObject({
      // The catalog's own refusal, so the routes answer MODEL_UNAVAILABLE and a run step ends.
      name: 'CatalogError',
      message: 'This model is no longer available.',
      code: 'MODEL_UNAVAILABLE',
      status: 409,
    });

    expect(rpcCalls.filter((call) => call.fn === 'start_generation' || call.fn === 'start_template_generation')).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['imagen-4-fast', 'imagen-4', 'imagen-4-ultra'] as const)(
    'refuses %s, retired with the Imagen API, before anything is held',
    async (model) => {
      // Google sunset the upstream Imagen API on 2026-08-17; a run that quotes at a revision
      // from before release imagen-family-disable-20260824 still finds the family offered.
      const { startImageGeneration } = await import('@/lib/generation-services');
      const { supabase, rpcCalls } = createSupabaseMock();

      await expect(startImageGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'A lighthouse at dusk.',
        model,
      })).rejects.toMatchObject({ name: 'CatalogError', code: 'MODEL_UNAVAILABLE', status: 409 });

      expect(rpcCalls.filter((call) => call.fn === 'start_generation' || call.fn === 'start_template_generation')).toHaveLength(0);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['kling-2.6', 'Kling 2.6'],
    ['kling-3.0', 'Kling 3.0'],
  ] as const)('keeps %s image-oriented motion to the ten seconds Kie allows', async (model, name) => {
    // kling-2.6/motion-control and kling-3.0/motion-control: `character_orientation: image` is
    // "(max 10s video)"; video orientation reaches 30.
    const { startMotionGeneration } = await import('@/lib/generation-services');
    const { supabase, rpcCalls } = createSupabaseMock();
    await expect(startMotionGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Match the reference motion.',
      model,
      referenceVideoUrl: 'https://cdn.example.com/reference.mp4',
      characterImageUrl: 'https://cdn.example.com/character.png',
      duration: 11,
      characterOrientation: 'image',
      mode: '720p',
    })).rejects.toMatchObject({
      status: 400,
      message: `${name} keeps image orientation to 10 seconds; use video orientation for longer clips.`,
    });
    expect(rpcCalls).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects motion generation before charging when the provider webhook secret is missing', async () => {
    delete process.env.KIE_PROVIDER_WEBHOOK_SECRET;
    const { startMotionGeneration } = await import('@/lib/generation-services');
    const { supabase, rpcCalls } = createSupabaseMock();

    await expect(startMotionGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Match the reference motion.',
      model: 'kling-3.0',
      referenceVideoUrl: 'https://cdn.example.com/reference.mp4',
      characterImageUrl: 'https://cdn.example.com/character.png',
      duration: 6,
      characterOrientation: 'image',
      mode: '1080p',
    })).rejects.toMatchObject({
      status: 503,
      failureCode: 'service_misconfigured',
      message: expect.stringContaining('No credits were charged'),
    });

    expect(rpcCalls).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('reserves a pending motion generation before submitting provider work', async () => {
    const { startMotionGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    const { supabase, generations } = createSupabaseMock();
    fetchMock.mockImplementation(async () => {
      expect(generations).toHaveLength(1);
      expect(generations[0]).toMatchObject({
        status: 'pending',
        prediction_id: null,
        client_request_key_hash: 'e'.repeat(64),
        category: 'video',
      });
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-motion-durable-1' } }),
      } as Response;
    });

    const result = await startMotionGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      clientRequestKeyHash: 'e'.repeat(64),
      prompt: 'Match the reference motion.',
      model: 'kling-3.0',
      referenceVideoUrl: 'https://cdn.example.com/reference.mp4',
      characterImageUrl: 'https://cdn.example.com/character.png',
      duration: 6,
      characterOrientation: 'image',
      mode: '1080p',
    });

    expect(result.generationId).toBe('gen-1');
    expect(generations).toHaveLength(1);
    expect(generations[0]).toMatchObject({
      status: 'processing',
      prediction_id: 'task-motion-durable-1',
      client_request_key_hash: 'e'.repeat(64),
    });
  });

  it('uses the backend client to reserve motion generation rows after auth', async () => {
    const { startMotionGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-motion-backend-reserve-1' } }),
    } as Response);

    const sharedGenerations: GenerationRow[] = [];
    const userClient = createSupabaseMock([], {
      sharedGenerations,
      generationInsertErrors: [new Error('user client cannot reserve motion generation rows')],
    });
    const backendClient = createSupabaseMock([], { sharedGenerations });

    const result = await startMotionGeneration({
      supabase: userClient.supabase,
      creditSupabase: backendClient.supabase,
      userId: 'user-1',
      clientRequestKeyHash: 'n'.repeat(64),
      prompt: 'A backend-reserved motion generation.',
      model: 'kling-2.6',
      referenceVideoUrl: 'https://cdn.example.com/reference.mp4',
      characterImageUrl: 'https://cdn.example.com/character.png',
      duration: 10,
      characterOrientation: 'video',
      mode: '720p',
    });

    expect(result).toMatchObject({
      predictionId: 'task-motion-backend-reserve-1',
      generationId: 'gen-1',
    });
    expect(sharedGenerations[0]).toMatchObject({
      user_id: 'user-1',
      status: 'processing',
      prediction_id: 'task-motion-backend-reserve-1',
      client_request_key_hash: 'n'.repeat(64),
    });
  });

  it('uses the backend client to attach motion provider task ids after provider work starts', async () => {
    const { startMotionGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-motion-backend-attach-1' } }),
    } as Response);

    const sharedGenerations: GenerationRow[] = [];
    const userClient = createSupabaseMock([], {
      sharedGenerations,
      generationUpdateErrors: [
        new Error('user client cannot attach motion provider task 1'),
        new Error('user client cannot attach motion provider task 2'),
        new Error('user client cannot attach motion provider task 3'),
      ],
    });
    const backendClient = createSupabaseMock([], { sharedGenerations });

    const result = await startMotionGeneration({
      supabase: userClient.supabase,
      creditSupabase: backendClient.supabase,
      userId: 'user-1',
      clientRequestKeyHash: 'j'.repeat(64),
      prompt: 'A durable backend-attached motion generation.',
      model: 'kling-2.6',
      referenceVideoUrl: 'https://cdn.example.com/reference.mp4',
      characterImageUrl: 'https://cdn.example.com/character.png',
      duration: 10,
      characterOrientation: 'video',
      mode: '720p',
    });

    expect(result).toMatchObject({
      predictionId: 'task-motion-backend-attach-1',
      generationId: 'gen-1',
    });
    expect(backendClient.rpcCalls.some((call) => call.fn === 'refund_credits')).toBe(false);
    expect(sharedGenerations[0]).toMatchObject({
      status: 'processing',
      prediction_id: 'task-motion-backend-attach-1',
      client_request_key_hash: 'j'.repeat(64),
    });
  });

  it('uses a provided catalog quote cost for motion charging and persistence', async () => {
    const { startMotionGeneration } = await import('@/lib/generation-services');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-motion-quote-cost-1' } }),
    } as Response);

    const { supabase, generations, rpcCalls } = createSupabaseMock();
    const result = await startMotionGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Match the reference motion.',
      model: 'kling-3.0',
      referenceVideoUrl: 'https://cdn.example.com/reference.mp4',
      characterImageUrl: 'https://cdn.example.com/character.png',
      duration: 6,
      characterOrientation: 'image',
      mode: '1080p',
      quotedCostCredits: 345,
    });

    expect(result.cost).toBe(345);
    expect(rpcCalls[0]).toMatchObject({
      fn: 'start_generation',
      args: { p_cost: 345 },
    });
    expect(generations[0]).toMatchObject({
      cost: 345,
    });
  });

  // A motion start sends both its inputs resolved, as the video start sends its own: the clip by the
  // link its caller measured it from, and the picture signed again from the object it names. It sent
  // them as it was given them, so a link the client kept past its hour (a remix's, signed when the
  // remix was read) reached Kie after the credits were held, and the run failed and was refunded.
  it('starts a motion run on its inputs resolved before the hold: the clip as measured, the picture from its object', async () => {
    const { startMotionGeneration } = await import('@/lib/generation-services');
    const requests: Array<Record<string, unknown>> = [];
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (typeof init?.body === 'string') requests.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ code: 200, data: { taskId: 'task-motion-resolved-1' } }) } as Response;
    });
    const signedTwoHoursAgo = Date.now() - 2 * SIGNED_LINK_SECONDS * 1000;
    const picture = signedStorageLink('generation_inputs/user-1/gen-0/00-character_image.png', signedTwoHoursAgo);
    const clip = signedStorageLink('generation_inputs/user-1/gen-0/01-motion_reference_video.mp4', signedTwoHoursAgo);
    const measuredClip = 'https://project.supabase.co/storage/v1/object/sign/generation_inputs/user-1/gen-0/01-motion_reference_video.mp4?token=measured';
    const { supabase: creditSupabase, rpcCalls } = createSupabaseMock();
    /** The database calls made by the time each link was signed. */
    const callsWhenSigned: string[][] = [];
    const createSignedUrl = vi.fn(async (filePath: string) => {
      callsWhenSigned.push(rpcCalls.map((call) => call.fn));
      return {
        data: { signedUrl: `https://project.supabase.co/storage/v1/object/sign/generation_inputs/${filePath}?token=fresh` },
        error: null,
      };
    });
    const supabase = { storage: { from: vi.fn(() => ({ createSignedUrl })) } } as unknown as SupabaseClient;

    await startMotionGeneration({
      supabase,
      creditSupabase,
      userId: 'user-1',
      prompt: '',
      model: 'kling-2.6',
      characterImageUrl: picture,
      referenceVideoUrl: clip,
      duration: 5,
      referenceVideoSeconds: 5,
      resolvedMediaSources: new Map([[clip, measuredClip]]),
    });

    expect(requests[0]).toMatchObject({
      input: {
        input_urls: ['https://project.supabase.co/storage/v1/object/sign/generation_inputs/user-1/gen-0/00-character_image.png?token=fresh'],
        video_urls: [measuredClip],
      },
    });
    // The picture is signed once, before anything is held; the clip is not resolved a second time.
    expect(createSignedUrl).toHaveBeenCalledTimes(1);
    expect(createSignedUrl).toHaveBeenCalledWith('user-1/gen-0/00-character_image.png', 3600);
    expect(callsWhenSigned).toEqual([[]]);
  });

  // A caller that does not say what its inputs are (the canvas runner, an app that sends the links
  // alone) has them kept by the links it sent. A remix's restored input is sent as a link to its
  // creator's file, so it stays theirs in the remixer's recipe, while the provider is sent the copy
  // the remix gate made for the remixer.
  it('keeps a remix’s inputs by the links they were sent as, which name their creator, and sends the remixer’s copies', async () => {
    const { startMotionGeneration } = await import('@/lib/generation-services');
    const { generationInputOrigin } = await import('@/lib/generation-input-origin');
    const requests: Array<Record<string, unknown>> = [];
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (typeof init?.body === 'string') requests.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ code: 200, data: { taskId: 'task-motion-remix-1' } }) } as Response;
    });
    const sentAs = (file: string) => `https://project.supabase.co/storage/v1/object/sign/generation_inputs/user-2/gen-9/${file}?token=remix-read`;
    const copyFor = (source: string) => source.replace('user-2/gen-9', 'user-1/remix-imports/gen-9').replace('remix-read', 'copy');
    const picture = sentAs('00-character_image.png');
    const clip = sentAs('01-motion_reference_video.mp4');
    // The mock is the file's own: other tests have called it by now.
    sharedImportMocks.importSharedGenerationInputMedia.mockClear();
    sharedImportMocks.importSharedGenerationInputMedia.mockImplementation((async ({ source }: { source: string }) => ({
      outcome: 'imported',
      storagePath: `generation_inputs/user-1/remix-imports/gen-9/${source.split('/gen-9/')[1]?.split('?')[0]}`,
      signedUrl: copyFor(source),
    })) as never);
    const { supabase, inputMediaRows } = createSupabaseMock();
    // The remixer's copies, which the run keeps a copy of its own of.
    const creditSupabase = {
      ...(supabase as unknown as Record<string, unknown>),
      storage: {
        from: vi.fn(() => ({
          download: vi.fn(async (path: string) => ({
            data: new Blob([path], { type: path.endsWith('.mp4') ? 'video/mp4' : 'image/png' }),
            error: null,
          })),
          upload: vi.fn(async () => ({ error: null })),
        })),
      },
    } as unknown as SupabaseClient;

    try {
      await startMotionGeneration({
        supabase,
        creditSupabase,
        userId: 'user-1',
        prompt: '',
        model: 'kling-2.6',
        characterImageUrl: picture,
        referenceVideoUrl: clip,
        duration: 5,
        referenceVideoSeconds: 5,
        sourcePostId: 'post-shared-by-link',
      });
    } finally {
      sharedImportMocks.importSharedGenerationInputMedia.mockImplementation(async () => ({ outcome: 'not-eligible' as const }));
    }

    // Both imports are asked with the post the start named, the key to a creation shared by link.
    for (const source of [picture, clip]) {
      expect(sharedImportMocks.importSharedGenerationInputMedia)
        .toHaveBeenCalledWith({ source, viewerUserId: 'user-1', sourcePostId: 'post-shared-by-link' });
    }
    expect(requests[0]).toMatchObject({ input: { input_urls: [copyFor(picture)], video_urls: [copyFor(clip)] } });
    const remixer = { ownerIds: new Set(['user-1']), sourceGenerationOwners: new Map<string, string | null>() };
    expect(inputMediaRows.map((row) => [row.role, generationInputOrigin({
      metadata: row.metadata as Record<string, unknown>,
      storagePath: row.storage_path as string,
      sourceGenerationId: row.source_generation_id as string | null,
    }, remixer)])).toEqual([['character_image', 'others'], ['motion_reference_video', 'others']]);
  });

  // A motion run's picture is held to what its clip is held to when it is measured: a link the
  // provider can fetch, and a refusal that says what to do, before anything is held. One of another
  // creator's uploads that no remix shares with the caller (a legacy post's, a guest's) was refused
  // as media that must belong to them; one of the caller's own that storage would not sign again went
  // on as the media proxy's relative link, which Kie cannot fetch, after the credits were held.
  describe('a motion picture it cannot send', () => {
    const OWN_PICTURE = 'https://project.supabase.co/storage/v1/object/sign/generation_inputs/user-1/gen-0/00-character_image.png?token=t';
    const CLIP = 'https://cdn.example.com/reference.mp4';

    it.each([
      {
        label: 'another creator’s upload that no remix shares',
        picture: 'https://project.supabase.co/storage/v1/object/sign/uploads/user-2/hero.png?token=t',
        signs: true,
      },
      {
        label: 'the caller’s own, which storage would not sign again',
        picture: OWN_PICTURE,
        signs: false,
      },
    ])('refuses $label in its own words, before anything is held', async ({ picture, signs }) => {
      const { startMotionGeneration } = await import('@/lib/generation-services');
      const { supabase: creditSupabase, rpcCalls } = createSupabaseMock();
      const supabase = {
        storage: {
          from: vi.fn(() => ({
            createSignedUrl: vi.fn(async (filePath: string) => (signs
              ? { data: { signedUrl: `https://project.supabase.co/storage/v1/object/sign/${filePath}?token=fresh` }, error: null }
              : { data: null, error: { message: 'The signing service is unavailable.' } })),
          })),
        },
      } as unknown as SupabaseClient;

      await expect(startMotionGeneration({
        supabase,
        creditSupabase,
        userId: 'user-1',
        prompt: '',
        model: 'kling-2.6',
        characterImageUrl: picture,
        referenceVideoUrl: CLIP,
        duration: 5,
        referenceVideoSeconds: 5,
      })).rejects.toMatchObject({
        status: 422,
        failureCode: 'invalid_input_media',
        message: 'The character picture could not be used. Add your own character picture, then retry.',
      });
      expect(rpcCalls).toEqual([]);
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  it('keeps a failure of the service to prepare a motion picture in its own words', async () => {
    const { startMotionGeneration } = await import('@/lib/generation-services');
    sharedImportMocks.importSharedGenerationInputMedia.mockResolvedValueOnce({ outcome: 'failed' } as never);
    const { supabase, rpcCalls } = createSupabaseMock();

    await expect(startMotionGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: '',
      model: 'kling-2.6',
      characterImageUrl: 'https://project.supabase.co/storage/v1/object/sign/generation_inputs/user-2/gen-9/00-character_image.png?token=t',
      referenceVideoUrl: 'https://cdn.example.com/reference.mp4',
      duration: 5,
      referenceVideoSeconds: 5,
    })).rejects.toMatchObject({
      status: 500,
      message: 'We could not prepare the shared reference media. Please try again.',
    });
    expect(rpcCalls).toEqual([]);
  });

  // #678 (2026-11-03 review): a remix of a bought recipe restores the character from the seller's
  // copy, whose link went to the provider as given, with no unlock read again, and was refused there
  // once its hour ran out. The start imports it before the provider is sent it, with the reads of each
  // unlock its caller made measuring the clip, which the start's own resolves share.
  it('imports a motion run’s character restored from a recipe’s copy, with its caller’s unlock reads, before the provider is sent it', async () => {
    const { startMotionGeneration } = await import('@/lib/generation-services');
    const requests: Array<Record<string, unknown>> = [];
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (typeof init?.body === 'string') requests.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ code: 200, data: { taskId: 'task-motion-recipe-copy-1' } }) } as Response;
    });
    const copy = 'https://project.supabase.co/storage/v1/object/sign/post_resource_files/seller-9/generation-references/gen-0/00-character-image-row-1.png?token=hour-old';
    const imported = 'https://project.supabase.co/storage/v1/object/sign/generation_inputs/user-1/recipe-imports/seller-9/gen-0/00-character-image-row-1.png?token=fresh';
    recipeCopyImportMocks.reuseRecipeFile.mockClear();
    recipeCopyImportMocks.reuseRecipeFile.mockImplementation((async ({ source }: { source: string }) => (source === copy
      ? { outcome: 'imported', storagePath: 'generation_inputs/user-1/recipe-imports/seller-9/gen-0/00-character-image-row-1.png', signedUrl: imported }
      : null)) as never);
    onTestFinished(() => {
      recipeCopyImportMocks.reuseRecipeFile.mockReset().mockResolvedValue(null);
    });
    const callerReads = new Map();
    const { supabase, rpcCalls } = createSupabaseMock();

    await startMotionGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: '',
      model: 'kling-2.6',
      characterImageUrl: copy,
      referenceVideoUrl: 'https://cdn.example.com/reference.mp4',
      duration: 5,
      referenceVideoSeconds: 5,
      recipeCopyReads: callerReads as never,
    });

    const pictureCall = recipeCopyImportMocks.reuseRecipeFile.mock.calls.find(([params]) => params.source === copy);
    expect(pictureCall?.[0]).toMatchObject({ source: copy, viewerUserId: 'user-1' });
    expect(pictureCall?.[0].reads).toBe(callerReads);
    expect(rpcCalls.map((call) => call.fn)).toContain('start_generation');
    expect(requests[0]).toMatchObject({ input: { input_urls: [imported] } });
  });

  // #678: a recipe file the caller's unlock no longer covers (a refund, a copy on no record) is refused
  // before anything is held, in the picture's words; one the service could not prepare keeps its own,
  // as a retry may get past it. The canvas runner refused it before quoting the step; it is refused by
  // the start now, as every motion start's picture is, after the quote and before the hold.
  it.each([
    ['not-eligible', 422, 'The character picture could not be used. Add your own character picture, then retry.'],
    ['failed', 500, 'We could not prepare a file from a recipe you unlocked. Please try again.'],
  ] as const)('refuses a motion picture from a recipe file the unlock answers %s for, before anything is held', async (outcome, status, message) => {
    const { startMotionGeneration } = await import('@/lib/generation-services');
    recipeCopyImportMocks.reuseRecipeFile.mockImplementationOnce((async () => ({ outcome })) as never);
    const { supabase, rpcCalls } = createSupabaseMock();

    await expect(startMotionGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: '',
      model: 'kling-2.6',
      characterImageUrl: 'https://project.supabase.co/storage/v1/object/sign/post_resource_files/seller-9/generation-references/gen-0/00-character-image-row-1.png?token=t',
      referenceVideoUrl: 'https://cdn.example.com/reference.mp4',
      duration: 5,
      referenceVideoSeconds: 5,
    })).rejects.toMatchObject({ status, message });
    expect(rpcCalls).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  // #678: a picture that names no stored file (a link elsewhere) goes to the provider as it was given.
  it('sends a motion picture that names no stored file as it was given', async () => {
    const { startMotionGeneration } = await import('@/lib/generation-services');
    const requests: Array<Record<string, unknown>> = [];
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (typeof init?.body === 'string') requests.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ code: 200, data: { taskId: 'task-motion-elsewhere-1' } }) } as Response;
    });
    const { supabase } = createSupabaseMock();

    await startMotionGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: '',
      model: 'kling-2.6',
      characterImageUrl: 'https://cdn.example.com/character.png',
      referenceVideoUrl: 'https://cdn.example.com/reference.mp4',
      duration: 5,
      referenceVideoSeconds: 5,
    });

    expect(requests[0]).toMatchObject({
      input: { input_urls: ['https://cdn.example.com/character.png'], video_urls: ['https://cdn.example.com/reference.mp4'] },
    });
  });

  it('sends Kling single-shot generations with named video elements', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-kling-video-element-1' } }),
      } as Response;
    });

    const { supabase, generations, inputMediaRows } = createSupabaseMock();
    await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Replace the background motion with @reference_dancer.',
      model: 'kling-3.0-video',
      duration: 5,
      aspectRatio: '16:9',
      mode: 'std',
      klingVideoElements: [
        {
          url: 'https://cdn.example.com/ref-dancer.mp4',
          handle: '@reference_dancer',
          displayName: 'Reference dancer',
          storagePath: 'uploads/user-1/ref-dancer.mp4',
          sourceGenerationId: 'source-video-1',
        },
      ],
    });

    expect(providerBody).toMatchObject({
      model: 'kling-3.0/video',
      input: {
        prompt: 'Replace the background motion with @reference_dancer.',
        kling_elements: [
          {
            name: 'reference_dancer',
            description: 'Reference dancer',
            element_input_urls: ['https://cdn.example.com/ref-dancer.mp4'],
          },
        ],
      },
    });
    expect(generations[0].workflow_settings).toMatchObject({
      klingVideoElements: [
        expect.objectContaining({
          handle: '@reference_dancer',
          displayName: 'Reference dancer',
          storagePath: 'uploads/user-1/ref-dancer.mp4',
          sourceGenerationId: 'source-video-1',
        }),
      ],
    });
    expect(inputMediaRows[0]).toMatchObject({
      media_type: 'video',
      role: 'reference_video',
      label: 'Reference dancer',
      source_generation_id: 'source-video-1',
      metadata: expect.objectContaining({
        handle: '@reference_dancer',
        displayName: 'Reference dancer',
      }),
    });
  });

  it('sends Kling multi-shot generations with named video elements', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-kling-video-element-2' } }),
      } as Response;
    });

    const { supabase } = createSupabaseMock();
    await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: '',
      model: 'kling-3.0-video',
      isMultiShot: true,
      mode: 'pro',
      aspectRatio: '9:16',
      multiPrompts: [
        { id: 'shot-1', prompt: 'Track the runway walk from @motion_ref.', duration: 3 },
        { id: 'shot-2', prompt: 'Cut closer while @motion_ref turns.', duration: 4 },
      ],
      klingVideoElements: [
        {
          url: 'asset-video-1',
          handle: '@motion_ref',
          displayName: 'Motion ref',
          storagePath: null,
          sourceGenerationId: null,
        },
      ],
    });

    expect(providerBody).toMatchObject({
      model: 'kling-3.0/video',
      input: {
        multi_shots: true,
        multi_prompt: [
          { prompt: 'Track the runway walk from @motion_ref.', duration: 3 },
          { prompt: 'Cut closer while @motion_ref turns.', duration: 4 },
        ],
        kling_elements: [
          {
            name: 'motion_ref',
            description: 'Motion ref',
            element_input_urls: ['asset-video-1'],
          },
        ],
      },
    });
  });

  it('bounds provider task creation calls with a timeout signal', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    const timeoutSignal = AbortSignal.abort();
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeoutSignal);
    let providerInit: RequestInit | undefined;
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerInit = init;
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-image-timeout-1' } }),
      } as Response;
    });

    const { supabase } = createSupabaseMock();
    await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'A compact product render.',
      model: 'nano-banana-2',
    });

    expect(timeoutSpy).toHaveBeenCalledWith(30_000);
    expect(providerInit?.signal).toBe(timeoutSignal);
  });

  it('sends Seedance 2 generations with image, video, and audio references', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-seedance-advanced-1' } }),
      } as Response;
    });

    const { supabase, generations } = createSupabaseMock();
    await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Match the motion and timing references.',
      model: 'seedance-2-fast',
      duration: 12,
      aspectRatio: '16:9',
      resolution: '480p',
      sound: true,
      references: [
        {
          url: 'asset-image-1',
          handle: '@hero',
          displayName: 'Hero',
          storagePath: 'uploads/user-1/hero.png',
          sourceGenerationId: null,
        },
      ],
      referenceVideoUrls: ['asset-video-1'],
      referenceAudioUrls: ['asset-audio-1'],
      seedanceAssets: {
        images: [{ assetId: 'asset-image-1', assetType: 'Image', status: 'active', sourceUrl: 'https://signed.example.com/hero.png', error: null, lastCheckedAt: '2026-04-04T00:00:00.000Z' }],
        videos: [{ assetId: 'asset-video-1', assetType: 'Video', status: 'active', sourceUrl: 'https://signed.example.com/ref.mp4', error: null, lastCheckedAt: '2026-04-04T00:00:00.000Z' }],
        audios: [{ assetId: 'asset-audio-1', assetType: 'Audio', status: 'active', sourceUrl: 'https://signed.example.com/ref.wav', error: null, lastCheckedAt: '2026-04-04T00:00:00.000Z' }],
      },
    });

    expect(providerBody).toMatchObject({
      model: 'bytedance/seedance-2-fast',
      input: {
        prompt: 'Match the motion and timing references.',
        reference_image_urls: ['asset-image-1'],
        reference_video_urls: ['asset-video-1'],
        reference_audio_urls: ['asset-audio-1'],
        generate_audio: true,
        resolution: '480p',
        aspect_ratio: '16:9',
        duration: 12,
        web_search: false,
      },
    });
    // `deprecated: true` in the Seedance 2 Fast spec (2026-10-20), so it is no longer sent.
    expect((providerBody as { input?: Record<string, unknown> } | null)?.input).not.toHaveProperty('return_last_frame');
    // 12 s at Fast's 6.8/s with-video rate (Kie's list price since 2026-10-20), rounded up.
    expect(generations[0].cost).toBe(82);
    expect(generations[0].workflow_settings).toMatchObject({
      referenceVideoUrls: ['asset-video-1'],
      referenceAudioUrls: ['asset-audio-1'],
      seedanceAssets: {
        images: [expect.objectContaining({ assetId: 'asset-image-1' })],
      },
    });
  });

  // The catalog adapter sends a clip or a track as a plain URL, not as a
  // prepared asset. Only prepared assets were kept, so the run went to the
  // provider with its clip, and a remix of it came back with the images alone.
  it('keeps the reference clip and track a Seedance run sends as plain URLs', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    vi.mocked(fetch).mockImplementation(async () => ({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-seedance-plain-references-1' } }),
    }) as Response);

    const { supabase, uploads, inputMediaRows } = createSupabaseMock();
    await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Change the first person in the reference video to @ali.',
      model: 'seedance-2',
      duration: 12,
      aspectRatio: '9:16',
      resolution: '480p',
      referenceMode: 'elements',
      elements: [{
        id: 'imageReferences-1',
        displayName: 'Ali',
        handle: '@ali',
        storagePath: 'uploads/user-1/ali.png',
        sourceGenerationId: null,
      }],
      elementImageUrls: ['https://signed.example.com/ali.png'],
      referenceVideoUrls: ['https://signed.example.com/dance.mp4'],
      referenceVideos: [{ kind: 'video', label: 'Dance clip', storagePath: 'uploads/user-1/dance.mp4', sourceGenerationId: null, durationSeconds: 9.4 }],
      referenceAudioUrls: ['https://signed.example.com/beat.mp3'],
      referenceAudios: [{ kind: 'audio', label: 'Beat', storagePath: 'uploads/user-1/beat.mp3', sourceGenerationId: null }],
    });

    expect(inputMediaRows.map((row) => [row.media_type, row.role, row.label, row.storage_path])).toEqual([
      ['image', 'reference_image', 'Ali', 'generation_inputs/user-1/gen-1/00-reference_image.png'],
      ['video', 'reference_video', 'Dance clip', 'generation_inputs/user-1/gen-1/01-reference_video.mp4'],
      ['audio', 'reference_audio', 'Beat', 'generation_inputs/user-1/gen-1/02-reference_audio.mp3'],
    ]);
    expect(uploads).toContainEqual({
      bucket: 'generation_inputs',
      filePath: 'user-1/gen-1/01-reference_video.mp4',
    });
    // The measured length is kept beside the clip: a remix needs it to quote.
    expect(inputMediaRows[1]).toMatchObject({
      metadata: expect.objectContaining({ sourceStoragePath: 'uploads/user-1/dance.mp4', durationSeconds: 9.4 }),
    });
    expect(inputMediaRows[2]).toMatchObject({
      metadata: expect.not.objectContaining({ durationSeconds: expect.anything() }),
    });
  });

  it('keeps a Kling clip once, as the named element it is sent as', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    vi.mocked(fetch).mockImplementation(async () => ({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-kling-element-once-1' } }),
    }) as Response);

    const { supabase, inputMediaRows } = createSupabaseMock();
    // The catalog adapter hands Kling 3.0 the same clip in both shapes.
    await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Follow @reference_dancer through the room.',
      model: 'kling-3.0-video',
      duration: 5,
      aspectRatio: '16:9',
      mode: 'std',
      referenceVideoUrls: ['https://cdn.example.com/ref-dancer.mp4'],
      referenceVideos: [{ kind: 'video', label: 'Reference dancer', storagePath: 'uploads/user-1/ref-dancer.mp4', sourceGenerationId: null }],
      klingVideoElements: [{
        url: 'https://cdn.example.com/ref-dancer.mp4',
        handle: '@reference_dancer',
        displayName: 'Reference dancer',
        storagePath: 'uploads/user-1/ref-dancer.mp4',
        sourceGenerationId: null,
      }],
    });

    expect(inputMediaRows.map((row) => row.role)).toEqual(['reference_video']);
  });

  it('passes Seedance 2 4K output through to Kie with the matching quote', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-seedance-4k-1' } }),
      } as Response;
    });

    const { supabase, generations } = createSupabaseMock();
    await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'A polished vertical creator ad.',
      model: 'seedance-2',
      duration: 7,
      aspectRatio: '9:16',
      resolution: '4k',
    });

    expect(providerBody).toMatchObject({
      model: 'bytedance/seedance-2',
      input: {
        resolution: '4k',
        aspect_ratio: '9:16',
        duration: 7,
      },
    });
    expect(generations[0].cost).toBe(1456);
  });

  it('keeps Seedance frame guidance separate from reusable references', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    const providerBodies: Record<string, unknown>[] = [];
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBodies.push(JSON.parse(String(init?.body)));
      return { ok: true, json: async () => ({ code: 200, data: { taskId: 'task-seedance-frames-1' } }) } as Response;
    });

    const { supabase } = createSupabaseMock();
    await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Transition between the supplied compositions.',
      model: 'seedance-2-mini',
      duration: 6,
      aspectRatio: '16:9',
      resolution: '720p',
      referenceMode: 'frames',
      startImageUrl: 'https://cdn.example.com/start.jpg',
      endImageUrl: 'https://cdn.example.com/end.jpg',
    });

    expect(providerBodies[0]).toMatchObject({
      model: 'bytedance/seedance-2-mini',
      input: {
        first_frame_url: 'https://cdn.example.com/start.jpg',
        last_frame_url: 'https://cdn.example.com/end.jpg',
      },
    });
    expect((providerBodies[0] as { input: Record<string, unknown> }).input).not.toHaveProperty('reference_image_urls');
  });

  it('lets Seedance 2.5 send every clip and track the catalog publishes', async () => {
    // The catalog gives 2.5 ten clip and ten audio slots; a literal 3 in the start path
    // used to refuse the fourth of either after the quote had accepted it.
    const { startVideoGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return { ok: true, json: async () => ({ code: 200, data: { taskId: 'task-seedance-25-clips' } }) } as Response;
    });

    const { supabase } = createSupabaseMock();
    const referenceVideoUrls = [1, 2, 3, 4].map((index) => `https://cdn.example.com/clip-${index}.mp4`);
    const referenceAudioUrls = [1, 2, 3, 4].map((index) => `https://cdn.example.com/track-${index}.mp3`);
    await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Cut between the clips to the beat.',
      model: 'seedance-2-5',
      duration: 5,
      aspectRatio: '16:9',
      resolution: '720p',
      referenceMode: 'elements',
      referenceVideoUrls,
      referenceAudioUrls,
    });

    expect(providerBody).toMatchObject({
      model: 'bytedance/seedance-2-5',
      input: {
        reference_video_urls: referenceVideoUrls,
        reference_audio_urls: referenceAudioUrls,
      },
    });
  });

  // docs/model-api-references/seedance-2-6.md: both take 2.5's body under their own ids; Flash's
  // frames runs "only support `adaptive`", and its arrays stop at 10 pictures, 5 clips, 5 tracks.
  describe('Seedance 2.6 and 2.5 Flash (docs/model-api-references/seedance-2-6.md)', () => {
    async function startSeedance(overrides: Partial<Parameters<typeof import('@/lib/generation-services').startVideoGeneration>[0]>) {
      const { startVideoGeneration } = await import('@/lib/generation-services');
      const bodies: Array<{ model?: string; input: Record<string, unknown> }> = [];
      vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        return { ok: true, json: async () => ({ code: 200, data: { taskId: 'task-seedance-new' } }) } as Response;
      });
      const { supabase, generations } = createSupabaseMock();
      await startVideoGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'A slow push-in on a lantern-lit market at dusk.',
        model: 'seedance-2-6',
        duration: 5,
        aspectRatio: '9:16',
        resolution: '720p',
        ...overrides,
      });
      return { body: bodies[0]!, generations };
    }

    it('sends Seedance 2.6 the 2.5 body under its own id, at the ratio picked, and charges 2.6\'s rate', async () => {
      const { body, generations } = await startSeedance({ model: 'seedance-2-6', resolution: '1080p' });

      expect(body).toEqual({
        model: 'bytedance/seedance-2-6',
        callBackUrl: expect.any(String),
        input: {
          prompt: expect.any(String),
          resolution: '1080p',
          aspect_ratio: '9:16',
          duration: 5,
          generate_audio: expect.any(Boolean),
          web_search: false,
          return_last_frame: false,
        },
      });
      expect(generations[0].cost).toBe(838);
    });

    it('sends Seedance 2.5 Flash adaptive in place of the ratio on a frames run only', async () => {
      const frames = await startSeedance({
        model: 'seedance-2-5-flash',
        resolution: '480p',
        referenceMode: 'frames',
        startImageUrl: 'https://cdn.example.com/start.jpg',
        endImageUrl: 'https://cdn.example.com/end.jpg',
      });
      expect(frames.body).toMatchObject({
        model: 'bytedance/seedance-2-5-flash',
        input: {
          resolution: '480p',
          aspect_ratio: 'adaptive',
          first_frame_url: 'https://cdn.example.com/start.jpg',
          last_frame_url: 'https://cdn.example.com/end.jpg',
        },
      });
      expect(frames.generations[0].cost).toBe(93);

      const text = await startSeedance({ model: 'seedance-2-5-flash', resolution: '720p' });
      expect(text.body).toMatchObject({ model: 'bytedance/seedance-2-5-flash', input: { resolution: '720p', aspect_ratio: '9:16' } });

      const sixFrames = await startSeedance({
        model: 'seedance-2-6',
        referenceMode: 'frames',
        startImageUrl: 'https://cdn.example.com/start.jpg',
      });
      expect(sixFrames.body.input.aspect_ratio).toBe('9:16');
    });

    it('lets Seedance 2.5 Flash send five tracks, and refuses a clip before anything is held', async () => {
      const referenceAudioUrls = [1, 2, 3, 4, 5].map((index) => `https://cdn.example.com/track-${index}.mp3`);
      const { body } = await startSeedance({
        model: 'seedance-2-5-flash',
        resolution: '480p',
        referenceMode: 'elements',
        referenceAudioUrls,
      });
      expect(body).toMatchObject({ model: 'bytedance/seedance-2-5-flash', input: { reference_audio_urls: referenceAudioUrls } });
      expect(body.input).not.toHaveProperty('reference_video_urls');

      // Kie takes Flash's clips at 480p or 720p only, which nothing measures before the hold.
      const { startVideoGeneration } = await import('@/lib/generation-services');
      const { supabase, generations } = createSupabaseMock();
      vi.mocked(fetch).mockClear();
      await expect(startVideoGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'Cut to the beat of the clip.',
        model: 'seedance-2-5-flash',
        duration: 5,
        aspectRatio: '16:9',
        resolution: '480p',
        referenceMode: 'elements',
        referenceVideoUrls: ['https://cdn.example.com/clip-1.mp4'],
      })).rejects.toThrow();
      expect(generations).toHaveLength(0);
      expect(vi.mocked(fetch)).not.toHaveBeenCalled();
    });
  });

  describe('Seedance 2.6 Flash and MAGI-2, added 2026-12-24', () => {
    // Bodies pinned to docs/model-api-references/{seedance-2-6-flash,magi-2}.md.
    const PROMPT = 'A slow push-in on a lantern-lit market at dusk.';
    const start = 'https://cdn.example.com/start.jpg';
    const end = 'https://cdn.example.com/end.jpg';
    const clips = (count: number) => Array.from({ length: count }, (_, index) => `https://cdn.example.com/clip-${index + 1}.mp4`);
    const tracks = (count: number) => Array.from({ length: count }, (_, index) => `https://cdn.example.com/track-${index + 1}.mp3`);

    async function startRun(params: Partial<Parameters<typeof import('@/lib/generation-services').startVideoGeneration>[0]>) {
      const { startVideoGeneration } = await import('@/lib/generation-services');
      const bodies: Array<{ model?: string; input: Record<string, unknown> }> = [];
      vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        return { ok: true, json: async () => ({ code: 200, data: { taskId: 'task-kie-2026-12-24' } }) } as Response;
      });
      const { supabase, generations } = createSupabaseMock();
      const run = startVideoGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: PROMPT,
        duration: 5,
        aspectRatio: '9:16',
        resolution: '1080p',
        ...params,
      } as Parameters<typeof startVideoGeneration>[0]);
      return { run, bodies, generations };
    }

    async function sent(params: Parameters<typeof startRun>[0]) {
      const { run, bodies, generations } = await startRun(params);
      await run;
      return { body: bodies[0]!, generations };
    }

    /** Refused before anything is held or sent. */
    async function expectRefused(params: Parameters<typeof startRun>[0], message: string) {
      vi.mocked(fetch).mockClear();
      const { run, generations } = await startRun(params);
      await expect(run).rejects.toThrow(message);
      expect(generations).toHaveLength(0);
      expect(vi.mocked(fetch)).not.toHaveBeenCalled();
    }

    it('sends Seedance 2.6 Flash the 2.6 body under its own id, and charges the regular rate', async () => {
      const { body, generations } = await sent({ model: 'seedance-2-6-flash' });

      expect(body).toEqual({
        model: 'bytedance/seedance-2-6-flash',
        callBackUrl: expect.any(String),
        input: {
          prompt: PROMPT,
          resolution: '1080p',
          aspect_ratio: '9:16',
          duration: 5,
          generate_audio: expect.any(Boolean),
          web_search: false,
          return_last_frame: false,
        },
      });
      expect(generations[0].cost).toBe(283);
    });

    it('sends a Seedance 2.6 Flash frame pair at the ratio picked, which Kie holds to adaptive only on 2.5 Flash', async () => {
      const { body } = await sent({ model: 'seedance-2-6-flash', referenceMode: 'frames', startImageUrl: start, endImageUrl: end });

      expect(body.input).toMatchObject({ aspect_ratio: '9:16', first_frame_url: start, last_frame_url: end });
    });

    it('lets Seedance 2.6 Flash send five clips and five tracks, and refuses a sixth of either', async () => {
      const { body } = await sent({
        model: 'seedance-2-6-flash',
        referenceMode: 'elements',
        referenceVideoUrls: clips(5),
        referenceAudioUrls: tracks(5),
      });
      expect(body.input).toMatchObject({ reference_video_urls: clips(5), reference_audio_urls: tracks(5) });

      await expectRefused(
        { model: 'seedance-2-6-flash', referenceMode: 'elements', referenceVideoUrls: clips(6) },
        'Seedance 2.6 Flash supports up to 5 reference videos per run.',
      );
      await expectRefused(
        { model: 'seedance-2-6-flash', referenceMode: 'elements', referenceAudioUrls: tracks(6) },
        'Seedance 2.6 Flash supports up to 5 reference audio files per run.',
      );
    });

    it('sends MAGI-2 text to text-to-video with the ratio, the length and the sound switch', async () => {
      const { body, generations } = await sent({ model: 'magi-2', duration: 12, aspectRatio: '21:9', sound: true });

      expect(body).toEqual({
        model: 'magi-2/text-to-video',
        callBackUrl: expect.any(String),
        input: { prompt: PROMPT, duration: 12, resolution: '1080p', generate_audio: true, aspect_ratio: '21:9' },
      });
      // 12 s at 17.6 credits a second, rounded up.
      expect(generations[0].cost).toBe(212);

      const silent = await sent({ model: 'magi-2', duration: 12, sound: false });
      expect(silent.body.input.generate_audio).toBe(false);
      expect(silent.generations[0].cost).toBe(212);
    });

    it('sends a MAGI-2 start frame, and an end frame beside it, to image-to-video with no ratio', async () => {
      const one = await sent({ model: 'magi-2', sound: false, startImageUrl: start });
      expect(one.body).toEqual({
        model: 'magi-2/image-to-video',
        callBackUrl: expect.any(String),
        input: { prompt: PROMPT, duration: 5, resolution: '1080p', generate_audio: false, first_frame_url: start },
      });

      const pair = await sent({ model: 'magi-2', sound: false, startImageUrl: start, endImageUrl: end });
      expect(pair.body.input).toEqual({
        prompt: PROMPT, duration: 5, resolution: '1080p', generate_audio: false, first_frame_url: start, last_frame_url: end,
      });

      await expectRefused({ model: 'magi-2', endImageUrl: end }, 'Add a start frame to use an end frame with this model.');
    });

    it('sends MAGI-2 pictures, clips and tracks to reference-to-video, at no charge for the clips', async () => {
      const { body, generations } = await sent({
        model: 'magi-2',
        sound: true,
        referenceMode: 'elements',
        elements: [{ id: 'element-1', displayName: 'The chef', handle: '@chef', storagePath: null, sourceGenerationId: null }],
        elementImageUrls: ['https://cdn.example.com/chef.jpg'],
        prompt: '@chef plates the dish.',
        referenceVideoUrls: clips(5),
        referenceAudioUrls: tracks(5),
      });

      expect(body).toEqual({
        model: 'magi-2/reference-to-video',
        callBackUrl: expect.any(String),
        input: {
          // The app's usual legend says which picture each @name is.
          prompt: expect.stringContaining('@chef = attached reference image 1'),
          duration: 5,
          resolution: '1080p',
          generate_audio: true,
          aspect_ratio: '9:16',
          reference_image_urls: ['https://cdn.example.com/chef.jpg'],
          reference_video_urls: clips(5),
          reference_audio_urls: tracks(5),
        },
      });
      expect(generations[0].cost).toBe(88);
    });

    it('routes a MAGI-2 run whose only reference is a track to reference-to-video', async () => {
      const { body } = await sent({ model: 'magi-2', referenceMode: 'elements', referenceAudioUrls: tracks(1) });

      expect(body).toMatchObject({ model: 'magi-2/reference-to-video', input: { aspect_ratio: '9:16', reference_audio_urls: tracks(1) } });
    });

    it('refuses MAGI-2 a sixth clip or track, and clips beside a frame, before anything is held', async () => {
      await expectRefused({ model: 'magi-2', referenceVideoUrls: clips(6) }, 'MAGI-2 supports up to 5 reference videos per run.');
      await expectRefused({ model: 'magi-2', referenceAudioUrls: tracks(6) }, 'MAGI-2 supports up to 5 reference audio files per run.');
      await expectRefused(
        { model: 'magi-2', startImageUrl: start, referenceVideoUrls: clips(1) },
        'MAGI-2 takes reference clips or frames, not both in one run.',
      );
    });

    it('holds a MAGI-2 prompt to Kie\'s 15,000 characters', async () => {
      const { body } = await sent({ model: 'magi-2', prompt: 'a'.repeat(15_000) });
      expect(String(body.input.prompt)).toHaveLength(15_000);
      vi.mocked(fetch).mockClear();
      const { run } = await startRun({ model: 'magi-2', prompt: 'a'.repeat(15_001) });
      await expect(run).rejects.toMatchObject({ status: 400 });
      expect(vi.mocked(fetch)).not.toHaveBeenCalled();
    });
  });

  describe('a Seedance 2.5 preview (Kie draft mode, docs/model-api-references/seedance-2-5-draft-2026-12-16.md)', () => {
    async function startSeedance25(resolution: string) {
      const { startVideoGeneration } = await import('@/lib/generation-services');
      let providerBody: { model?: string; input: Record<string, unknown> } | null = null;
      vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
        providerBody = JSON.parse(String(init?.body));
        return { ok: true, json: async () => ({ code: 200, data: { taskId: 'task-seedance-25-preview' } }) } as Response;
      });
      const { supabase, rpcCalls } = createSupabaseMock();
      await startVideoGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'A lighthouse in a storm, the camera circling.',
        model: 'seedance-2-5',
        duration: 5,
        aspectRatio: '16:9',
        resolution: resolution as never,
        referenceMode: 'elements',
        referenceVideoUrls: ['https://cdn.example.com/clip-1.mp4', 'https://cdn.example.com/clip-2.mp4'],
        referenceVideos: [
          { kind: 'video', label: 'Waves', storagePath: 'uploads/user-1/waves.mp4', sourceGenerationId: null, durationSeconds: 4.2 },
          { kind: 'video', label: 'Gulls', storagePath: 'uploads/user-1/gulls.mp4', sourceGenerationId: null },
        ],
      });
      const start = rpcCalls.find((call) => call.fn === 'start_generation');
      return {
        body: providerBody as unknown as { model?: string; input: Record<string, unknown> },
        settings: (start?.args.p_workflow_settings ?? {}) as Record<string, unknown>,
      };
    }

    it('is sent to Kie as a 480p draft and stored under Preview', async () => {
      const { body, settings } = await startSeedance25('preview');

      expect(body).toMatchObject({ model: 'bytedance/seedance-2-5', input: { resolution: '480p', draft: true } });
      expect(settings).toMatchObject({ resolution: 'preview' });
    });

    it("keeps each clip's measured seconds in order, a clip it could not measure as null", async () => {
      // A finish is billed on the clips' seconds; one it cannot read is refused, never priced as clipless.
      const { settings } = await startSeedance25('preview');

      expect(settings.seedancePreviewClipSeconds).toEqual([4.2, null]);
    });

    it('sends no draft, and keeps no clip seconds, at any other resolution', async () => {
      const { body, settings } = await startSeedance25('1080p');

      expect(body.input).toMatchObject({ resolution: '1080p' });
      expect(body.input).not.toHaveProperty('draft');
      expect(settings).not.toHaveProperty('seedancePreviewClipSeconds');
    });
  });

  describe("a Seedance 2.5 preview's finish", () => {
    const preview = {
      id: 'preview-1',
      predictionId: 'kie-draft-task-1',
      prompt: 'A lighthouse in a storm, the camera circling.',
      duration: 5,
      workflowSettings: {
        model: 'seedance-2-5',
        catalogRevision: 'catalog-rev-0',
        resolution: 'preview',
        aspectRatio: '16:9',
        sound: true,
        referenceMode: 'elements',
        seedancePreviewClipSeconds: [4.2],
      },
      inputs: [],
    };

    async function finish() {
      const { startSeedancePreviewFinishGeneration } = await import('@/lib/generation-services');
      const created = createSupabaseMock();
      const result = startSeedancePreviewFinishGeneration({
        creditSupabase: created.supabase,
        userId: 'user-1',
        model: 'seedance-2-5',
        preview,
        providerModelId: 'bytedance/seedance-2-5-draft',
        resolution: '4k',
        cost: 1426,
        catalogRevision: 'catalog-rev-1',
      });
      return { ...created, result };
    }

    it("sends Kie the draft's task id and the resolution alone, and keeps the preview's recipe at it", async () => {
      let providerBody: { model?: string; input?: Record<string, unknown> } | null = null;
      vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
        providerBody = JSON.parse(String(init?.body));
        return { ok: true, json: async () => ({ code: 200, data: { taskId: 'kie-finish-task-1' } }) } as Response;
      });

      const { result, rpcCalls, generations } = await finish();

      await expect(result).resolves.toMatchObject({ predictionId: 'kie-finish-task-1', cost: 1426 });
      // Kie refuses the preview's prompt, inputs, length, ratio or sound sent again.
      expect(providerBody).toMatchObject({ model: 'bytedance/seedance-2-5-draft' });
      expect(providerBody!.input).toEqual({ draft_task_id: 'kie-draft-task-1', resolution: '4k', return_last_frame: false });
      const start = rpcCalls.find((call) => call.fn === 'start_generation')!;
      expect(start.args).toMatchObject({ p_model: 'seedance-2-5', p_cost: 1426, p_prompt: preview.prompt });
      expect(start.args.p_workflow_settings).toEqual({
        model: 'seedance-2-5',
        catalogRevision: 'catalog-rev-1',
        resolution: '4k',
        aspectRatio: '16:9',
        sound: true,
        referenceMode: 'elements',
        seedancePreviewGenerationId: 'preview-1',
      });
      expect(generations[0]).toMatchObject({ prediction_id: 'kie-finish-task-1' });
    });

    it('names the preview as its source, so a remix keeps its terms and its credit', async () => {
      // Review of #1102, finding 2: the remix triggers read terms and credit from the source alone.
      vi.mocked(fetch).mockResolvedValue({
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'kie-finish-task-1' } }),
      } as Response);

      const { result, rpcCalls } = await finish();

      await expect(result).resolves.toMatchObject({ predictionId: 'kie-finish-task-1' });
      expect(rpcCalls.find((call) => call.fn === 'start_generation')!.args)
        .toMatchObject({ p_source_generation_id: 'preview-1' });
    });

    it("holds the preview's prompt to the finishing surface's rules before anything is held", async () => {
      // Review of #1102, finding 5: Kie is sent only the draft, so no payload gate sees a prompt.
      const moderate = vi.fn(async (_content: { prompts?: string[]; mode?: string }) => ({ outcome: 'allowed' as const }));
      contentModeration.answer = moderate as never;
      const { startSeedancePreviewFinishGeneration } = await import('@/lib/generation-services');
      const { withGenerationSafetySurface } = await import('@/lib/generation-safety-surface');
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.mocked(fetch).mockResolvedValue({
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'kie-finish-task-1' } }),
      } as Response);
      const run = (surface: 'app' | 'web') => {
        const created = createSupabaseMock();
        const result = withGenerationSafetySurface(surface, () => startSeedancePreviewFinishGeneration({
          creditSupabase: created.supabase,
          userId: 'user-1',
          model: 'seedance-2-5',
          preview: { ...preview, prompt: 'Make it more seductive' },
          providerModelId: 'bytedance/seedance-2-5-draft',
          resolution: '1080p',
          cost: 790,
          catalogRevision: 'catalog-rev-1',
        }));
        return { ...created, result };
      };

      // A preview the website made from text alone, finished from the app: the app's rules.
      const app = run('app');
      await expect(app.result).rejects.toMatchObject({ status: 422, failureCode: 'prompt_blocked' });
      expect(app.rpcCalls).toEqual([]);

      // Finished on the website, it is asked what the preview was asked: minors only.
      const web = run('web');
      await expect(web.result).resolves.toMatchObject({ predictionId: 'kie-finish-task-1' });
      expect(moderate).toHaveBeenCalledWith(expect.objectContaining({
        prompts: ['Make it more seductive'],
        mode: 'minors_only',
      }));
    });

    it('refunds the hold when Kie refuses the draft', async () => {
      vi.mocked(fetch).mockResolvedValue({
        ok: false,
        json: async () => ({ code: 422, msg: 'The draft task has expired.' }),
      } as Response);
      vi.spyOn(console, 'error').mockImplementation(() => undefined);

      const { result, rpcCalls, generations } = await finish();

      await expect(result).rejects.toThrow('The draft task has expired.');
      expect(rpcCalls.map((call) => call.fn)).toContain('settle_generation_start_failed');
      expect(generations[0]).toMatchObject({ status: 'failed', refunded: true });
    });
  });

  it('still holds Seedance 2 to its own three clips, naming the model', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    vi.mocked(fetch).mockImplementation(async () => ({ ok: true, json: async () => ({ code: 200, data: { taskId: 'unused' } }) }) as Response);
    const { supabase } = createSupabaseMock();
    await expect(startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Cut between the clips.',
      model: 'seedance-2-fast',
      duration: 5,
      aspectRatio: '16:9',
      resolution: '720p',
      referenceMode: 'elements',
      referenceVideoUrls: [1, 2, 3, 4].map((index) => `https://cdn.example.com/clip-${index}.mp4`),
    })).rejects.toThrow('Seedance 2 Fast supports up to 3 reference videos per run.');
  });

  it('refuses an end frame without a start frame where the provider reads frames positionally', async () => {
    // Filtering [start, end] down to a list used to promote a lone end frame into
    // first_frame_url, so the run silently started on the image it should have ended on.
    const { startVideoGeneration } = await import('@/lib/generation-services');
    vi.mocked(fetch).mockImplementation(async () => ({ ok: true, json: async () => ({ code: 200, data: { taskId: 'unused' } }) }) as Response);
    const { supabase } = createSupabaseMock();
    await expect(startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'End on this composition.',
      model: 'seedance-2-mini',
      duration: 6,
      aspectRatio: '16:9',
      resolution: '720p',
      referenceMode: 'frames',
      endImageUrl: 'https://cdn.example.com/end.jpg',
    })).rejects.toThrow('Add a start frame to use an end frame with this model.');
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it('sends a MiniMax end-only frame as last_frame_url, which its image endpoint allows', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return { ok: true, json: async () => ({ code: 200, data: { taskId: 'task-minimax-last-only' } }) } as Response;
    });

    const { supabase } = createSupabaseMock();
    await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Arrive at this composition.',
      model: 'minimax-h3',
      duration: 6,
      aspectRatio: '16:9',
      resolution: '768P',
      referenceMode: 'frames',
      endImageUrl: 'https://cdn.example.com/end.jpg',
    });

    expect(providerBody).toMatchObject({
      model: 'minimax-h3/image-to-video',
      input: { last_frame_url: 'https://cdn.example.com/end.jpg' },
    });
    expect((providerBody as unknown as { input: Record<string, unknown> }).input).not.toHaveProperty('first_frame_url');
  });

  it('holds Wan 2.7 reference runs to the ten seconds its r2v endpoint accepts', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    vi.mocked(fetch).mockImplementation(async () => ({ ok: true, json: async () => ({ code: 200, data: { taskId: 'unused' } }) }) as Response);
    const { supabase } = createSupabaseMock();
    await expect(startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Follow the reference clip.',
      model: 'wan-2.7',
      duration: 15,
      aspectRatio: '16:9',
      resolution: '720p',
      referenceMode: 'elements',
      referenceVideoUrls: ['https://cdn.example.com/ref.mp4'],
    })).rejects.toThrow('Wan 2.7 reference-to-video runs may be at most 10 seconds.');
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it('routes Kling 3 Turbo between text and image endpoints', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    const providerBodies: Record<string, unknown>[] = [];
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBodies.push(JSON.parse(String(init?.body)));
      return { ok: true, json: async () => ({ code: 200, data: { taskId: `task-kling-turbo-${providerBodies.length}` } }) } as Response;
    });

    const { supabase } = createSupabaseMock();
    await startVideoGeneration({
      supabase, creditSupabase: supabase, userId: 'user-1', prompt: 'A camera glides through a gallery.',
      model: 'kling-3.0-turbo', duration: 5, aspectRatio: '16:9', resolution: '720p',
    });
    await startVideoGeneration({
      supabase, creditSupabase: supabase, userId: 'user-1', prompt: 'Animate this portrait.',
      model: 'kling-3.0-turbo', duration: 5, aspectRatio: '9:16', resolution: '1080p',
      startImageUrl: 'https://cdn.example.com/portrait.jpg',
    });

    expect(providerBodies[0]).toMatchObject({ model: 'kling/v3-turbo-text-to-video', input: { aspect_ratio: '16:9' } });
    expect(providerBodies[1]).toMatchObject({ model: 'kling/v3-turbo-image-to-video', input: { image_urls: ['https://cdn.example.com/portrait.jpg'] } });
  });

  it('routes Wan 2.7 reusable media through reference-to-video', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return { ok: true, json: async () => ({ code: 200, data: { taskId: 'task-wan-r2v-1' } }) } as Response;
    });

    const { supabase } = createSupabaseMock();
    await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Keep the product consistent while matching the movement.',
      model: 'wan-2.7',
      duration: 5,
      aspectRatio: '9:16',
      resolution: '1080p',
      referenceMode: 'elements',
      startImageUrl: 'https://cdn.example.com/first-frame.jpg',
      imageUrls: ['https://cdn.example.com/product.jpg'],
      referenceVideoUrls: ['https://cdn.example.com/motion.mp4'],
      referenceAudioUrls: ['https://cdn.example.com/voice.wav'],
    });

    expect(providerBody).toMatchObject({
      model: 'wan/2-7-r2v',
      input: {
        reference_image: ['https://cdn.example.com/product.jpg'],
        reference_video: ['https://cdn.example.com/motion.mp4'],
        first_frame: 'https://cdn.example.com/first-frame.jpg',
        reference_voice: 'https://cdn.example.com/voice.wav',
        aspect_ratio: '9:16',
      },
    });
  });

  it('routes HappyHorse and Gemini Omni through their reference endpoints', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    const providerBodies: Record<string, unknown>[] = [];
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBodies.push(JSON.parse(String(init?.body)));
      return { ok: true, json: async () => ({ code: 200, data: { taskId: `task-expanded-video-${providerBodies.length}` } }) } as Response;
    });

    const happyClient = createSupabaseMock();
    await startVideoGeneration({
      supabase: happyClient.supabase, creditSupabase: happyClient.supabase, userId: 'user-1',
      prompt: 'Keep the character consistent.', model: 'happyhorse-1.1', duration: 5,
      aspectRatio: '9:16', resolution: '720p', referenceMode: 'elements',
      imageUrls: ['https://cdn.example.com/character.jpg'],
    });
    const geminiClient = createSupabaseMock();
    await startVideoGeneration({
      supabase: geminiClient.supabase, creditSupabase: geminiClient.supabase, userId: 'user-1',
      prompt: 'Use the clip as motion guidance.', model: 'gemini-omni-video', duration: 8,
      aspectRatio: '16:9', resolution: '4k', referenceMode: 'elements',
      imageUrls: ['https://cdn.example.com/product.jpg'],
      referenceVideoUrls: ['https://cdn.example.com/motion.mp4'],
      preparedAudioIds: ['voice-prepared-1'],
      characterIds: ['character-prepared-1'],
    });

    expect(providerBodies[0]).toMatchObject({ model: 'happyhorse-1-1/reference-to-video', input: { reference_image: ['https://cdn.example.com/character.jpg'] } });
    expect(providerBodies[1]).toMatchObject({
      model: 'gemini-omni-video',
      input: {
        image_urls: ['https://cdn.example.com/product.jpg'],
        video_list: [{ url: 'https://cdn.example.com/motion.mp4', start: 0, ends: 8 }],
        audio_ids: ['voice-prepared-1'],
        character_ids: ['character-prepared-1'],
      },
    });
    expect(happyClient.rpcCalls[0]).toMatchObject({ fn: 'start_generation', args: { p_cost: 113 } });
    expect(geminiClient.rpcCalls[0]).toMatchObject({ fn: 'start_generation', args: { p_cost: 252 } });
  });

  it('submits Hailuo 2.3 with its required start image and provider mode', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return { ok: true, json: async () => ({ code: 200, data: { taskId: 'task-hailuo-1' } }) } as Response;
    });

    const { supabase } = createSupabaseMock();
    await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Add a subtle cinematic push in.',
      model: 'hailuo-2.3',
      duration: 6,
      mode: 'pro',
      aspectRatio: 'Auto',
      resolution: '1080P',
      startImageUrl: 'https://cdn.example.com/keyframe.jpg',
    });

    expect(providerBody).toMatchObject({
      model: 'hailuo/2-3-image-to-video-pro',
      input: {
        image_url: 'https://cdn.example.com/keyframe.jpg',
        duration: '6',
        resolution: '1080P',
      },
    });
  });

  it('sends Veo Lite with the selected resolution', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return { ok: true, json: async () => ({ code: 200, data: { taskId: 'task-veo-lite-1' } }) } as Response;
    });

    const { supabase, generations } = createSupabaseMock();
    await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'A calm ocean at sunrise.',
      model: 'veo-3.1',
      mode: 'veo3_lite',
      aspectRatio: '16:9',
      resolution: '1080p',
    });

    // Veo names this field `aspect_ratio`. Sending `aspectRatio` once meant Veo never
    // received a ratio and silently used its 16:9 default, so assert the wire key and
    // not just the value.
    expect(providerBody).toMatchObject({
      model: 'veo-3-1',
      input: {
        model: 'veo3_lite',
        resolution: '1080p',
        generation_type: 'TEXT_2_VIDEO',
        aspect_ratio: '16:9',
      },
    });
    expect((providerBody as unknown as { input: Record<string, unknown> }).input).not.toHaveProperty('aspectRatio');
    expect(generations[0].cost).toBe(35);
  });

  const RETIRED_VEO_RUNS: Array<[
    mode: string,
    what: string,
    extra: Partial<Parameters<typeof import('@/lib/generation-services')['startVideoGeneration']>[0]>,
  ]> = [
    ['veo3_fast', 'with no picture', {}],
    ['veo3', 'with no picture', {}],
    ['veo3', 'with a reference picture', {
      references: [{
        url: 'asset-image-1',
        handle: '@hero',
        displayName: 'Hero',
        storagePath: 'uploads/user-1/hero.png',
        sourceGenerationId: null,
      }],
    }],
  ];

  it.each(RETIRED_VEO_RUNS)('refuses a Veo 3.1 run on %s, a tier Kie retired, %s, before any hold', async (mode, _what, extra) => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    vi.mocked(fetch).mockClear();

    const { supabase, generations, rpcCalls } = createSupabaseMock();
    // Kie ended Fast and Quality on 2026-12-09 (docs/model-api-references/veo-3-1.md). A catalog
    // release published before then still quotes them, and a saved draft or workflow can still
    // name one, so the start says which tier is left instead of sending a run Kie will not make
    // or rendering Lite at another tier's price.
    await expect(startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Use the supplied character reference.',
      model: 'veo-3.1',
      mode,
      aspectRatio: '16:9',
      resolution: '720p',
      ...extra,
    })).rejects.toMatchObject({
      message: 'Veo 3.1 Fast and Quality are no longer available. Choose Lite.',
      status: 400,
    });

    // Refused before the reservation and before any provider call.
    expect(rpcCalls).toEqual([]);
    expect(generations).toHaveLength(0);
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  // Kie moved Veo 3.1 from POST /api/v1/veo/generate (a flat, camel-cased body whose
  // `model` was the tier) to its jobs API: POST /api/v1/jobs/createTask with model
  // "veo-3-1" and the tier and every setting inside `input`, snake-cased
  // (docs.kie.ai/veo3-api/generate-veo-3-video.md, read 2026-10-20). Each start
  // records that in its recipe, because the status checks must ask the API that holds
  // the task.
  describe('Veo 3.1 on the jobs API', () => {
    type VideoStart = Parameters<typeof import('@/lib/generation-services')['startVideoGeneration']>[0];
    type ProviderCall = {
      url: string;
      body: { model?: unknown; callBackUrl?: unknown; input: Record<string, unknown> };
      /** The row's recipe when the provider was asked. */
      recipeWhenSent: unknown;
    };

    const START = 'https://cdn.example.com/start.jpg';
    const END = 'https://cdn.example.com/end.jpg';
    const REFERENCE = 'https://signed.example.com/uploads/user-1/lead.png';

    async function startVeo(settings: Partial<VideoStart>, options: SupabaseMockOptions = {}) {
      const { startVideoGeneration } = await import('@/lib/generation-services');
      const client = createSupabaseMock([], options);
      const calls: ProviderCall[] = [];
      vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({
          url: String(input),
          body: JSON.parse(String(init?.body)),
          recipeWhenSent: structuredClone(client.generations[0]?.workflow_settings),
        });
        return { ok: true, json: async () => ({ code: 200, data: { taskId: 'task-veo-jobs-1' } }) } as Response;
      });
      const result = await startVideoGeneration({
        supabase: client.supabase,
        creditSupabase: client.supabase,
        userId: 'user-1',
        prompt: 'A calm ocean at sunrise.',
        model: 'veo-3.1',
        mode: 'veo3_lite',
        aspectRatio: '16:9',
        resolution: '720p',
        ...settings,
      });
      return { ...client, calls, result };
    }

    it('refuses Auto on a reference run before any hold, which Kie renders at 16:9 or 9:16 only', async () => {
      // The catalog's quote rule refuses this on the unified path; the workflow, template and
      // legacy video routes quote without the reference count, so the start refuses it too.
      const { startVideoGeneration } = await import('@/lib/generation-services');
      const client = createSupabaseMock();
      vi.mocked(fetch).mockClear();

      await expect(startVideoGeneration({
        supabase: client.supabase,
        creditSupabase: client.supabase,
        userId: 'user-1',
        prompt: '@lead walks along the harbour at dusk.',
        model: 'veo-3.1',
        mode: 'veo3_lite',
        aspectRatio: 'Auto',
        resolution: '720p',
        referenceMode: 'elements',
        imageUrls: [],
        elements: [{
          id: 'imageReferences-1',
          displayName: 'Hero shot',
          handle: '@lead',
          storagePath: 'uploads/user-1/lead.png',
          sourceGenerationId: null,
        }],
        elementImageUrls: [REFERENCE],
      })).rejects.toThrow('Veo 3.1 renders reference runs at 16:9 or 9:16 only.');

      expect(vi.mocked(fetch)).not.toHaveBeenCalled();
      expect(client.generations).toEqual([]);
    });

    it('sends a text run to jobs/createTask and marks the run as a jobs-API task', async () => {
      const { calls, generations, result } = await startVeo({});

      expect(calls).toHaveLength(1);
      expect(calls[0].url).toBe('https://api.kie.ai/api/v1/jobs/createTask');
      expect(calls[0].body).toEqual({
        model: 'veo-3-1',
        callBackUrl: expect.stringMatching(/^https:\/\/project\.supabase\.co\/functions\/v1\/kie-webhook\?generationId=gen-1&/),
        input: {
          prompt: 'A calm ocean at sunrise.',
          model: 'veo3_lite',
          generation_type: 'TEXT_2_VIDEO',
          aspect_ratio: '16:9',
          resolution: '720p',
          duration: 8,
          // The legacy endpoint translated prompts by default; the jobs API is asked to.
          enable_translation: true,
        },
      });
      // The marker rides in with the reservation, so it is there before the provider is asked.
      expect(calls[0].recipeWhenSent).toMatchObject({ model: 'veo-3.1', mode: 'veo3_lite', providerApi: 'jobs' });
      expect(generations[0]).toMatchObject({
        prediction_id: 'task-veo-jobs-1',
        duration: 8,
        cost: 30,
        workflow_settings: { model: 'veo-3.1', mode: 'veo3_lite', aspectRatio: '16:9', resolution: '720p', providerApi: 'jobs' },
      });
      expect(result).toMatchObject({ predictionId: 'task-veo-jobs-1', cost: 30 });
    });

    it('sends a start frame alone as a one-image frames run', async () => {
      const { calls, generations } = await startVeo({ aspectRatio: 'Auto', startImageUrl: START });

      expect(calls[0].body.input).toEqual({
        prompt: 'A calm ocean at sunrise.',
        model: 'veo3_lite',
        generation_type: 'FIRST_AND_LAST_FRAMES_2_VIDEO',
        image_urls: [START],
        aspect_ratio: 'Auto',
        resolution: '720p',
        duration: 8,
        enable_translation: true,
      });
      expect(generations[0].workflow_settings).toMatchObject({ referenceMode: 'frames', providerApi: 'jobs' });
    });

    it('sends a start and an end frame in that order, at 4K', async () => {
      const { calls, generations } = await startVeo({
        resolution: '4k',
        aspectRatio: '9:16',
        startImageUrl: START,
        endImageUrl: END,
      });

      expect(calls[0].body.input).toEqual({
        prompt: 'A calm ocean at sunrise.',
        model: 'veo3_lite',
        generation_type: 'FIRST_AND_LAST_FRAMES_2_VIDEO',
        image_urls: [START, END],
        aspect_ratio: '9:16',
        resolution: '4k',
        duration: 8,
        enable_translation: true,
      });
      expect(generations[0].cost).toBe(150);
    });

    it('sends named reference pictures as a REFERENCE_2_VIDEO run', async () => {
      const { calls, generations } = await startVeo({
        resolution: '1080p',
        prompt: '@lead walks along the harbour at dusk.',
        referenceMode: 'elements',
        imageUrls: [],
        elements: [{
          id: 'imageReferences-1',
          displayName: 'Hero shot',
          handle: '@lead',
          storagePath: 'uploads/user-1/lead.png',
          sourceGenerationId: null,
        }],
        elementImageUrls: [REFERENCE],
      });

      expect(calls[0].body).toMatchObject({
        model: 'veo-3-1',
        input: {
          model: 'veo3_lite',
          generation_type: 'REFERENCE_2_VIDEO',
          image_urls: [REFERENCE],
          aspect_ratio: '16:9',
          resolution: '1080p',
          duration: 8,
        },
      });
      expect(String(calls[0].body.input.prompt)).toContain('@lead = attached reference image 1');
      expect(generations[0].cost).toBe(35);
    });

    it.each([
      ['a template step', { templateContext: { runId: 'run-1', stepId: 'step-video-1' }, persistInputMedia: false }, 'start_template_generation'],
      ['a private recipe', {}, 'start_generation'],
    ] as const)('marks %s, whose reservation keeps no recipe, before the provider is asked', async (_label, extra, reservation) => {
      const { calls, generations, rpcCalls } = await startVeo({ privateRecipe: true, ...extra });

      expect(rpcCalls[0].fn).toBe(reservation);
      expect(calls).toHaveLength(1);
      expect(calls[0].recipeWhenSent).toEqual({ providerApi: 'jobs' });
      expect(calls[0].body).toMatchObject({ model: 'veo-3-1', input: { model: 'veo3_lite' } });
      // Nothing of the recipe itself is kept.
      expect(generations[0]).toMatchObject({ prompt: undefined, workflow_settings: { providerApi: 'jobs' } });
    });

    it('refunds a template step and asks the provider nothing when its marker cannot be written', async () => {
      // A task the status checks would look for on the wrong API is never created.
      const client = createSupabaseMock([], { generationUpdateErrors: [new Error('generations update failed')] });
      const { startVideoGeneration } = await import('@/lib/generation-services');
      const refusal = await startVideoGeneration({
        supabase: client.supabase,
        creditSupabase: client.supabase,
        userId: 'user-1',
        prompt: 'A calm ocean at sunrise.',
        model: 'veo-3.1',
        mode: 'veo3_lite',
        aspectRatio: '16:9',
        resolution: '720p',
        privateRecipe: true,
        persistInputMedia: false,
        templateContext: { runId: 'run-1', stepId: 'step-video-1' },
      }).catch((error: unknown) => error);

      expect(refusal).toBeInstanceOf(Error);
      expect(vi.mocked(fetch)).not.toHaveBeenCalled();
      expect(client.rpcCalls.map((call) => call.fn)).toEqual([
        'start_template_generation',
        'settle_template_generation_start_failed',
      ]);
      expect(client.generations[0]).toMatchObject({ status: 'failed', refunded: true, prediction_id: null });
    });

    it.each([
      ['veo3_lite', '720p', 30], ['veo3_lite', '1080p', 35], ['veo3_lite', '4k', 150],
    ] as const)('holds %s at %s at %i credits, Kie\'s price for the tier it is sent', async (mode, resolution, credits) => {
      // kie.ai/veo-3-1 pricingDesc for model veo-3-1, read 2026-12-14: Lite, the one tier listed.
      const { calls, generations } = await startVeo({ mode, resolution });

      expect(calls[0].body.input).toMatchObject({ model: mode, resolution, duration: 8 });
      expect(generations[0].cost).toBe(credits);
    });

    it('sends the tier the published provider map names for Lite', async () => {
      const { buildCodeGenerationModelOperations } = await import('@/lib/generation-model-runtime');
      const operationalConfig = buildCodeGenerationModelOperations().find((entry) => entry.modelId === 'veo-3.1')!;
      expect(operationalConfig.providerModelMap).toEqual({ default: 'veo3_lite', veo3_lite: 'veo3_lite' });
      // The map production published before 2026-12-14 names all three tiers, with Fast as its
      // default: a Lite run reads its own key, never the default.
      const { calls } = await startVeo({
        operationalConfig: {
          ...operationalConfig,
          providerModelMap: { default: 'veo3_fast', veo3_lite: 'veo3_lite', veo3_fast: 'veo3_fast', veo3: 'veo3' },
        },
      });

      expect(calls[0].body).toMatchObject({ model: 'veo-3-1', input: { model: 'veo3_lite' } });
    });

    it('refuses a published provider map value that is not a Veo tier before holding anything', async () => {
      const { buildCodeGenerationModelOperations } = await import('@/lib/generation-model-runtime');
      const operationalConfig = buildCodeGenerationModelOperations().find((entry) => entry.modelId === 'veo-3.1')!;
      const client = createSupabaseMock();
      const { startVideoGeneration } = await import('@/lib/generation-services');

      await expect(startVideoGeneration({
        supabase: client.supabase,
        creditSupabase: client.supabase,
        userId: 'user-1',
        prompt: 'A calm ocean at sunrise.',
        model: 'veo-3.1',
        mode: 'veo3_lite',
        aspectRatio: '16:9',
        resolution: '720p',
        operationalConfig: {
          ...operationalConfig,
          providerModelMap: { ...operationalConfig.providerModelMap, veo3_lite: 'veo-3-1' },
        },
      })).rejects.toThrow(/Veo 3\.1/);
      expect(client.rpcCalls).toEqual([]);
      expect(vi.mocked(fetch)).not.toHaveBeenCalled();
    });
  });

  // A clip or a track goes by an @handle in the creators, as a picture does (owner, 2026-12-28).
  // No provider knows it, so the prompt sent names the file as the model reads it.
  describe('a reference clip or track that carries a handle', () => {
    type VideoStart = Parameters<typeof import('@/lib/generation-services')['startVideoGeneration']>[0];
    const DANCE = 'https://signed.example.com/uploads/user-1/dance.mp4';
    const STREET = 'https://signed.example.com/uploads/user-1/street.mp4';
    const SONG = 'https://signed.example.com/uploads/user-1/song.mp3';
    const clip = (label: string, file: string, handle?: string) => (
      { kind: 'video' as const, label, storagePath: `uploads/user-1/${file}`, sourceGenerationId: null, durationSeconds: 4, ...(handle ? { handle } : {}) }
    );
    const SONG_TRACK = { kind: 'audio' as const, label: 'Song', storagePath: 'uploads/user-1/song.mp3', sourceGenerationId: null, durationSeconds: 4, handle: '@song' };

    async function startRun(model: VideoStart['model'], settings: Partial<VideoStart>) {
      const { startVideoGeneration } = await import('@/lib/generation-services');
      const requests: Array<{ input: Record<string, unknown> }> = [];
      vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (typeof init?.body === 'string') requests.push(JSON.parse(init.body));
        return { ok: true, json: async () => ({ code: 200, data: { taskId: `task-named-clip-${requests.length}` } }) } as Response;
      });
      const client = createSupabaseMock();
      await startVideoGeneration({
        supabase: client.supabase,
        creditSupabase: client.supabase,
        userId: 'user-1',
        prompt: 'Make @dance 2D anime.',
        model,
        duration: 5,
        aspectRatio: '16:9',
        referenceMode: 'elements',
        referenceVideoUrls: [DANCE],
        referenceVideos: [clip('Dance', 'dance.mp4', '@dance')],
        ...settings,
      });
      return { input: requests[0]?.input, ...client };
    }

    it.each<[VideoStart['model'], string, string]>([
      ['happywan', '720P', 'Make Video1 2D anime.'],
      ['wan-3.0', '720P', 'Make Video1 2D anime.'],
      ['wan-3.0-prime', '720P', 'Make Video1 2D anime.'],
      ['seedance-2', '720p', 'Make Video 1 2D anime.'],
      ['seedance-2-fast', '720p', 'Make Video 1 2D anime.'],
      ['seedance-2-mini', '720p', 'Make Video 1 2D anime.'],
      ['seedance-2-5', '720p', 'Make Video 1 2D anime.'],
      ['seedance-2-6', '720p', 'Make Video 1 2D anime.'],
      ['seedance-2-6-flash', '720p', 'Make Video 1 2D anime.'],
      ['magi-2', '1080p', 'Make Video 1 2D anime.'],
      ['minimax-h3', '768P', 'Make Video 1 2D anime.'],
      ['wan-2.7', '1080p', 'Make video 1 2D anime.'],
      ['gemini-omni-video', '720p', 'Make the reference video 2D anime.'],
      ['gemini-omni-1.1-flash', '720p', 'Make the reference video 2D anime.'],
    ])('tells %s which file it is in the words that model reads', async (model, resolution, prompt) => {
      const { input, generations } = await startRun(model, { resolution, ...(model.startsWith('gemini') ? { duration: 4 } : {}) });
      expect(input.prompt).toBe(prompt);
      // The run keeps the words as they were typed, which a remix restores.
      expect(generations[0].prompt).toBe('Make @dance 2D anime.');
      expect(generations[0].workflow_settings).toMatchObject({ compiledPrompt: prompt });
    });

    it.each<[VideoStart['model'], string, string]>([
      ['happywan-prime', '720P', 'She sings to Audio1.'],
      ['happywan', '720P', 'She sings to Audio1.'],
      ['seedance-2-5', '720p', 'She sings to Audio 1.'],
      ['seedance-2-5-flash', '480p', 'She sings to Audio 1.'],
    ])('names a track for %s, with or without a clip', async (model, resolution, prompt) => {
      const { input } = await startRun(model, {
        resolution,
        prompt: 'She sings to @song.',
        referenceVideoUrls: [],
        referenceVideos: [],
        referenceAudioUrls: [SONG],
        referenceAudios: [SONG_TRACK],
      });
      expect(input.prompt).toBe(prompt);
    });

    it('counts the files as the model is sent them, and leaves the pictures their legend', async () => {
      const { input, inputMediaRows, generations } = await startRun('happywan', {
        resolution: '720P',
        prompt: '@lead dances like @dance on @street, to @song.',
        elements: [{ id: 'imageReferences-1', displayName: 'Lead', handle: '@lead', storagePath: 'uploads/user-1/lead.png', sourceGenerationId: null }],
        elementImageUrls: ['https://signed.example.com/uploads/user-1/lead.png'],
        referenceVideoUrls: ['https://signed.example.com/uploads/user-1/plain.mp4', STREET, DANCE],
        referenceVideos: [clip('Plain', 'plain.mp4'), clip('Street', 'street.mp4', '@street'), clip('Dance', 'dance.mp4', '@dance')],
        referenceAudioUrls: [SONG],
        referenceAudios: [SONG_TRACK],
      });
      expect(input.prompt).toContain('@lead = attached reference image 1 (Lead)');
      expect(input.prompt).toContain('@lead dances like Video3 on Video2, to Audio1.');
      // A remix hands each file back under the handle its words mention.
      expect(inputMediaRows.map((row) => [row.role, (row.metadata as Record<string, unknown>).handle ?? null])).toEqual([
        ['reference_image', '@lead'],
        ['reference_video', null],
        ['reference_video', '@street'],
        ['reference_video', '@dance'],
        ['reference_audio', '@song'],
      ]);
      // And from the settings, by the same places, where the copy of its files failed.
      expect(generations[0].workflow_settings).toMatchObject({
        referenceVideoHandles: [null, '@street', '@dance'],
        referenceAudioHandles: ['@song'],
      });
    });

    it('keeps no handles for a run whose files have none', async () => {
      const { generations } = await startRun('happywan', { resolution: '720P', prompt: 'Make it 2D anime.', referenceVideos: [clip('Dance', 'dance.mp4')] });
      expect(generations[0].workflow_settings).not.toHaveProperty('referenceVideoHandles');
      expect(generations[0].workflow_settings).not.toHaveProperty('referenceAudioHandles');
    });

    it('refuses a mention of a clip the run does not have, before anything is held', async () => {
      const { startVideoGeneration } = await import('@/lib/generation-services');
      const client = createSupabaseMock();
      await expect(startVideoGeneration({
        supabase: client.supabase,
        creditSupabase: client.supabase,
        userId: 'user-1',
        prompt: 'Make @walk 2D anime.',
        model: 'happywan',
        duration: 5,
        resolution: '720P',
        aspectRatio: '16:9',
        referenceMode: 'elements',
        referenceVideoUrls: [DANCE],
        referenceVideos: [clip('Dance', 'dance.mp4', '@dance')],
      })).rejects.toMatchObject({ message: 'Unknown element mention: @walk', status: 400 });
      expect(client.generations).toEqual([]);
    });
  });

  // The page and the app give every reference picture an @handle, and the unified start
  // hands the video start those pictures as `elements` with `elementImageUrls`, leaving
  // `imageUrls` empty. Four models read only `imageUrls`: the run described the picture
  // in its prompt, kept it as an input, and went to the provider without it (2026-10-04).
  describe('a reference picture that carries a handle', () => {
    type VideoStart = Parameters<typeof import('@/lib/generation-services')['startVideoGeneration']>[0];
    type ProviderRequest = Record<string, unknown> & { input?: Record<string, unknown> };

    const REFERENCE = 'https://signed.example.com/uploads/user-1/lead.png';
    const FIRST_FRAME = 'https://signed.example.com/uploads/user-1/first-frame.png';

    // The call the unified start makes for a run from the page.
    async function startPageRun(model: VideoStart['model'], settings: Partial<VideoStart>) {
      const { startVideoGeneration } = await import('@/lib/generation-services');
      const requests: ProviderRequest[] = [];
      vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
        if (typeof init?.body === 'string') requests.push(JSON.parse(init.body));
        return { ok: true, json: async () => ({ code: 200, data: { taskId: `task-named-reference-${requests.length}` } }) } as Response;
      });

      const client = createSupabaseMock();
      await startVideoGeneration({
        supabase: client.supabase,
        creditSupabase: client.supabase,
        userId: 'user-1',
        prompt: '@lead walks along the harbour at dusk.',
        model,
        aspectRatio: '16:9',
        referenceMode: 'elements',
        imageUrls: [],
        elements: [{
          id: 'imageReferences-1',
          displayName: 'Hero shot',
          handle: '@lead',
          storagePath: 'uploads/user-1/lead.png',
          sourceGenerationId: null,
        }],
        elementImageUrls: [REFERENCE],
        ...settings,
      });
      return { request: requests[0], ...client };
    }

    // Every model that takes reference pictures, and the request that carries one.
    const ROUTES: Array<{
      label: string;
      model: VideoStart['model'];
      settings: Partial<VideoStart>;
      request: ProviderRequest;
      /** How the sent prompt names the picture, where the legend is not how (Kling 4.0). */
      promptNames?: string;
    }> = [
      {
        label: 'Seedance 2',
        model: 'seedance-2',
        settings: { duration: 5, resolution: '720p' },
        request: { model: 'bytedance/seedance-2', input: { reference_image_urls: [REFERENCE] } },
      },
      {
        label: 'Seedance 2 Fast',
        model: 'seedance-2-fast',
        settings: { duration: 5, resolution: '720p' },
        request: { model: 'bytedance/seedance-2-fast', input: { reference_image_urls: [REFERENCE] } },
      },
      {
        label: 'Seedance 2 Mini',
        model: 'seedance-2-mini',
        settings: { duration: 5, resolution: '720p' },
        request: { model: 'bytedance/seedance-2-mini', input: { reference_image_urls: [REFERENCE] } },
      },
      {
        label: 'Seedance 2.5',
        model: 'seedance-2-5',
        settings: { duration: 5, resolution: '720p' },
        request: { model: 'bytedance/seedance-2-5', input: { reference_image_urls: [REFERENCE] } },
      },
      {
        label: 'Seedance 2.6',
        model: 'seedance-2-6',
        settings: { duration: 5, resolution: '720p' },
        request: { model: 'bytedance/seedance-2-6', input: { reference_image_urls: [REFERENCE], aspect_ratio: '16:9' } },
      },
      {
        label: 'Seedance 2.5 Flash',
        model: 'seedance-2-5-flash',
        settings: { duration: 5, resolution: '480p' },
        request: { model: 'bytedance/seedance-2-5-flash', input: { reference_image_urls: [REFERENCE], aspect_ratio: '16:9' } },
      },
      {
        label: 'Seedance 2.6 Flash',
        model: 'seedance-2-6-flash',
        settings: { duration: 5, resolution: '720p' },
        request: { model: 'bytedance/seedance-2-6-flash', input: { reference_image_urls: [REFERENCE], aspect_ratio: '16:9' } },
      },
      {
        label: 'MAGI-2',
        model: 'magi-2',
        settings: { duration: 5, resolution: '1080p' },
        request: { model: 'magi-2/reference-to-video', input: { reference_image_urls: [REFERENCE], aspect_ratio: '16:9' } },
      },
      {
        label: 'Wan 2.7',
        model: 'wan-2.7',
        settings: { duration: 5, resolution: '1080p' },
        request: { model: 'wan/2-7-r2v', input: { reference_image: [REFERENCE], aspect_ratio: '16:9' } },
      },
      {
        label: 'HappyHorse 1.1',
        model: 'happyhorse-1.1',
        settings: { duration: 5, resolution: '720p' },
        request: { model: 'happyhorse-1-1/reference-to-video', input: { reference_image: [REFERENCE], aspect_ratio: '16:9' } },
      },
      {
        label: 'Gemini Omni',
        model: 'gemini-omni-video',
        settings: { duration: 6, resolution: '720p' },
        request: { model: 'gemini-omni-video', input: { image_urls: [REFERENCE] } },
      },
      {
        label: 'Veo 3.1 Lite',
        model: 'veo-3.1',
        settings: { mode: 'veo3_lite', resolution: '720p' },
        request: { model: 'veo-3-1', input: { model: 'veo3_lite', generation_type: 'REFERENCE_2_VIDEO', image_urls: [REFERENCE] } },
      },
      {
        label: 'Grok Imagine Video',
        model: 'grok-imagine-video',
        settings: { mode: 'normal', duration: 6, resolution: '480p' },
        request: { model: 'grok-imagine/image-to-video', input: { image_urls: [REFERENCE] } },
      },
      {
        label: 'Kling O3',
        model: 'kling-o3',
        settings: { duration: 5, resolution: '720p' },
        request: { model: 'kling-3.0-omni/reference-to-video', input: { image_urls: [REFERENCE] } },
      },
      {
        label: 'MiniMax H3',
        model: 'minimax-h3',
        settings: { duration: 5, resolution: '768P' },
        request: { model: 'minimax-h3/reference-to-video', input: { reference_image_urls: [REFERENCE] } },
      },
      // The five added 2026-10-08 (docs/model-api-references/*): one id each, except PixVerse's
      // reference endpoint, where a named picture travels with its handle as ref_name.
      {
        label: 'Gemini Omni 1.1 Flash',
        model: 'gemini-omni-1.1-flash',
        settings: { duration: 4, resolution: '360p' },
        request: { model: 'google/gemini-omni-flash-1-1', input: { image_urls: [REFERENCE] } },
      },
      {
        label: 'Wan 3.0',
        model: 'wan-3.0',
        settings: { duration: 5, resolution: '480P' },
        request: { model: 'wan/3-0-video', input: { reference_image_urls: [REFERENCE], aspect_ratio: '16:9' } },
      },
      {
        label: 'Wan 3.0 Prime',
        model: 'wan-3.0-prime',
        settings: { duration: 5, resolution: '480P' },
        request: { model: 'wan/3-0-video-prime', input: { reference_image_urls: [REFERENCE], aspect_ratio: '16:9' } },
      },
      {
        label: 'Grok Imagine Video 1.5',
        model: 'grok-imagine-video-1.5',
        settings: { duration: 8, resolution: '480p' },
        request: { model: 'grok-imagine-video-1-5-preview', input: { image_urls: [REFERENCE] } },
      },
      {
        label: 'PixVerse V6',
        model: 'pixverse-v6',
        settings: { duration: 5, resolution: '360p' },
        request: {
          model: 'pixverse-v6/reference-to-video',
          input: { image_references: [{ image_url: REFERENCE, type: 'subject', ref_name: 'lead' }], aspect_ratio: '16:9' },
        },
      },
      // Added 2026-11-05 (docs/model-api-references/kling-4-0.md, vidu-q4.md). Kling 4.0 reads its
      // pictures by place and refuses an @ that names nothing it declares, so its prompt names
      // the picture @image_1 rather than carrying the legend.
      {
        label: 'Kling 4.0',
        model: 'kling-4.0',
        settings: { duration: 5, resolution: '720p' },
        request: { model: 'kling-4.0/reference-to-video', input: { image_urls: [REFERENCE], aspect_ratio: '16:9' } },
        promptNames: '@image_1 walks along the harbour at dusk.',
      },
      {
        label: 'Vidu Q4',
        model: 'vidu-q4',
        settings: { duration: 5, resolution: '540p' },
        request: { model: 'vidu-q4/reference-to-video', input: { reference_image_urls: [REFERENCE], aspect_ratio: '16:9' } },
      },
      // Added 2026-11-14 (docs/model-api-references/kling-4-0-flash.md, gemini-omni-1-2-flash.md).
      {
        label: 'Kling 4.0 Flash',
        model: 'kling-4.0-flash',
        settings: { duration: 5, resolution: '720p' },
        request: { model: 'kling-4.0/flash-reference-to-video', input: { image_urls: [REFERENCE], aspect_ratio: '16:9' } },
        promptNames: '@image_1 walks along the harbour at dusk.',
      },
      {
        label: 'Gemini Omni 1.2 Flash',
        model: 'gemini-omni-1.2-flash',
        settings: { duration: 6, resolution: '720p' },
        request: { model: 'google/gemini-omni-flash-1-2', input: { image_urls: [REFERENCE] } },
      },
      // Added 2026-12-12 (docs/model-api-references/happywan.md): Wan 3.0's legend and fields.
      {
        label: 'HappyWan',
        model: 'happywan',
        settings: { duration: 5, resolution: '480P' },
        request: { model: 'happywan/video', input: { reference_image_urls: [REFERENCE], aspect_ratio: '16:9' } },
      },
      {
        label: 'HappyWan Prime',
        model: 'happywan-prime',
        settings: { duration: 5, resolution: '480P' },
        request: { model: 'happywan/video-prime', input: { reference_image_urls: [REFERENCE], aspect_ratio: '16:9' } },
      },
      // Added 2026-12-19 (docs/model-api-references/pixverse-v7.md, muse-video-2-0.md). V7's
      // reference items carry no type; Muse reads its pictures by place, so its prompt names the
      // picture @Image1 rather than carrying the legend.
      {
        label: 'PixVerse V7',
        model: 'pixverse-v7',
        settings: { duration: 5, resolution: '480p' },
        request: {
          model: 'pixverse-v7/reference-to-video',
          input: { image_references: [{ image_url: REFERENCE, ref_name: 'lead' }], aspect_ratio: '16:9' },
        },
      },
      {
        label: 'Muse Video 2.0',
        model: 'muse-video-2.0',
        settings: { duration: 10, resolution: '720p' },
        request: { model: 'muse/video-2-0', input: { reference_images: [REFERENCE], ratio: '16:9' } },
        promptNames: '@Image1 walks along the harbour at dusk.',
      },
      // Added 2026-12-26 (docs/model-api-references/kling-4-5-preview.md): Kling 4.0's names.
      {
        label: 'Kling 4.5 Preview',
        model: 'kling-4.5-preview',
        settings: { duration: 5, resolution: '480p' },
        request: { model: 'kling-4.5-preview/reference-to-video', input: { image_urls: [REFERENCE], aspect_ratio: '16:9' } },
        promptNames: '@image_1 walks along the harbour at dusk.',
      },
    ];

    it.each(ROUTES)('reaches $label, whose prompt says it is attached', async ({ model, settings, request: expected, promptNames }) => {
      const { request, generations, inputMediaRows } = await startPageRun(model, settings);

      expect(request).toMatchObject(expected);
      // The prompt, the kept input and the stored recipe all describe that picture.
      expect(String(request.input?.prompt ?? request.prompt)).toContain(promptNames ?? '@lead = attached reference image 1');
      expect(inputMediaRows).toEqual([
        expect.objectContaining({ role: 'reference_image', metadata: expect.objectContaining({ handle: '@lead' }) }),
      ]);
      // 'elements' is the word a remix and a bundle's description read for named references.
      expect(generations[0].workflow_settings).toMatchObject({
        referenceMode: 'elements',
        elements: [expect.objectContaining({ handle: '@lead' })],
      });
    });

    it('has a route for every model that takes reference pictures', async () => {
      const { VIDEO_MODELS, getVideoElementSupport } = await import('@/lib/models');
      const { isRetiredGenerationModel } = await import('@/lib/generation-model-catalog');
      // A retired model starts nothing (Seedance 1.5 Pro since 2026-10-29).
      const taking = (Object.keys(VIDEO_MODELS) as Array<VideoStart['model']>).filter((model) => {
        if (isRetiredGenerationModel(model)) return false;
        const modes = VIDEO_MODELS[model].modeOptions.map((option) => option.value);
        return (modes.length > 0 ? modes : [undefined])
          .some((mode) => getVideoElementSupport(model, { mode }).enabled);
      });

      expect([...new Set(ROUTES.map((route) => route.model))].sort()).toEqual([...taking].sort());
      for (const route of ROUTES) {
        expect(getVideoElementSupport(route.model, { mode: route.settings.mode }).enabled, route.label).toBe(true);
      }
    });

    // Saying what the frame is, as the older route does, lets this harness keep it.
    const OPENING_SHOT = {
      kind: 'image' as const,
      label: 'Opening shot',
      storagePath: 'uploads/user-1/first-frame.png',
      sourceGenerationId: null,
    };

    it('reaches Wan 2.7 beside a first frame, and the run keeps both', async () => {
      const { request, generations, inputMediaRows } = await startPageRun('wan-2.7', {
        duration: 5,
        resolution: '1080p',
        startImageUrl: FIRST_FRAME,
        startFrame: OPENING_SHOT,
      });

      expect(request).toMatchObject({
        model: 'wan/2-7-r2v',
        input: { reference_image: [REFERENCE], first_frame: FIRST_FRAME },
      });
      // A remix restores the frame from its row: the page's start sends no descriptor.
      expect(inputMediaRows.map((row) => [row.role, row.label])).toEqual([
        ['reference_image', 'Hero shot'],
        ['start_frame', 'Opening shot'],
      ]);
      expect(generations[0].workflow_settings).toMatchObject({ referenceMode: 'elements' });
    });

    it('keeps the first frame Wan 2.7 is sent beside a picture with no handle', async () => {
      const { request, inputMediaRows } = await startPageRun('wan-2.7', {
        duration: 5,
        resolution: '1080p',
        prompt: 'The harbour at dusk, slow push in.',
        imageUrls: [REFERENCE],
        elements: [],
        elementImageUrls: [],
        startImageUrl: FIRST_FRAME,
        startFrame: OPENING_SHOT,
      });

      expect(request).toMatchObject({
        model: 'wan/2-7-r2v',
        input: { reference_image: [REFERENCE], first_frame: FIRST_FRAME },
      });
      expect(inputMediaRows.map((row) => row.role)).toContain('start_frame');
    });

    // 'elements' is kept for named pictures on their own. Every other run with a reference
    // stored 'references' before named pictures were counted, and still does.
    it.each<[string, Partial<VideoStart>]>([
      ['a clip beside the picture', { referenceVideoUrls: ['https://signed.example.com/uploads/user-1/dance.mp4'] }],
      ['a track beside the picture', { referenceAudioUrls: ['https://signed.example.com/uploads/user-1/beat.mp3'] }],
      ['one list of pictures with their handles, as the canvas sends them', {
        elements: [],
        elementImageUrls: [],
        references: [{
          url: REFERENCE,
          handle: '@lead',
          displayName: 'Hero shot',
          storagePath: 'uploads/user-1/lead.png',
          sourceGenerationId: null,
        }],
      }],
    ])('stores what it stored before for %s', async (_label, settings) => {
      const { generations } = await startPageRun('seedance-2', { duration: 5, resolution: '720p', ...settings });

      expect(generations[0].workflow_settings).toMatchObject({ referenceMode: 'references' });
    });

    const pictures = (count: number): Partial<VideoStart> => ({
      elements: Array.from({ length: count }, (_unused, index) => ({
        id: `imageReferences-${index + 1}`,
        displayName: `Picture ${index + 1}`,
        handle: index === 0 ? '@lead' : `@extra${index}`,
        storagePath: `uploads/user-1/picture-${index + 1}.png`,
        sourceGenerationId: null,
      })),
      elementImageUrls: Array.from({ length: count }, (_unused, index) => (
        `https://signed.example.com/uploads/user-1/picture-${index + 1}.png`
      )),
    });
    const clips = (count: number) => Array.from({ length: count }, (_unused, index) => (
      `https://signed.example.com/uploads/user-1/clip-${index + 1}.mp4`
    ));

    // The quote refuses each of these first. The start is the last check before credits
    // are held, and while named pictures went uncounted it let every one of them through.
    const REFUSALS: Array<{
      label: string;
      model: VideoStart['model'];
      settings: Partial<VideoStart>;
      message: string;
    }> = [
      {
        label: 'more pictures than Seedance 1.5 Pro takes',
        model: 'seedance-1.5-pro',
        settings: { duration: 4, resolution: '720p', ...pictures(3) },
        message: 'This video mode supports up to 2 image references.',
      },
      {
        label: 'a picture on Veo 3.1 Quality, a tier Kie retired',
        model: 'veo-3.1',
        settings: { mode: 'veo3', resolution: '720p' },
        message: 'Veo 3.1 Fast and Quality are no longer available. Choose Lite.',
      },
      {
        label: 'a picture beside a start frame on HappyHorse 1.1, which takes one or the other',
        model: 'happyhorse-1.1',
        settings: { duration: 5, resolution: '720p', startImageUrl: FIRST_FRAME },
        message: 'Image references cannot be combined with start or end frames in the same run.',
      },
      {
        label: 'a sixth reference on Wan 2.7',
        model: 'wan-2.7',
        settings: {
          duration: 5,
          resolution: '1080p',
          ...pictures(3),
          referenceVideoUrls: clips(2),
          referenceAudioUrls: ['https://signed.example.com/uploads/user-1/voice.mp3'],
        },
        message: 'Wan 2.7 supports up to 5 reusable image, video, and audio references in total.',
      },
      {
        label: 'an eighth slot on Gemini Omni',
        model: 'gemini-omni-video',
        settings: { duration: 6, resolution: '720p', ...pictures(6), referenceVideoUrls: clips(1) },
        message: 'Gemini Omni supports seven reference slots; a video uses two slots.',
      },
      {
        label: 'a character past the seventh slot on Gemini Omni',
        model: 'gemini-omni-video',
        settings: {
          duration: 6,
          resolution: '720p',
          ...pictures(5),
          referenceVideoUrls: clips(1),
          characterIds: ['character-prepared-1'],
        },
        message: 'Gemini Omni supports seven reference slots; videos use two and characters use one.',
      },
      {
        label: 'more than ten seconds on Wan 2.7',
        model: 'wan-2.7',
        settings: { duration: 15, resolution: '1080p' },
        message: 'Wan 2.7 reference-to-video runs may be at most 10 seconds.',
      },
    ];

    it.each(REFUSALS)('refuses $label', async ({ model, settings, message }) => {
      await expect(startPageRun(model, settings)).rejects.toThrow(message);
      expect(vi.mocked(fetch)).not.toHaveBeenCalled();
    });
  });

  it('queues processing audio outputs without downloading media in the status poll', async () => {
    const { syncGenerationStatuses } = await import('@/lib/generation-status-sync');
    const statusSignal = AbortSignal.abort();
    const mediaSignal = AbortSignal.abort();
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout')
      .mockReturnValueOnce(statusSignal)
      .mockReturnValueOnce(mediaSignal);
    let statusInit: RequestInit | undefined;
    let mediaInit: RequestInit | undefined;
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockImplementationOnce(async (_input: RequestInfo | URL, init?: RequestInit) => {
        statusInit = init;
        return {
          ok: true,
          json: async () => ({
            code: 200,
            data: {
              state: 'success',
              createTime: '2026-04-15T10:00:00.000Z',
              completeTime: '2026-04-15T10:00:12.000Z',
              resultJson: JSON.stringify({ resultUrls: ['https://cdn.example.com/audio.mp3'] }),
            },
          }),
        } as Response;
      })
      .mockImplementationOnce(async (_input: RequestInfo | URL, init?: RequestInit) => {
        mediaInit = init;
        return new Response(new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0x00]), {
          status: 200,
          headers: { 'content-type': 'audio/mpeg' },
        });
      });

    const { supabase, generations, uploads, rpcCalls } = createSupabaseMock([{
      id: 'gen-audio-1',
      user_id: 'user-1',
      prediction_id: 'task-audio-1',
      status: 'processing',
      output_url: null,
      model: 'elevenlabs/text-to-speech-turbo-2-5',
      category: 'audio',
      workflow_settings: { model: 'text-to-speech-turbo-2-5' },
      created_at: '2026-04-15T10:00:00.000Z',
    }]);

    await syncGenerationStatuses({
      supabase,
      creditSupabase: supabase,
      generationIds: ['gen-audio-1'],
    });

    expect(generations[0].status).toBe('processing');
    expect(generations[0].output_url).toBeNull();
    expect(timeoutSpy).toHaveBeenNthCalledWith(1, 10_000);
    expect(statusInit?.signal).toBe(statusSignal);
    expect(mediaInit).toBeUndefined();
    expect(uploads).toEqual([]);
    expect(rpcCalls).toContainEqual({
      fn: 'enqueue_generation_output_import_job',
      args: expect.objectContaining({
        p_generation_id: 'gen-audio-1',
        p_output_urls: ['https://cdn.example.com/audio.mp3'],
        p_provider_completed_at: '2026-04-15T10:00:12.000Z',
      }),
    });
  });

  it('bounds provider status polling calls with a timeout signal', async () => {
    const { syncGenerationStatuses } = await import('@/lib/generation-status-sync');
    const timeoutSignal = AbortSignal.abort();
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeoutSignal);
    let providerInit: RequestInit | undefined;
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerInit = init;
      return {
        ok: true,
        json: async () => ({
          code: 200,
          data: {
            state: 'waiting',
            createTime: '2026-04-15T10:00:00.000Z',
          },
        }),
      } as Response;
    });

    const { supabase } = createSupabaseMock([{
      id: 'gen-status-timeout-1',
      user_id: 'user-1',
      prediction_id: 'task-status-timeout-1',
      status: 'processing',
      output_url: null,
      model: 'elevenlabs/sound-effect-v2',
      category: 'audio',
      workflow_settings: { model: 'sound-effect-v2' },
      created_at: '2026-04-15T10:00:00.000Z',
    }]);

    await syncGenerationStatuses({
      supabase,
      creditSupabase: supabase,
      generationIds: ['gen-status-timeout-1'],
    });

    expect(timeoutSpy).toHaveBeenCalledWith(10_000);
    expect(providerInit?.signal).toBe(timeoutSignal);
  });

  it('settles failed async generations with one atomic backend RPC', async () => {
    const { syncGenerationStatuses } = await import('@/lib/generation-status-sync');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        code: 200,
        data: {
          state: 'fail',
          completeTime: '2026-04-15T10:01:00.000Z',
          failMsg: 'provider failure',
        },
      }),
    } as Response);

    const { supabase: generationsClient, generations, rpcCalls } = createSupabaseMock([{
      id: 'gen-audio-2',
      user_id: 'user-1',
      prediction_id: 'task-audio-2',
      status: 'processing',
      output_url: null,
      model: 'elevenlabs/sound-effect-v2',
      category: 'audio',
      workflow_settings: { model: 'sound-effect-v2' },
      created_at: '2026-04-15T10:00:00.000Z',
    }]);
    // A settled failure is announced from here, so the client answers the
    // notification tables too.
    const notifications = createMobileNotificationHistory();
    const supabase = withMobileNotificationHistory(generationsClient, notifications);

    await syncGenerationStatuses({
      supabase,
      creditSupabase: supabase,
      generationIds: ['gen-audio-2'],
    });

    expect(generations[0].status).toBe('failed');
    expect(generations[0].completed_at).toBe('2026-04-15T10:01:00.000Z');
    expect(notifications.started).toEqual(['generation:gen-audio-2:failed']);
    expect(rpcCalls).toContainEqual({
      fn: 'settle_generation_failed',
      args: {
        p_prediction_id: 'task-audio-2',
        p_completed_at: '2026-04-15T10:01:00.000Z',
        p_error_message: 'provider failure',
      },
    });
    expect(rpcCalls.some((call) => call.fn === 'refund_generation')).toBe(false);
  });

  it('syncs one generation by provider task id for webhook completion jobs', async () => {
    const { syncGenerationStatusByPredictionId } = await import('@/lib/generation-status-sync');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        code: 200,
        data: {
          state: 'fail',
          completeTime: '2026-04-15T10:02:00.000Z',
          failMsg: 'provider failure',
        },
      }),
    } as Response);

    const { supabase: generationsClient, generations, rpcCalls } = createSupabaseMock([{
      id: 'gen-audio-3',
      user_id: 'user-1',
      prediction_id: 'task-audio-3',
      status: 'processing',
      output_url: null,
      model: 'elevenlabs/sound-effect-v2',
      category: 'audio',
      workflow_settings: { model: 'sound-effect-v2' },
      created_at: '2026-04-15T10:00:00.000Z',
    }]);
    const notifications = createMobileNotificationHistory();
    const supabase = withMobileNotificationHistory(generationsClient, notifications);

    await expect(syncGenerationStatusByPredictionId({
      supabase,
      creditSupabase: supabase,
      predictionId: 'task-audio-3',
    })).resolves.toMatchObject({
      found: true,
      status: 'failed',
      generation: {
        id: 'gen-audio-3',
        prediction_id: 'task-audio-3',
        status: 'failed',
      },
    });

    expect(generations[0].status).toBe('failed');
    expect(generations[0].completed_at).toBe('2026-04-15T10:02:00.000Z');
    expect(notifications.started).toEqual(['generation:gen-audio-3:failed']);
    expect(rpcCalls).toContainEqual({
      fn: 'settle_generation_failed',
      args: {
        p_prediction_id: 'task-audio-3',
        p_completed_at: '2026-04-15T10:02:00.000Z',
        p_error_message: 'provider failure',
      },
    });
    expect(rpcCalls.some((call) => call.fn === 'refund_generation')).toBe(false);
  });

  // docs/model-api-references/suno-sounds.md: a callback with no `state`, sent up to three times, and the
  // clips in `response.data[]` in place of `resultUrls`.
  describe('a Suno sound, whose answers have a shape of their own', () => {
    const TASK = 'task-suno-1';
    const callback = (callbackType: string, code = 200) => ({ code, msg: 'msg', data: { callbackType, task_id: TASK, data: [{ id: 'a', audio_url: '', stream_audio_url: 'https://cdn.example.com/stream' }] } });
    const clip = (name: string) => ({ id: name, audio_url: `https://cdn.example.com/${name}.mp3`, stream_audio_url: 'https://cdn.example.com/stream', image_url: 'https://cdn.example.com/cover.jpeg', duration: 6.2 });

    async function sync(task: Record<string, unknown>, providerPayload: Record<string, unknown>) {
      const { syncGenerationStatusByPredictionId } = await import('@/lib/generation-status-sync');
      vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({ code: 200, data: { taskId: TASK, ...task } }) } as Response);
      const { supabase: generationsClient, generations, rpcCalls } = createSupabaseMock([{
        id: 'gen-suno-1', user_id: 'user-1', prediction_id: TASK, status: 'processing', output_url: null, model: 'ai-music-api/sounds', category: 'audio',
        workflow_settings: { model: 'suno-sounds', loop: false }, created_at: '2026-04-15T10:00:00.000Z',
      }]);
      const supabase = withMobileNotificationHistory(generationsClient, createMobileNotificationHistory());
      const result = await syncGenerationStatusByPredictionId({ supabase, creditSupabase: supabase, predictionId: TASK, providerPayload });
      return { result, generations, imported: rpcCalls.filter(({ fn }) => fn === 'enqueue_generation_output_import_job').map(({ args }) => args.p_output_urls) };
    }

    it('goes on waiting at a callback sent before it is finished', async () => {
      const { result, imported } = await sync({ state: 'generating' }, callback('text'));
      expect(result.status).toBe('processing');
      expect(imported).toEqual([]);
    });

    it.each([
      ['the answer’s own clips', { response: { data: [clip('one'), clip('two')] } }],
      ['the same as text', { resultJson: JSON.stringify({ data: [clip('one'), clip('two')] }) }],
      ['the first clip that has a file', { response: { data: [{ ...clip('late'), audio_url: '' }, clip('one')] } }],
    ])('keeps the first sound of %s', async (_label, answer) => {
      const { result, imported } = await sync({ state: 'success', ...answer }, callback('complete'));
      expect(result.status).toBe('succeeded');
      expect(imported).toEqual([['https://cdn.example.com/one.mp3']]);
    });

    it('is failed and paid back when the task says it failed', async () => {
      const { result, generations } = await sync({ state: 'fail', failMsg: 'Internal error' }, callback('complete', 501));
      expect(result.status).toBe('failed');
      expect(generations[0].status).toBe('failed');
    });
  });

  it('applies terminal webhook failure payloads without polling provider status', async () => {
    const { syncGenerationStatusByPredictionId } = await import('@/lib/generation-status-sync');
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockRejectedValue(new Error('provider status should not be polled'));

    const { supabase: generationsClient, generations, rpcCalls } = createSupabaseMock([{
      id: 'gen-webhook-fail-1',
      user_id: 'user-1',
      prediction_id: 'task-webhook-fail-1',
      status: 'processing',
      output_url: null,
      model: 'elevenlabs/sound-effect-v2',
      category: 'audio',
      workflow_settings: { model: 'sound-effect-v2' },
      created_at: '2026-04-15T10:00:00.000Z',
    }]);
    const notifications = createMobileNotificationHistory();
    const supabase = withMobileNotificationHistory(generationsClient, notifications);

    await expect(syncGenerationStatusByPredictionId({
      supabase,
      creditSupabase: supabase,
      predictionId: 'task-webhook-fail-1',
      providerPayload: {
        data: {
          taskId: 'task-webhook-fail-1',
          state: 'fail',
          completeTime: '2026-04-15T10:03:00.000Z',
          failMsg: 'provider rejected the request',
        },
      },
    })).resolves.toMatchObject({
      found: true,
      status: 'failed',
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(generations[0].status).toBe('failed');
    expect(generations[0].completed_at).toBe('2026-04-15T10:03:00.000Z');
    expect(notifications.started).toEqual(['generation:gen-webhook-fail-1:failed']);
    expect(rpcCalls).toContainEqual({
      fn: 'settle_generation_failed',
      args: {
        p_prediction_id: 'task-webhook-fail-1',
        p_completed_at: '2026-04-15T10:03:00.000Z',
        p_error_message: 'provider rejected the request',
      },
    });
    expect(rpcCalls.some((call) => call.fn === 'refund_generation')).toBe(false);
  });

  // A Veo task is known only to the Kie API that created it. The sync behind webhooks,
  // template and workflow runs and the completion cron asks each row's own: a jobs-API
  // start marks its recipe `providerApi: 'jobs'`, and a row without the marker was
  // started on the legacy /api/v1/veo/generate before the move.
  describe('Veo 3.1 status sync on either Kie API', () => {
    const TASK_ID = 'task-veo-sync-1';
    const LEGACY_STATUS_URL = `https://api.kie.ai/api/v1/veo/record-info?taskId=${TASK_ID}`;
    const JOBS_STATUS_URL = `https://api.kie.ai/api/v1/jobs/recordInfo?taskId=${TASK_ID}`;
    const LEGACY_SUCCESS = {
      taskId: TASK_ID,
      successFlag: 1,
      completeTime: '2026-04-15T10:02:00.000Z',
      response: { resultUrls: ['https://tempfile.example.com/legacy.mp4'] },
    };
    // generate-veo-3-video.md: "For 1080p and 4k, the video URL is in
    // resultJson.data.result_urls (the 720p version is in data.origin_urls)".
    const JOBS_SUCCESS = {
      taskId: TASK_ID,
      state: 'success',
      completeTime: '2026-04-15T10:02:00.000Z',
      resultJson: JSON.stringify({
        data: {
          origin_urls: ['https://tempfile.example.com/jobs-720p.mp4'],
          result_urls: ['https://tempfile.example.com/jobs-1080p.mp4'],
        },
      }),
    };
    const JOBS_FAILURE = {
      taskId: TASK_ID,
      state: 'fail',
      completeTime: '2026-04-15T10:02:00.000Z',
      failMsg: 'provider failure',
      resultJson: '',
    };

    function veoRow(workflowSettings: Record<string, unknown> | null, overrides: Partial<GenerationRow> = {}): GenerationRow {
      return {
        id: 'gen-veo-sync-1',
        user_id: 'user-1',
        prediction_id: TASK_ID,
        status: 'processing',
        output_url: null,
        model: 'veo-3.1',
        category: 'video',
        workflow_settings: workflowSettings,
        created_at: '2026-04-15T10:00:00.000Z',
        completed_at: null,
        ...overrides,
      };
    }

    function answerStatusChecksWith(task: Record<string, unknown>) {
      const urls: string[] = [];
      vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
        urls.push(String(input));
        return { ok: true, json: async () => ({ code: 200, msg: 'success', data: task }) } as Response;
      });
      return urls;
    }

    function importedOutputs(rpcCalls: Array<{ fn: string; args: Record<string, unknown> }>) {
      return rpcCalls
        .filter((call) => call.fn === 'enqueue_generation_output_import_job')
        .map((call) => call.args.p_output_urls);
    }

    function createClient(row: GenerationRow) {
      const { supabase: generationsClient, generations, rpcCalls } = createSupabaseMock([row]);
      const notifications = createMobileNotificationHistory();
      return {
        supabase: withMobileNotificationHistory(generationsClient, notifications),
        generations,
        rpcCalls,
        notifications,
      };
    }

    it.each([
      ['a recipe with no marker', veoRow({ model: 'veo-3.1', mode: 'veo3_fast' })],
      ['an early row that kept the provider id as its model', veoRow(null, { model: 'veo3_fast' })],
      ['a template step, whose recipe is empty', veoRow({})],
      ['a marker it does not know', veoRow({ model: 'veo-3.1', providerApi: 'veo' })],
    ])('polls %s on the legacy record-info endpoint', async (_label, row) => {
      const { syncGenerationStatuses } = await import('@/lib/generation-status-sync');
      const urls = answerStatusChecksWith(LEGACY_SUCCESS);
      const { supabase, rpcCalls } = createClient(row);

      await syncGenerationStatuses({ supabase, creditSupabase: supabase, generationIds: ['gen-veo-sync-1'] });

      expect(urls).toEqual([LEGACY_STATUS_URL]);
      expect(importedOutputs(rpcCalls)).toEqual([['https://tempfile.example.com/legacy.mp4']]);
    });

    it.each([
      ['a creation', veoRow({ model: 'veo-3.1', mode: 'veo3_lite', providerApi: 'jobs' })],
      ['a template step', veoRow({ providerApi: 'jobs' })],
    ])('polls %s started on the jobs API at jobs/recordInfo and imports its rendered file', async (_label, row) => {
      const { syncGenerationStatuses } = await import('@/lib/generation-status-sync');
      const urls = answerStatusChecksWith(JOBS_SUCCESS);
      const { supabase, rpcCalls } = createClient(row);

      await syncGenerationStatuses({ supabase, creditSupabase: supabase, generationIds: ['gen-veo-sync-1'] });

      expect(urls).toEqual([JOBS_STATUS_URL]);
      expect(importedOutputs(rpcCalls)).toEqual([['https://tempfile.example.com/jobs-1080p.mp4']]);
    });

    it('settles a jobs-API failure a poll finds with the reason on the task', async () => {
      const { syncGenerationStatuses } = await import('@/lib/generation-status-sync');
      const urls = answerStatusChecksWith(JOBS_FAILURE);
      const { supabase, rpcCalls, generations, notifications } = createClient(veoRow({ model: 'veo-3.1', providerApi: 'jobs' }));

      await syncGenerationStatuses({ supabase, creditSupabase: supabase, generationIds: ['gen-veo-sync-1'] });

      expect(urls).toEqual([JOBS_STATUS_URL]);
      expect(generations[0].status).toBe('failed');
      expect(notifications.started).toEqual(['generation:gen-veo-sync-1:failed']);
      expect(rpcCalls).toContainEqual({
        fn: 'settle_generation_failed',
        args: {
          p_prediction_id: TASK_ID,
          p_completed_at: '2026-04-15T10:02:00.000Z',
          p_error_message: 'provider failure',
        },
      });
    });

    it('keeps polling a jobs-API task that is still rendering', async () => {
      const { syncGenerationStatuses } = await import('@/lib/generation-status-sync');
      const urls = answerStatusChecksWith({ taskId: TASK_ID, state: 'generating' });
      const { supabase, rpcCalls, generations } = createClient(veoRow({ model: 'veo-3.1', providerApi: 'jobs' }));

      await syncGenerationStatuses({ supabase, creditSupabase: supabase, generationIds: ['gen-veo-sync-1'] });

      expect(urls).toEqual([JOBS_STATUS_URL]);
      expect(generations[0].status).toBe('processing');
      expect(importedOutputs(rpcCalls)).toEqual([]);
    });

    it('keeps polling a jobs-API task whose 1080p or 4k render is still pending, rather than settling its 720p original', async () => {
      // The live 1080p record carries `high_resolution_pending` beside its lists. A record
      // that says success while the render is pending holds only the 720p original.
      const { syncGenerationStatuses } = await import('@/lib/generation-status-sync');
      const urls = answerStatusChecksWith({
        taskId: TASK_ID,
        state: 'success',
        completeTime: '2026-04-15T10:02:00.000Z',
        resultJson: JSON.stringify({
          data: { origin_urls: ['https://tempfile.example.com/jobs-720p.mp4'], result_urls: [], high_resolution_pending: true, resolution: '4k' },
        }),
      });
      const { supabase, rpcCalls, generations } = createClient(veoRow({ model: 'veo-3.1', resolution: '4k', providerApi: 'jobs' }));

      await syncGenerationStatuses({ supabase, creditSupabase: supabase, generationIds: ['gen-veo-sync-1'] });

      expect(urls).toEqual([JOBS_STATUS_URL]);
      expect(generations[0].status).toBe('processing');
      expect(importedOutputs(rpcCalls)).toEqual([]);
    });

    it('imports a jobs-API result in a shape only the shared result reader knows', async () => {
      // The Veo reader looks for Kie's documented lists; the shared reader also knows a
      // singular `resultUrl`. Its answer must not be lost for a Veo row.
      const { syncGenerationStatuses } = await import('@/lib/generation-status-sync');
      const urls = answerStatusChecksWith({
        taskId: TASK_ID,
        state: 'success',
        completeTime: '2026-04-15T10:02:00.000Z',
        resultJson: JSON.stringify({ resultUrl: 'https://tempfile.example.com/jobs-singular.mp4' }),
      });
      const { supabase, rpcCalls } = createClient(veoRow({ model: 'veo-3.1', providerApi: 'jobs' }));

      await syncGenerationStatuses({ supabase, creditSupabase: supabase, generationIds: ['gen-veo-sync-1'] });

      expect(urls).toEqual([JOBS_STATUS_URL]);
      expect(importedOutputs(rpcCalls)).toEqual([['https://tempfile.example.com/jobs-singular.mp4']]);
    });

    it('imports a jobs-API task from a market-shaped callback without polling', async () => {
      const { syncGenerationStatusByPredictionId } = await import('@/lib/generation-status-sync');
      vi.mocked(fetch).mockRejectedValue(new Error('provider status should not be polled'));
      const { supabase, rpcCalls } = createClient(veoRow({ model: 'veo-3.1', providerApi: 'jobs' }));

      await expect(syncGenerationStatusByPredictionId({
        supabase,
        creditSupabase: supabase,
        predictionId: TASK_ID,
        providerPayload: { code: 200, msg: 'success', data: JOBS_SUCCESS },
      })).resolves.toMatchObject({ found: true, status: 'succeeded' });

      expect(vi.mocked(fetch)).not.toHaveBeenCalled();
      expect(importedOutputs(rpcCalls)).toEqual([['https://tempfile.example.com/jobs-1080p.mp4']]);
    });

    it('settles a jobs-API failure from a market-shaped callback without polling', async () => {
      const { syncGenerationStatusByPredictionId } = await import('@/lib/generation-status-sync');
      vi.mocked(fetch).mockRejectedValue(new Error('provider status should not be polled'));
      const { supabase, rpcCalls } = createClient(veoRow({ model: 'veo-3.1', providerApi: 'jobs' }));

      await expect(syncGenerationStatusByPredictionId({
        supabase,
        creditSupabase: supabase,
        predictionId: TASK_ID,
        providerPayload: { code: 501, msg: 'failed', data: JOBS_FAILURE },
      })).resolves.toMatchObject({ found: true, status: 'failed' });

      expect(vi.mocked(fetch)).not.toHaveBeenCalled();
      expect(rpcCalls).toContainEqual(expect.objectContaining({
        fn: 'settle_generation_failed',
        args: expect.objectContaining({ p_prediction_id: TASK_ID, p_error_message: 'provider failure' }),
      }));
    });

    // veo3-api/generate-veo-3-video-callbacks.md documents the jobs-API Veo callback
    // in Veo's own words (`info.resultUrls`, a bare `{ taskId }` on failure), with no
    // market `state`. Such a callback says the task finished; the task's own record
    // says how, so it is read where the task lives.
    it('answers a Veo-shaped success callback for a jobs-API task from jobs/recordInfo', async () => {
      const { syncGenerationStatusByPredictionId } = await import('@/lib/generation-status-sync');
      const urls = answerStatusChecksWith(JOBS_SUCCESS);
      const { supabase, rpcCalls } = createClient(veoRow({ model: 'veo-3.1', providerApi: 'jobs' }));

      await expect(syncGenerationStatusByPredictionId({
        supabase,
        creditSupabase: supabase,
        predictionId: TASK_ID,
        providerPayload: {
          code: 200,
          msg: 'Video generated successfully.',
          data: {
            taskId: TASK_ID,
            promptJson: '{"model":"veo3_lite","prompt":"cat"}',
            info: { resultUrls: ['https://tempfile.example.com/callback.mp4'], resolution: '1080p' },
            creditsConsumed: 30,
          },
        },
      })).resolves.toMatchObject({ found: true, status: 'succeeded' });

      expect(urls).toEqual([JOBS_STATUS_URL]);
      expect(importedOutputs(rpcCalls)).toEqual([['https://tempfile.example.com/jobs-1080p.mp4']]);
    });

    it('answers a Veo-shaped failure callback for a jobs-API task from jobs/recordInfo', async () => {
      const { syncGenerationStatusByPredictionId } = await import('@/lib/generation-status-sync');
      const urls = answerStatusChecksWith(JOBS_FAILURE);
      const { supabase, rpcCalls } = createClient(veoRow({ model: 'veo-3.1', providerApi: 'jobs' }));

      await expect(syncGenerationStatusByPredictionId({
        supabase,
        creditSupabase: supabase,
        predictionId: TASK_ID,
        providerPayload: {
          code: 400,
          msg: 'Your prompt was flagged by Website as violating content policies.',
          data: { taskId: TASK_ID },
        },
      })).resolves.toMatchObject({ found: true, status: 'failed' });

      expect(urls).toEqual([JOBS_STATUS_URL]);
      expect(rpcCalls).toContainEqual(expect.objectContaining({
        fn: 'settle_generation_failed',
        args: expect.objectContaining({ p_prediction_id: TASK_ID, p_error_message: 'provider failure' }),
      }));
    });

    it('answers a callback for a legacy task from the legacy record-info endpoint', async () => {
      const { syncGenerationStatusByPredictionId } = await import('@/lib/generation-status-sync');
      const urls = answerStatusChecksWith(LEGACY_SUCCESS);
      const { supabase, rpcCalls } = createClient(veoRow({ model: 'veo-3.1', mode: 'veo3_fast' }));

      await expect(syncGenerationStatusByPredictionId({
        supabase,
        creditSupabase: supabase,
        predictionId: TASK_ID,
        providerPayload: {
          code: 200,
          msg: 'Veo3.1 video generated successfully.',
          data: { taskId: TASK_ID, info: { resultUrls: '[https://tempfile.example.com/legacy.mp4]' }, fallbackFlag: false },
        },
      })).resolves.toMatchObject({ found: true, status: 'succeeded' });

      expect(urls).toEqual([LEGACY_STATUS_URL]);
      expect(importedOutputs(rpcCalls)).toEqual([['https://tempfile.example.com/legacy.mp4']]);
    });
  });

  it('maps Kling O3 named subjects into the provider elements field', async () => {
    // Contract live-verified 2026-08-24 (kling-3.0-omni/text-to-video, task
    // 7da3646b6a8362b9aa783c2176d0c71e): 2–4 images per named subject fuse into
    // one identity referenced in the prompt as @name.
    const { startVideoGeneration } = await import('@/lib/generation-services');
    let providerBody: Record<string, unknown> | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-o3-subjects-1' } }),
      } as Response;
    });

    const { supabase } = createSupabaseMock();
    await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: '@hero lifts the serum and smiles at the camera.',
      model: 'kling-o3',
      duration: 5,
      aspectRatio: '16:9',
      resolution: '720p',
      sound: false,
      klingSubjects: [
        {
          handle: '@hero',
          displayName: 'Hero creator',
          description: 'the creator shown in the reference images',
          images: [
            { url: 'https://cdn.example.com/hero-front.jpg' },
            { url: 'https://cdn.example.com/hero-side.jpg' },
          ],
        },
      ],
    });

    expect(providerBody).toMatchObject({
      model: 'kling-3.0-omni/text-to-video',
      input: {
        prompt: '@hero lifts the serum and smiles at the camera.',
        elements: [
          {
            name: 'hero',
            description: 'the creator shown in the reference images',
            element_input_urls: [
              'https://cdn.example.com/hero-front.jpg',
              'https://cdn.example.com/hero-side.jpg',
            ],
          },
        ],
      },
    });
    expect((providerBody as unknown as { input?: Record<string, unknown> })?.input?.image_urls).toBeUndefined();
  });

  it('gives the provider a Kling O3 subject under the handle it kept, not the one its name would give', async () => {
    // The page keeps a subject's handle while another subject is renamed or
    // removed. The second of two subjects called "Hero" stays "@hero_2" when the
    // first is removed, and that is how the prompt mentions it.
    const { startVideoGeneration } = await import('@/lib/generation-services');
    let providerBody: { input?: { prompt?: string; elements?: Array<{ name: string }> } } | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-o3-subjects-3' } }),
      } as Response;
    });

    const { supabase } = createSupabaseMock();
    await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: '@hero_2 walks on alone.',
      model: 'kling-o3',
      duration: 5,
      aspectRatio: '16:9',
      resolution: '720p',
      sound: false,
      klingSubjects: [{
        handle: '@hero_2',
        displayName: 'Hero',
        images: [
          { url: 'https://cdn.example.com/second-front.jpg' },
          { url: 'https://cdn.example.com/second-side.jpg' },
        ],
      }],
    });

    const sent = providerBody as { input?: { prompt?: string; elements?: Array<{ name: string }> } } | null;
    expect(sent?.input?.elements?.map((element) => element.name)).toEqual(['hero_2']);
    expect(sent?.input?.prompt).toBe('@hero_2 walks on alone.');
  });

  it('gives the provider each Kling O3 subject under the handle the creator page built', async () => {
    // The provider matches a prompt's "@name" to elements[].name, and the prompt
    // goes to it as written. So the handle the page shows and the prompt mentions
    // has to be the name sent, letter for letter. A handle this service had to
    // rewrite ("@Hero_creator" to "hero_creator", 2026-10-03) was one name in
    // the prompt and another in elements.
    const { startVideoGeneration } = await import('@/lib/generation-services');
    const { assignSubjectHandles } = await import('@/lib/image-elements');
    let providerBody: { input?: { prompt?: string; elements?: Array<{ name: string }> } } | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-o3-subjects-2' } }),
      } as Response;
    });

    // Two names that differ only by a capital, and one with nothing a handle can hold.
    const names = ['Hero creator', 'hero creator', 'नायक'];
    const handles = assignSubjectHandles(names.map((displayName) => ({ displayName }))).map((subject) => subject.handle);
    const prompt = `${handles[0]} greets ${handles[1]} while ${handles[2]} looks on.`;

    const { supabase } = createSupabaseMock();
    await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt,
      model: 'kling-o3',
      duration: 5,
      aspectRatio: '16:9',
      resolution: '720p',
      sound: false,
      klingSubjects: names.map((displayName, index) => ({
        handle: handles[index],
        displayName,
        images: [
          { url: `https://cdn.example.com/subject-${index}-front.jpg` },
          { url: `https://cdn.example.com/subject-${index}-side.jpg` },
        ],
      })),
    });

    const sent = providerBody as { input?: { prompt?: string; elements?: Array<{ name: string }> } } | null;
    expect(sent?.input?.elements?.map((element) => `@${element.name}`)).toEqual(handles);
    expect(sent?.input?.prompt).toBe(prompt);
  });

  it('reads a Kling O3 shot prompt for the subjects of its run, and refuses one it does not have', async () => {
    // A multi-shot run sends its subjects with the shots, and each shot prompt may
    // mention them. This is the check the creator page has to pass before it uploads
    // the subject images: the page's own check of a shot prompt names the same handles.
    const { startVideoGeneration } = await import('@/lib/generation-services');
    type ProviderBody = {
      input?: {
        customize_multi_shots?: boolean;
        multi_prompt?: Array<{ prompt: string; duration: number }>;
        elements?: Array<{ name: string }>;
      };
    };
    let providerBody: ProviderBody | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-o3-subject-shots-1' } }),
      } as Response;
    });

    const { supabase } = createSupabaseMock();
    const run = (shotPrompts: string[]) => startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: '',
      model: 'kling-o3',
      isMultiShot: true,
      aspectRatio: '16:9',
      resolution: '720p',
      sound: false,
      multiPrompts: shotPrompts.map((prompt, index) => ({ id: `shot-${index + 1}`, prompt, duration: 3 })),
      klingSubjects: [{
        handle: '@hero_creator',
        displayName: 'Hero creator',
        images: [
          { url: 'https://cdn.example.com/hero-front.jpg' },
          { url: 'https://cdn.example.com/hero-side.jpg' },
        ],
      }],
    });

    // One letter short in the second shot.
    await expect(run([
      'Open on @hero_creator in the rain.',
      'Cut closer while @hero_creatr turns.',
    ])).rejects.toThrow('Unknown element mention: @hero_creatr');
    expect(providerBody).toBeNull();

    await run([
      'Open on @hero_creator in the rain.',
      'Cut closer while @hero_creator turns.',
    ]);
    const sent = providerBody as ProviderBody | null;
    expect(sent?.input?.customize_multi_shots).toBe(true);
    expect(sent?.input?.multi_prompt).toEqual([
      { prompt: 'Open on @hero_creator in the rain.', duration: 3 },
      { prompt: 'Cut closer while @hero_creator turns.', duration: 3 },
    ]);
    expect(sent?.input?.elements?.map((element) => element.name)).toEqual(['hero_creator']);
  });

  it('rejects Kling O3 subjects with the wrong image count or model', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    const { supabase } = createSupabaseMock();

    await expect(startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: '@hero waves.',
      model: 'kling-o3',
      duration: 5,
      klingSubjects: [{
        handle: '@hero',
        displayName: 'Hero',
        images: [{ url: 'https://cdn.example.com/only-one.jpg' }],
      }],
    })).rejects.toThrow(/needs 2 to 4 images/);

    await expect(startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'A creator waves.',
      model: 'kling-3.0-video',
      duration: 5,
      mode: 'std',
      klingSubjects: [{
        handle: '@hero',
        displayName: 'Hero',
        images: [
          { url: 'https://cdn.example.com/a.jpg' },
          { url: 'https://cdn.example.com/b.jpg' },
        ],
      }],
    })).rejects.toThrow(/only available for Kling O3/);
  });

  it('keeps Kling O3 subjects exclusive with frames and reference images', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    const { supabase } = createSupabaseMock();

    await expect(startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: '@hero waves.',
      model: 'kling-o3',
      duration: 5,
      startImageUrl: 'https://cdn.example.com/frame.jpg',
      klingSubjects: [{
        handle: '@hero',
        displayName: 'Hero',
        images: [
          { url: 'https://cdn.example.com/a.jpg' },
          { url: 'https://cdn.example.com/b.jpg' },
        ],
      }],
    })).rejects.toThrow(/replace reference images and frames/);
  });

  // A run sent its named subjects to the provider and kept nothing of them, so
  // a remix of it restored the prompt and no subject (2026-10-03).
  it('keeps each Kling O3 subject picture with the handle, the name and the place of its subject', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    vi.mocked(fetch).mockImplementation(async () => ({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-o3-subjects-kept-1' } }),
    }) as Response);

    const { supabase, generations, inputMediaRows, uploads } = createSupabaseMock();
    await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      // Neither handle is the one its subject's name would give.
      prompt: '@lead lifts @bottle and smiles at the camera.',
      model: 'kling-o3',
      duration: 5,
      aspectRatio: '16:9',
      resolution: '720p',
      sound: false,
      klingSubjects: [
        {
          handle: '@lead',
          displayName: 'Hero creator',
          images: ['front', 'side', 'back'].map((view) => ({
            url: `https://signed.example.com/hero-${view}.png`,
            storagePath: `uploads/user-1/hero-${view}.png`,
          })),
        },
        {
          handle: '@bottle',
          displayName: 'Serum bottle',
          images: ['front', 'side'].map((view) => ({
            url: `https://signed.example.com/bottle-${view}.png`,
            storagePath: `uploads/user-1/bottle-${view}.png`,
          })),
        },
      ],
    });

    expect(inputMediaRows.map((row) => [row.media_type, row.role, row.label, row.storage_path])).toEqual([
      ['image', 'subject_image', 'Hero creator', 'generation_inputs/user-1/gen-1/00-subject_image.png'],
      ['image', 'subject_image', 'Hero creator', 'generation_inputs/user-1/gen-1/01-subject_image.png'],
      ['image', 'subject_image', 'Hero creator', 'generation_inputs/user-1/gen-1/02-subject_image.png'],
      ['image', 'subject_image', 'Serum bottle', 'generation_inputs/user-1/gen-1/03-subject_image.png'],
      ['image', 'subject_image', 'Serum bottle', 'generation_inputs/user-1/gen-1/04-subject_image.png'],
    ]);
    expect(uploads).toContainEqual({ bucket: 'generation_inputs', filePath: 'user-1/gen-1/04-subject_image.png' });
    expect(inputMediaRows.map((row) => row.metadata)).toEqual([
      expect.objectContaining({ handle: '@lead', displayName: 'Hero creator', subjectIndex: 0, imageIndex: 0, sourceStoragePath: 'uploads/user-1/hero-front.png' }),
      expect.objectContaining({ handle: '@lead', displayName: 'Hero creator', subjectIndex: 0, imageIndex: 1, sourceStoragePath: 'uploads/user-1/hero-side.png' }),
      expect.objectContaining({ handle: '@lead', displayName: 'Hero creator', subjectIndex: 0, imageIndex: 2, sourceStoragePath: 'uploads/user-1/hero-back.png' }),
      expect.objectContaining({ handle: '@bottle', displayName: 'Serum bottle', subjectIndex: 1, imageIndex: 0, sourceStoragePath: 'uploads/user-1/bottle-front.png' }),
      expect.objectContaining({ handle: '@bottle', displayName: 'Serum bottle', subjectIndex: 1, imageIndex: 1, sourceStoragePath: 'uploads/user-1/bottle-side.png' }),
    ]);
    // The run's settings say what it used, so a run that kept less than that can be told.
    expect(generations[0].workflow_settings?.klingSubjects).toEqual([
      {
        handle: '@lead',
        displayName: 'Hero creator',
        images: ['front', 'side', 'back'].map((view) => ({ storagePath: `uploads/user-1/hero-${view}.png` })),
      },
      {
        handle: '@bottle',
        displayName: 'Serum bottle',
        images: ['front', 'side'].map((view) => ({ storagePath: `uploads/user-1/bottle-${view}.png` })),
      },
    ]);
  });

  it('records nothing of a Kling O3 subject for a template run, whose recipe is private', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    let providerBody: { input?: { elements?: Array<{ name: string }> } } | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-o3-subjects-template-1' } }),
      } as Response;
    });

    const { supabase, generations, inputMediaRows, rpcCalls, uploads } = createSupabaseMock();
    await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      clientRequestKeyHash: 'v'.repeat(64),
      prompt: '@lead smiles at the camera.',
      model: 'kling-o3',
      duration: 5,
      aspectRatio: '16:9',
      resolution: '720p',
      sound: false,
      klingSubjects: [{
        handle: '@lead',
        displayName: 'Hero creator',
        images: ['front', 'side'].map((view) => ({
          url: `https://signed.example.com/hero-${view}.png`,
          storagePath: `uploads/user-1/hero-${view}.png`,
        })),
      }],
      privateRecipe: true,
      persistInputMedia: false,
      templateContext: { runId: 'run-1', stepId: 'step-video-1' },
    });

    // The subject still reaches the provider.
    expect((providerBody as { input?: { elements?: Array<{ name: string }> } } | null)?.input?.elements?.map((element) => element.name)).toEqual(['lead']);
    expect(generations[0].workflow_settings).toEqual({});
    expect(JSON.stringify(rpcCalls)).not.toMatch(/klingSubjects|hero-front|Hero creator|@lead/);
    expect(inputMediaRows).toEqual([]);
    expect(uploads).toEqual([]);
  });

  // A remix restores a subject picture as the creator's kept file, by its path.
  // That path fails the ownership check, and who may use the file is decided
  // from the path: the provider is sent the copy made for the caller.
  it('sends the provider the caller’s own copy of a remixed Kling O3 subject picture', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    let providerBody: { input?: { elements?: Array<{ name: string; element_input_urls: string[] }> } } | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-o3-subjects-remix-1' } }),
      } as Response;
    });

    const keptByCreator = (place: number) => `generation_inputs/user-2/gen-9/0${place}-subject_image.png`;
    const copyForCaller = (source: string) => (
      `https://project.supabase.co/storage/v1/object/sign/${source.replace('user-2/gen-9', 'user-1/remix-imports/gen-9')}?token=copy`
    );
    // The mock is the file's own: other tests have called it by now.
    sharedImportMocks.importSharedGenerationInputMedia.mockClear();
    sharedImportMocks.importSharedGenerationInputMedia.mockImplementation((async ({ source }: { source: string }) => ({
      outcome: 'imported',
      storagePath: source.replace('user-2/gen-9', 'user-1/remix-imports/gen-9'),
      signedUrl: copyForCaller(source),
    })) as never);

    try {
      const { supabase } = createSupabaseMock();
      await startVideoGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: '@lead smiles at the camera.',
        model: 'kling-o3',
        duration: 5,
        aspectRatio: '16:9',
        resolution: '720p',
        sound: false,
        klingSubjects: [{
          handle: '@lead',
          displayName: 'Hero creator',
          images: [0, 1].map((place) => ({ url: keptByCreator(place), storagePath: keptByCreator(place) })),
        }],
        sourcePostId: 'post-shared-by-link',
      });
    } finally {
      sharedImportMocks.importSharedGenerationInputMedia.mockImplementation(async () => ({ outcome: 'not-eligible' as const }));
    }

    expect(sharedImportMocks.importSharedGenerationInputMedia).toHaveBeenCalledTimes(2);
    // Each with the post the start named, the key to a creation shared by link.
    expect(sharedImportMocks.importSharedGenerationInputMedia).toHaveBeenCalledWith({ source: keptByCreator(0), viewerUserId: 'user-1', sourcePostId: 'post-shared-by-link' });
    expect(sharedImportMocks.importSharedGenerationInputMedia).toHaveBeenCalledWith({ source: keptByCreator(1), viewerUserId: 'user-1', sourcePostId: 'post-shared-by-link' });
    expect((providerBody as { input?: { elements?: Array<{ name: string; element_input_urls: string[] }> } } | null)?.input?.elements).toEqual([
      expect.objectContaining({
        name: 'lead',
        element_input_urls: [copyForCaller(keptByCreator(0)), copyForCaller(keptByCreator(1))],
      }),
    ]);
  });

  // The catalog start (`kie-task-v1`) resolves every input itself, a remix's restored ones among
  // them: the post the run names goes with each, or an original shared by link gives it no file.
  it('copies a catalog run’s remixed input under the post the start names', async () => {
    const { startCatalogGeneration } = await import('@/lib/generation-services');
    vi.mocked(fetch).mockImplementation(async () => ({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-catalog-remix-1' } }),
    }) as Response);

    const keptByCreator = 'generation_inputs/user-2/gen-9/00-reference_image.png';
    const copyForCaller = 'https://project.supabase.co/storage/v1/object/sign/generation_inputs/user-1/remix-imports/gen-9/00-reference_image.png?token=copy';
    // The mock is the file's own: other tests have called it by now.
    sharedImportMocks.importSharedGenerationInputMedia.mockClear();
    sharedImportMocks.importSharedGenerationInputMedia.mockImplementation((async () => ({
      outcome: 'imported',
      storagePath: 'generation_inputs/user-1/remix-imports/gen-9/00-reference_image.png',
      signedUrl: copyForCaller,
    })) as never);

    const run = (sourcePostId?: string) => {
      const { supabase } = createSupabaseMock();
      return startCatalogGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        operation: {
          modelId: 'catalog-image-model',
          kind: 'image',
          adapterKey: 'kie-task-v1',
          providerModelMap: { default: 'provider/image' },
          adapterConfig: { promptField: 'prompt' },
        },
        catalogRevision: 'rev-1',
        prompt: 'The same picture at dusk.',
        settings: {},
        inputs: [{ slot: 'imageReferences', kind: 'image', url: keptByCreator }],
        quotedCostCredits: 40,
        ...(sourcePostId ? { sourcePostId } : {}),
      });
    };

    try {
      await expect(run('post-shared-by-link')).resolves.toMatchObject({ predictionId: 'task-catalog-remix-1' });
      expect(sharedImportMocks.importSharedGenerationInputMedia).toHaveBeenCalledTimes(1);
      expect(sharedImportMocks.importSharedGenerationInputMedia)
        .toHaveBeenCalledWith({ source: keptByCreator, viewerUserId: 'user-1', sourcePostId: 'post-shared-by-link' });

      // A start that names no post asks with none, never with another run's.
      sharedImportMocks.importSharedGenerationInputMedia.mockClear();
      await run();
      expect(sharedImportMocks.importSharedGenerationInputMedia)
        .toHaveBeenCalledWith({ source: keptByCreator, viewerUserId: 'user-1', sourcePostId: null });
    } finally {
      sharedImportMocks.importSharedGenerationInputMedia.mockImplementation(async () => ({ outcome: 'not-eligible' as const }));
    }
  });

  it('refuses a Kling O3 subject picture that belongs to someone who shared nothing', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    const { supabase, rpcCalls } = createSupabaseMock();

    await expect(startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: '@lead smiles at the camera.',
      model: 'kling-o3',
      duration: 5,
      aspectRatio: '16:9',
      resolution: '720p',
      sound: false,
      klingSubjects: [{
        handle: '@lead',
        displayName: 'Hero creator',
        images: [0, 1].map((place) => ({
          url: `generation_inputs/user-2/gen-9/0${place}-subject_image.png`,
          storagePath: `generation_inputs/user-2/gen-9/0${place}-subject_image.png`,
        })),
      }],
    })).rejects.toThrow('Media references must belong to the authenticated user.');
    expect(rpcCalls.map((call) => call.fn)).not.toContain('start_generation');
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  // 05-4: the reclaim sweep deletes a staged upload two days after a run consumed it,
  // while the app's draft keeps its path. The start then said the file was not the
  // creator's, which named the wrong cause and the wrong fix.
  describe('a reference upload storage no longer holds', () => {
    function storageWith(exists: boolean | 'unreachable') {
      const existsCheck = vi.fn(async (filePath: string) => {
        void filePath;
        if (exists === 'unreachable') throw new TypeError('fetch failed');
        return exists
          ? { data: true, error: null }
          : { data: false, error: { message: 'Object not found', status: 400, statusCode: '404' } };
      });
      const supabase = {
        storage: {
          from: vi.fn(() => ({
            createSignedUrl: vi.fn(async () => ({ data: null, error: { message: 'Object not found', statusCode: '404' } })),
            exists: existsCheck,
          })),
        },
      } as unknown as SupabaseClient;
      return { supabase, existsCheck };
    }

    it('is refused as expired, with the code that asks for the file again', async () => {
      const { resolveGenerationMediaSource } = await import('@/lib/generation-services');
      const { supabase, existsCheck } = storageWith(false);

      await expect(resolveGenerationMediaSource(supabase, 'uploads/user-1/draft/hero.png', 'user-1')).rejects.toMatchObject({
        status: 400,
        failureCode: 'invalid_input_media',
        message: 'This reference upload has expired. Add it again.',
      });
      // The same object named by the signed link the app's draft holds.
      await expect(resolveGenerationMediaSource(
        supabase,
        'https://project.supabase.co/storage/v1/object/sign/uploads/user-1/draft/hero.png?token=old',
        'user-1',
      )).rejects.toMatchObject({ failureCode: 'invalid_input_media' });
      expect(existsCheck).toHaveBeenCalledWith('user-1/draft/hero.png');
    });

    it('keeps the ownership refusal for another account’s upload and when storage cannot answer', async () => {
      const { resolveGenerationMediaSource } = await import('@/lib/generation-services');
      const missing = storageWith(false);
      await expect(resolveGenerationMediaSource(missing.supabase, 'uploads/user-2/hero.png', 'user-1'))
        .rejects.toThrow('Media references must belong to the authenticated user.');
      expect(missing.existsCheck).not.toHaveBeenCalled();

      const unreachable = storageWith('unreachable');
      await expect(resolveGenerationMediaSource(unreachable.supabase, 'uploads/user-1/hero.png', 'user-1'))
        .rejects.toThrow('Media references must belong to the authenticated user.');
    });

    it('refuses the run before anything is held', async () => {
      const { startImageGeneration } = await import('@/lib/generation-services');
      const { supabase } = storageWith(false);
      const credits = createSupabaseMock();

      await expect(startImageGeneration({
        supabase,
        creditSupabase: credits.supabase,
        userId: 'user-1',
        prompt: 'Use @hero on a clean tabletop scene.',
        model: 'nano-banana-2',
        imageUrls: ['uploads/user-1/draft/hero.png'],
        elements: [{ id: 'element-1', displayName: 'Hero bottle', handle: '@hero', storagePath: 'uploads/user-1/draft/hero.png' }],
      })).rejects.toMatchObject({ failureCode: 'invalid_input_media' });
      expect(credits.rpcCalls).toEqual([]);
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  // A remix page sends the inputs it restored by the links the remix was read with, which are signed
  // for an hour. A start resolves each by the object its link names, so one past its hour still
  // runs: the token is never read.
  it('signs a lapsed link to the caller’s own kept input again from the object it names', async () => {
    const { resolveGenerationMediaSource } = await import('@/lib/generation-services');
    const createSignedUrl = vi.fn(async (filePath: string) => ({
      data: { signedUrl: `https://project.supabase.co/storage/v1/object/sign/generation_inputs/${filePath}?token=fresh` },
      error: null,
    }));
    const from = vi.fn(() => ({ createSignedUrl }));
    const supabase = { storage: { from } } as unknown as SupabaseClient;
    const lapsed = signedStorageLink('generation_inputs/user-1/gen-1/00-character_image.png', Date.now() - 2 * SIGNED_LINK_SECONDS * 1000);

    await expect(resolveGenerationMediaSource(supabase, lapsed, 'user-1')).resolves.toBe(
      'https://project.supabase.co/storage/v1/object/sign/generation_inputs/user-1/gen-1/00-character_image.png?token=fresh',
    );
    expect(from).toHaveBeenCalledWith('generation_inputs');
    expect(createSignedUrl).toHaveBeenCalledWith('user-1/gen-1/00-character_image.png', 3600);
  });

  // 02-1 / C2: the start sends Kie every shot, so the shots' total is what a multi-shot
  // run costs. A quote for a shorter run, the app's hidden single-shot length, was
  // charged as it stood.
  it('refuses a multi-shot run quoted for less than its shots, before anything is held', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    vi.mocked(fetch).mockImplementation(async () => ({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: 'task-kling-shots-1' } }),
    }) as Response);
    const run = (supabase: SupabaseClient, quotedCostCredits: number) => startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: '',
      model: 'kling-3.0-video',
      isMultiShot: true,
      mode: 'std',
      aspectRatio: '16:9',
      multiPrompts: [
        { id: 'shot-1', prompt: 'Open on the harbour at dusk.', duration: 5 },
        { id: 'shot-2', prompt: 'Cut to the lighthouse.', duration: 5 },
      ],
      quotedCostCredits,
    });

    // 76 is Kling 3.0 Standard's price for 5 s (15.1 a second); the two shots run 10 s, which is 151.
    const underQuoted = createSupabaseMock();
    await expect(run(underQuoted.supabase, 76)).rejects.toMatchObject({
      status: 409,
      failureCode: 'cost_changed',
      message: 'The price of this run changed. Check the updated cost and generate again.',
    });
    expect(underQuoted.rpcCalls).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();

    const quoted = createSupabaseMock();
    await run(quoted.supabase, 151);
    expect(quoted.generations[0].cost).toBe(151);

    // Otherwise the quote is the price.
    const overQuoted = createSupabaseMock();
    await run(overQuoted.supabase, 160);
    expect(overQuoted.generations[0].cost).toBe(160);
  });

  // Review of #1100: the unified start and a workflow step pass Kling 3.0 Cinematic no resolution,
  // and the row stored an empty one. The mode decides the size, whichever path starts the run.
  it.each([
    ['std', '720p'],
    ['pro', '1080p'],
    ['4K', '4k'],
  ] as const)('stores a Kling 3.0 %s run at %s when the start passes no resolution', async (mode, stored) => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    vi.mocked(fetch).mockImplementation(async () => ({
      ok: true,
      json: async () => ({ code: 200, data: { taskId: `task-kling-${mode}` } }),
    }) as Response);
    const { supabase, generations } = createSupabaseMock();

    await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'A lighthouse at dusk, waves breaking below.',
      model: 'kling-3.0-video',
      mode,
      aspectRatio: '16:9',
      duration: 5,
      resolution: '',
      quotedCostCredits: 400,
    });

    expect(generations[0].workflow_settings).toMatchObject({ mode, resolution: stored });
    const body = JSON.parse(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body ?? '{}'));
    expect(body.input).toMatchObject({ mode });
    expect(body.input).not.toHaveProperty('resolution');
  });

  // 05-9: the shared limit held image and single-shot video prompts only. Since 2026-12-13 a
  // multi-shot run's own prompt, unseen behind its shots, is held to the ceiling instead.
  it('holds every shot prompt to its model’s start limit and a multi-shot run’s own prompt to the ceiling', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    const tooLong = 'a'.repeat(GENERATION_PROMPT_MAX_LENGTH + 1);
    const { supabase, rpcCalls } = createSupabaseMock();
    const multiShot = (prompt: string, shotPrompts: string[]) => startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt,
      model: 'kling-3.0-video',
      isMultiShot: true,
      mode: 'std',
      aspectRatio: '16:9',
      multiPrompts: shotPrompts.map((shotPrompt, index) => ({ id: `shot-${index + 1}`, prompt: shotPrompt, duration: 5 })),
    });

    await expect(multiShot('', ['Open on the harbour at dusk.', tooLong])).rejects.toMatchObject({
      status: 400,
      message: `Shot 2: prompts support up to ${GENERATION_PROMPT_MAX_LENGTH} characters.`,
    });
    await expect(multiShot('a'.repeat(GENERATION_PROMPT_CEILING + 1), ['Open on the harbour at dusk.'])).rejects.toMatchObject({
      status: 400,
      message: `Prompts support up to ${GENERATION_PROMPT_CEILING} characters.`,
    });
    expect(rpcCalls).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  // Review of #1071: a prompt typed on a model that takes 20,000 stays behind the shots when
  // the creator moves to Kling 3.0's multi-shot, which sends the provider none of it.
  it('starts a Kling 3.0 multi-shot run whatever its unseen prompt holds, up to the ceiling, and sends none of it', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    let providerBody: { input?: Record<string, unknown> } | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return { ok: true, json: async () => ({ code: 200, data: { taskId: 'task-kling-hidden-prompt' } }) } as Response;
    });
    const { supabase } = createSupabaseMock();
    await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'a'.repeat(12000),
      model: 'kling-3.0-video',
      isMultiShot: true,
      mode: 'std',
      aspectRatio: '16:9',
      multiPrompts: [{ id: 'shot-1', prompt: 'Open on the harbour at dusk.', duration: 5 }],
    });
    const sent = providerBody as { input?: Record<string, unknown> } | null;
    expect(sent?.input?.multi_shots).toBe(true);
    expect(sent?.input?.prompt ?? '').not.toContain('aaaa');
  });

  // Product decision 20 (2026-10-17): both motion-control models document a 2,500-character
  // prompt, so a longer one was held, sent and refused by Kie.
  it('holds a motion prompt to Kie’s 2,500 characters, and starts one at the limit', async () => {
    const { startMotionGeneration } = await import('@/lib/generation-services');
    let providerBody: { input?: { prompt?: string } } | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-motion-limit-1' } }),
      } as Response;
    });
    const motion = (supabase: SupabaseClient, prompt: string) => startMotionGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt,
      model: 'kling-2.6',
      referenceVideoUrl: 'https://cdn.example.com/reference.mp4',
      characterImageUrl: 'https://cdn.example.com/character.png',
      duration: 5,
    });

    const refused = createSupabaseMock();
    await expect(motion(refused.supabase, 'a'.repeat(MOTION_PROMPT_MAX_LENGTH + 1))).rejects.toMatchObject({
      status: 400,
      message: `Prompts support up to ${MOTION_PROMPT_MAX_LENGTH} characters.`,
    });
    expect(refused.rpcCalls).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();

    const atLimit = 'a'.repeat(MOTION_PROMPT_MAX_LENGTH);
    const started = createSupabaseMock();
    await expect(motion(started.supabase, atLimit)).resolves.toMatchObject({ predictionId: 'task-motion-limit-1' });
    const sent = providerBody as { input?: { prompt?: string } } | null;
    expect(sent?.input?.prompt).toBe(atLimit);
  });

  // Creators finding 01-1: the catalog adapter (kie-task-v1) checked no length at all.
  describe('a catalog run’s prompts', () => {
    const operation = (kind: 'image' | 'video' | 'motion') => ({
      modelId: `catalog-${kind}-model`,
      kind,
      adapterKey: 'kie-task-v1',
      providerModelMap: { default: `provider/${kind}` },
      adapterConfig: { promptField: 'prompt', shotsField: 'multi_prompt' },
    });
    const start = async (
      supabase: SupabaseClient,
      kind: 'image' | 'video' | 'motion',
      prompt: string,
      shots: Array<{ prompt: string; duration: number }> = [],
    ) => {
      const { startCatalogGeneration } = await import('@/lib/generation-services');
      return startCatalogGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        operation: operation(kind),
        catalogRevision: 'rev-1',
        prompt,
        settings: {},
        shots,
        quotedCostCredits: 40,
      });
    };

    beforeEach(() => {
      vi.mocked(fetch).mockImplementation(async () => ({
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-catalog-limit-1' } }),
      }) as Response);
    });

    it.each([
      ['image', GENERATION_PROMPT_MAX_LENGTH],
      ['video', GENERATION_PROMPT_MAX_LENGTH],
      ['motion', MOTION_PROMPT_MAX_LENGTH],
    ] as const)('holds a %s prompt to %i characters before anything is held', async (kind, limit) => {
      const refused = createSupabaseMock();
      await expect(start(refused.supabase, kind, 'a'.repeat(limit + 1))).rejects.toMatchObject({
        status: 400,
        message: `Prompts support up to ${limit} characters.`,
      });
      expect(refused.rpcCalls).toEqual([]);
      expect(fetch).not.toHaveBeenCalled();

      const started = createSupabaseMock();
      await expect(start(started.supabase, kind, 'a'.repeat(limit))).resolves.toMatchObject({
        predictionId: 'task-catalog-limit-1',
      });
    });

    it('holds each shot to the limit and names the shot that is over it', async () => {
      const refused = createSupabaseMock();
      await expect(start(refused.supabase, 'video', '', [
        { prompt: 'Open on the harbour at dusk.', duration: 3 },
        { prompt: 'a'.repeat(GENERATION_PROMPT_MAX_LENGTH + 1), duration: 3 },
      ])).rejects.toMatchObject({
        status: 400,
        message: `Shot 2: prompts support up to ${GENERATION_PROMPT_MAX_LENGTH} characters.`,
      });
      expect(refused.rpcCalls).toEqual([]);
      expect(fetch).not.toHaveBeenCalled();

      const started = createSupabaseMock();
      await expect(start(started.supabase, 'video', '', [
        { prompt: 'Open on the harbour at dusk.', duration: 3 },
        { prompt: 'a'.repeat(GENERATION_PROMPT_MAX_LENGTH), duration: 3 },
      ])).resolves.toMatchObject({ predictionId: 'task-catalog-limit-1' });
    });
  });

  it('still starts a motion run with no prompt', async () => {
    const { startMotionGeneration } = await import('@/lib/generation-services');
    let providerBody: { input?: { prompt?: string } } | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-motion-blank-1' } }),
      } as Response;
    });
    const { supabase } = createSupabaseMock();

    const result = await startMotionGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: '',
      model: 'kling-2.6',
      referenceVideoUrl: 'https://cdn.example.com/reference.mp4',
      characterImageUrl: 'https://cdn.example.com/character.png',
      duration: 5,
    });

    expect(result.predictionId).toBe('task-motion-blank-1');
    const sent = providerBody as { input?: { prompt?: string } } | null;
    expect(sent?.input?.prompt).toBe('The character follows the reference performance naturally.');
  });

  // C3: the unified start sends a prepared Seedance asset's file by its link, which it
  // measured, and names the asset in the collections. The id goes to Kie in the file's
  // place; the file is kept as the reference it is, with the length a remix quotes by.
  it('sends a prepared Seedance asset in place of its file, and keeps the file under its own name', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    let providerBody: { input?: Record<string, unknown> } | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-seedance-prepared-1' } }),
      } as Response;
    });
    const ALI = 'https://signed.example.com/ali.png';
    const DANCE = 'https://signed.example.com/dance.mp4';
    const BEAT = 'https://signed.example.com/beat.mp3';
    const asset = (assetId: string | null, assetType: 'Image' | 'Video' | 'Audio', sourceUrl: string) => ({
      assetId,
      assetType,
      status: assetId ? 'active' as const : 'idle' as const,
      sourceUrl,
      error: null,
      lastCheckedAt: null,
    });

    const { supabase, generations, inputMediaRows } = createSupabaseMock();
    await startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Change the first person in the reference video to @ali.',
      model: 'seedance-2',
      duration: 12,
      aspectRatio: '9:16',
      resolution: '480p',
      referenceMode: 'elements',
      elements: [{
        id: 'imageReferences-1',
        displayName: 'Ali',
        handle: '@ali',
        storagePath: 'uploads/user-1/ali.png',
        sourceGenerationId: null,
      }],
      elementImageUrls: [ALI],
      referenceVideoUrls: [DANCE],
      referenceVideos: [{ kind: 'video', label: 'Dance clip', storagePath: 'uploads/user-1/dance.mp4', sourceGenerationId: null, durationSeconds: 9.4 }],
      referenceAudioUrls: [BEAT],
      referenceAudios: [{ kind: 'audio', label: 'Beat', storagePath: 'uploads/user-1/beat.mp3', sourceGenerationId: null }],
      seedanceAssets: {
        images: [asset('asset-ali-1', 'Image', ALI)],
        videos: [asset('asset-dance-1', 'Video', DANCE)],
        // Not prepared: the track goes as its link.
        audios: [asset(null, 'Audio', BEAT)],
      },
    });

    const sent = providerBody as { input?: Record<string, unknown> } | null;
    expect(sent?.input).toMatchObject({
      reference_image_urls: ['asset-ali-1'],
      reference_video_urls: ['asset-dance-1'],
      reference_audio_urls: [BEAT],
    });
    expect(generations[0].workflow_settings).toMatchObject({
      referenceVideoUrls: [DANCE],
      seedanceAssets: { videos: [expect.objectContaining({ assetId: 'asset-dance-1' })] },
    });
    expect(inputMediaRows.map((row) => [row.role, row.label])).toEqual([
      ['reference_image', 'Ali'],
      ['reference_video', 'Dance clip'],
      ['reference_audio', 'Beat'],
    ]);
    expect(inputMediaRows[1]).toMatchObject({
      metadata: expect.objectContaining({ sourceStoragePath: 'uploads/user-1/dance.mp4', durationSeconds: 9.4 }),
    });
  });

  // Owner, 2026-11-04: an asset id is a bearer handle at the provider. Each one a Seedance run sends,
  // in a file's place or bare, is asked of before anything is held or sent, with the file it stood in for.
  it('asks of every Seedance asset id it sends, and refuses a run whose asset the caller may no longer use', async () => {
    const { startVideoGeneration } = await import('@/lib/generation-services');
    const ALI = 'https://signed.example.com/ali.png';
    const start = (supabase: ReturnType<typeof createSupabaseMock>['supabase']) => startVideoGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Make @ali dance.',
      model: 'seedance-2',
      duration: 12,
      aspectRatio: '9:16',
      resolution: '480p',
      referenceMode: 'elements',
      elements: [{ id: 'imageReferences-1', displayName: 'Ali', handle: '@ali', storagePath: 'uploads/user-1/ali.png', sourceGenerationId: null }],
      elementImageUrls: [ALI],
      // A bare handle where a clip goes, as a workflow sends it.
      referenceVideoUrls: ['asset-bare-1'],
      seedanceAssets: {
        images: [{ assetId: 'asset-ali-1', assetType: 'Image', status: 'active', sourceUrl: ALI, error: null, lastCheckedAt: null }],
      },
    });

    vi.mocked(fetch).mockClear();
    seedanceProvenanceMocks.checkSeedanceAssetsUsable.mockClear();
    seedanceProvenanceMocks.checkSeedanceAssetsUsable.mockResolvedValueOnce({
      ok: false,
      status: 400,
      message: 'A prepared file in this run comes from a recipe you can no longer use. Remove it and try again.',
    });
    const refused = createSupabaseMock();
    await expect(start(refused.supabase)).rejects.toMatchObject({
      status: 400,
      message: 'A prepared file in this run comes from a recipe you can no longer use. Remove it and try again.',
    });
    expect(seedanceProvenanceMocks.checkSeedanceAssetsUsable).toHaveBeenCalledWith(expect.objectContaining({
      viewerUserId: 'user-1',
      assetIds: ['asset-ali-1', 'asset-bare-1'],
      pairedSources: new Map([['asset-ali-1', ALI]]),
    }));
    // Nothing was held and nothing sent.
    expect(refused.generations).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  // Kie judges a track by its link's extension before it fetches anything, and lists only
  // "wav, mp3" for every model but Seedance 2.5, which adds "aac, ogg": a wan/3-0-video
  // createTask refused an .m4a link outright (zero-cost probe, 2026-11-02). Such a run used
  // to fail after Generate, its credits held and then refunded.
  describe('a track the model’s provider refuses', () => {
    const VOICE_MEMO = 'https://cdn.example.com/voice-memo.m4a';
    const VOICE_MEMO_TRACK = { kind: 'audio' as const, label: 'Voice Memo', storagePath: 'uploads/user-1/voice-memo.m4a', sourceGenerationId: null };

    // AAC behind an extension Kie takes: Kie fetches it, cannot decode it, and fails the run after the hold.
    const AAC_NAMED_MP3 = 'https://cdn.example.com/beat-from-messages.mp3';
    const REALLY_AAC = new Set([AAC_NAMED_MP3]);

    const storedTrackPath = (generationId: string, index: number) => `user-1/${generationId}/provider-tracks/${String(index).padStart(2, '0')}.wav`;

    beforeEach(() => {
      const { convertReferenceTrackIfRefused, storeConvertedReferenceTrack, removeConvertedReferenceTracks } = trackConversionMocks;
      convertReferenceTrackIfRefused.mockReset();
      // As the module decides: a track goes as it is when its extension is one the provider takes
      // and its bytes are that container; anything else answers its WAV.
      convertReferenceTrackIfRefused.mockImplementation(async ({ link, formats }) => {
        const extension = referenceTrackLinkExtension(link);
        return extension && formats.includes(extension) && !REALLY_AAC.has(link) ? null : Buffer.from(`wav of ${link}`);
      });
      storeConvertedReferenceTrack.mockReset();
      storeConvertedReferenceTrack.mockImplementation(async ({ generationId, index, onStored }: {
        generationId: string; index: number; onStored: (filePath: string) => void;
      }) => {
        onStored(storedTrackPath(generationId, index));
        return storedTrackLink(generationId, index);
      });
      removeConvertedReferenceTracks.mockReset();
    });

    function recordKieBodies() {
      const bodies: Array<{ model: string; input: Record<string, unknown> }> = [];
      vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        return { ok: true, json: async () => ({ code: 200, data: { taskId: `task-track-${bodies.length}` } }) } as Response;
      });
      return bodies;
    }

    async function startWithTracks(
      model: VideoModelId,
      tracks: string[],
      extra: Partial<Parameters<typeof import('@/lib/generation-services')['startVideoGeneration']>[0]> = {},
    ) {
      const { startVideoGeneration } = await import('@/lib/generation-services');
      const { VIDEO_MODELS } = await import('@/lib/models');
      const mock = createSupabaseMock();
      const start = startVideoGeneration({
        supabase: mock.supabase,
        creditSupabase: mock.supabase,
        userId: 'user-1',
        prompt: 'Lip-sync the presenter to the voice track.',
        model,
        duration: 5,
        aspectRatio: '16:9',
        resolution: VIDEO_MODELS[model].resolutions[0],
        referenceMode: 'elements',
        referenceAudioUrls: tracks,
        ...extra,
      });
      return { start, ...mock };
    }

    // Every model that takes a track, by the field its provider reads them from.
    const TRACK_FIELDS: Array<[VideoModelId, 'reference_audio_urls' | 'reference_voice']> = [
      ['seedance-2', 'reference_audio_urls'],
      ['seedance-2-fast', 'reference_audio_urls'],
      ['seedance-2-mini', 'reference_audio_urls'],
      ['seedance-2-5', 'reference_audio_urls'],
      ['minimax-h3', 'reference_audio_urls'],
      ['wan-2.7', 'reference_voice'],
      ['wan-3.0', 'reference_audio_urls'],
      ['wan-3.0-prime', 'reference_audio_urls'],
    ];

    it.each(TRACK_FIELDS)('converts an iPhone .m4a for %s before the hold, stores the copy once held, and sends Kie it in %s', async (model, field) => {
      const bodies = recordKieBodies();
      const { start, supabase, rpcCalls, generations, inputMediaRows } = await startWithTracks(model, [VOICE_MEMO], {
        referenceAudios: [VOICE_MEMO_TRACK],
      });
      const result = await start;

      const { convertReferenceTrackIfRefused, storeConvertedReferenceTrack } = trackConversionMocks;
      expect(convertReferenceTrackIfRefused.mock.calls).toEqual([[expect.objectContaining({ userId: 'user-1', link: VOICE_MEMO })]]);
      expect(storeConvertedReferenceTrack.mock.calls).toEqual([[expect.objectContaining({
        userId: 'user-1', generationId: result.generationId, index: 0, wav: Buffer.from(`wav of ${VOICE_MEMO}`),
      })]]);
      // Converted before the hold, so a track that cannot be is refused at no cost; stored after
      // it, so a start refused there keeps nothing; and Kie is asked last.
      const hold = rpcCalls.findIndex((call) => call.fn === 'start_generation');
      expect(hold).toBeGreaterThanOrEqual(0);
      const holdOrder = vi.mocked(supabase.rpc).mock.invocationCallOrder[hold];
      expect(convertReferenceTrackIfRefused.mock.invocationCallOrder[0]).toBeLessThan(holdOrder);
      expect(storeConvertedReferenceTrack.mock.invocationCallOrder[0]).toBeGreaterThan(holdOrder);
      expect(storeConvertedReferenceTrack.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(fetch).mock.invocationCallOrder[0]);

      const copy = storedTrackLink(result.generationId!, 0);
      expect(bodies[0].input[field]).toEqual(field === 'reference_voice' ? copy : [copy]);
      // The run keeps the creator's own track: its recipe and its kept input are the .m4a.
      expect(generations[0].workflow_settings?.referenceAudioUrls).toEqual([VOICE_MEMO]);
      expect(inputMediaRows.find((row) => row.role === 'reference_audio')).toMatchObject({
        label: 'Voice Memo',
        metadata: expect.objectContaining({ sourceStoragePath: 'uploads/user-1/voice-memo.m4a', sourceUrl: VOICE_MEMO }),
      });
    });

    it('sends a WAV or MP3 track that really is one as it is, reading a track sent twice once', async () => {
      const bodies = recordKieBodies();
      const tracks = ['https://cdn.example.com/take-1.wav', 'https://cdn.example.com/beat.mp3', 'https://cdn.example.com/beat.mp3'];
      const { start } = await startWithTracks('wan-3.0', tracks);
      await start;

      // Each track is read, as its bytes may not be what its link says, and goes as it is.
      expect(trackConversionMocks.convertReferenceTrackIfRefused.mock.calls.map(([call]) => call.link)).toEqual(tracks.slice(0, 2));
      expect(trackConversionMocks.storeConvertedReferenceTrack).not.toHaveBeenCalled();
      expect(bodies[0].input.reference_audio_urls).toEqual(tracks);
    });

    it('converts AAC behind an .mp3 link before the hold and sends Kie the stored WAV copy', async () => {
      const bodies = recordKieBodies();
      const take = 'https://cdn.example.com/take-1.wav';
      const { start, supabase, rpcCalls } = await startWithTracks('wan-3.0', [take, AAC_NAMED_MP3]);
      const result = await start;

      const { convertReferenceTrackIfRefused, storeConvertedReferenceTrack } = trackConversionMocks;
      expect(convertReferenceTrackIfRefused.mock.calls.map(([call]) => call.link)).toEqual([take, AAC_NAMED_MP3]);
      expect(storeConvertedReferenceTrack.mock.calls).toEqual([[expect.objectContaining({
        generationId: result.generationId, index: 0, wav: Buffer.from(`wav of ${AAC_NAMED_MP3}`),
      })]]);
      const holdOrder = vi.mocked(supabase.rpc).mock.invocationCallOrder[rpcCalls.findIndex((call) => call.fn === 'start_generation')];
      expect(Math.max(...convertReferenceTrackIfRefused.mock.invocationCallOrder)).toBeLessThan(holdOrder);
      expect(bodies[0].input.reference_audio_urls).toEqual([take, storedTrackLink(result.generationId!, 0)]);
    });

    it.each([
      ['seedance-2-5', ['wav', 'mp3', 'aac', 'ogg']],
      ['wan-2.7', ['wav', 'mp3']],
    ] as Array<[VideoModelId, string[]]>)('asks about each %s track with the formats its provider takes', async (model, formats) => {
      recordKieBodies();
      const { start } = await startWithTracks(model, ['https://cdn.example.com/beat.mp3']);
      await start;

      expect(trackConversionMocks.convertReferenceTrackIfRefused.mock.calls).toEqual([[expect.objectContaining({
        userId: 'user-1', link: 'https://cdn.example.com/beat.mp3', formats,
      })]]);
    });

    it('sends Seedance 2.5 its AAC and OGG tracks as they are, and converts the .m4a and a track sent twice once', async () => {
      const bodies = recordKieBodies();
      const aac = 'https://cdn.example.com/beat.aac';
      const ogg = 'https://cdn.example.com/rain.ogg';
      const { start } = await startWithTracks('seedance-2-5', [aac, VOICE_MEMO, ogg, VOICE_MEMO]);
      const result = await start;

      expect(trackConversionMocks.convertReferenceTrackIfRefused.mock.calls.map(([call]) => call.link)).toEqual([aac, VOICE_MEMO, ogg]);
      expect(trackConversionMocks.storeConvertedReferenceTrack).toHaveBeenCalledTimes(1);
      const copy = storedTrackLink(result.generationId!, 0);
      expect(bodies[0].input.reference_audio_urls).toEqual([aac, copy, ogg, copy]);
    });

    it('sends a prepared Seedance track by its asset id, without converting its file', async () => {
      const bodies = recordKieBodies();
      const { start } = await startWithTracks('seedance-2', [VOICE_MEMO], {
        referenceAudios: [VOICE_MEMO_TRACK],
        seedanceAssets: {
          images: [],
          videos: [],
          audios: [{ assetId: 'asset-voice-1', assetType: 'Audio', status: 'active', sourceUrl: VOICE_MEMO, error: null, lastCheckedAt: null }],
        },
      });
      await start;

      expect(trackConversionMocks.convertReferenceTrackIfRefused).not.toHaveBeenCalled();
      expect(bodies[0].input.reference_audio_urls).toEqual(['asset-voice-1']);
    });

    it('refuses the start before any hold when a track cannot be converted, in words a canvas step says too', async () => {
      const { GenerationServiceError } = await import('@/lib/generation-services');
      const { getProviderInputRefusal, PROVIDER_INPUT_REFUSED } = await import('@/lib/generation-public-failure');
      const { convertReferenceTrackIfRefused, ReferenceTrackUnreadableError } = trackConversionMocks;
      convertReferenceTrackIfRefused.mockRejectedValue(new ReferenceTrackUnreadableError('Invalid data found when processing input'));

      const named = await startWithTracks('wan-3.0', [VOICE_MEMO], { referenceAudios: [VOICE_MEMO_TRACK] });
      const words = 'We could not convert Voice Memo for Wan 3.0. Add it again as an MP3 or WAV file. No credits were used.';
      await expect(named.start).rejects.toMatchObject({ name: GenerationServiceError.name, status: 400, failureCode: PROVIDER_INPUT_REFUSED, message: words });
      // A canvas step says a provider_input_refused refusal as it is (workflow-runner's
      // getRunStepStartFailure), not the public copy for an unreadable picture.
      expect(getProviderInputRefusal(await named.start.catch((error: unknown) => error))).toBe(words);
      expect(named.rpcCalls).toEqual([]);
      expect(named.generations).toEqual([]);

      // A workflow step or a template run says nothing of its tracks but their links.
      const unnamed = await startWithTracks('seedance-2-mini', [VOICE_MEMO]);
      await expect(unnamed.start).rejects.toMatchObject({
        status: 400,
        failureCode: PROVIDER_INPUT_REFUSED,
        message: 'We could not convert one of your audio tracks for Seedance 2 Mini. Add it again as an MP3 or WAV file. No credits were used.',
      });
      expect(unnamed.rpcCalls).toEqual([]);
      expect(fetch).not.toHaveBeenCalled();
      expect(trackConversionMocks.storeConvertedReferenceTrack).not.toHaveBeenCalled();
    });

    it('tells the creator a track is too long rather than to add it again in another format', async () => {
      const { PROVIDER_INPUT_REFUSED } = await import('@/lib/generation-public-failure');
      const { convertReferenceTrackIfRefused, ReferenceTrackUnreadableError } = trackConversionMocks;
      convertReferenceTrackIfRefused.mockRejectedValue(new ReferenceTrackUnreadableError('The track is longer than any model takes.', true));

      const { start, rpcCalls } = await startWithTracks('wan-2.7', [VOICE_MEMO], { referenceAudios: [VOICE_MEMO_TRACK] });
      await expect(start).rejects.toMatchObject({
        status: 400,
        failureCode: PROVIDER_INPUT_REFUSED,
        message: 'Voice Memo is too long for Wan 2.7. Use a shorter track. No credits were used.',
      });
      expect(rpcCalls).toEqual([]);
    });

    it('answers a conversion that failed for another reason as worth retrying, still before any hold', async () => {
      const { GenerationServiceError } = await import('@/lib/generation-services');
      const logError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      trackConversionMocks.convertReferenceTrackIfRefused.mockRejectedValue(new Error('The track could not be read from storage: timeout'));

      const { start, rpcCalls } = await startWithTracks('minimax-h3', [VOICE_MEMO], { referenceAudios: [VOICE_MEMO_TRACK] });
      // A definitive code: both creators read an uncoded 5xx as a run that may have started.
      await expect(start).rejects.toMatchObject({
        name: GenerationServiceError.name,
        status: 503,
        failureCode: 'provider_unavailable',
        message: 'We could not prepare your audio track for MiniMax H3. Try again in a moment. No credits were used.',
      });
      expect(rpcCalls).toEqual([]);
      expect(fetch).not.toHaveBeenCalled();
      expect(logError.mock.calls.flat().map(String).join('\n')).toContain('reference_track_conversion_failed');
    });

    it('returns the hold when a copy cannot be stored, asks Kie nothing, and removes the copies already stored', async () => {
      const { GenerationServiceError } = await import('@/lib/generation-services');
      const { getPublicGenerationStartFailure, getRefundedStartGenerationId } = await import('@/lib/generation-public-failure');
      const logError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { storeConvertedReferenceTrack, removeConvertedReferenceTracks } = trackConversionMocks;
      const storeOne = storeConvertedReferenceTrack.getMockImplementation()!;
      storeConvertedReferenceTrack
        .mockImplementationOnce(storeOne)
        .mockRejectedValueOnce(new Error('The converted track could not be stored: storage is down'));

      const { start, rpcCalls, generations } = await startWithTracks('wan-3.0', [VOICE_MEMO, 'https://cdn.example.com/beat.webm']);
      const error = await start.catch((thrown: unknown) => thrown);

      expect(rpcCalls.map((call) => call.fn)).toEqual(['start_generation', 'settle_generation_start_failed']);
      expect(generations[0]).toMatchObject({ status: 'failed', refunded: true });
      expect(fetch).not.toHaveBeenCalled();
      expect(logError.mock.calls.flat().map(String).join('\n')).toContain('reference_track_copy_not_stored');
      // After the hold the settlement words the refusal: the route says no credits were used only
      // once the hold is back (it marks the error), so this is no GenerationServiceError with words.
      expect(error).not.toBeInstanceOf(GenerationServiceError);
      expect(getRefundedStartGenerationId(error)).toBe(generations[0].id);
      expect(getPublicGenerationStartFailure(error).code).toBe('provider_unavailable');
      expect(removeConvertedReferenceTracks.mock.calls).toEqual([[expect.objectContaining({
        filePaths: [storedTrackPath(generations[0].id, 0)],
      })]]);
    });

    it('removes the copies when Kie refuses the run, and keeps them while Kie may have taken it', async () => {
      const { removeConvertedReferenceTracks } = trackConversionMocks;
      vi.mocked(fetch).mockImplementation(async () => ({
        ok: true,
        json: async () => ({ code: 422, msg: 'File type not supported' }),
      }) as Response);
      const refused = await startWithTracks('wan-3.0', [VOICE_MEMO]);
      await expect(refused.start).rejects.toThrow();
      expect(refused.generations[0]).toMatchObject({ status: 'failed', refunded: true });
      expect(removeConvertedReferenceTracks.mock.calls).toEqual([[expect.objectContaining({
        filePaths: [storedTrackPath(refused.generations[0].id, 0)],
      })]]);

      removeConvertedReferenceTracks.mockClear();
      // A connection that dropped after the request went out: the run is held as possibly taken.
      vi.mocked(fetch).mockImplementation(async () => { throw new TypeError('fetch failed'); });
      const unknown = await startWithTracks('wan-3.0', [VOICE_MEMO]);
      await expect(unknown.start).rejects.toThrow();
      expect(unknown.generations[0].refunded).not.toBe(true);
      expect(removeConvertedReferenceTracks).not.toHaveBeenCalled();
    });
  });

  // The catalog adapter kept the compiled prompt as the run's prompt, so a remix of a
  // workflow image run opened on the legend and compiled it a second time.
  it('keeps a catalog image run’s prompt as written and sends the provider the legend', async () => {
    const { startImageGeneration } = await import('@/lib/generation-services');
    let providerBody: { input?: { prompt?: string } } | null = null;
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      providerBody = JSON.parse(String(init?.body));
      return {
        ok: true,
        json: async () => ({ code: 200, data: { taskId: 'task-image-legend-1' } }),
      } as Response;
    });
    const { supabase, generations } = createSupabaseMock();

    await startImageGeneration({
      supabase,
      creditSupabase: supabase,
      userId: 'user-1',
      prompt: 'Use @hero on a clean tabletop scene.',
      model: 'nano-banana-2',
      imageUrls: ['https://cdn.example.com/hero.jpg'],
      elements: [{ id: 'element-1', displayName: 'Hero bottle', handle: '@hero', storagePath: null, sourceGenerationId: null }],
      persistInputMedia: false,
    });

    const sent = providerBody as { input?: { prompt?: string } } | null;
    expect(sent?.input?.prompt).toContain('@hero = attached reference image 1 (Hero bottle)');
    expect(generations[0].prompt).toBe('Use @hero on a clean tabletop scene.');
    expect(generations[0].workflow_settings?.compiledPrompt).toBe(sent?.input?.prompt);
  });

  // The 2026-10-20 model check-up (archive/model-checkup-2026-10-20): Kie answers a
  // createTask it refuses with an error inside HTTP 200, after the start has held the
  // run's credits, so the run failed and was refunded. Each refusal here comes first.
  describe('what Kie refuses, refused before anything is held', () => {
    type SentBody = { model?: string; input?: Record<string, unknown> };
    let sent: SentBody[] = [];

    beforeEach(() => {
      sent = [];
      vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
        sent.push(JSON.parse(String(init?.body)));
        return { ok: true, json: async () => ({ code: 200, data: { taskId: `task-kie-rule-${sent.length}` } }) } as Response;
      });
    });

    /** Refused with `message`, with no credit hold and no provider request. */
    async function expectRefusedBeforeHold(
      start: (supabase: SupabaseClient) => Promise<unknown>,
      message: string | ReturnType<typeof expect.stringMatching>,
    ) {
      const { supabase, rpcCalls } = createSupabaseMock();
      const providerCalls = vi.mocked(fetch).mock.calls.length;
      await expect(start(supabase)).rejects.toMatchObject({ status: 400, message });
      expect(rpcCalls).toEqual([]);
      expect(vi.mocked(fetch).mock.calls.length).toBe(providerCalls);
    }

    describe('an image prompt over its model’s own cap', () => {
      it.each([
        // Run through the catalog adapter, as production runs them.
        { model: 'z-image', limit: 1000, message: 'Z-Image prompts support up to 1,000 characters.' },
        { model: 'flux-2-pro', limit: 5000, message: 'FLUX.2 Pro prompts support up to 5,000 characters.' },
        { model: 'grok-imagine-image-2', limit: 8000, message: 'Grok Imagine 2.0 prompts support up to 8,000 characters.' },
        { model: 'qwen3-pro', limit: 5000, message: 'Qwen Image 3.0 Pro prompts support up to 5,000 characters.' },
        { model: 'seedream-5-flash', limit: 5000, message: 'Seedream 5 Flash prompts support up to 5,000 characters.' },
        // Run through the bodies built here.
        { model: 'seedream-5-lite', limit: 2995, message: 'Seedream 5 Lite prompts support up to 2,995 characters.', resolution: '2K' },
        { model: 'ideogram-v3', limit: 5000, message: 'Ideogram V3 prompts support up to 5,000 characters.', qualityMode: 'balanced' },
        { model: 'wan-2.7-image-pro', limit: 5000, message: 'Wan 2.7 Image Pro prompts support up to 5,000 characters.' },
        // Past the shared 10,000, which held them until 2026-12-13.
        { model: 'gpt-image-2', limit: 20000, message: 'GPT Image 2 prompts support up to 20,000 characters.' },
        { model: 'nano-banana-2', limit: 20000, message: 'Nano Banana 2.0 prompts support up to 20,000 characters.' },
      ] as const)('$model is refused past $limit characters and started at it', async (rule) => {
        const { startImageGeneration } = await import('@/lib/generation-services');
        const run = (supabase: SupabaseClient, prompt: string) => startImageGeneration({
          supabase,
          creditSupabase: supabase,
          userId: 'user-1',
          prompt,
          model: rule.model,
          ...('resolution' in rule ? { resolution: rule.resolution } : {}),
          ...('qualityMode' in rule ? { qualityMode: rule.qualityMode } : {}),
          // The catalog adapter takes a whole-credit quote, as every start path gives it.
          quotedCostCredits: 10,
        });

        await expectRefusedBeforeHold((supabase) => run(supabase, 'a'.repeat(rule.limit + 1)), rule.message);

        const { supabase } = createSupabaseMock();
        await run(supabase, 'a'.repeat(rule.limit));
        expect(sent[0]?.input?.prompt).toBe('a'.repeat(rule.limit));
      });

      it('counts the legend that names the pictures, since that is what Kie is sent', async () => {
        const { startImageGeneration } = await import('@/lib/generation-services');
        // Within Seedream 5 Lite's 2,995 as typed, past it once the legend is added.
        const typed = `@hero ${'a'.repeat(2950)}`;
        await expectRefusedBeforeHold((supabase) => startImageGeneration({
          supabase,
          creditSupabase: supabase,
          userId: 'user-1',
          prompt: typed,
          model: 'seedream-5-lite',
          resolution: '2K',
          imageUrls: ['https://cdn.example.com/hero.png'],
          elements: [{ id: 'element-1', displayName: 'Hero bottle', handle: '@hero', storagePath: null, sourceGenerationId: null }],
        }), expect.stringMatching(/^Seedream 5 Lite prompts support up to 2,995 characters, including the [\d,]+ characters that name your references\. Shorten the prompt by [\d,]+ characters?\.$/));
      });

      it('holds Grok Imagine to 5,000 for text alone, where its image-to-image endpoint takes more', async () => {
        const { startImageGeneration } = await import('@/lib/generation-services');
        const long = 'a'.repeat(5001);
        await expectRefusedBeforeHold((supabase) => startImageGeneration({
          supabase, creditSupabase: supabase, userId: 'user-1', prompt: long, model: 'grok-imagine-image',
        }), 'Grok Imagine prompts support up to 5,000 characters.');

        const { supabase } = createSupabaseMock();
        await startImageGeneration({
          supabase,
          creditSupabase: supabase,
          userId: 'user-1',
          prompt: long,
          model: 'grok-imagine-image',
          imageUrls: ['https://cdn.example.com/hero.png'],
        });
        expect(sent[0]).toMatchObject({ model: 'grok-imagine/image-to-image', input: { prompt: long } });
      });

      it('sends a legend past the shared limit to a model that takes more', async () => {
        const { startImageGeneration } = await import('@/lib/generation-services');
        const { supabase } = createSupabaseMock();
        // GPT Image 2 takes 20,000; a legend past 10,000 is still sent.
        const typed = `@hero ${'a'.repeat(GENERATION_PROMPT_MAX_LENGTH - 6)}`;
        await startImageGeneration({
          supabase,
          creditSupabase: supabase,
          userId: 'user-1',
          prompt: typed,
          model: 'gpt-image-2',
          imageUrls: ['https://cdn.example.com/hero.png'],
          elements: [{ id: 'element-1', displayName: 'Hero bottle', handle: '@hero', storagePath: null, sourceGenerationId: null }],
        });
        expect(String(sent[0]?.input?.prompt).length).toBeGreaterThan(GENERATION_PROMPT_MAX_LENGTH);
      });

      it('holds a prompt past the ceiling in the shared words, where no model takes it', async () => {
        const { startImageGeneration } = await import('@/lib/generation-services');
        await expectRefusedBeforeHold((supabase) => startImageGeneration({
          supabase, creditSupabase: supabase, userId: 'user-1', prompt: 'a'.repeat(GENERATION_PROMPT_CEILING + 1), model: 'gpt-image-2',
        }), `Prompts support up to ${GENERATION_PROMPT_CEILING} characters.`);
      });

      it('refuses a template step the same way, before its template hold', async () => {
        const { startImageGeneration } = await import('@/lib/generation-services');
        await expectRefusedBeforeHold((supabase) => startImageGeneration({
          supabase,
          creditSupabase: supabase,
          userId: 'user-1',
          prompt: 'a'.repeat(1001),
          model: 'z-image',
          privateRecipe: true,
          persistInputMedia: false,
          templateContext: { runId: 'run-1', stepId: 'step-image-1' },
        }), 'Z-Image prompts support up to 1,000 characters.');
      });

      it('refuses a catalog run the same way, on the prompt the adapter sends', async () => {
        const { startCatalogGeneration } = await import('@/lib/generation-services');
        const { buildCodeGenerationModelOperations } = await import('@/lib/generation-model-runtime');
        const operation = buildCodeGenerationModelOperations().find((entry) => entry.modelId === 'z-image')!;
        const catalogRun = (supabase: SupabaseClient, prompt: string, compiledPrompt?: string) => startCatalogGeneration({
          supabase,
          creditSupabase: supabase,
          userId: 'user-1',
          operation,
          catalogRevision: 'rev-1',
          prompt,
          ...(compiledPrompt ? { compiledPrompt } : {}),
          settings: { aspectRatio: '1:1' },
          quotedCostCredits: 1,
        });

        await expectRefusedBeforeHold((supabase) => catalogRun(supabase, 'a'.repeat(1001)), 'Z-Image prompts support up to 1,000 characters.');
        // The creator's 900 characters fit; the legend the app adds takes the prompt to 1,002.
        await expectRefusedBeforeHold(
          (supabase) => catalogRun(supabase, 'a'.repeat(900), `legend\n${'a'.repeat(995)}`),
          'Z-Image prompts support up to 1,000 characters, including the 102 characters that name your references. Shorten the prompt by 2 characters.',
        );
      });

      // 2026-12-13: every model's own limit, read again on Kie's pages.
      it('holds a catalog video run to its model’s own figure, above the shared limit or below it', async () => {
        const { startCatalogGeneration } = await import('@/lib/generation-services');
        const { buildCodeGenerationModelOperations } = await import('@/lib/generation-model-runtime');
        const operations = buildCodeGenerationModelOperations();
        const catalogRun = (modelId: string, prompt: string) => (supabase: SupabaseClient) => startCatalogGeneration({
          supabase,
          creditSupabase: supabase,
          userId: 'user-1',
          operation: operations.find((entry) => entry.modelId === modelId)!,
          catalogRevision: 'rev-1',
          prompt,
          settings: {},
          quotedCostCredits: 1,
        });

        // HappyWan takes 20,000, where the shared limit held it to 10,000.
        await expectRefusedBeforeHold(catalogRun('happywan', 'a'.repeat(20001)), 'HappyWan prompts support up to 20,000 characters.');
        await expectRefusedBeforeHold(catalogRun('happywan', 'a'.repeat(GENERATION_PROMPT_CEILING + 1)), `Prompts support up to ${GENERATION_PROMPT_CEILING} characters.`);
        // Hailuo 2.3 takes 3,000 now, where it took 5,000 on 2026-10-20.
        await expectRefusedBeforeHold(catalogRun('hailuo-2.3', 'a'.repeat(3001)), 'Hailuo 2.3 prompts support up to 3,000 characters.');
        // Veo 3.1 documents no limit and keeps the shared one.
        await expectRefusedBeforeHold(catalogRun('veo-3.1', 'a'.repeat(GENERATION_PROMPT_MAX_LENGTH + 1)), `Prompts support up to ${GENERATION_PROMPT_MAX_LENGTH} characters.`);
      });
    });

    describe('a prompt shorter than Kie takes', () => {
      it.each([
        { model: 'seedream-5-pro', prompt: 'abc', message: 'Seedream 5 Pro prompts need at least 4 characters.' },
        { model: 'flux-2-pro', prompt: 'ab', message: 'FLUX.2 Pro prompts need at least 3 characters.' },
      ] as const)('$model refuses "$prompt"', async ({ model, prompt, message }) => {
        const { startImageGeneration } = await import('@/lib/generation-services');
        await expectRefusedBeforeHold((supabase) => startImageGeneration({
          supabase, creditSupabase: supabase, userId: 'user-1', prompt, model,
        }), message);
      });

      it.each([
        { model: 'pixverse-v6', message: 'PixVerse V6 prompts need at least 3 characters.' },
        { model: 'seedance-2', message: 'Seedance 2 prompts need at least 3 characters.' },
        { model: 'seedance-2-fast', message: 'Seedance 2 Fast prompts need at least 3 characters.' },
        { model: 'seedance-2-mini', message: 'Seedance 2 Mini prompts need at least 3 characters.' },
      ] as const)('$model refuses a two-letter prompt', async ({ model, message }) => {
        const { startVideoGeneration } = await import('@/lib/generation-services');
        await expectRefusedBeforeHold((supabase) => startVideoGeneration({
          supabase, creditSupabase: supabase, userId: 'user-1', prompt: 'go', model, duration: 5, aspectRatio: '16:9', resolution: '720p',
        }), message);
      });

      it('starts Seedance 2.5, whose spec sets no minimum, on a two-letter prompt', async () => {
        const { startVideoGeneration } = await import('@/lib/generation-services');
        const { supabase } = createSupabaseMock();
        await startVideoGeneration({
          supabase, creditSupabase: supabase, userId: 'user-1', prompt: 'go', model: 'seedance-2-5', duration: 5, aspectRatio: '16:9', resolution: '720p',
        });
        expect(sent[0]?.input?.prompt).toBe('go');
      });
    });

    describe('a video prompt over its model’s own cap', () => {
      it.each([
        { model: 'kling-3.0-turbo', limit: 2500, message: 'Kling 3 Turbo prompts support up to 2,500 characters.', settings: { resolution: '720p' } },
        { model: 'kling-3.0-video', limit: 2500, message: 'Kling 3.0 Cinematic prompts support up to 2,500 characters.', settings: { mode: 'std' } },
        { model: 'kling-o3', limit: 3072, message: 'Kling O3 prompts support up to 3,072 characters.', settings: { resolution: '720p' } },
        { model: 'grok-imagine-video-1.5', limit: 4096, message: 'Grok Imagine Video 1.5 prompts support up to 4,096 characters.', settings: { resolution: '720p' } },
        { model: 'pixverse-v6', limit: 5000, message: 'PixVerse V6 prompts support up to 5,000 characters.', settings: { resolution: '720p' } },
        { model: 'wan-2.7', limit: 5000, message: 'Wan 2.7 prompts support up to 5,000 characters.', settings: { resolution: '720p' } },
        { model: 'minimax-h3', limit: 7000, message: 'MiniMax H3 prompts support up to 7,000 characters.', settings: { resolution: '768P' } },
      ] as const)('$model is refused past $limit characters and started at it', async (rule) => {
        const { startVideoGeneration } = await import('@/lib/generation-services');
        const run = (supabase: SupabaseClient, prompt: string) => startVideoGeneration({
          supabase,
          creditSupabase: supabase,
          userId: 'user-1',
          prompt,
          model: rule.model,
          duration: 5,
          aspectRatio: '16:9',
          ...rule.settings,
        });

        await expectRefusedBeforeHold((supabase) => run(supabase, 'a'.repeat(rule.limit + 1)), rule.message);

        const { supabase } = createSupabaseMock();
        await run(supabase, 'a'.repeat(rule.limit));
        expect(sent[0]?.input?.prompt).toBe('a'.repeat(rule.limit));
      });

      it('holds each Kling shot to its shot cap and names the shot', async () => {
        const { startVideoGeneration } = await import('@/lib/generation-services');
        const shots = (model: 'kling-3.0-video' | 'kling-o3', second: string) => (supabase: SupabaseClient) => startVideoGeneration({
          supabase,
          creditSupabase: supabase,
          userId: 'user-1',
          prompt: '',
          model,
          isMultiShot: true,
          mode: 'std',
          aspectRatio: '16:9',
          resolution: '720p',
          multiPrompts: [
            { id: 'shot-1', prompt: 'Open on the harbour at dusk.', duration: 3 },
            { id: 'shot-2', prompt: second, duration: 3 },
          ],
        });

        await expectRefusedBeforeHold(shots('kling-3.0-video', 'a'.repeat(501)), 'Shot 2: Kling 3.0 Cinematic shot prompts support up to 500 characters.');
        await expectRefusedBeforeHold(shots('kling-o3', 'a'.repeat(513)), 'Shot 2: Kling O3 shot prompts support up to 512 characters.');

        const { supabase } = createSupabaseMock();
        await shots('kling-3.0-video', 'a'.repeat(500))(supabase);
        await shots('kling-o3', 'a'.repeat(512))(supabase);
        expect(sent).toHaveLength(2);
      });

      it('counts each Kling 3.0 element mention as the 37 characters Kie counts it as', async () => {
        const { startVideoGeneration } = await import('@/lib/generation-services');
        // 479 characters as typed; the mention is 5 of them, and Kie counts it as 37.
        const shot = `${'a'.repeat(473)} @lead`;
        const run = (prompt: string) => (supabase: SupabaseClient) => startVideoGeneration({
          supabase,
          creditSupabase: supabase,
          userId: 'user-1',
          prompt: '',
          model: 'kling-3.0-video',
          isMultiShot: true,
          mode: 'std',
          aspectRatio: '16:9',
          multiPrompts: [{ id: 'shot-1', prompt, duration: 5 }],
          klingVideoElements: [{ url: 'https://cdn.example.com/lead.mp4', handle: '@lead', displayName: 'Lead' }],
        });

        expect(shot).toHaveLength(479);
        await expectRefusedBeforeHold(
          run(shot),
          'Shot 1: Kling 3.0 Cinematic shot prompts support up to 500 characters, counting each video element mention as 37.',
        );

        const { supabase } = createSupabaseMock();
        await run(`${'a'.repeat(462)} @lead`)(supabase);
        expect(sent).toHaveLength(1);
      });
    });

    // Both creators leave the main prompt empty in multi-shot mode, and Kie's three O3
    // endpoints require a prompt with something in it.
    it('sends Kling O3 the first shot’s prompt when a multi-shot run has none of its own', async () => {
      const { startVideoGeneration } = await import('@/lib/generation-services');
      const { supabase } = createSupabaseMock();
      const multiShot = (prompt: string) => startVideoGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt,
        model: 'kling-o3',
        isMultiShot: true,
        aspectRatio: '16:9',
        resolution: '720p',
        multiPrompts: [
          { id: 'shot-1', prompt: '  Open on the harbour at dusk.  ', duration: 3 },
          { id: 'shot-2', prompt: 'Cut to the lighthouse.', duration: 2 },
        ],
      });

      await multiShot('');
      await multiShot('   ');
      await multiShot('A fishing town wakes up.');

      expect(sent.map((body) => body.input?.prompt)).toEqual([
        'Open on the harbour at dusk.',
        'Open on the harbour at dusk.',
        'A fishing town wakes up.',
      ]);
      expect(sent[0]?.input?.multi_prompt).toEqual([
        { prompt: 'Open on the harbour at dusk.', duration: 3 },
        { prompt: 'Cut to the lighthouse.', duration: 2 },
      ]);
    });

    // kling-3.0-omni/image-to-video: "for image-to-video single-shot, aspect_ratio must be auto".
    it('sends Kling O3 aspect ratio "auto" for a single-shot start frame, and the chosen ratio otherwise', async () => {
      const { startVideoGeneration } = await import('@/lib/generation-services');
      const { supabase } = createSupabaseMock();
      const o3 = (overrides: Partial<Parameters<typeof startVideoGeneration>[0]>) => startVideoGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'The lantern flickers on.',
        model: 'kling-o3',
        duration: 5,
        aspectRatio: '9:16',
        resolution: '720p',
        ...overrides,
      });

      await o3({ startImageUrl: 'https://cdn.example.com/start.jpg' });
      await o3({});
      await o3({
        prompt: '',
        startImageUrl: 'https://cdn.example.com/start.jpg',
        isMultiShot: true,
        multiPrompts: [{ id: 'shot-1', prompt: 'The lantern flickers on.', duration: 5 }],
      });
      await o3({ imageUrls: ['https://cdn.example.com/look.jpg'], referenceMode: 'elements', aspectRatio: '1:1' });

      expect(sent.map((body) => [body.model, body.input?.aspect_ratio])).toEqual([
        ['kling-3.0-omni/image-to-video', 'auto'],
        ['kling-3.0-omni/text-to-video', '9:16'],
        ['kling-3.0-omni/image-to-video', '9:16'],
        ['kling-3.0-omni/reference-to-video', '1:1'],
      ]);
    });

    // ideogram/character and ideogram/v3-remix type num_images as a string enum '1'..'4'.
    it('sends Ideogram num_images as the string its specs enumerate', async () => {
      const { startImageGeneration } = await import('@/lib/generation-services');
      const { supabase } = createSupabaseMock();
      const ideogram = (model: 'ideogram-character' | 'ideogram-v3', imageUrls: string[]) => startImageGeneration({
        supabase,
        creditSupabase: supabase,
        userId: 'user-1',
        prompt: 'A bold typographic launch poster.',
        model,
        qualityMode: 'balanced',
        imageUrls,
      });

      await ideogram('ideogram-character', ['https://cdn.example.com/character.png']);
      await ideogram('ideogram-v3', ['https://cdn.example.com/look.png']);
      await ideogram('ideogram-v3', []);

      expect(sent[0]).toMatchObject({ model: 'ideogram/character', input: { num_images: '1' } });
      expect(sent[1]).toMatchObject({ model: 'ideogram/v3-remix', input: { num_images: '1' } });
      expect(sent[2]?.model).toBe('ideogram/v3-text-to-image');
      expect(sent[2]?.input).not.toHaveProperty('num_images');
    });

    // return_last_frame is `deprecated: true` for Seedance 2 and Fast, absent from Mini's
    // spec, and still listed for 2.5, 2.6, 2.5 Flash and 2.6 Flash.
    it('sends return_last_frame to Seedance 2.5, 2.6, 2.5 Flash and 2.6 Flash only', async () => {
      const { startVideoGeneration } = await import('@/lib/generation-services');
      const { supabase } = createSupabaseMock();
      for (const model of ['seedance-2', 'seedance-2-fast', 'seedance-2-mini', 'seedance-2-5', 'seedance-2-6', 'seedance-2-5-flash', 'seedance-2-6-flash'] as const) {
        await startVideoGeneration({
          supabase, creditSupabase: supabase, userId: 'user-1', prompt: 'A slow push-in on the stage.', model, duration: 5, aspectRatio: '16:9', resolution: '720p',
        });
      }

      expect(sent.map((body) => [body.model, body.input?.return_last_frame])).toEqual([
        ['bytedance/seedance-2', undefined],
        ['bytedance/seedance-2-fast', undefined],
        ['bytedance/seedance-2-mini', undefined],
        ['bytedance/seedance-2-5', false],
        ['bytedance/seedance-2-6', false],
        ['bytedance/seedance-2-5-flash', false],
        ['bytedance/seedance-2-6-flash', false],
      ]);
      expect(sent.slice(0, 3).every((body) => !Object.hasOwn(body.input ?? {}, 'return_last_frame'))).toBe(true);
    });

    // kling-2.6/motion-control and kling-3.0/motion-control: "duration must be between 3 to 30 seconds".
    describe('a motion reference clip under 3 seconds', () => {
      const motion = (overrides: Partial<Parameters<typeof import('@/lib/generation-services').startMotionGeneration>[0]> = {}) => async (supabase: SupabaseClient) => {
        const { startMotionGeneration } = await import('@/lib/generation-services');
        return startMotionGeneration({
          supabase,
          creditSupabase: supabase,
          userId: 'user-1',
          prompt: '',
          model: 'kling-2.6',
          referenceVideoUrl: 'https://cdn.example.com/reference.mp4',
          characterImageUrl: 'https://cdn.example.com/character.png',
          duration: 3,
          ...overrides,
        });
      };

      it('is refused by its measured length', async () => {
        await expectRefusedBeforeHold(
          motion({ referenceVideoSeconds: 2.47 }),
          'Kling 2.6 reference video must be at least 3 seconds long. The reference video runs 2.4 seconds.',
        );
        await expectRefusedBeforeHold(
          motion({ model: 'kling-3.0', mode: '1080p', referenceVideoSeconds: 1.2, duration: 2 }),
          'Kling 3.0 reference video must be at least 3 seconds long. The reference video runs 1.2 seconds.',
        );
      });

      it('is refused by the whole seconds it is priced at, when that is all the caller knows', async () => {
        await expectRefusedBeforeHold(
          motion({ duration: 2 }),
          'Kling 2.6 reference video must be at least 3 seconds long.',
        );
      });

      it('starts at 3 seconds', async () => {
        const { supabase } = createSupabaseMock();
        await motion({ referenceVideoSeconds: 3 })(supabase);
        expect(sent).toHaveLength(1);
      });
    });

    describe('a reference clip or track shorter than Kie takes', () => {
      const SHORT_CLIP = { kind: 'video' as const, label: 'Dance clip', storagePath: null, sourceGenerationId: null };
      const SHORT_TRACK = { kind: 'audio' as const, label: 'Beat', storagePath: null, sourceGenerationId: null };
      const references = (
        model: 'seedance-2' | 'seedance-2-5' | 'minimax-h3' | 'wan-2.7',
        { videoSeconds, audioSeconds }: { videoSeconds?: number; audioSeconds?: number },
      ) => async (supabase: SupabaseClient) => {
        const { startVideoGeneration } = await import('@/lib/generation-services');
        return startVideoGeneration({
          supabase,
          creditSupabase: supabase,
          userId: 'user-1',
          prompt: 'Follow the dance in the clip.',
          model,
          duration: 5,
          aspectRatio: '16:9',
          resolution: model === 'minimax-h3' ? '768P' : '720p',
          referenceMode: 'elements',
          imageUrls: ['https://cdn.example.com/look.png'],
          ...(videoSeconds === undefined ? {} : {
            referenceVideoUrls: ['https://cdn.example.com/dance.mp4'],
            referenceVideos: [{ ...SHORT_CLIP, durationSeconds: videoSeconds }],
          }),
          ...(audioSeconds === undefined ? {} : {
            referenceAudioUrls: ['https://cdn.example.com/beat.mp3'],
            referenceAudios: [{ ...SHORT_TRACK, durationSeconds: audioSeconds }],
          }),
        });
      };

      it.each([
        { model: 'seedance-2', videoSeconds: 1.5, message: 'Seedance 2 reference videos must be at least 2 seconds long. Dance clip runs 1.5 seconds.' },
        { model: 'seedance-2-5', audioSeconds: 1.9, message: 'Seedance 2.5 reference audio must be at least 2 seconds long. Beat runs 1.9 seconds.' },
        { model: 'minimax-h3', videoSeconds: 1, message: 'MiniMax H3 reference videos must be at least 2 seconds long. Dance clip runs 1 second.' },
        { model: 'minimax-h3', audioSeconds: 1.4, message: 'MiniMax H3 reference audio must be at least 2 seconds long. Beat runs 1.4 seconds.' },
        { model: 'wan-2.7', audioSeconds: 0.6, message: 'Wan 2.7 reference audio must be at least 1 second long. Beat runs 0.6 seconds.' },
      ] as const)('$model: $message', async (rule) => {
        await expectRefusedBeforeHold(references(rule.model, rule), rule.message);
      });

      it('starts at the minimum, and when the length is not known', async () => {
        const { supabase } = createSupabaseMock();
        await references('seedance-2', { videoSeconds: 2, audioSeconds: 2 })(supabase);
        await references('wan-2.7', { audioSeconds: 1 })(supabase);
        // The legacy routes measure nothing; the provider stays the judge there.
        const { startVideoGeneration } = await import('@/lib/generation-services');
        await startVideoGeneration({
          supabase,
          creditSupabase: supabase,
          userId: 'user-1',
          prompt: 'Follow the dance in the clip.',
          model: 'seedance-2',
          duration: 5,
          aspectRatio: '16:9',
          resolution: '720p',
          referenceMode: 'elements',
          referenceVideoUrls: ['https://cdn.example.com/dance.mp4'],
        });
        expect(sent).toHaveLength(3);
      });

      // kling-3.0/video: "Video duration should be at least 3 seconds".
      it('refuses a Kling 3.0 video element under 3 seconds', async () => {
        const { startVideoGeneration } = await import('@/lib/generation-services');
        const element = (durationSeconds: number) => (supabase: SupabaseClient) => startVideoGeneration({
          supabase,
          creditSupabase: supabase,
          userId: 'user-1',
          prompt: 'Replace the background motion with @reference_dancer.',
          model: 'kling-3.0-video',
          duration: 5,
          aspectRatio: '16:9',
          mode: 'std',
          klingVideoElements: [{
            url: 'https://cdn.example.com/ref-dancer.mp4',
            handle: '@reference_dancer',
            displayName: 'Reference dancer',
            durationSeconds,
          }],
        });

        await expectRefusedBeforeHold(
          element(2.4),
          'Kling 3.0 Cinematic video elements must be at least 3 seconds long. Reference dancer runs 2.4 seconds.',
        );
        const { supabase } = createSupabaseMock();
        await element(3)(supabase);
        expect(sent).toHaveLength(1);
      });
    });
  });
});
