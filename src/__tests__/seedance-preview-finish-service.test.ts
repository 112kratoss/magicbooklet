import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import type { PublishedGenerationModelCatalogSnapshot } from '@/lib/generation-model-catalog-store';
import { buildCodeGenerationModelOperations, type GenerationModelOperationalConfig } from '@/lib/generation-model-runtime';

const idempotency = vi.hoisted(() => ({ requestHashes: [] as string[] }));

vi.mock('@/lib/backend-rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/backend-rate-limit')>()),
  enforceBackendRateLimit: vi.fn(async () => undefined),
}));

// The claim and its bookkeeping have tests of their own: here a start runs once, under a fixed hash.
vi.mock('@/lib/generation-start-idempotency', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/generation-start-idempotency')>()),
  withGenerationStartIdempotency: vi.fn(async ({ requestHash, start }: {
    requestHash: string;
    start: (clientRequestKeyHash: string) => Promise<unknown>;
  }) => {
    idempotency.requestHashes.push(requestHash);
    return start('client-request-key-hash');
  }),
}));

import {
  priceSeedancePreviewFinish,
  readSeedancePreviewFinishOffer,
  seedancePreviewFinishRefusal,
  startSeedancePreviewFinishForRoute,
  type SeedancePreviewRow,
} from '@/lib/seedance-preview-finish-service';
import { GenerationServiceError } from '@/lib/generation-services';
import { compilePromptWithElements } from '@/lib/image-elements';
import { withGenerationStartIdempotency } from '@/lib/generation-start-idempotency';

/**
 * Seedance 2.5's finish (owner, 2026-12-16): a preview made with Kie's draft mode is rendered again
 * at 1080p or 4k, priced as a direct run of the same recipe and inputs at that resolution
 * (docs/model-api-references/seedance-2-5-draft-2026-12-16.md). Kling 4.5 Preview's (owner,
 * 2026-12-26) is the same finish at 1080p alone, for 14 days (kling-4-5-preview.md, "Draft mode").
 */

const NOW = Date.parse('2026-12-16T12:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;

function preview(overrides: Partial<SeedancePreviewRow> = {}): SeedancePreviewRow {
  return {
    id: 'preview-1',
    user_id: 'user-1',
    model: 'seedance-2-5',
    status: 'succeeded',
    prompt: 'A lighthouse in a storm, the camera circling.',
    duration: 5,
    workflow_settings: {
      resolution: 'preview',
      aspectRatio: '16:9',
      sound: true,
      referenceMode: 'elements',
      seedancePreviewClipSeconds: [],
    },
    prediction_id: 'kie-draft-task-1',
    created_at: new Date(NOW - DAY).toISOString(),
    archived_at: null,
    moderation_removed_at: null,
    ...overrides,
  } as SeedancePreviewRow;
}

function withClips(seconds: unknown): SeedancePreviewRow {
  const row = preview();
  return { ...row, workflow_settings: { ...(row.workflow_settings as object), seedancePreviewClipSeconds: seconds } };
}

/** A Kling 4.5 preview: it takes no clip, so its clip seconds are always empty. */
function klingPreview(overrides: Partial<SeedancePreviewRow> = {}): SeedancePreviewRow {
  return preview({
    model: 'kling-4.5-preview',
    workflow_settings: { resolution: 'preview', aspectRatio: '16:9', referenceMode: 'frames', seedancePreviewClipSeconds: [] },
    ...overrides,
  });
}

function codeOperation(modelId = 'seedance-2-5'): GenerationModelOperationalConfig {
  return buildCodeGenerationModelOperations().find((operation) => operation.modelId === modelId)!;
}

function snapshot(operation: GenerationModelOperationalConfig = codeOperation()): PublishedGenerationModelCatalogSnapshot {
  return {
    catalog: buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2 }),
    operations: new Map([
      ...['seedance-2-5', 'kling-4.5-preview'].map((modelId) => [modelId, codeOperation(modelId)] as const),
      [operation.modelId, operation],
    ]),
    source: 'code',
    releaseId: null,
  } as PublishedGenerationModelCatalogSnapshot;
}

