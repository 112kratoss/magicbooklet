import { MULTI_CREATION_RECIPE_STAYS_FREE } from '../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const cacheMocks = vi.hoisted(() => ({
  SHOWCASE_FEED_CACHE_TAG: 'showcase-feed:v2',
  invalidateShowcaseFeedCache: vi.fn(),
  invalidateShowcaseFeedAndRefreshPostPages: vi.fn(async () => {}),
}));

vi.mock('@/lib/showcase-feed-cache', () => cacheMocks);
// Moving a post's media to the private bucket is its own module's business; these
// tests read what the save writes.
vi.mock('@/lib/nsfw-media-security', () => ({ secureNsfwPostMedia: vi.fn(async () => new Map<string, string>()) }));

import {
  getCanonicalPostMediaStoragePath,
  updateOwnerPostForRoute,
  type PostUpdateDependencies,
  type PostUpdateRequestBody,
} from '@/lib/post-update-service';
import type { SourceToolOption } from '@/lib/source-tools';
import { BODY_MAX_LENGTH, TITLE_MAX_LENGTH } from '@/lib/posts-server';
import { PUBLIC_UGC_SAFETY_ERROR } from '@/lib/public-ugc-safety';
import { DefinitiveSupabaseMutationRejection } from '@/lib/upload-byte-admission';

import mobileApiContract from '../../contracts/mobile-api-v1.json';
import {
  REMIX_RECIPE_MUST_BE_PAID,
  REMIX_RECIPE_MUST_BE_PAID_CODE,
  REMIX_RECIPE_STAYS_FREE,
  REMIX_RECIPE_STAYS_FREE_CODE,
} from '../../ugc-mobile/lib/creation-recipe/creation-recipe';

const sourceToolCatalog: SourceToolOption[] = [
  { slug: 'magicbooklet', label: 'magicbooklet', models: [], supportedMediaKinds: ['image', 'video'] },
];

function createSupabaseMock({
  post = {
    id: 'post-1',
    user_id: 'user-1',
    generation_id: null,
    visibility: 'private',
    title: 'Draft post',
    description: null,
    prompt: null,
    body: 'A draft post with an unlock package.',
    category: 'text',
    post_format: 'text',
    source_tool: null,
    source_tool_slug: null,
    source_kind: 'manual',
    archived_at: null,
    showcase_asset_path: null,
    output_url: null,
    review_status: 'visible',
  },
  bundle = {
    id: 'bundle-1',
    access_mode: 'paid',
    status: 'draft',
  },
  postMedia = [] as Array<Record<string, unknown>>,
  purchasedMediaRows = [] as Array<Record<string, unknown>>,
  pendingOrderRows = [] as Array<Record<string, unknown>>,
  downloadedMedia = null as Blob | null,
  stagedInfo = { size: 1024, contentType: 'image/jpeg' } as Record<string, unknown> | null,
  generation = null as Record<string, unknown> | null,
  profiles = [] as Array<Record<string, unknown>>,
  profilesError = null as { message: string } | null,
  creationRows = [] as Array<Record<string, unknown>>,
}: {
  post?: Record<string, unknown> | null;
  bundle?: Record<string, unknown> | null;
  postMedia?: Array<Record<string, unknown>>;
  purchasedMediaRows?: Array<Record<string, unknown>>;
  pendingOrderRows?: Array<Record<string, unknown>>;
  downloadedMedia?: Blob | null;
  /** Storage metadata for the staged object; the authoritative size check. */
  stagedInfo?: Record<string, unknown> | null;
  /** The linked generation row, for generation-backed posts. */
  generation?: Record<string, unknown> | null;
  /** Guest identities and the account each was linked to (`merged_into_user_id`). */
  profiles?: Array<Record<string, unknown>>;
  profilesError?: { message: string } | null;
  /** The creations a post of several holds, as `generations` rows read by id. */
  creationRows?: Array<Record<string, unknown>>;
} = {}) {
  const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const generationUpdates: Array<Record<string, unknown>> = [];
  const uploaded: string[] = [];
  const copied: Array<{ from: string; to: string }> = [];
  const downloads: string[] = [];
  const removals: string[][] = [];
  const client = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let selected: string[] | null = null;
      let generationUpdate: Record<string, unknown> | null = null;
      let creationIds: unknown[] | null = null;
      // As in Postgres, a generation read or write filtered on an owner the
      // row does not have finds nothing.
      const matchesGenerationOwner = () => !('user_id' in filters)
        || (generation?.user_id !== undefined && generation.user_id === filters.user_id);
      const query = {
        select(columns?: string) {
          selected = columns ? columns.split(',').map((column) => column.trim()) : null;
          return query;
        },
        eq(column: string, value: unknown) {
          filters[column] = value;
          // Recorded when made, however the chain ends, and taken back if a
          // filter rules the row out.
          if (generationUpdate && !matchesGenerationOwner()) {
            generationUpdates.splice(generationUpdates.indexOf(generationUpdate), 1);
            generationUpdate = null;
          }
          return query;
        },
        // media_upload_intents bookkeeping after a successful media replace,
        // and the linked generation's exposure flags after a post update.
        update(values?: Record<string, unknown>) {
          if (table === 'generations' && values) {
            generationUpdate = values;
            generationUpdates.push(values);
          }
          return query;
        },
        then(resolve: (value: { data?: unknown; error: { message: string } | null }) => unknown) {
          if (table === 'profiles') {
            return Promise.resolve({
              data: profilesError
                ? null
                : profiles.filter((row) => Object.entries(filters).every(([column, value]) => row[column] === value)),
              error: profilesError,
            }).then(resolve);
          }
          // A post of several creations: its media rows that name a creation, and those
          // creations read by id (`post-creation-items.ts`). Empty for every other post.
          if (table === 'post_media') {
            return Promise.resolve({ data: postMedia.filter((row) => row.generation_id), error: null }).then(resolve);
          }
          if (table === 'generations' && creationIds) {
            return Promise.resolve({ data: creationRows.filter((row) => creationIds?.includes(row.id)), error: null }).then(resolve);
          }
          return Promise.resolve({ error: null }).then(resolve);
        },
        in(column?: string, values?: unknown[]) {
          if (table === 'generations' && column === 'id') creationIds = values ?? [];
          return query;
        },
        limit() {
          return Promise.resolve({
            data: table === 'post_media' ? postMedia.filter((row) => row.generation_id).slice(0, 1) : [],
            error: null,
          });
        },
        not() {
          return query;
        },
        is() {
          return Promise.resolve({ error: null });
        },
        order() {
          return Promise.resolve({
            data: table === 'post_media'
              ? postMedia
              : table === 'post_resource_purchase_media'
                ? purchasedMediaRows
                : table === 'post_resource_bundle_orders'
                  ? pendingOrderRows
                : [],
            error: null,
          });
        },
        maybeSingle() {
          if (table === 'posts') {
            // Only the columns the read asked for, as PostgREST answers.
            return Promise.resolve({
              data: post && selected ? Object.fromEntries(selected.map((column) => [column, post[column]])) : post,
              error: null,
            });
          }

          if (table === 'post_resource_bundles') {
            return Promise.resolve({ data: bundle, error: null });
          }

          if (table === 'generations') {
            const row = matchesGenerationOwner() ? generation : null;
            // Only the columns the read asked for, as PostgREST answers.
            return Promise.resolve({
              data: row && selected ? Object.fromEntries(selected.map((column) => [column, row[column]])) : row,
              error: null,
            });
          }

          return Promise.resolve({ data: null, error: null });
        },
      };

      return query;
    },
    rpc(name: string, args: Record<string, unknown>) {
      rpcCalls.push({ name, args });
      return Promise.resolve({
        data: {
          allowed: true,
          limit: 60,
          remaining: 59,
          retryAfterSeconds: 0,
          resetAt: '2026-06-22T06:30:00.000Z',
        },
        error: null,
      });
    },
    storage: {
      from: vi.fn(() => ({
        info: vi.fn(async () => ({
          data: stagedInfo,
          error: stagedInfo ? null : new Error('missing'),
        })),
        copy: vi.fn(async (from: string, to: string) => {
          copied.push({ from, to });
          return { data: { path: to }, error: null };
        }),
        download: vi.fn(async (storagePath: string) => {
          downloads.push(storagePath);
          return { data: downloadedMedia, error: downloadedMedia ? null : new Error('missing') };
        }),
        upload: vi.fn(async (storagePath: string) => {
          uploaded.push(storagePath);
          return { error: null };
        }),
        remove: vi.fn(async (paths: string[]) => {
          removals.push(paths);
          return { data: paths.map((name) => ({ name })), error: null };
        }),
      })),
    },
  };

  return {
    client: client as unknown as SupabaseClient,
    rpcCalls,
    uploaded,
    copied,
    downloads,
    removals,
    generationUpdates,
  };
}

/** A Blob whose reported size is decoupled from its actual bytes. */
function blobOfSize(sizeBytes: number, type: string): Blob {
  const blob = new Blob(['x'], { type });
  Object.defineProperty(blob, 'size', { value: sizeBytes });
  return blob;
}

/** A recipe as both composers send it: one card, the legacy prompt and notes empty. */
function composerRecipe({
  cardText = 'Soft key light from the left, warm rim light behind.',
  cardDescription = 'The prompt behind the portrait.',
  summary = 'A reusable lighting setup for portraits.',
  previewText = 'Includes the prompt and the light plan.',
}: { cardText?: string; cardDescription?: string; summary?: string; previewText?: string } = {}) {
  return {
    accessMode: 'free' as const,
    summary,
    previewText,
    resources: {
      promptText: null,
      notesMarkdown: null,
      attachments: [],
      allowRemix: false,
      sections: [{
        id: 'card-1',
        title: 'Portrait prompt',
        publicTitle: 'Portrait prompt',
        kind: 'global',
        description: cardDescription,
        sortOrder: 0,
        resourceType: 'prompt',
      }],
      items: [{
        id: 'card-1-item-1',
        type: 'prompt',
        role: 'primary',
        sectionId: 'card-1',
        title: 'Portrait prompt',
        textContent: cardText,
        sortOrder: 0,
        remixUse: 'none',
      }],
    },
  };
}

/** The `post_resource_bundles` row that recipe is stored as. */
function storedRecipeRow(recipe: ReturnType<typeof composerRecipe>) {
  return {
    id: 'bundle-1',
    access_mode: recipe.accessMode,
    status: 'draft',
    sales_count: 0,
    free_unlock_count: 0,
    summary: recipe.summary,
    preview_text: recipe.previewText,
    prompt_text: null,
    notes_markdown: null,
    workflow_share_url: null,
    workflow_snapshot: null,
    attachments: [],
    allow_remix: false,
    price_usd_cents: 0,
    resource_sections: recipe.resources.sections,
    resource_items: recipe.resources.items,
  };
}

