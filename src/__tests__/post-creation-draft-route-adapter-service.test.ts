import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createPostCreationDraftRouteHandlers } from '@/lib/post-creation-draft-route-adapter-service';
import { MULTI_CREATION_REFUSALS } from '../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';
import { PROJECT_REFUSALS } from '../../ugc-mobile/lib/post-project-policy/post-project-policy';

import mobileApiContract from '../../contracts/mobile-api-v1.json';

vi.mock('server-only', () => ({}));

const getVerifiedAuthUserResult = vi.hoisted(() => vi.fn());
vi.mock('@/lib/server-auth-user', () => ({ getVerifiedAuthUserResult }));

/**
 * `GET /api/posts/creation-draft` (owner, 2026-12-22): what the app's composer draws of a post of
 * several creations, read for the signed-in account through the publish's own checks.
 */

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const DRAFT = {
  ok: true as const,
  items: [
    { generationId: A, mediaKind: 'video' as const, previewUrl: 'https://signed.example/a', creation: { generationId: A, model: 'kling-4.0', modelLabel: 'Kling 4.0' } },
    { generationId: B, mediaKind: 'image' as const, previewUrl: null, creation: { generationId: B, model: 'nano-banana-2', modelLabel: 'Nano Banana 2.0' } },
  ],
  suggestedTitle: 'Kling 4.0 and Nano Banana 2.0',
  isNsfw: false,
};

function handlers(loadCreationPostDraft = vi.fn(async () => DRAFT)) {
  const serviceClient = {} as SupabaseClient;
  return {
    loadCreationPostDraft,
    serviceClient,
    ...createPostCreationDraftRouteHandlers({
      createServiceClient: () => serviceClient,
      createUserClient: (() => ({})) as never,
      loadCreationPostDraft: loadCreationPostDraft as never,
      logError: vi.fn(),
    }),
  };
}

const request = (query: string) => new Request(`http://localhost/api/posts/creation-draft${query}`);

