/**
 * Where a horizontally scrolling row must stand for one of its cells to be whole in view, or null
 * when the cell already is. The nearest edge, as `scrollIntoView({ inline: 'nearest' })` picks,
 * but for the row alone: `scrollIntoView` also scrolls every scrolling ancestor, so the rail
 * under a post of several creations pulled the page to itself on load and on every item change
 * (max review of PR 1156, finding 15).
 */
export function railScrollLeftToShow(row: {
  scrollLeft: number;
  viewWidth: number;
  cellLeft: number;
  cellWidth: number;
}): number | null {
  const { scrollLeft, viewWidth, cellLeft, cellWidth } = row;
  if (cellLeft < scrollLeft || cellWidth > viewWidth) {
    return cellLeft === scrollLeft ? null : cellLeft;
  }
  const cellRight = cellLeft + cellWidth;
  if (cellRight > scrollLeft + viewWidth) return cellRight - viewWidth;
  return null;
}
