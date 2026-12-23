import type { SupabaseClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';

import { createStoredRows } from '@/__tests__/fixtures/stored-rows';
import { loadCreationPostDraft } from '@/lib/multi-creation-post-draft';
import { PROJECT_LIMITS } from '@/lib/multi-creation-post-service';
import { leftOutLines } from '../../ugc-mobile/lib/post-project-policy/project-draft';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/generation-preview-info', () => ({ loadGenerationPreviewInfoMap: vi.fn(async () => new Map()) }));
vi.mock('@/lib/public-generation-setup', () => ({ loadPublicGenerationSetupCatalog: vi.fn(async () => null) }));

const OWNER = '11111111-1111-4111-8111-111111111111';
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const D = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const E = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const SOMEONE = '99999999-9999-4999-8999-999999999999';

const clip = (id: string) => ({
  id,
  user_id: OWNER,
  status: 'succeeded',
  model: 'kling-4.0',
  category: 'video',
  output_url: `generated_videos/${OWNER}/${id}.mp4`,
  preview_url: null,
  title: null as string | null,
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

// Max review of PR 1165, finding 22: one creation of the 50 chosen turned all of them away, and
// nothing said which. A preset's result, a remix and one that is sold all look fine in Studio.
it('opens a project on the creations it can hold, and names the others with the reason', async () => {
  const stored = createStoredRows({
    generations: [
      { ...clip(A), preset_version_id: 'preset-1', title: 'Kite over the bay' },
      clip(B),
      { ...clip(C), remix_parent_user_id: SOMEONE, prompt: `  A  gate opens onto\n the arena ${'at dusk '.repeat(9)}` },
      { ...clip(D), user_id: SOMEONE, title: 'Somebody else’s own' },
      { ...clip(E), prompt: null },
    ],
    posts: [{ id: 'post-of-e', generation_id: E, is_nsfw: true, review_status: 'visible' }],
    post_resource_bundles: [{ post_id: 'post-of-e', access_mode: 'paid', status: 'published', retired_at: null }],
    post_media: [{ id: 'no-media', post_id: 'no-post', generation_id: null }],
    account_identity_links: [{ guest_user_id: 'nobody', registered_user_id: 'nobody' }],
  });
  const read = (generationIds: string[], limits?: typeof PROJECT_LIMITS) => loadCreationPostDraft({
    adminSupabase: stored.client as unknown as SupabaseClient, ownerUserId: OWNER, generationIds, ...(limits ? { limits } : {}),
  });
  const draft = await read([A, B, C, D, E], PROJECT_LIMITS);
  if (!draft.ok) throw new Error(draft.error);
  expect(draft.items.map((item) => item.generationId)).toEqual([B]);
  // The mark of one that stays out covers nothing.
  expect(draft.isNsfw).toBe(false);
  expect(leftOutLines(draft.leftOut!)).toEqual([
    // Nothing of someone else's creation is told, its name included.
    'One creation: it could not be found, and may have been deleted.',
    '“Kite over the bay”: a template’s result is published on its own.',
    '“A gate opens onto the arena at dusk at dusk at dusk at dusk…”: a remix of someone else’s post is published on its own, so that its original is credited.',
    'One creation: its recipe is sold, and a project’s recipe is free.',
  ]);
  // With nothing left it still opens, and says why it is empty.
  await expect(read([D], PROJECT_LIMITS)).resolves.toMatchObject({ ok: true, items: [], leftOut: [{ generationId: D }] });
  // A post of several is its creations: it is refused for the first, as its publish would be.
  await expect(read([A, B])).resolves.toMatchObject({ ok: false, code: 'CREATION_ITEM_RECIPE_LOCKED' });
});
