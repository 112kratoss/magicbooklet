import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GenerationInputMediaItem } from '@/lib/generation-input-media';

describe('generation input media persistence', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('routes external input media through the guarded downloader', async () => {
    const { persistGenerationInputMedia } = await import('@/lib/generation-input-media');
    const downloadRemoteMedia = vi.fn(async () => ({
      blob: new Blob(['image'], { type: 'image/png' }),
      sourceName: 'reference.png',
    }));

    const upload = vi.fn(async () => ({ error: null }));
    const insert = vi.fn(async () => ({ error: null }));
    const supabase = {
      storage: {
        from: vi.fn((bucket: string) => {
          expect(bucket).toBe('generation_inputs');
          return { upload };
        }),
      },
      from: vi.fn((table: string) => {
        expect(table).toBe('generation_input_media');
        return { insert };
      }),
    };

    await persistGenerationInputMedia({
      supabase: supabase as never,
      generationId: 'gen-1',
      userId: 'user-1',
      candidates: [{
        mediaType: 'image',
        role: 'reference_image',
        label: 'Reference image',
        sourceUrl: 'https://provider.example.com/reference.png',
      }],
      downloadRemoteMedia,
    });

    expect(downloadRemoteMedia).toHaveBeenCalledWith({
      url: 'https://provider.example.com/reference.png',
      kind: 'image',
    });
    expect(upload).toHaveBeenCalledWith(
      'user-1/gen-1/00-reference_image.png',
      expect.any(Blob),
      expect.objectContaining({ contentType: 'image/png' })
    );
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      generation_id: 'gen-1',
      user_id: 'user-1',
      media_type: 'image',
      storage_path: 'generation_inputs/user-1/gen-1/00-reference_image.png',
    }));
  });

  // A remixed reference keeps the original creator's storagePath (for lineage)
  // while its resolved sourceUrl points at the caller-owned copy imported at
  // dispatch time. The durable snapshot must download that copy from storage —
  // the signed URL's host is not on the remote-media allowlist.
  it('persists a remixed reference from the caller-owned imported copy', async () => {
    const { persistGenerationInputMedia } = await import('@/lib/generation-input-media');

    const download = vi.fn(async () => ({
      data: new Blob(['imported-copy'], { type: 'image/jpeg' }),
      error: null,
    }));
    const upload = vi.fn(async () => ({ error: null }));
    const insert = vi.fn(async () => ({ error: null }));
    const supabase = {
      storage: {
        from: vi.fn((bucket: string) => {
          expect(bucket).toBe('generation_inputs');
          return { download, upload };
        }),
      },
      from: vi.fn(() => ({ insert })),
    };

    await persistGenerationInputMedia({
      supabase: supabase as never,
      generationId: 'gen-1',
      userId: 'user-1',
      candidates: [{
        mediaType: 'image',
        role: 'reference_image',
        label: 'Reference image',
        sourceStoragePath: 'generation_inputs/creator-1/gen-9/00-reference_image.jpg',
        sourceUrl: 'https://project.supabase.co/storage/v1/object/sign/generation_inputs/user-1/remix-imports/gen-9/00-reference_image.jpg?token=copy',
      }],
    });

    expect(download).toHaveBeenCalledWith('user-1/remix-imports/gen-9/00-reference_image.jpg');
    expect(upload).toHaveBeenCalledWith(
      'user-1/gen-1/00-reference_image.jpg',
      expect.any(Blob),
      expect.objectContaining({ contentType: 'image/jpeg' })
    );
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      storage_path: 'generation_inputs/user-1/gen-1/00-reference_image.jpg',
      metadata: expect.objectContaining({
        sourceStoragePath: 'generation_inputs/creator-1/gen-9/00-reference_image.jpg',
      }),
    }));
  });

  // A streamed read carries no type, so the copy is typed from the file's extension: an
  // .m4a (an iPhone Voice Memo) was kept as an .mp3 named audio/mpeg holding MP4 bytes.
  it.each([
    { file: '00-reference_audio.m4a', kept: '00-reference_audio.m4a', type: 'audio/mp4' },
    { file: '00-reference_audio.aac', kept: '00-reference_audio.aac', type: 'audio/aac' },
    { file: '00-reference_audio.wav', kept: '00-reference_audio.wav', type: 'audio/wav' },
    { file: '00-reference_audio.mp3', kept: '00-reference_audio.mp3', type: 'audio/mpeg' },
  ])('keeps a streamed $file as $kept typed $type', async ({ file, kept, type }) => {
    const { persistGenerationInputMedia } = await import('@/lib/generation-input-media');

    // Only handed on to the upload, so any stream stands in.
    const stream = { locked: false };
    const download = vi.fn(() => ({
      asStream: async () => ({ data: stream, error: null }),
    }));
    const upload = vi.fn(async () => ({ error: null }));
    const insert = vi.fn(async () => ({ error: null }));
    const supabase = {
      storage: { from: vi.fn(() => ({ download, upload })) },
      from: vi.fn(() => ({ insert })),
    };

    await persistGenerationInputMedia({
      supabase: supabase as never,
      generationId: 'gen-1',
      userId: 'user-1',
      candidates: [{
        mediaType: 'audio',
        role: 'reference_audio',
        label: 'Reference audio',
        sourceStoragePath: `generation_inputs/creator-1/gen-9/${file}`,
        sourceUrl: `https://project.supabase.co/storage/v1/object/sign/generation_inputs/user-1/remix-imports/gen-9/${file}?token=copy`,
      }],
    });

    expect(upload).toHaveBeenCalledWith(`user-1/gen-1/${kept}`, expect.anything(), expect.objectContaining({ contentType: type }));
  });

  it('does not read a storage path outside the authenticated user prefix', async () => {
    const { persistGenerationInputMedia } = await import('@/lib/generation-input-media');
    const download = vi.fn();
    const upload = vi.fn();
    const insert = vi.fn();
    const supabase = {
      storage: { from: vi.fn(() => ({ download, upload })) },
      from: vi.fn(() => ({ insert })),
    };

    await persistGenerationInputMedia({
      supabase: supabase as never,
      generationId: 'gen-1',
      userId: 'attacker-1',
      candidates: [{
        mediaType: 'image',
        role: 'reference_image',
        sourceStoragePath: 'generation_inputs/victim-1/public-generation/00-reference_image.png',
      }],
    });

    expect(download).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
  });

  // Each failure to keep an input is logged where it happens, and nothing said
  // that a generation as a whole had kept only part of its recipe.
  it('reports a generation that kept only some of its inputs', async () => {
    const { persistGenerationInputMedia } = await import('@/lib/generation-input-media');
    const { setBackendLogSink } = await import('@/lib/backend-logger');
    const records: unknown[] = [];
    const restoreSink = setBackendLogSink((record) => { records.push(record); });
    try {
      const downloadRemoteMedia = vi.fn()
        .mockResolvedValueOnce({ blob: new Blob(['image'], { type: 'image/png' }), sourceName: 'kept.png' })
        .mockRejectedValueOnce(new Error('The provider link expired'));
      const supabase = {
        storage: { from: vi.fn(() => ({ upload: vi.fn(async () => ({ error: null })) })) },
        from: vi.fn(() => ({ insert: vi.fn(async () => ({ error: null })) })),
      };

      await persistGenerationInputMedia({
        supabase: supabase as never,
        generationId: 'gen-1',
        userId: 'user-1',
        candidates: [
          { mediaType: 'image', role: 'reference_image', sourceUrl: 'https://provider.example.com/kept.png' },
          { mediaType: 'image', role: 'start_frame', sourceUrl: 'https://provider.example.com/lost.png' },
        ],
        downloadRemoteMedia,
      });
    } finally {
      restoreSink();
    }

    expect(records).toContainEqual(expect.objectContaining({
      level: 'warn',
      msg: 'generation_input_media_capture_incomplete',
      generationId: 'gen-1',
      expected: 2,
      kept: 1,
      notKeptRoles: 'start_frame',
    }));
  });

  // 2026-12-28: a start answers only when its inputs are kept, and HappyWan takes 70.
  it('keeps a run’s inputs six at a time, each at its own place, and names those lost in their order', async () => {
    const { GENERATION_INPUTS_AT_ONCE, persistGenerationInputMedia } = await import('@/lib/generation-input-media');
    const { setBackendLogSink } = await import('@/lib/backend-logger');
    const records: Array<Record<string, unknown>> = [];
    const restoreSink = setBackendLogSink((record) => { records.push(record as never); });
    let running = 0;
    let most = 0;
    const insert = vi.fn(async (_row: Record<string, unknown>) => ({ error: null }));
    try {
      await persistGenerationInputMedia({
        supabase: {
          storage: { from: () => ({ upload: async () => ({ error: null }) }) },
          from: () => ({ insert }),
        } as never,
        generationId: 'gen-1',
        userId: 'user-1',
        candidates: Array.from({ length: 70 }, (_, index) => ({
          mediaType: 'image' as const,
          role: index === 2 ? 'start_frame' as const : index === 60 ? 'end_frame' as const : 'reference_image' as const,
          sourceUrl: `https://provider.example.com/${index}.png`,
        })),
        downloadRemoteMedia: (async ({ url }: { url: string }) => {
          running += 1;
          most = Math.max(most, running);
          // The one lost first is the last to say so.
          await new Promise((resolve) => setTimeout(resolve, url.endsWith('/2.png') ? 40 : 1));
          running -= 1;
          if (/\/(2|60)\.png$/u.test(url)) throw new Error('expired');
          return { blob: new Blob(['image'], { type: 'image/png' }), sourceName: 'reference.png' };
        }) as never,
      });
    } finally {
      restoreSink();
    }

    expect(most).toBe(GENERATION_INPUTS_AT_ONCE);
    expect(insert.mock.calls.map(([row]) => row.sort_order).sort((a, b) => Number(a) - Number(b)))
      .toEqual(Array.from({ length: 70 }, (_, index) => index).filter((index) => index !== 2 && index !== 60));
    expect(records.find(({ msg }) => msg === 'generation_input_media_capture_incomplete'))
      .toMatchObject({ expected: 70, kept: 68, notKeptRoles: 'start_frame,end_frame' });
  });

  it('keeps one file used twice one after the other: its lease is refused while it is held', async () => {
    const { persistGenerationInputMedia } = await import('@/lib/generation-input-media');
    const open = new Set<string>();
    const overlaps: string[] = [];
    const download = vi.fn(async (path: string) => {
      if (open.has(path)) overlaps.push(path);
      open.add(path);
      await new Promise((resolve) => setTimeout(resolve, 2));
      return { data: new Blob([path], { type: 'image/png' }), error: null };
    });
    const insert = vi.fn(async (row: { metadata: { sourceStoragePath: string } }) => {
      open.delete(row.metadata.sourceStoragePath.replace(/^generation_inputs\//u, ''));
      return { error: null };
    });
    const file = (name: string) => `generation_inputs/user-1/gen-0/${name}.png`;
    await persistGenerationInputMedia({
      supabase: {
        storage: { from: () => ({ download, upload: async () => ({ error: null }) }) },
        from: () => ({
          insert,
          select: () => ({ eq: () => ({ in: async () => ({ data: [], error: null }) }) }),
        }),
      } as never,
      generationId: 'gen-1',
      userId: 'user-1',
      candidates: ['a', 'b', 'a', 'a'].map((name) => ({
        mediaType: 'image' as const, role: 'reference_image' as const, sourceStoragePath: file(name),
      })),
    });
    expect(insert).toHaveBeenCalledTimes(4);
    expect(overlaps).toEqual([]);
  });
});

