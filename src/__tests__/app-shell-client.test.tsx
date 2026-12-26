import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { UNDERSCORE_NOT_FOUND_ROUTE } from 'next/dist/shared/lib/entry-constants';
import { NOT_FOUND_SEGMENT_KEY } from 'next/dist/shared/lib/segment';
import Link from 'next/link';
import { useState, type ComponentPropsWithoutRef, type ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AppShellClient from '@/components/AppShellClient';
import { publishAppShellAuthentication, resetAppShellAuthenticationForTests } from '@/components/app-shell-auth-state';
import { APP_NAV_ITEMS, type AppNavClickHandler } from '@/components/app-shell-nav';
import FeedbackViewport from '@/components/FeedbackViewport';
import type { ConfirmationRequest } from '@/components/feedback-state';
import { publishUnreadAlertsCount } from '@/components/useUnreadAlertsCount';
import { onHomeFeedRefresh } from '@/lib/home-feed-refresh';
import { resetSupportUpdatesUnreadForTests, SUPPORT_UPDATES_LATEST_SESSION_KEY } from '@/lib/support-updates-unread';
import { useLeaveGuard } from '@/lib/use-leave-guard';

import { findHomeShellProblems } from '../../scripts/build/check-home-shell-prerender.mjs';
import { SUPPORT_UPDATES_SEEN_STORAGE_KEY } from '../../ugc-mobile/lib/support-hub-policy/support-hub-policy';

let mockedPathname = '/';
/** The root layout's selected segment: the route's first segment. */
let mockedSegment: string | null = null;
let mockedScrollY = 0;
let mockedReducedMotion = false;
/** Hrefs the mocked Link and Form would have navigated to: their handlers left the click or the submit alone. */
const navigations: string[] = [];
/** How many times a shell link has been drawn. */
let linkRenders = 0;
const scrollToMock = vi.fn((options: ScrollToOptions | number) => {
  mockedScrollY = typeof options === 'number' ? options : options.top ?? 0;
});

const routerMocks = vi.hoisted(() => ({ push: vi.fn(), prefetch: vi.fn() }));

vi.mock('next/navigation', () => ({
  usePathname: () => mockedPathname,
  useRouter: () => routerMocks,
  useSelectedLayoutSegment: () => mockedSegment,
}));

vi.mock('next/form', () => ({
  default: ({ onSubmit, ...props }: ComponentPropsWithoutRef<'form'>) => (
    <form
      {...props}
      onSubmit={(event) => {
        // Next's Form runs the handler first and, unless it prevented the
        // submit, navigates to the action with the fields as its query.
        onSubmit?.(event);
        if (!event.defaultPrevented) {
          const query = new URLSearchParams();
          new FormData(event.currentTarget).forEach((value, name) => query.append(name, String(value)));
          navigations.push(`${String(props.action)}?${query}`);
        }
        event.preventDefault();
      }}
    />
  ),
}));

vi.mock('next/link', () => ({
  default: ({
    prefetch,
    scroll,
    onClick,
    ...props
  }: ComponentPropsWithoutRef<'a'> & { prefetch?: boolean; scroll?: boolean }) => {
    linkRenders += 1;
    return (
      <a
        {...props}
        data-prefetch={prefetch === undefined ? undefined : String(prefetch)}
        data-scroll={scroll === undefined ? undefined : String(scroll)}
        onClick={(event) => {
          // Next's Link runs the handler first and navigates unless it prevented
          // the click; jsdom must not follow the href either way.
          onClick?.(event);
          if (!event.defaultPrevented) navigations.push(String(props.href));
          event.preventDefault();
        }}
      />
    );
  },
}));

/** What the shell last handed the account island, whose menu loads in the browser only. */
const accountIsland = vi.hoisted(() => ({
  props: null as { pathname?: string; onNavigate?: AppNavClickHandler } | null,
}));

vi.mock('@/components/DeferredAppShellAccount', async (importOriginal) => {
  const { default: DeferredAppShellAccount } =
    await importOriginal<typeof import('@/components/DeferredAppShellAccount')>();
  return {
    default: function RecordedAccountIsland(props: ComponentPropsWithoutRef<typeof DeferredAppShellAccount>) {
      accountIsland.props = props;
      return <DeferredAppShellAccount {...props} />;
    },
  };
});

/**
 * Draws the shell as the server did at `server` (renderToString), then
 * hydrates that HTML where the browser reads `browser`, as Next does. React
 * throws on a structure or text mismatch, which reaches onRecoverableError; an
 * attribute that differs is never patched and only warned about in
 * development, so those warnings are collected too. Testing Library's cleanup
 * unmounts the root and removes the container after each test.
 */
function hydrateShell({
  server,
  browser,
  segment = null,
  content = 'Page content',
}: {
  server: string;
  browser: string;
  segment?: string | null;
  content?: string;
}) {
  const shell = () => (
    <AppShellClient>
      <div>{content}</div>
    </AppShellClient>
  );
  mockedSegment = segment;
  mockedPathname = server;
  const container = document.createElement('div');
  container.innerHTML = renderToString(shell());
  document.body.appendChild(container);
  mockedPathname = browser;

  const onRecoverableError = vi.fn();
  const consoleError = vi.spyOn(console, 'error');
  try {
    render(shell(), { container, hydrate: true, onRecoverableError });
    const attributeWarnings = consoleError.mock.calls
      .map((args) => args.map(String).join(' '))
      .filter((message) => message.includes("didn't match the client properties"));
    return { container, onRecoverableError, attributeWarnings };
  } finally {
    consoleError.mockRestore();
  }
}

/**
 * The Create menu: a closed popover, which jsdom draws as display: none, so
 * its heading names it to no query (in a browser it does once open).
 */
function createMenu() {
  const menu = document.getElementById('app-shell-create-menu');
  if (!menu) throw new Error('No Create menu in the shell');
  return menu;
}

/**
 * Stands the menu open as a browser with popovers would. jsdom has none, and
 * the menu asks the prototype whether the browser does, so this goes after
 * the render: the menu's effects ran as in a browser without them.
 */
function standMenuOpen(menu: HTMLElement) {
  const hidePopover = vi.fn();
  Object.defineProperty(HTMLElement.prototype, 'showPopover', { configurable: true, value: vi.fn() });
  Object.assign(menu, { hidePopover, matches: (selector: string) => selector === ':popover-open' });
  return hidePopover;
}

describe('AppShellClient', () => {
  beforeEach(() => {
    // The account island's session check, which each page load starts without.
    resetAppShellAuthenticationForTests();
    mockedPathname = '/';
    mockedSegment = null;
    mockedScrollY = 0;
    mockedReducedMotion = false;
    navigations.length = 0;
    accountIsland.props = null;
    scrollToMock.mockClear();
    document.body.style.overflow = '';
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    Object.defineProperty(window, 'scrollY', {
      configurable: true,
      get: () => mockedScrollY,
    });
    Object.defineProperty(window, 'scrollTo', {
      configurable: true,
      value: scrollToMock,
    });
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn(() => ({ matches: mockedReducedMotion })),
    });
  });

  it('hides and shows the sidebar from the top bar\'s start, and keeps the choice in this browser', () => {
    try {
      render(
        <AppShellClient>
          <div>Page content</div>
        </AppShellClient>
      );
      const toggle = screen.getByRole('button', { name: 'Hide sidebar' });
      expect(toggle).toHaveAttribute('aria-controls', 'app-shell-sidebar');
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(document.getElementById('app-shell-sidebar')).toHaveAttribute('aria-label', 'Primary navigation');

      fireEvent.click(toggle);
      expect(document.documentElement.dataset.sidebar).toBe('hidden');
      expect(window.localStorage.getItem('app-shell-sidebar')).toBe('hidden');
      expect(toggle).toHaveAccessibleName('Show sidebar');
      expect(toggle).toHaveAttribute('aria-expanded', 'false');

      fireEvent.click(toggle);
      expect(document.documentElement.dataset.sidebar).toBeUndefined();
      expect(window.localStorage.getItem('app-shell-sidebar')).toBeNull();
      expect(toggle).toHaveAccessibleName('Hide sidebar');
    } finally {
      delete document.documentElement.dataset.sidebar;
      window.localStorage.removeItem('app-shell-sidebar');
    }
  });

  it('uses the home shell title after mounting when the pathname is empty', () => {
    mockedPathname = '';

    render(
      <AppShellClient>
        <div>Page content</div>
      </AppShellClient>
    );

    expect(within(screen.getByRole('banner')).getByText('Home')).toBeInTheDocument();
    expect(screen.getByText('Page content')).toBeInTheDocument();
  });

  it('hydrates the root shell without recovering from a route markup mismatch', () => {
    const view = hydrateShell({ server: '/_not-found', browser: '/', content: 'Home content' });

    // Only a mismatch React throws on is checked: from this internal pathname
    // the header's Sign in link keeps the server's return address.
    expect(view.onRecoverableError).not.toHaveBeenCalled();
    expect(within(view.container).getByRole('banner')).toHaveTextContent('Home');
    expect(within(view.container).getAllByRole('link', { name: 'Home', current: 'page' })).not.toEqual([]);
  });

  it('hydrates the rewritten dashboard (/home on the server, / in the browser) without mismatch', () => {
    // Signed-in `/` is middleware-rewritten to `/home` (src/proxy.ts): the
    // server render sees the internal pathname while the hydrated client
    // sees the browser URL. Both must resolve to identical shell markup.
    const view = hydrateShell({ server: '/home', browser: '/', content: 'Dashboard content' });

    expect(view.onRecoverableError).not.toHaveBeenCalled();
    // The header's Sign in link included: it returns Home on both sides.
    expect(view.attributeWarnings).toEqual([]);
    expect(within(view.container).getByRole('banner')).toHaveTextContent('Home');
    expect(within(view.container).getAllByRole('link', { name: 'Home', current: 'page' })).not.toEqual([]);
  });

  // Drawn neutral until it mounted, Home's first paint read "Workspace", then "Home" with its line
  // beneath, and the search field beside the title moved 117px (owner's screen recording,
  // 2026-11-14). The live static `/` was drawn under `/index` (its Sign in wrote
  // `returnUrl=%2Findex`), the signed-in one under `/home`.
  it.each(['/', '/home', '/index', '/_not-found'])(
    'draws Home from the server\'s first paint when the server reads %s, and hydrates it unchanged',
    (server) => {
      mockedPathname = server;
      const drawn = document.createElement('div');
      drawn.innerHTML = renderToString(
        <AppShellClient>
          <div>Home content</div>
        </AppShellClient>
      );
      const firstPaint = within(drawn);
      expect(firstPaint.getByRole('banner')).toHaveTextContent('Community feed and your creative workspace');
      expect(firstPaint.getByRole('banner')).not.toHaveTextContent('Workspace Search');
      expect(firstPaint.getAllByRole('link', { name: 'Home', current: 'page' })).not.toEqual([]);
      expect(firstPaint.getByRole('link', { name: 'Sign in for 25 free credits' })).toHaveAttribute('href', '/login?returnUrl=%2F');

      const view = hydrateShell({ server, browser: '/', content: 'Home content' });
      expect(view.onRecoverableError).not.toHaveBeenCalled();
      expect(view.attributeWarnings).toEqual([]);
    }
  );

  it('does not draw the shell again when only the router state around its pathname changes', () => {
    // The root segment comes from the router's whole state, which also changes
    // for a query-only address change (the Explore reel's replaceState): the
    // frame draws again only for a new pathname or not-found flag.
    mockedPathname = '/showcase';
    const content = <div>Explore content</div>;
    const view = render(<AppShellClient>{content}</AppShellClient>);
    const drawn = linkRenders;

    view.rerender(<AppShellClient>{content}</AppShellClient>);

    expect(linkRenders).toBe(drawn);
  });

  describe('the not-found page', () => {
    // In production every address with no page is answered with the one
    // build-time `/_not-found` prerender: its shell was drawn for that internal
    // pathname, while the browser reads the address it visited. The route tree
    // comes with the page, so the root's selected segment is Next's not-found
    // key on both sides (a Turbopack build's spelling).
    it.each([
      // Drawn without the shell when a page is there.
      '/auth/zz-no-such-step',
      '/r/zz/no-such-code',
      '/admin/zz-no-such-tool',
      // A section title or a tab of their own.
      '/login/zz-no-such-step',
      '/blog/zz/no-such-post',
      '/pricing/zz-no-such-plan',
      '/creations/zz/no-such-item',
      '/search/zz-no-such-query',
      '/showcase/zz/no-such-post',
    ])('hydrates at %s as it was drawn, and keeps that shell', (address) => {
      const view = hydrateShell({
        server: '/_not-found',
        browser: address,
        segment: NOT_FOUND_SEGMENT_KEY,
        content: 'Not-found content',
      });

      expect(view.onRecoverableError).not.toHaveBeenCalled();
      expect(view.attributeWarnings).toEqual([]);
      // Mounted, it still reads the same at every address: the neutral title,
      // no section claiming an address that has no page, and a Sign in that
      // returns Home rather than to that address.
      const shell = within(view.container);
      expect(shell.getByRole('banner')).toHaveTextContent('Workspace');
      expect(shell.getByRole('main')).toHaveTextContent('Not-found content');
      expect(shell.queryAllByRole('link', { current: 'page' })).toEqual([]);
      expect(shell.getByRole('link', { name: 'Sign in for 25 free credits' })).toHaveAttribute('href', '/login?returnUrl=%2F');
    });

    it('reads the webpack spelling of the segment, and follows the address again after a link out', () => {
      // `next dev --webpack` names the segment after the route without its
      // slash (next-app-loader) and renders the page per request with the
      // visited address.
      mockedSegment = UNDERSCORE_NOT_FOUND_ROUTE.slice(1);
      mockedPathname = '/auth/zz-no-such-step';

      const view = render(
        <AppShellClient>
          <div>Not-found content</div>
        </AppShellClient>
      );

      expect(within(screen.getByRole('banner')).getByText('Workspace')).toBeInTheDocument();

      // A link out of the not-found page swaps the route tree under the shell.
      mockedSegment = 'blog';
      mockedPathname = '/blog';
      view.rerender(
        <AppShellClient>
          <div>Blog content</div>
        </AppShellClient>
      );

      expect(within(screen.getByRole('banner')).getByText('Blog')).toBeInTheDocument();
    });
  });

  it('server-renders the current route title instead of a stale home title', () => {
    mockedPathname = '/create-workflow';

    const html = renderToString(
      <AppShellClient>
        <div>Canvas content</div>
      </AppShellClient>
    );

    expect(html).toContain('Build reusable prompt and generation systems');
    expect(html).toContain('Canvas content');
  });

  // A laptop's bar cut the section line mid-word ("…and workflo…", 2026-11-17). Each word is drawn
  // as an atomic inline, which the line's ellipsis hides whole, carrying the space before it; a
  // screen reader reads one copy of the line, as one line. The cut itself is measured in a browser
  // (tests/e2e/public-pages-polish.spec.ts).
  it('draws the section line as whole words, and reads it as one line', () => {
    mockedPathname = '/create-image';
    const description = APP_NAV_ITEMS.find((item) => item.id === 'create')!.description;

    render(
      <AppShellClient>
        <div>Creator content</div>
      </AppShellClient>
    );

    const copy = within(screen.getByRole('banner')).getByText(description);
    expect(copy).toHaveClass('sr-only');
    const line = copy.parentElement!;
    expect(line).toHaveClass('truncate');
    const drawn = copy.nextElementSibling!;
    expect(drawn).toHaveAttribute('aria-hidden', 'true');
    const words = [...drawn.children];
    expect(words.map((word) => word.textContent)).toEqual(
      description.split(' ').map((word, index) => (index === 0 ? word : `\u00a0${word}`)),
    );
    for (const word of words) expect(word).toHaveClass('inline-block');
  });

  it('shows the mounted pathname title and selected navigation state', () => {
    mockedPathname = '/create-workflow';

    render(
      <AppShellClient>
        <div>Canvas content</div>
      </AppShellClient>
    );

    expect(within(screen.getByRole('banner')).getByText('Workflow Canvas')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Workflow Canvas' }).some((link) => link.getAttribute('aria-current') === 'page')).toBe(true);
  });

  it('leaves the naming to a page with a heading of its own, and still marks its section', () => {
    mockedPathname = '/marketplace';

    render(
      <AppShellClient>
        <h1>Buy the reusable parts behind community posts</h1>
      </AppShellClient>
    );

    // The bar said "Marketplace" and its section line over the page's own heading.
    const banner = screen.getByRole('banner');
    expect(within(banner).queryByText('Marketplace')).not.toBeInTheDocument();
    expect(within(banner).queryByText('Reusable post recipes and creator assets')).not.toBeInTheDocument();
    expect(
      within(screen.getByRole('complementary', { name: 'Primary navigation' }))
        .getByRole('link', { name: 'Marketplace' })
    ).toHaveAttribute('aria-current', 'page');
  });

  it('presents a post as its own surface rather than part of Explore', () => {
    mockedPathname = '/showcase/post-1';

    render(
      <AppShellClient>
        <div>Post content</div>
      </AppShellClient>
    );

    const banner = screen.getByRole('banner');
    expect(within(banner).getByText('Post')).toBeInTheDocument();
    // The section subtitle would otherwise compete with the post's own <h1>.
    expect(within(banner).queryByText('Community inspiration and remixable posts')).not.toBeInTheDocument();
    // A post belongs to no section, so nothing in the shell claims it.
    expect(
      screen.getAllByRole('link').some((link) => link.getAttribute('aria-current') === 'page')
    ).toBe(false);
  });

  it("lists places in the side navigation, and leaves the top bar's controls to the top bar", () => {
    render(
      <AppShellClient>
        <div>Page content</div>
      </AppShellClient>
    );

    // Search is the bar's field, Alerts its bell, Create its menu, and
    // Invite & Earn the account menu's: each was named in both before.
    const sideNavigation = screen.getByRole('complementary', { name: 'Primary navigation' });
    expect(within(sideNavigation).getAllByRole('link').map((link) => link.textContent)).toEqual([
      'Magic BookletCreator studio',
      'Home',
      'Explore',
      'Marketplace',
      'Studio',
      'Templates',
      'Edit',
      'Workflow Canvas',
      'AI agents',
      'Profile',
      'Help & feedback',
    ]);
    expect(within(screen.getByRole('banner')).getByRole('combobox', { name: 'Search creators, posts, and recipes' })).toBeInTheDocument();
    expect(within(screen.getByRole('banner')).getByRole('link', { name: 'Open alerts' })).toBeInTheDocument();
    // The bell's aria-label replaces its content, so the count is in the label itself.
    act(() => publishUnreadAlertsCount(3));
    try {
      expect(within(screen.getByRole('banner')).getByRole('link', { name: 'Open alerts, 3 unread' })).toBeInTheDocument();
    } finally {
      act(() => publishUnreadAlertsCount(0));
    }
    expect(within(screen.getByRole('banner')).getByRole('link', { name: 'Open alerts' })).toBeInTheDocument();
    expect(
      within(screen.getByRole('navigation', { name: 'Primary mobile navigation' }))
        .queryByRole('link', { name: /invite/i })
    ).not.toBeInTheDocument();
  });

  // Live sweep of 2026-11-17: an inspection tool read the side navigation's links by their
  // descriptions ("Reusable post recipes and creator assets" for Marketplace), the `title` each
  // carries for a pointer's tooltip. A link is named by its own words before its title (accname
  // 1.2, which Chrome's accessibility tree follows: a CDP read gave "Marketplace", the line its
  // description), so a screen reader says the label and voice control finds the link by what it
  // shows (WCAG 2.5.3, Label in Name). This holds every place there: an `aria-label` of the
  // description, or of anything but the words shown, would fail it.
  it('names each navigation link by the words it shows, with its line as the description', () => {
    render(
      <AppShellClient>
        <div>Page content</div>
      </AppShellClient>
    );

    const sideNavigation = screen.getByRole('complementary', { name: 'Primary navigation' });
    const places = within(sideNavigation).getAllByRole('link').filter((link) => link.hasAttribute('data-app-nav-tab'));
    expect(places.map((link) => link.textContent)).toEqual([
      'Magic BookletCreator studio',
      'Home',
      'Explore',
      'Marketplace',
      'Studio',
      'Templates',
      'Edit',
      'Workflow Canvas',
      'AI agents',
      'Profile',
    ]);
    for (const link of places.slice(1)) {
      const item = APP_NAV_ITEMS.find((candidate) => candidate.label === link.textContent)!;
      expect(link).toHaveAccessibleName(item.label);
      expect(link).toHaveAccessibleDescription(item.description);
    }
    expect(within(sideNavigation).getByRole('link', { name: 'Marketplace' })).toHaveAttribute('href', '/marketplace');

    // The phone's bottom bar and drawer, with a count on Alerts: its words stay in the name.
    act(() => publishUnreadAlertsCount(3));
    try {
      const bottomNavigation = screen.getByRole('navigation', { name: 'Primary mobile navigation' });
      const bottomControls = [
        ...within(bottomNavigation).getAllByRole('link'),
        ...within(bottomNavigation).getAllByRole('button'),
      ];
      expect(bottomControls).toHaveLength(5);
      const shown = ['Home', 'Explore', 'Alerts', 'You', 'Create'];
      bottomControls.forEach((control, index) => {
        expect(control).toHaveAccessibleName(index === 2 ? /^3 unread alerts ?Alerts$/ : shown[index]);
      });

      fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
      const drawerLinks = within(screen.getByRole('dialog', { name: 'Navigation' })).getAllByRole('link');
      expect(drawerLinks.map((link) => link.textContent)).toEqual([
        'Magic Booklet',
        'Home',
        'Explore',
        'Marketplace',
        'Studio',
        'Templates',
        'Edit',
        'Workflow Canvas',
        'AI agents',
        'Profile',
        'Help & feedback',
      ]);
      for (const link of drawerLinks) expect(link).toHaveAccessibleName(link.textContent!);
    } finally {
      act(() => publishUnreadAlertsCount(0));
    }
  });

  describe('the Create menu', () => {
    afterEach(() => {
      Reflect.deleteProperty(HTMLElement.prototype, 'showPopover');
    });

    it("opens from the top bar's Create and the phone layout's +, as the app's centre + does", () => {
      render(
        <AppShellClient>
          <div>Home content</div>
        </AppShellClient>
      );

      const menu = createMenu();
      const topBarCreate = within(screen.getByRole('banner')).getByRole('button', { name: 'Create' });
      const bottomCreate = within(screen.getByRole('navigation', { name: 'Primary mobile navigation' }))
        .getByRole('button', { name: 'Create' });

      expect(menu).toHaveAttribute('role', 'dialog');
      expect(document.getElementById(menu.getAttribute('aria-labelledby')!)).toHaveTextContent('Create or publish');
      expect(menu).toHaveAttribute('popover', 'auto');
      expect(topBarCreate).toHaveAttribute('popovertarget', menu.id);
      expect(bottomCreate).toHaveAttribute('popovertarget', menu.id);
      // Generate and Post, in that order, the post started with a Back to Home; Templates under them.
      expect(within(menu).getAllByRole('link', { hidden: true }).map((link) => [
        link.getAttribute('aria-label'),
        link.getAttribute('href'),
      ])).toEqual([
        ['Generate', '/create'],
        ['Post', '/post/new?from=home'],
        ['Templates', '/templates'],
      ]);
      const post = within(menu).getByRole('link', { name: 'Post', hidden: true });
      expect(document.getElementById(post.getAttribute('aria-describedby')!)).toHaveTextContent('Share finished media');
      const templates = within(menu).getByRole('link', { name: 'Templates', hidden: true });
      expect(document.getElementById(templates.getAttribute('aria-describedby')!)).toHaveTextContent('Anime Studio and more');
    });

    it('closes when one of its choices is clicked, before the page hears the click', () => {
      render(
        <AppShellClient>
          <div>Home content</div>
        </AppShellClient>
      );
      const menu = createMenu();
      const hidePopover = standMenuOpen(menu);
      const heardOpen: boolean[] = [];
      const listener = () => heardOpen.push(hidePopover.mock.calls.length === 0);
      document.addEventListener('click', listener, true);

      try {
        fireEvent.click(within(menu).getByRole('link', { name: 'Generate', hidden: true }));
      } finally {
        document.removeEventListener('click', listener, true);
      }

      expect(hidePopover).toHaveBeenCalledTimes(1);
      // The document's capture phase, where a page with unsaved work asks, came after the close.
      expect(heardOpen).toEqual([false]);
      expect(navigations).toEqual(['/create']);
    });

    it('closes on the next page', () => {
      const view = render(
        <AppShellClient>
          <div>Home content</div>
        </AppShellClient>
      );
      const hidePopover = standMenuOpen(createMenu());

      mockedPathname = '/showcase';
      view.rerender(
        <AppShellClient>
          <div>Explore content</div>
        </AppShellClient>
      );

      expect(hidePopover).toHaveBeenCalledTimes(1);
    });

    it('offers no link to the composer on the composer itself: Post there only closes the menu', () => {
      mockedPathname = '/post/new';
      render(
        <AppShellClient>
          <div>Composer</div>
        </AppShellClient>
      );
      const menu = createMenu();
      const hidePopover = standMenuOpen(menu);

      expect(within(menu).getAllByRole('link', { hidden: true }).map((link) => link.getAttribute('href'))).toEqual(['/create', '/templates']);
      const post = within(menu).getByRole('button', { name: 'Post', hidden: true });
      expect(post).toHaveAttribute('aria-current', 'page');
      fireEvent.click(post);

      expect(hidePopover).toHaveBeenCalledTimes(1);
      expect(navigations).toEqual([]);
    });

    it('in a browser without popovers, draws itself, takes the focus, keeps the keys from the page, and closes on Escape', () => {
      render(
        <AppShellClient>
          <div>Home content</div>
        </AppShellClient>
      );
      const menu = createMenu();
      const topBarCreate = within(screen.getByRole('banner')).getByRole('button', { name: 'Create' });
      // A page's own key handler on the window, as the workflow canvas has.
      const heardByPage: string[] = [];
      const pageKeys = (event: KeyboardEvent) => heardByPage.push(event.key);
      window.addEventListener('keydown', pageKeys);

      try {
        topBarCreate.focus();
        fireEvent.click(topBarCreate);
        expect(menu).toHaveAttribute('data-open');
        const create = within(menu).getByRole('link', { name: 'Generate', hidden: true });
        expect(create).toHaveFocus();

        // A key on the page is the page's; one in the menu, and Escape, are the menu's.
        fireEvent.keyDown(document.body, { key: 'n' });
        fireEvent.keyDown(create, { key: 'Enter' });
        fireEvent.keyDown(create, { key: 'Escape' });
      } finally {
        window.removeEventListener('keydown', pageKeys);
      }

      expect(menu).not.toHaveAttribute('data-open');
      expect(topBarCreate).toHaveFocus();
      expect(heardByPage).toEqual(['n']);
    });
  });

  it('does not prefetch shell navigation during first paint', () => {
    render(
      <AppShellClient>
        <div>Page content</div>
      </AppShellClient>
    );

    const desktopNavigation = screen.getByRole('complementary', {
      name: 'Primary navigation',
    });
    const mobileNavigation = screen.getByRole('navigation', {
      name: 'Primary mobile navigation',
    });

    const menu = createMenu();

    for (const link of [
      ...within(desktopNavigation).getAllByRole('link'),
      ...within(mobileNavigation).getAllByRole('link'),
      ...within(menu).getAllByRole('link', { hidden: true }),
      screen.getByRole('link', { name: 'Open alerts' }),
    ]) {
      expect(link).toHaveAttribute('data-prefetch', 'false');
    }
  });

  // Owner's recording, 2026-11-16: the side navigation's Marketplace took about a second, all of it
  // waiting on the server, since nothing is prefetched as the page paints. The place a mouse points at,
  // or the keyboard focuses, is prefetched then; each intent asks Next, which keeps a prefetched route
  // a few minutes and skips one it holds (review of #835: a page-load-long memory here stopped the
  // prefetch for the rest of the visit once Next's copy had expired).
  describe('the side navigation, on a reader\'s intent', () => {
    beforeEach(() => {
      mockedPathname = '/showcase';
      routerMocks.prefetch.mockClear();
    });

    function sidebarLink(name: string) {
      return within(screen.getByRole('complementary', { name: 'Primary navigation' })).getByRole('link', { name });
    }

    it('prefetches nothing as the page paints, and a place each time a mouse rests on it', () => {
      render(
        <AppShellClient>
          <div>Page content</div>
        </AppShellClient>
      );
      expect(routerMocks.prefetch).not.toHaveBeenCalled();

      fireEvent.pointerEnter(sidebarLink('Marketplace'), { pointerType: 'mouse' });
      fireEvent.pointerEnter(sidebarLink('Marketplace'), { pointerType: 'mouse' });
      expect(routerMocks.prefetch.mock.calls).toEqual([['/marketplace'], ['/marketplace']]);

      // The place already open is not fetched; nor anything for the bottom navigation.
      fireEvent.pointerEnter(sidebarLink('Explore'), { pointerType: 'mouse' });
      fireEvent.pointerEnter(
        within(screen.getByRole('navigation', { name: 'Primary mobile navigation' })).getByRole('link', { name: 'You' }),
        { pointerType: 'mouse' },
      );
      expect(routerMocks.prefetch).toHaveBeenCalledTimes(2);
    });

    // A finger's pointer arrives with the press itself, and a prefetch started then makes the press
    // wait on it (review of #835, from the production-build probe); a tap's focus comes just before
    // its click.
    it('prefetches nothing for a finger or a pen, nor for the focus a press gives', () => {
      render(
        <AppShellClient>
          <div>Page content</div>
        </AppShellClient>
      );

      fireEvent.pointerEnter(sidebarLink('Marketplace'), { pointerType: 'touch' });
      fireEvent.pointerEnter(sidebarLink('Marketplace'), { pointerType: 'pen' });
      // jsdom's focus never matches :focus-visible, as a press's focus does not.
      act(() => sidebarLink('Studio').focus());
      expect(routerMocks.prefetch).not.toHaveBeenCalled();
    });

    it('prefetches a place the keyboard focuses', () => {
      render(
        <AppShellClient>
          <div>Page content</div>
        </AppShellClient>
      );
      // The focus a key gives matches :focus-visible, which jsdom never says.
      const matches = HTMLElement.prototype.matches;
      const keyboardFocus = vi.spyOn(HTMLElement.prototype, 'matches').mockImplementation(function (this: HTMLElement, selector: string) {
        return selector === ':focus-visible' ? this === document.activeElement : matches.call(this, selector);
      });
      try {
        act(() => sidebarLink('Studio').focus());
        expect(routerMocks.prefetch.mock.calls).toEqual([['/creations']]);
        // Not the place already open.
        act(() => sidebarLink('Explore').focus());
        expect(routerMocks.prefetch).toHaveBeenCalledTimes(1);
      } finally {
        keyboardFocus.mockRestore();
      }
    });
  });

  it('leaves a tab opened from another page to Next and scrolls an active tab to the top', () => {
    const homeRender = render(
      <AppShellClient>
        <div>Home content</div>
      </AppShellClient>
    );
    const mobileNavigation = screen.getByRole('navigation', {
      name: 'Primary mobile navigation',
    });

    // No link in the shell opts out of Next's scroll to the top of the new
    // page: not the side or bottom navigation, the drawer, or the bar.
    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
    expect(within(screen.getByRole('dialog', { name: 'Navigation' })).getAllByRole('link').length)
      .toBeGreaterThan(5);
    expect(document.querySelector('[data-scroll]')).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });

    mockedScrollY = 640;
    fireEvent.click(within(mobileNavigation).getByRole('link', { name: 'Explore' }));
    homeRender.unmount();

    mockedPathname = '/showcase';
    const showcaseRender = render(
      <AppShellClient>
        <div>Showcase content</div>
      </AppShellClient>
    );

    mockedScrollY = 420;
    fireEvent.scroll(window);
    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Primary mobile navigation' }))
        .getByRole('link', { name: 'Home' })
    );
    showcaseRender.unmount();

    mockedPathname = '/';
    render(
      <AppShellClient>
        <div>Home content</div>
      </AppShellClient>
    );

    // Home is not brought back to 640: the shell keeps no position per tab,
    // and both tab changes were left to Link to navigate.
    expect(scrollToMock).not.toHaveBeenCalled();
    expect(Object.keys(window.sessionStorage)).toEqual([]);
    expect(navigations).toEqual(['/showcase', '/']);

    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Primary mobile navigation' }))
        .getByRole('link', { name: 'Home' })
    );

    // The tab that is already open scrolls to the top instead of navigating.
    expect(scrollToMock).toHaveBeenLastCalledWith({ top: 0, behavior: 'smooth' });
    expect(navigations).toEqual(['/showcase', '/']);
  });

  describe('Home, and the brand beside it, pressed on Home', () => {
    let refreshRequests = 0;
    const countRefresh = () => {
      refreshRequests += 1;
    };
    let stopCounting: () => void = () => undefined;

    beforeEach(() => {
      refreshRequests = 0;
      stopCounting = onHomeFeedRefresh(countRefresh);
    });

    afterEach(() => stopCounting());

    function renderHome() {
      render(
        <AppShellClient>
          <div>Home content</div>
        </AppShellClient>
      );
    }

    function sidebarBrand() {
      return within(screen.getByRole('complementary', { name: 'Primary navigation' }))
        .getByRole('link', { name: /^Magic Booklet/ });
    }

    it('brings a scrolled Home to its top from the brand, and goes nowhere', () => {
      mockedScrollY = 1800;
      renderHome();

      fireEvent.click(sidebarBrand());

      expect(scrollToMock).toHaveBeenLastCalledWith({ top: 0, behavior: 'smooth' });
      expect(refreshRequests).toBe(0);
      expect(navigations).toEqual([]);
    });

    it('asks the feed to refresh from the brand on Home already at its top', () => {
      mockedScrollY = 0;
      renderHome();

      fireEvent.click(sidebarBrand());

      expect(refreshRequests).toBe(1);
      expect(scrollToMock).not.toHaveBeenCalled();
      expect(navigations).toEqual([]);
    });

    it('asks the feed to refresh from every Home tab at its top too', () => {
      mockedScrollY = 0;
      renderHome();

      fireEvent.click(within(screen.getByRole('complementary', { name: 'Primary navigation' })).getByRole('link', { name: 'Home' }));
      fireEvent.click(within(screen.getByRole('navigation', { name: 'Primary mobile navigation' })).getByRole('link', { name: 'Home' }));

      expect(refreshRequests).toBe(2);
      expect(scrollToMock).not.toHaveBeenCalled();
      expect(navigations).toEqual([]);
    });

    it('closes the phone drawer from its brand and brings Home to its top', () => {
      mockedScrollY = 900;
      renderHome();
      fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
      const drawer = screen.getByRole('dialog', { name: 'Navigation' });

      fireEvent.click(within(drawer).getByRole('link', { name: /^Magic Booklet/ }));

      expect(screen.queryByRole('dialog', { name: 'Navigation' })).not.toBeInTheDocument();
      expect(scrollToMock).toHaveBeenLastCalledWith({ top: 0, behavior: 'smooth' });
      expect(navigations).toEqual([]);
    });

    // The build's check of the prerendered Home (npm run build:verify) fails
    // unless every control naming Home is drawn current there.
    it('draws the brand current on Home, as the build check of the prerendered Home reads it', () => {
      const html = renderToString(
        <AppShellClient>
          <div>Home content</div>
        </AppShellClient>
      );

      const drawn = document.createElement('div');
      drawn.innerHTML = html;
      const brand = [...drawn.querySelectorAll('a[data-app-nav-tab="home"]')]
        .find((control) => control.textContent?.startsWith('Magic Booklet'));

      expect(brand).toHaveAttribute('aria-current', 'page');
      expect(findHomeShellProblems(html)).toEqual([]);
    });

    it('lets the brand go Home from any other page, and leaves Home\'s feed alone', () => {
      mockedPathname = '/showcase';
      mockedScrollY = 0;
      render(
        <AppShellClient>
          <div>Showcase content</div>
        </AppShellClient>
      );
      expect(sidebarBrand()).not.toHaveAttribute('aria-current');

      fireEvent.click(sidebarBrand());

      expect(navigations).toEqual(['/']);
      expect(refreshRequests).toBe(0);
      expect(scrollToMock).not.toHaveBeenCalled();
    });

    it('scrolls Explore to its top at any scroll: only Home refreshes', () => {
      mockedPathname = '/showcase';
      mockedScrollY = 0;
      render(
        <AppShellClient>
          <div>Showcase content</div>
        </AppShellClient>
      );

      fireEvent.click(within(screen.getByRole('complementary', { name: 'Primary navigation' })).getByRole('link', { name: 'Explore' }));

      expect(refreshRequests).toBe(0);
      expect(scrollToMock).toHaveBeenLastCalledWith({ top: 0, behavior: 'smooth' });
    });
  });

  it('uses an instant active-tab return when reduced motion is enabled', () => {
    mockedReducedMotion = true;
    mockedScrollY = 320;

    render(
      <AppShellClient>
        <div>Home content</div>
      </AppShellClient>
    );

    fireEvent.click(
      within(screen.getByRole('navigation', { name: 'Primary mobile navigation' }))
        .getByRole('link', { name: 'Home' })
    );

    expect(scrollToMock).toHaveBeenLastCalledWith({ top: 0, behavior: 'auto' });
  });

  /** A link that hands its click to the shell as the account menu's Profile row does. */
  function renderAccountMenuProfile() {
    return render(
      <Link href="/profile" onClick={(event) => accountIsland.props?.onNavigate?.(event, { id: 'profile' })}>
        Account menu Profile
      </Link>
    ).getByRole('link', { name: 'Account menu Profile' });
  }

  it('gives the account menu its press, so the menu\'s Profile on Profile scrolls to the top', () => {
    mockedPathname = '/profile';
    mockedScrollY = 480;
    render(
      <AppShellClient>
        <div>Profile content</div>
      </AppShellClient>
    );
    expect(accountIsland.props?.pathname).toBe('/profile');

    fireEvent.click(renderAccountMenuProfile());

    // As the navigation's Profile: no navigation, which would load the page
    // again and drop its query and any unsaved edits.
    expect(scrollToMock).toHaveBeenLastCalledWith({ top: 0, behavior: 'smooth' });
    expect(navigations).toEqual([]);
  });

  it('lets the account menu\'s Profile navigate from any other page', () => {
    mockedPathname = '/models';
    render(
      <AppShellClient>
        <div>Models content</div>
      </AppShellClient>
    );

    fireEvent.click(renderAccountMenuProfile());

    expect(scrollToMock).not.toHaveBeenCalled();
    expect(navigations).toEqual(['/profile']);
  });

  it('ignores a tab position an earlier shell left in session storage', () => {
    // A browser tab open across the deploy still holds what the old shell wrote.
    window.sessionStorage.setItem('magicbooklet:app-tab-scroll:home', '640');
    window.sessionStorage.setItem('magicbooklet:pending-app-tab-restore', 'home');

    render(
      <AppShellClient>
        <div>Home content</div>
      </AppShellClient>
    );

    expect(scrollToMock).not.toHaveBeenCalled();
  });

  describe('a page opened with its top under the sticky bar', () => {
    const BAR_HEIGHT = 65;
    let layout: { mockRestore: () => void };

    // jsdom has no layout: give the bar and the content their boxes on a page
    // scrolled to `mockedScrollY`, the bar stuck at the top.
    beforeEach(() => {
      layout = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const top = this.classList.contains('app-shell-header')
          ? 0
          : this.id === 'main-content' ? BAR_HEIGHT - mockedScrollY : 0;
        const height = this.classList.contains('app-shell-header') ? BAR_HEIGHT : 0;
        return { top, bottom: top + height, left: 0, right: 0, width: 0, height, x: 0, y: top, toJSON: () => ({}) };
      });
    });

    afterEach(() => {
      layout.mockRestore();
    });

    function renderAt(path: string) {
      mockedPathname = path;
      window.history.replaceState(null, '', path);
      return render(
        <AppShellClient>
          <div>{path} content</div>
        </AppShellClient>
      );
    }

    function navigate(
      view: ReturnType<typeof render>,
      path: string,
      url = path,
      content: ReactNode = <div>{path} content</div>,
    ) {
      window.history.pushState(null, '', url);
      mockedPathname = path;
      view.rerender(<AppShellClient>{content}</AppShellClient>);
    }

    function traverse(view: ReturnType<typeof render>, path: string) {
      window.history.pushState(null, '', path);
      fireEvent.popState(window);
      mockedPathname = path;
      view.rerender(
        <AppShellClient>
          <div>{path} content</div>
        </AppShellClient>
      );
    }

    it('scrolls it to the top when a navigation leaves it clamped under the bar', () => {
      const view = renderAt('/notifications');

      // The browser clamped a long page's scroll to the short page's most: one bar.
      mockedScrollY = BAR_HEIGHT;
      navigate(view, '/search');

      expect(scrollToMock).toHaveBeenLastCalledWith({ top: 0, behavior: 'auto' });
    });

    it('leaves Back and Forward, hash links, the top and pages scrolled past the bar where they are', () => {
      const view = renderAt('/notifications');
      mockedScrollY = 30;

      // Back or Forward: the browser restores the position it kept.
      traverse(view, '/search');
      // A link to a section of the next page lands on that section.
      navigate(view, '/creations', '/creations#recent', <section id="recent">Recent</section>);
      // Next has already scrolled anything further down to its top.
      mockedScrollY = 400;
      navigate(view, '/invite');
      // Already at the top: the page starts below the bar.
      mockedScrollY = 0;
      navigate(view, '/feed');

      expect(scrollToMock).not.toHaveBeenCalled();
    });

    it('checks a page reached forward again after a Back landed on it', () => {
      const view = renderAt('/notifications');
      mockedScrollY = 30;

      traverse(view, '/search');
      navigate(view, '/invite');
      expect(scrollToMock).toHaveBeenLastCalledWith({ top: 0, behavior: 'auto' });
      scrollToMock.mockClear();

      // Search again, by a link this time: no longer the traversal's landing.
      mockedScrollY = 30;
      navigate(view, '/search');
      expect(scrollToMock).toHaveBeenLastCalledWith({ top: 0, behavior: 'auto' });

      // A Back that changed no page leaves no mark on the next navigation.
      scrollToMock.mockClear();
      fireEvent.popState(window);
      mockedScrollY = 30;
      navigate(view, '/notifications');
      expect(scrollToMock).toHaveBeenLastCalledWith({ top: 0, behavior: 'auto' });
    });

    it('scrolls a page reached by a hash that names nothing to its top', () => {
      const view = renderAt('/notifications');

      // The creator page's tab hashes select a tab and name no element, so
      // Next drops its scroll and the page would keep the last one's offset.
      mockedScrollY = 400;
      navigate(view, '/creators/someone', '/creators/someone#creator-creations');

      expect(scrollToMock).toHaveBeenLastCalledWith({ top: 0, behavior: 'auto' });
    });

    it('does nothing on the first load, or on a page drawn without the bar', () => {
      // A reload the browser brought back 30px down is the browser's call.
      mockedScrollY = 30;
      const view = renderAt('/notifications');
      expect(scrollToMock).not.toHaveBeenCalled();

      navigate(view, '/login');
      expect(screen.queryByRole('banner')).not.toBeInTheDocument();
      expect(scrollToMock).not.toHaveBeenCalled();
    });
  });

  it('opens an accessible mobile drawer and closes it with Escape', () => {
    render(
      <AppShellClient>
        <div>Page content</div>
      </AppShellClient>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));

    expect(screen.getByRole('dialog', { name: 'Navigation' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close navigation' })).toHaveFocus();
    expect(document.body.style.overflow).toBe('hidden');

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('dialog', { name: 'Navigation' })).not.toBeInTheDocument();
    expect(document.body.style.overflow).toBe('');
  });

  // The owner's decision for the phone-width web (2026-10-28, "Hide it while creating"): the
  // creators hide the bottom navigation, their bar holds the bottom edge, and the top bar's menu
  // reaches every page. The stylesheet's half: app-shell-bottom-nav-while-creating.test.ts.
  describe('while creating', () => {
    const drawerLinks = () => within(screen.getByRole('dialog', { name: 'Navigation' })).getAllByRole('link')
      .map((link) => [link.textContent, link.getAttribute('href'), link.getAttribute('aria-current')]);

    // Which paths hide it is the rule's own test (app-shell-bottom-nav-while-creating.test.ts):
    // here, that the shell draws the rule's answer.
    it('marks the image, video and motion creators as holding the bottom edge, and no other page', () => {
      for (const [pathname, hidden] of [
        ['/create-image', true], ['/create-video', true], ['/create-motion', true],
        // Pages that start as the creators' paths do, and the rest, keep it.
        ['/create', false], ['/create-workflow', false], ['/post/new', false], ['/showcase', false],
      ] as const) {
        mockedPathname = pathname;
        const { container, unmount } = render(
          <AppShellClient>
            <div>Page content</div>
          </AppShellClient>
        );
        const root = container.querySelector('.app-shell-root');
        expect(root?.getAttribute('data-bottom-nav') ?? null, pathname).toBe(hidden ? 'hidden' : null);
        unmount();
      }
    });

    it('draws the mark on the server, so a phone never sees the navigation come and go', () => {
      const { container, onRecoverableError, attributeWarnings } = hydrateShell({ server: '/create-video', browser: '/create-video' });
      expect(container.querySelector('.app-shell-root')).toHaveAttribute('data-bottom-nav', 'hidden');
      expect(onRecoverableError).not.toHaveBeenCalled();
      expect(attributeWarnings).toEqual([]);
    });

    it("names the navigation's places in the top bar's menu where it hides, the Create menu's two among them", () => {
      mockedPathname = '/create-video';
      render(
        <AppShellClient>
          <div>Creator</div>
        </AppShellClient>
      );
      // Search stays the top bar's own.
      expect(within(screen.getByRole('banner')).getByRole('link', { name: 'Search creators, posts, and recipes' })).toHaveAttribute('href', '/search');
      fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));

      expect(drawerLinks()).toEqual([
        ['Magic Booklet', '/', null],
        ['Home', '/', null],
        ['Explore', '/showcase', null],
        ['Marketplace', '/marketplace', null],
        // A way in, as the bottom bar's + was: the launchpad, never the page open.
        ['Generate', '/create', null],
        ['Post', '/post/new', null],
        ['Studio', '/creations', null],
        ['Templates', '/templates', null],
        ['Edit', '/create-edit', null],
        ['Workflow Canvas', '/create-workflow', null],
        ['AI agents', '/developers/mcp', null],
        ['Alerts', '/notifications', null],
        ['Profile', '/profile', null],
        ['Help & feedback', '/support', null],
      ]);
    });

    it("shows the Alerts count on the top bar's menu button where the navigation hides, and only there", () => {
      publishUnreadAlertsCount(3);
      try {
        for (const [pathname, shown] of [['/create-video', true], ['/showcase', false]] as const) {
          mockedPathname = pathname;
          const { unmount } = render(
            <AppShellClient>
              <div>Page content</div>
            </AppShellClient>
          );
          const menuButton = screen.getByRole('button', { name: /^Open navigation/ });
          // In the button's name too: a screen reader hears a button by its name, not its badge.
          expect(menuButton.getAttribute('aria-label'), pathname).toBe(shown ? 'Open navigation, 3 unread alerts' : 'Open navigation');
          // The count's words are text a screen reader reads, not an aria-label on a plain span.
          const badge = within(menuButton).queryByText('3 unread alerts')?.parentElement ?? null;
          expect(Boolean(badge), pathname).toBe(shown);
          // From 640px the bell shows the count: one count on the top bar.
          if (badge) expect(badge.className.split(' ')).toContain('sm:hidden');
          unmount();
        }
      } finally {
        publishUnreadAlertsCount(0);
      }
    });

    // The side navigation shows from 768px in px (globals.css). The menu button hid at md, 48rem,
    // which moves with the browser's text size: at a small one a creator between 48rem and 768px,
    // with no bottom navigation, had no way to the other pages at all.
    it("hides the menu button and its drawer from 768px in px, where the side navigation shows", () => {
      mockedPathname = '/create-video';
      render(
        <AppShellClient>
          <div>Creator</div>
        </AppShellClient>
      );
      const menuButton = screen.getByRole('button', { name: 'Open navigation' });
      expect(menuButton.className.split(' ')).toContain('min-[768px]:hidden');
      expect(menuButton.className.split(' ')).not.toContain('md:hidden');
      fireEvent.click(menuButton);
      const drawerLayer = screen.getByRole('dialog', { name: 'Navigation' }).parentElement!;
      expect(drawerLayer.className.split(' ')).toContain('min-[768px]:hidden');
    });

    it('leaves the menu as it was where the navigation shows', () => {
      mockedPathname = '/showcase';
      render(
        <AppShellClient>
          <div>Explore</div>
        </AppShellClient>
      );
      fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));

      expect(drawerLinks().map(([label]) => label)).toEqual([
        'Magic Booklet', 'Home', 'Explore', 'Marketplace', 'Studio', 'Templates', 'Edit', 'Workflow Canvas', 'AI agents', 'Profile', 'Help & feedback',
      ]);
    });
  });

  it('keeps sign-in focused by omitting workspace navigation', () => {
    mockedPathname = '/login';

    render(
      <AppShellClient>
        <div>Sign-in content</div>
      </AppShellClient>
    );

    expect(screen.getByRole('main')).toHaveTextContent('Sign-in content');
    expect(screen.queryByRole('navigation', { name: 'Primary mobile navigation' })).not.toBeInTheDocument();
  });

  it('keeps public referral landings focused by omitting workspace navigation', () => {
    mockedPathname = '/r/friend123';

    render(
      <AppShellClient>
        <div>Referral content</div>
      </AppShellClient>
    );

    expect(screen.getByRole('main')).toHaveTextContent('Referral content');
    expect(screen.queryByRole('navigation', { name: 'Primary mobile navigation' })).not.toBeInTheDocument();
  });

  // Owner, 2026-11-26: Help & Support is everyone's (its Chat tab asks a visitor to sign in, its
  // Updates and Roadmap are read by anyone), so Help & feedback opens it for every browser. Until
  // then a browser with no session went to the contact page, which the page's footnote still links.
  describe('Help & feedback', () => {
    const COOKIE = 'sb-shellref-auth-token';
    const shell = () => (
      <AppShellClient>
        <div>Creator</div>
      </AppShellClient>
    );

    beforeEach(() => {
      resetSupportUpdatesUnreadForTests();
    });

    afterEach(() => {
      document.cookie = `${COOKIE}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
      window.localStorage.removeItem(SUPPORT_UPDATES_SEEN_STORAGE_KEY);
      window.sessionStorage.removeItem(SUPPORT_UPDATES_LATEST_SESSION_KEY);
      resetSupportUpdatesUnreadForTests();
      vi.unstubAllEnvs();
    });

    /** The sidebar's link and, once the phone layout's menu is open, the drawer's. */
    function helpLinks() {
      const sidebar = within(screen.getByRole('complementary', { name: 'Primary navigation' }))
        .getByRole('link', { name: /^Help & feedback/ });
      fireEvent.click(screen.getByRole('button', { name: /^Open navigation/ }));
      const drawer = within(screen.getByRole('dialog', { name: 'Navigation' }))
        .getByRole('link', { name: /^Help & feedback/ });
      return [sidebar, drawer];
    }

    it('opens Help & Support from the sidebar and the drawer, with a session cookie or without', () => {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://shellref.supabase.co');
      mockedPathname = '/create-video';
      for (const withCookie of [false, true]) {
        if (withCookie) document.cookie = `${COOKIE}=base64-session; path=/`;
        const { unmount } = render(shell());
        expect(helpLinks().map((link) => link.getAttribute('href')), withCookie ? 'with a cookie' : 'without').toEqual(['/support', '/support']);
        unmount();
      }
    });

    it('keeps Help & Support whatever the account check finds', () => {
      vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://shellref.supabase.co');
      document.cookie = `${COOKIE}=base64-session; path=/`;
      mockedPathname = '/create-video';
      render(shell());

      act(() => publishAppShellAuthentication(false));
      const sidebarLink = within(screen.getByRole('complementary', { name: 'Primary navigation' }))
        .getByRole('link', { name: 'Help & feedback' });
      expect(sidebarLink).toHaveAttribute('href', '/support');
      act(() => publishAppShellAuthentication(true));
      expect(sidebarLink).toHaveAttribute('href', '/support');
    });

    // The plan's unread dot: an update newer than this device's last look at Updates.
    it('marks both links with a dot, said to a screen reader, while an update is newer than the last look', () => {
      window.sessionStorage.setItem(SUPPORT_UPDATES_LATEST_SESSION_KEY, JSON.stringify({ latestAt: '2026-11-26T12:00:00.000Z' }));
      window.localStorage.setItem(SUPPORT_UPDATES_SEEN_STORAGE_KEY, '2026-11-20T09:00:00.000Z');
      render(shell());

      for (const link of helpLinks()) {
        expect(link.querySelector('[data-support-updates-dot]')).not.toBeNull();
        expect(link).toHaveAccessibleName(/^Help & feedback, ?New updates$/);
        expect(link).toHaveAttribute('href', '/support');
      }
    });

    it('draws no dot once the newest update is seen, nor in the server\'s HTML', () => {
      window.sessionStorage.setItem(SUPPORT_UPDATES_LATEST_SESSION_KEY, JSON.stringify({ latestAt: '2026-11-26T12:00:00.000Z' }));
      expect(renderToString(shell())).not.toContain('data-support-updates-dot');

      window.localStorage.setItem(SUPPORT_UPDATES_SEEN_STORAGE_KEY, '2026-11-26T12:00:00.000Z');
      render(shell());
      for (const link of helpLinks()) {
        expect(link.querySelector('[data-support-updates-dot]')).toBeNull();
        expect(link).toHaveAccessibleName('Help & feedback');
      }
    });
  });

  // The post composer asks before its work is lost (useLeaveGuard): one tap on
  // Home in the bottom navigation used to drop a typed post and its files.
  describe('over a page with unsaved work', () => {
    const LEAVE_POST: ConfirmationRequest = {
      title: 'Leave this post?',
      message: 'Your changes haven’t been saved and will be lost.',
      confirmLabel: 'Leave without saving',
      cancelLabel: 'Keep editing',
      tone: 'danger',
    };

    /** Unsaved while its field holds text, as the composer is. */
    function PostDraft() {
      const [text, setText] = useState('');
      useLeaveGuard({ isDirty: text !== '', question: LEAVE_POST, historyKey: 'shellTestLeaveGuard' });
      return <input aria-label="Post text" value={text} onChange={(event) => setText(event.target.value)} />;
    }

    const shellWith = (page: ReactNode) => (
      <>
        <AppShellClient>{page}</AppShellClient>
        <FeedbackViewport />
      </>
    );

    function renderPostDraft(address = '/post/new') {
      mockedPathname = new URL(address, window.location.origin).pathname;
      // An entry of the page's own, for its guard to mark.
      window.history.pushState(null, '', address);
      return render(shellWith(<PostDraft />));
    }

    const writePost = () => fireEvent.change(screen.getByLabelText('Post text'), { target: { value: 'A sunset reel' } });
    const answer = async (label: 'Keep editing' | 'Leave without saving') => {
      const question = await screen.findByRole('alertdialog', { name: 'Leave this post?' });
      fireEvent.click(within(question).getByRole('button', { name: label }));
      await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    };

    beforeEach(() => {
      routerMocks.push.mockReset();
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('asks before the side and bottom navigation and the top bar leave, and follows a link only on a leave', async () => {
      const back = vi.spyOn(window.history, 'back');
      renderPostDraft();
      writePost();
      const bottomNavigation = () => screen.getByRole('navigation', { name: 'Primary mobile navigation' });

      for (const link of [
        within(screen.getByRole('complementary', { name: 'Primary navigation' })).getByRole('link', { name: 'Explore' }),
        within(bottomNavigation()).getByRole('link', { name: 'Home' }),
        within(createMenu()).getByRole('link', { name: 'Generate', hidden: true }),
        screen.getByRole('link', { name: 'Open alerts' }),
      ]) {
        fireEvent.click(link);
        await answer('Keep editing');
      }

      // Held before the links' own handlers ran: none of them navigated.
      expect(navigations).toEqual([]);
      expect(routerMocks.push).not.toHaveBeenCalled();
      expect(back).not.toHaveBeenCalled();
      expect(screen.getByLabelText('Post text')).toHaveValue('A sunset reel');

      fireEvent.click(within(bottomNavigation()).getByRole('link', { name: 'Home' }));
      await answer('Leave without saving');

      // Off the page's guard entry, then the tab chosen.
      await waitFor(() => expect(routerMocks.push).toHaveBeenCalledWith('/'));
      expect(back.mock.invocationCallOrder[0]).toBeLessThan(routerMocks.push.mock.invocationCallOrder[0]);
      expect(navigations).toEqual([]);
    });

    it('asks before the top bar search leaves, and searches on a leave', async () => {
      renderPostDraft();
      const searchField = screen.getByRole('combobox', { name: 'Search creators, posts, and recipes' });
      const searchForm = searchField.closest('form')!;
      fireEvent.change(searchField, { target: { value: 'neon city' } });

      // Nothing to lose yet: the search goes at once.
      fireEvent.submit(searchForm);
      expect(navigations).toEqual(['/search?q=neon+city']);

      writePost();
      fireEvent.submit(searchForm);
      await answer('Keep editing');
      expect(navigations).toEqual(['/search?q=neon+city']);

      fireEvent.submit(searchForm);
      await answer('Leave without saving');

      // Off the page's guard entry, then the search submitted again.
      await waitFor(() => expect(navigations).toEqual(['/search?q=neon+city', '/search?q=neon+city']));
    });

    // A link in the drawer closes it as it navigates, but the guard holds the
    // click before that handler runs, and the leave comes later by the router.
    it('closes the drawer when a link in it leaves', async () => {
      const view = renderPostDraft();
      writePost();
      fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));

      fireEvent.click(within(screen.getByRole('dialog', { name: 'Navigation' })).getByRole('link', { name: 'Explore' }));
      await answer('Leave without saving');
      await waitFor(() => expect(routerMocks.push).toHaveBeenCalledWith('/showcase'));

      // The router draws Explore under the shell.
      mockedPathname = '/showcase';
      view.rerender(shellWith(<div>Explore content</div>));

      expect(screen.queryByRole('dialog', { name: 'Navigation' })).not.toBeInTheDocument();
      expect(document.body.style.overflow).toBe('');
    });

    // Pressed again, the open tab takes the page to its top and goes nowhere,
    // whatever the page's query (a first profile opened from the composer).
    // Every control of the shell that names the tab is pressed (the account
    // menu's Profile is app-shell-account.test.tsx's): one named without the
    // shell's click would navigate here unasked.
    it.each([
      ['/profile?next=%2Fpost%2Fnew', 'profile', 3],
      ['/notifications?filter=unread', 'alerts', 2],
    ])('lets every control of the open tab at %s take a page with unsaved work to its top without asking', async (address, tab, count) => {
      renderPostDraft(address);
      writePost();
      fireEvent.click(screen.getByRole('button', { name: 'Open navigation' }));
      const controls = document.querySelectorAll<HTMLAnchorElement>(`a[data-app-nav-tab="${tab}"]`);
      // The side navigation's, the drawer's and the bottom navigation's
      // Profile; the bottom navigation's Alerts and the bell.
      expect(controls).toHaveLength(count);

      for (const control of controls) {
        scrollToMock.mockClear();
        fireEvent.click(control);
        expect(scrollToMock).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
      }

      await act(async () => {});
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(navigations).toEqual([]);

      // Any other tab is still a leave.
      fireEvent.click(within(screen.getByRole('complementary', { name: 'Primary navigation' })).getByRole('link', { name: 'Explore' }));
      await answer('Keep editing');
    });
  });
});
