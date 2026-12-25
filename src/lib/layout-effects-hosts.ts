/**
 * Where everybody of a scene is at any time of it, for effects that ask about the past: the streak
 * behind a runner, the place a shot left from. The engine's evaluator is asked once a moment and
 * remembered, since a streak asks for the same moments frame after frame.
 */

import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import type { EntityState } from '@/vendor/blockout/engine/types';

import type { LayoutScene, LayoutShot } from './layout-doc-limits';
import type { EffectHost, EffectHosts } from './layout-effects';
import { entitiesInShot } from './layout-presence';

/** Times nearer than this are one moment. */
const GRID_S = 1 / 120;
/** Moments remembered: a streak holds about thirty, and what is played is not asked for again. */
const REMEMBERED = 256;

/** Answers for the time asked, or for `now()` where none is. It holds for as long as the scene and the shot are these objects, and takes the evaluator of whoever has one of them. */
export function sceneHosts(scene: LayoutScene, shot: LayoutShot, now: () => number = () => 0, evaluator: ShotEvaluator = new ShotEvaluator(scene, shot)): EffectHosts {
  const entities = new Map(entitiesInShot(scene, shot).map((entity) => [entity.id, entity]));
  const moments = new Map<number, Map<string, EntityState>>();
  return (entityId, at): EffectHost | null => {
    const entity = entities.get(entityId);
    if (!entity) return null;
    const step = Math.round(Math.max(0, at ?? now()) / GRID_S);
    let states = moments.get(step);
    if (!states) {
      states = new Map(evaluator.evaluate(step * GRID_S).entities.map((state) => [state.entityId, state]));
      moments.set(step, states);
      if (moments.size > REMEMBERED) moments.delete(moments.keys().next().value!);
    }
    const state = states.get(entityId);
    return { entity, position: state?.position ?? entity.transform.position, heading: state?.heading ?? entity.transform.rotationY, posed: () => state ?? null };
  };
}
