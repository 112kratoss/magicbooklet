import { createHash } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createStoredRows } from '@/__tests__/fixtures/stored-rows';
import { BackendRateLimitError, enforceBackendRateLimit, POST_MUTATION_RATE_LIMIT } from '@/lib/backend-rate-limit';
import { checkPostContent } from '@/lib/post-content-moderation';
import { updatePostProjectForRoute, updateProjectWordsForRoute, type ProjectEditDependencies } from '@/lib/post-project-service';
import type { ProjectItemInput } from '@/lib/post-resource-bundles-server';
import type { PostResourceBundleInput } from '@/lib/post-resource-bundles';
import { DefinitiveSupabaseMutationRejection } from '@/lib/upload-byte-admission';

import mobileApiContract from '../../contracts/mobile-api-v1.json';

const uploads = vi.hoisted(() => ({ finalize: vi.fn() }));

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
vi.mock('@/lib/upload-finalization', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/upload-finalization')>(),
  finalizeUploadForConsumption: uploads.finalize,
}));
vi.mock('@/lib/media-upload-intents', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/media-upload-intents')>(),
  markMediaUploadIntentsConsumed: vi.fn(async () => undefined),
}));

const uuid = (letter: string) => `${letter.repeat(8)}-${letter.repeat(4)}-4${letter.repeat(3)}-8${letter.repeat(3)}-${letter.repeat(12)}`;
const OWNER = '11111111-1111-4111-8111-111111111111';
const PROJECT = '99999999-9999-4999-8999-999999999999';
const [CUT, ROW_A, ROW_B] = ['c', 'a', 'b'].map((letter) => uuid(letter)) as [string, string, string];
const [GEN_A, GEN_B, GEN_NEW] = ['d', 'e', 'f'].map((letter) => uuid(letter)) as [string, string, string];

type Row = Record<string, unknown>;
type Save = Parameters<NonNullable<ProjectEditDependencies['savePostProjectAtomically']>>[0];

function mediaRow(id: string, key: string, overrides: Row = {}): Row {
  return {
    id, post_id: PROJECT, media_key: key, project_role: 'shot', shot_title: null, generation_id: null, media_kind: 'video',
    rendition_status: 'ready', ...overrides,
  };
}

const ROWS = () => [
  mediaRow(CUT, 'final-cut', { project_role: 'final_cut' }),
  mediaRow(ROW_A, 'media-1', { generation_id: GEN_A, shot_title: 'The arrival' }),
  mediaRow(ROW_B, 'media-2', { generation_id: GEN_B }),
];
const creation = (id: string, overrides: Row = {}): Row => ({
  id, model: 'kling-4.0', prompt: `prompt of ${id}`, template_run_id: null, template_run_step_id: null, moderation_removed_at: null, ...overrides,
});
const STORED_RECIPE = {
  post_id: PROJECT,
  preview_text: 'The recipe holds every shot’s exact prompt, and Remix comes with it.',
  allow_remix: true,
  access_mode: 'free',
  status: 'published',
  retired_at: null,
  resource_items: [
    { id: 'a', type: 'prompt', title: 'Shot 1 · The arrival · Kling 4.0', textContent: 'the stored prompt of the first shot', scope: { kind: 'media', mediaKeys: ['media-1'] }, sortOrder: 0 },
    { id: 'b', type: 'prompt', title: 'Shot 2 · Kling 4.0', textContent: `prompt of ${GEN_B}`, scope: { kind: 'media', mediaKeys: ['media-2'] }, sortOrder: 1 },
  ],
};

const KEPT = [{ mediaId: ROW_A, title: 'The arrival' }, { mediaId: ROW_B, title: null }];
const BASE = [{ mediaId: CUT, title: null }, ...KEPT];
const ADDED = { generationId: GEN_NEW, title: 'The crowd' };

function setUp({ project = {}, media = ROWS(), generations, ownPosts = [], tools = [], dependencies = {} }: {
  project?: Row;
  media?: Row[];
  generations?: Row[];
  ownPosts?: Row[];
  tools?: Row[];
  dependencies?: Partial<Record<keyof ProjectEditDependencies, unknown>>;
} = {}) {
  const post: Row = {
    id: PROJECT, user_id: OWNER, is_project: true, generation_id: null, visibility: 'private', title: 'Part 1', description: null, body: null,
    post_format: 'media', is_nsfw: false, remixes_allowed: true, archived_at: null, tombstoned_at: null, review_status: 'visible', ...project,
  };
  const calls: string[] = [];
  const stored = createStoredRows({
    posts: [post, ...ownPosts],
    post_media: media,
    generations: generations ?? [creation(GEN_A), creation(GEN_B)],
    post_resource_bundles: [STORED_RECIPE],
    post_source_tools: tools,
  }, {
    complete_upload_byte_reservation_consumption: () => { calls.push('claim completed'); return true; },
    abort_upload_byte_reservation_consumption: () => { calls.push('claim given back'); return true; },
  });

  const copied: string[] = [];
  const removed: string[] = [];
  const bucket = {
    info: async () => ({ data: { cacheControl: 'no-cache', contentType: 'image/png' }, error: null }),
    download: async () => ({ data: new Blob(['bytes'], { type: 'image/png' }), error: null }),
    upload: async (path: string) => { copied.push(path); return { data: {}, error: null }; },
    copy: async (_from: string, path: string) => { copied.push(path); return { data: {}, error: null }; },
    remove: async (paths: string[]) => { removed.push(...paths); return { data: paths.map((name) => ({ name })), error: null }; },
  };
  const saves: Save[] = [];
  const mocks = {
    checkPostContent: vi.fn(async () => ({ sexual: false, minors: false, checked: true, configured: true })),
    createPostMediaPreview: vi.fn(async () => null),
    getMarketplaceQualityErrorForPostBundle: vi.fn(async () => null as string | null),
    hidePostRatedAboutMinors: vi.fn(async () => true),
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
    savePostProjectAtomically: vi.fn(async (save: Save) => {
      saves.push(save);
      return {
        postId: PROJECT,
        visibility: (save.patch?.visibility ?? post.visibility) as 'private',
        bundleId: 'bundle-1',
        bundleStatus: 'published' as const,
        mediaIds: save.items.map((item) => ('id' in item ? item.id : uuid('9'))),
        before: { visibility: post.visibility as 'private', isNsfw: post.is_nsfw === true },
      };
    }),
    secureNsfwPostMedia: vi.fn(async () => new Map()),
    syncPostMediaPublicCopies: vi.fn(async () => undefined),
    wakeMediaPreviewRepair: vi.fn(async () => 'answered'),
  };
  const resolved = { ...mocks, ...(dependencies as Partial<typeof mocks>) };
  const behindAnswer: Array<() => Promise<unknown>> = [];
  const params = (options: { ownerUserId?: string; postId?: string; held?: boolean } = {}) => ({
    adminSupabase: Object.assign(stored.client, { storage: { from: () => bucket } }) as unknown as SupabaseClient,
    ownerUserId: options.ownerUserId ?? OWNER,
    postId: options.postId ?? PROJECT,
    dependencies: resolved as unknown as ProjectEditDependencies,
    ...(options.held ? { runAfterResponse: (task: () => Promise<unknown>) => { behindAnswer.push(task); } } : {}),
  });
  /** The project's own save: all of it, as its editor holds it, with what a test changes. */
  const save = (change: Row = {}, options: Parameters<typeof params>[0] = {}) => updatePostProjectForRoute({
    ...params(options),
    body: {
      base: BASE, shots: KEPT, finalCut: { mediaId: CUT }, title: post.title, body: post.body ?? '', visibility: post.visibility,
      isNsfw: post.is_nsfw, ...change,
    },
  });
  /** An edit of the post, as an installed app and the owner's menus send it. */
  const edit = (body: Row) => updateProjectWordsForRoute({ ...params(), body });
  /** What a `held` save left to do once it had answered. */
  const settle = async () => { for (const task of behindAnswer.splice(0)) await task(); };
  return { save, edit, saves, resolved, copied, removed, settle, media, post, calls };
}

