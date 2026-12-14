'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import type { ShowcaseMediaItem } from '@/lib/showcase';

/**
 * The one clip a feed plays by itself: the clip most in view. Explore's grid
 * plays it where nothing hovers (a phone saw still tiles while Home played its
 * cards, and the app's Explore its one preview). Home's feed plays it on every
 * device, as Reddit's feed does: a mouse used to have to hover a card to start
 * its clip. Each step reports a tile's share of the screen again, so the choice
 * follows the scroll.
 */
export const VIDEO_TILE_VISIBILITY_STEPS = Array.from({ length: 11 }, (_, step) => step / 10);

export interface VideoTileVisibility {
    id: string;
    /** The frame's share in view at its last reported step; 0 off screen. */
    ratio: number;
}

/**
 * A tile or a card opens on its cover, and the carousel streams a feed clip
 * only where the server allowed one (a null `feedStreamUrl` is poster only)
 * and the source is still there. One without such a clip never takes the
 * playing turn.
 */
export function coverPlaysInFeed(cover: ShowcaseMediaItem | undefined): boolean {
    return Boolean(
        cover
        && cover.mediaKind === 'video'
        && !cover.sourceUnavailableAt
        && (cover.feedStreamUrl === undefined || cover.feedStreamUrl)
    );
}

/**
 * The tile most in view. A row's tiles share a height and cross each step
 * together, and two of Home's cards both wholly on screen are both at 1, so a
 * tie keeps the tile already playing, else goes to the first in the page.
 */
export function pickMostVisibleVideoTile(
    tiles: ReadonlyMap<Element, VideoTileVisibility>,
    playingId: string | null
): string | null {
    let best: { frame: Element; tile: VideoTileVisibility } | null = null;
    for (const [frame, tile] of tiles) {
        if (tile.ratio <= 0) {
            continue;
        }
        const wins = !best
            || tile.ratio > best.tile.ratio
            || (tile.ratio === best.tile.ratio && best.tile.id !== playingId && (
                tile.id === playingId
                || Boolean(frame.compareDocumentPosition(best.frame) & Node.DOCUMENT_POSITION_FOLLOWING)
            ));
        if (wins) {
            best = { frame, tile };
        }
    }
    return best?.tile.id ?? null;
}

/**
 * The tile whose clip the feed plays (none until one is in view, and none
 * while `enabled` is off), and what a tile whose cover is a clip calls from
 * its ref to hand its frame to the one observer that measures them all. The
 * carousel still refuses motion under Save-Data and reduced motion, and plays
 * only once 45% of it is in view.
 */
export function useMostVisibleVideoTile(enabled: boolean) {
    const [playingId, setPlayingId] = useState<string | null>(null);
    const playingIdRef = useRef<string | null>(null);
    const tilesRef = useRef(new Map<Element, VideoTileVisibility>());
    const observerRef = useRef<IntersectionObserver | null>(null);

    const elect = useCallback(() => {
        const nextId = pickMostVisibleVideoTile(tilesRef.current, playingIdRef.current);
        if (nextId === playingIdRef.current) {
            return;
        }
        playingIdRef.current = nextId;
        setPlayingId(nextId);
    }, []);

    useEffect(() => {
        if (!enabled || typeof IntersectionObserver === 'undefined') {
            return;
        }

        const tiles = tilesRef.current;
        const observer = new IntersectionObserver((entries) => {
            for (const entry of entries) {
                const tile = tiles.get(entry.target);
                if (tile) {
                    tile.ratio = entry.isIntersecting ? entry.intersectionRatio : 0;
                }
            }
            elect();
        }, { threshold: VIDEO_TILE_VISIBILITY_STEPS });
        observerRef.current = observer;
        // Tiles drawn before the observer (the first page, at hydration) are
        // measured from here; later ones as they mount.
        tiles.forEach((_tile, frame) => observer.observe(frame));

        return () => {
            observer.disconnect();
            observerRef.current = null;
            tiles.forEach((tile) => {
                tile.ratio = 0;
            });
            elect();
        };
    }, [elect, enabled]);

    const observeVideoTile = useCallback((id: string, frame: Element) => {
        const tiles = tilesRef.current;
        tiles.set(frame, { id, ratio: 0 });
        observerRef.current?.observe(frame);
        return () => {
            tiles.delete(frame);
            observerRef.current?.unobserve(frame);
            // A playing tile that leaves the feed (hidden, reported, another
            // lane) hands its turn on at once, not at the next scroll step.
            if (playingIdRef.current === id) {
                elect();
            }
        };
    }, [elect]);

    return [playingId, observeVideoTile] as const;
}
