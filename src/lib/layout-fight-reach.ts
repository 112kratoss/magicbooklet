/**
 * Whether the blows of a fight end on the body they are aimed at as the scene stands now: marks are
 * moved after a fight is set, and people are given another body.
 */

import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import type { Entity, EntityState } from '@/vendor/blockout/engine/types';

import type { LayoutScene } from './layout-doc-limits';
import { blowMissesBy, type FightHit, type PosedFighter } from './layout-fight';
import { leanScene } from './layout-lean-scene';
import { asOnceDrawn, hasMannequinRig, mannequinRig } from './layout-mannequin';

/** A blow ends on the body it is aimed at when it is nearer than this to the place, metres. */
const BLOW_REACHES_M = 0.15;

/**
 * How far from where it is aimed a blow ends as the shot plays it, metres, where it no longer reaches:
 * somebody was changed after the fight was set. Null where it does, and where it was never
 * to (a dodge). `stateOf` is of the blow's own moment. Read by the report and by the handoff, so
 * that a prompt never has a blow land that the report says misses. A fight with an older person that
 * was saved before they stooped ahead was aimed for the other lean: it falls short only by both.
 */
export function blowFallsShort(hit: FightHit & { by: string }, entityOf: (id: string) => Entity | undefined, stateOf: (id: string) => EntityState | undefined): number | null {
  if (hit.outcome === 'dodged' || hit.outcome === 'ducked') return null;
  const [by, on] = [hit.by, hit.on].map((id): PosedFighter | null => {
    const [entity, state] = [entityOf(id), stateOf(id)];
    if (!entity || !state || !hasMannequinRig(entity.assetId)) return null;
    return { rig: mannequinRig(entity.assetId), stand: { ...state.position, heading: state.heading, scale: entity.transform.scale }, joints: state.joints ?? {} };
  });
  if (!by || !on) return null;
  const once = (one: PosedFighter): PosedFighter => ({ ...one, rig: asOnceDrawn(one.rig) });
  const metres = Math.min(blowMissesBy(by, on, hit), blowMissesBy(once(by), once(on), hit));
  return metres <= BLOW_REACHES_M * on.stand.scale ? null : metres;
}

/**
 * How many blows of `who`'s fight reached before they were given another body, and do not after it.
 * `stateAt` is where somebody is at a moment, which a body does not change: a batch that has worked
 * the scene out already hands it in, so that each blow is only looked up.
 */
export function blowsLostBy(before: LayoutScene, after: LayoutScene, who: string, stateAt?: (id: string, t: number) => EntityState | null | undefined): number {
  const take = after.blocking[0];
  if (!take || after.shots.length === 0) return 0;
  const longest = after.shots.reduce((most, shot) => (shot.duration > most.duration ? shot : most));
  const hits = take.tracks.flatMap((track) =>
    track.marks.flatMap((mark) => (mark.hit && mark.time <= longest.duration && (track.entityId === who || mark.hit.on === who) ? [{ ...mark.hit, by: track.entityId, t: mark.time }] : [])),
  );
  if (hits.length === 0) return 0;
  const read = stateAt ?? (() => {
    // Where somebody is does not depend on the camera, so this one is given nothing to work out.
    const filmed = { ...longest, camera: { ...longest.camera, marks: [], trackEntityId: undefined, mountEntityId: undefined } };
    const evaluator = new ShotEvaluator(leanScene(after, take, hits.flatMap(({ by, on }) => [by, on])), filmed);
    return (id: string, t: number) => evaluator.evaluate(t).entities.find((state) => state.entityId === id);
  })();
  const [once, now] = [before, after].map((scene) => new Map(scene.entities.map((entity) => [entity.id, entity]))) as [Map<string, Entity>, Map<string, Entity>];
  return hits.filter((hit) => {
    const states = new Map([hit.by, hit.on].map((id) => [id, read(id, hit.t) ?? undefined]));
    const short = (body: Map<string, Entity>) => blowFallsShort(hit, (id) => body.get(id), (id) => states.get(id)) !== null;
    return short(now) && !short(once);
  }).length;
}
