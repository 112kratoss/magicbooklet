import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import {
  applyAdminGenerationModeration,
  hidePostsOfRemovedCreation,
  type AdminGenerationModerationAction,
  type AdminGenerationModerationResult,
} from '@/lib/admin-generation-moderation-service';
import { loadAdminGenerations, type AdminGenerationRow } from '@/lib/admin-generations-service';
import { loadAdminPeople, type AdminPerson } from '@/lib/admin-people';
import { loadAdminPostTitles, loadAdminPosts, type AdminPostRow, type AdminPostTitle } from '@/lib/admin-posts-service';
import {
  applyPostModerationAction,
  listOpenModerationReports,
  listResolvedModerationReports,
  resolvePostReport,
  resolveSubjectReport,
  type ModerationHistorySnapshot,
  type ModerationQueueSnapshot,
  type PostModerationAction,
  type PostModerationActionResult,
  type PostReportResolution,
  type SubjectReportResolution,
} from '@/lib/moderation-ops';
import {
  invalidateShowcaseFeedAndRefreshEveryPage,
  invalidateShowcaseFeedCache,
} from '@/lib/showcase-feed-cache';

/**
 * Admin console wrapper over the existing moderation ops core.
 *
 * The console and `npm run ops:moderation` deliberately share
 * `moderation-ops.ts`: take-down remains one transactional RPC plus verified
 * storage revocation regardless of which front-end triggered it. The only thing
 * this layer adds is that the reviewer id comes from the authenticated session
 * rather than a hand-typed `--reviewer-id` flag.
 */

export type AdminModerationQueue = ModerationQueueSnapshot & {
  openCount: number;
  oldestOpenAt: string | null;
  /** The generations reports name, by id: a report holds an id and the reporter's words. */
  generations: Map<string, AdminGenerationRow>;
  /** The reported posts, by id: pictures and titles covered as on the Posts page. */
  posts: Map<string, AdminPostRow>;
  /** Everyone the queue names, by id. */
  people: Map<string, AdminPerson>;
};

export async function countOpenModerationReports(client: SupabaseClient): Promise<number> {
  const [postReports, subjectReports] = await Promise.all([
    client.from('post_reports').select('id', { count: 'exact', head: true }).eq('status', 'open'),
    client
      .from('moderation_reports')
      .select('id', { count: 'exact', head: true })
      .in('status', ['open', 'reviewing']),
  ]);

  if (postReports.error) throw postReports.error;
  if (subjectReports.error) throw subjectReports.error;

  return (postReports.count ?? 0) + (subjectReports.count ?? 0);
}

