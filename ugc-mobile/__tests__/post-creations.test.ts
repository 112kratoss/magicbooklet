import { describe, expect, it } from 'vitest';

import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import { creationInView, feedCardMediaIndex, holdsCreations, immersiveItemForCreation, postCreations } from '@/lib/post-creations';
import { getShowcaseRemixAccess } from '@/lib/showcase-remix-access';
import { getRemixSourceThumbnailUrl } from '@/lib/viewer-actions';
import type { ShowcaseFeedItem, ShowcaseMediaItem } from '@/lib/types';

/**
 * A post of several creations as the app reads it (owner, 2026-12-22): the post links no
 * creation itself, each of its media names one, and Remix starts from the one in view.
 */

const KLING = { generationId: 'gen-clip', model: 'kling-4.0', modelLabel: 'Kling 4.0' };
const BANANA = { generationId: 'gen-picture', model: 'nano-banana-2', modelLabel: 'Nano Banana 2.0' };

function media(id: string, mediaKind: 'image' | 'video', creation?: typeof KLING | null): ShowcaseMediaItem {
  return { id, url: `https://cdn.example.test/${id}`, mediaKind, sortOrder: 0, ...(creation === undefined ? {} : { creation }) } as ShowcaseMediaItem;
}

const GROUP = [media('m1', 'video', KLING), media('m2', 'image', BANANA)];
const GALLERY = [media('u1', 'image'), media('u2', 'image')];

describe('a post of several creations', () => {
  it('is known by a place that names its creation', () => {
    expect(holdsCreations(GROUP)).toBe(true);
    expect(holdsCreations(GALLERY)).toBe(false);
    expect(holdsCreations(null)).toBe(false);
    expect(postCreations(GROUP)).toEqual([KLING, BANANA]);
    expect(postCreations(GALLERY)).toEqual([]);
  });

  it('names the creation in view, and none where its creation was deleted', () => {
    expect(creationInView(GROUP, 0)).toEqual(KLING);
    expect(creationInView(GROUP, 1)).toEqual(BANANA);
    // The details page after the media keeps the last; a place before the first, the first.
    expect(creationInView(GROUP, 5)).toEqual(BANANA);
    expect(creationInView(GROUP, -1)).toEqual(KLING);
    const oneDeleted = [media('m1', 'video', null), media('m2', 'image', BANANA)];
    expect(creationInView(oneDeleted, 0)).toBeNull();
    expect(creationInView(oneDeleted, 1)).toEqual(BANANA);
    expect(creationInView(GALLERY, 0)).toBeNull();
  });

  it('reads as the creation in view for a Remix: its id, its tool and its model, no prompt of the post', () => {
    const post = {
      id: 'post-1',
      generationId: null,
      recreateTool: 'image',
      recreatePrompt: 'the post title',
      details: { model: null, title: 'Two models' },
    } as unknown as ImmersivePreviewItem;
    expect(immersiveItemForCreation(post, GROUP[0])).toMatchObject({
      generationId: 'gen-clip',
      recreateTool: 'video',
      recreatePrompt: '',
      details: { model: 'kling-4.0', title: 'Two models' },
    });
    expect(immersiveItemForCreation(post, GROUP[1])).toMatchObject({ generationId: 'gen-picture', recreateTool: 'image' });
  });

  it('shows the creation being remixed in the creator, not the post\u2019s cover', () => {
    // On the simulator (2026-12-22) Remix from the second creation opened on that creation's
    // model and prompt under the first one's picture: the source row reads the first media.
    const withPosters = [
      { ...GROUP[0], previewUrl: 'https://cdn.example.test/m1-poster' },
      { ...GROUP[1], previewUrl: 'https://cdn.example.test/m2-poster' },
    ] as ShowcaseMediaItem[];
    const post = { id: 'post-1', generationId: null, recreateTool: 'video', mediaKind: 'video', mediaItems: withPosters } as unknown as ImmersivePreviewItem;
    const remixed = immersiveItemForCreation(post, withPosters[1]);
    expect(getRemixSourceThumbnailUrl(remixed)).toBe('https://cdn.example.test/m2-poster');
    expect(remixed.mediaKind).toBe('image');
    expect(remixed.mediaItems.map((item) => item.id)).toEqual(['m2', 'm1']);
    expect(post.mediaItems.map((item) => item.id)).toEqual(['m1', 'm2']);
  });

  it('opens a motion creation in the motion creator, though its media is a clip', () => {
    // A motion-control run's output is a video file; only the creation says it was motion
    // (`creation_mode`), as a single creation's post does (`toolForShowcaseItem`).
    const motion = media('m9', 'video', { generationId: 'gen-motion', model: 'kling-3.0', modelLabel: 'Kling 3.0', creationMode: 'motion' } as typeof KLING);
    const post = { id: 'post-1', generationId: null, recreateTool: 'video', mediaItems: [GROUP[0], motion] } as unknown as ImmersivePreviewItem;
    expect(immersiveItemForCreation(post, motion)).toMatchObject({ generationId: 'gen-motion', recreateTool: 'motion' });
    expect(immersiveItemForCreation(post, GROUP[0])).toMatchObject({ recreateTool: 'video' });
  });

  it('leaves a post with a creation of its own, and a place with none, as they are', () => {
    const own = { id: 'post-2', generationId: 'gen-own', recreateTool: 'image', recreatePrompt: 'p' } as unknown as ImmersivePreviewItem;
    expect(immersiveItemForCreation(own, GROUP[0])).toBe(own);
    const group = { id: 'post-1', generationId: null, recreateTool: 'image', recreatePrompt: 'p' } as unknown as ImmersivePreviewItem;
    expect(immersiveItemForCreation(group, media('m3', 'image', null))).toBe(group);
    expect(immersiveItemForCreation(group, null)).toBe(group);
  });
});

// Max review of PR 1156, finding 7: Home's list reuses a card for another post, and a card that
// kept its place in plain state showed the chip of creation 1 and remixed creation 3.
describe('a feed card reused for another post', () => {
  it('keeps the place reported for its own post, and starts another post at its first', () => {
    const place = { postId: 'post-1', index: 2 };
    expect(feedCardMediaIndex(place, 'post-1')).toBe(2);
    expect(feedCardMediaIndex(place, 'post-2')).toBe(0);
    expect(creationInView(GROUP, feedCardMediaIndex({ postId: 'post-1', index: 1 }, 'post-2'))).toBe(KLING);
  });
});

describe('getShowcaseRemixAccess on a post of several creations', () => {
  const post = (overrides: Partial<ShowcaseFeedItem>) => ({
    id: 'post-1',
    generationId: null,
    mediaItems: GROUP,
    canRemix: false,
    remixCapability: 'unlock_required',
    asset: { accessMode: 'free', allowRemix: true, priceUsdCents: 0 },
    ...overrides,
  }) as unknown as ShowcaseFeedItem;

  it('offers Remix as a creation post does: open, or behind its free recipe', () => {
    expect(getShowcaseRemixAccess(post({ canRemix: true }))).toBe('open');
    expect(getShowcaseRemixAccess(post({}))).toBe('free-unlock');
  });

  it('offers none on an uploaded gallery, or once every creation is deleted', () => {
    expect(getShowcaseRemixAccess(post({ mediaItems: GALLERY, canRemix: true }))).toBeNull();
    expect(getShowcaseRemixAccess(post({ mediaItems: [media('m1', 'video', null)], canRemix: true }))).toBeNull();
  });
});
