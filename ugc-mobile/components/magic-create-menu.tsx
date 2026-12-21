import { ChevronRight, Clapperboard, FilePlus2, Sparkles } from 'lucide-react-native';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type React from 'react';
import {
  Animated,
  BackHandler,
  Modal,
  type ModalProps,
  Pressable,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SheetGrabber, useSheetDismissDrag } from '@/components/sheet-chrome';
import { IconButton } from '@/components/ui';
import { placeMenuBeside, type MenuRect } from '@/lib/anchored-menu-layout';
import {
  CREATE_MENU_ACTIONS,
  CREATE_MENU_ANIME_STUDIO,
  createMenuSheetFrame,
  type CreateMenuAction,
  type CreateMenuActionId,
} from '@/lib/create-menu-view-model';
import { CloseGlyph } from '@/lib/platform-glyphs';
import { useReducedMotion } from '@/lib/motion';
import { resolvedBottomInset } from '@/lib/safe-area';
import { useSideInsets } from '@/lib/side-insets-context';
import { hexWithAlpha } from '@/lib/eased-fade';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';

// Sheet motion. The panel travels its own measured height so it reads as a sheet arriving from
// the screen edge instead of a box blinking into place, and the two directions use opposite
// curves: entering decelerates into rest, leaving accelerates away.
const SHEET_ENTER_DURATION = 300;
const SHEET_EXIT_DURATION = 220;
// Keeps the panel's drop shadow past the screen edge while it is closed.
const SHEET_HIDDEN_SLOP = 24;
// Written out rather than imported from react-native's `Easing` so the focused component tests,
// whose react-native mock only exposes the primitives this file renders, keep working.
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
const easeInCubic = (t: number) => t * t * t;
const IS_TEST_ENVIRONMENT = typeof process !== 'undefined' && process.env.NODE_ENV === 'test';
const FallbackModal = ({ children, visible }: ModalProps) => (
  visible ? <>{children}</> : null
);
const AnimatedView = (IS_TEST_ENVIRONMENT ? View : Animated.View) as typeof Animated.View;
const ModalSurface: React.ComponentType<ModalProps> = IS_TEST_ENVIRONMENT ? FallbackModal : Modal;

// The menu beside the rail or the sidebar. The web's width for the same panel
// hung from its Create button (`.app-shell-create-menu` from 768px, 22.5rem).
const POPOVER_WIDTH = 360;
// From the navigation's edge and the window's: the navigation stays in view.
const POPOVER_MARGIN = appTheme.spacing.compact;
// Where the panel waits, out of sight, until it has been measured, so its first
// frame on screen is already in its place.
const POPOVER_UNPLACED_LEFT = -10000;
const POPOVER_FADE_MS = 120;
const ABSOLUTE_FILL = { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 } as const;

/**
 * Where the menu opens beside the rail or the sidebar: at the Create control,
 * both boxes read in the window as the control was pressed.
 */
export interface CreateMenuBeside {
  /** The Create control's box. */
  anchor: MenuRect;
  /** Where the navigation ends, in the same space: the menu opens beside it, never over it. */
  edge: number;
}

export type CreateMenuPopoverMotion =
  | { kind: 'spring'; stiffness: number; damping: number; mass: number }
  | { kind: 'timing' | 'fade'; duration: number };

/**
 * How the menu beside the navigation comes and goes: it grows out of the
 * Create control on the spring of the app's other menus (`anchored-menu.tsx`)
 * and leaves faster than it came, since the choice is made and the screen is
 * what the eye wants next. Under Reduce Motion it fades in place.
 */
export function createMenuPopoverMotion({
  opening,
  reducedMotion,
}: {
  opening: boolean;
  reducedMotion: boolean;
}): CreateMenuPopoverMotion {
  if (reducedMotion) return { kind: 'fade', duration: POPOVER_FADE_MS };
  return opening
    ? { kind: 'spring', ...appTheme.motion.spring.menu }
    : { kind: 'timing', duration: appTheme.motion.duration.menuExit };
}

/**
 * Create or publish. On the dock, a sheet from the foot of the window. Beside
 * the rail or the sidebar, the same panel as a menu at the Create control,
 * beside the navigation (`beside`), as the web hangs it from its Create button
 * from 768px. One Modal host for both: a fold with the menu open keeps it open
 * and changes only its form.
 */
