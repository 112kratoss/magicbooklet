import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  catalogRunInputFacts,
  GENERATION_PROMPT_CEILING,
  GENERATION_PROMPT_MAX_LENGTH,
  MOTION_PROMPT_MAX_LENGTH,
} from '../../ugc-mobile/lib/model-catalog/protocol';
import { exposedPostOf, remixSourceTables } from '@/__tests__/fixtures/remix-source-rows';
import { SOURCE_NOT_FOUND, SourceGenerationValidationError } from '@/lib/source-generation';
import { createStoredRows } from '@/__tests__/fixtures/stored-rows';
import { setBackendLogSink, type BackendLogRecord } from '@/lib/backend-logger';
import type { GenerationModelQuoteInput } from '@/lib/generation-model-catalog';
import { GenerationModelCatalogSchemaUnavailableError } from '@/lib/generation-model-catalog-store';
import { GenerationServiceError } from '@/lib/generation-services';
import {
  ReferenceDurationChangedError,
  UnifiedGenerationRequestError,
  buildUnifiedGenerationQuoteInput,
  buildUnifiedGenerationQuoteInputForCatalog,
  dispatchCatalogGenerationAdapter,
  durationBoundInputSlots,
  loadUnifiedGenerationCatalog,
  parseUnifiedGenerationRequest,
  resolveBillableInputDurations,
  startUnifiedGenerationForRoute,
} from '@/lib/unified-generation-start-service';

// Whether each Seedance asset id a run sends may run for its caller (owner, 2026-11-04), allowed here:
// asked in seedance-asset-provenance.test.ts and generation-services.test.ts.
vi.mock('@/lib/seedance-asset-provenance', () => ({
  checkSeedanceAssetsUsable: async () => ({ ok: true }),
}));

describe('unified generation start service', () => {
  it('requires the client catalog revision and keeps model IDs open-ended', () => {
    expect(() => parseUnifiedGenerationRequest({
      kind: 'video',
      modelId: 'remotely-published-model',
      settings: {},
    })).toThrow(UnifiedGenerationRequestError);

    expect(parseUnifiedGenerationRequest({
      kind: 'video',
      modelId: 'remotely-published-model',
      catalogRevision: 'release-revision-2',
      settings: { resolution: '1080p' },
    })).toMatchObject({
      modelId: 'remotely-published-model',
      catalogRevision: 'release-revision-2',
    });
  });

  it('reads the price the caller was shown, and refuses one that is not a whole number of credits', () => {
    const body = { kind: 'video', modelId: 'seedance-2', catalogRevision: 'release-revision-2', settings: {} };
    expect(parseUnifiedGenerationRequest({ ...body, expectedCostCredits: 80 }).expectedCostCredits).toBe(80);
    expect(parseUnifiedGenerationRequest({ ...body, expectedCostCredits: 0 }).expectedCostCredits).toBe(0);
    // An app from before the field sends nothing, and is priced and charged as before.
    expect(parseUnifiedGenerationRequest(body).expectedCostCredits).toBeNull();
    expect(parseUnifiedGenerationRequest({ ...body, expectedCostCredits: null }).expectedCostCredits).toBeNull();

    for (const malformed of ['80', -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1, true, {}]) {
      let refusal: unknown = null;
      try {
        parseUnifiedGenerationRequest({ ...body, expectedCostCredits: malformed });
      } catch (error) {
        refusal = error;
      }
      expect(refusal, String(malformed)).toBeInstanceOf(UnifiedGenerationRequestError);
      expect(refusal, String(malformed)).toMatchObject({
        status: 422,
        fieldErrors: { expectedCostCredits: expect.any(String) },
      });
    }
  });

  it('derives slot counts and reference-video duration metadata from assets', () => {
    const parsed = parseUnifiedGenerationRequest({
      kind: 'video',
      modelId: 'seedance-2',
      catalogRevision: 'seedance-release',
      settings: { duration: 7, resolution: '4k' },
      inputs: [
        {
          slot: 'videoReferences',
          kind: 'video',
          url: 'uploads/user/reference-1.mp4',
          durationSeconds: 4.25,
        },
        {
          slot: 'videoReferences',
          kind: 'video',
          url: 'uploads/user/reference-2.mp4',
          durationSeconds: 2.75,
        },
      ],
    });

    expect(buildUnifiedGenerationQuoteInput(parsed)).toMatchObject({
      inputCounts: { videos: 2 },
      inputMetadata: {
        slots: {
          videoReferences: {
            count: 2,
            durationsSeconds: [4.25, 2.75],
          },
        },
        referenceVideoDurationsSeconds: [4.25, 2.75],
      },
    });
  });

  it('reads from a run body every input fact the app priced it with', () => {
    // The app asks for a run's price with catalogRunQuoteInput of the run it is about to
    // send; this start quotes the run with the same function after parsing its JSON body.
    // Parsing keeps every fact the app counted: inputs sent by asset id alone, a clip of
    // no measured length, a zero-second one. A Wan 2.7 start frame beside five references
    // is a sixth image here, as in the app's quote.
    const appInputs = [
      ...[1, 2, 3, 4, 5].map((index) => ({
        slot: 'imageReferences',
        kind: 'image' as const,
        url: `https://cdn.example.com/look-${index}.png`,
        storagePath: `uploads/user/look-${index}.png`,
        label: `Look ${index}`,
        handle: `@look_${index}`,
        durationSeconds: null,
        sourceGenerationId: null,
      })),
      { slot: 'startFrame', kind: 'image' as const, url: 'https://cdn.example.com/doorstep.png', storagePath: null, label: 'Doorstep', handle: null, durationSeconds: null, sourceGenerationId: null },
      { slot: 'videoReferences', kind: 'video' as const, url: 'https://cdn.example.com/walk.mp4', storagePath: null, label: 'Walk', handle: '@walk', durationSeconds: 0, sourceGenerationId: null },
      { slot: 'videoReferences', kind: 'video' as const, url: 'https://cdn.example.com/turn.mp4', assetId: 'asset-turn', storagePath: null, label: 'Turn', handle: '@turn', durationSeconds: 4.5, sourceGenerationId: null },
      { slot: 'characters', kind: 'character' as const, url: null, assetId: 'character-1', storagePath: null, label: 'Hero', handle: null, durationSeconds: null, sourceGenerationId: null },
      { slot: 'preparedVoices', kind: 'preparedVoice' as const, url: null, assetId: 'voice-1', storagePath: null, label: 'Narrator', handle: null, durationSeconds: null, sourceGenerationId: null },
    ];
    const body = {
      kind: 'video',
      modelId: 'wan-2.7',
      catalogRevision: 'wan-release',
      settings: { referenceMode: 'elements' },
      prompt: 'The product turns on the doorstep.',
      inputs: appInputs,
      sourceGenerationId: null,
    };
    const input = buildUnifiedGenerationQuoteInput(parseUnifiedGenerationRequest(JSON.parse(JSON.stringify(body))));

    expect({ inputCounts: input.inputCounts, inputMetadata: input.inputMetadata }).toEqual(catalogRunInputFacts(appInputs));
    expect(input.inputCounts).toEqual({ images: 6, videos: 2, audios: 0, preparedAudios: 1, characters: 1 });
    expect(input.inputMetadata).toEqual({
      slots: {
        imageReferences: { count: 5 },
        startFrame: { count: 1 },
        videoReferences: { count: 2, durationsSeconds: [0, 4.5] },
        characters: { count: 1 },
        preparedVoices: { count: 1 },
      },
      referenceVideoDurationsSeconds: [0, 4.5],
    });
  });

  it('counts a slot named after a built-in as a slot of that name, and changes no built-in', () => {
    // Slot names come from the request body, and `constructor` or `toString` pass the slot
    // pattern: counted in a plain object, each read the built-in it shadows and wrote onto it
    // (`Object.count`, a `durationsSeconds` list on Object that grew with every start).
    const parsed = parseUnifiedGenerationRequest({
      kind: 'video',
      modelId: 'remotely-published-model',
      catalogRevision: 'release-revision-2',
      settings: {},
      inputs: [
        { slot: 'constructor', kind: 'video', url: 'https://cdn.example.com/a.mp4', durationSeconds: 2 },
        { slot: 'toString', kind: 'video', url: 'https://cdn.example.com/b.mp4', durationSeconds: 3 },
      ],
    });
    const input = buildUnifiedGenerationQuoteInput(parsed);

    expect(Object.hasOwn(Object, 'count')).toBe(false);
    expect(Object.hasOwn(Object, 'durationsSeconds')).toBe(false);
    expect(Object.hasOwn(Object.prototype.toString, 'count')).toBe(false);
    expect(Object.entries(input.inputMetadata?.slots ?? {})).toEqual([
      ['constructor', { count: 1, durationsSeconds: [2] }],
      ['toString', { count: 1, durationsSeconds: [3] }],
    ]);
  });

  it('uses only the authoritative v1 release during the rolling v2 publication window', async () => {
    const snapshot = {
      catalog: {
        schemaVersion: 1,
        revision: 'catalog-v1',
        defaults: { image: null, video: 'seedance-2', motion: null },
        models: [],
      },
      operations: new Map(),
      source: 'database' as const,
      releaseId: 'release-v1',
      releaseSchemaVersion: 1,
    };
    const loadCatalog = vi.fn()
      .mockRejectedValueOnce(new GenerationModelCatalogSchemaUnavailableError(2, 1))
      .mockResolvedValueOnce(snapshot);

    await expect(loadUnifiedGenerationCatalog(loadCatalog, 'mobile')).resolves.toBe(snapshot);
    expect(loadCatalog).toHaveBeenNthCalledWith(1, { platform: 'mobile', schemaVersion: 2 });
    expect(loadCatalog).toHaveBeenNthCalledWith(2, { platform: 'mobile', schemaVersion: 1 });

    const parsed = parseUnifiedGenerationRequest({
      kind: 'video',
      modelId: 'seedance-2',
      catalogRevision: 'catalog-v1',
      settings: { referenceMode: 'elements', duration: 7, resolution: '720p' },
      inputs: [{
        slot: 'videoReferences',
        kind: 'video',
        url: 'uploads/user/reference.mp4',
        durationSeconds: 3,
      }],
    });
    expect(buildUnifiedGenerationQuoteInputForCatalog(parsed, snapshot)).toMatchObject({
      schemaVersion: 1,
      inputMetadata: {
        referenceVideoDurationsSeconds: [3],
      },
    });
    expect(buildUnifiedGenerationQuoteInputForCatalog(parsed, snapshot).inputMetadata?.slots)
      .toBeUndefined();
  });

  it('does not fall back when the authoritative catalog fails for another reason', async () => {
    const loadCatalog = vi.fn().mockRejectedValue(new Error('database unavailable'));

    await expect(loadUnifiedGenerationCatalog(loadCatalog, 'web'))
      .rejects.toThrow('database unavailable');
    expect(loadCatalog).toHaveBeenCalledTimes(1);
  });

  it('dispatches a catalog-only model through the generic allowlisted adapter', async () => {
    const startCatalog = vi.fn(async () => ({
      predictionId: 'provider-task-1',
      generationId: 'generation-1',
      remainingCredits: 90,
      cost: 10,
    }));
    const startImage = vi.fn();
    const startVideo = vi.fn();
    const startMotion = vi.fn();
    const request = parseUnifiedGenerationRequest({
      kind: 'video',
      modelId: 'catalog-only-video',
      catalogRevision: 'catalog-v2',
      prompt: 'A lighthouse in a storm',
      settings: { duration: 5 },
    });

    const result = await dispatchCatalogGenerationAdapter({
      request,
      quote: {
        modelId: 'catalog-only-video',
        catalogRevision: 'catalog-v2',
        normalizedSettings: { duration: 5 },
        costCredits: 10,
      },
      operation: {
        modelId: 'catalog-only-video',
        kind: 'video',
        adapterKey: 'kie-task-v1',
        providerModelMap: { default: 'provider/catalog-only-video' },
        adapterConfig: {
          settings: {
            duration: { field: 'duration', transform: 'integer' },
          },
        },
        pricingStrategy: 'flat',
        pricingConfig: { credits: 10 },
        validationStrategy: 'descriptor-rules-v1',
        validationConfig: {},
        verificationConfig: {},
      },
      supabase: {} as never,
      adminSupabase: {} as never,
      userId: 'user-1',
      clientRequestKeyHash: 'request-hash',
      sourceGenerationId: null,
      resolvedMediaSources: new Map([['https://cdn.example.com/clip.mp4', 'https://cdn.example.com/clip.mp4?token=measured']]),
      dependencies: {
        startCatalog,
        startImage,
        startVideo,
        startMotion,
      },
    });

    expect(result).toMatchObject({
      predictionId: 'provider-task-1',
      cost: 10,
    });
    expect(startCatalog).toHaveBeenCalledWith(expect.objectContaining({
      operation: expect.objectContaining({
        modelId: 'catalog-only-video',
        adapterKey: 'kie-task-v1',
      }),
      quotedCostCredits: 10,
      // The links the run was priced on, which the start reuses.
      resolvedMediaSources: new Map([['https://cdn.example.com/clip.mp4', 'https://cdn.example.com/clip.mp4?token=measured']]),
    }));
    expect(startImage).not.toHaveBeenCalled();
    expect(startVideo).not.toHaveBeenCalled();
    expect(startMotion).not.toHaveBeenCalled();
  });

  it('groups subjectImages slot assets into Kling O3 named subjects by handle', async () => {
    const startVideo = vi.fn(async () => ({
      predictionId: 'provider-task-o3',
      generationId: 'generation-o3',
      remainingCredits: 10,
      cost: 70,
    }));
    const request = parseUnifiedGenerationRequest({
      kind: 'video',
      modelId: 'kling-o3',
      catalogRevision: 'catalog-v2',
      prompt: '@hero lifts the serum and smiles.',
      settings: { duration: 5, resolution: '720p', referenceMode: 'subjects' },
      inputs: [
        { slot: 'subjectImages', kind: 'image', url: 'https://cdn.example.com/hero-a.jpg', label: 'Hero creator', handle: '@hero' },
        { slot: 'subjectImages', kind: 'image', url: 'https://cdn.example.com/hero-b.jpg', label: 'Hero creator', handle: '@hero', storagePath: 'uploads/user/hero-b.jpg' },
      ],
    });

    await dispatchCatalogGenerationAdapter({
      request,
      quote: {
        modelId: 'kling-o3',
        catalogRevision: 'catalog-v2',
        normalizedSettings: { duration: 5, resolution: '720p', referenceMode: 'subjects' },
        costCredits: 70,
      },
      operation: {
        modelId: 'kling-o3',
        kind: 'video',
        adapterKey: 'video-v1',
        providerModelMap: {},
        adapterConfig: {},
        pricingStrategy: 'flat',
        pricingConfig: { credits: 70 },
        validationStrategy: 'descriptor-rules-v1',
        validationConfig: {},
        verificationConfig: {},
      },
      supabase: {} as never,
      adminSupabase: {} as never,
      userId: 'user-1',
      clientRequestKeyHash: 'request-hash',
      sourceGenerationId: null,
      dependencies: {
        startCatalog: vi.fn(),
        startImage: vi.fn(),
        startVideo,
        startMotion: vi.fn(),
      },
    });

    expect(startVideo).toHaveBeenCalledWith(expect.objectContaining({
      model: 'kling-o3',
      klingSubjects: [
        {
          handle: '@hero',
          displayName: 'Hero creator',
          images: [
            { url: 'https://cdn.example.com/hero-a.jpg', storagePath: null },
            { url: 'https://cdn.example.com/hero-b.jpg', storagePath: 'uploads/user/hero-b.jpg' },
          ],
        },
      ],
      // Subject images never leak into the flat reference mappings.
      imageUrls: [],
      elements: [],
      elementImageUrls: [],
    }));
  });

  // The legacy video start takes clips and tracks as URLs. Handed only those, it
  // had nothing to keep them by, and a remix of the run lost its reference clip.
  it('tells the video start what each reference clip and track is, beside its URL', async () => {
    const startVideo = vi.fn(async () => ({
      predictionId: 'provider-task-seedance',
      generationId: 'generation-seedance',
      remainingCredits: 10,
      cost: 90,
    }));
    const request = parseUnifiedGenerationRequest({
      kind: 'video',
      modelId: 'seedance-2',
      catalogRevision: 'catalog-v2',
      prompt: 'Change the first person in the reference video to @ali.',
      settings: { duration: 12, resolution: '480p', referenceMode: 'elements' },
      inputs: [
        { slot: 'imageReferences', kind: 'image', url: 'https://signed.example.com/ali.png', label: 'Ali', handle: '@ali', storagePath: 'uploads/user-1/ali.png' },
        { slot: 'videoReferences', kind: 'video', url: 'https://signed.example.com/dance.mp4', label: 'Dance clip', handle: '@dance', storagePath: 'uploads/user-1/dance.mp4', durationSeconds: 9 },
        { slot: 'audioReferences', kind: 'audio', url: 'https://signed.example.com/beat.mp3', label: 'Beat', storagePath: 'uploads/user-1/beat.mp3', sourceGenerationId: 'generation-0' },
      ],
    });

    await dispatchCatalogGenerationAdapter({
      request,
      quote: {
        modelId: 'seedance-2',
        catalogRevision: 'catalog-v2',
        normalizedSettings: { duration: 12, resolution: '480p', referenceMode: 'elements' },
        costCredits: 90,
      },
      operation: {
        modelId: 'seedance-2',
        kind: 'video',
        adapterKey: 'video-v1',
        providerModelMap: {},
        adapterConfig: {},
        pricingStrategy: 'flat',
        pricingConfig: { credits: 90 },
        validationStrategy: 'descriptor-rules-v1',
        validationConfig: {},
        verificationConfig: {},
      },
      supabase: {} as never,
      adminSupabase: {} as never,
      userId: 'user-1',
      clientRequestKeyHash: 'request-hash',
      sourceGenerationId: null,
      dependencies: {
        startCatalog: vi.fn(),
        startImage: vi.fn(),
        startVideo,
        startMotion: vi.fn(),
      },
    });

    expect(startVideo).toHaveBeenCalledWith(expect.objectContaining({
      referenceVideoUrls: ['https://signed.example.com/dance.mp4'],
      referenceVideos: [{ kind: 'video', label: 'Dance clip', storagePath: 'uploads/user-1/dance.mp4', sourceGenerationId: null, durationSeconds: 9, handle: '@dance' }],
      referenceAudioUrls: ['https://signed.example.com/beat.mp3'],
      referenceAudios: [{ kind: 'audio', label: 'Beat', storagePath: 'uploads/user-1/beat.mp3', sourceGenerationId: 'generation-0', durationSeconds: null }],
    }));
  });

  it('rate limits before resolving the remix source, and still answers a run its key has made', async () => {
    // Grants on generations only allow service-role reads of is_public, so the
    // route must hand resolveSource the admin client — passing the user client
    // is the regression that broke every remix-sourced start in production.
    const userSupabase = { label: 'user-client' };
    let made: Record<string, unknown> | null = null;
    const adminSupabase = {
      rpc: async () => ({ data: 'claimed', error: null }),
      from: (table: string) => {
        const read = { select: () => read, eq: () => read, maybeSingle: async () => ({ data: table === 'generations' ? made : { credits: 90 }, error: null }) };
        return read;
      },
    };
    const rateLimitStop = new Error('too-many-starts');

    const snapshot = {
      catalog: {
        schemaVersion: 2,
        revision: 'catalog-v2',
        defaults: { image: null, video: 'catalog-only-video', motion: null },
        models: [],
      },
      operations: new Map([['catalog-only-video', {
        modelId: 'catalog-only-video',
        kind: 'video',
        adapterKey: 'kie-task-v1',
        providerModelMap: { default: 'provider/catalog-only-video' },
        adapterConfig: {},
        pricingStrategy: 'flat',
        pricingConfig: { credits: 10 },
        validationStrategy: 'descriptor-rules-v1',
        validationConfig: {},
        verificationConfig: {},
      }]]),
      source: 'database' as const,
      releaseId: 'release-v2',
      releaseSchemaVersion: 2,
    };
    // Typed as a tuple so the argument assertions below can index it.
    const resolveSource = vi.fn(async (..._args: [unknown, string, unknown]) => {
      void _args;
      return null;
    });

    const ask = () => startUnifiedGenerationForRoute(
      {
        request: new Request('http://localhost/api/generations', { headers: { 'Idempotency-Key': 'press-1' } }),
        body: {
          kind: 'video',
          modelId: 'catalog-only-video',
          catalogRevision: 'catalog-v2',
          prompt: 'A lighthouse in a storm',
          settings: { duration: 5 },
          sourceGenerationId: '3f8f0c70-9a54-4f6e-8f5a-1c2d3e4f5a6b',
        },
        userId: 'user-1',
        callerIsGuest: false,
        supabase: userSupabase as never,
        adminSupabase: adminSupabase as never,
      },
      {
        loadCatalog: vi.fn(async () => snapshot) as never,
        quoteModel: vi.fn(() => ({
          modelId: 'catalog-only-video',
          catalogRevision: 'catalog-v2',
          normalizedSettings: { duration: 5 },
          costCredits: 10,
        })) as never,
        resolveSource,
        enforceRateLimit: vi.fn(async () => {
          throw rateLimitStop;
        }) as never,
      },
    );

    await expect(ask()).rejects.toBe(rateLimitStop);
    // Its answer was lost, and the client asks again at a bad moment: turned away, it would start, and pay for, a second.
    made = { id: 'generation-1', prediction_id: 'original-task', status: 'processing', cost: 10 };
    await expect(ask()).resolves.toMatchObject({ predictionId: 'original-task', idempotentReplay: true });
    expect(resolveSource).not.toHaveBeenCalled();
  });
});

