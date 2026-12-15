import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { canRepairPreview, hasRepairableMediaPreviews } from '@/lib/media-preview-repair';

vi.mock('node:dns/promises', async (importOriginal) => ({
  ...await importOriginal<typeof import('node:dns/promises')>(),
  lookup: vi.fn(async () => [{ address: '8.8.8.8', family: 4 }]),
}));

const previewMocks = vi.hoisted(() => ({
  createPostMediaPreview: vi.fn(async () => ({
    previewStoragePath: 'posts/user/source.preview.abc123.webp',
    previewThumbhash: 'thumbhash',
    previewStatus: 'ready',
    width: 400,
    height: 300,
  })),
}));

vi.mock('@/lib/post-media-preview', () => ({
  createPostMediaPreview: previewMocks.createPostMediaPreview,
}));

vi.mock('@/lib/generation-output-preview', () => ({
  createGenerationOutputPreview: vi.fn(),
}));

const renditionMocks = vi.hoisted(() => ({
  createPostMediaRendition: vi.fn(async () => ({
    status: 'ready' as const,
    renditionStoragePath: 'posts/user/clip.feed.abc123.mp4',
    renditionBytes: 2_031_616,
    width: 610,
    height: 1280,
    durationSeconds: 11.4,
  })),
}));

vi.mock('@/lib/post-media-rendition', () => ({
  createPostMediaRendition: renditionMocks.createPostMediaRendition,
}));

/**
 * Applies `.eq()` filters for real. The preview and rendition sweeps both query
 * post_media and are separated only by their filters, so a chain that ignored
 * them would hand the same rows to both passes.
 */
function createSelectChain(result: { data: unknown[] | null; error: Error | null }) {
  const equalities: Array<[string, unknown]> = [];
  const resolve = () => {
    if (!result.data) return result;
    // Filter only on columns a fixture actually models. Fixtures list just
    // the columns their case cares about, and treating an absent one as a
    // mismatch would drop rows the real query would have returned.
    const data = result.data.filter((row) => equalities.every(
      ([column, value]) => !(column in (row as Record<string, unknown>))
        || (row as Record<string, unknown>)[column] === value,
    ));
    return { ...result, data };
  };
  const chain = {
    eq: vi.fn((column: string, value: unknown) => {
      equalities.push([column, value]);
      return chain;
    }),
    in: vi.fn(() => chain),
    or: vi.fn(() => chain),
    is: vi.fn((column: string, value: unknown) => {
      equalities.push([column, value]);
      return chain;
    }),
    like: vi.fn(() => chain),
    lt: vi.fn(() => chain),
    not: vi.fn(() => chain),
    order: vi.fn(() => chain),
    limit: vi.fn(async () => resolve()),
    maybeSingle: vi.fn(async () => {
      const resolved = resolve();
      return {
        ...resolved,
        data: resolved.data?.[0] ?? null,
      };
    }),
    // Thenable so a query that ends at `.order()` resolves too: the per-post
    // repair is bounded by one post's media and takes no limit.
    then: (
      onfulfilled?: ((value: ReturnType<typeof resolve>) => unknown) | null,
      onrejected?: ((reason: unknown) => unknown) | null,
    ) => Promise.resolve(resolve()).then(onfulfilled, onrejected),
  };
  return chain;
}

/**
 * An update as PostgREST answers it: filters chain, awaiting the chain answers
 * `{ error }`, and `.select()` answers the rows the update matched, decided
 * from the filters it was given (an Error stands for a failed request).
 */
function createUpdateQuery(
  matched: (filters: Array<[string, unknown]>) => unknown[] | Error = () => [{ id: 'matched' }],
  onEq?: (column: string, value: unknown) => void,
) {
  const filters: Array<[string, unknown]> = [];
  const query = {
    eq: vi.fn((column: string, value: unknown) => {
      filters.push([column, value]);
      onEq?.(column, value);
      return query;
    }),
    select: vi.fn(async () => {
      const rows = matched(filters);
      return rows instanceof Error ? { data: null, error: rows } : { data: rows, error: null };
    }),
    then: (
      onfulfilled?: ((value: { error: null }) => unknown) | null,
      onrejected?: ((reason: unknown) => unknown) | null,
    ) => Promise.resolve({ error: null }).then(onfulfilled, onrejected),
  };
  return query;
}

/**
 * A record of what the sweeps hand the revocation queue. Claim RPCs named in
 * `claims` answer their rows, as the leased path sees them; every other RPC
 * is the admission fallback's missing function.
 */
function withQueueRecorder<T extends object>(client: T, claims: Record<string, unknown[]> = {}) {
  const queued: unknown[] = [];
  const fallback = withAdmissionFallback(client);
  return {
    queued,
    supabase: {
      ...fallback,
      rpc: async (name: string, args?: unknown) => {
        if (name in claims) return { data: claims[name], error: null };
        if (name !== 'queue_unrecorded_showcase_media') return fallback.rpc(name);
        queued.push(args);
        return { data: 1, error: null };
      },
    },
  };
}

function createRepairableProbeClient(results: Array<{ data: unknown[] | null; error: Error | null }>) {
  const limit = vi.fn(async () => {
    const result = results.shift();
    if (!result) throw new Error('Unexpected repairable probe query');
    return result;
  });
  const not = vi.fn(() => ({ limit }));
  const lt = vi.fn(() => ({ not }));
  const inFilter = vi.fn(() => ({ in: inFilter, lt }));
  const or = vi.fn(() => ({ in: inFilter }));
  const eq = vi.fn(() => ({ in: inFilter, or }));
  const select = vi.fn(() => ({ eq, in: inFilter }));
  const from = vi.fn(() => ({ select }));

  return {
    from,
    select,
    eq,
    or,
    in: inFilter,
    lt,
    not,
    limit,
  };
}

/**
 * F14 added a byte-admission RPC in front of the rendition claim, with a
 * fallback to the previous count-only query for databases that have not applied
 * the migration. These fixtures model exactly that database, so every
 * assertion below keeps testing the fallback path it was written for; the
 * admission path has its own coverage.
 */
function withAdmissionFallback<T extends object>(client: T) {
  return {
    ...client,
    rpc: async (name: string) => ({
      data: null,
      error: {
        code: 'PGRST202',
        message: `Could not find the function public.${name} in the schema cache`,
      },
    }),
  };
}

describe('rendition byte admission (F14)', () => {
  function createAdmissionClient(rows: unknown[]) {
    const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
    const selects: string[] = [];
    return {
      rpcCalls,
      selects,
      client: {
        rpc: async (fn: string, args: Record<string, unknown>) => {
          rpcCalls.push({ fn, args });
          return { data: rows, error: null };
        },
        from: (table: string) => ({
          select: (columns: string) => {
            selects.push(`${table}:${columns}`);
            return createSelectChain({ data: [], error: null });
          },
          update: () => ({ eq: async () => ({ error: null }) }),
        }),
        storage: { from: () => ({ download: async () => ({ data: null, error: new Error('no') }) }) },
      },
    };
  }

  it('claims through the admission RPC with the byte budget, not a bare row query', async () => {
    // The whole point is that the budget is applied while selecting. Admitting
    // twelve rows and only then discovering they total 2GB is the bug.
    const { repairPostMediaRenditions, RENDITION_REPAIR_BYTE_BUDGET, MAX_RENDITION_ATTEMPTS } =
      await import('@/lib/media-preview-repair');
    const { client, rpcCalls, selects } = createAdmissionClient([]);

    await repairPostMediaRenditions(client as never, { batchSize: 7 });

    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0]).toEqual({
      fn: 'claim_media_rendition_repairs',
      args: {
        p_limit: 7,
        p_byte_budget: RENDITION_REPAIR_BYTE_BUDGET,
        p_locked_by: expect.stringMatching(/^media-rendition:/),
        p_lock_ttl_seconds: 300,
        p_max_attempts: MAX_RENDITION_ATTEMPTS,
      },
    });
    // No fallback query when the RPC answers.
    expect(selects).toHaveLength(0);
  });

  // The claim reserves the attempt (migration 20260909060000), so a worker that
  // added one to what it was handed would double count and trip the 0..3 CHECK.
  it('writes the attempt the claim already reserved rather than adding to it', async () => {
    const { repairPostMediaRenditions } = await import('@/lib/media-preview-repair');
    const updates: Array<Record<string, unknown>> = [];
    const client = {
      rpc: async () => ({
        data: [{ id: 'm1', storage_path: 'posts/post-1/clip.mp4', content_type: 'video/mp4', rendition_attempt_count: 1 }],
        error: null,
      }),
      from: () => ({
        select: () => createSelectChain({ data: [], error: null }),
        update: (payload: Record<string, unknown>) => {
          updates.push(payload);
          return createUpdateQuery();
        },
      }),
      storage: {
        from: () => ({ download: async () => ({ data: null, error: new Error('gone') }) }),
      },
    };

    await repairPostMediaRenditions(client as never);

    // The download fails, so this is the failure write.
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({
      rendition_status: 'failed',
      rendition_attempt_count: 1,
    });
  });

  // Without a lease there is no claim to reserve anything, so the worker has to
  // do it before the download — otherwise a kill mid-download leaves the budget
  // untouched and the same source is re-read on the next sweep, forever.
  it('reserves the attempt with the processing status when it holds no lease', async () => {
    const { repairPostMediaRenditions } = await import('@/lib/media-preview-repair');
    const updates: Array<Record<string, unknown>> = [];
    const client = {
      rpc: async (name: string) => ({
        data: null,
        error: { code: 'PGRST202', message: `Could not find the function public.${name}` },
      }),
      from: () => ({
        select: () => createSelectChain({
          data: [{ id: 'm1', post_id: 'post-1', storage_path: 'posts/post-1/clip.mp4', content_type: 'video/mp4', rendition_attempt_count: 1 }],
          error: null,
        }),
        update: (payload: Record<string, unknown>) => {
          updates.push(payload);
          return createUpdateQuery();
        },
      }),
      storage: {
        from: () => ({ download: async () => ({ data: null, error: new Error('gone') }) }),
      },
    };

    await repairPostMediaRenditions(client as never);

    expect(updates[0]).toEqual({ rendition_status: 'processing', rendition_attempt_count: 2 });
    expect(updates[updates.length - 1]).toMatchObject({
      rendition_status: 'failed',
      rendition_attempt_count: 2,
    });
  });

  it('honours an explicit byte budget', async () => {
    const { repairPostMediaRenditions } = await import('@/lib/media-preview-repair');
    const { client, rpcCalls } = createAdmissionClient([]);

    await repairPostMediaRenditions(client as never, { byteBudget: 1024 });

    expect(rpcCalls[0].args.p_byte_budget).toBe(1024);
  });

  it('still applies the attempt cap to whatever the RPC returns', async () => {
    // Claims return the already-reserved ordinal: 3 is the final valid
    // attempt; 4 is beyond the cap even for a leased claim.
    const { repairPostMediaRenditions } = await import('@/lib/media-preview-repair');
    const { client } = createAdmissionClient([
      { id: 'm1', storage_path: 'a.mp4', content_type: 'video/mp4', rendition_attempt_count: 4 },
    ]);

    const summary = await repairPostMediaRenditions(client as never);

    expect(summary.attempted).toBe(0);
  });
});

