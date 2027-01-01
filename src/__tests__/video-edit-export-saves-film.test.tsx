import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import EditExport from '@/app/create-edit/EditExport';
import { EditRoomProvider, type EditRoom } from '@/lib/use-video-edit';
import { createEditStudio } from '@/lib/video-edit-studio';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';

import { creationId, editOf } from './video-edit-test-support';

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
type Upload = (file: File, options: { userId: string; signal: AbortSignal; onProgress: (progress: { fraction: number }) => void }) => Promise<{ storagePath: string }>;
const uploads = vi.hoisted(() => ({ up: vi.fn() }));
vi.mock('@/lib/temporary-media-upload', () => ({ uploadMediaToTemporaryStorage: uploads.up }));

const { export: words } = VIDEO_EDIT_WORDS;
const FILM = creationId(77);

// Save to Studio, in the dialog a film is ready in: once saved it is safe to leave, and a save that
// failed is the same save when it is tried again.
describe('a film saved to Studio', () => {
  beforeEach(() => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:film', revokeObjectURL: () => {} }));
    uploads.up.mockReset().mockResolvedValue({ storagePath: 'uploads/creator/film.mp4' });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    router.push.mockClear();
  });

  type Answer = { ok: true; body: { film: { id: string } } } | { ok: false; status: number; code: string | null; body: object };
  const saved: Answer = { ok: true, body: { film: { id: FILM } } };
  async function filmReady(answers: Answer[] = [saved]) {
    const saveFilm = vi.fn(async () => answers.shift() ?? saved);
    const onHasFilm = vi.fn();
    const leave = vi.fn((navigate: () => void) => navigate());
    const ready = { state: 'ready', file: new Blob(), url: 'blob:clip', width: 720, height: 1280, seconds: 5 };
    const room = {
      id: creationId(9),
      studio: createEditStudio(editOf(5, 3)),
      sources: { get: () => ready, settled: async () => ready },
      saves: { flush: async () => true },
      player: { pause: () => {} },
      siteFamily: 'sans-serif',
      media: async () => ({ exportEdit: async () => ({ ok: true, film: new Blob(['film']), sound: 'whole' }) }),
      api: { saveFilm },
    } as unknown as EditRoom;
    render(
      <EditRoomProvider value={room}>
        <EditExport userId="creator" onClose={() => {}} onHasFilm={onHasFilm} leave={leave} />
      </EditRoomProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: words.start }));
    await screen.findByRole('button', { name: words.save });
    return { saveFilm, onHasFilm, leave };
  }
  const press = async () => act(async () => void fireEvent.click(screen.getByRole('button', { name: words.save })));

  it('goes up as the creator’s, is saved with its length, and is safe to leave', async () => {
    const { saveFilm, onHasFilm, leave } = await filmReady();
    expect(onHasFilm).toHaveBeenLastCalledWith(true);
    await press();
    const seen = await screen.findByRole('link', { name: words.seeSaved });
    expect(seen).toHaveAttribute('href', `/creations?generation=${FILM}`);
    expect(seen).toHaveAttribute('data-edit-saved-film', FILM);
    expect(screen.getByRole('status')).toHaveTextContent(words.saved);
    expect(uploads.up).toHaveBeenCalledWith(expect.objectContaining({ type: 'video/mp4' }), expect.objectContaining({ userId: 'creator' }));
    expect(saveFilm).toHaveBeenCalledWith(creationId(9), { storagePath: 'uploads/creator/film.mp4', seconds: 8 }, expect.stringMatching(/^[0-9a-f-]{36}$/u));
    expect(onHasFilm).toHaveBeenLastCalledWith(false);
    // It leaves by the editor's own way out, which asks about what is not stored.
    fireEvent.click(seen);
    expect(leave).toHaveBeenCalledOnce();
    expect(router.push).toHaveBeenCalledWith(`/creations?generation=${FILM}`);
  });

  it('says how much of it is there, and takes no other press meanwhile', async () => {
    let land: (value: { storagePath: string }) => void = () => {};
    uploads.up.mockImplementation(((_file, { onProgress }) => {
      onProgress({ fraction: 0.42 });
      return new Promise((resolve) => { land = resolve; });
    }) as Upload);
    await filmReady();
    await press();
    expect(screen.getByRole('button', { name: words.saving(0.42) })).toBeDisabled();
    expect(screen.getByRole('button', { name: words.post })).toBeDisabled();
    expect(screen.getByRole('button', { name: words.again })).toBeDisabled();
    await act(async () => land({ storagePath: 'uploads/creator/film.mp4' }));
    expect(await screen.findByRole('link', { name: words.seeSaved })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: words.post })).toBeEnabled();
  });

  it('is one save however often it is tried, and goes up again only where what went up was refused', async () => {
    const { saveFilm, onHasFilm } = await filmReady([
      { ok: false, status: 500, code: 'EDIT_STORAGE_FAILED', body: {} },
      { ok: false, status: 400, code: 'EDIT_FILM_REFUSED', body: {} },
      saved,
    ]);
    await press();
    expect(await screen.findByText(words.saveFailed)).toBeInTheDocument();
    expect(onHasFilm).toHaveBeenLastCalledWith(true);
    await press();
    expect(uploads.up).toHaveBeenCalledTimes(1);
    await screen.findByText(words.saveFailed);
    await press();
    expect(uploads.up).toHaveBeenCalledTimes(2);
    await screen.findByRole('link', { name: words.seeSaved });
    expect(screen.queryByText(words.saveFailed)).toBeNull();
    const keys = (saveFilm.mock.calls as unknown as Array<[string, object, string]>).map(([, , key]) => key);
    expect(new Set(keys).size).toBe(1);
  });

  it('says when a day holds no more of them, and when it did not go up', async () => {
    await filmReady([{ ok: false, status: 429, code: null, body: {} }]);
    await press();
    expect(await screen.findByText(words.saveLimit)).toBeInTheDocument();
  });

  it('says what is known where nobody can say it was not saved', async () => {
    await filmReady([{ ok: false, status: 0, code: null, body: {} }, { ok: false, status: 409, code: 'EDIT_FILM_BEING_SAVED', body: {} }, { ok: false, status: 404, code: 'EDIT_NOT_FOUND', body: {} }]);
    await press();
    expect(await screen.findByText(words.saveUnheard)).toBeInTheDocument();
    await press();
    expect(await screen.findByText(words.saveGoes)).toBeInTheDocument();
    await press();
    expect(await screen.findByText(words.saveGone)).toBeInTheDocument();
  });

  it('says why an upload was refused, and no more than that it failed where the connection was lost', async () => {
    await filmReady();
    uploads.up.mockRejectedValueOnce(new Error('You have no room for more uploads today.'));
    await press();
    expect(await screen.findByText('You have no room for more uploads today.')).toBeInTheDocument();
    uploads.up.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await press();
    expect(await screen.findByText(words.saveFailed)).toBeInTheDocument();
  });

  it('would be lost with the page while it goes up, though it was downloaded', async () => {
    uploads.up.mockImplementation((() => new Promise(() => {})) as Upload);
    const { onHasFilm } = await filmReady();
    const download = screen.getByRole('link', { name: words.download });
    download.addEventListener('click', (event) => event.preventDefault());
    fireEvent.click(download);
    expect(onHasFilm).toHaveBeenLastCalledWith(false);
    await press();
    expect(onHasFilm).toHaveBeenLastCalledWith(true);
  });

  it('is another film once it is exported again', async () => {
    const { saveFilm } = await filmReady();
    await press();
    await screen.findByRole('link', { name: words.seeSaved });
    fireEvent.click(screen.getByRole('button', { name: words.again }));
    fireEvent.click(screen.getByRole('button', { name: words.start }));
    await screen.findByRole('button', { name: words.save });
    await press();
    await waitFor(() => expect(saveFilm).toHaveBeenCalledTimes(2));
    const keys = (saveFilm.mock.calls as unknown as Array<[string, object, string]>).map(([, , key]) => key);
    expect(new Set(keys).size).toBe(2);
    expect(uploads.up).toHaveBeenCalledTimes(2);
  });
});