// Owner, 2026-11-03: a run that used a file of someone else's recipe through its creator's unlock
// keeps it marked, so nothing ever hands it on (`isRecipeFileInput`): marked from the sources the start
// resolved, and carried to a run made again from that run's own copy, which reads as the caller's upload.
describe('an input kept from a file of someone else’s recipe', () => {
  const SELLER_COPY = 'post_resource_files/seller-9/generation-references/gen-0/00-reference-image-row-1.png';
  // The start's import names the copy it was made from: its seller, its creation, its file.
  const IMPORTED = 'https://project.supabase.co/storage/v1/object/sign/generation_inputs/user-1/recipe-imports/seller-9/gen-0/00-reference-image-row-1.png?token=copy';

  function persisting(keptRows: Array<{ storage_path: string; metadata: Record<string, unknown> | null }> | { error: { message: string } } = []) {
    const inserted: Array<Record<string, unknown>> = [];
    const lookups: Array<{ eq: unknown[][]; in: unknown[][] }> = [];
    const supabase = {
      storage: {
        from: vi.fn(() => ({
          download: vi.fn(async () => ({ data: new Blob(['copy'], { type: 'image/png' }), error: null })),
          upload: vi.fn(async () => ({ error: null })),
        })),
      },
      from: vi.fn(() => {
        const lookup = { eq: [] as unknown[][], in: [] as unknown[][] };
        const query = {
          insert: async (row: Record<string, unknown>) => {
            inserted.push(row);
            return { error: null };
          },
          select: () => {
            lookups.push(lookup);
            return query;
          },
          eq: (...filter: unknown[]) => {
            lookup.eq.push(filter);
            return query;
          },
          in: async (...filter: unknown[]) => {
            lookup.in.push(filter);
            return Array.isArray(keptRows)
              ? { data: keptRows.filter((row) => (filter[1] as string[]).includes(row.storage_path)), error: null }
              : { data: null, error: keptRows.error };
          },
        };
        return query;
      }),
    };
    return { supabase: supabase as never, inserted, lookups };
  }

  const candidate = (sourceStoragePath: string | null, sourceUrl: string | null, sortOrder = 0) => ({
    mediaType: 'image' as const,
    role: 'reference_image' as const,
    label: 'Reference image',
    sourceStoragePath,
    sourceUrl,
    sortOrder,
  });

  it.each([
    ['the seller’s copy a remix submitted, imported by the start', SELLER_COPY, IMPORTED],
    ['the start’s import alone, sent as a link', null, IMPORTED],
  ])('marks %s', async (_, sourceStoragePath, sourceUrl) => {
    const { persistGenerationInputMedia } = await import('@/lib/generation-input-media');
    const { supabase, inserted } = persisting();

    await persistGenerationInputMedia({ supabase, generationId: 'gen-1', userId: 'user-1', candidates: [candidate(sourceStoragePath, sourceUrl)] });

    // With the copy it stands for, which a later use of it is checked against (`reuseRecipeFile`).
    expect(inserted).toEqual([expect.objectContaining({ metadata: expect.objectContaining({ sourceKind: 'recipe-file', recipeFile: SELLER_COPY }) })]);
  });

  it('marks a run made again from the caller’s own copy of a recipe file, and nothing of theirs beside it', async () => {
    const { persistGenerationInputMedia } = await import('@/lib/generation-input-media');
    const recreated = 'generation_inputs/user-1/gen-0/00-reference_image.png';
    const ownUpload = 'generation_inputs/user-1/gen-0/01-reference_image.png';
    const { supabase, inserted, lookups } = persisting([
      { storage_path: recreated, metadata: { sourceKind: 'recipe-file', recipeFile: SELLER_COPY, sourceStoragePath: SELLER_COPY } },
      { storage_path: ownUpload, metadata: { sourceStoragePath: 'uploads/user-1/face.png' } },
    ]);

    await persistGenerationInputMedia({
      supabase,
      generationId: 'gen-1',
      userId: 'user-1',
      candidates: [candidate(recreated, `https://project.supabase.co/storage/v1/object/sign/${recreated}?token=x`), candidate(ownUpload, null, 1)],
    });

    // One read of the caller's own kept inputs, by their paths.
    expect(lookups).toEqual([{ eq: [['user_id', 'user-1']], in: [['storage_path', [recreated, ownUpload]]] }]);
    expect(inserted.map((row) => (row.metadata as Record<string, unknown>).sourceKind)).toEqual(['recipe-file', undefined]);
    expect((inserted[0]!.metadata as Record<string, unknown>).recipeFile).toBe(SELLER_COPY);
  });

  // 2026-11-03 re-review: one failed read marked every input made again from a kept one as a recipe
  // file for good, the creator's own among them, which then read as empty slots. The path decides
  // instead: an import of a recipe copy is one, anything else is not (a later use of a marked input
  // is checked against the unlock all the same, `reuseRecipeFile`).
  it('decides by the path alone when the kept inputs cannot be read, and marks nothing of the caller’s own', async () => {
    const { persistGenerationInputMedia } = await import('@/lib/generation-input-media');
    const { supabase, inserted } = persisting({ error: { message: 'canceling statement due to statement timeout' } });

    await persistGenerationInputMedia({
      supabase,
      generationId: 'gen-1',
      userId: 'user-1',
      candidates: [
        candidate('generation_inputs/user-1/gen-0/00-reference_image.png', null),
        candidate(null, IMPORTED, 1),
      ],
    });

    expect(inserted.map((row) => (row.metadata as Record<string, unknown>).sourceKind)).toEqual([undefined, 'recipe-file']);
    expect((inserted[1]!.metadata as Record<string, unknown>).recipeFile).toBe(SELLER_COPY);
  });

  // 2026-11-06 review: the copy an input records is the one the start imported, which the link it
  // resolved names and whose bytes are kept, never a path the request named beside it. A request naming
  // another copy its caller can read (one of a second recipe they unlocked) had that copy recorded over
  // the first one's bytes, and pass-on and the copy's reads trust the record.
  it('records the copy the start imported, whatever other copy the request named beside it', async () => {
    const { persistGenerationInputMedia } = await import('@/lib/generation-input-media');
    const { supabase, inserted } = persisting();
    const ANOTHER_COPY = 'post_resource_files/seller-4/generation-references/gen-7/00-reference-image-row-3.png';

    await persistGenerationInputMedia({ supabase, generationId: 'gen-1', userId: 'user-1', candidates: [candidate(ANOTHER_COPY, IMPORTED)] });

    expect(inserted).toEqual([expect.objectContaining({ metadata: expect.objectContaining({ sourceKind: 'recipe-file', recipeFile: SELLER_COPY }) })]);
  });

  // Behaviour that predates recipe copies: unchanged, and nothing read for it.
  it.each([
    ['the caller’s own recipe file', 'post_resource_files/user-1/resources/guide.png', 'https://project.supabase.co/storage/v1/object/sign/post_resource_files/user-1/resources/guide.png?token=x'],
    ['another creator’s shared input, imported', 'generation_inputs/creator-1/gen-9/00-reference_image.jpg', 'https://project.supabase.co/storage/v1/object/sign/generation_inputs/user-1/remix-imports/gen-9/00-reference_image.jpg?token=copy'],
  ])('leaves %s unmarked', async (_, sourceStoragePath, sourceUrl) => {
    const { persistGenerationInputMedia } = await import('@/lib/generation-input-media');
    const { supabase, inserted, lookups } = persisting();
    const downloadRemoteMedia = vi.fn(async () => ({ blob: new Blob(['file'], { type: 'image/png' }), sourceName: 'guide.png' }));

    await persistGenerationInputMedia({
      supabase,
      generationId: 'gen-1',
      userId: 'user-1',
      candidates: [candidate(sourceStoragePath, sourceUrl)],
      downloadRemoteMedia,
    });

    expect(lookups).toEqual([]);
    expect(inserted).toHaveLength(1);
    expect((inserted[0]?.metadata as Record<string, unknown>).sourceKind).toBeUndefined();
  });
});