describe('media preview repair retries', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    previewMocks.createPostMediaPreview.mockClear();
    renditionMocks.createPostMediaRendition.mockClear();
    renditionMocks.createPostMediaRendition.mockResolvedValue({
      status: 'ready' as const,
      renditionStoragePath: 'posts/user/clip.feed.abc123.mp4',
      renditionBytes: 2_031_616,
      width: 610,
      height: 1280,
      durationSeconds: 11.4,
    });
  });

  it('retries pending work at most three times', () => {
    expect(canRepairPreview(null)).toBe(true);
    expect(canRepairPreview(0)).toBe(true);
    expect(canRepairPreview(2)).toBe(true);
    expect(canRepairPreview(3)).toBe(false);
  });

  it('checks repairable preview work with one-row probes', async () => {
    const supabase = createRepairableProbeClient([
      { data: [], error: null },
      { data: [{ id: 'media-1' }], error: null },
    ]);

    await expect(hasRepairableMediaPreviews(withAdmissionFallback(supabase) as never)).resolves.toBe(true);

    expect(supabase.from).toHaveBeenNthCalledWith(1, 'generations');
    expect(supabase.eq).toHaveBeenCalledWith('status', 'succeeded');
    expect(supabase.or).toHaveBeenCalledWith(String.raw`category.in.(image,video),and(category.is.null,or(output_url.like.generated\_images/*,output_url.like.generated\_videos/*))`);
    expect(supabase.in).toHaveBeenCalledWith('preview_status', ['pending', 'failed', 'processing']);
    expect(supabase.lt).toHaveBeenCalledWith('preview_attempt_count', 3);
    expect(supabase.not).toHaveBeenCalledWith('output_url', 'is', null);
    expect(supabase.from).toHaveBeenNthCalledWith(2, 'post_media');
    expect(supabase.not).toHaveBeenCalledWith('storage_path', 'is', null);
    expect(supabase.limit).toHaveBeenCalledWith(1);
  });

  it('downloads post media from the showcase media bucket by storage path', async () => {
    const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
    const download = vi.fn(async () => ({
      data: new Blob(['image'], { type: 'image/png' }),
      error: null,
    }));
    const storageFrom = vi.fn(() => ({ download }));
    const updates: Array<{ table: string; payload: unknown }> = [];
    const supabase = {
      from: vi.fn((table: string) => ({
        select: vi.fn(() => createSelectChain({
          data: table === 'post_media'
            ? [{
                id: 'media-1',
                post_id: 'user',
                storage_path: 'posts/user/source.png',
                media_kind: 'image',
                content_type: 'image/png',
                preview_attempt_count: 0,
              }]
            // The post the preview belongs to is on the feed.
            : table === 'posts'
              ? [{ id: 'user', visibility: 'public', review_status: 'visible', archived_at: null }]
              : [],
          error: null,
        })),
        update: vi.fn((payload: unknown) => {
          updates.push({ table, payload });
          return createUpdateQuery();
        }),
      })),
      storage: { from: storageFrom },
    };
    const invalidateShowcaseFeedAndRefreshEveryPage = vi.fn();

    const summary = await repairMediaPreviews(withAdmissionFallback(supabase) as never, {
      batchSize: 10,
      invalidateShowcaseFeedAndRefreshEveryPage,
    });

    expect(summary).toEqual({ attempted: 1, completed: 1, failed: 0 });
    expect(storageFrom).toHaveBeenCalledWith('showcase_media');
    expect(download).toHaveBeenCalledWith('posts/user/source.png');
    expect(previewMocks.createPostMediaPreview).toHaveBeenCalledWith(expect.objectContaining({
      storagePath: 'posts/user/source.png',
      contentType: 'image/png',
    }));
    expect(updates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        table: 'post_media',
        payload: expect.objectContaining({ preview_status: 'ready' }),
      }),
    ]));
    expect(invalidateShowcaseFeedAndRefreshEveryPage).toHaveBeenCalledOnce();
  });

  it('lets a poster retry leave a video size alone, and still records an image size', async () => {
    // A video's poster measures nothing. The rendition sweep may already have
    // written the clip's size, and the retry's nulls used to blank it.
    const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
    const previewFor = (async ({ storagePath }: { storagePath: string }) => {
      const isVideo = storagePath.endsWith('.mp4');
      return {
        previewStoragePath: storagePath.replace(/\.\w+$/, '.preview.abc123.webp'),
        previewThumbhash: 'thumbhash',
        previewStatus: 'ready',
        width: isVideo ? null : 1080,
        height: isVideo ? null : 1350,
      };
    }) as never;
    // Keyed by path, so the two concurrent workers may call in either order.
    previewMocks.createPostMediaPreview
      .mockImplementationOnce(previewFor)
      .mockImplementationOnce(previewFor);
    const updates: Array<{ id: unknown; payload: Record<string, unknown> }> = [];
    const supabase = {
      from: vi.fn((table: string) => ({
        select: vi.fn(() => createSelectChain({
          data: table === 'post_media'
            ? [
                {
                  id: 'media-video-1',
                  post_id: 'user',
                  storage_path: 'posts/user/clip.mp4',
                  media_kind: 'video',
                  content_type: 'video/mp4',
                  preview_attempt_count: 1,
                },
                {
                  id: 'media-image-1',
                  post_id: 'user',
                  storage_path: 'posts/user/photo.png',
                  media_kind: 'image',
                  content_type: 'image/png',
                  preview_attempt_count: 0,
                },
              ]
            : [],
          error: null,
        })),
        update: vi.fn((payload: Record<string, unknown>) => {
          const update = { id: undefined as unknown, payload };
          if (table === 'post_media') updates.push(update);
          return createUpdateQuery(undefined, (column, value) => {
            if (column === 'id') update.id = value;
          });
        }),
      })),
      storage: {
        from: vi.fn(() => ({
          download: vi.fn(async () => ({ data: new Blob(['media']), error: null })),
        })),
      },
    };

    const summary = await repairMediaPreviews(withAdmissionFallback(supabase) as never, {
      batchSize: 10,
      invalidateShowcaseFeedAndRefreshEveryPage: vi.fn(),
    });

    expect(summary.failed).toBe(0);
    const previewUpdate = (id: string) => updates.find(
      (update) => update.id === id && update.payload.preview_status === 'ready',
    )?.payload;
    expect(previewUpdate('media-video-1')).toMatchObject({ preview_storage_path: 'posts/user/clip.preview.abc123.webp' });
    expect(previewUpdate('media-video-1')).not.toHaveProperty('width');
    expect(previewUpdate('media-video-1')).not.toHaveProperty('height');
    expect(previewUpdate('media-image-1')).toMatchObject({ width: 1080, height: 1350 });
    // No pass in the sweep wrote a null over a size.
    expect(updates.filter(({ payload }) => payload.width === null || payload.height === null)).toEqual([]);
  });

  it('bounds external generation media downloads with a timeout signal', async () => {
    const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
    const { createGenerationOutputPreview } = await import('@/lib/generation-output-preview');
    vi.mocked(createGenerationOutputPreview).mockResolvedValue({
      previewStoragePath: 'generated/user/output.preview.webp',
      previewThumbhash: 'thumbhash',
      previewStatus: 'ready',
    } as never);
    const timeoutSignal = AbortSignal.abort();
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeoutSignal);
    let requestInit: RequestInit | undefined;
    vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requestInit = init;
      return new Response(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), {
        headers: { 'content-type': 'image/png' },
      });
    }));
    const updates: Array<{ table: string; payload: Record<string, unknown> }> = [];
    const supabase = {
      from: vi.fn((table: string) => ({
        select: vi.fn(() => createSelectChain({
          data: table === 'generations'
            ? [{
                id: 'gen-1',
                user_id: 'user-1',
                output_url: 'https://provider.example.com/output.png',
                category: 'image',
                preview_attempt_count: 0,
              }]
            // A public post shows the creation, so its preview can be a card's poster.
            : table === 'posts'
              ? [{ id: 'post-1', generation_id: 'gen-1', visibility: 'public', review_status: 'visible', archived_at: null }]
              : [],
          error: null,
        })),
        update: vi.fn((payload: Record<string, unknown>) => {
          updates.push({ table, payload });
          return { eq: vi.fn(async () => ({ error: null })) };
        }),
      })),
      storage: { from: vi.fn() },
    };
    const invalidateShowcaseFeedAndRefreshEveryPage = vi.fn();

    const summary = await repairMediaPreviews(withAdmissionFallback(supabase) as never, {
      batchSize: 10,
      invalidateShowcaseFeedAndRefreshEveryPage,
    });

    expect(summary).toEqual({ attempted: 1, completed: 1, failed: 0 });
    expect(timeoutSpy).toHaveBeenCalledWith(60_000);
    expect(requestInit?.signal).toBe(timeoutSignal);
    expect(createGenerationOutputPreview).toHaveBeenCalledWith(expect.objectContaining({
      storagePath: 'https://provider.example.com/output.png',
    }));
    expect(updates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        table: 'generations',
        payload: expect.objectContaining({ preview_status: 'ready' }),
      }),
    ]));
    expect(invalidateShowcaseFeedAndRefreshEveryPage).toHaveBeenCalledOnce();
  });

  it.each([
    { name: 'unapproved host', url: 'https://unapproved.invalid/image.png', oversized: false },
    { name: 'oversized image', url: 'https://provider.example.com/image.png', oversized: true },
  ])('rejects an $name before decoding a repair source', async ({ url, oversized }) => {
    const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
    const { createGenerationOutputPreview } = await import('@/lib/generation-output-preview');
    vi.mocked(createGenerationOutputPreview).mockClear();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      { headers: { 'content-type': 'image/png', 'content-length': String(26 * 1024 * 1024) } },
    )));
    const client = {
      from: (table: string) => ({
        select: () => createSelectChain({
          data: table === 'generations' ? [{ id: 'gen-1', user_id: 'user-1', output_url: url, category: 'image', preview_attempt_count: 0 }] : [],
          error: null,
        }),
        update: () => ({ eq: async () => ({ error: null }) }),
      }),
      storage: { from: vi.fn() },
    };
    const summary = await repairMediaPreviews(withAdmissionFallback(client) as never, {
      batchSize: 1, invalidateShowcaseFeedAndRefreshEveryPage: vi.fn(),
    });
    expect(summary).toEqual({ attempted: 1, completed: 0, failed: 1 });
    expect(createGenerationOutputPreview).not.toHaveBeenCalled();
    if (!oversized) expect(fetch).not.toHaveBeenCalled();
  });

  it('marks an external source gone when a second run meets a 404, and only then', async () => {
    const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 } as Response)));
    const run = async (attemptCount: number) => {
      const updates: Array<{ table: string; payload: Record<string, unknown> }> = [];
      const supabase = {
        from: vi.fn((table: string) => ({
          select: vi.fn(() => createSelectChain({
            data: table === 'generations'
              ? [{
                  id: 'gen-gone',
                  user_id: 'user-1',
                  output_url: 'https://tempfile.provider.example.com/expired.mp4',
                  category: 'motion',
                  preview_attempt_count: attemptCount,
                }]
              : [],
            error: null,
          })),
          update: vi.fn((payload: Record<string, unknown>) => {
            updates.push({ table, payload });
            return { eq: vi.fn(async () => ({ error: null })) };
          }),
        })),
        storage: { from: vi.fn() },
      };
      const summary = await repairMediaPreviews(withAdmissionFallback(supabase) as never, {
        batchSize: 10,
        invalidateShowcaseFeedAndRefreshEveryPage: vi.fn(),
      });
      expect(summary).toEqual({ attempted: 1, completed: 0, failed: 1 });
      return updates.filter((update) => update.table === 'generations' && update.payload.preview_status === 'failed');
    };

    // First sighting: a failed preview, nothing durable -- a provider blip
    // must not brand the source gone.
    const [first] = await run(0);
    expect(first?.payload).not.toHaveProperty('source_unavailable_at');

    // Second, separate run: the temporary copy is gone for good.
    const [second] = await run(1);
    expect(second?.payload).toMatchObject({
      preview_status: 'failed',
      source_unavailable_at: expect.any(String),
    });
  });

  it('fails a generation repair before Storage when its path is outside the exact owner prefix', async () => {
    const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
    const { createGenerationOutputPreview } = await import('@/lib/generation-output-preview');
    vi.mocked(createGenerationOutputPreview).mockClear();
    const storageFrom = vi.fn();
    const supabase = {
      from: vi.fn((table: string) => ({
        select: vi.fn(() => createSelectChain({
          data: table === 'generations'
            ? [{
                id: 'gen-1',
                user_id: 'user-1',
                output_url: 'generated_images/user-2/private.png',
                category: 'image',
                preview_attempt_count: 0,
              }]
            : [],
          error: null,
        })),
        update: vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) })),
      })),
      storage: { from: storageFrom },
    };

    await expect(repairMediaPreviews(withAdmissionFallback(supabase) as never, {
      batchSize: 10,
    })).resolves.toEqual({ attempted: 1, completed: 0, failed: 1 });

    expect(storageFrom).not.toHaveBeenCalled();
    expect(createGenerationOutputPreview).not.toHaveBeenCalled();
  });

  it('fails post preview repair before Storage when its path changes post scope', async () => {
    const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
    const storageFrom = vi.fn();
    const supabase = {
      from: vi.fn((table: string) => ({
        select: vi.fn(() => createSelectChain({
          data: table === 'post_media'
            ? [{
                id: 'media-1',
                post_id: 'post-1',
                storage_path: 'posts/post-1%252f..%252fpost-2/private.png',
                media_kind: 'image',
                content_type: 'image/png',
                preview_attempt_count: 0,
              }]
            : [],
          error: null,
        })),
        update: vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) })),
      })),
      storage: { from: storageFrom },
    };

    await expect(repairMediaPreviews(withAdmissionFallback(supabase) as never, {
      batchSize: 10,
    })).resolves.toEqual({ attempted: 1, completed: 0, failed: 1 });

    expect(storageFrom).not.toHaveBeenCalled();
    expect(previewMocks.createPostMediaPreview).not.toHaveBeenCalled();
  });

  // A generation-backed post's public copy lives under the generation's prefix,
  // not the post's. Refusing it left every such post without a preview or a
  // rendition — the repair claimed the row, threw, and burned all three
  // attempts. The generation id is read from the owning post, never the path.
  it('repairs a generation-backed post whose media sits under its own generation prefix', async () => {
    const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
    const download = vi.fn(async () => ({ data: new Blob(['image'], { type: 'image/png' }), error: null }));
    const supabase = {
      from: vi.fn((table: string) => ({
        select: vi.fn(() => createSelectChain({
          data: table === 'post_media'
            ? [{
                id: 'media-1',
                post_id: 'post-1',
                storage_path: 'showcase/gen-1/creation.abcdef123456.png',
                media_kind: 'image',
                content_type: 'image/png',
                preview_attempt_count: 0,
              }]
            : table === 'posts'
              ? [{ id: 'post-1', generation_id: 'gen-1' }]
              : [],
          error: null,
        })),
        update: vi.fn(() => createUpdateQuery()),
      })),
      storage: { from: vi.fn(() => ({ download })) },
    };

    await expect(repairMediaPreviews(withAdmissionFallback(supabase) as never, {
      batchSize: 10,
    })).resolves.toEqual({ attempted: 1, completed: 1, failed: 0 });

    expect(download).toHaveBeenCalledWith('showcase/gen-1/creation.abcdef123456.png');
  });

  // Deleting a creation keeps its post and the copy under the creation's prefix,
  // and the post records the creation in `deleted_generation_id`: a cover made
  // there before or after the delete still needs its preview.
  it('repairs a post whose creation was deleted, under the prefix the post recorded', async () => {
    const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
    const download = vi.fn(async () => ({ data: new Blob(['image'], { type: 'image/png' }), error: null }));
    const post: Record<string, unknown> = { id: 'post-1', generation_id: null, deleted_generation_id: 'gen-1' };
    const supabase = {
      from: vi.fn((table: string) => ({
        select: vi.fn((columns?: string) => createSelectChain({
          data: table === 'post_media'
            ? [{
                id: 'media-1',
                post_id: 'post-1',
                storage_path: 'showcase/gen-1/creation.abcdef123456.png',
                media_kind: 'image',
                content_type: 'image/png',
                preview_attempt_count: 0,
              }]
            : table === 'posts'
              // Only the columns the read asked for, as PostgREST answers.
              ? [Object.fromEntries((columns ?? '').split(',').map((column) => column.trim()).map((column) => [column, post[column]]))]
              : [],
          error: null,
        })),
        update: vi.fn(() => createUpdateQuery()),
      })),
      storage: { from: vi.fn(() => ({ download })) },
    };

    await expect(repairMediaPreviews(withAdmissionFallback(supabase) as never, {
      batchSize: 10,
    })).resolves.toEqual({ attempted: 1, completed: 1, failed: 0 });

    expect(download).toHaveBeenCalledWith('showcase/gen-1/creation.abcdef123456.png');
  });

  it('refuses a showcase path belonging to a generation the post is not linked to', async () => {
    const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
    const storageFrom = vi.fn();
    const supabase = {
      from: vi.fn((table: string) => ({
        select: vi.fn(() => createSelectChain({
          data: table === 'post_media'
            ? [{
                id: 'media-1',
                post_id: 'post-1',
                storage_path: 'showcase/someone-elses-generation/private.png',
                media_kind: 'image',
                content_type: 'image/png',
                preview_attempt_count: 0,
              }]
            : table === 'posts'
              ? [{ id: 'post-1', generation_id: 'gen-1' }]
              : [],
          error: null,
        })),
        update: vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) })),
      })),
      storage: { from: storageFrom },
    };

    await expect(repairMediaPreviews(withAdmissionFallback(supabase) as never, {
      batchSize: 10,
    })).resolves.toEqual({ attempted: 1, completed: 0, failed: 1 });

    expect(storageFrom).not.toHaveBeenCalled();
  });

  it('refuses a showcase path when the post has no linked generation at all', async () => {
    const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
    const storageFrom = vi.fn();
    const supabase = {
      from: vi.fn((table: string) => ({
        select: vi.fn(() => createSelectChain({
          data: table === 'post_media'
            ? [{
                id: 'media-1',
                post_id: 'post-1',
                storage_path: 'showcase/gen-1/creation.abcdef123456.png',
                media_kind: 'image',
                content_type: 'image/png',
                preview_attempt_count: 0,
              }]
            : table === 'posts'
              ? [{ id: 'post-1', generation_id: null }]
              : [],
          error: null,
        })),
        update: vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) })),
      })),
      storage: { from: storageFrom },
    };

    await expect(repairMediaPreviews(withAdmissionFallback(supabase) as never, {
      batchSize: 10,
    })).resolves.toEqual({ attempted: 1, completed: 0, failed: 1 });

    expect(storageFrom).not.toHaveBeenCalled();
  });

  it('keeps the feed cache intact when no preview repair completes', async () => {
    const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
    const supabase = {
      from: vi.fn(() => ({
        select: vi.fn(() => createSelectChain({ data: [], error: null })),
      })),
    };
    const invalidateShowcaseFeedAndRefreshEveryPage = vi.fn();

    await expect(repairMediaPreviews(withAdmissionFallback(supabase) as never, {
      batchSize: 10,
      invalidateShowcaseFeedAndRefreshEveryPage,
    })).resolves.toEqual({ attempted: 0, completed: 0, failed: 0 });

    expect(invalidateShowcaseFeedAndRefreshEveryPage).not.toHaveBeenCalled();
  });

  // Every invalidation rebuilds the signed-out home page at its next visit, so
  // finished work asks for one only when a cached feed page can show it.
  describe('which finished work refreshes the feed', () => {
    const previewRow = {
      id: 'media-1',
      post_id: 'post-1',
      storage_path: 'posts/post-1/source.png',
      media_kind: 'image',
      content_type: 'image/png',
      preview_attempt_count: 0,
    };

    function previewClient(posts: { data: unknown[] | null; error: Error | null }) {
      const reads: string[] = [];
      const supabase = {
        from: vi.fn((table: string) => ({
          select: vi.fn(() => {
            reads.push(table);
            return createSelectChain(table === 'post_media'
              ? { data: [previewRow], error: null }
              : table === 'posts' ? posts : { data: [], error: null });
          }),
          update: vi.fn(() => createUpdateQuery()),
        })),
        storage: {
          from: vi.fn(() => ({
            download: vi.fn(async () => ({ data: new Blob(['image'], { type: 'image/png' }), error: null })),
          })),
        },
      };
      return { supabase, reads };
    }

    it.each([
      ['a public, visible', { visibility: 'public', review_status: 'visible', archived_at: null }, 1],
      ['a private', { visibility: 'private', review_status: 'visible', archived_at: null }, 0],
      ['a taken-down', { visibility: 'public', review_status: 'hidden', archived_at: null }, 0],
      ['an archived', { visibility: 'public', review_status: 'visible', archived_at: '2026-11-01T00:00:00.000Z' }, 0],
    ])('refreshes it as it should for a finished preview of %s post', async (_case, post, refreshes) => {
      const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
      const { supabase } = previewClient({ data: [{ id: 'post-1', ...post }], error: null });
      const invalidateShowcaseFeedAndRefreshEveryPage = vi.fn();

      const summary = await repairMediaPreviews(withAdmissionFallback(supabase) as never, { batchSize: 10, invalidateShowcaseFeedAndRefreshEveryPage });

      expect(summary.completed).toBe(1);
      expect(invalidateShowcaseFeedAndRefreshEveryPage).toHaveBeenCalledTimes(refreshes);
    });

    it('refreshes it when it cannot tell whether the post is public', async () => {
      const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
      const { supabase } = previewClient({ data: null, error: new Error('statement timeout') });
      const invalidateShowcaseFeedAndRefreshEveryPage = vi.fn();

      await repairMediaPreviews(withAdmissionFallback(supabase) as never, { batchSize: 10, invalidateShowcaseFeedAndRefreshEveryPage });

      // One rebuild too many beats a public post kept without its poster.
      expect(invalidateShowcaseFeedAndRefreshEveryPage).toHaveBeenCalledOnce();
    });

    it("leaves it alone for a creation's preview that no public post shows", async () => {
      const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
      const { createGenerationOutputPreview } = await import('@/lib/generation-output-preview');
      vi.mocked(createGenerationOutputPreview).mockResolvedValue({
        previewStoragePath: 'generated/user/output.preview.webp',
        previewThumbhash: 'thumbhash',
        previewStatus: 'ready',
      } as never);
      vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), {
        headers: { 'content-type': 'image/png' },
      })));
      const supabase = {
        from: vi.fn((table: string) => ({
          select: vi.fn(() => createSelectChain({
            data: table === 'generations'
              ? [{ id: 'gen-1', user_id: 'user-1', output_url: 'https://provider.example.com/output.png', category: 'image', preview_attempt_count: 0 }]
              : [],
            error: null,
          })),
          update: vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) })),
        })),
        storage: { from: vi.fn() },
      };
      const invalidateShowcaseFeedAndRefreshEveryPage = vi.fn();

      const summary = await repairMediaPreviews(withAdmissionFallback(supabase) as never, { batchSize: 10, invalidateShowcaseFeedAndRefreshEveryPage });

      expect(summary.completed).toBe(1);
      expect(invalidateShowcaseFeedAndRefreshEveryPage).not.toHaveBeenCalled();
    });

    it('names each rendition it finishes, for the sweep to check', async () => {
      const { repairPostMediaRenditions } = await import('@/lib/media-preview-repair');
      const { supabase } = createRenditionClient([{
        id: 'media-video-1',
        post_id: 'post-1',
        storage_path: 'posts/post-1/clip.mp4',
        media_kind: 'video',
        content_type: 'video/mp4',
        rendition_status: 'pending',
        rendition_attempt_count: 0,
      }]);
      const onCompleted = vi.fn();

      await repairPostMediaRenditions(withAdmissionFallback(supabase) as never, { onCompleted });

      expect(onCompleted).toHaveBeenCalledExactlyOnceWith('media-video-1');
    });
  });
});

