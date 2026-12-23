import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const cacheMocks = vi.hoisted(() => ({
  SHOWCASE_FEED_CACHE_TAG: 'showcase-feed:v2',
  invalidateShowcaseFeedCache: vi.fn(),
  invalidateShowcaseFeedAndRefreshPostPages: vi.fn(async () => {}),
  invalidateShowcaseFeedAndRefreshEveryPage: vi.fn(),
  invalidateShowcaseFeedCacheOnly: vi.fn(),
}));

/**
 * A deliberate partial double: the publish path only touches `storage.from`
 * and `from`, against a SupabaseClient interface with dozens of members.
 * Widening once here keeps the assertion in one place instead of repeating an
 * inline cast at each of the six call sites.
 */
function adminSupabaseDouble(overrides: Record<string, unknown> = {}): SupabaseClient {
  const overrideFrom = typeof overrides.from === 'function'
    ? overrides.from as (table: string) => unknown
    : null;
  const legacyReservationQuery = {
    eq: vi.fn(() => legacyReservationQuery),
    maybeSingle: vi.fn(async () => ({ data: null, error: null })),
  };
  return {
    storage: { from: vi.fn() },
    ...overrides,
    from: vi.fn((table: string) => table === 'upload_byte_reservations'
      ? { select: vi.fn(() => legacyReservationQuery) }
      : overrideFrom?.(table)),
  } as unknown as SupabaseClient;
}

vi.mock('@/lib/showcase-feed-cache', () => cacheMocks);

import type { RunAfterResponse } from '@/lib/deferrable-notification';
import { preparePostCreationSubmission } from '@/lib/post-creation-submission-service';
import {
  publishPreparedPost,
  type PostPublishDependencies,
} from '@/lib/post-publish-service';
import type { SourceToolOption } from '@/lib/source-tools';
import { PUBLIC_UGC_SAFETY_ERROR } from '@/lib/public-ugc-safety';
import { DefinitiveSupabaseMutationRejection } from '@/lib/upload-byte-admission';

import mobileApiContract from '../../contracts/mobile-api-v1.json';

const sourceToolCatalog: SourceToolOption[] = [
  { slug: 'magicbooklet', label: 'magicbooklet', models: [], supportedMediaKinds: ['image', 'video'] },
];

/** A single staged (already-uploaded) media item, the shape both clients send. */
async function prepareStagedMediaSubmission({
  fileName,
  contentType,
  category = 'image',
  durationSeconds,
}: {
  fileName: string;
  contentType: string;
  category?: string;
  durationSeconds?: number;
}) {
  const formData = new FormData();
  formData.set('title', 'Studio lighting reference');
  formData.set('postFormat', 'media');
  formData.set('category', category);
  formData.set('visibility', 'public');
  formData.set('sourceTool', 'magicbooklet');
  if (durationSeconds !== undefined) {
    // The duration slot only exists on the mediaItems JSON form, which is what
    // both composers actually send.
    formData.set('mediaItems', JSON.stringify([{
      storagePath: `uploads/user-1/${fileName}`,
      originalName: fileName,
      contentType,
      durationSeconds,
    }]));
  } else {
    formData.set('mediaStoragePath', `uploads/user-1/${fileName}`);
    formData.set('mediaOriginalName', fileName);
    formData.set('mediaContentType', contentType);
  }

  const prepared = await preparePostCreationSubmission({
    formData,
    userId: 'user-1',
    sourceToolCatalog,
  });
  if (!prepared.ok) throw new Error('Expected prepared submission');
  return prepared;
}

/**
 * A text post with a recipe as both composers send it: every card in sections
 * and items, the legacy prompt and notes fields empty.
 */
async function prepareRecipeSubmission({
  visibility = 'public',
  cardText = 'Soft key light from the left, warm rim light behind.',
  previewText = 'Includes the prompt and the light plan.',
  workflowPrompt,
}: {
  visibility?: 'public' | 'unlisted' | 'private';
  cardText?: string;
  previewText?: string;
  /** Adds a workflow card whose graph's prompt node says this. */
  workflowPrompt?: string;
} = {}) {
  const workflowCard = workflowPrompt === undefined
    ? null
    : {
        section: {
          id: 'card-2',
          title: 'Lighting workflow',
          publicTitle: 'Lighting workflow',
          kind: 'global',
          sortOrder: 1,
          resourceType: 'workflow',
        },
        item: {
          id: 'card-2-item-1',
          type: 'workflow',
          sectionId: 'card-2',
          title: 'Lighting workflow',
          sortOrder: 1,
          workflowSnapshot: {
            version: 2,
            viewport: { x: 0, y: 0, zoom: 1 },
            nodes: [{
              id: 'prompt-1',
              type: 'text-input',
              position: { x: 0, y: 0 },
              draggable: true,
              data: { title: 'Prompt', subtitle: 'Text input', text: workflowPrompt },
            }],
            edges: [],
          },
        },
      };
  const formData = new FormData();
  formData.set('title', 'Studio lighting reference');
  formData.set('postFormat', 'text');
  formData.set('body', 'Three hook ideas that keep working.\nLead with tension.');
  formData.set('visibility', visibility);
  formData.set('resourceBundle', JSON.stringify({
    accessMode: 'free',
    summary: 'A reusable lighting setup for portraits.',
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
        description: 'The prompt behind the portrait.',
        sortOrder: 0,
        resourceType: 'prompt',
      }, ...(workflowCard ? [workflowCard.section] : [])],
      items: [{
        id: 'card-1-item-1',
        type: 'prompt',
        role: 'primary',
        sectionId: 'card-1',
        title: 'Portrait prompt',
        textContent: cardText,
        sortOrder: 0,
        remixUse: 'none',
      }, ...(workflowCard ? [workflowCard.item] : [])],
    },
  }));

  const prepared = await preparePostCreationSubmission({
    formData,
    userId: 'user-1',
    sourceToolCatalog,
  });
  if (!prepared.ok) throw new Error('Expected prepared submission');
  return prepared;
}