export function MagicCreateMenu({
  visible,
  chosen = null,
  onClose,
  onAction,
  horizontalInset = 0,
  bottomInset = 0,
  beside = null,
}: {
  visible: boolean;
  /**
   * The tile whose screen is being built under the menu, drawn as pressed
   * until the menu leaves over it (`lib/menu-handoff.ts`).
   */
  chosen?: CreateMenuActionId | null;
  onClose: () => void;
  onAction: (id: CreateMenuActionId) => void;
  horizontalInset?: number;
  bottomInset?: number;
  /** The Create control beside the window the menu opens at; null for the sheet. */
  beside?: CreateMenuBeside | null;
}) {
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const safeBottom = Math.max(resolvedBottomInset(insets.bottom), bottomInset);
  const sides = useSideInsets();
  // Clear of the window's side insets and centred in the room between them (W8).
  const panelFrame = createMenuSheetFrame(width, sides, horizontalInset);
  const panelWidth = panelFrame.width;
  const actionWidth = Math.max(116, (panelWidth - 52) / 2);
  const reduceMotionEnabled = useReducedMotion();
  // The sheet, wherever no Create control beside the window is known.
  const sheetVisible = visible && beside === null;
  const drag = useSheetDismissDrag({ onDismiss: onClose, visible: sheetVisible });
  const [rendered, setRendered] = useState(sheetVisible);
  const [sheetHeight, setSheetHeight] = useState(0);
  const progress = useRef(createAnimatedValue(sheetVisible ? 1 : 0)).current;
  // The slide distance is only known once the panel has been laid out, so opening waits for the
  // first measurement. Without it the sheet would animate from a 0px offset and appear in place.
  const measured = sheetHeight > 0;

  useEffect(() => {
    if (sheetVisible) setRendered(true);
  }, [sheetVisible]);

  useEffect(() => {
    if (!rendered) return;
    if (sheetVisible && !measured) return;

    animateProgress(progress, sheetVisible ? 1 : 0, reduceMotionEnabled, () => {
      if (!sheetVisible) setRendered(false);
    });
  }, [measured, progress, reduceMotionEnabled, rendered, sheetVisible]);

  // The menu beside the navigation, kept while it leaves so that its exit
  // plays where it opened.
  const popoverVisible = visible && beside !== null;
  const [popover, setPopover] = useState<CreateMenuBeside | null>(popoverVisible ? beside : null);
  useEffect(() => {
    if (popoverVisible) setPopover(beside);
  }, [beside, popoverVisible]);

  useEffect(() => {
    if (IS_TEST_ENVIRONMENT || !visible || !BackHandler.addEventListener) return;

    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });

    return () => subscription.remove();
  }, [onClose, visible]);

  // The scrim reaches full strength by the time the panel is 60% of the way in, so the sheet
  // settles onto an already-dimmed screen rather than darkening the world as it arrives.
  const entryBackdropOpacity = progress
    ? progress.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0, 0.72 * theme.dim.scale, 0.72 * theme.dim.scale] })
    : 0.72 * theme.dim.scale;
  // The scrim also thins as the sheet is dragged away, so a pull reads as the
  // world coming back rather than a panel sliding over a scrim that stays put.
  const backdropOpacity = progress && drag.backdropOpacity
    ? Animated.multiply(entryBackdropOpacity, drag.backdropOpacity)
    : entryBackdropOpacity;
  // No cross-fade: the travel carries the entrance on its own, and fading a moving panel reads
  // as smearing. Opacity is only used to hold the sheet back for the frame before it is measured.
  const sheetOpacity = progress ? (measured ? 1 : 0) : 1;
  // The drag rides on top of the entry travel, added into the same transform
  // entry: two translateY entries would put a JS-driven value beside a
  // native-driven one on the same view.
  const entryTranslateY = progress
    ? progress.interpolate({ inputRange: [0, 1], outputRange: [sheetHeight + SHEET_HIDDEN_SLOP, 0] })
    : 0;
  const sheetTranslateY = progress && drag.translateY
    ? Animated.add(entryTranslateY, drag.translateY)
    : entryTranslateY;

  return (
    <ModalSurface
      visible={rendered || popover !== null}
      transparent
      animationType="none"
      presentationStyle="overFullScreen"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      {rendered ? (
      <View
        pointerEvents={sheetVisible ? 'auto' : 'none'}
        style={{ flex: 1, justifyContent: 'flex-end' }}
      >
        <AnimatedView
          importantForAccessibility="no-hide-descendants"
          style={{
            position: 'absolute',
            inset: 0,
            opacity: backdropOpacity,
            backgroundColor: theme.dim.color,
          }}
        >
          <Pressable accessible={false} onPress={onClose} style={{ flex: 1 }} />
        </AnimatedView>

        <AnimatedView
          {...drag.contentPanHandlers}
          accessibilityViewIsModal
          importantForAccessibility="yes"
          onLayout={(event) => {
            const nextHeight = event.nativeEvent.layout.height;
            // Ignore sub-pixel churn so a re-layout cannot restart the slide mid-animation.
            setSheetHeight((current) => (Math.abs(current - nextHeight) > 1 ? nextHeight : current));
          }}
          style={{
            ...panelFrame,
            alignSelf: 'center',
            overflow: 'hidden',
            borderTopLeftRadius: appTheme.radii.xl,
            borderTopRightRadius: appTheme.radii.xl,
            borderCurve: 'continuous',
            borderWidth: 1,
            borderBottomWidth: 0,
            borderColor: theme.colors.border,
            paddingTop: 4,
            paddingHorizontal: 20,
            paddingBottom: safeBottom + 16,
            backgroundColor: theme.colors.panel,
            opacity: sheetOpacity,
            transform: [{ translateY: sheetTranslateY }],
            boxShadow: theme.shadow.sheet.boxShadow,
          }}
        >
          <SheetGrabber drag={drag} />

          <CreateMenuHeading onClose={onClose} />
          <CreateMenuChoices chosen={chosen} tileWidth={actionWidth} onAction={onAction} />
        </AnimatedView>
      </View>
      ) : null}
      {popover ? (
        <CreateMenuPopover
          beside={popover}
          visible={popoverVisible}
          chosen={chosen}
          onClose={onClose}
          onAction={onAction}
          onExited={() => setPopover(null)}
        />
      ) : null}
    </ModalSurface>
  );
}

