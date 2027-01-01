import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import { createStoredRows } from '@/__tests__/fixtures/stored-rows';
import {
  buildCreationItemsMadeWith,
  buildMultiCreationRecipe,
  PROJECT_LIMITS,
  readSubmittedGenerationIds,
  resolveCreationItemsForPost,
} from '@/lib/multi-creation-post-service';
import { MAX_POST_MEDIA_ITEMS } from '@/lib/post-media';
import {
  MULTI_CREATION_CODES,
  MULTI_CREATION_MAX_ITEMS,
} from '../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/backend-logger', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/backend-logger')>(),
  logBackendError: vi.fn(),
}));

const OWNER = '11111111-1111-4111-8111-111111111111';
const GUEST_OF_OWNER = '22222222-2222-4222-8222-222222222222';
const SOMEONE_ELSE = '33333333-3333-4333-8333-333333333333';
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

type Row = Record<string, unknown>;

function creation(id: string, overrides: Row = {}): Row {
  const userId = (overrides.user_id as string | undefined) ?? OWNER;
  return {
    id,
    user_id: userId,
    status: 'succeeded',
    model: 'nano-banana-2',
    category: 'image',
    output_url: `generated_images/${userId}/${id}.png`,
    preview_url: `generated_images/${userId}/${id}.preview.webp`,
    title: null,
    prompt: `prompt of ${id}`,
    cost: 12,
    preview_width: 1024,
    preview_height: 576,
    template_run_id: null,
    template_run_step_id: null,
    preset_version_id: null,
    archived_at: null,
    moderation_removed_at: null,
    remix_recipe_mode: null,
    source_generation_id: null,
    remix_parent_user_id: null,
    remix_origin_user_id: null,
    ...overrides,
  };
}

/** A post as these reads see it: its creation where it links one, how review left it, its mark. */
function post(id: string, overrides: Row = {}): Row {
  return { id, generation_id: null, is_nsfw: false, review_status: 'visible', ...overrides };
}

function resolve(
  generations: Row[],
  ids: string[],
  tables: { posts?: Row[]; recipes?: Row[]; media?: Row[] } = {},
) {
  const stored = createStoredRows({
    generations,
    posts: tables.posts ?? [post('no-post')],
    post_resource_bundles: tables.recipes ?? [],
    post_media: tables.media ?? [{ id: 'no-media', post_id: 'no-post', generation_id: null }],
  });
  return resolveCreationItemsForPost({
    adminSupabase: stored.client as unknown as SupabaseClient,
    ownerUserId: OWNER,
    generationIds: ids,
    dependencies: {
      // The owner's own, and a guest identity linked to them.
      isOwnOrLinkedAccountId: async (_client, viewerId, ownerId) => (
        ownerId === viewerId || (viewerId === OWNER && ownerId === GUEST_OF_OWNER)
      ),
    },
  });
}

describe('readSubmittedGenerationIds', () => {
  it('reads no creations from a create that names none', () => {
    expect(readSubmittedGenerationIds(null)).toBeNull();
    expect(readSubmittedGenerationIds('  ')).toBeNull();
  });

  it('reads 2 to 5 different ids in the order sent, lower-cased', () => {
    expect(readSubmittedGenerationIds(JSON.stringify([B.toUpperCase(), A]))).toEqual([B, A]);
  });

  it.each([
    ['one creation', JSON.stringify([A])],
    ['six creations', JSON.stringify([A, B, C, A.replace('a', 'd'), A.replace('a', 'e'), A.replace('a', 'f')])],
    ['the same creation twice', JSON.stringify([A, A])],
    ['something that is no id', JSON.stringify([A, 'nope'])],
    ['a value that is no list', JSON.stringify({ ids: [A, B] })],
    ['text that is no JSON', `${A},${B}`],
  ])('refuses %s', (_name, raw) => {
    expect(readSubmittedGenerationIds(raw)).toBe('invalid');
  });

  it('holds its maximum to a gallery’s', () => {
    expect(MULTI_CREATION_MAX_ITEMS).toBe(MAX_POST_MEDIA_ITEMS);
  });
});

