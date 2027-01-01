import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import { createStoredRows } from '@/__tests__/fixtures/stored-rows';
import { creationRemovalHideKey } from '@/lib/creation-removal-post-hides';
import { resolveRemixAccess, type RemixAccessGeneration } from '@/lib/remix-access';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/backend-logger', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/backend-logger')>(),
  logBackendError: vi.fn(),
}));

/**
 * The remix gate for one creation of a multi-creation post (owner, 2026-12-22): the creation need
 * not be public itself, and may be on a post of its own as well, so the post the caller names is
 * the one asked.
 */

type Row = Record<string, unknown>;

const CREATOR = '11111111-1111-4111-8111-111111111111';
const VIEWER = '22222222-2222-4222-8222-222222222222';
const CREATION = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const GROUP_POST = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OWN_POST = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const OTHER_POST = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

/** A creation that was never posted on its own: not public. */
const GENERATION: RemixAccessGeneration = {
  id: CREATION,
  user_id: CREATOR,
  is_public: false,
  share_input_media_for_remix: true,
  template_run_id: null,
  template_run_step_id: null,
  preset_version_id: null,
  model: 'nano-banana-2',
  remix_recipe_mode: null,
};

function post(id: string, overrides: Row = {}): Row {
  return {
    id,
    user_id: CREATOR,
    generation_id: null,
    category: 'image',
    post_format: 'media',
    source_kind: 'magicbooklet',
    visibility: 'public',
    archived_at: null,
    review_status: 'visible',
    remixes_allowed: true,
    is_nsfw: false,
    ...overrides,
  };
}

const FREE_RECIPE = {
  id: 'recipe-1',
  post_id: GROUP_POST,
  owner_user_id: CREATOR,
  status: 'published',
  allow_remix: true,
  access_mode: 'free',
  retired_at: null,
};

function ask(
  {
    posts = [post(GROUP_POST)],
    postMedia = [{ id: 'media-row-1', post_id: GROUP_POST, generation_id: CREATION }],
    creation = { archived_at: null, moderation_removed_at: null, remix_recipe_mode: null },
    recipes = [] as Row[],
    purchases = [] as Row[],
    generation = GENERATION,
    blocked = false,
    moderationActions = [] as Row[],
  }: {
    posts?: Row[];
    postMedia?: Row[];
    creation?: Row;
    recipes?: Row[];
    purchases?: Row[];
    generation?: RemixAccessGeneration;
    blocked?: boolean;
    /** Moderation's audit rows for the posts: why a hidden one is down. */
    moderationActions?: Row[];
  } = {},
  named: { requestedPostId?: string | null; sourcePostId?: string | null; purpose?: 'remix' | 'reuse' } = { requestedPostId: GROUP_POST },
) {
  const stored = createStoredRows({
    posts,
    post_media: postMedia,
    generations: [{ id: CREATION, ...creation }],
    post_resource_bundles: recipes,
    post_resource_bundle_purchases: purchases,
    profiles: [],
    admin_post_moderation_actions: moderationActions,
    post_reports: [],
  });
  return resolveRemixAccess({
    adminSupabase: stored.client as unknown as SupabaseClient,
    viewerUserId: VIEWER,
    generation,
    ...named,
    dependencies: {
      isOwnOrLinkedAccountId: async (_client, viewerId, ownerId) => viewerId === ownerId,
      isUserRelationshipBlocked: async () => blocked,
    },
  });
}

const NOT_FOUND = { allowed: false, reason: 'not_found' };

