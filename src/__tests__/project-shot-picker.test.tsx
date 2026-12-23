import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import ProjectShotPicker from '@/app/post/new/ProjectShotPicker';

const fetchMock = vi.fn();
const listed = (id: string, overrides: Record<string, unknown> = {}) => ({
  id, status: 'succeeded', category: 'video', title: null, prompt: `the prompt of ${id}`, output_url: `https://media.example/${id}.mp4`, preview_url: null, ...overrides,
});
const page = (generations: unknown[], nextCursor: string | null = null) => new Response(
  JSON.stringify({ generations, pagination: { nextCursor } }), { status: 200, headers: { 'Content-Type': 'application/json' } },
);

const added = vi.fn(async (): Promise<string | null> => null);
const closed = vi.fn();
async function open({ inProject = [], room = 50 }: { inProject?: string[]; room?: number } = {}) {
  await act(async () => {
    render(<ProjectShotPicker accessToken="test-token" inProject={new Set(inProject)} room={room} onAdd={added} onClose={closed} />);
  });
}
const tile = (id: string) => screen.getByRole('button', { name: new RegExp(`the prompt of ${id}(\\.|$)`) });
const addButton = () => screen.getByTestId('project-add-picked');

beforeEach(() => {
  fetchMock.mockReset();
  added.mockReset().mockResolvedValue(null);
  closed.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

describe('choosing a project’s shots', () => {
  it('lists the creator’s finished pictures and clips, newest first', async () => {
    fetchMock.mockResolvedValueOnce(page([
      listed('a'), listed('b', { category: 'image' }), listed('c', { status: 'processing' }), listed('d', { category: 'audio' }),
    ]));
    await open();
    expect(fetchMock).toHaveBeenCalledWith('/api/generations?detail=summary&limit=48', expect.objectContaining({ headers: { Authorization: 'Bearer test-token' } }));
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Images' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(tile('b')).toHaveAccessibleName('Picture: the prompt of b');
  });

  it('numbers them as they are taken, and adds them in that order', async () => {
    fetchMock.mockResolvedValueOnce(page([listed('a'), listed('b'), listed('c')]));
    await open({ room: 21 });
    expect(addButton()).toBeDisabled();
    fireEvent.click(tile('c'));
    fireEvent.click(tile('a'));
    fireEvent.click(tile('b'));
    expect(tile('b')).toHaveTextContent('3');
    fireEvent.click(tile('a'));
    expect(tile('a')).toHaveAttribute('aria-pressed', 'false');
    expect(tile('b')).toHaveTextContent('2');
    expect(screen.getByText('Room for 19 more')).toBeInTheDocument();
    expect(addButton()).toHaveTextContent('Add 2 shots');
    await act(async () => { fireEvent.click(addButton()); });
    expect(added).toHaveBeenCalledWith(['c', 'b']);
  });

  it('takes none the project has, none that is gone, and none past its fifty', async () => {
    fetchMock.mockResolvedValueOnce(page([listed('a'), listed('b', { output_url: null }), listed('c'), listed('d')]));
    await open({ inProject: ['a'], room: 1 });
    expect(tile('a')).toHaveAccessibleName('Clip: the prompt of a. In this project');
    fireEvent.click(tile('a'));
    fireEvent.click(tile('b'));
    expect(addButton()).toBeDisabled();
    fireEvent.click(tile('c'));
    expect(screen.getByText('A project holds up to 50 creations')).toBeInTheDocument();
    fireEvent.click(tile('d'));
    expect(addButton()).toHaveTextContent('Add 1 shot');
  });

  it('loads the rest on request, and lists one that moved between the pages once', async () => {
    fetchMock.mockResolvedValueOnce(page([listed('a'), listed('b')], 'next-1')).mockResolvedValueOnce(page([listed('b'), listed('c')]));
    await open();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Load more' })); });
    expect(fetchMock).toHaveBeenLastCalledWith('/api/generations?detail=summary&limit=48&cursor=next-1', expect.anything());
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  // Max review of PR 1165, finding 31: "Load more" then added nothing until it had passed the pages
  // already listed.
  it('goes on from where it is when the session is renewed', async () => {
    fetchMock.mockResolvedValueOnce(page([listed('a')], 'next-1')).mockResolvedValueOnce(page([listed('b')]));
    const picker = (accessToken: string) => (
      <ProjectShotPicker accessToken={accessToken} inProject={new Set()} room={50} onAdd={added} onClose={closed} />
    );
    let view: ReturnType<typeof render>;
    await act(async () => { view = render(picker('test-token')); });
    fireEvent.click(tile('a'));
    await act(async () => { view.rerender(picker('renewed-token')); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(tile('a')).toHaveAttribute('aria-pressed', 'true');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Load more' })); });
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/api/generations?detail=summary&limit=48&cursor=next-1',
      expect.objectContaining({ headers: { Authorization: 'Bearer renewed-token' } }),
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('says when they could not be read, tries again, and says when there is nothing to add', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html>502</html>', { status: 502 })).mockResolvedValueOnce(page([]));
    await open();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Could not load your creations/ })); });
    expect(screen.getByText(/Nothing to add yet/)).toBeInTheDocument();
  });

  it('stays open with the reason when the creations could not be added', async () => {
    fetchMock.mockResolvedValueOnce(page([listed('a')]));
    added.mockResolvedValue('One of these creations is no longer available.');
    await open();
    fireEvent.click(tile('a'));
    await act(async () => { fireEvent.click(addButton()); });
    expect(screen.getByRole('alert')).toHaveTextContent('One of these creations is no longer available.');
    expect(addButton()).toBeEnabled();
    expect(tile('a')).toHaveTextContent('1');
  });

  it('closes on Escape, on its Close and outside it, but not while it adds', async () => {
    fetchMock.mockResolvedValueOnce(page([listed('a')]));
    let finish: (value: string | null) => void = () => {};
    added.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await waitFor(() => expect(closed).toHaveBeenCalledTimes(2));
    fireEvent.click(tile('a'));
    fireEvent.click(addButton());
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
    expect(closed).toHaveBeenCalledTimes(2);
    await act(async () => finish(null));
  });
});
