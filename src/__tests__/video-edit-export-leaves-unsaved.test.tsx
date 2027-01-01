import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import EditExport from '@/app/create-edit/EditExport';
import FeedbackViewport from '@/components/FeedbackViewport';
import { EditRoomProvider, type EditRoom } from '@/lib/use-video-edit';
import { createEditStudio } from '@/lib/video-edit-studio';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';

import { creationId, editOf } from './video-edit-test-support';

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/lib/temporary-media-upload', () => ({ uploadMediaToTemporaryStorage: vi.fn() }));

const { export: words, leave: asks } = VIDEO_EDIT_WORDS;

// The export asks by itself before it takes a film to a post, and then leaves by the way that asks nothing.
// The room must hear the answer from it: else whoever agreed is told on the next page that their changes were lost.
describe('a film taken to a post while its edit could not be stored', () => {
  beforeEach(() => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:film', revokeObjectURL: () => {} }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    router.push.mockClear();
  });

  async function pressPost(isStored: boolean) {
    const leaveUnsaved = vi.fn();
    const leave = vi.fn((navigate: () => void) => navigate());
    const ready = { state: 'ready', file: new Blob(), url: 'blob:clip', width: 720, height: 1280, seconds: 5 };
    const room = {
      id: creationId(9),
      studio: createEditStudio(editOf(5)),
      sources: { get: () => ready, settled: async () => ready },
      saves: { flush: async () => isStored },
      player: { pause: () => {} },
      siteFamily: 'sans-serif',
      media: async () => ({ exportEdit: async () => ({ ok: true, film: new Blob(['film']), sound: 'whole' }) }),
      leaveUnsaved,
    } as unknown as EditRoom;
    render(
      <>
        <EditRoomProvider value={room}>
          <EditExport userId="creator" onClose={() => {}} onHasFilm={() => {}} leave={leave} />
        </EditRoomProvider>
        <FeedbackViewport />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: words.start }));
    const post = await screen.findByRole('button', { name: words.post });
    await act(async () => void fireEvent.click(post));
    return { leaveUnsaved, leave };
  }

  it('tells the room once its creator agrees to leave without them', async () => {
    const { leaveUnsaved, leave } = await pressPost(false);
    expect(leaveUnsaved).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: asks.unsaved.confirmLabel }));
    await waitFor(() => expect(router.push).toHaveBeenCalledOnce());
    expect(leaveUnsaved).toHaveBeenCalledOnce();
    expect(leaveUnsaved.mock.invocationCallOrder[0]).toBeLessThan(leave.mock.invocationCallOrder[0]!);
  });

  it('tells it nothing where they stay', async () => {
    const { leaveUnsaved, leave } = await pressPost(false);
    fireEvent.click(await screen.findByRole('button', { name: asks.unsaved.cancelLabel }));
    await waitFor(() => expect(screen.queryByRole('button', { name: asks.unsaved.cancelLabel })).toBeNull());
    expect(leaveUnsaved).not.toHaveBeenCalled();
    expect(leave).not.toHaveBeenCalled();
  });

  it('tells it nothing where everything was stored', async () => {
    const { leaveUnsaved } = await pressPost(true);
    await waitFor(() => expect(router.push).toHaveBeenCalledOnce());
    expect(leaveUnsaved).not.toHaveBeenCalled();
  });
});