/** The menu's title and its close button, then what it is for: the same words in both forms. */
function CreateMenuHeading({ onClose }: { onClose: () => void }) {
  const theme = useAppTheme();
  return (
    <>
      <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            accessibilityRole="header"
            accessibilityLiveRegion="polite"
            style={{ color: theme.colors.text, fontSize: 22, lineHeight: 28, fontWeight: '800' }}
          >
            Create or publish
          </Text>
        </View>
        <CloseMenuButton onPress={onClose} />
      </View>

      <Text style={{ marginTop: 4, color: theme.colors.muted, fontSize: 14, lineHeight: 20 }}>
        Start with AI, or share work you already have.
      </Text>
    </>
  );
}

/**
 * Generate and Post, side by side, then Anime Studio as a row as wide as the
 * two: the same in both forms.
 */
function CreateMenuChoices({
  chosen,
  tileWidth,
  onAction,
}: {
  chosen: CreateMenuActionId | null;
  tileWidth: number;
  onAction: (id: CreateMenuActionId) => void;
}) {
  return (
    <View style={{ marginTop: 20, gap: 12 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 12 }}>
        {CREATE_MENU_ACTIONS.map((action) => (
          <MenuActionButton
            key={action.id}
            action={action}
            chosen={chosen === action.id}
            width={tileWidth}
            onPress={() => onAction(action.id)}
          />
        ))}
      </View>
      <MenuToolRow
        action={CREATE_MENU_ANIME_STUDIO}
        chosen={chosen === CREATE_MENU_ANIME_STUDIO.id}
        width={tileWidth * 2 + 12}
        onPress={() => onAction(CREATE_MENU_ANIME_STUDIO.id)}
      />
    </View>
  );
}

