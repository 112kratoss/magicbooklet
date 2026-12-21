import type { BottomTabBarProps } from 'expo-router/js-tabs';
import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { Bell, Compass, Home, Plus, User } from 'lucide-react-native';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Platform,
  Pressable,
  Text,
  useWindowDimensions,
  View,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MagicCreateMenu, type CreateMenuBeside } from '@/components/magic-create-menu';
import { MagicSideRail } from '@/components/magic-side-rail';
import { getCreateMenuActionHref, type CreateMenuActionId } from '@/lib/create-menu-view-model';
import { useAuth } from '@/lib/auth';
import { openSignUpSheet, signUpNeededToCreate } from '@/lib/join-navigation';
import { haptic } from '@/lib/haptics';
import { useMenuHandoff } from '@/lib/menu-handoff';
import { useCrossFade, usePressMotion, useReducedMotion, useSpringState } from '@/lib/motion';
import { useTabBarGenerationCount } from '@/lib/use-active-generations';
import { useTabBarBadge } from '@/lib/use-notification-badge';
import { resolvedBottomInset } from '@/lib/safe-area';
import { SIDE_RAIL_CREATE_SIZE } from '@/lib/side-rail-layout';
import { ADAPTIVE_INACTIVE_COLOR, ADAPTIVE_INACTIVE_LIGHT_COLOR, useTabBarAmbientColor } from '@/lib/tab-bar-ambient';
import { getMagicTabBarMetrics } from '@/lib/tab-bar-layout';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import { useAppShell } from '@/lib/use-content-frame';

// Read with a fallback: the focused tests mock the theme down to a couple of
// colours and have no motion block at all.
const CONTROL_PRESS_SCALE = appTheme.motion?.scale.pressedControl ?? 0.9;
const ANDROID_PRESS_SCALE = 0.96;
// Bounded by the "Create" label sitting under it inside the dock, which the iOS
// disc does not have to clear (that one carries its own label). The control
// grows downward from a fixed top while the label is bottom-aligned in the row,
// so the dock's height sets the ceiling: a 58pt row puts the label's top edge
// at 65pt from the container's top, leaving 60 as the largest size with air to
// spare. That holds the control at ~0.88 of the dock's height.
// The ring rides outside the control rather than on its rim, so the gradient
// edge stays unbroken and the arc reads as a separate, temporary thing.
const RING_GAP = 4;
const RING_WIDTH = 2;

const ANDROID_CREATE_SIZE = 58;
const ANDROID_CREATE_COMPACT_SIZE = 52;

// The bar's materials live in the theme (`theme.tabBar`), one set per scheme:
//
// - `glassTint` / `glassBorder`: the glass branch drops the opaque panel fill on
//   purpose — a near-solid background cancels the material outright. Legibility
//   is handled by the labels (`glassInactive`) rather than by darkening the
//   tint; under glass the backdrop is whatever post scrolled past, so the text
//   has to carry itself. Darkening the tint would walk back to a flat bar.
// - `glassFrostLift`: Liquid Glass adapts to its backdrop on brightness, not
//   hue — a warm backdrop still arrives warm, which is why iOS drifted olive
//   over skin tones exactly like Android did — so it gets a cool lift, at
//   roughly half the strength the material could take before it milks into a
//   slab.
// - The adaptive fill is fully opaque: what adapts is the colour, sampled from
//   the band of the nearest card the dock sits over. `tab-bar-ambient.ts` owns
//   that sampling and the contrast limit that keeps the labels and the coral
//   active tint clear of the fill, which is why the label colours live there.
//   `adaptiveShade` is depth and only depth: a fixed top-light/bottom-shade wash
//   over the tint, held apart from it so the gradient has no say in the colour.
// - `discRim`: the create disc used to ring itself in opaque panel grey. Against
//   a real material that ring reads as a hole punched through the glass, so it
//   borrows the same rim light the surface uses.
// - `solidFill`: Reduce Transparency gets a genuinely opaque bar. This is the one
//   branch that should *not* thin out — those users asked for less see-through.
//
// The disc's drop shadow, 0 6px 16px, through the layer's own shadow props
// (React Native draws a box shadow with half its blur as the radius, hence 8).
// On an opaque view Fabric gives these a shadow path; the equivalent box shadow
// is a masked layer that iOS renders offscreen on every frame the feed moves
// under the dock. The colour and weight come from `theme.tabBar`.
const CREATE_DISC_SHADOW_SHAPE = {
  shadowOffset: { width: 0, height: 6 },
  shadowRadius: 8,
} as const;

// Same swap the create menu uses: the focused component tests mock react-native
// down to the primitives this file renders, so Animated.View is absent there.
const IS_TEST_ENVIRONMENT = typeof process !== 'undefined' && process.env.NODE_ENV === 'test';
const AnimatedView = (IS_TEST_ENVIRONMENT ? View : Animated.View) as typeof Animated.View;

const VISIBLE_TABS = [
  { route: 'index', label: 'Home', Icon: Home },
  { route: 'showcase', label: 'Explore', Icon: Compass },
  { route: 'studio', label: 'Alerts', Icon: Bell },
  { route: 'profile', label: 'Profile', Icon: User },
] as const;

/**
 * Three surfaces, not two. Reduce Transparency and "no Liquid Glass" are
 * different needs: the normal fallback adapts its colour to the media, while
 * Reduce Transparency gets the deepest no-effect surface.
 *
 * iOS falls back to `adaptive` when Liquid Glass is unavailable. Android has
 * its own opaque navigation dock, independent of these iOS surface modes.
 */
