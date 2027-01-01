import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import MangaToAnimeClient from '@/components/templates/MangaToAnimeClient';
import { MANGA_LANGUAGE_HINT, MANGA_PAGES_HINT } from '../../ugc-mobile/lib/manga-to-anime-policy/manga-to-anime-policy';

/** What Manga to anime's own box does; the run around it is `studio-template-page.test.tsx`'s. */
const mocks = vi.hoisted(() => ({ requests: [] as { url: string; body: Record<string, unknown> | null }[] }));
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
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'token', user: { id: 'user-1' } } } }) } } }));
vi.mock('@/lib/temporary-media-upload', () => ({
  uploadMediaToTemporaryStorage: async (file: File) => ({ signedUrl: `https://cdn.test/${file.name}`, storagePath: `user-1/${file.name}` }),
}));

const RUN = { id: 'run-1', template: 'manga-to-anime', aspectRatio: '3:4', status: 'writing', idea: '', settings: { durationSeconds: 10, quality: '480p' }, quotedCredits: 100 };
const make = () => screen.getByRole('button', { name: /^Make it/ });
const priced = () => waitFor(() => expect(make()).toHaveTextContent('100 credits'));
const file = (name: string) => new File(['x'], name, { type: 'image/png' });
const addPages = (...names: string[]) => fireEvent.change(screen.getByLabelText('Add pages'), { target: { files: names.map(file) } });
const shown = () => within(screen.getByRole('list', { name: 'Your pages' })).queryAllByRole('img').map((image) => image.getAttribute('src'));
async function started() {
  await act(async () => { fireEvent.click(make()); });
  await waitFor(() => expect(mocks.requests.some(({ body }) => body?.idempotencyKey)).toBe(true));
  return mocks.requests.find(({ body }) => body?.idempotencyKey)!;
}

describe('Manga to anime on the web', () => {
  beforeEach(() => {
    mocks.requests = [];
    URL.createObjectURL = (picked) => `blob:${(picked as File).name}`;
    URL.revokeObjectURL = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
      mocks.requests.push({ url, body: init.body ? JSON.parse(String(init.body)) : null });
      const body = url.includes('/quote') ? { quote: { total: 100 } } : init.method === 'POST' ? { run: RUN } : { runs: [] };
      return new Response(JSON.stringify(body), { status: 200 });
    }));
    render(<MangaToAnimeClient />);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('asks for a page, and makes one from pages alone, in the order their names count up', async () => {
    await priced();
    expect(make()).toBeDisabled();
    expect(screen.getByText(MANGA_PAGES_HINT)).toBeInTheDocument();
    addPages('page-10.png', 'page-2.png');
    expect(shown()).toEqual(['blob:page-2.png', 'blob:page-10.png']);
    expect(screen.getByText(MANGA_PAGES_HINT)).toBeInTheDocument();
    await waitFor(() => expect(mocks.requests.at(-1)?.body).toMatchObject({ pictureCount: 2 }));
    const { url, body } = await started();
    expect(url).toBe('/api/anime-studio/runs?template=manga-to-anime');
    expect(body).toMatchObject({
      idea: '',
      look: 'film-3d',
      language: 'ja',
      pictures: [{ url: 'https://cdn.test/page-2.png', storagePath: 'user-1/page-2.png' }, { url: 'https://cdn.test/page-10.png', storagePath: 'user-1/page-10.png' }],
    });
    // The box is emptied for the next scene, and the pictures' addresses let go of.
    await waitFor(() => expect(shown()).toEqual([]));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:page-10.png');
  });

  it('sends the note with the pages', async () => {
    addPages('one.png');
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: ' The girl with the sword is the hero. ' } });
    await priced();
    expect((await started()).body).toMatchObject({ idea: 'The girl with the sword is the hero.' });
  });

  it('opens on the 3D film, shows a picture of each look, and makes the scene in the one picked', async () => {
    const looks = within(screen.getByRole('radiogroup', { name: 'Choose a style' }));
    expect(looks.getAllByRole('radio').map((look) => [look.getAttribute('value'), (look as HTMLInputElement).checked])).toEqual([['film-3d', true], ['anime', false]]);
    expect(screen.getByRole('radiogroup', { name: 'Choose a style' }).querySelectorAll('img')).toHaveLength(2);
    addPages('one.png');
    await priced();
    fireEvent.click(looks.getByRole('radio', { name: 'Anime' }));
    expect(looks.getByRole('radio', { name: 'Anime' })).toBeChecked();
    expect((await started()).body).toMatchObject({ look: 'anime' });
    // The next scene opens on what this one was made in.
    await waitFor(() => expect(shown()).toEqual([]));
    expect(looks.getByRole('radio', { name: 'Anime' })).toBeChecked();
  });

  it('opens on Japanese, and has the scene spoken in the language picked', async () => {
    const list = screen.getByRole('combobox', { name: 'Spoken language' });
    expect(list).toHaveDisplayValue('Japanese');
    expect(list).toHaveAccessibleDescription(MANGA_LANGUAGE_HINT);
    addPages('one.png');
    await priced();
    fireEvent.change(list, { target: { value: 'es' } });
    expect(list).toHaveDisplayValue('Spanish');
    expect((await started()).body).toMatchObject({ language: 'es' });
    await waitFor(() => expect(shown()).toEqual([]));
    expect(list).toHaveDisplayValue('Spanish');
  });

  it('keeps four pages, says which were left out, and stops offering more', () => {
    addPages('1.png', '2.png', '3.png');
    addPages('4.png', '5.png', '6.png');
    expect(shown()).toEqual(['blob:1.png', 'blob:2.png', 'blob:3.png', 'blob:4.png']);
    expect(screen.getByText('A clip takes 4 pages. The last 2 were left out.')).toHaveAttribute('role', 'status');
    expect(screen.queryByLabelText('Add pages')).not.toBeInTheDocument();
  });

  it('moves a page, and takes one out', () => {
    addPages('a.png', 'b.png', 'c.png');
    expect(screen.getByRole('button', { name: 'Move page 1 earlier' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move page 3 later' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Move page 3 earlier' }));
    expect(shown()).toEqual(['blob:a.png', 'blob:c.png', 'blob:b.png']);
    fireEvent.click(screen.getByRole('button', { name: 'Remove page 1' }));
    expect(shown()).toEqual(['blob:c.png', 'blob:b.png']);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:a.png');
    expect(screen.getByRole('img', { name: 'Page 1' })).toHaveAttribute('src', 'blob:c.png');
  });
});
