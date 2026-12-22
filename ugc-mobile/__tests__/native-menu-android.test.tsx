import React from 'react';
import renderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type MockProps = Record<string, unknown> & { children?: React.ReactNode };
type Measured = (x: number, y: number, width: number, height: number) => void;

const box = vi.hoisted(() => ({ measured: [196, 412, 148, 48] as number[] }));

vi.mock('react-native', async () => {
  const { createElement, forwardRef, useImperativeHandle } = await import('react');
  return {
    View: forwardRef(function View({ children, ...props }: MockProps, ref) {
      useImperativeHandle(ref, () => ({ measureInWindow: (read: Measured) => read(...(box.measured as [number, number, number, number])) }));
      return createElement('view', props, children);
    }),
  };
});
vi.mock('@/components/anchored-menu', () => ({ AnchoredMenu: (props: MockProps) => React.createElement('anchored-menu', props) }));

import { NativeMenu } from '../components/native-menu.android';
import { buildAnimeStudioSettingsMenu } from '../lib/anime-studio-settings-menu';

const onFallbackPress = vi.fn();
const onChange = vi.fn();
const model = buildAnimeStudioSettingsMenu({ durationSeconds: 10, quality: '480p' }, onChange);

function mount() {
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => {
    tree = renderer.create(
      <NativeMenu
        model={model}
        trigger="button"
        accessibilityLabel="Length and quality, 10 seconds, 480p"
        renderButton={(open) => React.createElement('chip', { onPress: open })}
        onFallbackPress={onFallbackPress}
      />,
    );
  });
  return tree;
}
const host = (tree: renderer.ReactTestRenderer, type: string) => tree.root.findAll((node) => String(node.type) === type)[0];

describe("Android's menu from a button with words of its own", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    box.measured = [196, 412, 148, 48];
  });

  it("grows out of the button's own box, as wide as its words, and goes when it has left", () => {
    const tree = mount();
    expect(host(tree, 'anchored-menu')).toBeUndefined();
    renderer.act(() => { host(tree, 'chip').props.onPress(); });
    expect(host(tree, 'anchored-menu').props).toMatchObject({
      anchor: { x: 196, y: 412, width: 148, height: 48 }, model, open: true, accessibilityLabel: 'Length and quality, 10 seconds, 480p',
    });
    renderer.act(() => { host(tree, 'anchored-menu').props.onDismiss(); });
    // Closed, and still drawn until its exit has played.
    expect(host(tree, 'anchored-menu').props.open).toBe(false);
    renderer.act(() => { host(tree, 'anchored-menu').props.onExited(); });
    expect(host(tree, 'anchored-menu')).toBeUndefined();
    expect(onFallbackPress).not.toHaveBeenCalled();
  });

  it('opens the sheet when the button cannot be measured', () => {
    box.measured = [0, 0, 0, 0];
    const tree = mount();
    renderer.act(() => { host(tree, 'chip').props.onPress(); });
    expect(onFallbackPress).toHaveBeenCalledTimes(1);
    expect(host(tree, 'anchored-menu')).toBeUndefined();
  });
});
