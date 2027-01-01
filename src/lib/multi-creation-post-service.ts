import 'server-only';

import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';

import { isOwnOrLinkedAccountId } from '@/lib/account-identity';
import { logBackendError } from '@/lib/backend-logger';
import { normalizeGenerationShowcaseCategory } from '@/lib/generation-post-media';
import { isEditedFilm } from '@/lib/edited-film';
import { buildGenerationPostSourceTools } from '@/lib/generation-post-source-tools';
import { loadCreationStandingElsewhere } from '@/lib/post-creation-items';
import { defaultPostMediaKey } from '@/lib/post-media-key';
import { getPostModelDisplayName } from '@/lib/post-model-labels';
import type { PostResourceBundleInput, PostResourceItem } from '@/lib/post-resource-bundles';
import { isPresetResultGeneration } from '@/lib/preset-result';
import { MAX_SOURCE_TOOL_SELECTIONS, type SourceToolSelection } from '@/lib/source-tools';
import { getUserOwnedStoredMediaLocation } from '@/lib/storage-ownership';
import { isTemplateResultGeneration, shownGenerationModel } from '@/lib/template-result';
import { CREATION_PROMPT_ITEM_ID } from '../../ugc-mobile/lib/creation-recipe/creation-recipe';
import {
  MULTI_CREATION_CODES,
  MULTI_CREATION_MAX_ITEMS,
  MULTI_CREATION_MIN_ITEMS,
  MULTI_CREATION_REFUSALS,
  MULTI_CREATION_WORDS,
  type MultiCreationCode,
} from '../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';
import type { LeftOutCreation } from '../../ugc-mobile/lib/post-project-policy/project-draft';
import {
  PROJECT_CODES,
  PROJECT_MAX_SHOTS,
  PROJECT_MIN_SHOTS,
  PROJECT_REFUSALS,
  PROJECT_WORDS,
  projectPromptTitle,
  type ProjectCode,
  type ProjectShotOfRecipe,
} from '../../ugc-mobile/lib/post-project-policy/post-project-policy';

/**
 * A multi-creation post (owner, 2026-12-15 and 2026-12-22): 2 to 5 of a creator's own creations in
 * one post. This module answers which creations a publish may take and what the post is made of.
 *
 * The post itself is a gallery post, made by the composer's own create (`post-publish-service.ts`):
 * each creation's stored output is copied to the post's own folder, so its media has the life of
 * any gallery's and the creation, its own post and its public derivative are never touched. Each
 * media row names its creation (`post_media.generation_id`), which is what gives the item its
 * label and its Remix.
 *
 * A creation may be on a post of its own and in several of these (owner, 2026-12-22: "i think its
 * fine to have both"). The recipe of such a post is free here; a paid one is a later change, and
 * until then a creation whose prompt is sold (its own post's live paid recipe, or a version of
 * someone's paid recipe) is refused, so no free post hands out what a paid one sells.
 */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CREATION_ITEM_COLUMNS =
  'id, user_id, status, model, category, output_url, preview_url, title, prompt, cost, preview_width, preview_height, '
  + 'template_run_id, template_run_step_id, preset_version_id, archived_at, moderation_removed_at, '
  + 'remix_recipe_mode, source_generation_id, remix_parent_user_id, remix_origin_user_id';

type CreationItemRow = {
  id: string;
  user_id: string | null;
  status: string | null;
  model: string | null;
  category: string | null;
  output_url: string | null;
  preview_url: string | null;
  title?: string | null;
  prompt: string | null;
  cost: number | null;
  preview_width: number | null;
  preview_height: number | null;
  template_run_id: string | null;
  template_run_step_id: string | null;
  preset_version_id: string | null;
  archived_at: string | null;
  moderation_removed_at: string | null;
  remix_recipe_mode: string | null;
  source_generation_id: string | null;
  /** The credit a remix carries on itself (20261105175340): whose post it remixed, and whose original. */
  remix_parent_user_id: string | null;
  remix_origin_user_id: string | null;
};

