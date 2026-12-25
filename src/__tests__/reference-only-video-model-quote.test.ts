import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  CatalogError,
  GENERATION_MODEL_CATALOG_SCHEMA_VERSION,
  buildGenerationModelCatalog,
  quoteGenerationModel,
  type GenerationModelDescriptor,
  type GenerationModelQuoteInput,
} from '@/lib/generation-model-catalog';
import { buildCodeGenerationModelOperations, type GenerationModelOperationalConfig } from '@/lib/generation-model-runtime';
import {
  buildUnifiedGenerationQuoteInput,
  parseUnifiedGenerationRequest,
  startUnifiedGenerationForRoute,
} from '@/lib/unified-generation-start-service';

// A video model whose only pictures are reference pictures publishes no `referenceMode`
// control: it has one way to take a picture, so there is nothing to choose. A run that
// follows that description sends no `referenceMode`, and its pictures are references.
// Found on 2026-12-24 with Muse Video 2.0: such a run was read as a frames run and held
// to the two pictures a start frame and an end frame make.

const catalog = buildGenerationModelCatalog({
  platform: 'web',
  schemaVersion: GENERATION_MODEL_CATALOG_SCHEMA_VERSION,
});
const operations = new Map(buildCodeGenerationModelOperations().map((entry) => [entry.modelId, entry]));

function slotsOf(model: GenerationModelDescriptor) {
  return (model.inputModes ?? []).flatMap((mode) => mode.slots);
}

/** The models of that shape, read off the catalog: reference slots, no frame slot, no control. */
function referenceOnlyVideoModels(): GenerationModelDescriptor[] {
  return catalog.models.filter((model) => (
    model.kind === 'video'
    && !model.controls.some((control) => control.key === 'referenceMode')
    && !slotsOf(model).some((slot) => slot.role === 'startFrame' || slot.role === 'endFrame')
    && slotsOf(model).some((slot) => slot.key === 'imageReferences')
  ));
}

function video(modelId: string, run: Partial<GenerationModelQuoteInput> = {}): GenerationModelQuoteInput {
  return { kind: 'video', modelId, schemaVersion: 3, catalogRevision: null, settings: {}, ...run };
}

function refusalOf(input: GenerationModelQuoteInput): CatalogError {
  try {
    quoteGenerationModel(input);
  } catch (error) {
    if (error instanceof CatalogError) return error;
    throw error;
  }
  throw new Error(`${input.modelId} was priced, not refused.`);
}

/** A run as a start receives it: each picture in the slot `get_model` names, and no `referenceMode`. */
function referenceRunBody(modelId: string, pictures: number, settings: Record<string, unknown> = {}) {
  return {
    kind: 'video',
    modelId,
    catalogRevision: catalog.revision,
    prompt: 'A woman in a red raincoat hails a taxi on a rainy street at night.',
    settings,
    inputs: Array.from({ length: pictures }, (_, index) => ({
      slot: 'imageReferences',
      kind: 'image',
      url: `https://cdn.example.com/reference-${index + 1}.png`,
      storagePath: `uploads/user-1/reference-${index + 1}.png`,
      label: `Reference ${index + 1}`,
    })),
  };
}