export type TabBarSurfaceMode = 'glass' | 'adaptive' | 'solid';

function useTabBarSurfaceMode(): TabBarSurfaceMode {
  // Availability is fixed for the process (it depends on the OS and the SDK the
  // binary was built against), but reading it per mount rather than at module
  // scope keeps both branches reachable in tests without registry resets.
  const [available] = useState(isLiquidGlassAvailable);
  const [reduceTransparency, setReduceTransparency] = useState(false);

  useEffect(() => {
    // Android renders its own opaque dock and never consults this mode, so the
    // preference is read on the platforms whose surfaces answer to it. Reading
    // it regardless of *glass support* still matters: an iOS device without
    // Liquid Glass has to honour Reduce Transparency too.
    if (Platform.OS === 'android') return;

    let active = true;
    AccessibilityInfo.isReduceTransparencyEnabled().then((enabled) => {
      if (active) setReduceTransparency(enabled);
    });
    const subscription = AccessibilityInfo.addEventListener(
      'reduceTransparencyChanged',
      setReduceTransparency
    );

    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  if (reduceTransparency) return 'solid';
  return available ? 'glass' : 'adaptive';
}

type MagicTabBarProps = Pick<BottomTabBarProps, 'state'> & { hidden?: boolean } & (
  /** The tabs' own bar: a press is announced to the tabs and moves them. */
  | Pick<BottomTabBarProps, 'emitter' | 'descriptors'>
  | {
    /**
     * The bar beside a pushed screen (`PushedScreenRail`,
     * `components/pushed-screen-shell.tsx`), which has no tabs of its own: no
     * tab is in front there and nothing listens for a press, so every press
     * leaves the pushed screens for its tab, the chosen one included, by name
     * (a link opened with no tabs under it has no tab routes to find).
     */
    leaveForTab: (routeName: string) => void;
  }
);

export function MagicTabBar(props: MagicTabBarProps) {
  const { state, hidden = false } = props;
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  // Beside a wide window the rail or the sidebar stands at the left in place
  // of the dock (`lib/app-shell-layout.ts`); a phone gets the dock below, as
  // it always has.
  const shell = useAppShell();
  const beside = shell.navigation !== 'dock';
  const [createMenuVisible, setCreateMenuVisible] = useState(false);
  const closeCreateMenu = () => setCreateMenuVisible(false);
  const { user, credits } = useAuth();
  // Beside the rail or the sidebar the menu opens at the Create control
  // (`MagicCreateMenu`'s `beside`), read as it was pressed, and only in the
  // shell it was read in: a fold or a turn moves the control, and the open
  // menu becomes the sheet.
  const [createMenuAt, setCreateMenuAt] = useState<{
    beside: CreateMenuBeside;
    width: number;
    height: number;
    navigationWidth: number;
  } | null>(null);
  const createMenuBeside = beside
    && createMenuAt
    && createMenuAt.width === shell.window.width
    && createMenuAt.height === shell.window.height
    && createMenuAt.navigationWidth === shell.navigationWidth
    ? createMenuAt.beside
    : null;
  // Create, for a guest with nothing to spend, is the sign-up sheet (owner,
  // 2026-11-08), which comes back to the creator once signed up.
  const openCreateMenu = (at: CreateMenuBeside | null) => {
    haptic.medium();
    if (signUpNeededToCreate({ credits, hasUser: Boolean(user) })) {
      openSignUpSheet(router, getCreateMenuActionHref('create'));
      return;
    }
    setCreateMenuAt(at
      ? { beside: at, width: shell.window.width, height: shell.window.height, navigationWidth: shell.navigationWidth }
      : null);
    setCreateMenuVisible(true);
  };
  // The dock's Create: the sheet.
  const openCreate = () => openCreateMenu(null);
  // A tile opens its screen at the tap, and the menu stays up until that
  // screen is under it (`lib/menu-handoff.ts`). It used to wait for the
  // menu's exit, or a 400 ms fallback, before navigating: Generate reached
  // the creator ~560 ms after the tap, with Profile showing in between
  // (Pixel 9a emulator, 2026-11-03).
  const createMenu = useMenuHandoff<CreateMenuActionId>({ visible: createMenuVisible, onClose: closeCreateMenu });
  const createMenuOpen = createMenuVisible && !createMenu.leaving;
  const createMotion = usePressMotion(false, { scale: CONTROL_PRESS_SCALE });
  const surfaceMode = useTabBarSurfaceMode();
  const bottomInset = resolvedBottomInset(insets.bottom);
  const metrics = getMagicTabBarMetrics(width, bottomInset);
  // The Alerts tab is the only one with anything to announce; a badge on a tab
  // whose content has not changed is the dilution HIG warns about.
  const alertsBadge = useTabBarBadge();
  const runningGenerations = useTabBarGenerationCount();
  const activeRoute = state.routes[state.index]?.name;
  // Every tab, not just Home: the store is authoritative, and a surface with no
  // media to report hands the neutral dock back when it blurs. Read only by the
  // adaptive surface; glass and the solid bar leave the bar unsubscribed.
  const fallbackFill = useTabBarAmbientColor(surfaceMode === 'adaptive' && !beside, theme.scheme);
  const { isCompact, centerSize, barHeight, centerGap, tabIconSize, tabLabelSize } = metrics;
  // Any translucent surface needs the text to carry itself; only the opaque
  // bar is a known enough backdrop for muted grey.
  const inactiveColor = surfaceMode === 'glass'
    ? theme.tabBar.glassInactive
    : surfaceMode === 'adaptive'
      ? (theme.scheme === 'light' ? ADAPTIVE_INACTIVE_LIGHT_COLOR : ADAPTIVE_INACTIVE_COLOR)
      : theme.colors.muted;

  // Since SDK 58 Expo Router's tabs hand the bar an event emitter and the tabs' descriptors instead
  // of a navigation object. A press is announced as `tabPress` first, as React Navigation's own bar
  // does, so a focused tab's listeners (scroll to top) still hear it. A press on the tab already in
  // front does nothing more; any other tab is opened with no params, as `navigate(name)` and
  // `jumpTo` opened it before. The tabs' own `navigateToTab` sends the params the tab already has,
  // which Router 58's TabRouter keeps: a creator onboarding opened guided stayed guided at every
  // later Generate, and Profile kept a publish's `postId` (`magic-tab-bar.test.tsx`, "a press on
  // Expo Router 58's tabs"). So the bar navigates through the tab's own descriptor, with none.
  const pressTab = (routeName: string) => {
    if ('leaveForTab' in props) {
      props.leaveForTab(routeName);
      return true;
    }
    const { emitter, descriptors } = props;
    const route = state.routes.find((candidate) => candidate.name === routeName);
    if (!route) return false;
    const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
    if (event.defaultPrevented) return false;
    if (state.routes[state.index]?.key !== route.key) descriptors[route.key].navigation.navigate(route.name);
    return true;
  };

  const navigateTo = (routeName: string) => {
    pressTab(routeName);
  };

  /** False when a listener prevented the press and nothing moved. */
  const navigateToCreateTab = () => pressTab('creator');

  // Generate jumps to the creator tab, which changes the route at the tap: the
  // menu leaves in the render that draws the creator. Post and Anime Studio push
  // their screens, which expo-router builds a render later: the menu waits for them.
  const handleCreateMenuAction = (actionId: CreateMenuActionId) => {
    createMenu.handOff(actionId, () => (
      actionId === 'create'
        ? navigateToCreateTab()
        : router.push(getCreateMenuActionHref(actionId) as never)
    ));
  };

  if (beside) {
    return (
      <View
        // The dock's view below, kept as it is across a fold between the two:
        // the same view in the same place with the create menu its first
        // child, so an open menu stays open and its Modal host never moves.
        // Hidden on Create the dock's way, and for the dock's reasons.
        //
        // 1pt above the window: TalkBack orders siblings by their place, the
        // left edge, then the top, then the larger first, and the screens'
        // container beside it is as tall and wider, so level with it the rail
        // was read after the screen. The surface itself starts at the window's
        // top (`MagicSideRail`).
        collapsable={false}
        pointerEvents={hidden ? 'none' : 'box-none'}
        accessibilityElementsHidden={hidden}
        importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
        style={{
          position: 'absolute',
          left: 0,
          top: -1,
          bottom: 0,
          width: shell.navigationWidth,
          opacity: hidden ? 0 : 1,
        }}
      >
        <MagicCreateMenu
          visible={createMenuOpen}
          chosen={createMenu.chosen}
          onClose={closeCreateMenu}
          onAction={handleCreateMenuAction}
          horizontalInset={metrics.horizontalPadding}
          bottomInset={metrics.bottomPadding}
          beside={createMenuBeside}
        />
        <MagicSideRail
          shell={shell}
          places={VISIBLE_TABS}
          activeRoute={activeRoute}
          alertsBadge={alertsBadge}
          createLabel={createControlLabel(runningGenerations)}
          createBusy={runningGenerations > 0}
          createMenuOpen={createMenuOpen}
          generationRing={<GenerationRing size={SIDE_RAIL_CREATE_SIZE} running={runningGenerations > 0} />}
          onNavigate={navigateTo}
          onCreate={openCreateMenu}
        />
      </View>
    );
  }

  return (
    <View
      // Hidden means invisible and inert, never unmounted: attaching the
      // Android BlurView mid tab-fade builds a cyclic RenderNode graph and
      // hwui overflows its stack computing transforms (SIGSEGV). Keeping the
      // bar mounted keeps the blur's target hookup stable across transitions,
      // so hide with opacity, not `display: 'none'` — display none detaches
      // the native view and reintroduces the same attach-during-fade window.
      //
      // Never flattened, for the same reason. Shown, this view carries nothing
      // Fabric needs a native view for, so it was flattened away; hiding it
      // (opacity 0, no pointer events, hidden from accessibility) made Fabric
      // create one and move the bar's children into it
      // (`ViewShadowNode.cpp`, `formsStackingContext`). The create menu's Modal
      // is one of them (the ☰ side menu's is drawn at the root since #977), and a Modal host taken
      // off the window dismisses its
      // window: Android's `onDetachedFromWindow` drops the Dialog until a later
      // prop update shows it again, and iOS dismisses when it loses its
      // superview. Generate hides the bar while the menu is still leaving over
      // the creator: on the Pixel 9a emulator the menu's window vanished for two
      // frames, Profile showed bare, and the sheet came back for one frame
      // mid-exit (2026-11-03). Shown, it is `box-none`: a native view now, it
      // would otherwise take the touches that landed on the feed through its
      // empty strips (the overhang above the dock, the side margins, the
      // home-indicator band) while it was flattened.
      collapsable={false}
      pointerEvents={hidden ? 'none' : 'box-none'}
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
      style={{
        // Inside the window's side insets (W8), where the tab screen beside
        // it stops: the iPhone Duo's 84pt column on the right. 0 on a phone.
        position: 'absolute',
        left: shell.frameLeft,
        right: shell.frameRight,
        bottom: 0,
        paddingHorizontal: metrics.horizontalPadding,
        paddingBottom: metrics.bottomPadding,
        paddingTop: metrics.topPadding,
        opacity: hidden ? 0 : 1,
      }}
    >
      <MagicCreateMenu
        visible={createMenuOpen}
        chosen={createMenu.chosen}
        onClose={closeCreateMenu}
        onAction={handleCreateMenuAction}
        horizontalInset={metrics.horizontalPadding}
        bottomInset={metrics.bottomPadding}
      />
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: metrics.bottomInset,
          backgroundColor: 'transparent',
        }}
      />
      {Platform.OS === 'android' ? (
        <AndroidNavigationDock
          activeRoute={activeRoute}
          alertsBadge={alertsBadge}
          isCompact={isCompact}
          runningGenerations={runningGenerations}
          menuVisible={createMenuOpen}
          onNavigate={navigateTo}
          onCreate={openCreate}
        />
      ) : <>
      <TabBarSurface mode={surfaceMode} barHeight={barHeight} fallbackFill={fallbackFill} hidden={hidden}>
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: isCompact ? 6 : 8, paddingVertical: isCompact ? 4 : 6 }}>
          <TabButton item={VISIBLE_TABS[0]} active={activeRoute === 'index'} iconSize={tabIconSize} labelSize={tabLabelSize} inactiveColor={inactiveColor} onPress={() => navigateTo('index')} />
          <TabButton item={VISIBLE_TABS[1]} active={activeRoute === 'showcase'} iconSize={tabIconSize} labelSize={tabLabelSize} inactiveColor={inactiveColor} onPress={() => navigateTo('showcase')} />
          <View style={{ width: centerGap, flexShrink: 0 }} />
          <TabButton item={VISIBLE_TABS[2]} active={activeRoute === 'studio'} iconSize={tabIconSize} labelSize={tabLabelSize} inactiveColor={inactiveColor} badge={alertsBadge} onPress={() => navigateTo('studio')} />
          <TabButton item={VISIBLE_TABS[3]} active={activeRoute === 'profile'} iconSize={tabIconSize} labelSize={tabLabelSize} inactiveColor={inactiveColor} onPress={() => navigateTo('profile')} />
        </View>
      </TabBarSurface>
      <AnimatedView
        style={[
          {
            position: 'absolute',
            top: 0,
            alignSelf: 'center',
            width: centerSize,
            height: centerSize,
            zIndex: 2,
          },
          createMotion.animatedStyle,
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={createControlLabel(runningGenerations)}
          accessibilityHint="Choose whether to create media or publish a post"
          accessibilityState={{ expanded: createMenuOpen, busy: runningGenerations > 0 }}
          onPress={openCreate}
          onPressIn={createMotion.onPressIn}
          onPressOut={createMotion.onPressOut}
          style={({ pressed }) => ({
            width: centerSize,
            height: centerSize,
            borderRadius: centerSize / 2,
            alignItems: 'center',
            justifyContent: 'center',
            gap: 1,
            borderWidth: 1,
            borderColor: theme.tabBar.discRim,
            backgroundColor: pressed ? theme.colors.primaryFillPressed : theme.colors.primaryFill,
            elevation: 3,
            ...CREATE_DISC_SHADOW_SHAPE,
            shadowColor: theme.tabBar.discShadowColor,
            shadowOpacity: theme.tabBar.discShadowOpacity,
          })}
        >
          <Plus size={isCompact ? 23 : 25} color={theme.colors.onPrimary} />
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={1.4}
            style={{ color: theme.colors.onPrimary, fontSize: 11, lineHeight: 13, fontWeight: '800' }}
          >
            Create
          </Text>
        </Pressable>
        {/* Beside the disc, outside the bar's material: the ring comes and goes
            with the count, and the material is never remounted for it. */}
        <GenerationRing size={centerSize} running={runningGenerations > 0} />
      </AnimatedView>
      </>}
    </View>
  );
}

