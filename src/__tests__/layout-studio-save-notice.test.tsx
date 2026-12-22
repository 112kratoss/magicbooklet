import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import LayoutSaveNotice from '@/app/create-layout/LayoutSaveNotice';
import LayoutStudioBar from '@/app/create-layout/LayoutStudioBar';
import { LAYOUT_LIMITS, isLayoutPlainText } from '@/lib/layout-doc-limits';
import { createLayoutStudioController } from '@/lib/layout-studio-controller';
import type { LayoutDeliver } from '@/lib/layout-studio-deliver';
import type { LayoutSaveCoordinator } from '@/lib/layout-studio-save-coordinator';
import type { LayoutStudioState } from '@/lib/layout-studio-store';
import { LAYOUT_STUDIO_WORDS, layoutSaveNotice } from '@/lib/layout-studio-words';
import { LayoutStudioActionsProvider, LayoutStudioProvider } from '@/lib/use-layout-studio';

import { sampleStudioStore } from './layout-studio-test-support';

// The bar's way back to the list asks for the router; nothing here goes anywhere.
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

// What the studio says when a layout is not stored, and what it offers: a save that can never go
// through is not offered again, and each reason is said (review of pull request 1129, finding 4).

afterEach(cleanup);

const stored = { layoutId: 'layout-1', docVersion: 2 } as const;

describe('what is said of a layout that is not stored', () => {
  it('says nothing while a layout is stored, being stored, or only failed to send', () => {
    for (const saveState of ['local', 'unsaved', 'saving', 'saved'] as const) {
      expect(layoutSaveNotice({ saveState, saveProblem: null }, 'idle')).toBeNull();
    }
    // Nothing is known of why: the bar says Not saved and offers to save again, and that is all.
    expect(layoutSaveNotice({ saveState: 'failed', saveProblem: { kind: 'failed' } }, 'idle')).toBeNull();
    expect(layoutSaveNotice({ saveState: 'failed', saveProblem: null }, 'idle')).toBeNull();
  });

  it('offers both choices at a newer version, and says what went wrong with either', () => {
    expect(layoutSaveNotice({ saveState: 'conflict', saveProblem: null }, 'idle')).toEqual({
      tone: 'warning',
      title: 'This layout was changed somewhere else.',
      body: undefined,
      actions: ['loadNewer', 'keepMine'],
    });
    expect(layoutSaveNotice({ saveState: 'conflict', saveProblem: null }, 'failed')?.body).toBe(
      'The newer version did not load. Check your connection, then try again.',
    );
    expect(layoutSaveNotice({ saveState: 'conflict', saveProblem: { kind: 'failed' } }, 'idle')?.body).toBe(
      'The copy was not made. Check your connection, then try again.',
    );
    // The copy refused for the number of layouts: both choices stay, with the reason.
    const atLimit = layoutSaveNotice(
      { saveState: 'conflict', saveProblem: { kind: 'refused', code: 'LAYOUT_LIMIT_REACHED', message: 'You can keep 50 layouts.' } },
      'idle',
    )!;
    expect(atLimit.actions).toEqual(['loadNewer', 'keepMine']);
    expect(atLimit.body).toBe('The copy was not made: you have as many layouts as one account keeps. Delete one you no longer need, then try again.');
  });

  it('says a layout deleted elsewhere is gone, and offers only to keep what is open', () => {
    expect(layoutSaveNotice({ saveState: 'failed', saveProblem: { kind: 'missing' } }, 'idle')).toEqual({
      tone: 'warning',
      title: 'This layout was deleted somewhere else.',
      body: 'What is open here is the only copy of it. Keep it as a new layout, or it is gone when you leave.',
      actions: ['keepMine'],
    });
  });

  it('offers to save again only where the same save could go through', () => {
    const refused = (code: string | null, message = 'The server’s own sentence.') =>
      layoutSaveNotice({ saveState: 'failed', saveProblem: { kind: 'refused', code, message } }, 'idle')!;
    // Room is made by deleting another layout: then the same save goes through.
    expect(refused('LAYOUT_STORAGE_FULL')).toEqual({
      tone: 'danger',
      title: 'Your layouts have filled their storage.',
      body: 'Delete a layout you no longer need, then save again.',
      actions: ['saveAgain'],
    });
    expect(refused('LAYOUT_LIMIT_REACHED')).toMatchObject({
      title: 'You have as many layouts as one account keeps.',
      body: 'Delete one you no longer need, then save again.',
      actions: ['saveAgain'],
    });
    // The document itself is what was refused: sending it again changes nothing.
    expect(refused('LAYOUT_TOO_LARGE')).toMatchObject({
      title: 'This layout is too large to save.',
      body: 'Take some of it out. It is saved at the next change that makes it fit.',
      actions: [],
    });
    expect(refused('LAYOUT_INVALID', 'scenes[0].shots[0].duration: a shot is as long as its scene’s blocking.')).toEqual({
      tone: 'danger',
      title: 'This layout could not be saved.',
      body: 'scenes[0].shots[0].duration: a shot is as long as its scene’s blocking.',
      actions: [],
    });
    expect(refused(null, '').body).toBeUndefined();
  });

  it('gives a copy a name that is still a name', () => {
    const copy = LAYOUT_STUDIO_WORDS.bar.copyTitle;
    expect(copy('Chase')).toBe('Chase (copy)');
    // A title already at the limit: the copy's name fits, and says it is a copy.
    const long = 'x'.repeat(LAYOUT_LIMITS.nameLength);
    expect(copy(long)).toHaveLength(LAYOUT_LIMITS.nameLength);
    expect(copy(long).endsWith(' (copy)')).toBe(true);
    // Cut between characters, never through one.
    const faces = '😀'.repeat(30);
    expect(copy(faces).length).toBeLessThanOrEqual(LAYOUT_LIMITS.nameLength);
    expect(copy(faces)).toMatch(/^(😀)+ \(copy\)$/u);
    for (const title of ['Chase', long, faces, `${'y'.repeat(52)} z`]) {
      expect(isLayoutPlainText(copy(title), LAYOUT_LIMITS.nameLength), title).toBe(true);
    }
  });
});

