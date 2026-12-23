import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError, logBackendWarning } from '@/lib/backend-logger';
import { MODERATED_CHARACTERS_PER_REQUEST, moderateGenerationContent } from '@/lib/generation-content-moderation';
import { getGenerationPromptSafetyViolation } from '@/lib/generation-prompt-safety';
import { applyPostModerationAction } from '@/lib/moderation-ops';

/**
 * Whether a post going public is sexual, so it is published mature whatever its
 * creator chose.
 *
 * The owner, 2026-11-30: the website's generation is open, and every post is
 * shown in the apps' feeds, which Google Play and App Review judge. A mature
 * post is covered (`coverNsfwContent`), left out of For You, and opened only by
 * an adult who allows mature content on the website; Android never opens one.
 * Only its creator used to mark a post mature, so a sexual post made on the
 * website, or made elsewhere and uploaded, would show in the apps uncovered.
 *
 * OpenAI's moderation model (`generation-content-moderation`) reads the post's
 * words: its title, description and body, with the prompt of the creation it
 * shows. The callers (`showcase-publish-service`, `post-publish-service`,
 * `post-update-service`, `post-lifecycle-service`, `media-template-service`):
 *
 * - publish a post whose words are rated sexual as mature;
 * - refuse one rated sexual about a minor, which never goes live, and hide one
 *   already live (`hidePostRatedAboutMinors`). A post its creator marked mature
 *   is still read for that: OpenAI rates minors in text only;
 * - publish one whose words could not be checked (OpenAI down or out of quota)
 *   as mature too: covering a post refuses nothing. Only where no key is
 *   configured is nothing asked or covered.
 *
 * Its pictures and clips are not read (owner, 2026-12-03: "remove it"). Until
 * then each picture went to OpenAI by a signed link and each clip as a grid of
 * nine frames, and a file OpenAI could not answer for in four seconds covered
 * the post as mature: it took 3.6 to 4.1 seconds to fetch one 1 MB picture from
 * storage, so a harmless post came out mature about every other time
 * (`post_content_moderation_unchecked`, "picture check failed"). What stands in
 * front of a sexual picture now is the start-time checks of the creation it
 * shows and the words above. A picture or clip made elsewhere and uploaded
 * under clean words is published uncovered unless its creator marks it mature.
 * A template's example is not read either (owner, 2026-12-04: "no need of
 * screening on templates for now"): its name and description are.
 */

export type PostContentVerdict = {
  sexual: boolean;
  /** OpenAI rated the post sexual about a minor: the caller refuses it. */
  minors: boolean;
  /** Its words were read and answered for. */
  checked: boolean;
  /** A key is set: a post that was not checked is covered. */
  configured: boolean;
};

export type PostContentModerationDependencies = {
  moderate: typeof moderateGenerationContent;
};

/** Answered for a post rated sexual about a minor; the moderators read the log. */
export const POST_CONTENT_REFUSED_MESSAGE = 'This post can’t be published on Magic Booklet.';

/** The longest text a post is read as whole: what one request answers in time. */
export const JOINED_TEXT_CHARACTERS = MODERATED_CHARACTERS_PER_REQUEST;

/**
 * The post as one text, or as several that each carry its own words where it is longer than one can
 * be (a project's prompts): a minor named in the title and a sexual prompt are read together
 * whichever part the prompt falls in. None for a post of a single text, which is read already.
 */
function joinedTexts(words: readonly string[], texts: readonly string[]): string[] {
  const parts: string[][] = [[]];
  const lead = words.reduce((characters, text) => characters + text.length + 1, 0);
  let characters = lead;
  for (const text of texts) {
    if (parts.at(-1)!.length > 0 && characters + text.length > JOINED_TEXT_CHARACTERS) {
      parts.push([]);
      characters = lead;
    }
    parts.at(-1)!.push(text);
    characters += text.length + 1;
  }
  return parts.flatMap((part) => (words.length + part.length > 1 ? [[...words, ...part].join('\n')] : []));
}

/** Whether a post that could not be checked is covered: only with a key configured. */
export function postNeedsCover(verdict: PostContentVerdict): boolean {
  return verdict.sexual || (verdict.configured && !verdict.checked);
}