describe('a video model whose only pictures are references', () => {
  it('is Muse Video 2.0 and Gemini Omni Video today', () => {
    // A model added with this shape is priced the same way, by its descriptor. This list is
    // here so that the next one is noticed, not so that it has to be registered anywhere.
    expect(referenceOnlyVideoModels().map((model) => model.id).sort()).toEqual([
      'gemini-omni-video',
      'muse-video-2.0',
    ]);
  });

  it('prices Muse Video 2.0 with six reference pictures and no referenceMode', () => {
    // What an agent sends after reading get_model: three settings, one slot, no mode.
    const ten = quoteGenerationModel(video('muse-video-2.0', {
      settings: { aspectRatio: '16:9', resolution: '720p', duration: 10 },
      inputCounts: { images: 6 },
    }));
    expect(ten.costCredits).toBe(60);
    expect(ten.normalizedSettings.referenceMode).toBe('elements');

    const thirty = quoteGenerationModel(video('muse-video-2.0', {
      settings: { duration: 30 },
      inputCounts: { images: 6 },
    }));
    expect(thirty.costCredits).toBe(180);
  });

  it('prices each of them at its most pictures exactly as the same run sent with referenceMode "elements"', () => {
    for (const model of referenceOnlyVideoModels()) {
      const most = slotsOf(model).find((slot) => slot.key === 'imageReferences')!.max;
      for (const images of [1, 2, 3, most]) {
        const followed = quoteGenerationModel(video(model.id, { inputCounts: { images } }));
        const spelled = quoteGenerationModel(video(model.id, { settings: { referenceMode: 'elements' }, inputCounts: { images } }));
        expect(followed, `${model.id} with ${images}`).toEqual(spelled);
      }
    }
  });

  it('prices the run a start builds from its inputs: slots named, no referenceMode', () => {
    for (const model of referenceOnlyVideoModels()) {
      const run = parseUnifiedGenerationRequest(referenceRunBody(model.id, 3));
      const followed = quoteGenerationModel(buildUnifiedGenerationQuoteInput(run));
      const spelled = quoteGenerationModel(buildUnifiedGenerationQuoteInput(
        parseUnifiedGenerationRequest(referenceRunBody(model.id, 3, { referenceMode: 'elements' })),
      ));
      expect(followed, model.id).toEqual(spelled);
      expect(followed.normalizedSettings.referenceMode, model.id).toBe('elements');
    }
  });

  it('moves no price: the mode never enters these models\' cost', () => {
    const settings = [{}, { duration: 4 }, { duration: 30 }];
    for (const model of referenceOnlyVideoModels()) {
      for (const base of settings) {
        // Gemini Omni Video takes no 4 or 30 second run; a refused setting is not a price.
        let text: number;
        try {
          text = quoteGenerationModel(video(model.id, { settings: base })).costCredits;
        } catch (error) {
          if (error instanceof CatalogError) continue;
          throw error;
        }
        for (const images of [1, 2]) {
          // One and two pictures were priced before this change too, read as frames.
          const asFrames = quoteGenerationModel(video(model.id, { settings: { ...base, referenceMode: 'frames' }, inputCounts: { images } }));
          const asReferences = quoteGenerationModel(video(model.id, { settings: { ...base, referenceMode: 'elements' }, inputCounts: { images } }));
          const followed = quoteGenerationModel(video(model.id, { settings: base, inputCounts: { images } }));
          expect(asFrames.costCredits, `${model.id} frames`).toBe(text);
          expect(asReferences.costCredits, `${model.id} references`).toBe(text);
          expect(followed.costCredits, `${model.id} followed`).toBe(text);
        }
      }
    }
    expect(quoteGenerationModel(video('muse-video-2.0', { settings: { duration: 10 } })).costCredits).toBe(60);
    expect(quoteGenerationModel(video('muse-video-2.0', { settings: { duration: 30 } })).costCredits).toBe(180);
  });

  it('leaves a run with no input, and a mode the request states, as they were', () => {
    // Text alone has nothing to read as a reference: its settings normalize as before.
    expect(quoteGenerationModel(video('muse-video-2.0')).normalizedSettings.referenceMode).toBe('frames');
    // A stated mode is the caller's, as it is for every model: both creators always state one.
    expect(quoteGenerationModel(video('muse-video-2.0', {
      settings: { referenceMode: 'frames' },
      inputCounts: { images: 2 },
    })).normalizedSettings.referenceMode).toBe('frames');
    expect(refusalOf(video('muse-video-2.0', {
      settings: { referenceMode: 'frames' },
      inputCounts: { images: 6 },
    })).fieldErrors).toEqual({ images: 'Muse Video 2.0 requires at most 2 images.' });
  });

  it('still refuses more pictures than the model takes, under the slot\'s name', () => {
    const refusal = refusalOf(video('muse-video-2.0', { inputCounts: { images: 11 } }));
    expect(refusal.code).toBe('INVALID_MODEL_SETTINGS');
    expect(refusal.fieldErrors).toEqual({
      imageReferences: 'Reference images supports up to 10.',
      images: 'Muse Video 2.0 requires at most 10 images.',
    });
  });
});

