/**
 * The moments of marks: who goes where, who sits, lies down, falls or gets up, and whose body moves
 * where they stand. Read off the shot as it plays and not off the marks, so that what nobody wrote
 * down (getting up between two blows, being carried) is told, and nothing is that does not happen.
 */

import { assetSpec } from '@/vendor/blockout/engine/assets';
import type { Entity, EntityState, GaitId } from '@/vendor/blockout/engine/types';

import { reachToward } from './layout-handoff-size';
import { LAYOUT_MOMENT_WEIGHT, type LayoutFootwork, type LayoutMoment, type LayoutMomentProvider } from './layout-handoff-moments';
import { isInside, isOn } from './layout-handoff-frame';
import { isLying, marksOf, placeWords, SAME_PLACE_M, sizeWords, STEP_S, timesOf, type LayoutShotView } from './layout-handoff-view';
import { cameraBasis } from './layout-shot-report';

const SAME_TIME = 1e-6;
/** Slower than this is standing, metres a second. */
const MOVING = 0.15;
/** A stop shorter than this is a stride within one move. */
const PAUSE_S = 0.4;
/** Two things nearer than this, past their own sizes, are beside each other. */
const BESIDE_M = 1.3;
/** Joints that turn less than this, all together, are of someone who stands, radians a second. */
const BODY_MOVES = 0.6;
/** A dance rests this long on a beat. */
const BEAT_S = 0.6;
/** Names in one moment; more people than this are counted. */
const MOST_NAMED = 4;

const GAIT_VERBS: Partial<Record<GaitId, string>> = { walk: 'walks', jog: 'jogs', run: 'runs', crouch: 'creeps in a crouch' };
const POSES: Partial<Record<GaitId, string>> = { sit: 'sits down', lie: 'lies down', fall: 'falls', crouch: 'crouches', gesture: 'talks with their hands' };

const list = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
const hasBody = (entity: Entity): boolean => ['people', 'animals'].includes(assetSpec(entity.assetId).category);
const weightOf = (entities: readonly Entity[]): number => (entities.some((entity) => entity.label) ? LAYOUT_MOMENT_WEIGHT.move : LAYOUT_MOMENT_WEIGHT.extra);

/** Its own size over the ground at which a creature with wings has left it. */
const ALOFT = 0.8;

function verbOf(entity: Entity, { gait, position }: Pick<EntityState, 'gait' | 'position'>): string {
  const { category, motion } = assetSpec(entity.assetId);
  if (category === 'animals' && motion === 'flying' && position.y > ALOFT * entity.transform.scale) return 'flies';
  if (category === 'people' || category === 'animals') return GAIT_VERBS[gait] ?? 'moves';
  if (motion === 'flying') return 'flies';
  return category === 'vehicles' ? 'drives' : 'moves';
}

/** What carries it at a moment: what it was put on, until its own marks begin. */
function carrierOf(view: LayoutShotView, entityId: string, time: number): string | null {
  const on = view.scene.entities.find((entity) => entity.id === entityId)?.attachedTo;
  const first = marksOf(view.scene, entityId)[0];
  return on === undefined || (first !== undefined && time >= first.time) ? null : on;
}

/** The subjects it carries at a moment, and those they carry. */
function carriedBy(view: LayoutShotView, entityId: string, time: number): Entity[] {
  return view.subjects.filter((one) => {
    let on = carrierOf(view, one.id, time);
    for (let up = 0; on !== null && on !== entityId && up < 4; up++) on = carrierOf(view, on, time);
    return on === entityId;
  });
}

/* -------------------------------------------- moves -------------------------------------------- */

interface Leg {
  from: number;
  to: number;
  metres: number;
}