describe('GET /api/posts/creation-draft', () => {
  beforeEach(() => {
    getVerifiedAuthUserResult.mockReset();
    getVerifiedAuthUserResult.mockResolvedValue({ data: { user: { id: 'user-1', is_anonymous: false } }, error: null });
  });

  it('answers the chosen creations in the order asked, with the suggested title, never cached', async () => {
    const route = handlers();
    const response = await route.GET(request(`?generationIds=${B},${A}`));
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    await expect(response.json()).resolves.toEqual({ success: true, items: DRAFT.items, suggestedTitle: DRAFT.suggestedTitle, isNsfw: false });

    // Max review of PR 1156, finding 1: a creation marked mature on its own post marks the post
    // that holds it, and the composer is told so it can say so before the publish.
    const mature = handlers(vi.fn(async () => ({ ...DRAFT, isNsfw: true })));
    await expect((await mature.GET(request(`?generationIds=${A},${B}`))).json()).resolves.toMatchObject({ isNsfw: true });
    expect(route.loadCreationPostDraft).toHaveBeenCalledWith({
      adminSupabase: route.serviceClient,
      ownerUserId: 'user-1',
      generationIds: [B, A],
    });
  });

  it('refuses in the publish’s own words, status and code what the publish would refuse', async () => {
    const refused = vi.fn(async () => ({
      ok: false as const,
      error: MULTI_CREATION_REFUSALS.CREATION_ITEM_NEEDS_PAID_RECIPE,
      status: 400 as const,
      code: 'CREATION_ITEM_NEEDS_PAID_RECIPE',
    }));
    const response = await handlers(refused as never).GET(request(`?generationIds=${A},${B}`));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      error: MULTI_CREATION_REFUSALS.CREATION_ITEM_NEEDS_PAID_RECIPE,
      code: 'CREATION_ITEM_NEEDS_PAID_RECIPE',
    });

    const missing = vi.fn(async () => ({ ok: false as const, error: MULTI_CREATION_REFUSALS.CREATION_ITEM_NOT_FOUND, status: 404 as const, code: 'CREATION_ITEM_NOT_FOUND' }));
    expect((await handlers(missing as never).GET(request(`?generationIds=${A},${B}`))).status).toBe(404);
  });

  // Max review of PR 1156: a read that failed was answered 400, which a composer shows as a
  // refusal with no way to try again.
  it('answers a read that failed as an error to retry, never as a refusal', async () => {
    const failed = vi.fn(async () => ({ ok: false as const, error: 'These creations could not be read. Try again.', status: 500 as const }));
    const response = await handlers(failed as never).GET(request(`?generationIds=${A},${B}`));
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: 'These creations could not be read. Try again.' });
  });

  it.each([
    ['no ids', ''],
    ['one id', `?generationIds=${A}`],
    ['the same id twice', `?generationIds=${A},${A}`],
    ['something that is no id', `?generationIds=${A},nope`],
  ])('refuses %s without reading anything', async (_name, query) => {
    const route = handlers();
    const response = await route.GET(request(query));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: MULTI_CREATION_REFUSALS.CREATION_ITEMS_COUNT });
    expect(route.loadCreationPostDraft).not.toHaveBeenCalled();
  });

  // Max review of PR 1165, finding 26: one creation a project cannot hold turned every other away.
  it('names what a project cannot hold beside what it can', async () => {
    const { leftOut } = mobileApiContract.endpoints.getPostCreationDraft.project;
    const project = handlers(vi.fn(async () => ({ ...DRAFT, leftOut })) as never);
    await expect((await project.GET(request(`?project=1&generationIds=${A},${B}`))).json()).resolves.toMatchObject({ success: true, items: DRAFT.items, leftOut });
    const whole = handlers(vi.fn(async () => ({ ...DRAFT, leftOut: [] })) as never);
    await expect((await whole.GET(request(`?project=1&generationIds=${A},${B}`))).json()).resolves.not.toHaveProperty('leftOut');
  });

  // Owner, 2026-12-23: the project editor adds one creation, or as many as a project holds.
  it('reads the shots being added to a project, by a project’s own count', async () => {
    const ids = Array.from({ length: 51 }, (_, index) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(index).padStart(12, '0')}`);
    const route = handlers();
    expect((await route.GET(request(`?project=1&generationIds=${A}`))).status).toBe(200);
    expect((await route.GET(request(`?project=1&generationIds=${ids.slice(0, 50).join(',')}`))).status).toBe(200);
    expect(route.loadCreationPostDraft).toHaveBeenNthCalledWith(1, expect.objectContaining({
      generationIds: [A], limits: expect.objectContaining({ min: 1, max: 50 }),
    }));

    for (const query of ['?project=1', `?project=1&generationIds=${A},${A}`, `?project=1&generationIds=${ids.join(',')}`]) {
      const response = await route.GET(request(query));
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toEqual({ error: PROJECT_REFUSALS.PROJECT_SHOTS_COUNT });
    }
    expect(route.loadCreationPostDraft).toHaveBeenCalledTimes(2);
  });

  it('is a registered account’s: a guest and a signed-out reader are told 401', async () => {
    const route = handlers();
    getVerifiedAuthUserResult.mockResolvedValueOnce({ data: { user: { id: 'guest-1', is_anonymous: true } }, error: null });
    expect((await route.GET(request(`?generationIds=${A},${B}`))).status).toBe(401);
    getVerifiedAuthUserResult.mockResolvedValueOnce({ data: { user: null }, error: null });
    expect((await route.GET(request(`?generationIds=${A},${B}`))).status).toBe(401);
    expect(route.loadCreationPostDraft).not.toHaveBeenCalled();
  });

  it('answers 500 in plain words when the read throws', async () => {
    const failing = vi.fn(async () => {
      throw new Error('boom');
    });
    const response = await handlers(failing as never).GET(request(`?generationIds=${A},${B}`));
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: 'These creations could not be read. Try again.' });
  });
});
