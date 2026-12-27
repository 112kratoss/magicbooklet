import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { router } from 'expo-router';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { InstallOnboardingState } from '../lib/onboarding-state';

type MockProps = { children?: React.ReactNode } & Record<string, unknown>;

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const harness = vi.hoisted(() => ({
  api: {
    getProfile: vi.fn(),
    getWelcomeCredits: vi.fn(),
    updateOnboardingState: vi.fn(),
    validateProfile: vi.fn(),
    updateProfile: vi.fn(),
    claimWelcomeCredits: vi.fn(),
  },
  user: {
    id: 'creator-1',
    email: 'sarath@example.com',
    user_metadata: { full_name: 'Sarath' } as Record<string, unknown>,
  },
  refreshProfile: vi.fn(),
  updateCredits: vi.fn(),
  markIdentityDeferredOnAccount: vi.fn(),
  localUpdates: [] as Array<Record<string, unknown>>,
  backListeners: [] as Array<() => boolean>,
  focused: true,
  routeParams: {} as Record<string, string>,
}));

vi.mock('expo-router', () => ({
  Stack: { Screen: (props: MockProps) => React.createElement('stack-screen', props) },
  router: { push: vi.fn(), replace: vi.fn() },
}));

vi.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children, ...props }: MockProps) => React.createElement('linear-gradient', props, children),
}));

vi.mock('react-native', () => {
  class Value {
    constructor(public value: number) {}
  }
  return {
    AccessibilityInfo: { announceForAccessibility: vi.fn() },
    ActivityIndicator: (props: MockProps) => React.createElement('activity-indicator', props),
    BackHandler: {
      addEventListener: (_event: string, listener: () => boolean) => {
        harness.backListeners.push(listener);
        return { remove: () => { harness.backListeners.splice(harness.backListeners.indexOf(listener), 1); } };
      },
    },
    Animated: {
      Value,
      View: ({ children, ...props }: MockProps) => React.createElement('animated-view', props, children),
      sequence: vi.fn(() => ({ start: vi.fn() })),
      spring: vi.fn(() => ({ start: vi.fn() })),
    },
    ScrollView: ({ children, ...props }: MockProps) => React.createElement('scroll-view', props, children),
    Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
    View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }),
  };
});

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 24, left: 0, right: 0 }),
}));

vi.mock('lucide-react-native', () => ({
  AtSign: (props: MockProps) => React.createElement('at-sign', props),
  Clapperboard: (props: MockProps) => React.createElement('clapperboard', props),
  ImageIcon: (props: MockProps) => React.createElement('image-icon', props),
  Sparkles: (props: MockProps) => React.createElement('sparkles', props),
  WandSparkles: (props: MockProps) => React.createElement('wand-sparkles', props),
}));

vi.mock('@/lib/auth', () => ({
  useAuth: () => ({
    api: harness.api,
    user: harness.user,
    refreshProfile: harness.refreshProfile,
    updateCredits: harness.updateCredits,
    markIdentityDeferredOnAccount: harness.markIdentityDeferredOnAccount,
  }),
}));

vi.mock('@/lib/motion', () => ({ useReducedMotion: () => true }));
// The first run is drawn dark and raises its own light status bar while it is in front.
vi.mock('@/lib/navigation-hooks', () => ({ useIsFocused: () => harness.focused, useRoute: () => ({ params: harness.routeParams }) }));
vi.mock('expo-status-bar', () => ({ StatusBar: () => null }));

vi.mock('@/lib/onboarding', async () => {
  const ReactModule = await import('react');
  const initialState: InstallOnboardingState = {
    flowVersion: 1,
    status: 'skipped',
    introStep: 0,
    goal: 'image',
    startedAt: null,
    updatedAt: null,
    completedAt: null,
    identityDeferredAt: null,
    identityDeferredFor: null,
  };

  return {
    trackOnboardingEvent: vi.fn(),
    useOnboarding: () => {
      const [state, setState] = ReactModule.useState(initialState);
      const stateRef = ReactModule.useRef(initialState);
      const update = ReactModule.useCallback(async (value: Partial<InstallOnboardingState>) => {
        harness.localUpdates.push(value);
        const next = {
          ...stateRef.current,
          ...value,
          updatedAt: '2026-09-01T10:00:00.000Z',
        };
        stateRef.current = next;
        setState(next);
        return next;
      }, []);
      return {
        state,
        update,
        skip: () => update({ status: 'skipped' }),
        complete: () => update({ status: 'completed' }),
      };
    },
  };
});

vi.mock('@/lib/haptics', () => ({
  haptic: { light: vi.fn(), success: vi.fn() },
}));

vi.mock('@/components/keyboard-aware', async () => {
  const ReactNative = await import('react-native');
  return {
    KeyboardAvoidingArea: ({ children, ...props }: MockProps) => React.createElement('keyboard-area', props, children),
    // The real one draws React Native's ScrollView with the prop it sets.
    KeyboardInsetScrollView: (props: MockProps) =>
      React.createElement(ReactNative.ScrollView as unknown as React.ElementType, { ...props, automaticallyAdjustKeyboardInsets: true }),
  };
});

vi.mock('@/components/onboarding-booklet', () => ({
  OnboardingBookletGoal: (props: MockProps) => React.createElement('onboarding-goal', props),
}));

vi.mock('@/components/onboarding-header', () => ({
  OnboardingHeader: (props: MockProps) => React.createElement('onboarding-header', props),
}));

vi.mock('@/components/onboarding-welcome', () => ({
  OnboardingWelcome: (props: MockProps) => React.createElement('onboarding-welcome', props),
}));

vi.mock('@/components/ui', () => ({
  AppText: ({ children, ...props }: MockProps) => React.createElement('app-text', props, children),
  AppTextInput: (props: MockProps) => React.createElement('app-text-input', props),
  Card: ({ children, ...props }: MockProps) => React.createElement('card', props, children),
  Kicker: ({ children, ...props }: MockProps) => React.createElement('kicker', props, children),
  PrimaryButton: (props: MockProps) => React.createElement('primary-button', props),
  SecondaryButton: (props: MockProps) => React.createElement('secondary-button', props),
}));

import OnboardingScreen from '../app/onboarding';
import { AccountDeletingError, ApiError, SessionMergedError } from '../lib/api-client';
import { trackOnboardingEvent } from '../lib/onboarding';
import { HANDLE_CHECK_DELAY_MS } from '../lib/use-handle-availability';
import { clearCreatorSetupAnswers, handOffCreatorSetupAnswers, peekCreatorSetupAnswers } from '../lib/creator-setup-answers';
import { welcomeCreditsQueryKey } from '../lib/use-onboarding-destination';
import { resetWelcomePopupThisRun, welcomeReturnPath } from '../lib/welcome-popup';

