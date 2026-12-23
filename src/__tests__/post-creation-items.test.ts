import { readFileSync } from 'node:fs';

import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import { createStoredRows, databaseError } from '@/__tests__/fixtures/stored-rows';
import { creationRemovalHideKey } from '@/lib/creation-removal-post-hides';
import {
  anyMarkedMature,
  loadCreationStandingElsewhere,
  loadPostCreationAnchors,
  loadPostCreationPrompts,
  loadPostsHoldingCreations,
  mayHoldCreationItems,
  refuseOwnPostOverPostsOfSeveral,
  refuseShowingPostOfSeveral,
} from '@/lib/post-creation-items';
import {
  CREATION_FREE_ELSEWHERE_CODE,
  CREATION_TAKEN_DOWN_ELSEWHERE_CODE,
} from '../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';

vi.mock('@/lib/backend-logger', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/backend-logger')>(),
  logBackendWarning: vi.fn(),
  logBackendError: vi.fn(),
}));

/**
 * The creation a reader names for a post of several (owner, 2026-12-22). Such a post links none
 * itself, and every reader that asked only `posts.generation_id` took it for a post with nothing
 * to remix: the feed card, the recipe and the post page offered a viewer no Remix.
 */

const GROUP_POST = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const UPLOADED_POST = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const OWN_POST = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const FIRST = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SECOND = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const THIRD = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

/** A creation as the anchor read asks of it: whether it still lends itself to a remix. */
function creation(id: string, overrides: Record<string, unknown> = {}) {
  return { id, archived_at: null, moderation_removed_at: null, ...overrides };
}

describe('mayHoldCreationItems', () => {
  it('is a post made here that links no creation and is no text post', () => {
    expect(mayHoldCreationItems({ generation_id: null, post_format: 'media', category: 'video', source_kind: 'magicbooklet' })).toBe(true);
    // A reader that does not hold the post's source asks anyway.
    expect(mayHoldCreationItems({ generation_id: null, post_format: 'media', category: 'image' })).toBe(true);
  });

  it('is never a creation’s own post, an upload or a text post', () => {
    expect(mayHoldCreationItems({ generation_id: FIRST, post_format: 'media', source_kind: 'magicbooklet' })).toBe(false);
    expect(mayHoldCreationItems({ generation_id: null, post_format: 'media', source_kind: 'external' })).toBe(false);
    expect(mayHoldCreationItems({ generation_id: null, post_format: 'media', source_kind: 'manual' })).toBe(false);
    expect(mayHoldCreationItems({ generation_id: null, post_format: 'text', source_kind: 'magicbooklet' })).toBe(false);
    expect(mayHoldCreationItems({ generation_id: null, post_format: 'media', category: 'text' })).toBe(false);
  });
});

