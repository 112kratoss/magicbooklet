import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import React from 'react';
import renderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type MockProps = { children?: React.ReactNode; style?: unknown } & Record<string, unknown>;

function resolvePressableStyle(style: unknown) {
  return typeof style === 'function'
    ? (style as (state: { pressed: boolean }) => unknown)({ pressed: false })
    : style;
}

const routerState = vi.hoisted(() => ({
  push: vi.fn(),
}));

/**
 * The navigation container as the create menu's hand-off reads it
 * (`lib/menu-handoff.ts`): the focused route, and the `state` event the real
 * container emits once a navigation has been committed. `land` is that event.
 */
const container = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const fake = {
    routeKey: 'home-key',
    listeners,
    ref: {
      isReady: () => true,
      getCurrentRoute: () => ({ key: fake.routeKey, name: fake.routeKey.replace(/-key$/, '') }),
      addListener: (_type: string, callback: () => void) => {
        listeners.add(callback);
        return () => {
          listeners.delete(callback);
        };
      },
    },
    land(routeKey: string) {
      fake.routeKey = routeKey;
      for (const listener of [...listeners]) listener();
    },
  };
  return fake;
});

const glassState = vi.hoisted(() => ({
  available: false,
  reduceTransparency: false,
  platform: 'ios',
  listeners: [] as string[],
}));

vi.mock('expo-router', () => ({
  router: routerState,
  useNavigationContainerRef: () => container.ref,
}));

vi.mock('react-native', () => ({
  Platform: { get OS() { return glassState.platform; } },
  Pressable: ({ children, style, ...props }: MockProps) =>
    React.createElement('pressable', {
      ...props,
      style: resolvePressableStyle(style),
    }, children),
  // The side rail's column (`components/magic-side-rail.tsx`).
  ScrollView: ({ children, ...props }: MockProps) =>
    React.createElement('scroll-view', props, children),
  StyleSheet: { hairlineWidth: 0.5 },
  Text: ({ children, ...props }: MockProps) =>
    React.createElement('text', props, children),
  View: ({ children, ...props }: MockProps) =>
    React.createElement('view', props, children),
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }),
  AccessibilityInfo: {
    isReduceTransparencyEnabled: () => Promise.resolve(glassState.reduceTransparency),
    addEventListener: (...args: unknown[]) => {
      glassState.listeners.push(String(args[0]));
      return { remove: () => {} };
    },
  },
}));

vi.mock('expo-glass-effect', () => ({
  GlassView: ({ children, ...props }: MockProps) =>
    React.createElement('glass-view', props, children),
  isLiquidGlassAvailable: () => glassState.available,
}));

vi.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children, ...props }: MockProps) =>
    React.createElement('linear-gradient', props, children),
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 24, left: 0, right: 0 }),
}));

vi.mock('lucide-react-native', () => ({
  ChevronRight: (props: Record<string, unknown>) => React.createElement('glyph-icon', props),
  Clapperboard: (props: Record<string, unknown>) => React.createElement('clapperboard-icon', props),
  ArrowLeft: (props: Record<string, unknown>) => React.createElement('glyph-icon', props),
  ChevronLeft: (props: Record<string, unknown>) => React.createElement('glyph-icon', props),
  Share: (props: Record<string, unknown>) => React.createElement('glyph-icon', props),
  Share2: (props: Record<string, unknown>) => React.createElement('glyph-icon', props),
  Compass: (props: Record<string, unknown>) => React.createElement('compass-icon', props),
  Bell: (props: Record<string, unknown>) => React.createElement('bell-icon', props),
  Users: (props: Record<string, unknown>) => React.createElement('users-icon', props),
  FilePlus2: (props: Record<string, unknown>) => React.createElement('file-plus-icon', props),
  Home: (props: Record<string, unknown>) => React.createElement('home-icon', props),
  Menu: (props: Record<string, unknown>) => React.createElement('menu-icon', props),
  PanelLeft: (props: Record<string, unknown>) => React.createElement('panel-left-icon', props),
  Plus: (props: Record<string, unknown>) => React.createElement('plus-icon', props),
  Sparkles: (props: Record<string, unknown>) => React.createElement('sparkles-icon', props),
  User: (props: Record<string, unknown>) => React.createElement('user-icon', props),
  X: (props: Record<string, unknown>) => React.createElement('x-icon', props),
}));

// The real menu, counting its mounts: a fold between the dock and the side rail
// keeps it (and the Modal host it draws in) where it is.
const menuMounts = vi.hoisted(() => ({ count: 0 }));
vi.mock('@/components/magic-create-menu', async () => {
  const actual = await vi.importActual<typeof import('../components/magic-create-menu')>('../components/magic-create-menu');
  function CountedCreateMenu(props: React.ComponentProps<typeof actual.MagicCreateMenu>) {
    React.useEffect(() => {
      menuMounts.count += 1;
    }, []);
    return React.createElement(actual.MagicCreateMenu, props);
  }
  return { ...actual, MagicCreateMenu: CountedCreateMenu };
});

vi.mock('@/lib/create-menu-view-model', async () =>
  vi.importActual('../lib/create-menu-view-model')
);

vi.mock('@/lib/safe-area', () => ({
  resolvedBottomInset: (value: number) => value,
  // The side rail's (`magic-side-rail.test.tsx` draws it with the real ones).
  resolvedTopInset: (value: number) => value,
  reportedBottomInset: (value: number) => value,
}));

vi.mock('@/lib/tab-bar-layout', async () =>
  vi.importActual('../lib/tab-bar-layout')
);

// The real theme: it is plain data with no native imports, and the bar now
// reads its materials per scheme (`theme.tabBar`), so a hand-cut subset of the
// palette would have to track every token the bar touches. With no provider
// mounted, `useAppTheme()` answers with the dark theme.

// The badge's own rules (red oval, white text, 99+ cap, one badged tab) are
// swept in hig-navigation-chrome.test.ts. Here the count is just an input, so
// the hook is stubbed rather than dragging an auth provider and a query client
// into a test about tab presses. `badgeValue` lets a case opt into a badge.
let badgeValue: string | null = null;
// A member with credits unless a case makes it a guest with nothing to spend.
const account = vi.hoisted(() => ({ user: { id: 'member' } as { id: string } | null, credits: 10 as number | null }));
vi.mock('@/lib/auth', () => ({ useAuth: () => account }));

vi.mock('@/lib/use-notification-badge', () => ({
  useTabBarBadge: () => badgeValue,
  useUnreadNotificationCount: () => 0,
}));

// Same seam, same reason: the real hook reaches `useAuth` and boots the native
// chain behind it, and this file is about what the bar renders.
let runningGenerations = 0;
vi.mock('@/lib/use-active-generations', () => ({
  useTabBarGenerationCount: () => runningGenerations,
  useActiveGenerationCount: () => runningGenerations,
}));

import { MagicCreateMenu } from '../components/magic-create-menu';
import { MagicTabBar } from '../components/magic-tab-bar';
import { CREATE_MENU_ACTIONS } from '../lib/create-menu-view-model';
import { AppShellContext } from '../lib/app-shell-context';
import { appShellFor, RAIL_WIDTH, SIDEBAR_WIDTH, type WindowSize } from '../lib/app-shell-layout';
import { appTheme, themes } from '../lib/theme';
import { routerCore } from './fixtures/router-core';

const routes = [
  { key: 'home-key', name: 'index' },
  { key: 'showcase-key', name: 'showcase' },
  { key: 'creator-key', name: 'creator' },
  { key: 'studio-key', name: 'studio' },
  { key: 'profile-key', name: 'profile' },
];

