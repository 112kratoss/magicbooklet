import type { Session } from '@supabase/supabase-js';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import LayoutList from '@/app/create-layout/LayoutList';
import LayoutStudioClient from '@/app/create-layout/LayoutStudioClient';
import { LAYOUT_FOLLOW_MS } from '@/lib/layout-studio-agent-follower';
import { buildSampleLayout } from '@/lib/layout-studio-sample-scene';

// The two pages hand their session to their requests: the clients' own tests give them a fetch.

const auth = vi.hoisted(() => ({ session: null as Session | null }));
vi.mock('@/components/AuthProvider', () => ({ useAuth: () => auth }));
vi.mock('@/app/create-layout/LayoutViewport', () => ({ default: () => null }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

const sessionOf = (token: string, user = 'user-1') => ({ access_token: token, user: { id: user } }) as Session;
const layout = { id: 'layout-7', title: 'Rooftop chase', docVersion: 4, doc: buildSampleLayout(), summary: { scenes: 1, shots: 1, subjects: 2 }, createdAt: '2026-12-22T08:00:00Z', updatedAt: '2026-12-22T08:00:00Z' };
const sent: Array<{ request: string; bearer: string | null }> = [];

beforeEach(() => {
  sent.length = 0;
  auth.session = sessionOf('token-1');
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const bearer = new Headers(init?.headers).get('Authorization');
    sent.push({ request: `${init?.method ?? 'GET'} ${String(url)}`, bearer });
    const body = !bearer ? { error: 'Unauthorized' } : String(url) === '/api/layouts' ? { layouts: [layout], limit: 50 } : { layout: { ...layout, docVersion: init?.method === 'PATCH' ? 5 : 4 } };
    return new Response(JSON.stringify(body), { status: bearer ? 200 : 401, headers: { 'Content-Type': 'application/json' } });
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** The delete of the one row, asked for and confirmed. */
async function deleteTheRow() {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: 'Delete Rooftop chase' }));
  await waitFor(() => expect(sent.length).toBeGreaterThan(1));
}

it('the list is read with the page’s session, and a delete is sent with the newest token it was given', async () => {
  const { rerender } = render(<LayoutList />);
  await screen.findByText('Rooftop chase');
  expect(sent).toEqual([{ request: 'GET /api/layouts', bearer: 'Bearer token-1' }]);
  auth.session = sessionOf('token-2');
  rerender(<LayoutList />);
  await deleteTheRow();
  expect(sent[1]).toEqual({ request: 'DELETE /api/layouts/layout-7', bearer: 'Bearer token-2' });
});

it('the list sends nothing as another account that signed in since', async () => {
  const { rerender } = render(<LayoutList />);
  await screen.findByText('Rooftop chase');
  auth.session = sessionOf('token-b', 'user-2');
  rerender(<LayoutList />);
  await deleteTheRow();
  expect(sent[1]).toEqual({ request: 'DELETE /api/layouts/layout-7', bearer: null });
  expect(screen.getByText('Rooftop chase')).toBeTruthy();
});

function renameKenji() {
  act(() => screen.getAllByRole('button', { name: 'KENJI' })[0]!.click());
  const name = document.querySelector<HTMLInputElement>('[data-layout-studio-field="name"]')!;
  name.focus();
  name.value = 'K';
  fireEvent.blur(name);
}

it('the studio opens a layout with the page’s session, and saves as it is left with the newest token it was given', async () => {
  const page = <LayoutStudioClient open={{ kind: 'layout', id: 'layout-7' }} />;
  const { rerender } = render(page);
  await waitFor(() => expect(document.querySelector('[data-layout-studio="ready"]')).toBeTruthy());
  expect(sent).toEqual([{ request: 'GET /api/layouts/layout-7', bearer: 'Bearer token-1' }]);

  auth.session = sessionOf('token-2');
  rerender(<LayoutStudioClient open={{ kind: 'layout', id: 'layout-7' }} />);
  renameKenji();
  window.dispatchEvent(new Event('pagehide'));
  // In the event itself: a page being left runs nothing after it.
  expect(sent[1]).toEqual({ request: 'PATCH /api/layouts/layout-7', bearer: 'Bearer token-2' });
});

it('a new layout left unsaved is not stored in the account that signed in from another tab', async () => {
  const { rerender } = render(<LayoutStudioClient open={{ kind: 'new', from: 'sample' }} />);
  await waitFor(() => expect(document.querySelector('[data-layout-studio="ready"]')).toBeTruthy());
  auth.session = sessionOf('token-b', 'user-2');
  rerender(<LayoutStudioClient open={{ kind: 'new', from: 'sample' }} />);
  renameKenji();
  window.dispatchEvent(new Event('pagehide'));
  await waitFor(() => expect(sent.length).toBeGreaterThan(0));
  expect(sent[0]).toEqual({ request: 'POST /api/layouts', bearer: null });
  await screen.findByText('Not saved');
  expect(sent.filter(({ bearer }) => bearer !== null)).toEqual([]);
});

it('an agent is followed with the page’s session, and again once an ended one is replaced', async () => {
  vi.useFakeTimers();
  try {
    let version = 4;
    vi.mocked(globalThis.fetch).mockImplementation(async (url, init) => {
      const bearer = new Headers(init?.headers).get('Authorization');
      sent.push({ request: `${init?.method ?? 'GET'} ${String(url)}`, bearer });
      const signedIn = bearer === `Bearer ${auth.session?.access_token}`;
      const body = signedIn ? { layout: { ...layout, docVersion: version, changedBy: 'agent' } } : { error: 'Unauthorized' };
      return new Response(JSON.stringify(body), { status: signedIn ? 200 : 401, headers: { 'Content-Type': 'application/json' } });
    });
    const page = () => <LayoutStudioClient open={{ kind: 'layout', id: 'layout-7' }} agentConnected />;
    const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    const { rerender } = render(page());
    await pass(0);
    version = 5;
    await pass(LAYOUT_FOLLOW_MS);
    // The question, and the load of what the agent made: both signed.
    expect(sent.slice(1)).toEqual([
      { request: 'GET /api/layouts/layout-7?view=version', bearer: 'Bearer token-1' },
      { request: 'GET /api/layouts/layout-7', bearer: 'Bearer token-1' },
    ]);

    // The token stops counting before the page has another: one refusal, and no more questions.
    auth.session = sessionOf('token-2');
    sent.length = 0;
    await pass(LAYOUT_FOLLOW_MS * 5);
    expect(sent).toEqual([{ request: 'GET /api/layouts/layout-7?view=version', bearer: 'Bearer token-1' }]);
    rerender(page());
    await pass(0);
    expect(sent[1]).toEqual({ request: 'GET /api/layouts/layout-7?view=version&agent=1', bearer: 'Bearer token-2' });
  } finally {
    vi.useRealTimers();
  }
});
