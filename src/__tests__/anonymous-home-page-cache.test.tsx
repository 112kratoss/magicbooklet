import { PassThrough } from 'node:stream';

import type { ComponentPropsWithoutRef, ReactElement } from 'react';
import { renderToPipeableStream } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { HomeShelfItem } from '@/lib/home-shelf';
import type { ShowcaseFeedItem } from '@/lib/showcase';
import { SHOWCASE_FEED_CACHE_TAG, SHOWCASE_FEED_REFRESH_TAG } from '@/lib/showcase-feed-cache';

const getServerAuthStateMock = vi.fn();
const headersMock = vi.fn();
const cookiesMock = vi.fn();
const getShowcaseFeedPageMock = vi.fn();
const loadPublishedGenerationModelCatalogMock = vi.fn();
const feedClientPropsMock = vi.fn();
const getInlineShowcasePriorityPosterMock = vi.fn();
const loadHomeShelfMock = vi.fn();

/**
 * What one render reported to Next's cache, under Next's rule for a
 * prerendered page (`unstable_cache` in next/dist/server/web/spec-extension):
 * the page is rebuilt at the shortest `revalidate` that a cached read made by
 * the render itself reports, and carries those reads' tags, while a cached read
 * made inside another one reports nothing.
 */
const renderCache = vi.hoisted(() => ({
  shortestRevalidate: Number.POSITIVE_INFINITY,
  tags: new Set<string>(),
  /** What Next hands back for a key instead of running its read: an entry it already holds. */
  kept: new Map<string, unknown>(),
}));

vi.mock('next/cache', async () => {
  const { AsyncLocalStorage } = await import('node:async_hooks');
  const insideCachedRead = new AsyncLocalStorage<boolean>();
  return {
    revalidateTag: vi.fn(),
    unstable_cache: <Args extends unknown[], Result>(
      read: (...args: Args) => Promise<Result>,
      keyParts?: string[],
      options: { revalidate?: number | false; tags?: string[] } = {},
    ) => (...args: Args): Promise<Result> => {
      if (!insideCachedRead.getStore()) {
        if (typeof options.revalidate === 'number') {
          renderCache.shortestRevalidate = Math.min(renderCache.shortestRevalidate, options.revalidate);
        }
        for (const tag of options.tags ?? []) renderCache.tags.add(tag);
      }
      const kept = renderCache.kept.get(keyParts?.[0] ?? '');
      if (kept !== undefined) return Promise.resolve(kept as Result);
      return insideCachedRead.run(true, () => read(...args));
    },
  };
});

/** How long the page just rendered would be kept: its own export or a shorter read's. */
function renderedWindow(pageRevalidate: number) {
  return Math.min(pageRevalidate, renderCache.shortestRevalidate);
}

vi.mock('@/lib/supabase-server', () => ({
  getServerAuthState: () => getServerAuthStateMock(),
}));

vi.mock('next/headers', () => ({
  headers: () => headersMock(),
  cookies: () => cookiesMock(),
}));

vi.mock('@/lib/showcase-feed', () => ({
  getShowcaseFeedPage: (options: unknown) => getShowcaseFeedPageMock(options),
}));

vi.mock('@/lib/generation-model-catalog-store', () => ({
  loadPublishedGenerationModelCatalog: (options: unknown) => (
    loadPublishedGenerationModelCatalogMock(options)
  ),
}));

vi.mock('@/lib/server-helpers', () => ({
  createServiceClient: () => ({ from: vi.fn() }),
}));

vi.mock('@/lib/home-shelf-server', () => ({
  homeShelfHasEnoughPins: () => true,
  loadHomeShelfForApi: (identity?: unknown) => loadHomeShelfMock(identity),
  withoutPost: ({ post, ...creation }: Record<string, unknown>) => {
    void post;
    return creation;
  },
}));

vi.mock('@/lib/showcase-priority-poster', () => ({
  getInlineShowcasePriorityPoster: (src: string) => getInlineShowcasePriorityPosterMock(src),
}));

