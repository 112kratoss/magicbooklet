// What a fight does, measured from the finished document: the engine's own evaluator says where
// everyone is at a moment, and the mannequin's skeleton (held to the drawing code by
// layout-mannequin.test.ts) says where their limbs are.
import { fightMove, type FightMoveId, type FightRegion } from '@/lib/layout-fight-moves';
import { pointStruck, strikingEnd, type FightHit } from '@/lib/layout-fight';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { bodyPoints, lengthOf, mannequinRig, sub, toScene, type BodyPoints, type Side } from '@/lib/layout-mannequin';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import type { EntityState, V3 } from '@/vendor/blockout/engine/types';

export interface Seen {
  state: EntityState;
  points: BodyPoints;
}
export type Hit = FightHit & { t: number; by: string };

export function measureFight(doc: LayoutDoc, shotId = 'sh1') {
  const scene = doc.scenes.find((one) => one.shots.some((shot) => shot.id === shotId))!;
  const shot = scene.shots.find((one) => one.id === shotId)!;
  const evaluator = new ShotEvaluator(scene, shot);
  const at = (t: number): Map<string, Seen> =>
    new Map(
      evaluator.evaluate(t).entities.map((state) => {
        const entity = scene.entities.find((one) => one.id === state.entityId)!;
        const own = bodyPoints(mannequinRig(entity.assetId), state.joints ?? {});
        const stand = { ...state.position, heading: state.heading, scale: entity.transform.scale };
        const place = (p: V3): V3 => toScene(stand, p);
        const pair = (two: Record<Side, V3>) => ({ L: place(two.L), R: place(two.R) });
        const points = Object.fromEntries(
          Object.entries(own).map(([name, value]) => [name, 'x' in value ? place(value) : pair(value)]),
        ) as unknown as BodyPoints;
        return [entity.id, { state, points }];
      }),
    );
  const hits: Hit[] = scene.blocking[0]!.tracks
    .flatMap((track) => track.marks.flatMap((mark) => (mark.hit ? [{ ...mark.hit, t: mark.time, by: track.entityId }] : [])))
    .sort((a, b) => a.t - b.t);
  const asset = (id: string) => scene.entities.find((one) => one.id === id)!;
  /** How far the striking limb's end is from the place it was aimed at, at the moment of the blow. */
  const missedBy = (hit: Hit): number => {
    const seen = at(hit.t);
    const by = seen.get(hit.by)!;
    const on = seen.get(hit.on)!;
    const way = sub(by.state.position, on.state.position);
    const far = Math.hypot(way.x, way.z);
    const target = asset(hit.on);
    const place = pointStruck(mannequinRig(target.assetId), target.transform.scale, on.points, hit.at, fightMove(hit.move), { x: way.x / far, z: way.z / far });
    return lengthOf(sub(strikingEnd(by.points, fightMove(hit.move)), place));
  };
  /** How far a fighter is turned from another, degrees. */
  const turnedFrom = (seen: Map<string, Seen>, id: string, other: string): number => {
    const a = seen.get(id)!.state;
    const b = seen.get(other)!.state;
    const straight = Math.atan2(-(b.position.x - a.position.x), -(b.position.z - a.position.z));
    const off = a.heading - straight;
    return Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) * (180 / Math.PI);
  };
  return { scene, shot, evaluator, at, hits, missedBy, turnedFrom };
}

/** Moments every so many seconds of a shot, both ends included. */
export const moments = (durationS: number, every: number): number[] =>
  Array.from({ length: Math.floor(durationS / every + 1e-9) + 1 }, (_, index) => index * every);

export const LIMB_ENDS = (points: BodyPoints): V3[] => [points.head, points.hand.L, points.hand.R, points.foot.L, points.foot.R];

export type { FightMoveId, FightRegion };
