import React from 'react';
import renderer from 'react-test-renderer';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Effects and state updates flush inside act(), as React expects of a test renderer.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type MockProps = { children?: React.ReactNode; style?: unknown } & Record<string, unknown>;

function resolvePressableStyle(style: unknown) {
  return typeof style === 'function'
    ? (style as (state: { pressed: boolean }) => unknown)({ pressed: false })
    : style;
}

const platformState = vi.hoisted(() => ({
  os: 'ios',
}));

const linking = vi.hoisted(() => ({
  openURL: vi.fn(async (_url: string) => undefined),
}));

/**
 * The screen's exits (Close, a swipe down, Android's back) arrive as `removed` (lib/route-removal.ts).
 * Listeners are kept by event name, so a screen that listened for another one (`beforeRemove`,
 * which Expo Router 58 never sends) hears no exit here either (REVIEW-1039, finding 9).
 */
const navigationState = vi.hoisted(() => {
  const listeners = new Map<string, Array<() => void>>();
  return {
    listeners,
    addListener: (event: string, listener: () => void) => {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
      return () => {
        listeners.set(event, (listeners.get(event) ?? []).filter((entry) => entry !== listener));
      };
    },
    emit: (event: string) => (listeners.get(event) ?? []).forEach((listener) => listener()),
  };
});

const paramsState = vi.hoisted(() => ({ params: {} as Record<string, string> }));

const analytics = vi.hoisted(() => ({
  trackOnboardingEvent: vi.fn(async (_api: unknown, _eventName: string, _options?: { step?: string | null }) => undefined),
  // The install's setup record, which the page's setup check reads (`lib/creator-setup-answers.ts`).
  useOnboarding: () => ({ state: { identityDeferredAt: null, identityDeferredFor: null, status: 'not_started' } }),
}));

/** The query cache the page primes with the welcome answer it read. */
const queryCache = vi.hoisted(() => ({ setQueryData: vi.fn() }));

const authState = vi.hoisted(() => ({
  user: null as { id: string } | null,
  api: { recordReferralVisit: vi.fn() } as { recordReferralVisit: ReturnType<typeof vi.fn> },
  signInWithPassword: vi.fn(),
  signUpWithPassword: vi.fn(),
  signInWithApple: vi.fn(),
  signInWithGoogle: vi.fn(),
  isAuthConfigured: true,
  missingEnvKeys: [] as string[],
}));

vi.mock('expo-router', () => ({
  Stack: {
    Screen: (props: MockProps) => React.createElement('stack-screen', props),
  },
  router: {
    canGoBack: vi.fn(() => false),
    back: vi.fn(),
    dismissTo: vi.fn(),
    push: vi.fn(),
    replace: vi.fn(),
  },
  useNavigation: () => ({ addListener: navigationState.addListener }),
}));

// The screen reads its params from the route itself (auth-screen-return-to.test.tsx says why).
vi.mock('@/lib/navigation-hooks', () => ({
  useIsFocused: () => true,
  useRoute: () => ({ key: 'auth-1', name: 'auth', params: paramsState.params }),
}));

vi.mock('expo-apple-authentication', () => ({
  AppleAuthenticationButton: ({ ...props }: MockProps) => React.createElement('apple-authentication-button', props),
  AppleAuthenticationButtonStyle: { WHITE: 'WHITE', BLACK: 'BLACK' },
  AppleAuthenticationButtonType: { SIGN_IN: 'SIGN_IN', SIGN_UP: 'SIGN_UP', CONTINUE: 'CONTINUE' },
}));

vi.mock('react-native', () => ({
  Keyboard: keyboard,
  AccessibilityInfo: { announceForAccessibility: () => undefined },
  Animated: (() => {
    class Value {
      value: number;
      constructor(value: number) { this.value = value; }
      setValue(value: number) { this.value = value; }
      interpolate() { return this; }
    }
    const animation = (value: Value, config: { toValue: number }) => ({
      start: (done?: () => void) => { value.value = config.toValue; done?.(); },
      stop: () => undefined,
    });
    return {
      Value,
      View: ({ children, ...props }: MockProps) => React.createElement('animated-view', props, children),
      timing: animation,
      loop: () => ({ start: () => undefined, stop: () => undefined }),
      add: (a: Value) => a,
      modulo: (a: Value) => a,
    };
  })(),
  Easing: { out: (fn: unknown) => fn, cubic: (t: number) => t, linear: (t: number) => t },
  ActivityIndicator: (props: MockProps) => React.createElement('activity-indicator', props),
  Image: (props: MockProps) => React.createElement('image', props),
  Linking: linking,
  Platform: {
    get OS() {
      return platformState.os;
    },
    select: (obj: Record<string, unknown>) => obj[platformState.os] || obj.default,
  },
  Pressable: ({ children, style, ...props }: MockProps) =>
    React.createElement('pressable', {
      ...props,
      style: resolvePressableStyle(style),
    }, children),
  ScrollView: ({ children, ...props }: MockProps) => React.createElement('scrollview', props, children),
  StyleSheet: { absoluteFill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } },
  Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  TextInput: (props: MockProps) => React.createElement('textinput', props),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }),
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 24, left: 0, right: 0 }),
}));

