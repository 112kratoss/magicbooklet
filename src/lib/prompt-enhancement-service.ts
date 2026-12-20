import {
  BackendRateLimitError,
  PROMPT_ENHANCEMENT_RATE_LIMIT,
  enforceBackendRateLimit,
} from '@/lib/backend-rate-limit';
import {
  AiUsageLedgerError,
  buildAiUsageReplayResponse,
  getAiUsageLedgerIdempotencyKey,
  markAiUsageSucceeded,
  readAiUsageEventStatusByKey,
  refundAiUsageLedger,
  startAiUsageLedger,
  type AiUsageLedger,
} from '@/lib/ai-usage-ledger';
import type { RunAfterResponse } from '@/lib/deferrable-notification';
import {
  FAST_ENHANCE_WRITER,
  enhanceWriterCostCredits,
  isAdvancedEnhanceWriter,
  isEnhanceWriterId,
  type EnhanceWriterId,
} from '../../ugc-mobile/lib/enhance-writers/enhance-writers';
import {
  PROMPT_ENHANCER_BACKGROUND_DEADLINE_MS,
  PROMPT_ENHANCER_BACKGROUND_SLOW_SECOND_ASK_MS,
  PROMPT_ENHANCER_PROVIDER_MODEL,
  SUPPORTED_ENHANCEMENT_MODELS,
  applyPromptEnhancementSafeguardsWithMetadata,
  buildEnhancerSystemPrompt,
  buildPromptEnhancementArtifacts,
  callPromptEnhancer,
  callPromptEnhancerWithWriter,
  getPlannerResponseSchema,
  getPromptEnhancementCost,
  promptEnhancerDeadlineMsForWait,
  resolvePromptEnhancerDeadlineMs,
  type EnhancerContext,
  type Medium,
} from '@/lib/prompt-enhancer';
import { IMAGE_MODELS } from '@/lib/models';
import { inspectPromptQuality } from '@/lib/prompt-quality';
import { logBackendError } from '@/lib/backend-logger';

export type PromptEnhancementClient =
  Parameters<typeof enforceBackendRateLimit>[0]
  & Parameters<typeof startAiUsageLedger>[0];

export type PromptEnhancementResult =
  | {
    ok: true;
    response: Record<string, unknown>;
    /** 202 for a background Enhance still being written (`PROMPT_ENHANCEMENT_RUNNING_STATUS`); 200 when absent. */
    status?: number;
  }
  | {
    ok: false;
    status: number;
    error: string;
    code?: string;
    required?: number;
    remainingCredits?: number;
    retryAfterSeconds?: number;
    limit?: number;
    remaining?: number;
    resetAt?: string;
  };

type EnhancePromptForUserInput = {
  body: unknown;
  userId: string;
  request: Request;
  client: PromptEnhancementClient | (() => PromptEnhancementClient);
  /**
   * How long the caller waits for the answer, from a caller whose request cannot
   * state it in `PROMPT_ENHANCER_WAIT_HEADER`: the MCP server, whose request comes
   * from an agent's client (`MCP_ENHANCE_CALLER_WAIT_MS`). It outranks the header.
   */
  callerWaitMs?: number;
  /**
   * Where a background Enhance's writing goes on once its caller has been answered (Next's
   * `after`). Without it, a request that asks for the background is answered as one that does not.
   */
  runAfterResponse?: RunAfterResponse;
  /**
   * Asked before a press is charged, and not before an ask after a background press already
   * charged: a refusal it returns is the answer, and nothing is spent. The MCP server holds an
   * agent to its daily spend here, so an agent asking for an Enhance it has paid for is not refused.
   */
  beforeNewPress?: () => Promise<Extract<PromptEnhancementResult, { ok: false }> | null>;
};

type PromptEnhancementRequest = {
  medium: Medium;
  selectedModel: string;
  prompt: string;
  context?: EnhancerContext;
  bodyRecord: Record<string, unknown>;
  /**
   * The caller follows this Enhance in the background (`background: true` in the body): it is
   * answered within its wait, written or not, and asks again under the press's key until it is.
   */
  background: boolean;
  /** Who writes it (`writer` in the body): Fast, or an Advanced model (`ugc-mobile/lib/enhance-writers/`). */
  writer: EnhanceWriterId;
};

