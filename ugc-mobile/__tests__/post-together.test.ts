import { describe, expect, it } from 'vitest';

import { MULTI_CREATION_MAX_ITEMS, MULTI_CREATION_WORDS } from '@/lib/multi-creation-post-policy/multi-creation-post-policy';
import {
  buildPostTogetherFormData,
  buildPostTogetherUpdate,
  movePostTogetherItem,
  postTogetherItemsFromPost,
  readPostTogetherIds,
  suggestPostTogetherTitle,
  type PostTogetherItem,
} from '@/lib/post-together-composer';
import { postTogetherHref, postTogetherPosition, togglePostTogetherId } from '@/lib/post-together-selection';
import type { ShowcaseMediaItem } from '@/lib/types';

/** The library's "Post together" and the composer it opens (owner, 2026-12-22). */

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

describe('choosing creations', () => {
  it('numbers them in the order chosen, and takes one out on a second press', () => {
    let ids = togglePostTogetherId([], B);
    ids = togglePostTogetherId(ids, A);
    expect(ids).toEqual([B, A]);
    expect(postTogetherPosition(ids, B)).toBe(1);
    expect(postTogetherPosition(ids, A)).toBe(2);
    expect(postTogetherPosition(ids, C)).toBeNull();
    // The ones after it move up.
    expect(togglePostTogetherId(ids, B)).toEqual([A]);
  });

  it('holds at five', () => {
    const five = Array.from({ length: MULTI_CREATION_MAX_ITEMS }, (_, index) => `id-${index}`);
    expect(togglePostTogetherId(five, 'one-more')).toEqual(five);
    expect(togglePostTogetherId(five, 'id-0')).toHaveLength(MULTI_CREATION_MAX_ITEMS - 1);
  });

  it('opens the composer on them, in that order', () => {
    expect(postTogetherHref([B, A])).toBe(`/post/together?generationIds=${B},${A}`);
  });
});

describe('the composer', () => {
  it('reads 2 to 5 different creation ids from its link, and nothing else', () => {
    expect(readPostTogetherIds(`${B},${A}`)).toEqual([B, A]);
    expect(readPostTogetherIds([`${A}, ${B.toUpperCase()}`])).toEqual([A, B]);
    expect(readPostTogetherIds(A)).toBeNull();
    expect(readPostTogetherIds(`${A},${A}`)).toBeNull();
    expect(readPostTogetherIds(`${A},not-an-id`)).toBeNull();
    expect(readPostTogetherIds(Array.from({ length: 6 }, (_, index) => A.replace(/a$/, String(index))).join(','))).toBeNull();
    expect(readPostTogetherIds(undefined)).toBeNull();
  });

  const item = (generationId: string, modelLabel: string): PostTogetherItem => ({
    generationId,
    mediaKind: 'image',
    previewUrl: null,
    creation: { generationId, model: modelLabel.toLowerCase(), modelLabel },
  });

  it('moves a card a step and suggests the title in the new order', () => {
    const items = [item(A, 'Kling 4.0'), item(B, 'Seedance 2'), item(C, 'Kling 4.0')];
    expect(suggestPostTogetherTitle(items, 100)).toBe('Kling 4.0 and Seedance 2');
    const moved = movePostTogetherItem(items, 1, 0);
    expect(moved.map((entry) => entry.generationId)).toEqual([B, A, C]);
    expect(suggestPostTogetherTitle(moved, 100)).toBe('Seedance 2 and Kling 4.0');
    // Past either end nothing moves.
    expect(movePostTogetherItem(items, 0, -1)).toEqual(items);
    expect(movePostTogetherItem(items, 2, 3)).toEqual(items);
    expect(suggestPostTogetherTitle(items, 9)).toBe('Kling 4.0');
  });

  it('sends a create the ids in order, the words and who sees it, and no media', () => {
    const form = buildPostTogetherFormData({ generationIds: [B, A], title: '  Two models  ', description: '  ', visibility: 'unlisted' });
    const sent = Object.fromEntries((form as unknown as { entries(): Iterable<[string, string]> }).entries());
    expect(sent).toEqual({
      generationIds: JSON.stringify([B, A]),
      title: 'Two models',
      visibility: 'unlisted',
      postFormat: 'media',
    });
  });

  it('sends an edit the words and who sees it alone, so the media and the recipe stay', () => {
    expect(buildPostTogetherUpdate({ title: ' New title ', description: ' ', visibility: 'private' }))
      .toEqual({ title: 'New title', description: null, visibility: 'private' });
    expect(Object.keys(buildPostTogetherUpdate({ title: 't', description: 'c', visibility: 'public' })).sort())
      .toEqual(['description', 'title', 'visibility']);
  });

  it('draws a published post’s places as they stand, a deleted creation’s named as that', () => {
    const media = [
      { id: 'm1', url: 'u1', previewUrl: 'p1', mediaKind: 'video', creation: { generationId: A, model: 'kling-4.0', modelLabel: 'Kling 4.0' } },
      { id: 'm2', url: 'u2', displayUrl: 'd2', previewUrl: null, mediaKind: 'image', creation: null },
      { id: 'm3', url: 'u3', previewUrl: null, mediaKind: 'video' },
    ] as unknown as ShowcaseMediaItem[];
    expect(postTogetherItemsFromPost(media)).toEqual([
      { generationId: A, mediaKind: 'video', previewUrl: 'p1', creation: { generationId: A, model: 'kling-4.0', modelLabel: 'Kling 4.0' } },
      { generationId: 'm2', mediaKind: 'image', previewUrl: 'd2', creation: { generationId: 'm2', model: '', modelLabel: MULTI_CREATION_WORDS.removedCreation } },
      // A clip is never drawn from the clip itself.
      { generationId: 'm3', mediaKind: 'video', previewUrl: null, creation: { generationId: 'm3', model: '', modelLabel: MULTI_CREATION_WORDS.removedCreation } },
    ]);
  });
});
