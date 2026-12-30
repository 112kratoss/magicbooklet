'use client';

import RecoverableMediaAudio from '@/components/RecoverableMediaAudio';

import { useRef, useState, type MouseEvent, type SyntheticEvent } from 'react';
import { AlertTriangle, Loader2, UploadCloud, Volume2 } from 'lucide-react';

import { checkMediaAvailability } from '@/lib/media-availability-client';
import { isMediaProxyUrl } from '@/lib/media-urls';

export type CreationMediaKind = 'image' | 'video' | 'audio';

interface CreationMediaFrameProps {
    id: string;
    mediaKind: CreationMediaKind;
    src: string;
    posterSrc?: string | null;
    alt: string;
    outputCount?: number;
    onOpen: () => void;
    /**
     * The same file through the media route, which signs a new address on
     * every request. Studio's addresses are signed for an hour, so a tab left
     * open past that fails a tile that is fine: one load from here comes
     * first, and a second failure asks the route whether the file is gone.
     */
    retrySrc?: string | null;
    /** Offered only once the file is known to be lost: it overwrites the creation. */
    onRestore?: () => void;
    isRestoring?: boolean;
}

/**
 * Lets go of the clip a video holds and of the address it came from. The media
 * route redirects to an address signed for ten minutes, and the element keeps
 * asking that one, not the route, for as long as it keeps the clip. Setting
 * `src` again starts over: the poster returns, and the next play asks the
 * route, however much later it comes. `load()` would not do: Chrome drops
 * `preload="none"` for it and downloads the clip at once.
 */
function forgetLoadedClip(video: HTMLVideoElement) {
    const src = video.getAttribute('src');
    if (src) video.setAttribute('src', src);
}

