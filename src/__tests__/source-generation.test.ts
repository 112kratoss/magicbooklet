import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  exposedPostOf,
  remixSourceTables,
  type RemixSourceRowOptions,
} from '@/__tests__/fixtures/remix-source-rows';
import { createStoredRows } from '@/__tests__/fixtures/stored-rows';
import {
  readSourcePostId,
  REMIX_SOURCE_NO_LONGER_REMIXABLE,
  resolveSourceGenerationId,
  SOURCE_NOT_FOUND,
  SourceGenerationValidationError,
} from '@/lib/source-generation';

const logBackendErrorMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/backend-logger', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/backend-logger')>(),
  logBackendError: logBackendErrorMock,
}));

const SOURCE_ID = '0f0e0d0c-0b0a-4901-8807-060504030201';
const GENERATION_SELECT = ['id', 'user_id', 'is_public', 'template_run_id', 'template_run_step_id', 'preset_version_id', 'model', 'remix_recipe_mode'];

/** A caller with an account, and a guest identity (`isGuestUser`). */
const REGISTERED = { callerIsGuest: false };
const GUEST = { callerIsGuest: true };

type Row = Record<string, unknown>;

/** Someone else's public creation. */
const PUBLIC_SOURCE = {
  id: SOURCE_ID,
  user_id: 'other-user',
  is_public: true,
  template_run_id: null,
  template_run_step_id: null,
  preset_version_id: null,
  model: 'kling-4.5-preview',
  remix_recipe_mode: null,
};

/** Its post as the feed shows it, the start tests' own row: public, live and visible. */
const EXPOSED_POST = exposedPostOf(PUBLIC_SOURCE);

/** A recipe published on the post: its Remix is for those who unlocked it. */
const PUBLISHED_RECIPE = {
  id: 'bundle-1',
  post_id: EXPOSED_POST.id,
  owner_user_id: PUBLIC_SOURCE.user_id,
  status: 'published',
  access_mode: 'paid',
  retired_at: null,
  allow_remix: true,
};

/**
 * Fails a read at its end, as a timed-out query does. The filters before it
 * stay the stored rows' own, so a query that changes shape is still checked by
 * them, not stopped early by a stand-in that lacks the new filter.
 */
function failRead<Query extends object>(query: Query, error: { message: string }) {
  const failed = { data: null, error };
  return Object.assign(query, {
    single: async () => failed,
    maybeSingle: async () => failed,
    then: (resolve: (value: typeof failed) => unknown, reject?: (reason: unknown) => unknown) => (
      Promise.resolve(failed).then(resolve, reject)
    ),
  });
}

/**
 * Reads answer as the database would (`createStoredRows`): filters applied,
 * only the selected columns answered, an unknown table or column refused, and
 * any `or()` filter refused, so no caller value can reach one unnoticed. The
 * tables Remix reads are the start tests' fixture (`remixSourceTables`).
 */
function createSupabaseMock({
  generation = PUBLIC_SOURCE,
  linkedProfiles = [],
  failingReads = {},
  boughtPaid = false,
  ...remixRows
}: Omit<RemixSourceRowOptions, 'profiles'> & {
  generation?: Row | null;
  /** Guest profiles and the account each was linked into (`merged_into_user_id`). */
  linkedProfiles?: Array<{ id: string; mergedIntoUserId: string }>;
  failingReads?: Partial<Record<string, { message: string }>>;
  /** What `remix_source_held_paid` answers: whether the caller holds the source post's recipe on paid terms. */
  boughtPaid?: boolean | 'fails';
} = {}) {
  const stored = createStoredRows({
    generations: generation ? [generation] : [],
    ...remixSourceTables(PUBLIC_SOURCE, {
      ...remixRows,
      profiles: linkedProfiles.map(({ id, mergedIntoUserId }) => ({ id, merged_into_user_id: mergedIntoUserId })),
    }),
  });
  const from = (table: string) => {
    const query = stored.client.from(table);
    const error = failingReads[table];
    return error ? { ...query, select: (columns: string) => failRead(query.select(columns), error) } : query;
  };

  const rpcCalls: Array<{ name: string; args: unknown }> = [];
  const rpc = async (name: string, args: unknown) => {
    rpcCalls.push({ name, args });
    if (name !== 'remix_source_held_paid') return { data: null, error: { message: `unknown function ${name}` } };
    return boughtPaid === 'fails' ? { data: null, error: { message: 'timeout' } } : { data: boughtPaid, error: null };
  };

  return {
    supabase: { from, rpc } as unknown as SupabaseClient,
    rpcCalls,
    /** The tables read, in order. */
    tables: () => stored.reads.map(({ table }) => table),
    reads: stored.reads,
  };
}

