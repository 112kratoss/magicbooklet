/** The seconds at which a shot's fight has its blows, for what is set to go with them: a camera that is shaken. */

import type { LayoutScene, LayoutShot } from './layout-doc-limits';

/** This near a blow is on it: a frame at the slowest rate, and a little. */
const ON_BLOW_S = 0.05;

/** The moments of contact of every blow in the action a shot films. */
export const layoutBlowTimes = (scene: Pick<LayoutScene, 'blocking'>, shot: Pick<LayoutShot, 'blockingTakeId'>): number[] =>
  (scene.blocking.find((take) => take.id === shot.blockingTakeId)?.tracks ?? []).flatMap((track) => track.marks.flatMap((mark) => (mark.hit ? [mark.time] : [])));

export const isOnBlow = (blows: readonly number[], time: number): boolean => blows.some((blow) => Math.abs(blow - time) <= ON_BLOW_S);
