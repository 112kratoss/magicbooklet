/**
 * Test double for `react-native-reanimated`. The real package re-exports
 * `react-native/index.js`, whose Flow syntax vitest cannot parse, so importing
 * it fails before a single assertion runs. Aliased globally in vitest.config.ts.
 *
 * Animated components render as string host elements, matching the
 * `React.createElement('view', …)` convention the react-native mocks in this
 * suite already use. Animated styles are resolved once at render time, so a
 * rendered tree shows the style the worklet would produce for the current
 * shared values — enough to assert layout intent without a UI thread.
 *
 * Suites needing to observe animation calls still `vi.mock` this module.
 */
import React from 'react';

type AnyProps = { children?: React.ReactNode } & Record<string, unknown>;

function hostComponent(tag: string) {
  const Component = ({ children, ...props }: AnyProps) =>
    React.createElement(tag, props, children);
  Component.displayName = tag;
  return Component;
}

export type SharedValue<T> = {
  value: T;
  get: () => T;
  set: (next: T | ((value: T) => T)) => void;
};

export function makeMutable<T>(initial: T): SharedValue<T> {
  const shared: SharedValue<T> = {
    value: initial,
    get: () => shared.value,
    set: (next) => {
      shared.value = typeof next === 'function' ? (next as (value: T) => T)(shared.value) : next;
    },
  };
  return shared;
}

export function useSharedValue<T>(initial: T): SharedValue<T> {
  return makeMutable(initial);
}

/** A ref with Reanimated's shape: callable as a ref, with `current` and `observe`. */
export function useAnimatedRef<T>() {
  const ref = ((node?: T) => {
    if (node) ref.current = node;
    return null;
  }) as ((node?: T) => null) & { current: T | null; observe: (observer: (tag: number | null) => void) => () => void };
  ref.current = null;
  ref.observe = () => () => {};
  return ref;
}

/** No scroll ever happens in a rendered test tree: the offset stays at the top. */
export function useScrollOffset(_ref?: unknown) {
  return makeMutable(0);
}

export function useDerivedValue<T>(factory: () => T): SharedValue<T> {
  return makeMutable(factory());
}

export function useAnimatedStyle<T>(factory: () => T): T {
  return factory();
}

export function useAnimatedProps<T>(factory: () => T): T {
  return factory();
}

/** Frames never arrive in a rendered test tree, so a frame callback is only ever switched on and off. */
export function useFrameCallback(_callback: (frame: { timeSincePreviousFrame: number | null }) => void, _autostart = true) {
  return { setActive: (_active: boolean) => {}, isActive: false, callbackId: -1 };
}

/** Reactions fire on the UI thread when a shared value changes, which a rendered test tree never does. */
export function useAnimatedReaction<T>(_prepare: () => T, _react: (value: T, previous: T | null) => void) {}

/** Closed keyboard: the state every test starts from unless it mocks this module. */
export function useAnimatedKeyboard() {
  return {
    height: { value: 0 },
    state: { value: KeyboardState.CLOSED },
  };
}

export const KeyboardState = {
  UNKNOWN: 0,
  OPENING: 1,
  OPEN: 2,
  CLOSING: 3,
  CLOSED: 4,
} as const;

export function withTiming<T>(toValue: T) {
  return toValue;
}

export function withSpring<T>(toValue: T) {
  return toValue;
}

export function withDelay<T>(_delay: number, animation: T) {
  return animation;
}

/** A loop never advances in a rendered test tree: the value is the first pass's end, like `withTiming`'s. */
export function withRepeat<T>(animation: T, _count?: number, _reverse?: boolean) {
  return animation;
}

export function withSequence<T>(...animations: T[]) {
  return animations[animations.length - 1];
}

export function cancelAnimation(_value: SharedValue<unknown>) {}

/** Nothing in a rendered test tree has been laid out, which is what `null` says. */
export function measure(_ref: unknown): { x: number; y: number; width: number; height: number; pageX: number; pageY: number } | null {
  return null;
}

export function scrollTo(_ref: unknown, _x: number, _y: number, _animated: boolean) {}

/** Curves are identity here: a rendered tree only ever shows the settled value. */
const identityEasing = (value: number) => value;

export const Easing = {
  bezier: () => identityEasing,
  linear: identityEasing,
  quad: identityEasing,
  ease: identityEasing,
  in: () => identityEasing,
  out: () => identityEasing,
  inOut: () => identityEasing,
};

export function runOnJS<T extends (...args: never[]) => unknown>(fn: T) {
  return fn;
}

export function runOnUI<T extends (...args: never[]) => unknown>(fn: T) {
  return fn;
}

/** Reanimated's own values: how an animation answers the phone's Reduce Motion setting. */
export const ReduceMotion = {
  System: 'system',
  Always: 'always',
  Never: 'never',
} as const;

export const Extrapolation = {
  CLAMP: 'clamp',
  EXTEND: 'extend',
  IDENTITY: 'identity',
} as const;

export function interpolate(
  value: number,
  inputRange: readonly number[],
  outputRange: readonly number[],
  extrapolation: string = Extrapolation.EXTEND,
) {
  if (inputRange.length < 2 || outputRange.length < 2) return outputRange[0] ?? 0;

  let upper = 1;
  while (upper < inputRange.length - 1 && value > inputRange[upper]) upper += 1;
  const lower = upper - 1;

  const inputSpan = inputRange[upper] - inputRange[lower];
  const progress = inputSpan === 0 ? 0 : (value - inputRange[lower]) / inputSpan;
  const clamped = extrapolation === Extrapolation.CLAMP
    ? Math.min(1, Math.max(0, progress))
    : progress;

  return outputRange[lower] + clamped * (outputRange[upper] - outputRange[lower]);
}

const Animated = {
  View: hostComponent('animated-view'),
  Text: hostComponent('animated-text'),
  ScrollView: hostComponent('animated-scroll-view'),
  Image: hostComponent('animated-image'),
  createAnimatedComponent: <P,>(Component: React.ComponentType<P>) => Component,
};

export default Animated;