beforeEach(() => {
  logBackendErrorMock.mockClear();
});

describe('source generation validation', () => {
  it('resolves public remix sources without interpolating the user id into a filter', async () => {
    const { reads, supabase } = createSupabaseMock();

    await expect(resolveSourceGenerationId(
      supabase,
      'user-1',
      ` ${SOURCE_ID} `,
      REGISTERED,
    )).resolves.toBe(SOURCE_ID);

    // The visibility rule lives in code, so no caller-influenced value is ever
    // embedded in a PostgREST `.or()` filter expression: the stored rows refuse
    // every `or()` this read could send.
    expect(reads[0]).toEqual({ table: 'generations', columns: GENERATION_SELECT });
  });

  // A template's result is remixed by nobody (`remix-access.ts`), and its post
  // offers no Remix. A create page sends the `remix` id of its own URL with every
  // start, so a hand-made link credited the post with a remix and told its owner.
  it.each([
    ['public, someone else’s', { user_id: 'other-user', is_public: true }],
    ['the caller’s own', { user_id: 'user-1', is_public: false }],
  ])('records no remix of a template result (%s), and starts the run as an ordinary one', async (_label, row) => {
    const { reads, supabase } = createSupabaseMock({
      generation: { ...PUBLIC_SOURCE, ...row, template_run_id: 'run-1', template_run_step_id: 'step-1' },
    });

    await expect(resolveSourceGenerationId(supabase, 'user-1', SOURCE_ID, REGISTERED)).resolves.toBeNull();
    expect(reads[0]).toEqual({ table: 'generations', columns: GENERATION_SELECT });
  });

  it('resolves sources the requesting user owns even when private', async () => {
    const { supabase, tables } = createSupabaseMock({
      generation: { ...PUBLIC_SOURCE, user_id: 'user-1', is_public: false },
    });

    await expect(resolveSourceGenerationId(
      supabase,
      'user-1',
      SOURCE_ID,
      REGISTERED,
    )).resolves.toBe(SOURCE_ID);
    // A direct owner match costs generation start no linked-account lookup.
    expect(tables()).toEqual(['generations']);
  });

  it('resolves a private source made under a guest identity linked to the requesting user', async () => {
    // Recreate restores creations made before registering, which keep their
    // guest UUID. Rejecting them here fails the generation that restore set up.
    const { supabase, tables } = createSupabaseMock({
      generation: { ...PUBLIC_SOURCE, user_id: 'guest-1', is_public: false },
      linkedProfiles: [{ id: 'guest-1', mergedIntoUserId: 'user-1' }],
    });

    await expect(resolveSourceGenerationId(
      supabase,
      'user-1',
      SOURCE_ID,
      REGISTERED,
    )).resolves.toBe(SOURCE_ID);
    expect(tables()).toEqual(['generations', 'profiles']);
  });

  it('rejects a private source made under a guest identity linked to another account', async () => {
    const { supabase } = createSupabaseMock({
      generation: { ...PUBLIC_SOURCE, user_id: 'guest-1', is_public: false },
      linkedProfiles: [{ id: 'guest-1', mergedIntoUserId: 'other-user' }],
    });

    await expect(resolveSourceGenerationId(
      supabase,
      'user-1',
      SOURCE_ID,
      REGISTERED,
    )).rejects.toMatchObject({
      name: 'SourceGenerationValidationError',
      status: 400,
    });
  });

  it('rejects private sources owned by someone else', async () => {
    const { supabase } = createSupabaseMock({
      generation: { ...PUBLIC_SOURCE, is_public: false },
    });

    await expect(resolveSourceGenerationId(
      supabase,
      'user-1',
      SOURCE_ID,
      REGISTERED,
    )).rejects.toMatchObject({
      name: 'SourceGenerationValidationError',
      status: 400,
    });
  });

  it('returns null when no remix source is provided', async () => {
    const { supabase, tables } = createSupabaseMock();

    await expect(resolveSourceGenerationId(supabase, 'user-1', '  ', REGISTERED)).resolves.toBeNull();

    expect(tables()).toEqual([]);
  });

  it('rejects malformed and filter-injection source ids without querying', async () => {
    const { supabase, tables } = createSupabaseMock();

    for (const malicious of [
      'not-a-uuid',
      `${SOURCE_ID},user_id.not.is.null`,
      'x)or(is_public.eq.true',
    ]) {
      await expect(resolveSourceGenerationId(
        supabase,
        'user-1',
        malicious,
        REGISTERED,
      )).rejects.toMatchObject({
        name: 'SourceGenerationValidationError',
        status: 400,
      });
    }

    expect(tables()).toEqual([]);
  });

  it('throws a validation error when the source is not visible', async () => {
    const { supabase } = createSupabaseMock({ generation: null });

    await expect(resolveSourceGenerationId(
      supabase,
      'user-1',
      SOURCE_ID,
      REGISTERED,
    )).rejects.toMatchObject({
      name: 'SourceGenerationValidationError',
      status: 400,
    });
  });

  it('turns database failures into a 500 validation error', async () => {
    const { supabase } = createSupabaseMock({ failingReads: { generations: { message: 'database down' } } });

    await expect(resolveSourceGenerationId(
      supabase,
      'user-1',
      SOURCE_ID,
      REGISTERED,
    )).rejects.toBeInstanceOf(SourceGenerationValidationError);

    await expect(resolveSourceGenerationId(
      supabase,
      'user-1',
      SOURCE_ID,
      REGISTERED,
    )).rejects.toMatchObject({ status: 500 });
  });
});