describe('reference lengths a caller reports', () => {
  const REFERENCE_URL = 'https://media.example.supabase.co/storage/v1/object/sign/generation_inputs/user-1/reference.mp4?token=signed';
  const CHARACTER_URL = 'https://media.example.supabase.co/storage/v1/object/sign/generation_inputs/user-1/character.png?token=signed';

  const SEEDANCE_OPERATION = {
    modelId: 'seedance-2',
    kind: 'video' as const,
    adapterKey: 'video-v1' as const,
    providerModelMap: {},
    adapterConfig: {},
    pricingStrategy: 'reference-adjustment' as const,
    pricingConfig: {
      unit: 'second',
      settingKey: 'resolution',
      durationSettingKey: 'duration',
      referenceDurationSlots: ['videoReferences'],
      rounding: 'ceil',
      rates: { noReference: { '720p': 8 }, withReference: { '720p': 10 } },
    },
    validationStrategy: 'descriptor-rules-v1' as const,
    validationConfig: {},
    verificationConfig: {},
  };

  const MOTION_OPERATION = {
    ...SEEDANCE_OPERATION,
    modelId: 'kling-2.6',
    kind: 'motion' as const,
    adapterKey: 'motion-v1' as const,
    pricingStrategy: 'per-second' as const,
    pricingConfig: { durationSettingKey: 'duration', rate: 10 },
  };

  function seedanceBody(durationSeconds: number | null) {
    return {
      kind: 'video',
      modelId: 'seedance-2',
      catalogRevision: 'catalog-v2',
      prompt: 'Follow the reference motion.',
      settings: { duration: 5, resolution: '720p' },
      inputs: [{ slot: 'videoReferences', kind: 'video', url: REFERENCE_URL, durationSeconds }],
    };
  }

  function motionBody(duration: number, durationSeconds: number) {
    return {
      kind: 'motion',
      modelId: 'kling-2.6',
      catalogRevision: 'catalog-v2',
      prompt: '',
      settings: { duration, resolution: '720p', characterOrientation: 'video' },
      inputs: [
        {
          slot: 'characterImage',
          kind: 'image',
          url: CHARACTER_URL,
          label: 'Character image',
          storagePath: 'generation_inputs/user-1/character.png',
          sourceGenerationId: 'generation-0',
        },
        {
          slot: 'referenceVideo',
          kind: 'video',
          url: REFERENCE_URL,
          durationSeconds,
          label: 'Reference video',
          storagePath: 'generation_inputs/user-1/reference.mp4',
          sourceGenerationId: 'generation-0',
        },
      ],
    };
  }

  /** Prices the way reference-adjustment does: (output + reference seconds) x rate. */
  function referencePricedQuote(input: GenerationModelQuoteInput) {
    const referenceSeconds = (input.inputMetadata?.referenceVideoDurationsSeconds ?? [])
      .reduce((total, seconds) => total + seconds, 0);
    return {
      modelId: input.modelId,
      catalogRevision: 'catalog-v2',
      normalizedSettings: input.settings ?? {},
      costCredits: Math.ceil((Number(input.settings?.duration ?? 0) + referenceSeconds) * 10),
    };
  }

  /** Prices the way a per-second motion model does: its duration setting x rate. */
  function durationPricedQuote(input: GenerationModelQuoteInput) {
    return {
      modelId: input.modelId,
      catalogRevision: 'catalog-v2',
      normalizedSettings: input.settings ?? {},
      costCredits: Number(input.settings?.duration ?? 0) * 10,
    };
  }

  /** Just enough of the service client for the idempotent start: a claim, a lock, and the replay lookup. */
  function createAdminClient(existingGeneration: Record<string, unknown> | null) {
    return {
      rpc: vi.fn(async (fn: string) => (
        fn === 'claim_generation_start_request'
          ? { data: 'claimed', error: null }
          : { data: true, error: null }
      )),
      from: vi.fn((table: string) => {
        const builder = {
          select: () => builder,
          eq: () => builder,
          maybeSingle: async () => ({
            data: table === 'generations' ? existingGeneration : { credits: 90 },
            error: null,
          }),
        };
        return builder;
      }),
    };
  }

  function start({
    body,
    measuredSeconds,
    operation = SEEDANCE_OPERATION,
    quote = referencePricedQuote,
    existingGeneration = null,
    headers = {},
    resolveLink = (url: string) => url,
    // Called as the start calls it: the client, the reference, the caller, and the start's options.
    resolveInputSource = vi.fn(async (...call: [unknown, string, string, { recipeCopyReads?: unknown }?]) => resolveLink(call[1])),
  }: {
    body: Record<string, unknown>;
    measuredSeconds: number;
    operation?: typeof SEEDANCE_OPERATION | typeof MOTION_OPERATION;
    quote?: (input: GenerationModelQuoteInput) => ReturnType<typeof referencePricedQuote>;
    existingGeneration?: Record<string, unknown> | null;
    /** What the caller's request carries besides its key. */
    headers?: Record<string, string>;
    /** The link a reference resolves to. */
    resolveLink?: (url: string) => string;
    /** How a reference is resolved, where a test needs more than `resolveLink`: a held or refused resolve. */
    resolveInputSource?: (client: unknown, url: string, userId: string, options?: { recipeCopyReads?: unknown }) => Promise<string>;
  }) {
    const started = { predictionId: 'provider-task', generationId: 'generation-1', remainingCredits: 50, cost: 0 };
    const startVideo = vi.fn(async () => started);
    const startMotion = vi.fn(async () => started);
    const probeInputDuration = vi.fn(async () => measuredSeconds);
    const outcome = startUnifiedGenerationForRoute(
      {
        request: new Request('http://localhost/api/generations', {
          method: 'POST',
          headers: { 'Idempotency-Key': 'reference-length-key', ...headers },
        }),
        body,
        userId: 'user-1',
        callerIsGuest: false,
        supabase: { label: 'user-client' } as never,
        adminSupabase: createAdminClient(existingGeneration) as never,
      },
      {
        loadCatalog: vi.fn(async () => ({
          catalog: {
            schemaVersion: 2,
            revision: 'catalog-v2',
            defaults: { image: null, video: 'seedance-2', motion: 'kling-2.6' },
            models: [],
          },
          operations: new Map([[operation.modelId, operation]]),
          source: 'database' as const,
          releaseId: 'release-v2',
          releaseSchemaVersion: 2,
        })) as never,
        quoteModel: vi.fn(quote) as never,
        resolveSource: vi.fn(async () => null) as never,
        enforceRateLimit: vi.fn(async () => undefined) as never,
        startVideo: startVideo as never,
        startMotion: startMotion as never,
        resolveInputSource: resolveInputSource as never,
        probeInputDuration,
      },
    );
    return { outcome, startVideo, startMotion, probeInputDuration, resolveInputSource };
  }

  it('starts the run on the links its references were measured from', async () => {
    const signed = `${REFERENCE_URL}?token=measured`;
    const run = start({ body: seedanceBody(10), measuredSeconds: 10, resolveLink: (url) => `${url}?token=measured` });

    await expect(run.outcome).resolves.toMatchObject({ success: true });
    expect(run.probeInputDuration).toHaveBeenCalledWith(signed);
    expect(run.startVideo).toHaveBeenCalledWith(expect.objectContaining({
      referenceVideoUrls: [REFERENCE_URL],
      resolvedMediaSources: new Map([[REFERENCE_URL, signed]]),
    }));
  });

  // Audit A2, counterexample 2: the same reference file cost less when its
  // length was reported as zero seconds instead of ten.
  it('charges what a reference really runs, whatever length the caller reports', async () => {
    const honest = start({ body: seedanceBody(10), measuredSeconds: 10 });
    await expect(honest.outcome).resolves.toMatchObject({ success: true, predictionId: 'provider-task' });
    expect(honest.startVideo).toHaveBeenCalledWith(expect.objectContaining({
      quotedCostCredits: 150,
      referenceVideoUrls: [REFERENCE_URL],
    }));

    const understated = start({ body: seedanceBody(0), measuredSeconds: 10 });
    const refusal = await understated.outcome.then(() => null, (error: unknown) => error);
    expect(refusal).toBeInstanceOf(ReferenceDurationChangedError);
    expect(refusal).toMatchObject({
      status: 409,
      code: 'REFERENCE_DURATION_CHANGED',
      quotedCostCredits: 50,
      costCredits: 150,
      inputs: [{ index: 0, slot: 'videoReferences', durationSeconds: 10 }],
    });
    expect(understated.startVideo).not.toHaveBeenCalled();
  });

  it('uses measured duration even when the reported length is within half a second', async () => {
    const run = start({ body: seedanceBody(9.5), measuredSeconds: 10 });
    await expect(run.outcome).rejects.toMatchObject({
      code: 'REFERENCE_DURATION_CHANGED', quotedCostCredits: 145, costCredits: 150,
    });
    expect(run.startVideo).not.toHaveBeenCalled();
  });

  it('replays an accepted attempt before a changed catalog can reject its old revision', async () => {
    const run = start({
      body: seedanceBody(10), measuredSeconds: 10,
      existingGeneration: { id: 'generation-1', prediction_id: 'original-task', status: 'processing', cost: 150 },
      quote: () => { throw new Error('CATALOG_CHANGED'); },
    });
    await expect(run.outcome).resolves.toMatchObject({ predictionId: 'original-task', idempotentReplay: true, catalogRevision: 'catalog-v2' });
    expect(run.startVideo).not.toHaveBeenCalled();
    expect(run.probeInputDuration).not.toHaveBeenCalled();
  });

  // An app bundle from before the question about one company would send Meta a prompt unasked
  // (app-model-maker-consent.ts).
  it('refuses an old app a new run on Muse before anything is measured or sent, and still answers one already made', async () => {
    const onMuse = {
      body: { ...seedanceBody(10), modelId: 'muse-video-2.0' },
      measuredSeconds: 10,
      operation: { ...SEEDANCE_OPERATION, modelId: 'muse-video-2.0' },
    };
    const oldApp = { 'x-magicbooklet-client': 'mobile', 'x-magicbooklet-app-version': '0.2.1' };

    const refused = start({ ...onMuse, headers: oldApp });
    await expect(refused.outcome).rejects.toMatchObject({ code: 'APP_UPDATE_NEEDED_FOR_MODEL', status: 422 });
    expect(refused.probeInputDuration).not.toHaveBeenCalled();
    expect(refused.startVideo).not.toHaveBeenCalled();

    // Started by a newer bundle whose answer was lost, then checked again after a rollback.
    const replayed = start({
      ...onMuse, headers: oldApp,
      existingGeneration: { id: 'generation-1', prediction_id: 'original-task', status: 'processing', cost: 150 },
    });
    await expect(replayed.outcome).resolves.toMatchObject({ predictionId: 'original-task', idempotentReplay: true });

    for (const headers of [{ ...oldApp, 'x-magicbooklet-ai-maker': 'Meta' }, {}]) {
      const allowed = start({ ...onMuse, headers });
      await expect(allowed.outcome).resolves.toMatchObject({ success: true });
      expect(allowed.startVideo).toHaveBeenCalledTimes(1);
    }
  });

  it('requires reconfirmation when fractional measured seconds raise the cost', async () => {
    const { outcome, startVideo } = start({ body: seedanceBody(9.75), measuredSeconds: 10.25 });

    await expect(outcome).rejects.toMatchObject({
      code: 'REFERENCE_DURATION_CHANGED', quotedCostCredits: 148, costCredits: 153,
    });
    expect(startVideo).not.toHaveBeenCalled();
  });

  it('charges the measured length when the caller overstated it', async () => {
    const { outcome, startVideo } = start({ body: seedanceBody(14), measuredSeconds: 10 });

    await expect(outcome).resolves.toMatchObject({ success: true });
    expect(startVideo).toHaveBeenCalledWith(expect.objectContaining({ quotedCostCredits: 150 }));
  });

  it('refuses a combined length over the model cap once it is measured', async () => {
    const cappedQuote = (input: GenerationModelQuoteInput) => {
      const total = (input.inputMetadata?.referenceVideoDurationsSeconds ?? []).reduce((sum, seconds) => sum + seconds, 0);
      if (total > 15) throw new UnifiedGenerationRequestError('Reference videos may be at most 15 seconds in total.');
      return referencePricedQuote(input);
    };
    const { outcome, startVideo } = start({ body: seedanceBody(2), measuredSeconds: 40, quote: cappedQuote });

    await expect(outcome).rejects.toThrow('Reference videos may be at most 15 seconds in total.');
    expect(startVideo).not.toHaveBeenCalled();
  });

  it('measures nothing on an idempotent replay', async () => {
    const { outcome, probeInputDuration, startVideo } = start({
      body: seedanceBody(0),
      measuredSeconds: 10,
      existingGeneration: { id: 'generation-1', prediction_id: 'provider-task-original', status: 'processing', cost: 150 },
    });

    await expect(outcome).resolves.toMatchObject({ predictionId: 'provider-task-original', idempotentReplay: true });
    expect(probeInputDuration).not.toHaveBeenCalled();
    expect(startVideo).not.toHaveBeenCalled();
  });

  it('prices a motion run by its reference performance, not the duration it names', async () => {
    const understated = start({
      body: motionBody(1, 1),
      measuredSeconds: 30,
      operation: MOTION_OPERATION,
      quote: durationPricedQuote,
    });
    const refusal = await understated.outcome.then(() => null, (error: unknown) => error);
    expect(refusal).toMatchObject({
      code: 'REFERENCE_DURATION_CHANGED',
      quotedCostCredits: 10,
      costCredits: 300,
      inputs: [{ index: 1, slot: 'referenceVideo', durationSeconds: 30 }],
    });
    expect(understated.startMotion).not.toHaveBeenCalled();

    const honest = start({
      body: motionBody(30, 30),
      measuredSeconds: 29.9,
      operation: MOTION_OPERATION,
      quote: durationPricedQuote,
    });
    await expect(honest.outcome).resolves.toMatchObject({ success: true });
    expect(honest.startMotion).toHaveBeenCalledWith(expect.objectContaining({ duration: 30, quotedCostCredits: 300 }));
  });

  // A remix of a bought recipe restores the character from the seller's copy, whose link went to the
  // provider as given: no unlock read again, and refused there once its hour ran out (2026-11-03 review).
  // The motion start resolves its picture, importing such a copy (generation-services.test.ts), so the
  // run hands it the copy as sent, with the reads of each unlock its clip was measured under. A kept
  // input of the caller's own, and a link that names no stored file, are the start's to resolve too.
  it('hands the motion start a character restored from a recipe’s copy as sent, with the unlock reads its clip was measured under', async () => {
    const copy = 'https://media.example.supabase.co/storage/v1/object/sign/post_resource_files/seller-9/generation-references/gen-0/00-character-image-row-1.png?token=hour-old';
    const body = motionBody(5, 5);
    body.inputs[0] = { ...body.inputs[0], url: copy };
    const resolveInputSource = vi.fn(async (...call: [unknown, string, string, { recipeCopyReads?: unknown }?]) => call[1]);
    const run = start({ body, measuredSeconds: 5, operation: MOTION_OPERATION, quote: durationPricedQuote, resolveInputSource });

    await expect(run.outcome).resolves.toMatchObject({ success: true });
    // Only the clip is resolved before the start, to be measured.
    expect(resolveInputSource.mock.calls.map(([, url]) => url)).toEqual([REFERENCE_URL]);
    const clipReads = resolveInputSource.mock.calls[0]?.[3]?.recipeCopyReads;
    expect(clipReads).toBeInstanceOf(Map);
    expect(run.startMotion).toHaveBeenCalledWith(expect.objectContaining({ characterImageUrl: copy, referenceVideoUrl: REFERENCE_URL }));
    const [{ recipeCopyReads }] = run.startMotion.mock.calls[0] as unknown as [{ recipeCopyReads?: unknown }];
    expect(recipeCopyReads).toBe(clipReads);
  });

  // A clip goes on as it was sent, with the link it was measured from beside it (`resolvedSources`),
  // which its run's start sends. A motion clip went on as that link instead, so the run kept a
  // remix's clip as the remixer's own copy, and their recipe took another creator's clip for theirs.
  it('keeps every clip as it was sent, with the link it was measured from beside it', async () => {
    const fresh = 'https://project.supabase.co/storage/v1/object/sign/generated_videos/creator-1/result.mp4?token=fresh';
    const motion = await resolveBillableInputDurations({
      request: parseUnifiedGenerationRequest(motionBody(5, 5)),
      descriptor: null,
      operation: MOTION_OPERATION,
      resolveInputSource: async (url) => (url === REFERENCE_URL ? fresh : url),
      probeInputDuration: async () => 5,
    });
    expect(motion.request.inputs).toEqual([
      expect.objectContaining({ slot: 'characterImage', url: CHARACTER_URL }),
      expect.objectContaining({ slot: 'referenceVideo', url: REFERENCE_URL, durationSeconds: 5 }),
    ]);
    expect(motion.resolvedSources).toEqual(new Map([[REFERENCE_URL, fresh]]));

    const video = await resolveBillableInputDurations({
      request: parseUnifiedGenerationRequest(seedanceBody(10)),
      descriptor: null,
      operation: SEEDANCE_OPERATION,
      resolveInputSource: async () => fresh,
      probeInputDuration: async () => 10,
    });
    expect(video.request.inputs[0]).toMatchObject({ url: REFERENCE_URL, durationSeconds: 10 });
    expect(video.resolvedSources).toEqual(new Map([[REFERENCE_URL, fresh]]));
  });

  // The motion start resolves its own inputs, as the video start does. It is handed them as they
  // were sent, what each one is, and the link the clip was measured from, which it sends rather than
  // resolve the clip again. What each one is keeps a remix's inputs as their creator's in the run's
  // recipe, whatever copy the start sends: handed none, and the links as resolved, it kept them as
  // the remixer's own.
  it('hands the motion start its inputs as sent, what each one is, and the link its clip was measured from', async () => {
    const measuredClip = 'https://media.example.supabase.co/storage/v1/object/sign/generation_inputs/user-1/reference.mp4?token=measured';
    const run = start({
      body: motionBody(5, 5),
      measuredSeconds: 5,
      operation: MOTION_OPERATION,
      quote: durationPricedQuote,
      resolveLink: (url) => (url === REFERENCE_URL ? measuredClip : `${url}&resolved=1`),
    });

    await expect(run.outcome).resolves.toMatchObject({ success: true });
    expect(run.startMotion).toHaveBeenCalledWith(expect.objectContaining({
      characterImageUrl: CHARACTER_URL,
      referenceVideoUrl: REFERENCE_URL,
      characterImage: {
        kind: 'image',
        label: 'Character image',
        storagePath: 'generation_inputs/user-1/character.png',
        sourceGenerationId: 'generation-0',
      },
      referenceVideo: {
        kind: 'video',
        label: 'Reference video',
        storagePath: 'generation_inputs/user-1/reference.mp4',
        sourceGenerationId: 'generation-0',
      },
      resolvedMediaSources: new Map([[REFERENCE_URL, measuredClip]]),
    }));
    // Only the clip is resolved before the start, to be measured: the picture is the start's to resolve,
    // with the reads of each unlock the clip's resolve made.
    expect(run.resolveInputSource).toHaveBeenCalledTimes(1);
    expect(run.resolveInputSource).toHaveBeenCalledWith({ label: 'user-client' }, REFERENCE_URL, 'user-1', { recipeCopyReads: expect.any(Map), sourcePostId: null });
    expect(run.startMotion).toHaveBeenCalledWith(expect.objectContaining({ recipeCopyReads: expect.any(Map) }));
  });

  it('refuses a reference whose length cannot be read, or that is not an HTTPS object', async () => {
    await expect(resolveBillableInputDurations({
      request: parseUnifiedGenerationRequest(seedanceBody(10)),
      descriptor: null,
      operation: SEEDANCE_OPERATION,
      resolveInputSource: async (url) => url,
      probeInputDuration: async () => null,
    })).rejects.toMatchObject({ status: 422, fieldErrors: { 'inputs.0': expect.any(String) } });

    const probe = vi.fn(async () => 10);
    await expect(resolveBillableInputDurations({
      request: parseUnifiedGenerationRequest(seedanceBody(10)),
      descriptor: null,
      operation: SEEDANCE_OPERATION,
      resolveInputSource: async () => 'provider-asset-handle-1',
      probeInputDuration: probe,
    })).rejects.toBeInstanceOf(UnifiedGenerationRequestError);
    expect(probe).not.toHaveBeenCalled();
  });

  it('measures nothing when neither the price nor a limit reads a length', async () => {
    const probe = vi.fn(async () => 10);
    const request = parseUnifiedGenerationRequest({
      kind: 'video',
      modelId: 'kling-3.0-video',
      catalogRevision: 'catalog-v2',
      settings: { duration: 5 },
      inputs: [{ slot: 'videoElements', kind: 'video', url: REFERENCE_URL, handle: '@move' }],
    });

    const result = await resolveBillableInputDurations({
      request,
      descriptor: null,
      operation: { pricingConfig: { durationSettingKey: 'duration', rate: 20 }, validationConfig: {} },
      resolveInputSource: async (url) => url,
      probeInputDuration: probe,
    });

    expect(result).toEqual({ request, verified: [], resolvedSources: new Map() });
    expect(probe).not.toHaveBeenCalled();
  });

  // C3: the creators prepare a Seedance asset from an upload and send its id beside the
  // upload's link. Web sent the id as the link, which the length check cannot read, so
  // a prepared clip was refused after its upload; the app's id was dropped here.
  it('measures a prepared clip by its link and hands the video start the asset id', async () => {
    const body = {
      ...seedanceBody(10),
      inputs: [{ slot: 'videoReferences', kind: 'video', url: REFERENCE_URL, assetId: 'asset-clip-1', durationSeconds: 10 }],
    };
    const { outcome, startVideo, probeInputDuration } = start({ body, measuredSeconds: 10 });

    await expect(outcome).resolves.toMatchObject({ success: true });
    expect(probeInputDuration).toHaveBeenCalledWith(REFERENCE_URL);
    expect(startVideo).toHaveBeenCalledWith(expect.objectContaining({
      referenceVideoUrls: [REFERENCE_URL],
      seedanceAssets: {
        images: [],
        videos: [expect.objectContaining({ assetId: 'asset-clip-1', assetType: 'Video', status: 'active', sourceUrl: REFERENCE_URL })],
        audios: [],
      },
    }));
  });

  it('records no prepared assets for a run that prepared none', async () => {
    const { outcome, startVideo } = start({ body: seedanceBody(10), measuredSeconds: 10 });

    await expect(outcome).resolves.toMatchObject({ success: true });
    expect(startVideo).toHaveBeenCalledWith(expect.objectContaining({ seedanceAssets: null }));
  });

  it('finds every slot whose length is read, at any depth', () => {
    const slots = durationBoundInputSlots(
      {
        inputModes: [{
          key: 'references',
          label: 'References',
          default: true,
          slots: [
            { key: 'audioReferences', kind: 'audio', role: 'reference', label: 'Audio', min: 0, max: 3, durationMetadata: 'optional', maxDurationSeconds: 15 },
            { key: 'imageReferences', kind: 'image', role: 'reference', label: 'Images', min: 0, max: 3 },
          ],
        }],
        inputConstraints: [{ type: 'combined-duration', slotKeys: ['clipReferences'], max: 15, message: 'Too long.' }],
      },
      {
        pricingConfig: {
          branches: [{ pricing: { strategy: 'reference-adjustment', config: { referenceDurationSlots: ['videoReferences'] } } }],
        },
        validationConfig: { rules: [{ type: 'combined-duration', slotKeys: ['motionReferences'], max: 30 }] },
      },
    );

    expect([...slots].sort()).toEqual(['audioReferences', 'clipReferences', 'motionReferences', 'videoReferences']);
  });

  // The start quotes the run itself and compared that only with its own second quote, at
  // the measured lengths: a start priced above what the creator was shown was charged
  // whenever its two quotes agreed with each other. The creator's price now comes with the
  // run (`expectedCostCredits`), so a drift between the quote and the start is refused.
  describe('a price the caller was shown', () => {
    function shown(body: Record<string, unknown>, expectedCostCredits: number) {
      return { ...body, expectedCostCredits };
    }

    it('refuses, before anything is held, a start it prices above that price', async () => {
      const run = start({ body: shown(seedanceBody(10), 120), measuredSeconds: 10 });

      const refusal = await run.outcome.then(() => null, (error: unknown) => error);
      expect(refusal).toBeInstanceOf(GenerationServiceError);
      expect(refusal).toMatchObject({ status: 409, failureCode: 'cost_changed' });
      expect(run.startVideo).not.toHaveBeenCalled();
    });

    it('charges its own price when that is the price shown, or less', async () => {
      for (const price of [150, 200]) {
        const run = start({ body: shown(seedanceBody(10), price), measuredSeconds: 10 });

        await expect(run.outcome).resolves.toMatchObject({ success: true });
        expect(run.startVideo).toHaveBeenCalledWith(expect.objectContaining({ quotedCostCredits: 150 }));
      }
    });

    it('prices and charges a run that comes without one as before', async () => {
      const run = start({ body: seedanceBody(10), measuredSeconds: 10 });

      await expect(run.outcome).resolves.toMatchObject({ success: true });
      expect(run.startVideo).toHaveBeenCalledWith(expect.objectContaining({ quotedCostCredits: 150 }));
    });

    it('sends a reference that runs longer than reported back to be priced at its measured length', async () => {
      const run = start({ body: shown(seedanceBody(10), 150), measuredSeconds: 12 });

      await expect(run.outcome).rejects.toMatchObject({
        code: 'REFERENCE_DURATION_CHANGED',
        quotedCostCredits: 150,
        costCredits: 170,
        inputs: [{ index: 0, slot: 'videoReferences', durationSeconds: 12 }],
      });
      expect(run.startVideo).not.toHaveBeenCalled();
    });

    it('charges a measured length whose price stays within the price shown', async () => {
      // Shown 160; quoted 150 at the reported 10 s and 155 at the measured 10.5 s.
      const run = start({ body: shown(seedanceBody(10), 160), measuredSeconds: 10.5 });

      await expect(run.outcome).resolves.toMatchObject({ success: true });
      expect(run.startVideo).toHaveBeenCalledWith(expect.objectContaining({ quotedCostCredits: 155 }));
    });

    it('replays an accepted attempt whatever the run costs now', async () => {
      const run = start({
        body: shown(seedanceBody(10), 1),
        measuredSeconds: 10,
        existingGeneration: { id: 'generation-1', prediction_id: 'original-task', status: 'processing', cost: 150 },
      });

      await expect(run.outcome).resolves.toMatchObject({ predictionId: 'original-task', idempotentReplay: true });
      expect(run.startVideo).not.toHaveBeenCalled();
    });

    describe('when its quote of the run differs from that price', () => {
      let records: BackendLogRecord[] = [];
      let restoreSink: () => void = () => undefined;

      beforeEach(() => {
        records = [];
        restoreSink = setBackendLogSink((record) => {
          records.push(record);
        });
      });

      afterEach(() => {
        restoreSink();
      });

      it('logs an error for a price above it, with both prices', async () => {
        await start({ body: shown(seedanceBody(10), 120), measuredSeconds: 10 }).outcome.catch(() => undefined);

        expect(records).toEqual([expect.objectContaining({
          level: 'error',
          msg: 'generation_start_quote_drift',
          modelId: 'seedance-2',
          kind: 'video',
          catalogRevision: 'catalog-v2',
          client: 'web',
          expectedCostCredits: 120,
          quotedCostCredits: 150,
          costCredits: 150,
        })]);
      });

      it('logs a warning for a price below it', async () => {
        await start({ body: shown(seedanceBody(10), 200), measuredSeconds: 10 }).outcome;

        expect(records).toEqual([expect.objectContaining({
          level: 'warn',
          msg: 'generation_start_quote_drift',
          expectedCostCredits: 200,
          quotedCostCredits: 150,
        })]);
      });

      it('logs nothing when the two agree, even when the measured length moves the price', async () => {
        await start({ body: shown(seedanceBody(10), 150), measuredSeconds: 10 }).outcome;
        await start({ body: shown(seedanceBody(10), 150), measuredSeconds: 12 }).outcome.catch(() => undefined);
        await start({ body: shown(seedanceBody(14), 190), measuredSeconds: 10 }).outcome;

        expect(records).toEqual([]);
      });
    });
  });
});

