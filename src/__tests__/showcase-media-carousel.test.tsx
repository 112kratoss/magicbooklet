import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ShowcaseMediaCarousel from '@/app/showcase/ShowcaseMediaCarousel';
import type { ShowcaseMediaItem } from '@/lib/showcase';

interface ObserverRegistration {
  callback: IntersectionObserverCallback;
  options?: IntersectionObserverInit;
}

const observerRegistrations: ObserverRegistration[] = [];

function getPlaybackObserver() {
  return observerRegistrations.find(({ options }) => Array.isArray(options?.threshold));
}

function getNearViewportObserver() {
  return observerRegistrations.find(({ options }) => options?.rootMargin === '320px 0px');
}

class IntersectionObserverMock {
  readonly root = null;
  readonly rootMargin: string;
  readonly thresholds: readonly number[];

  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    observerRegistrations.push({ callback, options });
    this.rootMargin = options?.rootMargin ?? '0px';
    this.thresholds = Array.isArray(options?.threshold)
      ? options.threshold
      : [options?.threshold ?? 0];
  }

  disconnect = vi.fn();
  observe = vi.fn();
  takeRecords = vi.fn(() => []);
  unobserve = vi.fn();
}

function createVideoItem(overrides: Partial<ShowcaseMediaItem> = {}): ShowcaseMediaItem {
  return {
    id: 'video-1',
    url: 'https://example.com/clip.mp4',
    previewUrl: 'https://example.com/clip-preview.webp',
    mediaKind: 'video',
    contentType: 'video/mp4',
    originalName: 'clip.mp4',
    width: 1080,
    height: 1350,
    durationSeconds: 8,
    sortOrder: 0,
    ...overrides,
  };
}

