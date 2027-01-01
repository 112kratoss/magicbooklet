import { describe, expect, it, vi } from 'vitest';

import mobileApiContract from '../../contracts/mobile-api-v1.json';
import { ApiError } from '../lib/api-client';
import { createPostCreateKey, createPostUnderKey, postCreateKeyAfterFailure } from '../lib/post-create-key';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const idempotency = mobileApiContract.endpoints.createPost.idempotency;

// Audit 2026-11-27, finding 4: one key per composed post, kept across a failed attempt, so the
// server answers a retry with the post the first attempt made instead of making a second.
describe('the key a composed post is created under', () => {
  it('is a version 4 UUID, which the server takes as the new post\'s id', () => {
    expect(createPostCreateKey()).toMatch(UUID);
    expect(createPostCreateKey(() => 'not-a-uuid')).toMatch(UUID);
    expect(createPostCreateKey()).not.toBe(createPostCreateKey());
  });

  it('survives a failure the server may have acted on, "in progress" and a rate limit', () => {
    const key = createPostCreateKey();
    const lost = new ApiError('Network request failed', 0, { sent: true });
    const failed = new ApiError('Failed to create post.', 500, { error: 'Failed to create post.' });
    const saving = new ApiError(
      idempotency.errors.inProgress.response.error,
      idempotency.errors.inProgress.status,
      idempotency.errors.inProgress.response,
      undefined,
      idempotency.errors.inProgress.response.code,
    );

    const limited = new ApiError('Too many requests', 429, { code: 'RATE_LIMITED' }, undefined, 'RATE_LIMITED');
    for (const error of [lost, failed, saving, limited, new Error('offline')]) {
      expect(postCreateKeyAfterFailure(key, error)).toBe(key);
    }
  });

  it('is replaced on any other refusal: the request was read and made nothing', () => {
    const key = createPostCreateKey();
    for (const error of [
      new ApiError('Choose a tool from the list or create one.', 400, { field: 'sourceTools' }),
      new ApiError('Forbidden', 403, {}),
      new ApiError('Too large', 413, {}),
    ]) {
      const next = postCreateKeyAfterFailure(key, error);
      expect(next).toMatch(UUID);
      expect(next).not.toBe(key);
    }
  });

  it('is replaced when the server says it cannot be used again', () => {
    const key = createPostCreateKey();
    const conflict = new ApiError(
      idempotency.errors.conflict.response.error,
      idempotency.errors.conflict.status,
      idempotency.errors.conflict.response,
      undefined,
      idempotency.errors.conflict.response.code,
    );

    const next = postCreateKeyAfterFailure(key, conflict);
    expect(next).toMatch(UUID);
    expect(next).not.toBe(key);
  });
});

// The one sender the composers of a post of several and of a project share (owner, 2026-12-23).
describe('a post created under its composer’s key', () => {
  const body = new FormData();
  const made = { success: true, postId: 'post-1', visibility: 'public' } as const;

  it('keeps the key through a lost answer and starts the next post on another', async () => {
    const createPost = vi.fn().mockRejectedValueOnce(new ApiError('Network request failed', 0)).mockResolvedValue(made);
    const key = { current: null as string | null };
    await expect(createPostUnderKey({ createPost }, body, key)).rejects.toThrow('Network request failed');
    await expect(createPostUnderKey({ createPost }, body, key)).resolves.toBe(made);
    const [first, second] = createPost.mock.calls.map((call) => call[1]);
    expect(first).toMatch(UUID);
    expect(second).toBe(first);
    expect(key.current).toBeNull();
  });

  it('takes another after a refusal, which made nothing', async () => {
    const createPost = vi.fn().mockRejectedValue(new ApiError('Too long.', 400, {}));
    const key = { current: null as string | null };
    await expect(createPostUnderKey({ createPost }, body, key)).rejects.toThrow('Too long.');
    expect(key.current).toMatch(UUID);
    expect(key.current).not.toBe(createPost.mock.calls[0]![1]);
  });

  it('answers a publish the server kept as a private draft as the post it is', async () => {
    const draft = new ApiError('Saved as a draft.', 409, { postId: 'post-1' }, undefined, 'POST_SAVED_AS_DRAFT');
    const key = { current: null as string | null };
    await expect(createPostUnderKey({ createPost: vi.fn().mockRejectedValue(draft) }, body, key))
      .resolves.toMatchObject({ postId: 'post-1', visibility: 'private', savedAsDraft: true, message: 'Saved as a draft.' });
    expect(key.current).toBeNull();
  });
});
