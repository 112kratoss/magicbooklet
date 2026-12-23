import 'server-only';

import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError, logBackendWarning } from '@/lib/backend-logger';
import {
  BackendRateLimitError,
  POST_MUTATION_RATE_LIMIT,
  enforceBackendRateLimit,
} from '@/lib/backend-rate-limit';
import type { RunAfterResponse } from '@/lib/deferrable-notification';
import { wakeMediaPreviewRepair, wakeMediaRepairForNewVideoCover } from '@/lib/media-repair-wake';
import {
  buildCreationItemsMadeWith,
  buildMultiCreationRecipe,
  PROJECT_COUNT_REFUSAL,
  PROJECT_LIMITS,
  resolveCreationItemsForPost,
  type MultiCreationRefusal,
  type SubmittedCreationMediaItem,
} from '@/lib/multi-creation-post-service';
import { secureNsfwPostMedia } from '@/lib/nsfw-media-security';
import { checkPostContent, postNeedsCover, POST_CONTENT_REFUSED_MESSAGE } from '@/lib/post-content-moderation';
import {
  inferExtension,
  readProjectFinalCut,
  readShotTitles,
  sanitizeFileStem,
  type SubmittedUploadedMediaItem,
} from '@/lib/post-creation-submission-service';
import {
  copyCreationToPost,
  copyEach,
  copyStagedUploadToPost,
  discardPostFiles,
  newPostFiles,
  PostFileRefusedError,
  PROJECT_FILES_AT_ONCE,
  removeStagedUploads,
} from '@/lib/post-file-copies';
import { createPostDeletedRefusal } from '@/lib/post-lifecycle-service';
import type { PostMediaPersistInput } from '@/lib/post-media';
import { createPostMediaPreview } from '@/lib/post-media-preview';
import { removeQueuedPostMediaPublicCopies, syncPostMediaPublicCopies } from '@/lib/post-media-public-copies';
import { getPostModelDisplayName } from '@/lib/post-model-labels';
import { validatePostResourceBundleInput } from '@/lib/post-resource-bundles';
import {
  readProjectSaveRefusal,
  savePostProjectAtomically,
  type ProjectItemInput,
} from '@/lib/post-resource-bundles-server';
import { replacePostSourceTools } from '@/lib/post-source-tools-server';
import {
  getPublicUgcRecipeTextFields,
  getPublicUgcSafetyViolation,
  PUBLIC_UGC_SAFETY_ERROR,
} from '@/lib/public-ugc-safety';
import type { ShowcaseMediaKind, ShowcaseVisibility } from '@/lib/showcase';
import { invalidateShowcaseFeedAndRefreshPostPages, invalidateShowcaseFeedCache } from '@/lib/showcase-feed-cache';
import { shownGenerationModel, type TemplateRunLink } from '@/lib/template-result';
import { completeUploadByteConsumptions, DefinitiveSupabaseMutationRejection } from '@/lib/upload-byte-admission';
import {
  PROJECT_CODES,
  PROJECT_MAX_SHOTS,
  PROJECT_MIN_SHOTS,
  PROJECT_REFUSALS,
  type ProjectCode,
  type ProjectRole,
} from '../../ugc-mobile/lib/post-project-policy/post-project-policy';

/**
 * Changing what a project is made of (owner, 2026-12-23): its shots, their order and titles, and
 * its final cut, saved together (`PUT /api/posts/[postId]/project`). Its words and who sees it are
 * the post's own edit (`post-update-service.ts`).
 *
 * What the project keeps stays as it is: a kept file keeps its row, and with it its preview, its
 * feed copy and its public copy. A shot that is added passes every check a publish asks of a
 * creation, and on a project someone else can open, the checks of a post going on show too. The
 * recipe and Made with are built again from the shots, never taken from the request.
 */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ProjectPostRow = {
  id: string;
  visibility: ShowcaseVisibility;
  title: string | null;
  description: string | null;
  body: string | null;
  is_nsfw: boolean | null;
  tombstoned_at: string | null;
  review_status: string | null;
};

