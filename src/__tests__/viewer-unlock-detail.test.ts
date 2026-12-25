import { beforeEach, describe, expect, it, vi } from 'vitest';
import { recipeCopiesWithheldOver } from './fixtures/recipe-copies-withheld';

const { getLiveDetail, loadMediaItems } = vi.hoisted(() => ({
  getLiveDetail: vi.fn(),
  loadMediaItems: vi.fn(),
}));

vi.mock('@/lib/post-resource-bundles-server', () => ({
  getPostResourceBundleDetailByPostId: getLiveDetail,
}));

vi.mock('@/lib/post-media', () => ({
  loadPostMediaItemsMap: loadMediaItems,
}));

import { getViewerUnlockDetail, getViewerUnlockRemoval } from '@/lib/viewer-unlock-detail';
import { createViewerUnlockFileUrl } from '@/lib/viewer-unlock-file-url-service';

const UNLOCK_ID = '11111111-1111-4111-8111-111111111111';

const revision = {
  id: 'revision-1',
  revision_number: 2,
  title: 'Purchased recipe',
  summary: 'Purchased summary',
  preview_text: 'Purchased preview',
  access_mode: 'paid',
  price_usd_cents: 500,
  prompt_text: 'Purchased prompt',
  notes_markdown: null,
  workflow_share_url: null,
  workflow_snapshot: null,
  attachments: [],
  allow_remix: false,
  resource_sections: [],
  resource_items: [],
  created_at: '2026-07-01T00:00:00.000Z',
};

const purchasedProofMedia = [
  {
    purchase_id: 'purchase-1',
    source_media_id: 'media-1',
    media_key: 'proof-one',
    storage_path: 'creator/post/one.jpg',
    external_url: null,
    preview_storage_path: 'creator/post/one-preview.jpg',
    preview_thumbhash: 'thumb-one',
    media_kind: 'image',
    content_type: 'image/jpeg',
    original_name: 'one.jpg',
    width: 800,
    height: 1000,
    duration_seconds: null,
    sort_order: 0,
  },
  {
    purchase_id: 'purchase-1',
    source_media_id: 'media-2',
    media_key: 'proof-two',
    storage_path: 'creator/post/two.mp4',
    external_url: null,
    preview_storage_path: 'creator/post/two-preview.jpg',
    preview_thumbhash: 'thumb-two',
    media_kind: 'video',
    content_type: 'video/mp4',
    original_name: 'two.mp4',
    width: 1080,
    height: 1920,
    duration_seconds: 12,
    sort_order: 1,
  },
];

