import { describe, expect, it, vi } from 'vitest';

import {
  getGenerationStartIdempotencyKey,
  hashGenerationStartIdempotencyKey,
  hashGenerationStartRequest,
  withGenerationStartIdempotency,
} from '@/lib/generation-start-idempotency';

type GenerationRow = {
  id: string;
  user_id: string;
  prediction_id: string | null;
  status?: string | null;
  cost: number | null;
  client_request_key_hash: string | null;
};

type ProfileRow = {
  id: string;
  credits: number;
};

function createClient(options: {
  generations?: GenerationRow[];
  profiles?: ProfileRow[];
  /** Generation ids waiting in the queue to be sent. */
  queued?: string[];
  lockAcquired?: boolean;
  claimResult?: 'claimed' | 'payload_mismatch';
}) {
  const generations = options.generations ?? [];
  const profiles = options.profiles ?? [{ id: 'user-1', credits: 42 }];
  const lockAcquired = options.lockAcquired ?? true;
  const rpc = vi.fn(async (fn: string) => {
    if (fn === 'claim_generation_start_request') {
      return { data: options.claimResult ?? 'claimed', error: null };
    }
    if (fn === 'try_acquire_backend_job_lock') {
      return { data: lockAcquired, error: null };
    }
    if (fn === 'release_backend_job_lock') {
      return { data: true, error: null };
    }
    return { data: null, error: null };
  });

  const client = {
    rpc,
    from: vi.fn((table: string) => {
      if (table === 'generations') return createChain(generations);
      if (table === 'profiles') return createChain(profiles);
      if (table === 'generation_queued_submissions') {
        return createChain((options.queued ?? []).map((id) => ({
          generation_id: id, user_id: 'user-1', model: 'nano-banana-2', queued_at: '2026-11-15T10:00:00.000Z',
        })));
      }
      throw new Error(`Unexpected table: ${table}`);
    }),
  };

  return { client, rpc };
}

function createChain<T>(rows: T[]) {
  const filters: Array<{ column: string; value: unknown }> = [];
  const chain = {
    select: vi.fn(() => chain),
    eq: vi.fn((column: string, value: unknown) => {
      filters.push({ column, value });
      return chain;
    }),
    maybeSingle: vi.fn(async () => ({
      data: rows.find((row) => filters.every((filter) =>
        (row as Record<string, unknown>)[filter.column] === filter.value
      )) ?? null,
      error: null,
    })),
  };
  return chain;
}

