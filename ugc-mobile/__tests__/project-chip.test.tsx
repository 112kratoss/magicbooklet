(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { describe, expect, it, vi } from 'vitest';

type MockProps = { children?: React.ReactNode } & Record<string, unknown>;

vi.mock('react-native', () => ({
  Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
}));
vi.mock('lucide-react-native', () => ({ Layers: () => React.createElement('layers') }));

import { ProjectChip, withSpokenProject } from '@/components/project-chip';

/** What a project's picture says of it on a card (owner, 2026-12-23). */
describe('a project’s chip', () => {
  const draw = (props: Partial<React.ComponentProps<typeof ProjectChip>> = {}) => {
    let tree!: renderer.ReactTestRenderer;
    act(() => { tree = renderer.create(<ProjectChip project={{ shotCount: 28, hasFinalCut: true }} {...props} />); });
    const one = (type: string) => tree.root.find((node) => String(node.type) === type).props;
    return { chip: one('view'), text: one('text').children };
  };

  it('counts the shots in words, and is spoken as one label', () => {
    const { chip, text } = draw();
    expect(text).toBe('Project · 28 shots');
    expect(chip).toMatchObject({ accessible: true, accessibilityLabel: 'Project with 28 shots', pointerEvents: 'none' });
    expect(draw({ project: { shotCount: 1, hasFinalCut: false } }).text).toBe('Project · 1 shot');
  });

  it('is the count alone on a tile, which says the words in its own label', () => {
    const { chip, text } = draw({ countOnly: true });
    expect(text).toBe(28);
    expect(chip.accessible).toBe(false);
    expect(withSpokenProject('Open King of Anime', { shotCount: 28, hasFinalCut: true })).toBe('Open King of Anime, project with 28 shots');
    expect(withSpokenProject('Open Neon street', null)).toBe('Open Neon street');
  });
});