describe('generation input media loading', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('batch-signs unique owned paths once per storage bucket', async () => {
    const { loadGenerationInputMediaMap } = await import('@/lib/generation-input-media');
    const rows = [
      {
        id: 'input-1',
        generation_id: 'gen-1',
        user_id: 'user-1',
        media_type: 'image',
        role: 'reference_image',
        label: 'Product',
        storage_path: 'generation_inputs/user-1/gen-1/product.png',
        source_generation_id: null,
        sort_order: 0,
        metadata: null,
      },
      {
        id: 'input-2',
        generation_id: 'gen-1',
        user_id: 'user-1',
        media_type: 'image',
        role: 'reference_image',
        label: 'Logo',
        storage_path: 'uploads/user-1/logo.png',
        source_generation_id: null,
        sort_order: 1,
        metadata: null,
      },
      {
        id: 'input-3',
        generation_id: 'gen-2',
        user_id: 'user-1',
        media_type: 'image',
        role: 'reference_image',
        label: 'Shared logo',
        storage_path: 'uploads/user-1/logo.png',
        source_generation_id: null,
        sort_order: 0,
        metadata: null,
      },
    ];
    const signers = new Map<string, ReturnType<typeof vi.fn>>();
    const storageFrom = vi.fn((bucket: string) => {
      const createSignedUrls = vi.fn(async (paths: string[]) => ({
        data: paths.map((path) => ({
          error: null,
          path,
          signedUrl: `https://signed.example.com/${bucket}/${path}`,
        })),
        error: null,
      }));
      signers.set(bucket, createSignedUrls);
      return { createSignedUrls };
    });
    const supabase = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          in: vi.fn(() => ({
            order: vi.fn(async () => ({ data: rows, error: null })),
          })),
        })),
      })),
      storage: { from: storageFrom },
    };

    const result = await loadGenerationInputMediaMap({
      supabase: supabase as never,
      generationIds: ['gen-1', 'gen-2', 'gen-1'],
      urlMode: 'signed',
    });

    expect(storageFrom).toHaveBeenCalledTimes(2);
    expect(signers.get('generation_inputs')).toHaveBeenCalledWith(
      ['user-1/gen-1/product.png'],
      3600,
    );
    expect(signers.get('uploads')).toHaveBeenCalledWith(['user-1/logo.png'], 3600);
    expect(result.get('gen-1')?.map((item) => item.url)).toEqual([
      'https://signed.example.com/generation_inputs/user-1/gen-1/product.png',
      'https://signed.example.com/uploads/user-1/logo.png',
    ]);
    expect(result.get('gen-2')?.[0]?.url).toBe(
      'https://signed.example.com/uploads/user-1/logo.png',
    );
  });

  it('does not sign or expose a storage object outside the row owner prefix', async () => {
    const { loadGenerationInputMediaMap } = await import('@/lib/generation-input-media');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const storageFrom = vi.fn();
    const supabase = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          in: vi.fn(() => ({
            order: vi.fn(async () => ({
              data: [{
                id: 'input-1',
                generation_id: 'gen-1',
                user_id: 'user-1',
                media_type: 'image',
                role: 'reference_image',
                label: null,
                storage_path: 'uploads/user-2/private.png',
                source_generation_id: null,
                sort_order: 0,
                metadata: null,
              }],
              error: null,
            })),
          })),
        })),
      })),
      storage: { from: storageFrom },
    };

    const result = await loadGenerationInputMediaMap({
      supabase: supabase as never,
      generationIds: ['gen-1'],
      urlMode: 'signed',
    });

    expect(storageFrom).not.toHaveBeenCalled();
    expect(result.get('gen-1')?.[0]).toMatchObject({ url: null, storagePath: null });
  });

  it('keeps successful signed URLs when another file in the batch fails', async () => {
    const { loadGenerationInputMediaMap } = await import('@/lib/generation-input-media');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const rows = ['ok.png', 'missing.png'].map((fileName, index) => ({
      id: `input-${index}`,
      generation_id: 'gen-1',
      user_id: 'user-1',
      media_type: 'image',
      role: 'reference_image',
      label: null,
      storage_path: `uploads/user-1/${fileName}`,
      source_generation_id: null,
      sort_order: index,
      metadata: null,
    }));
    const supabase = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          in: vi.fn(() => ({
            order: vi.fn(async () => ({ data: rows, error: null })),
          })),
        })),
      })),
      storage: {
        from: vi.fn(() => ({
          createSignedUrls: vi.fn(async () => ({
            data: [
              {
                error: null,
                path: 'user-1/ok.png',
                signedUrl: 'https://signed.example.com/uploads/user-1/ok.png',
              },
              { error: 'Object not found', path: 'user-1/missing.png', signedUrl: null },
            ],
            error: null,
          })),
        })),
      },
    };

    const result = await loadGenerationInputMediaMap({
      supabase: supabase as never,
      generationIds: ['gen-1'],
      urlMode: 'signed',
    });

    expect(result.get('gen-1')?.map((item) => item.url)).toEqual([
      'https://signed.example.com/uploads/user-1/ok.png',
      null,
    ]);
  });

  it('builds legacy summary descriptors without storage signing or source-generation reads', async () => {
    const { buildLegacyGenerationInputMedia } = await import('@/lib/generation-input-media');
    const storageFrom = vi.fn();
    const from = vi.fn();

    const result = await buildLegacyGenerationInputMedia({
      supabase: { storage: { from: storageFrom }, from } as never,
      generationId: 'gen-1',
      ownerUserId: 'user-1',
      category: 'image',
      workflowSettings: {
        elements: [
          {
            id: 'stored-reference',
            displayName: 'Stored reference',
            handle: '@stored',
            storagePath: 'generation_inputs/user-1/gen-1/stored.png',
          },
          {
            id: 'source-reference',
            displayName: 'Source reference',
            handle: '@source',
            sourceGenerationId: 'source-gen-1',
          },
        ],
      },
      urlMode: 'none',
    });

    expect(result).toEqual([
      expect.objectContaining({
        storagePath: 'generation_inputs/user-1/gen-1/stored.png',
        sourceGenerationId: null,
        url: null,
      }),
      expect.objectContaining({
        storagePath: null,
        sourceGenerationId: 'source-gen-1',
        url: null,
      }),
    ]);
    expect(storageFrom).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  });

  // A motion model onboarded through the catalog keeps its inputs as slots.
  // Read only by their legacy names, the owner inputs view and the input repair
  // saw a motion generation with no inputs at all.
  it('builds a catalog motion generation’s inputs from its slots', async () => {
    const { buildLegacyGenerationInputMedia } = await import('@/lib/generation-input-media');

    const result = await buildLegacyGenerationInputMedia({
      supabase: { storage: { from: vi.fn() }, from: vi.fn() } as never,
      generationId: 'gen-1',
      ownerUserId: 'user-1',
      category: 'video',
      workflowSettings: {
        model: 'kling-2.6',
        inputs: [
          { slot: 'characterImage', kind: 'image', label: 'Hero', storagePath: 'uploads/user-1/hero.png' },
          { slot: 'referenceVideo', kind: 'video', storagePath: 'uploads/user-1/moves.mp4', durationSeconds: 8 },
        ],
      },
      urlMode: 'none',
    });

    expect(result).toEqual([
      expect.objectContaining({ mediaType: 'image', role: 'character_image', label: 'Hero', storagePath: 'uploads/user-1/hero.png' }),
      expect.objectContaining({ mediaType: 'video', role: 'motion_reference_video', label: 'Motion reference video', storagePath: 'uploads/user-1/moves.mp4' }),
    ]);
  });

  // A clip sent as a plain URL is recorded only as the URL the provider was
  // given. Read without it, a recipe that kept its images and lost its clip
  // looked complete, and the input repair rebuilt the inputs without the clip.
  it('declares the clips and tracks a run sent as plain URLs', async () => {
    const { buildLegacyGenerationInputMedia } = await import('@/lib/generation-input-media');
    const storageFrom = vi.fn();

    const result = await buildLegacyGenerationInputMedia({
      supabase: { storage: { from: storageFrom }, from: vi.fn() } as never,
      generationId: 'gen-1',
      ownerUserId: 'user-1',
      category: 'video',
      workflowSettings: {
        model: 'seedance-2',
        referenceVideoUrls: [
          'https://project.supabase.co/storage/v1/object/sign/uploads/user-1/dance.mp4?token=expired',
        ],
        referenceAudioUrls: ['https://cdn.example.com/beat.mp3'],
      },
      urlMode: 'none',
    });

    expect(result).toEqual([
      expect.objectContaining({
        mediaType: 'video',
        role: 'reference_video',
        label: 'Video reference 1',
        storagePath: 'uploads/user-1/dance.mp4',
        url: null,
      }),
      expect.objectContaining({
        mediaType: 'audio',
        role: 'reference_audio',
        label: 'Audio reference 1',
        storagePath: null,
        url: null,
        metadata: expect.objectContaining({ sourceUrl: 'https://cdn.example.com/beat.mp3' }),
      }),
    ]);
    expect(storageFrom).not.toHaveBeenCalled();
  });

  it('signs a declared clip again from its stored object, never from the recorded link', async () => {
    const { buildLegacyGenerationInputMedia } = await import('@/lib/generation-input-media');
    const createSignedUrl = vi.fn(async (filePath: string) => ({
      data: { signedUrl: `https://signed.example.com/${filePath}` },
      error: null,
    }));

    const result = await buildLegacyGenerationInputMedia({
      supabase: { storage: { from: vi.fn(() => ({ createSignedUrl })) }, from: vi.fn() } as never,
      generationId: 'gen-1',
      ownerUserId: 'user-1',
      category: 'video',
      workflowSettings: {
        referenceVideoUrls: [
          'https://project.supabase.co/storage/v1/object/sign/uploads/user-1/dance.mp4?token=expired',
          'https://project.supabase.co/storage/v1/object/sign/uploads/user-2/theirs.mp4?token=expired',
        ],
      },
    });

    expect(result.map((item) => item.url)).toEqual(['https://signed.example.com/user-1/dance.mp4', null]);
    expect(createSignedUrl).toHaveBeenCalledTimes(1);
  });

  // The run's prompt mentions its clips and tracks by their @handles. Kept beside the inputs alone, they went
  // with a copy that failed, and a remix read from the settings named the clip after its place: "@dance"
  // then answered to nothing (2026-12-28 review).
  it('declares each clip and track under the handle the prompt mentions it by', async () => {
    const { buildLegacyGenerationInputMedia, toRemixAssetDescriptor } = await import('@/lib/generation-input-media');

    const result = await buildLegacyGenerationInputMedia({
      supabase: { storage: { from: vi.fn() }, from: vi.fn() } as never,
      generationId: 'gen-1',
      ownerUserId: 'user-1',
      category: 'video',
      workflowSettings: {
        referenceVideoUrls: ['https://cdn.example.com/dance.mp4', 'asset-video-2', 'https://cdn.example.com/unnamed.mp4'],
        referenceVideoHandles: ['@dance', '@walk', null],
        referenceAudioUrls: ['https://cdn.example.com/beat.mp3'],
        referenceAudioHandles: ['not a handle'],
        seedanceAssets: {
          videos: [
            { assetId: null, assetType: 'Video', status: 'idle', sourceUrl: null },
            { assetId: 'asset-video-2', assetType: 'Video', status: 'active', sourceUrl: 'https://cdn.example.com/walk.mp4' },
          ],
        },
      },
      urlMode: 'none',
    });

    expect(result.map((item) => [item.metadata?.sourceUrl, toRemixAssetDescriptor(item).handle])).toEqual([
      ['https://cdn.example.com/walk.mp4', '@walk'],
      ['https://cdn.example.com/dance.mp4', '@dance'],
      ['https://cdn.example.com/unnamed.mp4', undefined],
      ['https://cdn.example.com/beat.mp3', undefined],
    ]);
  });

  // The asset flow names one clip twice: the prepared asset carries its source,
  // and the reference list carries the same link or the provider's handle for it.
  it('declares a prepared clip once, and a provider handle not at all', async () => {
    const { buildLegacyGenerationInputMedia } = await import('@/lib/generation-input-media');

    const result = await buildLegacyGenerationInputMedia({
      supabase: { storage: { from: vi.fn() }, from: vi.fn() } as never,
      generationId: 'gen-1',
      ownerUserId: 'user-1',
      category: 'video',
      workflowSettings: {
        referenceVideoUrls: [
          'asset-video-1',
          'https://media.example.com/storage/v1/object/sign/uploads/user-1/dance.mp4?token=provider',
        ],
        seedanceAssets: {
          videos: [
            { assetId: 'asset-video-1', assetType: 'Video', status: 'active', sourceUrl: null },
            {
              assetId: null,
              assetType: 'Video',
              status: 'idle',
              sourceUrl: 'https://media.example.com/storage/v1/object/sign/uploads/user-1/dance.mp4?token=read',
            },
          ],
        },
      },
      urlMode: 'none',
    });

    expect(result.filter((item) => item.mediaType === 'video')).toHaveLength(1);
  });
});