export async function collectAdminModerationQueue(
  client: SupabaseClient,
  options: { limit?: number } = {},
): Promise<AdminModerationQueue> {
  const snapshot = await listOpenModerationReports(client, { limit: options.limit ?? 100 });

  const createdTimestamps = [
    ...snapshot.postReports.map((report) => report.createdAt),
    ...snapshot.subjectReports.map((report) => report.createdAt),
  ].filter(Boolean).sort();

  const present = (ids: Array<string | null | undefined>) => [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const [generations, posts] = await Promise.all([
    loadAdminGenerations(client, present(snapshot.subjectReports.map((report) => report.generationId))),
    loadAdminPosts(client, present(snapshot.postReports.map((report) => report.post?.id))),
  ]);
  const people = await loadAdminPeople(client, [
    ...snapshot.postReports.map((report) => report.post?.userId),
    ...snapshot.subjectReports.flatMap((report) => [
      report.reportedUserId, report.comment?.authorUserId, report.template?.creatorUserId,
    ]),
    ...[...generations.values()].map((generation) => generation.userId),
  ]);

  return {
    ...snapshot,
    openCount: snapshot.postReports.length + snapshot.subjectReports.length,
    oldestOpenAt: createdTimestamps[0] ?? null,
    generations,
    posts,
    people,
  };
}

export const ADMIN_MODERATION_HISTORY_PAGE_SIZE = 25;

/** A resolved report plus the operator name behind the reviewer id. */
export type AdminModerationHistory = ModerationHistorySnapshot & {
  reviewers: Record<string, { username: string | null; displayName: string | null }>;
  /** The posts decided on, by id: titles covered as on the Posts page. One deleted since is not here. */
  postTitles: Map<string, AdminPostTitle>;
  pageSize: number;
  /**
   * Separate offsets because the two families are separate tables with very
   * different volumes: a shared cursor would page a short list past its end
   * whenever the operator advanced the long one.
   */
  postOffset: number;
  subjectOffset: number;
};

/**
 * Reviewer ids are `auth.users` ids, which mean nothing on screen. Resolving
 * them through `profiles` keeps the id as the durable record while giving the
 * operator a name to read. A reviewer with no profile row degrades to the bare
 * id rather than dropping the decision from the history.
 */
async function hydrateReviewerNames(
  client: SupabaseClient,
  reviewerIds: string[],
): Promise<AdminModerationHistory['reviewers']> {
  const uniqueIds = [...new Set(reviewerIds)];
  if (uniqueIds.length === 0) return {};

  const { data, error } = await client
    .from('profiles')
    .select('id, username, display_name')
    .in('id', uniqueIds);
  if (error) throw error;

  const reviewers: AdminModerationHistory['reviewers'] = {};
  for (const row of (data ?? []) as Array<Record<string, unknown>>) {
    reviewers[String(row.id)] = {
      username: (row.username as string | null) ?? null,
      displayName: (row.display_name as string | null) ?? null,
    };
  }
  return reviewers;
}

export async function collectAdminModerationHistory(
  client: SupabaseClient,
  options: { postOffset?: number; subjectOffset?: number; pageSize?: number } = {},
): Promise<AdminModerationHistory> {
  const pageSize = options.pageSize ?? ADMIN_MODERATION_HISTORY_PAGE_SIZE;
  const postOffset = options.postOffset ?? 0;
  const subjectOffset = options.subjectOffset ?? 0;

  const snapshot = await listResolvedModerationReports(client, {
    limit: pageSize,
    postOffset,
    subjectOffset,
  });

  const reviewerIds = [
    ...snapshot.postReports.map((report) => report.reviewedBy),
    ...snapshot.subjectReports.map((report) => report.reviewedBy),
  ].filter((id): id is string => Boolean(id));

  const [reviewers, postTitles] = await Promise.all([
    hydrateReviewerNames(client, reviewerIds),
    loadAdminPostTitles(client, [...new Set(snapshot.postReports.map((report) => report.postId))]),
  ]);

  return {
    ...snapshot,
    reviewers,
    postTitles,
    pageSize,
    // The snapshot's offsets, not the requested ones: a request past the end
    // falls back to the first page and the pager must say so.
    postOffset: snapshot.offsets.postReports,
    subjectOffset: snapshot.offsets.subjectReports,
  };
}

export async function applyAdminPostReportDecision(
  client: SupabaseClient,
  options: {
    reportId: string;
    reviewerId: string;
    action: 'take_down' | 'dismiss';
    resolutionNote: string;
  },
): Promise<PostReportResolution> {
  // A rationale is mandatory in the console even though the RPC accepts null:
  // the audit record is the only durable explanation of why content was
  // removed, and an empty note makes an appeal impossible to answer.
  const note = options.resolutionNote.trim();
  if (!note) {
    throw new Error('A resolution note is required.');
  }

  let resolution: PostReportResolution;
  try {
    resolution = await resolvePostReport(client, {
      reportId: options.reportId,
      reviewerId: options.reviewerId,
      action: options.action,
      resolutionNote: note,
    });
  } catch (error) {
    // A take-down commits before its media cleanup, which can fail, and
    // refuses the same way on every retry for media outside the post's scope:
    // the post may be hidden already, so cached pages stop serving it first.
    if (options.action === 'take_down') invalidateFeedAfterFailure();
    throw error;
  }

  // Hiding the post is not enough on its own: cached feed pages keep serving it
  // until their tag is revalidated. This lives here rather than in
  // moderation-ops.ts because that module is also driven by the tsx ops CLI,
  // where next/cache does not exist. The CLI asks the app to do it instead
  // (/api/cron/showcase-feed-invalidate, from scripts/ops/moderation-ops.ts);
  // when that request cannot be made, the signed-out home page keeps the post
  // for up to its 15-minute window.
  //
  // The predicate matches the one moderation-ops uses to decide media
  // revocation, so a retried take-down re-invalidates just as it re-sweeps.
  const tookDownPost = resolution.status === 'taken_down'
    || (resolution.status === 'already_resolved' && resolution.resolutionAction === 'take_down');
  if (tookDownPost) {
    invalidateShowcaseFeedCache();
  }

  return resolution;
}

export async function applyAdminSubjectReportDecision(
  client: SupabaseClient,
  options: {
    reportId: string;
    reviewerId: string;
    action: 'resolve' | 'dismiss';
    resolutionNote: string;
  },
): Promise<SubjectReportResolution> {
  // Same standard the post-report path already enforces: the audit record is
  // the only durable explanation of why a decision was made.
  const note = options.resolutionNote.trim();
  if (!note) {
    throw new Error('A resolution note is required.');
  }

  return resolveSubjectReport(client, { ...options, resolutionNote: note });
}


/**
 * Proactive post moderation — no report required.
 *
 * The feed cache invalidation matters on every action, not just removals: a
 * restored post stays absent from cached pages until its tag is revalidated,
 * so an operator undoing a mistake would otherwise watch nothing happen for up
 * to the feed's revalidate window and reasonably conclude the tool is broken.
 * A hide or a take-down expires every cached page at once; a restore removes
 * nothing, so the post's own page (a not-found since the hide) is dropped at
 * once and every other page is refreshed in the background (this layer does
 * not know the post's creator, and the post's remixes credit it again).
 *
 * As with the report path this lives here rather than in `moderation-ops.ts`,
 * which is also driven by the tsx ops CLI where `next/cache` does not exist.
 */
export async function applyAdminPostModeration(
  client: SupabaseClient,
  options: {
    postId: string;
    reviewerId: string;
    action: PostModerationAction;
    reason: string;
    idempotencyKey: string;
  },
): Promise<PostModerationActionResult> {
  const reason = options.reason.trim();
  if (!reason) {
    throw new Error('A reason is required.');
  }

  let result: PostModerationActionResult;
  try {
    result = await applyPostModerationAction(client, { ...options, reason });
  } catch (error) {
    // As on the report path: a take-down commits before its media cleanup,
    // which can fail after the post is hidden.
    invalidateFeedAfterFailure();
    throw error;
  }

  if (result.status === 'applied' || result.status === 'already_applied') {
    if (options.action === 'restore') {
      // The post's page and its legacy address (its creation's id) may each
      // hold a not-found since the hide.
      const creationId = await loadPostCreationId(client, result.postId);
      invalidateShowcaseFeedAndRefreshEveryPage({ postIds: creationId ? [result.postId, creationId] : [result.postId] });
    } else {
      invalidateShowcaseFeedCache();
    }
  }

  return result;
}

/**
 * An operator's removal or restore of a creation, with the cached pages it has to expire (third
 * review of PR 1156, finding 3).
 *
 * A removal hides every post that holds the creation, and a hidden post stays on the cached feeds
 * and on its own cached page until their tags are revalidated: the signed-out home for up to 15
 * minutes, the post's page for up to an hour. The console's own post hide expires them above; the
 * removal, which makes the same hides, expired nothing. A restore brings those posts back, and is
 * treated as a post's restore is: each post's page, and the creation's address, may hold a
 * not-found since the hide. Either one that failed may have changed some posts first.
 *
 * Here for the reason given above: `moderation-ops.ts` is also driven by the tsx ops CLI.
 */
export async function applyAdminCreationModeration(
  client: SupabaseClient,
  options: {
    generationId: string;
    reviewerId: string;
    action: AdminGenerationModerationAction;
    reason: string;
    idempotencyKey?: string;
  },
  apply: typeof applyAdminGenerationModeration = applyAdminGenerationModeration,
): Promise<AdminGenerationModerationResult> {
  let result: AdminGenerationModerationResult;
  try {
    result = await apply(client, options);
  } catch (error) {
    invalidateFeedAfterFailure();
    throw error;
  }
  const stands = result.status === 'applied' || result.status === 'already_applied';
  if (stands && options.action === 'remove') {
    invalidateShowcaseFeedCache();
  } else if (stands && ((result.restoredPostIds?.length ?? 0) > 0 || result.postsUnchecked)) {
    // Also where the pass over its posts failed part-way: some may be back that the answer
    // does not name, and every page is refreshed in the background either way.
    invalidateShowcaseFeedAndRefreshEveryPage({ postIds: [...(result.restoredPostIds ?? []), options.generationId] });
  } else if (!stands && options.action === 'restore') {
    // A restore that was refused may have brought its own post back and hidden it again.
    invalidateFeedAfterFailure();
  }
  return result;
}

/**
 * The posts of a creation that is already removed, gone over again (`hidePostsOfRemovedCreation`),
 * with the cached pages a hide has to expire. One that failed may have hidden some first.
 */
export async function applyAdminCreationPostHides(
  client: SupabaseClient,
  options: { generationId: string; reviewerId: string; reason: string },
  hide: typeof hidePostsOfRemovedCreation = hidePostsOfRemovedCreation,
): Promise<AdminGenerationModerationResult> {
  let result: AdminGenerationModerationResult;
  try {
    result = await hide(client, options);
  } catch (error) {
    invalidateFeedAfterFailure();
    throw error;
  }
  if ((result.hiddenPostIds?.length ?? 0) > 0) invalidateShowcaseFeedCache();
  return result;
}

/**
 * The creation a post was made from, whose id is a legacy address of the
 * post's page. Null for a post made from none, and when it cannot be read: the
 * legacy address then waits for the background refresh every page gets.
 */
async function loadPostCreationId(client: SupabaseClient, postId: string): Promise<string | null> {
  try {
    const { data, error } = await client.from('posts').select('generation_id').eq('id', postId).maybeSingle();
    if (error) return null;
    const generationId = (data as { generation_id?: unknown } | null)?.generation_id;
    return typeof generationId === 'string' && generationId ? generationId : null;
  } catch {
    return null;
  }
}

/** Invalidates after a moderation call threw, never hiding that call's error behind its own. */
function invalidateFeedAfterFailure() {
  try {
    invalidateShowcaseFeedCache();
  } catch {
    // The caller rethrows the moderation error, which is the one to report.
  }
}