// A run from the page with one named reference picture, taken from the request body to
// the provider request. The catalog's quote, the adapter and the video start are the real
// ones, so the mapping in one and the routing in the other are held to each other: the
// adapter hands named pictures over as elements, and four models never sent those.
describe('a page run with a named reference picture', () => {
  const REFERENCE = 'https://signed.example.com/uploads/user-1/lead.png';
  const FIRST_FRAME = 'https://signed.example.com/uploads/user-1/first-frame.png';

  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('KIE_AI_API_KEY', 'test-key');
    vi.stubEnv('KIE_PROVIDER_WEBHOOK_SECRET', 'test-webhook-secret');
    vi.stubEnv('KIE_WEBHOOK_HMAC_KEY', 'hmac-key');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://magicbooklet.com');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
    vi.stubEnv('GENERATION_MODEL_CATALOG_SOURCE', 'code');
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  /** What a start asks of the service client: the idempotency claim and lock, the reservation, the provider task. */
  function createAdminClient() {
    return {
      rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
        if (fn === 'claim_generation_start_request') return { data: 'claimed', error: null };
        if (fn === 'start_generation') {
          return {
            data: { status: 'started', generation_id: 'generation-1', remaining_credits: 100, cost: args.p_cost },
            error: null,
          };
        }
        if (fn === 'attach_generation_provider_task') {
          return { data: { status: 'attached', generation_id: 'generation-1' }, error: null };
        }
        return { data: true, error: null };
      }),
      from: vi.fn(() => {
        const builder = {
          select: () => builder,
          eq: () => builder,
          maybeSingle: async () => ({ data: null, error: null }),
        };
        return builder;
      }),
    };
  }

  async function startFromPage(
    modelId: string,
    settings: Record<string, unknown>,
    frames: Array<Record<string, unknown>> = [],
    {
      loadCatalog,
      adminSupabase = createAdminClient(),
    }: {
      /** The catalog the start reads, where it is not this build's own. */
      loadCatalog?: typeof import('@/lib/generation-model-catalog-store').loadPublishedGenerationModelCatalog;
      adminSupabase?: ReturnType<typeof createAdminClient>;
    } = {},
  ) {
    const { startUnifiedGenerationForRoute: startRoute } = await import('@/lib/unified-generation-start-service');
    const { startVideoGeneration } = await import('@/lib/generation-services');
    const { loadPublishedGenerationModelCatalog } = await import('@/lib/generation-model-catalog-store');
    const { catalog } = await (loadCatalog ?? loadPublishedGenerationModelCatalog)({ platform: 'web', schemaVersion: 2 });

    const requests: Array<Record<string, unknown>> = [];
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (typeof init?.body === 'string') requests.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ code: 200, data: { taskId: 'provider-task-1' } }) } as Response;
    });

    const outcome = await startRoute(
      {
        request: new Request('http://localhost/api/generations', {
          method: 'POST',
          headers: { 'Idempotency-Key': `named-reference-${modelId}` },
        }),
        // The body CreateVideoClient posts for one reference card.
        body: {
          kind: 'video',
          modelId,
          catalogRevision: catalog.revision,
          prompt: '@lead walks along the harbour at dusk.',
          shots: [],
          settings: {
            aspectRatio: '16:9',
            sound: false,
            fixedLens: false,
            isMultiShot: false,
            referenceMode: 'elements',
            ...settings,
          },
          inputs: [
            {
              slot: 'imageReferences',
              kind: 'image',
              url: REFERENCE,
              assetId: null,
              label: 'Hero shot',
              handle: '@lead',
              storagePath: 'uploads/user-1/lead.png',
              sourceGenerationId: null,
            },
            ...frames,
          ],
        },
        userId: 'user-1',
        callerIsGuest: false,
        supabase: {} as never,
        adminSupabase: adminSupabase as never,
      },
      {
        ...(loadCatalog ? { loadCatalog } : {}),
        resolveSource: vi.fn(async () => null) as never,
        enforceRateLimit: vi.fn(async () => undefined) as never,
        // The real video start. Keeping a run's inputs has its own suite.
        startVideo: (params) => startVideoGeneration({ ...params, persistInputMedia: false }),
      },
    );
    return { outcome, request: requests[0] };
  }

  it.each([
    {
      label: 'Grok Imagine Video',
      modelId: 'grok-imagine-video',
      settings: { mode: 'normal', duration: 6, resolution: '480p' },
      request: { model: 'grok-imagine/image-to-video', input: { image_urls: [REFERENCE] } },
    },
    {
      label: 'Grok Imagine Video 1.5',
      modelId: 'grok-imagine-video-1.5',
      settings: { duration: 5, resolution: '480p' },
      request: { model: 'grok-imagine-video-1-5-preview', input: { image_urls: [REFERENCE] } },
    },
    {
      label: 'Wan 2.7',
      modelId: 'wan-2.7',
      settings: { duration: 5, resolution: '1080p' },
      request: { model: 'wan/2-7-r2v', input: { reference_image: [REFERENCE] } },
    },
    {
      label: 'HappyHorse 1.1',
      modelId: 'happyhorse-1.1',
      settings: { duration: 5, resolution: '720p' },
      request: { model: 'happyhorse-1-1/reference-to-video', input: { reference_image: [REFERENCE] } },
    },
    {
      // The one tier Kie still runs (Fast and Quality went on 2026-12-09).
      label: 'Veo 3.1 Lite',
      modelId: 'veo-3.1',
      settings: { mode: 'veo3_lite', duration: 8, resolution: '720p' },
      // Kie's jobs API: model veo-3-1, the tier and the fields inside `input`.
      request: { model: 'veo-3-1', input: { model: 'veo3_lite', generation_type: 'REFERENCE_2_VIDEO', image_urls: [REFERENCE] } },
    },
    {
      // One of the models that always sent it, so a pass here is not the harness.
      label: 'Seedance 2.5',
      modelId: 'seedance-2-5',
      settings: { duration: 5, resolution: '720p' },
      request: { model: 'bytedance/seedance-2-5', input: { reference_image_urls: [REFERENCE] } },
    },
  ])('sends $label the picture', async ({ modelId, settings, request: expected }) => {
    const { outcome, request } = await startFromPage(modelId, settings);

    expect(outcome).toMatchObject({ success: true, predictionId: 'provider-task-1', modelId });
    expect(request).toMatchObject(expected);
  });

  it('sends Wan 2.7 the picture beside a first frame', async () => {
    const { request } = await startFromPage('wan-2.7', { duration: 5, resolution: '1080p' }, [{
      slot: 'startFrame',
      kind: 'image',
      url: FIRST_FRAME,
      label: 'Start frame',
      storagePath: 'uploads/user-1/first-frame.png',
      sourceGenerationId: null,
    }]);

    expect(request).toMatchObject({
      model: 'wan/2-7-r2v',
      input: { reference_image: [REFERENCE], first_frame: FIRST_FRAME },
    });
  });

  it('sends Grok Imagine Video 1.5 the picture beside a first frame', async () => {
    // grok-imagine-video-1-5-preview: first_frame_url "Can be passed together with image_urls"
    // (two paid runs kept both, 2026-10-29).
    const { outcome, request } = await startFromPage('grok-imagine-video-1.5', { duration: 5, resolution: '480p' }, [{
      slot: 'startFrame',
      kind: 'image',
      url: FIRST_FRAME,
      label: 'Start frame',
      storagePath: 'uploads/user-1/first-frame.png',
      sourceGenerationId: null,
    }]);

    expect(outcome).toMatchObject({ success: true, modelId: 'grok-imagine-video-1.5' });
    expect(request).toMatchObject({
      model: 'grok-imagine-video-1-5-preview',
      input: { image_urls: [REFERENCE], first_frame_url: FIRST_FRAME },
    });
    expect((request as { input: Record<string, unknown> }).input).not.toHaveProperty('aspect_ratio');
  });

  it.each([
    // Fast took a reference picture, so the old entry's quote passes: the start's refusal stops it.
    ['Fast', 'veo3_fast', { message: 'Veo 3.1 Fast and Quality are no longer available. Choose Lite.', status: 400 }],
    // Quality took none, so the old entry's own rule refuses this run at the quote, before the start.
    ['Quality', 'veo3', { status: 422 }],
  ])('refuses a Veo 3.1 %s run that a catalog from before its retirement still prices, with nothing held or sent', async (_tier, mode, refusal) => {
    // The window between this build going live and release veo-lite-only-20261214 being published:
    // the database still serves the entry that offers and prices Fast and Quality, so the quote
    // passes and the start's own refusal is what stands between the run and a hold.
    const { loadPublishedGenerationModelCatalog } = await import('@/lib/generation-model-catalog-store');
    const { descriptorBeforeVeoLiteOnly, operationBeforeVeoLiteOnly } = await import('@/__tests__/fixtures/veo-lite-only-2026-12-14');
    const catalogBeforeRelease: typeof loadPublishedGenerationModelCatalog = async (options) => {
      const snapshot = await loadPublishedGenerationModelCatalog(options);
      return {
        ...snapshot,
        catalog: { ...snapshot.catalog, models: snapshot.catalog.models.map((model) => descriptorBeforeVeoLiteOnly(model)) },
        operations: new Map([...snapshot.operations].map(([id, operation]) => [id, operationBeforeVeoLiteOnly(operation)])),
      };
    };
    // The old entry does price the tier: without that, the refusal below could be the quote's.
    const before = await catalogBeforeRelease({ platform: 'web', schemaVersion: 2 });
    expect(JSON.stringify(before.operations.get('veo-3.1')?.pricingConfig)).toContain(mode);

    const adminSupabase = createAdminClient();
    await expect(startFromPage('veo-3.1', { mode, duration: 8, resolution: '720p' }, [], {
      loadCatalog: catalogBeforeRelease,
      adminSupabase,
    })).rejects.toMatchObject(refusal);

    expect(adminSupabase.rpc.mock.calls.map(([name]) => name)).not.toContain('start_generation');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses a page run on Seedance 1.5 Pro, which Kie retired, at its quote, so nothing reaches Kie', async () => {
    // The catalog no longer offers it; the start's own guard before the hold is in
    // generation-services.test.ts ("refuses a model Kie retired before anything is held").
    await expect(startFromPage('seedance-1.5-pro', { duration: 4, resolution: '720p' }))
      .rejects.toThrow('This model is no longer available.');
    expect(fetch).not.toHaveBeenCalled();
  });
});

