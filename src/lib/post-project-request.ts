import 'server-only';

import { createHash, randomUUID } from 'node:crypto';

import { PROJECT_COUNT_REFUSAL } from '@/lib/multi-creation-post-service';
import {
  readProjectFinalCut,
  readShotTitles,
  type SubmittedUploadedMediaItem,
} from '@/lib/post-creation-submission-service';
import {
  normalizePostResourceItems,
  stripDerivedGenerationReferenceItems,
  type PostResourceBundleInput,
} from '@/lib/post-resource-bundles';
import type { PostWords } from '@/lib/post-words';
import type { ShowcaseVisibility } from '@/lib/showcase';
import { MULTI_CREATION_RECIPE_STAYS_FREE } from '../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';
import {
  PROJECT_CODES,
  PROJECT_MAX_SHOTS,
  PROJECT_MIN_SHOTS,
  PROJECT_REFUSALS,
  type ProjectCode,
  type ProjectRole,
} from '../../ugc-mobile/lib/post-project-policy/post-project-policy';

/**
 * What a save asks of a project (`post-project-service.ts`), read from either request that can
 * make one: the project's own (`PUT /api/posts/[postId]/project`), which carries all of it, and an
 * edit of the post (`PATCH /api/posts/[postId]`), which an installed app and the owner's menus
 * send, and which changes its words alone.
 */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ProjectRefusal = { ok: false; status: 400 | 409; body: { error: string; code?: string; field?: string } };

/** One place of the project: a row it has, or a creation put there. */
export type ProjectShot = { title: string | null } & ({ mediaId: string } | { generationId: string });

export type ProjectContents = {
  shots: ProjectShot[];
  /** The row it has, a file staged for it, or none. */
  finalCut: { mediaId: string } | SubmittedUploadedMediaItem | null;
};

export type ProjectSaveRequest = {
  /** The project as it should stand, and the rows it was made from as its editor read them. None for its words alone. */
  contents: (ProjectContents & { base: Array<{ id: string; title: string | null }> }) | null;
  /** The words the save names. */
  words: { [Key in keyof PostWords]?: unknown };
  /** Who should see it, or null where the save leaves that as it is. */
  visibility: ShowcaseVisibility | null;
  isNsfw?: boolean;
  allowRemixes?: boolean;
};

type Read = { request: ProjectSaveRequest } | { refusal: ProjectRefusal | typeof PROJECT_COUNT_REFUSAL };

export function refuseProject(code: ProjectCode, field: string, status: 400 | 409 = 400): ProjectRefusal {
  return { ok: false, status, body: { error: PROJECT_REFUSALS[code], code, field } };
}

export const PROJECT_CHANGED = refuseProject(PROJECT_CODES.changed, 'base', 409);

/** Nothing the creator sent is wrong: no field is named. */
export const PROJECT_SAVING: ProjectRefusal = {
  ok: false, status: 409, body: { error: PROJECT_REFUSALS[PROJECT_CODES.saving], code: PROJECT_CODES.saving },
};

const invalid = (error: string, field: string): ProjectRefusal => ({ ok: false, status: 400, body: { error, field } });

export const isProjectId = (value: string): boolean => UUID_PATTERN.test(value);

/** A new media key: recipes and unlocks point at a key, so a new file never takes an old one's. */
export function newShotKey(): string {
  return `shot-${randomUUID().replaceAll('-', '').slice(0, 12)}`;
}

/**
 * The key a staged file has as the final cut: its own, since a file is staged for one save. A save
 * sent again after its answer was lost knows by it that the project has the file already.
 */
export function finalCutKey(storagePath: unknown): string {
  return `final-cut-${createHash('sha256').update(String(storagePath)).digest('hex').slice(0, 12)}`;
}

function readUuid(value: unknown): string | null {
  return typeof value === 'string' && UUID_PATTERN.test(value.trim()) ? value.trim().toLowerCase() : null;
}

function readVisibility(value: unknown): ShowcaseVisibility | null {
  return value === 'public' || value === 'unlisted' || value === 'private' ? value : null;
}

