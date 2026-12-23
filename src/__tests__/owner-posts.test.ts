import { beforeEach, describe, expect, it, vi } from 'vitest';

const postRows = vi.hoisted(() => ({
  value: [
    {
      id: 'post-1',
      user_id: 'user-1',
      generation_id: null,
      visibility: 'private',
      archived_at: null,
      archived_by_user_id: null,
      output_url: null,
      showcase_asset_path: null,
      prompt: null,
      title: 'Editable post',
      description: '',
      body: 'A post made with multiple tools.',
      category: 'image',
      post_format: 'media',
      source_kind: 'external',
      source_tool: 'Higgsfield',
      source_tool_slug: 'higgsfield',
      comment_count: 7,
      created_at: '2026-06-01T00:00:00.000Z',
      updated_at: '2026-06-01T00:00:00.000Z',
    },
    {
      id: 'post-2',
      user_id: 'user-1',
      generation_id: null,
      visibility: 'private',
      archived_at: null,
      archived_by_user_id: null,
      output_url: null,
      showcase_asset_path: null,
      prompt: null,
      title: null,
      description: '',
      body: null,
      category: 'image',
      post_format: 'media',
      source_kind: 'magicbooklet',
      source_tool: null,
      source_tool_slug: null,
      comment_count: 0,
      created_at: '2026-06-02T00:00:00.000Z',
      updated_at: '2026-06-02T00:00:00.000Z',
    },
    {
      id: 'post-3',
      user_id: 'user-1',
      generation_id: 'gen-1',
      visibility: 'private',
      archived_at: null,
      archived_by_user_id: null,
      output_url: 'generated_images/user-1/out.png',
      showcase_asset_path: null,
      prompt: 'venom',
      title: 'Venom',
      description: '',
      body: null,
      category: 'image',
      post_format: 'media',
      source_kind: 'magicbooklet',
      source_tool: null,
      source_tool_slug: null,
      comment_count: 0,
      created_at: '2026-06-03T00:00:00.000Z',
      updated_at: '2026-06-03T00:00:00.000Z',
    },
  ],
}));

const generationRows = vi.hoisted(() => ({
  value: [
    {
      id: 'gen-1',
      user_id: 'user-1',
      model: 'nano-banana-2',
      preview_url: 'generated_images/user-1/gen-1.preview.webp',
      preview_width: 832,
      preview_height: 1248,
      category: 'image',
      template_run_id: null as string | null,
    },
  ],
}));

const sourceToolRows = vi.hoisted(() => ({
  value: [
    {
      post_id: 'post-1',
      tool_label: 'Higgsfield',
      tool_slug: 'higgsfield',
      model_label: 'Soul',
      model_slug: 'soul',
      sort_order: 0,
    },
    {
      post_id: 'post-1',
      tool_label: 'Runway',
      tool_slug: 'runway',
      model_label: 'Gen-4',
      model_slug: 'gen-4',
      sort_order: 1,
    },
  ] as Array<{
    post_id: string;
    tool_label: string;
    tool_slug: string;
    model_label: string | null;
    model_slug: string | null;
    sort_order: number;
  }>,
}));
const createServiceClientMock = vi.hoisted(() => vi.fn());
// Recipes attached to posts, as `post_resource_bundles` rows.
const bundleRows = vi.hoisted(() => ({ value: [] as Array<Record<string, unknown>> }));
// The owner's profile, which the listing check reads for the seller identity.
const sellerProfile = vi.hoisted(() => ({
  value: null as Record<string, unknown> | null,
  error: null as unknown,
}));
// Production lists bundles through the compact summary RPC; without it the
// service falls back to selecting the bundle rows.
const compactSummaryRpc = vi.hoisted(() => ({ enabled: false }));
// What each recipe's unlock adds from its creation's saved inputs, by post.
const recipeReferenceCounts = vi.hoisted(() => vi.fn(async (): Promise<Map<string, Record<string, number>>> => new Map()));
const initialPostRows = postRows.value.slice();
const initialGenerationRows = generationRows.value.slice();
const initialSourceToolRows = sourceToolRows.value.slice();

function pickColumns(row: Record<string, unknown>, selectedColumns: string) {
  const columns = selectedColumns.split(',').map((column) => column.trim()).filter(Boolean);
  return Object.fromEntries(columns.filter((column) => column in row).map((column) => [column, row[column]]));
}

function createQuery(table: string) {
  const filters = new Map<string, unknown>();
  const nullColumns: string[] = [];
  const notNullColumns: string[] = [];
  let inFilter: { column: string; values: string[] } | null = null;
  let selectedColumns = '';
  let rangeBounds: [number, number] | null = null;

  // The owner list query: equality and null filters, the inner-joined bundle
  // a listings-only read embeds, newest first, then the requested range, each
  // row with the columns the read asked for alone, as PostgREST answers.
  const listPosts = () => {
    const postIdsWithBundles = new Set(bundleRows.value.map((row) => row.post_id));
    const rows = (postRows.value as Array<Record<string, unknown>>)
      .filter((post) => [...filters].every(([column, value]) => post[column] === value))
      .filter((post) => nullColumns.every((column) => post[column] == null))
      .filter((post) => notNullColumns.every((column) => post[column] != null))
      .filter((post) => !selectedColumns.includes('post_resource_bundles!inner') || postIdsWithBundles.has(post.id))
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || String(b.id).localeCompare(String(a.id)));
    return (rangeBounds ? rows.slice(rangeBounds[0], rangeBounds[1] + 1) : rows)
      .map((post) => pickColumns(post, selectedColumns));
  };

  const query = {
    select(columns?: string) {
      selectedColumns = columns ?? '';
      return query;
    },
    eq(column: string, value: unknown) {
      filters.set(column, value);
      return query;
    },
    is(column: string) {
      nullColumns.push(column);
      return query;
    },
    not(column: string) {
      notNullColumns.push(column);
      return query;
    },
    in(column: string, values: string[]) {
      inFilter = { column, values };
      return query;
    },
    lt() {
      return query;
    },
    order() {
      return query;
    },
    range(from: number, to: number) {
      rangeBounds = [from, to];
      return query;
    },
    async maybeSingle() {
      if (table === 'profiles') {
        return sellerProfile.error
          ? { data: null, error: sellerProfile.error }
          : { data: sellerProfile.value, error: null };
      }

      if (table !== 'posts') {
        return { data: null, error: null };
      }

      const row = postRows.value.find((post) => {
        const idMatches = !filters.has('id') || filters.get('id') === post.id;
        const userMatches = !filters.has('user_id') || filters.get('user_id') === post.user_id;
        return idMatches && userMatches;
      });

      return { data: row ?? null, error: null };
    },
    then(resolve: (value: { data: unknown[]; error: null }) => void) {
      if (table === 'posts') {
        resolve({ data: listPosts(), error: null });
        return;
      }

      if (table === 'post_resource_bundles') {
        const rows = bundleRows.value
          .filter((row) => !inFilter || (inFilter.column === 'post_id' && inFilter.values.includes(row.post_id as string)))
          .map((row) => pickColumns(row, selectedColumns));
        resolve({ data: rows, error: null });
        return;
      }

      if (table === 'post_source_tools') {
        const rows = sourceToolRows.value
          .filter((row) => !inFilter || (inFilter.column === 'post_id' && inFilter.values.includes(row.post_id)))
          .sort((a, b) => a.sort_order - b.sort_order);
        resolve({ data: rows, error: null });
        return;
      }

      if (table === 'generations') {
        const rows = generationRows.value
          .filter((row) => !inFilter || (inFilter.column === 'id' && inFilter.values.includes(row.id)));
        resolve({ data: rows, error: null });
        return;
      }

      resolve({ data: [], error: null });
    },
  };

  return query;
}