vi.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children, ...props }: MockProps) =>
    React.createElement('linear-gradient', props, children),
}));

vi.mock('react-native-svg', () => ({
  default: ({ children, ...props }: MockProps) => React.createElement('svg', props, children),
  Path: (props: MockProps) => React.createElement('path', props),
}));

vi.mock('expo-status-bar', () => ({
  StatusBar: (props: MockProps) => React.createElement('status-bar', props),
}));

vi.mock('lucide-react-native', () => ({
  AlertCircle: (props: MockProps) => React.createElement('alert-circle-icon', props),
  ArrowLeft: (props: MockProps) => React.createElement('arrow-left-icon', props),
  ChevronLeft: (props: MockProps) => React.createElement('chevron-left-icon', props),
  Share: (props: MockProps) => React.createElement('share-icon', props),
  Share2: (props: MockProps) => React.createElement('share2-icon', props),
  Eye: (props: MockProps) => React.createElement('eye-icon', props),
  LockKeyhole: (props: MockProps) => React.createElement('lock-icon', props),
  Mail: (props: MockProps) => React.createElement('mail-icon', props),
  Sparkles: (props: MockProps) => React.createElement('sparkles-icon', props),
  WandSparkles: (props: MockProps) => React.createElement('wand-icon', props),
  X: (props: MockProps) => React.createElement('x-icon', props),
}));

vi.mock('@/lib/auth', () => ({
  // A fresh object each render, as the provider's context value is once the user changes.
  useAuth: () => ({ ...authState }),
}));

vi.mock('@/lib/apple-auth', () => ({
  isAppleAuthCanceled: () => false,
}));

vi.mock('@/lib/google-auth', () => ({
  isGoogleAuthCanceled: () => false,
}));

vi.mock('@/lib/onboarding', () => analytics);

vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  useQueryClient: () => queryCache,
}));

/**
 * The invite a shared link left on the phone: read from its store just after the page is
 * drawn, so its notice reaches the page a moment after the first frame.
 */
const sharedInvite = vi.hoisted(() => ({
  notice: null as null | { title: string; body: string; tone: 'info' },
}));
vi.mock('@/lib/shared-invite-notice', () => ({
  readSharedInviteNotice: async () => sharedInvite.notice,
}));
const SHARED_INVITE = {
  title: 'Joining through a shared link',
  body: 'This link carries an invite: the person who shared it may earn bonus credits if you join.',
  tone: 'info' as const,
};
afterEach(() => {
  sharedInvite.notice = null;
});

vi.mock('@/components/media-wall', async () => {
  const actual = await vi.importActual<typeof import('../components/media-wall')>('../components/media-wall');
  return { ...actual, MediaWall: (props: MockProps) => React.createElement('media-wall', props) };
});

const keyboard = vi.hoisted(() => ({ dismiss: vi.fn() }));

const hardwareBack = vi.hoisted(() => ({ handler: null as null | (() => void) }));
vi.mock('@/lib/use-hardware-back', () => ({
  useHardwareBack: (_enabled: boolean, handler: () => void) => {
    hardwareBack.handler = handler;
  },
}));

vi.mock('../assets/images/sign-in-wall/wall-01.jpg', () => ({ default: 1 }));
// The phone's pending invite, in memory.
const secureStore = vi.hoisted(() => new Map<string, string>());
vi.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => secureStore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    secureStore.set(key, value);
  },
  deleteItemAsync: async (key: string) => {
    secureStore.delete(key);
  },
}));
// The phone's record of whether its account has had the welcome credits: none.
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: () => Promise.resolve(null),
    setItem: () => Promise.resolve(),
    removeItem: () => Promise.resolve(),
  },
}));

import AuthRoute from '../app/auth';
import JoinScreen from '../app/join';
import { EmailSignInForm } from '../components/email-sign-in-form';
import { SIGN_IN_LANDED_WAIT_MS } from '../components/sign-in-wall';
import { MEDIA_WALL_TILES, mediaWallColumn, mediaWallGeometry } from '../components/media-wall';
import { signInOpensOnEmailForm } from '../lib/join-navigation';
import { clearCreatorSetupAnswers, peekCreatorSetupAnswers } from '../lib/creator-setup-answers';
import { markWelcomeReturn, welcomeReturnPath } from '../lib/welcome-popup';
import { keepWelcomeOffer, resetWelcomeOfferForTests } from '../lib/welcome-offer';
import { endWelcomePromise, resetWelcomePromiseForTests } from '../lib/welcome-promise';

// The phone's welcome-credit record is a module singleton: each test starts on a fresh launch.
afterEach(() => {
  resetWelcomePromiseForTests();
  resetWelcomeOfferForTests();
});

async function routerMock() {
  const { router } = await import('expo-router');
  for (const fn of [router.replace, router.back, router.dismissTo, router.push]) vi.mocked(fn).mockClear();
  vi.mocked(router.canGoBack).mockReturnValue(true);
  return router;
}

