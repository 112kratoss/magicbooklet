import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AddPicture, ChosenPicture, StudioIdeaField, StudioTemplatePage, useChosenPicture, useStudioPageKey } from '@/components/templates/StudioTemplatePage';
import { useStudioRun } from '@/components/templates/useStudioRun';
import { SEEDANCE_PREVIEW_WORDS } from '../../ugc-mobile/lib/seedance-preview/seedance-preview';
import { EDIT_IF_REFUSED_LABEL } from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';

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
function Portraits({ off }: { off?: boolean }) {
  const [words, setWords] = useState('');
  const [picture, choosePicture] = useChosenPicture();
  const studio = useStudioRun({
    template: 'portraits',
    returnUrl: '/templates/portraits',
    quote: { pictureCount: picture ? 1 : 0 },
    words,
    ready: picture !== null || words.trim().length > 0,
    pictures: picture ? [picture.file] : [],
    given: (pictures) => ({ idea: words, pictures }),
    onStarted: () => {
      setWords('');
      choosePicture(null);
    },
  });
  return (
    <StudioTemplatePage name="Portraits" tagline="A face in, a portrait out." studio={studio} off={off}>
      <StudioIdeaField id="portraits-who" label="Who" placeholder="A sailor" value={words} onChange={setWords} />
      {picture
        ? <ChosenPicture name="picture" src={picture.preview} aspectRatio="1 / 1" onRemove={() => choosePicture(null)} />
        : <AddPicture label="Add a picture" onPick={choosePicture} className="inline-flex" />}
    </StudioTemplatePage>
  );
}
function PortraitsPage({ off }: { off?: boolean }) {
  return <Portraits key={useStudioPageKey()} off={off} />;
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

  it('makes nothing new once switched off, and still opens the scenes made before (owner, 2026-12-31)', async () => {
    mocks.answers['GET /api/anime-studio/runs'] = { runs: [{ ...RUN, status: 'succeeded', stageLabel: 'Done', video: { generationId: 'g', url: 'https://cdn.test/clip.mp4' } }] };
    render(<PortraitsPage off />);
    expect(screen.getByText('Portraits is not available right now')).toBeInTheDocument();
    expect(screen.queryByLabelText('Who')).toBeNull();
    expect(screen.queryByRole('button', { name: /Make it/ })).toBeNull();
    expect(screen.queryByText('Your clip shows here while it is made.')).toBeNull();

    fireEvent.click(await screen.findByRole('button', { name: /Done/ }));
    expect(await screen.findByTestId('clip')).toHaveAttribute('data-src', 'https://cdn.test/clip.mp4');
    expect(screen.getByText('The scenes you made are still here.')).toBeInTheDocument();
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

  it('takes words of any length, counts them near the limit and starts nothing over it', async () => {
    render(<PortraitsPage />);
    const field = screen.getByLabelText('Who');
    const type = (length: number) => fireEvent.change(field, { target: { value: 'x'.repeat(length) } });
    type(12_000);
    expect(field).not.toHaveAttribute('aria-describedby');
    type(19_850);
    expect(field).toHaveAccessibleDescription('19,850 of 20,000 characters');
    type(20_500);
    expect(field).toHaveValue('x'.repeat(20_500));
    expect(field).toHaveAccessibleDescription('Your text is 500 characters too long.');
    expect(field).toBeInvalid();
    const make = await screen.findByRole('button', { name: 'Make it · 100 credits' });
    expect(make).toBeDisabled();
    fireEvent.click(make);
    expect(asked('POST', '/api/anime-studio/runs')).toHaveLength(0);
    type(20_000);
    fireEvent.click(make);
    await waitFor(() => expect(asked('POST', '/api/anime-studio/runs')).toHaveLength(1));
  });

  it('keeps the tick box as the visitor left it before the page came alive', async () => {
    const container = document.createElement('div');
    container.innerHTML = renderToString(<PortraitsPage />);
    document.body.appendChild(container);
    container.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked = false;
    render(<PortraitsPage />, { container, hydrate: true });
    fireEvent.change(screen.getByLabelText('Who'), { target: { value: 'A sailor' } });
    expect(screen.getByRole('checkbox', { name: EDIT_IF_REFUSED_LABEL })).not.toBeChecked();
    const make = await screen.findByRole('button', { name: 'Make it · 100 credits' });
    await waitFor(() => expect(make).toBeEnabled());
    fireEvent.click(make);
    await waitFor(() => expect(asked('POST', '/api/anime-studio/runs')).toHaveLength(1));
    expect(last('POST', '/api/anime-studio/runs').body).toMatchObject({ editIfRefused: false });
  });

  it('makes a 480p clip final from the page it was made on, at the price shown, and says where it will be', async () => {
    const heard = vi.fn();
    window.addEventListener('credits_updated', heard);
    const preview = { model: 'kling-4.5-preview', createdAt: new Date().toISOString() };
    mocks.auth = { ...mocks.auth, session: { user: { id: 'user-1' }, access_token: 'token' } as never };
    mocks.answers['GET /api/anime-studio/runs'] = { runs: [{ ...RUN, status: 'succeeded', video: { generationId: 'g', url: 'https://cdn.test/clip.mp4', preview } }] };
    mocks.answers['GET /api/generations/g/finish'] = {
      generationId: 'g', state: 'open', closesAt: new Date(Date.now() + 86_400_000).toISOString(), options: [{ resolution: '1080p', label: '1080p', costCredits: 442 }],
    };
    mocks.answers['POST /api/generations/g/finish'] = { success: true, generationId: 'final' };
    render(<PortraitsPage />);
    fireEvent.click(await screen.findByRole('button', { name: /^Portraits/ }));
    fireEvent.click(await screen.findByRole('button', { name: /442/ }));
    await waitFor(() => expect(asked('POST', '/api/generations/g/finish')).toHaveLength(1));
    expect(last('POST', '/api/generations/g/finish').body).toEqual({ resolution: '1080p', expectedCostCredits: 442 });
    expect(await screen.findByText(SEEDANCE_PREVIEW_WORDS.started)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /442/ })).not.toBeInTheDocument();
    expect(heard).toHaveBeenCalledTimes(1);
    window.removeEventListener('credits_updated', heard);
  });

  it('tells what is being done as it happens, with the time since the start, until there is a clip', async () => {
    const createdAt = new Date(Date.now() - 62_000).toISOString();
    const update = (seconds: number, text: string) => ({ at: new Date(Date.parse(createdAt) + seconds * 1000).toISOString(), text });
    const updates = [update(0, 'Got your picture.'), update(61, 'Drawing the first frame.')];
    mocks.answers['GET /api/anime-studio/runs'] = { runs: [{ ...RUN, createdAt, updates }] };
    const { unmount } = render(<PortraitsPage />);
    await screen.findByText('Drawing the first frame.');
    expect(screen.getAllByRole('listitem').slice(0, 2).map((item) => item.textContent)).toEqual(['0:00Got your picture.', '1:01Drawing the first frame.']);
    // The running clock is for the eye alone: the panel around it reads out what changes in it.
    expect(screen.getByText(/^1:0\d$/, { selector: '[aria-hidden]' })).toBeInTheDocument();
    unmount();

    mocks.answers['GET /api/anime-studio/runs'] = { runs: [{ ...RUN, createdAt, status: 'failed', failureMessage: 'It stopped. Try again.', updates }] };
    render(<PortraitsPage />);
    fireEvent.click(await screen.findByRole('button', { name: /could not be made/ }));
    expect(screen.getByText('Got your picture.')).toBeInTheDocument();
    expect(screen.queryByText(/^\d+:\d\d$/, { selector: '[aria-hidden]' })).not.toBeInTheDocument();
  });

  it('shows each picture and clip with the step that made it, what it charged, and more for whoever opens it', async () => {
    const at = new Date().toISOString();
    const clip = (id: string) => ({ at, text: `Clip ${id} is ready.`, credits: 40, media: { kind: 'video', generationId: id, url: `https://cdn.test/${id}.mp4` } });
    const updates = [
      { at, text: 'The script is ready.', credits: 2, details: [{ label: 'What they say', text: 'A: くらえ！ (Take this!)' }] },
      { at, text: 'The first frame is ready.', credits: 10, media: { kind: 'image', generationId: 'f', url: 'https://cdn.test/f.png' } },
      clip('one'), clip('two'),
    ];
    const run = { ...RUN, createdAt: at, quotedCredits: 189, frame: { generationId: 'f', url: 'https://cdn.test/f.png' }, updates };
    mocks.answers['GET /api/anime-studio/runs'] = { runs: [run] };
    const { unmount } = render(<PortraitsPage />);
    // Each once: the frame is not drawn on the panel as well.
    expect(await screen.findAllByAltText('The first frame')).toHaveLength(1);
    const clips = () => screen.getAllByTestId('clip').map((video) => video.dataset.src);
    expect(clips()).toEqual(['https://cdn.test/one.mp4', 'https://cdn.test/two.mp4']);
    expect(screen.getByText('92 of 189 credits used so far')).toBeInTheDocument();
    const script = screen.getByText('The script is ready.').closest('details')!;
    expect(script).toHaveTextContent('2 credits');
    expect(script.open).toBe(false);
    fireEvent.click(screen.getByText('The script is ready.'));
    expect(script.open).toBe(true);
    expect(within(script).getByText('A: くらえ！ (Take this!)')).toBeInTheDocument();
    unmount();

    // Finished, the clip is the panel's own, and its steps wait behind one line.
    mocks.answers['GET /api/anime-studio/runs'] = { runs: [{ ...run, status: 'succeeded', video: { generationId: 'two', url: 'https://cdn.test/two.mp4' } }] };
    render(<PortraitsPage />);
    fireEvent.click(await screen.findByRole('button', { name: /Ready|Portraits/ }));
    expect(clips()).toEqual(['https://cdn.test/two.mp4', 'https://cdn.test/one.mp4']);
    const made = screen.getByText('How it was made').closest('details')!;
    expect(made.open).toBe(false);
    expect(made).toHaveTextContent('92 credits used');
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
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('edits a refused scene unless the person takes the tick off (owner, 2026-12-27)', async () => {
    render(<PortraitsPage />);
    const box = screen.getByRole('checkbox', { name: EDIT_IF_REFUSED_LABEL });
    expect(box).toBeChecked();
    expect(document.body).not.toHaveTextContent(/\bfree\b|no extra cost|one price/i);
    await act(async () => { fireEvent.click(box); });
    expect(box).not.toBeChecked();
    fireEvent.change(screen.getByLabelText('Who'), { target: { value: 'A sailor' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Make it · 100 credits' })).toBeEnabled());
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Make it/ })); });
    await waitFor(() => expect(asked('POST', '/api/anime-studio/runs')).toHaveLength(1));
    expect(last('POST', '/api/anime-studio/runs').body).toMatchObject({ editIfRefused: false });
  });

  it('asks a signed-out person to sign in, and brings them back to its own page', async () => {
    mocks.auth = { session: null, credits: 0 };
    render(<PortraitsPage />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Sign in to make it' })); });
    expect(mocks.push).toHaveBeenCalledWith('/login?returnUrl=%2Ftemplates%2Fportraits');
    expect(mocks.requests).toEqual([]);
  });
});
