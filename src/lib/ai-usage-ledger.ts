import { createHash } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendInfo, logBackendWarning } from '@/lib/backend-logger';

export class AiUsageLedgerError extends Error {
  status: number;
  code:
    | 'INSUFFICIENT_CREDITS'
    | 'USAGE_EVENT_FAILED'
    | 'INVALID_AI_USAGE_REQUEST'
    | 'AI_USAGE_PROFILE_NOT_FOUND'
    | 'INVALID_IDEMPOTENCY_KEY'
    | 'IDEMPOTENCY_KEY_MISMATCH'
    | 'AI_USAGE_IN_PROGRESS'
    | 'AI_USAGE_REPLAY_UNAVAILABLE'
    | 'AI_USAGE_KEY_ALREADY_USED'
    | 'AI_USAGE_PENDING_ELSEWHERE'
    | 'AI_USAGE_ALREADY_REFUNDED'
    | 'AI_USAGE_ALREADY_SETTLED';
  requiredCredits?: number;
  /**
   * The balance the ledger read, where its answer gave one: after a refund, the refunded balance;
   * where a held charge was refused, what there was.
   */
  remainingCredits?: number;
  /** With `AI_USAGE_PENDING_ELSEWHERE`: how many more credits would let the same request start now. */
  creditShortfall?: number;

  constructor(
    message: string,
    status: number,
    code: AiUsageLedgerError['code'],
    requiredCredits?: number,
  ) {
    super(message);
    this.name = 'AiUsageLedgerError';
    this.status = status;
    this.code = code;
    this.requiredCredits = requiredCredits;
  }
}

export type AiUsageLedgerStartInput = {
  userId: string;
  cost: number;
  feature: string;
  provider: string;
  model: string;
  medium: string | null;
  inputPrompt: string;
  idempotencyKey?: string | null;
};

export type AiUsageLedger = {
  eventId: string;
  remainingCredits: number;
  cost: number;
  userId: string;
  idempotentReplay?: boolean;
  responsePayload?: Record<string, unknown>;
};

export type AiUsageSettlementResult = {
  status: 'succeeded' | 'already_succeeded' | 'refunded' | 'already_refunded';
  eventId: string;
  settled: boolean;
  remainingCredits: number | null;
};

export type HeldAiUsageLedgerStartInput = Omit<AiUsageLedgerStartInput, 'cost' | 'idempotencyKey'> & {
  /** The most the request can cost, in whole credits: what it uses above this is never charged. */
  maxCost: number;
  /** Always sent: a start whose answer was lost, asked again without one, would hold twice. */
  idempotencyKey: string;
};

/**
 * A charge that holds credits until what was used is known (`startHeldAiUsageLedger`). It has no
 * `cost`, so `markAiUsageSucceeded`, which would keep the whole hold, does not take it.
 */
export type HeldAiUsageLedger = {
  eventId: string;
  userId: string;
  /** What left the balance: `maxCost`, or the whole balance where that was smaller. */
  heldCredits: number;
  /** The balance less the hold. What the person has once it settles is the settlement's to say. */
  remainingCredits: number;
  idempotentReplay?: false;
};

/** The answer to a repeat of a held request that already settled: nothing is held or charged again. */
export type HeldAiUsageReplay = {
  eventId: string;
  userId: string;
  chargedCredits: number;
  remainingCredits: number;
  idempotentReplay: true;
  responsePayload: Record<string, unknown>;
};

export type HeldAiUsageSettlementResult = {
  status: 'succeeded' | 'already_succeeded';
  eventId: string;
  settled: boolean;
  heldCredits: number;
  /** What was used, up to `maxCost`: from the hold and, above a short one, from the balance. */
  chargedCredits: number;
  /** What came back of the hold, 0 where all of it was charged. */
  returnedCredits: number;
  remainingCredits: number | null;
};

/** The most credits a figure can name: the ledger counts them in Postgres's `integer`. */
const MAX_CREDITS = 2_147_483_647;
const HEADER_NAME = 'idempotency-key';
const MAX_KEY_LENGTH = 256;

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) return message;
  }
  return fallback;
}