/** A tool opened by its name: its icon, its name and what it does, and the way in. */
function MenuToolRow({
  action,
  chosen,
  width,
  onPress,
}: {
  action: CreateMenuAction;
  chosen: boolean;
  width: number;
  onPress: () => void;
}) {
  const theme = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={action.label}
      accessibilityHint={action.body}
      onPress={onPress}
      style={({ pressed }) => {
        // Held as pressed while the screen it opens is built under the menu, as the tiles are.
        const held = pressed || chosen;
        return {
          width,
          alignSelf: 'center',
          minHeight: 72,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 14,
          borderRadius: appTheme.radii.lg,
          borderCurve: 'continuous',
          borderWidth: 1,
          borderColor: theme.colors.border,
          paddingHorizontal: 16,
          paddingVertical: 12,
          backgroundColor: held ? theme.colors.surfaceStrong : theme.colors.panelSoft,
          opacity: held ? appTheme.opacity.pressed : 1,
        };
      }}
    >
      <View
        style={{
          width: 48,
          height: 48,
          borderRadius: appTheme.radii.pill,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: theme.colors.surfaceStrong,
        }}
      >
        <Clapperboard size={appTheme.icon.feature} color={theme.colors.text} />
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.7}
          maxFontSizeMultiplier={appTheme.typeScale.control}
          style={{ color: theme.colors.text, fontSize: 17, lineHeight: 22, fontWeight: '800' }}
        >
          {action.label}
        </Text>
        <Text numberOfLines={2} style={{ color: theme.colors.muted, fontSize: 12, lineHeight: 17, fontWeight: '600' }}>
          {action.body}
        </Text>
      </View>
      <ChevronRight size={appTheme.icon.sm} color={theme.colors.muted} />
    </Pressable>
  );
}

/**
 * The menu beside the rail or the sidebar: the sheet's panel, opened at the
 * Create control (`placeMenuBeside`, `lib/anchored-menu-layout.ts`), as the
 * web's create menu hangs from its Create button from 768px.
 * - **Its place.** Beside the navigation, never over it, its top level with
 *   the control's, inside the window less its system bars.
 * - **Its motion.** Scale and opacity only, on the native driver, grown from
 *   the control (`createMenuPopoverMotion`). It leaves faster than it comes.
 * - **The way out.** No scrim: it covers a corner of the window and dims none
 *   of it. A touch outside closes it as the finger lands and reaches nothing
 *   below, and so do its close button and Android's back key (the Modal's).
 */