vi.mock('@/app/feed/FeedClient', () => ({
  default: (props: Record<string, unknown>) => {
    feedClientPropsMock(props);
    return <div data-testid="feed-client" />;
  },
}));

vi.mock('next/link', () => ({
  default: ({ prefetch, ...props }: ComponentPropsWithoutRef<'a'> & { prefetch?: boolean }) => (
    <a
      {...props}
      data-prefetch={prefetch === undefined ? undefined : String(prefetch)}
    />
  ),
}));

/**
 * Renders the page the way production does — as a streamed server tree, with
 * `onAllReady` waiting for every Suspense boundary to resolve. RTL's
 * client-side render cannot settle `use(promise)` components (the parent
 * re-render would mint fresh promises), so the stream renderer is the
 * faithful harness here.
 */
function renderPageToHtml(element: ReactElement): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const sink = new PassThrough();
    sink.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    sink.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    sink.on('error', reject);

    const { pipe } = renderToPipeableStream(element, {
      onAllReady() {
        pipe(sink);
      },
      onError(error) {
        reject(error);
      },
    });
  });
}

function buildFeedItem(id: string): ShowcaseFeedItem {
  return {
    id,
    postFormat: 'text',
    category: 'text',
    title: `Community note ${id}`,
    body: 'A reusable note body.',
    mediaUrl: null,
    mediaItems: [],
    commentCount: 0,
    createdAt: '2026-07-20T10:00:00.000Z',
    creator: { id: 'creator-1', username: 'batman', name: 'Batman' },
  } as unknown as ShowcaseFeedItem;
}

function shelfCreation(id: string, overrides: Partial<Extract<HomeShelfItem, { kind: 'creation' }>> = {}): HomeShelfItem {
  return {
    kind: 'creation',
    id,
    title: `Creation ${id}`,
    tool: 'video',
    posterUrl: `https://cdn.example.test/${id}/poster.webp`,
    posterThumbhash: null,
    clipUrl: null,
    modelName: 'Grok Imagine',
    price: { kind: 'credits', credits: 15 },
    fitsWelcomeCredits: true,
    badge: null,
    creator: { id: 'creator-1', username: 'magicbooklet', name: 'Magicbooklet Team' },
    makeHref: `/create-video?remix=generation-${id}&remixPost=${id}`,
    ...overrides,
  };
}

const SHELF = [shelfCreation('boat'), shelfCreation('serum', { price: { kind: 'credits', credits: 70 }, fitsWelcomeCredits: false }), shelfCreation('dance')];

function mockFeed(items: ShowcaseFeedItem[]) {
  getShowcaseFeedPageMock.mockResolvedValue({
    items,
    availableTools: [],
    pageInfo: { hasMore: false, nextOffset: null, limit: 12, offset: 0 },
  });
}