describe('publishPreparedPost', () => {
  beforeEach(() => {
    cacheMocks.invalidateShowcaseFeedCache.mockClear();
    cacheMocks.invalidateShowcaseFeedAndRefreshPostPages.mockClear();
  });

  it('publishes prepared text posts with marketplace checks and route payload paths', async () => {
    const formData = new FormData();
    formData.set('title', 'Studio lighting reference');
    formData.set('postFormat', 'text');
    formData.set('body', 'Three hook ideas that keep working.\nLead with tension.');
    formData.set('visibility', 'public');
    const prepared = await preparePostCreationSubmission({
      formData,
      userId: 'user-1',
      sourceToolCatalog,
    });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) throw new Error('Expected prepared submission');

    const dependencies = {
      getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
      createPostWithResourceBundleAtomically: vi.fn(async ({ post }) => ({
        postId: String(post.id),
        visibility: post.visibility as 'private',
        bundleId: null,
        bundleStatus: null,
      })),
      updatePostWithResourceBundleAtomically: vi.fn(async ({ patch }) => ({
        postId: 'post-1',
        visibility: patch.visibility as 'public',
        bundleId: null,
        bundleStatus: null,
      })),
      insertPostMediaItems: vi.fn(async () => undefined),
      insertPostSourceTools: vi.fn(async () => undefined),
      createPostMediaPreview: vi.fn(async () => null),
    } satisfies PostPublishDependencies;

    const result = await publishPreparedPost({
      adminSupabase: adminSupabaseDouble(),
      ownerUserId: 'user-1',
      postId: 'post-1',
      submission: prepared.submission,
      dependencies,
    });

    expect(dependencies.getMarketplaceQualityErrorForPostBundle).toHaveBeenCalledWith(expect.objectContaining({
      ownerUserId: 'user-1',
      post: expect.objectContaining({
        // The submitted title, not one derived from the body's first sentence:
        // text posts are named by their author now too.
        title: 'Studio lighting reference',
        visibility: 'public',
        hasMedia: false,
      }),
      bundle: null,
    }));
    // Created private regardless of the requested visibility: nothing public
    // may exist until media and source tools are in place.
    expect(dependencies.createPostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
      post: expect.objectContaining({
        id: 'post-1',
        user_id: 'user-1',
        visibility: 'private',
        category: 'text',
        post_format: 'text',
        source_kind: 'manual',
        showcase_asset_path: null,
      }),
      bundle: null,
    }));
    // Promotion happens last, through the update RPC with the bundle payload so
    // bundle status is recomputed against the now-public post.
    expect(dependencies.updatePostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
      postId: 'post-1',
      ownerUserId: 'user-1',
      patch: { visibility: 'public' },
      hasBundlePayload: true,
      bundle: null,
    }));
    expect(dependencies.insertPostMediaItems).toHaveBeenCalledWith(expect.objectContaining({
      postId: 'post-1',
      mediaItems: [],
    }));
    expect(dependencies.insertPostSourceTools).toHaveBeenCalledWith(expect.objectContaining({
      postId: 'post-1',
      ownerUserId: 'user-1',
      mediaKind: null,
      sourceTools: [],
    }));
    expect(result).toEqual({
      ok: true,
      body: {
        success: true,
        postId: 'post-1',
        visibility: 'public',
        isNsfw: false,
        showcasePath: '/showcase/post-1',
        ownerPath: '/post/post-1/edit',
        resourceBundlePath: '/showcase/post-1#recipe',
        resourceBundleStatus: null,
      },
    });
    // A new public post removes nothing: the feed at once, and its page, its
    // creator's and the storefront in the background (no remix credits it yet).
    expect(cacheMocks.invalidateShowcaseFeedAndRefreshPostPages).toHaveBeenCalledTimes(1);
    expect(cacheMocks.invalidateShowcaseFeedAndRefreshPostPages).toHaveBeenCalledWith(expect.anything(), {
      postId: 'post-1',
      creatorId: 'user-1',
      arrived: true,
      isNew: true,
    });
    expect(cacheMocks.invalidateShowcaseFeedCache).not.toHaveBeenCalled();
  });

  it('never had a public post to invalidate when media persistence fails', async () => {
    // The old flow created the post at its requested visibility, so a media
    // failure whose compensating delete also failed left a public post with no
    // media rows. Creating private-first makes that state unreachable: the
    // shared feed was never touched, so there is nothing to invalidate.
    const formData = new FormData();
    formData.set('title', 'Studio lighting reference');
    formData.set('postFormat', 'text');
    formData.set('body', 'A public post whose media write fails before promotion.');
    formData.set('visibility', 'public');
    const prepared = await preparePostCreationSubmission({
      formData,
      userId: 'user-1',
      sourceToolCatalog,
    });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) throw new Error('Expected prepared submission');

    const deleteEq = vi.fn(async () => ({ error: null }));
    const dependencies = {
      getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
      createPostWithResourceBundleAtomically: vi.fn(async ({ post }) => ({
        postId: 'post-1',
        visibility: post.visibility as 'private',
        bundleId: null,
        bundleStatus: null,
      })),
      updatePostWithResourceBundleAtomically: vi.fn(async () => {
        throw new Error('Promotion must not run when media persistence failed.');
      }),
      insertPostMediaItems: vi.fn(async () => {
        throw new Error('post media insert failed');
      }),
      insertPostSourceTools: vi.fn(async () => undefined),
      createPostMediaPreview: vi.fn(async () => null),
    } satisfies PostPublishDependencies;

    const result = await publishPreparedPost({
      adminSupabase: adminSupabaseDouble({
        from: vi.fn(() => ({
          delete: vi.fn(() => ({ eq: deleteEq })),
        })),
      }),
      ownerUserId: 'user-1',
      postId: 'post-1',
      submission: prepared.submission,
      dependencies,
    });

    expect(result).toEqual({
      ok: false,
      status: 500,
      body: { error: 'Failed to save post media.' },
    });
    expect(dependencies.createPostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
      post: expect.objectContaining({ visibility: 'private' }),
    }));
    expect(dependencies.updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
    expect(deleteEq).toHaveBeenCalledWith('id', 'post-1');
    expect(cacheMocks.invalidateShowcaseFeedCache).not.toHaveBeenCalled();
    expect(cacheMocks.invalidateShowcaseFeedAndRefreshPostPages).not.toHaveBeenCalled();
  });

  it('keeps the finished post as a private draft when promotion fails', async () => {
    const formData = new FormData();
    formData.set('title', 'Studio lighting reference');
    formData.set('postFormat', 'text');
    formData.set('body', 'A post whose final visibility flip fails.');
    formData.set('visibility', 'public');
    const prepared = await preparePostCreationSubmission({
      formData,
      userId: 'user-1',
      sourceToolCatalog,
    });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) throw new Error('Expected prepared submission');

    const dependencies = {
      getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
      createPostWithResourceBundleAtomically: vi.fn(async ({ post }) => ({
        postId: 'post-1',
        visibility: post.visibility as 'private',
        bundleId: null,
        bundleStatus: null,
      })),
      updatePostWithResourceBundleAtomically: vi.fn(async () => {
        throw new Error('visibility flip failed');
      }),
      insertPostMediaItems: vi.fn(async () => undefined),
      insertPostSourceTools: vi.fn(async () => undefined),
      createPostMediaPreview: vi.fn(async () => null),
    } satisfies PostPublishDependencies;

    const result = await publishPreparedPost({
      adminSupabase: adminSupabaseDouble(),
      ownerUserId: 'user-1',
      postId: 'post-1',
      submission: prepared.submission,
      dependencies,
    });

    expect(result).toEqual({
      ok: false,
      status: 500,
      body: {
        error: 'Your post was saved as a private draft, but publishing failed. Open it from your posts to publish again.',
      },
    });
    // The draft survives — promotion failure must not tear down finished work —
    // and the never-public post never invalidates the shared feed.
    expect(cacheMocks.invalidateShowcaseFeedCache).not.toHaveBeenCalled();
    expect(cacheMocks.invalidateShowcaseFeedAndRefreshPostPages).not.toHaveBeenCalled();
  });

  it('returns a profile repair action before creating an incomplete public post', async () => {
    const formData = new FormData();
    formData.set('title', 'Studio lighting reference');
    formData.set('postFormat', 'text');
    formData.set('body', 'A useful public creator story with enough context.');
    formData.set('visibility', 'public');
    const prepared = await preparePostCreationSubmission({
      formData,
      userId: 'user-1',
      sourceToolCatalog,
    });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) throw new Error('Expected prepared submission');

    const createPostWithResourceBundleAtomically = vi.fn();
    const result = await publishPreparedPost({
      adminSupabase: adminSupabaseDouble(),
      ownerUserId: 'user-1',
      postId: 'post-1',
      submission: prepared.submission,
      dependencies: {
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => (
          'Complete your profile before publishing publicly: choose a custom handle and add your display name.'
        )),
        createPostWithResourceBundleAtomically,
        insertPostMediaItems: vi.fn(),
        insertPostSourceTools: vi.fn(),
        createPostMediaPreview: vi.fn(),
      },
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
    expect(createPostWithResourceBundleAtomically).not.toHaveBeenCalled();
    expect(cacheMocks.invalidateShowcaseFeedCache).not.toHaveBeenCalled();
    expect(cacheMocks.invalidateShowcaseFeedAndRefreshPostPages).not.toHaveBeenCalled();
  });

  // Owner, 2026-11-03: the composers answer this refusal with "Post without
  // recipe", which they find by its code.
  it('answers a title too short for its recipe with the refusal the fixture pins', async () => {
    const refusal = mobileApiContract.endpoints.createPost.errors.recipeTitleTooShort;
    const formData = new FormData();
    formData.set('title', 'Cat');
    formData.set('postFormat', 'text');
    formData.set('body', 'A useful public creator story with enough context.');
    formData.set('visibility', 'public');
    const prepared = await preparePostCreationSubmission({
      formData,
      userId: 'user-1',
      sourceToolCatalog,
    });
    if (!prepared.ok) throw new Error('Expected prepared submission');

    const createPostWithResourceBundleAtomically = vi.fn();
    const result = await publishPreparedPost({
      adminSupabase: adminSupabaseDouble(),
      ownerUserId: 'user-1',
      postId: 'post-1',
      submission: prepared.submission,
      dependencies: {
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => refusal.response.error),
        createPostWithResourceBundleAtomically,
        insertPostMediaItems: vi.fn(),
        insertPostSourceTools: vi.fn(),
        createPostMediaPreview: vi.fn(),
      },
    });

    expect(result).toEqual({ ok: false, status: refusal.status, body: refusal.response });
    expect(createPostWithResourceBundleAtomically).not.toHaveBeenCalled();

    // #677's re-review: the database counts a title in characters, and refused
    // one the route's count had let through ("Cat 🐱") with a 500.
    const refusedByDatabase = await publishPreparedPost({
      adminSupabase: adminSupabaseDouble(),
      ownerUserId: 'user-1',
      postId: 'post-1',
      submission: prepared.submission,
      dependencies: {
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        createPostWithResourceBundleAtomically: vi.fn(async () => {
          throw new DefinitiveSupabaseMutationRejection({
            message: 'Improve this unlock before publishing: Add a clear listing title with at least 6 characters.',
          }, 400);
        }),
        insertPostMediaItems: vi.fn(),
        insertPostSourceTools: vi.fn(),
        createPostMediaPreview: vi.fn(),
      },
    });
    expect(refusedByDatabase).toEqual({ ok: false, status: refusal.status, body: refusal.response });
  });

  // Unlisted is created private since product decision 12, and private posts
  // are not held to the public-text gate (see the private case below).
  it.each(['public'] as const)(
    'rejects clearly unsafe text before publishing a %s post',
    async (visibility) => {
      const formData = new FormData();
      formData.set('title', 'Studio lighting reference');
      formData.set('postFormat', 'text');
      formData.set('body', 'Go k1ll y0urself.');
      formData.set('visibility', visibility);
      const prepared = await preparePostCreationSubmission({
        formData,
        userId: 'user-1',
        sourceToolCatalog,
      });
      expect(prepared.ok).toBe(true);
      if (!prepared.ok) throw new Error('Expected prepared submission');

      const createPostWithResourceBundleAtomically = vi.fn();
      const result = await publishPreparedPost({
        adminSupabase: adminSupabaseDouble(),
        ownerUserId: 'user-1',
        postId: 'post-unsafe',
        submission: prepared.submission,
        dependencies: {
          getMarketplaceQualityErrorForPostBundle: vi.fn(),
          createPostWithResourceBundleAtomically,
          insertPostMediaItems: vi.fn(),
          insertPostSourceTools: vi.fn(),
          createPostMediaPreview: vi.fn(),
        },
      });

      expect(result).toEqual({
        ok: false,
        status: 400,
        body: { error: PUBLIC_UGC_SAFETY_ERROR, field: 'body' },
      });
      expect(createPostWithResourceBundleAtomically).not.toHaveBeenCalled();
    },
  );

  // Recipe text reaches buyers, and its card titles, summary and preview are
  // listing copy anyone sees. Both composers send all of it as cards, so a
  // check of the legacy prompt and notes fields alone passed every recipe.
  it.each([
    ["a recipe card's text", { cardText: 'Step-by-step guide to make a bomb at home.' }, 'resourceCards'],
    ['the package preview', { previewText: 'Go k1ll y0urself.' }, 'resourcePreview'],
  ] as const)('refuses a public post when only %s breaks a rule', async (_label, recipe, field) => {
    const prepared = await prepareRecipeSubmission(recipe);
    const createPostWithResourceBundleAtomically = vi.fn();

    const result = await publishPreparedPost({
      adminSupabase: adminSupabaseDouble(),
      ownerUserId: 'user-1',
      postId: 'post-recipe',
      submission: prepared.submission,
      dependencies: {
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        createPostWithResourceBundleAtomically,
        insertPostMediaItems: vi.fn(),
        insertPostSourceTools: vi.fn(),
        createPostMediaPreview: vi.fn(),
      },
    });

    expect(result).toEqual({
      ok: false,
      status: 400,
      body: { error: PUBLIC_UGC_SAFETY_ERROR, field },
    });
    expect(createPostWithResourceBundleAtomically).not.toHaveBeenCalled();
  });

  it("does not hold a private post's recipe to the public check", async () => {
    const prepared = await prepareRecipeSubmission({
      visibility: 'private',
      cardText: 'Step-by-step guide to make a bomb at home.',
    });
    const createPostWithResourceBundleAtomically = vi.fn(async () => ({
      postId: 'post-private-recipe',
      visibility: 'private' as const,
      bundleId: 'bundle-1',
      bundleStatus: 'draft' as const,
    }));

    const result = await publishPreparedPost({
      adminSupabase: adminSupabaseDouble(),
      ownerUserId: 'user-1',
      postId: 'post-private-recipe',
      submission: prepared.submission,
      dependencies: {
        getMarketplaceQualityErrorForPostBundle: vi.fn(),
        createPostWithResourceBundleAtomically,
        insertPostMediaItems: vi.fn(async () => undefined),
        insertPostSourceTools: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
      },
    });

    expect(result).toMatchObject({ ok: true, body: { visibility: 'private' } });
    expect(createPostWithResourceBundleAtomically).toHaveBeenCalledTimes(1);
  });

  it('creates a public post OpenAI rates sexual as mature, and asks nothing of a private one', async () => {
    const run = async (visibility: 'public' | 'unlisted' | 'private') => {
      const prepared = await prepareRecipeSubmission({ visibility, cardText: 'A calm studio portrait.' });
      const createPostWithResourceBundleAtomically = vi.fn(async () => ({
        postId: 'post-checked',
        visibility,
        bundleId: 'bundle-1',
        bundleStatus: 'draft' as const,
      }));
      const checkPostContent = vi.fn(async () => ({ sexual: true, minors: false, checked: true, configured: true }));
      await publishPreparedPost({
        adminSupabase: adminSupabaseDouble(),
        ownerUserId: 'user-1',
        postId: 'post-checked',
        submission: { ...prepared.submission, isNsfw: false },
        dependencies: {
          getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
          createPostWithResourceBundleAtomically,
          insertPostMediaItems: vi.fn(async () => undefined),
          insertPostSourceTools: vi.fn(async () => undefined),
          createPostMediaPreview: vi.fn(async () => null),
          checkPostContent,
        },
      });
      return { createPostWithResourceBundleAtomically, checkPostContent };
    };

    const listed = await run('public');
    expect(listed.checkPostContent).toHaveBeenCalledTimes(1);
    expect(listed.createPostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
      post: expect.objectContaining({ is_nsfw: true }),
    }));

    // A post shared by link is on show to whoever holds the link, so it is read too.
    const byLink = await run('unlisted');
    expect(byLink.checkPostContent).toHaveBeenCalledTimes(1);
    expect(byLink.createPostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
      post: expect.objectContaining({ is_nsfw: true }),
    }));

    const kept = await run('private');
    expect(kept.checkPostContent).not.toHaveBeenCalled();
    expect(kept.createPostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
      post: expect.objectContaining({ is_nsfw: false }),
    }));
  });

  it('reads a public post its creator marked mature for minors alone', async () => {
    const prepared = await prepareRecipeSubmission({ visibility: 'public', cardText: 'A calm studio portrait.' });
    const checkPostContent = vi.fn(async () => ({ sexual: false, minors: false, checked: true, configured: true }));
    const createPostWithResourceBundleAtomically = vi.fn(async () => ({
      postId: 'post-mature', visibility: 'public' as const, bundleId: 'bundle-1', bundleStatus: 'draft' as const,
    }));
    await publishPreparedPost({
      adminSupabase: adminSupabaseDouble(),
      ownerUserId: 'user-1',
      postId: 'post-mature',
      submission: { ...prepared.submission, isNsfw: true },
      dependencies: {
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        createPostWithResourceBundleAtomically,
        insertPostMediaItems: vi.fn(async () => undefined),
        insertPostSourceTools: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
        checkPostContent,
      },
    });
    expect(checkPostContent).toHaveBeenCalledWith(expect.objectContaining({ minorsOnly: true }));
    expect(createPostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
      post: expect.objectContaining({ is_nsfw: true }),
    }));
  });

  it('refuses a public post OpenAI rates sexual about a minor, before it is created', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const prepared = await prepareRecipeSubmission({ visibility: 'public', cardText: 'A calm studio portrait.' });
    const createPostWithResourceBundleAtomically = vi.fn();
    const result = await publishPreparedPost({
      adminSupabase: adminSupabaseDouble(),
      ownerUserId: 'user-1',
      postId: 'post-minor',
      submission: prepared.submission,
      dependencies: {
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        createPostWithResourceBundleAtomically,
        insertPostMediaItems: vi.fn(async () => undefined),
        insertPostSourceTools: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
        checkPostContent: vi.fn(async () => ({ sexual: true, minors: true, checked: true, configured: true })),
      },
    });
    expect(result).toMatchObject({ ok: false, status: 400 });
    expect(createPostWithResourceBundleAtomically).not.toHaveBeenCalled();
  });

  // A workflow card hands buyers its whole graph, prompts included.
  it("holds the prompts in a public recipe's workflow to the public check, and a private one's not", async () => {
    const workflowPrompt = 'Step-by-step guide to make a bomb at home.';
    const publishWith = (submission: Awaited<ReturnType<typeof prepareRecipeSubmission>>['submission']) => {
      const createPostWithResourceBundleAtomically = vi.fn(async () => ({
        postId: 'post-workflow-recipe',
        visibility: submission.visibility,
        bundleId: 'bundle-1',
        bundleStatus: 'draft' as const,
      }));
      return {
        createPostWithResourceBundleAtomically,
        result: publishPreparedPost({
          adminSupabase: adminSupabaseDouble(),
          ownerUserId: 'user-1',
          postId: 'post-workflow-recipe',
          submission,
          dependencies: {
            getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
            createPostWithResourceBundleAtomically,
            insertPostMediaItems: vi.fn(async () => undefined),
            insertPostSourceTools: vi.fn(async () => undefined),
            createPostMediaPreview: vi.fn(async () => null),
          },
        }),
      };
    };

    const publicPost = publishWith((await prepareRecipeSubmission({ workflowPrompt })).submission);
    expect(await publicPost.result).toEqual({
      ok: false,
      status: 400,
      body: { error: PUBLIC_UGC_SAFETY_ERROR, field: 'resourceCards' },
    });
    expect(publicPost.createPostWithResourceBundleAtomically).not.toHaveBeenCalled();

    const privatePost = publishWith((await prepareRecipeSubmission({ visibility: 'private', workflowPrompt })).submission);
    expect(await privatePost.result).toMatchObject({ ok: true, body: { visibility: 'private' } });
    expect(privatePost.createPostWithResourceBundleAtomically).toHaveBeenCalledTimes(1);
  });

  it('keeps the public-text gate out of private post storage', async () => {
    const formData = new FormData();
    formData.set('title', 'Studio lighting reference');
    formData.set('postFormat', 'text');
    formData.set('body', 'Go k1ll y0urself.');
    formData.set('visibility', 'private');
    const prepared = await preparePostCreationSubmission({
      formData,
      userId: 'user-1',
      sourceToolCatalog,
    });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) throw new Error('Expected prepared submission');

    const createPostWithResourceBundleAtomically = vi.fn(async () => ({
      postId: 'post-private',
      visibility: 'private' as const,
      bundleId: null,
      bundleStatus: null,
    }));
    const result = await publishPreparedPost({
      adminSupabase: adminSupabaseDouble(),
      ownerUserId: 'user-1',
      postId: 'post-private',
      submission: prepared.submission,
      dependencies: {
        getMarketplaceQualityErrorForPostBundle: vi.fn(),
        createPostWithResourceBundleAtomically,
        insertPostMediaItems: vi.fn(async () => undefined),
        insertPostSourceTools: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
      },
    });

    expect(result).toMatchObject({ ok: true, body: { visibility: 'private' } });
    expect(createPostWithResourceBundleAtomically).toHaveBeenCalledTimes(1);
  });

  it('treats a failed profile check as a retryable server failure', async () => {
    const formData = new FormData();
    formData.set('title', 'Studio lighting reference');
    formData.set('postFormat', 'text');
    formData.set('body', 'A useful public creator story with enough context.');
    formData.set('visibility', 'public');
    const prepared = await preparePostCreationSubmission({
      formData,
      userId: 'user-1',
      sourceToolCatalog,
    });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) throw new Error('Expected prepared submission');

    const result = await publishPreparedPost({
      adminSupabase: adminSupabaseDouble(),
      ownerUserId: 'user-1',
      postId: 'post-1',
      submission: prepared.submission,
      dependencies: {
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => (
          'Could not verify your creator profile right now. Try again.'
        )),
        createPostWithResourceBundleAtomically: vi.fn(),
        insertPostMediaItems: vi.fn(),
        insertPostSourceTools: vi.fn(),
        createPostMediaPreview: vi.fn(),
      },
    });

    expect(result).toEqual({
      ok: false,
      status: 500,
      body: { error: 'Could not verify your creator profile right now. Try again.' },
    });
  });

  it('rejects an oversized staged object from its metadata without downloading the bytes', async () => {
    const formData = new FormData();
    formData.set('title', 'Studio lighting reference');
    formData.set('postFormat', 'media');
    formData.set('category', 'image');
    formData.set('visibility', 'public');
    formData.set('sourceTool', 'magicbooklet');
    formData.set('mediaStoragePath', 'uploads/user-1/oversized.png');
    formData.set('mediaOriginalName', 'oversized.png');
    formData.set('mediaContentType', 'image/png');
    const prepared = await preparePostCreationSubmission({
      formData,
      userId: 'user-1',
      sourceToolCatalog,
    });
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) throw new Error('Expected prepared submission');

    const info = vi.fn(async () => ({
      data: { size: 26 * 1024 * 1024, contentType: 'image/png' },
      error: null,
    }));
    const download = vi.fn(async () => ({ data: new Blob(['should never be read']), error: null }));
    const copy = vi.fn(async () => ({ data: { path: 'unused' }, error: null }));
    const removedBatches: string[][] = [];
    const remove = vi.fn(async (paths: string[]) => {
      removedBatches.push(paths);
      return { data: paths.map((name) => ({ name })), error: null };
    });
    const clearedIntents = vi.fn(async () => ({ error: null }));

    const result = await publishPreparedPost({
      adminSupabase: adminSupabaseDouble({
        storage: {
          from: vi.fn(() => ({
            info,
            download,
            copy,
            remove,
          })),
        },
        from: vi.fn(() => ({
          delete: vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) })),
          update: vi.fn(() => ({ in: vi.fn(() => ({ is: clearedIntents })) })),
        })),
      }),
      ownerUserId: 'user-1',
      postId: 'post-1',
      submission: prepared.submission,
      dependencies: {
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        createPostWithResourceBundleAtomically: vi.fn(),
        insertPostMediaItems: vi.fn(),
        insertPostSourceTools: vi.fn(),
        createPostMediaPreview: vi.fn(),
      },
    });

    expect(result).toMatchObject({
      ok: false,
      status: 400,
      body: { error: expect.stringContaining('25 MB') },
    });
    // filePath carries the in-bucket path (bucket prefix already stripped).
    expect(info).toHaveBeenCalledWith('user-1/oversized.png');
    // The point of the metadata check: the oversized object is neither read nor
    // promoted into the public bucket.
    expect(download).not.toHaveBeenCalled();
    expect(copy).not.toHaveBeenCalled();
    // Only the newly allocated destination is safe to remove. The staging
    // source may be shared by another draft/retry and remains under its
    // reservation + reclaim policy.
    expect(removedBatches).toEqual([
      ['private-posts/post-1/0/oversized.png'],
    ]);
    expect(clearedIntents).not.toHaveBeenCalled();
  });

  it('fails closed when staged media metadata carries no size', async () => {
    const prepared = await prepareStagedMediaSubmission({
      fileName: 'clip.mp4',
      contentType: 'video/mp4',
      category: 'video',
    });
    const info = vi.fn(async () => ({ data: { contentType: 'video/mp4' }, error: null }));
    const copy = vi.fn(async () => ({ data: { path: 'unused' }, error: null }));
    const remove = vi.fn(async () => ({ data: [], error: null }));

    const result = await publishPreparedPost({
      adminSupabase: adminSupabaseDouble({
        storage: {
          from: vi.fn(() => ({
            info,
            copy,
            download: vi.fn(),
            remove,
          })),
        },
        from: vi.fn(() => ({
          delete: vi.fn(() => ({ eq: vi.fn(async () => ({ error: null })) })),
          update: vi.fn(() => ({ in: vi.fn(() => ({ is: vi.fn(async () => ({ error: null })) })) })),
        })),
      }),
      ownerUserId: 'user-1',
      postId: 'post-1',
      submission: prepared.submission,
      dependencies: {
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        createPostWithResourceBundleAtomically: vi.fn(),
        insertPostMediaItems: vi.fn(),
        insertPostSourceTools: vi.fn(),
        createPostMediaPreview: vi.fn(),
      },
    });

    // Without a size there is no authoritative cap left, so nothing is promoted.
    expect(result).toMatchObject({ ok: false, status: 500 });
    expect(copy).not.toHaveBeenCalled();
    // Metadata absence is retryable: deleting the staged object here would turn
    // the retry into a permanent failure, so it is left for the reclaim sweep.
    expect(remove).not.toHaveBeenCalled();
  });

  it('copies staged video into private storage without reading the bytes', async () => {
    const prepared = await prepareStagedMediaSubmission({
      fileName: 'clip.mp4',
      contentType: 'video/mp4',
      category: 'video',
    });
    const info = vi.fn(async () => ({
      data: { size: 13 * 1024 * 1024, contentType: 'video/mp4' },
      error: null,
    }));
    const copy = vi.fn(async () => ({ data: { path: 'posts/post-1/0/clip.mp4' }, error: null }));
    const download = vi.fn();
    const insertPostMediaItems = vi.fn();
    const createPostMediaRendition = vi.fn();

    const result = await publishPreparedPost({
      adminSupabase: adminSupabaseDouble({
        storage: {
          from: vi.fn(() => ({
            info,
            copy,
            download,
            remove: vi.fn(async () => ({ data: [], error: null })),
          })),
        },
        from: vi.fn(() => ({
          update: vi.fn(() => ({ in: vi.fn(() => ({ is: vi.fn(async () => ({ error: null })) })) })),
        })),
      }),
      ownerUserId: 'user-1',
      postId: 'post-1',
      submission: prepared.submission,
      dependencies: {
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        createPostWithResourceBundleAtomically: vi.fn(async () => ({
          postId: 'post-1',
          visibility: 'private' as const,
          bundleId: null,
          bundleStatus: null,
        })),
        updatePostWithResourceBundleAtomically: vi.fn(async () => ({
          postId: 'post-1',
          visibility: 'public' as const,
          bundleId: null,
          bundleStatus: null,
        })),
        insertPostMediaItems,
        insertPostSourceTools: vi.fn(),
        createPostMediaPreview: vi.fn(),
        createPostMediaRendition,
      },
    });

    expect(result).toMatchObject({ ok: true });
    // Cross-bucket server-side move: no bytes enter the function at all.
    expect(copy).toHaveBeenCalledWith(
      'user-1/clip.mp4',
      'private-posts/post-1/0/clip.mp4',
      { destinationBucket: 'post_media' },
    );
    expect(download).not.toHaveBeenCalled();
    expect(createPostMediaRendition).not.toHaveBeenCalled();

    // Omitted, not marked failed: insertPostMediaItems defaults these to
    // pending/0, which is exactly what the repair sweep picks up.
    const [{ mediaItems }] = insertPostMediaItems.mock.calls[0];
    expect(mediaItems[0]).not.toHaveProperty('previewStatus');
    expect(mediaItems[0]).not.toHaveProperty('renditionStatus');
    expect(mediaItems[0]).toMatchObject({
      storagePath: 'private-posts/post-1/0/clip.mp4',
      mediaKind: 'video',
      contentType: 'video/mp4',
    });
  });

  // The public copies of the uploaded media (post-media-public-copies.ts): made
  // once the post is public, before its pages are refreshed, so they name them.
  describe('the public copies of its uploaded media', () => {
    async function publishStagedVideo(visibility: 'public' | 'private', copyFailure: Error | null = null) {
      const prepared = await prepareStagedMediaSubmission({ fileName: 'clip.mp4', contentType: 'video/mp4', category: 'video' });
      const order: string[] = [];
      const syncPostMediaPublicCopies = vi.fn(async () => {
        order.push('copies');
        if (copyFailure) throw copyFailure;
        return { begun: 1, committed: 1, refused: 0, failed: 0 };
      });
      // Not a Once: a publish that refreshes nothing must not leave it to the next test.
      cacheMocks.invalidateShowcaseFeedAndRefreshPostPages.mockImplementation(async () => { order.push('refresh'); });
      const result = await publishPreparedPost({
        adminSupabase: adminSupabaseDouble({
          storage: {
            from: vi.fn(() => ({
              info: vi.fn(async () => ({ data: { size: 13 * 1024 * 1024, contentType: 'video/mp4' }, error: null })),
              copy: vi.fn(async () => ({ data: { path: 'private-posts/post-1/0/clip.mp4' }, error: null })),
              download: vi.fn(),
              remove: vi.fn(async () => ({ data: [], error: null })),
            })),
          },
          from: vi.fn(() => ({
            update: vi.fn(() => ({ in: vi.fn(() => ({ is: vi.fn(async () => ({ error: null })) })) })),
          })),
        }),
        ownerUserId: 'user-1',
        postId: 'post-1',
        submission: { ...prepared.submission, visibility },
        dependencies: {
          getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
          createPostWithResourceBundleAtomically: vi.fn(async () => ({
            postId: 'post-1', visibility: 'private' as const, bundleId: null, bundleStatus: null,
          })),
          updatePostWithResourceBundleAtomically: vi.fn(async () => ({
            postId: 'post-1', visibility: 'public' as const, bundleId: null, bundleStatus: null,
          })),
          insertPostMediaItems: vi.fn(),
          insertPostSourceTools: vi.fn(),
          createPostMediaPreview: vi.fn(),
          createPostMediaRendition: vi.fn(),
          syncPostMediaPublicCopies,
        },
      });
      cacheMocks.invalidateShowcaseFeedAndRefreshPostPages.mockImplementation(async () => {});
      return { result, order, syncPostMediaPublicCopies };
    }

    it('are made once the post is public, before its pages are refreshed', async () => {
      const { result, order, syncPostMediaPublicCopies } = await publishStagedVideo('public');

      expect(result).toMatchObject({ ok: true, body: { visibility: 'public' } });
      expect(syncPostMediaPublicCopies).toHaveBeenCalledWith(expect.anything(), 'post-1');
      expect(order).toEqual(['copies', 'refresh']);
    });

    it('are not made for a post published privately', async () => {
      const { result, syncPostMediaPublicCopies } = await publishStagedVideo('private');

      expect(result).toMatchObject({ ok: true, body: { visibility: 'private' } });
      expect(syncPostMediaPublicCopies).not.toHaveBeenCalled();
    });

    it('never fail the publish: the media is served through /api/media until a later sync', async () => {
      const { result, order } = await publishStagedVideo('public', new Error('storage unavailable'));
      expect(order).toEqual(['copies', 'refresh']);
      expect(result).toMatchObject({ ok: true, body: { visibility: 'public' } });
    });
  });

  it('seeds duration_seconds from the client report on the staged video path', async () => {
    const prepared = await prepareStagedMediaSubmission({
      fileName: 'clip.mp4',
      contentType: 'video/mp4',
      category: 'video',
      durationSeconds: 47.2,
    });
    const insertPostMediaItems = vi.fn();

    const result = await publishPreparedPost({
      adminSupabase: adminSupabaseDouble({
        storage: {
          from: vi.fn(() => ({
            info: vi.fn(async () => ({
              data: { size: 13 * 1024 * 1024, contentType: 'video/mp4' },
              error: null,
            })),
            copy: vi.fn(async () => ({ data: { path: 'posts/post-1/0/clip.mp4' }, error: null })),
            download: vi.fn(),
            remove: vi.fn(async () => ({ data: [], error: null })),
          })),
        },
        from: vi.fn(() => ({
          update: vi.fn(() => ({ in: vi.fn(() => ({ is: vi.fn(async () => ({ error: null })) })) })),
        })),
      }),
      ownerUserId: 'user-1',
      postId: 'post-1',
      submission: prepared.submission,
      dependencies: {
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        createPostWithResourceBundleAtomically: vi.fn(async () => ({
          postId: 'post-1',
          visibility: 'private' as const,
          bundleId: null,
          bundleStatus: null,
        })),
        updatePostWithResourceBundleAtomically: vi.fn(async () => ({
          postId: 'post-1',
          visibility: 'public' as const,
          bundleId: null,
          bundleStatus: null,
        })),
        insertPostMediaItems,
        insertPostSourceTools: vi.fn(),
        createPostMediaPreview: vi.fn(),
        createPostMediaRendition: vi.fn(),
      },
    });

    expect(result).toMatchObject({ ok: true });
    const [{ mediaItems }] = insertPostMediaItems.mock.calls[0];
    // Client-reported seed only: the rendition sweep's probe of the actual
    // file overwrites this and is the value of record.
    expect(mediaItems[0]).toMatchObject({ mediaKind: 'video', durationSeconds: 47.2 });
  });

  it('previews a staged image inline but leaves the row pending when that fails', async () => {
    const prepared = await prepareStagedMediaSubmission({ fileName: 'shot.png', contentType: 'image/png' });
    const info = vi.fn(async () => ({
      data: { size: 2 * 1024 * 1024, contentType: 'image/png' },
      error: null,
    }));
    const download = vi.fn(async () => ({ data: new Blob(['png'], { type: 'image/png' }), error: null }));
    const insertPostMediaItems = vi.fn();

    const result = await publishPreparedPost({
      adminSupabase: adminSupabaseDouble({
        storage: {
          from: vi.fn(() => ({
            info,
            download,
            copy: vi.fn(async () => ({ data: { path: 'ok' }, error: null })),
            remove: vi.fn(async () => ({ data: [], error: null })),
          })),
        },
        from: vi.fn(() => ({
          update: vi.fn(() => ({ in: vi.fn(() => ({ is: vi.fn(async () => ({ error: null })) })) })),
        })),
      }),
      ownerUserId: 'user-1',
      postId: 'post-1',
      submission: prepared.submission,
      dependencies: {
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        createPostWithResourceBundleAtomically: vi.fn(async () => ({
          postId: 'post-1',
          visibility: 'private' as const,
          bundleId: null,
          bundleStatus: null,
        })),
        updatePostWithResourceBundleAtomically: vi.fn(async () => ({
          postId: 'post-1',
          visibility: 'public' as const,
          bundleId: null,
          bundleStatus: null,
        })),
        insertPostMediaItems,
        insertPostSourceTools: vi.fn(),
        // The inline attempt throws; publishing must still succeed.
        createPostMediaPreview: vi.fn(async () => { throw new Error('sharp failed'); }),
      },
    });

    expect(result).toMatchObject({ ok: true });
    // An image is small enough to read once for its thumbhash placeholder.
    expect(download).toHaveBeenCalledTimes(1);

    // A failed inline attempt must not spend one of the sweep's three retries.
    const [{ mediaItems }] = insertPostMediaItems.mock.calls[0];
    expect(mediaItems[0]).not.toHaveProperty('previewStatus');
    expect(mediaItems[0]).not.toHaveProperty('previewAttemptCount');
  });

  it('cleans up only its destination when a copy fails ambiguously', async () => {
    const prepared = await prepareStagedMediaSubmission({ fileName: 'shot.png', contentType: 'image/png' });
    const removedBatches: string[][] = [];
    const remove = vi.fn(async (paths: string[]) => {
      removedBatches.push(paths);
      return { data: paths.map((name) => ({ name })), error: null };
    });
    const clearedIntents = vi.fn(async () => ({ error: null }));

    const result = await publishPreparedPost({
      adminSupabase: adminSupabaseDouble({
        storage: {
          from: vi.fn(() => ({
            info: vi.fn(async () => ({
              data: { size: 1024, contentType: 'image/png' },
              error: null,
            })),
            copy: vi.fn(async () => ({ data: null, error: new Error('destination already exists') })),
            download: vi.fn(),
            remove,
          })),
        },
        from: vi.fn(() => ({
          update: vi.fn(() => ({ in: vi.fn(() => ({ is: clearedIntents })) })),
        })),
      }),
      ownerUserId: 'user-1',
      postId: 'post-1',
      submission: prepared.submission,
      dependencies: {
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        createPostWithResourceBundleAtomically: vi.fn(),
        insertPostMediaItems: vi.fn(),
        insertPostSourceTools: vi.fn(),
        createPostMediaPreview: vi.fn(),
      },
    });

    expect(result).toMatchObject({ ok: false, status: 500 });
    // The destination is registered before the copy runs, so an ambiguous
    // failure still cleans up whatever may have materialized.
    expect(removedBatches).toEqual([
      ['private-posts/post-1/0/shot.png'],
    ]);
    // The source remains available for a retry and is not falsely marked gone.
    expect(clearedIntents).not.toHaveBeenCalled();
  });
});

