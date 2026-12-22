import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import LayoutStudioClient from '@/app/create-layout/LayoutStudioClient';
import { layoutSavesSettled } from '@/lib/layout-saves-pending';

// The ways out of the studio (review of pull request 1132, findings 1 and 2, nits 5 and 11): the
// bar's link always leads out, asking first where leaving would lose work; and a new layout opened
// again on the entry that made it is the layout it made.

// jsdom has no WebGL; the panels reach the view only through the store.
vi.mock('@/app/create-layout/LayoutViewport', () => ({ default: () => null }));
const routerPush = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: routerPush }) }));

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

beforeEach(() => {
  routerPush.mockClear();
  window.history.replaceState(null, '', '/create-layout?new=blank');
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const saveWord = () => document.querySelector('[data-layout-studio-save]')!.textContent;
/** The first change to a blank layout: a set for the scene. */
const change = () => {
  fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'sets' } });
  fireEvent.click(document.querySelector('[data-asset="env.cityStreet"]')!);
};
const back = () => screen.getByRole('link', { name: 'Your layouts' });

describe("the bar's way back to the list", () => {
  it('leads out of a layout that cannot be stored, asking first, and stays on a no', async () => {
    // The account's storage is full: the notice says to delete a layout, and this link is the way there.
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(413, { error: 'Your layouts have filled their storage.', code: 'LAYOUT_STORAGE_FULL' }));
    const asked = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<LayoutStudioClient open={{ kind: 'new', from: 'blank' }} />);
    change();
    await waitFor(() => expect(saveWord()).toContain('Not saved'), { timeout: 4000 });

    fireEvent.click(back());
    await waitFor(() => expect(asked).toHaveBeenCalledTimes(1));
    expect(asked.mock.calls[0][0]).toContain('Leave without saving?');
    // Stay: nothing moves.
    await act(async () => {});
    expect(routerPush).not.toHaveBeenCalled();

    // Leave: the list.
    asked.mockReturnValue(true);
    fireEvent.click(back());
    await waitFor(() => expect(routerPush).toHaveBeenCalledWith('/create-layout'), { timeout: 3000 });
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it('asks nothing where leaving loses nothing: what is unsaved is sent, and then it goes', async () => {
    const fetched = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(201, { layout: { id: 'layout-new', title: 'Untitled layout', docVersion: 1 } }));
    const asked = vi.spyOn(window, 'confirm');
    render(<LayoutStudioClient open={{ kind: 'new', from: 'blank' }} />);
    change();
    expect(saveWord()).toBe('Unsaved changes');
    fireEvent.click(back());
    await waitFor(() => expect(routerPush).toHaveBeenCalledWith('/create-layout'));
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(asked).not.toHaveBeenCalled();
  });
});

