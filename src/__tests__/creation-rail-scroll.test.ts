import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { railScrollLeftToShow } from '@/lib/creation-rail-scroll';

/**
 * The rail under a post of several creations keeps the cell in view inside its own row. Max
 * review of PR 1156, finding 15: it called `scrollIntoView`, which scrolls every scrolling
 * ancestor, the page included: 80 px on load at 1440×900, and a reader further down the page was
 * pulled back up to the rail whenever the item changed.
 */
describe('the rail keeps the cell in view by moving its own row only', () => {
  const row = { scrollLeft: 0, viewWidth: 320 };

  it('stays where it is while the cell is whole in the row', () => {
    expect(railScrollLeftToShow({ ...row, cellLeft: 0, cellWidth: 160 })).toBeNull();
    expect(railScrollLeftToShow({ ...row, cellLeft: 160, cellWidth: 160 })).toBeNull();
    expect(railScrollLeftToShow({ scrollLeft: 100, viewWidth: 320, cellLeft: 168, cellWidth: 160 })).toBeNull();
  });

  it('moves just far enough for a cell past the right edge', () => {
    expect(railScrollLeftToShow({ ...row, cellLeft: 336, cellWidth: 160 })).toBe(176);
  });

  it('moves back just far enough for a cell before the left edge', () => {
    expect(railScrollLeftToShow({ scrollLeft: 300, viewWidth: 320, cellLeft: 168, cellWidth: 160 })).toBe(168);
    expect(railScrollLeftToShow({ scrollLeft: 300, viewWidth: 320, cellLeft: 0, cellWidth: 160 })).toBe(0);
  });

  it('shows the start of a cell wider than the row', () => {
    expect(railScrollLeftToShow({ scrollLeft: 0, viewWidth: 120, cellLeft: 168, cellWidth: 160 })).toBe(168);
  });

  it('is what the rail calls, and the page is never asked to scroll', () => {
    const rail = readFileSync('src/app/showcase/CreationRail.tsx', 'utf8');
    expect(rail).not.toContain('scrollIntoView');
    expect(rail).toContain('railScrollLeftToShow(');
  });
});
