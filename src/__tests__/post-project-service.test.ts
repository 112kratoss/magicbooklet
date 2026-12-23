import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createStoredRows } from '@/__tests__/fixtures/stored-rows';
import { updatePostProjectForRoute, type ProjectEditDependencies } from '@/lib/post-project-service';
import type { ProjectItemInput } from '@/lib/post-resource-bundles-server';
import type { PostResourceBundleInput } from '@/lib/post-resource-bundles';
import { DefinitiveSupabaseMutationRejection } from '@/lib/upload-byte-admission';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/backend-logger', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/backend-logger')>(),
  logBackendError: vi.fn(),
  logBackendWarning: vi.fn(),
}));
vi.mock('@/lib/backend-rate-limit', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/backend-rate-limit')>(),
  enforceBackendRateLimit: vi.fn(async () => undefined),
}));

const uuid = (letter: string) => `${letter.repeat(8)}-${letter.repeat(4)}-4${letter.repeat(3)}-8${letter.repeat(3)}-${letter.repeat(12)}`;
const OWNER = '11111111-1111-4111-8111-111111111111';
const PROJECT = '99999999-9999-4999-8999-999999999999';
const [CUT, ROW_A, ROW_B] = ['c', 'a', 'b'].map((letter) => uuid(letter)) as [string, string, string];
const [GEN_A, GEN_B, GEN_NEW] = ['d', 'e', 'f'].map((letter) => uuid(letter)) as [string, string, string];

type Row = Record<string, unknown>;

function mediaRow(id: string, key: string, overrides: Row = {}): Row {
  return {
    id, post_id: PROJECT, media_key: key, project_role: 'shot', shot_title: null, generation_id: null, media_kind: 'video',
    rendition_status: 'ready', ...overrides,
  };
}