describe('loadPostCreationAnchors', () => {
  const posts = [
    { id: GROUP_POST, generation_id: null, post_format: 'media', category: 'video', source_kind: 'magicbooklet' },
    { id: UPLOADED_POST, generation_id: null, post_format: 'media', category: 'image', source_kind: 'external' },
    { id: OWN_POST, generation_id: FIRST, post_format: 'media', category: 'image', source_kind: 'magicbooklet' },
  ];

  it('names the first creation of each post of several, and no other post', async () => {
    const stored = createStoredRows({
      post_media: [
        { id: 'row-1', post_id: GROUP_POST, generation_id: FIRST, sort_order: 0 },
        { id: 'row-2', post_id: GROUP_POST, generation_id: SECOND, sort_order: 1 },
        { id: 'row-3', post_id: UPLOADED_POST, generation_id: null, sort_order: 0 },
      ],
      generations: [creation(FIRST), creation(SECOND)],
    });
    const anchors = await loadPostCreationAnchors(stored.client as unknown as SupabaseClient, posts);
    expect([...anchors]).toEqual([[GROUP_POST, FIRST]]);
  });

  // The stored-rows fixture does not sort, so this holds only because the reader sorts what it
  // was given: the max review of PR 1156 found the earlier tests passing without any order.
  it('names the first by its place in the post, whatever order the rows come back in', async () => {
    const stored = createStoredRows({
      post_media: [
        { id: 'row-2', post_id: GROUP_POST, generation_id: SECOND, sort_order: 1 },
        { id: 'row-3', post_id: GROUP_POST, generation_id: THIRD, sort_order: 2 },
        { id: 'row-1', post_id: GROUP_POST, generation_id: FIRST, sort_order: 0 },
      ],
      generations: [creation(FIRST), creation(SECOND), creation(THIRD)],
    });
    const anchors = await loadPostCreationAnchors(stored.client as unknown as SupabaseClient, posts);
    expect(anchors.get(GROUP_POST)).toBe(FIRST);
  });

  // Max review of PR 1156: an archived or operator-removed creation lends nothing, so a post-only
  // Remix that started from it answered 404 while the post's other creations could be remixed.
  it('passes over a creation that is archived or was removed, and names none where none is left', async () => {
    const media = [
      { id: 'row-1', post_id: GROUP_POST, generation_id: FIRST, sort_order: 0 },
      { id: 'row-2', post_id: GROUP_POST, generation_id: SECOND, sort_order: 1 },
      { id: 'row-3', post_id: GROUP_POST, generation_id: THIRD, sort_order: 2 },
    ];
    const someLeft = createStoredRows({
      post_media: media,
      generations: [
        creation(FIRST, { archived_at: '2026-12-22T00:00:00Z' }),
        creation(SECOND, { moderation_removed_at: '2026-12-22T00:00:00Z' }),
        creation(THIRD),
      ],
    });
    expect((await loadPostCreationAnchors(someLeft.client as unknown as SupabaseClient, posts)).get(GROUP_POST)).toBe(THIRD);

    const noneLeft = createStoredRows({
      post_media: media,
      generations: [FIRST, SECOND, THIRD].map((id) => creation(id, { archived_at: '2026-12-22T00:00:00Z' })),
    });
    expect((await loadPostCreationAnchors(noneLeft.client as unknown as SupabaseClient, posts)).size).toBe(0);
  });

  it('skips a place whose creation was deleted and names the next', async () => {
    const stored = createStoredRows({
      post_media: [
        { id: 'row-1', post_id: GROUP_POST, generation_id: null, sort_order: 0 },
        { id: 'row-2', post_id: GROUP_POST, generation_id: SECOND, sort_order: 1 },
      ],
      generations: [creation(SECOND)],
    });
    const anchors = await loadPostCreationAnchors(stored.client as unknown as SupabaseClient, posts);
    expect(anchors.get(GROUP_POST)).toBe(SECOND);
  });

  // Eight full projects on one page name 400 creations, more than one address holds: the read was
  // refused, and every post of several on the page lost its Remix with them.
  it('asks for a page of large projects in reads short enough for one address', async () => {
    const id = (index: number) => `${String(index).padStart(8, '0')}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`;
    const ids = Array.from({ length: 250 }, (_, index) => id(index));
    const stored = createStoredRows({
      post_media: ids.map((generation_id, index) => ({ id: `row-${index}`, post_id: GROUP_POST, generation_id, sort_order: index })),
      // The first that can still be remixed is in the last of the reads.
      generations: ids.map((creationId, index) => creation(creationId, index < 240 ? { archived_at: '2026-12-22T00:00:00Z' } : {})),
    });
    const anchors = await loadPostCreationAnchors(stored.client as unknown as SupabaseClient, posts);
    expect(anchors.get(GROUP_POST)).toBe(id(240));
    expect(stored.reads.filter((read) => read.table === 'generations')).toHaveLength(3);
  });

  it('reads nothing where no post could be one', async () => {
    const stored = createStoredRows({ post_media: [] });
    const anchors = await loadPostCreationAnchors(stored.client as unknown as SupabaseClient, [posts[1], posts[2]]);
    expect(anchors.size).toBe(0);
    expect(stored.reads).toEqual([]);
  });

  it('answers none when the read fails, as every reader answered before such posts', async () => {
    const stored = createStoredRows({ post_media: databaseError('57014', 'canceling statement due to statement timeout') });
    const anchors = await loadPostCreationAnchors(stored.client as unknown as SupabaseClient, posts);
    expect(anchors.size).toBe(0);
  });
});

/**
 * How a creation stands on the other posts that show it (max review of PR 1156, findings 1, 5, 6).
 * The publish of a post of several creations and the sale of a creation's own recipe both ask it.
 */
