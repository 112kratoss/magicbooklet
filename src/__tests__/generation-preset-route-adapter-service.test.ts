import { describe, expect, it, vi } from 'vitest';

import { BackendRateLimitError } from '@/lib/backend-rate-limit';
import { PresetRequestError } from '@/lib/generation-preset-run';
import {
  getPresetListRouteResponse,
  getPresetRouteResponse,
  postPresetQuoteRouteResponse,
} from '@/lib/generation-preset-route-adapter-service';
import { startPresetRunForRoute } from '@/lib/generation-preset-run-route-service';
import { hashGenerationStartIdempotencyKey } from '@/lib/generation-start-idempotency';
import { currentGenerationPresetVersionId } from '@/lib/generation-preset-scope';
import type { UnifiedGenerationRouteInput } from '@/lib/unified-generation-route-service';
import type { PresetSummary } from '../../ugc-mobile/lib/preset-policy/preset-policy';

const SUMMARY: PresetSummary = {
  slug: 'cosplay-transition',
  version: 3,
  name: 'Cosplay transition',
  tagline: null,
  description: null,
  outputKind: 'video',
  aspectRatio: '9:16',
  demo: { before: [], after: null },
  boxes: [{ key: 'photo', kind: 'image', label: 'Your photo', tip: null, required: true, minSeconds: null, maxSeconds: null }],
  price: { credits: 168, followsLength: false, sampleSeconds: null },
  staged: false,
};

function request(path: string, init: RequestInit & { token?: string } = {}) {
  const headers = new Headers(init.headers);
  if (init.token) headers.set('Authorization', `Bearer ${init.token}`);
  return new Request(`https://magicbooklet.test${path}`, { ...init, headers });
}

function dependencies(overrides: Record<string, unknown> = {}) {
  return {
    createServiceClient: vi.fn(() => ({}) as never),
    createUserClient: vi.fn(() => ({ auth: { getUser: async () => ({ data: { user: { id: 'user-1' } }, error: null }) } }) as never),
    enforceBackendRateLimit: vi.fn(async () => undefined),
    getFeedNetworkKeyHash: vi.fn(() => 'network-hash'),
    logError: vi.fn(),
    listPresets: vi.fn(async () => ({ presets: [SUMMARY] })),
    listShownStudioTemplates: vi.fn(async () => ['anime-studio']),
    getPreset: vi.fn(async () => ({ preset: SUMMARY })),
    quotePreset: vi.fn(async () => ({ version: 3, costCredits: 168 })),
    ...overrides,
  };
}