/** One creation of the post, as the composer's create copies and records it. */
export type SubmittedCreationMediaItem = {
  source: 'creation';
  mediaKey: string;
  generationId: string;
  /** The creation's stored output, under the id of the identity that made it. */
  bucket: string;
  filePath: string;
  originalName: string;
  contentType: string;
  /** The creation's own preview size, where it is known: the row's first width and height. */
  width: number | null;
  height: number | null;
  /**
   * A clip's poster, where the creation has one stored: the post's copy gets its own preview from
   * it at publish, so the post has a picture for the clip from its first view and not from the
   * preview sweep's next pass. Null for a picture, whose preview is made from the output itself.
   */
  poster: { bucket: string; filePath: string } | null;
};

export type MultiCreationRefusal = {
  ok: false;
  status: 400 | 404 | 500;
  body: {
    error: string;
    code?: MultiCreationCode | ProjectCode;
    field?: string;
    /** The creation refused, of the ids the caller sent: a project of 50 has to say which. */
    generationId?: string;
  };
};

export type MultiCreationResolution =
  | {
      ok: true;
      items: SubmittedCreationMediaItem[];
      /** Made with: Magic Booklet and each model once, in the post's order. */
      sourceTools: SourceToolSelection[];
      /** The recipe: each creation's exact prompt, tied to its own media item. */
      resourceBundle: PostResourceBundleInput;
      /** The names of the models, in order, for a suggested title. */
      modelLabels: string[];
      /** Each creation's model by id, and its exact prompt where it has one, in order. */
      models: string[];
      prompts: Array<string | null>;
      /**
       * Each creation's prompt, for the content check a post going public gets: a single
       * creation's publish reads its prompt with the post's own words (`post-content-moderation`).
       */
      moderationTexts: string[];
      /** Which of them are marked mature on a post of their own, in order; one makes this post mature, whatever was asked. */
      mature: boolean[];
      isNsfw: boolean;
      /** The creations named that the post cannot take, where the caller goes on without them (`leaveOut`). */
      leftOut: LeftOutCreation[];
    }
  | MultiCreationRefusal;

function refuse(code: MultiCreationCode, status: 400 | 404 = 400, generationId?: string): MultiCreationRefusal {
  return {
    ok: false,
    status,
    body: { error: MULTI_CREATION_REFUSALS[code], code, field: 'generationIds', ...(generationId ? { generationId } : {}) },
  };
}

/** What the owner knows a creation by in a line of text: its title, or the first words of its prompt. */
function nameOfCreation(row: CreationItemRow): string | null {
  const words = (row.title || row.prompt || '').replace(/\s+/g, ' ').trim();
  return words.length > 60 ? `${words.slice(0, 60).trimEnd()}…` : words || null;
}

/** How many creations a post may name: a post of several, or a project (`post-project-policy`). */
export type CreationItemLimits = { min: number; max: number; refusal: MultiCreationRefusal };

/** A creation that was there when it was read and that an operator has removed since. */
export const CREATION_REMOVED_REFUSAL: MultiCreationRefusal = refuse(MULTI_CREATION_CODES.notFound, 404);

const READ_FAILED: MultiCreationRefusal = {
  ok: false,
  status: 500,
  body: { error: 'These creations could not be read. Try again.' },
};

/**
 * The creations a create names (`generationIds` in its form): null when it names none, which is
 * every other kind of post; a list of ids, lower-cased and in the order sent, or `invalid` for
 * anything that is not a list of 2 to 5 different ids.
 */