function CreateMenuPopover({
  beside,
  visible,
  chosen,
  onClose,
  onAction,
  onExited,
}: {
  beside: CreateMenuBeside;
  visible: boolean;
  chosen: CreateMenuActionId | null;
  onClose: () => void;
  onAction: (id: CreateMenuActionId) => void;
  onExited: () => void;
}) {
  const theme = useAppTheme();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const layerRef = useRef<View>(null);
  const panelRef = useRef<View>(null);
  const [frame, setFrame] = useState<MenuRect | null>(null);
  const [panelSize, setPanelSize] = useState<{ width: number; height: number } | null>(null);
  // Driven by the native driver from its first value (mobile-runtime.md).
  const [progress] = useState(() => createAnimatedValue(0, { useNativeDriver: true }));
  const onExitedRef = useRef(onExited);
  onExitedRef.current = onExited;

  // The window stands in for the layer until the layer has been measured.
  const area = frame ?? { x: 0, y: 0, width: window.width, height: window.height };
  const bounds = {
    left: beside.edge - area.x + POPOVER_MARGIN,
    top: insets.top + POPOVER_MARGIN,
    right: area.width - insets.right - POPOVER_MARGIN,
    bottom: area.height - insets.bottom - POPOVER_MARGIN,
  };
  const width = Math.max(0, Math.min(POPOVER_WIDTH, bounds.right - bounds.left));
  // Held to the room between the window's bars: on a phone held sideways (a
  // Galaxy S24 is 360pt tall) the menu with Anime Studio under its two tiles is
  // taller than that, so its choices scroll under the heading rather than
  // running off the window.
  const room = Math.max(0, bounds.bottom - bounds.top);
  const placement = frame && panelSize
    ? placeMenuBeside({
      // The control was measured in the window and the panel is placed in this
      // layer: the same space wherever the layer fills the window, and still
      // right where the window is read from below its status bar (Android).
      anchor: { ...beside.anchor, x: beside.anchor.x - frame.x, y: beside.anchor.y - frame.y },
      panel: panelSize,
      bounds,
    })
    : null;
  const placed = placement !== null;

  const readFrame = () => {
    layerRef.current?.measureInWindow?.((x, y, layerWidth, layerHeight) => {
      if (!(layerWidth > 0 && layerHeight > 0)) return;
      setFrame((current) => (
        current && current.x === x && current.y === y && current.width === layerWidth && current.height === layerHeight
          ? current
          : { x, y, width: layerWidth, height: layerHeight }
      ));
    });
  };
  const keepPanelSize = (panelWidth: number, panelHeight: number) => {
    if (!(panelWidth > 0 && panelHeight > 0)) return;
    setPanelSize((current) => (
      current && current.width === panelWidth && current.height === panelHeight
        ? current
        : { width: panelWidth, height: panelHeight }
    ));
  };

  // Both boxes are read as the menu is committed, so the first frame that
  // holds the panel already has it in place; the layout events repeat the
  // reading where a commit cannot be measured, and whenever a box changes.
  useLayoutEffect(() => {
    readFrame();
    panelRef.current?.measure?.((_x, _y, panelWidth, panelHeight) => keepPanelSize(panelWidth, panelHeight));
    // Once, at mount: later changes arrive as layout events.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!visible) {
      if (!placed || !progress || !Animated?.timing) {
        // Never drawn, or nothing to animate: there is no exit to play.
        onExitedRef.current();
        return;
      }
      const motion = createMenuPopoverMotion({ opening: false, reducedMotion });
      const exit = Animated.timing(progress, {
        toValue: 0,
        duration: motion.kind === 'spring' ? appTheme.motion.duration.menuExit : motion.duration,
        easing: easeOutCubic,
        useNativeDriver: true,
      });
      exit.start(({ finished }) => {
        if (finished) onExitedRef.current();
      });
      return () => exit.stop();
    }
    if (!placed || !progress || !Animated?.timing) return;
    const motion = createMenuPopoverMotion({ opening: true, reducedMotion });
    const entrance = motion.kind === 'spring'
      ? Animated.spring(progress, {
        toValue: 1,
        useNativeDriver: true,
        stiffness: motion.stiffness,
        damping: motion.damping,
        mass: motion.mass,
      })
      : Animated.timing(progress, { toValue: 1, duration: motion.duration, easing: easeOutCubic, useNativeDriver: true });
    entrance.start();
    return () => entrance.stop();
  }, [placed, progress, reducedMotion, visible]);

  // One node each for as long as the menu lives: a node made again by a render
  // has to be connected again on the native side, and the entrance does not
  // wait for that.
  const scale = useMemo(() => progress?.interpolate({
    inputRange: [0, 1],
    outputRange: [appTheme.motion.scale.menuClosed, 1],
  }), [progress]);
  // Solid well before it reaches full size, so what grows is a panel and not a haze.
  const opacity = useMemo(() => progress?.interpolate({
    inputRange: [0, 0.5],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  }), [progress]);
  const motionStyle = !placed
    ? { opacity: 0 }
    : !progress || !scale || !opacity
      ? { opacity: 1 }
      : reducedMotion
        ? { opacity: progress }
        : { opacity, transform: [{ scale }] };

  return (
    <View
      ref={layerRef}
      testID="create-menu-layer"
      collapsable={false}
      // Answered once: while the exit plays a second tap must not choose again.
      pointerEvents={visible ? 'auto' : 'none'}
      onLayout={readFrame}
      style={ABSOLUTE_FILL}
    >
      {/* No scrim: the touch that closes it is taken as it lands, as a system
          menu takes it. Out of TalkBack's way, as the sheet's scrim is: the
          close button is the way out it reads. */}
      <View importantForAccessibility="no-hide-descendants" style={ABSOLUTE_FILL}>
        <Pressable accessible={false} onPressIn={onClose} style={{ flex: 1 }} />
      </View>
      <AnimatedView
        ref={panelRef}
        testID="create-menu-popover"
        accessibilityViewIsModal
        importantForAccessibility="yes"
        onLayout={(event) => keepPanelSize(event.nativeEvent.layout.width, event.nativeEvent.layout.height)}
        style={[
          {
            position: 'absolute',
            width,
            maxHeight: room,
            overflow: 'hidden',
            borderRadius: appTheme.radii.xl,
            borderCurve: 'continuous',
            borderWidth: 1,
            borderColor: theme.colors.border,
            paddingTop: 12,
            paddingHorizontal: 20,
            paddingBottom: 20,
            backgroundColor: theme.colors.panel,
          },
          theme.shadow.floating,
          placement
            ? {
              left: placement.left,
              top: placement.top,
              transformOrigin: [placement.origin.x, placement.origin.y, 0],
            }
            : { left: POPOVER_UNPLACED_LEFT, top: 0 },
          motionStyle,
        ]}
      >
        <CreateMenuHeading onClose={onClose} />
        <ScrollView testID="create-menu-popover-choices" style={{ flexShrink: 1 }} bounces={false} keyboardShouldPersistTaps="handled">
          <CreateMenuChoices chosen={chosen} tileWidth={Math.max(116, (width - 52) / 2)} onAction={onAction} />
        </ScrollView>
      </AnimatedView>
    </View>
  );
}

