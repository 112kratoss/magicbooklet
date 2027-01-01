import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import LayoutStudioClient from '@/app/create-layout/LayoutStudioClient';
import { createLayoutDoc } from '@/lib/layout-doc';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';

// What the studio opens on: a stored layout, the sample, or a blank layout, as the page's entry
// tells it. And what it does as it is left for another page of the app.

// jsdom has no WebGL; the panels reach the view only through the store.
vi.mock('@/app/create-layout/LayoutViewport', () => ({ default: () => null }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const saveWord = () => document.querySelector('[data-layout-studio-save]')!.textContent;
const title = () => document.querySelector('[data-layout-studio-title]')!.textContent;

describe('what the studio opens on', () => {
  it('opens the sample, as a layout not yet kept', () => {
    const fetched = vi.spyOn(globalThis, 'fetch');
    render(<LayoutStudioClient open={{ kind: 'new', from: 'sample' }} />);
    expect(title()).toBe('Street crossing');
    expect(saveWord()).toBe('Sample layout');
    expect(document.querySelector('[data-layout-studio="ready"]')).toBeTruthy();
    // Nothing is stored by looking.
    expect(fetched).not.toHaveBeenCalled();
  });

  it('opens a blank layout: one empty scene with a name of its own, stored by its first change', async () => {
    const stored: Array<{ url: string; body: { title: string; doc: unknown } }> = [];
    const replaced = vi.spyOn(window.history, 'replaceState');
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      stored.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return json(201, { layout: { id: 'layout-new', title: 'Untitled layout', docVersion: 1 } });
    });
    const { unmount } = render(<LayoutStudioClient open={{ kind: 'new', from: 'blank' }} />);
    expect(title()).toBe('Untitled layout');
    expect(saveWord()).toBe('New layout');
    expect(screen.getByRole('link', { name: 'Your layouts' }).getAttribute('href')).toBe('/create-layout');
    expect(stored).toEqual([]);

    // The first change: a set for the scene.
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'sets' } });
    fireEvent.click(document.querySelector('[data-asset="env.cityStreet"]')!);
    expect(saveWord()).toBe('Unsaved changes');

    // Left for the list before the save's pause was over: what is unsaved is sent as the page goes.
    unmount();
    await waitFor(() => expect(stored).toHaveLength(1));
    expect(stored[0].url).toBe('/api/layouts');
    expect(stored[0].body.title).toBe('Untitled layout');
    // What is sent is a layout by the server's own validator, named as its title.
    expect(validateLayoutDoc(stored[0].body.doc)).toEqual([]);
    expect((stored[0].body.doc as { name: string; scenes: unknown[] }).name).toBe('Untitled layout');
    expect((stored[0].body.doc as { scenes: unknown[] }).scenes).toHaveLength(1);
    // The page that was left is not sent back to the studio by the answer: the one write to
    // history was the new layout's key, at its first change, on the entry it was opened on.
    await Promise.resolve();
    expect(replaced.mock.calls.map(([, , address]) => String(address))).toEqual([window.location.href]);
  });

  it('opens a stored layout by the id it is handed, whatever the browser’s own address says', async () => {
    const doc = await import('@/lib/layout-studio-sample-scene').then((sample) => sample.buildSampleLayout());
    const fetched = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(json(200, { layout: { id: 'layout-7', title: 'Rooftop chase', docVersion: 4, doc: { ...doc, name: 'Rooftop chase' } } }));
    // On a navigation inside the app the page is drawn before the address bar has changed.
    expect(window.location.search).toBe('');
    render(<LayoutStudioClient open={{ kind: 'layout', id: 'layout-7' }} />);
    expect(document.querySelector('[data-layout-studio="opening"]')).toBeTruthy();
    await waitFor(() => expect(title()).toBe('Rooftop chase'));
    expect(fetched).toHaveBeenCalledWith('/api/layouts/layout-7', expect.objectContaining({ method: 'GET' }));
    expect(saveWord()).toBe('Saved');
  });

  it('asks for a reload in place of a layout that uses something newer than the page, and draws nothing of it', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(200, { layout: { id: 'layout-7', title: 'Rooftop chase', docVersion: 4, doc: createLayoutDoc(), features: ['fight', 'from-tomorrow'] } }));
    render(<LayoutStudioClient open={{ kind: 'layout', id: 'layout-7' }} />);
    expect(await screen.findByRole('heading', { name: 'Reload to open this layout' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reload the page' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Your layouts' }).getAttribute('href')).toBe('/create-layout');
    expect(document.querySelector('[data-layout-studio="outdated"]')).toBeTruthy();
    expect(document.querySelector('[data-layout-studio-title]')).toBeNull();
    // Nothing asks before the page goes.
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
  });

  it('leads back to the list from a layout that is not there', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(404, { error: 'Layout not found.' }));
    render(<LayoutStudioClient open={{ kind: 'layout', id: 'nobody-has-this' }} />);
    expect(await screen.findByRole('heading', { name: 'This layout is not here' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Your layouts' }).getAttribute('href')).toBe('/create-layout');
  });
});
