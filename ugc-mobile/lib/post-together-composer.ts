import {
  MULTI_CREATION_MAX_ITEMS,
  MULTI_CREATION_MIN_ITEMS,
  MULTI_CREATION_WORDS,
  multiCreationCreateFields,
  multiCreationStory,
  multiCreationUpdateBody,
  suggestMultiCreationTitle,
  type PostMediaCreation,
} from './multi-creation-post-policy/multi-creation-post-policy';
import { PROJECT_MAX_SHOTS } from './post-project-policy/post-project-policy';
import type { LeftOutCreation } from './post-project-policy/project-draft';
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
  /** The size of its picture, where it is known; absent from an older server. */
  width?: number | null;
  height?: number | null;
  /** The creation is marked mature on its own post, which covers any post it is in. */
  isNsfw?: true;
  creation: PostMediaCreation;
}

/** The answer of `GET /api/posts/creation-draft`. */
export interface PostCreationDraftResponse {
  success: boolean;
  items: PostTogetherItem[];
  suggestedTitle: string;
  /** One of the creations is marked mature on its own post, so this post will be too. Absent from an older server. */
  isNsfw?: boolean;
  /** Asked for a project: the creations it cannot hold, which it goes on without. */
  leftOut?: LeftOutCreation[];
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type LinkParam = string | string[] | undefined;

/** The different creations a composer link names (`?generationIds=a,b,c`), or null for a link that names something else. */
function readLinkedCreations(param: LinkParam): string[] | null {
  const raw = (Array.isArray(param) ? param[0] : param) ?? '';
  const ids = raw.split(',').map((id) => id.trim().toLowerCase()).filter(Boolean);
  return ids.some((id) => !UUID_PATTERN.test(id)) || new Set(ids).size !== ids.length ? null : ids;
}

/** The creations of a new post of several: 2 to 5, or null. */
export function readPostTogetherIds(param: LinkParam): string[] | null {
  const ids = readLinkedCreations(param);
  return ids && ids.length >= MULTI_CREATION_MIN_ITEMS && ids.length <= MULTI_CREATION_MAX_ITEMS ? ids : null;
}

/** The creations a new project starts with: none, to choose them in its editor, or up to 50; null for a link it cannot take. */
export function readProjectIds(param: LinkParam): string[] | null {
  const ids = readLinkedCreations(param);
  return ids && ids.length <= PROJECT_MAX_SHOTS ? ids : null;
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

/** What a create sends, as a form: the shared rule's fields (`multiCreationCreateFields`). */
export function buildPostTogetherFormData(draft: {
  generationIds: readonly string[];
  title: string;
  story: string;
  visibility: PostVisibilityChoice;
  isNsfw: boolean;
}): FormData {
  const formData = new FormData();
  for (const [name, value] of Object.entries(multiCreationCreateFields(draft))) formData.append(name, value);
  return formData;
}

/** What an edit sends: the shared rule's body (`multiCreationUpdateBody`). */
export const buildPostTogetherUpdate = multiCreationUpdateBody;

/** The Story an edit opens on (`multiCreationStory`). */
export const postTogetherStory = multiCreationStory;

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
