// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import { mockRequestIdPassthrough } from '@/__tests__/fixtures/request-id-passthrough';
import { requireRegisteredUser } from '@/lib/account-identity';
import { ROUTE_IDENTITY_POLICY } from '@/lib/route-identity-policy';
import { authenticateRequest } from '@/lib/server-helpers';
import { postWorkflowAssistantMessageRouteResponse } from '@/lib/workflow-assistant-message-route-adapter-service';
import { postWorkflowAssistantProposalApplyRouteResponse } from '@/lib/workflow-assistant-proposal-apply-route-adapter-service';
import { postWorkflowAssistantProposalDiscardRouteResponse } from '@/lib/workflow-assistant-proposal-discard-route-adapter-service';
import { createWorkflowAssistantStateRouteHandlers } from '@/lib/workflow-assistant-state-route-adapter-service';
import { postWorkflowBlueprintRouteResponse } from '@/lib/workflow-blueprint-route-adapter-service';
import {
  getWorkflowCanvasHistoryRouteResponse,
  publishWorkflowCanvasRouteResponse,
  restoreWorkflowCanvasHistoryRouteResponse,
} from '@/lib/workflow-canvas-lifecycle-route-adapter-service';
import {
  getWorkflowSharePreviewRouteResponse,
  postWorkflowShareCreateRouteResponse,
  postWorkflowShareImportRouteResponse,
} from '@/lib/workflow-share-route-adapter-service';

// Left open by the review of the layout feature (2026-12-24): the workflow assistant's four
// routes are for registered accounts, by the proxy's list. The proxy finds a route's rule by the
// path as it was sent, and a path with a letter percent-encoded finds none; the handlers then
// took any session. On Vercel that path answers the platform's own 500 and reaches no handler,
// so this is the second lock, the one the layout routes were given, and it holds under `next start`.

// A guest's session, as the server has one: a verified user that is anonymous, whose profile is
// active. Nothing about the refusal is stubbed: the handlers are given the server's own
// `authenticateRequest`, which is given this session in place of the request's cookies.
const guestClient = { auth: { getUser: async () => ({ data: { user: { id: 'guest-1', is_anonymous: true } }, error: null }) } } as unknown as SupabaseClient;
const profiles = {
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { identity_state: 'active' }, error: null }) }) }) }),
} as unknown as SupabaseClient;
const asGuest = { createUserClient: () => guestClient, createServiceClient: () => profiles };
const REFUSAL = { error: 'Create an account to use this feature.', code: 'REGISTRATION_REQUIRED' };

/** Admission for a guest's session: the server's own, asked whatever the handler asks of it. */
const guestSession = () =>
  vi.fn((request: Request, options?: Parameters<typeof authenticateRequest>[1]) => authenticateRequest(request, { ...options, ...asGuest })) as unknown as typeof authenticateRequest &
    ReturnType<typeof vi.fn>;

const canvas = { params: Promise.resolve({ id: 'canvas-1' }) };
const proposal = { params: Promise.resolve({ id: 'canvas-1', proposalId: 'proposal-1' }) };
const share = { params: Promise.resolve({ shareId: 'share-1' }) };
const post = (path: string) => new Request(`http://localhost/api/workflow-canvases/canvas-1/${path}`, { method: 'POST', body: '{}' });

