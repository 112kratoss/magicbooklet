import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AddPicture, ChosenPicture, StudioIdeaField, StudioTemplatePage, useChosenPicture, useStudioPageKey } from '@/components/templates/StudioTemplatePage';
import { useStudioRun } from '@/components/templates/useStudioRun';

/**
 * A template other than Anime Studio on the parts both share (`useStudioRun.ts`,
 * `StudioTemplatePage.tsx`). What starting and following a scene does for every template is held by
 * `anime-studio-client.test.tsx`; here is what a template of its own changes.
 */
const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  requests: [] as { method: string; url: string; body: unknown }[],
  answers: {} as Record<string, unknown>,
  statuses: {} as Record<string, number>,
  auth: { session: { user: { id: 'user-1' } } as { user: { id: string } } | null, credits: 500 },
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/components/AuthProvider', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/components/CreditTopUpSheet', () => ({ CreditTopUpHost: () => null }));
vi.mock('@/components/InlineMediaVideo', () => ({ default: ({ src }: { src: string }) => <div data-testid="clip" data-src={src} /> }));
vi.mock('@/components/templates/TemplatePrimitives', () => ({
  TemplatePageShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/lib/credit-top-up', () => ({ openCreditTopUp: vi.fn() }));
vi.mock('@/lib/supabase', () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: mocks.auth.session && { ...mocks.auth.session, access_token: 'token' } } }) } },
}));
vi.mock('@/lib/temporary-media-upload', () => ({
  uploadMediaToTemporaryStorage: async (file: File) => ({ signedUrl: `https://cdn.test/${file.name}`, storagePath: `user-1/${file.name}` }),
}));

/** Takes a picture, words, or both, and draws its scenes tall. */
function Portraits() {
  const [words, setWords] = useState('');
  const [picture, choosePicture] = useChosenPicture();
  const studio = useStudioRun({
    template: 'portraits',
    returnUrl: '/templates/portraits',
    quote: { pictureCount: picture ? 1 : 0 },
    ready: picture !== null || words.trim().length > 0,
    pictures: picture ? [picture.file] : [],
    given: (pictures) => ({ idea: words, pictures }),
    onStarted: () => {
      setWords('');
      choosePicture(null);
    },
  });
  return (
    <StudioTemplatePage name="Portraits" tagline="A face in, a portrait out." studio={studio}>
      <StudioIdeaField id="portraits-who" label="Who" placeholder="A sailor" value={words} onChange={setWords} />
      {picture
        ? <ChosenPicture name="picture" src={picture.preview} aspectRatio="1 / 1" onRemove={() => choosePicture(null)} />
        : <AddPicture label="Add a picture" onPick={choosePicture} className="inline-flex" />}
    </StudioTemplatePage>
  );
}
function PortraitsPage() {
  return <Portraits key={useStudioPageKey()} />;
}

const RUN = {
  id: 'run-1', template: 'portraits', aspectRatio: '9:16', status: 'filming', idea: '', settings: { durationSeconds: 10, quality: '480p' }, quotedCredits: 100,
};
const asked = (method: string, path: string) => mocks.requests.filter((request) => request.method === method && request.url.split('?')[0] === path);
const last = (method: string, path: string) => asked(method, path).at(-1)!;

