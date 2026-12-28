import { createReadStream } from 'node:fs';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  assignElementHandles,
  buildElementHandle,
  compileImagePromptWithElements,
  compilePromptWithElements,
  extractMentionedHandles,
  findUnknownPromptHandles,
  isValidElementHandle,
  normalizeElementDisplayName,
  normalizeSubmittedElementDescriptors,
  type ImageElementDescriptor,
  replacePromptHandles,
} from '@/lib/image-elements';
import {
  GEMINI_OMNI_1_2_FRAME_PAIR_MAX_DURATION_SECONDS,
  getImageCost,
  getImageResolutionOptions,
  getMotionCost,
  getVideoCost,
  getVideoElementSupport,
  IDEOGRAM_4_6_IMAGE_SIZES,
  isValidImageResolution,
  isValidImageQualityMode,
  isValidVideoDuration,
  IMAGE_MODELS,
  MOTION_MODELS,
  SOUND_EFFECT_MODELS,
  VIDEO_MODELS,
  VOICEOVER_MODELS,
  isAudioModel,
  isGptImage25ModelId,
  isImageModel,
  isRetiredVeoMode,
  kling3VideoResolution,
  VEO_RETIRED_MODE_MESSAGE,
  type ImageOutputFormat,
  type ImageModelId,
  type ImageQualityMode,
  type ImageResolution,
  type MotionModelId,
  type SoundEffectModelId,
  type VideoModelId,
  type VoiceoverModelId,
} from '@/lib/models';
import {
  normalizeRemixMediaAssetDescriptor,
  type KlingSubjectDescriptor,
  type RemixMediaAssetDescriptor,
} from '@/lib/remix-source';
import {
  getPreferredSeedanceReferenceValue,
  hasSeedanceAssetCollections,
  isSeedance2VideoModelId,
  type SeedanceAssetCollections,
} from '@/lib/seedance-assets';
import {
} from '@/lib/generation-timing';
import {
  collectImageInputCandidates,
  collectReferenceMediaCandidates,
  collectSeedanceAssetCandidates,
  collectSubjectImageCandidates,
  mentionHandle,
  persistGenerationInputMedia,
  type PersistGenerationInputCandidate,
  type ReferenceMediaDescriptor,
} from '@/lib/generation-input-media';
import { importSharedGenerationInputMedia, resolveRemixResultMedia } from '@/lib/generation-input-media-import';
import { kling45ReferencePrompt, kling4ProviderPrompt, kling4UndeclaredMentionRefusal } from '@/lib/kling-4-prompt';
import { museImageMentionRefusal, museImageProviderPrompt, museProviderPrompt } from '@/lib/muse-prompt';
import { pixverseV7ProviderPrompt } from '@/lib/pixverse-v7-prompt';
import { referenceMediaPromptNames } from '@/lib/reference-media-names';
import {
  createRecipeCopyReads,
  reuseRecipeFile,
  type RecipeCopyReads,
} from '@/lib/generation-reference-copy-import';
// Shared with both composers' inputs, so the three limits cannot drift.
import { GENERATION_PROMPT_CEILING, GENERATION_PROMPT_MAX_LENGTH, MOTION_PROMPT_MAX_LENGTH } from '../../ugc-mobile/lib/model-catalog/protocol';
import { buildCatalogInputMediaCandidates } from '@/lib/catalog-input-media-candidates';
import { resolveOwnedStoredMediaUrl } from '@/lib/server-helpers';
import { checkSeedanceAssetsUsable } from '@/lib/seedance-asset-provenance';
import { getCanonicalStoredMediaLocation, getUserOwnedStoredMediaLocation } from '@/lib/storage-ownership';
import { buildKieWebhookCallbackUrl } from '@/lib/kie-webhook';
import { buildVeoJobsTaskBody, VEO_JOBS_PROVIDER_API_SETTINGS } from '@/lib/veo-provider-api';
import type { GenerationStartResult } from '@/lib/generation-start-idempotency';
import {
  GENERATION_PICTURE_UNCHECKED_MESSAGE,
  GENERATION_PROMPT_BLOCKED_MESSAGE,
  getPublicGenerationStartFailure,
  MOTION_CHARACTER_PICTURE_REFUSAL,
  getRefundedStartGenerationId,
  markGenerationStartInProgress,
  markGenerationStartRefusal,
  markHeldProviderSubmission,
  markRefundedGenerationStart,
  PROVIDER_INPUT_REFUSED,
  type GenerationStartFailureCode,
  type GenerationStartRefusal,
  type PublicGenerationStartFailure,
} from '@/lib/generation-public-failure';
import {
  collectProviderPrompts,
  getGenerationPromptSafetyViolation,
} from '@/lib/generation-prompt-safety';
import {
  collectProviderImageUrls,
  moderateGenerationContent,
  providerBodyHasMediaInputs,
} from '@/lib/generation-content-moderation';
import { currentGenerationSafetySurface, withSoundSafetySurface } from '@/lib/generation-safety-surface';
import { currentGenerationPresetVersionId, withoutPromptSettings } from '@/lib/generation-preset-scope';
export { getPublicGenerationStartFailure };
export type { GenerationStartFailureCode, PublicGenerationStartFailure };
import {
  generationCostChangedError,
  GenerationServiceError,
  isRecord,
  KIE_API_KEY,
  requireKieGenerationConfiguration,
  resolveQuotedGenerationCost,
  supabaseErrorMessage,
} from '@/lib/generation-service-core';
export { generationCostChangedError, GenerationServiceError };
import {
  settleGenerationFailed,
  settleGenerationSucceeded,
  type GenerationTerminalSettlementStatus,
} from '@/lib/generation-settlement';
export { settleGenerationFailed, settleGenerationSucceeded };
export type { GenerationTerminalSettlementStatus };
import { logBackendError, logBackendWarning } from '@/lib/backend-logger';

const TEMPLATE_START_FAILED_EVENT = 'template_generation_start_failed_after_reservation';
import {
  fetchWithProviderTimeout,
  isExternalServiceNetworkError,
  isExternalServiceTimeoutError,
  PROVIDER_TASK_CREATE_TIMEOUT_MS,
  withProviderModel,
} from '@/lib/provider-fetch';
import {
  admitProviderSubmission,
  isProviderFaultFailure,
  parseProviderRetryAfterSeconds,
  recordProviderSubmissionOutcome,
} from '@/lib/provider-admission';
import { enqueueProviderSubmission } from '@/lib/generation-submission-queue-store';
import {
  isAllowlistedRemoteMediaUrl,
  RemoteMediaTooLargeError,
  type RemoteMediaKind,
} from '@/lib/remote-media-security';
import { stageAllowlistedRemoteMedia, type StagedRemoteMedia } from '@/lib/staged-remote-media';
import { fitImageForStorage } from '@/lib/stored-image-fit';
import { toStorageUploadBody } from '@/lib/storage-upload-body';
import { loadGenerationModelOperationalConfig } from '@/lib/generation-model-catalog-store';
import {
  geminiOmni12FramePairRefusal,
  MOTION_IMAGE_ORIENTATION_MAX_DURATION_SECONDS,
  motionImageOrientationRefusal,
  resolveProviderModelId,
  WAN_3_REFERENCE_MAX_DURATION_SECONDS,
  WAN_REFERENCE_MAX_DURATION_SECONDS,
  type GenerationModelOperationalConfig,
} from '@/lib/generation-model-runtime';
import {
  CatalogError,
  getVideoInputLimits,
  isRetiredGenerationModel,
  type CatalogPrimitive,
} from '@/lib/generation-model-catalog';
import {
  providerPromptViolation,
  providerReferenceTrackFormats,
  referenceMediaLengthViolation,
  referenceMediaRole,
  referenceTrackLinkExtension,
  startPromptMaxLength,
  type ProviderPromptRun,
  type ReferenceMediaLength,
} from '@/lib/provider-input-limits';
import { logProviderImageSizesOverLimit } from '@/lib/provider-image-sizes';
import {
  buildGenerationProviderRequest,
  type CatalogGenerationInputAsset,
  type CatalogGenerationShot,
  type GenericGenerationAdapterOperation,
} from '@/lib/generation-model-adapters';
import { summarizeMediaToolError } from '@/lib/media-tool-error';
import { SHOWCASE_PUBLIC_MEDIA_CACHE_CONTROL } from '@/lib/showcase-media-cache';
import {
  isGenerationGoneSettlementError,
  recordGenerationDisplayRendition,
  recordGenerationPreviewSize,
  removeUnrecordedGenerationOutputs,
} from '@/lib/generation-output-recording';
import { toUsablePreviewSize, type PreviewSize } from '@/lib/preview-dimensions';
import { normalizeVoiceoverDialogueTurns } from '@/lib/voiceover-dialogue-turns';
import { SOUND_EFFECT_DEFAULT_DURATION_SECONDS, soundEffectStartCost, voiceoverStartCost } from '@/lib/audio-generation-billing';
import { buildVoiceoverProviderInput } from '@/lib/voiceover-provider-input';
import {
  isPreviewRun,
  SEEDANCE_FINISHED_PREVIEW_KEY,
  SEEDANCE_PREVIEW_CLIP_SECONDS_KEY,
  type PreviewModelId,
  type SeedanceFinishResolution,
} from '../../ugc-mobile/lib/seedance-preview/seedance-preview';

const PROVIDER_TASK_ATTACH_ATTEMPTS = 3;
const START_FAILURE_SETTLEMENT_ATTEMPTS = 3;

interface DialogueTurnInput {
  text: string;
  voice: string;
}

export interface VideoMultiPromptInput {
  id?: string;
  prompt: string;
  duration: number;
}

export interface ReferenceImageInput {
  url: string;
  handle?: string | null;
  displayName?: string;
  storagePath?: string | null;
  sourceGenerationId?: string | null;
}

export interface KlingVideoElementInput {
  id?: string | null;
  url: string;
  handle?: string | null;
  displayName?: string | null;
  storagePath?: string | null;
  sourceGenerationId?: string | null;
  /** The clip's measured length, where the caller measured it (the unified start does). */
  durationSeconds?: number | null;
}

export interface KlingSubjectImageInput {
  url: string;
  storagePath?: string | null;
}

/**
 * A Kling O3 named multi-image subject: 2–4 images of the same subject that the
 * provider fuses into one identity, referenced in the prompt as @handle.
 * Contract live-verified 2026-08-24 against kling-3.0-omni/text-to-video.
 */
export interface KlingSubjectInput {
  id?: string | null;
  handle?: string | null;
  displayName?: string | null;
  description?: string | null;
  images: KlingSubjectImageInput[];
}

export type TemplateGenerationContext = Readonly<{
  runId: string;
  stepId: string;
  /** Server-persisted catalog scope for fixed assets embedded in the snapshot. */
  templateId?: string;
  templateVersionId?: string | null;
}>;


function generationStartDiagnostic(error: unknown) {
  const status = error && typeof error === 'object' && 'status' in error
    && typeof (error as { status?: unknown }).status === 'number'
    ? (error as { status: number }).status
    : null;
  return {
    errorType: error instanceof GenerationServiceError
      ? 'generation_service_error'
      : error instanceof Error
        ? 'provider_error'
        : 'unknown_error',
    ...(status === null ? {} : { status }),
  };
}

export interface SyncableGenerationRecord {
  id: string;
  user_id: string;
  prediction_id: string | null;
  status: string;
  output_url: string | null;
  model: string;
  category: string | null;
  workflow_settings: Record<string, unknown> | null;
  created_at: string;
  completed_at: string | null;
  /** The template run this generation is a step of. Read where it is announced. */
  template_run_id?: string | null;
}

export type GenerationSyncStatus = 'missing' | 'skipped' | 'waiting' | 'processing' | 'succeeded' | 'failed';
export type GenerationProviderTaskAttachStatus =
  | 'attached'
  | 'already_attached'
  | 'already_settled'
  | 'prediction_conflict';

export type GenerationStatusSyncResult =
  | { found: false; status: 'missing'; generation: null }
  | { found: true; status: Exclude<GenerationSyncStatus, 'missing'>; generation: SyncableGenerationRecord };

export interface PersistedGenerationOutput {
  index: number;
  storagePath: string;
}

export interface PersistedGenerationOutputListResult {
  status: GenerationTerminalSettlementStatus;
  outputs: PersistedGenerationOutput[];
}






export async function attachGenerationProviderTask(
  supabase: SupabaseClient,
  params: {
    generationId: string;
    predictionId: string;
  },
): Promise<GenerationProviderTaskAttachStatus> {
  const { data, error } = await supabase.rpc('attach_generation_provider_task', {
    p_generation_id: params.generationId,
    p_prediction_id: params.predictionId,
  });

  if (error || !isRecord(data)) {
    throw new GenerationServiceError(
      supabaseErrorMessage(error, 'Failed to attach provider task to generation.'),
      500,
    );
  }

  const status = typeof data.status === 'string' ? data.status : null;
  if (
    status === 'attached'
    || status === 'already_attached'
    || status === 'already_settled'
    || status === 'prediction_conflict'
  ) {
    return status;
  }

  if (status === 'missing') {
    throw new GenerationServiceError('Generation not found for provider task attach.', 404);
  }

  if (status === 'invalid_request') {
    throw new GenerationServiceError('Invalid provider task attach request.', 400);
  }

  throw new GenerationServiceError('Failed to attach provider task to generation.', 500);
}

const KIE_CREATE_TASK_ENDPOINT = 'https://api.kie.ai/api/v1/jobs/createTask';

/** A provider request ready to send: what a start builds, and what a queued run stores. */
export type PreparedKieTask = {
  endpoint: string;
  body: Record<string, unknown>;
  callbackUrl: string;
  modelId: string | null;
};

function prepareKieTask(
  body: Record<string, unknown>,
  endpoint: string,
  options: { generationId?: string | null; modelId?: string | null },
): PreparedKieTask {
  requireKieGenerationConfiguration();
  // Every start path checks its prompts before holding credits. This repeats
  // the check on the exact payload, so a start path added later cannot send a
  // refused prompt; its caller's catch refunds the hold like any other refusal.
  assertGenerationPromptsAllowed(collectProviderPrompts(body), {
    model: options.modelId,
    hasMediaInputs: providerBodyHasMediaInputs(body),
  });
  const callbackUrl = typeof body.callBackUrl === 'string' && body.callBackUrl.trim()
    ? body.callBackUrl
    : buildKieWebhookCallbackUrl({ generationId: options.generationId });
  return { endpoint, body, callbackUrl, modelId: options.modelId ?? null };
}

/**
 * Asks OpenAI's moderation model about the prompts and pictures of a prepared
 * task (`generation-content-moderation`), after the word gate and before the
 * provider admission. A refusal is the same 422 `prompt_blocked` the word gate
 * throws, which each start's catch refunds; nothing reached the provider.
 *
 * By surface (`generation-safety-surface`): an app's start, and a website start
 * with any file in it, get the full check; a website start from text alone is
 * asked about minors only. When OpenAI cannot answer about the prompts, the task
 * goes ahead on the word gate alone. A picture it could not check refuses the
 * start, since no word gate reads pictures.
 */
async function assertGenerationContentModerated(task: PreparedKieTask): Promise<void> {
  const textOnlyWebStart = currentGenerationSafetySurface() === 'web' && !providerBodyHasMediaInputs(task.body);
  const verdict = await moderateGenerationContent({
    prompts: collectProviderPrompts(task.body),
    imageUrls: textOnlyWebStart ? [] : collectProviderImageUrls(task.body),
    mode: textOnlyWebStart ? 'minors_only' : 'full',
  });
  if (verdict.outcome === 'refused') {
    // Category and model only, like the word gate: the prompt may describe abuse.
    logBackendWarning('generation_content_moderation_refused', {
      category: verdict.category,
      input: verdict.input,
      model: task.modelId,
    });
    throw new GenerationServiceError(GENERATION_PROMPT_BLOCKED_MESSAGE, 422, 'prompt_blocked');
  }
  if (verdict.outcome === 'unchecked' && verdict.reason !== 'not_configured') {
    logBackendWarning('generation_content_moderation_unchecked', {
      reason: verdict.reason,
      textUnchecked: verdict.textUnchecked,
      checkedImages: verdict.checkedImages,
      uncheckedImages: verdict.uncheckedImages,
      model: task.modelId,
    });
    if (verdict.uncheckedImages > 0) {
      throw new GenerationServiceError(GENERATION_PICTURE_UNCHECKED_MESSAGE, 422, 'invalid_input_media');
    }
  }
}

/**
 * Sends a held start to the provider, or queues it when the limits are full.
 *
 * F14: account-wide admission, immediately before the only outbound call that
 * creates provider work. Placed here rather than at the start call sites for
 * the same reason the money-bug fix went into the shared settle helper: a new
 * start path inherits the gate instead of having to remember it.
 *
 * Answers the id the run is followed by. Sent, that is the provider's task,
 * which the caller attaches to the generation as it always has. Queued (a
 * creator's start, inside `withProviderSubmissionQueue`, that the gate has no
 * place for yet), it is the generation's own id: the run's handle until the
 * task exists, which the status checks accept in its place
 * (generation-run-handle.ts). The request is stored for whatever sends the run
 * when its turn comes (generation-submission-queue.ts), which attaches it.
 *
 * Either way the id is set before anything else can fail, which is what each
 * start's catch reads: a run that was sent or queued is alive, and a later
 * error (the attach itself, the input copies) must not refund it. A start
 * that may not be queued is refused as before, a 429 its catch refunds; so is
 * one that finds the queue full.
 */
async function submitOrQueueKieTask(
  generationId: string,
  body: Record<string, unknown>,
  endpoint: string = KIE_CREATE_TASK_ENDPOINT,
  options: { modelId?: string | null } = {},
): Promise<{ runId: string; queued: boolean }> {
  const task = prepareKieTask(body, endpoint, { generationId, modelId: options.modelId });
  // Before the queue as well, so a queued run was checked when it was held.
  await assertGenerationContentModerated(task);
  const verdict = await admitProviderSubmission({ generationId, model: options.modelId });

  if (verdict.allowed) {
    return { runId: await postKieTask(task), queued: false };
  }

  await enqueueProviderSubmission({ generationId, task });
  return { runId: generationId, queued: true };
}

/**
 * The one outbound call that creates provider work. Its caller holds the
 * run's place already: the gate admitted it, at its start or from the queue.
 */
export async function postKieTask(task: PreparedKieTask): Promise<string> {
  const { endpoint, body, callbackUrl } = task;
  const options = { modelId: task.modelId };

  let response: Response;
  try {
    // Attribute the call to the *app* model id, not `body.model`. The latter is
    // the provider's api model id, and the status-poll paths attribute using
    // `generation.model` — mixing the two id spaces in one telemetry column would
    // split a single model's traffic across two keys and break its rates.
    response = await withProviderModel(options.modelId, () => fetchWithProviderTimeout(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${KIE_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ...body, callBackUrl: callbackUrl }),
    }, PROVIDER_TASK_CREATE_TIMEOUT_MS, fetch, 'KIE task creation'));
  } catch (error) {
    if (isProviderFaultFailure(error)) {
      await recordProviderSubmissionOutcome({ success: false });
    }
    throw error;
  }

  // Parsed defensively: an overloaded provider is exactly the case most likely
  // to answer with a non-JSON body, and letting that surface as a SyntaxError
  // would lose both the status code and the Retry-After the breaker needs.
  const data = await response.json().catch(() => null);

  if (!response.ok) {
    const retryAfterSeconds = parseProviderRetryAfterSeconds(response);
    if (isProviderFaultFailure(null, response.status)) {
      await recordProviderSubmissionOutcome({ success: false, retryAfterSeconds });
    }

    // A provider 429 is reported as one. It reaches the user as `provider_busy`
    // ("busy right now, please retry shortly"), which is honest here precisely
    // because this path refunds — unlike the held ambiguous-timeout case, whose
    // copy must never invite a retry.
    if (response.status === 429) {
      throw new GenerationServiceError(
        data?.msg || 'The generation provider is busy right now. Please retry shortly.',
        429,
        'provider_busy',
      );
    }

    // A gateway can accept and forward this non-idempotent POST, then lose the
    // upstream response. In that case 502/504 are outcome-ambiguous in exactly
    // the same way as a socket reset: refunding immediately can fund a second
    // provider task while the first one is still running. Direct provider 500
    // and overload 503 responses remain definitive failures.
    if (response.status === 502 || response.status === 504) {
      throw new AmbiguousProviderSubmissionError(
        data?.msg || `Provider gateway returned HTTP ${response.status} after submission.`,
        response.status,
      );
    }

    throw new Error(data?.msg || 'Provider rejected the request');
  }

  if (isRecord(data) && typeof data.code === 'number' && data.code !== 200) {
    // HTTP 200 carrying a body-level rejection is how Kie reports a validation
    // failure. Deliberately not recorded as a breaker failure: one user's bad
    // input must never open the circuit for everybody.
    throw new Error(typeof data.msg === 'string' && data.msg ? data.msg : 'Provider rejected the request');
  }

  const taskId = isRecord(data) && data.code === 200 && isRecord(data.data)
    && typeof data.data.taskId === 'string' ? data.data.taskId.trim() : '';
  if (!taskId) {
    // A successful HTTP response without a usable creation receipt does not
    // establish rejection. Keep the reservation and request key recoverable
    // through the callback or grace reaper instead of funding another task.
    await recordProviderSubmissionOutcome({ success: false });
    throw new AmbiguousProviderSubmissionError(
      'Provider submission returned an incomplete task receipt.',
      response.status,
    );
  }

  await recordProviderSubmissionOutcome({ success: true });

  return taskId;
}

class AmbiguousProviderSubmissionError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'AmbiguousProviderSubmissionError';
    this.status = status;
  }
}

/** A start the function refused for what its row is: the plain 409 a request answers with, named for a run worker. */
function refusedGenerationStart(message: string, refusal: GenerationStartRefusal) {
  const error = new GenerationServiceError(message, 409);
  markGenerationStartRefusal(error, refusal);
  return error;
}

async function startGenerationRecord(
  supabase: SupabaseClient,
  record: Record<string, unknown>,
  templateContext?: TemplateGenerationContext,
): Promise<{
  generationId: string;
  remainingCredits: number;
  cost: number;
  predictionId?: string;
  idempotentReplay?: boolean;
}> {
  // Every start holds its credits here, so a model the provider retired is refused here, before
  // the hold. A template run quotes at the revision it was published with, where the model is
  // still offered, and would otherwise reach Kie's 410 and a refund on every run. The refusal is
  // the catalog's own, in its class and words: the start routes answer MODEL_UNAVAILABLE as for
  // a model the catalog no longer lists, and a run worker ends the step at once. A plain error
  // that says "unavailable" reads as a provider outage, and a canvas step pinned to a revision
  // that still offered the model waited out the busy window under that note (2026-11-22 review).
  if (typeof record.model === 'string' && isRetiredGenerationModel(record.model)) {
    throw new CatalogError('This model is no longer available.', 'MODEL_UNAVAILABLE', 409);
  }
  // A one-tap template's run (`generation-preset-scope.ts`) records the version it ran and keeps
  // the template's prompt off its row: nothing read from the row later can give it out.
  const presetVersionId = currentGenerationPresetVersionId();
  if (presetVersionId && templateContext) {
    throw new GenerationServiceError('A template step cannot run as a preset.', 500);
  }
  const rpcName = templateContext ? 'start_template_generation' : 'start_generation';
  const rpcArgs = templateContext
    ? {
        p_user_id: record.user_id,
        p_template_run_id: templateContext.runId,
        p_template_run_step_id: templateContext.stepId,
        p_cost: record.cost,
        p_model: record.model,
        p_category: record.category ?? null,
        p_duration: record.duration ?? null,
        p_creation_mode: record.creation_mode ?? null,
        p_source_generation_id: record.source_generation_id ?? null,
        p_client_request_key_hash: record.client_request_key_hash ?? null,
      }
    : {
        p_user_id: record.user_id,
        p_cost: record.cost,
        p_model: record.model,
        p_prompt: presetVersionId ? null : record.prompt ?? null,
        p_category: record.category ?? null,
        p_duration: record.duration ?? null,
        p_creation_mode: record.creation_mode ?? null,
        p_source_generation_id: record.source_generation_id ?? null,
        p_workflow_settings: presetVersionId
          ? withoutPromptSettings(record.workflow_settings)
          : record.workflow_settings ?? null,
        p_client_request_key_hash: record.client_request_key_hash ?? null,
        // Named only for a preset's run, so every other start calls the function as before.
        ...(presetVersionId ? { p_preset_version_id: presetVersionId } : {}),
      };
  const { data, error } = await supabase.rpc(rpcName, rpcArgs);

  if (error || !isRecord(data)) {
    throw new GenerationServiceError(
      supabaseErrorMessage(error, 'Failed to start generation.'),
      500,
    );
  }

  const status = typeof data.status === 'string' ? data.status : null;
  const generationId = typeof data.generation_id === 'string' ? data.generation_id : null;
  const remainingCredits = typeof data.remaining_credits === 'number' ? data.remaining_credits : null;
  const cost = typeof data.cost === 'number' ? data.cost : Number(record.cost ?? 0);
  const predictionId = typeof data.prediction_id === 'string' ? data.prediction_id : null;

  if (status === 'insufficient_credits') {
    throw new GenerationServiceError(`Insufficient credits. This action costs ${cost} credits.`, 402);
  }

  if (status === 'invalid_cost' || status === 'invalid_request') {
    throw new GenerationServiceError('Invalid generation start request.', 400);
  }

  if (status === 'profile_not_found') {
    throw new GenerationServiceError('Could not find a credit profile for this account.', 401);
  }

  if (status === 'invalid_idempotency_key') {
    throw new GenerationServiceError('Generation idempotency key is invalid.', 400);
  }

  if (status === 'template_context_not_found') {
    throw new GenerationServiceError('Template generation context was not found.', 404);
  }

  if (status === 'invalid_template_context') {
    throw refusedGenerationStart('Template generation context is invalid.', status);
  }

  if (status === 'template_step_already_started') {
    throw refusedGenerationStart('This template step has already started.', status);
  }

  if (status === 'in_progress') {
    const inProgress = new GenerationServiceError(
      'A generation with this idempotency key is already starting. Retry shortly.',
      409,
    );
    // The one 409 here whose generation is still alive. A run worker that
    // repeated its own start takes that generation back.
    if (generationId) markGenerationStartInProgress(inProgress, generationId);
    throw inProgress;
  }

  if (status === 'key_already_used') {
    throw refusedGenerationStart(
      'This idempotency key was already used by a failed generation start. Retry with a new key.',
      status,
    );
  }

  if (status === 'already_started') {
    if (!generationId || !predictionId || typeof remainingCredits !== 'number') {
      throw new GenerationServiceError('Failed to replay generation start.', 500);
    }

    return {
      generationId,
      predictionId,
      remainingCredits,
      cost,
      idempotentReplay: true,
    };
  }

  if (status !== 'started' || !generationId || typeof remainingCredits !== 'number') {
    throw new GenerationServiceError('Failed to start generation.', 500);
  }

  await recordRemixSourcePost(supabase, generationId, record);

  return {
    generationId,
    remainingCredits,
    cost,
  };
}

/**
 * The post a remix was started through, written on the run once it is made
 * (`generations.remix_source_post_id`, migration 20261222231553). A run records the creation it
 * came from; a post of several creations links none itself, so without this its remixes were
 * counted, announced and credited on the creation's own post, or on none. The database keeps the
 * post only where it holds the run's source as one of its creations and is shown, and then makes
 * it the run's credit and the post its finished remix is counted on; any other post (a single
 * creation's, which the credit finds by itself) is stored as nothing.
 *
 * Never fails a start: the credits are held and the run is made by now. A write that does not
 * land leaves the run credited as a run with no post named is.
 */
async function recordRemixSourcePost(supabase: SupabaseClient, generationId: string, record: Record<string, unknown>) {
  const postId = typeof record.remix_source_post_id === 'string' ? record.remix_source_post_id : null;
  if (!postId || typeof record.source_generation_id !== 'string') return;
  try {
    const { error } = await supabase.from('generations').update({ remix_source_post_id: postId }).eq('id', generationId);
    if (error) logBackendError('failed_to_record_remix_source_post', { error, generationId });
  } catch (error) {
    logBackendError('failed_to_record_remix_source_post', { error, generationId });
  }
}

