import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import ConsentClient, { type AppConsentRequest } from '@/app/oauth/consent/ConsentClient';
import { sendAgentConsentAnswer } from '@/lib/oauth-consent-service';

// What the consent page sends for each button, and what it shows once it is answered.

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
  // A hash only: jsdom does not leave the page for it.
  answer.mockResolvedValue({ ok: true, redirectUrl: '#answered' });
});
afterEach(cleanup);

describe('the answer to an app that asks for access', () => {
  it('is sent once Allow is pressed, and the person is taken back to the app', async () => {
    press(/allow/iu);
    await screen.findByText(/Taking you back/u);
    expect(answer.mock.calls[0]![0]).toMatchObject({ decision: 'approve' });
  });

  it('is a no for Deny, and an Allow that did not go through says why', async () => {
    press(/deny/iu);
    await screen.findByText(/Taking you back/u);
    expect(answer.mock.lastCall![0]).toMatchObject({ decision: 'deny' });
    cleanup();
    answer.mockResolvedValue({ ok: false, message: 'Expired.' });
    press(/allow/iu);
    await screen.findByText('Expired.');
  });
});
