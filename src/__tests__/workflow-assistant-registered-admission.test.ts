// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { describe, expect, it, vi } from 'vitest';

import { mockRequestIdPassthrough } from '@/__tests__/fixtures/request-id-passthrough';
import { requireRegisteredUser } from '@/lib/account-identity';
import { ROUTE_IDENTITY_POLICY } from '@/lib/route-identity-policy';
import type { authenticateRequest } from '@/lib/server-helpers';
import { postWorkflowAssistantMessageRouteResponse } from '@/lib/workflow-assistant-message-route-adapter-service';
import { postWorkflowAssistantProposalApplyRouteResponse } from '@/lib/workflow-assistant-proposal-apply-route-adapter-service';
import { postWorkflowAssistantProposalDiscardRouteResponse } from '@/lib/workflow-assistant-proposal-discard-route-adapter-service';
import { createWorkflowAssistantStateRouteHandlers } from '@/lib/workflow-assistant-state-route-adapter-service';

// Left open by the review of the layout feature (2026-12-24): the workflow assistant's four
// routes are for registered accounts, by the proxy's list. The proxy finds a route's rule by the
// path as it was sent, and a path with a letter percent-encoded finds none; the handlers then
// took any session. On Vercel that path answers the platform's own 500 and reaches no handler,
// so this is the second lock, the one the layout routes were given, and it holds under `next start`.

const supabase = { kind: 'user' } as unknown as SupabaseClient;
const REFUSAL = { error: 'Create an account to use this feature.', code: 'REGISTRATION_REQUIRED' };

/**
 * Admission as the server has it for a guest's session: any session is let in, and one that is
 * asked to be a registered account's is turned away.
 */
const guestSession = () =>
  vi.fn(async (_request: Request, options?: Parameters<typeof authenticateRequest>[1]) =>
    options?.requireIdentity === requireRegisteredUser ? NextResponse.json(REFUSAL, { status: 403 }) : { supabase, userId: 'guest-1' },
  ) as unknown as typeof authenticateRequest & ReturnType<typeof vi.fn>;

const canvas = { params: Promise.resolve({ id: 'canvas-1' }) };
const proposal = { params: Promise.resolve({ id: 'canvas-1', proposalId: 'proposal-1' }) };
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
};

describe("the workflow assistant's routes", () => {
  it('are the four the proxy holds to registered accounts', () => {
    const listed = Object.keys(ROUTE_IDENTITY_POLICY).filter((path) => path.startsWith('/api/workflow-canvases/[id]/assistant'));
    expect(listed.sort()).toEqual(Object.keys(ROUTES).sort());
    for (const path of listed) expect(ROUTE_IDENTITY_POLICY[path], path).toBe('registered');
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