/** The ledger's name for an Enhance. */
const PROMPT_ENHANCEMENT_FEATURE = 'prompt_enhancement';

/**
 * The key an Advanced Enhance holds its price above Fast's under: the press's own key with this
 * after it. The press's hold is Fast's price under the press's key, so its replay and its later
 * asks read as any Enhance's; this second hold is kept when the Advanced model writes it and
 * refunded when Fast does (owner, 2026-12-20: "if there is anything to refund then refund those").
 */
const ADVANCED_SURCHARGE_KEY_SUFFIX = ':advanced';
/**
 * How long a caller following a background Enhance is asked to wait before asking again
 * (contracts/mobile-api-v1.json, enhancePrompt.background.pollDelayMs). Each ask about a running
 * Enhance is one indexed read, and is not counted against the enhancer's rate limit.
 */
export const PROMPT_ENHANCEMENT_POLL_DELAY_MS = 2_000;
/** The status of the answer to a background Enhance still being written. */
export const PROMPT_ENHANCEMENT_RUNNING_STATUS = 202;

const VALID_MEDIUMS: Medium[] = ['image', 'video', 'motion', 'audio'];

const MAX_FRAME_IMAGE_URLS = 3;
const MAX_FRAME_IMAGE_URL_LENGTH = 2048;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

/** Keep only https URLs the enhancer LLM may safely be pointed at. */
function sanitizeFrameImageUrls(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter((url): url is string =>
      typeof url === 'string'
      && url.length <= MAX_FRAME_IMAGE_URL_LENGTH
      && url.startsWith('https://'))
    .slice(0, MAX_FRAME_IMAGE_URLS);
}

function modelTakesGoogleSearch(modelId: string): boolean {
  return Object.hasOwn(IMAGE_MODELS, modelId)
    && (IMAGE_MODELS as Record<string, { supportsGoogleSearch?: boolean }>)[modelId].supportsGoogleSearch === true;
}

function sanitizeEnhancerContext(
  context: EnhancerContext | undefined,
  selectedModel: string,
): EnhancerContext | undefined {
  if (!context) {
    return context;
  }

  const frameImageUrls = sanitizeFrameImageUrls(context.frameImageUrls);
  // Grounding reaches the planner only for a model that takes it. Kie dropped
  // `google_search` from both Nano Banana tiers (re-read 2026-10-20), so none does now,
  // and a saved draft or remix still carrying `googleSearch: true` must not say it is on.
  const { googleSearch, ...rest } = context;
  return {
    ...rest,
    ...(googleSearch === true && modelTakesGoogleSearch(selectedModel) ? { googleSearch: true } : {}),
    frameImageUrls: frameImageUrls.length > 0 ? frameImageUrls : undefined,
  };
}

function validatePromptEnhancementBody(body: unknown): PromptEnhancementRequest | { error: string; status: number } {
  if (!isRecord(body)) {
    return { error: 'Prompt is required', status: 400 };
  }

  const medium = body.medium;
  const selectedModel = body.selectedModel;
  const prompt = body.prompt;
  const context = body.context;

  if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
    return { error: 'Prompt is required', status: 400 };
  }

  if (!medium || !VALID_MEDIUMS.includes(medium as Medium)) {
    return {
      error: `Invalid medium. Must be one of: ${VALID_MEDIUMS.join(', ')}`,
      status: 400,
    };
  }

  if (!selectedModel || typeof selectedModel !== 'string' || !SUPPORTED_ENHANCEMENT_MODELS.has(selectedModel)) {
    return {
      error: `Unsupported model: ${selectedModel}`,
      status: 400,
    };
  }

  const writer = body.writer ?? FAST_ENHANCE_WRITER;
  if (!isEnhanceWriterId(writer)) {
    return { error: `Unknown Enhance writer: ${String(writer)}`, status: 400 };
  }

  return {
    medium: medium as Medium,
    selectedModel,
    prompt,
    context: sanitizeEnhancerContext(
      isRecord(context) ? context as EnhancerContext : undefined,
      selectedModel,
    ),
    bodyRecord: body,
    background: body.background === true,
    writer,
  };
}

