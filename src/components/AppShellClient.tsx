'use client';

import {
  Bell,
  HelpCircle,
  Menu,
  PanelLeft,
  Plus,
  X,
} from 'lucide-react';
import Link from 'next/link';
import BrandMark, { replayBrandMark } from './brand/BrandMark';
import { useIntentPrefetch } from './useIntentPrefetch';
import { usePathname, useSelectedLayoutSegment } from 'next/navigation';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  APP_NAV_ITEMS,
  APP_SHELL_HELP_HREF,
  type AppNavClickHandler,
  CREATE_MENU_ITEMS,
  getActiveAppNavItem,
  getAppShellTitle,
  getCreateMenuHref,
  getReselectableTabId,
  hidesBottomNav,
  isHomeRoutePathname,
  isMinimalAppChromePath,
  isNotFoundRouteSegment,
  type AppNavItem,
} from './app-shell-nav';
import { setAppShellSidebarHidden, useAppShellSidebarHidden } from '@/lib/app-shell-sidebar';
import { requestHomeFeedRefresh } from '@/lib/home-feed-refresh';
import AppShellCreateMenu, {
  APP_SHELL_CREATE_MENU_ID,
  CREATE_MENU_ICONS,
  openCreateMenuWithoutPopovers,
} from './AppShellCreateMenu';
import DeferredAppShellAccount from './DeferredAppShellAccount';
import { AppShellSearch, AppShellSearchButton } from '@/components/AppShellSearch';
import AlertsBadge from '@/components/AlertsBadge';
import { useUnreadAlertsCount } from '@/components/useUnreadAlertsCount';
import { useSupportUpdatesUnread } from '@/lib/support-updates-unread';

import { SUPPORT_HUB_WORDS } from '../../ugc-mobile/lib/support-hub-policy/support-hub-policy';

// The places to go. Search, Alerts, Create and Invite & Earn are the top bar's
// (its search field, the bell, the Create menu, the account menu), so the side
// navigation does not name them a second time.
const NAV_GROUPS = [
  { label: 'Discover', ids: ['home', 'showcase', 'marketplace'] },
  { label: 'Create', ids: ['studio', 'templates', 'edit', 'workflow', 'agents'] },
  { label: 'Account', ids: ['profile'] },
] as const;

// Where a page hides the bottom navigation (the creators: `hidesBottomNav`), the phone layout's
// menu also names the places only that navigation held on a phone, whose top bar shows no bell
// below 640px and no Create below 768px: the Create menu's two choices and Alerts, each at the
// head of its group. The top bar's menu then reaches every page.
const BOTTOM_NAV_ONLY_PLACES: Partial<Record<(typeof NAV_GROUPS)[number]['label'], ReadonlyArray<DrawerPlace['id']>>> = {
  Create: ['create', 'post'],
  Account: ['alerts'],
};
const NAV_GROUPS_WITHOUT_BOTTOM_NAV = NAV_GROUPS.map((group) => ({
  label: group.label,
  ids: [...(BOTTOM_NAV_ONLY_PLACES[group.label] ?? []), ...group.ids],
}));

const ALERTS_NAV_ITEM = APP_NAV_ITEMS.find((item) => item.id === 'alerts')!;
const HOME_NAV_ITEM = APP_NAV_ITEMS.find((item) => item.id === 'home')!;

/** A place the drawer links to: one of the shell's places, or one of the Create menu's two choices in its words. */
type DrawerPlace = Pick<AppNavItem, 'label' | 'href' | 'icon'> & { id: AppNavItem['id'] | 'post' };

const APP_SHELL_SIDEBAR_ID = 'app-shell-sidebar';

/**
 * Hides or shows the sidebar where it stands beside the page (768px and wider), from the top
 * bar's start, where a phone has its menu button instead (`src/lib/app-shell-sidebar.ts`). One
 * button that stays put, as the Claude app's does, drawn in the same icon either way so the
 * server's HTML is right before the page's script has read the choice.
 */
