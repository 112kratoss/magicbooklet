/**
 * What a prompt says of a thing with a real size (layout-entity-size.ts), a crowd and a stage: what
 * it is, and where it is in the picture. In a grey clip nothing says that a figure is 60 m tall, and
 * in words nothing says that FANS are two hundred people.
 *
 * Read by layout-handoff-view.ts, so nothing here may import it but its types.
 */

import { assetSpec, entityHeight } from '@/vendor/blockout/engine/assets';
import type { CameraState, Entity, EntityState, V3 } from '@/vendor/blockout/engine/types';

import { crowdChests, crowdDoingAt, crowdOf, FIGURE_M, type CrowdArrangement, type CrowdDoing, type LayoutCrowd } from './layout-crowd';
import { isSizedThing, layoutEntityBox } from './layout-entity-size';
import { cameraBasis, projectPoint } from './layout-shot-report';
import { sizedView } from './layout-size-report';
import { NEAR_M } from './layout-view-range';
import { stageOf, type LayoutBackdrop, type LayoutSurface } from './layout-stages';

/** Slower than this a crowd stands, and does what it does, metres a second. */
const STILL = 0.15;

type Point = ReturnType<typeof projectPoint>;
const inPicture = ({ depth, x, y }: Point): boolean => depth >= NEAR_M && x >= 0 && x <= 1 && y >= 0 && y <= 1;

/** Where it is on its own axes, whose heading is `heading`, turned back into the scene's. */
const placed = ({ x, y, z }: V3, at: V3, heading: number): V3 => ({
  x: at.x + x * Math.cos(heading) + z * Math.sin(heading),
  y: at.y + y,
  z: at.z - x * Math.sin(heading) + z * Math.cos(heading),
});

/* ---------------------------------------- where it is ---------------------------------------- */

/** The corners of its real box, for a thing that has one of its own: what an edge of the picture cuts. */
export function sizedCorners(entity: Entity, position: V3, heading: number): V3[] | null {
  if (!isSizedThing(entity)) return null;
  const { min, max } = layoutEntityBox(entity);
  return [min.x, max.x].flatMap((x) => [min.y, max.y].flatMap((y) => [min.z, max.z].map((z) => placed({ x, y, z }, position, heading))));
}

/** Where the middle of what shows of its box is across the picture: of a wall, more than its middle line. Null: none shows, or it is no such thing. */
export function sizedAcross(camera: CameraState, aspect: number, entity: Entity, position: V3, heading: number): number | null {
  if (!isSizedThing(entity) || crowdOf(entity)) return null;
  return sizedView(camera, cameraBasis(camera.pan, camera.tilt, camera.roll), aspect, entity, position, heading)?.screen.x ?? null;
}

export interface CrowdSeen {
  /** How many are in the picture, and how many there are. */
  shown: number;
  of: number;
  /** The middle of those, and the first and the last of them from the left, 0..1. */
  across: number;
  from: number;
  to: number;
  /** The nearest of them, as a share of the picture's height. */
  tall: number;
}

/** A crowd by its people, one by one: its middle can be out of a picture that a hundred of them are in. */
export function crowdSeen(camera: CameraState, aspect: number, entity: Entity, position: V3, heading: number): CrowdSeen | null {
  const crowd = crowdOf(entity);
  if (!crowd) return null;
  const chests = crowdChests(entity, position, heading);
  const shown = chests.map((chest) => ({ chest, point: projectPoint(camera, aspect, chest) })).filter(({ point }) => inPicture(point));
  if (shown.length === 0) return { shown: 0, of: crowd.count, across: 0.5, from: 0.5, to: 0.5, tall: 0 };
  const xs = shown.map(({ point }) => point.x);
  const { chest } = shown.reduce((nearest, one) => (one.point.depth < nearest.point.depth ? one : nearest));
  const [foot, head] = [0, FIGURE_M].map((y) => projectPoint(camera, aspect, { ...chest, y: position.y + y }));
  return {
    shown: shown.length,
    of: crowd.count,
    across: xs.reduce((sum, x) => sum + x, 0) / xs.length,
    from: Math.min(...xs),
    to: Math.max(...xs),
    tall: Math.abs(foot!.y - head!.y),
  };
}

