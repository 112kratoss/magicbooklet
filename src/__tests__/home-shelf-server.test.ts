import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { GenerationModelDescriptor } from '@/lib/generation-model-catalog';
import type { ShowcaseFeedItem, ShowcaseMediaItem } from '@/lib/showcase';

const getShowcaseFeedItemsByPostIdsMock = vi.fn();
const loadReferralProgramTermsMock = vi.fn();
const loadPublishedGenerationModelCatalogMock = vi.fn();
const quotePublishedGenerationModelMock = vi.fn();
const loadViewerRelationsMock = vi.fn();
const loadBlockedCreatorIdsMock = vi.fn();
const unstableCacheOptions = vi.hoisted(() => [] as Array<{ tags?: string[] }>);
const logBackendErrorMock = vi.fn();
const tableResults = new Map<string, unknown>();
const tableReads: string[] = [];
const tableCalls: Array<{ table: string; method: string; args: unknown[] }> = [];
const pinsMock = vi.hoisted(() => ({ pins: [] as Array<{ postId: string }>, earn: false }));

vi.mock('next/cache', () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown, _keys: string[], options: { tags?: string[] }) => {
    unstableCacheOptions.push(options);
    return fn;
  },
}));

vi.mock('@/lib/backend-logger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/backend-logger')>()),
  logBackendError: (...args: unknown[]) => logBackendErrorMock(...args),
}));

vi.mock('@/lib/showcase-feed', () => ({
  getShowcaseFeedItemsByPostIds: (options: unknown) => getShowcaseFeedItemsByPostIdsMock(options),
}));

vi.mock('@/lib/referral-route-service', () => ({
  loadReferralProgramTerms: () => loadReferralProgramTermsMock(),
}));

vi.mock('@/lib/showcase-feed-personalization', () => ({
  loadViewerRelations: (options: unknown) => loadViewerRelationsMock(options),
}));

vi.mock('@/lib/moderation-service', () => ({
  loadBlockedCreatorIds: (options: unknown) => loadBlockedCreatorIdsMock(options),
}));

vi.mock('@/lib/generation-model-catalog-store', () => ({
  loadPublishedGenerationModelCatalog: (options: unknown) => loadPublishedGenerationModelCatalogMock(options),
  quotePublishedGenerationModel: (input: unknown, options: unknown) => quotePublishedGenerationModelMock(input, options),
}));

vi.mock('@/lib/home-shelf-lineup', () => ({
  get HOME_SHELF_PINS() { return pinsMock.pins; },
  get HOME_SHELF_EARN_CARD_ENABLED() { return pinsMock.earn; },
}));

/**
 * A stand-in for the service client: each table answers what the test put in
 * `tableResults`, whatever filters the loader chains onto it, which it keeps in
 * `tableCalls`.
 */
vi.mock('@/lib/server-helpers', () => ({
  createServiceClient: () => ({
    from: (table: string) => {
      tableReads.push(table);
      const result = () => tableResults.get(table) ?? { data: null, error: null };
      const builder: Record<string, unknown> = {
        maybeSingle: () => Promise.resolve(result()),
        then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => (
          Promise.resolve(result()).then(resolve, reject)
        ),
      };
      for (const method of ['select', 'in', 'eq', 'is', 'or', 'order', 'limit']) {
        builder[method] = (...args: unknown[]) => {
          tableCalls.push({ table, method, args });
          return builder;
        };
      }
      return builder;
    },
  }),
}));

function media(overrides: Partial<ShowcaseMediaItem> = {}): ShowcaseMediaItem {
  return {
    id: 'media-1',
    url: 'https://cdn.example.test/source.mp4',
    previewUrl: 'https://cdn.example.test/poster.webp',
    feedStreamUrl: 'https://cdn.example.test/stream.mp4',
    mediaKind: 'video',
    contentType: 'video/mp4',
    originalName: null,
    width: 720,
    height: 1280,
    durationSeconds: 6,
    sortOrder: 0,
    ...overrides,
  };
}

function post(id: string, overrides: Partial<ShowcaseFeedItem> = {}): ShowcaseFeedItem {
  return {
    id,
    mediaUrl: null,
    mediaKind: 'video',
    mediaItems: [media()],
    model: 'Fallback model name',
    title: `Creation ${id}`,
    prompt: '',
    body: '',
    category: 'video',
    postFormat: 'media',
    saveCount: 0,
    remixCount: 0,
    commentCount: 0,
    createdAt: '2026-10-25T00:00:00.000Z',
    creator: { id: `creator-${id}`, username: 'magicbooklet', name: 'Magicbooklet Team', avatar: null },
    sourceKind: 'magicbooklet',
    sourceTool: null,
    generationId: `gen-${id}`,
    asset: null,
    canRemix: true,
    remixCapability: 'public',
    remixTarget: 'video',
    ...overrides,
  } as ShowcaseFeedItem;
}

function generation(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id: `gen-${id}`,
    model: 'grok-imagine-video',
    share_input_media_for_remix: false,
    workflow_settings: { model: 'grok-imagine-video' },
    ...overrides,
  };
}

function descriptor(id: string, kind: 'image' | 'video' | 'motion', displayName: string): GenerationModelDescriptor {
  return {
    id,
    kind,
    displayName,
    controls: [
      { key: 'duration', type: 'integer', label: 'Duration', min: 1, max: 15, step: 1, defaultValue: 5 },
      { key: 'sound', type: 'boolean', label: 'Sound', defaultValue: false },
      { key: 'resolution', type: 'choice', label: 'Resolution', options: [], defaultValue: '480p' },
    ],
  } as unknown as GenerationModelDescriptor;
}

const MODELS = [
  descriptor('grok-imagine-video', 'video', 'Grok Imagine'),
  descriptor('nano-banana-2', 'image', 'Nano Banana 2'),
  descriptor('kling-3.0-motion', 'motion', 'Kling 3.0 Motion'),
];
const BOTH_CATALOGS = async () => ({ web: MODELS, mobile: MODELS });