export function readSubmittedGenerationIds(
  raw: FormDataEntryValue | null,
  limits: Pick<CreationItemLimits, 'min' | 'max'> = MULTI_CREATION_LIMITS,
): string[] | 'invalid' | null {
  if (raw === null) return null;
  if (typeof raw !== 'string') return 'invalid';
  if (!raw.trim()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return 'invalid';
  }
  if (!Array.isArray(parsed)) return 'invalid';
  if (parsed.length < limits.min || parsed.length > limits.max) return 'invalid';
  const ids: string[] = [];
  for (const value of parsed) {
    if (typeof value !== 'string' || !UUID_PATTERN.test(value.trim())) return 'invalid';
    const id = value.trim().toLowerCase();
    if (ids.includes(id)) return 'invalid';
    ids.push(id);
  }
  return ids;
}

/** The refusal of a create whose `generationIds` is not a list of 2 to 5 different ids. */
export const MULTI_CREATION_COUNT_REFUSAL: MultiCreationRefusal = refuse(MULTI_CREATION_CODES.count);

export const MULTI_CREATION_LIMITS: CreationItemLimits = {
  min: MULTI_CREATION_MIN_ITEMS,
  max: MULTI_CREATION_MAX_ITEMS,
  refusal: MULTI_CREATION_COUNT_REFUSAL,
};

export const PROJECT_COUNT_REFUSAL: MultiCreationRefusal = {
  ok: false,
  status: 400,
  body: { error: PROJECT_REFUSALS.PROJECT_SHOTS_COUNT, code: PROJECT_CODES.count, field: 'generationIds' },
};

export const PROJECT_LIMITS: CreationItemLimits = { min: PROJECT_MIN_SHOTS, max: PROJECT_MAX_SHOTS, refusal: PROJECT_COUNT_REFUSAL };

function contentTypeOf(fileName: string, kind: 'image' | 'video'): string {
  const extension = path.extname(fileName).toLowerCase();
  if (extension === '.png') return 'image/png';
  if (extension === '.jpg' || extension === '.jpeg') return 'image/jpeg';
  if (extension === '.webp') return 'image/webp';
  if (extension === '.gif') return 'image/gif';
  if (extension === '.mov') return 'video/quicktime';
  if (extension === '.webm') return 'video/webm';
  if (extension === '.mp4' || extension === '.m4v') return 'video/mp4';
  return kind === 'image' ? 'image/jpeg' : 'video/mp4';
}

function positiveInteger(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : null;
}

/**
 * The recipe of a multi-creation post: free, with each creation's exact prompt as an item of its
 * own, titled by its model and tied to its media item, so the post page opens the prompt of the
 * creation in view. Creations with the same prompt share one item, tied to each of them. A
 * creation with no stored prompt adds none. A project's items are titled by their shots.
 */
export function buildMultiCreationRecipe(
  creations: ReadonlyArray<{ mediaKey: string; modelLabel: string; prompt: string | null; shot?: ProjectShotOfRecipe }>,
): PostResourceBundleInput {
  const byPrompt = new Map<string, { mediaKeys: string[]; modelLabels: string[]; shots: ProjectShotOfRecipe[] }>();
  for (const creation of creations) {
    const prompt = creation.prompt?.trim() ?? '';
    if (!prompt) continue;
    const entry = byPrompt.get(prompt) ?? { mediaKeys: [], modelLabels: [], shots: [] };
    entry.mediaKeys.push(creation.mediaKey);
    // A deleted creation has no model to name.
    if (creation.modelLabel && !entry.modelLabels.includes(creation.modelLabel)) entry.modelLabels.push(creation.modelLabel);
    if (creation.shot) entry.shots.push(creation.shot);
    byPrompt.set(prompt, entry);
  }

  const items: PostResourceItem[] = [...byPrompt.entries()].map(([prompt, entry], index) => ({
    id: index === 0 ? CREATION_PROMPT_ITEM_ID : `${CREATION_PROMPT_ITEM_ID}-${index + 1}`,
    scope: { kind: 'media', mediaKeys: entry.mediaKeys },
    type: 'prompt',
    role: 'primary',
    sectionId: null,
    title: (entry.shots.length > 0
      ? projectPromptTitle(entry.shots, entry.modelLabels)
      : `Exact prompt · ${entry.modelLabels.join(', ')}`).slice(0, 120),
    description: null,
    textContent: prompt,
    externalUrl: null,
    storagePath: null,
    contentType: null,
    sizeBytes: null,
    workflowSnapshot: null,
    sortOrder: index,
    isPrimary: index === 0,
    remixUse: 'text_template',
  }));

  return {
    accessMode: 'free',
    summary: null,
    previewText: creations.some((creation) => creation.shot) ? PROJECT_WORDS.recipeLine : MULTI_CREATION_WORDS.recipeLine,
    priceUsdCents: null,
    resources: { items, allowRemix: true },
  };
}

