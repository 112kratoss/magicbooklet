import { describe, expect, it } from 'vitest';

import {
  CREATOR_START_POSTS_SHOWN,
  handStartPosts,
  orderStartPosts,
  pickStartPosts,
  startPostRemixCost,
  type CreatorStartPost,
} from '@/lib/creator-start-posts';
import { HOME_SHELF_MAX_CREATIONS } from '@/lib/home-shelf';

/**
 * "Start from a post" (owner, 2026-10-28): each card's Remix is priced as the remix the page
 * will open, from the run the server priced ahead. Since 2026-11-01 (owner) a remix opens on
 * its original's model and settings whatever the balance, so the price is that run's.
 */

function post(overrides: Partial<CreatorStartPost> = {}): CreatorStartPost {
  return {
    kind: 'creation',
    id: 'post-1',
    title: 'Kung fu cats',
    tool: 'video',
    posterUrl: 'https://cdn.example/poster.webp',
    posterThumbhash: null,
    clipUrl: 'https://cdn.example/clip.mp4',
    modelName: 'Kling 3.0 Cinematic',
    price: { kind: 'credits', credits: 42 },
    fitsWelcomeCredits: false,
    badge: null,
    creator: { id: 'creator-1', username: 'fluffy', name: 'Fluffy' },
    makeHref: '/create-video?remix=gen-1&remixPost=post-1',
    remix: null,
    modelId: 'kling-3.0-video',
    ...overrides,
  };
}

describe('the remix a start post offers', () => {
  it('costs the run on the post\'s own model, as the server priced it', () => {
    expect(startPostRemixCost(post({ remix: { cost: 140 } }))).toBe(140);
  });

  it('keeps the shelf\'s own price where nothing was forecast (an image, a motion, an unreadable run)', () => {
    expect(startPostRemixCost(post({ tool: 'image', price: { kind: 'credits', credits: 8 } }))).toBe(8);
    expect(startPostRemixCost(post({ price: { kind: 'clip-length' } }))).toBeNull();
    expect(startPostRemixCost(post({ price: null }))).toBeNull();
  });
});

describe('the order of the start posts', () => {
  it('puts the creator\'s own tool first, then the rest, each in the shelf\'s order (owner, 2026-10-28)', () => {
    const shelf = [
      post({ id: 'image-1', tool: 'image' }),
      post({ id: 'video-1', tool: 'video' }),
      post({ id: 'image-2', tool: 'image' }),
      post({ id: 'video-2', tool: 'video' }),
    ];
    expect(orderStartPosts(shelf, 'video').map((item) => item.id)).toEqual(['video-1', 'video-2', 'image-1', 'image-2']);
    expect(orderStartPosts(shelf, 'image').map((item) => item.id)).toEqual(['image-1', 'image-2', 'video-1', 'video-2']);
    expect(orderStartPosts(shelf, 'motion').map((item) => item.id)).toEqual(['image-1', 'video-1', 'image-2', 'video-2']);
  });
});

describe('the start posts a creator picks', () => {
  // The shelf is the posts trending this week, then the pins (owner, 2026-12-21: "same tool
  // should be first , then trending items").
  const shelf = [
    ...['image-1', 'image-2', 'image-3', 'image-4', 'image-5', 'image-6'].map((id) => post({ id, tool: 'image' })),
    post({ id: 'video-1', tool: 'video' }),
    post({ id: 'motion-1', tool: 'motion' }),
    post({ id: 'video-2', tool: 'video' }),
  ];

  it('fills its row with its own tool first, from the whole shelf, not from what leads Home', () => {
    expect(pickStartPosts(shelf, 'video', 6).map((item) => item.id))
      .toEqual(['video-1', 'video-2', 'image-1', 'image-2', 'image-3', 'image-4']);
  });

  it('holds no more than the row, even of its own tool', () => {
    expect(pickStartPosts(shelf, 'image', 6).map((item) => item.id))
      .toEqual(['image-1', 'image-2', 'image-3', 'image-4', 'image-5', 'image-6']);
  });

  it('shows the rest in the shelf\'s order where its own tool has none', () => {
    expect(pickStartPosts(shelf.slice(6), 'image', 6).map((item) => item.id)).toEqual(['video-1', 'motion-1', 'video-2']);
  });
});