describe('resolveCreationItemsForPost', () => {
  it('answers each creation as a media item of the post, in the order asked', async () => {
    const result = await resolve(
      [creation(A), creation(B, { model: 'kling-3.0', category: 'video', output_url: `generated_videos/${OWNER}/${B}.mp4` })],
      [B, A],
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.items).toEqual([
      {
        source: 'creation',
        mediaKey: 'media-1',
        generationId: B,
        bucket: 'generated_videos',
        filePath: `${OWNER}/${B}.mp4`,
        originalName: `${B}.mp4`,
        contentType: 'video/mp4',
        width: 1024,
        height: 576,
        // A clip's poster goes with it: the post's copy gets its picture from it at publish.
        poster: { bucket: 'generated_images', filePath: `${OWNER}/${B}.preview.webp` },
      },
      {
        source: 'creation',
        mediaKey: 'media-2',
        generationId: A,
        bucket: 'generated_images',
        filePath: `${OWNER}/${A}.png`,
        originalName: `${A}.png`,
        contentType: 'image/png',
        width: 1024,
        height: 576,
        // A picture's preview is made from the picture itself.
        poster: null,
      },
    ]);
  });

  it('gives a clip no poster where its creation has none stored, or one outside its own files', async () => {
    const clip = (id: string, previewUrl: string | null) => creation(id, {
      model: 'kling-3.0',
      category: 'video',
      output_url: `generated_videos/${OWNER}/${id}.mp4`,
      preview_url: previewUrl,
    });
    const result = await resolve(
      [clip(A, null), clip(B, `generated_images/${SOMEONE_ELSE}/${B}.preview.webp`)],
      [A, B],
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.items.map((item) => item.poster)).toEqual([null, null]);
  });

  it('builds Made with from the creations: this product, and each model once', async () => {
    const result = await resolve([creation(A), creation(B), creation(C, { model: 'kling-3.0' })], [A, B, C]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.sourceTools.map((tool) => tool.toolSlug)).toEqual(['magicbooklet', 'magicbooklet']);
    expect(new Set(result.sourceTools.map((tool) => tool.modelSlug)).size).toBe(2);
    expect(result.modelLabels).toHaveLength(3);
  });

  it('takes a creation made under a guest identity since linked to the creator', async () => {
    const result = await resolve([creation(A), creation(B, { user_id: GUEST_OF_OWNER })], [A, B]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.items[1]).toMatchObject({ filePath: `${GUEST_OF_OWNER}/${B}.png` });
  });

  it('takes a creation that is already posted on its own with a free recipe', async () => {
    const result = await resolve([creation(A), creation(B)], [A, B], {
      posts: [post('post-of-a', { generation_id: A })],
      recipes: [{ post_id: 'post-of-a', access_mode: 'free', status: 'published', retired_at: null }],
    });
    expect(result.ok).toBe(true);
  });

  it.each([
    ['one that does not exist', [creation(A)], MULTI_CREATION_CODES.notFound, 404],
    ['someone else’s', [creation(A), creation(B, { user_id: SOMEONE_ELSE })], MULTI_CREATION_CODES.notFound, 404],
    ['one an operator removed', [creation(A), creation(B, { moderation_removed_at: '2026-12-01T00:00:00Z' })], MULTI_CREATION_CODES.notFound, 404],
    ['one still running', [creation(A), creation(B, { status: 'processing', output_url: null })], MULTI_CREATION_CODES.notFinished, 400],
    ['one whose file is still at the provider', [creation(A), creation(B, { output_url: 'https://provider.example/out.png' })], MULTI_CREATION_CODES.notFinished, 400],
    ['an archived one', [creation(A), creation(B, { archived_at: '2026-12-01T00:00:00Z' })], MULTI_CREATION_CODES.notAvailable, 400],
    ['a template’s result', [creation(A), creation(B, { template_run_id: 'run-1', template_run_step_id: 'step-1' })], MULTI_CREATION_CODES.recipeLocked, 400],
    ['a one-tap template’s result', [creation(A), creation(B, { preset_version_id: 'preset-1' })], MULTI_CREATION_CODES.recipeLocked, 400],
    ['a film cut in Edit', [creation(A), creation(B, { model: 'magicbooklet-edit', prompt: '' })], MULTI_CREATION_CODES.recipeLocked, 400],
    ['a version of a paid recipe', [creation(A), creation(B, { remix_recipe_mode: 'paid' })], MULTI_CREATION_CODES.needsPaidRecipe, 400],
  ])('refuses %s', async (_name, generations, code, status) => {
    const result = await resolve(generations as Row[], [A, B]);
    expect(result).toMatchObject({ ok: false, status, body: { code, field: 'generationIds' } });
  });

  it('answers someone else’s creation and a missing one in the same words', async () => {
    const missing = await resolve([creation(A)], [A, B]);
    const foreign = await resolve([creation(A), creation(B, { user_id: SOMEONE_ELSE })], [A, B]);
    expect(missing).toEqual(foreign);
  });

  it('refuses a remix of someone else’s creation, and takes a remix of the creator’s own', async () => {
    const source = creation(C, { user_id: SOMEONE_ELSE });
    const refused = await resolve([creation(A), creation(B, { source_generation_id: C }), source], [A, B]);
    expect(refused).toMatchObject({ ok: false, body: { code: MULTI_CREATION_CODES.remixOfOthers } });

    const own = await resolve([creation(A), creation(B, { source_generation_id: C }), creation(C)], [A, B]);
    expect(own.ok).toBe(true);
  });

  // Max review of PR 1156, finding 11: the source link looks back one step, and is cleared when
  // the original is deleted. The credit a remix carries on itself (20261105175340) does not.
  it('refuses a creation that carries someone else’s remix credit, whatever its source link says', async () => {
    const rerunOfARemix = await resolve(
      [creation(A), creation(B, { source_generation_id: C, remix_origin_user_id: SOMEONE_ELSE }), creation(C)],
      [A, B],
    );
    expect(rerunOfARemix).toMatchObject({ ok: false, body: { code: MULTI_CREATION_CODES.remixOfOthers } });

    const originalDeleted = await resolve(
      [creation(A), creation(B, { source_generation_id: null, remix_parent_user_id: SOMEONE_ELSE })],
      [A, B],
    );
    expect(originalDeleted).toMatchObject({ ok: false, body: { code: MULTI_CREATION_CODES.remixOfOthers } });

    const ownCredit = await resolve(
      [creation(A), creation(B, { remix_parent_user_id: GUEST_OF_OWNER, remix_origin_user_id: OWNER })],
      [A, B],
    );
    expect(ownCredit.ok).toBe(true);
  });

  // Finding 6: hiding a post marks the post, not its creation, so the creation's own flag is clean.
  it('refuses a creation whose post moderation took down, on its own post or in another of these', async () => {
    const ownPostHidden = await resolve([creation(A), creation(B)], [A, B], {
      posts: [post('post-of-a', { generation_id: A, review_status: 'hidden' })],
    });
    expect(ownPostHidden).toMatchObject({ ok: false, status: 400, body: { code: MULTI_CREATION_CODES.notAvailable } });

    const groupPostHidden = await resolve([creation(A), creation(B)], [A, B], {
      posts: [post('group-post', { review_status: 'hidden' })],
      media: [{ id: 'm1', post_id: 'group-post', generation_id: B }],
    });
    expect(groupPostHidden).toMatchObject({ ok: false, status: 400, body: { code: MULTI_CREATION_CODES.notAvailable } });

    const groupPostLive = await resolve([creation(A), creation(B)], [A, B], {
      posts: [post('group-post')],
      media: [{ id: 'm1', post_id: 'group-post', generation_id: B }],
    });
    expect(groupPostLive.ok).toBe(true);
  });

  // Finding 1: the single publish reads the creation's prompt and keeps its post's mature mark.
  it('hands the publish each creation’s prompt to check, and a mature mark from any creation’s own post', async () => {
    const clean = await resolve([creation(A), creation(B, { prompt: '  ' })], [A, B]);
    expect(clean).toMatchObject({ ok: true, isNsfw: false, moderationTexts: [`prompt of ${A}`] });

    const mature = await resolve([creation(A), creation(B)], [A, B], {
      posts: [post('post-of-b', { generation_id: B, is_nsfw: true })],
    });
    expect(mature).toMatchObject({ ok: true, mature: [false, true], isNsfw: true, moderationTexts: [`prompt of ${A}`, `prompt of ${B}`] });
  });

  it('refuses a creation whose own post sells its recipe now: paid stays paid', async () => {
    const tables = (recipe: Row) => ({
      posts: [post('post-of-a', { generation_id: A })],
      recipes: [{ post_id: 'post-of-a', ...recipe }],
    });
    const sold = await resolve([creation(A), creation(B)], [A, B], tables({ access_mode: 'paid', status: 'published', retired_at: null }));
    expect(sold).toMatchObject({ ok: false, status: 400, body: { code: MULTI_CREATION_CODES.needsPaidRecipe } });

    // Finding 5: a paid recipe waiting as a draft (its post private or archived for now) is on
    // sale the moment that post is shown again, so it is refused as one on sale is.
    const draft = await resolve([creation(A), creation(B)], [A, B], tables({ access_mode: 'paid', status: 'draft', retired_at: null }));
    expect(draft).toMatchObject({ ok: false, status: 400, body: { code: MULTI_CREATION_CODES.needsPaidRecipe } });
    // One its creator took down sells nothing.
    const retired = await resolve([creation(A), creation(B)], [A, B], tables({ access_mode: 'paid', status: 'retired', retired_at: '2026-12-01T00:00:00Z' }));
    expect(retired.ok).toBe(true);
  });

  it('refuses a list that is not 2 to 5 different creations before reading anything', async () => {
    expect(await resolve([creation(A)], [A])).toMatchObject({ ok: false, body: { code: MULTI_CREATION_CODES.count } });
    expect(await resolve([creation(A)], [A, A])).toMatchObject({ ok: false, body: { code: MULTI_CREATION_CODES.count } });
  });
});