/**
 * What Expo Router 58's tabs hand the bar for each tab: its descriptor, whose navigation object the
 * bar sends a press's navigate through. Here each one records the tab it opened, and holds the
 * navigate to the tab's name alone, with no params (what that does on the router's own core is
 * the last describe).
 */
function tabDescriptors(openTab: (key: string) => void) {
  return Object.fromEntries(routes.map((route) => [route.key, {
    navigation: {
      navigate: (...args: unknown[]) => {
        expect(args).toEqual([route.name]);
        openTab(route.key);
      },
    },
  }])) as never;
}

function renderTabBar(activeIndex = 0, { hidden = false }: { hidden?: boolean } = {}) {
  container.routeKey = routes[activeIndex].key;
  // Expo Router 58's tabs hand the bar an emitter and their descriptors, not a
  // navigation object (`tabDescriptors`). The real container's store takes the move at
  // once; its `state` event comes after the commit, which a jump's hand-off does not wait for.
  const navigation = {
    emit: vi.fn(() => ({ defaultPrevented: false })),
    openTab: vi.fn((key: string) => {
      container.routeKey = key;
    }),
  };
  const state = {
    index: activeIndex,
    key: 'tabs-key',
    routeNames: routes.map((route) => route.name),
    routes,
    stale: false,
    type: 'tab',
    history: [],
  };

  let tree: ReturnType<typeof renderer.create> | undefined;
  renderer.act(() => {
    tree = renderer.create(
      <MagicTabBar
        state={state as never}
        emitter={{ emit: navigation.emit } as never}
        descriptors={tabDescriptors(navigation.openTab)}
        hidden={hidden}
      />
    );
  });

  return { tree: tree!, navigation };
}

async function renderTabBarAsync(activeIndex = 0, options: { hidden?: boolean } = {}) {
  let result: ReturnType<typeof renderTabBar> | undefined;
  await renderer.act(async () => {
    result = renderTabBar(activeIndex, options);
  });
  return result!;
}

/**
 * Alpha of the frost lift inside a translucent surface. Identified by its
 * geometry — a full-bleed absolute fill — rather than by its colour or its
 * position among the children, so it stays findable when the palette moves.
 * The badge oval is absolute too but insets itself, which is what the
 * four-sided check rules out.
 */
function frostLiftAlpha(surface: renderer.ReactTestInstance) {
  const lift = surface.findByProps({ testID: 'tab-bar-frost-lift' });

  const color = (lift.props.style as Record<string, unknown>).backgroundColor as string;
  return Number(/rgba\([^)]*,\s*([\d.]+)\)/.exec(color)?.[1]);
}

function adaptiveFallbacks(tree: ReturnType<typeof renderer.create>) {
  // Host elements only: the react-native mock renders each primitive through a
  // function component, so matching on the testID alone counts every surface twice.
  return tree.root.findAll(
    (node) => String(node.type) === 'view' && node.props.testID === 'tab-bar-adaptive-surface'
  );
}

/**
 * The dock's colour lives on two stacked opaque layers rather than on one fill:
 * the outgoing colour paints the surface and the incoming one fades in over it.
 * Reading both is how a test can tell "the bar is this colour" apart from "the
 * bar is mid-transition", which a single `backgroundColor` could not express.
 */
function adaptiveLayers(tree: ReturnType<typeof renderer.create>) {
  const [surface] = adaptiveFallbacks(tree);
  const incoming = surface.findByProps({ testID: 'tab-bar-adaptive-fill' });
  return {
    outgoing: (surface.props.style as Record<string, unknown>).backgroundColor as string,
    incoming: (incoming.props.style as Record<string, unknown>).backgroundColor as string,
  };
}

