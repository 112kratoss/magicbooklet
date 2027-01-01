/** How the strips over and under the row are stacked (things on at the same time stand under each other), and what there is room to say. Pure. */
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

/** How wide a letter of a shot's label is, about, and one of its digits; and what stands around the words, with the shot's own edges. */
const LETTER = 5.4;
const DIGIT = 7;
const AROUND = { whole: 24, number: 6 } as const;
/** One of the little pictures before the words. */
const MARK = 16;

/** What a shot is wide enough to say on its pictures: its number and how long it is, its number alone, or nothing. Words that are cut off say neither. */
export function shotSays(whole: string, number: string, marks: number, width: number): 'whole' | 'number' | 'nothing' {
  if (whole.length * LETTER + marks * MARK + AROUND.whole <= width) return 'whole';
  return number.length * DIGIT + AROUND.number <= width ? 'number' : 'nothing';
}
