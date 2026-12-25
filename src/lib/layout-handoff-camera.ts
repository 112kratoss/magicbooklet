/**
 * What the camera shows and what it does through a shot, in words: how large the picture is of whom,
 * from which side and how high, then its moves. A model that is shown the clip is told it too, in
 * fewer words: the clip is the path, and no clip says that a camera is to hold still.
 *
 * Whether it holds still is measured in the picture, as whoever watches it would: two degrees are
 * nothing on a wide lens and a fifth of the picture on a long one.
 */

import { assetSpec, entityHeight } from '@/vendor/blockout/engine/assets';
import { ASPECT_RATIOS } from '@/vendor/blockout/engine/camera';
import { RigNoise } from '@/vendor/blockout/engine/rigs';
import type { CameraState, Entity, ShotSizeId } from '@/vendor/blockout/engine/types';

import { layoutCameraJumps } from './layout-camera-jumps';
import type { LayoutShot } from './layout-doc-limits';
import { isLying, isMover, looksStraightDown, secondsWords, timesOf, type LayoutShotView, type LayoutSubjectSeen } from './layout-handoff-view';
import { cameraBasis, projectPoint, sizeFromFill, subjectView } from './layout-shot-report';

const DEGREES = 180 / Math.PI;
/** A camera holds still while nothing it shows slides or grows by more than this share of the picture's width. */
const STILL = 0.02;
/** From here on each part of a move is told. Of a move with nothing this large in it, its largest part is. */
const PART = { metres: 0.15, degrees: 3, lensMm: 1.5 };
/** A camera at rest for less than this before its first move, or after its last, is not told to hold. */
const HOLD_S = 0.3;
/** Nor for less than this between two of them. */
const WAIT_S = 1;
/** Legs told one by one; a camera with more is told by where it first leaves and last comes to. */
const MOST_LEGS = 4;
/** Somebody standing, to measure by where the picture is of nobody, or of a car. */
const PERSON_M = 1.7;
/** How far ahead a camera looks that shows nobody, metres. */
const AHEAD_M = 5;

const degreesFrom = (from: number, to: number): number => ((((to - from) * DEGREES) % 360) + 540) % 360 - 180;
const tenth = (value: number): number => Math.round(value * 10) / 10;
const metresWords = (metres: number): string => (metres < 0.2 ? `${Math.round(metres * 100)} cm` : `${metres < 10 ? tenth(metres) : Math.round(metres)} m`);
const degreesWords = (degrees: number): string => `${Math.abs(degrees) < 1 ? tenth(Math.abs(degrees)) : Math.round(Math.abs(degrees))}°`;
const countWords = (text: string): number => text.split(/\s+/u).filter(Boolean).length;
const asSentences = (sentences: readonly string[]): string => sentences.map((sentence) => `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}.`).join(' ');

/* ---------------------------------------- what it shows --------------------------------------- */

const SIZES: Record<ShotSizeId, string> = {
  EWS: 'extreme wide shot',
  WS: 'wide shot',
  FS: 'full shot',
  MS: 'medium shot',
  MCU: 'medium close-up',
  CU: 'close-up',
  ECU: 'extreme close-up',
};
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
/** Somebody who sits is this much of their height. */
const SITTING = 0.75;
/** Higher than this off the ground, what flies is in the air. */
const AIRBORNE_M = 0.5;
/** Others this near stand on the floor the camera looks at. */
const NEAR_BY_M = 8;
/** Something this wide either way from its middle is a floor to stand on. */
const FLOOR_M = 2;

/** The shot report's own measure of how much of the picture's height a subject fills: from above, its length. */
function fillOf(view: LayoutShotView, entity: Entity, time: number): number {
  const state = view.stateOf(entity.id, time);
  return state ? subjectView(view.at(time).camera, ASPECT_RATIOS[view.shot.aspect], entity, state.position, state.heading).fill : 0;
}

/** Whom the picture is of, first whoever has most of it nearest its middle: the named before passers-by, a thing only where nobody is. */
function shownAt(view: LayoutShotView, time: number): Entity[] {
  const all = view.subjects.flatMap((entity) => {
    const seen = view.seen(entity.id, time);
    return seen?.inFrame ? [{ entity, share: Math.min(1, fillOf(view, entity, time)) * (1 - Math.abs(seen.across - 0.5)) }] : [];
  });
  const movers = all.filter(({ entity }) => isMover(entity));
  const some = movers.length > 0 ? movers : all;
  const named = some.filter(({ entity }) => entity.label);
  return [...(named.length > 0 ? named : some)].sort((a, b) => b.share - a.share).map(({ entity }) => entity);
}