function createRenditionClient(
  rows: Array<Record<string, unknown>>,
  {
    posts = [],
    matched = () => [{ id: 'matched' }],
  }: {
    posts?: Array<Record<string, unknown>>;
    /** The rows an update matches, by its payload and filters. */
    matched?: (payload: Record<string, unknown>, filters: Array<[string, unknown]>) => unknown[] | Error;
  } = {},
) {
  const updates: Array<{ table: string; payload: Record<string, unknown> }> = [];
  const download = vi.fn(async () => ({
    data: new Blob(['video'], { type: 'video/mp4' }),
    error: null,
  }));
  const storageFrom = vi.fn(() => ({ download }));
  const supabase = {
    from: vi.fn((table: string) => ({
      select: vi.fn(() => createSelectChain({
        data: table === 'post_media' ? rows : table === 'posts' ? posts : [],
        error: null,
      })),
      update: vi.fn((payload: Record<string, unknown>) => {
        updates.push({ table, payload });
        return createUpdateQuery((filters) => matched(payload, filters));
      }),
    })),
    storage: { from: storageFrom },
  };
  return { supabase, updates, download, storageFrom };
}

describe('showcase feed rendition repair', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    renditionMocks.createPostMediaRendition.mockClear();
  });

  const pendingVideoRow = {
    id: 'media-video-1',
    post_id: 'user',
    storage_path: 'posts/user/clip.mp4',
    media_kind: 'video',
    content_type: 'video/mp4',
    preview_status: 'ready',
    preview_attempt_count: 1,
    rendition_status: 'pending',
    rendition_attempt_count: 0,
  };

  it('transcodes a pending video and records the rendition', async () => {
    const { repairPostMediaRenditions } = await import('@/lib/media-preview-repair');
    const { supabase, updates, download, storageFrom } = createRenditionClient([pendingVideoRow]);

    const summary = await repairPostMediaRenditions(withAdmissionFallback(supabase) as never);

    expect(summary).toEqual({ attempted: 1, completed: 1, failed: 0 });
    expect(storageFrom).toHaveBeenCalledWith('showcase_media');
    expect(download).toHaveBeenCalledWith('posts/user/clip.mp4');
    expect(updates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        table: 'post_media',
        payload: expect.objectContaining({
          rendition_status: 'ready',
          rendition_storage_path: 'posts/user/clip.feed.abc123.mp4',
          rendition_bytes: 2_031_616,
          // Publish never captured these; the transcode is where we learn them.
          duration_seconds: 11.4,
          width: 610,
          height: 1280,
        }),
      }),
    ]));
  });

  it('stops taking new videos once the time budget is spent', async () => {
    // The sweep shares one 300s invocation with every other due job. A row
    // count bounds nothing useful, because each transcode may run for the full
    // ffmpeg timeout -- the old flat five rows could occupy 600s of those 300.
    const { repairPostMediaRenditions } = await import('@/lib/media-preview-repair');
    const rows = [1, 2, 3, 4].map((index) => ({
      ...pendingVideoRow,
      id: `media-video-${index}`,
      storage_path: `posts/user/clip-${index}.mp4`,
    }));
    const { supabase } = createRenditionClient(rows);
    const readyRendition = {
      status: 'ready' as const,
      renditionStoragePath: 'posts/user/clip.feed.abc123.mp4',
      renditionBytes: 2_031_616,
      width: 610,
      height: 1280,
      durationSeconds: 11.4,
    };

    let clock = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    // Each transcode burns 40s of the 60s budget.
    renditionMocks.createPostMediaRendition.mockImplementation(async () => {
      clock += 40_000;
      return readyRendition;
    });

    try {
      const summary = await repairPostMediaRenditions(withAdmissionFallback(supabase) as never, { timeBudgetMs: 60_000 });

      // Two rows fit. The budget is only consulted before starting a row, so
      // the second begins at 40s and the third is refused at 80s.
      expect(summary).toEqual({ attempted: 2, completed: 2, failed: 0 });
    } finally {
      // mockClear in afterEach keeps the implementation, which would otherwise
      // move a fake clock nothing else installed.
      renditionMocks.createPostMediaRendition.mockReset();
      renditionMocks.createPostMediaRendition.mockResolvedValue(readyRendition);
    }
  });

  it('always attempts one video even with no budget, so a slow queue head still drains', async () => {
    const { repairPostMediaRenditions } = await import('@/lib/media-preview-repair');
    const { supabase } = createRenditionClient([pendingVideoRow, { ...pendingVideoRow, id: 'media-video-2' }]);

    const summary = await repairPostMediaRenditions(withAdmissionFallback(supabase) as never, { timeBudgetMs: 0 });

    expect(summary).toEqual({ attempted: 1, completed: 1, failed: 0 });
  });

  it('records a skipped rendition terminally so it is not retried', async () => {
    const { repairPostMediaRenditions } = await import('@/lib/media-preview-repair');
    renditionMocks.createPostMediaRendition.mockResolvedValue({
      status: 'skipped',
      reason: 'not-smaller',
    } as never);
    const { supabase, updates } = createRenditionClient([pendingVideoRow]);

    const summary = await repairPostMediaRenditions(withAdmissionFallback(supabase) as never);

    // Counted as completed: declining is the correct terminal answer here.
    expect(summary).toEqual({ attempted: 1, completed: 1, failed: 0 });
    expect(updates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        table: 'post_media',
        payload: expect.objectContaining({ rendition_status: 'skipped' }),
      }),
    ]));
    expect(updates.some((update) => update.payload.rendition_status === 'ready')).toBe(false);
  });

  it('records the encoded size when a not-smaller skip still encoded the clip', async () => {
    const { repairPostMediaRenditions } = await import('@/lib/media-preview-repair');
    // The source plays in the rendition's place; the encoder's output frame is
    // upright, so a phone clip coded 640x360 reports 360x640.
    renditionMocks.createPostMediaRendition.mockResolvedValueOnce({
      status: 'skipped',
      reason: 'not-smaller',
      width: 360,
      height: 640,
    } as never);
    const { supabase, updates } = createRenditionClient([pendingVideoRow]);

    const summary = await repairPostMediaRenditions(withAdmissionFallback(supabase) as never);

    expect(summary).toEqual({ attempted: 1, completed: 1, failed: 0 });
    expect(updates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        table: 'post_media',
        payload: expect.objectContaining({ rendition_status: 'skipped', width: 360, height: 640 }),
      }),
    ]));
  });

  it('writes no size for a skip that encoded nothing', async () => {
    const { repairPostMediaRenditions } = await import('@/lib/media-preview-repair');
    renditionMocks.createPostMediaRendition.mockResolvedValueOnce({
      status: 'skipped',
      reason: 'too-large',
      width: null,
      height: null,
    } as never);
    const { supabase, updates } = createRenditionClient([pendingVideoRow]);

    await repairPostMediaRenditions(withAdmissionFallback(supabase) as never);

    const skip = updates.find((update) => update.payload.rendition_status === 'skipped');
    expect(skip?.payload).toMatchObject({ rendition_error: 'Rendition skipped: too-large.' });
    expect(skip?.payload).not.toHaveProperty('width');
    expect(skip?.payload).not.toHaveProperty('height');
  });

  it('marks the row failed when the transcode throws', async () => {
    const { repairPostMediaRenditions } = await import('@/lib/media-preview-repair');
    renditionMocks.createPostMediaRendition.mockRejectedValue(new Error('ffmpeg exited with code 1'));
    const { supabase, updates } = createRenditionClient([pendingVideoRow]);

    const summary = await repairPostMediaRenditions(withAdmissionFallback(supabase) as never);

    expect(summary).toEqual({ attempted: 1, completed: 0, failed: 1 });
    expect(updates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        table: 'post_media',
        payload: expect.objectContaining({
          rendition_status: 'failed',
          rendition_attempt_count: 1,
          rendition_error: 'ffmpeg exited with code 1',
        }),
      }),
    ]));
  });

  // Re-check of #1095: the same file gives the same budget and the same copy,
  // so a kept copy over its budget is final at once, not downloaded and
  // encoded twice more only to fail the same way.
  it('makes a rendition that outgrew its budget fail for good at once', async () => {
    const { repairPostMediaRenditions, MAX_RENDITION_ATTEMPTS } = await import('@/lib/media-preview-repair');
    const { VideoRenditionOverBudget } = await import('@/lib/video-rendition');
    const { supabase, updates } = createRenditionClient([pendingVideoRow]);
    renditionMocks.createPostMediaRendition.mockRejectedValueOnce(new VideoRenditionOverBudget(1_073_152));

    await repairPostMediaRenditions(withAdmissionFallback(supabase) as never);

    expect(updates.at(-1)?.payload).toMatchObject({
      rendition_status: 'failed',
      rendition_attempt_count: MAX_RENDITION_ATTEMPTS,
    });
  });

  it('does not consume a rendition attempt when shared disk admission refuses encoding', async () => {
    const { repairPostMediaRenditions } = await import('@/lib/media-preview-repair');
    const { StagingCapacityError } = await import('@/lib/staging-workspace');
    const { supabase, updates } = createRenditionClient([{ ...pendingVideoRow, rendition_attempt_count: 2 }]);
    renditionMocks.createPostMediaRendition.mockRejectedValueOnce(new StagingCapacityError());
    await repairPostMediaRenditions(withAdmissionFallback(supabase) as never);
    expect(updates.at(-1)?.payload).toMatchObject({ rendition_status: 'failed', rendition_attempt_count: 2 });
  });

  it('runs an already reserved final attempt and restores it on capacity denial', async () => {
    const { repairPostMediaRenditions } = await import('@/lib/media-preview-repair');
    const { StagingCapacityError } = await import('@/lib/staging-workspace');
    const row = { ...pendingVideoRow, rendition_attempt_count: 3 };
    const { supabase, updates } = createRenditionClient([row]);
    renditionMocks.createPostMediaRendition.mockRejectedValueOnce(new StagingCapacityError());
    const summary = await repairPostMediaRenditions({ ...supabase, rpc: async () => ({ data: [row], error: null }) } as never);
    expect(summary).toEqual({ attempted: 1, completed: 0, failed: 1 });
    expect(updates.at(-1)?.payload).toMatchObject({ rendition_attempt_count: 2 });
  });

  it('keeps a landed teaser and the probed duration when the transcode then fails', async () => {
    const { repairPostMediaRenditions } = await import('@/lib/media-preview-repair');
    // Simulate the real ordering: probe and teaser land via callbacks, then
    // the full rendition of the long source times out.
    renditionMocks.createPostMediaRendition.mockImplementation((async (params: {
      onInputProbe?: (probe: unknown) => void;
      onTeaserOutcome?: (outcome: unknown) => void;
    }) => {
      params.onInputProbe?.({ width: 720, height: 1280, durationSeconds: 95.5 });
      params.onTeaserOutcome?.({
        status: 'ready',
        teaserStoragePath: 'posts/user/clip.teaser.abc123.mp4',
        teaserBytes: 900_000,
      });
      throw new Error('ffmpeg terminated by SIGKILL after 120000ms.');
    }) as never);
    const { supabase, updates } = createRenditionClient([
      { ...pendingVideoRow, teaser_storage_path: null, duration_seconds: null },
    ]);

    const summary = await repairPostMediaRenditions(withAdmissionFallback(supabase) as never);

    expect(summary).toEqual({ attempted: 1, completed: 0, failed: 1 });
    expect(updates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        table: 'post_media',
        payload: expect.objectContaining({
          rendition_status: 'failed',
          // The whole point of teaser-first: the timeout must not lose these.
          teaser_storage_path: 'posts/user/clip.teaser.abc123.mp4',
          teaser_bytes: 900_000,
          teaser_generated_at: expect.any(String),
          duration_seconds: 95.5,
        }),
      }),
    ]));
  });

  it('forwards an existing teaser so a retry never regenerates it', async () => {
    const { repairPostMediaRenditions } = await import('@/lib/media-preview-repair');
    const { supabase } = createRenditionClient([
      { ...pendingVideoRow, rendition_status: 'failed', teaser_storage_path: 'posts/user/clip.teaser.old.mp4' },
    ]);

    await repairPostMediaRenditions(withAdmissionFallback(supabase) as never);

    expect(renditionMocks.createPostMediaRendition).toHaveBeenCalledWith(
      expect.objectContaining({ existingTeaserPath: 'posts/user/clip.teaser.old.mp4' }),
    );
  });

  it('switches teaser work off entirely when the claim row predates the columns', async () => {
    const { repairPostMediaRenditions } = await import('@/lib/media-preview-repair');
    // pendingVideoRow deliberately has no teaser_storage_path key — the shape
    // an old claim RPC or un-migrated database returns.
    const { supabase } = createRenditionClient([pendingVideoRow]);

    await repairPostMediaRenditions(withAdmissionFallback(supabase) as never);

    const [params] = renditionMocks.createPostMediaRendition.mock.calls[0] as unknown as [Record<string, unknown>];
    // A truthy sentinel suppresses teaser work, and no outcome callback is
    // attached, so no update can ever reference a column that might not exist.
    expect(params.existingTeaserPath).toBeTruthy();
    expect(params.onTeaserOutcome).toBeUndefined();
  });

  it('leaves image rows alone', async () => {
    const { repairPostMediaRenditions } = await import('@/lib/media-preview-repair');
    const { supabase } = createRenditionClient([{
      ...pendingVideoRow,
      id: 'media-image-1',
      media_kind: 'image',
      content_type: 'image/png',
    }]);

    await expect(repairPostMediaRenditions(withAdmissionFallback(supabase) as never))
      .resolves.toEqual({ attempted: 0, completed: 0, failed: 0 });
    expect(renditionMocks.createPostMediaRendition).not.toHaveBeenCalled();
  });

  it('degrades to a no-op when the rendition columns are absent', async () => {
    const { repairPostMediaRenditions } = await import('@/lib/media-preview-repair');
    const supabase = {
      from: vi.fn(() => ({
        select: vi.fn(() => createSelectChain({
          data: null,
          error: Object.assign(new Error('column post_media.rendition_status does not exist'), {
            code: '42703',
          }),
        })),
      })),
      storage: { from: vi.fn() },
    };

    await expect(repairPostMediaRenditions(withAdmissionFallback(supabase) as never))
      .resolves.toEqual({ attempted: 0, completed: 0, failed: 0 });
    expect(renditionMocks.createPostMediaRendition).not.toHaveBeenCalled();
  });

  it('stops retrying once the attempt ceiling is reached', async () => {
    const { canRepairRendition, MAX_RENDITION_ATTEMPTS } = await import('@/lib/media-preview-repair');

    expect(MAX_RENDITION_ATTEMPTS).toBe(3);
    expect(canRepairRendition(null)).toBe(true);
    expect(canRepairRendition(2)).toBe(true);
    expect(canRepairRendition(3)).toBe(false);
  });
});

