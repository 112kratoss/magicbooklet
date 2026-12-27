import { readFileSync } from 'node:fs';
import path from 'node:path';

import { act, render, renderHook, screen } from '@testing-library/react';
import postcss, { type Rule } from 'postcss';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AppShellAccountFallback from '@/components/AppShellAccountFallback';
import { refreshWelcomeOffer, resetWelcomeOfferForTests, useWelcomeOfferCredits } from '@/lib/welcome-offer';
import { WELCOME_OFFER_FIGURE_PROPERTY, WELCOME_OFFER_RESTORE, WELCOME_OFFER_STORAGE_KEY } from '@/lib/welcome-offer-restore';
import { endWelcomePromise, resetWelcomePromiseForTests, WELCOME_PROMISE_STORAGE_KEY } from '@/lib/welcome-promise';
import {
  readWelcomeOffer,
  WELCOME_OFFER_OPENING_CREDITS,
  WELCOME_OFFER_PATH,
  WELCOME_OFFER_STALE_MS,
  welcomeCreditsLabel,
  welcomeFreeCreditsLabel,
  welcomeSignInLabel,
} from '../../ugc-mobile/lib/welcome-popup-policy/welcome-offer';

vi.mock('next/navigation', () => ({ usePathname: () => '/showcase' }));

// The owner, 2026-12-27, told that the amount is the server's but "25" was written into the top bar
// and the app: "buld that credit text function too".

const NOW = Date.parse('2026-12-27T10:00:00.000Z');
const root = document.documentElement;
const figure = () => root.style.getPropertyValue(WELCOME_OFFER_FIGURE_PROPERTY);
const restore = () => new Function(WELCOME_OFFER_RESTORE)();
const keptOffer = () => JSON.parse(window.localStorage.getItem(WELCOME_OFFER_STORAGE_KEY) ?? 'null');
const fetchMock = vi.fn<typeof fetch>();
const answers = (body: unknown, init?: ResponseInit) => fetchMock.mockImplementation(async () => Response.json(body, init));

function reset() {
  window.localStorage.clear();
  delete root.dataset.welcomePromise;
  delete root.dataset.authHint;
  resetWelcomePromiseForTests();
  resetWelcomeOfferForTests();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  fetchMock.mockReset();
  answers({ credits: 60 });
  vi.stubGlobal('fetch', fetchMock);
  reset();
});

afterEach(() => {
  reset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the shared rules', () => {
  it('reads the route’s answer, and nothing else as an offer or as none', () => {
    expect(readWelcomeOffer({ credits: 60 })).toEqual({ credits: 60 });
    expect(readWelcomeOffer({ credits: null })).toEqual({ credits: null });
    for (const value of [null, undefined, 60, {}, { error: 'x' }, { credits: 0 }, { credits: -5 }, { credits: 2.5 }, { credits: '60' }, { credits: Number.NaN }]) {
      expect(readWelcomeOffer(value)).toBeNull();
    }
  });

  it('words an amount, one credit included', () => {
    expect([welcomeCreditsLabel(60), welcomeCreditsLabel(1)]).toEqual(['60 credits', '1 credit']);
    expect([welcomeFreeCreditsLabel(60), welcomeFreeCreditsLabel(1)]).toEqual(['60 free credits', '1 free credit']);
    expect([welcomeSignInLabel(60), welcomeSignInLabel(null)]).toEqual(['Sign in for 60 free credits', 'Sign in']);
  });
});