/** Every tree a case drew, so the `afterEach` below can take down one a failed case left mounted. */
const mountedTrees = new Set<renderer.ReactTestRenderer>();

function renderScreen(queryClient: QueryClient) {
  const tree = renderer.create(
    <QueryClientProvider client={queryClient}>
      <OnboardingScreen />
    </QueryClientProvider>,
  );
  mountedTrees.add(tree);
  return tree;
}

const signedInUser = { ...harness.user, user_metadata: { ...harness.user.user_metadata } };

// Nothing a case leaves behind reaches the next one, even when it fails before
// its own clean-up. Store run 47508434739 (2026-12-05): one case failed before
// its `unmount()`, its screen kept Android's back-key listener in
// `harness.backListeners`, and three back-key cases after it failed on the count.
afterEach(() => {
  for (const tree of mountedTrees) act(() => tree.unmount());
  mountedTrees.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  harness.backListeners.length = 0;
  harness.focused = true;
  harness.routeParams = {};
  harness.user = { ...signedInUser, user_metadata: { ...signedInUser.user_metadata } };
});

async function settle() {
  // Enough microtasks for the profile + welcome fetch, the destination
  // resolution, and the state writes that follow it.
  for (let tick = 0; tick < 6; tick += 1) await Promise.resolve();
}

const profile = {
  username: 'creator-1234abcd',
  displayName: 'Sarath',
  bio: null,
  avatarUrl: null,
  coverUrl: null,
  websiteUrl: null,
  twitterHandle: null,
  instagramHandle: null,
  tiktokHandle: null,
  location: null,
};

const welcome = {
  status: 'not_eligible',
  identityComplete: false,
  amount: 25,
  promotionalAmount: 25,
  credits: 0,
  promotionalCredits: 0,
  claimedAt: null,
};

describe('authenticated onboarding entry', () => {
  beforeEach(() => {
    clearCreatorSetupAnswers();
    harness.api.getProfile.mockReset();
    harness.api.getWelcomeCredits.mockReset();
    harness.api.updateOnboardingState.mockReset();
    harness.api.updateOnboardingState.mockResolvedValue(undefined);
    harness.localUpdates.length = 0;
    vi.mocked(router.replace).mockClear();
  });

  it('loads account state once when a skipped guest resumes after signing in', async () => {
    const never = new Promise<never>(() => undefined);
    harness.api.getProfile.mockResolvedValueOnce(profile).mockReturnValue(never);
    harness.api.getWelcomeCredits.mockResolvedValueOnce(welcome).mockReturnValue(never);

    const queryClient = new QueryClient();
    let tree: renderer.ReactTestRenderer | undefined;
    await act(async () => {
      tree = renderScreen(queryClient);
      await settle();
    });

    expect(harness.api.getProfile).toHaveBeenCalledTimes(1);
    expect(harness.api.getWelcomeCredits).toHaveBeenCalledTimes(1);
    expect(harness.localUpdates).toEqual([{ goal: 'image' }]);
    expect(JSON.stringify(tree?.toJSON())).toContain('Claim your creator name');
    expect(JSON.stringify(tree?.toJSON())).not.toContain('Preparing your creator setup');
    // The Home card reads this key. Seeding it here is what keeps the card
    // and this screen telling the same story.
    expect(queryClient.getQueryData(welcomeCreditsQueryKey('creator-1'))).toEqual(welcome);

    act(() => tree?.unmount());
  });

  it('names the credits the account is waiting for by the server’s amount (owner, 2026-12-27)', async () => {
    harness.api.getProfile.mockResolvedValueOnce(profile);
    harness.api.getWelcomeCredits.mockResolvedValueOnce({ ...welcome, amount: 60 });

    let tree: renderer.ReactTestRenderer | undefined;
    await act(async () => {
      tree = renderScreen(new QueryClient());
      await settle();
    });
    expect(JSON.stringify(tree?.toJSON())).toContain('Your 60 free credits are added once you choose a name.');

    act(() => tree?.unmount());
  });

  // Owner's video, 2026-11-28: after Google's page, "Preparing your creator setup" flashed on
  // the way to the name step. The sign-in page reads the answers now and hands them over.
  it('opens on the creator name from its first frame when the sign-in page handed the answers over', async () => {
    const never = new Promise<never>(() => undefined);
    harness.api.getProfile.mockReturnValue(never);
    harness.api.getWelcomeCredits.mockReturnValue(never);
    handOffCreatorSetupAnswers({ profile: { ...profile, id: 'creator-1' } as never, welcome: welcome as never });
    const queryClient = new QueryClient();

    let tree: renderer.ReactTestRenderer | undefined;
    act(() => {
      tree = renderScreen(queryClient);
    });
    const firstFrame = JSON.stringify(tree?.toJSON());
    expect(firstFrame).toContain('Claim your creator name');
    expect(firstFrame).not.toContain('Preparing your creator setup');
    // The name and a handle made from it are in the fields from that frame too.
    const fields = tree!.root.findAll((node) => String(node.type) === 'app-text-input');
    expect(fields[0].props.value).toBe('Sarath');
    expect(fields[1].props.value).toMatch(/^sarath/);

    await act(async () => {
      await settle();
    });
    // Read once, by the sign-in page: no second request, no loading card after the fact.
    expect(harness.api.getProfile).not.toHaveBeenCalled();
    expect(harness.api.getWelcomeCredits).not.toHaveBeenCalled();
    expect(JSON.stringify(tree?.toJSON())).not.toContain('Preparing your creator setup');
    expect(queryClient.getQueryData(welcomeCreditsQueryKey('creator-1'))).toEqual(welcome);
    expect(harness.localUpdates).toEqual([{ goal: 'image' }]);
    expect(peekCreatorSetupAnswers('creator-1')).toBeNull();

    act(() => tree?.unmount());
  });

  // Review of #961: Apple saves a new account's name a moment after the session lands; that update
  // gave the account a new object, which reloaded this screen onto its loading card and reset the
  // fields, whatever had been typed.
  it('keeps the name step and what was typed when the account’s details change', async () => {
    const never = new Promise<never>(() => undefined);
    harness.api.getProfile.mockReturnValue(never);
    harness.api.getWelcomeCredits.mockReturnValue(never);
    handOffCreatorSetupAnswers({ profile: { ...profile, id: 'creator-1' } as never, welcome: welcome as never });
    const queryClient = new QueryClient();
    const originalUser = harness.user;

    let tree: renderer.ReactTestRenderer | undefined;
    try {
      act(() => {
        tree = renderScreen(queryClient);
      });
      await act(async () => {
        await settle();
      });
      act(() => {
        tree!.root.findAll((node) => String(node.type) === 'app-text-input')[0].props.onChangeText('Sarath K');
      });
      // The account's name arrives: same account, a new object.
      harness.user = { ...originalUser, user_metadata: { full_name: 'Sarath Kumar' } };
      await act(async () => {
        tree!.update(
          <QueryClientProvider client={queryClient}>
            <OnboardingScreen />
          </QueryClientProvider>,
        );
        await settle();
      });
      expect(JSON.stringify(tree?.toJSON())).not.toContain('Preparing your creator setup');
      expect(tree!.root.findAll((node) => String(node.type) === 'app-text-input')[0].props.value).toBe('Sarath K');
      expect(harness.api.getProfile).not.toHaveBeenCalled();
    } finally {
      harness.user = originalUser;
      act(() => tree?.unmount());
    }
  });

  it('reads the answers itself, and leaves, when its own resolver finds no name to choose', async () => {
    const named = { ...welcome, status: 'claimed', identityComplete: true };
    harness.api.getProfile.mockResolvedValue({ ...profile, username: 'sarath' });
    harness.api.getWelcomeCredits.mockResolvedValue(named);
    handOffCreatorSetupAnswers({ profile: { ...profile, id: 'creator-1', username: 'sarath' } as never, welcome: named as never });
    const queryClient = new QueryClient();

    let tree: renderer.ReactTestRenderer | undefined;
    act(() => {
      tree = renderScreen(queryClient);
    });
    // Never the name step for an account that has one, not even for a frame.
    expect(JSON.stringify(tree?.toJSON())).not.toContain('Claim your creator name');
    await act(async () => {
      await settle();
    });
    expect(harness.api.getWelcomeCredits).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledWith('/(tabs)');
    expect(peekCreatorSetupAnswers('creator-1')).toBeNull();

    act(() => tree?.unmount());
  });

  it('reads the answers itself when those handed over describe another account', async () => {
    harness.api.getProfile.mockResolvedValue(profile);
    harness.api.getWelcomeCredits.mockResolvedValue(welcome);
    handOffCreatorSetupAnswers({ profile: { ...profile, id: 'someone-else' } as never, welcome: welcome as never });
    const queryClient = new QueryClient();

    let tree: renderer.ReactTestRenderer | undefined;
    act(() => {
      tree = renderScreen(queryClient);
    });
    expect(JSON.stringify(tree?.toJSON())).toContain('Preparing your creator setup');
    await act(async () => {
      await settle();
    });
    expect(harness.api.getProfile).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(tree?.toJSON())).toContain('Claim your creator name');

    act(() => tree?.unmount());
  });

  it('writes what it learned into the shared welcome query before leaving', async () => {
    // The reported loop: the card kept the welcome response it took at
    // sign-in (identity incomplete), so it still read "Finish your creator
    // setup" after the handle was saved. Tapping it re-entered this screen,
    // which fetched the truth, found nothing to do, and bounced straight out —
    // and the card stayed until an unrelated refetch happened to land.
    const settled = { ...welcome, status: 'identity_already_claimed', identityComplete: true };
    harness.api.getProfile.mockResolvedValue({ ...profile, username: 'tap', displayName: 'Kannan' });
    harness.api.getWelcomeCredits.mockResolvedValue(settled);
    const queryClient = new QueryClient();
    queryClient.setQueryData(welcomeCreditsQueryKey('creator-1'), welcome);

    let tree: renderer.ReactTestRenderer | undefined;
    await act(async () => {
      tree = renderScreen(queryClient);
      await settle();
    });

    expect(router.replace).toHaveBeenCalledWith('/(tabs)');
    expect(queryClient.getQueryData(welcomeCreditsQueryKey('creator-1'))).toEqual(settled);

    act(() => tree?.unmount());
  });
});

