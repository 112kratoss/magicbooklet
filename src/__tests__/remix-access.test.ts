import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import { EDITED_FILM_MODEL } from '@/lib/edited-film';
import { resolvePostRemixCapability } from '@/lib/post-resource-bundles';
import {
  isLinkOnlyPostRemixClosed,
  paidTermsCloseRemix,
  resolveRemixAccess,
  type RemixAccessGeneration,
} from '@/lib/remix-access';

type Row = Record<string, unknown>;

const GENERATION: RemixAccessGeneration = {
  id: 'gen-1',
  user_id: 'creator-1',
  is_public: true,
  share_input_media_for_remix: true,
  template_run_id: null,
  template_run_step_id: null,
  preset_version_id: null,
  model: 'nano-banana-2',
  remix_recipe_mode: null,
};

const EXPOSED_POST = {
  id: 'post-1',
  user_id: 'creator-1',
  generation_id: 'gen-1',
  category: 'image',
  post_format: 'media',
  source_kind: 'magicbooklet',
  visibility: 'public',
  archived_at: null,
  review_status: 'visible',
};

const REMIX_RECIPE = {
  id: 'bundle-1',
  post_id: 'post-1',
  owner_user_id: 'creator-1',
  status: 'published',
  allow_remix: true,
  access_mode: 'paid',
  retired_at: null as string | null,
};

/**
 * Answers each table the gate reads by applying every `eq` filter, so a query
 * that forgets a filter (the buyer, the linked account) matches rows it must
 * not and the test fails.
 */
function createClient({
  tables = {},
  errors = {},
}: {
  tables?: Partial<Record<'posts' | 'generations' | 'post_resource_bundles' | 'post_resource_bundle_purchases' | 'profiles', Row[]>>;
  errors?: Partial<Record<string, unknown>>;
} = {}) {
  const rows: Record<string, Row[]> = {
    posts: [EXPOSED_POST],
    // Read only for a link-only post: whether its creation was archived or removed.
    generations: [{ id: 'gen-1', archived_at: null, moderation_removed_at: null, remix_recipe_mode: null }],
    post_resource_bundles: [],
    post_resource_bundle_purchases: [],
    profiles: [],
    ...tables,
  };
  const from = vi.fn((table: string) => {
    if (!(table in rows)) throw new Error(`Unexpected table: ${table}`);
    const filters: Array<[string, unknown]> = [];
    const outcome = (single: boolean) => {
      if (errors[table]) return { data: null, error: errors[table] };
      const matches = rows[table].filter((row) => filters.every(([column, value]) => row[column] === value));
      return { data: single ? matches[0] ?? null : matches, error: null };
    };
    const builder = {
      select: () => builder,
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return builder;
      },
      maybeSingle: async () => outcome(true),
      then: (
        resolve: (value: ReturnType<typeof outcome>) => unknown,
        reject?: (reason: unknown) => unknown,
      ) => Promise.resolve(outcome(false)).then(resolve, reject),
    };
    return builder;
  });

  return { client: { from } as unknown as SupabaseClient, from };
}

function notBlocked() {
  return { isUserRelationshipBlocked: vi.fn(async () => false) };
}