/** Which side of somebody the camera sees. Of a thing, or of somebody lying, none. */
const sideOf = (view: LayoutShotView, entity: Entity, time: number): readonly [string, string] | null => {
  const seen = view.seen(entity.id, time);
  return seen && isMover(entity) && !isLying(view.stateOf(entity.id, time)) ? SIDES[seen.facing] : null;
};

/** The floor under what a camera looks at that shows nobody: the ground, the top of what is built there, or what others stand on near by. */
function floorAhead(view: LayoutShotView, time: number): number {
  const { camera, entities } = view.at(time);
  const { forward } = cameraBasis(camera.pan, 0, 0);
  const levels = entities.flatMap((state): number[] => {
    const entity = view.scene.entities.find(({ id }) => id === state.entityId);
    if (!entity || assetSpec(entity.assetId).category === 'environment') return [];
    const { footprint, motion } = assetSpec(entity.assetId);
    const wide = footprint * entity.transform.scale;
    const stands = isMover(entity);
    if (stands ? motion === 'flying' : wide < FLOOR_M) return [];
    const level = state.position.y + (stands ? 0 : entityHeight(entity.assetId, entity.transform.scale, entity.params));
    if (level > camera.position.y) return [];
    // Where its look comes down to that level, and no further off than it looks.
    const reach = camera.tilt < 0 ? Math.min(AHEAD_M, (camera.position.y - level) / Math.tan(-camera.tilt)) : AHEAD_M;
    const away = (ahead: number) => Math.hypot(camera.position.x + forward.x * ahead - state.position.x, camera.position.z + forward.z * ahead - state.position.z);
    return stands ? (Math.min(away(0), away(reach)) <= NEAR_BY_M ? [level] : []) : away(reach) <= wide ? [level] : [];
  });
  return Math.max(0, ...levels);
}

/** How high the camera is, from whatever whom it shows stands on or flies at: in words, and in metres. */
function heightOf(view: LayoutShotView, main: Entity | undefined, time: number): { words: string; metres: string } {
  const { y } = view.at(time).camera.position;
  const state = main && view.stateOf(main.id, time);
  const base = state ? state.position.y : floorAhead(view, time);
  const { category, motion } = main ? assetSpec(main.assetId) : { category: null, motion: null };
  const tall = main ? entityHeight(main.assetId, main.transform.scale, main.params) : PERSON_M;
  if (main && motion === 'flying' && base > AIRBORNE_M) {
    const words = y < base - AIRBORNE_M ? 'from below' : y > base + tall + AIRBORNE_M ? 'from above' : `level with ${view.nameOf(main.id)}`;
    return { words, metres: `${tenth(y)} m` };
  }
  const person = category === 'people' ? tall * (state?.gait === 'sit' ? SITTING : 1) : PERSON_M;
  const own = (y - base) / person;
  // Over somebody's head beside it, it is not yet high above a bus.
  const share = own > OVERHEAD ? Math.max(OVERHEAD, (y - base) / Math.max(person, tall)) : own;
  return { words: HEIGHTS.find(([most]) => share < most)![1], metres: `${tenth(share < HEIGHTS[0]![0] ? y : y - base)} m` };
}

/**
 * "Wide shot from the side, at hip height", with the lens and the metres for a model that is not shown
 * the clip; and `brief`, what is left of it where there is no room: the lens and the metres.
 */