// A video run can send clips and tracks as plain URLs. Only prepared assets
// were kept, so a remix of such a run restored its images and lost the clip.
// Owner, 2026-11-04: a buyer's access ends with their unlock. A kept input made from a recipe's file
// sits in the buyer's own folder, so it was signed for them for good, a refund or an archive since
// notwithstanding. It is linked only while `recipe_files_readable_by` says they may read that file.
describe('a kept input made from a recipe file the holder may no longer read', () => {
  const SELLER = '11111111-1111-4111-8111-111111111111';
  const CREATION = '22222222-2222-4222-8222-222222222222';
  const COPY = `post_resource_files/${SELLER}/generation-references/${CREATION}/00-reference-image-row-1.png`;
  const row = (id: string, storagePath: string, metadata: Record<string, unknown> | null) => ({
    id,
    generation_id: 'gen-1',
    user_id: 'buyer-1',
    media_type: 'image',
    role: 'reference_image',
    label: id,
    storage_path: storagePath,
    source_generation_id: null,
    sort_order: id === 'from-recipe' ? 0 : 1,
    metadata,
  });
  const rows = [
    row('from-recipe', 'generation_inputs/buyer-1/gen-1/00-reference-image.png', { sourceKind: 'recipe-file', recipeFile: COPY }),
    row('own', 'generation_inputs/buyer-1/gen-1/01-reference-image.png', { sourceStoragePath: 'uploads/buyer-1/own.png' }),
  ];
  const client = (readable: string[] | { error: { message: string } }) => {
    const rpc = vi.fn(async () => (Array.isArray(readable) ? { data: readable, error: null } : { data: null, error: readable.error }));
    return {
      rpc,
      supabase: {
        from: vi.fn(() => ({
          select: vi.fn(() => ({
            in: vi.fn(() => ({ order: vi.fn(async () => ({ data: rows, error: null })) })),
          })),
        })),
        rpc,
        storage: {
          from: vi.fn((bucket: string) => ({
            createSignedUrls: vi.fn(async (paths: string[]) => ({
              data: paths.map((path) => ({ error: null, path, signedUrl: `https://signed.example.com/${bucket}/${path}` })),
              error: null,
            })),
          })),
        },
      },
    };
  };
  const urls = async (supabase: unknown) => {
    const { loadGenerationInputMediaMap } = await import('@/lib/generation-input-media');
    const result = await loadGenerationInputMediaMap({ supabase: supabase as never, generationIds: ['gen-1'], urlMode: 'signed' });
    return Object.fromEntries((result.get('gen-1') ?? []).map((item) => [item.id, item.url]));
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('links it while the holder may read the recipe file, asking for the holder', async () => {
    const { supabase, rpc } = client([COPY]);
    expect(await urls(supabase)).toEqual({
      'from-recipe': 'https://signed.example.com/generation_inputs/buyer-1/gen-1/00-reference-image.png',
      own: 'https://signed.example.com/generation_inputs/buyer-1/gen-1/01-reference-image.png',
    });
    expect(rpc).toHaveBeenCalledWith('recipe_files_readable_by', { p_viewer_user_id: 'buyer-1', p_paths: [COPY] });
  });

  it('withholds it after a refund or an archive, and keeps the holder’s own input linked', async () => {
    const { supabase } = client([]);
    expect(await urls(supabase)).toEqual({
      'from-recipe': null,
      own: 'https://signed.example.com/generation_inputs/buyer-1/gen-1/01-reference-image.png',
    });
  });

  it('withholds it when the read fails, never taking a failure for leave', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { supabase } = client({ error: { message: 'statement timeout' } });
    expect(await urls(supabase)).toEqual({
      'from-recipe': null,
      own: 'https://signed.example.com/generation_inputs/buyer-1/gen-1/01-reference-image.png',
    });
  });

  // Remix plan, phase 1b: the file came through the recipe the run remixed, so the buyer's own recipe
  // takes it, but only while it is linked: the copy asks the same of the database.
  it('offers it to the holder’s recipe while it is linked, and not once it is withheld', async () => {
    const { loadGenerationInputMediaMap } = await import('@/lib/generation-input-media');
    const copyable = async (readable: string[]) => {
      const result = await loadGenerationInputMediaMap({
        supabase: client(readable).supabase as never,
        generationIds: ['gen-1'],
        urlMode: 'signed',
        recipeCopyableFor: ['buyer-1'],
        recipePassOnFolders: new Map([['gen-1', `post_resource_files/${SELLER}/generation-references/${CREATION}/`]]),
      });
      return Object.fromEntries((result.get('gen-1') ?? []).map((item) => [item.id, item.recipeCopyable]));
    };

    expect(await copyable([COPY])).toEqual({ 'from-recipe': true, own: true });
    expect(await copyable([])).toEqual({ 'from-recipe': false, own: true });
  });

  it('withholds an older run’s link to a run start’s import of a copy the holder no longer has', async () => {
    const { buildLegacyGenerationInputMedia } = await import('@/lib/generation-input-media');
    const IMPORT = `generation_inputs/buyer-1/recipe-imports/${SELLER}/${CREATION}/00-reference-image-row-1.png`;
    const rpc = vi.fn(async () => ({ data: [], error: null }));
    const supabase = {
      rpc,
      storage: {
        from: vi.fn(() => ({
          createSignedUrl: vi.fn(async (path: string) => ({ data: { signedUrl: `https://signed.example.com/${path}` }, error: null })),
        })),
      },
    };
    const items = await buildLegacyGenerationInputMedia({
      supabase: supabase as never,
      generationId: 'gen-1',
      ownerUserId: 'buyer-1',
      category: 'image',
      workflowSettings: { startFrame: { kind: 'image', storagePath: IMPORT } },
    });
    expect(items.map((item) => [item.role, item.url])).toEqual([['start_frame', null]]);
    expect(rpc).toHaveBeenCalledWith('recipe_files_readable_by', { p_viewer_user_id: 'buyer-1', p_paths: [COPY] });
  });
});