describe('MagicTabBar', () => {
  beforeEach(() => {
    routerState.push.mockClear();
    container.listeners.clear();
    glassState.available = false;
    glassState.reduceTransparency = false;
    glassState.platform = 'ios';
    glassState.listeners = [];
    badgeValue = null;
    runningGenerations = 0;
  });

  it('keeps Android navigation opaque and routes every destination through tabPress', async () => {
    glassState.platform = 'android';
    badgeValue = '3';
    const { tree, navigation } = await renderTabBarAsync(1);
    expect(tree.root.findByProps({ testID: 'android-navigation-dock' })).toBeTruthy();
    expect(adaptiveFallbacks(tree)).toHaveLength(0);
    // The iOS surfaces are the only consumers of Reduce Transparency, so the
    // dock does not subscribe to a preference it cannot spend. Reduce Motion is
    // a different matter: the capsule and the press swell both answer to it.
    expect(glassState.listeners).not.toContain('reduceTransparencyChanged');
    expect(glassState.listeners).toContain('reduceMotionChanged');
    for (const [label, route, key] of [
      ['Home', 'index', 'home-key'],
      ['Explore', 'showcase', 'showcase-key'],
      ['Alerts, 3 unread', 'studio', 'studio-key'],
      ['Profile', 'profile', 'profile-key'],
    ]) {
      const tab = tree.root.findByProps({ accessibilityLabel: label });
      expect(tab.props.accessibilityState.selected).toBe(route === 'showcase');
      renderer.act(() => tab.props.onPress());
      expect(navigation.emit).toHaveBeenLastCalledWith({ type: 'tabPress', target: key, canPreventDefault: true });
      // The tab already in front only hears the press (scroll to top); the others are moved to.
      if (route === 'showcase') expect(navigation.openTab).not.toHaveBeenCalledWith(key);
      else expect(navigation.openTab).toHaveBeenLastCalledWith(key);
    }
    renderer.act(() => tree.root.findByProps({ accessibilityLabel: 'Open create menu' }).props.onPress());
    expect(navigation.openTab).not.toHaveBeenCalledWith('creator-key');
    expect(tree.root.findByProps({ accessibilityLabel: 'Post' })).toBeTruthy();
    renderer.act(() => tree.root.findByProps({ accessibilityLabel: 'Generate' }).props.onPress());
    expect(navigation.emit).toHaveBeenLastCalledWith({ type: 'tabPress', target: 'creator-key', canPreventDefault: true });
    expect(navigation.openTab).toHaveBeenCalledWith('creator-key');
  });

  it('rings the create control only while runs are in flight, and says so', async () => {
    glassState.platform = 'android';
    const idle = await renderTabBarAsync(0);
    expect(idle.tree.root.findAllByProps({ testID: 'generation-ring' })).toHaveLength(0);
    expect(idle.tree.root.findByProps({ accessibilityLabel: 'Open create menu' })).toBeTruthy();

    runningGenerations = 2;
    const busy = await renderTabBarAsync(0);
    expect(busy.tree.root.findAllByProps({ testID: 'generation-ring' }).length).toBeGreaterThan(0);
    // A spinning arc with nothing said about it is a decoration; the label is
    // where the state actually reaches a screen reader.
    const control = busy.tree.root.findByProps({
      accessibilityLabel: 'Open create menu, 2 creations in progress',
    });
    expect(control.props.accessibilityState.busy).toBe(true);
  });

  it('counts one run in the singular', async () => {
    glassState.platform = 'android';
    runningGenerations = 1;
    const { tree } = await renderTabBarAsync(0);
    expect(tree.root.findByProps({
      accessibilityLabel: 'Open create menu, 1 creation in progress',
    })).toBeTruthy();
  });

  it.each([
    ['Liquid Glass', true],
    ['the adaptive bar', false],
  ])('rings the iOS create disc the same way over %s, beside the disc rather than inside the material', async (_surface, glass) => {
    // The ring and its label arrived with the Android dock, and the iOS disc
    // went on running the count's poll with nothing to show for it.
    glassState.platform = 'ios';
    glassState.available = glass;
    const idle = await renderTabBarAsync(0);
    expect(idle.tree.root.findAllByProps({ testID: 'generation-ring' })).toHaveLength(0);
    const idleDisc = idle.tree.root.findByProps({ accessibilityLabel: 'Open create menu' });
    expect(idleDisc.props.accessibilityState).toEqual({ expanded: false, busy: false });

    runningGenerations = 2;
    const busy = await renderTabBarAsync(0);
    expect(busy.tree.root.findAllByProps({ testID: 'android-navigation-dock' })).toHaveLength(0);
    const disc = busy.tree.root.findByProps({ accessibilityLabel: 'Open create menu, 2 creations in progress' });
    expect(disc.props.accessibilityState.busy).toBe(true);
    const rings = busy.tree.root.findAll((node) => String(node.type) === 'view' && node.props.testID === 'generation-ring');
    expect(rings).toHaveLength(1);
    // Held with the disc alone: the nearest control around the ring is Create,
    // not the row of tabs inside the bar's surface.
    const pressablesIn = (node: renderer.ReactTestInstance) => node.findAll((child) => String(child.type) === 'pressable');
    let holder = rings[0].parent;
    while (holder && pressablesIn(holder).length === 0) holder = holder.parent;
    expect(pressablesIn(holder!).map((node) => node.props.accessibilityLabel)).toEqual(['Open create menu, 2 creations in progress']);
    const surface = glass
      ? busy.tree.root.find((node) => String(node.type) === 'glass-view')
      : adaptiveFallbacks(busy.tree)[0];
    expect(surface.findAllByProps({ testID: 'generation-ring' })).toHaveLength(0);
  });

  it('keeps the Android dock inert when hidden and respects prevented tab presses', async () => {
    glassState.platform = 'android';
    const { tree, navigation } = await renderTabBarAsync(0, { hidden: true });
    const root = tree.root.findAll((node) => String(node.type) === 'view')[0];
    expect(root.props.pointerEvents).toBe('none');
    expect(root.props.importantForAccessibility).toBe('no-hide-descendants');
    navigation.emit.mockReturnValue({ defaultPrevented: true });
    renderer.act(() => tree.root.findByProps({ accessibilityLabel: 'Profile' }).props.onPress());
    expect(navigation.openTab).not.toHaveBeenCalled();
    renderer.act(() => tree.root.findByProps({ accessibilityLabel: 'Open create menu' }).props.onPress());
    renderer.act(() => tree.root.findByProps({ accessibilityLabel: 'Generate' }).props.onPress());
    expect(navigation.openTab).not.toHaveBeenCalled();
  });

  it('hides by going invisible and inert without changing the surface tree', async () => {
    const { tree } = await renderTabBarAsync(0, { hidden: true });

    expect(adaptiveFallbacks(tree)).toHaveLength(1);

    const root = tree.root.findAll((node) => String(node.type) === 'view')[0];
    expect((root.props.style as Record<string, unknown>).opacity).toBe(0);
    expect(root.props.pointerEvents).toBe('none');
    expect(root.props.accessibilityElementsHidden).toBe(true);
    expect(root.props.importantForAccessibility).toBe('no-hide-descendants');
  });

  it('stays visible and interactive when not hidden', async () => {
    const { tree } = await renderTabBarAsync();

    const root = tree.root.findAll((node) => String(node.type) === 'view')[0];
    expect((root.props.style as Record<string, unknown>).opacity).toBe(1);
    // The dock and the disc take their touches; the bar's empty strips pass
    // theirs on to the screen beneath, as they did while the view was flattened.
    expect(root.props.pointerEvents).toBe('box-none');
    expect(root.props.accessibilityElementsHidden).toBe(false);
    expect(root.props.importantForAccessibility).toBe('auto');
  });

  it('swaps the adaptive fallback for Liquid Glass when the OS supports it', async () => {
    glassState.available = true;

    const { tree } = await renderTabBarAsync();

    expect(tree.root.findAll((node) => String(node.type) === 'glass-view')).toHaveLength(1);
    expect(adaptiveFallbacks(tree)).toHaveLength(0);
  });

  it('leaves the glass surface unpainted so the material is actually visible', async () => {
    glassState.available = true;

    const { tree } = await renderTabBarAsync();

    const glass = tree.root.find((node) => String(node.type) === 'glass-view');
    const style = glass.props.style as Record<string, unknown>;

    // The opaque panel fill is what defeated the old BlurView; if it ever comes
    // back on this branch the material renders as a flat slab. Tint is the other
    // route to the same mistake, so bound its alpha rather than pinning the
    // exact value — the design can move, the material still has to show through.
    expect(style.backgroundColor).toBeUndefined();
    expect(glass.props.colorScheme).toBe('dark');

    const tintAlpha = Number(/rgba\([^)]*,\s*([\d.]+)\)/.exec(glass.props.tintColor as string)?.[1]);
    expect(tintAlpha).toBeLessThan(0.5);

    // Darkening is not the only way to flatten the material. The frost lift
    // brightens it, and a bright enough lift milks it into the same slab from
    // the other direction — so it gets bounded here too, and against the tint
    // rather than a bare number: the pair only reads as glass while the cap
    // still leads the lift.
    const liftAlpha = frostLiftAlpha(glass);
    expect(liftAlpha).toBeGreaterThan(0);
    expect(liftAlpha).toBeLessThan(tintAlpha);
  });

  // Review of #679, finding 6. Hidden is opacity 0 on the bar's root, which is
  // never flattened now, so on the creator tab the dock's glass sits under that
  // alpha, and expo-glass-effect applies it again whenever the dock comes back
  // into the window, as it does after a push over the tabs and its pop. Glass
  // applied under an alpha of 0 never renders once the alpha is back (simulator,
  // 2026-11-03). Hidden, the dock has no glass to apply; shown, it gets a new one.
  it('takes the glass off the dock while the bar is hidden, and gives it a new one when it shows', async () => {
    glassState.available = true;
    const { tree, navigation } = await renderTabBarAsync(2, { hidden: true });
    const glass = () => tree.root.find((node) => String(node.type) === 'glass-view');

    expect(glass().props.glassEffectStyle).toBe('none');

    // Leaving the creator for Home shows the bar again.
    renderer.act(() => {
      tree.update(
        <MagicTabBar
          state={{ index: 0, key: 'tabs-key', routeNames: routes.map((route) => route.name), routes, stale: false, type: 'tab', history: [] } as never}
          emitter={{ emit: navigation.emit } as never}
          descriptors={tabDescriptors(navigation.openTab)}
        />
      );
    });

    // Not animated: the material comes with the bar, which appears at once.
    expect(glass().props.glassEffectStyle).toBe('regular');
  });

  it('uses a fully opaque adaptive panel when Liquid Glass is unavailable', async () => {
    const { tree } = await renderTabBarAsync();

    expect(tree.root.findAll((node) => String(node.type) === 'blur-view')).toHaveLength(0);
    const [fallback] = adaptiveFallbacks(tree);
    expect(fallback).toBeTruthy();

    // Both tint layers are opaque hex. An `rgba` fill on either one would let
    // the feed show through unblurred, which is the look the opaque dock exists
    // to avoid — and would put the label contrast beyond anything the cap can
    // guarantee, since it would then depend on the media rather than the fill.
    const { outgoing, incoming } = adaptiveLayers(tree);
    expect(outgoing).toMatch(/^#[\da-f]{6}$/i);
    expect(incoming).toMatch(/^#[\da-f]{6}$/i);
    expect(fallback.findAllByProps({ testID: 'tab-bar-frost-lift' })).toHaveLength(0);
  });

  it('paints both cross-fade layers the same colour when nothing is adapting', async () => {
    const { tree } = await renderTabBarAsync();
    const { outgoing, incoming } = adaptiveLayers(tree);

    expect(outgoing).toBe('#1f1f24');
    expect(incoming).toBe(outgoing);
  });

  /**
   * The shade is lighting, never tint. Its predecessor was a five-stop
   * horizontal ramp built from the media colour with a hard dark stop at 0.52,
   * which landed a shadow directly under the raised Create button and read as a
   * rendering artifact. Keeping it vertical and free of any opaque stop is what
   * stops the gradient having a say in what colour the bar is.
   */
  it('keeps the depth shade vertical, translucent and independent of the tint', async () => {
    const { tree } = await renderTabBarAsync();
    const shade = tree.root.findByProps({ testID: 'tab-bar-adaptive-shade' });

    expect(shade.props.start).toEqual({ x: 0.5, y: 0 });
    expect(shade.props.end).toEqual({ x: 0.5, y: 1 });
    expect((shade.props.colors as string[]).every((color) => color.startsWith('rgba('))).toBe(true);
  });

  it('keeps the fallback background uniform across the complete pill', async () => {
    const { tree } = await renderTabBarAsync();

    const [fallback] = adaptiveFallbacks(tree);
    const style = fallback.props.style as Record<string, unknown>;
    expect(style.borderWidth).toBe(1);
    expect(style.borderColor).toBe('rgba(255,248,237,0.12)');
    expect(fallback.findAll((node) => typeof node.props.onLayout === 'function')).toHaveLength(0);
    expect(tree.root.findAll((node) => String(node.type) === 'linear-gradient')).toHaveLength(1);
  });

  it('keeps the area around the floating adaptive surface transparent', async () => {
    const adaptiveMode = await renderTabBarAsync();
    const gradients = adaptiveMode.tree.root.findAll((node) => String(node.type) === 'linear-gradient');
    expect(gradients).toHaveLength(1);

    glassState.available = true;
    const glassMode = await renderTabBarAsync();
    expect(
      glassMode.tree.root.findAll((node) => String(node.type) === 'linear-gradient')
    ).toHaveLength(0);

    glassState.reduceTransparency = true;
    const solidMode = await renderTabBarAsync();
    expect(
      solidMode.tree.root.findAll((node) => String(node.type) === 'linear-gradient')
    ).toHaveLength(0);
  });

  it('uses only icon and label colour to mark the selected tab', async () => {
    const { tree } = await renderTabBarAsync();
    const home = tree.root.findByProps({ accessibilityLabel: 'Home' });

    expect(home.findByType('home-icon' as never).props.color).toBe(themes.dark.colors.primary);
    expect(
      home.findAll((node) => {
        const style = node.props.style as Record<string, unknown> | undefined;
        return style?.width === 18 && style?.height === 3 && style?.backgroundColor === themes.dark.colors.primary;
      })
    ).toHaveLength(0);
  });

  it('brightens the inactive labels on translucent surfaces only', async () => {
    glassState.reduceTransparency = true;
    const solid = await renderTabBarAsync();
    const solidIcon = solid.tree.root
      .findByProps({ accessibilityLabel: 'Explore' })
      .findByType('compass-icon' as never);

    glassState.reduceTransparency = false;
    glassState.available = true;
    const glass = await renderTabBarAsync();
    const glassIcon = glass.tree.root
      .findByProps({ accessibilityLabel: 'Explore' })
      .findByType('compass-icon' as never);

    // Muted grey is safe against a known opaque bar. Once the surface is
    // translucent the backdrop is whatever post scrolled past, so the label has
    // to carry itself.
    expect(solidIcon.props.color).toBe(themes.dark.colors.muted);
    expect(glassIcon.props.color).toBe('rgba(255,255,255,0.88)');
  });

  it('drops to a genuinely opaque bar when Reduce Transparency is on', async () => {
    glassState.available = true;
    glassState.reduceTransparency = true;

    const { tree } = await renderTabBarAsync();

    // Neither effect surface should render: this branch exists for users who
    // asked for less see-through, so it must not quietly stay translucent.
    expect(tree.root.findAll((node) => String(node.type) === 'glass-view')).toHaveLength(0);
    expect(adaptiveFallbacks(tree)).toHaveLength(0);

    const opaque = tree.root.findAll((node) => {
      const style = node.props.style as Record<string, unknown> | undefined;
      return node.type === 'view' && style?.backgroundColor === '#111215';
    });
    expect(opaque).toHaveLength(1);
  });

  it('keeps the bottom safe-area continuation transparent under the restored nav', () => {
    const { tree } = renderTabBar();

    expect(adaptiveFallbacks(tree)).toHaveLength(1);

    const opaqueBottomFillers = tree.root.findAll((node) => {
      const style = node.props.style as Record<string, unknown> | undefined;
      return (
        node.type === 'view' &&
        style?.position === 'absolute' &&
        style?.left === 0 &&
        style?.right === 0 &&
        style?.bottom === 0 &&
        style?.height === 24 &&
        style?.backgroundColor === '#03040d'
      );
    });

    expect(opaqueBottomFillers).toHaveLength(0);
  });

function findBadgeOvals(tree: ReturnType<typeof renderer.create>) {
  return tree.root.findAll((node) => {
    const style = node.props.style as Record<string, unknown> | undefined;
    return node.type === 'view' && style?.backgroundColor === '#ff3b30';
  });
}

  it('draws no badge on a tab with nothing unread', () => {
    const { tree } = renderTabBar();

    expect(tree.root.findByProps({ accessibilityLabel: 'Alerts' })).toBeTruthy();
    expect(findBadgeOvals(tree)).toHaveLength(0);
  });

  it('badges the Alerts tab and says the count out loud', () => {
    badgeValue = '3';
    const { tree } = renderTabBar();

    // HIG asks for a red oval containing the count; VoiceOver gets it through
    // the tab's own label, because the oval itself is hidden from the reader.
    expect(findBadgeOvals(tree)).toHaveLength(1);
    expect(tree.root.findByProps({ accessibilityLabel: 'Alerts, 3 unread' })).toBeTruthy();
    expect(tree.root.findAll((node) => node.props?.accessibilityLabel === 'Alerts')).toHaveLength(0);
  });

  it('only announces tabPress when the active tab is pressed again', () => {
    const { tree, navigation } = renderTabBar();

    renderer.act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Home' }).props.onPress();
    });

    expect(navigation.emit).toHaveBeenCalledWith({
      type: 'tabPress',
      target: 'home-key',
      canPreventDefault: true,
    });
    expect(navigation.openTab).not.toHaveBeenCalled();
  });

  it('uses the same tabPress contract without resetting an inactive tab', () => {
    const { tree, navigation } = renderTabBar();

    renderer.act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Explore' }).props.onPress();
    });

    expect(navigation.emit).toHaveBeenCalledWith({
      type: 'tabPress',
      target: 'showcase-key',
      canPreventDefault: true,
    });
    expect(navigation.openTab).toHaveBeenCalledWith('showcase-key');
  });

  it('opens and closes the action menu from the center button', () => {
    const { tree } = renderTabBar();

    renderer.act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Open create menu' }).props.onPress();
    });

    expect(tree.root.findByProps({ accessibilityLabel: 'Generate' })).toBeTruthy();
    expect(tree.root.findByProps({ accessibilityLabel: 'Post' })).toBeTruthy();

    renderer.act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Close create menu' }).props.onPress();
    });

    expect(() => tree.root.findByProps({ accessibilityLabel: 'Generate' })).toThrow();
  });

  it('keeps Generate routed to the existing creator tab', () => {
    const { tree, navigation } = renderTabBar();

    renderer.act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Open create menu' }).props.onPress();
    });
    renderer.act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Generate' }).props.onPress();
    });

    expect(navigation.openTab).toHaveBeenCalledWith('creator-key');
    expect(routerState.push).not.toHaveBeenCalled();
  });

  it('routes Post to the publish flow', () => {
    const { tree, navigation } = renderTabBar();

    renderer.act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Open create menu' }).props.onPress();
    });
    renderer.act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Post' }).props.onPress();
    });

    expect(routerState.push).toHaveBeenCalledWith('/post/new');
    expect(navigation.openTab).not.toHaveBeenCalled();
  });

  it('routes Anime Studio to its screen (owner, 2026-12-21)', () => {
    const { tree, navigation } = renderTabBar();

    renderer.act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Open create menu' }).props.onPress();
    });
    renderer.act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Anime Studio' }).props.onPress();
    });

    expect(routerState.push).toHaveBeenCalledWith('/templates/anime-studio');
    expect(navigation.openTab).not.toHaveBeenCalled();
  });
});