function framingWords(view: LayoutShotView, moves: boolean, withNumbers: boolean): { opening: string; brief: string } {
  const begins = view.from;
  const { camera } = view.at(begins);
  const end = view.shot.duration;
  const shown = shownAt(view, begins);
  const [main] = shown;
  const [tilt, roll] = [camera.tilt * DEGREES, camera.roll * DEGREES];
  const overhead = looksStraightDown(camera);
  const height = heightOf(view, main, begins);
  let shot = overhead ? 'from directly above' : '';
  if (main) {
    const side = sideOf(view, main, begins);
    const alike = side !== null && shown.every((one) => sideOf(view, one, begins)?.[0] === side[0]);
    const from = shot || (alike ? side[0] : side && main.label ? `${side[1]} ${view.nameOf(main.id)}` : '');
    const size = SIZES[sizeFromFill(fillOf(view, main, begins))];
    // Where it is another picture by the end, this is only how the shot begins.
    const last = sideOf(view, main, end);
    const opens =
      moves ||
      !view.seen(main.id, end)?.inFrame ||
      SIZES[sizeFromFill(fillOf(view, main, end))] !== size ||
      (!overhead && ((side !== null && last !== null && last[0] !== side[0]) || heightOf(view, main, end).words !== height.words));
    shot = `${opens ? `opens on ${/^e/u.test(size) ? 'an' : 'a'} ${size}` : size} ${from}`.trim();
  }
  const looks = [
    overhead || Math.abs(tilt) <= 12 ? '' : tilt > 0 ? 'looking up' : 'looking down',
    withNumbers && Math.abs(roll) >= 5 ? `tipped ${degreesWords(roll)} to one side` : '',
  ];
  const lens = withNumbers ? `${Math.round(camera.focalLength)} mm lens` : '';
  const high = overhead ? (withNumbers ? `${height.metres} up` : '') : `${height.words}${withNumbers ? ` (${height.metres})` : ''}`;
  return {
    opening: [shot, lens, high, ...looks].filter(Boolean).join(', '),
    brief: withNumbers ? [lens, `${height.metres} up`, overhead ? 'looking straight down' : '', ...looks].filter(Boolean).join(', ') : '',
  };
}

/* ---------------------------------------- what it does ---------------------------------------- */

interface Stretch {
  from: number;
  to: number;
}

/** How far what is `far` metres ahead slides or grows in the picture from one stance of the camera to another, as a share of its width. */
function slides(a: CameraState, b: CameraState, far: number, aspect: number): number {
  const { forward, right, up } = cameraBasis(a.pan, a.tilt, a.roll);
  const high = Math.tan(a.vfov / 2) * far;
  const now = ([x, y]: readonly [number, number]) => {
    const [across, above] = [high * aspect * x, high * y];
    const point = projectPoint(b, aspect, {
      x: a.position.x + forward.x * far + right.x * across + up.x * above,
      y: a.position.y + forward.y * far + right.y * across + up.y * above,
      z: a.position.z + forward.z * far + right.z * across + up.z * above,
    });
    // From the picture's middle, in its widths.
    return { x: point.ndcX / 2, y: point.ndcY / 2 / aspect, behind: point.depth <= 0 };
  };
  // Its middle and the middle of each edge.
  const places = [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]] as const;
  const points = places.map(now);
  if (points.some(({ behind }) => behind)) return Infinity;
  const slid = places.map(([x, y], index) => Math.hypot(points[index]!.x - x / 2, points[index]!.y - y / 2 / aspect));
  const grown = Math.abs(Math.hypot(points[2]!.x - points[1]!.x, points[2]!.y - points[1]!.y) - 1);
  return Math.max(...slid, grown);
}

/** What the camera's keys do with it, stretch by stretch: in the scene, or on what carries it. */
interface Path {
  /** How far it goes in all, step by step, in widths of its picture. */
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
  const { from: begins, shot: { camera, duration } } = view;
  const aspect = ASPECT_RATIOS[view.shot.aspect];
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
  // Turning to keep somebody in its aim is no move of its own.
  const own = (a: CameraState, b: CameraState): CameraState => (aimed ? { ...b, pan: a.pan, tilt: a.tilt } : b);

  /** How far ahead the nearest of whom it shows then is, metres. */
  const nearest = ({ from, to }: Stretch): number => {
    const near = [0, 0.25, 0.5, 0.75, 1].flatMap((share) =>
      view.subjects.flatMap((entity) => {
        const seen = view.seen(entity.id, from + (to - from) * share);
        return seen?.inFrame ? [seen.metresAhead] : [];
      }),
    );
    return near.length > 0 ? Math.min(...near) : AHEAD_M;
  };
  const during = ({ from, to }: Stretch): number[] => [...timesOf(view).filter((time) => time > from && time < to), to];
  const slidesBy = (stretch: Stretch, far: number, stance: (time: number) => CameraState): number =>
    Math.max(...during(stretch).map((time) => slides(at(stretch.from), stance(time), far, aspect)));
  /** Asked how near anybody is only where that decides it. */
  const slidesOver = (stretch: Stretch, most: number): boolean => {
    const stance = (time: number) => own(at(stretch.from), at(time));
    return slidesBy(stretch, 0.1, stance) > most && slidesBy(stretch, nearest(stretch), stance) > most;
  };