function SidebarToggle() {
  const hidden = useAppShellSidebarHidden();
  const label = hidden ? 'Show sidebar' : 'Hide sidebar';
  return (
    <button
      type="button"
      className="app-shell-sidebar-toggle ui-focus-ring relative h-12 w-12 shrink-0 items-center justify-center rounded-full border border-[var(--ui-border-default)] bg-[var(--ui-surface-2)] text-[var(--ui-text-secondary)] transition hover:bg-[var(--ui-surface-3)] hover:text-[var(--ui-text-primary)]"
      onClick={() => setAppShellSidebarHidden(!hidden)}
      aria-label={label}
      title={label}
      aria-controls={APP_SHELL_SIDEBAR_ID}
      aria-expanded={!hidden}
    >
      <PanelLeft className="h-5 w-5" aria-hidden />
    </button>
  );
}

/**
 * The top bar's bell. Its aria-label replaces what it holds, the badge's words included, so the
 * count goes into the label as the menu button's does ("Open alerts, 3 unread"). Its own component,
 * so the count's changes redraw this link and not the frame.
 */
function AlertsBellLink({ active, onNavigate }: { active: boolean; onNavigate: AppNavClickHandler }) {
  const unread = useUnreadAlertsCount();
  const label = unread > 0 ? `Open alerts, ${unread} unread` : 'Open alerts';

  return (
    <Link
      href={ALERTS_NAV_ITEM.href}
      prefetch={false}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      data-app-nav-tab={ALERTS_NAV_ITEM.id}
      onClick={(event) => onNavigate(event, ALERTS_NAV_ITEM)}
      className={`ui-focus-ring relative hidden h-12 w-12 items-center justify-center rounded-full border border-[var(--ui-border-default)] bg-[var(--ui-surface-2)] transition hover:bg-[var(--ui-surface-3)] hover:text-[var(--ui-text-primary)] sm:inline-flex ${
        active ? 'text-[var(--ui-primary)]' : 'text-[var(--ui-text-muted)]'
      }`}
    >
      <Bell className="h-[18px] w-[18px]" aria-hidden />
      <AlertsBadge className="absolute -right-1 -top-1" />
    </Link>
  );
}

/**
 * The top bar's menu button, hidden from 768px in px, as the side navigation shows
 * (globals.css): a rem breakpoint moved with the browser's text size and, on a creator, left a
 * small-text window with no navigation at all. Where the page hides the bottom navigation (the
 * creators), the Alerts count that only the navigation held below 640px shows here, in the
 * button's name too; from 640px the bell shows it. Its own component, so the count's changes
 * redraw this button and not the frame.
 */
function NavigationMenuButton({ open, onOpen, carriesAlerts }: { open: boolean; onOpen: () => void; carriesAlerts: boolean }) {
  const unread = useUnreadAlertsCount();
  const label = carriesAlerts && unread > 0 ? `Open navigation, ${unread} unread alerts` : 'Open navigation';

  return (
    <button
      type="button"
      className="ui-focus-ring relative inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-[var(--ui-border-default)] bg-[var(--ui-surface-2)] text-[var(--ui-text-secondary)] transition hover:bg-[var(--ui-surface-3)] min-[768px]:hidden"
      onClick={onOpen}
      aria-label={label}
      aria-expanded={open}
    >
      <Menu className="h-5 w-5" aria-hidden />
      {carriesAlerts ? <AlertsBadge className="absolute -right-1 -top-1 sm:hidden" /> : null}
    </button>
  );
}

function drawerPlace(id: DrawerPlace['id'], pathname: string): DrawerPlace | null {
  const choice = CREATE_MENU_ITEMS.find((item) => item.id === id);
  if (choice) {
    return { id, label: choice.label, href: getCreateMenuHref(choice.id, pathname), icon: CREATE_MENU_ICONS[choice.id] };
  }
  return APP_NAV_ITEMS.find((item) => item.id === id) ?? null;
}

function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/** Where the sidebar takes the drawer's place and the drawer's layer is hidden (`min-[768px]:hidden`). */
const SIDEBAR_SHOWN_QUERY = '(min-width: 768px)';

