import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { CreatorLayoutBadge, CreatorLayoutNote, CreatorMediaReferenceTile, type CreatorTileLayoutRole } from '@/components/CreatorColumn';
import { LAYOUT_REFERENCE_WORDS } from '../../ugc-mobile/lib/layout-reference/layout-reference';

/**
 * A reference video's tile in the video creator, where the run can take a clip as its layout:
 * the chip that marks it, the marked tile, and the lines under the clips.
 */

const NAME = 'Video reference 2';
const role = (marked: boolean, onToggle = () => {}): CreatorTileLayoutRole => ({
  accent: 'video',
  marked,
  words: marked ? LAYOUT_REFERENCE_WORDS.unmark : LAYOUT_REFERENCE_WORDS.mark,
  label: marked ? LAYOUT_REFERENCE_WORDS.unmarkLabel(NAME) : LAYOUT_REFERENCE_WORDS.markLabel(NAME),
  badge: LAYOUT_REFERENCE_WORDS.badge,
  onToggle,
});

function renderTile(layout?: CreatorTileLayoutRole) {
  return render(
    <ul>
      <CreatorMediaReferenceTile
        preview={<button type="button" aria-label={`Preview ${NAME}`} />}
        displayName={NAME}
        line="2.0s clip"
        onRemove={() => {}}
        layout={layout}
      />
    </ul>,
  );
}

describe('a reference video’s layout chip', () => {
  it('offers to use the clip as the layout, named for a reader by its clip', () => {
    const onToggle = vi.fn();
    renderTile(role(false, onToggle));

    const chip = screen.getByRole('button', { name: 'Use as layout: Video reference 2' });
    expect(chip).toHaveTextContent('Use as layout');
    // An unmarked tile is drawn as every other clip's: no role on its frame, no accent.
    expect(screen.queryByText('Layout', { exact: true })).not.toBeInTheDocument();
    expect(screen.getByRole('listitem')).not.toHaveAttribute('data-layout-clip');
    expect(screen.getByRole('listitem')).toHaveClass('border-[var(--ui-border-subtle)]');

    fireEvent.click(chip);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it('draws the marked tile in its tool’s accent with the role on its frame, and the chip takes the mark off', () => {
    const onToggle = vi.fn();
    renderTile(role(true, onToggle));

    const tile = screen.getByRole('listitem');
    expect(tile).toHaveAttribute('data-layout-clip', 'true');
    expect(tile).not.toHaveClass('border-[var(--ui-border-subtle)]');
    expect(within(tile).getByText('Layout', { exact: true })).toBeInTheDocument();
    // The chip says what a press does now, not what the tile is.
    const chip = screen.getByRole('button', { name: 'Unmark layout: Video reference 2' });
    expect(chip).toHaveTextContent('Unmark layout');
    expect(screen.queryByRole('button', { name: 'Use as layout: Video reference 2' })).not.toBeInTheDocument();

    fireEvent.click(chip);
    expect(onToggle).toHaveBeenCalledTimes(1);
    // Remove and the preview are still the tile's own.
    expect(screen.getByRole('button', { name: `Remove ${NAME}` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `Preview ${NAME}` })).toBeInTheDocument();
  });

  it('shares its row with Replace on a clip a remix brought back', () => {
    render(
      <ul>
        <CreatorMediaReferenceTile
          preview={<button type="button" aria-label={`Preview ${NAME}`} />}
          displayName={NAME}
          onRemove={() => {}}
          replace={{ label: `Replace ${NAME} with your own clip`, accept: 'video/*', onFile: () => {} }}
          layout={role(false)}
        />
      </ul>,
    );
    expect(screen.getByRole('button', { name: 'Use as layout: Video reference 2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `Replace ${NAME} with your own clip` })).toBeInTheDocument();
  });

  it('is not on a tile with no layout role: a track, or a clip on a model that takes none', () => {
    renderTile();
    expect(screen.queryByRole('button', { name: /layout/i })).not.toBeInTheDocument();
    expect(screen.queryByText('Layout', { exact: true })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-label')))
      .toEqual([`Preview ${NAME}`, `Remove ${NAME}`]);
  });
});

describe('the lines under the reference clips', () => {
  const help = {
    button: LAYOUT_REFERENCE_WORDS.helpButton,
    body: LAYOUT_REFERENCE_WORDS.helpBody,
    points: LAYOUT_REFERENCE_WORDS.helpPoints,
  };

  it('says what the mark does on this model and did to the length', () => {
    render(
      <CreatorLayoutNote
        lines={['Seedance 2.5 follows a layout clip: its camera, positions and timing.', 'Duration set to 4s: the clip is 2.0s and Seedance 2.5’s shortest run is 4s.']}
        help={help}
      />,
    );
    const said = screen.getByRole('status');
    expect(within(said).getByText('Seedance 2.5 follows a layout clip: its camera, positions and timing.')).toBeInTheDocument();
    expect(within(said).getByText('Duration set to 4s: the clip is 2.0s and Seedance 2.5’s shortest run is 4s.')).toBeInTheDocument();
  });

  it('shows only the help while no clip is marked, with the region its lines are said in already there, empty', () => {
    render(<CreatorLayoutNote lines={[]} help={help} />);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(screen.getByText('What is a layout clip?')).toBeInTheDocument();
  });

  it('says the first mark’s lines in the region that was there before them', () => {
    // A screen reader says what changes inside a live region it already knows, and often not
    // a region that arrives with its words in it: the same node takes the lines.
    const { rerender } = render(<CreatorLayoutNote lines={[]} help={help} />);
    const region = screen.getByRole('status');
    rerender(<CreatorLayoutNote lines={['Duration set to 8s, the clip’s length.']} help={help} />);
    expect(screen.getByRole('status')).toBe(region);
    expect(region).toHaveTextContent('Duration set to 8s, the clip’s length.');
    rerender(<CreatorLayoutNote lines={[]} help={help} />);
    expect(screen.getByRole('status')).toBe(region);
    expect(region).toBeEmptyDOMElement();
  });

  it('explains a layout clip in place, closed until asked', () => {
    const { container } = render(<CreatorLayoutNote lines={[]} help={help} />);
    const details = container.querySelector('details');
    expect(details).not.toBeNull();
    expect(details).not.toHaveAttribute('open');
    // The browser's own disclosure: its summary is the button, and the answer is inside it.
    expect(details?.querySelector('summary')).toHaveTextContent('What is a layout clip?');
    expect(within(details as HTMLElement).getByText(LAYOUT_REFERENCE_WORDS.helpBody)).toBeInTheDocument();
    expect(within(details as HTMLElement).getAllByRole('listitem').map((item) => item.textContent)).toEqual([...LAYOUT_REFERENCE_WORDS.helpPoints]);
  });

  it('draws the role’s name as a line of its own where there is no frame to sit on', () => {
    render(<CreatorLayoutBadge inline>Layout</CreatorLayoutBadge>);
    expect(screen.getByText('Layout')).not.toHaveClass('absolute');
  });
});