/**
 * The menu's tiles hand off to their screens at the tap (`lib/menu-handoff.ts`).
 * They used to wait for the menu's exit, or a 400 ms fallback, before
 * navigating: Generate reached the creator ~560 ms after the tap, with Profile
 * showing in between (Pixel 9a emulator, 2026-11-03).
 */
describe('MagicTabBar create menu hand-off', () => {
  beforeEach(() => {
    routerState.push.mockClear();
    container.listeners.clear();
    glassState.platform = 'ios';
    badgeValue = null;
    runningGenerations = 0;
  });

  const menuOpen = (tree: ReturnType<typeof renderer.create>) => (
    tree.root.findAllByProps({ accessibilityLabel: 'Close create menu' }).length > 0
  );
  const tile = (tree: ReturnType<typeof renderer.create>, label: string) => (
    tree.root.find((node) => String(node.type) === 'pressable' && node.props.accessibilityLabel === label)
  );
  const openMenu = (tree: ReturnType<typeof renderer.create>) => {
    renderer.act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Open create menu' }).props.onPress();
    });
  };

  it('keeps the menu under one native bar view while Generate hides the bar', () => {
    // Fabric flattens a view with nothing to draw and gives it a native view
    // again once it has opacity, pointer or accessibility props, moving its
    // children; a Modal host moved off the window dismisses its window. Shown,
    // the bar's root had none of those, so hiding it for the creator took the
    // menu's window down mid hand-off (Pixel 9a emulator, 2026-11-03: two
    // frames of bare Profile, then the sheet back for one frame). A test
    // renderer does not flatten: the pin is on the prop that stops it.
    const { tree, navigation } = renderTabBar(4);
    const barRoot = () => tree.root.findAll((node) => String(node.type) === 'view')[0];
    expect(barRoot().props.collapsable).toBe(false);
    openMenu(tree);

    renderer.act(() => tile(tree, 'Generate').props.onPress());
    // The layout hides the bar once the creator is focused.
    renderer.act(() => {
      tree.update(
        <MagicTabBar
          state={{ index: 2, key: 'tabs-key', routeNames: routes.map((route) => route.name), routes, stale: false, type: 'tab', history: [] } as never}
          emitter={{ emit: navigation.emit } as never}
          descriptors={tabDescriptors(navigation.openTab)}
          hidden
        />
      );
    });

    expect(barRoot().props.collapsable).toBe(false);
    expect((barRoot().props.style as Record<string, unknown>).opacity).toBe(0);
  });

  it('jumps to the creator at the tap and leaves in the same render', () => {
    const { tree, navigation } = renderTabBar(4);
    openMenu(tree);

    renderer.act(() => tile(tree, 'Generate').props.onPress());

    // Not after an exit or a timer: the jump and the menu's exit are one commit.
    expect(navigation.openTab).toHaveBeenCalledWith('creator-key');
    expect(menuOpen(tree)).toBe(false);
    expect(tree.root.findByProps({ accessibilityLabel: 'Open create menu' }).props.accessibilityState.expanded).toBe(false);
  });

  it('pushes the composer at the tap and stays, Post held, until the composer is built under it', () => {
    const { tree } = renderTabBar(4);
    openMenu(tree);

    renderer.act(() => tile(tree, 'Post').props.onPress());

    expect(routerState.push).toHaveBeenCalledWith('/post/new');
    // expo-router builds the pushed screen a render after the tap: until then
    // the menu covers the screen it was opened over, the tapped tile still lit.
    expect(menuOpen(tree)).toBe(true);
    expect(tile(tree, 'Post').props.style.opacity).toBe(appTheme.opacity.pressed);
    expect(tile(tree, 'Generate').props.style.opacity).toBe(1);

    renderer.act(() => container.land('post-new-key'));

    expect(menuOpen(tree)).toBe(false);
    // Post stays lit through the exit: the menu leaves as it was tapped.
    const menu = tree.root.findByType(MagicCreateMenu);
    expect(menu.props.visible).toBe(false);
    expect(menu.props.chosen).toBe('post');
  });

  it('leaves at once when a listener prevents the jump', () => {
    const { tree, navigation } = renderTabBar(4);
    navigation.emit.mockReturnValue({ defaultPrevented: true });
    openMenu(tree);

    renderer.act(() => tile(tree, 'Generate').props.onPress());

    expect(navigation.openTab).not.toHaveBeenCalled();
    // Nothing is coming to take over: no wait for the fallback.
    expect(menuOpen(tree)).toBe(false);
  });

  it('opens one screen for two quick taps', () => {
    const { tree, navigation } = renderTabBar(4);
    openMenu(tree);

    const post = tile(tree, 'Post');
    const generate = tile(tree, 'Generate');
    renderer.act(() => {
      // Both delivered before React renders the first: the second finds the
      // menu's one choice taken.
      post.props.onPress();
      post.props.onPress();
      generate.props.onPress();
    });

    expect(routerState.push).toHaveBeenCalledTimes(1);
    expect(navigation.openTab).not.toHaveBeenCalled();
  });

  it('listens to the navigator only while a hand-off waits', () => {
    const { tree } = renderTabBar(4);
    openMenu(tree);
    // Mounted for as long as the tabs are: every navigation in the app would
    // otherwise render the bar.
    expect(container.listeners.size).toBe(0);

    renderer.act(() => tile(tree, 'Post').props.onPress());
    expect(container.listeners.size).toBe(1);

    renderer.act(() => container.land('post-new-key'));
    expect(container.listeners.size).toBe(0);
  });

  it('leaves anyway when nothing takes over', () => {
    vi.useFakeTimers();
    try {
      const { tree } = renderTabBar(4);
      openMenu(tree);

      renderer.act(() => tile(tree, 'Post').props.onPress());
      expect(menuOpen(tree)).toBe(true);

      renderer.act(() => {
        vi.advanceTimersByTime(399);
      });
      expect(menuOpen(tree)).toBe(true);
      renderer.act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(menuOpen(tree)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('opens fresh after a hand-off, with nothing held from the last one', () => {
    const { tree } = renderTabBar(4);
    openMenu(tree);
    renderer.act(() => tile(tree, 'Post').props.onPress());
    renderer.act(() => container.land('post-new-key'));
    // Back from the composer: the tabs are in front again.
    renderer.act(() => container.land('profile-key'));
    expect(menuOpen(tree)).toBe(false);

    openMenu(tree);
    expect(menuOpen(tree)).toBe(true);
    expect(tile(tree, 'Post').props.style.opacity).toBe(1);

    renderer.act(() => tile(tree, 'Post').props.onPress());
    expect(routerState.push).toHaveBeenCalledTimes(2);
  });
});

/**
 * A window 600pt wide or more puts the side rail at the left in place of the
 * dock, and from 768pt by 480pt the labelled sidebar (`lib/app-shell-layout.ts`,
 * `components/magic-side-rail.tsx`). The bar renders it in the dock's own view,
 * so what the dock promises holds beside the tab screens too: Create hides it
 * without unmounting it, places go through the navigator's `tabPress`, and the
 * create menu is the same.
 */
describe('MagicTabBar beside the tab screens', () => {
  beforeEach(() => {
    routerState.push.mockClear();
    container.listeners.clear();
    glassState.platform = 'ios';
    badgeValue = null;
    runningGenerations = 0;
  });

  type ShellOptions = { activeIndex?: number; hidden?: boolean; sidebarFolded?: boolean };

  function renderInShell(window: WindowSize, { activeIndex = 0, hidden = false, sidebarFolded = false }: ShellOptions = {}) {
    container.routeKey = routes[activeIndex].key;
    // Expo Router 58's tabs hand the bar an emitter and their descriptors, as in `renderTabBar`.
    const navigation = {
      emit: vi.fn((_event: unknown) => ({ defaultPrevented: false })),
      openTab: vi.fn((key: string) => {
        container.routeKey = key;
      }),
    };
    const state = {
      index: activeIndex,
      key: 'tabs-key',
      routeNames: routes.map((route) => route.name),
      routes,
      stale: false,
      type: 'tab',
      history: [],
    };
    // The provider stays the tree's root across updates, as the tabs layout's
    // does, so an update is a fold or a turn and never a remount.
    const element = (size: WindowSize, options: { hidden: boolean; sidebarFolded: boolean }) => (
      <AppShellContext.Provider value={appShellFor(size, { sidebarFolded: options.sidebarFolded })}>
        <MagicTabBar
          state={state as never}
          emitter={{ emit: navigation.emit } as never}
          descriptors={tabDescriptors(navigation.openTab)}
          hidden={options.hidden}
        />
      </AppShellContext.Provider>
    );

    let tree: ReturnType<typeof renderer.create> | undefined;
    renderer.act(() => {
      tree = renderer.create(element(window, { hidden, sidebarFolded }), {
        // What a press and the menu measure, as the window reads them: the
        // rail's Create control, the menu's own layer, and its panel.
        createNodeMock: (node) => {
          const props = node.props as { accessibilityLabel?: string; testID?: string };
          if (String(node.type) === 'pressable' && String(props.accessibilityLabel).startsWith('Open create menu')) {
            return { measureInWindow: (done: (...box: number[]) => void) => done(12, 40, 56, 52) };
          }
          if (props.testID === 'create-menu-layer') {
            return { measureInWindow: (done: (...box: number[]) => void) => done(0, 0, window.width, window.height) };
          }
          if (props.testID === 'create-menu-popover') {
            return { measure: (done: (...box: number[]) => void) => done(0, 0, 360, 276) };
          }
          return null;
        },
      });
    });
    const update = (size: WindowSize, options: Omit<ShellOptions, 'activeIndex'> = {}) => {
      renderer.act(() => {
        tree!.update(element(size, { hidden: options.hidden ?? hidden, sidebarFolded: options.sidebarFolded ?? sidebarFolded }));
      });
    };

    return { tree: tree!, navigation, update };
  }

  const hosts = (nodes: renderer.ReactTestInstance[]) => nodes.filter((node) => typeof node.type === 'string');
  const barRoot = (tree: ReturnType<typeof renderer.create>) => (
    tree.root.findAll((node) => String(node.type) === 'view')[0]
  );
  const railCount = (tree: ReturnType<typeof renderer.create>) => (
    hosts(tree.root.findAllByProps({ testID: 'side-rail' })).length
  );
  const press = (tree: ReturnType<typeof renderer.create>, label: string) => {
    renderer.act(() => {
      tree.root.findByProps({ accessibilityLabel: label }).props.onPress();
    });
  };

  it('stands the sidebar at the left in place of the dock from 768pt', () => {
    const { tree } = renderInShell({ width: 1280, height: 800 });

    expect(railCount(tree)).toBe(1);
    const style = barRoot(tree).props.style as Record<string, unknown>;
    expect(style).toMatchObject({ position: 'absolute', left: 0, top: -1, bottom: 0, width: SIDEBAR_WIDTH, opacity: 1 });
    expect(style).not.toHaveProperty('right');
    // One control per place: the dock is not drawn as well.
    expect(hosts(tree.root.findAllByProps({ accessibilityLabel: 'Home' }))).toHaveLength(1);
    expect(tree.root.findAllByProps({ accessibilityLabel: 'Hide sidebar' }).length).toBeGreaterThan(0);
  });

  it('draws the rail from 600pt, with no sidebar button, and the dock below it', () => {
    const rail = renderInShell({ width: 701, height: 841 }).tree;
    expect(railCount(rail)).toBe(1);
    expect(barRoot(rail).props.style).toMatchObject({ width: RAIL_WIDTH });
    expect(rail.root.findAllByProps({ accessibilityLabel: 'Hide sidebar' })).toHaveLength(0);

    const dock = renderInShell({ width: 599, height: 900 }).tree;
    expect(railCount(dock)).toBe(0);
    expect(barRoot(dock).props.style).toMatchObject({ position: 'absolute', left: 0, right: 0, bottom: 0 });
  });

  it('keeps one create menu across a fold, so an open menu stays open', () => {
    const { tree, update } = renderInShell({ width: 411, height: 923 });
    expect(railCount(tree)).toBe(0);
    const mounts = menuMounts.count;
    press(tree, 'Open create menu');

    update({ width: 1280, height: 800 });
    expect(railCount(tree)).toBe(1);
    expect(tree.root.findAllByProps({ accessibilityLabel: 'Generate' }).length).toBeGreaterThan(0);

    update({ width: 1280, height: 800 }, { sidebarFolded: true });
    expect(barRoot(tree).props.style).toMatchObject({ width: RAIL_WIDTH });
    update({ width: 411, height: 923 });
    expect(railCount(tree)).toBe(0);
    expect(tree.root.findAllByProps({ accessibilityLabel: 'Generate' }).length).toBeGreaterThan(0);
    // The bar's view and its first child, the menu, were never mounted again.
    expect(menuMounts.count).toBe(mounts);
    expect(barRoot(tree).props.collapsable).toBe(false);
  });

  it('hides on Create the dock\'s way: invisible and inert, never unmounted', () => {
    const { tree, update } = renderInShell({ width: 1280, height: 800 });
    const mounts = menuMounts.count;

    update({ width: 1280, height: 800 }, { hidden: true });

    const root = barRoot(tree);
    expect(root.props.style).toMatchObject({ opacity: 0 });
    expect(root.props.pointerEvents).toBe('none');
    expect(root.props.accessibilityElementsHidden).toBe(true);
    expect(root.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(railCount(tree)).toBe(1);
    expect(menuMounts.count).toBe(mounts);
  });

  it('routes a place through the navigator\'s tabPress, as the dock does', () => {
    const { tree, navigation } = renderInShell({ width: 1280, height: 800 });
    press(tree, 'Explore');
    expect(navigation.emit).toHaveBeenCalledWith({ type: 'tabPress', target: 'showcase-key', canPreventDefault: true });
    expect(navigation.openTab).toHaveBeenCalledWith('showcase-key');

    const prevented = renderInShell({ width: 701, height: 841 });
    prevented.navigation.emit.mockReturnValueOnce({ defaultPrevented: true });
    press(prevented.tree, 'Profile');
    expect(prevented.navigation.openTab).not.toHaveBeenCalled();
  });

  it('opens the create menu from the rail and sends Generate to the creator', () => {
    const { tree, navigation } = renderInShell({ width: 701, height: 841 });
    press(tree, 'Open create menu');
    expect(tree.root.findByProps({ accessibilityLabel: 'Post' })).toBeTruthy();
    press(tree, 'Generate');
    expect(navigation.openTab).toHaveBeenCalledWith('creator-key');
    expect(routerState.push).not.toHaveBeenCalled();
  });

  // Foldables and tablets plan, W3: beside the navigation the menu opens at
  // the Create control, as a menu beside it, not as a sheet from the foot of
  // a wide window.
  const popover = (tree: ReturnType<typeof renderer.create>) => (
    hosts(tree.root.findAllByProps({ testID: 'create-menu-popover' }))
  );
  const flat = (style: unknown): Record<string, unknown> => (
    Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : ((style ?? {}) as Record<string, unknown>)
  );

  it.each([
    ['the rail', { width: 701, height: 841 }, RAIL_WIDTH],
    ['the sidebar', { width: 1280, height: 800 }, SIDEBAR_WIDTH],
  ])('opens the create menu beside %s, at its Create control', (_where, window, navigationWidth) => {
    const { tree, navigation } = renderInShell(window);
    press(tree, 'Open create menu');

    const [panel] = popover(tree);
    expect(flat(panel.props.style)).toMatchObject({
      left: navigationWidth + appTheme.spacing.compact,
      top: 40,
      transformOrigin: [0, 26, 0],
    });
    expect(tree.root.findByProps({ accessibilityLabel: 'Open create menu' }).props.accessibilityState).toMatchObject({ expanded: true });

    press(tree, 'Generate');
    expect(navigation.openTab).toHaveBeenCalledWith('creator-key');
  });

  it("keeps the dock's sheet on a phone's window", () => {
    const { tree } = renderInShell({ width: 599, height: 900 });
    press(tree, 'Open create menu');
    expect(popover(tree)).toHaveLength(0);
    expect(tree.root.findAllByProps({ accessibilityLabel: 'Generate' }).length).toBeGreaterThan(0);
  });

  it('turns an open menu into the sheet while a fold takes away the control it opened at', () => {
    const { tree, update } = renderInShell({ width: 1280, height: 800 });
    const mounts = menuMounts.count;
    press(tree, 'Open create menu');
    expect(popover(tree)).toHaveLength(1);

    // Folded shut to the outer screen: the dock, and the menu at its foot.
    update({ width: 411, height: 923 });
    expect(popover(tree)).toHaveLength(0);
    expect(tree.root.findAllByProps({ accessibilityLabel: 'Generate' }).length).toBeGreaterThan(0);

    // Opened out again: the control is back where it was read, and so is the menu.
    update({ width: 1280, height: 800 });
    expect(popover(tree)).toHaveLength(1);

    // Turned: the control moved, and the menu is the sheet until it is opened anew.
    update({ width: 800, height: 1280 });
    expect(popover(tree)).toHaveLength(0);
    expect(tree.root.findAllByProps({ accessibilityLabel: 'Generate' }).length).toBeGreaterThan(0);
    expect(menuMounts.count).toBe(mounts);
  });

  // The parts only a signed-in account sees, in both forms beside the screens:
  // the running ring on the Create disc, Alerts' badge, and the create menu's
  // entries. Drawn from the seams the dock's own tests use (the generation
  // count, the badge and the account are inputs here), with no account behind
  // them and nothing written anywhere.
  it.each([
    ['the rail', { width: 701, height: 841 }],
    ['the sidebar', { width: 1280, height: 800 }],
  ])("draws a signed-in account's parts in %s", (_where, window) => {
    runningGenerations = 2;
    badgeValue = '3';
    const { tree } = renderInShell(window);
    const pressable = (label: string) => {
      const found = hosts(tree.root.findAllByProps({ accessibilityLabel: label }))
        .filter((node) => String(node.type) === 'pressable');
      expect(found).toHaveLength(1);
      return found[0];
    };

    // The ring turns around the disc while runs are in flight, and is said.
    const create = pressable('Open create menu, 2 creations in progress');
    expect(create.props.accessibilityState).toMatchObject({ busy: true, expanded: false });
    expect(create.findAll((node) => node.props.testID === 'generation-ring').length).toBeGreaterThan(0);

    // Alerts' count, drawn on the place and said with its name.
    const alerts = pressable('Alerts, 3 unread');
    expect(alerts.findAll((node) => String(node.type) === 'text' && node.props.children === '3')).toHaveLength(1);

    // The menu's entries, in the menu beside the navigation, as the dock's sheet offers them.
    press(tree, 'Open create menu, 2 creations in progress');
    const [panel] = popover(tree);
    for (const action of CREATE_MENU_ACTIONS) {
      const [entry] = panel.findAll((node) => (
        String(node.type) === 'pressable' && node.props.accessibilityLabel === action.label
      ));
      expect(entry.props).toMatchObject({ accessibilityRole: 'button', accessibilityHint: action.body });
    }
    expect(pressable('Open create menu, 2 creations in progress').props.accessibilityState).toMatchObject({ expanded: true });
  });

  it('sends a guest with nothing to spend to sign up from the rail, as from the dock', () => {
    account.user = null;
    account.credits = 0;
    try {
      const { tree } = renderInShell({ width: 701, height: 841 });
      press(tree, 'Open create menu');
      expect(popover(tree)).toHaveLength(0);
      expect(tree.root.findAllByProps({ accessibilityLabel: 'Generate' })).toHaveLength(0);
      expect(routerState.push).toHaveBeenCalledWith({ pathname: '/join', params: { returnTo: '/(tabs)/creator' } });
    } finally {
      account.user = { id: 'member' };
      account.credits = 10;
    }
  });

  it('marks the focused place and badges Alerts beside the screens too', () => {
    badgeValue = '3';
    const { tree } = renderInShell({ width: 1280, height: 800 }, { activeIndex: 3 });
    // The pressable a screen reader lands on, not the component that draws it.
    const selected = (label: string) => {
      const [control] = hosts(tree.root.findAllByProps({ accessibilityLabel: label }))
        .filter((node) => String(node.type) === 'pressable');
      return control.props.accessibilityState?.selected;
    };
    expect(selected('Alerts, 3 unread')).toBe(true);
    expect(selected('Home')).toBe(false);
    expect(selected('Explore')).toBe(false);
  });
});

/**
 * The bar on Expo Router 58's own tabs core (`fixtures/router-core.ts`): its TabRouter keeps a tab's
 * params on a navigate that carries them, and the tabs' `navigateToTab` carries the params the tab
 * already has (`actions.navigate(route.name, route.params)`, `createBottomTabNavigator.js`). On main a
 * press opened a tab with none, as `navigate(name)` and `jumpTo` did: a creator opened guided by
 * onboarding, or Profile opened on a publish, came back plain from the bar (REVIEW-1039, finding 2).
 */
describe("a press on Expo Router 58's tabs", () => {
  const {
    appendMissingPlaceholderTabDescriptors,
    appendMissingPlaceholderTabRoutes,
    BaseNavigationContainer,
    createNavigationContainerRef,
    createNavigatorFactory,
    RemovalPreventionProvider,
    RoutingQueueProvider,
    TabRouter,
    useNavigationBuilder,
  } = routerCore();

  /** The routes the bar was last handed, placeholders included. */
  let barRoutes: string[] = [];

  // The tabs, handing their bar what Expo Router 58's tabs hand it: the state and the descriptors
  // with a placeholder for each tab not opened yet (`processState`, `processDescriptors`), an
  // emitter, and a `navigateToTab` that keeps the tab's params, as the router's own does.
  function TabsNavigator(props: { children: React.ReactNode }) {
    const { state: openedState, navigation, descriptors: openedDescriptors, describe, NavigationContent } = useNavigationBuilder(TabRouter, props);
    const descriptors = appendMissingPlaceholderTabDescriptors(openedDescriptors, openedState, describe);
    const state = appendMissingPlaceholderTabRoutes(openedState, descriptors);
    barRoutes = state.routes.map((route) => route.key);
    const navigateToTab = (routeKey: string) => {
      const route = state.routes.find((candidate) => candidate.key === routeKey);
      if (route) navigation.dispatch({ type: 'NAVIGATE', payload: { name: route.name, params: route.params }, target: state.key });
    };
    return (
      <NavigationContent>
        {openedState.routes.map((route) => <React.Fragment key={route.key}>{openedDescriptors[route.key].render()}</React.Fragment>)}
        {/* All four, spread as the tabs layout spreads them (`app/(tabs)/_layout.tsx`). */}
        <MagicTabBar {...({ state, descriptors, emitter: { emit: navigation.emit }, navigateToTab } as unknown as React.ComponentProps<typeof MagicTabBar>)} />
      </NavigationContent>
    );
  }
  const Tabs = createNavigatorFactory(TabsNavigator)();
  const Blank = () => null;
  const tabNames = ['index', 'showcase', 'creator', 'studio', 'profile'];

  /**
   * The tabs, `focused` in front with `params`, as the link that opened it left it. Router 58 makes
   * a tab's route when the tab is first opened: only `opened` have one.
   */
  function openTabs(focused: string, params: Record<string, string>, opened: string[] = tabNames) {
    const navigation = createNavigationContainerRef<Record<string, object | undefined>>();
    const routes = opened.map((name) => ({ key: `${name}-${tabNames.indexOf(name) + 1}`, name, ...(name === focused ? { params } : {}) }));
    const focusedIndex = opened.indexOf(focused);
    const history = [...new Set([routes[opened.indexOf('index')]?.key, routes[focusedIndex].key])].filter(Boolean);
    let tree!: ReturnType<typeof renderer.create>;
    renderer.act(() => {
      tree = renderer.create(
        <RoutingQueueProvider>
          <RemovalPreventionProvider>
            <BaseNavigationContainer
              ref={navigation}
              initialState={{
                stale: false,
                type: 'tab',
                key: 'tabs',
                index: focusedIndex,
                routeKeySeq: tabNames.length,
                routeNames: tabNames,
                routes,
                history: history.map((key) => ({ type: 'route', key })),
                preloadedRouteKeys: [],
              } as never}
            >
              <Tabs.Navigator>
                {tabNames.map((name) => <Tabs.Screen key={name} name={name} component={Blank} />)}
              </Tabs.Navigator>
            </BaseNavigationContainer>
          </RemovalPreventionProvider>
        </RoutingQueueProvider>,
      );
    });
    const tabs = () => navigation.getRootState();
    return {
      tree,
      focused: () => tabs().routes[tabs().index],
      params: (name: string) => tabs().routes.find((route) => route.name === name)?.params,
      press: (label: string) => renderer.act(() => tree.root.findByProps({ accessibilityLabel: label }).props.onPress()),
    };
  }

  it("opens the creator from Generate with none of onboarding's guided params", () => {
    // Onboarding's last step: `router.replace({ pathname: '/(tabs)/creator', params: { tool, guided: '1' } })`.
    const app = openTabs('creator', { tool: 'video', guided: '1' });

    app.press('Home');
    expect(app.focused().name).toBe('index');
    app.press('Open create menu');
    app.press('Generate');

    expect(app.focused().name).toBe('creator');
    expect(app.params('creator')).toBeUndefined();
    renderer.act(() => app.tree.unmount());
  });

  it("opens Profile from its tab with none of a publish's params", () => {
    // The composer's publish opens Profile on the new post (`app/post/new.tsx`).
    const app = openTabs('profile', { postId: 'post-1', published: '1' });

    app.press('Home');
    app.press('Profile');

    expect(app.focused().name).toBe('profile');
    expect(app.params('profile')).toBeUndefined();
    renderer.act(() => app.tree.unmount());
  });

  // A tab not opened yet reaches the bar as a placeholder: a route keyed by its name, with a
  // descriptor of its own, which is the one the bar navigates through (REVIEW-1039-DELTA, "Tests").
  it('opens a tab not opened yet, which Router 58 hands the bar as a placeholder', () => {
    const app = openTabs('index', {}, ['index']);
    expect(barRoutes).toEqual(['index-1', 'showcase', 'creator', 'studio', 'profile']);

    app.press('Profile');
    expect(app.focused().name).toBe('profile');
    app.press('Open create menu');
    app.press('Generate');
    expect(app.focused().name).toBe('creator');
    expect(app.params('creator')).toBeUndefined();
    app.press('Explore');
    expect(app.focused().name).toBe('showcase');
    app.press('Home');
    expect(app.focused().name).toBe('index');
    // Each tab pressed has a route of its own now; Alerts, never pressed, is still a placeholder.
    expect(barRoutes).toEqual(['index-1', expect.stringMatching(/^showcase:/), expect.stringMatching(/^creator:/), 'studio', expect.stringMatching(/^profile:/)]);
    renderer.act(() => app.tree.unmount());
  });

  it("clears an opened tab's params while the others are still placeholders", () => {
    const app = openTabs('creator', { tool: 'video', guided: '1' }, ['index', 'creator']);
    expect(barRoutes).toEqual(['index-1', 'showcase', 'creator-3', 'studio', 'profile']);

    app.press('Home');
    app.press('Open create menu');
    app.press('Generate');

    expect(app.focused().name).toBe('creator');
    expect(app.params('creator')).toBeUndefined();
    renderer.act(() => app.tree.unmount());
  });

  // The fixture runs what js-tabs runs: held to the installed router, so an upgrade that hands the
  // bar something else fails here first.
  it('hands the bar what expo-router/js-tabs hands it', () => {
    const tabsClient = readFileSync(join(__dirname, '..', 'node_modules', 'expo-router', 'build', 'layouts', 'TabsClient.js'), 'utf8');
    expect(tabsClient).toContain('processDescriptors: _appendMissingPlaceholderTabRoutes.appendMissingPlaceholderTabDescriptors');
    expect(tabsClient).toContain('processState: _appendMissingPlaceholderTabRoutes.appendMissingPlaceholderTabRoutes');
  });
});
