/**
 * How the web composer of a post of several creations reads the answer of its create
 * (`POST /api/posts`), by the rules the post composer reads its own by (`NewPostClient`,
 * `createPost.idempotency` in `contracts/mobile-api-v1.json`):
 *
 * - a post made is where the composer goes, and a publish the server ended as a private draft
 *   (409 `POST_SAVED_AS_DRAFT`) is the post, made, with the server's words;
 * - a key whose earlier try is still running (409 `POST_CREATE_IN_PROGRESS`), throttling and a
 *   server error keep the key, so the next press answers the same post; a key the server can no
 *   longer use (409 `IDEMPOTENCY_KEY_CONFLICT`) and any other refusal, which wrote nothing, end it;
 * - the refusal a public post gets for an account with no name or handle (`field: 'profile'`) is
 *   one the composer answers in place, by asking for both.
 *
 * Max review of PR 1156: the key was never dropped on a conflict, so a publish whose function
 * died left the composer stuck until a reload, and a draft was shown as a failure.
 */

import { getSafeInternalReturnPath } from '@/lib/share';

const POSTS_IN_STUDIO = '/creations?view=posts';
const FALLBACK_MESSAGE = 'Could not publish this post. Try again.';
const SAVED_AS_DRAFT_MESSAGE = 'It is private and could not be made public.';

export type PostTogetherCreateOutcome =
  | { kind: 'made'; path: string; notice: string | null }
  | {
    kind: 'refused';
    message: string;
    dropKey: boolean;
    needsIdentity: boolean;
    actionHref?: string;
    actionLabel?: string;
  };

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function readPostTogetherCreateOutcome(status: number, data: Record<string, unknown>): PostTogetherCreateOutcome {
  const ok = status >= 200 && status < 300;
  if (ok && data.success === true) {
    return { kind: 'made', path: text(data.showcasePath) ?? POSTS_IN_STUDIO, notice: null };
  }
  const code = text(data.code);
  if (status === 409 && code === 'POST_SAVED_AS_DRAFT' && text(data.postId)) {
    // Private, so it has no page of its own: Studio's posts hold it, with its editor.
    return { kind: 'made', path: POSTS_IN_STUDIO, notice: `Saved as a draft. ${text(data.error) ?? SAVED_AS_DRAFT_MESSAGE}` };
  }
  const keepsKey = status === 429 || status >= 500 || !(status >= 400) || (status === 409 && code === 'POST_CREATE_IN_PROGRESS');
  const actionHref = text(data.actionHref);
  const actionLabel = text(data.actionLabel);
  return {
    kind: 'refused',
    message: text(data.error) ?? FALLBACK_MESSAGE,
    dropKey: !keepsKey,
    needsIdentity: data.field === 'profile',
    ...(actionHref ? { actionHref } : {}),
    ...(actionLabel ? { actionLabel } : {}),
  };
}

/**
 * Where the editor of such a post goes back to, on Save, Back and Cancel: the place it was opened
 * from when the address names one on this site (Studio's `returnTo`), else the post's page, which
 * is served only for a post that is public or shared by link and not archived; any other post is
 * found in Studio's posts.
 */
export function postTogetherEditorReturnPath(
  post: { id: string; visibility: string | null; archivedAt: string | null },
  returnTo: string | null | undefined,
): string {
  const hasPage = !post.archivedAt && (post.visibility === 'public' || post.visibility === 'unlisted');
  return getSafeInternalReturnPath(returnTo ?? null, hasPage ? `/showcase/${post.id}` : POSTS_IN_STUDIO);
}
