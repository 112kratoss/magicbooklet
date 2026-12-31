import {
  Bell,
  Bot,
  Clapperboard,
  Gift,
  Home,
  Layers3,
  LayoutTemplate,
  Search,
  Sparkles,
  Store,
  UserRound,
  Users,
  Workflow,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { MouseEvent as ReactMouseEvent } from 'react';

import { CREATOR_PAGE_PATHS } from '@/lib/creator-pages';

export interface AppNavItem {
  id: 'home' | 'create' | 'studio' | 'templates' | 'showcase' | 'search' | 'marketplace' | 'edit' | 'workflow' | 'agents' | 'profile' | 'alerts' | 'invite';
  label: string;
  shortLabel: string;
  href: string;
  description: string;
  icon: LucideIcon;
  match: (pathname: string) => boolean;
}

/**
 * The shell's click on every control that names a tab (the navigation's, the
 * top bar's bell, the account menu's Profile): pressed on the tab already open,
 * it scrolls the page to its top instead of navigating (`AppShellClient`).
 * Such a control names its tab in `data-app-nav-tab`, and only one that takes
 * this click may: a page's leave guard lets that press through.
 */
export type AppNavClickHandler = (
  event: ReactMouseEvent<HTMLAnchorElement>,
  item: { id: AppNavItem['id'] | 'post' }
) => void;

const isExactOrChild = (pathname: string, href: string) =>
  pathname === href || pathname.startsWith(`${href}/`);

/**
 * A single-segment child of `href` — `/showcase/abc` but not `/showcase` and
 * not `/showcase/abc/def`. Query strings and hashes are ignored so a filtered
 * feed still reads as the section itself.
 */
const isDetailChildOf = (pathname: string, href: string) => {
  const path = pathname.split(/[?#]/)[0];
  if (!path.startsWith(`${href}/`)) return false;

  const segment = path.slice(href.length + 1);
  return segment.length > 0 && !segment.includes('/');
};

/**
 * A post and a creator profile are their own surfaces, not sub-pages of the
 * Explore feed they happen to sit under in the path. Either can be reached
 * from Home, Marketplace, Studio, a profile, or a shared link, so claiming the
 * Explore nav item would tell the viewer they are somewhere they are not.
 * Both get their own title below instead.
 */
const isPostDetailPath = (pathname: string) => isDetailChildOf(pathname, '/showcase');
const isCreatorProfilePath = (pathname: string) => isDetailChildOf(pathname, '/creators');

export const APP_NAV_ITEMS: AppNavItem[] = [
  {
    id: 'home',
    label: 'Home',
    shortLabel: 'Home',
    href: '/',
    description: 'Community feed and your creative workspace',
    icon: Home,
    // `/home` is the middleware rewrite target for signed-in `/` — match it
    // too in case a server-rendered pathname leaks through.
    match: (pathname) => pathname === '/' || pathname === '/home',
  },
  {
    id: 'create',
    label: 'Create',
    shortLabel: 'Create',
    href: '/create',
    description: 'Launch image, video, motion, template, and workflow tools',
    icon: Sparkles,
    match: (pathname) =>
      isExactOrChild(pathname, '/create') ||
      CREATOR_PAGE_PATHS.some((path) => pathname.startsWith(path)),
  },
  {
    id: 'studio',
    label: 'Studio',
    shortLabel: 'Studio',
    href: '/creations',
    description: 'Your generations, posts, and media library',
    icon: Layers3,
    match: (pathname) => isExactOrChild(pathname, '/creations') || isExactOrChild(pathname, '/post'),
  },
  {
    // Anime Studio, the one-tap templates and the community's: until 2026-12-22 nothing in the
    // shell led here, and the owner could not find it.
    id: 'templates',
    label: 'Templates',
    shortLabel: 'Templates',
    href: '/templates',
    description: 'Anime Studio and other ready-made formats',
    icon: LayoutTemplate,
    match: (pathname) => isExactOrChild(pathname, '/templates') || isExactOrChild(pathname, '/template-runs'),
  },
  {
    id: 'showcase',
    label: 'Explore',
    shortLabel: 'Explore',
    href: '/showcase',
    description: 'Community inspiration and remixable posts',
    icon: Users,
    match: (pathname) =>
      !isPostDetailPath(pathname) &&
      !isCreatorProfilePath(pathname) &&
      (isExactOrChild(pathname, '/showcase') || isExactOrChild(pathname, '/creators')),
  },
  {
    id: 'search',
    label: 'Search',
    shortLabel: 'Search',
    href: '/search',
    description: 'Find creators, public posts, and reusable recipes',
    icon: Search,
    match: (pathname) => isExactOrChild(pathname, '/search'),
  },
  {
    id: 'marketplace',
    label: 'Marketplace',
    shortLabel: 'Market',
    href: '/marketplace',
    description: 'Reusable post recipes and creator assets',
    icon: Store,
    match: (pathname) => isExactOrChild(pathname, '/marketplace'),
  },
  {
    // The video editor: it works on a desktop's width, and a phone is told so on its page.
    id: 'edit',
    label: 'Edit',
    shortLabel: 'Edit',
    href: '/create-edit',
    description: 'Join your clips, film what is missing',
    icon: Clapperboard,
    match: (pathname) => isExactOrChild(pathname, '/create-edit'),
  },
  {
    id: 'workflow',
    label: 'Workflow Canvas',
    shortLabel: 'Flow',
    href: '/create-workflow',
    description: 'Build reusable prompt and generation systems',
    icon: Workflow,
    match: (pathname) =>
      isExactOrChild(pathname, '/create-workflow') ||
      isExactOrChild(pathname, '/ai-workflow-builder') ||
      isExactOrChild(pathname, '/workflow-canvases'),
  },
  {
    // The agents' setup page, and the posting-only connector's (`/developers/mcp/posting`): before
    // this entry only the signed-out home's footer and Connected apps linked it.
    id: 'agents',
    label: 'AI agents',
    shortLabel: 'Agents',
    href: '/mcp',
    description: 'Create and post from Claude, ChatGPT, Codex and Cursor',
    icon: Bot,
    match: (pathname) => isExactOrChild(pathname, '/mcp') || isExactOrChild(pathname, '/developers'),
  },
  {
    id: 'alerts',
    label: 'Alerts',
    shortLabel: 'Alerts',
    href: '/notifications',
    description: 'Your generation results, updates, and community activity',
    icon: Bell,
    match: (pathname) => isExactOrChild(pathname, '/notifications'),
  },
  {
    id: 'invite',
    label: 'Invite & Earn',
    shortLabel: 'Invite',
    href: '/invite',
    description: 'Share your referral link and track bonus credits',
    icon: Gift,
    match: (pathname) => isExactOrChild(pathname, '/invite'),
  },
  {
    id: 'profile',
    label: 'Profile',
    shortLabel: 'You',
    href: '/profile',
    description: 'Account, creator identity, and settings',
    icon: UserRound,
    match: (pathname) => isExactOrChild(pathname, '/profile'),
  },
];

export function getActiveAppNavItem(pathname: string) {
  return APP_NAV_ITEMS.find((item) => item.match(pathname)) ?? null;
}

/**
 * The tabs that scroll back to the top when pressed while already open, as a
 * phone's tab bar does. A tab opened from another page always starts at the
 * top: the shell used to bring back where each of these was left, and a
 * Profile that opened at its last row read as a page that loaded wrong.
 */
const RESELECT_TO_TOP_TAB_IDS = new Set<AppNavItem['id']>([
  'home',
  'showcase',
  'alerts',
  'profile',
]);

/**
 * The tab open at `pathname` that its controls, pressed, take to its top
 * instead of navigating (`AppShellClient`), whatever the address's query.
 * Those controls name their tab in `data-app-nav-tab`, so that a page's leave
 * guard lets such a press through (`src/lib/use-leave-guard.ts`).
 */
export function getReselectableTabId(pathname: string) {
  if (pathname === '/' || pathname === '/home') return 'home';

  const item = APP_NAV_ITEMS.find(
    (candidate) => RESELECT_TO_TOP_TAB_IDS.has(candidate.id) && candidate.href === pathname
  );
  return item?.id ?? null;
}

/**
 * Pages that open with a heading of their own: the top bar names none of
 * them, where it used to say the page's name and section line just above the
 * page saying it again ("Studio" over "Studio").
 */
const OWN_HEADING_PATHS = new Set([
  '/showcase',
  '/creations',
  '/create',
  '/search',
  '/marketplace',
  '/notifications',
  '/invite',
  '/credits',
  '/pricing',
  '/templates',
  '/support',
]);
const OWN_HEADING_SECTIONS = ['/profile', '/models', '/marketplace/sell', '/post', '/mcp', '/developers'];

function pageHasOwnHeading(pathname: string) {
  return OWN_HEADING_PATHS.has(pathname)
    || OWN_HEADING_SECTIONS.some((section) => isExactOrChild(pathname, section));
}

/** The top bar's title, or null on a page whose own heading says what it is. */
export function getAppShellTitle(pathname: string): string | null {
  if (pageHasOwnHeading(pathname)) return null;
  if (pathname.startsWith('/alternatives')) return 'Compare';
  if (pathname.startsWith('/ai-image-generator')) return 'AI image generator';
  if (pathname.startsWith('/ai-video-generator')) return 'AI video generator';
  if (pathname.startsWith('/ai-motion-transfer')) return 'Motion transfer';
  // A page about the canvas, as its three neighbours are about the creators; Workflow Canvas still
  // marks it in the navigation and lends it its line, but the bar named it "Workflow Canvas".
  if (pathname.startsWith('/ai-workflow-builder')) return 'AI workflow builder';
  if (pathname.startsWith('/blog')) return 'Blog';
  if (pathname.startsWith('/contact')) return 'Contact';
  // The policy pages, by the names the footer gives them: no section claims them, so the bar read
  // "Workspace", the fallback below (2026-11-17).
  if (isExactOrChild(pathname, '/terms')) return 'Terms';
  if (isExactOrChild(pathname, '/privacy')) return 'Privacy';
  if (isExactOrChild(pathname, '/cancellation')) return 'Cancellation';
  if (isExactOrChild(pathname, '/delete-account')) return 'Delete account';
  if (pathname.startsWith('/login')) return 'Sign in';
  if (pathname.startsWith('/signup')) return 'Sign up';
  // No navigation item claims the layout studio yet, so without this the bar read "Workspace".
  if (isExactOrChild(pathname, '/create-layout')) return 'Layout Studio';
  if (pathname.startsWith('/templates/new')) return 'Create Template';
  if (pathname.startsWith('/template-runs')) return 'Create From Template';
  if (pathname.startsWith('/templates')) return 'Templates';
  // Required, not decoration: no nav item claims these paths, so without an
  // override the fallback below would read "Workspace".
  if (isPostDetailPath(pathname)) return 'Post';
  if (isCreatorProfilePath(pathname)) return 'Creator';

  return getActiveAppNavItem(pathname)?.label ?? 'Workspace';
}

/**
 * Whether the page hides the bottom navigation while creating (the owner's decision, 2026-10-28:
 * "Hide it while creating"): the image, video and motion creators (`CREATOR_PAGE_PATHS`) and pages
 * under them. Below 768px the creators' bar then holds the bottom edge where the navigation
 * floated, and the top bar's menu reaches every page the navigation did. From 768px no page has
 * the bottom navigation, so this changes nothing there; the app's own creator is not the web's.
 */
export function hidesBottomNav(pathname: string) {
  return CREATOR_PAGE_PATHS.some((path) => isExactOrChild(pathname, path));
}

/**
 * Where the shell's "Help & feedback" goes: Help & Support, for everyone (owner, 2026-11-26).
 * It opens on the chat, which asks a visitor or a guest to sign in, with the email beside it;
 * its Updates and Roadmap are everyone's, and its footnote links the contact page.
 */
export const APP_SHELL_HELP_HREF = '/support';

export function isMinimalAppChromePath(pathname: string) {
  return (
    pathname === '/child-safety' ||
    pathname === '/auth' ||
    pathname.startsWith('/auth/') ||
    pathname === '/login' ||
    pathname.startsWith('/login?') ||
    // The creator-name step after sign-up stands alone, as the app's does.
    pathname === '/onboarding' ||
    pathname.startsWith('/r/') ||
    // The admin console renders its own operator chrome and must not show the
    // consumer navigation, "Sign in" prompt, or mobile tab bar. An address
    // with no page under /admin is not the console: it is Next's not-found
    // page, which keeps the shell it was prerendered with (AppShellClient).
    pathname === '/admin' ||
    pathname.startsWith('/admin/')
  );
}

/**
 * Whether the root layout's selected segment is Next's not-found route, which
 * answers every address with no page. The bundler decides its spelling:
 * `/_not-found` under Turbopack (`next build`), `_not-found` under webpack
 * (`npm run dev`).
 */
export function isNotFoundRouteSegment(segment: string | null) {
  return segment === '/_not-found' || segment === '_not-found';
}

/**
 * The pathnames Home is drawn under, away from the not-found route: `/` in the
 * browser; `/home` on the server for a signed-in visit (the rewrite in
 * src/proxy.ts); `/index` where a production build prerenders the static `/`
 * (the live page's HTML wrote `returnUrl=%2Findex` on 2026-11-14); and
 * `/_not-found`, an internal pathname the static `/` was once evaluated with.
 * The shell draws all of them as `/`, on the server and in the browser alike,
 * so its first paint already reads Home. Drawn neutral until it mounted, the
 * title read "Workspace", then "Home" with its line beneath, and the search
 * field beside it moved 117px (owner's screen recording, 2026-11-14).
 */
const HOME_ROUTE_PATHNAMES = new Set(['/', '/home', '/index', '/_not-found']);

export function isHomeRoutePathname(pathname: string) {
  return HOME_ROUTE_PATHNAMES.has(pathname);
}

export interface CreateMenuItem {
  id: 'create' | 'post' | 'templates';
  label: string;
  body: string;
}

/**
 * The shell's Create menu, in the app's words: its centre + offers the same two
 * choices and the same Templates row under them
 * (`ugc-mobile/lib/create-menu-view-model.ts`), under the same heading
 * (`ugc-mobile/components/magic-create-menu.tsx`). `create-menu-parity.test.ts`
 * holds the two to one wording.
 */
export const CREATE_MENU_TITLE = 'Create or publish';
export const CREATE_MENU_SUBTITLE = 'Start with AI, or share work you already have.';
export const CREATE_MENU_ITEMS: ReadonlyArray<CreateMenuItem & { id: 'create' | 'post' }> = [
  { id: 'create', label: 'Generate', body: 'Image, Video, and Motion' },
  { id: 'post', label: 'Post', body: 'Share finished media' },
];
/** A place to choose from rather than a verb, so a row of its own under the two, as in the app. */
export const CREATE_MENU_TEMPLATES: CreateMenuItem = {
  id: 'templates',
  label: 'Templates',
  body: 'Anime Studio and more',
};

/**
 * The page a post was started on, for the composer: its `from` decides where
 * the composer's Back goes and what it says (`NewPostClient`), so the menu
 * names the page and no more. A page the composer has no Back for sends none,
 * and the composer goes back to Explore.
 */
const POST_COMPOSER_SOURCES: ReadonlyArray<{ matches: (pathname: string) => boolean; from: string }> = [
  { matches: (pathname) => pathname === '/' || pathname === '/home', from: 'home' },
  { matches: (pathname) => pathname === '/showcase', from: 'community' },
  { matches: (pathname) => isExactOrChild(pathname, '/profile'), from: 'profile' },
  { matches: (pathname) => isExactOrChild(pathname, '/marketplace/sell'), from: 'seller' },
  { matches: (pathname) => pathname === '/marketplace', from: 'marketplace' },
  { matches: (pathname) => pathname === '/creations', from: 'creations' },
];

export function getCreateMenuHref(id: CreateMenuItem['id'], pathname: string): string {
  if (id === 'create') return '/create';
  if (id === 'templates') return '/templates';
  const source = POST_COMPOSER_SOURCES.find((entry) => entry.matches(pathname));
  return source ? `/post/new?${new URLSearchParams({ from: source.from })}` : '/post/new';
}