describe('loadCreationStandingElsewhere', () => {
  const post = (id: string, overrides: Record<string, unknown> = {}) => (
    { id, generation_id: null, is_nsfw: false, review_status: 'visible', ...overrides }
  );

  it('says which creations are sold, taken down or mature on a post of their own', async () => {
    const stored = createStoredRows({
      posts: [
        post('post-first', { generation_id: FIRST, is_nsfw: true }),
        post('post-second', { generation_id: SECOND, review_status: 'hidden' }),
        post('post-third', { generation_id: THIRD }),
      ],
      post_resource_bundles: [
        { post_id: 'post-first', access_mode: 'free', status: 'published', retired_at: null },
        { post_id: 'post-third', access_mode: 'paid', status: 'draft', retired_at: null },
      ],
      post_media: [{ id: 'none', post_id: 'none', generation_id: null }],
      admin_post_moderation_actions: [],
    });
    const standing = await loadCreationStandingElsewhere(stored.client as unknown as SupabaseClient, [FIRST, SECOND, THIRD]);
    expect([...standing.mature]).toEqual([FIRST]);
    expect([...standing.takenDown]).toEqual([SECOND]);
    expect([...standing.sold]).toEqual([THIRD]);
  });

  it('counts a paid recipe its creator took down as selling nothing', async () => {
    const stored = createStoredRows({
      posts: [post('post-first', { generation_id: FIRST })],
      post_resource_bundles: [{ post_id: 'post-first', access_mode: 'paid', status: 'retired', retired_at: '2026-12-01T00:00:00Z' }],
      post_media: [{ id: 'none', post_id: 'none', generation_id: null }],
    });
    const standing = await loadCreationStandingElsewhere(stored.client as unknown as SupabaseClient, [FIRST]);
    expect(standing.sold.size).toBe(0);
  });

  it('says a creation is taken down when a post of several that holds it was hidden', async () => {
    const stored = createStoredRows({
      posts: [post(GROUP_POST, { review_status: 'hidden' }), post(UPLOADED_POST)],
      post_resource_bundles: [],
      post_media: [
        { id: 'row-1', post_id: GROUP_POST, generation_id: FIRST },
        { id: 'row-2', post_id: UPLOADED_POST, generation_id: SECOND },
      ],
      admin_post_moderation_actions: [],
    });
    const standing = await loadCreationStandingElsewhere(stored.client as unknown as SupabaseClient, [FIRST, SECOND]);
    expect([...standing.takenDown]).toEqual([FIRST]);
    expect(await loadPostsHoldingCreations(stored.client as unknown as SupabaseClient, [SECOND])).toEqual([
      { postId: UPLOADED_POST, generationId: SECOND, reviewStatus: 'visible', takenDown: false },
    ]);
  });

  // Third review of PR 1156, finding 6: an operator removes one take of five, and the removal
  // hides the post that shows them. That hide is aimed at the removed take. The other four were
  // read as taken down with it: no new post could hold them and their own posts could not be
  // shown, with nothing for their creator to do about it but delete the hidden post.
  it('does not count a post hidden by the removal of one creation against the others it holds', async () => {
    const removalHide = creationRemovalHideKey({ generationId: FIRST, removedAt: '2026-12-23T01:00:00Z', postId: GROUP_POST, reviewedAt: null });
    const stored = createStoredRows({
      posts: [post(GROUP_POST, { review_status: 'hidden' }), post(OWN_POST, { generation_id: FIRST, review_status: 'hidden' })],
      post_resource_bundles: [],
      post_media: [
        { id: 'row-1', post_id: GROUP_POST, generation_id: FIRST },
        { id: 'row-2', post_id: GROUP_POST, generation_id: SECOND },
      ],
      admin_post_moderation_actions: [
        { id: 'a1', post_id: GROUP_POST, action: 'hide', idempotency_key: removalHide, created_at: '2026-12-23T01:00:05Z' },
        { id: 'a2', post_id: OWN_POST, action: 'hide', idempotency_key: removalHide.replace(GROUP_POST, OWN_POST), created_at: '2026-12-23T01:00:05Z' },
      ],
      post_reports: [],
    });
    const standing = await loadCreationStandingElsewhere(stored.client as unknown as SupabaseClient, [FIRST, SECOND]);
    expect(standing.takenDown.size).toBe(0);
    expect((await loadPostsHoldingCreations(stored.client as unknown as SupabaseClient, [SECOND]))[0]).toMatchObject({
      reviewStatus: 'hidden', takenDown: false,
    });
  });

  it('counts the post again once an operator takes it down by hand after that', async () => {
    const removalHide = creationRemovalHideKey({ generationId: FIRST, removedAt: '2026-12-23T01:00:00Z', postId: GROUP_POST, reviewedAt: null });
    const stored = createStoredRows({
      posts: [post(GROUP_POST, { review_status: 'hidden' })],
      post_resource_bundles: [],
      post_media: [{ id: 'row-2', post_id: GROUP_POST, generation_id: SECOND }],
      admin_post_moderation_actions: [
        { id: 'a1', post_id: GROUP_POST, action: 'hide', idempotency_key: removalHide, created_at: '2026-12-23T01:00:05Z' },
        { id: 'a2', post_id: GROUP_POST, action: 'take_down', idempotency_key: 'by-hand', created_at: '2026-12-24T00:00:00Z' },
      ],
    });
    const standing = await loadCreationStandingElsewhere(stored.client as unknown as SupabaseClient, [SECOND]);
    expect([...standing.takenDown]).toEqual([SECOND]);
  });

  // Fourth review, finding 3: a report's take-down marks the report and writes no audit row, so
  // the post's latest row there was still the removal's hide.
  it('counts the post again once a report on it is upheld after that', async () => {
    const removalHide = creationRemovalHideKey({ generationId: FIRST, removedAt: '2026-12-23T01:00:00Z', postId: GROUP_POST, reviewedAt: null });
    const stored = (resolution: string | null) => createStoredRows({
      posts: [post(GROUP_POST, { review_status: 'hidden' })],
      post_resource_bundles: [],
      post_media: [{ id: 'row-2', post_id: GROUP_POST, generation_id: SECOND }],
      admin_post_moderation_actions: [
        { id: 'a1', post_id: GROUP_POST, action: 'hide', idempotency_key: removalHide, created_at: '2026-12-23T01:00:05Z' },
      ],
      post_reports: [{ id: 'r1', post_id: GROUP_POST, resolution_action: resolution }],
    });
    expect([...(await loadCreationStandingElsewhere(stored('take_down').client as unknown as SupabaseClient, [SECOND])).takenDown]).toEqual([SECOND]);
    expect((await loadCreationStandingElsewhere(stored(null).client as unknown as SupabaseClient, [SECOND])).takenDown.size).toBe(0);
  });

  it('refuses when it cannot read why a post is hidden: a guess would put back what moderation took down', async () => {
    const stored = createStoredRows({
      posts: [post(GROUP_POST, { review_status: 'hidden' })],
      post_resource_bundles: [],
      post_media: [{ id: 'row-2', post_id: GROUP_POST, generation_id: SECOND }],
      admin_post_moderation_actions: databaseError('57014', 'canceling statement due to statement timeout'),
    });
    await expect(loadCreationStandingElsewhere(stored.client as unknown as SupabaseClient, [SECOND])).rejects.toBeTruthy();
  });

  it('throws on a read that fails, so its callers refuse and never guess', async () => {
    const stored = createStoredRows({ posts: databaseError('57014', 'canceling statement due to statement timeout') });
    await expect(loadCreationStandingElsewhere(stored.client as unknown as SupabaseClient, [FIRST])).rejects.toBeTruthy();
  });
});