/** Each route, called as a guest: its answer, how it asked for admission, and the work behind it. */
const ROUTES = {
  '/api/workflow-canvases/[id]/assistant': async () => {
    const admit = guestSession();
    const work = vi.fn(async () => ({ ok: true as const, body: {} }));
    const response = await createWorkflowAssistantStateRouteHandlers({
      dependencies: { authenticateRequest: admit, getWorkflowAssistantStateForRoute: work as never },
    }).GET(new Request('http://localhost/api/workflow-canvases/canvas-1/assistant'), canvas);
    return { admit, response, work: [work] };
  },
  '/api/workflow-canvases/[id]/assistant/messages': async () => {
    const admit = guestSession();
    const work = vi.fn(async () => ({ ok: true as const, body: {} }));
    const createServiceClient = vi.fn();
    const response = await postWorkflowAssistantMessageRouteResponse({
      request: post('assistant/messages'),
      context: canvas,
      dependencies: {
        authenticateRequest: admit,
        createServiceClient: createServiceClient as never,
        createWorkflowAssistantMessageForRoute: work as never,
        withProviderFetchRequestId: mockRequestIdPassthrough(),
      },
    });
    return { admit, response, work: [work, createServiceClient] };
  },
  '/api/workflow-canvases/[id]/assistant/proposals/[proposalId]/apply': async () => {
    const admit = guestSession();
    const work = vi.fn(async () => ({ ok: true as const, body: {} }));
    const limit = vi.fn(async () => null);
    const response = await postWorkflowAssistantProposalApplyRouteResponse({
      request: post('assistant/proposals/proposal-1/apply'),
      context: proposal,
      dependencies: { authenticateRequest: admit, applyWorkflowAssistantProposalForRoute: work as never, enforceWorkflowCanvasMutationRateLimit: limit as never },
    });
    return { admit, response, work: [work, limit] };
  },
  '/api/workflow-canvases/[id]/assistant/proposals/[proposalId]/discard': async () => {
    const admit = guestSession();
    const work = vi.fn(async () => ({ ok: true as const, body: {} }));
    const limit = vi.fn(async () => null);
    const response = await postWorkflowAssistantProposalDiscardRouteResponse({
      request: post('assistant/proposals/proposal-1/discard'),
      context: proposal,
      dependencies: { authenticateRequest: admit, discardWorkflowAssistantProposalForRoute: work as never, enforceWorkflowCanvasMutationRateLimit: limit as never },
    });
    return { admit, response, work: [work, limit] };
  },
  // The seven beside them, found by the review of that change (2026-12-24): registered by the
  // proxy's list, any session in the handler.
  '/api/workflow-canvases/[id]/history': async () => {
    const admit = guestSession();
    const work = vi.fn(async () => ({ ok: true as const, body: {} }));
    const response = await getWorkflowCanvasHistoryRouteResponse({
      request: new Request('http://localhost/api/workflow-canvases/canvas-1/history'),
      canvasId: 'canvas-1',
      dependencies: { authenticateRequest: admit, listWorkflowCanvasHistoryForRoute: work as never },
    });
    return { admit, response, work: [work] };
  },
  '/api/workflow-canvases/[id]/publish': async () => {
    const admit = guestSession();
    const work = vi.fn(async () => ({ ok: true as const, body: {} }));
    const limit = vi.fn(async () => null);
    const response = await publishWorkflowCanvasRouteResponse({
      request: post('publish'),
      canvasId: 'canvas-1',
      dependencies: { authenticateRequest: admit, publishWorkflowCanvasForRoute: work as never, enforceWorkflowCanvasMutationRateLimit: limit as never },
    });
    return { admit, response, work: [work, limit] };
  },
  '/api/workflow-canvases/[id]/history/[entryId]/restore': async () => {
    const admit = guestSession();
    const work = vi.fn(async () => ({ ok: true as const, body: {} }));
    const limit = vi.fn(async () => null);
    const response = await restoreWorkflowCanvasHistoryRouteResponse({
      request: post('history/entry-1/restore'),
      canvasId: 'canvas-1',
      entryId: 'entry-1',
      dependencies: { authenticateRequest: admit, restoreWorkflowCanvasHistoryForRoute: work as never, enforceWorkflowCanvasMutationRateLimit: limit as never },
    });
    return { admit, response, work: [work, limit] };
  },
  '/api/workflow-canvases/[id]/share': async () => {
    const admit = guestSession();
    const work = vi.fn(async () => ({ ok: true as const, body: {} }));
    const createServiceClient = vi.fn();
    const response = await postWorkflowShareCreateRouteResponse({
      request: post('share'),
      context: canvas,
      dependencies: { authenticateRequest: admit, createServiceClient: createServiceClient as never, createWorkflowShareForRoute: work as never },
    });
    return { admit, response, work: [work, createServiceClient] };
  },
  '/api/workflow-shares/[shareId]': async () => {
    const admit = guestSession();
    const createServiceClient = vi.fn();
    const response = await getWorkflowSharePreviewRouteResponse({
      request: new Request('http://localhost/api/workflow-shares/share-1'),
      context: share,
      dependencies: { authenticateRequest: admit, createServiceClient: createServiceClient as never },
    });
    return { admit, response, work: [createServiceClient] };
  },
  '/api/workflow-shares/[shareId]/import': async () => {
    const admit = guestSession();
    const work = vi.fn(async () => ({ ok: true as const, body: {} }));
    const createServiceClient = vi.fn();
    const response = await postWorkflowShareImportRouteResponse({
      request: new Request('http://localhost/api/workflow-shares/share-1/import', { method: 'POST', body: '{}' }),
      context: share,
      dependencies: { authenticateRequest: admit, createServiceClient: createServiceClient as never, importWorkflowShareForRoute: work as never },
    });
    return { admit, response, work: [work, createServiceClient] };
  },
  '/api/workflow-blueprint': async () => {
    const admit = guestSession();
    const work = vi.fn(async () => ({ ok: true as const, body: {} }));
    const createServiceClient = vi.fn();
    const response = await postWorkflowBlueprintRouteResponse({
      request: new Request('http://localhost/api/workflow-blueprint', { method: 'POST', body: '{}' }),
      dependencies: {
        authenticateRequest: admit,
        createServiceClient: createServiceClient as never,
        planWorkflowBlueprintForRoute: work as never,
        withProviderFetchRequestId: mockRequestIdPassthrough(),
      },
    });
    return { admit, response, work: [work, createServiceClient] };
  },
};

describe("the workflow builder's routes for registered accounts", () => {
  it('are the eleven the proxy holds to registered accounts', () => {
    const listed = Object.keys(ROUTE_IDENTITY_POLICY).filter(
      (path) => ROUTE_IDENTITY_POLICY[path] === 'registered' && /^\/api\/workflow-(canvases|shares|blueprint)/u.test(path),
    );
    expect(listed.sort()).toEqual(Object.keys(ROUTES).sort());
  });

  it('are asked by a session the server takes for a guest: let in where any session is, turned away where an account is asked for', async () => {
    const request = new Request('http://localhost/api/workflow-blueprint', { method: 'POST' });
    expect(await authenticateRequest(request, asGuest)).toMatchObject({ userId: 'guest-1' });
    const refused = (await authenticateRequest(request, { ...asGuest, requireIdentity: requireRegisteredUser })) as Response;
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual(REFUSAL);
  });

  it.each(Object.keys(ROUTES) as Array<keyof typeof ROUTES>)('%s asks admission for a registered account itself, and does nothing for a guest', async (path) => {
    const { admit, response, work } = await ROUTES[path]();
    expect(admit).toHaveBeenCalledTimes(1);
    expect(admit.mock.calls[0]![1]).toEqual({ requireIdentity: requireRegisteredUser });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual(REFUSAL);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    // No count is spent, no privileged client made, no canvas read and no model asked.
    for (const done of work) expect(done).not.toHaveBeenCalled();
  });
});
