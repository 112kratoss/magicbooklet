import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    coverPlaysInFeed,
    pickMostVisibleVideoTile,
    useMostVisibleVideoTile,
    VIDEO_TILE_VISIBILITY_STEPS,
    type VideoTileVisibility,
} from '@/app/showcase/use-most-visible-video-tile';
import type { ShowcaseMediaItem } from '@/lib/showcase';

/** A frame in the page, in the order the feed draws it. */
function frame(id: string) {
    const element = document.createElement('div');
    element.dataset.frame = id;
    document.body.append(element);
    return element;
}

function tiles(...entries: Array<[Element, string, number]>) {
    return new Map<Element, VideoTileVisibility>(entries.map(([element, id, ratio]) => [element, { id, ratio }]));
}

class FakeIntersectionObserver {
    static instances: FakeIntersectionObserver[] = [];
    readonly observed = new Set<Element>();
    disconnected = false;

    constructor(
        readonly callback: IntersectionObserverCallback,
        readonly options?: IntersectionObserverInit
    ) {
        FakeIntersectionObserver.instances.push(this);
    }

    observe(target: Element) {
        this.observed.add(target);
    }

    unobserve(target: Element) {
        this.observed.delete(target);
    }

    disconnect() {
        this.disconnected = true;
        this.observed.clear();
    }

    takeRecords() {
        return [];
    }

    /** The browser reporting frames crossing a step: each share as it now is. */
    report(...shares: Array<[Element, number]>) {
        act(() => {
            this.callback(
                shares.map(([target, ratio]) => ({
                    target,
                    isIntersecting: ratio > 0,
                    intersectionRatio: ratio,
                }) as unknown as IntersectionObserverEntry),
                this as unknown as IntersectionObserver
            );
        });
    }
}

function liveObserver() {
    const observer = FakeIntersectionObserver.instances.at(-1);
    expect(observer, 'the hook watches the frames').toBeDefined();
    expect(observer!.disconnected).toBe(false);
    return observer!;
}

beforeEach(() => {
    FakeIntersectionObserver.instances = [];
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
});

afterEach(() => {
    vi.unstubAllGlobals();
    document.body.replaceChildren();
});

describe('pickMostVisibleVideoTile', () => {
    it('picks the frame most in view, and none while nothing is', () => {
        const first = frame('first');
        const second = frame('second');

        expect(pickMostVisibleVideoTile(new Map(), null)).toBeNull();
        expect(pickMostVisibleVideoTile(tiles([first, 'first', 0], [second, 'second', 0]), null)).toBeNull();
        expect(pickMostVisibleVideoTile(tiles([first, 'first', 0.3], [second, 'second', 0.8]), null)).toBe('second');
    });

    it('keeps the playing frame on a tie, wherever it sits', () => {
        const first = frame('first');
        const second = frame('second');

        // Two cards wholly on screen are both at 1: the clip already playing
        // goes on, though the other is earlier in the page.
        expect(pickMostVisibleVideoTile(tiles([first, 'first', 1], [second, 'second', 1]), 'second')).toBe('second');
        expect(pickMostVisibleVideoTile(tiles([second, 'second', 1], [first, 'first', 1]), 'second')).toBe('second');
    });

    it('gives a tie with nothing playing to the frame earlier in the page, in any order measured', () => {
        const first = frame('first');
        const second = frame('second');
        const third = frame('third');

        expect(pickMostVisibleVideoTile(tiles([first, 'first', 0.5], [second, 'second', 0.5]), null)).toBe('first');
        expect(pickMostVisibleVideoTile(tiles([third, 'third', 0.5], [second, 'second', 0.5]), null)).toBe('second');
        // A playing frame out of the tie does not change who wins it.
        expect(pickMostVisibleVideoTile(
            tiles([third, 'third', 0.5], [second, 'second', 0.5], [first, 'first', 0.2]),
            'first'
        )).toBe('second');
    });

    it('never keeps a playing frame that has left the screen', () => {
        const first = frame('first');
        const second = frame('second');

        expect(pickMostVisibleVideoTile(tiles([first, 'first', 0], [second, 'second', 0.1]), 'first')).toBe('second');
        expect(pickMostVisibleVideoTile(tiles([first, 'first', 0]), 'first')).toBeNull();
    });
});

describe('coverPlaysInFeed', () => {
    const video = {
        id: 'clip',
        url: 'https://cdn.example.test/clip.mp4',
        feedStreamUrl: 'https://cdn.example.test/clip.teaser.mp4',
        mediaKind: 'video',
        contentType: 'video/mp4',
        originalName: null,
        width: 1080,
        height: 1920,
        durationSeconds: 12,
        sortOrder: 0,
    } as ShowcaseMediaItem;

    it('lets only a clip the carousel can stream take the turn', () => {
        expect(coverPlaysInFeed(video)).toBe(true);
        // A row from before the server sent a stream decision streams its rendition.
        expect(coverPlaysInFeed({ ...video, feedStreamUrl: undefined })).toBe(true);
        expect(coverPlaysInFeed({ ...video, feedStreamUrl: null })).toBe(false);
        expect(coverPlaysInFeed({ ...video, sourceUnavailableAt: '2026-12-01T00:00:00.000Z' })).toBe(false);
        expect(coverPlaysInFeed({ ...video, mediaKind: 'image' })).toBe(false);
        expect(coverPlaysInFeed(undefined)).toBe(false);
    });
});

