import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import LayoutStudioClient from '@/app/create-layout/LayoutStudioClient';
import { layoutViewLost } from '@/lib/layout-studio-store';

// The bar's way back to the list asks for the router; nothing here goes anywhere.
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

// What the studio shows when its 3D view cannot be drawn: a browser that gives the page no WebGL,
// a context lost while the page is open, and a screen too small for the studio. Each is what some
// visitor sees in place of the view, and none of it can be reached in the E2E spec's browser.

const managers: FakeManager[] = [];
let refuseContext = false;

class FakeManager {
  counts = { frames: 1 };
  onFirstFrame: (() => void) | null = null;
  disposed = 0;
  constructor(readonly canvas: HTMLCanvasElement) {
    if (refuseContext) throw new Error('Error creating WebGL context.');
    managers.push(this);
  }
  dispose(): void {
    this.disposed += 1;
  }
  setGizmoMode(): void {}
}

vi.mock('@/vendor/blockout/viewport/SceneManager', () => ({
  SceneManager: function SceneManager(canvas: HTMLCanvasElement) {
    return new FakeManager(canvas);
  },
}));

beforeEach(() => {
  managers.length = 0;
  refuseContext = false;
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const canvases = () => [...document.querySelectorAll('canvas')];
const playing = () => screen.queryByRole('button', { name: 'Pause' }) !== null;

describe('the layout studio without its 3D view', () => {
  it('says so where the view would be when the browser gives it no 3D canvas, and tries again on Reload', () => {
    const reportError = vi.fn();
    vi.stubGlobal('reportError', reportError);
    refuseContext = true;
    render(<LayoutStudioClient open={{ kind: 'new', from: 'sample' }} />);

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('The 3D view could not start');
    expect(alert.textContent).toContain('open Layout Studio in Chrome or Edge on a computer');
    // No dead canvas is left to tab to, and the failure was reported.
    expect(canvases()).toEqual([]);
    expect(reportError).toHaveBeenCalledTimes(1);
    // The rest of the studio is still there: the outline, the transport.
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy();

    refuseContext = false;
    fireEvent.click(screen.getByRole('button', { name: 'Reload the 3D view' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(canvases()).toHaveLength(1);
    expect(canvases()[0].dataset.ready).toBe('true');
    expect(managers).toHaveLength(1);
  });

  it('takes a view whose context was lost off the page: no canvas to tab to, nothing drawing, the clock stopped', () => {
    render(<LayoutStudioClient open={{ kind: 'new', from: 'sample' }} />);
    expect(canvases()).toHaveLength(1);
    const canvas = canvases()[0];
    expect(canvas.tabIndex).toBe(0);
    fireEvent.keyDown(document.body, { key: 'k' });
    expect(playing()).toBe(true);

    const lost = new Event('webglcontextlost', { cancelable: true });
    act(() => {
      canvas.dispatchEvent(lost);
    });
    expect(screen.getByRole('alert').textContent).toContain('The 3D view could not start');
    // The view that says it failed is not also running under its own message.
    expect(managers[0].disposed).toBe(1);
    expect(canvases()).toEqual([]);
    expect(playing()).toBe(false);
    // The browser was told the page will make a new context, as before.
    expect(lost.defaultPrevented).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Reload the 3D view' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(managers).toHaveLength(2);
    expect(canvases()).toHaveLength(1);
    expect(canvases()[0]).not.toBe(canvas);
    // The first view is not disposed a second time when its place is taken.
    expect(managers[0].disposed).toBe(1);
  });

  // Review of the film (S9): only the shot's clock was stopped, so a film went on under the card,
  // held the editing keys until Escape, and played by itself once the view was back.
  it('stops a film with the view, and in Deliver keeps the one the clip is of, at rest', () => {
    const filmView = { id: 'f', time: 2, playing: true };
    expect(layoutViewLost({ mode: 'shoot', filmView })).toEqual({ playing: false, filmView: null });
    expect(layoutViewLost({ mode: 'deliver', filmView })).toEqual({ playing: false, filmView: { id: 'f', time: 2, playing: false } });

    render(<LayoutStudioClient open={{ kind: 'new', from: 'sample' }} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Shoot' }));
    fireEvent.click(screen.getByRole('button', { name: 'Make a film' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play film' }));
    expect(screen.getByRole('button', { name: 'Pause film' })).toBeTruthy();
    act(() => {
      canvases()[0].dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    });
    expect(screen.queryByRole('button', { name: 'Pause film' })).toBeNull();
    expect(screen.getByRole('slider', { name: 'Time in the shot' })).toBeTruthy();
  });

  it('disposes a working view once when the studio is left', () => {
    const { unmount } = render(<LayoutStudioClient open={{ kind: 'new', from: 'sample' }} />);
    unmount();
    expect(managers[0].disposed).toBe(1);
  });

  it('says it needs a larger screen on a small one, and draws no view', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
    render(<LayoutStudioClient open={{ kind: 'new', from: 'sample' }} />);
    expect(screen.getByRole('heading', { name: 'Layout Studio needs a larger screen' })).toBeTruthy();
    expect(screen.getByText('Open it on a laptop or desktop.')).toBeTruthy();
    expect(canvases()).toEqual([]);
    expect(managers).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
  });
});
