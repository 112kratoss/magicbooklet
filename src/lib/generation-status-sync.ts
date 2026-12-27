import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError } from '@/lib/backend-logger';
import { resolveGenerationAppModelId } from '@/lib/generation-model-attribution';
import { normalizeVeoGenerationTiming } from '@/lib/generation-timing';
import {
  GenerationServiceError,
  isRecord,
  KIE_API_KEY,
  requireApiKey,
} from '@/lib/generation-service-core';
import { settleGenerationFailed } from '@/lib/generation-settlement';
import { notifyGenerationStatus } from '@/lib/mobile-notifications';
import { readProviderFailureReason } from '@/lib/provider-failure-messages';
import { extractKieWebhookTaskId } from '@/lib/kie-webhook';
import { readSoundClipUrl } from '@/lib/sound-provider-result';
import { readVeoJobsResultUrl, readVeoProviderApi } from '@/lib/veo-provider-api';
import { enqueueGenerationOutputImportJob } from '@/lib/generation-output-import-jobs';
import { getGenerationKind, normalizeMarketGenerationTiming, toIsoTimestamp } from '@/lib/generation-timing';
import {
  getFirstResultUrl,
  getGenerationResultUrls,
  getStoredWorkflowModel,
  type GenerationStatusSyncResult,
  type GenerationSyncStatus,
  type SyncableGenerationRecord,
} from '@/lib/generation-services';
import {
  fetchWithProviderRetry,
  PROVIDER_STATUS_POLL_RETRY_POLICY,
  PROVIDER_STATUS_POLL_TIMEOUT_MS,
  withProviderModel,
} from '@/lib/provider-fetch';

/**
 * Reconciling a generation's status with the provider.
 *
 * This is the reconciliation seam: given a provider task id, ask the provider
 * what happened and drive the generation to a terminal state exactly once. It
 * depends on the settlement and output-persistence seams and is depended on by
 * nobody inside `generation-services`, which is why it extracts cleanly in this
 * direction — the import runs one way, from here into the modules it consumes.
 *
 * Behaviour is unchanged by the extraction.
 */

/**
 * Settles a failure the provider reported and tells the creator.
 *
 * This is where most failures are settled: the provider's callback lands
 * seconds before the client polls, and a poll that finds the row already failed
 * returns without notifying anyone. Sent only from the status services, the
 * push would go out for the few failures a poll happens to find first.
 *
 * It is awaited. The callers are jobs with no response to send it behind, and
 * a send let go of unfinished is cut off when the function that ran the job is
 * frozen. `notifyFailure` is off for the one caller someone is waiting on.
 */
async function markGenerationFailed(
  creditSupabase: SupabaseClient,
  generation: SyncableGenerationRecord,
  completedAt?: string | null,
  errorMessage?: string | null,
  notifyFailure = true,
): Promise<'failed' | 'succeeded'> {
  if (!generation.prediction_id) {
    throw new GenerationServiceError('Generation does not have a provider task id.', 500);
  }

  const status = await settleGenerationFailed(
    creditSupabase,
    generation.prediction_id,
    completedAt ?? new Date().toISOString(),
    errorMessage ?? null,
  );

  // `succeeded` is a render whose output landed first: nothing failed. The
  // notifier cannot throw, so it can never undo the refund above it, and it
  // shares its dedupe key with the status services, so a poll that settles the
  // same failure does not send a second one.
  if (status === 'failed' && notifyFailure) {
    await notifyGenerationStatus(creditSupabase, generation, 'failed');
  }

  return status;
}

async function queueProviderOutputImport(
  client: SupabaseClient,
  generation: SyncableGenerationRecord,
  outputUrls: string[],
  completedAt?: string | null,
): Promise<'succeeded'> {
  await enqueueGenerationOutputImportJob({
    client,
    generationId: generation.id,
    outputUrls,
    providerCompletedAt: completedAt ?? null,
  });
  // Provider reconciliation is complete once the URLs are committed to the
  // durable import queue. The generation row intentionally remains active
  // until that queue persists media and settles credits exactly once.
  return 'succeeded';
}