describe('claiming a creator name', () => {
  beforeEach(() => {
    harness.api.getProfile.mockReset().mockResolvedValue(profile);
    harness.api.getWelcomeCredits.mockReset().mockResolvedValue(welcome);
    harness.api.updateOnboardingState.mockReset().mockResolvedValue(undefined);
    harness.api.validateProfile.mockReset().mockResolvedValue({ ok: true });
    harness.api.updateProfile.mockReset().mockImplementation(async (body: Record<string, unknown>) => ({ ...profile, ...body }));
    harness.localUpdates.length = 0;
  });

  it('sends the handle and the name, and none of the fields this step does not hold', async () => {
    // `PATCH /api/profile` is partial: a key left out keeps the stored value.
    // The step used to echo the bio, photos, links and location it read on
    // entry, which could write over a newer edit, and a `null` among them
    // would clear a field.
    const queryClient = new QueryClient();
    let tree: renderer.ReactTestRenderer | undefined;
    await act(async () => {
      tree = renderScreen(queryClient);
      await settle();
    });

    const handle = tree!.root.find((node) => String(node.type) === 'app-text-input' && node.props.label === 'Unique handle');
    await act(async () => { handle.props.onChangeText('sarath-makes'); });
    const save = tree!.root.find((node) => String(node.type) === 'primary-button' && node.props.label === 'Save creator name');
    await act(async () => {
      save.props.onPress();
      await settle();
    });

    expect(harness.api.validateProfile).toHaveBeenCalledWith({ username: 'sarath-makes', displayName: 'Sarath' });
    expect(harness.api.updateProfile).toHaveBeenCalledTimes(1);
    expect(harness.api.updateProfile).toHaveBeenCalledWith({ username: 'sarath-makes', displayName: 'Sarath' });

    act(() => tree?.unmount());
  });
});

function findButton(tree: renderer.ReactTestRenderer, type: 'primary-button' | 'secondary-button', label: string) {
  return tree.root.find((node) => String(node.type) === type && node.props.label === label);
}

function rendered(tree: renderer.ReactTestRenderer | undefined) {
  return JSON.stringify(tree?.toJSON());
}

async function saveHandle(tree: renderer.ReactTestRenderer) {
  const handle = tree.root.find((node) => String(node.type) === 'app-text-input' && node.props.label === 'Unique handle');
  await act(async () => { handle.props.onChangeText('sarath-makes'); });
  await act(async () => {
    findButton(tree, 'primary-button', 'Save creator name').props.onPress();
    await settle();
  });
}

