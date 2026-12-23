import type { AnchorHTMLAttributes, ComponentProps, HTMLAttributes, ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ShowcaseReelViewer from '@/app/showcase/ShowcaseReelViewer';
import {
  flushShowcaseFeedEvents,
  resetShowcaseFeedEventQueueForTests,
} from '@/app/showcase/ShowcaseFeedInteraction';
import { flushPostViews, resetPostViewReporterForTests } from '@/app/showcase/post-view-reporter';
import FeedbackViewport from '@/components/FeedbackViewport';
import { dismissToast, pushToast, requestConfirmation, resetFeedbackState } from '@/components/feedback-state';
import { REEL_OPENING_ATTRIBUTE } from '@/lib/reel-opening-restore';
import { holdTilePicture, releaseTilePicture } from '@/app/showcase/tile-pictures';
import type { ShowcaseFeedItem, ShowcaseMediaItem } from '@/lib/showcase';

vi.mock('next/link', () => ({
  default: ({
    href,
    prefetch,
    children,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & {
    href: string;
    prefetch?: boolean;
    children: ReactNode;
  }) => (
    <a
      href={href}
      data-prefetch={prefetch === undefined ? undefined : String(prefetch)}
      {...props}
    >
      {children}
    </a>
  ),
}));

vi.mock('next/script', () => ({
  default: ({ id }: { id?: string }) => <script data-testid={id ?? 'next-script'} />,
}));

const { mockPush, mockUpdateCredits, mockVerifyCheckout, mockGetSession, authState } = vi.hoisted(() => ({
  mockPush: vi.fn(),
  mockUpdateCredits: vi.fn(),
  mockVerifyCheckout: vi.fn(),
  mockGetSession: vi.fn(),
  authState: {
    session: null as { access_token: string } | null,
    credits: null as number | null,
    marketplaceSpendableCredits: null as number | null,
    user: null as { id: string } | null,
    isLoading: false,
    // The sign-in cookie the browser holds, as `useSupabaseAuthCookieHint` and
    // `readSupabaseAuthCookieUserId` read it.
    cookieUserId: null as string | null,
  },
}));

vi.mock('@/components/useSupabaseAuthCookieHint', () => ({
  useSupabaseAuthCookieHint: () => authState.cookieUserId !== null,
  useHasHydratedSupabaseAuthCookieHint: () => true,
}));

vi.mock('@/lib/supabase-auth-cookie', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/supabase-auth-cookie')>()),
  readSupabaseAuthCookieUserId: () => authState.cookieUserId,
}));

vi.mock('@/lib/razorpay-checkout-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/razorpay-checkout-client')>()),
  verifyRazorpayCheckoutUntilSettled: mockVerifyCheckout,
}));

// The browser session a checkout reads its bearer from after the sheet.
vi.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: mockGetSession } },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
    refresh: vi.fn(),
  }),
}));

vi.mock('@/components/AuthProvider', () => ({
  useAuth: () => ({
    session: authState.session,
    credits: authState.credits,
    marketplaceSpendableCredits: authState.marketplaceSpendableCredits,
    user: authState.user,
    isLoading: authState.isLoading,
    updateCredits: mockUpdateCredits,
  }),
}));

vi.mock('framer-motion', () => ({
  AnimatePresence: ({ children }: { children: ReactNode }) => <>{children}</>,
  motion: {
    div: ({ children, ...props }: HTMLAttributes<HTMLDivElement>) => <div {...props}>{children}</div>,
    span: ({ children, ...props }: HTMLAttributes<HTMLSpanElement>) => <span {...props}>{children}</span>,
  },
  useReducedMotion: () => false,
}));

vi.mock('@/components/PublicShareButton', () => ({
  default: ({ label, className }: { label?: string; className?: string }) => (
    <button type="button" className={className}>
      {label ?? 'Share'}
    </button>
  ),
}));

// Stands in for the thread: shows what the reel hands it, posts a comment the
// way the real one reports it (a new count), and has a field to type in.
vi.mock('@/components/PostComments', () => ({
  default: ({
    postId,
    commentCount,
    deliveryId,
    onCommentCountChange,
  }: {
    postId: string;
    commentCount: number;
    deliveryId?: string | null;
    onCommentCountChange?: (commentCount: number) => void;
  }) => (
    <div data-testid="post-comments" data-post-id={postId} data-delivery-id={deliveryId ?? ''}>
      <span>Thread of {commentCount}</span>
      <textarea aria-label="Write a comment" />
      <button type="button" onClick={() => onCommentCountChange?.(commentCount + 1)}>Post a comment</button>
    </div>
  ),
}));

type ReelProps = ComponentProps<typeof ShowcaseReelViewer>;

const ranked = (deliveryId: string, position = 0): ShowcaseFeedItem['recommendation'] => ({
  deliveryId,
  position,
  reason: 'Inspired by your saves',
  algorithmVersion: 'feed-v4',
});

/** The events the reel queued, as the server receives them. */
function sentFeedEvents(fetchMock: { mock: { calls: unknown[][] } }) {
  return fetchMock.mock.calls
    .filter(([input]) => String(input) === '/api/showcase/feed/events')
    .flatMap(([, request]) => {
      const body = JSON.parse(String((request as RequestInit | undefined)?.body)) as {
        events?: Array<Record<string, unknown>>;
      };
      return body.events ?? [];
    });
}

/** The funnel events the page sends (`trackProductEvent`), as a test can hear them. */
function listenForProductEvents() {
  const heard: Array<{ eventName: string; parameters: Record<string, unknown> }> = [];
  const listener = (event: Event) => heard.push((event as CustomEvent).detail);
  window.addEventListener('magicbooklet:product-event', listener);
  return { heard, stop: () => window.removeEventListener('magicbooklet:product-event', listener) };
}

function createShowcaseItem(overrides: Partial<ShowcaseFeedItem> = {}): ShowcaseFeedItem {
  return {
    id: 'post-1',
    mediaUrl: 'https://example.com/image.jpg',
    mediaKind: 'image',
    model: 'nano-banana-2',
    title: 'Campaign Frame',
    prompt: 'A creator-style product shot by a bright window.',
    body: '',
    category: 'image',
    postFormat: 'media',
    saveCount: 4,
    remixCount: 2,
    commentCount: 0,
    createdAt: '2026-03-28T10:00:00.000Z',
    creator: {
      id: 'creator-1',
      username: 'creator-name',
      name: 'Creator Name',
      avatar: null,
    },
    isSaved: false,
    sourceKind: 'magicbooklet',
    sourceTool: null,
    generationId: 'gen-1',
    asset: null,
    canRemix: false,
    ...overrides,
  };
}

function createVideoMedia(overrides: Partial<ShowcaseMediaItem> = {}): ShowcaseMediaItem {
  return {
    id: 'video-1',
    url: 'https://example.com/clip.mp4',
    previewUrl: 'https://example.com/clip-preview.webp',
    mediaKind: 'video',
    contentType: 'video/mp4',
    originalName: 'clip.mp4',
    width: 1280,
    height: 720,
    durationSeconds: 8,
    sortOrder: 0,
    ...overrides,
  };
}

function getMediaLoadingOverlay(container: HTMLElement) {
  return container.querySelector('[data-showcase-media-state="loading"]');
}

function createVideoReel(mediaItems: ShowcaseMediaItem[]) {
  return (
    <ShowcaseReelViewer
      isOpen
      items={[
        createShowcaseItem({
          mediaUrl: mediaItems[0]?.url ?? null,
          mediaKind: 'video',
          category: 'video',
          mediaItems,
        }),
      ]}
      selectedItemId="post-1"
      savedItemIds={new Set()}
      accessToken={null}
      hasMoreItems={false}
      isLoadingMoreItems={false}
      onLoadMoreItems={vi.fn()}
      onClose={vi.fn()}
      onSelectItemId={vi.fn()}
      onMediaIndexChange={vi.fn()}
      onToggleSave={vi.fn()}
      onRemix={vi.fn()}
      buildDetailPath={(id, section) => section ? `/showcase/${id}#${section}` : `/showcase/${id}`}
    />
  );
}

function renderVideoReel(mediaItems: ShowcaseMediaItem[]) {
  return render(createVideoReel(mediaItems));
}

const paidAsset: NonNullable<ShowcaseFeedItem['asset']> = {
  id: 'bundle-1',
  postId: 'post-1',
  title: 'Prompt pack',
  accessMode: 'paid',
  priceUsdCents: 900,
  priceQuote: {
    currency: 'USD',
    amountSubunits: 900,
    formatted: '$9.00',
    note: null,
  },
  previewText: 'Unlock the prompt and notes.',
  allowRemix: false,
  resourceKinds: ['prompt', 'notes'],
  itemCounts: { prompt: 1, note: 1 },
  lockedPreview: {
    resourceKinds: ['prompt', 'notes'],
    attachmentPreviews: [],
    itemCounts: { prompt: 1, note: 1 },
    itemPreviews: [
      {
        type: 'prompt',
        title: 'Prompt',
        role: 'primary',
        sectionId: null,
        remixUse: 'none',
      },
    ],
    hasPrompt: true,
    hasNotes: true,
    hasWorkflow: false,
    hasRemix: false,
    updatedAt: '2026-04-02T10:00:00.000Z',
  },
};

const freeAsset: NonNullable<ShowcaseFeedItem['asset']> = {
  ...paidAsset,
  id: 'bundle-free-1',
  title: 'Free prompt pack',
  accessMode: 'free',
  priceUsdCents: 0,
  priceQuote: {
    currency: 'USD',
    amountSubunits: 0,
    formatted: 'Free',
    note: null,
  },
  previewText: 'Get the reusable prompt and notes free.',
};

function renderPaidReel() {
  return render(
    <ShowcaseReelViewer
      isOpen
      items={[
        createShowcaseItem({
          id: 'post-1',
          title: 'Paid Frame',
          asset: paidAsset,
        }),
      ]}
      selectedItemId="post-1"
      savedItemIds={new Set()}
      accessToken={null}
      hasMoreItems={false}
      isLoadingMoreItems={false}
      onLoadMoreItems={vi.fn()}
      onClose={vi.fn()}
      onSelectItemId={vi.fn()}
      onToggleSave={vi.fn()}
      onRemix={vi.fn()}
      buildDetailPath={(id, section) => section ? `/showcase/${id}#${section}` : `/showcase/${id}`}
    />
  );
}

function renderFreeReel() {
  return render(
    <ShowcaseReelViewer
      isOpen
      items={[
        createShowcaseItem({
          id: 'post-1',
          title: 'Free Frame',
          asset: freeAsset,
        }),
      ]}
      selectedItemId="post-1"
      savedItemIds={new Set()}
      accessToken={null}
      hasMoreItems={false}
      isLoadingMoreItems={false}
      onLoadMoreItems={vi.fn()}
      onClose={vi.fn()}
      onSelectItemId={vi.fn()}
      onToggleSave={vi.fn()}
      onRemix={vi.fn()}
      buildDetailPath={(id, section) => section ? `/showcase/${id}#${section}` : `/showcase/${id}`}
    />
  );
}

function reelProps(overrides: Partial<ReelProps> = {}): ReelProps {
  return {
    isOpen: true,
    items: [createShowcaseItem()],
    selectedItemId: 'post-1',
    savedItemIds: new Set(),
    accessToken: null,
    hasMoreItems: false,
    isLoadingMoreItems: false,
    onLoadMoreItems: vi.fn(),
    onClose: vi.fn(),
    onSelectItemId: vi.fn(),
    onToggleSave: vi.fn(),
    onRemix: vi.fn(),
    buildDetailPath: (id, section) => section ? `/showcase/${id}#${section}` : `/showcase/${id}`,
    ...overrides,
  };
}

