import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  applyAdminCreationModeration: vi.fn(),
  applyAdminCreationPostHides: vi.fn(),
  logBackendRouteError: vi.fn(),
}));

vi.mock('@/lib/admin-auth', () => ({
  authenticateAdminRequest: vi.fn(async () => ({ authenticated: true, identity: { reviewerUserId: 'aaaaaaaa-0000-4000-8000-000000000001' } })),
}));
vi.mock('@/lib/admin-moderation-service', () => ({
  applyAdminCreationModeration: mocks.applyAdminCreationModeration,
  applyAdminCreationPostHides: mocks.applyAdminCreationPostHides,
}));
vi.mock('@/lib/admin-contact-triage-service', () => ({ setContactMessageHandled: vi.fn() }));
vi.mock('@/lib/backend-rate-limit', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/backend-rate-limit')>(),
  enforceBackendRateLimit: vi.fn(async () => undefined),
}));
vi.mock('@/lib/backend-logger', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/backend-logger')>(),
  logBackendRouteError: mocks.logBackendRouteError,
}));
vi.mock('@/lib/server-helpers', () => ({ createServiceClient: vi.fn(() => ({})) }));

import { postAdminGenerationModeration } from '@/lib/admin-content-moderation-route-adapter-service';
import { RemovedCreationPostsStillUpError } from '@/lib/moderation-ops';

const GENERATION_ID = '66666666-0000-4000-8000-000000000001';

const post = (body: Record<string, unknown>) => postAdminGenerationModeration(new Request('http://localhost/api/admin/moderation/generations', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
}));
const removal = { generationId: GENERATION_ID, action: 'remove', reason: 'Depicts a real person.', idempotencyKey: 'key-1' };

/**
 * Third review of PR 1156, findings 2 and 4: what the console is told of a removal. One whose
 * posts could not all be hidden was answered "Confirm the admin migrations have been applied",
 * and one sent again for a creation already removed was a 400 that dropped the posts it hid.
 */
describe('POST /api/admin/moderation/generations', () => {
  beforeEach(() => {
    mocks.applyAdminCreationModeration.mockReset();
    mocks.applyAdminCreationPostHides.mockReset();
    mocks.logBackendRouteError.mockReset();
  });

  it('answers a removal, and one sent again, with the posts it hid', async () => {
    mocks.applyAdminCreationModeration.mockResolvedValue({ status: 'already_applied', actionId: null, action: 'remove', error: null, hiddenPostIds: ['post-a'] });
    const response = await post(removal);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 'already_applied', hiddenPostIds: ['post-a'] });
    expect(mocks.applyAdminCreationModeration).toHaveBeenCalledWith(expect.anything(), {
      generationId: GENERATION_ID, reviewerId: 'aaaaaaaa-0000-4000-8000-000000000001', action: 'remove', reason: 'Depicts a real person.', idempotencyKey: 'key-1',
    });
  });

  it('says what a removal left when some posts could not be hidden, and that the next press finishes it', async () => {
    mocks.applyAdminCreationModeration.mockRejectedValue(new RemovedCreationPostsStillUpError(1, ' rpc failed'));
    const response = await post(removal);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'The creation is removed, but 1 post that holds it could not be hidden. Press the button again to finish.',
      code: 'REMOVED_CREATION_POSTS_STILL_UP',
    });
    expect(mocks.logBackendRouteError).toHaveBeenCalledTimes(1);
  });

  it('counts them as it says them', async () => {
    mocks.applyAdminCreationModeration.mockRejectedValue(new RemovedCreationPostsStillUpError(3, ''));
    expect((await (await post(removal)).json()).error).toBe('The creation is removed, but 3 posts that hold it could not be hidden. Press the button again to finish.');
  });

  it('says so when the posts could not even be gone over', async () => {
    mocks.applyAdminCreationModeration.mockRejectedValue(new RemovedCreationPostsStillUpError(null, ' timeout'));
    const response = await post(removal);
    expect(response.status).toBe(500);
    expect((await response.json()).error).toBe('The creation is removed, but its posts could not be gone over. Press the button again to finish.');
  });

  // Sixth review, minor note 8. A restore whose answer was lost may have gone through, and the
  // pass after it could not read the creation either: nothing read it as removed.
  it('does not say the creation is removed where a restore’s outcome is not known', async () => {
    mocks.applyAdminCreationModeration.mockRejectedValue(new RemovedCreationPostsStillUpError(null, '', false));
    const response = await post({ ...removal, action: 'restore' });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: 'The restore\'s answer was lost and the creation\'s posts could not be gone over, so it may or may not be restored. Reload the page, then press the button again if it still reads removed.',
      code: 'REMOVED_CREATION_POSTS_STILL_UP',
    });
  });

  // Fourth review, minor note 6: "Hide its posts" is its own action, and records no removal.
  it('goes over a removed creation’s posts again without asking for a removal', async () => {
    mocks.applyAdminCreationPostHides.mockResolvedValue({ status: 'applied', actionId: null, action: null, error: null, hiddenPostIds: ['post-a'] });
    const response = await post({ ...removal, action: 'hide_posts' });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 'applied', hiddenPostIds: ['post-a'] });
    expect(mocks.applyAdminCreationPostHides).toHaveBeenCalledWith(expect.anything(), {
      generationId: GENERATION_ID, reviewerId: 'aaaaaaaa-0000-4000-8000-000000000001', reason: 'Depicts a real person.',
    });
    expect(mocks.applyAdminCreationModeration).not.toHaveBeenCalled();
  });

  it('refuses an action it does not know', async () => {
    expect((await post({ ...removal, action: 'purge' })).status).toBe(400);
    expect(mocks.applyAdminCreationModeration).not.toHaveBeenCalled();
    expect(mocks.applyAdminCreationPostHides).not.toHaveBeenCalled();
  });

  it('keeps any other failure behind the console’s own words', async () => {
    mocks.applyAdminCreationModeration.mockRejectedValue(new Error('column does not exist'));
    const response = await post(removal);
    expect(response.status).toBe(500);
    expect((await response.json()).error).not.toMatch(/column/);
  });

  it('answers a refusal and a missing creation as before', async () => {
    mocks.applyAdminCreationModeration.mockResolvedValueOnce({ status: 'invalid', actionId: null, action: null, error: 'reviewer not found' });
    expect((await post(removal)).status).toBe(400);
    mocks.applyAdminCreationModeration.mockResolvedValueOnce({ status: 'not_found', actionId: null, action: null, error: null });
    expect((await post(removal)).status).toBe(404);
  });
});
