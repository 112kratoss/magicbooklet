/**
 * What the camera shows and what it does through a shot, in words: how large the picture is of whom,
 * from which side and how high, then its moves. A model that is shown the clip is told it too, in
 * fewer words: the clip is the path, and no clip says that a camera is to hold still.
 *
 * Whether it holds still is measured in the picture, as whoever watches it would, on all that is in
 * it, near and far: two degrees are nothing on a wide lens and a fifth of the picture on a long one,
 * and a drift that keeps somebody in the middle slides what is behind them.
 */

import { assetSpec, entityHeight } from '@/vendor/blockout/engine/assets';
import { ASPECT_RATIOS } from '@/vendor/blockout/engine/camera';
import { RigNoise } from '@/vendor/blockout/engine/rigs';
import type { CameraState, Entity, EntityState, ShotSizeId } from '@/vendor/blockout/engine/types';

import { crowdOf } from './layout-crowd';
import { isLayoutShape, isSizedThing, layoutEntitySolids, solidsBox } from './layout-entity-size';
import { layoutCameraJumps, type LayoutCameraJump } from './layout-camera-jumps';
import type { LayoutShot } from './layout-doc-limits';
import { feltShakes, type FeltShake } from './layout-felt-shakes';
import { isInside, isOn, isOpenThrough, nearestInFrame, partInFrame } from './layout-handoff-frame';
import { crowdDoes, crowdFacesOneWay } from './layout-handoff-size';
import { isLying, isMover, looksSteeply, secondsWords, timesOf, type LayoutShotView, type LayoutSubjectSeen } from './layout-handoff-view';
import { cameraBasis, projectorOf, sizeFromFill, subjectView, type Projector } from './layout-shot-report';

const DEGREES = 180 / Math.PI;
/** A camera holds still while nothing it shows, near or far, slides or grows by more than this share of the picture's width. */
const STILL = 0.02;
/** As far as anything it shows can be, metres. */
const FAR_M = 1000;
/** From here on each part of a move is told. Of a move with nothing this large in it, its largest part is. */
const PART = { metres: 0.15, degrees: 3, lensMm: 1.5 };
/** Less than this, degrees, is no turn beside a move of another kind: the keys of one picture, each aimed at somebody who nods, differ by as much. */
const LEAST_TURN = 1;
/** But one that moves the picture by more than this share of its longer side is, through a long lens. */
const NUDGE = 0.08;
/** A camera that looks down or up by this much at some moment, degrees, passes over what it looks at, or under it. */
const STRAIGHT_DOWN = 80;
/** There, from this much on, a pan turns the picture round and not the way it looks. */
const STEEP = 55;
/** A camera at rest for less than this before its first move, or after its last, is not told to hold. */
const HOLD_S = 0.3;
/** Nor for less than this between two of them. */
const WAIT_S = 1;
/** Moves told one by one. Of a camera with more, the smallest go with the ones beside them: never a whip or a jump. */
const MOST_LEGS = 4;
/** Less than this share of all a camera does is no move of its own, nor is what is over in less time than HOLD_S and not quick. */
const SMALL = 0.1;
/** A key nearer to the next than this, in frames, is no leg of its own. */
const SAME_FRAME = 0.5;
/** Through a key a camera goes on with one move: the cosine of the ways before and after it, of the way it set out and the last, and how many times faster it may become. */
const GOES_ON = { way: 0.8, since: 0.5, faster: 5 };
/** Metres a second from which a move is quick, and how many times faster than what came before it a quick one is a move of its own: a slow push and then a crash. */
const QUICK = { pace: 3, faster: 2.5 };
/** A whip: it turns at least so far and so fast, degrees and degrees a second, and goes nowhere, metres. */
const WHIP = { degrees: 30, pace: 120, metres: 1 };
/** A camera goes along with somebody who goes at least so far, metres, where it stays beside them but for this share of their way, and has them this near the middle of the picture. */
const ALONG = { metres: 1, drift: 0.35, across: 0.35, ahead: 0.6 };
/** It passes over somebody it comes this near above, from further off than that on both sides, metres. */
const OVER = { above: 1, beside: 1.5 };
/** A move is seen in so many steps at least, however short it is: a whole turn in a quarter of a second is no turn in two. */
const LEAST_STEPS = 10;
/** This share of its way, seen from above, is a straight line. */
const STRAIGHT = 0.9;
/** A hand that shakes less than this is not seen to. */
const LEAST_SHAKE = 0.05;
/** Somebody standing, to measure by where the picture is of nobody, or of a car. */
const PERSON_M = 1.7;
/** How far ahead a camera looks that shows nobody, metres. */
const AHEAD_M = 5;

const degreesFrom = (from: number, to: number): number => ((((to - from) * DEGREES) % 360) + 540) % 360 - 180;
const tenth = (value: number): number => Math.round(value * 10) / 10;
const metresWords = (metres: number): string => (metres < 0.2 ? `${Math.max(1, Math.round(metres * 100))} cm` : `${metres < 10 ? tenth(metres) : Math.round(metres)} m`);
const degreesWords = (degrees: number): string => `${Math.abs(degrees) < 1 ? Math.max(0.1, tenth(Math.abs(degrees))) : Math.round(Math.abs(degrees))}°`;
const countWords = (text: string): number => text.split(/\s+/u).filter(Boolean).length;
const asSentences = (sentences: readonly string[]): string => sentences.map((sentence) => `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}.`).join(' ');
const isPerson = (entity: Entity): boolean => assetSpec(entity.assetId).category === 'people';

/* ---------------------------------------- what it shows --------------------------------------- */

/** The sizes a film set has for somebody in the picture. */
const SIZES: Record<ShotSizeId, string> = {
  EWS: 'an extreme wide shot',
  WS: 'a wide shot',
  FS: 'a full shot',
  MS: 'a medium shot',
  MCU: 'a medium close-up',
  CU: 'a close-up',
  ECU: 'an extreme close-up',
};
/** From this share of the picture on, the larger of its height and its width, a car, an animal or a thing is large in it. */
const LARGE = 0.4;
/** The sizes there are for one of those, up to a share of the picture. */
const SHARES: ReadonlyArray<readonly [number, (name: string) => string]> = [
  [1 / 7, (name) => `${name} far off in a very wide shot`],
  [LARGE, (name) => `a wide shot of ${name}`],
  [0.75, (name) => `a medium shot of ${name}`],
  [Infinity, (name) => `a close-up of ${name}`],
];
/** What a car, an animal or a thing counts for beside somebody as large in the picture. */
const BESIDE_PEOPLE = 0.4;
/** Where the camera stands: to everybody in the picture, or to the one who is named after it. */
const SIDES: Record<LayoutSubjectSeen['facing'], readonly [string, string]> = {
  front: ['from the front', 'facing'],
  back: ['from behind', 'from behind'],
  left: ['from the side', 'from the side of'],
  right: ['from the side', 'from the side of'],
};
/** Over somebody's head, as a share of their height. */
const OVERHEAD = 1.06;
/** How high the camera is, up to a share of the height of whom it shows, from what they stand on. */
const HEIGHTS: ReadonlyArray<readonly [number, string]> = [
  [-0.1, 'from below'],
  [0.12, 'at ground level'],
  [0.36, 'at knee height'],
  [0.62, 'at hip height'],
  [0.82, 'at chest height'],
  [OVERHEAD, 'at eye level'],
  [1.6, 'from above head height'],
  [Infinity, 'from high above'],
];
/** Somebody who sits is this much of their height, and so is a crowd that sits or kneels. */
const SITTING = 0.75;
const LOW: ReadonlySet<string> = new Set(['sit', 'kneel']);
/** Higher than this off the ground, what flies is in the air. */
const AIRBORNE_M = 0.5;
/** Others this near stand on the same floor. */
const NEAR_BY_M = 8;
const BLOCKS: ReadonlySet<string> = new Set(['prim.cube', 'prim.cylinder']);
const FLOOR_M = 2;