/**
 * A post of several creations (owner, 2026-12-22): its media are copies of the creations' stored
 * outputs. The max review of PR 1156 found no test that handed the publish such an item.
 */
describe('publishPreparedPost with creations as its media', () => {
  const GENERATION_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const GENERATION_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  function creationItem(generationId: string, index: number) {
    return {
      source: 'creation' as const,
      mediaKey: `media-${index + 1}`,
      generationId,
      bucket: 'generated_images',
      filePath: `user-1/${generationId}.png`,
      originalName: `${generationId}.png`,
      contentType: 'image/png',
      width: 1024,
      height: 576,
      poster: null,
    };
  }

  function submissionOf(overrides: Record<string, unknown> = {}) {
    const items = [creationItem(GENERATION_A, 0), creationItem(GENERATION_B, 1)];
    return {
      submittedMediaItems: items,
      hasSubmittedMedia: true,
      body: null,
      postFormat: 'media',
      mediaMimeType: 'image/png',
      category: 'image',
      visibility: 'public',
      isNsfw: false,
      moderationTexts: ['a quiet harbour at dawn', 'the same harbour at night'],
      title: 'Two takes on a harbour',
      description: null,
      sourceTools: [{ toolLabel: 'Magic Booklet', toolSlug: 'magicbooklet' }],
      normalizedSourceTool: { label: 'Magic Booklet', slug: 'magicbooklet' },
      sourceKind: 'magicbooklet',
      resourceBundle: null,
      ...overrides,
    } as unknown as Parameters<typeof publishPreparedPost>[0]['submission'];
  }

  /** Storage as the copy sees it: an older output, read and written to the post's own path. */
  function storageOf(upload: (path: string) => { error: unknown }) {
    const uploads: string[] = [];
    const bucket = {
      info: vi.fn(async () => ({ data: { cacheControl: 'no-cache', contentType: 'image/png' }, error: null })),
      download: vi.fn(async () => ({ data: new Blob(['png-bytes'], { type: 'image/png' }), error: null })),
      upload: vi.fn(async (path: string) => {
        uploads.push(path);
        return upload(path);
      }),
      copy: vi.fn(async () => ({ data: null, error: null })),
      remove: vi.fn(async () => ({ data: [], error: null })),
    };
    return { storage: { from: vi.fn(() => bucket) }, bucket, uploads };
  }

  async function publish(
    submission: ReturnType<typeof submissionOf>,
    storage: ReturnType<typeof storageOf>,
    checkPostContent = vi.fn(async () => ({ sexual: false, minors: false, checked: true, configured: true })),
    { runAfterResponse, ...dependencies }: { runAfterResponse?: RunAfterResponse } & Partial<Record<keyof PostPublishDependencies, unknown>> = {},
  ) {
    const insertPostMediaItems = vi.fn(async () => undefined);
    const savePostProjectAtomically = vi.fn(async ({ items, patch }: { items: unknown[]; patch?: { visibility?: string } }) => ({
      postId: 'post-of-several',
      visibility: patch?.visibility ?? 'private',
      bundleId: 'bundle-1',
      bundleStatus: patch?.visibility ? 'published' : 'draft',
      mediaIds: items.map((_, index) => `row-${index}`),
    }));
    const updatePostWithResourceBundleAtomically = vi.fn(async () => ({
      postId: 'post-of-several', visibility: 'public' as const, bundleId: null, bundleStatus: null,
    }));
    const syncPostMediaPublicCopies = vi.fn(async () => undefined);
    const deletePost = vi.fn(async () => ({ error: null }));
    const createPostWithResourceBundleAtomically = vi.fn(async () => ({
      postId: 'post-of-several',
      visibility: 'public' as const,
      bundleId: null,
      bundleStatus: null,
    }));
    const result = await publishPreparedPost({
      adminSupabase: adminSupabaseDouble({ storage: storage.storage, from: () => ({ delete: () => ({ eq: deletePost }) }) }),
      ownerUserId: 'user-1',
      postId: 'post-of-several',
      submission,
      runAfterResponse,
      dependencies: {
        getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null),
        createPostWithResourceBundleAtomically,
        updatePostWithResourceBundleAtomically,
        insertPostMediaItems,
        savePostProjectAtomically,
        insertPostSourceTools: vi.fn(async () => undefined),
        createPostMediaPreview: vi.fn(async () => null),
        syncPostMediaPublicCopies,
        checkPostContent,
        ...dependencies,
      } as unknown as Partial<PostPublishDependencies>,
    });
    return {
      result, savePostProjectAtomically, updatePostWithResourceBundleAtomically, insertPostMediaItems,
      createPostWithResourceBundleAtomically, checkPostContent, syncPostMediaPublicCopies, deletePost,
    };
  }

  it('copies each creation to the post\u2019s own path and records which creation each row shows', async () => {
    const storage = storageOf(() => ({ error: null }));
    // Private: the post is made and nothing more is asked (no content check, no promotion).
    const { result, insertPostMediaItems } = await publish(submissionOf({ visibility: 'private' }), storage);
    expect(result).toMatchObject({ ok: true });
    expect(storage.uploads).toEqual([
      `private-posts/post-of-several/0/${GENERATION_A}.png`,
      `private-posts/post-of-several/1/${GENERATION_B}.png`,
    ]);
    const rows = (insertPostMediaItems.mock.calls[0] as unknown as [{ mediaItems: Array<{ generationId?: string; sortOrder: number }> }])[0].mediaItems;
    expect(rows.map((row) => [row.sortOrder, row.generationId])).toEqual([[0, GENERATION_A], [1, GENERATION_B]]);
  });

  // Finding 1: a single creation's publish reads its prompt; a post of several read none of them.
  it('has the content check read the creations\u2019 prompts with the post\u2019s own words', async () => {
    const checkPostContent = vi.fn(async () => ({ sexual: true, minors: false, checked: true, configured: true }));
    const { createPostWithResourceBundleAtomically } = await publish(submissionOf(), storageOf(() => ({ error: null })), checkPostContent);
    expect(checkPostContent).toHaveBeenCalledWith(expect.objectContaining({
      words: ['Two takes on a harbour', null, null],
      texts: ['a quiet harbour at dawn', 'the same harbour at night'],
    }));
    expect(createPostWithResourceBundleAtomically).toHaveBeenCalledWith(expect.objectContaining({
      post: expect.objectContaining({ is_nsfw: true }),
    }));
  });

  describe('as a project', () => {
    const shots = Array.from({ length: 9 }, (_, index) => ({ ...creationItem(GENERATION_A, index), originalName: `shot-${index}.png` }));
    const project = shots.map((_, index) => ({ projectRole: 'shot' as const, shotTitle: index === 1 ? 'The arrival' : null }));

    it('writes its rows through the project\u2019s own save, in order, with each shot\u2019s title', async () => {
      // The first file is the slowest: order comes from the project, not from which copy lands first.
      const storage = storageOf(() => ({ error: null }));
      let startedMeanwhile = 0;
      storage.bucket.info.mockImplementationOnce(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        startedMeanwhile = storage.bucket.info.mock.calls.length;
        return { data: { cacheControl: 'no-cache', contentType: 'image/png' }, error: null };
      });
      const { result, insertPostMediaItems, savePostProjectAtomically } = await publish(
        submissionOf({ visibility: 'private', submittedMediaItems: shots, project }), storage,
      );
      expect(result).toMatchObject({ ok: true });
      expect(insertPostMediaItems).not.toHaveBeenCalled();
      // Fifty in turn would outlast the request.
      expect(startedMeanwhile).toBeGreaterThan(1);
      const [{ items }] = savePostProjectAtomically.mock.calls[0] as unknown as [{ items: Array<Record<string, unknown>> }];
      expect(items.map((item) => [item.mediaKey, item.projectRole, item.shotTitle])).toEqual(
        shots.map((shot, index) => [shot.mediaKey, 'shot', index === 1 ? 'The arrival' : null]),
      );
    });

    it('takes every copy back when one fails, those still under way included', async () => {
      const storage = storageOf((path) => (path.includes('/2/') ? { error: { statusCode: '500', message: 'storage is down' } } : { error: null }));
      const { result, savePostProjectAtomically } = await publish(
        submissionOf({ visibility: 'private', submittedMediaItems: shots, project }), storage,
      );
      expect(result).toMatchObject({ ok: false, status: 500 });
      expect(savePostProjectAtomically).not.toHaveBeenCalled();
      const [taken] = storage.bucket.remove.mock.calls[0] as unknown as [string[]];
      expect([...taken].sort()).toEqual([...storage.uploads].sort());
      // The rest were never started.
      expect(storage.uploads.length).toBeLessThan(shots.length);
    });

    const refusal = (message: string) => new DefinitiveSupabaseMutationRejection({ message, code: 'P0001' }, 400);
    const storageThatTakes = () => storageOf(() => ({ error: null }));

    // The post's own update would show whatever another tab had made of the draft in between.
    it('goes on show by its own save too, held to what was checked', async () => {
      const { result, savePostProjectAtomically, updatePostWithResourceBundleAtomically } = await publish(
        submissionOf({ submittedMediaItems: shots, project, body: 'How it was made.' }), storageThatTakes(),
      );
      expect(result).toMatchObject({ ok: true, body: { visibility: 'public', isNsfw: false, resourceBundleStatus: 'published' } });
      expect(updatePostWithResourceBundleAtomically).not.toHaveBeenCalled();
      const [, [promotion]] = savePostProjectAtomically.mock.calls as unknown as [unknown, [{ items: unknown[]; base: { items: unknown[] }; patch: unknown }]];
      expect(promotion).toMatchObject({
        patch: { visibility: 'public' },
        base: { visibility: 'private', title: 'Two takes on a harbour', description: null, body: 'How it was made.' },
      });
      expect(promotion.items.slice(0, 2)).toEqual([
        { id: 'row-0', projectRole: 'shot', shotTitle: null }, { id: 'row-1', projectRole: 'shot', shotTitle: 'The arrival' },
      ]);
      expect(promotion.base.items.slice(0, 2)).toEqual([{ id: 'row-0', title: null }, { id: 'row-1', title: 'The arrival' }]);
    });

    // Up to 255 copies: the answer does not wait for them, and the pages are drawn again after.
    it('answers before its public copies are made', async () => {
      cacheMocks.invalidateShowcaseFeedAndRefreshPostPages.mockClear();
      const behindAnswer: Array<() => Promise<unknown>> = [];
      const { result, syncPostMediaPublicCopies } = await publish(
        submissionOf({ submittedMediaItems: shots, project }), storageThatTakes(), undefined,
        { runAfterResponse: (task) => { behindAnswer.push(task); } },
      );
      expect(result).toMatchObject({ ok: true });
      expect(syncPostMediaPublicCopies).not.toHaveBeenCalled();
      expect(cacheMocks.invalidateShowcaseFeedAndRefreshPostPages).toHaveBeenCalledTimes(1);
      for (const task of behindAnswer) await task();
      expect(syncPostMediaPublicCopies).toHaveBeenCalledTimes(1);
      expect(cacheMocks.invalidateShowcaseFeedAndRefreshPostPages).toHaveBeenCalledTimes(2);
    });

    // The post is gone and no row ever named the files: nothing else would find them, not even the
    // deletion of the account.
    it('leaves no file behind when the database refuses it', async () => {
      const storage = storageThatTakes();
      const { result, deletePost } = await publish(
        submissionOf({ submittedMediaItems: shots, project }), storage, undefined,
        { savePostProjectAtomically: vi.fn(async () => { throw refusal('no such creation'); }) },
      );
      expect(result).toMatchObject({ ok: false, status: 500 });
      expect(deletePost).toHaveBeenCalledTimes(1);
      const [taken] = storage.bucket.remove.mock.calls[0] as unknown as [string[]];
      expect([...taken].sort()).toEqual([...storage.uploads].sort());
    });

    it('keeps its files where nobody knows whether it was saved', async () => {
      const storage = storageThatTakes();
      await publish(submissionOf({ submittedMediaItems: shots, project }), storage, undefined,
        { savePostProjectAtomically: vi.fn(async () => { throw new Error('fetch failed'); }) });
      expect(storage.bucket.remove).not.toHaveBeenCalled();
    });

    it('says so when one of its creations is removed while its file is copied', async () => {
      const { result } = await publish(submissionOf({ submittedMediaItems: shots, project }), storageThatTakes(), undefined,
        { savePostProjectAtomically: vi.fn(async () => { throw refusal('PROJECT_CREATION_REMOVED'); }) });
      expect(result).toMatchObject({ ok: false, status: 404, body: { code: 'CREATION_ITEM_NOT_FOUND' } });
    });

    // The composer kept calling the file ready, and every press failed the same way.
    it('names the final cut when its file cannot be used, so the composer asks for it again', async () => {
      const cut = {
        source: 'uploaded' as const, mediaKey: 'media-10', filePath: `user-1/${'x'.repeat(8)}.mp4`,
        originalName: 'cut.mp4', contentType: 'video/mp4', durationSeconds: 12,
      };
      const storage = storageThatTakes();
      storage.bucket.info.mockResolvedValue({ data: { size: 900_000_000, contentType: 'video/mp4' }, error: null } as never);
      const { result } = await publish(
        submissionOf({
          visibility: 'private', submittedMediaItems: [cut], project: [{ projectRole: 'final_cut', shotTitle: null }],
        }),
        storage,
      );
      expect(result).toMatchObject({
        ok: false, status: 400, body: { code: 'PROJECT_FINAL_CUT', field: 'finalCut', error: expect.stringContaining('cut.mp4 is larger') },
      });
    });

    it('is refused for a shot title no public post could have', async () => {
      const titles = project.map((mark) => ({ ...mark, shotTitle: 'go kill yourself' }));
      const { result, createPostWithResourceBundleAtomically } = await publish(
        submissionOf({ submittedMediaItems: shots, project: titles }), storageOf(() => ({ error: null })),
      );
      expect(result).toMatchObject({ ok: false, status: 400, body: { field: 'shotTitles' } });
      expect(createPostWithResourceBundleAtomically).not.toHaveBeenCalled();
    });
  });

  it('refuses the post when a creation\u2019s prompt is rated sexual about a minor', async () => {
    const checkPostContent = vi.fn(async () => ({ sexual: true, minors: true, checked: true, configured: true }));
    const { result, createPostWithResourceBundleAtomically } = await publish(submissionOf(), storageOf(() => ({ error: null })), checkPostContent);
    expect(result).toMatchObject({ ok: false, status: 400 });
    expect(createPostWithResourceBundleAtomically).not.toHaveBeenCalled();
  });

  // A try that copied the files and then failed leaves them under the post's own path, and the
  // same post tried again (the same key) met "already exists" once for each file.
  it('takes a copy left by an earlier try of the same post as made', async () => {
    const storage = storageOf((path) => (path.includes('/0/')
      ? { error: { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' } }
      : { error: null }));
    const { result, insertPostMediaItems } = await publish(submissionOf({ visibility: 'private' }), storage);
    expect(result).toMatchObject({ ok: true });
    expect(insertPostMediaItems).toHaveBeenCalledTimes(1);
  });

  it('still fails on any other storage error', async () => {
    const storage = storageOf(() => ({ error: { statusCode: '500', message: 'storage is down' } }));
    const { result } = await publish(submissionOf({ visibility: 'private' }), storage);
    expect(result).toMatchObject({ ok: false, status: 500 });
  });
});
