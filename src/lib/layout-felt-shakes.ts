/**
 * What shakes a shot's camera hard enough to be seen: its own shakes and whatever is heavy in the
 * scene (`layoutShakesAt`), as the report and the prompt tell them. Pure, and asked of whoever has
 * played the shot already.
 */

import { layoutShakesAt, shakeReaching, type ShakeSource } from '@/vendor/blockout/engine/evaluate';
import type { CameraState, EntityState } from '@/vendor/blockout/engine/types';

import type { LayoutScene, LayoutShot } from './layout-doc-limits';

/** Less of a shake than this, of 1 at its fullest, is not seen: a third of a degree. */
const SEEN = 0.1;

export interface FeltShake extends Pick<ShakeSource, 'time' | 'duration' | 'strength' | 'feel' | 'by'> {
  /** When it is over, or the shot is. */
  ends: number;
}

/** Those that are seen from `from` to the end of the shot, in time order. One that began before it is one of them while enough of it is left. */
export function feltShakes(scene: LayoutScene, shot: LayoutShot, at: (time: number) => { camera: CameraState; entities: readonly EntityState[] }, from = 0): FeltShake[] {
  return layoutShakesAt(scene, shot)
    .filter(({ time, duration }) => time < shot.duration && time + duration > from)
    .filter((source) => {
      // A hit is at its fullest as it begins, a rumble halfway.
      const fullest = Math.min(shot.duration, Math.max(from, source.feel === 'hit' ? source.time : source.time + source.duration / 2));
      const u = (fullest - source.time) / source.duration;
      const { camera, entities } = at(fullest);
      return shakeReaching(source, camera.position, entities) * (source.feel === 'hit' ? (1 - u) ** 2 : Math.sin(Math.PI * u)) >= SEEN;
    })
    .map(({ time, duration, strength, feel, by }) => ({ time, duration, strength, feel, ends: Math.min(shot.duration, time + duration), ...(by ? { by } : {}) }))
    .sort((a, b) => a.time - b.time);
}
