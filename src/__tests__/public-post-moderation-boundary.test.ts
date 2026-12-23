import { beforeEach, describe, expect, it, vi } from 'vitest';

type PostRow = {
  id: string;
  generation_id: string | null;
  visibility: 'public' | 'unlisted' | 'private';
  archived_at: string | null;
  review_status: 'visible' | 'flagged' | 'hidden';
  category: 'image';
  prompt: string | null;
  source_kind: 'magicbooklet';
  user_id: string;
};

const helperMocks = vi.hoisted(() => ({
  createServiceClient: vi.fn(),
  resolveStoredMediaUrl: vi.fn(),
}));
const detailMocks = vi.hoisted(() => ({
  getPostResourceBundleDetailByPostId: vi.fn(),
  loadPostMediaItemsMap: vi.fn(),
}));

vi.mock('@/lib/server-helpers', () => helperMocks);
// The detail read's own neighbours, so it can be read to the end.
vi.mock('@/lib/post-resource-bundles-server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/post-resource-bundles-server')>()),
  getPostResourceBundleDetailByPostId: detailMocks.getPostResourceBundleDetailByPostId,
}));
vi.mock('@/lib/post-media', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/post-media')>()),
  loadPostMediaItemsMap: detailMocks.loadPostMediaItemsMap,
}));

import {
  getPostReferenceForShowcaseId,
  getPublicPostDetail,
} from '@/lib/public-posts';
import {
  findPublicPostReferenceByIdOrGenerationId,
  findRemixablePostReferenceByIdOrGenerationId,
} from '@/lib/posts-server';
import { postgrestSelect } from './fixtures/postgrest-select';

function createServiceClientMock(posts: PostRow[]) {
  const filters: Array<{ column: string; value: unknown; operation: 'eq' | 'in' | 'is' }> = [];

  return {
    filters,
    from(table: string) {
      if (table !== 'posts') {
        throw new Error(`Unexpected table access: ${table}`);
      }

      return {
        select() {
          const localFilters: typeof filters = [];
          const query = {
            eq(column: string, value: unknown) {
              localFilters.push({ column, value, operation: 'eq' });
              filters.push({ column, value, operation: 'eq' });
              return query;
            },
            is(column: string, value: unknown) {
              localFilters.push({ column, value, operation: 'is' });
              filters.push({ column, value, operation: 'is' });
              return query;
            },
            in(column: string, values: unknown[]) {
              localFilters.push({ column, value: values, operation: 'in' });
              filters.push({ column, value: values, operation: 'in' });
              return query;
            },
            async maybeSingle() {
              const rows = posts.filter((row) => localFilters.every((filter) => {
                const actual = (row as unknown as Record<string, unknown>)[filter.column] ?? null;
                if (filter.operation === 'in') {
                  return (filter.value as unknown[]).includes(actual);
                }
                return actual === filter.value;
              }));
              return { data: rows[0] ?? null, error: null };
            },
          };

          return query;
        },
      };
    },
  };
}

describe('public post moderation boundary', () => {
  beforeEach(() => {
    helperMocks.createServiceClient.mockReset();
  });

  it.each(['flagged', 'hidden'] as const)(
    'does not resolve a %s post through detail, redirect, or interaction lookups',
    async (reviewStatus) => {
      const mock = createServiceClientMock([{
        id: 'post-1',
        generation_id: 'gen-1',
        visibility: 'public',
        archived_at: null,
        review_status: reviewStatus,
        category: 'image',
        prompt: 'Ordinary prompt',
        source_kind: 'magicbooklet',
        user_id: 'user-1',
      }]);
      helperMocks.createServiceClient.mockReturnValue(mock);

      await expect(getPublicPostDetail('post-1')).resolves.toBeNull();
      await expect(getPostReferenceForShowcaseId('post-1')).resolves.toBeNull();
      await expect(findPublicPostReferenceByIdOrGenerationId('post-1')).resolves.toBeNull();

      expect(mock.filters).toContainEqual({
        column: 'review_status',
        value: 'visible',
        operation: 'eq',
      });
    },
  );
});

