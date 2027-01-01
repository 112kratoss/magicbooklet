import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError } from '@/lib/backend-logger';
import { normalizeGenerationShowcaseCategory } from '@/lib/generation-post-media';
import { loadGenerationPreviewInfoMap } from '@/lib/generation-preview-info';
import {
  MULTI_CREATION_LIMITS,
  PROJECT_LIMITS,
  readSubmittedGenerationIds,
  resolveCreationItemsForPost,
} from '@/lib/multi-creation-post-service';
import { getPostModelDisplayName } from '@/lib/post-model-labels';
import { loadPublicGenerationSetupCatalog } from '@/lib/public-generation-setup';
import { resolveOwnedStoredMediaUrl } from '@/lib/server-helpers';
import {
  suggestMultiCreationTitle,
  type PostMediaCreation,
} from '../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';
import type { LeftOutCreation } from '../../ugc-mobile/lib/post-project-policy/project-draft';

/**
 * What the web composer draws of a multi-creation post before it is published (owner, 2026-12-22):
 * each chosen creation with a picture, its kind and its label, in the order chosen. Read on the
 * server for the signed-in creator, through the publish's own checks
 * (`resolveCreationItemsForPost`), so the composer opens only on creations the publish will take
 * and says why for one it will not. A project's editor opens on the ones it can hold, and is told
 * which it cannot (owner, 2026-12-23).
 */

export type CreationPostDraftItem = {
  generationId: string;
  mediaKind: 'image' | 'video';
  /** A signed address of the creation's own preview, or of a picture itself; null where it has neither. */
  previewUrl: string | null;
  /** The creation's own preview size, where it is known. */
  width: number | null;
  height: number | null;
  /** The creation is marked mature on its own post, which covers any post it is in. */
  isNsfw?: true;
  creation: PostMediaCreation;
};

export type CreationPostDraft =
  | {
      ok: true;
      items: CreationPostDraftItem[];
      suggestedTitle: string;
      /** One of the creations is marked mature on its own post, so the post made of them will be. */
      isNsfw: boolean;
      /** The creations a project cannot hold, which it goes on without. A post of several is refused for one. */
      leftOut?: LeftOutCreation[];
    }
  | { ok: false; error: string; status: 400 | 404 | 500; code?: string };

/** How many creations a draft may name: a post of several's own, or a project's (`PROJECT_LIMITS`). */
type DraftLimits = typeof MULTI_CREATION_LIMITS;

/** The ids a composer link names (`?generationIds=a,b,c`), as the create reads its own field. */
export function readDraftGenerationIds(
  raw: string | undefined,
  limits: DraftLimits = MULTI_CREATION_LIMITS,
): string[] | 'invalid' | null {
  if (raw === undefined) return null;
  const ids = raw.split(',').map((id) => id.trim()).filter(Boolean);
  return readSubmittedGenerationIds(JSON.stringify(ids), limits);
}

export async function loadCreationPostDraft({
  adminSupabase,
  ownerUserId,
  generationIds,
  limits = MULTI_CREATION_LIMITS,
}: {
  adminSupabase: SupabaseClient;
  ownerUserId: string;
  generationIds: readonly string[];
  limits?: DraftLimits;
}): Promise<CreationPostDraft> {
  const isProject = limits === PROJECT_LIMITS;
  const resolution = await resolveCreationItemsForPost({ adminSupabase, ownerUserId, generationIds, limits, leaveOut: isProject });
  if (!resolution.ok) {
    return { ok: false, error: resolution.body.error, status: resolution.status, code: resolution.body.code };
  }

  try {
    const ids = resolution.items.map((item) => item.generationId);
    const [info, rows] = await Promise.all([
      loadGenerationPreviewInfoMap(adminSupabase, ids, { generationSetupCatalog: loadPublicGenerationSetupCatalog() }),
      adminSupabase.from('generations').select('id, user_id, cost, category, output_url').in('id', ids),
    ]);
    if (rows.error) throw rows.error;
    type Row = { id: string; user_id: string | null; cost: number | null; category: string | null; output_url: string | null };
    const byId = new Map(((rows.data ?? []) as Row[]).map((row) => [row.id, row]));

    const items = await Promise.all(resolution.items.map(async (item, index): Promise<CreationPostDraftItem> => {
      const row = byId.get(item.generationId);
      const generation = info.get(item.generationId);
      const mediaKind = normalizeGenerationShowcaseCategory(row?.category) ?? 'image';
      const model = generation?.model ?? '';
      // A picture with no preview of its own is drawn from the picture; a clip from its poster only.
      const previewUrl = generation?.previewUrl
        ?? (mediaKind === 'image' && row?.output_url && row.user_id
          ? await resolveOwnedStoredMediaUrl(adminSupabase, row.output_url, row.user_id).catch(() => null)
          : null);
      return {
        generationId: item.generationId,
        mediaKind,
        previewUrl,
        width: item.width,
        height: item.height,
        ...(resolution.mature[index] ? { isNsfw: true as const } : {}),
        creation: {
          generationId: item.generationId,
          model,
          modelLabel: resolution.modelLabels[index] ?? getPostModelDisplayName(model) ?? model,
          ...(generation?.generationSetup ? { setup: generation.generationSetup } : {}),
          ...(typeof row?.cost === 'number' && row.cost > 0 ? { costCredits: Math.round(row.cost) } : {}),
        },
      };
    }));

    return {
      ok: true,
      items,
      suggestedTitle: suggestMultiCreationTitle(resolution.modelLabels),
      isNsfw: resolution.isNsfw,
      ...(isProject ? { leftOut: resolution.leftOut } : {}),
    };
  } catch (error) {
    logBackendError('failed_to_load_multi_creation_post_draft', { error });
    return { ok: false, error: 'These creations could not be read. Try again.', status: 500 };
  }
}