describe('a template on the studio page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requests = [];
    mocks.statuses = {};
    mocks.answers = {
      'POST /api/anime-studio/quote': { quote: { total: 100 } },
      'GET /api/anime-studio/runs': { runs: [] },
      'POST /api/anime-studio/runs': { run: RUN },
    };
    mocks.auth = { session: { user: { id: 'user-1' } }, credits: 500 };
    URL.createObjectURL = (file) => `blob:${(file as File).name}`;
    URL.revokeObjectURL = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      mocks.requests.push({ method, url, body: init.body ? JSON.parse(String(init.body)) : undefined });
      const route = `${method} ${url.split('?')[0]}`;
      if (mocks.statuses[route] === 0) throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify(mocks.answers[route] ?? {}), { status: mocks.statuses[route] ?? 200 });
    }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('names the template in every request it makes, and prices what was given', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    render(<PortraitsPage />);
    await waitFor(() => expect(last('POST', '/api/anime-studio/quote').body).toMatchObject({ pictureCount: 0 }));
    fireEvent.change(screen.getByLabelText('Add a picture'), { target: { files: [new File(['picture'], 'face.png', { type: 'image/png' })] } });
    await waitFor(() => expect(last('POST', '/api/anime-studio/quote').body).toMatchObject({ pictureCount: 1 }));
    expect(last('POST', '/api/anime-studio/quote').body).not.toHaveProperty('hasStartFrame');

    // A picture alone is enough here, and goes as a picture to draw from and not as a frame.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Make it · 100 credits' })).toBeEnabled());
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Make it/ })); });
    await waitFor(() => expect(asked('POST', '/api/anime-studio/runs')).toHaveLength(1));
    expect(last('POST', '/api/anime-studio/runs').body).toMatchObject({ idea: '', pictures: [{ url: 'https://cdn.test/face.png', storagePath: 'user-1/face.png' }] });
    expect(last('POST', '/api/anime-studio/runs').body).not.toHaveProperty('startFrame');
    expect(screen.queryByAltText('Your picture')).not.toBeInTheDocument();

    mocks.answers['GET /api/anime-studio/runs/run-1'] = { run: { ...RUN, status: 'needs_credits' } };
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    mocks.answers['POST /api/anime-studio/runs/run-1/resume'] = { run: RUN };
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Continue' })); });

    expect(asked('POST', '/api/anime-studio/runs/run-1/resume')).toHaveLength(1);
    expect(mocks.requests.length).toBeGreaterThanOrEqual(6);
    for (const { url } of mocks.requests) expect(url).toMatch(/\?template=portraits$/);
  });

  it('draws a tall scene whole, and calls one with no words and no title by the template\'s name', async () => {
    mocks.answers['GET /api/anime-studio/runs'] = { runs: [{ ...RUN, status: 'succeeded', video: { generationId: 'g', url: 'https://cdn.test/clip.mp4' } }] };
    render(<PortraitsPage />);
    expect(await screen.findByRole('heading', { name: 'Your scenes' })).toHaveAttribute('id', 'portraits-recent');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Portraits/ })); });
    expect(screen.getByRole('heading', { level: 2, name: 'Portraits' })).toBeInTheDocument();
    const frame = screen.getByTestId('clip').parentElement!;
    expect(frame.style.aspectRatio).toBe('9 / 16');
    expect(frame).toHaveClass('max-w-xs');
  });

  it('says why a scene could not be made in the title, and what to do about it under it', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    mocks.answers['GET /api/anime-studio/runs'] = { runs: [RUN] };
    render(<PortraitsPage />);
    await screen.findByRole('heading', { level: 2, name: 'Portraits' });
    mocks.answers['GET /api/anime-studio/runs/run-1'] = { run: { ...RUN, status: 'failed', failureMessage: 'There is nobody in this picture. Try another one. Nothing was charged.' } };
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(within(screen.getByRole('alert')).getByRole('heading')).toHaveTextContent(/^There is nobody in this picture$/);
    expect(screen.getByRole('alert')).toHaveTextContent('Try another one. Nothing was charged.');
  });

  it('says why there is no price, and asks for it again when told to', async () => {
    const quote = 'POST /api/anime-studio/quote';
    const priced = mocks.answers[quote];
    mocks.answers[quote] = { code: 'ANIME_STUDIO_DISABLED', error: 'Portraits is paused for now.' };
    mocks.statuses[quote] = 503;
    render(<PortraitsPage />);
    await screen.findByRole('button', { name: 'Get the price again' });
    expect(screen.getByRole('status')).toHaveTextContent('Portraits is paused for now.');
    expect(screen.queryByRole('button', { name: /Make it/ })).not.toBeInTheDocument();

    // The next failure is another: nothing of the server's is shown that is not a pause's own words.
    for (const [status, answer] of [[0, {}], [500, { error: 'Internal: relation missing' }], [200, {}]] as const) {
      mocks.statuses[quote] = status;
      mocks.answers[quote] = answer;
      const before = asked('POST', '/api/anime-studio/quote').length;
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Get the price again' })); });
      await waitFor(() => expect(asked('POST', '/api/anime-studio/quote').length).toBe(before + 1));
      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('The price could not be worked out.'));
    }

    mocks.statuses[quote] = 200;
    mocks.answers[quote] = priced;
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Get the price again' })); });
    expect(await screen.findByRole('button', { name: 'Make it · 100 credits' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/^One price for the whole scene/);
  });

  it('asks a signed-out person to sign in, and brings them back to its own page', async () => {
    mocks.auth = { session: null, credits: 0 };
    render(<PortraitsPage />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sign in to make it' })); });
    expect(mocks.push).toHaveBeenCalledWith('/login?returnUrl=%2Ftemplates%2Fportraits');
    expect(mocks.requests).toEqual([]);
  });
});