export async function markGenerationProviderStarted(
  supabase: SupabaseClient,
  generationId: string,
  predictionId: string,
) {
  let lastError: unknown = null;
  let lastStatus: GenerationProviderTaskAttachStatus | null = null;

  for (let attempt = 1; attempt <= PROVIDER_TASK_ATTACH_ATTEMPTS; attempt += 1) {
    try {
      const status = await attachGenerationProviderTask(supabase, { generationId, predictionId });
      if (status === 'attached' || status === 'already_attached') {
        return;
      }

      lastStatus = status;
      break;
    } catch (error) {
      lastError = error;
    }
  }

  logBackendError('generation_provider_task_attach_failed', {
    generationId,
    predictionId,
    attempts: PROVIDER_TASK_ATTACH_ATTEMPTS,
    status: lastStatus,
    error: supabaseErrorMessage(lastError, 'Failed to attach provider task to generation.'),
  });
  throw new GenerationServiceError('Failed to attach provider task to generation.', 500);
}

/**
 * What a start settlement answers when asking again would change nothing.
 * `provider_task_attached` is a generation a callback has given a task in the
 * meantime: the provider is running it, and its hold stands.
 * `already_succeeded` has delivered. `missing` and `profile_not_found` are a
 * row or an account that is gone, and the hold with it. The last two are a
 * call that was wrong to begin with.
 */
const FINAL_START_SETTLEMENT_REFUSALS = new Set([
  'provider_task_attached',
  'already_succeeded',
  'missing',
  'profile_not_found',
  'invalid_request',
  'invalid_template_context',
]);

type RefusedStartSettlement = {
  /** The hold is released, by this call or by something before it. */
  settled: boolean;
  /** This call released the hold itself. */
  releasedHold: boolean;
  /** What the database answered last, when it answered. */
  status: string | null;
  attempts: number;
  /** What the last try met in place of an answer. */
  error: unknown;
};

/**
 * Returns the credits of a start the provider refused. `settle` is one call
 * of the start's settlement function, and is made again while the database
 * gives no answer.
 *
 * Both settlement functions lock the generation and return its credits only
 * while the row says they are still held, so a repeated call cannot refund
 * twice: it answers `already_failed`. On a first try that is a row something
 * else had refunded. After a try that got no answer it is this call's own
 * refund, written by the try whose answer was lost, and it counts as released
 * here: a run worker announces the failure from that.
 *
 * Never throws. The caller is about to rethrow the error that refused the
 * start, and a failed settlement must not take its place.
 */
async function settleRefusedGenerationStart(
  generationId: string,
  settle: () => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<RefusedStartSettlement> {
  let status: string | null = null;
  let error: unknown = null;
  let unanswered = false;

  for (let attempt = 1; attempt <= START_FAILURE_SETTLEMENT_ATTEMPTS; attempt += 1) {
    status = null;
    error = null;
    try {
      const result = await settle();
      if (result.error) {
        error = result.error;
      } else {
        status = isRecord(result.data) && typeof result.data.status === 'string' ? result.data.status : null;
      }
    } catch (settlementError) {
      error = settlementError;
    }

    if (status === 'failed' || status === 'already_failed') {
      if (attempt > 1) {
        logBackendWarning('generation_start_failure_settlement_retried', {
          generationId,
          attempts: attempt,
          settlementStatus: status,
        });
      }
      return { settled: true, releasedHold: status === 'failed' || unanswered, status, attempts: attempt, error: null };
    }

    if (status !== null && FINAL_START_SETTLEMENT_REFUSALS.has(status)) {
      return { settled: false, releasedHold: false, status, attempts: attempt, error: null };
    }

    // No answer, or one nobody knows: the write may have landed all the same.
    unanswered = true;
  }

  return { settled: false, releasedHold: false, status, attempts: START_FAILURE_SETTLEMENT_ATTEMPTS, error };
}

async function settleTemplateGenerationStartFailureQuietly(params: {
  creditSupabase: SupabaseClient;
  error: unknown;
  generationId: string;
  model: string;
  templateContext: TemplateGenerationContext;
  userId: string;
  cost: number;
}) {
  if (
    params.error instanceof AmbiguousProviderSubmissionError
    || isExternalServiceTimeoutError(params.error)
    || isExternalServiceNetworkError(params.error)
  ) {
    const hold = await holdAmbiguousGenerationSubmission({
      creditSupabase: params.creditSupabase,
      generationId: params.generationId,
      userId: params.userId,
      cost: params.cost,
    });
    if (hold !== 'settled') {
      markHeldProviderSubmission(params.error, params.generationId, { confirmed: hold === 'reserved' });
    }
    return;
  }

  const failure = getPublicGenerationStartFailure(params.error);
  const logEntry = {
    generationId: params.generationId,
    templateRunId: params.templateContext.runId,
    templateRunStepId: params.templateContext.stepId,
    model: params.model,
    failureCode: failure.code,
    ...generationStartDiagnostic(params.error),
  };

  const settlement = await settleRefusedGenerationStart(params.generationId, () => (
    params.creditSupabase.rpc('settle_template_generation_start_failed', {
      p_generation_id: params.generationId,
      p_error_message: failure.message,
    })
  ));
  if (settlement.releasedHold) markRefundedGenerationStart(params.error, params.generationId);
  if (settlement.settled) {
    logBackendError(TEMPLATE_START_FAILED_EVENT, { ...logEntry, settlement: settlement.status });
    return;
  }

  // Every settlement failure now reports the same way. This used to branch on
  // a missing RPC (PGRST202/42883) and fall back to `refund_credits` — an
  // unguarded primitive that credited an arbitrary user an arbitrary amount
  // with no idempotency key and no source row, the only function left that
  // could mint credits from nothing. The branch was rolling-deploy
  // compatibility for a database older than the code, which
  // production-release.yml makes impossible: it migrates, then stages, then
  // promotes, so the database is never behind. The RPC has been live since
  // 20260711201026.
  logBackendError(TEMPLATE_START_FAILED_EVENT, {
    ...logEntry,
    settlement: 'failed',
    settlementStatus: settlement.status,
    attempts: settlement.attempts,
    settlementError: supabaseErrorMessage(
      settlement.error,
      `Unexpected settlement status: ${String(settlement.status)}`,
    ),
  });
}

/**
 * Hold an ambiguous submission instead of refunding it.
 *
 * Task creation times out at 30s with no retry, so a timeout leaves
 * `predictionId` undefined exactly as a definitive provider rejection does --
 * but Kie may have accepted the task. Refunding here loses the money twice:
 * once on the refund, and again on the output the provider will still bill for
 * and whose callback we would then discard as already-settled.
 *
 * Holding needs no new recovery mechanism, because the row keeps the shape both
 * existing paths already match. A callback attaches through
 * `attach_generation_provider_task` and rescues the generation; if none arrives,
 * `reapStalledGenerations` settles it after its 45-minute window. That window is
 * deliberately the *only* clock on this row -- a second timer would give one
 * credit hold two owners racing to write the terminal state.
 */
type AmbiguousSubmissionHold =
  /** Held or already running: skip the refund, and the credits really are reserved. */
  | 'reserved'
  /** Something else already settled this row: skip the refund, but say nothing about reserved credits. */
  | 'settled'
  /** The marker is unconfirmed; preserve the existing reservation for recovery. */
  | 'unrecorded';

async function holdAmbiguousGenerationSubmission(params: {
  creditSupabase: SupabaseClient;
  generationId: string;
  userId: string;
  cost: number;
}): Promise<AmbiguousSubmissionHold> {
  // Marking is idempotent. A lost response may follow a committed write, so
  // retry it before deciding how much state we can confirm to the caller.
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const { data, error } = await params.creditSupabase.rpc('mark_generation_submission_unknown', {
        p_generation_id: params.generationId,
      });
      if (error) throw error;
      const status = isRecord(data) && typeof data.status === 'string' ? data.status : null;

      if (status === 'held' || status === 'already_marked' || status === 'provider_task_attached') {
        logBackendWarning('generation_submission_unknown_held', {
          generationId: params.generationId,
          userId: params.userId,
          cost: params.cost,
          mark: status,
        });
        return 'reserved';
      }

      // A callback/reaper may already have settled or removed the generation.
      // Do not claim a hold or initiate another refund from this stale request.
      if (status === 'already_settled' || status === 'missing') {
        logBackendWarning('generation_submission_unknown_superseded', {
          generationId: params.generationId,
          mark: status,
        });
        return 'settled';
      }
      throw new Error(`Unexpected submission-unknown mark status: ${String(status)}`);
    } catch (markError) {
      if (attempt < 3) continue;
      logBackendError('generation_submission_unknown_mark_failed', {
        generationId: params.generationId,
        attempts: attempt,
        error: supabaseErrorMessage(markError, 'Failed to mark an ambiguous provider submission.'),
      });
    }
  }
  // Reservation already succeeded before the provider request. An unavailable
  // marker cannot prove rejection or justify a refund. Keep callback admission
  // and the request key intact; the existing grace reaper also sees unmarked
  // pending rows. The public response must not assert a confirmed credit state.
  return 'unrecorded';
}

export async function settleGenerationStartFailureQuietly(params: {
  creditSupabase: SupabaseClient;
  error: unknown;
  generationId: string;
  userId: string;
  cost: number;
}) {
  // Preserve ambiguous submissions; explicit rejection follows the existing
  // immediate-refund path below.
  if (
    params.error instanceof AmbiguousProviderSubmissionError
    || isExternalServiceTimeoutError(params.error)
    || isExternalServiceNetworkError(params.error)
  ) {
    const hold = await holdAmbiguousGenerationSubmission({
      creditSupabase: params.creditSupabase,
      generationId: params.generationId,
      userId: params.userId,
      cost: params.cost,
    });

    if (hold !== 'settled') {
      markHeldProviderSubmission(params.error, params.generationId, { confirmed: hold === 'reserved' });
    }
    return;
  }

  const failure = getPublicGenerationStartFailure(params.error);
  // The atomic settlement RPC is deployed everywhere; it refunds and marks
  // the generation in one statement, so no manual refund fallback remains.
  const settlement = await settleRefusedGenerationStart(params.generationId, () => (
    params.creditSupabase.rpc('settle_generation_start_failed', {
      p_generation_id: params.generationId,
      p_error_message: failure.message,
    })
  ));
  if (settlement.releasedHold) markRefundedGenerationStart(params.error, params.generationId);
  if (settlement.settled) return;

  logBackendError('generation_start_failure_settlement_failed', {
    generationId: params.generationId,
    settlementStatus: settlement.status,
    attempts: settlement.attempts,
    error: supabaseErrorMessage(settlement.error, 'Unexpected generation start settlement status.'),
  });
}

/**
 * Holds a prompt as written to the most a start takes before it asks the model's own
 * rule (`startPromptMaxLength`): GENERATION_PROMPT_MAX_LENGTH, which every model whose
 * provider documents no limit has taken, or GENERATION_PROMPT_CEILING for a model whose
 * provider takes more, whose rule then holds the prompt as sent to its own figure
 * (assertProviderPromptAccepted). It stops unbounded payloads reaching the provider and
 * the database. Motion is held to MOTION_PROMPT_MAX_LENGTH, the provider's own cap,
 * which it would otherwise refuse only after the credits were held. A prompt that may be
 * blank (a motion prompt, the single-shot prompt a multi-shot run still carries) is held
 * to its limit here; `shotIndex` names the shot whose prompt is over it.
 */
function assertPromptWithinLimit(
  prompt: string,
  { shotIndex, maxLength = GENERATION_PROMPT_MAX_LENGTH }: { shotIndex?: number; maxLength?: number } = {},
): void {
  if (prompt.trim().length <= maxLength) return;
  const limit = `support up to ${maxLength} characters.`;
  throw new GenerationServiceError(
    shotIndex === undefined ? `Prompts ${limit}` : `Shot ${shotIndex + 1}: prompts ${limit}`,
    400
  );
}

/**
 * Holds the prompts a run sends to the provider's own limits for its model
 * (provider-input-limits): the prompt as sent, with the legend that names its
 * pictures, and each shot. Kie refuses a longer or shorter one only after the
 * start has held the run's credits, so every start asks this before its hold.
 * Both refusals carry `provider_input_refused`, so a run step can say them in
 * their own words where POST /api/generations does.
 */
function assertProviderPromptAccepted(modelId: string, run: ProviderPromptRun): void {
  const violation = providerPromptViolation(modelId, run);
  if (violation) throw new GenerationServiceError(violation, 400, PROVIDER_INPUT_REFUSED);
}

/** Holds a run's reference clips and tracks, where their lengths are known, to the provider's shortest. */
function assertReferenceMediaLongEnough(modelId: string, media: readonly ReferenceMediaLength[]): void {
  const violation = referenceMediaLengthViolation(modelId, media);
  if (violation) throw new GenerationServiceError(violation, 400, PROVIDER_INPUT_REFUSED);
}

/** Where a track travels in a built Kie request: a place in `reference_audio_urls`, or Wan 2.7's one `reference_voice`. */
type ProviderTrackPlace = { field: 'reference_audio_urls'; index: number } | { field: 'reference_voice' };

/** A run's track converted for its provider, with each place the track takes in the request. */
type ConvertedProviderTrack = { wav: Buffer; places: ProviderTrackPlace[] };

/** The tracks of a built Kie request that go as links, with the place each takes and which of the run's tracks it is. */
function providerTrackLinks(input: Record<string, unknown>): Array<{ link: string; place: ProviderTrackPlace; track: number }> {
  const links: Array<{ link: string; place: ProviderTrackPlace; track: number }> = (
    Array.isArray(input.reference_audio_urls) ? input.reference_audio_urls : []
  ).flatMap((link, index) => (
    typeof link === 'string' ? [{ link, place: { field: 'reference_audio_urls' as const, index }, track: index }] : []
  ));
  if (typeof input.reference_voice === 'string') {
    links.push({ link: input.reference_voice, place: { field: 'reference_voice' }, track: 0 });
  }
  return links;
}

function referenceTrackNotPreparedError(modelName: string): GenerationServiceError {
  return new GenerationServiceError(
    `We could not prepare your audio track for ${modelName}. Try again in a moment. No credits were used.`,
    503,
    'provider_unavailable',
  );
}

/**
 * Converts each track of a built Kie request that the model's provider would refuse to a WAV:
 * one whose link's extension it does not take (provider-input-limits), or whose bytes are not
 * the container that extension names (AAC behind `.mp3`), which only reading the track tells
 * (`convertReferenceTrackIfRefused`). After every check the start makes and before the hold,
 * since Kie refused such a track only after the hold and the run failed after Generate. A
 * prepared Seedance asset goes by its id, which is no link, and is never read. A track that
 * cannot be converted refuses the start in words that name it, which the creators and a canvas
 * step say as they are; a failure that is not the track's is worth retrying. The copies are
 * stored once the run is held (`storeProviderTrackCopies`), so a start refused at the hold keeps
 * nothing.
 */
async function convertRefusedProviderTracks(params: {
  supabase: SupabaseClient;
  userId: string;
  model: VideoModelId;
  modelName: string;
  input: Record<string, unknown>;
  /** What the creator calls each of the run's tracks, in order. */
  labels: ReadonlyArray<string | null | undefined>;
}): Promise<ConvertedProviderTrack[]> {
  const formats = providerReferenceTrackFormats(params.model);
  if (!formats) return [];
  const fetched = providerTrackLinks(params.input).filter(({ link }) => referenceTrackLinkExtension(link) !== null);
  if (fetched.length === 0) return [];

  // Loaded only by a run that sends its provider a track link, each of which is read: it
  // reaches ffmpeg, and sharp beside it.
  const { convertReferenceTrackIfRefused, ReferenceTrackUnreadableError } = await import('@/lib/reference-track-conversion');
  // Each link is read once: null for a track that goes as it is.
  const copies = new Map<string, ConvertedProviderTrack | null>();
  // One at a time, as the media sweeps run ffmpeg (media-preview-repair): concurrent encoders
  // contend for the function's one or two cores.
  for (const { link, place, track } of fetched) {
    if (copies.has(link)) {
      copies.get(link)?.places.push(place);
      continue;
    }
    try {
      const wav = await convertReferenceTrackIfRefused({ supabase: params.supabase, userId: params.userId, link, formats });
      copies.set(link, wav ? { wav, places: [place] } : null);
    } catch (error) {
      if (!(error instanceof ReferenceTrackUnreadableError)) {
        logBackendError('reference_track_conversion_failed', { modelId: params.model, error });
        throw referenceTrackNotPreparedError(params.modelName);
      }
      logBackendWarning('reference_track_unreadable', { modelId: params.model, error });
      const label = params.labels[track]?.trim();
      throw new GenerationServiceError(
        error.tooLong
          ? `${label || 'One of your audio tracks'} is too long for ${params.modelName}. Use a shorter track. No credits were used.`
          : `We could not convert ${label || 'one of your audio tracks'} for ${params.modelName}. Add it again as an MP3 or WAV file. No credits were used.`,
        400,
        PROVIDER_INPUT_REFUSED,
      );
    }
  }
  return [...copies.values()].filter((copy): copy is ConvertedProviderTrack => copy !== null);
}

/**
 * A held run's converted track that could not be stored. Not a GenerationServiceError, whose words
 * reach the creator as they are: after the hold, the start's settlement decides what they are told,
 * and they hear that no credits were used only once it has returned the hold. Its status reads as a
 * provider outage, worth retrying (getPublicGenerationStartFailure). Never a network error, which
 * the settlement would take for a request Kie may have received.
 */
class ProviderTrackCopyError extends Error {
  readonly status = 503;