describe('checking the handle as it is typed', () => {
  const taken = new ApiError('That username is already taken.', 409, {
    error: 'That username is already taken.',
    fieldErrors: { username: 'That username is already taken.' },
  });

  beforeEach(() => {
    vi.useFakeTimers();
    harness.api.getProfile.mockReset().mockResolvedValue(profile);
    harness.api.getWelcomeCredits.mockReset().mockResolvedValue(welcome);
    harness.api.updateOnboardingState.mockReset().mockResolvedValue(undefined);
    harness.api.validateProfile.mockReset().mockImplementation(async (body: { username?: string }) => {
      if (body.username === 'sarath') throw taken;
      return { ok: true };
    });
    harness.localUpdates.length = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function openIdentityStep() {
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderScreen(new QueryClient());
      await settle();
    });
    return tree;
  }

  async function typeHandle(tree: renderer.ReactTestRenderer, value: string) {
    const handle = tree.root.find((node) => String(node.type) === 'app-text-input' && node.props.label === 'Unique handle');
    await act(async () => { handle.props.onChangeText(value); });
  }

  /** Lets the check's pause run out and its answer arrive. */
  async function letTheCheckAnswer() {
    await act(async () => {
      vi.advanceTimersByTime(HANDLE_CHECK_DELAY_MS);
      await settle();
    });
  }

  /**
   * Lets checks answer, one after another, until `done` holds: a case waits for
   * what it asserts, never a count of rounds. Fails, saying what it waited for,
   * if that has not come after `rounds` checks.
   */
  async function letChecksAnswerUntil(what: string, done: () => boolean, rounds = 12) {
    for (let round = 0; round < rounds && !done(); round += 1) await letTheCheckAnswer();
    if (!done()) throw new Error(`After ${rounds} handle checks, still waiting for ${what}.`);
  }

  function handlesAsked() {
    return harness.api.validateProfile.mock.calls.map(([body]) => (body as { username: string }).username);
  }

  function handleLine(tree: renderer.ReactTestRenderer) {
    const line = tree.root.find((node) => String(node.type) === 'app-text' && node.props.accessibilityLiveRegion === 'polite');
    return { text: line.props.children as string, color: line.props.color as string };
  }

  /** What the alerts under the fields say. */
  function alerts(tree: renderer.ReactTestRenderer) {
    return tree.root
      .findAll((node) => String(node.type) === 'text' && node.props.accessibilityRole === 'alert')
      .map((node) => node.props.children as string);
  }

  async function pressSave(tree: renderer.ReactTestRenderer) {
    await act(async () => {
      findButton(tree, 'primary-button', 'Save creator name').props.onPress();
      await settle();
    });
  }

  it('starts with a handle made from the name, numbered when that one is taken (owner 11-08)', async () => {
    const roll = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    try {
      const tree = await openIdentityStep();
      const handleField = () => tree.root.find((node) => String(node.type) === 'app-text-input' && node.props.label === 'Unique handle');
      // The signup placeholder (`creator-1234abcd`) is nobody's name: a handle
      // from "Sarath" goes in its place.
      expect(handleField().props.value).toBe('sarath');

      await letChecksAnswerUntil('the taken handle to be swapped', () => handleField().props.value !== 'sarath');
      expect(handleField().props.value).toBe('sarath-550');
      await letChecksAnswerUntil('a verdict on the new handle', () => handleLine(tree).text !== 'Checking availability…');
      expect(handleLine(tree)).toEqual({ text: 'This creator name is available.', color: 'success' });
      expect(findButton(tree, 'primary-button', 'Save creator name').props.disabled).toBe(false);
      act(() => tree.unmount());
    } finally {
      roll.mockRestore();
    }
  });

  it('follows the display name until the creator edits the handle (owner 11-08)', async () => {
    const tree = await openIdentityStep();
    const field = (label: string) => tree.root.find((node) => String(node.type) === 'app-text-input' && node.props.label === label);
    await act(async () => { field('Display name').props.onChangeText('Kiran D'); });
    expect(field('Unique handle').props.value).toBe('kiran-d');
    // A name that makes no handle (another script, or emptied) leaves the last one.
    await act(async () => { field('Display name').props.onChangeText('ആതിര'); });
    expect(field('Unique handle').props.value).toBe('kiran-d');
    await act(async () => { field('Display name').props.onChangeText(''); });
    expect(field('Unique handle').props.value).toBe('kiran-d');
    await letTheCheckAnswer();

    await typeHandle(tree, 'my-own');
    await act(async () => { field('Display name').props.onChangeText('Someone Else'); });
    expect(field('Unique handle').props.value).toBe('my-own');
    act(() => tree.unmount());
  });

  it('changes nothing while the handle field has the cursor, then swaps once it is left untouched', async () => {
    // A fast creator presses Next on the name (which focuses the handle) and
    // the check on the suggestion answers "taken" before the first key.
    const roll = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    try {
      const tree = await openIdentityStep();
      const field = (label: string) => tree.root.find((node) => String(node.type) === 'app-text-input' && node.props.label === label);
      await act(async () => { field('Unique handle').props.onFocus?.({}); });

      await letTheCheckAnswer();
      await letTheCheckAnswer();
      expect(field('Unique handle').props.value).toBe('sarath');
      expect(handleLine(tree)).toEqual({ text: 'That username is already taken.', color: 'danger' });
      // The name cannot be edited with the cursor in the handle, but even so:
      await act(async () => { field('Display name').props.onChangeText('Kiran D'); });
      expect(field('Unique handle').props.value).toBe('sarath');
      await act(async () => { field('Display name').props.onChangeText('Sarath'); });

      await act(async () => { field('Unique handle').props.onBlur?.({}); });
      expect(field('Unique handle').props.value).toBe('sarath-550');
      act(() => tree.unmount());
    } finally {
      roll.mockRestore();
    }
  });

  it('says a swap out loud, for VoiceOver and TalkBack', async () => {
    const { AccessibilityInfo } = await import('react-native');
    vi.mocked(AccessibilityInfo.announceForAccessibility).mockClear();
    const roll = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    try {
      const tree = await openIdentityStep();
      await letTheCheckAnswer();
      expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith('sarath is taken. Suggested handle: sarath-550.');
      act(() => tree.unmount());
    } finally {
      roll.mockRestore();
    }
  });

  it('does not bring a taken handle back when the name is edited back to it', async () => {
    const roll = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    try {
      const tree = await openIdentityStep();
      const field = (label: string) => tree.root.find((node) => String(node.type) === 'app-text-input' && node.props.label === label);
      await letTheCheckAnswer();
      expect(field('Unique handle').props.value).toBe('sarath-550');
      await act(async () => { field('Display name').props.onChangeText('Sarath K'); });
      expect(field('Unique handle').props.value).toBe('sarath-k');
      roll.mockReturnValue(0.2);
      await act(async () => { field('Display name').props.onChangeText('Sarath'); });
      expect(field('Unique handle').props.value).toBe('sarath-280');
      await letTheCheckAnswer();
      expect(harness.api.validateProfile.mock.calls.filter(([body]) => body.username === 'sarath')).toHaveLength(1);
      act(() => tree.unmount());
    } finally {
      roll.mockRestore();
    }
  });

  it('holds the handle still while a save is running', async () => {
    let calls = 0;
    harness.api.validateProfile.mockReset().mockImplementation(() => {
      calls += 1;
      // The save asks first and hangs; the live check answers "taken" meanwhile.
      if (calls === 1) return new Promise(() => undefined);
      return Promise.reject(new ApiError('That username is already taken.', 409, {
        error: 'That username is already taken.',
        fieldErrors: { username: 'That username is already taken.' },
      }));
    });
    const tree = await openIdentityStep();
    await act(async () => { findButton(tree, 'primary-button', 'Save creator name').props.onPress(); });
    await letTheCheckAnswer();
    await letTheCheckAnswer();

    expect(tree.root.find((node) => String(node.type) === 'app-text-input' && node.props.label === 'Unique handle').props.value).toBe('sarath');
    act(() => tree.unmount());
  });

  it('leaves a handle the creator typed alone, even a taken one', async () => {
    const tree = await openIdentityStep();
    await letTheCheckAnswer();
    await letTheCheckAnswer();

    await typeHandle(tree, 'sarath');
    await letTheCheckAnswer();
    await letTheCheckAnswer();

    expect(tree.root.find((node) => String(node.type) === 'app-text-input' && node.props.label === 'Unique handle').props.value).toBe('sarath');
    expect(handleLine(tree)).toEqual({ text: 'That username is already taken.', color: 'danger' });
    act(() => tree.unmount());
  });

  it('gives up swapping after a few taken suggestions', async () => {
    harness.api.validateProfile.mockReset().mockRejectedValue(new ApiError('That username is already taken.', 409, {
      error: 'That username is already taken.',
      fieldErrors: { username: 'That username is already taken.' },
    }));
    const tree = await openIdentityStep();
    // A taken suggestion about to be swapped reads as still being checked, so
    // the line turns red only once the swaps are spent.
    await letChecksAnswerUntil('the swaps to run out', () => handleLine(tree).color === 'danger');
    const asked = handlesAsked();
    await letTheCheckAnswer();
    await letTheCheckAnswer();

    // The first suggestion and three numbered ones, each asked about once; then
    // nothing more is asked and the field is left to the creator.
    expect(handlesAsked()).toEqual(asked);
    expect(asked).toHaveLength(4);
    expect(new Set(asked).size).toBe(4);
    expect(tree.root.find((node) => String(node.type) === 'app-text-input' && node.props.label === 'Unique handle').props.value)
      .toBe(asked[3]);
    act(() => tree.unmount());
  });

  // Store run 47508434739 (2026-12-05): the third suggestion rolled the second's
  // digits, so it was "swapped" to itself with no check, one numbered handle
  // was never offered, and the screen reader heard "sarath-550 is taken.
  // Suggested handle: sarath-550." (one roll in 900).
  it('asks about each suggestion even when a roll repeats the one before', async () => {
    const { AccessibilityInfo } = await import('react-native');
    vi.mocked(AccessibilityInfo.announceForAccessibility).mockClear();
    vi.spyOn(Math, 'random').mockReturnValueOnce(0.5).mockReturnValueOnce(0.5).mockReturnValue(0.1);
    harness.api.validateProfile.mockReset().mockRejectedValue(taken);
    const tree = await openIdentityStep();
    await letChecksAnswerUntil('the swaps to run out', () => handleLine(tree).color === 'danger');

    expect(handlesAsked()).toEqual(['sarath', 'sarath-550', 'sarath-551', 'sarath-190']);
    expect(vi.mocked(AccessibilityInfo.announceForAccessibility).mock.calls.map(([line]) => line)).toEqual([
      'sarath is taken. Suggested handle: sarath-550.',
      'sarath-550 is taken. Suggested handle: sarath-551.',
      'sarath-551 is taken. Suggested handle: sarath-190.',
    ]);
    act(() => tree.unmount());
  });

  it('says an available handle and a taken one in its own words', async () => {
    const tree = await openIdentityStep();

    await typeHandle(tree, 'sarath-makes');
    expect(handleLine(tree).text).toBe('Checking availability…');
    await letTheCheckAnswer();
    expect(handleLine(tree)).toEqual({ text: 'This creator name is available.', color: 'success' });

    await typeHandle(tree, 'sarath');
    await letTheCheckAnswer();
    expect(handleLine(tree)).toEqual({ text: 'That username is already taken.', color: 'danger' });
    expect(findButton(tree, 'primary-button', 'Save creator name').props.disabled).toBe(true);

    act(() => tree.unmount());
  });

  it.each([
    ['offline', new ApiError('Network request failed. Please check your connection and try again.', 0, { url: 'https://magicbooklet.com/api/profile/validate' })],
    ['rate limited', new ApiError('Too many requests. Try again shortly.', 429)],
  ])('says nothing against the handle when the check fails %s', async (_how, failure) => {
    harness.api.validateProfile.mockRejectedValue(failure);
    const tree = await openIdentityStep();

    await typeHandle(tree, 'sarath-makes');
    await letTheCheckAnswer();

    expect(harness.api.validateProfile).toHaveBeenCalledWith({ username: 'sarath-makes', displayName: 'Sarath' });
    // No verdict on the name: the line goes back to the rule, and the save judges.
    expect(handleLine(tree)).toEqual({ text: '3–24 lowercase letters, numbers, or hyphens.', color: 'muted' });
    expect(findButton(tree, 'primary-button', 'Save creator name').props.disabled).toBe(false);

    act(() => tree.unmount());
  });

  it('does not ask about the same handle again when only the name changes', async () => {
    const tree = await openIdentityStep();

    await typeHandle(tree, 'sarath-makes');
    await letTheCheckAnswer();
    expect(harness.api.validateProfile).toHaveBeenCalledTimes(1);

    const name = tree.root.find((node) => String(node.type) === 'app-text-input' && node.props.label === 'Display name');
    await act(async () => { name.props.onChangeText('Sarath K'); });
    await letTheCheckAnswer();

    expect(harness.api.validateProfile).toHaveBeenCalledTimes(1);
    expect(handleLine(tree)).toEqual({ text: 'This creator name is available.', color: 'success' });

    act(() => tree.unmount());
  });

  // Under the handle alone: the alert under the fields used to say it too, and
  // kept saying the handle was taken while the line called the next one available.
  it('says a handle the save found taken under the handle alone, until another one is typed', async () => {
    // Free when it was checked, claimed by someone else before the save.
    harness.api.updateProfile.mockReset().mockRejectedValue(taken);
    vi.mocked(trackOnboardingEvent).mockClear();
    const tree = await openIdentityStep();

    await typeHandle(tree, 'sarath-makes');
    await letTheCheckAnswer();
    await pressSave(tree);

    expect(handleLine(tree)).toEqual({ text: 'That handle was just claimed. Try another one.', color: 'danger' });
    expect(alerts(tree)).toEqual([]);
    // Counted as a conflict, which a refusal of the session is not (below).
    expect(vi.mocked(trackOnboardingEvent).mock.calls.map(([, event]) => event)).toContain('username_conflict');
    expect(findButton(tree, 'primary-button', 'Save creator name').props.disabled).toBe(true);

    await typeHandle(tree, 'sarath-makes-2');
    await letTheCheckAnswer();
    expect(handleLine(tree)).toEqual({ text: 'This creator name is available.', color: 'success' });
    expect(alerts(tree)).toEqual([]);
    expect(findButton(tree, 'primary-button', 'Save creator name').props.disabled).toBe(false);

    act(() => tree.unmount());
  });

  it('says the server’s words for a handle the save found taken before any check answered', async () => {
    // Save pressed while the line still read "Checking availability…": the
    // handle was never seen free, so it was not "just claimed".
    const tree = await openIdentityStep();

    await typeHandle(tree, 'sarath');
    await pressSave(tree);

    expect(handleLine(tree)).toEqual({ text: 'That username is already taken.', color: 'danger' });
    expect(alerts(tree)).toEqual([]);

    act(() => tree.unmount());
  });

  it('says any refusal of the handle by the save under the handle, not in the alert', async () => {
    // The live check failed (rate limited), so Save stayed on; the save then
    // met a server rule this copy of the app does not know.
    const reserved = new ApiError('That handle is reserved.', 400, {
      error: 'That handle is reserved.',
      fieldErrors: { username: 'That handle is reserved.' },
    });
    harness.api.validateProfile
      .mockRejectedValueOnce(new ApiError('Too many requests. Try again shortly.', 429))
      .mockRejectedValueOnce(reserved);
    const tree = await openIdentityStep();

    await typeHandle(tree, 'sarath-studio');
    await letTheCheckAnswer();
    await pressSave(tree);

    expect(handleLine(tree)).toEqual({ text: 'That handle is reserved.', color: 'danger' });
    expect(alerts(tree)).toEqual([]);

    await typeHandle(tree, 'sarath-makes');
    await letTheCheckAnswer();
    expect(handleLine(tree)).toEqual({ text: 'This creator name is available.', color: 'success' });
    expect(alerts(tree)).toEqual([]);

    act(() => tree.unmount());
  });

  it('holds both fields while a save is under way', async () => {
    // A handle typed during the save would leave its refusal about the
    // previous one unsaid.
    let refuse!: (error: unknown) => void;
    harness.api.updateProfile.mockReset().mockImplementation(() => new Promise((_resolve, reject) => { refuse = reject; }));
    const tree = await openIdentityStep();
    const field = (label: string) => tree.root.find((node) => String(node.type) === 'app-text-input' && node.props.label === label);

    await typeHandle(tree, 'sarath-makes');
    await letTheCheckAnswer();
    await pressSave(tree);
    expect(field('Unique handle').props.editable).toBe(false);
    expect(field('Display name').props.editable).toBe(false);

    await act(async () => {
      refuse(taken);
      await settle();
    });
    expect(field('Unique handle').props.editable).toBe(true);
    expect(handleLine(tree)).toEqual({ text: 'That handle was just claimed. Try another one.', color: 'danger' });

    act(() => tree.unmount());
  });

  it('keeps the alert for a save that failed for another reason', async () => {
    const offline = new ApiError('Network request failed. Please check your connection and try again.', 0, {
      url: 'https://magicbooklet.com/api/profile',
    });
    harness.api.updateProfile.mockReset().mockRejectedValue(offline);
    const tree = await openIdentityStep();

    await typeHandle(tree, 'sarath-makes');
    await letTheCheckAnswer();
    await pressSave(tree);

    expect(alerts(tree)).toEqual(['Network request failed. Please check your connection and try again.']);
    expect(handleLine(tree)).toEqual({ text: 'This creator name is available.', color: 'success' });
    expect(findButton(tree, 'primary-button', 'Save creator name').props.disabled).toBe(false);

    act(() => tree.unmount());
  });

  // The proxy's two 409s name no field: they refuse the session, whatever the
  // handle, and the app's handler for each ends it. Read as the handle's, the
  // line called the handle "just claimed" and the funnel counted a conflict.
  it.each([
    ['a guest session linked to an account', new SessionMergedError(
      'This guest session has been linked to an account. Sign in to continue.',
      { error: 'This guest session has been linked to an account. Sign in to continue.', code: 'SESSION_MERGED' },
    )],
    ['an account being deleted', new AccountDeletingError(
      'This account is being permanently deleted.',
      { error: 'This account is being permanently deleted.', code: 'ACCOUNT_DELETING' },
    )],
  ])('says a save refused for %s in the alert, not against the handle', async (_why, refusal) => {
    harness.api.updateProfile.mockReset().mockRejectedValue(refusal);
    vi.mocked(trackOnboardingEvent).mockClear();
    const tree = await openIdentityStep();

    await typeHandle(tree, 'sarath-makes');
    await letTheCheckAnswer();
    await pressSave(tree);

    expect(alerts(tree)).toEqual([refusal.message]);
    expect(handleLine(tree)).toEqual({ text: 'This creator name is available.', color: 'success' });
    expect(vi.mocked(trackOnboardingEvent).mock.calls.map(([, event]) => event)).not.toContain('username_conflict');

    act(() => tree.unmount());
  });

  it('refuses a reserved handle as it is typed, with no request', async () => {
    const tree = await openIdentityStep();

    await typeHandle(tree, 'support');
    await letTheCheckAnswer();

    expect(handleLine(tree)).toEqual({ text: 'That handle is reserved.', color: 'danger' });
    expect(findButton(tree, 'primary-button', 'Save creator name').props.disabled).toBe(true);
    expect(harness.api.validateProfile).not.toHaveBeenCalled();

    act(() => tree.unmount());
  });
});

