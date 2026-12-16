import { act, cleanup, render } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import FeedClient from '@/app/feed/FeedClient';
import { resetPostViewReporterForTests } from '@/app/showcase/post-view-reporter';
import { getFeedChip } from '@/lib/post-feed-chips';
import { relativeTimeLabelsInstant } from '@/lib/post-feed-presentation';
import {
    buildShowcaseClientCacheKey,
    clearShowcaseClientCacheForTests,
    writeShowcaseClientSnapshot,
} from '@/lib/showcase-client-cache';
import type { ShowcaseFeedItem, ShowcaseFeedPage } from '@/lib/showcase';

// The signed-out `/` is a page cached for up to 15 minutes, and React hydrates it whenever a
// visitor comes. Its cards' ages were read from the browser's clock while React took over the
// server's HTML: a post drawn "now" by the server was "15m" in the browser, and the hydration failed
// (React's #418 on Home's first load, seen on 2026-12-14). So did a lane the tab had kept longer
// than the server's page one (review of #1098): the browser drew it in the server's page's place.

type TestAuth = { session: { access_token: string } | null; user: { id: string } | null; isLoading: boolean };
const SIGNED_OUT: TestAuth = { session: null, user: null, isLoading: true };
const READER_ID = 'reader-1';
const SIGNED_IN: TestAuth = { session: { access_token: 'reader-token' }, user: { id: READER_ID }, isLoading: false };
const auth = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/components/AuthProvider', () => ({
    useAuth: () => auth.current,
}));