function resolveClient(client: EnhancePromptForUserInput['client']) {
  return typeof client === 'function' ? client() : client;
}

function mapRateLimitError(error: BackendRateLimitError): PromptEnhancementResult {
  return {
    ok: false,
    status: error.status,
    code: 'RATE_LIMITED',
    error: error.message,
    retryAfterSeconds: error.retryAfterSeconds,
    limit: error.state.limit,
    remaining: error.state.remaining,
    resetAt: error.state.resetAt,
  };
}

function mapLedgerError(error: AiUsageLedgerError, cost: number): PromptEnhancementResult {
  if (error.code === 'INSUFFICIENT_CREDITS') {
    return {
      ok: false,
      status: 402,
      error: 'Insufficient credits',
      required: cost,
    };
  }

  // A second ask under a press's key comes from a client that lost the first
  // answer (contracts/mobile-api-v1.json, enhancePrompt). By the code it asks
  // again while the first is running; a refunded first ends the press, in the
  // words the lost answer would have used.
  if (error.code === 'AI_USAGE_IN_PROGRESS') {
    return {
      ok: false,
      status: 409,
      code: error.code,
      error: 'Prompt enhancement is still running. Try again in a moment.',
    };
  }
  if (error.code === 'AI_USAGE_KEY_ALREADY_USED') {
    return {
      ok: false,
      status: 409,
      code: error.code,
      error: 'Prompt enhancement failed. Your credits have been refunded.',
      ...(error.remainingCredits !== undefined ? { remainingCredits: error.remainingCredits } : {}),
    };
  }

  return {
    ok: false,
    status: error.status,
    error: error.message,
  };
}

/**
 * The answer to a background Enhance not yet written: ask again under the same key after
 * `retryAfterMs` (contracts/mobile-api-v1.json, enhancePrompt.background). The press's own first
 * answer carries the balance after the hold; an ask after it is marked a replay, so a caller that
 * counts charges (the MCP server's audit) counts this one once.
 */
function stillWriting(extra: Record<string, unknown>): PromptEnhancementResult {
  return {
    ok: true,
    status: PROMPT_ENHANCEMENT_RUNNING_STATUS,
    response: { status: 'running', retryAfterMs: PROMPT_ENHANCEMENT_POLL_DELAY_MS, ...extra },
  };
}

