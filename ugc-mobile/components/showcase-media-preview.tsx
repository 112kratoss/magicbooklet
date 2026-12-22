import { Images } from 'lucide-react-native';
import { Image, type ImageProps } from 'expo-image';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, Platform, Pressable, Text, View } from 'react-native';

import { CreationChip } from '@/components/creation-chip';
import { FeedMediaFrame } from '@/components/feed-media-frame';
import { FeedMediaPlate } from '@/components/feed-media-plate';
import { usePreviewPlaybackAllowed } from '@/lib/use-preview-playback-allowed';
import { hexWithAlpha } from '@/lib/eased-fade';
import { appTheme, mediaColors } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import { FeedVideoPreview } from '@/components/feed-video-preview';
import { IMMERSIVE_HORIZONTAL_LIST_TUNING } from '@/lib/media-performance';
import { useMediaZoomTileShaped } from '@/lib/media-zoom-tile-shape';
import { SHOWCASE_MEDIA_DOTS_BOTTOM, SHOWCASE_MEDIA_DOTS_HEIGHT } from '@/lib/showcase-media-dots';
import { measureSourceVideoProgress } from '@/lib/showcase-media-progress';
import {
  getShowcaseFeedStreamUrl,
  getShowcaseMediaPreviewUrl,
  getShowcasePlaybackUrl,
  getShowcaseReturnStreamUrl,
  getShowcasePreviewMediaItems,
  resolveShowcaseImageTileSource,
} from '@/lib/showcase-media';
import type { ShowcaseFeedItem, ShowcaseMediaItem } from '@/lib/types';

type ShowcaseMediaPreviewProps = {
  accent: string;
  height: number;
  /**
   * Normalized media, not the feed item — creations and owner posts render through
   * this component too, and they are not `ShowcaseFeedItem`s. Showcase callers pass
   * `getShowcasePreviewMediaItems(item)`.
   */
  mediaItems: ShowcaseMediaItem[];
  /** Told which of several media is in view, once a swipe has settled on it. */
  onIndexChange?: (index: number) => void;
  onPress?: () => void;
  onScrollToggle?: (scrolling: boolean) => void;
  /** Layout uses the cover only; carousel pages must not resize the card. */
  onCoverLoad?: ImageProps['onLoad'];
  radius: number;
  recyclingKey: string;
  videoActivation?: VideoActivation;
  /** Whether the video on show holds a drawn player; see FeedVideoPreview's `onReadyChange`. */
  onVideoReadyChange?: (ready: boolean) => void;
  /**
   * How far the video on show has played while it plays inline, as a share of
   * the post's video and that video's length (a teaser is measured against the
   * whole clip: `measureSourceVideoProgress`). Home's feed telemetry.
   */
  onVideoProgress?: (progress: number, durationMs: number | null) => void;
  /**
   * A picture of this media failed to load after its retries: its preview (the
   * original is tried next) or the original. Home asks whether the media is
   * gone and removes the card if so (`lib/gone-feed-media.ts`); the frame
   * draws its own Retry either way.
   */
  onMediaUnavailable?: (mediaItem: ShowcaseMediaItem) => void;
  videoBackdrop?: 'solid' | 'none';
  videoContentFit?: 'cover' | 'contain';
  /**
   * Home's sound is on (lib/feed-sound.ts): a lone video heard while it plays,
   * unless the feed streams its silent teaser. A carousel stays silent.
   */
  videoSound?: boolean;
  /**
   * Arms display deadlines for the media on screen. A carousel passes it only to
   * its current page: Android detaches clipped pages, which never start loading.
   */
  watchdog?: boolean;
  /** Where the media is drawn, for the media diagnostics log. */
  diagnosticsSurface?: string;
  width: number;
};

/**
 * `visible` plays; `prepared` holds a paused, loaded player for a video the
 * reader is about to reach (see FeedVideoPreview); `when-poster-missing` plays
 * only to draw a frame where no poster exists.
 */