describe('the preset read routes', () => {
  it('lets the edge keep a visitor\'s list, keyed apart from any token\'s', async () => {
    const deps = dependencies();
    const response = await getPresetListRouteResponse({ request: request('/api/presets?platform=web'), dependencies: deps as never });
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('public, s-maxage=60, stale-while-revalidate=300');
    expect(response.headers.get('Vary')).toContain('Authorization');
    expect(await response.json()).toEqual({ presets: [SUMMARY], studioTemplates: ['anime-studio'] });
    expect(deps.listPresets).toHaveBeenCalledWith(expect.objectContaining({ platform: 'web' }));
    expect(deps.enforceBackendRateLimit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ scope: 'generation-preset:read', key: 'network-hash' }));
  });

  it('keeps a token\'s answer private, counts it against the viewer, and takes the app\'s platform from its header', async () => {
    const deps = dependencies();
    const response = await getPresetListRouteResponse({
      request: request('/api/presets', { token: 'jwt', headers: { 'x-magicbooklet-client': 'mobile' } }),
      dependencies: deps as never,
    });
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(deps.listPresets).toHaveBeenCalledWith(expect.objectContaining({ platform: 'mobile' }));
    expect(deps.enforceBackendRateLimit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ key: 'user-1' }));
  });

  it('says which of the studio\'s templates are on, and leaves it out rather than fail when that cannot be read', async () => {
    const ask = async (deps: ReturnType<typeof dependencies>) => (await getPresetListRouteResponse({ request: request('/api/presets'), dependencies: deps as never })).json();
    expect(await ask(dependencies())).toEqual({ presets: [SUMMARY], studioTemplates: ['anime-studio'] });
    expect(await ask(dependencies({ listShownStudioTemplates: vi.fn(async () => []) }))).toEqual({ presets: [SUMMARY], studioTemplates: [] });
    const broken = dependencies({ listShownStudioTemplates: vi.fn(async () => { throw new Error('no table'); }) });
    expect(await ask(broken)).toEqual({ presets: [SUMMARY] });
    expect(broken.logError).toHaveBeenCalledWith('studio_template_switches_read_failed', expect.any(Error));
  });

  it('answers a token that does not verify 401, never the visitor\'s answer', async () => {
    const deps = dependencies({
      createUserClient: vi.fn(() => ({ auth: { getUser: async () => ({ data: { user: null }, error: new Error('expired') }) } })),
    });
    const response = await getPresetListRouteResponse({ request: request('/api/presets', { token: 'stale' }), dependencies: deps as never });
    expect(response.status).toBe(401);
    expect(deps.listPresets).not.toHaveBeenCalled();
  });

  it('answers 429 over the read limit', async () => {
    const deps = dependencies({
      enforceBackendRateLimit: vi.fn(async () => {
        throw new BackendRateLimitError({ allowed: false, limit: 300, remaining: 0, retryAfterSeconds: 60, resetAt: '2026-12-01T00:10:00Z' });
      }),
    });
    const response = await getPresetListRouteResponse({ request: request('/api/presets'), dependencies: deps as never });
    expect(response.status).toBe(429);
    expect(deps.listPresets).not.toHaveBeenCalled();
  });

  it('opens one template, never keeping a tester\'s staged version at the edge', async () => {
    const deps = dependencies({ getPreset: vi.fn(async () => ({ preset: { ...SUMMARY, staged: true } })) });
    const response = await getPresetRouteResponse({ request: request('/api/presets/cosplay-transition?version=4', { token: 'jwt' }), slug: 'cosplay-transition', dependencies: deps as never });
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(deps.getPreset).toHaveBeenCalledWith(expect.objectContaining({ slug: 'cosplay-transition', requestedVersion: 4, viewer: { platform: 'web', userId: 'user-1' } }));
  });

  it('answers PRESET_NOT_FOUND for an address that cannot be a template, without a read', async () => {
    const deps = dependencies();
    for (const [path, slug] of [['/api/presets/Bad_Slug', 'Bad_Slug'], ['/api/presets/ok-slug?version=zero', 'ok-slug']]) {
      const response = await getPresetRouteResponse({ request: request(path), slug, dependencies: deps as never });
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ code: 'PRESET_NOT_FOUND', error: 'This template is not available.' });
    }
    expect(deps.getPreset).not.toHaveBeenCalled();
  });

  it('quotes privately, and answers a preset refusal with its code and each box\'s problem', async () => {
    const ok = await postPresetQuoteRouteResponse({
      request: request('/api/presets/cosplay-transition/quote', { method: 'POST', body: JSON.stringify({ version: 3, inputs: [] }) }),
      slug: 'cosplay-transition',
      dependencies: dependencies() as never,
    });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await ok.json()).toEqual({ version: 3, costCredits: 168 });

    const refused = await postPresetQuoteRouteResponse({
      request: request('/api/presets/cosplay-transition/quote', { method: 'POST', body: JSON.stringify({ version: 3, inputs: [] }) }),
      slug: 'cosplay-transition',
      dependencies: dependencies({
        quotePreset: vi.fn(async () => {
          throw new PresetRequestError('Check the template\'s boxes, then try again.', 422, 'INVALID_PRESET_INPUTS', { 'inputs.clip': 'Use a clip of 30 seconds or less.' });
        }),
      }) as never,
    });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toEqual({
      code: 'INVALID_PRESET_INPUTS',
      error: 'Check the template\'s boxes, then try again.',
      fieldErrors: { 'inputs.clip': 'Use a clip of 30 seconds or less.' },
    });
  });
});