describe('a project’s creations', () => {
  it('are one to fifty', () => {
    const ids = Array.from({ length: 51 }, (_, index) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, '0')}`);
    expect(readSubmittedGenerationIds(JSON.stringify([A]), PROJECT_LIMITS)).toEqual([A]);
    expect(readSubmittedGenerationIds(JSON.stringify(ids.slice(0, 50)), PROJECT_LIMITS)).toHaveLength(50);
    expect(readSubmittedGenerationIds(JSON.stringify(ids), PROJECT_LIMITS)).toBe('invalid');
    // One is no post of several, and fifty are too many for one.
    expect(readSubmittedGenerationIds(JSON.stringify([A]))).toBe('invalid');
  });

  it('name the one that is refused, so a composer can point at it', async () => {
    const result = await resolve([creation(A), creation(B, { status: 'running' })], [A, B]);
    expect(result).toMatchObject({ ok: false, body: { code: MULTI_CREATION_CODES.notFinished, generationId: B } });
    const missing = await resolve([creation(A)], [A, C]);
    expect(missing).toMatchObject({ ok: false, status: 404, body: { generationId: C } });
  });

  it('are asked about once for each identity that made them', async () => {
    const ids = Array.from({ length: 12 }, (_, index) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, '0')}`);
    const isOwnOrLinkedAccountId = vi.fn(async () => true);
    const stored = createStoredRows({
      generations: ids.map((id, index) => creation(id, index % 2 ? { user_id: GUEST_OF_OWNER } : {})),
      posts: [post('no-post')], post_resource_bundles: [], post_media: [{ id: 'no-media', post_id: 'no-post', generation_id: null }],
    });
    const result = await resolveCreationItemsForPost({
      adminSupabase: stored.client as unknown as SupabaseClient, ownerUserId: OWNER, generationIds: ids, limits: PROJECT_LIMITS, dependencies: { isOwnOrLinkedAccountId },
    });
    expect(result).toMatchObject({ ok: true, items: { length: 12 } });
    expect(isOwnOrLinkedAccountId.mock.calls.map((call) => (call as unknown[])[2]).sort()).toEqual([OWNER, GUEST_OF_OWNER]);
  });

  it('are made with the five models most of them ran on, in the project’s order', () => {
    const models = ['kling-4.0', 'nano-banana-2', 'kling-o3', 'kling-3.0', 'kling-2.6', 'kling-4.0-flash', 'kling-4.0-flash', 'nano-banana-2'];
    const madeWith = buildCreationItemsMadeWith(models).map((row) => row.modelSlug);
    expect(madeWith).toEqual(['kling-4.0', 'nano-banana-2', 'kling-o3', 'kling-3.0', 'kling-4.0-flash']);
    expect(buildCreationItemsMadeWith(['kling-4.0', 'kling-4.0'])).toHaveLength(1);
  });

  it('are named by their shots in the recipe, one entry for shots that share a prompt', () => {
    const shot = (index: number, title: string | null) => ({ mediaKey: `media-${index + 1}`, modelLabel: 'Kling 4.0', shot: { index, title } });
    const recipe = buildMultiCreationRecipe([
      { ...shot(0, 'The arrival'), prompt: 'a gate opens' },
      { ...shot(1, null), prompt: 'a crowd roars' },
      { ...shot(2, 'Again'), prompt: 'a crowd roars' },
      { ...shot(3, 'No prompt'), prompt: null },
    ]);
    expect(recipe.resources!.items!.map((item) => [item.title, item.scope])).toEqual([
      ['Shot 1 · The arrival · Kling 4.0', { kind: 'media', mediaKeys: ['media-1'] }],
      ['Shots 2 and 3 · Kling 4.0', { kind: 'media', mediaKeys: ['media-2', 'media-3'] }],
    ]);
    expect(recipe.previewText).toContain('every shot');
  });
});