describe('what the welcome answer after the identity step says (03-6)', () => {
  beforeEach(() => {
    harness.api.getProfile.mockReset().mockResolvedValue(profile);
    harness.api.updateOnboardingState.mockReset().mockResolvedValue(undefined);
    harness.api.validateProfile.mockReset().mockResolvedValue({ ok: true });
    harness.api.updateProfile.mockReset().mockImplementation(async (body: Record<string, unknown>) => ({ ...profile, ...body }));
    harness.refreshProfile.mockReset().mockResolvedValue(undefined);
    harness.localUpdates.length = 0;
    vi.mocked(router.replace).mockClear();
  });

  it.each([
    ['identity_already_claimed', 'Welcome credits already claimed', 'This sign-in already received the one-time welcome credits on a previous account.'],
    ['unavailable', 'Welcome credits are unavailable right now', 'Your welcome credits are temporarily unavailable. You can continue for now.'],
  ])('says %s before it opens the creator', async (status, title, line) => {
    harness.api.getWelcomeCredits.mockReset()
      .mockResolvedValueOnce(welcome)
      .mockResolvedValue({ ...welcome, status, identityComplete: true });
    const queryClient = new QueryClient();
    let tree: renderer.ReactTestRenderer | undefined;
    await act(async () => {
      tree = renderScreen(queryClient);
      await settle();
    });

    await saveHandle(tree!);

    // Said, and the creator not opened yet: the person reads it first.
    expect(rendered(tree)).toContain(title);
    expect(rendered(tree)).toContain(line);
    expect(router.replace).not.toHaveBeenCalled();
    // No figure and no claim for credits that will not come.
    expect(tree!.root.findAll((node) => String(node.type) === 'primary-button' && String(node.props.label).startsWith('Claim'))).toHaveLength(0);

    await act(async () => {
      findButton(tree!, 'primary-button', 'Start creating').props.onPress();
      await settle();
    });
    expect(router.replace).toHaveBeenCalledWith({
      pathname: '/(tabs)/creator',
      params: { tool: 'image', guided: '1' },
    });

    act(() => tree?.unmount());
  });

  it('still goes straight on for an account the program never covered', async () => {
    harness.api.getWelcomeCredits.mockReset()
      .mockResolvedValueOnce(welcome)
      .mockResolvedValue({ ...welcome, status: 'legacy_ineligible', identityComplete: true });
    const queryClient = new QueryClient();
    let tree: renderer.ReactTestRenderer | undefined;
    await act(async () => {
      tree = renderScreen(queryClient);
      await settle();
    });

    await saveHandle(tree!);

    expect(router.replace).toHaveBeenCalledWith({
      pathname: '/(tabs)/creator',
      params: { tool: 'image', guided: '1' },
    });

    act(() => tree?.unmount());
  });
});