function setUp({ project = {}, media, dependencies = {} }: {
  project?: Row;
  media?: Row[];
  dependencies?: Partial<Record<keyof ProjectEditDependencies, unknown>>;
} = {}) {
  const stored = createStoredRows({
    posts: [{
      id: PROJECT, user_id: OWNER, is_project: true, visibility: 'private', title: 'Part 1', description: null, body: null,
      is_nsfw: false, tombstoned_at: null, review_status: 'visible', ...project,
    }],
    post_media: media ?? [
      mediaRow(CUT, 'final-cut', { project_role: 'final_cut' }),
      mediaRow(ROW_A, 'media-1', { generation_id: GEN_A, shot_title: 'The arrival' }),
      mediaRow(ROW_B, 'media-2', { generation_id: GEN_B }),
    ],
    generations: [GEN_A, GEN_B].map((id) => ({
      id, model: 'kling-4.0', prompt: `prompt of ${id}`, template_run_id: null, template_run_step_id: null,
    })),
    post_resource_bundles: [{
      post_id: PROJECT,
      resource_items: [
        { type: 'prompt', textContent: 'the stored prompt of the first shot', scope: { kind: 'media', mediaKeys: ['media-1'] } },
      ],
    }],
  });

  const copied: string[] = [];
  const removed: string[] = [];
  const bucket = {
    info: async () => ({ data: { cacheControl: 'no-cache', contentType: 'image/png' }, error: null }),
    download: async () => ({ data: new Blob(['bytes'], { type: 'image/png' }), error: null }),
    upload: async (path: string) => { copied.push(path); return { data: {}, error: null }; },
    remove: async (paths: string[]) => { removed.push(...paths); return { data: [], error: null }; },
  };
  const saves: Array<{ items: ProjectItemInput[]; bundle?: PostResourceBundleInput; patch?: Row; baseMediaIds?: string[] }> = [];
  const mocks = {
    checkPostContent: vi.fn(async () => ({ sexual: false, minors: false, checked: true, configured: true })),
    createPostMediaPreview: vi.fn(async () => null),
    invalidateShowcaseFeedAndRefreshPostPages: vi.fn(async () => undefined),
    invalidateShowcaseFeedCache: vi.fn(),
    removeQueuedPostMediaPublicCopies: vi.fn(async () => undefined),
    replacePostSourceTools: vi.fn(async () => undefined),
    resolveCreationItemsForPost: vi.fn(async ({ generationIds }: { generationIds: string[] }) => ({
      ok: true,
      items: generationIds.map((generationId) => ({
        source: 'creation', mediaKey: 'media-1', generationId, bucket: 'generated_images', filePath: `${OWNER}/${generationId}.png`,
        originalName: `${generationId}.png`, contentType: 'image/png', width: 1024, height: 576, poster: null,
      })),
      models: generationIds.map(() => 'nano-banana-2'),
      modelLabels: generationIds.map(() => 'Nano Banana 2.0'),
      prompts: generationIds.map((id) => `prompt of ${id}`),
      moderationTexts: generationIds.map((id) => `prompt of ${id}`),
      isNsfw: false,
    })),
    savePostProjectAtomically: vi.fn(async (save: (typeof saves)[number]) => {
      saves.push(save);
      return {
        postId: PROJECT, visibility: String(project.visibility ?? 'private'), bundleId: null, bundleStatus: 'draft', mediaIds: [CUT, ROW_B, ROW_A],
      };
    }),
    secureNsfwPostMedia: vi.fn(async () => new Map()),
    syncPostMediaPublicCopies: vi.fn(async () => undefined),
    wakeMediaPreviewRepair: vi.fn(async () => 'answered'),
  };
  const resolved = { ...mocks, ...(dependencies as Partial<typeof mocks>) };
  const behindAnswer: Array<() => Promise<unknown>> = [];
  const save = (
    body: Row,
    options: { ownerUserId?: string; postId?: string; held?: boolean } = {},
  ) => updatePostProjectForRoute({
    adminSupabase: Object.assign(stored.client, { storage: { from: () => bucket } }) as unknown as SupabaseClient,
    ownerUserId: options.ownerUserId ?? OWNER,
    postId: options.postId ?? PROJECT,
    body: { baseMediaIds: [CUT, ROW_A, ROW_B], finalCut: 'keep', ...body },
    dependencies: resolved as unknown as ProjectEditDependencies,
    ...(options.held ? { runAfterResponse: (task: () => Promise<unknown>) => { behindAnswer.push(task); } } : {}),
  });
  /** What a `held` save left to do once it had answered. */
  const settle = async () => { for (const task of behindAnswer.splice(0)) await task(); };
  return { save, saves, resolved, copied, removed, settle };
}

const KEPT = [{ mediaId: ROW_A, title: 'The arrival' }, { mediaId: ROW_B, title: null }];

beforeEach(() => vi.clearAllMocks());