vi.mock('@/lib/server-helpers', () => ({
  createServiceClient: () => {
    createServiceClientMock();

    return {
      from: (table: string) => createQuery(table),
      // Like the SQL: summary columns and the computed kinds, none of the text
      // the listing check grades and no retired_at.
      ...(compactSummaryRpc.enabled
        ? {
            rpc: async (name: string, args: { p_post_ids: string[] }) => {
              if (name !== 'get_owner_post_bundle_summaries') {
                return { data: null, error: { code: 'PGRST202', message: `Could not find ${name}` } };
              }

              return {
                data: bundleRows.value
                  .filter((row) => args.p_post_ids.includes(row.post_id as string))
                  .map((row) => {
                    // The SQL's Remix (20261017145444): a Remix access or link among the items, or
                    // the stored switch of a recipe with none.
                    const items = Array.isArray(row.resource_items) ? row.resource_items as Array<{ type?: string }> : [];
                    const remix = items.length > 0
                      ? items.some((item) => item.type === 'remix_access' || item.type === 'remix_link')
                      : row.allow_remix === true;
                    return {
                      ...pickColumns(row, 'id, post_id, access_mode, status, price_usd_cents, sales_count, free_unlock_count, earnings_usd_cents'),
                      resource_kinds: [...(row.prompt_text ? ['prompt'] : []), ...(remix ? ['remix'] : [])],
                    };
                  }),
                error: null,
              };
            },
          }
        : {}),
      storage: {
        from: () => ({
          getPublicUrl: (path: string) => ({
            data: { publicUrl: `https://cdn.example.test/${path}` },
          }),
        }),
      },
    };
  },
  resolveOwnedStoredMediaUrl: vi.fn(async (_client: unknown, outputUrl: string, ownerId: string) => (
    outputUrl.split('/')[1] === ownerId
      ? `https://signed.example.test/${outputUrl}`
      : null
  )),
}));

vi.mock('@/lib/post-resource-bundles-server', async (importOriginal) => ({
  // The real check, so the owner list grades a listing exactly as the web sell page does.
  assessOwnerListingQuality: (await importOriginal<typeof import('@/lib/post-resource-bundles-server')>())
    .assessOwnerListingQuality,
  getPostResourceBundleDetailByPostId: vi.fn(async () => null),
  countGenerationRecipeReferenceItemsByPostId: recipeReferenceCounts,
}));

// A project's cover as the list reads it, and the creation asked for behind it: the reads are those
// modules' own to test.
const projectReads = vi.hoisted(() => ({ cover: null as Record<string, unknown> | null, anchors: vi.fn() }));
vi.mock('@/lib/post-media', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/post-media')>();
  return {
    ...actual,
    loadPostMediaItemsMap: vi.fn(async (...args: Parameters<typeof actual.loadPostMediaItemsMap>) => (
      projectReads.cover ? new Map([['project-listing', [projectReads.cover]]]) : actual.loadPostMediaItemsMap(...args)
    )),
  };
});
vi.mock('@/lib/post-creation-items', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/post-creation-items')>();
  return {
    ...actual,
    loadPostCreationAnchors: vi.fn(async (...args: Parameters<typeof actual.loadPostCreationAnchors>) => (
      projectReads.cover ? projectReads.anchors(args[1].map((post) => post.id)) : actual.loadPostCreationAnchors(...args)
    )),
  };
});