/**
 * The reads the finish makes: the accounts linked to the caller, the preview (theirs), a finish of
 * it still under way, and its saved inputs.
 */
function fakeSupabase(
  row: SeedancePreviewRow | null,
  inputs: unknown[] = [],
  { linked = [], underWay = [] }: { linked?: string[]; underWay?: unknown[] } = {},
) {
  const asked: Array<{ table: string; filters: Array<[string, unknown]> }> = [];
  const client = {
    from(table: string) {
      const entry = { table, filters: [] as Array<[string, unknown]> };
      asked.push(entry);
      const query: Record<string, unknown> = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          entry.filters.push([column, value]);
          return query;
        },
        in: (column: string, values: unknown) => {
          entry.filters.push([column, values]);
          return query;
        },
        maybeSingle: async () => ({ data: row, error: null }),
        order: async () => ({ data: inputs, error: null }),
        limit: async () => ({ data: underWay, error: null }),
        // The linked accounts' read is awaited as it stands.
        then: table === 'profiles'
          ? (resolve: (value: unknown) => unknown) => resolve({ data: linked.map((id) => ({ id })), error: null })
          : undefined,
      };
      return query;
    },
  };
  return { client: client as never, asked };
}

afterEach(() => {
  idempotency.requestHashes.length = 0;
});

describe('which previews can be finished', () => {
  it('finishes a preview that succeeded within its window', () => {
    expect(seedancePreviewFinishRefusal(preview(), NOW)).toBeNull();
  });

  it.each([
    ['a Seedance 2.5 run at 1080p', preview({ workflow_settings: { resolution: '1080p' } }), 'NOT_A_PREVIEW'],
    ['another model', preview({ model: 'seedance-2' }), 'NOT_A_PREVIEW'],
    ['a regular 480p run of Kling 4.5, which Kie cannot convert', klingPreview({ workflow_settings: { resolution: '480p' } }), 'NOT_A_PREVIEW'],
    ['a preview still rendering', preview({ status: 'processing' }), 'PREVIEW_NOT_READY'],
    ['a preview that failed', preview({ status: 'failed' }), 'PREVIEW_NOT_READY'],
    ['an archived preview', preview({ archived_at: new Date(NOW).toISOString() }), 'PREVIEW_UNAVAILABLE'],
    ['a preview moderation took down', preview({ moderation_removed_at: new Date(NOW).toISOString() }), 'PREVIEW_UNAVAILABLE'],
    ['a preview with no Kie task', preview({ prediction_id: null }), 'PREVIEW_UNAVAILABLE'],
    ['a preview whose clip lengths were not kept', withClips(undefined), 'PREVIEW_UNAVAILABLE'],
    ['a preview with a clip it could not measure', withClips([4.2, null]), 'PREVIEW_UNAVAILABLE'],
  ] as const)('refuses %s', (_name, row, code) => {
    expect(seedancePreviewFinishRefusal(row, NOW)?.code).toBe(code);
  });

  it("closes 30 minutes before Kie's 7 days run out, counted from the preview's own start", () => {
    const startedAt = NOW - 7 * DAY + 31 * 60 * 1000;
    expect(seedancePreviewFinishRefusal(preview({ created_at: new Date(startedAt).toISOString() }), NOW)).toBeNull();
    expect(seedancePreviewFinishRefusal(
      preview({ created_at: new Date(startedAt).toISOString() }),
      NOW + 60 * 1000,
    )?.code).toBe('PREVIEW_EXPIRED');
  });

  it("gives a Kling 4.5 preview Kie's 14 days, less the same 30 minutes", () => {
    const row = klingPreview({ created_at: new Date(NOW - 14 * DAY + 31 * 60 * 1000).toISOString() });
    expect(seedancePreviewFinishRefusal(row, NOW)).toBeNull();
    expect(seedancePreviewFinishRefusal(row, NOW + 60 * 1000)?.code).toBe('PREVIEW_EXPIRED');
  });
});