const aspectOf = (view: LayoutShotView): number => ASPECT_RATIOS[view.shot.aspect];
const lensAt = (view: LayoutShotView, time: number): Projector => projectorOf(view.at(time).camera, aspectOf(view));
/** A person or a vehicle, which stands on a floor. An animal gets onto a table. */
const standsOnFloors = (entity: Entity): boolean => isMover(entity) && assetSpec(entity.assetId).category !== 'animals' && assetSpec(entity.assetId).motion !== 'flying';
/** A top that somebody can stand on: how high it is over what it stands on, and whether it is under a place. */
interface Stage {
  high: number;
  isUnder(place: { x: number; z: number }, state: EntityState): boolean;
}
const STAGE_SOLIDS: ReadonlySet<string> = new Set(['box', 'cylinder']);
/** What a stage or a roof is built of: a block at least this wide either way from its middle, a shape of its own size and any part of what was built among them. */
function stagesOf(entity: Entity): Stage[] {
  const { assetId, transform: { scale }, parts } = entity;
  if (parts || (isLayoutShape(assetId) && isSizedThing(entity))) {
    return layoutEntitySolids(entity)
      .filter(({ shape }) => STAGE_SOLIDS.has(shape))
      .map((solid) => solidsBox([solid]))
      .filter(({ min, max }) => Math.min(max.x - min.x, max.z - min.z) >= 2 * FLOOR_M)
      .map(({ min, max }) => ({
        high: max.y,
        isUnder: (place, { position, heading }) => {
          const [dx, dz, cos, sin] = [place.x - position.x, place.z - position.z, Math.cos(heading), Math.sin(heading)];
          const [x, z] = [dx * cos - dz * sin, dx * sin + dz * cos];
          return x >= min.x && x <= max.x && z >= min.z && z <= max.z;
        },
      }));
  }
  const reach = assetSpec(assetId).footprint * scale;
  if (!BLOCKS.has(assetId) || reach < FLOOR_M) return [];
  return [{ high: tallOf(entity), isUnder: ({ x, z }, { position }) => Math.hypot(x - position.x, z - position.z) <= reach }];
}
const isStage = (entity: Entity): boolean => stagesOf(entity).length > 0;
const tallOf = ({ assetId, transform, params }: Entity): number => entityHeight(assetId, transform.scale, params);

/** The shot report's own measure of how much of the picture's height a subject fills: from above, its length. A crowd is as near as the nearest of it. */
function fillOf(view: LayoutShotView, entity: Entity, time: number): number {
  if (crowdOf(entity)) return view.seen(entity.id, time)?.crowd?.tall ?? 0;
  const state = view.stateOf(entity.id, time);
  return state ? subjectView(view.at(time).camera, aspectOf(view), entity, state).fill : 0;
}

/** How large the picture is of somebody or something: "a wide shot", "a medium shot of CAB". */
function sizeOf(view: LayoutShotView, entity: Entity, time: number): string {
  if (isPerson(entity)) return SIZES[sizeFromFill(fillOf(view, entity, time))];
  const state = view.stateOf(entity.id, time);
  const share = (state && partInFrame(lensAt(view, time), entity, state)?.share) ?? 0;
  return SHARES.find(([most]) => share < most)![1](view.nameOf(entity.id));
}

/** The vehicle that the camera is in, where it is in one. */
const vehicleRound = (view: LayoutShotView, time: number): Entity | undefined =>
  view.thingsAt(time).find(({ entity, state }) => isInside(entity, state, view.at(time).camera.position))?.entity;

/**
 * Whom the picture is of, first whoever has most of it nearest its middle, and people before a train
 * behind them: the labelled before the others, and a thing only where nobody else is. What stands
 * large in the middle before them all is first, whatever it is, but for what they are in, on or seen
 * through. A name on a thing or a car does not put it before somebody nobody named. What the camera
 * is in or on is never told.
 */
function shownAt(view: LayoutShotView, time: number): Entity[] {
  const { camera } = view.at(time);
  const { rig, mountEntityId } = view.shot.camera;
  const [lens, round] = [lensAt(view, time), vehicleRound(view, time)];
  // Whoever stands on what carries the camera looks over it, unless they look down at it.
  const over = camera.tilt * DEGREES > -45 ? PERSON_M : undefined;
  const all = view.subjects.flatMap((entity) => {
    const [state, seen] = [view.stateOf(entity.id, time), view.seen(entity.id, time)];
    const part = state && partInFrame(lens, entity, state);
    const person = isPerson(entity);
    // The box of a person stands on their mark, and somebody who lies is drawn beside it: of them it is enough that they are seen.
    if (!state || !seen || !view.isThere(entity.id, time) || (!part && !person) || entity === round) return [];
    if (rig === 'carMount' && entity.id === mountEntityId && !person && isOn(entity, state, camera.position, over)) return [];
    const large = !!part && part.share >= LARGE;
    // Of a bus the middle may be out of the picture that its side fills.
    if (!seen.inFrame && (person || !large)) return [];
    const share = person ? Math.min(1, fillOf(view, entity, time)) : part!.share * BESIDE_PEOPLE;
    return [{ entity, state, person, ahead: part?.ahead ?? seen.metresAway, central: large && part!.middle && !person && !isOpenThrough(entity), share: share * (1 - Math.abs(seen.across - 0.5)) }];
  });
  type Shown = (typeof all)[number];
  const holds = (thing: Shown, one: Shown): boolean => !isMover(thing.entity) && isOn(thing.entity, thing.state, one.state.position);
  const named = all.filter(({ entity }) => entity.label);
  const some = named.length === 0 ? all : named.some(({ person }) => person) ? named : [...named, ...all.filter(({ person }) => person)];
  const movers = some.filter(({ entity }) => isMover(entity));
  const first = some.filter((one) => one.central && movers.every((other) => other === one || (one.ahead < other.ahead && !(other.person && holds(one, other)))));
  const then = (movers.length > 0 ? movers : some).filter((one) => !first.includes(one));
  const behind = (one: Shown): number => (!one.person && then.some((other) => other.person && other.ahead < one.ahead) ? 1 : 0);
  return [first, then].flatMap((group) => group.sort((a, b) => behind(a) - behind(b) || b.share - a.share).map(({ entity }) => entity));
}

/** Which side of somebody the camera sees. Of a thing, of somebody lying, or of a crowd that faces every way, none. */
const sideOf = (view: LayoutShotView, entity: Entity, time: number): readonly [string, string] | null => {
  const seen = view.seen(entity.id, time);
  const crowd = crowdOf(entity);
  return seen && isMover(entity) && (!crowd || crowdFacesOneWay(crowd)) && !isLying(view.stateOf(entity.id, time)) ? SIDES[seen.facing] : null;
};

/**
 * The highest floor at a place that is no higher than `most`: the ground, the top of a stage or a
 * roof, or what somebody near by stands on, near it or near the camera.
 */
function floorUnder(view: LayoutShotView, time: number, most: number, placeAt: (level: number) => { x: number; z: number }, but?: Entity): number {
  const { position } = view.at(time).camera;
  let floor = 0;
  for (const { entity, state } of view.thingsAt(time)) {
    if (entity === but) continue;
    for (const { high, isUnder } of stagesOf(entity)) {
      const level = state.position.y + high;
      if (level > floor && level <= most && isUnder(placeAt(level), state)) floor = level;
    }
    const { x, y: level, z } = state.position;
    if (!standsOnFloors(entity) || level <= floor || level > most) continue;
    const from = (place: { x: number; z: number }): number => Math.hypot(place.x - x, place.z - z);
    if (Math.min(from(placeAt(level)), from(position)) <= NEAR_BY_M) floor = level;
  }
  return floor;
}

/** The floor that something stands on, or the one under whatever holds it: a table, or a crate on a table. */
function floorOf(view: LayoutShotView, time: number, entity: Entity, state: EntityState): number {
  const { y } = state.position;
  if (standsOnFloors(entity)) return y;
  const holder = view.thingsAt(time).find((other) => other.state.position.y < y - 0.01 && Math.abs(other.state.position.y + tallOf(other.entity) - y) < 0.1 && isOn(other.entity, other.state, state.position));
  return holder && !isStage(holder.entity) ? floorOf(view, time, holder.entity, holder.state) : floorUnder(view, time, y + 0.05, () => state.position, entity);
}

/** The floor a camera looks at that shows nobody: where its look comes down to it, and no further off than it looks. */
function floorAhead(view: LayoutShotView, time: number): number {
  const { position, pan, tilt } = view.at(time).camera;
  const { forward } = cameraBasis(pan, 0, 0);
  return floorUnder(view, time, position.y, (level) => {
    const reach = tilt < 0 ? Math.min(AHEAD_M, (position.y - level) / Math.tan(-tilt)) : AHEAD_M;
    return { x: position.x + forward.x * reach, z: position.z + forward.z * reach };
  });
}

/**
 * How high the camera is, in words and in metres: from what a person or a vehicle stands on, a stage or
 * a roof; of a thing or an animal, from the floor under whatever holds it; or by what flies in the air.
 */
