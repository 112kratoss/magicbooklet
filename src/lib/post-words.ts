import 'server-only';

import { isOwnerPostTitleFallback } from '@/lib/owner-post-title-fallback';
import { DESCRIPTION_MAX_LENGTH } from '@/lib/post-description-limit';
import { BODY_MAX_LENGTH, TITLE_MAX_LENGTH } from '@/lib/posts-server';

/** A post's own words, as they are stored. */
export type PostWords = { title: string | null; description: string | null; body: string | null };

export type PostWordsRefusal = { error: string; field: keyof PostWords };

const trimmed = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

function readBody(value: unknown): string | null {
  return typeof value === 'string' ? trimmed(value.replace(/\r\n/g, '\n')) : null;
}

/**
 * The words an edit leaves on a post, each as it was sent, or as stored where the edit leaves it
 * out. The caps hold only what the edit changes: composers send the whole draft back, so a text
 * longer than the limit written since must not block a change to another field.
 */
export function readPostWords(
  stored: PostWords,
  sent: { readonly [Key in keyof PostWords]?: unknown },
): { words: PostWords } | { refusal: PostWordsRefusal } {
  const has = (key: keyof PostWords) => Object.prototype.hasOwnProperty.call(sent, key);

  const body = has('body') ? readBody(sent.body) : stored.body;
  if (body && body !== stored.body && body.length > BODY_MAX_LENGTH) {
    return { refusal: { error: `Post text is limited to ${BODY_MAX_LENGTH} characters.`, field: 'body' } };
  }

  // The owner read APIs substitute "Untitled post"/"Untitled note" for an empty title, and the
  // composers send the whole hydrated draft back: the fallback echoed over an empty stored title
  // means "unchanged", or it would be stored and the marketplace's placeholder gate would refuse
  // every public save from then on.
  const submittedTitle = has('title') ? trimmed(sent.title) : stored.title;
  const title = submittedTitle && !trimmed(stored.title) && isOwnerPostTitleFallback(submittedTitle)
    ? stored.title
    : submittedTitle;
  if (title && title !== stored.title && title.length > TITLE_MAX_LENGTH) {
    return { refusal: { error: `Titles are limited to ${TITLE_MAX_LENGTH} characters.`, field: 'title' } };
  }

  // Both sides are trimmed: an older row may keep whitespace.
  const description = has('description') ? trimmed(sent.description) : stored.description;
  if (description && trimmed(description) !== trimmed(stored.description) && description.length > DESCRIPTION_MAX_LENGTH) {
    return { refusal: { error: `Descriptions are limited to ${DESCRIPTION_MAX_LENGTH} characters.`, field: 'description' } };
  }

  return { words: { title, description, body } };
}
