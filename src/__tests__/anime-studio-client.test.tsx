import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AnimeStudioClient from '@/components/templates/AnimeStudioClient';

const mocks = vi.hoisted(() => ({ openCreditTopUp: vi.fn(), start: vi.fn(), quote: vi.fn(), keys: 0 }));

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
vi.mock('@/lib/temporary-media-upload', () => ({
  uploadMediaToTemporaryStorage: async (file: File) => ({ signedUrl: `https://cdn.test/${file.name}`, storagePath: `user-1/${file.name}` }),
}));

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

/** Chooses a picture in the place that is named `label`. */
const choose = (label: string, name: string) => fireEvent.change(
  screen.getByLabelText(label), { target: { files: [new File(['picture'], name, { type: 'image/png' })] } },
);

describe('Anime Studio on the web', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.keys = 0;
    // jsdom draws no pictures, so it makes no addresses for them.
    URL.createObjectURL = (file) => `blob:${(file as File).name}`;
    URL.revokeObjectURL = () => undefined;
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => `key-${++mocks.keys}` as ReturnType<Crypto['randomUUID']>);
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/quote')) {
        mocks.quote(JSON.parse(String(init?.body)));
        return answer(200, { quote: { total: 100 } });
      }
      if (init?.method === 'POST') return mocks.start((init.headers as Record<string, string>)['Idempotency-Key'], JSON.parse(String(init.body)));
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

  it('offers an end frame once there is a start frame, and films from one to the other', async () => {
    await open();
    expect(screen.queryByLabelText('Add an end frame')).not.toBeInTheDocument();
    choose('Add a picture', 'start.png');
    choose('Add an end frame', 'end.png');
    expect(screen.getByAltText('Your start frame')).toHaveAttribute('src', 'blob:start.png');
    expect(screen.getByAltText('Your end frame')).toHaveAttribute('src', 'blob:end.png');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Make it · 100 credits' })).toBeEnabled());
    await make(async () => answer(200, { run: RUN }));
    expect(mocks.start.mock.calls[0][1]).toMatchObject({
      startFrame: { url: 'https://cdn.test/start.png', storagePath: 'user-1/start.png' },
      endFrame: { url: 'https://cdn.test/end.png', storagePath: 'user-1/end.png' },
    });
    // The scene that started leaves the box, and its pictures with it.
    expect(screen.queryByAltText('Your start frame')).not.toBeInTheDocument();
    choose('Add a picture', 'another.png');
    expect(screen.queryByAltText('Your end frame')).not.toBeInTheDocument();
  });

  it('holds the end frame back while there is no start frame to film from', async () => {
    await open();
    choose('Add a picture', 'start.png');
    choose('Add an end frame', 'end.png');
    fireEvent.click(screen.getByRole('button', { name: 'Remove the start frame' }));
    expect(screen.queryByAltText('Your end frame')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Make it · 100 credits' })).toBeEnabled());
    await make(async () => answer(409, { code: 'cost_changed', error: 'This scene now costs 120 credits.', costCredits: 120 }));
    expect(mocks.start.mock.calls[0][1]).not.toHaveProperty('endFrame');
    // Another start frame picked in its place: the end frame is where it was.
    choose('Add a picture', 'another.png');
    expect(screen.getByAltText('Your end frame')).toHaveAttribute('src', 'blob:end.png');
    fireEvent.click(screen.getByRole('button', { name: 'Remove the end frame' }));
    expect(screen.getByLabelText('Add an end frame')).toBeInTheDocument();
  });

  it('offers every length up to 45 seconds, and prices the one picked', async () => {
    await open();
    const lengths = within(screen.getByRole('radiogroup', { name: 'Length' })).getAllByRole('radio');
    expect(lengths.map((option) => option.textContent)).toEqual(['5', '10', '15', '30', '45']);
    expect(screen.getByRole('radio', { name: '10 seconds' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: '45 seconds' }));
    await waitFor(() => expect(mocks.quote).toHaveBeenLastCalledWith({ settings: { durationSeconds: 45, quality: '480p' }, hasStartFrame: false }));
  });

  it('ends the key on a refusal, and sells credits on the balance the server counted', async () => {
    await open();
    expect(await make(async () => answer(402, { code: 'INSUFFICIENT_CREDITS', error: 'Not enough.', costCredits: 100, remainingCredits: 50 }))).toBe('key-1');
    await waitFor(() => expect(mocks.openCreditTopUp).toHaveBeenCalledWith({ cost: 100, balance: 50 }));
    expect(await make(async () => answer(200, { run: RUN }))).toBe('key-2');
  });
});
