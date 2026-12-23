import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';

import { createStoredRows } from '@/__tests__/fixtures/stored-rows';
import { loadCreationPostDraft } from '@/lib/multi-creation-post-draft';
import { PROJECT_LIMITS } from '@/lib/multi-creation-post-service';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/generation-preview-info', () => ({ loadGenerationPreviewInfoMap: vi.fn(async () => new Map()) }));
vi.mock('@/lib/public-generation-setup', () => ({ loadPublicGenerationSetupCatalog: vi.fn(async () => null) }));

const OWNER = '11111111-1111-4111-8111-111111111111';
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const clip = (id: string) => ({
  id,
  user_id: OWNER,
  status: 'succeeded',
  model: 'kling-4.0',
  category: 'video',
  output_url: `generated_videos/${OWNER}/${id}.mp4`,
  preview_url: null,
  prompt: `prompt of ${id}`,
  cost: 143,
  preview_width: 1280,
  preview_height: 720,
  template_run_id: null,
  template_run_step_id: null,
  preset_version_id: null,
  archived_at: null,
  moderation_removed_at: null,
  remix_recipe_mode: null,
  source_generation_id: null,
  remix_parent_user_id: null,
  remix_origin_user_id: null,
});

// A project's editor takes shots out as well as in: it has to know which of them covers the project.
it('says which of the creations is marked mature on its own post, and that the post will be', async () => {
  const stored = createStoredRows({
    generations: [clip(A), clip(B)],
    posts: [{ id: 'post-of-b', generation_id: B, is_nsfw: true, review_status: 'visible' }],
    post_resource_bundles: [],
    post_media: [{ id: 'no-media', post_id: 'no-post', generation_id: null }],
  });
  const draft = await loadCreationPostDraft({
    adminSupabase: stored.client as unknown as SupabaseClient,
    ownerUserId: OWNER,
    generationIds: [A, B],
    limits: PROJECT_LIMITS,
  });
  if (!draft.ok) throw new Error(draft.error);
  expect(draft.isNsfw).toBe(true);
  expect(draft.items.map((item) => [item.generationId, item.isNsfw])).toEqual([[A, undefined], [B, true]]);
  expect(draft.items[0]).toMatchObject({ mediaKind: 'video', width: 1280, height: 720, creation: { modelLabel: 'Kling 4.0', costCredits: 143 } });
});