// The id a start keeps credits the post with a remix and tells its creator
// (`record_completed_post_remix`, `notifyCompletedRemix`), so someone else's
// public source is kept only when Remix would hand the caller its recipe now.
// Otherwise the run goes ahead as an ordinary one: the create page sends its
// URL's `remix` id even after Remix refused the caller.
describe('remix credit', () => {
  /**
   * No remix is recorded, and by the rule: a read that fails on the way answers
   * null too, but logs, so a refusal that logged refused for the wrong reason.
   */
  async function expectNoRemixByRule(supabase: SupabaseClient) {
    await expect(resolveSourceGenerationId(supabase, 'user-1', SOURCE_ID, REGISTERED)).resolves.toBeNull();
    expect(logBackendErrorMock).not.toHaveBeenCalled();
  }

  it.each([
    ['the creator blocked the caller', { blocker_user_id: 'other-user', blocked_user_id: 'user-1' }],
    ['the caller blocked the creator', { blocker_user_id: 'user-1', blocked_user_id: 'other-user' }],
  ])('records no remix when %s, and starts the run as an ordinary one', async (_label, block) => {
    await expectNoRemixByRule(createSupabaseMock({ blocks: [block] }).supabase);
  });

  // The post's "Allow remixes" off stops new remixes (owner, 2026-11-05): a start is credited with
  // none, and a buyer of its paid recipe starts no run from it, as after a block. The files their
  // recipe holds stay theirs in a new creation (`generation-reference-copy-import.ts`).
  it('records no remix of a post whose creator turned remixes off', async () => {
    await expectNoRemixByRule(createSupabaseMock({ posts: [{ ...EXPOSED_POST, remixes_allowed: false }] }).supabase);
  });

  it('refuses the start of a paid remix of such a post for the caller who bought its recipe', async () => {
    const { supabase } = createSupabaseMock({
      posts: [{ ...EXPOSED_POST, remixes_allowed: false }],
      recipes: [PUBLISHED_RECIPE],
      purchases: [{ id: 'purchase-1', bundle_id: PUBLISHED_RECIPE.id, buyer_user_id: 'user-1' }],
      boughtPaid: true,
    });

    await expect(resolveSourceGenerationId(supabase, 'user-1', SOURCE_ID, REGISTERED))
      .rejects.toMatchObject({ status: 409, message: REMIX_SOURCE_NO_LONGER_REMIXABLE });
  });

  // The hub, 2026-11-06, from the owner's "B's recipe must be paid": a free claim of a recipe that is
  // paid now holds it on paid terms (`remix_source_held_paid`), so with remixes off its start is
  // refused too, never started unlinked and free.
  it('refuses the start of a remix of such a post for a free claimer of its recipe, now paid', async () => {
    const { supabase, rpcCalls } = createSupabaseMock({
      posts: [{ ...EXPOSED_POST, remixes_allowed: false }],
      recipes: [PUBLISHED_RECIPE],
      purchases: [{ id: 'purchase-1', bundle_id: PUBLISHED_RECIPE.id, buyer_user_id: 'user-1', price_usd_cents: 0 }],
      boughtPaid: true,
    });

    await expect(resolveSourceGenerationId(supabase, 'user-1', SOURCE_ID, REGISTERED))
      .rejects.toMatchObject({ status: 409, message: REMIX_SOURCE_NO_LONGER_REMIXABLE });
    expect(rpcCalls.map((call) => call.name)).toEqual(['remix_source_held_paid']);
  });

  it('records no remix for a caller who has not unlocked the post’s published recipe', async () => {
    await expectNoRemixByRule(createSupabaseMock({
      recipes: [PUBLISHED_RECIPE],
      purchases: [{ id: 'purchase-1', bundle_id: PUBLISHED_RECIPE.id, buyer_user_id: 'someone-else' }],
    }).supabase);
  });

  it('credits a caller who unlocked the post’s recipe', async () => {
    const { supabase } = createSupabaseMock({
      recipes: [PUBLISHED_RECIPE],
      purchases: [{ id: 'purchase-1', bundle_id: PUBLISHED_RECIPE.id, buyer_user_id: 'user-1' }],
    });

    await expect(resolveSourceGenerationId(supabase, 'user-1', SOURCE_ID, REGISTERED)).resolves.toBe(SOURCE_ID);
  });

  // A post held for review keeps its creation public (`generations.is_public`),
  // but the feed and Remix withhold it.
  it('records no remix of a post held for review', async () => {
    await expectNoRemixByRule(createSupabaseMock({ posts: [{ ...EXPOSED_POST, review_status: 'flagged' }] }).supabase);
  });

  // Remix serves a guest nothing but its own creations: `/api/remix-source`
  // answers anyone else's 403, and `/api/showcase/remix` takes accounts only.
  it('records no remix of someone else’s post for a guest, and starts the run as an ordinary one', async () => {
    const { supabase, tables } = createSupabaseMock();

    await expect(resolveSourceGenerationId(supabase, 'guest-1', SOURCE_ID, GUEST)).resolves.toBeNull();
    expect(logBackendErrorMock).not.toHaveBeenCalled();
    // Decided by whose creation it is, as `/api/remix-source` decides it,
    // before anything Remix reads about the post.
    expect(tables()).toEqual(['generations', 'profiles']);
  });

  // The guest rule answers only public sources: a private one that is not the
  // guest's still answers 400, as for anyone, so a guest cannot tell someone's
  // private creation from none by whether its run starts.
  it('still refuses a guest someone else’s private creation', async () => {
    const { supabase } = createSupabaseMock({ generation: { ...PUBLIC_SOURCE, is_public: false } });

    await expect(resolveSourceGenerationId(supabase, 'guest-1', SOURCE_ID, GUEST)).rejects.toMatchObject({
      name: 'SourceGenerationValidationError',
      status: 400,
    });
  });

  it.each([
    ['private', false],
    ['public', true],
  ])('keeps a guest’s own %s creation, as Recreate restores it', async (_label, isPublic) => {
    const { supabase } = createSupabaseMock({
      generation: { ...PUBLIC_SOURCE, user_id: 'guest-1', is_public: isPublic },
    });

    await expect(resolveSourceGenerationId(supabase, 'guest-1', SOURCE_ID, GUEST)).resolves.toBe(SOURCE_ID);
  });

  it('credits the caller’s own public source without reading its post', async () => {
    const { supabase, tables } = createSupabaseMock({ generation: { ...PUBLIC_SOURCE, user_id: 'user-1' } });

    await expect(resolveSourceGenerationId(supabase, 'user-1', SOURCE_ID, REGISTERED)).resolves.toBe(SOURCE_ID);
    expect(tables()).toEqual(['generations']);
  });

  // A check that cannot be made keeps the link and starts the run: the link also
  // carries the run's remix terms, and crediting a remix by mistake costs less
  // than a version of a paid recipe going out free (plan review, 2026-11-05).
  // The log carries the failure each case injects.
  it.each([
    ['posts', {}],
    ['post_resource_bundles', {}],
    ['post_resource_bundle_purchases', { recipes: [PUBLISHED_RECIPE] }],
  ])('keeps the remix, and starts the run, when its %s read fails', async (table, rows) => {
    const timeout = { message: 'timeout' };
    const { supabase, tables } = createSupabaseMock({ ...rows, failingReads: { [table]: timeout } });

    await expect(resolveSourceGenerationId(supabase, 'user-1', SOURCE_ID, REGISTERED)).resolves.toBe(SOURCE_ID);
    expect(tables()).toContain(table);
    expect(logBackendErrorMock).toHaveBeenCalledTimes(1);
    expect(logBackendErrorMock).toHaveBeenCalledWith('failed_to_check_remix_access_for_source_generation', { error: timeout });
  });

  // Remix counts a block check it cannot make as a block, and logs that itself.
  it('records no remix when its block check fails, which counts as a block', async () => {
    const timeout = { message: 'timeout' };
    const { supabase } = createSupabaseMock({ failingReads: { user_blocks: timeout } });

    await expect(resolveSourceGenerationId(supabase, 'user-1', SOURCE_ID, REGISTERED)).resolves.toBeNull();
    expect(logBackendErrorMock).toHaveBeenCalledWith('failed_to_verify_block_state_before_remix_access', { error: timeout });
  });

  // Someone who paid for the post's recipe has its prompt in their creator: when
  // they can no longer remix the post, the run does not start from it rather
  // than start free (plan review, 2026-11-05).
  it('refuses the start of a remix whose paid recipe the caller bought but can no longer remix', async () => {
    const { supabase, rpcCalls } = createSupabaseMock({
      blocks: [{ blocker_user_id: 'user-1', blocked_user_id: 'other-user' }],
      boughtPaid: true,
    });

    const refusal = await resolveSourceGenerationId(supabase, 'user-1', SOURCE_ID, REGISTERED).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(SourceGenerationValidationError);
    expect(refusal).toMatchObject({ status: 409, message: REMIX_SOURCE_NO_LONGER_REMIXABLE });
    expect(rpcCalls).toEqual([{
      name: 'remix_source_held_paid',
      args: { p_user_id: 'user-1', p_source_generation_id: SOURCE_ID },
    }]);
  });

  // The hub, 2026-11-06, from the owner's "B's recipe must be paid": someone who claimed the recipe free
  // while it was free holds it on paid terms once it is paid, and a refused remix of theirs is refused too.
  it('refuses the start of a refused remix by a free claimer of a recipe that is paid now', async () => {
    const { supabase } = createSupabaseMock({
      blocks: [{ blocker_user_id: 'other-user', blocked_user_id: 'user-1' }],
      boughtPaid: true,
    });

    await expect(resolveSourceGenerationId(supabase, 'user-1', SOURCE_ID, REGISTERED))
      .rejects.toMatchObject({ status: 409, message: REMIX_SOURCE_NO_LONGER_REMIXABLE });
  });

  it('fails the start when it cannot tell whether the caller bought the recipe', async () => {
    const { supabase } = createSupabaseMock({
      blocks: [{ blocker_user_id: 'user-1', blocked_user_id: 'other-user' }],
      boughtPaid: 'fails',
    });

    await expect(resolveSourceGenerationId(supabase, 'user-1', SOURCE_ID, REGISTERED))
      .rejects.toMatchObject({ status: 500 });
  });
});

