import { AppUpdateNeededForModelError } from '@/lib/app-model-maker-consent';
import { generationSafetySurfaceForRequest, withGenerationSafetySurface } from '@/lib/generation-safety-surface';
import { getVerifiedAuthUserResult } from '@/lib/server-auth-user';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isGuestUser } from '@/lib/account-identity';
import { logBackendError } from '@/lib/backend-logger';

import { BackendRateLimitError } from '@/lib/backend-rate-limit';
import { CatalogError } from '@/lib/generation-model-catalog';
import { GenerationProviderAdapterError } from '@/lib/generation-model-adapters';
import { GenerationServiceError } from '@/lib/generation-services';
import {
  getGenerationStartRefusal,
  getHeldProviderSubmissionGenerationId,
  getPublicGenerationStartFailure,
  getRefundedStartGenerationId,
  normalizeGenerationStartFailureCode,
  type GenerationStartFailureCode,
} from '@/lib/generation-public-failure';
import { GenerationStartIdempotencyError } from '@/lib/generation-start-idempotency';
import { reportKieInsufficientCreditsRefusal } from '@/lib/kie-account-balance-refusal';
import { describeKnownProviderRefusal } from '@/lib/provider-failure-messages';
import type { RunAfterResponse } from '@/lib/deferrable-notification';
import { driveQueuedSubmissions } from '@/lib/generation-submission-queue';
import { PROVIDER_ADMISSION_POLICY, withProviderSubmissionQueue } from '@/lib/provider-admission';
import { SourceGenerationValidationError } from '@/lib/source-generation';
import {
  ReferenceDurationChangedError,
  UnifiedGenerationRequestError,
  startUnifiedGenerationForRoute,
} from '@/lib/unified-generation-start-service';

type RouteBody = Record<string, unknown>;

export type UnifiedGenerationRouteResult =
  | {
      ok: true;
      body: RouteBody;
    }
  | {
      ok: false;
      body: RouteBody;
      status: number;
      rateLimitError?: BackendRateLimitError;
    };

export interface UnifiedGenerationRouteInput {
  createAdminSupabase: () => unknown;
  createUserSupabase: () => unknown;
  kieApiKey?: string;
  readRequestBody?: () => Promise<unknown>;
  request: Request;
  /**
   * Runs work once the start has answered. A start that was queued goes on
   * asking for its place there; without one, the status checks, the provider's
   * callback and the cron send it.
   */
  runAfterResponse?: RunAfterResponse;
}

async function readBody(input: UnifiedGenerationRouteInput): Promise<Record<string, unknown>> {
  const body = input.readRequestBody
    ? await input.readRequestBody()
    : await input.request.json();
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new UnifiedGenerationRequestError('Invalid generation request.', 422, {
      body: 'The request body must be an object.',
    });
  }
  return body as Record<string, unknown>;
}

/** What every start route answers when a start throws: a `code` and an `error`, always. */
export type GenerationStartRouteFailure = Extract<UnifiedGenerationRouteResult, { ok: false }>;

/**
 * A start that failed for a reason with no code of its own. On a 5xx nobody
 * can say whether a run began, so a caller keeps its key and checks again.
 */
const GENERATION_START_FAILED_CODE = 'GENERATION_START_FAILED';

/**
 * What the creator is told when the provider turned a start away after the
 * credit hold, and the hold was returned. `getPublicGenerationStartFailure`
 * words the same refusals for a template or workflow step.
 */
const REFUSED_START_ANSWERS = {
  provider_rejected: {
    status: 422,
    message: 'The generation provider could not accept this request. Check your prompt and inputs, then try again. No credits were used.',
  },
  invalid_input_media: {
    status: 422,
    message: 'The generation model could not read one of your uploads. Replace it, then try again. No credits were used.',
  },
  provider_busy: {
    status: 429,
    message: 'The generation provider is busy right now. Try again in a moment. No credits were used.',
  },
  provider_unavailable: {
    status: 503,
    message: 'The generation provider is temporarily unavailable. Try again in a moment. No credits were used.',
  },
} as const;

function refusedStartCode(code: GenerationStartFailureCode): keyof typeof REFUSED_START_ANSWERS {
  if (code === 'invalid_input_media' || code === 'provider_busy' || code === 'provider_unavailable') {
    return code;
  }
  // The creator's hold went through, so a balance the provider calls short is
  // the service's own account, not theirs.
  return code === 'insufficient_credits' ? 'provider_unavailable' : 'provider_rejected';
}

/**
 * A refusal a provider-failure rule knows (a model's safety check, a likeness refusal) is told
 * in that rule's words: our own, never the provider's, and the ones the same refusal is stored
 * and shown in when it is met after the start. Any other refusal keeps its fixed answer.
 */