/** What a creation's own row says against posting it with others (checks 2 to 5), or null. */
function refusalOfCreation(row: CreationItemRow): MultiCreationCode | null {
  if (isTemplateResultGeneration(row) || isPresetResultGeneration(row) || isEditedFilm(row)) return MULTI_CREATION_CODES.recipeLocked;
  if (row.status !== 'succeeded' || !row.output_url || !row.user_id) return MULTI_CREATION_CODES.notFinished;
  if (row.archived_at || !normalizeGenerationShowcaseCategory(row.category)) return MULTI_CREATION_CODES.notAvailable;
  // A run whose file is still at the provider is not finished for a post: the copy is made inside
  // Storage, from the creation's own stored output.
  if (!getUserOwnedStoredMediaLocation(row.output_url, row.user_id)) return MULTI_CREATION_CODES.notFinished;
  return row.remix_recipe_mode === 'paid' ? MULTI_CREATION_CODES.needsPaidRecipe : null;
}

/**
 * Reads the creations a publish names and answers what the post is made of, or the first refusal.
 * Every check is the single publish's own (`showcase-publish-service.ts`), asked of each creation:
 *
 * 1. the creator's own, or a guest identity's since linked to them; anyone else's, one that does
 *    not exist and one an operator removed all answer the same not-found, so nobody can ask which
 *    creations exist;
 * 2. finished, with its file stored;
 * 3. not archived, and of a kind a post can show;
 * 4. not a template's result, which is never remixed;
 * 5. not sold: no paid recipe on its own post (one waiting as a draft counts) and no paid terms of
 *    its own, and not a remix of someone else's creation, whose post would have to credit that
 *    original;
 * 6. not on a post moderation took down, its own or another of these.
 *
 * A creation already posted, alone or in another of these, is not refused for that.
 *
 * With `leaveOut`, which an editor's draft asks for, the ones it cannot take are left out and named
 * with the reason: one of the 50 chosen for a project must not turn the other 49 away.
 */
