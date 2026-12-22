import {
  MULTI_CREATION_FORM_FIELD,
  MULTI_CREATION_MAX_ITEMS,
  MULTI_CREATION_MIN_ITEMS,
  MULTI_CREATION_WORDS,
  suggestMultiCreationTitle,
  type PostMediaCreation,
} from './multi-creation-post-policy/multi-creation-post-policy';
import { readPostVisibilityChoice, type PostVisibilityChoice } from './post-publish-policy/post-visibility';
import type { ShowcaseMediaItem } from './types';

/**
 * The app's composer of a post of several creations (owner, 2026-12-22), as far as it can be
 * worked out without a screen: the link it opens on, the strip it draws, and what it sends.
 * Everything such a post is made of comes from the creations on the server (its media, its Made
 * with, its recipe), so a create sends their ids and the words, and an edit the words alone.
 */

/** One creation of the strip: a picture where it has one, its kind, and its label. */
export interface PostTogetherItem {
  generationId: string;
  mediaKind: 'image' | 'video';
  previewUrl: string | null;
  creation: PostMediaCreation;
}

/** The answer of `GET /api/posts/creation-draft`. */
export interface PostCreationDraftResponse {
  success: boolean;
  items: PostTogetherItem[];
  suggestedTitle: string;
  /** One of the creations is marked mature on its own post, so this post will be too. Absent from an older server. */
  isNsfw?: boolean;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The creations a composer link names (`?generationIds=a,b,c`): 2 to 5 different ids, or null. */
export function readPostTogetherIds(param: string | string[] | undefined): string[] | null {
  const raw = Array.isArray(param) ? param[0] : param;
  if (!raw) return null;
  const ids = raw.split(',').map((id) => id.trim().toLowerCase()).filter(Boolean);
  if (ids.length < MULTI_CREATION_MIN_ITEMS || ids.length > MULTI_CREATION_MAX_ITEMS) return null;
  if (ids.some((id) => !UUID_PATTERN.test(id)) || new Set(ids).size !== ids.length) return null;
  return ids;
}

/** The items with one moved a step earlier or later; unchanged at either end. */
export function movePostTogetherItem<T>(items: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return [...items];
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as T);
  return next;
}

/** The title a composer suggests for the creations in this order. */
export function suggestPostTogetherTitle(items: readonly PostTogetherItem[], maxLength: number): string {
  return suggestMultiCreationTitle(items.map((item) => item.creation.modelLabel)).slice(0, maxLength);
}

/**
 * What a create sends: the creations' ids in order, the words, the mature mark and who can see
 * the post. The Story is the post's text (`body`), as the post composer sends its own: the field
 * the server holds to the same 2,000 characters and Home and the reel draw.
 */
export function buildPostTogetherFormData(draft: {
  generationIds: readonly string[];
  title: string;
  story: string;
  visibility: PostVisibilityChoice;
  isNsfw: boolean;
}): FormData {
  const story = draft.story.trim();
  const formData = new FormData();
  formData.append(MULTI_CREATION_FORM_FIELD, JSON.stringify(draft.generationIds));
  formData.append('title', draft.title.trim());
  if (story) formData.append('body', story);
  formData.append('visibility', draft.visibility);
  formData.append('isNsfw', String(draft.isNsfw));
  formData.append('postFormat', story ? 'mixed' : 'media');
  return formData;
}

/**
 * What an edit sends: a missing key keeps what is stored, so the media and the recipe stay. The
 * Story is the post's text; a caption kept from before it was sent that way moves into it.
 */
export function buildPostTogetherUpdate(draft: {
  title: string;
  story: string;
  visibility: PostVisibilityChoice;
  isNsfw: boolean;
}): { title: string; body: string | null; description: null; visibility: PostVisibilityChoice; isNsfw: boolean } {
  return {
    title: draft.title.trim(),
    body: draft.story.trim() || null,
    description: null,
    visibility: draft.visibility,
    isNsfw: draft.isNsfw,
  };
}

/** The Story an edit opens on: the post's text, or the caption of a post made before it was sent as text. */
export function postTogetherStory(post: { body?: string | null; description?: string | null }): string {
  return (post.body ?? '').trim() || (post.description ?? '').trim();
}

/**
 * What the composer draws of its read of the creations. Once read, the composer stays: the read
 * is asked again when the app comes back to the front, and an answer that fails then must not
 * take the order, the title and the story with it. A refusal (400, or 404 for a creation that is
 * gone) is the publish's own, with nothing to try again; any other failure can be retried.
 */
export function postTogetherDraftState(read: {
  hasData: boolean;
  isError: boolean;
  errorStatus: number | null;
}): 'ready' | 'loading' | 'refused' | 'failed' {
  if (read.hasData) return 'ready';
  if (!read.isError) return 'loading';
  return read.errorStatus === 400 || read.errorStatus === 404 ? 'refused' : 'failed';
}

/**
 * A published post's media as the editor's strip: each place with its picture and the creation
 * it holds. A place whose creation was deleted keeps its picture or clip and is named as that.
 */
export function postTogetherItemsFromPost(mediaItems: readonly ShowcaseMediaItem[] | null | undefined): PostTogetherItem[] {
  return (mediaItems ?? []).map((media) => ({
    generationId: media.creation?.generationId ?? media.id,
    mediaKind: media.mediaKind === 'video' ? 'video' : 'image',
    previewUrl: media.previewUrl ?? (media.mediaKind === 'image' ? media.displayUrl ?? media.url : null),
    creation: media.creation ?? { generationId: media.id, model: '', modelLabel: MULTI_CREATION_WORDS.removedCreation },
  }));
}

/** A stored visibility as one of the composer's three choices. */
export function postTogetherVisibility(value: unknown): PostVisibilityChoice {
  return readPostVisibilityChoice(value);
}
