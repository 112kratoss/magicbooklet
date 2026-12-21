import type { ComponentPropsWithoutRef } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Video } from 'lucide-react';

import { CreatorEmptyCanvas, CreatorStartPostsStrip, CreatorWhileYouWait } from '@/components/CreatorStartPosts';
import type { CreatorStartPost, StartPostRemixForecast } from '@/lib/creator-start-posts';

vi.mock('next/link', () => ({
  default: ({ prefetch, ...props }: ComponentPropsWithoutRef<'a'> & { prefetch?: boolean }) => (
    <a {...props} data-prefetch={prefetch === undefined ? undefined : String(prefetch)} />
  ),
}));

// The clip player's own playback is not under test: whether one is mounted is.
vi.mock('@/components/HoverVideo', () => ({
  HoverVideo: ({ src }: { src: string }) => <video data-testid="clip" data-src={src} />,
}));

// next/image needs the Next runtime; the poster's own markup is not under test.
vi.mock('@/components/OptimizedPreviewImage', () => ({
  OptimizedPreviewImage: ({ previewSrc, loading }: { previewSrc: string; loading?: 'eager' | 'lazy' }) => (
    // Its own default is lazy.
    <span data-testid="poster" data-src={previewSrc} data-loading={loading ?? 'lazy'} />
  ),
}));

// A media worker's preview, as `isGeneratedPreviewImage` reads one on the project's own storage, which
// this file's environment does not name.
vi.mock('@/lib/preview-images', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/preview-images')>()),
  isGeneratedPreviewImage: (src: string) => /\.preview\.[a-f0-9]{8,}\.webp$/.test(src),
}));

/**
 * "Start from a post" and "While you wait" (owner, 2026-10-28; artboards Main and
 * Generating): the shelf's posts on the creator pages, each Remix priced as the run it
 * opens, on the post's own model (owner, 2026-11-01).
 */

const FORECAST: StartPostRemixForecast = { cost: 140 };

function post(id: string, overrides: Partial<CreatorStartPost> = {}): CreatorStartPost {
  return {
    kind: 'creation',
    id,
    title: `Post ${id}`,
    tool: 'video',
    posterUrl: `https://cdn.example/${id}.webp`,
    posterThumbhash: null,
    clipUrl: null,
    modelName: 'Kling 3.0 Cinematic',
    price: { kind: 'credits', credits: 42 },
    fitsWelcomeCredits: false,
    badge: null,
    creator: { id: 'creator-1', username: 'fluffy', name: 'Fluffy' },
    makeHref: `/create-video?remix=gen-${id}&remixPost=${id}`,
    remix: FORECAST,
    modelId: 'kling-3.0-video',
    ...overrides,
  };
}

const IMAGE = post('giraffe', { tool: 'image', modelName: 'Nano Banana 2.0', price: { kind: 'credits', credits: 8 }, remix: null, makeHref: '/create-image?remix=gen-g&remixPost=giraffe' });
const FRAME = <div data-testid="empty-frame">Your video will appear here</div>;

async function renderSettled(element: React.ReactElement) {
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(element);
  });
  return view;
}

