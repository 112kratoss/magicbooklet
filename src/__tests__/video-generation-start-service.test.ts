import { describe, expect, it, vi } from 'vitest';

import { createRemixSourceRows, linkOnlyPostOf, linkOnlySource } from '@/__tests__/fixtures/remix-source-rows';
import { buildGenerationModelCatalog, CatalogError } from '@/lib/generation-model-catalog';
import {
  startVideoGenerationForRoute,
  type VideoGenerationStartRouteClient,
} from '@/lib/video-generation-start-service';

const startVideoGenerationMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/generation-services', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/generation-services')>();
  return {
    ...actual,
    startVideoGeneration: startVideoGenerationMock,
  };
});

type SourceGenerationRow = {
  id: string;
  user_id: string;
  is_public: boolean;
};

function createClientMock({
  sourceGeneration = null,
  rateLimitAllowed = true,
  sharedByLinkPostId,
}: {
  sourceGeneration?: SourceGenerationRow | null;
  rateLimitAllowed?: boolean;
  /** The source's only post is one shared by link, under this id. */
  sharedByLinkPostId?: string;
} = {}) {
  const remixSourceRows = createRemixSourceRows(
    sourceGeneration,
    sourceGeneration && sharedByLinkPostId ? { posts: [linkOnlyPostOf(sourceGeneration, sharedByLinkPostId)] } : {},
  );
  const rpc = vi.fn(async (fn: string) => {
    if (fn === 'check_backend_rate_limit') {
      return {
        data: {
          allowed: rateLimitAllowed,
          limit: 30,
          remaining: rateLimitAllowed ? 29 : 0,
          retryAfterSeconds: rateLimitAllowed ? 0 : 45,
          resetAt: '2026-06-22T07:00:00.000Z',
        },
        error: null,
      };
    }

    if (fn === 'try_acquire_backend_job_lock') {
      return { data: true, error: null };
    }

    if (fn === 'release_backend_job_lock') {
      return { data: true, error: null };
    }

    if (fn === 'claim_generation_start_request') {
      return { data: 'claimed', error: null };
    }

    return { data: null, error: null };
  });

  const from = vi.fn((table: string) => {
    if (table !== 'generations') {
      // Refuses any table but those Remix reads.
      return remixSourceRows.client.from(table);
    }

    return {
      select() {
        const filters: Record<string, unknown> = {};
        const query = {
          eq(column: string, value: unknown) {
            filters[column] = value;
            return query;
          },
          or() {
            return query;
          },
          async maybeSingle() {
            if (filters.id && sourceGeneration?.id === filters.id) {
              return { data: sourceGeneration, error: null };
            }

            return { data: null, error: null };
          },
        };

        return query;
      },
    };
  });

  return {
    rpc,
    from,
    client: { rpc, from } as unknown as VideoGenerationStartRouteClient,
  };
}