/**
 * Next scrolls a new page to its top only when the page's first element is out
 * of view, and a top hidden under the sticky bar still counts as in view. A
 * short page (a min-h-screen root makes it one bar taller than the window)
 * opened from a scrolled one keeps the scroll the browser clamped it to, its top
 * under the bar. That clamp can leave at most the bar's height, so a page found
 * scrolled that little with its top under the bar goes to the top.
 *
 * Not `scroll-padding-top` on the root, the remedy Next's docs give for sticky
 * headers: every focus then scrolls the page to reveal a control already in
 * view in the bar or in the drawer, half a window at a time.
 */
function bringPageTopOutFromUnderBar() {
  const bar = document.querySelector('.app-shell-header');
  const main = document.getElementById('main-content');
  if (!bar || !main) return;

  const barBottom = bar.getBoundingClientRect().bottom;
  if (window.scrollY <= barBottom && main.getBoundingClientRect().top < barBottom) {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }
}

/** Whether a URL hash names something Next scrolls to (its own lookup). */
function hashHasTarget(hash: string) {
  let fragment = hash.slice(1);
  try {
    fragment = decodeURIComponent(fragment);
  } catch {
    // A malformed escape is looked up as written.
  }
  return fragment === 'top'
    || document.getElementById(fragment) !== null
    || document.getElementsByName(fragment).length > 0;
}


function DesktopNavItem({
  item,
  active,
  onNavigate,
}: {
  item: AppNavItem;
  active: boolean;
  onNavigate: AppNavClickHandler;
}) {
  const Icon = item.icon;
  const prefetchOnIntent = useIntentPrefetch(item.href, active);

  return (
    <Link
      href={item.href}
      prefetch={false}
      onPointerEnter={prefetchOnIntent.onPointerEnter}
      onFocus={prefetchOnIntent.onFocus}
      aria-current={active ? 'page' : undefined}
      // Every control of a tab names it, for a page's leave guard: pressed
      // while the tab is open, it goes nowhere (getReselectableTabId).
      data-app-nav-tab={item.id}
      onClick={(event) => onNavigate(event, item)}
      className={`ui-focus-ring group relative flex min-h-11 items-center gap-3 rounded-2xl border px-3 py-2 text-[13px] font-semibold transition ${
        active
          ? 'border-[rgba(255,122,89,0.3)] bg-[var(--ui-primary-soft)] text-[var(--ui-text-primary)]'
          : 'border-transparent text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text-primary)]'
      }`}
      title={item.description}
    >
      {active ? (
        <span className="absolute left-0 h-5 w-[3px] rounded-full bg-[var(--ui-primary)]" aria-hidden />
      ) : null}
      <Icon
        className={`h-[18px] w-[18px] ${
          active ? 'text-[var(--ui-primary)]' : 'text-[var(--ui-text-faint)] group-hover:text-[var(--ui-text-secondary)]'
        }`}
        aria-hidden
      />
      <span>{item.label}</span>
    </Link>
  );
}

function DrawerNavItem({
  item,
  active,
  onClick,
  onNavigate,
}: {
  item: DrawerPlace;
  active: boolean;
  onClick: () => void;
  onNavigate: AppNavClickHandler;
}) {
  const Icon = item.icon;

  return (
    <Link
      href={item.href}
      prefetch={false}
      aria-current={active ? 'page' : undefined}
      data-app-nav-tab={item.id}
      onClick={(event) => {
        onClick();
        onNavigate(event, item);
      }}
      className={`ui-focus-ring flex min-h-12 items-center gap-3 rounded-2xl border px-3 py-3 text-sm font-bold transition ${
        active
          ? 'border-[rgba(255,122,89,0.28)] bg-[var(--ui-primary-soft)] text-[var(--ui-text-primary)]'
          : 'border-transparent text-[var(--ui-text-secondary)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text-primary)]'
      }`}
    >
      <Icon className={`h-[18px] w-[18px] ${active ? 'text-[var(--ui-primary)]' : 'text-[var(--ui-text-faint)]'}`} aria-hidden />
      <span>{item.label}</span>
      {item.id === 'alerts' ? <AlertsBadge className="ml-auto" /> : null}
    </Link>
  );
}

