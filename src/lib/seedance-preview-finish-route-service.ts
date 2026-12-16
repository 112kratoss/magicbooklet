import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError } from '@/lib/backend-logger';
import type { CatalogPlatform } from '@/lib/generation-model-catalog';
import { generationSafetySurfaceForRequest, withGenerationSafetySurface } from '@/lib/generation-safety-surface';
import { driveQueuedSubmissions } from '@/lib/generation-submission-queue';
import { PROVIDER_ADMISSION_POLICY, withProviderSubmissionQueue } from '@/lib/provider-admission';
import {
  readSeedancePreviewFinishOffer,
  SeedancePreviewFinishError,
  startSeedancePreviewFinishForRoute,
} from '@/lib/seedance-preview-finish-service';
import { getVerifiedAuthUserResult } from '@/lib/server-auth-user';
import {
  mapGenerationStartRouteError,
  type UnifiedGenerationRouteInput,
  type UnifiedGenerationRouteResult,
} from '@/lib/unified-generation-route-service';

/**
 * `/api/generations/[id]/finish`: a Seedance 2.5 preview's finish offer (GET) and start (POST),
 * answered as the creators' own starts are: the same sign-in, the same refusals, the same
 * queue (seedance-preview-finish-service.ts).
 */

type FinishRouteInput = UnifiedGenerationRouteInput & { generationId: string };

const UNAUTHORIZED: UnifiedGenerationRouteResult = {
  ok: false,
  body: { code: 'UNAUTHORIZED', error: 'Unauthorized: Please log in to generate media.' },
  status: 401,
};

function platformForRequest(request: Request): CatalogPlatform {
  return request.headers.get('x-magicbooklet-client') === 'mobile' ? 'mobile' : 'web';
}

function finishRefusal(error: SeedancePreviewFinishError): UnifiedGenerationRouteResult {
  return { ok: false, body: { code: error.code, error: error.message }, status: error.status };
}

async function readBody(input: FinishRouteInput): Promise<Record<string, unknown>> {
  const body = input.readRequestBody ? await input.readRequestBody() : await input.request.json();
  return body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {};
}

export async function getSeedancePreviewFinishOfferForRoute(input: FinishRouteInput): Promise<UnifiedGenerationRouteResult> {
  const supabase = input.createUserSupabase() as SupabaseClient;
  const { data: { user }, error: authError } = await getVerifiedAuthUserResult(supabase);
  if (authError || !user) return UNAUTHORIZED;
  try {
    const offer = await readSeedancePreviewFinishOffer({
      adminSupabase: input.createAdminSupabase() as SupabaseClient,
      userId: user.id,
      generationId: input.generationId,
      platform: platformForRequest(input.request),
    });
    return { ok: true, body: { ...offer } };
  } catch (error) {
    if (error instanceof SeedancePreviewFinishError) return finishRefusal(error);
    logBackendError('seedance_preview_finish_offer_failed', { generationId: input.generationId, error });
    return { ok: false, body: { error: 'Could not load this preview’s finish.' }, status: 500 };
  }
}

export async function postSeedancePreviewFinishForRoute(input: FinishRouteInput): Promise<UnifiedGenerationRouteResult> {
  const requestStartedAtMs = Date.now();
  const supabase = input.createUserSupabase() as SupabaseClient;
  const { data: { user }, error: authError } = await getVerifiedAuthUserResult(supabase);
  if (authError || !user) return UNAUTHORIZED;
  if (!input.kieApiKey) {
    logBackendError('kie_ai_api_key_not_found_in_environment_variables');
    return {
      ok: false,
      body: { code: 'GENERATION_SERVICE_UNAVAILABLE', error: 'Generation is temporarily unavailable.' },
      status: 503,
    };
  }

  try {
    const body = await readBody(input);
    const safetySurface = generationSafetySurfaceForRequest(input.request);
    const payload = await withProviderSubmissionQueue(() => withGenerationSafetySurface(safetySurface, () => (
      startSeedancePreviewFinishForRoute({
        request: input.request,
        body,
        userId: user.id,
        generationId: input.generationId,
        adminSupabase: input.createAdminSupabase() as SupabaseClient,
        platform: platformForRequest(input.request),
      })
    )));

    // A queued finish is sent by whatever serves the queue next, this request first
    // (as the unified start does, unified-generation-route-service.ts).
    if (payload.queued === true && typeof payload.generationId === 'string' && input.runAfterResponse) {
      const generationId = payload.generationId;
      try {
        input.runAfterResponse(() => driveQueuedSubmissions({
          untilGenerationId: generationId,
          deadlineMs: requestStartedAtMs + PROVIDER_ADMISSION_POLICY.queueDriveBudgetMs,
        }));
      } catch (error) {
        logBackendError('generation_queued_submission_drive_unscheduled', { generationId, error });
      }
    }
    return { ok: true, body: { ...payload } };
  } catch (error) {
    if (error instanceof SeedancePreviewFinishError) return finishRefusal(error);
    return mapGenerationStartRouteError(error, {
      logEvent: 'seedance_preview_finish_start_failed',
      fallbackMessage: 'Failed to finish this preview.',
    });
  }
}

