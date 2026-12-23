import { buildImmersiveSlidePages, type ImmersiveSlidePage } from './immersive-slide-pages';
import type { ImmersivePreviewItem } from './immersive-preview-view-model';

export type ViewerPosition = { itemId: string; pageKey: string; mediaPageKey: string };

export function slidePageKey(page: ImmersiveSlidePage) {
  return page.type === 'media' ? `media:${page.mediaItem.id}` : page.type;
}

export function initialViewerPosition(item: ImmersivePreviewItem, initialPage?: 'details'): ViewerPosition {
  const pages = buildImmersiveSlidePages(item);
  const pageKey = pages.map(slidePageKey)[0] ?? 'text';
  const opensDetails = initialPage === 'details' && pages.some((page) => page.type === 'details');
  return { itemId: item.id, pageKey: opensDetails ? 'details' : pageKey, mediaPageKey: pageKey };
}

/**
 * The media a reel stands on for this post: the media page in view, or the one it was on before
 * Details was opened. Nothing for another post's position, which says nothing of this one, and
 * for a post with no media. What a Remix started outside the slide (the ••• menu, the panel
 * beside a wide reel) reads, so it starts the creation the rail's button would.
 */
export function mediaAtViewerPosition(item: ImmersivePreviewItem, position: ViewerPosition | null | undefined) {
  if (!position || position.itemId !== item.id) return null;
  const page = buildImmersiveSlidePages(item).find((candidate) => slidePageKey(candidate) === position.mediaPageKey);
  return page?.type === 'media' ? page.mediaItem : null;
}

/** Keep identity through refetch/reordering; only missing content needs a fallback. */
export function resolveViewerPosition(items: ImmersivePreviewItem[], saved: ViewerPosition | null, initialId: string, initialPage?: 'details') {
  const item = items.find((candidate) => candidate.id === saved?.itemId)
    ?? items.find((candidate) => candidate.id === initialId)
    ?? items[0];
  if (!item) return null;
  if (!saved || item.id !== saved.itemId) return initialViewerPosition(item, !saved && item.id === initialId ? initialPage : undefined);
  const keys = buildImmersiveSlidePages(item).map(slidePageKey);
  const first = keys[0] ?? 'text';
  return {
    itemId: item.id,
    pageKey: keys.includes(saved.pageKey) ? saved.pageKey : first,
    mediaPageKey: keys.includes(saved.mediaPageKey) ? saved.mediaPageKey : first,
  };
}

/** Inactive cells can still emit native scroll events. They cannot own navigation. */
export function changeViewerPage(position: ViewerPosition, itemId: string, pageKey: string): ViewerPosition {
  if (position.itemId !== itemId || position.pageKey === pageKey) return position;
  return { ...position, pageKey, mediaPageKey: pageKey === 'details' ? position.mediaPageKey : pageKey };
}

/**
 * Whether the details page is currently *covering* something.
 *
 * The reel answers an open details page by freezing its vertical scroll and
 * hiding its own back arrow, on the understanding that the page draws its own
 * way back to the media underneath. That bargain only holds while there is
 * something underneath. `buildImmersiveSlidePages` now guarantees a
 * non-details first page for every slide, so this is a guard rather than a
 * live case -- but the cost of getting it wrong is a reader locked into a
 * screen with no scroll, no back arrow and no header button, so the reel
 * checks instead of assuming.
 */
export function isDetailsPageCovering(
  item: ImmersivePreviewItem | undefined,
  position: ViewerPosition | null
) {
  if (!item || !position || position.pageKey !== 'details' || position.itemId !== item.id) return false;
  return buildImmersiveSlidePages(item).some((page) => page.type !== 'details');
}

export function settleViewerItem(position: ViewerPosition | null, item: ImmersivePreviewItem) {
  return position?.itemId === item.id ? position : initialViewerPosition(item);
}

/**
 * Where the reel goes when posts leave it under the reader (Not interested,
 * Hide, Report): the post on screen if it stays, else the first post after it
 * that stays, else the nearest one before it. Chosen from the list as it was
 * before the removal, which is the order the web's `removeAfterSafetyAction`
 * keeps: pick the target, then remove. Resolving the position after the
 * removal fell back to the post the reel was opened on, or the first post
 * (audit 03-1).
 */
export function pickViewerItemAfterRemoval(
  items: ImmersivePreviewItem[],
  activeIndex: number,
  isRemoved: (item: ImmersivePreviewItem) => boolean
): ImmersivePreviewItem | null {
  const active = items[activeIndex];
  if (active && !isRemoved(active)) return active;
  for (let index = activeIndex + 1; index < items.length; index += 1) {
    if (!isRemoved(items[index])) return items[index];
  }
  for (let index = Math.min(activeIndex, items.length) - 1; index >= 0; index -= 1) {
    if (!isRemoved(items[index])) return items[index];
  }
  return null;
}