function readShots(shots: unknown): ProjectShot[] | ProjectRefusal | typeof PROJECT_COUNT_REFUSAL {
  if (!Array.isArray(shots) || shots.length < PROJECT_MIN_SHOTS || shots.length > PROJECT_MAX_SHOTS) return PROJECT_COUNT_REFUSAL;
  const titles = readShotTitles(shots.map((shot) => (shot as { title?: unknown } | null)?.title ?? null), shots.length);
  if (!titles) return refuseProject(PROJECT_CODES.shotTitle, 'shots');
  const read: ProjectShot[] = [];
  const seen = new Set<string>();
  for (const [index, shot] of shots.entries()) {
    const mediaId = readUuid((shot as { mediaId?: unknown } | null)?.mediaId);
    const generationId = readUuid((shot as { generationId?: unknown } | null)?.generationId);
    const id = mediaId ?? generationId;
    if (!id || seen.has(id)) return PROJECT_COUNT_REFUSAL;
    seen.add(id);
    read.push({ title: titles[index]!, ...(mediaId ? { mediaId } : { generationId: id }) });
  }
  return read;
}

function readFinalCut(value: unknown, ownerUserId: string): ProjectContents['finalCut'] | ProjectRefusal {
  // One left out is a mistake, not a removal.
  if (value === null) return null;
  const mediaId = readUuid((value as { mediaId?: unknown } | undefined)?.mediaId);
  if (mediaId) return { mediaId };
  const mediaKey = finalCutKey((value as { storagePath?: unknown } | undefined)?.storagePath);
  const read = readProjectFinalCut(value, { mediaKey, userId: ownerUserId });
  return read.item ?? { ok: false, status: 400, body: { error: read.error, code: PROJECT_CODES.finalCut, field: 'finalCut' } };
}

/** The whole project, as its own editor sends it (`ProjectEditBody`). */
export function readProjectEdit(body: unknown, ownerUserId: string): Read {
  const sent = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const shots = readShots(sent.shots);
  if (!Array.isArray(shots)) return { refusal: shots };

  // Without what the editor read there is no telling a shot it took out from one it never saw.
  const base = (Array.isArray(sent.base) ? sent.base : [null]).map((item) => {
    const { mediaId, title } = (item ?? {}) as { mediaId?: unknown; title?: unknown };
    const id = readUuid(mediaId);
    return id ? { id, title: typeof title === 'string' ? title : null } : null;
  });
  if (!base.every((item) => item !== null)) return { refusal: PROJECT_CHANGED };

  const finalCut = readFinalCut(sent.finalCut, ownerUserId);
  if (finalCut && 'ok' in finalCut) return { refusal: finalCut };
  // The whole project is sent, or a word left out would be taken for one taken off.
  if (typeof sent.title !== 'string') return { refusal: invalid('title must be a text.', 'title') };
  if (typeof sent.body !== 'string') return { refusal: invalid('body must be a text.', 'body') };
  const visibility = readVisibility(sent.visibility);
  if (!visibility) return { refusal: invalid('Say who can see this project.', 'visibility') };
  if (typeof sent.isNsfw !== 'boolean') return { refusal: invalid('isNsfw must be a boolean.', 'isNsfw') };
  return {
    request: {
      contents: { base, shots, finalCut },
      // Its editor has one text, the Story. A caption another client gave it is in that already
      // (`multiCreationStory`).
      words: { title: sent.title, body: sent.body, description: null },
      visibility,
      isNsfw: sent.isNsfw,
    },
  };
}

/** What a project holds, for an edit of the post to be held against. */
export type StoredProjectRecipe = { items: unknown; previewText: string | null; allowRemix: boolean };

const line = (value: unknown): string => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');

function recipeInWords(items: unknown): string {
  return JSON.stringify(normalizePostResourceItems(items)
    .filter((item) => item.type !== 'remix_access')
    .map((item) => [item.title, item.description, item.textContent, item.externalUrl, item.storagePath].map(line)));
}

function restatesRecipe(sent: PostResourceBundleInput, stored: StoredProjectRecipe | null): boolean {
  return recipeInWords(sent.resources?.items) === recipeInWords(stored?.items)
    && line(sent.previewText) === line(stored?.previewText)
    && (sent.resources?.allowRemix === true) === (stored?.allowRemix === true);
}