function isVeoGeneration(generation: SyncableGenerationRecord): boolean {
  const workflowModel = getStoredWorkflowModel(generation.workflow_settings, generation.model);
  return workflowModel === 'veo-3.1' || generation.model === 'veo3' || generation.model === 'veo3_fast';
}

/**
 * A Veo task created on Kie's legacy endpoints (/api/v1/veo/*), which is checked at
 * /api/v1/veo/record-info in its own shape. A Veo start on the jobs API marks its
 * recipe, and its task is checked like any market task (veo-provider-api.ts); a row
 * without the marker predates the move.
 */
function isLegacyVeoGeneration(generation: SyncableGenerationRecord): boolean {
  return isVeoGeneration(generation) && readVeoProviderApi(generation.workflow_settings) === 'legacy';
}

function getProviderPayloadTaskData(
  providerPayload: Record<string, unknown> | null | undefined,
  predictionId: string,
): Record<string, unknown> | null {
  if (!providerPayload) return null;

  const taskId = extractKieWebhookTaskId(providerPayload);
  if (taskId && taskId !== predictionId) return null;

  const data = isRecord(providerPayload.data) ? providerPayload.data : providerPayload;
  return isRecord(data) ? data : null;
}

async function syncSingleGenerationStatusFromProviderPayload(
  supabase: SupabaseClient,
  creditSupabase: SupabaseClient,
  generation: SyncableGenerationRecord,
  providerPayload: Record<string, unknown> | null | undefined,
): Promise<Exclude<GenerationSyncStatus, 'missing'> | null> {
  if (!generation.prediction_id || !['processing', 'waiting'].includes(generation.status)) {
    return null;
  }

  const taskData = getProviderPayloadTaskData(providerPayload, generation.prediction_id);
  if (!taskData) return null;

  const kind = getGenerationKind({
    category: generation.category,
    model: generation.model,
  });
  const fallbackStartedAtMs = Number.isNaN(Date.parse(generation.created_at))
    ? null
    : Date.parse(generation.created_at);

  if (isLegacyVeoGeneration(generation)) {
    const successFlag = taskData.successFlag;
    const responseData = isRecord(taskData.response) ? taskData.response : null;
    const timing = normalizeVeoGenerationTiming({
      kind,
      task: taskData,
      fallbackStartedAtMs,
    });

    if (successFlag === 1) {
      const tempUrl = getFirstResultUrl(responseData?.resultUrls) || getFirstResultUrl(responseData?.originUrls);
      if (tempUrl) {
        return queueProviderOutputImport(
          creditSupabase,
          generation,
          [tempUrl],
          toIsoTimestamp(timing.completedAtMs),
        );
      } else {
        // An incomplete callback is not a terminal result. Poll fresh provider
        // state so replaying this saved payload can still recover its output.
        return null;
      }
    }

    if (successFlag === 2 || successFlag === 3) {
      return markGenerationFailed(
        creditSupabase,
        generation,
        toIsoTimestamp(timing.completedAtMs),
        readProviderFailureReason(taskData),
      );
    }

    return null;
  }

  const state = taskData.state;
  const timing = normalizeMarketGenerationTiming({
    kind,
    task: taskData,
    fallbackStartedAtMs,
  });

  if (state === 'success') {
    let tempUrl: string | null = null;
    let result: unknown = null;

    try {
      result = typeof taskData.resultJson === 'string'
        ? JSON.parse(taskData.resultJson)
        : taskData.resultJson;
      tempUrl = getFirstResultUrl(result);
    } catch (error) {
      logBackendError('generation_result_parse_failed', { error });
    }
    // A Veo task on the jobs API keeps its 1080p/4k render apart from its 720p
    // original, so it is read where Kie's Veo docs put it, ahead of the shared
    // reader's answer; while the render is still pending the answer is null, and
    // the fresh poll below finds it.
    if (isVeoGeneration(generation)) {
      tempUrl = readVeoJobsResultUrl(taskData, tempUrl);
    }
    tempUrl = readSoundClipUrl(taskData) ?? tempUrl;

    if (tempUrl) {
      if (generation.model === 'grok-imagine-image') {
        return queueProviderOutputImport(
          creditSupabase,
          generation,
          getGenerationResultUrls(result),
          toIsoTimestamp(timing.completedAtMs)
        );
      } else {
        return queueProviderOutputImport(
          creditSupabase,
          generation,
          [tempUrl],
          toIsoTimestamp(timing.completedAtMs),
        );
      }
    } else {
      // An incomplete callback is not a terminal result. Poll fresh provider
      // state so replaying this saved payload can still recover its output.
      return null;
    }
  }

  if (state === 'fail') {
    return markGenerationFailed(
      creditSupabase,
      generation,
      toIsoTimestamp(timing.completedAtMs),
      readProviderFailureReason(taskData),
    );
  }

  return null;
}

