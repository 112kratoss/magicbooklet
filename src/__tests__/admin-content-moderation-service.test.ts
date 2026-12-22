import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import { setContactMessageHandled } from '@/lib/admin-contact-triage-service';
import { applyAdminGenerationModeration } from '@/lib/admin-generation-moderation-service';

const GENERATION_ID = '66666666-0000-4000-8000-000000000001';
const MESSAGE_ID = '55555555-0000-4000-8000-000000000001';
const REVIEWER_ID = 'aaaaaaaa-0000-4000-8000-000000000001';

function rpcClient(response: Record<string, unknown>, calls: unknown[][] = []) {
  return {
    rpc: (fn: string, args: unknown) => {
      calls.push([fn, args]);
      return Promise.resolve({ data: response, error: null });
    },
  } as unknown as SupabaseClient;
}

describe('applyAdminGenerationModeration', () => {
  const swept = (hiddenPostIds: string[], creationRemoved = true) => vi.fn(async () => ({ creationRemoved, hiddenPostIds }));
  const back = (restoredPostIds: string[] = []) => vi.fn(async () => ({ restoredPostIds, stillHiddenPostIds: [] as string[] }));

  // The second review of PR 1156, finding 1, and the third, findings 1, 2 and 4: a removal marks
  // the creation, and the posts that hold it went on showing it.
  describe('the posts that hold a removed creation', () => {
    const options = { generationId: GENERATION_ID, reviewerId: REVIEWER_ID, action: 'remove' as const, reason: ' Depicts a real person. ' };

    it('are hidden with it, and named in the answer', async () => {
      const hidePosts = swept(['post-a', 'post-b']);
      const client = rpcClient({ status: 'applied', action: 'remove', action_id: 'a1' });

      const result = await applyAdminGenerationModeration(client, options, hidePosts);

      expect(hidePosts).toHaveBeenCalledWith(client, { generationId: GENERATION_ID, reviewerId: REVIEWER_ID, reason: 'Depicts a real person.' });
      expect(result).toMatchObject({ status: 'applied', hiddenPostIds: ['post-a', 'post-b'] });
    });

    it('are hidden by a repeat of the removal too, which finishes one that failed half-way', async () => {
      for (const answer of [{ status: 'already_applied', action: 'remove' }, { status: 'invalid', error: 'generation is already removed by moderation' }]) {
        const hidePosts = swept(['post-a']);
        const result = await applyAdminGenerationModeration(rpcClient(answer), options, hidePosts);
        expect(hidePosts, answer.status).toHaveBeenCalledTimes(1);
        expect(result.hiddenPostIds).toEqual(['post-a']);
      }
    });

    // The route answers `invalid` with a 400 and the error alone: the posts that repeat hid were
    // dropped from the answer, and a creation removed before posts were hidden with it could not
    // be gone over at all.
    it('answer a repeat with a new key as done, with what it hid, not as a rejected request', async () => {
      const result = await applyAdminGenerationModeration(
        rpcClient({ status: 'invalid', error: 'generation is already removed by moderation' }),
        options,
        swept(['post-a']),
      );
      expect(result).toEqual({ status: 'already_applied', actionId: null, action: 'remove', error: null, hiddenPostIds: ['post-a'] });
    });

    it('keep any other rejection a rejection', async () => {
      const notRemoved = await applyAdminGenerationModeration(
        rpcClient({ status: 'invalid', error: 'generation is already removed by moderation' }),
        options,
        swept([], false),
      );
      expect(notRemoved).toMatchObject({ status: 'invalid', error: 'generation is already removed by moderation' });
      const otherReason = await applyAdminGenerationModeration(rpcClient({ status: 'invalid', error: 'reviewer not found' }), options, swept([]));
      expect(otherReason).toMatchObject({ status: 'invalid', error: 'reviewer not found' });
    });

    it('are not hidden by a restore, nor where there is no such creation', async () => {
      const hidePosts = swept(['post-a']);
      await applyAdminGenerationModeration(rpcClient({ status: 'applied', action: 'restore' }), { ...options, action: 'restore' }, hidePosts, back());
      await applyAdminGenerationModeration(rpcClient({ status: 'not_found' }), options, hidePosts);
      expect(hidePosts).not.toHaveBeenCalled();
    });

    it('fail the request when they cannot be hidden, so the operator sends it again', async () => {
      const hidePosts = vi.fn(async () => { throw new Error('1 of 3 posts that hold the removed creation could not be hidden'); });
      await expect(applyAdminGenerationModeration(rpcClient({ status: 'applied', action: 'remove' }), options, hidePosts))
        .rejects.toThrow('1 of 3 posts');
    });
  });

  // What the removal's fix turned up on a real database: the database refuses to make a creation
  // public again while its own post is hidden, and a post is not restored while it holds a removed
  // creation. A removed creation with a post of its own could not have been restored at all.
  describe('the posts hidden for a creation, when the creation is restored', () => {
    const options = { generationId: GENERATION_ID, reviewerId: REVIEWER_ID, action: 'restore' as const, reason: ' Removed by mistake. ' };
    const forPosts = { generationId: GENERATION_ID, reviewerId: REVIEWER_ID, reason: 'Removed by mistake.' };

    it('come back with it: its own post before the creation, the rest once the restore stands', async () => {
      const order: string[] = [];
      const restorePosts = vi.fn(async (_client: SupabaseClient, asked: { ownPostOnly?: boolean }) => {
        order.push(asked.ownPostOnly ? 'own post' : 'the rest');
        return asked.ownPostOnly
          ? { restoredPostIds: ['own-post'], stillHiddenPostIds: [] }
          : { restoredPostIds: ['group-post'], stillHiddenPostIds: ['other-group-post'] };
      });
      const client = {
        rpc: () => { order.push('creation'); return Promise.resolve({ data: { status: 'applied', action: 'restore', action_id: 'a2' }, error: null }); },
      } as unknown as SupabaseClient;

      const result = await applyAdminGenerationModeration(client, options, swept([]), restorePosts);

      expect(order).toEqual(['own post', 'creation', 'the rest']);
      expect(restorePosts).toHaveBeenNthCalledWith(1, client, { ...forPosts, ownPostOnly: true });
      expect(restorePosts).toHaveBeenNthCalledWith(2, client, forPosts);
      expect(result).toMatchObject({
        status: 'applied', action: 'restore', restoredPostIds: ['own-post', 'group-post'], postsStillHiddenIds: ['other-group-post'],
      });
    });

    it('hide its own post again when the creation’s restore fails or is refused, and bring back no other', async () => {
      const ownBack = () => vi.fn(async (_client: SupabaseClient, asked: { ownPostOnly?: boolean }) => (
        asked.ownPostOnly ? { restoredPostIds: ['own-post'], stillHiddenPostIds: [] } : { restoredPostIds: ['group-post'], stillHiddenPostIds: [] }
      ));
      const failing = { rpc: () => Promise.resolve({ data: null, error: { code: '42501', message: 'Cannot publish a generation linked to hidden content' } }) } as unknown as SupabaseClient;
      const hideAfterFailure = swept(['own-post']);
      const restoreAfterFailure = ownBack();
      await expect(applyAdminGenerationModeration(failing, options, hideAfterFailure, restoreAfterFailure)).rejects.toMatchObject({ code: '42501' });
      expect(hideAfterFailure).toHaveBeenCalledWith(failing, forPosts);
      expect(restoreAfterFailure).toHaveBeenCalledTimes(1);

      const hideAfterRefusal = swept(['own-post']);
      const restoreAfterRefusal = ownBack();
      const refused = await applyAdminGenerationModeration(rpcClient({ status: 'invalid', error: 'reviewer not found' }), options, hideAfterRefusal, restoreAfterRefusal);
      expect(refused).toEqual({ status: 'invalid', actionId: null, action: null, error: 'reviewer not found' });
      expect(hideAfterRefusal).toHaveBeenCalledTimes(1);
      expect(restoreAfterRefusal).toHaveBeenCalledTimes(1);
    });

    it('hide nothing again where no post of its own came back first', async () => {
      const hidePosts = swept([]);
      const failing = { rpc: () => Promise.resolve({ data: null, error: { code: 'XX000', message: 'boom' } }) } as unknown as SupabaseClient;
      await expect(applyAdminGenerationModeration(failing, options, hidePosts, back())).rejects.toMatchObject({ code: 'XX000' });
      expect(hidePosts).not.toHaveBeenCalled();
    });

    it('let the restore stand when the rest cannot be gone over, and are not asked for by a removal', async () => {
      const restorePosts = vi.fn(async (_client: SupabaseClient, asked: { ownPostOnly?: boolean }) => {
        if (!asked.ownPostOnly) throw new Error('read failed');
        return { restoredPostIds: [], stillHiddenPostIds: [] };
      });
      const restored = await applyAdminGenerationModeration(rpcClient({ status: 'applied', action: 'restore' }), options, swept([]), restorePosts);
      expect(restored).toEqual({ status: 'applied', actionId: null, action: 'restore', error: null });
      const untouched = back();
      await applyAdminGenerationModeration(rpcClient({ status: 'applied', action: 'remove' }), { ...options, action: 'remove' }, swept([]), untouched);
      expect(untouched).not.toHaveBeenCalled();
    });
  });

  it('forwards a removal with its rationale', async () => {
    const calls: unknown[][] = [];
    const client = rpcClient({ status: 'applied', action: 'remove', action_id: 'a1' }, calls);

    const result = await applyAdminGenerationModeration(client, {
      generationId: GENERATION_ID,
      reviewerId: REVIEWER_ID,
      action: 'remove',
      reason: '  Depicts a real person without consent.  ',
      idempotencyKey: 'k1',
    }, async () => ({ creationRemoved: true, hiddenPostIds: [] }));

    expect(calls[0][0]).toBe('apply_admin_generation_moderation');
    expect(calls[0][1]).toMatchObject({
      p_generation_id: GENERATION_ID,
      p_action: 'remove',
      p_reason: 'Depicts a real person without consent.',
      p_idempotency_key: 'k1',
    });
    expect(result.status).toBe('applied');
  });

  it('requires a rationale before any database call', async () => {
    const rpc = vi.fn();
    const result = await applyAdminGenerationModeration({ rpc } as unknown as SupabaseClient, {
      generationId: GENERATION_ID, reviewerId: REVIEWER_ID, action: 'remove', reason: 'no',
    });

    expect(result.status).toBe('invalid');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('rejects a non-UUID generation id', async () => {
    const rpc = vi.fn();
    const result = await applyAdminGenerationModeration({ rpc } as unknown as SupabaseClient, {
      generationId: 'nope', reviewerId: REVIEWER_ID, action: 'remove', reason: 'Spam.',
    });

    expect(result.status).toBe('invalid');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('mints an idempotency key when none is supplied', async () => {
    const calls: unknown[][] = [];
    const client = rpcClient({ status: 'applied', action: 'remove' }, calls);

    await applyAdminGenerationModeration(client, {
      generationId: GENERATION_ID, reviewerId: REVIEWER_ID, action: 'remove', reason: 'Spam.',
    }, async () => ({ creationRemoved: true, hiddenPostIds: [] }));

    expect(String((calls[0][1] as Record<string, unknown>).p_idempotency_key)).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('setContactMessageHandled', () => {
  it('sends the note when marking handled', async () => {
    const calls: unknown[][] = [];
    const client = rpcClient({ status: 'applied', handled: true }, calls);

    await setContactMessageHandled(client, {
      messageId: MESSAGE_ID, reviewerId: REVIEWER_ID, handled: true, note: '  Refunded.  ',
    });

    expect(calls[0][1]).toMatchObject({ p_handled: true, p_note: 'Refunded.' });
  });

  /**
   * The column's CHECK requires 1..1000 characters, so an empty string would
   * fail the constraint rather than reading as "no note".
   */
  it('sends null rather than an empty note', async () => {
    const calls: unknown[][] = [];
    const client = rpcClient({ status: 'applied', handled: true }, calls);

    await setContactMessageHandled(client, {
      messageId: MESSAGE_ID, reviewerId: REVIEWER_ID, handled: true, note: '   ',
    });

    expect((calls[0][1] as Record<string, unknown>).p_note).toBeNull();
  });

  it('drops any note when reopening, since the state is being cleared', async () => {
    const calls: unknown[][] = [];
    const client = rpcClient({ status: 'applied', handled: false }, calls);

    await setContactMessageHandled(client, {
      messageId: MESSAGE_ID, reviewerId: REVIEWER_ID, handled: false, note: 'ignored',
    });

    expect(calls[0][1]).toMatchObject({ p_handled: false, p_note: null });
  });

  it('rejects an over-long note before hitting the constraint', async () => {
    const rpc = vi.fn();
    const result = await setContactMessageHandled({ rpc } as unknown as SupabaseClient, {
      messageId: MESSAGE_ID, reviewerId: REVIEWER_ID, handled: true, note: 'x'.repeat(1001),
    });

    expect(result.status).toBe('invalid');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('surfaces a missing message as not_found', async () => {
    const client = rpcClient({ status: 'not_found' });

    const result = await setContactMessageHandled(client, {
      messageId: MESSAGE_ID, reviewerId: REVIEWER_ID, handled: true,
    });

    expect(result.status).toBe('not_found');
  });
});