type VideoActivation = 'never' | 'prepared' | 'visible' | 'when-poster-missing';

/** Media inside a tile its zoom source shapes: square corners and no outline. */
const PLAIN_FRAME = { radius: 0, outlined: false } as const;

export function ShowcaseMediaPreview({
  accent,
  height,
  mediaItems,
  onIndexChange,
  onPress,
  onScrollToggle,
  onCoverLoad,
  radius,
  recyclingKey,
  videoActivation = 'never',
  onVideoReadyChange,
  onVideoProgress,
  onMediaUnavailable,
  videoBackdrop = 'solid',
  videoContentFit = 'contain',
  videoSound = false,
  watchdog = false,
  diagnosticsSurface,
  width,
}: ShowcaseMediaPreviewProps) {
  // Reduce Motion, and Autoplay previews set to Never (Settings → Playback):
  // the poster, and no player at all.
  const previewsAllowed = usePreviewPlaybackAllowed();
  const resolvedVideoActivation = previewsAllowed ? videoActivation : 'never';
  // A tile UIKit's zoom grows into the reel gets its corners from its zoom
  // source (`MediaZoomSourceView`), and the media inside is a plain rectangle.
  const shaped = useMediaZoomTileShaped();
  const frame = shaped ? PLAIN_FRAME : { radius, outlined: true };

  if (!mediaItems.length) return null;

  if (mediaItems.length === 1) {
    return (
      <ShowcaseMediaSlide
        accent={accent}
        height={height}
        item={mediaItems[0]}
        onLoad={onCoverLoad}
        radius={frame.radius}
        outlined={frame.outlined}
        recyclingKey={recyclingKey}
        videoActivation={resolvedVideoActivation}
        onVideoReadyChange={onVideoReadyChange}
        onVideoProgress={onVideoProgress}
        onMediaUnavailable={onMediaUnavailable}
        videoBackdrop={videoBackdrop}
        videoContentFit={videoContentFit}
        videoSound={videoSound}
        watchdog={watchdog}
        diagnosticsSurface={diagnosticsSurface}
        width={width}
      />
    );
  }

  return (
    <ShowcaseMediaCarousel
      accent={accent}
      height={height}
      mediaItems={mediaItems}
      onIndexChange={onIndexChange}
      onPress={onPress}
      onScrollToggle={onScrollToggle}
      onCoverLoad={onCoverLoad}
      radius={frame.radius}
      outlined={frame.outlined}
      recyclingKey={recyclingKey}
      videoActivation={resolvedVideoActivation}
      onVideoReadyChange={onVideoReadyChange}
      onVideoProgress={onVideoProgress}
      onMediaUnavailable={onMediaUnavailable}
      videoBackdrop={videoBackdrop}
      videoContentFit={videoContentFit}
      watchdog={watchdog}
      diagnosticsSurface={diagnosticsSurface}
      width={width}
    />
  );
}