describe('updateOwnerPostForRoute', () => {
  beforeEach(() => {
    cacheMocks.invalidateShowcaseFeedCache.mockClear();
    cacheMocks.invalidateShowcaseFeedAndRefreshPostPages.mockClear();
  });

  it('does not let an owner edit or republish a moderated post', async () => {
    const { client } = createSupabaseMock({
      post: {
        id: 'post-1',
        user_id: 'user-1',
        generation_id: null,
        visibility: 'private',
        title: 'Taken down',
        description: null,
        prompt: null,
        body: 'Moderated content',
        category: 'text',
        post_format: 'text',
        source_tool: null,
        source_tool_slug: null,
        source_kind: 'manual',
        archived_at: null,
        showcase_asset_path: null,
        output_url: null,
        review_status: 'hidden',
      },
    });
    const dependencies = {
      listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
      getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
      updatePostWithResourceBundleAtomically: vi.fn(),
      replacePostSourceTools: vi.fn(),
      replacePostMediaItems: vi.fn(),
      createPostMediaPreview: vi.fn(),
    } satisfies PostUpdateDependencies;

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: { visibility: 'public', title: 'Republished' },
      dependencies,
    });

    expect(result).toEqual({
      ok: false,
      status: 409,
      body: { error: 'This post is locked while a moderation decision is in effect.' },
    });
    expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
  });

  // 03-4: deleting a post that has buyers tombstones it (private + archived)
  // and keeps it only for them; both dashboards still offered its editor.
  it('refuses to edit a post its owner deleted while it had buyers', async () => {
    const { client } = createSupabaseMock({
      post: {
        id: 'post-1',
        user_id: 'user-1',
        generation_id: null,
        visibility: 'private',
        title: 'Deleted recipe post',
        description: null,
        prompt: null,
        body: 'Kept for the people who bought it.',
        category: 'text',
        post_format: 'text',
        source_tool: null,
        source_tool_slug: null,
        source_kind: 'manual',
        archived_at: '2026-07-02T00:00:00.000Z',
        tombstoned_at: '2026-07-02T00:00:00.000Z',
        showcase_asset_path: null,
        output_url: null,
        review_status: 'visible',
      },
      bundle: { id: 'bundle-1', access_mode: 'paid', status: 'draft', sales_count: 3 },
    });
    const dependencies = {
      listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
      getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
      updatePostWithResourceBundleAtomically: vi.fn(),
      replacePostSourceTools: vi.fn(),
      replacePostMediaItems: vi.fn(),
      createPostMediaPreview: vi.fn(),
    } satisfies PostUpdateDependencies;

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: { visibility: 'public', title: 'Brought back' },
      dependencies,
    });

    expect(result).toEqual({
      ok: false,
      status: 409,
      body: { error: 'This post was deleted. Buyers keep their copy.', code: 'POST_DELETED' },
    });
    expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
    expect(dependencies.replacePostSourceTools).not.toHaveBeenCalled();
    expect(dependencies.replacePostMediaItems).not.toHaveBeenCalled();
    expect(cacheMocks.invalidateShowcaseFeedCache).not.toHaveBeenCalled();
    expect(cacheMocks.invalidateShowcaseFeedAndRefreshPostPages).not.toHaveBeenCalled();
  });

  it('updates private posts with draft unlock bundles without marketplace quality gating', async () => {
    const { client, rpcCalls } = createSupabaseMock();
    const dependencies = {
      listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
      getMarketplaceQualityErrorForPostBundle: vi.fn(async () => 'Quality gate should not run for private updates.'),
      updatePostWithResourceBundleAtomically: vi.fn(async ({ patch }) => ({
        postId: 'post-1',
        visibility: patch.visibility as 'private',
        bundleId: 'bundle-1',
        bundleStatus: 'draft' as const,
      })),
      replacePostSourceTools: vi.fn(async () => undefined),
      replacePostMediaItems: vi.fn(async () => undefined),
      createPostMediaPreview: vi.fn(async () => null),
    } satisfies PostUpdateDependencies;

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: {
        title: 'Helpful launch proof',
        body: 'A draft post with an unlock package.',
        visibility: 'private',
        resourceBundle: {
          accessMode: 'paid',
          summary: 'A reusable launch prompt for a proof-led product hook.',
          previewText: 'Includes the prompt structure and CTA guidance buyers can reuse.',
          priceUsdCents: 500,
          resources: {
            promptText: 'Use a before and after hook with one product proof frame and a short CTA.',
            attachments: [],
            allowRemix: false,
          },
        },
      },
      dependencies,
    });

    expect(result).toEqual({
      ok: true,
      body: {
        success: true,
        postId: 'post-1',
        visibility: 'private',
        showcasePath: null,
        ownerPath: '/post/post-1/edit',
        resourceBundlePath: '/post/post-1/edit#recipe',
        resourceBundleStatus: 'draft',
        mediaItems: [],
      },
    });
    expect(rpcCalls).toEqual([
      {
        name: 'check_backend_rate_limit',
        args: {
          p_scope: 'post:mutate',
          p_subject_key: 'user-1',
          p_limit: 60,
          p_window_seconds: 600,
        },
      },
    ]);
    expect(dependencies.getMarketplaceQualityErrorForPostBundle).not.toHaveBeenCalled();
    expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
      postId: 'post-1',
      ownerUserId: 'user-1',
      patch: expect.objectContaining({
        title: 'Helpful launch proof',
        body: 'A draft post with an unlock package.',
        visibility: 'private',
        category: 'text',
      }),
      hasBundlePayload: true,
    }));
    // A save that leaves the post private is a removal, whatever the read said:
    // another device may have made it public, its pages drawn, since then.
    expect(cacheMocks.invalidateShowcaseFeedCache).toHaveBeenCalledTimes(1);
    expect(cacheMocks.invalidateShowcaseFeedAndRefreshPostPages).not.toHaveBeenCalled();
  });

  // "Anyone with the link" (owner, 2026-12-02, undoing product decision 12 of
  // 2026-10-17): asked for, unlisted is stored and answered, its page has a
  // path, and a post that holds it keeps it through a save that names none.
  describe('unlisted', () => {
    function createDependencies() {
      return {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        updatePostWithResourceBundleAtomically: vi.fn(async ({ patch }) => ({
          postId: 'post-1',
          visibility: patch.visibility as 'public' | 'unlisted' | 'private',
          bundleId: null,
          bundleStatus: null,
        })),
        replacePostSourceTools: vi.fn(async () => undefined),
        replacePostMediaItems: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
      } satisfies PostUpdateDependencies;
    }

    it('stores and answers a requested unlisted as asked, with the path its link opens', async () => {
      const { client } = createSupabaseMock({ bundle: null });
      const dependencies = createDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { visibility: 'unlisted' },
        dependencies,
      });

      expect(result).toMatchObject({
        ok: true,
        body: { visibility: 'unlisted', showcasePath: '/showcase/post-1' },
      });
      expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
        patch: expect.objectContaining({ visibility: 'unlisted' }),
      }));
      // The request and the answer the contract documents for the app (review finding 15).
      const documented = mobileApiContract.endpoints.updatePost.sharedByLink;
      expect(documented.request).toEqual({ visibility: 'unlisted' });
      expect(result).toMatchObject({ ok: true, body: documented.response });
    });

    // Listed nowhere, so held to none of the listing rules (a claimed handle and
    // a name, a title that is no placeholder, a recipe fit for the marketplace):
    // the safety checks are the ones a post shared by link keeps.
    it('holds a post shared by link to no listing rule', async () => {
      const { client } = createSupabaseMock({ bundle: null });
      const dependencies = {
        ...createDependencies(),
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => 'Finish your creator profile before posting publicly: choose a custom handle and add your display name.'),
      };

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { visibility: 'unlisted' },
        dependencies,
      });

      expect(result).toMatchObject({ ok: true, body: { visibility: 'unlisted' } });
      expect(dependencies.getMarketplaceQualityErrorForPostBundle).not.toHaveBeenCalled();
    });

    it('keeps a post stored unlisted as it is on a save that names no visibility', async () => {
      const { client } = createSupabaseMock({
        post: {
          id: 'post-1',
          user_id: 'user-1',
          generation_id: null,
          visibility: 'unlisted',
          title: 'Old unlisted note',
          description: null,
          prompt: null,
          body: 'Saved before unlisted was dropped.',
          category: 'text',
          post_format: 'text',
          source_tool: null,
          source_tool_slug: null,
          source_kind: 'manual',
          archived_at: null,
          showcase_asset_path: null,
          output_url: null,
          review_status: 'visible',
        },
        bundle: null,
      });
      const dependencies = createDependencies();
      // The RPC answers the visibility the row holds, whether or not the patch named one.
      dependencies.updatePostWithResourceBundleAtomically.mockImplementation(async ({ patch }) => ({
        postId: 'post-1',
        visibility: (patch.visibility ?? 'unlisted') as 'public' | 'unlisted' | 'private',
        bundleId: null,
        bundleStatus: null,
      }));

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { title: 'Old unlisted note, retitled' },
        dependencies,
      });

      expect(result).toMatchObject({ ok: true, body: { visibility: 'unlisted', showcasePath: '/showcase/post-1' } });
      const { patch } = dependencies.updatePostWithResourceBundleAtomically.mock.calls[0][0] as { patch: Record<string, unknown> };
      expect(patch).toMatchObject({ title: 'Old unlisted note, retitled' });
      // Nothing moved it: the save never writes a visibility other than the one it holds.
      expect(patch.visibility ?? 'unlisted').toBe('unlisted');
    });
  });

  // Owner, 2026-11-17: a change that removes nothing refreshes the pages that
  // draw it in the background; a removal still expires every cached page at once.
  describe('the cached public pages a save reaches', () => {
    const textPost = (overrides: Record<string, unknown>) => ({
      id: 'post-1',
      user_id: 'user-1',
      generation_id: null,
      visibility: 'public',
      title: 'Lighting notes',
      description: null,
      prompt: null,
      body: 'Soft key light from the left.',
      category: 'text',
      post_format: 'text',
      source_tool: null,
      source_tool_slug: null,
      source_kind: 'manual',
      archived_at: null,
      showcase_asset_path: null,
      output_url: null,
      review_status: 'visible',
      is_nsfw: false,
      ...overrides,
    });
    function createDependencies() {
      return {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        updatePostWithResourceBundleAtomically: vi.fn(async ({ patch }) => ({
          postId: 'post-1',
          visibility: patch.visibility as 'public' | 'unlisted' | 'private',
          bundleId: null,
          bundleStatus: null,
        })),
        replacePostSourceTools: vi.fn(async () => undefined),
        replacePostMediaItems: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
      } satisfies PostUpdateDependencies;
    }
    async function save(post: Record<string, unknown>, body: PostUpdateRequestBody) {
      const { client } = createSupabaseMock({ post, bundle: null });
      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body,
        dependencies: createDependencies(),
      });
      expect(result.ok).toBe(true);
      return client;
    }

    // Its cached cards drew the old title: the feeds expire at once (review of #918),
    // the post's own pages still refresh in the background.
    it('has the feeds drawn again at once when an edit changes the title of a public post', async () => {
      const client = await save(textPost({}), { visibility: 'public', title: 'Lighting notes, revised' });

      expect(cacheMocks.invalidateShowcaseFeedAndRefreshPostPages.mock.calls).toEqual([[client, {
        postId: 'post-1',
        generationId: null,
        creatorId: 'user-1',
        arrived: false,
        feedTextChanged: true,
      }]]);
      expect(cacheMocks.invalidateShowcaseFeedCache).not.toHaveBeenCalled();
    });

    it('refreshes everything in the background when an edit restates every word a card draws', async () => {
      const client = await save(textPost({ remixes_allowed: true }), {
        visibility: 'public',
        title: 'Lighting notes',
        body: 'Soft key light from the left.',
      });

      expect(cacheMocks.invalidateShowcaseFeedAndRefreshPostPages.mock.calls).toEqual([[client, {
        postId: 'post-1',
        generationId: null,
        creatorId: 'user-1',
        arrived: false,
      }]]);
    });

    // A private post had no card: its new words reach the feeds in the background.
    it('refreshes in the background when a private post is made public with a new title', async () => {
      await save(textPost({ visibility: 'private' }), { visibility: 'public', title: 'Lighting notes, revised' });

      expect(cacheMocks.invalidateShowcaseFeedAndRefreshPostPages).toHaveBeenCalledWith(
        expect.anything(),
        expect.not.objectContaining({ feedTextChanged: true }),
      );
    });

    it('drops the not-found of a private post made public at once, and refreshes the rest in the background', async () => {
      await save(textPost({ visibility: 'private' }), { visibility: 'public' });

      expect(cacheMocks.invalidateShowcaseFeedAndRefreshPostPages).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
        postId: 'post-1',
        arrived: true,
      }));
      expect(cacheMocks.invalidateShowcaseFeedCache).not.toHaveBeenCalled();
    });

    it('expires every cached page at once when a public post is made private', async () => {
      await save(textPost({}), { visibility: 'private' });

      expect(cacheMocks.invalidateShowcaseFeedCache).toHaveBeenCalledTimes(1);
      expect(cacheMocks.invalidateShowcaseFeedAndRefreshPostPages).not.toHaveBeenCalled();
    });

    // The public copies of a post's uploaded media (post-media-public-copies.ts).
    describe('the public copies of its uploaded media', () => {
      async function saveWithCopies(
        post: Record<string, unknown>,
        body: PostUpdateRequestBody,
        copies: {
          sync?: PostUpdateDependencies['syncPostMediaPublicCopies'];
          removeQueued?: PostUpdateDependencies['removeQueuedPostMediaPublicCopies'];
        } = {},
      ) {
        const order: string[] = [];
        const syncPostMediaPublicCopies = vi.fn(copies.sync ?? (async () => {
          order.push('sync');
          return { begun: 0, committed: 0, refused: 0, failed: 0 };
        }));
        const removeQueuedPostMediaPublicCopies = vi.fn(copies.removeQueued ?? (async () => {
          order.push('remove');
          return { due: 0, held: 0, released: 0, removed: 0, served: 0, gone: 0, rescheduled: 0, stuck: 0 };
        }));
        const { client } = createSupabaseMock({ post, bundle: null });
        const result = await updateOwnerPostForRoute({
          adminSupabase: client,
          ownerUserId: 'user-1',
          postId: 'post-1',
          body,
          dependencies: { ...createDependencies(), syncPostMediaPublicCopies, removeQueuedPostMediaPublicCopies },
        });
        return { result, client, order, syncPostMediaPublicCopies, removeQueuedPostMediaPublicCopies };
      }

      it('makes what a post kept public is missing, then removes what the save queued, before the answer', async () => {
        const { result, client, order, syncPostMediaPublicCopies, removeQueuedPostMediaPublicCopies } = await saveWithCopies(
          textPost({}),
          { visibility: 'public', title: 'Lighting notes, revised' },
        );

        expect(result.ok).toBe(true);
        // Sync first: it takes back the queued copies of media a gallery save kept.
        expect(order).toEqual(['sync', 'remove']);
        expect(syncPostMediaPublicCopies).toHaveBeenCalledWith(client, 'post-1');
        expect(removeQueuedPostMediaPublicCopies).toHaveBeenCalledWith(client, { postId: 'post-1' });
      });

      it('removes the copies of a post made private, and makes none', async () => {
        const { result, order, syncPostMediaPublicCopies } = await saveWithCopies(textPost({}), { visibility: 'private' });

        expect(result.ok).toBe(true);
        expect(syncPostMediaPublicCopies).not.toHaveBeenCalled();
        expect(order).toEqual(['remove']);
      });

      it('answers the committed save when the copies can be neither made nor removed', async () => {
        const { result } = await saveWithCopies(textPost({}), { visibility: 'public' }, {
          sync: async () => { throw new Error('storage unavailable'); },
          removeQueued: async () => { throw new Error('storage unavailable'); },
        });

        expect(result.ok).toBe(true);
      });
    });
  });

  // A post of several creations (its media rows name them; the post links none itself). Max
  // review of PR 1156: no test reached these guards, and `resourceBundle: null` passed the
  // "stays free" one and was stored as no recipe.
  describe('a post of several creations', () => {
    const POST = '5a5a5a5a-0000-4000-8000-000000000001';
    const groupPost = {
      id: POST,
      user_id: 'user-1',
      generation_id: null,
      visibility: 'private',
      title: 'Two takes',
      description: null,
      prompt: null,
      body: null,
      category: 'image',
      post_format: 'media',
      source_tool: 'magicbooklet',
      source_tool_slug: 'magicbooklet',
      source_kind: 'magicbooklet',
      archived_at: null,
      showcase_asset_path: `private-posts/${POST}/0/a.png`,
      output_url: null,
      review_status: 'visible',
      is_nsfw: false,
    };
    const postMedia: Array<Record<string, unknown>> = [
      { id: 'media-row-1', post_id: POST, generation_id: 'gen-1', media_key: 'media-1', sort_order: 0 },
      { id: 'media-row-2', post_id: POST, generation_id: 'gen-2', media_key: 'media-2', sort_order: 1 },
    ];
    const creationRows = [
      { id: 'gen-1', prompt: ' the first creation’s prompt ' },
      { id: 'gen-2', prompt: 'the second creation’s prompt' },
    ];

    async function save(
      body: Record<string, unknown>,
      creations: Array<Record<string, unknown>> = creationRows,
      stored: Record<string, unknown> = {},
      projectSaveError?: Error,
    ) {
      const { client } = createSupabaseMock({
        post: { ...groupPost, ...stored },
        bundle: { id: 'bundle-1', access_mode: 'free', status: 'draft' },
        postMedia,
        creationRows: creations,
        profiles: [{ id: 'user-1', username: 'maker', display_name: 'Maker' }],
      });
      const updatePostWithResourceBundleAtomically = vi.fn(async () => ({
        postId: POST, visibility: 'public' as const, bundleId: 'bundle-1', bundleStatus: 'published' as const,
      }));
      const savePostProjectAtomically = vi.fn(async () => {
        if (projectSaveError) throw projectSaveError;
        return { postId: POST, visibility: 'public' as const, bundleId: 'bundle-1', bundleStatus: 'published' as const, mediaIds: [] };
      });
      const checkPostContent = vi.fn(async () => ({ sexual: false, minors: false, checked: true, configured: true }));
      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: POST,
        body,
        dependencies: {
          listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
          getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
          savePostProjectAtomically,
          updatePostWithResourceBundleAtomically,
          replacePostSourceTools: vi.fn(async () => undefined),
          replacePostMediaItems: vi.fn(async () => undefined),
          createPostMediaPreview: vi.fn(async () => null),
          checkPostContent,
        },
      });
      return { result, checkPostContent, savePostProjectAtomically, updatePostWithResourceBundleAtomically };
    }

    it.each([
      ['a paid recipe', { accessMode: 'paid', priceUsdCents: 500, resources: { items: [] } }],
      ['no recipe', { accessMode: 'none' }],
      ['a null recipe, which is read as none', null],
    ])('refuses %s: its recipe stays free', async (_name, resourceBundle) => {
      const { result, updatePostWithResourceBundleAtomically } = await save({ title: 'Two takes', resourceBundle });
      expect(result).toMatchObject({ ok: false, status: 400, body: { error: MULTI_CREATION_RECIPE_STAYS_FREE, field: 'resourceBundle' } });
      expect(updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
    });

    it('saves its words alone, with the recipe left as it is', async () => {
      const { result, updatePostWithResourceBundleAtomically } = await save({ title: 'Two takes, renamed', body: 'How they were made.' });
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
      expect(updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
        patch: expect.objectContaining({ title: 'Two takes, renamed', body: 'How they were made.' }),
      }));
    });

    // The second review, finding 2: the take-down question was asked of a creation's own post
    // going on show and never of the post of several itself.
    it('is not put on show while an operator has one of its creations removed', async () => {
      const removed = [creationRows[0], { ...creationRows[1], moderation_removed_at: '2026-12-20T00:00:00Z' }];
      const { result, updatePostWithResourceBundleAtomically } = await save({ visibility: 'public' }, removed);
      expect(result).toMatchObject({ ok: false, status: 400, body: { code: 'CREATION_TAKEN_DOWN_ELSEWHERE' } });
      expect(updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
      // Its words can still be changed while it stays private.
      const renamed = await save({ title: 'Two takes, renamed', visibility: 'private' }, removed);
      expect(renamed.result, JSON.stringify(renamed.result)).toMatchObject({ ok: true });
    });

    // The third review, finding 7. The question was asked only of a post leaving private, and of
    // any save that named no visibility, which the content check holds as a public save.
    it('is not taken from a link to public while one of its creations is removed', async () => {
      const removed = [creationRows[0], { ...creationRows[1], moderation_removed_at: '2026-12-20T00:00:00Z' }];
      const { result, updatePostWithResourceBundleAtomically } = await save({ visibility: 'public' }, removed, { visibility: 'unlisted' });
      expect(result).toMatchObject({ ok: false, status: 400, body: { code: 'CREATION_TAKEN_DOWN_ELSEWHERE' } });
      expect(updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
    });

    it('is asked nothing by a save that leaves it where it is: one that names no visibility, or the one it has', async () => {
      const removed = [creationRows[0], { ...creationRows[1], moderation_removed_at: '2026-12-20T00:00:00Z' }];
      const unnamed = await save({ title: 'Two takes, renamed' }, removed);
      expect(unnamed.result, JSON.stringify(unnamed.result)).toMatchObject({ ok: true });
      const sameLink = await save({ title: 'Two takes, renamed', visibility: 'unlisted' }, removed, { visibility: 'unlisted' });
      expect(sameLink.result, JSON.stringify(sameLink.result)).toMatchObject({ ok: true });
    });

    describe('that is a project', () => {
      const project = { is_project: true };

      // An installed app reads a project as its cover alone, and echoes that with every edit of
      // its words. Taken as sent, a new title would have dropped every shot and prompt.
      it('changes its words and nothing it holds, whatever an older editor echoes back', async () => {
        const { result, updatePostWithResourceBundleAtomically } = await save({
          title: 'Part 1, renamed',
          mediaItems: [{ existingId: 'media-row-1', mediaKey: 'media-1' }],
          resourceBundle: { accessMode: 'none' },
        }, creationRows, project);
        expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
        const [saved] = updatePostWithResourceBundleAtomically.mock.calls[0] as unknown as [Record<string, unknown>];
        expect(saved).toMatchObject({ patch: expect.objectContaining({ title: 'Part 1, renamed' }), hasBundlePayload: false });
        expect(saved).not.toHaveProperty('mediaItems');
      });

      // Its editor goes back to the project's page, which must not be the one from before the save.
      it('has its own page drawn again at once, as no other post’s edit does', async () => {
        const refreshed = cacheMocks.invalidateShowcaseFeedAndRefreshPostPages;
        refreshed.mockClear();
        await save({ title: 'Part 1, renamed' }, creationRows, { ...project, visibility: 'public' });
        expect(refreshed).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ authorReturnsToPage: true }));
        refreshed.mockClear();
        await save({ title: 'Two takes, renamed' }, creationRows, { visibility: 'public' });
        expect(refreshed).toHaveBeenCalledWith(expect.anything(), expect.not.objectContaining({ authorReturnsToPage: true }));
      });

      it('is read with its shots’ titles when it is put on show, and refused for one', async () => {
        postMedia[0]!.shot_title = 'The arrival';
        const { checkPostContent } = await save({ visibility: 'public' }, creationRows, project);
        expect(checkPostContent).toHaveBeenCalledWith(expect.objectContaining({ texts: expect.arrayContaining(['The arrival']) }));
        postMedia[0]!.shot_title = 'go kill yourself';
        const { result } = await save({ visibility: 'public' }, creationRows, project);
        expect(result).toMatchObject({ ok: false, status: 400, body: { field: 'shotTitles' } });
        postMedia[0]!.shot_title = null;
      });

      // A shot added by another request while this one was checking the project would have gone on
      // show unread.
      it('goes on show with the shots that were read, or not at all', async () => {
        const opened = await save({ visibility: 'public' }, creationRows, project);
        expect(opened.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
        expect(opened.savePostProjectAtomically).toHaveBeenCalledWith(expect.objectContaining({
          baseMediaIds: ['media-row-1', 'media-row-2'],
          items: [expect.objectContaining({ id: 'media-row-1' }), expect.objectContaining({ id: 'media-row-2' })],
          patch: expect.objectContaining({ visibility: 'public' }),
        }));
        const moved = new DefinitiveSupabaseMutationRejection({ message: 'PROJECT_CHANGED', code: 'P0001' }, 400);
        const { result } = await save({ visibility: 'public' }, creationRows, project, moved);
        expect(result).toMatchObject({ ok: false, status: 409, body: { code: 'PROJECT_CHANGED' } });
        // One already on show had each shot read when it was added.
        const shown = await save({ title: 'Part 1, renamed' }, creationRows, { ...project, visibility: 'public' });
        expect(shown.savePostProjectAtomically).not.toHaveBeenCalled();
        expect(shown.updatePostWithResourceBundleAtomically).toHaveBeenCalledTimes(1);
      });
    });

    it('is read with each creation’s prompt when it is put on show', async () => {
      const { result, checkPostContent } = await save({ visibility: 'public' });
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
      expect(checkPostContent).toHaveBeenCalledWith(expect.objectContaining({
        texts: expect.arrayContaining(['the first creation’s prompt', 'the second creation’s prompt']),
      }));
    });
  });

  // Owner, 2026-11-30 (`post-content-moderation`): a creator cannot uncover a post
  // OpenAI rates sexual, nor make a private one public uncovered.
  describe('the post content check', () => {
    const textPost = {
      id: 'post-1',
      user_id: 'user-1',
      generation_id: null,
      visibility: 'public',
      title: 'Lighting notes',
      description: null,
      prompt: null,
      body: 'Soft key light from the left.',
      category: 'text',
      post_format: 'text',
      source_tool: null,
      source_tool_slug: null,
      source_kind: 'manual',
      archived_at: null,
      showcase_asset_path: null,
      output_url: null,
      review_status: 'visible',
      is_nsfw: true,
    };

    async function save(body: Record<string, unknown>, sexual: boolean, post: Record<string, unknown> = textPost) {
      const { client } = createSupabaseMock({ post, bundle: null });
      const updatePostWithResourceBundleAtomically = vi.fn(async () => ({
        postId: 'post-1', visibility: 'public' as const, bundleId: null, bundleStatus: null,
      }));
      const checkPostContent = vi.fn(async () => ({ sexual, minors: false, checked: true, configured: true }));
      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body,
        dependencies: {
          listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
          getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
          updatePostWithResourceBundleAtomically,
          replacePostSourceTools: vi.fn(async () => undefined),
          replacePostMediaItems: vi.fn(async () => undefined),
          createPostMediaPreview: vi.fn(async () => null),
          checkPostContent,
        },
      });
      return { result, checkPostContent, updatePostWithResourceBundleAtomically };
    }

    it('keeps a sexual post mature when its creator turns mature off', async () => {
      const { result, updatePostWithResourceBundleAtomically } = await save({ isNsfw: false }, true);
      expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
      expect(updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
        patch: expect.objectContaining({ is_nsfw: true }),
      }));
    });

    it('lets a creator turn mature off a post that is not sexual', async () => {
      const { updatePostWithResourceBundleAtomically } = await save({ isNsfw: false }, false);
      expect(updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
        patch: expect.objectContaining({ is_nsfw: false }),
      }));
    });

    it('reads only the words of a retitled post already on show, and nothing of an untouched one', async () => {
      const shown = { ...textPost, is_nsfw: false };
      const retitled = await save({ title: 'Lighting notes, revised' }, false, shown);
      expect(retitled.checkPostContent).toHaveBeenCalledWith(expect.objectContaining({
        texts: expect.arrayContaining(['Lighting notes, revised']),
      }));
      expect(retitled.checkPostContent).not.toHaveBeenCalledWith(expect.objectContaining({ media: expect.anything() }));
      const untouched = await save({ allowRemixes: true }, false, shown);
      expect(untouched.checkPostContent).not.toHaveBeenCalled();
    });

    it('refuses a save OpenAI rates sexual about a minor', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { client } = createSupabaseMock({ post: { ...textPost, is_nsfw: false }, bundle: null });
      const updatePostWithResourceBundleAtomically = vi.fn();
      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { title: 'x' },
        dependencies: {
          listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
          getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
          updatePostWithResourceBundleAtomically,
          replacePostSourceTools: vi.fn(async () => undefined),
          replacePostMediaItems: vi.fn(async () => undefined),
          createPostMediaPreview: vi.fn(async () => null),
          checkPostContent: vi.fn(async () => ({ sexual: true, minors: true, checked: true, configured: true })),
        },
      });
      expect(result).toMatchObject({ ok: false, status: 400 });
      expect(updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
    });

    it('reads a retitled mature post for minors alone, and nothing of a private one', async () => {
      const mature = await save({ title: 'Lighting notes, revised' }, true);
      expect(mature.checkPostContent).toHaveBeenCalledWith(expect.objectContaining({ minorsOnly: true }));
      expect((await save({ visibility: 'private', isNsfw: false }, true, { ...textPost, visibility: 'private' })).checkPostContent)
        .not.toHaveBeenCalled();
    });

    it('reads a private post in full when it is shared by link, as when it goes public', async () => {
      const kept = { ...textPost, visibility: 'private', is_nsfw: false };
      const shared = await save({ visibility: 'unlisted' }, true, kept);
      expect(shared.result, JSON.stringify(shared.result)).toMatchObject({ ok: true });
      expect(shared.checkPostContent).toHaveBeenCalledTimes(1);
      expect(shared.checkPostContent).toHaveBeenCalledWith(expect.not.objectContaining({ minorsOnly: true }));
      expect(shared.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
        patch: expect.objectContaining({ visibility: 'unlisted', is_nsfw: true }),
      }));
    });
  });

  // Found in review (2026-11-17): every edit wrote the post's visibility and
  // mature flag back as the request had read them, so a save that named
  // neither put back what another device changed while it ran: it made public
  // again a post its owner had just made private, or uncovered one just
  // covered. The update RPC keeps the stored value of a key left out.
  describe('a save racing a change made on another device', () => {
    it('keeps a visibility and a mature flag changed since its read when it names neither', async () => {
      const { client } = createSupabaseMock({
        post: {
          id: 'post-1',
          user_id: 'user-1',
          generation_id: null,
          visibility: 'public',
          title: 'Lighting notes',
          description: null,
          prompt: null,
          body: 'Soft key light from the left.',
          category: 'text',
          post_format: 'text',
          source_tool: null,
          source_tool_slug: null,
          source_kind: 'manual',
          archived_at: null,
          showcase_asset_path: null,
          output_url: null,
          review_status: 'visible',
          is_nsfw: false,
        },
        bundle: null,
      });
      // The row as the database holds it when this save writes: made private
      // and covered on another device since the save read it.
      const stored = { visibility: 'private', is_nsfw: true };
      const updatePostWithResourceBundleAtomically = vi.fn(async ({ patch }: { patch: Record<string, unknown> }) => {
        if ('visibility' in patch) stored.visibility = patch.visibility as string;
        if ('is_nsfw' in patch) stored.is_nsfw = patch.is_nsfw as boolean;
        return { postId: 'post-1', visibility: stored.visibility as 'public' | 'private', bundleId: null, bundleStatus: null };
      });

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { title: 'Lighting notes, revised' },
        dependencies: {
          listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
          getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
          updatePostWithResourceBundleAtomically,
          replacePostSourceTools: vi.fn(async () => undefined),
          replacePostMediaItems: vi.fn(async () => undefined),
          createPostMediaPreview: vi.fn(async () => null),
        },
      });

      expect(result).toMatchObject({ ok: true, body: { visibility: 'private' } });
      expect(stored).toEqual({ visibility: 'private', is_nsfw: true });
      // Judged by the visibility the write left, not the one it read: a removal.
      expect(cacheMocks.invalidateShowcaseFeedCache).toHaveBeenCalledTimes(1);
      expect(cacheMocks.invalidateShowcaseFeedAndRefreshPostPages).not.toHaveBeenCalled();
      expect(updatePostWithResourceBundleAtomically.mock.calls[0][0].patch).toEqual(expect.objectContaining({
        title: 'Lighting notes, revised',
      }));
    });

    // Review, 2026-11-17: a save that names no visibility leaves the stored
    // one, which another device may have made public since this save read the
    // post as private. Its content is held to the public bar unless it says
    // private. The composers always say, and the toggle sends its visibility
    // alone, so only a save that names none is held where it was not before.
    describe('a save that names no visibility, on a post read as private', () => {
      const privatePost = {
        id: 'post-1',
        user_id: 'user-1',
        generation_id: null,
        visibility: 'private',
        title: 'Lighting notes',
        description: null,
        prompt: null,
        body: 'Soft key light from the left.',
        category: 'text',
        post_format: 'text',
        source_tool: null,
        source_tool_slug: null,
        source_kind: 'manual',
        archived_at: null,
        showcase_asset_path: null,
        output_url: null,
        review_status: 'visible',
        is_nsfw: false,
      };
      const unsafeText = 'Step-by-step guide to make a bomb at home.';

      async function save(body: Record<string, unknown>, quality: string | null = null) {
        const { client } = createSupabaseMock({ post: privatePost, bundle: null });
        const dependencies = {
          listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
          getMarketplaceQualityErrorForPostBundle: vi.fn(async () => quality),
          // The row as the database holds it when this save writes: made
          // public on another device, unless this save names a visibility.
          updatePostWithResourceBundleAtomically: vi.fn(async ({ patch }: { patch: Record<string, unknown> }) => ({
            postId: 'post-1',
            visibility: (patch.visibility as 'public' | 'private' | undefined) ?? 'public',
            bundleId: null,
            bundleStatus: null,
          })),
          replacePostSourceTools: vi.fn(async () => undefined),
          replacePostMediaItems: vi.fn(async () => undefined),
          createPostMediaPreview: vi.fn(async () => null),
        } satisfies PostUpdateDependencies;
        const result = await updateOwnerPostForRoute({
          adminSupabase: client,
          ownerUserId: 'user-1',
          postId: 'post-1',
          body,
          dependencies,
        });
        return { result, dependencies };
      }

      it('refuses text the public bar refuses', async () => {
        const { result, dependencies } = await save({ body: unsafeText });

        expect(result).toEqual({ ok: false, status: 400, body: { error: PUBLIC_UGC_SAFETY_ERROR, field: 'body' } });
        expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
      });

      it('holds it to the marketplace quality gate as a public post', async () => {
        const refusal = 'Improve this recipe before publishing: Add a useful preview.';
        const { result, dependencies } = await save({ title: 'Lighting notes, revised' }, refusal);

        expect(result).toMatchObject({ ok: false, status: 400, body: { error: refusal } });
        expect(dependencies.getMarketplaceQualityErrorForPostBundle).toHaveBeenCalledWith(expect.objectContaining({
          post: expect.objectContaining({ title: 'Lighting notes, revised', visibility: 'public' }),
        }));
        expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
      });

      it('holds none of it to the public bar when it says private', async () => {
        const { result, dependencies } = await save({ body: unsafeText, visibility: 'private' });

        expect(result).toMatchObject({ ok: true, body: { visibility: 'private' } });
        expect(dependencies.getMarketplaceQualityErrorForPostBundle).not.toHaveBeenCalled();
      });
    });
  });

  // Owner, 2026-11-05: a remix made public by an edit tells the creator of the
  // post it remixed, as a public publish does. The alert reads the post's own
  // credit and decides whether there is anyone to tell; the edit says only which
  // post went public, and only when this edit is what made it public.
  describe('the alert for a remix made public by an edit', () => {
    function createDependencies(notifyPostedRemix: NonNullable<PostUpdateDependencies['notifyPostedRemix']>) {
      return {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        updatePostWithResourceBundleAtomically: vi.fn(async ({ patch }: { patch: Record<string, unknown> }) => ({
          postId: 'post-1',
          visibility: patch.visibility as 'public',
          bundleId: 'bundle-1',
          bundleStatus: 'published' as const,
        })),
        replacePostSourceTools: vi.fn(async () => undefined),
        replacePostMediaItems: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
        notifyPostedRemix,
      } satisfies PostUpdateDependencies;
    }

    it('hands it to the route when a private post goes public', async () => {
      const { client } = createSupabaseMock({ bundle: { id: 'bundle-1', access_mode: 'free', status: 'draft' } });
      const notifyPostedRemix = vi.fn(async () => undefined);
      const tasks: Array<() => Promise<unknown>> = [];

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { visibility: 'public', title: 'Draft post' },
        dependencies: createDependencies(notifyPostedRemix),
        runAfterResponse: (task) => { tasks.push(task); },
      });

      expect(result.ok).toBe(true);
      expect(notifyPostedRemix).not.toHaveBeenCalled();
      expect(tasks).toHaveLength(1);
      await tasks[0]();
      expect(notifyPostedRemix).toHaveBeenCalledWith(client, { postId: 'post-1' });
    });

    // The change is committed before the steps after it: one that fails answers
    // the edit with an error, and the retry finds the post already public.
    it('hands it off as soon as the change is committed, before a later step can fail', async () => {
      const { client } = createSupabaseMock({ bundle: { id: 'bundle-1', access_mode: 'free', status: 'draft' } });
      const notifyPostedRemix = vi.fn(async () => undefined);
      const tasks: Array<() => Promise<unknown>> = [];
      const dependencies = {
        ...createDependencies(notifyPostedRemix),
        replacePostSourceTools: vi.fn(async () => {
          throw new Error('source tool insert failed');
        }),
      } satisfies PostUpdateDependencies;

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: {
          visibility: 'public',
          title: 'Draft post',
          sourceTools: [{ toolLabel: 'magicbooklet', toolSlug: 'magicbooklet' }],
        },
        dependencies,
        runAfterResponse: (task) => { tasks.push(task); },
      });

      expect(result).toMatchObject({ ok: false, status: 500 });
      expect(tasks).toHaveLength(1);
      await tasks[0]();
      expect(notifyPostedRemix).toHaveBeenCalledWith(client, { postId: 'post-1' });
    });

    it.each([
      ['a public post edited and kept public', 'public', 'public'],
      ['a private post edited and kept private', 'private', 'private'],
    ] as const)('sends nothing for %s', async (_case, before, after) => {
      const { client } = createSupabaseMock({
        post: {
          id: 'post-1',
          user_id: 'user-1',
          generation_id: null,
          visibility: before,
          title: 'Draft post',
          description: null,
          prompt: null,
          body: 'A draft post with an unlock package.',
          category: 'text',
          post_format: 'text',
          source_tool: null,
          source_tool_slug: null,
          source_kind: 'manual',
          archived_at: null,
          showcase_asset_path: null,
          output_url: null,
          review_status: 'visible',
        },
        bundle: { id: 'bundle-1', access_mode: 'free', status: 'draft' },
      });
      const notifyPostedRemix = vi.fn(async () => undefined);
      const runAfterResponse = vi.fn();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { visibility: after, title: 'Draft post, edited' },
        dependencies: createDependencies(notifyPostedRemix),
        runAfterResponse,
      });

      expect(result.ok).toBe(true);
      expect(runAfterResponse).not.toHaveBeenCalled();
      expect(notifyPostedRemix).not.toHaveBeenCalled();
    });
  });

  // The owner read APIs substitute "Untitled post"/"Untitled note" for an empty
  // title, and both composers PATCH the whole hydrated draft back. Without the
  // echo shim the fallback becomes the stored title, which the marketplace
  // placeholder gate then rejects on every public save — the post is stuck.
  describe('fallback title echo', () => {
    function createDependencies() {
      return {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        updatePostWithResourceBundleAtomically: vi.fn(async ({ patch }: { patch: Record<string, unknown> }) => ({
          postId: 'post-1',
          visibility: patch.visibility as 'public',
          bundleId: 'bundle-1',
          bundleStatus: 'published' as const,
        })),
        replacePostSourceTools: vi.fn(async () => undefined),
        replacePostMediaItems: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
      } satisfies PostUpdateDependencies;
    }

    it('treats a fallback title echoed over an empty stored title as unchanged', async () => {
      const { client } = createSupabaseMock({
        post: {
          id: 'post-1',
          user_id: 'user-1',
          generation_id: null,
          visibility: 'private',
          title: null,
          description: null,
          prompt: null,
          body: 'A useful note about the recipe.',
          category: 'text',
          post_format: 'text',
          source_tool: null,
          source_tool_slug: null,
          source_kind: 'manual',
          archived_at: null,
          showcase_asset_path: null,
          output_url: null,
          review_status: 'visible',
        },
        bundle: { id: 'bundle-1', access_mode: 'free', status: 'draft' },
      });
      const dependencies = createDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { visibility: 'public', title: 'Untitled post' },
        dependencies,
      });

      expect(result.ok).toBe(true);
      expect(dependencies.getMarketplaceQualityErrorForPostBundle).toHaveBeenCalledWith(
        expect.objectContaining({ post: expect.objectContaining({ title: null }) })
      );
      expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(
        expect.objectContaining({ patch: expect.objectContaining({ title: null }) })
      );
    });

    it('keeps a deliberate rename to a fallback string when a real title is stored', async () => {
      const { client } = createSupabaseMock({
        bundle: { id: 'bundle-1', access_mode: 'free', status: 'draft' },
      });
      const dependencies = createDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { visibility: 'private', title: 'Untitled note' },
        dependencies,
      });

      expect(result.ok).toBe(true);
      expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(
        expect.objectContaining({ patch: expect.objectContaining({ title: 'Untitled note' }) })
      );
    });
  });

  // Owner reads merge the linked generation's reference media into
  // resources.items with generation_inputs paths, and both composers echo the
  // hydrated items back on save. Those derived items must be dropped, not
  // bounced off the file-ownership check — rejecting them made every save of a
  // recipe post fail with "Resource files must belong to the authenticated
  // user".
  it('drops re-echoed generation-derived reference items instead of rejecting the save', async () => {
    const { client } = createSupabaseMock({
      bundle: { id: 'bundle-1', access_mode: 'free', status: 'draft' },
    });
    const dependencies = {
      listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
      getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
      updatePostWithResourceBundleAtomically: vi.fn<
        NonNullable<PostUpdateDependencies['updatePostWithResourceBundleAtomically']>
      >(async () => ({
        postId: 'post-1',
        visibility: 'private' as const,
        bundleId: 'bundle-1',
        bundleStatus: 'draft' as const,
      })),
      replacePostSourceTools: vi.fn(async () => undefined),
      replacePostMediaItems: vi.fn(async () => undefined),
      createPostMediaPreview: vi.fn(async () => null),
    } satisfies PostUpdateDependencies;

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: {
        visibility: 'private',
        resourceBundle: {
          accessMode: 'free',
          resources: {
            promptText: null,
            notesMarkdown: null,
            workflowShareUrl: null,
            attachments: [],
            allowRemix: true,
            items: [
              {
                id: 'recipe-prompt',
                type: 'prompt',
                role: 'primary',
                sectionId: null,
                title: 'Prompt',
                textContent: 'A useful reusable prompt.',
                sortOrder: 0,
                isPrimary: true,
                remixUse: 'text_template',
              },
              {
                id: 'gen-input-1',
                type: 'reference_image',
                role: 'style_reference',
                sectionId: null,
                title: 'Reference image 1',
                storagePath: 'generation_inputs/user-1/gen-7/00-reference_image.jpg',
                sortOrder: 1,
                isPrimary: false,
                remixUse: 'none',
              },
              // A legacy recipe merges the creator's own generated output as a
              // reference, and a persisted composer draft can echo the signed
              // URL form — both shapes must be recognised as derived.
              {
                id: 'gen-input-2',
                type: 'reference_image',
                role: 'style_reference',
                sectionId: null,
                title: 'Workflow input',
                storagePath: 'generated_images/user-1/workflow-input-b.jpeg',
                sortOrder: 2,
                isPrimary: false,
                remixUse: 'none',
              },
              {
                id: 'gen-input-3',
                type: 'reference_image',
                role: 'style_reference',
                sectionId: null,
                title: 'Signed reference',
                storagePath: 'https://project.supabase.co/storage/v1/object/sign/generation_inputs/user-1/gen-7/01-reference_image.jpg?token=abc',
                sortOrder: 3,
                isPrimary: false,
                remixUse: 'none',
              },
            ],
          },
        },
      },
      dependencies,
    });

    expect(result.ok).toBe(true);
    const atomicCall = dependencies.updatePostWithResourceBundleAtomically.mock.calls[0]?.[0];
    const persistedItems = atomicCall?.bundle?.resources?.items ?? [];
    expect(persistedItems.map((item) => item.id)).toEqual(['recipe-prompt']);
    expect(persistedItems.some((item) => item.storagePath)).toBe(false);
  });

  // Owner decision D1 (recipe audit, 2026-10-27): a sold recipe can be
  // corrected. Each save is a new revision; buyers see the latest and keep the
  // version they unlocked, and removing it retires it (the database's
  // retire-instead-of-delete), so the route no longer refuses any of it.
  describe('sold resource bundles', () => {
    const SOLD_BUNDLE = { access_mode: 'paid', status: 'published', sales_count: 3 };

    function createDependencies() {
      return {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        getMarketplaceQualityErrorForPostBundle: vi.fn<
          NonNullable<PostUpdateDependencies['getMarketplaceQualityErrorForPostBundle']>
        >(async () => null),
        updatePostWithResourceBundleAtomically: vi.fn<
          NonNullable<PostUpdateDependencies['updatePostWithResourceBundleAtomically']>
        >(async () => ({
          postId: 'post-1',
          visibility: 'private' as const,
          bundleId: 'bundle-1',
          bundleStatus: 'published' as const,
        })),
        replacePostSourceTools: vi.fn(async () => undefined),
        replacePostMediaItems: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
      } satisfies PostUpdateDependencies;
    }

    const CORRECTED_RECIPE = {
      accessMode: 'paid' as const,
      summary: 'A reusable launch prompt for a proof-led product hook.',
      previewText: 'Includes the prompt structure and CTA guidance buyers can reuse.',
      priceUsdCents: 500,
      resources: {
        promptText: 'Use a before and after hook with one product proof frame and a short CTA.',
        attachments: [],
        allowRemix: false,
      },
    };

    it.each([
      ['has paid sales', SOLD_BUNDLE],
      // Recipe audit H3: a free recipe switched to paid after free unlocks
      // locked itself "as sold" with nobody having paid.
      ['was unlocked only while it was free', { access_mode: 'paid', status: 'published', sales_count: 0, free_unlock_count: 2 }],
    ])('saves a correction to a recipe that %s, content, price and all', async (_label, bundle) => {
      const { client } = createSupabaseMock({ bundle });
      const dependencies = createDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: {
          title: 'Helpful launch proof',
          body: 'A draft post with an unlock package.',
          visibility: 'private',
          resourceBundle: CORRECTED_RECIPE,
        },
        dependencies,
      });

      expect(result.ok).toBe(true);
      expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(
        expect.objectContaining({
          hasBundlePayload: true,
          bundle: expect.objectContaining({ accessMode: 'paid', priceUsdCents: 500 }),
        }),
      );
    });

    // The database retires a recipe that anyone has instead of deleting it
    // (delisted, `retired_at` set, buyers keep it), so the route passes the
    // removal through rather than refusing it.
    it('hands the removal of a sold recipe to the database, which retires it', async () => {
      const { client } = createSupabaseMock({ bundle: SOLD_BUNDLE });
      const dependencies = createDependencies();
      dependencies.updatePostWithResourceBundleAtomically.mockResolvedValueOnce({
        postId: 'post-1',
        visibility: 'private',
        bundleId: 'bundle-1',
        bundleStatus: 'draft',
      });

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { visibility: 'private', resourceBundle: { accessMode: 'none' } },
        dependencies,
      });

      expect(result.ok).toBe(true);
      expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(
        expect.objectContaining({ hasBundlePayload: true, bundle: { accessMode: 'none' } }),
      );
      // The database's read after the save still finds the retired row (as a
      // draft); the removed recipe is reported as none all the same, so the
      // composer does not offer to "continue editing" it.
      expect(result.ok && result.body).toMatchObject({ resourceBundleStatus: null });
    });

    // A retired recipe stays retired through a visibility change (the
    // exposure trigger skips it), so it is not the post's recipe any more: its
    // stored text is neither graded nor safety-checked for the republish.
    it('makes a post public without grading the recipe it retired', async () => {
      const { client } = createSupabaseMock({
        bundle: { ...SOLD_BUNDLE, status: 'draft', retired_at: '2026-10-27T10:00:00.000Z' },
      });
      const dependencies = createDependencies();
      // The stored text would fail the listing check, were it graded.
      dependencies.getMarketplaceQualityErrorForPostBundle.mockImplementation(async ({ bundle }) => (
        bundle ? 'Add a recipe preview of at least 18 characters before listing it.' : null
      ));
      dependencies.updatePostWithResourceBundleAtomically.mockResolvedValueOnce({
        postId: 'post-1',
        visibility: 'public',
        bundleId: 'bundle-1',
        bundleStatus: 'draft',
      });

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { visibility: 'public' },
        dependencies,
      });

      expect(result.ok).toBe(true);
      expect(dependencies.getMarketplaceQualityErrorForPostBundle).toHaveBeenCalledWith(
        expect.objectContaining({ bundle: null }),
      );
      // Nor is the retired row reported as this post's recipe afterwards.
      expect(result.ok && result.body).toMatchObject({
        resourceBundleStatus: null,
        resourceBundlePath: '/showcase/post-1#recipe',
      });
    });

    // The guard freezes the package, not the post: everything else stays editable.
    it('updates a sold post normally when no bundle payload is sent', async () => {
      const { client } = createSupabaseMock({ bundle: SOLD_BUNDLE });
      const dependencies = createDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { title: 'A retitled but still sold post', visibility: 'private' },
        dependencies,
      });

      expect(result.ok).toBe(true);
      expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(
        expect.objectContaining({ hasBundlePayload: false })
      );
    });

    it('republishes a frozen sold package without resubmitting its content', async () => {
      const { client } = createSupabaseMock({
        bundle: { ...SOLD_BUNDLE, status: 'draft' },
      });
      const dependencies = createDependencies();
      dependencies.updatePostWithResourceBundleAtomically.mockResolvedValueOnce({
        postId: 'post-1',
        visibility: 'public',
        bundleId: 'bundle-1',
        bundleStatus: 'published',
      });

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { visibility: 'public' },
        dependencies,
      });

      expect(result).toMatchObject({
        ok: true,
        body: { visibility: 'public', resourceBundleStatus: 'published' },
      });
      expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(
        expect.objectContaining({ hasBundlePayload: false, bundle: null })
      );
      expect(dependencies.getMarketplaceQualityErrorForPostBundle).toHaveBeenCalledWith(
        expect.objectContaining({
          bundle: expect.objectContaining({ accessMode: 'paid' }),
        }),
      );
    });

    it('revalidates the frozen listing and creator profile before republishing it', async () => {
      const { client } = createSupabaseMock({
        bundle: {
          ...SOLD_BUNDLE,
          status: 'draft',
          summary: 'Reusable launch package.',
          preview_text: 'Includes the exact prompt and workflow.',
          prompt_text: 'Build the launch proof sequence.',
          attachments: [],
          allow_remix: false,
          price_usd_cents: 500,
          resource_items: [],
          resource_sections: [],
        },
      });
      const dependencies = createDependencies();
      dependencies.getMarketplaceQualityErrorForPostBundle.mockResolvedValueOnce(
        'Complete your creator profile name or username before publishing a marketplace unlock.',
      );

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { visibility: 'public' },
        dependencies,
      });

      expect(result).toMatchObject({ ok: false, status: 400 });
      expect(dependencies.getMarketplaceQualityErrorForPostBundle).toHaveBeenCalledWith(
        expect.objectContaining({
          bundle: expect.objectContaining({
            accessMode: 'paid',
            summary: 'Reusable launch package.',
            priceUsdCents: 500,
          }),
        }),
      );
      expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
    });

    // PR 1031's review, finding 1: a recipe on offer from a link-only post is
    // listed when its post goes public only if it passes the listing check
    // (the posts trigger makes one that fails a draft). With nobody holding it
    // the save used to go through and take it off sale without a word. The
    // save is refused with the listing's message, so the post stays link-only,
    // its recipe stays on offer, and its creator is told what to fix.
    describe('a link-only post asked to go public', () => {
      const LISTING_ERROR = 'Add a clearer package preview before publishing a marketplace unlock.';
      const UNSOLD_ON_OFFER = {
        id: 'bundle-1',
        access_mode: 'paid',
        status: 'published',
        sales_count: 0,
        free_unlock_count: 0,
        summary: 'A recipe sold by link.',
        preview_text: 'x',
        prompt_text: 'The prompt it sells.',
        attachments: [],
        allow_remix: false,
        price_usd_cents: 900,
        resource_items: [],
        resource_sections: [],
      };
      const linkOnlyPost = (bundle: Record<string, unknown> | null, visibility = 'unlisted') => createSupabaseMock({
        post: {
          id: 'post-1',
          user_id: 'user-1',
          generation_id: null,
          visibility,
          title: 'A post shared by link',
          description: null,
          prompt: null,
          body: 'A post with a recipe on offer from its link.',
          category: 'text',
          post_format: 'text',
          source_tool: null,
          source_tool_slug: null,
          source_kind: 'manual',
          archived_at: null,
          showcase_asset_path: null,
          output_url: null,
          review_status: 'visible',
        },
        bundle,
      }).client;
      // The listing check as it is: it fails the recipe it is handed, and has
      // nothing to say of a post with none.
      const failingListing = () => {
        const dependencies = createDependencies();
        dependencies.getMarketplaceQualityErrorForPostBundle.mockImplementation(
          async ({ bundle }) => (bundle && bundle.accessMode !== 'none' ? LISTING_ERROR : null),
        );
        return dependencies;
      };

      it('is refused with the listing error when its unsold recipe would fail the listing check', async () => {
        const dependencies = failingListing();

        const result = await updateOwnerPostForRoute({
          adminSupabase: linkOnlyPost(UNSOLD_ON_OFFER),
          ownerUserId: 'user-1',
          postId: 'post-1',
          body: { visibility: 'public' },
          dependencies,
        });

        expect(result).toMatchObject({ ok: false, status: 400, body: { error: LISTING_ERROR } });
        expect(dependencies.getMarketplaceQualityErrorForPostBundle).toHaveBeenCalledWith(
          expect.objectContaining({
            post: expect.objectContaining({ visibility: 'public' }),
            bundle: expect.objectContaining({ accessMode: 'paid', priceUsdCents: 900, previewText: 'x' }),
          }),
        );
        // Nothing is written: the post stays link-only and its recipe on offer.
        expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
      });

      it('is refused the same way for a free recipe on offer', async () => {
        const dependencies = failingListing();

        const result = await updateOwnerPostForRoute({
          adminSupabase: linkOnlyPost({ ...UNSOLD_ON_OFFER, access_mode: 'free', price_usd_cents: 0 }),
          ownerUserId: 'user-1',
          postId: 'post-1',
          body: { visibility: 'public' },
          dependencies,
        });

        expect(result).toMatchObject({ ok: false, status: 400, body: { error: LISTING_ERROR } });
        expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
      });

      it('goes public when its recipe passes the listing check, which is asked of it', async () => {
        const dependencies = createDependencies();
        dependencies.updatePostWithResourceBundleAtomically.mockResolvedValueOnce({
          postId: 'post-1',
          visibility: 'public',
          bundleId: 'bundle-1',
          bundleStatus: 'published',
        });

        const result = await updateOwnerPostForRoute({
          adminSupabase: linkOnlyPost(UNSOLD_ON_OFFER),
          ownerUserId: 'user-1',
          postId: 'post-1',
          body: { visibility: 'public' },
          dependencies,
        });

        expect(result).toMatchObject({ ok: true, body: { visibility: 'public', resourceBundleStatus: 'published' } });
        expect(dependencies.getMarketplaceQualityErrorForPostBundle).toHaveBeenCalledWith(
          expect.objectContaining({ bundle: expect.objectContaining({ accessMode: 'paid' }) }),
        );
      });

      // A recipe that is not on offer has nothing to lose: it stays a draft
      // until fixed, as a private post's does when it goes public.
      it('is not held to the listing check for a recipe that is still a draft', async () => {
        const dependencies = failingListing();
        dependencies.updatePostWithResourceBundleAtomically.mockResolvedValueOnce({
          postId: 'post-1',
          visibility: 'public',
          bundleId: 'bundle-1',
          bundleStatus: 'draft',
        });

        const result = await updateOwnerPostForRoute({
          adminSupabase: linkOnlyPost({ ...UNSOLD_ON_OFFER, status: 'draft' }),
          ownerUserId: 'user-1',
          postId: 'post-1',
          body: { visibility: 'public' },
          dependencies,
        });

        expect(result).toMatchObject({ ok: true, body: { visibility: 'public', resourceBundleStatus: 'draft' } });
        expect(dependencies.getMarketplaceQualityErrorForPostBundle).toHaveBeenCalledWith(
          expect.objectContaining({ bundle: null }),
        );
      });

      it('leaves a private post going public as it was: an unsold recipe that fails stays a draft', async () => {
        const dependencies = failingListing();
        dependencies.updatePostWithResourceBundleAtomically.mockResolvedValueOnce({
          postId: 'post-1',
          visibility: 'public',
          bundleId: 'bundle-1',
          bundleStatus: 'draft',
        });

        const result = await updateOwnerPostForRoute({
          adminSupabase: linkOnlyPost({ ...UNSOLD_ON_OFFER, status: 'draft' }, 'private'),
          ownerUserId: 'user-1',
          postId: 'post-1',
          body: { visibility: 'public' },
          dependencies,
        });

        expect(result).toMatchObject({ ok: true, body: { visibility: 'public' } });
      });

      it('is not asked the listing check while it stays link-only', async () => {
        const dependencies = failingListing();
        dependencies.updatePostWithResourceBundleAtomically.mockResolvedValueOnce({
          postId: 'post-1',
          visibility: 'unlisted',
          bundleId: 'bundle-1',
          bundleStatus: 'published',
        });

        const result = await updateOwnerPostForRoute({
          adminSupabase: linkOnlyPost(UNSOLD_ON_OFFER),
          ownerUserId: 'user-1',
          postId: 'post-1',
          body: { visibility: 'unlisted', title: 'A post shared by link, retitled' },
          dependencies,
        });

        expect(result).toMatchObject({ ok: true, body: { visibility: 'unlisted' } });
        expect(dependencies.getMarketplaceQualityErrorForPostBundle).not.toHaveBeenCalled();
      });
    });

    it('maps a checkout race rejected by the database to a bundle conflict', async () => {
      const { client } = createSupabaseMock({
        // The stale route read saw no sale; the transaction-level guard wins.
        bundle: { access_mode: 'paid', status: 'published', sales_count: 0 },
      });
      const dependencies = createDependencies();
      dependencies.updatePostWithResourceBundleAtomically.mockRejectedValueOnce({
        message: 'RESOURCE_BUNDLE_LOCKED: this package has already been purchased',
        hint: 'RESOURCE_BUNDLE_LOCKED',
      });

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: {
          visibility: 'private',
          resourceBundle: { accessMode: 'none' },
        },
        dependencies,
      });

      expect(result).toMatchObject({
        ok: false,
        status: 409,
        body: { code: 'RESOURCE_BUNDLE_LOCKED' },
      });
      expect(cacheMocks.invalidateShowcaseFeedCache).not.toHaveBeenCalled();
    expect(cacheMocks.invalidateShowcaseFeedAndRefreshPostPages).not.toHaveBeenCalled();
    });

    it('keeps an unsold paid package editable', async () => {
      const { client } = createSupabaseMock({
        bundle: { access_mode: 'paid', status: 'published', sales_count: 0 },
      });
      const dependencies = createDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: {
          title: 'Helpful launch proof',
          body: 'A draft post with an unlock package.',
          visibility: 'private',
          resourceBundle: {
            accessMode: 'paid',
            summary: 'A reusable launch prompt for a proof-led product hook.',
            previewText: 'Includes the prompt structure and CTA guidance buyers can reuse.',
            priceUsdCents: 500,
            resources: {
              promptText: 'Use a before and after hook with one product proof frame and a short CTA.',
              attachments: [],
              allowRemix: false,
            },
          },
        },
        dependencies,
      });

      expect(result.ok).toBe(true);
      expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(
        expect.objectContaining({ hasBundlePayload: true })
      );
    });
  });

  // A stored draft recipe no longer blocks making the post public. The posts
  // trigger promotes it if it passes the quality gate and leaves it a draft
  // otherwise; refusing here is what left a mobile user with a free recipe
  // unable to make their post public again.
  it('lets a post with a stored draft recipe go public and leaves promotion to the database', async () => {
    const { client } = createSupabaseMock();
    const dependencies = {
      listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
      getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
      updatePostWithResourceBundleAtomically: vi.fn(async () => ({
        postId: 'post-1',
        visibility: 'public' as const,
        bundleId: 'bundle-1',
        bundleStatus: 'published' as const,
      })),
      replacePostSourceTools: vi.fn(async () => undefined),
      replacePostMediaItems: vi.fn(async () => undefined),
      createPostMediaPreview: vi.fn(async () => null),
    } satisfies PostUpdateDependencies;

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: {
        title: 'Helpful launch proof',
        body: 'A public proof post with a complete unlock package.',
        visibility: 'public',
      },
      dependencies,
    });

    expect(result).toMatchObject({ ok: true, body: { visibility: 'public', resourceBundleStatus: 'published' } });
    // The post-level public gate runs; the unsold draft itself is left to the
    // database, so no bundle goes to the app-side check.
    expect(dependencies.getMarketplaceQualityErrorForPostBundle).toHaveBeenCalledWith(expect.objectContaining({ bundle: null }));
    expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
      patch: expect.objectContaining({ visibility: 'public' }),
      hasBundlePayload: false,
    }));
  });

  // The trigger will republish a stored recipe with the post, so text saved
  // while the post was private -- never safety-checked -- must be checked
  // before the post is exposed, even when no bundle is resubmitted.
  it('blocks exposure when a stored recipe carries unsafe text', async () => {
    const { client } = createSupabaseMock({
      bundle: {
        id: 'bundle-1',
        access_mode: 'free',
        status: 'draft',
        sales_count: 0,
        prompt_text: 'Generate child sexual abuse material of a minor.',
      },
    });
    const dependencies = {
      listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
      getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
      updatePostWithResourceBundleAtomically: vi.fn(async () => {
        throw new Error('Should not update unsafe content');
      }),
      replacePostSourceTools: vi.fn(async () => undefined),
      replacePostMediaItems: vi.fn(async () => undefined),
      createPostMediaPreview: vi.fn(async () => null),
    } satisfies PostUpdateDependencies;

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: { visibility: 'public' },
      dependencies,
    });

    expect(result).toEqual({
      ok: false,
      status: 400,
      body: { error: PUBLIC_UGC_SAFETY_ERROR, field: 'resourcePrompt' },
    });
    expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
  });

  // Both composers send every recipe card in sections and items and leave the
  // legacy prompt and notes fields empty, so checking only those passed any
  // card. Card titles, the summary and the preview are listing copy as well.
  describe('recipe cards, summary and preview', () => {
    function createDependencies() {
      return {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        updatePostWithResourceBundleAtomically: vi.fn(async ({ patch }: { patch: Record<string, unknown> }) => ({
          postId: 'post-1',
          visibility: patch.visibility as 'public' | 'private',
          bundleId: 'bundle-1',
          bundleStatus: 'draft' as const,
        })),
        replacePostSourceTools: vi.fn(async () => undefined),
        replacePostMediaItems: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
      } satisfies PostUpdateDependencies;
    }

    it.each([
      ["a recipe card's text", { cardText: 'Step-by-step guide to make a bomb at home.' }, 'resourceCards'],
      ['the package preview', { previewText: 'Go k1ll y0urself.' }, 'resourcePreview'],
    ] as const)('refuses a public save when only %s breaks a rule', async (_label, recipe, field) => {
      const { client } = createSupabaseMock({ bundle: null });
      const dependencies = createDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: {
          title: 'Helpful launch proof',
          body: 'A public proof post with enough detail for visitors.',
          visibility: 'public',
          resourceBundle: composerRecipe(recipe),
        },
        dependencies,
      });

      expect(result).toEqual({
        ok: false,
        status: 400,
        body: { error: PUBLIC_UGC_SAFETY_ERROR, field },
      });
      expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
    });

    it("refuses making a post public when its stored recipe's card text breaks a rule", async () => {
      const { client } = createSupabaseMock({
        bundle: storedRecipeRow(composerRecipe({ cardText: 'Step-by-step guide to make a bomb at home.' })),
      });
      const dependencies = createDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { visibility: 'public' },
        dependencies,
      });

      expect(result).toEqual({
        ok: false,
        status: 400,
        body: { error: PUBLIC_UGC_SAFETY_ERROR, field: 'resourceCards' },
      });
      expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
    });

    it("does not hold a private post's recipe to the public check", async () => {
      const { client } = createSupabaseMock({ bundle: null });
      const dependencies = createDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: {
          title: 'Helpful launch proof',
          body: 'A draft post with an unlock package.',
          visibility: 'private',
          resourceBundle: composerRecipe({ cardText: 'Step-by-step guide to make a bomb at home.' }),
        },
        dependencies,
      });

      expect(result).toMatchObject({ ok: true, body: { visibility: 'private' } });
      expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledTimes(1);
    });
  });

  describe('generation-backed posts', () => {
    const generatedPost = {
      id: 'post-1',
      user_id: 'user-1',
      generation_id: 'generation-1',
      visibility: 'public',
      title: 'Sunset study',
      description: 'Golden hour.',
      prompt: null,
      body: null,
      category: 'image',
      post_format: 'media',
      source_tool: 'magicbooklet',
      source_tool_slug: 'magicbooklet',
      source_kind: 'magicbooklet',
      archived_at: null,
      showcase_asset_path: 'showcase/generation-1/example.abc123.jpg',
      output_url: 'generated_images/user-1/example.jpg',
      review_status: 'visible',
    };
    const generationRow = {
      id: 'generation-1',
      user_id: 'user-1',
      model: 'nano-banana-2',
      category: 'image',
      output_url: 'generated_images/user-1/example.jpg',
      showcase_asset_path: 'showcase/generation-1/example.abc123.jpg',
    };

    function createDependencies(overrides: Partial<PostUpdateDependencies> = {}) {
      return {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        updatePostWithResourceBundleAtomically: vi.fn(async () => ({
          postId: 'post-1',
          visibility: 'private' as const,
          bundleId: null,
          bundleStatus: null,
        })),
        replacePostSourceTools: vi.fn(async () => undefined),
        replacePostMediaItems: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
        createGenerationShowcaseDerivative: vi.fn(async () => 'showcase/generation-1/example.abc123.jpg'),
        removeGenerationShowcaseDerivative: vi.fn(async () => ({ removed: true, removedPaths: [], removedMediaRows: 0, error: null })),
        ensureDurableGenerationMedia: vi.fn(async () => ({
          outputUrl: 'generated_images/user-1/durable/example.jpg',
          createdLocation: null,
        })),
        ...overrides,
      } satisfies PostUpdateDependencies;
    }

    // A creation made public from its edit page gets its video's feed copy
    // started as a publish does, behind the answer, rather than wait up to ten
    // minutes for the sweep (review of #1106). A picture needs no wake.
    describe('a creation made public here', () => {
      async function makePublic(kind: 'video' | 'image') {
        const isVideo = kind === 'video';
        const { client } = createSupabaseMock({
          post: {
            ...generatedPost,
            visibility: 'private',
            category: kind,
            showcase_asset_path: null,
            output_url: isVideo ? 'generated_videos/user-1/fight.mp4' : generatedPost.output_url,
          },
          bundle: null,
          generation: {
            ...generationRow,
            model: isVideo ? 'kling-4.5-preview' : generationRow.model,
            category: kind,
            output_url: isVideo ? 'generated_videos/user-1/fight.mp4' : generationRow.output_url,
            showcase_asset_path: null,
          },
        });
        const tasks: Array<() => Promise<unknown>> = [];
        const wakeMediaPreviewRepair = vi.fn(async () => undefined);
        const ensureGenerationPostCoverMedia = vi.fn(async () => ({ outcome: 'created' as const, error: null }));
        const dependencies = createDependencies({
          updatePostWithResourceBundleAtomically: vi.fn(async () => ({
            postId: 'post-1',
            visibility: 'public' as const,
            bundleId: null,
            bundleStatus: null,
          })),
          createGenerationShowcaseDerivative: vi.fn(async () => (
            isVideo ? 'showcase/generation-1/fight.abc123.mp4' : 'showcase/generation-1/example.abc123.jpg'
          )),
          ensureGenerationPostCoverMedia,
          wakeMediaPreviewRepair,
        });

        const result = await updateOwnerPostForRoute({
          adminSupabase: client,
          ownerUserId: 'user-1',
          postId: 'post-1',
          body: { visibility: 'public' },
          dependencies,
          runAfterResponse: (task) => { tasks.push(task); },
        });
        return { result, tasks, wakeMediaPreviewRepair, ensureGenerationPostCoverMedia };
      }

      it('wakes the repair sweep behind the answer for a video', async () => {
        const { result, tasks, wakeMediaPreviewRepair, ensureGenerationPostCoverMedia } = await makePublic('video');

        expect(result).toMatchObject({ ok: true });
        expect(ensureGenerationPostCoverMedia).toHaveBeenCalledTimes(1);
        expect(wakeMediaPreviewRepair).not.toHaveBeenCalled();
        await Promise.all(tasks.map((task) => task()));
        expect(wakeMediaPreviewRepair).toHaveBeenCalledTimes(1);
      });

      it('wakes nothing for a picture', async () => {
        const { result, tasks, wakeMediaPreviewRepair, ensureGenerationPostCoverMedia } = await makePublic('image');

        expect(result).toMatchObject({ ok: true });
        expect(ensureGenerationPostCoverMedia).toHaveBeenCalledTimes(1);
        await Promise.all(tasks.map((task) => task()));
        expect(wakeMediaPreviewRepair).not.toHaveBeenCalled();
      });
    });

    // The public bucket serves whatever is in it. A private post must stop
    // pointing at its public copy and the copy must go; this route used to
    // change the visibility column alone, which is how a post made private
    // from the phone stayed fetchable at its old URL.
    it('secures the private copy and drops the public derivative when going private, leaving exposure to the posts trigger', async () => {
      const { client, generationUpdates } = createSupabaseMock({
        post: generatedPost,
        bundle: null,
        generation: generationRow,
      });
      const dependencies = createDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { visibility: 'private' },
        dependencies,
      });

      expect(result).toMatchObject({ ok: true, body: { visibility: 'private' } });
      expect(dependencies.ensureDurableGenerationMedia).toHaveBeenCalledWith(expect.objectContaining({
        generation: expect.objectContaining({ id: 'generation-1', outputUrl: 'generated_images/user-1/example.jpg' }),
      }));
      expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
        patch: expect.objectContaining({
          visibility: 'private',
          showcase_asset_path: null,
          output_url: 'generated_images/user-1/durable/example.jpg',
        }),
      }));
      // is_public and showcase_asset_path follow the post inside the RPC's own
      // transaction (posts_sync_generation_exposure). Writing them here, after
      // the commit, is what used to let a private post keep a public generation.
      expect(generationUpdates).toEqual([{
        output_url: 'generated_images/user-1/durable/example.jpg',
      }]);
      // Removed only after the post row no longer points at it, together with
      // any legacy media row of this post that still serves the same copy.
      expect(dependencies.removeGenerationShowcaseDerivative).toHaveBeenCalledWith(expect.objectContaining({
        generationId: 'generation-1',
        showcaseAssetPath: 'showcase/generation-1/example.abc123.jpg',
        postId: 'post-1',
      }));
      expect(dependencies.createGenerationShowcaseDerivative).not.toHaveBeenCalled();
    });

    // Unlisted is "Anyone with the link" (owner, 2026-12-02): its page still
    // serves the creation, so it keeps a copy to serve and nothing is taken down.
    it('keeps the copy its page serves when a public post goes unlisted', async () => {
      const { client } = createSupabaseMock({
        post: generatedPost,
        bundle: null,
        generation: generationRow,
      });
      const dependencies = createDependencies({
        // The RPC answers what it stored.
        updatePostWithResourceBundleAtomically: vi.fn(async ({ patch }: { patch: { visibility?: string } }) => ({
          postId: 'post-1',
          visibility: patch.visibility as 'public' | 'unlisted' | 'private',
          bundleId: null,
          bundleStatus: null,
        })),
      });

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { visibility: 'unlisted' },
        dependencies,
      });

      expect(result).toMatchObject({ ok: true, body: { visibility: 'unlisted', showcasePath: '/showcase/post-1' } });
      expect(dependencies.createGenerationShowcaseDerivative).toHaveBeenCalledWith(expect.objectContaining({
        generationId: 'generation-1',
        privateMedia: false,
      }));
      expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
        patch: expect.objectContaining({ visibility: 'unlisted', showcase_asset_path: expect.any(String) }),
      }));
    });

    it('keeps the current visibility when the private copy cannot be secured', async () => {
      const { client, generationUpdates } = createSupabaseMock({
        post: generatedPost,
        bundle: null,
        generation: generationRow,
      });
      const dependencies = createDependencies({
        ensureDurableGenerationMedia: vi.fn(async () => {
          throw new Error('storage unavailable');
        }),
      });

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { visibility: 'private' },
        dependencies,
      });

      expect(result).toEqual({
        ok: false,
        status: 500,
        body: { error: 'This post could not be made private because its preview could not be secured. The current visibility was kept.' },
      });
      expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
      expect(dependencies.removeGenerationShowcaseDerivative).not.toHaveBeenCalled();
      expect(generationUpdates).toEqual([]);
    });

    it('creates the public copy when going public, leaving the generation\'s exposure to the posts trigger', async () => {
      const { client, generationUpdates } = createSupabaseMock({
        post: { ...generatedPost, visibility: 'private', showcase_asset_path: null },
        bundle: null,
        generation: { ...generationRow, showcase_asset_path: null },
      });
      const dependencies = createDependencies({
        updatePostWithResourceBundleAtomically: vi.fn(async () => ({
          postId: 'post-1',
          visibility: 'public' as const,
          bundleId: null,
          bundleStatus: null,
        })),
      });

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { visibility: 'public' },
        dependencies,
      });

      expect(result).toMatchObject({ ok: true, body: { visibility: 'public', showcasePath: '/showcase/post-1' } });
      expect(dependencies.createGenerationShowcaseDerivative).toHaveBeenCalledWith(expect.objectContaining({
        generationId: 'generation-1',
        ownerUserId: 'user-1',
        outputUrl: 'generated_images/user-1/example.jpg',
        category: 'image',
      }));
      expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
        patch: expect.objectContaining({
          visibility: 'public',
          showcase_asset_path: 'showcase/generation-1/example.abc123.jpg',
        }),
      }));
      expect(generationUpdates).toEqual([]);
      expect(dependencies.ensureDurableGenerationMedia).not.toHaveBeenCalled();
      expect(dependencies.removeGenerationShowcaseDerivative).not.toHaveBeenCalled();
    });

    // The generation card shows the generation's own title and caption, and
    // the publish route has always mirrored edits onto it while the post is
    // exposed. Editing here now does the same, so the two surfaces agree.
    it('edits the title and caption of a generation-backed post and mirrors them to the generation', async () => {
      const { client, generationUpdates } = createSupabaseMock({
        post: generatedPost,
        bundle: null,
        generation: generationRow,
      });
      const updatePostWithResourceBundleAtomically = vi.fn<
        NonNullable<PostUpdateDependencies['updatePostWithResourceBundleAtomically']>
      >(async () => ({
        postId: 'post-1',
        visibility: 'public' as const,
        bundleId: null,
        bundleStatus: null,
      }));
      const dependencies = createDependencies({ updatePostWithResourceBundleAtomically });

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: {
          title: 'Golden hour study',
          description: 'Shot at golden hour.',
          body: 'Here is how I lit it.',
          // Dropped, not refused: the source of a creation post is this product.
          sourceTools: [{ toolLabel: 'Runway', toolSlug: 'runway' }],
          category: 'video',
        },
        dependencies,
      });

      expect(result).toMatchObject({ ok: true });
      const patch = updatePostWithResourceBundleAtomically.mock.calls[0]?.[0].patch ?? {};
      expect(patch).toMatchObject({
        title: 'Golden hour study',
        description: 'Shot at golden hour.',
        body: 'Here is how I lit it.',
        category: 'image',
      });
      expect(patch).not.toHaveProperty('source_tool');
      expect(dependencies.replacePostSourceTools).not.toHaveBeenCalled();
      expect(generationUpdates).toEqual([{ title: 'Golden hour study', description: 'Shot at golden hour.' }]);
      // No exposure change: no media work.
      expect(dependencies.createGenerationShowcaseDerivative).not.toHaveBeenCalled();
      expect(dependencies.ensureDurableGenerationMedia).not.toHaveBeenCalled();
    });

    it('mirrors a title edited while the post is private, so the creation card does not go stale', async () => {
      const { client, generationUpdates } = createSupabaseMock({
        post: { ...generatedPost, visibility: 'private', showcase_asset_path: null },
        bundle: null,
        generation: { ...generationRow, showcase_asset_path: null },
      });
      const dependencies = createDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { title: 'Renamed while private' },
        dependencies,
      });

      expect(result).toMatchObject({ ok: true });
      expect(generationUpdates).toEqual([{ title: 'Renamed while private' }]);
      expect(dependencies.createGenerationShowcaseDerivative).not.toHaveBeenCalled();
      expect(dependencies.ensureDurableGenerationMedia).not.toHaveBeenCalled();
    });

    // Owner, 2026-11-03: a creation's saved inputs can join its recipe from
    // the editor too, copied as its publish copies them. #677's review: planned
    // first, validated with the recipe, copied last, and reported back.
    describe('the creation’s saved inputs', () => {
      const privatePost = { ...generatedPost, visibility: 'private', showcase_asset_path: null };
      const promptItem = {
        id: 'recipe-prompt',
        type: 'prompt',
        role: 'primary',
        sectionId: null,
        title: 'Exact generation prompt',
        textContent: 'A sunset study in golden light.',
        sortOrder: 0,
        isPrimary: true,
        remixUse: 'text_template',
      };
      const copyPath = (inputId: string) => `user-1/generation-references/generation-1/00-reference-${inputId}.png`;
      const plannedInput = (inputId = 'input-1', title = 'Product') => ({
        item: {
          id: `reference-${inputId}`,
          scope: { kind: 'all' as const },
          type: 'reference_image' as const,
          role: 'style_reference' as const,
          sectionId: null,
          title,
          description: null,
          textContent: null,
          externalUrl: null,
          storagePath: copyPath(inputId),
          contentType: 'image/png',
          sizeBytes: null,
          workflowSnapshot: null,
          sortOrder: 0,
          isPrimary: true,
          remixUse: 'reference_only' as const,
        },
        source: { bucket: 'generation_inputs', filePath: `user-1/generation-1/${inputId}.png` },
      });
      const recipe = (accessMode: 'free' | 'none', items: unknown[] = [promptItem]) => (accessMode === 'none'
        ? { accessMode }
        : {
          accessMode,
          previewText: 'The prompt and the product reference.',
          resources: { allowRemix: false, items },
        });
      const copiedAll = (inputIds: string[]) => ({
        files: new Map(inputIds.map((id) => [`reference-${id}`, { contentType: 'image/webp', sizeBytes: 68 }] as const)),
        failedItemIds: new Set<string>(),
      });

      function referenceDependencies(overrides: Partial<PostUpdateDependencies> = {}) {
        return createDependencies({
          planGenerationReferenceCopies: vi.fn(async () => ({ ok: true as const, references: [plannedInput()] })),
          copyPlannedGenerationReferences: vi.fn(async () => copiedAll(['input-1'])),
          ...overrides,
        });
      }

      async function save(body: Record<string, unknown>, options: {
        dependencies?: ReturnType<typeof referenceDependencies>;
        generation?: Record<string, unknown>;
        bundle?: Record<string, unknown> | null;
      } = {}) {
        const { client, removals } = createSupabaseMock({
          post: privatePost,
          bundle: options.bundle === undefined ? { id: 'bundle-1', access_mode: 'free', status: 'draft' } : options.bundle,
          generation: options.generation ?? generationRow,
        });
        const dependencies = options.dependencies ?? referenceDependencies();
        const result = await updateOwnerPostForRoute({
          adminSupabase: client,
          ownerUserId: 'user-1',
          postId: 'post-1',
          body: { visibility: 'private', ...body },
          dependencies,
        });
        const written = vi.mocked(dependencies.updatePostWithResourceBundleAtomically).mock.calls[0]?.[0].bundle;
        return { result, dependencies, client, written, removals };
      }

      it('copies them into the recipe when an edit asks, and says what it added', async () => {
        const { result, dependencies, client, written } = await save({
          includeGenerationReferences: true,
          resourceBundle: recipe('free'),
        });

        expect(result).toMatchObject({ ok: true });
        expect(dependencies.planGenerationReferenceCopies).toHaveBeenCalledWith(expect.objectContaining({
          supabase: client,
          ownerUserId: 'user-1',
          generationId: 'generation-1',
        }));
        expect(dependencies.copyPlannedGenerationReferences).toHaveBeenCalledWith({ supabase: client, references: [plannedInput()] });
        expect((written?.resources?.items ?? []).map((item) => [item.id, item.storagePath ?? null, item.contentType ?? null])).toEqual([
          ['recipe-prompt', null, null],
          // With the type and size the copy read from the file.
          ['reference-input-1', copyPath('input-1'), 'image/webp'],
        ]);
        expect(result.ok && result.body).toMatchObject({
          recipeItemsAdded: [expect.objectContaining({ id: 'reference-input-1', storagePath: copyPath('input-1'), sizeBytes: 68 })],
          referencesNotCopied: 0,
        });
      });

      // Remix plan, phase 2 (owner, 2026-11-05): the creator can take files out of the recipe, and a
      // recipe missing some hands none of the creation's inputs over (the hand-over gives them all).
      it('copies none of the inputs the creator removed, and then hands no input over', async () => {
        const { result, dependencies, written } = await save({
          includeGenerationReferences: true,
          leaveOutGenerationReferenceIds: ['input-2'],
          resourceBundle: { ...recipe('free'), resources: { allowRemix: true, items: [promptItem] } },
        });

        expect(result).toMatchObject({ ok: true });
        expect(dependencies.planGenerationReferenceCopies).toHaveBeenCalledWith(expect.objectContaining({
          exceptRowIds: new Set(['input-2']),
        }));
        expect(written?.resources?.allowRemix).toBe(false);
      });

      it('keeps a recipe’s hand-over when no input was removed', async () => {
        const { dependencies, written } = await save({
          includeGenerationReferences: true,
          resourceBundle: { ...recipe('free'), resources: { allowRemix: true, items: [promptItem] } },
        }, { bundle: { id: 'bundle-1', access_mode: 'free', status: 'draft', allow_remix: true } });

        expect(dependencies.planGenerationReferenceCopies).toHaveBeenCalledWith(expect.not.objectContaining({
          exceptRowIds: expect.anything(),
        }));
        expect(written?.resources?.allowRemix).toBe(true);
      });

      // The review of phase 2, finding 2: a save that dropped a copy stored the hand-over off, and the
      // next save from the same page (a typo fix), a second tab or an installed app sent the switch it
      // read when it opened, which stored it on again: every input, the removed one too, went to buyers.
      it('never turns a creation recipe’s stored hand-over back on', async () => {
        const handOver = { ...recipe('free'), resources: { allowRemix: true, items: [promptItem] } };
        const storedOff = await save({ resourceBundle: handOver }, {
          bundle: { id: 'bundle-1', access_mode: 'free', status: 'published', allow_remix: false, resource_items: [promptItem] },
        });
        expect(storedOff.result).toMatchObject({ ok: true });
        expect(storedOff.written?.resources?.allowRemix).toBe(false);

        // A recipe it took down while people had it is the same row, taken up again.
        const retiredOff = await save({ resourceBundle: handOver }, {
          bundle: { id: 'bundle-1', access_mode: 'free', status: 'draft', allow_remix: false, retired_at: '2026-11-05T00:00:00.000Z' },
        });
        expect(retiredOff.written?.resources?.allowRemix).toBe(false);

        // The post's first recipe, and one stored with the hand-over on, keep what was sent.
        const first = await save({ resourceBundle: handOver }, { bundle: null });
        expect(first.written?.resources?.allowRemix).toBe(true);
        const storedOn = await save({ resourceBundle: handOver }, {
          bundle: { id: 'bundle-1', access_mode: 'free', status: 'published', allow_remix: true, resource_items: [promptItem] },
        });
        expect(storedOn.written?.resources?.allowRemix).toBe(true);
      });

      // The review of phase 2, finding 4: the creator removed an input whose copy the recipe held, and
      // the composer still sent the copy's card, so the recipe kept handing that file to its buyers.
      it('takes out a sent copy of an input the creator removed', async () => {
        const removedCopy = { ...plannedInput('input-2').item, sortOrder: 1, isPrimary: false };
        const keptCopy = { ...plannedInput('input-1').item, sortOrder: 2, isPrimary: false };
        const items = [promptItem, removedCopy, keptCopy];
        const { result, written } = await save({
          leaveOutGenerationReferenceIds: ['input-2'],
          resourceBundle: { ...recipe('free'), resources: { allowRemix: false, items } },
        }, { bundle: { id: 'bundle-1', access_mode: 'free', status: 'published', allow_remix: false, resource_items: items } });

        expect(result).toMatchObject({ ok: true });
        expect((written?.resources?.items ?? []).map((item) => item.id)).toEqual(['recipe-prompt', 'reference-input-1']);
      });

      // The review of phase 2: an editor deletes a copied file's item (an older one too, which names no
      // removed input); the live hand-over would give that file back to every remix.
      it('hands no input over once a save drops a copy of one the stored recipe held', async () => {
        const copyItem = { ...plannedInput().item, title: 'Product' };
        const stored = {
          id: 'bundle-1',
          access_mode: 'free',
          status: 'published',
          allow_remix: true,
          resource_items: [promptItem, copyItem],
        };
        const dropped = await save({
          resourceBundle: { ...recipe('free'), resources: { allowRemix: true, items: [promptItem] } },
        }, { bundle: stored });
        expect(dropped.result).toMatchObject({ ok: true });
        expect(dropped.written?.resources?.allowRemix).toBe(false);

        const kept = await save({
          resourceBundle: { ...recipe('free'), resources: { allowRemix: true, items: [promptItem, copyItem] } },
        }, { bundle: stored });
        expect(kept.result).toMatchObject({ ok: true });
        expect(kept.written?.resources?.allowRemix).toBe(true);
      });

      // The re-review of the max review's fixes: an older recipe handed every input over live; removing
      // one on an edit turns that off, so the inputs still in are copied, never dropped from the recipe.
      it('copies the inputs still in when removing one ends an older recipe’s live hand-over', async () => {
        const stored = {
          id: 'bundle-1',
          access_mode: 'free',
          status: 'published',
          allow_remix: true,
          resource_items: [promptItem],
        };
        const dependencies = referenceDependencies({
          planGenerationReferenceCopies: vi.fn(async () => ({ ok: true as const, references: [plannedInput('input-2', 'Kept')] })),
          copyPlannedGenerationReferences: vi.fn(async () => copiedAll(['input-2'])),
        });
        const { result, written } = await save({
          leaveOutGenerationReferenceIds: ['input-1'],
          resourceBundle: { ...recipe('free'), resources: { allowRemix: true, items: [promptItem] } },
        }, { bundle: stored, dependencies });

        expect(result).toMatchObject({ ok: true });
        expect(written?.resources?.allowRemix).toBe(false);
        expect(dependencies.planGenerationReferenceCopies).toHaveBeenCalledWith(expect.objectContaining({
          exceptRowIds: new Set(['input-1']),
        }));
        expect((written?.resources?.items ?? []).map((item) => item.id)).toContain('reference-input-2');
      });

      it('writes "Allow remixes" only when it is sent, and refuses one that is no switch', async () => {
        const off = await save({ allowRemixes: false, resourceBundle: recipe('free') });
        expect(vi.mocked(off.dependencies.updatePostWithResourceBundleAtomically).mock.calls[0]?.[0].patch)
          .toMatchObject({ remixes_allowed: false });

        const older = await save({ resourceBundle: recipe('free') });
        expect(vi.mocked(older.dependencies.updatePostWithResourceBundleAtomically).mock.calls[0]?.[0].patch)
          .not.toHaveProperty('remixes_allowed');

        const wrong = await save({ allowRemixes: 1, resourceBundle: recipe('free') });
        expect(wrong.result).toEqual({ ok: false, status: 400, body: { error: 'allowRemixes must be a boolean.' } });

        const wrongIds = await save({ leaveOutGenerationReferenceIds: 'input-2', resourceBundle: recipe('free') });
        expect(wrongIds.result).toEqual({ ok: false, status: 400, body: { error: 'leaveOutGenerationReferenceIds must list saved input ids.' } });
      });

      // The app reads these fields by the shared contract's example.
      it('answers with what the shared contract documents of a creation’s recipe', async () => {
        const { result } = await save({ includeGenerationReferences: true, resourceBundle: recipe('free') });
        const documented = mobileApiContract.endpoints.updatePost.response;
        for (const key of ['recipeItemsAdded', 'referencesNotCopied'] as const) {
          expect(documented, `the contract lacks "${key}"`).toHaveProperty(key);
          expect(result.ok && result.body, `the save lacks "${key}"`).toHaveProperty(key);
        }
        expect(Object.keys(documented.recipeItemsAdded[0]).sort())
          .toEqual(Object.keys((result.ok && result.body.recipeItemsAdded?.[0]) || {}).sort());
      });

      it('copies none unless asked, and none into no recipe', async () => {
        for (const body of [
          { resourceBundle: recipe('free') },
          { includeGenerationReferences: true, resourceBundle: recipe('none') },
        ]) {
          const { result, dependencies } = await save(body);
          expect(result).toMatchObject({ ok: true });
          expect(dependencies.planGenerationReferenceCopies).not.toHaveBeenCalled();
          expect(dependencies.copyPlannedGenerationReferences).not.toHaveBeenCalled();
        }
      });

      // #677's review: the edit validated the recipe before the inputs were
      // merged in, and refused a recipe of the inputs alone with 400.
      it('takes a recipe of the inputs alone, validated with them merged in', async () => {
        const { result, written } = await save({
          includeGenerationReferences: true,
          resourceBundle: recipe('free', []),
        });

        expect(result).toMatchObject({ ok: true });
        expect((written?.resources?.items ?? []).map((item) => item.id)).toEqual(['reference-input-1']);
      });

      // #677's review: the copy ran before every other check, so a refused save
      // still paid for it.
      it('copies nothing for a save that a later check refuses', async () => {
        const dependencies = referenceDependencies({
          getMarketplaceQualityErrorForPostBundle: vi.fn(async () => 'Improve this recipe before publishing: Add a useful preview.'),
        });
        const { result } = await save({
          visibility: 'public',
          includeGenerationReferences: true,
          resourceBundle: recipe('free'),
        }, { dependencies });

        expect(result).toMatchObject({ ok: false, status: 400 });
        expect(dependencies.copyPlannedGenerationReferences).not.toHaveBeenCalled();
        expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();

        const tooLong = referenceDependencies();
        const refusedTitle = await save({
          title: 'x'.repeat(TITLE_MAX_LENGTH + 1),
          includeGenerationReferences: true,
          resourceBundle: recipe('free'),
        }, { dependencies: tooLong });
        expect(refusedTitle.result).toMatchObject({ ok: false, status: 400, body: { field: 'title' } });
        expect(tooLong.copyPlannedGenerationReferences).not.toHaveBeenCalled();
      });

      // #677's re-review: a refused save removed the copy it had made, while a
      // save beside it could already have found that file at its path and named
      // it in its recipe. Each copy has one path per input, so the next save of
      // the recipe finds it there and copies nothing again.
      // #677's re-review: the database counts a title in characters, and refused
      // one the route's count had let through ("Cat 🐱") with a 500.
      it('answers the database’s refusal of the title as its own, with the code the composers offer Post without recipe on', async () => {
        const refusal = mobileApiContract.endpoints.updatePost.errors.recipeTitleTooShort;
        const dependencies = referenceDependencies({
          updatePostWithResourceBundleAtomically: vi.fn(async () => {
            throw new DefinitiveSupabaseMutationRejection({
              message: 'Improve this unlock before publishing: Add a clear listing title with at least 6 characters.',
            }, 400);
          }),
        });
        const { result, removals } = await save({ includeGenerationReferences: true, resourceBundle: recipe('free') }, { dependencies });

        expect(result).toEqual({ ok: false, status: refusal.status, body: refusal.response });
        // The copy it made waits at its path for the next save.
        expect(removals.flat()).not.toContain(copyPath('input-1'));
      });

      it('leaves the copies it made in place when the database refuses the write', async () => {
        const refused = referenceDependencies({
          updatePostWithResourceBundleAtomically: vi.fn(async () => {
            throw new DefinitiveSupabaseMutationRejection({ message: 'Improve this unlock before publishing' }, 400);
          }),
        });
        const definite = await save({ includeGenerationReferences: true, resourceBundle: recipe('free') }, { dependencies: refused });
        expect(definite.result).toMatchObject({ ok: false, status: 500 });
        expect(refused.copyPlannedGenerationReferences).toHaveBeenCalledTimes(1);
        expect(definite.removals.flat()).not.toContain(copyPath('input-1'));
      });

      it('leaves out, and counts, the inputs it could not copy', async () => {
        const dependencies = referenceDependencies({
          planGenerationReferenceCopies: vi.fn(async () => ({
            ok: true as const,
            references: [plannedInput('input-1'), plannedInput('input-2', 'Backdrop')],
          })),
          copyPlannedGenerationReferences: vi.fn(async () => ({
            ...copiedAll(['input-1']),
            failedItemIds: new Set(['reference-input-2']),
          })),
        });
        const { result, written } = await save({ includeGenerationReferences: true, resourceBundle: recipe('free') }, { dependencies });

        expect(result).toMatchObject({ ok: true, body: { referencesNotCopied: 1 } });
        expect((written?.resources?.items ?? []).map((item) => item.id)).toEqual(['recipe-prompt', 'reference-input-1']);
        expect(result.ok && result.body.recipeItemsAdded?.map((item) => item.id)).toEqual(['reference-input-1']);
      });

      it('refuses a recipe of the inputs alone when none could be copied, writing nothing', async () => {
        const dependencies = referenceDependencies({
          copyPlannedGenerationReferences: vi.fn(async () => ({
            files: new Map(),
            failedItemIds: new Set(['reference-input-1']),
          })),
        });
        const { result } = await save({ includeGenerationReferences: true, resourceBundle: recipe('free', []) }, { dependencies });

        expect(result).toEqual({
          ok: false,
          status: 500,
          body: { error: 'Could not copy this creation’s saved inputs into the recipe. Try again.' },
        });
        expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
      });

      // #677's review: the copy took no account of an operator's removal, which
      // the read of the recipe honours through `is_public`.
      it('copies none from a creation an operator removed or its creator archived, and says so', async () => {
        for (const offView of [
          { moderation_removed_at: '2026-11-02T00:00:00.000Z', archived_at: '2026-11-02T00:00:00.000Z' },
          { archived_at: '2026-11-02T00:00:00.000Z' },
        ]) {
          const { result, dependencies, written } = await save(
            { includeGenerationReferences: true, resourceBundle: recipe('free') },
            { generation: { ...generationRow, ...offView } },
          );

          expect(result).toMatchObject({ ok: true, body: { recipeItemsAdded: [], referencesNotCopied: 1 } });
          expect(dependencies.copyPlannedGenerationReferences).not.toHaveBeenCalled();
          expect((written?.resources?.items ?? []).map((item) => item.id)).toEqual(['recipe-prompt']);

          // #677's re-reviews: nor its exact prompt, which Remix withholds from
          // such a creation too, added here or sent as a composer's locked card.
          const note = { id: 'notes', type: 'note', role: 'primary', sectionId: null, title: 'Lighting', textContent: 'Key light at 45 degrees.', sortOrder: 0, isPrimary: true, remixUse: 'none' };
          const lockedCard = {
            id: 'creation-prompt', type: 'prompt', role: 'primary', sectionId: null, title: 'Exact generation prompt',
            textContent: 'A sunset study in golden light.', sortOrder: 1, isPrimary: false, remixUse: 'text_template',
          };
          const withoutPrompt = await save(
            { resourceBundle: recipe('free', [note, lockedCard]) },
            { generation: { ...generationRow, ...offView, prompt: 'A sunset study in golden light.' } },
          );
          expect(withoutPrompt.result).toMatchObject({ ok: true, body: { recipeItemsAdded: [] } });
          expect((withoutPrompt.written?.resources?.items ?? []).map((item) => item.id)).toEqual(['notes']);
        }
      });

      // #677's review: the editor re-copied every input on every save. The plan
      // here is the real one, reading the creation's one saved input, so the
      // test shows that no copy runs (#677's re-review: a stand-in plan that
      // still named a source proved nothing).
      it('hands the stored recipe’s copies to the plan, which then needs none of them again', async () => {
        const { planGenerationReferenceCopies } = await vi.importActual<typeof import('@/lib/post-resource-bundles-server')>(
          '@/lib/post-resource-bundles-server',
        );
        const inputRow = {
          id: 'input-1',
          generation_id: 'generation-1',
          user_id: 'user-1',
          media_type: 'image',
          role: 'reference',
          label: 'Product',
          storage_path: 'generation_inputs/user-1/generation-1/input-1.png',
          source_generation_id: null,
          sort_order: 0,
          metadata: null,
        };
        const inputReads: string[] = [];
        const inputsClient = {
          from(table: string) {
            inputReads.push(table);
            const query = {
              select: () => query,
              eq: () => query,
              order: async () => ({ data: [inputRow], error: null }),
            };
            return query;
          },
        } as unknown as SupabaseClient;
        const dependencies = referenceDependencies({
          planGenerationReferenceCopies: vi.fn((params) => planGenerationReferenceCopies({ ...params, supabase: inputsClient })),
        });
        const storedCopy = { ...plannedInput().item, contentType: 'image/webp', sizeBytes: 68 };

        // A composer that sends only the prompt back, as an older one does.
        const { result, written } = await save(
          { includeGenerationReferences: true, resourceBundle: recipe('free') },
          { dependencies, bundle: { id: 'bundle-1', access_mode: 'free', status: 'draft', resource_items: [promptItem, storedCopy] } },
        );

        expect(result).toMatchObject({ ok: true, body: { referencesNotCopied: 0 } });
        expect(inputReads).toEqual(['generation_input_media']);
        expect(dependencies.copyPlannedGenerationReferences).not.toHaveBeenCalled();
        expect((written?.resources?.items ?? []).map((item) => [item.id, item.storagePath ?? null, item.contentType ?? null])).toEqual([
          ['recipe-prompt', null, null],
          ['reference-input-1', copyPath('input-1'), 'image/webp'],
        ]);
      });

      // #677's re-reviews (decided there): a recipe people have, or had, gains
      // no exact prompt from the server. An older composer sends the recipe
      // back on every save, so a caption fix of a recipe people have revised it
      // with a prompt the seller had left out, and switching it off again did
      // not stick. A retired recipe counts: a save takes the same row up again.
      describe('the exact prompt and a recipe people have or had', () => {
        const noteItem = {
          id: 'notes', type: 'note', role: 'primary', sectionId: null, title: 'Lighting',
          textContent: 'Key light at 45 degrees.', sortOrder: 0, isPrimary: true, remixUse: 'none',
        };
        const creation = { ...generationRow, prompt: 'A sunset study in golden light.' };
        const storedRecipe = (people: { sales_count: number; free_unlock_count: number }) => ({
          id: 'bundle-1', access_mode: 'free', status: 'published', resource_items: [noteItem], ...people,
        });

        it('adds no prompt when an older composer saves a recipe people have', async () => {
          const { result, written } = await save(
            { title: 'Fixed caption typo', resourceBundle: recipe('free', [noteItem]) },
            { generation: creation, bundle: storedRecipe({ sales_count: 2, free_unlock_count: 1 }) },
          );

          expect(result).toMatchObject({ ok: true, body: { recipeItemsAdded: [] } });
          expect((written?.resources?.items ?? []).map((item) => item.id)).toEqual(['notes']);
        });

        it('keeps a prompt item the seller sends for a recipe people have, and adds nothing beside it', async () => {
          const lockedCard = {
            id: 'creation-prompt', type: 'prompt', role: 'primary', sectionId: null, title: 'Exact generation prompt',
            textContent: 'A sunset study in golden light.', sortOrder: 1, isPrimary: false, remixUse: 'text_template',
          };
          const { result, written } = await save(
            { resourceBundle: recipe('free', [noteItem, lockedCard]) },
            { generation: creation, bundle: storedRecipe({ sales_count: 0, free_unlock_count: 3 }) },
          );

          expect(result).toMatchObject({ ok: true, body: { recipeItemsAdded: [] } });
          expect((written?.resources?.items ?? []).map((item) => item.id)).toEqual(['notes', 'creation-prompt']);
        });

        it('adds no prompt to a retired recipe people had, which a save takes up again', async () => {
          const { result, written } = await save(
            { resourceBundle: recipe('free', [noteItem]) },
            {
              generation: creation,
              bundle: { ...storedRecipe({ sales_count: 1, free_unlock_count: 0 }), retired_at: '2026-10-30T00:00:00.000Z' },
            },
          );

          expect(result).toMatchObject({ ok: true, body: { recipeItemsAdded: [] } });
          expect((written?.resources?.items ?? []).map((item) => item.id)).toEqual(['notes']);
        });

        it('adds the prompt to a recipe nobody has yet', async () => {
          const { result, written } = await save(
            { resourceBundle: recipe('free', [noteItem]) },
            { generation: creation, bundle: storedRecipe({ sales_count: 0, free_unlock_count: 0 }) },
          );

          expect((written?.resources?.items ?? []).map((item) => item.id)).toEqual(['notes', 'creation-prompt-item']);
          expect(result.ok && result.body.recipeItemsAdded?.map((item) => item.id)).toEqual(['creation-prompt-item']);
        });
      });

      // Owner, 2026-11-03: every creation's recipe has its exact prompt, on the
      // server as in the composers (#677's review).
      it('adds the creation’s exact prompt to a recipe saved without a prompt item, and keeps a recipe’s own', async () => {
        const note = { id: 'notes', type: 'note', role: 'primary', sectionId: null, title: 'Lighting', textContent: 'Key light at 45 degrees.', sortOrder: 0, isPrimary: true, remixUse: 'none' };
        const creation = { ...generationRow, prompt: 'A sunset study in golden light.' };

        const added = await save({ resourceBundle: recipe('free', [note]) }, { generation: creation });
        expect((added.written?.resources?.items ?? []).map((item) => [item.id, item.title, item.textContent])).toEqual([
          ['notes', 'Lighting', 'Key light at 45 degrees.'],
          ['creation-prompt-item', 'Exact generation prompt', 'A sunset study in golden light.'],
        ]);
        expect(added.result.ok && added.result.body.recipeItemsAdded?.map((item) => item.id)).toEqual(['creation-prompt-item']);

        const own = { ...promptItem, title: 'My prompt', textContent: 'My own wording' };
        const kept = await save({ resourceBundle: recipe('free', [own]) }, { generation: creation });
        expect((kept.written?.resources?.items ?? []).map((item) => item.id)).toEqual(['recipe-prompt']);
        expect(kept.result.ok && kept.result.body.recipeItemsAdded).toEqual([]);
      });
    });

    it('refuses to replace the media of a generation-backed post', async () => {
      const { client } = createSupabaseMock({
        post: generatedPost,
        bundle: null,
        generation: generationRow,
      });
      const dependencies = createDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { mediaItems: [] },
        dependencies,
      });

      expect(result).toEqual({
        ok: false,
        status: 400,
        body: { error: 'A post made from a creation keeps its generated media. Publish a different creation to change it.' },
      });
      expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
    });

    // Publish files a creation made as a guest under the account the guest was
    // linked to. The generation keeps the guest's id, and its media the guest's
    // folder.
    describe('a creation its owner made as a guest', () => {
      const guestGeneration = {
        ...generationRow,
        user_id: 'guest-1',
        output_url: 'generated_images/guest-1/example.jpg',
      };
      const linkedGuest = [{ id: 'guest-1', merged_into_user_id: 'user-1' }];

      function update(
        body: Record<string, unknown>,
        options: {
          post?: Record<string, unknown>;
          generation?: Record<string, unknown>;
          profiles?: Array<Record<string, unknown>>;
          profilesError?: { message: string };
        } = {},
      ) {
        const mock = createSupabaseMock({
          post: options.post ?? generatedPost,
          bundle: null,
          generation: options.generation ?? guestGeneration,
          profiles: options.profiles ?? linkedGuest,
          profilesError: options.profilesError ?? null,
        });
        const dependencies = createDependencies({
          ensureDurableGenerationMedia: vi.fn(async () => ({
            outputUrl: 'generated_images/guest-1/durable/example.jpg',
            createdLocation: null,
          })),
        });
        const result = updateOwnerPostForRoute({
          adminSupabase: mock.client,
          ownerUserId: 'user-1',
          postId: 'post-1',
          body,
          dependencies,
        });
        return { result, dependencies, generationUpdates: mock.generationUpdates };
      }

      it('secures the private copy and drops the public one when going private', async () => {
        const { result, dependencies, generationUpdates } = update({ visibility: 'private' });

        await expect(result).resolves.toMatchObject({ ok: true, body: { visibility: 'private' } });
        expect(dependencies.ensureDurableGenerationMedia).toHaveBeenCalledWith(expect.objectContaining({
          generation: expect.objectContaining({ id: 'generation-1', userId: 'guest-1' }),
        }));
        expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
          patch: expect.objectContaining({
            visibility: 'private',
            showcase_asset_path: null,
            output_url: 'generated_images/guest-1/durable/example.jpg',
          }),
        }));
        expect(generationUpdates).toEqual([{ output_url: 'generated_images/guest-1/durable/example.jpg' }]);
        expect(dependencies.removeGenerationShowcaseDerivative).toHaveBeenCalledWith(expect.objectContaining({
          generationId: 'generation-1',
          showcaseAssetPath: 'showcase/generation-1/example.abc123.jpg',
          postId: 'post-1',
        }));
      });

      it("makes the public copy from the guest's folder when going public", async () => {
        const { result, dependencies } = update({ visibility: 'public' }, {
          post: { ...generatedPost, visibility: 'private', showcase_asset_path: null },
          generation: { ...guestGeneration, showcase_asset_path: null },
        });

        await expect(result).resolves.toMatchObject({ ok: true });
        expect(dependencies.createGenerationShowcaseDerivative).toHaveBeenCalledWith(expect.objectContaining({
          generationId: 'generation-1',
          ownerUserId: 'guest-1',
          outputUrl: 'generated_images/guest-1/example.jpg',
        }));
        expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
          patch: expect.objectContaining({
            visibility: 'public',
            showcase_asset_path: 'showcase/generation-1/example.abc123.jpg',
          }),
        }));
      });

      it('mirrors a title and caption edit to the creation', async () => {
        const { result, generationUpdates } = update({ title: 'Renamed', description: 'New caption.' });

        await expect(result).resolves.toMatchObject({ ok: true });
        expect(generationUpdates).toEqual([{ title: 'Renamed', description: 'New caption.' }]);
      });

      it('leaves alone a creation of a guest linked to another account', async () => {
        const { result, dependencies, generationUpdates } = update({ visibility: 'private' }, {
          profiles: [{ id: 'guest-1', merged_into_user_id: 'user-9' }],
        });

        await expect(result).resolves.toMatchObject({ ok: true });
        expect(dependencies.ensureDurableGenerationMedia).not.toHaveBeenCalled();
        expect(dependencies.removeGenerationShowcaseDerivative).not.toHaveBeenCalled();
        expect(generationUpdates).toEqual([]);
      });

      it('keeps the current visibility when the link cannot be read', async () => {
        const { result, dependencies, generationUpdates } = update({ visibility: 'private' }, {
          profilesError: { message: 'profiles unavailable' },
        });

        await expect(result).resolves.toEqual({ ok: false, status: 500, body: { error: 'Failed to update post.' } });
        expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
        expect(dependencies.removeGenerationShowcaseDerivative).not.toHaveBeenCalled();
        expect(generationUpdates).toEqual([]);
      });
    });

    // Deleting a creation keeps its post, the copy in the creation's folder and
    // the private original, and unlinks the post (`generation_id` is ON DELETE
    // SET NULL); the post records the creation in `deleted_generation_id`.
    describe('whose creation was deleted', () => {
      const unlinkedPost = { ...generatedPost, generation_id: null, deleted_generation_id: 'generation-1' };
      const privateUnlinkedPost = { ...unlinkedPost, visibility: 'private', showcase_asset_path: null };

      function update(
        body: Record<string, unknown>,
        options: {
          post?: Record<string, unknown>;
          postMedia?: Array<Record<string, unknown>>;
          profiles?: Array<Record<string, unknown>>;
          profilesError?: { message: string };
        } = {},
      ) {
        const mock = createSupabaseMock({
          post: options.post ?? unlinkedPost,
          bundle: null,
          postMedia: options.postMedia ?? [],
          // The creation's row is gone.
          generation: null,
          profiles: options.profiles ?? [],
          profilesError: options.profilesError ?? null,
        });
        const dependencies = createDependencies({
          // As the helper answers: an original already in the maker's folder
          // stays where it is, anything else is copied there.
          ensureDurableGenerationMedia: vi.fn(async ({ generation }: { generation: { userId: string; outputUrl: string | null } }) => ({
            outputUrl: generation.outputUrl?.startsWith(`generated_images/${generation.userId}/`)
              ? generation.outputUrl
              : `generated_images/${generation.userId}/durable/example.jpg`,
            createdLocation: null,
          })),
          // As the copier answers: it reads an original only from the folder of
          // the maker it is given (or a provider's address).
          createGenerationShowcaseDerivative: vi.fn(async ({ ownerUserId, outputUrl }: { ownerUserId: string; outputUrl: string }) => {
            if (!outputUrl.startsWith(`generated_images/${ownerUserId}/`)) {
              throw new Error('Unsupported media source for showcase publishing');
            }
            return 'showcase/generation-1/example.abc123.jpg';
          }),
        });
        const result = updateOwnerPostForRoute({
          adminSupabase: mock.client,
          ownerUserId: 'user-1',
          postId: 'post-1',
          body,
          dependencies,
        });
        return { result, dependencies, generationUpdates: mock.generationUpdates };
      }

      it('drops the public copy when going private, keeping the private original', async () => {
        const { result, dependencies, generationUpdates } = update({ visibility: 'private' });

        await expect(result).resolves.toMatchObject({ ok: true, body: { visibility: 'private' } });
        expect(dependencies.ensureDurableGenerationMedia).toHaveBeenCalledWith(expect.objectContaining({
          generation: expect.objectContaining({
            id: 'generation-1',
            userId: 'user-1',
            outputUrl: 'generated_images/user-1/example.jpg',
            showcaseAssetPath: 'showcase/generation-1/example.abc123.jpg',
          }),
        }));
        const patch = vi.mocked(dependencies.updatePostWithResourceBundleAtomically).mock.calls[0]?.[0].patch;
        expect(patch).toMatchObject({ visibility: 'private', showcase_asset_path: null });
        expect(patch).not.toHaveProperty('output_url');
        // Removed once the post no longer points at it, with the media rows
        // made from it, as for a live creation.
        expect(dependencies.removeGenerationShowcaseDerivative).toHaveBeenCalledWith(expect.objectContaining({
          generationId: 'generation-1',
          showcaseAssetPath: 'showcase/generation-1/example.abc123.jpg',
          postId: 'post-1',
        }));
        // There is no creation left to keep in step.
        expect(generationUpdates).toEqual([]);
      });

      it('makes the public copy again from the private original when going public', async () => {
        const { result, dependencies, generationUpdates } = update({ visibility: 'public', title: 'Back on show' }, {
          post: privateUnlinkedPost,
        });

        await expect(result).resolves.toMatchObject({ ok: true });
        expect(dependencies.createGenerationShowcaseDerivative).toHaveBeenCalledWith(expect.objectContaining({
          generationId: 'generation-1',
          ownerUserId: 'user-1',
          outputUrl: 'generated_images/user-1/example.jpg',
          category: 'image',
        }));
        expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
          patch: expect.objectContaining({
            visibility: 'public',
            showcase_asset_path: 'showcase/generation-1/example.abc123.jpg',
          }),
        }));
        expect(generationUpdates).toEqual([]);
      });

      it('refuses to replace its media', async () => {
        const { result, dependencies } = update({ mediaItems: [] });

        await expect(result).resolves.toEqual({
          ok: false,
          status: 400,
          body: { error: 'A post made from a creation keeps its generated media. Publish a different creation to change it.' },
        });
        expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
      });

      describe('made as a guest', () => {
        const guestOriginal = 'generated_images/guest-1/example.jpg';
        const linkedGuest = [{ id: 'guest-1', merged_into_user_id: 'user-1' }];

        it("drops the public copy when going private, keeping the original in the guest's folder", async () => {
          const { result, dependencies } = update({ visibility: 'private' }, {
            post: { ...unlinkedPost, output_url: guestOriginal },
            profiles: linkedGuest,
          });

          await expect(result).resolves.toMatchObject({ ok: true, body: { visibility: 'private' } });
          expect(dependencies.ensureDurableGenerationMedia).toHaveBeenCalledWith(expect.objectContaining({
            generation: expect.objectContaining({ id: 'generation-1', userId: 'guest-1', outputUrl: guestOriginal }),
          }));
          expect(dependencies.removeGenerationShowcaseDerivative).toHaveBeenCalledWith(expect.objectContaining({
            generationId: 'generation-1',
            showcaseAssetPath: 'showcase/generation-1/example.abc123.jpg',
          }));
        });

        it("makes the public copy from the guest's folder when going public", async () => {
          const { result, dependencies } = update({ visibility: 'public' }, {
            post: { ...privateUnlinkedPost, output_url: guestOriginal },
            profiles: linkedGuest,
          });

          await expect(result).resolves.toMatchObject({ ok: true });
          expect(dependencies.createGenerationShowcaseDerivative).toHaveBeenCalledWith(expect.objectContaining({
            generationId: 'generation-1',
            ownerUserId: 'guest-1',
            outputUrl: guestOriginal,
          }));
        });

        it('keeps the current visibility when the link cannot be read', async () => {
          const { result, dependencies } = update({ visibility: 'private' }, {
            post: { ...unlinkedPost, output_url: guestOriginal },
            profilesError: { message: 'profiles unavailable' },
          });

          await expect(result).resolves.toEqual({ ok: false, status: 500, body: { error: 'Failed to update post.' } });
          expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
          expect(dependencies.removeGenerationShowcaseDerivative).not.toHaveBeenCalled();
        });
      });

      // The folder is the post's (the database recorded it from the post's own
      // link), so its copy still goes; only the private copy needs a home, and
      // a stranger's folder, or none, is not one.
      it.each([
        ['sits in a stranger\'s folder', 'generated_images/user-9/example.jpg'],
        ['was never stored', null],
      ])("keeps a private copy in the owner's folder when the original %s", async (_case, outputUrl) => {
        const { result, dependencies } = update({ visibility: 'private' }, {
          post: { ...unlinkedPost, output_url: outputUrl },
          profiles: [{ id: 'user-9', merged_into_user_id: null }],
        });

        await expect(result).resolves.toMatchObject({ ok: true, body: { visibility: 'private' } });
        expect(dependencies.ensureDurableGenerationMedia).toHaveBeenCalledWith(expect.objectContaining({
          generation: expect.objectContaining({
            userId: 'user-1',
            outputUrl,
            showcaseAssetPath: 'showcase/generation-1/example.abc123.jpg',
          }),
        }));
        expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
          patch: expect.objectContaining({
            showcase_asset_path: null,
            output_url: 'generated_images/user-1/durable/example.jpg',
          }),
        }));
        expect(dependencies.removeGenerationShowcaseDerivative).toHaveBeenCalledWith(expect.objectContaining({
          generationId: 'generation-1',
          showcaseAssetPath: 'showcase/generation-1/example.abc123.jpg',
        }));
      });

      it("never makes a public copy from a stranger's original, and keeps the post private", async () => {
        const { result, dependencies } = update({ visibility: 'public' }, {
          post: { ...privateUnlinkedPost, output_url: 'generated_images/user-9/example.jpg' },
          profiles: [{ id: 'user-9', merged_into_user_id: null }],
        });

        await expect(result).resolves.toEqual({
          ok: false,
          status: 500,
          body: { error: 'The public copy of this creation could not be prepared. The current visibility was kept.' },
        });
        // Asked to read from the owner's folder, which does not hold it.
        expect(dependencies.createGenerationShowcaseDerivative).toHaveBeenCalledWith(expect.objectContaining({
          ownerUserId: 'user-1',
          outputUrl: 'generated_images/user-9/example.jpg',
        }));
        expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
      });

      // An older creation post kept its copy's path on the creation only, which
      // went with it; its gallery rows under the creation's folder still serve.
      it('drops the gallery rows of an older post whose copy was recorded on the creation only', async () => {
        const { result, dependencies } = update({ visibility: 'private' }, {
          post: { ...unlinkedPost, showcase_asset_path: null },
        });

        await expect(result).resolves.toMatchObject({ ok: true, body: { visibility: 'private' } });
        expect(dependencies.removeGenerationShowcaseDerivative).toHaveBeenCalledWith(expect.objectContaining({
          generationId: 'generation-1',
          showcaseAssetPath: null,
          postId: 'post-1',
        }));
      });

      // Both editors read such a post as an uploaded one (their read names no
      // creation) and send its stored media back on every save.
      describe('saved from an editor', () => {
        const coverRow = {
          id: 'media-1',
          media_key: 'media-0',
          sort_order: 0,
          storage_path: 'showcase/generation-1/example.abc123.jpg',
          media_kind: 'image',
          content_type: 'image/jpeg',
        };

        it('takes a save that restates its media, here a new title and a move to private', async () => {
          const { result, dependencies } = update(
            { title: 'Renamed', visibility: 'private', mediaItems: [{ existingId: 'media-1' }] },
            { postMedia: [coverRow] },
          );

          await expect(result).resolves.toMatchObject({ ok: true, body: { visibility: 'private' } });
          const saved = vi.mocked(dependencies.updatePostWithResourceBundleAtomically).mock.calls[0]?.[0];
          expect(saved?.patch).toMatchObject({ title: 'Renamed', visibility: 'private', showcase_asset_path: null });
          expect(saved).not.toHaveProperty('mediaItems');
          expect(dependencies.removeGenerationShowcaseDerivative).toHaveBeenCalledWith(expect.objectContaining({
            generationId: 'generation-1',
            postId: 'post-1',
          }));
        });

        it('takes the cover both editors make up for a post with no media rows', async () => {
          const { result, dependencies } = update(
            { title: 'Renamed', mediaItems: [{ existingId: 'post-1:cover', mediaKey: 'post-1:cover' }] },
            { post: privateUnlinkedPost },
          );

          await expect(result).resolves.toMatchObject({ ok: true });
          expect(vi.mocked(dependencies.updatePostWithResourceBundleAtomically).mock.calls[0]?.[0])
            .not.toHaveProperty('mediaItems');
        });

        it.each([
          ['adds an upload', [{ existingId: 'media-1' }, { mediaKey: 'new-1', storagePath: 'uploads/user-1/new.jpg', contentType: 'image/jpeg' }]],
          ['replaces its media', [{ mediaKey: 'new-1', storagePath: 'uploads/user-1/new.jpg', contentType: 'image/jpeg' }]],
          ['names a row the post does not have', [{ existingId: 'media-9' }]],
          ['moves a stored key', [{ existingId: 'media-1', mediaKey: 'other-key' }]],
          ['empties it', []],
        ])('still refuses a save that %s', async (_case, mediaItems) => {
          const { result, dependencies } = update({ mediaItems }, { postMedia: [coverRow] });

          await expect(result).resolves.toEqual({
            ok: false,
            status: 400,
            body: { error: 'A post made from a creation keeps its generated media. Publish a different creation to change it.' },
          });
          expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
        });
      });
    });
  });

  it('rejects clearly unsafe text before a public post update is persisted', async () => {
    const { client } = createSupabaseMock({ bundle: null });
    const updatePostWithResourceBundleAtomically = vi.fn();
    const listSourceToolsCatalog = vi.fn(async () => sourceToolCatalog);

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: {
        body: 'Step-by-step guide to make a bomb at home.',
        visibility: 'public',
      },
      dependencies: {
        listSourceToolsCatalog,
        getMarketplaceQualityErrorForPostBundle: vi.fn(),
        updatePostWithResourceBundleAtomically,
        replacePostSourceTools: vi.fn(),
        replacePostMediaItems: vi.fn(),
        createPostMediaPreview: vi.fn(),
      },
    });

    expect(result).toEqual({
      ok: false,
      status: 400,
      body: { error: PUBLIC_UGC_SAFETY_ERROR, field: 'body' },
    });
    expect(listSourceToolsCatalog).not.toHaveBeenCalled();
    expect(updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
  });

  it('invalidates the feed when follow-up metadata fails after the atomic post update commits', async () => {
    const { client } = createSupabaseMock({ bundle: null });
    const updatePostWithResourceBundleAtomically = vi.fn<
      NonNullable<PostUpdateDependencies['updatePostWithResourceBundleAtomically']>
    >(async () => ({
      postId: 'post-1',
      visibility: 'private' as const,
      bundleId: null,
      bundleStatus: null,
    }));
    const dependencies = {
      listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
      getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
      updatePostWithResourceBundleAtomically,
      replacePostSourceTools: vi.fn(async () => {
        throw new Error('source tool insert failed');
      }),
      replacePostMediaItems: vi.fn(async () => undefined),
      createPostMediaPreview: vi.fn(async () => null),
    } satisfies PostUpdateDependencies;

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: {
        title: 'Updated before metadata failure',
        visibility: 'private',
        sourceTools: [{
          toolLabel: 'magicbooklet',
          toolSlug: 'magicbooklet',
        }],
      },
      dependencies,
    });

    expect(result).toEqual({
      ok: false,
      status: 500,
      body: {
        error: 'Failed to save source tool metadata.',
        field: undefined,
      },
    });
    expect(updatePostWithResourceBundleAtomically).toHaveBeenCalledTimes(1);
    // Committed before the failure, and left private: every cached page at once.
    expect(cacheMocks.invalidateShowcaseFeedCache).toHaveBeenCalledTimes(1);
    expect(cacheMocks.invalidateShowcaseFeedAndRefreshPostPages).not.toHaveBeenCalled();
  });

  it('maps unavailable profile verification to a server failure', async () => {
    const { client } = createSupabaseMock({ bundle: null });
    const dependencies = {
      listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
      getMarketplaceQualityErrorForPostBundle: vi.fn(async () => (
        'Could not verify your creator profile right now. Try again.'
      )),
      updatePostWithResourceBundleAtomically: vi.fn(),
      replacePostSourceTools: vi.fn(async () => undefined),
      replacePostMediaItems: vi.fn(async () => undefined),
      createPostMediaPreview: vi.fn(async () => null),
    } satisfies PostUpdateDependencies;

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: {
        title: 'Helpful launch proof',
        body: 'A public proof post with enough detail for visitors.',
        visibility: 'public',
      },
      dependencies,
    });

    expect(result).toEqual({
      ok: false,
      status: 500,
      body: { error: 'Could not verify your creator profile right now. Try again.' },
    });
    expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
  });

  // Create and publish already name the field and the way to fix it; an edit
  // that makes a post public sent the sentence alone, so a client had nothing
  // to offer but the text.
  it('answers an incomplete profile with the same repair action create and publish send', async () => {
    const { client } = createSupabaseMock({ bundle: null });
    const dependencies = {
      listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
      getMarketplaceQualityErrorForPostBundle: vi.fn(async () => (
        'Complete your profile before publishing publicly: choose a custom handle and add your display name.'
      )),
      updatePostWithResourceBundleAtomically: vi.fn(),
      replacePostSourceTools: vi.fn(async () => undefined),
      replacePostMediaItems: vi.fn(async () => undefined),
      createPostMediaPreview: vi.fn(async () => null),
    } satisfies PostUpdateDependencies;

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: {
        title: 'Helpful launch proof',
        body: 'A public proof post with enough detail for visitors.',
        visibility: 'public',
      },
      dependencies,
    });

    expect(result).toEqual({
      ok: false,
      status: 400,
      body: {
        error: 'Complete your profile before publishing publicly: choose a custom handle and add your display name.',
        field: 'profile',
        actionHref: '/profile',
        actionLabel: 'Complete profile and return',
      },
    });
    expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
  });

  // Owner, 2026-11-03: the composers answer this refusal with "Post without
  // recipe" (an edit's asks first where the post has a recipe), which they
  // find by its code.
  it('answers a title too short for its recipe with the refusal the fixture pins', async () => {
    const refusal = mobileApiContract.endpoints.updatePost.errors.recipeTitleTooShort;
    const { client } = createSupabaseMock({ bundle: null });
    const dependencies = {
      listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
      getMarketplaceQualityErrorForPostBundle: vi.fn(async () => refusal.response.error),
      updatePostWithResourceBundleAtomically: vi.fn(),
      replacePostSourceTools: vi.fn(async () => undefined),
      replacePostMediaItems: vi.fn(async () => undefined),
      createPostMediaPreview: vi.fn(async () => null),
    } satisfies PostUpdateDependencies;

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: {
        title: 'Cat',
        body: 'A public proof post with enough detail for visitors.',
        visibility: 'public',
      },
      dependencies,
    });

    expect(result).toEqual({ ok: false, status: refusal.status, body: refusal.response });
    expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
  });

  // replace_post_media deletes and re-inserts every row, so a save gives each
  // item a new id. A page that stays open after saving needs those ids, and to
  // know which new upload became which row, for its next save.
  it("answers a saved edit with the post's media rows as they now are, in order", async () => {
    const postMedia: Array<Record<string, unknown>> = [{
      id: 'media-a',
      media_key: 'proof-a',
      storage_path: 'posts/post-1/a.jpg',
      preview_storage_path: null,
      external_url: null,
      media_kind: 'image',
      content_type: 'image/jpeg',
      original_name: 'a.jpg',
      width: null,
      height: null,
      duration_seconds: null,
      sort_order: 0,
    }];
    const { client } = createSupabaseMock({
      bundle: null,
      postMedia,
      downloadedMedia: blobOfSize(1024, 'image/jpeg'),
      post: {
        id: 'post-1',
        user_id: 'user-1',
        generation_id: null,
        visibility: 'private',
        title: 'Proof post',
        description: null,
        prompt: null,
        body: null,
        category: 'image',
        post_format: 'media',
        source_tool: null,
        source_tool_slug: null,
        source_kind: 'external',
        archived_at: null,
        showcase_asset_path: 'posts/post-1/a.jpg',
        output_url: null,
        review_status: 'visible',
      },
    });
    const updatePostWithResourceBundleAtomically = vi.fn<
      NonNullable<PostUpdateDependencies['updatePostWithResourceBundleAtomically']>
    >(async ({ mediaItems }) => {
      // What the RPC leaves behind: the same keys and order, every row new.
      postMedia.splice(0, postMedia.length, ...(mediaItems ?? []).map((item) => ({
        id: `saved-${item.mediaKey}`,
        media_key: item.mediaKey,
        storage_path: item.storagePath,
        external_url: null,
        media_kind: item.mediaKind,
        content_type: item.contentType,
        original_name: item.originalName,
        width: null,
        height: null,
        duration_seconds: null,
        sort_order: item.sortOrder,
      })));
      return {
        postId: 'post-1',
        visibility: 'private' as const,
        bundleId: null,
        bundleStatus: null,
      };
    });

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: {
        mediaItems: [
          {
            mediaKey: 'proof-new',
            storagePath: 'uploads/user-1/new.jpg',
            contentType: 'image/jpeg',
            originalName: 'new.jpg',
          },
          { existingId: 'media-a', mediaKey: 'proof-a' },
        ],
      },
      dependencies: {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        updatePostWithResourceBundleAtomically,
        replacePostSourceTools: vi.fn(async () => undefined),
        replacePostMediaItems: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
      },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('Expected the edit to save');
    expect(result.body.mediaItems).toEqual([
      { id: 'saved-proof-new', mediaKey: 'proof-new' },
      { id: 'saved-proof-a', mediaKey: 'proof-a' },
    ]);
  });

  it('preserves stable media keys when existing proof media is reordered', async () => {
    const postMedia = [
      {
        id: 'media-a',
        media_key: 'proof-a',
        storage_path: 'posts/post-1/a.jpg',
        display_storage_path: 'posts/post-1/a.display.webp',
        preview_storage_path: null,
        external_url: null,
        media_kind: 'image',
        content_type: 'image/jpeg',
        original_name: 'a.jpg',
        width: null,
        height: null,
        duration_seconds: null,
        sort_order: 0,
      },
      {
        id: 'media-b',
        media_key: 'proof-b',
        storage_path: 'posts/post-1/b.jpg',
        preview_storage_path: null,
        external_url: null,
        media_kind: 'image',
        content_type: 'image/jpeg',
        original_name: 'b.jpg',
        width: null,
        height: null,
        duration_seconds: null,
        sort_order: 1,
      },
    ];
    const { client } = createSupabaseMock({
      bundle: null,
      postMedia,
      post: {
        id: 'post-1',
        user_id: 'user-1',
        generation_id: null,
        visibility: 'private',
        title: 'Proof post',
        description: null,
        prompt: null,
        body: null,
        category: 'image',
        post_format: 'media',
        source_tool: null,
        source_tool_slug: null,
        source_kind: 'external',
        archived_at: null,
        showcase_asset_path: 'posts/post-1/a.jpg',
        output_url: null,
        review_status: 'visible',
      },
    });
    const updatePostWithResourceBundleAtomically = vi.fn<
      NonNullable<PostUpdateDependencies['updatePostWithResourceBundleAtomically']>
    >(async () => ({
      postId: 'post-1',
      visibility: 'private' as const,
      bundleId: 'bundle-1',
      bundleStatus: 'draft' as const,
    }));

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: {
        mediaItems: [
          { existingId: 'media-b', mediaKey: 'proof-b' },
          { existingId: 'media-a', mediaKey: 'proof-a' },
        ],
        resourceBundle: {
          accessMode: 'free',
          resources: {
            items: [{
              id: 'prompt-a',
              scope: { kind: 'media', mediaKeys: ['proof-a'] },
              type: 'prompt',
              title: 'Proof A prompt',
              textContent: 'Use the prompt for proof A.',
            }],
          },
        },
      },
      dependencies: {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        updatePostWithResourceBundleAtomically,
        replacePostSourceTools: vi.fn(async () => undefined),
        replacePostMediaItems: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
      },
    });

    expect(result.ok).toBe(true);
    expect(updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
      mediaItems: [
        expect.objectContaining({ mediaKey: 'proof-b', sortOrder: 0 }),
        expect.objectContaining({ mediaKey: 'proof-a', sortOrder: 1, displayStoragePath: 'posts/post-1/a.display.webp' }),
      ],
    }));
  });

  it('rejects a new upload that reuses the stable key of removed proof media', async () => {
    const postMedia = [{
      id: 'media-old',
      media_key: 'proof-old',
      storage_path: 'posts/post-1/old.jpg',
      external_url: null,
      media_kind: 'image',
      content_type: 'image/jpeg',
      original_name: 'old.jpg',
      width: null,
      height: null,
      duration_seconds: null,
      sort_order: 0,
    }];
    const { client, copied } = createSupabaseMock({ bundle: null, postMedia });
    const updatePostWithResourceBundleAtomically = vi.fn();

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: {
        mediaItems: [{
          mediaKey: 'proof-old',
          storagePath: 'uploads/user-1/replacement.jpg',
          contentType: 'image/jpeg',
          originalName: 'replacement.jpg',
        }],
      },
      dependencies: {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        updatePostWithResourceBundleAtomically,
        replacePostSourceTools: vi.fn(async () => undefined),
        replacePostMediaItems: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
      },
    });

    expect(result).toEqual({
      ok: false,
      status: 400,
      // A key the post already holds is a client naming its media by stale
      // rows: the field tells it to read them back before saving again.
      body: { error: 'New uploads must use a new post media key.', field: 'mediaItems' },
    });
    expect(copied).toEqual([]);
    expect(updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
  });

  it('tells a client its media ids are stale when it names a row the post no longer has', async () => {
    const postMedia = [{
      id: 'media-reinserted',
      media_key: 'proof-a',
      storage_path: 'posts/post-1/a.jpg',
      external_url: null,
      media_kind: 'image',
      content_type: 'image/jpeg',
      original_name: 'a.jpg',
      width: null,
      height: null,
      duration_seconds: null,
      sort_order: 0,
    }];
    const { client, copied } = createSupabaseMock({ bundle: null, postMedia });
    const updatePostWithResourceBundleAtomically = vi.fn();

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      // The id this row had before a save re-inserted it.
      body: { mediaItems: [{ existingId: 'media-before-the-save' }] },
      dependencies: {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        updatePostWithResourceBundleAtomically,
        replacePostSourceTools: vi.fn(async () => undefined),
        replacePostMediaItems: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
      },
    });

    expect(result).toEqual({
      ok: false,
      status: 400,
      body: { error: 'An existing media item no longer belongs to this post.', field: 'mediaItems' },
    });
    expect(copied).toEqual([]);
    expect(updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
  });

  it('rolls back promoted storage when the atomic media commit is definitively rejected', async () => {
    const oldStoragePath = 'posts/post-1/old.jpg';
    const { client, copied, removals } = createSupabaseMock({
      bundle: null,
      stagedInfo: { size: 1024, contentType: 'video/mp4' },
      postMedia: [{
        id: 'media-old',
        media_key: 'proof-old',
        storage_path: oldStoragePath,
        external_url: null,
        media_kind: 'image',
        content_type: 'image/jpeg',
        original_name: 'old.jpg',
        width: null,
        height: null,
        duration_seconds: null,
        sort_order: 0,
      }],
    });
    const updatePostWithResourceBundleAtomically = vi.fn(async () => {
      throw new DefinitiveSupabaseMutationRejection(
        { code: '23514', message: 'replace_post_media rejected the write' },
        409,
      );
    });

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: {
        title: 'This must roll back with media',
        mediaItems: [{
          mediaKey: 'proof-new',
          storagePath: 'uploads/user-1/replacement.mp4',
          contentType: 'video/mp4',
          originalName: 'replacement.mp4',
        }],
        resourceBundle: { accessMode: 'none' },
      },
      dependencies: {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        updatePostWithResourceBundleAtomically,
        replacePostSourceTools: vi.fn(async () => undefined),
        replacePostMediaItems: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
      },
    });

    expect(result).toMatchObject({
      ok: false,
      status: 500,
      body: { error: 'Failed to update post.' },
    });
    expect(updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(
      expect.objectContaining({
        patch: expect.objectContaining({ title: 'This must roll back with media' }),
        mediaItems: [expect.objectContaining({ mediaKey: 'proof-new' })],
      }),
    );
    expect(copied).toHaveLength(1);
    expect(removals).toContainEqual([copied[0].to]);
    expect(removals.flat()).not.toContain(oldStoragePath);
    expect(cacheMocks.invalidateShowcaseFeedCache).not.toHaveBeenCalled();
    expect(cacheMocks.invalidateShowcaseFeedAndRefreshPostPages).not.toHaveBeenCalled();
  });

  it('removes a dropped video item together with its preview and feed rendition', async () => {
    const { client, removals } = createSupabaseMock({
      bundle: null,
      stagedInfo: { size: 13 * 1024 * 1024, contentType: 'video/mp4' },
      postMedia: [{
        id: 'media-old',
        media_key: 'proof-old',
        storage_path: 'posts/post-1/a/clip.mp4',
        preview_storage_path: 'posts/post-1/a/clip.preview.webp',
        rendition_storage_path: 'posts/post-1/a/clip.feed.mp4',
        external_url: null,
        media_kind: 'video',
        content_type: 'video/mp4',
        original_name: 'clip.mp4',
        width: null,
        height: null,
        duration_seconds: null,
        sort_order: 0,
      }],
      post: {
        id: 'post-1',
        user_id: 'user-1',
        generation_id: null,
        visibility: 'private',
        title: 'Proof post',
        description: null,
        prompt: null,
        body: null,
        category: 'video',
        post_format: 'media',
        source_tool: null,
        source_tool_slug: null,
        source_kind: 'external',
        archived_at: null,
        showcase_asset_path: 'posts/post-1/a/clip.mp4',
        output_url: null,
        review_status: 'visible',
      },
    });

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: {
        mediaItems: [{
          mediaKey: 'proof-new',
          storagePath: 'uploads/user-1/new.mp4',
          contentType: 'video/mp4',
          originalName: 'new.mp4',
        }],
        resourceBundle: { accessMode: 'none' },
      },
      dependencies: {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        updatePostWithResourceBundleAtomically: vi.fn(async () => ({
          postId: 'post-1',
          visibility: 'private' as const,
          bundleId: null,
          bundleStatus: null,
        })),
        replacePostSourceTools: vi.fn(async () => undefined),
        replacePostMediaItems: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
      },
    });

    expect(result.ok).toBe(true);
    // The dropped item's feed rendition is its own public object: leaving it
    // behind keeps the exact URL the feed was serving fetchable forever.
    expect(removals).toContainEqual([
      'posts/post-1/a/clip.mp4',
      'posts/post-1/a/clip.preview.webp',
      'posts/post-1/a/clip.feed.mp4',
    ]);
  });

  // Review, 2026-11-17: the replaced files are deleted with the save, so the
  // one stale serve a background refresh allows would draw the post's page
  // with broken media. Its own page is drawn again at once instead.
  it('draws a public post\'s own page again at once when an edit deletes media it drew', async () => {
    const { client, removals } = createSupabaseMock({
      bundle: null,
      stagedInfo: { size: 13 * 1024 * 1024, contentType: 'video/mp4' },
      postMedia: [{
        id: 'media-old',
        media_key: 'proof-old',
        storage_path: 'posts/post-1/a/clip.mp4',
        preview_storage_path: 'posts/post-1/a/clip.preview.webp',
        rendition_storage_path: 'posts/post-1/a/clip.feed.mp4',
        external_url: null,
        media_kind: 'video',
        content_type: 'video/mp4',
        original_name: 'clip.mp4',
        width: null,
        height: null,
        duration_seconds: null,
        sort_order: 0,
      }],
      post: {
        id: 'post-1',
        user_id: 'user-1',
        generation_id: null,
        visibility: 'public',
        title: 'Proof post',
        description: null,
        prompt: null,
        body: null,
        category: 'video',
        post_format: 'media',
        source_tool: null,
        source_tool_slug: null,
        source_kind: 'external',
        archived_at: null,
        showcase_asset_path: 'posts/post-1/a/clip.mp4',
        output_url: null,
        review_status: 'visible',
        is_nsfw: false,
      },
    });

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: {
        visibility: 'public',
        mediaItems: [{
          mediaKey: 'proof-new',
          storagePath: 'uploads/user-1/new.mp4',
          contentType: 'video/mp4',
          originalName: 'new.mp4',
        }],
        resourceBundle: { accessMode: 'none' },
      },
      dependencies: {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        updatePostWithResourceBundleAtomically: vi.fn(async () => ({
          postId: 'post-1',
          visibility: 'public' as const,
          bundleId: null,
          bundleStatus: null,
        })),
        replacePostSourceTools: vi.fn(async () => undefined),
        replacePostMediaItems: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
      },
    });

    expect(result.ok).toBe(true);
    expect(removals).toContainEqual(expect.arrayContaining(['posts/post-1/a/clip.mp4']));
    expect(cacheMocks.invalidateShowcaseFeedAndRefreshPostPages.mock.calls).toEqual([[client, {
      postId: 'post-1',
      generationId: null,
      creatorId: 'user-1',
      arrived: false,
      mediaRemoved: true,
    }]]);
    expect(cacheMocks.invalidateShowcaseFeedCache).not.toHaveBeenCalled();
  });

  it('never passes foreign or encoded post media paths to service-role removal', async () => {
    const unsafePaths = [
      'posts/post-2/private.mp4',
      'posts/post-1/%252e%252e/post-2/private.preview.webp',
      'posts%252fpost-1%252fprivate.feed.mp4',
      'posts\\post-1\\private.teaser.mp4',
    ];
    const { client, removals } = createSupabaseMock({
      bundle: null,
      stagedInfo: { size: 13 * 1024 * 1024, contentType: 'video/mp4' },
      postMedia: [{
        id: 'media-unsafe',
        media_key: 'proof-unsafe',
        storage_path: unsafePaths[0],
        preview_storage_path: unsafePaths[1],
        rendition_storage_path: unsafePaths[2],
        teaser_storage_path: unsafePaths[3],
        external_url: null,
        media_kind: 'video',
        content_type: 'video/mp4',
        original_name: 'private.mp4',
        width: null,
        height: null,
        duration_seconds: null,
        sort_order: 0,
      }],
    });

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: {
        mediaItems: [{
          mediaKey: 'proof-new',
          storagePath: 'uploads/user-1/new.mp4',
          contentType: 'video/mp4',
          originalName: 'new.mp4',
        }],
        resourceBundle: { accessMode: 'none' },
      },
      dependencies: {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        updatePostWithResourceBundleAtomically: vi.fn(async () => ({
          postId: 'post-1',
          visibility: 'private' as const,
          bundleId: null,
          bundleStatus: null,
        })),
        replacePostSourceTools: vi.fn(async () => undefined),
        replacePostMediaItems: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
      },
    });

    expect(result.ok).toBe(true);
    for (const unsafePath of unsafePaths) {
      expect(removals.flat()).not.toContain(unsafePath);
    }
  });

  it('keeps original, preview, and rendition objects pinned by a purchased revision', async () => {
    const purchasedPaths = {
      storage_path: 'posts/post-1/a/clip.mp4',
      preview_storage_path: 'posts/post-1/a/clip.preview.webp',
      rendition_storage_path: 'posts/post-1/a/clip.feed.mp4',
    };
    const { client, removals } = createSupabaseMock({
      bundle: null,
      stagedInfo: { size: 13 * 1024 * 1024, contentType: 'video/mp4' },
      purchasedMediaRows: [{ ...purchasedPaths, sort_order: 0 }],
      postMedia: [{
        id: 'media-old',
        media_key: 'proof-old',
        ...purchasedPaths,
        external_url: null,
        media_kind: 'video',
        content_type: 'video/mp4',
        original_name: 'clip.mp4',
        width: null,
        height: null,
        duration_seconds: null,
        sort_order: 0,
      }],
      post: {
        id: 'post-1',
        user_id: 'user-1',
        generation_id: null,
        visibility: 'private',
        title: 'Proof post',
        description: null,
        prompt: null,
        body: null,
        category: 'video',
        post_format: 'media',
        source_tool: null,
        source_tool_slug: null,
        source_kind: 'external',
        archived_at: null,
        showcase_asset_path: purchasedPaths.storage_path,
        output_url: null,
        review_status: 'visible',
      },
    });

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: {
        mediaItems: [{
          mediaKey: 'proof-new',
          storagePath: 'uploads/user-1/new.mp4',
          contentType: 'video/mp4',
          originalName: 'new.mp4',
        }],
        resourceBundle: { accessMode: 'none' },
      },
      dependencies: {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        updatePostWithResourceBundleAtomically: vi.fn(async () => ({
          postId: 'post-1',
          visibility: 'private' as const,
          bundleId: null,
          bundleStatus: null,
        })),
        replacePostSourceTools: vi.fn(async () => undefined),
        replacePostMediaItems: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
      },
    });

    expect(result.ok).toBe(true);
    expect(removals.flat()).not.toEqual(expect.arrayContaining(Object.values(purchasedPaths)));
  });

  it('keeps order-quoted proof objects while a cash checkout is still pending', async () => {
    const quotedPaths = {
      storage_path: 'posts/post-1/a/quoted.mp4',
      preview_storage_path: 'posts/post-1/a/quoted.preview.webp',
      rendition_storage_path: 'posts/post-1/a/quoted.feed.mp4',
    };
    const { client, removals } = createSupabaseMock({
      bundle: { id: 'bundle-1', access_mode: 'paid', status: 'draft' },
      pendingOrderRows: [{
        quoted_media: [{ ...quotedPaths, media_kind: 'video', sort_order: 0 }],
      }],
      postMedia: [{
        id: 'media-old',
        media_key: 'proof-old',
        ...quotedPaths,
        external_url: null,
        media_kind: 'video',
        content_type: 'video/mp4',
        original_name: 'quoted.mp4',
        width: null,
        height: null,
        duration_seconds: null,
        sort_order: 0,
      }],
      post: {
        id: 'post-1',
        user_id: 'user-1',
        generation_id: null,
        visibility: 'private',
        title: 'Proof post',
        description: null,
        prompt: null,
        body: null,
        category: 'video',
        post_format: 'media',
        source_tool: null,
        source_tool_slug: null,
        source_kind: 'external',
        archived_at: null,
        showcase_asset_path: quotedPaths.storage_path,
        output_url: null,
        review_status: 'visible',
      },
    });

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: {
        mediaItems: [{
          mediaKey: 'proof-new',
          storagePath: 'uploads/user-1/new.mp4',
          contentType: 'video/mp4',
          originalName: 'new.mp4',
        }],
        resourceBundle: { accessMode: 'none' },
      },
      dependencies: {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        updatePostWithResourceBundleAtomically: vi.fn(async () => ({
          postId: 'post-1',
          visibility: 'private' as const,
          bundleId: null,
          bundleStatus: null,
        })),
        replacePostSourceTools: vi.fn(async () => undefined),
        replacePostMediaItems: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
      },
    });

    expect(result.ok).toBe(true);
    expect(removals.flat()).not.toEqual(expect.arrayContaining(Object.values(quotedPaths)));
  });

  it('rejects edited media larger than its kind allows before it reaches the public bucket', async () => {
    // The signed upload could only check a client-declared size, and the
    // uploads bucket's own ceiling is 250 MB for every kind -- so without this
    // check an oversized image reaches showcase_media through edit even though
    // the create path would have rejected the same bytes.
    const { client, uploaded, copied, downloads } = createSupabaseMock({
      bundle: null,
      stagedInfo: { size: 26 * 1024 * 1024, contentType: 'image/jpeg' },
      downloadedMedia: blobOfSize(26 * 1024 * 1024, 'image/jpeg'),
      post: {
        id: 'post-1',
        user_id: 'user-1',
        generation_id: null,
        visibility: 'private',
        title: 'Proof post',
        description: null,
        prompt: null,
        body: null,
        category: 'image',
        post_format: 'media',
        source_tool: null,
        source_tool_slug: null,
        source_kind: 'external',
        archived_at: null,
        showcase_asset_path: 'posts/post-1/a.jpg',
        output_url: null,
        review_status: 'visible',
      },
    });

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: {
        mediaItems: [{
          mediaKey: 'proof-a',
          storagePath: 'uploads/user-1/oversized.jpg',
          contentType: 'image/jpeg',
          originalName: 'oversized.jpg',
        }],
        resourceBundle: { accessMode: 'none' },
      },
      dependencies: {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        updatePostWithResourceBundleAtomically: vi.fn(async () => ({
          postId: 'post-1',
          visibility: 'private' as const,
          bundleId: null,
          bundleStatus: null,
        })),
        replacePostSourceTools: vi.fn(async () => undefined),
        replacePostMediaItems: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
      },
    });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('Expected the oversized edit to be rejected');
    expect(result.status).toBe(400);
    expect(result.body.error).toContain('25 MB');
    expect(uploaded).toEqual([]);
    // Rejected from storage metadata, so the oversized bytes are never read and
    // never promoted into the public bucket.
    expect(copied).toEqual([]);
    expect(downloads).toEqual([]);
  });

  it('rejects an edit whose new video reports a duration over the ceiling', async () => {
    const { client, copied } = createSupabaseMock({
      bundle: null,
      stagedInfo: { size: 13 * 1024 * 1024, contentType: 'video/mp4' },
      downloadedMedia: blobOfSize(13 * 1024 * 1024, 'video/mp4'),
      post: {
        id: 'post-1',
        user_id: 'user-1',
        generation_id: null,
        visibility: 'private',
        title: 'Proof post',
        description: null,
        prompt: null,
        body: null,
        category: 'video',
        post_format: 'media',
        source_tool: null,
        source_tool_slug: null,
        source_kind: 'external',
        archived_at: null,
        showcase_asset_path: 'posts/post-1/a.mp4',
        output_url: null,
        review_status: 'visible',
      },
    });

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: {
        mediaItems: [{
          mediaKey: 'proof-a',
          storagePath: 'uploads/user-1/marathon.mp4',
          contentType: 'video/mp4',
          originalName: 'marathon.mp4',
          durationSeconds: 601,
        }],
        resourceBundle: { accessMode: 'none' },
      },
      dependencies: {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        updatePostWithResourceBundleAtomically: vi.fn(async () => ({
          postId: 'post-1',
          visibility: 'private' as const,
          bundleId: null,
          bundleStatus: null,
        })),
        replacePostSourceTools: vi.fn(async () => undefined),
        replacePostMediaItems: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
      },
    });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('Expected the over-ceiling edit to be rejected');
    expect(result.status).toBe(400);
    expect(result.body.error).toBe('Videos must be 10 minutes or shorter.');
    // Advisory check runs at parse time, before any storage promotion.
    expect(copied).toEqual([]);
  });

  it('copies edited video into private storage without reading the bytes', async () => {
    const { client, copied, downloads, uploaded } = createSupabaseMock({
      bundle: null,
      stagedInfo: { size: 13 * 1024 * 1024, contentType: 'video/mp4' },
      post: {
        id: 'post-1',
        user_id: 'user-1',
        generation_id: null,
        visibility: 'private',
        title: 'Proof post',
        description: null,
        prompt: null,
        body: null,
        category: 'video',
        post_format: 'media',
        source_tool: null,
        source_tool_slug: null,
        source_kind: 'external',
        archived_at: null,
        showcase_asset_path: 'posts/post-1/a.mp4',
        output_url: null,
        review_status: 'visible',
      },
    });
    const updatePostWithResourceBundleAtomically = vi.fn<
      NonNullable<PostUpdateDependencies['updatePostWithResourceBundleAtomically']>
    >(async () => ({
      postId: 'post-1',
      visibility: 'private' as const,
      bundleId: null,
      bundleStatus: null,
    }));

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: {
        mediaItems: [{
          mediaKey: 'proof-a',
          storagePath: 'uploads/user-1/clip.mp4',
          contentType: 'video/mp4',
          originalName: 'clip.mp4',
        }],
        resourceBundle: { accessMode: 'none' },
      },
      dependencies: {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        updatePostWithResourceBundleAtomically,
        replacePostSourceTools: vi.fn(async () => undefined),
        replacePostMediaItems: vi.fn(),
        createPostMediaPreview: vi.fn(async () => null),
      },
    });

    expect(result.ok).toBe(true);
    expect(copied).toEqual([{
      from: 'user-1/clip.mp4',
      to: expect.stringMatching(/^private-posts\/post-1\/.+\/clip\.mp4$/),
    }]);
    // No bytes enter the function, and nothing is re-uploaded.
    expect(downloads).toEqual([]);
    expect(uploaded).toEqual([]);

    // Omitted, not marked failed: replace_post_media defaults these to pending
    // with zero attempts, which is what the repair sweep acts on.
    const [{ mediaItems }] = updatePostWithResourceBundleAtomically.mock.calls[0];
    if (!mediaItems) throw new Error('Expected media to be committed atomically');
    expect(mediaItems[0]).not.toHaveProperty('previewStatus');
    expect(mediaItems[0]).not.toHaveProperty('renditionStatus');
    expect(mediaItems[0]).toMatchObject({ mediaKind: 'video', contentType: 'video/mp4' });
  });

  it('previews an edited image inline and reads it exactly once', async () => {
    const { client, copied, downloads } = createSupabaseMock({
      bundle: null,
      stagedInfo: { size: 2 * 1024 * 1024, contentType: 'image/jpeg' },
      downloadedMedia: blobOfSize(2 * 1024 * 1024, 'image/jpeg'),
      post: {
        id: 'post-1',
        user_id: 'user-1',
        generation_id: null,
        visibility: 'private',
        title: 'Proof post',
        description: null,
        prompt: null,
        body: null,
        category: 'image',
        post_format: 'media',
        source_tool: null,
        source_tool_slug: null,
        source_kind: 'external',
        archived_at: null,
        showcase_asset_path: 'posts/post-1/a.jpg',
        output_url: null,
        review_status: 'visible',
      },
    });
    const updatePostWithResourceBundleAtomically = vi.fn<
      NonNullable<PostUpdateDependencies['updatePostWithResourceBundleAtomically']>
    >(async () => ({
      postId: 'post-1',
      visibility: 'private' as const,
      bundleId: null,
      bundleStatus: null,
    }));

    const result = await updateOwnerPostForRoute({
      adminSupabase: client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: {
        mediaItems: [{
          mediaKey: 'proof-a',
          storagePath: 'uploads/user-1/shot.jpg',
          contentType: 'image/jpeg',
          originalName: 'shot.jpg',
        }],
        resourceBundle: { accessMode: 'none' },
      },
      dependencies: {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        updatePostWithResourceBundleAtomically,
        replacePostSourceTools: vi.fn(async () => undefined),
        replacePostMediaItems: vi.fn(),
        createPostMediaPreview: vi.fn(async () => ({
          previewStoragePath: 'posts/post-1/x/shot.preview.webp',
          previewThumbhash: 'hash',
          previewStatus: 'ready' as const,
          width: 800,
          height: 600,
          displayStoragePath: null,
          thumbStoragePath: null,
        })),
      },
    });

    expect(result.ok).toBe(true);
    expect(copied).toHaveLength(1);
    // An image is small enough to read once, for its thumbhash placeholder.
    expect(downloads).toEqual(['user-1/shot.jpg']);

    const [{ mediaItems }] = updatePostWithResourceBundleAtomically.mock.calls[0];
    if (!mediaItems) throw new Error('Expected media to be committed atomically');
    expect(mediaItems[0]).toMatchObject({
      previewStatus: 'ready',
      previewThumbhash: 'hash',
      width: 800,
      height: 600,
    });
  });

  describe('title and body length', () => {
    const grandfatheredTitle = 'g'.repeat(TITLE_MAX_LENGTH + 9);

    function buildDependencies() {
      return {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        updatePostWithResourceBundleAtomically: vi.fn(async () => ({
          postId: 'post-1',
          visibility: 'private' as const,
          bundleId: null,
          bundleStatus: null,
        })),
        replacePostSourceTools: vi.fn(async () => undefined),
        replacePostMediaItems: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
      } satisfies PostUpdateDependencies;
    }

    function postWithTitle(title: string) {
      return {
        id: 'post-1',
        user_id: 'user-1',
        generation_id: null,
        visibility: 'private',
        title,
        description: null,
        prompt: null,
        body: 'A draft post with an unlock package.',
        category: 'text',
        post_format: 'text',
        source_tool: null,
        source_tool_slug: null,
        source_kind: 'manual',
        archived_at: null,
        showcase_asset_path: null,
        output_url: null,
        review_status: 'visible',
      };
    }

    it('rejects an edit that sets a title longer than the limit', async () => {
      const { client } = createSupabaseMock({ post: postWithTitle('Short enough') });
      const dependencies = buildDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: {
          title: 'x'.repeat(TITLE_MAX_LENGTH + 1),
          body: 'A draft post with an unlock package.',
          visibility: 'private',
          resourceBundle: { accessMode: 'none' },
        },
        dependencies,
      });

      expect(result).toMatchObject({
        ok: false,
        status: 400,
        body: { error: `Titles are limited to ${TITLE_MAX_LENGTH} characters.`, field: 'title' },
      });
      expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
    });

    // Grandfathering: composers PATCH the whole draft, so an over-limit title
    // written before the cap existed is resent verbatim on every edit. It must
    // not block its author from changing some other field.
    it('still saves a post whose pre-existing title exceeds the limit when the title is unchanged', async () => {
      const { client } = createSupabaseMock({ post: postWithTitle(grandfatheredTitle) });
      const dependencies = buildDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: {
          title: grandfatheredTitle,
          description: 'Fixing a typo in the description only.',
          body: 'A draft post with an unlock package.',
          visibility: 'private',
          resourceBundle: { accessMode: 'none' },
        },
        dependencies,
      });

      expect(result.ok).toBe(true);
      expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalled();
    });

    // The mobile viewer flips visibility with a sparse patch that omits `title`
    // entirely (ugc-mobile/app/viewer.tsx). A grandfathered post must stay
    // toggleable from there.
    it('allows a sparse patch that never mentions the title of a grandfathered post', async () => {
      const { client } = createSupabaseMock({ post: postWithTitle(grandfatheredTitle) });
      const dependencies = buildDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { visibility: 'private' },
        dependencies,
      });

      expect(result.ok).toBe(true);
      expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalled();
    });

    it('rejects a grandfathered title once the author edits it into a different over-limit value', async () => {
      const { client } = createSupabaseMock({ post: postWithTitle(grandfatheredTitle) });
      const dependencies = buildDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: {
          title: `${grandfatheredTitle} and then some`,
          body: 'A draft post with an unlock package.',
          visibility: 'private',
          resourceBundle: { accessMode: 'none' },
        },
        dependencies,
      });

      expect(result).toMatchObject({ ok: false, status: 400, body: { field: 'title' } });
      expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
    });

    it('rejects an edit that sets a post text longer than the limit', async () => {
      const { client } = createSupabaseMock({ post: postWithTitle('Short enough') });
      const dependencies = buildDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: {
          title: 'Short enough',
          body: 'x'.repeat(BODY_MAX_LENGTH + 1),
          visibility: 'private',
          resourceBundle: { accessMode: 'none' },
        },
        dependencies,
      });

      expect(result).toMatchObject({
        ok: false,
        status: 400,
        body: { error: `Post text is limited to ${BODY_MAX_LENGTH} characters.`, field: 'body' },
      });
      expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
    });

    it('accepts a post text of exactly the limit', async () => {
      const { client } = createSupabaseMock({ post: postWithTitle('Short enough') });
      const dependencies = buildDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: {
          title: 'Short enough',
          body: 'x'.repeat(BODY_MAX_LENGTH),
          visibility: 'private',
          resourceBundle: { accessMode: 'none' },
        },
        dependencies,
      });

      expect(result.ok).toBe(true);
    });

    // Edits never checked the text before, so a longer one may be stored; the
    // whole-draft PATCH resends it and must not block a change elsewhere.
    it('still saves a post whose stored text exceeds the limit when the text is unchanged', async () => {
      const longStoredText = 'b'.repeat(BODY_MAX_LENGTH + 40);
      const { client } = createSupabaseMock({
        post: { ...postWithTitle('Short enough'), body: longStoredText },
      });
      const dependencies = buildDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: {
          title: 'Short enough, now retitled',
          body: longStoredText,
          visibility: 'private',
          resourceBundle: { accessMode: 'none' },
        },
        dependencies,
      });

      expect(result.ok).toBe(true);
      expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalled();
    });
  });

  // Limits the clients enforce, held on the server too. As with titles, a value
  // stored before them comes back unchanged in every whole-draft save and must
  // never block one.
  describe('description and recipe copy length', () => {
    function buildDependencies() {
      return {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        updatePostWithResourceBundleAtomically: vi.fn(async () => ({
          postId: 'post-1',
          visibility: 'private' as const,
          bundleId: 'bundle-1',
          bundleStatus: 'draft' as const,
        })),
        replacePostSourceTools: vi.fn(async () => undefined),
        replacePostMediaItems: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
      } satisfies PostUpdateDependencies;
    }

    function postWithDescription(description: string | null) {
      return {
        id: 'post-1',
        user_id: 'user-1',
        generation_id: null,
        visibility: 'private',
        title: 'Lighting notes',
        description,
        prompt: null,
        body: 'A draft post with an unlock package.',
        category: 'text',
        post_format: 'text',
        source_tool: null,
        source_tool_slug: null,
        source_kind: 'manual',
        archived_at: null,
        showcase_asset_path: null,
        output_url: null,
        review_status: 'visible',
      };
    }

    it('rejects an edit that sets a description longer than the limit', async () => {
      const { client } = createSupabaseMock({ post: postWithDescription(null), bundle: null });
      const dependencies = buildDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { description: 'd'.repeat(1001), visibility: 'private' },
        dependencies,
      });

      expect(result).toEqual({
        ok: false,
        status: 400,
        body: { error: 'Descriptions are limited to 1000 characters.', field: 'description' },
      });
      expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
    });

    it('still saves a post whose stored description exceeds the limit when it comes back unchanged', async () => {
      const longStoredDescription = 'd'.repeat(1040);
      const { client } = createSupabaseMock({ post: postWithDescription(longStoredDescription), bundle: null });
      const dependencies = buildDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { title: 'Lighting notes, retitled', description: longStoredDescription, visibility: 'private' },
        dependencies,
      });

      expect(result.ok).toBe(true);
      expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalled();
    });

    // An older row may keep the whitespace a submitted value is trimmed of.
    it.each([
      ['a save that leaves the description out', {}],
      ['a save that sends it back trimmed', { description: 'd'.repeat(1040) }],
    ])('still saves a stored over-limit description with surrounding whitespace on %s', async (_label, sent) => {
      const { client } = createSupabaseMock({ post: postWithDescription(` ${'d'.repeat(1040)}\n`), bundle: null });
      const dependencies = buildDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { title: 'Lighting notes, retitled', visibility: 'private', ...sent },
        dependencies,
      });

      expect(result.ok).toBe(true);
    });

    it.each([
      ['public summary', composerRecipe({ summary: 's'.repeat(181) }), 'resourceSummary', 'Public summaries are limited to 180 characters.'],
      ['package preview', composerRecipe({ previewText: 'p'.repeat(181) }), 'resourcePreview', 'Package previews are limited to 180 characters.'],
      ["card's unlocked description", composerRecipe({ cardDescription: 'u'.repeat(121) }), 'resourceCards', 'Unlocked descriptions are limited to 120 characters.'],
    ] as const)('rejects a recipe whose %s is longer than the composers allow', async (_label, resourceBundle, field, error) => {
      const { client } = createSupabaseMock({ bundle: storedRecipeRow(composerRecipe()) });
      const dependencies = buildDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: { visibility: 'private', resourceBundle },
        dependencies,
      });

      expect(result).toEqual({ ok: false, status: 400, body: { error, field } });
      expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
    });

    it('still saves a recipe whose stored copy exceeds those limits when it comes back unchanged', async () => {
      const storedRecipe = composerRecipe({
        summary: 's'.repeat(200),
        previewText: 'p'.repeat(200),
        cardDescription: 'u'.repeat(150),
      });
      const { client } = createSupabaseMock({ bundle: storedRecipeRow(storedRecipe) });
      const dependencies = buildDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: {
          visibility: 'private',
          resourceBundle: { ...storedRecipe, resources: { ...storedRecipe.resources, allowRemix: true } },
        },
        dependencies,
      });

      expect(result.ok).toBe(true);
      expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalled();
    });

    // A composer whose summary field is blank sends the preview in its place,
    // so a stored preview can come back as the summary without anyone typing.
    it('still saves a stored preview that comes back as the summary', async () => {
      const longStoredPreview = 'p'.repeat(200);
      const { client } = createSupabaseMock({
        bundle: storedRecipeRow(composerRecipe({ summary: '', previewText: longStoredPreview })),
      });
      const dependencies = buildDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: {
          visibility: 'private',
          resourceBundle: composerRecipe({ summary: longStoredPreview, previewText: longStoredPreview }),
        },
        dependencies,
      });

      expect(result.ok).toBe(true);
    });

    it('rejects a stored over-limit value once it is changed into a different over-limit one', async () => {
      const { client } = createSupabaseMock({
        bundle: storedRecipeRow(composerRecipe({ cardDescription: 'u'.repeat(150) })),
      });
      const dependencies = buildDependencies();

      const result = await updateOwnerPostForRoute({
        adminSupabase: client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body: {
          visibility: 'private',
          resourceBundle: composerRecipe({ cardDescription: 'v'.repeat(150) }),
        },
        dependencies,
      });

      expect(result).toMatchObject({ ok: false, status: 400, body: { field: 'resourceCards' } });
      expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
    });
  });
});