/** The work's own answer if it settles within `waitMs`, or null, without letting go of the work. */
async function settledWithin<T>(work: Promise<T>, waitMs: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), Math.max(0, waitMs));
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function enhancePromptForUser({
  body,
  userId,
  request,
  client,
  callerWaitMs,
  runAfterResponse,
  beforeNewPress,
}: EnhancePromptForUserInput): Promise<PromptEnhancementResult> {
  // The caller's clock has been running since it sent the request, so Kie's
  // deadline counts from here, before the rate limit and the ledger hold.
  const takenAt = Date.now();
  const answerBy = takenAt + (callerWaitMs === undefined
    ? resolvePromptEnhancerDeadlineMs(request.headers)
    : promptEnhancerDeadlineMsForWait(callerWaitMs));
  const validated = validatePromptEnhancementBody(body);
  if ('error' in validated) {
    return {
      ok: false,
      status: validated.status,
      error: validated.error,
    };
  }

  // What the press costs, and what of it is Fast's: an Advanced press holds the rest apart.
  const cost = enhanceWriterCostCredits(validated.writer);
  const fastCost = getPromptEnhancementCost();
  const advanced = isAdvancedEnhanceWriter(validated.writer);
  const resolvedClient = resolveClient(client);

  let idempotencyKey: string | null;
  try {
    idempotencyKey = getAiUsageLedgerIdempotencyKey(request, validated.bodyRecord);
  } catch (error) {
    if (error instanceof AiUsageLedgerError) {
      return mapLedgerError(error, cost);
    }

    throw error;
  }

  // A press can be followed in the background only under a key, the one its later asks carry,
  // and only where its writing can go on behind the answer.
  const background = validated.background && idempotencyKey !== null && runAfterResponse !== undefined;
  // An Advanced model takes a minute or two, which only a press followed in the background waits for.
  if (advanced && !background) {
    return {
      ok: false,
      status: 400,
      error: 'Advanced Enhance needs the latest version of Magic Booklet. Update the app, or choose Fast.',
    };
  }
  // An ask after a background press is answered from the ledger: one read while the press runs,
  // and its replay once settled. Neither is a new press, so neither spends the rate limit.
  let askAfterPress = false;
  if (background && idempotencyKey !== null) {
    let earlier: Awaited<ReturnType<typeof readAiUsageEventStatusByKey>>;
    try {
      earlier = await readAiUsageEventStatusByKey(resolvedClient, {
        userId,
        feature: PROMPT_ENHANCEMENT_FEATURE,
        idempotencyKey,
      });
    } catch (error) {
      if (error instanceof AiUsageLedgerError) {
        return mapLedgerError(error, cost);
      }

      throw error;
    }
    if (earlier === 'pending') {
      return stillWriting({ idempotentReplay: true });
    }
    askAfterPress = earlier === 'settled';
  }

  if (!askAfterPress) {
    const refusal = await beforeNewPress?.();
    if (refusal) return refusal;

    try {
      await enforceBackendRateLimit(resolvedClient, {
        ...PROMPT_ENHANCEMENT_RATE_LIMIT,
        key: userId,
      });
    } catch (error) {
      if (error instanceof BackendRateLimitError) {
        return mapRateLimitError(error);
      }

      throw error;
    }
  }

  let ledger: AiUsageLedger;
  try {
    ledger = await startAiUsageLedger(resolvedClient, {
      userId,
      feature: PROMPT_ENHANCEMENT_FEATURE,
      provider: 'kie',
      model: advanced ? validated.writer : PROMPT_ENHANCER_PROVIDER_MODEL,
      medium: validated.medium,
      cost: fastCost,
      inputPrompt: validated.prompt,
      idempotencyKey,
    });
  } catch (error) {
    if (error instanceof AiUsageLedgerError) {
      return mapLedgerError(error, cost);
    }

    throw error;
  }

  if (ledger.idempotentReplay) {
    return {
      ok: true,
      response: buildAiUsageReplayResponse(ledger),
    };
  }

  let surcharge: AiUsageLedger | null = null;
  if (advanced && idempotencyKey !== null) {
    const held = await holdAdvancedSurcharge(resolvedClient, {
      userId,
      validated,
      ledger,
      cost,
      fastCost,
      idempotencyKey,
    });
    if (!held.ok) return held.result;
    surcharge = held.surcharge;
  }
  const charge: PressCharge = { ledger, surcharge, cost, fastCost };

  if (!background || !runAfterResponse) {
    return writeEnhancement(resolvedClient, validated, charge, answerBy, false);
  }

  // Answered within the caller's wait, written or not; the writer has the background's deadline.
  const writing = writeEnhancement(
    resolvedClient,
    validated,
    charge,
    takenAt + PROMPT_ENHANCER_BACKGROUND_DEADLINE_MS,
    true,
  );
  const written = await settledWithin(writing, answerBy - Date.now());
  if (written) return written;

  runAfterResponse(() => writing.then(
    () => undefined,
    // The writer settles its own charge, refunding on any failure; only a settle that itself
    // failed reaches here, and the stale-charge refund catches that one after ten minutes.
    (error: unknown) => logBackendError('enhanceprompt_background_failed', { error }),
  ));
  return stillWriting({ remainingCredits: (surcharge ?? ledger).remainingCredits });
}

