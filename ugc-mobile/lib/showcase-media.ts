import type { ShowcaseFeedItem, ShowcaseMediaItem } from './types';

export function getShowcasePreviewMediaItems(item: ShowcaseFeedItem): ShowcaseMediaItem[] {
  if (item.mediaItems?.length) return item.mediaItems;
  if (!item.mediaUrl) return [];

  const mediaKind = item.mediaKind ?? (item.category === 'video' ? 'video' : 'image');

  return [{
    id: `${item.id}:primary`,
    url: item.mediaUrl,
    // A post-level media URL is the source of record, not proof that a small
    // derivative exists. Keep legacy records on the same placeholder path so
    // normal feed tiles never disguise the original as a preview download.
    previewUrl: null,
    previewThumbhash: null,
    previewCacheKey: item.id,
    gridReady: mediaKind === 'image',
    mediaKind,
    contentType: null,
    originalName: null,
    width: null,
    height: null,
    durationSeconds: null,
    sortOrder: 0,
  }];
}

export function hasShowcasePreviewMedia(item: ShowcaseFeedItem) {
  return getShowcasePreviewMediaItems(item).length > 0;
}

export function getShowcaseMediaPreviewUrl(item: ShowcaseMediaItem) {
  return item.preview?.previewUrl ?? item.previewUrl ?? null;
}

/** The full-size image must not read or overwrite a thumbnail's disk entry. */
/**
 * What a full-screen viewer should fetch for an image.
 *
 * The 720px preview is a grid size and reads soft filling a phone, so the
 * viewer used to load the source instead — 1.2 MB on average, up to 7.9 MB,
 * which made images the single largest share of Storage egress. The display
 * rendition sits between the two at around 1440px. The source stays what a
 * download or a pinch-zoom reaches for.
 */
export function getShowcaseViewerImageUrl(item: ShowcaseMediaItem): string {
  return item.displayUrl || item.url;
}

export function getShowcaseViewerImageCacheKey(item: ShowcaseMediaItem): string | undefined {
  const key = item.preview?.cacheKey ?? item.previewCacheKey;
  if (!key) return undefined;
  // Preview, display and source are three different objects that can occupy
  // this slide. Each needs its own entry, or the larger one's bytes are filed
  // under the smaller one's key and served in its place.
  if (item.displayUrl) return `${key}:display`;
  const previewUrl = getShowcaseMediaPreviewUrl(item);
  return previewUrl && previewUrl !== item.url ? `${key}:source` : key;
}

export type ShowcaseViewerImageSource = {
  url: string;
  cacheKey: string | undefined;
  rendition: 'display' | 'source';
};

/**
 * What the viewer loads for an image, including when its display rendition
 * fails: a display object that will not load falls back to the original instead
 * of latching the slide on a retry tile (audit C2). The two keep separate cache
 * entries, so the original's bytes never land under the display's key.
 */
export function resolveShowcaseViewerImageSource(
  item: ShowcaseMediaItem,
  failedDisplayUrl: string | null = null,
): ShowcaseViewerImageSource {
  if (item.displayUrl && item.displayUrl !== failedDisplayUrl) {
    return { url: item.displayUrl, cacheKey: getShowcaseViewerImageCacheKey(item), rendition: 'display' };
  }
  return {
    url: item.url,
    cacheKey: getShowcaseViewerImageCacheKey({ ...item, displayUrl: null }),
    rendition: 'source',
  };
}

export type ShowcaseImageTileSource = 'preview' | 'source-fallback' | 'pending';

/**
 * Choose what a small image tile may fetch without turning a missing derivative
 * into a full-resolution source download. The source is only a recovery path
 * after a real preview URL failed; a preview that does not exist yet stays a
 * lightweight placeholder.
 */
export function resolveShowcaseImageTileSource(
  item: ShowcaseMediaItem,
  failedPreviewUrl: string | null,
): ShowcaseImageTileSource {
  const previewUrl = getShowcaseMediaPreviewUrl(item);
  if (!previewUrl) return 'pending';
  if (previewUrl === failedPreviewUrl) return 'source-fallback';
  return 'preview';
}

/**
 * The small feed copy, or null when the backend has not produced one. Callers
 * that need a guaranteed URL should use getShowcasePlaybackUrl.
 */
export function getShowcaseMediaRenditionUrl(item: ShowcaseMediaItem): string | null {
  return item.preview?.renditionUrl ?? item.renditionUrl ?? null;
}

/**
 * What the immersive viewer streams for a deliberate watch. Prefers the small
 * rendition and falls back to the source, so posts published before the
 * rendition pipeline — and ones that legitimately skipped it — still play.
 *
 * The viewer deliberately insisted on `url` for full quality until the 2026-08
 * scaling audit measured the cost: sources run ~23 Mbps against a 720p/1.4 Mbps
 * rendition, and the watch surfaces are 80-90% of all storage egress. On Indian
 * mobile networks the source was also simply worse to watch. `url` stays the
 * source of record for downloads and remixes, where quality is the point.
 */
export function getShowcasePlaybackUrl(item: ShowcaseMediaItem): string {
  return getShowcaseMediaRenditionUrl(item) ?? item.url;
}

/**
 * What an autoplaying FEED card may stream — deliberately not
 * getShowcasePlaybackUrl. A feed glance must never pull the raw source: that
 * `renditionUrl ?? url` fallback is exactly how a long video whose transcode
 * failed used to stream tens of MB per scroll.
 *
 * The server's `feedStreamUrl` decision is authoritative when the field is
 * PRESENT — including an explicit null, which means poster-only (`??` would
 * wrongly skip past that verdict into the fallbacks). Only when the field is
 * absent entirely (older server) does the client fall back to teaser, then
 * rendition — and never to `url`.
 */
export function getShowcaseFeedStreamUrl(item: ShowcaseMediaItem): string | null {
  const descriptorDecision = item.preview ? item.preview.feedStreamUrl : undefined;
  if (descriptorDecision !== undefined) return descriptorDecision;
  if (item.feedStreamUrl !== undefined) return item.feedStreamUrl;
  return item.preview?.teaserUrl ?? item.teaserUrl ?? getShowcaseMediaRenditionUrl(item);
}

/**
 * The file a reel closing into a feed tile may hand back to it, where the tile
 * streams another: a tile that streams a long clip's teaser (one over the
 * length ceiling, or a page from before 2026-12-15, when the server began to
 * send the whole rendition), while the reel plays the whole rendition the
 * teaser was cut from. The tile carries on with that player
 * (lib/returned-long-clip.ts).
 *
 * Null where the tile streams the reel's own file, which it lends and takes
 * back as it is; where the server left the tile a poster, so a feed streams
 * nothing of that clip; and where the reel plays the source for want of a
 * rendition. A feed streams such a source itself only where it is a lean MP4,
 * the reel's own file again, and keeps a long clip of any other type to its
 * teaser, since that source may not play at all.
 */
export function getShowcaseReturnStreamUrl(item: ShowcaseMediaItem): string | null {
  const streamUrl = getShowcaseFeedStreamUrl(item);
  const renditionUrl = getShowcaseMediaRenditionUrl(item);
  if (!streamUrl || !renditionUrl || streamUrl === renditionUrl) return null;
  return renditionUrl;
}

export function hasShowcaseVideoWithoutPreview(item: ShowcaseFeedItem) {
  return getShowcasePreviewMediaItems(item).some((mediaItem) =>
    mediaItem.mediaKind === 'video' && !getShowcaseMediaPreviewUrl(mediaItem)
  );
}
