import 'server-only';
import { logBackendError } from '@/lib/backend-logger';

import type { SupabaseClient } from '@supabase/supabase-js';

import { sanitizeWorkflowSettingsForRemix } from '@/lib/generation-input-media';
import { isAudioModel } from '@/lib/models';
import {
  EDITED_FILM_REMIX_CODE,
  EDITED_FILM_REMIX_MESSAGE,
  REMIX_UNLOCK_REQUIRED_CODE,
  REMIX_UNLOCK_REQUIRED_MESSAGE,
  TEMPLATE_RESULT_REMIX_CODE,
  TEMPLATE_RESULT_REMIX_MESSAGE,
  resolveRemixAccess,
} from '@/lib/remix-access';
import { remixCreatePathForCategory } from '@/lib/remix-tools';
import { isUserRelationshipBlocked } from '@/lib/moderation-service';
import { loadPostCreationAnchors, postHoldsCreation } from '@/lib/post-creation-items';
import { findRemixablePostReferenceByIdOrGenerationId } from '@/lib/posts-server';
import type { PresetRunLink } from '@/lib/preset-result';
import type { TemplateRunLink } from '@/lib/template-result';

type PostReference = {
  id: string;
  generation_id?: string | null;
  user_id?: string | null;
  category?: string | null;
};

type GenerationRow = TemplateRunLink & PresetRunLink & {
  id?: string | null;
  user_id?: string | null;
  is_public?: boolean | null;
  share_input_media_for_remix?: boolean | null;
  category?: string | null;
  creation_mode?: string | null;
  model?: string | null;
  prompt?: string | null;
  workflow_settings?: unknown;
  remix_recipe_mode?: string | null;
};

export type ShowcaseRemixServiceDependencies = {
  findRemixablePostReferenceByIdOrGenerationId: typeof findRemixablePostReferenceByIdOrGenerationId;
  isUserRelationshipBlocked: typeof isUserRelationshipBlocked;
};

export type ShowcaseRemixResponseBody = {
  success: true;
  redirectTo: string;
  prefill: {
    prompt: string;
    settings: unknown;
  };
};

export type ShowcaseRemixServiceResult =
  | {
      ok: true;
      body: ShowcaseRemixResponseBody;
    }
  | {
      ok: false;
      status: 400 | 403 | 404;
      body: {
        error: string;
        code?: string;
      };
    };

function resolveDependencies(
  dependencies: Partial<ShowcaseRemixServiceDependencies> | undefined,
): ShowcaseRemixServiceDependencies {
  return {
    findRemixablePostReferenceByIdOrGenerationId:
      dependencies?.findRemixablePostReferenceByIdOrGenerationId ?? findRemixablePostReferenceByIdOrGenerationId,
    isUserRelationshipBlocked: dependencies?.isUserRelationshipBlocked ?? isUserRelationshipBlocked,
  };
}

function linkedGenerationNotFound(): ShowcaseRemixServiceResult {
  return {
    ok: false,
    status: 404,
    body: { error: 'Linked generation not found' },
  };
}

async function isPostInteractionUnavailable({
  actorUserId,
  creatorUserId,
  dependencies,
  serviceClient,
}: {
  actorUserId: string;
  creatorUserId: string | null | undefined;
  dependencies: ShowcaseRemixServiceDependencies;
  serviceClient: SupabaseClient;
}) {
  if (!creatorUserId || creatorUserId === actorUserId) return false;

  try {
    return await dependencies.isUserRelationshipBlocked({
      adminSupabase: serviceClient,
      firstUserId: actorUserId,
      secondUserId: creatorUserId,
    });
  } catch (error) {
    logBackendError('failed_to_verify_block_state_before_remixing_showcase_content', { error: error });
    return true;
  }
}