  constructor(cause: unknown) {
    super(`A converted track could not be stored for the provider: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = 'ProviderTrackCopyError';
  }
}

/**
 * Stores a held run's converted tracks in its folder and points the request at them, telling
 * `stored` each file's path. A failure here comes after the hold, so the start returns it.
 */
async function storeProviderTrackCopies(params: {
  supabase: SupabaseClient;
  userId: string;
  generationId: string;
  model: VideoModelId;
  input: Record<string, unknown>;
  copies: ConvertedProviderTrack[];
  stored: string[];
}): Promise<void> {
  if (params.copies.length === 0) return;
  const { storeConvertedReferenceTrack } = await import('@/lib/reference-track-conversion');
  // A new list: the request's may be the very array the run keeps its creator's tracks from.
  const audioUrls = Array.isArray(params.input.reference_audio_urls) ? [...params.input.reference_audio_urls] : null;
  for (const [index, copy] of params.copies.entries()) {
    let link: string;
    try {
      link = await storeConvertedReferenceTrack({
        supabase: params.supabase,
        userId: params.userId,
        generationId: params.generationId,
        index,
        wav: copy.wav,
        onStored: (filePath) => params.stored.push(filePath),
      });
    } catch (error) {
      logBackendError('reference_track_copy_not_stored', { modelId: params.model, generationId: params.generationId, error });
      throw new ProviderTrackCopyError(error);
    }
    for (const place of copy.places) {
      if (place.field === 'reference_voice') params.input.reference_voice = link;
      else if (audioUrls) audioUrls[place.index] = link;
    }
  }
  if (audioUrls) params.input.reference_audio_urls = audioUrls;
}

/**
 * The prompt trimmed, refused when it is empty or longer than `maxLength`: the shared
 * limit unless the start passes its model's (`startPromptMaxLength`).
 */
export function trimPrompt(
  prompt: string,
  errorMessage: string,
  { maxLength = GENERATION_PROMPT_MAX_LENGTH }: { maxLength?: number } = {},
): string {
  const trimmed = prompt.trim();
  if (!trimmed) {
    throw new GenerationServiceError(errorMessage, 400);
  }

  assertPromptWithinLimit(trimmed, { maxLength });
  return trimmed;
}

/**
 * Refuses prompts that ask for nudity, undressing, see-through clothing, sexual
 * content, or anything sexual involving a minor (`generation-prompt-safety`).
 * Start paths call it before any credit hold or provider call, so a refusal
 * costs the user and Magic Booklet nothing. Which categories refuse depends on
 * the surface (`generation-safety-surface`): all five for an app's start and a
 * website start with a file in it, `minor_sexualization` alone for a website
 * start from text.
 */
function assertGenerationPromptsAllowed(
  prompts: ReadonlyArray<string | null | undefined>,
  context: { userId?: string | null; model?: string | null; hasMediaInputs?: boolean },
): void {
  const category = getGenerationPromptSafetyViolation(prompts);
  if (!category) return;
  // The website's start from text alone may ask for anything but what concerns
  // a minor. The start paths check before the payload exists, so they pass no
  // `hasMediaInputs`; the payload check in `prepareKieTask` knows, and refuses a
  // website start with a file in it as it refuses an app's.
  if (
    category !== 'minor_sexualization'
    && currentGenerationSafetySurface() === 'web'
    && context.hasMediaInputs !== true
  ) return;
  // Category and account only: the prompt itself may describe abuse and is
  // not copied into logs.
  logBackendWarning('generation_prompt_blocked', {
    category,
    userId: context.userId ?? null,
    model: context.model ?? null,
  });
  throw new GenerationServiceError(GENERATION_PROMPT_BLOCKED_MESSAGE, 422, 'prompt_blocked');
}

function assertGenerationRequest(condition: unknown, message: string, status = 400): asserts condition {
  if (!condition) {
    throw new GenerationServiceError(message, status);
  }
}


function normalizeMediaUrlList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((url): url is string => typeof url === 'string' && url.length > 0);
}

function normalizeReferenceHandle(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');

  if (!normalized) {
    return null;
  }

  const handle = `@${normalized}`;
  return isValidElementHandle(handle) ? handle : null;
}

function normalizeReferenceImageInputs(value: ReferenceImageInput[] | undefined) {
  return (value || [])
    .map((reference, index) => {
      if (!reference || typeof reference !== 'object') {
        return null;
      }

      const url = typeof reference.url === 'string' ? reference.url.trim() : '';
      if (!url) {
        return null;
      }

      return {
        url,
        handle: normalizeReferenceHandle(reference.handle),
        displayName: normalizeElementDisplayName(reference.displayName, index + 1),
        storagePath: typeof reference.storagePath === 'string' ? reference.storagePath : null,
        sourceGenerationId:
          typeof reference.sourceGenerationId === 'string'
            ? reference.sourceGenerationId
            : null,
      };
    })
    .filter((reference): reference is {
      url: string;
      handle: string | null;
      displayName: string;
      storagePath: string | null;
      sourceGenerationId: string | null;
    } => Boolean(reference));
}

/**
 * Kling 3.0's clips, each under the handle Kie is sent it by (Kling reads no plain clip
 * link), named as the creators name theirs (`assignElementHandles`): a clip keeps a handle
 * no clip before it holds, and every other clip gets one made from its name. A clip may
 * come without one: an installed app sends a clip carried over from a model whose clips
 * take none as `handle: null`.
 *
 * A made handle is never one the run's words mention. In a remix of a run kept before
 * clips had handles, the words still name the source's, and a made handle that took one
 * would bind that mention to a clip it never meant; the start refuses the mention as
 * unknown instead, before anything is held, as the app holds it (`withClipHandles`, #599).
 */
function normalizeKlingVideoElementInputs(
  value: KlingVideoElementInput[] | undefined,
  mentionedHandles: Iterable<string>,
) {
  const clips = (value || []).flatMap((element) => (
    element && typeof element === 'object' && typeof element.url === 'string' && element.url.trim()
      ? [{
          element,
          displayName: typeof element.displayName === 'string' ? element.displayName : null,
          // Read leniently, as before: "@Lead" or "lead" is sent as "@lead".
          handle: normalizeReferenceHandle(element.handle),
        }]
      : []
  ));

  return assignElementHandles(clips, mentionedHandles).map(({ element, displayName, handle }) => ({
    id: typeof element.id === 'string' && element.id.trim() ? element.id : null,
    url: element.url.trim(),
    handle,
    displayName,
    storagePath: typeof element.storagePath === 'string' ? element.storagePath : null,
    sourceGenerationId:
      typeof element.sourceGenerationId === 'string'
        ? element.sourceGenerationId
        : null,
    durationSeconds:
      typeof element.durationSeconds === 'number' && Number.isFinite(element.durationSeconds)
        ? element.durationSeconds
        : null,
  }));
}

const KLING_SUBJECT_MIN_IMAGES = 2;
const KLING_SUBJECT_MAX_IMAGES = 4;
const KLING_SUBJECT_MAX_COUNT = 3;

function normalizeKlingSubjectInputs(value: KlingSubjectInput[] | undefined) {
  const usedHandles = new Set<string>();

  return (value || [])
    .map((subject, index) => {
      if (!subject || typeof subject !== 'object') {
        return null;
      }

      const images = Array.isArray(subject.images)
        ? subject.images
          .map((image) => ({
            url: typeof image?.url === 'string' ? image.url.trim() : '',
            storagePath: typeof image?.storagePath === 'string' ? image.storagePath : null,
          }))
          .filter((image) => image.url.length > 0)
        : [];
      if (images.length === 0) {
        return null;
      }

      const displayName = normalizeElementDisplayName(
        typeof subject.displayName === 'string' ? subject.displayName : undefined,
        index + 1
      );
      const normalizedHandle = normalizeReferenceHandle(subject.handle);
      const handle = normalizedHandle && !usedHandles.has(normalizedHandle)
        ? normalizedHandle
        : buildElementHandle(displayName, usedHandles, index + 1);

      if (normalizedHandle && handle === normalizedHandle) {
        usedHandles.add(handle);
      }

      const description = typeof subject.description === 'string' && subject.description.trim()
        ? subject.description.trim()
        : displayName;

      return {
        id: typeof subject.id === 'string' && subject.id.trim() ? subject.id : null,
        handle,
        displayName,
        description,
        images,
      };
    })
    .filter((subject): subject is {
      id: string | null;
      handle: string;
      displayName: string;
      description: string;
      images: Array<{ url: string; storagePath: string | null }>;
    } => Boolean(subject));
}

// Seedance/Kling reference slots accept provider-issued asset handles instead
// of URLs. These opaque tokens contain no scheme or path separators, so they
// cannot address a network host.
const PROVIDER_ASSET_HANDLE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/;

/**
 * The id of each prepared Seedance asset, keyed by the file it was prepared
 * from. Keyed by file rather than by place, so an asset only ever stands in
 * for its own file: callers that already send the id where the link was find
 * nothing to swap, and a list that skipped an entry cannot shift an id onto
 * the wrong reference.
 */
function preparedSeedanceAssetIds(assets: SeedanceAssetCollections | null | undefined): Map<string, string> {
  const ids = new Map<string, string>();
  for (const asset of [...(assets?.images ?? []), ...(assets?.videos ?? []), ...(assets?.audios ?? [])]) {
    const sourceUrl = typeof asset?.sourceUrl === 'string' ? asset.sourceUrl.trim() : '';
    // With no link given, the shared rule answers with the id of an active asset only.
    const assetId = getPreferredSeedanceReferenceValue(null, asset);
    if (sourceUrl && assetId) ids.set(sourceUrl, assetId);
  }
  return ids;
}

/** Each prepared Seedance asset's id, with the file it stands in for: `preparedSeedanceAssetIds` turned round. */
function preparedSeedanceAssetSources(assets: SeedanceAssetCollections | null | undefined): Map<string, string> {
  return new Map([...preparedSeedanceAssetIds(assets)].map(([sourceUrl, assetId]) => [assetId, sourceUrl]));
}

/** The provider asset handles a Seedance 2 request sends, wherever a file goes. */
function seedanceAssetIdsSent(input: Record<string, unknown>): string[] {
  const values = [
    input.first_frame_url,
    input.last_frame_url,
    ...[input.reference_image_urls, input.reference_video_urls, input.reference_audio_urls]
      .flatMap((list) => (Array.isArray(list) ? list : [])),
  ];
  return values.filter((value): value is string => typeof value === 'string' && PROVIDER_ASSET_HANDLE_PATTERN.test(value.trim()))
    .map((value) => value.trim());
}

function getConfiguredSupabaseOrigin(): string | null {
  const configured = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  if (!configured) return null;
  try {
    return new URL(configured).origin;
  } catch {
    return null;
  }
}

/**
 * Guards every media reference forwarded to the paid generation provider.
 * Allowed shapes:
 * - storage paths and Supabase storage-object URLs (resolved via own storage),
 * - `uploads/` and private template storage paths,
 * - URLs on the app's own Supabase origin (signed upload URLs),
 * - remote URLs whose host passes the media-import allowlist,
 * - bare provider asset handles (Seedance/Kling reference ids).
 * Anything else — arbitrary third-party URLs in particular — is rejected.
 */
function isAllowedGenerationMediaSource(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;

  if (getCanonicalStoredMediaLocation(trimmed)) return true;
  if (getCanonicalStoredMediaLocation(trimmed, {
    allowedBuckets: ['template_inputs', 'template_assets'],
  })) return true;

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      if (new URL(trimmed).origin === getConfiguredSupabaseOrigin()) return true;
    } catch {
      return false;
    }
    return isAllowlistedRemoteMediaUrl(trimmed);
  }

  return PROVIDER_ASSET_HANDLE_PATTERN.test(trimmed);
}

function assertAllowedGenerationMediaSource(value: string): string {
  if (!isAllowedGenerationMediaSource(value)) {
    throw new GenerationServiceError(
      'Media references must come from your uploads, your generations, or a supported media source.',
      400
    );
  }

  return value;
}

/**
 * Whether `source` is one of the caller's own staged uploads that storage no
 * longer holds. The reclaim sweep deletes a staged upload two days after a run
 * consumes it (media-upload-reclaim), while a draft can keep its path for
 * longer; told only that the file is not theirs, the creator has no way to
 * see that adding it again is the fix. A storage error is not an answer, so
 * it leaves the caller's usual refusal in place.
 */
async function isMissingOwnUpload(
  supabase: SupabaseClient,
  source: string,
  userId: string,
): Promise<boolean> {
  const location = getUserOwnedStoredMediaLocation(source, userId, { allowedBuckets: ['uploads'] });
  if (!location) return false;
  try {
    const { data: exists } = await supabase.storage.from(location.bucket).exists(location.filePath);
    return exists === false;
  } catch {
    return false;
  }
}

export interface GenerationMediaSourceOptions {
  templateAssetScope?: {
    templateId: string;
    templateVersionId: string | null;
  };
  /**
   * Links this start already resolved for the same caller, by the reference as
   * sent: a clip or track a run is priced by was resolved to measure it
   * (`resolveBillableInputDurations`), and is started on that same link rather
   * than resolved, and for someone else's result checked, a second time.
   */
  resolved?: ReadonlyMap<string, string>;
  /**
   * The start's reads of its caller's unlocks (`createRecipeCopyReads`), shared by all its
   * references: a remix restoring several of a recipe's copies reads its unlock once per start.
   */
  recipeCopyReads?: RecipeCopyReads;
  /**
   * The post the start says it came from (`readSourcePostId` of the request's `sourcePostId`),
   * the same for all its references: the key to another creator's file where its creation is
   * shared by link (`importSharedGenerationInputMedia`, `resolveRemixResultMedia`). A start that
   * names none, as a workflow's or a template's, is handed no such file.
   */
  sourcePostId?: string | null;
}

export async function resolveGenerationMediaSource(
  supabase: SupabaseClient,
  url: string,
  userId: string,
  options: GenerationMediaSourceOptions = {},
): Promise<string> {
  const alreadyResolved = options.resolved?.get(url);
  if (alreadyResolved) return alreadyResolved;
  const source = assertAllowedGenerationMediaSource(url);

  // Provider asset handles are opaque identifiers, not storage paths or URLs.
  if (PROVIDER_ASSET_HANDLE_PATTERN.test(source)) return source;

  const templateAsset = getCanonicalStoredMediaLocation(source, {
    allowedBuckets: ['template_assets'],
  });
  if (templateAsset) {
    const scope = options.templateAssetScope;
    if (!scope) {
      throw new GenerationServiceError(
        'Template catalog assets can only be used by a template run.',
        400,
      );
    }
    const requiredPrefix = scope.templateVersionId
      ? `${scope.templateId}/${scope.templateVersionId}/`
      : `${scope.templateId}/`;
    if (!templateAsset.filePath.startsWith(requiredPrefix)) {
      throw new GenerationServiceError(
        'Template media references must belong to the active template version.',
        400,
      );
    }
    const { data, error } = await supabase.storage
      .from(templateAsset.bucket)
      .createSignedUrl(templateAsset.filePath, 3600);
    if (error || !data?.signedUrl) {
      throw new GenerationServiceError('Failed to resolve the template media reference.', 500);
    }
    return data.signedUrl;
  }

  // A recipe file the caller holds (a bought recipe's copy, a start's import of one, or a kept input
  // of theirs marked as one) is theirs to use only while the unlock still says so: each use reads it
  // again and imports the copy anew (`reuseRecipeFile`). Signed as their own file, a refund since the
  // remix ended nothing (2026-11-03 re-review). A block since does not end it (owner, 2026-11-06: what
  // was bought stays usable), nor does its post's "Allow remixes" off.
  const recipeFile = await reuseRecipeFile({ source, viewerUserId: userId, reads: options.recipeCopyReads });
  if (recipeFile?.outcome === 'imported') return recipeFile.signedUrl;
  // Retryable, and said of the recipe: only a recipe file gets here, never a creator's own upload whose
  // kept row could not be read, which the path leaves to the start (2026-11-04 re-review).
  if (recipeFile?.outcome === 'failed') {
    throw new GenerationServiceError('We could not prepare a file from a recipe you unlocked. Please try again.', 500);
  }
  if (recipeFile?.outcome === 'not-eligible') {
    throw new GenerationServiceError('Media references must belong to the authenticated user.', 400);
  }

  const resolved = await resolveOwnedStoredMediaUrl(supabase, source, userId);
  if (!resolved) {
    if (await isMissingOwnUpload(supabase, source, userId)) {
      throw new GenerationServiceError(
        'This reference upload has expired. Add it again.',
        400,
        'invalid_input_media',
      );
    }
    // A remix (or an unlocked recipe) hands the caller the original creator's
    // shared input media, whose path fails the ownership check above. Import a
    // caller-owned copy when that sharing is authorized — decided server-side
    // from the storage path, never from the client's signed URL. A remix also
    // offers the original's own result as a reference, answered with a link to
    // it under the same gate as the remix source's.
    // A remix of an unlocked recipe restores the inputs the recipe holds copies of, which are the
    // seller's files: those were imported above, once the unlock was read again (`reuseRecipeFile`).
    const imported = await importSharedGenerationInputMedia({
      source,
      viewerUserId: userId,
      sourcePostId: options.sourcePostId ?? null,
    });
    if (imported.outcome === 'imported') {
      return imported.signedUrl;
    }
    const remixResult = imported.outcome === 'not-eligible'
      ? await resolveRemixResultMedia({ source, viewerUserId: userId, sourcePostId: options.sourcePostId ?? null })
      : imported;
    if (remixResult.outcome === 'resolved') {
      return remixResult.url;
    }
    if (remixResult.outcome === 'failed') {
      throw new GenerationServiceError(
        'We could not prepare the shared reference media. Please try again.',
        500,
      );
    }
    throw new GenerationServiceError(
      'Media references must belong to the authenticated user.',
      400,
    );
  }
  return resolved;
}

async function resolveMediaUrls(
  supabase: SupabaseClient,
  urls: string[],
  userId: string,
  options: GenerationMediaSourceOptions = {},
): Promise<string[]> {
  return Promise.all(urls.map((url) => resolveGenerationMediaSource(
    supabase,
    url,
    userId,
    options,
  )));
}

function templateAssetScope(
  context: TemplateGenerationContext | undefined,
): { templateId: string; templateVersionId: string | null } | undefined {
  return context?.templateId
    ? {
        templateId: context.templateId,
        templateVersionId: context.templateVersionId ?? null,
      }
    : undefined;
}

// The canvas's audio quote counts a dialogue by the same turns (voiceover-dialogue-turns.ts).
const normalizeDialogueTurns = normalizeVoiceoverDialogueTurns;

function buildVoicePromptPreview(model: VoiceoverModelId, text: string | undefined, dialogueTurns: DialogueTurnInput[]): string {
  if (model === 'text-to-dialogue-v3') {
    return dialogueTurns.map((turn) => `${turn.voice}: ${turn.text}`).join('\n');
  }

  return text?.trim() || '';
}

export function getStoredWorkflowModel(workflowSettings: Record<string, unknown> | null, fallbackModel: string): string {
  const model = workflowSettings?.model;
  return typeof model === 'string' ? model : fallbackModel;
}

export function getGenerationResultUrls(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => getGenerationResultUrls(item));
  }

  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return getGenerationResultUrls(parsed);
    } catch {
      return value ? [value] : [];
    }
  }

  if (value && typeof value === 'object') {
    const candidate = value as Record<string, unknown>;
    return [
      ...getGenerationResultUrls(candidate.resultUrls),
      ...getGenerationResultUrls(candidate.originUrls),
      ...getGenerationResultUrls(candidate.resultUrl),
      ...getGenerationResultUrls(candidate.url),
    ];
  }

  return [];
}

export function getFirstResultUrl(value: unknown): string | null {
  return getGenerationResultUrls(value)[0] ?? null;
}

function inferOutputExtension(tempUrl: string, contentType: string, category: string | null): string {
  if (contentType.includes('png')) return 'png';
  if (contentType.includes('jpeg') || contentType.includes('jpg')) return 'jpg';
  if (contentType.includes('wav') || contentType.includes('wave')) return 'wav';
  if (contentType.includes('mpeg') || contentType.includes('mp3')) return 'mp3';
  if (contentType.includes('ogg')) return 'ogg';
  if (contentType.includes('flac')) return 'flac';
  if (contentType.includes('mp4')) return 'mp4';

  try {
    const pathname = new URL(tempUrl).pathname;
    const ext = pathname.split('.').pop();
    if (ext) return ext.toLowerCase();
  } catch {
    // Ignore URL parsing failures and fall back below.
  }

  if (category === 'image') return 'jpg';
  if (category === 'audio') return 'mp3';
  return 'mp4';
}

function getStorageBucket(category: string | null, model: string): 'generated_images' | 'generated_videos' | 'generated_audio' {
  if (category === 'audio' || isAudioModel(model)) {
    return 'generated_audio';
  }

  if (category === 'image' || isImageModel(model)) {
    return 'generated_images';
  }

  return 'generated_videos';
}

function getRemoteMediaKindForBucket(
  bucket: ReturnType<typeof getStorageBucket>,
): RemoteMediaKind {
  if (bucket === 'generated_images') return 'image';
  if (bucket === 'generated_audio') return 'audio';
  return 'video';
}

/**
 * Map an app image model id to the provider model id Kie expects.
 *
 * Exported for testing: this function decides which model the provider bills
 * for, so a wrong mapping either fails the generation outright or spends
 * credits on the wrong model. It is a pure function, so pinning it directly is
 * far cheaper than asserting it through a full start path.
 */
export function getKieImageModelId(model: ImageModelId, referenceCount: number): string {
  if (model === 'grok-imagine-image') {
    return referenceCount > 0 ? 'grok-imagine/image-to-image' : 'grok-imagine/text-to-image';
  }

  if (model === 'gpt-image-2') {
    return referenceCount > 0 ? 'gpt-image-2-image-to-image' : 'gpt-image-2-text-to-image';
  }

  // GPT Image 2.5 carries its tier in the provider id and dashes the version
  // (gpt-image-2-5-flare-text-to-image), so the dotted app id never reaches Kie.
  if (model === 'gpt-image-2.5-flare') {
    return referenceCount > 0 ? 'gpt-image-2-5-flare-image-to-image' : 'gpt-image-2-5-flare-text-to-image';
  }

  if (model === 'gpt-image-2.5-sunburst') {
    return referenceCount > 0 ? 'gpt-image-2-5-sunburst-image-to-image' : 'gpt-image-2-5-sunburst-text-to-image';
  }

  if (model === 'seedream-5-pro') {
    return referenceCount > 0 ? 'seedream/5-pro-image-to-image' : 'seedream/5-pro-text-to-image';
  }

  if (model === 'seedream-5-lite') {
    return referenceCount > 0 ? 'seedream/5-lite-image-to-image' : 'seedream/5-lite-text-to-image';
  }

  if (model === 'imagen-4-fast') return 'google/imagen4-fast';
  if (model === 'imagen-4') return 'google/imagen4';
  if (model === 'imagen-4-ultra') return 'google/imagen4-ultra';
  if (model === 'ideogram-v3') {
    return referenceCount > 0 ? 'ideogram/v3-remix' : 'ideogram/v3-text-to-image';
  }

  if (model === 'flux-2-pro') {
    return referenceCount > 0 ? 'flux-2/pro-image-to-image' : 'flux-2/pro-text-to-image';
  }

  // Wan publishes its image models under a slashed, dash-separated id
  // (`wan/2-7-image`), not the dotted app id. Kie's OpenAPI spec declares that
  // string as the *sole* allowed enum value for the model parameter, so the
  // fallthrough below — which sends the app id verbatim — produces a request
  // the provider rejects. Verified 2026-07-25 against
  // https://docs.kie.ai/market/wan/2-7-image.md and .../2-7-image-pro.md.
  if (model === 'wan-2.7-image') return 'wan/2-7-image';
  if (model === 'wan-2.7-image-pro') return 'wan/2-7-image-pro';

  // Grok Imagine 2.0 also publishes an `image-edit` endpoint, but it edits a prior
  // Kie task by id rather than an uploaded image, so references never select it.
  if (model === 'grok-imagine-image-2') return 'grok-imagine-image-2-0/text-to-image';

  if (model === 'qwen3') {
    return referenceCount > 0 ? 'qwen3/image-to-image' : 'qwen3/text-to-image';
  }

  // Qwen's Pro tier is documented under market/qwen3-pro/* but the model enum nests
  // it inside the qwen3 vendor namespace. Verified 2026-08-15 against
  // https://docs.kie.ai/market/qwen3-pro/text-to-image.md and .../image-to-image.md.
  if (model === 'qwen3-pro') {
    return referenceCount > 0 ? 'qwen3/pro-image-to-image' : 'qwen3/pro-text-to-image';
  }

  // Character references are mandatory, so both admission modes hit the same endpoint.
  if (model === 'ideogram-character') return 'ideogram/character';

  // docs/model-api-references/ideogram-4-6-dev.md (2026-12-19): an edit takes the picture to
  // change, so any picture sends the run to the edit endpoint.
  if (model === 'ideogram-4.6-dev') {
    return referenceCount > 0 ? 'ideogram/v4-6-dev-edit' : 'ideogram/v4-6-dev-text-to-image';
  }

  // Verified 2026-10-08 against docs.kie.ai/market/seedream/5-flash-*.md.
  if (model === 'seedream-5-flash') {
    return referenceCount > 0 ? 'seedream/5-flash-image-to-image' : 'seedream/5-flash-text-to-image';
  }

  // Qwen Image 2.1's vendor segment is `qwen2-1`, dashed, not the dotted app id. Verified
  // 2026-10-08 against docs.kie.ai/market/qwen2-1/text-to-image.md and .../image-to-image.md.
  if (model === 'qwen-image-2.1') {
    return referenceCount > 0 ? 'qwen2-1/image-to-image' : 'qwen2-1/text-to-image';
  }

  // Verified 2026-11-05 against docs.kie.ai/market/google/nanobanana-2-1.md: the provider dashes
  // the version the app id dots.
  if (model === 'nano-banana-2.1') return 'nano-banana-2-1';

  // Verified 2026-11-05 against docs.kie.ai/market/flux3/klein-*.md: `flux-3/`, though the docs
  // path says `flux3/`.
  if (model === 'flux-3-klein') {
    return referenceCount > 0 ? 'flux-3/klein-edit-image' : 'flux-3/klein-text-to-image';
  }

  // Verified 2026-11-14 against docs.kie.ai/market/seedream/5-5-*.md.
  if (model === 'seedream-5.5') {
    return referenceCount > 0 ? 'seedream/5-5-image-to-image' : 'seedream/5-5-text-to-image';
  }

  // Verified 2026-11-14 against docs.kie.ai/market/gpt/gpt-image-2-6-economy-*.md: the Economy
  // tier, after a slash (docs/model-api-references/gpt-image-2-6.md).
  if (model === 'gpt-image-2.6') {
    return referenceCount > 0 ? 'gpt-image-2-6/economy-image-to-image' : 'gpt-image-2-6/economy-text-to-image';
  }

  // Verified 2026-11-14 against docs.kie.ai/market/minimax-h3/{text-to-image,image-edit}.md.
  if (model === 'minimax-h3-image') {
    return referenceCount > 0 ? 'minimax-h3/image-edit' : 'minimax-h3/text-to-image';
  }

  // Verified 2026-12-12 against docs.kie.ai/market/google/nano-banana-3.md and a zero-cost probe:
  // the provider id is the app id.
  if (model === 'nano-banana-3') return 'nano-banana-3';

  // Verified 2026-12-12 against docs.kie.ai/market/kling-4-0/image.md: one id for text and
  // references (docs/model-api-references/kling-4-0-image.md).
  if (model === 'kling-4.0-image') return 'kling-4-0/image';

  // Verified 2026-12-26 against docs.kie.ai/market/muse/image-2-0.md and a zero-cost probe: one id
  // for text and pictures (docs/model-api-references/muse-image-2-0.md).
  if (model === 'muse-image-2.0') return 'muse/image-2-0';

  // Everything else sends the app id unchanged, which is correct only because
  // those ids are byte-identical to the provider's (nano-banana-2,
  // nano-banana-2-lite, nano-banana-pro, z-image). Adding a model whose
  // provider id differs requires an explicit case above.
  return model;
}

/**
 * Ideogram's server-side Magic Prompt (expand_prompt) rewrites the prompt again
 * after our enhancer. That double rewrite is the main threat to exact-typography
 * jobs, and Ideogram's own docs recommend manual prompts for production
 * precision — so expansion is disabled whenever the prompt quotes literal text.
 */
export function promptLocksExactText(prompt: string): boolean {
  return /["“][^"“”]{1,}["”]/.test(prompt);
}

/** Condensed from Wan's open-weights default negative prompt (shared_config.py). */
export const WAN_VIDEO_DEFAULT_NEGATIVE_PROMPT =
  'blurry, low quality, overexposed, garish tones, gray cast, JPEG artifacts, static, still frame, '
  + 'flicker, unnatural movement, distorted faces, badly drawn hands, fused fingers, extra limbs, '
  + 'deformed body, subtitles, text, watermark, cluttered background, crowded background';

function getIdeogramImageSize(aspectRatio: string): string {
  return ({
    '1:1': 'square_hd',
    '4:3': 'landscape_4_3',
    '3:4': 'portrait_4_3',
    '16:9': 'landscape_16_9',
    '9:16': 'portrait_16_9',
  } as Record<string, string>)[aspectRatio] ?? 'square_hd';
}

async function createGenerationPreviewQuietly({
  body,
  filePath,
  sourceLeaseFd,
  category,
  contentType,
  storagePath,
  supabase,
}: {
  body?: Blob;
  filePath?: string;
  sourceLeaseFd?: number;
  category: string | null | undefined;
  contentType: string | null | undefined;
  storagePath: string;
  supabase: SupabaseClient;
}) {
  try {
    const resolvedContentType = contentType || body?.type || null;
    const preview = category === 'image' || resolvedContentType?.startsWith('image/')
      ? await import('@/lib/generation-media-preview').then((previewModule) => (
        filePath
          ? previewModule.createGenerationImagePreviewFromFile({ filePath, storagePath, supabase })
          : body
            ? previewModule.createGenerationImagePreview({ body, storagePath, supabase })
            : null
      ))
      : category === 'video' || category === 'motion' || resolvedContentType?.startsWith('video/')
        ? await import('@/lib/generation-video-preview').then((previewModule) => (
          filePath
            ? previewModule.createGenerationVideoPosterFromFile({ filePath, sourceLeaseFd, storagePath, supabase })
            : body
              ? previewModule.createGenerationVideoPoster({ body, storagePath, supabase })
              : null
        ))
        : null;
    return {
      previewUrl: preview?.previewStoragePath ?? null,
      displayUrl: preview?.displayStoragePath ?? null,
      previewThumbhash: preview?.previewThumbhash ?? null,
      // Measured from the stored poster; stamped once the run is settled
      // (`recordGenerationPreviewSize`).
      previewSize: toUsablePreviewSize(preview?.previewWidth, preview?.previewHeight),
      previewStatus: preview ? 'ready' as const : 'failed' as const,
      previewError: preview ? null : 'Unsupported or invalid visual media.',
    };
  } catch (error) {
    logBackendError('generation_preview_poster_failed', { error });
    return {
      previewUrl: null,
      displayUrl: null,
      previewThumbhash: null,
      previewSize: null,
      previewStatus: 'failed' as const,
      previewError: summarizeMediaToolError(error, 'Preview generation failed.'),
    };
  }
}

function getFallbackPreviewUrl(
  category: string | null | undefined,
  contentType: string | null | undefined,
  outputUrl: string | null
) {
  if (!outputUrl) {
    return null;
  }

  return category === 'image' || contentType?.startsWith('image/') ? outputUrl : null;
}

/**
 * A provider's output, staged on disk. A picture the ordinary cap refuses is
 * fetched again under the provider ceiling (`MAX_PROVIDER_IMAGE_OUTPUT_BYTES`),
 * to be stored re-encoded (`storedGenerationOutput`); the first try keeps the
 * small reservation every ordinary picture needs. A clip or a track keeps its
 * one cap, and any other refusal is final.
 */
async function stageGenerationOutput(
  url: string,
  bucket: ReturnType<typeof getStorageBucket>,
): Promise<StagedRemoteMedia> {
  const kind = getRemoteMediaKindForBucket(bucket);
  try {
    return await stageAllowlistedRemoteMedia({ url, kind });
  } catch (error) {
    if (kind !== 'image' || !(error instanceof RemoteMediaTooLargeError)) throw error;
    return stageAllowlistedRemoteMedia({ url, kind, providerImageOutput: true });
  }
}

/**
 * What the import uploads for a staged output: the file as it came, streamed
 * from disk, or, for a picture larger than a creation may store, the picture
 * re-encoded to fit (`fitImageForStorage`), as a Blob. Its preview is still
 * drawn from the staged original.
 */
async function storedGenerationOutput(
  stagedMedia: StagedRemoteMedia,
  bucket: ReturnType<typeof getStorageBucket>,
  category: string | null,
  predictionId: string | null,
) {
  const fitted = bucket === 'generated_images' ? await fitImageForStorage(stagedMedia.filePath) : null;
  if (!fitted) {
    return {
      body: createReadStream(stagedMedia.filePath),
      contentType: stagedMedia.contentType || undefined,
      extension: inferOutputExtension(stagedMedia.sourceName, stagedMedia.contentType, category),
    };
  }
  logBackendWarning('generation_output_image_reencoded', {
    predictionId,
    sourceContentType: stagedMedia.contentType,
    storedContentType: fitted.contentType,
    storedBytes: fitted.body.byteLength,
  });
  return {
    body: toStorageUploadBody(fitted.body, fitted.contentType),
    contentType: fitted.contentType,
    extension: fitted.extension,
  };
}

export async function persistGeneratedOutput(
  supabase: SupabaseClient,
  settlementSupabase: SupabaseClient,
  generation: SyncableGenerationRecord,
  tempUrl: string,
  completedAt?: string | null
): Promise<GenerationTerminalSettlementStatus> {
  const bucket = getStorageBucket(generation.category, generation.model);
  const settledAt = completedAt ?? new Date().toISOString();

  try {
    const stagedMedia = await stageGenerationOutput(tempUrl, bucket);
    try {
      const stored = await storedGenerationOutput(
        stagedMedia,
        bucket,
        generation.category,
        generation.prediction_id,
      );
      const fileName = `${generation.user_id}/generated_${generation.prediction_id}.${stored.extension}`;

      const { error: uploadError } = await supabase.storage
        .from(bucket)
        .upload(fileName, stored.body, {
          // The public copy's header, as its preview and display carry: a
          // publish then copies the original inside Storage, which keeps it
          // (generation-post-media), instead of reading it back to upload it.
          cacheControl: SHOWCASE_PUBLIC_MEDIA_CACHE_CONTROL,
          contentType: stored.contentType,
          upsert: true,
        });

      if (uploadError) {
        logBackendError('generation_output_upload_failed', { predictionId: generation.prediction_id, error: uploadError });
        throw uploadError;
      }

      const storagePath = `${bucket}/${fileName}`;
      const preview = await createGenerationPreviewQuietly({
        filePath: stagedMedia.filePath,
        sourceLeaseFd: stagedMedia.readerLeaseFd,
        category: generation.category,
        contentType: stagedMedia.contentType,
        storagePath,
        supabase,
      });
      const uploaded = [storagePath, preview.previewUrl, preview.displayUrl];

      // Awaited so the staged file outlives the settle. Same trap as
      // `createVideoPosterBuffer`: a bare `return` completes the try block
      // immediately and lets the `finally` cleanup run alongside the work.
      let status: GenerationTerminalSettlementStatus;
      try {
        status = await settleGenerationSucceeded(settlementSupabase, {
          predictionId: generation.prediction_id!,
          outputUrl: storagePath,
          previewUrl: preview.previewUrl,
          previewThumbhash: preview.previewThumbhash,
          previewStatus: preview.previewStatus,
          previewAttemptCount: 1,
          previewError: preview.previewError,
          previewGeneratedAt: preview.previewStatus === 'ready' ? new Date().toISOString() : null,
          completedAt: settledAt,
        });
      } catch (settleError) {
        // Deleted by its owner while it rendered: nothing will name these.
        if (isGenerationGoneSettlementError(settleError)) {
          await removeUnrecordedGenerationOutputs(supabase, {
            generationId: generation.id,
            ownerUserId: generation.user_id,
            uploaded,
          });
        }
        throw settleError;
      }

      if (status !== 'succeeded') {
        // Already settled as failed: the run keeps no output.
        await removeUnrecordedGenerationOutputs(supabase, {
          generationId: generation.id,
          ownerUserId: generation.user_id,
          uploaded,
        });
      } else {
        // Both recorded after the settlement, as a run of several does: see there.
        if (preview.previewUrl && preview.previewSize) {
          await recordGenerationPreviewSize(supabase, {
            generationId: generation.id,
            predictionId: generation.prediction_id,
            previewUrl: preview.previewUrl,
            size: preview.previewSize,
          });
        }
        if (preview.displayUrl) {
          await recordGenerationDisplayRendition(supabase, {
            generationId: generation.id,
            predictionId: generation.prediction_id,
            ownerUserId: generation.user_id,
            outputPath: storagePath,
            displayUrl: preview.displayUrl,
            uploaded,
          });
        }
      }
      return status;
    } finally {
      await stagedMedia.cleanup().catch((cleanupError) => {
        logBackendError('generation_staged_output_cleanup_failed', { predictionId: generation.prediction_id, error: cleanupError });
      });
    }
  } catch (error) {
    logBackendError('generation_output_persist_failed', { predictionId: generation.prediction_id, error });
    throw error;
  }
}

export async function persistGeneratedOutputList(
  supabase: SupabaseClient,
  settlementSupabase: SupabaseClient,
  generation: Pick<SyncableGenerationRecord, 'id' | 'user_id' | 'prediction_id' | 'category' | 'model' | 'workflow_settings'>,
  tempUrls: string[],
  completedAt?: string | null
): Promise<PersistedGenerationOutputListResult> {
  const bucket = getStorageBucket(generation.category, generation.model);
  const outputs: PersistedGenerationOutput[] = [];
  let primaryPreview = {
    previewUrl: null as string | null,
    displayUrl: null as string | null,
    previewThumbhash: null as string | null,
    previewSize: null as PreviewSize | null,
    previewStatus: 'pending' as 'pending' | 'ready' | 'failed',
    previewError: null as string | null,
  };

  for (const [index, tempUrl] of tempUrls.entries()) {
    try {
      const stagedMedia = await stageGenerationOutput(tempUrl, bucket);
      try {
        const stored = await storedGenerationOutput(
          stagedMedia,
          bucket,
          generation.category,
          generation.prediction_id,
        );
        const suffix = tempUrls.length > 1 ? `_${index}` : '';
        const fileName = `${generation.user_id}/generated_${generation.prediction_id}${suffix}.${stored.extension}`;

        const { error: uploadError } = await supabase.storage
          .from(bucket)
          .upload(fileName, stored.body, {
            // As a run of one output writes it: see there.
            cacheControl: SHOWCASE_PUBLIC_MEDIA_CACHE_CONTROL,
            contentType: stored.contentType,
            upsert: true,
          });

        if (uploadError) {
          throw uploadError;
        }

        outputs.push({
          index,
          storagePath: `${bucket}/${fileName}`,
        });

        if (index === 0) {
          primaryPreview = await createGenerationPreviewQuietly({
            filePath: stagedMedia.filePath,
            sourceLeaseFd: stagedMedia.readerLeaseFd,
            category: generation.category,
            contentType: stagedMedia.contentType,
            storagePath: `${bucket}/${fileName}`,
            supabase,
          });
        }
      } finally {
        await stagedMedia.cleanup().catch((cleanupError) => {
          logBackendError('generation_staged_output_cleanup_failed', { predictionId: generation.prediction_id, outputIndex: index, error: cleanupError });
        });
      }
    } catch (error) {
      logBackendError('generation_output_persist_failed', { predictionId: generation.prediction_id, outputIndex: index, error });
      if (index === 0) {
        primaryPreview = {
          previewUrl: null,
          displayUrl: null,
          previewThumbhash: null,
          previewSize: null,
          previewStatus: 'failed',
          previewError: summarizeMediaToolError(error, 'Preview generation failed.'),
        };
      }
    }
  }

  if (outputs.length !== tempUrls.length || !outputs.some((output) => output.index === 0)) {
    throw new Error(
      `Persisted ${outputs.length} of ${tempUrls.length} provider outputs; settlement deferred for retry.`,
    );
  }

  const primaryOutput = outputs.find((output) => output.index === 0)?.storagePath ?? null;
  const workflowSettings = generation.workflow_settings && typeof generation.workflow_settings === 'object'
    ? generation.workflow_settings
    : {};
  const shouldStoreOutputList = generation.model === 'grok-imagine-image' || outputs.length > 1;
  const updatePayload: Record<string, unknown> = {
    status: 'succeeded',
    output_url: primaryOutput,
    preview_url: primaryPreview.previewUrl ?? getFallbackPreviewUrl(generation.category, null, primaryOutput),
    preview_thumbhash: primaryPreview.previewThumbhash,
    preview_status: primaryPreview.previewStatus,
    preview_attempt_count: 1,
    preview_error: primaryPreview.previewError,
    preview_generated_at: primaryPreview.previewStatus === 'ready' ? new Date().toISOString() : null,
    completed_at: completedAt ?? new Date().toISOString(),
  };

  if (shouldStoreOutputList) {
    updatePayload.workflow_settings = {
      ...workflowSettings,
      outputs,
      primaryOutputIndex: 0,
    };
  }

  const uploaded = [
    ...outputs.map((output) => output.storagePath),
    primaryPreview.previewUrl,
    primaryPreview.displayUrl,
  ];
  let status: GenerationTerminalSettlementStatus;
  try {
    status = await settleGenerationSucceeded(settlementSupabase, {
      predictionId: generation.prediction_id!,
      outputUrl: primaryOutput,
      previewUrl: typeof updatePayload.preview_url === 'string' ? updatePayload.preview_url : null,
      previewThumbhash: typeof updatePayload.preview_thumbhash === 'string' ? updatePayload.preview_thumbhash : null,
      previewStatus: typeof updatePayload.preview_status === 'string' ? updatePayload.preview_status : null,
      previewAttemptCount: typeof updatePayload.preview_attempt_count === 'number' ? updatePayload.preview_attempt_count : null,
      previewError: typeof updatePayload.preview_error === 'string' ? updatePayload.preview_error : null,
      previewGeneratedAt: typeof updatePayload.preview_generated_at === 'string' ? updatePayload.preview_generated_at : null,
      completedAt: completedAt ?? new Date().toISOString(),
      workflowSettings: updatePayload.workflow_settings as Record<string, unknown> | undefined,
    });
  } catch (settleError) {
    // Deleted by its owner while it rendered: nothing will name these.
    if (isGenerationGoneSettlementError(settleError)) {
      await removeUnrecordedGenerationOutputs(supabase, {
        generationId: generation.id,
        ownerUserId: generation.user_id,
        uploaded,
      });
    }
    throw settleError;
  }

  if (status !== 'succeeded') {
    // Already settled as failed: the run keeps no output.
    await removeUnrecordedGenerationOutputs(supabase, {
      generationId: generation.id,
      ownerUserId: generation.user_id,
      uploaded,
    });
  } else {
    // Stamped after settlement rather than inside it, on purpose. The
    // settlement RPC owns the single-effect credit decision and its pgTAP
    // proof; widening its signature for a cache would put the money path
    // under review for a resize. A display rendition has a fallback — every
    // reader serves the source when this is null — so a lost write here costs
    // one fewer optimisation, and the backfill closes it. Conditioned on the
    // output so a row that has since been repaired to a different file never
    // carries a display of one it no longer serves; what that row does not
    // name of this run's uploads is removed (generation-output-recording).
    // The poster's size is stamped the same way, conditioned on the poster.
    if (primaryPreview.previewUrl && primaryPreview.previewSize) {
      await recordGenerationPreviewSize(supabase, {
        generationId: generation.id,
        predictionId: generation.prediction_id,
        previewUrl: primaryPreview.previewUrl,
        size: primaryPreview.previewSize,
      });
    }
    if (primaryPreview.displayUrl && primaryOutput) {
      await recordGenerationDisplayRendition(supabase, {
        generationId: generation.id,
        predictionId: generation.prediction_id,
        ownerUserId: generation.user_id,
        outputPath: primaryOutput,
        displayUrl: primaryPreview.displayUrl,
        uploaded,
      });
    }
  }

  return { status, outputs };
}

export async function startImageGeneration(params: {
  supabase: SupabaseClient;
  creditSupabase: SupabaseClient;
  userId: string;
  clientRequestKeyHash?: string | null;
  prompt: string;
  model: ImageModelId;
  references?: ReferenceImageInput[];
  imageUrls?: string[];
  elements?: ImageElementDescriptor[];
  aspectRatio?: string;
  resolution?: ImageResolution;
  qualityMode?: ImageQualityMode;
  outputFormat?: ImageOutputFormat;
  googleSearch?: boolean;
  persistInputMedia?: boolean;
  privateRecipe?: boolean;
  templateContext?: TemplateGenerationContext;
  quotedCostCredits?: number;
  operationalConfig?: GenerationModelOperationalConfig;
  catalogRevision?: string;
  sourceGenerationId?: string | null;
  /** The post the start says it came from (`GenerationMediaSourceOptions.sourcePostId`). */
  sourcePostId?: string | null;
}): Promise<GenerationStartResult> {
  requireKieGenerationConfiguration();
  const {
    supabase,
    creditSupabase,
    userId,
    clientRequestKeyHash = null,
    prompt,
    model,
    references,
    imageUrls = [],
    elements = [],
    aspectRatio: requestedAspectRatio,
    resolution: requestedResolution,
    qualityMode = 'standard',
    outputFormat = 'jpg',
    googleSearch = false,
    persistInputMedia = true,
    privateRecipe = false,
    templateContext,
    quotedCostCredits,
    operationalConfig,
    catalogRevision,
    sourceGenerationId = null,
  } = params;

  if (templateContext && !privateRecipe) {
    throw new GenerationServiceError('Template generations must keep their recipe private.', 500);
  }

  const trimmedPrompt = trimPrompt(prompt, 'A prompt is required to generate an image.', {
    maxLength: startPromptMaxLength(model, { kind: 'image' }),
  });
  assertGenerationPromptsAllowed([trimmedPrompt], { userId, model });
  const modelConfig = IMAGE_MODELS[model];
  if (!modelConfig) {
    throw new GenerationServiceError(`Unsupported image model: ${model}`, 400);
  }
  const aspectRatio = requestedAspectRatio ?? modelConfig.aspectRatios[0];
  // 1K where the model offers it, as before; otherwise its first size at this ratio (Kling Image
  // 4.0 starts at 2K), so a start that names none is not refused for a size it never asked for.
  const resolutionOptions = getImageResolutionOptions(model, aspectRatio);
  const resolution = requestedResolution
    ?? ((resolutionOptions as readonly string[]).includes('1K') ? '1K' : resolutionOptions[0] ?? '1K');

  assertGenerationRequest(
    (modelConfig.aspectRatios as readonly string[]).includes(aspectRatio),
    `${modelConfig.displayName} does not support aspect ratio ${aspectRatio}.`
  );

  assertGenerationRequest(
    isValidImageResolution(model, resolution, aspectRatio),
    `${modelConfig.displayName} supports ${getImageResolutionOptions(model, aspectRatio).join(', ')} at aspect ratio ${aspectRatio}.`
  );

  if (model === 'grok-imagine-image' || model === 'ideogram-v3') {
    assertGenerationRequest(
      isValidImageQualityMode(qualityMode),
      `Unsupported quality mode for ${modelConfig.displayName}.`
    );
  }

  if (model === 'ideogram-v3') {
    assertGenerationRequest(
      qualityMode === 'turbo' || qualityMode === 'balanced' || qualityMode === 'quality',
      'Ideogram V3 supports Turbo, Balanced, or Quality speed.'
    );
  }
  if (modelConfig.supportsOutputFormat) {
    assertGenerationRequest(
      (modelConfig.outputFormats as readonly string[]).includes(outputFormat),
      `${modelConfig.displayName} does not support ${outputFormat.toUpperCase()} output.`
    );
  }

  const normalizedReferences = normalizeReferenceImageInputs(references);
  const normalizedElements = normalizedReferences.length > 0
    ? normalizedReferences
      .filter((reference) => Boolean(reference.handle))
      .map((reference, index) => ({
        id: `reference-${index + 1}`,
        displayName: reference.displayName,
        handle: reference.handle!,
        storagePath: reference.storagePath,
        sourceGenerationId: reference.sourceGenerationId,
      }) satisfies ImageElementDescriptor)
    : normalizeSubmittedElementDescriptors(elements);
  const resolvedImageUrls = await resolveMediaUrls(
    supabase,
    normalizedReferences.length > 0
      ? normalizedReferences.map((reference) => reference.url)
      : normalizeMediaUrlList(imageUrls),
    userId,
    {
      templateAssetScope: templateAssetScope(templateContext),
      recipeCopyReads: createRecipeCopyReads(),
      sourcePostId: params.sourcePostId ?? null,
    },
  );

  assertGenerationRequest(
    normalizedElements.length <= resolvedImageUrls.length,
    'Element metadata does not match the uploaded element images.'
  );

  assertGenerationRequest(
    resolvedImageUrls.length <= modelConfig.maxImages,
    `${modelConfig.displayName} supports up to ${modelConfig.maxImages} total reference images.`
  );

  if (model === 'wan-2.7-image-pro' && resolution === '4K' && resolvedImageUrls.length > 0) {
    throw new GenerationServiceError('Wan 2.7 Image Pro supports 4K for text-to-image only.', 400);
  }

  const unknownPromptHandles = findUnknownPromptHandles(
    trimmedPrompt,
    normalizedElements.map((element) => element.handle)
  );
  if (unknownPromptHandles.length > 0) {
    throw new GenerationServiceError(
      `Unknown element mention${unknownPromptHandles.length > 1 ? 's' : ''}: ${unknownPromptHandles.join(', ')}`,
      400
    );
  }

  // Kling Image 4.0 reads its pictures by place, `@image_1` …, and refuses a request whose prompt
  // has an @ naming nothing it declares, as Kling 4.0 video does
  // (docs/model-api-references/kling-4-0-image.md). So it is sent the typed prompt with each
  // picture's @handle as the name of its place, not the legend the other models are sent, and a
  // mention that would name nothing is refused here, before anything is held.
  const klingImagePrompt = model === 'kling-4.0-image'
    ? kling4ProviderPrompt(
      trimmedPrompt,
      normalizedReferences.length > 0
        ? normalizedReferences.map((reference) => reference.handle ?? null)
        : resolvedImageUrls.map((_url, index) => normalizedElements[index]?.handle ?? null),
    )
    : null;
  if (klingImagePrompt && klingImagePrompt.undeclaredMentions.length > 0) {
    throw new GenerationServiceError(
      kling4UndeclaredMentionRefusal(klingImagePrompt.undeclaredMentions, resolvedImageUrls.length, modelConfig.displayName),
      400,
      PROVIDER_INPUT_REFUSED,
    );
  }
  // Muse Image 2.0 reads its pictures by place too, `@Image1` …, case-sensitively
  // (docs/model-api-references/muse-image-2-0.md), so it is sent the typed prompt with each
  // picture's @handle as the name of its place, as Muse Video 2.0 is. A name past the run's
  // pictures fails there, so it is refused here, before anything is held.
  const museImagePrompt = model === 'muse-image-2.0'
    ? museImageProviderPrompt(
      trimmedPrompt,
      normalizedReferences.length > 0
        ? normalizedReferences.map((reference) => reference.handle ?? null)
        : resolvedImageUrls.map((_url, index) => normalizedElements[index]?.handle ?? null),
    )
    : null;
  if (museImagePrompt && museImagePrompt.undeclaredMentions.length > 0) {
    throw new GenerationServiceError(
      museImageMentionRefusal(museImagePrompt.undeclaredMentions, resolvedImageUrls.length),
      400,
      PROVIDER_INPUT_REFUSED,
    );
  }
  const placedPrompt = klingImagePrompt ?? museImagePrompt;
  const compiledPrompt = placedPrompt
    ? placedPrompt.prompt
    : normalizedElements.length > 0
      ? compileImagePromptWithElements(trimmedPrompt, normalizedElements)
      : trimmedPrompt;
  // On the prompt the provider is sent, legend included, before either path below holds.
  assertProviderPromptAccepted(model, {
    prompt: compiledPrompt,
    typedPrompt: trimmedPrompt,
    hasReferenceImages: resolvedImageUrls.length > 0,
  });

  const computedCost = getImageCost(model, resolution, {
    qualityMode,
    referenceCount: resolvedImageUrls.length,
  });
  const cost = resolveQuotedGenerationCost(computedCost, quotedCostCredits);
  const runtimeConfig = operationalConfig
    ?? await loadGenerationModelOperationalConfig(model, catalogRevision
      ? { catalogRevision, schemaVersion: 1 }
      : undefined);

  // Declaratively-adapted models skip the hand-coded payload ladder entirely:
  // the adapterConfig in the model's operational config builds the provider
  // request, and startCatalogGeneration owns reservation/settlement. Because
  // this keys off the *loaded* config, production only takes this path once a
  // catalog release flips the model's adapterKey — the ladder below stays as
  // the deployment-window fallback until then. All validation above (aspect
  // ratio, resolution, reference caps, element handles) has already run.
  if (runtimeConfig?.adapterKey === 'kie-task-v1') {
    const referenceSources = normalizedReferences.length > 0
      ? normalizedReferences
      : normalizeMediaUrlList(imageUrls).map((url) => ({
          url,
          displayName: null,
          handle: null,
          storagePath: null,
          sourceGenerationId: null,
        }));
    return startCatalogGeneration({
      supabase,
      creditSupabase,
      userId,
      clientRequestKeyHash,
      operation: runtimeConfig,
      catalogRevision: catalogRevision ?? 'code',
      // Kept as the creator wrote it, as the ladder below keeps it; the provider is
      // sent the compiled one.
      prompt: trimmedPrompt,
      compiledPrompt,
      settings: {
        aspectRatio,
        resolution,
        outputFormat,
        googleSearch,
      },
      // resolvedImageUrls already went through resolveGenerationMediaSource as
      // part of validation above, so they are passed pre-resolved; the source
      // arrays share order, letting element metadata align by index. Element
      // descriptors carry the storage identity when references arrive as bare
      // urls (the imageUrls path) — dropping them broke input snapshotting and
      // remix lineage for element-driven generations.
      inputs: referenceSources.map((reference, index) => ({
        slot: 'imageReferences',
        kind: 'image' as const,
        url: resolvedImageUrls[index] ?? reference.url,
        label: normalizedElements[index]?.displayName ?? reference.displayName ?? null,
        handle: normalizedElements[index]?.handle ?? reference.handle ?? null,
        elementId: normalizedElements[index]?.id ?? null,
        storagePath: normalizedElements[index]?.storagePath ?? reference.storagePath ?? null,
        sourceGenerationId: normalizedElements[index]?.sourceGenerationId
          ?? reference.sourceGenerationId
          ?? null,
      })),
      inputsPreResolved: true,
      quotedCostCredits: cost,
      sourceGenerationId,
      // The post the start came through, for the run's remix credit (`recordRemixSourcePost`).
      // The inputs above are resolved already, so nothing is read through it here.
      sourcePostId: params.sourcePostId ?? null,
      persistInputMedia,
      privateRecipe,
      templateContext,
    });
  }

  const providerModel = resolveProviderModelId(
    runtimeConfig,
    resolvedImageUrls.length > 0 ? 'reference' : 'text',
    getKieImageModelId(model, resolvedImageUrls.length),
  );

  let generationId: string | null = null;
  let predictionId: string | null = null;
  try {
    let input: Record<string, unknown>;

    if (model === 'grok-imagine-image') {
      input = {
        prompt: compiledPrompt,
        nsfw_checker: true,
      };

      if (resolvedImageUrls.length > 0) {
        input.image_urls = resolvedImageUrls;
      } else {
        input.aspect_ratio = aspectRatio;
        input.enable_pro = qualityMode === 'quality';
      }
    } else if (model === 'gpt-image-2' || isGptImage25ModelId(model)) {
      // GPT Image 2.5 shares GPT Image 2's request schema; only the provider id differs.
      input = {
        prompt: compiledPrompt,
        aspect_ratio: aspectRatio,
        resolution,
      };

      if (resolvedImageUrls.length > 0) {
        input.input_urls = resolvedImageUrls;
      }
    } else if (model === 'gpt-image-2.6') {
      // docs/model-api-references/gpt-image-2-6.md: the Economy endpoints render 1K only, take
      // no `resolution`, and refuse a field they do not name.
      input = {
        prompt: compiledPrompt,
        aspect_ratio: aspectRatio,
      };

      if (resolvedImageUrls.length > 0) {
        input.input_urls = resolvedImageUrls;
      }
    } else if (model === 'minimax-h3-image') {
      // docs/model-api-references/minimax-h3-image.md: jpeg rather than the png default, and
      // Kie's own prompt rewrite (its recommended default) said out loud.
      input = {
        prompt: compiledPrompt,
        aspect_ratio: aspectRatio,
        resolution,
        output_format: outputFormat === 'jpg' ? 'jpeg' : outputFormat,
        expand_prompt: true,
      };

      if (resolvedImageUrls.length > 0) {
        input.image_urls = resolvedImageUrls;
      }
    } else if (model === 'seedream-5.5') {
      // docs/model-api-references/seedream-5-5.md: Seedream 5 Flash's body, the resolution as
      // `size`; `background` stays at Kie's `auto`.
      input = {
        prompt: compiledPrompt,
        aspect_ratio: aspectRatio,
        size: resolution,
        output_format: outputFormat === 'jpg' ? 'jpeg' : outputFormat,
        nsfw_checker: true,
      };

      if (resolvedImageUrls.length > 0) {
        input.image_urls = resolvedImageUrls;
      }
    } else if (model === 'nano-banana-2-lite') {
      input = {
        prompt: compiledPrompt,
        aspect_ratio: aspectRatio,
      };

      if (resolvedImageUrls.length > 0) {
        input.image_urls = resolvedImageUrls;
      }
    } else if (model === 'seedream-5-pro') {
      input = {
        prompt: compiledPrompt,
        aspect_ratio: aspectRatio,
        quality: resolution === '2K' ? 'high' : 'basic',
        output_format: outputFormat === 'jpg' ? 'jpeg' : outputFormat,
        nsfw_checker: true,
      };

      if (resolvedImageUrls.length > 0) {
        input.image_urls = resolvedImageUrls;
      }
    } else if (model === 'seedream-5-lite') {
      input = {
        prompt: compiledPrompt,
        aspect_ratio: aspectRatio,
        quality: resolution === '3K' ? 'high' : 'basic',
        output_format: outputFormat === 'jpg' ? 'jpeg' : outputFormat,
        nsfw_checker: true,
      };
      if (resolvedImageUrls.length > 0) input.image_urls = resolvedImageUrls;
    } else if (model === 'wan-2.7-image' || model === 'wan-2.7-image-pro') {
      input = {
        prompt: compiledPrompt,
        n: 1,
        enable_sequential: false,
        resolution,
        thinking_mode: false,
        watermark: false,
      };
      // Both keys are edit-mode only. Sending them empty on a text-to-image
      // request makes the provider reject it with "bbox_list requires
      // input_urls" — an empty bbox_list still reads as an edit intent.
      if (resolvedImageUrls.length > 0) {
        input.input_urls = resolvedImageUrls;
        input.bbox_list = resolvedImageUrls.map(() => []);
      }
    } else if (model === 'imagen-4-fast' || model === 'imagen-4' || model === 'imagen-4-ultra') {
      input = { prompt: compiledPrompt, aspect_ratio: aspectRatio };
    } else if (model === 'ideogram-v3') {
      input = {
        prompt: compiledPrompt,
        rendering_speed: qualityMode.toUpperCase(),
        style: 'AUTO',
        expand_prompt: !promptLocksExactText(compiledPrompt),
        image_size: getIdeogramImageSize(aspectRatio),
      };
      if (resolvedImageUrls[0]) {
        input.image_url = resolvedImageUrls[0];
        // ideogram/v3-remix types num_images as a string enum, '1' to '4'.
        input.num_images = '1';
        input.strength = 0.6;
      }
    } else if (model === 'ideogram-4.6-dev') {
      // docs/model-api-references/ideogram-4-6-dev.md (2026-12-19): the size goes as a custom
      // width and height for the ratio and tier, the figure Kie bills by (5 credits up to
      // 2048×2048 pixels, 10 above), never `auto`. Text runs say whether Kie rewrites the prompt
      // first (`enable_prompt_expansion`, on by default), off for a prompt that locks exact
      // wording, as Ideogram V3's `expand_prompt` is. The edit endpoint refuses that field and
      // any other it does not name: an edit sends the picture to change as `image_url`, up to four
      // more as `reference_image_urls`, and the size.
      const ideogramSizes = IDEOGRAM_4_6_IMAGE_SIZES[aspectRatio as keyof typeof IDEOGRAM_4_6_IMAGE_SIZES];
      const ideogramSize = ideogramSizes?.[resolution as '2K' | '4K'];
      if (!ideogramSize) {
        throw new GenerationServiceError(
          `${modelConfig.displayName} supports ${Object.keys(IDEOGRAM_4_6_IMAGE_SIZES).join(', ')} at 2K or 4K.`,
          400,
        );
      }
      input = {
        prompt: compiledPrompt,
        image_size: { width: ideogramSize.width, height: ideogramSize.height },
      };
      if (resolvedImageUrls[0]) {
        input.image_url = resolvedImageUrls[0];
        if (resolvedImageUrls.length > 1) input.reference_image_urls = resolvedImageUrls.slice(1, 5);
      } else {
        input.enable_prompt_expansion = !promptLocksExactText(compiledPrompt);
      }
    } else if (model === 'flux-2-pro') {
      input = {
        prompt: compiledPrompt,
        aspect_ratio: aspectRatio,
        resolution,
        nsfw_checker: true,
      };

      if (resolvedImageUrls.length > 0) {
        input.input_urls = resolvedImageUrls;
      }
    } else if (model === 'flux-3-klein') {
      // docs/model-api-references/flux-3-klein.md: jpeg rather than the png default, Kie's
      // own prompt rewrite (its default) said out loud, and the content checker on.
      input = {
        prompt: compiledPrompt,
        aspect_ratio: aspectRatio,
        resolution,
        output_format: 'jpeg',
        enhance_prompt: true,
        nsfw_checker: true,
      };

      if (resolvedImageUrls.length > 0) {
        input.image_urls = resolvedImageUrls;
      }
    } else if (model === 'grok-imagine-image-2') {
      // Text-to-image only: the provider's edit endpoint keys off a prior task id,
      // so references never reach this model.
      input = {
        prompt: compiledPrompt,
        aspect_ratio: aspectRatio,
      };
    } else if (model === 'qwen3' || model === 'qwen3-pro') {
      input = {
        prompt: compiledPrompt,
        resolution,
        image_size: aspectRatio,
        output_format: outputFormat === 'jpg' ? 'jpeg' : outputFormat,
        prompt_extend: true,
        nsfw_checker: true,
      };

      if (resolvedImageUrls.length > 0) {
        input.image_urls = resolvedImageUrls;
      }
    } else if (model === 'ideogram-character') {
      // The provider requires at least one character reference; validation rejects
      // the request before we get here if none were supplied.
      input = {
        prompt: compiledPrompt,
        rendering_speed: qualityMode.toUpperCase(),
        style: 'AUTO',
        expand_prompt: !promptLocksExactText(compiledPrompt),
        image_size: getIdeogramImageSize(aspectRatio),
        reference_image_urls: resolvedImageUrls,
        // ideogram/character types num_images as a string enum, '1' to '4'.
        num_images: '1',
      };
    } else if (model === 'z-image') {
      input = {
        prompt: compiledPrompt,
        aspect_ratio: aspectRatio,
        nsfw_checker: true,
      };
    } else if (model === 'kling-4.0-image') {
      // docs/model-api-references/kling-4-0-image.md: the resolution lowercased (`2k`, `4k`), one
      // picture in the default mode; `elements` are not sent. The body refuses fields it does not
      // name, so nothing else goes.
      input = {
        prompt: compiledPrompt,
        aspect_ratio: aspectRatio,
        resolution: resolution.toLowerCase(),
        mode: 'default',
        count: 1,
      };

      if (resolvedImageUrls.length > 0) {
        input.image_urls = resolvedImageUrls;
      }
    } else if (model === 'muse-image-2.0') {
      // docs/model-api-references/muse-image-2-0.md: jpeg rather than the webp default, and the
      // pictures as `images`. The body refuses fields it does not name, so nothing else goes.
      input = {
        prompt: compiledPrompt,
        aspect_ratio: aspectRatio,
        resolution,
        output_format: outputFormat === 'jpg' ? 'jpeg' : outputFormat,
      };

      if (resolvedImageUrls.length > 0) {
        input.images = resolvedImageUrls;
      }
    } else {
      input = {
        prompt: compiledPrompt,
        aspect_ratio: aspectRatio,
        resolution,
      };
      input.output_format = outputFormat;
      // No `google_search`: neither Nano Banana spec lists it any more (2026-10-20).

      if (resolvedImageUrls.length > 0) {
        input.image_input = resolvedImageUrls;
      }
    }

    // Kie fetches the pictures only after the hold; one over its documented limit is logged.
    await logProviderImageSizesOverLimit({ supabase: creditSupabase, userId, modelId: model, request: { model: providerModel, input }, templateAssetScope: templateAssetScope(templateContext) });
    const reservation = await startGenerationRecord(creditSupabase, {
      user_id: userId,
      model,
      cost,
      client_request_key_hash: clientRequestKeyHash,
      prompt: privateRecipe ? null : trimmedPrompt,
      category: 'image',
      source_generation_id: sourceGenerationId,
      remix_source_post_id: sourceGenerationId ? params.sourcePostId ?? null : null,
      workflow_settings: privateRecipe ? {} : {
        model,
        ...(catalogRevision ? { catalogRevision } : {}),
        aspectRatio,
        resolution,
        ...(model === 'grok-imagine-image' || model === 'ideogram-v3' ? { qualityMode } : {}),
        outputFormat,
        googleSearch,
        ...(normalizedElements.length > 0
          ? {
              elements: normalizedElements,
              promptMode: 'element-mentions-v1' as const,
              compiledPrompt,
            }
          : {}),
      },
    }, templateContext);
    generationId = reservation.generationId;
    if (reservation.predictionId) {
      return {
        predictionId: reservation.predictionId,
        remainingCredits: reservation.remainingCredits,
        cost: reservation.cost,
        generationId,
        idempotentReplay: reservation.idempotentReplay,
      };
    }

    const submission = await submitOrQueueKieTask(generationId, { model: providerModel, input }, undefined, { modelId: model });
    predictionId = submission.runId;
    // A queued run has no task to attach yet: whatever sends it attaches it.
    if (!submission.queued) await markGenerationProviderStarted(creditSupabase, generationId, predictionId);

    if (persistInputMedia) {
      await persistGenerationInputMedia({
        supabase: creditSupabase,
        generationId,
        userId,
        candidates: collectImageInputCandidates({
          resolvedImageUrls,
          elements: normalizedElements,
        }),
      });
    }

    return {
      predictionId,
      remainingCredits: reservation.remainingCredits,
      cost: reservation.cost,
      generationId,
    };
  } catch (error) {
    if (!predictionId && generationId) {
      if (templateContext) {
        await settleTemplateGenerationStartFailureQuietly({
          creditSupabase,
          error,
          generationId,
          model,
          templateContext,
          userId,
          cost,
        });
      } else {
        await settleGenerationStartFailureQuietly({
          creditSupabase,
          error,
          generationId,
          userId,
          cost,
        });
      }
    }
    throw error;
  }
}

/**
 * Marks a Veo generation whose reservation kept no recipe as a task on Kie's jobs
 * API (veo-provider-api.ts). Such a row's `workflow_settings` is empty, so the
 * marker replaces it; nothing of the recipe is written.
 */
async function recordVeoJobsProviderApi(client: SupabaseClient, generationId: string): Promise<void> {
  const { error } = await client
    .from('generations')
    .update({ workflow_settings: { ...VEO_JOBS_PROVIDER_API_SETTINGS } })
    .eq('id', generationId);
  if (error) {
    logBackendError('veo_provider_api_marker_failed', { generationId, error });
    throw new GenerationServiceError('Failed to start generation.', 500);
  }
}

export async function startVideoGeneration(params: {
  supabase: SupabaseClient;
  creditSupabase: SupabaseClient;
  userId: string;
  clientRequestKeyHash?: string | null;
  prompt: string;
  model: VideoModelId;
  references?: ReferenceImageInput[];
  imageUrls?: string[];
  referenceVideoUrls?: string[];
  referenceAudioUrls?: string[];
  /** What the caller knows about each reference clip and track, in the order of their URLs. */
  referenceVideos?: (ReferenceMediaDescriptor | null)[];
  referenceAudios?: (ReferenceMediaDescriptor | null)[];
  preparedAudioIds?: string[];
  characterIds?: string[];
  klingVideoElements?: KlingVideoElementInput[];
  klingSubjects?: KlingSubjectInput[];
  isMultiShot?: boolean;
  multiPrompts?: VideoMultiPromptInput[];
  elements?: ImageElementDescriptor[];
  elementImageUrls?: string[];
  startImageUrl?: string | null;
  endImageUrl?: string | null;
  mode?: string;
  aspectRatio?: string;
  sound?: boolean;
  duration?: number;
  resolution?: string;
  fixedLens?: boolean;
  referenceMode?: 'frames' | 'elements';
  startFrame?: RemixMediaAssetDescriptor | null;
  endFrame?: RemixMediaAssetDescriptor | null;
  seedanceAssets?: SeedanceAssetCollections | null;
  quotedCostCredits?: number;
  operationalConfig?: GenerationModelOperationalConfig;
  catalogRevision?: string;
  sourceGenerationId?: string | null;
  /** The post the start says it came from (`GenerationMediaSourceOptions.sourcePostId`). */
  sourcePostId?: string | null;
  persistInputMedia?: boolean;
  privateRecipe?: boolean;
  templateContext?: TemplateGenerationContext;
  /** Links the start resolved already, by reference (`GenerationMediaSourceOptions.resolved`). */
  resolvedMediaSources?: ReadonlyMap<string, string>;
  /** The start's reads of its caller's unlocks (`GenerationMediaSourceOptions.recipeCopyReads`). */
  recipeCopyReads?: RecipeCopyReads;
}): Promise<GenerationStartResult> {
  requireKieGenerationConfiguration();
  const {
    supabase,
    creditSupabase,
    userId,
    clientRequestKeyHash = null,
    prompt,
    model,
    references,
    imageUrls = [],
    referenceVideoUrls = [],
    referenceAudioUrls = [],
    referenceVideos,
    referenceAudios,
    preparedAudioIds = [],
    characterIds = [],
    klingVideoElements = [],
    klingSubjects = [],
    isMultiShot = false,
    multiPrompts,
    elements = [],
    elementImageUrls = [],
    startImageUrl = null,
    endImageUrl = null,
    mode = 'std',
    aspectRatio = '9:16',
    sound = false,
    duration = 5,
    resolution: requestedResolution = '720p',
    fixedLens = false,
    referenceMode = 'frames',
    startFrame = null,
    endFrame = null,
    seedanceAssets = null,
    quotedCostCredits,
    operationalConfig,
    catalogRevision,
    sourceGenerationId = null,
    persistInputMedia = true,
    privateRecipe = false,
    templateContext,
    resolvedMediaSources,
  } = params;
  // Kling 3.0 Cinematic's mode decides its size: the unified start and a workflow step pass no
  // resolution, and the row stores the one the run renders at whichever path started it.
  const resolution = model === 'kling-3.0-video' ? kling3VideoResolution(mode) : requestedResolution;

  if (templateContext && !privateRecipe) {
    throw new GenerationServiceError('Template generations must keep their recipe private.', 500);
  }
  // One for the whole start: its references are resolved stage by stage, each with these.
  const mediaSourceOptions: GenerationMediaSourceOptions = {
    templateAssetScope: templateAssetScope(templateContext),
    resolved: resolvedMediaSources,
    recipeCopyReads: params.recipeCopyReads ?? createRecipeCopyReads(),
    sourcePostId: params.sourcePostId ?? null,
  };

  const selectedModel = VIDEO_MODELS[model];
  if (!selectedModel) {
    throw new GenerationServiceError(`Unsupported video model: ${model}`, 400);
  }
  // Kie ended Veo 3.1 Fast and Quality on 2026-12-09. A catalog release published before then
  // still quotes them, and a saved draft or workflow can still name one, so the start says
  // which tier is left, first and before any hold, rather than what that tier could not do.
  assertGenerationRequest(!(model === 'veo-3.1' && isRetiredVeoMode(mode)), VEO_RETIRED_MODE_MESSAGE);
  const runtimeConfig = operationalConfig
    ?? await loadGenerationModelOperationalConfig(model, catalogRevision
      ? { catalogRevision, schemaVersion: 1 }
      : undefined);

  const rawPrompt = typeof prompt === 'string' ? prompt : '';
  const trimmedPrompt = rawPrompt.trim();
  // The shared limit, or the ceiling where the model's provider takes more; its own rule
  // holds the prompt as sent below (assertProviderPromptAccepted).
  const promptMaxLength = startPromptMaxLength(model, { kind: 'video' });
  const normalizedReferences = normalizeReferenceImageInputs(references);
  const normalizedKlingSubjects = normalizeKlingSubjectInputs(klingSubjects);
  const normalizedElements = normalizedReferences.length > 0
    ? normalizedReferences
      .filter((reference) => Boolean(reference.handle))
      .map((reference, index) => ({
        id: `reference-${index + 1}`,
        displayName: reference.displayName,
        handle: reference.handle!,
        storagePath: reference.storagePath,
        sourceGenerationId: reference.sourceGenerationId,
      }) satisfies ImageElementDescriptor)
    : normalizeSubmittedElementDescriptors(elements);
  const normalizedReferenceMode = referenceMode === 'elements' ? 'elements' : 'frames';
  const normalizedStartFrame = normalizeRemixMediaAssetDescriptor(startFrame, 'image');
  const normalizedEndFrame = normalizeRemixMediaAssetDescriptor(endFrame, 'image');
  // The slots the descriptor publishes. Read the clip and audio caps off it too: a literal 3 here
  // outlived the 2026-09-03 release that gave Seedance 2.5 ten of each, so the quote accepted a
  // fourth clip and this path refused it after the upload.
  const videoInputLimits = getVideoInputLimits(model);
  // Wan 2.7 and Grok Imagine Video 1.5 keep a start frame beside their references.
  const takesStartFrameWithReferences = videoInputLimits.startFrameWithReferences === true;
  const combinesFrameWithReferences = takesStartFrameWithReferences && normalizedReferenceMode === 'elements';
  const useLegacyFrameUrls = normalizedReferences.length === 0 && !combinesFrameWithReferences && (
    normalizedReferenceMode === 'frames'
    || Boolean(startImageUrl)
    || Boolean(endImageUrl)
    || Boolean(normalizedStartFrame)
    || Boolean(normalizedEndFrame)
  );
  const rawMultiPrompts = multiPrompts || [];
  const normalizedMultiPrompts = rawMultiPrompts.map((shot, index) => ({
    id: typeof shot.id === 'string' && shot.id.trim() ? shot.id : `shot-${index + 1}`,
    prompt: typeof shot.prompt === 'string' ? shot.prompt.trim() : '',
    duration:
      typeof shot.duration === 'number' && Number.isFinite(shot.duration)
        ? Math.max(1, Math.min(12, Math.round(shot.duration)))
        : 5,
  }));
  const normalizedKlingVideoElements = normalizeKlingVideoElementInputs(
    klingVideoElements,
    extractMentionedHandles([trimmedPrompt, ...normalizedMultiPrompts.map((shot) => shot.prompt)]),
  );

  if (isMultiShot) {
    assertGenerationRequest(
      selectedModel.supportsMultiShot,
      `${selectedModel.displayName} does not support multi-shot video generation.`
    );
    assertGenerationRequest(
      normalizedMultiPrompts.length > 0,
      'At least one shot is required for multi-shot mode.'
    );
    assertGenerationRequest(
      normalizedMultiPrompts.every((shot) => shot.prompt.length > 0),
      'All multi-shot entries need a text prompt.'
    );
    normalizedMultiPrompts.forEach((shot, index) => assertPromptWithinLimit(shot.prompt, { shotIndex: index, maxLength: promptMaxLength }));
    // The run's own prompt rides along unseen: both creators hide it behind the shots and
    // Kling 3.0 is sent none of it, so it is held only to the most a prompt box takes. Where
    // the provider is sent it (Kling O3), its rule below holds it to the model's figure.
    assertPromptWithinLimit(trimmedPrompt, { maxLength: GENERATION_PROMPT_CEILING });
  } else {
    trimPrompt(prompt, 'A prompt is required to generate a video.', { maxLength: promptMaxLength });
  }
  assertGenerationPromptsAllowed(
    [prompt, ...normalizedMultiPrompts.map((shot) => shot.prompt)],
    { userId, model },
  );

  const videoElementSupport = getVideoElementSupport(model, { mode, isMultiShot });
  const isSeedance2Family = isSeedance2VideoModelId(model);
  // minimax-h3's provider branch consumes reference_video_urls/reference_audio_urls, so
  // omitting it here silently discarded every clip and track the user attached.
  const supportsMultimodalReferences = isSeedance2Family
    || model === 'wan-2.7'
    || model === 'gemini-omni-video'
    || model === 'minimax-h3'
    || model === 'gemini-omni-1.1-flash'
    || model === 'wan-3.0'
    || model === 'wan-3.0-prime'
    || model === 'happywan'
    || model === 'happywan-prime'
    || model === 'magi-2';
  const resolvedReferenceImageUrls = normalizedReferences.length > 0
    ? await resolveMediaUrls(
        supabase,
        normalizedReferences.map((reference) => reference.url),
        userId,
        mediaSourceOptions,
      )
    : useLegacyFrameUrls
      ? []
      : await resolveMediaUrls(
          supabase,
          normalizeMediaUrlList(imageUrls),
          userId,
          mediaSourceOptions,
        );
  const resolvedReferenceVideoUrls = supportsMultimodalReferences
    ? await resolveMediaUrls(
        supabase,
        normalizeMediaUrlList(referenceVideoUrls),
        userId,
        mediaSourceOptions,
      )
    : [];
  const resolvedReferenceAudioUrls = supportsMultimodalReferences
    ? await resolveMediaUrls(
        supabase,
        normalizeMediaUrlList(referenceAudioUrls),
        userId,
        mediaSourceOptions,
      )
    : [];
  const normalizedPreparedAudioIds = model === 'gemini-omni-video'
    ? Array.from(new Set(preparedAudioIds.map((value) => value.trim()).filter(Boolean)))
    : [];
  const normalizedCharacterIds = model === 'gemini-omni-video'
    ? Array.from(new Set(characterIds.map((value) => value.trim()).filter(Boolean)))
    : [];
  const resolvedKlingVideoElements = model === 'kling-3.0-video'
    ? await Promise.all(normalizedKlingVideoElements.map(async (element) => ({
        ...element,
        url: await resolveGenerationMediaSource(
          supabase,
          element.url,
          userId,
          mediaSourceOptions,
        ),
      })))
    : [];
  const resolvedKlingSubjects = model === 'kling-o3'
    ? await Promise.all(normalizedKlingSubjects.map(async (subject) => ({
        ...subject,
        imageUrls: await Promise.all(subject.images.map((image) => resolveGenerationMediaSource(
          supabase,
          image.url,
          userId,
          mediaSourceOptions,
        ))),
      })))
    : [];
  const resolvedElementImageUrls = normalizedReferences.length > 0
    ? resolvedReferenceImageUrls.filter((_url, index) => Boolean(normalizedReferences[index]?.handle))
    : await resolveMediaUrls(
        supabase,
        normalizeMediaUrlList(elementImageUrls),
        userId,
        mediaSourceOptions,
      );
  const resolvedLegacyImageUrls = normalizedReferences.length > 0
    ? []
    : useLegacyFrameUrls
      ? await resolveMediaUrls(
          supabase,
          normalizeMediaUrlList(imageUrls),
          userId,
          mediaSourceOptions,
        )
      : [];
  // The reference pictures the provider is sent. They arrive as one list (`references`,
  // `imageUrls`) or, from the creators, as named elements with a list of their own.
  // The checks below and four provider branches used to read the first kind only, so a
  // named picture was described in the prompt, kept as an input, and never sent.
  const providerReferenceImageUrls = resolvedReferenceImageUrls.length > 0
    ? resolvedReferenceImageUrls
    : resolvedElementImageUrls;
  // Each of those pictures as it was submitted, in the same order.
  const providerReferenceImageSources = normalizedReferences.length > 0
    ? normalizedReferences.map((reference) => reference.url)
    : resolvedReferenceImageUrls.length > 0
      ? normalizeMediaUrlList(imageUrls)
      : normalizeMediaUrlList(elementImageUrls);
  const totalReferenceImageCount = providerReferenceImageUrls.length;

  if (totalReferenceImageCount > 0 && !videoElementSupport.enabled) {
    throw new GenerationServiceError(
      videoElementSupport.reason || 'Image references are not available in this video mode.',
      400
    );
  }

  if (totalReferenceImageCount > videoElementSupport.maxElements) {
    throw new GenerationServiceError(
      `This video mode supports up to ${videoElementSupport.maxElements} image reference${videoElementSupport.maxElements === 1 ? '' : 's'}.`,
      400
    );
  }

  if (isSeedance2Family && resolvedReferenceVideoUrls.length > videoInputLimits.videos) {
    throw new GenerationServiceError(
      `${selectedModel.displayName} supports up to ${videoInputLimits.videos} reference video${videoInputLimits.videos === 1 ? '' : 's'} per run.`,
      400
    );
  }

  if (isSeedance2Family && resolvedReferenceAudioUrls.length > videoInputLimits.audios) {
    throw new GenerationServiceError(
      `${selectedModel.displayName} supports up to ${videoInputLimits.audios} reference audio file${videoInputLimits.audios === 1 ? '' : 's'} per run.`,
      400
    );
  }

  if (model === 'wan-2.7' && (
    totalReferenceImageCount
    + resolvedReferenceVideoUrls.length
    + resolvedReferenceAudioUrls.length
  ) > 5) {
    throw new GenerationServiceError(
      'Wan 2.7 supports up to 5 reusable image, video, and audio references in total.',
      400
    );
  }

  if (model === 'wan-2.7' && resolvedReferenceAudioUrls.length > 1) {
    throw new GenerationServiceError('Wan 2.7 supports one reference voice per run.', 400);
  }

  if (model === 'gemini-omni-video' && resolvedReferenceVideoUrls.length > 1) {
    throw new GenerationServiceError('Gemini Omni supports one reference video per run.', 400);
  }

  if (model === 'gemini-omni-video' && totalReferenceImageCount + (resolvedReferenceVideoUrls.length * 2) > 7) {
    throw new GenerationServiceError('Gemini Omni supports seven reference slots; a video uses two slots.', 400);
  }
  if (model === 'gemini-omni-video' && normalizedPreparedAudioIds.length > 3) {
    throw new GenerationServiceError('Gemini Omni supports up to 3 prepared voice references.', 400);
  }
  if (model === 'gemini-omni-video' && normalizedCharacterIds.length > 3) {
    throw new GenerationServiceError('Gemini Omni supports up to 3 prepared character references.', 400);
  }
  if (model === 'gemini-omni-video' && totalReferenceImageCount + (resolvedReferenceVideoUrls.length * 2) + normalizedCharacterIds.length > 7) {
    throw new GenerationServiceError('Gemini Omni supports seven reference slots; videos use two and characters use one.', 400);
  }

  if (normalizedKlingVideoElements.length > 0 && model !== 'kling-3.0-video') {
    throw new GenerationServiceError(
      'Kling video elements are only available for Kling 3.0 Cinematic.',
      400
    );
  }

  if (resolvedKlingVideoElements.length > 3) {
    throw new GenerationServiceError(
      'Kling 3.0 Video supports up to 3 named video elements per run.',
      400
    );
  }

  if (normalizedKlingSubjects.length > 0 && model !== 'kling-o3') {
    throw new GenerationServiceError(
      'Named multi-image subjects are only available for Kling O3.',
      400
    );
  }

  if (resolvedKlingSubjects.length > KLING_SUBJECT_MAX_COUNT) {
    throw new GenerationServiceError(
      `Kling O3 supports up to ${KLING_SUBJECT_MAX_COUNT} named subjects per run.`,
      400
    );
  }

  for (const subject of resolvedKlingSubjects) {
    if (subject.imageUrls.length < KLING_SUBJECT_MIN_IMAGES || subject.imageUrls.length > KLING_SUBJECT_MAX_IMAGES) {
      throw new GenerationServiceError(
        `Each Kling O3 named subject needs ${KLING_SUBJECT_MIN_IMAGES} to ${KLING_SUBJECT_MAX_IMAGES} images (${subject.displayName} has ${subject.imageUrls.length}).`,
        400
      );
    }
  }

  if (resolvedKlingSubjects.length > 0 && (imageUrls.length > 0 || startImageUrl || endImageUrl || references?.length)) {
    // The provider allows mixing subjects with flat references under a combined
    // cap matrix; the app keeps the first release simple and unambiguous.
    throw new GenerationServiceError(
      'Kling O3 named subjects replace reference images and frames for this run.',
      400
    );
  }

  const resolvedStartImageUrl = startImageUrl
    ? await resolveGenerationMediaSource(
        supabase,
        startImageUrl,
        userId,
        mediaSourceOptions,
      )
    : null;
  const resolvedEndImageUrl = endImageUrl
    ? await resolveGenerationMediaSource(
        supabase,
        endImageUrl,
        userId,
        mediaSourceOptions,
      )
    : null;

  const startFrameUrl = resolvedStartImageUrl || resolvedLegacyImageUrls[0] || null;
  const endFrameUrl = resolvedEndImageUrl || resolvedLegacyImageUrls[1] || null;
  // Every provider reads frames positionally, and all but MiniMax refuse a last frame on
  // its own (Seedance 2.5: "last_frame_url cannot be passed alone"). Filtering the pair
  // down to a list used to promote a lone end frame to the first slot, so the run
  // silently started on the image the user meant it to end on.
  if (endFrameUrl && !startFrameUrl && model !== 'minimax-h3') {
    throw new GenerationServiceError(
      'Add a start frame to use an end frame with this model.',
      400
    );
  }
  const frameImageUrls = [startFrameUrl, endFrameUrl].filter((url): url is string => Boolean(url));
  if (totalReferenceImageCount > 0 && frameImageUrls.length > 0 && !combinesFrameWithReferences) {
    throw new GenerationServiceError(
      'Image references cannot be combined with start or end frames in the same run.',
      400
    );
  }

  if (isMultiShot && frameImageUrls.length > 1) {
    throw new GenerationServiceError(
      'End frames are not available in multi-shot mode.',
      400
    );
  }

  // The catalog's own word on an end frame. A list of model ids kept here drifted from it: Kling O3
  // was sent its frame pair as pictures and HappyHorse 1.1 lost its end frame after the hold,
  // because a workflow or template run's quote counts no frames.
  if (!videoInputLimits.endFrame && frameImageUrls.length > 1) {
    throw new GenerationServiceError(
      `${selectedModel.displayName} supports a start frame only.`,
      400
    );
  }

  if (model === 'hailuo-2.3' && frameImageUrls.length === 0) {
    throw new GenerationServiceError('Hailuo 2.3 requires a start image.', 400);
  }

  // vidu-q4 has no text-only endpoint: image-to-video requires its start frame and
  // reference-to-video at least one picture (docs/model-api-references/vidu-q4.md).
  if (model === 'vidu-q4' && frameImageUrls.length === 0 && totalReferenceImageCount === 0) {
    throw new GenerationServiceError('Vidu Q4 needs a start frame or at least one reference picture.', 400);
  }

  // muse/video-2-0 has no frame field: a picture opens the clip only as a reference the prompt
  // says to open on (docs/model-api-references/muse-video-2-0.md), so a frame is refused here
  // rather than dropped after the hold.
  if (model === 'muse-video-2.0' && frameImageUrls.length > 0) {
    throw new GenerationServiceError(
      'Muse Video 2.0 takes reference pictures, not a start frame: attach the picture as a reference and say in the prompt that the clip opens on it.',
      400,
    );
  }

  // google/gemini-omni-flash-1-1: one video_list item, "occupying two image slots" of
  // seven; and both image_urls and video_list are "mutually exclusive with the
  // first-frame image".
  if (model === 'gemini-omni-1.1-flash' && resolvedReferenceVideoUrls.length > 1) {
    throw new GenerationServiceError('Gemini Omni 1.1 Flash supports one reference video per run.', 400);
  }
  if (model === 'gemini-omni-1.1-flash' && totalReferenceImageCount + (resolvedReferenceVideoUrls.length * 2) > 7) {
    throw new GenerationServiceError('Gemini Omni 1.1 Flash supports seven reference slots; a video uses two.', 400);
  }
  // google/gemini-omni-flash-1-2: "First and last frame: required, 3–10", where a first frame
  // alone or text reaches 15 (docs/model-api-references/gemini-omni-1-2-flash.md).
  if (model === 'gemini-omni-1.2-flash'
    && frameImageUrls.length > 1
    && duration > GEMINI_OMNI_1_2_FRAME_PAIR_MAX_DURATION_SECONDS) {
    throw new GenerationServiceError(geminiOmni12FramePairRefusal(), 400);
  }
  // wan/3-0-video: reference_*_urls "Cannot be provided together with the first-frame /
  // last-frame parameters"; up to 5 clips and 5 audio files; and with reference clips
  // "input video duration + output duration ≤ 30", so the output stays at 15 s.
  // happywan/video shares the fields and the exclusivity, with 45 s of clips and an output to
  // 45 s inside its 90 (docs/model-api-references/happywan.md), so only the count caps apply.
  const isWan3 = model === 'wan-3.0' || model === 'wan-3.0-prime';
  const isWan3Body = isWan3 || model === 'happywan' || model === 'happywan-prime';
  // magi-2/reference-to-video is an endpoint of its own with no frame field, "up to 10 images,
  // 5 videos and 5 audio clips" (docs/model-api-references/magi-2.md): the same three refusals.
  const takesClipsApartFromFrames = isWan3Body || model === 'magi-2';
  if (takesClipsApartFromFrames && resolvedReferenceVideoUrls.length > videoInputLimits.videos) {
    throw new GenerationServiceError(
      `${selectedModel.displayName} supports up to ${videoInputLimits.videos} reference videos per run.`,
      400
    );
  }
  if (takesClipsApartFromFrames && resolvedReferenceAudioUrls.length > videoInputLimits.audios) {
    throw new GenerationServiceError(
      `${selectedModel.displayName} supports up to ${videoInputLimits.audios} reference audio files per run.`,
      400
    );
  }
  if (isWan3
    && (totalReferenceImageCount > 0 || resolvedReferenceVideoUrls.length > 0 || resolvedReferenceAudioUrls.length > 0)
    && duration > WAN_3_REFERENCE_MAX_DURATION_SECONDS) {
    throw new GenerationServiceError(
      `${selectedModel.displayName} reference runs may be at most ${WAN_3_REFERENCE_MAX_DURATION_SECONDS} seconds, so the clip and its references fit in 30.`,
      400
    );
  }
  if ((takesClipsApartFromFrames || model === 'gemini-omni-1.1-flash')
    && frameImageUrls.length > 0
    && (resolvedReferenceVideoUrls.length > 0 || resolvedReferenceAudioUrls.length > 0)) {
    throw new GenerationServiceError(
      `${selectedModel.displayName} takes reference clips or frames, not both in one run.`,
      400
    );
  }

  if (normalizedElements.length > 0 && normalizedElements.length !== resolvedElementImageUrls.length) {
    throw new GenerationServiceError(
      'Element metadata does not match the uploaded video element images.',
      400
    );
  }

  const activePrompt = isMultiShot ? '' : trimmedPrompt;
  // The clips and tracks the provider is sent as plain files, each with the name it reads that file
  // by ("Video1") for the @handle the creator gave it (reference-media-names.ts).
  const pictureHandles = normalizedElements.map((element) => element.handle);
  const clipHandles = resolvedReferenceVideoUrls.map((_url, index) => mentionHandle(referenceVideos?.[index]?.handle));
  const trackHandles = resolvedReferenceAudioUrls.map((_url, index) => mentionHandle(referenceAudios?.[index]?.handle));
  const referenceMediaNames = referenceMediaPromptNames(model, { clips: clipHandles, tracks: trackHandles, taken: pictureHandles });
  const validPromptHandles = [
    ...pictureHandles,
    ...referenceMediaNames.keys(),
    ...resolvedKlingVideoElements.map((element) => element.handle),
    ...resolvedKlingSubjects.map((subject) => subject.handle),
  ];
  const unknownPromptHandles = !isMultiShot
    ? findUnknownPromptHandles(activePrompt, validPromptHandles)
    : [];
  if (unknownPromptHandles.length > 0) {
    throw new GenerationServiceError(
      `Unknown element mention${unknownPromptHandles.length > 1 ? 's' : ''}: ${unknownPromptHandles.join(', ')}`,
      400
    );
  }

  // Named before the pictures' legend is written, so the legend's own lines are never rewritten.
  const promptWithMediaNames = replacePromptHandles(trimmedPrompt, referenceMediaNames);
  const compiledPrompt = normalizedElements.length > 0
    ? compilePromptWithElements(promptWithMediaNames, normalizedElements, 'video')
    : promptWithMediaNames;
  if (isMultiShot && (model === 'kling-3.0-video' || model === 'kling-o3')) {
    const unknownShotHandles = normalizedMultiPrompts.flatMap((shot) =>
      findUnknownPromptHandles(shot.prompt, validPromptHandles)
    );
    const uniqueUnknownShotHandles = Array.from(new Set(unknownShotHandles));
    if (uniqueUnknownShotHandles.length > 0) {
      throw new GenerationServiceError(
        `Unknown element mention${uniqueUnknownShotHandles.length > 1 ? 's' : ''}: ${uniqueUnknownShotHandles.join(', ')}`,
        400
      );
    }
  }
  // Kling O3's three endpoints refuse a prompt with nothing in it, and both creators
  // leave the run's own prompt empty in multi-shot mode, so the first shot's prompt,
  // as the shots are sent, stands in for it.
  const klingO3Prompt = compiledPrompt || (isMultiShot ? normalizedMultiPrompts[0]?.prompt ?? '' : '');
  // Kling 4.0 reads its pictures by place, `@image_1` …, not by the legend the other models are
  // sent, and refuses a request whose prompt has an @ naming nothing it declares. So it is sent
  // the typed prompt with each picture's @handle as the name of its place, and a mention that
  // would name nothing is refused here, before anything is held (kling-4-prompt.ts). The handles
  // are those of the pictures the provider is sent, in order; a run of frames or text sends none
  // and can name nothing.
  const isKling4Family = model === 'kling-4.0' || model === 'kling-4.0-flash';
  const isKling45References = model === 'kling-4.5-preview' && providerReferenceImageUrls.length > 0;
  const kling4PictureHandles = (isKling4Family || isKling45References) && providerReferenceImageUrls.length > 0
    ? normalizedReferences.length > 0
      ? normalizedReferences.map((reference) => reference.handle)
      : resolvedReferenceImageUrls.length > 0
        ? providerReferenceImageUrls.map(() => null)
        : normalizedElements.map((element) => element.handle)
    : [];
  const kling4Prompt = isKling4Family
    ? kling4ProviderPrompt(trimmedPrompt, kling4PictureHandles)
    : null;
  if (kling4Prompt && kling4Prompt.undeclaredMentions.length > 0) {
    throw new GenerationServiceError(
      kling4UndeclaredMentionRefusal(kling4Prompt.undeclaredMentions, kling4PictureHandles.length, selectedModel.displayName),
      400,
      PROVIDER_INPUT_REFUSED,
    );
  }
  // Kling 4.5 Preview names its reference pictures as Kling 4.0 does and refuses no other @, and a
  // draft of its (Preview) must name every one of them (kling-4-prompt.ts).
  const kling45Prompt = isKling45References
    ? kling45ReferencePrompt(trimmedPrompt, kling4PictureHandles, { draft: isPreviewRun({ model, resolution }) })
    : null;
  // Muse Video 2.0 reads its pictures by place, `@Image1` …, as Kling 4.0 does by its own names,
  // so it too is sent the typed prompt with each picture's @handle as the name of its place
  // (muse-prompt.ts), not the legend the other models are sent.
  const musePrompt = model === 'muse-video-2.0'
    ? museProviderPrompt(
      trimmedPrompt,
      providerReferenceImageUrls.length === 0
        ? []
        : normalizedReferences.length > 0
          ? normalizedReferences.map((reference) => reference.handle)
          : resolvedReferenceImageUrls.length > 0
            ? providerReferenceImageUrls.map(() => null)
            : normalizedElements.map((element) => element.handle),
    )
    : null;
  // PixVerse sends each named picture with its @handle, without the `@` and cut to 30
  // characters, as its `ref_name` (pixverse-v6.md, pixverse-v7.md). V7 reads `@name` only with a
  // space after it (pixverse-v7-prompt.ts), so a V7 run with pictures is sent that spaced prompt,
  // and the check below holds the prompt as sent to the provider's limit.
  const pixverseRefNames = selectedModel.provider === 'pixverse'
    ? providerReferenceImageUrls.map((_url, index) => {
      const handle = normalizedReferences.length > 0
        ? normalizedReferences[index]?.handle
        : normalizedElements[index]?.handle;
      return handle ? handle.replace(/^@/, '').slice(0, 30) : null;
    })
    : [];
  const pixverseV7Prompt = model === 'pixverse-v7' && providerReferenceImageUrls.length > 0
    ? pixverseV7ProviderPrompt(compiledPrompt, pixverseRefNames.filter((name): name is string => Boolean(name)))
    : null;
  // What the provider is sent, held to its limits for the model before anything is
  // held. Kling 3.0's multi-shot body carries its shots and no prompt of its own.
  assertProviderPromptAccepted(model, {
    prompt: model === 'kling-o3'
      ? klingO3Prompt
      : kling4Prompt
        ? kling4Prompt.prompt
        : kling45Prompt !== null
          ? kling45Prompt
          : musePrompt !== null
            ? musePrompt
            : pixverseV7Prompt !== null
              ? pixverseV7Prompt
              : (model === 'kling-3.0-video' && isMultiShot ? null : compiledPrompt),
    typedPrompt: trimmedPrompt || undefined,
    shots: isMultiShot ? normalizedMultiPrompts.map((shot) => shot.prompt) : [],
    hasReferenceImages: totalReferenceImageCount > 0,
    elementHandles: resolvedKlingVideoElements.map((element) => element.handle),
  });
  // The lengths the caller measured (the unified start measures every clip and track it
  // sends), held to the provider's shortest. Clips and tracks only count where this
  // model sends them; a Kling 3.0 clip goes as a named element.
  assertReferenceMediaLongEnough(model, [
    ...(resolvedReferenceVideoUrls.length > 0 ? referenceVideos ?? [] : []).map((descriptor) => ({
      role: 'video' as const,
      durationSeconds: descriptor?.durationSeconds ?? null,
      label: descriptor?.label ?? null,
    })),
    ...(resolvedReferenceAudioUrls.length > 0 ? referenceAudios ?? [] : []).map((descriptor) => ({
      role: 'audio' as const,
      durationSeconds: descriptor?.durationSeconds ?? null,
      label: descriptor?.label ?? null,
    })),
    ...resolvedKlingVideoElements.map((element) => ({
      role: 'element' as const,
      durationSeconds: element.durationSeconds,
      label: element.displayName,
    })),
  ]);
  const hasReusableReference = totalReferenceImageCount > 0
    || resolvedReferenceVideoUrls.length > 0
    || resolvedReferenceAudioUrls.length > 0
  ;
  // Only the start frame rides beside references (wan/2-7-r2v `first_frame`, Grok 1.5's
  // `first_frame_url`); an end frame there was left out after the hold. The creators never send
  // one, and the slot-reporting quote refuses it, but a count-only caller's quote cannot.
  if (combinesFrameWithReferences && hasReusableReference && frameImageUrls.length > 1) {
    throw new GenerationServiceError(
      `${selectedModel.displayName} keeps only a start frame beside references. Remove the end frame, or the references.`,
      400
    );
  }
  const effectiveReferenceMode = hasReusableReference
    ? 'references'
    : frameImageUrls.length > 0
      ? 'frames'
      : normalizedReferenceMode;
  // The recipe has a word of its own for a run whose only references are named pictures:
  // 'elements', which a remix and a bundle's description read. It is the word such a run
  // stored before its pictures were counted, so counting them does not change it.
  const onlyNamedReferencePictures = resolvedElementImageUrls.length > 0
    && resolvedReferenceImageUrls.length === 0
    && resolvedReferenceVideoUrls.length === 0
    && resolvedReferenceAudioUrls.length === 0;
  const recipeReferenceMode = onlyNamedReferencePictures ? 'elements' : effectiveReferenceMode;

  assertGenerationRequest(
    (selectedModel.aspectRatios as readonly string[]).includes(aspectRatio),
    `Unsupported aspect ratio for ${selectedModel.displayName}`
  );
  if (selectedModel.modeOptions.length > 0) {
    assertGenerationRequest(
      selectedModel.modeOptions.some((option) => option.value === mode),
      `Unsupported mode for ${selectedModel.displayName}`
    );
  }
  if (selectedModel.resolutions.length > 0) {
    assertGenerationRequest(
      (selectedModel.resolutions as readonly string[]).includes(resolution),
      `Unsupported resolution for ${selectedModel.displayName}`
    );
  }
  if (model === 'hailuo-2.3' && resolution === '1080P' && duration === 10) {
    throw new GenerationServiceError('Hailuo 2.3 supports 1080P output at 6 seconds only.', 400);
  }
  if (!isMultiShot && selectedModel.provider !== 'veo' && !isValidVideoDuration(model, duration)) {
    throw new GenerationServiceError(`Unsupported duration for ${selectedModel.displayName}`, 400);
  }

  const soundEnabled = selectedModel.supportsSound ? sound : false;
  const totalDuration = isMultiShot
    ? normalizedMultiPrompts.reduce((total, shot) => total + (shot.duration || 0), 0)
    : (selectedModel.provider === 'veo' ? selectedModel.durations[0] : duration);
  const computedCost = getVideoCost(model, {
    mode,
    sound: soundEnabled,
    durationSeconds: totalDuration,
    resolution,
    hasReferenceVideo: resolvedReferenceVideoUrls.length > 0,
    hasReferenceImage: resolvedReferenceImageUrls.length > 0 || frameImageUrls.length > 0,
    hasReusableReference,
  });
  const cost = resolveQuotedGenerationCost(computedCost, quotedCostCredits);
  // The provider is sent every shot, so a multi-shot run costs its shots' total.
  // A quote for less priced some other length (the app used to quote the hidden
  // single-shot duration): charging it would bill less than the run, so the
  // caller is sent back to quote again before anything is held.
  if (isMultiShot && quotedCostCredits !== undefined && computedCost > cost) {
    throw generationCostChangedError();
  }

  let generationId: string | null = null;
  let predictionId: string | null = null;
  // The copies of its tracks the held run stored for the provider, by path.
  const storedTrackCopies: string[] = [];
  try {
    // Every video model, Veo 3.1 included since its move, starts on the jobs API.
    const endpoint = 'https://api.kie.ai/api/v1/jobs/createTask';
    let body: Record<string, unknown>;
    let providerModelId = resolveProviderModelId(runtimeConfig, 'default', selectedModel.apiModelId || mode);
    const isPreview = isPreviewRun({ model, resolution });
    const requestedMode = mode;
    const providerMode = mode;

    if (model === 'kling-3.0-turbo') {
      const firstFrameUrl = frameImageUrls[0] || null;
      providerModelId = resolveProviderModelId(
        runtimeConfig,
        firstFrameUrl ? 'image' : 'text',
        firstFrameUrl ? 'kling/v3-turbo-image-to-video' : 'kling/v3-turbo-text-to-video',
      );
      // Kling v3 Turbo types `duration` as a string ('5'), where grok-imagine
      // types the same field as an integer. Every other Kling branch already
      // sends String(...); this one passed the raw number straight through.
      const input: Record<string, unknown> = {
        prompt: compiledPrompt,
        duration: String(duration),
        resolution,
      };
      if (firstFrameUrl) {
        input.image_urls = [firstFrameUrl];
      } else {
        input.aspect_ratio = aspectRatio;
      }
      body = { model: providerModelId, input };
    } else if (model === 'kling-o3') {
      // Kling O3 (3.0 Omni) renames the fields its 3.0 sibling uses: `audio` for
      // sound, `customize_multi_shots` for multi-shot, and an integer duration.
      const klingO3ImageUrls = providerReferenceImageUrls.length > 0
        ? providerReferenceImageUrls
        : frameImageUrls;
      providerModelId = resolveProviderModelId(
        runtimeConfig,
        providerReferenceImageUrls.length > 0
          ? 'reference'
          : (frameImageUrls.length > 0 ? 'image' : 'text'),
        providerReferenceImageUrls.length > 0
          ? 'kling-3.0-omni/reference-to-video'
          : (frameImageUrls.length > 0
            ? 'kling-3.0-omni/image-to-video'
            : 'kling-3.0-omni/text-to-video'),
      );

      const input: Record<string, unknown> = {
        prompt: klingO3Prompt,
        resolution,
        // kling-3.0-omni/image-to-video: "for image-to-video single-shot, aspect_ratio must
        // be auto"; its three ratios are for custom multi-shot. Text and reference runs
        // take the chosen ratio.
        aspect_ratio: providerReferenceImageUrls.length === 0 && frameImageUrls.length > 0 && !isMultiShot
          ? 'auto'
          : aspectRatio,
        duration: totalDuration,
        audio: soundEnabled,
        customize_multi_shots: Boolean(isMultiShot),
      };

      if (isMultiShot) {
        input.multi_prompt = normalizedMultiPrompts.map((shot) => ({
          prompt: shot.prompt,
          duration: shot.duration,
        }));
      }

      if (klingO3ImageUrls.length > 0) {
        input.image_urls = klingO3ImageUrls;
      }

      if (resolvedKlingSubjects.length > 0) {
        // Multi-image named subjects, referenced in the prompt as @name.
        // Field shape live-verified 2026-08-24 (see the playbook doc).
        input.elements = resolvedKlingSubjects.map((subject) => ({
          name: subject.handle.replace(/^@/, ''),
          description: subject.description,
          element_input_urls: subject.imageUrls,
        }));
      }

      body = { model: providerModelId, input };
    } else if (isKling4Family) {
      // docs/model-api-references/kling-4-0.md: a frame pair goes to keyframe-to-video as
      // first_frame_url and last_frame_url, which take the run's shape from the first frame;
      // text and reference pictures go to reference-to-video, which "behaves as plain
      // text-to-video" with no materials. Both type duration as an integer, and neither takes a
      // sound field: with no clip, audio is always generated. The Flash tier
      // (kling-4-0-flash.md) has the same two endpoints under its own ids, and its keyframe one
      // takes a first frame only, which the catalog's end-frame check holds it to above.
      const usesFrames = providerReferenceImageUrls.length === 0 && frameImageUrls.length > 0;
      const kling4ProviderIds = model === 'kling-4.0-flash'
        ? { keyframe: 'kling-4.0/flash-keyframe-to-video', reference: 'kling-4.0/flash-reference-to-video' }
        : { keyframe: 'kling-4.0/keyframe-to-video', reference: 'kling-4.0/reference-to-video' };
      providerModelId = resolveProviderModelId(
        runtimeConfig,
        usesFrames ? 'image' : (providerReferenceImageUrls.length > 0 ? 'reference' : 'text'),
        usesFrames ? kling4ProviderIds.keyframe : kling4ProviderIds.reference,
      );
      const input: Record<string, unknown> = {
        prompt: kling4Prompt?.prompt ?? trimmedPrompt,
        duration,
        resolution,
      };
      if (usesFrames) {
        input.first_frame_url = frameImageUrls[0];
        if (frameImageUrls[1]) input.last_frame_url = frameImageUrls[1];
      } else {
        input.aspect_ratio = aspectRatio;
        if (providerReferenceImageUrls.length > 0) input.image_urls = providerReferenceImageUrls;
      }
      body = { model: providerModelId, input };
    } else if (model === 'kling-4.5-preview') {
      // docs/model-api-references/kling-4-5-preview.md (2026-12-16): text with `aspect_ratio` on
      // text-to-video, `first_frame_url` (and optionally `last_frame_url`) on image-to-video,
      // whose output takes the first frame's shape and which refuses any field it does not
      // declare, so no ratio is sent there, or one to nine `image_urls` with `aspect_ratio` on
      // reference-to-video (2026-12-26). `duration` is an integer and always sent, so the
      // quote is the bill (omitted, Kie bills the prompt's length or 30 s). Audio is always
      // generated, so there is no sound field. The image endpoint's prompt is optional.
      const usesReferences = providerReferenceImageUrls.length > 0;
      const usesFrames = !usesReferences && frameImageUrls.length > 0;
      const kling45Variant = usesReferences ? 'reference' : usesFrames ? 'image' : 'text';
      providerModelId = resolveProviderModelId(
        runtimeConfig,
        kling45Variant,
        `kling-4.5-preview/${kling45Variant}-to-video`,
      );
      // A preview is Kie's draft mode, 480p only, on every endpoint; `draft` is left out of any
      // other run, whose video Kie cannot render again. The row keeps 'preview', which is how a
      // finish finds it (seedance-preview-finish-service.ts).
      const input: Record<string, unknown> = {
        ...(compiledPrompt || !usesFrames ? { prompt: kling45Prompt ?? compiledPrompt } : {}),
        ...(isPreview ? { resolution: '480p', draft: true } : { resolution }),
        duration,
      };
      if (usesFrames) {
        input.first_frame_url = frameImageUrls[0];
        if (frameImageUrls[1]) input.last_frame_url = frameImageUrls[1];
      } else {
        input.aspect_ratio = aspectRatio;
        if (usesReferences) input.image_urls = providerReferenceImageUrls;
      }
      body = { model: providerModelId, input };
    } else if (selectedModel.provider === 'muse') {
      // docs/model-api-references/muse-video-2-0.md (2026-12-19): one endpoint, whose input
      // refuses any field it does not name. Pictures go as `reference_images`, read as @Image1 …
      // in the order sent (the prompt's @names rewritten above). `ratio` is the shape and
      // `resolution` always 720p; `duration` is always a whole number of seconds, never Kie's -1,
      // so the quote is the bill. Audio is always generated, so there is no sound field. Kie's
      // content check is asked for, as for the other models that offer one. Its one id is the
      // entry's own, resolved as `providerModelId` above.
      const input: Record<string, unknown> = {
        prompt: musePrompt ?? trimmedPrompt,
        ratio: aspectRatio,
        resolution: '720p',
        duration,
        nsfw_checker: true,
      };
      if (providerReferenceImageUrls.length > 0) input.reference_images = providerReferenceImageUrls;
      body = { model: providerModelId, input };
    } else if (selectedModel.provider === 'magi') {
      // docs/model-api-references/magi-2.md (2026-12-24): text, a start frame with an optional end
      // frame, or references, each an endpoint of its own. image-to-video names no `aspect_ratio`,
      // since the clip takes its first frame's shape. `duration` is always a whole number of
      // seconds, so the quote is the bill; sound on or off costs the same; `seed` is left to Kie.
      const usesReferences = providerReferenceImageUrls.length > 0
        || resolvedReferenceVideoUrls.length > 0
        || resolvedReferenceAudioUrls.length > 0;
      const magiVariant = usesReferences ? 'reference' : (frameImageUrls.length > 0 ? 'image' : 'text');
      providerModelId = resolveProviderModelId(runtimeConfig, magiVariant, `magi-2/${magiVariant}-to-video`);
      const input: Record<string, unknown> = {
        prompt: compiledPrompt,
        duration,
        resolution,
        generate_audio: soundEnabled,
      };
      if (magiVariant === 'image') {
        input.first_frame_url = frameImageUrls[0];
        if (frameImageUrls[1]) input.last_frame_url = frameImageUrls[1];
      } else {
        input.aspect_ratio = aspectRatio;
      }
      if (providerReferenceImageUrls.length > 0) input.reference_image_urls = providerReferenceImageUrls;
      if (resolvedReferenceVideoUrls.length > 0) input.reference_video_urls = resolvedReferenceVideoUrls;
      if (resolvedReferenceAudioUrls.length > 0) input.reference_audio_urls = resolvedReferenceAudioUrls;
      body = { model: providerModelId, input };
    } else if (selectedModel.provider === 'minimax') {
      const usesReferences = providerReferenceImageUrls.length > 0
        || resolvedReferenceVideoUrls.length > 0
        || resolvedReferenceAudioUrls.length > 0;
      providerModelId = resolveProviderModelId(
        runtimeConfig,
        usesReferences ? 'reference' : (frameImageUrls.length > 0 ? 'image' : 'text'),
        usesReferences
          ? 'minimax-h3/reference-to-video'
          : (frameImageUrls.length > 0 ? 'minimax-h3/image-to-video' : 'minimax-h3/text-to-video'),
      );

      const input: Record<string, unknown> = {
        prompt: compiledPrompt,
        duration,
        resolution,
      };

      if (usesReferences) {
        input.aspect_ratio = aspectRatio;
        if (providerReferenceImageUrls.length > 0) input.reference_image_urls = providerReferenceImageUrls;
        if (resolvedReferenceVideoUrls.length > 0) input.reference_video_urls = resolvedReferenceVideoUrls;
        if (resolvedReferenceAudioUrls.length > 0) input.reference_audio_urls = resolvedReferenceAudioUrls;
      } else if (frameImageUrls.length > 0) {
        // minimax-h3/image-to-video: "Either first_frame_url or last_frame_url must be
        // provided" — a last-only run is legal here and must keep its field.
        if (startFrameUrl) input.first_frame_url = startFrameUrl;
        if (endFrameUrl) input.last_frame_url = endFrameUrl;
      } else {
        input.aspect_ratio = aspectRatio;
      }

      body = { model: providerModelId, input };
    } else if (selectedModel.provider === 'kling') {
      const input: Record<string, unknown> = {
        mode,
        aspect_ratio: aspectRatio,
        sound: soundEnabled,
        multi_shots: Boolean(isMultiShot),
        duration: String(totalDuration),
      };

      if (isMultiShot) {
        input.multi_prompt = normalizedMultiPrompts.map((shot) => ({
          prompt: shot.prompt,
          duration: shot.duration,
        }));
      } else {
        input.prompt = compiledPrompt;
      }

      if (frameImageUrls.length > 0) {
        input.image_urls = frameImageUrls;
      }

      if (resolvedKlingVideoElements.length > 0) {
        // Kie's kling-3.0/video schema (re-read 2026-09-04) carries one media field per
        // element, `element_input_urls`, for images and videos alike; the
        // `element_input_video_urls` name the June capture documented is gone, and
        // `start_time`/`end_time` window a video element through the same field.
        input.kling_elements = resolvedKlingVideoElements.map((element) => ({
          name: element.handle.replace(/^@/, ''),
          description: element.displayName,
          element_input_urls: [element.url],
        }));
      }

      body = {
        model: providerModelId,
        input,
      };
    } else if (selectedModel.provider === 'seedance') {
      if (isSeedance2Family) {
        // A Seedance 2.5 preview is Kie's draft mode: 480p, which is all `draft` allows. Its
        // row keeps 'preview', which is how a finish finds it (seedance-preview-finish-service.ts).
        const input: Record<string, unknown> = {
          prompt: compiledPrompt,
          resolution: isPreview ? '480p' : resolution,
          // bytedance/seedance-2-5-flash: "First-frame and first-and-last-frame requests only
          // support `adaptive`", so a run that sends a frame follows its picture there.
          aspect_ratio: model === 'seedance-2-5-flash' && effectiveReferenceMode === 'frames' && frameImageUrls.length > 0
            ? 'adaptive'
            : aspectRatio,
          duration,
          generate_audio: soundEnabled,
          web_search: false,
          // Still listed for 2.5, 2.6, 2.5 Flash and 2.6 Flash; `deprecated: true` for Seedance 2
          // and Fast, and gone from Mini's spec, so only those four are sent it.
          ...(model === 'seedance-2-5' || model === 'seedance-2-6' || model === 'seedance-2-5-flash' || model === 'seedance-2-6-flash'
            ? { return_last_frame: false }
            : {}),
          ...(isPreview ? { draft: true } : {}),
        };

        if (effectiveReferenceMode === 'frames') {
          if (frameImageUrls[0]) input.first_frame_url = frameImageUrls[0];
          if (frameImageUrls[1]) input.last_frame_url = frameImageUrls[1];
        } else {
          // A file prepared as a Seedance asset goes by the asset's id. The run keeps,
          // and the unified start measured, the file's own link.
          const preparedIds = preparedSeedanceAssetIds(seedanceAssets);
          const preferPrepared = (sources: string[], urls: string[]) => (
            urls.map((url, index) => preparedIds.get(sources[index] ?? '') ?? url)
          );
          if (providerReferenceImageUrls.length > 0) {
            input.reference_image_urls = preferPrepared(providerReferenceImageSources, providerReferenceImageUrls);
          }
          if (resolvedReferenceVideoUrls.length > 0) {
            input.reference_video_urls = preferPrepared(normalizeMediaUrlList(referenceVideoUrls), resolvedReferenceVideoUrls);
          }
          if (resolvedReferenceAudioUrls.length > 0) {
            input.reference_audio_urls = preferPrepared(normalizeMediaUrlList(referenceAudioUrls), resolvedReferenceAudioUrls);
          }
        }

        // Every asset id the run sends, bare or in a file's place, runs the file it was prepared from:
        // one prepared from a recipe file runs only for its preparer, while the unlock still holds
        // (owner, 2026-11-04). Asked before anything is held or sent.
        const assetUse = await checkSeedanceAssetsUsable({
          viewerUserId: userId,
          assetIds: seedanceAssetIdsSent(input),
          pairedSources: preparedSeedanceAssetSources(seedanceAssets),
          reads: mediaSourceOptions.recipeCopyReads,
        });
        if (!assetUse.ok) {
          throw new GenerationServiceError(assetUse.message, assetUse.status);
        }

        body = {
          model: providerModelId,
          input,
        };
      } else {
        const input: Record<string, unknown> = {
          prompt: compiledPrompt,
          aspect_ratio: aspectRatio,
          resolution,
          duration: String(duration),
          fixed_lens: fixedLens,
          generate_audio: soundEnabled,
        };

        if (providerReferenceImageUrls.length > 0) {
          input.input_urls = providerReferenceImageUrls;
        } else if (frameImageUrls.length > 0) {
          input.input_urls = frameImageUrls;
        }

        body = {
          model: providerModelId,
          input,
        };
      }
    } else if (selectedModel.provider === 'wan') {
      const input: Record<string, unknown> = {
        prompt: compiledPrompt,
        resolution,
        duration,
        prompt_extend: true,
        // Condensed from the Wan reference implementation's default negative
        // stack — the hosted API does not apply one for you (≤500-char field).
        negative_prompt: WAN_VIDEO_DEFAULT_NEGATIVE_PROMPT,
        watermark: false,
      };
      if (effectiveReferenceMode === 'references') {
        // wan/2-7-r2v stops at 10 s; the shared duration control reaches the 15 s that
        // text and image-to-video accept, so the ceiling is enforced per mode here and
        // in the quote rule.
        if (duration > WAN_REFERENCE_MAX_DURATION_SECONDS) {
          throw new GenerationServiceError(
            `Wan 2.7 reference-to-video runs may be at most ${WAN_REFERENCE_MAX_DURATION_SECONDS} seconds.`,
            400
          );
        }
        providerModelId = resolveProviderModelId(runtimeConfig, 'reference', 'wan/2-7-r2v');
        input.aspect_ratio = aspectRatio;
        if (providerReferenceImageUrls.length > 0) input.reference_image = providerReferenceImageUrls;
        if (resolvedReferenceVideoUrls.length > 0) input.reference_video = resolvedReferenceVideoUrls;
        if (resolvedReferenceAudioUrls[0]) input.reference_voice = resolvedReferenceAudioUrls[0];
        if (frameImageUrls[0]) input.first_frame = frameImageUrls[0];
      } else if (frameImageUrls.length > 0) {
        providerModelId = resolveProviderModelId(runtimeConfig, 'image', 'wan/2-7-image-to-video');
        input.first_frame_url = frameImageUrls[0];
        if (frameImageUrls[1]) input.last_frame_url = frameImageUrls[1];
      } else {
        providerModelId = resolveProviderModelId(runtimeConfig, 'text', 'wan/2-7-text-to-video');
        input.ratio = aspectRatio;
      }
      body = { model: providerModelId, input };
    } else if (selectedModel.provider === 'wan-3') {
      // wan/3-0-video and wan/3-0-video-prime share one body
      // (docs/model-api-references/wan-3-0.md, 2026-10-08), and happywan/video and -prime take
      // the same fields by the same names (docs/model-api-references/happywan.md, 2026-12-12;
      // `duration` is always a whole number here, never their default -1): frames travel as
      // first_frame_url and last_frame_url, references as reference_*_urls, never
      // together; `audio` is the sound toggle; resolution is spelled 480P/720P/1080P
      // and the 15 s ceiling on reference runs is applied above. The ratio is left to
      // the model ("adaptive") when a frame sets it.
      const input: Record<string, unknown> = {
        prompt: compiledPrompt,
        resolution,
        duration,
        audio: soundEnabled,
      };
      if (effectiveReferenceMode === 'references') {
        input.aspect_ratio = aspectRatio;
        if (providerReferenceImageUrls.length > 0) input.reference_image_urls = providerReferenceImageUrls;
        if (resolvedReferenceVideoUrls.length > 0) input.reference_video_urls = resolvedReferenceVideoUrls;
        if (resolvedReferenceAudioUrls.length > 0) input.reference_audio_urls = resolvedReferenceAudioUrls;
      } else if (frameImageUrls.length > 0) {
        input.first_frame_url = frameImageUrls[0];
        if (frameImageUrls[1]) input.last_frame_url = frameImageUrls[1];
      } else {
        input.aspect_ratio = aspectRatio;
      }
      body = { model: providerModelId, input };
    } else if (selectedModel.provider === 'pixverse') {
      // pixverse-v6 (docs/model-api-references/pixverse-v6.md, 2026-10-08): four
      // endpoints share `quality`, `duration` and `generate_audio_switch`. Text and
      // reference runs take `aspect_ratio`; a start frame goes to image-to-video as the
      // one `image_urls` entry; a frame pair to transition; named pictures to
      // reference-to-video as `image_references`, whose `ref_name` is the @handle the
      // prompt mentions, so the provider resolves the mention itself.
      const pixverseVariant = providerReferenceImageUrls.length > 0
        ? 'reference'
        : frameImageUrls.length > 1
          ? 'transition'
          : frameImageUrls.length === 1
            ? 'image'
            : 'text';
      // V6 Max has the text and image-to-video endpoints only
      // (docs/model-api-references/pixverse-v6-max.md); the checks above refuse its frame pair
      // and its pictures, so its other two shapes never reach here.
      // V7 has text, image-to-video and reference-to-video, and no transition
      // (docs/model-api-references/pixverse-v7.md); the catalog's end-frame check refuses its
      // frame pair above.
      const pixverseProviderIds: Partial<Record<typeof pixverseVariant, string>> = model === 'pixverse-v6-max'
        ? {
            image: 'pixverse-v6-max/image-to-video',
            text: 'pixverse-v6-max/text-to-video',
          }
        : model === 'pixverse-v7'
          ? {
              reference: 'pixverse-v7/reference-to-video',
              image: 'pixverse-v7/image-to-video',
              text: 'pixverse-v7/text-to-video',
            }
          : {
              reference: 'pixverse-v6/reference-to-video',
              transition: 'pixverse-v6/transition',
              image: 'pixverse-v6/image-to-video',
              text: 'pixverse-v6/text-to-video',
            };
      const pixverseProviderId = pixverseProviderIds[pixverseVariant];
      if (!pixverseProviderId) {
        throw new GenerationServiceError(`${selectedModel.displayName} takes text or one start frame.`, 400);
      }
      providerModelId = resolveProviderModelId(runtimeConfig, pixverseVariant, pixverseProviderId);
      // V7's image-to-video takes its prompt as optional (`prompt` has no minLength there), so an
      // empty one is left out rather than sent as "".
      const input: Record<string, unknown> = {
        ...(model !== 'pixverse-v7' || compiledPrompt || pixverseVariant !== 'image' ? { prompt: compiledPrompt } : {}),
        quality: resolution,
        duration,
        generate_audio_switch: soundEnabled,
      };
      if (pixverseVariant === 'reference') {
        input.aspect_ratio = aspectRatio;
        input.image_references = providerReferenceImageUrls.map((url, index) => {
          const refName = pixverseRefNames[index];
          return {
            image_url: url,
            // V6's items carry a `type`; V7's declare only `image_url` and `ref_name`.
            ...(model === 'pixverse-v7' ? {} : { type: 'subject' }),
            ...(refName ? { ref_name: refName } : {}),
          };
        });
        // V7 is sent the spaced prompt the check above held to its limit.
        if (pixverseV7Prompt !== null) input.prompt = pixverseV7Prompt;
      } else if (pixverseVariant === 'transition') {
        input.first_frame_image_url = frameImageUrls[0];
        input.last_frame_image_url = frameImageUrls[1];
      } else if (pixverseVariant === 'image') {
        input.image_urls = [frameImageUrls[0]];
      } else {
        input.aspect_ratio = aspectRatio;
      }
      body = { model: providerModelId, input };
    } else if (selectedModel.provider === 'vidu') {
      // docs/model-api-references/vidu-q4.md: a start frame goes to image-to-video as
      // `image_url`, whose shape the video takes; pictures go to reference-to-video as
      // `reference_image_urls`, with the ratio. `audio` is the sound toggle, whose default on
      // Kie's side is on. A run with neither is refused above.
      const usesReferences = providerReferenceImageUrls.length > 0;
      providerModelId = resolveProviderModelId(
        runtimeConfig,
        usesReferences ? 'reference' : 'image',
        usesReferences ? 'vidu-q4/reference-to-video' : 'vidu-q4/image-to-video',
      );
      const input: Record<string, unknown> = {
        prompt: compiledPrompt,
        duration,
        resolution,
        audio: soundEnabled,
      };
      if (usesReferences) {
        input.reference_image_urls = providerReferenceImageUrls;
        input.aspect_ratio = aspectRatio;
      } else {
        input.image_url = frameImageUrls[0];
      }
      body = { model: providerModelId, input };
    } else if (selectedModel.provider === 'happyhorse') {
      const input: Record<string, unknown> = {
        prompt: compiledPrompt,
        resolution,
        duration,
      };
      if (effectiveReferenceMode === 'references' && providerReferenceImageUrls.length > 0) {
        providerModelId = resolveProviderModelId(runtimeConfig, 'reference', 'happyhorse-1-1/reference-to-video');
        input.reference_image = providerReferenceImageUrls;
        input.aspect_ratio = aspectRatio;
      } else if (frameImageUrls[0]) {
        providerModelId = resolveProviderModelId(runtimeConfig, 'image', 'happyhorse-1-1/image-to-video');
        input.image_urls = [frameImageUrls[0]];
      } else {
        providerModelId = resolveProviderModelId(runtimeConfig, 'text', 'happyhorse-1-1/text-to-video');
        input.aspect_ratio = aspectRatio;
      }
      body = { model: providerModelId, input };
    } else if (model === 'gemini-omni-1.1-flash') {
      // google/gemini-omni-flash-1-1 (docs/model-api-references/gemini-omni-1-1-flash.md,
      // 2026-10-08): the frame fields are "mutually exclusive" with image_urls and
      // video_list, a lone last frame is refused above, and the unpriced audio_ids and
      // character_ids helpers are not offered.
      providerModelId = resolveProviderModelId(runtimeConfig, 'default', 'google/gemini-omni-flash-1-1');
      const input: Record<string, unknown> = {
        prompt: compiledPrompt,
        duration: String(duration),
        aspect_ratio: aspectRatio,
        resolution,
      };
      if (frameImageUrls.length > 0) {
        input.first_frame_url = frameImageUrls[0];
        if (frameImageUrls[1]) input.last_frame_url = frameImageUrls[1];
      } else {
        if (providerReferenceImageUrls.length > 0) input.image_urls = providerReferenceImageUrls;
        if (resolvedReferenceVideoUrls[0]) {
          input.video_list = [{ url: resolvedReferenceVideoUrls[0], start: 0, ends: duration }];
        }
      }
      body = { model: providerModelId, input };
    } else if (model === 'gemini-omni-1.2-flash') {
      // google/gemini-omni-flash-1-2 (docs/model-api-references/gemini-omni-1-2-flash.md,
      // 2026-11-14): 1.1's shape with `duration` an integer. The frame fields are exclusive with
      // image_urls, a lone last frame and a frame pair over 10 s are refused above, and the
      // video edit (`video_list`), `character_ids` and `seeds` are not sent.
      providerModelId = resolveProviderModelId(runtimeConfig, 'default', 'google/gemini-omni-flash-1-2');
      const input: Record<string, unknown> = {
        prompt: compiledPrompt,
        duration,
        aspect_ratio: aspectRatio,
        resolution,
      };
      if (frameImageUrls.length > 0) {
        input.first_frame_url = frameImageUrls[0];
        if (frameImageUrls[1]) input.last_frame_url = frameImageUrls[1];
      } else if (providerReferenceImageUrls.length > 0) {
        input.image_urls = providerReferenceImageUrls;
      }
      body = { model: providerModelId, input };
    } else if (selectedModel.provider === 'gemini-omni') {
      providerModelId = resolveProviderModelId(runtimeConfig, 'default', 'gemini-omni-video');
      const input: Record<string, unknown> = {
        prompt: compiledPrompt,
        image_urls: providerReferenceImageUrls,
        duration: String(duration),
        aspect_ratio: aspectRatio,
        resolution,
      };
      if (resolvedReferenceVideoUrls[0]) {
        input.video_list = [{ url: resolvedReferenceVideoUrls[0], start: 0, ends: duration }];
      }
      if (normalizedPreparedAudioIds.length > 0) input.audio_ids = normalizedPreparedAudioIds;
      if (normalizedCharacterIds.length > 0) input.character_ids = normalizedCharacterIds;
      body = { model: providerModelId, input };
    } else if (selectedModel.provider === 'hailuo') {
      providerModelId = resolveProviderModelId(
        runtimeConfig,
        mode === 'pro' ? 'pro' : 'standard',
        mode === 'pro' ? 'hailuo/2-3-image-to-video-pro' : 'hailuo/2-3-image-to-video-standard',
      );
      body = {
        model: providerModelId,
        input: {
          prompt: compiledPrompt,
          image_url: frameImageUrls[0],
          duration: String(duration),
          resolution,
        },
      };
    } else if (selectedModel.provider === 'grok') {
      // grok-imagine-video-1-5-preview (docs/model-api-references/grok-imagine-video-1-5.md,
      // re-read 2026-10-29) is one id for text and pictures and has no normal/fun mode. It
      // takes up to seven image_urls, and first_frame_url and last_frame_url apart from them;
      // a references run keeps only its start frame, as Wan 2.7's does. grok-imagine/
      // image-to-video has no frame field, so its start frame is a single image_urls entry.
      // Both read aspect_ratio only for text or several pictures: a single picture or a start
      // frame sets the video's shape ("aspect_ratio has no effect with a single image").
      const isGrokPreview = model === 'grok-imagine-video-1.5';
      const hasPictures = providerReferenceImageUrls.length > 0;
      // The older id's start frame is a picture of image_urls; frames and pictures never meet
      // there (refused above).
      const imageUrls = hasPictures || isGrokPreview ? providerReferenceImageUrls : frameImageUrls;
      const firstFrameUrl = isGrokPreview ? frameImageUrls[0] : undefined;
      const lastFrameUrl = isGrokPreview && !hasPictures ? frameImageUrls[1] : undefined;
      const sendsPictures = imageUrls.length > 0 || Boolean(firstFrameUrl);
      // 1080p as Kie runs it (paid runs 2026-12-18; docs/model-api-references/
      // kie-resolution-rules-2026-12-16.md): 1.5 from text or a start frame alone, the older id
      // from one picture. The catalog quote refuses the rest; routes that quote without the input
      // counts are refused here, before any hold, rather than sent for Kie to refuse.
      if (resolution === '1080p' && isGrokPreview && (hasPictures || frameImageUrls.length > 1)) {
        throw new GenerationServiceError('Grok Imagine Video 1.5 takes text or a start frame alone at 1080p.', 400);
      }
      if (resolution === '1080p' && !isGrokPreview && imageUrls.length > 1) {
        throw new GenerationServiceError('Grok Imagine Video takes one picture at 1080p.', 400);
      }
      providerModelId = resolveProviderModelId(
        runtimeConfig,
        sendsPictures ? 'image' : 'text',
        isGrokPreview
          ? 'grok-imagine-video-1-5-preview'
          : (sendsPictures ? 'grok-imagine/image-to-video' : 'grok-imagine/text-to-video'),
      );

      const input: Record<string, unknown> = {
        prompt: compiledPrompt,
        ...(isGrokPreview ? {} : { mode: providerMode }),
        duration: totalDuration,
        resolution,
        nsfw_checker: true,
      };

      if (firstFrameUrl) input.first_frame_url = firstFrameUrl;
      if (lastFrameUrl) input.last_frame_url = lastFrameUrl;
      if (imageUrls.length > 0) input.image_urls = imageUrls;
      if (!firstFrameUrl && imageUrls.length !== 1) input.aspect_ratio = aspectRatio;

      body = {
        model: providerModelId,
        input,
      };
    } else if (selectedModel.provider === 'veo') {
      // Veo 3.1 runs on Kie's jobs API (jobs/createTask, model "veo-3-1"): the
      // providerModelMap value for the mode is the tier, sent as input.model, and
      // every setting moves into `input`, snake-cased. The legacy /api/v1/veo/generate
      // body and the field mapping are in veo-provider-api.ts. The run's recipe is
      // marked as a jobs-API task below, which is how the status checks find it.
      // Lite is the one tier left (a retired one was refused where the model was resolved).
      providerModelId = resolveProviderModelId(runtimeConfig, 'veo3_lite', 'veo3_lite');
      if (providerReferenceImageUrls.length > 0 && aspectRatio === 'Auto') {
        // REFERENCE_2_VIDEO renders at 16:9 or 9:16 (Kie's Veo page, read 2026-10-20). The
        // catalog's quote rule refuses this on the unified path, but the workflow, template
        // and legacy video routes quote without the reference count, so the run is refused
        // here as well, before any hold, rather than sent for Kie to reject or crop.
        throw new GenerationServiceError('Veo 3.1 renders reference runs at 16:9 or 9:16 only.', 400);
      }
      body = buildVeoJobsTaskBody({
        prompt: compiledPrompt,
        providerModelId,
        aspectRatio,
        resolution,
        // 8 s, Veo's one length here, and the length its price is quoted for.
        durationSeconds: totalDuration,
        referenceImageUrls: providerReferenceImageUrls,
        frameImageUrls,
      });
    } else if (selectedModel.provider === 'ltx') {
      // ltx/2-5-{fast,pro}-{text,image}-to-video (docs/model-api-references/ltx-2-5.md,
      // 2026-12-12): text with `aspect_ratio`, or one start frame as `image_url`, whose shape
      // sets the output's, so no ratio is sent. Audio is always generated; `fps` (24) and `seed`
      // are left to Kie. The checks above refuse an end frame and pictures (the descriptor
      // opens neither).
      const ltxVariant = frameImageUrls.length > 0 ? 'image' : 'text';
      const ltxProviderIds = model === 'ltx-2.5-pro'
        ? { text: 'ltx/2-5-pro-text-to-video', image: 'ltx/2-5-pro-image-to-video' }
        : { text: 'ltx/2-5-fast-text-to-video', image: 'ltx/2-5-fast-image-to-video' };
      providerModelId = resolveProviderModelId(runtimeConfig, ltxVariant, ltxProviderIds[ltxVariant]);
      const input: Record<string, unknown> = {
        prompt: compiledPrompt,
        resolution,
        duration,
      };
      if (ltxVariant === 'image') {
        input.image_url = frameImageUrls[0];
      } else {
        input.aspect_ratio = aspectRatio;
      }
      body = { model: providerModelId, input };
    } else {
      // This ladder used to end in an implicit Veo fallthrough: any video model
      // without an explicit branch was silently ROUTED to the Veo endpoint and
      // generated on the wrong provider API. The `satisfies never` makes a new
      // provider a compile error here; the throw guards runtime casts.
      selectedModel satisfies never;
      throw new GenerationServiceError(
        `No provider payload branch for video model ${model}.`,
        500,
      );
    }

    // A track the provider would refuse, by its extension or its bytes, is converted now, every
    // check passed and nothing held yet; its copy is stored once the run is. The recipe and the
    // kept inputs stay the creator's own tracks.
    const providerInput = isRecord(body.input) ? body.input : {};
    const trackCopies = await convertRefusedProviderTracks({
      supabase: creditSupabase,
      userId,
      model,
      modelName: selectedModel.displayName,
      input: providerInput,
      labels: (referenceAudios ?? []).map((descriptor) => descriptor?.label),
    });
    // Kie fetches the pictures only after the hold; one over its documented limit is logged.
    await logProviderImageSizesOverLimit({ supabase: creditSupabase, userId, modelId: model, request: body, templateAssetScope: templateAssetScope(templateContext) });
    const reservation = await startGenerationRecord(creditSupabase, {
      user_id: userId,
      model,
      cost,
      duration: totalDuration,
      client_request_key_hash: clientRequestKeyHash,
      prompt: privateRecipe ? null : (isMultiShot ? normalizedMultiPrompts[0]?.prompt || '' : trimmedPrompt),
      category: 'video',
      source_generation_id: sourceGenerationId,
      remix_source_post_id: sourceGenerationId ? params.sourcePostId ?? null : null,
      workflow_settings: privateRecipe ? {} : {
        model,
        ...(catalogRevision ? { catalogRevision } : {}),
        mode,
        ...(model === 'grok-imagine-video'
          ? {
              requestedMode,
              providerMode,
            }
          : {}),
        aspectRatio,
        sound: soundEnabled,
        duration: totalDuration,
        multiPrompts: isMultiShot
          ? normalizedMultiPrompts.map((shot) => ({
              id: shot.id || null,
              prompt: shot.prompt,
              duration: shot.duration,
            }))
          : undefined,
        resolution,
        fixedLens,
        referenceMode: recipeReferenceMode,
        // What a finish of this preview is priced on: Kie bills a finish at its resolution's
        // with-clip rate over these clips' seconds and the output, as a direct run
        // (seedance-preview-finish-service.ts). Empty for a preview sent no clip, so always for
        // Kling 4.5 Preview's, which takes none.
        ...(isPreview
          ? {
              [SEEDANCE_PREVIEW_CLIP_SECONDS_KEY]: resolvedReferenceVideoUrls.map(
                (_url, index) => referenceVideos?.[index]?.durationSeconds ?? null,
              ),
            }
          : {}),
        ...(providerReferenceImageUrls.length > 0
          ? { referenceImageUrls: providerReferenceImageUrls }
          : {}),
        ...(resolvedReferenceVideoUrls.length > 0
          ? { referenceVideoUrls: resolvedReferenceVideoUrls }
          : {}),
        ...(resolvedReferenceAudioUrls.length > 0
          ? { referenceAudioUrls: resolvedReferenceAudioUrls }
          : {}),
        // The @handle of each, by its place above: where the copies of the files fail, a remix is built
        // from these settings, and the kept prompt still mentions them.
        ...(clipHandles.some(Boolean) ? { referenceVideoHandles: clipHandles } : {}),
        ...(trackHandles.some(Boolean) ? { referenceAudioHandles: trackHandles } : {}),
        ...(normalizedPreparedAudioIds.length > 0 ? { preparedAudioIds: normalizedPreparedAudioIds } : {}),
        ...(normalizedCharacterIds.length > 0 ? { characterIds: normalizedCharacterIds } : {}),
        ...(resolvedKlingVideoElements.length > 0
          ? {
              klingVideoElements: resolvedKlingVideoElements.map((element) => ({
                id: element.id,
                url: element.url,
                handle: element.handle,
                displayName: element.displayName,
                storagePath: element.storagePath,
                sourceGenerationId: element.sourceGenerationId,
              })),
            }
          : {}),
        // What the run used of each named subject. Its pictures are kept below;
        // this says how many there were, so a run that kept fewer can be told.
        ...(resolvedKlingSubjects.length > 0
          ? {
              klingSubjects: resolvedKlingSubjects.map((subject) => ({
                handle: subject.handle,
                displayName: subject.displayName,
                images: subject.images.map((image) => ({ storagePath: image.storagePath })),
              })) satisfies KlingSubjectDescriptor[],
            }
          : {}),
        ...(hasSeedanceAssetCollections(seedanceAssets)
          ? { seedanceAssets }
          : {}),
        ...(normalizedElements.length > 0
          ? {
              elements: normalizedElements,
              promptMode: 'element-mentions-v1' as const,
              compiledPrompt,
            }
          // A clip's or a track's handle was written as the model's own name for it.
          : compiledPrompt !== trimmedPrompt ? { compiledPrompt } : {}),
        ...((effectiveReferenceMode === 'frames' || takesStartFrameWithReferences) && normalizedStartFrame
          ? { startFrame: normalizedStartFrame }
          : {}),
        ...(effectiveReferenceMode === 'frames' && normalizedEndFrame
          ? { endFrame: normalizedEndFrame }
          : {}),
        // Which Kie API holds a Veo task. The status checks read it (veo-provider-api.ts).
        ...(selectedModel.provider === 'veo' ? VEO_JOBS_PROVIDER_API_SETTINGS : {}),
      },
    }, templateContext);
    generationId = reservation.generationId;
    if (reservation.predictionId) {
      return {
        predictionId: reservation.predictionId,
        remainingCredits: reservation.remainingCredits,
        cost: reservation.cost,
        generationId,
        idempotentReplay: reservation.idempotentReplay,
      };
    }

    if (selectedModel.provider === 'veo' && privateRecipe) {
      // A reservation that keeps no recipe (a template step's) stores no marker, so
      // it is written here, before the provider is asked: no task is ever created
      // that its status checks would look for on the legacy API. A failed write is
      // refunded below like any other refusal before submission.
      await recordVeoJobsProviderApi(creditSupabase, generationId);
    }

    await storeProviderTrackCopies({
      supabase: creditSupabase,
      userId,
      generationId,
      model,
      input: providerInput,
      copies: trackCopies,
      stored: storedTrackCopies,
    });
    const submission = await submitOrQueueKieTask(generationId, body, endpoint, { modelId: model });
    predictionId = submission.runId;
    // A queued run has no task to attach yet: whatever sends it attaches it.
    if (!submission.queued) await markGenerationProviderStarted(creditSupabase, generationId, predictionId);

    const videoInputCandidates: PersistGenerationInputCandidate[] = [];
    let inputSortOrder = 0;
    const referenceImageCandidates = normalizedElements.length > 0
      ? collectImageInputCandidates({
          resolvedImageUrls: resolvedElementImageUrls,
          elements: normalizedElements,
        })
      : collectImageInputCandidates({
          resolvedImageUrls: resolvedReferenceImageUrls,
          elements: [],
        });

    for (const candidate of referenceImageCandidates) {
      videoInputCandidates.push({
        ...candidate,
        sortOrder: inputSortOrder++,
      });
    }

    const startFrameSourceUrl = resolvedStartImageUrl || resolvedLegacyImageUrls[0] || null;
    const endFrameSourceUrl = resolvedEndImageUrl || resolvedLegacyImageUrls[1] || null;

    // Wan 2.7 and Grok Imagine Video 1.5 are sent a first frame beside their references, so a
    // remix needs it kept there too.
    if ((effectiveReferenceMode === 'frames' || takesStartFrameWithReferences) && startFrameSourceUrl) {
      videoInputCandidates.push({
        mediaType: 'image',
        role: 'start_frame',
        label: normalizedStartFrame?.label ?? 'Start frame',
        sourceUrl: startFrameSourceUrl,
        sourceStoragePath: normalizedStartFrame?.storagePath ?? startImageUrl ?? null,
        sourceGenerationId: normalizedStartFrame?.sourceGenerationId ?? null,
        sortOrder: inputSortOrder++,
      });
    }

    if (effectiveReferenceMode === 'frames' && endFrameSourceUrl) {
      videoInputCandidates.push({
        mediaType: 'image',
        role: 'end_frame',
        label: normalizedEndFrame?.label ?? 'End frame',
        sourceUrl: endFrameSourceUrl,
        sourceStoragePath: normalizedEndFrame?.storagePath ?? endImageUrl ?? null,
        sourceGenerationId: normalizedEndFrame?.sourceGenerationId ?? null,
        sortOrder: inputSortOrder++,
      });
    }

    for (const [index, element] of resolvedKlingVideoElements.entries()) {
      videoInputCandidates.push({
        mediaType: 'video',
        role: 'reference_video',
        label: element.displayName,
        sourceUrl: element.url,
        sourceStoragePath: element.storagePath,
        sourceGenerationId: element.sourceGenerationId,
        sortOrder: inputSortOrder++,
        metadata: {
          id: element.id,
          displayName: element.displayName,
          handle: element.handle,
          provider: 'kling',
          elementIndex: index,
        },
      });
    }
    // A named subject's pictures, each with the handle the prompt mentions the
    // subject by: what a remix of the run restores its subjects from.
    for (const candidate of collectSubjectImageCandidates({ subjects: resolvedKlingSubjects })) {
      videoInputCandidates.push({
        ...candidate,
        sortOrder: inputSortOrder++,
      });
    }
    // The unified start sends each clip and track by its own link and says what it
    // is (`referenceVideos`, `referenceAudios`), so they are kept below under their
    // names and lengths, which a remix needs to quote; the assets prepared from
    // them are in the recipe. Collected here too, they would be kept under stand-in
    // names with no length, and the described ones dropped as already kept.
    const seedanceAssetCandidates = referenceVideos || referenceAudios
      ? []
      : collectSeedanceAssetCandidates({
          assets: seedanceAssets,
          offset: inputSortOrder,
        });
    videoInputCandidates.push(...seedanceAssetCandidates);
    inputSortOrder += seedanceAssetCandidates.length;

    // The clips and tracks the provider was sent as plain URLs. Only models that
    // take them that way resolve any, so a Kling clip stays with its element above.
    for (const candidate of [
      ...collectReferenceMediaCandidates({
        mediaType: 'video',
        sources: normalizeMediaUrlList(referenceVideoUrls),
        resolvedUrls: resolvedReferenceVideoUrls,
        descriptors: referenceVideos,
        alreadyKept: seedanceAssetCandidates,
      }),
      ...collectReferenceMediaCandidates({
        mediaType: 'audio',
        sources: normalizeMediaUrlList(referenceAudioUrls),
        resolvedUrls: resolvedReferenceAudioUrls,
        descriptors: referenceAudios,
        alreadyKept: seedanceAssetCandidates,
      }),
    ]) {
      videoInputCandidates.push({
        ...candidate,
        sortOrder: inputSortOrder++,
      });
    }

    if (persistInputMedia) {
      await persistGenerationInputMedia({
        supabase: creditSupabase,
        generationId,
        userId,
        candidates: videoInputCandidates,
      });
    }

    return {
      predictionId,
      remainingCredits: reservation.remainingCredits,
      cost: reservation.cost,
      generationId,
    };
  } catch (error) {
    if (!predictionId && generationId) {
      if (templateContext) {
        await settleTemplateGenerationStartFailureQuietly({
          creditSupabase,
          error,
          generationId,
          model,
          templateContext,
          userId,
          cost,
        });
      } else {
        await settleGenerationStartFailureQuietly({
          creditSupabase,
          error,
          generationId,
          userId,
          cost,
        });
      }
      // Refunded, the run reached no provider, so the copies it stored for one go too. A
      // submission held as possibly received keeps them: Kie may yet fetch them.
      if (storedTrackCopies.length > 0 && getRefundedStartGenerationId(error) === generationId) {
        const { removeConvertedReferenceTracks } = await import('@/lib/reference-track-conversion');
        await removeConvertedReferenceTracks({ supabase: creditSupabase, filePaths: storedTrackCopies });
      }
    }
    throw error;
  }
}

/**
 * What each model's draft endpoint takes beside the draft's task id. Seedance's names the
 * resolution to render; Kling's always renders 1080p and refuses any field but the task id
 * (docs/model-api-references/seedance-2-5-draft-2026-12-16.md, kling-4-5-preview.md).
 */
const PREVIEW_FINISH_INPUTS: Record<PreviewModelId, (resolution: SeedanceFinishResolution) => Record<string, unknown>> = {
  'seedance-2-5': (resolution) => ({ resolution, return_last_frame: false }),
  'kling-4.5-preview': () => ({}),
};

/**
 * Finishes a preview: a creation of its own, rendered by the model's draft endpoint at Kie from
 * the preview's task id. The provider keeps the preview's prompt, inputs, length and ratio,
 * refusing any of them sent again. So this run's recipe is the preview's at the finish's
 * resolution, and its inputs are copies of the preview's, which is what a remix and Made with
 * read.
 *
 * The caller has checked the preview (the account's own, succeeded, inside Kie's window) and
 * priced the finish from the published catalog (`seedance-preview-finish-service.ts`). The hold,
 * the admission queue, the callback and the refund of a start that fails are a video start's.
 */
export async function startSeedancePreviewFinishGeneration(params: {
  creditSupabase: SupabaseClient;
  userId: string;
  clientRequestKeyHash?: string | null;
  /** The preview's model, which its finish is recorded under. */
  model: PreviewModelId;
  preview: {
    id: string;
    /** The preview's Kie task id: what `draft_task_id` names. */
    predictionId: string;
    prompt: string | null;
    duration: number;
    workflowSettings: Record<string, unknown>;
    /** Copies of the preview's kept inputs, for this run's recipe. */
    inputs: PersistGenerationInputCandidate[];
  };
  /** The model's published `finish` provider id (`bytedance/seedance-2-5-draft`). */
  providerModelId: string;
  resolution: SeedanceFinishResolution;
  cost: number;
  catalogRevision: string;
}): Promise<GenerationStartResult> {
  requireKieGenerationConfiguration();
  const {
    creditSupabase,
    userId,
    clientRequestKeyHash = null,
    model,
    preview,
    providerModelId,
    resolution,
    cost,
    catalogRevision,
  } = params;
  if (!Number.isInteger(cost) || cost < 0) {
    throw new GenerationServiceError('The finish has no valid price.', 500);
  }
  const body: Record<string, unknown> = {
    model: providerModelId,
    input: { draft_task_id: preview.predictionId, ...PREVIEW_FINISH_INPUTS[model](resolution) },
  };
  // Kie is sent only the draft's task id, so no gate on the payload reads a prompt: the preview's
  // is held here to this surface's rules, before anything is held. A preview the website made from
  // text alone was asked about minors only; finished from the app, it is asked what an app's start is.
  await assertSeedanceFinishPromptAllowed(preview.prompt, { userId, model, hasMediaInputs: preview.inputs.length > 0 });
  // The preview's recipe without the clip lengths its finish was priced from, which belong to it alone.
  const previewRecipe = Object.fromEntries(
    Object.entries(preview.workflowSettings).filter(([key]) => key !== SEEDANCE_PREVIEW_CLIP_SECONDS_KEY),
  );

  let generationId: string | null = null;
  let predictionId: string | null = null;
  try {
    const reservation = await startGenerationRecord(creditSupabase, {
      user_id: userId,
      model,
      cost,
      duration: preview.duration,
      client_request_key_hash: clientRequestKeyHash,
      prompt: preview.prompt,
      category: 'video',
      // The preview is the source: a remix's terms and credit pass on from it (remix_terms_for's
      // own-source path), and a preview that remixed nothing passes on none.
      source_generation_id: preview.id,
      workflow_settings: {
        ...previewRecipe,
        model,
        catalogRevision,
        resolution,
        [SEEDANCE_FINISHED_PREVIEW_KEY]: preview.id,
      },
    });
    generationId = reservation.generationId;
    if (reservation.predictionId) {
      return {
        predictionId: reservation.predictionId,
        remainingCredits: reservation.remainingCredits,
        cost: reservation.cost,
        generationId,
        idempotentReplay: reservation.idempotentReplay,
      };
    }

    const submission = await submitOrQueueKieTask(generationId, body, KIE_CREATE_TASK_ENDPOINT, { modelId: model });
    predictionId = submission.runId;
    if (!submission.queued) await markGenerationProviderStarted(creditSupabase, generationId, predictionId);

    await persistGenerationInputMedia({
      supabase: creditSupabase,
      generationId,
      userId,
      candidates: preview.inputs,
    });

    return {
      predictionId,
      remainingCredits: reservation.remainingCredits,
      cost: reservation.cost,
      generationId,
    };
  } catch (error) {
    if (!predictionId && generationId) {
      await settleGenerationStartFailureQuietly({
        creditSupabase,
        error,
        generationId,
        userId,
        cost,
      });
    }
    throw error;
  }
}

/**
 * The word gate and the moderation model on a finish's prompt (the preview's), by this start's
 * surface, as `assertGenerationPromptsAllowed` and `assertGenerationContentModerated` hold a start
 * whose payload carries it. Its pictures were checked when the preview ran.
 */
async function assertSeedanceFinishPromptAllowed(
  prompt: string | null,
  context: { userId: string; model: PreviewModelId; hasMediaInputs: boolean },
): Promise<void> {
  if (!prompt || !prompt.trim()) return;
  assertGenerationPromptsAllowed([prompt], context);
  const textOnlyWebStart = currentGenerationSafetySurface() === 'web' && !context.hasMediaInputs;
  const verdict = await moderateGenerationContent({
    prompts: [prompt],
    imageUrls: [],
    mode: textOnlyWebStart ? 'minors_only' : 'full',
  });
  if (verdict.outcome === 'refused') {
    logBackendWarning('generation_content_moderation_refused', {
      category: verdict.category,
      input: verdict.input,
      model: context.model,
    });
    throw new GenerationServiceError(GENERATION_PROMPT_BLOCKED_MESSAGE, 422, 'prompt_blocked');
  }
}

/**
 * A motion run's character picture as its provider is to fetch it, refused before anything is
 * held, in words that say what to do, where it cannot be sent, as the measuring that prices a run
 * refuses its clip: one the caller may not send (another creator's that no remix shares with them,
 * an upload that expired), or one that resolves to no HTTPS object (the media proxy's relative
 * link, where storage would not sign the caller's own file again). A failure of the service to
 * prepare it keeps its own words, as a retry may get past it.
 */
async function resolveMotionCharacterImage(
  supabase: SupabaseClient,
  url: string,
  userId: string,
  options: GenerationMediaSourceOptions,
): Promise<string> {
  const refusal = () => new GenerationServiceError(MOTION_CHARACTER_PICTURE_REFUSAL, 422, 'invalid_input_media');
  let source: string;
  try {
    source = await resolveGenerationMediaSource(supabase, url, userId, options);
  } catch (error) {
    if (error instanceof GenerationServiceError && error.status < 500) throw refusal();
    throw error;
  }
  if (!/^https:\/\//i.test(source)) throw refusal();
  return source;
}

export async function startMotionGeneration(params: {
  supabase: SupabaseClient;
  creditSupabase: SupabaseClient;
  userId: string;
  clientRequestKeyHash?: string | null;
  prompt: string;
  model: MotionModelId;
  /** The reference clip as the caller sent it: the start resolves it (`resolvedMediaSources`). */
  referenceVideoUrl: string;
  /** The character picture as the caller sent it: the start resolves it. */
  characterImageUrl: string;
  /** Whole seconds: the reference clip's length rounded up, which the run is priced at. */
  duration: number;
  /** The reference clip's measured length, where the caller measured it. */
  referenceVideoSeconds?: number | null;
  characterOrientation?: 'video' | 'image';
  mode?: '720p' | '1080p';
  sourceGenerationId?: string | null;
  /** The post the start says it came from (`GenerationMediaSourceOptions.sourcePostId`). */
  sourcePostId?: string | null;
  /** What the caller knows about each input: its label, the stored file it names, the creation it came from. */
  characterImage?: RemixMediaAssetDescriptor | null;
  referenceVideo?: RemixMediaAssetDescriptor | null;
  quotedCostCredits?: number;
  operationalConfig?: GenerationModelOperationalConfig;
  catalogRevision?: string;
  /** Links the start resolved already, by reference (`GenerationMediaSourceOptions.resolved`): the clip, measured to price the run. */
  resolvedMediaSources?: ReadonlyMap<string, string>;
  /** A template run's own assets, which its inputs may name (`GenerationMediaSourceOptions.templateAssetScope`). */
  templateAssetScope?: GenerationMediaSourceOptions['templateAssetScope'];
  /** The start's reads of its caller's unlocks (`GenerationMediaSourceOptions.recipeCopyReads`), which the clip's measuring shares. */
  recipeCopyReads?: RecipeCopyReads;
}): Promise<GenerationStartResult> {
  requireKieGenerationConfiguration();
  const {
    supabase,
    creditSupabase,
    userId,
    clientRequestKeyHash = null,
    prompt,
    model,
    referenceVideoUrl,
    characterImageUrl,
    duration,
    referenceVideoSeconds = null,
    characterOrientation = 'video',
    mode = '720p',
    sourceGenerationId = null,
    characterImage = null,
    referenceVideo = null,
    quotedCostCredits,
    operationalConfig,
    catalogRevision,
    resolvedMediaSources,
    templateAssetScope,
  } = params;

  if (!referenceVideoUrl || !characterImageUrl) {
    throw new Error('Motion generation requires both a reference video and a character image.');
  }
  // A motion run may leave its prompt blank (the provider is given a default), so
  // only the length is held, to the provider's own motion cap.
  assertPromptWithinLimit(prompt, { maxLength: MOTION_PROMPT_MAX_LENGTH });
  assertGenerationPromptsAllowed([prompt], { userId, model });

  const selectedModel = MOTION_MODELS[model];
  if (!selectedModel) {
    throw new Error(`Unsupported motion model: ${model}`);
  }
  // Kling 2.6 and 3.0 motion control cap image-oriented output at 10 s ("max 10s video")
  // where video orientation reaches 30; the quote rule catches catalog clients and this
  // catches the rest before a hold is placed.
  const imageOrientationMax = MOTION_IMAGE_ORIENTATION_MAX_DURATION_SECONDS[model];
  if (characterOrientation === 'image' && imageOrientationMax !== undefined && duration > imageOrientationMax) {
    throw new GenerationServiceError(motionImageOrientationRefusal(model), 400);
  }
  // Kie's motion control takes a performance of 3 to 30 seconds. A caller that measured
  // the clip says how long it runs; the rest give the whole seconds it is priced at,
  // which still tell a clip of 2 seconds or less.
  assertReferenceMediaLongEnough(model, [
    typeof referenceVideoSeconds === 'number' && referenceVideoSeconds > 0
      ? { role: 'motion', durationSeconds: referenceVideoSeconds }
      : { role: 'motion', durationSeconds: duration, exact: false },
  ]);
  const runtimeConfig = operationalConfig
    ?? await loadGenerationModelOperationalConfig(model, catalogRevision
      ? { catalogRevision, schemaVersion: 1 }
      : undefined);
  const providerModelId = resolveProviderModelId(runtimeConfig, 'default', selectedModel.apiModelId);

  const computedCost = getMotionCost(model, mode, duration);
  const cost = resolveQuotedGenerationCost(computedCost, quotedCostCredits);
  // Both inputs go to the provider resolved, as every start sends its inputs, and before the hold:
  // a link the client kept past its hour (a remix's, signed when the remix was read) is signed
  // again from the object it names, another creator's kept input a remix restored is copied in
  // for the caller under the remix gate, and a recipe file (a bought recipe's copy, or a kept input
  // of the caller's own marked as one) is imported again once its unlock is read again
  // (`reuseRecipeFile`), with the reads the caller's measuring of the clip made. The clip comes
  // resolved from the measuring that priced the run (`resolvedMediaSources`), which takes an HTTPS
  // object only.
  const mediaSourceOptions: GenerationMediaSourceOptions = {
    templateAssetScope,
    resolved: resolvedMediaSources,
    recipeCopyReads: params.recipeCopyReads ?? createRecipeCopyReads(),
    sourcePostId: params.sourcePostId ?? null,
  };
  const [characterImageSource, referenceVideoSource] = await Promise.all([
    resolveMotionCharacterImage(supabase, characterImageUrl, userId, mediaSourceOptions),
    resolveGenerationMediaSource(supabase, referenceVideoUrl, userId, mediaSourceOptions),
  ]);
  // The character image as the task below sends it; Kie fetches it only after the hold.
  await logProviderImageSizesOverLimit({ supabase: creditSupabase, userId, modelId: model, request: { model: providerModelId, input: { input_urls: [characterImageSource] } } });
  let generationId: string | null = null;
  let predictionId: string | null = null;
  try {
    const reservation = await startGenerationRecord(creditSupabase, {
      user_id: userId,
      model,
      duration,
      cost,
      client_request_key_hash: clientRequestKeyHash,
      prompt: prompt.trim(),
      category: 'video',
      creation_mode: 'motion',
      source_generation_id: sourceGenerationId,
      remix_source_post_id: sourceGenerationId ? params.sourcePostId ?? null : null,
      workflow_settings: {
        creationMode: 'motion',
        model,
        ...(catalogRevision ? { catalogRevision } : {}),
        characterOrientation,
        mode,
        duration,
        ...(characterImage ? { characterImage } : {}),
        ...(referenceVideo ? { referenceVideo } : {}),
      },
    });
    generationId = reservation.generationId;
    if (reservation.predictionId) {
      return {
        predictionId: reservation.predictionId,
        remainingCredits: reservation.remainingCredits,
        cost: reservation.cost,
        generationId,
        idempotentReplay: reservation.idempotentReplay,
      };
    }

    const submission = await submitOrQueueKieTask(generationId, {
      model: providerModelId,
      input: {
        prompt: prompt.trim() || 'The character follows the reference performance naturally.',
        input_urls: [characterImageSource],
        video_urls: [referenceVideoSource],
        character_orientation: characterOrientation,
        mode,
      },
    }, undefined, { modelId: model });
    predictionId = submission.runId;
    // A queued run has no task to attach yet: whatever sends it attaches it.
    if (!submission.queued) await markGenerationProviderStarted(creditSupabase, generationId, predictionId);

    // Each input is kept from the link sent to the provider, and known by the file the caller named,
    // as the video start keeps its clips (collectReferenceMediaCandidates): with no stored path given,
    // the input as sent. A remix's restored input names its creator's file, so it stays theirs in
    // the run's recipe (generationInputOrigin), never the copy made for the caller.
    await persistGenerationInputMedia({
      supabase: creditSupabase,
      generationId,
      userId,
      candidates: [
        {
          mediaType: 'image',
          role: 'character_image',
          label: characterImage?.label ?? 'Character image',
          sourceUrl: characterImageSource,
          sourceStoragePath: characterImage?.storagePath ?? characterImageUrl,
          sourceGenerationId: characterImage?.sourceGenerationId ?? null,
          sortOrder: 0,
        },
        {
          mediaType: 'video',
          role: 'motion_reference_video',
          label: referenceVideo?.label ?? 'Motion reference video',
          sourceUrl: referenceVideoSource,
          sourceStoragePath: referenceVideo?.storagePath ?? referenceVideoUrl,
          sourceGenerationId: referenceVideo?.sourceGenerationId ?? null,
          sortOrder: 1,
        },
      ],
    });

    return {
      predictionId,
      remainingCredits: reservation.remainingCredits,
      cost: reservation.cost,
      generationId,
    };
  } catch (error) {
    if (!predictionId && generationId) {
      await settleGenerationStartFailureQuietly({
        creditSupabase,
        error,
        generationId,
        userId,
        cost,
      });
    }
    throw error;
  }
}

export async function startCatalogGeneration(params: {
  supabase: SupabaseClient;
  creditSupabase: SupabaseClient;
  userId: string;
  clientRequestKeyHash?: string | null;
  operation: GenericGenerationAdapterOperation;
  catalogRevision: string;
  prompt: string;
  /**
   * What the provider is sent when it is not the creator's own prompt: the
   * prompt with the legend that tells it which attached picture each @mention
   * means. The run keeps `prompt`, so a remix restores what the creator wrote
   * and does not compile the legend a second time.
   */
  compiledPrompt?: string;
  settings: Record<string, CatalogPrimitive>;
  inputs?: CatalogGenerationInputAsset[];
  shots?: CatalogGenerationShot[];
  quotedCostCredits: number;
  sourceGenerationId?: string | null;
  /** The post the start says it came from (`GenerationMediaSourceOptions.sourcePostId`). */
  sourcePostId?: string | null;
  persistInputMedia?: boolean;
  privateRecipe?: boolean;
  templateContext?: TemplateGenerationContext;
  /**
   * Callers that already ran the assets through resolveGenerationMediaSource
   * (the legacy start services do, as part of their validation) set this to
   * avoid a second resolve — re-signing an already-signed URL is wasted work.
   */
  inputsPreResolved?: boolean;
  /** Links the start resolved already, by reference (`GenerationMediaSourceOptions.resolved`). */
  resolvedMediaSources?: ReadonlyMap<string, string>;
  /** The start's reads of its caller's unlocks (`GenerationMediaSourceOptions.recipeCopyReads`). */
  recipeCopyReads?: RecipeCopyReads;
}): Promise<GenerationStartResult> {
  requireKieGenerationConfiguration();
  const {
    supabase,
    creditSupabase,
    userId,
    clientRequestKeyHash = null,
    operation,
    catalogRevision,
    prompt,
    compiledPrompt,
    settings,
    inputs = [],
    shots = [],
    quotedCostCredits,
    sourceGenerationId = null,
    persistInputMedia = true,
    privateRecipe = false,
    templateContext,
    inputsPreResolved = false,
    resolvedMediaSources,
  } = params;

  if (templateContext && !privateRecipe) {
    throw new GenerationServiceError('Template generations must keep their recipe private.', 500);
  }
  if (!Number.isInteger(quotedCostCredits) || quotedCostCredits < 0) {
    throw new GenerationServiceError('Invalid quoted generation cost.', 500);
  }
  const creatorPrompt = typeof prompt === 'string' ? prompt.trim() : '';
  const providerPrompt = typeof compiledPrompt === 'string' && compiledPrompt.trim()
    ? compiledPrompt.trim()
    : creatorPrompt;
  // What the creator wrote, each shot included, is held to its kind's limit, as the
  // image, video and motion starts hold theirs; this adapter held none.
  const maxLength = startPromptMaxLength(operation.modelId, { kind: operation.kind });
  // A multi-shot run's own prompt rides along unseen behind its shots, as in the video
  // start: held only to the most a prompt box takes, and by the provider's rule below
  // where the provider is sent it.
  assertPromptWithinLimit(creatorPrompt, { maxLength: shots.length > 0 ? GENERATION_PROMPT_CEILING : maxLength });
  shots.forEach((shot, index) => assertPromptWithinLimit(
    typeof shot.prompt === 'string' ? shot.prompt : '',
    { shotIndex: index, maxLength },
  ));
  // The legend carries the pictures' names to the provider, so it is checked too.
  assertGenerationPromptsAllowed(
    [prompt, compiledPrompt, ...shots.map((shot) => (typeof shot.prompt === 'string' ? shot.prompt : null))],
    { userId, model: operation.modelId },
  );
  // And held to the provider's own limits for the model, as the adapter sends it: in
  // `promptField` ('prompt' unless the config sets it to null), and each shot as written.
  assertProviderPromptAccepted(operation.modelId, {
    prompt: isRecord(operation.adapterConfig) && operation.adapterConfig.promptField === null
      ? null
      : providerPrompt,
    typedPrompt: creatorPrompt,
    shots: shots.map((shot) => (typeof shot.prompt === 'string' ? shot.prompt : '')),
    hasReferenceImages: inputs.some((asset) => asset.kind === 'image'),
  });
  assertReferenceMediaLongEnough(operation.modelId, inputs.flatMap((asset): ReferenceMediaLength[] => (
    asset.kind === 'video' || asset.kind === 'audio'
      ? [{
          role: referenceMediaRole(operation.kind, asset.slot, asset.kind),
          durationSeconds: asset.durationSeconds ?? null,
          label: asset.label ?? null,
        }]
      : []
  )));

  const durationSetting = settings.duration;
  const duration = typeof durationSetting === 'number' && Number.isFinite(durationSetting)
    ? durationSetting
    : shots.reduce((total, shot) => (
        total + (typeof shot.duration === 'number' && Number.isFinite(shot.duration)
          ? shot.duration
          : 0)
      ), 0) || null;

  // The pictures as the request below will send them; Kie fetches them only after the hold.
  await logProviderImageSizesOverLimit({ supabase: creditSupabase, userId, modelId: operation.modelId, request: () => buildGenerationProviderRequest({ operation, prompt: providerPrompt, settings, inputs, shots }).body, templateAssetScope: templateAssetScope(templateContext) });
  let generationId: string | null = null;
  let predictionId: string | null = null;
  try {
    const reservation = await startGenerationRecord(creditSupabase, {
      user_id: userId,
      model: operation.modelId,
      duration,
      cost: quotedCostCredits,
      client_request_key_hash: clientRequestKeyHash,
      prompt: privateRecipe ? null : creatorPrompt,
      category: operation.kind === 'image' ? 'image' : 'video',
      creation_mode: operation.kind === 'motion' ? 'motion' : null,
      source_generation_id: sourceGenerationId,
      remix_source_post_id: sourceGenerationId ? params.sourcePostId ?? null : null,
      // Legacy readers (remix-source-server, generation detail views) consume
      // top-level setting keys, `elements`, and `compiledPrompt` from
      // workflow_settings. Keep those alongside the catalog-native
      // settings/inputs shape so migrating a model between payload paths never
      // changes what downstream features can read.
      workflow_settings: privateRecipe ? {} : {
        ...settings,
        model: operation.modelId,
        // How the legacy motion start marks motion, and the key the paywall and
        // remix readers of workflow_settings recognize it by.
        ...(operation.kind === 'motion' ? { creationMode: 'motion' } : {}),
        catalogRevision,
        compiledPrompt: providerPrompt,
        settings,
        ...(() => {
          const elements = inputs
            .filter((asset) => asset.handle)
            .map((asset) => ({
              ...(asset.elementId ? { id: asset.elementId } : {}),
              displayName: asset.label ?? asset.handle ?? '',
              handle: asset.handle!,
              storagePath: asset.storagePath ?? null,
              sourceGenerationId: asset.sourceGenerationId ?? null,
            }));
          return elements.length > 0 ? { elements } : {};
        })(),
        ...(shots.length > 0 ? { shots } : {}),
        inputs: inputs.map((asset) => ({
          slot: asset.slot,
          kind: asset.kind,
          ...(asset.assetId ? { assetId: asset.assetId } : {}),
          ...(typeof asset.durationSeconds === 'number'
            ? { durationSeconds: asset.durationSeconds }
            : {}),
          ...(asset.label ? { label: asset.label } : {}),
          ...(asset.handle ? { handle: asset.handle } : {}),
          ...(asset.storagePath ? { storagePath: asset.storagePath } : {}),
          ...(asset.sourceGenerationId
            ? { sourceGenerationId: asset.sourceGenerationId }
            : {}),
        })),
      },
    }, templateContext);
    generationId = reservation.generationId;
    if (reservation.predictionId) {
      return {
        predictionId: reservation.predictionId,
        remainingCredits: reservation.remainingCredits,
        cost: reservation.cost,
        generationId,
        idempotentReplay: reservation.idempotentReplay,
      };
    }

    // Resolved after the replay check on purpose: signing every input URL is a storage
    // round-trip per asset, and on a client retry the reservation returns the original
    // prediction and all of that work would be thrown away. Adapter errors raised here
    // settle through the quiet-settle catch below, which is an already-handled path.
    // One for every input: a remix restoring several of a recipe's copies reads its unlock once.
    const mediaSourceOptions: GenerationMediaSourceOptions = {
      templateAssetScope: templateAssetScope(templateContext),
      resolved: resolvedMediaSources,
      recipeCopyReads: params.recipeCopyReads ?? createRecipeCopyReads(),
      sourcePostId: params.sourcePostId ?? null,
    };
    const resolvedInputs = inputsPreResolved
      ? inputs.map((asset) => ({ ...asset, url: asset.url ?? null }))
      : await Promise.all(inputs.map(async (asset) => ({
          ...asset,
          url: typeof asset.url === 'string' && asset.url.trim()
            ? await resolveGenerationMediaSource(supabase, asset.url, userId, mediaSourceOptions)
            : null,
        })));
    const providerRequest = buildGenerationProviderRequest({
      operation,
      prompt: providerPrompt,
      settings,
      inputs: resolvedInputs,
      shots,
    });

    const submission = await submitOrQueueKieTask(
      generationId,
      providerRequest.body,
      providerRequest.endpoint,
      { modelId: operation.modelId },
    );
    predictionId = submission.runId;
    // A queued run has no task to attach yet: whatever sends it attaches it.
    if (!submission.queued) await markGenerationProviderStarted(creditSupabase, generationId, predictionId);

    if (persistInputMedia) {
      const candidates = buildCatalogInputMediaCandidates(operation.kind, resolvedInputs);
      if (candidates.length > 0) {
        await persistGenerationInputMedia({
          supabase: creditSupabase,
          generationId,
          userId,
          candidates,
        });
      }
    }

    return {
      predictionId,
      remainingCredits: reservation.remainingCredits,
      cost: reservation.cost,
      generationId,
    };
  } catch (error) {
    if (!predictionId && generationId) {
      if (templateContext) {
        await settleTemplateGenerationStartFailureQuietly({
          creditSupabase,
          error,
          generationId,
          model: operation.modelId,
          templateContext,
          userId,
          cost: quotedCostCredits,
        });
      } else {
        await settleGenerationStartFailureQuietly({
          creditSupabase,
          error,
          generationId,
          userId,
          cost: quotedCostCredits,
        });
      }
    }
    throw error;
  }
}

interface VoiceoverStart {
  supabase: SupabaseClient;
  creditSupabase: SupabaseClient;
  userId: string;
  clientRequestKeyHash?: string | null;
  model: VoiceoverModelId;
  text?: string;
  voice?: string;
  languageCode?: string;
  stability?: number;
  similarityBoost?: number;
  style?: number;
  speed?: number;
  timestamps?: boolean;
  dialogueTurns?: DialogueTurnInput[];
}

export const startVoiceoverGeneration = (params: VoiceoverStart): Promise<GenerationStartResult> => (
  withSoundSafetySurface(() => beginVoiceover(params))
);

async function beginVoiceover(params: VoiceoverStart): Promise<GenerationStartResult> {
  requireKieGenerationConfiguration();
  const {
    creditSupabase,
    userId,
    clientRequestKeyHash = null,
    model,
    text,
    voice = 'Rachel',
    languageCode = 'en',
    stability = 0.4,
    similarityBoost = 0.8,
    style = 0,
    speed = 1,
    timestamps = false,
    dialogueTurns,
  } = params;

  const selectedModel = VOICEOVER_MODELS[model];
  if (!selectedModel) {
    throw new Error(`Unsupported voiceover model: ${model}`);
  }

  const normalizedDialogueTurns = normalizeDialogueTurns(dialogueTurns);
  const trimmedText = text?.trim() || '';
  if (model === 'text-to-dialogue-v3') {
    if (normalizedDialogueTurns.length === 0) {
      throw new Error('Dialogue generation requires at least one dialogue turn.');
    }
  } else if (!trimmedText) {
    throw new Error('Voiceover generation requires a prompt input.');
  }
  // What this model is sent, and nothing else the step may still hold: a canvas step that once was a
  // dialogue keeps its turns, and they are not spoken.
  assertGenerationPromptsAllowed(
    model === 'text-to-dialogue-v3' ? normalizedDialogueTurns.map((turn) => turn.text) : [trimmedText],
    { userId, model, hasMediaInputs: false },
  );

  // One billing rule with the workflow canvas's audio quote (audio-generation-billing.ts).
  const cost = voiceoverStartCost(model, { text, dialogueTurns });
  let generationId: string | null = null;
  let predictionId: string | null = null;

  try {
    // The fields each model takes, by Kie's page for it: a dialogue's stability is one of three
    // values, and Multilingual v2 takes no language code (voiceover-provider-input.ts).
    const input = buildVoiceoverProviderInput(model, {
      text: trimmedText,
      voice,
      languageCode,
      stability,
      similarityBoost,
      style,
      speed,
      timestamps,
      dialogueTurns: normalizedDialogueTurns,
    });

    const reservation = await startGenerationRecord(creditSupabase, {
      user_id: userId,
      model: selectedModel.apiModelId,
      cost,
      client_request_key_hash: clientRequestKeyHash,
      prompt: buildVoicePromptPreview(model, trimmedText, normalizedDialogueTurns),
      category: 'audio',
      workflow_settings: {
        model,
        voice,
        languageCode,
        stability,
        similarityBoost,
        style,
        speed,
        timestamps,
        dialogueTurns: normalizedDialogueTurns,
      },
    });
    generationId = reservation.generationId;
    if (reservation.predictionId) {
      return {
        predictionId: reservation.predictionId,
        remainingCredits: reservation.remainingCredits,
        cost: reservation.cost,
        generationId,
        idempotentReplay: reservation.idempotentReplay,
      };
    }

    const submission = await submitOrQueueKieTask(generationId, { model: selectedModel.apiModelId, input }, undefined, { modelId: model });
    predictionId = submission.runId;
    // A queued run has no task to attach yet: whatever sends it attaches it.
    if (!submission.queued) await markGenerationProviderStarted(creditSupabase, generationId, predictionId);

    return {
      predictionId,
      remainingCredits: reservation.remainingCredits,
      cost,
      generationId,
    };
  } catch (error) {
    if (!predictionId && generationId) {
      await settleGenerationStartFailureQuietly({
        creditSupabase,
        error,
        generationId,
        userId,
        cost,
      });
    }
    throw error;
  }
}

/** The version of Suno a sound is made with: the newest, which follows a longer description closest by its page. */
const SUNO_SOUNDS_VERSION = 'V6_1';

interface SoundEffectStart {
  supabase: SupabaseClient;
  creditSupabase: SupabaseClient;
  userId: string;
  clientRequestKeyHash?: string | null;
  prompt: string;
  model?: SoundEffectModelId;
  duration?: number;
  loop?: boolean;
  promptInfluence?: number;
  outputFormat?: 'mp3' | 'wav';
}

export const startSoundEffectGeneration = (params: SoundEffectStart): Promise<GenerationStartResult> => (
  withSoundSafetySurface(() => beginSoundEffect(params))
);

async function beginSoundEffect(params: SoundEffectStart): Promise<GenerationStartResult> {
  requireKieGenerationConfiguration();
  const {
    creditSupabase,
    userId,
    clientRequestKeyHash = null,
    prompt,
    model = 'sound-effect-v2',
    duration = SOUND_EFFECT_DEFAULT_DURATION_SECONDS,
    loop = false,
    promptInfluence = 0.3,
    outputFormat = 'mp3',
  } = params;

  const trimmedPrompt = trimPrompt(prompt, 'Sound-effect generation requires a prompt input.');
  const selectedModel = SOUND_EFFECT_MODELS[model];
  if (!selectedModel) {
    throw new Error(`Unsupported sound-effect model: ${model}`);
  }

  assertGenerationPromptsAllowed([trimmedPrompt], { userId, model, hasMediaInputs: false });

  const cost = soundEffectStartCost(model, duration);
  // Suno is told what to make and says itself how long it is (docs/model-api-references/suno-sounds.md).
  const lengthIsAsked = model !== 'suno-sounds';
  let generationId: string | null = null;
  let predictionId: string | null = null;

  try {
    const reservation = await startGenerationRecord(creditSupabase, {
      user_id: userId,
      model: selectedModel.apiModelId,
      cost,
      client_request_key_hash: clientRequestKeyHash,
      ...(lengthIsAsked ? { duration } : {}),
      prompt: trimmedPrompt,
      category: 'audio',
      workflow_settings: lengthIsAsked
        ? { model, duration, loop, promptInfluence, outputFormat }
        : { model, loop },
    });
    generationId = reservation.generationId;
    if (reservation.predictionId) {
      return {
        predictionId: reservation.predictionId,
        remainingCredits: reservation.remainingCredits,
        cost: reservation.cost,
        generationId,
        idempotentReplay: reservation.idempotentReplay,
      };
    }

    const submission = await submitOrQueueKieTask(generationId, {
      model: selectedModel.apiModelId,
      input: lengthIsAsked
        ? {
            text: trimmedPrompt,
            loop,
            duration_seconds: duration,
            prompt_influence: promptInfluence,
            output_format: outputFormat,
          }
        : { prompt: trimmedPrompt, model: SUNO_SOUNDS_VERSION, sound_loop: loop },
    }, undefined, { modelId: model });
    predictionId = submission.runId;
    // A queued run has no task to attach yet: whatever sends it attaches it.
    if (!submission.queued) await markGenerationProviderStarted(creditSupabase, generationId, predictionId);

    return {
      predictionId,
      remainingCredits: reservation.remainingCredits,
      cost,
      generationId,
    };
  } catch (error) {
    if (!predictionId && generationId) {
      await settleGenerationStartFailureQuietly({
        creditSupabase,
        error,
        generationId,
        userId,
        cost,
      });
    }
    throw error;
  }
}