describe('resolveRemixAccess for a creation of a multi-creation post', () => {
  it('opens it to a caller who names the post, though the creation itself is not public', async () => {
    const decision = await ask();
    expect(decision).toMatchObject({
      allowed: true,
      basis: 'public',
      post: { id: GROUP_POST },
      includeSharedInputMedia: true,
      recipeEntitled: false,
      recipe: null,
    });
  });

  it('opens it to a run start that names the post', async () => {
    expect(await ask({}, { sourcePostId: GROUP_POST })).toMatchObject({ allowed: true, post: { id: GROUP_POST } });
  });

  it('answers not found to a caller who names no post', async () => {
    expect(await ask({}, {})).toEqual(NOT_FOUND);
  });

  it('answers not found to a caller who names a post that does not hold it', async () => {
    expect(await ask({ posts: [post(GROUP_POST), post(OTHER_POST)] }, { requestedPostId: OTHER_POST })).toEqual(NOT_FOUND);
  });

  it('asks the named post, where the creation is on a post of its own as well', async () => {
    const posts = [post(GROUP_POST), post(OWN_POST, { generation_id: CREATION })];
    const generation = { ...GENERATION, is_public: true };
    expect(await ask({ posts, generation }, { requestedPostId: GROUP_POST })).toMatchObject({ allowed: true, post: { id: GROUP_POST } });
    expect(await ask({ posts, generation }, { requestedPostId: OWN_POST })).toMatchObject({ allowed: true, post: { id: OWN_POST } });
    // No post named: its own post answers, as before.
    expect(await ask({ posts, generation }, {})).toMatchObject({ allowed: true, post: { id: OWN_POST } });
  });

  it('opens a post shared by link, which has to be named anyway', async () => {
    expect(await ask({ posts: [post(GROUP_POST, { visibility: 'unlisted' })] })).toMatchObject({ allowed: true });
  });

  it.each([
    ['private', { visibility: 'private' }],
    ['archived', { archived_at: '2026-12-22T00:00:00Z' }],
    ['held by review', { review_status: 'hidden' }],
    ['mature', { is_nsfw: true }],
    ['someone else’s', { user_id: VIEWER.replace('2', '9') }],
  ])('answers not found for a post that is %s', async (_name, overrides) => {
    expect(await ask({ posts: [post(GROUP_POST, overrides)] })).toEqual(NOT_FOUND);
  });

  it.each([
    ['archived by its creator', { archived_at: '2026-12-22T00:00:00Z', moderation_removed_at: null, remix_recipe_mode: null }],
    ['removed by an operator', { archived_at: null, moderation_removed_at: '2026-12-22T00:00:00Z', remix_recipe_mode: null }],
  ])('answers not found for a creation %s', async (_name, creation) => {
    expect(await ask({ creation })).toEqual(NOT_FOUND);
  });

  it('answers not found across a block, and still lets a reuse through', async () => {
    expect(await ask({ blocked: true })).toEqual(NOT_FOUND);
    expect(await ask({ blocked: true }, { sourcePostId: GROUP_POST, purpose: 'reuse' })).toMatchObject({ allowed: true });
  });

  it('asks for the post’s recipe to be unlocked first, and opens once it is', async () => {
    expect(await ask({ recipes: [FREE_RECIPE] })).toEqual({ allowed: false, reason: 'unlock_required' });
    const unlocked = await ask({
      recipes: [FREE_RECIPE],
      purchases: [{ id: 'purchase-1', bundle_id: FREE_RECIPE.id, buyer_user_id: VIEWER }],
    });
    // Max review of PR 1156, finding 2: the post's recipe holds prompts and none of a creation's
    // input files, so claiming it entitles nobody to them. "Entitled" told the remix source to
    // skip the empty slots while the recipe had no inputs to give: the remix got neither.
    expect(unlocked).toMatchObject({
      allowed: true,
      basis: 'unlocked',
      recipeEntitled: false,
      recipe: { id: FREE_RECIPE.id, published: true, viewerHasPurchased: true },
    });
  });

  // Finding 5: paid stays paid at the gate too, whatever order the two posts were made in.
  it('never opens a creation whose own post sells its recipe through the free post of several', async () => {
    const posts = [post(GROUP_POST), post(OWN_POST, { generation_id: CREATION })];
    const sold = { id: 'recipe-own', post_id: OWN_POST, owner_user_id: CREATOR, allow_remix: true, access_mode: 'paid', retired_at: null };
    expect(await ask({ posts, recipes: [{ ...sold, status: 'published' }] })).toEqual(NOT_FOUND);
    // A paid recipe waiting as a draft is on sale the moment its post is shown again.
    expect(await ask({ posts, recipes: [{ ...sold, status: 'draft' }] })).toEqual(NOT_FOUND);
    // One its creator took down sells nothing.
    expect(await ask({ posts, recipes: [{ ...sold, status: 'retired', retired_at: '2026-12-01T00:00:00Z' }] }))
      .toMatchObject({ allowed: true, post: { id: GROUP_POST } });
  });

  // Finding 6: moderation hid a post that shows this creation; the creation's own flag is clean.
  it('never opens a creation whose own post moderation took down', async () => {
    const posts = [post(GROUP_POST), post(OWN_POST, { generation_id: CREATION, review_status: 'hidden' })];
    expect(await ask({ posts })).toEqual(NOT_FOUND);
  });

  // Third review, finding 6: another post of several that holds this creation was hidden because
  // an operator removed a different creation it holds. That hide is no ruling on this one.
  it('still opens a creation that is also in a post hidden for another creation’s removal', async () => {
    const OTHER_GROUP_POST = 'dddddddd-dddd-4ddd-8ddd-dddddddddd09';
    const REMOVED_CREATION = 'cccccccc-cccc-4ccc-8ccc-cccccccccc09';
    const posts = [post(GROUP_POST), post(OTHER_GROUP_POST, { review_status: 'hidden' })];
    const postMedia = [
      { id: 'row-a', post_id: GROUP_POST, generation_id: CREATION, sort_order: 0 },
      { id: 'row-b', post_id: OTHER_GROUP_POST, generation_id: CREATION, sort_order: 0 },
      { id: 'row-c', post_id: OTHER_GROUP_POST, generation_id: REMOVED_CREATION, sort_order: 1 },
    ];
    const hide = (key: string) => [{ id: 'a1', post_id: OTHER_GROUP_POST, action: 'hide', idempotency_key: key, created_at: '2026-12-23T01:00:05Z' }];
    const forRemoval = creationRemovalHideKey({ generationId: REMOVED_CREATION, removedAt: '2026-12-23T01:00:00Z', postId: OTHER_GROUP_POST, reviewedAt: null });
    expect(await ask({ posts, postMedia, moderationActions: hide(forRemoval) })).toMatchObject({ allowed: true, post: { id: GROUP_POST } });
    // The same post hidden by hand is a ruling on every creation it holds.
    expect(await ask({ posts, postMedia, moderationActions: hide('by-hand') })).toEqual(NOT_FOUND);
  });

  it('closes new remixes where the post’s creator turned them off, and leaves a reuse open', async () => {
    const posts = [post(GROUP_POST, { remixes_allowed: false })];
    expect(await ask({ posts })).toEqual(NOT_FOUND);
    expect(await ask({ posts }, { sourcePostId: GROUP_POST, purpose: 'reuse' })).toMatchObject({ allowed: true });
  });

  it('never opens a version of a paid recipe through a free post: paid stays paid', async () => {
    const generation = { ...GENERATION, remix_recipe_mode: 'paid' };
    expect(await ask({ generation, recipes: [FREE_RECIPE] })).toEqual(NOT_FOUND);
    expect(await ask({ generation })).toEqual(NOT_FOUND);
  });

  it('reads nothing of post media for a caller who names no post', async () => {
    const stored = createStoredRows({ posts: [], post_media: [], generations: [], post_resource_bundles: [], post_resource_bundle_purchases: [], profiles: [] });
    await resolveRemixAccess({
      adminSupabase: stored.client as unknown as SupabaseClient,
      viewerUserId: VIEWER,
      generation: GENERATION,
      dependencies: { isOwnOrLinkedAccountId: async () => false, isUserRelationshipBlocked: async () => false },
    });
    expect(stored.reads.map(({ table }) => table)).toEqual([]);
  });
});
