import { getMagicTabBarMetrics } from './tab-bar-layout';
import {
  MEDIUM_WINDOW_MIN_WIDTH,
  TWO_PANE_MIN_HEIGHT,
  windowClassFor,
  type WindowClass,
} from './window-class';

/**
 * The shell the tab screens are drawn in: where the navigation goes and how
 * much room it leaves them (foldables and tablets plan, W0 and W1, in
 * `archive/foldables-and-tablets-2026-12-01/` in the parent folder).
 *
 * A wide window gets the web's layout (the owner's decisions D1 and D2,
 * 2026-12-02): from 600pt an icon rail at the left in place of the dock, and
 * from 768pt, the web's own breakpoint, the web's 216pt labelled sidebar, which
 * folds back to the rail from a button at its head. A rail or a sidebar takes
 * width from the side of every tab screen, so a tab screen sizes itself from
 * the room left beside the navigation, the content frame, and never from the
 * window: an 840pt window with the sidebar leaves 624pt. Tab screens read the
 * frame through `useContentFrame()` (`lib/use-content-frame.tsx`), which the
 * tabs layout provides.
 *
 * A compact window, under 600pt (every phone held upright, half of a tablet in
 * split screen), keeps the dock exactly as it has always been drawn: it floats
 * over the bottom of the content and takes nothing from its side, so the frame
 * is the whole window.
 *
 * The navigation surrounds the tab screens and, since W1b, the screens pushed
 * over them, which stand beside it (`rootRouteStandsBeside`). The reel, Create,
 * the composer, onboarding and sign-in cover it as they cover the dock, and
 * keep the window (`ROOT_ROUTES_KEEPING_THE_WINDOW`, `CoversNavigation`).
 */

/** How the tabs' navigation is drawn: the floating dock, the icon rail, or the labelled sidebar. */
export type TabNavigation = 'dock' | 'rail' | 'sidebar';

/** The icon rail's width (the owner's decision): Material's navigation rail is 80dp. */
export const RAIL_WIDTH = 80;
/** The labelled sidebar's width: the web's (`.app-shell-root` in `src/app/globals.css`). */
export const SIDEBAR_WIDTH = 216;
/** The rail stands beside a window from this width: the first medium width. */
export const RAIL_MIN_WINDOW_WIDTH = MEDIUM_WINDOW_MIN_WIDTH;
/** The sidebar stands beside a window from this width, the web's own breakpoint: a tablet held upright has it. */
export const SIDEBAR_MIN_WINDOW_WIDTH = 768;
/**
 * A window shorter than this keeps the rail, never the sidebar: Material's
 * compact height. A phone turned sideways (923 × 411) is wide enough for the
 * sidebar, but its labelled list would not fit the height.
 */
export const SIDEBAR_MIN_WINDOW_HEIGHT = TWO_PANE_MIN_HEIGHT;

export interface WindowSize {
  width: number;
  height: number;
}

/**
 * The safe-area insets at a window's two sides (W8 of the foldables and
 * tablets plan): a camera cutout held to one side, Android's navigation bar at
 * the side, the iPhone Duo's status column (84pt on the right of both of its
 * screens). Each a size above 0, or 0 (`sideInsetsFor`).
 *
 * One rule for both sides, on every screen that can be wide or turned: the room
 * a screen lays out in is the window less both insets. Whatever a person
 * presses or reads stands inside them, at the gap it keeps from the edge where
 * there is none; a picture, a backdrop or a panel's ground may run under them.
 * Where both are 0, every phone held upright, nothing changes. The tab screens
 * get it from the shell (`frameLeft`, `frameRight`); a screen drawn over the
 * tabs (the reel, a post, a sheet) keeps it itself, reading the insets from
 * `useSideInsets()` (`lib/side-insets-context.ts`).
 */
export interface SideInsets {
  left: number;
  right: number;
}

export const NO_SIDE_INSETS: SideInsets = Object.freeze({ left: 0, right: 0 });

function insetSize(value: number | undefined) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/** The side insets as the rule reads them: a size above 0, or none. */
export function sideInsetsFor(insets: { left?: number; right?: number } | null | undefined): SideInsets {
  const left = insetSize(insets?.left);
  const right = insetSize(insets?.right);
  return left === 0 && right === 0 ? NO_SIDE_INSETS : { left, right };
}

/** A page's padding at its two sides, as style (`screenSidePadding`). */
export type ScreenSidePadding = { paddingHorizontal: number } | { paddingLeft: number; paddingRight: number };

/**
 * A page's padding at its sides: `base` on each, and at a side with a safe-area
 * inset the inset as well. Without one, the one padding key every page has
 * always had, so a phone held upright draws as it did.
 */