describe('startVideoGenerationForRoute', () => {
  const catalogRevision = buildGenerationModelCatalog({ platform: 'mobile', schemaVersion: 1 }).revision;

  it('rejects stale catalog revisions before rate limits or provider starts', async () => {
    const userClient = createClientMock();
    const adminClient = createClientMock();

    await expect(startVideoGenerationForRoute({
      request: new Request('http://localhost/api/generate-video'),
      body: {
        prompt: 'A cinematic product video',
        model: 'kling-3.0-video',
        catalogRevision: 'stale-revision',
      },
      userId: 'user-1',
      callerIsGuest: false,
      supabase: userClient.client,
      adminSupabase: adminClient.client,
    })).rejects.toBeInstanceOf(CatalogError);

    expect(adminClient.rpc).not.toHaveBeenCalled();
    expect(startVideoGenerationMock).not.toHaveBeenCalled();
  });

  it('validates source access, rate limits, and starts with the server quote', async () => {
    startVideoGenerationMock.mockResolvedValueOnce({
      predictionId: 'task-video-1',
      generationId: 'gen-video-1',
      remainingCredits: 1576,
      cost: 100,
    });
    const userClient = createClientMock();
    // The source-generation row is readable only service-role since the
    // 2026-07-26 grant hardening, so the fixture lives on the admin client.
    // A creation shared by link, which is a source only to a start that names its post: the
    // source check has to be handed the post the body names, or this start is refused.
    const adminClient = createClientMock({
      sourceGeneration: linkOnlySource({
        id: '3f8f0c70-9a54-4f6e-8f5a-1c2d3e4f5a6b',
        user_id: 'creator-1',
      }),
      sharedByLinkPostId: '7a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d',
    });

    const result = await startVideoGenerationForRoute({
      request: new Request('http://localhost/api/generate-video', {
        headers: { 'idempotency-key': 'video-start-1' },
      }),
      body: {
        prompt: 'A cinematic product video',
        model: 'kling-3.0-video',
        duration: 5,
        aspectRatio: '16:9',
        mode: 'std',
        sound: false,
        startImageUrl: 'https://example.com/start.png',
        endImageUrl: 'https://example.com/end.png',
        sourceGenerationId: '3f8f0c70-9a54-4f6e-8f5a-1c2d3e4f5a6b',
        // The post the start came from, as a client sends it.
        sourcePostId: ' 7A1B2C3D-4E5F-4A6B-8C7D-0E1F2A3B4C5D ',
        catalogRevision,
      },
      userId: 'user-1',
      callerIsGuest: false,
      supabase: userClient.client,
      adminSupabase: adminClient.client,
    });

    expect(adminClient.rpc).toHaveBeenCalledWith('check_backend_rate_limit', expect.objectContaining({
      p_scope: 'media-generation:start',
      p_subject_key: 'user-1',
      p_limit: 30,
    }));
    expect(startVideoGenerationMock).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'user-1',
      model: 'kling-3.0-video',
      prompt: 'A cinematic product video',
      imageUrls: ['https://example.com/start.png', 'https://example.com/end.png'],
      startImageUrl: 'https://example.com/start.png',
      endImageUrl: 'https://example.com/end.png',
      mode: 'std',
      aspectRatio: '16:9',
      sound: false,
      duration: 5,
      resolution: '720p',
      fixedLens: false,
      referenceMode: 'frames',
      quotedCostCredits: 76,
      sourceGenerationId: '3f8f0c70-9a54-4f6e-8f5a-1c2d3e4f5a6b',
      // Read once (`readSourcePostId`) and handed on: the key to a creation shared by link.
      sourcePostId: '7a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d',
    }));
    expect(result).toEqual({
      success: true,
      predictionId: 'task-video-1',
      generationId: 'gen-video-1',
      status: 'processing',
      remainingCredits: 1576,
      cost: 100,
    });
  });

  it.each(['minimax-h3', 'wan-3.0', 'seedance-2'])(
    'never prices %s by a reference clip length the caller reports',
    async (model) => {
      // Kie bills these models for the reference seconds too. This route hands
      // the quote no lengths at all, whatever the body claims, so the catalog
      // refuses the clip before any hold instead of pricing it from a figure the
      // caller chose. POST /api/generations measures it.
      startVideoGenerationMock.mockClear();
      const adminClient = createClientMock();

      const refusal = await startVideoGenerationForRoute({
        request: new Request('http://localhost/api/generate-video', {
          headers: { 'idempotency-key': `video-reference-${model}` },
        }),
        body: {
          prompt: 'Follow the reference clip.',
          model,
          duration: 5,
          referenceMode: 'elements',
          referenceVideoUrls: ['https://example.com/reference.mp4'],
          referenceVideoDurations: [1],
          inputMetadata: { referenceVideoDurationsSeconds: [1] },
          catalogRevision,
        },
        userId: 'user-1',
        callerIsGuest: false,
        supabase: createClientMock().client,
        adminSupabase: adminClient.client,
      }).catch((error: unknown) => error);

      expect(refusal).toBeInstanceOf(CatalogError);
      expect(refusal).toMatchObject({
        code: 'INVALID_MODEL_SETTINGS',
        fieldErrors: expect.objectContaining({
          videoReferences: 'Reference videos requires duration metadata for every asset.',
        }),
      });
      expect(adminClient.rpc).not.toHaveBeenCalled();
      expect(startVideoGenerationMock).not.toHaveBeenCalled();
    },
  );

  it('forwards the server-only input-retention override without reading it from the body', async () => {
    startVideoGenerationMock.mockResolvedValueOnce({
      predictionId: 'task-video-private-template',
      generationId: 'gen-video-private-template',
      remainingCredits: 80,
      cost: 20,
    });
    const userClient = createClientMock();
    const adminClient = createClientMock();

    await startVideoGenerationForRoute({
      request: new Request('http://localhost/api/template-runs/run-1/start', {
        headers: { 'idempotency-key': 'video-private-template-start-1' },
      }),
      body: {
        prompt: 'A private template video',
        model: 'kling-3.0-video',
        // A public caller cannot override this through the request body.
        persistInputMedia: true,
      },
      userId: 'user-1',
      callerIsGuest: false,
      supabase: userClient.client,
      adminSupabase: adminClient.client,
      persistInputMedia: false,
    });

    expect(startVideoGenerationMock).toHaveBeenCalledWith(expect.objectContaining({
      persistInputMedia: false,
    }));
  });

  // In references mode the start reads `imageUrls` as reference pictures on Wan 2.7, the
  // one model that takes a first frame beside them. Handed the frame there as well, it
  // sent the frame as the reference and left the named picture out (2026-10-04).
  it('hands a first frame over as a frame only when the run has references', async () => {
    startVideoGenerationMock.mockResolvedValueOnce({
      predictionId: 'task-video-wan-first-frame',
      generationId: 'gen-video-wan-first-frame',
      remainingCredits: 80,
      cost: 120,
    });
    const userClient = createClientMock();
    const adminClient = createClientMock();

    await startVideoGenerationForRoute({
      request: new Request('http://localhost/api/generate-video', {
        headers: { 'idempotency-key': 'video-wan-first-frame-1' },
      }),
      body: {
        prompt: '@lead walks along the harbour at dusk.',
        model: 'wan-2.7',
        duration: 5,
        aspectRatio: '16:9',
        resolution: '1080p',
        referenceMode: 'elements',
        elements: [{
          id: 'reference-1',
          displayName: 'Hero shot',
          handle: '@lead',
          storagePath: 'uploads/user-1/lead.png',
          sourceGenerationId: null,
        }],
        elementImageUrls: ['https://example.com/lead.png'],
        startImageUrl: 'https://example.com/first-frame.png',
        catalogRevision,
      },
      userId: 'user-1',
      callerIsGuest: false,
      supabase: userClient.client,
      adminSupabase: adminClient.client,
    });

    expect(startVideoGenerationMock).toHaveBeenLastCalledWith(expect.objectContaining({
      model: 'wan-2.7',
      referenceMode: 'elements',
      elementImageUrls: ['https://example.com/lead.png'],
      startImageUrl: 'https://example.com/first-frame.png',
      imageUrls: [],
    }));
  });
});
