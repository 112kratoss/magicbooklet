import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError } from '@/lib/backend-logger';
import type { PostMediaSummary } from '@/lib/post-media';
import { getPostModelLabel } from '@/lib/post-model-labels';
import { isEditedFilm } from '@/lib/edited-film';
import { isPresetResultGeneration, type PresetRunLink } from '@/lib/preset-result';
import {
  buildPublicGenerationSetup,
  loadPublicGenerationSetupCatalog,
  readPublicGenerationSetupRow,
  selectWithGenerationSetup,
} from '@/lib/public-generation-setup';
import { isTemplateResultGeneration, shownGenerationModel, type TemplateRunLink } from '@/lib/template-result';
import {
  MULTI_CREATION_MIN_ITEMS,
  type PostMediaCreation,
} from '../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';

/**
 * What a multi-creation post's media items say of their creations (owner, 2026-12-15 and
 * 2026-12-22): each item of such a post carries `creation`, with the creation's id, its model by
 * id and by name, the settings its creator chose (the line a single creation's post shows
 * everyone, `buildPublicGenerationSetup`) and what the run cost. Every reader of a post's media
 * gets them from the one place the media is read (`loadPostMediaItemsMap`), so a feed card, the
 * post page and the owner's reads agree.
 *
 * A creation its creator archived or an operator removed is left out: the item then reads as
 * plain media, with no label and no Remix, which the remix gate would refuse anyway
 * (`remix-access.ts`). So is a template's result, whose model and settings are its author's.
 *
 * A post with fewer media rows than such a post is published with is never asked about, so a
 * page of single posts costs no query. Nothing here may fail a read: a creation that cannot be
 * read is an item without a label.
 */

type MediaCreationLink = { id: string; generation_id: string | null };

type CreationRow = TemplateRunLink & PresetRunLink & {
  id: string;
  model: string | null;
  cost: number | null;
  creation_mode?: string | null;
  archived_at: string | null;
  moderation_removed_at: string | null;
};

const CREATION_COLUMNS = 'id, model, cost, creation_mode, archived_at, moderation_removed_at, template_run_id, template_run_step_id, preset_version_id';

/** A column that is not there yet: the database is from before the migration, and holds no such post. */
function isMissingColumn(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { code?: unknown }).code === '42703');
}

/**
 * Adds `creation` to the media items that have one, in place. `postIds` narrows the question to
 * posts that can be multi-creation posts.
 */
export async function attachPostMediaCreations(
  adminSupabase: SupabaseClient,
  mediaItemsMap: Map<string, PostMediaSummary[]>,
  { wholeProjects = false }: { wholeProjects?: boolean } = {},
): Promise<void> {
  const postIds = [...mediaItemsMap.entries()]
    // A project read whole is asked about whatever it holds; read for a list it is its cover alone.
    .filter(([, items]) => items.length >= MULTI_CREATION_MIN_ITEMS || (wholeProjects && items.some((item) => item.projectRole === 'shot')))
    .map(([postId]) => postId);
  if (postIds.length === 0) return;

  try {
    const links = await adminSupabase
      .from('post_media')
      .select('id, generation_id')
      .in('post_id', postIds)
      .not('generation_id', 'is', null);
    if (links.error) {
      if (!isMissingColumn(links.error)) throw links.error;
      return;
    }
    const creationOfMedia = new Map<string, string>();
    for (const link of (links.data ?? []) as MediaCreationLink[]) {
      if (link.generation_id) creationOfMedia.set(link.id, link.generation_id);
    }
    // A shot's row lost its creation when that was deleted. One that is archived, or that could not
    // be read, is not named below either, and is not to be called deleted.
    for (const postId of postIds) {
      for (const item of mediaItemsMap.get(postId) ?? []) {
        if (item.projectRole === 'shot' && !creationOfMedia.has(item.id)) item.creationDeleted = true;
      }
    }
    if (creationOfMedia.size === 0) return;

    const generationIds = [...new Set(creationOfMedia.values())];
    const catalogPromise = loadPublicGenerationSetupCatalog();
    const read = (select: string) => adminSupabase.from('generations').select(select).in('id', generationIds);
    const answer = await selectWithGenerationSetup(CREATION_COLUMNS, read);
    if (answer.error) throw answer.error;
    const catalog = answer.withSetup ? await catalogPromise : null;

    const creations = new Map<string, PostMediaCreation>();
    for (const row of (answer.data ?? []) as unknown as CreationRow[]) {
      if (typeof row.id !== 'string' || typeof row.model !== 'string' || !row.model) continue;
      if (row.archived_at || row.moderation_removed_at) continue;
      if (isTemplateResultGeneration(row) || isPresetResultGeneration(row) || isEditedFilm(row)) continue;
      const model = shownGenerationModel({ ...row, model: row.model });
      const setup = catalog ? buildPublicGenerationSetup(readPublicGenerationSetupRow(row), catalog) : undefined;
      creations.set(row.id, {
        generationId: row.id,
        model,
        modelLabel: getPostModelLabel(model),
        ...(setup ? { setup } : {}),
        ...(typeof row.cost === 'number' && row.cost > 0 ? { costCredits: Math.round(row.cost) } : {}),
        // A motion run's output is a clip too: only this says which creator its Remix opens in.
        ...(row.creation_mode === 'motion' ? { creationMode: 'motion' as const } : {}),
      });
    }

    for (const postId of postIds) {
      for (const item of mediaItemsMap.get(postId) ?? []) {
        const generationId = creationOfMedia.get(item.id);
        const creation = generationId ? creations.get(generationId) : undefined;
        if (creation) item.creation = creation;
      }
    }
  } catch (error) {
    logBackendError('failed_to_read_post_media_creations', { error });
  }
}