/** The stretches of the shot in which it goes somewhere, but for those somebody else tells: a fight's, and those of what carries it. */
function legsOf(view: LayoutShotView, id: string, footwork: readonly LayoutFootwork[]): Leg[] {
  const told = footwork.filter(({ who }) => who === id);
  const times = timesOf(view);
  const legs: Leg[] = [];
  for (let step = 1; step < times.length; step++) {
    const [start, end] = [times[step - 1]!, times[step]!];
    const [before, now] = [view.stateOf(id, start), view.stateOf(id, end)];
    if (!before || !now) return [];
    if (carrierOf(view, id, end) !== null || told.some(({ from, to }) => end > from && start < to)) continue;
    const metres = Math.hypot(now.position.x - before.position.x, now.position.y - before.position.y, now.position.z - before.position.z);
    if (metres / (end - start) < MOVING) continue;
    const last = legs[legs.length - 1];
    if (last && start - last.to < PAUSE_S) {
      last.to = end;
      last.metres += metres;
    } else legs.push({ from: start, to: end, metres });
  }
  // An eased start or stop is slower than a move for a moment: at the ends of the shot that is still the move.
  const [first, last] = [legs[0], legs[legs.length - 1]];
  if (first && first.from <= view.from + STEP_S * 2) first.from = view.from;
  if (last && last.to >= view.shot.duration - STEP_S * 2) last.to = view.shot.duration;
  // Somebody in mid-stride all through a cut of a film goes somewhere, however short the cut is.
  return legs.filter((leg) => leg.metres >= SAME_PLACE_M || (leg.from <= view.from && leg.to >= view.shot.duration));
}

interface Seen {
  from: number;
  to: number;
  /** Whether it comes into the picture on the way, and whether it goes out of it. */
  enters: boolean;
  leaves: boolean;
}

/** The part of a stretch in which it is in the picture, looked at all along: a car can cross it between two ends that are both outside. */
function seenIn(view: LayoutShotView, id: string, { from, to }: Pick<Leg, 'from' | 'to'>): Seen | null {
  const times = timesOf(view).filter((time) => time >= from - SAME_TIME && time <= to + SAME_TIME);
  // Looked for from both ends: of one that is in the picture throughout, two looks are enough.
  const shown = (time: number): boolean => view.seen(id, time)?.inFrame ?? false;
  const first = times.findIndex(shown);
  if (first < 0) return null;
  let last = times.length - 1;
  while (!shown(times[last]!)) last--;
  const [enters, leaves] = [first > 0, last < times.length - 1];
  return { from: enters ? times[first - 1]! : from, to: leaves ? times[last + 1]! : to, enters, leaves };
}

/** The subject it comes to stand beside, which it was not beside before, of those the picture ever has. */
function arrivesAt(view: LayoutShotView, entity: Entity, { from, to }: Seen): string | null {
  const gap = (other: Entity, time: number) => {
    const [a, b] = [view.stateOf(entity.id, time), view.stateOf(other.id, time)];
    if (!a || !b) return Infinity;
    const sizes = reachToward(entity, a.position, a.heading, b.position) + reachToward(other, b.position, b.heading, a.position);
    return Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z) - sizes;
  };
  const near = view.subjects
    .filter((other) => other.id !== entity.id && other.attachedTo !== entity.id && entity.attachedTo !== other.id && view.isThere(other.id, to))
    .map((other) => ({ other, end: gap(other, to), start: gap(other, from) }))
    .filter(({ end, start }) => end < BESIDE_M && start > end + 0.5)
    .sort((a, b) => a.end - b.end)
    .find(({ other }) => timesOf(view).some((time) => view.seen(other.id, time)?.inFrame));
  return near ? view.nameOf(near.other.id) : null;
}

/**
 * How far something goes in the picture, to the right (or left, below 0) and away from us (or toward
 * us), and over the ground, which says who turned round: it did, or the camera.
 */
interface Way {
  side: number;
  away: number;
  x: number;
  z: number;
}

const sum = (ways: readonly Way[]): Way =>
  ways.reduce((all, way) => ({ side: all.side + way.side, away: all.away + way.away, x: all.x + way.x, z: all.z + way.z }), { side: 0, away: 0, x: 0, z: 0 });

const metresOf = ({ x, z }: Way): number => Math.hypot(x, z);

/** How far two ways agree over the ground: 1 is the same way, -1 straight back. */
const agree = (one: Way, other: Way): number => (one.x * other.x + one.z * other.z) / (metresOf(one) * metresOf(other) || 1);

