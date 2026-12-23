import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import ProjectChip from '@/app/showcase/ProjectChip';
import type { ShowcaseMediaItem } from '@/lib/showcase';

const cover = (project?: unknown): ShowcaseMediaItem => ({
  id: 'media-1', url: 'https://media.example/cut.mp4', mediaKind: 'video', project,
} as unknown as ShowcaseMediaItem);

describe('what a card says of a project', () => {
  it('says how many shots it has, and the same in words to a screen reader', () => {
    render(<ProjectChip mediaItems={[cover({ shotCount: 29, hasFinalCut: true })]} />);
    expect(screen.getByText('Project · 29 shots')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('Project with 29 shots')).toHaveClass('sr-only');
    // A press on it is the card's.
    expect(screen.getByTestId('project-chip')).toHaveClass('pointer-events-none');
  });

  it('gives the count alone where the card has no room, and still says what it counts', () => {
    render(<ProjectChip mediaItems={[cover({ shotCount: 1, hasFinalCut: false })]} countOnly className="absolute" />);
    expect(screen.getByText('1')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByText('Project with 1 shot')).toHaveClass('sr-only');
    expect(screen.getByTestId('project-chip')).toHaveClass('absolute');
  });

  it('says nothing on any other post, nor on an answer it cannot read', () => {
    const { container, rerender } = render(<ProjectChip mediaItems={[cover()]} />);
    expect(container).toBeEmptyDOMElement();
    for (const project of [{}, { shotCount: 0 }, { shotCount: '29' }, 'project']) {
      rerender(<ProjectChip mediaItems={[cover(project)]} />);
      expect(container, JSON.stringify(project)).toBeEmptyDOMElement();
    }
    rerender(<ProjectChip mediaItems={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