// 01-1: the legacy image start checks a prompt before it hands it to the catalog
// adapter. This start handed the adapter the raw prompt, so on the default image model
// a mention reached the provider as plain text, with no word of the picture it meant,
// and neither the blank check nor the shared limit ran.
describe('a catalog image run', () => {
  const IMAGE_OPERATION = {
    modelId: 'nano-banana-2',
    kind: 'image' as const,
    adapterKey: 'kie-task-v1' as const,
    providerModelMap: { default: 'nano-banana-2' },
    adapterConfig: {},
    pricingStrategy: 'flat' as const,
    pricingConfig: { credits: 8 },
    validationStrategy: 'descriptor-rules-v1' as const,
    validationConfig: {},
    verificationConfig: {},
  };
  const HERO = 'https://signed.example.com/uploads/user-1/hero.png';
  const BACKDROP = 'https://signed.example.com/uploads/user-1/backdrop.png';

  function dispatchImage(prompt: string, inputs: Array<Record<string, unknown>> = []) {
    const startCatalog = vi.fn(async (params: Record<string, unknown>) => {
      void params;
      return { predictionId: 'provider-task-image', generationId: 'generation-image', remainingCredits: 92, cost: 8 };
    });
    const outcome = dispatchCatalogGenerationAdapter({
      request: parseUnifiedGenerationRequest({
        kind: 'image',
        modelId: 'nano-banana-2',
        catalogRevision: 'catalog-v2',
        prompt,
        settings: { aspectRatio: '1:1' },
        inputs,
      }),
      quote: {
        modelId: 'nano-banana-2',
        catalogRevision: 'catalog-v2',
        normalizedSettings: { aspectRatio: '1:1' },
        costCredits: 8,
      },
      operation: IMAGE_OPERATION,
      supabase: {} as never,
      adminSupabase: {} as never,
      userId: 'user-1',
      clientRequestKeyHash: 'request-hash',
      sourceGenerationId: null,
      dependencies: { startCatalog, startImage: vi.fn(), startVideo: vi.fn(), startMotion: vi.fn() },
    });
    return { outcome, startCatalog };
  }

  it('refuses a blank prompt and one past the most its model takes before anything is held', async () => {
    const blank = dispatchImage('   ');
    await expect(blank.outcome).rejects.toMatchObject({
      status: 400,
      message: 'A prompt is required to generate an image.',
    });
    expect(blank.startCatalog).not.toHaveBeenCalled();

    // No model takes more than the ceiling.
    const long = dispatchImage('a'.repeat(GENERATION_PROMPT_CEILING + 1));
    await expect(long.outcome).rejects.toMatchObject({
      status: 400,
      message: `Prompts support up to ${GENERATION_PROMPT_CEILING} characters.`,
    });
    expect(long.startCatalog).not.toHaveBeenCalled();

    // Nano Banana 2 takes 20,000, so a prompt past the shared 10,000 goes on to the catalog
    // start, which holds it to that figure in the model's own words.
    const roomy = dispatchImage('a'.repeat(GENERATION_PROMPT_MAX_LENGTH + 1));
    await roomy.outcome;
    expect(roomy.startCatalog).toHaveBeenCalledTimes(1);
  });

  it('refuses a mention that no picture is named for', async () => {
    const { outcome, startCatalog } = dispatchImage('@a holds the bottle.', [
      { slot: 'imageReferences', kind: 'image', url: HERO, label: 'Hero bottle', handle: '@hero' },
    ]);

    await expect(outcome).rejects.toMatchObject({ status: 400, message: 'Unknown element mention: @a' });
    expect(startCatalog).not.toHaveBeenCalled();
  });

  it('tells the provider which attached picture a mention means, and keeps the prompt as written', async () => {
    const { outcome, startCatalog } = dispatchImage('  @hero on a clean tabletop.  ', [
      { slot: 'imageReferences', kind: 'image', url: BACKDROP },
      { slot: 'imageReferences', kind: 'image', url: HERO, label: 'Hero bottle', handle: '@hero' },
    ]);

    await expect(outcome).resolves.toMatchObject({ predictionId: 'provider-task-image' });
    const sent = startCatalog.mock.calls[0][0];
    expect(sent.prompt).toBe('@hero on a clean tabletop.');
    // The pictures reach the provider in this order, so the named one is the second.
    expect(sent.compiledPrompt).toContain('@hero = attached reference image 2 (Hero bottle)');
    expect(sent.compiledPrompt).toMatch(/\nPrompt:\n@hero on a clean tabletop\.$/);
    expect(sent.inputs).toHaveLength(2);
  });

  it('sends a prompt that mentions nothing as written', async () => {
    const { outcome, startCatalog } = dispatchImage('A bottle on a clean tabletop.', [
      { slot: 'imageReferences', kind: 'image', url: HERO, label: 'Hero bottle', handle: '@hero' },
    ]);

    await expect(outcome).resolves.toMatchObject({ predictionId: 'provider-task-image' });
    expect(startCatalog.mock.calls[0][0]).toMatchObject({ prompt: 'A bottle on a clean tabletop.' });
    expect(startCatalog.mock.calls[0][0]).not.toHaveProperty('compiledPrompt');
  });
});