/**
 * The other order of "paid stays paid" (finding 5), and of a take-down (finding 6): what a
 * creation's own post is refused while a post of several creations holds the creation.
 */
describe('refuseOwnPostOverPostsOfSeveral', () => {
  const held = (reviewStatus = 'visible', actions: Array<Record<string, unknown>> = []) => createStoredRows({
    posts: [{ id: GROUP_POST, review_status: reviewStatus }],
    post_media: [{ id: 'row-1', post_id: GROUP_POST, generation_id: FIRST }],
    admin_post_moderation_actions: actions,
    post_reports: [],
  });
  const ask = (stored: ReturnType<typeof createStoredRows>, options: { sellsRecipe: boolean; goesOnShow: boolean }, generationId: string | null = FIRST) => (
    refuseOwnPostOverPostsOfSeveral(stored.client as unknown as SupabaseClient, { generationId, ...options })
  );

  it('refuses a paid recipe while a post of several holds the creation, shown or not', async () => {
    expect(await ask(held(), { sellsRecipe: true, goesOnShow: false })).toMatchObject({
      ok: false, status: 400, body: { code: CREATION_FREE_ELSEWHERE_CODE, field: 'resourceBundle' },
    });
    expect(await ask(held(), { sellsRecipe: true, goesOnShow: true })).toMatchObject({ body: { code: CREATION_FREE_ELSEWHERE_CODE } });
  });

  it('lets a free recipe, and a post going on show, through while that post is live', async () => {
    expect(await ask(held(), { sellsRecipe: false, goesOnShow: true })).toBeNull();
  });

  it('refuses a post going on show while moderation has a post of several that holds it down', async () => {
    expect(await ask(held('hidden'), { sellsRecipe: false, goesOnShow: true })).toMatchObject({
      ok: false, status: 400, body: { code: CREATION_TAKEN_DOWN_ELSEWHERE_CODE },
    });
  });

  it('lets it go on show while that post is down only for the removal of another creation it holds', async () => {
    const removalHide = creationRemovalHideKey({ generationId: SECOND, removedAt: '2026-12-23T01:00:00Z', postId: GROUP_POST, reviewedAt: null });
    const stored = held('hidden', [
      { id: 'a1', post_id: GROUP_POST, action: 'hide', idempotency_key: removalHide, created_at: '2026-12-23T01:00:05Z' },
    ]);
    expect(await ask(stored, { sellsRecipe: false, goesOnShow: true })).toBeNull();
  });

  it('reads nothing for a save that neither sells nor shows, or a post with no creation', async () => {
    const stored = held();
    expect(await ask(stored, { sellsRecipe: false, goesOnShow: false })).toBeNull();
    expect(await ask(stored, { sellsRecipe: true, goesOnShow: true }, null)).toBeNull();
    expect(stored.reads).toEqual([]);
  });

  it('lets a creation that is in no such post sell its recipe', async () => {
    const stored = createStoredRows({ posts: [], post_media: [{ id: 'row-1', post_id: GROUP_POST, generation_id: SECOND }] });
    expect(await ask(stored, { sellsRecipe: true, goesOnShow: true })).toBeNull();
  });

  it('refuses the save when the read fails: a guess would sell a prompt that is free elsewhere', async () => {
    const stored = createStoredRows({ post_media: databaseError('57014', 'canceling statement due to statement timeout') });
    expect(await ask(stored, { sellsRecipe: true, goesOnShow: false })).toMatchObject({ ok: false, status: 500 });
  });
});