describe('what a project holds, changed in place', () => {
  it('keeps the rows it is told to, in the order and under the titles sent, and copies nothing', async () => {
    const { save, saves, copied, resolved } = setUp();
    const result = await save({ shots: [{ mediaId: ROW_B, title: ' The  fight ' }, { mediaId: ROW_A, title: 'The arrival' }] });
    // With the rows as they now stand, which the next save is based on.
    expect(result).toMatchObject({
      ok: true,
      body: { success: true, postId: PROJECT, visibility: 'private', showcasePath: null, mediaIds: [CUT, ROW_B, ROW_A], isNsfw: false },
    });
    expect(saves[0]).toMatchObject({
      baseMediaIds: [CUT, ROW_A, ROW_B],
      patch: {},
      items: [
        { id: CUT, projectRole: 'final_cut', shotTitle: null },
        { id: ROW_B, projectRole: 'shot', shotTitle: 'The fight' },
        { id: ROW_A, projectRole: 'shot', shotTitle: 'The arrival' },
      ],
    });
    expect(copied).toEqual([]);
    expect(resolved.resolveCreationItemsForPost).not.toHaveBeenCalled();
  });

  it('builds the recipe again: each shot’s exact prompt, under its new place and title', async () => {
    const { save, saves } = setUp();
    await save({ shots: [{ mediaId: ROW_B, title: 'The fight' }, { mediaId: ROW_A, title: null }] });
    const { bundle } = saves[0]!;
    expect(bundle).toMatchObject({ accessMode: 'free', resources: { allowRemix: true } });
    expect(bundle!.resources!.items!.map((item) => [item.title, item.textContent, item.scope])).toEqual([
      ['Shot 1 · The fight · Kling 4.0', `prompt of ${GEN_B}`, { kind: 'media', mediaKeys: ['media-2'] }],
      ['Shot 2 · Kling 4.0', `prompt of ${GEN_A}`, { kind: 'media', mediaKeys: ['media-1'] }],
    ]);
  });

  it('keeps the prompt of a shot whose creation was deleted', async () => {
    const { save, saves } = setUp({ media: [mediaRow(ROW_A, 'media-1', { shot_title: 'The arrival' })] });
    await save({ baseMediaIds: [ROW_A], shots: [{ mediaId: ROW_A, title: 'The arrival' }] });
    expect(saves[0]!.bundle!.resources!.items).toEqual([
      expect.objectContaining({ title: 'Shot 1 · The arrival', textContent: 'the stored prompt of the first shot' }),
    ]);
  });

  it('takes the final cut off, or puts a staged file in its place under a key of its own', async () => {
    const without = setUp();
    await without.save({ shots: KEPT, finalCut: null });
    expect(without.saves[0]!.items.map((item) => item.projectRole)).toEqual(['shot', 'shot']);

    const other = setUp();
    const notTheirs = await other.save({
      shots: KEPT,
      finalCut: { storagePath: `uploads/${uuid('7')}/cut.mp4`, originalName: 'cut.mp4', contentType: 'video/mp4' },
    });
    expect(notTheirs).toMatchObject({ ok: false, status: 400, body: { code: 'PROJECT_FINAL_CUT', field: 'finalCut' } });
    // One left out is a mistake, not a removal.
    expect(await other.save({ shots: KEPT, finalCut: undefined })).toMatchObject({ ok: false, body: { code: 'PROJECT_FINAL_CUT' } });
    expect(other.saves).toEqual([]);
  });
});

describe('a shot that is added', () => {
  it('passes a publish’s checks, gets the project’s own copy, and stands where it was put', async () => {
    const { save, saves, resolved, copied } = setUp();
    await save({ shots: [KEPT[0], { generationId: GEN_NEW.toUpperCase(), title: 'The crowd' }, KEPT[1]] });
    expect(resolved.resolveCreationItemsForPost).toHaveBeenCalledWith(expect.objectContaining({
      ownerUserId: OWNER, generationIds: [GEN_NEW], limits: expect.objectContaining({ min: 1, max: 50 }),
    }));
    const added = saves[0]!.items[2] as Extract<ProjectItemInput, { mediaKind: unknown }>;
    expect(added).toMatchObject({ projectRole: 'shot', shotTitle: 'The crowd', generationId: GEN_NEW, mediaKind: 'image' });
    // A key no file of the project has had, which is also its folder.
    expect(added.mediaKey).toMatch(/^shot-[0-9a-f]{12}$/);
    expect(copied).toEqual([`private-posts/${PROJECT}/${added.mediaKey}/${GEN_NEW}.png`]);
    expect(saves[0]!.bundle!.resources!.items![1]).toMatchObject({
      title: 'Shot 2 · The crowd · Nano Banana 2.0', textContent: `prompt of ${GEN_NEW}`, scope: { mediaKeys: [added.mediaKey] },
    });
  });

  it('counts for Made with, from every shot as they will stand', async () => {
    const { save, resolved } = setUp();
    await save({ shots: [KEPT[0], { generationId: GEN_NEW, title: null }] });
    expect(resolved.replacePostSourceTools).toHaveBeenCalledWith(expect.objectContaining({
      mediaKind: 'video',
      sourceTools: [expect.objectContaining({ modelLabel: 'Kling 4.0' }), expect.objectContaining({ modelLabel: 'Nano Banana 2.0' })],
    }));
  });

  it('is refused in the publish’s own words, naming the creation', async () => {
    const refusal = { ok: false, status: 400, body: { error: 'No.', code: 'CREATION_ITEM_NOT_FINISHED', generationId: GEN_NEW } };
    const { save, saves } = setUp({ dependencies: { resolveCreationItemsForPost: vi.fn(async () => refusal) } });
    expect(await save({ shots: [...KEPT, { generationId: GEN_NEW, title: null }] })).toEqual(refusal);
    expect(saves).toEqual([]);
  });

  it('is not one the project already holds', async () => {
    const { save, resolved } = setUp();
    expect(await save({ shots: [...KEPT, { generationId: GEN_B, title: null }] })).toMatchObject({ ok: false, status: 400, body: { code: 'PROJECT_SHOTS_COUNT' } });
    expect(resolved.resolveCreationItemsForPost).not.toHaveBeenCalled();
  });

  it('marks the project mature where the creation’s own post is, private or not', async () => {
    const { save, saves, resolved } = setUp();
    const answer = await resolved.resolveCreationItemsForPost({ generationIds: [GEN_NEW] });
    resolved.resolveCreationItemsForPost.mockResolvedValueOnce({ ...answer, isNsfw: true });
    // The answer says so: the editor's words, saved next, must not take the cover off again.
    expect(await save({ shots: [...KEPT, { generationId: GEN_NEW, title: null }] })).toMatchObject({ ok: true, body: { isNsfw: true } });
    expect(saves[0]!.patch).toEqual({ is_nsfw: true });
    expect(resolved.secureNsfwPostMedia).toHaveBeenCalledTimes(1);
  });
});