describe('useMostVisibleVideoTile', () => {
    it('plays the frame most in view and follows the scroll', () => {
        const { result } = renderHook(() => useMostVisibleVideoTile(true));
        const observer = liveObserver();
        expect(observer.options?.threshold).toEqual(VIDEO_TILE_VISIBILITY_STEPS);
        expect(VIDEO_TILE_VISIBILITY_STEPS).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1]);

        const first = frame('first');
        const second = frame('second');
        act(() => {
            result.current[1]('first', first);
            result.current[1]('second', second);
        });
        expect(observer.observed).toEqual(new Set([first, second]));
        // Nothing plays until a frame is reported in view.
        expect(result.current[0]).toBeNull();

        observer.report([first, 0.4], [second, 0.9]);
        expect(result.current[0]).toBe('second');

        // Only the frames that crossed a step are reported; the rest keep their share.
        observer.report([first, 1]);
        expect(result.current[0]).toBe('first');

        observer.report([first, 0]);
        expect(result.current[0]).toBe('second');
        observer.report([second, 0]);
        expect(result.current[0]).toBeNull();
    });

    it('keeps the playing frame on a tie, and gives a tie with nothing playing to the earlier frame', () => {
        const { result } = renderHook(() => useMostVisibleVideoTile(true));
        const observer = liveObserver();
        const first = frame('first');
        const second = frame('second');
        act(() => {
            result.current[1]('first', first);
            result.current[1]('second', second);
        });

        observer.report([first, 1], [second, 1]);
        expect(result.current[0]).toBe('first');

        observer.report([first, 0.6]);
        expect(result.current[0]).toBe('second');
        observer.report([first, 1]);
        expect(result.current[0]).toBe('second');
    });

    it('hands the turn on at once when the playing frame leaves the feed', () => {
        const renders = { count: 0 };
        const { result } = renderHook(() => {
            renders.count += 1;
            return useMostVisibleVideoTile(true);
        });
        const observer = liveObserver();
        const first = frame('first');
        const second = frame('second');
        const third = frame('third');
        let releaseFirst: () => void = () => undefined;
        let releaseThird: () => void = () => undefined;
        act(() => {
            releaseFirst = result.current[1]('first', first);
            result.current[1]('second', second);
            releaseThird = result.current[1]('third', third);
        });
        observer.report([first, 1], [second, 0.5], [third, 0.3]);
        expect(result.current[0]).toBe('first');

        // A frame that is not playing goes quietly: the feed does not draw again.
        const rendersBefore = renders.count;
        act(() => releaseThird());
        expect(observer.observed.has(third)).toBe(false);
        expect(renders.count).toBe(rendersBefore);
        expect(result.current[0]).toBe('first');

        // The playing one (hidden, reported, another lane) passes the turn
        // without waiting for the next scroll step.
        act(() => releaseFirst());
        expect(observer.observed.has(first)).toBe(false);
        expect(result.current[0]).toBe('second');

        // A report already on its way for a frame let go changes nothing.
        observer.report([first, 1]);
        expect(result.current[0]).toBe('second');
    });

    it('plays nothing while disabled, and measures every frame once enabled', () => {
        const { result, rerender } = renderHook(({ enabled }) => useMostVisibleVideoTile(enabled), {
            initialProps: { enabled: false },
        });
        expect(FakeIntersectionObserver.instances).toHaveLength(0);

        // Frames drawn before the observer starts, as the first page is at hydration.
        const first = frame('first');
        const second = frame('second');
        act(() => {
            result.current[1]('first', first);
            result.current[1]('second', second);
        });
        expect(result.current[0]).toBeNull();

        rerender({ enabled: true });
        const observer = liveObserver();
        expect(observer.observed).toEqual(new Set([first, second]));
        observer.report([first, 0.2], [second, 0.7]);
        expect(result.current[0]).toBe('second');

        // Turned off again: nothing plays and nothing is measured.
        rerender({ enabled: false });
        expect(observer.disconnected).toBe(true);
        expect(result.current[0]).toBeNull();
        expect(FakeIntersectionObserver.instances).toHaveLength(1);
    });

    it('plays nothing where the browser has no IntersectionObserver', () => {
        vi.stubGlobal('IntersectionObserver', undefined);
        const { result } = renderHook(() => useMostVisibleVideoTile(true));

        const release = result.current[1]('first', frame('first'));
        expect(result.current[0]).toBeNull();
        expect(() => act(() => release())).not.toThrow();
    });
});
