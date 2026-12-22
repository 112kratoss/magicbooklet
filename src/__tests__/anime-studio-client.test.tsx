import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AnimeStudioClient from '@/components/templates/AnimeStudioClient';

const mocks = vi.hoisted(() => ({ openCreditTopUp: vi.fn(), start: vi.fn(), keys: 0 }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/AuthProvider', () => {
  const auth = { session: { user: { id: 'user-1' } }, credits: 500 };
  return { useAuth: () => auth };
});
vi.mock('@/components/CreditTopUpSheet', () => ({ CreditTopUpHost: () => null }));
vi.mock('@/components/InlineMediaVideo', () => ({ default: () => null }));
vi.mock('@/components/templates/TemplatePrimitives', () => ({
  TemplatePageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/lib/credit-top-up', () => ({ openCreditTopUp: mocks.openCreditTopUp }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'token' } } }) } } }));
vi.mock('@/lib/temporary-media-upload', () => ({ uploadMediaToTemporaryStorage: vi.fn() }));

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const RUN = { id: 'run-1', status: 'writing', idea: 'a ronin vs a mecha', settings: { durationSeconds: 10, quality: '480p' }, quotedCredits: 100 };

async function open() {
  render(<AnimeStudioClient />);
  fireEvent.change(screen.getByLabelText('Your idea'), { target: { value: 'a ronin vs a mecha' } });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Make it · 100 credits' })).toBeEnabled());
}
/** Presses Make it and answers its start; the key it was sent under is what comes back. */
async function make(result: () => Promise<Response>) {
  mocks.start.mockImplementationOnce(result);
  const sent = mocks.start.mock.calls.length;
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Make it/ })); });
  await waitFor(() => expect(mocks.start).toHaveBeenCalledTimes(sent + 1));
  await act(async () => { await Promise.resolve(); });
  return mocks.start.mock.calls[sent][0] as string;
}

describe('Anime Studio on the web', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.keys = 0;
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `key-${++mocks.keys}` as ReturnType<Crypto['randomUUID']>);
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/quote')) return answer(200, { quote: { total: 100 } });
      if (init?.method === 'POST') return mocks.start((init.headers as Record<string, string>)['Idempotency-Key']);
      return answer(200, { runs: [] });
    }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // The app's rule (`animeStudioStartFailure`): a new key only once the last one is known to have started nothing.
  it('sends a scene that may have started again under its own key, through a pause as well', async () => {
    await open();
    expect(await make(() => Promise.reject(new TypeError('Failed to fetch')))).toBe('key-1');
    // The server's own words for a fault prove no more than no answer does.
    expect(await make(async () => answer(500, { code: 'ANIME_STUDIO_FAILED', error: 'Anime Studio could not answer just now.' }))).toBe('key-1');
    expect(await screen.findByText(/could not confirm the start/)).toBeInTheDocument();
    expect(await make(async () => answer(503, { code: 'ANIME_STUDIO_DISABLED', error: 'Anime Studio is paused for now.' }))).toBe('key-1');
    expect(await screen.findByText('Anime Studio is paused for now.')).toBeInTheDocument();
    expect(await make(async () => answer(200, { run: RUN }))).toBe('key-1');
    expect(screen.getByLabelText('Your idea')).toHaveValue('');
  });

  it('shows the scene that had started, and keeps a different one typed since', async () => {
    await open();
    expect(await make(() => Promise.reject(new TypeError('Failed to fetch')))).toBe('key-1');
    fireEvent.change(screen.getByLabelText('Your idea'), { target: { value: 'a witch vs a dragon' } });
    expect(await make(async () => answer(200, { run: RUN, idempotentReplay: true }))).toBe('key-1');
    expect(await screen.findByText('a ronin vs a mecha')).toBeInTheDocument();
    expect(screen.getByLabelText('Your idea')).toHaveValue('a witch vs a dragon');
  });

  it('ends the key on a refusal, and sells credits on the balance the server counted', async () => {
    await open();
    expect(await make(async () => answer(402, { code: 'INSUFFICIENT_CREDITS', error: 'Not enough.', costCredits: 100, remainingCredits: 50 }))).toBe('key-1');
    await waitFor(() => expect(mocks.openCreditTopUp).toHaveBeenCalledWith({ cost: 100, balance: 50 }));
    expect(await make(async () => answer(200, { run: RUN }))).toBe('key-2');
  });
});
