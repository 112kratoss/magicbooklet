(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type MockProps = { children?: React.ReactNode } & Record<string, unknown>;

vi.mock('react-native', () => ({
  Modal: ({ children, ...props }: MockProps) => React.createElement('modal', props, children),
  Platform: { OS: 'android' },
  Pressable: ({ children, ...props }: MockProps) => React.createElement('pressable', props, children),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
}));
vi.mock('@/components/ui', () => ({ AppText: ({ children, ...props }: MockProps) => React.createElement('app-text', props, children) }));
vi.mock('@/lib/motion', () => ({
  MotionView: ({ children, ...props }: MockProps) => React.createElement('motion', props, children),
  useSpringState: () => null,
}));

import { DialogHost } from '@/components/dialog';
import { showConfirmDialog, showMessageDialog } from '@/lib/dialog';

/** Android's dialog: there is one, whatever is asked meanwhile (`components/dialog.tsx`). */

let tree: renderer.ReactTestRenderer;
const all = (type: string) => tree.root.findAll((node) => String(node.type) === type);
const title = () => all('app-text')[0]?.props.children as string | undefined;
const press = (label: string) => act(async () => { (all('pressable').find((node) => node.props.accessibilityLabel === label)!.props.onPress as () => void)(); });
/** Asks, and keeps what it was answered; `undefined` while nobody has. */
const ask = (question: string) => {
  const asked: { answer?: boolean } = {};
  act(() => { void showConfirmDialog({ title: question, confirmLabel: 'Leave', cancelLabel: 'Stay' }).then((answer) => { asked.answer = answer; }); });
  return asked;
};

beforeEach(() => { act(() => { tree = renderer.create(<DialogHost />); }); });
afterEach(() => act(() => tree.unmount()));

describe('Android’s dialog', () => {
  it('answers what was asked by the button pressed, and Back as the way out', async () => {
    const left = ask('Leave this project?');
    expect(title()).toBe('Leave this project?');
    await press('Leave');
    expect(left.answer).toBe(true);
    expect(all('modal')[0]!.props.visible).toBe(false);

    const kept = ask('Leave this project?');
    await act(async () => { (all('modal')[0]!.props.onRequestClose as () => void)(); });
    expect(kept.answer).toBe(false);
  });

  // Second look at PR 1169, finding 3: nobody could answer the first any more, and what waited for it
  // waited for good: the editor of a project stayed on "Saving…".
  it('answers a question another takes the place of as not agreed to', async () => {
    const first = ask('Leave while it saves?');
    const second = ask('Leave this project?');
    await act(async () => undefined);
    expect(first.answer).toBe(false);
    expect(title()).toBe('Leave this project?');
    expect(second).toEqual({});
    await press('Leave');
    expect(second.answer).toBe(true);
    expect(first.answer).toBe(false);
  });

  it('puts away a notice another takes the place of, once', async () => {
    const onDismiss = vi.fn();
    act(() => showMessageDialog({ title: 'Saved as a draft', onDismiss }));
    const asked = ask('Leave this project?');
    expect(onDismiss).toHaveBeenCalledOnce();
    await press('Stay');
    expect(asked.answer).toBe(false);
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});