export async function resolveCreationItemsForPost({
  adminSupabase,
  ownerUserId,
  generationIds,
  limits = MULTI_CREATION_LIMITS,
  projectShots,
  leaveOut = false,
  dependencies,
}: {
  adminSupabase: SupabaseClient;
  ownerUserId: string;
  generationIds: readonly string[];
  /** A post of several's own unless the post is a project. */
  limits?: CreationItemLimits;
  /** A project's shots, one for each id: what the recipe calls each of them. */
  projectShots?: readonly ProjectShotOfRecipe[];
  leaveOut?: boolean;
  dependencies?: { isOwnOrLinkedAccountId?: typeof isOwnOrLinkedAccountId };
}): Promise<MultiCreationResolution> {
  const ids = [...new Set(generationIds.map((id) => id.trim().toLowerCase()))];
  if (
    ids.length !== generationIds.length
    || ids.length < limits.min
    || ids.length > limits.max
    || ids.some((id) => !UUID_PATTERN.test(id))
  ) {
    return limits.refusal;
  }
  // Asked once for each identity that made or is credited on any of them: a project may hold 50 made as a guest.
  const asked = new Map<string | null, Promise<boolean>>();
  const isOwn = (userId: string | null) => {
    const answer = asked.get(userId)
      ?? (dependencies?.isOwnOrLinkedAccountId ?? isOwnOrLinkedAccountId)(adminSupabase, ownerUserId, userId);
    asked.set(userId, answer);
    return answer;
  };

  // Read with the service client: the authenticated Data API has no SELECT on `generations`.
  // The ownership check below is the boundary, as on the single publish.
  const read = await adminSupabase.from('generations').select(CREATION_ITEM_COLUMNS).in('id', ids);
  if (read.error) {
    logBackendError('failed_to_read_creations_for_multi_creation_post', { error: read.error });
    return READ_FAILED;
  }
  const rows = new Map(((read.data ?? []) as unknown as CreationItemRow[]).map((row) => [row.id.toLowerCase(), row]));

  const leftOut: LeftOutCreation[] = [];
  const turnDown = (code: MultiCreationCode, generationId: string, name: string | null) => {
    leftOut.push({ generationId, name, code, error: MULTI_CREATION_REFUSALS[code] });
  };
  /** The answer after a check that turned one down, unless the rest go on without it. */
  const refusal = () => {
    const first = leaveOut ? undefined : leftOut[0];
    return first ? refuse(first.code, first.code === MULTI_CREATION_CODES.notFound ? 404 : 400, first.generationId) : null;
  };

  let ordered: CreationItemRow[] = [];
  for (const id of ids) {
    const row = rows.get(id);
    if (row && !row.moderation_removed_at && await isOwn(row.user_id)) ordered.push(row);
    // Someone else's, one that does not exist and one an operator removed read the same.
    else turnDown(MULTI_CREATION_CODES.notFound, id, null);
  }
  /** Turns down each creation a check gives a reason against; the rest stay, in order. */
  const check = (reason: (row: CreationItemRow) => MultiCreationCode | null) => {
    ordered = ordered.filter((row) => {
      const code = reason(row);
      if (code) turnDown(code, row.id, nameOfCreation(row));
      return !code;
    });
    return refusal();
  };
  const refusedAlone = refusal() ?? check(refusalOfCreation);
  if (refusedAlone) return refusedAlone;

  const remixes = await loadRemixesOfOthers(adminSupabase, ordered, isOwn);
  if (!remixes) return READ_FAILED;
  const remixRefusal = check((row) => (remixes.has(row.id) ? MULTI_CREATION_CODES.remixOfOthers : null));
  if (remixRefusal) return remixRefusal;

  let standing: Awaited<ReturnType<typeof loadCreationStandingElsewhere>>;
  try {
    standing = await loadCreationStandingElsewhere(adminSupabase, ordered.map((row) => row.id));
  } catch (error) {
    logBackendError('failed_to_read_creations_standing_for_multi_creation_post', { error });
    return READ_FAILED;
  }
  const standingRefusal = check((row) => (standing.takenDown.has(row.id) ? MULTI_CREATION_CODES.notAvailable : null))
    ?? check((row) => (standing.sold.has(row.id) ? MULTI_CREATION_CODES.needsPaidRecipe : null));
  if (standingRefusal) return standingRefusal;

  const items = ordered.map((row, index): SubmittedCreationMediaItem => {
    const kind = normalizeGenerationShowcaseCategory(row.category)!;
    const stored = getUserOwnedStoredMediaLocation(row.output_url!, row.user_id!)!;
    const originalName = path.basename(stored.filePath) || `${row.id}.${kind === 'image' ? 'jpg' : 'mp4'}`;
    return {
      source: 'creation',
      mediaKey: defaultPostMediaKey(index),
      generationId: row.id,
      bucket: stored.bucket,
      filePath: stored.filePath,
      originalName,
      contentType: contentTypeOf(originalName, kind),
      width: positiveInteger(row.preview_width),
      height: positiveInteger(row.preview_height),
      poster: kind === 'video' && row.preview_url
        ? getUserOwnedStoredMediaLocation(row.preview_url, row.user_id!)
        : null,
    };
  });

  // No template result reaches here (check 4), so each model is the creation's own.
  const shownModels = ordered.map((row) => shownGenerationModel({
    model: row.model ?? '',
    template_run_id: row.template_run_id,
    template_run_step_id: row.template_run_step_id,
  }));
  const modelLabels = shownModels.map((model) => getPostModelDisplayName(model) ?? model);

  return {
    ok: true,
    items,
    sourceTools: buildCreationItemsMadeWith(shownModels),
    modelLabels,
    models: shownModels,
    prompts: ordered.map((row) => row.prompt),
    moderationTexts: ordered.flatMap((row) => (row.prompt?.trim() ? [row.prompt.trim()] : [])),
    mature: ordered.map((row) => standing.mature.has(row.id)),
    isNsfw: ordered.some((row) => standing.mature.has(row.id)),
    leftOut,
    resourceBundle: buildMultiCreationRecipe(ordered.map((row, index) => ({
      mediaKey: items[index]!.mediaKey,
      modelLabel: modelLabels[index]!,
      prompt: row.prompt,
      ...(projectShots?.[index] ? { shot: projectShots[index] } : {}),
    }))),
  };
}