function refusedStartMessage(code: keyof typeof REFUSED_START_ANSWERS, publicMessage: string): string {
  const ruleWords = code === 'provider_rejected' ? describeKnownProviderRefusal(publicMessage) : null;
  return ruleWords ? `${ruleWords} No credits were used.` : REFUSED_START_ANSWERS[code].message;
}

/**
 * The creator is told the provider is unavailable; the operator is told why,
 * now rather than at the next balance poll (kie-account-balance-refusal.ts).
 * Reporting schedules its work behind this answer and must never change it.
 */
function reportProviderOutOfCredits(): void {
  try {
    reportKieInsufficientCreditsRefusal();
  } catch (error) {
    logBackendError('kie_balance_refusal_report_failed', { error });
  }
}

function generationServiceErrorCode(error: GenerationServiceError): string {
  // `cost_changed` refuses a start before anything is held, so it is not one
  // of the public codes a run can fail with; it is matched on its own first.
  const failureCode: unknown = error.failureCode;
  if (failureCode === 'cost_changed') return failureCode;
  const publicCode = normalizeGenerationStartFailureCode(failureCode);
  if (publicCode) return publicCode;

  switch (error.status) {
    case 400:
    case 422:
      return 'INVALID_GENERATION_REQUEST';
    case 401:
      return 'UNAUTHORIZED';
    case 402:
      return 'insufficient_credits';
    case 409: {
      // The start function's refusals are marked; its one unmarked 409 is a
      // start still unresolved under this key, which a caller checks again.
      const refusal = getGenerationStartRefusal(error);
      if (refusal === 'key_already_used') return 'IDEMPOTENCY_KEY_REUSED';
      return refusal ? 'INVALID_GENERATION_REQUEST' : 'GENERATION_START_IN_PROGRESS';
    }
    case 429:
      return 'provider_busy';
    default:
      return GENERATION_START_FAILED_CODE;
  }
}

/**
 * The one answer of POST /api/generations, /generate, /generate-image and
 * /generate-video to a start that threw, so both apps can choose what to offer
 * from `code`. A route passes the event it logs under and its own words for a
 * failure nobody classified.
 */
export function mapGenerationStartRouteError(
  error: unknown,
  { logEvent, fallbackMessage }: { logEvent: string; fallbackMessage: string },
): GenerationStartRouteFailure {
  if (error instanceof CatalogError) {
    return {
      ok: false,
      body: {
        code: error.code,
        error: error.message,
        fieldErrors: error.fieldErrors,
      },
      status: error.status,
    };
  }
  if (error instanceof AppUpdateNeededForModelError) {
    return { ok: false, body: { code: error.code, error: error.message }, status: error.status };
  }
  if (error instanceof ReferenceDurationChangedError) {
    // The measured lengths travel back so a client can re-quote with them
    // instead of repeating the length it measured itself.
    return {
      ok: false,
      body: {
        code: error.code,
        error: error.message,
        costCredits: error.costCredits,
        quotedCostCredits: error.quotedCostCredits,
        inputs: error.inputs,
      },
      status: error.status,
    };
  }
  if (error instanceof UnifiedGenerationRequestError) {
    return {
      ok: false,
      body: {
        code: 'INVALID_GENERATION_REQUEST',
        error: error.message,
        fieldErrors: error.fieldErrors,
      },
      status: error.status,
    };
  }
  if (error instanceof SourceGenerationValidationError) {
    return {
      ok: false,
      body: {
        code: error.code ?? (error.status < 500 ? 'INVALID_GENERATION_REQUEST' : GENERATION_START_FAILED_CODE),
        error: error.message,
      },
      status: error.status,
    };
  }
  if (error instanceof GenerationStartIdempotencyError) {
    return {
      ok: false,
      body: { code: error.code, error: error.message },
      status: error.status,
    };
  }
  if (error instanceof BackendRateLimitError) {
    return {
      ok: false,
      body: { code: 'RATE_LIMITED', error: error.message },
      status: error.status,
      rateLimitError: error,
    };
  }
  if (error instanceof GenerationProviderAdapterError) {
    return {
      ok: false,
      body: {
        code: error.status < 500
          ? 'INVALID_GENERATION_REQUEST'
          : 'GENERATION_ADAPTER_UNAVAILABLE',
        error: error.status < 500
          ? error.message
          : 'This model is temporarily unavailable.',
      },
      status: error.status,
    };
  }
  const publicFailure = getPublicGenerationStartFailure(error);
  if (publicFailure.code === 'submission_pending') {
    return {
      ok: false,
      body: {
        code: publicFailure.code,
        error: publicFailure.message,
        generationId: getHeldProviderSubmissionGenerationId(error),
      },
      status: 409,
    };
  }
  if (error instanceof GenerationServiceError) {
    if (error.status >= 500) logBackendError(logEvent, { error });
    return {
      ok: false,
      body: { code: generationServiceErrorCode(error), error: error.message },
      status: error.status,
    };
  }
  // Any other error is a refusal only when the start's settlement says so: it
  // marks the error once the generation is failed and its hold returned. That
  // is how the provider's own rejections arrive (a plain `Error` carrying its
  // text), and nothing of that start is left running or reserved.
  const refundedGenerationId = getRefundedStartGenerationId(error);
  if (refundedGenerationId) {
    const code = refusedStartCode(publicFailure.code);
    if (publicFailure.code === 'insufficient_credits') reportProviderOutOfCredits();
    // The provider's words go to the log only: they can carry model ids, URLs
    // or the prompt.
    logBackendError(logEvent, { failureCode: code, generationId: refundedGenerationId, error });
    return {
      ok: false,
      body: { code, error: refusedStartMessage(code, publicFailure.message) },
      status: REFUSED_START_ANSWERS[code].status,
    };
  }
  if (error instanceof SyntaxError) {
    return {
      ok: false,
      body: {
        code: 'INVALID_GENERATION_REQUEST',
        error: 'The generation request could not be processed.',
        fieldErrors: {},
      },
      status: 422,
    };
  }

  logBackendError(logEvent, { error });
  return {
    ok: false,
    body: { code: GENERATION_START_FAILED_CODE, error: fallbackMessage },
    status: 500,
  };
}