describe('a project others can open', () => {
  const shown = { project: { visibility: 'unlisted' } };
  const withNew = { shots: [...KEPT, { generationId: GEN_NEW, title: 'The crowd' }] };

  it('has what is new in it read with its own words', async () => {
    const { save, resolved } = setUp(shown);
    expect(await save(withNew)).toMatchObject({ ok: true, body: { showcasePath: `/showcase/${PROJECT}` } });
    expect(resolved.checkPostContent).toHaveBeenCalledWith(expect.objectContaining({
      texts: ['Part 1', null, null, `prompt of ${GEN_NEW}`, 'The crowd'], minorsOnly: false,
    }));
  });

  it('is not read again for a new order', async () => {
    const { save, resolved, saves } = setUp(shown);
    await save({ shots: [KEPT[1], KEPT[0]] });
    expect(resolved.checkPostContent).not.toHaveBeenCalled();
    expect(saves).toHaveLength(1);
  });

  it('keeps what it had when a shot is refused, with nothing copied', async () => {
    const minors = vi.fn(async () => ({ sexual: true, minors: true, checked: true, configured: true }));
    const { save, saves, copied } = setUp({ ...shown, dependencies: { checkPostContent: minors } });
    expect(await save(withNew)).toMatchObject({ ok: false, status: 400 });
    expect(saves).toEqual([]);
    expect(copied).toEqual([]);
  });

  it('refuses a title no public post could have, whether or not its shot has a prompt', async () => {
    const { save, saves } = setUp(shown);
    const result = await save({ shots: [KEPT[0], { mediaId: ROW_B, title: 'go kill yourself' }] });
    expect(result).toMatchObject({ ok: false, status: 400, body: { field: 'shotTitles' } });
    expect(saves).toEqual([]);
  });

  it('is covered when what was added is rated sexual', async () => {
    const sexual = vi.fn(async () => ({ sexual: true, minors: false, checked: true, configured: true }));
    const { save, saves } = setUp({ ...shown, dependencies: { checkPostContent: sexual } });
    await save(withNew);
    expect(saves[0]!.patch).toEqual({ is_nsfw: true });
  });

  // It was on show without a cover: a cached page must not serve it once more.
  it('drops every cached page at once when a shot covers it, and makes no public copies', async () => {
    const sexual = vi.fn(async () => ({ sexual: true, minors: false, checked: true, configured: true }));
    const { save, resolved } = setUp({ project: { visibility: 'public' }, dependencies: { checkPostContent: sexual } });
    await save(withNew);
    expect(resolved.invalidateShowcaseFeedCache).toHaveBeenCalledTimes(1);
    expect(resolved.invalidateShowcaseFeedAndRefreshPostPages).not.toHaveBeenCalled();
    expect(resolved.syncPostMediaPublicCopies).not.toHaveBeenCalled();
  });

  it('has its own page drawn again at once, where its editor goes back to, and takes nothing out of view', async () => {
    const { save, resolved } = setUp({ project: { visibility: 'public' } });
    await save(withNew);
    expect(resolved.invalidateShowcaseFeedCache).not.toHaveBeenCalled();
    expect(resolved.invalidateShowcaseFeedAndRefreshPostPages).toHaveBeenCalledWith(expect.anything(), expect.not.objectContaining({ mediaRemoved: true }));
    expect(resolved.invalidateShowcaseFeedAndRefreshPostPages).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ authorReturnsToPage: true }));
    expect(resolved.syncPostMediaPublicCopies).toHaveBeenCalledWith(expect.anything(), PROJECT);
  });

  it('takes a removed shot’s public copy back before it answers, and refreshes the pages that drew it', async () => {
    const { save, resolved } = setUp(shown);
    await save({ shots: [KEPT[0]] });
    expect(resolved.removeQueuedPostMediaPublicCopies).toHaveBeenCalledWith(expect.anything(), { postId: PROJECT });
    expect(resolved.invalidateShowcaseFeedAndRefreshPostPages).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      postId: PROJECT, creatorId: OWNER, mediaRemoved: true,
    }));
  });
});