function adminClient(
  projection: Record<string, unknown>,
  /** An error is a read of them that failed. */
  proofRows: Record<string, unknown>[] | Error = purchasedProofMedia,
  revisionRow: Record<string, unknown> = revision,
  {
    nsfwPostIds = [] as string[],
    payment = null as Record<string, unknown> | null,
    blocked = false,
    blockError = null as Error | null,
    archivedCreations = [] as string[],
    /** Whether the unlock's post is a project; an error is a read that failed. */
    isProject = false as boolean | Error,
  } = {},
) {
  const createSignedUrl = vi.fn(async (path: string) => ({
    data: { signedUrl: `https://signed.example.test/${path}` },
    error: null,
  }));
  // Reads that are awaited as lists: the NSFW flag, the payment and blocks.
  const listFor = (table: string, inFilter: unknown[], equal: Record<string, unknown>) => {
    if (table === 'posts' && 'is_project' in equal) {
      if (isProject instanceof Error) return { data: null, error: isProject };
      return { data: isProject && projection.post_visibility === equal.visibility ? [{ id: projection.post_id }] : [], error: null };
    }
    if (table === 'posts') {
      return { data: (inFilter as string[]).map((id) => ({ id, is_nsfw: nsfwPostIds.includes(id) })), error: null };
    }
    if (table === 'post_resource_bundle_purchases') return { data: payment ? [payment] : [], error: null };
    if (table === 'generations') {
      return {
        data: (inFilter as string[]).map((id) => ({
          id,
          archived_at: archivedCreations.includes(id) ? '2026-11-04T00:00:00.000Z' : null,
          moderation_removed_at: null,
        })),
        error: null,
      };
    }
    if (table === 'user_blocks') {
      if (blockError) return { data: null, error: blockError };
      return { data: blocked ? [{ blocked_user_id: 'creator-1', blocker_user_id: 'creator-1' }] : [], error: null };
    }
    return { data: [], error: null };
  };
  return {
    rpc: vi.fn(async (name: string, args?: { p_paths?: string[] }) => {
      if (name === 'check_backend_rate_limit') {
        return { data: { allowed: true, limit: 120, remaining: 119, retryAfterSeconds: 0 }, error: null };
      }
      // Which of the bought version's copies are withheld now (`loadWithheldCopies`).
      if (name === 'recipe_copies_withheld') {
        const creations = archivedCreations.map((id) => ({ id, archived_at: '2026-11-04T00:00:00.000Z' }));
        return { data: recipeCopiesWithheldOver(creations)(args?.p_paths ?? []), error: null };
      }
      return { data: [projection], error: null };
    }),
    from: vi.fn((table: string) => {
      let inFilter: unknown[] = [];
      const equal: Record<string, unknown> = {};
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          equal[column] = value;
          return query;
        },
        in: (_column: string, values: unknown[]) => {
          inFilter = values;
          return query;
        },
        maybeSingle: async () => {
          if (table === 'post_resource_bundle_revisions') return { data: revisionRow, error: null };
          if (table === 'post_resource_bundle_revision_supplements') return { data: null, error: null };
          return { data: null, error: null };
        },
        order: async () => table === 'post_resource_purchase_media'
          ? proofRows instanceof Error ? { data: null, error: proofRows } : { data: proofRows, error: null }
          : { data: [], error: null },
        then: (
          onFulfilled: (value: { data: unknown; error: unknown }) => unknown,
          onRejected?: (reason: unknown) => unknown,
        ) => Promise.resolve(listFor(table, inFilter, equal)).then(onFulfilled, onRejected),
      };
      return query;
    }),
    storage: {
      from: vi.fn(() => ({
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn.example.test/${path}` } }),
        createSignedUrl,
      })),
    },
    createSignedUrl,
  };
}

/** The bundle loader's answer for a buyer whose post is still live. */
function liveDetail(overrides: Record<string, unknown> = {}) {
  return {
    title: 'Latest recipe',
    summary: 'Latest summary',
    previewText: 'Latest preview',
    accessMode: 'paid',
    priceUsdCents: 900,
    salesCount: 7,
    resources: {
      promptText: 'Latest prompt',
      notesMarkdown: null,
      workflowShareUrl: null,
      workflowSnapshot: null,
      allowRemix: false,
      attachments: [],
      sections: [],
      items: [{
        id: 'guide',
        type: 'file',
        title: 'Latest guide',
        storagePath: 'creator-1/resources/latest-guide.pdf',
        contentType: 'application/pdf',
        sortOrder: 0,
      }],
    },
    seller: { id: 'creator-1', name: 'Creator' },
    retiredAt: null,
    tombstoned: false,
    post: {
      id: 'post-1',
      visibility: 'public',
      archivedAt: null,
      tombstoned: false,
      mediaUrl: '/api/media?bucket=post_media&path=private-posts%2Fpost-1%2Foriginal.png',
      mediaPreviewUrl: null,
      mediaKind: 'image',
    },
    ...overrides,
  };
}

const liveProjection = (overrides: Record<string, unknown> = {}) => projection({
  bundle_id: 'bundle-1',
  post_id: 'post-1',
  bundle_retired: false,
  post_tombstoned: false,
  post_visibility: 'public',
  current_revision_id: 'revision-1',
  current_revision_number: 2,
  ...overrides,
});

function projection(overrides: Record<string, unknown> = {}) {
  return {
    purchase_id: 'purchase-1',
    bundle_id: null,
    post_id: null,
    revision_id: 'revision-1',
    purchased_at: '2026-07-02T00:00:00.000Z',
    purchase_price_usd_cents: 500,
    seller_display_name: 'Creator',
    captured_post_title: 'Original post',
    bundle_retired: true,
    post_tombstoned: true,
    post_visibility: null,
    post_review_status: null,
    current_revision_id: null,
    purchased_revision_number: 2,
    current_revision_number: null,
    ...overrides,
  };
}

describe('viewer unlock proof media', () => {
  beforeEach(() => {
    getLiveDetail.mockReset();
    loadMediaItems.mockReset();
    getLiveDetail.mockResolvedValue(null);
    loadMediaItems.mockResolvedValue(new Map());
  });

  it('retains stable scoped-output identity for a detached purchase', async () => {
    const result = await getViewerUnlockDetail({
      adminSupabase: adminClient(projection()) as never,
      unlockId: UNLOCK_ID,
      viewerUserId: 'buyer-1',
    });

    expect(result?.detached).toBe(true);
    expect(result?.salesCount).toBeNull();
    expect(result?.mediaItems.map((item) => [item.mediaKey, item.sortOrder, item.mediaKind])).toEqual([
      ['proof-one', 0, 'image'],
      ['proof-two', 1, 'video'],
    ]);
    expect(result?.purchasedRevision.mediaItems).toEqual(result?.mediaItems);
    // Account deletion removes creator-owned showcase objects. The stable
    // identity remains usable with numbered placeholders instead of broken URLs.
    expect(result?.mediaItems.every((item) => item.url === '')).toBe(true);
  });

  it('uses the full live media array for a retained tombstoned post', async () => {
    const liveMedia = [
      { id: 'current-1', mediaKey: 'proof-one', url: 'https://cdn.example.test/current.jpg', mediaKind: 'image', contentType: 'image/jpeg', originalName: 'current.jpg', width: 800, height: 1000, durationSeconds: null, sortOrder: 0 },
      { id: 'current-2', mediaKey: 'proof-two', url: 'https://cdn.example.test/current.mp4', mediaKind: 'video', contentType: 'video/mp4', originalName: 'current.mp4', width: 1080, height: 1920, durationSeconds: 12, sortOrder: 1 },
    ];
    getLiveDetail.mockResolvedValue({
      title: 'Latest recipe',
      summary: 'Latest summary',
      previewText: 'Latest preview',
      accessMode: 'paid',
      priceUsdCents: 900,
      salesCount: 7,
      resources: { ...revision, promptText: 'Latest prompt', attachments: [], items: [], sections: [] },
      seller: { name: 'Creator' },
      retiredAt: null,
      tombstoned: true,
      post: { id: 'post-1' },
    });
    loadMediaItems.mockResolvedValue(new Map([['post-1', liveMedia]]));

    const result = await getViewerUnlockDetail({
      adminSupabase: adminClient(projection({ bundle_id: 'bundle-1', post_id: 'post-1' })) as never,
      unlockId: UNLOCK_ID,
      viewerUserId: 'buyer-1',
    });

    expect(result?.detached).toBe(false);
    expect(result?.tombstoned).toBe(true);
    expect(result?.salesCount).toBe(7);
    expect(result?.mediaItems).toEqual(liveMedia);
    expect(result?.purchasedRevision.mediaItems[0]).toMatchObject({
      mediaKey: 'proof-one',
      previewUrl: 'https://cdn.example.test/creator/post/one-preview.jpg',
    });
  });

  it('does not mix purchased proof media into a latest revision with an empty gallery', async () => {
    getLiveDetail.mockResolvedValue({
      title: 'Latest recipe',
      summary: 'Latest summary',
      previewText: 'Latest preview',
      accessMode: 'paid',
      priceUsdCents: 900,
      salesCount: 7,
      resources: { ...revision, promptText: 'Latest prompt', attachments: [], items: [], sections: [] },
      seller: { name: 'Creator' },
      retiredAt: null,
      tombstoned: false,
      post: { id: 'post-1' },
    });
    loadMediaItems.mockResolvedValue(new Map([['post-1', []]]));

    const result = await getViewerUnlockDetail({
      adminSupabase: adminClient(projection({ bundle_id: 'bundle-1', post_id: 'post-1' })) as never,
      unlockId: UNLOCK_ID,
      viewerUserId: 'buyer-1',
    });

    expect(result?.mediaItems).toEqual([]);
    expect(result?.purchasedRevision.mediaItems).toHaveLength(2);
  });

  it('reconstructs numbered scope targets for purchases detached before the snapshot migration', async () => {
    const result = await getViewerUnlockDetail({
      adminSupabase: adminClient(
        projection(),
        [],
        {
          ...revision,
          resource_sections: [{
            id: 'scoped-card',
            title: 'Scoped card',
            kind: 'asset_group',
            sortOrder: 0,
            scope: { kind: 'media', mediaKeys: ['proof-two', 'proof-one'] },
          }],
          resource_items: [{
            id: 'prompt-1',
            type: 'prompt',
            title: 'Prompt',
            textContent: 'Purchased prompt',
            sectionId: 'scoped-card',
            scope: { kind: 'media', mediaKeys: ['proof-two', 'proof-one'] },
            sortOrder: 0,
          }],
        },
      ) as never,
      unlockId: UNLOCK_ID,
      viewerUserId: 'buyer-1',
    });

    expect(result?.mediaItems.map((item) => item.mediaKey)).toEqual(['proof-two', 'proof-one']);
    expect(result?.mediaItems.every((item) => item.url === '')).toBe(true);
  });
});

describe('viewer unlock entitlement and state', () => {
  beforeEach(() => {
    getLiveDetail.mockReset();
    loadMediaItems.mockReset();
    getLiveDetail.mockResolvedValue(liveDetail());
    loadMediaItems.mockResolvedValue(new Map());
  });

  // Owner, 2026-11-04: the copies of a creation its creator archived or an operator removed are not
  // served to a buyer, from the version they bought either (the live read withholds them from the
  // recipe as it stands), so the library's file route signs none of them.
  it('withholds the bought version’s copies of a creation now off public view, and signs none', async () => {
    const CREATION = '22222222-2222-4222-8222-222222222222';
    const COPY = `creator-1/generation-references/${CREATION}/00-reference-image-row-1.png`;
    const boughtWithCopy = {
      ...revision,
      resource_items: [
        { id: 'guide', type: 'reference_image', title: 'Guide', storagePath: 'creator-1/resources/guide.png', contentType: 'image/png', sortOrder: 0 },
        { id: 'reference-row-1', type: 'reference_image', title: 'Reference', storagePath: COPY, contentType: 'image/png', sortOrder: 1 },
      ],
    };
    const readItems = async (archivedCreations: string[]) => {
      const admin = adminClient(liveProjection(), purchasedProofMedia, boughtWithCopy, { archivedCreations });
      const detail = await getViewerUnlockDetail({ adminSupabase: admin as never, unlockId: UNLOCK_ID, viewerUserId: 'buyer-1' });
      const signed = await createViewerUnlockFileUrl({
        adminSupabase: admin as never,
        body: { storagePath: COPY },
        countryCode: null,
        rateLimitKey: 'buyer-1',
        unlockId: UNLOCK_ID,
        viewerUserId: 'buyer-1',
      });
      return { paths: detail?.purchasedRevision.resources.items?.flatMap((item) => (item.storagePath ? [item.storagePath] : [])), signed };
    };

    const live = await readItems([]);
    expect(live.paths).toEqual(['creator-1/resources/guide.png', COPY]);
    expect(live.signed).toMatchObject({ ok: true });

    const archived = await readItems([CREATION]);
    expect(archived.paths).toEqual(['creator-1/resources/guide.png']);
    expect(archived.signed).toMatchObject({ ok: false, status: 404 });
  });

  /** A film's recipe as it was taken: a prompt for each shot, and one two of them share. */
  const TAKEN_PROJECT = {
    ...revision,
    prompt_text: null,
    resource_sections: [{ id: 'fight', title: 'The fight', kind: 'prompt', sortOrder: 0, scope: { kind: 'media', mediaKeys: ['proof-two'] } }],
    resource_items: [
      { id: 'one', type: 'prompt', title: 'Shot 1', textContent: 'the first prompt', sortOrder: 0, scope: { kind: 'media', mediaKeys: ['proof-one'] } },
      { id: 'two', type: 'prompt', title: 'Shot 2', textContent: 'the second prompt', sortOrder: 1, scope: { kind: 'media', mediaKeys: ['proof-two'] } },
      { id: 'both', type: 'prompt', title: 'Shots 1 and 2', textContent: 'the shared prompt', sortOrder: 2, scope: { kind: 'media', mediaKeys: ['proof-one', 'proof-two'] } },
      { id: 'cut', type: 'note', title: 'How it was cut', textContent: 'the notes', sortOrder: 3 },
    ],
  };

  // Max review of PR 1165, finding 4: a shot taken out of a project is on no post, so hiding every
  // post that shows its creation left its exact prompt and file with the people who took the recipe.
  it('leaves a creation an operator removed out of the version its holder took, with its prompt', async () => {
    const read = async (creation_removed_at: string | null) => {
      const rows = [purchasedProofMedia[0]!, { ...purchasedProofMedia[1]!, creation_removed_at }];
      const detail = await getViewerUnlockDetail({
        adminSupabase: adminClient(liveProjection(), rows, TAKEN_PROJECT) as never, unlockId: UNLOCK_ID, viewerUserId: 'buyer-1',
      });
      const { resources, mediaItems } = detail!.purchasedRevision;
      return {
        media: mediaItems.map((item) => item.mediaKey),
        items: resources.items?.map((item) => [item.id, item.scope?.kind === 'media' ? item.scope.mediaKeys : 'all']),
        sections: resources.sections?.length,
      };
    };
    expect(await read('2026-12-23T00:00:00.000Z')).toEqual({
      media: ['proof-one'],
      items: [['one', ['proof-one']], ['both', ['proof-one']], ['cut', 'all']],
      sections: 0,
    });
    // Restored, it is served again: nothing of the version was changed.
    expect(await read(null)).toEqual({
      media: ['proof-one', 'proof-two'],
      items: [['one', ['proof-one']], ['two', ['proof-two']], ['both', ['proof-one', 'proof-two']], ['cut', 'all']],
      sections: 1,
    });
  });

  // Second review, finding 6: the mark is on the rows that were not read, and the removed creation's
  // prompt was served with the rest.
  it('serves no shot’s prompt while nobody can say which creations were removed', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const read = (revisionRow: Record<string, unknown>) => getViewerUnlockDetail({
      adminSupabase: adminClient(liveProjection(), new Error('statement timeout'), revisionRow) as never, unlockId: UNLOCK_ID, viewerUserId: 'buyer-1',
    });
    await expect(read(TAKEN_PROJECT)).rejects.toThrow('statement timeout');
    // A recipe that is for no media in particular has nothing to hold back, and opens without them.
    await expect(read(revision)).resolves.toMatchObject({ purchasedRevision: { mediaItems: [], resources: { promptText: 'Purchased prompt' } } });
    consoleError.mockRestore();
  });

  it('draws no placeholder where every creation of the version was removed', async () => {
    const rows = purchasedProofMedia.map((row) => ({ ...row, creation_removed_at: '2026-12-23T00:00:00.000Z' }));
    getLiveDetail.mockResolvedValue(null);
    const detail = await getViewerUnlockDetail({
      adminSupabase: adminClient(liveProjection(), rows, TAKEN_PROJECT) as never, unlockId: UNLOCK_ID, viewerUserId: 'buyer-1',
    });
    expect(detail?.mediaItems).toEqual([]);
    expect(detail?.purchasedRevision.resources.items?.map((item) => item.id)).toEqual(['cut']);
  });

  // Finding 6: its creator is told "Only you", and nothing added there was checked.
  describe('of a project its creator has in private', () => {
    const inPrivate = (options: { isProject: boolean | Error }, overrides: Record<string, unknown> = {}) => {
      loadMediaItems.mockResolvedValue(new Map([['post-1', [{ id: 'new-shot', mediaKey: 'new-shot' }]]]));
      return getViewerUnlockDetail({
        adminSupabase: adminClient(
          liveProjection({ post_visibility: 'private', current_revision_number: 5, ...overrides }), purchasedProofMedia, TAKEN_PROJECT, options,
        ) as never,
        unlockId: UNLOCK_ID,
        viewerUserId: 'buyer-1',
      });
    };

    it.each([['is', true], ['may be', new Error('the read failed')]])('reads as its holder took it where it %s one', async (_name, isProject) => {
      const detail = await inPrivate({ isProject });
      expect(detail).toMatchObject({
        title: 'Purchased recipe', summary: 'Purchased summary', previewText: 'Purchased preview',
        currentResources: null, hasNewerRevision: false, detached: false,
        // Its media say nothing of shots, so the read does.
        isProject: true,
      });
      expect(detail?.mediaItems.map((item) => item.mediaKey)).toEqual(['proof-one', 'proof-two']);
    });

    it('reads as it stands once it is shown again, as every other post does in private too', async () => {
      const asItStands = { title: 'Latest recipe', hasNewerRevision: true, currentResources: expect.anything(), mediaItems: [{ id: 'new-shot' }] };
      expect(await inPrivate({ isProject: true }, { post_visibility: 'unlisted' })).toMatchObject(asItStands);
      // With every shot: its recipe names each of them.
      expect(loadMediaItems).toHaveBeenLastCalledWith(expect.anything(), ['post-1'], { wholeProjects: true });
      expect(await inPrivate({ isProject: false })).toMatchObject({ ...asItStands, isProject: false });
      loadMediaItems.mockResolvedValue(new Map([['post-1', [{ id: 'shot', mediaKey: 'shot', projectRole: 'shot' }]]]));
      expect(await getViewerUnlockDetail({
        adminSupabase: adminClient(liveProjection(), purchasedProofMedia, TAKEN_PROJECT) as never, unlockId: UNLOCK_ID, viewerUserId: 'buyer-1',
      })).toMatchObject({ isProject: true });
    });
  });

  // Second look at PR 1169, finding 6: with the post gone nothing said whose recipe it was, and its
  // holder was given up to fifty prompts written out in full.
  it('says a project’s recipe is one where the post can no longer say so', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const read = async (projected: Record<string, unknown>, revisionRow: Record<string, unknown>) => (await getViewerUnlockDetail({
      adminSupabase: adminClient(projected, purchasedProofMedia, revisionRow) as never, unlockId: UNLOCK_ID, viewerUserId: 'buyer-1',
    }))?.isProject;
    const together = {
      ...TAKEN_PROJECT,
      resource_items: TAKEN_PROJECT.resource_items.map((item, index) => (item.type === 'prompt' ? { ...item, title: `Exact prompt · Model ${index}` } : item)),
    };
    // The creator's account is gone, the live recipe came back empty, and its media could not be read.
    for (const projected of [projection(), liveProjection()]) {
      expect(await read(projected, TAKEN_PROJECT)).toBe(true);
      expect(await read(projected, together)).toBe(false);
      expect(await read(projected, revision)).toBe(false);
    }
    getLiveDetail.mockResolvedValue(liveDetail());
    loadMediaItems.mockRejectedValue(new Error('statement timeout'));
    expect(await read(liveProjection(), TAKEN_PROJECT)).toBe(true);
    // While the post can say, it does.
    loadMediaItems.mockReset().mockResolvedValue(new Map([['post-1', [{ id: 'a', mediaKey: 'a' }]]]));
    expect(await read(liveProjection(), TAKEN_PROJECT)).toBe(false);
    consoleError.mockRestore();
  });

  it('opens an NSFW purchase without a reveal: live bundle, current files signed, not detached, flagged', async () => {
    const admin = adminClient(liveProjection(), purchasedProofMedia, revision, { nsfwPostIds: ['post-1'] });

    const detail = await getViewerUnlockDetail({
      adminSupabase: admin as never,
      unlockId: UNLOCK_ID,
      viewerUserId: 'buyer-1',
    });

    // The buyer's own purchase skips the reveal gate; the loader's purchase
    // lookup is what lets them through (post-resource-bundles-server.test.ts).
    expect(getLiveDetail).toHaveBeenCalledWith('post-1', expect.objectContaining({
      viewerUserId: 'buyer-1',
      isNsfw: true,
      entitledPurchase: true,
    }));
    expect(detail).toMatchObject({ detached: false, isNsfw: true, creatorUserId: 'creator-1' });
    expect(detail?.currentResources?.items?.[0].storagePath).toBe('creator-1/resources/latest-guide.pdf');

    const signed = await createViewerUnlockFileUrl({
      adminSupabase: admin as never,
      body: { storagePath: 'creator-1/resources/latest-guide.pdf' },
      countryCode: null,
      rateLimitKey: 'buyer-1',
      unlockId: UNLOCK_ID,
      viewerUserId: 'buyer-1',
    });

    expect(signed).toEqual({
      ok: true,
      body: { success: true, signedUrl: 'https://signed.example.test/creator-1/resources/latest-guide.pdf' },
    });
    // Signed where the creator keeps it, never looked up as a retained copy.
    expect(admin.storage.from).toHaveBeenCalledWith('post_resource_files');
    expect(admin.from).not.toHaveBeenCalledWith('post_resource_bundle_revision_files');
  });

  it('carries the live recipe\'s paid sales and free unlocks apart, and neither once detached', async () => {
    getLiveDetail.mockResolvedValue(liveDetail({ accessMode: 'free', priceUsdCents: 0, salesCount: 2, freeUnlockCount: 9 }));

    const live = await getViewerUnlockDetail({
      adminSupabase: adminClient(liveProjection()) as never,
      unlockId: UNLOCK_ID,
      viewerUserId: 'buyer-1',
    });
    expect(live).toMatchObject({ salesCount: 2, freeUnlockCount: 9 });

    getLiveDetail.mockResolvedValue(null);
    const detached = await getViewerUnlockDetail({
      adminSupabase: adminClient(projection()) as never,
      unlockId: UNLOCK_ID,
      viewerUserId: 'buyer-1',
    });
    expect(detached).toMatchObject({ detached: true, salesCount: null, freeUnlockCount: null });
  });

  it('falls back to the purchased version when the live read comes back empty, without calling it detached', async () => {
    getLiveDetail.mockResolvedValue(null);

    const detail = await getViewerUnlockDetail({
      adminSupabase: adminClient(liveProjection()) as never,
      unlockId: UNLOCK_ID,
      viewerUserId: 'buyer-1',
    });

    expect(detail).toMatchObject({ detached: false, currentResources: null, post: null, postReachable: false });
    expect(detail?.purchasedRevision.resources.promptText).toBe('Purchased prompt');
    expect(detail?.mediaItems).toEqual(detail?.purchasedRevision.mediaItems);
    // Still attached, so the snapshot keeps its addresses.
    expect(detail?.mediaItems[0].previewUrl).toBe('https://cdn.example.test/creator/post/one-preview.jpg');
  });

  it('flags nothing for a post without an NSFW label', async () => {
    const detail = await getViewerUnlockDetail({
      adminSupabase: adminClient(liveProjection()) as never,
      unlockId: UNLOCK_ID,
      viewerUserId: 'buyer-1',
    });

    expect(detail?.isNsfw).toBe(false);
    expect(getLiveDetail).toHaveBeenCalledWith('post-1', expect.objectContaining({ isNsfw: false }));
  });

  it('draws the cover from the first media item\'s preview', async () => {
    loadMediaItems.mockResolvedValue(new Map([['post-1', [
      { id: 'current-1', mediaKey: 'proof-one', url: 'https://cdn.example.test/current.mp4', previewUrl: 'https://cdn.example.test/current-poster.webp', mediaKind: 'video', contentType: 'video/mp4', originalName: null, width: 1080, height: 1920, durationSeconds: 12, sortOrder: 0 },
      { id: 'current-2', mediaKey: 'proof-two', url: 'https://cdn.example.test/second.jpg', previewUrl: 'https://cdn.example.test/second-preview.webp', mediaKind: 'image', contentType: 'image/jpeg', originalName: null, width: 800, height: 1000, durationSeconds: null, sortOrder: 1 },
    ]]]));

    const detail = await getViewerUnlockDetail({
      adminSupabase: adminClient(liveProjection()) as never,
      unlockId: UNLOCK_ID,
      viewerUserId: 'buyer-1',
    });

    expect(detail?.post).toMatchObject({
      id: 'post-1',
      mediaUrl: '/api/media?bucket=post_media&path=private-posts%2Fpost-1%2Foriginal.png',
      mediaPreviewUrl: 'https://cdn.example.test/current-poster.webp',
    });
  });

  describe('postReachable', () => {
    it('is true for a public post with no block either way', async () => {
      const admin = adminClient(liveProjection());

      const detail = await getViewerUnlockDetail({ adminSupabase: admin as never, unlockId: UNLOCK_ID, viewerUserId: 'buyer-1' });

      expect(detail?.postReachable).toBe(true);
      expect(admin.from).toHaveBeenCalledWith('user_blocks');
    });

    it('is false across a block', async () => {
      const detail = await getViewerUnlockDetail({
        adminSupabase: adminClient(liveProjection(), purchasedProofMedia, revision, { blocked: true }) as never,
        unlockId: UNLOCK_ID,
        viewerUserId: 'buyer-1',
      });

      // The buyer keeps the unlock; only the way to the post closes.
      expect(detail).toMatchObject({ postReachable: false, detached: false });
      expect(detail?.currentResources).not.toBeNull();
    });

    it('is false when the block state cannot be read', async () => {
      const detail = await getViewerUnlockDetail({
        adminSupabase: adminClient(liveProjection(), purchasedProofMedia, revision, { blockError: new Error('blocks unavailable') }) as never,
        unlockId: UNLOCK_ID,
        viewerUserId: 'buyer-1',
      });

      expect(detail?.postReachable).toBe(false);
    });

    it('is false for a private, archived or deleted post, without asking about blocks', async () => {
      for (const post of [
        { visibility: 'private' },
        { archivedAt: '2026-07-02T00:00:00.000Z' },
        { tombstoned: true },
      ]) {
        getLiveDetail.mockResolvedValue(liveDetail({ post: { ...liveDetail().post, ...post } }));
        const admin = adminClient(liveProjection());

        const detail = await getViewerUnlockDetail({ adminSupabase: admin as never, unlockId: UNLOCK_ID, viewerUserId: 'buyer-1' });

        expect(detail?.postReachable).toBe(false);
        expect(admin.from).not.toHaveBeenCalledWith('user_blocks');
      }
    });

    it('is true for an unlisted post', async () => {
      getLiveDetail.mockResolvedValue(liveDetail({ post: { ...liveDetail().post, visibility: 'unlisted' } }));

      const detail = await getViewerUnlockDetail({
        adminSupabase: adminClient(liveProjection()) as never,
        unlockId: UNLOCK_ID,
        viewerUserId: 'buyer-1',
      });

      expect(detail?.postReachable).toBe(true);
    });
  });

  it('says what the buyer paid: cash, credits or free', async () => {
    const cases = [
      [
        { id: 'purchase-1', price_usd_cents: 900, amount_subunits: 75000, currency: 'INR', checkout: { razorpay_order_id: 'order_Qx81' } },
        { paidWith: 'cash', paidAmountSubunits: 75000, paidCurrency: 'INR' },
      ],
      [
        { id: 'purchase-1', price_usd_cents: 900, amount_subunits: 900, currency: 'USD', checkout: { razorpay_order_id: 'credits_bundle_bundle-1_buyer-1' } },
        { paidWith: 'credits', paidAmountSubunits: 900, paidCurrency: null },
      ],
      [
        { id: 'purchase-1', price_usd_cents: 0, amount_subunits: 0, currency: 'USD', checkout: { razorpay_order_id: 'free_bundle_abc' } },
        { paidWith: 'free', paidAmountSubunits: null, paidCurrency: null },
      ],
    ] as const;

    for (const [payment, expected] of cases) {
      const detail = await getViewerUnlockDetail({
        adminSupabase: adminClient(liveProjection(), purchasedProofMedia, revision, { payment }) as never,
        unlockId: UNLOCK_ID,
        viewerUserId: 'buyer-1',
      });

      expect(detail).toMatchObject(expected);
    }
  });

  it('answers a malformed id as no unlock, without asking the database', async () => {
    const admin = adminClient(liveProjection());

    await expect(getViewerUnlockDetail({
      adminSupabase: admin as never,
      unlockId: 'not-a-purchase-id',
      viewerUserId: 'buyer-1',
    })).resolves.toBeNull();
    expect(admin.rpc).not.toHaveBeenCalled();
  });
});

// D2 (2026-10-27): the receipt read answers nothing for a purchase moderation
// retracted, as for another buyer's. The purchase row itself says which:
// `moderation_retracted_at`, kept in step with the post's take-down.
describe('an unlock moderation took back', () => {
  function adminWithPurchase(row: Record<string, unknown> | null, error: unknown = null) {
    const filters: Array<[string, unknown]> = [];
    const query = {
      select: vi.fn(() => query),
      eq: vi.fn((column: string, value: unknown) => {
        filters.push([column, value]);
        return query;
      }),
      maybeSingle: vi.fn(async () => ({ data: row, error })),
    };
    const from = vi.fn(() => query);
    return { client: { from } as never, from, filters, query };
  }

  it("names a take-down of the buyer's own purchase", async () => {
    const admin = adminWithPurchase({ moderation_retracted_at: '2026-10-20T00:00:00.000Z' });

    await expect(getViewerUnlockRemoval({ adminSupabase: admin.client, unlockId: UNLOCK_ID, viewerUserId: 'buyer-1' }))
      .resolves.toBe('moderation');
    expect(admin.from).toHaveBeenCalledWith('post_resource_bundle_purchases');
    expect(admin.query.select).toHaveBeenCalledWith('moderation_retracted_at');
    expect(admin.filters).toEqual([['id', UNLOCK_ID], ['buyer_user_id', 'buyer-1']]);
  });

  it('says nothing of a purchase that was not taken back, or is not theirs', async () => {
    await expect(getViewerUnlockRemoval({ adminSupabase: adminWithPurchase({ moderation_retracted_at: null }).client, unlockId: UNLOCK_ID, viewerUserId: 'buyer-1' }))
      .resolves.toBeNull();
    await expect(getViewerUnlockRemoval({ adminSupabase: adminWithPurchase(null).client, unlockId: UNLOCK_ID, viewerUserId: 'buyer-1' }))
      .resolves.toBeNull();
  });

  it('asks nothing for a malformed id, and claims nothing when the read fails', async () => {
    const admin = adminWithPurchase(null);
    await expect(getViewerUnlockRemoval({ adminSupabase: admin.client, unlockId: 'not-an-id', viewerUserId: 'buyer-1' }))
      .resolves.toBeNull();
    expect(admin.from).not.toHaveBeenCalled();

    await expect(getViewerUnlockRemoval({ adminSupabase: adminWithPurchase(null, { message: 'down' }).client, unlockId: UNLOCK_ID, viewerUserId: 'buyer-1' }))
      .resolves.toBeNull();
  });
});