type ProjectMediaRow = {
  id: string;
  media_key: string;
  project_role: ProjectRole | null;
  shot_title: string | null;
  generation_id: string | null;
  media_kind: ShowcaseMediaKind;
  rendition_status: string | null;
};

type ProjectShot = { title: string | null } & ({ mediaId: string } | { generationId: string });

type ProjectEdit = {
  baseMediaIds: string[];
  shots: ProjectShot[];
  finalCut: unknown;
};

export type ProjectEditRouteResult =
  | {
      ok: true;
      body: {
        success: true;
        postId: string;
        visibility: ShowcaseVisibility;
        /** The project's media as saved, in order: what an editor that stays open saves from next. */
        mediaIds: string[];
        /** Whether the project is covered as mature by now: a shot that is, covers it. */
        isNsfw: boolean;
        showcasePath: string | null;
        ownerPath: string;
      };
    }
  | MultiCreationRefusal
  | {
      ok: false;
      status: 400 | 404 | 409 | 500;
      body: { error: string; code?: string; field?: string };
    }
  | { ok: false; rateLimitError: BackendRateLimitError };

type Refusal = Extract<ProjectEditRouteResult, { ok: false }>;

export type ProjectEditDependencies = {
  checkPostContent?: typeof checkPostContent;
  createPostMediaPreview?: typeof createPostMediaPreview;
  invalidateShowcaseFeedAndRefreshPostPages?: typeof invalidateShowcaseFeedAndRefreshPostPages;
  invalidateShowcaseFeedCache?: typeof invalidateShowcaseFeedCache;
  removeQueuedPostMediaPublicCopies?: typeof removeQueuedPostMediaPublicCopies;
  replacePostSourceTools?: typeof replacePostSourceTools;
  resolveCreationItemsForPost?: typeof resolveCreationItemsForPost;
  savePostProjectAtomically?: typeof savePostProjectAtomically;
  secureNsfwPostMedia?: typeof secureNsfwPostMedia;
  syncPostMediaPublicCopies?: typeof syncPostMediaPublicCopies;
  wakeMediaPreviewRepair?: () => Promise<unknown>;
};

function resolveDependencies(dependencies: ProjectEditDependencies | undefined): Required<ProjectEditDependencies> {
  return {
    checkPostContent: dependencies?.checkPostContent ?? checkPostContent,
    createPostMediaPreview: dependencies?.createPostMediaPreview ?? createPostMediaPreview,
    invalidateShowcaseFeedAndRefreshPostPages:
      dependencies?.invalidateShowcaseFeedAndRefreshPostPages ?? invalidateShowcaseFeedAndRefreshPostPages,
    invalidateShowcaseFeedCache: dependencies?.invalidateShowcaseFeedCache ?? invalidateShowcaseFeedCache,
    removeQueuedPostMediaPublicCopies:
      dependencies?.removeQueuedPostMediaPublicCopies ?? removeQueuedPostMediaPublicCopies,
    replacePostSourceTools: dependencies?.replacePostSourceTools ?? replacePostSourceTools,
    resolveCreationItemsForPost: dependencies?.resolveCreationItemsForPost ?? resolveCreationItemsForPost,
    savePostProjectAtomically: dependencies?.savePostProjectAtomically ?? savePostProjectAtomically,
    secureNsfwPostMedia: dependencies?.secureNsfwPostMedia ?? secureNsfwPostMedia,
    syncPostMediaPublicCopies: dependencies?.syncPostMediaPublicCopies ?? syncPostMediaPublicCopies,
    wakeMediaPreviewRepair: dependencies?.wakeMediaPreviewRepair ?? wakeMediaPreviewRepair,
  };
}

const NOT_FOUND: Refusal = { ok: false, status: 404, body: { error: 'Project not found.' } };
const NOT_SAVED: Refusal = { ok: false, status: 500, body: { error: 'Failed to save this project.' } };

