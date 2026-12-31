import type { SupabaseClient } from '@supabase/supabase-js';

import { isOwnOrLinkedAccountId } from '@/lib/account-identity';
import { logBackendError } from '@/lib/backend-logger';
import { postHoldsCreation } from '@/lib/post-creation-items';
import { resolveRemixAccess, type RemixAccessGeneration } from '@/lib/remix-access';
import { isEditedFilm } from '@/lib/edited-film';
import { isPresetResultGeneration } from '@/lib/preset-result';
import { isTemplateResultGeneration } from '@/lib/template-result';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class SourceGenerationValidationError extends Error {
  status: number;
  /** The refusal's own code, where a client tells it apart; the route answers the generic one otherwise. */
  code?: string;

  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.name = 'SourceGenerationValidationError';
    this.status = status;
    if (code) this.code = code;
  }
}

/**
 * What a start is told when its source is not the caller's to start from: a creation that does not
 * exist, someone's private one, and one shared by link whose link the start does not name
 * (`sourcePostId`) all get these words, so the answer never says which. Both clients show a
 * start's refusal as the server words it, an installed app from before `sourcePostId` included,
 * whose remix of a post shared by link is refused here until it has the app's half: so the words
 * say what a person can do now, which is the website. They name no app update: the server's half
 * is live before the app's half reaches phones, and an app takes that update by itself.
 */
export const SOURCE_NOT_FOUND =
  'We can’t start from this original. It may be private or deleted. If it was shared with you by link, open the link at magicbooklet.com to remix it.';

/**
 * The post a start says it came from (`sourcePostId` on every start route): a uuid, trimmed and in
 * lower case as the database answers one, or null for anything else. It is only ever compared with
 * a post's id read by the creation, never put in a query.
 */
export function readSourcePostId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const postId = raw.trim().toLowerCase();
  return UUID_PATTERN.test(postId) ? postId : null;
}