describe('reference clips and tracks sent as plain URLs', () => {
  it('keeps each one under the name and staged file the caller gave it', async () => {
    const { collectReferenceMediaCandidates } = await import('@/lib/generation-input-media');

    expect(collectReferenceMediaCandidates({
      mediaType: 'video',
      sources: ['https://project.supabase.co/storage/v1/object/sign/uploads/user-1/dance.mp4?token=read'],
      resolvedUrls: ['https://project.supabase.co/storage/v1/object/sign/uploads/user-1/dance.mp4?token=provider'],
      descriptors: [{ kind: 'video', label: 'Dance clip', storagePath: 'uploads/user-1/dance.mp4', sourceGenerationId: 'gen-0' }],
    })).toEqual([{
      mediaType: 'video',
      role: 'reference_video',
      label: 'Dance clip',
      sourceUrl: 'https://project.supabase.co/storage/v1/object/sign/uploads/user-1/dance.mp4?token=provider',
      sourceStoragePath: 'uploads/user-1/dance.mp4',
      sourceGenerationId: 'gen-0',
    }]);
  });

  // A model that prices by reference seconds will not quote a clip of unknown
  // length, so a remix has to hand the length back with the clip.
  it('keeps a clip’s length with it, and reports it when the clip is restored', async () => {
    const { collectReferenceMediaCandidates, toRemixAssetDescriptor } = await import('@/lib/generation-input-media');

    const [candidate] = collectReferenceMediaCandidates({
      mediaType: 'video',
      sources: ['uploads/user-1/dance.mp4'],
      resolvedUrls: ['https://signed.example.com/dance.mp4'],
      descriptors: [{ kind: 'video', label: 'Dance clip', storagePath: 'uploads/user-1/dance.mp4', sourceGenerationId: null, durationSeconds: 9.4 }],
    });
    expect(candidate.metadata).toEqual({ durationSeconds: 9.4 });

    const kept: GenerationInputMediaItem = {
      id: 'row-1',
      generationId: 'gen-1',
      mediaType: 'video',
      role: 'reference_video',
      label: 'Dance clip',
      url: 'https://signed.example.com/kept.mp4',
      storagePath: 'generation_inputs/user-1/gen-1/01-reference_video.mp4',
      sourceGenerationId: null,
      sortOrder: 1,
      metadata: { ...candidate.metadata, sourceStoragePath: 'uploads/user-1/dance.mp4' },
    };
    expect(toRemixAssetDescriptor(kept)).toEqual({
      kind: 'video',
      label: 'Dance clip',
      storagePath: 'generation_inputs/user-1/gen-1/01-reference_video.mp4',
      sourceGenerationId: null,
      url: 'https://signed.example.com/kept.mp4',
      durationSeconds: 9.4,
    });
    // Kept before lengths were recorded, or never measured: nothing is invented.
    expect(toRemixAssetDescriptor({ ...kept, metadata: { durationSeconds: 0 } })).not.toHaveProperty('durationSeconds');
    expect(toRemixAssetDescriptor({ ...kept, metadata: {} })).not.toHaveProperty('durationSeconds');
  });

  // Kling 3.0 takes clips under handles the prompt mentions them by, and taking
  // a clip away leaves the others theirs. Rebuilt from the clips' names, the
  // handles of a remix stopped matching its prompt.
  it('hands a clip on with the handle the prompt mentions it by', async () => {
    const { toRemixAssetDescriptor } = await import('@/lib/generation-input-media');
    const clip: GenerationInputMediaItem = {
      id: 'row-1',
      generationId: 'gen-1',
      mediaType: 'video',
      role: 'reference_video',
      label: 'Reference Video',
      url: 'https://signed.example.com/kept.mp4',
      storagePath: 'generation_inputs/user-1/gen-1/01-reference_video.mp4',
      sourceGenerationId: null,
      sortOrder: 1,
      metadata: { id: 'clip-2', displayName: 'Reference Video', handle: '@reference_video_3' },
    };

    expect(toRemixAssetDescriptor(clip)).toEqual({
      kind: 'video',
      label: 'Reference Video',
      storagePath: 'generation_inputs/user-1/gen-1/01-reference_video.mp4',
      sourceGenerationId: null,
      url: 'https://signed.example.com/kept.mp4',
      handle: '@reference_video_3',
    });
    // Nothing a prompt could not mention passes for a handle.
    expect(toRemixAssetDescriptor({ ...clip, metadata: { handle: 'reference video' } })).not.toHaveProperty('handle');
    expect(toRemixAssetDescriptor({ ...clip, metadata: {} })).not.toHaveProperty('handle');
    // A track goes by its handle too.
    expect(toRemixAssetDescriptor({ ...clip, mediaType: 'audio', metadata: { handle: '@song' } })).toHaveProperty('handle', '@song');
    // A picture's handle goes with its element or its subject.
    expect(toRemixAssetDescriptor({ ...clip, mediaType: 'image', metadata: { handle: '@lead' } })).not.toHaveProperty('handle');
  });

  it('keeps the handle a clip or a track went by, and nothing no prompt could mention', async () => {
    const { collectReferenceMediaCandidates } = await import('@/lib/generation-input-media');
    const kept = (mediaType: 'video' | 'audio', handle: string) => collectReferenceMediaCandidates({
      mediaType,
      sources: ['uploads/user-1/file'],
      resolvedUrls: ['https://signed.example.com/file'],
      descriptors: [{ kind: mediaType, label: 'File', storagePath: 'uploads/user-1/file', sourceGenerationId: null, durationSeconds: 4, handle }],
    })[0].metadata;

    expect(kept('video', '@dance')).toEqual({ durationSeconds: 4, handle: '@dance' });
    expect(kept('audio', '@song')).toEqual({ durationSeconds: 4, handle: '@song' });
    expect(kept('video', 'Dance clip')).toEqual({ durationSeconds: 4 });
  });

  it('reads the staged file from the reference itself when the caller described nothing', async () => {
    const { collectReferenceMediaCandidates } = await import('@/lib/generation-input-media');

    expect(collectReferenceMediaCandidates({
      mediaType: 'audio',
      sources: ['uploads/user-1/beat.mp3'],
      resolvedUrls: ['https://signed.example.com/beat.mp3'],
    })).toEqual([{
      mediaType: 'audio',
      role: 'reference_audio',
      label: 'Audio reference 1',
      sourceUrl: 'https://signed.example.com/beat.mp3',
      sourceStoragePath: 'uploads/user-1/beat.mp3',
      sourceGenerationId: null,
    }]);
  });

  it('leaves out a provider handle and a source a prepared asset already keeps', async () => {
    const { collectReferenceMediaCandidates, collectSeedanceAssetCandidates } = await import('@/lib/generation-input-media');
    const prepared = collectSeedanceAssetCandidates({
      assets: {
        videos: [{
          assetId: null,
          assetType: 'Video',
          status: 'idle',
          sourceUrl: 'https://media.example.com/storage/v1/object/sign/uploads/user-1/dance.mp4?token=read',
          error: null,
          lastCheckedAt: null,
        }],
      },
    });

    const candidates = collectReferenceMediaCandidates({
      mediaType: 'video',
      sources: [
        'asset-video-1',
        'https://media.example.com/storage/v1/object/sign/uploads/user-1/dance.mp4?token=other',
        'https://cdn.example.com/extra.mp4',
      ],
      resolvedUrls: [
        'asset-video-1',
        'https://media.example.com/storage/v1/object/sign/uploads/user-1/dance.mp4?token=provider',
        'https://cdn.example.com/extra.mp4',
      ],
      alreadyKept: prepared,
    });

    expect(candidates.map((candidate) => candidate.sourceUrl)).toEqual(['https://cdn.example.com/extra.mp4']);
  });
});

