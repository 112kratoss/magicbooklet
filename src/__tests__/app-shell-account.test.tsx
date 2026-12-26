import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AppShellAccount, { AGENT_ACCESS_MAY_REMAIN_MESSAGE } from '@/components/AppShellAccount';
import AppShellAccountFallback from '@/components/AppShellAccountFallback';
import AlertsBadge from '@/components/AlertsBadge';
import FeedbackViewport from '@/components/FeedbackViewport';
import { APP_NAV_ITEMS } from '@/components/app-shell-nav';
import { readFeedbackSnapshot, resetFeedbackState } from '@/components/feedback-state';
import { APP_SHELL_CREDITS_DIGITS_STORAGE_KEY } from '@/lib/app-shell-account-restore';
import { OWN_PROFILE_COLUMNS } from '@/lib/browser-account-reads';
import { wasSignedOutInBrowser } from '@/lib/browser-sign-out';
import { AGENT_ACCESS_NOT_ENDED_CODE } from '@/lib/mobile-push-unregister-service';
import { resetShowcaseFeedEventQueueForTests, sendShowcaseFeedEvent } from '@/app/showcase/ShowcaseFeedInteraction';
import { FEED_EVENT_OUTBOX_STORAGE_KEY } from '@/app/showcase/feed-event-outbox';
import type { ShowcaseFeedItem } from '@/lib/showcase';
import { resetWelcomePromiseForTests, WELCOME_PROMISE_STORAGE_KEY } from '@/lib/welcome-promise';
import { unsignedJwt } from '@/__tests__/fixtures/unsigned-jwt';

/** A fresh browser for the welcome promise: no record, no mark on the root (`welcome-promise.ts`). */
function forgetWelcomePromise() {
  window.localStorage.removeItem(WELCOME_PROMISE_STORAGE_KEY);
  window.localStorage.removeItem('magicbooklet.welcome-promise.spent.v1');
  delete document.documentElement.dataset.welcomePromise;
  resetWelcomePromiseForTests();
}

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  getUser: vi.fn(),
  onAuthStateChange: vi.fn(),
  select: vi.fn(),
  eq: vi.fn(),
  maybeSingle: vi.fn(),
  signOut: vi.fn(),
  clearPersistedCreatorData: vi.fn(),
  router: { push: vi.fn() },
  pathname: '/' as string | null,
}));

const SUPABASE_URL = 'https://project-ref.supabase.co';
const AUTH_COOKIE = 'sb-project-ref-auth-token';

function clearCookies() {
  for (const part of document.cookie.split(';')) {
    const name = part.trim().split('=', 1)[0];
    if (name) document.cookie = `${name}=; Max-Age=0; Path=/`;
  }
}

/** What auth-js returns when Supabase Auth cannot be reached. */
const unreachable = Object.assign(new Error('Failed to fetch'), { name: 'AuthRetryableFetchError', status: 0 });

/** jsdom cannot load another document; the menu's own click handlers still run. */
function clickWithoutLeaving(link: HTMLElement) {
  const stayOnPage = (event: MouseEvent) => event.preventDefault();
  document.addEventListener('click', stayOnPage);
  try {
    fireEvent.click(link);
  } finally {
    document.removeEventListener('click', stayOnPage);
  }
}

const authenticatedSession = {
  access_token: unsignedJwt({ sub: 'user-1', session_id: 'session-1' }),
  refresh_token: 'refresh-token',
  expires_in: 3600,
  token_type: 'bearer',
  user: {
    id: 'user-1',
    email: 'creator@example.com',
    app_metadata: {},
    user_metadata: {},
    aud: 'authenticated',
    created_at: '2026-01-01T00:00:00.000Z',
  },
};

let appShellAuthCallback: ((event: string, session: typeof authenticatedSession | null) => void) | null = null;

vi.mock('next/navigation', () => ({
  useRouter: () => mocks.router,
  usePathname: () => mocks.pathname,
}));

vi.mock('@/lib/persisted-media', () => ({
  clearPersistedCreatorData: mocks.clearPersistedCreatorData,
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: mocks.getSession,
      getUser: mocks.getUser,
      onAuthStateChange: mocks.onAuthStateChange,
      signOut: mocks.signOut,
    },
    from: () => ({ select: mocks.select }),
  },
}));