export function screenSidePadding(base: number, sides: SideInsets): ScreenSidePadding {
  return sides.left === 0 && sides.right === 0
    ? { paddingHorizontal: base }
    : { paddingLeft: base + sides.left, paddingRight: base + sides.right };
}

/** The room a tab screen is laid out in: the window less what the navigation takes at its side. */
export interface ContentFrame {
  width: number;
  height: number;
  /**
   * The window's class (`lib/window-class.ts`): what kind of layout the frame
   * gets, a phone's or a wide window's, while its width decides the sizes. A
   * 600pt window leaves 520pt beside the rail, and that frame is laid out as
   * a medium window's, not a phone's (#1018's review, finding 4).
   */
  windowClass: WindowClass;
}

export interface AppShellLayout {
  /** The window the shell is drawn in. */
  window: WindowSize;
  /** How the navigation is drawn. */
  navigation: TabNavigation;
  /**
   * The width the navigation takes from the left of the window, the safe-area
   * inset it runs under included: where the frame starts. 0 for the dock, which
   * floats over the content.
   */
  navigationWidth: number;
  /**
   * The window's left safe-area inset (a camera cutout held to the left,
   * Android's navigation bar at the side, the iPhone Duo's side bars): the
   * navigation's surface runs under it, and its controls stand right of it.
   */
  navigationInset: number;
  /**
   * Where the frame starts, from the window's left: where the rail or the
   * sidebar ends, the left inset under it included; beside the dock, the left
   * inset itself.
   */
  frameLeft: number;
  /**
   * What the frame leaves at the window's right: the right inset. What stands
   * at the right edge of a tab screen (Home's context rail, its comments
   * panel, a column's trailing controls) starts inside it.
   */
  frameRight: number;
  /** Whether the window holds the sidebar, open or folded to the rail: where the fold button is drawn. */
  holdsSidebar: boolean;
  /** What the tab screens are laid out in. */
  frame: ContentFrame;
}

export interface AppShellOptions {
  /** The window's left safe-area inset, from the safe-area provider at the root. */
  leftInset?: number;
  /** The window's right safe-area inset, from the same provider. */
  rightInset?: number;
  /** Whether the person folded the sidebar to the rail (`lib/sidebar-preference.ts`). */
  sidebarFolded?: boolean;
}

/**
 * The dock's shell: the navigation floats over the bottom of the content, so
 * the frame is the whole window less its side insets (`SideInsets`): all of it
 * on a phone held upright. A phone's at every height, and what a screen outside
 * the tabs, or under `CoversNavigation`, is given (`useAppShell`), where
 * nothing is at its side and the screen keeps clear of the insets itself.
 */
export function dockShellFor(window: WindowSize, sides: SideInsets = NO_SIDE_INSETS): AppShellLayout {
  const { left, right } = sideInsetsFor(sides);
  return {
    window: { width: window.width, height: window.height },
    navigation: 'dock',
    navigationWidth: 0,
    navigationInset: 0,
    frameLeft: left,
    frameRight: right,
    holdsSidebar: false,
    frame: { width: window.width - left - right, height: window.height, windowClass: windowClassFor(window.width) },
  };
}

/**
 * The shell the tabs are drawn in, in a window this size: the dock under 600pt,
 * the rail from 600, and from 768 (480 tall or more) the sidebar, or the rail
 * where the person folded it. The class of the window, never the device,
 * decides, so half of a tablet in split screen gets the dock as a phone does.
 */
export function appShellFor(window: WindowSize, options: AppShellOptions = {}): AppShellLayout {
  const sides = sideInsetsFor({ left: options.leftInset, right: options.rightInset });
  // The window decides the navigation and the class of layout, as on the web;
  // the insets only take room from the frame.
  if (window.width < RAIL_MIN_WINDOW_WIDTH) return dockShellFor(window, sides);
  const holdsSidebar = window.width >= SIDEBAR_MIN_WINDOW_WIDTH && window.height >= SIDEBAR_MIN_WINDOW_HEIGHT;
  const navigation: TabNavigation = holdsSidebar && !options.sidebarFolded ? 'sidebar' : 'rail';
  const navigationInset = sides.left;
  const navigationWidth = (navigation === 'sidebar' ? SIDEBAR_WIDTH : RAIL_WIDTH) + navigationInset;
  return {
    window: { width: window.width, height: window.height },
    navigation,
    navigationWidth,
    navigationInset,
    frameLeft: navigationWidth,
    frameRight: sides.right,
    holdsSidebar,
    frame: {
      width: window.width - navigationWidth - sides.right,
      height: window.height,
      windowClass: windowClassFor(window.width),
    },
  };
}

