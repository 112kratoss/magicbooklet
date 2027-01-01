import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError, logBackendWarning } from '@/lib/backend-logger';
import {
  BackendRateLimitError,
  POST_MUTATION_RATE_LIMIT,
  enforceBackendRateLimit,
} from '@/lib/backend-rate-limit';
import { copyEach } from '@/lib/copy-each';
import type { RunAfterResponse } from '@/lib/deferrable-notification';
import { getMarketplaceRefusalFields, isCreatorProfileCheckError } from '@/lib/marketplace-trust';
import { wakeMediaPreviewRepair, wakeMediaRepairForNewVideoCover } from '@/lib/media-repair-wake';
import {
  buildCreationItemsMadeWith,
  buildMultiCreationRecipe,
  CREATION_REMOVED_REFUSAL,
  PROJECT_COUNT_REFUSAL,
  PROJECT_LIMITS,
  resolveCreationItemsForPost,
  type MultiCreationRefusal,
  type SubmittedCreationMediaItem,
} from '@/lib/multi-creation-post-service';
import { secureNsfwPostMedia } from '@/lib/nsfw-media-security';
import {
  checkPostContent,
  hidePostRatedAboutMinors,
  postNeedsCover,
  POST_CONTENT_REFUSED_MESSAGE,
} from '@/lib/post-content-moderation';
import { anyMarkedMature, refuseShowingCreations, type OwnPostRefusal } from '@/lib/post-creation-items';
import { inferExtension, sanitizeFileStem, type SubmittedUploadedMediaItem } from '@/lib/post-creation-submission-service';
import {
  copyCreationToPost,
  copyStagedUploadToPost,
  discardPostFiles,
  newPostFiles,
  PostFileInUseError,
  PostFileRefusedError,
  PROJECT_FILES_AT_ONCE,
  removeStagedUploads,
  type PostFiles,
} from '@/lib/post-file-copies';
import { createPostDeletedRefusal } from '@/lib/post-lifecycle-service';
import { createPostMediaPreview } from '@/lib/post-media-preview';
import { removeQueuedPostMediaPublicCopies, syncPostMediaPublicCopies } from '@/lib/post-media-public-copies';
import { getPostModelDisplayName } from '@/lib/post-model-labels';
import {
  isProjectAsRead,
  isProjectId,
  newShotKey,
  PROJECT_CHANGED,
  PROJECT_SAVING,
  projectAsItStands,
  projectStandsAs,
  readProjectEdit,
  readProjectWordsEdit,
  refuseProject,
  type ProjectRefusal,
  type ProjectSaveRequest,
  type ProjectShot,
  type StoredProjectRecipe,
} from '@/lib/post-project-request';
import { validatePostResourceBundleInput, type PostResourceBundleInput } from '@/lib/post-resource-bundles';
import {
  getMarketplaceQualityErrorForPostBundle,
  readProjectSaveRefusal,
  savePostProjectAtomically,
  type ProjectItemInput,
} from '@/lib/post-resource-bundles-server';
import { replacePostSourceTools } from '@/lib/post-source-tools-server';
import { readPostWords, type PostWords } from '@/lib/post-words';
import { classifyKnownPostPageChange, editChangesFeedText, postPageStateOfRow } from '@/lib/public-page-change';
import {
  getPublicUgcRecipeTextFields,
  getPublicUgcSafetyViolation,
  PUBLIC_UGC_SAFETY_ERROR,
} from '@/lib/public-ugc-safety';
import type { ShowcaseMediaKind, ShowcaseVisibility } from '@/lib/showcase';
import { invalidateShowcaseFeedAndRefreshPostPages, invalidateShowcaseFeedCache } from '@/lib/showcase-feed-cache';
import { MAX_SOURCE_TOOL_SELECTIONS, type SourceToolSelection } from '@/lib/source-tools';
import { shownGenerationModel, type TemplateRunLink } from '@/lib/template-result';
import { completeUploadByteConsumptions, DefinitiveSupabaseMutationRejection } from '@/lib/upload-byte-admission';
import { PROJECT_CODES, type ProjectRole } from '../../ugc-mobile/lib/post-project-policy/post-project-policy';