describe('the preset run route', () => {
  type Rows = {
    generation?: Record<string, unknown> | null;
    version?: Record<string, unknown> | null;
    preset?: Record<string, unknown> | null;
    queued?: Record<string, unknown> | null;
  };
  /** The service client the replay reads: one row per table, and every filter it was asked. */
  function adminClient(rows: Rows = {}) {
    const filters: Array<[string, string, unknown]> = [];
    const answers: Record<string, unknown> = {
      generations: rows.generation ?? null,
      generation_preset_versions: rows.version ?? null,
      generation_presets: rows.preset ?? null,
      generation_queued_submissions: rows.queued ?? null,
      profiles: { credits: 332 },
    };
    return {
      filters,
      from(table: string) {
        const chain = {
          select: () => chain,
          eq: (column: string, value: unknown) => {
            filters.push([table, column, value]);
            return chain;
          },
          maybeSingle: async () => ({ data: answers[table] ?? null, error: null }),
        };
        return chain;
      },
    };
  }

  function operationInput(body: unknown, userId: string | null = 'user-1', admin = adminClient()): UnifiedGenerationRouteInput {
    return {
      createAdminSupabase: vi.fn(() => admin as never),
      createUserSupabase: vi.fn(() => ({ auth: { getUser: async () => ({ data: { user: userId ? { id: userId } : null }, error: null }) } }) as never),
      kieApiKey: 'kie-key',
      readRequestBody: async () => body,
      request: request('/api/presets/cosplay-transition/runs', { method: 'POST', headers: { 'Idempotency-Key': '6f1c1e9a-7a0e-4b1f-9d8a-2b9c3f4e5a6b' } }),
    };
  }

  const prepared = {
    presetVersionId: 'version-3',
    version: 3,
    statusPath: '/api/generate-video',
    startBody: { kind: 'video', modelId: 'gemini-omni-video', catalogRevision: 'rev-1', prompt: 'hidden', settings: {}, inputs: [] },
    inputBoxes: ['photo', 'clip'],
  };

  it('runs the creators\' start with the body the server built, inside the preset\'s scope', async () => {
    const seen: Array<{ body: unknown; version: string | null }> = [];
    const postUnifiedGenerationForRoute = vi.fn(async (input: { readRequestBody?: () => Promise<unknown> }) => {
      seen.push({ body: await input.readRequestBody?.(), version: currentGenerationPresetVersionId() });
      return { ok: true as const, body: { success: true, generationId: 'gen-1', cost: 168, modelId: 'gemini-omni-video', catalogRevision: 'rev-1' } };
    });
    const result = await startPresetRunForRoute(operationInput({ version: 3, inputs: [], idempotencyKey: 'body-key' }), 'cosplay-transition', {
      preparePresetStart: vi.fn(async () => prepared),
      postUnifiedGenerationForRoute: postUnifiedGenerationForRoute as never,
    });
    expect(result).toEqual({
      ok: true,
      body: { success: true, generationId: 'gen-1', cost: 168, preset: { slug: 'cosplay-transition', version: 3 }, statusPath: '/api/generate-video' },
    });
    expect(seen).toEqual([{ body: { ...prepared.startBody, idempotencyKey: 'body-key' }, version: 'version-3' }]);
    // Outside the start, no preset is in scope.
    expect(currentGenerationPresetVersionId()).toBeNull();
  });

  it('passes the start\'s own refusals through, naming the page\'s boxes where it named the run\'s slots', async () => {
    const short = { ok: false as const, status: 402, body: { code: 'insufficient_credits', error: 'Insufficient credits.' } };
    expect(await startPresetRunForRoute(operationInput({ version: 3, inputs: [] }), 'cosplay-transition', {
      preparePresetStart: vi.fn(async () => prepared),
      postUnifiedGenerationForRoute: vi.fn(async () => short) as never,
    })).toEqual(short);

    const longer = {
      ok: false as const,
      status: 409,
      body: {
        code: 'REFERENCE_DURATION_CHANGED',
        error: 'Your reference media runs longer…',
        costCredits: 299,
        quotedCostCredits: 276,
        inputs: [{ index: 1, slot: 'videoReferences', durationSeconds: 13.1 }],
      },
    };
    expect(await startPresetRunForRoute(operationInput({ version: 3, inputs: [] }), 'cosplay-transition', {
      preparePresetStart: vi.fn(async () => prepared),
      postUnifiedGenerationForRoute: vi.fn(async () => longer) as never,
    })).toEqual({
      ok: false,
      status: 409,
      body: { ...longer.body, inputs: [{ box: 'clip', durationSeconds: 13.1 }] },
    });
  });

  // #988's recheck: a Check again was answered by the template and catalog as they are now, so a
  // release between a lost answer and the check refused the key, and the page charged a second run.
  describe('a start under a key that already started a run', () => {
    const started = {
      generation: { id: 'gen-1', prediction_id: 'kie-task-1', status: 'processing', cost: 168, preset_version_id: 'version-3' },
      version: { version: 3, model_kind: 'video', preset_id: 'preset-1' },
      preset: { slug: 'cosplay-transition' },
    };

    it('answers that run before the template, the catalog or the start are asked anything', async () => {
      const admin = adminClient(started);
      const preparePresetStart = vi.fn(async () => prepared);
      const postUnifiedGenerationForRoute = vi.fn();
      const result = await startPresetRunForRoute(operationInput({ version: 3, inputs: [] }, 'user-1', admin), 'cosplay-transition', {
        preparePresetStart,
        postUnifiedGenerationForRoute: postUnifiedGenerationForRoute as never,
      });
      expect(result).toEqual({
        ok: true,
        body: {
          success: true,
          predictionId: 'kie-task-1',
          generationId: 'gen-1',
          status: 'processing',
          remainingCredits: 332,
          cost: 168,
          idempotentReplay: true,
          preset: { slug: 'cosplay-transition', version: 3 },
          statusPath: '/api/generate-video',
        },
      });
      expect(preparePresetStart).not.toHaveBeenCalled();
      expect(postUnifiedGenerationForRoute).not.toHaveBeenCalled();
      expect(admin.filters).toContainEqual(['generations', 'client_request_key_hash', hashGenerationStartIdempotencyKey('user-1', '6f1c1e9a-7a0e-4b1f-9d8a-2b9c3f4e5a6b')]);
      expect(admin.filters).toContainEqual(['generations', 'user_id', 'user-1']);
    });

    it('answers a queued run by its own id, and one still being sent as still starting', async () => {
      const queued = adminClient({
        ...started,
        generation: { ...started.generation, prediction_id: null, status: 'pending' },
        queued: { generation_id: 'gen-1', user_id: 'user-1', model: 'gemini-omni-video', queued_at: '2026-12-01T00:00:00.000Z' },
      });
      expect(await startPresetRunForRoute(operationInput({ version: 3, inputs: [] }, 'user-1', queued), 'cosplay-transition'))
        .toMatchObject({ ok: true, body: { predictionId: 'gen-1', status: 'waiting', queued: true } });

      const sending = adminClient({ ...started, generation: { ...started.generation, prediction_id: null, status: 'pending' } });
      expect(await startPresetRunForRoute(operationInput({ version: 3, inputs: [] }, 'user-1', sending), 'cosplay-transition'))
        .toMatchObject({ ok: false, status: 409, body: { code: 'GENERATION_START_IN_PROGRESS' } });
    });

    it('starts as a first when the key holds no template\'s run', async () => {
      const preparePresetStart = vi.fn(async () => prepared);
      const postUnifiedGenerationForRoute = vi.fn(async () => ({ ok: true as const, body: { success: true } }));
      const creatorsRun = adminClient({ generation: { ...started.generation, preset_version_id: null } });
      await startPresetRunForRoute(operationInput({ version: 3, inputs: [] }, 'user-1', creatorsRun), 'cosplay-transition', {
        preparePresetStart,
        postUnifiedGenerationForRoute: postUnifiedGenerationForRoute as never,
      });
      expect(preparePresetStart).toHaveBeenCalledTimes(1);
    });
  });

  it('answers 401 with no account, 404 for an address that cannot be a template, and a preset refusal with its code', async () => {
    const preparePresetStart = vi.fn(async () => prepared);
    expect(await startPresetRunForRoute(operationInput({}, null), 'cosplay-transition', { preparePresetStart }))
      .toMatchObject({ ok: false, status: 401, body: { code: 'UNAUTHORIZED' } });
    expect(await startPresetRunForRoute(operationInput({}), 'NOT A SLUG', { preparePresetStart }))
      .toMatchObject({ ok: false, status: 404, body: { code: 'PRESET_NOT_FOUND' } });
    expect(preparePresetStart).not.toHaveBeenCalled();

    const changed = await startPresetRunForRoute(operationInput({ version: 2, inputs: [] }), 'cosplay-transition', {
      preparePresetStart: vi.fn(async () => {
        throw new PresetRequestError('This template was just updated. Check it again, then generate.', 409, 'PRESET_CHANGED');
      }),
    });
    expect(changed).toEqual({
      ok: false,
      status: 409,
      body: { code: 'PRESET_CHANGED', error: 'This template was just updated. Check it again, then generate.' },
    });
  });
});
