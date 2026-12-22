import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AnimeStudioClient from '@/components/templates/AnimeStudioClient';

const mocks = vi.hoisted(() => ({
  openCreditTopUp: vi.fn(),
  start: vi.fn(),
  quote: vi.fn(),
  upload: vi.fn(),
  keys: 0,
  /** Who the page is drawn for, and whose session a request goes out under. */
  auth: { session: null as { user: { id: string } } | null, credits: 500 },
  /** Another window's sign-in, which this page has not been told of. */
  sessionElsewhere: null as { user: { id: string } } | null,
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/components/AuthProvider', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/components/CreditTopUpSheet', () => ({ CreditTopUpHost: () => null }));
vi.mock('@/components/InlineMediaVideo', () => ({ default: () => null }));
vi.mock('@/components/templates/TemplatePrimitives', () => ({
  TemplatePageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/lib/credit-top-up', () => ({ openCreditTopUp: mocks.openCreditTopUp }));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: async () => {
        const session = mocks.sessionElsewhere ?? mocks.auth.session;
        return { data: { session: session && { ...session, access_token: 'token' } } };
      },
    },
  },
}));
vi.mock('@/lib/temporary-media-upload', () => ({ uploadMediaToTemporaryStorage: mocks.upload }));

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const RUN = { id: 'run-1', status: 'writing', idea: 'a ronin vs a mecha', settings: { durationSeconds: 10, quality: '480p' }, quotedCredits: 100 };