function CloseMenuButton({ onPress }: { onPress: () => void }) {
  return <IconButton icon={CloseGlyph} label="Close create menu" onPress={onPress} />;
}

function MenuActionButton({
  action,
  chosen,
  width,
  onPress,
}: {
  action: CreateMenuAction;
  chosen: boolean;
  width: number;
  onPress: () => void;
}) {
  const theme = useAppTheme();
  const isCreate = action.id === 'create';
  const Icon = isCreate ? Sparkles : FilePlus2;
  const foreground = isCreate ? theme.colors.onPrimary : theme.colors.text;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={action.label}
      accessibilityHint={action.body}
      onPress={onPress}
      style={({ pressed }) => {
        // Still pressed after the finger lifts, while the screen it opens is
        // being built under the menu: the tap shows as taken until the menu goes.
        const held = pressed || chosen;
        return {
          width,
          minHeight: 148,
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: 16,
          borderRadius: appTheme.radii.lg,
          borderCurve: 'continuous',
          borderWidth: 1,
          borderColor: isCreate ? theme.colors.primaryFill : theme.colors.border,
          padding: 16,
          backgroundColor: isCreate
            ? (held ? theme.colors.primaryFillPressed : theme.colors.primaryFill)
            : (held ? theme.colors.surfaceStrong : theme.colors.panelSoft),
          opacity: held ? appTheme.opacity.pressed : 1,
        };
      }}
    >
      <View
        style={{
          width: 48,
          height: 48,
          borderRadius: appTheme.radii.pill,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: isCreate ? hexWithAlpha(theme.colors.onPrimary, 0.12) : theme.colors.surfaceStrong,
        }}
      >
        <Icon size={appTheme.icon.feature} color={foreground} />
      </View>
      <View style={{ gap: 4 }}>
        {/* One line that shrinks to fit: the label is a single word in a tile of fixed width, and at
            large text sizes a word wider than the tile was broken in two ("Generat" over "e"). */}
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.7}
          maxFontSizeMultiplier={appTheme.typeScale.control}
          style={{ color: foreground, fontSize: 17, lineHeight: 22, fontWeight: '800' }}
        >
          {action.label}
        </Text>
        <Text numberOfLines={2} style={{ color: isCreate ? hexWithAlpha(theme.colors.onPrimary, 0.72) : theme.colors.muted, fontSize: 12, lineHeight: 17, fontWeight: '600' }}>
          {action.body}
        </Text>
      </View>
    </Pressable>
  );
}

function createAnimatedValue(initialValue: number, config?: { useNativeDriver: boolean }): Animated.Value | null {
  if (IS_TEST_ENVIRONMENT) return null;
  return config ? new Animated.Value(initialValue, config) : new Animated.Value(initialValue);
}

function animateProgress(
  progress: Animated.Value | null,
  toValue: number,
  reduceMotionEnabled: boolean,
  onComplete: () => void
) {
  if (!progress || !Animated?.timing || reduceMotionEnabled) {
    progress?.setValue(toValue);
    onComplete();
    return;
  }

  const opening = toValue === 1;

  progress.stopAnimation();
  Animated.timing(progress, {
    toValue,
    duration: opening ? SHEET_ENTER_DURATION : SHEET_EXIT_DURATION,
    easing: opening ? easeOutCubic : easeInCubic,
    useNativeDriver: true,
  }).start(({ finished }) => {
    if (finished) onComplete();
  });
}

