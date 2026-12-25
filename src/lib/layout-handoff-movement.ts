/** The moments of marks: who goes where, and who sits, lies down, falls or crouches. */

import { assetSpec } from '@/vendor/blockout/engine/assets';
import type { Entity, GaitId } from '@/vendor/blockout/engine/types';

import { LAYOUT_MOMENT_WEIGHT, type LayoutFootwork, type LayoutMoment, type LayoutMomentProvider } from './layout-handoff-moments';
import { isLying, placeWords, sizeWords, type LayoutShotView } from './layout-handoff-view';
import { cameraBasis } from './layout-shot-report';

const STEP_S = 0.1;
/** Slower than this is standing, metres a second. */
const MOVING = 0.15;
/** A stop shorter than this is a stride within one move. */
const PAUSE_S = 0.4;
/** A shift of weight, not a move. */
const SHORTEST_M = 0.4;
/** Two things nearer than this, past their own sizes, are beside each other. */
const BESIDE_M = 1.3;

const GAIT_VERBS: Partial<Record<GaitId, string>> = { walk: 'walks', jog: 'jogs', run: 'runs', crouch: 'creeps in a crouch' };
const POSES: Partial<Record<GaitId, string>> = { sit: 'sits down', lie: 'lies down', fall: 'falls', crouch: 'crouches', gesture: 'talks with their hands' };

function verbOf(entity: Entity, gait: GaitId): string {
  const { category, motion } = assetSpec(entity.assetId);
  if (category === 'people' || category === 'animals') return GAIT_VERBS[gait] ?? 'moves';
  if (motion === 'flying') return 'flies';
  return category === 'vehicles' ? 'drives' : 'moves';
}

interface Leg {
  from: number;
  to: number;
  metres: number;
}

/** The stretches of the shot in which it goes somewhere, but for those somebody else tells. */
function legsOf(view: LayoutShotView, id: string, footwork: readonly LayoutFootwork[]): Leg[] {
  const told = footwork.filter(({ who }) => who === id);
  const steps = Math.max(1, Math.round(view.shot.duration / STEP_S));
  const timeOf = (step: number) => (view.shot.duration * step) / steps;
  const legs: Leg[] = [];
  for (let step = 1; step <= steps; step++) {
    const [before, now] = [view.stateOf(id, timeOf(step - 1)), view.stateOf(id, timeOf(step))];
    if (!before || !now) return [];
    const metres = Math.hypot(now.position.x - before.position.x, now.position.y - before.position.y, now.position.z - before.position.z);
    if (metres / (timeOf(step) - timeOf(step - 1)) < MOVING || told.some(({ from, to }) => timeOf(step) > from && timeOf(step - 1) < to)) continue;
    const last = legs[legs.length - 1];
    if (last && timeOf(step - 1) - last.to < PAUSE_S) {
      last.to = timeOf(step);
      last.metres += metres;
    } else legs.push({ from: timeOf(step - 1), to: timeOf(step), metres });
  }
  // An eased start or stop is slower than a move for a moment: at the ends of the shot that is still the move.
  const [first, last] = [legs[0], legs[legs.length - 1]];
  if (first && first.from <= STEP_S * 2) first.from = 0;
  if (last && last.to >= view.shot.duration - STEP_S * 2) last.to = view.shot.duration;
  return legs.filter((leg) => leg.metres >= SHORTEST_M);
}

/** The subject it comes to stand beside, which it was not beside before. */
function arrivesAt(view: LayoutShotView, entity: Entity, leg: Leg): string | null {
  const gap = (other: Entity, time: number) => {
    const [a, b] = [view.stateOf(entity.id, time), view.stateOf(other.id, time)];
    if (!a || !b) return Infinity;
    const sizes = [entity, other].reduce((sum, one) => sum + assetSpec(one.assetId).footprint * one.transform.scale, 0);
    return Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z) - sizes;
  };
  const near = view.subjects
    .filter((other) => other.id !== entity.id && other.attachedTo !== entity.id)
    .map((other) => ({ other, end: gap(other, leg.to), start: gap(other, leg.from) }))
    .filter(({ end, start }) => end < BESIDE_M && start > end + 0.5)
    .sort((a, b) => a.end - b.end)[0];
  return near ? view.nameOf(near.other.id) : null;
}

