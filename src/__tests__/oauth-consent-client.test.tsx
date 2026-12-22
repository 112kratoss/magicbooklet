import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ConsentClient, { type AppConsentRequest } from '@/app/oauth/consent/ConsentClient';
import { agentConnectedAfter } from '@/lib/agent-connected-mark';
import { sendAgentConsentAnswer } from '@/lib/oauth-consent-service';

// The note the consent page leaves for a Layout Studio open in the same browser.

vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'token' } } }) } } }));
vi.mock('@/lib/oauth-consent-service', async (original) => ({
  ...(await original<typeof import('@/lib/oauth-consent-service')>()),
  sendAgentConsentAnswer: vi.fn(),
}));

const answer = vi.mocked(sendAgentConsentAnswer);
const request: AppConsentRequest = {
  consentToken: 'consent-token',
  details: { authorizationId: 'request-1', clientName: 'Claude', clientUri: null, redirectUri: 'http://localhost/callback', redirect: null, access: [] },
};
const press = (name: RegExp) => {
  render(<ConsentClient authorizationId="request-1" email={null} request={request} />);
  fireEvent.click(screen.getByRole('button', { name }));
};

beforeEach(() => {
  window.localStorage.clear();
  // A hash only: jsdom does not leave the page for it.
  answer.mockResolvedValue({ ok: true, redirectUrl: '#answered' });
});
afterEach(cleanup);

describe('the note that an agent was allowed', () => {
  it('is left once Allow is answered', async () => {
    press(/allow/iu);
    await screen.findByText(/Taking you back/u);
    expect(answer.mock.calls[0]![0]).toMatchObject({ decision: 'approve' });
    expect(agentConnectedAfter(0)).toBe(true);
  });

  it('is not left by Deny, nor by an Allow that did not go through', async () => {
    press(/deny/iu);
    await screen.findByText(/Taking you back/u);
    expect(answer.mock.lastCall![0]).toMatchObject({ decision: 'deny' });
    expect(agentConnectedAfter(0)).toBe(false);
    cleanup();
    answer.mockResolvedValue({ ok: false, message: 'Expired.' });
    press(/allow/iu);
    await screen.findByText('Expired.');
    expect(agentConnectedAfter(0)).toBe(false);
  });
});