export async function remixShowcasePostForRoute({
  actorUserId,
  dependencies,
  referenceId,
  itemGenerationId = null,
  serviceClient,
}: {
  actorUserId: string;
  dependencies?: Partial<ShowcaseRemixServiceDependencies>;
  referenceId: string;
  /**
   * The creation to remix, of a post that holds several (a multi-creation post, owner 2026-12-22):
   * the one in view when Remix was pressed. Read only where the post links no creation of its own,
   * and only when the post holds it.
   */
  itemGenerationId?: string | null;
  serviceClient: SupabaseClient;
}): Promise<ShowcaseRemixServiceResult> {
  const resolvedDependencies = resolveDependencies(dependencies);
  const post = await resolvedDependencies.findRemixablePostReferenceByIdOrGenerationId(
    referenceId,
    serviceClient,
  ) as PostReference | null;

  if (!post) {
    return {
      ok: false,
      status: 404,
      body: { error: 'Creation is private or not found' },
    };
  }
  if (await isPostInteractionUnavailable({
    actorUserId,
    creatorUserId: post.user_id,
    dependencies: resolvedDependencies,
    serviceClient,
  })) {
    return {
      ok: false,
      status: 404,
      body: { error: 'Creation is private or not found' },
    };
  }

  // A post of several creations links none itself: the caller names the one it means, and the
  // post must hold it. A read that fails answers as a post that holds none.
  let remixGenerationId = post.generation_id ?? null;
  if (!remixGenerationId && itemGenerationId) {
    try {
      if (await postHoldsCreation(serviceClient, post.id, itemGenerationId)) {
        remixGenerationId = itemGenerationId;
      }
    } catch (error) {
      logBackendError('failed_to_read_post_item_for_remix', { error });
    }
  }
  // A remix that names only such a post (a client from before these posts, a card that does not
  // say which creation is in view) starts from its first creation, the post's cover. One that
  // names a creation the post does not hold is refused below, never answered with another.
  if (!remixGenerationId && !itemGenerationId) {
    remixGenerationId = (await loadPostCreationAnchors(serviceClient, [{ id: post.id, generation_id: null }]))
      .get(post.id) ?? null;
  }
  if (!remixGenerationId) {
    return {
      ok: false,
      status: 400,
      body: { error: 'Only generation-backed posts can be remixed' },
    };
  }

  // Authenticated clients hold no read grant on prompt/workflow_settings, so
  // this read must be service-role. The access decision therefore lives in
  // resolveRemixAccess, not in RLS, and it is the same gate /api/remix-source
  // applies: the owner, or anyone else while the post is exposed and any
  // remix-enabled recipe on it is unlocked, and nobody for a template's result.
  const { data: generation, error: generationError } = await serviceClient
    .from('generations')
    .select('id, user_id, is_public, share_input_media_for_remix, category, creation_mode, model, prompt, workflow_settings, template_run_id, template_run_step_id, preset_version_id, remix_recipe_mode')
    .eq('id', remixGenerationId)
    .maybeSingle();

  const generationRow = generation as GenerationRow | null;
  if (generationError || !generationRow?.id) {
    if (generationError) {
      logBackendError('failed_to_load_linked_generation_for_remix', { error: generationError });
    }
    return linkedGenerationNotFound();
  }

  const access = await resolveRemixAccess({
    adminSupabase: serviceClient,
    viewerUserId: actorUserId,
    generation: {
      id: generationRow.id,
      user_id: generationRow.user_id ?? null,
      is_public: generationRow.is_public ?? null,
      share_input_media_for_remix: generationRow.share_input_media_for_remix ?? null,
      template_run_id: generationRow.template_run_id ?? null,
      template_run_step_id: generationRow.template_run_step_id ?? null,
      preset_version_id: generationRow.preset_version_id ?? null,
      model: generationRow.model ?? null,
      remix_recipe_mode: generationRow.remix_recipe_mode ?? null,
    },
    requestedPostId: post.id,
    dependencies: { isUserRelationshipBlocked: resolvedDependencies.isUserRelationshipBlocked },
  });
  if (!access.allowed) {
    if (access.reason === 'unlock_required') {
      return {
        ok: false,
        status: 403,
        body: { error: REMIX_UNLOCK_REQUIRED_MESSAGE, code: REMIX_UNLOCK_REQUIRED_CODE },
      };
    }
    if (access.reason === 'template_result') {
      return {
        ok: false,
        status: 400,
        body: { error: TEMPLATE_RESULT_REMIX_MESSAGE, code: TEMPLATE_RESULT_REMIX_CODE },
      };
    }
    if (access.reason === 'edited_film') {
      return { ok: false, status: 400, body: { error: EDITED_FILM_REMIX_MESSAGE, code: EDITED_FILM_REMIX_CODE } };
    }
    return linkedGenerationNotFound();
  }

  // No create tool takes audio, and the prefill endpoint answers 400 for an
  // audio source. Refuse here, with a reason, rather than emitting a redirect
  // to the image tool for the viewer to discover it there. Publishing blocks
  // audio today (showcase-publish-service), so this guards against that gate
  // moving rather than a live path — and it refuses before the remix is
  // counted, so a refusal never inflates the creator's remix count.
  if (generationRow.category === 'audio' || isAudioModel(generationRow.model ?? '')) {
    return {
      ok: false,
      status: 400,
      body: { error: 'Audio creations cannot be remixed yet' },
    };
  }

  // Opening an editor is not a completed remix. The generation completion
  // ledger counts successful outputs and settlement sends the notification.
  const redirectPath = remixCreatePathForCategory(generationRow.category ?? post.category, generationRow.creation_mode);
  const rawSettings =
    generationRow.workflow_settings && typeof generationRow.workflow_settings === 'object'
      ? generationRow.workflow_settings as Record<string, unknown>
      : {};

  return {
    ok: true,
    body: {
      success: true,
      redirectTo: `${redirectPath}?remix=${generationRow.id}&remixPost=${post.id}`,
      prefill: {
        prompt: generationRow.prompt || '',
        // No client reads these: the editor restores from /api/remix-source.
        // Anyone but the owner gets none of the inputs here.
        settings: sanitizeWorkflowSettingsForRemix(rawSettings, access.basis === 'owner' ? 'owner' : 'without-inputs'),
      },
    },
  };
}