vi.mock('next/navigation', () => ({
    useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock('@/components/navigation-progress-state', () => ({
    publishNavigationStart: vi.fn(),
}));

// The card draws its age as `· <label>` (FeedPostCard), from the card FeedClient builds, and
// whether its heart is filled.
vi.mock('@/app/feed/FeedPostCard', () => ({
    default: ({ card, isSaved }: { card: { id: string; timeLabel: string }; isSaved: boolean }) => (
        <article data-card={card.id} data-saved={isSaved ? 'yes' : 'no'}>{`· ${card.timeLabel}`}</article>
    ),
}));

const MINUTE = 60_000;
/** When the server drew the page. */
const SERVER_TIME = Date.parse('2026-12-14T10:00:00.000Z');
/** When the visitor's browser takes the page over: the end of its cache window. */
const VISIT_TIME = SERVER_TIME + 15 * MINUTE;

function post(id: string, ageMs: number): ShowcaseFeedItem {
    return {
        id,
        mediaUrl: null,
        mediaKind: null,
        model: 'external',
        title: `A note ${id}`,
        prompt: '',
        body: 'A note.',
        category: 'text',
        postFormat: 'text',
        saveCount: 0,
        remixCount: 0,
        commentCount: 0,
        createdAt: new Date(SERVER_TIME - ageMs).toISOString(),
        creator: { id: 'creator-1', username: 'creator', name: 'Creator', avatar: null },
        sourceKind: 'external',
        sourceTool: null,
        generationId: null,
        asset: null,
        canRemix: false,
    } as ShowcaseFeedItem;
}

// Twenty seconds old ("now") and forty minutes old ("40m") when the server drew them.
const feed = {
    items: [post('11111111-1111-4111-8111-111111111111', 20_000), post('22222222-2222-4222-8222-222222222222', 40 * MINUTE)],
    pageInfo: { hasMore: false, nextOffset: null },
} as ShowcaseFeedPage;

const RENDERED_AT = relativeTimeLabelsInstant(feed.items.map((item) => item.createdAt), SERVER_TIME);

function ages(container: HTMLElement) {
    return Array.from(container.querySelectorAll('article[data-card]'), (card) => card.textContent);
}

describe('FeedClient hydrating a cached page', () => {
    beforeEach(() => {
        auth.current = SIGNED_OUT;
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(SERVER_TIME);
        clearShowcaseClientCacheForTests();
        resetPostViewReporterForTests();
        vi.stubGlobal('IntersectionObserver', class {
            observe() {}
            unobserve() {}
            disconnect() {}
            takeRecords() { return []; }
        });
        // The feed's own reads never answer, so nothing but the clock changes the page.
        vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    });

    afterEach(() => {
        cleanup();
        resetPostViewReporterForTests();
        clearShowcaseClientCacheForTests();
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('takes over the server\'s HTML fifteen minutes later without a mismatch, then draws the browser\'s ages', async () => {
        const page = <FeedClient initialFeed={feed} initialChipId="for-you" renderedAt={RENDERED_AT} />;
        const container = document.createElement('div');
        container.innerHTML = renderToString(page);
        document.body.appendChild(container);
        expect(ages(container)).toEqual(['· now', '· 40m']);

        vi.setSystemTime(VISIT_TIME);
        const recoverableErrors: unknown[] = [];
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        let root: ReturnType<typeof hydrateRoot> | null = null;
        await act(async () => {
            root = hydrateRoot(container, page, { onRecoverableError: (error) => recoverableErrors.push(error) });
        });

        expect(recoverableErrors).toEqual([]);
        expect(consoleError.mock.calls.filter((call) => /hydrat|didn't match/i.test(String(call[0])))).toEqual([]);
        expect(ages(container)).toEqual(['· 15m', '· 55m']);

        await act(async () => {
            root?.unmount();
        });
        container.remove();
    });

    it('draws a lane it renders itself at the browser\'s clock from its first frame', () => {
        vi.setSystemTime(VISIT_TIME);

        const { container } = render(<FeedClient initialFeed={feed} initialChipId="for-you" renderedAt={RENDERED_AT} />);

        expect(ages(container)).toEqual(['· 15m', '· 55m']);
    });
});

describe('FeedClient hydrating a page whose lane the tab kept longer', () => {
    const forYou = getFeedChip('for-you');
    function laneKey(viewerId: string | null) {
        return buildShowcaseClientCacheKey({
            surface: 'home-feed',
            viewerId,
            category: forYou.category,
            sort: forYou.sort,
            tool: null,
            unlock: forYou.unlock,
            resource: 'all',
        });
    }
    const thirdPost = post('33333333-3333-4333-8333-333333333333', 2 * 60 * MINUTE);
    const keptIds = [...feed.items.map((item) => item.id), thirdPost.id];

    /** The reader had paged on before leaving: the tab keeps the server's two posts and one more. */
    function keepLongerLane(viewerId: string | null = null) {
        writeShowcaseClientSnapshot(laneKey(viewerId), {
            feed: { ...feed, items: [...feed.items, thirdPost], feedSessionId: 'kept-session' },
            renderedItemCount: 3,
            // None saved when kept.
            savedItemIds: [],
        });
    }

    function cardIds(container: HTMLElement) {
        return Array.from(container.querySelectorAll('article[data-card]'), (card) => card.getAttribute('data-card'));
    }

    function savedCardIds(container: HTMLElement) {
        return Array.from(container.querySelectorAll('article[data-saved="yes"]'), (card) => card.getAttribute('data-card'));
    }

    /**
     * The reader saved the kept lane's third post on its own page after the lane was kept: the
     * server says so, the kept copy does not. Every other read stays unanswered.
     */
    function answerSavedStateWithThirdPost() {
        const savedStateRequests: string[][] = [];
        vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
            const url = new URL(String(input), 'http://localhost');
            if (url.pathname !== '/api/showcase/saved-state') return new Promise(() => undefined);
            savedStateRequests.push((url.searchParams.get('ids') ?? '').split(','));
            return Promise.resolve({ ok: true, json: async () => [thirdPost.id] });
        }));
        return savedStateRequests;
    }

    /** Lets the saved-state read's answer land. */
    async function settleReads() {
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
    }

    beforeEach(() => {
        auth.current = SIGNED_OUT;
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(SERVER_TIME);
        clearShowcaseClientCacheForTests();
        resetPostViewReporterForTests();
        vi.stubGlobal('IntersectionObserver', class {
            observe() {}
            unobserve() {}
            disconnect() {}
            takeRecords() { return []; }
        });
        vi.stubGlobal('fetch', vi.fn(() => new Promise(() => undefined)));
    });

    afterEach(() => {
        cleanup();
        resetPostViewReporterForTests();
        clearShowcaseClientCacheForTests();
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('takes over the server\'s page one as drawn, then draws the kept lane, asking for nothing', async () => {
        const page = <FeedClient initialFeed={feed} initialChipId="for-you" renderedAt={RENDERED_AT} />;
        const container = document.createElement('div');
        container.innerHTML = renderToString(page);
        document.body.appendChild(container);
        const serverIds = feed.items.map((item) => item.id);
        expect(cardIds(container)).toEqual(serverIds);

        // The page loaded again by its address, the lane kept from before: a new document.
        keepLongerLane();
        const recoverableErrors: unknown[] = [];
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        let root: ReturnType<typeof hydrateRoot> | null = null;
        await act(async () => {
            root = hydrateRoot(container, page, { onRecoverableError: (error) => recoverableErrors.push(error) });
        });

        expect(recoverableErrors).toEqual([]);
        expect(consoleError.mock.calls.filter((call) => /hydrat|didn't match/i.test(String(call[0])))).toEqual([]);
        expect(cardIds(container)).toEqual([...serverIds, thirdPost.id]);
        // The kept lane carries its session: the guest's own page one is not asked for over it.
        expect(fetch).not.toHaveBeenCalled();

        await act(async () => {
            root?.unmount();
        });
        container.remove();
    });

    it('draws the kept lane from its first render when the feed mounts in the browser', () => {
        keepLongerLane();

        const { container } = render(<FeedClient initialFeed={feed} initialChipId="for-you" renderedAt={RENDERED_AT} />);

        expect(cardIds(container)).toEqual([...feed.items.map((item) => item.id), thirdPost.id]);
        expect(fetch).not.toHaveBeenCalled();
    });

    // The kept copy's hearts are as old as the copy, so the server is asked which of its posts the
    // reader has saved, as it was while the kept lane was the feed's seed (re-review of #1098).
    it('asks the server, once, which of the kept lane\'s posts the reader saved when it is drawn over the server\'s page', async () => {
        auth.current = SIGNED_IN;
        const savedStateRequests = answerSavedStateWithThirdPost();
        const page = <FeedClient initialFeed={feed} initialChipId="for-you" renderedAt={RENDERED_AT} />;
        const container = document.createElement('div');
        container.innerHTML = renderToString(page);
        document.body.appendChild(container);

        keepLongerLane(READER_ID);
        const recoverableErrors: unknown[] = [];
        let root: ReturnType<typeof hydrateRoot> | null = null;
        await act(async () => {
            root = hydrateRoot(container, page, { onRecoverableError: (error) => recoverableErrors.push(error) });
        });
        await settleReads();

        expect(recoverableErrors).toEqual([]);
        expect(cardIds(container)).toEqual(keptIds);
        expect(savedStateRequests).toEqual([keptIds]);
        expect(savedCardIds(container)).toEqual([thirdPost.id]);

        await act(async () => {
            root?.unmount();
        });
        container.remove();
    });

    it('asks the server which of the kept lane\'s posts the reader saved when the feed mounts in the browser on it', async () => {
        auth.current = SIGNED_IN;
        const savedStateRequests = answerSavedStateWithThirdPost();
        keepLongerLane(READER_ID);

        const { container } = render(<FeedClient initialFeed={feed} initialChipId="for-you" renderedAt={RENDERED_AT} />);
        await settleReads();

        expect(cardIds(container)).toEqual(keptIds);
        expect(savedStateRequests).toEqual([keptIds]);
        expect(savedCardIds(container)).toEqual([thirdPost.id]);
    });
});