describe("a finish's price", () => {
  it("is a direct run's at the finish's resolution: 158 and 251 a second without a clip", () => {
    expect(priceSeedancePreviewFinish(codeOperation(), preview(), '1080p')).toBe(790);
    expect(priceSeedancePreviewFinish(codeOperation(), preview(), '4k')).toBe(1255);
  });

  it("bills the with-clip rate over the clips' seconds and the output, as a direct run would", () => {
    // 5 s out + 4.2 s of clip = 9.2 s: 95 a second at 1080p, 155 at 4k, rounded up.
    expect(priceSeedancePreviewFinish(codeOperation(), withClips([4.2]), '1080p')).toBe(874);
    expect(priceSeedancePreviewFinish(codeOperation(), withClips([4.2]), '4k')).toBe(1426);
  });

  it("is Kling 4.5's 1080p rate over the preview's seconds: 44.2 a second, rounded up", () => {
    const operation = codeOperation('kling-4.5-preview');
    expect(priceSeedancePreviewFinish(operation, klingPreview(), '1080p')).toBe(221);
    expect(priceSeedancePreviewFinish(operation, klingPreview({ duration: 3 }), '1080p')).toBe(133);
    expect(priceSeedancePreviewFinish(operation, klingPreview({ duration: 45 }), '1080p')).toBe(1989);
  });

  it('is never worked out for a preview whose clip lengths are unknown', () => {
    expect(() => priceSeedancePreviewFinish(codeOperation(), withClips(undefined), '4k'))
      .toThrow(expect.objectContaining({ code: 'PREVIEW_UNAVAILABLE' }));
  });
});

