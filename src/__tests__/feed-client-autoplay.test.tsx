import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import FeedClient, { forgetFeedRemovalsForTests } from '@/app/feed/FeedClient';
import { readFeedOverlayCount } from '@/components/inline-video/feed-overlay';
import { clearShowcaseClientCacheForTests } from '@/lib/showcase-client-cache';
import type { ShowcaseFeedItem, ShowcaseFeedPage, ShowcaseMediaItem } from '@/lib/showcase';

// One router for every render: a new object per render would hand the feed
// new callbacks each time.
const router = vi.hoisted(() => ({ push: vi.fn(), prefetch: vi.fn() }));
/** How many times each feed card's carousel has been drawn, by title. */
const feedCarouselRenders = vi.hoisted(() => new Map<string, number>());

vi.mock('@/components/AuthProvider', () => ({
    useAuth: () => ({ session: null, user: null, isLoading: false }),
}));

vi.mock('next/navigation', () => ({
    useRouter: () => router,
}));

vi.mock('@/components/navigation-progress-state', () => ({
    publishNavigationStart: () => undefined,
}));

// The carousel as what the feed asks of it: whether this clip is the one that
// plays, and the press that opens the lightbox. Its own guards (reduced
// motion, Save-Data, the 45% in-view rule) are its tests' to hold.
vi.mock('@/app/showcase/ShowcaseMediaCarousel', () => ({
    default: ({ mode = 'feed', title, autoPlayVideo, onOpen }: {
        mode?: string;
        title: string;
        autoPlayVideo?: boolean;
        onOpen?: (mediaIndex: number) => void;
    }) => {
        if (mode === 'feed') feedCarouselRenders.set(title, (feedCarouselRenders.get(title) ?? 0) + 1);
        return (
            <div data-carousel-mode={mode} data-autoplay={String(autoPlayVideo === true)}>
                {onOpen ? <button type="button" onClick={() => onOpen(0)}>{`Open ${title}`}</button> : null}
            </div>
        );
    },
}));

class RecordingIntersectionObserver {
    static instances: RecordingIntersectionObserver[] = [];
    readonly observed = new Set<Element>();

    constructor(
        readonly callback: IntersectionObserverCallback,
        readonly options?: IntersectionObserverInit
    ) {
        RecordingIntersectionObserver.instances.push(this);
    }

    observe(target: Element) {
        this.observed.add(target);
    }

    unobserve(target: Element) {
        this.observed.delete(target);
    }

    disconnect() {
        this.observed.clear();
    }

    takeRecords() {
        return [];
    }
}

/** A desktop with a mouse (`(hover: none)` false) or a phone. */
function stubPointer({ hover }: { hover: boolean }) {
    vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
        matches: query === '(hover: none)' ? !hover : false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
    })));
}

function post(id: string, title: string, cover: Partial<ShowcaseMediaItem>): ShowcaseFeedItem {
    const media = {
        id: `${id}-media`,
        url: `https://cdn.example.test/${id}.mp4`,
        feedStreamUrl: `https://cdn.example.test/${id}.teaser.mp4`,
        previewUrl: `https://cdn.example.test/${id}.poster.webp`,
        mediaKind: 'video',
        contentType: 'video/mp4',
        originalName: null,
        width: 1080,
        height: 1920,
        durationSeconds: 33,
        sortOrder: 0,
        ...cover,
    } as ShowcaseMediaItem;
    return {
        id,
        mediaUrl: media.url,
        mediaKind: media.mediaKind,
        mediaItems: [media],
        model: 'Kling',
        title,
        prompt: `${title} prompt`,
        body: '',
        category: media.mediaKind,
        postFormat: 'media',
        saveCount: 0,
        remixCount: 0,
        commentCount: 0,
        createdAt: '2026-12-01T00:00:00.000Z',
        creator: { id: 'creator-1', username: 'creator', name: 'Creator', avatar: null },
        isSaved: false,
        sourceKind: 'magicbooklet',
        sourceTool: null,
        generationId: `gen-${id}`,
        asset: null,
        canRemix: false,
    } as ShowcaseFeedItem;
}

// Two clips that can play, a picture between them, and a clip the server
// left poster-only: only the first two take the playing turn.
const feed = {
    items: [
        post('clip-one', 'First clip', {}),
        post('still-two', 'A still', {
            url: 'https://cdn.example.test/still-two.png',
            feedStreamUrl: undefined,
            mediaKind: 'image',
            contentType: 'image/png',
        }),
        post('clip-three', 'Third clip', {}),
        post('poster-four', 'Poster-only clip', { feedStreamUrl: null }),
    ],
    pageInfo: { hasMore: false, nextOffset: null },
    feedSessionId: 'ranked-session',
} as ShowcaseFeedPage;

function feedCarousel(postId: string) {
    const carousel = document.querySelector(`[data-showcase-post-id="${postId}"] [data-carousel-mode="feed"]`);
    expect(carousel, `${postId} draws its media`).not.toBeNull();
    return carousel!;
}

