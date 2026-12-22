/**
 * iOS: a ••• button that opens a SwiftUI `Menu`. From iOS 26 the menu grows out
 * of the button and shrinks back into it, and every frame of that is the
 * system's. `lib/native-menu.ts` explains the arrangement; Android's dropdown
 * is `native-menu.android.tsx`.
 *
 * A button with words of its own (`trigger="button"`) stays the app's: its size
 * follows its words and the text size, which SwiftUI could tell React Native
 * only after a layout of its own. The `Menu` lies over it with a clear label.
 */
import { StyleSheet, View } from 'react-native';

import type { NativeMenuProps, NativeMenuTrigger } from '@/components/native-menu-types';
import { useResolvedColorScheme } from '@/lib/appearance';
import { compactNativeMenu, hasNativeMenuItems, type NativeMenuAction } from '@/lib/native-menu';
import { isNativeMenuAvailable } from '@/lib/native-menu-available';
import { nativeMenuTriggerTouchProps } from '@/lib/native-menu-trigger';

export type { NativeMenuProps, NativeMenuTrigger } from '@/components/native-menu-types';

type SwiftUIModules = {
  ui: typeof import('@expo/ui/swift-ui');
  modifiers: typeof import('@expo/ui/swift-ui/modifiers');
};

let swiftUI: SwiftUIModules | undefined;

/**
 * Required on first use rather than imported: the package requires its native
 * views as it loads, and a binary without them must never evaluate it.
 */
function loadSwiftUI(): SwiftUIModules {
  swiftUI ??= {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    ui: require('@expo/ui/swift-ui') as typeof import('@expo/ui/swift-ui'),
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    modifiers: require('@expo/ui/swift-ui/modifiers') as typeof import('@expo/ui/swift-ui/modifiers'),
  };
  return swiftUI;
}

/** The press a button under a menu is given: the menu over it takes the touch. */
const pressedByTheMenu = () => undefined;

export function NativeMenu(props: NativeMenuProps) {
  if (!isNativeMenuAvailable() || !hasNativeMenuItems(props.model)) {
    return <View style={props.style}>{props.renderButton(props.onFallbackPress)}</View>;
  }
  if (props.disabled) return <View style={props.style}>{props.renderButton(pressedByTheMenu)}</View>;
  return <SwiftUIMenu {...props} />;
}