describe('resolveRemixAccess', () => {
  it('lets the owner restore everything without reading the post', async () => {
    const { client, from } = createClient();

    const decision = await resolveRemixAccess({
      adminSupabase: client,
      viewerUserId: 'creator-1',
      generation: { ...GENERATION, is_public: false, share_input_media_for_remix: false },
      dependencies: notBlocked(),
    });

    expect(decision).toEqual({
      allowed: true,
      basis: 'owner',
      post: null,
      includeSharedInputMedia: true,
      recipeEntitled: false,
      recipe: null,
    });
    expect(from).not.toHaveBeenCalled();
  });

  it('treats a guest creation linked to the viewer as their own', async () => {
    const { client } = createClient({
      tables: { profiles: [{ id: 'guest-1', merged_into_user_id: 'viewer-1' }] },
    });

    const decision = await resolveRemixAccess({
      adminSupabase: client,
      viewerUserId: 'viewer-1',
      generation: { ...GENERATION, user_id: 'guest-1', is_public: false },
      dependencies: notBlocked(),
    });

    expect(decision).toMatchObject({ allowed: true, basis: 'owner' });
  });

  it('does not treat a guest linked to someone else as the viewer', async () => {
    const { client } = createClient({
      tables: { profiles: [{ id: 'guest-1', merged_into_user_id: 'other-account' }] },
    });

    const decision = await resolveRemixAccess({
      adminSupabase: client,
      viewerUserId: 'viewer-1',
      generation: { ...GENERATION, user_id: 'guest-1', is_public: false },
      dependencies: notBlocked(),
    });

    expect(decision).toEqual({ allowed: false, reason: 'not_found' });
  });

  it('refuses a private generation to anyone else before reading its post', async () => {
    const { client, from } = createClient();

    const decision = await resolveRemixAccess({
      adminSupabase: client,
      viewerUserId: 'viewer-1',
      generation: { ...GENERATION, is_public: false },
      dependencies: notBlocked(),
    });

    expect(decision).toEqual({ allowed: false, reason: 'not_found' });
    expect(from).not.toHaveBeenCalledWith('posts');
  });

  it('opens a public creation on an exposed post that sells no recipe', async () => {
    const { client } = createClient();

    const decision = await resolveRemixAccess({
      adminSupabase: client,
      viewerUserId: 'viewer-1',
      generation: GENERATION,
      requestedPostId: 'post-1',
      dependencies: notBlocked(),
    });

    expect(decision).toEqual({
      allowed: true,
      basis: 'public',
      post: EXPOSED_POST,
      includeSharedInputMedia: true,
      recipeEntitled: false,
      recipe: null,
    });
  });

  it('keeps the creator’s unshared input files out of a public remix', async () => {
    const { client } = createClient();

    const decision = await resolveRemixAccess({
      adminSupabase: client,
      viewerUserId: 'viewer-1',
      generation: { ...GENERATION, share_input_media_for_remix: false },
      dependencies: notBlocked(),
    });

    expect(decision).toMatchObject({ allowed: true, includeSharedInputMedia: false });
  });

  it.each([
    ['has no post', []],
    ['has a post by someone else', [{ ...EXPOSED_POST, user_id: 'someone-else' }]],
    ['is private', [{ ...EXPOSED_POST, visibility: 'private' }]],
    ['is unlisted', [{ ...EXPOSED_POST, visibility: 'unlisted' }]],
    ['is archived', [{ ...EXPOSED_POST, archived_at: '2026-09-15T10:00:00.000Z' }]],
    ['is hidden by moderation', [{ ...EXPOSED_POST, review_status: 'hidden' }]],
    ['is flagged for review', [{ ...EXPOSED_POST, review_status: 'flagged' }]],
  ] as Array<[string, Row[]]>)(
    'refuses a public generation whose post %s',
    async (_label, posts) => {
      const { client } = createClient({ tables: { posts } });

      const decision = await resolveRemixAccess({
        adminSupabase: client,
        viewerUserId: 'viewer-1',
        generation: GENERATION,
        dependencies: notBlocked(),
      });

      expect(decision).toEqual({ allowed: false, reason: 'not_found' });
    },
  );

  it('refuses a post id that is not the generation’s own post', async () => {
    const { client } = createClient();

    const decision = await resolveRemixAccess({
      adminSupabase: client,
      viewerUserId: 'viewer-1',
      generation: GENERATION,
      requestedPostId: 'some-other-post',
      dependencies: notBlocked(),
    });

    expect(decision).toEqual({ allowed: false, reason: 'not_found' });
  });

  it('refuses a viewer the creator has blocked, and a block check that fails', async () => {
    const { client } = createClient();

    const blocked = await resolveRemixAccess({
      adminSupabase: client,
      viewerUserId: 'viewer-1',
      generation: GENERATION,
      dependencies: { isUserRelationshipBlocked: vi.fn(async () => true) },
    });
    const unverifiable = await resolveRemixAccess({
      adminSupabase: client,
      viewerUserId: 'viewer-1',
      generation: GENERATION,
      dependencies: {
        isUserRelationshipBlocked: vi.fn(async () => {
          throw new Error('blocks unavailable');
        }),
      },
    });

    expect(blocked).toEqual({ allowed: false, reason: 'not_found' });
    expect(unverifiable).toEqual({ allowed: false, reason: 'not_found' });
  });

  // Owner, 2026-11-06: "blocking means no more post of A can be visible or can be purchased to B, but
  // already bought posts won't be affected". A run's reuse of the files a buyer holds asks no block;
  // a new remix still does.
  it('lets a buyer the creator blocked reuse what they hold without asking about the block, and refuses them a new remix', async () => {
    const { client } = createClient({
      tables: {
        post_resource_bundles: [REMIX_RECIPE],
        post_resource_bundle_purchases: [{ id: 'purchase-1', bundle_id: 'bundle-1', buyer_user_id: 'buyer-1' }],
      },
    });
    const isUserRelationshipBlocked = vi.fn(async () => true);

    const reuse = await resolveRemixAccess({
      adminSupabase: client,
      viewerUserId: 'buyer-1',
      generation: GENERATION,
      purpose: 'reuse',
      dependencies: { isUserRelationshipBlocked },
    });
    expect(reuse).toMatchObject({ allowed: true, basis: 'unlocked', recipeEntitled: true });
    expect(isUserRelationshipBlocked).not.toHaveBeenCalled();

    const remix = await resolveRemixAccess({
      adminSupabase: client,
      viewerUserId: 'buyer-1',
      generation: GENERATION,
      dependencies: { isUserRelationshipBlocked },
    });
    expect(remix).toEqual({ allowed: false, reason: 'not_found' });
    expect(isUserRelationshipBlocked).toHaveBeenCalledTimes(1);
  });

  // Publish files a creation made as a guest under the account the guest was
  // linked to, while the generation keeps the guest's id, so every such post
  // is the account's and its generation the guest's.
  describe('a creation made as a guest, posted by the account it was linked to', () => {
    const GUEST_GENERATION: RemixAccessGeneration = { ...GENERATION, user_id: 'guest-1' };
    const LINKED_GUEST = { id: 'guest-1', merged_into_user_id: 'creator-1' };

    it('opens to anyone else as the account’s own creation does', async () => {
      const { client } = createClient({ tables: { profiles: [LINKED_GUEST] } });

      const decision = await resolveRemixAccess({
        adminSupabase: client,
        viewerUserId: 'viewer-1',
        generation: GUEST_GENERATION,
        requestedPostId: 'post-1',
        dependencies: notBlocked(),
      });

      expect(decision).toEqual({
        allowed: true,
        basis: 'public',
        post: EXPOSED_POST,
        includeSharedInputMedia: true,
        recipeEntitled: false,
        recipe: null,
      });
    });

    it('asks about a block with the account, the one a viewer sees on the post', async () => {
      const { client } = createClient({ tables: { profiles: [LINKED_GUEST] } });
      const isUserRelationshipBlocked = vi.fn(
        async ({ secondUserId }: { secondUserId: string }) => secondUserId === 'creator-1',
      );

      const decision = await resolveRemixAccess({
        adminSupabase: client,
        viewerUserId: 'viewer-1',
        generation: GUEST_GENERATION,
        dependencies: { isUserRelationshipBlocked },
      });

      expect(decision).toEqual({ allowed: false, reason: 'not_found' });
      expect(isUserRelationshipBlocked).toHaveBeenCalledWith(
        expect.objectContaining({ firstUserId: 'viewer-1', secondUserId: 'creator-1' }),
      );
    });

    it.each([
      ['another account', [{ id: 'guest-1', merged_into_user_id: 'someone-else' }]],
      ['no account', [{ id: 'guest-1', merged_into_user_id: null }]],
    ] as Array<[string, Row[]]>)('stays closed on the post when the guest was linked to %s', async (_label, profiles) => {
      const { client } = createClient({ tables: { profiles } });

      const decision = await resolveRemixAccess({
        adminSupabase: client,
        viewerUserId: 'viewer-1',
        generation: GUEST_GENERATION,
        dependencies: notBlocked(),
      });

      expect(decision).toEqual({ allowed: false, reason: 'not_found' });
    });

    // A caller that has already settled the viewer's ownership passes its
    // answer in; that answer is about the viewer, not about the post's owner.
    it('opens though a caller answered the viewer’s ownership itself', async () => {
      const { client } = createClient({ tables: { profiles: [LINKED_GUEST] } });

      const decision = await resolveRemixAccess({
        adminSupabase: client,
        viewerUserId: 'viewer-1',
        generation: GUEST_GENERATION,
        dependencies: { ...notBlocked(), isOwnOrLinkedAccountId: vi.fn(async () => false) },
      });

      expect(decision).toMatchObject({ allowed: true, basis: 'public' });
    });

    it('stays closed when who is linked to the account cannot be read', async () => {
      const { client } = createClient({
        tables: { profiles: [LINKED_GUEST] },
        errors: { profiles: { code: '57014', message: 'profiles read timed out' } },
      });

      const decision = await resolveRemixAccess({
        adminSupabase: client,
        viewerUserId: 'viewer-1',
        generation: GUEST_GENERATION,
        dependencies: notBlocked(),
      });

      expect(decision).toEqual({ allowed: false, reason: 'not_found' });
    });
  });

  it('answers unlock_required where the post surface does, for a remix-enabled recipe nobody bought', async () => {
    const { client } = createClient({ tables: { post_resource_bundles: [REMIX_RECIPE] } });

    const decision = await resolveRemixAccess({
      adminSupabase: client,
      viewerUserId: 'viewer-1',
      generation: GENERATION,
      dependencies: notBlocked(),
    });

    expect(decision).toEqual({ allowed: false, reason: 'unlock_required' });
    expect(resolvePostRemixCapability({
      generationId: 'gen-1',
      postFormat: 'media',
      category: 'image',
      sourceKind: 'magicbooklet',
      resourceBundle: { viewerCanAccess: false, allowRemix: true, items: [] },
    }).capability).toBe('unlock_required');
  });

  it('opens a remix-enabled recipe to the viewer who bought it, and only to them', async () => {
    const { client } = createClient({
      tables: {
        post_resource_bundles: [REMIX_RECIPE],
        post_resource_bundle_purchases: [{ id: 'purchase-1', bundle_id: 'bundle-1', buyer_user_id: 'buyer-1' }],
      },
    });

    const buyer = await resolveRemixAccess({
      adminSupabase: client,
      viewerUserId: 'buyer-1',
      generation: { ...GENERATION, share_input_media_for_remix: false },
      dependencies: notBlocked(),
    });
    const stranger = await resolveRemixAccess({
      adminSupabase: client,
      viewerUserId: 'viewer-1',
      generation: GENERATION,
      dependencies: notBlocked(),
    });

    expect(buyer).toEqual({
      allowed: true,
      basis: 'unlocked',
      post: EXPOSED_POST,
      includeSharedInputMedia: false,
      recipeEntitled: true,
      // Read on by the copies a remix restores (`loadGenerationRecipeReferenceCopies`): not read twice.
      recipe: { id: 'bundle-1', ownerUserId: 'creator-1', published: true, viewerHasPurchased: true },
    });
    expect(stranger).toEqual({ allowed: false, reason: 'unlock_required' });
  });

  // Recipe audit H1 (2026-10-27): a recipe whose stored remix switch is off
  // used to leave Remix public, and remix-source handed anyone the creation's
  // prompt and settings, the very thing the recipe sold. A creation post's
  // published recipe now includes its Remix, whatever the switch says.
  // Remix plan, phase 2 (owner, 2026-11-05): the post's own "Allow remixes" off stops new remixes
  // of that post, for a buyer too; its recipe can still be claimed or bought.
  describe('a post whose creator turned "Allow remixes" off', () => {
    const CLOSED_POST = { ...EXPOSED_POST, remixes_allowed: false };

    it('closes Remix to someone who never unlocked its recipe, and to one who did', async () => {
      const { client } = createClient({
        tables: {
          posts: [CLOSED_POST],
          post_resource_bundles: [REMIX_RECIPE],
          post_resource_bundle_purchases: [{ id: 'purchase-1', bundle_id: 'bundle-1', buyer_user_id: 'buyer-1' }],
        },
      });

      for (const viewerUserId of ['viewer-1', 'buyer-1']) {
        const decision = await resolveRemixAccess({
          adminSupabase: client,
          viewerUserId,
          generation: GENERATION,
          requestedPostId: 'post-1',
          dependencies: notBlocked(),
        });
        expect(decision, viewerUserId).toEqual({ allowed: false, reason: 'not_found' });
      }
    });

    it('closes a post that sells no recipe too, and leaves its creator their own', async () => {
      const { client } = createClient({ tables: { posts: [CLOSED_POST] } });

      const viewer = await resolveRemixAccess({
        adminSupabase: client,
        viewerUserId: 'viewer-1',
        generation: GENERATION,
        dependencies: notBlocked(),
      });
      const owner = await resolveRemixAccess({
        adminSupabase: client,
        viewerUserId: 'creator-1',
        generation: GENERATION,
        dependencies: notBlocked(),
      });

      expect(viewer).toEqual({ allowed: false, reason: 'not_found' });
      expect(owner).toMatchObject({ allowed: true, basis: 'owner' });
    });

    // The review of phase 2, finding 1: the switch sat in the gate the run start's imports ask too, so a
    // buyer's own runs lost the files they bought. A run's reuse of what they hold is no new remix.
    it('lets a buyer reuse what they hold, and still refuses them a new remix', async () => {
      const { client } = createClient({
        tables: {
          posts: [CLOSED_POST],
          post_resource_bundles: [REMIX_RECIPE],
          post_resource_bundle_purchases: [{ id: 'purchase-1', bundle_id: 'bundle-1', buyer_user_id: 'buyer-1' }],
        },
      });
      const ask = (purpose?: 'remix' | 'reuse') => resolveRemixAccess({
        adminSupabase: client,
        viewerUserId: 'buyer-1',
        generation: GENERATION,
        requestedPostId: 'post-1',
        ...(purpose ? { purpose } : {}),
        dependencies: notBlocked(),
      });

      await expect(ask('reuse')).resolves.toEqual({
        allowed: true,
        basis: 'unlocked',
        post: CLOSED_POST,
        includeSharedInputMedia: true,
        recipeEntitled: true,
        recipe: { id: 'bundle-1', ownerUserId: 'creator-1', published: true, viewerHasPurchased: true },
      });
      // A new remix, which every remix entry point asks for by default.
      await expect(ask()).resolves.toEqual({ allowed: false, reason: 'not_found' });
      await expect(ask('remix')).resolves.toEqual({ allowed: false, reason: 'not_found' });
    });

    it('asks a reuse everything else a remix is asked', async () => {
      const reuse = (posts: Row[], viewerUserId = 'buyer-1') => {
        const { client } = createClient({
          tables: {
            posts,
            post_resource_bundles: [REMIX_RECIPE],
            post_resource_bundle_purchases: [{ id: 'purchase-1', bundle_id: 'bundle-1', buyer_user_id: 'buyer-1' }],
          },
        });
        return resolveRemixAccess({ adminSupabase: client, viewerUserId, generation: GENERATION, purpose: 'reuse', dependencies: notBlocked() });
      };

      await expect(reuse([CLOSED_POST], 'viewer-1')).resolves.toEqual({ allowed: false, reason: 'unlock_required' });
      await expect(reuse([{ ...CLOSED_POST, archived_at: '2026-11-06T00:00:00.000Z' }])).resolves.toEqual({ allowed: false, reason: 'not_found' });
      await expect(reuse([{ ...CLOSED_POST, review_status: 'hidden' }])).resolves.toEqual({ allowed: false, reason: 'not_found' });
    });

    it('reads the switch with the post, and leaves a post that never set it open', async () => {
      const { client } = createClient({ tables: { posts: [{ ...EXPOSED_POST, remixes_allowed: true }] } });

      const decision = await resolveRemixAccess({
        adminSupabase: client,
        viewerUserId: 'viewer-1',
        generation: GENERATION,
        dependencies: notBlocked(),
      });

      expect(decision).toMatchObject({ allowed: true, basis: 'public' });
      // The post surface draws no Remix where the switch is off, whatever its recipe offers.
      const base = { generationId: 'gen-1', postFormat: 'media', category: 'image', sourceKind: 'magicbooklet' };
      expect(resolvePostRemixCapability({ ...base, remixesAllowed: false }).capability).toBe('none');
      expect(resolvePostRemixCapability({
        ...base,
        remixesAllowed: false,
        resourceBundle: { viewerCanAccess: true, allowRemix: true, items: [] },
      })).toEqual({ capability: 'none', target: null });
      expect(resolvePostRemixCapability({ ...base, remixesAllowed: null }).capability)
        .toBe(resolvePostRemixCapability(base).capability);
      expect(resolvePostRemixCapability(base).capability).not.toBe('none');
    });
  });

  describe('a published recipe whose stored remix switch is off', () => {
    const SWITCH_OFF_RECIPE = { ...REMIX_RECIPE, allow_remix: false };

    it.each([
      ['paid'],
      ['free'],
    ])('asks someone who has not unlocked a %s recipe to unlock it', async (accessMode) => {
      const { client } = createClient({
        tables: { post_resource_bundles: [{ ...SWITCH_OFF_RECIPE, access_mode: accessMode }] },
      });

      const decision = await resolveRemixAccess({
        adminSupabase: client,
        viewerUserId: 'viewer-1',
        generation: GENERATION,
        dependencies: notBlocked(),
      });

      expect(decision).toEqual({ allowed: false, reason: 'unlock_required' });
    });

    // Who may remix is normalised; the creation's inputs still go only where
    // the creator's stored switch offered them (`recipeEntitled`).
    it('opens to the viewer who unlocked it, without the creation’s inputs, and to the owner', async () => {
      const { client } = createClient({
        tables: {
          post_resource_bundles: [SWITCH_OFF_RECIPE],
          post_resource_bundle_purchases: [{ id: 'purchase-1', bundle_id: 'bundle-1', buyer_user_id: 'buyer-1' }],
        },
      });

      const buyer = await resolveRemixAccess({
        adminSupabase: client,
        viewerUserId: 'buyer-1',
        generation: { ...GENERATION, share_input_media_for_remix: false },
        dependencies: notBlocked(),
      });
      const owner = await resolveRemixAccess({
        adminSupabase: client,
        viewerUserId: 'creator-1',
        generation: GENERATION,
        dependencies: notBlocked(),
      });

      expect(buyer).toEqual({
        allowed: true,
        basis: 'unlocked',
        post: EXPOSED_POST,
        includeSharedInputMedia: false,
        recipeEntitled: false,
        recipe: { id: 'bundle-1', ownerUserId: 'creator-1', published: true, viewerHasPurchased: true },
      });
      expect(owner).toMatchObject({ allowed: true, basis: 'owner' });
    });
  });

  it.each([
    ['a free recipe not published yet', { ...REMIX_RECIPE, access_mode: 'free', status: 'draft' }],
    ['a recipe removed after people had it', { ...REMIX_RECIPE, allow_remix: false, status: 'draft', retired_at: '2026-10-28T00:00:00.000Z' }],
  ])('keeps remixing public for %s', async (_label, bundle) => {
    const { client } = createClient({ tables: { post_resource_bundles: [bundle] } });

    const decision = await resolveRemixAccess({
      adminSupabase: client,
      viewerUserId: 'viewer-1',
      generation: GENERATION,
      dependencies: notBlocked(),
    });

    expect(decision).toMatchObject({ allowed: true, basis: 'public', recipeEntitled: false });
  });

  // Plan review, 2026-11-05: a paid recipe still a draft on a public post (short of the listing
  // rules) gated nothing, so Remix handed anyone the prompt it was meant to sell.
  it('closes Remix while a paid recipe on the post is not live yet', async () => {
    const { client } = createClient({ tables: { post_resource_bundles: [{ ...REMIX_RECIPE, status: 'draft' }] } });

    const decision = await resolveRemixAccess({
      adminSupabase: client,
      viewerUserId: 'viewer-1',
      generation: GENERATION,
      dependencies: notBlocked(),
    });

    expect(decision).toEqual({ allowed: false, reason: 'not_found' });
  });

  // A version of someone's paid recipe is remixed only through a paid recipe live on its post
  // (owner, 2026-11-05: paid stays paid), never as an open post.
  it.each([
    ['no recipe', []],
    ['a free recipe', [{ ...REMIX_RECIPE, access_mode: 'free' }]],
    ['a paid recipe it took down', [{ ...REMIX_RECIPE, status: 'draft', retired_at: '2026-10-28T00:00:00.000Z' }]],
  ])('closes Remix on a version of a paid recipe whose post has %s', async (_label, bundles) => {
    const { client } = createClient({ tables: { post_resource_bundles: bundles } });

    const decision = await resolveRemixAccess({
      adminSupabase: client,
      viewerUserId: 'viewer-1',
      generation: { ...GENERATION, remix_recipe_mode: 'paid' },
      dependencies: notBlocked(),
    });

    expect(decision).toEqual({ allowed: false, reason: 'not_found' });
  });

  it('sends a version of a paid recipe to the unlock of the paid recipe live on its post', async () => {
    const { client } = createClient({ tables: { post_resource_bundles: [REMIX_RECIPE] } });

    const decision = await resolveRemixAccess({
      adminSupabase: client,
      viewerUserId: 'viewer-1',
      generation: { ...GENERATION, remix_recipe_mode: 'paid' },
      dependencies: notBlocked(),
    });

    expect(decision).toEqual({ allowed: false, reason: 'unlock_required' });
  });

  // A retired recipe gates no Remix, and its buyers keep it: the gate names it, unasked about the
  // viewer's purchase, for the copies a remix restores to read on from (2026-11-03 review).
  it('names a retired recipe on the post without asking whether the viewer bought it', async () => {
    const { client, from } = createClient({
      tables: {
        post_resource_bundles: [{ ...REMIX_RECIPE, status: 'retired' }],
        post_resource_bundle_purchases: [{ id: 'purchase-1', bundle_id: 'bundle-1', buyer_user_id: 'viewer-1' }],
      },
    });

    const decision = await resolveRemixAccess({
      adminSupabase: client,
      viewerUserId: 'viewer-1',
      generation: GENERATION,
      dependencies: notBlocked(),
    });

    expect(decision).toMatchObject({
      allowed: true,
      basis: 'public',
      recipeEntitled: false,
      recipe: { id: 'bundle-1', ownerUserId: 'creator-1', published: false, viewerHasPurchased: null },
    });
    expect(from.mock.calls.map(([table]) => table)).not.toContain('post_resource_bundle_purchases');
  });

  // A template's recipe and model are its author's (Studio shows the result's
  // model as `template-workflow`), and a remix restored the model to anyone.
  describe('a template result', () => {
    it.each([
      ['its run', { template_run_id: 'run-1', template_run_step_id: null }],
      ['its step', { template_run_id: null, template_run_step_id: 'step-1' }],
    ])('is restored for nobody when the creation records %s: its owner is told why, before any read', async (_label, link) => {
      const { client, from } = createClient();

      const decision = await resolveRemixAccess({
        adminSupabase: client,
        viewerUserId: 'creator-1',
        generation: { ...GENERATION, ...link },
        dependencies: notBlocked(),
      });

      expect(decision).toEqual({ allowed: false, reason: 'template_result' });
      expect(from).not.toHaveBeenCalled();
    });

    it('answers anyone else as for a private source, though its post is public, without reading the post', async () => {
      const { client, from } = createClient();

      const decision = await resolveRemixAccess({
        adminSupabase: client,
        viewerUserId: 'viewer-1',
        generation: { ...GENERATION, template_run_id: 'run-1', template_run_step_id: 'step-1' },
        dependencies: notBlocked(),
      });

      expect(decision).toEqual({ allowed: false, reason: 'not_found' });
      expect(from).not.toHaveBeenCalledWith('posts');
    });

    it('says the same as the post surface, which offers no Remix on its post, recipe or none', () => {
      const templatePost = {
        generationId: 'gen-1',
        postFormat: 'media',
        category: 'image',
        sourceKind: 'magicbooklet',
        templateResult: true,
      };

      expect(resolvePostRemixCapability({ ...templatePost, resourceBundle: null }))
        .toEqual({ capability: 'none', target: null });
      expect(resolvePostRemixCapability({
        ...templatePost,
        resourceBundle: { viewerCanAccess: false, allowRemix: true, items: [] },
      })).toEqual({ capability: 'none', target: null });
    });
  });

  // A film cut in Edit and saved to Studio has no prompt and no settings (edited-film.ts).
  it('gives nobody a remix of a film cut in Edit, and says nothing of a private one', async () => {
    const { client, from } = createClient();
    const asked = (viewerUserId: string, isPublic: boolean, purpose: 'remix' | 'reuse' = 'remix') => resolveRemixAccess({
      adminSupabase: client, viewerUserId, purpose, dependencies: notBlocked(),
      generation: { ...GENERATION, is_public: isPublic, model: EDITED_FILM_MODEL },
    });
    for (const answer of [await asked('creator-1', true), await asked('creator-1', false), await asked('viewer-1', true), await asked('viewer-1', true, 'reuse')]) {
      expect(answer).toEqual({ allowed: false, reason: 'edited_film' });
    }
    expect(await asked('viewer-1', false)).toEqual({ allowed: false, reason: 'not_found' });
    // Its creator's own run takes the file of a film they posted.
    for (const isPublic of [true, false]) expect(await asked('creator-1', isPublic, 'reuse')).toMatchObject({ allowed: true, basis: 'owner' });
    expect(from).not.toHaveBeenCalledWith('posts');
  });

  // A one-tap template's run keeps no prompt (generation-preset-scope.ts): the template is its remix.
  describe('a one-tap template result', () => {
    it.each([
      ['its owner', 'creator-1', true],
      ['anyone, on its public creation', 'viewer-1', true],
      ['its owner, on a private one', 'creator-1', false],
    ])('tells %s to use the template again, without reading its post', async (_label, viewerUserId, isPublic) => {
      const { client, from } = createClient();

      const decision = await resolveRemixAccess({
        adminSupabase: client,
        viewerUserId,
        generation: { ...GENERATION, is_public: isPublic, preset_version_id: 'preset-version-1' },
        dependencies: notBlocked(),
      });

      expect(decision).toEqual({ allowed: false, reason: 'template_result' });
      expect(from).not.toHaveBeenCalledWith('posts');
    });

    it('answers anyone else as for a private source when the creation is private', async () => {
      const { client } = createClient();

      const decision = await resolveRemixAccess({
        adminSupabase: client,
        viewerUserId: 'viewer-1',
        generation: { ...GENERATION, is_public: false, preset_version_id: 'preset-version-1' },
        dependencies: notBlocked(),
      });

      expect(decision).toEqual({ allowed: false, reason: 'not_found' });
    });

    it('refuses a run\'s reuse of its files the same way', async () => {
      const { client } = createClient();

      const decision = await resolveRemixAccess({
        adminSupabase: client,
        viewerUserId: 'viewer-1',
        generation: { ...GENERATION, preset_version_id: 'preset-version-1' },
        purpose: 'reuse',
        dependencies: notBlocked(),
      });

      expect(decision).toEqual({ allowed: false, reason: 'template_result' });
    });
  });

  it.each([
    ['posts'],
    ['post_resource_bundles'],
    ['post_resource_bundle_purchases'],
  ])('fails closed when %s cannot be read', async (table) => {
    const failure = { code: '57014', message: `${table} read timed out` };
    const { client } = createClient({
      tables: { post_resource_bundles: [REMIX_RECIPE] },
      errors: { [table]: failure },
    });

    await expect(resolveRemixAccess({
      adminSupabase: client,
      viewerUserId: 'viewer-1',
      generation: GENERATION,
      dependencies: notBlocked(),
    })).rejects.toBe(failure);
  });
});

