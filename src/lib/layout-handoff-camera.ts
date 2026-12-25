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
/** Legs told one by one; a camera with more is told by where it first leaves and last comes to. */
const MOST_LEGS = 4;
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
  const [round, state] = [vehicle && view.stateOf(vehicle.id, 0), main && view.stateOf(main.id, 0)];
  if (!vehicle || !round) return '';
  const name = view.nameOf(vehicle.id);
  // Of somebody who sits in it, about the middle.
  if (state && isInside(vehicle, round, { ...state.position, y: state.position.y + SITTING })) return `inside ${name}`;
  const turned = degreesFrom(round.heading, view.at(0).camera.pan);
  const way = Math.abs(turned) < 45 ? 'ahead' : Math.abs(turned) > 135 ? 'behind it' : `to its ${turned > 0 ? 'left' : 'right'}`;
  return `from inside ${name}, looking out ${main ? `at ${isPerson(main) ? view.nameOf(main.id) : 'it'}` : way}`;
}

/**
 * "Wide shot from the side, at hip height", with the lens and the metres for a model that is not shown
 * the clip; and `brief`, what is left of it where there is no room: the lens and the metres.
 */
function framingWords(view: LayoutShotView, moves: boolean, withNumbers: boolean): { opening: string; brief: string } {
  const { camera } = view.at(0);
  const shown = shownAt(view, 0);
  const [main] = shown;
  const vehicle = vehicleRound(view, 0);
  const [tilt, roll] = [camera.tilt * DEGREES, camera.roll * DEGREES];
  const straight = !looksSteeply(camera) ? '' : tilt > 0 ? 'below' : 'above';
  const height = heightOf(view, main, 0);
  let shot = straight ? `from directly ${straight}` : '';
  if (main) {
    const side = sideOf(view, main, 0);
    const alike = side !== null && shown.every((one) => !isMover(one) || sideOf(view, one, 0)?.[0] === side[0]);
    const from = shot || (alike || (side && !isPerson(main)) ? side[0] : side && main.label ? `${side[1]} ${view.nameOf(main.id)}` : '');
    const size = sizeOf(view, main, 0);
    // Where it is another picture at any time after, this is only how the shot begins.
    const times = timesOf(view);
    const opens =
      moves ||
      [0.25, 0.5, 0.75, 1].some((share) => {
        const time = times[Math.round(share * (times.length - 1))]!;
        if (vehicleRound(view, time) !== vehicle || (!view.seen(main.id, time)?.inFrame && view.seen(main.id, 0)?.inFrame)) return true;
        const then = sideOf(view, main, time);
        return sizeOf(view, main, time) !== size || (!straight && ((side !== null && then !== null && then[0] !== side[0]) || heightOf(view, main, time).words !== height.words));
      });
    shot = `${opens ? `opens on ${size}` : size.replace(/^an? /u, '')} ${from}`.trim();
  }
  const looks = [
    straight || Math.abs(tilt) <= 12 ? '' : tilt > 0 ? 'looking up' : 'looking down',
    withNumbers && Math.abs(roll) >= 5 ? `tipped ${degreesWords(roll)} to one side` : '',
  ];
  const lens = withNumbers ? `${Math.round(camera.focalLength)} mm lens` : '';
  const high = straight ? (withNumbers ? `${height.metres} up` : '') : `${height.words}${withNumbers ? ` (${height.metres})` : ''}`;
  return {
    opening: [shot, insideWords(view, main, vehicle), lens, high, ...looks].filter(Boolean).join(', '),
    brief: withNumbers ? [lens, `${height.metres} up`, straight ? `looking straight ${tilt > 0 ? 'up' : 'down'}` : '', ...looks].filter(Boolean).join(', ') : '',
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

/** What the camera's keys do with it, stretch by stretch: in the scene, or on what carries it. */
interface Path {
  /** How far it goes in all, step by step, metres: a turn counts as the way round something a few metres off. */
  way: number;
  /** From key to key, the legs that take it nowhere among them. */
  keyed: Stretch[];
  /** The legs that take it somewhere. */
  legs: Stretch[];
  /** When it stays where it is for long enough to be told. */
  rests: Stretch[];
  /** What it does on one, in words, and whether any of it is large. */
  tell(leg: Stretch): { words: string; large: boolean };
  /** Whether the picture itself stays as it is through a rest, shake and aim and all. */
  holds(rest: Stretch): boolean;
  /** Whether it turns through a rest, to keep somebody in its aim. */
  turns(rest: Stretch): boolean;
}

function pathOf(view: LayoutShotView, mount?: string): Path {
  const { camera, duration } = view.shot;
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
  const close = new Map<number, number>();
  /** How far ahead the nearest of all that it shows then is, metres, asked at a few of the moments that the engine has played. */
  const nearest = ({ from, to }: Stretch): number =>
    Math.min(
      FAR_M,
      ...[0, 0.25, 0.5, 0.75, 1].map((share) => {
        const time = grid[Math.round(((from + (to - from) * share) / duration) * (grid.length - 1))]!;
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

  // A key's hold, then the leg to the next: as the engine plays them, to the end of the shot.
  const keys = [...camera.marks].sort((a, b) => a.time - b.time);
  const leaves = keys.map((key, index) => (keys[index + 1] ? Math.min(key.time + key.hold, Math.max(key.time, keys[index + 1]!.time - 0.1)) : duration));
  const keyed = keys
    .slice(1)
    .map((key, index) => ({ from: leaves[index]!, to: Math.min(key.time, duration) }))
    .filter(({ from, to }) => to > from);
  const between = (parts: readonly Stretch[]): Stretch[] => [...parts, { from: duration, to: duration }].map(({ from }, index) => ({ from: parts[index - 1]?.to ?? 0, to: from }));
  // Mounted on something, and told as it goes in the scene, it may be taken along between its keys as well.
  const carried = mount === undefined && camera.rig === 'carMount' && camera.mountEntityId !== undefined;
  const all = carried ? [...keyed, ...between(keyed).filter(({ from, to }) => to > from)].sort((a, b) => a.from - b.from) : keyed;
  // A leg that would take a whole shot's length to be seen to move takes it nowhere.
  const moving = slidesOver({ from: 0, to: duration }, STILL) ? all.filter((leg) => slidesOver(leg, (STILL * (leg.to - leg.from)) / duration + 1e-9)) : [];
  // Nor do those that only turn it, where all of them between two moves of another kind come to no turn, and to little in the picture.
  const others = moving.filter((leg) => slidesBy(leg, 0.1, (time) => unturned(at(leg.from), at(time))) > 1e-6);
  const turned = (a: CameraState, b: CameraState): number => Math.hypot(degreesFrom(a.pan, b.pan), degreesFrom(a.tilt, b.tilt));
  const held = (others.length > 0 ? between(others) : []).filter(
    (stretch) => during(stretch).every((time) => turned(at(stretch.from), at(time)) < LEAST_TURN) && slidesBy(stretch, FAR_M, at) <= NUDGE * Math.max(1, 1 / aspect),
  );
  const legs = moving.filter((leg) => !held.some(({ from, to }) => from <= leg.from && leg.to <= to));
  const rests = between(legs).filter(({ from, to }) => to - from >= (from === 0 || to === duration ? HOLD_S : WAIT_S));
  const played = (time: number): CameraState => view.at(time).camera;

  return {
    way: during({ from: 0, to: duration }).reduce((way, time, index, times) => {
      const a = at(times[index - 1] ?? 0);
      const b = own(a, at(time));
      return way + Math.hypot(b.position.x - a.position.x, b.position.y - a.position.y, b.position.z - a.position.z) + (Math.abs(degreesFrom(a.pan, b.pan)) / DEGREES) * AHEAD_M;
    }, 0),
    keyed,
    legs,
    rests,
    tell: (leg) => moveWords([leg.from, ...during(leg)].map(at), leg, aimed, (a, ...later) => slides(a, later.map((b) => own(a, b)), nearest(leg), aspect)),
    holds: (rest) => slidesBy(rest, FAR_M, played) <= STILL && slidesBy(rest, nearest(rest), played) <= STILL,
    turns: (rest) => slidesBy(rest, FAR_M, at) > STILL,
  };
}

/** What a leg does, in words: each part that is large enough to tell, or the one that is seen most. */
function moveWords(path: readonly CameraState[], { from, to }: Stretch, aimed: boolean, slid: (a: CameraState, ...later: CameraState[]) => number): { words: string; large: boolean } {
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
  const [pan, tilt, roll] = [degreesFrom(a.pan, b.pan), degreesFrom(a.tilt, b.tilt), degreesFrom(a.roll, b.roll)];
  const zoom = b.focalLength - a.focalLength;
  const pace = metres / Math.max(0.1, to - from);
  const adverb = pace < 0.7 ? 'slowly ' : pace > 3 ? 'quickly ' : '';
  // Turning against its own travel is going round what it looks at.
  const circles = Math.abs(sideways) >= 0.8 && Math.abs(turned) >= 20 && Math.sign(turned) === Math.sign(sideways);
  const ways = [
    Math.abs(ahead) >= straight * 0.3 ? (ahead > 0 ? 'pushes forward' : 'pulls back') : '',
    Math.abs(side) >= straight * 0.3 ? `slides to the ${side > 0 ? 'right' : 'left'}` : '',
    Math.abs(moved.y) >= straight * 0.3 ? (moved.y > 0 ? 'rises' : 'sinks') : '',
  ].filter(Boolean);
  const travels = circles
    ? `${adverb}circles to the ${sideways > 0 ? 'right' : 'left'}, ${Math.abs(turned) >= 330 ? 'all the way round' : `${metresWords(metres)} round`}`
    : `${adverb}${ways.join(' and ')}, ${metresWords(metres)}`;
  const parts: Array<{ told: boolean; words: string; alone: Partial<CameraState> }> = [
    { told: circles || straight >= PART.metres, words: travels, alone: { position: b.position } },
    ...(aimed || circles
      ? []
      : [
          { told: Math.abs(pan) >= PART.degrees, words: `turns ${degreesWords(pan)} to the ${pan > 0 ? 'left' : 'right'}`, alone: { pan: b.pan } },
          { told: Math.abs(tilt) >= PART.degrees, words: `tilts ${tilt > 0 ? 'up' : 'down'} ${degreesWords(tilt)}`, alone: { tilt: b.tilt } },
        ]),
    { told: Math.abs(roll) >= PART.degrees, words: Math.abs(b.roll * DEGREES) < PART.degrees ? 'levels out' : `tips ${degreesWords(roll)} to one side`, alone: { roll: b.roll } },
    {
      told: Math.abs(zoom) >= PART.lensMm,
      words: `zooms ${zoom > 0 ? 'in' : 'out'} from ${Math.round(a.focalLength)} to ${Math.round(b.focalLength)} mm`,
      alone: { focalLength: b.focalLength, vfov: b.vfov },
    },
  ];
  const told = parts.filter((part) => part.told);
  if (told.length > 0) return { words: told.map(({ words }) => words).join(', '), large: true };
  if (slid(a, b) < slid(a, ...path) / 2) return { words: 'moves, and comes back to where it began', large: false };
  const [most] = parts.map(({ words, alone }) => ({ words, share: slid(a, { ...a, ...alone }) })).sort((x, y) => y.share - x.share);
  return { words: most!.words, large: false };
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

/**
 * With numbers, for a model that is not shown the clip, each move is told; without, only when the
 * camera holds still and when it goes the clip's way.
 */
export function cameraTold(view: LayoutShotView, withNumbers: boolean): CameraTold {
  const { camera, duration } = view.shot;
  const aim = camera.trackEntityId;
  const inScene = pathOf(view);
  const onIt = camera.rig === 'carMount' && camera.mountEntityId !== undefined ? pathOf(view, camera.mountEntityId) : inScene;
  // On what stands, or left behind by what drives off, it is a camera like any other.
  const mount = onIt.way < inScene.way - Math.max(0.01, inScene.way * 0.01) ? camera.mountEntityId : undefined;
  const shaken = camera.rig === 'handheld' && camera.rigIntensity >= LEAST_SHAKE;
  const { keyed, legs, rests, tell, holds, turns } = mount === undefined ? inScene : onIt;
  const { opening, brief } = framingWords(view, legs.length > 0, withNumbers);
  const sentences: string[] = [];
  let counted = 0;
  const say = (words: string, counts = countWords(words)): void => {
    sentences.push(words);
    counted += counts;
  };

  const carrier = view.scene.entities.find(({ id }) => id === mount);
  const [rides, them] = carrier && assetSpec(carrier.assetId).category === 'people' ? ['moves', 'them'] : ['rides', 'it'];
  const it = mount === undefined ? 'The camera' : `The camera ${rides} with ${view.nameOf(mount)} and`;
  /** In one place it may still shake in a hand, or turn after whoever is in its aim. */
  const waits = (rest: Stretch): string => (mount !== undefined ? `is fixed to ${them}` : shaken || !holds(rest) ? 'stays in its place' : 'holds still');
  const until = (time: number): string => (time < duration ? ` until ${secondsWords(time)} s` : '');
  /** A cut made of two keys begins and ends at one time, as it is told. */
  const atOnce = ({ from, to }: Stretch): boolean => secondsWords(from) === secondsWords(to);

  if (legs.length === 0) {
    say(mount === undefined ? `The camera ${waits({ from: 0, to: duration })} throughout` : `The camera is fixed to ${view.nameOf(mount)} and ${rides} with ${them}`, 0);
    if (aim !== undefined && turns({ from: 0, to: duration })) say(`It keeps ${view.nameOf(aim)} in its aim`);
  } else if (withNumbers) {
    const whole = { from: legs[0]!.from, to: legs[legs.length - 1]!.to };
    const many = legs.length > MOST_LEGS;
    const onTheWay = many ? rests.filter(({ from, to }) => from > whole.from && to < whole.to) : [];
    const moveIn = (leg: Stretch): { from: number; words: string; counts: number } => {
      const when = leg.from <= 0.1 && leg.to >= duration - 0.1 ? 'over the whole shot' : atOnce(leg) ? `at ${secondsWords(leg.from)} s` : `from ${secondsWords(leg.from)} to ${secondsWords(leg.to)} s`;
      const { words, large } = tell(leg);
      return { from: leg.from, words: `${words}, ${when}`, counts: large ? countWords(`Then it ${words}, ${when}`) : 0 };
    };
    // However many of a camera's many keys are told, they count as the one move they come to.
    const once = keyed.length > MOST_LEGS ? moveIn({ from: keyed[0]!.from, to: keyed[keyed.length - 1]!.to }).counts : null;
    const steps = [
      ...rests.filter((rest) => !onTheWay.includes(rest)).map((rest) => ({ from: rest.from, words: `${waits(rest)}${until(rest.to)}`, counts: 0 })),
      ...(many ? [whole] : legs).map(moveIn).map((move, index) => (once === null ? move : { ...move, counts: index === 0 ? once : 0 })),
    ].sort((a, b) => a.from - b.from);
    for (const [index, { words, counts }] of steps.entries()) say(`${index === 0 ? it : 'Then it'} ${words}`, counts);
    if (onTheWay.length > 0) say(`On the way it ${waits(onTheWay[0]!)} ${onTheWay.map(({ from, to }) => `from ${secondsWords(from)} to ${secondsWords(to)} s`).join(' and ')}`, 0);
    if (aim !== undefined) say(`It keeps ${view.nameOf(aim)} in its aim`);
  } else if (rests.length > 0 || mount !== undefined) {
    const clauses: string[] = [];
    let [time, moved] = [0, false];
    const goesOn = (to: number): void => {
      if (to <= time) return;
      clauses.push(atOnce({ from: time, to }) ? `jumps${moved ? '' : ' as in the reference video'}` : `moves ${moved ? 'again' : 'as in the reference video'}${until(to)}`);
      moved = true;
    };
    for (const rest of rests) {
      goesOn(rest.from);
      clauses.push(`${waits(rest)}${until(rest.to)}`);
      time = rest.to;
    }
    goesOn(duration);
    say(`${it} ${clauses.join(', then ')}`);
  }
  if (shaken) say('Handheld, with a natural shake');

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