/** The feed's read of a viewer's relations, as `loadViewerRelations` answers it. */
function relations(overrides: Partial<Record<'blockedCreatorIds' | 'hiddenCreatorIds' | 'hiddenPostIds' | 'reportedPostIds', string[]>> = {}) {
  return {
    viewerUserId: 'user-2',
    followingCreatorIds: new Set<string>(),
    blockedCreatorIds: new Set(overrides.blockedCreatorIds ?? []),
    hiddenCreatorIds: new Set(overrides.hiddenCreatorIds ?? []),
    hiddenPostIds: new Set(overrides.hiddenPostIds ?? []),
    reportedPostIds: new Set(overrides.reportedPostIds ?? []),
  };
}

describe('buildHomeShelfCreations', () => {
  beforeEach(() => {
    vi.resetModules();
    quotePublishedGenerationModelMock.mockReset();
    tableResults.clear();
  });

  it('prices each card from the settings its remix opens with', async () => {
    const { buildHomeShelfCreations } = await import('@/lib/home-shelf-server');
    quotePublishedGenerationModelMock.mockResolvedValue({ costCredits: 15 });

    const creations = await buildHomeShelfCreations([{ postId: 'boat' }], {
      getPosts: async () => [post('boat')],
      loadGenerations: async () => [generation('boat', {
        workflow_settings: {
          model: 'grok-imagine-video',
          duration: 6,
          sound: false,
          resolution: '480p',
          referenceImageUrls: ['https://cdn.example.test/creator-input.png'],
          // Some generations keep a copy under `settings`: one that says the same is no conflict.
          settings: { duration: 6, resolution: '480p' },
        },
      })],
      loadCatalogs: BOTH_CATALOGS,
      loadWelcomeCredits: async () => 25,
    });

    expect(quotePublishedGenerationModelMock).toHaveBeenCalledWith({
      kind: 'video',
      modelId: 'grok-imagine-video',
      settings: expect.objectContaining({ duration: 6, sound: false, resolution: '480p' }),
    }, { platform: 'web' });
    // The creator's inputs stay theirs: the remix opens without them.
    expect(quotePublishedGenerationModelMock.mock.calls[0][0].settings).not.toHaveProperty('referenceImageUrls');
    expect(creations).toHaveLength(1);
    expect(creations[0]).toMatchObject({
      id: 'boat',
      modelName: 'Grok Imagine',
      price: { kind: 'credits', credits: 15 },
      fitsWelcomeCredits: true,
    });
    expect(creations[0].post.id).toBe('boat');
  });

  it('prices motion by clip length without asking the quote', async () => {
    const { buildHomeShelfCreations } = await import('@/lib/home-shelf-server');

    const creations = await buildHomeShelfCreations([{ postId: 'dance' }], {
      getPosts: async () => [post('dance', { category: 'video', creationMode: 'motion', remixTarget: 'motion' })],
      loadGenerations: async () => [generation('dance', { model: 'kling-3.0', workflow_settings: { model: 'kling-3.0-motion' } })],
      loadCatalogs: BOTH_CATALOGS,
      loadWelcomeCredits: async () => 25,
    });

    expect(quotePublishedGenerationModelMock).not.toHaveBeenCalled();
    expect(creations[0]).toMatchObject({
      tool: 'motion',
      modelName: 'Kling 3.0 Motion',
      price: { kind: 'clip-length' },
      fitsWelcomeCredits: false,
      makeHref: '/create-motion?remix=gen-dance&remixPost=dance',
    });
  });

  it.each([
    ['a number stored as text, which the app opens at the default', { duration: '10' }],
    ['a boolean stored as text, which the web would send on as text', { sound: 'true' }],
    ['a copy under settings that says otherwise, which the app reads first', { duration: 6, settings: { duration: 10 } }],
    ['a value only under settings, which the web never reads', { settings: { duration: 10 } }],
  ])('shows no price for %s', async (_case, values) => {
    const { buildHomeShelfCreations } = await import('@/lib/home-shelf-server');
    quotePublishedGenerationModelMock.mockResolvedValue({ costCredits: 15 });

    const creations = await buildHomeShelfCreations([{ postId: 'boat' }], {
      getPosts: async () => [post('boat')],
      loadGenerations: async () => [generation('boat', {
        workflow_settings: { model: 'grok-imagine-video', ...values },
      })],
      loadCatalogs: BOTH_CATALOGS,
      loadWelcomeCredits: async () => 25,
    });

    expect(quotePublishedGenerationModelMock).not.toHaveBeenCalled();
    expect(creations[0]).toMatchObject({ modelName: 'Grok Imagine', price: null, fitsWelcomeCredits: false });
  });

  it('shows no price when the creator shared their inputs, which the editor prices', async () => {
    const { buildHomeShelfCreations } = await import('@/lib/home-shelf-server');
    quotePublishedGenerationModelMock.mockResolvedValue({ costCredits: 7 });

    const creations = await buildHomeShelfCreations([{ postId: 'boat' }], {
      getPosts: async () => [post('boat')],
      loadGenerations: async () => [generation('boat', { share_input_media_for_remix: true })],
      loadCatalogs: BOTH_CATALOGS,
      loadWelcomeCredits: async () => 25,
    });

    expect(quotePublishedGenerationModelMock).not.toHaveBeenCalled();
    expect(creations[0]).toMatchObject({ price: null, fitsWelcomeCredits: false });
  });

  it('leaves out a post with no saved recipe, whose editor would open on its default model', async () => {
    const { buildHomeShelfCreations } = await import('@/lib/home-shelf-server');

    const creations = await buildHomeShelfCreations([{ postId: 'template' }], {
      getPosts: async () => [post('template')],
      // Template outputs are saved with empty settings; the row's model column is the provider's.
      loadGenerations: async () => [generation('template', { model: 'seedance-2-fast', workflow_settings: {} })],
      loadCatalogs: BOTH_CATALOGS,
      loadWelcomeCredits: async () => 25,
    });

    expect(creations).toEqual([]);
  });

  it('leaves out a model either client cannot run', async () => {
    const { buildHomeShelfCreations } = await import('@/lib/home-shelf-server');
    quotePublishedGenerationModelMock.mockResolvedValue({ costCredits: 10 });
    const loadGenerations = async () => [generation('boat')];

    const webOnly = await buildHomeShelfCreations([{ postId: 'boat' }], {
      getPosts: async () => [post('boat')],
      loadGenerations,
      loadCatalogs: async () => ({ web: MODELS, mobile: MODELS.filter((model) => model.id !== 'grok-imagine-video') }),
      loadWelcomeCredits: async () => 25,
    });
    const retired = await buildHomeShelfCreations([{ postId: 'boat' }], {
      getPosts: async () => [post('boat')],
      loadGenerations,
      loadCatalogs: async () => ({ web: [], mobile: [] }),
      loadWelcomeCredits: async () => 25,
    });

    expect(webOnly).toEqual([]);
    expect(retired).toEqual([]);
  });

  it('shows no price when the quote refuses, rather than a wrong one', async () => {
    const { buildHomeShelfCreations } = await import('@/lib/home-shelf-server');
    quotePublishedGenerationModelMock.mockRejectedValue(new Error('Some model settings are no longer available.'));

    const creations = await buildHomeShelfCreations([{ postId: 'boat' }], {
      getPosts: async () => [post('boat')],
      loadGenerations: async () => [generation('boat')],
      loadCatalogs: BOTH_CATALOGS,
      loadWelcomeCredits: async () => 25,
    });

    expect(creations[0].price).toBeNull();
    expect(creations[0].fitsWelcomeCredits).toBe(false);
  });

  it('keeps pin order, drops pins that no longer qualify, and reads each post once', async () => {
    const { buildHomeShelfCreations } = await import('@/lib/home-shelf-server');
    quotePublishedGenerationModelMock.mockResolvedValue({ costCredits: 10 });
    const getPosts = vi.fn(async () => [
      post('c'),
      post('a'),
      post('locked', { remixCapability: 'unlock_required' }),
    ]);

    const creations = await buildHomeShelfCreations(
      [{ postId: 'a' }, { postId: 'gone' }, { postId: 'locked' }, { postId: 'c' }, { postId: 'a' }],
      {
        getPosts,
        loadGenerations: async () => [generation('a'), generation('c'), generation('locked')],
        loadCatalogs: BOTH_CATALOGS,
        loadWelcomeCredits: async () => null,
      },
    );

    expect(getPosts).toHaveBeenCalledWith(['a', 'gone', 'locked', 'c']);
    expect(creations.map((creation) => creation.id)).toEqual(['a', 'c']);
  });

  it('still builds the shelf when the welcome program cannot be read', async () => {
    const { buildHomeShelfCreations } = await import('@/lib/home-shelf-server');
    quotePublishedGenerationModelMock.mockResolvedValue({ costCredits: 7 });

    const creations = await buildHomeShelfCreations([{ postId: 'boat' }], {
      getPosts: async () => [post('boat')],
      loadGenerations: async () => [generation('boat')],
      loadCatalogs: BOTH_CATALOGS,
      loadWelcomeCredits: async () => { throw new Error('credit_grant_programs is unavailable'); },
    });

    expect(creations[0].price).toEqual({ kind: 'credits', credits: 7 });
    expect(creations[0].fitsWelcomeCredits).toBe(false);
  });

  // Owner, 2026-12-21: "same tool should be first , then trending items". The posts trending
  // this week lead, one per creator, and the pins fill what they leave.
  describe('with posts trending this week', () => {
    const byCreator = (id: string, creatorId: string, overrides: Partial<ShowcaseFeedItem> = {}) => post(id, {
      creator: { id: creatorId, username: creatorId, name: creatorId, avatar: null },
      ...overrides,
    } as Partial<ShowcaseFeedItem>);

    it('leads with them, best first and one per creator, then fills with the pins, reading each post once', async () => {
      const { buildHomeShelfCreations } = await import('@/lib/home-shelf-server');
      quotePublishedGenerationModelMock.mockResolvedValue({ costCredits: 10 });
      const getPosts = vi.fn(async () => [
        byCreator('pin-1', 'cy'),
        byCreator('hot-2', 'ana'),
        byCreator('hot-1', 'ana'),
        byCreator('warm', 'ben'),
      ]);

      const creations = await buildHomeShelfCreations([{ postId: 'pin-1' }, { postId: 'warm' }], {
        loadTrendingPostIds: async () => ['hot-1', 'warm', 'hot-2'],
        getPosts,
        loadGenerations: async () => ['pin-1', 'hot-1', 'hot-2', 'warm'].map((id) => generation(id)),
        loadCatalogs: BOTH_CATALOGS,
        loadWelcomeCredits: async () => null,
      });

      expect(getPosts).toHaveBeenCalledTimes(1);
      expect(getPosts).toHaveBeenCalledWith(['hot-1', 'warm', 'hot-2', 'pin-1']);
      expect(creations.map((creation) => creation.id)).toEqual(['hot-1', 'warm', 'pin-1']);
    });

    it('gives a trending post no badge, and a pin its own even where it is trending', async () => {
      const { buildHomeShelfCreations } = await import('@/lib/home-shelf-server');
      quotePublishedGenerationModelMock.mockResolvedValue({ costCredits: 10 });

      const creations = await buildHomeShelfCreations([{ postId: 'launch', badge: 'new-model' }], {
        loadTrendingPostIds: async () => ['hot', 'launch'],
        getPosts: async () => [post('hot'), post('launch')],
        loadGenerations: async () => [generation('hot'), generation('launch')],
        loadCatalogs: BOTH_CATALOGS,
        loadWelcomeCredits: async () => null,
      });

      expect(creations.map((creation) => [creation.id, creation.badge])).toEqual([['hot', null], ['launch', 'new-model']]);
    });

    it('holds a trending post to every check a pin is held to', async () => {
      const { buildHomeShelfCreations } = await import('@/lib/home-shelf-server');
      quotePublishedGenerationModelMock.mockResolvedValue({ costCredits: 10 });

      const creations = await buildHomeShelfCreations([{ postId: 'pin' }], {
        loadTrendingPostIds: async () => ['locked', 'nsfw', 'untitled', 'no-recipe', 'gone', 'fine'],
        getPosts: async () => [
          post('locked', { remixCapability: 'unlock_required' }),
          post('nsfw', { isNsfw: true } as Partial<ShowcaseFeedItem>),
          post('untitled', { title: '   ' }),
          post('no-recipe'),
          post('fine'),
          post('pin'),
        ],
        loadGenerations: async () => [
          generation('locked'),
          generation('nsfw'),
          generation('untitled'),
          generation('no-recipe', { workflow_settings: {} }),
          generation('fine'),
          generation('pin'),
        ],
        loadCatalogs: BOTH_CATALOGS,
        loadWelcomeCredits: async () => null,
      });

      expect(creations.map((creation) => creation.id)).toEqual(['fine', 'pin']);
    });

    it('falls back to the pins when the trending read fails, and logs it', async () => {
      const { buildHomeShelfCreations } = await import('@/lib/home-shelf-server');
      quotePublishedGenerationModelMock.mockResolvedValue({ costCredits: 10 });
      logBackendErrorMock.mockClear();

      const creations = await buildHomeShelfCreations([{ postId: 'pin' }], {
        loadTrendingPostIds: async () => { throw new Error('post_feed_stats is unavailable'); },
        getPosts: async () => [post('pin')],
        loadGenerations: async () => [generation('pin')],
        loadCatalogs: BOTH_CATALOGS,
        loadWelcomeCredits: async () => null,
      });

      expect(creations.map((creation) => creation.id)).toEqual(['pin']);
      expect(logBackendErrorMock).toHaveBeenCalledWith('home_shelf_trending_load_failed', expect.anything());
    });

    // The review of PR 1134: the feed's own count holds only the reports made from a feed card, so
    // the build asks the moderation queue about every report, wherever it was made.
    describe('a trending post with a report waiting in the moderation queue', () => {
      it('is left out, the pins are not asked about, and the post is never read', async () => {
        const { buildHomeShelfCreations } = await import('@/lib/home-shelf-server');
        quotePublishedGenerationModelMock.mockResolvedValue({ costCredits: 10 });
        const loadOpenReportPostIds = vi.fn(async () => new Set(['reported']));
        const getPosts = vi.fn(async () => [post('fine'), post('pin')]);

        const creations = await buildHomeShelfCreations([{ postId: 'pin' }], {
          loadTrendingPostIds: async () => ['reported', 'fine'],
          loadOpenReportPostIds,
          getPosts,
          loadGenerations: async () => [generation('fine'), generation('pin')],
          loadCatalogs: BOTH_CATALOGS,
          loadWelcomeCredits: async () => null,
        });

        expect(loadOpenReportPostIds).toHaveBeenCalledWith(['reported', 'fine']);
        expect(getPosts).toHaveBeenCalledWith(['fine', 'pin']);
        expect(creations.map((creation) => creation.id)).toEqual(['fine', 'pin']);
      });

      it('leaves the pins alone when the reports cannot be read, and logs it', async () => {
        const { buildHomeShelfCreations } = await import('@/lib/home-shelf-server');
        quotePublishedGenerationModelMock.mockResolvedValue({ costCredits: 10 });
        logBackendErrorMock.mockClear();

        const creations = await buildHomeShelfCreations([{ postId: 'pin' }], {
          loadTrendingPostIds: async () => ['fine'],
          loadOpenReportPostIds: async () => { throw new Error('post_reports is unavailable'); },
          getPosts: async () => [post('fine'), post('pin')],
          loadGenerations: async () => [generation('fine'), generation('pin')],
          loadCatalogs: BOTH_CATALOGS,
          loadWelcomeCredits: async () => null,
        });

        expect(creations.map((creation) => creation.id)).toEqual(['pin']);
        expect(logBackendErrorMock).toHaveBeenCalledWith('home_shelf_trending_load_failed', expect.anything());
      });

      it('is not asked about where nothing is trending', async () => {
        const { buildHomeShelfCreations } = await import('@/lib/home-shelf-server');
        quotePublishedGenerationModelMock.mockResolvedValue({ costCredits: 10 });
        const loadOpenReportPostIds = vi.fn(async () => new Set<string>());

        await buildHomeShelfCreations([{ postId: 'pin' }], {
          loadTrendingPostIds: async () => [],
          loadOpenReportPostIds,
          getPosts: async () => [post('pin')],
          loadGenerations: async () => [generation('pin')],
          loadCatalogs: BOTH_CATALOGS,
          loadWelcomeCredits: async () => null,
        });

        expect(loadOpenReportPostIds).not.toHaveBeenCalled();
      });
    });

    // A free recipe on a version of someone's paid recipe is never given away (owner, 2026-11-05),
    // so its card would open a creator with nothing restored. Pins were kept clear of it by hand;
    // trending posts are chosen by no one, so the build asks.
    describe('a post whose remix comes with a free recipe', () => {
      const freeRecipe = { accessMode: 'free', allowRemix: true, priceUsdCents: 0 } as NonNullable<ShowcaseFeedItem['asset']>;
      const withFreeRecipe = (id: string) => post(id, { canRemix: false, remixCapability: 'unlock_required', asset: freeRecipe });
      const shelf = (loadPaidVersionPostIds: (ids: string[]) => Promise<Set<string>>) => ({
        loadTrendingPostIds: async () => ['paid-version', 'free-original', 'open'],
        getPosts: async () => [withFreeRecipe('paid-version'), withFreeRecipe('free-original'), post('open'), post('pin')],
        loadPaidVersionPostIds,
        loadGenerations: async () => ['paid-version', 'free-original', 'open', 'pin'].map((id) => generation(id)),
        loadCatalogs: BOTH_CATALOGS,
        loadWelcomeCredits: async () => null,
      });

      it("is left out when it is a version of someone's paid recipe, and only those posts are asked about", async () => {
        const { buildHomeShelfCreations } = await import('@/lib/home-shelf-server');
        quotePublishedGenerationModelMock.mockResolvedValue({ costCredits: 10 });
        const loadPaidVersionPostIds = vi.fn(async () => new Set(['paid-version']));

        const creations = await buildHomeShelfCreations([{ postId: 'pin' }], shelf(loadPaidVersionPostIds));

        expect(loadPaidVersionPostIds).toHaveBeenCalledWith(['paid-version', 'free-original']);
        expect(creations.map((creation) => creation.id)).toEqual(['free-original', 'open', 'pin']);
      });

      it('is left out when the terms cannot be read, and the read failing is logged', async () => {
        const { buildHomeShelfCreations } = await import('@/lib/home-shelf-server');
        quotePublishedGenerationModelMock.mockResolvedValue({ costCredits: 10 });
        logBackendErrorMock.mockClear();

        const creations = await buildHomeShelfCreations([{ postId: 'pin' }], shelf(async () => {
          throw new Error('posts is unavailable');
        }));

        expect(creations.map((creation) => creation.id)).toEqual(['open', 'pin']);
        expect(logBackendErrorMock).toHaveBeenCalledWith('home_shelf_recipe_terms_load_failed', expect.anything());
      });

      it('asks nothing where no post takes a free recipe', async () => {
        const { buildHomeShelfCreations } = await import('@/lib/home-shelf-server');
        quotePublishedGenerationModelMock.mockResolvedValue({ costCredits: 10 });
        const loadPaidVersionPostIds = vi.fn(async () => new Set<string>());

        await buildHomeShelfCreations([{ postId: 'pin' }], {
          ...shelf(loadPaidVersionPostIds),
          loadTrendingPostIds: async () => ['open'],
          getPosts: async () => [post('open'), post('pin')],
        });

        expect(loadPaidVersionPostIds).not.toHaveBeenCalled();
      });
    });

    it('reads nothing more when there is nothing trending and nothing pinned', async () => {
      const { buildHomeShelfCreations } = await import('@/lib/home-shelf-server');
      const getPosts = vi.fn(async () => []);

      const creations = await buildHomeShelfCreations([], {
        loadTrendingPostIds: async () => [],
        getPosts,
        loadCatalogs: BOTH_CATALOGS,
        loadWelcomeCredits: async () => null,
      });

      expect(creations).toEqual([]);
      expect(getPosts).not.toHaveBeenCalled();
    });
  });
});