function heightOf(view: LayoutShotView, main: Entity | undefined, time: number): { words: string; metres: string } {
  const { y } = view.at(time).camera.position;
  const state = main && view.stateOf(main.id, time);
  const tall = main ? tallOf(main) : PERSON_M;
  if (state && assetSpec(main.assetId).motion === 'flying' && state.position.y > AIRBORNE_M) {
    const { y: flies } = state.position;
    const words = y < flies - AIRBORNE_M ? 'from below' : y > flies + tall + AIRBORNE_M ? 'from above' : `level with ${view.nameOf(main.id)}`;
    return { words, metres: `${tenth(y)} m` };
  }
  const base = state ? floorOf(view, time, main, state) : floorAhead(view, time);
  const person = main && isPerson(main) ? tall * (state?.gait === 'sit' || LOW.has(crowdDoes(main, state) ?? '') ? SITTING : 1) : PERSON_M;
  const own = (y - base) / person;
  // Over somebody's head beside it, it is not yet high above a bus.
  const share = own > OVERHEAD ? Math.max(OVERHEAD, (y - base) / Math.max(person, tall)) : own;
  return { words: HEIGHTS.find(([most]) => share < most)![1], metres: `${tenth(share < HEIGHTS[0]![0] ? y : Math.max(0, y - base))} m` };
}

/** Where a camera in a vehicle looks: "from inside CAB, looking out at JUNE", or "inside CAB" at somebody who sits in it too. */
function insideWords(view: LayoutShotView, main: Entity | undefined, vehicle: Entity | undefined): string {
  const [round, state] = [vehicle && view.stateOf(vehicle.id, view.from), main && view.stateOf(main.id, view.from)];
  if (!vehicle || !round) return '';
  const name = view.nameOf(vehicle.id);
  // Of somebody who sits in it, about the middle.
  if (state && isInside(vehicle, round, { ...state.position, y: state.position.y + SITTING })) return `inside ${name}`;
  const turned = degreesFrom(round.heading, view.at(view.from).camera.pan);
  const way = Math.abs(turned) < 45 ? 'ahead' : Math.abs(turned) > 135 ? 'behind it' : `to its ${turned > 0 ? 'left' : 'right'}`;
  return `from inside ${name}, looking out ${main ? `at ${isPerson(main) ? view.nameOf(main.id) : 'it'}` : way}`;
}

/**
 * "Wide shot from the side, at hip height", with the lens and the metres for a model that is not shown
 * the clip; and `brief`, what is left of it where there is no room: the lens and the metres.
 */
function framingWords(view: LayoutShotView, moves: boolean, withNumbers: boolean, withFigures: boolean): { opening: string; brief: string } {
  const begins = view.from;
  const { camera } = view.at(begins);
  const shown = shownAt(view, begins);
  const [main] = shown;
  const vehicle = vehicleRound(view, begins);
  const [tilt, roll] = [camera.tilt * DEGREES, camera.roll * DEGREES];
  const straight = !looksSteeply(camera) ? '' : tilt > 0 ? 'below' : 'above';
  const height = heightOf(view, main, begins);
  let shot = straight ? `from directly ${straight}` : '';
  if (main) {
    const side = sideOf(view, main, begins);
    const alike = side !== null && shown.every((one) => !isMover(one) || sideOf(view, one, begins)?.[0] === side[0]);
    const from = shot || (alike || (side && !isPerson(main)) ? side[0] : side && main.label ? `${side[1]} ${view.nameOf(main.id)}` : '');
    const size = sizeOf(view, main, begins);
    // Where it is another picture at any time after, this is only how the shot begins.
    const times = timesOf(view);
    const opens =
      moves ||
      [0.25, 0.5, 0.75, 1].some((share) => {
        const time = times[Math.round(share * (times.length - 1))]!;
        if (vehicleRound(view, time) !== vehicle || (!view.seen(main.id, time)?.inFrame && view.seen(main.id, begins)?.inFrame)) return true;
        const then = sideOf(view, main, time);
        return sizeOf(view, main, time) !== size || (!straight && ((side !== null && then !== null && then[0] !== side[0]) || heightOf(view, main, time).words !== height.words));
      });
    shot = `${opens ? `opens on ${size}` : size.replace(/^an? /u, '')} ${from}`.trim();
  }
  const looks = [
    straight || Math.abs(tilt) <= 12 ? '' : tilt > 0 ? 'looking up' : 'looking down',
    withNumbers && Math.abs(roll) >= 5 ? `tipped ${withFigures ? `${degreesWords(roll)} ` : ''}to one side` : '',
  ];
  const lens = withFigures ? `${Math.round(camera.focalLength)} mm lens` : '';
  const high = straight ? (withFigures ? `${height.metres} up` : '') : `${height.words}${withFigures ? ` (${height.metres})` : ''}`;
  return {
    opening: [shot, insideWords(view, main, vehicle), lens, high, ...looks].filter(Boolean).join(', '),
    brief: withNumbers ? [lens, withFigures ? `${height.metres} up` : '', straight ? `looking straight ${tilt > 0 ? 'up' : 'down'}` : '', ...looks].filter(Boolean).join(', ') : '',
  };
}

/* ---------------------------------------- what it does ---------------------------------------- */

interface Stretch {
  from: number;
  to: number;
}

/** The middle of a picture and its corners. */
const PLACES = [
  [0, 0],
  [-1, 1],
  [1, 1],
  [-1, -1],
  [1, -1],
] as const;

/** How far what is `far` metres ahead slides or grows in the picture between any two stances of the camera, as a share of its width. */
function slides(first: CameraState, later: readonly CameraState[], far: number, aspect: number): number {
  const opening = projectorOf(first, aspect);
  const places = PLACES.map(([x, y]) => opening.toWorld({ x: x * opening.tanH * far, y: y * opening.tanV * far, z: far }));
  const spans = PLACES.map(() => ({ left: Infinity, right: -Infinity, low: Infinity, high: -Infinity }));
  let [least, most] = [Infinity, -Infinity];
  for (const stance of [first, ...later]) {
    const points = places.map(projectorOf(stance, aspect).project);
    if (points.some(({ depth }) => depth <= 0)) return Infinity;
    // From the picture's middle, in its widths.
    for (const [index, { ndcX, ndcY }] of points.entries()) {
      const [span, x, y] = [spans[index]!, ndcX / 2, ndcY / 2 / aspect];
      [span.left, span.right] = [Math.min(span.left, x), Math.max(span.right, x)];
      [span.low, span.high] = [Math.min(span.low, y), Math.max(span.high, y)];
    }
    const wide = Math.hypot(points[2]!.ndcX - points[1]!.ndcX, (points[2]!.ndcY - points[1]!.ndcY) / aspect) / 2;
    [least, most] = [Math.min(least, wide), Math.max(most, wide)];
  }
  return Math.max(most - least, ...spans.map(({ left, right, low, high }) => Math.hypot(right - left, high - low)));
}

const lengthOf = (places: ReadonlyArray<{ x: number; z: number }>): number => places.slice(1).reduce((sum, place, index) => sum + Math.hypot(place.x - places[index]!.x, place.z - places[index]!.z), 0);

type Offset = { x: number; z: number };
const roundsOf = (ways: readonly Offset[]): number => ways.slice(1).reduce((sum, way, index) => sum + degreesFrom(Math.atan2(ways[index]!.x, ways[index]!.z), Math.atan2(way.x, way.z)), 0);

/** Whether it gets round somebody on their way, and does not keep its place beside them while their way itself turns a corner. */
function getsRound(off: readonly Offset[], places: readonly Offset[]): boolean {
  const first = off[0]!;
  const isClear = ({ x, z }: Offset): boolean => Math.hypot(x, z) > 0.5;
  if (!isClear(first) || !off.some((one) => isClear(one) && Math.abs(roundsOf([first, one])) >= ROUND_DEGREES)) return false;
  const bends = roundsOf(places.slice(1).map((place, index) => offFrom(places[index]!, place)).filter(({ x, z }) => Math.hypot(x, z) > 0.05));
  return Math.abs(bends) < PART.degrees || Math.abs(roundsOf(off.filter(isClear)) - bends) >= ROUND_DEGREES;
}