describe('the empty canvas\'s start posts', () => {
  it('lists the shelf\'s posts, the creator\'s own tool first, each Remix priced as the run it opens', async () => {
    await renderSettled(
      <CreatorEmptyCanvas
        source={Promise.resolve([IMAGE, post('cats')])}
        tool="video"
        icon={Video}
        title="Your video will appear here"
        hint="Write a prompt, then Generate. Or remix a post below."
        frame={FRAME}
        templatesLive
      />,
    );

    const section = screen.getByRole('region', { name: 'Start from a post' });
    const titles = within(section).getAllByRole('link').filter((link) => link.getAttribute('href')?.startsWith('/showcase/'));
    expect(titles.map((link) => link.getAttribute('href'))).toEqual(['/showcase/cats', '/showcase/giraffe']);
    expect(section).toHaveTextContent('A remix opens on the post’s model, with its prompt and settings.');
    // The run on the post's own model, as the server priced it: never another model's.
    const remixCats = within(section).getByRole('link', { name: 'Remix “Post cats” by @fluffy, 140 credits' });
    expect(remixCats).toHaveTextContent('Remix · 140');
    expect(remixCats).toHaveAttribute('href', '/create-video?remix=gen-cats&remixPost=cats');
    expect(within(section).queryByText(/^On /)).not.toBeInTheDocument();
    // An image keeps its own price, and opens its own creator.
    expect(within(section).getByRole('link', { name: 'Remix “Post giraffe” by @fluffy, 8 credits' }))
      .toHaveAttribute('href', '/create-image?remix=gen-g&remixPost=giraffe');
    expect(within(section).getByRole('link', { name: 'See all in Explore' })).toHaveAttribute('href', '/showcase');
    expect(screen.getByRole('link', { name: 'Browse templates' })).toHaveAttribute('href', '/templates');
  });

  // Owner, 2026-12-21: "we have to show the same model list also". The page hands over more posts
  // than it shows; the model the creator is on comes first among its own tool's, again whenever the
  // model changes (a draft read back, or the creator's own pick).
  it('puts the posts made with the model the creator is on first, shows six, and orders again when the model changes', async () => {
    const posts = [
      ...['k1', 'k2', 'k3', 'k4', 'k5', 'k6'].map((id) => post(id)),
      post('s1', { modelId: 'seedance-2-mini' }),
      IMAGE,
    ];
    const canvas = (modelId: string) => (
      <CreatorEmptyCanvas source={posts} tool="video" modelId={modelId} icon={Video} title="t" hint="h" frame={FRAME} />
    );
    const shown = () => within(screen.getByRole('region', { name: 'Start from a post' })).getAllByRole('link')
      .flatMap((link) => (link.getAttribute('href')?.startsWith('/showcase/') ? [link.getAttribute('href')!.slice('/showcase/'.length)] : []));

    const view = await renderSettled(canvas('kling-3.0-video'));
    expect(shown()).toEqual(['k1', 'k2', 'k3', 'k4', 'k5', 'k6']);

    view.rerender(canvas('seedance-2-mini'));
    expect(shown()).toEqual(['s1', 'k1', 'k2', 'k3', 'k4', 'k5']);
  });

  // The web sweep of 2026-11-17 followed "Browse templates" to "No templates are live yet".
  it('offers no templates while none is live', async () => {
    await renderSettled(
      <CreatorEmptyCanvas
        source={Promise.resolve([post('cats')])}
        tool="motion"
        icon={Video}
        title="Your motion video will appear here"
        hint="Add a picture and a clip, then Generate. Or remix a post below."
        frame={FRAME}
        templatesLive={false}
      />,
    );

    expect(screen.getByRole('region', { name: 'Start from a post' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Browse templates' })).not.toBeInTheDocument();
    expect(screen.queryByText('Prefer a step-by-step start?')).not.toBeInTheDocument();
  });

  it('keeps the frame alone where the shelf has no posts, and for a remix', async () => {
    const view = await renderSettled(
      <CreatorEmptyCanvas source={Promise.resolve([])} tool="video" icon={Video} title="t" hint="h" frame={FRAME} />,
    );
    expect(screen.getByTestId('empty-frame')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Start from a post' })).not.toBeInTheDocument();
    view.unmount();

    await renderSettled(<CreatorEmptyCanvas source={null} tool="video" icon={Video} title="t" hint="h" frame={FRAME} />);
    expect(screen.getByTestId('empty-frame')).toBeInTheDocument();
  });
});

describe('the posts the page could not get', () => {
  // A stream cut off on the way rejects the posts: each place draws what it draws without them.
  it('leaves the empty canvas its frame, and the strip and the posts to watch nothing', async () => {
    const lost = () => Promise.reject(new Error('Connection closed.'));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await renderSettled(
        <>
          <CreatorEmptyCanvas source={lost()} tool="video" icon={Video} title="t" hint="h" frame={FRAME} />
          <CreatorStartPostsStrip source={lost()} tool="video" />
          <CreatorWhileYouWait source={lost()} tool="video" />
        </>,
      );
    } finally {
      errors.mockRestore();
    }
    expect(screen.getByTestId('empty-frame')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Start from a post' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'While you wait' })).not.toBeInTheDocument();
  });
});

describe('a post\'s clip', () => {
  const reducedMotion = window.matchMedia;
  afterEach(() => {
    window.matchMedia = reducedMotion;
  });

  const clipPost = post('cats', { clipUrl: 'https://cdn.example/cats.mp4' });
  const card = () => screen.getByRole('link', { name: 'Post cats, by @fluffy' }).closest('li')!;

  it('plays under a pointer, and is never fetched for a finger on its way to a link', async () => {
    await renderSettled(<CreatorWhileYouWait source={Promise.resolve([clipPost])} tool="video" />);
    fireEvent.pointerEnter(card(), { pointerType: 'touch' });
    expect(screen.queryByTestId('clip')).not.toBeInTheDocument();
    fireEvent.pointerEnter(card(), { pointerType: 'mouse' });
    expect(screen.getByTestId('clip')).toHaveAttribute('data-src', 'https://cdn.example/cats.mp4');
    fireEvent.pointerLeave(card(), { pointerType: 'mouse' });
    expect(screen.queryByTestId('clip')).not.toBeInTheDocument();
  });

  it('stays still for a viewer who asked for less motion, its play mark kept', async () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }) as unknown as typeof window.matchMedia;
    await renderSettled(<CreatorWhileYouWait source={Promise.resolve([clipPost])} tool="video" />);
    fireEvent.pointerEnter(card(), { pointerType: 'mouse' });
    expect(screen.queryByTestId('clip')).not.toBeInTheDocument();
    expect(card().querySelector('svg.lucide-play')).not.toBeNull();
  });
});

describe('the column\'s strip of start posts', () => {
  it('holds the posts\' places while they come, so the prompt under it does not move', async () => {
    await renderSettled(<CreatorStartPostsStrip source={new Promise(() => {})} tool="video" />);
    const strip = screen.getByRole('region', { name: 'Start from a post' });
    expect(strip.querySelector('ul[aria-hidden]')).not.toBeNull();
    expect(within(strip).queryByRole('link', { name: /^Remix/ })).not.toBeInTheDocument();
  });

  it('shows the posts with the price alone on each Remix, and nothing where there are none', async () => {
    const view = await renderSettled(<CreatorStartPostsStrip source={Promise.resolve([post('cats')])} tool="video" />);
    const strip = screen.getByRole('region', { name: 'Start from a post' });
    expect(within(strip).getByRole('link', { name: /^Remix “Post cats”/ })).toHaveTextContent(/^Remix · 140$/);
    view.unmount();

    const empty = await renderSettled(<CreatorStartPostsStrip source={Promise.resolve([])} tool="video" />);
    expect(empty.container).toBeEmptyDOMElement();
  });
});

describe('the posts to watch while a run works', () => {
  it('lists the posts to open, with no Remix under them', async () => {
    await renderSettled(<CreatorWhileYouWait source={Promise.resolve([post('cats')])} tool="video" />);
    const section = screen.getByRole('region', { name: 'While you wait' });
    expect(within(section).getByRole('link', { name: /Post cats/ })).toHaveAttribute('href', '/showcase/cats');
    expect(within(section).queryByRole('link', { name: /^Remix/ })).not.toBeInTheDocument();
  });
});

/**
 * The web sweep of 2026-11-17: the posts came in a later part of the page's stream, drawn as empty
 * places until then; their pictures were lazy, and next/image asked for each a second time once the
 * page hydrated. They were the page's LCP at 1.84 s.
 */
describe('the posts the page was handed', () => {
  const preview = (id: string) => post(id, {
    tool: 'image',
    posterUrl: `https://project.example/storage/v1/object/public/showcase_media/${id}.preview.e2e5f0b1.webp`,
    remix: null,
  });
  const pictureLoading = (place: Element) => [...place.querySelectorAll('img')]
    .map((picture) => [picture.getAttribute('loading'), picture.getAttribute('fetchpriority')]);

  it('draws them in the same render, with no places held for them', () => {
    render(<CreatorEmptyCanvas source={[preview('a'), preview('b')]} tool="image" icon={Video} title="t" hint="h" frame={FRAME} />);
    const section = screen.getByRole('region', { name: 'Start from a post' });
    expect(section.querySelector('ul[aria-hidden]')).toBeNull();
    expect(within(section).getAllByRole('link', { name: /^Remix “/ })).toHaveLength(2);
  });

  // Lazy beyond the first: React's server render preloads every picture that is not, in the page's head,
  // a phone strip's cards off its edge included (PR #859's review).
  it('asks for the first pictures of each place with the page, and the rest only once near the screen', () => {
    const posts = ['a', 'b', 'c', 'd', 'e'].map(preview);
    render(
      <>
        <CreatorStartPostsStrip source={posts} tool="image" />
        <CreatorEmptyCanvas source={posts} tool="image" icon={Video} title="t" hint="h" frame={FRAME} />
        <CreatorWhileYouWait source={posts} tool="image" />
      </>,
    );
    const firstRow = [['eager', 'high'], ['eager', 'high'], ['eager', 'high'], ['lazy', null], ['lazy', null]];
    expect(pictureLoading(screen.getByTestId('creator-start-posts'))).toEqual(firstRow);
    const [strip] = screen.getAllByRole('region', { name: 'Start from a post' });
    expect(pictureLoading(strip)).toEqual(firstRow);
    expect(pictureLoading(screen.getByRole('region', { name: 'While you wait' }))).toEqual(Array(5).fill(['lazy', null]));
    // Straight from storage, as next/image left a worker's preview: no second request at hydration.
    expect(screen.getByTestId('creator-start-posts').querySelector('img')).toHaveAttribute('src', posts[0].posterUrl);
  });

  it('leaves out a picture that failed, before the page hydrated or after', () => {
    // Asked for with the page's HTML and broken before React was there to hear it.
    const complete = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'complete');
    Object.defineProperty(HTMLImageElement.prototype, 'complete', { configurable: true, get: () => true });
    try {
      const view = render(<CreatorStartPostsStrip source={[preview('a')]} tool="image" />);
      expect(view.container.querySelector('img')).toBeNull();
      expect(screen.getByRole('link', { name: 'Post a, by @fluffy' })).toBeInTheDocument();
      view.unmount();
    } finally {
      if (complete) Object.defineProperty(HTMLImageElement.prototype, 'complete', complete);
    }

    const view = render(<CreatorStartPostsStrip source={[preview('b')]} tool="image" />);
    const picture = view.container.querySelector('img')!;
    expect(picture).not.toBeNull();
    fireEvent.error(picture);
    expect(view.container.querySelector('img')).toBeNull();
  });

  // Each place asks the optimizer for its own width of it, so neither asks with the page.
  it('keeps any other source on the optimizer, lazy', () => {
    render(<CreatorEmptyCanvas source={[post('cats')]} tool="video" icon={Video} title="t" hint="h" frame={FRAME} />);
    expect(screen.getByTestId('creator-start-posts').querySelector('img')).toBeNull();
    const poster = screen.getByTestId('creator-start-posts').querySelector('[data-testid="poster"]');
    expect(poster).toHaveAttribute('data-src', 'https://cdn.example/cats.webp');
    expect(poster).toHaveAttribute('data-loading', 'lazy');
  });
});
