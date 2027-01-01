import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import EditEditor from '@/app/create-edit/EditEditor';
import FeedbackViewport from '@/components/FeedbackViewport';
import type { ConfirmationRequest } from '@/components/feedback-state';
import { editsAreStored } from '@/lib/video-edit-leaving';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';

import { creationId, editOf } from './video-edit-test-support';

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
const auth = vi.hoisted(() => ({ session: { access_token: 'token', user: { id: 'creator' } } }));
vi.mock('@/components/AuthProvider', () => ({ useAuth: () => auth }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } }));
// These two draw, and measure what they draw on, which jsdom cannot.
vi.mock('@/app/create-edit/EditStage', () => ({ default: () => null }));
vi.mock('@/app/create-edit/EditRow', () => ({ default: () => null }));
// A film that is made and not taken. What the export itself asks is in video-edit-export-leaves-unsaved.test.tsx.
vi.mock('@/app/create-edit/EditExport', () => ({
  default: function FilmNotTaken({ onHasFilm }: { onHasFilm: (has: boolean) => void }) {
    useEffect(() => onHasFilm(true), [onHasFilm]);
    return null;
  },
}));

const { bar, leave, open } = VIDEO_EDIT_WORDS;
const edit = { id: creationId(9), docVersion: 3, doc: editOf(), createdAt: '', updatedAt: '' };

// The editor asks one of two questions before it is left: about what is not saved, or about a film that is
// not taken. Whoever answered the first knows what is lost. Whoever answered the second does not, and is told.
describe('the editor left with a change that could not be saved', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', `/create-edit?id=${edit.id}`);
    // Wide enough for the editor, and offline: a change is held back at once, and no save arrives.
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    vi.stubGlobal('fetch', vi.fn(async (address: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') throw new TypeError('Failed to fetch');
      return address.startsWith('/api/edits/') ? Response.json({ edit }) : Response.json({}, { status: 404 });
    }));
  });
  afterEach(() => {
    // First: setup.ts empties the notices next, and React warns of that where they are still drawn.
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    router.push.mockClear();
  });

  /** The edit, open, and what a person does there. */
  async function openEditor() {
    const site = (page: ReactNode) => <>{page}<FeedbackViewport /></>;
    const { rerender } = render(site(<EditEditor id={edit.id} />));
    const name = await screen.findByLabelText(bar.name);
    return {
      change() {
        fireEvent.change(name, { target: { value: 'Night run' } });
        fireEvent.blur(name);
        expect(screen.getByText(bar.save.retrying)).toBeInTheDocument();
      },
      async pressBack({ title }: ConfirmationRequest) {
        fireEvent.click(screen.getByRole('link', { name: bar.back }));
        await screen.findByRole('alertdialog', { name: title });
      },
      /** Answers Leave. The list comes in place of the editor, whose last save is tried once more, and fails. */
      async leaveIt({ confirmLabel }: ConfirmationRequest) {
        fireEvent.click(screen.getByRole('button', { name: confirmLabel }));
        await waitFor(() => expect(router.push).toHaveBeenCalledWith('/create-edit'));
        rerender(site(null));
        await act(() => editsAreStored(edit.id));
        expect(fetch).toHaveBeenCalledWith(`/api/edits/${edit.id}`, expect.objectContaining({ method: 'PATCH' }));
      },
    };
  }

  it('tells nothing more to somebody who was asked about it', async () => {
    const editor = await openEditor();
    editor.change();
    await editor.pressBack(leave.unsaved);
    await editor.leaveIt(leave.unsaved);
    expect(screen.queryByText(open.notStored('Night run'))).not.toBeInTheDocument();
  });

  it('tells somebody who was asked about the film alone', async () => {
    const editor = await openEditor();
    fireEvent.click(screen.getByRole('button', { name: bar.export }));
    await editor.pressBack(leave.film);
    // Held back only now, with that question up.
    editor.change();
    await editor.leaveIt(leave.film);
    expect(screen.getByText(open.notStored('Night run'))).toBeInTheDocument();
  });
});