function wayWords({ side, away }: Way): string {
  const depth = away > 0 ? 'away from us' : 'toward us';
  const across = side > 0 ? 'to the right' : 'to the left';
  if (Math.abs(away) > Math.abs(side) * 2) return depth;
  if (Math.abs(side) > Math.abs(away) * 2) return across;
  return `${across} and ${depth}`;
}

/** Two ways over the ground that agree this much are one way and, this much below 0, there and back. */
const SAME_WAY = 0.8;

/**
 * A move cut wherever it turns round in the picture, across it or in depth: its stretches, each one
 * way, and how far it reaches. Going back by less than a quarter of that is a stride within one.
 */
function turnsOver(ways: readonly Way[], axis: 'side' | 'away'): { parts: Way[]; reach: number } {
  const places = [0];
  for (const way of ways) places.push(places[places.length - 1]! + way[axis]);
  const reach = Math.max(...places) - Math.min(...places);
  const turn = Math.max(SAME_PLACE_M, reach / 4);
  const cuts = [0];
  let [heading, low, high] = [0, 0, 0];
  places.forEach((place, at) => {
    if (place < places[low]!) low = at;
    if (place > places[high]!) high = at;
    if (heading >= 0 && places[high]! - place >= turn) {
      if (heading > 0) cuts.push(high);
      [heading, low] = [-1, at];
    } else if (heading <= 0 && place - places[low]! >= turn) {
      if (heading < 0) cuts.push(low);
      [heading, high] = [1, at];
    }
  });
  return { parts: cuts.map((cut, index) => sum(ways.slice(cut, cuts[index + 1]))), reach };
}

/** How a move that turns round is told: its ways one after the other, or "back and forth". Null for one that goes one way, or weaves as it goes. */
function turnWords(parts: readonly Way[], inDepth: boolean): string | null {
  const turns = parts.slice(1).map((part, index) => agree(parts[index]!, part));
  const staysAbout = metresOf(sum(parts)) <= Math.max(...parts.map(metresOf)) + SAME_PLACE_M;
  // Round a table is three ways too, but there the third is not the first again.
  const paces = parts.length > 3 || (parts.length === 3 && turns.every((turn) => turn < -SAME_WAY) && agree(parts[0]!, parts[2]!) > SAME_WAY);
  if (staysAbout && paces) return `back and forth${inDepth ? ', toward us and away' : ''}`;
  // Walking on while the camera goes round and round is not turning.
  if (parts.length > 3 || (parts.length === 3 && turns.every((turn) => turn > SAME_WAY))) return null;
  const words = parts.map(wayWords);
  const told = words.flatMap((way, index) => {
    if (index === 0) return way;
    // "Back away from us" would be walking backwards.
    const back = turns[index - 1]! < -SAME_WAY && !way.startsWith('away') ? 'back ' : '';
    return way === words[index - 1] ? [] : `then ${back}${way}`;
  });
  return told.length < 2 ? null : `${told.join(', ')}${parts.length === 2 && turns[0]! > SAME_WAY ? ' as the camera comes round' : ''}`;
}

/** Which way it goes, as the camera sees it from moment to moment: one that turns back goes the other way, and so does one that the camera comes round. */
function directionOf(view: LayoutShotView, id: string, { from, to }: Seen): string {
  const times = [from, ...timesOf(view).filter((time) => time > from + SAME_TIME && time < to - SAME_TIME), to];
  const [begins, ends] = [view.stateOf(id, from)!.position, view.stateOf(id, to)!.position];
  const [net, rise] = [Math.hypot(ends.x - begins.x, ends.z - begins.z), ends.y - begins.y];
  if (net < SAME_PLACE_M && Math.abs(rise) > SAME_PLACE_M) return rise > 0 ? 'up' : 'down';
  const ways = times.slice(1).map((time, index): Way => {
    const [a, b] = [view.stateOf(id, times[index]!)!.position, view.stateOf(id, time)!.position];
    const { forward, right } = cameraBasis(view.at(time).camera.pan, 0, 0);
    const moved = { x: b.x - a.x, z: b.z - a.z };
    return { side: moved.x * right.x + moved.z * right.z, away: moved.x * forward.x + moved.z * forward.z, ...moved };
  });
  const [across, deep] = [turnsOver(ways, 'side'), turnsOver(ways, 'away')];
  // Depth counts where it is most of the move: a walk across the picture that bends away and back has not turned.
  const turning = (deep.reach > across.reach ? turnWords(deep.parts, true) : null) ?? turnWords(across.parts, false);
  if (turning) return turning;
  // One who hardly went anywhere while they were in the picture has not come back.
  if (net < SAME_PLACE_M && Math.max(across.reach, deep.reach) >= SAME_PLACE_M) return 'and comes back to the same place';
  const whole = sum(ways);
  return Math.hypot(whole.side, whole.away) < net / 2 ? 'on while the camera goes round' : wayWords(whole);
}