function BottomNavItem({
  item,
  active,
  onNavigate,
}: {
  item: AppNavItem;
  active: boolean;
  onNavigate: AppNavClickHandler;
}) {
  const Icon = item.icon;

  // The centre + opens the Create menu, as the app's does, rather than going
  // to /create: a post starts there too.
  if (item.id === 'create') {
    return (
      <button
        type="button"
        popoverTarget={APP_SHELL_CREATE_MENU_ID}
        onClick={openCreateMenuWithoutPopovers}
        aria-label="Create"
        className="ui-focus-ring relative flex min-w-0 flex-1 flex-col items-center justify-end gap-0.5 rounded-2xl pb-1 text-xs font-extrabold text-[var(--ui-primary)]"
      >
        <span className="absolute -top-6 flex h-[58px] w-[58px] items-center justify-center rounded-full border-[3px] border-[var(--ui-surface-1)] bg-[var(--ui-primary)] text-[var(--ui-primary-on)] shadow-[0_8px_20px_rgba(0,0,0,0.36)] transition active:scale-[0.985]">
          <Plus className="h-6 w-6" strokeWidth={2.7} aria-hidden />
        </span>
        <span>Create</span>
      </button>
    );
  }

  return (
    <Link
      href={item.href}
      prefetch={false}
      aria-current={active ? 'page' : undefined}
      data-app-nav-tab={item.id}
      onClick={(event) => onNavigate(event, item)}
      className={`ui-focus-ring relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-full px-1 py-2 text-[11px] font-bold transition ${
        active
          ? 'bg-[var(--ui-primary-soft)] text-[var(--ui-primary)]'
          : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text-primary)]'
      }`}
    >
      {active ? <span className="absolute top-1 h-[3px] w-[18px] rounded-full bg-[var(--ui-primary)]" aria-hidden /> : null}
      <Icon className="h-5 w-5" strokeWidth={active ? 2.5 : 2.1} aria-hidden />
      {item.id === 'alerts' ? <AlertsBadge className="absolute left-1/2 top-1.5 ml-1" /> : null}
      <span className="max-w-full truncate">{item.shortLabel}</span>
    </Link>
  );
}

/**
 * The brand is Home's other control: elsewhere it goes Home, and on Home it does what
 * Home does there, so a scrolled feed goes back to its top and one already at its top
 * is fetched afresh. It names the tab for a page's leave guard, as Home does, and is
 * marked current with it: the build's check of the prerendered Home
 * (scripts/build/check-home-shell-prerender.mjs) reads every control naming Home.
 */
function Brand({
  active,
  compact = false,
  onClick,
  onNavigate,
}: {
  active: boolean;
  compact?: boolean;
  onClick?: () => void;
  onNavigate: AppNavClickHandler;
}) {
  const markRef = useRef<HTMLSpanElement>(null);
  return (
    <Link
      href={HOME_NAV_ITEM.href}
      prefetch={false}
      aria-current={active ? 'page' : undefined}
      data-app-nav-tab={HOME_NAV_ITEM.id}
      // The sidebar's mark plays its sting as the page opens, and again when a mouse comes onto
      // the brand; the drawer's (`compact`) is drawn still, since it mounts on every open.
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse') replayBrandMark(markRef.current);
      }}
      onClick={(event) => {
        onClick?.();
        onNavigate(event, HOME_NAV_ITEM);
      }}
      className="ui-focus-ring flex items-center gap-3 rounded-2xl text-[var(--ui-text-primary)]"
    >
      {/* 768px: where globals.css shows `.app-shell-sidebar`. */}
      <BrandMark ref={markRef} still={compact} shownWhen={compact ? undefined : '(min-width: 768px)'} />
      <span className="min-w-0">
        <span className="block truncate text-[15px] font-extrabold tracking-tight">Magic Booklet</span>
        {!compact ? (
          <span className="mt-0.5 block text-[10px] font-bold uppercase tracking-[0.18em] text-[var(--ui-text-faint)]">
            Creator studio
          </span>
        ) : null}
      </span>
    </Link>
  );
}

