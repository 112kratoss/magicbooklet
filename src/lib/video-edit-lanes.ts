/** How the strips over and under the row are stacked: things on at the same time stand under each other. Pure. */
export interface LaneBar<Item> {
  item: Item;
  x: number;
  width: number;
  lane: number;
}

const GAP = 4;

/** Each in the first line that has room for it, in the order they start. */
export function stackBars<Item>(bars: ReadonlyArray<{ item: Item; x: number; width: number }>): { bars: LaneBar<Item>[]; lanes: number } {
  const ends: number[] = [];
  const placed = [...bars].sort((a, b) => a.x - b.x).map((bar) => {
    let lane = ends.findIndex((end) => bar.x >= end + GAP);
    if (lane < 0) lane = ends.length;
    ends[lane] = bar.x + bar.width;
    return { ...bar, lane };
  });
  return { bars: placed, lanes: ends.length };
}

/** The moments worth a mark over the row at this scale: whole seconds, at least this far apart. */
export function rulerMarks(length: number, pixelsPerSecond: number, apart = 72): number[] {
  if (length <= 0) return [];
  const step = [1, 2, 5, 10, 15, 30, 60].find((seconds) => seconds * pixelsPerSecond >= apart) ?? 60;
  const marks: number[] = [];
  for (let at = 0; at < length; at += step) marks.push(at);
  return marks;
}