// The final cut has no picture and no feed copy until the repair sweep makes them, and a shot that
// comes to lead the project was last in that queue until now.
describe('a clip that comes to lead the project', () => {
  const shots = [{ mediaId: ROW_A, title: 'The arrival' }, { mediaId: ROW_B, title: null }];
  const wakes = async (options: Parameters<typeof setUp>[0], body: Row) => {
    const { save, settle, resolved } = setUp(options);
    expect(await save(body, { held: true })).toMatchObject({ ok: true });
    expect(resolved.wakeMediaPreviewRepair).not.toHaveBeenCalled();
    await settle();
    return resolved.wakeMediaPreviewRepair.mock.calls.length;
  };
  const media = (status: string) => [
    mediaRow(CUT, 'final-cut', { project_role: 'final_cut', rendition_status: 'ready' }),
    mediaRow(ROW_A, 'media-1', { generation_id: GEN_A, rendition_status: status }),
    mediaRow(ROW_B, 'media-2', { generation_id: GEN_B, rendition_status: status }),
  ];

  it('has the sweep started for it behind the answer, on a private project too', async () => {
    expect(await wakes({ media: media('pending') }, { shots, finalCut: null })).toBe(1);
    expect(await wakes({ media: media('pending'), project: { visibility: 'public' } }, { shots, finalCut: null })).toBe(1);
  });

  it('starts nothing for one that has its copy, for a cut that stays, or for a picture', async () => {
    expect(await wakes({ media: media('ready') }, { shots, finalCut: null })).toBe(0);
    expect(await wakes({ media: media('pending') }, { shots: [...shots].reverse() })).toBe(0);
    // The new shot here is a picture.
    expect(await wakes({ media: media('pending') }, { shots: [{ generationId: GEN_NEW, title: null }], finalCut: null })).toBe(0);
  });
});