// The second review of PR 1156, finding 3: the single publish read the stored recipe row with no
// look at `retired_at`, so a paid recipe its creator had taken down (kept for its buyers) read as
// on sale, and every later visibility change of that post, making it private included, was
// refused with "Delete that post before you sell this recipe".
describe('refuseOwnPostOverPostsOfSeveral, for a save that sends no recipe', () => {
  const stored = (retiredAt: string | null) => createStoredRows({
    posts: [
      { id: OWN_POST, generation_id: FIRST, is_nsfw: false, review_status: 'visible' },
      { id: GROUP_POST, generation_id: null, is_nsfw: false, review_status: 'visible' },
    ],
    post_resource_bundles: [{ post_id: OWN_POST, access_mode: 'paid', status: retiredAt ? 'retired' : 'draft', retired_at: retiredAt }],
    post_media: [{ id: 'row-1', post_id: GROUP_POST, generation_id: FIRST }],
  });
  const ask = (rows: ReturnType<typeof createStoredRows>, goesOnShow: boolean) => (
    refuseOwnPostOverPostsOfSeveral(rows.client as unknown as SupabaseClient, {
      generationId: FIRST, sellsRecipe: false, keepsStoredPaidRecipe: true, goesOnShow,
    })
  );

  it('refuses putting the post on show with a paid recipe that is still its creator’s to sell', async () => {
    expect(await ask(stored(null), true)).toMatchObject({ ok: false, status: 400, body: { code: CREATION_FREE_ELSEWHERE_CODE } });
  });

  it('lets a post whose paid recipe was taken down go on show: nothing is on sale', async () => {
    expect(await ask(stored('2026-12-01T00:00:00Z'), true)).toBeNull();
  });

  it('never refuses making the post private, and reads nothing for it', async () => {
    const rows = stored(null);
    expect(await ask(rows, false)).toBeNull();
    expect(rows.reads).toEqual([]);
  });
});

