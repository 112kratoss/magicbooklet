import { readQueuedProviderSubmission } from '@/lib/generation-submission-queue-store';
import { createHash, randomUUID } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { withBackendJobLock } from '@/lib/backend-job-lock';

const HEADER_NAME = 'idempotency-key';
const MAX_KEY_LENGTH = 256;
const LOCK_TTL_SECONDS = 120;
const ACTIVE_START_STATUSES = new Set(['pending', 'waiting', 'processing']);

export type GenerationStartResult = {
  predictionId: string;
  remainingCredits: number;
  cost: number;
  generationId?: string | null;
  idempotentReplay?: boolean;
};

type ExistingGenerationRow = {
  id: string;
  prediction_id: string | null;
  status: string | null;
  cost: number | null;
};

type ProfileCreditsRow = {
  credits: number | null;
};

export class GenerationStartIdempotencyError extends Error {
  status: number;
  code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = 'GenerationStartIdempotencyError';
    this.status = status;
    this.code = code;
  }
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
    throw new GenerationStartIdempotencyError(
      `${source} idempotency key cannot be blank.`,
      400,
      'INVALID_IDEMPOTENCY_KEY',
    );
  }

  if (key.length > MAX_KEY_LENGTH) {
    throw new GenerationStartIdempotencyError(
      `${source} idempotency key must be ${MAX_KEY_LENGTH} characters or fewer.`,
      400,
      'INVALID_IDEMPOTENCY_KEY',
    );
  }

  return key;
}

export function getGenerationStartIdempotencyKey(
  request: Request,
  body: Record<string, unknown>,
): string {
  const headerValue = request.headers.get(HEADER_NAME);
  const bodyValue = readBodyKey(body);

  const headerKey = headerValue === null ? null : normalizeKey(headerValue, 'Header');
  const bodyKey = bodyValue === null ? null : normalizeKey(bodyValue, 'Request');

  if (headerKey && bodyKey && headerKey !== bodyKey) {
    throw new GenerationStartIdempotencyError(
      'Idempotency-Key header and request body idempotency key must match.',
      400,
      'IDEMPOTENCY_KEY_MISMATCH',
    );
  }

  const key = headerKey ?? bodyKey;
  if (!key) {
    throw new GenerationStartIdempotencyError(
      'Idempotency-Key is required for generation requests.',
      400,
      'IDEMPOTENCY_KEY_REQUIRED',
    );
  }
  return key;
}

export function getGenerationStartLockOwner(request: Request): string {
  return `${request.headers.get('x-vercel-id') ?? randomUUID()}:${Date.now()}`;
}

export function hashGenerationStartIdempotencyKey(userId: string, key: string): string {
  return createHash('sha256')
    .update(userId)
    .update('\0')
    .update(key)
    .digest('hex');
}

function canonicalizeRequestValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeRequestValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([, entryValue]) => entryValue !== undefined)
      .sort(([first], [second]) => first.localeCompare(second))
      .map(([key, entryValue]) => [key, canonicalizeRequestValue(entryValue)]),
  );
}

export function hashGenerationStartRequest(body: Record<string, unknown>): string {
  const requestBody = { ...body };
  delete requestBody.idempotencyKey;
  delete requestBody.requestId;
  return createHash('sha256')
    .update(JSON.stringify(canonicalizeRequestValue(requestBody)))
    .digest('hex');
}

async function claimGenerationStartRequest(
  client: SupabaseClient,
  userId: string,
  keyHash: string,
  requestHash: string,
): Promise<void> {
  const { data, error } = await client.rpc('claim_generation_start_request', {
    p_user_id: userId,
    p_key_hash: keyHash,
    p_request_hash: requestHash,
  });
  if (error) throw error;
  if (data === 'payload_mismatch') {
    throw new GenerationStartIdempotencyError(
      'This idempotency key was already used for a different generation request.',
      409,
      'IDEMPOTENCY_KEY_REUSED',
    );
  }
  if (data !== 'claimed') {
    throw new GenerationStartIdempotencyError(
      'Generation idempotency could not be established.',
      500,
      'IDEMPOTENCY_CLAIM_FAILED',
    );
  }
}