function ShowcaseMediaCarousel({
  accent,
  height,
  mediaItems,
  onIndexChange,
  onPress,
  onScrollToggle,
  onCoverLoad,
  radius,
  recyclingKey,
  videoActivation = 'never',
  onVideoReadyChange,
  onVideoProgress,
  onMediaUnavailable,
  videoBackdrop = 'solid',
  videoContentFit = 'contain',
  watchdog = false,
  diagnosticsSurface,
  width,
  outlined,
}: ShowcaseMediaPreviewProps & { outlined: boolean }) {
  const theme = useAppTheme();
  const [currentIndex, setCurrentIndex] = useState(0);
  // On a post of several creations the one in view is named, where a gallery counts its place.
  const creationShown = mediaItems[currentIndex]?.creation ?? null;
  const reportDragging = useCarouselDragReporter(onScrollToggle);

  return (
    <View style={{ height, width, overflow: 'hidden' }}>
      <FlatList
        data={mediaItems}
        decelerationRate="fast"
        getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
        horizontal
        keyboardShouldPersistTaps="handled"
        initialNumToRender={IMMERSIVE_HORIZONTAL_LIST_TUNING.initialNumToRender}
        keyExtractor={(mediaItem) => mediaItem.id}
        maxToRenderPerBatch={IMMERSIVE_HORIZONTAL_LIST_TUNING.maxToRenderPerBatch}
        pagingEnabled
        removeClippedSubviews={Platform.OS === 'android'}
        renderItem={({ item: mediaItem, index }) => {
          const slide = (
            <ShowcaseMediaSlide
              accent={accent}
              height={height}
              item={mediaItem}
              onLoad={index === 0 ? onCoverLoad : undefined}
              radius={radius}
              outlined={outlined}
              recyclingKey={`${recyclingKey}:${mediaItem.id}`}
              videoActivation={currentIndex === index ? videoActivation : 'never'}
              onVideoReadyChange={currentIndex === index ? onVideoReadyChange : undefined}
              onVideoProgress={currentIndex === index ? onVideoProgress : undefined}
              onMediaUnavailable={onMediaUnavailable}
              videoBackdrop={videoBackdrop}
              videoContentFit={videoContentFit}
              watchdog={watchdog && currentIndex === index}
              diagnosticsSurface={diagnosticsSurface}
              width={width}
            />
          );

          return onPress ? (
            <Pressable onPress={onPress} style={({ pressed }) => ({ width, height, opacity: pressed ? appTheme.opacity.pressed : 1 })}>
              {slide}
            </Pressable>
          ) : (
            <View style={{ width, height }}>
              {slide}
            </View>
          );
        }}
        showsHorizontalScrollIndicator={false}
        onScrollBeginDrag={() => reportDragging(true)}
        onScrollEndDrag={() => reportDragging(false)}
        onMomentumScrollEnd={(event) => {
          const index = Math.max(0, Math.min(mediaItems.length - 1, Math.round(event.nativeEvent.contentOffset.x / width)));
          setCurrentIndex(index);
          onIndexChange?.(index);
          reportDragging(false);
        }}
        style={{ flex: 1 }}
        windowSize={IMMERSIVE_HORIZONTAL_LIST_TUNING.windowSize}
      />

      {creationShown ? (
        <View pointerEvents="none" style={{ position: 'absolute', right: 10, top: 10 }}>
          <CreationChip
            creation={creationShown}
            index={currentIndex}
            total={mediaItems.length}
            maxWidth={Math.max(0, width - 20)}
          />
        </View>
      ) : (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            right: 10,
            top: 10,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            borderRadius: appTheme.radii.pill,
            borderWidth: 1,
            borderColor: hexWithAlpha(mediaColors.onMedia, 0.1),
            backgroundColor: hexWithAlpha(mediaColors.mediaGround, 0.68),
            paddingHorizontal: 8,
            paddingVertical: 1,
          }}
        >
          <Images size={appTheme.icon.xs} color={mediaColors.onMedia} />
          <Text style={{ color: mediaColors.onMedia, ...appTheme.type.caption, fontWeight: '800' }}>
            {currentIndex + 1}/{mediaItems.length}
          </Text>
        </View>
      )}

      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          bottom: SHOWCASE_MEDIA_DOTS_BOTTOM,
          left: 0,
          right: 0,
          flexDirection: 'row',
          justifyContent: 'center',
          gap: 5,
        }}
      >
        {mediaItems.map((mediaItem, index) => (
          <View
            key={mediaItem.id}
            style={{
              height: SHOWCASE_MEDIA_DOTS_HEIGHT,
              width: index === currentIndex ? 12 : 5,
              borderRadius: appTheme.radii.pill,
              backgroundColor: index === currentIndex ? mediaColors.onMedia : hexWithAlpha(mediaColors.onMedia, 0.45),
            }}
          />
        ))}
      </View>
    </View>
  );
}