describe('Anonymous home cacheability', () => {
  beforeEach(() => {
    vi.resetModules();
    getServerAuthStateMock.mockReset();
    headersMock.mockReset();
    cookiesMock.mockReset();
    getShowcaseFeedPageMock.mockReset();
    loadPublishedGenerationModelCatalogMock.mockReset();
    feedClientPropsMock.mockReset();
    getInlineShowcasePriorityPosterMock.mockReset();
    getInlineShowcasePriorityPosterMock.mockResolvedValue(null);
    loadHomeShelfMock.mockReset();
    loadHomeShelfMock.mockResolvedValue(SHELF);
    renderCache.shortestRevalidate = Number.POSITIVE_INFINITY;
    renderCache.tags.clear();
    renderCache.kept.clear();
    getServerAuthStateMock.mockImplementation(() => {
      throw new Error('Anonymous home must not read server auth — / must stay statically prerenderable');
    });
    headersMock.mockImplementation(() => {
      throw new Error('Anonymous home must not read request headers — / must stay statically prerenderable');
    });
    cookiesMock.mockImplementation(() => {
      throw new Error('Anonymous home must not read cookies — / must stay statically prerenderable');
    });
    loadPublishedGenerationModelCatalogMock.mockResolvedValue({
      catalog: {
        models: [
          {
            id: 'kling-3.0-turbo',
            kind: 'video',
            displayName: 'Kling 3 Turbo',
            description: 'Fast Kling generation',
            badge: 'New',
            sortOrder: 10,
          },
        ],
      },
    });
    mockFeed([buildFeedItem('a')]);
  });

  it('renders the feed-first shell without request-time auth, header, or cookie reads', async () => {
    const pageModule = await import('@/app/page');

    const html = await renderPageToHtml(<pageModule.default />);

    expect(html).toContain('feed-client');
    expect(getServerAuthStateMock).not.toHaveBeenCalled();
    expect(headersMock).not.toHaveBeenCalled();
    expect(cookiesMock).not.toHaveBeenCalled();
    expect(pageModule.metadata).toBeDefined();
  });

  it('is rebuilt at most every 15 minutes, though the feed and shelf caches it reads keep a minute and five', async () => {
    const { unstable_cache } = await import('next/cache');
    const { ANONYMOUS_HOME_REVALIDATE_SECONDS } = await import('@/lib/anonymous-home-data');
    // Stand-ins for the feed's own 60-second cache and the shelf's 5-minute
    // one, which serve the API and the app as well. At 60 seconds Sentry's
    // once-a-minute uptime check rebuilt this page about 8,200 times a week.
    const feedsOwnCache = unstable_cache(
      async () => ({
        items: [buildFeedItem('a')],
        availableTools: [],
        pageInfo: { hasMore: false, nextOffset: null, limit: 12, offset: 0 },
      }),
      ['feed'],
      { revalidate: 60, tags: [SHOWCASE_FEED_CACHE_TAG] },
    );
    getShowcaseFeedPageMock.mockImplementation(() => feedsOwnCache());
    const shelfsOwnCache = unstable_cache(async () => SHELF, ['shelf'], {
      revalidate: 300,
      tags: [SHOWCASE_FEED_CACHE_TAG],
    });
    loadHomeShelfMock.mockImplementation(() => shelfsOwnCache());
    const pageModule = await import('@/app/page');

    const html = await renderPageToHtml(<pageModule.default />);

    expect(html).toContain('feed-client');
    expect(html).toContain('Make this');
    // Next needs the literal in the page; the reads are cached for as long.
    expect(pageModule.revalidate).toBe(900);
    expect(pageModule.revalidate).toBe(ANONYMOUS_HOME_REVALIDATE_SECONDS);
    expect(renderedWindow(pageModule.revalidate)).toBe(900);
    // The feed's tag is on the page, so a publish, an edit, a delete or a
    // take-down rebuilds it at its next visit rather than within the window;
    // and the feeds' refresh tag, so their hourly maintenance has it drawn
    // again in the background.
    expect([...renderCache.tags]).toEqual([SHOWCASE_FEED_CACHE_TAG, SHOWCASE_FEED_REFRESH_TAG]);
  });

  it('is rebuilt a minute later when it had to go without its feed', async () => {
    getShowcaseFeedPageMock.mockRejectedValue(new Error('feed offline'));
    const pageModule = await import('@/app/page');

    await renderPageToHtml(<pageModule.default />);

    expect(feedClientPropsMock).toHaveBeenCalledWith(expect.objectContaining({ initialFeed: null }));
    expect(renderedWindow(pageModule.revalidate)).toBe(60);
  });

  // Next answers a refresh that throws with the entry it held: the page shows
  // that feed rather than none, and must not keep it for a whole window.
  it('shows a feed kept past its window when its refresh fails, and is rebuilt a minute later', async () => {
    const keptFeed = {
      items: [buildFeedItem('kept')],
      availableTools: [],
      pageInfo: { hasMore: false, nextOffset: null, limit: 12, offset: 0 },
    };
    renderCache.kept.set('anonymous-home-feed-v2', { builtAt: Date.now() - 16 * 60_000, value: keptFeed });
    const pageModule = await import('@/app/page');

    await renderPageToHtml(<pageModule.default />);

    expect(getShowcaseFeedPageMock).not.toHaveBeenCalled();
    expect(feedClientPropsMock).toHaveBeenCalledWith(expect.objectContaining({ initialFeed: keptFeed }));
    expect(renderedWindow(pageModule.revalidate)).toBe(60);
  });

  it('keeps its whole window for an entry still inside it', async () => {
    renderCache.kept.set('anonymous-home-feed-v2', {
      builtAt: Date.now() - 14 * 60_000,
      value: { items: [buildFeedItem('a')], availableTools: [], pageInfo: { hasMore: false, nextOffset: null, limit: 12, offset: 0 } },
    });
    const pageModule = await import('@/app/page');

    await renderPageToHtml(<pageModule.default />);

    expect(renderedWindow(pageModule.revalidate)).toBe(900);
  });

  it('is rebuilt a minute later when it had to go without its shelf', async () => {
    loadHomeShelfMock.mockRejectedValue(new Error('shelf offline'));
    const pageModule = await import('@/app/page');

    const html = await renderPageToHtml(<pageModule.default />);
    const container = document.createElement('div');
    container.innerHTML = html;

    expect(container.querySelector('.home-shelf')).toBeNull();
    expect(html).toContain('feed-client');
    expect(renderedWindow(pageModule.revalidate)).toBe(60);
  });

  it('loads the identityless (cache-eligible) feed lane', async () => {
    const { default: Home } = await import('@/app/page');

    await renderPageToHtml(<Home />);

    expect(getShowcaseFeedPageMock).toHaveBeenCalledWith(expect.objectContaining({
      viewerUserId: null,
      countryCode: null,
      sort: 'for-you',
      offset: 0,
    }));
    expect(feedClientPropsMock).toHaveBeenCalledWith(expect.objectContaining({
      // The page cannot read `?chip=`; the client switches to the lane it names.
      initialChipId: 'for-you',
      detailContext: { from: 'home', returnTo: '/' },
    }));
  });

  // The shelf opens the page, so on a phone its pictures are the largest paint.
  // Until 2026-12-30 the page built in the first feed post's picture, which the
  // shelf had pushed below the fold: phones got 54 KB they could not see, and the
  // shelf's own pictures 4.4 s in (Lighthouse's phone; 1.4 s with one built in).
  describe('the picture built into the page', () => {
    const DATA_URL = 'data:image/webp;base64,UklGRgAAAABXRUJQ';
    const shelfPictures = (html: string) => {
      const container = document.createElement('div');
      container.innerHTML = html;
      return [...container.querySelectorAll('.home-shelf-track img')].map((image) => image.getAttribute('src'));
    };

    it('is the first shelf card\'s, and no feed post\'s', async () => {
      const imageItem = {
        ...buildFeedItem('image-post'),
        postFormat: 'media',
        category: 'image',
        mediaItems: [{
          id: 'media-1',
          url: 'https://project.supabase.co/storage/v1/object/public/showcase_media/source.webp',
          previewUrl: 'https://project.supabase.co/storage/v1/object/public/showcase_media/cover.preview.abcdef0123456789.webp',
          mediaKind: 'image',
          contentType: 'image/webp',
          originalName: 'source.webp',
          sortOrder: 0,
        }],
      } as unknown as ShowcaseFeedItem;
      mockFeed([imageItem]);
      getInlineShowcasePriorityPosterMock.mockResolvedValue(DATA_URL);
      const { default: Home } = await import('@/app/page');

      const html = await renderPageToHtml(<Home />);

      // The two cards a phone shows, asked for together, and nothing of the feed's.
      expect(getInlineShowcasePriorityPosterMock.mock.calls).toEqual([
        ['https://cdn.example.test/boat/poster.webp'], ['https://cdn.example.test/serum/poster.webp'],
      ]);
      expect(shelfPictures(html)).toEqual([
        DATA_URL,
        'https://cdn.example.test/serum/poster.webp',
        'https://cdn.example.test/dance/poster.webp',
      ]);
    });

    // A phone shows two cards whole, the same size: either is the largest paint.
    it('is the second card\'s where the first cannot be built in, and none after that', async () => {
      getInlineShowcasePriorityPosterMock.mockImplementation(async (src: string) => (src.includes('serum') ? DATA_URL : null));
      const { default: Home } = await import('@/app/page');

      expect(shelfPictures(await renderPageToHtml(<Home />))).toEqual([
        'https://cdn.example.test/boat/poster.webp',
        DATA_URL,
        'https://cdn.example.test/dance/poster.webp',
      ]);

      getInlineShowcasePriorityPosterMock.mockReset();
      getInlineShowcasePriorityPosterMock.mockResolvedValue(null);
      expect(shelfPictures(await renderPageToHtml(<Home />))).toHaveLength(3);
      expect(getInlineShowcasePriorityPosterMock).toHaveBeenCalledTimes(2);
    });

    // A stale session on /home renders the page on request, and nothing stands around the shelf.
    it('asks for the second without waiting for the first', async () => {
      let answerFirst: (dataUrl: string | null) => void = () => {};
      getInlineShowcasePriorityPosterMock.mockImplementation((src: string) => (src.includes('boat')
        ? new Promise<string | null>((resolve) => { answerFirst = resolve; })
        : Promise.resolve(DATA_URL)));
      const { default: Home } = await import('@/app/page');

      const page = renderPageToHtml(<Home />);
      await vi.waitFor(() => expect(getInlineShowcasePriorityPosterMock).toHaveBeenCalledTimes(2));
      answerFirst(null);

      expect(shelfPictures(await page)[1]).toBe(DATA_URL);
    });
  });

  // React writes a Suspense boundary's content after the page, and moves it in
  // with a script, once the page is over 12.8 KB. The shelf landed that way a
  // second in, above everything already drawn: a layout shift of 0.25, where
  // 0.1 is the limit (production, 2026-12-30).
  it('writes the shelf where it stands, whatever its size', async () => {
    loadHomeShelfMock.mockResolvedValue(Array.from({ length: 24 }, (_, index) => shelfCreation(`card-${index}`)));
    const { default: Home } = await import('@/app/page');

    const html = await renderPageToHtml(<Home />);
    const container = document.createElement('div');
    container.innerHTML = html;

    const shelf = container.querySelector('.home-shelf');
    expect(shelf?.outerHTML.length).toBeGreaterThan(12_800);
    expect(shelf?.closest('[hidden]')).toBeNull();
    expect(shelf?.closest('.home-column')?.querySelector('h1')).not.toBeNull();
    expect(html.indexOf('home-shelf-track')).toBeLessThan(html.indexOf('home-inline-strip'));
  });

  it('keeps the shelf, sign-in rail, and legal footer', async () => {
    const { default: Home } = await import('@/app/page');

    const html = await renderPageToHtml(<Home />);

    expect(html).toContain('Make this');
    expect(html).toContain('Sign in');
    // The top bar's Create menu opens the tools: the rail no longer lists them.
    expect(html).not.toContain('Quick starts');
    expect(html).toContain('application/ld+json');
    expect(html).toContain('Child safety');
  });

  it('keeps exactly one h1, visible and leading with the tagline', async () => {
    const { default: Home } = await import('@/app/page');

    const html = await renderPageToHtml(<Home />);
    const container = document.createElement('div');
    container.innerHTML = html;

    // The h1 the document outline and the search snippet both rely on. It was
    // `sr-only` and read "What will you create today?", which a crawler could
    // not use, since the only other headings on `/` are feed post titles; then
    // "Create AI videos, images, and motion-transfer UGC ads", which framed the
    // product as an ad generator. Since 2026-10-31 it is the tagline with its
    // commerce half drawn apart, so the hero says Magic Booklet is somewhere to
    // earn from what you make (the owner's call); the category words stay in
    // the page's title and description. The tagline became "Create, share and
    // earn." on 2026-11-05 (owner).
    const headings = container.querySelectorAll('h1');

    expect(headings).toHaveLength(1);
    expect(headings[0].textContent).toBe('Create, share and earn.');
    expect(headings[0].querySelector('span')?.textContent).toBe('and earn.');
    expect(headings[0].className).not.toContain('sr-only');
  });

  it('names what the product does in its title and description, now that the h1 is the tagline', async () => {
    const { metadata } = await import('@/app/page');

    // The words a search matches left the h1 on 2026-10-31; these two now carry them.
    expect(JSON.stringify(metadata.title)).toContain(
      'Magic Booklet: Create, share and earn with AI video & images',
    );
    expect(JSON.stringify(metadata.title)).not.toMatch(/UGC Ads/i);
    expect(metadata.description).toMatch(/AI videos, AI images and motion transfer/);
    expect(metadata.description).not.toMatch(/UGC ads/i);
  });

  it('names the site for search results, the same way everywhere on the page, and describes the app in the brand\'s own words', async () => {
    const { default: Home, metadata } = await import('@/app/page');
    const { siteConfig } = await import('@/lib/seo');

    const html = await renderPageToHtml(<Home />);
    const container = document.createElement('div');
    container.innerHTML = html;
    const schemas = Array.from(container.querySelectorAll('script[type="application/ld+json"]'))
      .map((script) => JSON.parse(script.textContent ?? 'null') as Record<string, unknown>);

    // With no WebSite block on `/`, Google printed the bare domain above the
    // result instead of the site's name (2026-11-14).
    expect(schemas.filter((schema) => schema['@type'] === 'WebSite')).toEqual([
      expect.objectContaining({ name: 'Magic Booklet', url: `${siteConfig.siteUrl}/` }),
    ]);
    // Google also reads the name from og:site_name, the title and the page's
    // other blocks, and asks that they all name the site the same way.
    expect(metadata.openGraph?.siteName).toBe('Magic Booklet');
    expect((metadata.title as { absolute?: string } | undefined)?.absolute).toMatch(/^Magic Booklet: /);
    expect(schemas.find((schema) => schema['@type'] === 'Organization')?.name).toBe('Magic Booklet');
    // The app's description outlived the rename as "helps teams generate …
    // motion-transfer ads".
    const app = schemas.find((schema) => schema['@type'] === 'SoftwareApplication');
    expect(app?.description).toBe(siteConfig.description);
    expect(app?.description).not.toMatch(/\bads\b|\bteams\b/i);
  });

  it('keeps feed post titles out of the top-level document outline', async () => {
    const { default: Home } = await import('@/app/page');

    const html = await renderPageToHtml(<Home />);
    const container = document.createElement('div');
    container.innerHTML = html;

    // Post titles are user input. As h2s they were top-level sections of `/`,
    // so the page's outline read as a list of whatever had most recently been
    // published — "test", "fake mask", "minnal2.0". A post title reaches the
    // page as a link to its detail route, so no h2 may contain one.
    const postLinkedHeadings = [...container.querySelectorAll('h2')]
      .filter((heading) => heading.querySelector('a[href*="/showcase/"]'));

    expect(postLinkedHeadings).toHaveLength(0);
  });

  it('renders the shelf server-side from the identityless lane, offering it free to try', async () => {
    const { default: Home } = await import('@/app/page');

    const html = await renderPageToHtml(<Home />);
    const container = document.createElement('div');
    container.innerHTML = html;

    // Part of the prerender, so the cards are in the first HTML; the signed-out
    // page asks as a signed-out visitor, which keeps it shared and cacheable.
    expect(loadHomeShelfMock).toHaveBeenCalledWith({ viewerUserId: null, isAnonymous: false });
    // One shelf, no placeholder beside it: a fallback on this boundary would be
    // written into the prerendered HTML next to the resolved shelf.
    expect(container.querySelectorAll('.home-shelf')).toHaveLength(1);
    const cards = [...container.querySelectorAll('.home-shelf-card[href^="/create-"]')];
    expect(cards.map((card) => card.getAttribute('href'))).toEqual(SHELF.map((item) => (
      item.kind === 'creation' ? item.makeHref : null
    )));
    // The welcome credits cover two of the three; the third says its price.
    expect(container.querySelectorAll('.home-shelf-card')[0].textContent).toContain('Free to try');
    expect(container.querySelectorAll('.home-shelf-card')[1].textContent).not.toContain('Free to try');
    expect(container.querySelectorAll('.home-shelf-card')[1].textContent).toContain('70 credits');
  });

  it('renders no shelf when there is nothing to put on it', async () => {
    loadHomeShelfMock.mockResolvedValue([]);
    const { default: Home } = await import('@/app/page');

    const html = await renderPageToHtml(<Home />);
    const container = document.createElement('div');
    container.innerHTML = html;

    expect(container.querySelector('.home-shelf')).toBeNull();
    expect(html).toContain('feed-client');
  });

  it('renders the dynamic models card from the published catalog', async () => {
    const { default: Home } = await import('@/app/page');

    const html = await renderPageToHtml(<Home />);

    expect(html).toContain('Kling 3 Turbo');
    expect(html).toContain('/create-video?model=kling-3.0-turbo');
  });

  it('keeps secondary navigation out of first-paint prefetching', async () => {
    const { default: Home } = await import('@/app/page');

    const html = await renderPageToHtml(<Home />);
    const container = document.createElement('div');
    container.innerHTML = html;

    const shelfLinks = [...container.querySelectorAll('.home-shelf a')];

    // The signed-out landing does not warm routes nobody asked for: every
    // shelf card opens a create page.
    expect(shelfLinks.length).toBeGreaterThan(SHELF.length);
    expect(shelfLinks.every((link) => link.getAttribute('data-prefetch') === 'false')).toBe(true);
  });

  it('hands the lane to the client when the feed is unavailable', async () => {
    // This page is cached and shared: a callout baked into it would greet
    // every visitor until the next regeneration. The client lane fetches page
    // one itself instead, with a Retry that works in the browser.
    getShowcaseFeedPageMock.mockRejectedValue(new Error('feed offline'));
    const { default: Home } = await import('@/app/page');

    const html = await renderPageToHtml(<Home />);

    expect(html).not.toContain('Could not load the community feed');
    expect(html).toContain('feed-client');
    expect(feedClientPropsMock).toHaveBeenCalledWith(expect.objectContaining({
      initialFeed: null,
    }));
  });

  // A visit hydrates this page up to its whole window after the render: the browser draws the
  // cards' ages at the moment they were drawn here, or a post drawn "2m" read "17m" and React
  // refused the server's HTML (#418, seen on Home's first load on 2026-12-14).
  it('hands the feed the moment its ages were drawn at, the same until one of them moves', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      // Two minutes old at 10:00 and "2m" until 10:01; the other post is months old.
      mockFeed([{ ...buildFeedItem('fresh'), createdAt: '2026-12-14T09:58:00.000Z' }, buildFeedItem('a')]);
      const { default: Home } = await import('@/app/page');
      const renderedAtOneRenderAt = async (now: string) => {
        vi.setSystemTime(new Date(now));
        await renderPageToHtml(<Home />);
        return (feedClientPropsMock.mock.lastCall?.[0] as { renderedAt?: number }).renderedAt;
      };

      expect(await renderedAtOneRenderAt('2026-12-14T10:00:20.000Z')).toBe(Date.parse('2026-12-14T10:00:00.000Z'));
      expect(await renderedAtOneRenderAt('2026-12-14T10:00:50.000Z')).toBe(Date.parse('2026-12-14T10:00:00.000Z'));
      expect(await renderedAtOneRenderAt('2026-12-14T10:01:10.000Z')).toBe(Date.parse('2026-12-14T10:01:00.000Z'));
    } finally {
      vi.useRealTimers();
    }
  });
});