// Keeping a generation's inputs fails one item at a time. Comparing what its
// recipe used with what it kept is how a partly kept recipe gets noticed.
describe('uncaptured input media', () => {
  const item = (overrides: Partial<GenerationInputMediaItem>): GenerationInputMediaItem => ({
    id: 'item',
    generationId: 'gen-1',
    mediaType: 'image',
    role: 'reference_image',
    label: 'Reference',
    url: null,
    storagePath: null,
    sourceGenerationId: null,
    sortOrder: 0,
    metadata: {},
    ...overrides,
  });

  it('names each media type the recipe used more of than it kept', async () => {
    const { findUncapturedInputMediaTypes } = await import('@/lib/generation-input-media');
    const declared = [
      item({ storagePath: 'uploads/user-1/a.png' }),
      item({ sourceGenerationId: 'gen-0' }),
      item({ mediaType: 'video', role: 'reference_video', metadata: { sourceUrl: 'https://cdn.example/clip.mp4' } }),
    ];
    const kept = [item({ storagePath: 'generation_inputs/user-1/gen-1/00-reference_image.png' })];

    expect(findUncapturedInputMediaTypes(declared, kept)).toEqual([
      { mediaType: 'image', missing: 1 },
      { mediaType: 'video', missing: 1 },
    ]);
  });

  it('ignores inputs that could never have been kept, and roles two readers name differently', async () => {
    const { findUncapturedInputMediaTypes } = await import('@/lib/generation-input-media');
    // No stored copy, source generation or source URL: nothing to keep.
    expect(findUncapturedInputMediaTypes([item({})], [])).toEqual([]);
    // The legacy reader names a catalog motion input character_image; a row
    // kept before motion roles existed calls it reference_image.
    expect(findUncapturedInputMediaTypes(
      [item({ role: 'character_image', storagePath: 'uploads/user-1/hero.png' })],
      [item({ role: 'reference_image', storagePath: 'generation_inputs/user-1/gen-1/00-reference_image.png' })],
    )).toEqual([]);
  });
});