describe('getCanonicalPostMediaStoragePath', () => {
  it('returns only a canonical object path under the exact post scope', () => {
    expect(getCanonicalPostMediaStoragePath(
      'posts/post-1/assets/clip.mp4',
      'post-1',
    )).toBe('posts/post-1/assets/clip.mp4');

    for (const unsafePath of [
      'posts/post-2/assets/clip.mp4',
      'posts/post-1/%252e%252e/post-2/clip.mp4',
      'posts%252fpost-1%252fassets%252fclip.mp4',
      'posts\\post-1\\assets\\clip.mp4',
      'posts/post-1//clip.mp4',
    ]) {
      expect(getCanonicalPostMediaStoragePath(unsafePath, 'post-1')).toBeNull();
    }
  });
});

// A recipe keeps the creation's prompt private. Both composers swap a title cut
// from the prompt for the kind title when a recipe goes on; an edit holds the
// same rule for what an older app sends, and for a title stored before a
// recipe was added.
// A paid recipe sells the creation's prompt, so a title cut from it is stored as the recipe's kind
// title; a free one hands its prompt to anyone with one tap, so it keeps it (owner, 2026-10-29).
describe('a title cut from the prompt of a post with a paid recipe', () => {
  const paidRecipe = () => ({ ...composerRecipe(), accessMode: 'paid' as const, priceUsdCents: 900 });
  const storedPaidRecipe = () => ({ ...storedRecipeRow(composerRecipe()), access_mode: 'paid', price_usd_cents: 900 });
  const prompt = 'A product still lit like a window display, soft morning light, 85mm';
  const fromPrompt = 'Product still lit like a window display';
  const creationPost = (title: string) => ({
    id: 'post-1',
    user_id: 'user-1',
    generation_id: 'generation-1',
    visibility: 'private',
    title,
    description: null,
    prompt: null,
    body: null,
    category: 'image',
    post_format: 'media',
    source_tool: 'magicbooklet',
    source_tool_slug: 'magicbooklet',
    source_kind: 'magicbooklet',
    archived_at: null,
    showcase_asset_path: null,
    output_url: 'generated_images/user-1/example.jpg',
    review_status: 'visible',
  });
  const generation = {
    id: 'generation-1',
    user_id: 'user-1',
    model: 'nano-banana-2',
    category: 'image',
    creation_mode: null,
    prompt,
    output_url: 'generated_images/user-1/example.jpg',
    showcase_asset_path: null,
  };

  function createDependencies() {
    return {
      listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
      getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
      updatePostWithResourceBundleAtomically: vi.fn(async ({ patch }: { patch: Record<string, unknown> }) => ({
        postId: 'post-1',
        visibility: (patch.visibility ?? 'private') as 'public' | 'private',
        bundleId: 'bundle-1',
        bundleStatus: 'draft' as const,
      })),
      replacePostSourceTools: vi.fn(async () => undefined),
      replacePostMediaItems: vi.fn(async () => undefined),
      createPostMediaPreview: vi.fn(async () => null),
      createGenerationShowcaseDerivative: vi.fn(async () => 'showcase/generation-1/example.abc123.jpg'),
      ensureGenerationPostCoverMedia: vi.fn(async () => ({ outcome: 'created' as const, error: null })),
      removeGenerationShowcaseDerivative: vi.fn(async () => ({ removed: true, removedPaths: [], removedMediaRows: 0, error: null })),
      ensureDurableGenerationMedia: vi.fn(async () => ({ outputUrl: 'generated_images/user-1/example.jpg', createdLocation: null })),
    } satisfies PostUpdateDependencies;
  }

  async function save(postTitle: string, bundle: Record<string, unknown> | null, body: Record<string, unknown>) {
    const mock = createSupabaseMock({ post: creationPost(postTitle), bundle, generation });
    const dependencies = createDependencies();
    const result = await updateOwnerPostForRoute({
      adminSupabase: mock.client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body,
      dependencies,
    });
    return { result, dependencies, generationUpdates: mock.generationUpdates };
  }

  it('stores it as the kind title when a save sends it with a recipe, on the post and the creation', async () => {
    const { result, dependencies, generationUpdates } = await save('Window still', null, {
      title: fromPrompt,
      visibility: 'private',
      resourceBundle: paidRecipe(),
    });

    expect(result).toMatchObject({ ok: true });
    expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
      patch: expect.objectContaining({ title: 'Image recipe' }),
    }));
    expect(generationUpdates).toContainEqual(expect.objectContaining({ title: 'Image recipe' }));
  });

  it('stores a stored one as the kind title when the post goes public with its stored recipe', async () => {
    const { result, dependencies, generationUpdates } = await save(fromPrompt, storedPaidRecipe(), { visibility: 'public' });

    expect(result).toMatchObject({ ok: true });
    expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
      patch: expect.objectContaining({ title: 'Image recipe' }),
    }));
    // The save sent no title, and the creation still follows the post's.
    expect(generationUpdates).toContainEqual(expect.objectContaining({ title: 'Image recipe' }));
  });

  // The composers hold the same rule, so a save is not refused because the
  // creation's prompt could not be read; the title goes as it was given.
  it('keeps the title as given, and saves, when the creation cannot be read', async () => {
    const mock = createSupabaseMock({ post: creationPost('Window still'), bundle: null, generation });
    const dependencies = {
      ...createDependencies(),
      loadGenerationTitleSource: vi.fn(async () => {
        throw new Error('connection reset');
      }),
    };

    const result = await updateOwnerPostForRoute({
      adminSupabase: mock.client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: { title: fromPrompt, resourceBundle: paidRecipe() },
      dependencies,
    });

    expect(result).toMatchObject({ ok: true });
    expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
      patch: expect.objectContaining({ title: fromPrompt }),
    }));
  });

  it('keeps a title the creator wrote, and the prompt’s title once the recipe is off', async () => {
    const typed = await save('Window still', null, { title: 'Window still', resourceBundle: paidRecipe() });
    expect(typed.dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
      patch: expect.objectContaining({ title: 'Window still' }),
    }));

    const off = await save('Window still', storedPaidRecipe(), { title: fromPrompt, resourceBundle: { accessMode: 'none' } });
    expect(off.dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
      patch: expect.objectContaining({ title: fromPrompt }),
    }));
  });

  it('keeps the prompt’s title with a free recipe, sent or stored', async () => {
    const sent = await save('Window still', null, { title: fromPrompt, visibility: 'private', resourceBundle: composerRecipe() });
    expect(sent.dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
      patch: expect.objectContaining({ title: fromPrompt }),
    }));

    const stored = await save(fromPrompt, storedRecipeRow(composerRecipe()), { visibility: 'public' });
    expect(stored.dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
      patch: expect.not.objectContaining({ title: 'Image recipe' }),
    }));
  });

  // A remix's recipe keeps the terms of the post it remixed (owner, 2026-11-05),
  // held on an edit as publish holds them, read from the post, which keeps its
  // creation's terms after the creation is deleted.
  describe('a remix\'s recipe terms', () => {
    async function saveRemix(
      bundle: Record<string, unknown> | null,
      body: Record<string, unknown>,
      mode: 'free' | 'paid' | null,
      postOverrides: Record<string, unknown> = {},
    ) {
      const post = { ...creationPost('Lantern remix'), remix_recipe_mode: mode, ...postOverrides };
      const mock = createSupabaseMock({ post, bundle, generation });
      const dependencies = createDependencies();
      const result = await updateOwnerPostForRoute({
        adminSupabase: mock.client,
        ownerUserId: 'user-1',
        postId: 'post-1',
        body,
        dependencies,
      });
      return { result, dependencies };
    }

    it('refuses to make a version of a paid recipe public with a free recipe', async () => {
      const { result, dependencies } = await saveRemix(
        null,
        { visibility: 'public', resourceBundle: { ...composerRecipe(), accessMode: 'free' } },
        'paid',
      );

      const refusal = mobileApiContract.endpoints.updatePost.errors.remixRecipeMustBePaid;
      expect(result).toEqual({ ok: false, status: refusal.status, body: refusal.response });
      expect(refusal.response).toEqual({ error: REMIX_RECIPE_MUST_BE_PAID, code: REMIX_RECIPE_MUST_BE_PAID_CODE, field: 'resourceBundle' });
      expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
    });

    it('refuses to make it public with no recipe at all', async () => {
      const { result } = await saveRemix(null, { visibility: 'public' }, 'paid');

      expect(result).toMatchObject({ ok: false, status: 400, body: { code: REMIX_RECIPE_MUST_BE_PAID_CODE } });
    });

    it('holds a post whose creation was deleted to the terms it kept', async () => {
      const { result } = await saveRemix(
        null,
        { visibility: 'public', resourceBundle: { ...composerRecipe(), accessMode: 'free' } },
        'paid',
        { generation_id: null, deleted_generation_id: 'generation-1' },
      );

      expect(result).toMatchObject({ ok: false, status: 400, body: { code: REMIX_RECIPE_MUST_BE_PAID_CODE } });
    });

    it('refuses to sell a remix of a free recipe', async () => {
      const { result } = await saveRemix(null, { visibility: 'public', resourceBundle: paidRecipe() }, 'free');

      const refusal = mobileApiContract.endpoints.updatePost.errors.remixRecipeStaysFree;
      expect(result).toEqual({ ok: false, status: refusal.status, body: refusal.response });
      expect(refusal.response).toEqual({ error: REMIX_RECIPE_STAYS_FREE, code: REMIX_RECIPE_STAYS_FREE_CODE, field: 'resourceBundle' });
    });

    // Shared by link (owner, 2026-12-02) it is listed nowhere and has no Remix
    // (`remix-access.ts`), so its terms ask for no recipe: they keep the paid
    // prompt out of its title instead.
    it('lets a version of a paid recipe be shared by link with no recipe, its title clear of the prompt', async () => {
      const { result, dependencies } = await saveRemix(null, { visibility: 'unlisted' }, 'paid', { title: fromPrompt });

      expect(result).toMatchObject({ ok: true });
      expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
        patch: expect.objectContaining({ visibility: 'unlisted', title: 'Image recipe' }),
      }));
    });

    it('keeps the title of a remix of a free recipe shared by link', async () => {
      const { result, dependencies } = await saveRemix(null, { visibility: 'unlisted' }, 'free', { title: fromPrompt });

      expect(result).toMatchObject({ ok: true });
      expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
        patch: expect.not.objectContaining({ title: 'Image recipe' }),
      }));
    });

    // Decision D5 (2026-12-04): a post shared by link puts its recipe on offer,
    // so a recipe it carries keeps the terms a public post's does.
    it('refuses to share a version of a paid recipe by link with a free recipe', async () => {
      const { result, dependencies } = await saveRemix(
        null,
        { visibility: 'unlisted', resourceBundle: { ...composerRecipe(), accessMode: 'free' } },
        'paid',
      );

      expect(result).toMatchObject({ ok: false, status: 400, body: { code: REMIX_RECIPE_MUST_BE_PAID_CODE } });
      expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
    });

    it('refuses to share it by link with the free recipe it stored', async () => {
      const { result } = await saveRemix(storedRecipeRow(composerRecipe()), { visibility: 'unlisted' }, 'paid');

      expect(result).toMatchObject({ ok: false, status: 400, body: { code: REMIX_RECIPE_MUST_BE_PAID_CODE } });
    });

    it('refuses to sell a remix of a free recipe by link', async () => {
      const { result } = await saveRemix(null, { visibility: 'unlisted', resourceBundle: paidRecipe() }, 'free');

      expect(result).toMatchObject({ ok: false, status: 400, body: { code: REMIX_RECIPE_STAYS_FREE_CODE } });
    });

    it('shares a version of a paid recipe by link with the paid recipe it stored', async () => {
      const { result } = await saveRemix(storedPaidRecipe(), { visibility: 'unlisted' }, 'paid');

      expect(result).toMatchObject({ ok: true });
    });

    it('saves an edit that leaves the recipe alone on a link-only post that already breaks its terms', async () => {
      const { result } = await saveRemix(
        storedRecipeRow(composerRecipe()),
        { visibility: 'unlisted', description: 'Warmer light, same lantern.' },
        'paid',
        { visibility: 'unlisted' },
      );

      expect(result).toMatchObject({ ok: true });
    });

    it('lets a version of a paid recipe go public with the paid recipe it stored', async () => {
      const { result } = await saveRemix(storedPaidRecipe(), { visibility: 'public' }, 'paid');

      expect(result).toMatchObject({ ok: true });
    });

    // Code review, 2026-11-05: a post that broke its terms before this rule is
    // not frozen against every edit; Remix and free claims stay closed on it.
    it('saves an edit that leaves the recipe alone on a public post that already breaks its terms', async () => {
      const { result } = await saveRemix(
        storedRecipeRow(composerRecipe()),
        { description: 'Warmer light, same lantern.' },
        'paid',
        { visibility: 'public' },
      );

      expect(result).toMatchObject({ ok: true });
    });

    // Review, 2026-11-17: a save that names no visibility may land on a post
    // another device made public since this save read it as private.
    it('holds a recipe sent with no visibility, on a post read as private, to the terms', async () => {
      const { result, dependencies } = await saveRemix(
        null,
        { resourceBundle: { ...composerRecipe(), accessMode: 'free' } },
        'paid',
      );

      expect(result).toMatchObject({ ok: false, status: 400, body: { code: REMIX_RECIPE_MUST_BE_PAID_CODE } });
      expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
    });

    it('holds nothing while the post stays private: its recipe is a draft', async () => {
      const { result } = await saveRemix(
        null,
        { visibility: 'private', resourceBundle: { ...composerRecipe(), accessMode: 'free' } },
        'paid',
      );

      expect(result).toMatchObject({ ok: true });
    });
  });
});

