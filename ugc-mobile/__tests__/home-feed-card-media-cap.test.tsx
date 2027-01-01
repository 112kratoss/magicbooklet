(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

import type { NativeMenuModel } from '../lib/native-menu';
import type { ShowcaseFeedItem } from '../lib/types';

type MockProps = { children?: React.ReactNode; style?: unknown } & Record<string, unknown>;

vi.mock('expo-router', () => ({ router: { push: vi.fn() } }));
vi.mock('react-native', () => ({
  Platform: { OS: 'android', select: (options: Record<string, unknown>) => options.android ?? options.default },
  Pressable: ({ children, ...props }: MockProps) => React.createElement('pressable', props, children),
  Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
}));
vi.mock('lucide-react-native', () => {
  const icon = (name: string) => (props: MockProps) => React.createElement(`${name}-icon`, props);
  return Object.fromEntries([
    'ArrowLeft', 'CheckCircle2', 'ChevronLeft', 'Eye', 'FileText', 'Globe', 'Heart', 'Images', 'Lock', 'LockKeyhole',
    'MessageCircle', 'MoreHorizontal', 'Repeat2', 'Share', 'Share2', 'ShoppingBag', 'Wand2', 'X',
  ].map((name) => [name, icon(name)]));
});
// The shell draws only the card's media here, where the feed draws it, under the byline.
vi.mock('@/components/feed-card-shell', () => ({
  FeedCardShell: (props: { media: React.ReactNode }) => React.createElement('media-slot', null, props.media),
  FeedCardAction: () => null,
}));
vi.mock('@/components/native-menu', () => ({ NativeMenu: () => null }));
// What the zoom source is given is what places the picture in its row.
vi.mock('@/components/media-zoom', () => ({
  MediaZoomSourceView: ({ children, style }: MockProps) => React.createElement('zoom-source', { style }, children),
  useMediaZoomSource: () => ({ capture: () => undefined, prepare: () => undefined, appleZoomId: null }),
}));
vi.mock('@/components/post-text-block', () => ({ PostReadMore: () => null, PostTextBlock: () => null }));
vi.mock('@/components/post-view-count', () => ({ PostViewCount: () => null }));
vi.mock('@/components/remix-credit-line', () => ({ RemixCreditLine: () => null }));
vi.mock('@/components/save-heart', () => ({ SaveHeart: () => null }));
vi.mock('@/components/showcase-media-preview', () => ({
  ShowcaseMediaPreview: ({ width, height }: { width: number; height: number }) => React.createElement('media-preview', { width, height }),
}));

import { HomeFeedCardView } from '../components/home-feed-card';
import { feedMediaMaxHeight, homeFeedColumn } from '../lib/readable-column';
import { showcaseToHomeFeedCard } from '../lib/home-feed-view-model';

/**
 * Cap and centre on a Home card (`lib/readable-column.ts`): past the cap a
 * picture keeps the frame's shape, narrower, and only then is it centred in
 * its row. With no cap, a phone's window, the card is drawn as it always was.
 */

/** A post whose cover is a 4:5 picture. */
function portraitPost(): ShowcaseFeedItem {
  return {
    id: 'post-1',
    mediaUrl: 'https://example.com/cover.jpg',
    mediaKind: 'image',
    mediaItems: [{
      id: 'media-1',
      url: 'https://example.com/cover.jpg',
      kind: 'image',
      width: 1080,
      height: 1350,
      sortOrder: 0,
    }],
    model: 'manual',
    title: 'Mist over the tea hills',
    prompt: '',
    body: '',
    category: 'image',
    postFormat: 'media',
    saveCount: 0,
    remixCount: 0,
    commentCount: 0,
    createdAt: '2026-11-25T08:00:00.000Z',
    creator: { id: 'creator-1', username: 'luna', name: 'Luna', avatar: null },
    generationId: null,
    asset: null,
    canRemix: false,
  } as unknown as ShowcaseFeedItem;
}

/** Home's card in a window this size, as the dashboard sizes it. */
function renderCardIn(window: { width: number; height: number }) {
  const column = homeFeedColumn(window.width);
  const padding = column.width < 390 ? 15 : 18;
  const noop = () => undefined;
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => {
    tree = renderer.create(
      <HomeFeedCardView
        card={showcaseToHomeFeedCard(portraitPost(), new Date('2026-11-25T10:00:00.000Z'))}
        contentWidth={column.width - padding * 2}
        mediaMaxHeight={feedMediaMaxHeight(window.width, window.height)}
        onOpen={noop}
        onReadMore={noop}
        onFeedbackOpen={noop}
        feedbackMenu={{ sections: [] } as unknown as NativeMenuModel}
        onCreatorOpen={noop}
        onSave={noop}
        onComments={noop}
        onRemix={noop}
        onOpenShots={noop}
        onShare={noop}
        onAssetPress={noop}
      />,
    );
  });
  const preview = tree.root.find((node) => String(node.type) === 'media-preview');
  const place = tree.root.find((node) => String(node.type) === 'zoom-source');
  const frame = { width: preview.props.width as number, height: preview.props.height as number, style: place.props.style };
  renderer.act(() => tree.unmount());
  return frame;
}

describe('a Home card picture, capped and centred', () => {
  // Each render prints react-test-renderer's deprecation notice; held back, so
  // the file adds no console traffic. Anything else still prints.
  let consoleError: MockInstance<typeof console.error>;
  beforeEach(() => {
    const print = console.error.bind(console);
    consoleError = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      if (typeof args[0] === 'string' && args[0].startsWith('react-test-renderer is deprecated')) return;
      print(...args);
    });
  });
  afterEach(() => consoleError.mockRestore());

  it("draws a phone's card as it always has: the full row, 1.25 times as tall, placed by nothing", () => {
    // A Pixel 9a held upright: 411 wide, 18 each side, 1 of inset each side of the picture.
    expect(renderCardIn({ width: 411, height: 923 })).toEqual({ width: 373, height: 466, style: undefined });
    // A 440pt iPhone Pro Max: the page stops at 430, from the left edge, as before.
    expect(renderCardIn({ width: 440, height: 956 })).toEqual({ width: 392, height: 490, style: undefined });
  });

  it('leaves a tablet or a foldable uncapped: the column is 430, its tallest picture under any cap', () => {
    for (const window of [{ width: 701, height: 841 }, { width: 800, height: 1280 }, { width: 1280, height: 800 }]) {
      expect(renderCardIn(window)).toEqual({ width: 392, height: 490, style: undefined });
    }
  });

  it('shortens a picture past 80% of a short wide window, keeping its shape, and centres it in its row', () => {
    // A phone held sideways: a wide window 411 tall, where the picture was 490.
    const frame = renderCardIn({ width: 923, height: 411 });
    expect(frame).toEqual({ width: 263, height: 329, style: { alignSelf: 'center' } });
    expect(Math.abs(frame.width / frame.height - 392 / 490)).toBeLessThan(0.005);
  });
});