/**
 * What a press has held: Fast's price under its key (`ledger`), and for an Advanced press the rest
 * of its price apart (`surcharge`), kept only if the Advanced model writes it.
 */
interface PressCharge {
  ledger: AiUsageLedger;
  surcharge: AiUsageLedger | null;
  cost: number;
  fastCost: number;
}

/**
 * Holds an Advanced press's price above Fast's, after the press's own hold. Where it cannot be held
 * (too few credits for the whole price, or any failure), nothing is written: the press's hold is
 * given back, and the answer says the whole price.
 */
async function holdAdvancedSurcharge(
  client: PromptEnhancementClient,
  input: {
    userId: string;
    validated: PromptEnhancementRequest;
    ledger: AiUsageLedger;
    cost: number;
    fastCost: number;
    idempotencyKey: string;
  },
): Promise<{ ok: true; surcharge: AiUsageLedger } | { ok: false; result: PromptEnhancementResult }> {
  const { userId, validated, ledger, cost, fastCost, idempotencyKey } = input;
  let surcharge: AiUsageLedger;
  try {
    surcharge = await startAiUsageLedger(client, {
      userId,
      feature: PROMPT_ENHANCEMENT_FEATURE,
      provider: 'kie',
      model: validated.writer,
      medium: validated.medium,
      cost: cost - fastCost,
      inputPrompt: validated.prompt,
      idempotencyKey: `${idempotencyKey}${ADVANCED_SURCHARGE_KEY_SUFFIX}`,
    });
  } catch (error) {
    const refund = await refundAiUsageLedger(client, ledger, error).catch((refundError: unknown) => {
      logBackendError('enhanceprompt_advanced_hold_refund_failed', { error: refundError });
      return null;
    });
    if (!(error instanceof AiUsageLedgerError)) throw error;
    const mapped = mapLedgerError(error, cost);
    return {
      ok: false,
      result: !mapped.ok && typeof refund?.remainingCredits === 'number'
        ? { ...mapped, remainingCredits: refund.remainingCredits }
        : mapped,
    };
  }

  // A fresh press's key has never held this price: one that has belongs to another press, so this
  // one is not written, rather than written at Fast's price or charged twice.
  if (surcharge.idempotentReplay) {
    const refund = await refundAiUsageLedger(client, ledger, new Error('advanced hold key already used')).catch(() => null);
    return {
      ok: false,
      result: {
        ok: false,
        status: 409,
        code: 'AI_USAGE_KEY_ALREADY_USED',
        error: 'This Enhance was already used. Press Enhance again.',
        ...(typeof refund?.remainingCredits === 'number' ? { remainingCredits: refund.remainingCredits } : {}),
      },
    };
  }
  return { ok: true, surcharge };
}

/**
 * One Enhance's writing, after its hold: Kie writes until `writeBy`, and the charge is settled,
 * kept with the answer or refunded on any failure. An Advanced press keeps its whole price when its
 * model writes it; when Fast does, the price above Fast's is refunded first, so the answer, and its
 * replay, carry the balance after it, and say who wrote it and what came back.
 */