// Owner, 2026-11-09: claimable credits are offered by the popup over Home, so
// the setup claims nothing itself and ends there.
describe('handing the welcome credits to the popup over Home', () => {
  const eligible = { ...welcome, status: 'eligible', identityComplete: true };

  beforeEach(() => {
    harness.api.getProfile.mockReset().mockResolvedValue({ ...profile, username: 'sarath-makes' });
    harness.api.getWelcomeCredits.mockReset().mockResolvedValue(eligible);
    harness.api.updateOnboardingState.mockReset().mockResolvedValue(undefined);
    harness.api.claimWelcomeCredits.mockReset();
    harness.localUpdates.length = 0;
    vi.mocked(router.replace).mockClear();
  });

  it('leaves at once for a named account with credits still to claim, claiming nothing', async () => {
    const queryClient = new QueryClient();
    let tree: renderer.ReactTestRenderer | undefined;
    await act(async () => {
      tree = renderScreen(queryClient);
      await settle();
    });

    expect(router.replace).toHaveBeenCalledWith('/(tabs)');
    expect(harness.api.claimWelcomeCredits).not.toHaveBeenCalled();
    expect(rendered(tree)).not.toContain('Claim 25 credits');
    act(() => tree?.unmount());
  });

  it('ends the setup on Home once the name is saved, claiming nothing', async () => {
    harness.api.getProfile.mockReset().mockResolvedValue(profile);
    harness.api.getWelcomeCredits.mockReset()
      .mockResolvedValueOnce(welcome)
      .mockResolvedValue(eligible);
    harness.api.validateProfile.mockReset().mockResolvedValue({ ok: true });
    harness.api.updateProfile.mockReset().mockImplementation(async (body: Record<string, unknown>) => ({ ...profile, ...body }));
    const queryClient = new QueryClient();
    let tree: renderer.ReactTestRenderer | undefined;
    await act(async () => {
      tree = renderScreen(queryClient);
      await settle();
    });
    await saveHandle(tree!);

    expect(harness.api.claimWelcomeCredits).not.toHaveBeenCalled();
    expect(harness.localUpdates).toContainEqual(expect.objectContaining({ status: 'completed' }));
    expect(router.replace).toHaveBeenCalledWith('/(tabs)');
    act(() => tree?.unmount());
  });

  // From a sign-up a screen asked for (a creator's Generate): back to that screen,
  // which the welcome popup now offers the credits on (owner, 2026-11-09).
  it('marks the screen a sign-up was asked from as it goes back there with the name saved', async () => {
    resetWelcomePopupThisRun();
    harness.routeParams = { returnTo: '/(tabs)/creator?tool=image' };
    harness.api.getProfile.mockReset().mockResolvedValue(profile);
    harness.api.getWelcomeCredits.mockReset()
      .mockResolvedValueOnce(welcome)
      .mockResolvedValue(eligible);
    harness.api.validateProfile.mockReset().mockResolvedValue({ ok: true });
    harness.api.updateProfile.mockReset().mockImplementation(async (body: Record<string, unknown>) => ({ ...profile, ...body }));
    vi.mocked(router.replace).mockClear();
    const queryClient = new QueryClient();
    let tree: renderer.ReactTestRenderer | undefined;
    try {
      await act(async () => {
        tree = renderScreen(queryClient);
        await settle();
      });
      expect(welcomeReturnPath()).toBeNull();
      await saveHandle(tree!);

      expect(harness.api.claimWelcomeCredits).not.toHaveBeenCalled();
      expect(router.replace).toHaveBeenCalledWith('/(tabs)/creator?tool=image');
      expect(welcomeReturnPath()).toBe('/creator');
    } finally {
      harness.routeParams = {};
      resetWelcomePopupThisRun();
      act(() => tree?.unmount());
    }
  });

  it('still says when a sign-in was paid out on a previous account', async () => {
    harness.api.getProfile.mockReset().mockResolvedValue(profile);
    harness.api.getWelcomeCredits.mockReset()
      .mockResolvedValueOnce(welcome)
      .mockResolvedValue({ ...welcome, status: 'identity_already_claimed', identityComplete: true });
    harness.api.validateProfile.mockReset().mockResolvedValue({ ok: true });
    harness.api.updateProfile.mockReset().mockImplementation(async (body: Record<string, unknown>) => ({ ...profile, ...body }));
    const queryClient = new QueryClient();
    let tree: renderer.ReactTestRenderer | undefined;
    await act(async () => {
      tree = renderScreen(queryClient);
      await settle();
    });
    await saveHandle(tree!);

    expect(rendered(tree)).toContain('Welcome credits already claimed');
    expect(harness.api.claimWelcomeCredits).not.toHaveBeenCalled();
    act(() => tree?.unmount());
  });
});

