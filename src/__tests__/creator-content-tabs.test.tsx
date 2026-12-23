import { act, type ReactNode } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CreatorContentTabs } from '@/app/creators/[username]/CreatorContentTabs';
import { readFeedbackSnapshot, resetFeedbackState } from '@/components/feedback-state';
import { resetSaverNoticeForTests } from '@/components/saver-notice';
import type { CreatorProfilePageData } from '@/lib/creator-profile';
import type { ShowcaseFeedItem } from '@/lib/showcase';
import { navigateWithinPage } from './fixtures/address-bar-search-params';

// One router for every render, so a test can read what a click asked of it.
const routerMock = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}));
const routerPush = routerMock.push;
const routerReplace = routerMock.replace;
const authState = vi.hoisted(() => ({
  session: null as { access_token: string } | null,
  user: null as { id: string } | null,
  /** The provider is still checking a session cookie. */
  isLoading: false,
}));
// The query is the address bar's, as Next's follows the page's own pushState
// and replaceState: a reel opened from a tile has `?post=` in the query the
// page's URL effect reads. The page closes the reel when the query has no
// post, so a query that never moved would close every reel a tile opened. A
// test opens a link by setting the URL before it renders.
vi.mock('next/navigation', async () => {
  const { useAddressBarSearchParams } = await import('./fixtures/address-bar-search-params');
  return {
    usePathname: () => '/creators/creator-name',
    useRouter: () => routerMock,
    useSearchParams: useAddressBarSearchParams,
  };
});

vi.mock('@/components/AuthProvider', () => ({
  useAuth: () => ({ session: authState.session, user: authState.user, isLoading: authState.isLoading }),
}));

// Draws the tile's footer where the carousel would (`showcase-media-carousel.test.tsx` holds where).
vi.mock('@/app/showcase/ShowcaseMediaCarousel', () => ({
  default: ({ onOpen, title, footerStart }: { onOpen?: (index: number) => void; title: string; footerStart?: ReactNode }) => (
    <>
      <button type="button" onClick={() => onOpen?.(0)}>{title}</button>
      {footerStart ? <div data-media-footer-start>{footerStart}</div> : null}
    </>
  ),
}));

// Stands in for the reel: says which post is open, and offers a button for each
// menu handler the page gives it.
type ReelHandler = (item: ShowcaseFeedItem) => void | Promise<void>;
vi.mock('@/app/showcase/ShowcaseReelViewer', () => ({
  default: ({
    isOpen,
    items: reelItems,
    selectedItemId,
    savedItemIds,
    hasMoreItems,
    onFeedback,
    onReportContent,
    onReportUser,
    onBlockUser,
    originLabel,
    selectedItemStatus,
    onRetrySelectedItem,
    loadMoreError,
    onToggleSave,
  }: {
    isOpen: boolean;
    items: ShowcaseFeedItem[];
    selectedItemId: string | null;
    savedItemIds?: Set<string>;
    hasMoreItems?: boolean;
    originLabel?: string;
    onFeedback?: unknown;
    onReportContent?: ReelHandler;
    onReportUser?: ReelHandler;
    onBlockUser?: ReelHandler;
    selectedItemStatus?: string | null;
    onRetrySelectedItem?: () => void;
    loadMoreError?: string | null;
    onToggleSave?: (id: string) => unknown;
  }) => {
    const openItem = reelItems.find((candidate) => candidate.id === selectedItemId);
    return isOpen ? (
      <div role="dialog" aria-label="Creator immersive viewer">
        <span>{selectedItemId}</span>
        <span>Closes to {originLabel ?? 'Explore'}</span>
        <span data-testid="reel-saved">{[...(savedItemIds ?? [])].sort().join(',')}</span>
        <span data-testid="reel-has-more">{String(Boolean(hasMoreItems))}</span>
        {selectedItemStatus ? <span>Linked post: {selectedItemStatus}</span> : null}
        {selectedItemStatus === 'failed' && onRetrySelectedItem
          ? <button type="button" onClick={onRetrySelectedItem}>Try again</button>
          : null}
        {loadMoreError ? <span role="alert">{loadMoreError}</span> : null}
        {onFeedback ? <button type="button">Feed rows</button> : null}
        {openItem && onReportContent ? <button type="button" onClick={() => void onReportContent(openItem)}>Report content</button> : null}
        {openItem && onReportUser ? <button type="button" onClick={() => void onReportUser(openItem)}>Report user</button> : null}
        {openItem && onBlockUser ? <button type="button" onClick={() => void onBlockUser(openItem)}>Block user</button> : null}
        {openItem && onToggleSave ? <button type="button" onClick={() => void onToggleSave(openItem.id)}>Save post</button> : null}
        <span data-testid="reel-credit">{openItem?.remixCredit ? JSON.stringify(openItem.remixCredit) : ''}</span>
        <span data-testid="reel-recipe-theirs">{String(Boolean(openItem?.asset?.viewerHasUnlocked))}</span>
      </div>
    ) : null;
  },
}));

vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: { children: ReactNode }) => <>{children}</>,
  motion: { div: ({ children }: { children: ReactNode }) => <div>{children}</div> },
}));

const items: CreatorProfilePageData['items'] = [
  {
    id: 'item-1',
    mediaUrl: 'https://example.com/creation.jpg',
    mediaKind: 'image',
    mediaItems: [{
      id: 'media-1',
      url: 'https://example.com/creation.jpg',
      previewUrl: 'https://example.com/creation-preview.webp',
      mediaKind: 'image',
      contentType: 'image/jpeg',
      originalName: 'creation.jpg',
      width: 1080,
      height: 1350,
      durationSeconds: null,
      sortOrder: 0,
    }],
    model: 'nano-banana-2',
    title: 'Campaign Frame',
    prompt: 'A creator holds the product near a bright window.',
    body: '',
    category: 'image',
    postFormat: 'media',
    saveCount: 12,
    remixCount: 4,
    commentCount: 0,
    createdAt: '2026-03-27T10:00:00.000Z',
    creator: { id: 'creator-1', username: 'creator-name', name: 'Creator Name', avatar: null },
    sourceKind: 'magicbooklet',
    sourceTool: null,
    generationId: 'gen-1',
    asset: null,
    canRemix: true,
  },
  {
    id: 'item-2',
    mediaUrl: null,
    mediaKind: null,
    model: 'external',
    title: 'Workflow Breakdown',
    prompt: '',
    body: 'A concise workflow breakdown.',
    category: 'text',
    postFormat: 'text',
    saveCount: 3,
    remixCount: 1,
    commentCount: 0,
    createdAt: '2026-03-28T10:00:00.000Z',
    creator: { id: 'creator-1', username: 'creator-name', name: 'Creator Name', avatar: null },
    sourceKind: 'external',
    sourceTool: 'Runway',
    sourceToolSlug: 'runway',
    generationId: null,
    asset: {
      id: 'bundle-1',
      postId: 'item-2',
      title: 'Workflow Breakdown Unlock',
      accessMode: 'paid',
      priceUsdCents: 900,
      previewText: 'Prompt and workflow included.',
      allowRemix: false,
      salesCount: 2,
      resourceKinds: ['prompt', 'workflow'],
    },
    canRemix: false,
  },
];

