import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import mobileApiContract from '../../contracts/mobile-api-v1.json';
import {
  createOwnerPostForRoute,
  postIdForCreateKey,
  readPostCreateIdempotencyKey,
} from '@/lib/post-create-route-service';
import type { PostCreationSubmission } from '@/lib/post-creation-submission-service';
import type { SourceToolOption } from '@/lib/source-tools';

const sourceToolCatalog: SourceToolOption[] = [
  { slug: 'magicbooklet', label: 'magicbooklet', models: [], supportedMediaKinds: ['image', 'video'] },
];

function createRateLimitClient(options?: { rateLimited?: boolean; rpcError?: Error | null }) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const client = {
    rpc(name: string, args: Record<string, unknown>) {
      calls.push({ name, args });
      return Promise.resolve({
        data: {
          allowed: !options?.rateLimited,
          limit: 60,
          remaining: options?.rateLimited ? 0 : 59,
          retryAfterSeconds: options?.rateLimited ? 37 : 0,
          resetAt: '2026-06-23T06:30:00.000Z',
        },
        error: options?.rpcError ?? null,
      });
    },
  };

  return {
    calls,
    client: client as unknown as SupabaseClient,
  };
}

describe('createOwnerPostForRoute', () => {
  it('rate limits before parsing form data or publishing posts', async () => {
    const admin = createRateLimitClient({ rateLimited: true });
    const readFormData = vi.fn(async () => new FormData());
    const listSourceToolsCatalog = vi.fn(async () => sourceToolCatalog);
    const preparePostCreationSubmission = vi.fn();
    const publishPreparedPost = vi.fn();

    const result = await createOwnerPostForRoute({
      adminSupabase: admin.client,
      ownerUserId: 'user-1',
      readFormData,
      createPostId: () => 'post-1',
      dependencies: {
        listSourceToolsCatalog,
        preparePostCreationSubmission,
        publishPreparedPost,
      },
    });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('Expected a rate-limit error');
    expect(result).toHaveProperty('rateLimitError');
    expect(result.status).toBe(429);
    expect(admin.calls).toEqual([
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
    expect(readFormData).not.toHaveBeenCalled();
    expect(listSourceToolsCatalog).not.toHaveBeenCalled();
    expect(preparePostCreationSubmission).not.toHaveBeenCalled();
    expect(publishPreparedPost).not.toHaveBeenCalled();
  });

  // Max review of PR 1156: no test sent `generationIds` through this route, and the creations'
  // prompts and mature mark, read by the resolution for the content check (finding 1), were
  // dropped here before the submission was prepared, so a real publish checked the title alone.
  describe('a post of several creations', () => {
    const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const form = (ids: unknown) => {
      const formData = new FormData();
      formData.set('generationIds', typeof ids === 'string' ? ids : JSON.stringify(ids));
      formData.set('title', 'Two takes');
      return formData;
    };
    const resolution = {
      ok: true as const,
      items: [
        { source: 'creation' as const, mediaKey: 'media-1', generationId: A },
        { source: 'creation' as const, mediaKey: 'media-2', generationId: B },
      ],
      sourceTools: [{ slug: 'magicbooklet', label: 'Magic Booklet', models: ['Kling 4.0'] }],
      resourceBundle: { accessMode: 'free' },
      modelLabels: ['Kling 4.0', 'Nano Banana 2.0'],
      moderationTexts: ['the first creation’s prompt', 'the second creation’s prompt'],
      isNsfw: true,
    };

    it('hands the submission everything the resolution read: items, Made with, recipe, prompts and the mature mark', async () => {
      const admin = createRateLimitClient();
      const resolveCreationItemsForPost = vi.fn(async () => resolution);
      const preparePostCreationSubmission = vi.fn(async () => ({ ok: true as const, submission: {} as PostCreationSubmission }));
      const publishPreparedPost = vi.fn(async () => ({ ok: true as const, body: { success: true } }));

      const result = await createOwnerPostForRoute({
        adminSupabase: admin.client,
        ownerUserId: 'user-1',
        readFormData: async () => form([A, B]),
        createPostId: () => 'post-1',
        dependencies: {
          listSourceToolsCatalog: async () => sourceToolCatalog,
          resolveCreationItemsForPost: resolveCreationItemsForPost as never,
          preparePostCreationSubmission: preparePostCreationSubmission as never,
          publishPreparedPost: publishPreparedPost as never,
        },
      });

      expect(result.ok).toBe(true);
      expect(resolveCreationItemsForPost).toHaveBeenCalledWith({ adminSupabase: admin.client, ownerUserId: 'user-1', generationIds: [A, B] });
      expect(preparePostCreationSubmission).toHaveBeenCalledWith(expect.objectContaining({
        userId: 'user-1',
        creationPost: {
          items: resolution.items,
          sourceTools: resolution.sourceTools,
          resourceBundle: resolution.resourceBundle,
          moderationTexts: resolution.moderationTexts,
          isNsfw: true,
        },
      }));
      expect(publishPreparedPost).toHaveBeenCalledTimes(1);
    });

    it('answers the resolution’s refusal and prepares nothing', async () => {
      const admin = createRateLimitClient();
      const refusal = { ok: false as const, status: 400 as const, body: { error: 'Refused.', code: 'CREATION_ITEM_NEEDS_PAID_RECIPE' } };
      const preparePostCreationSubmission = vi.fn();
      const publishPreparedPost = vi.fn();
      const result = await createOwnerPostForRoute({
        adminSupabase: admin.client,
        ownerUserId: 'user-1',
        readFormData: async () => form([A, B]),
        createPostId: () => 'post-1',
        dependencies: {
          listSourceToolsCatalog: async () => sourceToolCatalog,
          resolveCreationItemsForPost: (async () => refusal) as never,
          preparePostCreationSubmission,
          publishPreparedPost,
        },
      });
      expect(result).toEqual(refusal);
      expect(preparePostCreationSubmission).not.toHaveBeenCalled();
      expect(publishPreparedPost).not.toHaveBeenCalled();
    });

    describe('made into a project', () => {
      const uploaded = { storagePath: 'uploads/user-1/cut.mp4', originalName: 'cut.mp4', contentType: 'video/mp4', durationSeconds: 177 };
      const create = async (fields: Record<string, unknown>, ids: unknown = [A]) => {
        const resolveCreationItemsForPost = vi.fn(async () => resolution);
        const preparePostCreationSubmission = vi.fn(async () => ({ ok: true as const, submission: {} as PostCreationSubmission }));
        const formData = form(ids);
        formData.set('project', 'true');
        for (const [name, value] of Object.entries(fields)) formData.set(name, typeof value === 'string' ? value : JSON.stringify(value));
        const result = await createOwnerPostForRoute({
          adminSupabase: createRateLimitClient().client,
          ownerUserId: 'user-1',
          readFormData: async () => formData,
          createPostId: () => 'post-1',
          dependencies: {
            listSourceToolsCatalog: async () => sourceToolCatalog,
            resolveCreationItemsForPost: resolveCreationItemsForPost as never,
            preparePostCreationSubmission: preparePostCreationSubmission as never,
            publishPreparedPost: (async () => ({ ok: true as const, body: { success: true } })) as never,
          },
        });
        return { result, resolveCreationItemsForPost, preparePostCreationSubmission };
      };

      it('takes one creation, asks for up to fifty, and hands on their titles and the staged final cut', async () => {
        const { result, resolveCreationItemsForPost, preparePostCreationSubmission } = await create({ shotTitles: [' The  arrival '], finalCut: uploaded });
        expect(result.ok).toBe(true);
        expect(resolveCreationItemsForPost).toHaveBeenCalledWith(expect.objectContaining({
          generationIds: [A],
          limits: expect.objectContaining({ min: 1, max: 50 }),
          projectShots: [{ index: 0, title: 'The arrival' }],
        }));
        expect(preparePostCreationSubmission).toHaveBeenCalledWith(expect.objectContaining({
          creationPost: expect.objectContaining({
            project: {
              shotTitles: ['The arrival'],
              finalCut: expect.objectContaining({ source: 'uploaded', mediaKey: 'final-cut', filePath: 'user-1/cut.mp4', durationSeconds: 177 }),
            },
          }),
        }));
      });

      it('needs neither titles nor a final cut', async () => {
        const { preparePostCreationSubmission } = await create({}, [A, B]);
        expect(preparePostCreationSubmission).toHaveBeenCalledWith(expect.objectContaining({
          creationPost: expect.objectContaining({ project: { shotTitles: [null, null], finalCut: null } }),
        }));
      });

      it('is refused in its own words before any creation is read', async () => {
        const refused = async (code: string, fields: Record<string, unknown>, ids?: unknown) => {
          const { result, resolveCreationItemsForPost } = await create(fields, ids);
          expect(result).toMatchObject({ ok: false, status: 400, body: { code } });
          expect(resolveCreationItemsForPost).not.toHaveBeenCalled();
        };
        await refused('PROJECT_SHOTS_COUNT', {}, '');
        await refused('PROJECT_SHOTS_COUNT', {}, Array.from({ length: 51 }, (_, index) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, '0')}`));
        await refused('PROJECT_SHOT_TITLE', { shotTitles: ['one', 'two'] });
        await refused('PROJECT_SHOT_TITLE', { shotTitles: ['x'.repeat(81)] });
        await refused('PROJECT_SHOT_TITLE', { shotTitles: 'not json' });
        await refused('PROJECT_FINAL_CUT', { finalCut: 'not json' });
        await refused('PROJECT_FINAL_CUT', { finalCut: { ...uploaded, storagePath: 'uploads/someone-else/cut.mp4' } });
        await refused('PROJECT_FINAL_CUT', { finalCut: { ...uploaded, contentType: 'audio/mpeg' } });
        await refused('PROJECT_FINAL_CUT', { finalCut: { ...uploaded, durationSeconds: 601 } });
      });
    });

    it('refuses a list that is no list of 2 to 5 different ids before reading any creation', async () => {
      const admin = createRateLimitClient();
      const resolveCreationItemsForPost = vi.fn();
      for (const ids of [[A], [A, A], 'not json', [A, 'nope']]) {
        const result = await createOwnerPostForRoute({
          adminSupabase: admin.client,
          ownerUserId: 'user-1',
          readFormData: async () => form(ids),
          createPostId: () => 'post-1',
          dependencies: {
            listSourceToolsCatalog: async () => sourceToolCatalog,
            resolveCreationItemsForPost: resolveCreationItemsForPost as never,
            preparePostCreationSubmission: vi.fn(),
            publishPreparedPost: vi.fn(),
          },
        });
        expect(result.ok, JSON.stringify(ids)).toBe(false);
        expect(result).toMatchObject({ status: 400, body: { code: 'CREATION_ITEMS_COUNT' } });
      }
      expect(resolveCreationItemsForPost).not.toHaveBeenCalled();
    });
  });

  it('prepares and publishes posts with a generated post id after rate limiting', async () => {
    const admin = createRateLimitClient();
    const formData = new FormData();
    const preparedSubmission = {
      submittedMediaItems: [],
      hasSubmittedMedia: false,
      body: 'A compact launch note.',
      postFormat: 'text',
      mediaMimeType: '',
      category: 'text',
      visibility: 'public',
      title: 'A compact launch note.',
      description: null,
      sourceTools: [],
      normalizedSourceTool: { label: null, slug: null },
      sourceKind: 'manual',
      resourceBundle: null,
    } satisfies PostCreationSubmission;
    const publishBody = {
      success: true,
      postId: 'post-123',
      visibility: 'public',
      isNsfw: false,
      showcasePath: '/showcase/post-123',
      ownerPath: '/post/post-123/edit',
      resourceBundlePath: '/showcase/post-123#recipe',
      resourceBundleStatus: null,
    } as const;
    const readFormData = vi.fn(async () => formData);
    const listSourceToolsCatalog = vi.fn(async () => sourceToolCatalog);
    const preparePostCreationSubmission = vi.fn(async () => ({
      ok: true as const,
      submission: preparedSubmission,
    }));
    const publishPreparedPost = vi.fn(async () => ({
      ok: true as const,
      body: publishBody,
    }));

    const result = await createOwnerPostForRoute({
      adminSupabase: admin.client,
      ownerUserId: 'user-1',
      readFormData,
      createPostId: () => 'post-123',
      dependencies: {
        listSourceToolsCatalog,
        preparePostCreationSubmission,
        publishPreparedPost,
      },
    });

    expect(result).toEqual({
      ok: true,
      body: publishBody,
    });
    expect(preparePostCreationSubmission).toHaveBeenCalledWith({
      formData,
      userId: 'user-1',
      sourceToolCatalog,
    });
    expect(publishPreparedPost).toHaveBeenCalledWith({
      adminSupabase: admin.client,
      ownerUserId: 'user-1',
      postId: 'post-123',
      submission: preparedSubmission,
    });
  });

  // Its feed copy, and an uploaded clip's picture, come from the repair sweep, which until this ran
  // only every ten minutes for a post made here.
  it('starts the repair sweep behind the answer for a post a clip leads, and for no other', async () => {
    const make = async (mediaMimeType: string, published: Record<string, unknown> = { ok: true, body: { success: true } }) => {
      const wakeMediaPreviewRepair = vi.fn(async () => 'answered');
      const behindAnswer: Array<() => Promise<unknown>> = [];
      await createOwnerPostForRoute({
        adminSupabase: createRateLimitClient().client,
        ownerUserId: 'user-1',
        readFormData: async () => new FormData(),
        createPostId: () => 'post-1',
        runAfterResponse: (task) => { behindAnswer.push(task); },
        dependencies: {
          listSourceToolsCatalog: async () => sourceToolCatalog,
          preparePostCreationSubmission: (async () => ({ ok: true, submission: { mediaMimeType } })) as never,
          publishPreparedPost: (async () => published) as never,
          wakeMediaPreviewRepair,
        },
      });
      // Never in front of the answer.
      expect(wakeMediaPreviewRepair).not.toHaveBeenCalled();
      for (const task of behindAnswer) await task();
      return wakeMediaPreviewRepair.mock.calls.length;
    };
    expect(await make('video/mp4')).toBe(1);
    expect(await make('image/png')).toBe(0);
    expect(await make('')).toBe(0);
    expect(await make('video/mp4', { ok: false, status: 500, body: { error: 'Failed to create post.' } })).toBe(0);
  });

  it('returns preparation validation failures without publishing', async () => {
    const admin = createRateLimitClient();
    const publishPreparedPost = vi.fn();

    const result = await createOwnerPostForRoute({
      adminSupabase: admin.client,
      ownerUserId: 'user-1',
      readFormData: vi.fn(async () => new FormData()),
      createPostId: () => 'post-1',
      dependencies: {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        preparePostCreationSubmission: vi.fn(async () => ({
          ok: false as const,
          status: 400 as const,
          body: { error: 'Media is required.' },
        })),
        publishPreparedPost,
      },
    });

    expect(result).toEqual({
      ok: false,
      status: 400,
      body: { error: 'Media is required.' },
    });
    expect(publishPreparedPost).not.toHaveBeenCalled();
  });

  it('maps rate limit infrastructure failures to stable post creation errors', async () => {
    const admin = createRateLimitClient({ rpcError: new Error('rpc unavailable') });

    const result = await createOwnerPostForRoute({
      adminSupabase: admin.client,
      ownerUserId: 'user-1',
      readFormData: vi.fn(async () => new FormData()),
      createPostId: () => 'post-1',
      dependencies: {
        listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
        preparePostCreationSubmission: vi.fn(),
        publishPreparedPost: vi.fn(),
      },
    });

    expect(result).toEqual({
      ok: false,
      status: 500,
      body: { error: 'Failed to create post.' },
    });
  });

  // Audit 2026-11-27, finding 4: a publish whose answer was lost and was pressed again made a
  // second post. The composer's Idempotency-Key names one create; the server derives the post's id
  // from the account and the key, claims the key before anything is written, and answers a repeat
  // with the post. These drive the real create path over an in-memory database.
  describe('with an Idempotency-Key', () => {
    const idempotency = mobileApiContract.endpoints.createPost.idempotency;
    const key = idempotency.key;
    const NOW = Date.parse('2026-11-27T10:00:00.000Z');
    const inProgress = { ok: false, status: idempotency.errors.inProgress.status, body: idempotency.errors.inProgress.response };
    const conflict = { ok: false, status: idempotency.errors.conflict.status, body: idempotency.errors.conflict.response };

    type PostRow = { id: string; user_id: string; visibility: string; is_nsfw?: boolean; post_format: string; created_at: string; tombstoned_at: string | null };
    type ClaimRow = { user_id: string; idempotency_key: string; post_id: string; claimed_at: string };

    /** Just enough of supabase-js for the create path: posts, post_media, bundles, claims and the limiter. */
    function memoryDatabase() {
      const db = {
        posts: [] as PostRow[],
        post_media: [] as Array<{ post_id: string }>,
        post_resource_bundles: [] as Array<{ post_id: string; status: string }>,
        post_create_claims: [] as ClaimRow[],
        rateLimitCalls: 0,
      };
      type Table = 'posts' | 'post_media' | 'post_resource_bundles' | 'post_create_claims';
      function query(table: Table) {
        const filters: Array<[string, unknown]> = [];
        let head = false;
        const rows = () => (db[table] as Array<Record<string, unknown>>).filter((row) => filters.every(([column, value]) => row[column] === value));
        const builder = {
          select(_columns?: string, options?: { head?: boolean }) { head = Boolean(options?.head); return builder; },
          eq(column: string, value: unknown) { filters.push([column, value]); return builder; },
          async maybeSingle() { return { data: rows()[0] ?? null, error: null }; },
          then(resolve: (value: unknown) => void) {
            resolve(head ? { count: rows().length, error: null, data: null } : { data: rows(), error: null });
          },
          async insert(row: Omit<ClaimRow, 'claimed_at'> & { claimed_at?: string }) {
            if (table === 'post_create_claims'
              && db.post_create_claims.some((claim) => claim.user_id === row.user_id && claim.idempotency_key === row.idempotency_key)) {
              return { error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
            }
            (db[table] as unknown[]).push({ claimed_at: new Date(NOW).toISOString(), ...row });
            return { error: null };
          },
          delete() {
            return {
              eq(column: string, value: unknown) {
                filters.push([column, value]);
                return this;
              },
              then(resolve: (value: unknown) => void) {
                const doomed = new Set(rows());
                (db as Record<string, unknown>)[table] = (db[table] as Array<Record<string, unknown>>).filter((row) => !doomed.has(row));
                resolve({ error: null });
              },
            };
          },
        };
        return builder;
      }
      const client = {
        from: (table: Table) => query(table),
        rpc: async () => {
          db.rateLimitCalls += 1;
          return { data: { allowed: true, limit: 60, remaining: 59, retryAfterSeconds: 0, resetAt: '2026-11-27T10:10:00.000Z' }, error: null };
        },
      };
      return { db, client: client as unknown as SupabaseClient };
    }

    function visibilityForm(visibility: 'public' | 'unlisted' | 'private' = 'public') {
      const form = new FormData();
      form.set('visibility', visibility);
      return form;
    }

    /** A publish the test lets finish when it says, writing its post as the real one does. */
    function heldPublish(database: ReturnType<typeof memoryDatabase>, outcome: 'public' | 'failed' | 'draft' = 'public') {
      let release!: () => void;
      const released = new Promise<void>((resolve) => { release = resolve; });
      const publishPreparedPost = vi.fn(async ({ postId, ownerUserId }: { postId: string; ownerUserId: string }) => {
        await released;
        if (outcome === 'failed') return { ok: false as const, status: 500 as const, body: { error: 'Failed to prepare uploaded media.' } };
        database.db.posts.push({ id: postId, user_id: ownerUserId, visibility: outcome === 'draft' ? 'private' : 'public', is_nsfw: false, post_format: 'media', created_at: new Date(NOW).toISOString(), tombstoned_at: null });
        database.db.post_media.push({ post_id: postId });
        if (outcome === 'draft') {
          return { ok: false as const, status: 500 as const, body: { error: 'Your post was saved as a private draft, but publishing failed. Open it from your posts to publish again.' } };
        }
        return { ok: true as const, body: { success: true as const, postId, visibility: 'public' as const, isNsfw: false, showcasePath: `/showcase/${postId}`, ownerPath: `/post/${postId}/edit`, resourceBundlePath: `/showcase/${postId}#recipe`, resourceBundleStatus: null } };
      });
      return { publishPreparedPost, release };
    }

    function create(database: ReturnType<typeof memoryDatabase>, publishPreparedPost: unknown, options: { userId?: string; now?: number; visibility?: 'public' | 'unlisted' | 'private' } = {}) {
      return createOwnerPostForRoute({
        adminSupabase: database.client,
        ownerUserId: options.userId ?? 'user-1',
        readFormData: async () => visibilityForm(options.visibility),
        idempotencyKey: key,
        now: () => options.now ?? NOW,
        dependencies: {
          listSourceToolsCatalog: vi.fn(async () => sourceToolCatalog),
          preparePostCreationSubmission: vi.fn(async () => ({ ok: true as const, submission: {} as PostCreationSubmission })),
          publishPreparedPost: publishPreparedPost as never,
        },
      });
    }

    async function settle() {
      for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
    }

    it('reads only a UUID as a key, and anything else as no key', () => {
      expect(readPostCreateIdempotencyKey(key)).toBe(key);
      expect(readPostCreateIdempotencyKey(` ${key.toUpperCase()} `)).toBe(key);
      for (const value of [null, '', 'mobile:abc', `${key}0`, 'post-1', '00000000-0000-0000-0000-000000000000']) {
        expect(readPostCreateIdempotencyKey(value)).toBeNull();
      }
    });

    it('never uses the key as the post id: the id is derived from the account and the key', () => {
      const id = postIdForCreateKey('user-1', key);
      expect(id).not.toBe(key);
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(postIdForCreateKey('user-1', key)).toBe(id);
      expect(postIdForCreateKey('user-2', key)).not.toBe(id);
    });

    it('makes the post once under the derived id, and answers a retry after success with it, uncounted', async () => {
      const database = memoryDatabase();
      const first = heldPublish(database);
      const pending = create(database, first.publishPreparedPost);
      first.release();
      const made = await pending;
      expect(made.ok).toBe(true);
      expect(first.publishPreparedPost).toHaveBeenCalledWith(expect.objectContaining({ postId: postIdForCreateKey('user-1', key) }));
      const countsAfterFirst = database.db.rateLimitCalls;

      const retry = heldPublish(database);
      const replay = await create(database, retry.publishPreparedPost);
      expect(replay).toEqual(made);
      expect(Object.keys((replay as { body: object }).body).sort()).toEqual(Object.keys(idempotency.replay.response).sort());
      expect(retry.publishPreparedPost).not.toHaveBeenCalled();
      expect(database.db.rateLimitCalls).toBe(countsAfterFirst);
      expect(database.db.posts).toHaveLength(1);
    });

    it('answers a retry during the media phase "in progress" and runs nothing for it', async () => {
      const database = memoryDatabase();
      const first = heldPublish(database);
      const pending = create(database, first.publishPreparedPost);
      await settle();
      expect(first.publishPreparedPost).toHaveBeenCalledTimes(1);

      const retry = heldPublish(database);
      expect(await create(database, retry.publishPreparedPost, { now: NOW + 60_000 })).toEqual(inProgress);
      expect(retry.publishPreparedPost).not.toHaveBeenCalled();

      first.release();
      expect((await pending).ok).toBe(true);
      expect(database.db.posts).toHaveLength(1);
    });

    it('lets exactly one of two simultaneous requests run', async () => {
      const database = memoryDatabase();
      const publish = heldPublish(database);
      const both = [create(database, publish.publishPreparedPost), create(database, publish.publishPreparedPost)];
      await settle();
      publish.release();
      const results = await Promise.all(both);

      expect(publish.publishPreparedPost).toHaveBeenCalledTimes(1);
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results.filter((result) => !result.ok)).toEqual([inProgress]);
      expect(database.db.posts).toHaveLength(1);
    });

    it('says the key cannot be used once its claim outlived the route, and the first attempt left nothing', async () => {
      const database = memoryDatabase();
      database.db.post_create_claims.push({ user_id: 'user-1', idempotency_key: key, post_id: postIdForCreateKey('user-1', key), claimed_at: new Date(NOW - 400_000).toISOString() });
      const retry = heldPublish(database);
      expect(await create(database, retry.publishPreparedPost)).toEqual(conflict);
      expect(retry.publishPreparedPost).not.toHaveBeenCalled();
    });

    it('lets go of its claim when its attempt made nothing, so a retry of the key can run', async () => {
      const database = memoryDatabase();
      const failed = heldPublish(database, 'failed');
      failed.release();
      expect((await create(database, failed.publishPreparedPost)).ok).toBe(false);
      expect(database.db.post_create_claims).toEqual([]);

      const retry = heldPublish(database);
      retry.release();
      expect((await create(database, retry.publishPreparedPost)).ok).toBe(true);
    });

    // A replay never changes a stored post: going public runs the content and profile checks only
    // on the ordinary publish and update paths. A draft a failed promotion left is answered
    // POST_SAVED_AS_DRAFT with the post, never the 500 again (it trapped the composer).
    it('answers a draft a failed promotion left POST_SAVED_AS_DRAFT, with the post, and leaves it private', async () => {
      const database = memoryDatabase();
      const first = heldPublish(database, 'draft');
      first.release();
      expect(await create(database, first.publishPreparedPost)).toMatchObject({ ok: false, status: 500 });
      expect(database.db.post_create_claims).toEqual([]);

      const postId = postIdForCreateKey('user-1', key);
      const rpcCallsBefore = database.db.rateLimitCalls;
      expect(await create(database, vi.fn())).toEqual({
        ok: false,
        status: idempotency.errors.savedAsDraft.status,
        body: { ...idempotency.errors.savedAsDraft.response, postId, ownerPath: `/post/${postId}/edit`, resourceBundlePath: `/post/${postId}/edit#recipe` },
      });
      expect(database.db.posts[0].visibility).toBe('private');
      // No write of any kind: not even the limiter's count.
      expect(database.db.rateLimitCalls).toBe(rpcCallsBefore);

      expect(await create(database, vi.fn(), { visibility: 'private' })).toMatchObject({ ok: true, body: { visibility: 'private' } });
    });

    // A link-only publish whose answer was lost, then the same key sent again asking for public (or
    // the reverse): a replay never changes the stored post, and its answer names the visibility the
    // post has, which is what both composers report and land on (review finding 11, 2026-12-03).
    it.each([
      ['unlisted', 'public'],
      ['public', 'unlisted'],
    ] as const)('answers a post that is %s with its own visibility when the retry asks for %s', async (stored, asked) => {
      const database = memoryDatabase();
      const first = heldPublish(database);
      first.release();
      await create(database, first.publishPreparedPost);
      database.db.posts[0].visibility = stored;
      const publish = vi.fn();

      const answer = await create(database, publish, { visibility: asked });
      expect(answer).toMatchObject({ ok: true, body: { visibility: stored } });
      if (stored === 'unlisted') {
        const documented = mobileApiContract.endpoints.createPost.sharedByLink.response;
        expect(answer.ok && answer.body).toEqual({ ...documented, postId: database.db.posts[0].id, showcasePath: `/showcase/${database.db.posts[0].id}`, ownerPath: `/post/${database.db.posts[0].id}/edit`, resourceBundlePath: `/showcase/${database.db.posts[0].id}#recipe` });
      }
      expect(database.db.posts[0].visibility).toBe(stored);
      expect(publish).not.toHaveBeenCalled();
    });

    // Its content check, or a creation of it, covered it: the composer has to hear that from a retry too.
    it('says of a post that went out covered that it is', async () => {
      const database = memoryDatabase();
      const first = heldPublish(database);
      first.release();
      await create(database, first.publishPreparedPost);
      database.db.posts[0].is_nsfw = true;
      expect(await create(database, vi.fn())).toMatchObject({ ok: true, body: { isNsfw: true } });
    });

    // A post made private, then the same key sent again asking for public: it stays private.
    it('never makes a private post public on a replay', async () => {
      const database = memoryDatabase();
      const first = heldPublish(database);
      first.release();
      await create(database, first.publishPreparedPost, { visibility: 'private' });
      database.db.posts[0].visibility = 'private';
      const rpcCallsBefore = database.db.rateLimitCalls;

      expect(await create(database, vi.fn(), { visibility: 'public' })).toMatchObject({ ok: false, status: 409, body: { code: 'POST_SAVED_AS_DRAFT' } });
      expect(database.db.posts[0].visibility).toBe('private');
      expect(database.db.rateLimitCalls).toBe(rpcCallsBefore);
    });

    it('answers "in progress" while the request holding the key is still between its media and its promotion', async () => {
      const database = memoryDatabase();
      const postId = postIdForCreateKey('user-1', key);
      database.db.posts.push({ id: postId, user_id: 'user-1', visibility: 'private', post_format: 'media', created_at: new Date(NOW).toISOString(), tombstoned_at: null });
      database.db.post_media.push({ post_id: postId });
      database.db.post_create_claims.push({ user_id: 'user-1', idempotency_key: key, post_id: postId, claimed_at: new Date(NOW - 10_000).toISOString() });
      expect(await create(database, vi.fn())).toEqual(inProgress);
      expect(database.db.posts[0].visibility).toBe('private');
    });

    it('refuses a post deleted since', async () => {
      const database = memoryDatabase();
      database.db.posts.push({ id: postIdForCreateKey('user-1', key), user_id: 'user-1', visibility: 'private', post_format: 'media', created_at: new Date(NOW - 3_600_000).toISOString(), tombstoned_at: new Date(NOW).toISOString() });
      expect(await create(database, vi.fn())).toEqual(conflict);
    });
  });
});