describe('the models that must not change', () => {
  it('reads a picture as a frame on a model with frame slots and no referenceMode control', () => {
    // Kling 3.0 has reference clips and no reference pictures: a picture is its start frame.
    const kling = catalog.models.find((model) => model.id === 'kling-3.0-video')!;
    expect(kling.controls.some((control) => control.key === 'referenceMode')).toBe(false);
    expect(slotsOf(kling).some((slot) => slot.role === 'startFrame')).toBe(true);
    const text = quoteGenerationModel(video('kling-3.0-video'));
    const framed = quoteGenerationModel(video('kling-3.0-video', { inputCounts: { images: 1 } }));
    expect(framed.normalizedSettings.referenceMode).toBe('frames');
    expect(framed.costCredits).toBe(text.costCredits);
    expect(refusalOf(video('kling-3.0-video', {
      settings: { referenceMode: 'elements' },
      inputCounts: { images: 1 },
    })).fieldErrors).toEqual({ images: 'Reusable image references are not available for Kling yet.' });

    // Hailuo 2.3 takes a start frame and nothing else.
    expect(quoteGenerationModel(video('hailuo-2.3', { inputCounts: { images: 1 } })).normalizedSettings.referenceMode)
      .toBe('frames');
  });

  it('reads pictures as references, and a stated "frames" as frames, on a model that lists the control', () => {
    const seedance = catalog.models.find((model) => model.id === 'seedance-2-5')!;
    expect(seedance.controls.some((control) => control.key === 'referenceMode')).toBe(true);
    expect(quoteGenerationModel(video('seedance-2-5')).normalizedSettings.referenceMode).toBe('frames');
    expect(quoteGenerationModel(video('seedance-2-5', { inputCounts: { images: 3 } })).normalizedSettings.referenceMode)
      .toBe('elements');
    expect(quoteGenerationModel(video('seedance-2-5', {
      settings: { referenceMode: 'frames' },
      inputCounts: { images: 2 },
    })).normalizedSettings.referenceMode).toBe('frames');
    expect(refusalOf(video('seedance-2-5', {
      settings: { referenceMode: 'frames' },
      inputCounts: { images: 3 },
    })).fieldErrors.images).toBe('Seedance 2.5 requires at most 2 images.');
  });

  it('gives an image or a motion run no referenceMode', () => {
    for (const model of catalog.models) {
      if (model.kind === 'video') continue;
      const inputCounts = model.kind === 'image'
        ? { images: Math.min(1, model.inputs.imageReferences?.max ?? 0) }
        : { images: 1, videos: 1 };
      let quote;
      try {
        quote = quoteGenerationModel({
          kind: model.kind,
          modelId: model.id,
          schemaVersion: 3,
          catalogRevision: null,
          settings: {},
          inputCounts,
          ...(model.kind === 'motion' ? { inputMetadata: { referenceVideoDurationsSeconds: [5] } } : {}),
        });
      } catch (error) {
        // A model that needs more than this to be priced says nothing about the mode.
        if (error instanceof CatalogError) continue;
        throw error;
      }
      expect(quote.normalizedSettings, model.id).not.toHaveProperty('referenceMode');
    }
  });
});