/** Adjacent destinations glide; crossing Create fades between fixed capsules. */
function useAndroidTabSelection(activeSlot: number, reducedMotion: boolean) {
  const previousSlot = useRef(activeSlot);
  const [motion] = useState(() => IS_TEST_ENVIRONMENT ? null : {
    position: new Animated.Value(Math.max(0, activeSlot)),
    opacity: new Animated.Value(activeSlot >= 0 ? 1 : 0),
    outgoingPosition: new Animated.Value(Math.max(0, activeSlot)),
    outgoingOpacity: new Animated.Value(0),
    // Rides alongside the position spring rather than being derived from it:
    // a spring's value tells you where it is, not how hard it is working, and
    // the stretch wants the latter.
    travel: new Animated.Value(0),
  });

  useEffect(() => {
    if (!motion) return;
    const from = previousSlot.current;
    previousSlot.current = activeSlot;
    const stop = () => {
      motion.position.stopAnimation();
      motion.opacity.stopAnimation();
      motion.outgoingOpacity.stopAnimation();
      motion.travel.stopAnimation();
    };
    stop();
    motion.outgoingOpacity.setValue(0);

    if (activeSlot < 0) {
      motion.opacity.setValue(0);
      return stop;
    }
    if (reducedMotion || from < 0 || from === activeSlot) {
      motion.position.setValue(activeSlot);
      motion.opacity.setValue(1);
      motion.travel.setValue(0);
      return stop;
    }

    const crossesCreate = (from < 2) !== (activeSlot < 2);
    if (crossesCreate) {
      // There are no completion callbacks: a new tap can safely interrupt
      // either fade without an old animation moving the selection back.
      motion.outgoingPosition.setValue(from);
      motion.outgoingOpacity.setValue(1);
      motion.opacity.setValue(0);
      motion.position.setValue(activeSlot);
      Animated.parallel([
        Animated.timing(motion.outgoingOpacity, { toValue: 0, duration: appTheme.motion.duration.navigation, easing: Easing.linear, useNativeDriver: true }),
        Animated.timing(motion.opacity, { toValue: 1, duration: appTheme.motion.duration.navigation, easing: Easing.linear, useNativeDriver: true }),
      ]).start();
    } else {
      motion.opacity.setValue(1);
      // Squash and stretch, the oldest trick in the book: the capsule leans
      // into its travel and recovers on arrival, which reads as weight rather
      // than as a rectangle being teleported. Scaled by distance so a hop to
      // the neighbouring slot does not lurch like a run across the dock.
      const distance = Math.min(Math.abs(activeSlot - from), 3) / 3;
      motion.travel.setValue(0);
      Animated.parallel([
        Animated.spring(motion.position, {
          toValue: activeSlot,
          ...appTheme.motion.spring.panel,
          useNativeDriver: true,
        }),
        Animated.sequence([
          Animated.timing(motion.travel, {
            toValue: distance,
            duration: appTheme.motion.duration.navigationSwell,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.spring(motion.travel, {
            toValue: 0,
            ...appTheme.motion.spring.navigationSettle,
            useNativeDriver: true,
          }),
        ]),
      ]).start();
    }
    return stop;
  }, [activeSlot, motion, reducedMotion]);

  return motion;
}

/**
 * The travel pulse read as scale. Stretching along the direction of travel
 * while thinning across it conserves the capsule's apparent volume, which is
 * what stops the lean looking like a size change.
 */
function travelStretchX(travel: Animated.Value) {
  return travel.interpolate({ inputRange: [0, 1], outputRange: [1, appTheme.motion.scale.navigationTravelX] });
}

function travelSquashY(travel: Animated.Value) {
  return travel.interpolate({ inputRange: [0, 1], outputRange: [1, appTheme.motion.scale.navigationTravelY] });
}

/** Finger-driven elastic feedback: anchored swell, capsule stretch, soft settle. */
function useAndroidDockPop(reducedMotion: boolean) {
  const [progress] = useState(() => IS_TEST_ENVIRONMENT ? null : new Animated.Value(0));
  const animation = useRef<Animated.CompositeAnimation | null>(null);

  useEffect(() => {
    animation.current?.stop();
    progress?.setValue(0);
    return () => { animation.current?.stop(); };
  }, [progress, reducedMotion]);

  const animate = (pressed: boolean) => {
    if (!progress) return;
    animation.current?.stop();
    if (reducedMotion) {
      progress.setValue(0);
      return;
    }
    // A short tap still reaches the swell; a held press remains expanded until
    // release. Interruptions start at the current value without accumulating.
    animation.current = pressed
      ? Animated.spring(progress, {
          toValue: 1,
          ...appTheme.motion.spring.pressIn,
          useNativeDriver: true,
        })
      : Animated.sequence([
          Animated.timing(progress, {
            toValue: 1,
            duration: appTheme.motion.duration.navigationSwell,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.spring(progress, {
            toValue: 0,
            ...appTheme.motion.spring.navigationSettle,
            useNativeDriver: true,
          }),
        ]);
    animation.current.start();
  };

  return {
    onPressIn: () => animate(true),
    onPressOut: () => animate(false),
    capsuleScale: progress?.interpolate({ inputRange: [0, 1], outputRange: [1, appTheme.motion.scale.navigationCapsule] }) ?? 1,
    style: progress ? {
      transform: [
        { scaleX: progress.interpolate({ inputRange: [0, 1], outputRange: [1, appTheme.motion.scale.navigationSwellX] }) },
        { scaleY: progress.interpolate({ inputRange: [0, 1], outputRange: [1, appTheme.motion.scale.navigationSwellY] }) },
      ],
    } : undefined,
  };
}

/**
 * The create control's label on both platforms. The ring is the only thing
 * carrying the in-flight state visually, so the label carries it too rather
 * than leaving a spinning arc unexplained.
 */
function createControlLabel(runningGenerations: number) {
  return runningGenerations > 0
    ? `Open create menu, ${runningGenerations} ${runningGenerations === 1 ? 'creation' : 'creations'} in progress`
    : 'Open create menu';
}

/**
 * An indeterminate ring around the create control while runs are in flight.
 *
 * Indeterminate on purpose. The ring stands for every run at once, counted from
 * the status list, which carries no timing; the provider reports no progress,
 * only `waiting` then `processing`. A run's own estimate is shown where that one
 * run is watched, in the creator's wait (`lib/generation-wait.ts`). What is true
 * here is that something is working, and a sweeping arc says exactly that and
 * nothing more.
 *
 * HIG *Progress indicators*: "When it's not possible to know the duration,
 * display an indeterminate progress indicator."
 */
function GenerationRing({ size, running }: { size: number; running: boolean }) {
  const theme = useAppTheme();
  const reducedMotion = useReducedMotion();
  const [spin] = useState(() => (IS_TEST_ENVIRONMENT ? null : new Animated.Value(0)));

  useEffect(() => {
    if (!spin) return;
    spin.stopAnimation();
    if (!running || reducedMotion) {
      spin.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(spin, {
        toValue: 1,
        duration: 1100,
        easing: Easing.linear,
        useNativeDriver: true,
      })
    );
    loop.start();
    return () => loop.stop();
  }, [reducedMotion, running, spin]);

  if (!running) return null;

  // Three transparent sides of a border is the whole trick: what is left is a
  // quarter arc, and rotating it costs one native-driver transform rather than
  // an SVG and a path animation.
  const inset = -RING_GAP;
  return (
    <AnimatedView
      testID="generation-ring"
      pointerEvents="none"
      style={{
        position: 'absolute',
        top: inset,
        left: inset,
        right: inset,
        bottom: inset,
        borderRadius: appTheme.radii.pill,
        borderWidth: RING_WIDTH,
        borderColor: 'transparent',
        borderTopColor: theme.colors.primaryStrong,
        borderRightColor: reducedMotion ? theme.colors.primaryStrong : 'transparent',
        borderBottomColor: reducedMotion ? theme.colors.primaryStrong : 'transparent',
        borderLeftColor: reducedMotion ? theme.colors.primaryStrong : 'transparent',
        transform: spin
          ? [{ rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }]
          : undefined,
      }}
    />
  );
}

/** A graphite dock with inset selection capsules and a central creation action. */
function AndroidNavigationDock({
  activeRoute,
  alertsBadge,
  isCompact,
  menuVisible,
  runningGenerations,
  onNavigate,
  onCreate,
}: {
  activeRoute: string | undefined;
  alertsBadge: string | null;
  isCompact: boolean;
  menuVisible: boolean;
  runningGenerations: number;
  onNavigate: (route: string) => void;
  onCreate: () => void;
}) {
  const theme = useAppTheme();
  const press = usePressMotion(false, { scale: ANDROID_PRESS_SCALE });
  const createMotion = usePressMotion(false, { scale: CONTROL_PRESS_SCALE });
  const createSize = isCompact ? ANDROID_CREATE_COMPACT_SIZE : ANDROID_CREATE_SIZE;
  const reducedMotion = useReducedMotion();
  const dockPop = useAndroidDockPop(reducedMotion);
  const [trackWidth, setTrackWidth] = useState(0);
  const activeIndex = VISIBLE_TABS.findIndex((item) => item.route === activeRoute);
  // The middle slot belongs to Create, so Alerts and Profile sit one slot farther right.
  const activeSlot = activeIndex >= 2 ? activeIndex + 1 : activeIndex;
  const selection = useAndroidTabSelection(activeSlot, reducedMotion);
  const slotWidth = trackWidth / (VISIBLE_TABS.length + 1);
  const indicatorWidth = Math.max(0, slotWidth);
  const indicatorStyle = {
    position: 'absolute' as const,
    top: 0,
    bottom: 0,
    left: 0,
    width: indicatorWidth,
    borderRadius: appTheme.radii.pill,
    backgroundColor: theme.colors.navigationSelected,
  };
  const indicatorTranslation = (value: Animated.Value | undefined, fallbackSlot: number) => (
    value?.interpolate({ inputRange: [0, 4], outputRange: [0, slotWidth * 4] })
    ?? Math.max(0, fallbackSlot) * slotWidth
  );

  const renderTab = (item: (typeof VISIBLE_TABS)[number]) => (
    <TabButton
      key={item.route}
      item={item}
      active={activeRoute === item.route}
      iconSize={20}
      labelSize={11}
      inactiveColor={theme.colors.muted}
      badge={item.route === 'studio' ? alertsBadge : null}
      onPress={() => onNavigate(item.route)}
      onDockPressIn={dockPop.onPressIn}
      onDockPressOut={dockPop.onPressOut}
      android
    />
  );

  return (
    <>
    <AnimatedView
      testID="android-navigation-dock"
      style={[{
        width: '100%',
        maxWidth: 480,
        alignSelf: 'center',
        padding: 8,
        borderRadius: appTheme.radii.pill,
        borderWidth: 1,
        borderColor: theme.colors.borderSubtle,
        borderTopColor: theme.colors.border,
        backgroundColor: theme.colors.panel,
        ...theme.shadow?.navigation,
      }, dockPop.style]}
    >
      <LinearGradient
        pointerEvents="none"
        colors={theme.tabBar.dockSheen}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderRadius: appTheme.radii.pill }}
      />
      <View
        onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
        style={{ flexDirection: 'row', alignItems: 'center' }}
      >
        {slotWidth > 0 && activeIndex >= 0 ? <>
          <AnimatedView
            testID="android-tab-selection-outgoing"
            pointerEvents="none"
            style={[
              indicatorStyle,
              { opacity: selection?.outgoingOpacity ?? 0,
                transform: [{ translateX: indicatorTranslation(selection?.outgoingPosition, activeSlot) }] },
            ]}
          />
          <AnimatedView
            testID="android-tab-selection"
            pointerEvents="none"
            style={[
              indicatorStyle,
              { opacity: selection?.opacity ?? 1,
                transform: [
                  { translateX: indicatorTranslation(selection?.position, activeSlot) },
                  // Two sources on one axis, so they multiply rather than one
                  // winning: the press swell and the travel stretch.
                  { scaleX: selection ? Animated.multiply(dockPop.capsuleScale, travelStretchX(selection.travel)) : dockPop.capsuleScale },
                  { scaleY: selection ? travelSquashY(selection.travel) : 1 },
                ] },
            ]}
          />
        </> : null}
        {VISIBLE_TABS.slice(0, 2).map(renderTab)}
        {/* Only the label lives in the row; the control itself is raised out of
            the dock below. Inert and unannounced on purpose — the raised button
            is the one accessible target, so a screen reader hears one Create,
            not two. Bottom-aligned to land on the same baseline as the four
            labels beside it. */}
        <View
          pointerEvents="none"
          importantForAccessibility="no-hide-descendants"
          style={{ flex: 1, minHeight: 50, alignItems: 'center', justifyContent: 'flex-end', paddingBottom: 4 }}
        >
          <Text numberOfLines={1} maxFontSizeMultiplier={1.4}
            style={{ color: theme.colors.text, fontSize: 11, lineHeight: 14, fontWeight: '700' }}>
            Create
          </Text>
        </View>
        {VISIBLE_TABS.slice(2).map(renderTab)}
      </View>
    </AnimatedView>

    {/* Positioned exactly as the iOS disc is: absolute, `top: 0` inside the
        container whose `paddingTop` reserves the overhang, so the control sits
        in that strip and overlaps the dock. Keeping it inside those bounds is
        what makes the part above the dock tappable — Android does not deliver
        touches to a child drawn outside its parent. */}
    <AnimatedView
      style={[
        { position: 'absolute', top: 0, alignSelf: 'center', width: createSize, height: createSize, zIndex: 2 },
        createMotion.animatedStyle,
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={createControlLabel(runningGenerations)}
        accessibilityHint="Choose whether to create media or publish a post"
        accessibilityState={{ expanded: menuVisible, busy: runningGenerations > 0 }}
        onPress={onCreate}
        onPressIn={createMotion.onPressIn}
        onPressOut={createMotion.onPressOut}
        style={{
          flex: 1,
          borderRadius: createSize / 2,
          borderWidth: 1,
          borderColor: theme.tabBar.discRim,
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
          elevation: 6,
          ...theme.shadow?.navigationCreate,
        }}
      >
        <LinearGradient
          pointerEvents="none"
          colors={[theme.colors.navigationCreateTop, theme.colors.navigationCreateBottom]}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
        />
        <Plus size={appTheme.icon.feature} color={theme.tabBar.createGlyph} />
      </Pressable>
      <GenerationRing size={createSize} running={runningGenerations > 0} />
    </AnimatedView>
    </>
  );
}

/**
 * Tab bars: "a badge — a red oval containing white text and either a number or
 * an exclamation point". Pinned to the icon's top-right corner and out of the
 * layout flow, so a tab that gains a badge does not shift its neighbours.
 *
 * `maxFontSizeMultiplier` is 1 on purpose where the rest of the bar scales to
 * 1.4: the oval sizes itself off this text, and letting it grow pushes it over
 * the tab beside it. The count is repeated in the tab's accessibility label,
 * which is where a reader who needs larger type actually gets it.
 */
function TabBadge({ value, iconSize }: { value: string; iconSize: number }) {
  const theme = useAppTheme();
  return (
    <View
      pointerEvents="none"
      // Announced through the tab's own label instead — a second focus stop
      // reading a bare number tells a VoiceOver user nothing.
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        position: 'absolute',
        // Centred by the Pressable's `alignItems`, then walked right by half
        // the icon so the oval overlaps its top-right corner the way the
        // system's badge does.
        top: 4,
        marginLeft: iconSize,
        minWidth: 17,
        height: 17,
        paddingHorizontal: 4,
        borderRadius: appTheme.radii.pill,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.colors.badge,
      }}
    >
      <Text
        numberOfLines={1}
        maxFontSizeMultiplier={1}
        style={{ color: theme.colors.onBadge, fontSize: 11, lineHeight: 13, fontWeight: '800' }}
      >
        {value}
      </Text>
    </View>
  );
}

function TabBarSurface({
  mode,
  barHeight,
  fallbackFill,
  hidden,
  children,
}: {
  mode: TabBarSurfaceMode;
  barHeight: number;
  fallbackFill: string;
  /** The bar is invisible and inert (`MagicTabBar`'s `hidden`). */
  hidden: boolean;
  children: ReactNode;
}) {
  const theme = useAppTheme();
  const shape = {
    minHeight: barHeight,
    overflow: 'hidden' as const,
    borderRadius: barHeight / 2,
    borderWidth: 1,
    boxShadow: theme.tabBar.surfaceShadow,
  };

  if (mode === 'glass') {
    // No backgroundColor: the material is the surface. colorScheme is the
    // app's resolved scheme rather than 'auto': the app can hold a scheme the
    // phone is not in (Settings → Appearance), and the bar follows the app.
    //
    // No glass while the bar is hidden, and a new one each time it shows.
    // Hidden is opacity 0 on the bar's root, which is never flattened (see
    // MagicTabBar), so on the creator tab the glass sits under that alpha, and
    // expo-glass-effect applies it again there whenever the dock comes back
    // into the window (a push over the tabs, then its pop) or the scheme
    // changes. Glass applied under an alpha of 0 never rendered once the alpha
    // was back (simulator, 2026-11-03; components/viewer-top-control.tsx).
    // With no style there is nothing to apply, and showing the bar applies a
    // new effect at full alpha. Not animated: the bar appears at once, and its
    // material with it.
    return (
      <GlassView
        glassEffectStyle={hidden ? 'none' : 'regular'}
        colorScheme={theme.scheme}
        tintColor={theme.tabBar.glassTint}
        style={{ ...shape, borderColor: theme.tabBar.glassBorder }}
      >
        <FrostLift color={theme.tabBar.glassFrostLift} />
        {children}
      </GlassView>
    );
  }

  if (mode === 'solid') {
    return (
      <View style={{ ...shape, borderColor: theme.colors.border, backgroundColor: theme.tabBar.solidFill }}>
        {children}
      </View>
    );
  }

  return <AdaptiveSurface shape={shape} fill={fallbackFill}>{children}</AdaptiveSurface>;
}

/**
 * The adaptive dock. Two opaque tint layers cross-fading under one fixed shade.
 *
 * The colour is sampled per visible card, so it changes while a feed is being
 * scrolled. Swapping a `backgroundColor` outright made the bar flash between
 * fills; fading a second opaque layer in over the first animates on the native
 * thread and reads as the bar responding rather than as a repaint.
 *
 * The shade sits above both layers and never changes, which is what keeps the
 * gradient out of the colour decision: it is lighting, not tint. Its
 * predecessor was a five-stop horizontal ramp with a hard dark stop at 0.52,
 * landing a shadow directly under the raised Create button.
 */
function AdaptiveSurface({
  shape,
  fill,
  children,
}: {
  shape: ViewStyle;
  fill: string;
  children: ReactNode;
}) {
  const theme = useAppTheme();
  const { from, to, progress } = useCrossFade(fill);

  return (
    <View testID="tab-bar-adaptive-surface" style={{ ...shape, borderColor: theme.colors.border, backgroundColor: from }}>
      <AnimatedView
        pointerEvents="none"
        testID="tab-bar-adaptive-fill"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: to,
          opacity: progress ?? 1,
        }}
      />
      <LinearGradient
        testID="tab-bar-adaptive-shade"
        pointerEvents="none"
        colors={theme.tabBar.adaptiveShade}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
      />
      {children}
    </View>
  );
}