// Owner, 2026-11-08: the creator name is required to go on; "Choose a name
// later" is gone. A load that failed can still be skipped.
describe('the creator name step (owner 11-08)', () => {
  beforeEach(() => {
    harness.api.getProfile.mockReset().mockResolvedValue(profile);
    harness.api.getWelcomeCredits.mockReset().mockResolvedValue(welcome);
    harness.api.updateOnboardingState.mockReset().mockResolvedValue(undefined);
    harness.markIdentityDeferredOnAccount.mockReset().mockResolvedValue(undefined);
    harness.localUpdates.length = 0;
    vi.mocked(router.replace).mockClear();
  });

  it('offers no way to put the name off', async () => {
    const queryClient = new QueryClient();
    let tree: renderer.ReactTestRenderer | undefined;
    await act(async () => {
      tree = renderScreen(queryClient);
      await settle();
    });

    expect(rendered(tree)).toContain('Claim your creator name');
    expect(findButton(tree!, 'primary-button', 'Save creator name')).toBeTruthy();
    expect(tree!.root.findAll((node) => String(node.type) === 'secondary-button')).toHaveLength(0);
    expect(rendered(tree)).not.toContain('Choose a name later');
    act(() => tree?.unmount());
  });

  it("holds Android's back key while the name is asked for", async () => {
    const queryClient = new QueryClient();
    let tree: renderer.ReactTestRenderer | undefined;
    await act(async () => {
      tree = renderScreen(queryClient);
      await settle();
    });

    expect(harness.backListeners).toHaveLength(1);
    let handled = false;
    act(() => { handled = harness.backListeners[0](); });
    expect(handled).toBe(true);
    expect(router.replace).not.toHaveBeenCalled();
    expect(rendered(tree)).toContain('Claim your creator name');
    act(() => tree?.unmount());
    expect(harness.backListeners).toHaveLength(0);
  });

  it('lets go of the back key while another screen is over this one', async () => {
    const queryClient = new QueryClient();
    let tree: renderer.ReactTestRenderer | undefined;
    await act(async () => {
      tree = renderScreen(queryClient);
      await settle();
    });
    expect(harness.backListeners).toHaveLength(1);
    harness.focused = false;
    try {
      await act(async () => { tree!.update(<QueryClientProvider client={queryClient}><OnboardingScreen /></QueryClientProvider>); });
      expect(harness.backListeners).toHaveLength(0);
    } finally {
      harness.focused = true;
      act(() => tree?.unmount());
    }
  });

  it('offers a way out when a save fails for a reason other than the handle', async () => {
    harness.api.validateProfile.mockReset().mockResolvedValue({ ok: true });
    harness.api.updateProfile.mockReset().mockRejectedValue(new Error('Network request failed'));
    const queryClient = new QueryClient();
    let tree: renderer.ReactTestRenderer | undefined;
    await act(async () => {
      tree = renderScreen(queryClient);
      await settle();
    });
    expect(tree!.root.findAll((node) => String(node.type) === 'secondary-button')).toHaveLength(0);
    await saveHandle(tree!);

    await act(async () => {
      findButton(tree!, 'secondary-button', 'Try again later').props.onPress();
      await settle();
    });
    expect(router.replace).toHaveBeenCalledWith('/(tabs)');
    expect(harness.markIdentityDeferredOnAccount).not.toHaveBeenCalled();
    expect(harness.localUpdates).not.toContainEqual(expect.objectContaining({ identityDeferredAt: expect.any(String) }));
    act(() => tree?.unmount());
  });

  it('lets go of the back key once the name is saved', async () => {
    harness.api.validateProfile.mockReset().mockResolvedValue({ ok: true });
    harness.api.updateProfile.mockReset().mockImplementation(async (body: Record<string, unknown>) => ({ ...profile, ...body }));
    harness.api.getWelcomeCredits.mockReset()
      .mockResolvedValueOnce(welcome)
      .mockResolvedValue({ ...welcome, status: 'identity_already_claimed', identityComplete: true });
    const queryClient = new QueryClient();
    let tree: renderer.ReactTestRenderer | undefined;
    await act(async () => {
      tree = renderScreen(queryClient);
      await settle();
    });
    await saveHandle(tree!);

    expect(rendered(tree)).not.toContain('Claim your creator name');
    expect(harness.backListeners).toHaveLength(0);
    act(() => tree?.unmount());
  });

  it('still lets a failed load be skipped, without recording a deferral', async () => {
    harness.api.getProfile.mockReset().mockRejectedValue(new Error('Server error'));
    const queryClient = new QueryClient();
    let tree: renderer.ReactTestRenderer | undefined;
    await act(async () => {
      tree = renderScreen(queryClient);
      await settle();
    });

    await act(async () => {
      findButton(tree!, 'secondary-button', 'Skip for now').props.onPress();
      await settle();
    });

    expect(router.replace).toHaveBeenCalledWith('/(tabs)');
    expect(harness.markIdentityDeferredOnAccount).not.toHaveBeenCalled();
    expect(harness.localUpdates).not.toContainEqual(expect.objectContaining({ identityDeferredAt: expect.any(String) }));
    act(() => tree?.unmount());
  });
});

describe('a deferral made on the web (02-11)', () => {
  beforeEach(() => {
    harness.api.getProfile.mockReset().mockResolvedValue(profile);
    harness.api.getWelcomeCredits.mockReset().mockResolvedValue(welcome);
    harness.api.updateOnboardingState.mockReset().mockResolvedValue(undefined);
    harness.localUpdates.length = 0;
    vi.mocked(router.replace).mockClear();
  });

  it('is not asked for a handle again on the phone', async () => {
    harness.user.user_metadata = { full_name: 'Sarath', creator_profile_onboarding_skipped_version: 1 };
    try {
      const queryClient = new QueryClient();
      let tree: renderer.ReactTestRenderer | undefined;
      await act(async () => {
        tree = renderScreen(queryClient);
        await settle();
      });

      expect(router.replace).toHaveBeenCalledWith('/(tabs)');
      expect(JSON.stringify(tree?.toJSON())).not.toContain('Claim your creator name');
      act(() => tree?.unmount());
    } finally {
      harness.user.user_metadata = { full_name: 'Sarath' };
    }
  });
});