function readBodyKey(body: Record<string, unknown>): string | null {
  const idempotencyKey = body.idempotencyKey;
  if (typeof idempotencyKey === 'string') return idempotencyKey;

  const requestId = body.requestId;
  return typeof requestId === 'string' ? requestId : null;
}

function normalizeKey(value: string, source: string): string {
  const key = value.trim();
  if (!key) {
    throw new AiUsageLedgerError(
      `${source} idempotency key cannot be blank.`,
      400,
      'INVALID_IDEMPOTENCY_KEY',
    );
  }

  if (key.length > MAX_KEY_LENGTH) {
    throw new AiUsageLedgerError(
      `${source} idempotency key must be ${MAX_KEY_LENGTH} characters or fewer.`,
      400,
      'INVALID_IDEMPOTENCY_KEY',
    );
  }

  return key;
}

/**
 * Refuses a figure that is missing, a fraction, past counting or under `least`: a fault of the caller's,
 * never a price to guess at, and refused the same however often it is sent.
 */
function requireCredits(credits: number, least: 0 | 1, message: string): void {
  if (Number.isInteger(credits) && credits >= least && credits <= MAX_CREDITS) return;
  throw new AiUsageLedgerError(message, 500, 'INVALID_AI_USAGE_REQUEST');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function getAiUsageLedgerIdempotencyKey(
  request: Request,
  body: Record<string, unknown>,
): string | null {
  const headerValue = request.headers.get(HEADER_NAME);
  const bodyValue = readBodyKey(body);

  const headerKey = headerValue === null ? null : normalizeKey(headerValue, 'Header');
  const bodyKey = bodyValue === null ? null : normalizeKey(bodyValue, 'Request');

  if (headerKey && bodyKey && headerKey !== bodyKey) {
    throw new AiUsageLedgerError(
      'Idempotency-Key header and request body idempotency key must match.',
      400,
      'IDEMPOTENCY_KEY_MISMATCH',
    );
  }

  return headerKey ?? bodyKey;
}

export function hashAiUsageLedgerIdempotencyKey(userId: string, feature: string, key: string): string {
  return createHash('sha256')
    .update(userId)
    .update('\0')
    .update(feature)
    .update('\0')
    .update(key)
    .digest('hex');
}

/** The account's spendable balance (`profiles.credits`), or 0 where it has no profile. */
export async function readCreditBalance(client: SupabaseClient, userId: string): Promise<number> {
  const { data, error } = await client
    .from('profiles')
    .select('credits')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw error;
  const credits = (data as { credits?: unknown } | null)?.credits;
  return typeof credits === 'number' ? credits : 0;
}

export function buildAiUsageReplayResponse(
  ledger: Pick<AiUsageLedger, 'remainingCredits' | 'responsePayload'>,
): Record<string, unknown> {
  return {
    ...(ledger.responsePayload ?? {}),
    remainingCredits: ledger.remainingCredits,
    idempotentReplay: true,
  };
}

/**
 * What became of a paid request a client asks after under its key, read without the hold's locks:
 * `pending` while it runs, `settled` once it succeeded or was refunded, and null where nothing was
 * started under the key. A client that follows a request in the background asks every few
 * seconds (`prompt-enhancement-service.ts`), and an ask about a running request is answered from
 * this alone. A settled one is answered by `startAiUsageLedger`, which replays it or says it was
 * refunded, with the balance, and never charges again.
 */
export async function readAiUsageEventStatusByKey(
  client: SupabaseClient,
  input: { userId: string; feature: string; idempotencyKey: string },
): Promise<'pending' | 'settled' | null> {
  const { data, error } = await client
    .from('ai_usage_events')
    .select('status')
    .eq('user_id', input.userId)
    .eq('feature', input.feature)
    .eq('client_request_key_hash', hashAiUsageLedgerIdempotencyKey(input.userId, input.feature, input.idempotencyKey))
    .maybeSingle();

  if (error) {
    throw new AiUsageLedgerError(
      errorMessage(error, 'Failed to read AI usage.'),
      500,
      'USAGE_EVENT_FAILED',
    );
  }

  const status = isRecord(data) ? data.status : null;
  if (status === null || status === undefined) return null;
  return status === 'pending' ? 'pending' : 'settled';
}

export async function startAiUsageLedger(
  client: SupabaseClient,
  input: AiUsageLedgerStartInput,
): Promise<AiUsageLedger> {
  const { data, error } = await client.rpc('start_ai_usage_event', {
    p_user_id: input.userId,
    p_cost: input.cost,
    ...startRequestParams(input),
  });

  return readAiUsageStart(data, error, {
    userId: input.userId,
    cost: input.cost,
    insufficientCredits: `Insufficient credits. This action costs ${input.cost} credits.`,
  });
}

/**
 * Starts a charge that is settled for what was used: holds `maxCost`, or the whole balance where
 * that is smaller, and is refused with nothing to hold. A smaller balance is refused as well while
 * something else of the account's that began in the last hour is pending, another charge or a render
 * (`AI_USAGE_PENDING_ELSEWHERE`): those credits may come back. The same request goes through once
 * that has finished, or at once with `creditShortfall` more. Neither a refusal nor a repeat says how
 * much was held. A `maxCost` that is not a whole number of credits, 1 or more, is refused for good
 * (`INVALID_AI_USAGE_REQUEST`), with nothing held.
 *
 * The hold is out of the balance until `settleHeldAiUsageLedger` charges it or
 * `refundAiUsageLedger` gives it all back. A request settles inside ten minutes: from then on the
 * sweep of charges left pending (`stale-ai-usage-refunds.ts`) may give it back, and by minute 35 it
 * has. A start whose answer was lost holds until then as well: asked again it reads
 * `AI_USAGE_IN_PROGRESS`, which one still at work reads too, so it is never refunded on that word.
 */
export async function startHeldAiUsageLedger(
  client: SupabaseClient,
  input: HeldAiUsageLedgerStartInput,
): Promise<HeldAiUsageLedger | HeldAiUsageReplay> {
  requireCredits(input.maxCost, 1, 'AI usage can only be held for a whole number of credits.');

  const { data, error } = await client.rpc('start_held_ai_usage_event', {
    p_user_id: input.userId,
    p_max_cost: input.maxCost,
    ...startRequestParams(input),
  });
  if (!error && isRecord(data) && data.status === 'pending_elsewhere') {
    const refusal = new AiUsageLedgerError(
      'Something else of yours is still running. Try again when it finishes.',
      409,
      'AI_USAGE_PENDING_ELSEWHERE',
    );
    if (typeof data.remaining_credits === 'number') refusal.remainingCredits = data.remaining_credits;
    if (typeof data.credit_shortfall === 'number') refusal.creditShortfall = data.credit_shortfall;
    throw refusal;
  }

  const { cost, eventId, remainingCredits, responsePayload, userId } = readAiUsageStart(data, error, {
    userId: input.userId,
    // The least it holds: a refusal names no more than this.
    cost: 1,
    insufficientCredits: 'Insufficient credits.',
    refusalSaysBalance: true,
  });

  return responsePayload
    ? { eventId, userId, chargedCredits: cost, remainingCredits, idempotentReplay: true, responsePayload }
    : { eventId, userId, heldCredits: cost, remainingCredits };
}

function startRequestParams(input: Omit<AiUsageLedgerStartInput, 'cost'>) {
  return {
    p_feature: input.feature,
    p_provider: input.provider,
    p_model: input.model,
    p_medium: input.medium,
    p_input_prompt: input.inputPrompt,
    p_client_request_key_hash: input.idempotencyKey
      ? hashAiUsageLedgerIdempotencyKey(input.userId, input.feature, input.idempotencyKey)
      : null,
  };
}

/** Reads the answers the two starts share: a held start is a fixed one that sized its own cost. */
function readAiUsageStart(
  data: unknown,
  error: unknown,
  input: { userId: string; cost: number; insufficientCredits: string; refusalSaysBalance?: boolean },
): AiUsageLedger {
  if (error || !isRecord(data)) {
    throw new AiUsageLedgerError(
      errorMessage(error, 'Failed to start AI usage.'),
      500,
      'USAGE_EVENT_FAILED',
    );
  }

  const status = typeof data.status === 'string' ? data.status : null;
  const eventId = typeof data.event_id === 'string' ? data.event_id : null;
  const remainingCredits = typeof data.remaining_credits === 'number' ? data.remaining_credits : null;
  const cost = typeof data.cost === 'number' ? data.cost : input.cost;

  if (status === 'invalid_cost' || status === 'invalid_request') {
    throw new AiUsageLedgerError(
      'AI usage request is invalid.',
      400,
      'INVALID_AI_USAGE_REQUEST',
    );
  }

  if (status === 'profile_not_found') {
    throw new AiUsageLedgerError(
      'Could not find a credit profile for this account.',
      401,
      'AI_USAGE_PROFILE_NOT_FOUND',
    );
  }

  if (status === 'insufficient_credits') {
    const refusal = new AiUsageLedgerError(
      input.insufficientCredits,
      402,
      'INSUFFICIENT_CREDITS',
      typeof data.required_credits === 'number' ? data.required_credits : input.cost,
    );
    if (input.refusalSaysBalance && remainingCredits !== null) refusal.remainingCredits = remainingCredits;
    throw refusal;
  }

  if (status === 'in_progress') {
    throw new AiUsageLedgerError(
      'A paid AI request with this idempotency key is already running. Retry shortly.',
      409,
      'AI_USAGE_IN_PROGRESS',
    );
  }

  if (status === 'succeeded_replay') {
    if (!isRecord(data.response_payload)) {
      throw new AiUsageLedgerError(
        'This paid AI request already completed, but its replay response is unavailable.',
        409,
        'AI_USAGE_REPLAY_UNAVAILABLE',
      );
    }

    return {
      eventId: eventId ?? '',
      remainingCredits: remainingCredits ?? 0,
      cost,
      userId: input.userId,
      idempotentReplay: true,
      responsePayload: data.response_payload,
    };
  }

  if (status === 'key_already_used') {
    const keyUsed = new AiUsageLedgerError(
      'This idempotency key was already used by a failed or refunded paid AI request. Retry with a new key.',
      409,
      'AI_USAGE_KEY_ALREADY_USED',
    );
    // A client that followed the request in the background learns of the refund here, and its
    // balance with it.
    if (remainingCredits !== null) keyUsed.remainingCredits = remainingCredits;
    throw keyUsed;
  }

  if (status === 'invalid_idempotency_key') {
    throw new AiUsageLedgerError(
      'AI usage idempotency key is invalid.',
      400,
      'INVALID_IDEMPOTENCY_KEY',
    );
  }

  if (status !== 'started' || !eventId || typeof remainingCredits !== 'number') {
    throw new AiUsageLedgerError(
      'Failed to start AI usage.',
      500,
      'USAGE_EVENT_FAILED',
    );
  }

  return {
    eventId,
    remainingCredits,
    cost,
    userId: input.userId,
  };
}

export async function markAiUsageSucceeded(
  client: SupabaseClient,
  ledger: AiUsageLedger,
  outputText: string,
  responsePayload?: Record<string, unknown>,
): Promise<AiUsageSettlementResult> {
  return settleAiUsageLedger(client, ledger, {
    outcome: 'succeeded',
    outputText,
    responsePayload,
  });
}

/**
 * Gives a charge back whole: a fixed one's cost, or all a held one holds. One that throws
 * `USAGE_EVENT_FAILED` may be sent again a few times; the sweep of charges left pending is behind it.
 *
 * A held charge that can no longer be refunded says so with a code of its own, final whatever is sent
 * again. `AI_USAGE_ALREADY_SETTLED`: it was charged for what it used before this came.
 * `INVALID_AI_USAGE_REQUEST`: no charge has that id (its account was deleted). A fixed charge, which its
 * `cost` tells apart, reads `USAGE_EVENT_FAILED` for both, the one code its callers know.
 */
export async function refundAiUsageLedger(
  client: SupabaseClient,
  ledger: AiUsageLedger | Pick<HeldAiUsageLedger, 'eventId'>,
  error: unknown,
): Promise<AiUsageSettlementResult> {
  return settleAiUsageLedger(client, ledger, {
    outcome: 'refunded',
    errorMessage: errorMessage(error, 'Unknown error'),
    held: !('cost' in ledger),
  });
}

/**
 * Charges a held request for what it used, and gives the rest of the hold back, in one step. What a
 * short hold does not cover is charged to the balance, never below zero, and what was used above the
 * start's `maxCost` never is. A repeat answers the figures the first one settled, and moves nothing.
 *
 * So a settle that throws `USAGE_EVENT_FAILED`, which does not say whether it was applied, is sent
 * again a few times with the same event, and never answered with a refund, which would give the work
 * away. The other codes are final: the same call is refused again. `AI_USAGE_ALREADY_REFUNDED`: the
 * hold was given back whole before this came. `INVALID_AI_USAGE_REQUEST`: no held charge has that id
 * (its account was deleted, or the charge is a fixed one), or the amount is not one the ledger can
 * charge, as where a provider's answer named none. After a bad amount the hold is still out, up to the
 * whole balance and until the sweep, so the caller does not stop there: it settles with an amount of its
 * own, or refunds.
 */
export async function settleHeldAiUsageLedger(
  client: SupabaseClient,
  ledger: Pick<HeldAiUsageLedger, 'eventId' | 'heldCredits'>,
  used: {
    /** In whole credits. Turning the provider's figure into them, and rounding it, is the caller's. */
    actualCost: number;
    outputText: string;
    responsePayload?: Record<string, unknown>;
  },
): Promise<HeldAiUsageSettlementResult> {
  requireCredits(used.actualCost, 0, 'AI usage can only be settled for a whole number of credits.');

  // Settled, or never to be: asked again, the last three answer the same.
  const answers = ['succeeded', 'already_succeeded', 'transition_conflict', 'not_found', 'not_held'];
  const data = await sendSettlement(client, ledger.eventId, answers, 'settle_held_ai_usage_event', {
    p_event_id: ledger.eventId,
    p_actual_cost: used.actualCost,
    p_output_text: used.outputText.slice(0, 5000),
    p_response_payload: used.responsePayload ?? null,
  });

  if (data.status === 'transition_conflict') {
    throw new AiUsageLedgerError(
      'This AI charge was refunded before it settled.',
      409,
      'AI_USAGE_ALREADY_REFUNDED',
    );
  }
  if (data.status === 'not_found' || data.status === 'not_held') {
    throw new AiUsageLedgerError(
      'There is no held AI charge to settle.',
      500,
      'INVALID_AI_USAGE_REQUEST',
    );
  }

  const maxCredits = data.max_credits as number;
  const result: HeldAiUsageSettlementResult = {
    status: data.status as HeldAiUsageSettlementResult['status'],
    eventId: ledger.eventId,
    settled: data.settled === true,
    heldCredits: data.held_credits as number,
    chargedCredits: data.charged_credits as number,
    returnedCredits: data.returned_credits as number,
    remainingCredits: typeof data.remaining_credits === 'number' ? data.remaining_credits : null,
  };

  // The difference is ours to bear, and the row does not say what was used. Above the maximum, the
  // worst case the caller works out is wrong; within it, the person had no more.
  if (result.settled && used.actualCost > result.chargedCredits) {
    const { heldCredits, chargedCredits } = result;
    const unpaid = { eventId: ledger.eventId, actualCost: used.actualCost, maxCredits, heldCredits, chargedCredits };
    if (used.actualCost > maxCredits) logBackendWarning('ai_usage_above_maximum', unpaid);
    else logBackendInfo('ai_usage_short_of_credits', unpaid);
  }

  return result;
}

async function settleAiUsageLedger(
  client: SupabaseClient,
  ledger: Pick<AiUsageLedger, 'eventId'>,
  settlement: {
    outcome: 'succeeded' | 'refunded';
    outputText?: string;
    responsePayload?: Record<string, unknown>;
    errorMessage?: string;
    held?: boolean;
  },
): Promise<AiUsageSettlementResult> {
  const acceptedStatuses = settlement.outcome === 'succeeded'
    ? ['succeeded', 'already_succeeded']
    : ['refunded', 'already_refunded'];
  // Never to be: asked again, these answer the same. Only a held charge's caller is told them apart.
  if (settlement.held) acceptedStatuses.push('transition_conflict', 'not_found');

  const data = await sendSettlement(client, ledger.eventId, acceptedStatuses, 'settle_ai_usage_event', {
    p_event_id: ledger.eventId,
    p_outcome: settlement.outcome,
    p_output_text: settlement.outputText?.slice(0, 5000) ?? null,
    p_response_payload: settlement.responsePayload ?? null,
    p_error_message: settlement.errorMessage?.slice(0, 1000) ?? null,
  });

  if (data.status === 'transition_conflict') {
    throw new AiUsageLedgerError(
      'This AI charge was settled before it was refunded.',
      409,
      'AI_USAGE_ALREADY_SETTLED',
    );
  }
  if (data.status === 'not_found') {
    throw new AiUsageLedgerError(
      'There is no AI charge to refund.',
      500,
      'INVALID_AI_USAGE_REQUEST',
    );
  }

  return {
    status: data.status as AiUsageSettlementResult['status'],
    eventId: ledger.eventId,
    settled: data.settled === true,
    remainingCredits: typeof data.remaining_credits === 'number'
      ? data.remaining_credits
      : null,
  };
}

/**
 * The same parameters without what Postgres cannot store. It refuses a call that holds a NUL or half
 * of a surrogate pair, in text and in jsonb alike, and would refuse a retry the same way, so that a
 * reply with one in it could never be charged for. Both are dropped, from keys as from values, and
 * with them the half of a character that a cut to length can leave. In JSON they are these escapes,
 * and the first alternative steps over every other one. Anything without them is sent as it is.
 */
function withoutUnstorable(params: Record<string, unknown>): Record<string, unknown> {
  const json = JSON.stringify(params);
  const storable = json.replace(/(\\[^u])|\\u(?:0000|d[89a-f][0-9a-f]{2})/g, '$1');
  return storable === json ? params : JSON.parse(storable);
}

/** Sends a settlement and returns the database's answer where it is one of `acceptedStatuses`. */
async function sendSettlement(
  client: SupabaseClient,
  eventId: string,
  acceptedStatuses: string[],
  fn: 'settle_ai_usage_event' | 'settle_held_ai_usage_event',
  params: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  let rpcResult: Awaited<ReturnType<SupabaseClient['rpc']>>;

  try {
    rpcResult = await client.rpc(fn, withoutUnstorable(params));
  } catch (error) {
    throw new AiUsageLedgerError(
      errorMessage(error, 'Failed to settle AI usage.'),
      500,
      'USAGE_EVENT_FAILED',
    );
  }

  const { data, error } = rpcResult;
  if (error || !isRecord(data)) {
    throw new AiUsageLedgerError(
      errorMessage(error, 'Failed to settle AI usage.'),
      500,
      'USAGE_EVENT_FAILED',
    );
  }

  const status = typeof data.status === 'string' ? data.status : '';
  if (!acceptedStatuses.includes(status) || data.event_id !== eventId) {
    const currentStatus = typeof data.current_status === 'string'
      ? ` Current state: ${data.current_status}.`
      : '';
    throw new AiUsageLedgerError(
      `AI usage settlement was not applied.${currentStatus}`,
      500,
      'USAGE_EVENT_FAILED',
    );
  }

  return data;
}
