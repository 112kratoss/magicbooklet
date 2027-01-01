import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import SeedancePreviewFinishPanel from '@/components/SeedancePreviewFinishPanel';
import { SEEDANCE_PREVIEW_WORDS } from '../../ugc-mobile/lib/seedance-preview/seedance-preview';

/** Studio's Make final on a preview (owner, 2026-12-16 and 2026-12-26; lib/seedance-preview). */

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

function renderPanel(onStarted = vi.fn(), model = 'seedance-2-5', daysAgo = 1) {
  render(
    <SeedancePreviewFinishPanel
      generationId="preview-1"
      model={model}
      status="succeeded"
      createdAt={new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000).toISOString()}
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

  it('offers a Kling 4.5 preview its one finish, past the days a Seedance preview has, in its own words', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({
      ...OFFER,
      options: [{ resolution: '1080p', label: '1080p', costCredits: 221 }],
    })));
    renderPanel(vi.fn(), 'kling-4.5-preview', 9);

    expect(await screen.findByRole('button', { name: '1080p · 221 credits' })).toBeTruthy();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByText(
      'Render this preview again in full quality. It keeps the prompt, the pictures, the length and the shape.',
    )).toBeTruthy();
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

  it.each([
    ['a start still under way', 409, { code: 'submission_pending', error: 'Your run is being submitted.' }],
    ['the same key still starting', 409, { code: 'GENERATION_START_IN_PROGRESS', error: 'This start is already in progress.' }],
    ['a server fault that names no refusal', 500, { error: 'Failed to finish this preview.' }],
  ])('keeps its key after %s, so the next press cannot start a second finish', async (_case, status, body) => {
    // Review of #1102, finding 1: each of these answers may mean the finish started.
    const keys: string[] = [];
    let answer = () => json(body, status);
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method !== 'POST') return json(OFFER);
      keys.push((init.headers as Record<string, string>)['Idempotency-Key']);
      return answer();
    }));
    const onStarted = renderPanel();

    fireEvent.click(await screen.findByRole('button', { name: '1080p · 790 credits' }));
    expect(await screen.findByText(SEEDANCE_PREVIEW_WORDS.unconfirmed)).toBeTruthy();
    answer = () => json({ success: true, generationId: 'finish-1' });
    fireEvent.click(screen.getByRole('button', { name: '1080p · 790 credits' }));
    await waitFor(() => expect(onStarted).toHaveBeenCalledWith('finish-1'));

    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it('reads the prices again when the price changed, so the next press sends the new one', async () => {
    // Review of #1102, finding 6: a stale price was sent, and refused, on every press.
    let offer = OFFER;
    const gets = vi.fn(async () => json(offer));
    const posts: unknown[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method !== 'POST') return gets();
      posts.push(JSON.parse(String(init.body)));
      return posts.length === 1
        ? json({ code: 'cost_changed', error: 'The price of this run changed. Check the updated cost and generate again.' }, 409)
        : json({ success: true, generationId: 'finish-1' });
    }));
    const onStarted = renderPanel();

    fireEvent.click(await screen.findByRole('button', { name: '1080p · 790 credits' }));
    offer = { ...OFFER, options: [{ resolution: '1080p', label: '1080p', costCredits: 812 }, OFFER.options[1]] };
    expect(await screen.findByRole('button', { name: '1080p · 812 credits' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '1080p · 812 credits' }));
    await waitFor(() => expect(onStarted).toHaveBeenCalledWith('finish-1'));

    expect(gets).toHaveBeenCalledTimes(2);
    expect(posts[1]).toEqual({ resolution: '1080p', expectedCostCredits: 812 });
  });

  it('draws nothing for a preview still rendering, and only its closing words once the window has passed', async () => {
    const fetchMock = vi.fn(async () => json(OFFER));
    vi.stubGlobal('fetch', fetchMock);
    const { container, rerender } = render(
      <SeedancePreviewFinishPanel
        generationId="preview-1"
        model="seedance-2-5"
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
        model="seedance-2-5"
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