const initialData: CreatorProfilePageData = {
  profile: {
    id: 'creator-1',
    username: 'creator-name',
    displayName: 'Creator Name',
    bio: 'Creator bio',
    avatarUrl: null,
    coverUrl: null,
    websiteUrl: null,
    twitterHandle: null,
    instagramHandle: null,
    tiktokHandle: null,
    location: null,
  },
  stats: {
    publicCreations: 8,
    totalSaves: 15,
    totalRemixes: 5,
    unlocks: 3,
    totalUnlockSales: 2,
    toolsUsed: [{ slug: 'runway', label: 'Runway', count: 4 }],
  },
  items,
  pageInfo: { hasMore: false, limit: 24, offset: 0, nextOffset: null, nextLimit: null },
};

describe('CreatorContentTabs', () => {
  beforeEach(() => {
    routerPush.mockReset();
    routerReplace.mockReset();
    authState.session = null;
    authState.user = null;
    authState.isLoading = false;
    resetFeedbackState();
    window.history.replaceState(null, '', '/creators/creator-name');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('uses global counts and opens a post in the immersive viewer', async () => {
    render(<CreatorContentTabs initialData={initialData} profilePath="/creators/creator-name" />);

    expect(screen.getByRole('tab', { name: /posts 8/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /recipes 3/i })).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: /campaign frame/i })[0]);

    expect(await screen.findByRole('dialog', { name: /creator immersive viewer/i })).toHaveTextContent('item-1');
    expect(window.location.search).toContain('post=item-1');
  });

  describe('views on the tiles', () => {
    const withViews = (first: number | undefined, second: number | undefined): CreatorProfilePageData => ({
      ...initialData,
      items: [{ ...items[0], viewCount: first }, { ...items[1], viewCount: second }],
    });

    it("draws a post's views bottom left over the tile, compact to the eye and whole to a screen reader", () => {
      const { container } = render(<CreatorContentTabs initialData={withViews(1_234, 7)} profilePath="/creators/creator-name" />);
      const [picture, text] = [...container.querySelectorAll<HTMLElement>('[data-creator-card]')];

      // A picture's count is in the carousel's footer, over the scrim it draws.
      const pictureViews = picture.querySelector<HTMLElement>('[data-media-footer-start] [data-post-view-count]')!;
      expect(pictureViews).not.toBeNull();
      expect(pictureViews.querySelector('svg.lucide-eye')).not.toBeNull();
      expect(pictureViews.querySelector('span[aria-hidden="true"]')).toHaveTextContent('1.2K');
      expect(within(pictureViews).getByText('1,234 views')).toHaveClass('sr-only');

      // A text tile's sits under its writing, in line with it, outside the tile's button and taking no
      // press: the writing ends above it rather than under a scrim, which hid its last line.
      const textViews = text.querySelector<HTMLElement>('[data-post-view-count]')!;
      expect(textViews.querySelector('span[aria-hidden="true"]')).toHaveTextContent('7');
      expect(textViews.closest('button, a')).toBeNull();
      // Its row is padded as the writing is, so the two line up at every width.
      expect(textViews.parentElement).toHaveClass('pointer-events-none', 'bottom-0', 'p-4', 'sm:p-5');
      expect(text.querySelector('.bg-gradient-to-t')).toBeNull();
      const tileButton = within(text).getAllByRole('button', { name: `Open ${items[1].title}` })[0];
      expect(tileButton).toHaveClass('p-4', 'sm:p-5');
      expect(tileButton.querySelector('.line-clamp-7')).toHaveClass('mb-6');
    });

    it('draws none at 0 or for a read with no total, and no scrim for nothing', () => {
      const { container } = render(<CreatorContentTabs initialData={withViews(0, undefined)} profilePath="/creators/creator-name" />);
      expect(container.querySelector('[data-post-view-count]')).toBeNull();
      expect(container.querySelector('[data-media-footer-start]')).toBeNull();
      expect(container.querySelector('[data-creator-card] .bg-gradient-to-t')).toBeNull();
      const text = container.querySelectorAll<HTMLElement>('[data-creator-card]')[1];
      expect(within(text).getAllByRole('button', { name: `Open ${items[1].title}` })[0].querySelector('.line-clamp-7')).not.toHaveClass('mb-6');
    });
  });

  it('filters recipes and makes source tools actionable', () => {
    render(<CreatorContentTabs initialData={initialData} profilePath="/creators/creator-name" />);

    fireEvent.click(screen.getByRole('tab', { name: /recipes 3/i }));
    expect(screen.getByText('Workflow Breakdown')).toBeInTheDocument();
    expect(screen.queryByText('Campaign Frame')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /tools 1/i }));
    expect(screen.getByRole('link', { name: /runway/i })).toHaveAttribute('href', '/showcase?tool=runway');
  });

  // The tile badge read "$0.50 recipe" for a recipe only credits buy, and
  // "$9.00" where the app read "900 credits". It gives the label Explore and
  // the feed give the same recipe: credits, whatever the viewer's quote.
  it('prices a recipe tile in credits, a credits-only one included', () => {
    const creditsOnly: ShowcaseFeedItem = {
      ...items[1],
      id: 'item-4',
      title: 'Credits Breakdown',
      asset: {
        ...items[1].asset!,
        id: 'bundle-4',
        postId: 'item-4',
        priceUsdCents: 50,
        priceQuote: { currency: 'INR', amountSubunits: 4200, formatted: '₹42', note: null },
      },
    };
    render(
      <CreatorContentTabs
        initialData={{ ...initialData, items: [...items, creditsOnly] }}
        profilePath="/creators/creator-name"
      />
    );

    expect(screen.getByText('900 credits')).toBeInTheDocument();
    expect(screen.getByText('50 credits')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('$9.00');
    expect(document.body.textContent).not.toContain('₹42');
  });

  it('loads and appends the next stable creator page when automatic observation is unavailable', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const nextItem = {
      ...items[0],
      id: 'item-3',
      title: 'Second Page Frame',
      mediaItems: items[0].mediaItems?.map((media) => ({ ...media, id: 'media-3' })),
    };
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        ...initialData,
        items: [nextItem],
        pageInfo: { hasMore: false, limit: 24, offset: 24, nextOffset: null, nextLimit: null },
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    render(
      <CreatorContentTabs
        initialData={{
          ...initialData,
          pageInfo: { hasMore: true, limit: 24, offset: 0, nextOffset: 24, nextLimit: 48 },
        }}
        profilePath="/creators/creator-name"
      />
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Load more posts' }));

    expect((await screen.findAllByText('Second Page Frame')).length).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledWith('/api/creators/creator-name?limit=24&offset=24', undefined);
  });

  // The reel's own paging asked again at once after a failed page, without end,
  // and the error was drawn behind it, under the grid.
  it('tells the reel when a page fails to load', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ error: 'Failed' }) })));
    render(
      <CreatorContentTabs
        initialData={{
          ...initialData,
          pageInfo: { hasMore: true, limit: 24, offset: 0, nextOffset: 24, nextLimit: 48 },
        }}
        profilePath="/creators/creator-name"
      />
    );
    fireEvent.click(screen.getAllByRole('button', { name: /campaign frame/i })[0]);
    const reel = await screen.findByRole('dialog', { name: /creator immersive viewer/i });

    fireEvent.click(await screen.findByRole('button', { name: 'Load more posts' }));

    expect(await within(reel).findByRole('alert')).toHaveTextContent('Could not load more posts.');
  });

  // A `?post=` link to a post the page does not hold is read on its own. When
  // it was gone, or someone else's, the page opened nothing and said nothing.
  describe('a linked post the page does not hold', () => {
    const linkTo = (postId: string) => {
      window.history.replaceState(null, '', `/creators/creator-name?post=${postId}`);
    };
    const answerPost = (answer: () => { ok: boolean; status: number; json: () => Promise<unknown> }) => {
      vi.stubGlobal('fetch', vi.fn(async (input: string) => (
        input.startsWith('/api/showcase/posts/') ? answer() : { ok: true, status: 200, json: async () => ({}) }
      )));
    };
    const renderPage = () => render(<CreatorContentTabs initialData={initialData} profilePath="/creators/creator-name" />);

    it('opens the reel on the read, and says when the post is gone', async () => {
      linkTo('item-gone');
      answerPost(() => ({ ok: false, status: 404, json: async () => ({ error: 'Post not found.' }) }));
      renderPage();

      const reel = await screen.findByRole('dialog', { name: /creator immersive viewer/i });
      expect(reel).toHaveTextContent('item-gone');
      await waitFor(() => expect(reel).toHaveTextContent('Linked post: unavailable'));
    });

    it("says that someone else's post is not on this page", async () => {
      linkTo('item-other');
      answerPost(() => ({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          item: {
            ...items[0],
            id: 'item-other',
            creator: { id: 'creator-9', username: 'someone-else', name: 'Someone Else', avatar: null },
          },
        }),
      }));
      renderPage();

      const reel = await screen.findByRole('dialog', { name: /creator immersive viewer/i });
      await waitFor(() => expect(reel).toHaveTextContent('Linked post: unavailable'));
    });

    it('offers Try again when the read fails, and opens the post when it comes', async () => {
      linkTo('item-late');
      let failing = true;
      answerPost(() => (failing
        ? { ok: false, status: 503, json: async () => ({ error: 'Busy' }) }
        : { ok: true, status: 200, json: async () => ({ success: true, item: { ...items[0], id: 'item-late', title: 'Late Frame' } }) }));
      renderPage();

      const reel = await screen.findByRole('dialog', { name: /creator immersive viewer/i });
      await waitFor(() => expect(reel).toHaveTextContent('Linked post: failed'));

      failing = false;
      fireEvent.click(within(reel).getByRole('button', { name: 'Try again' }));

      await waitFor(() => {
        expect(screen.getByRole('dialog', { name: /creator immersive viewer/i })).not.toHaveTextContent('Linked post:');
      });
      expect(screen.getByRole('dialog', { name: /creator immersive viewer/i })).toHaveTextContent('item-late');
    });

    // The query stand-in renders a new query only when the address changes, so
    // the URL effect no longer runs again on every render by accident. A page
    // lands while the reel is open, as a browser's does when the grid asks for
    // more: the tests below land one on purpose, after the read failed, while it
    // is out, and with the linked post in it. The URL effect follows whether the
    // post is in the list, not the list: keyed on the list, it ran again at
    // every page, which cut the read short and asked again each time.
    const nextPageItem = { ...items[0], id: 'item-next-page', title: 'Next Page Frame' };
    type PostAnswer = { ok: boolean; status: number; json: () => Promise<unknown> };
    const answerPostAndPages = (
      answer: (init?: RequestInit) => PostAnswer | Promise<PostAnswer>,
      pageItems: ShowcaseFeedItem[] = [nextPageItem],
    ) => {
      const reads: string[] = [];
      vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
        if (input.startsWith('/api/showcase/posts/')) {
          reads.push(input);
          return answer(init);
        }
        if (input.startsWith('/api/creators/creator-name?')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              items: pageItems,
              pageInfo: { hasMore: false, limit: 24, offset: 24, nextOffset: null, nextLimit: null },
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      }));
      return reads;
    };
    const renderWithNextPage = () => {
      // No observer here, so the page offers its own button for the next page.
      vi.stubGlobal('IntersectionObserver', undefined);
      render(
        <CreatorContentTabs
          initialData={{
            ...initialData,
            pageInfo: { hasMore: true, limit: 24, offset: 0, nextOffset: 24, nextLimit: 48 },
          }}
          profilePath="/creators/creator-name"
        />
      );
      return async () => {
        fireEvent.click(await screen.findByRole('button', { name: 'Load more posts' }));
        expect((await screen.findAllByText('Next Page Frame')).length).toBeGreaterThan(0);
        // The URL effect ran with the commit that took the page in; let what it started settle.
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
      };
    };

    it('neither asks again nor shows a read loading when the URL effect runs again after a failed read', async () => {
      linkTo('item-late');
      const reads = answerPostAndPages(() => ({ ok: false, status: 503, json: async () => ({ error: 'Busy' }) }));
      const landNextPage = renderWithNextPage();

      const reel = await screen.findByRole('dialog', { name: /creator immersive viewer/i });
      await waitFor(() => expect(reel).toHaveTextContent('Linked post: failed'));
      expect(reads).toHaveLength(1);

      await landNextPage();
      expect(reads).toHaveLength(1);
      expect(screen.getByRole('dialog', { name: /creator immersive viewer/i })).toHaveTextContent('Linked post: failed');
    });

    it('leaves the read out while a page without the post lands, and opens the post when it comes', async () => {
      linkTo('item-late');
      const signals: Array<AbortSignal | undefined> = [];
      let answerRead = () => {};
      const reads = answerPostAndPages((init) => {
        signals.push(init?.signal ?? undefined);
        return new Promise((resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('The read was aborted.', 'AbortError')));
          answerRead = () => resolve({
            ok: true,
            status: 200,
            json: async () => ({ success: true, item: { ...items[0], id: 'item-late', title: 'Late Frame' } }),
          });
        });
      });
      const landNextPage = renderWithNextPage();

      const reel = await screen.findByRole('dialog', { name: /creator immersive viewer/i });
      expect(reel).toHaveTextContent('Linked post: loading');
      expect(reads).toHaveLength(1);

      await landNextPage();
      expect(signals[0]?.aborted).toBe(false);
      expect(reads).toHaveLength(1);
      expect(screen.getByRole('dialog', { name: /creator immersive viewer/i })).toHaveTextContent('Linked post: loading');

      answerRead();
      await waitFor(() => {
        expect(screen.getByRole('dialog', { name: /creator immersive viewer/i })).not.toHaveTextContent('Linked post:');
      });
      expect(screen.getByRole('dialog', { name: /creator immersive viewer/i })).toHaveTextContent('item-late');
      expect(reads).toHaveLength(1);
    });

    // A post read on its own is added to the list, and the read is not asked
    // again while its post is in the URL. A refresh of the page's data (a
    // profile save) gives back the first page without it, so a return to it
    // must read it again rather than open on nothing.
    it('reads a linked post again when it comes back after leaving the list', async () => {
      linkTo('item-far');
      const reads = answerPostAndPages(() => ({
        ok: true,
        status: 200,
        json: async () => ({ success: true, item: { ...items[0], id: 'item-far', title: 'Far Frame' } }),
      }));
      const { rerender } = render(<CreatorContentTabs initialData={initialData} profilePath="/creators/creator-name" />);

      const reel = await screen.findByRole('dialog', { name: /creator immersive viewer/i });
      await waitFor(() => expect(reel).not.toHaveTextContent('Linked post:'));
      expect(reel).toHaveTextContent('item-far');

      act(() => {
        navigateWithinPage('/creators/creator-name');
      });
      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: /creator immersive viewer/i })).not.toBeInTheDocument();
      });
      rerender(<CreatorContentTabs initialData={{ ...initialData, items: [...items] }} profilePath="/creators/creator-name" />);

      window.history.back();
      await waitFor(() => {
        expect(screen.getByRole('dialog', { name: /creator immersive viewer/i })).toHaveTextContent('item-far');
        expect(screen.getByRole('dialog', { name: /creator immersive viewer/i })).not.toHaveTextContent('Linked post:');
      });
      expect(reads).toHaveLength(2);
    });

    // A page that brings the linked post in ends its read: the post opens from
    // the page. Cut short while its answer was still arriving, the read must
    // not say it failed.
    it('shows no failure for a read cut short while its answer was still arriving', async () => {
      linkTo('item-late');
      const signals: Array<AbortSignal | undefined> = [];
      const reads = answerPostAndPages((init) => {
        signals.push(init?.signal ?? undefined);
        // The answer's head is in and its body is still on the way; aborted
        // then, reading the body rejects as a browser's does.
        return {
          ok: true,
          status: 200,
          json: () => new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('The read was aborted.', 'AbortError')));
          }),
        };
      }, [{ ...items[0], id: 'item-late', title: 'Late Frame' }, nextPageItem]);
      const landNextPage = renderWithNextPage();

      expect(await screen.findByRole('dialog', { name: /creator immersive viewer/i })).toHaveTextContent('Linked post: loading');

      await landNextPage();
      expect(signals[0]?.aborted).toBe(true);
      expect(reads).toHaveLength(1);
      const reel = screen.getByRole('dialog', { name: /creator immersive viewer/i });
      expect(reel).not.toHaveTextContent('Linked post:');
      expect(reel).toHaveTextContent('item-late');
    });
  });

  // The reel opened from a creator's page had no ⋯ at all. It carries the three
  // safety rows, as the app's reel does there, and nothing about a feed.
  describe("the reel's safety rows", () => {
    const signIn = () => {
      authState.session = { access_token: 'viewer-token' };
      authState.user = { id: 'viewer-1' };
    };
    // A signed-in page also asks which posts are saved; only the report and
    // block requests are counted here.
    const isSafetyRequest = (url: unknown) => /^\/api\/(moderation\/|posts\/[^/]+\/report$)/.test(String(url));
    const answerRequests = (ok = true) => {
      const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
        void init;
        if (!isSafetyRequest(url)) return { ok: true, status: 200, json: async () => ({ success: true, savedIds: [] }) };
        return { ok, status: ok ? 200 : 500, json: async () => (ok ? { success: true } : { error: 'Failed to block user.' }) };
      });
      vi.stubGlobal('fetch', fetchMock);
      return { sent: () => fetchMock.mock.calls.filter(([url]) => isSafetyRequest(url)) };
    };
    const toasts = () => readFeedbackSnapshot().toasts.map(({ tone, message }) => ({ tone, message }));
    const openReel = async () => {
      render(<CreatorContentTabs initialData={initialData} profilePath="/creators/creator-name" />);
      fireEvent.click(screen.getAllByRole('button', { name: /campaign frame/i })[0]);
      return screen.findByRole('dialog', { name: /creator immersive viewer/i });
    };

    it('gives the reel Report content, Report user and Block user, and no feed rows', async () => {
      const reel = await openReel();

      expect(reel).toHaveTextContent('item-1');
      expect(screen.getByRole('button', { name: 'Report content' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Report user' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Block user' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Feed rows' })).not.toBeInTheDocument();
      // Its close button goes back to this page, not to Explore, and says so.
      expect(reel).toHaveTextContent('Closes to Creator');
    });

    it('sends a signed-out viewer to sign in and back to the open post, and asks and sends nothing', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
      const requests = answerRequests();
      await openReel();

      fireEvent.click(screen.getByRole('button', { name: 'Report content' }));
      fireEvent.click(screen.getByRole('button', { name: 'Report user' }));
      fireEvent.click(screen.getByRole('button', { name: 'Block user' }));

      const signInPath = `/login?returnUrl=${encodeURIComponent('/creators/creator-name?post=item-1#creator-creations')}`;
      expect(routerPush.mock.calls).toEqual([[signInPath], [signInPath], [signInPath]]);
      expect(confirm).not.toHaveBeenCalled();
      expect(requests.sent()).toHaveLength(0);
    });

    it("reports a post as from a creator page, and leaves it in the creator's list", async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
      const requests = answerRequests();
      signIn();
      const reel = await openReel();

      fireEvent.click(screen.getByRole('button', { name: 'Report content' }));

      await waitFor(() => expect(requests.sent()).toHaveLength(1));
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Report content?'));
      const [url, init] = requests.sent()[0];
      expect(url).toBe('/api/posts/item-1/report');
      expect(init).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer viewer-token' } });
      expect(JSON.parse(String(init?.body))).toEqual({
        reason: 'unsafe_content',
        details: 'Reported from a creator page on the web.',
      });
      // Nothing was taken away, so the line does not say anything was.
      await waitFor(() => expect(toasts()).toEqual([
        { tone: 'success', message: 'Content reported. Our moderation team will take a look.' },
      ]));
      expect(reel).toHaveTextContent('item-1');
      expect(screen.getAllByRole('button', { name: /campaign frame/i }).length).toBeGreaterThan(0);
      expect(routerReplace).not.toHaveBeenCalled();
    });

    it("reports the creator as the app's creator screen files it", async () => {
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      const requests = answerRequests();
      signIn();
      await openReel();

      fireEvent.click(screen.getByRole('button', { name: 'Report user' }));

      await waitFor(() => expect(requests.sent()).toHaveLength(1));
      const [url, init] = requests.sent()[0];
      expect(url).toBe('/api/moderation/reports');
      expect(JSON.parse(String(init?.body))).toEqual({
        targetType: 'user',
        targetId: 'creator-1',
        reason: 'unsafe_content',
        sourceSurface: 'creator-profile',
        details: "Reported from the creator's page on the web.",
      });
      await waitFor(() => expect(toasts()).toEqual([
        { tone: 'success', message: 'Creator reported. Our moderation team will take a look.' },
      ]));
      expect(routerReplace).not.toHaveBeenCalled();
    });

    it('blocks the creator, says so, and leaves their page for Explore', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
      const requests = answerRequests();
      signIn();
      await openReel();

      fireEvent.click(screen.getByRole('button', { name: 'Block user' }));

      await waitFor(() => expect(routerReplace).toHaveBeenCalledWith('/showcase'));
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Block this creator?'));
      expect(requests.sent()).toHaveLength(1);
      const [url, init] = requests.sent()[0];
      expect(url).toBe('/api/moderation/blocks/creator-1');
      expect(init).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer viewer-token' } });
      expect(toasts()).toEqual([
        { tone: 'success', message: 'Creator Name is blocked. Their posts are gone from your feed.' },
      ]);
    });

    it('sends nothing and stays when the question is declined', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      const requests = answerRequests();
      signIn();
      await openReel();

      fireEvent.click(screen.getByRole('button', { name: 'Block user' }));

      await waitFor(() => expect(confirm).toHaveBeenCalled());
      expect(requests.sent()).toHaveLength(0);
      expect(toasts()).toEqual([]);
      expect(routerReplace).not.toHaveBeenCalled();
    });

    it('stays on the page and says why when the block fails', async () => {
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      answerRequests(false);
      signIn();
      await openReel();

      fireEvent.click(screen.getByRole('button', { name: 'Block user' }));

      await waitFor(() => expect(toasts()).toEqual([
        { tone: 'error', message: 'Could not block this creator. Failed to block user.' },
      ]));
      expect(routerReplace).not.toHaveBeenCalled();
    });

    it('does not act on your own page, whatever the reel is told', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
      const requests = answerRequests();
      authState.session = { access_token: 'owner-token' };
      authState.user = { id: 'creator-1' };
      await openReel();

      fireEvent.click(screen.getByRole('button', { name: 'Report user' }));
      fireEvent.click(screen.getByRole('button', { name: 'Block user' }));

      expect(confirm).not.toHaveBeenCalled();
      expect(requests.sent()).toHaveLength(0);
      expect(routerReplace).not.toHaveBeenCalled();
    });
  });

  // The Recipes tab filters the loaded posts. It said "No recipes yet" under
  // "Recipes N" while recipes were still in unloaded pages, and its sentinel
  // walked every page of a creator whose count said there were none.
  describe('the Recipes tab', () => {
    const post = (id: string, recipe = false): ShowcaseFeedItem => ({
      ...items[recipe ? 1 : 0],
      id,
      title: `Post ${id}`,
      mediaItems: items[0].mediaItems?.map((media) => ({ ...media, id: `media-${id}` })),
      asset: recipe ? { ...items[1].asset!, id: `bundle-${id}`, postId: id } : null,
    });
    const page = (pageItems: ShowcaseFeedItem[], offset: number, hasMore: boolean) => ({
      profile: initialData.profile,
      items: pageItems,
      pageInfo: { hasMore, limit: 24, offset, nextOffset: hasMore ? offset + 24 : null, nextLimit: hasMore ? 24 : null },
    });
    const answerPages = (pages: Record<number, ReturnType<typeof page>>) => {
      const fetchMock = vi.fn(async (url: string) => {
        const offset = Number(new URL(url, 'http://localhost').searchParams.get('offset'));
        const answer = pages[offset];
        if (!answer) throw new Error(`Unexpected page: ${url}`);
        return { ok: true, status: 200, json: async () => answer };
      });
      vi.stubGlobal('fetch', fetchMock);
      return { offsets: () => fetchMock.mock.calls.map(([url]) => Number(new URL(url, 'http://localhost').searchParams.get('offset'))) };
    };
    const firstPage = (unlocks: number): CreatorProfilePageData => ({
      ...initialData,
      stats: { ...initialData.stats, unlocks },
      items: [post('post-1'), post('post-2')],
      pageInfo: { hasMore: true, limit: 24, offset: 0, nextOffset: 24, nextLimit: 24 },
    });

    it('says "No recipes yet" and loads nothing when the creator has none', async () => {
      vi.stubGlobal('IntersectionObserver', undefined);
      const pages = answerPages({});
      render(<CreatorContentTabs initialData={firstPage(0)} profilePath="/creators/creator-name" />);

      fireEvent.click(screen.getByRole('tab', { name: /recipes 0/i }));

      expect(screen.getByRole('heading', { name: 'No recipes yet' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /load more/i })).not.toBeInTheDocument();
      expect(pages.offsets()).toEqual([]);
      // Posts still pages as before.
      fireEvent.click(screen.getByRole('tab', { name: /posts/i }));
      expect(await screen.findByRole('button', { name: 'Load more posts' })).toBeInTheDocument();
    });

    it('looks for the recipes its count promises instead of saying there are none', async () => {
      vi.stubGlobal('IntersectionObserver', undefined);
      const pages = answerPages({ 24: page([post('post-3'), post('recipe-1', true)], 24, true) });
      render(<CreatorContentTabs initialData={firstPage(1)} profilePath="/creators/creator-name" />);

      fireEvent.click(screen.getByRole('tab', { name: /recipes 1/i }));

      expect(screen.queryByRole('heading', { name: 'No recipes yet' })).not.toBeInTheDocument();
      fireEvent.click(await screen.findByRole('button', { name: 'Load more recipes' }));

      expect((await screen.findAllByRole('button', { name: /post recipe-1/i })).length).toBeGreaterThan(0);
      expect(screen.queryByRole('button', { name: /post post-3/i })).not.toBeInTheDocument();
      // Every recipe the count named is here: nothing more is asked for under this tab.
      expect(screen.queryByRole('button', { name: /load more/i })).not.toBeInTheDocument();
      expect(pages.offsets()).toEqual([24]);
    });

    it('pages on its own only until the recipes it counts have come', async () => {
      const observers: Array<{ disconnected: boolean }> = [];
      vi.stubGlobal('IntersectionObserver', class {
        private state = { disconnected: false };
        constructor(private readonly callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
          observers.push(this.state);
        }
        observe() {
          // The sentinel is in view: say so as a browser does, once observed.
          queueMicrotask(() => {
            if (!this.state.disconnected) this.callback([{ isIntersecting: true }]);
          });
        }
        disconnect() {
          this.state.disconnected = true;
        }
      });
      window.history.replaceState(null, '', '/creators/creator-name#creator-unlocks');
      const pages = answerPages({
        24: page([post('post-3'), post('post-4')], 24, true),
        48: page([post('post-5'), post('recipe-1', true)], 48, true),
      });
      render(<CreatorContentTabs initialData={firstPage(1)} profilePath="/creators/creator-name" />);

      expect(screen.getByRole('tab', { name: /recipes 1/i })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByText('Loading recipes')).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'No recipes yet' })).not.toBeInTheDocument();

      expect((await screen.findAllByRole('button', { name: /post recipe-1/i })).length).toBeGreaterThan(0);
      await waitFor(() => expect(screen.queryByText('Loading recipes')).not.toBeInTheDocument());
      // Page 72 exists, but the one recipe counted has come: no walk to the end.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(pages.offsets()).toEqual([24, 48]);
      expect(observers.length).toBeGreaterThan(0);
    });

    it('says "No recipes yet" once no pages are left', async () => {
      vi.stubGlobal('IntersectionObserver', undefined);
      answerPages({ 24: page([post('post-3')], 24, false) });
      render(<CreatorContentTabs initialData={firstPage(1)} profilePath="/creators/creator-name" />);

      fireEvent.click(screen.getByRole('tab', { name: /recipes 1/i }));
      fireEvent.click(await screen.findByRole('button', { name: 'Load more recipes' }));

      expect(await screen.findByRole('heading', { name: 'No recipes yet' })).toBeInTheDocument();
    });

    it('tells a reel opened on the recipes that more come only while the count says so', async () => {
      vi.stubGlobal('IntersectionObserver', undefined);
      answerPages({});
      render(
        <CreatorContentTabs
          initialData={{ ...firstPage(1), items: [post('post-1'), post('recipe-1', true)] }}
          profilePath="/creators/creator-name"
        />
      );

      fireEvent.click(screen.getByRole('tab', { name: /recipes 1/i }));
      fireEvent.click(screen.getAllByRole('button', { name: /post recipe-1/i })[0]);

      expect(await screen.findByTestId('reel-has-more')).toHaveTextContent('false');
    });
  });

  describe('the Projects tab', () => {
    const post = (id: string, shots = 0, asset: ShowcaseFeedItem['asset'] = null): ShowcaseFeedItem => ({
      ...items[0],
      id,
      title: `Post ${id}`,
      mediaItems: items[0].mediaItems?.map((media) => ({
        ...media,
        id: `media-${id}`,
        ...(shots ? { project: { shotCount: shots, hasFinalCut: true } } : {}),
      })),
      asset,
    });
    const pageData = (projects: number | undefined, pageItems: ShowcaseFeedItem[], hasMore = false): CreatorProfilePageData => ({
      ...initialData,
      stats: { ...initialData.stats, projects },
      items: pageItems,
      pageInfo: { hasMore, limit: 24, offset: 0, nextOffset: hasMore ? 24 : null, nextLimit: hasMore ? 24 : null },
    });
    const draw = (data: CreatorProfilePageData) => render(<CreatorContentTabs initialData={data} profilePath="/creators/creator-name" />);
    const cards = () => Array.from(document.querySelectorAll<HTMLElement>('[data-creator-card]'));

    it('is there for a creator who has made one, or where the address asks for it', async () => {
      const none = draw(pageData(0, [post('post-1')]));
      expect(screen.queryByRole('tab', { name: /projects/i })).not.toBeInTheDocument();
      none.unmount();
      // A page read before the count existed has none.
      const older = draw(pageData(undefined, [post('post-1')]));
      expect(screen.queryByRole('tab', { name: /projects/i })).not.toBeInTheDocument();
      older.unmount();
      window.history.replaceState(null, '', '/creators/creator-name#creator-projects');
      draw(pageData(0, [post('post-1')]));
      expect(screen.getByRole('tab', { name: /projects 0/i })).toHaveAttribute('aria-selected', 'true');
      expect(screen.getByRole('heading', { name: 'No projects yet' })).toBeInTheDocument();
    });

    it('shows the projects alone, each with its count of shots, and is named in the address', () => {
      draw(pageData(1, [post('post-1'), post('project-1', 29), post('post-2')]));
      // Four choices at 375px: the words stay whole, and the counts stay in their names alone.
      expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Posts 8', 'Projects 1', 'Recipes 3', 'Tools 1']);
      expect(within(screen.getByRole('tab', { name: /projects 1/i })).getByText('1')).toHaveClass('max-sm:sr-only');
      fireEvent.click(screen.getByRole('tab', { name: /projects 1/i }));
      expect(cards()).toHaveLength(1);
      expect(within(cards()[0]!).getByText('Project with 29 shots')).toBeInTheDocument();
      expect(cards()[0]).toHaveAttribute('data-creator-project');
      expect(window.location.hash).toBe('#creator-projects');
    });

    // Every project comes with a recipe: beside its badge the count did not fit on a phone's card.
    it('counts the shots in the corner its recipe’s badge and its views leave free', () => {
      const recipe = { ...items[1].asset!, id: 'bundle-9', postId: 'project-1' };
      draw(pageData(1, [{ ...post('project-1', 29, recipe), viewCount: 12 }]));
      expect(screen.getByTestId('project-chip')).toHaveClass('absolute', 'bottom-3', 'right-3');
      expect(cards()[0]!.querySelector('.lucide-lock-keyhole')!.parentElement).toHaveClass('left-2.5', 'top-2.5');
      expect(cards()[0]!.querySelector('[data-media-footer-start]')).not.toBeNull();
    });

    it('looks for the projects its count promises, and asks for no page once they are here', async () => {
      vi.stubGlobal('IntersectionObserver', undefined);
      const fetchMock = vi.fn(async (url: string) => {
        void url;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            profile: initialData.profile,
            items: [post('post-3'), post('project-1', 12)],
            pageInfo: { hasMore: true, limit: 24, offset: 24, nextOffset: 48, nextLimit: 24 },
          }),
        };
      });
      vi.stubGlobal('fetch', fetchMock);
      draw(pageData(1, [post('post-1')], true));
      fireEvent.click(screen.getByRole('tab', { name: /projects 1/i }));
      expect(screen.queryByRole('heading', { name: 'No projects yet' })).not.toBeInTheDocument();
      fireEvent.click(await screen.findByRole('button', { name: 'Load more projects' }));
      await waitFor(() => expect(cards()).toHaveLength(1));
      expect(screen.queryByRole('button', { name: /load more/i })).not.toBeInTheDocument();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      // A reel opened on them has no more to come either.
      fireEvent.click(screen.getAllByRole('button', { name: /post project-1/i })[0]);
      expect(await screen.findByTestId('reel-has-more')).toHaveTextContent('false');
    });
  });

  // Saved state: the save hook looks up the first page alone; every later
  // page and a linked post carry the viewer's `isSaved` from the API.
  // The first page is drawn by the server the same for everyone, so a remix
  // credit on it can name someone this viewer is blocked with (owner,
  // 2026-11-05: never across a block, either way). The page asks about the
  // people its credits name; later pages come from the server without them.
  describe('the remix credits on the first page', () => {
    const credited: ShowcaseFeedItem = {
      ...items[0],
      remixCredit: {
        parent: { postId: 'post-b', title: 'Sunset, again', creator: { id: 'user-maya', username: 'maya' } },
        original: { id: 'user-cora', username: 'cora' },
      },
    };
    const pageWithCredit: CreatorProfilePageData = { ...initialData, items: [credited, items[1]] };
    const answer = (blockedCreatorIds: string[]) => {
      const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
        void init;
        return url === '/api/showcase/viewer-exclusions'
          ? { ok: true, status: 200, json: async () => ({ blockedCreatorIds, hiddenCreatorIds: [], hiddenPostIds: [] }) }
          : { ok: true, status: 200, json: async () => ({ success: true, savedIds: [] }) };
      });
      vi.stubGlobal('fetch', fetchMock);
      return {
        asked: () => fetchMock.mock.calls.filter(([url]) => url === '/api/showcase/viewer-exclusions'),
      };
    };
    const openReel = () => {
      fireEvent.click(screen.getAllByRole('button', { name: /campaign frame/i })[0]);
      return screen.findByRole('dialog', { name: /creator immersive viewer/i });
    };

    it('asks about the people they name and leaves the one blocked out of the reel', async () => {
      authState.session = { access_token: 'viewer-token' };
      authState.user = { id: 'viewer-1' };
      const requests = answer(['user-maya']);
      render(<CreatorContentTabs initialData={pageWithCredit} profilePath="/creators/creator-name" />);

      await waitFor(() => expect(requests.asked()).toHaveLength(1));
      const [, init] = requests.asked()[0];
      expect(init?.headers).toEqual(expect.objectContaining({ Authorization: 'Bearer viewer-token' }));
      expect(JSON.parse(String(init?.body))).toEqual({
        items: [{ postId: 'item-1', creatorId: 'creator-1' }],
        creditCreatorIds: ['user-maya', 'user-cora'],
      });
      const reel = await openReel();
      await waitFor(() => expect(within(reel).getByTestId('reel-credit')).toHaveTextContent(
        JSON.stringify({ parent: null, original: { id: 'user-cora', username: 'cora' } }),
      ));
    });

    it('asks nothing for a signed-out reader, and keeps the credit whole', async () => {
      const requests = answer(['user-maya']);
      render(<CreatorContentTabs initialData={pageWithCredit} profilePath="/creators/creator-name" />);

      const reel = await openReel();
      expect(within(reel).getByTestId('reel-credit')).toHaveTextContent(JSON.stringify(credited.remixCredit));
      expect(requests.asked()).toHaveLength(0);
    });

    it('asks nothing for a page with no remix on it', async () => {
      authState.session = { access_token: 'viewer-token' };
      authState.user = { id: 'viewer-1' };
      const requests = answer([]);
      render(<CreatorContentTabs initialData={initialData} profilePath="/creators/creator-name" />);

      await openReel();
      expect(requests.asked()).toHaveLength(0);
    });
  });

  describe('saved posts past the first page', () => {
    const signIn = () => {
      authState.session = { access_token: 'viewer-token' };
      authState.user = { id: 'viewer-1' };
    };

    it("draws a later page's saved posts as saved, read with the viewer's token", async () => {
      vi.stubGlobal('IntersectionObserver', undefined);
      signIn();
      const fetchMock = vi.fn(async (url: string) => {
        if (url.startsWith('/api/showcase/saved-state')) return { ok: true, status: 200, json: async () => [] };
        return {
          ok: true,
          status: 200,
          json: async () => ({
            profile: initialData.profile,
            items: [
              { ...items[0], id: 'item-3', title: 'Saved Frame', isSaved: true },
              { ...items[0], id: 'item-4', title: 'Unsaved Frame', isSaved: false },
            ],
            pageInfo: { hasMore: false, limit: 24, offset: 24, nextOffset: null, nextLimit: null },
          }),
        };
      });
      vi.stubGlobal('fetch', fetchMock);
      render(
        <CreatorContentTabs
          initialData={{ ...initialData, pageInfo: { hasMore: true, limit: 24, offset: 0, nextOffset: 24, nextLimit: 24 } }}
          profilePath="/creators/creator-name"
        />
      );

      fireEvent.click(await screen.findByRole('button', { name: 'Load more posts' }));
      fireEvent.click((await screen.findAllByRole('button', { name: /saved frame/i }))[0]);

      expect(await screen.findByTestId('reel-saved')).toHaveTextContent('item-3');
      expect(screen.getByTestId('reel-saved')).not.toHaveTextContent('item-4');
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/creators/creator-name?limit=24&offset=24',
        { headers: { Authorization: 'Bearer viewer-token' } },
      );
    });

    it("saves for the signed-in viewer's account, so its alert may name them once they were told", async () => {
      // Told on an earlier page, and on record: the save names its saver, and
      // only the signed-in account's telling counts.
      signIn();
      window.localStorage.setItem('magicbooklet:saver-notice:v2:viewer-1', 'recorded');
      const fetchMock = vi.fn(async (url: string) => {
        if (url === '/api/showcase/save') return { ok: true, status: 200, json: async () => ({ success: true, isSaved: true, saveCount: 1 }) };
        return { ok: true, status: 200, json: async () => (url.startsWith('/api/showcase/saved-state') ? [] : { seen: true }) };
      });
      vi.stubGlobal('fetch', fetchMock);
      render(<CreatorContentTabs initialData={initialData} profilePath="/creators/creator-name" />);

      fireEvent.click((await screen.findAllByRole('button', { name: /campaign frame/i }))[0]);
      fireEvent.click(await screen.findByRole('button', { name: 'Save post' }));

      await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/showcase/save', expect.objectContaining({
        body: expect.stringContaining('"creatorSeesSaver":true'),
      })));
      window.localStorage.clear();
      resetSaverNoticeForTests();
    });

    it('draws a linked post the viewer saved as saved', async () => {
      signIn();
      window.history.replaceState(null, '', '/creators/creator-name?post=item-linked');
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (url.startsWith('/api/showcase/saved-state')) return { ok: true, status: 200, json: async () => [] };
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, item: { ...items[0], id: 'item-linked', isSaved: true } }),
        };
      }));
      render(<CreatorContentTabs initialData={initialData} profilePath="/creators/creator-name" />);

      await waitFor(() => expect(screen.getByTestId('reel-saved')).toHaveTextContent('item-linked'));
    });
  });

  // The server draws Posts. Reading the hash while hydrating drew another tab
  // over the server's markup on a `#creator-unlocks` link.
  it('picks the tab a link names once hydrated, without a mismatch', async () => {
    window.history.replaceState(null, '', '/creators/creator-name');
    const container = document.createElement('div');
    container.innerHTML = renderToString(
      <CreatorContentTabs initialData={initialData} profilePath="/creators/creator-name" />
    );
    document.body.appendChild(container);
    window.history.replaceState(null, '', '/creators/creator-name#creator-unlocks');
    const recoverableErrors: unknown[] = [];
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    let root: ReturnType<typeof hydrateRoot> | null = null;
    await act(async () => {
      root = hydrateRoot(
        container,
        <CreatorContentTabs initialData={initialData} profilePath="/creators/creator-name" />,
        { onRecoverableError: (error) => recoverableErrors.push(error) },
      );
    });

    expect(recoverableErrors).toEqual([]);
    expect(within(container).getByRole('tab', { name: /recipes 3/i })).toHaveAttribute('aria-selected', 'true');
    expect(within(container).getByText('Workflow Breakdown')).toBeInTheDocument();
    expect(within(container).queryByText('Campaign Frame')).not.toBeInTheDocument();

    await act(async () => {
      root?.unmount();
    });
    container.remove();
  });
});