/**
 * Made with, from the models the creations ran on: each once, in the post's order. A post keeps
 * five (`MAX_SOURCE_TOOL_SELECTIONS`), which only a project can pass: it names the five most of
 * its shots were made with.
 */
export function buildCreationItemsMadeWith(models: readonly string[]): SourceToolSelection[] {
  const rows: Array<{ row: SourceToolSelection; uses: number }> = [];
  for (const model of models) {
    const [row] = buildGenerationPostSourceTools({ source_tool: null, source_tool_slug: null }, model);
    if (!row) continue;
    const known = rows.find((entry) => entry.row.modelSlug === row.modelSlug && entry.row.modelLabel === row.modelLabel);
    if (known) known.uses += 1;
    else rows.push({ row, uses: 1 });
  }
  if (rows.length <= MAX_SOURCE_TOOL_SELECTIONS) return rows.map((entry) => entry.row);
  const kept = new Set([...rows].sort((left, right) => right.uses - left.uses).slice(0, MAX_SOURCE_TOOL_SELECTIONS));
  return rows.filter((entry) => kept.has(entry)).map((entry) => entry.row);
}

/**
 * Which of these are a remix of another creator's creation, whose post credits that original, one
 * credit a post; null when it cannot be read. Asked of the credit the creation carries on itself
 * (whose post it remixed, whose original that was) and of its source: the source link looks back
 * one step only, so a re-run of one's own remix points at one's own creation, and it is cleared
 * when the original is deleted.
 */
async function loadRemixesOfOthers(
  adminSupabase: SupabaseClient,
  rows: readonly CreationItemRow[],
  isOwn: (userId: string | null) => Promise<boolean>,
): Promise<Set<string> | null> {
  const sourceIds = [...new Set(rows.flatMap((row) => (row.source_generation_id ? [row.source_generation_id] : [])))];
  const sources = sourceIds.length > 0
    ? await adminSupabase.from('generations').select('id, user_id').in('id', sourceIds)
    : { data: [], error: null };
  if (sources.error) {
    logBackendError('failed_to_read_remix_sources_for_multi_creation_post', { error: sources.error });
    return null;
  }
  const madeBy = new Map(((sources.data ?? []) as Array<{ id: string; user_id: string | null }>).map((source) => [source.id, source.user_id]));
  const others = new Set<string>();
  for (const row of rows) {
    const credited = [row.remix_parent_user_id, row.remix_origin_user_id].filter((id): id is string => Boolean(id));
    // A source that is gone says nothing; one nobody owns is somebody else's.
    if (row.source_generation_id && madeBy.has(row.source_generation_id)) credited.push(madeBy.get(row.source_generation_id)!);
    for (const userId of credited) {
      if (!await isOwn(userId)) others.add(row.id);
    }
  }
  return others;
}