describe('ShowcaseMediaCarousel', () => {
  beforeEach(() => {
    observerRegistrations.length = 0;
    vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(1280);
    vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(720);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('a tile’s footer', () => {
    const imageItem = (overrides: Partial<ShowcaseMediaItem> = {}): ShowcaseMediaItem => createVideoItem({
      id: 'image-1',
      url: 'https://example.com/picture.png',
      mediaKind: 'image',
      contentType: 'image/png',
      durationSeconds: null,
      ...overrides,
    });

    it('draws it at the bottom left over a scrim, with a clip’s Play badge in the same row', () => {
      const { container } = render(
        <ShowcaseMediaCarousel title="Campaign clip" mediaItems={[createVideoItem()]} footerStart={<span>12 views</span>} />,
      );
      const footer = container.querySelector<HTMLElement>('[data-media-footer-start]')!;
      expect(footer).toHaveClass('bottom-3', 'left-3', 'pointer-events-none');
      // The Play badge moved into the row, ahead of the footer, and is drawn once.
      expect(footer.querySelector('svg.lucide-play')).not.toBeNull();
      expect(container.querySelectorAll('svg.lucide-play')).toHaveLength(1);
      expect(footer.lastElementChild).toHaveTextContent('12 views');
      expect(footer.previousElementSibling).toHaveClass('bg-gradient-to-t', 'h-16');
    });

    it('sits above the media dots of a post with several', () => {
      const { container } = render(
        <ShowcaseMediaCarousel
          title="Campaign set"
          mediaItems={[imageItem(), imageItem({ id: 'image-2', sortOrder: 1 })]}
          footerStart={<span>12 views</span>}
        />,
      );
      const footer = container.querySelector<HTMLElement>('[data-media-footer-start]')!;
      expect(footer).toHaveClass('bottom-12');
      expect(footer.querySelector('svg.lucide-play')).toBeNull();
      expect(footer.previousElementSibling).toHaveClass('h-24');
    });

    it('leaves the Play badge where it was when there is no footer, and draws no scrim', () => {
      const { container } = render(
        <ShowcaseMediaCarousel title="Campaign clip" mediaItems={[createVideoItem()]} footerStart={null} />,
      );
      expect(container.querySelector('[data-media-footer-start]')).toBeNull();
      expect(container.querySelector('.bg-gradient-to-t')).toBeNull();
      expect(container.querySelector('svg.lucide-play')?.closest('.absolute')).toHaveClass('bottom-3', 'left-3');
    });

    it('is a grid tile’s alone: the post page’s frame draws none', () => {
      const { container } = render(
        <ShowcaseMediaCarousel title="Campaign clip" mode="detail" mediaItems={[createVideoItem()]} footerStart={<span>12 views</span>} />,
      );
      expect(container.querySelector('[data-media-footer-start]')).toBeNull();
    });
  });

  // Max review of PR 1156: the model chip was drawn on every frame but the post page's, grid
  // tiles included, where it took the count's place beside the recipe chip in a 4:5 tile.
  describe('a post of several creations', () => {
    const items = [
      createVideoItem({ id: 'm1', creation: { generationId: 'g1', model: 'kling-4.0', modelLabel: 'Kling 4.0' } }),
      createVideoItem({ id: 'm2', sortOrder: 1, creation: { generationId: 'g2', model: 'nano-banana-2', modelLabel: 'Nano Banana 2.0' } }),
    ];

    it('keeps the plain count on a grid tile, which has no room for a name', () => {
      render(<ShowcaseMediaCarousel mediaItems={items} title="Two takes" />);
      expect(screen.queryByTestId('creation-chip')).toBeNull();
      expect(screen.getByLabelText('Media 1 of 2')).toBeTruthy();
    });

    it('names the creation in view on a frame that asks for it, and on the reel', () => {
      const { unmount } = render(<ShowcaseMediaCarousel mediaItems={items} title="Two takes" namesCreationInView />);
      expect(screen.getByTestId('creation-chip').textContent).toContain('Kling 4.0');
      unmount();
      render(<ShowcaseMediaCarousel mediaItems={items} title="Two takes" mode="reel" />);
      expect(screen.getByTestId('creation-chip').textContent).toContain('Kling 4.0');
    });
  });

  // A project's lists read its cover alone, so its card is a post of one picture or clip.
  it('says a project is one on a frame that names what is in view, and leaves a grid tile to its own chip', () => {
    const cover = createVideoItem({ project: { shotCount: 29, hasFinalCut: true } });
    const { unmount } = render(<ShowcaseMediaCarousel mediaItems={[cover]} title="Part 1" namesCreationInView />);
    expect(screen.getByTestId('project-chip')).toHaveTextContent('Project · 29 shots');
    expect(screen.queryByTestId('creation-chip')).toBeNull();
    unmount();
    render(<ShowcaseMediaCarousel mediaItems={[cover]} title="Part 1" />);
    expect(screen.queryByTestId('project-chip')).toBeNull();
  });

  it('plays an explicitly autoplaying feed video only while enough of the card is visible', () => {
    const { container } = render(
      <ShowcaseMediaCarousel
        title="Campaign clip"
        autoPlayVideo
        mediaItems={[
          {
            id: 'video-1',
            url: 'https://example.com/clip.mp4',
            previewUrl: 'https://example.com/clip-preview.webp',
            mediaKind: 'video',
            contentType: 'video/mp4',
            originalName: 'clip.mp4',
            width: 1080,
            height: 1350,
            durationSeconds: 8,
            sortOrder: 0,
          },
        ]}
      />
    );
    const video = container.querySelector('video');

    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
    expect(video).not.toHaveAttribute('src');
    expect(video).not.toHaveAttribute('poster');
    expect(video).toHaveAttribute('preload', 'none');
    expect(observerRegistrations).toHaveLength(3);

    act(() => {
      getPlaybackObserver()?.callback([
        { isIntersecting: true, intersectionRatio: 0.7 } as IntersectionObserverEntry,
      ], {} as IntersectionObserver);
    });

    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);
    expect(video).toHaveAttribute('src', 'https://example.com/clip.mp4');
    expect(video).toHaveAttribute('poster', 'https://example.com/clip-preview.webp');

    act(() => {
      getPlaybackObserver()?.callback([
        { isIntersecting: false, intersectionRatio: 0 } as IntersectionObserverEntry,
      ], {} as IntersectionObserver);
    });

    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
    expect(video).not.toHaveAttribute('src');
  });

  it('keeps feed video poster-only by default and loads it on hover', () => {
    const { container } = render(
      <ShowcaseMediaCarousel
        title="Campaign clip"
        mediaItems={[
          {
            id: 'video-1',
            url: 'https://example.com/clip.mp4',
            previewUrl: 'https://example.com/clip-preview.webp',
            mediaKind: 'video',
            contentType: 'video/mp4',
            originalName: 'clip.mp4',
            width: 1080,
            height: 1350,
            durationSeconds: 8,
            sortOrder: 0,
          },
        ]}
      />
    );
    const video = container.querySelector('video');
    const carousel = video?.parentElement?.parentElement;

    act(() => {
      getPlaybackObserver()?.callback([
        { isIntersecting: true, intersectionRatio: 0.7 } as IntersectionObserverEntry,
      ], {} as IntersectionObserver);
    });

    expect(video).not.toHaveAttribute('src');
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();

    fireEvent.mouseEnter(carousel!);
    expect(video).toHaveAttribute('src', 'https://example.com/clip.mp4');
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(1);

    fireEvent.mouseLeave(carousel!);
    expect(video).not.toHaveAttribute('src');
  });

  it("streams the server's feed stream URL on hover, never the source", () => {
    const { container } = render(
      <ShowcaseMediaCarousel
        title="Campaign clip"
        mediaItems={[createVideoItem({
          feedStreamUrl: 'https://example.com/clip-teaser.mp4',
          renditionUrl: 'https://example.com/clip-720.mp4',
        })]}
      />
    );
    const video = container.querySelector('video');
    const carousel = video?.parentElement?.parentElement;

    fireEvent.mouseEnter(carousel!);

    expect(video).toHaveAttribute('src', 'https://example.com/clip-teaser.mp4');
  });

  it('stays poster-only in the feed when the server decided nothing may stream', () => {
    const { container } = render(
      <ShowcaseMediaCarousel
        title="Campaign clip"
        mediaItems={[createVideoItem({ feedStreamUrl: null })]}
      />
    );
    const video = container.querySelector('video');
    const carousel = video?.parentElement?.parentElement;

    fireEvent.mouseEnter(carousel!);

    expect(video).not.toHaveAttribute('src');
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
  });

  it('loads a deferred feed poster near the viewport without attaching or playing the video', () => {
    const { container } = render(
      <ShowcaseMediaCarousel
        title="Campaign clip"
        autoPlayVideo
        mediaItems={[
          {
            id: 'video-1',
            url: 'https://example.com/clip.mp4',
            previewUrl: 'https://example.com/clip-preview.webp',
            mediaKind: 'video',
            contentType: 'video/mp4',
            originalName: 'clip.mp4',
            width: 1080,
            height: 1350,
            durationSeconds: 8,
            sortOrder: 0,
          },
        ]}
      />
    );
    const video = container.querySelector('video');

    expect(video).not.toHaveAttribute('poster');
    expect(video).not.toHaveAttribute('src');

    act(() => {
      getNearViewportObserver()?.callback([
        { isIntersecting: true, intersectionRatio: 0 } as IntersectionObserverEntry,
      ], {} as IntersectionObserver);
    });

    expect(video).toHaveAttribute('poster', 'https://example.com/clip-preview.webp');
    expect(video).not.toHaveAttribute('src');
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
  });

  it('eagerly attaches a priority feed video poster without loading the video', () => {
    const { container } = render(
      <ShowcaseMediaCarousel
        title="Campaign clip"
        priority
        mediaItems={[
          {
            id: 'video-1',
            url: 'https://example.com/clip.mp4',
            previewUrl: 'https://example.com/clip-preview.webp',
            mediaKind: 'video',
            contentType: 'video/mp4',
            originalName: 'clip.mp4',
            width: 1080,
            height: 1350,
            durationSeconds: 8,
            sortOrder: 0,
          },
        ]}
      />
    );

    expect(container.querySelector('video')).toHaveAttribute(
      'poster',
      'https://example.com/clip-preview.webp'
    );
    expect(container.querySelector('video')).not.toHaveAttribute('src');
  });

  it('keeps an exact priority poster override across feed rerenders', () => {
    const mediaItems = [{
      id: 'video-1',
      url: 'https://example.com/clip.mp4',
      previewUrl: 'https://example.com/clip-preview.webp',
      mediaKind: 'video' as const,
      contentType: 'video/mp4',
      originalName: 'clip.mp4',
      width: 1080,
      height: 1350,
      durationSeconds: 8,
      sortOrder: 0,
    }];
    const priorityPoster = {
      mediaId: 'video-1',
      dataUrl: 'data:image/webp;base64,UklGRgAAAABXRUJQ',
    };
    const { container, rerender } = render(
      <ShowcaseMediaCarousel
        title="Campaign clip"
        priority
        priorityPoster={priorityPoster}
        mediaItems={mediaItems}
      />
    );

    expect(container.querySelector('video')).toHaveAttribute('poster', priorityPoster.dataUrl);

    rerender(
      <ShowcaseMediaCarousel
        title="Campaign clip refreshed"
        priority
        priorityPoster={priorityPoster}
        mediaItems={[{ ...mediaItems[0], previewUrl: 'https://example.com/refreshed.webp' }]}
      />
    );

    expect(container.querySelector('video')).toHaveAttribute('poster', priorityPoster.dataUrl);
  });

  it('uses the inlined priority preview as the first feed image source', () => {
    const dataUrl = 'data:image/webp;base64,UklGRgAAAABXRUJQ';
    const { container } = render(
      <ShowcaseMediaCarousel
        title="Campaign still"
        priority
        priorityPoster={{ mediaId: 'image-1', dataUrl }}
        mediaItems={[{
          id: 'image-1',
          url: 'https://example.com/source.webp',
          previewUrl: 'https://example.com/preview.webp',
          mediaKind: 'image',
          contentType: 'image/webp',
          originalName: 'source.webp',
          width: 1080,
          height: 1350,
          durationSeconds: null,
          sortOrder: 0,
        }]}
      />
    );

    expect(container.querySelector('img')).toHaveAttribute('src', dataUrl);
    expect(container.querySelector('img')).toHaveAttribute('fetchpriority', 'high');
  });

  it('ignores a priority poster override for a different media item', () => {
    const { container } = render(
      <ShowcaseMediaCarousel
        title="Campaign clip"
        priority
        priorityPoster={{
          mediaId: 'other-video',
          dataUrl: 'data:image/webp;base64,UklGRgAAAABXRUJQ',
        }}
        mediaItems={[{
          id: 'video-1',
          url: 'https://example.com/clip.mp4',
          previewUrl: 'https://example.com/clip-preview.webp',
          mediaKind: 'video',
          contentType: 'video/mp4',
          originalName: 'clip.mp4',
          width: 1080,
          height: 1350,
          durationSeconds: 8,
          sortOrder: 0,
        }]}
      />
    );

    expect(container.querySelector('video')).toHaveAttribute(
      'poster',
      'https://example.com/clip-preview.webp'
    );
  });

  it('renders the lightweight preview for feed images while retaining the original fallback', () => {
    render(
      <ShowcaseMediaCarousel
        title="Campaign still"
        mediaItems={[
          {
            id: 'image-1',
            url: 'https://example.com/original.jpg',
            previewUrl: 'https://example.com/preview.webp',
            mediaKind: 'image',
            contentType: 'image/jpeg',
            originalName: 'original.jpg',
            width: 1080,
            height: 1350,
            durationSeconds: null,
            sortOrder: 0,
          },
        ]}
      />
    );

    const image = screen.getByRole('img', { name: 'Campaign still' });
    expect(image).toHaveAttribute('src', 'https://example.com/preview.webp');
    expect(image).toHaveAttribute('loading', 'lazy');
  });

  it('supports a bounded detail viewport with an explicit full-screen action', () => {
    const requestFullscreen = vi.fn(async () => undefined);
    Object.defineProperty(HTMLElement.prototype, 'requestFullscreen', {
      configurable: true,
      value: requestFullscreen,
    });

    try {
      const { container } = render(
        <ShowcaseMediaCarousel
          title="Campaign still"
          mode="detail"
          allowFullscreen
          viewportClassName="h-[min(62dvh,560px)]"
          mediaItems={[
            {
              id: 'image-1',
              url: 'https://example.com/original.jpg',
              mediaKind: 'image',
              contentType: 'image/jpeg',
              originalName: 'original.jpg',
              width: 1080,
              height: 1920,
              durationSeconds: null,
              sortOrder: 0,
            },
          ]}
        />
      );

      expect(container.querySelector('[data-showcase-media-viewport]')).toHaveClass('h-[min(62dvh,560px)]');
      fireEvent.click(screen.getByRole('button', { name: 'Open media full screen' }));
      expect(requestFullscreen).toHaveBeenCalledTimes(1);
    } finally {
      delete (HTMLElement.prototype as Partial<HTMLElement>).requestFullscreen;
    }
  });

  it.each(['detail', 'reel'] as const)(
    'shows an image in the %s frame at its display rendition, and the source once that fails',
    (mode) => {
      const { container } = render(
        <ShowcaseMediaCarousel
          title="Campaign still"
          mode={mode}
          mediaItems={[{
            id: 'image-1',
            url: 'https://example.com/original.jpg',
            displayUrl: 'https://example.com/original.display.0123456789abcdef.webp',
            previewUrl: 'https://example.com/original.preview.0123456789abcdef.webp',
            mediaKind: 'image',
            contentType: 'image/jpeg',
            originalName: 'original.jpg',
            width: 3024,
            height: 4032,
            durationSeconds: null,
            sortOrder: 0,
          }]}
        />
      );

      const image = container.querySelector('img[alt="Campaign still"]');
      expect(image).toHaveAttribute('src', 'https://example.com/original.display.0123456789abcdef.webp');

      fireEvent.error(image!);

      expect(container.querySelector('img[alt="Campaign still"]'))
        .toHaveAttribute('src', 'https://example.com/original.jpg');
    },
  );

  it('shows an image with no display rendition at its source in the detail frame', () => {
    const { container } = render(
      <ShowcaseMediaCarousel
        title="Campaign still"
        mode="detail"
        mediaItems={[{
          id: 'image-1',
          url: 'https://example.com/original.jpg',
          displayUrl: null,
          mediaKind: 'image',
          contentType: 'image/jpeg',
          originalName: 'original.jpg',
          width: 1080,
          height: 1350,
          durationSeconds: null,
          sortOrder: 0,
        }]}
      />
    );

    expect(container.querySelector('img[alt="Campaign still"]')).toHaveAttribute('src', 'https://example.com/original.jpg');
  });

  it('reports an already-ready reel video without waiting for a loadedmetadata event', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4);
    const onMediaReady = vi.fn();
    const mediaItem = createVideoItem();

    render(
      <ShowcaseMediaCarousel
        title="Cached campaign clip"
        mode="reel"
        mediaItems={[mediaItem]}
        onMediaReady={onMediaReady}
      />
    );

    await waitFor(() => {
      expect(onMediaReady).toHaveBeenCalledWith(mediaItem);
    });
    expect(onMediaReady).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['loadeddata', (video: HTMLVideoElement) => fireEvent.loadedData(video)],
    ['canplay', (video: HTMLVideoElement) => fireEvent.canPlay(video)],
    ['playing', (video: HTMLVideoElement) => fireEvent.playing(video)],
  ] as const)('treats %s as a video readiness signal', (_eventName, signalReady) => {
    const onMediaReady = vi.fn();
    const mediaItem = createVideoItem();
    const { container } = render(
      <ShowcaseMediaCarousel
        title="Campaign clip"
        mode="reel"
        mediaItems={[mediaItem]}
        onMediaReady={onMediaReady}
      />
    );
    const video = container.querySelector('video');

    expect(video).not.toBeNull();
    signalReady(video!);

    expect(onMediaReady).toHaveBeenCalledWith(mediaItem);
  });

  it.each(['reel', 'detail'] as const)('uses the preview image as the %s video poster', (mode) => {
    const { container } = render(
      <ShowcaseMediaCarousel
        title="Campaign clip"
        mode={mode}
        mediaItems={[createVideoItem()]}
      />
    );

    expect(container.querySelector('video')).toHaveAttribute(
      'poster',
      'https://example.com/clip-preview.webp'
    );
  });

  it('reports the exact visible media item after sorting and changing slides', () => {
    const onMediaReady = vi.fn();
    const secondItem = createVideoItem({
      id: 'video-2',
      url: 'https://example.com/second.mp4',
      sortOrder: 1,
    });
    const firstItem = createVideoItem({
      id: 'video-1',
      url: 'https://example.com/first.mp4',
      sortOrder: 0,
    });
    const { container } = render(
      <ShowcaseMediaCarousel
        title="Campaign clips"
        mode="reel"
        mediaItems={[secondItem, firstItem]}
        onMediaReady={onMediaReady}
      />
    );

    expect(container.querySelector('video')).toHaveAttribute('src', 'https://example.com/first.mp4');
    fireEvent.playing(container.querySelector('video')!);
    expect(onMediaReady).toHaveBeenLastCalledWith(firstItem);

    fireEvent.click(screen.getByRole('button', { name: 'Next media' }));
    expect(container.querySelector('video')).toHaveAttribute('src', 'https://example.com/second.mp4');
    fireEvent.loadedData(container.querySelector('video')!);

    expect(onMediaReady).toHaveBeenLastCalledWith(secondItem);
    expect(onMediaReady).toHaveBeenCalledTimes(2);
  });

  it('reports readiness again when a media id is reused with a refreshed source URL', () => {
    const onMediaReady = vi.fn();
    const initialItem = createVideoItem({ url: 'https://example.com/initial.mp4' });
    const refreshedItem = createVideoItem({ url: 'https://example.com/refreshed.mp4' });
    const { container, rerender } = render(
      <ShowcaseMediaCarousel
        title="Campaign clip"
        mode="reel"
        mediaItems={[initialItem]}
        onMediaReady={onMediaReady}
      />
    );

    fireEvent.canPlay(container.querySelector('video')!);
    expect(onMediaReady).toHaveBeenLastCalledWith(initialItem);

    rerender(
      <ShowcaseMediaCarousel
        title="Campaign clip"
        mode="reel"
        mediaItems={[refreshedItem]}
        onMediaReady={onMediaReady}
      />
    );
    expect(container.querySelector('video')).toHaveAttribute('src', refreshedItem.url);
    fireEvent.playing(container.querySelector('video')!);

    expect(onMediaReady).toHaveBeenLastCalledWith(refreshedItem);
    expect(onMediaReady).toHaveBeenCalledTimes(2);
  });

  it('reports a failed video as the exact media item and exposes an accessible retry action', () => {
    const onMediaReady = vi.fn();
    const onMediaError = vi.fn();
    const onMediaRetry = vi.fn();
    const mediaItem = createVideoItem();
    const { container } = render(
      <ShowcaseMediaCarousel
        title="Campaign clip"
        mode="reel"
        mediaItems={[mediaItem]}
        onMediaReady={onMediaReady}
        onMediaError={onMediaError}
        onMediaRetry={onMediaRetry}
      />
    );
    const video = container.querySelector('video');

    fireEvent.error(video!);

    expect(onMediaError).toHaveBeenCalledWith(mediaItem);
    fireEvent.playing(video!);
    expect(onMediaReady).not.toHaveBeenCalled();
    const retryButton = screen.getByRole('button', { name: 'Retry video' });
    fireEvent.click(retryButton);

    expect(onMediaRetry).toHaveBeenCalledWith(mediaItem);
    expect(screen.queryByRole('button', { name: 'Retry video' })).not.toBeInTheDocument();
  });

  // Most of a pointer's clicks on the retry button land on its icon, and an
  // <svg> is not an HTMLElement: the frame took that click as its own.
  it('retries, and does not open the media, from a click on the retry icon', () => {
    const onOpen = vi.fn();
    const onMediaRetry = vi.fn();
    const mediaItem = createVideoItem();
    const { container } = render(
      <ShowcaseMediaCarousel
        title="Campaign clip"
        mediaItems={[mediaItem]}
        onOpen={onOpen}
        onMediaRetry={onMediaRetry}
      />
    );

    fireEvent.error(container.querySelector('video')!);
    const icon = screen.getByRole('button', { name: 'Retry video' }).querySelector('svg')!;
    fireEvent.click(icon.querySelector('path') ?? icon);

    expect(onMediaRetry).toHaveBeenCalledWith(mediaItem);
    expect(onOpen).not.toHaveBeenCalled();
  });

  describe('a feed whose post may have left public view', () => {
    const imageItem: ShowcaseMediaItem = {
      id: 'image-1',
      url: 'https://example.com/original.jpg',
      previewUrl: 'https://example.com/preview.webp',
      mediaKind: 'image',
      contentType: 'image/jpeg',
      originalName: 'original.jpg',
      width: 1080,
      height: 1350,
      durationSeconds: null,
      sortOrder: 0,
    };

    // The preview fails, then its original fallback: only then has the image failed.
    function failImage() {
      fireEvent.error(screen.getByRole('img', { name: 'Campaign still' }));
      fireEvent.error(screen.getByRole('img', { name: 'Campaign still' }));
    }

    function deferredAnswer() {
      let answer!: (value: 'removed' | 'retry') => void;
      const promise = new Promise<'removed' | 'retry'>((resolve) => {
        answer = resolve;
      });
      return { promise, answer };
    }

    it('keeps a failed feed image on its placeholder when the feed asks nothing (Explore, profiles)', () => {
      const onMediaError = vi.fn();
      render(<ShowcaseMediaCarousel title="Campaign still" mediaItems={[imageItem]} onMediaError={onMediaError} />);

      failImage();

      expect(onMediaError).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: 'Retry image' })).not.toBeInTheDocument();
    });

    it('asks about the failed image and keeps the placeholder, with no retry, until the answer', async () => {
      const { promise, answer } = deferredAnswer();
      const onMediaUnavailable = vi.fn(() => promise);
      render(
        <ShowcaseMediaCarousel title="Campaign still" mediaItems={[imageItem]} onMediaUnavailable={onMediaUnavailable} />
      );

      failImage();

      expect(onMediaUnavailable).toHaveBeenCalledTimes(1);
      expect(onMediaUnavailable).toHaveBeenCalledWith(imageItem);
      expect(screen.queryByRole('button', { name: 'Retry image' })).not.toBeInTheDocument();

      await act(async () => {
        answer('retry');
        await promise;
      });

      expect(screen.getByRole('button', { name: 'Retry image' })).toBeInTheDocument();
    });

    it('never offers a retry for media the feed removed', async () => {
      const { promise, answer } = deferredAnswer();
      render(
        <ShowcaseMediaCarousel title="Campaign still" mediaItems={[imageItem]} onMediaUnavailable={() => promise} />
      );

      failImage();
      await act(async () => {
        answer('removed');
        await promise;
      });

      expect(screen.queryByRole('button', { name: 'Retry image' })).not.toBeInTheDocument();
    });

    it('offers the retry when the question itself fails', async () => {
      render(
        <ShowcaseMediaCarousel
          title="Campaign still"
          mediaItems={[imageItem]}
          onMediaUnavailable={() => Promise.reject(new Error('offline'))}
        />
      );

      failImage();

      expect(await screen.findByRole('button', { name: 'Retry image' })).toBeInTheDocument();
    });

    it('asks again when the retried image fails too', async () => {
      const onMediaUnavailable = vi.fn(async () => 'retry' as const);
      render(
        <ShowcaseMediaCarousel title="Campaign still" mediaItems={[imageItem]} onMediaUnavailable={onMediaUnavailable} />
      );

      failImage();
      fireEvent.click(await screen.findByRole('button', { name: 'Retry image' }));
      failImage();

      await waitFor(() => expect(onMediaUnavailable).toHaveBeenCalledTimes(2));
      expect(await screen.findByRole('button', { name: 'Retry image' })).toBeInTheDocument();
    });

    it('holds each failed slide until its own answer, when the reader swipes between them', async () => {
      const answers = new Map<string, ReturnType<typeof deferredAnswer>>();
      const onMediaUnavailable = vi.fn((item: ShowcaseMediaItem) => {
        const pending = deferredAnswer();
        answers.set(item.id, pending);
        return pending.promise;
      });
      const secondItem = { ...imageItem, id: 'image-2', url: 'https://example.com/second.jpg', previewUrl: 'https://example.com/second.webp', sortOrder: 1 };
      render(
        <ShowcaseMediaCarousel
          title="Campaign still"
          mediaItems={[imageItem, secondItem]}
          onMediaUnavailable={onMediaUnavailable}
        />
      );

      failImage();
      fireEvent.click(screen.getByRole('button', { name: 'Next media' }));
      failImage();
      expect(onMediaUnavailable).toHaveBeenCalledTimes(2);

      await act(async () => {
        answers.get('image-2')!.answer('retry');
        await answers.get('image-2')!.promise;
      });
      expect(screen.getByRole('button', { name: 'Retry image' })).toBeInTheDocument();

      // The first slide's question is still out: no retry there yet.
      fireEvent.click(screen.getByRole('button', { name: 'Previous media' }));
      expect(screen.queryByRole('button', { name: 'Retry image' })).not.toBeInTheDocument();

      await act(async () => {
        answers.get('image-1')!.answer('retry');
        await answers.get('image-1')!.promise;
      });
      expect(screen.getByRole('button', { name: 'Retry image' })).toBeInTheDocument();
    });

    it('asks about a failed feed video the same way', async () => {
      const { promise, answer } = deferredAnswer();
      const mediaItem = createVideoItem();
      const { container } = render(
        <ShowcaseMediaCarousel title="Campaign clip" mediaItems={[mediaItem]} onMediaUnavailable={() => promise} />
      );

      fireEvent.error(container.querySelector('video')!);
      expect(screen.queryByRole('button', { name: 'Retry video' })).not.toBeInTheDocument();

      await act(async () => {
        answer('retry');
        await promise;
      });

      expect(screen.getByRole('button', { name: 'Retry video' })).toBeInTheDocument();
    });
  });

  it('turns a reel video that never becomes ready into a bounded, retryable error', () => {
    vi.useFakeTimers();
    const onMediaError = vi.fn();
    const mediaItem = createVideoItem();
    const { unmount } = render(
      <ShowcaseMediaCarousel
        title="Campaign clip"
        mode="reel"
        mediaItems={[mediaItem]}
        onMediaError={onMediaError}
      />
    );

    try {
      act(() => {
        vi.advanceTimersByTime(15_000);
      });

      expect(onMediaError).toHaveBeenCalledWith(mediaItem);
      expect(screen.getByRole('button', { name: 'Retry video' })).toBeInTheDocument();
      expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled();
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });

  describe('feed renditions', () => {
    const RENDITION = 'https://example.com/clip.feed.abc123.mp4';

    function playInFeed(item: ShowcaseMediaItem) {
      const { container } = render(
        <ShowcaseMediaCarousel title="Campaign clip" autoPlayVideo mediaItems={[item]} />
      );
      act(() => {
        getPlaybackObserver()?.callback([
          { isIntersecting: true, intersectionRatio: 0.7 } as IntersectionObserverEntry,
        ], {} as IntersectionObserver);
      });
      return container.querySelector('video');
    }

    it('streams the small rendition instead of the source', () => {
      // The whole point of the pipeline: scroll-by playback is muted, so it does
      // not need the full-quality source, and the source is what costs egress.
      expect(playInFeed(createVideoItem({ renditionUrl: RENDITION })))
        .toHaveAttribute('src', RENDITION);
    });

    it('falls back to the source when no rendition exists yet', () => {
      expect(playInFeed(createVideoItem()))
        .toHaveAttribute('src', 'https://example.com/clip.mp4');
    });

    it('falls back to the source when the rendition is explicitly null', () => {
      expect(playInFeed(createVideoItem({ renditionUrl: null })))
        .toHaveAttribute('src', 'https://example.com/clip.mp4');
    });

    it('streams the rendition in reel and detail modes too', () => {
      // These play unmuted at full size and used to insist on the source for
      // quality. The 2026-08 scaling audit measured that preference as the
      // bulk of all storage egress -- ~23 Mbps a stream against a 720p/1.4
      // Mbps rendition -- so every playback surface now takes the rendition.
      // `url` remains the source of record for downloads and remixes.
      for (const mode of ['reel', 'detail'] as const) {
        const { container, unmount } = render(
          <ShowcaseMediaCarousel
            title="Campaign clip"
            mode={mode}
            mediaItems={[createVideoItem({ renditionUrl: RENDITION })]}
          />
        );
        expect(container.querySelector('video')).toHaveAttribute('src', RENDITION);
        unmount();
      }
    });

    it('falls back to the source in reel and detail when no rendition exists', () => {
      for (const mode of ['reel', 'detail'] as const) {
        const { container, unmount } = render(
          <ShowcaseMediaCarousel
            title="Campaign clip"
            mode={mode}
            mediaItems={[createVideoItem({ renditionUrl: null })]}
          />
        );
        expect(container.querySelector('video'))
          .toHaveAttribute('src', 'https://example.com/clip.mp4');
        unmount();
      }
    });

    it('still attaches nothing until the card is on screen', () => {
      const { container } = render(
        <ShowcaseMediaCarousel
          title="Campaign clip"
          autoPlayVideo
          mediaItems={[createVideoItem({ renditionUrl: RENDITION })]}
        />
      );
      expect(container.querySelector('video')).not.toHaveAttribute('src');
    });

    it('remounts cleanly when a rendition backfills mid-session', () => {
      // The load key is derived from the played URL. Keying on the source alone
      // would leave a terminal error from the old element attached to what is
      // now a different source, sticking the error overlay open.
      const { container, rerender } = render(
        <ShowcaseMediaCarousel
          title="Campaign clip"
          autoPlayVideo
          mediaItems={[createVideoItem()]}
        />
      );
      act(() => {
        getPlaybackObserver()?.callback([
          { isIntersecting: true, intersectionRatio: 0.7 } as IntersectionObserverEntry,
        ], {} as IntersectionObserver);
      });
      expect(container.querySelector('video'))
        .toHaveAttribute('src', 'https://example.com/clip.mp4');

      rerender(
        <ShowcaseMediaCarousel
          title="Campaign clip"
          autoPlayVideo
          mediaItems={[createVideoItem({ renditionUrl: RENDITION })]}
        />
      );
      expect(container.querySelector('video')).toHaveAttribute('src', RENDITION);
    });
  });
  it('pauses manual detail playback offscreen and in a hidden document without resuming on return', () => {
    vi.spyOn(HTMLVideoElement.prototype, 'getBoundingClientRect').mockReturnValue({
      top: 10, bottom: 210, left: 0, right: 300, width: 300, height: 200,
    } as DOMRect);
    vi.mocked(HTMLMediaElement.prototype.pause).mockImplementation(function (this: HTMLMediaElement) {
      Object.defineProperty(this, 'paused', { configurable: true, value: true });
    });
    const { container } = render(<ShowcaseMediaCarousel title="Detail" mode="detail" autoPlayVideo={false} mediaItems={[createVideoItem()]} />);
    const video = container.querySelector('video')!;
    const start = () => {
      Object.defineProperty(video, 'paused', { configurable: true, value: false });
      fireEvent.play(video);
    };
    start();
    expect(video.paused).toBe(false);
    act(() => observerRegistrations[0].callback([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver));
    expect(video.paused).toBe(true);
    act(() => observerRegistrations[0].callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver));
    expect(video.paused).toBe(true);
    start();
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    fireEvent(document, new Event('visibilitychange'));
    expect(video.paused).toBe(true);
    hidden.mockReturnValue(false);
    fireEvent(document, new Event('visibilitychange'));
    expect(video.paused).toBe(true);
  });

});