describe('AppShellAccount', () => {
  beforeEach(() => {
    mocks.getSession.mockReset();
    mocks.getUser.mockReset();
    mocks.onAuthStateChange.mockReset();
    mocks.select.mockReset();
    mocks.eq.mockReset();
    mocks.maybeSingle.mockReset();
    mocks.signOut.mockReset();
    mocks.clearPersistedCreatorData.mockReset();
    mocks.router.push.mockReset();
    mocks.pathname = '/';
    appShellAuthCallback = null;
    forgetWelcomePromise();
    mocks.signOut.mockResolvedValue({ error: null });
    mocks.clearPersistedCreatorData.mockResolvedValue(undefined);

    mocks.getSession.mockResolvedValue({ data: { session: authenticatedSession } });
    mocks.getUser.mockResolvedValue({
      data: { user: authenticatedSession.user },
      error: null,
    });
    mocks.onAuthStateChange.mockImplementation((callback) => {
      appShellAuthCallback = callback;
      queueMicrotask(() => {
        callback('SIGNED_IN', authenticatedSession);
        callback('INITIAL_SESSION', authenticatedSession);
      });
      return {
        data: { subscription: { unsubscribe: vi.fn() } },
      };
    });
    mocks.select.mockReturnValue({ eq: mocks.eq });
    mocks.eq.mockReturnValue({ maybeSingle: mocks.maybeSingle });
    mocks.maybeSingle.mockResolvedValue({
      data: {
        display_name: 'Test Creator',
        avatar_url: null,
        credits: 1295,
      },
    });
  });

  it('loads the real profile fields and displays the stored credit balance', async () => {
    render(<AppShellAccount />);

    expect(await screen.findByText('1295 credits')).toBeInTheDocument();
    expect(mocks.select).toHaveBeenCalledWith(OWN_PROFILE_COLUMNS);
    await waitFor(() => expect(mocks.eq).toHaveBeenCalledWith('id', 'user-1'));
    expect(mocks.getUser).toHaveBeenCalledWith(authenticatedSession.access_token);
    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.maybeSingle).toHaveBeenCalledTimes(1);
  });

  it('links the signed-in account menu to Invite & Earn', async () => {
    render(<AppShellAccount />);

    fireEvent.click(await screen.findByRole('button', { name: 'Open account menu for Test Creator' }));

    expect(screen.getByRole('menuitem', { name: /Invite & Earn/i })).toHaveAttribute('href', '/invite');
    expect(screen.getByText('Earn credits')).toBeInTheDocument();
  });

  it('shows the balance in the top bar alone, the number by itself on a phone', async () => {
    render(<AppShellAccount />);

    const balance = await screen.findByRole('link', { name: '1295 credits' });
    expect(balance).toHaveAttribute('href', '/pricing');
    // Drawn at every width now: the phone layout had no balance anywhere.
    expect(balance.className).not.toMatch(/(^|\s)hidden(\s|$)/);
    expect(within(balance).getByText('1295')).toHaveClass('sm:hidden');

    fireEvent.click(screen.getByRole('button', { name: 'Open account menu for Test Creator' }));

    // The balance is the bar's alone: the menu's Profile row used to carry it too.
    const menu = screen.getByRole('menu', { name: 'Account' });
    expect(within(menu).queryByText(/1295/)).not.toBeInTheDocument();
  });

  it('opens the account menu on the navigation\'s Profile, and gives its press to the shell on the way', async () => {
    const onNavigate = vi.fn();
    render(<AppShellAccount pathname="/creations" onNavigate={onNavigate} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Open account menu for Test Creator' }));

    const navProfile = APP_NAV_ITEMS.find((item) => item.id === 'profile')!;
    const profile = screen.getByRole('menuitem', { name: navProfile.label });
    expect(profile).toHaveAttribute('href', navProfile.href);
    // Named as the navigation's tab, which a page's leave guard lets through
    // when it is open (src/lib/use-leave-guard.ts).
    expect(profile).toHaveAttribute('data-app-nav-tab', navProfile.id);
    expect(profile).not.toHaveAttribute('aria-current');
    expect(screen.getAllByRole('menuitem')[0]).toBe(profile);

    clickWithoutLeaving(profile);
    // The shell's click decides, as for the navigation's Profile: on Profile it
    // scrolls to the top rather than loading the page again.
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate.mock.calls[0][1]).toBe(navProfile);
    expect(screen.queryByRole('menu', { name: 'Account' })).not.toBeInTheDocument();
  });

  it('marks the menu\'s Profile as the current page under Profile, as the navigation does', async () => {
    render(<AppShellAccount pathname="/profile/edit" />);

    fireEvent.click(await screen.findByRole('button', { name: 'Open account menu for Test Creator' }));

    const profile = screen.getByRole('menuitem', { name: 'Profile' });
    expect(profile).toHaveAttribute('aria-current', 'page');
    // With no shell to keep the press on the page, a leave guard must still ask.
    expect(profile).not.toHaveAttribute('data-app-nav-tab');
  });

  it('closes the account menu when the page under it changes, as after a leave the page held', async () => {
    const { rerender } = render(<AppShellAccount pathname="/post/new" />);

    fireEvent.click(await screen.findByRole('button', { name: 'Open account menu for Test Creator' }));
    rerender(<AppShellAccount pathname="/post/new" />);
    expect(screen.getByRole('menu', { name: 'Account' })).toBeInTheDocument();

    rerender(<AppShellAccount pathname="/profile" />);
    expect(screen.queryByRole('menu', { name: 'Account' })).not.toBeInTheDocument();
  });

  it('links the account menu to the credit history, after Invite & Earn, and closes on the way', async () => {
    render(<AppShellAccount />);

    fireEvent.click(await screen.findByRole('button', { name: 'Open account menu for Test Creator' }));

    const items = screen.getAllByRole('menuitem');
    const creditHistory = screen.getByRole('menuitem', { name: 'Credit history' });
    expect(creditHistory).toHaveAttribute('href', '/credits');
    expect(items.indexOf(creditHistory)).toBe(items.indexOf(screen.getByRole('menuitem', { name: /Invite & Earn/ })) + 1);

    clickWithoutLeaving(creditHistory);
    expect(screen.queryByRole('menu', { name: 'Account' })).not.toBeInTheDocument();
  });

  // A signed-in refresh drew "Sign in", then "Credits" and the avatar, then "617 credits", and each
  // moved the bell, Create and the search field sideways (owner's screen recording, 2026-11-14).
  // The slot keeps the signed-in shape until the session check answers, and the balance's place
  // until the profile does.
  describe('while the account loads', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('holds the signed-in shape, never "Sign in", until the session check answers', async () => {
      mocks.onAuthStateChange.mockImplementation((callback) => {
        appShellAuthCallback = callback;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      });
      const { container } = render(<AppShellAccount />);

      expect(container.querySelector('.app-shell-credits-pending')).not.toBeNull();
      expect(screen.queryByRole('link', { name: /Sign in/ })).toBeNull();

      act(() => appShellAuthCallback?.('INITIAL_SESSION', null));

      expect(await screen.findByRole('link', { name: 'Sign in for 25 free credits' })).toBeInTheDocument();
      expect(container.querySelector('.app-shell-credits-pending')).toBeNull();
    });

    it('holds the balance\'s place until the profile is read, and keeps its width for the next page', async () => {
      let answerProfile!: (value: { data: { display_name: string; avatar_url: null; credits: number } }) => void;
      mocks.maybeSingle.mockReturnValueOnce(new Promise((resolve) => {
        answerProfile = resolve;
      }));
      render(<AppShellAccount />);

      const balance = await screen.findByRole('link', { name: 'Credits' });
      expect(balance.querySelector('.app-shell-credits-pending')).not.toBeNull();
      expect(balance).not.toHaveTextContent(/^Credits$/);
      // No letters while the profile is read: the email's first stood in, then gave way to the
      // name's (sweep of 2026-11-18).
      const account = screen.getByRole('button', { name: /^Open account menu for / });
      expect(account.textContent).toBe('');

      await act(async () => answerProfile({ data: { display_name: 'Test Creator', avatar_url: null, credits: 1295 } }));

      expect(await screen.findByRole('link', { name: '1295 credits' })).toBeInTheDocument();
      expect(window.localStorage.getItem(APP_SHELL_CREDITS_DIGITS_STORAGE_KEY)).toBe('4');
      expect(screen.getByRole('button', { name: 'Open account menu for Test Creator' })).toHaveTextContent(/^TC$/);
    });

    it('says "Credits" when the profile was read without a balance', async () => {
      mocks.maybeSingle.mockResolvedValueOnce({ data: null });
      render(<AppShellAccount />);

      await waitFor(() => expect(screen.getByRole('link', { name: 'Credits' })).toHaveTextContent(/^Credits$/));
      expect(document.querySelector('.app-shell-credits-pending')).toBeNull();
    });

    // Review of #811: the session kept while Supabase Auth could not answer has no profile read
    // coming, so a held place would stay blank until the tab came back.
    it('says "Credits", not a blank place, while Supabase Auth cannot answer', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
      mocks.getUser.mockResolvedValue({ data: { user: null }, error: { ...unreachable, name: 'AuthRetryableFetchError', status: 503 } });
      render(<AppShellAccount />);

      expect(await screen.findByRole('button', { name: 'Open account menu for creator' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Credits' })).toHaveTextContent(/^Credits$/);
      expect(document.querySelector('.app-shell-credits-pending')).toBeNull();

      // Nor after the second check fails too.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(mocks.getUser).toHaveBeenCalledTimes(2);
      expect(screen.getByRole('link', { name: 'Credits' })).toHaveTextContent(/^Credits$/);
      expect(mocks.select).not.toHaveBeenCalled();
    });
  });

  it('does not publish a stale or forged browser session as authenticated', async () => {
    mocks.getUser.mockResolvedValue({
      data: { user: null },
      error: { name: 'AuthApiError', message: 'invalid JWT: unable to parse or verify signature', status: 403, code: 'bad_jwt' },
    });

    render(<AppShellAccount />);

    expect(await screen.findByRole('link', { name: 'Sign in for 25 free credits' })).toBeInTheDocument();
    expect(mocks.select).not.toHaveBeenCalled();
    // Nor is it taken for an account that signed in here: the welcome promise stands.
    expect(window.localStorage.getItem(WELCOME_PROMISE_STORAGE_KEY)).toBeNull();
  });

  // The header's check is the page's shared one (`browser-account-reads.ts`), given again for a few
  // seconds. A user Supabase says changed is checked anew: the shared answer names the old one.
  it('asks Supabase Auth again when Supabase says the user changed, though the token did not', async () => {
    render(<AppShellAccount />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open account menu for Test Creator' }));
    expect(screen.getByText('creator@example.com')).toBeInTheDocument();
    expect(mocks.getUser).toHaveBeenCalledTimes(1);

    const renamed = { ...authenticatedSession.user, email: 'renamed@example.com' };
    mocks.getUser.mockResolvedValueOnce({ data: { user: renamed }, error: null });
    act(() => appShellAuthCallback?.('USER_UPDATED', { ...authenticatedSession, user: renamed }));

    expect(await screen.findByText('renamed@example.com')).toBeInTheDocument();
    expect(mocks.getUser).toHaveBeenCalledTimes(2);
  });

  // Owner, 2026-11-09: an account made before the welcome program signed in, opened Home and
  // signed out, and the top bar still read "Sign in · 25 free credits" ("Still says 25"). They
  // chose "Any sign-in ends it". The header is on every page an account opens, and an account it
  // has verified is enough: what the account was told about its welcome credits plays no part.
  describe('the welcome promise', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('ends for this browser once the header has verified an account, whatever its welcome credits', async () => {
      render(<AppShellAccount />);

      expect(await screen.findByText('1295 credits')).toBeInTheDocument();
      expect(window.localStorage.getItem(WELCOME_PROMISE_STORAGE_KEY)).not.toBeNull();
      expect(document.documentElement.dataset.welcomePromise).toBe('spent');
    });

    it('leaves the header reading just "Sign in" after the account signs out', async () => {
      render(<AppShellAccount />);
      fireEvent.click(await screen.findByRole('button', { name: 'Open account menu for Test Creator' }));

      fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));

      await waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith('/login'));
      expect(screen.getByRole('link', { name: 'Sign in' })).toHaveTextContent(/^Sign in$/);
    });

    it('stands for a guest’s session', async () => {
      mocks.getUser.mockResolvedValue({
        data: { user: { ...authenticatedSession.user, is_anonymous: true } },
        error: null,
      });
      render(<AppShellAccount />);

      expect(await screen.findByRole('button', { name: 'Open account menu for Test Creator' })).toBeInTheDocument();
      expect(window.localStorage.getItem(WELCOME_PROMISE_STORAGE_KEY)).toBeNull();
    });

    // Review of #746: through an outage the header keeps the account, and one signing out from
    // that page would otherwise still be promised the credits it had.
    it('ends for an account the header keeps while Supabase Auth cannot answer', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
      mocks.getUser.mockResolvedValue({ data: { user: null }, error: unreachable });

      render(<AppShellAccount />);

      expect(await screen.findByRole('button', { name: 'Open account menu for creator' })).toBeInTheDocument();
      expect(window.localStorage.getItem(WELCOME_PROMISE_STORAGE_KEY)).not.toBeNull();
    });

    it('stands for a guest’s session the header keeps while Supabase Auth cannot answer', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
      const guest = { ...authenticatedSession, user: { ...authenticatedSession.user, is_anonymous: true } };
      mocks.onAuthStateChange.mockImplementation((callback) => {
        queueMicrotask(() => callback('INITIAL_SESSION', guest));
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      });
      mocks.getUser.mockResolvedValue({ data: { user: null }, error: unreachable });

      render(<AppShellAccount />);

      expect(await screen.findByRole('button', { name: 'Open account menu for creator' })).toBeInTheDocument();
      expect(window.localStorage.getItem(WELCOME_PROMISE_STORAGE_KEY)).toBeNull();
    });
  });

  // Audit 01-10: an Auth outage is not a sign-out.
  describe('when Supabase Auth cannot answer the session check', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('keeps the account in the header and checks once more two seconds later', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
      mocks.getUser
        .mockResolvedValueOnce({ data: { user: null }, error: unreachable })
        .mockResolvedValueOnce({ data: { user: authenticatedSession.user }, error: null });

      render(<AppShellAccount />);

      expect(await screen.findByRole('button', { name: 'Open account menu for creator' })).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: 'Sign in for 25 free credits' })).toBeNull();
      expect(mocks.select).not.toHaveBeenCalled();
      expect(mocks.getUser).toHaveBeenCalledTimes(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });

      expect(await screen.findByText('1295 credits')).toBeInTheDocument();
      expect(mocks.getUser).toHaveBeenCalledTimes(2);
    });

    it('signs the header out when the second check is refused, and asks no third time', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
      mocks.getUser
        .mockResolvedValueOnce({ data: { user: null }, error: { ...unreachable, name: 'AuthRetryableFetchError', status: 503 } })
        .mockResolvedValueOnce({ data: { user: null }, error: { name: 'AuthApiError', message: 'Session from session_id claim in JWT does not exist', status: 403, code: 'session_not_found' } });

      render(<AppShellAccount />);
      expect(await screen.findByRole('button', { name: 'Open account menu for creator' })).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });

      // Signed out, and promised nothing: the account the header kept signed in here before its
      // session ended (owner, 2026-11-09: "Any sign-in ends it"; review of #746).
      expect(await screen.findByRole('link', { name: 'Sign in' })).toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(mocks.getUser).toHaveBeenCalledTimes(2);
      expect(mocks.select).not.toHaveBeenCalled();
    });
  });

  // Audit 03-4: a purchase or a reward that lands while the tab is hidden.
  it('re-reads the balance when the tab comes back after half a minute, and not more often', async () => {
    const addDocumentListener = vi.spyOn(document, 'addEventListener');
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const start = new Date('2026-10-15T08:00:00.000Z').getTime();
      vi.setSystemTime(start);
      render(<AppShellAccount />);
      expect(await screen.findByText('1295 credits')).toBeInTheDocument();
      // The balance can be on screen before the effect that listens for the tab
      // has run: effects run after the paint. On main's slower runner the clock
      // was moved first, the listener started its 30 s at +29 s, and the re-read
      // due at +31 s never came. The clock moves only once the listener is armed.
      await waitFor(() => expect(addDocumentListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function)));
      expect(mocks.maybeSingle).toHaveBeenCalledTimes(1);
      mocks.maybeSingle.mockResolvedValue({ data: { credits: 2000 } });
      const comeBack = () => act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });

      vi.setSystemTime(start + 29_000);
      comeBack();
      expect(mocks.maybeSingle).toHaveBeenCalledTimes(1);

      vi.setSystemTime(start + 31_000);
      comeBack();
      expect(await screen.findByText('2000 credits')).toBeInTheDocument();
      expect(mocks.maybeSingle).toHaveBeenCalledTimes(2);

      vi.setSystemTime(start + 45_000);
      comeBack();
      expect(mocks.maybeSingle).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      addDocumentListener.mockRestore();
    }
  });

  it('reveals initials when the account avatar cannot load', async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: {
        display_name: 'Test Creator',
        avatar_url: 'https://broken.example/avatar.png',
        credits: 1295,
      },
    });
    const { container } = render(<AppShellAccount />);
    expect(await screen.findByText('1295 credits')).toBeInTheDocument();

    const avatar = container.querySelector('img');
    expect(avatar).not.toBeNull();
    fireEvent.error(avatar!);

    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText('TC')).toBeInTheDocument();
  });

  it('does not let a previous user credit refresh overwrite the next account', async () => {
    render(<AppShellAccount />);
    expect(await screen.findByText('1295 credits')).toBeInTheDocument();

    let resolveOldCredits!: (value: { data: { credits: number } }) => void;
    mocks.maybeSingle
      .mockImplementationOnce(() => new Promise((resolve) => {
        resolveOldCredits = resolve;
      }))
      .mockResolvedValueOnce({
        data: {
          display_name: 'Second Creator',
          avatar_url: null,
          credits: 77,
        },
      });

    // `credits_updated` is a one-shot event and the listener only issues a fetch once
    // `session` has landed — `refreshCredits` returns early on a falsy `session.user.id`.
    // Nothing rendered while the menu is closed is derived from `session` alone
    // (`displayName` and `avatarUrl` both fall back to `profile`), so awaiting the credit
    // balance above proves `profile` arrived, not that the listener is live yet. Dispatch
    // until it registers rather than assuming one instant: the listener calls `maybeSingle`
    // synchronously, so the guard below cannot overshoot two calls.
    await waitFor(() => {
      if (mocks.maybeSingle.mock.calls.length < 2) {
        act(() => window.dispatchEvent(new Event('credits_updated')));
      }
      expect(mocks.maybeSingle).toHaveBeenCalledTimes(2);
    });

    const secondSession = {
      ...authenticatedSession,
      access_token: 'second-access-token',
      user: {
        ...authenticatedSession.user,
        id: 'user-2',
        email: 'second@example.com',
      },
    };
    mocks.getUser.mockResolvedValueOnce({ data: { user: secondSession.user }, error: null });
    act(() => appShellAuthCallback?.('SIGNED_IN', secondSession));

    expect(await screen.findByText('77 credits')).toBeInTheDocument();
    await act(async () => {
      resolveOldCredits({ data: { credits: 9999 } });
    });

    expect(screen.getByText('77 credits')).toBeInTheDocument();
    expect(screen.queryByText('9999 credits')).toBeNull();
  });
  // The welcome popup holds the new balance back until its figure lands, then
  // announces it: the header moves with the landing, not a read later.
  it('draws the balance a credits_updated event carries at once, while its read is still out', async () => {
    render(<AppShellAccount />);
    expect(await screen.findByText('1295 credits')).toBeInTheDocument();
    mocks.maybeSingle.mockImplementation(() => new Promise(() => {}));
    await waitFor(() => {
      act(() => window.dispatchEvent(new CustomEvent('credits_updated', { detail: { credits: 1320 } })));
      expect(screen.getByText('1320 credits')).toBeInTheDocument();
    });
  });

  it('takes no announced balance for an account that is no longer the one shown', async () => {
    render(<AppShellAccount />);
    expect(await screen.findByText('1295 credits')).toBeInTheDocument();
    mocks.getUser.mockImplementationOnce(() => new Promise(() => {}));
    act(() => appShellAuthCallback?.('SIGNED_IN', {
      ...authenticatedSession,
      access_token: 'second-access-token',
      user: { ...authenticatedSession.user, id: 'user-2' },
    }));
    act(() => window.dispatchEvent(new CustomEvent('credits_updated', { detail: { credits: 9999 } })));
    expect(screen.queryByText('9999 credits')).toBeNull();
  });

  it('invalidates a pending credit refresh immediately when another account starts verification', async () => {
    render(<AppShellAccount />);
    expect(await screen.findByText('1295 credits')).toBeInTheDocument();
    let resolveCredits!: (value: { data: { credits: number } }) => void;
    mocks.maybeSingle.mockImplementationOnce(() => new Promise((resolve) => {
      resolveCredits = resolve;
    }));
    await waitFor(() => {
      if (mocks.maybeSingle.mock.calls.length < 2) {
        act(() => window.dispatchEvent(new Event('credits_updated')));
      }
      expect(mocks.maybeSingle).toHaveBeenCalledTimes(2);
    });
    // Hold verification open: effect cleanup cannot protect this interval.
    mocks.getUser.mockImplementationOnce(() => new Promise(() => {}));
    act(() => appShellAuthCallback?.('SIGNED_IN', {
      ...authenticatedSession,
      access_token: 'second-access-token',
      user: { ...authenticatedSession.user, id: 'user-2' },
    }));
    await act(async () => resolveCredits({ data: { credits: 9999 } }));
    expect(screen.queryByText('9999 credits')).toBeNull();
  });

  describe('sign-out', () => {
    async function openAccountMenu() {
      render(<AppShellAccount />);
      fireEvent.click(await screen.findByRole('button', { name: 'Open account menu for Test Creator' }));
    }

    afterEach(() => {
      clearCookies();
      vi.unstubAllEnvs();
      window.localStorage.clear();
    });

    // Audit 04-4: auth-js keeps the session when its logout call fails, and
    // /login sends a browser holding one straight back.
    it('ends the session in this browser and lands on /login when the logout call fails', async () => {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL);
      document.cookie = `${AUTH_COOKIE}.0=chunk-zero; Path=/`;
      document.cookie = `${AUTH_COOKIE}.1=chunk-one; Path=/`;
      document.cookie = `${AUTH_COOKIE}-code-verifier=verifier; Path=/`;
      document.cookie = 'sb-another-project-auth-token=theirs; Path=/';
      mocks.signOut.mockResolvedValue({ error: unreachable });
      await openAccountMenu();

      fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));

      await waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith('/login'));
      expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' });
      expect(document.cookie).toBe('sb-another-project-auth-token=theirs');
      // An account signed in here: no welcome credits promised (owner, 2026-11-09).
      expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument();
    });

    it('ends the session in this browser when the sign-out throws', async () => {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL);
      document.cookie = `${AUTH_COOKIE}=session; Path=/`;
      mocks.signOut.mockRejectedValue(new Error('Lock broken'));
      await openAccountMenu();

      fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));

      await waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith('/login'));
      expect(document.cookie).toBe('');
    });

    it('leaves the cookies to Supabase when it ends the session itself', async () => {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL);
      document.cookie = `${AUTH_COOKIE}=session; Path=/`;
      await openAccountMenu();

      fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));

      await waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith('/login'));
      // auth-js removes them itself on success; the mock does not.
      expect(document.cookie).toBe(`${AUTH_COOKIE}=session`);
    });

    it('shows that it is signing out while Supabase answers, and signs out once', async () => {
      let resolveSignOut!: (value: { error: null }) => void;
      mocks.signOut.mockImplementation(() => new Promise((resolve) => {
        resolveSignOut = resolve;
      }));
      await openAccountMenu();

      fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));

      const pending = await screen.findByRole('menuitem', { name: 'Signing out…' });
      expect(pending).toBeDisabled();
      expect(pending).toHaveAttribute('aria-busy', 'true');
      await waitFor(() => expect(mocks.signOut).toHaveBeenCalledTimes(1));
      fireEvent.click(pending);
      expect(mocks.router.push).not.toHaveBeenCalled();

      await act(async () => {
        resolveSignOut({ error: null });
      });

      await waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith('/login'));
      expect(mocks.signOut).toHaveBeenCalledTimes(1);
    });

    // The check and read the header shares with the page (`browser-account-reads.ts`) go with the
    // session: the next account to sign in here, or the same one again, is checked and read anew.
    it('leaves nothing it checked or read for the next session in this browser', async () => {
      const view = render(<AppShellAccount />);
      fireEvent.click(await screen.findByRole('button', { name: 'Open account menu for Test Creator' }));
      expect(mocks.getUser).toHaveBeenCalledTimes(1);
      expect(mocks.maybeSingle).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));
      await waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith('/login'));
      view.unmount();

      render(<AppShellAccount />);
      expect(await screen.findByText('1295 credits')).toBeInTheDocument();
      expect(mocks.getUser).toHaveBeenCalledTimes(2);
      expect(mocks.maybeSingle).toHaveBeenCalledTimes(2);
    });

    // A sign-out in another tab reaches this one as SIGNED_OUT (auth-js tells every tab of it). On
    // a page with no provider of its own, Pricing's, the header is what forgets (review of #889).
    it('forgets what it checked and read when the session ends in another tab', async () => {
      render(<AppShellAccount />);
      expect(await screen.findByText('1295 credits')).toBeInTheDocument();
      expect(mocks.getUser).toHaveBeenCalledTimes(1);
      expect(mocks.maybeSingle).toHaveBeenCalledTimes(1);

      act(() => appShellAuthCallback?.('SIGNED_OUT', null));
      await waitFor(() => expect(screen.queryByText('1295 credits')).toBeNull());

      act(() => appShellAuthCallback?.('SIGNED_IN', authenticatedSession));
      expect(await screen.findByText('1295 credits')).toBeInTheDocument();
      expect(mocks.getUser).toHaveBeenCalledTimes(2);
      expect(mocks.maybeSingle).toHaveBeenCalledTimes(2);
    });

    it('clears the account\'s creator media and drafts before the session ends', async () => {
      const order: string[] = [];
      mocks.clearPersistedCreatorData.mockImplementation(async () => {
        order.push('clear');
      });
      mocks.signOut.mockImplementation(async () => {
        order.push('signOut');
        return { error: null };
      });
      await openAccountMenu();

      fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));

      await waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith('/login'));
      expect(mocks.clearPersistedCreatorData).toHaveBeenCalledWith('user-1');
      expect(order).toEqual(['clear', 'signOut']);
      expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'local' });
    });

    // The browser's other tabs read the mark as their session ends, and a creator page there
    // clears, where a lapse keeps it (owner, 2026-11-01).
    // Review finding 5: the feed-event outbox holds the viewer's watch history
    // (post, session and delivery ids, dwell, progress), which outlived a
    // sign-out by up to a day.
    it('sends the viewer’s queued feed events while the session still works, and leaves none of theirs in the browser', async () => {
      resetShowcaseFeedEventQueueForTests();
      const order: string[] = [];
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (url === '/api/showcase/feed/events') order.push('events');
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }));
      mocks.signOut.mockImplementation(async () => {
        order.push('signOut');
        return { error: null };
      });
      const entry = (id: string, identity: string) => ({
        id, identity, owner: 'another-tab', queuedAt: Date.now(), body: { clientEventId: id, eventType: 'dwell' },
      });
      window.localStorage.setItem(FEED_EVENT_OUTBOX_STORAGE_KEY, JSON.stringify({
        version: 1,
        entries: [entry('theirs-elsewhere', 'user:user-1'), entry('someone-else', 'user:user-2')],
      }));
      try {
        await sendShowcaseFeedEvent({
          item: { id: 'post-1', recommendation: { deliveryId: 'delivery-1', position: 1 } } as unknown as ShowcaseFeedItem,
          eventType: 'impression',
          sourceSurface: 'feed',
          accessToken: authenticatedSession.access_token,
          feedSessionId: 'session-feed',
        });
        await openAccountMenu();

        fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));

        await waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith('/login'));
        expect(order).toEqual(['events', 'signOut']);
        const left = JSON.parse(window.localStorage.getItem(FEED_EVENT_OUTBOX_STORAGE_KEY) ?? '{"entries":[]}').entries
          .map(({ id }: { id: string }) => id);
        expect(left).toEqual(['someone-else']);
      } finally {
        vi.unstubAllGlobals();
        resetShowcaseFeedEventQueueForTests();
      }
    });

    it('marks the sign-out for the browser’s other tabs before the session ends', async () => {
      let markedAsItEnded = false;
      mocks.signOut.mockImplementation(async () => {
        markedAsItEnded = wasSignedOutInBrowser(authenticatedSession.access_token);
        return { error: null };
      });
      await openAccountMenu();

      fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));

      await waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith('/login'));
      expect(markedAsItEnded).toBe(true);
    });

    // The menu can still show the session before the one auth-js holds, while it checks the newer:
    // the one the call ends is marked too.
    it('marks the session auth-js is ending as well as the one the menu shows', async () => {
      const heldByAuth = unsignedJwt({ sub: 'user-1', session_id: 'session-2' });
      let marked: boolean[] = [];
      mocks.signOut.mockImplementation(async () => {
        marked = [wasSignedOutInBrowser(heldByAuth), wasSignedOutInBrowser(authenticatedSession.access_token)];
        return { error: null };
      });
      await openAccountMenu();
      mocks.getSession.mockResolvedValue({ data: { session: { ...authenticatedSession, access_token: heldByAuth } } });

      fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));

      await waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith('/login'));
      expect(marked).toEqual([true, true]);
    });

    it('still signs out when the browser storage refuses', async () => {
      mocks.clearPersistedCreatorData.mockRejectedValue(new Error('IndexedDB unavailable'));
      await openAccountMenu();

      fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));

      await waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith('/login'));
      expect(mocks.signOut).toHaveBeenCalledTimes(1);
    });

    it('does not wait more than three seconds on storage that never answers', async () => {
      mocks.clearPersistedCreatorData.mockImplementation(() => new Promise(() => {}));
      await openAccountMenu();
      vi.useFakeTimers();
      try {
        fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));
        await act(async () => {
          await vi.advanceTimersByTimeAsync(2_900);
        });
        expect(mocks.signOut).not.toHaveBeenCalled();

        await act(async () => {
          await vi.advanceTimersByTimeAsync(100);
        });
        expect(mocks.signOut).toHaveBeenCalledTimes(1);
        expect(mocks.router.push).toHaveBeenCalledWith('/login');
      } finally {
        vi.useRealTimers();
      }
    });
  });

  // Decision 9 (2026-10-17): an account can end every one of its sessions from
  // the menu. The proxy refuses the other devices' tokens on their next request.
  describe('sign out of all devices', () => {
    const SIGN_OUT_EVERYWHERE_FAILED =
      'Could not sign out of all devices. You’re still signed in here; check your connection and try again.';

    async function chooseSignOutEverywhere() {
      render(
        <>
          <AppShellAccount />
          <FeedbackViewport />
        </>
      );
      fireEvent.click(await screen.findByRole('button', { name: 'Open account menu for Test Creator' }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Sign out of all devices' }));
      return screen.findByRole('alertdialog', { name: 'Sign out of all devices?' });
    }

    afterEach(() => {
      resetFeedbackState();
      clearCookies();
      vi.unstubAllEnvs();
      window.localStorage.clear();
    });

    it('asks first, then signs out everywhere and leaves this browser as Sign out does', async () => {
      const dialog = await chooseSignOutEverywhere();

      expect(dialog).toHaveTextContent('You’ll be signed out here and on every other device.');
      expect(mocks.signOut).not.toHaveBeenCalled();

      fireEvent.click(within(dialog).getByRole('button', { name: 'Sign out everywhere' }));

      await waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith('/login'));
      expect(mocks.signOut).toHaveBeenCalledTimes(1);
      expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'global' });
      expect(mocks.clearPersistedCreatorData).toHaveBeenCalledWith('user-1');
      expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument();
    });

    // The phones lose their session with this and cannot retire their own push
    // tokens afterwards, so the account's go first, with this session's token.
    it('retires the account\'s push tokens before it signs out everywhere', async () => {
      const order: string[] = [];
      const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => {
        order.push('retire');
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      });
      vi.stubGlobal('fetch', fetchMock);
      mocks.signOut.mockImplementation(async () => {
        order.push('signOut');
        return { error: null };
      });
      try {
        const dialog = await chooseSignOutEverywhere();
        fireEvent.click(within(dialog).getByRole('button', { name: 'Sign out everywhere' }));

        await waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith('/login'));
        const retire = fetchMock.mock.calls.find(([url]) => url === '/api/mobile/notifications/unregister');
        expect(retire?.[1]).toMatchObject({ method: 'POST', body: JSON.stringify({ scope: 'account' }) });
        expect(new Headers(retire?.[1]?.headers).get('Authorization')).toBe(`Bearer ${authenticatedSession.access_token}`);
        expect(order.indexOf('retire')).toBeLessThan(order.indexOf('signOut'));
      } finally {
        vi.unstubAllGlobals();
      }
    });

    // The same request ends the apps connected through the app's own authorization server, which
    // are not sessions (mobile-push-unregister-service.ts). The server marks every answer where
    // it could not end them; with that mark, or with no answer at all, the shell asks once more,
    // signs out all the same, and says what may be left.
    const notEnded = () => new Response(JSON.stringify({ error: 'Failed to disconnect the account\'s connected apps.', code: AGENT_ACCESS_NOT_ENDED_CODE }), { status: 500 });
    const ended = () => new Response(JSON.stringify({ success: true }), { status: 200 });
    const agentToasts = () => readFeedbackSnapshot().toasts.filter(({ message }) => message === AGENT_ACCESS_MAY_REMAIN_MESSAGE);

    async function signOutEverywhereWith(answers: Array<() => Response | Promise<Response>>) {
      const queue = [...answers];
      const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => (queue.shift() ?? ended)());
      vi.stubGlobal('fetch', fetchMock);
      try {
        const dialog = await chooseSignOutEverywhere();
        fireEvent.click(within(dialog).getByRole('button', { name: 'Sign out everywhere' }));
        await waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith('/login'));
        return fetchMock.mock.calls.filter(([url]) => url === '/api/mobile/notifications/unregister').length;
      } finally {
        vi.unstubAllGlobals();
      }
    }

    it('says so after the sign-out when the account\'s connected apps could not be disconnected', async () => {
      // Asked twice, then the sign-out ran: every device is out, and the person knows what may not be.
      expect(await signOutEverywhereWith([notEnded, notEnded])).toBe(2);
      expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'global' });
      expect(agentToasts()).toHaveLength(1);
      // An instruction to act, held long enough to read across the move to the sign-in page.
      expect(agentToasts()[0]).toMatchObject({ tone: 'error', durationMs: 20_000 });
      expect(AGENT_ACCESS_MAY_REMAIN_MESSAGE).toContain('Connected apps');
    });

    it('says so too when the request got no answer either time: not known is not ended', async () => {
      const cutShort = () => Promise.reject(new DOMException('The operation was aborted.', 'AbortError'));
      expect(await signOutEverywhereWith([cutShort, cutShort])).toBe(2);
      expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'global' });
      expect(agentToasts()).toHaveLength(1);
    });

    it('says nothing of connected apps once an answer shows them ended', async () => {
      const cutShort = () => Promise.reject(new TypeError('Failed to fetch'));
      const otherFailure = () => new Response(JSON.stringify({ error: 'Failed to unregister mobile push token.' }), { status: 500 });
      const limited = () => new Response(JSON.stringify({ error: 'Too many requests.' }), { status: 429 });
      const cases: Array<[Array<() => Response | Promise<Response>>, number]> = [
        [[ended], 1],
        // The second ask ended them.
        [[notEnded, ended], 2],
        [[cutShort, ended], 2],
        // A refusal without the mark: the server ends the apps before anything it can refuse for.
        [[otherFailure], 1],
        [[limited], 1],
        [[notEnded, limited], 2],
      ];
      for (const [answers, asks] of cases) {
        resetFeedbackState();
        mocks.router.push.mockReset();
        expect(await signOutEverywhereWith(answers)).toBe(asks);
        expect(agentToasts()).toEqual([]);
        cleanup();
      }
    });

    it('sends the viewer’s queued feed events before it signs out everywhere, and leaves none of theirs in the browser', async () => {
      resetShowcaseFeedEventQueueForTests();
      const order: string[] = [];
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        order.push(url === '/api/showcase/feed/events' ? 'events' : 'retire');
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }));
      mocks.signOut.mockImplementation(async () => {
        order.push('signOut');
        return { error: null };
      });
      try {
        await sendShowcaseFeedEvent({
          item: { id: 'post-1', recommendation: { deliveryId: 'delivery-1', position: 1 } } as unknown as ShowcaseFeedItem,
          eventType: 'impression',
          sourceSurface: 'feed',
          accessToken: authenticatedSession.access_token,
          feedSessionId: 'session-feed',
        });
        const dialog = await chooseSignOutEverywhere();
        fireEvent.click(within(dialog).getByRole('button', { name: 'Sign out everywhere' }));

        await waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith('/login'));
        expect(order).toEqual(['events', 'retire', 'signOut']);
        expect(window.localStorage.getItem(FEED_EVENT_OUTBOX_STORAGE_KEY)).toBeNull();
      } finally {
        vi.unstubAllGlobals();
        resetShowcaseFeedEventQueueForTests();
      }
    });

    it('marks the sign-out for the browser’s other tabs before the session ends everywhere', async () => {
      let markedAsItEnded = false;
      mocks.signOut.mockImplementation(async () => {
        markedAsItEnded = wasSignedOutInBrowser(authenticatedSession.access_token);
        return { error: null };
      });
      const dialog = await chooseSignOutEverywhere();

      fireEvent.click(within(dialog).getByRole('button', { name: 'Sign out everywhere' }));

      await waitFor(() => expect(mocks.router.push).toHaveBeenCalledWith('/login'));
      expect(markedAsItEnded).toBe(true);
    });

    // An answer cut short may come after the server ended every session: the end this browser hears
    // of later is then the sign-out the person asked for, not a lapse.
    it('keeps the mark when the sign-out everywhere fails, since the sessions may have ended all the same', async () => {
      mocks.signOut.mockResolvedValue({ error: unreachable });
      const dialog = await chooseSignOutEverywhere();

      fireEvent.click(within(dialog).getByRole('button', { name: 'Sign out everywhere' }));

      expect(await screen.findByText(SIGN_OUT_EVERYWHERE_FAILED)).toBeInTheDocument();
      expect(wasSignedOutInBrowser(authenticatedSession.access_token)).toBe(true);
    });

    it('does nothing when the person cancels', async () => {
      const dialog = await chooseSignOutEverywhere();

      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));

      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
      expect(mocks.signOut).not.toHaveBeenCalled();
      expect(mocks.clearPersistedCreatorData).not.toHaveBeenCalled();
      expect(mocks.router.push).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Open account menu for Test Creator' })).toBeInTheDocument();
    });

    // auth-js keeps the session when the call fails, and the other devices are
    // still signed in: leaving here would read as done. It says so instead, and
    // the person can try again.
    it.each([
      ['answers with an error', () => mocks.signOut.mockResolvedValue({ error: unreachable })],
      ['throws', () => mocks.signOut.mockRejectedValue(new Error('Lock broken'))],
    ])('keeps this browser signed in and says so when the sign-out %s', async (_name, fail) => {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL);
      document.cookie = `${AUTH_COOKIE}=session; Path=/`;
      fail();
      const dialog = await chooseSignOutEverywhere();
      const confirm = within(dialog).getByRole('button', { name: 'Sign out everywhere' });

      // A press in the dialog is a press outside the menu, which closes it.
      fireEvent.pointerDown(confirm);
      fireEvent.click(confirm);

      expect(await screen.findByText(SIGN_OUT_EVERYWHERE_FAILED)).toBeInTheDocument();
      expect(mocks.signOut).toHaveBeenCalledWith({ scope: 'global' });
      expect(mocks.router.push).not.toHaveBeenCalled();
      expect(mocks.clearPersistedCreatorData).not.toHaveBeenCalled();
      expect(document.cookie).toBe(`${AUTH_COOKIE}=session`);
      fireEvent.click(screen.getByRole('button', { name: 'Open account menu for Test Creator' }));
      expect(screen.getByRole('menuitem', { name: 'Sign out of all devices' })).toBeEnabled();
    });

    it('is offered to an account, not to a guest, whose one session is this browser', async () => {
      mocks.getUser.mockResolvedValue({
        data: { user: { ...authenticatedSession.user, is_anonymous: true } },
        error: null,
      });
      render(<AppShellAccount />);

      fireEvent.click(await screen.findByRole('button', { name: 'Open account menu for Test Creator' }));

      expect(screen.getByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: 'Sign out of all devices' })).not.toBeInTheDocument();
    });
  });
  // The Alerts badge's count belongs to the account, but the first arrival of the session after a
  // full load is no change of account: a reset there threw the badge's first read away and read
  // nothing again until a page change, so a reload showed no badge (review of the 2026-11-27 fix).
  describe('the Alerts badge on a full load', () => {
    afterEach(() => {
      clearCookies();
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    });

    it('shows the signed-in account\'s unread count once the session arrives after mount', async () => {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL);
      document.cookie = `${AUTH_COOKIE}=session; Path=/`;
      const fetchMock = vi.fn(async (input: RequestInfo | URL) => (
        String(input).startsWith('/api/mobile/notifications')
          ? new Response(JSON.stringify({ unreadCount: 3 }), { status: 200 })
          : new Response('{}', { status: 200 })
      ));
      vi.stubGlobal('fetch', fetchMock);

      render(
        <>
          <AlertsBadge />
          <AppShellAccount />
        </>,
      );

      expect(await screen.findByText('1295 credits')).toBeInTheDocument();
      expect(await screen.findByText('3 unread alerts')).toBeInTheDocument();
      expect(fetchMock.mock.calls.some(([input]) => String(input).startsWith('/api/mobile/notifications'))).toBe(true);
    });

    it('reads the new account\'s count at once when the account changes', async () => {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL);
      document.cookie = `${AUTH_COOKIE}=session; Path=/`;
      let unread = 3;
      vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => (
        String(input).startsWith('/api/mobile/notifications')
          ? new Response(JSON.stringify({ unreadCount: unread }), { status: 200 })
          : new Response('{}', { status: 200 })
      )));

      render(
        <>
          <AlertsBadge />
          <AppShellAccount />
        </>,
      );
      expect(await screen.findByText('3 unread alerts')).toBeInTheDocument();

      unread = 5;
      const otherAccount = {
        ...authenticatedSession,
        access_token: unsignedJwt({ sub: 'user-2', session_id: 'session-2' }),
        user: { ...authenticatedSession.user, id: 'user-2' },
      };
      mocks.getSession.mockResolvedValue({ data: { session: otherAccount } });
      mocks.getUser.mockResolvedValue({ data: { user: otherAccount.user }, error: null });
      await act(async () => {
        appShellAuthCallback?.('SIGNED_IN', otherAccount);
      });

      expect(await screen.findByText('5 unread alerts')).toBeInTheDocument();
      expect(screen.queryByText('3 unread alerts')).not.toBeInTheDocument();
    });
  });
});