/** The frame the card hands the feed: the wrapper around its media. */
function mediaFrame(postId: string) {
    return feedCarousel(postId).closest('[data-feed-card-inert]')!;
}

/** The posts whose card is told to play its clip. */
function playingPosts() {
    return Array.from(document.querySelectorAll('[data-carousel-mode="feed"][data-autoplay="true"]'))
        .map((carousel) => carousel.closest('[data-showcase-post-id]')?.getAttribute('data-showcase-post-id'));
}

/** The one observer that measures every card's clip (one per tenth in view). */
function clipObserver() {
    const observers = RecordingIntersectionObserver.instances.filter((observer) => (
        Array.isArray(observer.options?.threshold) && observer.options.threshold.length === 11
    ));
    expect(observers, 'the feed measures its clips with one observer').toHaveLength(1);
    return observers[0];
}

/** The browser reporting each card's share of the screen as it crosses a step. */
function reportShares(shares: Record<string, number>) {
    const observer = clipObserver();
    act(() => {
        observer.callback(
            Object.entries(shares).map(([postId, ratio]) => ({
                target: mediaFrame(postId),
                isIntersecting: ratio > 0,
                intersectionRatio: ratio,
            }) as unknown as IntersectionObserverEntry),
            observer as unknown as IntersectionObserver
        );
    });
}

describe('FeedClient plays the clip most in view', () => {
    beforeEach(() => {
        RecordingIntersectionObserver.instances = [];
        vi.stubGlobal('IntersectionObserver', RecordingIntersectionObserver);
        // The feed's reads never answer, so nothing but the test changes the page.
        vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => undefined)));
        window.history.replaceState(null, '', '/');
        clearShowcaseClientCacheForTests();
        forgetFeedRemovalsForTests();
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
        clearShowcaseClientCacheForTests();
        forgetFeedRemovalsForTests();
    });

    it.each([
        { device: 'a desktop with a mouse', hover: true },
        { device: 'a phone', hover: false },
    ])('plays one clip by itself on $device, the one most in view', ({ hover }) => {
        stubPointer({ hover });
        render(<FeedClient initialFeed={feed} initialChipId="for-you" />);

        // Only a card whose cover can stream hands its frame over.
        expect(clipObserver().observed).toEqual(new Set([mediaFrame('clip-one'), mediaFrame('clip-three')]));
        expect(playingPosts()).toEqual([]);

        reportShares({ 'clip-one': 0.4, 'clip-three': 0.9 });
        expect(playingPosts()).toEqual(['clip-three']);

        // Scrolled back up: the first clip is now the one most in view.
        reportShares({ 'clip-one': 1 });
        expect(playingPosts()).toEqual(['clip-one']);

        // Both wholly on screen: the clip already playing goes on.
        reportShares({ 'clip-three': 1 });
        expect(playingPosts()).toEqual(['clip-one']);

        reportShares({ 'clip-one': 0, 'clip-three': 0 });
        expect(playingPosts()).toEqual([]);
    });

    it('counts a post opened over the feed, drawing again only the card whose clip stops', () => {
        stubPointer({ hover: true });
        render(<FeedClient initialFeed={feed} initialChipId="for-you" />);
        reportShares({ 'clip-one': 1, 'clip-three': 0.3 });
        const overlaysBefore = readFeedOverlayCount();
        const rendersBefore = new Map(feedCarouselRenders);

        fireEvent.click(screen.getByRole('button', { name: 'Open First clip' }));
        // A carousel holding a viewer's press reads the count itself; no other card is drawn again for it.
        expect(readFeedOverlayCount()).toBe(overlaysBefore + 1);
        const redrawn = [...feedCarouselRenders]
            .filter(([title, count]) => count !== rendersBefore.get(title))
            .map(([title]) => title);
        expect(redrawn).toEqual(['First clip']);
    });

    it('plays no card while the lightbox is open over the feed', () => {
        stubPointer({ hover: true });
        render(<FeedClient initialFeed={feed} initialChipId="for-you" />);
        reportShares({ 'clip-one': 1, 'clip-three': 0.3 });
        expect(playingPosts()).toEqual(['clip-one']);

        fireEvent.click(screen.getByRole('button', { name: 'Open First clip' }));
        expect(screen.getByTestId('feed-media-lightbox')).toBeInTheDocument();
        expect(playingPosts()).toEqual([]);

        // Scrolling under the lightbox changes which clip is due, not that none plays.
        reportShares({ 'clip-one': 0.2, 'clip-three': 1 });
        expect(playingPosts()).toEqual([]);

        fireEvent.click(screen.getByRole('button', { name: 'Close media' }));
        expect(screen.queryByTestId('feed-media-lightbox')).not.toBeInTheDocument();
        expect(playingPosts()).toEqual(['clip-three']);
    });
});
