import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError } from '@/lib/backend-logger';
import { normalizeGenerationShowcaseCategory } from '@/lib/generation-post-media';
import { loadGenerationPreviewInfoMap } from '@/lib/generation-preview-info';
import {
  readSubmittedGenerationIds,
  resolveCreationItemsForPost,
} from '@/lib/multi-creation-post-service';
import { getPostModelDisplayName } from '@/lib/post-model-labels';
import { loadPublicGenerationSetupCatalog } from '@/lib/public-generation-setup';
import { resolveOwnedStoredMediaUrl } from '@/lib/server-helpers';
import {
  MULTI_CREATION_REFUSALS,
  suggestMultiCreationTitle,
  type PostMediaCreation,
} from '../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';

/**
 * What the web composer draws of a multi-creation post before it is published (owner, 2026-12-22):
 * each chosen creation with a picture, its kind and its label, in the order chosen. Read on the
 * server for the signed-in creator, through the publish's own checks
 * (`resolveCreationItemsForPost`), so the composer opens only on creations the publish will take
 * and says why for one it will not.
 */

export type CreationPostDraftItem = {
  generationId: string;
  mediaKind: 'image' | 'video';
  /** A signed address of the creation's own preview, or of a picture itself; null where it has neither. */
  previewUrl: string | null;
  creation: PostMediaCreation;
};

export type CreationPostDraft =
  /** `isNsfw`: one of the creations is marked mature on its own post, so the post made of them will be. */
  | { ok: true; items: CreationPostDraftItem[]; suggestedTitle: string; isNsfw: boolean }
  | { ok: false; error: string; status: 400 | 404 | 500; code?: string };

/** The ids a composer link names (`?generationIds=a,b,c`), as the create reads its own field. */
export function readDraftGenerationIds(raw: string | undefined): string[] | 'invalid' | null {
  if (raw === undefined) return null;
  const ids = raw.split(',').map((id) => id.trim()).filter(Boolean);
  return readSubmittedGenerationIds(JSON.stringify(ids));
}

export async function loadCreationPostDraft({
  adminSupabase,
  ownerUserId,
  generationIds,
}: {
  adminSupabase: SupabaseClient;
  ownerUserId: string;
  generationIds: readonly string[];
}): Promise<CreationPostDraft> {
  const resolution = await resolveCreationItemsForPost({ adminSupabase, ownerUserId, generationIds });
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
        creation: {
          generationId: item.generationId,
          model,
          modelLabel: resolution.modelLabels[index] ?? getPostModelDisplayName(model) ?? model,
          ...(generation?.generationSetup ? { setup: generation.generationSetup } : {}),
          ...(typeof row?.cost === 'number' && row.cost > 0 ? { costCredits: Math.round(row.cost) } : {}),
        },
      };
    }));

    return { ok: true, items, suggestedTitle: suggestMultiCreationTitle(resolution.modelLabels), isNsfw: resolution.isNsfw === true };
  } catch (error) {
    logBackendError('failed_to_load_multi_creation_post_draft', { error });
    return { ok: false, error: 'These creations could not be read. Try again.', status: 500 };
  }
}

/** What the composer says of a link that does not name 2 to 5 different creations. */
export const CREATION_POST_DRAFT_COUNT_ERROR = MULTI_CREATION_REFUSALS.CREATION_ITEMS_COUNT;