/** Answers the recipe's access check (no access unless given), and whatever else is listed. */
function stubRequests(answers: Record<string, (init?: RequestInit) => Response | Promise<Response>> = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const answer = answers[url];
    if (answer) return answer(init);
    if (url.endsWith('/resource-bundle')) {
      return new Response(JSON.stringify({ bundle: { viewerCanAccess: false, viewerIsOwner: false, resources: null } }));
    }
    return new Response(JSON.stringify({ success: true }));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('ShowcaseReelViewer pagination', () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockUpdateCredits.mockClear();
    mockVerifyCheckout.mockReset();
    mockGetSession.mockReset();
    mockGetSession.mockResolvedValue({ data: { session: { access_token: 'token-fresh' } } });
    authState.session = null;
    authState.credits = null;
    authState.marketplaceSpendableCredits = null;
    authState.user = null;
    authState.isLoading = false;
    authState.cookieUserId = null;
    window.sessionStorage.clear();
    vi.unstubAllGlobals();
    resetShowcaseFeedEventQueueForTests();
    resetFeedbackState();
    Object.defineProperty(HTMLElement.prototype, 'scrollTo', {
      configurable: true,
      value: vi.fn(),
    });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(1280);
    vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(720);
  });

  it('keeps reel navigation and action controls at stable fixed sizes', () => {
    render(
      <ShowcaseReelViewer
        isOpen
        items={[createShowcaseItem({
          canRemix: true,
          mediaItems: [
            {
              id: 'image-1',
              url: 'https://example.com/image-1.jpg',
              mediaKind: 'image',
              contentType: 'image/jpeg',
              originalName: 'image-1.jpg',
              width: 1080,
              height: 1350,
              durationSeconds: null,
              sortOrder: 0,
            },
            {
              id: 'image-2',
              url: 'https://example.com/image-2.jpg',
              mediaKind: 'image',
              contentType: 'image/jpeg',
              originalName: 'image-2.jpg',
              width: 1080,
              height: 1350,
              durationSeconds: null,
              sortOrder: 1,
            },
          ],
        })]}
        selectedItemId="post-1"
        savedItemIds={new Set()}
        accessToken={null}
        hasMoreItems={false}
        isLoadingMoreItems={false}
        onLoadMoreItems={vi.fn()}
        onClose={vi.fn()}
        onSelectItemId={vi.fn()}
        onToggleSave={vi.fn()}
        onRemix={vi.fn()}
        buildDetailPath={(id) => `/showcase/${id}`}
      />
    );

    const reelActions = [
      screen.getByRole('button', { name: 'Save Campaign Frame' }),
      screen.getByRole('button', { name: /show comments on campaign frame/i }),
      screen.getByRole('button', { name: 'Share' }),
      screen.getByRole('button', { name: 'Remix' }),
    ];

    for (const action of reelActions) {
      // 56px wide on a phone, so its fullest row of five fits 360px; 64px from `sm`.
      expect(action).toHaveClass('h-14', 'w-14', 'max-w-14', 'sm:w-16', 'sm:max-w-16', 'flex-none', 'lg:h-[70px]', 'lg:w-[70px]');
      expect(action).not.toHaveClass('flex-1');
    }

    const postNavigation = screen.getByRole('group', { name: 'Browse posts' });
    const previousPost = screen.getByRole('button', { name: 'Previous post' });
    const nextPost = screen.getByRole('button', { name: 'Next post' });

    expect(previousPost).toHaveClass('h-12', 'w-12', 'shrink-0');
    expect(nextPost).toHaveClass('h-12', 'w-12', 'shrink-0');
    expect(postNavigation.closest('aside')).not.toBeNull();
    expect(postNavigation).toContainElement(previousPost);
    expect(postNavigation).toContainElement(nextPost);
    expect(postNavigation).not.toContainElement(screen.getByRole('button', { name: 'Previous media' }));
    expect(postNavigation).not.toContainElement(screen.getByRole('button', { name: 'Next media' }));
  });

  it('requests another page when next is pressed at the last loaded reel item', async () => {
    const loadMoreItems = vi.fn(async () => undefined);

    render(
      <ShowcaseReelViewer
        isOpen
        items={[
          createShowcaseItem({ id: 'post-1', title: 'First Frame' }),
          createShowcaseItem({ id: 'post-2', title: 'Last Loaded Frame' }),
        ]}
        selectedItemId="post-2"
        savedItemIds={new Set()}
        accessToken={null}
        hasMoreItems
        isLoadingMoreItems={false}
        onLoadMoreItems={loadMoreItems}
        onClose={vi.fn()}
        onSelectItemId={vi.fn()}
        onToggleSave={vi.fn()}
        onRemix={vi.fn()}
        buildDetailPath={(id, section) => section ? `/showcase/${id}#${section}` : `/showcase/${id}`}
      />
    );

    fireEvent.keyDown(window, { key: 'ArrowDown' });

    await waitFor(() => {
      expect(loadMoreItems).toHaveBeenCalledTimes(1);
    });
  });

  // Inside the reel's `aria-modal` dialog a toast drawn on the page is inert to
  // a screen reader and outside the reel's focus trap, and it sat over the
  // reel's close and ⋯ buttons.
  it("draws the app's toasts inside the reel while it is up, and on the page once it is gone", () => {
    const view = render(
      <>
        <FeedbackViewport />
        <ShowcaseReelViewer {...reelProps()} />
      </>
    );
    act(() => {
      pushToast({ tone: 'info', message: 'Saved to bookmarks.' });
    });
    const toasts = () => document.querySelector('.ui-toast-viewport');

    const reel = screen.getByRole('dialog', { name: /reel viewer/i });
    expect(reel).toContainElement(toasts() as HTMLElement);
    expect(toasts()).toHaveClass('ui-toast-viewport-in-dialog');
    expect(within(reel).getByText('Saved to bookmarks.')).toBeInTheDocument();

    view.rerender(
      <>
        <FeedbackViewport />
      </>
    );

    expect(toasts()).not.toBeNull();
    expect(toasts()).not.toHaveClass('ui-toast-viewport-in-dialog');
    expect(toasts()).toHaveTextContent('Saved to bookmarks.');
  });

  // Review 4 finding #19: a toast the reel holds goes with its close button
  // focused (pressed, or run out), and focus falls to the page's body. The
  // trap acted only from its first or last control, so Tab left the reel.
  it('takes focus back into the reel when it has fallen out, as when a toast it held goes', () => {
    render(
      <>
        <FeedbackViewport />
        <ShowcaseReelViewer {...reelProps()} />
      </>
    );
    let toastId = 0;
    act(() => {
      toastId = pushToast({ tone: 'info', message: 'Saved to bookmarks.' });
    });
    const reel = screen.getByRole('dialog', { name: /reel viewer/i });
    within(reel).getByRole('button', { name: 'Dismiss notification' }).focus();
    act(() => dismissToast(toastId, 'closed'));
    expect(document.activeElement).toBe(document.body);

    fireEvent.keyDown(window, { key: 'Tab' });
    expect(reel).toContainElement(document.activeElement as HTMLElement);
    // The first of its controls; Shift+Tab from outside lands on the last.
    expect(document.activeElement).toBe(within(reel).getAllByRole('button')[0]);

    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });
    const buttons = within(reel).getAllByRole('button');
    expect(reel).toContainElement(document.activeElement as HTMLElement);
    expect(document.activeElement).not.toBe(buttons[0]);
  });

  // The profile mounts the reel closed, for `?post=`, and keeps it mounted
  // once closed: the toasts follow its dialog, not its mount.
  it("draws the toasts in the reel's dialog when a reel mounted closed opens, and on the page again when it closes", () => {
    const view = render(
      <>
        <FeedbackViewport />
        <ShowcaseReelViewer {...reelProps()} isOpen={false} />
      </>
    );
    act(() => {
      pushToast({ tone: 'info', message: 'Saved to bookmarks.' });
    });
    const toasts = () => document.querySelector('.ui-toast-viewport');
    expect(toasts()).not.toHaveClass('ui-toast-viewport-in-dialog');

    view.rerender(
      <>
        <FeedbackViewport />
        <ShowcaseReelViewer {...reelProps()} isOpen />
      </>
    );
    const reel = screen.getByRole('dialog', { name: /reel viewer/i });
    expect(reel).toContainElement(toasts() as HTMLElement);
    expect(within(reel).getByText('Saved to bookmarks.')).toBeInTheDocument();

    view.rerender(
      <>
        <FeedbackViewport />
        <ShowcaseReelViewer {...reelProps()} isOpen={false} />
      </>
    );
    expect(screen.queryByRole('dialog', { name: /reel viewer/i })).toBeNull();
    expect(toasts()).not.toBeNull();
    expect(document.body).toContainElement(toasts() as HTMLElement);
    expect(toasts()).not.toHaveClass('ui-toast-viewport-in-dialog');
    expect(toasts()).toHaveTextContent('Saved to bookmarks.');
  });

  // "Report content?" is asked from the reel's own menu and drawn above the
  // reel. Its Escape answered "no" and went on to close the reel under it, and
  // the arrows changed the post the question was about. The dialog hears a key
  // first (it listens on the document, the reel on the window), so by the time
  // its Escape reaches the reel the question is already closed.
  it('leaves the keyboard to a confirmation that is open above it', async () => {
    const onClose = vi.fn();
    const onSelectItemId = vi.fn();
    render(
      <>
        <FeedbackViewport />
        <ShowcaseReelViewer
          isOpen
          items={[
            createShowcaseItem({ id: 'post-1', title: 'First Frame' }),
            createShowcaseItem({ id: 'post-2', title: 'Second Frame' }),
          ]}
          selectedItemId="post-1"
          savedItemIds={new Set()}
          accessToken={null}
          hasMoreItems={false}
          isLoadingMoreItems={false}
          onLoadMoreItems={vi.fn()}
          onClose={onClose}
          onSelectItemId={onSelectItemId}
          onToggleSave={vi.fn()}
          onRemix={vi.fn()}
          buildDetailPath={(id, section) => section ? `/showcase/${id}#${section}` : `/showcase/${id}`}
        />
      </>
    );
    let answer: Promise<boolean> = Promise.resolve(true);
    act(() => {
      answer = requestConfirmation({ title: 'Report content?', message: 'A safety review.', confirmLabel: 'Report content' });
    });
    const question = await screen.findByRole('alertdialog');

    // Keys go to where the focus is, and from there up to the document and the window.
    fireEvent.keyDown(question, { key: 'ArrowDown' });
    expect(onSelectItemId).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();

    fireEvent.keyDown(question, { key: 'Escape' });
    await expect(answer).resolves.toBe(false);
    expect(onClose).not.toHaveBeenCalled();

    // With the question answered the reel has its keys back.
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    expect(onSelectItemId).toHaveBeenCalledWith('post-2');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // The details scroll under a resting pointer, so a wheel often starts over
  // one of their icons: an <svg>, which is not an HTMLElement. Read as a wheel
  // outside the details, it turned the reel to the next post mid-read.
  it('scrolls the details, and stays on the post, when the wheel starts over an icon there', () => {
    const onSelectItemId = vi.fn();
    render(
      <ShowcaseReelViewer
        {...reelProps({
          items: [
            createShowcaseItem({ id: 'post-1', title: 'First Frame' }),
            createShowcaseItem({ id: 'post-2', title: 'Second Frame' }),
          ],
          onSelectItemId,
        })}
      />
    );
    const icon = document.querySelector('[data-reel-scroll-region="details"] svg');
    expect(icon).not.toBeNull();

    fireEvent.wheel(icon!, { deltaY: 120 });
    expect(onSelectItemId).not.toHaveBeenCalled();

    // The same wheel outside the details turns the reel.
    fireEvent.wheel(screen.getByRole('dialog', { name: /reel viewer/i }), { deltaY: 120 });
    expect(onSelectItemId).toHaveBeenCalledWith('post-2');
  });

  // Up and Down step through the open menu's rows. They used to turn the reel
  // to another post as well, under the menu.
  it('does not change post while the arrows step through its open menu', () => {
    const onSelectItemId = vi.fn();
    render(
      <ShowcaseReelViewer
        isOpen
        items={[
          createShowcaseItem({ id: 'post-1', title: 'First Frame' }),
          createShowcaseItem({ id: 'post-2', title: 'Second Frame' }),
        ]}
        selectedItemId="post-1"
        savedItemIds={new Set()}
        accessToken={null}
        hasMoreItems={false}
        isLoadingMoreItems={false}
        onLoadMoreItems={vi.fn()}
        onClose={vi.fn()}
        onSelectItemId={onSelectItemId}
        onToggleSave={vi.fn()}
        onRemix={vi.fn()}
        onFeedback={vi.fn()}
        onReportContent={vi.fn()}
        buildDetailPath={(id, section) => section ? `/showcase/${id}#${section}` : `/showcase/${id}`}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /more actions for first frame/i }));
    const rows = screen.getAllByRole('menuitem');
    rows[0].focus();
    fireEvent.keyDown(rows[0], { key: 'ArrowDown' });

    expect(document.activeElement).toBe(rows[1]);
    expect(onSelectItemId).not.toHaveBeenCalled();
  });

  // A load on a post's reel address covers the page with the reel's stage until the reel
  // draws (src/lib/reel-opening-restore.ts): its dialog attaching takes the mark away, in the
  // commit that draws it.
  it("takes the stage's mark off the root element as its dialog attaches", () => {
    document.documentElement.setAttribute(REEL_OPENING_ATTRIBUTE, '');
    try {
      render(<ShowcaseReelViewer {...reelProps()} />);

      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(document.documentElement.hasAttribute(REEL_OPENING_ATTRIBUTE)).toBe(false);
    } finally {
      document.documentElement.removeAttribute(REEL_OPENING_ATTRIBUTE);
    }
  });

  // A creator's page and the viewer's saved posts are not feeds. Their reel is
  // given the safety rows alone, and had no ⋯ at all: the menu was drawn only
  // for a reel that was also given the feed rows.
  describe('away from a feed', () => {
    const renderReelWithoutFeedRows = (handlers: {
      onReportContent?: (item: ShowcaseFeedItem) => void;
      onReportUser?: (item: ShowcaseFeedItem) => void;
      onBlockUser?: (item: ShowcaseFeedItem) => void;
      originLabel?: string;
    }) => render(
      <ShowcaseReelViewer
        isOpen
        items={[createShowcaseItem()]}
        selectedItemId="post-1"
        savedItemIds={new Set()}
        accessToken={null}
        hasMoreItems={false}
        isLoadingMoreItems={false}
        onLoadMoreItems={vi.fn()}
        onClose={vi.fn()}
        onSelectItemId={vi.fn()}
        onToggleSave={vi.fn()}
        onRemix={vi.fn()}
        {...handlers}
        buildDetailPath={(id, section) => section ? `/showcase/${id}#${section}` : `/showcase/${id}`}
      />
    );

    it('offers the safety rows alone, each about the post that is open', () => {
      const onReportContent = vi.fn();
      const onReportUser = vi.fn();
      const onBlockUser = vi.fn();
      renderReelWithoutFeedRows({ onReportContent, onReportUser, onBlockUser });

      const trigger = screen.getByRole('button', { name: /more actions for campaign frame/i });
      fireEvent.click(trigger);
      const rows = screen.getAllByRole('menuitem').map((row) => row.querySelector('.font-semibold')?.textContent);
      expect(rows).toEqual(['Report content', 'Report user', 'Block user']);
      expect(screen.queryByRole('separator')).not.toBeInTheDocument();

      fireEvent.click(screen.getByRole('menuitem', { name: /report content/i }));
      expect(onReportContent).toHaveBeenCalledWith(expect.objectContaining({ id: 'post-1' }));
      fireEvent.click(trigger);
      fireEvent.click(screen.getByRole('menuitem', { name: /report user/i }));
      expect(onReportUser).toHaveBeenCalledWith(expect.objectContaining({ id: 'post-1' }));
      fireEvent.click(trigger);
      fireEvent.click(screen.getByRole('menuitem', { name: /block user/i }));
      expect(onBlockUser).toHaveBeenCalledWith(expect.objectContaining({ id: 'post-1' }));
    });

    it("has no ⋯ on the viewer's own post: no row applies to it", () => {
      authState.user = { id: 'creator-1' };
      renderReelWithoutFeedRows({ onReportContent: vi.fn(), onReportUser: vi.fn(), onBlockUser: vi.fn() });

      expect(screen.queryByRole('button', { name: /more actions for/i })).not.toBeInTheDocument();
    });

    it('has no ⋯ when it is given nothing to offer', () => {
      renderReelWithoutFeedRows({});

      expect(screen.queryByRole('button', { name: /more actions for/i })).not.toBeInTheDocument();
    });

    // The button that closes the reel says where it goes back to. It said
    // "Explore" on a creator's page and on the profile, which it does not go to.
    it('names the page it was opened from on the button that closes it', () => {
      const { unmount } = renderReelWithoutFeedRows({ originLabel: 'Creator' });

      expect(screen.getByRole('dialog', { name: 'Creator reel viewer' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Creator' })).toBeInTheDocument();
      expect(screen.getByText('Creator reel')).toBeInTheDocument();
      expect(screen.queryByText(/explore/i)).not.toBeInTheDocument();
      unmount();

      // Explore's own reel is unchanged.
      renderReelWithoutFeedRows({});
      expect(screen.getByRole('dialog', { name: 'Explore reel viewer' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Explore' })).toBeInTheDocument();
      expect(screen.getByText('Explore reel')).toBeInTheDocument();
    });
  });

  // jsdom has no layers, so this reads the two class lists. The ⋯ menu hangs
  // from the reel's bar over the body below it. With both at one level the
  // body, which comes later in the page, was drawn over the menu: measured in
  // a browser on 2026-10-10, no row of it could be seen or pressed.
  it('keeps its bar a level above its body, so the menu that hangs from the bar is not drawn under the details', () => {
    const { container } = render(
      <ShowcaseReelViewer
        isOpen
        items={[createShowcaseItem()]}
        selectedItemId="post-1"
        savedItemIds={new Set()}
        accessToken={null}
        hasMoreItems={false}
        isLoadingMoreItems={false}
        onLoadMoreItems={vi.fn()}
        onClose={vi.fn()}
        onSelectItemId={vi.fn()}
        onToggleSave={vi.fn()}
        onRemix={vi.fn()}
        onFeedback={vi.fn()}
        buildDetailPath={(id, section) => section ? `/showcase/${id}#${section}` : `/showcase/${id}`}
      />
    );
    const level = (element: Element | null | undefined) => Number(element?.className.match(/(?:^|\s)z-(\d+)(?:\s|$)/)?.[1]);
    const bar = container.querySelector('header');
    const body = bar?.nextElementSibling;

    expect(bar?.querySelector('[aria-haspopup="menu"]')).not.toBeNull();
    expect(level(body)).toBeGreaterThan(0);
    expect(level(bar)).toBeGreaterThan(level(body));
  });

  it('records reel open, qualified impression, and dwell events with delivery context', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ success: true }))
    );
    vi.stubGlobal('fetch', fetchMock);
    const rankedItem = createShowcaseItem({
      recommendation: {
        deliveryId: 'delivery-1',
        position: 4,
        reason: 'Inspired by your saves',
        algorithmVersion: 'feed-v1',
      },
    });

    try {
      const { unmount } = render(
        <ShowcaseReelViewer
          isOpen
          items={[rankedItem]}
          selectedItemId="post-1"
          savedItemIds={new Set()}
          accessToken="token-1"
          feedSessionId="session-1"
          hasMoreItems={false}
          isLoadingMoreItems={false}
          onLoadMoreItems={vi.fn()}
          onClose={vi.fn()}
          onSelectItemId={vi.fn()}
          onToggleSave={vi.fn()}
          onRemix={vi.fn()}
          buildDetailPath={(id) => `/showcase/${id}`}
        />
      );

      await act(async () => {
        vi.advanceTimersByTime(0);
        await Promise.resolve();
      });
      await act(async () => {
        vi.advanceTimersByTime(1250);
        await Promise.resolve();
      });
      unmount();

      // Drain the event queue (a batch goes 15 s after its first event). dwell
      // and quick_skip are emitted as the reel closes, so this has to come
      // after unmount or they are never queued.
      await act(async () => {
        vi.advanceTimersByTime(15_000);
        await Promise.resolve();
      });

      // Feed events are queued and flushed together, so one request carries
      // several events rather than one request carrying one.
      const eventBodies = fetchMock.mock.calls
        .filter(([input]) => String(input) === '/api/showcase/feed/events')
        .flatMap(([, request]) => {
          const body = JSON.parse(String(request?.body)) as { events?: Array<Record<string, unknown>> };
          return body.events ?? [];
        });
      expect(eventBodies.map((body) => body.eventType)).toEqual(['open', 'impression', 'dwell']);
      expect(eventBodies).toEqual(expect.arrayContaining([
        expect.objectContaining({
          feedSessionId: 'session-1',
          deliveryId: 'delivery-1',
          position: 4,
          sourceSurface: 'showcase-reel',
        }),
        expect.objectContaining({
          eventType: 'dwell',
          durationMs: 1250,
        }),
      ]));
    } finally {
      vi.useRealTimers();
    }
  });

  it('records a quick skip instead of dwell when a reel closes before qualification', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ success: true }))
    );
    vi.stubGlobal('fetch', fetchMock);
    const rankedItem = createShowcaseItem({
      recommendation: {
        deliveryId: 'delivery-1',
        position: 4,
        reason: 'Inspired by your saves',
        algorithmVersion: 'feed-v1',
      },
    });

    try {
      const { unmount } = render(
        <ShowcaseReelViewer
          isOpen
          items={[rankedItem]}
          selectedItemId="post-1"
          savedItemIds={new Set()}
          accessToken={null}
          feedSessionId="session-1"
          hasMoreItems={false}
          isLoadingMoreItems={false}
          onLoadMoreItems={vi.fn()}
          onClose={vi.fn()}
          onSelectItemId={vi.fn()}
          onToggleSave={vi.fn()}
          onRemix={vi.fn()}
          buildDetailPath={(id) => `/showcase/${id}`}
        />
      );

      await act(async () => {
        vi.advanceTimersByTime(0);
        await Promise.resolve();
        vi.advanceTimersByTime(400);
      });
      unmount();

      // Drain the event queue (a batch goes 15 s after its first event). dwell
      // and quick_skip are emitted as the reel closes, so this has to come
      // after unmount or they are never queued.
      await act(async () => {
        vi.advanceTimersByTime(15_000);
        await Promise.resolve();
      });

      // Feed events are queued and flushed together, so one request carries
      // several events rather than one request carrying one.
      const eventBodies = fetchMock.mock.calls
        .filter(([input]) => String(input) === '/api/showcase/feed/events')
        .flatMap(([, request]) => {
          const body = JSON.parse(String(request?.body)) as { events?: Array<Record<string, unknown>> };
          return body.events ?? [];
        });
      expect(eventBodies.map((body) => body.eventType)).toEqual(['open', 'quick_skip']);
      expect(eventBodies).toContainEqual(expect.objectContaining({
        eventType: 'quick_skip',
        durationMs: 400,
        sourceSurface: 'showcase-reel',
      }));
    } finally {
      vi.useRealTimers();
    }
  });

  it('moves horizontally through media without changing the selected post', () => {
    const selectItem = vi.fn();
    const changeMedia = vi.fn();

    render(
      <ShowcaseReelViewer
        isOpen
        items={[
          createShowcaseItem({
            mediaItems: [
              {
                id: 'media-1',
                url: 'https://example.com/cover.jpg',
                mediaKind: 'image',
                contentType: 'image/jpeg',
                originalName: 'cover.jpg',
                width: 800,
                height: 1000,
                durationSeconds: null,
                sortOrder: 0,
              },
              {
                id: 'media-2',
                url: 'https://example.com/second.jpg',
                mediaKind: 'image',
                contentType: 'image/jpeg',
                originalName: 'second.jpg',
                width: 1200,
                height: 800,
                durationSeconds: null,
                sortOrder: 1,
              },
            ],
          }),
        ]}
        selectedItemId="post-1"
        savedItemIds={new Set()}
        accessToken={null}
        hasMoreItems={false}
        isLoadingMoreItems={false}
        onLoadMoreItems={vi.fn()}
        onClose={vi.fn()}
        onSelectItemId={selectItem}
        onMediaIndexChange={changeMedia}
        onToggleSave={vi.fn()}
        onRemix={vi.fn()}
        buildDetailPath={(id, section) => section ? `/showcase/${id}#${section}` : `/showcase/${id}`}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Next media' }));

    expect(changeMedia).toHaveBeenCalledWith(1);
    expect(selectItem).not.toHaveBeenCalled();
    expect(screen.getByRole('img', { name: 'Campaign Frame' })).toHaveAttribute('src', 'https://example.com/second.jpg');
  });

  it('syncs the visible slide when browser history changes the media index', async () => {
    const item = createShowcaseItem({
      mediaItems: [
        {
          id: 'media-1',
          url: 'https://example.com/cover.jpg',
          mediaKind: 'image',
          contentType: 'image/jpeg',
          originalName: 'cover.jpg',
          width: 800,
          height: 1000,
          durationSeconds: null,
          sortOrder: 0,
        },
        {
          id: 'media-2',
          url: 'https://example.com/history-slide.jpg',
          mediaKind: 'image',
          contentType: 'image/jpeg',
          originalName: 'history-slide.jpg',
          width: 1200,
          height: 800,
          durationSeconds: null,
          sortOrder: 1,
        },
      ],
    });
    const commonProps = {
      isOpen: true,
      items: [item],
      selectedItemId: 'post-1',
      savedItemIds: new Set<string>(),
      accessToken: null,
      hasMoreItems: false,
      isLoadingMoreItems: false,
      onLoadMoreItems: vi.fn(),
      onClose: vi.fn(),
      onSelectItemId: vi.fn(),
      onToggleSave: vi.fn(),
      onRemix: vi.fn(),
      buildDetailPath: (id: string, section?: string) => section ? `/showcase/${id}#${section}` : `/showcase/${id}`,
    };

    const { rerender } = render(
      <ShowcaseReelViewer
        {...commonProps}
        initialMediaIndex={0}
      />
    );
    expect(screen.getByRole('img', { name: 'Campaign Frame' })).toHaveAttribute('src', 'https://example.com/cover.jpg');

    rerender(
      <ShowcaseReelViewer
        {...commonProps}
        initialMediaIndex={1}
      />
    );

    await waitFor(() => {
      expect(screen.getByRole('img', { name: 'Campaign Frame' })).toHaveAttribute('src', 'https://example.com/history-slide.jpg');
    });
  });

  it('removes the reel loading overlay when video playback proves the media is ready', async () => {
    const { container } = renderVideoReel([createVideoMedia()]);

    expect(getMediaLoadingOverlay(container)).not.toBeNull();
    fireEvent.playing(container.querySelector('video')!);

    await waitFor(() => {
      expect(getMediaLoadingOverlay(container)).toBeNull();
    });
  });

  it('clears the blocking overlay on error and restores it while retrying the video', async () => {
    const { container } = renderVideoReel([createVideoMedia()]);
    const video = container.querySelector('video');

    expect(getMediaLoadingOverlay(container)).not.toBeNull();
    fireEvent.error(video!);

    await waitFor(() => {
      expect(getMediaLoadingOverlay(container)).toBeNull();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Retry video' }));

    await waitFor(() => {
      expect(getMediaLoadingOverlay(container)).not.toBeNull();
    });
    fireEvent.canPlay(container.querySelector('video')!);
    await waitFor(() => {
      expect(getMediaLoadingOverlay(container)).toBeNull();
    });
  });

  it('keeps reel loading state aligned with sorted media ids across slide changes', async () => {
    const { container } = renderVideoReel([
      createVideoMedia({
        id: 'video-2',
        url: 'https://example.com/second.mp4',
        sortOrder: 1,
      }),
      createVideoMedia({
        id: 'video-1',
        url: 'https://example.com/first.mp4',
        sortOrder: 0,
      }),
    ]);

    expect(container.querySelector('video')).toHaveAttribute('src', 'https://example.com/first.mp4');
    expect(getMediaLoadingOverlay(container)).not.toBeNull();
    fireEvent.loadedData(container.querySelector('video')!);
    await waitFor(() => {
      expect(getMediaLoadingOverlay(container)).toBeNull();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Next media' }));
    expect(container.querySelector('video')).toHaveAttribute('src', 'https://example.com/second.mp4');
    expect(getMediaLoadingOverlay(container)).not.toBeNull();
    fireEvent.playing(container.querySelector('video')!);

    await waitFor(() => {
      expect(getMediaLoadingOverlay(container)).toBeNull();
    });
  });

  it('restores reel loading when the same media id receives a refreshed source URL', async () => {
    const initialItem = createVideoMedia({ url: 'https://example.com/initial.mp4' });
    const refreshedItem = createVideoMedia({ url: 'https://example.com/refreshed.mp4' });
    const { container, rerender } = renderVideoReel([initialItem]);

    fireEvent.canPlay(container.querySelector('video')!);
    await waitFor(() => {
      expect(getMediaLoadingOverlay(container)).toBeNull();
    });

    rerender(createVideoReel([refreshedItem]));

    expect(container.querySelector('video')).toHaveAttribute('src', refreshedItem.url);
    expect(getMediaLoadingOverlay(container)).not.toBeNull();
    fireEvent.playing(container.querySelector('video')!);
    await waitFor(() => {
      expect(getMediaLoadingOverlay(container)).toBeNull();
    });
  });

  describe("a grid tile's picture in place of the reel's own copy", () => {
    const held: Array<[string, HTMLImageElement]> = [];

    /** A grid tile drawing `mediaItemId`'s picture, loaded (`tile-pictures.ts`). */
    function holdLoadedTilePicture(mediaItemId: string) {
      const image = document.createElement('img');
      Object.defineProperty(image, 'complete', { value: true });
      Object.defineProperty(image, 'naturalWidth', { value: 720 });
      Object.defineProperty(image, 'naturalHeight', { value: 900 });
      holdTilePicture(mediaItemId, image);
      held.push([mediaItemId, image]);
    }

    function pictureItem(postId: string, mediaItemId: string) {
      return createShowcaseItem({
        id: postId,
        title: `Frame ${postId}`,
        mediaUrl: `https://example.com/${mediaItemId}.jpg`,
        mediaItems: [{
          id: mediaItemId,
          url: `https://example.com/${mediaItemId}.jpg`,
          previewUrl: null,
          mediaKind: 'image',
          contentType: 'image/jpeg',
          originalName: `${mediaItemId}.jpg`,
          width: 1080,
          height: 1350,
          durationSeconds: null,
          sortOrder: 0,
        }],
      });
    }

    const standIn = (container: HTMLElement) => container.querySelector('canvas[data-tile-picture-stand-in]');

    beforeEach(() => {
      // jsdom draws no canvas: the copy is taken as drawn.
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
    });

    afterEach(() => {
      held.splice(0).forEach(([mediaItemId, image]) => releaseTilePicture(mediaItemId, image));
      vi.restoreAllMocks();
    });

    it("draws a held tile's picture while the reel's copy loads, with no black cover, and only for the post on screen", async () => {
      holdLoadedTilePicture('picture-1');
      const props = reelProps({ items: [pictureItem('post-1', 'picture-1'), pictureItem('post-2', 'picture-2'), pictureItem('post-3', 'picture-3')] });
      const { container, rerender } = render(<ShowcaseReelViewer {...props} />);

      expect(standIn(container)).toHaveAttribute('data-drawn', 'true');
      expect(getMediaLoadingOverlay(container)).toBeNull();

      // On to the next post, which no tile holds a picture of: the reel covers its loading as before.
      fireEvent.keyDown(window, { key: 'ArrowDown' });
      expect(props.onSelectItemId).toHaveBeenCalledWith('post-2');
      rerender(<ShowcaseReelViewer {...props} selectedItemId="post-2" />);
      expect(standIn(container)).toBeNull();
      expect(getMediaLoadingOverlay(container)).not.toBeNull();

      // And to one whose tile is drawn: its own picture, until the reel's copy has loaded.
      holdLoadedTilePicture('picture-3');
      rerender(<ShowcaseReelViewer {...props} selectedItemId="post-3" />);
      expect(standIn(container)).toHaveAttribute('data-drawn', 'true');
      expect(getMediaLoadingOverlay(container)).toBeNull();
      fireEvent.load(screen.getByRole('img', { name: 'Frame post-3' }));
      await waitFor(() => {
        expect(standIn(container)).toBeNull();
      });
      expect(getMediaLoadingOverlay(container)).toBeNull();
    });

    it("gives way to a failed load's message, and stands in again while Retry asks again", async () => {
      holdLoadedTilePicture('picture-1');
      const { container } = render(<ShowcaseReelViewer {...reelProps({ items: [pictureItem('post-1', 'picture-1')] })} />);
      expect(standIn(container)).not.toBeNull();

      fireEvent.error(screen.getByRole('img', { name: 'Frame post-1' }));
      const retry = await screen.findByRole('button', { name: 'Retry image' });
      expect(standIn(container)).toBeNull();

      fireEvent.click(retry);
      await waitFor(() => {
        expect(standIn(container)).toHaveAttribute('data-drawn', 'true');
      });
      expect(getMediaLoadingOverlay(container)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Retry image' })).toBeNull();

      fireEvent.load(screen.getByRole('img', { name: 'Frame post-1' }));
      await waitFor(() => {
        expect(standIn(container)).toBeNull();
      });
    });

    it('draws no tile picture for a clip, which keeps its loading cover', () => {
      holdLoadedTilePicture('video-1');
      const { container } = renderVideoReel([createVideoMedia()]);

      expect(standIn(container)).toBeNull();
      expect(getMediaLoadingOverlay(container)).not.toBeNull();
    });
  });

  it('opens a compact cash or token choice inside the reel viewer', () => {
    authState.session = { access_token: 'token-1' };
    authState.credits = 1200;

    renderPaidReel();

    const unlockButtons = screen.getAllByRole('button', { name: /unlock for \$9\.00/i });
    fireEvent.click(unlockButtons[0]);

    expect(screen.getByRole('button', { name: /^pay [$₹]/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /use [\d,]+ credits/i })).toBeInTheDocument();
    expect(screen.queryByText(/buyer trust/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/included after unlock/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/digital recipes are final sale/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /unlock for \$9\.00/i })).not.toBeInTheDocument();
  });

  it('gets a free recipe in one click without opening checkout', async () => {
    authState.session = { access_token: 'token-1' };
    let hasAddedRecipe = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = input.toString();

      if (url.endsWith('/unlock-free')) {
        hasAddedRecipe = true;
        return new Response(JSON.stringify({ success: true }));
      }

      if (url.endsWith('/resource-bundle')) {
        return new Response(JSON.stringify({
          bundle: {
            viewerCanAccess: hasAddedRecipe,
            viewerIsOwner: false,
            resources: hasAddedRecipe ? {
              promptText: 'free revealed prompt',
              notesMarkdown: null,
              workflowShareUrl: null,
              attachments: [],
              allowRemix: false,
            } : null,
          },
        }));
      }

      return new Response(JSON.stringify({ error: 'Unexpected request' }), { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderFreeReel();
    fireEvent.click(screen.getAllByRole('button', { name: /get free recipe/i })[0]);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/posts/post-1/resource-bundle/unlock-free', expect.objectContaining({
        method: 'POST',
      }));
    });
    expect(screen.queryByRole('button', { name: /^pay [$₹]/i })).not.toBeInTheDocument();
    // The post page's panel opens in place, saying so and where it is kept (B-F9).
    expect(await screen.findByText('Recipe unlocked')).toBeInTheDocument();
    expect(screen.getByText('free revealed prompt')).toBeInTheDocument();
  });

  // A recipe the reader has unlocked opens in the reel as the post page draws
  // it: its prompt (once), its notes and its references, each where the
  // creator put it.
  it("shows an unlocked recipe's prompt, notes and references", async () => {
    authState.session = { access_token: 'token-1' };
    const item = (fields: Record<string, unknown>) => ({
      role: 'supporting',
      sectionId: null,
      description: null,
      textContent: null,
      externalUrl: null,
      storagePath: null,
      contentType: null,
      sizeBytes: null,
      workflowSnapshot: null,
      isPrimary: false,
      remixUse: 'none',
      ...fields,
    });
    stubRequests({
      '/api/posts/post-1/resource-bundle': () => new Response(JSON.stringify({
        bundle: {
          viewerCanAccess: true,
          viewerIsOwner: false,
          resources: {
            promptText: null,
            notesMarkdown: null,
            workflowShareUrl: null,
            attachments: [],
            allowRemix: false,
            items: [
              item({ id: 'prompt-1', type: 'prompt', title: 'Prompt', textContent: 'unlocked recipe prompt', sortOrder: 0 }),
              item({ id: 'note-1', type: 'note', title: 'Notes', textContent: 'unlocked recipe notes', sortOrder: 1 }),
              item({
                id: 'reference-1',
                type: 'reference_image',
                role: 'style_reference',
                title: '@alisa',
                storagePath: 'generated_images/user-1/reference.png',
                contentType: 'image/png',
                sortOrder: 2,
                remixUse: 'reference_only',
              }),
            ],
          },
        },
      })),
      '/api/posts/post-1/resource-bundle/file-url': () => new Response(JSON.stringify({
        files: [{
          storagePath: 'generated_images/user-1/reference.png',
          url: 'https://signed.example.com/reference.png',
        }],
      })),
    });

    renderPaidReel();

    expect(await screen.findByText('unlocked recipe prompt')).toBeInTheDocument();
    expect(screen.getAllByText('unlocked recipe prompt')).toHaveLength(1);
    expect(screen.getByText('unlocked recipe notes')).toBeInTheDocument();
    expect(screen.getByText('@alisa')).toBeInTheDocument();
    await waitFor(() => {
      expect(document.querySelector('img[src="https://signed.example.com/reference.png"]')).not.toBeNull();
    });
    // In the order both clients read: the prompt, the picture it uses, then the notes;
    // the picture as a gallery tile that opens full screen and downloads.
    const recipe = document.getElementById('recipe') as HTMLElement;
    expect(within(recipe).getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toEqual(['Prompt', 'References', 'Notes']);
    expect(screen.getByRole('button', { name: 'View @alisa' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download @alisa' })).toBeInTheDocument();
  });

  // As the post page's panel does: the previews one render draws leave as one
  // request, and Open shows the file instead of saving it.
  it("signs the unlocked recipe's previews in one request and opens a file inline", async () => {
    authState.session = { access_token: 'token-1' };
    const reference = (storagePath: string, contentType: string) => ({
      type: 'source_file',
      role: 'style_reference',
      sectionId: null,
      title: storagePath.split('/').pop(),
      description: null,
      textContent: null,
      externalUrl: null,
      storagePath,
      contentType,
      sizeBytes: null,
      workflowSnapshot: null,
      sortOrder: 1,
      isPrimary: false,
      remixUse: 'reference_only',
    });
    const fetchMock = stubRequests({
      '/api/posts/post-1/resource-bundle': () => new Response(JSON.stringify({
        bundle: {
          viewerCanAccess: true,
          viewerIsOwner: false,
          resources: {
            promptText: 'unlocked recipe prompt',
            notesMarkdown: null,
            workflowShareUrl: null,
            attachments: [{ kind: 'file', label: 'Guide', storagePath: 'user-1/resources/guide.pdf', contentType: 'application/pdf' }],
            allowRemix: false,
            items: [
              reference('generated_images/user-1/frame.png', 'image/png'),
              reference('generated_videos/user-1/motion.mp4', 'video/mp4'),
              reference('user-1/resources/guide.pdf', 'application/pdf'),
            ],
          },
        },
      })),
      '/api/posts/post-1/resource-bundle/file-url': (init) => {
        const body = JSON.parse(String(init?.body)) as { storagePaths?: string[]; storagePath?: string };
        if (body.storagePath) {
          return new Response(JSON.stringify({ signedUrl: `https://signed.example.com/${body.storagePath}` }));
        }
        return new Response(JSON.stringify({
          files: (body.storagePaths ?? []).map((storagePath) => ({ storagePath, url: `https://signed.example.com/${storagePath}` })),
        }));
      },
    });
    const fileUrlBodies = () => fetchMock.mock.calls
      .filter(([input]) => String(input) === '/api/posts/post-1/resource-bundle/file-url')
      .map(([, init]) => JSON.parse(String(init?.body)));
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);

    try {
      renderPaidReel();

      // Items present, the post page draws them alone; the reel draws the same.
      expect(await screen.findByText('frame.png')).toBeInTheDocument();
      await waitFor(() => {
        expect(document.querySelector('img[src="https://signed.example.com/generated_images/user-1/frame.png"]')).not.toBeNull();
      });
      // A clip's first frame stands in for its poster.
      expect(document.querySelector('video')).toHaveAttribute('src', 'https://signed.example.com/generated_videos/user-1/motion.mp4#t=0.1');
      expect(fileUrlBodies()).toEqual([{
        storagePaths: ['generated_images/user-1/frame.png', 'generated_videos/user-1/motion.mp4'],
        disposition: 'inline',
      }]);

      // A file read rather than looked at keeps its row: Open asks for the one file, to be shown, and opens it.
      fireEvent.click(screen.getByRole('button', { name: /open file/i }));
      await waitFor(() => {
        expect(open).toHaveBeenCalledWith('https://signed.example.com/user-1/resources/guide.pdf', '_blank', 'noopener,noreferrer');
      });
      expect(fileUrlBodies().at(-1)).toEqual({ storagePath: 'user-1/resources/guide.pdf', disposition: 'inline' });
    } finally {
      open.mockRestore();
    }
  });

  it('restores a paid purchase on entry without starting another checkout', async () => {
    authState.session = { access_token: 'token-1' };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      bundle: { viewerCanAccess: true, resources: {
        promptText: 'Previously purchased prompt', notesMarkdown: null,
        workflowShareUrl: null, attachments: [], allowRemix: false,
      } },
    })));
    vi.stubGlobal('fetch', fetchMock);
    renderPaidReel();
    expect(await screen.findByText('Previously purchased prompt')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /pay with/i })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.length).toBe(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/posts/post-1/resource-bundle', expect.objectContaining({
      headers: { Authorization: 'Bearer token-1' },
    }));
  });

  it('starts the existing cash checkout from the compact reel choice', async () => {
    authState.session = { access_token: 'token-1' };
    authState.credits = 1200;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = input.toString();

      if (url.endsWith('/order')) {
        return new Response(JSON.stringify({ success: true, alreadyPurchased: true }));
      }

      if (url.endsWith('/resource-bundle')) {
        return new Response(JSON.stringify({
          bundle: {
            viewerCanAccess: true,
            viewerIsOwner: false,
            resources: {
              promptText: 'revealed prompt',
              notesMarkdown: null,
              workflowShareUrl: null,
              attachments: [],
              allowRemix: false,
            },
          },
        }));
      }

      return new Response(JSON.stringify({ error: 'Unexpected request' }), { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderPaidReel();
    fireEvent.click(screen.getAllByRole('button', { name: /unlock for \$9\.00/i })[0]);
    fireEvent.click(screen.getByRole('button', { name: /^pay [$₹]/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/posts/post-1/resource-bundle/order', expect.objectContaining({
        method: 'POST',
      }));
    });
  });

  it('unlocks with credits once the reader says yes, and shows the recipe in place', async () => {
    authState.session = { access_token: 'token-1' };
    authState.credits = 1200;
    let unlocked = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = input.toString();

      if (url.endsWith('/unlock-with-credits')) {
        unlocked = true;
        return new Response(JSON.stringify({ success: true, credits: 300 }));
      }

      if (url.endsWith('/resource-bundle')) {
        return new Response(JSON.stringify({
          bundle: {
            viewerCanAccess: unlocked,
            viewerIsOwner: false,
            resources: {
              promptText: 'revealed prompt',
              notesMarkdown: 'revealed notes',
              workflowShareUrl: null,
              attachments: [],
              allowRemix: false,
            },
          },
        }));
      }

      return new Response(JSON.stringify({ error: 'Unexpected request' }), { status: 500 });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<FeedbackViewport />);
    renderPaidReel();
    fireEvent.click(screen.getAllByRole('button', { name: /unlock for \$9\.00/i })[0]);
    fireEvent.click(screen.getByRole('button', { name: /use [\d,]+ credits/i }));

    // The spend cannot be undone, so it is asked first, as the post page asks.
    const question = await screen.findByRole('alertdialog', { name: 'Unlock this recipe?' });
    expect(question).toHaveTextContent('900 credits will come off your balance.');
    expect(fetchMock).not.toHaveBeenCalledWith('/api/posts/post-1/resource-bundle/unlock-with-credits', expect.anything());
    fireEvent.click(within(question).getByRole('button', { name: 'Unlock for 900 credits' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/posts/post-1/resource-bundle/unlock-with-credits', expect.objectContaining({
        method: 'POST',
      }));
    });
    expect(mockUpdateCredits).toHaveBeenCalledWith(300);
    // The whole recipe at once, as the post page draws it: no second button
    // to press (it opened a partial card, B-F1).
    expect(await screen.findByText('Recipe unlocked')).toBeInTheDocument();
    expect(screen.getByText(/revealed prompt/i)).toBeInTheDocument();
    expect(screen.getByText(/revealed notes/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /view recipe details/i })).toBeNull();
  });

  // B-F1 (audit H5, 2026-10-27): after paying in the reel, "View recipe
  // details" held the first prompt and note alone; settings never showed, and
  // files and links were grey titles with nothing to press. The reel draws the
  // post page's own panel now.
  describe('the recipe in the reel once it is unlocked', () => {
    function unlockedBundle(items: unknown[], fields: Record<string, unknown> = {}) {
      return {
        id: 'bundle-1',
        postId: 'post-1',
        title: 'Prompt pack',
        summary: 'The setup behind this frame.',
        previewText: '',
        accessMode: 'paid',
        priceUsdCents: 900,
        priceQuote: { currency: 'USD', amountSubunits: 900, formatted: '$9.00', note: null },
        resourceKinds: ['prompt'],
        lockedPreview: null,
        salesCount: 4,
        freeUnlockCount: 0,
        allowRemix: false,
        status: 'published',
        viewerCanAccess: true,
        viewerIsOwner: false,
        purchasedRevision: null,
        resources: {
          promptText: null,
          notesMarkdown: null,
          workflowShareUrl: null,
          attachments: [],
          allowRemix: false,
          sections: [],
          items,
        },
        ...fields,
      };
    }

    function item(fields: Record<string, unknown>) {
      return {
        role: 'supporting',
        sectionId: null,
        description: null,
        textContent: null,
        externalUrl: null,
        storagePath: null,
        contentType: null,
        sizeBytes: null,
        workflowSnapshot: null,
        sortOrder: 0,
        isPrimary: false,
        remixUse: 'none',
        ...fields,
      };
    }

    // The owner's own post opened in the reel offered "Get free recipe" for about a second, until
    // the recipe's read came back with their access (live sweep, 2026-11-17), and a press there
    // asked the server to unlock it for them. A recipe the viewer is known to hold, their own or
    // one the listing says they have, is held where it opens instead, never offered.
    describe('a recipe the viewer holds, while its read is out', () => {
      function holdBundleRead() {
        let answer: (response: Response) => void = () => {};
        const reads: string[] = [];
        const fetchMock = stubRequests({
          '/api/posts/post-1/resource-bundle': () => {
            reads.push('read');
            return new Promise<Response>((resolve) => { answer = resolve; });
          },
        });
        return { fetchMock, reads, answer: (response: Response) => act(async () => { answer(response); }) };
      }

      function renderReelOf(asset: NonNullable<ShowcaseFeedItem['asset']>) {
        return render(<ShowcaseReelViewer {...reelProps({ items: [createShowcaseItem({ id: 'post-1', title: 'Own Frame', asset })] })} />);
      }

      it("holds the creator's own recipe where it opens, and opens it when the read is in", async () => {
        authState.session = { access_token: 'token-1' };
        authState.user = { id: 'creator-1' };
        const { fetchMock, answer } = holdBundleRead();

        renderReelOf(freeAsset);

        expect(await screen.findByText('Opening your recipe…')).toBeInTheDocument();
        expect(screen.getAllByText('Your recipe').length).toBeGreaterThan(0);
        expect(screen.queryByRole('button', { name: /get free recipe/i })).toBeNull();
        expect(screen.queryByText('Get the reusable prompt and notes free.')).toBeNull();
        // The rail's Recipe goes to the recipe; it never asks for a free unlock.
        const railRecipe = screen.getByRole('button', { name: 'View recipe' });
        fireEvent.click(railRecipe);
        expect(fetchMock).not.toHaveBeenCalledWith('/api/posts/post-1/resource-bundle/unlock-free', expect.anything());

        await answer(new Response(JSON.stringify({
          bundle: unlockedBundle(
            [item({ id: 'prompt-1', type: 'prompt', title: 'Prompt', textContent: 'own recipe prompt' })],
            { accessMode: 'free', priceUsdCents: 0, viewerIsOwner: true },
          ),
        })));

        expect(await screen.findByText('own recipe prompt')).toBeInTheDocument();
        expect(screen.queryByText('Opening your recipe…')).toBeNull();
        expect(screen.queryByRole('button', { name: /get free recipe/i })).toBeNull();
      });

      it('holds a recipe the listing says the reader has, as Unlocked, not at its price', async () => {
        authState.session = { access_token: 'token-1' };
        authState.user = { id: 'reader-1' };
        const { answer } = holdBundleRead();

        renderReelOf({ ...paidAsset, viewerHasUnlocked: true });

        expect(await screen.findByText('Opening your recipe…')).toBeInTheDocument();
        expect(screen.getAllByText('Unlocked').length).toBeGreaterThan(0);
        expect(screen.queryByRole('button', { name: /unlock for/i })).toBeNull();

        await answer(new Response(JSON.stringify({
          bundle: unlockedBundle([item({ id: 'prompt-1', type: 'prompt', title: 'Prompt', textContent: 'bought recipe prompt' })]),
        })));

        expect(await screen.findByText('bought recipe prompt')).toBeInTheDocument();
      });

      it('offers the recipe after all when its read finds the reader does not have it', async () => {
        authState.session = { access_token: 'token-1' };
        authState.user = { id: 'reader-1' };
        const { answer } = holdBundleRead();

        renderReelOf({ ...paidAsset, viewerHasUnlocked: true });
        expect(await screen.findByText('Opening your recipe…')).toBeInTheDocument();

        await answer(new Response(JSON.stringify({ bundle: { viewerCanAccess: false, viewerIsOwner: false, resources: null } })));

        expect((await screen.findAllByRole('button', { name: /unlock for \$9\.00/i })).length).toBeGreaterThan(0);
        expect(screen.queryByText('Opening your recipe…')).toBeNull();
      });

      it('says when the read fails, and asks again on Try again', async () => {
        authState.session = { access_token: 'token-1' };
        authState.user = { id: 'creator-1' };
        let reads = 0;
        stubRequests({
          '/api/posts/post-1/resource-bundle': () => {
            reads += 1;
            return reads === 1
              ? new Response(JSON.stringify({ error: 'Service unavailable' }), { status: 503 })
              : new Response(JSON.stringify({
                bundle: unlockedBundle(
                  [item({ id: 'prompt-1', type: 'prompt', title: 'Prompt', textContent: 'own recipe prompt' })],
                  { viewerIsOwner: true },
                ),
              }));
          },
        });

        renderReelOf(freeAsset);

        expect(await screen.findByText('The recipe could not be opened.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /get free recipe/i })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));

        expect(await screen.findByText('own recipe prompt')).toBeInTheDocument();
        expect(reads).toBe(2);
      });

      it('still offers a recipe to a reader the listing does not say has it', async () => {
        authState.session = { access_token: 'token-1' };
        authState.user = { id: 'reader-1' };
        holdBundleRead();

        renderReelOf(freeAsset);

        expect((await screen.findAllByRole('button', { name: /get free recipe/i })).length).toBeGreaterThan(0);
        expect(screen.queryByText('Opening your recipe…')).toBeNull();
      });

      // Review of #863: a reload of the creator's own page on a post's address draws the reel before
      // the session is read. The sign-in cookie already names them, as the post page reads it.
      it('holds the recipe for the creator whose session is still being read, and opens it with their read', async () => {
        authState.isLoading = true;
        authState.cookieUserId = 'creator-1';
        const reads: Array<string | null> = [];
        stubRequests({
          '/api/posts/post-1/resource-bundle': (init) => {
            const authorization = new Headers(init?.headers).get('Authorization');
            reads.push(authorization);
            // The read made before the session is known is answered as anyone's: no access.
            return new Response(JSON.stringify({
              bundle: authorization
                ? unlockedBundle([item({ id: 'prompt-1', type: 'prompt', title: 'Prompt', textContent: 'own recipe prompt' })], { viewerIsOwner: true })
                : { viewerCanAccess: false, viewerIsOwner: false, resources: null },
            }));
          },
        });

        const view = render(<ShowcaseReelViewer {...reelProps({ items: [createShowcaseItem({ id: 'post-1', asset: freeAsset })] })} />);

        expect(await screen.findByText('Opening your recipe…')).toBeInTheDocument();
        await waitFor(() => expect(reads).toEqual([null]));
        // The session-less answer is not the creator's: the recipe stays held, never offered.
        expect(screen.getByText('Opening your recipe…')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /get free recipe/i })).toBeNull();
        expect(screen.getByRole('button', { name: 'View recipe' })).toBeInTheDocument();

        authState.isLoading = false;
        authState.session = { access_token: 'token-1' };
        authState.user = { id: 'creator-1' };
        view.rerender(<ShowcaseReelViewer {...reelProps({ items: [createShowcaseItem({ id: 'post-1', asset: freeAsset })] })} />);

        expect(await screen.findByText('own recipe prompt')).toBeInTheDocument();
        expect(reads).toEqual([null, 'Bearer token-1']);
      });

      it("keeps the creator's Remix inert and offers no Follow while their session is read", async () => {
        authState.isLoading = true;
        authState.cookieUserId = 'creator-1';
        stubRequests();
        render(<ShowcaseReelViewer {...reelProps({ items: [createShowcaseItem({ id: 'post-1', asset: freeAsset, canRemix: true, remixCapability: 'public' })] })} />);

        expect(await screen.findByText('Opening your recipe…')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^Remix/ })).toBeDisabled();
        expect(screen.queryByRole('button', { name: /^Follow/ })).toBeNull();
      });

      it('offers the recipe once the session is read and is not the creator\'s', async () => {
        authState.isLoading = true;
        authState.cookieUserId = 'creator-1';
        stubRequests();
        const view = render(<ShowcaseReelViewer {...reelProps({ items: [createShowcaseItem({ id: 'post-1', asset: freeAsset })] })} />);
        expect(await screen.findByText('Opening your recipe…')).toBeInTheDocument();

        // The cookie was not good: the check ends with nobody signed in.
        authState.isLoading = false;
        authState.cookieUserId = null;
        view.rerender(<ShowcaseReelViewer {...reelProps({ items: [createShowcaseItem({ id: 'post-1', asset: freeAsset })] })} />);

        expect((await screen.findAllByRole('button', { name: /get free recipe/i })).length).toBeGreaterThan(0);
        expect(screen.queryByText('Opening your recipe…')).toBeNull();
      });

      it('reads a post again when the reel comes back to it after a failed read, without saying the old failure', async () => {
        authState.session = { access_token: 'token-1' };
        authState.user = { id: 'creator-1' };
        let firstReads = 0;
        let releaseSecond: (() => void) | null = null;
        stubRequests({
          '/api/posts/post-1/resource-bundle': () => {
            firstReads += 1;
            if (firstReads === 1) return new Response(JSON.stringify({ error: 'Service unavailable' }), { status: 503 });
            return new Promise<Response>((resolve) => {
              releaseSecond = () => resolve(new Response(JSON.stringify({
                bundle: unlockedBundle([item({ id: 'prompt-1', type: 'prompt', title: 'Prompt', textContent: 'own recipe prompt' })], { viewerIsOwner: true }),
              })));
            });
          },
          '/api/posts/post-2/resource-bundle': () => new Promise<Response>(() => {}),
        });
        const items = [
          createShowcaseItem({ id: 'post-1', title: 'First Frame', asset: freeAsset }),
          createShowcaseItem({ id: 'post-2', title: 'Second Frame', asset: { ...freeAsset, id: 'bundle-free-2' } }),
        ];
        let selected = 'post-1';
        const props = () => reelProps({ items, selectedItemId: selected, onSelectItemId: (id: string) => { selected = id; } });
        const view = render(<ShowcaseReelViewer {...props()} />);

        expect(await screen.findByText('The recipe could not be opened.')).toBeInTheDocument();
        fireEvent.keyDown(window, { key: 'ArrowDown' });
        view.rerender(<ShowcaseReelViewer {...props()} />);
        expect((await screen.findAllByText('Second Frame', { selector: 'h2' })).length).toBeGreaterThan(0);
        fireEvent.keyDown(window, { key: 'ArrowUp' });
        view.rerender(<ShowcaseReelViewer {...props()} />);

        expect(await screen.findByText('Opening your recipe…')).toBeInTheDocument();
        expect(screen.queryByText('The recipe could not be opened.')).toBeNull();
        await waitFor(() => expect(firstReads).toBe(2));
        await act(async () => { releaseSecond?.(); });
        expect(await screen.findByText('own recipe prompt')).toBeInTheDocument();
      });

      it('keeps offering each recipe a session read found no access to, whatever post comes between', async () => {
        authState.session = { access_token: 'token-1' };
        authState.user = { id: 'reader-1' };
        const denied = () => new Response(JSON.stringify({ bundle: { viewerCanAccess: false, viewerIsOwner: false, resources: null } }));
        let firstPostReads = 0;
        stubRequests({
          // Read again when the reel comes back to it, and held: only its first denial can decide.
          '/api/posts/post-1/resource-bundle': () => {
            firstPostReads += 1;
            return firstPostReads === 1 ? denied() : new Promise<Response>(() => {});
          },
          '/api/posts/post-2/resource-bundle': denied,
        });
        const items = [
          createShowcaseItem({ id: 'post-1', title: 'First Frame', asset: { ...paidAsset, viewerHasUnlocked: true } }),
          createShowcaseItem({ id: 'post-2', title: 'Second Frame', asset: { ...paidAsset, id: 'bundle-2', viewerHasUnlocked: true } }),
        ];
        let selected = 'post-1';
        const props = () => reelProps({ items, selectedItemId: selected, onSelectItemId: (id: string) => { selected = id; } });
        const view = render(<ShowcaseReelViewer {...props()} />);
        expect((await screen.findAllByRole('button', { name: /unlock for \$9\.00/i })).length).toBeGreaterThan(0);

        fireEvent.keyDown(window, { key: 'ArrowDown' });
        view.rerender(<ShowcaseReelViewer {...props()} />);
        expect((await screen.findAllByText('Second Frame', { selector: 'h2' })).length).toBeGreaterThan(0);
        expect((await screen.findAllByRole('button', { name: /unlock for \$9\.00/i })).length).toBeGreaterThan(0);

        fireEvent.keyDown(window, { key: 'ArrowUp' });
        view.rerender(<ShowcaseReelViewer {...props()} />);
        expect((await screen.findAllByText('First Frame', { selector: 'h2' })).length).toBeGreaterThan(0);
        // Its denial stands: offered at once, never held again while it is read again.
        await waitFor(() => expect(firstPostReads).toBe(2));
        expect(screen.queryByText('Opening your recipe…')).toBeNull();
        expect(screen.getAllByRole('button', { name: /unlock for \$9\.00/i }).length).toBeGreaterThan(0);
      });

      it('offers a recipe the listing marked for a reader who has signed out since', async () => {
        stubRequests();
        renderReelOf({ ...paidAsset, viewerHasUnlocked: true });
        expect((await screen.findAllByRole('button', { name: /unlock for \$9\.00/i })).length).toBeGreaterThan(0);
        expect(screen.queryByText('Opening your recipe…')).toBeNull();
      });
    });

    it('shows a recipe of settings alone', async () => {
      authState.session = { access_token: 'token-1' };
      stubRequests({
        '/api/posts/post-1/resource-bundle': () => new Response(JSON.stringify({
          bundle: unlockedBundle([
            item({ id: 'settings-1', type: 'settings', title: 'Model settings', textContent: 'Saved generation setup\nModel: Kling 2.5\nAspect ratio: 9:16' }),
          ]),
        })),
      });

      renderPaidReel();

      expect(await screen.findByText('Generation setup')).toBeInTheDocument();
      expect(screen.getByText('Aspect ratio')).toBeInTheDocument();
      expect(screen.getByText('9:16')).toBeInTheDocument();
      expect(screen.queryByText(/Prompt, references, notes, and remix access available here/)).toBeNull();
    });

    it('lets a file be opened and saved, and a link be followed', async () => {
      authState.session = { access_token: 'token-1' };
      stubRequests({
        '/api/posts/post-1/resource-bundle': () => new Response(JSON.stringify({
          bundle: unlockedBundle([
            item({ id: 'file-1', type: 'source_file', title: 'Project files', storagePath: 'user-1/resources/project.zip', contentType: 'application/zip', sizeBytes: 2048 }),
            item({ id: 'link-1', type: 'external_link', title: 'Moodboard', externalUrl: 'https://example.com/board', sortOrder: 1 }),
          ]),
        })),
      });

      renderPaidReel();

      expect(await screen.findByText('Project files')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /open file/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /download/i })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Open link' })).toHaveAttribute('href', 'https://example.com/board');
    });

    it('says the recipe is unlocked and where it is kept, after an unlock made here', async () => {
      authState.session = { access_token: 'token-1' };
      authState.credits = 1200;
      let unlocked = false;
      stubRequests({
        '/api/posts/post-1/resource-bundle/unlock-with-credits': () => {
          unlocked = true;
          return new Response(JSON.stringify({ success: true, credits: 300 }));
        },
        '/api/posts/post-1/resource-bundle': () => new Response(JSON.stringify({
          bundle: unlocked
            ? unlockedBundle([item({ id: 'prompt-1', type: 'prompt', title: 'Prompt', textContent: 'revealed prompt' })])
            : { viewerCanAccess: false, viewerIsOwner: false, resources: null },
        })),
      });

      render(<FeedbackViewport />);
      renderPaidReel();
      fireEvent.click(screen.getAllByRole('button', { name: /unlock for \$9\.00/i })[0]);
      fireEvent.click(screen.getByRole('button', { name: /use 900 credits/i }));
      fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Unlock for 900 credits' }));

      expect(await screen.findByText('Recipe unlocked')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Unlocked recipes' })).toHaveAttribute('href', '/creations?view=unlocks');
      expect(screen.getByText('revealed prompt')).toBeInTheDocument();
    });

    // B-F14: "Unlock for $9.00 · 900 credits" in a 64px rail button.
    it('labels its rail button Recipe, with the full price for a screen reader', () => {
      renderPaidReel();

      // The rail's button and the details card's both offer the unlock; the
      // rail's holds one word.
      const offers = screen.getAllByRole('button', { name: 'Unlock for $9.00 · 900 credits' });
      expect(offers.some((button) => button.textContent === 'Recipe')).toBe(true);
      expect(screen.queryByText('Unlock for $9.00 · 900 credits', { selector: 'aside span' })).toBeNull();
    });

    it('names the card payment by its amount, and no payment provider', () => {
      authState.session = { access_token: 'token-1' };
      renderPaidReel();

      fireEvent.click(screen.getAllByRole('button', { name: /unlock for \$9\.00/i })[0]);

      expect(screen.getByRole('button', { name: 'Pay $9.00' })).toBeInTheDocument();
      expect(screen.queryByText(/with cash|razorpay/i)).toBeNull();
    });

    it('sends a buyer short of credits to Pricing with the way back to this post', () => {
      authState.session = { access_token: 'token-1' };
      authState.credits = 100;
      authState.marketplaceSpendableCredits = 100;
      renderPaidReel();

      fireEvent.click(screen.getAllByRole('button', { name: /unlock for \$9\.00/i })[0]);

      expect(screen.getByRole('link', { name: 'Buy credits' }))
        .toHaveAttribute('href', `/pricing?returnTo=${encodeURIComponent('/showcase/post-1#recipe')}`);
    });

    // S3: the credits unlock charged whatever the price was at the tap.
    it('unlocks at the price the reader confirmed, and asks again when it has moved', async () => {
      authState.session = { access_token: 'token-1' };
      authState.credits = 1200;
      let attempts = 0;
      const fetchMock = stubRequests({
        '/api/posts/post-1/resource-bundle/unlock-with-credits': () => {
          attempts += 1;
          return attempts === 1
            ? new Response(JSON.stringify({ success: false, code: 'RESOURCE_PRICE_CHANGED', error: 'The price changed to 1,000 credits.', priceCredits: 1000 }), { status: 409 })
            : new Response(JSON.stringify({ success: true, credits: 200 }));
        },
      });

      render(<FeedbackViewport />);
      renderPaidReel();
      fireEvent.click(screen.getAllByRole('button', { name: /unlock for \$9\.00/i })[0]);
      fireEvent.click(screen.getByRole('button', { name: /use 900 credits/i }));
      fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Unlock for 900 credits' }));

      expect(await screen.findByText('The price changed to 1,000 credits.')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /use 1,000 credits/i }));
      fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Unlock for 1,000 credits' }));

      await waitFor(() => expect(attempts).toBe(2));
      expect(fetchMock.mock.calls
        .filter(([input]) => String(input).endsWith('/unlock-with-credits'))
        .map(([, init]) => (init as RequestInit).body))
        .toEqual([JSON.stringify({ expectedPriceCredits: 900 }), JSON.stringify({ expectedPriceCredits: 1000 })]);
    });
  });

  describe('comments in the reel', () => {
    it('opens the thread from a count on the rail, credited to the delivery that showed the post', () => {
      const onCommentCountChange = vi.fn();
      render(<ShowcaseReelViewer {...reelProps({
        items: [createShowcaseItem({ commentCount: 2, recommendation: ranked('delivery-7') })],
        onCommentCountChange,
      })} />);

      expect(screen.queryByTestId('post-comments')).not.toBeInTheDocument();
      const toggle = screen.getByRole('button', { name: 'Show comments on Campaign Frame (2)' });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(toggle).toHaveTextContent('2');

      fireEvent.click(toggle);

      const thread = screen.getByTestId('post-comments');
      expect(thread).toHaveAttribute('data-post-id', 'post-1');
      expect(thread).toHaveAttribute('data-delivery-id', 'delivery-7');
      expect(screen.getByRole('button', { name: 'Hide comments on Campaign Frame (2)' }))
        .toHaveAttribute('aria-expanded', 'true');

      // A comment posted in the thread moves the count on the rail, and the host hears it.
      fireEvent.click(within(thread).getByRole('button', { name: 'Post a comment' }));
      expect(screen.getByRole('button', { name: 'Hide comments on Campaign Frame (3)' })).toHaveTextContent('3');
      expect(onCommentCountChange).toHaveBeenCalledWith('post-1', 3);

      fireEvent.click(screen.getByRole('button', { name: /hide comments on campaign frame/i }));
      expect(screen.queryByTestId('post-comments')).not.toBeInTheDocument();
    });

    it('shortens a large count as the feed card does', () => {
      render(<ShowcaseReelViewer {...reelProps({ items: [createShowcaseItem({ commentCount: 1234 })] })} />);

      expect(screen.getByRole('button', { name: /show comments on campaign frame/i })).toHaveTextContent('1.2K');
    });

    it('takes no comments on an unlisted post, as the server takes none', () => {
      render(<ShowcaseReelViewer {...reelProps({ items: [createShowcaseItem({ visibility: 'unlisted' })] })} />);

      expect(screen.queryByRole('button', { name: /comments on campaign frame/i })).not.toBeInTheDocument();
    });

    it('offers no Save on an unlisted post, and keeps a save already made so it can be taken back', () => {
      const item = createShowcaseItem({ visibility: 'unlisted' });
      const { rerender } = render(<ShowcaseReelViewer {...reelProps({ items: [item] })} />);
      expect(screen.queryByRole('button', { name: /save campaign frame/i })).not.toBeInTheDocument();

      rerender(<ShowcaseReelViewer {...reelProps({ items: [item], savedItemIds: new Set([item.id]) })} />);
      expect(screen.getByRole('button', { name: /remove save from campaign frame/i })).toBeInTheDocument();
    });

    it('closes the thread when the reel moves on', () => {
      const props = reelProps({
        items: [
          createShowcaseItem({ id: 'post-1', title: 'First Frame' }),
          createShowcaseItem({ id: 'post-2', title: 'Second Frame' }),
        ],
      });
      const { rerender } = render(<ShowcaseReelViewer {...props} />);
      fireEvent.click(screen.getByRole('button', { name: /show comments on first frame/i }));
      expect(screen.getByTestId('post-comments')).toBeInTheDocument();

      fireEvent.keyDown(document.body, { key: 'ArrowDown' });
      expect(props.onSelectItemId).toHaveBeenCalledWith('post-2');
      rerender(<ShowcaseReelViewer {...props} selectedItemId="post-2" />);
      expect(screen.queryByTestId('post-comments')).not.toBeInTheDocument();

      rerender(<ShowcaseReelViewer {...props} selectedItemId="post-1" />);
      expect(screen.queryByTestId('post-comments')).not.toBeInTheDocument();
    });

    // The arrows move the caret and Escape keeps the draft. Both reached the
    // reel, which would turn to another post or close under the writer.
    it('leaves the keys typed in the comment box to the box', () => {
      const props = reelProps({
        items: [
          createShowcaseItem({ id: 'post-1', title: 'First Frame' }),
          createShowcaseItem({ id: 'post-2', title: 'Second Frame' }),
        ],
      });
      render(<ShowcaseReelViewer {...props} />);
      fireEvent.click(screen.getByRole('button', { name: /show comments on first frame/i }));
      const field = screen.getByRole('textbox', { name: 'Write a comment' });

      fireEvent.keyDown(field, { key: 'ArrowDown' });
      fireEvent.keyDown(field, { key: 'ArrowLeft' });
      fireEvent.keyDown(field, { key: 'Escape' });

      expect(props.onSelectItemId).not.toHaveBeenCalled();
      expect(props.onClose).not.toHaveBeenCalled();
    });

    it('scrolls the details under a finger instead of turning the post', () => {
      const props = reelProps({
        items: [
          createShowcaseItem({ id: 'post-1', title: 'First Frame' }),
          createShowcaseItem({ id: 'post-2', title: 'Second Frame' }),
        ],
      });
      const { container } = render(<ShowcaseReelViewer {...props} />);
      const details = container.querySelector('[data-reel-scroll-region="details"]') as HTMLElement;
      const media = container.querySelector('section') as HTMLElement;

      fireEvent.touchStart(details, { touches: [{ clientX: 100, clientY: 400 }] });
      fireEvent.touchEnd(details, { changedTouches: [{ clientX: 100, clientY: 200 }] });
      expect(props.onSelectItemId).not.toHaveBeenCalled();

      // The same swipe over the media turns the post.
      fireEvent.touchStart(media, { touches: [{ clientX: 100, clientY: 400 }] });
      fireEvent.touchEnd(media, { changedTouches: [{ clientX: 100, clientY: 200 }] });
      expect(props.onSelectItemId).toHaveBeenCalledWith('post-2');
    });
  });

  describe('Follow in the reel', () => {
    const followAnswers = (
      following: boolean,
      answerFollow: () => Response = () => new Response(JSON.stringify({ following: !following })),
    ) => ({
      '/api/profile/follow?followingId=creator-1': () => new Response(JSON.stringify({ following })),
      '/api/profile/follow': answerFollow,
    });

    it('asks whom the viewer follows, then follows the creator for the post and the delivery that showed it', async () => {
      authState.session = { access_token: 'token-1' };
      authState.user = { id: 'viewer-1' };
      const fetchMock = stubRequests(followAnswers(false));
      render(<ShowcaseReelViewer {...reelProps({
        items: [createShowcaseItem({ recommendation: ranked('delivery-9') })],
      })} />);

      const follow = await screen.findByRole('button', { name: 'Follow Creator Name' });
      expect(follow).toHaveAttribute('aria-pressed', 'false');
      expect(fetchMock).toHaveBeenCalledWith('/api/profile/follow?followingId=creator-1', {
        headers: { Authorization: 'Bearer token-1' },
      });

      fireEvent.click(follow);

      expect(await screen.findByRole('button', { name: 'Following Creator Name' })).toHaveAttribute('aria-pressed', 'true');
      const sent = fetchMock.mock.calls.find(([input, init]) => (
        String(input) === '/api/profile/follow' && init?.method === 'POST'
      ));
      expect(sent?.[1]?.headers).toEqual({ Authorization: 'Bearer token-1', 'Content-Type': 'application/json' });
      expect(JSON.parse(String(sent?.[1]?.body))).toEqual({
        followingId: 'creator-1',
        following: true,
        postId: 'post-1',
        deliveryId: 'delivery-9',
      });
    });

    it('unfollows a creator the viewer follows', async () => {
      authState.session = { access_token: 'token-1' };
      authState.user = { id: 'viewer-1' };
      const fetchMock = stubRequests(followAnswers(true));
      render(<ShowcaseReelViewer {...reelProps()} />);

      fireEvent.click(await screen.findByRole('button', { name: 'Following Creator Name' }));

      expect(await screen.findByRole('button', { name: 'Follow Creator Name' })).toHaveAttribute('aria-pressed', 'false');
      const sent = fetchMock.mock.calls.find(([input, init]) => (
        String(input) === '/api/profile/follow' && init?.method === 'POST'
      ));
      expect(JSON.parse(String(sent?.[1]?.body))).toMatchObject({ followingId: 'creator-1', following: false, postId: 'post-1' });
    });

    it('puts the button back and says so when the follow fails', async () => {
      authState.session = { access_token: 'token-1' };
      authState.user = { id: 'viewer-1' };
      stubRequests(followAnswers(false, () => new Response(JSON.stringify({ error: 'Failed' }), { status: 500 })));
      render(<ShowcaseReelViewer {...reelProps()} />);

      fireEvent.click(await screen.findByRole('button', { name: 'Follow Creator Name' }));

      expect(await screen.findByText('Could not update follow. Please try again.')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Follow Creator Name' })).toHaveAttribute('aria-pressed', 'false');
    });

    it('sends a signed-out viewer to sign in and back to the post', () => {
      window.history.replaceState(null, '', '/showcase?post=post-1');
      try {
        const fetchMock = stubRequests();
        render(<ShowcaseReelViewer {...reelProps()} />);

        fireEvent.click(screen.getByRole('button', { name: 'Follow Creator Name' }));

        expect(mockPush).toHaveBeenCalledWith(`/login?returnUrl=${encodeURIComponent('/showcase?post=post-1')}`);
        expect(fetchMock.mock.calls.some(([input]) => String(input).startsWith('/api/profile/follow'))).toBe(false);
      } finally {
        window.history.replaceState(null, '', '/');
      }
    });

    it("holds Follow's place, Follow's box with both its words, while the reel asks whom the viewer follows", async () => {
      authState.session = { access_token: 'token-1' };
      authState.user = { id: 'viewer-1' };
      let answer: ((response: Response) => void) | null = null;
      stubRequests({
        '/api/profile/follow?followingId=creator-1': () => new Promise<Response>((resolve) => {
          answer = resolve;
        }),
      });
      const { container } = render(<ShowcaseReelViewer {...reelProps()} />);

      const place = container.querySelector('[data-reel-follow="pending"]');
      expect(place).toHaveAttribute('aria-hidden', 'true');
      // Both words in one cell, so the place is as wide as the wider answer.
      expect(place).toHaveTextContent('FollowFollowing');
      expect(screen.queryByRole('button', { name: /^Follow(ing)? Creator Name$/ })).toBeNull();

      await waitFor(() => expect(answer).not.toBeNull());
      answer!(new Response(JSON.stringify({ following: true })));

      const following = await screen.findByRole('button', { name: 'Following Creator Name' });
      expect(following).toHaveTextContent('FollowingFollow');
      expect(container.querySelector('[data-reel-follow="pending"]')).toBeNull();
    });

    it('holds no place for Follow once the read of whom the viewer follows has failed', async () => {
      authState.session = { access_token: 'token-1' };
      authState.user = { id: 'viewer-1' };
      stubRequests({
        '/api/profile/follow?followingId=creator-1': () => new Response(JSON.stringify({ error: 'Failed' }), { status: 500 }),
      });
      const { container } = render(<ShowcaseReelViewer {...reelProps()} />);

      expect(container.querySelector('[data-reel-follow="pending"]')).not.toBeNull();
      await waitFor(() => {
        expect(container.querySelector('[data-reel-follow="pending"]')).toBeNull();
      });
      expect(screen.queryByRole('button', { name: /^Follow(ing)? Creator Name$/ })).toBeNull();
    });

    it("has no Follow on the viewer's own post, and asks nothing", () => {
      authState.session = { access_token: 'token-1' };
      authState.user = { id: 'creator-1' };
      const fetchMock = stubRequests();
      render(<ShowcaseReelViewer {...reelProps()} />);

      expect(screen.queryByRole('button', { name: /^follow/i })).not.toBeInTheDocument();
      expect(fetchMock.mock.calls.some(([input]) => String(input).startsWith('/api/profile/follow'))).toBe(false);
    });
  });

  // Owner, 2026-12-23: the reel plays a project's cover, and leads to its shots where another post
  // offers Remix.
  it('leads from a project to its shots, and names it one', () => {
    const cover = { id: 'media-1', url: 'https://example.com/cut.mp4', previewUrl: null, mediaKind: 'video', sortOrder: 0, project: { shotCount: 29, hasFinalCut: true } } as unknown as ShowcaseMediaItem;
    const { container } = render(<ShowcaseReelViewer {...reelProps({
      items: [createShowcaseItem({ mediaKind: 'video', category: 'video', mediaItems: [cover], canRemix: true })],
    })} />);

    const shots = screen.getByRole('link', { name: 'See the shots: Campaign Frame, 29 shots' });
    expect(shots).toHaveAttribute('href', '/showcase/post-1#shots');
    // On a phone the button has room for the word alone.
    expect(within(shots).getByText('Shots')).toHaveClass('sm:hidden');
    expect(within(shots).getByText('29 shots')).toHaveClass('max-sm:hidden');
    expect(screen.queryByRole('button', { name: /^remix/i })).not.toBeInTheDocument();
    const details = container.querySelector('[data-reel-scroll-region="details"]') as HTMLElement;
    expect(within(details).getByText('Project')).toBeInTheDocument();
  });

  describe('Remix behind a recipe unlock', () => {
    const lockedRemix = (
      asset: NonNullable<ShowcaseFeedItem['asset']>,
      overrides: Partial<ShowcaseFeedItem> = {},
    ) => createShowcaseItem({
      canRemix: false,
      remixCapability: 'unlock_required',
      remixTarget: 'image',
      asset: { ...asset, allowRemix: true },
      ...overrides,
    });
    const accessAnswer = () => new Response(JSON.stringify({
      bundle: {
        viewerCanAccess: true,
        viewerIsOwner: false,
        resources: { promptText: 'recipe prompt', notesMarkdown: null, workflowShareUrl: null, attachments: [], allowRemix: true },
      },
    }));

    it('offers Remix on a paid recipe that includes it, and opens the checkout first', () => {
      authState.session = { access_token: 'token-1' };
      authState.credits = 1200;
      stubRequests();
      const onRemix = vi.fn();
      render(<ShowcaseReelViewer {...reelProps({ items: [lockedRemix(paidAsset)], onRemix })} />);

      fireEvent.click(screen.getByRole('button', { name: 'Remix: unlock the recipe for Campaign Frame first' }));

      expect(onRemix).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: /^pay [$₹]/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Use 900 credits' })).toBeInTheDocument();
    });

    // The first tap only took the recipe and a second was needed to remix (owner,
    // 2026-11-12: "it should get the recipe automatically and go to the remix
    // page automatically"). One tap does both, as the feed card's and the app's do.
    it('takes a free recipe that includes remix and remixes, in the one tap', async () => {
      authState.session = { access_token: 'token-1' };
      let unlocked = false;
      const fetchMock = stubRequests({
        '/api/posts/post-1/resource-bundle/unlock-free': () => {
          unlocked = true;
          return new Response(JSON.stringify({ success: true }));
        },
        '/api/posts/post-1/resource-bundle': () => unlocked
          ? accessAnswer()
          : new Response(JSON.stringify({ bundle: { viewerCanAccess: false, viewerIsOwner: false, resources: null } })),
      });
      // The remix is asked for only once the recipe is the reader's.
      const onRemix = vi.fn(() => {
        expect(unlocked).toBe(true);
      });
      render(<ShowcaseReelViewer {...reelProps({ items: [lockedRemix(freeAsset)], onRemix })} />);

      const remix = screen.getByRole('button', { name: 'Remix: get the free recipe for Campaign Frame and remix it' });
      // Nothing to pay for, so no lock on it.
      expect(remix.querySelector('.lucide-lock-keyhole')).toBeNull();
      fireEvent.click(remix);

      await waitFor(() => expect(onRemix).toHaveBeenCalledWith('post-1'));
      expect(onRemix).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith('/api/posts/post-1/resource-bundle/unlock-free', expect.objectContaining({
        method: 'POST',
      }));
    });

    it('starts no remix when the free recipe cannot be taken, and says why', async () => {
      authState.session = { access_token: 'token-1' };
      stubRequests({
        '/api/posts/post-1/resource-bundle/unlock-free': () => new Response(JSON.stringify({ error: 'Too many recipes. Try again shortly.' }), { status: 429 }),
      });
      const onRemix = vi.fn();
      render(<ShowcaseReelViewer {...reelProps({ items: [lockedRemix(freeAsset)], onRemix })} />);

      fireEvent.click(screen.getByRole('button', { name: 'Remix: get the free recipe for Campaign Frame and remix it' }));

      // Beside Remix's own errors: the unlock panel that also holds it is not an alert.
      expect(await screen.findByRole('alert')).toHaveTextContent('Too many recipes. Try again shortly.');
      expect(onRemix).not.toHaveBeenCalled();
    });

    // Moving between posts re-enables Remix, and the claim is still on its way.
    it('opens no remix for a post the reader has left while its free recipe was on its way', async () => {
      authState.session = { access_token: 'token-1' };
      let answerClaim: (response: Response) => void = () => {};
      stubRequests({
        '/api/posts/post-1/resource-bundle/unlock-free': () => new Promise<Response>((resolve) => {
          answerClaim = resolve;
        }),
      });
      const onRemix = vi.fn();
      const items = [lockedRemix(freeAsset), createShowcaseItem({ id: 'post-2', title: 'Second Frame', canRemix: true })];
      const { rerender } = render(<ShowcaseReelViewer {...reelProps({ items, onRemix })} />);

      fireEvent.click(screen.getByRole('button', { name: 'Remix: get the free recipe for Campaign Frame and remix it' }));
      rerender(<ShowcaseReelViewer {...reelProps({ items, onRemix, selectedItemId: 'post-2' })} />);
      // A tap on the next post's Remix waits for the claim too: one remix, never two.
      fireEvent.click(await screen.findByRole('button', { name: 'Remix' }));
      expect(onRemix).not.toHaveBeenCalled();

      await act(async () => {
        answerClaim(new Response(JSON.stringify({ success: true })));
      });
      await waitFor(() => expect(screen.getByRole('button', { name: 'Remix' })).toBeEnabled());

      expect(onRemix).not.toHaveBeenCalled();
      // With the claim settled, Remix on the post in view works again.
      fireEvent.click(screen.getByRole('button', { name: 'Remix' }));
      expect(onRemix).toHaveBeenCalledTimes(1);
      expect(onRemix).toHaveBeenCalledWith('post-2');
    });

    it('sends a signed-out reader to sign in before taking a free recipe', () => {
      authState.session = null;
      const fetchMock = stubRequests();
      const onRemix = vi.fn();
      render(<ShowcaseReelViewer {...reelProps({ items: [lockedRemix(freeAsset)], onRemix })} />);

      fireEvent.click(screen.getByRole('button', { name: 'Remix: get the free recipe for Campaign Frame and remix it' }));

      expect(mockPush).toHaveBeenCalledWith(expect.stringMatching(/^\/login\?returnUrl=/));
      expect(fetchMock.mock.calls.some(([input]) => String(input).endsWith('/unlock-free'))).toBe(false);
      expect(onRemix).not.toHaveBeenCalled();
    });

    it('remixes at once for a reader who already has the recipe', async () => {
      authState.session = { access_token: 'token-1' };
      stubRequests({ '/api/posts/post-1/resource-bundle': accessAnswer });
      const onRemix = vi.fn();
      render(<ShowcaseReelViewer {...reelProps({ items: [lockedRemix(paidAsset)], onRemix })} />);

      fireEvent.click(await screen.findByRole('button', { name: 'Remix' }));

      expect(onRemix).toHaveBeenCalledWith('post-1');
    });

    it('offers no Remix when the recipe leaves it out, or when the remix opens elsewhere', () => {
      stubRequests();
      const { unmount } = render(<ShowcaseReelViewer {...reelProps({
        items: [createShowcaseItem({ canRemix: false, remixCapability: 'unlock_required', asset: paidAsset })],
      })} />);
      expect(screen.queryByRole('button', { name: /remix/i })).not.toBeInTheDocument();
      unmount();

      render(<ShowcaseReelViewer {...reelProps({ items: [lockedRemix(paidAsset, { remixTarget: 'workflow' })] })} />);
      expect(screen.queryByRole('button', { name: /remix/i })).not.toBeInTheDocument();
    });

    // Owner, 2026-11-17 ("Yes, hide it"): a post with no creation has nothing to remix, and the
    // remix route refuses it, so the reel offers no Remix on one, whatever its read says: locked
    // behind its recipe, open, or the recipe had in the reel. Nor does the recipe name one.
    it('offers no Remix on a post with no creation, and its recipe names none once it is had', async () => {
      authState.session = { access_token: 'token-1' };
      stubRequests({ '/api/posts/post-1/resource-bundle': accessAnswer });
      const upload = { generationId: null, sourceKind: 'external' } as const;
      const { unmount } = render(<ShowcaseReelViewer {...reelProps({ items: [lockedRemix(freeAsset, upload)] })} />);
      expect(screen.queryByRole('button', { name: /remix/i })).not.toBeInTheDocument();
      unmount();

      const onRemix = vi.fn();
      render(<ShowcaseReelViewer {...reelProps({
        items: [createShowcaseItem({ ...upload, canRemix: true, remixCapability: 'public', remixTarget: 'image', asset: { ...freeAsset, allowRemix: true } })],
        onRemix,
      })} />);
      // Its recipe is the reader's here (the read answers it as theirs): its panel opens, with no Remix.
      expect(await screen.findByText('recipe prompt')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /remix/i })).not.toBeInTheDocument();
      expect(screen.queryByText(/remix included/i)).not.toBeInTheDocument();
      expect(onRemix).not.toHaveBeenCalled();
    });
  });

  describe("the reel's own unlock", () => {
    it('names both ways to pay for a recipe that can be bought with cash', () => {
      stubRequests();
      renderPaidReel();

      expect(screen.getAllByRole('button', { name: 'Unlock for $9.00 · 900 credits' }).length).toBeGreaterThan(0);
    });

    // The badge beside the recipe's title is a chip, and a chip reads in
    // credits on both clients; the viewer's quote stays on the unlock button.
    it("prices the recipe's chip in credits, never in the viewer's quote", () => {
      stubRequests();
      render(<ShowcaseReelViewer {...reelProps({
        items: [createShowcaseItem({
          asset: {
            ...paidAsset,
            priceQuote: { currency: 'INR', amountSubunits: 75000, formatted: '₹750', note: null },
          },
        })],
      })} />);

      expect(screen.getAllByText('900 credits').length).toBeGreaterThan(0);
      expect(screen.queryByText('₹750 · 900 credits')).not.toBeInTheDocument();
      expect(screen.getAllByRole('button', { name: 'Unlock for ₹750 · 900 credits' }).length).toBeGreaterThan(0);
    });

    it('offers credits alone below the cash minimum, where the server refuses cash', () => {
      authState.session = { access_token: 'token-1' };
      authState.credits = 1200;
      stubRequests();
      render(<ShowcaseReelViewer {...reelProps({
        items: [createShowcaseItem({
          asset: {
            ...paidAsset,
            priceUsdCents: 90,
            priceQuote: { currency: 'USD', amountSubunits: 90, formatted: '$0.90', note: null },
          },
        })],
      })} />);

      // Priced in credits alone: no cash figure the checkout would refuse.
      expect(screen.queryByRole('button', { name: /\$0\.90/ })).not.toBeInTheDocument();
      fireEvent.click(screen.getAllByRole('button', { name: /unlock for 90 credits/i })[0]);

      expect(screen.queryByRole('button', { name: /^pay [$₹]/i })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Use 90 credits' })).toBeInTheDocument();
      expect(screen.queryByTestId('showcase-reel-razorpay-checkout')).not.toBeInTheDocument();
    });

    it('spends nothing when the reader says no', async () => {
      authState.session = { access_token: 'token-1' };
      authState.credits = 1200;
      const fetchMock = stubRequests();
      render(<FeedbackViewport />);
      renderPaidReel();

      fireEvent.click(screen.getAllByRole('button', { name: /unlock for \$9\.00/i })[0]);
      fireEvent.click(screen.getByRole('button', { name: 'Use 900 credits' }));
      const question = await screen.findByRole('alertdialog', { name: 'Unlock this recipe?' });
      fireEvent.click(within(question).getByRole('button', { name: 'Cancel' }));

      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
      expect(fetchMock).not.toHaveBeenCalledWith('/api/posts/post-1/resource-bundle/unlock-with-credits', expect.anything());
    });

    // The post page's panel reports these; a recipe bought in the reel never
    // reached the funnel.
    it('reports a credit unlock to the funnel as the post page does', async () => {
      authState.session = { access_token: 'token-1' };
      authState.credits = 1200;
      stubRequests({
        '/api/posts/post-1/resource-bundle/unlock-with-credits': () => new Response(JSON.stringify({ success: true, credits: 300 })),
      });
      // No viewport is mounted, so the question falls back to the browser's own.
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
      const funnel = listenForProductEvents();
      try {
        renderPaidReel();
        fireEvent.click(screen.getAllByRole('button', { name: /unlock for \$9\.00/i })[0]);
        fireEvent.click(screen.getByRole('button', { name: 'Use 900 credits' }));

        await waitFor(() => {
          expect(funnel.heard.map(({ eventName }) => eventName)).toEqual(['recipe_unlock_started', 'recipe_unlock_succeeded']);
        });
        expect(funnel.heard[1].parameters).toEqual({ method: 'credits', post_id: 'post-1' });
        expect(confirm).toHaveBeenCalledWith(expect.stringContaining('900 credits will come off your balance.'));
      } finally {
        funnel.stop();
        confirm.mockRestore();
      }
    });

    it('reports a free unlock that failed to the funnel', async () => {
      authState.session = { access_token: 'token-1' };
      stubRequests({
        '/api/posts/post-1/resource-bundle/unlock-free': () => new Response(JSON.stringify({ error: 'Unavailable' }), { status: 500 }),
      });
      const funnel = listenForProductEvents();
      try {
        renderFreeReel();
        fireEvent.click(screen.getAllByRole('button', { name: /get free recipe/i })[0]);

        await waitFor(() => {
          expect(funnel.heard.map(({ eventName }) => eventName)).toEqual(['recipe_unlock_started', 'recipe_unlock_failed']);
        });
        expect(funnel.heard[0].parameters).toEqual({ method: 'free', post_id: 'post-1' });
      } finally {
        funnel.stop();
      }
    });

    // A new account holds only welcome credits: the total covers the price, the
    // unlock would refuse it, and the reel used to offer the spend anyway.
    it('judges the shortfall on the spendable credits alone, says why, and offers Buy credits', () => {
      authState.session = { access_token: 'token-1' };
      authState.credits = 1200;
      authState.marketplaceSpendableCredits = 0;
      stubRequests();
      renderPaidReel();

      fireEvent.click(screen.getAllByRole('button', { name: /unlock for \$9\.00/i })[0]);

      expect(screen.getByText('0 credits available')).toBeInTheDocument();
      // The post page's warning line, said once.
      const warning = screen.getByText("You need 900 more credits. Welcome and referral credits can't be spent on recipes.");
      expect(warning.parentElement).toHaveAttribute('role', 'status');
      expect(warning.className).toContain('text-[var(--ui-accent-commerce)]');
      expect(screen.getAllByText(/Welcome and referral credits can't be spent on recipes\./)).toHaveLength(1);
      expect(screen.getByRole('button', { name: 'Use 900 credits' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Use 900 credits' }))
        .toHaveAccessibleDescription("You need 900 more credits. Welcome and referral credits can't be spent on recipes.");
      expect(screen.getByRole('link', { name: 'Buy credits' })).toHaveAttribute('href', `/pricing?returnTo=${encodeURIComponent('/showcase/post-1#recipe')}`);
    });

    it('prints the spendable balance alone when all of it can buy recipes', () => {
      authState.session = { access_token: 'token-1' };
      authState.credits = 1200;
      authState.marketplaceSpendableCredits = 1200;
      stubRequests();
      renderPaidReel();

      fireEvent.click(screen.getAllByRole('button', { name: /unlock for \$9\.00/i })[0]);

      expect(screen.getByText('1,200 credits available')).toBeInTheDocument();
      expect(screen.queryByText(/Welcome and referral credits can't be spent on recipes\./)).not.toBeInTheDocument();
      expect(screen.queryByText(/you need \d/i)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Use 900 credits' })).toBeEnabled();
      expect(screen.queryByRole('link', { name: 'Buy credits' })).not.toBeInTheDocument();
    });

    it('claims no shortfall while the spendable figure is unknown', () => {
      authState.session = { access_token: 'token-1' };
      authState.credits = 120;
      stubRequests();
      renderPaidReel();

      fireEvent.click(screen.getAllByRole('button', { name: /unlock for \$9\.00/i })[0]);

      expect(screen.getByRole('button', { name: 'Use 900 credits' })).toBeEnabled();
      expect(screen.queryByRole('link', { name: 'Buy credits' })).not.toBeInTheDocument();
      expect(screen.queryByText(/credits available/)).not.toBeInTheDocument();
    });

    it("offers Buy credits once the unlock refuses for credits, and takes the server's balance", async () => {
      authState.session = { access_token: 'token-1' };
      authState.credits = 1200;
      stubRequests({
        '/api/posts/post-1/resource-bundle/unlock-with-credits': () => new Response(JSON.stringify({
          error: 'Insufficient credits. This unlock costs 900 credits.',
          code: 'INSUFFICIENT_CREDITS',
          creditCost: 900,
          remainingCredits: 1200,
          marketplaceSpendableCredits: 0,
        }), { status: 402 }),
      });
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
      try {
        renderPaidReel();
        fireEvent.click(screen.getAllByRole('button', { name: /unlock for \$9\.00/i })[0]);
        expect(screen.queryByRole('link', { name: 'Buy credits' })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Use 900 credits' }));

        expect(await screen.findByText('Insufficient credits. This unlock costs 900 credits.')).toBeInTheDocument();
        expect(mockUpdateCredits).toHaveBeenCalledWith(1200, { marketplaceSpendableCredits: 0 });
        expect(screen.getByRole('link', { name: 'Buy credits' })).toHaveAttribute('href', `/pricing?returnTo=${encodeURIComponent('/showcase/post-1#recipe')}`);
      } finally {
        confirm.mockRestore();
      }
    });

    it('hands the spendable figure the unlock answered to the balance with the new total', async () => {
      authState.session = { access_token: 'token-1' };
      authState.credits = 1500;
      authState.marketplaceSpendableCredits = 1200;
      stubRequests({
        '/api/posts/post-1/resource-bundle/unlock-with-credits': () => new Response(JSON.stringify({
          success: true,
          credits: 600,
          marketplaceSpendableCredits: 300,
        })),
      });
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
      try {
        renderPaidReel();
        fireEvent.click(screen.getAllByRole('button', { name: /unlock for \$9\.00/i })[0]);
        fireEvent.click(screen.getByRole('button', { name: 'Use 900 credits' }));

        await waitFor(() => {
          expect(mockUpdateCredits).toHaveBeenCalledWith(600, { marketplaceSpendableCredits: 300 });
        });
      } finally {
        confirm.mockRestore();
      }
    });

    describe('after the sheet takes a cash payment', () => {
      const payment = {
        razorpay_payment_id: 'pay-1',
        razorpay_order_id: 'order-1',
        razorpay_signature: 'signature-1',
      };
      const PAYMENT_RECEIVED = "Payment received. Your recipe opens here once it's confirmed.";
      const INTENT_KEY = 'magicbooklet:razorpay-checkout:post-resource:post-1';
      const lockedRecipe = () => new Response(JSON.stringify({
        bundle: { viewerCanAccess: false, viewerIsOwner: false, resources: null },
      }));
      const openRecipe = () => new Response(JSON.stringify({
        bundle: {
          viewerCanAccess: true,
          viewerIsOwner: false,
          resources: {
            promptText: 'paid prompt',
            notesMarkdown: null,
            workflowShareUrl: null,
            attachments: [],
            allowRemix: false,
          },
        },
      }));

      /** The sheet takes the payment as soon as it opens. */
      function stubSheetThatPays() {
        vi.stubGlobal('Razorpay', class {
          constructor(private readonly options: { handler: (response: typeof payment) => Promise<void> }) {}
          open() { void this.options.handler(payment); }
          on() {}
        });
      }

      /** The reel's own access check on entry reads locked; later reads wait for `recipeOpens`. */
      function stubCashCheckout(
        recipeOpens: Promise<void> | null,
        otherAnswers: Record<string, () => Response> = {},
      ) {
        let recipeReads = 0;
        return stubRequests({
          ...otherAnswers,
          '/api/posts/post-1/resource-bundle/order': () => new Response(JSON.stringify({
            orderId: 'order-1',
            amount: 90000,
            currency: 'USD',
          })),
          '/api/posts/post-1/resource-bundle': async () => {
            recipeReads += 1;
            if (recipeReads === 1 || !recipeOpens) return lockedRecipe();
            await recipeOpens;
            return openRecipe();
          },
        });
      }

      function payWithCash() {
        renderPaidReel();
        fireEvent.click(screen.getAllByRole('button', { name: /unlock for \$9\.00/i })[0]);
        fireEvent.click(screen.getByRole('button', { name: /^pay [$₹]/i }));
      }

      it('verifies with the session as it is after the sheet, and reads the settled recipe with it too', async () => {
        authState.session = { access_token: 'token-at-click' };
        authState.credits = 1200;
        const fetchMock = stubCashCheckout(Promise.resolve());
        mockVerifyCheckout.mockResolvedValueOnce({ state: 'settled', body: { success: true } });
        stubSheetThatPays();

        payWithCash();

        expect(await screen.findByText('Unlocked')).toBeInTheDocument();
        const verifyArguments = mockVerifyCheckout.mock.calls[0][0] as { body: unknown; token: () => Promise<string> };
        expect(verifyArguments.body).toEqual(payment);
        await expect(verifyArguments.token()).resolves.toBe('token-fresh');
        expect(fetchMock).toHaveBeenCalledWith('/api/posts/post-1/resource-bundle', {
          headers: { Authorization: 'Bearer token-fresh' },
        });
        expect(window.sessionStorage.getItem(INTENT_KEY)).toBeNull();
      });

      it('a payment still capturing: drops the intent key, says the payment is in, holds the buttons, and opens the recipe from a re-read', async () => {
        authState.session = { access_token: 'token-at-click' };
        authState.credits = 5000;
        authState.marketplaceSpendableCredits = 5000;
        let letRecipeOpen: () => void = () => undefined;
        const fetchMock = stubCashCheckout(new Promise<void>((resolve) => {
          letRecipeOpen = resolve;
        }));
        let intentKeyDuringVerify: string | null = null;
        mockVerifyCheckout.mockImplementationOnce(async () => {
          intentKeyDuringVerify = window.sessionStorage.getItem(INTENT_KEY);
          return { state: 'pending', body: { code: 'PAYMENT_PENDING' } };
        });
        stubSheetThatPays();
        const funnel = listenForProductEvents();
        try {
          payWithCash();

          expect(await screen.findByText(PAYMENT_RECEIVED)).toBeInTheDocument();
          expect(intentKeyDuringVerify).toEqual(expect.any(String));
          expect(window.sessionStorage.getItem(INTENT_KEY)).toBeNull();
          expect(screen.getByRole('button', { name: /^pay [$₹]/i })).toBeDisabled();
          expect(screen.getByRole('button', { name: 'Use 900 credits' })).toBeDisabled();
          await waitFor(() => {
            expect(fetchMock).toHaveBeenCalledWith('/api/posts/post-1/resource-bundle', {
              headers: { Authorization: 'Bearer token-fresh' },
            });
          });

          letRecipeOpen();

          expect(await screen.findByText('Unlocked')).toBeInTheDocument();
          expect(screen.queryByText(PAYMENT_RECEIVED)).not.toBeInTheDocument();
          expect(funnel.heard.map(({ eventName }) => eventName)).toEqual([
            'recipe_checkout_started',
            'recipe_checkout_succeeded',
          ]);
        } finally {
          funnel.stop();
        }
      });

      it('drops the credit warning while a cash payment is being confirmed: that reader has paid', async () => {
        authState.session = { access_token: 'token-at-click' };
        authState.credits = 25;
        authState.marketplaceSpendableCredits = 0;
        stubCashCheckout(null);
        mockVerifyCheckout.mockResolvedValueOnce({ state: 'pending', body: { code: 'PAYMENT_PENDING' } });
        stubSheetThatPays();
        renderPaidReel();
        fireEvent.click(screen.getAllByRole('button', { name: /unlock for \$9\.00/i })[0]);
        expect(screen.getByText("You need 900 more credits. Welcome and referral credits can't be spent on recipes.")).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /^pay [$₹]/i }));

        expect(await screen.findByText(PAYMENT_RECEIVED)).toBeInTheDocument();
        expect(screen.queryByText(/you need \d/i)).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Use 900 credits' })).not.toHaveAttribute('aria-describedby');
      });

      it('a verify that fails after the sheet took the money never shows the failure or invites another payment', async () => {
        authState.session = { access_token: 'token-at-click' };
        authState.credits = 1200;
        const fetchMock = stubCashCheckout(null);
        mockVerifyCheckout.mockRejectedValueOnce(new Error('Unauthorized'));
        stubSheetThatPays();
        const funnel = listenForProductEvents();
        try {
          payWithCash();

          expect(await screen.findByText(PAYMENT_RECEIVED)).toBeInTheDocument();
          expect(screen.queryByText('Unauthorized')).not.toBeInTheDocument();
          expect(screen.queryByText(/try again/i)).not.toBeInTheDocument();
          expect(window.sessionStorage.getItem(INTENT_KEY)).toBeNull();
          expect(screen.getByRole('button', { name: /^pay [$₹]/i })).toBeDisabled();
          expect(screen.getByRole('button', { name: 'Use 900 credits' })).toBeDisabled();
          await waitFor(() => {
            expect(fetchMock).toHaveBeenCalledWith('/api/posts/post-1/resource-bundle', {
              headers: { Authorization: 'Bearer token-fresh' },
            });
          });
          expect(screen.getByText(PAYMENT_RECEIVED)).toBeInTheDocument();
          expect(funnel.heard.map(({ eventName }) => eventName)).toEqual(['recipe_checkout_started']);
        } finally {
          funnel.stop();
        }
      });

      it('opens a paid recipe on its own post only, even when the re-read lands while the reader is elsewhere', async () => {
        authState.session = { access_token: 'token-at-click' };
        authState.credits = 1200;
        let letRecipeOpen: () => void = () => undefined;
        const fetchMock = stubCashCheckout(new Promise<void>((resolve) => {
          letRecipeOpen = resolve;
        }), {
          // The reader already owns the second post's recipe.
          '/api/posts/post-2/resource-bundle': () => new Response(JSON.stringify({
            bundle: {
              viewerCanAccess: true,
              viewerIsOwner: false,
              resources: {
                promptText: 'second prompt',
                notesMarkdown: null,
                workflowShareUrl: null,
                attachments: [],
                allowRemix: false,
              },
            },
          })),
        });
        const secondRecipeReads = () => fetchMock.mock.calls
          .filter(([input]) => String(input) === '/api/posts/post-2/resource-bundle').length;
        mockVerifyCheckout.mockResolvedValueOnce({ state: 'pending', body: { code: 'PAYMENT_PENDING' } });
        stubSheetThatPays();
        const items = [
          createShowcaseItem({ id: 'post-1', title: 'Paid Frame', asset: paidAsset }),
          createShowcaseItem({
            id: 'post-2',
            title: 'Second Frame',
            asset: { ...paidAsset, id: 'bundle-2', postId: 'post-2', title: 'Second pack' },
          }),
        ];
        const funnel = listenForProductEvents();
        try {
          const { rerender } = render(<ShowcaseReelViewer {...reelProps({ items, selectedItemId: 'post-1' })} />);
          fireEvent.click(screen.getAllByRole('button', { name: /unlock for \$9\.00/i })[0]);
          fireEvent.click(screen.getByRole('button', { name: /^pay [$₹]/i }));
          expect(await screen.findByText(PAYMENT_RECEIVED)).toBeInTheDocument();

          rerender(<ShowcaseReelViewer {...reelProps({ items, selectedItemId: 'post-2' })} />);
          expect(await screen.findByText(/second prompt/)).toBeInTheDocument();
          letRecipeOpen();
          await waitFor(() => {
            expect(funnel.heard.map(({ eventName }) => eventName)).toContain('recipe_checkout_succeeded');
          });
          await new Promise((resolve) => setTimeout(resolve, 0));

          // The post on screen keeps its own recipe: nothing replaced it, so nothing read it again.
          expect(screen.getByText(/second prompt/)).toBeInTheDocument();
          expect(screen.queryByText(/paid prompt/)).not.toBeInTheDocument();
          expect(secondRecipeReads()).toBe(1);

          rerender(<ShowcaseReelViewer {...reelProps({ items, selectedItemId: 'post-1' })} />);
          expect(await screen.findByText('Unlocked')).toBeInTheDocument();
          expect(screen.queryByText(PAYMENT_RECEIVED)).not.toBeInTheDocument();
        } finally {
          funnel.stop();
        }
      });

      it("holds only the bought post's buy buttons while its payment is awaited", async () => {
        authState.session = { access_token: 'token-at-click' };
        authState.credits = 5000;
        authState.marketplaceSpendableCredits = 5000;
        stubCashCheckout(null);
        mockVerifyCheckout.mockResolvedValueOnce({ state: 'pending', body: { code: 'PAYMENT_PENDING' } });
        stubSheetThatPays();
        const items = [
          createShowcaseItem({ id: 'post-1', title: 'Paid Frame', asset: paidAsset }),
          createShowcaseItem({
            id: 'post-2',
            title: 'Second Frame',
            asset: { ...paidAsset, id: 'bundle-2', postId: 'post-2', title: 'Second pack' },
          }),
        ];

        const { rerender } = render(<ShowcaseReelViewer {...reelProps({ items, selectedItemId: 'post-1' })} />);
        fireEvent.click(screen.getAllByRole('button', { name: /unlock for \$9\.00/i })[0]);
        fireEvent.click(screen.getByRole('button', { name: /^pay [$₹]/i }));
        expect(await screen.findByText(PAYMENT_RECEIVED)).toBeInTheDocument();

        // Another recipe is another purchase.
        rerender(<ShowcaseReelViewer {...reelProps({ items, selectedItemId: 'post-2' })} />);
        fireEvent.click(screen.getAllByRole('button', { name: /unlock for \$9\.00/i })[0]);
        expect(screen.getByRole('button', { name: /^pay [$₹]/i })).toBeEnabled();
        expect(screen.getByRole('button', { name: 'Use 900 credits' })).toBeEnabled();
        expect(screen.queryByText(PAYMENT_RECEIVED)).not.toBeInTheDocument();

        // Back on the bought post, its payment is still the one being waited on.
        rerender(<ShowcaseReelViewer {...reelProps({ items, selectedItemId: 'post-1' })} />);
        fireEvent.click(screen.getAllByRole('button', { name: /unlock for \$9\.00/i })[0]);
        expect(screen.getByText(PAYMENT_RECEIVED)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /^pay [$₹]/i })).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Use 900 credits' })).toBeDisabled();
      });

      it("starts no wait for a verify that answers after the reel's page has gone", async () => {
        authState.session = { access_token: 'token-at-click' };
        authState.credits = 1200;
        const fetchMock = stubCashCheckout(null);
        let failVerify: (reason: Error) => void = () => undefined;
        mockVerifyCheckout.mockImplementationOnce(() => new Promise((_resolve, reject) => {
          failVerify = reject;
        }));
        stubSheetThatPays();

        const { unmount } = renderPaidReel();
        fireEvent.click(screen.getAllByRole('button', { name: /unlock for \$9\.00/i })[0]);
        fireEvent.click(screen.getByRole('button', { name: /^pay [$₹]/i }));
        await waitFor(() => expect(mockVerifyCheckout).toHaveBeenCalledTimes(1));
        unmount();
        failVerify(new Error('Failed to fetch'));
        await new Promise((resolve) => setTimeout(resolve, 0));
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(mockGetSession).not.toHaveBeenCalled();
        // Only the reel's own access check on entry read the recipe.
        expect(fetchMock.mock.calls.filter(([input]) => String(input) === '/api/posts/post-1/resource-bundle')).toHaveLength(1);
      });
    });

    // An order answered 200 with a body that is not the order read as an empty object, and the
    // payment sheet opened with no order and no amount (review of the 2026-11-27 fix).
    it('opens no payment sheet when the order answers 200 with no order', async () => {
      authState.session = { access_token: 'token-1' };
      authState.credits = 1200;
      const opened = vi.fn();
      vi.stubGlobal('Razorpay', class {
        constructor() { opened(); }
        open() {}
        on() {}
      });
      stubRequests({
        '/api/posts/post-1/resource-bundle/order': () => new Response('<!DOCTYPE html><p>Busy</p>', { status: 200 }),
      });
      renderPaidReel();
      fireEvent.click(screen.getAllByRole('button', { name: /unlock for \$9\.00/i })[0]);
      fireEvent.click(screen.getByRole('button', { name: /^pay [$₹]/i }));

      expect(await screen.findByText('Failed to start checkout.')).toBeInTheDocument();
      expect(opened).not.toHaveBeenCalled();
    });

    it('reports a cash checkout to the funnel', async () => {
      authState.session = { access_token: 'token-1' };
      authState.credits = 1200;
      stubRequests({
        '/api/posts/post-1/resource-bundle/order': () => new Response(JSON.stringify({ error: 'Failed to start checkout.' }), { status: 500 }),
      });
      const funnel = listenForProductEvents();
      try {
        renderPaidReel();
        fireEvent.click(screen.getAllByRole('button', { name: /unlock for \$9\.00/i })[0]);
        fireEvent.click(screen.getByRole('button', { name: /^pay [$₹]/i }));

        await waitFor(() => {
          expect(funnel.heard.map(({ eventName }) => eventName)).toEqual(['recipe_checkout_started', 'recipe_checkout_failed']);
        });
        expect(funnel.heard[0].parameters).toEqual({ method: 'razorpay', post_id: 'post-1' });
      } finally {
        funnel.stop();
      }
    });
  });

  // A failed page left `hasMoreItems` true and loading ended, so the reel asked
  // again at once, and again, for as long as the request kept failing.
  describe('a page that fails to load', () => {
    it('stops asking on its own, says so, and asks again on Retry', () => {
      const onLoadMoreItems = vi.fn();
      const props = reelProps({
        items: [
          createShowcaseItem({ id: 'post-1', title: 'First Frame' }),
          createShowcaseItem({ id: 'post-2', title: 'Second Frame' }),
          createShowcaseItem({ id: 'post-3', title: 'Third Frame' }),
        ],
        hasMoreItems: true,
        onLoadMoreItems,
      });
      const { rerender } = render(<ShowcaseReelViewer {...props} />);
      // Three posts left: the reel asks for the next page.
      expect(onLoadMoreItems).toHaveBeenCalledTimes(1);

      // The host's request runs, then fails.
      rerender(<ShowcaseReelViewer {...props} isLoadingMoreItems />);
      rerender(<ShowcaseReelViewer {...props} loadMoreError="Could not load more posts." />);
      expect(onLoadMoreItems).toHaveBeenCalledTimes(1);

      const notice = screen.getByRole('alert');
      expect(notice).toHaveTextContent('Could not load more posts.');
      fireEvent.click(within(notice).getByRole('button', { name: 'Retry' }));
      expect(onLoadMoreItems).toHaveBeenCalledTimes(2);
    });
  });

  describe('feed events from the reel', () => {
    const twoRanked = [
      createShowcaseItem({ id: 'post-1', title: 'First Frame', recommendation: ranked('delivery-1', 0) }),
      createShowcaseItem({ id: 'post-2', title: 'Second Frame', recommendation: ranked('delivery-2', 1) }),
    ];
    const advance = async (ms: number) => {
      await act(async () => {
        vi.advanceTimersByTime(ms);
        await Promise.resolve();
      });
    };
    const drain = async () => {
      await act(async () => {
        await flushShowcaseFeedEvents();
      });
    };

    it('sends open for the post it opened on alone, and one impression per delivery', async () => {
      vi.useFakeTimers();
      const fetchMock = stubRequests();
      try {
        const props = reelProps({ items: twoRanked, accessToken: 'token-1', feedSessionId: 'session-1' });
        const { rerender, unmount } = render(<ShowcaseReelViewer {...props} />);
        await advance(1200);
        rerender(<ShowcaseReelViewer {...props} selectedItemId="post-2" />);
        await advance(1200);
        rerender(<ShowcaseReelViewer {...props} selectedItemId="post-1" />);
        await advance(1200);
        unmount();
        await drain();

        expect(sentFeedEvents(fetchMock).map(({ eventType, postId }) => `${eventType}:${postId}`)).toEqual([
          'open:post-1',
          'impression:post-1',
          'dwell:post-1',
          'impression:post-2',
          'dwell:post-2',
          'dwell:post-1',
        ]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('keeps timing the post on screen through a token refresh, a new session id and an earlier post leaving', async () => {
      vi.useFakeTimers();
      const fetchMock = stubRequests();
      try {
        const earlier = createShowcaseItem({ id: 'post-0', title: 'Earlier Frame', recommendation: ranked('delivery-0', 0) });
        const props = reelProps({
          items: [earlier, ...twoRanked],
          accessToken: 'token-1',
          feedSessionId: 'session-1',
        });
        const { rerender, unmount } = render(<ShowcaseReelViewer {...props} />);
        await advance(400);
        rerender(<ShowcaseReelViewer {...props} items={twoRanked} accessToken="token-2" feedSessionId="session-2" />);
        await advance(900);
        unmount();
        await drain();

        const events = sentFeedEvents(fetchMock);
        expect(events.map(({ eventType, postId }) => `${eventType}:${postId}`)).toEqual([
          'open:post-1',
          'impression:post-1',
          'dwell:post-1',
        ]);
        expect(events[2]).toMatchObject({ durationMs: 1300, feedSessionId: 'session-2' });
      } finally {
        vi.useRealTimers();
      }
    });

    it('files nothing for a post flicked past in under 250 ms', async () => {
      vi.useFakeTimers();
      const fetchMock = stubRequests();
      try {
        const props = reelProps({ items: twoRanked, accessToken: 'token-1', feedSessionId: 'session-1' });
        const { rerender, unmount } = render(<ShowcaseReelViewer {...props} />);
        await advance(1200);
        rerender(<ShowcaseReelViewer {...props} selectedItemId="post-2" />);
        await advance(100);
        unmount();
        await drain();

        expect(sentFeedEvents(fetchMock).map(({ eventType, postId }) => `${eventType}:${postId}`)).toEqual([
          'open:post-1',
          'impression:post-1',
          'dwell:post-1',
        ]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('reports the recipe opened once per delivery, however often it is opened', async () => {
      authState.session = { access_token: 'token-1' };
      authState.credits = 1200;
      const fetchMock = stubRequests();
      render(<ShowcaseReelViewer {...reelProps({
        items: [createShowcaseItem({ asset: paidAsset, recommendation: ranked('delivery-5', 3) })],
        accessToken: 'token-1',
        feedSessionId: 'session-1',
      })} />);

      const railButton = screen.getAllByRole('button', { name: /unlock for \$9\.00/i })[0];
      fireEvent.click(railButton);
      fireEvent.click(railButton);
      await drain();

      expect(sentFeedEvents(fetchMock).filter(({ eventType }) => eventType === 'resource_open')).toEqual([
        expect.objectContaining({
          postId: 'post-1',
          deliveryId: 'delivery-5',
          sourceSurface: 'showcase-reel',
          feedSessionId: 'session-1',
        }),
      ]);
    });
  });

  describe('views in the reel', () => {
    const POST_ONE = '11111111-1111-4111-8111-111111111111';
    const POST_TWO = '22222222-2222-4222-8222-222222222222';
    const advance = async (ms: number) => {
      await act(async () => {
        vi.advanceTimersByTime(ms);
        await Promise.resolve();
      });
    };
    const sentViews = async (fetchMock: ReturnType<typeof stubRequests>) => {
      await act(async () => {
        await flushPostViews();
      });
      return fetchMock.mock.calls
        .filter(([input]) => String(input) === '/api/showcase/views')
        .map(([, init]) => ({
          views: (JSON.parse(String((init as RequestInit).body)) as { views: unknown[] }).views,
          authorization: ((init as RequestInit).headers as Record<string, string>).Authorization ?? null,
        }));
    };

    beforeEach(() => {
      resetPostViewReporterForTests();
    });

    afterEach(() => {
      resetPostViewReporterForTests();
    });

    it('draws the views beside saves and comments, a count and not a control', () => {
      stubRequests();
      const { container } = render(<ShowcaseReelViewer {...reelProps({ items: [createShowcaseItem({ viewCount: 1_500 })] })} />);
      const views = container.querySelector<HTMLElement>('[data-post-view-count]')!;
      expect(views).not.toBeNull();
      expect(views.querySelector('svg.lucide-eye')).not.toBeNull();
      expect(views.querySelector('span[aria-hidden="true"]')).toHaveTextContent('1.5K');
      expect(within(views).getByText('1,500 views')).toHaveClass('sr-only');
      expect(views.closest('button, a')).toBeNull();
      expect(views.querySelector('button, a, [tabindex]')).toBeNull();

      const comments = screen.getByRole('button', { name: 'Show comments on Campaign Frame (0)' });
      expect(comments.compareDocumentPosition(views) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(comments.nextElementSibling).toBe(views);
    });

    // A phone's row has no room for another tile beside Save, Comment, Share, Recipe and Remix: there
    // the count is in Details' header, and the rail's from 640px up.
    it('draws the count in the rail from 640px up, and in Details’ header on a phone', () => {
      stubRequests();
      const { container } = render(<ShowcaseReelViewer {...reelProps({ items: [createShowcaseItem({ viewCount: 1_500 })] })} />);
      const [railViews, headerViews] = Array.from(container.querySelectorAll<HTMLElement>('[data-post-view-count]'));
      expect(railViews.closest('[data-reel-rail]')).not.toBeNull();
      expect(railViews).toHaveClass('hidden', 'sm:inline-flex');
      const detailsHeader = container.querySelector('[data-reel-scroll-region="details"]')!.firstElementChild!;
      expect(detailsHeader).toContainElement(headerViews);
      expect(headerViews).toHaveClass('sm:hidden');
      expect(within(headerViews).getByText('1,500 views')).toHaveClass('sr-only');
    });

    // The tiles sit in a box centred by auto margins, which give way once the tiles overflow, so they
    // start at the edge the rail scrolls from: centred with justify-content, the first were out of
    // reach on a phone. And the rail stays a scroll container on a laptop too: `lg:overflow-visible`
    // gave its column a minimum height, which made the grid's row taller than a short window.
    it('lays the rail out to scroll from its start where its tiles do not fit, never growing the grid', () => {
      stubRequests();
      const { container } = render(<ShowcaseReelViewer {...reelProps({ items: [createShowcaseItem({ viewCount: 1_500, asset: paidAsset })] })} />);
      const tiles = container.querySelector<HTMLElement>('[data-reel-rail]')!;
      expect(tiles).toHaveClass('m-auto', 'shrink-0');
      const rail = tiles.parentElement!;
      expect(rail.tagName).toBe('ASIDE');
      expect(rail).not.toHaveClass('justify-center');
      expect(rail).toHaveClass('overflow-x-auto', 'hide-scrollbar');
      expect(rail.className).not.toMatch(/lg:overflow-visible/);
      expect(within(tiles).getByRole('button', { name: /^Save / })).toBeInTheDocument();
    });

    it('draws none at 0, and none on a post that is not public', () => {
      stubRequests();
      const { container, rerender } = render(<ShowcaseReelViewer {...reelProps({ items: [createShowcaseItem({ viewCount: 0 })] })} />);
      expect(container.querySelector('[data-post-view-count]')).toBeNull();

      rerender(<ShowcaseReelViewer {...reelProps({ items: [createShowcaseItem({ viewCount: 40, visibility: 'unlisted' })] })} />);
      expect(container.querySelector('[data-post-view-count]')).toBeNull();
    });

    it('reports each post a second on screen, ranked or not, with the reader’s session', async () => {
      vi.useFakeTimers();
      authState.session = { access_token: 'reader-token' };
      authState.user = { id: 'reader-1' };
      const fetchMock = stubRequests();
      try {
        const items = [
          createShowcaseItem({ id: POST_ONE, title: 'First Frame' }),
          createShowcaseItem({ id: POST_TWO, title: 'Second Frame', recommendation: ranked('delivery-2', 1) }),
        ];
        const props = reelProps({ items, selectedItemId: POST_ONE });
        const { rerender, unmount } = render(<ShowcaseReelViewer {...props} />);
        await advance(999);
        expect(await sentViews(fetchMock)).toEqual([]);
        await advance(1);
        rerender(<ShowcaseReelViewer {...props} selectedItemId={POST_TWO} />);
        await advance(1_000);
        unmount();

        expect((await sentViews(fetchMock)).flatMap((request) => request.views)).toEqual([
          { postId: POST_ONE, surface: 'reel' },
          { postId: POST_TWO, surface: 'reel' },
        ]);
        expect((await sentViews(fetchMock)).every((request) => request.authorization === 'Bearer reader-token')).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });

    it('reports nothing for a post flicked past, the reader’s own, or one that is not public', async () => {
      vi.useFakeTimers();
      authState.session = { access_token: 'reader-token' };
      authState.user = { id: 'reader-1' };
      const fetchMock = stubRequests();
      try {
        const own = createShowcaseItem({ id: POST_ONE, creator: { id: 'reader-1', username: 'reader', name: 'Reader', avatar: null } });
        const unlisted = createShowcaseItem({ id: POST_TWO, visibility: 'unlisted' });
        const props = reelProps({ items: [own, unlisted], selectedItemId: POST_ONE });
        const { rerender, unmount } = render(<ShowcaseReelViewer {...props} />);
        await advance(1_500);
        rerender(<ShowcaseReelViewer {...props} selectedItemId={POST_TWO} />);
        await advance(1_500);
        unmount();
        expect(await sentViews(fetchMock)).toEqual([]);
      } finally {
        vi.useRealTimers();
      }
    });

    it('counts no second while the page is hidden, and a whole one once it is back', async () => {
      vi.useFakeTimers();
      authState.session = { access_token: 'reader-token' };
      authState.user = { id: 'reader-1' };
      const fetchMock = stubRequests();
      const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
      try {
        render(<ShowcaseReelViewer {...reelProps({ items: [createShowcaseItem({ id: POST_ONE })], selectedItemId: POST_ONE })} />);
        await advance(500);
        visibility.mockReturnValue('hidden');
        act(() => { document.dispatchEvent(new Event('visibilitychange')); });
        await advance(5_000);
        expect(await sentViews(fetchMock)).toEqual([]);

        visibility.mockReturnValue('visible');
        act(() => { document.dispatchEvent(new Event('visibilitychange')); });
        await advance(999);
        expect(await sentViews(fetchMock)).toEqual([]);
        await advance(1);
        expect((await sentViews(fetchMock)).flatMap((request) => request.views)).toEqual([{ postId: POST_ONE, surface: 'reel' }]);
      } finally {
        visibility.mockRestore();
        vi.useRealTimers();
      }
    });

    it('sends a view again on the next look when its send failed, as the page comes back', async () => {
      vi.useFakeTimers();
      let viewStatus = 503;
      const fetchMock = stubRequests({ '/api/showcase/views': () => new Response(null, { status: viewStatus }) });
      const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
      try {
        render(<ShowcaseReelViewer {...reelProps({ items: [createShowcaseItem({ id: POST_ONE })], selectedItemId: POST_ONE })} />);
        await advance(1_000);
        expect(await sentViews(fetchMock)).toHaveLength(1);

        viewStatus = 204;
        visibility.mockReturnValue('hidden');
        act(() => { document.dispatchEvent(new Event('visibilitychange')); });
        visibility.mockReturnValue('visible');
        act(() => { document.dispatchEvent(new Event('visibilitychange')); });
        await advance(1_000);
        expect((await sentViews(fetchMock)).flatMap((request) => request.views)).toEqual([
          { postId: POST_ONE, surface: 'reel' },
          { postId: POST_ONE, surface: 'reel' },
        ]);

        // Answered: the next look sends nothing more today.
        visibility.mockReturnValue('hidden');
        act(() => { document.dispatchEvent(new Event('visibilitychange')); });
        visibility.mockReturnValue('visible');
        act(() => { document.dispatchEvent(new Event('visibilitychange')); });
        await advance(1_000);
        expect(await sentViews(fetchMock)).toHaveLength(2);
      } finally {
        visibility.mockRestore();
        vi.useRealTimers();
      }
    });

    it('holds a view seen while the session is read, and sends it as the reader’s', async () => {
      vi.useFakeTimers();
      authState.isLoading = true;
      const fetchMock = stubRequests();
      try {
        const props = reelProps({ items: [createShowcaseItem({ id: POST_ONE })], selectedItemId: POST_ONE });
        const { rerender, unmount } = render(<ShowcaseReelViewer {...props} />);
        await advance(1_500);
        expect(await sentViews(fetchMock)).toEqual([]);

        authState.isLoading = false;
        authState.session = { access_token: 'reader-token' };
        authState.user = { id: 'reader-1' };
        rerender(<ShowcaseReelViewer {...props} />);
        unmount();
        expect(await sentViews(fetchMock)).toEqual([
          { views: [{ postId: POST_ONE, surface: 'reel' }], authorization: 'Bearer reader-token' },
        ]);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('the details panel', () => {
    const details = (container: HTMLElement) => container.querySelector('[data-reel-scroll-region="details"]') as HTMLElement;
    const prompt = 'A creator-style product shot by a bright window.';

    it('prints the body and the prompt once each', () => {
      const { container } = render(<ShowcaseReelViewer {...reelProps({
        items: [createShowcaseItem({ body: 'A caption from the creator.' })],
      })} />);

      expect(within(details(container)).getAllByText('A caption from the creator.')).toHaveLength(1);
      expect(within(details(container)).getAllByText(prompt)).toHaveLength(1);
    });

    it('prints the prompt once when the post has no body', () => {
      const { container } = render(<ShowcaseReelViewer {...reelProps()} />);

      expect(within(details(container)).getAllByText(prompt)).toHaveLength(1);
    });

    // Beside Image and Video, as the post page and the app name it; it read "Tip / note".
    it('labels a text post Text', () => {
      const { container } = render(<ShowcaseReelViewer {...reelProps({
        items: [createShowcaseItem({
          postFormat: 'text',
          category: 'text',
          mediaUrl: null,
          mediaKind: null,
          prompt: '',
          body: 'Open with tension.',
        })],
      })} />);

      expect(within(details(container)).getByText('Text')).toBeInTheDocument();
      expect(container.textContent).not.toContain('Tip / note');
    });

    it('copies the prompt it shows', async () => {
      const writeText = vi.fn(async () => undefined);
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
      try {
        render(<ShowcaseReelViewer {...reelProps()} />);

        fireEvent.click(screen.getByRole('button', { name: 'Copy the prompt' }));

        expect(writeText).toHaveBeenCalledWith(prompt);
        expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
      } finally {
        Reflect.deleteProperty(navigator, 'clipboard');
      }
    });
  });

  // A `?post=` link to a post outside the loaded pages opened nothing while
  // it was read, and nothing at all when the post was gone.
  describe('a linked post that is not in the list', () => {
    const missing = (overrides: Partial<ReelProps>) => reelProps({ selectedItemId: 'post-gone', ...overrides });

    it('opens on the read while it runs', () => {
      render(<ShowcaseReelViewer {...missing({ selectedItemStatus: 'loading' })} />);

      expect(screen.getByRole('dialog', { name: 'Explore reel viewer' })).toBeInTheDocument();
      expect(screen.getByRole('status')).toHaveTextContent('Loading post');
    });

    it("says a deleted or hidden post isn't available, and goes back to where it came from", () => {
      const props = missing({ selectedItemStatus: 'unavailable', originLabel: 'Creator' });
      render(<ShowcaseReelViewer {...props} />);

      expect(screen.getByRole('heading', { name: /this post isn.t available/i })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Back to Creator' }));
      expect(props.onClose).toHaveBeenCalledTimes(1);
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(props.onClose).toHaveBeenCalledTimes(2);
    });

    it('offers Try again when the read failed', () => {
      const onRetrySelectedItem = vi.fn();
      render(<ShowcaseReelViewer {...missing({ selectedItemStatus: 'failed', onRetrySelectedItem })} />);

      expect(screen.getByRole('heading', { name: /couldn.t load this post/i })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(onRetrySelectedItem).toHaveBeenCalledTimes(1);
    });

    it('draws nothing for a post it was told nothing about', () => {
      const { container } = render(<ShowcaseReelViewer {...missing({})} />);

      expect(container).toBeEmptyDOMElement();
    });
  });
});
