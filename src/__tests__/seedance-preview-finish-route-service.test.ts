import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ user: null as { id: string } | null }));
const service = vi.hoisted(() => ({
  readOffer: vi.fn(),
  start: vi.fn(),
}));

vi.mock('@/lib/server-auth-user', () => ({
  getVerifiedAuthUserResult: vi.fn(async () => ({ data: { user: auth.user }, error: auth.user ? null : new Error('no session') })),
}));

vi.mock('@/lib/seedance-preview-finish-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/seedance-preview-finish-service')>()),
  readSeedancePreviewFinishOffer: service.readOffer,
  startSeedancePreviewFinishForRoute: service.start,
}));

import { SeedancePreviewFinishError } from '@/lib/seedance-preview-finish-service';
import {
  getSeedancePreviewFinishOfferForRoute,
  postSeedancePreviewFinishForRoute,
} from '@/lib/seedance-preview-finish-route-service';

/** `/api/generations/[id]/finish` answers as the creators' starts do (seedance-preview-finish-service.test.ts). */

function input(overrides: Record<string, unknown> = {}) {
  return {
    request: new Request('http://localhost/api/generations/preview-1/finish', { method: 'POST' }),
    createAdminSupabase: () => ({}),
    createUserSupabase: () => ({}),
    kieApiKey: 'kie-key',
    readRequestBody: async () => ({ resolution: '4k', expectedCostCredits: 1255 }),
    generationId: 'preview-1',
    ...overrides,
  };
}

beforeEach(() => {
  auth.user = { id: 'user-1' };
  service.readOffer.mockReset();
  service.start.mockReset();
});

describe('the finish route', () => {
  it('answers 401 to a caller with no session, reading nothing', async () => {
    auth.user = null;

    await expect(getSeedancePreviewFinishOfferForRoute(input())).resolves.toMatchObject({ ok: false, status: 401 });
    await expect(postSeedancePreviewFinishForRoute(input())).resolves.toMatchObject({ ok: false, status: 401 });
    expect(service.readOffer).not.toHaveBeenCalled();
    expect(service.start).not.toHaveBeenCalled();
  });

  it('reads the offer for the caller and the creation the address names', async () => {
    service.readOffer.mockResolvedValue({ generationId: 'preview-1', state: 'open', options: [] });

    await expect(getSeedancePreviewFinishOfferForRoute(input())).resolves.toMatchObject({
      ok: true,
      body: { generationId: 'preview-1', state: 'open' },
    });
    expect(service.readOffer).toHaveBeenCalledWith(expect.objectContaining({ userId: 'user-1', generationId: 'preview-1' }));
  });

  it('starts nothing while the provider key is missing', async () => {
    await expect(postSeedancePreviewFinishForRoute(input({ kieApiKey: undefined }))).resolves.toMatchObject({
      ok: false,
      status: 503,
      body: { code: 'GENERATION_SERVICE_UNAVAILABLE' },
    });
    expect(service.start).not.toHaveBeenCalled();
  });

  it("answers a refusal in the finish's own words and code", async () => {
    service.start.mockRejectedValue(new SeedancePreviewFinishError('Too late.', 409, 'PREVIEW_EXPIRED'));
    service.readOffer.mockRejectedValue(new SeedancePreviewFinishError('Creation not found.', 404, 'NOT_FOUND'));

    await expect(postSeedancePreviewFinishForRoute(input())).resolves.toEqual({
      ok: false,
      status: 409,
      body: { code: 'PREVIEW_EXPIRED', error: 'Too late.' },
    });
    await expect(getSeedancePreviewFinishOfferForRoute(input())).resolves.toEqual({
      ok: false,
      status: 404,
      body: { code: 'NOT_FOUND', error: 'Creation not found.' },
    });
  });

  it("sends a queued finish from this request once it has answered, as a creator's start does", async () => {
    service.start.mockResolvedValue({ success: true, generationId: 'finish-1', predictionId: 'finish-1', queued: true });
    const runAfterResponse = vi.fn();

    await expect(postSeedancePreviewFinishForRoute(input({ runAfterResponse }))).resolves.toMatchObject({
      ok: true,
      body: { generationId: 'finish-1', queued: true },
    });
    expect(runAfterResponse).toHaveBeenCalledTimes(1);
  });
});
