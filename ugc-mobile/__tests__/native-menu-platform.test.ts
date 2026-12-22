import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { nativeMenuTriggerTouchProps } from '../lib/native-menu-trigger';

const mobileRoot = path.resolve(__dirname, '..');
const read = (relative: string) => readFileSync(path.join(mobileRoot, relative), 'utf8');

describe('the ••• of an iOS menu', () => {
  it('owns the tap that opens its menu, and gives a moving scroll view the touch', () => {
    expect(nativeMenuTriggerTouchProps.onStartShouldSetResponder?.({} as never)).toBe(true);
    expect(nativeMenuTriggerTouchProps.onResponderTerminationRequest?.({} as never)).toBe(true);
  });
});

describe('the iOS menu', () => {
  const ios = read('components/native-menu.ios.tsx');

  it('wraps its ••• in the view that owns the tap, so the card under it does not open too', () => {
    expect(ios).toMatch(/<View style=\{style\} \{\.\.\.nativeMenuTriggerTouchProps\}>\s*<Host\b/);
  });

  // With SDK 58 UIKit keeps the tap that closes a menu, and nothing tells the
  // app that a menu has closed: the shield that claimed "the next touch" after
  // an opening swallowed the next tap instead, so the reel's Back beside
  // Details did nothing the first time (iPhone 17 Pro iOS 26.4, iPad Air,
  // iPhone Duo iOS 27.2; logged 2026-12-11). `lib/native-menu-trigger.ts` has
  // the record; log the closing tap at the root before guarding it again.
  it('leaves the tap that closes it to UIKit: nothing claims the next touch', () => {
    const layout = read('app/_layout.tsx');
    expect(layout).not.toMatch(/nativeMenu\w*Guard|onStartShouldSetResponderCapture/);
    expect(ios).not.toMatch(/[Ss]hield/);
    expect(Object.keys(nativeMenuTriggerTouchProps).sort()).toEqual([
      'onResponderTerminationRequest',
      'onStartShouldSetResponder',
    ]);
  });

  it('draws rows from props, never from child texts that fill in after it opens', () => {
    expect(ios).toContain('label={action.label}');
    expect(ios).not.toMatch(/<Text>\{action\.(label|subtitle)\}<\/Text>/);
  });

  it("keeps the trigger's own colour and size", () => {
    expect(ios).toContain("modifiers.buttonStyle('plain')");
    expect(ios).toMatch(/size=\{trigger\.iconSize\}\s*color=\{trigger\.iconColor\}/);
  });

  it('sits where React Native puts it, wherever in a list it was first laid out', () => {
    // A host laid out below a list's fold kept the home indicator's inset and
    // drew its ••• 17 pt above the row once scrolled up (2026-11-03).
    expect(ios).toMatch(/<Host\b[^>]*ignoreSafeArea="all"/);
  });

  // A chip that shows the value its menu picks (Anime Studio's "10 s · 480p"):
  // its width follows its words and the text size, so React Native draws it.
  it('lies clear over a button with words of its own, and is all of it that answers', () => {
    const covered = ios.slice(ios.indexOf("if (trigger === 'button')"), ios.indexOf('const slop ='));
    expect(covered).toMatch(/<View style=\{style\} \{\.\.\.nativeMenuTriggerTouchProps\}>/);
    // One button to a finger and to VoiceOver: the app's own is only seen.
    expect(covered).toMatch(/<View pointerEvents="none" accessibilityElementsHidden>\s*\{renderButton\(pressedByTheMenu\)\}/);
    expect(covered).toMatch(/<Host\b[^>]*ignoreSafeArea="all" style=\{StyleSheet\.absoluteFill\}/);
    // A clear shape takes no touch in SwiftUI unless its shape is given to it.
    expect(covered).toContain("modifiers.foregroundStyle('transparent')");
    expect(covered).toContain('modifiers.contentShape(modifiers.shapes.rectangle())');
  });

  it('opens nothing from a button its screen has disabled', () => {
    expect(ios).toMatch(/if \(props\.disabled\) return <View style=\{props\.style\}>\{props\.renderButton\(pressedByTheMenu\)\}<\/View>;/);
  });

  it('never evaluates Expo UI in a binary without it', () => {
    expect(ios).toMatch(/if \(!isNativeMenuAvailable\(\) \|\| !hasNativeMenuItems\(props\.model\)\)/);
    expect(ios).not.toMatch(/^import .*'@expo\/ui/m);
    expect(read('components/native-menu.android.tsx')).not.toMatch(/^import .*'@expo\/ui/m);
  });
});

describe('the Android menu', () => {
  const android = read('components/native-menu.android.tsx');
  const surface = read('components/anchored-menu.tsx');

  // The app draws it, so it reaches every build over the air: nothing in it
  // may wait on a native module the way the Material dropdown did.
  it("is the app's own, with no Expo UI and no availability check behind it", () => {
    expect(android).toContain('<AnchoredMenu');
    expect(`${android}\n${surface}`).not.toMatch(/(from|require\()\s*['"]@expo\/ui/);
    expect(android).not.toContain('isNativeMenuAvailable');
  });

  it('is mounted only while it is open or leaving, so a feed of cards pays nothing for it', () => {
    expect(android).toMatch(/\{anchor \? \(\s*<AnchoredMenu/);
  });

  // The press measures this view. Android drops a view that only lays out its
  // children, and a dropped view measures as nothing.
  it('grows from a button it can measure, and opens the sheet when it cannot', () => {
    expect(android).toMatch(/<View ref=\{buttonRef\} collapsable=\{false\}/);
    expect(android.match(/props\.onFallbackPress\(\)/g)?.length).toBe(2);
  });

  // A Modal is another window on Android, above the overlay host: a menu
  // hosted there would open behind the screen that asked for it.
  it('is hosted in the app window, not in a Modal', () => {
    expect(`${android}\n${surface}`).not.toContain('<Modal');
    expect(surface).toMatch(/<Overlay visible>\s*\{\/\*[^]*?\*\/\}\s*<AppSchemeScope>\s*<MenuSurface/);
  });
});