describe('the offer', () => {
  it("prices both finishes from the published catalog and says when it closes", async () => {
    const { client, asked } = fakeSupabase(preview());
    const offer = await readSeedancePreviewFinishOffer({
      adminSupabase: client,
      userId: 'user-1',
      generationId: 'preview-1',
      platform: 'web',
      now: NOW,
      loadCatalog: vi.fn(async () => snapshot()) as never,
    });

    expect(offer).toEqual({
      generationId: 'preview-1',
      state: 'open',
      closesAt: new Date(NOW - DAY + 7 * DAY - 30 * 60 * 1000).toISOString(),
      catalogRevision: buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2 }).revision,
      options: [
        { resolution: '1080p', label: '1080p', costCredits: 790 },
        { resolution: '4k', label: '4K', costCredits: 1255 },
      ],
    });
    // The preview is read as its owner's only.
    expect(asked.find((entry) => entry.table === 'generations'))
      .toEqual({ table: 'generations', filters: [['id', 'preview-1'], ['user_id', ['user-1']]] });
  });

  it('offers a Kling 4.5 preview 1080p alone, for 14 days', async () => {
    const offer = await readSeedancePreviewFinishOffer({
      adminSupabase: fakeSupabase(klingPreview()).client,
      userId: 'user-1',
      generationId: 'preview-1',
      platform: 'mobile',
      now: NOW,
      loadCatalog: vi.fn(async () => snapshot()) as never,
    });

    expect(offer).toMatchObject({
      state: 'open',
      closesAt: new Date(NOW - DAY + 14 * DAY - 30 * 60 * 1000).toISOString(),
      options: [{ resolution: '1080p', label: '1080p', costCredits: 221 }],
    });
  });

  it('finds a preview made as a guest before the account was linked, as the list shows it', async () => {
    // Review of #1102, finding 3: Studio lists a linked guest's creations, so Make final must find them.
    const { client, asked } = fakeSupabase(preview({ user_id: 'guest-1' }), [], { linked: ['guest-1'] });
    const offer = await readSeedancePreviewFinishOffer({
      adminSupabase: client,
      userId: 'user-1',
      generationId: 'preview-1',
      platform: 'web',
      now: NOW,
      loadCatalog: vi.fn(async () => snapshot()) as never,
    });

    expect(offer.state).toBe('open');
    expect(asked.find((entry) => entry.table === 'generations')!.filters)
      .toContainEqual(['user_id', ['user-1', 'guest-1']]);
  });

  it('offers nothing, and reads no catalog, once the window has closed or before the preview is ready', async () => {
    const loadCatalog = vi.fn(async () => snapshot());
    const closed = await readSeedancePreviewFinishOffer({
      adminSupabase: fakeSupabase(preview({ created_at: new Date(NOW - 8 * DAY).toISOString() })).client,
      userId: 'user-1',
      generationId: 'preview-1',
      platform: 'web',
      now: NOW,
      loadCatalog: loadCatalog as never,
    });
    const notReady = await readSeedancePreviewFinishOffer({
      adminSupabase: fakeSupabase(preview({ status: 'processing' })).client,
      userId: 'user-1',
      generationId: 'preview-1',
      platform: 'web',
      now: NOW,
      loadCatalog: loadCatalog as never,
    });

    expect(closed).toMatchObject({ state: 'closed', options: [], catalogRevision: null });
    expect(notReady).toMatchObject({ state: 'not-ready', options: [], catalogRevision: null });
    expect(loadCatalog).not.toHaveBeenCalled();
  });

  it("answers someone else's creation, or none, as not found, and a creation that is no preview as such", async () => {
    const read = (row: SeedancePreviewRow | null) => readSeedancePreviewFinishOffer({
      adminSupabase: fakeSupabase(row).client,
      userId: 'user-1',
      generationId: 'preview-1',
      platform: 'web',
      now: NOW,
      loadCatalog: vi.fn(async () => snapshot()) as never,
    });

    await expect(read(null)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    await expect(read(preview({ workflow_settings: { resolution: '720p' } })))
      .rejects.toMatchObject({ status: 409, code: 'NOT_A_PREVIEW' });
  });

  it.each([
    ['seedance-2-5', preview()],
    ['kling-4.5-preview', klingPreview()],
  ])('offers no finish under a published %s entry that names no finish model, rather than send the default one', async (modelId, row) => {
    const operation = codeOperation(modelId);
    const providerModelMap = Object.fromEntries(
      Object.entries(operation.providerModelMap).filter(([key]) => key !== 'finish'),
    );
    await expect(readSeedancePreviewFinishOffer({
      adminSupabase: fakeSupabase(row).client,
      userId: 'user-1',
      generationId: 'preview-1',
      platform: 'web',
      now: NOW,
      loadCatalog: vi.fn(async () => snapshot({ ...operation, providerModelMap })) as never,
    })).rejects.toMatchObject({ code: 'PREVIEW_UNAVAILABLE' });
  });
});