// Owner, 2026-12-21: "we have to show the same model list also". Within the creator's own tool,
// the posts made with the model it is on come first.
describe('the start posts for the model the creator is on', () => {
  const shelf = [
    post({ id: 'image-1', tool: 'image', modelId: 'nano-banana-2' }),
    post({ id: 'video-kling', tool: 'video', modelId: 'kling-3.0-video' }),
    post({ id: 'video-seedance-1', tool: 'video', modelId: 'seedance-2-mini' }),
    post({ id: 'image-2', tool: 'image', modelId: 'seedance-2-mini' }),
    post({ id: 'video-seedance-2', tool: 'video', modelId: 'seedance-2-mini' }),
  ];

  it('come first within the tool, each group in the shelf\'s order', () => {
    expect(orderStartPosts(shelf, 'video', 'seedance-2-mini').map((item) => item.id))
      .toEqual(['video-seedance-1', 'video-seedance-2', 'video-kling', 'image-2', 'image-1']);
  });

  it('leave the tool\'s order alone where no post was made with the model, or none is known', () => {
    const byTool = ['video-kling', 'video-seedance-1', 'video-seedance-2', 'image-1', 'image-2'];
    expect(orderStartPosts(shelf, 'video', 'veo-3').map((item) => item.id)).toEqual(byTool);
    expect(orderStartPosts(shelf, 'video', null).map((item) => item.id)).toEqual(byTool);
  });

  it('are picked from past the row, so the model\'s posts further down the shelf are in it', () => {
    const many = [
      ...['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => post({ id, tool: 'video', modelId: 'kling-3.0-video' })),
      post({ id: 'seedance', tool: 'video', modelId: 'seedance-2-mini' }),
    ];
    expect(pickStartPosts(many, 'video', CREATOR_START_POSTS_SHOWN, 'seedance-2-mini').map((item) => item.id))
      .toEqual(['seedance', 'a', 'b', 'c', 'd', 'e']);
  });

  it('are shown as many as Home\'s row', () => {
    expect(CREATOR_START_POSTS_SHOWN).toBe(HOME_SHELF_MAX_CREATIONS);
  });
});

// PR 1137's review: the page was handed the first eighteen of the shelf by tool alone, so a model's
// only post past the eighteenth never reached it, though the shelf had it.
describe('the start posts handed to a creator page', () => {
  const video = (id: string, modelId: string | null) => post({ id, tool: 'video', modelId });
  const image = (id: string, modelId: string | null) => post({ id, tool: 'image', modelId });
  const shelf = [
    image('nano-1', 'nano-banana-2'),
    ...['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8'].map((id) => video(id, 'kling-3.0-video')),
    image('nano-2', 'nano-banana-2'),
    video('none-1', null),
    ...['s1', 'k9', 's2'].map((id) => video(id, id.startsWith('s') ? 'seedance-2-mini' : 'kling-3.0-video')),
    ...['nano-3', 'nano-4', 'nano-5', 'nano-6', 'nano-7'].map((id) => image(id, 'nano-banana-2')),
    image('seedream-1', 'seedream-4'),
    post({ id: 'motion-1', tool: 'motion', modelId: 'kling-3.0-motion' }),
  ];
  const models = [null, 'kling-3.0-video', 'seedance-2-mini', 'nano-banana-2', 'seedream-4', 'kling-3.0-motion', 'veo-3'];

  it('are, for every model the page may be on, enough for the six it would show from the whole shelf', () => {
    for (const tool of ['video', 'image', 'motion'] as const) {
      const handed = handStartPosts(shelf, tool);
      for (const modelId of models) {
        expect(pickStartPosts(handed, tool, CREATOR_START_POSTS_SHOWN, modelId).map((item) => item.id), `${tool} on ${modelId}`)
          .toEqual(pickStartPosts(shelf, tool, CREATOR_START_POSTS_SHOWN, modelId).map((item) => item.id));
      }
    }
  });

  it('hold no more than six of a model, and every model\'s first six however far down the shelf', () => {
    const handed = handStartPosts(shelf, 'video').map((item) => item.id);
    expect(handed.filter((id) => /^k\d/.test(id))).toEqual(['k1', 'k2', 'k3', 'k4', 'k5', 'k6']);
    expect(handed).toEqual(expect.arrayContaining(['s1', 's2', 'none-1', 'seedream-1', 'motion-1']));
    expect(handed.filter((id) => id.startsWith('nano'))).toEqual(['nano-1', 'nano-2', 'nano-3', 'nano-4', 'nano-5', 'nano-6']);
  });

  it('come in the shelf\'s order, the page\'s own tool first', () => {
    expect(handStartPosts(shelf, 'video').map((item) => item.id)).toEqual([
      'k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'none-1', 's1', 's2',
      'nano-1', 'nano-2', 'nano-3', 'nano-4', 'nano-5', 'nano-6', 'seedream-1', 'motion-1',
    ]);
  });
});
