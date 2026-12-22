import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import { createStoredRows, databaseError } from '@/__tests__/fixtures/stored-rows';
import { loadPostCreationAnchors, mayHoldCreationItems } from '@/lib/post-creation-items';

vi.mock('@/lib/backend-logger', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/backend-logger')>(),
  logBackendWarning: vi.fn(),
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
    });
    const anchors = await loadPostCreationAnchors(stored.client as unknown as SupabaseClient, posts);
    expect([...anchors]).toEqual([[GROUP_POST, FIRST]]);
  });

  it('skips a place whose creation was deleted and names the next', async () => {
    const stored = createStoredRows({
      post_media: [
        { id: 'row-1', post_id: GROUP_POST, generation_id: null, sort_order: 0 },
        { id: 'row-2', post_id: GROUP_POST, generation_id: SECOND, sort_order: 1 },
      ],
    });
    const anchors = await loadPostCreationAnchors(stored.client as unknown as SupabaseClient, posts);
    expect(anchors.get(GROUP_POST)).toBe(SECOND);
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
