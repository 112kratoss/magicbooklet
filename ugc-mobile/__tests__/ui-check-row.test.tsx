import React from 'react';
import renderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type MockProps = { children?: React.ReactNode } & Record<string, unknown>;

const haptic = vi.hoisted(() => ({ select: vi.fn() }));

vi.mock('expo-router', () => ({ Link: ({ children }: MockProps) => React.createElement('link', null, children) }));
vi.mock('lucide-react-native', () => ({
  Square: (props: MockProps) => React.createElement('square', props),
  SquareCheck: (props: MockProps) => React.createElement('square-check', props),
}));
vi.mock('react-native', () => ({
  Pressable: ({ children, ...props }: MockProps) => React.createElement('pressable', props, children),
  Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 24, left: 0, right: 0 }) }));
vi.mock('@/lib/haptics', () => ({ haptic }));

import { CheckRow } from '../components/ui';

describe('CheckRow', () => {
  beforeEach(() => { vi.clearAllMocks(); });
  const draw = (props: Partial<React.ComponentProps<typeof CheckRow>>) => {
    const onChange = vi.fn();
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => { tree = renderer.create(<CheckRow label="Edit it" checked={false} onChange={onChange} {...props} />); });
    const hosts = (type: string) => tree.root.findAll((node) => String(node.type) === type);
    return { onChange, hosts, row: hosts('pressable')[0].props };
  };

  it('is a checkbox that says its state, as tall as a finger, and answers with the other one', () => {
    const { row, hosts, onChange } = draw({ checked: true });
    expect(row).toMatchObject({ accessibilityRole: 'checkbox', accessibilityLabel: 'Edit it', accessibilityState: { checked: true, disabled: false } });
    expect(row.style({ pressed: false }).minHeight).toBeGreaterThanOrEqual(44);
    expect(hosts('square-check')).toHaveLength(1);
    renderer.act(() => row.onPress());
    expect(onChange).toHaveBeenCalledWith(false);
    expect(haptic.select).toHaveBeenCalledTimes(1);
    expect(draw({}).hosts('square')).toHaveLength(1);
  });

  it('says it cannot be changed', () => {
    expect(draw({ disabled: true }).row).toMatchObject({ disabled: true, accessibilityState: { checked: false, disabled: true } });
  });
});