// 02-1 / C2: the app quoted a multi-shot run by the single-shot length its shot editor
// hides, and the start charged that quote: two 5 s shots on Kling 3.0 Standard were 70
// credits in the app and 140 on web.
describe('a multi-shot run', () => {
  const KLING_OPERATION = {
    modelId: 'kling-3.0-video',
    kind: 'video' as const,
    adapterKey: 'video-v1' as const,
    providerModelMap: {},
    adapterConfig: {},
    pricingStrategy: 'per-second' as const,
    pricingConfig: { durationSettingKey: 'duration', rate: 14 },
    validationStrategy: 'descriptor-rules-v1' as const,
    validationConfig: {},
    verificationConfig: {},
  };

  /** The claim, the lock, and the replay lookup of the idempotent start. */
  function createAdminClient(existingGeneration: Record<string, unknown> | null) {
    return {
      rpc: vi.fn(async (fn: string) => (
        fn === 'claim_generation_start_request'
          ? { data: 'claimed', error: null }
          : { data: true, error: null }
      )),
      from: vi.fn((table: string) => {
        const builder = {
          select: () => builder,
          eq: () => builder,
          maybeSingle: async () => ({
            data: table === 'generations' ? existingGeneration : { credits: 60 },
            error: null,
          }),
        };
        return builder;
      }),
    };
  }

  function startShots(
    settings: Record<string, unknown>,
    existingGeneration: Record<string, unknown> | null = null,
  ) {
    const quoteModel = vi.fn((input: GenerationModelQuoteInput) => ({
      modelId: input.modelId,
      catalogRevision: 'catalog-v2',
      normalizedSettings: input.settings ?? {},
      costCredits: Number(input.settings?.duration ?? 0) * 14,
    }));
    const startVideo = vi.fn(async () => ({
      predictionId: 'provider-task-shots',
      generationId: 'generation-shots',
      remainingCredits: 60,
      cost: 140,
    }));
    const outcome = startUnifiedGenerationForRoute(
      {
        request: new Request('http://localhost/api/generations', {
          method: 'POST',
          headers: { 'Idempotency-Key': 'multi-shot-key' },
        }),
        body: {
          kind: 'video',
          modelId: 'kling-3.0-video',
          catalogRevision: 'catalog-v2',
          prompt: '',
          settings: { mode: 'std', isMultiShot: true, ...settings },
          shots: [
            { prompt: 'Open on the harbour at dusk.', duration: 5 },
            { prompt: 'Cut to the lighthouse.', duration: 4.6 },
          ],
        },
        userId: 'user-1',
        callerIsGuest: false,
        supabase: {} as never,
        adminSupabase: createAdminClient(existingGeneration) as never,
      },
      {
        loadCatalog: vi.fn(async () => ({
          catalog: {
            schemaVersion: 2,
            revision: 'catalog-v2',
            defaults: { image: null, video: 'kling-3.0-video', motion: null },
            models: [],
          },
          operations: new Map([[KLING_OPERATION.modelId, KLING_OPERATION]]),
          source: 'database' as const,
          releaseId: 'release-v2',
          releaseSchemaVersion: 2,
        })) as never,
        quoteModel: quoteModel as never,
        resolveSource: vi.fn(async () => null) as never,
        enforceRateLimit: vi.fn(async () => undefined) as never,
        startVideo: startVideo as never,
      },
    );
    return { outcome, quoteModel, startVideo };
  }

  it('is quoted and started at its shots’ total length', async () => {
    const { outcome, quoteModel, startVideo } = startShots({});

    await expect(outcome).resolves.toMatchObject({ success: true, predictionId: 'provider-task-shots' });
    // 5 s and 4.6 s: 10 s together, each shot counted in whole seconds.
    expect(quoteModel).toHaveBeenCalledWith(
      expect.objectContaining({ settings: expect.objectContaining({ duration: 10 }) }),
      expect.anything(),
    );
    expect(startVideo).toHaveBeenCalledWith(expect.objectContaining({
      isMultiShot: true,
      duration: 10,
      quotedCostCredits: 140,
    }));
  });

  it('accepts a body that names the total', async () => {
    const { outcome, startVideo } = startShots({ duration: 10 });

    await expect(outcome).resolves.toMatchObject({ success: true });
    expect(startVideo).toHaveBeenCalledWith(expect.objectContaining({ quotedCostCredits: 140 }));
  });

  it('refuses a body that names another length, before it is priced', async () => {
    const { outcome, quoteModel, startVideo } = startShots({ duration: 5 });

    const refusal = await outcome.then(() => null, (error: unknown) => error);
    expect(refusal).toBeInstanceOf(UnifiedGenerationRequestError);
    expect(refusal).toMatchObject({
      status: 422,
      fieldErrors: { 'settings.duration': "The run's length must equal its shots' total. Update the app, then generate again." },
    });
    expect(quoteModel).not.toHaveBeenCalled();
    expect(startVideo).not.toHaveBeenCalled();
  });

  it('still replays an attempt that was accepted before the rule', async () => {
    const { outcome, startVideo } = startShots(
      { duration: 5 },
      { id: 'generation-shots', prediction_id: 'provider-task-original', status: 'processing', cost: 70 },
    );

    await expect(outcome).resolves.toMatchObject({ predictionId: 'provider-task-original', idempotentReplay: true });
    expect(startVideo).not.toHaveBeenCalled();
  });
});