/** Where it is and how large when its move ends, and whether an edge cuts it. "Head to toe" already says a person is whole. */
function endWords(view: LayoutShotView, entity: Entity, time: number): string {
  const seen = view.seen(entity.id, time)!;
  const size = sizeWords(view, entity, time);
  const whole = seen.whole && !size.includes('head to toe') && !size.includes('lying down') ? ['whole in frame'] : [];
  return [placeWords(seen.across, true), ...size, ...whole].join(', ');
}

/** In whole, and with no more than what happens. */
function moveWords(view: LayoutShotView, entity: Entity, seen: Seen, verb: string, carries: readonly Entity[], withNumbers: boolean): [string, string] {
  const goal = arrivesAt(view, entity, seen);
  const load = carries.length > 0 ? `, carrying ${list(carries.map(({ id }) => view.nameOf(id)))}` : '';
  const goes = `${view.nameOf(entity.id)} ${verb} ${seen.enters ? 'into the frame, ' : ''}${directionOf(view, entity.id, seen)}${load}${goal ? `, up to ${goal}` : ''}`;
  if (seen.leaves) {
    const out = `${goes}, and ${seen.enters ? 'out of it again' : 'leaves the frame'}`;
    return [out, out];
  }
  const stops = seen.to < view.shot.duration - STEP_S;
  const short = stops ? `${goes}, and stops` : goes;
  return [withNumbers ? `${goes}, ${stops ? 'and stops' : 'still moving at the end,'} ${endWords(view, entity, seen.to)}` : short, short];
}

/** Whether the camera is in it, or stands on it and rides with it: then it goes nowhere in the picture. */
function carriesCamera(view: LayoutShotView, entity: Entity, time: number): boolean {
  const state = view.stateOf(entity.id, time);
  const { rig, mountEntityId } = view.shot.camera;
  const { position } = view.at(time).camera;
  return state !== undefined && !hasBody(entity) && (isInside(entity, state, position) || (rig === 'carMount' && mountEntityId === entity.id && isOn(entity, state, position, 1.7)));
}

/** One move, of what goes or, where that is out of the picture all along, of whoever it carries. Null: none of it is seen. */
function moveMoment(view: LayoutShotView, entity: Entity, leg: Leg, withNumbers: boolean): LayoutMoment | null {
  const midway = (leg.from + leg.to) / 2;
  const carries = carriedBy(view, entity.id, midway);
  for (const one of [entity, ...carries]) {
    const seen = seenIn(view, one.id, leg);
    if (!seen) continue;
    const state = view.stateOf(one.id, midway)!;
    const verb = one !== entity ? 'rides' : isLying(state) ? 'slides along the ground' : verbOf(entity, state);
    // All the way: a train that goes over a camera in its way has it inside for a moment.
    if (one === entity && [leg.from, midway, leg.to].every((time) => carriesCamera(view, entity, time))) {
      const stops = leg.to < view.shot.duration - STEP_S;
      return { atS: leg.from, lengthS: leg.to - leg.from, who: one.id, words: `${view.nameOf(entity.id)} ${verb} on, the camera on board${stops ? ', and stops' : ''}`, weight: weightOf([entity, ...carries]) };
    }
    const [words, short] = moveWords(view, one, seen, verb, one === entity ? carries : [], withNumbers);
    return { atS: seen.from, lengthS: seen.to - seen.from, who: one.id, words, ...(short !== words ? { short } : {}), weight: weightOf([entity, ...carries]) };
  }
  return null;
}