/**
 * Saving a project (owner, 2026-12-23): its shots, their order and titles, its final cut, its
 * words, its mature mark and who sees it, as one. Every save goes through `saveProject`, whichever
 * request asked for it (`post-project-request.ts`), and is checked as the project will stand and
 * written in one transaction that finds the project as it was read (`save_post_project`).
 *
 * What the project keeps stays as it is: a kept file keeps its row, and with it its preview, its
 * feed copy and its public copy. A shot that is added passes every check a publish asks of a
 * creation. The recipe and Made with are built again from the shots, never taken from a request.
 */

type ProjectPostRow = PostWords & {
  id: string;
  visibility: ShowcaseVisibility;
  post_format: string | null;
  is_nsfw: boolean | null;
  remixes_allowed: boolean | null;
  archived_at: string | null;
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

export type ProjectSaveAnswer =
  | {
      ok: true;
      body: {
        success: true;
        postId: string;
        visibility: ShowcaseVisibility;
        /** Whether the project is covered as mature by now, whatever the save asked. */
        isNsfw: boolean;
        /** The project's media as saved, in order. */
        mediaIds: string[];
        /** Its cover, the one item every other read answers it as. */
        mediaItems: Array<{ id: string; mediaKey: string }>;
        showcasePath: string | null;
        ownerPath: string;
        resourceBundlePath: string;
        resourceBundleStatus: 'draft' | 'published' | null;
      };
    }
  | MultiCreationRefusal
  | OwnPostRefusal
  | ProjectRefusal
  | { ok: false; status: 400 | 404 | 409 | 500; body: { error: string; code?: string; field?: string } };

export type ProjectEditRouteResult = ProjectSaveAnswer | { ok: false; rateLimitError: BackendRateLimitError };

type Refusal = Extract<ProjectSaveAnswer, { ok: false }>;

const DEPENDENCIES = {
  checkPostContent,
  createPostMediaPreview,
  getMarketplaceQualityErrorForPostBundle,
  hidePostRatedAboutMinors,
  invalidateShowcaseFeedAndRefreshPostPages,
  invalidateShowcaseFeedCache,
  removeQueuedPostMediaPublicCopies,
  replacePostSourceTools,
  resolveCreationItemsForPost,
  savePostProjectAtomically,
  secureNsfwPostMedia,
  syncPostMediaPublicCopies,
  wakeMediaPreviewRepair: wakeMediaPreviewRepair as () => Promise<unknown>,
};

export type ProjectEditDependencies = Partial<typeof DEPENDENCIES>;

type SaveContext = {
  adminSupabase: SupabaseClient;
  ownerUserId: string;
  postId: string;
  resolved: typeof DEPENDENCIES;
  runAfterResponse?: RunAfterResponse;
};

type SaveParams = Omit<SaveContext, 'resolved'> & {
  dependencies?: ProjectEditDependencies;
};

const NOT_FOUND: Refusal = { ok: false, status: 404, body: { error: 'Project not found.' } };
const NOT_SAVED: Refusal = { ok: false, status: 500, body: { error: 'Failed to save this project.' } };

const contextOf = ({ dependencies, ...params }: SaveParams): SaveContext => ({
  ...params,
  resolved: { ...DEPENDENCIES, ...dependencies },
});

/** `PUT /api/posts/[postId]/project`: the whole project, from its own editor. */
export async function updatePostProjectForRoute({ body, ...params }: SaveParams & { body: unknown }): Promise<ProjectEditRouteResult> {
  const context = contextOf(params);
  try {
    await enforceBackendRateLimit(context.adminSupabase, { ...POST_MUTATION_RATE_LIMIT, key: context.ownerUserId });
  } catch (error) {
    if (error instanceof BackendRateLimitError) return { ok: false, rateLimitError: error };
    logBackendError('failed_to_enforce_project_update_rate_limit', { error });
    return NOT_SAVED;
  }
  if (!isProjectId(context.postId)) return NOT_FOUND;
  const read = readProjectEdit(body, context.ownerUserId);
  if ('refusal' in read) return read.refusal;
  return saveProject(context, read.request);
}

/**
 * An edit of the post that turned out to be of a project (`updateOwnerPostForRoute`, which has
 * counted it against the limit): its words and who sees it, and nothing it holds.
 */
export async function updateProjectWordsForRoute({ body, ...params }: SaveParams & {
  body: Readonly<Record<string, unknown>>;
}): Promise<ProjectSaveAnswer> {
  const context = contextOf(params);
  try {
    const [rows, recipe] = await Promise.all([
      loadProjectRows(context.adminSupabase, context.postId),
      loadStoredRecipe(context.adminSupabase, context.postId),
    ]);
    const cover = rows[0] ? { id: rows[0].id, mediaKey: rows[0].media_key } : null;
    const read = readProjectWordsEdit(body, { cover, recipe });
    if ('refusal' in read) return read.refusal;
    return await saveProject(context, read.request);
  } catch (error) {
    logBackendError('failed_to_read_project_for_edit', { error, postId: context.postId });
    return NOT_SAVED;
  }
}

// ─── What the project is ────────────────────────────────────────────────────

async function loadOwnedProject({ adminSupabase, postId, ownerUserId }: SaveContext): Promise<ProjectPostRow | null> {
  const { data, error } = await adminSupabase
    .from('posts')
    .select('id, visibility, title, description, body, post_format, is_nsfw, remixes_allowed, archived_at, tombstoned_at, review_status')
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

/** The model and prompt of each creation the project's rows name. One that was deleted has no answer. */
async function loadCreations(adminSupabase: SupabaseClient, generationIds: string[]): Promise<Map<string, KnownCreation>> {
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

async function loadStoredRecipe(adminSupabase: SupabaseClient, postId: string): Promise<StoredProjectRecipe | null> {
  const { data, error } = await adminSupabase
    .from('post_resource_bundles')
    .select('resource_items, preview_text, allow_remix')
    .eq('post_id', postId)
    .maybeSingle();
  if (error) throw error;
  const row = data as { resource_items?: unknown; preview_text?: string | null; allow_remix?: boolean | null } | null;
  return row && { items: row.resource_items, previewText: row.preview_text ?? null, allowRemix: row.allow_remix === true };
}

/** The prompts the stored recipe holds, by media key: all that is left of a deleted creation's. */
function promptsOfRecipe(recipe: StoredProjectRecipe | null): Map<string, string> {
  const prompts = new Map<string, string>();
  const items = Array.isArray(recipe?.items) ? recipe.items : [];
  for (const item of items as Array<{ type?: unknown; textContent?: unknown; scope?: { mediaKeys?: unknown } }>) {
    if (item?.type !== 'prompt' || typeof item.textContent !== 'string' || !Array.isArray(item.scope?.mediaKeys)) continue;
    for (const key of item.scope.mediaKeys) {
      if (typeof key === 'string') prompts.set(key, item.textContent);
    }
  }
  return prompts;
}

/** A shot as the save leaves it. */
type NextShot = {
  title: string | null;
  mediaKey: string;
  /** Null once its creation was deleted. */
  generationId: string | null;
  model: string | null;
  prompt: string | null;
  /** The row it has; null for one the save adds. */
  row: ProjectMediaRow | null;
};

/** What of a project is read as one text, and what the shots were called. */
const textsOf = (shots: ReadonlyArray<Pick<NextShot, 'prompt' | 'title'>>) => shots.flatMap((shot) => [shot.prompt, shot.title]);

// ─── The save ───────────────────────────────────────────────────────────────

/**
 * `isSecondTry` after the database found the project, or a creation put in it, changed since it
 * was read: it is read once more, which names what is wrong, or finds that the same save sent
 * twice has gone through.
 */
async function saveProject(context: SaveContext, request: ProjectSaveRequest, isSecondTry = false): Promise<ProjectSaveAnswer> {
  const { adminSupabase, ownerUserId, postId, resolved } = context;
  const files = newPostFiles();
  try {
    const project = await loadOwnedProject(context);
    if (!project) return NOT_FOUND;
    if (project.tombstoned_at) return createPostDeletedRefusal();
    if (project.review_status && project.review_status !== 'visible') {
      return { ok: false, status: 409, body: { error: 'This post is locked while a moderation decision is in effect.' } };
    }

    // ── What it holds, and will hold ───────────────────────────────────────
    const rows = await loadProjectRows(adminSupabase, postId);
    const rowOf = new Map(rows.map((row) => [row.id, row]));
    const asked = request.contents;
    // A save whose answer was lost comes again with the rows from before it. It is saved already:
    // what is left of it are its words.
    const isSaved = asked !== null && projectStandsAs(asked, rows);
    if (asked && !isSaved && !isProjectAsRead(asked.base, rows)) return PROJECT_CHANGED;
    const contents = asked && !isSaved ? asked : projectAsItStands(rows);
    const changesContents = asked !== null && !isSaved;
    // The listing check of its recipe refuses an archived post, after every file was copied.
    if (changesContents && project.archived_at) return refuseProject(PROJECT_CODES.archived, 'shots', 409);

    const { finalCut } = contents;
    const keptCut = finalCut && 'mediaId' in finalCut ? rowOf.get(finalCut.mediaId) : undefined;
    const newCut = finalCut && !('mediaId' in finalCut) ? finalCut : null;
    if (finalCut && !newCut && keptCut?.project_role !== 'final_cut') return PROJECT_CHANGED;
    const keptRowOf = (shot: ProjectShot) => ('mediaId' in shot ? rowOf.get(shot.mediaId) : undefined);
    if (contents.shots.some((shot) => 'mediaId' in shot && keptRowOf(shot)?.project_role !== 'shot')) return PROJECT_CHANGED;

    const addedIds = contents.shots.flatMap((shot) => ('generationId' in shot ? [shot.generationId] : []));
    const keptIds = contents.shots.flatMap((shot) => keptRowOf(shot)?.generation_id ?? []);
    if (addedIds.some((id) => keptIds.includes(id))) return PROJECT_COUNT_REFUSAL;

    // ── Its words, its mark and who sees it ────────────────────────────────
    const writing = readPostWords(project, request.words);
    if ('refusal' in writing) return { ok: false, status: 400, body: writing.refusal };
    const { words } = writing;
    const visibility = request.visibility ?? project.visibility;
    const isShown = visibility !== 'private';
    const isOpening = isShown && project.visibility === 'private';

    // ── What is added ──────────────────────────────────────────────────────
    const added = new Map<string, NextShot>();
    const additions: Array<SubmittedCreationMediaItem | SubmittedUploadedMediaItem> = newCut ? [newCut] : [];
    let holdsMature = false;
    if (addedIds.length > 0) {
      const resolution = await resolved.resolveCreationItemsForPost({
        adminSupabase, ownerUserId, generationIds: addedIds, limits: PROJECT_LIMITS,
      });
      if (!resolution.ok) return resolution;
      holdsMature = resolution.isNsfw;
      for (const [index, item] of resolution.items.entries()) {
        const mediaKey = newShotKey();
        additions.push({ ...item, mediaKey });
        added.set(addedIds[index]!, {
          title: null,
          mediaKey,
          generationId: item.generationId,
          model: resolution.models[index]!,
          prompt: resolution.prompts[index]!,
          row: null,
        });
      }
    }

    // ── The project as it will stand ───────────────────────────────────────
    const [creations, storedRecipe] = await Promise.all([
      loadCreations(adminSupabase, rows.flatMap((row) => row.generation_id ?? [])),
      loadStoredRecipe(adminSupabase, postId),
    ]);
    const storedPrompts = promptsOfRecipe(storedRecipe);
    const shotOfRow = (row: ProjectMediaRow): NextShot => {
      const creation = row.generation_id ? creations.get(row.generation_id) : undefined;
      return {
        title: row.shot_title,
        mediaKey: row.media_key,
        generationId: row.generation_id,
        model: creation?.model ?? null,
        prompt: creation?.prompt ?? storedPrompts.get(row.media_key) ?? null,
        row,
      };
    };
    const shots = contents.shots.map((shot): NextShot => ({
      ...('generationId' in shot ? added.get(shot.generationId)! : shotOfRow(keptRowOf(shot)!)),
      title: shot.title,
    }));
    const recipe = buildMultiCreationRecipe(shots.map((shot, index) => ({
      mediaKey: shot.mediaKey,
      modelLabel: shot.model ? getPostModelDisplayName(shot.model) ?? shot.model : '',
      prompt: shot.prompt,
      shot: { index, title: shot.title },
    })));
    const recipeError = changesContents && validatePostResourceBundleInput(recipe, {
      ownerUserId,
      mediaKeys: [...rows.map((row) => row.media_key), ...additions.map((item) => item.mediaKey)],
    });
    if (recipeError) return { ok: false, status: 400, body: { error: recipeError, field: 'shots' } };

    // It is covered while it holds a creation marked mature on its own post, whatever is asked.
    const askedMature = request.isNsfw ?? project.is_nsfw === true;
    let isMature = askedMature || holdsMature || await anyMarkedMature(adminSupabase, keptIds);

    // ── What a project others can open has to pass ─────────────────────────
    if (isShown) {
      const widens = isOpening || (visibility === 'public' && project.visibility !== 'public');
      const showingRefusal = widens ? await refuseShowingCreations(adminSupabase, keptIds) : null;
      if (showingRefusal) return showingRefusal;
      const listingRefusal = await refuseShownProject(context, { project, words, visibility, shots, recipe });
      if (listingRefusal) return listingRefusal;
      const verdict = await readShownProject(context, { project, words, rows, shots, shotOfRow, isMature, isOpening });
      if (verdict === 'refused') return { ok: false, status: 400, body: { error: POST_CONTENT_REFUSED_MESSAGE } };
      if (verdict === 'covered') isMature = true;
    }

    // ── The files, then everything in one write ────────────────────────────
    let items: ProjectItemInput[];
    try {
      items = await placeProjectItems(context, files, { keptCut, newCut, shots, additions });
    } catch (error) {
      await discardPostFiles(adminSupabase, files);
      if (!(error instanceof PostFileRefusedError)) {
        logBackendError('failed_to_prepare_project_files', { error, postId });
        return NOT_SAVED;
      }
      // This save was sent twice: the staged file is used up where the first has just ended, and in
      // use while it runs, minutes for a long cut.
      if (!isSecondTry && asked && projectStandsAs(asked, await loadProjectRows(adminSupabase, postId))) {
        return await saveProject(context, request, true);
      }
      if (error instanceof PostFileInUseError) return PROJECT_SAVING;
      return { ok: false, status: 400, body: { error: error.message, code: PROJECT_CODES.finalCut, field: 'finalCut' } };
    }

    const uncovers = project.is_nsfw === true && !isMature;
    const written = Object.keys(request.words) as Array<keyof PostWords>;
    const patch: Record<string, unknown> = {
      ...Object.fromEntries(written.map((key) => [key, words[key]])),
      ...(written.includes('body') ? { post_format: words.body ? 'mixed' : 'media' } : {}),
      ...(request.visibility ? { visibility } : {}),
      ...(request.allowRemixes === undefined ? {} : { remixes_allowed: request.allowRemixes }),
      // Written while it is held to be mature, or a cover taken off meanwhile would leave what was
      // read for minors alone uncovered. Taken off only where that is the change asked for: a save
      // that read no cover must not take off one put on since.
      ...(isMature ? { is_nsfw: true } : uncovers ? { is_nsfw: false } : {}),
    };
    let saved: Awaited<ReturnType<typeof savePostProjectAtomically>>;
    try {
      if (isMature && project.is_nsfw !== true) await resolved.secureNsfwPostMedia(adminSupabase, postId, ownerUserId);
      saved = await resolved.savePostProjectAtomically({
        supabase: adminSupabase,
        postId,
        ownerUserId,
        items,
        // All that was checked together, whichever of it the save changes.
        base: {
          items: rows.map((row) => ({ id: row.id, title: row.shot_title })),
          visibility: project.visibility,
          title: project.title,
          description: project.description,
          body: project.body,
        },
        patch,
        ...(changesContents ? { bundle: recipe } : {}),
      });
    } catch (error) {
      // Only a plain refusal is certain to have written nothing; anything else may have been
      // saved, and its files must stay.
      if (error instanceof DefinitiveSupabaseMutationRejection) await discardPostFiles(adminSupabase, files);
      const refusal = readProjectSaveRefusal(error);
      if (!refusal) throw error;
      if (!isSecondTry) return await saveProject(context, request, true);
      return refusal === 'changed' ? PROJECT_CHANGED : refusal === 'creation_removed' ? CREATION_REMOVED_REFUSAL : NOT_FOUND;
    }

    // ── Saved. What follows never turns the answer into a failure ──────────
    const cover = items[0]!;
    const coverRow = 'id' in cover ? rowOf.get(cover.id)! : null;
    const [coverKind, coverKey] = 'id' in cover ? [coverRow!.media_kind, coverRow!.media_key] : [cover.mediaKind, cover.mediaKey!];
    const isNsfw = isMature || (saved.before.isNsfw && patch.is_nsfw !== false);
    // A new cover, or a shot that leads the project now and has waited behind other clips for
    // its feed copy: the repair sweep is woken for it, private or not, as its creator sees it too.
    wakeMediaRepairForNewVideoCover({
      coverOutcome: !coverRow ? 'created' : changesContents && coverRow.rendition_status === 'pending' ? 'repointed' : 'unchanged',
      mediaKind: coverKind,
      postId,
      runAfterResponse: context.runAfterResponse,
      wake: resolved.wakeMediaPreviewRepair,
    });
    const keptMediaIds = new Set(items.flatMap((item) => ('id' in item ? [item.id] : [])));
    await settleSavedProject(context, {
      files,
      madeWith: changesContents ? { shots, rows, creations, coverKind } : null,
      before: postPageStateOfRow({ ...project, visibility: saved.before.visibility, is_nsfw: saved.before.isNsfw }),
      after: postPageStateOfRow({ ...project, visibility: saved.visibility, is_nsfw: isNsfw }),
      feedTextChanged: changesContents || editChangesFeedText({ before: { ...project }, patch }),
      mediaRemoved: rows.some((row) => !keptMediaIds.has(row.id)),
    });

    const hidesRecipe = saved.visibility === 'private' || saved.bundleStatus === 'draft';
    return {
      ok: true,
      body: {
        success: true,
        postId,
        visibility: saved.visibility,
        isNsfw,
        mediaIds: saved.mediaIds,
        mediaItems: saved.mediaIds.slice(0, 1).map((id) => ({ id, mediaKey: coverKey })),
        showcasePath: saved.visibility === 'private' ? null : `/showcase/${postId}`,
        ownerPath: `/post/${postId}/edit`,
        resourceBundlePath: hidesRecipe ? `/post/${postId}/edit#recipe` : `/showcase/${postId}#recipe`,
        resourceBundleStatus: saved.bundleStatus,
      },
    };
  } catch (error) {
    logBackendError('failed_to_update_project', { error, postId });
    return NOT_SAVED;
  }
}

// ─── What a project on show has to pass ─────────────────────────────────────

/** The rules of a post on show, and of one that is listed: its title, its creator's name and its recipe. */
async function refuseShownProject(
  { adminSupabase, ownerUserId, resolved }: SaveContext,
  { project, words, visibility, shots, recipe }: {
    project: ProjectPostRow;
    words: PostWords;
    visibility: ShowcaseVisibility;
    shots: readonly NextShot[];
    recipe: PostResourceBundleInput;
  },
): Promise<Refusal | null> {
  const violation = getPublicUgcSafetyViolation({
    ...words,
    shotTitles: shots.map((shot) => shot.title),
    ...getPublicUgcRecipeTextFields(recipe),
  });
  if (violation) return { ok: false, status: 400, body: { error: PUBLIC_UGC_SAFETY_ERROR, field: violation.field } };
  if (visibility !== 'public') return null;
  const quality = await resolved.getMarketplaceQualityErrorForPostBundle({
    supabase: adminSupabase,
    ownerUserId,
    // An archived one as it will stand once it is restored.
    post: { title: words.title, body: words.body, visibility, archivedAt: null, reviewStatus: project.review_status ?? 'visible', hasMedia: true },
    bundle: recipe,
  });
  return quality
    ? {
      ok: false,
      status: isCreatorProfileCheckError(quality) ? 500 : 400,
      body: { error: quality, ...getMarketplaceRefusalFields(quality) },
    }
    : null;
}

/**
 * The content check of a project that will be on show (`post-content-moderation`), as it will
 * stand: a minor in one shot and something sexual in another are one project, whichever of them
 * the save adds. It is read whole when it goes on show, when its cover comes off, and while it is
 * mature, since what stands on it may be the sexual half. On one that is on show uncovered, what
 * stands was read and rated clean: only what is new is sent again, and the word gate reads it with
 * the rest. If that comes back sexual, all of it is read once more, for minors: OpenAI finds the
 * child the gate has no word for. A save that changes none of its words, prompts and titles is not
 * read at all.
 */
async function readShownProject(
  { adminSupabase, ownerUserId, postId, resolved }: SaveContext,
  { project, words, rows, shots, shotOfRow, isMature, isOpening }: {
    project: ProjectPostRow;
    words: PostWords;
    rows: readonly ProjectMediaRow[];
    shots: readonly NextShot[];
    shotOfRow: (row: ProjectMediaRow) => NextShot;
    isMature: boolean;
    isOpening: boolean;
  },
): Promise<'clean' | 'covered' | 'refused'> {
  const said = ({ title, description, body }: PostWords) => [title, description, body];
  const uncovers = project.is_nsfw === true && !isMature;
  const fresh = shots.flatMap((shot) => [
    ...(shot.row ? [] : [shot.prompt]),
    ...(shot.title && shot.title !== shot.row?.shot_title ? [shot.title] : []),
  ]);
  const wordsChanged = said(words).some((text, index) => text !== said(project)[index]);
  if (!isOpening && !uncovers && !wordsChanged && fresh.length === 0) return 'clean';

  const context = { postId, userId: ownerUserId };
  const everything = textsOf(shots);
  const read = (texts: { texts: typeof everything; alongside?: typeof everything }, minorsOnly: boolean) => (
    resolved.checkPostContent({ adminSupabase, words: said(words), ...texts, context, minorsOnly })
  );
  const isWhole = isOpening || uncovers || isMature;
  const verdict = await read(isWhole ? { texts: everything } : { texts: fresh, alongside: everything }, isMature);
  const isAboutMinors = verdict.minors
    || (!isWhole && verdict.sexual && (await read({ texts: everything }, true)).minors);
  if (!isAboutMinors) return !isMature && postNeedsCover(verdict) ? 'covered' : 'clean';

  logBackendError('post_content_moderation_minors', context);
  // The save is refused, and what is on show passed this when it went there. It comes down only if
  // it is rated so by itself.
  if (project.visibility !== 'private' && !project.archived_at) {
    const standing = await resolved.checkPostContent({
      adminSupabase,
      words: said(project),
      texts: textsOf(rows.filter((row) => row.project_role === 'shot').map(shotOfRow)),
      context,
      minorsOnly: true,
    });
    if (standing.minors) await resolved.hidePostRatedAboutMinors(adminSupabase, postId, { userId: ownerUserId });
  }
  return 'refused';
}

// ─── Its files ──────────────────────────────────────────────────────────────

/** Copies what is added and answers the project's items, first to last, as the write takes them. */
async function placeProjectItems(
  { adminSupabase, ownerUserId, postId, resolved }: SaveContext,
  files: PostFiles,
  { keptCut, newCut, shots, additions }: {
    keptCut: ProjectMediaRow | undefined;
    newCut: SubmittedUploadedMediaItem | null;
    shots: readonly NextShot[];
    additions: ReadonlyArray<SubmittedCreationMediaItem | SubmittedUploadedMediaItem>;
  },
): Promise<ProjectItemInput[]> {
  const copies = await copyEach(additions, PROJECT_FILES_AT_ONCE, async (item) => {
    const target = {
      adminSupabase,
      storagePath: `private-posts/${postId}/${item.mediaKey}/${sanitizeFileStem(item.originalName)}.${inferExtension(item.originalName, item.contentType)}`,
      // The order is the list's, which the save sets.
      sortOrder: 0,
      files,
      createPostMediaPreview: resolved.createPostMediaPreview,
    };
    return item.source === 'creation'
      ? copyCreationToPost({ ...target, item })
      : copyStagedUploadToPost({ ...target, ownerUserId, item });
  });
  const copyOf = new Map(copies.map((copy) => [copy.mediaKey!, copy]));
  const place = (row: ProjectMediaRow | null | undefined, mediaKey: string, projectRole: ProjectRole, shotTitle: string | null): ProjectItemInput => (
    row ? { id: row.id, projectRole, shotTitle } : { ...copyOf.get(mediaKey)!, projectRole, shotTitle }
  );
  return [
    ...(keptCut || newCut ? [place(keptCut, newCut?.mediaKey ?? '', 'final_cut', null)] : []),
    ...shots.map((shot) => place(shot.row, shot.mediaKey, 'shot', shot.title)),
  ];
}

// ─── What a committed save leaves to do ─────────────────────────────────────

const sameTool = (left: SourceToolSelection, right: SourceToolSelection) => (
  (left.modelSlug ?? null) === (right.modelSlug ?? null) && (left.modelLabel ?? null) === (right.modelLabel ?? null)
);

/**
 * Made with, from the shots as they stand. A deleted creation says nothing of its model any more:
 * while the project keeps a shot of one, what was stored stays beside what the others say, but for
 * the models of shots this save took out.
 */
async function madeWithOf(
  { adminSupabase, postId }: SaveContext,
  { shots, rows, creations }: { shots: readonly NextShot[]; rows: readonly ProjectMediaRow[]; creations: ReadonlyMap<string, KnownCreation> },
): Promise<SourceToolSelection[]> {
  const known = buildCreationItemsMadeWith(shots.flatMap((shot) => shot.model ?? []));
  if (shots.every((shot) => shot.model)) return known;
  const { data, error } = await adminSupabase
    .from('post_source_tools')
    .select('tool_label, tool_slug, model_label, model_slug')
    .eq('post_id', postId)
    .order('sort_order', { ascending: true });
  if (error) throw error;
  const kept = new Set(shots.flatMap((shot) => shot.row?.id ?? []));
  const takenOut = buildCreationItemsMadeWith(rows.flatMap((row) => (
    kept.has(row.id) ? [] : creations.get(row.generation_id ?? '')?.model ?? []
  )));
  const stored = ((data ?? []) as Array<{ tool_label: string; tool_slug: string | null; model_label: string | null; model_slug: string | null }>)
    .map((row): SourceToolSelection => ({ toolLabel: row.tool_label, toolSlug: row.tool_slug, modelLabel: row.model_label, modelSlug: row.model_slug }))
    .filter((tool) => ![...known, ...takenOut].some((other) => sameTool(tool, other)));
  return [...known, ...stored].slice(0, MAX_SOURCE_TOOL_SELECTIONS);
}

/** Each step stands alone, and a sweep makes good a failed one. */
async function settleSavedProject(
  context: SaveContext,
  { files, madeWith, before, after, feedTextChanged, mediaRemoved }: {
    files: PostFiles;
    /** Null where the save left its shots alone. */
    madeWith: { shots: readonly NextShot[]; rows: readonly ProjectMediaRow[]; creations: ReadonlyMap<string, KnownCreation>; coverKind: ShowcaseMediaKind } | null;
    before: ReturnType<typeof postPageStateOfRow>;
    after: ReturnType<typeof postPageStateOfRow>;
    feedTextChanged: boolean;
    mediaRemoved: boolean;
  },
): Promise<void> {
  const { adminSupabase, ownerUserId, postId, resolved, runAfterResponse } = context;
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

  if (madeWith) {
    await step('failed_to_replace_project_source_tools', async () => {
      const sourceTools = await madeWithOf(context, madeWith);
      if (sourceTools.length === 0) return;
      await resolved.replacePostSourceTools({
        supabase: adminSupabase,
        postId,
        ownerUserId,
        mediaKind: madeWith.coverKind === 'video' ? 'video' : 'image',
        sourceTools,
      });
    });
  }

  // What the save took off show, a shot or the whole project, is not public past this answer. The
  // copies of what it put there wait behind it: until they are made, /api/media serves the files.
  await step('failed_to_remove_project_public_copies', () => (
    resolved.removeQueuedPostMediaPublicCopies(adminSupabase, { postId })
  ));
  const change = classifyKnownPostPageChange(before, after);
  if (!change) return;
  if (change.kind === 'removal') {
    await step('failed_to_refresh_project_pages', async () => resolved.invalidateShowcaseFeedCache());
    return;
  }
  const refreshPages = () => step('failed_to_refresh_project_pages', () => resolved.invalidateShowcaseFeedAndRefreshPostPages(adminSupabase, {
    postId,
    creatorId: ownerUserId,
    arrived: change.arrived,
    // Its editor goes back to the project's page once this is saved.
    authorReturnsToPage: true,
    ...(feedTextChanged ? { feedTextChanged: true } : {}),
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