describe('starting a run of reference pictures with no referenceMode', () => {
  function start(body: Record<string, unknown>) {
    const started = { predictionId: 'provider-task', generationId: 'generation-1', remainingCredits: 40, cost: 60 };
    const startVideo = vi.fn(async () => started);
    const outcome = startUnifiedGenerationForRoute(
      {
        request: new Request('http://localhost/api/generations', {
          method: 'POST',
          headers: { 'Idempotency-Key': 'reference-only-run' },
        }),
        body,
        userId: 'user-1',
        callerIsGuest: false,
        supabase: { label: 'user-client' } as never,
        adminSupabase: {
          rpc: vi.fn(async (fn: string) => (
            fn === 'claim_generation_start_request' ? { data: 'claimed', error: null } : { data: true, error: null }
          )),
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
        // The code catalog and its own quote: what the start prices a run with.
        loadCatalog: vi.fn(async () => ({
          catalog,
          operations,
          source: 'code' as const,
          releaseId: null,
          releaseSchemaVersion: GENERATION_MODEL_CATALOG_SCHEMA_VERSION,
        })) as never,
        resolveSource: vi.fn(async () => null) as never,
        enforceRateLimit: vi.fn(async () => undefined) as never,
        startVideo: startVideo as never,
        startMotion: vi.fn() as never,
        resolveInputSource: vi.fn(async (...call: [unknown, string]) => call[1]) as never,
        probeInputDuration: vi.fn(async () => null),
      },
    );
    return { outcome, startVideo };
  }

  it('starts Muse Video 2.0 with six pictures as a references run at the quoted price', async () => {
    const run = start({
      ...referenceRunBody('muse-video-2.0', 6, { aspectRatio: '16:9', resolution: '720p', duration: 10 }),
      expectedCostCredits: 60,
    });
    await expect(run.outcome).resolves.toMatchObject({ success: true, modelId: 'muse-video-2.0' });
    expect(run.startVideo).toHaveBeenCalledTimes(1);
    expect(run.startVideo).toHaveBeenCalledWith(expect.objectContaining({
      model: 'muse-video-2.0',
      referenceMode: 'elements',
      quotedCostCredits: 60,
      duration: 10,
      startImageUrl: null,
      endImageUrl: null,
      imageUrls: Array.from({ length: 6 }, (_, index) => `https://cdn.example.com/reference-${index + 1}.png`),
    }));
  });

  it.each([
    ['one valid name among six', ['@june', null, null, null, null, null]],
    ['one name in a form no prompt can mention', ['mia', null, null, null, null, null]],
    ['a mention that names no picture stays unknown', [null, '@june', null]],
  ])('sends every picture it priced: %s', async (_label, handles) => {
    for (const modelId of ['muse-video-2.0', 'seedance-2-5']) {
      const body = referenceRunBody(modelId, handles.length, { duration: 10 });
      const run = start({
        ...body,
        prompt: '@june waits. @reference_1 passes.',
        inputs: body.inputs.map((input, index) => ({ ...input, handle: handles[index] })),
      });
      await run.outcome;
      const [[sent]] = run.startVideo.mock.calls as unknown as [[{ imageUrls: string[]; elementImageUrls: string[]; elements: Array<{ handle: string }> }]];
      expect([...sent.imageUrls, ...sent.elementImageUrls], modelId).toEqual(body.inputs.map((input) => input.url));
      expect(sent.elements.map((element) => element.handle), modelId).not.toContain('@reference_1');
    }
  });

  it('starts the same run exactly as before when the mode is stated', async () => {
    const followed = start(referenceRunBody('muse-video-2.0', 2, { duration: 10 }));
    const spelled = start(referenceRunBody('muse-video-2.0', 2, { duration: 10, referenceMode: 'elements' }));
    await followed.outcome;
    await spelled.outcome;
    const [[followedCall]] = followed.startVideo.mock.calls as unknown as [[Record<string, unknown>]];
    const [[spelledCall]] = spelled.startVideo.mock.calls as unknown as [[Record<string, unknown>]];
    for (const key of ['model', 'referenceMode', 'quotedCostCredits', 'duration', 'aspectRatio', 'resolution', 'mode', 'sound', 'imageUrls']) {
      expect(followedCall[key], key).toEqual(spelledCall[key]);
    }
  });
});

// The same run taken from the request body to the provider request: the catalog's quote, the
// adapter and the video start are the real ones, as in "a page run with a named reference
// picture" (unified-generation-start-service.test.ts), which states the mode as the page does.
describe('a run of reference pictures with no referenceMode, to the provider', () => {
  const CLIP = 'https://signed.example.com/uploads/user-1/walk.mp4';
  const CLIP_SECONDS = 4;
  const PICTURES = Array.from({ length: 6 }, (_, index) => `https://signed.example.com/uploads/user-1/reference-${index + 1}.png`);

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

  type Run = { modelId: string; settings: Record<string, unknown>; inputs: Array<Record<string, unknown>>; expectedCostCredits: number };
  const pictures = (count: number) => PICTURES.slice(0, count).map((url, index) => ({
    slot: 'imageReferences', kind: 'image', url, storagePath: `uploads/user-1/reference-${index + 1}.png`,
  }));

  async function providerRequestFor({ modelId, settings, inputs, expectedCostCredits }: Run) {
    const { startUnifiedGenerationForRoute: startRoute } = await import('@/lib/unified-generation-start-service');
    const { startVideoGeneration } = await import('@/lib/generation-services');
    const { loadPublishedGenerationModelCatalog } = await import('@/lib/generation-model-catalog-store');
    const published = await loadPublishedGenerationModelCatalog({ platform: 'web', schemaVersion: 2 });
    const held: number[] = [];
    const requests: Array<Record<string, unknown>> = [];
    vi.mocked(fetch).mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (typeof init?.body === 'string') requests.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ code: 200, data: { taskId: 'provider-task-1' } }) } as Response;
    });
    const outcome = await startRoute(
      {
        request: new Request('http://localhost/api/generations', {
          method: 'POST',
          headers: { 'Idempotency-Key': `reference-only-${modelId}-${inputs.length}-${JSON.stringify(settings)}` },
        }),
        body: {
          kind: 'video',
          modelId,
          catalogRevision: published.catalog.revision,
          prompt: 'A woman in a red raincoat hails a taxi on a rainy street at night.',
          settings,
          inputs,
          expectedCostCredits,
        },
        userId: 'user-1',
        callerIsGuest: false,
        supabase: {} as never,
        adminSupabase: {
          rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
            if (fn === 'claim_generation_start_request') return { data: 'claimed', error: null };
            if (fn === 'start_generation') {
              held.push(Number(args.p_cost));
              return { data: { status: 'started', generation_id: 'generation-1', remaining_credits: 100, cost: args.p_cost }, error: null };
            }
            if (fn === 'attach_generation_provider_task') {
              return { data: { status: 'attached', generation_id: 'generation-1' }, error: null };
            }
            return { data: true, error: null };
          }),
          from: vi.fn(() => {
            const builder = { select: () => builder, eq: () => builder, maybeSingle: async () => ({ data: null, error: null }) };
            return builder;
          }),
        } as never,
      },
      {
        resolveSource: vi.fn(async () => null) as never,
        enforceRateLimit: vi.fn(async () => undefined) as never,
        resolveInputSource: vi.fn(async (...call: [unknown, string]) => call[1]) as never,
        probeInputDuration: vi.fn(async () => CLIP_SECONDS),
        startVideo: (params) => startVideoGeneration({ ...params, persistInputMedia: false }),
      },
    );
    return { outcome, request: requests[0], held };
  }

  it('sends Muse Video 2.0 all six as reference_images and holds the quoted 60 credits', async () => {
    const run = { modelId: 'muse-video-2.0', inputs: pictures(6), expectedCostCredits: 60 };
    const settings = { aspectRatio: '16:9', resolution: '720p', duration: 10 };
    const followed = await providerRequestFor({ ...run, settings });
    expect(followed.outcome).toMatchObject({ success: true, predictionId: 'provider-task-1', modelId: 'muse-video-2.0' });
    expect(followed.request).toMatchObject({
      model: 'muse/video-2-0',
      input: { ratio: '16:9', resolution: '720p', duration: 10, reference_images: PICTURES },
    });
    expect(followed.held).toEqual([60]);

    // And it is the request the same run makes with the mode stated, as the page states it.
    const spelled = await providerRequestFor({ ...run, settings: { ...settings, referenceMode: 'elements' } });
    expect({ ...followed.request, callBackUrl: null }).toEqual({ ...spelled.request, callBackUrl: null });
    expect(spelled.held).toEqual([60]);
  });

  it.each([
    { label: 'six pictures', count: 6, clip: false },
    { label: 'three pictures and a clip', count: 3, clip: true },
  ])('sends Gemini Omni Video $label and holds the quoted credits', async ({ count, clip }) => {
    const modelId = 'gemini-omni-video';
    const settings = { aspectRatio: '16:9', resolution: '720p', duration: 8 };
    const inputs = [
      ...pictures(count),
      ...(clip ? [{ slot: 'videoReferences', kind: 'video', url: CLIP, storagePath: 'uploads/user-1/walk.mp4', durationSeconds: CLIP_SECONDS }] : []),
    ];
    const cost = quoteGenerationModel(video(modelId, {
      settings,
      inputCounts: { images: count, videos: clip ? 1 : 0 },
      ...(clip ? { inputMetadata: { referenceVideoDurationsSeconds: [CLIP_SECONDS] } } : {}),
    })).costCredits;
    const followed = await providerRequestFor({ modelId, settings, inputs, expectedCostCredits: cost });
    expect(followed.outcome).toMatchObject({ success: true, modelId });
    expect(followed.request).toMatchObject({
      model: modelId,
      input: { image_urls: PICTURES.slice(0, count), ...(clip ? { video_list: [{ url: CLIP }] } : {}) },
    });
    expect(followed.held).toEqual([cost]);

    const spelled = await providerRequestFor({ modelId, settings: { ...settings, referenceMode: 'elements' }, inputs, expectedCostCredits: cost });
    expect({ ...followed.request, callBackUrl: null }).toEqual({ ...spelled.request, callBackUrl: null });
    expect(spelled.held).toEqual([cost]);
  });
});