/**
 * A faint cool lift for Liquid Glass only. The adaptive fallback carries its own
 * shade inside `AdaptiveSurface` and takes no decorative overlay on top of it.
 */
function FrostLift({ color }: { color: string }) {
  return (
    <View
      testID="tab-bar-frost-lift"
      pointerEvents="none"
      style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: color }}
    />
  );
}

function TabButton({
  item,
  active,
  iconSize,
  labelSize,
  inactiveColor,
  badge = null,
  onPress,
  android = false,
  onDockPressIn,
  onDockPressOut,
}: {
  item: { route: string; label: string; Icon: typeof Home };
  active: boolean;
  iconSize: number;
  labelSize: number;
  inactiveColor: string;
  /** Pre-formatted by `formatBadgeCount`; null draws nothing. */
  badge?: string | null;
  onPress: () => void;
  android?: boolean;
  onDockPressIn?: () => void;
  onDockPressOut?: () => void;
}) {
  const theme = useAppTheme();
  const Icon = item.Icon;
  const color = active ? theme.colors.primary : inactiveColor;
  const progress = useSpringState(active);
  const press = usePressMotion(false, { scale: android ? ANDROID_PRESS_SCALE : CONTROL_PRESS_SCALE });
  const iconScale = progress?.interpolate({
    inputRange: [0, 1],
    outputRange: [1, android ? 1 : appTheme.motion.scale.selected],
  });

  return (
    <Pressable
      accessibilityRole="tab"
      // The oval is a visual-only signal unless the label says it too: a
      // VoiceOver user hears "Alerts" and learns nothing about the badge.
      accessibilityLabel={badge ? `${item.label}, ${badge} unread` : item.label}
      accessibilityState={{ selected: active }}
      onPress={() => {
        haptic.select();
        onPress();
      }}
      onPressIn={() => { if (android) onDockPressIn?.(); else press.onPressIn(); }}
      onPressOut={() => { if (android) onDockPressOut?.(); else press.onPressOut(); }}
      style={({ pressed }) => ({
        position: 'relative',
        flex: 1,
        minWidth: 0,
        minHeight: android ? 50 : 52,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: appTheme.radii.pill,
        // The Android content presses as one unit inside the selection capsule.
        backgroundColor: pressed && !android ? theme.colors.surfaceStrong : 'transparent',
      })}
    >
      {/* A sibling of the content column, not a child of the scaled icon
          wrapper: inside it the badge grew with the selected-state spring, and
          its percentage offset resolved against the whole tab slot rather than
          the 22pt icon, which parked the oval between two tabs. */}
      {badge ? <TabBadge value={badge} iconSize={iconSize} /> : null}
      <AnimatedView style={[{ alignItems: 'center', gap: android ? 2 : 3, ...(android ? { width: '100%' as const, paddingVertical: 4 } : {}) }, press.animatedStyle]}>
        <AnimatedView style={{
          ...(android ? { width: 40, height: 26, alignItems: 'center', justifyContent: 'center' } as const : {}),
          transform: [{ scale: iconScale ?? 1 }],
        }}>
          <AnimatedView>
            <Icon size={iconSize} color={color} fill={android && active ? theme.colors.navigationIconFill : 'none'} fillOpacity={0.45} />
          </AnimatedView>
        </AnimatedView>
        {/* Capped scaling: the bar is a fixed-height row of five slots around a
            raised centre button, so unbounded Dynamic Type ran the labels into
            it. They still grow for legibility, just not past what the slot can
            hold — the icon above carries the meaning at extreme sizes. */}
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit={!android}
          minimumFontScale={android ? 1 : 0.76}
          maxFontSizeMultiplier={1.4}
          style={{ color, fontSize: labelSize, ...(android ? { lineHeight: 14 } : {}), fontWeight: android ? '600' : active ? '700' : '500' }}
        >
          {item.label}
        </Text>
      </AnimatedView>
    </Pressable>
  );
}