function refuse(code: ProjectCode, field: string, status: 400 | 409 = 400): Refusal {
  return { ok: false, status, body: { error: PROJECT_REFUSALS[code], code, field } };
}

const CHANGED = refuse(PROJECT_CODES.changed, 'baseMediaIds', 409);

/** A new media key: recipes and unlocks point at a key, so a new file never takes an old one's. */
function newMediaKey(role: ProjectRole): string {
  return `${role === 'shot' ? 'shot' : 'final-cut'}-${randomUUID().replaceAll('-', '').slice(0, 12)}`;
}

function readUuid(value: unknown): string | null {
  return typeof value === 'string' && UUID_PATTERN.test(value.trim()) ? value.trim().toLowerCase() : null;
}

/** The request as a list of shots, or why it is none. */
function readProjectEdit(body: unknown): { edit: ProjectEdit } | { refusal: Refusal } {
  const { baseMediaIds, shots, finalCut } = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  if (!Array.isArray(shots) || shots.length < PROJECT_MIN_SHOTS || shots.length > PROJECT_MAX_SHOTS) {
    return { refusal: PROJECT_COUNT_REFUSAL };
  }
  // Without what the editor read there is no telling a shot it took out from one it never saw.
  const base = Array.isArray(baseMediaIds) ? baseMediaIds.map(readUuid) : [null];
  if (!base.every((id): id is string => id !== null)) return { refusal: CHANGED };

  const titles = readShotTitles(shots.map((shot) => (shot as { title?: unknown } | null)?.title ?? null), shots.length);
  if (!titles) return { refusal: refuse(PROJECT_CODES.shotTitle, 'shots') };

  const read: ProjectShot[] = [];
  const seen = new Set<string>();
  for (const [index, shot] of shots.entries()) {
    const mediaId = readUuid((shot as { mediaId?: unknown } | null)?.mediaId);
    const generationId = readUuid((shot as { generationId?: unknown } | null)?.generationId);
    const id = mediaId ?? generationId;
    if (!id || seen.has(id)) return { refusal: PROJECT_COUNT_REFUSAL };
    seen.add(id);
    read.push({ title: titles[index]!, ...(mediaId ? { mediaId } : { generationId: id }) });
  }
  return { edit: { baseMediaIds: base, shots: read, finalCut } };
}

async function loadOwnedProject(
  adminSupabase: SupabaseClient,
  postId: string,
  ownerUserId: string,
): Promise<ProjectPostRow | null> {
  const { data, error } = await adminSupabase
    .from('posts')
    .select('id, visibility, title, description, body, is_nsfw, tombstoned_at, review_status')
    .eq('id', postId)
    .eq('user_id', ownerUserId)
    .eq('is_project', true)
    .maybeSingle();
  if (error) throw error;
  return (data as ProjectPostRow | null) ?? null;
}

async function loadProjectRows(adminSupabase: SupabaseClient, postId: string): Promise<ProjectMediaRow[]> {
  const { data, error } = await adminSupabase
    .from('post_media')
    .select('id, media_key, project_role, shot_title, generation_id, media_kind, rendition_status')
    .eq('post_id', postId)
    .order('sort_order', { ascending: true });
  if (error) throw error;
  return (data ?? []) as ProjectMediaRow[];
}

type KnownCreation = { model: string; prompt: string | null };

/** The model and prompt of each creation a kept shot names. One that was deleted has no answer. */
async function loadKeptCreations(
  adminSupabase: SupabaseClient,
  generationIds: string[],
): Promise<Map<string, KnownCreation>> {
  if (generationIds.length === 0) return new Map();
  const { data, error } = await adminSupabase
    .from('generations')
    .select('id, model, prompt, template_run_id, template_run_step_id')
    .in('id', generationIds);
  if (error) throw error;
  return new Map(((data ?? []) as Array<TemplateRunLink & { id: string; model: string | null; prompt: string | null }>).map((row) => [
    row.id,
    { model: shownGenerationModel({ ...row, model: row.model ?? '' }), prompt: row.prompt },
  ]));
}