function render(element: React.ReactElement) {
  let tree: renderer.ReactTestRenderer | undefined;
  renderer.act(() => {
    tree = renderer.create(element);
  });
  return tree!;
}

describe('the sign-in wall of creations', () => {
  it('covers the screen at both ends of every column\'s slide, so the loop never shows a gap', () => {
    for (const [width, height] of [[320, 568], [390, 844], [430, 932], [1024, 1366]]) {
      const g = mediaWallGeometry(width, height);
      // A column spans [top + o, top + o + 2·cycle] for o in [-cycle, 0]; the tilt needs a margin.
      const margin = height * 0.12;
      expect(g.top).toBeLessThanOrEqual(-margin);
      expect(g.top - g.cycle + 2 * g.cycle).toBeGreaterThanOrEqual(height + margin);
      // Wide enough that the screen, turned by the tilt, stays inside the wall.
      const tilt = (10 * Math.PI) / 180;
      expect(g.wallWidth).toBeGreaterThanOrEqual(width * Math.cos(tilt) + height * Math.sin(tilt));
    }
  });

  it('ships twelve pictures, six to each of five columns, and never the same one in neighbouring columns', () => {
    expect(MEDIA_WALL_TILES).toHaveLength(12);
    for (let column = 0; column < 5; column += 1) {
      const own = mediaWallColumn(column);
      expect(new Set(own).size).toBe(6);
      if (column === 4) continue;
      const next = new Set(mediaWallColumn(column + 1));
      expect(own.some((tile) => next.has(tile))).toBe(false);
    }
  });
});

