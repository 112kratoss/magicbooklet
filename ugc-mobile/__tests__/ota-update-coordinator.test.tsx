// Define React Native development globals for react-test-renderer.
(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { readFileSync } from 'node:fs';
import path from 'node:path';

import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** What the coordinator tells the gate about the screen in front; the gate's own rules are `use-ota-update-gate.test.tsx`'s. */
const harness = vi.hoisted(() => ({
  pathname: '/',
  os: 'ios',
  splash: false,
  splashListeners: new Set<() => void>(),
  gate: { promptVisible: false, promptCritical: false, updateNow: () => undefined, dismissPrompt: () => undefined },
  told: null as null | { atCalmPlace: boolean; covered: boolean },
}));

vi.mock('react-native', () => ({
  Platform: { get OS() { return harness.os; } },
  View: ({ children }: { children?: React.ReactNode }) => React.createElement('view', {}, children),
}));
vi.mock('expo-router', () => ({ usePathname: () => harness.pathname }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ api: {} }) }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));
vi.mock('@/lib/launch-splash', () => ({
  isLaunchSplashCovering: () => harness.splash,
  subscribeLaunchSplash: (listener: () => void) => {
    harness.splashListeners.add(listener);
    return () => harness.splashListeners.delete(listener);
  },
}));
vi.mock('@/lib/use-ota-update-gate', () => ({
  useOtaUpdateGate: (_api: unknown, place: { atCalmPlace: boolean; covered: boolean }) => {
    harness.told = place;
    return harness.gate;
  },
}));
vi.mock('@/components/update-ready-sheet', () => ({
  UpdateReadySheet: (props: Record<string, unknown>) => React.createElement('update-sheet', props),
}));

import { OtaUpdateCoordinator } from '../components/ota-update-coordinator';
import { Overlay, OverlayHost } from '../components/overlay-host';
import { setFirstOpenIntroShowing } from '../lib/first-open-intro';
import { holdUpdatePrompt, isUpdatePromptHeld } from '../lib/update-prompt-holds';

let tree: renderer.ReactTestRenderer | null = null;

function show(sheet: 'none' | 'comments' | 'update' = 'none') {
  const element = (
    <OverlayHost>
      <OtaUpdateCoordinator />
      <Overlay visible={sheet === 'comments'}>{null}</Overlay>
      <Overlay visible={sheet === 'update'} holdsUpdatePrompt={false}>{null}</Overlay>
    </OverlayHost>
  );
  act(() => {
    if (tree) tree.update(element);
    else tree = renderer.create(element);
  });
  return harness.told;
}

beforeEach(() => {
  harness.pathname = '/';
  harness.os = 'ios';
  harness.splash = false;
  harness.told = null;
});

afterEach(() => {
  act(() => {
    tree?.unmount();
    setFirstOpenIntroShowing(false);
  });
  tree = null;
});

describe('where the app is, as the update gate is told it', () => {
  it('is calm on Home and not on a creator', () => {
    expect(show()).toEqual({ atCalmPlace: true, covered: false });
    harness.pathname = '/creator';
    expect(show()).toEqual({ atCalmPlace: false, covered: false });
  });

  // Review of #1211: half a comment on Home was lost to Update now.
  it('is not calm while a hosted sheet is open over Home, and is again once it closes', () => {
    expect(show('comments')?.atCalmPlace).toBe(false);
    expect(show()?.atCalmPlace).toBe(true);
    // The update's own sheet does not send itself away.
    expect(show('update')?.atCalmPlace).toBe(true);
  });

  it('is not calm while anything holds the prompt, each hold released once', () => {
    show();
    const releases: Array<() => void> = [];
    act(() => { releases.push(holdUpdatePrompt(), holdUpdatePrompt()); });
    expect(harness.told?.atCalmPlace).toBe(false);
    act(() => { releases[0](); releases[0](); });
    expect(isUpdatePromptHeld()).toBe(true);
    act(() => { releases[1](); });
    expect(harness.told?.atCalmPlace).toBe(true);
  });

  it('is covered by the launch splash and by the first-open intro', () => {
    harness.splash = true;
    expect(show()?.covered).toBe(true);
    act(() => {
      harness.splash = false;
      harness.splashListeners.forEach((listener) => listener());
    });
    expect(harness.told?.covered).toBe(false);

    act(() => setFirstOpenIntroShowing(true));
    expect(harness.told?.covered).toBe(true);
    act(() => setFirstOpenIntroShowing(false));
    expect(harness.told?.covered).toBe(false);
  });

  it('is covered by the sign-in page on an iPhone, and not on Android', () => {
    harness.pathname = '/auth';
    expect(show()?.covered).toBe(true);
    harness.os = 'android';
    expect(show()?.covered).toBe(false);
  });
});

describe('the root layout', () => {
  const layout = readFileSync(path.resolve(__dirname, '..', 'app/_layout.tsx'), 'utf8');

  it('mounts the coordinator inside the overlay host its sheet is drawn in', () => {
    const at = layout.indexOf('<OtaUpdateCoordinator />');
    expect(at).toBeGreaterThan(layout.indexOf('<OverlayHost>'));
    expect(at).toBeLessThan(layout.indexOf('</OverlayHost>'));
  });

  it('presents no other screen above the app’s window on an iPhone', () => {
    // A new one belongs in IOS_PRESENTED_SCREENS (lib/app-update-policy.ts).
    const presented = [...layout.matchAll(/<Stack\.Screen\s+name="([^"]+)"([\s\S]*?)\/>/g)]
      .filter((screen) => /presentation: '(?:fullScreenModal|modal|formSheet|pageSheet)'/.test(screen[2]))
      .map((screen) => screen[1]);
    expect(presented).toEqual(['auth', 'join', 'edit-profile']);
  });
});