/** Whom the camera goes along with all through a stretch, and on which side of the way they go, whichever way they face: "follows JUNE". Null: it goes its own way. */
function goesWith(view: LayoutShotView, times: readonly number[]): string | null {
  const cameras = times.map((time) => view.at(time).camera.position);
  const went = lengthOf(cameras);
  const beside = view.subjects.filter(isMover).flatMap((entity) => {
    const places = times.flatMap((time) => view.stateOf(entity.id, time)?.position ?? []);
    if (places.length < times.length) return [];
    const own = lengthOf(places);
    // Of somebody who steps to and fro it keeps beside where they are, and goes along with nobody.
    const gone = Math.max(...places.map(({ x, z }) => Math.hypot(x - places[0]!.x, z - places[0]!.z)));
    if (gone < ALONG.metres || went < own / 2) return [];
    const off = places.map((place, index) => ({ x: cameras[index]!.x - place.x, z: cameras[index]!.z - place.z }));
    if (off.some(({ x, z }) => Math.hypot(x - off[0]!.x, z - off[0]!.z) > gone * ALONG.drift) || getsRound(off, places)) return [];
    const seen = times.map((time) => view.seen(entity.id, time));
    if (!seen.every((one) => one?.inFrame && Math.abs(one.across - 0.5) <= ALONG.across)) return [];
    const [from, to] = [places[0]!, places[places.length - 1]!];
    const near = Math.hypot(off[0]!.x, off[0]!.z);
    const ahead = (off[0]!.x * (to.x - from.x) + off[0]!.z * (to.z - from.z)) / (near * Math.hypot(to.x - from.x, to.z - from.z) || 1);
    // Over their head it is at none of their sides.
    const isAbove = off.every(({ x, z }, index) => Math.atan2(cameras[index]!.y - places[index]!.y - tallOf(entity), Math.hypot(x, z)) * DEGREES > STEEP);
    return [{ entity, near, does: isAbove ? 'goes along above' : ahead > ALONG.ahead ? 'goes along ahead of' : ahead < -ALONG.ahead ? 'follows' : 'goes along beside' }];
  });
  const rank = ({ entity }: (typeof beside)[number]): number => (entity.id === view.shot.camera.trackEntityId ? 0 : entity.label ? 1 : 2);
  const [first] = beside.sort((a, b) => rank(a) - rank(b) || a.near - b.near);
  return first ? `${first.does} ${view.nameOf(first.entity.id)}` : null;
}

/** Whom it passes over on a stretch: "passes over JUNE". */
function passesOver(view: LayoutShotView, times: readonly number[]): string | null {
  const cameras = times.map((time) => view.at(time).camera.position);
  const [first, last] = [cameras[0]!, cameras[cameras.length - 1]!];
  const under = view.subjects.filter(isPerson).find((entity) => {
    const states = times.map((time) => view.stateOf(entity.id, time)?.position);
    if (states.some((place) => place === undefined)) return false;
    const off = states.map((place, index) => ({ x: cameras[index]!.x - place!.x, z: cameras[index]!.z - place!.z, up: cameras[index]!.y - place!.y - tallOf(entity) }));
    const [a, b] = [off[0]!, off[off.length - 1]!];
    if (Math.hypot(a.x, a.z) < OVER.beside || Math.hypot(b.x, b.z) < OVER.beside || a.x * b.x + a.z * b.z >= 0) return false;
    // Between two looks a fast one can have gone by: the nearest of the line from one to the next.
    return off.slice(1).some((q, index) => {
      const p = off[index]!;
      const [dx, dz] = [q.x - p.x, q.z - p.z];
      const share = Math.min(1, Math.max(0, -(p.x * dx + p.z * dz) / (dx * dx + dz * dz || 1)));
      if (!view.isThere(entity.id, times[index]! + (times[index + 1]! - times[index]!) * share)) return false;
      return Math.hypot(p.x + dx * share, p.z + dz * share) < OVER.above && p.up + (q.up - p.up) * share > -0.1;
    });
  });
  return under && Math.hypot(last.x - first.x, last.z - first.z) > 0 ? `passes over ${view.nameOf(under.id)}` : null;
}

/** What the camera's keys do with it, stretch by stretch: in the scene, or on what carries it. */
interface Path {
  /** How far it goes in all, step by step, metres: a turn counts as the way round something a few metres off. */
  way: number;
  /** From key to key, the legs that take it nowhere among them. */
  keyed: Stretch[];
  /** The legs that take it somewhere. */
  legs: Stretch[];
  /** The same as the moves they are: one move goes through many keys, and two that a wait, a halt or a jump parts are two, as are two ways. */
  moves: Stretch[];
  jumpOf(leg: Stretch): LayoutCameraJump | undefined;
  /** Whether it is a whip: a turn so fast that all between is a blur. */
  isWhip(leg: Stretch): boolean;
  /** How much it does on one, in metres: what a turn or a zoom does to something a few metres off counts as metres. */
  farOf(leg: Stretch): number;
  /** When it stays where it is for long enough to be told. */
  rests: Stretch[];
  /** What it does on one, in words, and whether any of it is large. How fast is by the seconds it `lasts` on screen, its own where none are given. */
  tell(leg: Stretch, lasts?: number, withFigures?: boolean): MoveTold;
  /** Whether the picture itself stays as it is through a rest, shake and aim and all. */
  holds(rest: Stretch): boolean;
  /** Whether it turns through a rest, to keep somebody in its aim. */
  turns(rest: Stretch): boolean;
}

