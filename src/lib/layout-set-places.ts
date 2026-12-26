/**
 * What stands in a set, in words, for whoever stages a scene without seeing it: its floors and their
 * heights, what closes it, its blocks, what is past it, and a few good places for people and a camera.
 *
 * Nothing of it is written by hand: the two tables are measured from the drawn sets, and
 * layout-set-places.test.ts holds them to those and writes them again when a set changes.
 */

import { LAYOUT_SET_LEVELS } from './layout-ground';
import { LAYOUT_SET_FLOORS } from './layout-set-floors';
import { LAYOUT_ONWARD_SETS } from './layout-set-onward';
import places from './layout-set-places.json';

export interface LayoutSetBlock {
  /** What it is, where the set's model says. */
  name?: string;
  x: number[];
  z: number[];
  /** How high its top is; of several, the lowest and the highest. */
  top: number | number[];
  count?: number;
  each?: number[];
  at?: number[][];
}
export interface LayoutSetPlaces {
  /** How high what closes each side is. A side that is not here is open. */
  sides: Partial<Record<string, number>>;
  blocks: LayoutSetBlock[];
  /** What else the model names, and where: a door. */
  called?: [name: string, x: number, z: number][];
  people: number[][];
  cameras: { x: number; y: number; z: number; panDeg: number }[];
}

const SETS = places as unknown as Readonly<Record<string, LayoutSetPlaces>>;
export const layoutSetPlaces = (assetId: string): LayoutSetPlaces | null => SETS[assetId] ?? null;

const span = ([from, to]: readonly number[]): string => (from === to ? `${from}` : `${from} to ${to}`);
const area = ({ x, z }: { x: readonly number[]; z: readonly number[] }): string => `x ${span(x)}, z ${span(z)}`;
/** The most blocks told one by one: the largest, which are the first. */
const MOST_BLOCKS = 9;

function blockWords({ name, x, z, top, count, each, at }: LayoutSetBlock): string {
  const high = `${typeof top === 'number' ? top : span(top)} m high`;
  const lead = name ? `${name}: ` : '';
  if (!count) return `${lead}${area({ x, z })}, ${high}`;
  const size = `${lead}${count} of ${each![0]} x ${each![1]} m, ${high}`;
  return at ? `${size}, at ${at.map(([px, pz]) => `(${px}, ${pz})`).join(' ')}` : `${size}, over ${area({ x, z })}`;
}

/** The set as an agent is told of it; null for one with nothing to tell. `isWhole` is false for a street of a layout from before streets went on. */
export function layoutSetWords(assetId: string, isWhole = true): string | null {
  const [set, floor] = [layoutSetPlaces(assetId), LAYOUT_SET_FLOORS[assetId]];
  if (!set || !floor) return null;
  const { sides, blocks, called, people, cameras } = set;
  const [walls, things] = [blocks.filter(({ name }) => name === 'wall'), blocks.filter(({ name }) => name !== 'wall')];
  // Where the model says what they are, those it names.
  const named = things.filter(({ name }) => name);
  const told = named.length > 0 ? named : things.slice(0, MOST_BLOCKS);
  const raised = new Map<string, string[]>();
  for (const { x, z, top, ends } of LAYOUT_SET_LEVELS[assetId] ?? []) {
    const high = ends ? `a ramp from ${ends[0]} m at z ${z[0]} to ${ends[1]} m at z ${z[1]}` : `${top} m up`;
    raised.set(high, [...(raised.get(high) ?? []), ends ? `x ${span(x)}` : area({ x, z })]);
  }
  const closed = Object.entries(sides);
  const open = ['-x', '+x', '-z', '+z'].filter((side) => sides[side] === undefined);
  const onward = isWhole ? LAYOUT_ONWARD_SETS[assetId] : undefined;
  const past = onward
    ? `Past z ${floor.z[0]} and ${floor.z[1]} it goes on to z -${onward.goesOnM} and ${onward.goesOnM}, clear down the middle, and is closed there`
    : open.length > 0
      ? 'Past the floor there is nothing: a white plain'
      : null;
  return [
    `Ground ${area(floor)}`,
    raised.size > 0 ? `Raised: ${[...raised].map(([high, where]) => `${high} at ${where.join('; ')}`).join('. ')}` : null,
    closed.length === 0 ? 'Open on every side' : `Closed: ${closed.map(([side, high]) => `${side} (${high} m)`).join(', ')}${open.length > 0 ? `; open: ${open.join(', ')}` : ''}`,
    walls.length > 0 ? `Walls inside: ${walls.map(({ x, z }) => area({ x: x[1]! - x[0]! < 0.3 ? [x[0]!, x[0]!] : x, z: z[1]! - z[0]! < 0.3 ? [z[0]!, z[0]!] : z })).join('; ')}` : null,
    called ? `Doors and ways through: ${called.map(([name, x, z]) => `${name} (${x}, ${z})`).join('; ')}` : null,
    things.length > 0 ? `In it: ${told.map(blockWords).join('; ')}${things.length > told.length ? `; and ${things.length - told.length} smaller` : ''}` : 'Nothing stands in it',
    past,
    `Room for people at ${people.map(([x, z, y]) => `(${x}, ${z})${y ? ` ${y} m up` : ''}`).join(', ')}`,
    cameras.length > 0 ? `A camera at ${cameras.map(({ x, y, z, panDeg }) => `(${x}, ${y}, ${z}) pan ${panDeg}`).join(' or ')} sees the first with the set behind` : null,
  ]
    .filter(Boolean)
    .map((line) => `${line}.`)
    .join(' ');
}