/** The prompts the stored recipe holds, by media key: all that is left of a deleted creation's. */
async function loadStoredPrompts(adminSupabase: SupabaseClient, postId: string): Promise<Map<string, string>> {
  const { data, error } = await adminSupabase
    .from('post_resource_bundles')
    .select('resource_items')
    .eq('post_id', postId)
    .maybeSingle();
  if (error) throw error;
  const items = (data as { resource_items?: unknown } | null)?.resource_items;
  const prompts = new Map<string, string>();
  for (const item of (Array.isArray(items) ? items : []) as Array<{ type?: unknown; textContent?: unknown; scope?: { mediaKeys?: unknown } }>) {
    if (item?.type !== 'prompt' || typeof item.textContent !== 'string' || !Array.isArray(item.scope?.mediaKeys)) continue;
    for (const key of item.scope.mediaKeys) {
      if (typeof key === 'string') prompts.set(key, item.textContent);
    }
  }
  return prompts;
}

export async function updatePostProjectForRoute({
  adminSupabase,
  ownerUserId,
  postId,
  body,
  dependencies,
  runAfterResponse,
}: {
  adminSupabase: SupabaseClient;
  ownerUserId: string;
  postId: string;
  body: unknown;
  dependencies?: ProjectEditDependencies;
  /** Where the route sends work that need not hold its answer (Next's `after`). */
  runAfterResponse?: RunAfterResponse;
}): Promise<ProjectEditRouteResult> {
  const resolved = resolveDependencies(dependencies);
  try {
    await enforceBackendRateLimit(adminSupabase, { ...POST_MUTATION_RATE_LIMIT, key: ownerUserId });
  } catch (error) {
    if (error instanceof BackendRateLimitError) return { ok: false, rateLimitError: error };
    logBackendError('failed_to_enforce_project_update_rate_limit', { error });
    return NOT_SAVED;
  }

  if (!UUID_PATTERN.test(postId)) return NOT_FOUND;
  const request = readProjectEdit(body);
  if ('refusal' in request) return request.refusal;
  const { edit } = request;

  const files = newPostFiles();
  try {
    const project = await loadOwnedProject(adminSupabase, postId, ownerUserId);
    if (!project) return NOT_FOUND;
    if (project.tombstoned_at) return createPostDeletedRefusal();
    if (project.review_status && project.review_status !== 'visible') {
      return { ok: false, status: 409, body: { error: 'This post is locked while a moderation decision is in effect.' } };
    }

    // The project as it stands must be the one the editor changed. The save asks again, under the
    // post's lock.
    const rows = await loadProjectRows(adminSupabase, postId);
    const rowOf = new Map(rows.map((row) => [row.id, row]));
    if (edit.baseMediaIds.length !== rows.length || edit.baseMediaIds.some((id) => !rowOf.has(id))) return CHANGED;
    const keptRowOf = (shot: ProjectShot) => ('mediaId' in shot ? rowOf.get(shot.mediaId) : undefined);
    if (edit.shots.some((shot) => 'mediaId' in shot && keptRowOf(shot)?.project_role !== 'shot')) return CHANGED;

    const addedIds = edit.shots.flatMap((shot) => ('generationId' in shot ? [shot.generationId] : []));
    const keptIds = edit.shots.flatMap((shot) => keptRowOf(shot)?.generation_id ?? []);
    if (addedIds.some((id) => keptIds.includes(id))) return PROJECT_COUNT_REFUSAL;

    // ── What is added ──────────────────────────────────────────────────────
    const added = new Map<string, SubmittedCreationMediaItem>();
    const creations = new Map<string, KnownCreation>();
    let addedPrompts: string[] = [];
    let isMature = project.is_nsfw === true;
    if (addedIds.length > 0) {
      const resolution = await resolved.resolveCreationItemsForPost({
        adminSupabase,
        ownerUserId,
        generationIds: addedIds,
        limits: PROJECT_LIMITS,
      });
      if (!resolution.ok) return resolution;
      addedPrompts = resolution.moderationTexts;
      // Its creation's own post is marked mature: that mark was set for what the shot shows.
      isMature ||= resolution.isNsfw;
      for (const [index, item] of resolution.items.entries()) {
        const id = addedIds[index]!;
        added.set(id, { ...item, mediaKey: newMediaKey('shot') });
        creations.set(id, { model: resolution.models[index]!, prompt: resolution.prompts[index]! });
      }
    }
    let newFinalCut: SubmittedUploadedMediaItem | null = null;
    if (edit.finalCut !== 'keep' && edit.finalCut !== null) {
      const read = readProjectFinalCut(edit.finalCut, { mediaKey: newMediaKey('final_cut'), userId: ownerUserId });
      if (!read.item) {
        return { ok: false, status: 400, body: { error: read.error, code: PROJECT_CODES.finalCut, field: 'finalCut' } };
      }
      newFinalCut = read.item;
    }

    // ── The recipe and Made with, from the shots as they will stand ────────
    const [keptCreations, storedPrompts] = await Promise.all([
      loadKeptCreations(adminSupabase, keptIds),
      loadStoredPrompts(adminSupabase, postId),
    ]);
    for (const [id, creation] of keptCreations) creations.set(id, creation);
    const models: string[] = [];
    const recipe = buildMultiCreationRecipe(edit.shots.map((shot, index) => {
      const [generationId, mediaKey] = 'generationId' in shot
        ? [shot.generationId, added.get(shot.generationId)!.mediaKey]
        : [keptRowOf(shot)!.generation_id, keptRowOf(shot)!.media_key];
      const creation = generationId ? creations.get(generationId) : undefined;
      if (creation) models.push(creation.model);
      return {
        mediaKey,
        modelLabel: creation ? getPostModelDisplayName(creation.model) ?? creation.model : '',
        prompt: creation?.prompt ?? storedPrompts.get(mediaKey) ?? null,
        shot: { index, title: shot.title },
      };
    }));
    const recipeError = validatePostResourceBundleInput(recipe, {
      ownerUserId,
      mediaKeys: [...rows.map((row) => row.media_key), ...[...added.values()].map((item) => item.mediaKey)],
    });
    if (recipeError) return { ok: false, status: 400, body: { error: recipeError, field: 'shots' } };

    // ── A project others can open is read again for what is new in it ──────
    const newTitles = edit.shots.flatMap((shot) => (
      shot.title && shot.title !== keptRowOf(shot)?.shot_title ? [shot.title] : []
    ));
    if (project.visibility !== 'private' && (addedPrompts.length > 0 || newTitles.length > 0)) {
      const violation = getPublicUgcSafetyViolation({
        shotTitles: edit.shots.map((shot) => shot.title),
        ...getPublicUgcRecipeTextFields(recipe),
      });
      if (violation) return { ok: false, status: 400, body: { error: PUBLIC_UGC_SAFETY_ERROR, field: violation.field } };
      const verdict = await resolved.checkPostContent({
        adminSupabase,
        texts: [project.title, project.description, project.body, ...addedPrompts, ...newTitles],
        context: { postId, userId: ownerUserId },
        minorsOnly: isMature,
      });
      if (verdict.minors) {
        // Refused, and the project stays as it was: what is on show passed this before.
        logBackendError('post_content_moderation_minors', { postId, userId: ownerUserId });
        return { ok: false, status: 400, body: { error: POST_CONTENT_REFUSED_MESSAGE } };
      }
      if (!isMature) isMature = postNeedsCover(verdict);
    }

    // ── The files, then everything in one write ────────────────────────────
    const additions = [...(newFinalCut ? [newFinalCut] : []), ...added.values()];
    let copies: PostMediaPersistInput[];
    try {
      copies = await copyEach(additions, PROJECT_FILES_AT_ONCE, async (item) => {
        const extension = inferExtension(item.originalName, item.contentType);
        const target = {
          adminSupabase,
          storagePath: `private-posts/${postId}/${item.mediaKey}/${sanitizeFileStem(item.originalName)}.${extension}`,
          // The order is the list's, which the save sets.
          sortOrder: 0,
          files,
          createPostMediaPreview: resolved.createPostMediaPreview,
        };
        return item.source === 'creation'
          ? copyCreationToPost({ ...target, item })
          : copyStagedUploadToPost({ ...target, ownerUserId, item });
      });
    } catch (error) {
      await discardPostFiles(adminSupabase, files);
      if (error instanceof PostFileRefusedError) {
        return { ok: false, status: 400, body: { error: error.message, code: PROJECT_CODES.finalCut, field: 'finalCut' } };
      }
      logBackendError('failed_to_prepare_project_files', { error, postId });
      return NOT_SAVED;
    }
    const copyOf = new Map(copies.map((copy) => [copy.mediaKey!, copy]));

    const finalCutItems: ProjectItemInput[] = newFinalCut
      ? [{ ...copyOf.get(newFinalCut.mediaKey)!, projectRole: 'final_cut', shotTitle: null }]
      : edit.finalCut === 'keep'
        ? rows.filter((row) => row.project_role === 'final_cut')
          .map((row): ProjectItemInput => ({ id: row.id, projectRole: 'final_cut', shotTitle: null }))
        : [];
    const items: ProjectItemInput[] = [
      ...finalCutItems,
      ...edit.shots.map((shot): ProjectItemInput => ('mediaId' in shot
        ? { id: shot.mediaId, projectRole: 'shot', shotTitle: shot.title }
        : { ...copyOf.get(added.get(shot.generationId)!.mediaKey)!, projectRole: 'shot', shotTitle: shot.title })),
    ];

    const becomesMature = isMature && project.is_nsfw !== true;
    if (becomesMature) {
      try {
        await resolved.secureNsfwPostMedia(adminSupabase, postId, ownerUserId);
      } catch (error) {
        await discardPostFiles(adminSupabase, files);
        throw error;
      }
    }
    let saved: Awaited<ReturnType<typeof savePostProjectAtomically>>;
    try {
      saved = await resolved.savePostProjectAtomically({
        supabase: adminSupabase,
        postId,
        ownerUserId,
        items,
        baseMediaIds: edit.baseMediaIds,
        onlyWhilePrivate: project.visibility === 'private',
        patch: becomesMature ? { is_nsfw: true } : {},
        bundle: recipe,
      });
    } catch (error) {
      // Only a plain refusal is certain to have written nothing; anything else may have been saved,
      // and its files must stay.
      if (error instanceof DefinitiveSupabaseMutationRejection) await discardPostFiles(adminSupabase, files);
      const refusal = readProjectSaveRefusal(error);
      if (refusal) return refusal === 'changed' ? CHANGED : NOT_FOUND;
      throw error;
    }

    // ── Saved. What follows never turns the answer into a failure ──────────
    // Where the save left it, which another request may have moved since it was read here.
    const visibility = saved.visibility as ShowcaseVisibility;
    const keptMediaIds = new Set(items.flatMap((item) => ('id' in item ? [item.id] : [])));
    const cover = items[0]!;
    const keptCover = 'id' in cover ? rowOf.get(cover.id)! : null;
    const coverKind = 'id' in cover ? keptCover!.media_kind : cover.mediaKind;
    // A new cover, or a shot that leads the project now and has waited behind other clips for
    // its feed copy: the repair sweep is woken for it, private or not, as its creator sees it too.
    wakeMediaRepairForNewVideoCover({
      coverOutcome: !keptCover ? 'created' : keptCover.rendition_status === 'pending' ? 'repointed' : 'unchanged',
      mediaKind: coverKind,
      postId,
      runAfterResponse,
      wake: resolved.wakeMediaPreviewRepair,
    });
    await settleSavedProject({
      adminSupabase,
      ownerUserId,
      postId,
      isShown: visibility !== 'private',
      becameMature: becomesMature,
      models,
      coverKind,
      mediaRemoved: rows.some((row) => !keptMediaIds.has(row.id)),
      files,
      resolved,
      runAfterResponse,
    });

    return {
      ok: true,
      body: {
        success: true,
        postId,
        visibility,
        mediaIds: saved.mediaIds,
        isNsfw: isMature,
        showcasePath: visibility === 'private' ? null : `/showcase/${postId}`,
        ownerPath: `/post/${postId}/edit`,
      },
    };
  } catch (error) {
    logBackendError('failed_to_update_project', { error, postId });
    return NOT_SAVED;
  }
}

