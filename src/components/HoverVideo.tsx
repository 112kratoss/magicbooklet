"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

import { useInlineMediaPlayback } from '@/components/useInlineMediaPlayback';
import { useMediaLoadingPreferences } from '@/components/useMediaLoadingPreferences';
import { buildOptimizedPreviewImageUrl } from '@/lib/preview-images';

function subscribeVisibility(onChange: () => void) {
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
}
const getVisible = () => !document.hidden;
const getServerVisible = () => false;

function safePlay(video: HTMLVideoElement) {
  try {
    const playback = video.play();
    if (typeof playback?.catch === 'function') {
      void playback.catch(() => {});
    }
  } catch {
    // Ignore autoplay/playback failures in preview surfaces.
  }
}

export function HoverVideo({
  src,
  poster,
  className,
  autoPlay = false,
  ambient = false,
}: {
  src: string;
  poster?: string | null;
  className?: string;
  autoPlay?: boolean;
  /**
   * Gives way to a clip that is playing and at least half on screen, and plays
   * once it stops (`useInlineMediaPlayback`): the Home shelf's clips.
   */
  ambient?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const attachVideo = useInlineMediaPlayback(videoRef, { ambient });
  const isPageVisible = useSyncExternalStore(subscribeVisibility, getVisible, getServerVisible);
  const wasPlayingRef = useRef(false);
  const [isInViewport, setIsInViewport] = useState(false);
  const [isHovering, setIsHovering] = useState(false);
  const { prefersReducedMotion, saveData } = useMediaLoadingPreferences();

  useEffect(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }

    if (typeof IntersectionObserver === 'undefined') {
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => setIsInViewport(Boolean(entry?.isIntersecting)),
      { threshold: 0 }
    );
    observer.observe(video);
    return () => observer.disconnect();
  }, []);

  const shouldPlay = isInViewport && isPageVisible
    && !prefersReducedMotion
    && !saveData
    && (autoPlay || isHovering);
  const attachedSrc = shouldPlay ? src : undefined;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }

    if (shouldPlay) {
      wasPlayingRef.current = true;
      safePlay(video);
      return;
    }

    if (!wasPlayingRef.current) {
      return;
    }
    wasPlayingRef.current = false;
    video.pause();
    if (video.currentTime) {
      video.currentTime = 0;
    }
  }, [attachedSrc, shouldPlay]);

  return (
    <video
      ref={attachVideo}
      src={attachedSrc}
      poster={poster ? buildOptimizedPreviewImageUrl(poster) : undefined}
      muted
      loop
      playsInline
      preload="none"
      autoPlay={shouldPlay}
      aria-hidden="true"
      className={className}
      onMouseEnter={() => setIsHovering(true)}
      onMouseLeave={() => setIsHovering(false)}
    />
  );
}