const textsRead = (mock: unknown) => (mock as { mock: { calls: Array<[{ words?: unknown; texts?: unknown; alongside?: unknown; minorsOnly?: boolean }]> } }).mock.calls.map(([call]) => call);
const databaseSays = (message: string) => new DefinitiveSupabaseMutationRejection({ message, code: 'P0001' }, 400);
const STAGED = { storagePath: `uploads/${OWNER}/cut.mp4`, originalName: 'My cut.mp4', contentType: 'video/mp4', durationSeconds: 177 };
const STAGED_KEY = `final-cut-${createHash('sha256').update(STAGED.storagePath).digest('hex').slice(0, 12)}`;

beforeEach(() => {
  vi.clearAllMocks();
  uploads.finalize.mockImplementation(async (_client: unknown, { storagePath }: { storagePath: string }) => ({
    ok: true,
    descriptor: { sizeBytes: 1_000, contentType: 'video/mp4' },
    canonicalPath: storagePath,
    reservationId: 'reservation-1',
    consumptionClaim: { uploadId: 'reservation-1', userId: OWNER, leaseId: 'lease-1', disposition: 'delete' },
  }));
});

describe('a project saved whole', () => {
  // The app's suite builds the same request with the shared rules (`project-draft.test.ts`).
  it('takes the contract’s request and answers in its shape', async () => {
    const { edit } = mobileApiContract.endpoints.createPost.project;
    const rows = { 'media-row-1': CUT, 'media-row-2': ROW_A, 'media-row-3': ROW_B, 'gen-3': GEN_NEW };
    const request = Object.entries(rows).reduce((text, [name, id]) => text.replaceAll(name, id), JSON.stringify(edit.request));
    const { save, saves } = setUp({ project: { visibility: 'public' } });
    const answer = await save(JSON.parse(request) as Row);
    if (!answer.ok) throw new Error(JSON.stringify(answer));
    expect(Object.keys(answer.body)).toEqual(Object.keys(edit.response));
    expect(answer.body).toMatchObject({ visibility: 'public', isNsfw: false, mediaIds: [CUT, ROW_A, expect.any(String), ROW_B] });
    expect(saves[0]!.patch).toMatchObject({ title: 'Part 1', body: 'How it was made.' });
  });

  it('keeps the rows it is told to, in the order and under the titles sent, and copies nothing', async () => {
    const { save, saves, copied, resolved } = setUp();
    const result = await save({ shots: [{ mediaId: ROW_B, title: ' The  fight ' }, { mediaId: ROW_A, title: 'The arrival' }] });
    expect(result).toEqual({
      ok: true,
      body: {
        success: true, postId: PROJECT, visibility: 'private', isNsfw: false, mediaIds: [CUT, ROW_B, ROW_A],
        // The one item every other read answers a project as.
        mediaItems: [{ id: CUT, mediaKey: 'final-cut' }],
        showcasePath: null, ownerPath: `/post/${PROJECT}/edit`, resourceBundlePath: `/post/${PROJECT}/edit#recipe`, resourceBundleStatus: 'published',
      },
    });
    expect(saves).toEqual([expect.objectContaining({
      // The project it was made from, which the database finds under its lock or refuses it.
      base: {
        items: [{ id: CUT, title: null }, { id: ROW_A, title: 'The arrival' }, { id: ROW_B, title: null }],
        visibility: 'private', title: 'Part 1', description: null, body: null,
      },
      items: [
        { id: CUT, projectRole: 'final_cut', shotTitle: null },
        { id: ROW_B, projectRole: 'shot', shotTitle: 'The fight' },
        { id: ROW_A, projectRole: 'shot', shotTitle: 'The arrival' },
      ],
    })]);
    expect(copied).toEqual([]);
    expect(resolved.resolveCreationItemsForPost).not.toHaveBeenCalled();
  });

  // In two requests an explicit final cut was on show until the second covered it, and a save that
  // lost its second half was half a save.
  it('writes its shots, its words, its mark and who sees it together', async () => {
    const { save, saves } = setUp({ project: { visibility: 'public', body: 'Old story', post_format: 'mixed' } });
    const answer = await save({ shots: [KEPT[1], KEPT[0]], title: ' Part 1, renamed ', body: 'How it\r\nwas made.', visibility: 'unlisted', isNsfw: true });
    expect(answer).toMatchObject({ ok: true, body: { visibility: 'unlisted', isNsfw: true, showcasePath: `/showcase/${PROJECT}` } });
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({
      patch: { title: 'Part 1, renamed', body: 'How it\nwas made.', description: null, post_format: 'mixed', visibility: 'unlisted', is_nsfw: true },
      bundle: { accessMode: 'free' },
    });
  });

  it('sends neither recipe nor files where only its words change', async () => {
    const { save, saves, resolved, copied } = setUp();
    await save({ title: 'Part 1, renamed' });
    expect(saves[0]).toMatchObject({ items: [{ id: CUT }, { id: ROW_A, shotTitle: 'The arrival' }, { id: ROW_B }] });
    expect(saves[0]).not.toHaveProperty('bundle');
    expect(copied).toEqual([]);
    expect(resolved.replacePostSourceTools).not.toHaveBeenCalled();
  });

  // The database takes no `mixed` post without a text, so the Story could be changed and never taken off.
  it('loses its Story', async () => {
    const { save, saves } = setUp({ project: { body: 'Old story', post_format: 'mixed' } });
    await save({ body: '  ' });
    expect(saves[0]!.patch).toMatchObject({ body: null, post_format: 'media' });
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

  it('keeps the prompt of a shot whose creation was deleted, and names no model for it', async () => {
    const media = [
      mediaRow(ROW_A, 'media-1', { shot_title: 'The arrival' }),
      mediaRow(ROW_B, 'media-2', { generation_id: GEN_B }),
    ];
    const { save, saves } = setUp({ media, generations: [creation(GEN_B, { prompt: 'the stored prompt of the first shot' })] });
    await save({ base: KEPT, shots: [KEPT[1], KEPT[0]], finalCut: null });
    expect(saves[0]!.bundle!.resources!.items!.map((item) => [item.title, item.textContent])).toEqual([
      ['Shots 1 and 2 · Kling 4.0', 'the stored prompt of the first shot'],
    ]);
  });

  it('refuses a title that is too long, and words that were not sent', async () => {
    const { save, saves } = setUp();
    expect(await save({ title: 'x'.repeat(101) })).toMatchObject({ ok: false, status: 400, body: { field: 'title' } });
    // A word left out would be read as one taken off.
    expect(await save({ title: undefined })).toMatchObject({ ok: false, status: 400, body: { field: 'title' } });
    expect(await save({ body: null })).toMatchObject({ ok: false, status: 400, body: { field: 'body' } });
    expect(await save({ visibility: 'everyone' })).toMatchObject({ ok: false, status: 400, body: { field: 'visibility' } });
    expect(await save({ isNsfw: undefined })).toMatchObject({ ok: false, status: 400, body: { field: 'isNsfw' } });
    expect(saves).toEqual([]);
  });
});

describe('the final cut', () => {
  it('is taken off', async () => {
    const { save, saves } = setUp();
    await save({ finalCut: null });
    expect(saves[0]!.items.map((item) => item.projectRole)).toEqual(['shot', 'shot']);
  });

  it('is replaced by a staged file, first of all, under a key of its own', async () => {
    const { save, saves, copied, removed, calls } = setUp();
    expect(await save({ finalCut: STAGED })).toMatchObject({ ok: true, body: { mediaItems: [{ mediaKey: STAGED_KEY }] } });
    expect(copied).toEqual([`private-posts/${PROJECT}/${STAGED_KEY}/my-cut.mp4`]);
    expect(saves[0]!.items).toEqual([
      expect.objectContaining({
        projectRole: 'final_cut', shotTitle: null, mediaKey: STAGED_KEY, storagePath: copied[0], mediaKind: 'video', durationSeconds: 177,
      }),
      { id: ROW_A, projectRole: 'shot', shotTitle: 'The arrival' },
      { id: ROW_B, projectRole: 'shot', shotTitle: null },
    ]);
    // Its staged copy is used up once the project is saved.
    expect(calls).toEqual(['claim completed']);
    expect(removed).toEqual([`${OWNER}/cut.mp4`]);
  });

  it('is refused where the file is not theirs, is used up, or was left out', async () => {
    const { save, saves } = setUp();
    const refused = { ok: false, status: 400, body: { code: 'PROJECT_FINAL_CUT', field: 'finalCut' } };
    expect(await save({ finalCut: { ...STAGED, storagePath: `uploads/${uuid('7')}/cut.mp4` } })).toMatchObject(refused);
    // One left out is a mistake, not a removal.
    expect(await save({ finalCut: undefined })).toMatchObject(refused);
    uploads.finalize.mockResolvedValueOnce({ ok: false, status: 409, code: 'UPLOAD_NOT_READY', error: 'That upload was already used.' });
    expect(await save({ finalCut: STAGED })).toMatchObject({ ...refused, body: { ...refused.body, error: 'That upload was already used.' } });
    // A shot is no final cut.
    expect(await save({ finalCut: { mediaId: ROW_A }, shots: [KEPT[1]] })).toMatchObject({ ok: false, status: 409, body: { code: 'PROJECT_CHANGED' } });
    expect(saves).toEqual([]);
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

  it('is refused in the publish’s own words, naming the creation', async () => {
    const refusal = { ok: false, status: 400, body: { error: 'No.', code: 'CREATION_ITEM_NOT_FINISHED', generationId: GEN_NEW } };
    const { save, saves } = setUp({ dependencies: { resolveCreationItemsForPost: vi.fn(async () => refusal) } });
    expect(await save({ shots: [...KEPT, ADDED] })).toEqual(refusal);
    expect(saves).toEqual([]);
  });

  it('is not one the project already holds', async () => {
    const { save, resolved } = setUp();
    expect(await save({ shots: [...KEPT, { generationId: GEN_B, title: null }] })).toMatchObject({ ok: false, status: 400, body: { code: 'PROJECT_SHOTS_COUNT' } });
    expect(resolved.resolveCreationItemsForPost).not.toHaveBeenCalled();
  });

  it('covers the project where its creation’s own post is mature, private or not, whatever was asked', async () => {
    const { save, saves, resolved } = setUp();
    const answer = await resolved.resolveCreationItemsForPost({ generationIds: [GEN_NEW] });
    resolved.resolveCreationItemsForPost.mockResolvedValueOnce({ ...answer, isNsfw: true });
    expect(await save({ shots: [...KEPT, ADDED], isNsfw: false })).toMatchObject({ ok: true, body: { isNsfw: true } });
    expect(saves[0]!.patch).toMatchObject({ is_nsfw: true });
    expect(resolved.secureNsfwPostMedia).toHaveBeenCalledTimes(1);
  });

  // Its creation was removed by an operator while its file was being copied: the database finds it
  // under a lock, and the project is read again, which says which one it was.
  it('is refused by name when its creation is removed while the project is saved, and its file is taken back', async () => {
    const refusal = { ok: false, status: 404, body: { error: 'Gone.', code: 'CREATION_ITEM_NOT_FOUND', generationId: GEN_NEW } };
    const { save, resolved, copied, removed } = setUp({
      dependencies: { savePostProjectAtomically: vi.fn(async () => { throw databaseSays('PROJECT_CREATION_REMOVED'); }) },
    });
    const answer = await resolved.resolveCreationItemsForPost({ generationIds: [GEN_NEW] });
    resolved.resolveCreationItemsForPost.mockResolvedValueOnce(answer).mockResolvedValueOnce(refusal as never);
    expect(await save({ shots: [...KEPT, ADDED] })).toEqual(refusal);
    expect(copied).toHaveLength(1);
    expect(removed).toEqual(copied);
  });
});

describe('Made with', () => {
  const tool = (modelLabel: string, modelSlug: string): Row => ({
    post_id: PROJECT, tool_label: 'magicbooklet', tool_slug: 'magicbooklet', model_label: modelLabel, model_slug: modelSlug,
  });
  const madeWith = (mock: unknown) => (mock as { mock: { calls: Array<[{ sourceTools: Array<{ modelLabel?: string | null }> }]> } })
    .mock.calls.map(([call]) => call.sourceTools.map((entry) => entry.modelLabel));

  it('counts every shot as it will stand', async () => {
    const { save, resolved } = setUp();
    await save({ shots: [KEPT[0], { generationId: GEN_NEW, title: null }] });
    expect(resolved.replacePostSourceTools).toHaveBeenCalledWith(expect.objectContaining({ mediaKind: 'video' }));
    expect(madeWith(resolved.replacePostSourceTools)).toEqual([['Kling 4.0', 'Nano Banana 2.0']]);
  });

  // The deleted creation's own model is not known any more: Veo stood for it until this save.
  it('keeps the model of a deleted creation its shot is still in, and drops that of a shot taken out', async () => {
    const media = [mediaRow(ROW_A, 'media-1', { shot_title: 'The arrival' }), mediaRow(ROW_B, 'media-2', { generation_id: GEN_B })];
    const tools = [tool('Kling 4.0', 'kling-4.0'), tool('Veo 4', 'veo-4')];
    const project = { media, generations: [creation(GEN_B)], tools };
    const renamed = setUp(project);
    await renamed.save({ base: KEPT, shots: [KEPT[0], { mediaId: ROW_B, title: 'The fight' }], finalCut: null });
    expect(madeWith(renamed.resolved.replacePostSourceTools)).toEqual([['Kling 4.0', 'Veo 4']]);
    const without = setUp(project);
    await without.save({ base: KEPT, shots: [KEPT[0]], finalCut: null });
    expect(madeWith(without.resolved.replacePostSourceTools)).toEqual([['Veo 4']]);
  });
});

describe('a project others can open', () => {
  const shown = { project: { visibility: 'unlisted' } };
  const withNew = { shots: [...KEPT, ADDED] };
  const everything = [`prompt of ${GEN_A}`, 'The arrival', `prompt of ${GEN_B}`, null, `prompt of ${GEN_NEW}`, 'The crowd'];
  const rated = (verdict: Row) => vi.fn(async () => ({ sexual: false, minors: false, checked: true, configured: true, ...verdict }));

  it('has what is new in it read with its own words, and the rest beside them', async () => {
    const { save, resolved } = setUp(shown);
    expect(await save(withNew)).toMatchObject({ ok: true, body: { showcasePath: `/showcase/${PROJECT}` } });
    expect(textsRead(resolved.checkPostContent)).toEqual([expect.objectContaining({
      words: ['Part 1', null, null], texts: [`prompt of ${GEN_NEW}`, 'The crowd'], alongside: everything, minorsOnly: false,
    })]);
  });

  // A minor in one shot and something sexual in another are one project: a create that holds both is
  // refused, and the added half used to go live and take the whole project down at the next edit.
  it('refuses a shot that makes a pair with one already there, and stays up as it was', async () => {
    const moderate = vi.fn(async () => ({ outcome: 'allowed' as const }));
    const { save, saves, copied, resolved } = setUp({
      ...shown,
      generations: [creation(GEN_A, { prompt: 'Two kids playing hide and seek in a museum hall, warm light' }), creation(GEN_B)],
      dependencies: { checkPostContent: (params: Parameters<typeof checkPostContent>[0]) => checkPostContent(params, { moderate: moderate as never }) },
    });
    const answer = await resolved.resolveCreationItemsForPost({ generationIds: [GEN_NEW] });
    resolved.resolveCreationItemsForPost.mockResolvedValue({ ...answer, prompts: ['A marble statue of a nude woman in a museum hall'] });
    expect(await save(withNew)).toMatchObject({ ok: false, status: 400, body: { error: 'This post can’t be published on Magic Booklet.' } });
    expect(saves).toEqual([]);
    expect(copied).toEqual([]);
    expect(resolved.hidePostRatedAboutMinors).not.toHaveBeenCalled();
  });

  it('comes down only when what stands is rated so without the save', async () => {
    const { save, resolved } = setUp({ ...shown, dependencies: { checkPostContent: rated({ minors: true, sexual: true }) } });
    expect(await save({ ...withNew, title: 'Part 1, renamed' })).toMatchObject({ ok: false, status: 400 });
    expect(textsRead(resolved.checkPostContent)[1]).toMatchObject({
      words: ['Part 1', null, null], texts: [`prompt of ${GEN_A}`, 'The arrival', `prompt of ${GEN_B}`, null], minorsOnly: true,
    });
    expect(resolved.hidePostRatedAboutMinors).toHaveBeenCalledWith(expect.anything(), PROJECT, { userId: OWNER });
    // An archived one is on show to nobody.
    const archived = setUp({ project: { visibility: 'public', archived_at: '2026-12-20T00:00:00Z' }, dependencies: { checkPostContent: rated({ minors: true }) } });
    expect(await archived.save({ title: 'Part 1, renamed' })).toMatchObject({ ok: false, status: 400 });
    expect(archived.resolved.hidePostRatedAboutMinors).not.toHaveBeenCalled();
  });

  it('is read for its words when they change, and not at all for a new order', async () => {
    const renamed = setUp(shown);
    await renamed.save({ title: 'Part 1, renamed' });
    expect(textsRead(renamed.resolved.checkPostContent)).toEqual([expect.objectContaining({ words: ['Part 1, renamed', null, null], texts: [] })]);
    const reordered = setUp(shown);
    await reordered.save({ shots: [KEPT[1], KEPT[0]] });
    expect(reordered.resolved.checkPostContent).not.toHaveBeenCalled();
    expect(reordered.saves).toHaveLength(1);
  });

  it('refuses a title no public post could have, whether or not its shot has a prompt', async () => {
    const { save, saves } = setUp(shown);
    expect(await save({ shots: [KEPT[0], { mediaId: ROW_B, title: 'go kill yourself' }] })).toMatchObject({ ok: false, status: 400, body: { field: 'shotTitles' } });
    expect(await save({ title: 'go kill yourself' })).toMatchObject({ ok: false, status: 400, body: { field: 'title' } });
    expect(saves).toEqual([]);
    // Nor a prompt, which anyone can take with the recipe.
    const prompted = setUp({ ...shown, generations: [creation(GEN_A, { prompt: 'go kill yourself' }), creation(GEN_B)] });
    expect(await prompted.save({ title: 'Part 1, renamed' })).toMatchObject({ ok: false, status: 400 });
    expect(prompted.saves).toEqual([]);
  });

  it('is held to the listing rules while it is public, with the recipe it will have', async () => {
    const quality = vi.fn(async () => 'Give it a real title.');
    const { save, saves } = setUp({ project: { visibility: 'public' }, dependencies: { getMarketplaceQualityErrorForPostBundle: quality } });
    expect(await save(withNew)).toMatchObject({ ok: false, status: 400, body: { error: 'Give it a real title.' } });
    expect(quality).toHaveBeenCalledWith(expect.objectContaining({
      ownerUserId: OWNER,
      post: expect.objectContaining({ title: 'Part 1', visibility: 'public', hasMedia: true }),
      bundle: expect.objectContaining({ accessMode: 'free' }),
    }));
    expect(saves).toEqual([]);
    // One shared by link is listed nowhere.
    const linked = setUp({ ...shown, dependencies: { getMarketplaceQualityErrorForPostBundle: quality } });
    expect(await linked.save(withNew)).toMatchObject({ ok: true });
  });

  it('is not made public from a link with a creation an operator removed', async () => {
    const { save, saves } = setUp({ ...shown, generations: [creation(GEN_A), creation(GEN_B, { moderation_removed_at: '2026-12-20T00:00:00Z' })] });
    expect(await save({ visibility: 'public' })).toMatchObject({ ok: false, status: 400, body: { code: 'CREATION_TAKEN_DOWN_ELSEWHERE' } });
    expect(saves).toEqual([]);
  });

  it('is covered when what was added is rated sexual, once all of it was read for minors, and says so', async () => {
    const { save, saves, resolved } = setUp({ ...shown, dependencies: { checkPostContent: rated({ sexual: true }) } });
    expect(await save(withNew)).toMatchObject({ ok: true, body: { isNsfw: true } });
    expect(textsRead(resolved.checkPostContent)).toEqual([
      expect.objectContaining({ texts: [`prompt of ${GEN_NEW}`, 'The crowd'], minorsOnly: false }),
      expect.objectContaining({ texts: everything, minorsOnly: true }),
    ]);
    expect(saves[0]!.patch).toMatchObject({ is_nsfw: true });
    expect(resolved.secureNsfwPostMedia).toHaveBeenCalledTimes(1);
  });

  // Second review, finding 1: the word gate knows no child in "seven candles", and OpenAI was asked
  // about the new shot alone. The same two shots were refused in one save, and on a mature project.
  it('is refused when what was added is sexual and what stands there is about a child', async () => {
    const moderate = vi.fn(async ({ prompts, mode }: { prompts: string[]; mode: string }) => {
      const pair = prompts.some((text) => text.includes('seven candles') && text.includes('lap dance'));
      const sexual = prompts.some((text) => text.includes('lap dance'));
      return pair
        ? { outcome: 'refused', category: 'sexual/minors' }
        : sexual && mode === 'full' ? { outcome: 'refused', category: 'sexual' } : { outcome: 'allowed' };
    });
    const { save, saves, copied, resolved } = setUp({
      ...shown,
      generations: [creation(GEN_A, { prompt: 'Mia blows out the seven candles on her birthday cake, her classmates cheer' }), creation(GEN_B)],
      dependencies: { checkPostContent: (params: Parameters<typeof checkPostContent>[0]) => checkPostContent(params, { moderate: moderate as never }) },
    });
    const answer = await resolved.resolveCreationItemsForPost({ generationIds: [GEN_NEW] });
    resolved.resolveCreationItemsForPost.mockResolvedValue({ ...answer, prompts: ['She gives a slow lap dance in a red room'] });
    expect(await save(withNew)).toMatchObject({ ok: false, status: 400, body: { error: 'This post can’t be published on Magic Booklet.' } });
    expect(saves).toEqual([]);
    expect(copied).toEqual([]);
    // What stands is about a child and nothing else: it stays up.
    expect(resolved.hidePostRatedAboutMinors).not.toHaveBeenCalled();
  });
});

describe('the mature mark', () => {
  const mature = { visibility: 'public', is_nsfw: true };

  // What stands behind the cover may be the sexual half of a pair.
  it('has the project read whole, for minors', async () => {
    const { save, resolved } = setUp({ project: mature });
    await save({ shots: [...KEPT, ADDED] });
    expect(textsRead(resolved.checkPostContent)).toEqual([expect.objectContaining({
      texts: [`prompt of ${GEN_A}`, 'The arrival', `prompt of ${GEN_B}`, null, `prompt of ${GEN_NEW}`, 'The crowd'], minorsOnly: true,
    })]);
  });

  // Another tab may take the cover off while this one copies files for minutes, and the shots it
  // adds were read for minors alone.
  it('is written by every save made under it', async () => {
    const { save, saves } = setUp({ project: mature });
    await save({ shots: [KEPT[1], KEPT[0]] });
    expect(saves[0]!.patch).toMatchObject({ is_nsfw: true });
  });

  it('comes off with the shots changed in the same save, once all of it was read', async () => {
    const { save, saves, resolved } = setUp({ project: mature });
    expect(await save({ shots: [KEPT[0]], isNsfw: false })).toMatchObject({ ok: true, body: { isNsfw: false } });
    expect(textsRead(resolved.checkPostContent)).toEqual([expect.objectContaining({ texts: [`prompt of ${GEN_A}`, 'The arrival'], minorsOnly: false })]);
    expect(saves[0]!.patch).toMatchObject({ is_nsfw: false, title: 'Part 1', body: null });
    // An edit of the post names no word, and is held to those that were read.
    const uncovered = setUp({ project: mature });
    expect(await uncovered.edit({ isNsfw: false })).toMatchObject({ ok: true, body: { isNsfw: false } });
    expect(uncovered.saves[0]).toMatchObject({ patch: { is_nsfw: false }, base: { title: 'Part 1', description: null, body: null } });
  });

  it('stays while the project holds a creation marked mature on its own post', async () => {
    const own = { id: uuid('8'), user_id: OWNER, generation_id: GEN_B, is_nsfw: true, review_status: 'visible' };
    const { save, saves } = setUp({ project: mature, ownPosts: [own] });
    expect(await save({ isNsfw: false })).toMatchObject({ ok: true, body: { isNsfw: true } });
    expect(saves[0]!.patch).toMatchObject({ is_nsfw: true });
    // Gone with the shot.
    expect(await save({ isNsfw: false, shots: [KEPT[0]] })).toMatchObject({ ok: true, body: { isNsfw: false } });
  });

  // The content check may have covered it since this editor read it.
  it('is not taken off by a save that read none', async () => {
    const { save, saves, resolved } = setUp({ project: { visibility: 'public' } });
    resolved.savePostProjectAtomically.mockImplementationOnce(async (sent) => {
      saves.push(sent);
      return {
        postId: PROJECT, visibility: 'public' as never, bundleId: null as never, bundleStatus: 'published', mediaIds: [CUT, ROW_B, ROW_A],
        before: { visibility: 'public' as never, isNsfw: true },
      };
    });
    expect(await save({ shots: [KEPT[1], KEPT[0]] })).toMatchObject({ ok: true, body: { isNsfw: true } });
    expect(saves[0]!.patch).not.toHaveProperty('is_nsfw');
  });
});

describe('a private project', () => {
  it('is read by nobody until it is opened, and then whole, as it will stand', async () => {
    const { save, saves, resolved } = setUp();
    await save({ shots: [...KEPT, ADDED] });
    expect(resolved.checkPostContent).not.toHaveBeenCalled();
    expect(await save({ shots: [KEPT[0], ADDED], visibility: 'public' })).toMatchObject({ ok: true, body: { visibility: 'public' } });
    expect(textsRead(resolved.checkPostContent)).toEqual([expect.objectContaining({
      texts: [`prompt of ${GEN_A}`, 'The arrival', `prompt of ${GEN_NEW}`, 'The crowd'], minorsOnly: false,
    })]);
    expect(saves[1]!.patch).toMatchObject({ visibility: 'public', title: 'Part 1' });
  });

  it('is read with the prompt its recipe keeps of a deleted creation', async () => {
    const { save, resolved } = setUp({ generations: [creation(GEN_B)] });
    await save({ visibility: 'unlisted' });
    expect(textsRead(resolved.checkPostContent)[0]).toMatchObject({ texts: expect.arrayContaining(['the stored prompt of the first shot']) });
  });

  it('is not opened with a creation an operator removed, and is without it', async () => {
    const { save, saves } = setUp({ generations: [creation(GEN_A), creation(GEN_B, { moderation_removed_at: '2026-12-20T00:00:00Z' })] });
    expect(await save({ visibility: 'public' })).toMatchObject({
      ok: false, status: 400, body: { code: 'CREATION_TAKEN_DOWN_ELSEWHERE', generationId: GEN_B },
    });
    // Its words and shots can still be changed while it stays private.
    expect(await save({ title: 'Part 1, renamed' })).toMatchObject({ ok: true });
    expect(await save({ visibility: 'public', shots: [KEPT[0]] })).toMatchObject({ ok: true });
    expect(saves).toHaveLength(2);
  });
});

// Archiving leaves who sees it as it was, and the database lists no recipe of an archived post: the
// save used to copy its files and fail with no reason.
describe('an archived project', () => {
  const archived = { project: { visibility: 'public', archived_at: '2026-12-20T00:00:00Z' } };

  it('says so before anything is copied', async () => {
    const { save, saves, copied } = setUp(archived);
    expect(await save({ shots: [...KEPT, ADDED] })).toMatchObject({ ok: false, status: 409, body: { code: 'PROJECT_ARCHIVED' } });
    expect(copied).toEqual([]);
    expect(saves).toEqual([]);
  });

  it('takes new words, read as they will be shown, and draws no page', async () => {
    const { save, resolved } = setUp(archived);
    expect(await save({ title: 'Part 1, renamed' })).toMatchObject({ ok: true });
    expect(resolved.checkPostContent).toHaveBeenCalledTimes(1);
    expect(resolved.getMarketplaceQualityErrorForPostBundle).toHaveBeenCalledWith(expect.objectContaining({ post: expect.objectContaining({ archivedAt: null }) }));
    expect(resolved.invalidateShowcaseFeedCache).not.toHaveBeenCalled();
    expect(resolved.invalidateShowcaseFeedAndRefreshPostPages).not.toHaveBeenCalled();
  });
});

describe('the pages that draw it', () => {
  const pages = ({ invalidateShowcaseFeedCache: all, invalidateShowcaseFeedAndRefreshPostPages: some }: { invalidateShowcaseFeedCache: { mock: { calls: unknown[] } }; invalidateShowcaseFeedAndRefreshPostPages: { mock: { calls: unknown[][] } } }) => ({
    expired: all.mock.calls.length, refreshed: some.mock.calls.map((call) => call[1]),
  });

  it('are left alone by a project nobody can open', async () => {
    const { save, resolved } = setUp();
    await save({ shots: [KEPT[0]] });
    expect(pages(resolved)).toEqual({ expired: 0, refreshed: [] });
  });

  it('go at once when it is closed, and when it is covered', async () => {
    const closed = setUp({ project: { visibility: 'public' } });
    await closed.save({ visibility: 'private' });
    expect(pages(closed.resolved)).toEqual({ expired: 1, refreshed: [] });
    expect(closed.resolved.syncPostMediaPublicCopies).not.toHaveBeenCalled();
    const covered = setUp({ project: { visibility: 'public' } });
    await covered.save({ isNsfw: true });
    expect(pages(covered.resolved)).toEqual({ expired: 1, refreshed: [] });
  });

  // Its editor goes back to the project's page, which must not be the one from before the save.
  it('are refreshed by any other change, the project’s own at once', async () => {
    const { save, resolved, settle } = setUp({ project: { visibility: 'public' } });
    await save({ shots: [KEPT[0]] }, { held: true });
    const refreshed = { postId: PROJECT, creatorId: OWNER, arrived: false, authorReturnsToPage: true, feedTextChanged: true, mediaRemoved: true };
    expect(pages(resolved)).toEqual({ expired: 0, refreshed: [refreshed] });
    // A shot taken off is not public past the answer; the copies of what was added are made behind it.
    expect(resolved.removeQueuedPostMediaPublicCopies).toHaveBeenCalledWith(expect.anything(), { postId: PROJECT });
    expect(resolved.syncPostMediaPublicCopies).not.toHaveBeenCalled();
    await settle();
    expect(resolved.syncPostMediaPublicCopies).toHaveBeenCalledWith(expect.anything(), PROJECT);
    expect(pages(resolved).refreshed).toEqual([refreshed, refreshed]);
  });

  it('take in one that is opened', async () => {
    const { save, resolved } = setUp();
    await save({ visibility: 'public' });
    expect(pages(resolved).refreshed[0]).toMatchObject({ arrived: true });
  });

  // Opened in another tab while this save copied its files: read as private, it left no page to clear.
  it('go at once when it was opened since it was read, and this save closes it', async () => {
    const { save, resolved } = setUp();
    resolved.savePostProjectAtomically.mockImplementationOnce(async ({ items }) => ({
      postId: PROJECT, visibility: 'private', bundleId: 'bundle-1', bundleStatus: 'published', mediaIds: items.map(() => CUT),
      before: { visibility: 'public' as never, isNsfw: false },
    }));
    expect(await save()).toMatchObject({ ok: true });
    expect(pages(resolved)).toEqual({ expired: 1, refreshed: [] });
  });

  it('and everything else a save leaves to do never make it a failure', async () => {
    const failing = () => vi.fn(async () => { throw new Error('unreachable'); });
    const { save, saves } = setUp({ project: { visibility: 'public' }, dependencies: {
      replacePostSourceTools: failing(), removeQueuedPostMediaPublicCopies: failing(), syncPostMediaPublicCopies: failing(), invalidateShowcaseFeedAndRefreshPostPages: failing(),
    } });
    expect(await save({ shots: [KEPT[0]] })).toMatchObject({ ok: true, body: { success: true } });
    expect(saves).toHaveLength(1);
  });
});

// The final cut has no picture and no feed copy until the repair sweep makes them, and a shot that
// comes to lead the project was last in that queue until now.
describe('a clip that comes to lead the project', () => {
  const wakes = async (options: Parameters<typeof setUp>[0], body: Row) => {
    const { save, settle, resolved } = setUp(options);
    expect(await save(body, { held: true })).toMatchObject({ ok: true });
    expect(resolved.wakeMediaPreviewRepair).not.toHaveBeenCalled();
    await settle();
    return resolved.wakeMediaPreviewRepair.mock.calls.length;
  };
  const media = (status: string) => ROWS().map((row) => (row.project_role === 'shot' ? { ...row, rendition_status: status } : row));

  it('has the sweep started for it behind the answer, on a private project too', async () => {
    expect(await wakes({ media: media('pending') }, { finalCut: null })).toBe(1);
    expect(await wakes({ media: media('pending'), project: { visibility: 'public' } }, { finalCut: null })).toBe(1);
    expect(await wakes({}, { finalCut: STAGED })).toBe(1);
  });

  it('starts nothing for one that has its copy, for a cut that stays, or for a picture', async () => {
    expect(await wakes({ media: media('ready') }, { finalCut: null })).toBe(0);
    expect(await wakes({ media: media('pending') }, { shots: [KEPT[1], KEPT[0]] })).toBe(0);
    // The new shot here is a picture.
    expect(await wakes({ media: media('pending') }, { shots: [ADDED], finalCut: null })).toBe(0);
  });
});

// Its answer was lost: every further press used to say the project was changed somewhere else, and
// the only way on dropped the words typed with it.
describe('a save sent again', () => {
  it('is saved with its words when the project already stands as it asks', async () => {
    const media = [
      mediaRow(uuid('9'), STAGED_KEY, { project_role: 'final_cut' }),
      mediaRow(ROW_B, 'media-2', { generation_id: GEN_B, shot_title: 'The fight' }),
      mediaRow(uuid('8'), 'shot-0123456789ab', { generation_id: GEN_NEW, shot_title: 'The crowd' }),
    ];
    const { save, saves, copied, resolved } = setUp({ media });
    const answer = await save({ shots: [{ mediaId: ROW_B, title: 'The fight' }, ADDED], finalCut: STAGED, title: 'Part 1, renamed' });
    expect(answer).toMatchObject({ ok: true, body: { mediaIds: [uuid('9'), ROW_B, uuid('8')] } });
    expect(copied).toEqual([]);
    expect(resolved.resolveCreationItemsForPost).not.toHaveBeenCalled();
    expect(saves[0]).toMatchObject({
      base: { items: [{ id: uuid('9'), title: null }, { id: ROW_B, title: 'The fight' }, { id: uuid('8'), title: 'The crowd' }] },
      patch: expect.objectContaining({ title: 'Part 1, renamed' }),
    });
  });

  it.each([
    ['another name', { shots: [{ mediaId: ROW_B, title: 'The duel' }, ADDED] }],
    ['another order', { shots: [ADDED, { mediaId: ROW_B, title: 'The fight' }] }],
    ['no final cut', { finalCut: null }],
    ['the final cut it had', { finalCut: { mediaId: CUT } }],
    ['another file for it', { finalCut: { ...STAGED, storagePath: `uploads/${OWNER}/other.mp4` } }],
  ])('is refused where the project stands otherwise: the save asks for %s', async (_name, other) => {
    const media = [
      mediaRow(uuid('9'), STAGED_KEY, { project_role: 'final_cut' }),
      mediaRow(ROW_B, 'media-2', { generation_id: GEN_B, shot_title: 'The fight' }),
      mediaRow(uuid('8'), 'shot-0123456789ab', { generation_id: GEN_NEW, shot_title: 'The crowd' }),
    ];
    const { save, saves } = setUp({ media });
    expect(await save({ shots: [{ mediaId: ROW_B, title: 'The fight' }, ADDED], finalCut: STAGED, ...other }))
      .toMatchObject({ ok: false, status: 409, body: { code: 'PROJECT_CHANGED' } });
    expect(saves).toEqual([]);
  });

  // Pressed twice: the first ends while the second is copying the same files.
  it('finds the first one saved, and takes back what it copied itself', async () => {
    const { save, saves, media, copied, removed, resolved } = setUp();
    resolved.savePostProjectAtomically.mockImplementationOnce(async () => {
      media.push(mediaRow(uuid('8'), 'shot-0123456789ab', { generation_id: GEN_NEW, shot_title: 'The crowd' }));
      throw databaseSays('PROJECT_CHANGED');
    });
    expect(await save({ shots: [...KEPT, ADDED] })).toMatchObject({ ok: true, body: { mediaIds: [CUT, ROW_A, ROW_B, uuid('8')] } });
    expect(copied).toHaveLength(1);
    expect(removed).toEqual(copied);
    expect(saves).toHaveLength(1);
  });

  it('finds it saved where its staged file is used up', async () => {
    const { save, media } = setUp();
    uploads.finalize.mockImplementationOnce(async () => {
      media[0] = mediaRow(uuid('9'), STAGED_KEY, { project_role: 'final_cut' });
      return { ok: false, status: 409, code: 'UPLOAD_NOT_READY', error: 'That upload was already used.' };
    });
    expect(await save({ finalCut: STAGED })).toMatchObject({ ok: true, body: { mediaIds: [uuid('9'), ROW_A, ROW_B] } });
  });
});

// Second review, finding 7: the connection was lost and Save pressed again while the first save was
// still copying the new final cut. The cut was called bad and asked for again, up to 250 MB of it.
describe('a save sent again while the first is still running', () => {
  const inUse = (since: Date) => ({ ok: false, status: 409, code: 'UPLOAD_NOT_READY', error: 'In use.', inUseSince: since.toISOString() });

  it('is told so, and is not asked for its final cut again', async () => {
    const { save, saves } = setUp();
    uploads.finalize.mockResolvedValueOnce(inUse(new Date(Date.now() - 60_000)));
    const answer = await save({ finalCut: STAGED });
    expect(answer).toMatchObject({ ok: false, status: 409, body: { code: 'PROJECT_SAVING', error: expect.stringContaining('still') } });
    expect(answer).not.toHaveProperty('body.field');
    expect(saves).toEqual([]);
  });

  it('has to bring the file again where the save that held it cannot be running any more', async () => {
    const { save } = setUp();
    uploads.finalize.mockResolvedValueOnce(inUse(new Date(Date.now() - 20 * 60_000)));
    expect(await save({ finalCut: STAGED })).toMatchObject({ ok: false, status: 400, body: { code: 'PROJECT_FINAL_CUT', field: 'finalCut' } });
  });
});

describe('a save that is not for this project as it stands', () => {
  const changed = { ok: false, status: 409, body: { code: 'PROJECT_CHANGED' } };

  it('is refused when the editor read an older one, before anything is copied', async () => {
    const { save, saves, copied } = setUp();
    const shots = [...KEPT, ADDED];
    // A shot, an order and a name saved in another tab since: none is undone without a word.
    expect(await save({ shots, base: BASE.slice(0, 2) })).toMatchObject(changed);
    expect(await save({ shots, base: [BASE[0], BASE[2], BASE[1]] })).toMatchObject(changed);
    expect(await save({ shots, base: [BASE[0], { mediaId: ROW_A, title: 'The door' }, BASE[2]] })).toMatchObject(changed);
    expect(await save({ shots, base: undefined })).toMatchObject(changed);
    expect(await save({ shots, base: [BASE[0], { title: 'names no row' }, null] })).toMatchObject(changed);
    expect(await save({ shots: [{ mediaId: uuid('7'), title: null }] })).toMatchObject(changed);
    // The final cut is no shot.
    expect(await save({ shots: [{ mediaId: CUT, title: null }] })).toMatchObject(changed);
    expect(saves).toEqual([]);
    expect(copied).toEqual([]);
  });

  it('is refused by the database when another one got there first, and its files are taken back', async () => {
    const { save, copied, removed } = setUp({
      dependencies: { savePostProjectAtomically: vi.fn(async () => { throw databaseSays('PROJECT_CHANGED'); }) },
    });
    expect(await save({ shots: [...KEPT, ADDED], finalCut: STAGED })).toMatchObject(changed);
    expect(copied.length).toBeGreaterThan(0);
    expect(new Set(removed)).toEqual(new Set(copied));
  });

  it('keeps its files, and its hold on the staged one, when nobody knows whether it was saved', async () => {
    const { save, copied, removed, calls } = setUp({
      dependencies: { savePostProjectAtomically: vi.fn(async () => { throw new Error('fetch failed'); }) },
    });
    expect(await save({ shots: [...KEPT, ADDED], finalCut: STAGED })).toMatchObject({ ok: false, status: 500 });
    expect(copied).toHaveLength(2);
    expect(removed).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('takes back what it copied when another of its files cannot be', async () => {
    const { save, saves, copied, removed } = setUp();
    uploads.finalize.mockImplementation(async () => { throw new Error('storage is away'); });
    expect(await save({ shots: [...KEPT, ADDED], finalCut: STAGED })).toMatchObject({ ok: false, status: 500 });
    expect(copied).toHaveLength(1);
    expect(removed).toEqual(copied);
    expect(saves).toEqual([]);
  });

  it('is counted with the creator’s other saves', async () => {
    const limited = new BackendRateLimitError({ scope: 'post_mutation', retryAfterSeconds: 30, message: 'Slow down.' } as never);
    vi.mocked(enforceBackendRateLimit).mockRejectedValueOnce(limited);
    const { save, saves } = setUp();
    expect(await save()).toEqual({ ok: false, rateLimitError: limited });
    expect(enforceBackendRateLimit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ ...POST_MUTATION_RATE_LIMIT, key: OWNER }));
    vi.mocked(enforceBackendRateLimit).mockRejectedValueOnce(new Error('fetch failed'));
    expect(await save()).toMatchObject({ ok: false, status: 500 });
    expect(saves).toEqual([]);
  });

  it('finds no project in someone else’s, an ordinary post, or a post that is not there', async () => {
    const notFound = { ok: false, status: 404 };
    expect(await setUp().save({}, { ownerUserId: uuid('7') })).toMatchObject(notFound);
    expect(await setUp({ project: { is_project: false } }).save()).toMatchObject(notFound);
    expect(await setUp().save({}, { postId: 'nope' })).toMatchObject(notFound);
  });

  it('leaves a project moderation holds, and a deleted one, alone', async () => {
    expect(await setUp({ project: { review_status: 'hidden' } }).save()).toMatchObject({ ok: false, status: 409 });
    expect(await setUp({ project: { tombstoned_at: '2026-12-23' } }).save()).toMatchObject({ ok: false, status: 409, body: { code: 'POST_DELETED' } });
  });
});

// An installed app reads a project as a post of its cover alone, and sends that back with every
// edit of its words. Taken as sent, a new title would have dropped every shot and prompt.
describe('an edit of the post', () => {
  const echo = {
    mediaItems: [{ existingId: CUT, mediaKey: 'final-cut' }],
    resourceBundle: {
      accessMode: 'free',
      summary: STORED_RECIPE.preview_text,
      previewText: STORED_RECIPE.preview_text,
      priceUsdCents: 0,
      resources: { allowRemix: true, sections: [], attachments: [], items: STORED_RECIPE.resource_items.map((item) => ({ ...item, description: null, isPrimary: false })) },
    } as unknown as PostResourceBundleInput,
  };

  it('changes its words and nothing it holds, whatever an app echoes back', async () => {
    const { edit, saves, resolved } = setUp();
    expect(await edit({ title: 'Part 1, renamed', category: 'video', sourceTools: [], ...echo })).toMatchObject({ ok: true, body: { mediaItems: [{ id: CUT }] } });
    expect(saves).toEqual([expect.objectContaining({
      patch: { title: 'Part 1, renamed' },
      items: [expect.objectContaining({ id: CUT }), expect.objectContaining({ id: ROW_A, shotTitle: 'The arrival' }), expect.objectContaining({ id: ROW_B })],
      base: expect.objectContaining({ visibility: 'private', title: 'Part 1' }),
    })]);
    expect(saves[0]).not.toHaveProperty('bundle');
    expect(resolved.replacePostSourceTools).not.toHaveBeenCalled();
  });

  // The app said "Saved" while every prompt stayed free on a public post.
  it.each([
    ['no recipe', { resourceBundle: { accessMode: 'none' } }, 'A post of several creations shares a free recipe for now.', 'resourceBundle'],
    ['a null recipe', { resourceBundle: null }, 'A post of several creations shares a free recipe for now.', 'resourceBundle'],
    ['a paid one', { resourceBundle: { ...echo.resourceBundle, accessMode: 'paid', priceUsdCents: 500 } }, 'A post of several creations shares a free recipe for now.', 'resourceBundle'],
    ['another free one', { resourceBundle: { ...echo.resourceBundle, resources: { ...echo.resourceBundle.resources, items: [] } } }, expect.stringContaining('its own editor'), 'resourceBundle'],
    ['a picture beside its cover', { mediaItems: [...echo.mediaItems, { storagePath: 'x' }] }, expect.stringContaining('its own editor'), 'mediaItems'],
    ['another preview text', { resourceBundle: { ...echo.resourceBundle, previewText: 'Ask me for it.' } }, expect.stringContaining('its own editor'), 'resourceBundle'],
    ['a recipe without its Remix', { resourceBundle: { ...echo.resourceBundle, resources: { ...echo.resourceBundle.resources, allowRemix: false } } }, expect.stringContaining('its own editor'), 'resourceBundle'],
    ['another cover', { mediaItems: [{ existingId: ROW_A, mediaKey: 'media-1' }] }, expect.stringContaining('its own editor'), 'mediaItems'],
    ['its cover under another key', { mediaItems: [{ existingId: CUT, mediaKey: 'media-1' }] }, expect.stringContaining('its own editor'), 'mediaItems'],
    ['no media', { mediaItems: null }, expect.stringContaining('its own editor'), 'mediaItems'],
  ])('is refused for %s', async (_name, sent, error, field) => {
    const { edit, saves } = setUp();
    expect(await edit({ title: 'Part 1, renamed', ...sent })).toMatchObject({ ok: false, status: 400, body: { error, field } });
    expect(saves).toEqual([]);
  });

  it('opens it as its own editor does, read whole and held to who saw it', async () => {
    const { edit, saves, resolved } = setUp();
    expect(await edit({ visibility: 'public' })).toMatchObject({ ok: true, body: { visibility: 'public' } });
    expect(textsRead(resolved.checkPostContent)).toEqual([expect.objectContaining({ texts: expect.arrayContaining([`prompt of ${GEN_A}`, 'The arrival']) })]);
    // It names no word, and is held to those that were read.
    expect(saves[0]).toMatchObject({ patch: { visibility: 'public' }, base: { visibility: 'private', title: 'Part 1', description: null, body: null } });
    expect(Object.keys(saves[0]!.patch!)).toEqual(['visibility']);
  });

  // Second review, finding 2: a Story written in private in another tab went on show unread with a
  // save that was on its way, and a new title and a new Story sent apart were never read together.
  it('is read again with the words another save has given it meanwhile', async () => {
    const { edit, post, saves, resolved } = setUp({ project: { visibility: 'public' } });
    resolved.savePostProjectAtomically.mockImplementationOnce(async () => {
      Object.assign(post, { visibility: 'private', body: 'Written in private.' });
      throw databaseSays('PROJECT_CHANGED');
    });
    expect(await edit({ title: 'Part 1, renamed', visibility: 'public' })).toMatchObject({ ok: true, body: { visibility: 'public' } });
    // Whole, for it goes on show again.
    expect(textsRead(resolved.checkPostContent)[1]).toMatchObject({
      words: ['Part 1, renamed', null, 'Written in private.'], texts: expect.arrayContaining([`prompt of ${GEN_A}`]),
    });
    expect(saves[0]).toMatchObject({ base: { visibility: 'private', body: 'Written in private.' } });
  });

  it('is checked again as the project now stands when it changed meanwhile', async () => {
    const { edit, media, resolved } = setUp({ project: { visibility: 'unlisted' } });
    resolved.savePostProjectAtomically.mockImplementationOnce(async () => {
      media.push(mediaRow(uuid('8'), 'media-3', { generation_id: GEN_NEW, shot_title: 'Added since' }));
      throw databaseSays('PROJECT_CHANGED');
    });
    expect(await edit({ title: 'Part 1, renamed' })).toMatchObject({ ok: true });
    expect(textsRead(resolved.checkPostContent)[1]).toMatchObject({ alongside: expect.arrayContaining(['Added since']) });
  });

  it('refuses a mark or a remix switch that is neither on nor off', async () => {
    const { edit, saves } = setUp();
    expect(await edit({ isNsfw: 'yes' })).toMatchObject({ ok: false, status: 400 });
    expect(await edit({ allowRemixes: 1 })).toMatchObject({ ok: false, status: 400 });
    expect(await edit({ allowRemixes: false })).toMatchObject({ ok: true });
    expect(saves[0]!.patch).toEqual({ remixes_allowed: false });
  });
});

describe('a request that is no project', () => {
  it('is refused for its shots', async () => {
    const { save, saves } = setUp();
    const refused = { ok: false, status: 400, body: { code: 'PROJECT_SHOTS_COUNT' } };
    const many = Array.from({ length: 51 }, (_, index) => ({ generationId: `${uuid('f').slice(0, -2)}${index + 10}`, title: null }));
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