/**
 * "Anyone with the link" (owner, 2026-12-02). A link-only post's creation is
 * never public (`generations.is_public` stays false, so no public list shows
 * it), and the gate reads the post instead. The link is what lets someone in,
 * so the entry points that hand the recipe over answer only to the post's id.
 */
describe('resolveRemixAccess for a link-only post', () => {
  const LINK_ONLY_GENERATION: RemixAccessGeneration = { ...GENERATION, is_public: false };
  const LINK_ONLY_POST = { ...EXPOSED_POST, visibility: 'unlisted' };

  function ask(overrides: Partial<Parameters<typeof resolveRemixAccess>[0]> = {}, tables: Parameters<typeof createClient>[0] = {}) {
    const { client, from } = createClient({ ...tables, tables: { posts: [LINK_ONLY_POST], ...tables.tables } });
    return {
      from,
      decision: resolveRemixAccess({
        adminSupabase: client,
        viewerUserId: 'viewer-1',
        generation: LINK_ONLY_GENERATION,
        dependencies: notBlocked(),
        ...overrides,
      }),
    };
  }

  it('opens it to someone who names the post, with the inputs its creator shares', async () => {
    await expect(ask({ requestedPostId: 'post-1' }).decision).resolves.toEqual({
      allowed: true,
      basis: 'public',
      post: LINK_ONLY_POST,
      includeSharedInputMedia: true,
      recipeEntitled: false,
      recipe: null,
    });
  });

  it('refuses the creation id alone, without reading the post', async () => {
    const { decision, from } = ask();

    await expect(decision).resolves.toEqual({ allowed: false, reason: 'not_found' });
    expect(from).not.toHaveBeenCalledWith('posts');
  });

  it('refuses another post id', async () => {
    await expect(ask({ requestedPostId: 'post-2' }).decision).resolves.toEqual({ allowed: false, reason: 'not_found' });
  });

  // A run start names the post it came from (`sourcePostId`, 2026-12-03): the link is the key at
  // the start and at its imports too, so a creation id kept from a link since ended opens nothing.
  it('answers a run that names the post it started from', async () => {
    await expect(ask({ sourcePostId: 'post-1' }).decision).resolves.toMatchObject({ allowed: true, basis: 'public' });
    await expect(ask({ sourcePostId: 'post-1', purpose: 'reuse' }).decision).resolves.toMatchObject({ allowed: true });
  });

  it('refuses a run that names another post, or the post the creation was shared by before', async () => {
    await expect(ask({ sourcePostId: 'post-0' }).decision).resolves.toEqual({ allowed: false, reason: 'not_found' });
    await expect(ask({ sourcePostId: 'post-0', purpose: 'reuse' }).decision).resolves.toEqual({ allowed: false, reason: 'not_found' });
  });

  it('refuses a run that names no post, without reading the post', async () => {
    const { decision, from } = ask({ purpose: 'reuse' });

    await expect(decision).resolves.toEqual({ allowed: false, reason: 'not_found' });
    expect(from).not.toHaveBeenCalledWith('posts');
  });

  // A start's post id is the key to a link-only post and says nothing of a public one: a run from
  // one post may carry a file a remix of another public post handed its maker.
  it('leaves a public post open whatever post the run names', async () => {
    const { client } = createClient();

    await expect(resolveRemixAccess({
      adminSupabase: client,
      viewerUserId: 'viewer-1',
      generation: GENERATION,
      sourcePostId: 'post-0',
      dependencies: notBlocked(),
    })).resolves.toMatchObject({ allowed: true, basis: 'public' });
  });

  // The files of a recipe someone holds are theirs by the purchase, which its reader asks next
  // (`generation-reference-copy-import.ts`): a post moved to link-only keeps what its holders got.
  it('answers the reader of a recipe purchase by the creation', async () => {
    await expect(ask({ linkOnlyAccess: 'purchase', purpose: 'reuse' }).decision).resolves.toMatchObject({ allowed: true });
  });

  it.each([
    ['made private', { visibility: 'private' }],
    ['archived', { archived_at: '2026-12-02T10:00:00.000Z' }],
    ['hidden by moderation', { review_status: 'hidden' }],
    ['posted by someone who did not make the creation', { user_id: 'someone-else' }],
  ])('refuses one %s', async (_label, change) => {
    const tables = { tables: { posts: [{ ...LINK_ONLY_POST, ...change }] } };

    await expect(ask({ requestedPostId: 'post-1' }, tables).decision).resolves.toEqual({ allowed: false, reason: 'not_found' });
    await expect(ask({ sourcePostId: 'post-1' }, tables).decision).resolves.toEqual({ allowed: false, reason: 'not_found' });
  });

  // A public mature post's creation is never public, so the public branch refuses it; the
  // link-only branch has no such flag and must read the post's own mark (review, 2026-12-03).
  it('refuses a mature one, which would hand the result over past the reveal', async () => {
    const tables = { tables: { posts: [{ ...LINK_ONLY_POST, is_nsfw: true }] } };

    await expect(ask({ requestedPostId: 'post-1' }, tables).decision).resolves.toEqual({ allowed: false, reason: 'not_found' });
    await expect(ask({ sourcePostId: 'post-1' }, tables).decision).resolves.toEqual({ allowed: false, reason: 'not_found' });
  });

  // Archiving or removing a creation takes it out of public, which closes a public post's
  // remix. Nothing touches the post, so a link-only one must ask the creation itself.
  it.each([
    ['its creator archived', { archived_at: '2026-12-03T10:00:00.000Z' }],
    ['an operator removed', { moderation_removed_at: '2026-12-03T10:00:00.000Z' }],
  ])('refuses one whose creation %s', async (_label, change) => {
    const tables = { tables: { generations: [{ id: 'gen-1', archived_at: null, moderation_removed_at: null, ...change }] } };

    await expect(ask({ requestedPostId: 'post-1' }, tables).decision).resolves.toEqual({ allowed: false, reason: 'not_found' });
    await expect(ask({ sourcePostId: 'post-1' }, tables).decision).resolves.toEqual({ allowed: false, reason: 'not_found' });
    await expect(ask({ sourcePostId: 'post-1', purpose: 'reuse' }, tables).decision).resolves.toEqual({ allowed: false, reason: 'not_found' });
  });

  it('refuses one whose creation is gone', async () => {
    await expect(ask({ requestedPostId: 'post-1' }, { tables: { generations: [] } }).decision)
      .resolves.toEqual({ allowed: false, reason: 'not_found' });
  });

  it('throws when the creation cannot be read, so the route answers an error and not a yes', async () => {
    await expect(ask({ requestedPostId: 'post-1' }, { errors: { generations: { message: 'boom' } } }).decision)
      .rejects.toEqual({ message: 'boom' });
  });

  it('does not read the creation for a public post', async () => {
    const { client, from } = createClient();

    await resolveRemixAccess({ adminSupabase: client, viewerUserId: 'viewer-1', generation: GENERATION, dependencies: notBlocked() });

    expect(from).not.toHaveBeenCalledWith('generations');
  });

  it('refuses when there is a block between the two', async () => {
    const decision = await ask({
      requestedPostId: 'post-1',
      dependencies: { isUserRelationshipBlocked: vi.fn(async () => true) },
    }).decision;

    expect(decision).toEqual({ allowed: false, reason: 'not_found' });
  });

  it('refuses when its creator turned remixes off', async () => {
    const tables = { tables: { posts: [{ ...LINK_ONLY_POST, remixes_allowed: false }] } };

    await expect(ask({ requestedPostId: 'post-1' }, tables).decision).resolves.toEqual({ allowed: false, reason: 'not_found' });
  });

  it('refuses one that carries a paid recipe, which is a draft off a public post', async () => {
    const tables = { tables: { post_resource_bundles: [{ ...REMIX_RECIPE, status: 'draft' }] } };

    await expect(ask({ requestedPostId: 'post-1' }, tables).decision).resolves.toEqual({ allowed: false, reason: 'not_found' });
  });

  it('refuses a version of a paid recipe', async () => {
    const decision = await ask({
      requestedPostId: 'post-1',
      generation: { ...LINK_ONLY_GENERATION, remix_recipe_mode: 'paid' },
    }).decision;

    expect(decision).toEqual({ allowed: false, reason: 'not_found' });
  });

  it('keeps a template result closed', async () => {
    const decision = await ask({
      requestedPostId: 'post-1',
      generation: { ...LINK_ONLY_GENERATION, template_run_id: 'run-1', template_run_step_id: 'step-1' },
    }).decision;

    expect(decision).toEqual({ allowed: false, reason: 'not_found' });
  });

  it('still refuses a public post whose creation is not public', async () => {
    // The flag is a copy of the post's state and may lag: a public post needs both.
    const tables = { tables: { posts: [EXPOSED_POST] } };

    await expect(ask({ requestedPostId: 'post-1' }, tables).decision).resolves.toEqual({ allowed: false, reason: 'not_found' });
  });
});