function ShowcaseMediaSlide({
  accent,
  height,
  item,
  onLoad,
  radius,
  outlined,
  recyclingKey,
  videoActivation,
  onVideoReadyChange,
  onVideoProgress,
  onMediaUnavailable,
  videoBackdrop,
  videoContentFit,
  videoSound = false,
  watchdog,
  diagnosticsSurface,
  width,
}: {
  accent: string;
  height: number;
  item: ShowcaseMediaItem;
  onLoad?: ImageProps['onLoad'];
  radius: number;
  /** Whether a frame with nothing loaded yet, and a video, draw their thin outline. */
  outlined: boolean;
  recyclingKey: string;
  videoActivation: VideoActivation;
  onVideoReadyChange?: (ready: boolean) => void;
  onVideoProgress?: (progress: number, durationMs: number | null) => void;
  onMediaUnavailable?: (mediaItem: ShowcaseMediaItem) => void;
  videoBackdrop: 'solid' | 'none';
  videoContentFit: 'cover' | 'contain';
  /** See ShowcaseMediaPreview's `videoSound`. */
  videoSound?: boolean;
  watchdog: boolean;
  diagnosticsSurface?: string;
  width: number;
}) {
  const theme = useAppTheme();
  const previewUrl = getShowcaseMediaPreviewUrl(item);
  const [failedPreviewUrl, setFailedPreviewUrl] = useState<string | null>(null);
  const usablePreviewUrl = previewUrl && previewUrl !== failedPreviewUrl ? previewUrl : null;
  const previewCacheKey = item.preview?.cacheKey ?? item.previewCacheKey;
  const previewThumbhash = item.preview?.thumbhash ?? item.previewThumbhash;

  useEffect(() => {
    setFailedPreviewUrl(null);
  }, [item.id, previewUrl]);

  if (item.sourceUnavailableAt) {
    // The only source is gone: an explicit plate, never a loader or a retry
    // against an address that cannot answer.
    return (
      <View
        testID="showcase-media-unavailable"
        style={{ width, height, borderRadius: radius, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: theme.colors.surfaceInset, alignItems: 'center', justifyContent: 'center', padding: 16 }}
      >
        <Text style={{ color: theme.colors.text, fontSize: 14, fontWeight: '800', textAlign: 'center' }}>This file is no longer available</Text>
        <Text style={{ color: theme.colors.muted, fontSize: 12, marginTop: 6, textAlign: 'center' }}>Its only copy expired at the provider before it could be saved.</Text>
      </View>
    );
  }

  if (item.mediaKind === 'video') {
    const streamUrl = getShowcaseFeedStreamUrl(item);
    // The server's teaser is the head of a long clip, not the clip: what it
    // plays is measured against the source.
    const teaserUrl = item.preview?.teaserUrl ?? item.teaserUrl ?? null;
    const playingTeaser = Boolean(teaserUrl) && streamUrl === teaserUrl;
    const sourceDurationSeconds = item.durationSeconds ?? item.preview?.durationSeconds;
    return (
      <View style={{ width, height }}>
        <FeedVideoPreview
          url={item.url}
          streamUrl={streamUrl}
          // The reel plays the full rendition. Where the feed streams that same
          // file — a short clip, and since 2026-12-15 a long one once its
          // rendition is ready — the tile's player can carry on into the reel;
          // a teaser is a different file and cannot.
          lendableStreamUrl={streamUrl && streamUrl === getShowcasePlaybackUrl(item) ? streamUrl : null}
          // A tile still on a teaser (lib/returned-long-clip.ts says which)
          // lends nothing, and still takes the reel's player back: the whole
          // clip carries on in it from the reel's frame.
          returnStreamUrl={getShowcaseReturnStreamUrl(item)}
          previewUrl={usablePreviewUrl}
          previewCacheKey={previewCacheKey}
          previewThumbhash={previewThumbhash}
          onPosterLoad={onLoad}
          active={videoActivation === 'visible' || (videoActivation === 'when-poster-missing' && !usablePreviewUrl)}
          prepared={videoActivation === 'prepared'}
          onReadyChange={onVideoReadyChange}
          onPlaybackTime={onVideoProgress ? (currentTimeSeconds, streamDurationSeconds) => {
            const sample = measureSourceVideoProgress({
              currentTimeSeconds,
              streamDurationSeconds,
              teaser: playingTeaser,
              sourceDurationSeconds,
            });
            if (sample) onVideoProgress(sample.progress, sample.durationMs);
          } : undefined}
          height={height}
          radius={radius}
          outlined={outlined}
          accent={accent}
          videoBackdrop={videoBackdrop}
          videoContentFit={videoContentFit}
          watchdog={watchdog}
          diagnosticsSurface={diagnosticsSurface}
          audible={videoSound && !playingTeaser}
        />
      </View>
    );
  }

  const imageTileSource = resolveShowcaseImageTileSource(item, failedPreviewUrl);

  if (imageTileSource === 'pending') {
    return (
      <View
        style={{
          width,
          height,
          overflow: 'hidden',
          borderRadius: radius,
          borderCurve: 'continuous',
          borderWidth: outlined ? 1 : 0,
          borderColor: `${accent}4d`,
          backgroundColor: theme.colors.mediaPlaceholder,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {previewThumbhash ? (
          <Image
            placeholder={{ thumbhash: previewThumbhash }}
            placeholderContentFit="cover"
            contentFit="cover"
            pointerEvents="none"
            style={{ position: 'absolute', inset: 0 }}
          />
        ) : (
          <FeedMediaPlate accent={accent} glyph={Images} />
        )}
      </View>
    );
  }

  const imageUrl = imageTileSource === 'preview' ? previewUrl! : item.url;

  // The fallback source gets its own cache key: reusing the preview's key
  // would file the original's bytes under the preview's disk-cache entry, and
  // for legacy items (previewUrl === url) the key change is what releases
  // StableMediaImage's failure latch so the fallback attempt happens at all.
  const frameCacheKey = imageTileSource === 'preview'
    ? previewCacheKey
    : previewCacheKey
      ? `${previewCacheKey}:source`
      : undefined;

  return (
    <FeedMediaFrame
      kind="image"
      url={imageUrl}
      cacheKey={frameCacheKey}
      thumbhash={previewThumbhash}
      imageBackdrop="none"
      imageContentFit="cover"
      onImageLoad={onLoad}
      onImageError={() => {
        if (imageTileSource === 'preview') setFailedPreviewUrl(previewUrl);
        // Asked at the preview's failure too, not only the original's: a post
        // that has gone fails both, and the answer then comes while the
        // original is still being tried, before the frame offers a Retry.
        onMediaUnavailable?.(item);
      }}
      transition={120}
      recyclingKey={recyclingKey}
      radius={radius}
      watchdog={watchdog}
      diagnosticsSurface={diagnosticsSurface}
      style={{ width, height }}
    />
  );
}

/**
 * Reports this carousel's drag state to the feed, exactly once per transition.
 *
 * The feed suspends its own vertical scrolling while a card's media is being
 * swiped sideways, so the report is a lock, and two things about the raw
 * handlers make a naive lock unsafe. A single drag emits `false` twice — once
 * at `onScrollEndDrag` and again when momentum expires — so a feed that counts
 * concurrent drags would count past the floor. And a cell recycled or refetched
 * out from under a finger emits the opening `true` and never its `false`, which
 * leaves the feed permanently unable to scroll: Gestures' "if you don't clearly
 * communicate why a gesture doesn't work, people might think your app has
 * frozen", except here it really is stuck.
 *
 * So transitions are deduplicated per carousel, and unmounting releases a lock
 * this instance still holds.
 */
function useCarouselDragReporter(onScrollToggle?: (scrolling: boolean) => void) {
  const draggingRef = useRef(false);
  const toggleRef = useRef(onScrollToggle);
  toggleRef.current = onScrollToggle;

  const report = useCallback((dragging: boolean) => {
    if (draggingRef.current === dragging) return;
    draggingRef.current = dragging;
    toggleRef.current?.(dragging);
  }, []);

  useEffect(() => () => report(false), [report]);

  return report;
}