/**
 * "Anyone with the link" (owner, 2026-12-02). A link-only post's creation is
 * not public, so the start asks the remix gate about its post, and the link is
 * the key there too (2026-12-03): the start names the post it came from
 * (`sourcePostId`), and one that names no post, or a post the creation is no
 * longer shared by, is refused as any creation that is not the caller's to see.
 * To someone who holds the link a refusal is a public source's refusal: the
 * create page sends its URL's ids even after Remix refused, so the run starts
 * as an ordinary one (PR 1020's review).
 */
describe('a link-only source', () => {
  const LINK_POST_ID = '7a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d';
  /** The post the creation was shared by before: deleted since, its link ended. */
  const ENDED_LINK_POST_ID = '11111111-2222-4333-8444-555555555555';
  // The gate reads a link-only creation's own archive and removal marks (`remix-access.ts`).
  const LINK_ONLY_SOURCE = { ...PUBLIC_SOURCE, is_public: false, archived_at: null, moderation_removed_at: null };
  const LINK_ONLY_POST = { ...EXPOSED_POST, id: LINK_POST_ID, visibility: 'unlisted' };
  const NOT_FOUND = { name: 'SourceGenerationValidationError', status: 400, message: SOURCE_NOT_FOUND };

  // The server's half is live before the app's half reaches phones, and an app takes its update by
  // itself: so the sentence sends a person to the website and never to an app update.
  it('words the refusal for a person on an installed app: the website, and no app update', () => {
    expect(SOURCE_NOT_FOUND).toBe(
      'We can’t start from this original. It may be private or deleted. If it was shared with you by link, open the link at magicbooklet.com to remix it.',
    );
    expect(SOURCE_NOT_FOUND).not.toMatch(/\bapp\b|update/i);
  });

  function start(
    rows: Parameters<typeof createSupabaseMock>[0] = {},
    caller: { callerIsGuest: boolean; userId?: string } = REGISTERED,
    sourcePostId: string | null = LINK_POST_ID,
  ) {
    const { supabase } = createSupabaseMock({ generation: LINK_ONLY_SOURCE, posts: [LINK_ONLY_POST], ...rows });
    const userId = caller.userId ?? (caller === GUEST ? 'guest-1' : 'user-1');
    return resolveSourceGenerationId(supabase, userId, SOURCE_ID, { callerIsGuest: caller.callerIsGuest, sourcePostId });
  }

  it('credits a run that names the link-only post it came from', async () => {
    await expect(start()).resolves.toBe(SOURCE_ID);
  });

  // Someone who once held a link kept the creation's id. The post was deleted and the creation
  // shared again by a new link they were never given: its id alone starts nothing.
  it.each([
    ['names no post', null],
    ['names the post the creation was shared by before', ENDED_LINK_POST_ID],
  ])('refuses a start that %s, in the words a private creation is refused in', async (_label, sourcePostId) => {
    await expect(start({}, REGISTERED, sourcePostId)).rejects.toMatchObject(NOT_FOUND);
    // The same answer as for a creation that does not exist, or one with no post.
    await expect(start({ generation: null }, REGISTERED, sourcePostId)).rejects.toMatchObject(NOT_FOUND);
    await expect(start({ posts: [] }, REGISTERED, sourcePostId)).rejects.toMatchObject(NOT_FOUND);
  });

  it('refuses a guest who names no post as it refuses anyone', async () => {
    await expect(start({}, GUEST, null)).rejects.toMatchObject(NOT_FOUND);
  });

  it('never refuses its creator their own creation, whatever post the start names', async () => {
    const owner = { callerIsGuest: false, userId: 'other-user' };

    await expect(start({}, owner, null)).resolves.toBe(SOURCE_ID);
    await expect(start({}, owner, ENDED_LINK_POST_ID)).resolves.toBe(SOURCE_ID);
  });

  it('refuses the start from a post made private, as from any creation that is not the caller’s to see', async () => {
    await expect(start({ posts: [{ ...LINK_ONLY_POST, visibility: 'private' }] })).rejects.toMatchObject(NOT_FOUND);
  });

  it('refuses the start from a creation with no post at all', async () => {
    await expect(start({ posts: [] })).rejects.toMatchObject(NOT_FOUND);
  });

  it.each([
    ['archived', { posts: [{ ...LINK_ONLY_POST, archived_at: '2026-12-02T10:00:00.000Z' }] }],
    ['held for review', { posts: [{ ...LINK_ONLY_POST, review_status: 'hidden' }] }],
    ['with remixes turned off', { posts: [{ ...LINK_ONLY_POST, remixes_allowed: false }] }],
    ['whose creator blocked the caller', { blocks: [{ blocker_user_id: 'other-user', blocked_user_id: 'user-1' }] }],
  ])('records no remix of one %s, and starts the link holder’s run as an ordinary one', async (_label, rows) => {
    await expect(start(rows)).resolves.toBeNull();
    expect(logBackendErrorMock).not.toHaveBeenCalled();
  });

  it('records no remix for a guest, whom Remix serves only its own creations, and starts an ordinary run', async () => {
    await expect(start({}, GUEST)).resolves.toBeNull();
    expect(logBackendErrorMock).not.toHaveBeenCalled();
  });

  it('refuses the start of a refused remix whose paid recipe the caller holds: paid stays paid', async () => {
    await expect(start({ posts: [{ ...LINK_ONLY_POST, remixes_allowed: false }], boughtPaid: true }))
      .rejects.toMatchObject({ status: 409, message: REMIX_SOURCE_NO_LONGER_REMIXABLE });
  });

  it('fails the start when the post cannot be read, rather than crediting or refusing by guess', async () => {
    await expect(start({ failingReads: { posts: { message: 'timeout' } } }))
      .rejects.toMatchObject({ name: 'SourceGenerationValidationError', status: 500 });
  });

  it('records no remix when its block check fails, which counts as a block', async () => {
    await expect(start({ failingReads: { user_blocks: { message: 'timeout' } } })).resolves.toBeNull();
  });
});