describe('per-post media repair', () => {
  // Earlier blocks leave implementations behind (mockClear keeps them), so this
  // one states its own rather than inheriting a rejecting transcode.
  beforeEach(() => {
    previewMocks.createPostMediaPreview.mockResolvedValue({
      previewStoragePath: 'posts/post-1/0/clip.preview.abc123.webp',
      previewThumbhash: 'thumbhash',
      previewStatus: 'ready',
      width: 400,
      height: 300,
    });
    renditionMocks.createPostMediaRendition.mockResolvedValue({
      status: 'ready' as const,
      renditionStoragePath: 'posts/post-1/0/clip.feed.abc123.mp4',
      renditionBytes: 2_031_616,
      width: 610,
      height: 1280,
      durationSeconds: 11.4,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    previewMocks.createPostMediaPreview.mockClear();
    renditionMocks.createPostMediaRendition.mockClear();
  });

  function createPostRepairClient(rows: Array<Record<string, unknown>>) {
    const updates: Array<Record<string, unknown>> = [];
    const selectFilters: Array<Array<[string, unknown]>> = [];
    const download = vi.fn(async () => ({
      data: new Blob(['media'], { type: 'video/mp4' }),
      error: null,
    }));
    const supabase = {
      from: vi.fn((table: string) => ({
        select: vi.fn(() => {
          const chain = createSelectChain({
            data: table === 'post_media' ? rows : [],
            error: null,
          });
          const filters: Array<[string, unknown]> = [];
          selectFilters.push(filters);
          const originalEq = chain.eq;
          chain.eq = vi.fn((column: string, value: unknown) => {
            filters.push([column, value]);
            return originalEq(column, value);
          });
          return chain;
        }),
        update: vi.fn((payload: Record<string, unknown>) => {
          updates.push(payload);
          return createUpdateQuery();
        }),
      })),
      storage: { from: vi.fn(() => ({ download })) },
    };
    return { supabase, updates, download, selectFilters };
  }

  const pendingVideoRow = {
    id: 'media-video-1',
    post_id: 'post-1',
    storage_path: 'posts/post-1/0/clip.mp4',
    media_kind: 'video',
    content_type: 'video/mp4',
    preview_status: 'pending',
    preview_attempt_count: 0,
    rendition_status: 'pending',
    rendition_attempt_count: 0,
  };

  it('repairs only the named post and invalidates the feed once work lands', async () => {
    const { repairMediaForPost } = await import('@/lib/media-preview-repair');
    const { supabase, updates, selectFilters } = createPostRepairClient([
      pendingVideoRow,
      { ...pendingVideoRow, id: 'media-other', post_id: 'post-2' },
    ]);
    const invalidateShowcaseFeedAndRefreshEveryPage = vi.fn();

    const summary = await repairMediaForPost(withAdmissionFallback(supabase) as never, 'post-1', { invalidateShowcaseFeedAndRefreshEveryPage });

    // Two rows exist, but only post-1's is in scope for both passes.
    expect(summary).toEqual({ attempted: 2, completed: 2, failed: 0 });
    expect(selectFilters.every((filters) => filters.some(
      ([column, value]) => column === 'post_id' && value === 'post-1',
    ))).toBe(true);
    expect(updates).toEqual(expect.arrayContaining([
      expect.objectContaining({ preview_status: 'ready' }),
      expect.objectContaining({ rendition_status: 'ready' }),
    ]));
    expect(invalidateShowcaseFeedAndRefreshEveryPage).toHaveBeenCalledTimes(1);
  });

  // A repaired preview removes nothing: by default the feed is expired at
  // once and every public page refreshed in the background (the repair knows
  // the post, not every page that draws it), never the pages' removal tag.
  it('by default refreshes the feeds, the storefront and every public page in the background', async () => {
    const { revalidateTag } = await import('next/cache');
    const { PUBLIC_PAGE_CACHE_TAG, PUBLIC_PAGE_REFRESH_TAG } = await import('@/lib/public-page-cache');
    const { MARKETPLACE_RESOURCE_LIST_CACHE_TAG } = await import('@/lib/marketplace-resource-list-cache');
    const { SHOWCASE_FEED_CACHE_TAG, SHOWCASE_FEED_REFRESH_TAG } = await import('@/lib/showcase-feed-cache');
    const { repairMediaForPost } = await import('@/lib/media-preview-repair');
    const { supabase } = createPostRepairClient([pendingVideoRow]);
    vi.mocked(revalidateTag).mockClear();

    await repairMediaForPost(withAdmissionFallback(supabase) as never, 'post-1');

    // A repaired preview takes nothing out of view: `/` is not made cold for it.
    expect(vi.mocked(revalidateTag).mock.calls).toEqual([
      [SHOWCASE_FEED_REFRESH_TAG, 'max'],
      [PUBLIC_PAGE_REFRESH_TAG, 'max'],
      [MARKETPLACE_RESOURCE_LIST_CACHE_TAG, 'max'],
    ]);
    expect(revalidateTag).not.toHaveBeenCalledWith(SHOWCASE_FEED_CACHE_TAG, expect.anything());
    expect(revalidateTag).not.toHaveBeenCalledWith(PUBLIC_PAGE_CACHE_TAG, expect.anything());
  });

  it('leaves the feed cache alone when nothing was repaired', async () => {
    const { repairMediaForPost } = await import('@/lib/media-preview-repair');
    const { supabase } = createPostRepairClient([]);
    const invalidateShowcaseFeedAndRefreshEveryPage = vi.fn();

    const summary = await repairMediaForPost(withAdmissionFallback(supabase) as never, 'post-1', { invalidateShowcaseFeedAndRefreshEveryPage });

    expect(summary).toEqual({ attempted: 0, completed: 0, failed: 0 });
    expect(invalidateShowcaseFeedAndRefreshEveryPage).not.toHaveBeenCalled();
  });

  it('still repairs previews when the rendition columns are absent', async () => {
    const { repairMediaForPost } = await import('@/lib/media-preview-repair');
    const updates: Array<Record<string, unknown>> = [];
    let selectCount = 0;
    const supabase = {
      from: vi.fn(() => ({
        select: vi.fn(() => {
          selectCount += 1;
          // The preview read succeeds; the rendition read hits the missing column.
          return selectCount === 1
            ? createSelectChain({
              data: [{ ...pendingVideoRow, media_kind: 'image', content_type: 'image/png' }],
              error: null,
            })
            : createSelectChain({
              data: null,
              error: Object.assign(new Error('column post_media.rendition_status does not exist'), {
                code: '42703',
              }),
            });
        }),
        update: vi.fn((payload: Record<string, unknown>) => {
          updates.push(payload);
          return createUpdateQuery();
        }),
      })),
      storage: {
        from: vi.fn(() => ({
          download: vi.fn(async () => ({
            data: new Blob(['image'], { type: 'image/png' }),
            error: null,
          })),
        })),
      },
    };
    const invalidateShowcaseFeedAndRefreshEveryPage = vi.fn();

    const summary = await repairMediaForPost(withAdmissionFallback(supabase) as never, 'post-1', { invalidateShowcaseFeedAndRefreshEveryPage });

    expect(summary).toEqual({ attempted: 1, completed: 1, failed: 0 });
    expect(updates).toEqual(expect.arrayContaining([
      expect.objectContaining({ preview_status: 'ready' }),
    ]));
    expect(renditionMocks.createPostMediaRendition).not.toHaveBeenCalled();
  });
});

/**
 * A sweep uploads a derivative beside its source before the row update that
 * names it. Whatever no update records (the update matched no row: the post
 * was deleted or made private, the row repointed, the lease taken over; or the
 * attempt failed after the upload) is named by nothing again: what landed in a
 * creation's public folder goes to the revocation queue, whose job keeps
 * whatever something still names.
 */
describe('a sweep whose update does not record what it uploaded', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    previewMocks.createPostMediaPreview.mockReset();
    renditionMocks.createPostMediaRendition.mockReset();
    renditionMocks.createPostMediaRendition.mockResolvedValue({
      status: 'ready' as const,
      renditionStoragePath: 'posts/user/clip.feed.abc123.mp4',
      renditionBytes: 2_031_616,
      width: 610,
      height: 1280,
      durationSeconds: 11.4,
    });
  });

  const creationPost = { id: 'post-1', generation_id: 'gen-1' };
  const queuedPaths = (queued: unknown[]) => queued
    .flatMap((args) => (args as { p_paths: string[] }).p_paths)
    .sort();
  const leaseFilter = (filters: Array<[string, unknown]>, column: string) => filters
    .find(([name]) => name === column)?.[1];

  describe('preview and display', () => {
    const coverRow = {
      id: 'media-1',
      post_id: 'post-1',
      storage_path: 'showcase/gen-1/creation.abcdef123456.png',
      media_kind: 'image',
      content_type: 'image/png',
      preview_attempt_count: 0,
    };
    const preview = {
      previewStoragePath: 'showcase/gen-1/creation.abcdef123456.preview.p1.webp',
      previewThumbhash: 'thumbhash',
      previewStatus: 'ready',
      width: 2048,
      height: 2048,
      displayStoragePath: 'showcase/gen-1/creation.abcdef123456.display.d1.webp',
    };
    /** Uploads as createPostMediaPreview does, telling the caller each path, then `finish` decides the outcome. */
    const uploading = (paths: string[], finish: () => unknown = () => preview) => (async (params: {
      onUploaded?: (path: string) => void;
    }) => {
      for (const path of paths) params.onUploaded?.(path);
      return finish();
    }) as never;
    const both = [preview.previewStoragePath, preview.displayStoragePath];
    const rowGone = (payload: Record<string, unknown>) => (payload.preview_status === 'ready' ? [] : [{ id: 'media-1' }]);

    function createPreviewClient(
      rows: Array<Record<string, unknown>>,
      matched: (payload: Record<string, unknown>, filters: Array<[string, unknown]>) => unknown[] | Error,
      claims: Record<string, unknown[]> = {},
    ) {
      const download = vi.fn(async () => ({ data: new Blob(['image'], { type: 'image/png' }), error: null }));
      const updates: Array<{ payload: Record<string, unknown>; filters: Array<[string, unknown]> }> = [];
      const recorder = withQueueRecorder({
        from: vi.fn((table: string) => ({
          select: vi.fn(() => createSelectChain({
            data: table === 'post_media' ? rows : table === 'posts' ? [creationPost] : [],
            error: null,
          })),
          update: vi.fn((payload: Record<string, unknown>) => {
            const update = { payload, filters: [] as Array<[string, unknown]> };
            updates.push(update);
            return createUpdateQuery((filters) => {
              update.filters = [...filters];
              return matched(payload, filters);
            });
          }),
        })),
        storage: { from: vi.fn(() => ({ download })) },
      }, claims);
      return { ...recorder, updates };
    }

    it("queues the preview and display of a creation's cover row that is gone", async () => {
      const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
      previewMocks.createPostMediaPreview.mockImplementationOnce(uploading(both));
      const { supabase, queued } = createPreviewClient([coverRow], rowGone);
      const invalidateShowcaseFeedAndRefreshEveryPage = vi.fn();

      const summary = await repairMediaPreviews(supabase as never, { batchSize: 10, invalidateShowcaseFeedAndRefreshEveryPage });

      expect(summary).toEqual({ attempted: 1, completed: 0, failed: 1 });
      expect(queued).toHaveLength(1);
      expect(queuedPaths(queued)).toEqual([...both].sort());
      expect(invalidateShowcaseFeedAndRefreshEveryPage).not.toHaveBeenCalled();
    });

    it('queues them when another worker holds the row now, and the update carried this run\'s lease', async () => {
      const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
      previewMocks.createPostMediaPreview.mockImplementationOnce(uploading(both));
      // The lease moved on: only an update fenced to the new holder would match.
      const { supabase, queued, updates } = createPreviewClient(
        [],
        (_payload, filters) => (leaseFilter(filters, 'preview_locked_by') === 'sweep-b:post' ? [{ id: 'media-1' }] : []),
        {
          claim_generation_preview_repairs: [],
          claim_post_media_preview_repairs: [{ ...coverRow, preview_attempt_count: 1 }],
          claim_media_rendition_repairs: [],
          claim_post_media_teaser_repair: [],
        },
      );

      const summary = await repairMediaPreviews(supabase as never, { batchSize: 10, lockedBy: 'sweep-a', invalidateShowcaseFeedAndRefreshEveryPage: vi.fn() });

      expect(summary).toEqual({ attempted: 1, completed: 0, failed: 1 });
      const ready = updates.find((update) => update.payload.preview_status === 'ready');
      expect(leaseFilter(ready?.filters ?? [], 'preview_locked_by')).toBe('sweep-a:post');
      expect(queuedPaths(queued)).toEqual([...both].sort());
    });

    it('queues what uploaded before the preview work threw, though the failure update names the row', async () => {
      const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
      previewMocks.createPostMediaPreview.mockImplementationOnce(uploading(both, () => {
        throw new Error('Stored preview differs from the encoded bytes.');
      }));
      const { supabase, queued, updates } = createPreviewClient([coverRow], () => [{ id: 'media-1' }]);

      const summary = await repairMediaPreviews(supabase as never, { batchSize: 10, invalidateShowcaseFeedAndRefreshEveryPage: vi.fn() });

      expect(summary).toEqual({ attempted: 1, completed: 0, failed: 1 });
      expect(updates.at(-1)?.payload).toMatchObject({ preview_status: 'failed' });
      expect(queuedPaths(queued)).toEqual([...both].sort());
    });

    it('queues them when the ready update itself fails', async () => {
      const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
      previewMocks.createPostMediaPreview.mockImplementationOnce(uploading(both));
      const { supabase, queued } = createPreviewClient(
        [coverRow],
        (payload) => (payload.preview_status === 'ready' ? new Error('fetch failed') : [{ id: 'media-1' }]),
      );

      const summary = await repairMediaPreviews(supabase as never, { batchSize: 10, invalidateShowcaseFeedAndRefreshEveryPage: vi.fn() });

      expect(summary).toEqual({ attempted: 1, completed: 0, failed: 1 });
      expect(queuedPaths(queued)).toEqual([...both].sort());
    });

    it('queues nothing when the update names the row', async () => {
      const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
      previewMocks.createPostMediaPreview.mockImplementationOnce(uploading(both));
      const { supabase, queued } = createPreviewClient([coverRow], () => [{ id: 'media-1' }]);

      const summary = await repairMediaPreviews(supabase as never, { batchSize: 10, invalidateShowcaseFeedAndRefreshEveryPage: vi.fn() });

      expect(summary).toEqual({ attempted: 1, completed: 1, failed: 0 });
      expect(queued).toEqual([]);
    });

    describe('with its row thumb', () => {
      const thumb = 'showcase/gen-1/creation.abcdef123456.thumb.t1.webp';
      const withThumb = { ...preview, thumbStoragePath: thumb };
      const all = [...both, thumb];

      it('asks for the thumb and records it with the preview it was made from', async () => {
        const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
        previewMocks.createPostMediaPreview.mockImplementationOnce(uploading(all, () => withThumb));
        const { supabase, queued, updates } = createPreviewClient([coverRow], () => [{ id: 'media-1' }]);

        const summary = await repairMediaPreviews(supabase as never, { batchSize: 10, invalidateShowcaseFeedAndRefreshEveryPage: vi.fn() });

        expect(summary).toEqual({ attempted: 1, completed: 1, failed: 0 });
        expect(previewMocks.createPostMediaPreview).toHaveBeenCalledWith(expect.objectContaining({ withThumb: true }));
        const ready = updates.find((update) => update.payload.preview_status === 'ready');
        expect(ready?.payload).toMatchObject({
          preview_storage_path: withThumb.previewStoragePath,
          thumb_storage_path: thumb,
        });
        expect(queued).toEqual([]);
      });

      it('writes none when none was made, so the old one cannot outlive the media it was made from', async () => {
        const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
        previewMocks.createPostMediaPreview.mockImplementationOnce(uploading(both, () => ({ ...preview, thumbStoragePath: null })));
        const { supabase, updates } = createPreviewClient([coverRow], () => [{ id: 'media-1' }]);

        await repairMediaPreviews(supabase as never, { batchSize: 10, invalidateShowcaseFeedAndRefreshEveryPage: vi.fn() });

        const ready = updates.find((update) => update.payload.preview_status === 'ready');
        expect(ready?.payload).toHaveProperty('thumb_storage_path', null);
      });

      it('queues the thumb with the rest when the row is gone', async () => {
        const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
        previewMocks.createPostMediaPreview.mockImplementationOnce(uploading(all, () => withThumb));
        const { supabase, queued } = createPreviewClient([coverRow], rowGone);

        await repairMediaPreviews(supabase as never, { batchSize: 10, invalidateShowcaseFeedAndRefreshEveryPage: vi.fn() });

        expect(queuedPaths(queued)).toEqual([...all].sort());
      });
    });

    it("leaves an upload under a post's own prefix alone: this queue only takes a creation's public folder", async () => {
      const { repairMediaPreviews } = await import('@/lib/media-preview-repair');
      previewMocks.createPostMediaPreview.mockImplementationOnce(uploading(
        ['posts/post-1/photo.preview.p1.webp'],
        () => ({ ...preview, previewStoragePath: 'posts/post-1/photo.preview.p1.webp', displayStoragePath: null }),
      ));
      const { supabase, queued } = createPreviewClient(
        [{ ...coverRow, storage_path: 'posts/post-1/photo.png' }],
        rowGone,
      );

      const summary = await repairMediaPreviews(supabase as never, { batchSize: 10, invalidateShowcaseFeedAndRefreshEveryPage: vi.fn() });

      expect(summary).toEqual({ attempted: 1, completed: 0, failed: 1 });
      expect(queued).toEqual([]);
    });
  });

  describe('feed rendition and teaser', () => {
    const videoRow = {
      id: 'media-video-1',
      post_id: 'post-1',
      storage_path: 'showcase/gen-1/clip.abcdef123456.mp4',
      media_kind: 'video',
      content_type: 'video/mp4',
      rendition_status: 'pending',
      rendition_attempt_count: 0,
      teaser_storage_path: null,
      duration_seconds: null,
    };
    const teaserPath = 'showcase/gen-1/clip.abcdef123456.teaser.t1.mp4';
    const renditionPath = 'showcase/gen-1/clip.abcdef123456.feed.r1.mp4';
    const readyRendition = {
      status: 'ready' as const,
      renditionStoragePath: renditionPath,
      renditionBytes: 2_031_616,
      width: 610,
      height: 1280,
      durationSeconds: 95.5,
    };
    /**
     * As createPostMediaRendition does: the teaser lands (or fails) first, then
     * `finish` decides the attempt; a ready rendition is uploaded before it returns.
     */
    const teaserThen = (finish: () => unknown, teaser: 'ready' | 'failed' = 'ready') => (async (params: {
      onTeaserOutcome?: (outcome: unknown) => void;
      onUploaded?: (path: string) => void;
    }) => {
      params.onUploaded?.(teaserPath);
      params.onTeaserOutcome?.(teaser === 'ready'
        ? { status: 'ready', teaserStoragePath: teaserPath, teaserBytes: 900_000 }
        : { status: 'failed', error: 'upstream connect error' });
      const outcome = finish() as { status?: string; renditionStoragePath?: string };
      if (outcome?.status === 'ready' && outcome.renditionStoragePath) params.onUploaded?.(outcome.renditionStoragePath);
      return outcome;
    }) as never;
    const matchedUnless = (status: string) => (payload: Record<string, unknown>) => (
      payload.rendition_status === status ? [] : [{ id: 'media-video-1' }]
    );

    async function runRendition(
      matched: (payload: Record<string, unknown>, filters: Array<[string, unknown]>) => unknown[] | Error,
      options: { leased?: boolean } = {},
    ) {
      const { repairPostMediaRenditions } = await import('@/lib/media-preview-repair');
      const filtersByStatus = new Map<unknown, Array<[string, unknown]>>();
      const { supabase } = createRenditionClient(options.leased ? [] : [videoRow], {
        posts: [creationPost],
        matched: (payload, filters) => {
          filtersByStatus.set(payload.rendition_status, [...filters]);
          return matched(payload, filters);
        },
      });
      const recorder = withQueueRecorder(
        supabase,
        options.leased ? { claim_media_rendition_repairs: [{ ...videoRow, rendition_attempt_count: 1 }] } : {},
      );
      const summary = await repairPostMediaRenditions(recorder.supabase as never, { lockedBy: 'sweep-a' });
      return { summary, queued: recorder.queued, filtersByStatus };
    }

    it('queues the rendition and the teaser when the ready update matches no row', async () => {
      renditionMocks.createPostMediaRendition.mockImplementationOnce(teaserThen(() => readyRendition));

      const { summary, queued } = await runRendition(matchedUnless('ready'));

      expect(summary).toEqual({ attempted: 1, completed: 0, failed: 1 });
      expect(queued).toHaveLength(1);
      expect(queuedPaths(queued)).toEqual([renditionPath, teaserPath].sort());
    });

    it("queues them when another worker holds the row now, and the update carried this run's lease", async () => {
      renditionMocks.createPostMediaRendition.mockImplementationOnce(teaserThen(() => readyRendition));

      const { summary, queued, filtersByStatus } = await runRendition(
        (_payload, filters) => (leaseFilter(filters, 'rendition_locked_by') === 'sweep-b' ? [{ id: 'media-video-1' }] : []),
        { leased: true },
      );

      expect(summary).toEqual({ attempted: 1, completed: 0, failed: 1 });
      expect(leaseFilter(filtersByStatus.get('ready') ?? [], 'rendition_locked_by')).toBe('sweep-a');
      expect(queuedPaths(queued)).toEqual([renditionPath, teaserPath].sort());
    });

    it('queues nothing when the skip update records the teaser', async () => {
      renditionMocks.createPostMediaRendition.mockImplementationOnce(teaserThen(() => ({ status: 'skipped', reason: 'not-smaller' })));

      const { summary, queued } = await runRendition(() => [{ id: 'media-video-1' }]);

      expect(summary).toEqual({ attempted: 1, completed: 1, failed: 0 });
      expect(queued).toEqual([]);
    });

    it('queues the teaser when the skip update matches no row', async () => {
      renditionMocks.createPostMediaRendition.mockImplementationOnce(teaserThen(() => ({ status: 'skipped', reason: 'not-smaller' })));

      const { summary, queued } = await runRendition(matchedUnless('skipped'));

      expect(summary).toEqual({ attempted: 1, completed: 0, failed: 1 });
      expect(queuedPaths(queued)).toEqual([teaserPath]);
    });

    it('queues the teaser when the transcode fails and the failure update matches no row', async () => {
      renditionMocks.createPostMediaRendition.mockImplementationOnce(teaserThen(() => {
        throw new Error('ffmpeg terminated by SIGKILL after 120000ms.');
      }));

      const { summary, queued } = await runRendition(matchedUnless('failed'));

      expect(summary).toEqual({ attempted: 1, completed: 0, failed: 1 });
      expect(queuedPaths(queued)).toEqual([teaserPath]);
    });

    it('queues the rendition the failure never records, while the failure update keeps the teaser', async () => {
      renditionMocks.createPostMediaRendition.mockImplementationOnce(teaserThen(() => readyRendition));

      const { summary, queued } = await runRendition((payload) => (
        payload.rendition_status === 'ready' ? new Error('fetch failed') : [{ id: 'media-video-1' }]
      ));

      expect(summary).toEqual({ attempted: 1, completed: 0, failed: 1 });
      expect(queuedPaths(queued)).toEqual([renditionPath]);
    });

    it('queues both when the ready update fails and the failure update matches no row either', async () => {
      renditionMocks.createPostMediaRendition.mockImplementationOnce(teaserThen(() => readyRendition));

      const { summary, queued } = await runRendition((payload) => {
        if (payload.rendition_status === 'ready') return new Error('fetch failed');
        return payload.rendition_status === 'failed' ? [] : [{ id: 'media-video-1' }];
      });

      expect(summary).toEqual({ attempted: 1, completed: 0, failed: 1 });
      expect(queuedPaths(queued)).toEqual([renditionPath, teaserPath].sort());
    });

    it('queues a teaser upload that reported failure, which no update records', async () => {
      renditionMocks.createPostMediaRendition.mockImplementationOnce(teaserThen(() => readyRendition, 'failed'));

      const { summary, queued } = await runRendition(() => [{ id: 'media-video-1' }]);

      expect(summary).toEqual({ attempted: 1, completed: 1, failed: 0 });
      expect(queuedPaths(queued)).toEqual([teaserPath]);
    });

    it('queues nothing when the update records everything it uploaded', async () => {
      renditionMocks.createPostMediaRendition.mockImplementationOnce(teaserThen(() => readyRendition));

      const { summary, queued } = await runRendition(() => [{ id: 'media-video-1' }]);

      expect(summary).toEqual({ attempted: 1, completed: 1, failed: 0 });
      expect(queued).toEqual([]);
    });
  });
});
