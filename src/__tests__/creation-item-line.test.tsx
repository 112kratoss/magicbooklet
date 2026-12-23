import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { CreationItemLine } from '@/app/showcase/CreationRail';

const creation = {
  generationId: 'gen-1',
  model: 'kling-4.5-preview',
  modelLabel: 'Kling 4.5 Preview',
  setup: [{ label: 'Aspect ratio', value: '16:9' }, { label: 'Resolution', value: '1080P' }],
  costCredits: 143,
};

/** What the line reads as, after the model's tile. */
const words = (container: HTMLElement) => Array.from(container.querySelectorAll('p > span[aria-hidden="true"]'))
  .slice(1)
  .map((part) => part.textContent);

describe('what a creation was made with, on one line', () => {
  it('runs the model into its settings with a dot between them', () => {
    const { container } = render(<CreationItemLine creation={creation} />);
    expect(words(container)).toEqual(['Kling 4.5 Preview', '· 16:9 · 1080P · 143 credits']);
  });

  // Wrapped in a shot's narrow panel, the second line began with that dot.
  it('stands them on a line of their own, with no dot before them, where it is asked to', () => {
    const { container } = render(<CreationItemLine creation={creation} stacked />);
    expect(words(container)).toEqual(['Kling 4.5 Preview', '16:9 · 1080P · 143 credits']);
    expect(container.querySelector('p > span:last-child')).toHaveClass('w-full');
  });

  it('is the model alone where nothing else is known', () => {
    const { container } = render(<CreationItemLine creation={{ generationId: 'gen-1', model: 'kling-4.5-preview', modelLabel: 'Kling 4.5 Preview' }} stacked />);
    expect(words(container)).toEqual(['Kling 4.5 Preview']);
  });
});
