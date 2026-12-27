/**
 * Finds the cuts a clip was made with, so it can be taken apart where they are: one clip from a model
 * often holds several shots, and the first of them may be the picture sheet it was made from. Pure:
 * small pictures in, moments out.
 */

/** One picture of a clip, made small: its moment and its red, green and blue, one after another. */
export interface SmallPicture {
  at: number;
  data: Uint8Array | Uint8ClampedArray;
}

/** How far two pictures are from each other, 0 to 255, on average over all of them. */
export function apart(one: SmallPicture['data'], other: SmallPicture['data']): number {
  let sum = 0;
  for (let index = 0; index < one.length; index++) sum += Math.abs(one[index] - other[index]);
  return one.length > 0 ? sum / one.length : 0;
}

/** How light a picture is, and how much colour it has, both 0 to 255. */
function lightAndColour({ data }: SmallPicture): { light: number; colour: number } {
  let light = 0;
  let colour = 0;
  for (let at = 0; at + 2 < data.length; at += 3) {
    const most = Math.max(data[at], data[at + 1], data[at + 2]);
    light += most;
    colour += most - Math.min(data[at], data[at + 1], data[at + 2]);
  }
  const pixels = Math.max(1, data.length / 3);
  return { light: light / pixels, colour: colour / pixels };
}

const middleOf = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** Less than this is movement, however quick. In a light picture movement counts for more, so more is asked of a cut there. */
const LEAST = 10;
const LEAST_BY_LIGHT = 0.1;
/** And a cut stands out from the movement around it by this many times. */
const TIMES = 2.6;
const AROUND = 6;
/** A shot is on for at least this many pictures. What was there before comes back sooner after a flash, and of changes that come faster only the greatest is a cut. */
const SHORTEST = 6;
/** Below this a picture is black and white, as the frames an anime draws for a hit are. */
const NO_COLOUR = 10;

/**
 * The moments at which another shot begins. A flash, a white frame on a hit, is not one, nor is what
 * changes from one black and white frame of a hit to the next.
 */
export function findCuts(pictures: readonly SmallPicture[]): number[] {
  const seen = pictures.map(lightAndColour);
  const moves = pictures.map((picture, index) => (index === 0 ? 0 : apart(picture.data, pictures[index - 1].data)));
  const inColour = middleOf(seen.map(({ colour }) => colour)) > NO_COLOUR * 2;
  const least = (one: number, other: number) => LEAST + LEAST_BY_LIGHT * Math.max(seen[one].light, seen[other].light);
  const found: number[] = [];
  let skipTo = 0;
  for (let index = 1; index < pictures.length; index++) {
    const enough = least(index, index - 1);
    if (index < skipTo || moves[index] < enough) continue;
    if (inColour && seen[index].colour < NO_COLOUR && seen[index - 1].colour < NO_COLOUR) continue;
    const [before, after] = [moves.slice(Math.max(1, index - AROUND), index), moves.slice(index + 1, index + AROUND + 1)];
    // A great change counts from its calmer side: a still shot can be cut to a wild one.
    const usual = moves[index] > enough * 2 && after.length > 0 ? Math.min(middleOf(before), middleOf(after)) : middleOf([...before, ...after]);
    if (moves[index] < usual * TIMES) continue;
    let flash = 0;
    for (let later = 1; later <= SHORTEST && index + later < pictures.length; later++) {
      if (apart(pictures[index + later].data, pictures[index - 1].data) < Math.min(least(index + later, index - 1), moves[index] * 0.4)) flash = later;
    }
    if (flash > 0) {
      skipTo = index + flash + 1;
      continue;
    }
    found.push(index);
  }
  const cuts: number[] = [];
  for (const index of [...found].sort((one, other) => moves[other] - moves[one])) if (cuts.every((cut) => Math.abs(cut - index) >= SHORTEST)) cuts.push(index);
  return cuts.sort((one, other) => one - other).map((index) => pictures[index].at);
}