/** Help & feedback's mark for an update not seen yet: a coral dot on the icon's corner, which moves nothing. */
function SupportUpdatesDot() {
  return (
    <span
      aria-hidden
      data-support-updates-dot
      className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-[var(--ui-primary)] ring-2 ring-[var(--ui-bg-app)]"
    />
  );
}

const AppShellFrame = memo(function AppShellFrame({
  isNotFoundRoute,
  children,
}: {
  isNotFoundRoute: boolean;
  children: React.ReactNode;
}) {
  const routePathname = usePathname() || '/';
  // The not-found page keeps the neutral shell it was prerendered with, before
  // and after hydration, at every address (see AppShellClient below). Home is
  // `/` under every pathname the server draws it with (isHomeRoutePathname), so
  // the server's shell and the browser's agree from the first paint.
  const pathname = isNotFoundRoute ? '' : isHomeRoutePathname(routePathname) ? '/' : routePathname;
  const [mobileOpen, setMobileOpen] = useState(false);
  // The drawer goes with the page it opened over. A link in it closes it as
  // it navigates, but a page with unsaved work holds the click before that
  // handler runs (src/lib/use-leave-guard.ts), and a leave comes later, by the
  // router.
  const [drawerPathname, setDrawerPathname] = useState(routePathname);
  if (drawerPathname !== routePathname) {
    setDrawerPathname(routePathname);
    setMobileOpen(false);
  }
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  // Help & feedback's dot: an update in Help & Support newer than this device's last look there,
  // read once a browser session while the browser is idle and drawn in the browser alone
  // (src/lib/support-updates-unread.ts). Not asked where the shell draws no navigation.
  const supportUpdatesUnread = useSupportUpdatesUnread(!isMinimalAppChromePath(pathname));

  const activeItem = useMemo(() => getActiveAppNavItem(pathname), [pathname]);
  const title = useMemo(() => getAppShellTitle(pathname), [pathname]);
  const bottomNavHidden = hidesBottomNav(pathname);
  const drawerGroups: ReadonlyArray<{ label: string; ids: ReadonlyArray<DrawerPlace['id']> }> =
    bottomNavHidden ? NAV_GROUPS_WITHOUT_BOTTOM_NAV : NAV_GROUPS;
  const visibleBottomItems = useMemo(() => {
    const ids = ['home', 'showcase', 'create', 'alerts', 'profile'] as const;
    return ids
      .map((id) => APP_NAV_ITEMS.find((item) => item.id === id))
      .filter((item): item is AppNavItem => Boolean(item));
  }, []);

  const handleAppNavClick = useCallback<AppNavClickHandler>((event, item) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }

    // Pressing the tab that is already open returns it to its top. Any other
    // tab is an ordinary navigation: Next scrolls the new page to its top, and
    // the effect below finishes the job under the bar.
    if (getReselectableTabId(routePathname) !== item.id) return;

    event.preventDefault();
    // Home already at its top has nothing to scroll: its feed is fetched afresh
    // instead, as a feed tapped at its top refreshes on X and Instagram. Below 1px,
    // since a zoomed page can rest a fraction of a pixel from 0.
    if (item.id === 'home' && window.scrollY < 1) {
      requestHomeFeedRefresh();
      return;
    }
    window.scrollTo({
      top: 0,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  }, [routePathname]);

  // Back and Forward bring a page back where the browser left it, which the
  // check below must leave alone: remember where each traversal lands. In the
  // capture phase, so it is noted before Next's own listener commits the page.
  const traversalPathRef = useRef<string | null>(null);
  useEffect(() => {
    const rememberTraversal = () => {
      traversalPathRef.current = window.location.pathname;
    };
    window.addEventListener('popstate', rememberTraversal, { capture: true });
    return () => window.removeEventListener('popstate', rememberTraversal, { capture: true });
  }, []);

  // A layout effect: it runs after Next's own scroll (the page's layout
  // effects come first) but before any page reads the scroll in a passive
  // effect, where Explore's bootstrap would take this reset for the visitor
  // scrolling, and before the frame is painted.
  const previousPathnameRef = useRef(routePathname);
  useLayoutEffect(() => {
    if (previousPathnameRef.current === routePathname) return;
    previousPathnameRef.current = routePathname;

    const traversalPath = traversalPathRef.current;
    traversalPathRef.current = null;
    // A traversal lands where it was left.
    if (traversalPath === routePathname) return;

    const { hash } = window.location;
    if (!hash) {
      bringPageTopOutFromUnderBar();
    } else if (!hashHasTarget(hash) && window.scrollY > 0) {
      // A hash that names no element, as the creator page's tab hashes do:
      // Next drops its scroll altogether and the page keeps the last offset.
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [routePathname]);

  useEffect(() => {
    if (!mobileOpen) return;

    const previouslyFocused = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMobileOpen(false);
        return;
      }

      if (event.key !== 'Tab' || !drawerRef.current) return;

      const focusable = Array.from(
        drawerRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      );
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    // The drawer closes as the window widens past it. Its layer is hidden there, but an open
    // drawer kept its aria-modal, the page's aria-hidden and the scroll lock, so the page was
    // hidden from screen readers and every inline clip counted as under a dialog (#1097).
    const sidebarShown = typeof window.matchMedia === 'function' ? window.matchMedia(SIDEBAR_SHOWN_QUERY) : null;
    let closedAsSidebarShows = false;
    const closeAsSidebarShows = (event: MediaQueryListEvent) => {
      if (!event.matches) return;
      closedAsSidebarShows = true;
      setMobileOpen(false);
    };

    document.addEventListener('keydown', handleKeyDown);
    sidebarShown?.addEventListener?.('change', closeAsSidebarShows);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      sidebarShown?.removeEventListener?.('change', closeAsSidebarShows);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus();
      // Closed by the widening, the menu button it hands focus back to is hidden and the close
      // button that held it went with the drawer: the page's content takes focus instead, so
      // the next Tab goes on from there, not from the top of the document.
      if (closedAsSidebarShows && document.activeElement !== previouslyFocused) {
        document.getElementById('main-content')?.focus({ preventScroll: true });
      }
    };
  }, [mobileOpen]);

  if (isMinimalAppChromePath(pathname)) {
    return (
      <main id="main-content" tabIndex={-1}>
        {children}
      </main>
    );
  }

  return (
    // The stylesheet hides the bottom navigation, and the room kept for it, on a page that holds
    // the bottom edge itself (`.app-shell-root[data-bottom-nav='hidden']` in globals.css).
    <div className="app-shell-root" data-bottom-nav={bottomNavHidden ? 'hidden' : undefined}>
      <aside id={APP_SHELL_SIDEBAR_ID} className="app-shell-sidebar" aria-label="Primary navigation">
        <div className="px-4 pt-5">
          <Brand active={activeItem?.id === HOME_NAV_ITEM.id} onNavigate={handleAppNavClick} />
        </div>

        <nav className="app-scrollbar mt-7 flex flex-1 flex-col gap-5 overflow-y-auto px-3 pb-4">
          {NAV_GROUPS.map((group) => (
            <div key={group.label}>
              <div className="mb-1.5 px-3 text-[10px] font-bold uppercase tracking-[0.18em] text-[var(--ui-text-faint)]">
                {group.label}
              </div>
              <div className="flex flex-col gap-1">
                {group.ids.map((id) => {
                  const item = APP_NAV_ITEMS.find((candidate) => candidate.id === id);
                  return item ? (
                    <DesktopNavItem
                      key={item.id}
                      item={item}
                      active={activeItem?.id === item.id}
                      onNavigate={handleAppNavClick}
                    />
                  ) : null;
                })}
              </div>
            </div>
          ))}
        </nav>

        <Link
          href={APP_SHELL_HELP_HREF}
          prefetch={false}
          className="ui-focus-ring mx-3 mb-4 flex min-h-12 items-center gap-3 rounded-full border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-2)] pl-2 pr-4 py-2 text-[13px] font-bold text-[var(--ui-text-secondary)] transition hover:border-[var(--ui-border-default)] hover:bg-[var(--ui-surface-3)] hover:text-[var(--ui-text-primary)]"
        >
          <span className="relative flex h-8 w-8 items-center justify-center rounded-full bg-[var(--ui-surface-inset)] text-[var(--ui-text-secondary)]">
            <HelpCircle className="h-4 w-4" aria-hidden />
            {supportUpdatesUnread ? <SupportUpdatesDot /> : null}
          </span>
          <span>Help & feedback</span>
          {supportUpdatesUnread ? <span className="sr-only">{`, ${SUPPORT_HUB_WORDS.unreadUpdates}`}</span> : null}
        </Link>
      </aside>

      <div className="app-shell-main" aria-hidden={mobileOpen ? true : undefined}>
        <header className="app-shell-header">
          <div className="flex min-w-0 items-center gap-3">
            <NavigationMenuButton
              open={mobileOpen}
              onOpen={() => setMobileOpen(true)}
              carriesAlerts={bottomNavHidden}
            />
            <SidebarToggle />
            {title !== null ? (
              <div className="min-w-0">
                {/* On a phone the title is drawn whole or not at all: one the row has no room for drops onto a
                    second line the box clips (the zero-width space gives the line a break to take), where an
                    ellipsis left "Crea…" beside the sign-in pill. Every page has a heading of its own. From
                    640px the bar's left cluster shares its row with the search field and is often a few
                    pixels wide, so the title keeps its ellipsis there and is never dropped. */}
                <div data-app-shell-title className="h-5 overflow-hidden text-[15px] font-extrabold leading-5 text-[var(--ui-text-primary)] sm:h-auto sm:leading-[inherit]">
                  <span aria-hidden="true" className="sm:hidden">&#8203;</span>
                  <span className="inline-block whitespace-nowrap sm:block sm:truncate">{title}</span>
                </div>
                {activeItem ? (
                  // Cut between words, never inside one: each word is an atomic inline, which the line's
                  // ellipsis hides whole (CSS Overflow 3), where a line of plain text was cut mid-word
                  // ("…and workflo…", 2026-11-17). A word carries the space before it, so none is left
                  // before the ellipsis, and a screen reader reads the line as one.
                  <div className="hidden truncate text-xs text-[var(--ui-text-faint)] lg:block">
                    <span className="sr-only">{activeItem.description}</span>
                    <span aria-hidden="true">
                      {activeItem.description.split(' ').map((word, index) => (
                        <span key={index} className="inline-block">{index === 0 ? word : `\u00a0${word}`}</span>
                      ))}
                    </span>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          {/* The search page has its own box, so the bar's gives way there. */}
          {activeItem?.id !== 'search' ? <AppShellSearch /> : null}

          {/* Never shrinks: the search field gives way (.app-shell-search in globals.css). */}
          <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-3">
            {/* Below 1024px the bar's field folds into this button; the search page has its own box. */}
            {activeItem?.id !== 'search' ? <AppShellSearchButton /> : null}
            {/* Alerts' only control from 768px, where the side navigation does
                not name it: pressed on Alerts, it brings the page to its top as
                the tabs do. */}
            <AlertsBellLink active={activeItem?.id === 'alerts'} onNavigate={handleAppNavClick} />
            <button
              type="button"
              popoverTarget={APP_SHELL_CREATE_MENU_ID}
              onClick={openCreateMenuWithoutPopovers}
              aria-label="Create"
              className="app-shell-create ui-focus-ring min-h-12 items-center justify-center gap-2 rounded-full bg-[var(--ui-primary)] text-sm font-extrabold text-[var(--ui-primary-on)] transition hover:bg-[var(--ui-primary-strong)] active:scale-[0.985]"
            >
              <Plus className="h-4 w-4" aria-hidden />
              <span className="app-shell-create-label">Create</span>
            </button>
            <DeferredAppShellAccount pathname={pathname} onNavigate={handleAppNavClick} />
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="app-shell-content app-scrollbar">
          {children}
        </main>
      </div>

      <nav
        className="app-shell-bottom-nav"
        aria-label="Primary mobile navigation"
        aria-hidden={mobileOpen ? true : undefined}
      >
        {visibleBottomItems.map((item) => (
          <BottomNavItem
            key={item.id}
            item={item}
            active={activeItem?.id === item.id}
            onNavigate={handleAppNavClick}
          />
        ))}
      </nav>

      <AppShellCreateMenu pathname={pathname} routePathname={routePathname} />

      {mobileOpen ? (
        <div
          className="fixed inset-0 z-[80] bg-black/[0.72] backdrop-blur-sm min-[768px]:hidden"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) setMobileOpen(false);
          }}
        >
          <div
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            className="ui-enter app-scrollbar flex h-full w-[min(88vw,370px)] flex-col overflow-y-auto border-r border-[var(--ui-border-default)] bg-[var(--ui-bg-app)] p-4 shadow-2xl shadow-black"
          >
            <div className="flex items-center justify-between gap-3">
              <Brand active={activeItem?.id === HOME_NAV_ITEM.id} compact onClick={() => setMobileOpen(false)} onNavigate={handleAppNavClick} />
              <button
                ref={closeButtonRef}
                type="button"
                className="ui-focus-ring flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-[var(--ui-border-default)] text-[var(--ui-text-secondary)] transition hover:bg-[var(--ui-surface-2)]"
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation"
              >
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>

            <nav className="mt-8 flex flex-col gap-6">
              {drawerGroups.map((group) => (
                <div key={group.label}>
                  <div className="mb-1.5 px-3 text-[10px] font-bold uppercase tracking-[0.18em] text-[var(--ui-text-faint)]">
                    {group.label}
                  </div>
                  <div className="flex flex-col gap-1">
                    {group.ids.map((id) => {
                      const item = drawerPlace(id, pathname);
                      return item ? (
                        <DrawerNavItem
                          key={item.id}
                          item={item}
                          // Generate opens the launchpad: a way in, as the bottom bar's + was,
                          // never the page open, though its section claims the creators.
                          active={item.id !== 'create' && activeItem?.id === item.id}
                          onClick={() => setMobileOpen(false)}
                          onNavigate={handleAppNavClick}
                        />
                      ) : null;
                    })}
                  </div>
                </div>
              ))}
            </nav>

            <Link
              href={APP_SHELL_HELP_HREF}
              prefetch={false}
              onClick={() => setMobileOpen(false)}
              className="ui-focus-ring mt-8 flex min-h-12 items-center gap-3 rounded-full border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-2)] px-3 text-sm font-bold text-[var(--ui-text-secondary)]"
            >
              <span className="relative flex">
                <HelpCircle className="h-[18px] w-[18px]" aria-hidden />
                {supportUpdatesUnread ? <SupportUpdatesDot /> : null}
              </span>
              Help & feedback
              {supportUpdatesUnread ? <span className="sr-only">{`, ${SUPPORT_HUB_WORDS.unreadUpdates}`}</span> : null}
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
});

export default function AppShellClient({ children }: { children: React.ReactNode }) {
  // In production every address with no page is answered with the one
  // build-time `/_not-found` prerender. Its shell was drawn for that internal
  // pathname, but the browser reads the address it visited: `/auth/<x>` wants
  // no shell and `/blog/a/b` another title, and on that mismatch React threw
  // the server's markup away. The route tree comes with the page, so this
  // segment reads the same on both sides.
  //
  // Read here, outside the memoised frame: the segment comes from the router's
  // whole state, which also changes when only the query or the hash does (the
  // Explore reel, search), and the frame draws again only when its pathname or
  // this flag changes. The root layout's `children` keeps its identity.
  const isNotFoundRoute = isNotFoundRouteSegment(useSelectedLayoutSegment());
  return <AppShellFrame isNotFoundRoute={isNotFoundRoute}>{children}</AppShellFrame>;
}