// The two fixes above, from the request body to the provider request, with the
// catalog's quote and the real start services.
describe('a page run the provider is sent', () => {
  const CLIP = 'https://signed.example.com/uploads/user-1/dance.mp4';
  const HERO = 'https://signed.example.com/uploads/user-1/hero.png';
  /** The database calls of the last start, readable after one that was refused. */
  let lastRpc: { mock: { calls: unknown[][] } } | null = null;
  const lastRpcNames = () => (lastRpc?.mock.calls ?? []).map(([fn]) => String(fn));

  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('KIE_AI_API_KEY', 'test-key');
    vi.stubEnv('KIE_PROVIDER_WEBHOOK_SECRET', 'test-webhook-secret');
    vi.stubEnv('KIE_WEBHOOK_HMAC_KEY', 'hmac-key');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://magicbooklet.com');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
    vi.stubEnv('GENERATION_MODEL_CATALOG_SOURCE', 'code');
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  async function startFromPage(body: Record<string, unknown>, { measuredSeconds = 4 }: { measuredSeconds?: number } = {}) {
    const { startUnifiedGenerationForRoute: startRoute } = await import('@/lib/unified-generation-start-service');
    const { startCatalogGeneration, startImageGeneration, startVideoGeneration } = await import('@/lib/generation-services');
    const { loadPublishedGenerationModelCatalog } = await import('@/lib/generation-model-catalog-store');
    const { catalog } = await loadPublishedGenerationModelCatalog({ platform: 'web', schemaVersion: 2 });

    const requests: Array<Record<string, unknown>> = [];
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (typeof init?.body === 'string') requests.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ code: 200, data: { taskId: 'provider-task-1' } }) } as Response;
    });
    const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
      if (fn === 'claim_generation_start_request') return { data: 'claimed', error: null };
      if (fn === 'start_generation') {
        return {
          data: { status: 'started', generation_id: 'generation-1', remaining_credits: 100, cost: args.p_cost },
          error: null,
        };
      }
      if (fn === 'attach_generation_provider_task') {
        return { data: { status: 'attached', generation_id: 'generation-1' }, error: null };
      }
      return { data: true, error: null };
    });
    lastRpc = rpc;
    const probeInputDuration = vi.fn(async () => measuredSeconds);

    const outcome = await startRoute(
      {
        request: new Request('http://localhost/api/generations', {
          method: 'POST',
          headers: { 'Idempotency-Key': `page-run-${String(body.modelId)}` },
        }),
        body: { ...body, catalogRevision: catalog.revision },
        userId: 'user-1',
        callerIsGuest: false,
        supabase: {} as never,
        adminSupabase: {
          rpc,
          from: vi.fn(() => {
            const builder = {
              select: () => builder,
              eq: () => builder,
              maybeSingle: async () => ({ data: null, error: null }),
            };
            return builder;
          }),
        } as never,
      },
      {
        resolveSource: vi.fn(async () => null) as never,
        enforceRateLimit: vi.fn(async () => undefined) as never,
        resolveInputSource: vi.fn(async (_client: unknown, url: string) => url),
        probeInputDuration,
        // The real starts. Keeping a run's inputs has its own suite.
        startCatalog: (params) => startCatalogGeneration({ ...params, persistInputMedia: false }),
        startImage: (params) => startImageGeneration({ ...params, persistInputMedia: false }),
        startVideo: (params) => startVideoGeneration({ ...params, persistInputMedia: false }),
      },
    );
    const reservation = rpc.mock.calls.find(([fn]) => fn === 'start_generation')?.[1];
    return { outcome, request: requests[0], reservation, probeInputDuration };
  }

  /** Refused with `message`, before the start's hold or any provider request. */
  async function expectRefusedFromPage(
    body: Record<string, unknown>,
    message: string,
    options: { measuredSeconds?: number } = {},
  ) {
    lastRpc = null;
    const refusal = await startFromPage(body, options).then(() => null, (error: unknown) => error);
    expect(refusal).toMatchObject({ status: 400, message });
    // The start's own claim on its request key is made; the credit hold is not.
    expect(lastRpcNames()).toContain('claim_generation_start_request');
    expect(lastRpcNames()).not.toContain('start_generation');
    expect(fetch).not.toHaveBeenCalled();
  }

  // The 2026-10-20 model check-up: these runs were held, sent, refused by Kie and refunded.
  describe('what Kie refuses', () => {
    it('refuses a Z-Image prompt past Kie’s 1,000 characters, and starts one at it', async () => {
      const zImage = (prompt: string) => ({
        kind: 'image',
        modelId: 'z-image',
        prompt,
        settings: { aspectRatio: '1:1' },
        inputs: [],
      });
      await expectRefusedFromPage(zImage('a'.repeat(1001)), 'Z-Image prompts support up to 1,000 characters.');

      const { outcome, request } = await startFromPage(zImage('a'.repeat(1000)));
      expect(outcome).toMatchObject({ success: true, modelId: 'z-image' });
      expect((request as { input?: { prompt?: string } } | undefined)?.input?.prompt).toBe('a'.repeat(1000));
    });

    it('refuses a Kling 3 Turbo prompt past 2,500 characters', async () => {
      await expectRefusedFromPage({
        kind: 'video',
        modelId: 'kling-3.0-turbo',
        prompt: 'a'.repeat(2501),
        shots: [],
        settings: { aspectRatio: '16:9', duration: 5, resolution: '720p' },
        inputs: [],
      }, 'Kling 3 Turbo prompts support up to 2,500 characters.');
    });

    it('sends Kling O3 the first shot’s prompt for a multi-shot run the page sends without one', async () => {
      const { outcome, request } = await startFromPage({
        kind: 'video',
        modelId: 'kling-o3',
        prompt: '',
        shots: [
          { prompt: 'Open on the harbour at dusk.', duration: 3 },
          { prompt: 'Cut to the lighthouse.', duration: 2 },
        ],
        settings: { aspectRatio: '16:9', sound: false, duration: 5, resolution: '720p', isMultiShot: true },
        inputs: [],
      });

      expect(outcome).toMatchObject({ success: true, modelId: 'kling-o3' });
      expect(request).toMatchObject({
        model: 'kling-3.0-omni/text-to-video',
        input: {
          prompt: 'Open on the harbour at dusk.',
          customize_multi_shots: true,
          multi_prompt: [
            { prompt: 'Open on the harbour at dusk.', duration: 3 },
            { prompt: 'Cut to the lighthouse.', duration: 2 },
          ],
        },
      });
    });

    it('refuses a motion clip that measures under 3 seconds', async () => {
      const STORAGE = 'https://project.supabase.co/storage/v1/object/sign/uploads/user-1';
      await expectRefusedFromPage({
        kind: 'motion',
        modelId: 'kling-2.6',
        prompt: '',
        shots: [],
        settings: { resolution: '720p', characterOrientation: 'video', duration: 3 },
        inputs: [
          { slot: 'characterImage', kind: 'image', url: `${STORAGE}/character.png?token=t` },
          { slot: 'referenceVideo', kind: 'video', url: `${STORAGE}/reference.mp4?token=t`, durationSeconds: 3 },
        ],
      }, 'Kling 2.6 reference video must be at least 3 seconds long. The reference video runs 2.4 seconds.', { measuredSeconds: 2.4 });
    });

    it('refuses a Seedance 2 reference clip that measures under 2 seconds', async () => {
      await expectRefusedFromPage({
        kind: 'video',
        modelId: 'seedance-2',
        prompt: 'Follow the dance in the clip.',
        shots: [],
        settings: { aspectRatio: '16:9', sound: false, duration: 5, resolution: '720p', referenceMode: 'elements' },
        inputs: [{ slot: 'videoReferences', kind: 'video', url: CLIP, label: 'Dance clip', durationSeconds: 2 }],
      }, 'Seedance 2 reference videos must be at least 2 seconds long. Dance clip runs 1.5 seconds.', { measuredSeconds: 1.5 });
    });

    it('refuses a Kling 3.0 video element that measures under 3 seconds, and starts one at 3', async () => {
      const element = {
        kind: 'video',
        modelId: 'kling-3.0-video',
        prompt: 'Replace the background motion with @dancer.',
        shots: [],
        settings: { aspectRatio: '16:9', sound: false, duration: 5, mode: 'std' },
        inputs: [{ slot: 'videoElements', kind: 'video', url: CLIP, label: 'Dancer', handle: '@dancer' }],
      };
      await expectRefusedFromPage(
        element,
        'Kling 3.0 Cinematic video elements must be at least 3 seconds long. Dancer runs 2.4 seconds.',
        { measuredSeconds: 2.4 },
      );

      const { outcome, request } = await startFromPage(element, { measuredSeconds: 3 });
      expect(outcome).toMatchObject({ success: true, modelId: 'kling-3.0-video' });
      expect(request).toMatchObject({
        model: 'kling-3.0/video',
        input: { kling_elements: [{ name: 'dancer', element_input_urls: [CLIP] }] },
      });
    });
  });

  // Installed app builds send a clip carried onto Kling 3.0 from a model whose clips take
  // no handle as `handle: null`. Kling reads no plain clip link, so the start used to hold
  // the run's credits and send it without the clip.
  describe('a Kling 3.0 clip that arrives without a handle', () => {
    const SECOND_CLIP = 'https://signed.example.com/uploads/user-1/turn.mp4';
    const klingClips = (prompt: string, inputs: Array<Record<string, unknown>>) => ({
      kind: 'video',
      modelId: 'kling-3.0-video',
      prompt,
      shots: [],
      settings: { aspectRatio: '16:9', sound: false, duration: 5, mode: 'std' },
      inputs: inputs.map((input) => ({ slot: 'videoElements', kind: 'video', ...input })),
    });

    it('is sent to Kie under a handle made from its name', async () => {
      const { outcome, request, reservation } = await startFromPage(klingClips(
        'A dancer on a rooftop at dusk.',
        [{ url: CLIP, label: 'Reference video', handle: null }],
      ));

      expect(outcome).toMatchObject({ success: true, modelId: 'kling-3.0-video' });
      expect(reservation).toBeDefined();
      expect(request).toMatchObject({
        model: 'kling-3.0/video',
        input: { kling_elements: [{ name: 'reference_video', element_input_urls: [CLIP] }] },
      });
    });

    it('leaves every handle a clip keeps to that clip, wherever it comes in the list', async () => {
      const { outcome, request } = await startFromPage(klingClips(
        'Follow the turn in @reference_video.',
        [
          { url: CLIP, label: 'Reference video', handle: null },
          { url: SECOND_CLIP, label: 'Reference video', handle: '@reference_video' },
        ],
      ));

      expect(outcome).toMatchObject({ success: true, modelId: 'kling-3.0-video' });
      expect(request).toMatchObject({
        input: {
          kling_elements: [
            { name: 'reference_video_2', element_input_urls: [CLIP] },
            { name: 'reference_video', element_input_urls: [SECOND_CLIP] },
          ],
        },
      });
    });

    // A remix of a run kept before clip handles: its words still name the handles the
    // source's clips had, and its clips come back with none. A made handle that took one
    // of those names would bind the mention to whichever clip came first.
    it('never takes a handle the prompt mentions, so a mention nothing holds is refused before the hold', async () => {
      await expectRefusedFromPage(
        klingClips('Keep the camera on @reference_video_2.', [
          { url: CLIP, label: 'Reference video', handle: null },
          { url: SECOND_CLIP, label: 'Reference video', handle: null },
        ]),
        'Unknown element mention: @reference_video_2',
      );
    });

    it('never takes a handle a shot mentions', async () => {
      await expectRefusedFromPage(
        {
          ...klingClips('', [
            { url: CLIP, label: 'Reference video', handle: null },
            { url: SECOND_CLIP, label: 'Reference video', handle: null },
          ]),
          shots: [
            { prompt: 'Open on the rooftop.', duration: 3 },
            { prompt: 'Cut to @reference_video_2 turning.', duration: 2 },
          ],
          settings: { aspectRatio: '16:9', sound: false, duration: 5, mode: 'std', isMultiShot: true },
        },
        'Unknown element mention: @reference_video_2',
      );
    });

    it('is held to Kling’s 3 second element minimum like a named clip', async () => {
      await expectRefusedFromPage(
        klingClips('A dancer on a rooftop at dusk.', [{ url: CLIP, label: 'Dancer', handle: null }]),
        'Kling 3.0 Cinematic video elements must be at least 3 seconds long. Dancer runs 2.4 seconds.',
        { measuredSeconds: 2.4 },
      );
    });
  });

  it('sends Seedance 2 a prepared clip by its asset id, measured by its link', async () => {
    const { outcome, request, reservation, probeInputDuration } = await startFromPage({
      kind: 'video',
      modelId: 'seedance-2',
      prompt: 'Follow the dance in the clip.',
      shots: [],
      settings: { aspectRatio: '16:9', sound: false, duration: 5, resolution: '720p', referenceMode: 'elements' },
      inputs: [{
        slot: 'videoReferences',
        kind: 'video',
        url: CLIP,
        assetId: 'asset-clip-1',
        label: 'Dance clip',
        storagePath: 'uploads/user-1/dance.mp4',
        durationSeconds: 4,
      }],
    });

    expect(outcome).toMatchObject({ success: true, predictionId: 'provider-task-1', modelId: 'seedance-2' });
    expect(probeInputDuration).toHaveBeenCalledWith(CLIP);
    expect(request).toMatchObject({
      model: 'bytedance/seedance-2',
      input: { reference_video_urls: ['asset-clip-1'] },
    });
    // What a remix restores the prepared asset from.
    expect(reservation?.p_workflow_settings).toMatchObject({
      referenceVideoUrls: [CLIP],
      seedanceAssets: { videos: [expect.objectContaining({ assetId: 'asset-clip-1', sourceUrl: CLIP })] },
    });
  });

  // 2026-11-04 re-review: a buyer's client prepares a picture from a recipe's copy (the asset route
  // imports the copy first and prepares the import) and sends the copy's own link beside the asset's
  // id. The run records the asset under that link, never the import's, so it is that link a remix of
  // the buyer's run is held to: no remix is handed the asset, even with an input that recorded it.
  it('records a picture prepared from a recipe’s copy under the copy’s link, whose asset no remix is handed', async () => {
    const COPY_LINK = 'https://project.supabase.co/storage/v1/object/sign/post_resource_files/seller-9/generation-references/gen-0/00-reference-image-row-9.png?token=read';
    const IMPORTED = 'https://project.supabase.co/storage/v1/object/sign/generation_inputs/user-1/recipe-imports/seller-9/gen-0/00-reference-image-row-9.png?token=fresh';
    // The buyer's unlock holds: the start imports the copy again, as their own file (`reuseRecipeFile`).
    vi.doMock('@/lib/generation-reference-copy-import', async (importOriginal) => ({
      ...await importOriginal<typeof import('@/lib/generation-reference-copy-import')>(),
      reuseRecipeFile: vi.fn(async ({ source }: { source: string }) => (source.includes('post_resource_files/seller-9/')
        ? { outcome: 'imported' as const, storagePath: 'generation_inputs/user-1/recipe-imports/seller-9/gen-0/00-reference-image-row-9.png', signedUrl: IMPORTED }
        : null)),
    }));
    const { outcome, request, reservation } = await startFromPage({
      kind: 'video',
      modelId: 'seedance-2',
      prompt: '@lead walks along the harbour at dusk.',
      shots: [],
      settings: { aspectRatio: '16:9', sound: false, duration: 5, resolution: '720p', referenceMode: 'elements' },
      inputs: [{ slot: 'imageReferences', kind: 'image', url: COPY_LINK, assetId: 'asset-mine', label: 'Lead', handle: '@lead' }],
    }).finally(() => vi.doUnmock('@/lib/generation-reference-copy-import'));

    expect(outcome).toMatchObject({ success: true, modelId: 'seedance-2' });
    expect(JSON.stringify(request)).toContain('asset-mine');
    const recorded = (reservation?.p_workflow_settings as { seedanceAssets?: unknown } | undefined)?.seedanceAssets;
    expect(recorded).toMatchObject({ images: [expect.objectContaining({ assetId: 'asset-mine', sourceUrl: COPY_LINK })] });

    const { preparedSeedanceAssetIdsFor } = await import('@/lib/generation-input-media');
    const kept = {
      id: 'row-lead', generationId: 'generation-1', mediaType: 'image' as const, role: 'reference_image', label: 'Lead', url: null,
      storagePath: 'generation_inputs/user-1/generation-1/00-reference_image.png', sourceGenerationId: null, sortOrder: 0,
      metadata: { seedanceAsset: { assetId: 'asset-mine', assetType: 'Image', status: 'active' } },
    };
    expect(preparedSeedanceAssetIdsFor(recorded, [kept], new Set([kept.id]), new Set(['user-1']))).toBeNull();
  });

  it('sends Nano Banana 2 the legend for a mentioned picture and keeps the prompt as written', async () => {
    const { outcome, request, reservation } = await startFromPage({
      kind: 'image',
      modelId: 'nano-banana-2',
      prompt: '@hero on a clean tabletop.',
      settings: { aspectRatio: '1:1', resolution: '1K' },
      inputs: [{
        slot: 'imageReferences',
        kind: 'image',
        url: HERO,
        label: 'Hero bottle',
        handle: '@hero',
        storagePath: 'uploads/user-1/hero.png',
      }],
    });

    expect(outcome).toMatchObject({ success: true, predictionId: 'provider-task-1', modelId: 'nano-banana-2' });
    const sent = request as { input?: { prompt?: string; image_input?: string[] } } | undefined;
    expect(sent?.input?.prompt).toContain('@hero = attached reference image 1 (Hero bottle)');
    expect(sent?.input?.image_input).toEqual([HERO]);
    expect(reservation?.p_prompt).toBe('@hero on a clean tabletop.');
    expect(reservation?.p_workflow_settings).toMatchObject({ compiledPrompt: sent?.input?.prompt });
  });

  // docs/model-api-references/muse-image-2-0.md: Muse Image reads its pictures as @Image1, @Image2 …, not
  // by a legend, so it stays off the generic adapter, which knows only the legend (PR 1210's review).
  describe('Muse Image 2.0', () => {
    const MODEL_SHOT = 'https://signed.example.com/uploads/user-1/model.png';
    const picture = (url: string, handle?: string) => ({
      slot: 'imageReferences', kind: 'image', url, storagePath: new URL(url).pathname.slice(1), ...(handle ? { handle } : {}),
    });
    const run = (prompt: string, inputs: unknown[]) => ({
      kind: 'image', modelId: 'muse-image-2.0', prompt, settings: { aspectRatio: '1:1', resolution: '2K' }, inputs,
    });

    it('is sent each picture by the name of its place, and keeps the prompt as written', async () => {
      const { outcome, request, reservation } = await startFromPage(run(
        'Put @hero in the hand of @model.',
        [picture(MODEL_SHOT, '@model'), picture(HERO, '@hero')],
      ));

      expect(outcome).toMatchObject({ success: true, modelId: 'muse-image-2.0' });
      expect(request).toMatchObject({
        model: 'muse/image-2-0',
        input: {
          prompt: 'Put @Image2 in the hand of @Image1.',
          images: [MODEL_SHOT, HERO],
          aspect_ratio: '1:1',
          resolution: '2K',
          output_format: 'jpeg',
        },
      });
      expect(reservation).toMatchObject({ p_prompt: 'Put @hero in the hand of @model.', p_cost: 1 });
    });

    it('names the right picture when only a later one came with a name', async () => {
      const { request } = await startFromPage(run('Put @hero in her hand.', [picture(MODEL_SHOT), picture(HERO, '@hero')]));
      expect(request).toMatchObject({ input: { prompt: 'Put @Image2 in her hand.', images: [MODEL_SHOT, HERO] } });
    });

    it('is refused a name with no picture behind it before anything is held', async () => {
      await expectRefusedFromPage(
        run('Light it like @Image3.', [picture(HERO, '@hero')]),
        'Muse Image 2.0 reads @Image3 as an attached picture, and this run has one. Mention a picture by its @name, or attach it.',
      );
    });
  });

  // Product decision 20: a motion run on this route is held to Kie's own 2,500 characters.
  describe('a motion run’s prompt', () => {
    // Links the start resolves as they are, as this file's video runs send theirs: the motion start
    // resolves its inputs too, and this harness has no storage to sign one again from.
    const motionRun = (prompt: string) => startFromPage({
      kind: 'motion',
      modelId: 'kling-2.6',
      prompt,
      shots: [],
      settings: { resolution: '720p', characterOrientation: 'video', duration: 4 },
      inputs: [
        { slot: 'characterImage', kind: 'image', url: HERO },
        { slot: 'referenceVideo', kind: 'video', url: CLIP, durationSeconds: 4 },
      ],
    });

    it('is refused past 2,500 characters, before anything is held', async () => {
      await expect(motionRun('a'.repeat(MOTION_PROMPT_MAX_LENGTH + 1))).rejects.toMatchObject({
        status: 400,
        message: `Prompts support up to ${MOTION_PROMPT_MAX_LENGTH} characters.`,
      });
      expect(fetch).not.toHaveBeenCalled();
    });

    it('starts at 2,500 characters', async () => {
      const atLimit = 'a'.repeat(MOTION_PROMPT_MAX_LENGTH);
      const { outcome, request, reservation } = await motionRun(atLimit);

      expect(outcome).toMatchObject({ success: true, predictionId: 'provider-task-1', modelId: 'kling-2.6' });
      expect((request as { input?: { prompt?: string } } | undefined)?.input?.prompt).toBe(atLimit);
      expect(reservation?.p_prompt).toBe(atLimit);
    });
  });
});