  // A key's hold, then the leg to the next: as the engine plays them, to the end of the shot, or what of them a cut of a film shows.
  const keys = [...camera.marks].sort((a, b) => a.time - b.time);
  const leaves = keys.map((key, index) => (keys[index + 1] ? Math.min(key.time + key.hold, Math.max(key.time, keys[index + 1]!.time - 0.1)) : duration));
  const all = keys
    .slice(1)
    .map((key, index) => ({ from: Math.max(begins, leaves[index]!), to: Math.min(key.time, duration) }))
    .filter(({ from, to }) => to > from);
  // A leg that would take a whole shot's length to be seen to move takes it nowhere.
  const legs = slidesOver({ from: begins, to: duration }, STILL) ? all.filter((leg) => slidesOver(leg, (STILL * (leg.to - leg.from)) / (duration - begins) + 1e-9)) : [];
  const rests = [...legs, { from: duration, to: duration }]
    .map((leg, index) => ({ from: index === 0 ? begins : legs[index - 1]!.to, to: leg.from }))
    .filter(({ from, to }) => to - from >= (from === begins || to === duration ? HOLD_S : WAIT_S));

  return {
    way: during({ from: begins, to: duration }).reduce((way, time, index, times) => way + slides(at(times[index - 1] ?? begins), at(time), AHEAD_M, aspect), 0),
    keyed: all,
    legs,
    rests,
    tell: (leg) => moveWords(at, leg, aimed, (a, b) => slides(a, b, nearest(leg), aspect)),
    holds: (rest) => slidesBy(rest, nearest(rest), (time) => view.at(time).camera) <= STILL,
    turns: (rest) => slidesBy(rest, nearest(rest), at) > STILL,
  };
}

