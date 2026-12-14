'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import {
  clampPreviewLeft,
  createSeekCoalescer,
  fitPreviewBox,
  rememberFrameSize,
  rememberedFrameSize,
  type FrameSize,
  type SeekCoalescer,
} from './seek-preview';

export interface SeekPreviewProps {
  /** The stream the card plays: the same URL as the visible <video>. */
  src: string;
  /** Seconds into the stream to show. */
  time: number;
  /** The hovered point, in px from the seek track's left edge. */
  x: number;
  /** The seek track's width in px; the preview stays inside it. */
  trackWidth: number;
  /** Text under the picture, e.g. "0:06"; the parent formats it. */
  label: string;
  /** A still to show until the first frame is ready (optional). */
  posterUrl?: string | null;
}

/**
 * The picture of the clip at the hovered point of a seek track, with its time
 * under it, as Reddit's feed draws one over its seek bar. It is mounted inside
 * the track's positioned container while the pointer is over the track, and
 * sits above it. The picture is a second <video> on the card's own stream that
 * never plays and only seeks, so it takes no part in the feed's one clip at a
 * time (`useInlineMediaPlayback`) and leaves the card's own player alone.
 */
export default function SeekPreview(props: SeekPreviewProps) {
  // Another stream is another element: its own seeks, frame size and first frame.
  return <Preview key={props.src} {...props} />;
}

function Preview({ src, time, x, trackWidth, label, posterUrl }: SeekPreviewProps) {
  const coalescerRef = useRef<SeekCoalescer | null>(null);
  const [frame, setFrame] = useState<FrameSize | null>(() => rememberedFrameSize(src));
  // Whether a seek has landed: until one has, the element shows no frame of `time`.
  const [hasFrame, setHasFrame] = useState(false);
  const [failed, setFailed] = useState(false);

  const attach = useCallback((video: HTMLVideoElement | null) => {
    if (!video) return;
    // Strict Mode's rehearsal in development detaches the element and attaches
    // it again, and the detach below took its stream off.
    if (!video.hasAttribute('src')) video.setAttribute('src', src);
    const coalescer = createSeekCoalescer(video);
    coalescerRef.current = coalescer;
    const readFrameSize = () => {
      if (video.videoWidth <= 0 || video.videoHeight <= 0) return;
      const size = { width: video.videoWidth, height: video.videoHeight };
      rememberFrameSize(src, size);
      setFrame(size);
    };
    const showFrame = () => setHasFrame(true);
    const fail = () => setFailed(true);
    video.addEventListener('loadedmetadata', readFrameSize);
    video.addEventListener('resize', readFrameSize);
    video.addEventListener('seeked', showFrame);
    video.addEventListener('error', fail);
    return () => {
      coalescer.dispose();
      if (coalescerRef.current === coalescer) coalescerRef.current = null;
      video.removeEventListener('loadedmetadata', readFrameSize);
      video.removeEventListener('resize', readFrameSize);
      video.removeEventListener('seeked', showFrame);
      video.removeEventListener('error', fail);
      // An element that drops its stream and loads nothing stops its download
      // and frees its decoder now, not whenever it is collected.
      video.removeAttribute('src');
      video.load();
    };
  }, [src]);

  useEffect(() => {
    coalescerRef.current?.request(time);
  }, [time]);

  const box = fitPreviewBox(frame);
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute z-10 flex select-none flex-col items-center gap-1"
      style={{ left: clampPreviewLeft(x, box.width, trackWidth), bottom: 'calc(100% + 8px)', width: box.width }}
    >
      {failed ? null : (
        <div
          className="relative overflow-hidden rounded-xl border border-[var(--ui-border-default)] bg-black"
          style={{ width: box.width, height: box.height }}
        >
          <video
            ref={attach}
            src={src}
            muted
            playsInline
            // Its metadata only: each seek fetches the frame it lands on, mostly
            // from what the playing clip has already loaded, not the clip again.
            preload="metadata"
            aria-hidden="true"
            tabIndex={-1}
            // A picture, not a player: nothing to cast or float.
            disablePictureInPicture
            disableRemotePlayback
            className="h-full w-full object-contain"
          />
          {hasFrame ? null : (
            // Before its first seek lands the element holds no frame, or only the
            // clip's first: the still stands in for the picture, or a dark box does.
            <span className="absolute inset-0 bg-black">
              {posterUrl ? (
                // A ready URL, as the card's own poster is: Next's Image would fetch it
                // again through an optimizer URL of its own.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={posterUrl} alt="" className="h-full w-full object-contain" />
              ) : null}
            </span>
          )}
        </div>
      )}
      <span className="whitespace-nowrap text-xs font-semibold tabular-nums text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.6)]">
        {label}
      </span>
    </div>
  );
}
