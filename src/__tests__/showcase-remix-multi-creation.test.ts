import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import { createStoredRows } from '@/__tests__/fixtures/stored-rows';
import { remixShowcasePostForRoute } from '@/lib/showcase-remix-service';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/backend-logger', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/backend-logger')>(),
  logBackendError: vi.fn(),
}));

/**
 * Remix from a post of several creations (owner, 2026-12-22): the request names the post and the
 * creation in view, and the editor opens on that creation, credited to that post.
 */

type Row = Record<string, unknown>;

const CREATOR = '11111111-1111-4111-8111-111111111111';
const VIEWER = '22222222-2222-4222-8222-222222222222';
const PICTURE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CLIP = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OUTSIDER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const GROUP_POST = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

function creation(id: string, overrides: Row = {}): Row {
  return {
    id,
    user_id: CREATOR,
    is_public: false,
    share_input_media_for_remix: false,
    category: 'image',
    creation_mode: null,
    model: 'nano-banana-2',
    prompt: `prompt of ${id}`,
    workflow_settings: { model: 'nano-banana-2', aspectRatio: '16:9' },
    template_run_id: null,
    template_run_step_id: null,
    preset_version_id: null,
    remix_recipe_mode: null,
    archived_at: null,
    moderation_removed_at: null,
    ...overrides,
  };
}

const GROUP_POST_ROW = {
  id: GROUP_POST,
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
};

function remix(itemGenerationId: string | null) {
  const stored = createStoredRows({
    posts: [GROUP_POST_ROW],
    post_media: [
      { id: 'row-1', post_id: GROUP_POST, generation_id: PICTURE, sort_order: 0 },
      { id: 'row-2', post_id: GROUP_POST, generation_id: CLIP, sort_order: 1 },
    ],
    generations: [
      creation(PICTURE),
      creation(CLIP, { category: 'video', model: 'kling-3.0' }),
      creation(OUTSIDER),
    ],
    post_resource_bundles: [],
    post_resource_bundle_purchases: [],
    profiles: [],
  });
  return remixShowcasePostForRoute({
    actorUserId: VIEWER,
    referenceId: GROUP_POST,
    itemGenerationId,
    serviceClient: stored.client as unknown as SupabaseClient,
    dependencies: {
      findRemixablePostReferenceByIdOrGenerationId: async () => ({
        id: GROUP_POST,
        generation_id: null,
        user_id: CREATOR,
        category: 'image',
      }) as never,
      isUserRelationshipBlocked: async () => false,
    },
  });
}

describe('remixShowcasePostForRoute for a post of several creations', () => {
  it('opens the editor on the creation in view, credited to the post', async () => {
    const result = await remix(PICTURE);
    expect(result).toMatchObject({
      ok: true,
      body: {
        success: true,
        redirectTo: `/create-image?remix=${PICTURE}&remixPost=${GROUP_POST}`,
        prefill: { prompt: `prompt of ${PICTURE}` },
      },
    });
  });

  it('opens each creation on its own tool', async () => {
    const result = await remix(CLIP);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.body.redirectTo).toBe(`/create-video?remix=${CLIP}&remixPost=${GROUP_POST}`);
  });

  it('starts from the post’s first creation when the request names none', async () => {
    // A client from before these posts, or a card that does not say which creation is in view.
    const result = await remix(null);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.body.redirectTo).toBe(`/create-image?remix=${PICTURE}&remixPost=${GROUP_POST}`);
  });

  it('refuses a creation the post does not hold, whoever made it', async () => {
    expect(await remix(OUTSIDER)).toMatchObject({ ok: false, status: 400 });
  });
});