export async function resolveSourceGenerationId(
  adminSupabase: SupabaseClient,
  userId: string,
  rawSourceGenerationId: unknown,
  {
    callerIsGuest,
    sourcePostId = null,
  }: {
    /** The caller is a guest identity (`isGuestUser`), which Remix serves only its own creations. */
    callerIsGuest: boolean;
    /**
     * The post the start says it came from (`readSourcePostId`). Asked only of a creation shared
     * by link, where it is the key; a public source and the caller's own are read as before.
     */
    sourcePostId?: string | null;
  },
): Promise<string | null> {
  if (typeof rawSourceGenerationId !== 'string' || rawSourceGenerationId.trim().length === 0) {
    return null;
  }

  // `generations.id` is a uuid column, so any other shape can never resolve.
  // Rejecting it up front keeps malformed client input out of the query and
  // avoids uuid cast failures surfacing as server errors.
  const sourceGenerationId = rawSourceGenerationId.trim();
  if (!UUID_PATTERN.test(sourceGenerationId)) {
    throw new SourceGenerationValidationError(SOURCE_NOT_FOUND);
  }

  // Callers MUST pass a service-role client: authenticated clients hold no
  // read grant on `is_public`, so a user-scoped read errors for every row.
  // The ownership/public check below is therefore the sole visibility gate.
  // Keeping the filter out of the query also avoids interpolating values into
  // a PostgREST `.or()` expression, which postgrest-js does not escape.
  const { data, error } = await adminSupabase
    .from('generations')
    .select('id, user_id, is_public, template_run_id, template_run_step_id, preset_version_id, model, remix_recipe_mode')
    .eq('id', sourceGenerationId)
    .maybeSingle();

  if (error) {
    throw new SourceGenerationValidationError('Failed to validate the remix source.', 500);
  }

  // A private source is still the caller's own when it was made under a guest
  // identity since linked to them. Recreate restores exactly those creations,
  // and they keep their guest UUID for good.
  if (!data) {
    throw new SourceGenerationValidationError(SOURCE_NOT_FOUND);
  }
  // Someone else's creation that is not public is theirs alone, unless they shared
  // it by link ("Anyone with the link", owner 2026-12-02) and the start names that
  // link's post (`sourcePostId`, 2026-12-03): then it is a source as a public one
  // is. The link is the key here as at the remix entry points. A creation's id
  // outlives a link (its creator can delete the post and share the creation again),
  // so the id alone, or with the id of a post it is no longer shared by, is refused
  // in the words every creation that is not the caller's to see is refused in.
  // A check that cannot be made fails the start: a guess either credits a creation
  // that was never shared or refuses one that was.
  let sharedByLink = false;
  // The start names a post that holds this creation as one of several: that post is the one the
  // remix gate is asked about, whether or not the creation is public on a post of its own.
  let namedItemPost = false;
  if (!data.is_public && !(await isOwnOrLinkedAccountId(adminSupabase, userId, data.user_id))) {
    const linkOnlyPostId = await loadLinkOnlyPostId(adminSupabase, sourceGenerationId);
    const namedByLink = Boolean(linkOnlyPostId) && linkOnlyPostId === sourcePostId;
    // Or one of several creations on the post the start names (a multi-creation post, owner
    // 2026-12-22): such a creation need not be public itself, and is reached through that post
    // as a link-only one is through its link, while that post is on show. One made private or
    // archived ends it as a link ends. The remix gate below asks the rest of that post.
    if (!namedByLink) {
      if (!(await namedShownPostHoldsCreation(adminSupabase, sourcePostId, sourceGenerationId))) {
        throw new SourceGenerationValidationError(SOURCE_NOT_FOUND);
      }
      namedItemPost = true;
    }
    sharedByLink = true;
  } else if (data.is_public && sourcePostId) {
    // A creation may be on a post of its own and in a post of several (owner, 2026-12-22). Asked
    // with no post, the gate answers for the creation's own post, whose recipe the caller may
    // never have claimed: the run then lost its source, and with it its credit and its remix
    // terms (max review of PR 1156, finding 3).
    namedItemPost = await namedPostHoldsCreation(adminSupabase, sourcePostId, sourceGenerationId);
  }

  // Nobody remixes a template's result (`remix-access.ts`), but a create page
  // sends the `remix` id of its own URL with every start. The run goes ahead as
  // an ordinary one, and the result is never credited with a remix.
  // A one-tap template's result likewise (`preset-result.ts`), and a film cut in Edit (`edited-film.ts`).
  if (isTemplateResultGeneration(data) || isPresetResultGeneration(data) || isEditedFilm(data)) return null;

  // The id kept here credits the post with a remix and tells its creator
  // (`record_completed_post_remix`, `notifyCompletedRemix`). So a public source,
  // or one shared by link, counts only when Remix would hand the caller its
  // recipe now: the post exposed, no block between the two, no recipe locked to
  // the caller. The create page sends its URL's id even after Remix refused, so
  // a refusal starts an ordinary run, as a template result does.
  if (data.is_public || sharedByLink) {
    // Remix serves a guest only its own creations, and `resolveRemixAccess`
    // does not ask who is a guest: `/api/remix-source` answers a guest 403 for
    // anyone else's before asking it, as here, and the proxy keeps guests off
    // `/api/showcase/remix`.
    if (callerIsGuest && (sharedByLink || !(await isOwnOrLinkedAccountId(adminSupabase, userId, data.user_id)))) return null;
    const allowed = sharedByLink || namedItemPost
      ? await linkOnlyRemixAllowed(adminSupabase, userId, data, sourcePostId)
      : await remixWouldBeAllowed(adminSupabase, userId, data);
    if (!allowed) {
      // The link also carries the run's remix terms (`record_generation_remix_terms`):
      // a run that left it would go out free. Someone who holds this post's
      // recipe on paid terms has its prompt in their creator: they paid for it,
      // or claimed it free and it is paid now (owner, 2026-11-06: "B's recipe
      // must be paid"). When they can no longer remix it (a block since, the post
      // archived, the recipe taken down) the run does not start from it rather
      // than start as an ordinary one (owner, 2026-11-05: paid stays paid).
      // Anyone else's refused remix still starts as an ordinary run, as before:
      // they never had the prompt.
      if (await holdsPaidRecipeOf(adminSupabase, userId, sourceGenerationId)) {
        throw new SourceGenerationValidationError(
          REMIX_SOURCE_NO_LONGER_REMIXABLE,
          409,
          REMIX_SOURCE_NO_LONGER_REMIXABLE_CODE,
        );
      }
      return null;
    }
  }

  return sourceGenerationId;
}

export const REMIX_SOURCE_NO_LONGER_REMIXABLE_CODE = 'REMIX_SOURCE_NO_LONGER_REMIXABLE';
export const REMIX_SOURCE_NO_LONGER_REMIXABLE =
  "This post can't be remixed any more, so this run can't start from it. Your recipe is still in your library: start a new creation from it.";