/* -------------------------------------------- bodies ------------------------------------------- */

/**
 * What someone does at each look, as it plays, but for the tenth of a second that the engine takes from
 * a hold that reaches the next mark, to arrive there: nobody gets up for that.
 */
function gaitsOf(view: LayoutShotView, id: string): Array<GaitId | undefined> {
  const marks = marksOf(view.scene, id);
  return timesOf(view).map((time) => {
    const next = marks.findIndex((mark) => mark.time >= time - SAME_TIME);
    const [before, to] = [marks[next - 1], marks[next]];
    if (!before || !to || to.time - before.time - before.hold > STEP_S + SAME_TIME) return view.stateOf(id, time)?.gait;
    return time < to.time - SAME_TIME ? before.gait : to.gait;
  });
}

/** Someone who comes to sit, lie, crouch or fall, at the mark where they do. */
function poseMoments(view: LayoutShotView, entity: Entity, gaits: ReadonlyArray<GaitId | undefined>): LayoutMoment[] {
  const marks = marksOf(view.scene, entity.id);
  const times = timesOf(view);
  return marks.flatMap((mark, index): LayoutMoment[] => {
    const words = POSES[mark.gait];
    const before = marks[index - 1];
    if (!words || mark.time > view.shot.duration || (!before && mark.gait !== 'gesture')) return [];
    // Whoever sat down before a cut begins is told as sitting in its first frame.
    if (mark.time < view.from && mark.gait !== 'gesture') return [];
    const [earlier, later] = [times.findLastIndex((time) => time < mark.time - SAME_TIME), times.findIndex((time) => time > mark.time + SAME_TIME)];
    // One they are in already is not told again, and one that the next mark ends at once is never seen. Only a crouch is seen on the way to its mark.
    if (mark.gait === 'crouch' ? before?.gait === 'crouch' : (before && gaits[earlier] === mark.gait) || (later >= 0 && gaits[later] !== mark.gait)) return [];
    // Creeping somewhere is told as the move it is.
    if (before && mark.gait === 'crouch' && Math.hypot(mark.position.x - before.position.x, mark.position.z - before.position.z) >= SAME_PLACE_M) return [];
    return [{ atS: mark.time, lengthS: Math.min(mark.hold, view.shot.duration - mark.time), who: entity.id, words: `${view.nameOf(entity.id)} ${words}`, weight: LAYOUT_MOMENT_WEIGHT.move }];
  });
}

/** Someone who lay or sat and is on their feet, when they are: no mark says so of one who gets up between two blows. */
function riseMoments(view: LayoutShotView, entity: Entity, gaits: ReadonlyArray<GaitId | undefined>): LayoutMoment[] {
  const times = timesOf(view);
  const stateAt = (step: number) => view.stateOf(entity.id, times[step]!);
  const tilt = (step: number) => Math.abs(stateAt(step)?.joints?.bodyPitch ?? 0);
  const isDown = (step: number) => isLying(stateAt(step)) || gaits[step] === 'lie' || gaits[step] === 'fall';
  const moments: LayoutMoment[] = [];
  let stood = false;
  for (let step = 1; step < times.length; step++) {
    const [was, is] = [isDown(step - 1), isDown(step)];
    stood ||= !was;
    const stands = !is && gaits[step - 1] === 'sit' && gaits[step] !== 'sit';
    if (!stands && (!was || is)) continue;
    let [from, to] = [step - 1, step];
    // From lying still until they are upright: past halfway up is not yet on their feet.
    while (from > 0 && tilt(from - 1) > tilt(from) + 0.01) from--;
    while (to < times.length - 1 && tilt(to) > 0.05 && tilt(to + 1) < tilt(to)) to++;
    const words = stands ? 'stands up' : stood ? 'gets back up' : 'gets up';
    // Only a fight tips a body: anyone else is up from one moment to the next.
    if (tilt(from) <= 0.05) from = to;
    moments.push({ atS: times[from]!, lengthS: times[to]! - times[from]!, who: entity.id, words: `${view.nameOf(entity.id)} ${words}`, weight: LAYOUT_MOMENT_WEIGHT.move });
  }
  return moments;
}

