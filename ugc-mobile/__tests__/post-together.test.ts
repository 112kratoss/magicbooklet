import { describe, expect, it } from 'vitest';

import { MULTI_CREATION_WORDS } from '@/lib/multi-creation-post-policy/multi-creation-post-policy';
import { PROJECT_MAX_SHOTS } from '@/lib/post-project-policy/post-project-policy';
import {
  buildPostTogetherFormData,
  buildPostTogetherUpdate,
  movePostTogetherItem,
  postTogetherDraftState,
  postTogetherItemsFromPost,
  postTogetherStory,
  readPostTogetherIds,
  readProjectIds,
  suggestPostTogetherTitle,
  type PostTogetherItem,
} from '@/lib/post-together-composer';
import { newProjectHref, postTogetherHref, postTogetherPosition, togglePostTogetherId } from '@/lib/post-together-selection';
import { generationToProfileMediaCard } from '@/lib/profile-view-model';
import type { GenerationListItem, ShowcaseMediaItem } from '@/lib/types';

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

  it('holds at the fifty a project takes', () => {
    const fifty = Array.from({ length: PROJECT_MAX_SHOTS }, (_, index) => `id-${index}`);
    expect(togglePostTogetherId(fifty, 'one-more')).toEqual(fifty);
    expect(togglePostTogetherId(fifty, 'id-0')).toHaveLength(PROJECT_MAX_SHOTS - 1);
  });

  it('opens either composer on them, in that order, and a project on none', () => {
    expect(postTogetherHref([B, A])).toBe(`/post/together?generationIds=${B},${A}`);
    expect(newProjectHref([B, A])).toBe(`/post/project?generationIds=${B},${A}`);
    expect(newProjectHref()).toBe('/post/project');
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

  it('reads up to 50 for a project, or none, which are chosen in its editor', () => {
    const id = (index: number) => A.replace(/a{12}$/, String(index).padStart(12, '0'));
    const ids = (count: number) => Array.from({ length: count }, (_, index) => id(index)).join(',');
    expect(readProjectIds(undefined)).toEqual([]);
    expect(readProjectIds(A)).toEqual([A]);
    expect(readProjectIds(ids(50))).toHaveLength(50);
    expect(readProjectIds(ids(51))).toBeNull();
    expect(readProjectIds(`${A},${A}`)).toBeNull();
    expect(readProjectIds('not-an-id')).toBeNull();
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
    const form = buildPostTogetherFormData({ generationIds: [B, A], title: '  Two models  ', story: '  ', visibility: 'unlisted', isNsfw: false });
    const sent = Object.fromEntries((form as unknown as { entries(): Iterable<[string, string]> }).entries());
    expect(sent).toEqual({
      generationIds: JSON.stringify([B, A]),
      title: 'Two models',
      visibility: 'unlisted',
      isNsfw: 'false',
      postFormat: 'media',
    });
  });

  // Max review of PR 1156: the Story went out as the post's description, which the server holds
  // to 1,000 characters where the field takes 2,000, and which Home and the reel do not draw.
  it('sends the Story as the post’s text, as the post composer does, and the mature mark', () => {
    const form = buildPostTogetherFormData({ generationIds: [A, B], title: 'Two models', story: '  How these were made.  ', visibility: 'public', isNsfw: true });
    const sent = Object.fromEntries((form as unknown as { entries(): Iterable<[string, string]> }).entries());
    expect(sent.body).toBe('How these were made.');
    expect(sent.description).toBeUndefined();
    expect(sent.postFormat).toBe('mixed');
    expect(sent.isNsfw).toBe('true');
  });

  it('sends an edit the words, the mature mark and who sees it alone, so the media and the recipe stay', () => {
    expect(buildPostTogetherUpdate({ title: ' New title ', story: ' ', visibility: 'private', isNsfw: false }))
      .toEqual({ title: 'New title', body: null, description: null, visibility: 'private', isNsfw: false });
    expect(buildPostTogetherUpdate({ title: 't', story: ' The story ', visibility: 'public', isNsfw: true }))
      .toEqual({ title: 't', body: 'The story', description: null, visibility: 'public', isNsfw: true });
  });

  it('opens an edit on the post’s text, or on the caption of a post from before the text was sent', () => {
    expect(postTogetherStory({ body: ' The story ', description: 'An older caption' })).toBe('The story');
    expect(postTogetherStory({ body: null, description: 'An older caption' })).toBe('An older caption');
    expect(postTogetherStory({ body: '', description: null })).toBe('');
  });

  // Finding 14: the draft is read again when the app comes back to the front, and one failed
  // re-read replaced the composer, its order, title and story, with an error page.
  it('keeps the composer on the creations it read, whatever a later read answers', () => {
    expect(postTogetherDraftState({ hasData: true, isError: true, errorStatus: null })).toBe('ready');
    expect(postTogetherDraftState({ hasData: true, isError: false, errorStatus: null })).toBe('ready');
    expect(postTogetherDraftState({ hasData: false, isError: false, errorStatus: null })).toBe('loading');
  });

  it('tells a refusal, which has no retry, from a read that failed, which has', () => {
    expect(postTogetherDraftState({ hasData: false, isError: true, errorStatus: 400 })).toBe('refused');
    expect(postTogetherDraftState({ hasData: false, isError: true, errorStatus: 404 })).toBe('refused');
    expect(postTogetherDraftState({ hasData: false, isError: true, errorStatus: 500 })).toBe('failed');
    expect(postTogetherDraftState({ hasData: false, isError: true, errorStatus: null })).toBe('failed');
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

// Max review of PR 1156, finding 9: a motion run's output is a clip, which the server takes in
// such a post. The library named its kind "motion" where the rule takes picture and clip, so
// every motion creation was refused as "This kind of creation cannot go in a post yet".
describe('which library tiles can be chosen', () => {
  const creation = (overrides: Partial<GenerationListItem>): GenerationListItem => ({
    id: 'gen-1',
    output_url: 'https://cdn.example.com/gen-1.mp4',
    status: 'succeeded',
    created_at: '2026-12-22T10:00:00.000Z',
    model: 'kling-3.0',
    category: 'video',
    title: 'A creation',
    prompt: 'A prompt.',
    ...overrides,
  });

  it('takes a picture, a clip and a motion creation', () => {
    expect(generationToProfileMediaCard(creation({ category: 'image', output_url: 'https://cdn.example.com/gen-1.png' })).postTogetherRefusal).toBeNull();
    expect(generationToProfileMediaCard(creation({})).postTogetherRefusal).toBeNull();
    expect(generationToProfileMediaCard(creation({ creationMode: 'motion' })).postTogetherRefusal).toBeNull();
    expect(generationToProfileMediaCard(creation({ category: 'motion' })).postTogetherRefusal).toBeNull();
  });

  it('still refuses sound and text, which a post of several does not show', () => {
    expect(generationToProfileMediaCard(creation({ category: 'audio', output_url: 'https://cdn.example.com/gen-1.mp3' })).postTogetherRefusal)
      .toBe(MULTI_CREATION_WORDS.refusedKind);
  });
});
