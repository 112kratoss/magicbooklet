import type { ImmersivePreviewItem } from './immersive-preview-view-model';
import type { PostMediaCreation } from './multi-creation-post-policy/multi-creation-post-policy';
import type { CreatorToolId, ShowcaseMediaItem } from './types';

/**
 * A post of several creations as the app reads it (owner, 2026-12-22). Such a post links no
 * creation itself (`generationId` is null): each of its media items names the creation it shows
 * (`mediaItems[n].creation`), and Remix starts from the one in view.
 */

type MediaWithCreation = Pick<ShowcaseMediaItem, 'creation' | 'mediaKind'>;

/** The creations a post's media names, in the post's order. Empty for every other post. */
export function postCreations(mediaItems: readonly MediaWithCreation[] | null | undefined): PostMediaCreation[] {
  return (mediaItems ?? []).flatMap((media) => (media.creation ? [media.creation] : []));
}

/** Whether the post is one of several creations: some place of it names its creation. */
export function holdsCreations(mediaItems: readonly MediaWithCreation[] | null | undefined): boolean {
  return (mediaItems ?? []).some((media) => Boolean(media.creation));
}

/**
 * The creation at a place of such a post: null for a post that is not one, and for a place whose
 * creation was deleted (its picture or clip stays, with nothing to name or remix).
 */
export function creationInView(
  mediaItems: readonly MediaWithCreation[] | null | undefined,
  index: number,
): PostMediaCreation | null {
  if (!holdsCreations(mediaItems)) return null;
  const items = mediaItems ?? [];
  return items[Math.min(Math.max(index, 0), items.length - 1)]?.creation ?? null;
}

/**
 * The place a feed card's media stands at, for the post the card draws now. A list reuses a card
 * for another post without mounting it again, so a place is kept with the post it was reported
 * for and reads as the first for any other: the carousel under it starts a new post at its first
 * item too.
 */
export function feedCardMediaIndex(place: { postId: string; index: number }, postId: string): number {
  return place.postId === postId ? Math.max(0, place.index) : 0;
}

/**
 * The creator a creation of such a post opens in: motion where the creation says so (its output
 * is a clip like a video run's), else from the kind of its media.
 */
function toolForMedia(media: MediaWithCreation): CreatorToolId {
  if (media.creation?.creationMode === 'motion') return 'motion';
  return media.mediaKind === 'video' ? 'video' : 'image';
}

/**
 * The post as a Remix of one of its creations reads it: that creation as the post's own, so the
 * creator opens at once on its link and its model (`launchShowcaseRemix`), under its own picture
 * (the source row draws the first media, so the one in view goes first). The post's own prompt
 * is another creation's or none, so it is left out; the start's answer brings this creation's.
 * A post with a creation of its own, and a place with none, come back as they are.
 */
export function immersiveItemForCreation(
  item: ImmersivePreviewItem,
  media: ShowcaseMediaItem | null | undefined,
): ImmersivePreviewItem {
  const creation = media?.creation ?? null;
  if (!creation || !media || item.generationId) return item;
  return {
    ...item,
    generationId: creation.generationId,
    recreateTool: toolForMedia(media),
    recreatePrompt: '',
    mediaKind: media.mediaKind,
    mediaItems: [media, ...(item.mediaItems ?? []).filter((other) => other.id !== media.id)],
    ...(item.details ? { details: { ...item.details, model: creation.model || item.details.model } } : {}),
  };
}