function pathOf(view: LayoutShotView, mount?: string): Path {
  const { from: begins, shot: { camera, duration } } = view;
  const lasts = duration - begins;
  const aspect = aspectOf(view);
  const aimed = camera.trackEntityId !== undefined;
  const shake = new RigNoise(camera.rig, camera.seed);
  const known = new Map<number, CameraState>();

  /** Where its keys have it, without its rig's shake. */
  const at = (time: number): CameraState => {
    const before = known.get(time);
    if (before) return before;
    const played = view.at(time).camera;
    const by = shake.offsetAt(time, camera.rigIntensity);
    const stance = {
      ...played,
      position: { x: played.position.x - by.dx, y: played.position.y - by.dy, z: played.position.z - by.dz },
      pan: played.pan - by.dpan,
      tilt: played.tilt - by.dtilt,
      roll: played.roll - by.droll,
    };
    const carrier = mount === undefined ? undefined : view.stateOf(mount, time);
    if (carrier) {
      const [cos, sin] = [Math.cos(carrier.heading), Math.sin(carrier.heading)];
      const [x, z] = [stance.position.x - carrier.position.x, stance.position.z - carrier.position.z];
      stance.position = { x: x * cos - z * sin, y: stance.position.y - carrier.position.y, z: x * sin + z * cos };
      stance.pan -= carrier.heading;
    }
    known.set(time, stance);
    return stance;
  };
  const unturned = (a: CameraState, b: CameraState): CameraState => ({ ...b, pan: a.pan, tilt: a.tilt });
  // Turning to keep somebody in its aim is no move of its own.
  const own = (a: CameraState, b: CameraState): CameraState => (aimed ? unturned(a, b) : b);

  const grid = timesOf(view);
  const during = ({ from, to }: Stretch): number[] => [...grid.filter((time) => time > from && time < to), to];
  const stepsOf = (leg: Stretch): number[] => {
    const seen = during(leg);
    return seen.length >= LEAST_STEPS ? [leg.from, ...seen] : Array.from({ length: LEAST_STEPS + 1 }, (_, step) => leg.from + ((leg.to - leg.from) * step) / LEAST_STEPS);
  };
  const close = new Map<number, number>();
  /** How far ahead the nearest of all that it shows then is, metres, asked at a few of the moments that the engine has played. */
  const nearest = ({ from, to }: Stretch): number =>
    Math.min(
      FAR_M,
      ...[0, 0.25, 0.5, 0.75, 1].map((share) => {
        const time = grid[Math.round(((from - begins + (to - from) * share) / lasts) * (grid.length - 1))]!;
        const ahead = close.get(time) ?? nearestInFrame(lensAt(view, time), view.at(time).camera.position, view.thingsAt(time), floorAhead(view, time));
        close.set(time, ahead);
        return ahead;
      }),
    );
  const slidesBy = (stretch: Stretch, far: number, stance: (time: number) => CameraState): number => slides(stance(stretch.from), during(stretch).map(stance), far, aspect);
  /** What is between the nearest and the furthest slides by no more than the one of them that slides more. How near is asked only where it decides. */
  const slidesOver = (stretch: Stretch, most: number): boolean => {
    const stance = (time: number) => own(at(stretch.from), at(time));
    return slidesBy(stretch, FAR_M, stance) > most || (slidesBy(stretch, 0.1, stance) > most && slidesBy(stretch, nearest(stretch), stance) > most);
  };

  // A key's hold, then the leg to the next: as the engine plays them, to the end of the shot, or what of them a cut of a film shows.
  const keys = [...camera.marks].sort((a, b) => a.time - b.time);
  const leaves = keys.map((key, index) => (keys[index + 1] ? Math.min(key.time + key.hold, Math.max(key.time, keys[index + 1]!.time - 0.1)) : duration));
  const keyed = keys
    .slice(1)
    .map((key, index) => ({ from: Math.max(begins, leaves[index]!), to: Math.min(key.time, duration) }))
    .filter(({ from, to }) => to > from);
  const between = (parts: readonly Stretch[]): Stretch[] => [...parts, { from: duration, to: duration }].map(({ from }, index) => ({ from: parts[index - 1]?.to ?? begins, to: from }));
  // Mounted on something, and told as it goes in the scene, it may be taken along between its keys as well.
  const carried = mount === undefined && camera.rig === 'carMount' && camera.mountEntityId !== undefined;
  const all = carried ? [...keyed, ...between(keyed).filter(({ from, to }) => to > from)].sort((a, b) => a.from - b.from) : keyed;
  // A leg that would take a whole shot's length to be seen to move takes it nowhere.
  const moving = slidesOver({ from: begins, to: duration }, STILL) ? all.filter((leg) => slidesOver(leg, (STILL * (leg.to - leg.from)) / lasts + 1e-9)) : [];
  // Nor do those that only turn it, where all of them between two moves of another kind come to no turn, and to little in the picture.
  const onlyTurns = (stretch: Stretch): boolean => slidesBy(stretch, 0.1, (time) => unturned(at(stretch.from), at(time))) <= 1e-6;
  const others = moving.filter((leg) => !onlyTurns(leg));
  const turnedBy = (a: CameraState, b: CameraState): number => Math.hypot(degreesFrom(a.pan, b.pan), degreesFrom(a.tilt, b.tilt));
  const isHeld = (stretch: Stretch): boolean => during(stretch).every((time) => turnedBy(at(stretch.from), at(time)) < LEAST_TURN) && slidesBy(stretch, FAR_M, at) <= NUDGE * Math.max(1, 1 / aspect);
  const held = (others.length > 0 ? between(others) : []).filter(isHeld);
  /** A turn on the spot that is seen, and lasts: little as it is, taken for the start of a push it would have that begin before it does. */
  const turnsBefore = (stretch: Stretch): boolean => !aimed && stretch.to - stretch.from >= WAIT_S && onlyTurns(stretch) && !isHeld(stretch);
  const legs = moving.filter((leg) => !held.some(({ from, to }) => from <= leg.from && leg.to <= to));

  const jumps = layoutCameraJumps(view.shot);
  const jumpOf = (leg: Stretch) => jumps.find(({ from, t }) => leg.from >= from - 1e-6 && Math.abs(leg.to - t) < 1e-6);
  /** What it does on a leg, as whoever holds it would say, each second: ahead, aside, up, turned and zoomed, a turn by what it does to something a few metres off. */
  const wayOf = ({ from, to }: Stretch): { way: number[]; inScene: number[]; far: number } => {
    const [a, b] = [at(from), own(at(from), at(to))];
    const { forward, right } = cameraBasis(a.pan, 0, 0);
    const [x, y, z] = [b.position.x - a.position.x, b.position.y - a.position.y, b.position.z - a.position.z];
    const turns = [degreesFrom(a.pan, b.pan), degreesFrom(a.tilt, b.tilt), degreesFrom(a.roll, b.roll)].map((by) => (by / DEGREES) * AHEAD_M);
    const all = [x * forward.x + z * forward.z, x * right.x + z * right.z, y, ...turns, Math.log(b.focalLength / a.focalLength) * AHEAD_M];
    return { way: all.map((by) => by / (to - from)), inScene: [x, z, ...all.slice(2)].map((by) => by / (to - from)), far: Math.hypot(...all) };
  };
  const alike = (a: readonly number[], b: readonly number[]): number => a.reduce((sum, by, index) => sum + by * b[index]!, 0) / (Math.hypot(...a) * Math.hypot(...b) || 1);
  type Way = ReturnType<typeof wayOf>;
  /** Where it keeps somebody in its aim, one straight line past them or over them is ahead of it first and behind it then: it is one way in the scene. */
  const goOn = (a: Way, b: Way, least: number): boolean => alike(a.way, b.way) >= least || (aimed && alike(a.inScene, b.inScene) >= least);
  const halts = new Set(camera.path === 'flow' ? [] : keys.filter(({ easeIn, easeOut }) => easeIn > 0 || easeOut > 0).map(({ time }) => time));
  const company = new Map<string, string | null>();
  /** With whom it goes, or over whom: on what carries it, it goes nowhere by itself. */
  const companyOf = (leg: Stretch): string | null => {
    const key = `${leg.from} ${leg.to}`;
    if (mount !== undefined || camera.rig === 'carMount') return null;
    if (!company.has(key)) {
      const all = stepsOf(leg);
      const some = all.length <= 12 ? all : Array.from({ length: 12 }, (_, step) => all[Math.round((step * (all.length - 1)) / 11)]!);
      company.set(key, goesWith(view, some) ?? passesOver(view, some));
    }
    return company.get(key)!;
  };
  /** How far it goes round whoever it keeps in its aim, degrees, to its right above 0: they may walk on meanwhile, so it is by where they are. */
  const roundAimed = (leg: Stretch): number => {
    const aim = mount === undefined ? camera.trackEntityId : undefined;
    if (aim === undefined) return 0;
    const stood = stepsOf(leg).map((time) => ({ camera: at(time).position, them: view.stateOf(aim, time)?.position }));
    let [metres, aside, turned, itself] = [0, 0, 0, 0];
    for (const [index, now] of stood.slice(1).entries()) {
      const before = stood[index]!;
      if (!before.them || !now.them) return 0;
      const [a, b] = [offFrom(before.them, before.camera), offFrom(now.them, now.camera)];
      metres += Math.hypot(b.x - a.x, b.z - a.z);
      aside += ((b.x - a.x) * a.z - (b.z - a.z) * a.x) / (Math.hypot(a.x, a.z) || 1);
      turned += degreesFrom(Math.atan2(a.x, a.z), Math.atan2(b.x, b.z));
      itself += Math.hypot(now.camera.x - before.camera.x, now.camera.z - before.camera.z);
    }
    const away = stood.map(({ them, camera: from }) => Math.hypot(from.x - them!.x, from.z - them!.z));
    // Where it is they who walk past it, or it that goes by them, it has gone round nobody: round somebody it stays about as far off.
    const goes = itself >= metres / 2 && aside * Math.sign(turned) >= metres * ASIDE && Math.min(...away) >= Math.max(...away) * ROUND_AWAY;
    return goes && Math.abs(turned) >= ROUND_DEGREES ? turned : 0;
  };
  const tell = (leg: Stretch, lasts = leg.to - leg.from, withFigures = true) => moveWords(stepsOf(leg).map(at), lasts, aimed, withFigures, companyOf(leg), roundAimed(leg), (a, ...later) => slides(a, later.map((b) => own(a, b)), nearest(leg), aspect));
  const isWhip = (leg: Stretch): boolean => {
    const { from, to } = leg;
    const [a, b] = [at(from), own(at(from), at(to))];
    const steps = stepsOf(leg).map(at);
    // Step by step: a turn past half way round ends nearer the other way, and one round somebody ends where it began.
    const [panned, metres] = steps.slice(1).reduce(([pan, way], now, index) => [pan + degreesFrom(steps[index]!.pan, now.pan), way + Math.hypot(now.position.x - steps[index]!.position.x, now.position.y - steps[index]!.position.y, now.position.z - steps[index]!.position.z)], [0, 0]) as [number, number];
    const turns = Math.max(Math.abs(degreesFrom(a.pan, b.pan)), Math.abs(panned), Math.abs(degreesFrom(a.tilt, b.tilt)));
    return turns >= WHIP.degrees && turns >= WHIP.pace * (to - from) && metres <= WHIP.metres;
  };
  const farOf = (leg: Stretch): number => wayOf(leg).far;
  const allOf = legs.reduce((sum, leg) => sum + (jumpOf(leg) ? 0 : farOf(leg)), 0);
  /** Too little of all it does to be told by itself, or too short, and not quick. */
  const isSmall = (leg: Stretch): boolean => {
    const far = farOf(leg);
    return far < allOf * SMALL || (leg.to - leg.from < HOLD_S && far < QUICK.pace * (leg.to - leg.from));
  };
  const moves: Stretch[] = [];
  /** The leg that gave the move its way. */
  let led = legs[0];
  /** The last leg of it that was a way of its own: a nudge aside between two pushes does not part them. */
  let going = legs[0];
  for (const [index, leg] of legs.entries()) {
    const [before, move] = [legs[index - 1], moves.at(-1)];
    const isOneMove = (): boolean => {
      if (!before || !led || !going || !move || leg.from - before.to > 1e-6 || jumpOf(before) || jumpOf(leg)) return false;
      if (Math.min(leg.to - leg.from, before.to - before.from) * view.shot.fps < SAME_FRAME) return true;
      const [last, next, first] = [wayOf(going), wayOf(leg), wayOf(led)];
      // A whip is one with nothing but the rest of the same turn.
      if (isWhip(before) || isWhip(leg)) return isWhip(before) && isWhip(leg) && alike(wayOf(before).way, next.way) >= GOES_ON.way;
      // What is over sooner than a wait is told is one move, whatever it does in it.
      if (leg.to - move.from <= HOLD_S || isSmall(leg)) return true;
      const isTurn = turnsBefore(move);
      if (!isTurn && isSmall(move)) {
        led = leg;
        return true;
      }
      if (halts.has(before.to)) return false;
      // How a move sets off and how it ends is part of it, where it is too little to be told by itself.
      const isLast = !legs[index + 1] || legs[index + 1]!.from - leg.to > 1e-6;
      if (isLast && !tell(leg).large) return true;
      if (!isTurn && !tell(move).large) {
        led = leg;
        return true;
      }
      const [slow, fast] = [Math.hypot(...last.way), Math.hypot(...next.way)].sort((a, b) => a - b);
      // One fast move sets off and ends slower than it goes: only a slow one that lasts is another.
      const lasts = Math.hypot(...last.way) < Math.hypot(...next.way) ? move.to - move.from : leg.to - leg.from;
      const turnsQuick = fast! >= QUICK.pace && slow! < QUICK.pace && lasts >= HOLD_S;
      const samePace = fast! < slow! * (turnsQuick ? QUICK.faster : GOES_ON.faster) || Math.min(last.far, next.far) < PART.metres;
      return samePace && goOn(last, next, GOES_ON.way) && goOn(first, next, GOES_ON.since);
    };
    if (isOneMove()) {
      move!.to = leg.to;
      // What sets it off is often next to nothing: the way it has is that of the first leg to amount to something.
      if (isSmall(led!)) led = leg;
      if (!isSmall(leg) || isSmall(going!)) going = leg;
    } else {
      moves.push({ ...leg });
      led = leg;
      going = leg;
    }
  }
  // Beside somebody who walks it makes one move, whatever it takes to stay there; one straight over them;
  // and one round something, while it goes round the same way.
  const goesRound = (parts: readonly Stretch[], all: Stretch): boolean => {
    const { circles, turned } = tell(all);
    return circles && parts.every((part) => tell(part).turned * Math.sign(turned) >= PART.degrees);
  };
  /** Up, over somebody it keeps in its aim and down behind them, in a line on the ground: one pass, but where it stays with them after it. */
  const passesStraight = (parts: readonly Stretch[], all: Stretch): boolean => {
    if (!aimed || !companyOf(all)?.startsWith('passes') || parts.some((part) => companyOf(part)?.match(/^(?:goes|follows)/u))) return false;
    const places = stepsOf(all).map((time) => at(time).position);
    const [first, last] = [places[0]!, places[places.length - 1]!];
    return Math.hypot(last.x - first.x, last.z - first.z) >= lengthOf(places) * STRAIGHT;
  };
  const alone = (leg: Stretch): boolean => Boolean(jumpOf(leg)) || isWhip(leg);
  for (let first = 0; first < moves.length; first++) {
    let last = first;
    while (moves[last + 1] && moves[last + 1]!.from - moves[last]!.to < HOLD_S && !alone(moves[last]!) && !alone(moves[last + 1]!)) last++;
    for (; last > first; last--) {
      const all = { from: moves[first]!.from, to: moves[last]!.to };
      if (!companyOf(all)?.match(/^(?:goes|follows)/u) && !passesStraight(moves.slice(first, last + 1), all) && !goesRound(moves.slice(first, last + 1), all)) continue;
      moves.splice(first, last - first + 1, all);
      break;
    }
  }
  const rests = between(legs).filter(({ from, to }) => to - from >= (from === begins || to === duration ? HOLD_S : WAIT_S));
  const played = (time: number): CameraState => view.at(time).camera;

  return {
    way: during({ from: begins, to: duration }).reduce((way, time, index, times) => {
      const a = at(times[index - 1] ?? begins);
      const b = own(a, at(time));
      return way + Math.hypot(b.position.x - a.position.x, b.position.y - a.position.y, b.position.z - a.position.z) + (Math.abs(degreesFrom(a.pan, b.pan)) / DEGREES) * AHEAD_M;
    }, 0),
    keyed,
    legs,
    moves,
    jumpOf,
    isWhip,
    farOf,
    rests,
    tell,
    holds: (rest) => slidesBy(rest, FAR_M, played) <= STILL && slidesBy(rest, nearest(rest), played) <= STILL,
    turns: (rest) => slidesBy(rest, FAR_M, at) > STILL,
  };
}