// A remix of another creator's motion run, from the body the motion page posts to the inputs the
// run keeps. The route, the catalog's quote, the dispatch, the motion start and the keeping of its
// inputs are the real ones; the remix gate's copy of each kept input is stood in for.
describe('a remix’s motion run', () => {
  const ORIGINAL = 'generation-original';
  const CREATOR = 'creator-a';
  const REMIXER = 'remixer-b';
  const STORAGE = 'https://project.supabase.co/storage/v1/object/sign';
  /** The original run's kept inputs, in its creator's folder. */
  const PICTURE = `generation_inputs/${CREATOR}/${ORIGINAL}/00-character_image.png`;
  const CLIP = `generation_inputs/${CREATOR}/${ORIGINAL}/01-motion_reference_video.mp4`;
  /** A kept input as the remix was read with it, and the remixer's copy the remix gate makes of it. */
  const remixLink = (path: string) => `${STORAGE}/${path}?token=remix-read`;
  const copyOf = (path: string) => path.replace(`${CREATOR}/${ORIGINAL}`, `${REMIXER}/remix-imports/${ORIGINAL}`);
  const copyLink = (path: string) => `${STORAGE}/${copyOf(path)}?token=copy`;
  /** The database calls of the last start, readable after one that was refused. */
  let lastRpcNames: () => string[] = () => [];

  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('KIE_AI_API_KEY', 'test-key');
    vi.stubEnv('KIE_PROVIDER_WEBHOOK_SECRET', 'test-webhook-secret');
    vi.stubEnv('KIE_WEBHOOK_HMAC_KEY', 'hmac-key');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://magicbooklet.com');
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.co');
    vi.stubEnv('GENERATION_MODEL_CATALOG_SOURCE', 'code');
    vi.stubGlobal('fetch', vi.fn());
    // The remix gate hands the remixer the original's kept inputs, each as a copy of their own, and
    // nothing else of anyone's.
    vi.doMock('@/lib/generation-input-media-import', () => ({
      importSharedGenerationInputMedia: vi.fn(async ({ source }: { source: string }) => {
        const kept = [PICTURE, CLIP].find((path) => source.includes(path));
        return kept
          ? { outcome: 'imported', storagePath: copyOf(kept), signedUrl: copyLink(kept) }
          : { outcome: 'not-eligible' };
      }),
      resolveRemixResultMedia: vi.fn(async () => ({ outcome: 'not-eligible' })),
    }));
    // None of these inputs is a recipe file: no kept row of the remixer's marks one (#678's check,
    // which reads those rows as the service).
    vi.doMock('@/lib/generation-reference-copy-import', () => ({
      createRecipeCopyReads: () => new Map(),
      reuseRecipeFile: vi.fn(async () => null),
      findHeldRecipeCopy: vi.fn(async () => null),
    }));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  // Once, after the last test: an unmock queued after each test raced the next test's mock of the same
  // module, and about half the runs had a test's start bound to the module itself.
  afterAll(() => {
    vi.doUnmock('@/lib/generation-input-media-import');
    vi.doUnmock('@/lib/generation-reference-copy-import');
  });

  /**
   * The remix started as the motion page posts it, with `picture` over its restored picture, under
   * the caller's client `supabase` (which signs the caller's own files, where a test gives it storage).
   */
  async function startRemix({ picture = {}, supabase = {} }: { picture?: Record<string, unknown>; supabase?: unknown } = {}) {
    const { startUnifiedGenerationForRoute: startRoute } = await import('@/lib/unified-generation-start-service');
    const { loadPublishedGenerationModelCatalog } = await import('@/lib/generation-model-catalog-store');
    const { catalog } = await loadPublishedGenerationModelCatalog({ platform: 'web', schemaVersion: 2 });

    const requests: Array<Record<string, unknown>> = [];
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (typeof init?.body === 'string') requests.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ code: 200, data: { taskId: 'provider-task-1' } }) } as Response;
    });
    const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
      if (fn === 'claim_generation_start_request') return { data: 'claimed', error: null };
      if (fn === 'start_generation') {
        return {
          data: { status: 'started', generation_id: 'generation-1', remaining_credits: 100, cost: args.p_cost },
          error: null,
        };
      }
      if (fn === 'attach_generation_provider_task') {
        return { data: { status: 'attached', generation_id: 'generation-1' }, error: null };
      }
      return { data: true, error: null };
    });
    lastRpcNames = () => rpc.mock.calls.map(([fn]) => fn);
    /** The inputs the run keeps, as `generation_input_media` rows. */
    const keptInputs: Array<Record<string, unknown>> = [];
    const adminSupabase = {
      rpc,
      from: vi.fn((table: string) => {
        if (table === 'generation_input_media') {
          return {
            insert: async (row: Record<string, unknown>) => {
              keptInputs.push({ id: `input-${keptInputs.length + 1}`, ...row });
              return { data: null, error: null };
            },
          };
        }
        const builder = {
          select: () => builder,
          eq: () => builder,
          maybeSingle: async () => ({ data: null, error: null }),
        };
        return builder;
      }),
      // The files the run keeps its own copies of: the remixer's copies the remix gate made.
      storage: {
        from: vi.fn(() => ({
          download: vi.fn(async (path: string) => ({
            data: new Blob([path], { type: path.endsWith('.mp4') ? 'video/mp4' : 'image/png' }),
            error: null,
          })),
          upload: vi.fn(async () => ({ data: null, error: null })),
        })),
      },
    };

    const outcome = await startRoute(
      {
        request: new Request('http://localhost/api/generations', {
          method: 'POST',
          headers: { 'Idempotency-Key': 'remix-motion-run' },
        }),
        // As the motion page posts a remix's restored inputs: the links the remix was read with,
        // the files they name, and the run they came from.
        body: {
          kind: 'motion',
          modelId: 'kling-2.6',
          catalogRevision: catalog.revision,
          prompt: '',
          settings: { resolution: '720p', characterOrientation: 'video', duration: 5 },
          inputs: [
            {
              slot: 'characterImage',
              kind: 'image',
              url: remixLink(PICTURE),
              label: 'Character image',
              storagePath: PICTURE,
              sourceGenerationId: ORIGINAL,
              ...picture,
            },
            {
              slot: 'referenceVideo',
              kind: 'video',
              url: remixLink(CLIP),
              label: 'Reference video',
              storagePath: CLIP,
              sourceGenerationId: ORIGINAL,
              durationSeconds: 5,
            },
          ],
          sourceGenerationId: ORIGINAL,
        },
        userId: REMIXER,
        callerIsGuest: false,
        supabase: supabase as never,
        adminSupabase: adminSupabase as never,
      },
      {
        resolveSource: vi.fn(async () => ORIGINAL) as never,
        enforceRateLimit: vi.fn(async () => undefined) as never,
        probeInputDuration: vi.fn(async () => 5),
      },
    );
    return { outcome, request: requests[0], keptInputs, rpc };
  }

  // A remix's inputs are its original creator's, and a recipe left at its default shares exactly
  // those (showcase-publish-service: `onlyRowIds`, the inputs whose origin is `others`). The run
  // kept its picture and clip as the copies it sent, which name the remixer, so publishing the
  // remix shared neither, and told the creator their recipe held uploads of their own.
  it('keeps the picture and clip it brought from its original as that creator’s, so its recipe shares them', async () => {
    const { outcome, request, keptInputs } = await startRemix();

    expect(outcome).toMatchObject({ success: true, predictionId: 'provider-task-1' });
    // The provider is sent the remixer's copies, which are theirs to send.
    expect(request).toMatchObject({ input: { input_urls: [copyLink(PICTURE)], video_urls: [copyLink(CLIP)] } });
    expect(keptInputs.map((row) => row.role)).toEqual(['character_image', 'motion_reference_video']);

    const { loadGenerationInputOrigins } = await import('@/lib/post-resource-bundles-server');
    const stored = createStoredRows({ generation_input_media: keptInputs, profiles: [], generations: [] });
    const origins = await loadGenerationInputOrigins({
      supabase: stored.client,
      ownerUserId: REMIXER,
      generationId: 'generation-1',
    });
    expect([...origins.byRowId.values()]).toEqual(['others', 'others']);
    expect(origins.hasOwn).toBe(false);
  });

  // The picture is held to what the clip is held to when it is measured: a link the provider can
  // fetch, and a refusal that says what to do, before anything is held. A creator who put another
  // creator's never-kept upload in its place (a legacy post's) was told media must belong to them;
  // one whose own file storage would not sign again had it sent as the media proxy's relative link,
  // which Kie cannot fetch, after the credits were held.
  it.each([
    {
      label: 'another creator’s upload that no remix shares',
      picture: {
        url: `${STORAGE}/uploads/${CREATOR}/hero.png?token=t`,
        storagePath: `uploads/${CREATOR}/hero.png`,
        sourceGenerationId: null,
      },
      signs: true,
    },
    {
      label: 'the remixer’s own, which storage would not sign again',
      picture: {
        url: `${STORAGE}/generation_inputs/${REMIXER}/generation-own/00-character_image.png?token=t`,
        storagePath: `generation_inputs/${REMIXER}/generation-own/00-character_image.png`,
        sourceGenerationId: null,
      },
      signs: false,
    },
  ])('refuses $label as a picture to add again, before anything is held', async ({ picture, signs }) => {
    const { mapGenerationStartRouteError } = await import('@/lib/unified-generation-route-service');
    const supabase = {
      storage: {
        from: vi.fn(() => ({
          createSignedUrl: vi.fn(async (filePath: string) => (signs
            ? { data: { signedUrl: `${STORAGE}/${filePath}?token=fresh` }, error: null }
            : { data: null, error: { message: 'The signing service is unavailable.' } })),
        })),
      },
    };

    const refusal = await startRemix({ picture, supabase }).then(() => null, (error: unknown) => error);

    expect(refusal).toMatchObject({ status: 422, failureCode: 'invalid_input_media' });
    // What the motion page is answered with, and shows.
    expect(mapGenerationStartRouteError(refusal, { logEvent: 'motion_start_failed', fallbackMessage: 'Failed.' })).toEqual({
      ok: false,
      status: 422,
      body: {
        code: 'invalid_input_media',
        error: 'The character picture could not be used. Add your own character picture, then retry.',
      },
    });
    // The start's claim on its request key is made; the credit hold is not.
    expect(lastRpcNames()).toContain('claim_generation_start_request');
    expect(lastRpcNames()).not.toContain('start_generation');
    expect(fetch).not.toHaveBeenCalled();
  });
});