describe('the top bar', () => {
  it('opens on the built-in figure, then says the server’s and keeps it for the next page', async () => {
    render(<AppShellAccountFallback />);
    expect(screen.getByRole('link', { name: 'Sign in for 25 free credits' })).toBeInTheDocument();

    expect(await screen.findByRole('link', { name: 'Sign in for 60 free credits' })).toBeInTheDocument();
    expect(figure()).toBe('"60"');
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(WELCOME_OFFER_PATH, { priority: 'low' });
    expect(keptOffer()).toEqual({ credits: 60, at: NOW });
  });

  it('is just "Sign in" while the program gives nothing', async () => {
    answers({ credits: null });
    render(<AppShellAccountFallback />);

    const link = await screen.findByRole('link', { name: 'Sign in' });
    expect(link).toHaveTextContent(/^Sign in$/);
    expect(root.dataset.welcomeOffer).toBe('off');
  });

  it('comes back when the program does', async () => {
    window.localStorage.setItem(WELCOME_OFFER_STORAGE_KEY, JSON.stringify({ credits: null, at: NOW - WELCOME_OFFER_STALE_MS }));
    restore();
    render(<AppShellAccountFallback />);
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument();

    expect(await screen.findByRole('link', { name: 'Sign in for 60 free credits' })).toBeInTheDocument();
    expect(root.dataset.welcomeOffer).toBeUndefined();
  });

  it('asks nothing where an account has signed in on this browser', () => {
    window.localStorage.setItem(WELCOME_PROMISE_STORAGE_KEY, '2026-11-09T10:00:00.000Z');
    resetWelcomePromiseForTests();

    render(<AppShellAccountFallback />);
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('asks where a session cookie turned out to hold no account, whose mark stays on the page', async () => {
    root.dataset.authHint = 'signed-in';
    render(<AppShellAccountFallback />);
    expect(await screen.findByRole('link', { name: 'Sign in for 60 free credits' })).toBeInTheDocument();
  });

  it('says one credit as one', async () => {
    answers({ credits: 1 });
    render(<AppShellAccountFallback />);
    expect(await screen.findByRole('link', { name: 'Sign in for 1 free credit' })).toHaveTextContent(/ free credit$/);
  });

  it('asks nothing there from a page drawn ahead of time either, whose first render still promises', () => {
    const html = renderToString(<AppShellAccountFallback />);
    window.localStorage.setItem(WELCOME_PROMISE_STORAGE_KEY, '2026-11-09T10:00:00.000Z');
    resetWelcomePromiseForTests();
    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.append(container);

    const view = render(<AppShellAccountFallback />, { container, hydrate: true });
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    view.unmount();
    container.remove();
  });
});

// Review of #1216: with two tabs open the bar drew 25 while its link said 60.
describe('another tab', () => {
  const keep = (value: unknown) => window.localStorage.setItem(WELCOME_OFFER_STORAGE_KEY, JSON.stringify(value));

  it.each([
    ['nothing', null],
    ['no offer', { credits: null, at: 0 }],
  ])('answered after this page’s inline script read %s: the drawn figure and the name agree', (_before, before) => {
    if (before) keep(before);
    restore();
    keep({ credits: 60, at: NOW });

    render(<AppShellAccountFallback />);
    expect(screen.getByRole('link', { name: 'Sign in for 60 free credits' })).toBeInTheDocument();
    expect(figure()).toBe('"60"');
    expect(root.dataset.welcomeOffer).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answered while this one is open: this one says it too, and does not ask again', () => {
    keep({ credits: 40, at: NOW - 60_000 });
    render(<AppShellAccountFallback />);

    keep({ credits: 60, at: NOW });
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: WELCOME_OFFER_STORAGE_KEY })); });
    expect(screen.getByRole('link', { name: 'Sign in for 60 free credits' })).toBeInTheDocument();
    expect(figure()).toBe('"60"');

    window.localStorage.removeItem(WELCOME_OFFER_STORAGE_KEY);
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: null })); });
    expect(screen.getByRole('link', { name: 'Sign in for 60 free credits' })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('another tab, while this one is not listening or is waiting', () => {
  const keep = (value: unknown) => window.localStorage.setItem(WELCOME_OFFER_STORAGE_KEY, JSON.stringify(value));

  it('answered after this one asked: this one’s late answer does not put the older figure back', async () => {
    let answer!: (response: Response) => void;
    fetchMock.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const { result } = renderHook(() => useWelcomeOfferCredits());
    const asking = refreshWelcomeOffer();

    vi.setSystemTime(NOW + 120_000);
    keep({ credits: 60, at: NOW + 120_000 });
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: WELCOME_OFFER_STORAGE_KEY })); });
    await act(async () => { answer(Response.json({ credits: 25 })); await asking; });

    expect(result.current).toBe(60);
    expect(keptOffer()).toEqual({ credits: 60, at: NOW + 120_000 });
  });

  // Every page load draws the bar twice: the server's, then the one that has read the cookie.
  it('did nothing: a bar drawn anew while the question is out still takes the answer', async () => {
    keep({ credits: 25, at: 0 });
    let answer!: (response: Response) => void;
    fetchMock.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    render(<AppShellAccountFallback />).unmount();
    render(<AppShellAccountFallback />);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => { answer(Response.json({ credits: 60 })); });
    expect(await screen.findByRole('link', { name: 'Sign in for 60 free credits' })).toBeInTheDocument();
    expect(figure()).toBe('"60"');
  });

  it('answered while no bar was drawn here: the bar that comes back says it, and does not ask', async () => {
    const first = render(<AppShellAccountFallback />);
    await screen.findByRole('link', { name: 'Sign in for 60 free credits' });
    first.unmount();

    vi.setSystemTime(NOW + WELCOME_OFFER_STALE_MS);
    keep({ credits: 80, at: NOW + WELCOME_OFFER_STALE_MS });
    render(<AppShellAccountFallback />);
    expect(screen.getByRole('link', { name: 'Sign in for 80 free credits' })).toBeInTheDocument();
    expect(figure()).toBe('"80"');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('a page left open', () => {
  const comeBack = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });

  it('asks again when the visitor comes back to it, and not within five minutes', async () => {
    render(<AppShellAccountFallback />);
    await screen.findByRole('link', { name: 'Sign in for 60 free credits' });

    answers({ credits: null });
    vi.setSystemTime(NOW + WELCOME_OFFER_STALE_MS - 1);
    await comeBack();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.setSystemTime(NOW + WELCOME_OFFER_STALE_MS);
    await comeBack();
    expect(await screen.findByRole('link', { name: 'Sign in' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('asks nothing once an account has signed in there', async () => {
    render(<AppShellAccountFallback />);
    await screen.findByRole('link', { name: 'Sign in for 60 free credits' });
    act(() => endWelcomePromise());

    vi.setSystemTime(NOW + WELCOME_OFFER_STALE_MS);
    await comeBack();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('asking the server', () => {
  it('once for every place that asks at the same time, and not again for five minutes', async () => {
    await Promise.all([refreshWelcomeOffer(), refreshWelcomeOffer()]);
    vi.setSystemTime(NOW + WELCOME_OFFER_STALE_MS - 1);
    await refreshWelcomeOffer();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    vi.setSystemTime(NOW + WELCOME_OFFER_STALE_MS);
    await refreshWelcomeOffer();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('counts the five minutes across pages, and not from a clock since set back', async () => {
    window.localStorage.setItem(WELCOME_OFFER_STORAGE_KEY, JSON.stringify({ credits: 40, at: NOW - 60_000 }));
    await refreshWelcomeOffer();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(renderHook(() => useWelcomeOfferCredits()).result.current).toBe(40);

    window.localStorage.setItem(WELCOME_OFFER_STORAGE_KEY, JSON.stringify({ credits: 40, at: NOW + 60_000 }));
    resetWelcomeOfferForTests();
    await refreshWelcomeOffer();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a refusal', () => answers({ error: 'Failed to load the welcome offer.' }, { status: 503 })],
    ['a page that is not the route’s', () => fetchMock.mockImplementation(async () => new Response('<!doctype html>'))],
    ['an answer without the amount', () => answers({})],
    ['no network', () => fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))],
  ])('keeps its figure on %s', async (_name, arrange) => {
    window.localStorage.setItem(WELCOME_OFFER_STORAGE_KEY, JSON.stringify({ credits: 40, at: 0 }));
    arrange();
    const { result } = renderHook(() => useWelcomeOfferCredits());
    await act(() => refreshWelcomeOffer());

    expect(result.current).toBe(40);
    expect(keptOffer()).toEqual({ credits: 40, at: 0 });
  });

  it('still says the new figure where the browser refuses storage', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('refused'); });
    const { result } = renderHook(() => useWelcomeOfferCredits());
    await act(() => refreshWelcomeOffer());
    expect(result.current).toBe(60);
    vi.restoreAllMocks();
  });
});

describe('before the page draws', () => {
  it('puts the kept figure on the root element, and marks an offer withdrawn', () => {
    window.localStorage.setItem(WELCOME_OFFER_STORAGE_KEY, JSON.stringify({ credits: 60, at: NOW }));
    restore();
    expect(figure()).toBe('"60"');
    expect(root.dataset.welcomeOffer).toBeUndefined();

    resetWelcomeOfferForTests();
    window.localStorage.setItem(WELCOME_OFFER_STORAGE_KEY, JSON.stringify({ credits: null, at: NOW }));
    restore();
    expect(figure()).toBe('');
    expect(root.dataset.welcomeOffer).toBe('off');
  });

  it.each([null, 'null', 'nonsense', '{}', '{"credits":"60"}', '{"credits":0}', '{"credits":"\\"}body{display:none"}'])(
    'draws nothing of its own from %j', (kept) => {
      if (kept !== null) window.localStorage.setItem(WELCOME_OFFER_STORAGE_KEY, kept);
      expect(restore).not.toThrow();
      expect(figure()).toBe('');
      expect(root.dataset.welcomeOffer).toBeUndefined();
    });

  it('is inline in the root layout, and the style sheet draws the figure from it', () => {
    const layout = readFileSync(path.join(process.cwd(), 'src/app/layout.tsx'), 'utf8');
    expect(layout).toContain('__html: WELCOME_OFFER_RESTORE');

    const rules = new Map<string, Rule>();
    postcss.parse(readFileSync(path.join(process.cwd(), 'src/app/globals.css'), 'utf8')).walkRules((rule) => { rules.set(rule.selector, rule); });
    const declaration = (selector: string, prop: string) => rules.get(selector)?.nodes
      .find((node) => node.type === 'decl' && node.prop === prop)?.toString();
    expect(declaration('.welcome-offer-figure::before', 'content')).toBe(`content: var(${WELCOME_OFFER_FIGURE_PROPERTY}, var(--welcome-offer-opening))`);
    expect(declaration("html[data-welcome-offer='off'] .welcome-offer-only", 'display')).toBe('display: none');
  });

  it('draws one HTML for everyone, on the opening figure', () => {
    window.localStorage.setItem(WELCOME_OFFER_STORAGE_KEY, JSON.stringify({ credits: 60, at: NOW }));
    const html = renderToString(<AppShellAccountFallback />);
    expect(html).toContain(`aria-label="Sign in for ${WELCOME_OFFER_OPENING_CREDITS} free credits"`);
    expect(html).toContain('welcome-offer-figure');
  });
});