describe('starting a finish', () => {
  function startRequest(key = 'finish-key-1') {
    return new Request('http://localhost/api/generations/preview-1/finish', {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
    });
  }

  async function start(body: Record<string, unknown>, row: SeedancePreviewRow = preview(), inputs: unknown[] = []) {
    const startFinish = vi.fn(async () => ({
      predictionId: 'kie-finish-task-1',
      generationId: 'finish-1',
      remainingCredits: 210,
      cost: 1255,
    }));
    const payload = await startSeedancePreviewFinishForRoute({
      request: startRequest(),
      body,
      userId: 'user-1',
      generationId: 'preview-1',
      adminSupabase: fakeSupabase(row, inputs).client,
      platform: 'mobile',
      now: NOW,
      loadCatalog: vi.fn(async () => snapshot()) as never,
      startFinish: startFinish as never,
    });
    return { payload, startFinish };
  }

  it('sends the draft task to the finish model at the price shown, with the preview it renders again', async () => {
    const { payload, startFinish } = await start(
      { resolution: '4k', expectedCostCredits: 1255 },
      preview(),
      [{
        media_type: 'image',
        role: 'reference_image',
        label: 'Lighthouse',
        storage_path: 'user-1/generation-inputs/preview-1/lighthouse.png',
        source_generation_id: null,
        sort_order: 0,
        metadata: null,
      }],
    );

    expect(startFinish).toHaveBeenCalledWith(expect.objectContaining({
      model: 'seedance-2-5',
      providerModelId: 'bytedance/seedance-2-5-draft',
      resolution: '4k',
      cost: 1255,
      clientRequestKeyHash: 'client-request-key-hash',
      preview: expect.objectContaining({
        id: 'preview-1',
        predictionId: 'kie-draft-task-1',
        duration: 5,
        inputs: [expect.objectContaining({
          mediaType: 'image',
          role: 'reference_image',
          sourceStoragePath: 'user-1/generation-inputs/preview-1/lighthouse.png',
        })],
      }),
    }));
    expect(payload).toMatchObject({
      success: true,
      generationId: 'finish-1',
      predictionId: 'kie-finish-task-1',
      status: 'processing',
      cost: 1255,
      modelId: 'seedance-2-5',
    });
  });

  it('saves the whole prompt of a preview whose own was saved cut, from the one it was sent', async () => {
    const prompt = `${'The camera circles @tower in the storm. '.repeat(200)}The light goes out.`;
    const sent = compilePromptWithElements(prompt, [{ id: 'el-1', displayName: 'Tower', handle: '@tower', storagePath: null }], 'video');
    const row = preview({ prompt: prompt.slice(0, 5000) });
    const { startFinish } = await start(
      { resolution: '4k', expectedCostCredits: 1255 },
      { ...row, workflow_settings: { ...row.workflow_settings, compiledPrompt: sent } },
    );
    expect(startFinish).toHaveBeenCalledWith(expect.objectContaining({ preview: expect.objectContaining({ prompt }) }));

    const none = await start({ resolution: '4k', expectedCostCredits: 1255 }, preview({ prompt: null }));
    expect(none.startFinish).toHaveBeenCalledWith(expect.objectContaining({ preview: expect.objectContaining({ prompt: null }) }));
  });

  it("sends a Kling 4.5 preview to Kling's own finish model, as a run of that model", async () => {
    const { payload, startFinish } = await start({ resolution: '1080p', expectedCostCredits: 221 }, klingPreview());

    expect(startFinish).toHaveBeenCalledWith(expect.objectContaining({
      model: 'kling-4.5-preview',
      providerModelId: 'kling-4.5-preview/draft-to-video',
      resolution: '1080p',
      cost: 221,
    }));
    expect(payload).toMatchObject({ success: true, modelId: 'kling-4.5-preview' });
  });

  it("refuses 4K for a Kling 4.5 preview, which Kie finishes at 1080p alone, with nothing started", async () => {
    const startFinish = vi.fn();
    await expect(startSeedancePreviewFinishForRoute({
      request: startRequest(),
      body: { resolution: '4k', expectedCostCredits: 9999 },
      userId: 'user-1',
      generationId: 'preview-1',
      adminSupabase: fakeSupabase(klingPreview()).client,
      platform: 'web',
      now: NOW,
      loadCatalog: vi.fn(async () => snapshot()) as never,
      startFinish: startFinish as never,
    })).rejects.toMatchObject({ status: 400, code: 'INVALID_REQUEST', message: 'Choose 1080p.' });
    expect(startFinish).not.toHaveBeenCalled();
  });

  it('charges less than the price shown when the price fell, and refuses one that rose, with nothing started', async () => {
    const lower = await start({ resolution: '1080p', expectedCostCredits: 900 });
    expect(lower.startFinish).toHaveBeenCalledWith(expect.objectContaining({ cost: 790 }));

    const startFinish = vi.fn();
    await expect(startSeedancePreviewFinishForRoute({
      request: startRequest(),
      body: { resolution: '4k', expectedCostCredits: 1000 },
      userId: 'user-1',
      generationId: 'preview-1',
      adminSupabase: fakeSupabase(preview()).client,
      platform: 'web',
      now: NOW,
      loadCatalog: vi.fn(async () => snapshot()) as never,
      startFinish: startFinish as never,
    })).rejects.toSatisfy((error) => error instanceof GenerationServiceError && error.failureCode === 'cost_changed');
    expect(startFinish).not.toHaveBeenCalled();
  });

  it.each([
    ['a resolution the finish model does not take', { resolution: '720p', expectedCostCredits: 400 }],
    ['no resolution', { expectedCostCredits: 400 }],
    ['no price', { resolution: '4k' }],
    ['a price that is not a whole number', { resolution: '4k', expectedCostCredits: 12.5 }],
  ])('refuses %s before reading anything', async (_name, body) => {
    await expect(start(body)).rejects.toMatchObject({ status: 400, code: 'INVALID_REQUEST' });
    expect(idempotency.requestHashes).toEqual([]);
  });

  it('refuses a second finish at the same resolution while the first is under way', async () => {
    // Review of #1102, finding 4: a reload after an unconfirmed answer loses the client's key.
    const startFinish = vi.fn();
    const { client, asked } = fakeSupabase(preview(), [], { underWay: [{ id: 'finish-1' }] });
    await expect(startSeedancePreviewFinishForRoute({
      request: startRequest(),
      body: { resolution: '4k', expectedCostCredits: 1255 },
      userId: 'user-1',
      generationId: 'preview-1',
      adminSupabase: client,
      platform: 'web',
      now: NOW,
      loadCatalog: vi.fn(async () => snapshot()) as never,
      startFinish: startFinish as never,
    })).rejects.toMatchObject({ status: 409, code: 'PREVIEW_FINISH_IN_PROGRESS' });

    expect(startFinish).not.toHaveBeenCalled();
    const underWay = asked.filter((entry) => entry.table === 'generations')[1];
    expect(underWay.filters).toEqual(expect.arrayContaining([
      ['user_id', ['user-1']],
      ['workflow_settings->>seedancePreviewGenerationId', 'preview-1'],
      ['workflow_settings->>resolution', '4k'],
      ['status', ['pending', 'waiting', 'processing']],
    ]));
  });

  it('refuses a preview past its window with nothing started', async () => {
    await expect(start(
      { resolution: '4k', expectedCostCredits: 1255 },
      preview({ created_at: new Date(NOW - 8 * DAY).toISOString() }),
    )).rejects.toMatchObject({ code: 'PREVIEW_EXPIRED' });
  });

  it.each([
    ['seedance-2-5', preview()],
    ['kling-4.5-preview', klingPreview()],
  ])('answers a replayed key with the %s finish it started and the published revision, starting nothing', async (modelId, row) => {
    vi.mocked(withGenerationStartIdempotency).mockImplementationOnce(async () => ({
      predictionId: 'kie-finish-task-1',
      generationId: 'finish-1',
      remainingCredits: 210,
      cost: 1255,
      idempotentReplay: true,
    }));

    const { payload, startFinish } = await start({ resolution: '1080p', expectedCostCredits: 1255 }, row);

    expect(startFinish).not.toHaveBeenCalled();
    expect(payload).toMatchObject({
      success: true,
      predictionId: 'kie-finish-task-1',
      generationId: 'finish-1',
      cost: 1255,
      modelId,
      catalogRevision: buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2 }).revision,
      idempotentReplay: true,
    });
    expect(payload.catalogRevision).not.toBe('');
  });

  it('ties the key to the preview, so one key cannot finish two previews', async () => {
    const body = { resolution: '4k', expectedCostCredits: 1255 };
    await start(body);
    await startSeedancePreviewFinishForRoute({
      request: startRequest(),
      body,
      userId: 'user-1',
      generationId: 'preview-2',
      adminSupabase: fakeSupabase(preview({ id: 'preview-2' })).client,
      platform: 'web',
      now: NOW,
      loadCatalog: vi.fn(async () => snapshot()) as never,
      startFinish: vi.fn(async () => ({ predictionId: 'p', generationId: 'g', remainingCredits: 0, cost: 1255 })) as never,
    });

    expect(idempotency.requestHashes).toHaveLength(2);
    expect(idempotency.requestHashes[0]).not.toBe(idempotency.requestHashes[1]);
  });
});