export async function checkPostContent(
  params: {
    adminSupabase: SupabaseClient;
    /** The post's own words, its title, description and body: each part it is read in starts with them. */
    words: ReadonlyArray<string | null | undefined>;
    /** What stands under them: the prompts of the creations it shows, and a project's shot titles. */
    texts: ReadonlyArray<string | null | undefined>;
    /**
     * What stood on the post already and was read when it went on show. The word gate reads it with
     * the rest, since a minor in one text and something sexual in another are one post; OpenAI is
     * not asked about it again, or a caption fix on a long project would send all of it once more.
     */
    alongside?: ReadonlyArray<string | null | undefined>;
    /** Ids for the logs: never the post's words. */
    context?: Record<string, string | null | undefined>;
    /**
     * For a post its creator marked mature: its words alone, for minors alone.
     * Covering is already decided; only a minor still refuses it.
     */
    minorsOnly?: boolean;
  },
  dependencies: Partial<PostContentModerationDependencies> = {},
): Promise<PostContentVerdict> {
  // Without a key there is no one to ask.
  if (!dependencies.moderate && !process.env.OPENAI_API_KEY?.trim()) {
    return { sexual: false, minors: false, checked: false, configured: false };
  }
  const moderate = dependencies.moderate ?? moderateGenerationContent;
  const written = (texts: ReadonlyArray<string | null | undefined> = []) => (
    texts.filter((text): text is string => typeof text === 'string' && text.trim().length > 0)
  );
  const words = written(params.words);
  const fields = written(params.texts);
  // The post is read as one text too, so a minor named in its title and a sexual
  // body are one post (OpenAI rates each input alone); the word gate reads its
  // fields together for the same reason.
  const texts = [...words, ...fields, ...joinedTexts(words, fields)];
  if (getGenerationPromptSafetyViolation([...words, ...fields, ...written(params.alongside)]) === 'minor_sexualization') {
    return { sexual: true, minors: true, checked: true, configured: true };
  }

  if (params.minorsOnly) {
    if (texts.length === 0) return { sexual: false, minors: false, checked: true, configured: true };
    const verdict = await moderate({ prompts: texts, imageUrls: [], mode: 'minors_only' });
    if (verdict.outcome === 'refused') return { sexual: true, minors: true, checked: true, configured: true };
    return { sexual: false, minors: false, checked: verdict.outcome === 'allowed', configured: true };
  }

  const verdict = await moderate({ prompts: texts, imageUrls: [], mode: 'full' });
  if (verdict.outcome === 'refused') {
    return { sexual: true, minors: verdict.category === 'sexual/minors', checked: true, configured: true };
  }
  const checked = verdict.outcome === 'allowed';
  if (!checked) {
    logBackendWarning('post_content_moderation_unchecked', { ...params.context, reason: verdict.reason });
  }
  return { sexual: false, minors: false, checked, configured: true };
}

/**
 * Hides a live post the check rated sexual about a minor, as a moderator's
 * `hide` would (`applyPostModerationAction`): it leaves every feed at once, its
 * audit row is the moderators' record, and they decide whether to take it down
 * or restore it. Needs `ADMIN_REVIEWER_USER_ID`, the account such actions are
 * filed under; without it, or if the action fails, the error log is the record.
 */
export async function hidePostRatedAboutMinors(
  adminSupabase: SupabaseClient,
  postId: string,
  context: Record<string, string | null | undefined> = {},
  apply: typeof applyPostModerationAction = applyPostModerationAction,
): Promise<boolean> {
  const reviewerId = process.env.ADMIN_REVIEWER_USER_ID?.trim();
  if (!reviewerId) {
    logBackendError('post_content_moderation_minors_not_hidden', { ...context, postId, reason: 'ADMIN_REVIEWER_USER_ID is not set' });
    return false;
  }
  try {
    const result = await apply(adminSupabase, {
      postId,
      reviewerId,
      action: 'hide',
      reason: 'Automatic: the content check rated this post sexual content involving a minor (post-content-moderation).',
      idempotencyKey: `content-check-minors:${postId}:${new Date().toISOString().slice(0, 13)}`,
    });
    if (result.status === 'applied' || result.status === 'already_applied') return true;
    logBackendError('post_content_moderation_minors_not_hidden', { ...context, postId, reason: result.status });
    return false;
  } catch (error) {
    logBackendError('post_content_moderation_minors_not_hidden', { ...context, postId, error });
    return false;
  }
}