/**
 * The tab routes that cover the navigation (the plan's decision D3): Create.
 * One list, read by the three places a covering route needs: the tabs layout
 * keeps its scene the whole window (`tabSceneMarginLeft`) and hides the
 * navigation over it (`MagicTabBar`'s `hidden`), and the frame guard
 * (`__tests__/tab-screens-read-content-frame.test.ts`) holds exactly these
 * routes to drawing `CoversNavigation`, under which they lay out for the
 * window. A route added here and not there, or there and not here, fails it.
 */
export const TAB_ROUTES_COVERING_NAVIGATION: readonly string[] = ['creator'];

/** Whether this tab route covers the navigation (`TAB_ROUTES_COVERING_NAVIGATION`). */
export function tabRouteCoversNavigation(route: string | undefined): boolean {
  return route !== undefined && TAB_ROUTES_COVERING_NAVIGATION.includes(route);
}

/**
 * Where a tab route's scene starts from the window's left: where the rail or
 * the sidebar ends, the inset it runs under included, or beside the dock the
 * left inset. A covering route keeps the window, and keeps clear of the
 * insets itself.
 */
export function tabSceneMarginLeft(shell: AppShellLayout, route: string | undefined): number {
  return tabRouteCoversNavigation(route) ? 0 : shell.frameLeft;
}

/** What a tab route's scene leaves at the window's right: the right inset (`frameRight`). */
export function tabSceneMarginRight(shell: AppShellLayout, route: string | undefined): number {
  return tabRouteCoversNavigation(route) ? 0 : shell.frameRight;
}

/** The room kept free under a tab screen's content for what the navigation draws over it. */
export interface TabContentBottomRoom {
  /**
   * Clears the dock and its raised Create disc: what a page of controls pads
   * its end by, so the last one is never under the disc.
   */
  contentBottomPadding: number;
  /** Clears the dock's bar alone: what a feed pads by, letting its media run under the disc. */
  contentBottomOverlapPadding: number;
}

/**
 * How much room a tab screen keeps free at its bottom: beside the dock exactly
 * what `getMagicTabBarMetrics` has always reserved (the dock spans the window,
 * so its size is read from the window's width, not the frame's). Beside a rail
 * or a sidebar nothing floats over the content, so only the system's own
 * bottom inset (the home indicator, Android's navigation bar) is kept.
 * `bottomInset` is the resolved inset (`resolvedBottomInset` in
 * `lib/safe-area.ts`), as the dock is given it.
 */
export function tabContentBottomRoom(shell: AppShellLayout, bottomInset: number): TabContentBottomRoom {
  if (shell.navigation === 'dock') {
    const dock = getMagicTabBarMetrics(shell.window.width, bottomInset);
    return {
      contentBottomPadding: dock.contentBottomPadding,
      contentBottomOverlapPadding: dock.contentBottomOverlapPadding,
    };
  }
  return { contentBottomPadding: bottomInset, contentBottomOverlapPadding: bottomInset };
}

/**
 * The routes of the root navigator that keep the whole window where the tabs
 * have the rail or the sidebar (W7; the owner's W1b decision, 2026-12-03: the
 * sidebar stays beside pushed screens; "Covering stays for the reel, Create,
 * the composer, onboarding and sign-in"). The tabs draw their own shell, and
 * the full-screen surfaces cover the navigation as they cover the dock: the
 * reel, a project's shots, Create's creator screens, the post composers,
 * onboarding, the sign-in wall and update-required. The composer holds a draft behind a leave guard,
 * so no rail of tab presses stands beside it. Every other screen pushed over
 * the tabs opens beside the navigation, in the room the tab screens have
 * (`rootRouteStandsBeside`).
 */
export const ROOT_ROUTES_KEEPING_THE_WINDOW: readonly string[] = [
  '(tabs)',
  'viewer',
  'create/[tool]',
  'post/new',
  'post/together',
  'post/project',
  'post/shots/[id]',
  'onboarding',
  'auth',
  'join',
  'update-required',
];

/** The pushed routes iOS presents as a sheet of its own, which no rail stands beside. */
export const ROOT_ROUTES_PRESENTED_AS_SHEETS: readonly string[] = ['edit-profile'];

/**
 * Whether a root route opens beside the rail or the sidebar, laid out in the
 * room the tab screens have (`frameLeft`, `frameRight`, `frame`). Never beside
 * the dock: a phone keeps every screen as it always has. `presentsSheets` is
 * true where the platform presents a modal route as a sheet (iOS).
 */