export default function CreationMediaFrame({
    id,
    mediaKind,
    src,
    posterSrc,
    alt,
    outputCount = 1,
    onOpen,
    retrySrc,
    onRestore,
    isRestoring = false,
}: CreationMediaFrameProps) {
    // The studio grid puts up to 36 of these on screen at once, and `src` is a
    // signed URL, which caches far worse than a public one. At preload
    // "metadata" that is 36 range requests for bytes nobody asked to watch. A
    // poster shows the same thing for the price of one image, so when we have
    // one the video fetches nothing until the pointer asks for playback.
    //
    // Without a poster the element still needs metadata to render a first
    // frame, so those tiles keep today's behaviour rather than going black.
    const defersVideoBytes = mediaKind === 'video' && Boolean(posterSrc);
    // Nothing will load, so nothing can report itself loaded -- start settled
    // or the spinner would sit over the poster forever.
    // `unreadable` could not be loaded, for a reason that says nothing of the
    // file; `lost` has no file behind it any more.
    const [loadState, setLoadState] = useState<'loading' | 'loaded' | 'unreadable' | 'lost'>(
        defersVideoBytes || mediaKind === 'audio' ? 'loaded' : 'loading',
    );
    const [isRetrying, setIsRetrying] = useState(false);
    const shownSrc = isRetrying && retrySrc ? retrySrc : src;
    // Counts the plays and the loads that worked, so an answer about the file
    // that comes after one of them is known to be out of date.
    const triesRef = useRef(0);

    const handleMediaLoaded = () => {
        triesRef.current += 1;
        setLoadState('loaded');
    };

    // Restore overwrites the creation with an upload, so a failure that says
    // nothing of the file (an address that ran out, no connection, a refused
    // session) must not get that far: the media route is asked first.
    const handleMediaError = async (event: SyntheticEvent<HTMLImageElement | HTMLVideoElement>) => {
        if (!isRetrying && retrySrc && retrySrc !== src) {
            setIsRetrying(true);
            // A deferred video loads nothing until it is played again, so it
            // keeps its poster rather than a spinner that would never end.
            setLoadState(defersVideoBytes ? 'loaded' : 'loading');
            return;
        }
        // An address outside the route, a provider's own, cannot be asked.
        if (!isMediaProxyUrl(shownSrc)) {
            setLoadState('lost');
            return;
        }
        // Back to its poster, with nothing asked for until the next hover.
        if (defersVideoBytes && event.currentTarget instanceof HTMLVideoElement) {
            forgetLoadedClip(event.currentTarget);
        }

        const failedTry = triesRef.current;
        const isGone = await checkMediaAvailability(shownSrc) === 'gone';
        // Played or loaded since: it works, or it fails again and asks again.
        if (triesRef.current !== failedTry) return;
        // What was on screen stays there; only a tile with nothing to show says so.
        setLoadState((shown) => (isGone ? 'lost' : shown === 'loading' ? 'unreadable' : shown));
    };

    const playVideo = (event: MouseEvent<HTMLVideoElement>) => {
        const video = event.currentTarget;
        // A failed element plays nothing until it starts over.
        if (video.error) forgetLoadedClip(video);
        triesRef.current += 1;
        const playback = video.play();
        if (playback) {
            void playback.catch(() => undefined);
        }
    };

    // A clip with a poster goes back to it, so an address that runs out while
    // the pointer is elsewhere is never asked for the rest of the clip.
    const resetVideo = (event: MouseEvent<HTMLVideoElement>) => {
        const video = event.currentTarget;
        video.pause();
        if (defersVideoBytes) {
            forgetLoadedClip(video);
        } else if (video.readyState >= 1) {
            video.currentTime = 0;
        }
    };

    return (
        <div
            data-testid={`creation-media-frame-${id}`}
            className="relative aspect-[4/5] w-full overflow-hidden bg-black"
        >
            {loadState === 'loading' ? (
                <div className="absolute inset-0 z-10 flex items-center justify-center bg-zinc-950 text-zinc-500">
                    <Loader2 className="h-5 w-5 animate-spin" aria-label="Loading media" />
                </div>
            ) : null}

            {loadState === 'unreadable' || loadState === 'lost' ? (
                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-zinc-950 px-5 text-center text-zinc-500">
                    <AlertTriangle className="h-5 w-5" />
                    <span className="text-xs font-medium">Preview unavailable</span>
                    {onRestore && loadState === 'lost' ? (
                        <button
                            type="button"
                            onClick={onRestore}
                            disabled={isRestoring}
                            className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold text-zinc-200 transition hover:border-white/20 hover:bg-white/10 disabled:cursor-wait disabled:opacity-60"
                        >
                            {isRestoring ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                                <UploadCloud className="h-3.5 w-3.5" />
                            )}
                            {isRestoring ? 'Restoring...' : 'Restore preview'}
                        </button>
                    ) : null}
                </div>
            ) : null}

            {mediaKind === 'image' ? (
                <button
                    type="button"
                    onClick={onOpen}
                    className="block h-full w-full bg-black text-left"
                    aria-label="Open image details"
                >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                        src={shownSrc}
                        alt={alt}
                        loading="lazy"
                        decoding="async"
                        onLoad={handleMediaLoaded}
                        onError={handleMediaError}
                        className="h-full w-full object-contain transition duration-500 group-hover:scale-[1.015]"
                    />
                </button>
            ) : mediaKind === 'audio' ? (
                <div className="flex h-full w-full flex-col items-center justify-center gap-5 p-5">
                    <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-emerald-300">
                        <Volume2 className="h-7 w-7" />
                    </div>
                    <RecoverableMediaAudio
                        label={alt}
                        src={src}
                        errorAction={onRestore ? <button type="button" onClick={onRestore} disabled={isRestoring}
                            className="ui-focus-ring min-h-11 rounded-full border border-white/10 px-3 py-2 text-xs font-semibold text-zinc-200 disabled:opacity-50">
                            {isRestoring ? 'Restoring...' : 'Restore preview'}
                        </button> : null}
                        className="relative z-20 w-full"
                    />
                </div>
            ) : (
                <button
                    type="button"
                    onClick={onOpen}
                    className="block h-full w-full bg-black text-left cursor-pointer"
                    aria-label="Open video details"
                >
                    <video
                        src={shownSrc}
                        poster={posterSrc ?? undefined}
                        muted
                        loop
                        playsInline
                        preload={defersVideoBytes ? 'none' : 'metadata'}
                        onLoadedMetadata={handleMediaLoaded}
                        onError={handleMediaError}
                        onMouseEnter={playVideo}
                        onMouseLeave={resetVideo}
                        className="h-full w-full object-contain"
                    />
                </button>
            )}

            {outputCount > 1 ? (
                <button
                    type="button"
                    onClick={onOpen}
                    className="absolute bottom-3 right-3 z-20 rounded-full border border-white/10 bg-black/70 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-white backdrop-blur-md transition hover:bg-black/90"
                    aria-label={`Open ${outputCount} outputs`}
                >
                    {outputCount} outputs
                </button>
            ) : null}
        </div>
    );
}