/** Going round something is going aside, of all the way it goes, by this share at least: a push into a face that drifts aside is a push. */
const ASIDE = 0.6;
/** Round whoever it keeps in its aim, it has gone this far at least: they walk on, so it may go any way in the scene meanwhile. */
const ROUND_DEGREES = 40;
/** And no nearer than this of the furthest it was from them: a spiral out ends twice as far. */
const ROUND_AWAY = 1 / 2;
/** Turned further than this on a straight line, it goes past what it looks at, or over it, and not round it. */
const PAST_DEGREES = 110;
const offFrom = (them: { x: number; z: number }, from: { x: number; z: number }): { x: number; z: number } => ({ x: from.x - them.x, z: from.z - them.z });

interface MoveTold {
  words: string;
  /** Whether any part of it is large enough to be told by itself. */
  large: boolean;
  /** How far it turns on its way, degrees, and whether that is round what it looks at. */
  turned: number;
  circles: boolean;
}

/** How far it turns, the way it went: past half way round its two ends are nearer the other way. */
const pannedBy = (a: CameraState, b: CameraState, turned: number): number => (Math.abs(turned) > 180 ? turned : degreesFrom(a.pan, b.pan));

/** What a leg does, in words: each part that is large enough to tell, or the one that is seen most. */
function moveWords(path: readonly CameraState[], lasts: number, aimed: boolean, withFigures: boolean, company: string | null, round: number, slid: (a: CameraState, ...later: CameraState[]) => number): MoveTold {
  const [a, b] = [path[0]!, path[path.length - 1]!];
  const { forward, right } = cameraBasis(a.pan, 0, 0);
  const moved = { x: b.position.x - a.position.x, y: b.position.y - a.position.y, z: b.position.z - a.position.z };
  const ahead = moved.x * forward.x + moved.z * forward.z;
  const side = moved.x * right.x + moved.z * right.z;
  const straight = Math.hypot(ahead, side, moved.y);
  // Step by step: the way it went, which is longer than the straight line where it goes round something, and how far round.
  let [metres, sideways, turned] = [0, 0, 0];
  // Passing over somebody whom it keeps in its aim it turns half round, and goes round nothing. From high up beside them it does go round them.
  const over = path.some(({ tilt }) => Math.abs(tilt) * DEGREES > STRAIGHT_DOWN);
  for (const [index, q] of path.slice(1).entries()) {
    const p = path[index]!;
    const across = cameraBasis(p.pan, 0, 0).right;
    metres += Math.hypot(q.position.x - p.position.x, q.position.y - p.position.y, q.position.z - p.position.z);
    if (over && Math.max(Math.abs(p.tilt), Math.abs(q.tilt)) * DEGREES > STEEP) continue;
    sideways += (q.position.x - p.position.x) * across.x + (q.position.z - p.position.z) * across.z;
    turned += degreesFrom(p.pan, q.pan);
  }
  const [pan, tilt, roll] = [pannedBy(a, b, turned), degreesFrom(a.tilt, b.tilt), degreesFrom(a.roll, b.roll)];
  const zoom = b.focalLength - a.focalLength;
  const by = (figure: string, before = ' '): string => (withFigures ? `${before}${figure}` : '');
  const pace = metres / Math.max(0.1, lasts);
  const adverb = pace < 0.7 ? 'slowly ' : pace > 3 ? 'quickly ' : '';
  // Turning against its own travel is going round what it looks at, where it goes mostly aside and not in a straight line past it.
  const bent = Math.sin(Math.min(Math.PI, Math.abs(turned) / DEGREES / 2)) / (Math.abs(turned) / DEGREES / 2 || 1);
  const goesPast = Math.abs(turned) >= PAST_DEGREES && Math.abs(turned) < 330 && straight / (metres || 1) > (1 + bent) / 2;
  const circles = round !== 0 || (Math.abs(sideways) >= Math.max(0.8, metres * ASIDE) && Math.abs(turned) >= 20 && Math.sign(turned) === Math.sign(sideways) && !goesPast);
  const ways = [
    Math.abs(ahead) >= straight * 0.3 ? (ahead > 0 ? 'pushes forward' : 'pulls back') : '',
    Math.abs(side) >= straight * 0.3 ? `slides to the ${side > 0 ? 'right' : 'left'}` : '',
    Math.abs(moved.y) >= straight * 0.3 ? (moved.y > 0 ? 'rises' : 'sinks') : '',
  ].filter(Boolean);
  const travels = company
    ? `${adverb}${company}${Math.abs(moved.y) >= straight * 0.3 ? ` and ${moved.y > 0 ? 'rises' : 'sinks'}` : ''}${by(metresWords(metres), ', ')}`
    : circles
      ? `${adverb}circles to the ${(round || sideways) > 0 ? 'right' : 'left'}${Math.abs(turned) >= 330 ? ', all the way round' : by(`${metresWords(metres)} round`, ', ')}`
      : `${adverb}${ways.join(' and ')}${by(metresWords(metres), ', ')}`;
  const parts: Array<{ told: boolean; words: string; alone: Partial<CameraState> }> = [
    { told: circles || company !== null || straight >= PART.metres, words: travels, alone: { position: b.position } },
    // Going along with somebody, over them or round them, it turns to keep them in the picture.
    ...(aimed || circles || company
      ? []
      : [
          { told: Math.abs(pan) >= PART.degrees, words: `turns${by(degreesWords(pan))} to the ${pan > 0 ? 'left' : 'right'}`, alone: { pan: b.pan } },
          { told: Math.abs(tilt) >= PART.degrees, words: `tilts ${tilt > 0 ? 'up' : 'down'}${by(degreesWords(tilt))}`, alone: { tilt: b.tilt } },
        ]),
    { told: Math.abs(roll) >= PART.degrees, words: Math.abs(b.roll * DEGREES) < PART.degrees ? 'levels out' : `tips${by(degreesWords(roll))} to one side`, alone: { roll: b.roll } },
    {
      told: Math.abs(zoom) >= PART.lensMm,
      words: `zooms ${zoom > 0 ? 'in' : 'out'}${by(`from ${Math.round(a.focalLength)} to ${Math.round(b.focalLength)} mm`)}`,
      alone: { focalLength: b.focalLength, vfov: b.vfov },
    },
  ];
  const told = parts.filter((part) => part.told);
  if (told.length > 0) return { words: told.map(({ words }) => words).join(', '), large: true, turned, circles };
  if (slid(a, b) < slid(a, ...path) / 2) return { words: 'moves, and comes back to where it began', large: false, turned, circles };
  const [most] = parts.map(({ words, alone }) => ({ words, share: slid(a, { ...a, ...alone }) })).sort((x, y) => y.share - x.share);
  return { words: most!.words, large: false, turned, circles };
}