/** How far it reaches from its middle toward a place, over the ground: by its box, where it has one of its own. */
export function reachToward(entity: Entity, position: V3, heading: number, to: V3): number {
  if (!isSizedThing(entity)) return assetSpec(entity.assetId).footprint * entity.transform.scale;
  const { min, max } = layoutEntityBox(entity);
  const [dx, dz] = [to.x - position.x, to.z - position.z];
  const own = { x: dx * Math.cos(heading) - dz * Math.sin(heading), z: dx * Math.sin(heading) + dz * Math.cos(heading) };
  const outside = Math.hypot(Math.max(min.x - own.x, 0, own.x - max.x), Math.max(min.z - own.z, 0, own.z - max.z));
  return Math.hypot(dx, dz) - outside;
}

/* ---------------------------------------- what it is ----------------------------------------- */

const STANDS: Readonly<Record<CrowdArrangement, string>> = { block: 'close together', rows: 'in rows', ring: 'in a ring', line: 'in a line', scattered: 'spread out' };

/** A length as a person says it: "60 m", "2.5 m", "8 cm". */
export const lengthWords = (metres: number): string => (metres < 1 ? `${Math.max(1, Math.round(metres * 100))} cm` : `${metres < 10 ? Math.round(metres * 10) / 10 : Math.round(metres)} m`);

/** Creatures nobody knows the size of. */
const NO_KNOWN_SIZE: ReadonlySet<string> = new Set(['animal.giant', 'animal.dragon']);

/** What a subject is that its name does not tell: "200 people in rows", "60 m tall". Null for one of an ordinary size. */
export function whatItIs(entity: Entity): string | null {
  const crowd = crowdOf(entity);
  if (crowd) return `${crowd.count} people ${STANDS[crowd.arrangement]}`;
  const { scale } = entity.transform;
  const ordinary = scale >= 0.25 && scale <= 4 && !entity.parts && assetSpec(entity.assetId).category !== 'primitives' && !NO_KNOWN_SIZE.has(entity.assetId);
  if (ordinary || !isSizedThing(entity)) return null;
  const { min, max } = layoutEntityBox(entity);
  const [tall, wide] = [entityHeight(entity.assetId, scale, entity.params), Math.max(max.x - min.x, max.z - min.z)];
  // Of a wall or a road, how long it is says more than how tall.
  return wide > tall * 3 ? `${lengthWords(wide)} long` : `${lengthWords(tall)} tall`;
}

/** Whether its people face one way, which a ring and a loose crowd do not. */
export const crowdFacesOneWay = ({ arrangement }: LayoutCrowd): boolean => arrangement !== 'ring' && arrangement !== 'scattered';

/** What a crowd does at a moment, or null while it goes somewhere. */
export function crowdDoes(entity: Entity, state: EntityState | undefined): CrowdDoing | null {
  const crowd = crowdOf(entity);
  return crowd && state && state.speed < STILL ? crowdDoingAt(crowd.doing, state.gait) : null;
}

const GROUNDS: Readonly<Record<LayoutSurface, string>> = { grass: 'grass', sand: 'sand', snow: 'snow', ice: 'ice', water: 'water', dirt: 'bare earth', rock: 'rock', asphalt: 'asphalt', concrete: 'concrete', wood: 'wooden boards', white: 'plain white floor' };
const BACKDROPS: Readonly<Record<Exclude<LayoutBackdrop, 'none'>, string>> = { hills: 'hills', mountains: 'mountains', city: 'a city skyline', trees: 'a line of trees' };

/** A stage in words: "open water with mountains in the distance", "a room 12 m by 8 m, 3 m high, its floor wooden boards". Null for any other set. */
export function stageWords(kit: Entity): string | null {
  const stage = stageOf(kit);
  if (!stage) return null;
  const { widthM, depthM, heightM, surface, backdrop } = stage;
  if (heightM === undefined) return `${surface === 'white' ? 'an open plain white floor' : `open ground of ${GROUNDS[surface]}`.replace('ground of water', 'water').replace('ground of ice', 'ice')}${backdrop && backdrop !== 'none' ? ` with ${BACKDROPS[backdrop]} in the distance` : ''}`;
  return `${assetSpec(kit.assetId).promptNoun} ${lengthWords(widthM)} by ${lengthWords(depthM)}, ${lengthWords(heightM)} high, with a floor of ${surface === 'white' ? 'plain white' : GROUNDS[surface]}`;
}