describe('a save that is not for this project as it stands', () => {
  const changed = { ok: false, status: 409, body: { code: 'PROJECT_CHANGED' } };

  // A private project's new shots are not read as a post on show is. One opened up while they were
  // being copied would have shown them unread.
  it('is written only while the project is private, where nothing new in it was checked', async () => {
    const own = setUp();
    await own.save({ shots: [...KEPT, { generationId: GEN_NEW, title: null }] });
    expect(own.resolved.checkPostContent).not.toHaveBeenCalled();
    expect(own.saves[0]).toMatchObject({ onlyWhilePrivate: true });
    const shared = setUp({ project: { visibility: 'unlisted' } });
    await shared.save({ shots: [...KEPT, { generationId: GEN_NEW, title: null }] });
    expect(shared.saves[0]).toMatchObject({ onlyWhilePrivate: false });
  });

  it('is refused when the editor read an older one, before anything is copied', async () => {
    const { save, saves, copied } = setUp();
    expect(await save({ baseMediaIds: [CUT, ROW_A], shots: [KEPT[0]] })).toMatchObject(changed);
    expect(await save({ baseMediaIds: undefined, shots: KEPT })).toMatchObject(changed);
    expect(await save({ shots: [{ mediaId: uuid('7'), title: null }] })).toMatchObject(changed);
    // The final cut is no shot.
    expect(await save({ shots: [{ mediaId: CUT, title: null }] })).toMatchObject(changed);
    expect(saves).toEqual([]);
    expect(copied).toEqual([]);
  });

  it('is refused by the database when another one got there first, and its files are taken back', async () => {
    const { save, copied, removed } = setUp({
      dependencies: {
        savePostProjectAtomically: vi.fn(async () => { throw new DefinitiveSupabaseMutationRejection({ message: 'PROJECT_CHANGED', code: 'P0001' }, 400); }),
      },
    });
    expect(await save({ shots: [...KEPT, { generationId: GEN_NEW, title: null }] })).toMatchObject(changed);
    expect(copied).toHaveLength(1);
    expect(removed).toEqual(copied);
  });

  it('keeps its files when nobody knows whether it was saved', async () => {
    const { save, copied, removed } = setUp({
      dependencies: { savePostProjectAtomically: vi.fn(async () => { throw new Error('fetch failed'); }) },
    });
    expect(await save({ shots: [...KEPT, { generationId: GEN_NEW, title: null }] })).toMatchObject({ ok: false, status: 500 });
    expect(copied).toHaveLength(1);
    expect(removed).toEqual([]);
  });

  it('finds no project in someone else’s, an ordinary post, or a post that is not there', async () => {
    const notFound = { ok: false, status: 404 };
    expect(await setUp().save({ shots: KEPT }, { ownerUserId: uuid('7') })).toMatchObject(notFound);
    expect(await setUp({ project: { is_project: false } }).save({ shots: KEPT })).toMatchObject(notFound);
    expect(await setUp().save({ shots: KEPT }, { postId: 'nope' })).toMatchObject(notFound);
  });

  it('leaves a project moderation holds, and a deleted one, alone', async () => {
    expect(await setUp({ project: { review_status: 'hidden' } }).save({ shots: KEPT })).toMatchObject({ ok: false, status: 409 });
    expect(await setUp({ project: { tombstoned_at: '2026-12-23' } }).save({ shots: KEPT })).toMatchObject({ ok: false, status: 409, body: { code: 'POST_DELETED' } });
  });
});

describe('a request that is no project', () => {
  it('is refused for its shots', async () => {
    const { save, saves } = setUp();
    const refused = { ok: false, status: 400, body: { code: 'PROJECT_SHOTS_COUNT' } };
    const many = Array.from({ length: 51 }, () => ({ mediaId: ROW_A, title: null }));
    for (const shots of [undefined, [], many, [KEPT[0], KEPT[0]], [null], [{ title: 'no id' }], [{ mediaId: 'nope' }]]) {
      expect(await save({ shots })).toMatchObject(refused);
    }
    expect(saves).toEqual([]);
  });

  it('is refused for a title that is too long', async () => {
    const { save } = setUp();
    expect(await save({ shots: [{ mediaId: ROW_A, title: 'x'.repeat(81) }] })).toMatchObject({ ok: false, status: 400, body: { code: 'PROJECT_SHOT_TITLE' } });
  });
});
