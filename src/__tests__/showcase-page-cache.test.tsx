import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SHOWCASE_INITIAL_RENDER_COUNT } from '@/lib/showcase';

const getServerAuthStateMock = vi.fn();
const headersMock = vi.fn();
const getShowcaseFeedPageMock = vi.fn();
const getInlineShowcasePriorityPosterMock = vi.fn();
const showcaseClientPropsMock = vi.fn();
const sourceToolCatalog = vi.hoisted(() => [
  { slug: 'magicbooklet', label: 'magicbooklet', models: [], supportedMediaKinds: ['image', 'video'] },
]);

vi.mock('@/lib/supabase-server', () => ({
  getServerAuthState: () => getServerAuthStateMock(),
}));

vi.mock('next/headers', () => ({
  headers: () => headersMock(),
}));

vi.mock('@/lib/showcase-feed', () => ({
  getShowcaseFeedPage: (options: unknown) => getShowcaseFeedPageMock(options),
}));

vi.mock('@/lib/source-tools-server', () => ({
  listSourceToolsCatalog: () => Promise.resolve(sourceToolCatalog),
}));

vi.mock('@/lib/showcase-priority-poster', () => ({
  getInlineShowcasePriorityPoster: (sourceUrl: string) => (
    getInlineShowcasePriorityPosterMock(sourceUrl)
  ),
}));

vi.mock('@/app/showcase/ShowcaseBootstrapClient', () => ({
  default: (props: unknown) => {
    showcaseClientPropsMock(props);
    return <div data-testid="showcase-client" />;
  },
}));