async function writeEnhancement(
  client: PromptEnhancementClient,
  validated: PromptEnhancementRequest,
  charge: PressCharge,
  writeBy: number,
  background: boolean,
): Promise<PromptEnhancementResult> {
  const { ledger, surcharge, cost, fastCost } = charge;
  try {
    const systemPrompt = buildEnhancerSystemPrompt(
      validated.medium,
      validated.selectedModel,
      validated.context,
      validated.prompt
    );

    const responseSchema = getPlannerResponseSchema(validated.selectedModel);
    const writerOptions = {
      ...(validated.context?.frameImageUrls?.length ? { imageUrls: validated.context.frameImageUrls } : {}),
      ...(responseSchema ? { responseSchema } : {}),
      deadlineMs: Math.max(0, writeBy - Date.now()),
      ...(background ? { slowSecondAskAfterMs: PROMPT_ENHANCER_BACKGROUND_SLOW_SECOND_ASK_MS } : {}),
    };
    const result = isAdvancedEnhanceWriter(validated.writer)
      ? await callPromptEnhancerWithWriter(validated.writer, systemPrompt, validated.prompt, writerOptions)
      : { ...(await callPromptEnhancer(systemPrompt, validated.prompt, writerOptions)), writer: FAST_ENHANCE_WRITER };
    const artifacts = buildPromptEnhancementArtifacts(
      validated.medium,
      validated.selectedModel,
      result.enhancedPrompt,
      validated.context,
      validated.prompt
    );
    const safeguardResult = applyPromptEnhancementSafeguardsWithMetadata(
      validated.prompt,
      artifacts.compiledPrompt,
      validated.context,
      validated.selectedModel
    );
    const enhancedPrompt = safeguardResult.enhancedPrompt;
    const finalInspection = inspectPromptQuality({
      medium: validated.medium,
      selectedModel: validated.selectedModel,
      prompt: enhancedPrompt,
      context: validated.context,
    });

    // An Advanced press Fast wrote gives back the price above Fast's. The answer, stored for its
    // replay before that refund is made, carries the balance after it.
    const fellBack = surcharge !== null && result.writer !== validated.writer;
    const remainingCredits = surcharge
      ? surcharge.remainingCredits + (fellBack ? cost - fastCost : 0)
      : ledger.remainingCredits;
    const writerFields: Record<string, unknown> = !surcharge
      ? {}
      : fellBack
        ? {
          writer: result.writer,
          requestedWriter: validated.writer,
          fellBack: true,
          chargedCredits: fastCost,
          refundedCredits: cost - fastCost,
        }
        : { writer: result.writer, chargedCredits: cost };

    const responsePayload = {
      enhancedPrompt,
      remainingCredits,
      ...writerFields,
      agentId: artifacts.agentId,
      qualityScore: finalInspection.qualityScore,
      warnings: finalInspection.warnings,
      appliedSafeguards: [
        ...artifacts.appliedSafeguards,
        ...safeguardResult.appliedSafeguards,
      ],
    };

    await markAiUsageSucceeded(client, ledger, enhancedPrompt, responsePayload);
    // The press is settled, and is not refunded from here: the price above Fast's is settled after
    // it, by who wrote it.
    if (surcharge) await settleAdvancedSurcharge(client, surcharge, fellBack, validated.writer);

    return {
      ok: true,
      response: responsePayload,
    };
  } catch (error) {
    logBackendError('enhanceprompt_enhancement_failed', { error: error, ...(background ? { background } : {}) });

    if (surcharge) {
      // Refunded with the press's own hold; one that fails here is refunded by the stale-charge
      // run ten minutes on (`stale-ai-usage-refunds.ts`).
      await refundAiUsageLedger(client, surcharge, error).catch((refundError: unknown) => {
        logBackendError('enhanceprompt_advanced_refund_failed', { error: refundError });
      });
    }
    await refundAiUsageLedger(client, ledger, error);

    return {
      ok: false,
      status: 502,
      error: 'Prompt enhancement failed. Your credits have been refunded.',
      remainingCredits: (surcharge ?? ledger).remainingCredits + cost,
    };
  }
}

/**
 * The price above Fast's, settled after the press: kept where the Advanced model wrote it, refunded
 * where Fast did. A settle that fails leaves the hold pending, and the stale-charge run refunds it
 * ten minutes on: the creator keeps the answer and is charged Fast's price, never more.
 */
async function settleAdvancedSurcharge(
  client: PromptEnhancementClient,
  surcharge: AiUsageLedger,
  fellBack: boolean,
  writer: EnhanceWriterId,
): Promise<void> {
  try {
    if (fellBack) {
      await refundAiUsageLedger(client, surcharge, new Error(`${writer} could not answer; Fast wrote it`));
    } else {
      await markAiUsageSucceeded(client, surcharge, `${writer} wrote it`, { writer });
    }
  } catch (error) {
    logBackendError('enhanceprompt_advanced_settle_failed', { error, writer, fellBack });
  }
}