/**
 * The post a remix names (`POST /api/showcase/remix`). A link-only post
 * ("Anyone with the link", owner 2026-12-02) answers to its own id alone: the
 * link is what lets someone in, and a creation id can be learned elsewhere.
 */
describe('the post a remix names', () => {
  const post = (overrides: Partial<PostRow> = {}): PostRow => ({
    id: 'post-1',
    generation_id: 'gen-1',
    visibility: 'public',
    archived_at: null,
    review_status: 'visible',
    category: 'image',
    prompt: null,
    source_kind: 'magicbooklet',
    user_id: 'user-1',
    ...overrides,
  });
  const find = (row: PostRow, id: string) => {
    helperMocks.createServiceClient.mockReturnValue(createServiceClientMock([row]));
    return findRemixablePostReferenceByIdOrGenerationId(id);
  };

  beforeEach(() => {
    helperMocks.createServiceClient.mockReset();
  });

  it('finds a public post by its id or by its creation’s', async () => {
    await expect(find(post(), 'post-1')).resolves.toMatchObject({ id: 'post-1' });
    await expect(find(post(), 'gen-1')).resolves.toMatchObject({ id: 'post-1' });
  });

  it('finds a link-only post by its own id, and not by its creation’s', async () => {
    await expect(find(post({ visibility: 'unlisted' }), 'post-1')).resolves.toMatchObject({ id: 'post-1', visibility: 'unlisted' });
    await expect(find(post({ visibility: 'unlisted' }), 'gen-1')).resolves.toBeNull();
  });

  it.each([
    ['private', { visibility: 'private' }],
    ['archived', { visibility: 'unlisted', archived_at: '2026-12-02T10:00:00.000Z' }],
    ['held for review', { visibility: 'unlisted', review_status: 'flagged' }],
    ['hidden', { visibility: 'unlisted', review_status: 'hidden' }],
  ] as Array<[string, Partial<PostRow>]>)('finds no %s post', async (_label, overrides) => {
    await expect(find(post(overrides), 'post-1')).resolves.toBeNull();
  });
});

// The link is what lets someone into a post shared by link (owner, 2026-12-02), and
// the link names the post. A creation's id can be learned elsewhere (a remix keeps
// the id of what it came from), so the page opens a link-only post by its own id only.
describe('the post a page address names', () => {
  const post = (overrides: Partial<PostRow> = {}): PostRow => ({
    id: 'post-1',
    generation_id: 'gen-1',
    visibility: 'public',
    archived_at: null,
    review_status: 'visible',
    category: 'image',
    prompt: null,
    source_kind: 'magicbooklet',
    user_id: 'user-1',
    ...overrides,
  });
  const open = (row: PostRow, id: string) => {
    helperMocks.createServiceClient.mockReturnValue(createServiceClientMock([row]));
    return getPostReferenceForShowcaseId(id);
  };

  beforeEach(() => {
    helperMocks.createServiceClient.mockReset();
  });

  it('opens a public post by its id or by its creation’s', async () => {
    await expect(open(post(), 'post-1')).resolves.toMatchObject({ id: 'post-1' });
    await expect(open(post(), 'gen-1')).resolves.toMatchObject({ id: 'post-1' });
  });

  it('opens a link-only post by its own id, and not by its creation’s', async () => {
    await expect(open(post({ visibility: 'unlisted' }), 'post-1')).resolves.toMatchObject({ id: 'post-1', visibility: 'unlisted' });
    await expect(open(post({ visibility: 'unlisted' }), 'gen-1')).resolves.toBeNull();
  });
});