async function syncSingleGenerationStatus(
  supabase: SupabaseClient,
  creditSupabase: SupabaseClient,
  generation: SyncableGenerationRecord,
  notifyFailure = true,
): Promise<Exclude<GenerationSyncStatus, 'missing'>> {
  if (!generation.prediction_id || !['processing', 'waiting'].includes(generation.status)) {
    if (generation.status === 'succeeded' || generation.status === 'failed') {
      return generation.status;
    }
    return 'skipped';
  }

  const kind = getGenerationKind({
    category: generation.category,
    model: generation.model,
  });
  const fallbackStartedAtMs = Number.isNaN(Date.parse(generation.created_at))
    ? null
    : Date.parse(generation.created_at);

  if (isLegacyVeoGeneration(generation)) {
    const response = await withProviderModel(resolveGenerationAppModelId(generation), () => fetchWithProviderRetry(`https://api.kie.ai/api/v1/veo/record-info?taskId=${generation.prediction_id}`, {
      headers: { Authorization: `Bearer ${KIE_API_KEY}` },
    }, PROVIDER_STATUS_POLL_TIMEOUT_MS, PROVIDER_STATUS_POLL_RETRY_POLICY, fetch, 'KIE Veo status'));
    const data = await response.json();

    if (!response.ok || data.code !== 200) {
      throw new Error(data.msg || 'Failed to check Veo status');
    }

    const successFlag = data.data?.successFlag;
    const responseData = data.data?.response;
    const timing = normalizeVeoGenerationTiming({
      kind,
      task: data.data,
      fallbackStartedAtMs,
    });

    if (successFlag === 1) {
      const tempUrl = getFirstResultUrl(responseData?.resultUrls) || getFirstResultUrl(responseData?.originUrls);
      if (tempUrl) {
        return queueProviderOutputImport(
          creditSupabase,
          generation,
          [tempUrl],
          toIsoTimestamp(timing.completedAtMs),
        );
      } else {
        throw new Error('Provider reported success without a usable output URL; retrying status reconciliation.');
      }
    }

    if (successFlag === 2 || successFlag === 3) {
      return markGenerationFailed(
        creditSupabase,
        generation,
        toIsoTimestamp(timing.completedAtMs),
        readProviderFailureReason(data.data),
        notifyFailure,
      );
    }

    const nextStatus = timing.appStatus === 'waiting' ? 'waiting' : 'processing';
    if (generation.status !== nextStatus) {
      await creditSupabase.from('generations').update({ status: nextStatus }).eq('id', generation.id);
    }

    return nextStatus;
  }

  const response = await withProviderModel(resolveGenerationAppModelId(generation), () => fetchWithProviderRetry(`https://api.kie.ai/api/v1/jobs/recordInfo?taskId=${generation.prediction_id}`, {
    headers: { Authorization: `Bearer ${KIE_API_KEY}` },
  }, PROVIDER_STATUS_POLL_TIMEOUT_MS, PROVIDER_STATUS_POLL_RETRY_POLICY, fetch, 'KIE task status'));
  const data = await response.json();

  if (!response.ok || data.code !== 200) {
    throw new Error(data.msg || 'Failed to check generation status');
  }

  const state = data.data?.state;
  const timing = normalizeMarketGenerationTiming({
    kind,
    task: data.data,
    fallbackStartedAtMs,
  });

  if (state === 'success') {
    let tempUrl: string | null = null;
    let result: unknown = null;

    try {
      result = typeof data.data?.resultJson === 'string'
        ? JSON.parse(data.data.resultJson)
        : data.data?.resultJson;
      tempUrl = getFirstResultUrl(result);
    } catch (error) {
      logBackendError('generation_result_parse_failed', { error });
    }
    // As above: the rendered file first, the shared reader's answer after, and null
    // while a 1080p/4k render is pending, which the retry below polls again.
    if (isVeoGeneration(generation)) {
      tempUrl = readVeoJobsResultUrl(data.data, tempUrl);
    }
    tempUrl = readSoundClipUrl(data.data) ?? tempUrl;

    if (tempUrl) {
      if (generation.model === 'grok-imagine-image') {
        return queueProviderOutputImport(
          creditSupabase,
          generation,
          getGenerationResultUrls(result),
          toIsoTimestamp(timing.completedAtMs)
        );
      } else {
        return queueProviderOutputImport(
          creditSupabase,
          generation,
          [tempUrl],
          toIsoTimestamp(timing.completedAtMs),
        );
      }
    } else {
      throw new Error('Provider reported success without a usable output URL; retrying status reconciliation.');
    }
  }

  if (state === 'fail') {
    return markGenerationFailed(
      creditSupabase,
      generation,
      toIsoTimestamp(timing.completedAtMs),
      readProviderFailureReason(data.data),
      notifyFailure,
    );
  }

  const nextStatus = timing.appStatus === 'waiting' ? 'waiting' : 'processing';
  if (generation.status !== nextStatus) {
    await creditSupabase.from('generations').update({ status: nextStatus }).eq('id', generation.id);
  }
  return nextStatus;
}

