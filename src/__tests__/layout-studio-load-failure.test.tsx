import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import LayoutStudioEntry from '@/app/create-layout/LayoutStudioEntry';

// The studio's code arrives after the page, and that load can fail: a deploy renamed the chunk
// while the tab was open, or the connection dropped. Without a boundary of its own the failure
// reaches the root error page, which replaces the whole page and whose Retry keeps the failed chunk.

// In the app directory the bundler serves `next/dynamic` from next/dist/api/app-dynamic, whose
// loader is React.lazy; left to itself vitest resolves the pages one, which hands the failure to
// the loading component, and the page would never meet the error (post-page-lazy-parts-failure).
vi.mock('next/dynamic', async () => {
  const { default: appDynamic } = await import('next/dist/api/app-dynamic');
  return {
    default: (_loader: unknown, options?: Parameters<typeof appDynamic>[1]) =>
      appDynamic(() => Promise.reject(new Error('Loading chunk layout-studio failed.')), options),
  };
});

// The address asks for a new layout, which is the studio's face of the page.
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams('new=sample') }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Layout Studio when its code does not load', () => {
  it('says so in its own place, reports the failure, and offers a reload', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const reportError = vi.fn();
    vi.stubGlobal('reportError', reportError);

    render(<LayoutStudioEntry />);

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Layout Studio did not load' })).toBeTruthy();
    expect(screen.getByText('Check your connection, then try again.')).toBeTruthy();
    // The placeholder is gone: nothing still says the studio is on its way.
    expect(screen.queryByRole('status', { name: 'Loading Layout Studio' })).toBeNull();
    // Handed on, since an error a boundary of ours caught never reaches the reporter by itself.
    await waitFor(() => expect(reportError).toHaveBeenCalledTimes(1));
    expect(String(reportError.mock.calls[0][0])).toContain('Loading chunk layout-studio failed.');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(consoleError).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
