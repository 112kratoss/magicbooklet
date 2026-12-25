import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const push = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({ push: (href: string) => push(href) }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

import { AdminSearch } from '@/app/admin/AdminSearch';

const fetchMock = vi.fn();
const PEOPLE = {
  people: [
    { id: 'u1', title: 'Mira', detail: '@mira', href: '/admin/users/u1' },
    { id: 'u2', title: 'Miro', detail: '@miro', href: '/admin/users/u2' },
  ],
  posts: [{ id: 'p1', title: 'Miracle', detail: 'By Mira', href: '/admin/posts?q=p1' }],
  generations: [],
};

function answer(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body };
}

async function openAndType(term: string) {
  fireEvent.keyDown(window, { key: 'k', metaKey: true });
  const field = await screen.findByRole('combobox', { name: 'Search people, posts and generations' });
  fireEvent.change(field, { target: { value: term } });
  return field;
}

beforeEach(() => {
  push.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the console’s search from any page', () => {
  it('opens on ⌘K, Ctrl K or its button, and on no other K', () => {
    render(<AdminSearch />);
    fireEvent.keyDown(window, { key: 'k' });
    fireEvent.keyDown(window, { key: 'k', metaKey: true, shiftKey: true });
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.keyDown(window, { key: 'K', ctrlKey: true });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    cleanup();

    render(<AdminSearch />);
    fireEvent.click(screen.getByRole('button', { name: /Search/ }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('asks once the typing pauses, for the words alone, and not in the address', async () => {
    fetchMock.mockResolvedValue(answer(PEOPLE));
    render(<AdminSearch />);
    const field = await openAndType('m');
    fireEvent.change(field, { target: { value: 'mi' } });
    fireEvent.change(field, { target: { value: ' mir ' } });

    expect(await screen.findAllByRole('option')).toHaveLength(3);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/api/admin/search', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ term: 'mir' }),
    }));
    expect(within(screen.getByRole('group', { name: 'People' })).getAllByRole('option')).toHaveLength(2);
    expect(screen.queryByRole('group', { name: 'Generations' })).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('3 results');
  });

  it('goes with the arrow keys and Enter, round the ends', async () => {
    fetchMock.mockResolvedValue(answer(PEOPLE));
    render(<AdminSearch />);
    const field = await openAndType('mir');
    await screen.findAllByRole('option');
    expect(field).toHaveAttribute('aria-activedescendant', 'admin-search-u1');

    fireEvent.keyDown(field, { key: 'ArrowUp' });
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent('Miracle');
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(field, { key: 'ArrowDown' });
    fireEvent.keyDown(field, { key: 'Enter' });

    expect(push).toHaveBeenCalledExactlyOnceWith('/admin/users/u2');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  const ZED = { people: [{ id: 'u9', title: 'Zed', detail: '', href: '/admin/users/u9' }], posts: [], generations: [] };

  /** Finds "mir", then types over it with "zed" and leaves that answer on its way. */
  async function typeAhead() {
    fetchMock.mockResolvedValueOnce(answer(PEOPLE));
    render(<AdminSearch />);
    const field = await openAndType('mir');
    await screen.findAllByRole('option');

    let resolve: (value: unknown) => void = () => undefined;
    fetchMock.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    fireEvent.change(field, { target: { value: 'zed' } });
    const sent = () => waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    return { field, sent, arrive: async (body: unknown) => {
      await sent();
      await act(async () => resolve(answer(body)));
    } };
  }

  // Someone who types a name and presses Enter is quicker than the answer: the key used to be lost.
  it('takes one Enter, pressed before the answer to the words on screen has come', async () => {
    const { field, arrive } = await typeAhead();
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(push).not.toHaveBeenCalled();

    await arrive(ZED);
    expect(push).toHaveBeenCalledExactlyOnceWith('/admin/users/u9');
  });

  it('forgets an early Enter once more is typed, or when nothing was found', async () => {
    const { field, sent, arrive } = await typeAhead();
    fireEvent.keyDown(field, { key: 'Enter' });
    await sent();
    fetchMock.mockResolvedValue(answer(ZED));
    fireEvent.change(field, { target: { value: 'zed a' } });
    // The answer to the words before is dropped, Enter or not.
    await act(async () => arrive(PEOPLE));
    await screen.findByRole('option', { name: /Zed/ });
    expect(push).not.toHaveBeenCalled();
    cleanup();

    fetchMock.mockReset();
    const second = await typeAhead();
    fireEvent.keyDown(second.field, { key: 'Enter' });
    await second.arrive({ people: [], posts: [], generations: [] });
    expect(push).not.toHaveBeenCalled();

    fetchMock.mockResolvedValue(answer(ZED));
    fireEvent.change(second.field, { target: { value: 'zed b' } });
    await screen.findByRole('option', { name: /Zed/ });
    expect(push).not.toHaveBeenCalled();
  });

  // "Search failed. Try again." and nothing to try it with: Enter did nothing.
  it('asks again on Enter after a failure, and opens what it finds', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    render(<AdminSearch />);
    const field = await openAndType('zed');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Search failed.'));

    fetchMock.mockResolvedValue(answer(ZED));
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(screen.getByRole('status')).toHaveTextContent('Searching…');
    await waitFor(() => expect(push).toHaveBeenCalledExactlyOnceWith('/admin/users/u9'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  // The same words with a space after them: nothing new to ask for, and "Searching…" stood for good.
  it('asks again when only a space is typed after a failure', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    render(<AdminSearch />);
    const field = await openAndType('zed');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Search failed.'));

    fetchMock.mockResolvedValue(answer(ZED));
    fireEvent.change(field, { target: { value: 'zed ' } });
    expect(await screen.findByRole('option')).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it('takes an early Enter on words whose last answer was a failure', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    render(<AdminSearch />);
    const field = await openAndType('zed');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Search failed.'));

    fetchMock.mockResolvedValue(answer(ZED));
    fireEvent.change(field, { target: { value: 'zedd' } });
    fireEvent.change(field, { target: { value: 'zed' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    await waitFor(() => expect(push).toHaveBeenCalledExactlyOnceWith('/admin/users/u9'));
  });

  it('opens a result that is clicked', async () => {
    fetchMock.mockResolvedValue(answer(PEOPLE));
    render(<AdminSearch />);
    await openAndType('mir');
    fireEvent.click(await screen.findByRole('option', { name: /Miracle/ }));

    expect(push).toHaveBeenCalledExactlyOnceWith('/admin/posts?q=p1');
  });

  it('says when nothing was found, and when it could not look', async () => {
    fetchMock.mockResolvedValueOnce(answer({ people: [], posts: [], generations: [] }));
    fetchMock.mockResolvedValueOnce({ ok: false, status: 504, json: async () => { throw new SyntaxError('Unexpected token <'); } });
    render(<AdminSearch />);
    const field = await openAndType('nobody');
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Nothing found for “nobody”.'));

    fireEvent.change(field, { target: { value: 'nobody else' } });
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Search failed. Try again.'));
    expect(screen.queryByRole('option')).toBeNull();
  });
});