// A template result shares its media and a caption only. The publish route has
// always refused a recipe on one; an edit used to save it.
describe('the post of a template result', () => {
  const templateResultPost = {
    id: 'post-1',
    user_id: 'user-1',
    generation_id: 'generation-1',
    visibility: 'private',
    title: 'Window still',
    description: null,
    prompt: null,
    body: null,
    category: 'image',
    post_format: 'media',
    source_tool: 'magicbooklet',
    source_tool_slug: 'magicbooklet',
    source_kind: 'magicbooklet',
    archived_at: null,
    showcase_asset_path: null,
    output_url: 'generated_images/user-1/example.jpg',
    review_status: 'visible',
  };
  // As start_template_generation stores a step's creation: no prompt, no settings.
  const templateGeneration = {
    id: 'generation-1',
    user_id: 'user-1',
    model: 'nano-banana-2',
    category: 'image',
    creation_mode: null,
    prompt: null,
    output_url: 'generated_images/user-1/example.jpg',
    showcase_asset_path: null,
    template_run_id: 'run-1',
    template_run_step_id: 'step-1',
  };

  function createDependencies() {
    return {
      listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
      getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
      updatePostWithResourceBundleAtomically: vi.fn(async ({ patch }: { patch: Record<string, unknown> }) => ({
        postId: 'post-1',
        visibility: (patch.visibility ?? 'private') as 'public' | 'private',
        bundleId: 'bundle-1',
        bundleStatus: 'draft' as const,
      })),
      replacePostSourceTools: vi.fn(async () => undefined),
      replacePostMediaItems: vi.fn(async () => undefined),
      createPostMediaPreview: vi.fn(async () => null),
      createGenerationShowcaseDerivative: vi.fn(async () => 'showcase/generation-1/example.abc123.jpg'),
      ensureGenerationPostCoverMedia: vi.fn(async () => ({ outcome: 'created' as const, error: null })),
      removeGenerationShowcaseDerivative: vi.fn(async () => ({ removed: true, removedPaths: [], removedMediaRows: 0, error: null })),
      ensureDurableGenerationMedia: vi.fn(async () => ({ outputUrl: 'generated_images/user-1/example.jpg', createdLocation: null })),
    } satisfies PostUpdateDependencies;
  }

  async function save(body: Record<string, unknown>, generation: Record<string, unknown> | null = templateGeneration) {
    const mock = createSupabaseMock({ post: templateResultPost, bundle: null, generation });
    const dependencies = createDependencies();
    const result = await updateOwnerPostForRoute({
      adminSupabase: mock.client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body,
      dependencies,
    });
    return { result, dependencies };
  }

  it('refuses a recipe in the publish route’s words', async () => {
    const { result, dependencies } = await save({ title: 'Window still', resourceBundle: composerRecipe() });

    expect(result).toEqual({
      ok: false,
      status: 400,
      body: { error: 'Template results can publish media and a caption, but cannot share the private recipe or input files.' },
    });
    expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
  });

  it('refuses a paid one, and one whose creation names only its run step', async () => {
    const paid = await save({ resourceBundle: { ...composerRecipe(), accessMode: 'paid', priceUsdCents: 500 } });
    expect(paid.result).toEqual({
      ok: false,
      status: 400,
      body: { error: 'Template results can publish media and a caption, but cannot share the private recipe or input files.' },
    });
    expect(paid.dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();

    const stepOnly = await save(
      { resourceBundle: composerRecipe() },
      { ...templateGeneration, template_run_id: null },
    );
    expect(stepOnly.result).toMatchObject({ ok: false, status: 400 });
    expect(stepOnly.dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
  });

  // Both composers send `{ accessMode: 'none' }` with every save that has no recipe.
  it('still saves its title, caption and visibility with no recipe', async () => {
    const { result, dependencies } = await save({
      title: 'Window still at dawn',
      body: 'Made with a template.',
      visibility: 'private',
      resourceBundle: { accessMode: 'none' },
    });

    expect(result).toMatchObject({ ok: true });
    expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
      patch: expect.objectContaining({ title: 'Window still at dawn', body: 'Made with a template.' }),
    }));
  });

  it('refuses a recipe, free or paid, on a one-tap template\'s result', async () => {
    const presetResult = { ...templateGeneration, template_run_id: null, template_run_step_id: null, preset_version_id: 'preset-version-3' };
    for (const resourceBundle of [composerRecipe(), { ...composerRecipe(), accessMode: 'paid', priceUsdCents: 500 }]) {
      const { result, dependencies } = await save({ resourceBundle }, presetResult);
      expect(result).toEqual({
        ok: false,
        status: 400,
        body: { error: 'Template results can publish media and a caption, but cannot share the private recipe or input files.' },
      });
      expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
    }
  });

  it('takes a recipe on a creation made without a template', async () => {
    const { result } = await save(
      { resourceBundle: composerRecipe() },
      { ...templateGeneration, template_run_id: null, template_run_step_id: null },
    );

    expect(result).toMatchObject({ ok: true });
  });

  // The link's foreign key unlinks a post when its creation is deleted, so no
  // row means a read that went wrong (a narrower filter, a race), not a creation
  // made without a template.
  it('refuses the save when the creation’s row is missing', async () => {
    const { result, dependencies } = await save({ resourceBundle: composerRecipe() }, null);

    expect(result).toEqual({ ok: false, status: 500, body: { error: 'Failed to update post.' } });
    expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
  });

  it('refuses the save when the creation cannot be read', async () => {
    const mock = createSupabaseMock({ post: templateResultPost, bundle: null, generation: templateGeneration });
    const dependencies = {
      ...createDependencies(),
      isTemplateLinkedGeneration: vi.fn(async () => {
        throw new Error('connection reset');
      }),
    };

    const result = await updateOwnerPostForRoute({
      adminSupabase: mock.client,
      ownerUserId: 'user-1',
      postId: 'post-1',
      body: { resourceBundle: composerRecipe() },
      dependencies,
    });

    expect(result).toEqual({ ok: false, status: 500, body: { error: 'Failed to update post.' } });
    expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
  });
});