/** What a leg does, in words: each part that is large enough to tell, or the one that is seen most. */
function moveWords(at: (time: number) => CameraState, { from, to }: Stretch, aimed: boolean, slid: (a: CameraState, b: CameraState) => number): { words: string; large: boolean } {
  const path = Array.from({ length: 21 }, (_, step) => at(from + ((to - from) * step) / 20));
  const [a, b] = [path[0]!, path[path.length - 1]!];
  const { forward, right } = cameraBasis(a.pan, 0, 0);
  const moved = { x: b.position.x - a.position.x, y: b.position.y - a.position.y, z: b.position.z - a.position.z };
  const ahead = moved.x * forward.x + moved.z * forward.z;
  const side = moved.x * right.x + moved.z * right.z;
  const straight = Math.hypot(ahead, side, moved.y);
  // Step by step: the way it went, which is longer than the straight line where it goes round something, and how far round.
  let [metres, sideways, turned] = [0, 0, 0];
  for (const [index, q] of path.slice(1).entries()) {
    const p = path[index]!;
    const across = cameraBasis(p.pan, 0, 0).right;
    metres += Math.hypot(q.position.x - p.position.x, q.position.y - p.position.y, q.position.z - p.position.z);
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
  const [most] = parts.map(({ words, alone }) => ({ words, share: slid(a, { ...a, ...alone }) })).sort((x, y) => y.share - x.share);
  return { words: most!.share > STILL / 2 ? most!.words : 'moves, and comes back to where it began', large: false };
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

/** Times named one by one; past these they are only counted. */
const MOST_TIMES = 6;

/** The jolts and rumbles set on the camera. What an explosion does to it is told with the explosion. */
function shakeWords({ from, shot: { camera, duration } }: LayoutShotView, second: (time: number) => string): string[] {
  const felt = (camera.shakes ?? []).filter((shake) => shake.time >= from - 1e-6 && shake.time < duration);
  const hits = [...new Set(felt.filter(({ feel }) => feel === 'hit').map(({ time }) => second(time)))];
  const left = hits.length - MOST_TIMES;
  const named = hits.slice(0, MOST_TIMES);
  const rumbles = felt.filter(({ feel }) => feel === 'rumble').slice(0, MOST_TIMES);
  return [
    ...(hits.length > 0 ? [`It jolts at ${left > 0 ? `${named.join(', ')} s and ${left} more ${left === 1 ? 'time' : 'times'}` : `${named.join(', ').replace(/, ([^,]*)$/u, ' and $1')} s`}`] : []),
    ...rumbles.map((shake) => `It trembles from ${second(shake.time)} to ${second(Math.min(duration, shake.time + shake.duration))} s`),
  ];
}

/** Who is in focus, and when it goes to somebody else: "The focus is on JUNE, then goes to KENJI at 3 s". '' where it is not said. */
function focusWords(view: LayoutShotView, second: (time: number) => string): string {
  const pulls = ((view.shot as LayoutShot).camera.focus ?? []).filter(({ time }) => time < view.shot.duration);
  const first = pulls.filter(({ time, duration }) => time + duration <= view.from + 1e-6).at(-1);
  const goes = pulls
    .slice(first ? pulls.indexOf(first) + 1 : 0)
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
 */
export function cameraTold(view: LayoutShotView, withNumbers: boolean, clock?: (seconds: number) => number): CameraTold {
  const { from: begins, shot: { camera, duration } } = view;
  const second = (time: number): string => secondsWords(clock ? clock(time) : time);
  const aim = camera.trackEntityId;
  const inScene = pathOf(view);
  const onIt = camera.rig === 'carMount' && camera.mountEntityId !== undefined ? pathOf(view, camera.mountEntityId) : inScene;
  // On what stands, or left behind by what drives off, it is a camera like any other.
  const mount = onIt.way < inScene.way * 0.99 ? camera.mountEntityId : undefined;
  const shaken = camera.rig === 'handheld' && camera.rigIntensity > 0;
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
  const until = (time: number): string => (time < duration ? ` until ${second(time)} s` : '');

  if (legs.length === 0) {
    say(mount === undefined ? `The camera ${waits({ from: begins, to: duration })} throughout${clock ? ' this shot' : ''}` : `The camera is fixed to ${view.nameOf(mount)} and ${rides} with ${them}`, 0);
    if (aim !== undefined && turns({ from: begins, to: duration })) say(`It keeps ${view.nameOf(aim)} in its aim`);
  } else if (withNumbers) {
    const whole = { from: legs[0]!.from, to: legs[legs.length - 1]!.to };
    const many = legs.length > MOST_LEGS;
    const onTheWay = many ? rests.filter(({ from, to }) => from > whole.from && to < whole.to) : [];
    const jumps = layoutCameraJumps(view.shot);
    const jumpOf = (leg: Stretch) => jumps.find(({ from, t }) => leg.from >= from - 1e-6 && Math.abs(leg.to - t) < 1e-6);
    // Many keys are one move, but for where the camera jumps among them.
    const moves = legs.reduce<Stretch[]>((all, leg) => {
      const last = all.at(-1);
      if (last && !jumpOf(last) && !jumpOf(leg)) last.to = leg.to;
      else all.push({ ...leg });
      return all;
    }, []);
    const moveIn = (leg: Stretch): { from: number; words: string; counts: number } => {
      const jump = jumpOf(leg);
      if (jump) {
        const words = `jumps to ${jump.metres > 0.3 ? 'another place' : jump.degrees > 10 ? 'look another way' : 'another lens'} at ${second(leg.to)} s, as a cut does`;
        return { from: leg.from, words, counts: countWords(`${it} ${words}`) };
      }
      const when = leg.from <= begins + 0.1 && leg.to >= duration - 0.1 ? 'over the whole shot' : `from ${second(leg.from)} to ${second(leg.to)} s`;
      const { words, large } = tell(leg);
      return { from: leg.from, words: `${words}, ${when}`, counts: large ? countWords(`${it} ${words}, ${when}`) : 0 };
    };
    // However many of a camera's many keys are told, they count as the one move they come to.
    const once = keyed.length > MOST_LEGS ? moveIn({ from: keyed[0]!.from, to: keyed[keyed.length - 1]!.to }).counts : null;
    const steps = [
      ...rests.filter((rest) => !onTheWay.includes(rest)).map((rest) => ({ from: rest.from, words: `${waits(rest)}${until(rest.to)}`, counts: 0 })),
      ...(many ? moves : legs).map(moveIn).map((move, index) => (once === null ? move : { ...move, counts: index === 0 ? once : 0 })),
    ].sort((a, b) => a.from - b.from);
    for (const [index, { words, counts }] of steps.entries()) say(`${index === 0 ? it : 'Then it'} ${words}`, counts);
    if (onTheWay.length > 0) say(`On the way it ${waits(onTheWay[0]!)} ${onTheWay.map(({ from, to }) => `from ${second(from)} to ${second(to)} s`).join(' and ')}`, 0);
    if (aim !== undefined) say(`It keeps ${view.nameOf(aim)} in its aim`);
  } else if (rests.length > 0 || mount !== undefined) {
    const clauses: string[] = [];
    let [time, moved] = [begins, false];
    const goesOn = (to: number): void => {
      if (to <= time) return;
      clauses.push(`moves ${moved ? 'again' : 'as in the reference video'}${until(to)}`);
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
  if (withNumbers) for (const words of shakeWords(view, second)) say(words);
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