async function loadCurrentCredits(client: SupabaseClient, userId: string): Promise<number> {
  const { data, error } = await client
    .from('profiles')
    .select('credits')
    .eq('id', userId)
    .maybeSingle();

  if (error) throw error;
  const row = data as ProfileCreditsRow | null;
  return typeof row?.credits === 'number' ? row.credits : 0;
}

async function loadExistingGeneration(
  client: SupabaseClient,
  userId: string,
  keyHash: string,
): Promise<GenerationStartResult | null> {
  const { data, error } = await client
    .from('generations')
    .select('id,prediction_id,status,cost')
    .eq('user_id', userId)
    .eq('client_request_key_hash', keyHash)
    .maybeSingle();

  if (error) throw error;

  const row = data as ExistingGenerationRow | null;
  if (!row) return null;

  if (!row.prediction_id) {
    // A queued run has no provider task yet and is not "still starting": it
    // has answered, as queued. Its start is replayed under the run's handle,
    // the generation id, which is what that first answer gave.
    if (row.status === 'pending' && await readQueuedProviderSubmission(client, row.id)) {
      return {
        predictionId: row.id,
        generationId: row.id,
        cost: typeof row.cost === 'number' ? row.cost : 0,
        remainingCredits: await loadCurrentCredits(client, userId),
        idempotentReplay: true,
      };
    }
    if (ACTIVE_START_STATUSES.has(row.status ?? '')) {
      throw new GenerationStartIdempotencyError(
        'A generation with this idempotency key is already starting. Retry shortly.',
        409,
        'GENERATION_START_IN_PROGRESS',
      );
    }
    return null;
  }

  return {
    predictionId: row.prediction_id,
    generationId: row.id,
    cost: typeof row.cost === 'number' ? row.cost : 0,
    remainingCredits: await loadCurrentCredits(client, userId),
    idempotentReplay: true,
  };
}

export async function withGenerationStartIdempotency(params: {
  client: SupabaseClient;
  userId: string;
  idempotencyKey: string;
  requestHash: string;
  owner: string;
  /**
   * Counts this start against the account's limit, and throws where it is reached. A key that has
   * started something already is answered all the same: a client whose answer was lost asks again under
   * it, and one that is turned away then may take the run for never started, and pay for a second.
   */
  admit?: () => Promise<unknown>;
  start: (keyHash: string) => Promise<GenerationStartResult>;
}): Promise<GenerationStartResult> {
  const keyHash = hashGenerationStartIdempotencyKey(params.userId, params.idempotencyKey);
  try {
    await params.admit?.();
  } catch (refusal) {
    const started = await loadExistingGeneration(params.client, params.userId, keyHash);
    if (!started) throw refusal;
    await claimGenerationStartRequest(params.client, params.userId, keyHash, params.requestHash);
    return started;
  }
  await claimGenerationStartRequest(params.client, params.userId, keyHash, params.requestHash);
  const existing = await loadExistingGeneration(params.client, params.userId, keyHash);
  if (existing) return existing;

  const lock = await withBackendJobLock(params.client, {
    name: `generation-start:${params.userId}:${keyHash}`,
    ttlSeconds: LOCK_TTL_SECONDS,
    owner: params.owner,
  }, async () => {
    const existingInsideLock = await loadExistingGeneration(params.client, params.userId, keyHash);
    if (existingInsideLock) return existingInsideLock;

    return params.start(keyHash);
  });

  if (!lock.acquired) {
    throw new GenerationStartIdempotencyError(
      'A generation with this idempotency key is already starting. Retry shortly.',
      409,
      'GENERATION_START_IN_PROGRESS',
    );
  }

  return lock.value;
}
