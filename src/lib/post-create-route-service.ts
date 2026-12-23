import 'server-only';
import { logBackendError } from '@/lib/backend-logger';

import { createHash, randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

import {
  BackendRateLimitError,
  POST_MUTATION_RATE_LIMIT,
  enforceBackendRateLimit,
} from '@/lib/backend-rate-limit';
import type { RunAfterResponse } from '@/lib/deferrable-notification';
import { wakeMediaPreviewRepair, wakeMediaRepairForNewVideoCover } from '@/lib/media-repair-wake';
import {
  preparePostCreationSubmission,
  readProjectFinalCut,
  readShotTitles,
  type CreationPostSubmission,
  type PostCreationSubmissionResult,
} from '@/lib/post-creation-submission-service';
import { getMediaKindFromContentType } from '@/lib/post-media';
import {
  publishPreparedPost,
  type PostPublishResult,
} from '@/lib/post-publish-service';
import {
  listSourceToolsCatalog,
} from '@/lib/source-tools-server';
import type { SourceToolOption } from '@/lib/source-tools';
import type { ShowcaseVisibility } from '@/lib/showcase';
import type { PostResourceBundleStatus } from '@/lib/post-resource-bundles';
import {
  MULTI_CREATION_LIMITS,
  PROJECT_LIMITS,
  readSubmittedGenerationIds,
  resolveCreationItemsForPost,
  type MultiCreationRefusal,
} from '@/lib/multi-creation-post-service';
import { MULTI_CREATION_FORM_FIELD } from '../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';
import {
  PROJECT_CODES,
  PROJECT_FORM_FIELDS,
  PROJECT_REFUSALS,
  type ProjectCode,
} from '../../ugc-mobile/lib/post-project-policy/post-project-policy';

/**
 * A post an `Idempotency-Key` already names, as far as a repeated create needs it (audit
 * 2026-11-27, finding 4; `createPost.idempotency` in `contracts/mobile-api-v1.json`).
 */
export type ExistingPostForCreate = {
  userId: string;
  visibility: ShowcaseVisibility;
  isNsfw: boolean;
  postFormat: string | null;
  createdAt: string | null;
  tombstoned: boolean;
  mediaCount: number;
  bundleStatus: PostResourceBundleStatus | null;
};

type ExistingPostRead = { ok: true; post: ExistingPostForCreate | null } | { ok: false };

type CreateOwnerPostDependencies = {
  listSourceToolsCatalog?: () => Promise<SourceToolOption[]>;
  preparePostCreationSubmission?: typeof preparePostCreationSubmission;
  publishPreparedPost?: typeof publishPreparedPost;
  readExistingPostForCreate?: (adminSupabase: SupabaseClient, postId: string) => Promise<ExistingPostRead>;
  resolveCreationItemsForPost?: typeof resolveCreationItemsForPost;
  wakeMediaPreviewRepair?: () => Promise<unknown>;
};

const IDEMPOTENCY_KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** The composer's key, when the header holds a UUID; anything else is no key, and creates as before. */
export function readPostCreateIdempotencyKey(value: string | null | undefined): string | null {
  const key = value?.trim().toLowerCase() ?? '';
  return IDEMPOTENCY_KEY_PATTERN.test(key) ? key : null;
}

const CREATE_KEY_POST_ID_NAMESPACE = 'magicbooklet:composer-create-post:v1';

/**
 * The id of the post this account creates under this key. Never the key itself: a client-chosen
 * id could take a generation's id (which `/showcase/<id>` falls back to) or a deleted post's, whose
 * old links and alerts would then open the new post. Derived as the MCP path derives its ids
 * (`agentUploadPostId`): a SHA-256 of the parts, marked version 4 with RFC 4122's variant, the
 * form account deletion's path pattern takes.
 */
export function postIdForCreateKey(userId: string, key: string): string {
  const digest = createHash('sha256')
    .update(JSON.stringify([CREATE_KEY_POST_ID_NAMESPACE, userId.trim().toLowerCase(), key.trim().toLowerCase()]))
    .digest();
  const bytes = Buffer.from(digest.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * How long a claim on a key stands for the request that took it: longer than `/api/posts` can run
 * (`maxDuration` 300 s). A claim older than this belongs to a request that died.
 */
export const POST_CREATE_CLAIM_WINDOW_MS = 330_000;

const IDEMPOTENT_CREATE_IN_PROGRESS = {
  ok: false as const,
  status: 409 as const,
  body: { error: 'This post is still being saved. Try again in a moment.', code: 'POST_CREATE_IN_PROGRESS' as const },
};
const IDEMPOTENT_CREATE_CONFLICT = {
  ok: false as const,
  status: 409 as const,
  body: { error: 'This post could not be saved. Try again.', code: 'IDEMPOTENCY_KEY_CONFLICT' as const },
};
const SAVED_AS_DRAFT_MESSAGE = 'Your post was saved as a private draft, but publishing failed. Open it from your posts to publish it.';

function savedAsDraft(postId: string, bundleStatus: PostResourceBundleStatus | null) {
  return {
    ok: false as const,
    status: 409 as const,
    body: {
      error: SAVED_AS_DRAFT_MESSAGE,
      code: 'POST_SAVED_AS_DRAFT' as const,
      postId,
      visibility: 'private' as const,
      showcasePath: null,
      ownerPath: `/post/${postId}/edit`,
      resourceBundlePath: `/post/${postId}/edit#recipe`,
      resourceBundleStatus: bundleStatus,
    },
  };
}

export async function readExistingPostForCreate(
  adminSupabase: SupabaseClient,
  postId: string,
): Promise<ExistingPostRead> {
  const post = await adminSupabase
    .from('posts')
    .select('id, user_id, visibility, is_nsfw, post_format, created_at, tombstoned_at')
    .eq('id', postId)
    .maybeSingle();
  if (post.error) return { ok: false };
  if (!post.data) return { ok: true, post: null };
  const row = post.data as {
    user_id: string;
    visibility: ShowcaseVisibility;
    is_nsfw: boolean | null;
    post_format: string | null;
    created_at: string | null;
    tombstoned_at: string | null;
  };
  const [media, bundle] = await Promise.all([
    adminSupabase.from('post_media').select('id', { count: 'exact', head: true }).eq('post_id', postId),
    adminSupabase.from('post_resource_bundles').select('status').eq('post_id', postId).maybeSingle(),
  ]);
  if (media.error || typeof media.count !== 'number' || bundle.error) return { ok: false };
  return {
    ok: true,
    post: {
      userId: row.user_id,
      visibility: row.visibility,
      isNsfw: row.is_nsfw === true,
      postFormat: row.post_format,
      createdAt: row.created_at,
      tombstoned: Boolean(row.tombstoned_at),
      mediaCount: media.count,
      bundleStatus: (bundle.data as { status?: PostResourceBundleStatus } | null)?.status ?? null,
    },
  };
}

type ClaimResult = { kind: 'claimed' } | { kind: 'held'; claimedAt: string | null } | { kind: 'error' };

/**
 * Takes the key for this request before anything is written (`post_create_claims`, primary key on
 * the account and the key). Only the request that inserted the claim runs the create, so two
 * requests with one key never copy media to the same paths or write the same post row.
 */
async function claimPostCreate(
  adminSupabase: SupabaseClient,
  claim: { userId: string; key: string; postId: string },
): Promise<ClaimResult> {
  const inserted = await adminSupabase.from('post_create_claims').insert({
    user_id: claim.userId,
    idempotency_key: claim.key,
    post_id: claim.postId,
  });
  if (!inserted.error) return { kind: 'claimed' };
  if ((inserted.error as { code?: unknown }).code !== '23505') return { kind: 'error' };
  const held = await adminSupabase
    .from('post_create_claims')
    .select('claimed_at')
    .eq('user_id', claim.userId)
    .eq('idempotency_key', claim.key)
    .maybeSingle();
  if (held.error) return { kind: 'held', claimedAt: null };
  return { kind: 'held', claimedAt: (held.data as { claimed_at?: string } | null)?.claimed_at ?? null };
}

/**
 * Gives the key back once the request that took it has finished. Only that request calls this. A
 * post it made is answered from the post by every later request (the replay comes before the
 * claim); an attempt that made nothing can then run again under the key.
 */
async function releasePostCreateClaim(
  adminSupabase: SupabaseClient,
  claim: { userId: string; key: string },
) {
  try {
    const released = await adminSupabase
      .from('post_create_claims')
      .delete()
      .eq('user_id', claim.userId)
      .eq('idempotency_key', claim.key);
    if ((released as { error?: unknown }).error) throw (released as { error?: unknown }).error;
  } catch (error) {
    // The claim stays: the key reads as in progress, then as used, and the client makes a new one.
    logBackendError('failed_to_release_post_create_claim', { error });
  }
}

function readRequestedVisibility(formData: FormData): ShowcaseVisibility {
  const value = formData.get('visibility');
  // As `preparePostCreationSubmission` reads it: private or unlisted ("Anyone with the link") as asked, else public.
  return value === 'private' || value === 'unlisted' ? value : 'public';
}

function createdPostBody(
  postId: string,
  visibility: ShowcaseVisibility,
  { bundleStatus, isNsfw }: Pick<ExistingPostForCreate, 'bundleStatus' | 'isNsfw'>,
) {
  const isPrivate = visibility === 'private';
  return {
    ok: true as const,
    body: {
      success: true as const,
      postId,
      visibility,
      isNsfw,
      showcasePath: isPrivate ? null : `/showcase/${postId}`,
      ownerPath: `/post/${postId}/edit`,
      resourceBundlePath: bundleStatus === 'draft' || isPrivate
        ? `/post/${postId}/edit#recipe`
        : `/showcase/${postId}#recipe`,
      resourceBundleStatus: bundleStatus,
    },
  };
}

function isClaimLive(claimedAt: string | null, now: number) {
  const at = claimedAt ? Date.parse(claimedAt) : Number.NaN;
  return !Number.isFinite(at) || now - at < POST_CREATE_CLAIM_WINDOW_MS;
}

/**
 * What a create under a key whose post already exists answers. A replay never changes the stored
 * post: going public runs the content and profile checks only on the ordinary publish and update
 * paths. The account's own post is answered as the create that made it answered
 * (`publishPreparedPost`'s body). A post deleted since is refused. A media post holding none of its
 * files is still being saved by the request that made it (the post's row comes before its media)
 * or was left so by a create that failed midway. A private post asked for as public is still being
 * promoted by the request holding the key (answered in progress while its claim is live), or is a
 * draft (a failed promotion's, or one its owner made private since): 409 `POST_SAVED_AS_DRAFT` with
 * the post, which the person publishes from their posts. A request for public is never answered ok
 * and private. A post on show, public or shared by link, is answered with the visibility it has,
 * whichever of the two the retry asks for: both composers report and open the post by the answer,
 * and the person changes who sees it from the post, through the update that runs the checks.
 */
async function answerExistingPostForCreate(
  adminSupabase: SupabaseClient,
  existing: ExistingPostForCreate,
  { claim, now, readRequestedVisibility }: {
    claim: { userId: string; key: string; postId: string };
    now: number;
    readRequestedVisibility: () => Promise<ShowcaseVisibility | null>;
  },
): Promise<CreateOwnerPostRouteResult> {
  const { postId, userId: ownerUserId } = claim;
  if (existing.userId !== ownerUserId || existing.tombstoned) return IDEMPOTENT_CREATE_CONFLICT;
  if (existing.mediaCount === 0 && existing.postFormat !== 'text') {
    const createdAt = existing.createdAt ? Date.parse(existing.createdAt) : Number.NaN;
    return Number.isFinite(createdAt) && now - createdAt < POST_CREATE_CLAIM_WINDOW_MS
      ? IDEMPOTENT_CREATE_IN_PROGRESS
      : IDEMPOTENT_CREATE_CONFLICT;
  }
  if (existing.visibility !== 'private') return createdPostBody(postId, existing.visibility, existing);

  const requested = await readRequestedVisibility();
  if (requested === null) return { ok: false, status: 400, body: { error: 'Invalid post form data.' } };
  if (requested === 'private') return createdPostBody(postId, 'private', existing);

  // The request holding the key may be between its media and its promotion.
  const held = await adminSupabase
    .from('post_create_claims')
    .select('claimed_at')
    .eq('user_id', ownerUserId)
    .eq('idempotency_key', claim.key)
    .maybeSingle();
  if (held.error) return IDEMPOTENT_CREATE_IN_PROGRESS;
  if (held.data && isClaimLive((held.data as { claimed_at?: string }).claimed_at ?? null, now)) {
    return IDEMPOTENT_CREATE_IN_PROGRESS;
  }
  return savedAsDraft(postId, existing.bundleStatus);
}

type PostCreationSubmissionFailure = Extract<PostCreationSubmissionResult, { ok: false }>;

type CreateOwnerPostRouteResult =
  | PostPublishResult
  | typeof IDEMPOTENT_CREATE_IN_PROGRESS
  | typeof IDEMPOTENT_CREATE_CONFLICT
  | ReturnType<typeof savedAsDraft>
  | PostCreationSubmissionFailure
  | MultiCreationRefusal
  | {
      ok: false;
      status: 429 | 500;
      body: {
        error: string;
        code?: 'RATE_LIMITED';
        retryAfterSeconds?: number;
        limit?: number;
        resetAt?: string;
      };
      rateLimitError?: BackendRateLimitError;
    };

function resolveDependencies(dependencies: CreateOwnerPostDependencies | undefined) {
  return {
    listSourceToolsCatalog: dependencies?.listSourceToolsCatalog ?? listSourceToolsCatalog,
    preparePostCreationSubmission: dependencies?.preparePostCreationSubmission ?? preparePostCreationSubmission,
    publishPreparedPost: dependencies?.publishPreparedPost ?? publishPreparedPost,
    readExistingPostForCreate: dependencies?.readExistingPostForCreate ?? readExistingPostForCreate,
    resolveCreationItemsForPost: dependencies?.resolveCreationItemsForPost ?? resolveCreationItemsForPost,
    wakeMediaPreviewRepair: dependencies?.wakeMediaPreviewRepair ?? wakeMediaPreviewRepair,
  };
}

function createRateLimitResult(error: BackendRateLimitError): CreateOwnerPostRouteResult {
  return {
    ok: false,
    status: 429,
    rateLimitError: error,
    body: {
      error: error.message,
      code: 'RATE_LIMITED',
      retryAfterSeconds: error.retryAfterSeconds,
      limit: error.state.limit,
      resetAt: error.state.resetAt,
    },
  };
}

export async function createOwnerPostForRoute({
  adminSupabase,
  ownerUserId,
  readFormData,
  createPostId = randomUUID,
  idempotencyKey = null,
  now = Date.now,
  runAfterResponse,
  dependencies,
}: {
  adminSupabase: SupabaseClient;
  ownerUserId: string;
  readFormData: () => Promise<FormData>;
  createPostId?: () => string;
  /** The composer's key (`readPostCreateIdempotencyKey`): one create, and what a repeat is answered by. */
  idempotencyKey?: string | null;
  now?: () => number;
  /** Where the route sends work that need not hold its answer (Next's `after`). */
  runAfterResponse?: RunAfterResponse;
  dependencies?: CreateOwnerPostDependencies;
}): Promise<CreateOwnerPostRouteResult> {
  const resolvedDependencies = resolveDependencies(dependencies);
  let formRead: Promise<FormData> | null = null;
  const readFormOnce = () => {
    formRead ??= readFormData();
    return formRead;
  };

  if (!idempotencyKey) {
    const limited = await enforceCreateRateLimit(adminSupabase, ownerUserId);
    if (limited) return limited;
    return prepareAndPublish(adminSupabase, ownerUserId, createPostId(), readFormOnce, resolvedDependencies, runAfterResponse);
  }

  const claim = { userId: ownerUserId, key: idempotencyKey, postId: postIdForCreateKey(ownerUserId, idempotencyKey) };

  // 1. A repeat is answered from what is stored, before the rate limit: a replay spends no count.
  const existing = await resolvedDependencies.readExistingPostForCreate(adminSupabase, claim.postId);
  if (!existing.ok) {
    logBackendError('failed_to_read_post_for_idempotent_create', { postId: claim.postId });
    return { ok: false, status: 500, body: { error: 'Failed to create post.' } };
  }
  if (existing.post) {
    return answerExistingPostForCreate(adminSupabase, existing.post, {
      claim,
      now: now(),
      readRequestedVisibility: async () => {
        try {
          return readRequestedVisibility(await readFormOnce());
        } catch {
          return null;
        }
      },
    });
  }

  const limited = await enforceCreateRateLimit(adminSupabase, ownerUserId);
  if (limited) return limited;

  // 2. The claim, before any side effect: only the request that inserted it goes on.
  const claimed = await claimPostCreate(adminSupabase, claim);
  if (claimed.kind === 'error') {
    logBackendError('failed_to_claim_post_create', { postId: claim.postId });
    return { ok: false, status: 500, body: { error: 'Failed to create post.' } };
  }
  if (claimed.kind === 'held') {
    return isClaimLive(claimed.claimedAt, now()) ? IDEMPOTENT_CREATE_IN_PROGRESS : IDEMPOTENT_CREATE_CONFLICT;
  }

  // 3. This request holds the key, and only it writes under this post id. Once it has finished,
  // whatever happened, it gives the key back: a post it made is answered from the post itself, and
  // an attempt that made nothing can be tried again under the same key.
  try {
    return await prepareAndPublish(adminSupabase, ownerUserId, claim.postId, readFormOnce, resolvedDependencies, runAfterResponse);
  } finally {
    await releasePostCreateClaim(adminSupabase, claim);
  }
}

async function enforceCreateRateLimit(
  adminSupabase: SupabaseClient,
  ownerUserId: string,
): Promise<CreateOwnerPostRouteResult | null> {
  try {
    await enforceBackendRateLimit(adminSupabase, {
      ...POST_MUTATION_RATE_LIMIT,
      key: ownerUserId,
    });
    return null;
  } catch (error) {
    if (error instanceof BackendRateLimitError) {
      return createRateLimitResult(error);
    }

    logBackendError('failed_to_enforce_post_creation_rate_limit', { error: error });
    return {
      ok: false,
      status: 500,
      body: { error: 'Failed to create post.' },
    };
  }
}

type ProjectFormFields = NonNullable<CreationPostSubmission['project']>;

/** The media key of the final cut a project is made with. One put in its place later has its own. */
const PROJECT_FINAL_CUT_MEDIA_KEY = 'final-cut';

/** What only a project's form names: its shots' titles and the final cut it has staged. */
function readProjectFormFields(
  formData: FormData,
  { userId, shotCount }: { userId: string; shotCount: number },
): { ok: true; project: ProjectFormFields } | { ok: false; status: 400; body: { error: string; code: ProjectCode; field: string } } {
  const refuse = (code: ProjectCode, field: string, error: string = PROJECT_REFUSALS[code]) => (
    { ok: false as const, status: 400 as const, body: { error, code, field } }
  );
  const readJson = (field: string): unknown => {
    const raw = formData.get(field);
    return typeof raw === 'string' && raw.trim() ? JSON.parse(raw) : null;
  };

  let shotTitles: Array<string | null> | null;
  try {
    shotTitles = readShotTitles(readJson(PROJECT_FORM_FIELDS.shotTitles), shotCount);
  } catch {
    shotTitles = null;
  }
  if (!shotTitles) return refuse(PROJECT_CODES.shotTitle, PROJECT_FORM_FIELDS.shotTitles);

  let finalCutValue: unknown;
  try {
    finalCutValue = readJson(PROJECT_FORM_FIELDS.finalCut);
  } catch {
    return refuse(PROJECT_CODES.finalCut, PROJECT_FORM_FIELDS.finalCut);
  }
  if (finalCutValue === null) return { ok: true, project: { shotTitles, finalCut: null } };
  const finalCut = readProjectFinalCut(finalCutValue, { mediaKey: PROJECT_FINAL_CUT_MEDIA_KEY, userId });
  if (!finalCut.item) return refuse(PROJECT_CODES.finalCut, PROJECT_FORM_FIELDS.finalCut, finalCut.error);
  return { ok: true, project: { shotTitles, finalCut: finalCut.item } };
}

async function prepareAndPublish(
  adminSupabase: SupabaseClient,
  ownerUserId: string,
  postId: string,
  readFormData: () => Promise<FormData>,
  resolvedDependencies: ReturnType<typeof resolveDependencies>,
  runAfterResponse: RunAfterResponse | undefined,
): Promise<CreateOwnerPostRouteResult> {
  let formData: FormData;
  try {
    formData = await readFormData();
  } catch {
    return { ok: false, status: 400, body: { error: 'Invalid post form data.' } };
  }
  // A multi-creation post (`generationIds`): its creations are read and checked here, before
  // anything is copied, and stand in for the form's media, Made with and recipe.
  // A project is the same post with room for more of them, titled shots and a final cut.
  const isProject = formData.get(PROJECT_FORM_FIELDS.project) === 'true';
  const limits = isProject ? PROJECT_LIMITS : MULTI_CREATION_LIMITS;
  const generationIds = readSubmittedGenerationIds(formData.get(MULTI_CREATION_FORM_FIELD), limits);
  if (generationIds === 'invalid' || (isProject && !generationIds)) return limits.refusal;
  let project: ProjectFormFields | null = null;
  if (isProject && generationIds) {
    const read = readProjectFormFields(formData, { userId: ownerUserId, shotCount: generationIds.length });
    if (!read.ok) return read;
    project = read.project;
  }
  let creationPost: Extract<Awaited<ReturnType<typeof resolveCreationItemsForPost>>, { ok: true }> | null = null;
  if (generationIds) {
    const resolution = await resolvedDependencies.resolveCreationItemsForPost({
      adminSupabase,
      ownerUserId,
      generationIds,
      ...(project
        ? { limits, projectShots: project.shotTitles.map((title, index) => ({ index, title })) }
        : {}),
    });
    if (!resolution.ok) return resolution;
    creationPost = resolution;
  }
  const sourceToolCatalog = await resolvedDependencies.listSourceToolsCatalog();
  const preparedSubmission = await resolvedDependencies.preparePostCreationSubmission({
    formData,
    userId: ownerUserId,
    sourceToolCatalog,
    ...(creationPost
      ? {
          creationPost: {
            items: creationPost.items,
            sourceTools: creationPost.sourceTools,
            resourceBundle: creationPost.resourceBundle,
            // What the content check reads beside the post's own words, and the mark a
            // creation's own mature post puts on this one (max review of PR 1156, finding 1).
            moderationTexts: creationPost.moderationTexts,
            isNsfw: creationPost.isNsfw,
            ...(project ? { project } : {}),
          },
        }
      : {}),
  });
  if (!preparedSubmission.ok) {
    return preparedSubmission;
  }

  const published = await resolvedDependencies.publishPreparedPost({
    adminSupabase,
    ownerUserId,
    postId,
    submission: preparedSubmission.submission,
    runAfterResponse,
  });
  // A clip that leads a post waits on the repair sweep for what a feed plays, and an uploaded one
  // for its picture too: started now, as a creation's publish does, not at the sweep's next pass.
  if (published.ok) {
    wakeMediaRepairForNewVideoCover({
      coverOutcome: 'created',
      mediaKind: getMediaKindFromContentType(preparedSubmission.submission.mediaMimeType),
      postId,
      runAfterResponse,
      wake: resolvedDependencies.wakeMediaPreviewRepair,
    });
  }
  return published;
}