// Audit 01-5: the most used sign-in entry on the web returned everyone to Home.
describe('the header Sign in link', () => {
  /** Puts the browser on a page, as the router does: the path from usePathname, the query in the address bar. */
  function visit(pathname: string, search = '') {
    mocks.pathname = pathname;
    window.history.replaceState(null, '', `${pathname}${search ? `?${search}` : ''}`);
  }

  beforeEach(() => {
    forgetWelcomePromise();
  });

  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it.each([
    ['/showcase/post-1', '', '/login?returnUrl=%2Fshowcase%2Fpost-1'],
    ['/pricing', 'pack=creator', '/login?returnUrl=%2Fpricing%3Fpack%3Dcreator'],
    ['/creators/maya', 'tab=recipes&sort=new', '/login?returnUrl=%2Fcreators%2Fmaya%3Ftab%3Drecipes%26sort%3Dnew'],
    ['/', '', '/login?returnUrl=%2F'],
    ['/login', 'returnUrl=%2Fpricing', '/login?returnUrl=%2F'],
    ['/auth/reset-password', 'next=%2Fcreate', '/login?returnUrl=%2F'],
    ['/auth/auth-code-error', '', '/login?returnUrl=%2F'],
  ])('from %s?%s returns to %s', (pathname, search, href) => {
    visit(pathname, search);

    render(<AppShellAccountFallback />);

    expect(screen.getByRole('link', { name: 'Sign in for 25 free credits' })).toHaveAttribute('href', href);
  });

  // The router changes a query with history.pushState, which no event reports.
  it('reads a query the page changed after it drew, as the visitor reaches for the link', () => {
    visit('/search', 'q=cats');
    render(<AppShellAccountFallback />);
    const link = screen.getByRole('link', { name: 'Sign in for 25 free credits' });
    expect(link).toHaveAttribute('href', '/login?returnUrl=%2Fsearch%3Fq%3Dcats');

    window.history.pushState(null, '', '/search?q=dogs');
    fireEvent.pointerEnter(link);
    expect(link).toHaveAttribute('href', '/login?returnUrl=%2Fsearch%3Fq%3Ddogs');

    window.history.pushState(null, '', '/search?q=birds');
    fireEvent.focus(link);
    expect(link).toHaveAttribute('href', '/login?returnUrl=%2Fsearch%3Fq%3Dbirds');

    window.history.pushState(null, '', '/search?q=fish');
    fireEvent.pointerDown(link);
    expect(link).toHaveAttribute('href', '/login?returnUrl=%2Fsearch%3Fq%3Dfish');
  });

  it('follows the query back and forward through history', () => {
    visit('/search', 'q=cats');
    render(<AppShellAccountFallback />);

    window.history.pushState(null, '', '/search?q=dogs');
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    expect(screen.getByRole('link', { name: 'Sign in for 25 free credits' })).toHaveAttribute('href', '/login?returnUrl=%2Fsearch%3Fq%3Ddogs');
  });

  it('returns to Home when the router has no path to give', () => {
    visit('/pricing', 'pack=creator');
    mocks.pathname = null;

    render(<AppShellAccountFallback />);

    expect(screen.getByRole('link', { name: 'Sign in for 25 free credits' })).toHaveAttribute('href', '/login?returnUrl=%2F');
  });

  // The app's Home says it so (owner, 2026-11-08): the welcome credits in place of a balance.
  it('reads "Sign in · 25 free credits", the amount in coral, and keeps "25 free" on a narrow phone', () => {
    visit('/showcase', '');

    const { container } = render(<AppShellAccountFallback />);

    const link = screen.getByRole('link', { name: 'Sign in for 25 free credits' });
    // The figure is the style sheet's, drawn before "free" (`.welcome-offer-figure`, welcome-offer.test.tsx).
    expect(link).toHaveTextContent(/^Sign in· free credits$/);
    const amount = within(link).getByText(/^free/);
    const figure = amount.querySelector<HTMLElement>('.welcome-offer-figure');
    expect(amount.firstElementChild).toBe(figure);
    expect(figure?.style.getPropertyValue('--welcome-offer-opening')).toBe('"25"');
    expect(amount).toHaveClass('text-[var(--ui-primary)]');
    // `.app-shell-sign-in-credits` and `.app-shell-sign-in-crown` give way below 420px and 360px (globals.css).
    expect(within(amount).getByText('credits')).toHaveClass('app-shell-sign-in-credits');
    expect(container.querySelector('svg.app-shell-sign-in-crown')).toHaveAttribute('aria-hidden', 'true');
    // No coral fill any more: coral words cannot sit on one.
    expect(link.className).not.toContain('bg-[var(--ui-primary)]');
    // The promise is hidden from the first paint where it was spent (welcome-promise.ts).
    expect(amount.parentElement).toHaveClass('welcome-promise-only', 'welcome-offer-only');
  });

  // Owner, 2026-11-09: signed up, claimed, signed out, and still offered 25 credits (#738's rule).
  it('reads just "Sign in" where this browser’s account has had its welcome credits', () => {
    window.localStorage.setItem('magicbooklet.welcome-promise.spent.v1', '2026-11-09T10:00:00.000Z');
    visit('/showcase', '');

    render(<AppShellAccountFallback />);

    const link = screen.getByRole('link', { name: 'Sign in' });
    expect(link).toHaveTextContent(/^Sign in$/);
    expect(link).toHaveAttribute('href', '/login?returnUrl=%2Fshowcase');
    window.localStorage.removeItem('magicbooklet.welcome-promise.spent.v1');
  });

});
