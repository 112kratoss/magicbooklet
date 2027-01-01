import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ComponentPropsWithoutRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/link', () => ({ default: (props: ComponentPropsWithoutRef<'a'>) => <a {...props} /> }));

import { MediaThumb } from '@/app/admin/(console)/MediaThumb';
import type { AdminThumb } from '@/lib/admin-media-service';

const ID = '30000000-0000-4000-8000-000000000003';
const COVERED: AdminThumb = { state: 'covered', kind: 'image', url: null, blur: 'data:image/png;base64,AAAA' };
const SHOWN: AdminThumb = { state: 'shown', kind: 'image', url: 'https://media.example/thumb.webp', blur: null };

const fetchMock = vi.fn();

function answer(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body };
}

function opened(overrides: Record<string, unknown> = {}) {
  return {
    subject: 'generation', id: ID, ownerUserId: 'u1', owner: { id: 'u1', displayName: 'Mira', username: 'mira' },
    title: null, text: 'A cat learning kung fu', model: 'Nano Banana', status: 'succeeded', errorMessage: null,
    createdAt: '2026-12-20T10:00:00.000Z', recorded: true, hasFile: true,
    media: [{ kind: 'image', url: 'https://signed.example/full.png', poster: null }],
    ...overrides,
  };
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a picture in a console list', () => {
  it('asks for a covered one only when it is pressed, and says the look was recorded', async () => {
    fetchMock.mockResolvedValue(answer(opened()));
    render(<MediaThumb subject="generation" id={ID} thumb={COVERED} label="Image from Nano Banana" />);

    const button = screen.getByRole('button', { name: 'Open Image from Nano Banana. Not on show, so opening it is recorded' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(document.body.innerHTML).not.toContain('signed.example');

    fireEvent.click(button);

    expect(await screen.findByAltText('Image from Nano Banana, item 1')).toHaveAttribute('src', 'https://signed.example/full.png');
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/api/admin/media/open', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ subject: 'generation', id: ID }),
    }));
    expect(screen.getByText('A cat learning kung fu')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Mira' })).toHaveAttribute('href', '/admin/users/u1');
    expect(screen.getByText(/recorded in Operator activity/)).toBeInTheDocument();
  });

  it('forgets what it opened when it closes, and records a second look', async () => {
    fetchMock.mockResolvedValue(answer(opened()));
    render(<MediaThumb subject="generation" id={ID} thumb={COVERED} label="Image" />);
    const button = screen.getByRole('button', { name: /^Open Image/ });

    fireEvent.click(button);
    await screen.findByText('A cat learning kung fu');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.body.innerHTML).not.toMatch(/signed\.example|kung fu/);

    fireEvent.click(button);
    await screen.findByText('A cat learning kung fu');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('draws a public one, and does not call it recorded', async () => {
    fetchMock.mockResolvedValue(answer(opened({ recorded: false })));
    const { container } = render(<MediaThumb subject="post" id={ID} thumb={SHOWN} label="Kung fu cats" />);

    expect(container.querySelector('img')).toHaveAttribute('src', 'https://media.example/thumb.webp');
    fireEvent.click(screen.getByRole('button', { name: 'Open Kung fu cats' }));
    await screen.findByText('A cat learning kung fu');
    expect(screen.queryByText(/recorded in Operator activity/)).toBeNull();
  });

  it('opens a failed run on its prompt and its reason', async () => {
    fetchMock.mockResolvedValue(answer(opened({ status: 'failed', media: [], errorMessage: 'Refused by the provider' })));
    render(<MediaThumb subject="generation" id={ID} thumb={{ ...COVERED, kind: null, blur: null }} label="Video from Kling 4.5" />);

    fireEvent.click(screen.getByRole('button', { name: /^Open Video/ }));

    expect(await screen.findByText('This run failed, so it made no file.')).toBeInTheDocument();
    expect(screen.getByText('Refused by the provider')).toBeInTheDocument();
    expect(screen.getByText('A cat learning kung fu')).toBeInTheDocument();
  });

  it('opens a post of text on its words, with no word of a missing file', async () => {
    fetchMock.mockResolvedValue(answer(opened({ subject: 'post', title: 'My guide', text: 'Step one', media: [], hasFile: false, recorded: false })));
    render(<MediaThumb subject="post" id={ID} thumb={{ ...SHOWN, kind: 'text', url: null }} label="My guide" />);

    fireEvent.click(screen.getByRole('button', { name: 'Open My guide' }));

    expect(await screen.findByText('Step one')).toBeInTheDocument();
    expect(screen.queryByText(/no file|deleted/)).toBeNull();
  });

  // A private post without items opened on words alone, as if it had never held a picture.
  it('says why a post or a run that should have a file has none', async () => {
    const note = async (answered: Record<string, unknown>) => {
      fetchMock.mockResolvedValue(answer(opened({ media: [], ...answered })));
      render(<MediaThumb subject="post" id={ID} thumb={{ ...COVERED, kind: null, blur: null }} label="Private post" />);
      fireEvent.click(screen.getByRole('button', { name: /^Open Private post/ }));
      await screen.findByText('A cat learning kung fu');
      const said = screen.queryByText(/deleted or taken down|still being made/)?.textContent;
      cleanup();
      return said;
    };

    expect(await note({ subject: 'post', status: 'private' })).toBe('Its file was deleted or taken down.');
    expect(await note({ subject: 'generation', status: 'processing' })).toBe('It is still being made.');
  });

  it('says what went wrong and tries again', async () => {
    // The platform answers a timed-out function with an HTML page.
    fetchMock.mockResolvedValueOnce({ ok: false, status: 504, json: async () => { throw new SyntaxError('Unexpected token <'); } });
    fetchMock.mockResolvedValueOnce(answer({ error: 'It no longer exists.' }, 404));
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    fetchMock.mockResolvedValueOnce(answer(opened()));
    render(<MediaThumb subject="generation" id={ID} thumb={COVERED} label="Image" />);

    fireEvent.click(screen.getByRole('button', { name: /^Open Image/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not open it. Try again.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('It no longer exists.'));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Check your connection'));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('A cat learning kung fu')).toBeInTheDocument();
  });

  it('drops an answer that comes after it was closed', async () => {
    let resolve: (value: unknown) => void = () => undefined;
    fetchMock.mockReturnValue(new Promise((done) => { resolve = done; }));
    render(<MediaThumb subject="generation" id={ID} thumb={COVERED} label="Image" />);

    fireEvent.click(screen.getByRole('button', { name: /^Open Image/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Close' }));
    expect((fetchMock.mock.calls[0][1] as RequestInit).signal?.aborted).toBe(true);
    await act(async () => resolve(answer(opened())));

    expect(document.body.innerHTML).not.toContain('kung fu');
  });
});