describe('which sign-in the route opens on (owner, 2026-11-08: one full-screen page)', () => {
  it('opens on the page, and on the email form only after "Sign in with email"', () => {
    expect(signInOpensOnEmailForm(undefined)).toBe(false);
    expect(signInOpensOnEmailForm('0')).toBe(false);
    expect(signInOpensOnEmailForm('1')).toBe(true);
    expect(signInOpensOnEmailForm(['1'])).toBe(true);
  });

  beforeEach(() => {
    platformState.os = 'ios';
    authState.user = null;
    paramsState.params = {};
    authState.signInWithApple.mockReset();
    authState.signInWithApple.mockResolvedValue(undefined);
    authState.signInWithGoogle.mockReset();
    authState.signInWithGoogle.mockResolvedValue(undefined);
    analytics.trackOnboardingEvent.mockClear();
    navigationState.listeners.clear();
  });

  it('draws the wall, the headline and the three ways in for a plain "Sign in"', () => {
    paramsState.params = { returnTo: '/profile' };
    const tree = render(<AuthRoute />);
    expect(tree.root.findAllByType('media-wall' as never)).toHaveLength(1);
    expect(JSON.stringify(tree.toJSON())).toContain('Start\\nfilling your');
    expect(tree.root.findByProps({ accessibilityLabel: 'Continue with Apple' }).props.buttonStyle).toBe('WHITE');
    expect(tree.root.findAllByProps({ accessibilityLabel: 'Continue with Google' }).length).toBeGreaterThan(0);
    expect(tree.root.findAllByProps({ accessibilityLabel: 'Email' })).toHaveLength(0);
  });

  it('promises the welcome credits, unless an account has signed in on this phone (owner 11-09)', () => {
    paramsState.params = { returnTo: '/profile' };
    let tree = render(<JoinScreen />);
    expect(JSON.stringify(tree.toJSON())).toContain('Join free and get ');
    expect(JSON.stringify(tree.toJSON())).toContain('25 credits');
    // The amount is the server's (owner 12-27).
    renderer.act(() => {
      void keepWelcomeOffer({ credits: 60 });
    });
    expect(JSON.stringify(tree.toJSON())).toContain('60 credits');
    renderer.act(() => tree.unmount());

    renderer.act(() => {
      endWelcomePromise();
    });
    tree = render(<JoinScreen />);
    const text = JSON.stringify(tree.toJSON());
    expect(text).toContain('Sign in or join free to start creating.');
    expect(text).not.toMatch(/\d+ credits/);
    renderer.act(() => tree.unmount());
  });

  /** The email half's form, where the fields and its own Apple and Google sit. */
  const form = (tree: renderer.ReactTestRenderer) => tree.root.findByType(EmailSignInForm);
  const formIsInFront = (tree: renderer.ReactTestRenderer) => {
    const layer = tree.root.findAll((node) => node.props.pointerEvents !== undefined
      && node.findAllByType(EmailSignInForm).length > 0)[0];
    return layer.props.pointerEvents === 'auto';
  };
  const leave = () => renderer.act(() => {
    navigationState.emit('removed');
  });
  const events = () => analytics.trackOnboardingEvent.mock.calls.map((call) => call[1]);
  async function typeAndSignIn(tree: renderer.ReactTestRenderer) {
    renderer.act(() => {
      form(tree).findByProps({ accessibilityLabel: 'Email' }).props.onChangeText('creator@example.com');
      form(tree).findByProps({ accessibilityLabel: 'Password' }).props.onChangeText('a-good-password');
    });
    renderer.act(() => {
      form(tree).findByProps({ accessibilityLabel: 'Sign in' }).props.onPress();
    });
  }

  it('turns the same page into the email form, over the same moving wall, and back again', async () => {
    const router = await routerMock();
    paramsState.params = { returnTo: '/profile' };
    const tree = render(<AuthRoute />);
    expect(tree.root.findAllByType(EmailSignInForm)).toHaveLength(0);
    renderer.act(() => {
      tree.root.findAllByProps({ accessibilityLabel: 'Sign in with email' })[0].props.onPress();
    });
    // No new screen: the form is the page's second half, in front now, over the one wall.
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
    expect(formIsInFront(tree)).toBe(true);
    expect(tree.root.findAllByType('media-wall' as never)).toHaveLength(1);
    // Its X, and Android's back, turn the page back rather than leave it.
    renderer.act(() => {
      form(tree).findByProps({ accessibilityLabel: 'Back to all sign-in options' }).props.onPress();
    });
    expect(formIsInFront(tree)).toBe(false);
    expect(router.back).not.toHaveBeenCalled();
  });

  it('opens on the email half for email=1, with Apple and Google under the form', () => {
    paramsState.params = { email: '1' };
    const tree = render(<AuthRoute />);
    expect(formIsInFront(tree)).toBe(true);
    expect(form(tree).findAllByProps({ accessibilityLabel: 'Email' }).length).toBeGreaterThan(0);
    expect(form(tree).findAllByProps({ accessibilityLabel: 'Continue with Apple' }).length).toBeGreaterThan(0);
    expect(tree.root.findAllByProps({ accessibilityLabel: 'Switch to sign up' })).toHaveLength(0);
  });

  it('says why on the page when a redirect sent the person back (most return with Apple or Google)', () => {
    paramsState.params = { notice: 'signed-out', returnTo: '/profile' };
    const tree = render(<AuthRoute />);
    expect(tree.root.findAllByType('media-wall' as never)).toHaveLength(1);
    expect(JSON.stringify(tree.toJSON())).toContain('signed out');
  });

  // Seen on the simulator, 2026-11-10: the page kept only the notice it was drawn with, and the
  // invite's arrives a moment later from the phone's store, so it never showed.
  it('says a shared link carried an invite once the phone has read it, before anyone joins', async () => {
    sharedInvite.notice = SHARED_INVITE;
    paramsState.params = { returnTo: '/creators/invitecheck' };
    const tree = render(<AuthRoute />);
    await renderer.act(async () => {});
    const text = JSON.stringify(tree.toJSON());
    expect(text).toContain('Joining through a shared link');
    expect(text).toContain('may earn bonus credits if you join');
  });

  it('says it on the email half too, which has Apple and Google under the form', async () => {
    sharedInvite.notice = SHARED_INVITE;
    paramsState.params = { email: '1', returnTo: '/creators/invitecheck' };
    const tree = render(<AuthRoute />);
    await renderer.act(async () => {});
    expect(formIsInFront(tree)).toBe(true);
    expect(form(tree).findAll((node) => node.props.title === SHARED_INVITE.title).length).toBeGreaterThan(0);
  });

  it("keeps a redirect's own notice over the invite's", async () => {
    sharedInvite.notice = SHARED_INVITE;
    paramsState.params = { notice: 'signed-out', returnTo: '/profile' };
    const tree = render(<AuthRoute />);
    await renderer.act(async () => {});
    const text = JSON.stringify(tree.toJSON());
    expect(text).toContain('signed out');
    expect(text).not.toContain('Joining through a shared link');
  });

  it('starts Apple as a sign-up and, once it lands, goes on through the name and credits, then back', async () => {
    const router = await routerMock();
    paramsState.params = { returnTo: '/post/post-1' };
    const tree = render(<AuthRoute />);
    await renderer.act(async () => {
      tree.root.findAllByProps({ accessibilityLabel: 'Continue with Apple' })[0].props.onPress();
    });
    expect(authState.signInWithApple).toHaveBeenCalledWith('signup');
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledWith({ pathname: '/onboarding', params: { returnTo: '/post/post-1' } });
    expect(events()).toEqual(['screen_viewed', 'auth_started', 'auth_succeeded']);
  });

  it('steps aside to the return for an account that opened the page signed in', async () => {
    const router = await routerMock();
    paramsState.params = { returnTo: '/profile' };
    authState.user = { id: 'user-1' };
    render(<AuthRoute />);
    expect(router.dismissTo).toHaveBeenCalledWith('/profile');
    expect(router.replace).not.toHaveBeenCalled();
  });

  // Review of #731, blocking 2: onboarding's own "Continue" asks for an account with
  // `returnTo=/onboarding`; a sign-in goes back to that onboarding, not a second over it.
  it('goes back to an onboarding that asked for the account, never a second one over it', async () => {
    const router = await routerMock();
    paramsState.params = { returnTo: '/onboarding' };
    const tree = render(<AuthRoute />);
    await renderer.act(async () => {
      tree.root.findAllByProps({ accessibilityLabel: 'Continue with Apple' })[0].props.onPress();
    });
    expect(router.dismissTo).toHaveBeenCalledWith('/onboarding');
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("keeps a redirect's in-place return through onboarding", async () => {
    const router = await routerMock();
    paramsState.params = { notice: 'signed-out', returnTo: '/viewer?initialId=post-b', inPlace: '1' };
    const tree = render(<AuthRoute />);
    await renderer.act(async () => {
      tree.root.findAllByProps({ accessibilityLabel: 'Continue with Apple' })[0].props.onPress();
    });
    expect(router.replace).toHaveBeenCalledWith({
      pathname: '/onboarding',
      params: { returnTo: '/viewer?initialId=post-b', inPlace: '1' },
    });
  });

  // Review of #731, blocking 1: a sign-in under way holds both halves still, and lands once.
  it('holds the X, Back and Close while an email sign-in runs, then moves on exactly once', async () => {
    const router = await routerMock();
    paramsState.params = { returnTo: '/profile' };
    let land: () => void = () => {};
    authState.signInWithPassword.mockReset();
    authState.signInWithPassword.mockImplementation(() => new Promise<void>((resolve) => {
      land = () => {
        authState.user = { id: 'user-1' };
        resolve();
      };
    }));
    const tree = render(<AuthRoute />);
    renderer.act(() => {
      tree.root.findAllByProps({ accessibilityLabel: 'Sign in with email' })[0].props.onPress();
    });
    await typeAndSignIn(tree);
    // The form's X is held, and neither Back nor the page's Close does anything.
    expect(form(tree).findByProps({ accessibilityLabel: 'Back to all sign-in options' }).props.disabled).toBe(true);
    renderer.act(() => hardwareBack.handler?.());
    expect(formIsInFront(tree)).toBe(true);
    renderer.act(() => {
      tree.root.findAllByProps({ accessibilityLabel: 'Close' })[0].props.onPress?.();
    });
    expect(router.back).not.toHaveBeenCalled();
    await renderer.act(async () => land());
    renderer.act(() => tree.update(<AuthRoute />));
    // One move: back to the return, as email always went; never onboarding on top as well.
    expect(router.dismissTo).toHaveBeenCalledTimes(1);
    expect(router.dismissTo).toHaveBeenCalledWith('/profile');
    expect(router.replace).not.toHaveBeenCalled();
    expect(events()).toEqual(['screen_viewed', 'auth_started', 'auth_succeeded']);
  });

  it('counts one start and one cancel for a visit that tried two ways and left', async () => {
    authState.signInWithApple.mockReset();
    authState.signInWithApple.mockRejectedValue(new Error('nonce mismatch'));
    authState.signInWithPassword.mockReset();
    authState.signInWithPassword.mockRejectedValue(new Error('Invalid login credentials'));
    const tree = render(<AuthRoute />);
    await renderer.act(async () => {
      tree.root.findAllByProps({ accessibilityLabel: 'Continue with Apple' })[0].props.onPress();
    });
    renderer.act(() => {
      tree.root.findAllByProps({ accessibilityLabel: 'Sign in with email' })[0].props.onPress();
    });
    await typeAndSignIn(tree);
    await renderer.act(async () => undefined);
    leave();
    leave();
    expect(events()).toEqual(['screen_viewed', 'auth_started', 'auth_canceled']);
  });

  it('closes back to the page beneath once no sign-in is running', async () => {
    const router = await routerMock();
    let fail: () => void = () => {};
    authState.signInWithGoogle.mockReset();
    authState.signInWithGoogle.mockImplementation(() => new Promise<void>((_, reject) => {
      fail = () => reject(new Error('network'));
    }));
    const tree = render(<AuthRoute />);
    renderer.act(() => {
      tree.root.findAllByProps({ accessibilityLabel: 'Continue with Google' })[0].props.onPress();
    });
    renderer.act(() => hardwareBack.handler?.());
    expect(router.back).not.toHaveBeenCalled();
    await renderer.act(async () => fail());
    renderer.act(() => hardwareBack.handler?.());
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  it('turns back with the keyboard put away, so it covers neither Apple nor Google', async () => {
    const tree = render(<AuthRoute />);
    renderer.act(() => {
      tree.root.findAllByProps({ accessibilityLabel: 'Sign in with email' })[0].props.onPress();
    });
    keyboard.dismiss.mockClear();
    renderer.act(() => hardwareBack.handler?.());
    expect(keyboard.dismiss).toHaveBeenCalledTimes(1);
    expect(formIsInFront(tree)).toBe(false);
  });

  it('sends a guest from the join route to the email form with the name and credits still ahead', async () => {
    const router = await routerMock();
    paramsState.params = { returnTo: '/create/image?remix=gen-1' };
    authState.signInWithPassword.mockReset();
    authState.signInWithPassword.mockResolvedValue(undefined);
    const tree = render(<JoinScreen />);
    renderer.act(() => {
      tree.root.findAllByProps({ accessibilityLabel: 'Sign in with email' })[0].props.onPress();
    });
    expect(router.push).not.toHaveBeenCalled();
    await typeAndSignIn(tree);
    await renderer.act(async () => undefined);
    expect(router.dismissTo).toHaveBeenCalledWith(`/onboarding?returnTo=${encodeURIComponent('/create/image?remix=gen-1')}`);
  });
});

describe('Have an invite code? (owner, 2026-11-11)', () => {
  const PENDING_KEY = 'magicbooklet.referral.pending.v1';
  const flush = () => renderer.act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const textOf = (tree: renderer.ReactTestRenderer) => JSON.stringify(tree.toJSON());
  const pressText = (tree: renderer.ReactTestRenderer, label: string) => {
    const button = tree.root.findAll((node) => String(node.type) === 'pressable'
      && node.findAll((child) => String(child.type) === 'text' && child.props.children === label).length > 0)[0];
    if (!button) throw new Error(`No button reads ${label}`);
    return renderer.act(async () => {
      (button.props.onPress as () => void)();
    });
  };
  const codeField = (tree: renderer.ReactTestRenderer) => tree.root.findAllByProps({ accessibilityLabel: 'Invite code' })
    .find((node) => String(node.type) === 'textinput');
  const apply = (tree: renderer.ReactTestRenderer) => renderer.act(async () => {
    (tree.root.findByProps({ accessibilityLabel: 'Apply invite code' }).props.onPress as () => void)();
  });

  beforeEach(() => {
    secureStore.clear();
    authState.user = null;
    paramsState.params = {};
    authState.api.recordReferralVisit.mockReset();
  });

  it('stays closed until asked for, then saves a typed code as this phone’s invite', async () => {
    authState.api.recordReferralVisit.mockResolvedValue({
      success: true,
      visitToken: '11111111-1111-4111-8111-111111111111',
      code: 'a43ea71e6475',
      shortCode: 'K7P2QX',
      expiresAt: '2099-01-01T00:00:00.000Z',
      program: { inviterPercent: 5, inviteeFirstPurchasePercent: 10, attributionWindowDays: 30 },
    });
    const tree = render(<AuthRoute />);
    await flush();
    expect(codeField(tree)).toBeUndefined();

    await pressText(tree, 'Have an invite code?');
    renderer.act(() => {
      codeField(tree)!.props.onChangeText(' k7p2-qx ');
    });
    await apply(tree);
    await flush();

    expect(authState.api.recordReferralVisit).toHaveBeenCalledWith({ code: 'K7P2QX', source: 'mobile', kind: 'code' });
    expect(textOf(tree)).toContain('Invite saved. Create your new account to get 10% bonus credits on your first top-up.');
    expect(codeField(tree)).toBeUndefined();
    expect(JSON.parse(secureStore.get(PENDING_KEY)!)).toMatchObject({ code: 'a43ea71e6475', shortCode: 'K7P2QX', visitToken: '11111111-1111-4111-8111-111111111111' });
    renderer.act(() => tree.unmount());
  });

  it('says what is wrong without asking the server when what was typed cannot be a code', async () => {
    const tree = render(<AuthRoute />);
    await flush();
    await pressText(tree, 'Have an invite code?');
    renderer.act(() => {
      codeField(tree)!.props.onChangeText('hello there');
    });
    await apply(tree);

    expect(textOf(tree)).toContain('Enter the 6-character invite code, or paste the invite link you received.');
    expect(authState.api.recordReferralVisit).not.toHaveBeenCalled();
    renderer.act(() => tree.unmount());
  });

  it('keeps the invite the phone held when the typed code is not found', async () => {
    const held = {
      code: 'b1c2d3e4f5a6',
      capturedAt: new Date().toISOString(),
      kind: 'invite',
      visitToken: '22222222-2222-4222-8222-222222222222',
      expiresAt: '2099-01-01T00:00:00.000Z',
    };
    secureStore.set(PENDING_KEY, JSON.stringify(held));
    authState.api.recordReferralVisit.mockRejectedValue(Object.assign(new Error('Referral code not found.'), { status: 404 }));
    const tree = render(<AuthRoute />);
    await flush();

    expect(textOf(tree)).toContain('An invite is saved on this device. Enter a code to use a different one.');
    await pressText(tree, 'Use a different invite code');
    renderer.act(() => {
      codeField(tree)!.props.onChangeText('ZZZZZZ');
    });
    await apply(tree);
    await flush();

    expect(textOf(tree)).toContain('That invite code was not found. Check it with whoever invited you.');
    expect(JSON.parse(secureStore.get(PENDING_KEY)!)).toMatchObject({ code: 'b1c2d3e4f5a6', kind: 'invite' });
    renderer.act(() => tree.unmount());
  });
});

describe('the creator setup, asked before the page moves on (owner video, 2026-11-28)', () => {
  const profile = {
    id: 'user-1', username: 'maker', displayName: 'Maker', bio: null, avatarUrl: null, coverUrl: null,
    websiteUrl: null, twitterHandle: null, instagramHandle: null, tiktokHandle: null, location: null, credits: 25,
  };
  const welcome = (over: Record<string, unknown> = {}) => ({
    programKey: 'welcome-v1', status: 'claimed', amount: 25, promotionalAmount: 25, credits: 25,
    promotionalCredits: 0, claimedAt: null, identityComplete: true, ...over,
  });
  const originalApi = authState.api;
  const answering = (welcomeAnswer: Promise<unknown>) => {
    const api = {
      ...originalApi,
      getProfile: vi.fn(async () => profile),
      getWelcomeCredits: vi.fn(() => welcomeAnswer),
    };
    authState.api = api as typeof authState.api;
    return api;
  };
  const pressGoogle = (tree: renderer.ReactTestRenderer) => renderer.act(async () => {
    tree.root.findAll((node) => node.props.accessibilityLabel === 'Continue with Google' && typeof node.props.onPress === 'function')[0].props.onPress();
  });
  const googleBusy = (tree: renderer.ReactTestRenderer) => tree.root.findAll((node) => node.props.googleBusy !== undefined)[0].props.googleBusy;

  beforeEach(() => {
    platformState.os = 'android';
    authState.user = null;
    paramsState.params = { returnTo: '/post/post-1' };
    authState.signInWithGoogle.mockReset();
    authState.signInWithGoogle.mockResolvedValue(undefined);
    navigationState.listeners.clear();
    queryCache.setQueryData.mockClear();
    clearCreatorSetupAnswers();
    markWelcomeReturn(null);
  });

  afterEach(() => {
    authState.api = originalApi;
  });

  it('takes an account already set up straight back to the page that asked, never through the setup', async () => {
    const router = await routerMock();
    answering(Promise.resolve(welcome()));
    const tree = render(<AuthRoute />);
    await pressGoogle(tree);
    expect(router.replace).not.toHaveBeenCalled();
    expect(router.dismissTo).toHaveBeenCalledTimes(1);
    expect(router.dismissTo).toHaveBeenCalledWith('/post/post-1');
    // The answer it read is the one Home and the popup read next, not a second request.
    expect(queryCache.setQueryData).toHaveBeenCalledWith(['welcome-credits', 'user-1'], welcome());
    expect(peekCreatorSetupAnswers('user-1')).toBeNull();
  });

  it('sends an account with welcome credits still to claim back too, where the popup offers them', async () => {
    const router = await routerMock();
    answering(Promise.resolve(welcome({ status: 'eligible' })));
    const tree = render(<AuthRoute />);
    await pressGoogle(tree);
    expect(router.dismissTo).toHaveBeenCalledWith('/post/post-1');
    expect(welcomeReturnPath()).toBe('/post/post-1');
  });

  it('opens a new account’s setup with the answers handed over, so it starts on the name step', async () => {
    const router = await routerMock();
    const answer = welcome({ status: 'not_eligible', identityComplete: false });
    answering(Promise.resolve(answer));
    const tree = render(<AuthRoute />);
    await pressGoogle(tree);
    expect(router.replace).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledWith({ pathname: '/onboarding', params: { returnTo: '/post/post-1' } });
    expect(router.dismissTo).not.toHaveBeenCalled();
    expect(peekCreatorSetupAnswers('user-1')).toEqual({ profile, welcome: answer });
    expect(peekCreatorSetupAnswers('someone-else')).toBeNull();
  });

  it('leaves the question to the setup when the answers fail, handing nothing over', async () => {
    const router = await routerMock();
    answering(Promise.reject(new Error('offline')));
    const tree = render(<AuthRoute />);
    await pressGoogle(tree);
    expect(router.replace).toHaveBeenCalledWith({ pathname: '/onboarding', params: { returnTo: '/post/post-1' } });
    expect(peekCreatorSetupAnswers('user-1')).toBeNull();
  });

  it('keeps the spinner on Google until the page has moved on, and moves on once', async () => {
    const router = await routerMock();
    let answer!: (value: unknown) => void;
    answering(new Promise((resolve) => {
      answer = resolve;
    }));
    const tree = render(<AuthRoute />);
    await pressGoogle(tree);
    // Signed in, the setup still being asked: the page holds, busy, with nowhere gone yet.
    expect(googleBusy(tree)).toBe(true);
    expect(router.replace).not.toHaveBeenCalled();
    expect(router.dismissTo).not.toHaveBeenCalled();
    await renderer.act(async () => answer(welcome()));
    expect(router.dismissTo).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
  });

  // Review of #961: waiting for the whole sign-in (a guest's credits moved, the profile read, each
  // with its own 30 s timeout) could hold the page, with no way out, for most of a minute; moving
  // on the moment the session landed raced a new Apple account's name save. Now: once the session
  // lands, the page waits for the sign-in to end, SIGN_IN_LANDED_WAIT_MS at most.
  describe('once the session has landed', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    const land = async (tree: renderer.ReactTestRenderer) => {
      authState.user = { id: 'user-1' };
      await renderer.act(async () => {
        tree.update(<AuthRoute />);
      });
    };

    it('waits for the rest of the sign-in, at most the landed wait, then moves on once', async () => {
      const router = await routerMock();
      answering(Promise.resolve(welcome()));
      let finishSignIn!: () => void;
      authState.signInWithGoogle.mockReturnValue(new Promise<void>((resolve) => {
        finishSignIn = resolve;
      }));
      const tree = render(<AuthRoute />);
      await pressGoogle(tree);
      await land(tree);
      await renderer.act(async () => {
        await vi.advanceTimersByTimeAsync(SIGN_IN_LANDED_WAIT_MS - 1);
      });
      expect(router.dismissTo).not.toHaveBeenCalled();
      expect(googleBusy(tree)).toBe(true);
      await renderer.act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(router.dismissTo).toHaveBeenCalledTimes(1);
      expect(router.dismissTo).toHaveBeenCalledWith('/post/post-1');
      await renderer.act(async () => finishSignIn());
      expect(router.dismissTo).toHaveBeenCalledTimes(1);
      renderer.act(() => tree.unmount());
    });

    it('moves on as soon as the sign-in ends within that wait, and only once', async () => {
      const router = await routerMock();
      answering(Promise.resolve(welcome()));
      let finishSignIn!: () => void;
      authState.signInWithGoogle.mockReturnValue(new Promise<void>((resolve) => {
        finishSignIn = resolve;
      }));
      const tree = render(<AuthRoute />);
      await pressGoogle(tree);
      await land(tree);
      expect(router.dismissTo).not.toHaveBeenCalled();
      await renderer.act(async () => finishSignIn());
      expect(router.dismissTo).toHaveBeenCalledTimes(1);
      await renderer.act(async () => {
        await vi.advanceTimersByTimeAsync(SIGN_IN_LANDED_WAIT_MS);
      });
      expect(router.dismissTo).toHaveBeenCalledTimes(1);
      renderer.act(() => tree.unmount());
    });

    it('moves on at once when the sign-in fails after its session landed, holding the spinner until then', async () => {
      const router = await routerMock();
      let answer!: (value: unknown) => void;
      answering(new Promise((resolve) => {
        answer = resolve;
      }));
      let failSignIn!: (error: Error) => void;
      authState.signInWithGoogle.mockReturnValue(new Promise<void>((_resolve, reject) => {
        failSignIn = reject;
      }));
      const tree = render(<AuthRoute />);
      await pressGoogle(tree);
      await land(tree);
      // Moving a guest's credits failed after the session landed; the answers are on their way.
      await renderer.act(async () => failSignIn(new Error('merge failed')));
      expect(googleBusy(tree)).toBe(true);
      expect(router.dismissTo).not.toHaveBeenCalled();
      await renderer.act(async () => answer(welcome()));
      expect(router.dismissTo).toHaveBeenCalledTimes(1);
      expect(router.dismissTo).toHaveBeenCalledWith('/post/post-1');
      await renderer.act(async () => {
        await vi.advanceTimersByTimeAsync(SIGN_IN_LANDED_WAIT_MS);
      });
      expect(router.dismissTo).toHaveBeenCalledTimes(1);
      renderer.act(() => tree.unmount());
    });
  });

  it('leaves the question to the setup when an answer reads oddly', async () => {
    const router = await routerMock();
    const api = answering(Promise.resolve(welcome()));
    api.getProfile.mockResolvedValue(null as never);
    const tree = render(<AuthRoute />);
    await pressGoogle(tree);
    expect(router.replace).toHaveBeenCalledWith({ pathname: '/onboarding', params: { returnTo: '/post/post-1' } });
    expect(router.dismissTo).not.toHaveBeenCalled();
    expect(peekCreatorSetupAnswers('user-1')).toBeNull();
  });

  it('goes nowhere when something else took the page off the stack while the answers were read', async () => {
    const router = await routerMock();
    let answer!: (value: unknown) => void;
    answering(new Promise((resolve) => {
      answer = resolve;
    }));
    const tree = render(<AuthRoute />);
    await pressGoogle(tree);
    // A forced update, say, replaced the page meanwhile.
    renderer.act(() => {
      navigationState.emit('removed');
    });
    await renderer.act(async () => answer(welcome()));
    expect(router.dismissTo).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('asks the same of the join page’s email sign-in, whose return is the setup', async () => {
    const router = await routerMock();
    paramsState.params = { returnTo: '/create/image?remix=gen-1' };
    answering(Promise.resolve(welcome()));
    authState.signInWithPassword.mockReset();
    authState.signInWithPassword.mockResolvedValue(undefined);
    const tree = render(<JoinScreen />);
    renderer.act(() => {
      tree.root.findAllByProps({ accessibilityLabel: 'Sign in with email' })[0].props.onPress();
    });
    const form = tree.root.findByType(EmailSignInForm);
    renderer.act(() => {
      form.findByProps({ accessibilityLabel: 'Email' }).props.onChangeText('creator@example.com');
      form.findByProps({ accessibilityLabel: 'Password' }).props.onChangeText('a-good-password');
    });
    await renderer.act(async () => {
      form.findByProps({ accessibilityLabel: 'Sign in' }).props.onPress();
    });
    expect(router.dismissTo).toHaveBeenCalledWith('/create/image?remix=gen-1');
    expect(router.dismissTo).not.toHaveBeenCalledWith(expect.stringContaining('/onboarding'));
  });
});