/** The stretches in which someone's limbs move and they go nowhere: a dance, a wave. A motion is stored as joints with no name, so which one is asked for (`missing`). */
function bodyMoves(view: LayoutShotView, entity: Entity, legs: readonly Leg[]): Array<{ from: number; to: number }> {
  const times = timesOf(view);
  // What lies over the marks (a face, and the head with it) has a name, and a provider that tells it:
  // the body is looked at without it. Taken off afterwards it would leave a trace, where the neck
  // stops a head that both of them turn.
  const stretches: Array<{ from: number; to: number }> = [];
  for (let step = 1; step < times.length; step++) {
    const [start, end] = [times[step - 1]!, times[step]!];
    const [before, now] = [view.stateOf(entity.id, start), view.stateOf(entity.id, end)];
    if (!view.isThere(entity.id, start) || !view.isThere(entity.id, end)) continue;
    if (!before || !now || isLying(before) || isLying(now) || legs.some(({ from, to }) => end > from && start < to)) continue;
    const [was, is] = [view.bodyOf(entity.id, start), view.bodyOf(entity.id, end)];
    const turned = [...new Set([...Object.keys(was), ...Object.keys(is)])].reduce((all, joint) => all + Math.abs((is[joint] ?? 0) - (was[joint] ?? 0)), 0);
    if (turned / (end - start) < BODY_MOVES) continue;
    const last = stretches[stretches.length - 1];
    if (last && start - last.to < BEAT_S) last.to = end;
    else stretches.push({ from: start, to: end });
  }
  return stretches.filter(({ from, to }) => to - from >= PAUSE_S);
}

/** Those whose bodies move at the same time, as one moment: a dance is not told once for each dancer. */
function bodyMoments(view: LayoutShotView, moving: ReadonlyArray<{ entity: Entity; from: number; to: number }>): LayoutMoment[] {
  const together = new Map<string, { entities: Entity[]; from: number; to: number }>();
  for (const { entity, from, to } of moving) {
    const key = `${from.toFixed(1)} ${to.toFixed(1)}`;
    const known = together.get(key);
    if (known) known.entities.push(entity);
    else together.set(key, { entities: [entity], from, to });
  }
  return [...together.values()].map(({ entities, from, to }) => ({
    atS: from,
    lengthS: to - from,
    who: entities.length === 1 ? entities[0]!.id : null,
    words: `${entities.length > MOST_NAMED ? `${entities.length} of them` : list(entities.map(({ id }) => view.nameOf(id)))} ${entities.length === 1 ? 'moves' : 'move'} on the spot`,
    weight: weightOf(entities),
  }));
}

export const movementMoments: LayoutMomentProvider = {
  id: 'movement',
  momentsOf({ view, withNumbers, footwork }) {
    let unseen = false;
    const moving: Array<{ entity: Entity; from: number; to: number }> = [];
    const moments = view.subjects.flatMap((entity): LayoutMoment[] => {
      const legs = legsOf(view, entity.id, footwork);
      const moves = legs.flatMap((leg) => moveMoment(view, entity, leg, withNumbers) ?? []);
      unseen ||= moves.length < legs.length;
      if (!hasBody(entity)) return moves;
      // A fighter's body is the fight's to tell.
      for (const stretch of footwork.some(({ who }) => who === entity.id) ? [] : bodyMoves(view, entity, legs)) {
        if (seenIn(view, entity.id, stretch)) moving.push({ entity, ...stretch });
        else unseen = true;
      }
      const gaits = gaitsOf(view, entity.id);
      const poses = [...poseMoments(view, entity, gaits), ...riseMoments(view, entity, gaits)];
      const shown = poses.filter(({ atS, lengthS }) => [atS, atS + lengthS].some((time) => view.seen(entity.id, time)?.inFrame));
      unseen ||= shown.length < poses.length;
      return [...moves, ...shown];
    });
    return { moments: [...moments, ...bodyMoments(view, moving)], ...(unseen ? { unseen } : {}) };
  },
};
