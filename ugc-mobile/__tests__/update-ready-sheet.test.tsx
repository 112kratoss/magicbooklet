// Define React Native development globals for react-test-renderer.
(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type MockProps = { children?: React.ReactNode } & Record<string, unknown>;

const mocks = vi.hoisted(() => ({
  dismissKeyboard: vi.fn(),
  back: { enabled: false, handler: () => undefined as void },
}));

vi.mock('react-native', () => ({
  Keyboard: { dismiss: mocks.dismissKeyboard },
  Platform: { OS: 'ios' },
  StatusBar: { currentHeight: 0 },
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
}));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 55, bottom: 24, left: 0, right: 0 }),
}));
// The sheet's motion and drag have tests of their own; here they only need to be there.
vi.mock('@/components/sheet-chrome', () => ({
  SheetBackdrop: ({ label, onPress }: MockProps) => React.createElement('backdrop', { label, onPress }),
  SheetGrabber: () => React.createElement('sheet-grabber'),
  SheetPanel: ({ children, ...props }: MockProps) => React.createElement('sheet-panel', props, children),
  sheetMotion: () => ({ panel: {}, backdrop: {} }),
  sheetPanelStyle: () => ({}),
  useSheetDismissDrag: () => ({ contentPanHandlers: {} }),
  useSheetPresentation: ({ visible }: { visible: boolean }) => ({ rendered: visible, onPanelLayout: () => undefined }),
}));
vi.mock('@/components/ui', () => ({
  AppText: ({ children }: MockProps) => React.createElement('text', {}, children),
  PrimaryButton: (props: MockProps) => React.createElement('button', props),
  SecondaryButton: (props: MockProps) => React.createElement('button', props),
}));
vi.mock('@/lib/motion', () => ({ useReducedMotion: () => false }));
vi.mock('@/lib/theme-context', () => ({ useAppTheme: () => ({ colors: {} }) }));
vi.mock('@/lib/use-hardware-back', () => ({
  useHardwareBack: (enabled: boolean, handler: () => void) => { mocks.back = { enabled, handler }; },
}));

import { UpdateReadySheet } from '../components/update-ready-sheet';

const onDismiss = vi.fn();
const onUpdate = vi.fn();

function draw({ critical = false, visible = true } = {}) {
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(
      <UpdateReadySheet critical={critical} onDismiss={onDismiss} onUpdate={onUpdate} visible={visible} />,
    );
  });
  return tree;
}

function texts(tree: renderer.ReactTestRenderer) {
  return tree.root.findAll((node) => String(node.type) === 'text').map((node) => node.props.children);
}

function press(tree: renderer.ReactTestRenderer, label: string) {
  const [target] = tree.root.findAll((node) => typeof node.type === 'string' && node.props.label === label);
  act(() => target.props.onPress());
}

beforeEach(() => { vi.clearAllMocks(); });

describe('the update sheet', () => {
  it('draws nothing while no update asks', () => {
    expect(draw({ visible: false }).toJSON()).toBeNull();
    expect(mocks.dismissKeyboard).not.toHaveBeenCalled();
  });

  it('says what updating does, and offers Update now and Not now', () => {
    const tree = draw();
    expect(texts(tree)).toEqual(['An update is ready', 'The app restarts and opens on Home.']);
    expect(mocks.dismissKeyboard).toHaveBeenCalledTimes(1);

    press(tree, 'Update now');
    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(onDismiss).not.toHaveBeenCalled();

    press(tree, 'Not now');
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('says when the update is an important fix', () => {
    expect(texts(draw({ critical: true }))[0]).toBe('An important fix is ready');
  });

  it('takes a tap outside and Android’s back key as Not now', () => {
    const tree = draw();
    press(tree, 'Dismiss the update prompt');
    expect(mocks.back.enabled).toBe(true);
    act(() => mocks.back.handler());
    expect(onDismiss).toHaveBeenCalledTimes(2);
    expect(onUpdate).not.toHaveBeenCalled();
  });
});