function directionOf(view: LayoutShotView, id: string, leg: Leg): string {
  const [from, to] = [view.stateOf(id, leg.from)!.position, view.stateOf(id, leg.to)!.position];
  const { camera } = view.at(leg.from);
  const { forward, right } = cameraBasis(camera.pan, 0, 0);
  const moved = { x: to.x - from.x, z: to.z - from.z };
  const away = moved.x * forward.x + moved.z * forward.z;
  const side = moved.x * right.x + moved.z * right.z;
  if (Math.hypot(away, side) < SHORTEST_M) return to.y - from.y > SHORTEST_M ? 'up' : from.y - to.y > SHORTEST_M ? 'down' : 'and comes back to the same place';
  const depth = away > 0 ? 'away from us' : 'toward us';
  const across = side > 0 ? 'to the right' : 'to the left';
  if (Math.abs(away) > Math.abs(side) * 2) return depth;
  if (Math.abs(side) > Math.abs(away) * 2) return across;
  return `${across} and ${depth}`;
}

/** Where it is and how large when its move ends, and whether an edge cuts it. "Head to toe" already says a person is whole. */
function endWords(view: LayoutShotView, entity: Entity, time: number): string {
  const seen = view.seen(entity.id, time)!;
  const size = sizeWords(view, entity, time);
  const whole = seen.whole && !size.includes('head to toe') && !size.includes('lying down') ? ['whole in frame'] : [];
  return [placeWords(seen.across, true), ...size, ...whole].join(', ');
}

function moveWords(view: LayoutShotView, entity: Entity, leg: Leg, withNumbers: boolean): string {
  const name = view.nameOf(entity.id);
  const midway = view.stateOf(entity.id, (leg.from + leg.to) / 2)!;
  const verb = isLying(midway) ? 'slides along the ground' : verbOf(entity, midway.gait);
  const goal = arrivesAt(view, entity, leg);
  const [before, after] = [view.seen(entity.id, leg.from)!, view.seen(entity.id, leg.to)!];
  const where = `${before.inFrame || !after.inFrame ? '' : 'into the frame, '}${directionOf(view, entity.id, leg)}`;
  const goes = `${name} ${verb} ${where}${goal ? `, up to ${goal}` : ''}`;
  if (!after.inFrame) return before.inFrame ? `${goes}, and leaves the frame` : `${goes}, out of the frame`;
  const stops = leg.to < view.shot.duration - STEP_S;
  if (!withNumbers) return stops ? `${goes}, and stops` : goes;
  return `${goes}, ${stops ? 'and stops' : 'still moving at the end,'} ${endWords(view, entity, leg.to)}`;
}

/** Someone who comes to sit, lie, crouch or fall, at the mark where they do. */
function poseMoments(view: LayoutShotView, entity: Entity): LayoutMoment[] {
  const { category } = assetSpec(entity.assetId);
  if (category !== 'people' && category !== 'animals') return [];
  const marks = view.scene.blocking[0]?.tracks.find((track) => track.entityId === entity.id)?.marks ?? [];
  return marks.flatMap((mark, index): LayoutMoment[] => {
    const words = POSES[mark.gait];
    const before = marks[index - 1];
    if (!words || !before || before.gait === mark.gait || mark.time > view.shot.duration) return [];
    // Creeping somewhere is told as the move it is.
    if (mark.gait === 'crouch' && Math.hypot(mark.position.x - before.position.x, mark.position.z - before.position.z) >= SHORTEST_M) return [];
    return [{ atS: mark.time, lengthS: mark.hold, who: entity.id, words: `${view.nameOf(entity.id)} ${words}`, weight: LAYOUT_MOMENT_WEIGHT.move }];
  });
}

export const movementMoments: LayoutMomentProvider = {
  id: 'movement',
  momentsOf({ view, withNumbers, footwork }) {
    const moments = view.subjects.flatMap((entity): LayoutMoment[] => {
      // Someone carried goes where their ride goes, which is told as the ride's own move.
      const marked = view.scene.blocking[0]?.tracks.some((track) => track.entityId === entity.id && track.marks.length > 0);
      if (entity.attachedTo !== undefined && !marked) return [];
      const moves = legsOf(view, entity.id, footwork).flatMap((leg): LayoutMoment[] => {
        const shown = [leg.from, (leg.from + leg.to) / 2, leg.to].some((time) => view.seen(entity.id, time)?.inFrame);
        if (!shown) return [];
        return [
          {
            atS: leg.from,
            lengthS: leg.to - leg.from,
            who: entity.id,
            words: moveWords(view, entity, leg, withNumbers),
            weight: entity.label ? LAYOUT_MOMENT_WEIGHT.move : LAYOUT_MOMENT_WEIGHT.detail,
          },
        ];
      });
      return [...moves, ...poseMoments(view, entity)];
    });
    return { moments };
  },
};