function SwiftUIMenu({ accessibilityHint, accessibilityLabel, model, renderButton, style, trigger }: NativeMenuProps) {
  // A menu is app UI: it follows the app's scheme even from the reel, which
  // stays dark (see `AppSchemeScope`). The glyph keeps the colour it is given.
  const scheme = useResolvedColorScheme();
  const { ui, modifiers } = loadSwiftUI();
  const { Button, ControlGroup, Host, Image, Menu, Rectangle, Section, Toggle } = ui;
  const menu = compactNativeMenu(model);

  // Rows are drawn from props only. A subtitle needs a label built from child
  // texts, and SwiftUI filled those in only after the menu had opened (about a
  // second later on the simulator, 2026-09-27), so the rows grew under the
  // finger. `subtitle` is left to Android and the fallback sheet.
  const renderAction = (action: NativeMenuAction) => {
    const choose = () => action.onSelect();
    const actionModifiers = action.disabled ? [modifiers.disabled(true)] : undefined;
    if (action.checked !== undefined) {
      // A pick-one row: a toggle is what draws the leading checkmark.
      return (
        <Toggle key={action.id} label={action.label} isOn={action.checked} onIsOnChange={choose} modifiers={actionModifiers} />
      );
    }
    return (
      <Button
        key={action.id}
        label={action.label}
        systemImage={action.systemImage as never}
        role={action.destructive ? 'destructive' : undefined}
        onPress={choose}
        modifiers={actionModifiers}
      />
    );
  };

  const menuModifiers = [
    // The default style tints the label with the accent colour, over the
    // glyph's own; plain keeps the glyph's colour and the system's press
    // dimming.
    modifiers.buttonStyle('plain'),
    modifiers.accessibilityLabel(accessibilityLabel),
    ...(accessibilityHint ? [modifiers.accessibilityHint(accessibilityHint)] : []),
  ];
  const rows = (
    <>
      {menu.quickActions.length ? (
        <ControlGroup>{menu.quickActions.map(renderAction)}</ControlGroup>
      ) : null}
      {menu.sections.map((section) => (
        <Section key={section.id} title={section.title}>
          {section.items.map((item) => (item.kind === 'submenu' ? (
            <Menu
              key={item.id}
              label={item.label}
              systemImage={item.systemImage}
              modifiers={item.disabled ? [modifiers.disabled(true)] : undefined}
            >
              {item.items.map(renderAction)}
            </Menu>
          ) : renderAction(item)))}
        </Section>
      ))}
    </>
  );

  if (trigger === 'button') {
    return (
      <View style={style} {...nativeMenuTriggerTouchProps}>
        {/* Seen, and nothing else: the menu over it takes the touch, and is
            what VoiceOver reads. */}
        <View pointerEvents="none" accessibilityElementsHidden>
          {renderButton(pressedByTheMenu)}
        </View>
        <Host colorScheme={scheme} ignoreSafeArea="all" style={StyleSheet.absoluteFill}>
          <Menu
            label={(
              <Rectangle
                modifiers={[
                  modifiers.foregroundStyle('transparent'),
                  modifiers.frame({ maxWidth: Infinity, maxHeight: Infinity }),
                  // A clear shape takes no touch without this.
                  modifiers.contentShape(modifiers.shapes.rectangle()),
                ]}
              />
            )}
            modifiers={menuModifiers}
          >
            {rows}
          </Menu>
        </Host>
      </View>
    );
  }

  const slop = trigger.hitSlop ?? 0;
  return (
    // The ••• owns the tap that opens the menu, so the card under it does not
    // open as well; the tap that closes the menu is UIKit's
    // (`lib/native-menu-trigger.ts`).
    <View style={style} {...nativeMenuTriggerTouchProps}>
      <Host
        colorScheme={scheme}
        // The button lies where React Native puts it; the screen's safe area is
        // already in that. Left to the hosting controller, a ••• laid out below
        // a list's fold took the home indicator's 34 pt inset and kept it once
        // scrolled up: centred in what was left, it sat 17 pt above its row on
        // every card that scrolled in (iPhone 17 Pro simulator, 2026-11-03).
        ignoreSafeArea="all"
        style={{ width: trigger.width + slop * 2, height: trigger.height + slop * 2, margin: -slop }}
      >
        <Menu
          label={(
            // Size and colour go in as props: the view applies its own right on
            // the symbol, inside any modifier, so a `font` or `foregroundStyle`
            // modifier would lose to them.
            <Image
              systemName="ellipsis"
              size={trigger.iconSize}
              color={trigger.iconColor}
              modifiers={triggerModifiers(modifiers, trigger)}
            />
          )}
          modifiers={menuModifiers}
        >
          {rows}
        </Menu>
      </Host>
    </View>
  );
}

function triggerModifiers(modifiers: SwiftUIModules['modifiers'], trigger: NativeMenuTrigger) {
  const circle = trigger.circle;
  return [
    ...(trigger.vertical ? [modifiers.rotationEffect(90)] : []),
    ...(trigger.shadowColor ? [modifiers.shadow({ radius: 2, y: 1, color: trigger.shadowColor })] : []),
    ...(circle?.ring
      // The ring is a second circle a point larger behind the fill: SwiftUI's
      // `border` strokes the square frame, not the circle.
      ? [
        modifiers.frame({ width: trigger.width - 2, height: trigger.height - 2 }),
        modifiers.background(circle.fill, modifiers.shapes.circle()),
        modifiers.padding({ all: 1 }),
        modifiers.background(circle.ring, modifiers.shapes.circle()),
      ]
      : [
        modifiers.frame({
          width: trigger.width,
          height: trigger.height,
          alignment: trigger.alignment === 'trailing' ? 'trailing' : 'center',
        }),
        ...(circle ? [modifiers.background(circle.fill, modifiers.shapes.circle())] : []),
      ]),
    ...(trigger.hitSlop ? [modifiers.padding({ all: trigger.hitSlop })] : []),
    // The whole box takes the tap, slop included, as the React Native button's
    // did — not just the three dots.
    modifiers.contentShape(modifiers.shapes.rectangle()),
  ];
}