describe('public post detail read', () => {
  function postRow(overrides: Record<string, unknown> = {}) {
    return {
      id: 'post-1',
      user_id: 'user-1',
      generation_id: null,
      visibility: 'public',
      output_url: null,
      showcase_asset_path: null,
      prompt: null,
      title: 'Dance loop',
      description: null,
      body: null,
      category: 'video',
      creation_mode: null,
      save_count: 0,
      remix_count: 0,
      share_count: 0,
      share_visit_count: 0,
      comment_count: 0,
      source_kind: 'magicbooklet',
      source_tool: null,
      review_status: 'visible',
      is_nsfw: false,
      created_at: '2026-10-01T00:00:00.000Z',
      post_format: 'media',
      ...overrides,
    };
  }

  /**
   * Answers the post row, and the post's creation when one is given, with only
   * the columns and JSON paths its read asks for, as PostgREST does. The creator
   * read finds nothing. `generationSelects` keeps each select of the creation,
   * and a creation given as an error answers its read with it.
   */
  let generationSelects: string[] = [];
  function useClientFor(
    row: Record<string, unknown>,
    generation: Record<string, unknown> | { error: unknown } | null = null,
    options: { revealedTo?: string; bundle?: Record<string, unknown> } = {},
  ) {
    const client = {
      from(table: string) {
        let selected = '';
        const query = {
          select: (columns: string) => {
            selected = columns;
            if (table === 'generations') generationSelects.push(columns);
            return query;
          },
          eq: () => query,
          is: () => query,
          in: () => query,
          maybeSingle: async () => {
            if (table === 'generations' && generation && 'error' in generation) return { data: null, error: generation.error };
            return {
              data: table === 'posts'
                ? row
                : table === 'generations' && generation
                  ? postgrestSelect(generation as Record<string, unknown>, selected)
                  : table === 'post_resource_bundles' && options.bundle
                    ? postgrestSelect(options.bundle, selected)
                    : null,
              error: null,
            };
          },
        };
        return query;
      },
      // The viewer's reveal of an NSFW post (`hasNsfwReveal`).
      rpc: async (name: string, args: Record<string, unknown>) => (name === 'has_nsfw_reveal'
        ? { data: Boolean(options.revealedTo) && args.p_viewer_id === options.revealedTo, error: null }
        : { data: null, error: { message: `unexpected rpc ${name}` } }),
    };
    helperMocks.createServiceClient.mockReturnValue(client);
  }

  beforeEach(() => {
    generationSelects = [];
    helperMocks.createServiceClient.mockReset();
    detailMocks.getPostResourceBundleDetailByPostId.mockReset().mockResolvedValue(null);
    detailMocks.loadPostMediaItemsMap.mockReset().mockResolvedValue(new Map([[
      'post-1',
      [{ id: 'media-1', url: 'https://cdn.example.com/dance.mp4', mediaKind: 'video', sortOrder: 0 }],
    ]]));
  });

  it('says a motion post is one, which its category alone cannot', async () => {
    useClientFor(postRow({ creation_mode: 'motion' }));
    await expect(getPublicPostDetail('post-1')).resolves.toMatchObject({
      category: 'video',
      creationMode: 'motion',
    });

    useClientFor(postRow());
    await expect(getPublicPostDetail('post-1')).resolves.toMatchObject({ creationMode: null });
  });

  // Owner, 2026-12-23. Its page is the one public read of the whole project; every list reads its cover.
  it('reads a project whole: its cover, its shots in order, and a Remix for as long as one of them has its creation', async () => {
    const shot = (index: number, creation: unknown = { generationId: `gen-${index}` }) => ({
      id: `media-${index}`, url: `https://cdn.example.com/${index}.mp4`, mediaKind: 'video', sortOrder: index, projectRole: 'shot', creation,
    });
    const cut = { id: 'media-0', url: 'https://cdn.example.com/cut.mp4', mediaKind: 'video', sortOrder: 0, projectRole: 'final_cut', project: { shotCount: 2, hasFinalCut: true } };
    const readProject = async (shots: unknown[]) => {
      detailMocks.loadPostMediaItemsMap.mockResolvedValueOnce(new Map([['post-1', [cut, ...shots]]]));
      detailMocks.getPostResourceBundleDetailByPostId.mockResolvedValueOnce({ id: 'bundle-1', accessMode: 'free', allowRemix: true, viewerCanAccess: false, viewerIsOwner: false, lockedPreview: { itemPreviews: [] } });
      return getPublicPostDetail('post-1');
    };
    useClientFor(postRow({ is_project: true }));
    const detail = await readProject([shot(1), shot(2)]);
    expect(detailMocks.loadPostMediaItemsMap).toHaveBeenLastCalledWith(expect.anything(), ['post-1'], { wholeProjects: true });
    expect(detail?.mediaItems.map((media) => media.id)).toEqual(['media-0']);
    expect(detail?.projectShots?.map((media) => media.id)).toEqual(['media-1', 'media-2']);
    // The final cut was made by no one creation: the first shot that has one says a Remix is there.
    expect(detail?.remixCapability).toBe('unlock_required');
    await expect(readProject([shot(1, null), shot(2, null)])).resolves.toMatchObject({ remixCapability: 'none' });

    // A mature project keeps its shots behind the cover with everything else.
    useClientFor(postRow({ is_project: true, is_nsfw: true }));
    const covered = await readProject([shot(1), shot(2)]);
    expect(covered).toMatchObject({ isNsfw: true, nsfwRevealed: false, mediaItems: [] });
    expect(covered?.projectShots).toBeUndefined();
    expect(JSON.stringify(covered)).not.toContain('cdn.example.com');
  });

  it('hands the row\'s NSFW flag to the recipe read, which then need not read posts again', async () => {
    useClientFor(postRow());
    await getPublicPostDetail('post-1', { viewerUserId: 'viewer-1', countryCode: 'IN' });
    expect(detailMocks.getPostResourceBundleDetailByPostId).toHaveBeenCalledWith('post-1', {
      viewerUserId: 'viewer-1',
      countryCode: 'IN',
      isNsfw: false,
      reachedByPostId: true,
    });

    useClientFor(postRow({ is_nsfw: true }));
    await expect(getPublicPostDetail('post-1')).resolves.toMatchObject({ isNsfw: true, nsfwRevealed: false });
    expect(detailMocks.getPostResourceBundleDetailByPostId).toHaveBeenLastCalledWith('post-1', expect.objectContaining({
      isNsfw: true,
    }));
  });

  // The page's metadata draws no teaser, so its read asks for no count of the
  // creation's references; the page itself still gets one.
  it('passes on a read that wants no count of a locked recipe\'s references', async () => {
    useClientFor(postRow());
    await getPublicPostDetail('post-1', { countLockedRecipeReferences: false });
    expect(detailMocks.getPostResourceBundleDetailByPostId).toHaveBeenLastCalledWith('post-1', expect.objectContaining({
      countLockedReferences: false,
    }));

    await getPublicPostDetail('post-1');
    expect(detailMocks.getPostResourceBundleDetailByPostId).toHaveBeenLastCalledWith('post-1', expect.not.objectContaining({
      countLockedReferences: false,
    }));
  });

  // A template's recipe and model are its author's: Studio shows the result's
  // model as `template-workflow`, and the post page said the real one to anyone.
  it.each([
    ['its run', { template_run_id: 'run-1', template_run_step_id: null }],
    ['its step', { template_run_id: null, template_run_step_id: 'step-1' }],
  ])("names a template result's model as Studio does when the creation records %s, and offers no Remix", async (_label, link) => {
    // It stored settings a line could be built from: only the template check keeps them off.
    useClientFor(
      postRow({ generation_id: 'gen-1', category: 'image' }),
      {
        model: 'nano-banana-pro',
        category: 'image',
        workflow_settings: { model: 'nano-banana-pro', aspectRatio: '9:16', resolution: '2K', outputFormat: 'png' },
        ...link,
      },
    );

    const detail = await getPublicPostDetail('post-1');

    expect(detail).toMatchObject({
      model: 'template-workflow',
      canRemix: false,
      remixCapability: 'none',
      remixTarget: null,
      // Its settings are the template author's too.
      generationSetup: [],
    });
    expect(JSON.stringify(detail)).not.toMatch(/nano-banana-pro|9:16|PNG/);
  });

  // Owner's decision, 2026-11-03: a creation's settings are a standard detail of
  // its post, which the page shows under Made with without any unlock.
  describe("the creation's settings", () => {
    const imageCreation = {
      model: 'nano-banana-2',
      category: 'image',
      creation_mode: null,
      template_run_id: null,
      template_run_step_id: null,
      workflow_settings: {
        model: 'nano-banana-2',
        aspectRatio: '9:16',
        resolution: '1K',
        outputFormat: 'jpg',
        googleSearch: false,
        elements: [{ id: 'element-1', displayName: 'Bottle', handle: '@bottle', storagePath: 'uploads/user-1/bottle.png' }],
      },
    };

    it('reads them with the model, in the one read of the creation, and leaves out the model and inputs', async () => {
      useClientFor(postRow({ generation_id: 'gen-1', category: 'image' }), imageCreation);

      const detail = await getPublicPostDetail('post-1');

      // Grounding was off, as on every run now, so it is left out.
      expect(detail?.generationSetup).toEqual([
        { label: 'Aspect ratio', value: '9:16' },
        { label: 'Resolution', value: '1K' },
        { label: 'Output format', value: 'JPG' },
      ]);
      expect(detail?.model).toBe('nano-banana-2');
      expect(JSON.stringify(detail?.generationSetup)).not.toMatch(/model|nano|bottle|input/i);
      // The page and its metadata select the settings' paths, never the whole record.
      expect(generationSelects).toHaveLength(1);
      expect(generationSelects[0]).toContain('workflow_settings->aspectRatio');
      expect(generationSelects[0]).not.toMatch(/workflow_settings(?!->)/);
    });

    it('shows none on an upload, which has no creation, nor on a written post', async () => {
      useClientFor(postRow({ generation_id: null, category: 'image', source_kind: 'external' }));
      await expect(getPublicPostDetail('post-1')).resolves.toMatchObject({ generationSetup: [] });

      useClientFor(postRow({ generation_id: 'gen-1', category: 'image', post_format: 'text', body: 'Notes on the shoot.' }), imageCreation);
      detailMocks.loadPostMediaItemsMap.mockResolvedValue(new Map());
      await expect(getPublicPostDetail('post-1')).resolves.toMatchObject({ postFormat: 'text', generationSetup: [] });
    });

    // [] is a post with none to show: a creation that could not be read is no answer at all.
    it('leaves them out where the creation could not be read', async () => {
      useClientFor(postRow({ generation_id: 'gen-1', category: 'image' }), { error: { code: '57014', message: 'statement timeout' } });

      const detail = await getPublicPostDetail('post-1');

      expect(detail).not.toBeNull();
      expect(detail).not.toHaveProperty('generationSetup');
    });

    it('shows none on a post under its NSFW cover, whose content it describes', async () => {
      useClientFor(postRow({ generation_id: 'gen-1', category: 'image', is_nsfw: true }), imageCreation);

      const detail = await getPublicPostDetail('post-1');

      expect(detail).toMatchObject({ isNsfw: true, nsfwRevealed: false, generationSetup: [] });
      expect(JSON.stringify(detail)).not.toContain('9:16');
    });

    // The reveal route answers the web's gate with this detail, which draws the line as the page does.
    it('shows them to the viewer who revealed the post, and to no one else', async () => {
      useClientFor(postRow({ generation_id: 'gen-1', category: 'image', is_nsfw: true }), imageCreation, { revealedTo: 'viewer-1' });

      await expect(getPublicPostDetail('post-1', { viewerUserId: 'viewer-1', revealNsfw: true })).resolves.toMatchObject({
        nsfwRevealed: true,
        generationSetup: [
          { label: 'Aspect ratio', value: '9:16' },
          { label: 'Resolution', value: '1K' },
          { label: 'Output format', value: 'JPG' },
        ],
      });
      const other = await getPublicPostDetail('post-1', { viewerUserId: 'viewer-2', revealNsfw: true });
      expect(other).toMatchObject({ nsfwRevealed: false, generationSetup: [] });
    });
  });

  /**
   * A post shared by link ("Anyone with the link", owner 2026-12-02) offers its Remix
   * as a public one does, except where the remix gate (`resolveRemixAccess`) would
   * refuse whoever pressed it: a paid recipe is live only on a public post, so one on
   * a link-only post guards nothing yet, and a version of someone's paid recipe is
   * remixed only through a live paid recipe. The page asks the gate's own rule.
   */
  describe('a post shared by link', () => {
    const linkOnly = (overrides: Record<string, unknown> = {}) =>
      postRow({ generation_id: 'gen-1', category: 'image', visibility: 'unlisted', ...overrides });
    const creation = (overrides: Record<string, unknown> = {}) => ({
      model: 'nano-banana-pro',
      template_run_id: null,
      template_run_step_id: null,
      remix_recipe_mode: null,
      ...overrides,
    });

    it('offers its Remix to whoever holds the link', async () => {
      useClientFor(linkOnly(), creation());
      await expect(getPublicPostDetail('post-1', { viewerUserId: 'viewer-1' })).resolves.toMatchObject({
        visibility: 'unlisted',
        canRemix: true,
        remixCapability: 'public',
        remixTarget: 'image',
      });
    });

    it('offers none on a version of a paid recipe, which the gate would refuse', async () => {
      useClientFor(linkOnly(), creation({ remix_recipe_mode: 'paid' }));
      await expect(getPublicPostDetail('post-1', { viewerUserId: 'viewer-1' })).resolves.toMatchObject({
        canRemix: false,
        remixCapability: 'none',
        remixTarget: null,
      });
      // A visitor with no account is told the same before being asked to sign in.
      await expect(getPublicPostDetail('post-1')).resolves.toMatchObject({ canRemix: false, remixCapability: 'none' });
    });

    it('offers none while its paid recipe is not live', async () => {
      useClientFor(linkOnly(), creation(), {
        bundle: { id: 'bundle-1', owner_user_id: 'user-1', status: 'draft', allow_remix: true, access_mode: 'paid', retired_at: null },
      });
      await expect(getPublicPostDetail('post-1', { viewerUserId: 'viewer-1' })).resolves.toMatchObject({
        canRemix: false,
        remixCapability: 'none',
      });
    });

    it.each([
      ['a free recipe still a draft', { status: 'draft', access_mode: 'free', retired_at: null }],
      ['a paid recipe its creator took down', { status: 'retired', access_mode: 'paid', retired_at: '2026-11-30T00:00:00.000Z' }],
    ])('keeps its Remix beside %s', async (_label, bundle) => {
      useClientFor(linkOnly(), creation(), {
        bundle: { id: 'bundle-1', owner_user_id: 'user-1', allow_remix: true, ...bundle },
      });
      await expect(getPublicPostDetail('post-1', { viewerUserId: 'viewer-1' })).resolves.toMatchObject({
        canRemix: true,
        remixCapability: 'public',
      });
    });

    it('keeps its creator’s own Remix, who restores their own creation', async () => {
      useClientFor(linkOnly(), creation({ remix_recipe_mode: 'paid' }));
      await expect(getPublicPostDetail('post-1', { viewerUserId: 'user-1' })).resolves.toMatchObject({
        canRemix: true,
        remixCapability: 'public',
      });
    });

    it('asks nothing more of a public post', async () => {
      const tables: string[] = [];
      useClientFor(postRow({ generation_id: 'gen-1', category: 'image' }), creation());
      const client = helperMocks.createServiceClient.getMockImplementation()!() as { from(table: string): unknown };
      helperMocks.createServiceClient.mockReturnValue({
        ...client,
        from: (table: string) => { tables.push(table); return client.from(table); },
      });
      await getPublicPostDetail('post-1', { viewerUserId: 'viewer-1' });
      expect(tables).not.toContain('post_resource_bundles');
    });
  });

  it("keeps an ordinary creation's model and Remix", async () => {
    useClientFor(
      postRow({ generation_id: 'gen-1', category: 'image' }),
      { model: 'nano-banana-pro', template_run_id: null, template_run_step_id: null },
    );

    await expect(getPublicPostDetail('post-1')).resolves.toMatchObject({
      model: 'nano-banana-pro',
      canRemix: true,
      remixCapability: 'public',
      remixTarget: 'image',
    });
  });
});