export function rootRouteStandsBeside(shell: AppShellLayout, route: string | undefined, presentsSheets = false): boolean {
  if (shell.navigation === 'dock' || route === undefined) return false;
  if (presentsSheets && ROOT_ROUTES_PRESENTED_AS_SHEETS.includes(route)) return false;
  return !ROOT_ROUTES_KEEPING_THE_WINDOW.includes(route);
}

/**
 * The pushed routes with a horizontal drag of their own, which iOS 26's back
 * pan from anywhere on the screen would take: a written post's pages
 * (`post/[id]`, its pager) and Help & Support, whose messages are pulled right
 * to reply. They go back by the edge swipe alone (`rootRouteBackSwipe`).
 */
export const ROOT_ROUTES_WITH_OWN_HORIZONTAL_DRAGS: readonly string[] = ['post/[id]', 'support'];

/**
 * How far into the room, from its left edge, a back swipe beside the rail or
 * the sidebar may begin (points): narrow, as the edge swipe is, so a drag of
 * the screen's own keeps the rest of the room.
 */
export const ROOM_EDGE_SWIPE_WIDTH = 24;

/** A root route's back swipe on iOS, as native-stack options (`rootRouteBackSwipe`). */
export interface RootRouteBackSwipe {
  fullScreenGestureEnabled?: boolean;
  gestureResponseDistance?: { start: number; end: number };
}

/**
 * How a root route goes back by a swipe on iOS (`iosMajor` is the iOS version,
 * null elsewhere). iOS's edge swipe begins at the window's left edge, which
 * beside the rail or the sidebar lies under the rail, and the rail takes the
 * touch: there the swipe begins in a strip at the room's left edge instead,
 * the full-screen pan held to that strip. Before iOS 26 the edge swipe is the
 * only one, so every screen beside the rail gets the strip; from iOS 26 a pan
 * anywhere in the room goes back too, and only a screen that keeps it off for
 * drags of its own (`ROOT_ROUTES_WITH_OWN_HORIZONTAL_DRAGS`) needs it. Away from
 * the rail such a screen keeps the edge swipe alone, and every other screen
 * what iOS gives it. The navigator applies this (`ShellStack`), so a route's
 * own options must not set either option: they would outrank it.
 */
export function rootRouteBackSwipe(
  shell: AppShellLayout | null,
  route: string,
  iosMajor: number | null,
): RootRouteBackSwipe {
  const ownDrags = ROOT_ROUTES_WITH_OWN_HORIZONTAL_DRAGS.includes(route);
  if (shell === null || iosMajor === null || !rootRouteStandsBeside(shell, route, true)) {
    return ownDrags ? { fullScreenGestureEnabled: false } : {};
  }
  if (!ownDrags && iosMajor >= 26) return {};
  return {
    fullScreenGestureEnabled: true,
    gestureResponseDistance: { start: shell.frameLeft, end: shell.frameLeft + ROOM_EDGE_SWIPE_WIDTH },
  };
}

/** What the rail drawn over the root navigator does (`rootRailState`). */
export type RootRailState = 'beside' | 'under-sheet' | 'under-reel' | 'hidden';

/**
 * What the rail or the sidebar drawn over the root navigator does, from the
 * navigator's routes (bottom to top) and the focused one: 'beside' a pushed
 * screen that stands beside it; 'under-sheet' while a sheet iOS presents over
 * such a screen is in front, where it stays in view with the screen, beneath
 * the sheet, and takes no touches; 'under-reel' while a reel opened from such a
 * screen is in front, where it takes no touches and is hidden with the screen
 * under the reel, as the tabs' own rail is under a reel opened from a tab;
 * otherwise 'hidden', over the tabs (which draw their own) and under every
 * surface that keeps the window.
 */
export function rootRailState(
  shell: AppShellLayout,
  routes: readonly string[],
  index: number,
  presentsSheets = false,
): RootRailState {
  const focused = routes[index];
  // A sheet leaves the screen it was opened from in view beneath it: the rail
  // stays as that screen has it, with no touches (review of #1035, finding 6).
  if (presentsSheets && index > 0 && focused !== undefined && ROOT_ROUTES_PRESENTED_AS_SHEETS.includes(focused)) {
    const beneath = rootRailState(shell, routes, index - 1, presentsSheets);
    return beneath === 'beside' ? 'under-sheet' : beneath;
  }
  if (rootRouteStandsBeside(shell, focused, presentsSheets)) return 'beside';
  if (focused === 'viewer' && index > 0 && rootRouteStandsBeside(shell, routes[index - 1], presentsSheets)) {
    return 'under-reel';
  }
  return 'hidden';
}

/** Where a press on a tab of the rail drawn over a pushed screen leads: back to the tabs, at that tab. */
export function tabRouteHref(route: string): string {
  return route === 'index' ? '/(tabs)' : `/(tabs)/${route}`;
}