/** What a committed save leaves to do. Each step stands alone, and a sweep makes good a failed one. */
async function settleSavedProject({
  adminSupabase,
  ownerUserId,
  postId,
  isShown,
  becameMature,
  models,
  coverKind,
  mediaRemoved,
  files,
  resolved,
  runAfterResponse,
}: {
  adminSupabase: SupabaseClient;
  ownerUserId: string;
  postId: string;
  isShown: boolean;
  becameMature: boolean;
  models: string[];
  coverKind: ShowcaseMediaKind;
  mediaRemoved: boolean;
  files: ReturnType<typeof newPostFiles>;
  resolved: Required<ProjectEditDependencies>;
  runAfterResponse?: RunAfterResponse;
}): Promise<void> {
  const step = async (failure: string, run: () => Promise<unknown>) => {
    try {
      await run();
    } catch (error) {
      logBackendWarning(failure, { error, postId });
    }
  };

  await step('failed_to_settle_project_uploads', async () => {
    const completed = await completeUploadByteConsumptions(adminSupabase, files.claims);
    if (!completed.ok) throw new Error(completed.error);
    await removeStagedUploads(adminSupabase, files, ownerUserId);
  });

  const sourceTools = buildCreationItemsMadeWith(models);
  // Every creation gone: nothing left says what the shots were made with, so what stands stays.
  if (sourceTools.length > 0) {
    await step('failed_to_replace_project_source_tools', () => resolved.replacePostSourceTools({
      supabase: adminSupabase,
      postId,
      ownerUserId,
      mediaKind: coverKind === 'video' ? 'video' : 'image',
      sourceTools,
    }));
  }

  // A shot taken off is not public past this answer. The copies of what was added wait behind it:
  // until they are made, /api/media serves the files.
  await step('failed_to_remove_project_public_copies', () => (
    resolved.removeQueuedPostMediaPublicCopies(adminSupabase, { postId })
  ));
  if (!isShown) return;
  // A project covered by a shot just added is taken out of view: every cached page goes at once,
  // as for any post that gains the cover (`classifyPostPageChange`). It has no public copies left.
  if (becameMature) {
    await step('failed_to_refresh_project_pages', async () => resolved.invalidateShowcaseFeedCache());
    return;
  }
  const refreshPages = () => step('failed_to_refresh_project_pages', () => resolved.invalidateShowcaseFeedAndRefreshPostPages(adminSupabase, {
    postId,
    creatorId: ownerUserId,
    arrived: false,
    feedTextChanged: true,
    authorReturnsToPage: true,
    ...(mediaRemoved ? { mediaRemoved: true } : {}),
  }));
  const showChange = async () => {
    await step('failed_to_copy_public_project_media', () => resolved.syncPostMediaPublicCopies(adminSupabase, postId));
    await refreshPages();
  };
  await refreshPages();
  if (runAfterResponse) runAfterResponse(showChange);
  else await showChange();
}
