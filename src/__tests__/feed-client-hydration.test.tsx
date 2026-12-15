import { act, cleanup, render } from '@testing-library/react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import FeedClient from '@/app/feed/FeedClient';
import { resetPostViewReporterForTests } from '@/app/showcase/post-view-reporter';
import { relativeTimeLabelsInstant } from '@/lib/post-feed-presentation';
import { clearShowcaseClientCacheForTests } from '@/lib/showcase-client-cache';
import type { ShowcaseFeedItem, ShowcaseFeedPage } from '@/lib/showcase';

// The signed-out `/` is a page cached for up to 15 minutes, and React hydrates it whenever a
// visitor comes. Its cards' ages were read from the browser's clock while React took over the
// server's HTML: a post drawn "now" by the server was "15m" in the browser, and the hydration failed
// (React's #418 on Home's first load, seen on 2026-12-14).

vi.mock('@/components/AuthProvider', () => ({
    useAuth: () => ({ session: null, user: null, isLoading: true }),
}));

vi.mock('next/navigation', () => ({
    useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock('@/components/navigation-progress-state', () => ({
    publishNavigationStart: vi.fn(),
}));

// The card draws its age as `· <label>` (FeedPostCard), from the card FeedClient builds.
vi.mock('@/app/feed/FeedPostCard', () => ({
    default: ({ card }: { card: { id: string; timeLabel: string } }) => (
        <article data-card={card.id}>{`· ${card.timeLabel}`}</article>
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