/**
 * The id of the post someone else's creation that is not public is shared by link
 * through, or null where it has none. Only the visibility is asked: whether the
 * post is archived, held or closed to remixes is the remix gate's question, and
 * its refusal starts the link holder's run as an ordinary one where a start that
 * does not name this post answers 400.
 */
async function loadLinkOnlyPostId(adminSupabase: SupabaseClient, generationId: string): Promise<string | null> {
  const { data, error } = await adminSupabase
    .from('posts')
    .select('id, visibility')
    .eq('generation_id', generationId)
    .maybeSingle();
  if (error) {
    logBackendError('failed_to_read_post_of_link_only_source', { error });
    throw new SourceGenerationValidationError('Failed to validate the remix source.', 500);
  }
  const post = data as { id: string; visibility: string | null } | null;
  return post?.visibility === 'unlisted' ? post.id.toLowerCase() : null;
}

/** Whether the post a start names holds the creation as one of its items. A check that cannot be made fails the start. */
async function namedPostHoldsCreation(adminSupabase: SupabaseClient, sourcePostId: string | null, generationId: string) {
  try {
    return await postHoldsCreation(adminSupabase, sourcePostId, generationId);
  } catch (error) {
    logBackendError('failed_to_read_named_post_of_source', { error });
    throw new SourceGenerationValidationError('Failed to validate the remix source.', 500);
  }
}

/**
 * Whether the post a start names holds the creation and is on show: public or shared by link, and
 * not archived. The only way to a creation that is not public itself, so it is asked of the post
 * as well as of its media. A check that cannot be made fails the start.
 */
async function namedShownPostHoldsCreation(adminSupabase: SupabaseClient, sourcePostId: string | null, generationId: string) {
  if (!(await namedPostHoldsCreation(adminSupabase, sourcePostId, generationId))) return false;
  const { data, error } = await adminSupabase
    .from('posts')
    .select('id, visibility, archived_at')
    .eq('id', sourcePostId as string)
    .maybeSingle();
  if (error) {
    logBackendError('failed_to_read_named_post_of_source', { error });
    throw new SourceGenerationValidationError('Failed to validate the remix source.', 500);
  }
  const post = data as { visibility: string | null; archived_at: string | null } | null;
  return Boolean(post) && (post?.visibility === 'public' || post?.visibility === 'unlisted') && !post?.archived_at;
}

/**
 * Whether the caller may remix a link-only post's creation now. Unlike
 * `remixWouldBeAllowed`, a check that cannot be made throws: crediting by mistake
 * here would credit a creation that is on no list.
 */
async function linkOnlyRemixAllowed(
  adminSupabase: SupabaseClient,
  userId: string,
  generation: RemixAccessGeneration,
  sourcePostId: string | null,
) {
  try {
    const access = await resolveRemixAccess({
      adminSupabase,
      viewerUserId: userId,
      generation,
      sourcePostId,
    });
    return access.allowed;
  } catch (error) {
    logBackendError('failed_to_check_remix_access_for_link_only_source', { error });
    throw new SourceGenerationValidationError('Failed to validate the remix source.', 500);
  }
}

/**
 * Whether the remix may go ahead now. The answer credits the post and tells its
 * creator, and the link it keeps carries the run's terms, so a check that
 * cannot be made keeps the link: crediting a remix by mistake costs less than a
 * paid version going out free.
 */
async function remixWouldBeAllowed(
  adminSupabase: SupabaseClient,
  userId: string,
  generation: RemixAccessGeneration,
) {
  try {
    const access = await resolveRemixAccess({ adminSupabase, viewerUserId: userId, generation });
    return access.allowed;
  } catch (error) {
    logBackendError('failed_to_check_remix_access_for_source_generation', { error });
    return true;
  }
}

/**
 * Whether the caller, or a guest linked to them, holds the recipe on the source's post on paid
 * terms: paid for it, or holds it while it is paid (`remix_source_held_paid`).
 */
async function holdsPaidRecipeOf(adminSupabase: SupabaseClient, userId: string, sourceGenerationId: string) {
  const { data, error } = await adminSupabase.rpc('remix_source_held_paid', {
    p_user_id: userId,
    p_source_generation_id: sourceGenerationId,
  });
  if (error) {
    throw new SourceGenerationValidationError('Failed to validate the remix source.', 500);
  }
  return data === true;
}