describe('buildMultiCreationRecipe', () => {
  it('holds each creation’s exact prompt, free, tied to its own media item', () => {
    const recipe = buildMultiCreationRecipe([
      { mediaKey: 'media-1', modelLabel: 'Kling 4.0', prompt: 'a red kite' },
      { mediaKey: 'media-2', modelLabel: 'Seedance 2', prompt: 'a blue kite' },
    ]);
    expect(recipe.accessMode).toBe('free');
    expect(recipe.resources?.allowRemix).toBe(true);
    expect(recipe.resources?.items).toMatchObject([
      { type: 'prompt', title: 'Exact prompt · Kling 4.0', textContent: 'a red kite', scope: { kind: 'media', mediaKeys: ['media-1'] }, isPrimary: true },
      { type: 'prompt', title: 'Exact prompt · Seedance 2', textContent: 'a blue kite', scope: { kind: 'media', mediaKeys: ['media-2'] }, isPrimary: false },
    ]);
    const ids = recipe.resources?.items?.map((item) => item.id);
    expect(new Set(ids).size).toBe(2);
  });

  it('keeps one item for creations that share a prompt, tied to each of them', () => {
    const recipe = buildMultiCreationRecipe([
      { mediaKey: 'media-1', modelLabel: 'Kling 4.0', prompt: 'a red kite' },
      { mediaKey: 'media-2', modelLabel: 'Seedance 2', prompt: ' a red kite ' },
      { mediaKey: 'media-3', modelLabel: 'Kling 4.0', prompt: null },
    ]);
    expect(recipe.resources?.items).toHaveLength(1);
    expect(recipe.resources?.items?.[0]).toMatchObject({
      title: 'Exact prompt · Kling 4.0, Seedance 2',
      scope: { kind: 'media', mediaKeys: ['media-1', 'media-2'] },
    });
  });
});
