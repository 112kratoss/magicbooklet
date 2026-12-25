/**
 * What the camera shows and what it does through a shot, in words: how large the picture is of whom,
 * from which side and how high, then its moves. A model that is shown the clip is told it too, in
 * fewer words: the clip is the path, and no clip says that a camera is to hold still.
 */

import { assetSpec, entityHeight } from '@/vendor/blockout/engine/assets';
import type { CameraState, Entity, ShotSizeId } from '@/vendor/blockout/engine/types';

import { isLying, isMover, secondsWords, timesOf, type LayoutShotView, type LayoutSubjectSeen } from './layout-handoff-view';
import { cameraBasis, sizeFromFill } from './layout-shot-report';

const DEGREES = 180 / Math.PI;
/** Less than this from where it was is a camera that holds still. A rig's own shake stays under it. */
const STILL = { metres: 0.15, degrees: 3, lensMm: 1.5 };
/** A camera at rest for less than this before its first move, or after its last, is not told to hold. */
const HOLD_S = 0.3;
/** Stretches told one by one; a camera with more keys is told by its first and last. */
const MOST_LEGS = 4;
/** Somebody standing, to measure by where the picture is of nobody. */
const PERSON_M = 1.7;

const degreesFrom = (from: number, to: number): number => ((((to - from) * DEGREES) % 360) + 540) % 360 - 180;
const turn = (from: number, to: number): number => Math.round(degreesFrom(from, to));
const round = (metres: number): string => String(metres < 10 ? Math.round(metres * 10) / 10 : Math.round(metres));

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
/** How high the camera is, up to a share of the height of whom it shows. */
const HEIGHTS: ReadonlyArray<readonly [number, string]> = [
  [0.12, 'at ground level'],
  [0.36, 'at knee height'],
  [0.62, 'at hip height'],
  [0.82, 'at chest height'],
  [1.06, 'at eye level'],
  [1.6, 'from above head height'],
  [Infinity, 'from high above'],
];
/** Somebody who sits is this much of their height. */
const SITTING = 0.75;

interface Shown {
  entity: Entity;
  seen: LayoutSubjectSeen;
}

/** Whom the picture is of, first whoever has most of it nearest its middle: the named before passers-by, a thing only where nobody is. */
function shownAt(view: LayoutShotView, time: number): Shown[] {
  const all = view.subjects.flatMap((entity): Shown[] => {
    const seen = view.seen(entity.id, time);
    return seen?.inFrame ? [{ entity, seen }] : [];
  });
  const movers = all.filter(({ entity }) => isMover(entity));
  const some = movers.length > 0 ? movers : all;
  const named = some.filter(({ entity }) => entity.label);
  const share = ({ seen }: Shown): number => Math.min(1, seen.tall) * (1 - Math.abs(seen.across - 0.5));
  return [...(named.length > 0 ? named : some)].sort((a, b) => share(b) - share(a));
}

function sizeOf({ entity, seen }: Shown): ShotSizeId {
  // Of a car or a thing: as somebody who stood there would fill the picture.
  const own = ['people', 'animals'].includes(assetSpec(entity.assetId).category);
  return sizeFromFill(own ? seen.tall : (seen.tall * PERSON_M) / entityHeight(entity.assetId, entity.transform.scale, entity.params));
}

/** "Wide shot from the side", "opens on a wide shot from behind JUNE". Of nobody in view, nothing. */
function sizeAndSide(view: LayoutShotView, shown: readonly Shown[], moves: boolean, overhead: boolean): string {
  const [main] = shown;
  const over = overhead ? 'from directly above' : '';
  if (!main) return over;
  const sideOf = ({ entity, seen }: Shown) => (isMover(entity) && !isLying(view.stateOf(entity.id, 0)) ? SIDES[seen.facing] : null);
  const side = sideOf(main);
  const alike = side !== null && shown.every((one) => sideOf(one)?.[0] === side[0]);
  const from = over || (alike ? side[0] : side && main.entity.label ? `${side[1]} ${view.nameOf(main.entity.id)}` : '');
  const size = SIZES[sizeOf(main)];
  // Where the camera moves, or whoever it shows does, the size is only how the shot begins.
  const last = shownAt(view, view.shot.duration).find(({ entity }) => entity.id === main.entity.id);
  const opens = moves || !last || sizeOf(last) !== sizeOf(main);
  return `${opens ? `opens on ${/^e/u.test(size) ? 'an' : 'a'} ${size}` : size} ${from}`.trim();
}