function studio(more: Partial<LayoutStudioState>) {
  const store = sampleStudioStore({ ...stored, ...more });
  const controller = createLayoutStudioController(store);
  const saves = {
    retry: vi.fn(async () => {}),
    loadNewer: vi.fn<LayoutSaveCoordinator['loadNewer']>(async () => 'loaded'),
    keepMineAsCopy: vi.fn<LayoutSaveCoordinator['keepMineAsCopy']>(async () => true),
  };
  const show = (
    <LayoutStudioProvider value={store}>
      <LayoutStudioActionsProvider value={{ controller, saves: saves as unknown as LayoutSaveCoordinator, deliver: {} as LayoutDeliver, start: null }}>
        <LayoutStudioBar onOpenHelp={() => {}} helpButtonRef={null} />
        <LayoutSaveNotice />
      </LayoutStudioActionsProvider>
    </LayoutStudioProvider>
  );
  return { store, saves, show };
}

const notice = () => document.querySelector<HTMLElement>('[data-layout-studio-save-notice]');

describe('the notice on the page', () => {
  it('draws nothing over the view while there is nothing to say', () => {
    const { store, show } = studio({ saveState: 'saved' });
    render(show);
    expect(notice()).toBeNull();
    act(() => store.setState({ saveState: 'failed', saveProblem: { kind: 'failed' } }));
    expect(notice()).toBeNull();
    // The bar offers the retry of a save that only failed.
    expect(screen.getByRole('button', { name: 'Save again' })).toBeTruthy();
  });

  it('says why a refused save was refused, and the bar no longer offers the same save again', () => {
    const { saves, show } = studio({ saveState: 'failed', saveProblem: { kind: 'refused', code: 'LAYOUT_TOO_LARGE', message: 'The layout is too large to save.' } });
    render(show);
    expect(notice()!.textContent).toContain('This layout is too large to save.');
    expect(notice()!.getAttribute('data-layout-studio-save-notice')).toBe('refused');
    expect(screen.queryByRole('button', { name: 'Save again' })).toBeNull();
    expect(document.querySelector('[data-layout-studio-save]')!.textContent).toBe('Not saved');
    expect(saves.retry).not.toHaveBeenCalled();
  });

  it('saves again from the notice where room can be made', () => {
    const { saves, show } = studio({ saveState: 'failed', saveProblem: { kind: 'refused', code: 'LAYOUT_STORAGE_FULL', message: '' } });
    render(show);
    fireEvent.click(within(notice()!).getByRole('button', { name: 'Save again' }));
    expect(saves.retry).toHaveBeenCalledTimes(1);
    // One Save again, not one in the bar as well.
    expect(screen.getAllByRole('button', { name: 'Save again' })).toHaveLength(1);
  });

  it('keeps a deleted layout as a copy from the notice', () => {
    const { saves, show } = studio({ saveState: 'failed', saveProblem: { kind: 'missing' } });
    render(show);
    expect(notice()!.textContent).toContain('This layout was deleted somewhere else.');
    expect(within(notice()!).queryByRole('button', { name: 'Load the newer version' })).toBeNull();
    fireEvent.click(within(notice()!).getByRole('button', { name: 'Keep mine as a copy' }));
    expect(saves.keepMineAsCopy).toHaveBeenCalledTimes(1);
  });

  it('says when the newer version did not load, and holds its buttons while it is asked for', async () => {
    const { store, saves, show } = studio({ saveState: 'conflict' });
    let answer!: (value: 'loaded' | 'missing' | 'failed') => void;
    saves.loadNewer.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    render(show);
    const load = within(notice()!).getByRole('button', { name: 'Load the newer version' }) as HTMLButtonElement;
    fireEvent.click(load);
    // Asked once, however many times it is pressed while the answer is on its way.
    expect(load.disabled).toBe(true);
    fireEvent.click(load);
    expect(saves.loadNewer).toHaveBeenCalledTimes(1);

    await act(async () => answer('failed'));
    expect(notice()!.textContent).toContain('The newer version did not load. Check your connection, then try again.');
    expect((within(notice()!).getByRole('button', { name: 'Load the newer version' }) as HTMLButtonElement).disabled).toBe(false);

    // Asked again, and it loads: the notice goes with the conflict.
    saves.loadNewer.mockImplementationOnce(async () => {
      store.setState({ saveState: 'saved' });
      return 'loaded';
    });
    fireEvent.click(within(notice()!).getByRole('button', { name: 'Load the newer version' }));
    await waitFor(() => expect(notice()).toBeNull());
  });
});