describe('generation start idempotency', () => {
  it('normalizes matching header and body keys', () => {
    const request = new Request('http://localhost/api/generate-image', {
      headers: { 'Idempotency-Key': '  start-1  ' },
    });

    expect(getGenerationStartIdempotencyKey(request, { idempotencyKey: 'start-1' })).toBe('start-1');
  });

  it('requires an explicit idempotency key instead of accepting a trace id', () => {
    const request = new Request('http://localhost/api/generate-image', {
      headers: { 'x-request-id': ' mobile:retry-safe-1 ' },
    });

    expect(() => getGenerationStartIdempotencyKey(request, {})).toThrow(expect.objectContaining({
      status: 400,
      code: 'IDEMPOTENCY_KEY_REQUIRED',
    }));
  });

  it('prefers explicit idempotency keys over x-request-id fallback keys', () => {
    const request = new Request('http://localhost/api/generate-image', {
      headers: {
        'Idempotency-Key': 'start-explicit-1',
        'x-request-id': 'mobile:trace-only-1',
      },
    });

    expect(getGenerationStartIdempotencyKey(request, {})).toBe('start-explicit-1');
  });

  it('does not treat even a valid-looking x-request-id as a generation key', () => {
    const request = new Request('http://localhost/api/generate-image', {
      headers: { 'x-request-id': 'trace-only-1' },
    });

    expect(() => getGenerationStartIdempotencyKey(request, {})).toThrow(expect.objectContaining({
      code: 'IDEMPOTENCY_KEY_REQUIRED',
    }));
  });

  it('hashes semantically identical request bodies consistently', () => {
    expect(hashGenerationStartRequest({
      prompt: 'hello',
      options: { seed: 7, aspectRatio: '16:9' },
      idempotencyKey: 'one',
    })).toBe(hashGenerationStartRequest({
      requestId: 'two',
      options: { aspectRatio: '16:9', seed: 7 },
      prompt: 'hello',
    }));
  });

  it('binds the price a caller was shown to its attempt', () => {
    // A retry of one attempt sends the same body, its price too, and replays; the same key
    // sent with another price is another request, refused as a reused key.
    const run = { kind: 'video', modelId: 'seedance-2', catalogRevision: 'rev-1', expectedCostCredits: 80 };

    expect(hashGenerationStartRequest({ ...run, expectedCostCredits: 90 })).not.toBe(hashGenerationStartRequest(run));
  });

  it('replays an existing generation without running the start function', async () => {
    const keyHash = hashGenerationStartIdempotencyKey('user-1', 'start-1');
    const { client, rpc } = createClient({
      generations: [{
        id: 'gen-1',
        user_id: 'user-1',
        prediction_id: 'task-1',
        cost: 8,
        client_request_key_hash: keyHash,
      }],
      profiles: [{ id: 'user-1', credits: 34 }],
    });
    const start = vi.fn();

    const result = await withGenerationStartIdempotency({
      client: client as never,
      userId: 'user-1',
      idempotencyKey: 'start-1',
      requestHash: hashGenerationStartRequest({ prompt: 'first' }),
      owner: 'request-1',
      start,
    });

    expect(result).toMatchObject({
      idempotentReplay: true,
      predictionId: 'task-1',
      generationId: 'gen-1',
      remainingCredits: 34,
      cost: 8,
    });
    expect(start).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalledWith('try_acquire_backend_job_lock', expect.anything());
  });

  describe('past the account’s limit', () => {
    const limited = new Error('Too many requests');
    const ask = (client: unknown, over: Record<string, unknown> = {}) => withGenerationStartIdempotency({
      client: client as never, userId: 'user-1', idempotencyKey: 'start-1', requestHash: hashGenerationStartRequest({ prompt: 'first' }), owner: 'request-1',
      admit: vi.fn(async () => { throw limited; }), start: vi.fn(), ...over,
    });
    const row = (over: Partial<GenerationRow> = {}): GenerationRow => ({
      id: 'gen-1', user_id: 'user-1', prediction_id: 'task-1', status: 'processing', cost: 8, client_request_key_hash: hashGenerationStartIdempotencyKey('user-1', 'start-1'), ...over,
    });

    it('answers a key with what it has started: turned away, its client would take the run for never started', async () => {
      const start = vi.fn();
      await expect(ask(createClient({ generations: [row()] }).client, { start })).resolves.toMatchObject({ generationId: 'gen-1', idempotentReplay: true });
      expect(start).not.toHaveBeenCalled();
      // One that is still on its way to the provider is said to be, which keeps the key as well.
      await expect(ask(createClient({ generations: [row({ prediction_id: null, status: 'pending' })] }).client)).rejects.toMatchObject({ code: 'GENERATION_START_IN_PROGRESS' });
    });

    it('turns away everything else, and leaves no claim behind for it', async () => {
      const { client, rpc } = createClient({ generations: [row({ user_id: 'user-2' })] });
      await expect(ask(client)).rejects.toBe(limited);
      expect(rpc).not.toHaveBeenCalled();
      // The same key with another request is still refused as that.
      await expect(ask(createClient({ generations: [row()], claimResult: 'payload_mismatch' }).client)).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
    });

    it('is counted before a start is looked at, and once', async () => {
      const order: string[] = [];
      const { client, rpc } = createClient({});
      rpc.mockImplementation(async (fn: string) => {
        order.push(fn);
        return { data: fn === 'claim_generation_start_request' ? 'claimed' : true, error: null };
      });
      await ask(client, { admit: async () => void order.push('counted'), start: async () => { order.push('started'); return { predictionId: 't', remainingCredits: 1, cost: 1 }; } });
      expect(order).toEqual(['counted', 'claim_generation_start_request', 'try_acquire_backend_job_lock', 'started', 'release_backend_job_lock']);
    });
  });

  it('returns a conflict when the same key is already starting', async () => {
    const { client } = createClient({ lockAcquired: false });

    await expect(withGenerationStartIdempotency({
      client: client as never,
      userId: 'user-1',
      idempotencyKey: 'start-1',
      requestHash: hashGenerationStartRequest({ prompt: 'first' }),
      owner: 'request-1',
      start: vi.fn(),
    })).rejects.toMatchObject({
      status: 409,
      code: 'GENERATION_START_IN_PROGRESS',
    });
  });

  it('replays a queued run under its handle, in place of a conflict', async () => {
    // A queued run has answered: it is not "still starting". The app's "Check
    // again" after a lost answer has to get that answer back, with the id the
    // run is followed by, which for a queued run is the generation's own.
    const keyHash = hashGenerationStartIdempotencyKey('user-1', 'start-queued');
    const { client } = createClient({
      generations: [{
        id: 'gen-queued-1',
        user_id: 'user-1',
        prediction_id: null,
        status: 'pending',
        cost: 8,
        client_request_key_hash: keyHash,
      }],
      queued: ['gen-queued-1'],
    });
    const start = vi.fn();

    await expect(withGenerationStartIdempotency({
      client: client as never,
      userId: 'user-1',
      idempotencyKey: 'start-queued',
      requestHash: hashGenerationStartRequest({ prompt: 'queued' }),
      owner: 'request-1',
      start,
    })).resolves.toEqual({
      predictionId: 'gen-queued-1',
      generationId: 'gen-queued-1',
      cost: 8,
      remainingCredits: 42,
      idempotentReplay: true,
    });
    expect(start).not.toHaveBeenCalled();
  });

  it('returns a conflict when a local generation row is already starting without a provider id', async () => {
    const keyHash = hashGenerationStartIdempotencyKey('user-1', 'start-pending');
    const { client, rpc } = createClient({
      generations: [{
        id: 'gen-pending-1',
        user_id: 'user-1',
        prediction_id: null,
        status: 'pending',
        cost: 8,
        client_request_key_hash: keyHash,
      }],
    });
    const start = vi.fn(async () => ({
      predictionId: 'task-duplicate',
      generationId: 'gen-duplicate',
      remainingCredits: 34,
      cost: 8,
    }));

    await expect(withGenerationStartIdempotency({
      client: client as never,
      userId: 'user-1',
      idempotencyKey: 'start-pending',
      requestHash: hashGenerationStartRequest({ prompt: 'pending' }),
      owner: 'request-1',
      start,
    })).rejects.toMatchObject({
      status: 409,
      code: 'GENERATION_START_IN_PROGRESS',
    });

    expect(start).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalledWith('try_acquire_backend_job_lock', expect.anything());
  });

  it('passes a stable hash into the start function when no previous generation exists', async () => {
    const { client } = createClient({});
    const start = vi.fn(async (keyHash: string | null) => ({
      predictionId: 'task-2',
      generationId: 'gen-2',
      remainingCredits: 26,
      cost: 8,
      keyHash,
    }));

    const result = await withGenerationStartIdempotency({
      client: client as never,
      userId: 'user-1',
      idempotencyKey: 'start-2',
      requestHash: hashGenerationStartRequest({ prompt: 'second' }),
      owner: 'request-2',
      start,
    });

    expect(result).toMatchObject({
      predictionId: 'task-2',
      generationId: 'gen-2',
      remainingCredits: 26,
      cost: 8,
    });
    expect(start).toHaveBeenCalledWith(hashGenerationStartIdempotencyKey('user-1', 'start-2'));
  });

  it('rejects reusing an idempotency key for a different request payload', async () => {
    const { client, rpc } = createClient({ claimResult: 'payload_mismatch' });
    const start = vi.fn();

    await expect(withGenerationStartIdempotency({
      client: client as never,
      userId: 'user-1',
      idempotencyKey: 'start-reused',
      requestHash: hashGenerationStartRequest({ prompt: 'different' }),
      owner: 'request-3',
      start,
    })).rejects.toMatchObject({
      status: 409,
      code: 'IDEMPOTENCY_KEY_REUSED',
    });

    expect(start).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalledWith('try_acquire_backend_job_lock', expect.anything());
  });
});