// Sweep of 2026-11-17 (build 988d55079): a full load of /creators/magicbooklet, signed in as its
// creator, drew the tiles' chips "Free recipe" from the first paint until the page's session check
// named them, about half a second later, then "Your recipe".
describe("CreatorContentTabs: the creator's own recipes", () => {
  const AUTH_COOKIE = 'sb-project-ref-auth-token';
  // A free recipe beside the paid one of `items`.
  const freeRecipe: ShowcaseFeedItem = {
    ...items[1],
    id: 'item-3',
    title: 'Free Breakdown',
    asset: { ...items[1].asset!, id: 'bundle-3', postId: 'item-3', accessMode: 'free', priceUsdCents: 0 },
  };
  const pageData: CreatorProfilePageData = { ...initialData, items: [...items, freeRecipe] };
  const tabs = <CreatorContentTabs initialData={pageData} profilePath="/creators/creator-name" />;

  /** A session cookie as @supabase/ssr writes it, naming its account. */
  function holdSessionCookieOf(userId: string) {
    const session = Buffer.from(JSON.stringify({ access_token: 'cookie-token', user: { id: userId } }))
      .toString('base64url');
    document.cookie = `${AUTH_COOKIE}=base64-${session}; Path=/`;
  }

  /** What a browser shows of an element: its text, less whatever a style rule hides. */
  function shownText(element: Element): string {
    if (window.getComputedStyle(element).display === 'none') return '';
    return Array.from(element.childNodes)
      .map((node) => (node instanceof Element ? shownText(node) : node.textContent ?? ''))
      .join('');
  }

  /** The recipe tiles' chips, in the grid's order, as a browser shows them. */
  function chips(root: ParentNode = document) {
    return Array.from(root.querySelectorAll('[data-creator-card][data-creator-recipe]')).map((card) => {
      const chip = card.querySelector('.lucide-lock-keyhole')?.parentElement;
      return chip ? shownText(chip) : null;
    });
  }

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project-ref.supabase.co');
    authState.session = null;
    authState.user = null;
    authState.isLoading = false;
    window.history.replaceState(null, '', '/creators/creator-name');
  });

  afterEach(() => {
    document.cookie = `${AUTH_COOKIE}=; Max-Age=0; Path=/`;
    document.documentElement.removeAttribute('data-auth-user');
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('reads them as theirs while a cookie naming them is checked, and once the check names them', () => {
    holdSessionCookieOf('creator-1');
    authState.isLoading = true;
    const { rerender } = render(tabs);
    expect(chips()).toEqual(['Your recipe', 'Your recipe']);
    expect(document.body.textContent).not.toMatch(/Free recipe|900 credits/);

    authState.session = { access_token: 'live-token' };
    authState.user = { id: 'creator-1' };
    authState.isLoading = false;
    rerender(tabs);
    expect(chips()).toEqual(['Your recipe', 'Your recipe']);
  });

  it('prices them for anyone else while their cookie is checked, and once named', () => {
    holdSessionCookieOf('user-2');
    authState.isLoading = true;
    const { rerender } = render(tabs);
    expect(chips()).toEqual(['900 credits', 'Free recipe']);

    authState.session = { access_token: 'live-token' };
    authState.user = { id: 'user-2' };
    authState.isLoading = false;
    rerender(tabs);
    expect(chips()).toEqual(['900 credits', 'Free recipe']);
    expect(document.body.textContent).not.toContain('Your recipe');
  });

  it("prices them for a visitor, and for a creator whose check ended with no one", () => {
    const { unmount } = render(tabs);
    expect(chips()).toEqual(['900 credits', 'Free recipe']);
    unmount();

    // The cookie names the creator, but the provider's check ended with no session.
    holdSessionCookieOf('creator-1');
    render(tabs);
    expect(chips()).toEqual(['900 credits', 'Free recipe']);
  });

  // The page is drawn ahead of time for every viewer, and no cookie can be read on the server.
  it("draws both in the server's HTML: the root element's mark shows the creator theirs and anyone else the price, before the first paint, and hydrates as drawn", async () => {
    const root = document.documentElement;
    const container = document.createElement('div');
    container.innerHTML = renderToString(tabs);
    document.body.appendChild(container);

    // A visitor, and another account.
    expect(chips(container)).toEqual(['900 credits', 'Free recipe']);
    root.setAttribute('data-auth-user', 'user-2');
    expect(chips(container)).toEqual(['900 credits', 'Free recipe']);
    // The creator.
    root.setAttribute('data-auth-user', 'creator-1');
    expect(chips(container)).toEqual(['Your recipe', 'Your recipe']);

    const recoverableErrors: unknown[] = [];
    const consoleError = vi.spyOn(console, 'error');
    let hydrated: ReturnType<typeof hydrateRoot> | null = null;
    await act(async () => {
      hydrated = hydrateRoot(container, tabs, { onRecoverableError: (error) => recoverableErrors.push(error) });
    });
    expect(recoverableErrors).toEqual([]);
    expect(consoleError).not.toHaveBeenCalled();
    // Once hydrated, the page draws a visitor's chips alone (no cookie here), whatever the mark says.
    root.removeAttribute('data-auth-user');
    expect(chips(container)).toEqual(['900 credits', 'Free recipe']);
    expect(container.querySelector('[data-creator-recipe-owner]')).toBeNull();

    await act(async () => {
      hydrated?.unmount();
    });
    container.remove();
  });

  it('asks nothing of a signed-in reader on the page of a creator with no recipe', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    try {
      authState.session = { access_token: 'reader-token' };
      authState.user = { id: 'reader-on-recipe-free-page' };
      render(
        <CreatorContentTabs
          initialData={{ ...pageData, items: [items[0]], stats: { ...pageData.stats, unlocks: 0 } }}
          profilePath="/creators/creator-name"
        />
      );
      expect(fetchMock.mock.calls.map(([url]) => String(url))).not.toContain('/api/me/unlocked-recipes');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // The first posts are the server's, drawn once for everyone: a buyer's recipe there read its
  // price, or "Free recipe", for as long as the page was open (sweep of 2026-11-17).
  it('reads a recipe the signed-in reader has as theirs once their recipes are read, among the first posts too', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => (
      String(input) === '/api/me/unlocked-recipes'
        ? { ok: true, json: async () => ({ success: true, bundleIds: ['bundle-3'] }) }
        : { ok: false, json: async () => ({}) }
    ));
    vi.stubGlobal('fetch', fetchMock);
    try {
      authState.session = { access_token: 'buyer-token' };
      authState.user = { id: 'buyer-on-creator-page' };
      render(tabs);
      await waitFor(() => expect(chips()).toEqual(['900 credits', 'Unlocked']));
      expect(fetchMock).toHaveBeenCalledWith('/api/me/unlocked-recipes', { headers: { Authorization: 'Bearer buyer-token' } });
      expect(document.body.textContent).not.toContain('Your recipe');
      // The reel opened on it is told the recipe is theirs, and holds it rather than offering it (#863).
      fireEvent.click(screen.getAllByRole('button', { name: /free breakdown/i })[0]);
      expect(await screen.findByTestId('reel-recipe-theirs')).toHaveTextContent('true');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("draws everyone's chips alone in the server's HTML for a creator a style rule cannot name", () => {
    const unnameable = 'creator"] *{display:none} [x="';
    const withCreator = (item: ShowcaseFeedItem): ShowcaseFeedItem => ({ ...item, creator: { ...item.creator, id: unnameable } });
    const html = renderToString(
      <CreatorContentTabs
        initialData={{ ...pageData, profile: { ...pageData.profile, id: unnameable }, items: pageData.items.map(withCreator) }}
        profilePath="/creators/creator-name"
      />
    );

    expect(html).toContain('900 credits');
    expect(html).not.toContain('Your recipe');
    expect(html).not.toContain('<style');
  });
});