/* ------------------------------------------ told ------------------------------------------- */

export interface CameraTold {
  /** The size of the picture, its side and its height. */
  opening: string;
  /** What stands there where a prompt has no room for them: the lens and the metres, or nothing beside a clip. */
  brief: string;
  /** What the camera does, and when it holds still. */
  does: string;
  /** Words of `does` that a prompt's length is not counted by: that it holds still is never left out, and nothing is left out for it. */
  uncounted: number;
}

/** A camera that is somewhere else from one frame to the next: "jumps to another place at 3 s, as a cut does". */
const jumpWords = (jump: LayoutCameraJump, at: string): string => `jumps to ${jump.metres > 0.3 ? 'another place' : jump.degrees > 10 ? 'look another way' : 'another lens'} at ${at} s, as a cut does`;

/** The seconds at which a shot's camera jumps, in what is shown of it: whoever is promised a shot with no cut is told of these. */
export const cameraJumpsIn = ({ from, shot }: Pick<LayoutShotView, 'from' | 'shot'>): number[] =>
  layoutCameraJumps(shot).flatMap(({ from: leaves, t }) => (t > from + 1e-6 && leaves < shot.duration - 1e-6 ? [t] : []));

/** Times named one by one; past these they are only counted. */
const MOST_TIMES = 6;

/** What of the scene shakes a camera, as a prompt calls it. */
const SHAKERS: Record<string, string> = { explosion: 'the blast', shockwave: 'the shockwave', lightning: 'the lightning' };
/** Of two at one moment this one is told: a blast has a shockwave of its own. */
const LOUDER = Object.keys(SHAKERS);
/** Shakes this near each other are one jolt, seconds. */
const ONE_JOLT_S = 0.1;

/** What shakes the camera, each at its second: "It jolts at 1 s", "The blast shakes the camera at 4 s", and what still shakes it as a cut begins. */
function shakeWords(view: LayoutShotView, felt: readonly FeltShake[], second: (time: number) => string): string[] {
  const { from, shot: { duration } } = view;
  const kindOf = ({ by }: FeltShake): number => (by ? LOUDER.indexOf(by.kind) : LOUDER.length);
  const jolts = felt
    .filter(({ feel }) => feel === 'hit')
    .reduce<FeltShake[]>((all, shake) => {
      const last = all.at(-1);
      if (!last || shake.time - last.time >= ONE_JOLT_S) all.push(shake);
      else if (kindOf(shake) < kindOf(last)) all[all.length - 1] = { ...shake, time: last.time };
      return all;
    }, []);
  const begun = jolts.filter(({ time }) => time < from - 1e-6);
  const own = [...new Set(jolts.filter(({ time, by }) => !by && time >= from - 1e-6).map(({ time }) => second(time)))];
  const left = own.length - MOST_TIMES;
  const rumbles = felt.filter(({ feel }) => feel === 'rumble').slice(0, MOST_TIMES);
  return [
    ...(begun.length > 0 ? [`${begun.at(-1)!.by ? SHAKERS[begun.at(-1)!.by!.kind] : 'a jolt'} still shakes the camera at the start`] : []),
    ...(own.length > 0 ? [`the camera jolts at ${left > 0 ? `${own.slice(0, MOST_TIMES).join(', ')} s and ${left} more ${left === 1 ? 'time' : 'times'}` : `${own.join(', ').replace(/, ([^,]*)$/u, ' and $1')} s`}`] : []),
    ...LOUDER.flatMap((kind) => {
      const times = [...new Set(jolts.filter(({ time, by }) => by?.kind === kind && time >= from - 1e-6).map(({ time }) => second(time)))].slice(0, MOST_TIMES);
      return times.length > 0 ? [`${SHAKERS[kind]} shakes the camera at ${times.join(', ').replace(/, ([^,]*)$/u, ' and $1')} s`] : [];
    }),
    ...rumbles.map(({ time, ends }) => {
      const [starts, stops] = [time > from + 0.1, ends < duration - 0.1];
      const at = second(Math.max(from, time));
      const when = !starts && !stops ? 'throughout' : !starts ? `until ${second(ends)} s` : !stops ? `from ${at} s` : at === second(ends) ? `at ${at} s` : `from ${at} to ${second(ends)} s`;
      return `the camera trembles ${when}`;
    }),
  ];
}

/** Who is in focus, and when it goes to somebody else: "The focus is on JUNE, then goes to KENJI at 3 s". '' where it is not said, or is on nobody the picture has. */
function focusWords(view: LayoutShotView, second: (time: number) => string): string {
  const pulls = ((view.shot as LayoutShot).camera.focus ?? []).filter(({ time }) => time < view.shot.duration);
  /** Whether the picture has whom a pull is on, from when it goes to them until the next takes it. */
  const isShown = ({ time, entityId }: (typeof pulls)[number], index: number): boolean => {
    const [from, to] = [Math.max(view.from, time), Math.min(view.shot.duration, pulls[index + 1]?.time ?? Infinity)];
    return timesOf(view).some((at) => at >= from - 1e-6 && at <= to + 1e-6 && view.seen(entityId, at)?.inFrame);
  };
  const shown = new Set(pulls.filter(isShown));
  const last = pulls.filter(({ time, duration }) => time + duration <= view.from + 1e-6).at(-1);
  const first = last && shown.has(last) ? last : undefined;
  const goes = pulls
    .slice(last ? pulls.indexOf(last) + 1 : 0)
    .filter((pull) => shown.has(pull))
    .slice(0, MOST_TIMES)
    .map(({ time, duration, entityId }) => `goes to ${view.nameOf(entityId)} ${duration > 0 ? `from ${second(Math.max(view.from, time))} to ${second(Math.min(view.shot.duration, time + duration))} s` : `at ${second(time)} s`}`);
  if (!first && goes.length === 0) return '';
  return `The focus ${[...(first ? [`is on ${view.nameOf(first.entityId)}`] : []), ...goes].join(', then ')}`;
}

/**
 * With numbers, for a model that is not shown the clip, each move is told; without, only when the
 * camera holds still and when it goes the clip's way.
 *
 * Of a cut of a film it is the camera of that cut and no other. `clock` gives the film's second for one
 * of the shot's, and a cut whose camera holds still says so of itself: the film's others may not.
 * Without figures it does the same, and its metres, degrees and millimetres are not said.
 */