// A Kling O3 run takes named subjects: two to four pictures of one person or
// product under one @handle. A run kept nothing of them, so a remix of it had
// no subject to restore (2026-10-03).
describe('the pictures of a Kling O3 named subject', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const picture = (overrides: Partial<GenerationInputMediaItem>): GenerationInputMediaItem => ({
    id: 'row',
    generationId: 'gen-1',
    mediaType: 'image',
    role: 'subject_image',
    label: 'Hero creator',
    url: 'https://signed.example.com/kept.png',
    storagePath: 'generation_inputs/user-1/gen-1/00-subject_image.png',
    sourceGenerationId: null,
    sortOrder: 0,
    metadata: { handle: '@lead', displayName: 'Hero creator', provider: 'kling', subjectIndex: 0, imageIndex: 0 },
    ...overrides,
  });

  it('keeps each picture with the handle, the name and the place of its subject', async () => {
    const { collectSubjectImageCandidates } = await import('@/lib/generation-input-media');

    expect(collectSubjectImageCandidates({
      subjects: [
        {
          handle: '@lead',
          displayName: 'Hero creator',
          images: [
            { url: 'uploads/user-1/hero-front.png', storagePath: 'uploads/user-1/hero-front.png' },
            { url: 'uploads/user-1/hero-side.png', storagePath: 'uploads/user-1/hero-side.png' },
          ],
          imageUrls: ['https://signed.example.com/hero-front.png', 'https://signed.example.com/hero-side.png'],
        },
        {
          handle: '@bottle',
          displayName: 'Serum bottle',
          images: [{ url: 'uploads/user-1/bottle-front.png', storagePath: 'uploads/user-1/bottle-front.png' }],
          imageUrls: ['https://signed.example.com/bottle-front.png'],
        },
      ],
    })).toEqual([
      {
        mediaType: 'image',
        role: 'subject_image',
        label: 'Hero creator',
        sourceUrl: 'https://signed.example.com/hero-front.png',
        sourceStoragePath: 'uploads/user-1/hero-front.png',
        sourceGenerationId: null,
        metadata: { handle: '@lead', displayName: 'Hero creator', provider: 'kling', subjectIndex: 0, imageIndex: 0 },
      },
      {
        mediaType: 'image',
        role: 'subject_image',
        label: 'Hero creator',
        sourceUrl: 'https://signed.example.com/hero-side.png',
        sourceStoragePath: 'uploads/user-1/hero-side.png',
        sourceGenerationId: null,
        metadata: { handle: '@lead', displayName: 'Hero creator', provider: 'kling', subjectIndex: 0, imageIndex: 1 },
      },
      {
        mediaType: 'image',
        role: 'subject_image',
        label: 'Serum bottle',
        sourceUrl: 'https://signed.example.com/bottle-front.png',
        sourceStoragePath: 'uploads/user-1/bottle-front.png',
        sourceGenerationId: null,
        metadata: { handle: '@bottle', displayName: 'Serum bottle', provider: 'kling', subjectIndex: 1, imageIndex: 0 },
      },
    ]);
  });

  it('reads the staged file from the picture itself when the caller gave no path for it', async () => {
    const { collectSubjectImageCandidates } = await import('@/lib/generation-input-media');

    const [candidate] = collectSubjectImageCandidates({
      subjects: [{
        handle: '@lead',
        displayName: 'Hero creator',
        images: [{ url: 'uploads/user-1/hero-front.png' }],
        imageUrls: ['https://signed.example.com/hero-front.png'],
      }],
    });

    expect(candidate.sourceStoragePath).toBe('uploads/user-1/hero-front.png');
  });

  // A remixed picture is sent by the path of the creator's kept file, and the
  // provider is given the caller's own copy of it. The new run keeps that copy.
  it('keeps a remixed picture from the copy made for the caller, with its subject', async () => {
    const { collectSubjectImageCandidates, persistGenerationInputMedia } = await import('@/lib/generation-input-media');
    const download = vi.fn(async () => ({ data: new Blob(['imported-copy'], { type: 'image/png' }), error: null }));
    const upload = vi.fn(async () => ({ error: null }));
    const insert = vi.fn(async () => ({ error: null }));
    const supabase = {
      storage: {
        from: vi.fn((bucket: string) => {
          expect(bucket).toBe('generation_inputs');
          return { download, upload };
        }),
      },
      from: vi.fn(() => ({ insert })),
    };

    await persistGenerationInputMedia({
      supabase: supabase as never,
      generationId: 'gen-1',
      userId: 'user-1',
      candidates: collectSubjectImageCandidates({
        subjects: [{
          handle: '@lead',
          displayName: 'Hero creator',
          images: [{
            url: 'generation_inputs/creator-1/gen-9/00-subject_image.png',
            storagePath: 'generation_inputs/creator-1/gen-9/00-subject_image.png',
          }],
          imageUrls: [
            'https://project.supabase.co/storage/v1/object/sign/generation_inputs/user-1/remix-imports/gen-9/00-subject_image.png?token=copy',
          ],
        }],
      }),
    });

    expect(download).toHaveBeenCalledWith('user-1/remix-imports/gen-9/00-subject_image.png');
    expect(upload).toHaveBeenCalledWith(
      'user-1/gen-1/00-subject_image.png',
      expect.any(Blob),
      expect.objectContaining({ contentType: 'image/png' })
    );
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({
      role: 'subject_image',
      label: 'Hero creator',
      storage_path: 'generation_inputs/user-1/gen-1/00-subject_image.png',
      metadata: expect.objectContaining({ handle: '@lead', displayName: 'Hero creator', subjectIndex: 0, imageIndex: 0 }),
    }));
  });

  // What the run's settings say it used. Read without it, a run that kept two
  // of a subject's three pictures looked complete, and the input repair had
  // nothing to rebuild a subject from.
  it('declares each picture a run’s settings record, without signing anything', async () => {
    const { buildLegacyGenerationInputMedia } = await import('@/lib/generation-input-media');
    const storageFrom = vi.fn();

    const result = await buildLegacyGenerationInputMedia({
      supabase: { storage: { from: storageFrom }, from: vi.fn() } as never,
      generationId: 'gen-1',
      ownerUserId: 'user-1',
      category: 'video',
      workflowSettings: {
        model: 'kling-o3',
        klingSubjects: [
          {
            handle: '@lead',
            displayName: 'Hero creator',
            images: [{ storagePath: 'uploads/user-1/hero-front.png' }, { storagePath: 'uploads/user-1/hero-side.png' }],
          },
          { handle: '@bottle', displayName: 'Serum bottle', images: [{ storagePath: 'uploads/user-1/bottle-front.png' }] },
          // Not a handle a prompt could mention: nothing is made of it.
          { handle: 'Hero', displayName: 'Broken', images: [{ storagePath: 'uploads/user-1/broken.png' }] },
        ],
      },
      urlMode: 'none',
    });

    expect(result.map((item) => [item.mediaType, item.role, item.label, item.storagePath, item.url])).toEqual([
      ['image', 'subject_image', 'Hero creator', 'uploads/user-1/hero-front.png', null],
      ['image', 'subject_image', 'Hero creator', 'uploads/user-1/hero-side.png', null],
      ['image', 'subject_image', 'Serum bottle', 'uploads/user-1/bottle-front.png', null],
    ]);
    expect(result.map((item) => item.metadata)).toEqual([
      { legacy: true, handle: '@lead', displayName: 'Hero creator', provider: 'kling', subjectIndex: 0, imageIndex: 0 },
      { legacy: true, handle: '@lead', displayName: 'Hero creator', provider: 'kling', subjectIndex: 0, imageIndex: 1 },
      { legacy: true, handle: '@bottle', displayName: 'Serum bottle', provider: 'kling', subjectIndex: 1, imageIndex: 0 },
    ]);
    expect(storageFrom).not.toHaveBeenCalled();
  });

  it('signs a declared picture from the owner’s staged file, and no one else’s', async () => {
    const { buildLegacyGenerationInputMedia } = await import('@/lib/generation-input-media');
    const createSignedUrl = vi.fn(async (filePath: string) => ({
      data: { signedUrl: `https://signed.example.com/${filePath}` },
      error: null,
    }));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const result = await buildLegacyGenerationInputMedia({
      supabase: { storage: { from: vi.fn(() => ({ createSignedUrl })) }, from: vi.fn() } as never,
      generationId: 'gen-1',
      ownerUserId: 'user-1',
      category: 'video',
      workflowSettings: {
        klingSubjects: [{
          handle: '@lead',
          displayName: 'Hero creator',
          images: [
            { storagePath: 'uploads/user-1/hero-front.png' },
            // A remix records the path of the creator's kept file, which is not this owner's.
            { storagePath: 'generation_inputs/user-2/gen-9/01-subject_image.png' },
          ],
        }],
      },
    });

    expect(result.map((item) => item.url)).toEqual(['https://signed.example.com/user-1/hero-front.png', null]);
    expect(createSignedUrl).toHaveBeenCalledTimes(1);
  });

  it('counts a subject picture the run did not keep as an image it used and lost', async () => {
    const { buildLegacyGenerationInputMedia, findUncapturedInputMediaTypes } = await import('@/lib/generation-input-media');
    const declared = await buildLegacyGenerationInputMedia({
      supabase: { storage: { from: vi.fn() }, from: vi.fn() } as never,
      generationId: 'gen-1',
      ownerUserId: 'user-1',
      category: 'video',
      workflowSettings: {
        klingSubjects: [{
          handle: '@lead',
          displayName: 'Hero creator',
          images: ['front', 'side', 'back'].map((view) => ({ storagePath: `uploads/user-1/hero-${view}.png` })),
        }],
      },
      urlMode: 'none',
    });

    expect(findUncapturedInputMediaTypes(declared, [picture({}), picture({ id: 'row-2', sortOrder: 1 })])).toEqual([
      { mediaType: 'image', missing: 1 },
    ]);
    expect(findUncapturedInputMediaTypes(declared, [picture({}), picture({}), picture({})])).toEqual([]);
  });

  it('takes the subjects and the files’ handles out of the settings anyone but the owner is given', async () => {
    const { sanitizeWorkflowSettingsForRemix } = await import('@/lib/generation-input-media');
    const settings = {
      model: 'kling-o3',
      duration: 5,
      klingSubjects: [{ handle: '@lead', displayName: 'Hero creator', images: [{ storagePath: 'uploads/user-1/hero-front.png' }] }],
      // Made from the names of the creator's own files.
      referenceVideoHandles: ['@anna_wedding'],
      referenceAudioHandles: ['@voice_note'],
    };

    expect(sanitizeWorkflowSettingsForRemix(settings, 'without-inputs')).toEqual({ model: 'kling-o3', duration: 5 });
    expect(sanitizeWorkflowSettingsForRemix(settings, 'owner')).toEqual(settings);
  });

  it('puts the kept pictures back together as subjects, in the order the run used them', async () => {
    const { toRemixSubjects } = await import('@/lib/generation-input-media');
    const bottle = { handle: '@bottle', displayName: 'Serum bottle', provider: 'kling', subjectIndex: 1 };

    expect(toRemixSubjects([
      picture({ id: 'row-0', sortOrder: 0 }),
      picture({ id: 'row-1', sortOrder: 1, storagePath: 'generation_inputs/user-1/gen-1/01-subject_image.png', url: null }),
      picture({ id: 'row-2', sortOrder: 2, label: 'Serum bottle', storagePath: 'generation_inputs/user-1/gen-1/02-subject_image.png', metadata: { ...bottle, imageIndex: 0 } }),
      // A plain reference image of the same run is not a subject's picture.
      picture({ id: 'row-3', sortOrder: 3, role: 'reference_image', label: 'Backdrop', metadata: { handle: '@backdrop', displayName: 'Backdrop' } }),
      // A row with no handle a prompt could mention belongs to no subject.
      picture({ id: 'row-4', sortOrder: 4, metadata: { displayName: 'Nameless' } }),
    ])).toEqual([
      {
        handle: '@lead',
        displayName: 'Hero creator',
        images: [
          { kind: 'image', label: 'Hero creator', storagePath: 'generation_inputs/user-1/gen-1/00-subject_image.png', sourceGenerationId: null, url: 'https://signed.example.com/kept.png' },
          { kind: 'image', label: 'Hero creator', storagePath: 'generation_inputs/user-1/gen-1/01-subject_image.png', sourceGenerationId: null, url: null },
        ],
      },
      {
        handle: '@bottle',
        displayName: 'Serum bottle',
        images: [
          { kind: 'image', label: 'Serum bottle', storagePath: 'generation_inputs/user-1/gen-1/02-subject_image.png', sourceGenerationId: null, url: 'https://signed.example.com/kept.png' },
        ],
      },
    ]);
  });
});