type PaidStartParams = Parameters<typeof startUnifiedGenerationForRoute>[0];

/**
 * A start a person waits on, whatever it starts: a creator's run, or a sound for an edit
 * (video-edit-sound-start-service.ts). Who is asking, the queue, the safety rules of the client it
 * came from and the words of every refusal are the same for all of them.
 */
export async function postPaidStartForRoute(
  input: UnifiedGenerationRouteInput,
  { start, logEvent, fallbackMessage }: {
    start: (params: PaidStartParams) => Promise<RouteBody>;
    logEvent: string;
    fallbackMessage: string;
  },
): Promise<UnifiedGenerationRouteResult> {
  const requestStartedAtMs = Date.now();
  const supabase = input.createUserSupabase() as SupabaseClient;
  const {
    data: { user },
    error: authError,
  } = await getVerifiedAuthUserResult(supabase);
  if (authError || !user) {
    return {
      ok: false,
      body: { code: 'UNAUTHORIZED', error: 'Unauthorized: Please log in to generate media.' },
      status: 401,
    };
  }

  if (!input.kieApiKey) {
    logBackendError('kie_ai_api_key_not_found_in_environment_variables');
    return {
      ok: false,
      body: {
        code: 'GENERATION_SERVICE_UNAVAILABLE',
        error: 'Generation is temporarily unavailable.',
      },
      status: 503,
    };
  }

  try {
    const body = await readBody(input);
    // The one place a person waits on a start's answer. Over the provider's
    // limits the run is queued and answers at once, in place of failing
    // (provider-admission.ts). Run steps start elsewhere, with their own retry,
    // and are never queued.
    // The apps' sexual-content rules follow the client (generation-safety-surface.ts).
    const safetySurface = generationSafetySurfaceForRequest(input.request);
    const payload = await withProviderSubmissionQueue(() => withGenerationSafetySurface(safetySurface, () => start({
      request: input.request,
      body,
      userId: user.id,
      callerIsGuest: isGuestUser(user),
      supabase,
      adminSupabase: input.createAdminSupabase() as SupabaseClient,
    })));

    // A queued run is sent by whatever serves the queue next. The request that
    // queued it serves it first and longest, once it has answered: it goes on
    // passing over the head of the queue until its own run has left it.
    if (payload.queued === true && typeof payload.generationId === 'string' && input.runAfterResponse) {
      const generationId = payload.generationId;
      try {
        input.runAfterResponse(() => driveQueuedSubmissions({
          untilGenerationId: generationId,
          // Counted from when the request came in, not from here: the start's
          // own work (staging inputs, the hold) has already spent some of it.
          deadlineMs: requestStartedAtMs + PROVIDER_ADMISSION_POLICY.queueDriveBudgetMs,
        }));
      } catch (error) {
        logBackendError('generation_queued_submission_drive_unscheduled', { generationId, error });
      }
    }
    return { ok: true, body: payload };
  } catch (error) {
    return mapGenerationStartRouteError(error, { logEvent, fallbackMessage });
  }
}

export function postUnifiedGenerationForRoute(
  input: UnifiedGenerationRouteInput,
): Promise<UnifiedGenerationRouteResult> {
  return postPaidStartForRoute(input, {
    start: startUnifiedGenerationForRoute,
    logEvent: 'unified_generation_start_failed',
    fallbackMessage: 'Failed to start generation.',
  });
}
