import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import { setContactMessageHandled } from '@/lib/admin-contact-triage-service';
import {
  applyAdminGenerationModeration,
  CREATION_NOT_RESTORED_OWN_POST_DOWN,
  CREATION_NOT_RESTORED_OWN_POST_NOT_BACK,
  hidePostsOfRemovedCreation,
} from '@/lib/admin-generation-moderation-service';
import { RemovedCreationPostsStillUpError } from '@/lib/moderation-ops';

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
  /** The restore's two passes over the posts: its own post first, the rest once the restore stands. */
  const back = ({ own = [] as string[], ownNotBack = [] as string[], rest = [] as string[], stillHidden = [] as string[], removedAfter = false } = {}) => vi.fn(
    async (_client: SupabaseClient, asked: { ownPostOnly?: boolean }) => (asked.ownPostOnly
      ? { restoredPostIds: own, stillHiddenPostIds: ownNotBack, notBroughtBackPostIds: ownNotBack, creationRemoved: true }
      : {
        restoredPostIds: removedAfter ? [] : rest,
        stillHiddenPostIds: removedAfter ? [] : stillHidden,
        notBroughtBackPostIds: [] as string[],
        creationRemoved: removedAfter,
      }),
  );

  // The second review of PR 1156, finding 1, and the third, findings 1, 2 and 4: a removal marks
  // the creation, and the posts that hold it went on showing it.
  describe('the posts that hold a removed creation', () => {
    const options = { generationId: GENERATION_ID, reviewerId: REVIEWER_ID, action: 'remove' as const, reason: ' Depicts a real person. ' };
    const forPosts = { generationId: GENERATION_ID, reviewerId: REVIEWER_ID, reason: 'Depicts a real person.' };

    it('are hidden with it, and named in the answer', async () => {
      const hidePosts = swept(['post-a', 'post-b']);
      const client = rpcClient({ status: 'applied', action: 'remove', action_id: 'a1' });

      const result = await applyAdminGenerationModeration(client, options, hidePosts);

      expect(hidePosts).toHaveBeenCalledWith(client, forPosts);
      expect(result).toMatchObject({ status: 'applied', hiddenPostIds: ['post-a', 'post-b'] });
    });

    it('are hidden by the same removal sent again, which finishes one that failed half-way', async () => {
      const hidePosts = swept(['post-a']);
      const result = await applyAdminGenerationModeration(rpcClient({ status: 'already_applied', action: 'remove' }), options, hidePosts);
      expect(hidePosts).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({ status: 'already_applied', hiddenPostIds: ['post-a'] });
    });

    // Fifth review, finding 2. A removal sent with a new key for a creation already removed went
    // over its posts, then answered 400 with nothing said of what it hid and no cached page
    // expired. A refused removal now hides nothing, and says where the action for that is.
    it('are not gone over by a removal the database refused: "Hide its posts" is the action for that', async () => {
      const hidePosts = swept(['post-a']);
      const alreadyRemoved = await applyAdminGenerationModeration(rpcClient({ status: 'invalid', error: 'generation is already removed by moderation' }), options, hidePosts);
      expect(alreadyRemoved).toEqual({
        status: 'invalid', actionId: null, action: null,
        error: 'This creation is already removed by moderation. Reload the page: its row offers Hide its posts.',
      });
      const otherRefusal = await applyAdminGenerationModeration(rpcClient({ status: 'invalid', error: 'reviewer not found' }), options, hidePosts);
      expect(otherRefusal).toMatchObject({ status: 'invalid', error: 'reviewer not found' });
      expect((await applyAdminGenerationModeration(rpcClient({ status: 'not_found' }), options, hidePosts)).status).toBe('not_found');
      expect(hidePosts).not.toHaveBeenCalled();
    });

    // Fifth review, finding 3. The database answers a spent key with what it first did. A removal
    // replayed after the creation was restored was answered "Creation removed" for a picture that
    // was public.
    it('are not said to be hidden for a removal replayed after the creation was restored', async () => {
      const result = await applyAdminGenerationModeration(rpcClient({ status: 'already_applied', action: 'remove', action_id: 'a1' }), options, swept([], false));
      expect(result).toEqual({
        status: 'invalid', actionId: null, action: null,
        error: 'This creation was restored again after that removal was recorded. Send a new removal.',
      });
    });

    it('fail the request when they cannot all be hidden, so the operator sends it again', async () => {
      const hidePosts = vi.fn(async () => { throw new RemovedCreationPostsStillUpError(1, ' rpc failed'); });
      await expect(applyAdminGenerationModeration(rpcClient({ status: 'applied', action: 'remove' }), options, hidePosts))
        .rejects.toMatchObject({ name: 'RemovedCreationPostsStillUpError', stillUp: 1 });
    });

    // Fourth review, minor note 11: a read that failed after the removal stood fell to the
    // console's catch-all, which blames the migrations and says nothing of what to press.
    it('fail it the same way when they could not even be read, since the removal stands', async () => {
      const hidePosts = vi.fn(async () => { throw new Error('Failed to read the posts that hold a creation: timeout'); });
      for (const status of ['applied', 'already_applied']) {
        await expect(applyAdminGenerationModeration(rpcClient({ status, action: 'remove' }), options, hidePosts))
          .rejects.toMatchObject({ name: 'RemovedCreationPostsStillUpError', stillUp: null });
      }
    });

    // Fourth review, minor note 6: "Hide its posts" was sent as a removal, which removed afresh a
    // creation that had been restored since the console's row was drawn.
    it('are gone over again for a creation already removed, with no removal recorded', async () => {
      const rpc = vi.fn();
      const hidePosts = swept(['post-a']);
      const result = await hidePostsOfRemovedCreation({ rpc } as unknown as SupabaseClient, { ...forPosts, reason: ' Depicts a real person. ' }, hidePosts);
      expect(result).toEqual({ status: 'applied', actionId: null, action: null, error: null, hiddenPostIds: ['post-a'] });
      expect(hidePosts).toHaveBeenCalledWith({ rpc }, forPosts);
      expect(rpc).not.toHaveBeenCalled();
    });

    it('are left alone by that when the creation is not removed, or the request is not well formed', async () => {
      const notRemoved = await hidePostsOfRemovedCreation({} as SupabaseClient, forPosts, swept([], false));
      expect(notRemoved).toMatchObject({ status: 'invalid', error: expect.stringMatching(/not removed/) });
      const hidePosts = swept(['post-a']);
      expect((await hidePostsOfRemovedCreation({} as SupabaseClient, { ...forPosts, reason: 'no' }, hidePosts)).status).toBe('invalid');
      expect((await hidePostsOfRemovedCreation({} as SupabaseClient, { ...forPosts, generationId: 'nope' }, hidePosts)).status).toBe('invalid');
      expect(hidePosts).not.toHaveBeenCalled();
    });

    it('answer that pass like a removal’s when it fails: a read that failed is not blamed on the migrations', async () => {
      const failing = vi.fn(async () => { throw new Error('Failed to read the posts that hold a creation: timeout'); });
      await expect(hidePostsOfRemovedCreation({} as SupabaseClient, forPosts, failing))
        .rejects.toMatchObject({ name: 'RemovedCreationPostsStillUpError', stillUp: null });
    });
  });

  // What the removal's fix turned up on a real database: the database refuses to make a creation
  // public again while its own post is hidden, and a post is not restored while it holds a removed
  // creation. A removed creation with a post of its own could not have been restored at all.
  describe('the posts hidden for a creation, when the creation is restored', () => {
    const options = { generationId: GENERATION_ID, reviewerId: REVIEWER_ID, action: 'restore' as const, reason: ' Removed by mistake. ' };
    const forPosts = { generationId: GENERATION_ID, reviewerId: REVIEWER_ID, reason: 'Removed by mistake.' };
    const hiddenAgain = { ...forPosts, reason: 'Its restore did not go through.' };

    it('come back with it: its own post before the creation, the rest once the restore stands', async () => {
      const order: string[] = [];
      const restorePosts = vi.fn(async (_client: SupabaseClient, asked: { ownPostOnly?: boolean }) => {
        order.push(asked.ownPostOnly ? 'own post' : 'the rest');
        return asked.ownPostOnly
          ? { restoredPostIds: ['own-post'], stillHiddenPostIds: [], notBroughtBackPostIds: [], creationRemoved: true }
          : { restoredPostIds: ['group-post'], stillHiddenPostIds: ['other-group-post'], notBroughtBackPostIds: [], creationRemoved: false };
      });
      const client = {
        rpc: () => { order.push('creation'); return Promise.resolve({ data: { status: 'applied', action: 'restore', action_id: 'a2' }, error: null }); },
      } as unknown as SupabaseClient;
      const hidePosts = swept([]);

      const result = await applyAdminGenerationModeration(client, options, hidePosts, restorePosts);

      expect(order).toEqual(['own post', 'creation', 'the rest']);
      expect(restorePosts).toHaveBeenNthCalledWith(1, client, { ...forPosts, ownPostOnly: true });
      expect(restorePosts).toHaveBeenNthCalledWith(2, client, forPosts);
      expect(result).toEqual({
        status: 'applied', actionId: 'a2', action: 'restore', error: null, restoredPostIds: ['own-post', 'group-post'], postsStillHiddenIds: ['other-group-post'],
      });
      // Nothing is hidden by a restore that stands.
      expect(hidePosts).not.toHaveBeenCalled();
    });

    // Fourth review, finding 1. The database answers a key it has seen with `already_applied` and
    // the action that key first did. Both of these put the posts back on show beside a removed
    // creation, with an audit row each that said its removal was undone.
    it('do not come back for a restore sent with a removal’s key: nothing was restored', async () => {
      const hidePosts = swept(['own-post']);
      const restorePosts = back({ own: ['own-post'], rest: ['group-post'] });
      const result = await applyAdminGenerationModeration(rpcClient({ status: 'already_applied', action: 'remove', action_id: 'a1' }), options, hidePosts, restorePosts);
      expect(result).toEqual({ status: 'invalid', actionId: null, action: null, error: 'This submission was already recorded as a removal. Send the restore again.' });
      // Its own post came back ahead of the restore, and goes down again.
      expect(hidePosts).toHaveBeenCalledWith(expect.anything(), hiddenAgain);
      expect(restorePosts).toHaveBeenCalledTimes(1);
    });

    it('do not come back for a restore replayed after the creation was removed again', async () => {
      const hidePosts = swept(['own-post']);
      const restorePosts = back({ own: ['own-post'], rest: ['group-post'], removedAfter: true });
      const result = await applyAdminGenerationModeration(rpcClient({ status: 'already_applied', action: 'restore', action_id: 'a2' }), options, hidePosts, restorePosts);
      expect(result).toMatchObject({ status: 'invalid', error: expect.stringMatching(/removed again/) });
      expect(result.restoredPostIds).toBeUndefined();
      expect(hidePosts).toHaveBeenCalledWith(expect.anything(), hiddenAgain);
    });

    it('come back for a restore that is a true repeat', async () => {
      const result = await applyAdminGenerationModeration(rpcClient({ status: 'already_applied', action: 'restore', action_id: 'a2' }), options, swept([]), back({ rest: ['group-post'] }));
      expect(result).toMatchObject({ status: 'already_applied', action: 'restore', restoredPostIds: ['group-post'] });
    });

    // Fifth review, minor note 5. The posts were hidden again only when this request had brought
    // one back, so a try that failed to hide it left it up, and sending the restore again found
    // nothing of its own to hide. Every restore that leaves the creation removed now goes over
    // its posts, which hides nothing where the creation is not removed.
    it('leave no post up whenever the restore leaves the creation removed, whether or not this request brought one back', async () => {
      const failing = { rpc: () => Promise.resolve({ data: null, error: { code: 'XX000', message: 'boom' } }) } as unknown as SupabaseClient;
      for (const restorePosts of [back({ own: ['own-post'], rest: ['group-post'] }), back()]) {
        const hidePosts = swept(['own-post']);
        await expect(applyAdminGenerationModeration(failing, options, hidePosts, restorePosts)).rejects.toMatchObject({ code: 'XX000' });
        expect(hidePosts).toHaveBeenCalledWith(failing, hiddenAgain);
        expect(restorePosts).toHaveBeenCalledTimes(1);
      }
      const hideAfterRefusal = swept(['own-post']);
      const refused = await applyAdminGenerationModeration(rpcClient({ status: 'invalid', error: 'reviewer not found' }), options, hideAfterRefusal, back({ own: ['own-post'] }));
      expect(refused).toEqual({ status: 'invalid', actionId: null, action: null, error: 'reviewer not found' });
      expect(hideAfterRefusal).toHaveBeenCalledTimes(1);
    });

    it('say that a post is still up when it could not be hidden again, not that the restore was refused', async () => {
      const stuck = vi.fn(async () => { throw new RemovedCreationPostsStillUpError(1, ' rpc failed'); });
      await expect(applyAdminGenerationModeration(rpcClient({ status: 'invalid', error: 'reviewer not found' }), options, stuck, back({ own: ['own-post'] })))
        .rejects.toMatchObject({ name: 'RemovedCreationPostsStillUpError', stillUp: 1 });
    });

    // Fourth review, finding 4. A creation's own post that is down for another reason than the
    // removal does not come back first, so the database refuses the creation. The operator was
    // answered "Confirm the admin migrations have been applied", every time.
    it('say in words that the creation cannot come back while its own post is down for another reason', async () => {
      const refusing = { rpc: () => Promise.resolve({ data: null, error: { code: '42501', message: 'Cannot publish a generation linked to hidden content' } }) } as unknown as SupabaseClient;
      const result = await applyAdminGenerationModeration(refusing, options, swept([]), back());
      expect(result).toEqual({ status: 'invalid', actionId: null, action: null, error: CREATION_NOT_RESTORED_OWN_POST_DOWN });
      // Any other permission error is not that one.
      const other = { rpc: () => Promise.resolve({ data: null, error: { code: '42501', message: 'permission denied for function' } }) } as unknown as SupabaseClient;
      await expect(applyAdminGenerationModeration(other, options, swept([]), back())).rejects.toMatchObject({ code: '42501' });
    });

    // Fifth review, minor note 7: the same refusal where the post is down for the removal alone
    // and its own restore failed just now told the operator to restore the post by hand, which
    // is refused while the creation is removed.
    it('say to send it again where its own post is down for the removal and could not be brought back just now', async () => {
      const refusing = { rpc: () => Promise.resolve({ data: null, error: { code: '42501', message: 'Cannot publish a generation linked to hidden content' } }) } as unknown as SupabaseClient;
      const result = await applyAdminGenerationModeration(refusing, options, swept([]), back({ ownNotBack: ['own-post'] }));
      expect(result).toEqual({ status: 'invalid', actionId: null, action: null, error: CREATION_NOT_RESTORED_OWN_POST_NOT_BACK });
    });

    // Sixth review, finding 2. The first step brings the own post back and then reads it again.
    // Where that read failed, the creation's restore was never sent and nothing hid the post
    // again: it stood on show beside its removed creation.
    it('leave no post up when the first step fails after it brought the own post back', async () => {
      const calls: unknown[][] = [];
      const restorePosts = vi.fn(async () => { throw new Error('Failed to read the posts a restore brought back'); });
      const hidePosts = swept(['own-post']);
      await expect(applyAdminGenerationModeration(rpcClient({ status: 'applied', action: 'restore' }, calls), options, hidePosts, restorePosts))
        .rejects.toThrow('Failed to read the posts a restore brought back');
      expect(hidePosts).toHaveBeenCalledWith(expect.anything(), hiddenAgain);
      // The creation's restore is not sent: its own post could not be vouched for.
      expect(calls).toEqual([]);
      // A post that could not be hidden again is what the operator is told, as on every such ending.
      const stuck = vi.fn(async () => { throw new RemovedCreationPostsStillUpError(1, ' rpc failed'); });
      await expect(applyAdminGenerationModeration(rpcClient({ status: 'applied', action: 'restore' }), options, stuck, restorePosts))
        .rejects.toMatchObject({ name: 'RemovedCreationPostsStillUpError', stillUp: 1, creationKnownRemoved: true });
    });

    // Sixth review, minor note 8. A restore whose answer was lost may have committed. Where the
    // pass over its posts then cannot read the creation either, nothing has read it as removed.
    it('do not say the creation is removed when the restore’s answer was lost and its posts could not be read', async () => {
      const unreadable = vi.fn(async () => { throw new Error('timeout'); });
      const lost = { rpc: () => Promise.resolve({ data: null, error: { message: 'TypeError: fetch failed' } }) } as unknown as SupabaseClient;
      await expect(applyAdminGenerationModeration(lost, options, unreadable, back()))
        .rejects.toMatchObject({ name: 'RemovedCreationPostsStillUpError', stillUp: null, creationKnownRemoved: false });
      const garbled = rpcClient({ status: 'done' });
      await expect(applyAdminGenerationModeration(garbled, options, unreadable, back()))
        .rejects.toMatchObject({ name: 'RemovedCreationPostsStillUpError', stillUp: null, creationKnownRemoved: false });
      // A refusal the database answered is a restore that did not happen: the creation is removed.
      const refused = { rpc: () => Promise.resolve({ data: null, error: { code: 'XX000', message: 'boom' } }) } as unknown as SupabaseClient;
      await expect(applyAdminGenerationModeration(refused, options, unreadable, back()))
        .rejects.toMatchObject({ name: 'RemovedCreationPostsStillUpError', stillUp: null, creationKnownRemoved: true });
      // And a removal's pass always knows: the removal stands.
      await expect(applyAdminGenerationModeration(rpcClient({ status: 'applied', action: 'remove' }), { ...options, action: 'remove' }, unreadable, back()))
        .rejects.toMatchObject({ stillUp: null, creationKnownRemoved: true });
    });

    it('let the restore stand when the rest cannot be gone over, and say so; a removal asks for none', async () => {
      const restorePosts = vi.fn(async (_client: SupabaseClient, asked: { ownPostOnly?: boolean }) => {
        if (!asked.ownPostOnly) throw new Error('read failed');
        return { restoredPostIds: ['own-post'], stillHiddenPostIds: [], notBroughtBackPostIds: [], creationRemoved: true };
      });
      const restored = await applyAdminGenerationModeration(rpcClient({ status: 'applied', action: 'restore' }), options, swept([]), restorePosts);
      expect(restored).toEqual({ status: 'applied', actionId: null, action: 'restore', error: null, restoredPostIds: ['own-post'], postsUnchecked: true });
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