// The source a start keeps credits the post with a remix and tells its creator,
// so this start asks Remix's own question (`source-generation.ts`). Every other
// start in this file stubs `resolveSource`: a start that stopped asking would
// pass them all.
describe('a run started from someone else’s post', () => {
  const SOURCE = {
    id: '3f8f0c70-9a54-4f6e-8f5a-1c2d3e4f5a6b',
    user_id: 'creator-1',
    is_public: true,
    model: 'kling-3.0/video',
    template_run_id: null,
    template_run_step_id: null,
    remix_recipe_mode: null,
    // What the start's own replay lookup selects.
    prediction_id: 'creator-task',
    status: 'succeeded',
    cost: 10,
  };
  let records: BackendLogRecord[] = [];
  let restoreSink: () => void = () => undefined;

  beforeEach(() => {
    records = [];
    restoreSink = setBackendLogSink((record) => {
      records.push(record);
    });
  });

  afterEach(() => {
    restoreSink();
  });

  /** One of the four starts a model's run is handed to (`adapterKey`), with a request it takes. */
  type StartedRun = {
    kind: 'image' | 'video' | 'motion';
    adapterKey: 'kie-task-v1' | 'image-v1' | 'video-v1' | 'motion-v1';
    inputs?: Array<Record<string, unknown>>;
  };
  const CATALOG_RUN: StartedRun = { kind: 'video', adapterKey: 'kie-task-v1' };
  const INPUT_LINK = 'https://media.example.supabase.co/storage/v1/object/sign/generation_inputs/user-1';

  async function startFromSource({
    blocks = [],
    callerId = 'user-1',
    callerIsGuest = false,
    source = SOURCE,
    posts,
    sourcePostId,
    run = CATALOG_RUN,
    startCatalog = vi.fn(async () => ({
      predictionId: 'provider-task',
      generationId: 'generation-1',
      remainingCredits: 50,
      cost: 10,
    })),
  }: {
    blocks?: Array<{ blocker_user_id: string; blocked_user_id: string }>;
    callerId?: string;
    callerIsGuest?: boolean;
    /** The creation the start names, and its post where that is not the exposed public one. */
    source?: Record<string, unknown> & { id: string; user_id: string };
    posts?: Array<Record<string, unknown>>;
    /** The post the start says it came from, where it says. */
    sourcePostId?: string;
    startCatalog?: ReturnType<typeof vi.fn>;
    /** Which of the four starts the run's model is served by, and what its request holds for it. */
    run?: StartedRun;
  } = {}) {
    const started = { predictionId: 'provider-task', generationId: 'generation-1', remainingCredits: 50, cost: 10 };
    const startImage = vi.fn(async () => started);
    const startVideo = vi.fn(async () => started);
    const startMotion = vi.fn(async () => started);
    const resolveInputSource = vi.fn(async (...call: [unknown, string, string, { sourcePostId?: string | null }?]) => call[1]);
    // The service client: the source, the tables Remix reads, and the start's claim and lock.
    const stored = createStoredRows({ generations: [source], ...remixSourceTables(source, { blocks, ...(posts ? { posts } : {}) }) }, {
      claim_generation_start_request: () => 'claimed',
      try_acquire_backend_job_lock: () => true,
      release_backend_job_lock: () => true,
      // Nobody here paid for the source's recipe, so a refused remix starts an ordinary run.
      remix_source_held_paid: () => false,
    });
    const outcome = await startUnifiedGenerationForRoute(
      {
        request: new Request('http://localhost/api/generations', {
          method: 'POST',
          headers: { 'Idempotency-Key': 'remix-start-1' },
        }),
        body: {
          kind: run.kind,
          modelId: 'catalog-only-video',
          catalogRevision: 'catalog-v2',
          prompt: 'A lighthouse in a storm',
          settings: { duration: 5 },
          ...(run.inputs ? { inputs: run.inputs } : {}),
          sourceGenerationId: source.id,
          ...(sourcePostId ? { sourcePostId } : {}),
        },
        userId: callerId,
        callerIsGuest,
        supabase: { label: 'user-client' } as never,
        adminSupabase: stored.client as never,
      },
      {
        loadCatalog: vi.fn(async () => ({
          catalog: {
            schemaVersion: 2,
            revision: 'catalog-v2',
            defaults: { image: null, video: null, motion: null, [run.kind]: 'catalog-only-video' },
            models: [],
          },
          operations: new Map([['catalog-only-video', {
            modelId: 'catalog-only-video',
            kind: run.kind,
            adapterKey: run.adapterKey,
            providerModelMap: { default: 'provider/catalog-only-video' },
            adapterConfig: {},
            pricingStrategy: 'flat',
            pricingConfig: { credits: 10 },
            validationStrategy: 'descriptor-rules-v1',
            validationConfig: {},
            verificationConfig: {},
          }]]),
          source: 'database' as const,
          releaseId: 'release-v2',
          releaseSchemaVersion: 2,
        })) as never,
        quoteModel: vi.fn(() => ({
          modelId: 'catalog-only-video',
          catalogRevision: 'catalog-v2',
          normalizedSettings: { duration: 5 },
          costCredits: 10,
        })) as never,
        enforceRateLimit: vi.fn(async () => undefined) as never,
        startCatalog: startCatalog as never,
        startImage: startImage as never,
        startVideo: startVideo as never,
        startMotion: startMotion as never,
        // A motion run's clip is measured before it is priced: the link it was sent as, five seconds.
        resolveInputSource: resolveInputSource as never,
        probeInputDuration: vi.fn(async () => 5),
      },
    );
    return { outcome, startCatalog, startImage, startVideo, startMotion, resolveInputSource };
  }

  it('starts it as a remix of that post when Remix would hand the caller its recipe', async () => {
    const { outcome, startCatalog } = await startFromSource();

    expect(outcome).toMatchObject({ success: true, predictionId: 'provider-task' });
    expect(startCatalog).toHaveBeenCalledWith(expect.objectContaining({ sourceGenerationId: SOURCE.id }));
  });

  it('starts a run from a creator who blocked the caller as an ordinary one', async () => {
    const { outcome, startCatalog } = await startFromSource({
      blocks: [{ blocker_user_id: SOURCE.user_id, blocked_user_id: 'user-1' }],
    });

    expect(outcome).toMatchObject({ success: true, predictionId: 'provider-task' });
    expect(startCatalog).toHaveBeenCalledWith(expect.objectContaining({ sourceGenerationId: null }));
    // Refused by the rule: a read that failed on the way would have been logged.
    expect(records.filter((record) => record.level === 'error')).toEqual([]);
  });

  // Remix serves a guest nothing but its own creations.
  it('starts a guest’s run from someone else’s post as an ordinary one', async () => {
    const { outcome, startCatalog } = await startFromSource({ callerId: 'guest-1', callerIsGuest: true });

    expect(outcome).toMatchObject({ success: true, predictionId: 'provider-task' });
    expect(startCatalog).toHaveBeenCalledWith(expect.objectContaining({ sourceGenerationId: null }));
    expect(records.filter((record) => record.level === 'error')).toEqual([]);
  });

  // "Anyone with the link" (owner, 2026-12-02), with the link as the key at the start too
  // (2026-12-03): the request names the post it came from, `sourcePostId`.
  describe('shared by link', () => {
    const LINK_POST_ID = '7a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
    const ENDED_LINK_POST_ID = '11111111-2222-4333-8444-555555555555';
    const LINK_ONLY_SOURCE = { ...SOURCE, is_public: false, archived_at: null, moderation_removed_at: null };
    const LINK_ONLY_POST = { ...exposedPostOf(SOURCE), id: LINK_POST_ID, visibility: 'unlisted' };
    const shared = { source: LINK_ONLY_SOURCE, posts: [LINK_ONLY_POST] };

    it('starts a remix for the holder of the link, and hands the run the post as the key to its creator’s files', async () => {
      const { outcome, startCatalog } = await startFromSource({ ...shared, sourcePostId: LINK_POST_ID });

      expect(outcome).toMatchObject({ success: true, predictionId: 'provider-task' });
      expect(startCatalog).toHaveBeenCalledWith(expect.objectContaining({
        sourceGenerationId: SOURCE.id,
        sourcePostId: LINK_POST_ID,
      }));
    });

    // Each of the four starts copies its creator's kept inputs under the post the run names, so the
    // one the model's adapter picks has to be handed it: a start left without it is refused every
    // file of an original shared by link.
    it.each([
      ['the catalog start', 'startCatalog', { kind: 'video', adapterKey: 'kie-task-v1' }],
      ['the image start', 'startImage', { kind: 'image', adapterKey: 'image-v1' }],
      ['the video start', 'startVideo', { kind: 'video', adapterKey: 'video-v1' }],
      ['the motion start', 'startMotion', {
        kind: 'motion',
        adapterKey: 'motion-v1',
        inputs: [
          { slot: 'characterImage', kind: 'image', url: `${INPUT_LINK}/character.png?token=signed` },
          { slot: 'referenceVideo', kind: 'video', url: `${INPUT_LINK}/reference.mp4?token=signed`, durationSeconds: 5 },
        ],
      }],
    ] as const)('hands %s the post the run names', async (_label, startName, run) => {
      const starts = await startFromSource({ ...shared, sourcePostId: LINK_POST_ID, run: run as StartedRun });

      expect(starts.outcome).toMatchObject({ success: true, predictionId: 'provider-task' });
      expect(starts[startName]).toHaveBeenCalledTimes(1);
      expect(starts[startName]).toHaveBeenCalledWith(expect.objectContaining({
        sourceGenerationId: SOURCE.id,
        sourcePostId: LINK_POST_ID,
      }));
    });

    // A motion run's clip is resolved once more before the start, to be measured for its price:
    // a remix's restored clip is its creator's file, copied under the same post.
    it('measures a motion run’s clip under the post the run names', async () => {
      const clip = `${INPUT_LINK}/reference.mp4?token=signed`;
      const { outcome, resolveInputSource } = await startFromSource({
        ...shared,
        sourcePostId: LINK_POST_ID,
        run: {
          kind: 'motion',
          adapterKey: 'motion-v1',
          inputs: [
            { slot: 'characterImage', kind: 'image', url: `${INPUT_LINK}/character.png?token=signed` },
            { slot: 'referenceVideo', kind: 'video', url: clip, durationSeconds: 5 },
          ],
        },
      });

      expect(outcome).toMatchObject({ success: true });
      expect(resolveInputSource).toHaveBeenCalledWith(
        { label: 'user-client' },
        clip,
        'user-1',
        expect.objectContaining({ sourcePostId: LINK_POST_ID }),
      );
    });

    // Someone who once held a link kept the creation's id. Its post was deleted and the creation
    // shared again by a new link they were never given.
    it.each([
      ['names no post', undefined],
      ['names the post the creation was shared by before', ENDED_LINK_POST_ID],
    ])('starts nothing for a request that %s, and answers as for a private creation', async (_label, sourcePostId) => {
      const startCatalog = vi.fn();
      const refusals = await Promise.all([
        startFromSource({ ...shared, sourcePostId, startCatalog }).catch((error: unknown) => error),
        // A creation nobody shared: the same answer, word for word.
        startFromSource({ source: LINK_ONLY_SOURCE, posts: [], sourcePostId, startCatalog }).catch((error: unknown) => error),
      ]);

      for (const refusal of refusals) {
        expect(refusal).toBeInstanceOf(SourceGenerationValidationError);
        expect(refusal).toMatchObject({ status: 400, message: SOURCE_NOT_FOUND });
      }
      expect(startCatalog).not.toHaveBeenCalled();
    });

    it('starts the owner’s own run from it whatever post the request names', async () => {
      const { startCatalog } = await startFromSource({ ...shared, callerId: SOURCE.user_id });

      expect(startCatalog).toHaveBeenCalledWith(expect.objectContaining({ sourceGenerationId: SOURCE.id }));
    });
  });

  it('starts a remix of a public post whether or not the request names a post', async () => {
    const { startCatalog } = await startFromSource({ sourcePostId: '11111111-2222-4333-8444-555555555555' });

    expect(startCatalog).toHaveBeenCalledWith(expect.objectContaining({ sourceGenerationId: SOURCE.id }));
  });
});