describe('ShowcasePage cacheability', () => {
  beforeEach(() => {
    vi.resetModules();
    getServerAuthStateMock.mockReset();
    headersMock.mockReset();
    getShowcaseFeedPageMock.mockReset();
    getInlineShowcasePriorityPosterMock.mockReset();
    getInlineShowcasePriorityPosterMock.mockResolvedValue(null);
    showcaseClientPropsMock.mockReset();
    getServerAuthStateMock.mockImplementation(() => {
      throw new Error('Showcase should not read server auth for cacheable public content');
    });
    headersMock.mockImplementation(() => {
      throw new Error('Showcase should not read request headers for cacheable public content');
    });
    getShowcaseFeedPageMock.mockResolvedValue({
      items: [],
      pageInfo: {
        hasMore: false,
        nextOffset: null,
        limit: 24,
        offset: 0,
      },
    });
  });

  it('renders the initial feed without request-time auth or header dependencies', async () => {
    const { default: ShowcasePage } = await import('@/app/showcase/(feed)/page');

    render(await ShowcasePage({ searchParams: Promise.resolve({}) }));

    expect(screen.getByTestId('showcase-client')).toBeInTheDocument();
    expect(getServerAuthStateMock).not.toHaveBeenCalled();
    expect(headersMock).not.toHaveBeenCalled();
    expect(getShowcaseFeedPageMock).toHaveBeenCalledWith(expect.objectContaining({
      viewerUserId: null,
      countryCode: null,
      limit: 12,
    }));
  });

  it('keeps nonzero offset pages at the normal continuation size', async () => {
    const { default: ShowcasePage } = await import('@/app/showcase/(feed)/page');

    render(await ShowcasePage({ searchParams: Promise.resolve({ offset: '12' }) }));

    expect(getShowcaseFeedPageMock).toHaveBeenCalledWith(expect.objectContaining({
      limit: 12,
      offset: 12,
    }));
  });

  it('emits one server-owned preload for the initial priority video poster', async () => {
    getShowcaseFeedPageMock.mockResolvedValue({
      items: [
        {
          id: 'video-post',
          postFormat: 'media',
          mediaUrl: 'https://example.com/video.mp4',
          mediaKind: 'video',
          mediaItems: [
            {
              id: 'video-cover',
              url: 'https://example.com/video.mp4',
              previewUrl: 'https://example.com/video-preview.webp',
              mediaKind: 'video',
              sortOrder: 0,
            },
          ],
        },
      ],
      pageInfo: {
        hasMore: false,
        nextOffset: null,
        limit: 12,
        offset: 0,
      },
    });
    const { default: ShowcasePage } = await import('@/app/showcase/(feed)/page');

    render(await ShowcasePage({ searchParams: Promise.resolve({ category: 'video' }) }));

    const preloads = document.querySelectorAll('link[rel="preload"][as="image"]');
    expect(preloads).toHaveLength(1);
    expect(preloads[0]).toHaveAttribute('href', 'https://example.com/video-preview.webp');
    expect(preloads[0]).toHaveAttribute('fetchpriority', 'high');
  });

  it('inlines a generated priority poster without emitting a duplicate preload', async () => {
    const sourceUrl = 'https://project.supabase.co/storage/v1/object/public/showcase_media/posts/post-1/0/cover.preview.abcdef0123456789.webp';
    const dataUrl = 'data:image/webp;base64,UklGRgAAAABXRUJQ';
    getInlineShowcasePriorityPosterMock.mockResolvedValue(dataUrl);
    getShowcaseFeedPageMock.mockResolvedValue({
      items: [{
        id: 'video-post',
        postFormat: 'media',
        mediaUrl: 'https://example.com/video.mp4',
        mediaKind: 'video',
        mediaItems: [{
          id: 'video-cover',
          url: 'https://example.com/video.mp4',
          previewUrl: sourceUrl,
          mediaKind: 'video',
          sortOrder: 0,
        }],
      }],
      pageInfo: {
        hasMore: false,
        nextOffset: null,
        limit: 12,
        offset: 0,
      },
    });
    const { default: ShowcasePage } = await import('@/app/showcase/(feed)/page');

    render(await ShowcasePage({ searchParams: Promise.resolve({}) }));

    expect(getInlineShowcasePriorityPosterMock).toHaveBeenCalledWith(sourceUrl);
    expect(document.querySelector('link[rel="preload"][as="image"]')).toBeNull();
    expect(showcaseClientPropsMock).toHaveBeenLastCalledWith(expect.objectContaining({
      initialPriorityPoster: {
        postId: 'video-post',
        mediaId: 'video-cover',
        dataUrl,
      },
    }));
  });

  // An image post's first tile was left to load beside the scripts: 3.2 s on
  // Lighthouse's phone against a 2.5 s budget (2026-12-28).
  it('inlines the first tile\'s picture for an image post as for a video', async () => {
    const sourceUrl = 'https://project.supabase.co/storage/v1/object/public/showcase_media/posts/post-1/0/cover.preview.abcdef0123456789.webp';
    const dataUrl = 'data:image/webp;base64,UklGRgAAAABXRUJQ';
    getInlineShowcasePriorityPosterMock.mockResolvedValue(dataUrl);
    getShowcaseFeedPageMock.mockResolvedValue({
      items: [{
        id: 'image-post',
        postFormat: 'media',
        mediaUrl: 'https://example.com/image.png',
        mediaKind: 'image',
        mediaItems: [{ id: 'image-cover', url: 'https://example.com/image.png', previewUrl: sourceUrl, mediaKind: 'image', sortOrder: 0 }],
      }],
      pageInfo: { hasMore: false, nextOffset: null, limit: 12, offset: 0 },
    });
    const { default: ShowcasePage } = await import('@/app/showcase/(feed)/page');

    render(await ShowcasePage({ searchParams: Promise.resolve({}) }));

    expect(getInlineShowcasePriorityPosterMock).toHaveBeenCalledWith(sourceUrl);
    expect(showcaseClientPropsMock).toHaveBeenLastCalledWith(expect.objectContaining({
      initialPriorityPoster: { postId: 'image-post', mediaId: 'image-cover', dataUrl },
    }));
  });

  it('skips feed-only text posts when selecting the priority video poster', async () => {
    getShowcaseFeedPageMock.mockResolvedValue({
      items: [
        {
          id: 'text-only-post',
          category: 'text',
          postFormat: 'text',
          mediaUrl: null,
          mediaItems: [],
        },
        {
          id: 'first-tile-video',
          category: 'video',
          postFormat: 'media',
          mediaUrl: 'https://example.com/priority.mp4',
          mediaKind: 'video',
          mediaItems: [{
            id: 'priority-cover',
            url: 'https://example.com/priority.mp4',
            previewUrl: 'https://example.com/priority.webp',
            mediaKind: 'video',
            sortOrder: 0,
          }],
        },
      ],
      pageInfo: {
        hasMore: false,
        nextOffset: null,
        limit: 12,
        offset: 0,
      },
    });
    const { default: ShowcasePage } = await import('@/app/showcase/(feed)/page');

    render(await ShowcasePage({ searchParams: Promise.resolve({}) }));

    expect(document.querySelector('link[rel="preload"][as="image"]'))
      .toHaveAttribute('href', 'https://example.com/priority.webp');
  });

  it('preloads the first tile\'s picture alone when it cannot be inlined, never media outside the tileable bootstrap prefix', async () => {
    getShowcaseFeedPageMock.mockResolvedValue({
      items: [
        // Fill the whole tileable prefix with images, so the video sits past it.
        ...Array.from({ length: SHOWCASE_INITIAL_RENDER_COUNT }, (_, index) => ({
          id: `image-${index + 1}`,
          category: 'image',
          postFormat: 'media',
          mediaUrl: `https://example.com/image-${index + 1}.webp`,
          mediaKind: 'image',
          mediaItems: [{
            id: `image-cover-${index + 1}`,
            url: `https://example.com/image-${index + 1}.webp`,
            previewUrl: `https://example.com/image-${index + 1}-preview.webp`,
            mediaKind: 'image',
            sortOrder: 0,
          }],
        })),
        {
          id: 'deferred-video',
          postFormat: 'media',
          mediaItems: [{
            id: 'deferred-cover',
            url: 'https://example.com/deferred.mp4',
            previewUrl: 'https://example.com/deferred.webp',
            mediaKind: 'video',
            sortOrder: 0,
          }],
        },
      ],
      pageInfo: {
        hasMore: false,
        nextOffset: null,
        limit: 12,
        offset: 0,
      },
    });
    const { default: ShowcasePage } = await import('@/app/showcase/(feed)/page');

    render(await ShowcasePage({ searchParams: Promise.resolve({}) }));

    expect([...document.querySelectorAll('link[rel="preload"][as="image"]')].map((link) => link.getAttribute('href')))
      .toEqual(['https://example.com/image-1-preview.webp']);
  });

  // Every first load carries the client's props in its flight data.
  it('hands the client the filters’ slug and label and media items without the app-only fields', async () => {
    getShowcaseFeedPageMock.mockResolvedValue({
      items: [{
        id: 'image-post',
        category: 'image',
        postFormat: 'media',
        mediaUrl: 'https://example.com/image.webp',
        mediaKind: 'image',
        mediaItems: [{
          id: 'image-cover',
          url: 'https://example.com/image.webp',
          previewUrl: 'https://example.com/image-preview.webp',
          previewCacheKey: 'posts/image-post/image-preview.webp',
          preview: { id: 'image-cover', url: 'https://example.com/image.webp' },
          mediaKind: 'image',
          sortOrder: 0,
        }],
      }],
      pageInfo: {
        hasMore: false,
        nextOffset: null,
        limit: 12,
        offset: 0,
      },
    });
    const { default: ShowcasePage } = await import('@/app/showcase/(feed)/page');

    render(await ShowcasePage({ searchParams: Promise.resolve({}) }));

    const props = showcaseClientPropsMock.mock.calls[0]?.[0] as {
      initialFeed: { items: Array<{ mediaItems: Array<Record<string, unknown>> }> };
      sourceToolOptions: unknown;
    };
    expect(props.sourceToolOptions).toEqual([{ slug: 'magicbooklet', label: 'Magic Booklet' }]);
    expect(props.initialFeed.items[0]?.mediaItems[0]).toEqual({
      id: 'image-cover',
      url: 'https://example.com/image.webp',
      previewUrl: 'https://example.com/image-preview.webp',
      mediaKind: 'image',
      sortOrder: 0,
    });
    expect(props.initialFeed.items[0]?.mediaItems[0]).not.toHaveProperty('preview');
  });
});