const signIn = (id: string | null) => { mocks.auth = { session: id ? { user: { id } } : null, credits: 500 }; };
const priced = () => waitFor(() => expect(screen.getByRole('button', { name: 'Make it · 100 credits' })).toBeEnabled());
async function open() {
  const page = render(<AnimeStudioClient />);
  fireEvent.change(screen.getByLabelText('Your idea'), { target: { value: 'a ronin vs a mecha' } });
  await priced();
  return page;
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

/** Everything a scene is made from, as a person finds it on the page. */
const box = () => [
  screen.getByLabelText('Your idea'),
  ...screen.queryAllByRole('button', { name: /^Remove the/ }),
  ...screen.queryAllByLabelText(/^Add an? /),
  ...screen.getAllByRole('radio'),
];

describe('Anime Studio on the web', () => {
  const released = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.keys = 0;
    mocks.sessionElsewhere = null;
    signIn('user-1');
    mocks.upload.mockImplementation(async (file: File) => ({ signedUrl: `https://cdn.test/${file.name}`, storagePath: `user-1/${file.name}` }));
    // jsdom draws no pictures, so it makes no addresses for them.
    URL.createObjectURL = (file) => `blob:${(file as File).name}`;
    URL.revokeObjectURL = released;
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

  // The scene that comes back is the one first sent, at its price: nothing changed since may be lost with it.
  it('holds what a lost start was sent with until it is sent again', async () => {
    await open();
    choose('Add a picture', 'start.png');
    await priced();
    for (const field of box()) expect(field).toBeEnabled();
    await make(() => Promise.reject(new TypeError('Failed to fetch')));
    expect(await screen.findByText(/No answer came back/)).toBeInTheDocument();
    for (const field of box()) expect(field).toBeDisabled();
    // Paused says nothing of the first press, so its scene is held still.
    await make(async () => answer(503, { code: 'ANIME_STUDIO_DISABLED', error: 'Anime Studio is paused for now.' }));
    for (const field of box()) expect(field).toBeDisabled();
    await make(async () => answer(200, { run: { ...RUN, status: 'succeeded' }, idempotentReplay: true }));
    expect(screen.getByLabelText('Your idea')).toHaveValue('');
    expect(screen.queryByAltText('Your start frame')).not.toBeInTheDocument();
    for (const field of box()) expect(field).toBeEnabled();
  });

  it('lets go of a lost start once the server says it started nothing', async () => {
    await open();
    await make(async () => answer(500, { error: 'Anime Studio could not answer just now.' }));
    for (const field of box()) expect(field).toBeDisabled();
    await make(async () => answer(409, { code: 'cost_changed', error: 'This scene now costs 120 credits.', costCredits: 120 }));
    for (const field of box()) expect(field).toBeEnabled();
    expect(screen.getByLabelText('Your idea')).toHaveValue('a ronin vs a mecha');
  });

  it('still sends a lost start again when the balance has since fallen below its price', async () => {
    const page = await open();
    await make(() => Promise.reject(new TypeError('Failed to fetch')));
    mocks.auth = { ...mocks.auth, credits: 40 };
    page.rerender(<AnimeStudioClient />);
    expect(await make(async () => answer(200, { run: RUN }))).toBe('key-1');
    expect(mocks.openCreditTopUp).not.toHaveBeenCalled();
  });

  it('starts nothing when a picture could not be uploaded, and keeps both for the next press', async () => {
    await open();
    choose('Add a picture', 'start.png');
    choose('Add an end frame', 'end.png');
    await priced();
    mocks.upload.mockImplementation(async (file: File) => {
      if (file.name === 'end.png') throw new Error('The upload stopped.');
      return { signedUrl: `https://cdn.test/${file.name}`, storagePath: `user-1/${file.name}` };
    });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Make it/ })); });
    expect(await screen.findByText('The upload stopped.')).toBeInTheDocument();
    expect(mocks.start).not.toHaveBeenCalled();
    expect(screen.getByAltText('Your start frame')).toBeInTheDocument();
    expect(screen.getByAltText('Your end frame')).toBeInTheDocument();
    for (const field of box()) expect(field).toBeEnabled();
    mocks.upload.mockImplementation(async (file: File) => ({ signedUrl: `https://cdn.test/${file.name}`, storagePath: `user-1/${file.name}` }));
    await make(async () => answer(200, { run: RUN }));
    expect(mocks.start.mock.calls[0][1]).toHaveProperty('endFrame.storagePath', 'user-1/end.png');
  });

  it('holds the box while its pictures go up, and uploads them for the account that pressed', async () => {
    await open();
    choose('Add a picture', 'start.png');
    choose('Add an end frame', 'end.png');
    await priced();
    mocks.upload.mockImplementation(() => new Promise(() => undefined));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Make it/ })); });
    expect(mocks.upload.mock.calls.map(([file, options]) => [(file as File).name, options])).toEqual([
      ['start.png', { userId: 'user-1' }], ['end.png', { userId: 'user-1' }],
    ]);
    for (const field of box()) expect(field).toBeDisabled();
  });

  it('starts nothing once another account has signed in, and shows it none of the last one\'s scene', async () => {
    const page = await open();
    choose('Add a picture', 'start.png');
    await priced();
    let uploaded = () => undefined as void;
    mocks.upload.mockImplementation((file: File) => new Promise((resolve) => {
      uploaded = () => resolve({ signedUrl: `https://cdn.test/${file.name}`, storagePath: `user-1/${file.name}` });
    }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Make it/ })); });
    signIn('user-2');
    page.rerender(<AnimeStudioClient />);
    await act(async () => { uploaded(); });
    expect(mocks.start).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Your idea')).toHaveValue('');
    expect(screen.queryByAltText('Your start frame')).not.toBeInTheDocument();
    for (const field of box()) expect(field).toBeEnabled();
  });

  it('says so, and lets go of the box, when another window signed someone else in', async () => {
    await open();
    mocks.sessionElsewhere = { user: { id: 'user-2' } };
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Make it/ })); });
    expect(await screen.findByText(/Another account has signed in on this browser/)).toBeInTheDocument();
    expect(mocks.start).not.toHaveBeenCalled();
    for (const field of box()) expect(field).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Make it · 100 credits' })).toBeEnabled();
  });

  it('takes the last account\'s idea and pictures with it when it signs out', async () => {
    const page = await open();
    choose('Add a picture', 'start.png');
    signIn(null);
    page.rerender(<AnimeStudioClient />);
    expect(screen.getByLabelText('Your idea')).toHaveValue('');
    expect(screen.queryByAltText('Your start frame')).not.toBeInTheDocument();
  });

  it('keeps an idea typed before signing in', async () => {
    signIn(null);
    const page = render(<AnimeStudioClient />);
    fireEvent.change(screen.getByLabelText('Your idea'), { target: { value: 'a ronin vs a mecha' } });
    signIn('user-1');
    page.rerender(<AnimeStudioClient />);
    await priced();
    expect(screen.getByLabelText('Your idea')).toHaveValue('a ronin vs a mecha');
  });

  it('asks the price again with a start frame, and lets go of each picture\'s address once it is out of the box', async () => {
    const page = await open();
    choose('Add a picture', 'start.png');
    await waitFor(() => expect(mocks.quote).toHaveBeenLastCalledWith({ settings: { durationSeconds: 10, quality: '480p' }, hasStartFrame: true }));
    choose('Add an end frame', 'end.png');
    expect(released).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove the end frame' }));
    expect(released.mock.calls).toEqual([['blob:end.png']]);
    page.unmount();
    expect(released.mock.calls).toEqual([['blob:end.png'], ['blob:start.png']]);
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