// The second review, finding 2: the take-down question was asked of a creation's own post going
// on show, and never of the post of several itself (an edit from private, a restore from archive).
describe('refuseShowingPostOfSeveral', () => {
  const rows = (overrides: Record<string, unknown> = {}) => createStoredRows({
    posts: [{ id: GROUP_POST, generation_id: null, is_nsfw: false, review_status: 'visible' }],
    post_resource_bundles: [],
    post_media: [
      { id: 'row-1', post_id: GROUP_POST, generation_id: FIRST },
      { id: 'row-2', post_id: GROUP_POST, generation_id: SECOND },
    ],
    generations: [creation(FIRST), creation(SECOND)],
    admin_post_moderation_actions: [],
    ...overrides,
  });
  const ask = (stored: ReturnType<typeof createStoredRows>) => refuseShowingPostOfSeveral(stored.client as unknown as SupabaseClient, GROUP_POST);

  it('lets a post whose creations stand clean go on show', async () => {
    expect(await ask(rows())).toBeNull();
  });

  it('refuses while an operator has one of its creations removed', async () => {
    const stored = rows({ generations: [creation(FIRST), creation(SECOND, { moderation_removed_at: '2026-12-20T00:00:00Z', archived_at: '2026-12-20T00:00:00Z' })] });
    expect(await ask(stored)).toMatchObject({ ok: false, status: 400, body: { code: CREATION_TAKEN_DOWN_ELSEWHERE_CODE } });
  });

  it('refuses while moderation has a creation’s own post, or another post that holds it, down', async () => {
    const ownHidden = rows({
      posts: [
        { id: GROUP_POST, generation_id: null, is_nsfw: false, review_status: 'visible' },
        { id: OWN_POST, generation_id: SECOND, is_nsfw: false, review_status: 'hidden' },
      ],
    });
    expect(await ask(ownHidden)).toMatchObject({ ok: false, status: 400, body: { code: CREATION_TAKEN_DOWN_ELSEWHERE_CODE } });
    const otherHidden = rows({
      posts: [
        { id: GROUP_POST, generation_id: null, is_nsfw: false, review_status: 'visible' },
        { id: UPLOADED_POST, generation_id: null, is_nsfw: false, review_status: 'hidden' },
      ],
      post_media: [
        { id: 'row-1', post_id: GROUP_POST, generation_id: FIRST },
        { id: 'row-2', post_id: GROUP_POST, generation_id: SECOND },
        { id: 'row-3', post_id: UPLOADED_POST, generation_id: FIRST },
      ],
    });
    expect(await ask(otherHidden)).toMatchObject({ ok: false, body: { code: CREATION_TAKEN_DOWN_ELSEWHERE_CODE } });
  });

  it('lets a creation its creator archived stay in the post: that is no take-down', async () => {
    expect(await ask(rows({ generations: [creation(FIRST, { archived_at: '2026-12-20T00:00:00Z' }), creation(SECOND)] }))).toBeNull();
  });

  it('asks nothing of a post that holds no creation', async () => {
    const stored = rows({ post_media: [{ id: 'row-1', post_id: GROUP_POST, generation_id: null }] });
    expect(await ask(stored)).toBeNull();
  });

  it('refuses when the read fails: a guess would put back what moderation took down', async () => {
    expect(await ask(rows({ generations: databaseError('57014', 'canceling statement due to statement timeout') })))
      .toMatchObject({ ok: false, status: 500 });
  });
});