describe('owner posts', () => {
  beforeEach(() => {
    vi.resetModules();
    projectReads.cover = null;
    projectReads.anchors.mockReset();
    createServiceClientMock.mockReset();
    postRows.value = initialPostRows.slice();
    generationRows.value = initialGenerationRows.slice();
    sourceToolRows.value = initialSourceToolRows.slice();
    bundleRows.value = [];
    sellerProfile.value = { username: 'maya-creates', display_name: 'Maya R', avatar_url: null };
    sellerProfile.error = null;
    compactSummaryRpc.enabled = false;
    recipeReferenceCounts.mockReset().mockResolvedValue(new Map());
  });

  it('loads structured source tools for edit prefill', async () => {
    const { getOwnerPostDetail } = await import('@/lib/owner-posts');

    const post = await getOwnerPostDetail('post-1', 'user-1');

    expect(post?.sourceTools).toEqual([
      {
        toolLabel: 'Higgsfield',
        toolSlug: 'higgsfield',
        modelLabel: 'Soul',
        modelSlug: 'soul',
      },
      {
        toolLabel: 'Runway',
        toolSlug: 'runway',
        modelLabel: 'Gen-4',
        modelSlug: 'gen-4',
      },
    ]);
    expect(post?.commentCount).toBe(7);
  });

  // Post view counts: a count no one is shown, the creator included, for a post the public cannot
  // see whatever its visibility says (the profile's tiles and reel draw what this carries).
  it('carries a public post’s views, and none for one under or hidden by review or deleted for its recipe’s holders', async () => {
    const { getOwnerPostList } = await import('@/lib/owner-posts');
    const shown = { ...initialPostRows[0], visibility: 'public', view_count: 1_234, review_status: 'visible', tombstoned_at: null as string | null };
    // The columns the read asks for, beyond what the shared rows carry.
    postRows.value = [
      { ...shown, id: 'post-shown' },
      // Open reports keep a flagged post off every public read until they close.
      { ...shown, id: 'post-flagged', review_status: 'flagged' },
      { ...shown, id: 'post-hidden', review_status: 'hidden' },
      { ...shown, id: 'post-deleted', tombstoned_at: '2026-11-20T00:00:00.000Z' },
    ] as typeof postRows.value;

    const posts = await getOwnerPostList('user-1');
    const postWith = (id: string) => posts.find((post) => post.id === id);
    expect(postWith('post-shown')?.viewCount).toBe(1_234);
    expect(postWith('post-flagged')).toBeDefined();
    expect(postWith('post-flagged')).not.toHaveProperty('viewCount');
    expect(postWith('post-hidden')).toBeDefined();
    expect(postWith('post-hidden')).not.toHaveProperty('viewCount');
    expect(postWith('post-deleted')).toBeDefined();
    expect(postWith('post-deleted')).not.toHaveProperty('viewCount');
  });

  // Published before publishing wrote one, or its save failed: it reads as the
  // row publishing writes (generation-post-source-tools.ts).
  it('reads a creation post stored without its Made with as its creation names it', async () => {
    const { getOwnerPostDetail } = await import('@/lib/owner-posts');

    const creationPost = await getOwnerPostDetail('post-3', 'user-1');
    const unlinkedPost = await getOwnerPostDetail('post-2', 'user-1');

    expect(creationPost?.sourceTools).toEqual([
      { toolLabel: 'magicbooklet', toolSlug: 'magicbooklet', modelLabel: 'Nano Banana 2.0', modelSlug: 'nano-banana-2' },
    ]);
    expect(unlinkedPost?.sourceTools).toBeUndefined();
  });

  // The source-tool backfill of 2026-06-08 stored the app alone for every post
  // it found, creation posts included.
  it('reads a creation post’s stored app-only row as its creation names it', async () => {
    sourceToolRows.value = [...initialSourceToolRows, {
      post_id: 'post-3',
      tool_label: 'magicbooklet',
      tool_slug: 'magicbooklet',
      model_label: null,
      model_slug: null,
      sort_order: 0,
    }];
    const { getOwnerPostDetail } = await import('@/lib/owner-posts');

    const post = await getOwnerPostDetail('post-3', 'user-1');

    expect(post?.sourceTools).toEqual([
      { toolLabel: 'magicbooklet', toolSlug: 'magicbooklet', modelLabel: 'Nano Banana 2.0', modelSlug: 'nano-banana-2' },
    ]);
  });

  // Its model is the template author's (template-result.ts).
  it('names no model in a template result’s Made with', async () => {
    generationRows.value = [{ ...initialGenerationRows[0], template_run_id: 'run-1' }];
    const { getOwnerPostDetail } = await import('@/lib/owner-posts');

    const post = await getOwnerPostDetail('post-3', 'user-1');

    expect(post?.sourceTools).toEqual([
      { toolLabel: 'magicbooklet', toolSlug: 'magicbooklet', modelLabel: null, modelSlug: null },
    ]);
  });

  it('keeps the Made with a creation post has stored', async () => {
    sourceToolRows.value = [...initialSourceToolRows, {
      post_id: 'post-3',
      tool_label: 'magicbooklet',
      tool_slug: 'magicbooklet',
      model_label: 'Nano Banana Pro',
      model_slug: 'nano-banana-pro',
      sort_order: 0,
    }];
    const { getOwnerPostDetail } = await import('@/lib/owner-posts');

    const post = await getOwnerPostDetail('post-3', 'user-1');

    expect(post?.sourceTools).toEqual([
      { toolLabel: 'magicbooklet', toolSlug: 'magicbooklet', modelLabel: 'Nano Banana Pro', modelSlug: 'nano-banana-pro' },
    ]);
  });

  // A generation-backed post without `post_media` rows used to be served
  // `previewUrl: null`, which the mobile Posts screen renders as a blank
  // poster-less plate. The owner surface must graft the linked generation's
  // preview exactly like the showcase feed does — including for private
  // posts, whose showcase derivative rows are deleted.
  it('grafts the linked generation preview onto a synthesised cover', async () => {
    const { getOwnerPostDetail } = await import('@/lib/owner-posts');

    const post = await getOwnerPostDetail('post-3', 'user-1');

    const cover = post?.mediaItems[0];
    expect(cover?.previewUrl).toBe('https://signed.example.test/generated_images/user-1/gen-1.preview.webp');
    expect(cover?.previewStatus).toBe('ready');
    expect(cover?.gridReady).toBe(true);
    expect(cover?.preview?.width).toBe(832);
    expect(cover?.preview?.height).toBe(1248);
    expect(cover?.url).toBe('https://signed.example.test/generated_images/user-1/out.png');
  });

  // The display title falls back to "Untitled post" so lists stay readable,
  // but editors must hydrate from the raw value — echoing the fallback back
  // through PATCH is what made empty-titled posts unsavable.
  it('exposes the raw title separately from the display fallback', async () => {
    const { getOwnerPostDetail } = await import('@/lib/owner-posts');

    const post = await getOwnerPostDetail('post-2', 'user-1');

    expect(post?.title).toBe('Untitled post');
    expect(post?.rawTitle).toBe('');

    const titled = await getOwnerPostDetail('post-1', 'user-1');
    expect(titled?.rawTitle).toBe('Editable post');
  });

  it('reuses one admin client while loading owner post detail', async () => {
    const { getOwnerPostDetail } = await import('@/lib/owner-posts');

    const post = await getOwnerPostDetail('post-1', 'user-1');

    expect(post?.id).toBe('post-1');
    expect(createServiceClientMock).toHaveBeenCalledTimes(1);
  });

  // Owner decision D1 (recipe audit, 2026-10-27): a recipe people have can be
  // corrected, so nothing locks the editor. `hasPaidOrders` stays in the
  // payload, always false, for app builds that still read it; the composers
  // read how many people have the recipe instead.
  it.each([
    ['unlocked only while it was free', { accessMode: 'paid', salesCount: 0, freeUnlockCount: 3 }, 3],
    ['sold and opened free', { accessMode: 'paid', salesCount: 2, freeUnlockCount: 1 }, 3],
    ['a free recipe opened', { accessMode: 'free', salesCount: 0, freeUnlockCount: 4 }, 4],
    ['never unlocked', { accessMode: 'paid', salesCount: 0, freeUnlockCount: 0 }, 0],
  ])('never locks a recipe in the editor, and counts who has it, when it was %s', async (_label, fields, buyerCount) => {
    const bundles = await import('@/lib/post-resource-bundles-server');
    vi.mocked(bundles.getPostResourceBundleDetailByPostId).mockResolvedValueOnce({
      summary: '',
      previewText: '',
      priceUsdCents: 900,
      resources: null,
      retiredAt: null,
      ...fields,
    } as never);
    const { getOwnerPostDetail } = await import('@/lib/owner-posts');

    const post = await getOwnerPostDetail('post-1', 'user-1');

    expect(post?.hasPaidOrders).toBe(false);
    expect(post?.resourceBundleBuyerCount).toBe(buyerCount);
    expect(post?.resourceBundleEverUnlocked).toBe(buyerCount > 0);
    expect(post?.resourceBundleInput.accessMode).toBe(fields.accessMode);
  });

  it('counts nobody for a post without a recipe', async () => {
    const bundles = await import('@/lib/post-resource-bundles-server');
    vi.mocked(bundles.getPostResourceBundleDetailByPostId).mockResolvedValueOnce(null as never);
    const { getOwnerPostDetail } = await import('@/lib/owner-posts');

    const post = await getOwnerPostDetail('post-1', 'user-1');

    expect(post?.resourceBundleInput).toEqual({ accessMode: 'none' });
    expect(post?.resourceBundleBuyerCount).toBe(0);
    expect(post?.resourceBundleEverUnlocked).toBe(false);
    expect(post?.hasPaidOrders).toBe(false);
  });

  // Every published creation recipe includes its Remix since 2026-10-27, so
  // the owner read merges the creation's references into its items. They are
  // re-derived on every read and dropped by every save, so the editor gets the
  // recipe as stored: an item the creator cannot keep is not offered to edit.
  it('hands the editor the recipe as stored, without the creation references a read adds', async () => {
    const bundles = await import('@/lib/post-resource-bundles-server');
    vi.mocked(bundles.getPostResourceBundleDetailByPostId).mockResolvedValueOnce({
      accessMode: 'paid',
      summary: '',
      previewText: 'Includes the prompt.',
      priceUsdCents: 900,
      salesCount: 0,
      freeUnlockCount: 0,
      retiredAt: null,
      resources: {
        allowRemix: true,
        items: [
          { id: 'prompt-1', type: 'prompt', title: 'Prompt', textContent: 'A neon portrait.' },
          { id: 'reference-copy', type: 'reference_image', title: 'Stored copy', storagePath: 'user-1/generation-references/gen-1/input.png' },
          { type: 'reference_image', title: 'Image input', storagePath: 'generation_inputs/user-1/gen-1/00-reference-image.png' },
        ],
      },
    } as never);
    const { getOwnerPostDetail } = await import('@/lib/owner-posts');

    const post = await getOwnerPostDetail('post-1', 'user-1');

    expect(post?.resourceBundleInput.resources?.items?.map((item) => item.title)).toEqual(['Prompt', 'Stored copy']);
    expect(post?.resourceBundleInput.resources?.allowRemix).toBe(true);
  });

  // The editor's switch is the stored one (`resources.allowRemix`), never the
  // read's "Remix included" (`allowRemix`), so a re-save cannot turn the
  // creator's inputs on for buyers.
  it('hands the editor the stored remix switch, not the Remix the read reports', async () => {
    const bundles = await import('@/lib/post-resource-bundles-server');
    vi.mocked(bundles.getPostResourceBundleDetailByPostId).mockResolvedValueOnce({
      accessMode: 'free',
      summary: '',
      previewText: 'Includes the prompt.',
      priceUsdCents: 0,
      salesCount: 0,
      freeUnlockCount: 2,
      retiredAt: null,
      allowRemix: true,
      resources: {
        allowRemix: false,
        items: [{ id: 'prompt-1', type: 'prompt', title: 'Prompt', textContent: 'A neon portrait.' }],
      },
    } as never);
    const { getOwnerPostDetail } = await import('@/lib/owner-posts');

    const post = await getOwnerPostDetail('post-1', 'user-1');

    expect(post?.resourceBundleInput.resources?.allowRemix).toBe(false);
  });

  // Remix plan, phase 2 (owner, 2026-11-05): the edit page opens on the post's own "Allow remixes",
  // and a remix's post on the terms its run remixed under, which lock Free or Paid.
  it('hands the editor the post’s "Allow remixes" and its remix terms', async () => {
    postRows.value = initialPostRows.map((post) => (post.id === 'post-3'
      ? { ...post, remixes_allowed: false, remix_recipe_mode: 'paid' }
      : post)) as unknown as typeof postRows.value;
    const { getOwnerPostDetail } = await import('@/lib/owner-posts');

    const closed = await getOwnerPostDetail('post-3', 'user-1');
    // A post read without the switch, as before the column, allows remixes.
    const older = await getOwnerPostDetail('post-1', 'user-1');

    expect(closed).toMatchObject({ remixesAllowed: false, remixRecipeMode: 'paid' });
    expect(older).toMatchObject({ remixesAllowed: true, remixRecipeMode: null });
  });

  // Removing a recipe people have retires it: the row stays for them, but the
  // post has no recipe, so the editor opens on "No recipe".
  it('opens a retired recipe in the editor as no recipe', async () => {
    const bundles = await import('@/lib/post-resource-bundles-server');
    vi.mocked(bundles.getPostResourceBundleDetailByPostId).mockResolvedValueOnce({
      accessMode: 'paid',
      summary: 'Old summary',
      previewText: 'Old preview',
      priceUsdCents: 900,
      resources: null,
      salesCount: 2,
      freeUnlockCount: 0,
      retiredAt: '2026-10-27T10:00:00.000Z',
    } as never);
    const { getOwnerPostDetail } = await import('@/lib/owner-posts');

    const post = await getOwnerPostDetail('post-1', 'user-1');

    expect(post?.resourceBundleInput).toEqual({ accessMode: 'none' });
    expect(post?.resourceBundleBuyerCount).toBe(0);
    // Its people still count for the exact prompt (#677's re-reviews): a
    // recipe added to the post again takes this row up, and gains none.
    expect(post?.resourceBundleEverUnlocked).toBe(true);
  });

  // 03-3 / 03-7: the app found listings by paging every own post and filtering
  // on the client, and drew "Published · Public" for listings buyers cannot
  // see: the owner list carried no moderation state, no listing check, no
  // retirement and no tombstone.
  describe('listings for the seller dashboard', () => {
    const listingPost = (id: string, createdAt: string, overrides: Record<string, unknown> = {}) => ({
      id,
      user_id: 'user-1',
      generation_id: null,
      visibility: 'public',
      archived_at: null,
      archived_by_user_id: null,
      tombstoned_at: null,
      review_status: 'visible',
      output_url: null,
      showcase_asset_path: null,
      prompt: null,
      title: 'Golden hour portrait recipe',
      description: '',
      body: 'Warm portraits lit by the last hour of sun.',
      category: 'image',
      post_format: 'media',
      source_kind: 'external',
      source_tool: null,
      source_tool_slug: null,
      comment_count: 0,
      created_at: createdAt,
      updated_at: createdAt,
      ...overrides,
    });
    const recipe = (postId: string, overrides: Record<string, unknown> = {}) => ({
      id: `bundle-${postId}`,
      post_id: postId,
      access_mode: 'paid',
      status: 'published',
      price_usd_cents: 900,
      sales_count: 2,
      earnings_usd_cents: 1530,
      title: 'Golden hour portrait',
      summary: 'Prompt and lighting notes for warm portraits.',
      preview_text: '',
      prompt_text: 'A warm golden hour portrait with soft rim light.',
      notes_markdown: null,
      workflow_share_url: null,
      workflow_snapshot: null,
      attachments: [],
      resource_sections: [],
      resource_items: [],
      allow_remix: false,
      retired_at: null,
      ...overrides,
    });
    const deletedAt = '2026-07-03T00:00:00.000Z';

    beforeEach(() => {
      postRows.value = [
        ...initialPostRows,
        listingPost('listing-ready', '2026-07-01T00:00:00.000Z'),
        listingPost('listing-flagged', '2026-07-02T00:00:00.000Z', { review_status: 'flagged' }),
        listingPost('listing-deleted', deletedAt, {
          visibility: 'private',
          archived_at: deletedAt,
          archived_by_user_id: 'user-1',
          tombstoned_at: deletedAt,
        }),
        listingPost('plain-post', '2026-07-04T00:00:00.000Z'),
      ] as unknown as typeof postRows.value;
      bundleRows.value = [
        recipe('listing-ready'),
        recipe('listing-flagged'),
        recipe('listing-deleted', { status: 'draft', retired_at: deletedAt }),
      ];
    });

    // Decision 6 (2026-10-17): "Sales" is paid unlocks, with free unlocks beside it.
    it('carries paid sales and free unlocks apart through the compact summary RPC', async () => {
      compactSummaryRpc.enabled = true;
      bundleRows.value = [recipe('listing-ready', { sales_count: 2, free_unlock_count: 5 })];
      const { getOwnerPostList } = await import('@/lib/owner-posts');

      const listings = await getOwnerPostList('user-1', { includeArchived: true, visibility: 'all', listingsOnly: true });

      expect(listings.find((post) => post.id === 'listing-ready')?.bundle).toMatchObject({ salesCount: 2, freeUnlockCount: 5 });
    });

    // Recipe audit H1 (2026-10-27): a creation post's published recipe
    // includes its Remix, which the stored switch and the summary RPC's kinds
    // do not say.
    it.each([
      ['the compact summary RPC', true],
      ['the bundle select fallback', false],
    ])('lists Remix among a creation recipe’s kinds through %s', async (_label, rpcEnabled) => {
      compactSummaryRpc.enabled = rpcEnabled;
      postRows.value = [
        ...postRows.value,
        listingPost('creation-listing', '2026-07-05T00:00:00.000Z', { generation_id: 'gen-9', source_kind: 'magicbooklet' }),
      ] as unknown as typeof postRows.value;
      bundleRows.value = [recipe('creation-listing'), recipe('listing-ready')];
      const { getOwnerPostList } = await import('@/lib/owner-posts');

      const listings = await getOwnerPostList('user-1', { includeArchived: true, visibility: 'all', listingsOnly: true });

      expect(listings.find((post) => post.id === 'creation-listing')?.bundle?.resourceKinds).toEqual(['prompt', 'remix']);
      expect(listings.find((post) => post.id === 'listing-ready')?.bundle?.resourceKinds).toEqual(['prompt']);
    });

    // Max review of PR 1165: a project with a final cut in front was listed without its Remix here,
    // and with it in the marketplace.
    it('lists Remix among the kinds of a project whose final cut is in front', async () => {
      postRows.value = [
        listingPost('project-listing', '2026-12-23T00:00:00.000Z', { source_kind: 'magicbooklet' }),
      ] as unknown as typeof postRows.value;
      bundleRows.value = [recipe('project-listing', { access_mode: 'free', price_usd_cents: 0, allow_remix: true })];
      projectReads.cover = { id: 'cut', url: 'https://cdn.example.test/cut.mp4', previewUrl: null, mediaKind: 'video', project: { shotCount: 29, hasFinalCut: true } };
      const { getOwnerPostList } = await import('@/lib/owner-posts');
      const kinds = async () => (await getOwnerPostList('user-1'))[0]?.bundle?.resourceKinds;
      projectReads.anchors.mockResolvedValue(new Map([['project-listing', 'gen-1']]));
      expect(await kinds()).toEqual(['prompt', 'remix']);
      expect(projectReads.anchors).toHaveBeenCalledWith(['project-listing']);
      // With every creation deleted there is nothing to remix.
      projectReads.anchors.mockResolvedValue(new Map());
      expect(await kinds()).toEqual(['prompt']);
      // One without a final cut names its first creation itself: nothing more is asked.
      projectReads.anchors.mockClear();
      projectReads.cover = { ...projectReads.cover, creation: { generationId: 'gen-1' } };
      expect(await kinds()).toEqual(['prompt', 'remix']);
      expect(projectReads.anchors).toHaveBeenCalledWith([]);

      // The list reads each cover alone, and the editor of one reads all of it.
      const { getOwnerPostDetail } = await import('@/lib/owner-posts');
      const { loadPostMediaItemsMap } = await import('@/lib/post-media');
      expect(vi.mocked(loadPostMediaItemsMap).mock.lastCall!.slice(1)).toEqual([['project-listing']]);
      await getOwnerPostDetail('project-listing', 'user-1');
      expect(vi.mocked(loadPostMediaItemsMap).mock.lastCall!.slice(1)).toEqual([['project-listing'], { wholeProjects: true }]);
    });

    // Recipe reading review B3: a recipe whose creator shares the creation's
    // inputs hands them over with the unlock, which neither the stored items
    // nor the summary RPC's kinds say.
    it.each([
      ['the compact summary RPC', true],
      ['the bundle select fallback', false],
    ])('lists Files among the kinds of a recipe whose unlock adds the creation’s inputs, through %s', async (_label, rpcEnabled) => {
      compactSummaryRpc.enabled = rpcEnabled;
      postRows.value = [
        ...postRows.value,
        listingPost('creation-listing', '2026-07-05T00:00:00.000Z', { generation_id: 'gen-9', source_kind: 'magicbooklet' }),
      ] as unknown as typeof postRows.value;
      bundleRows.value = [recipe('creation-listing', { allow_remix: true }), recipe('listing-ready')];
      recipeReferenceCounts.mockResolvedValue(new Map([['creation-listing', { reference_image: 2 }]]));
      const { getOwnerPostList } = await import('@/lib/owner-posts');

      const listings = await getOwnerPostList('user-1', { includeArchived: true, visibility: 'all', listingsOnly: true });

      expect(listings.find((post) => post.id === 'creation-listing')?.bundle?.resourceKinds).toEqual(['prompt', 'files', 'remix']);
      expect(listings.find((post) => post.id === 'listing-ready')?.bundle?.resourceKinds).toEqual(['prompt']);
      // Counted for the page in one call, as its owner's own unlock reads them,
      // asking only about the posts with a creation behind them.
      expect(recipeReferenceCounts).toHaveBeenCalledTimes(1);
      expect(recipeReferenceCounts).toHaveBeenCalledWith(expect.objectContaining({
        postIds: ['creation-listing'],
        ownerUserId: 'user-1',
      }));
    });

    // Review of 2026-10-29: every page of a creator's library asked about its
    // creation posts' inputs, recipe or not.
    it.each([
      ['the compact summary RPC', true],
      ['the bundle select fallback', false],
    ])('asks about the creation’s inputs only for a creation post with a recipe that may share them, through %s', async (_label, rpcEnabled) => {
      compactSummaryRpc.enabled = rpcEnabled;
      postRows.value = [
        ...postRows.value,
        listingPost('creation-listing', '2026-07-05T00:00:00.000Z', { generation_id: 'gen-9', source_kind: 'magicbooklet' }),
        listingPost('creation-kept', '2026-07-06T00:00:00.000Z', { generation_id: 'gen-10', source_kind: 'magicbooklet' }),
      ] as unknown as typeof postRows.value;
      // post-3 is a creation post with no recipe; the stored switch keeps
      // creation-kept's inputs, which only the select fallback can tell.
      bundleRows.value = [
        recipe('creation-listing', { allow_remix: true }),
        recipe('creation-kept', { allow_remix: false }),
        recipe('listing-ready'),
      ];
      const { getOwnerPostList } = await import('@/lib/owner-posts');

      await getOwnerPostList('user-1', { includeArchived: true, visibility: 'all' });

      expect(recipeReferenceCounts).toHaveBeenCalledTimes(1);
      expect(recipeReferenceCounts).toHaveBeenCalledWith(expect.objectContaining({
        postIds: rpcEnabled ? ['creation-kept', 'creation-listing'] : ['creation-listing'],
        ownerUserId: 'user-1',
      }));
    });

    it('asks nothing about the creation’s inputs on a page without a recipe', async () => {
      bundleRows.value = [];
      const { getOwnerPostList } = await import('@/lib/owner-posts');

      const posts = await getOwnerPostList('user-1', { includeArchived: true, visibility: 'all' });

      expect(posts.map((post) => post.id)).toContain('post-3');
      expect(recipeReferenceCounts).not.toHaveBeenCalled();
    });

    // Review of 2026-10-29: the editor's read counted the creation's inputs
    // once for its kinds and read them again for the recipe, which the owner's
    // own unlock merges them into.
    it('names the kinds of the recipe the editor reads, the creation’s inputs included, without reading them twice', async () => {
      postRows.value = [
        ...postRows.value,
        listingPost('creation-listing', '2026-07-05T00:00:00.000Z', { generation_id: 'gen-9', source_kind: 'magicbooklet' }),
      ] as unknown as typeof postRows.value;
      bundleRows.value = [recipe('creation-listing', { allow_remix: true })];
      const bundles = await import('@/lib/post-resource-bundles-server');
      // A mocked module outlives resetModules, so its spy holds earlier tests' calls.
      vi.mocked(bundles.getPostResourceBundleDetailByPostId).mockClear().mockResolvedValueOnce({
        accessMode: 'paid',
        summary: '',
        previewText: 'Includes the prompt.',
        priceUsdCents: 900,
        salesCount: 2,
        freeUnlockCount: 0,
        retiredAt: null,
        allowRemix: true,
        resourceKinds: ['prompt', 'files', 'remix'],
        lockedPreview: { itemCounts: { prompt: 1, reference_image: 2 }, resourceKinds: ['prompt', 'files', 'remix'] },
        resources: {
          allowRemix: true,
          items: [
            { id: 'prompt-1', type: 'prompt', title: 'Prompt', textContent: 'A warm golden hour portrait.' },
            { type: 'reference_image', title: 'Image input', storagePath: 'generation_inputs/user-1/gen-9/00-reference-image.png' },
            { type: 'reference_image', title: 'Image input', storagePath: 'generation_inputs/user-1/gen-9/01-reference-image.png' },
          ],
        },
      } as never);
      const { getOwnerPostDetail } = await import('@/lib/owner-posts');

      const post = await getOwnerPostDetail('creation-listing', 'user-1');

      expect(post?.bundle?.resourceKinds).toEqual(['prompt', 'files', 'remix']);
      expect(post?.resourceBundleInput.resources?.items?.map((item) => item.title)).toEqual(['Prompt']);
      expect(recipeReferenceCounts).not.toHaveBeenCalled();
      expect(bundles.getPostResourceBundleDetailByPostId).toHaveBeenCalledTimes(1);
    });

    // The review of phase 2, finding 10: Studio and Your Sales named Remix on the listing of a post
    // whose creator turned "Allow remixes" off, and graded the listing with it: the list read had no
    // switch, and a stored switch or a Remix link among the items added Remix all the same.
    it.each([
      ['the compact summary RPC', true],
      ['the bundle select fallback', false],
    ])('names no Remix on the listing of a post whose creator turned remixes off, through %s', async (_label, rpcEnabled) => {
      compactSummaryRpc.enabled = rpcEnabled;
      postRows.value = [
        ...postRows.value,
        listingPost('closed-creation', '2026-07-05T00:00:00.000Z', { generation_id: 'gen-9', source_kind: 'magicbooklet', remixes_allowed: false }),
        listingPost('closed-link', '2026-07-06T00:00:00.000Z', { remixes_allowed: false }),
        listingPost('open-creation', '2026-07-07T00:00:00.000Z', { generation_id: 'gen-10', source_kind: 'magicbooklet' }),
      ] as unknown as typeof postRows.value;
      bundleRows.value = [
        recipe('closed-creation', { allow_remix: true }),
        recipe('closed-link', {
          resource_items: [
            { id: 'prompt-1', type: 'prompt', title: 'Prompt', textContent: 'A warm golden hour portrait with soft rim light.' },
            { id: 'link-1', type: 'remix_link', title: 'Remix link', externalUrl: 'https://example.com/remix' },
          ],
        }),
        recipe('open-creation'),
      ];
      const { getOwnerPostList } = await import('@/lib/owner-posts');

      const listings = await getOwnerPostList('user-1', { includeArchived: true, visibility: 'all', listingsOnly: true });
      const kindsOf = (postId: string) => listings.find((post) => post.id === postId)?.bundle?.resourceKinds;

      expect(kindsOf('closed-creation')).toEqual(['prompt']);
      expect(kindsOf('closed-link')).toEqual(['prompt']);
      expect(kindsOf('open-creation')).toEqual(['prompt', 'remix']);
    });

    // Owner, 2026-11-17 ("Yes, hide it"): a post with no creation has nothing to remix, so Studio and
    // Your Sales name and grade its listing with no Remix, as the marketplace lists it, whatever its
    // stored switch or a Remix access item among its items says. A text post's stays as it was.
    it.each([
      ['the compact summary RPC', true],
      ['the bundle select fallback', false],
    ])('names no Remix on the listing of a post with no creation, through %s', async (_label, rpcEnabled) => {
      compactSummaryRpc.enabled = rpcEnabled;
      postRows.value = [
        ...postRows.value,
        listingPost('upload-switch-on', '2026-07-05T00:00:00.000Z'),
        listingPost('upload-access', '2026-07-06T00:00:00.000Z'),
        listingPost('text-switch-on', '2026-07-07T00:00:00.000Z', { post_format: 'text', category: 'text', source_kind: 'manual' }),
      ] as unknown as typeof postRows.value;
      bundleRows.value = [
        recipe('upload-switch-on', { allow_remix: true }),
        recipe('upload-access', {
          resource_items: [
            { id: 'prompt-1', type: 'prompt', title: 'Prompt', textContent: 'A warm golden hour portrait with soft rim light.' },
            { id: 'access-1', type: 'remix_access', title: 'Remix access' },
          ],
        }),
        recipe('text-switch-on', { allow_remix: true }),
      ];
      const { getOwnerPostList } = await import('@/lib/owner-posts');

      const listings = await getOwnerPostList('user-1', { includeArchived: true, visibility: 'all', listingsOnly: true });
      const kindsOf = (postId: string) => listings.find((post) => post.id === postId)?.bundle?.resourceKinds;

      expect(kindsOf('upload-switch-on')).toEqual(['prompt']);
      expect(kindsOf('upload-access')).toEqual(['prompt']);
      expect(kindsOf('text-switch-on')).toEqual(['prompt', 'remix']);
    });

    // Review of #853: such a recipe of a Remix link alone holds the creator's link, which the
    // marketplace lists (the database counts every labelled item); with no Remix among its kinds it
    // was graded as holding nothing. One of a Remix access mark or the stored switch alone holds
    // nothing now, and its creator is not told to add a remix permission, which such a post can't.
    it.each([
      ['the compact summary RPC', true],
      ['the bundle select fallback', false],
    ])('grades a recipe of a Remix link alone on a post with no creation as listable, through %s', async (_label, rpcEnabled) => {
      compactSummaryRpc.enabled = rpcEnabled;
      postRows.value = [
        ...postRows.value,
        listingPost('upload-link', '2026-07-05T00:00:00.000Z'),
        listingPost('upload-access', '2026-07-06T00:00:00.000Z'),
        listingPost('upload-switch', '2026-07-07T00:00:00.000Z'),
      ] as unknown as typeof postRows.value;
      bundleRows.value = [
        recipe('upload-link', {
          prompt_text: null,
          resource_items: [{ id: 'link-1', type: 'remix_link', title: 'Remix link', externalUrl: 'https://example.com/remix' }],
        }),
        recipe('upload-access', {
          prompt_text: null,
          resource_items: [{ id: 'access-1', type: 'remix_access', title: 'Remix access' }],
        }),
        recipe('upload-switch', { prompt_text: null, allow_remix: true }),
      ];
      const { getOwnerPostList } = await import('@/lib/owner-posts');

      const listings = await getOwnerPostList('user-1', { includeArchived: true, visibility: 'all', listingsOnly: true });
      const bundleOf = (postId: string) => listings.find((post) => post.id === postId)?.bundle;

      expect(bundleOf('upload-link')).toMatchObject({ resourceKinds: [], quality: { eligible: true, message: null } });
      for (const postId of ['upload-access', 'upload-switch']) {
        expect(bundleOf(postId), postId).toMatchObject({
          resourceKinds: [],
          quality: { eligible: false, message: 'Attach at least one useful prompt, workflow, file, or note.' },
        });
      }
    });

    it('names no Remix on the editor’s own read of such a post, whatever its unlock counts', async () => {
      postRows.value = [
        ...postRows.value,
        listingPost('closed-link', '2026-07-06T00:00:00.000Z', { remixes_allowed: false }),
      ] as unknown as typeof postRows.value;
      bundleRows.value = [recipe('closed-link')];
      const bundles = await import('@/lib/post-resource-bundles-server');
      vi.mocked(bundles.getPostResourceBundleDetailByPostId).mockClear().mockResolvedValueOnce({
        accessMode: 'paid',
        summary: '',
        previewText: 'Includes the prompt.',
        priceUsdCents: 900,
        salesCount: 2,
        freeUnlockCount: 0,
        retiredAt: null,
        allowRemix: false,
        lockedPreview: { itemCounts: { prompt: 1, remix_link: 1 }, resourceKinds: ['prompt'] },
        resources: {
          allowRemix: false,
          items: [
            { id: 'prompt-1', type: 'prompt', title: 'Prompt', textContent: 'A warm golden hour portrait.' },
            { id: 'link-1', type: 'remix_link', title: 'Remix link', externalUrl: 'https://example.com/remix' },
          ],
        },
      } as never);
      const { getOwnerPostDetail } = await import('@/lib/owner-posts');

      const post = await getOwnerPostDetail('closed-link', 'user-1');

      expect(post?.bundle?.resourceKinds).toEqual(['prompt']);
      expect(post?.remixesAllowed).toBe(false);
    });

    it('reads no free unlocks through the select fallback, which serves a database older than the column', async () => {
      compactSummaryRpc.enabled = false;
      bundleRows.value = [recipe('listing-ready', { sales_count: 2, free_unlock_count: 5 })];
      const { getOwnerPostList } = await import('@/lib/owner-posts');

      const listings = await getOwnerPostList('user-1', { includeArchived: true, visibility: 'all', listingsOnly: true });

      expect(listings.find((post) => post.id === 'listing-ready')?.bundle).toMatchObject({ salesCount: 2, freeUnlockCount: 0 });
    });

    it('pages through posts with a recipe only, newest first', async () => {
      const { getOwnerPostList } = await import('@/lib/owner-posts');
      const everything = { includeArchived: true, visibility: 'all' as const };

      const listings = await getOwnerPostList('user-1', { ...everything, listingsOnly: true });
      const secondPage = await getOwnerPostList('user-1', { ...everything, listingsOnly: true, limit: 2, offset: 1 });
      const allPosts = await getOwnerPostList('user-1', everything);

      expect(listings.map((post) => post.id)).toEqual(['listing-deleted', 'listing-flagged', 'listing-ready']);
      expect(secondPage.map((post) => post.id)).toEqual(['listing-flagged', 'listing-ready']);
      expect(allPosts.map((post) => post.id)).toEqual([
        'plain-post',
        'listing-deleted',
        'listing-flagged',
        'listing-ready',
        'post-3',
        'post-2',
        'post-1',
      ]);
    });

    it.each([
      ['the compact summary RPC', true],
      ['the bundle select fallback', false],
    ])('carries moderation, the listing check, retirement and the tombstone through %s', async (_label, rpcEnabled) => {
      compactSummaryRpc.enabled = rpcEnabled;
      const { getOwnerPostList } = await import('@/lib/owner-posts');

      const listings = await getOwnerPostList('user-1', { includeArchived: true, visibility: 'all', listingsOnly: true });
      const byId = new Map(listings.map((post) => [post.id, post]));

      expect(byId.get('listing-ready')).toMatchObject({
        tombstonedAt: null,
        bundle: {
          resourceKinds: ['prompt'],
          reviewStatus: 'visible',
          quality: { eligible: true, message: null },
          retiredAt: null,
        },
      });
      expect(byId.get('listing-flagged')?.bundle).toMatchObject({
        reviewStatus: 'flagged',
        quality: {
          eligible: false,
          message: 'Publish a visible public post before listing this recipe in the marketplace.',
        },
      });
      expect(byId.get('listing-deleted')).toMatchObject({
        tombstonedAt: deletedAt,
        bundle: { status: 'draft', retiredAt: deletedAt, quality: { eligible: false } },
      });
    });

    it('grades with the web sell page\'s display title and seller identity', async () => {
      // An untitled recipe shows as "Recipe" on the dashboard and passes there;
      // a generated handle is the identity issue it names.
      bundleRows.value = [recipe('listing-ready', { title: '  ' })];
      const { getOwnerPostList } = await import('@/lib/owner-posts');

      const [titled] = await getOwnerPostList('user-1', { listingsOnly: true });
      sellerProfile.value = { username: 'creator-1a2b3c4d', display_name: null, avatar_url: null };
      const [unclaimed] = await getOwnerPostList('user-1', { listingsOnly: true });

      expect(titled.bundle?.quality).toEqual({ eligible: true, message: null });
      expect(unclaimed.bundle?.quality).toEqual({
        eligible: false,
        message: 'Choose a custom handle and add your display name before publishing a recipe.',
      });
    });

    it('reports the check unknown, not failed, when the seller profile cannot be read', async () => {
      sellerProfile.error = new Error('profiles unavailable');
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { getOwnerPostList } = await import('@/lib/owner-posts');

      const listings = await getOwnerPostList('user-1', { includeArchived: true, listingsOnly: true });

      expect(listings.map((post) => post.bundle?.quality)).toEqual([null, null, null]);
      expect(listings.map((post) => post.bundle?.reviewStatus)).toEqual(['visible', 'flagged', 'visible']);
      consoleError.mockRestore();
    });

    it('serves listingsOnly=1 on the owner posts route with paging and fields intact', async () => {
      compactSummaryRpc.enabled = true;
      const { listOwnerPostsForRoute } = await import('@/lib/owner-post-list-route-service');

      const result = await listOwnerPostsForRoute({
        userId: 'user-1',
        searchParams: new URLSearchParams({
          scope: 'owner',
          listingsOnly: '1',
          includeArchived: 'true',
          visibility: 'all',
          limit: '2',
        }),
      });

      expect(result).toMatchObject({
        ok: true,
        pageInfo: { hasMore: true, limit: 2, nextOffset: 2, offset: 0 },
      });
      if (!result.ok) return;
      expect(result.posts).toMatchObject([
        { id: 'listing-deleted', tombstonedAt: deletedAt, bundle: { retiredAt: deletedAt } },
        { id: 'listing-flagged', bundle: { reviewStatus: 'flagged', quality: { eligible: false } } },
      ]);
    });
  });
});