export function cameraTold(view: LayoutShotView, withNumbers: boolean, clock?: (seconds: number) => number, withFigures = withNumbers): CameraTold {
  const { from: begins, shot: { camera, duration } } = view;
  const second = (time: number): string => secondsWords(clock ? clock(time) : time);
  const aim = camera.trackEntityId;
  const inScene = pathOf(view);
  const onIt = camera.rig === 'carMount' && camera.mountEntityId !== undefined ? pathOf(view, camera.mountEntityId) : inScene;
  // On what stands, or left behind by what drives off, it is a camera like any other.
  const mount = onIt.way < inScene.way - Math.max(0.01, inScene.way * 0.01) ? camera.mountEntityId : undefined;
  const shaken = camera.rig === 'handheld' && camera.rigIntensity >= LEAST_SHAKE;
  const felt = feltShakes(view.scene, view.shot, view.at, begins);
  const { keyed, legs, moves, jumpOf, isWhip, farOf, rests, tell, holds, turns } = mount === undefined ? inScene : onIt;
  const { opening, brief } = framingWords(view, legs.length > 0, withNumbers, withFigures);
  const sentences: string[] = [];
  let counted = 0;
  const say = (words: string, counts = countWords(words)): void => {
    sentences.push(words);
    counted += counts;
  };

  const carrier = view.scene.entities.find(({ id }) => id === mount);
  const [rides, them] = carrier && assetSpec(carrier.assetId).category === 'people' ? ['moves', 'them'] : ['rides', 'it'];
  const it = mount === undefined ? 'The camera' : `The camera ${rides} with ${view.nameOf(mount)} and`;
  /** In one place it may still shake in a hand or be jolted, or turn after whoever is in its aim. */
  const waits = (rest: Stretch): string =>
    mount !== undefined ? `is fixed to ${them}` : shaken || felt.some(({ time, ends }) => time < rest.to && ends > rest.from) || !holds(rest) ? 'stays in its place' : 'holds still';
  const until = (time: number): string => (time < duration ? ` until ${second(time)} s` : '');
  /** A cut made of two keys begins and ends at one time, as it is told. */
  const atOnce = ({ from, to }: Stretch): boolean => second(from) === second(to);
  const whenOf = (leg: Stretch): string => (atOnce(leg) ? `at ${second(leg.from)} s` : `from ${second(leg.from)} to ${second(leg.to)} s`);
  /** "whips 170° to the left, to THE FIGURE, from 6.1 to 6.3 s": who is in the picture after it is nowhere else said. */
  const whipWords = (leg: Stretch): string => {
    const [a, b] = [view.at(leg.from).camera, view.at(leg.to).camera];
    const [pan, tilt] = [pannedBy(a, b, tell(leg).turned), degreesFrom(a.tilt, b.tilt)];
    const way = Math.abs(pan) >= Math.abs(tilt) ? `to the ${pan > 0 ? 'left' : 'right'}` : tilt > 0 ? 'up' : 'down';
    const [who] = shownAt(view, leg.to);
    return `whips${withFigures ? ` ${degreesWords(Math.abs(pan) >= Math.abs(tilt) ? pan : tilt)}` : ''} ${way}${who ? `, to ${view.nameOf(who.id)}` : ''}, ${whenOf(leg)}`;
  };

  if (legs.length === 0) {
    say(mount === undefined ? `The camera ${waits({ from: begins, to: duration })} throughout${clock ? ' this shot' : ''}` : `The camera is fixed to ${view.nameOf(mount)} and ${rides} with ${them}`, 0);
    if (aim !== undefined && turns({ from: begins, to: duration })) say(`It keeps ${view.nameOf(aim)} in its aim`);
  } else if (withNumbers) {
    // More of them than are told one by one: the least goes with the one beside it, and then the next,
    // over a wait only where there are far too many. No whip goes, and no jump: they are what is seen most.
    const told = moves.map((move) => ({ ...move, far: farOf(move), alone: Boolean(jumpOf(move)) || isWhip(move) }));
    while (told.length > MOST_LEGS) {
      const wait = told.length > MOST_LEGS * 2 ? Infinity : WAIT_S;
      const pairs = told.slice(1).flatMap((move, index) => {
        const before = told[index]!;
        return before.alone || move.alone || move.from - before.to >= wait ? [] : [{ index, least: Math.min(before.far, move.far) }];
      });
      if (pairs.length === 0) break;
      const { index } = pairs.reduce((least, pair) => (pair.least < least.least ? pair : least));
      const [before, move] = [told[index]!, told[index + 1]!];
      told.splice(index, 2, { from: before.from, to: move.to, far: before.far + move.far, alone: false });
    }
    const onTheWay = rests.filter((rest) => told.some(({ from, to }) => rest.from > from && rest.to < to));
    const moveIn = (leg: Stretch): { from: number; words: string; counts: number } => {
      const jump = jumpOf(leg);
      if (jump) {
        const words = jumpWords(jump, second(leg.to));
        return { from: leg.from, words, counts: countWords(`Then it ${words}`) };
      }
      if (isWhip(leg)) return { from: leg.from, words: whipWords(leg), counts: countWords(`Then it ${whipWords(leg)}`) };
      const when = leg.from <= begins + 0.1 && leg.to >= duration - 0.1 ? 'over the whole shot' : whenOf(leg);
      const { words, large } = tell(leg, clock ? clock(leg.to) - clock(leg.from) : undefined, withFigures);
      return { from: leg.from, words: `${words}, ${when}`, counts: large ? countWords(`Then it ${words}, ${when}`) : 0 };
    };
    // However many of a camera's many keys are told, they count as the one move they come to.
    const once = keyed.length > MOST_LEGS ? moveIn({ from: keyed[0]!.from, to: keyed[keyed.length - 1]!.to }).counts : null;
    const steps = [
      ...rests.filter((rest) => !onTheWay.includes(rest)).map((rest) => ({ from: rest.from, words: `${waits(rest)}${until(rest.to)}`, counts: 0 })),
      ...told.map(moveIn).map((move, index) => (once === null ? move : { ...move, counts: index === 0 ? once : 0 })),
    ].sort((a, b) => a.from - b.from);
    for (const [index, { words, counts }] of steps.entries()) say(`${index === 0 ? it : 'Then it'} ${words}`, counts);
    if (onTheWay.length > 0) say(`On the way it ${waits(onTheWay[0]!)} ${onTheWay.map(({ from, to }) => `from ${second(from)} to ${second(to)} s`).join(' and ')}`, 0);
    if (aim !== undefined) say(`It keeps ${view.nameOf(aim)} in its aim`);
  } else if (rests.length > 0 || mount !== undefined || moves.some((move) => jumpOf(move) || isWhip(move))) {
    const clauses: string[] = [];
    let [time, moved] = [begins, false];
    const goesOn = (to: number): void => {
      if (to <= time) return;
      clauses.push(atOnce({ from: time, to }) ? `jumps${moved ? '' : ' as in the reference video'}` : `moves ${moved ? 'again' : 'as in the reference video'}${until(to)}`);
      moved = true;
    };
    // A jump looks like a cut in the clip, and a whip nearly so: a model that is not told of them makes another shot of either.
    const jumps = moves.flatMap((leg) => (jumpOf(leg) ? [{ ...leg, words: jumpWords(jumpOf(leg)!, second(leg.to)) }] : isWhip(leg) ? [{ ...leg, words: whipWords(leg) }] : []));
    const stops = [...rests.map((rest) => ({ ...rest, words: `${waits(rest)}${until(rest.to)}` })), ...jumps].sort((a, b) => a.from - b.from);
    for (const { from, to, words } of stops) {
      goesOn(from);
      clauses.push(words);
      time = to;
    }
    goesOn(duration);
    say(`${it} ${clauses.join(', then ')}`);
  }
  if (shaken) say('Handheld, with a natural shake');
  // A clip shows a jolt and not what it is of, and a model may take it for a cut or smooth it away.
  for (const words of shakeWords(view, felt, second)) say(words);
  // No clip shows what is in focus, so a model that is shown one is told of it too.
  const focus = focusWords(view, second);
  if (focus) say(focus);

  const does = asSentences(sentences);
  // Beside a clip all of it is said for that alone, its heading among it.
  const uncounted = countWords(does) - (withNumbers ? counted : does ? -1 : 0);
  return { opening: asSentences([opening]), brief: brief && asSentences([brief]), does, uncounted };
}

/** All of it, in one paragraph with no heading: "Wide shot from the side, at hip height. The camera holds still throughout." */
export function cameraWords(view: LayoutShotView, withNumbers = true): string {
  const { opening, does } = cameraTold(view, withNumbers);
  return [opening, does].filter(Boolean).join(' ');
}