/** "at hip height": of whoever it shows, as they stand or sit, or of a grown person where it shows nobody. */
function heightWords(view: LayoutShotView, cameraY: number, main: Shown | undefined): string {
  const person = main && assetSpec(main.entity.assetId).category === 'people' ? main.entity : null;
  const state = person ? view.stateOf(person.id, 0) : undefined;
  const tall = person ? entityHeight(person.assetId, person.transform.scale, person.params) * (state?.gait === 'sit' ? SITTING : 1) : PERSON_M;
  const share = (cameraY - (state?.position.y ?? 0)) / tall;
  return HEIGHTS.find(([most]) => share < most)![1];
}

/** "Wide shot from the side, at hip height", with the lens and the metres for a model that is not shown the clip. */
function framingWords(view: LayoutShotView, moves: boolean, withNumbers: boolean): string {
  const { camera } = view.at(0);
  const shown = shownAt(view, 0);
  const tilt = camera.tilt * DEGREES;
  const overhead = tilt < -60;
  const metres = `${Math.round(camera.position.y * 10) / 10} m`;
  const height = overhead ? '' : heightWords(view, camera.position.y, shown[0]);
  const words = [
    sizeAndSide(view, shown, moves, overhead),
    withNumbers ? `${Math.round(camera.focalLength)} mm lens` : '',
    withNumbers ? (overhead ? `${metres} up` : `${height} (${metres})`) : height,
    overhead || Math.abs(tilt) <= 12 ? '' : tilt > 0 ? 'looking up' : 'looking down',
  ].filter(Boolean).join(', ');
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/* ---------------------------------------- what it does ---------------------------------------- */

interface Leg {
  from: number;
  to: number;
}

type Stance = Pick<CameraState, 'position' | 'pan' | 'tilt' | 'roll' | 'focalLength'>;

/** Whether the camera is no longer where it was, or no longer looks there. `share` of STILL is how much that takes. */
const differs = (a: Stance, b: Stance, looks: boolean, share = 1): boolean =>
  Math.hypot(b.position.x - a.position.x, b.position.y - a.position.y, b.position.z - a.position.z) >= STILL.metres * share ||
  Math.abs(degreesFrom(a.roll, b.roll)) >= STILL.degrees * share ||
  Math.abs(b.focalLength - a.focalLength) >= STILL.lensMm * share ||
  (looks && Math.max(Math.abs(degreesFrom(a.pan, b.pan)), Math.abs(degreesFrom(a.tilt, b.tilt))) >= STILL.degrees * share);

/** From the key it leaves until the key it comes to rest at. Null: it holds still throughout, as the shot plays. */
function travelOf(view: LayoutShotView): Leg | null {
  const { camera, duration } = view.shot;
  // Turning to keep somebody in its aim is no move of its own.
  const looks = camera.trackEntityId === undefined;
  const start = view.at(0).camera;
  if (!timesOf(view).some((time) => differs(start, view.at(time).camera, looks))) return null;
  // Its keys hold no shake, so one that has hardly left is told from one that waits. A key it does
  // not set off for before the shot is over says nothing of this shot.
  const keys = [...camera.marks].sort((a, b) => a.time - b.time).filter((_, index, all) => index === 0 || all[index - 1]!.time + all[index - 1]!.hold < duration);
  const [first, last] = [keys[0]!, keys[keys.length - 1]!];
  const leaves = keys.findIndex((key) => differs(first, key, looks, 0.1));
  const rests = keys.findLastIndex((key) => differs(key, last, looks, 0.1));
  return {
    from: leaves > 0 ? keys[leaves - 1]!.time + keys[leaves - 1]!.hold : 0,
    to: rests >= 0 && rests < keys.length - 1 ? Math.min(duration, keys[rests + 1]!.time) : duration,
  };
}

function moveWords(view: LayoutShotView, { from, to }: Leg): string | null {
  const path = Array.from({ length: 21 }, (_, step) => view.at(from + ((to - from) * step) / 20).camera);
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
  const pan = turn(a.pan, b.pan);
  const tilt = turn(a.tilt, b.tilt);
  const roll = turn(a.roll, b.roll);
  const zoom = b.focalLength - a.focalLength;
  const pace = metres / Math.max(0.1, to - from);
  const adverb = pace < 0.7 ? 'slowly ' : pace > 3 ? 'quickly ' : '';
  const parts: string[] = [];
  // Turning against its own travel is going round what it looks at.
  const arcs = Math.abs(sideways) >= 0.8 && Math.abs(turned) >= 20 && Math.sign(turned) === Math.sign(sideways);
  if (arcs) {
    parts.push(`${adverb}circles to the ${sideways > 0 ? 'right' : 'left'}, ${Math.abs(turned) >= 330 ? 'all the way round' : `${round(metres)} m round`}`);
  } else if (straight >= STILL.metres) {
    const ways = [
      Math.abs(ahead) >= straight * 0.3 ? (ahead > 0 ? 'pushes forward' : 'pulls back') : '',
      Math.abs(side) >= straight * 0.3 ? `slides to the ${side > 0 ? 'right' : 'left'}` : '',
      Math.abs(moved.y) >= straight * 0.3 ? (moved.y > 0 ? 'rises' : 'sinks') : '',
    ].filter(Boolean);
    parts.push(`${adverb}${ways.join(' and ')}, ${round(metres)} m`);
  }
  if (view.shot.camera.trackEntityId === undefined && !arcs) {
    if (Math.abs(pan) >= STILL.degrees) parts.push(`turns ${Math.abs(pan)}° to the ${pan > 0 ? 'left' : 'right'}`);
    if (Math.abs(tilt) >= STILL.degrees) parts.push(`tilts ${tilt > 0 ? 'up' : 'down'} ${Math.abs(tilt)}°`);
  }
  if (Math.abs(roll) >= STILL.degrees) parts.push(Math.abs(b.roll * DEGREES) < STILL.degrees ? 'levels out' : `tips ${Math.abs(roll)}° to one side`);
  if (Math.abs(zoom) >= STILL.lensMm) parts.push(`zooms ${zoom > 0 ? 'in' : 'out'} from ${Math.round(a.focalLength)} to ${Math.round(b.focalLength)} mm`);
  return parts.length > 0 ? parts.join(', ') : null;
}

/** Its moves one after the other, each with its times. */
function legWords(view: LayoutShotView, travel: Leg): Array<Leg & { words: string }> {
  const { camera, duration } = view.shot;
  const keys = [...camera.marks].sort((a, b) => a.time - b.time);
  const legs = keys
    .slice(1)
    .map((mark, index) => ({ from: keys[index]!.time + keys[index]!.hold, to: Math.min(mark.time, duration) }))
    .filter((leg) => leg.to > leg.from);
  const told = (legs.length > MOST_LEGS ? [travel] : legs).flatMap((leg) => {
    const words = moveWords(view, leg);
    return words ? [{ ...leg, words }] : [];
  });
  return told.length > 0 ? told : [{ ...travel, words: moveWords(view, travel) ?? 'moves, and comes back to where it began' }];
}

/**
 * One paragraph with no heading: "Wide shot from the side, at hip height. The camera holds still
 * throughout." With numbers, for a model that is not shown the clip, each move is told; without, only
 * when the camera holds still and when it goes the clip's way.
 */
export function cameraWords(view: LayoutShotView, withNumbers = true): string {
  const { camera, duration } = view.shot;
  const { trackEntityId: aim, mountEntityId: mount } = camera;
  const handheld = camera.rig === 'handheld';
  const mounted = camera.rig === 'carMount' && mount !== undefined;
  const travel = mounted ? null : travelOf(view);
  const sentences = [framingWords(view, travel !== null, withNumbers)];
  const turnsAfter = (from: number, to: number): boolean =>
    aim !== undefined && timesOf(view).some((time) => time >= from && time <= to && differs(view.at(from).camera, view.at(time).camera, true));
  /** In one place it may still shake in a hand, or turn after whoever is in its aim. */
  const waits = (from: number, to: number): string => (handheld || turnsAfter(from, to) ? 'stays in its place' : 'holds still');

  if (mounted) sentences.push(`The camera is fixed to ${view.nameOf(mount)} and rides with it`);
  else if (!travel) {
    sentences.push(`The camera ${waits(0, duration)} throughout`);
    if (turnsAfter(0, duration)) sentences.push(`It keeps ${view.nameOf(aim!)} in its aim`);
  } else {
    const before = travel.from >= HOLD_S ? `${waits(0, travel.from)} until ${secondsWords(travel.from)} s` : '';
    const after = travel.to <= duration - HOLD_S ? waits(travel.to, duration) : '';
    if (withNumbers) {
      if (before) sentences.push(`The camera ${before}`);
      for (const [index, { from, to, words }] of legWords(view, travel).entries()) {
        const when = from <= 0.1 && to >= duration - 0.1 ? 'over the whole shot' : `from ${secondsWords(from)} to ${secondsWords(to)} s`;
        sentences.push(`${index === 0 && !before ? 'The camera' : 'Then it'} ${words}, ${when}`);
      }
      if (after) sentences.push(`Then it ${after}`);
      if (aim !== undefined) sentences.push(`It keeps ${view.nameOf(aim)} in its aim`);
    } else if (before || after) {
      sentences.push(`The camera ${before ? `${before}, then ` : ''}moves as in the reference video${after ? ` until ${secondsWords(travel.to)} s, then ${after}` : ''}`);
    }
  }
  if (handheld) sentences.push('Handheld, with a natural shake');
  return `${sentences.join('. ')}.`;
}