describe('a public source and the post a start names', () => {
  it.each([
    ['no post', null],
    ['its own post', EXPOSED_POST.id],
    ['some other post', '11111111-2222-4333-8444-555555555555'],
    ['text that is no id', 'not-a-post'],
  ])('is credited as before when the start names %s', async (_label, sourcePostId) => {
    const { supabase } = createSupabaseMock();

    await expect(resolveSourceGenerationId(supabase, 'user-1', SOURCE_ID, { callerIsGuest: false, sourcePostId }))
      .resolves.toBe(SOURCE_ID);
  });
});

/**
 * A creation on a post of its own and in a post of several (owner, 2026-12-22: "its fine to have
 * both"). Max review of PR 1156, finding 3: the start asked the gate with no post whenever the
 * creation was public, so the creation's own post answered for a remix made from the other one.
 */
describe('a source the start reached through a post of several creations', () => {
  const GROUP_POST_ID = '9a9a9a9a-1b1b-4c1c-8d1d-2e2e2e2e2e2e';
  const SOURCE = { ...PUBLIC_SOURCE, archived_at: null, moderation_removed_at: null };
  const GROUP_POST = { ...EXPOSED_POST, id: GROUP_POST_ID, generation_id: null };
  const HELD = [{ id: 'media-row-1', post_id: GROUP_POST_ID, generation_id: SOURCE_ID }];
  /** The creation's own post offers its recipe free, and the caller never claimed it. */
  const OWN_RECIPE_UNCLAIMED = [{ ...PUBLISHED_RECIPE, access_mode: 'free' }];

  function start(rows: Parameters<typeof createSupabaseMock>[0], sourcePostId: string | null) {
    const { supabase } = createSupabaseMock({ generation: SOURCE, posts: [EXPOSED_POST, GROUP_POST], postMedia: HELD, ...rows });
    return resolveSourceGenerationId(supabase, 'user-1', SOURCE_ID, { callerIsGuest: false, sourcePostId });
  }

  it('asks the post the start names, so the run keeps its source', async () => {
    await expect(start({ recipes: OWN_RECIPE_UNCLAIMED }, GROUP_POST_ID)).resolves.toBe(SOURCE_ID);
  });

  it('still asks the creation\u2019s own post for a start that names it, or names none', async () => {
    await expect(start({ recipes: OWN_RECIPE_UNCLAIMED }, EXPOSED_POST.id)).resolves.toBeNull();
    await expect(start({ recipes: OWN_RECIPE_UNCLAIMED }, null)).resolves.toBeNull();
    await expect(start({}, null)).resolves.toBe(SOURCE_ID);
  });

  it('records no remix through a post that does not hold the creation', async () => {
    await expect(start({ recipes: OWN_RECIPE_UNCLAIMED, postMedia: [] }, GROUP_POST_ID)).resolves.toBeNull();
  });

  // A creation that is on no post of its own is reached only through the post of several, as a
  // link-only one is through its link: that post made private refuses the start in the same words.
  it('refuses the start from a post of several made private or archived, as from a link that ended', async () => {
    const notPublic = { ...SOURCE, is_public: false };
    const refused = { name: 'SourceGenerationValidationError', status: 400, message: SOURCE_NOT_FOUND };
    const from = (groupPost: Row) => start({ generation: notPublic, posts: [groupPost] }, GROUP_POST_ID);
    await expect(from(GROUP_POST)).resolves.toBe(SOURCE_ID);
    await expect(from({ ...GROUP_POST, visibility: 'private' })).rejects.toMatchObject(refused);
    await expect(from({ ...GROUP_POST, archived_at: '2026-12-22T00:00:00Z' })).rejects.toMatchObject(refused);
  });
});

describe('the post id a start names', () => {
  it('is read as a trimmed, lower-case uuid, and anything else as none', () => {
    expect(readSourcePostId(' 7A1B2C3D-4E5F-4A6B-8C7D-0E1F2A3B4C5D ')).toBe('7a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d');
    for (const none of [undefined, null, '', '   ', 'post-1', 42, {}, ['7a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d']]) {
      expect(readSourcePostId(none)).toBeNull();
    }
  });
});