/**
 * An edit of the post. An installed app reads a project as a post of its cover alone with a free
 * recipe, and sends both back with every edit of its words: what only restates them is left out.
 * Anything else there would be dropped with the app saying "Saved", so it is refused.
 */
export function readProjectWordsEdit(
  body: Readonly<Record<string, unknown>>,
  stored: { cover: { id: string; mediaKey: string } | null; recipe: StoredProjectRecipe | null },
): Read {
  if (body.mediaItems !== undefined) {
    const [item, ...others] = (Array.isArray(body.mediaItems) ? body.mediaItems : [null]) as Array<{ existingId?: unknown; mediaKey?: unknown } | null>;
    const isCover = stored.cover !== null
      && others.length === 0
      && item?.existingId === stored.cover.id
      && (item.mediaKey == null || item.mediaKey === stored.cover.mediaKey);
    // `mediaItems` tells an app its media ids may be old: it reads them again before the next try.
    if (!isCover) return { refusal: refuseProject(PROJECT_CODES.contents, 'mediaItems') };
  }
  if (body.resourceBundle !== undefined) {
    const sent = stripDerivedGenerationReferenceItems(body.resourceBundle) as PostResourceBundleInput | null;
    if (sent?.accessMode !== 'free') return { refusal: invalid(MULTI_CREATION_RECIPE_STAYS_FREE, 'resourceBundle') };
    if (!restatesRecipe(sent, stored.recipe)) return { refusal: refuseProject(PROJECT_CODES.contents, 'resourceBundle') };
  }
  if (body.isNsfw !== undefined && typeof body.isNsfw !== 'boolean') return { refusal: invalid('isNsfw must be a boolean.', 'isNsfw') };
  if (body.allowRemixes !== undefined && typeof body.allowRemixes !== 'boolean') {
    return { refusal: invalid('allowRemixes must be a boolean.', 'allowRemixes') };
  }
  const words: ProjectSaveRequest['words'] = {};
  for (const key of ['title', 'description', 'body'] as const) {
    if (Object.prototype.hasOwnProperty.call(body, key)) words[key] = body[key];
  }
  return {
    request: {
      contents: null,
      words,
      visibility: readVisibility(body.visibility),
      ...(typeof body.isNsfw === 'boolean' ? { isNsfw: body.isNsfw } : {}),
      ...(typeof body.allowRemixes === 'boolean' ? { allowRemixes: body.allowRemixes } : {}),
    },
  };
}

export type ProjectRowState = { id: string; media_key: string; project_role: ProjectRole | null; shot_title: string | null; generation_id: string | null };

/** The project as its rows hold it. */
export function projectAsItStands(rows: readonly ProjectRowState[]): ProjectContents {
  const cut = rows.find((row) => row.project_role === 'final_cut');
  return {
    shots: rows.filter((row) => row.project_role === 'shot').map((row) => ({ mediaId: row.id, title: row.shot_title })),
    finalCut: cut ? { mediaId: cut.id } : null,
  };
}

/** Whether the project holds exactly this: a save that changes nothing it holds, or one sent again that was saved. */
export function projectStandsAs({ shots, finalCut }: ProjectContents, rows: readonly ProjectRowState[]): boolean {
  const cut = rows.find((row) => row.project_role === 'final_cut');
  const held = rows.filter((row) => row.project_role === 'shot');
  const isSameCut = finalCut === null
    ? !cut
    : 'mediaId' in finalCut ? cut?.id === finalCut.mediaId : cut?.media_key === finalCut.mediaKey;
  return isSameCut && shots.length === held.length && shots.every((shot, index) => {
    const row = held[index]!;
    return shot.title === row.shot_title
      && ('mediaId' in shot ? shot.mediaId === row.id : shot.generationId === row.generation_id);
  });
}

/** Whether the project is as the editor read it, in its order and under its names. */
export function isProjectAsRead(base: ReadonlyArray<{ id: string; title: string | null }>, rows: readonly ProjectRowState[]): boolean {
  return base.length === rows.length
    && base.every((item, index) => item.id === rows[index]!.id && item.title === rows[index]!.shot_title);
}
