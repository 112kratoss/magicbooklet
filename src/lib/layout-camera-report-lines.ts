/**
 * The report's lines of what a shot's camera does at moments: when it is shaken, and who is in
 * focus (`LAYOUT_REPORT_LINES`). Neither is in the subjects' lines, and the focus is in no picture.
 */

import { entityHeight } from '@/vendor/blockout/engine/assets';
import type { LayoutScene, LayoutShot } from './layout-doc-limits';
import { feltShakes, type FeltShake } from './layout-felt-shakes';
import { layoutBlowTimes, isOnBlow } from './layout-fight-blows';
import type { LayoutReportLine, LayoutReportLines } from './layout-report-lines';

const seconds = (time: number): string => `${Number(time.toFixed(2))}s`;

/** The moments a line names before it only counts them; asked for by name, it gives them all. */
const SAID = 6;

function line<Moment>(name: string, moments: readonly Moment[], short: (moment: Moment) => string, whole: (moment: Moment) => string): LayoutReportLine[] {
  if (moments.length === 0) return [];
  const left = moments.length - SAID;
  return [{ name, says: `${moments.slice(0, SAID).map(short).join(', ')}${left > 0 ? ` and ${left} more` : ''}`, whole: moments.map(whole).join(', ') }];
}

/** A jolt in a shot with a fight that is on none of its blows: as one is that was set for a blow, and the fight then set again. */
function offBlow(blows: readonly number[], shake: Pick<FeltShake, 'time' | 'feel' | 'by'>): string {
  if (shake.by) return ` (${shake.by.id})`;
  if (shake.feel !== 'hit' || blows.length === 0 || isOnBlow(blows, shake.time)) return '';
  const nearest = blows.reduce((best, time) => (Math.abs(time - shake.time) < Math.abs(best - shake.time) ? time : best));
  return ` (on no blow: the nearest is at ${seconds(nearest)})`;
}

export const cameraMomentLines: LayoutReportLines = ({ scene, shot, evaluator }) => {
  // The engine knows nothing of a blow or of a focus: the document's scene and shot do.
  const blows = layoutBlowTimes(scene as LayoutScene, shot);
  // Its own, all of them, and those of the scene's effects that are seen from where it is.
  const shakes = [...(shot.camera.shakes ?? []).map((shake): Pick<FeltShake, 'time' | 'duration' | 'strength' | 'feel' | 'by'> => shake), ...feltShakes(scene as LayoutScene, shot as LayoutShot, (time) => evaluator.evaluate(time, false)).filter(({ by }) => by)];
  return [
    ...(shot.camera.shakes?.length === 0 ? [{ name: 'SHAKES', says: 'none: nothing shakes this camera, effects neither', whole: 'none: nothing shakes this camera, effects neither' }] : []),
    ...line(
      'SHAKES',
      shakes.sort((a, b) => a.time - b.time),
      (shake) => `${shake.feel} at ${seconds(shake.time)}${offBlow(blows, shake)}`,
      (shake) => `${shake.feel} at ${seconds(shake.time)} for ${seconds(shake.duration)}, strength ${Number(shake.strength.toFixed(2))}${offBlow(blows, shake)}`,
    ),
    ...line(
      'FOCUS',
      (shot as LayoutShot).camera.focus ?? [],
      (pull) => `${pull.entityId} from ${seconds(pull.time)}`,
      (pull) => {
        // How far off they are as the focus arrives, or as the shot ends where it would arrive later.
        const state = evaluator.evaluate(Math.min(pull.time + pull.duration, shot.duration), false);
        const there = state.entities.find((one) => one.entityId === pull.entityId);
        const entity = scene.entities.find((one) => one.id === pull.entityId);
        const from = state.camera.position;
        const off = there && entity ? Math.hypot(there.position.x - from.x, there.position.y + entityHeight(entity.assetId, entity.transform.scale, entity.params) / 2 - from.y, there.position.z - from.z) : null;
        return `${pull.entityId} from ${seconds(pull.time)}${pull.duration > 0 ? `, there in ${seconds(pull.duration)}` : ''}${off === null ? '' : `, ${off.toFixed(1)} m off`}`;
      },
    ),
  ];
};