describe('loadPostCreationPrompts', () => {
  it('answers the prompts of the creations a post shows, for its content check', async () => {
    const stored = createStoredRows({
      post_media: [
        { id: 'row-1', post_id: GROUP_POST, generation_id: FIRST },
        { id: 'row-2', post_id: GROUP_POST, generation_id: SECOND },
        { id: 'row-3', post_id: GROUP_POST, generation_id: null },
        { id: 'row-4', post_id: UPLOADED_POST, generation_id: THIRD },
      ],
      generations: [
        { id: FIRST, prompt: ' a quiet harbour ' },
        { id: SECOND, prompt: '  ' },
        { id: THIRD, prompt: 'another post\u2019s' },
      ],
    });
    expect(await loadPostCreationPrompts(stored.client as unknown as SupabaseClient, GROUP_POST)).toEqual(['a quiet harbour']);
  });

  it('throws on a read that fails, so the post is not shown unread', async () => {
    const stored = createStoredRows({ post_media: databaseError('57014', 'timeout') });
    await expect(loadPostCreationPrompts(stored.client as unknown as SupabaseClient, GROUP_POST)).rejects.toBeTruthy();
  });
});

describe('anyMarkedMature', () => {
  it('asks each creation\u2019s own post, and nothing for no creation', async () => {
    const own = (generation_id: string, is_nsfw: boolean) => ({ id: `post of ${generation_id}`, generation_id, is_nsfw });
    const stored = createStoredRows({ posts: [own(FIRST, false), own(SECOND, true)] });
    const client = stored.client as unknown as SupabaseClient;
    expect(await anyMarkedMature(client, [FIRST, THIRD])).toBe(false);
    expect(await anyMarkedMature(client, [FIRST, SECOND])).toBe(true);
    expect(await anyMarkedMature(client, [])).toBe(false);
    expect(stored.reads).toHaveLength(2);
  });

  it('throws on a read that fails: a guess would uncover what the mark was set for', async () => {
    const stored = createStoredRows({ posts: databaseError('57014', 'timeout') });
    await expect(anyMarkedMature(stored.client as unknown as SupabaseClient, [FIRST])).rejects.toBeTruthy();
  });
});

/**
 * Where the questions above are asked. The two services' own suites answer their reads from
 * stand-ins that hold no post of several, so these pin the calls themselves: a save that stops
 * asking would pass every other test here.
 */
describe('the single publish and the post edit', () => {
  const publish = readFileSync('src/lib/showcase-publish-service.ts', 'utf8');
  const edit = readFileSync('src/lib/post-update-service.ts', 'utf8');

  it('ask before a creation\u2019s own recipe is sold or its post shown', () => {
    expect(publish).toMatch(/await refuseOwnPostOverPostsOfSeveral\(adminSupabase, \{\s+generationId,\s+sellsRecipe: effectiveHasResourceBundlePayload && effectiveResourceBundle\?\.accessMode === 'paid',\s+keepsStoredPaidRecipe: !effectiveHasResourceBundlePayload && storedRecipe\?\.accessMode === 'paid',/);
    expect(edit).toMatch(/await refuseOwnPostOverPostsOfSeveral\(adminSupabase, \{\s+generationId: post\.generation_id,\s+sellsRecipe: recipeAccessOnSave === 'paid'/);
  });

  it('ask before a post of several goes on show, by an edit or back from the archive, and before a creation\u2019s own post comes back', () => {
    expect(edit).toContain('if (putsOnShow && holdsCreationItems) {');
    expect(edit).toContain('const showingRefusal = await refuseShowingPostOfSeveral(adminSupabase, postId);');
    const lifecycle = readFileSync('src/lib/post-lifecycle-service.ts', 'utf8');
    expect(lifecycle).toContain('refuseOnShow = refuseRestoringOnShow,');
    expect(lifecycle).toContain('await refuseOnShow(adminSupabase, ownerUserId, postId)');
    expect(lifecycle).toContain('await refuseOwnPostOverPostsOfSeveral(adminSupabase, {');
    expect(lifecycle).toContain('await refuseShowingPostOfSeveral(adminSupabase, postId)');
  });

  it('read a post of several with its creations\u2019 prompts, and take no recipe but a free one for it', () => {
    expect(edit).toContain('words: [nextTitle, nextDescription, nextBody],');
    expect(edit).toContain('texts: [post.prompt, ...creationPrompts],');
    expect(edit).toContain("if (holdsCreationItems && hasResourceBundlePayload && requestedAccessMode !== 'free') {");
    const create = readFileSync('src/lib/post-publish-service.ts', 'utf8');
    expect(create).toContain('words: [submission.title, submission.description, submission.body],');
    expect(create).toContain('texts: submission.moderationTexts ?? [],');
  });
});