async function loadGenerationByPredictionId(
  supabase: SupabaseClient,
  predictionId: string,
): Promise<SyncableGenerationRecord | null> {
  const { data, error } = await supabase
    .from('generations')
    .select('id, user_id, prediction_id, status, output_url, model, category, workflow_settings, created_at, completed_at, template_run_id')
    .eq('prediction_id', predictionId)
    .single();

  if (error) {
    const code = (error as { code?: string }).code;
    if (code === 'PGRST116') return null;
    throw error;
  }

  return (data ?? null) as SyncableGenerationRecord | null;
}

export async function syncGenerationStatusByPredictionId(params: {
  supabase: SupabaseClient;
  creditSupabase: SupabaseClient;
  predictionId: string;
  providerPayload?: Record<string, unknown> | null;
}): Promise<GenerationStatusSyncResult> {
  requireApiKey();

  const generation = await loadGenerationByPredictionId(params.supabase, params.predictionId);
  if (!generation) {
    return { found: false, status: 'missing', generation: null };
  }

  const status = await syncSingleGenerationStatusFromProviderPayload(
    params.supabase,
    params.creditSupabase,
    generation,
    params.providerPayload,
  ) ?? await syncSingleGenerationStatus(params.supabase, params.creditSupabase, generation);
  const updatedGeneration = await loadGenerationByPredictionId(params.supabase, params.predictionId);

  return {
    found: true,
    status,
    generation: updatedGeneration ?? { ...generation, status },
  };
}

export async function syncGenerationStatuses(params: {
  supabase: SupabaseClient;
  creditSupabase: SupabaseClient;
  generationIds: string[];
  /**
   * A failure settled here sends "Your … failed" before this returns. That
   * suits the run workers that call it. A request someone is waiting on turns
   * it off rather than hold its answer behind the push provider.
   */
  notifyFailures?: boolean;
}) {
  requireApiKey();

  const generationIds = Array.from(new Set(params.generationIds.filter(Boolean)));
  if (generationIds.length === 0) {
    return;
  }

  const { data: generations } = await params.supabase
    .from('generations')
    .select('id, user_id, prediction_id, status, output_url, model, category, workflow_settings, created_at, completed_at, template_run_id')
    .in('id', generationIds);

  for (const generation of (generations || []) as SyncableGenerationRecord[]) {
    try {
      await syncSingleGenerationStatus(
        params.supabase,
        params.creditSupabase,
        generation,
        params.notifyFailures ?? true,
      );
    } catch (error) {
      logBackendError('generation_status_sync_failed', { generationId: generation.id, error });
    }
  }
}
