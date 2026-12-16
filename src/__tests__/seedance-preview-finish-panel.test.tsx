import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import SeedancePreviewFinishPanel from '@/components/SeedancePreviewFinishPanel';
import { SEEDANCE_PREVIEW_WORDS } from '../../ugc-mobile/lib/seedance-preview/seedance-preview';

/** Studio's Make final on a Seedance 2.5 preview (owner, 2026-12-16; lib/seedance-preview). */

const OFFER = {
  generationId: 'preview-1',
  state: 'open',
  closesAt: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000 + 60 * 1000).toISOString(),
  catalogRevision: 'catalog-rev-1',
  options: [
    { resolution: '1080p', label: '1080p', costCredits: 790 },
    { resolution: '4k', label: '4K', costCredits: 1255 },
  ],
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function renderPanel(onStarted = vi.fn()) {
  render(
    <SeedancePreviewFinishPanel
      generationId="preview-1"
      status="succeeded"
      createdAt={new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()}
      accessToken="token-1"
      onStarted={onStarted}
    />,
  );
  return onStarted;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Make final in Studio', () => {
  it("offers both finishes at the server's prices and says how long is left", async () => {
    const fetchMock = vi.fn(async () => json(OFFER));
    vi.stubGlobal('fetch', fetchMock);
    renderPanel();

    expect(await screen.findByRole('button', { name: '1080p · 790 credits' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '4K · 1,255 credits' })).toBeTruthy();
    expect(screen.getByText('Finish within 5 days')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('/api/generations/preview-1/finish', {
      headers: { Authorization: 'Bearer token-1' },
    });
  });

  it('starts the chosen finish at the price shown, under a key it keeps until the server answers for certain', async () => {
    const posts: Array<{ headers: Record<string, string>; body: unknown }> = [];
    let answer: () => Response = () => new Response('<html>504</html>', { status: 504 });
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method !== 'POST') return json(OFFER);
      posts.push({ headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
      return answer();
    }));
    const onStarted = renderPanel();

    fireEvent.click(await screen.findByRole('button', { name: '4K · 1,255 credits' }));
    // A timed-out answer may have started the finish: the person is told to look before trying again.
    expect(await screen.findByText(SEEDANCE_PREVIEW_WORDS.unconfirmed)).toBeTruthy();

    answer = () => json({ success: true, generationId: 'finish-1' });
    fireEvent.click(screen.getByRole('button', { name: '4K · 1,255 credits' }));
    await waitFor(() => expect(onStarted).toHaveBeenCalledWith('finish-1'));

    expect(posts.map((post) => post.body)).toEqual([
      { resolution: '4k', expectedCostCredits: 1255 },
      { resolution: '4k', expectedCostCredits: 1255 },
    ]);
    // The retry replays the same key, so it can never start, or charge for, a second finish.
    expect(posts[0].headers['Idempotency-Key']).toBeTruthy();
    expect(posts[1].headers['Idempotency-Key']).toBe(posts[0].headers['Idempotency-Key']);
  });

  it("shows a refusal in the server's words, and asks again under a new key", async () => {
    const keys: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method !== 'POST') return json(OFFER);
      keys.push((init.headers as Record<string, string>)['Idempotency-Key']);
      return json({ code: 'cost_changed', error: 'The price of this run changed. Check the updated cost and generate again.' }, 409);
    }));
    renderPanel();

    fireEvent.click(await screen.findByRole('button', { name: '1080p · 790 credits' }));
    expect(await screen.findByText('The price of this run changed. Check the updated cost and generate again.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '1080p · 790 credits' }));
    await waitFor(() => expect(keys).toHaveLength(2));

    expect(keys[1]).not.toBe(keys[0]);
  });

  it('draws nothing for a preview still rendering, and only its closing words once the window has passed', async () => {
    const fetchMock = vi.fn(async () => json(OFFER));
    vi.stubGlobal('fetch', fetchMock);
    const { container, rerender } = render(
      <SeedancePreviewFinishPanel
        generationId="preview-1"
        status="processing"
        createdAt={new Date().toISOString()}
        accessToken="token-1"
        onStarted={vi.fn()}
      />,
    );
    expect(container.textContent).toBe('');

    rerender(
      <SeedancePreviewFinishPanel
        generationId="preview-2"
        status="succeeded"
        createdAt={new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString()}
        accessToken="token-1"
        onStarted={vi.fn()}
      />,
    );
    expect(screen.getByText(SEEDANCE_PREVIEW_WORDS.closed)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