// Production quotes from the published release, not from the code catalog: the descriptor and the
// pricing of the newest manifest entry of each model, as the release holds them.
describe('the released entries of these models', () => {
  type Manifest = { release: { revision: string; basedOnRevision: string }; entries: Array<{ modelId: string; publicDescriptor: unknown }> };
  const folder = path.resolve(process.cwd(), 'config/generation-model-catalog/releases');
  const manifests = readdirSync(folder).filter((file) => file.endsWith('.json')).map((file) => JSON.parse(readFileSync(path.join(folder, file), 'utf8')) as Manifest);
  /** How many releases it stands on: the order they publish in, which file names of one day do not give. */
  const age = ({ release }: Manifest): number => {
    const base = manifests.find((manifest) => manifest.release.revision === release.basedOnRevision);
    return base ? age(base) + 1 : 0;
  };
  const newestEntryOf = (modelId: string) => manifests
    .filter((manifest) => manifest.entries.some((entry) => entry.modelId === modelId))
    .sort((one, other) => age(one) - age(other)).at(-1)!
    .entries.find((entry) => entry.modelId === modelId)!;

  it.each([
    { modelId: 'muse-video-2.0', most: 10 },
    { modelId: 'gemini-omni-video', most: 7 },
  ])('prices $modelId with its most pictures and no referenceMode', ({ modelId, most }) => {
    const released = newestEntryOf(modelId);
    const release = {
      catalog: { ...catalog, models: [released.publicDescriptor as unknown as GenerationModelDescriptor] },
      operations: new Map([[modelId, released as unknown as GenerationModelOperationalConfig]]),
    };
    const quoted = (settings: Record<string, string>, images: number) => quoteGenerationModel(video(modelId, { settings, inputCounts: { images } }), release);
    for (const images of [1, 3, most]) {
      expect(quoted({}, images), `${images}`).toEqual(quoted({ referenceMode: 'elements' }, images));
      expect(quoted({}, images).costCredits, `${images}`).toBe(quoted({}, 0).costCredits);
    }
    expect(() => quoted({}, most + 1)).toThrow(CatalogError);
    expect(() => quoted({ referenceMode: 'frames' }, 3)).toThrow(CatalogError);
  });
});