describe('a new layout and the history entry it was opened on', () => {
  it('writes its create key on the entry at the first change, and names the stored layout through the router', async () => {
    const replaced = vi.spyOn(window.history, 'replaceState');
    const fetched = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(201, { layout: { id: 'layout-new', title: 'Untitled layout', docVersion: 1 } }));
    const stored = vi.fn();
    render(<LayoutStudioClient open={{ kind: 'new', from: 'blank' }} onStored={stored} />);
    expect(replaced).not.toHaveBeenCalled();
    change();
    // The key, on this entry, at this address, before anything is sent.
    expect(replaced).toHaveBeenCalledTimes(1);
    const [marked, , address] = replaced.mock.calls[0];
    expect(address).toBe(window.location.href);
    const key = (marked as { layoutStudioCreate: string }).layoutStudioCreate;
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    expect(fetched).not.toHaveBeenCalled();

    await waitFor(() => expect(saveWord()).toBe('Saved'), { timeout: 4000 });
    expect(new Headers(fetched.mock.calls[0][1]!.headers).get('Idempotency-Key')).toBe(key);
    // Stored: the page is told, and the address names the layout by a state Next's router reads.
    expect(stored).toHaveBeenCalledWith('layout-new');
    const [state, , named] = replaced.mock.calls[replaced.mock.calls.length - 1];
    expect(named).toBe('/create-layout?id=layout-new');
    expect(state).toEqual({});
  });

  it('opens the layout its first create made when the entry is opened again: a reload, or Back and then Forward', async () => {
    const doc = await import('@/lib/layout-studio-sample-scene').then((sample) => sample.buildSampleLayout());
    window.history.replaceState({ layoutStudioCreate: 'key-of-the-first-visit' }, '', '/create-layout?new=blank');
    const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      if (init?.method === 'POST') return json(200, { layout: { id: 'layout-7', title: 'Night market', docVersion: 3 }, replayed: true });
      return json(200, { layout: { id: 'layout-7', title: 'Night market', docVersion: 3, doc: { ...doc, name: 'Night market' } } });
    });
    const stored = vi.fn();
    render(<LayoutStudioClient open={{ kind: 'new', from: 'blank' }} onStored={stored} />);
    // Opening, not a blank layout to start a second one in.
    expect(document.querySelector('[data-layout-studio="opening"]')).toBeTruthy();
    await waitFor(() => expect(document.querySelector('[data-layout-studio-title]')!.textContent).toBe('Night market'));
    expect(new Headers(fetched.mock.calls[0][1]!.headers).get('Idempotency-Key')).toBe('key-of-the-first-visit');
    expect(String(fetched.mock.calls[1][0])).toBe('/api/layouts/layout-7');
    expect(stored).toHaveBeenCalledWith('layout-7');
    expect(saveWord()).toBe('Saved');
    expect(window.location.search).toBe('?id=layout-7');
  });

  it('finds the key by the entry itself when the entry\'s state no longer holds it', async () => {
    // Next wrote the entry's state again without the key (a refresh, a late commit of the
    // navigation): the browser's own name for the entry still leads to it.
    const doc = await import('@/lib/layout-studio-sample-scene').then((sample) => sample.buildSampleLayout());
    window.history.replaceState({ __NA: true }, '', '/create-layout?new=blank');
    Object.defineProperty(window, 'navigation', { configurable: true, value: { currentEntry: { key: 'entry-7' } } });
    window.sessionStorage.setItem('layoutStudioCreate:entry-7', 'key-of-the-first-visit');
    try {
      const fetched = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
        if (init?.method === 'POST') return json(200, { layout: { id: 'layout-7', title: 'Night market', docVersion: 3 }, replayed: true });
        return json(200, { layout: { id: 'layout-7', title: 'Night market', docVersion: 3, doc: { ...doc, name: 'Night market' } } });
      });
      render(<LayoutStudioClient open={{ kind: 'new', from: 'blank' }} />);
      await waitFor(() => expect(document.querySelector('[data-layout-studio-title]')!.textContent).toBe('Night market'));
      expect(new Headers(fetched.mock.calls[0][1]!.headers).get('Idempotency-Key')).toBe('key-of-the-first-visit');
      // Stored and named in the address: the entry's key is done with.
      expect(window.sessionStorage.getItem('layoutStudioCreate:entry-7')).toBeNull();

      // And a first change keeps its key there as well as on the state.
      cleanup();
      window.history.replaceState({ __NA: true }, '', '/create-layout?new=blank');
      fetched.mockImplementation(async () => json(201, { layout: { id: 'layout-new', title: 'Untitled layout', docVersion: 1 } }));
      render(<LayoutStudioClient open={{ kind: 'new', from: 'blank' }} />);
      change();
      const kept = window.sessionStorage.getItem('layoutStudioCreate:entry-7');
      expect(kept).toMatch(/^[0-9a-f-]{36}$/);
      expect((window.history.state as { layoutStudioCreate: string }).layoutStudioCreate).toBe(kept);
    } finally {
      delete (window as { navigation?: unknown }).navigation;
      window.sessionStorage.clear();
    }
  });

  it('registers the save it sends as it is left, for the list that is read next', async () => {
    let land!: (response: Response) => void;
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>((resolve) => (land = resolve)));
    const { unmount } = render(<LayoutStudioClient open={{ kind: 'new', from: 'blank' }} />);
    change();
    unmount();
    let settled = false;
    void layoutSavesSettled().then(() => (settled = true));
    await act(async () => {});
    expect(settled).toBe(false);
    land(json(201, { layout: { id: 'layout-new', title: 'Untitled layout', docVersion: 1 } }));
    await waitFor(() => expect(settled).toBe(true));
  });
});

describe('screens of the studio that are not the studio', () => {
  it('lead back to the list: a layout that did not open, and a screen too small for the studio', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<html>502</html>', { status: 502 }));
    render(<LayoutStudioClient open={{ kind: 'layout', id: 'layout-7' }} />);
    expect(await screen.findByRole('heading', { name: 'The layout did not open' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Your layouts' }).getAttribute('href')).toBe('/create-layout');
    cleanup();

    // jsdom has no matchMedia: a phone's answer is stood in for.
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
    });
    try {
      render(<LayoutStudioClient open={{ kind: 'new', from: 'sample' }} />);
      expect(screen.getByRole('heading', { name: 'Layout Studio needs a larger screen' })).toBeTruthy();
      expect(screen.getByRole('link', { name: 'Your layouts' }).getAttribute('href')).toBe('/create-layout');
    } finally {
      delete (window as { matchMedia?: unknown }).matchMedia;
    }
  });
});

// Last in the file: its saves never land, and a save on its way is waited for by what comes after.
describe("the bar's way back, on a save that hangs", () => {
  it('does not wait for ever on a save that hangs, and pulls nobody back once the studio is gone', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>(() => {}));
      const { unmount } = render(<LayoutStudioClient open={{ kind: 'new', from: 'blank' }} />);
      change();
      fireEvent.click(back());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });
      expect(routerPush).not.toHaveBeenCalled();
      // The save is still out after four seconds: the creator goes all the same.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1500);
      });
      expect(routerPush).toHaveBeenCalledTimes(1);

      // Pressed, then left another way before the wait was over: the list is not pushed on them.
      routerPush.mockClear();
      fireEvent.click(back());
      unmount();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6000);
      });
      expect(routerPush).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