// A catalog picture run records each input as a slot with the path it was
// staged under, and settling two pictures records where each was kept: all in
// the creator's folders.
describe('the settings a remix is given', () => {
  const storedSettings = () => ({
    model: 'nano-banana-2',
    aspectRatio: '3:4',
    settings: { aspectRatio: '3:4' },
    inputs: [{ slot: 'imageReferences', kind: 'image', storagePath: 'uploads/user-1/1730000000000-passport-scan.jpg' }],
    outputs: [
      { index: 0, storagePath: 'generated_images/user-1/generated_task-1_0.png' },
      { index: 1, storagePath: 'generated_images/user-1/generated_task-1_1.png' },
    ],
    primaryOutputIndex: 0,
  });

  // 2026-11-03 re-review: an asset a buyer prepared from a recipe's copy (imported first, so it is
  // theirs) is prepared from a recipe file, which is never handed on. A run records each asset under
  // the link its caller sent (`preparedSeedanceAssets` in the unified start): for a recipe file the
  // copy's own link, which names no import (2026-11-04 re-review), so only an import's was caught.
  // Either one keeps its asset from every remix, even where an input the remix is handed recorded it;
  // a creator's own copy is their own file.
  it('hands no remix an asset whose recorded source is a recipe file, by the copy’s link or an import', async () => {
    const { preparedSeedanceAssetIdsFor } = await import('@/lib/generation-input-media');
    const signed = (path: string) => `https://project.supabase.co/storage/v1/object/sign/${path}?token=read`;
    const asset = (assetId: string, sourcePath: string) => ({ assetId, assetType: 'Image', status: 'active', sourceUrl: signed(sourcePath), error: null, lastCheckedAt: null });
    const images = [
      // As the run records it: the copy's link the buyer's client sent beside the asset's id.
      asset('asset-copy', 'post_resource_files/seller-9/generation-references/gen-0/00-reference-image-row.png'),
      asset('asset-import', 'generation_inputs/user-1/recipe-imports/seller-9/gen-0/00-reference-image-row.png'),
      // An import in the first round's layout, which named no seller.
      asset('asset-old-import', 'generation_inputs/user-1/recipe-imports/gen-0/00-reference-image-row.png'),
      asset('asset-own-copy', 'post_resource_files/user-1/generation-references/gen-1/00-reference-image-row.png'),
    ];
    // Each input handed on, and each recording its asset: the worst case, one a hold-back missed.
    const rows = images.map((entry, index): GenerationInputMediaItem => ({
      id: `row-${index}`, generationId: 'gen-1', mediaType: 'image', role: 'reference_image', label: `row-${index}`, url: null,
      storagePath: `generation_inputs/user-1/gen-1/0${index}.png`, sourceGenerationId: null, sortOrder: index,
      metadata: { seedanceAsset: entry },
    }));

    const prepared = preparedSeedanceAssetIdsFor({ images }, rows, new Set(rows.map((row) => row.id)), new Set(['user-1']));

    expect(prepared?.images.map((entry) => entry?.assetId ?? null)).toEqual([null, null, null, 'asset-own-copy']);
    expect(JSON.stringify(prepared)).not.toMatch(/asset-copy|asset-import|asset-old-import|seller-9|recipe-imports/);
  });

  // 2026-11-03 re-review: the assets were paired with the inputs by place, so one input kept without
  // an asset (a file sent as itself) moved every asset after it onto the wrong input, a held-back recipe
  // file's among them. Each asset now goes with the input it was prepared from.
  it('pairs each prepared asset with the input it was prepared from, not with a place', async () => {
    const { preparedSeedanceAssetIdsFor } = await import('@/lib/generation-input-media');
    const signed = (path: string) => `https://project.supabase.co/storage/v1/object/sign/${path}?token=read`;
    const asset = (assetId: string, sourcePath: string) => ({ assetId, assetType: 'Image', status: 'active', sourceUrl: signed(sourcePath), error: null, lastCheckedAt: null });
    const row = (id: string, sortOrder: number, metadata: Record<string, unknown>): GenerationInputMediaItem => ({
      id, generationId: 'gen-1', mediaType: 'image', role: 'reference_image', label: id, url: null,
      storagePath: `generation_inputs/user-1/gen-1/0${sortOrder}.png`, sourceGenerationId: null, sortOrder, metadata,
    });
    const rows = [
      row('row-a', 0, { sourceStoragePath: 'uploads/user-1/a.png' }),
      // Sent as itself, with no asset, and held back from the remix: a recipe file.
      row('row-bought', 1, { sourceKind: 'recipe-file', sourceStoragePath: 'post_resource_files/seller-9/generation-references/gen-0/00-reference-image-row.png' }),
      row('row-c', 2, { sourceUrl: signed('uploads/user-1/c.png') }),
    ];
    const settings = { images: [asset('asset-a', 'uploads/user-1/a.png'), asset('asset-c', 'uploads/user-1/c.png')] };
    const CREATOR = new Set(['user-1']);

    const prepared = preparedSeedanceAssetIdsFor(settings, rows, new Set(['row-a', 'row-c']), CREATOR);

    expect(prepared?.images.map((entry) => entry?.assetId ?? null)).toEqual(['asset-a', 'asset-c']);
    // An input none of the assets was prepared from gets none, rather than its neighbour's.
    expect(preparedSeedanceAssetIdsFor({ images: [asset('asset-c', 'uploads/user-1/c.png')] }, rows, new Set(['row-a', 'row-c']), CREATOR)?.images.map((entry) => entry?.assetId ?? null))
      .toEqual([null, 'asset-c']);
    expect(preparedSeedanceAssetIdsFor({ images: [asset('asset-x', 'uploads/user-1/x.png')] }, rows, new Set(['row-a', 'row-c']), CREATOR)).toBeNull();
  });

  it('holds the input slots for the owner only, and never where the pictures were kept', async () => {
    const { sanitizeWorkflowSettingsForRemix } = await import('@/lib/generation-input-media');
    const restored = { model: 'nano-banana-2', aspectRatio: '3:4', settings: { aspectRatio: '3:4' } };

    expect(sanitizeWorkflowSettingsForRemix(storedSettings(), 'without-inputs')).toEqual(restored);
    expect(sanitizeWorkflowSettingsForRemix(storedSettings(), 'owner')).toEqual({ ...restored, inputs: storedSettings().inputs });
  });

  // A Seedance 2 run keeps what it prepared from each reference, in the order
  // of its references, with the link each was prepared from: the creator's
  // upload. The prepared asset is what a run sends for a real person, and a
  // remixer cannot prepare one from the creator's copy (owner, 2026-10-29).
  const seedanceSettings = () => ({
    model: 'seedance-2',
    seedanceAssets: {
      images: [
        {
          assetId: 'asset-face',
          assetType: 'Image',
          status: 'active',
          sourceUrl: 'https://project.supabase.co/storage/v1/object/sign/uploads/user-1/1730000000000-passport-scan.jpg?token=read',
          error: null,
          lastCheckedAt: '2026-10-29T10:00:00.000Z',
        },
        'not an asset',
      ],
      videos: [{
        assetId: null,
        assetType: 'Video',
        status: 'failed',
        sourceUrl: 'uploads/user-1/1730000000001-holiday.mp4',
        error: 'Could not read uploads/user-1/1730000000001-holiday.mp4',
        lastCheckedAt: null,
      }],
    },
  });

  // A remix the inputs are handed to is given, beside them, the assets prepared from the inputs it is
  // handed (`preparedSeedanceAssetIdsFor`), never in the settings: an asset id runs the file it was
  // prepared from, so one no input it is handed was prepared from would run a file it is not given.
  it('hands a remix given the inputs what was prepared from them, without the links it was prepared from', async () => {
    const { preparedSeedanceAssetIdsFor, sanitizeWorkflowSettingsForRemix } = await import('@/lib/generation-input-media');
    const [face] = seedanceSettings().seedanceAssets.images as Array<{ sourceUrl: string }>;
    const [holiday] = seedanceSettings().seedanceAssets.videos;
    // Kept as a start keeps them (`persistGenerationInputMedia`): each with the link it was read from.
    const kept = (id: string, mediaType: 'image' | 'video', role: string, sortOrder: number, metadata: Record<string, unknown>): GenerationInputMediaItem => ({
      id, generationId: 'gen-1', mediaType, role, label: id, url: null,
      storagePath: `generation_inputs/user-1/gen-1/0${sortOrder}-${role}`, sourceGenerationId: null, sortOrder, metadata,
    });
    const rows = [
      kept('row-face', 'image', 'reference_image', 0, { sourceUrl: face.sourceUrl }),
      kept('row-holiday', 'video', 'reference_video', 1, { seedanceAsset: holiday, sourceUrl: holiday.sourceUrl }),
    ];

    const handed = preparedSeedanceAssetIdsFor(seedanceSettings().seedanceAssets, rows, new Set(['row-face', 'row-holiday']), new Set(['user-1']));

    expect(handed).toEqual({
      images: [{ assetId: 'asset-face', assetType: 'Image', status: 'active', sourceUrl: null, error: null, lastCheckedAt: null }],
      videos: [{ assetId: null, assetType: 'Video', status: 'failed', sourceUrl: null, error: null, lastCheckedAt: null }],
      audios: [],
    });
    expect(JSON.stringify(handed)).not.toMatch(/uploads\/user-1|passport-scan|holiday/);
    // The settings hand no asset to anyone but the owner.
    expect(sanitizeWorkflowSettingsForRemix(seedanceSettings(), 'without-inputs')).toEqual({ model: 'seedance-2' });
    expect(sanitizeWorkflowSettingsForRemix(seedanceSettings(), 'owner')).toEqual(seedanceSettings());
  });

  it('leaves the stored settings as they were', async () => {
    const { sanitizeWorkflowSettingsForRemix } = await import('@/lib/generation-input-media');
    const stored = { ...storedSettings(), ...seedanceSettings() };

    for (const reader of ['without-inputs', 'owner'] as const) {
      sanitizeWorkflowSettingsForRemix(stored, reader);
    }

    expect(stored).toEqual({ ...storedSettings(), ...seedanceSettings() });
  });
});

// A read of what a run kept can fail (a timeout, a busy database). Read as
// "nothing kept", it sent a remix to the uploads the run's settings name.
describe('a failed read of the kept inputs', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('answers as if nothing was kept, or rethrows when asked to', async () => {
    const { loadGenerationInputMediaMap } = await import('@/lib/generation-input-media');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failure = { message: 'canceling statement due to statement timeout' };
    const supabase = {
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          in: vi.fn(() => ({
            order: vi.fn(async () => ({ data: null, error: failure })),
          })),
        })),
      })),
      storage: { from: vi.fn() },
    };
    const read = (throwOnError?: boolean) => loadGenerationInputMediaMap({
      supabase: supabase as never,
      generationIds: ['gen-1'],
      urlMode: 'signed',
      ...(throwOnError === undefined ? {} : { throwOnError }),
    });

    await expect(read()).resolves.toEqual(new Map());
    await expect(read(true)).rejects.toBe(failure);
  });
});