describe('loadHomeShelf', () => {
  beforeEach(() => {
    vi.resetModules();
    unstableCacheOptions.length = 0;
    getShowcaseFeedItemsByPostIdsMock.mockReset();
    quotePublishedGenerationModelMock.mockReset();
    quotePublishedGenerationModelMock.mockResolvedValue({ costCredits: 12 });
    loadPublishedGenerationModelCatalogMock.mockReset();
    loadPublishedGenerationModelCatalogMock.mockResolvedValue({ catalog: { models: MODELS } });
    loadReferralProgramTermsMock.mockReset();
    loadReferralProgramTermsMock.mockResolvedValue({ inviterPercent: 5, inviteeFirstPurchasePercent: 5, attributionWindowDays: 30 });
    loadViewerRelationsMock.mockReset();
    loadViewerRelationsMock.mockResolvedValue(relations());
    loadBlockedCreatorIdsMock.mockReset();
    loadBlockedCreatorIdsMock.mockResolvedValue(new Set());
    tableResults.clear();
    tableReads.length = 0;
    tableCalls.length = 0;
    tableResults.set('generations', { data: [generation('a'), generation('b'), generation('c')], error: null });
    tableResults.set('credit_grant_programs', { data: { amount: 25, enabled: true }, error: null });
    pinsMock.pins = [{ postId: 'a' }, { postId: 'b' }, { postId: 'c' }];
    pinsMock.earn = false;
    getShowcaseFeedItemsByPostIdsMock.mockResolvedValue([post('a'), post('b'), post('c')]);
  });

  it('gives a signed-out viewer the creations and no offers, with no full posts', async () => {
    const { loadHomeShelf } = await import('@/lib/home-shelf-server');

    const items = await loadHomeShelf();

    expect(items.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    expect(items.every((item) => !('post' in item))).toBe(true);
    expect(getShowcaseFeedItemsByPostIdsMock).toHaveBeenCalledWith({ postIds: ['a', 'b', 'c'], viewerUserId: null, countryCode: null });
    expect(loadViewerRelationsMock).not.toHaveBeenCalled();
  });

  it("drops a take-down with the feed's own cache tag", async () => {
    await import('@/lib/home-shelf-server');

    expect(unstableCacheOptions[0]?.tags).toEqual(expect.arrayContaining(['showcase-feed:v3']));
  });

  it('treats a guest as signed out for offers, but still keeps its blocks and feed choices', async () => {
    const { loadHomeShelf } = await import('@/lib/home-shelf-server');

    const items = await loadHomeShelf({ viewerUserId: 'guest-1', isAnonymous: true });

    expect(items.every((item) => item.kind === 'creation')).toBe(true);
    expect(loadReferralProgramTermsMock).not.toHaveBeenCalled();
    expect(loadViewerRelationsMock).toHaveBeenCalledWith(expect.objectContaining({ viewerUserId: 'guest-1' }));
  });

  // The creators' "Start from a post" (owner, 2026-10-28): the creations a member's shelf holds,
  // filtered for them as Home's is, with none of the offers, which the canvas never draws.
  it('gives the creators a member\'s creations with their posts, and reads no offers for them', async () => {
    const { loadHomeShelfCreationsWithPosts } = await import('@/lib/home-shelf-server');
    loadViewerRelationsMock.mockResolvedValue(relations({ hiddenPostIds: ['b'] }));
    pinsMock.pins = [{ postId: 'a' }, { postId: 'b' }, { postId: 'c' }, { postId: 'd' }];
    getShowcaseFeedItemsByPostIdsMock.mockResolvedValue([post('a'), post('b'), post('c'), post('d')]);
    tableResults.set('generations', { data: [generation('a'), generation('b'), generation('c'), generation('d')], error: null });

    const creations = await loadHomeShelfCreationsWithPosts({ viewerUserId: 'user-2', isAnonymous: false });

    expect(creations.map((creation) => creation.id)).toEqual(['a', 'c', 'd']);
    expect(creations.every((creation) => creation.kind === 'creation' && creation.post.id === creation.id)).toBe(true);
    expect(loadReferralProgramTermsMock).not.toHaveBeenCalled();
    expect(tableReads).not.toContain('posts');
  });

  // Each creator picks its own tool's first from every creation the shelf may show its viewer
  // (`loadCreatorStartPosts`), so it is handed more than the six Home shows.
  it('gives the creators every creation the shelf may show, past the six Home shows', async () => {
    const { loadHomeShelf, loadHomeShelfCreationsWithPosts } = await import('@/lib/home-shelf-server');
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    pinsMock.pins = ids.map((postId) => ({ postId }));
    getShowcaseFeedItemsByPostIdsMock.mockResolvedValue(ids.map((id) => post(id)));
    tableResults.set('generations', { data: ids.map((id) => generation(id)), error: null });

    const creations = await loadHomeShelfCreationsWithPosts({ viewerUserId: null, isAnonymous: false });
    const home = await loadHomeShelf();

    expect(creations.map((creation) => creation.id)).toEqual(ids);
    expect(home.map((item) => item.id)).toEqual(ids.slice(0, 6));
  });

  describe('the posts trending this week', () => {
    const statsRows = [
      { post_id: 'shared', window_key: '7d', save_count: 1, share_count: 9 },
      { post_id: 'bought', window_key: '7d', purchase_count: 1, save_count: 3 },
      { post_id: 'hot', window_key: '7d', remix_complete_count: 2 },
      { post_id: 'hot', window_key: '24h', remix_complete_count: 1 },
    ];

    beforeEach(() => {
      tableResults.set('post_feed_stats', { data: statsRows, error: null });
      getShowcaseFeedItemsByPostIdsMock.mockResolvedValue(['hot', 'bought', 'a', 'b', 'c'].map((id) => post(id)));
      tableResults.set('generations', { data: ['hot', 'bought', 'a', 'b', 'c'].map((id) => generation(id)), error: null });
    });

    it("lead the pins, read from the feed's counts, and only one someone remixed, bought from or two saved trends", async () => {
      const { loadHomeShelf } = await import('@/lib/home-shelf-server');

      const items = await loadHomeShelf();

      expect(getShowcaseFeedItemsByPostIdsMock).toHaveBeenCalledWith({ postIds: ['hot', 'bought', 'a', 'b', 'c'], viewerUserId: null, countryCode: null });
      expect(items.map((item) => item.id)).toEqual(['hot', 'bought', 'a', 'b', 'c']);
      const statsRead = tableCalls.filter((call) => call.table === 'post_feed_stats');
      expect(statsRead).toEqual(expect.arrayContaining([
        { table: 'post_feed_stats', method: 'in', args: ['window_key', ['24h', '7d']] },
      ]));
      expect(statsRead.filter((call) => call.method === 'order')).toEqual([
        { table: 'post_feed_stats', method: 'order', args: ['remix_complete_count', { ascending: false }] },
        { table: 'post_feed_stats', method: 'order', args: ['purchase_count', { ascending: false }] },
        { table: 'post_feed_stats', method: 'order', args: ['save_count', { ascending: false }] },
        { table: 'post_feed_stats', method: 'order', args: ['post_id', { ascending: true }] },
        { table: 'post_feed_stats', method: 'order', args: ['window_key', { ascending: false }] },
      ]);
    });

    it('asks the moderation queue about every report on them, and leaves out one still waiting there', async () => {
      const { loadHomeShelf } = await import('@/lib/home-shelf-server');
      tableResults.set('post_reports', { data: [{ post_id: 'hot' }], error: null });

      const items = await loadHomeShelf();

      expect(items.map((item) => item.id)).toEqual(['bought', 'a', 'b', 'c']);
      expect(tableCalls.filter((call) => call.table === 'post_reports')).toEqual([
        { table: 'post_reports', method: 'select', args: ['post_id'] },
        { table: 'post_reports', method: 'in', args: ['post_id', ['hot', 'bought']] },
        { table: 'post_reports', method: 'eq', args: ['status', 'open'] },
      ]);
    });

    it('are left out, the pins kept, when the reports cannot be read', async () => {
      const { loadHomeShelf } = await import('@/lib/home-shelf-server');
      tableResults.set('post_reports', { data: null, error: new Error('post_reports is unavailable') });

      const items = await loadHomeShelf();

      expect(items.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    });
  });

  it('is its pins when the feed counts cannot be read', async () => {
    const { loadHomeShelf } = await import('@/lib/home-shelf-server');
    tableResults.set('post_feed_stats', { data: null, error: new Error('post_feed_stats is unavailable') });

    const items = await loadHomeShelf();

    expect(items.map((item) => item.id)).toEqual(['a', 'b', 'c']);
  });

  // The shelf's posts are one build for everyone, so their remix credits name
  // everyone (owner, 2026-11-05): for a member, nobody a block stands between.
  describe('the remix credits its posts carry', () => {
    const credited = (id: string, parentCreatorId: string, originId: string) => ({
      ...post(id),
      remixCredit: {
        parent: { postId: `parent-of-${id}`, title: 'Sunset beach', creator: { id: parentCreatorId, username: `u-${parentCreatorId}` } },
        original: { id: originId, username: `u-${originId}` },
      },
    }) as ShowcaseFeedItem;

    beforeEach(() => {
      getShowcaseFeedItemsByPostIdsMock.mockResolvedValue([credited('a', 'maya', 'cora'), post('b'), post('c')]);
    });

    it('asks about the people they name and leaves out the one blocked', async () => {
      loadBlockedCreatorIdsMock.mockResolvedValue(new Set(['maya']));
      const { loadHomeShelfForApi } = await import('@/lib/home-shelf-server');

      const items = await loadHomeShelfForApi({ viewerUserId: 'user-2', isAnonymous: false }, { withFreeRecipePosts: false });
      const first = items.find((item) => item.id === 'a') as { post: ShowcaseFeedItem };

      expect(loadBlockedCreatorIdsMock).toHaveBeenCalledWith(expect.objectContaining({ viewerUserId: 'user-2', creatorIds: ['maya', 'cora'] }));
      expect(first.post.remixCredit).toEqual({ parent: null, original: { id: 'cora', username: 'u-cora' } });
    });

    it('leaves the credits out when it cannot ask, rather than risk a name', async () => {
      loadBlockedCreatorIdsMock.mockRejectedValue(new Error('user_blocks unavailable'));
      const { loadHomeShelfForApi } = await import('@/lib/home-shelf-server');

      const items = await loadHomeShelfForApi({ viewerUserId: 'user-2', isAnonymous: false }, { withFreeRecipePosts: false });
      const first = items.find((item) => item.id === 'a') as { post: ShowcaseFeedItem };

      expect(first.post).not.toHaveProperty('remixCredit');
    });

    it('asks nothing for a signed-out reader, who gets no full posts', async () => {
      const { loadHomeShelf } = await import('@/lib/home-shelf-server');
      await loadHomeShelf();
      expect(loadBlockedCreatorIdsMock).not.toHaveBeenCalled();
    });
  });

  it('asks a member with no public post to post, then to invite', async () => {
    const { loadHomeShelf } = await import('@/lib/home-shelf-server');
    tableResults.set('posts', { data: [], error: null });

    const items = await loadHomeShelf({ viewerUserId: 'user-2', isAnonymous: false });

    expect(items.map((item) => item.id)).toEqual(['a', 'b', 'post', 'c', 'invite']);
  });

  it('offers a member who has posted only Invite while Earn is switched off', async () => {
    const { loadHomeShelf } = await import('@/lib/home-shelf-server');
    tableResults.set('posts', { data: [{ id: 'their-post' }], error: null });

    const items = await loadHomeShelf({ viewerUserId: 'user-2', isAnonymous: false });

    expect(items.map((item) => item.id)).toEqual(['a', 'b', 'c', 'invite']);
  });

  it('keeps the creations when the offers cannot be read', async () => {
    const { loadHomeShelf } = await import('@/lib/home-shelf-server');
    tableResults.set('posts', { data: null, error: new Error('posts is unavailable') });

    const items = await loadHomeShelf({ viewerUserId: 'user-2', isAnonymous: false });

    expect(items.map((item) => item.id)).toEqual(['a', 'b', 'c']);
  });

  it("leaves out a creator the member blocked, and shows no shelf it would leave too short", async () => {
    const { loadHomeShelf } = await import('@/lib/home-shelf-server');
    tableResults.set('posts', { data: [], error: null });
    loadViewerRelationsMock.mockResolvedValue(relations({ blockedCreatorIds: ['creator-b'] }));

    const items = await loadHomeShelf({ viewerUserId: 'user-2', isAnonymous: false });

    expect(items).toEqual([]);
  });

  it('leaves out what the feed leaves out for the viewer, then fills the row from the pins after the sixth', async () => {
    const { loadHomeShelf } = await import('@/lib/home-shelf-server');
    const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    pinsMock.pins = ids.map((postId) => ({ postId }));
    getShowcaseFeedItemsByPostIdsMock.mockResolvedValue(ids.map((id) => post(id)));
    tableResults.set('generations', { data: ids.map((id) => generation(id)), error: null });
    tableResults.set('posts', { data: [{ id: 'their-post' }], error: null });
    loadViewerRelationsMock.mockResolvedValue(relations({
      blockedCreatorIds: ['creator-a'],
      hiddenCreatorIds: ['creator-b'],
      hiddenPostIds: ['c'],
      reportedPostIds: ['d'],
    }));

    const items = await loadHomeShelf({ viewerUserId: 'user-2', isAnonymous: false });

    expect(loadViewerRelationsMock).toHaveBeenCalledWith(expect.objectContaining({
      viewerUserId: 'user-2',
      items: expect.arrayContaining([expect.objectContaining({ id: 'g' })]),
    }));
    expect(items.map((item) => item.id)).toEqual(['e', 'f', 'g', 'invite']);
  });

  it('shows nothing when the viewer cannot be checked, as the feed does', async () => {
    const { loadHomeShelf } = await import('@/lib/home-shelf-server');
    tableResults.set('posts', { data: [], error: null });
    loadViewerRelationsMock.mockResolvedValue(null);

    await expect(loadHomeShelf({ viewerUserId: 'user-2', isAnonymous: false })).resolves.toEqual([]);
  });

  it("fails the app's read instead of answering an empty shelf the edge and the app would keep", async () => {
    const { HomeShelfUnavailableError, loadHomeShelfForApi } = await import('@/lib/home-shelf-server');
    tableResults.set('posts', { data: [], error: null });
    loadViewerRelationsMock.mockResolvedValue(null);

    await expect(loadHomeShelfForApi({ viewerUserId: 'user-2', isAnonymous: false }, { withFreeRecipePosts: false }))
      .rejects.toBeInstanceOf(HomeShelfUnavailableError);

    getShowcaseFeedItemsByPostIdsMock.mockRejectedValue(new Error('posts is unavailable'));
    await expect(loadHomeShelfForApi({ viewerUserId: null, isAnonymous: false }, { withFreeRecipePosts: false }))
      .rejects.toBeInstanceOf(HomeShelfUnavailableError);
  });

  it("reads no member's offers when there is no shelf to put them in", async () => {
    const { loadHomeShelf } = await import('@/lib/home-shelf-server');
    getShowcaseFeedItemsByPostIdsMock.mockResolvedValue([post('a'), post('b')]);

    const items = await loadHomeShelf({ viewerUserId: 'user-2', isAnonymous: false });

    expect(items).toEqual([]);
    expect(tableReads).not.toContain('posts');
    expect(loadReferralProgramTermsMock).not.toHaveBeenCalled();
    expect(loadViewerRelationsMock).not.toHaveBeenCalled();
  });

  it('renders no shelf when the posts cannot be read', async () => {
    const { loadHomeShelf } = await import('@/lib/home-shelf-server');
    getShowcaseFeedItemsByPostIdsMock.mockRejectedValue(new Error('posts is unavailable'));

    await expect(loadHomeShelf({ viewerUserId: 'user-2', isAnonymous: false })).resolves.toEqual([]);
  });

  // Owner, 2026-11-13: a pinned post whose remix comes with a free recipe is on the web's shelf.
  // The app's shelf keeps it out until the app can take the recipe for someone who signs up from
  // the card: an installed app's guest lands in its creator, which cannot take it yet.
  describe('a pinned post whose remix comes with a free recipe', () => {
    const freeRecipe = { accessMode: 'free', allowRemix: true, priceUsdCents: 0 } as NonNullable<ShowcaseFeedItem['asset']>;
    const withFreeRecipe = (id: string) => post(id, { canRemix: false, remixCapability: 'unlock_required', asset: freeRecipe });

    beforeEach(() => {
      pinsMock.pins = [{ postId: 'free' }, { postId: 'a' }, { postId: 'b' }, { postId: 'c' }];
      tableResults.set('generations', { data: [generation('free'), generation('a'), generation('b'), generation('c')], error: null });
      getShowcaseFeedItemsByPostIdsMock.mockResolvedValue([withFreeRecipe('free'), post('a'), post('b'), post('c')]);
    });

    it('is on the shelf the web pages draw, signed out and signed in, in its pinned place', async () => {
      const { loadHomeShelf, loadHomeShelfCreationsWithPosts } = await import('@/lib/home-shelf-server');

      expect((await loadHomeShelf()).map((item) => item.id)).toEqual(['free', 'a', 'b', 'c']);
      const member = await loadHomeShelf({ viewerUserId: 'user-2', isAnonymous: false });
      expect(member.filter((item) => item.kind === 'creation').map((item) => item.id)).toEqual(['free', 'a', 'b', 'c']);
      // The creators' "Start from a post" reads the same shelf.
      const startPosts = await loadHomeShelfCreationsWithPosts({ viewerUserId: 'user-2', isAnonymous: false });
      expect(startPosts.map((creation) => creation.id)).toEqual(['free', 'a', 'b', 'c']);
    });

    it('is left off the shelf the app is sent, for a member, a guest and a signed-out reader alike', async () => {
      const { loadHomeShelfForApi } = await import('@/lib/home-shelf-server');
      const creationIds = async (identity: { viewerUserId: string | null; isAnonymous: boolean }) => (
        (await loadHomeShelfForApi(identity, { withFreeRecipePosts: false })).filter((item) => item.kind === 'creation').map((item) => item.id)
      );

      expect(await creationIds({ viewerUserId: 'user-2', isAnonymous: false })).toEqual(['a', 'b', 'c']);
      expect(await creationIds({ viewerUserId: 'guest-1', isAnonymous: true })).toEqual(['a', 'b', 'c']);
      expect(await creationIds({ viewerUserId: null, isAnonymous: false })).toEqual(['a', 'b', 'c']);
    });

    // The signed-out web page reads through the same throwing read as the app's route, for its
    // cache's sake, and draws the web's shelf: it was left with the app's (2026-11-13, found live).
    it('is on the shelf the signed-out web page reads, which says it draws the web’s', async () => {
      const { loadHomeShelfForApi } = await import('@/lib/home-shelf-server');

      const items = await loadHomeShelfForApi({ viewerUserId: null, isAnonymous: false }, { withFreeRecipePosts: true });

      expect(items.map((item) => item.id)).toEqual(['free', 'a', 'b', 'c']);
    });

    it('does not count toward the app’s shelf: too few other pins and the app draws none', async () => {
      pinsMock.pins = [{ postId: 'free' }, { postId: 'a' }, { postId: 'b' }];
      getShowcaseFeedItemsByPostIdsMock.mockResolvedValue([withFreeRecipe('free'), post('a'), post('b')]);
      const { loadHomeShelf, loadHomeShelfForApi } = await import('@/lib/home-shelf-server');

      expect(await loadHomeShelfForApi({ viewerUserId: null, isAnonymous: false }, { withFreeRecipePosts: false })).toEqual([]);
      expect(await loadHomeShelfForApi({ viewerUserId: 'user-2', isAnonymous: false }, { withFreeRecipePosts: false })).toEqual([]);
      expect((await loadHomeShelf()).map((item) => item.id)).toEqual(['free', 'a', 'b']);
    });
  });

  it('sends the app each creation with its post', async () => {
    const { loadHomeShelfForApi } = await import('@/lib/home-shelf-server');
    tableResults.set('posts', { data: [], error: null });

    const items = await loadHomeShelfForApi({ viewerUserId: 'user-2', isAnonymous: false }, { withFreeRecipePosts: false });

    expect(items.map((item) => (item.kind === 'creation' ? item.post.id : item.id))).toEqual(['a', 'b', 'post', 'c', 'invite']);
  });
});