/** What the post page and the app's read of one link-only post ask, so neither offers a Remix the gate refuses. */
describe('isLinkOnlyPostRemixClosed', () => {
  const ask = (input: Partial<Parameters<typeof isLinkOnlyPostRemixClosed>[1]> = {}, options: Parameters<typeof createClient>[0] = {}) =>
    isLinkOnlyPostRemixClosed(createClient(options).client, { postId: 'post-1', generationId: 'gen-1', isNsfw: false, ...input });

  it('is open for an ordinary creation', async () => {
    await expect(ask()).resolves.toBe(false);
  });

  it('is open for a post with no creation, which has no Remix to close', async () => {
    await expect(ask({ generationId: null })).resolves.toBe(false);
  });

  it('is closed for a mature post, without a read', async () => {
    const { client, from } = createClient();

    await expect(isLinkOnlyPostRemixClosed(client, { postId: 'post-1', generationId: 'gen-1', isNsfw: true })).resolves.toBe(true);
    expect(from).not.toHaveBeenCalled();
  });

  it.each([
    ['archived by its creator', { archived_at: '2026-12-03T10:00:00.000Z' }],
    ['removed by an operator', { moderation_removed_at: '2026-12-03T10:00:00.000Z' }],
    ['a version of a paid recipe', { remix_recipe_mode: 'paid' }],
  ])('is closed for a creation %s', async (_label, change) => {
    const generations = [{ id: 'gen-1', archived_at: null, moderation_removed_at: null, remix_recipe_mode: null, ...change }];

    await expect(ask({}, { tables: { generations } })).resolves.toBe(true);
  });

  it('is closed under a paid recipe still a draft', async () => {
    await expect(ask({}, { tables: { post_resource_bundles: [{ ...REMIX_RECIPE, status: 'draft' }] } })).resolves.toBe(true);
  });

  it('is closed when the creation is gone or cannot be read', async () => {
    await expect(ask({}, { tables: { generations: [] } })).resolves.toBe(true);
    await expect(ask({}, { errors: { generations: { message: 'boom' } } })).resolves.toBe(true);
  });
});

/** The gate's paid rule, which the post page and the app's read of one post ask as well. */
describe('paidTermsCloseRemix', () => {
  const recipe = (access_mode: string, status: string, retired_at: string | null = null) => ({ access_mode, status, retired_at });

  it.each([
    ['no recipe, an ordinary creation', null, null, false],
    ['a free recipe still a draft', recipe('free', 'draft'), null, false],
    ['a paid recipe still a draft', recipe('paid', 'draft'), null, true],
    ['a paid recipe that is live', recipe('paid', 'published'), null, false],
    ['a paid recipe its creator took down', recipe('paid', 'retired', '2026-11-30T00:00:00.000Z'), null, false],
    ['a version of a paid recipe with no recipe', null, 'paid', true],
    ['a version of a paid recipe under a free one', recipe('free', 'published'), 'paid', true],
    ['a version of a paid recipe under a live paid one', recipe('paid', 'published'), 'paid', false],
    ['a version of a free recipe', null, 'free', false],
  ])('%s', (_label, postBundle, remixRecipeMode, closed) => {
    expect(paidTermsCloseRemix(postBundle, remixRecipeMode)).toBe(closed);
  });
});
