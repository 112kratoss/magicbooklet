/**
 * The moments of crowds, and what a built thing is asked for. A crowd that cheers has no marks and no
 * joints, so without this a prompt says that nobody moves. Where a crowd goes is told as anyone's
 * move is (layout-handoff-movement.ts); this tells what it does where it stands.
 */

import type { Entity } from '@/vendor/blockout/engine/types';

import { crowdOf, type CrowdDoing } from './layout-crowd';
import { LAYOUT_BUILT_ASSET_ID } from './layout-entity-size';
import { LAYOUT_MOMENT_WEIGHT, type LayoutMoment, type LayoutMomentProvider } from './layout-handoff-moments';
import { crowdDoes, whatItIs } from './layout-handoff-size';
import { acrossWords, type LayoutShotView } from './layout-handoff-view';

const STEP_S = 0.1;
/** Shorter than this, between two moves, nobody sees them do it. */
const LEAST_S = 0.4;
/** Built things without a label, told one by one. */
const MOST_NAMED = 3;

/** What is done over and over. Standing, sitting and kneeling are how they are, which the first frame says. */
const DOES: Partial<Record<CrowdDoing, string>> = { cheer: 'cheers with raised arms', clap: 'claps', dance: 'dances on the spot' };

function doingMoments(view: LayoutShotView, entity: Entity): { moments: LayoutMoment[]; unseen: boolean } {
  const crowd = crowdOf(entity)!;
  const steps = Math.max(1, Math.round(view.shot.duration / STEP_S));
  const times = Array.from({ length: steps + 1 }, (_, step) => (view.shot.duration * step) / steps);
  const stretches: { doing: CrowdDoing; from: number; to: number }[] = [];
  for (const time of times) {
    const doing = crowdDoes(entity, view.stateOf(entity.id, time));
    const last = stretches[stretches.length - 1];
    if (!doing || !DOES[doing]) continue;
    if (last?.doing === doing && time - last.to < STEP_S * 1.5) last.to = time;
    else stretches.push({ doing, from: time, to: time });
  }
  let unseen = false;
  const moments = stretches.flatMap(({ doing, from, to }): LayoutMoment[] => {
    if (to - from < LEAST_S) return [];
    const shown = times.filter((time) => time >= from && time <= to && view.seen(entity.id, time)?.inFrame);
    if (shown.length === 0) {
      unseen = true;
      return [];
    }
    const [first, last] = [shown[0]!, shown[shown.length - 1]!];
    const words = `everyone in ${view.nameOf(entity.id)} ${DOES[doing]}${crowd.arrangement === 'rows' ? ', in step' : ', each in their own time'}`;
    return [{ atS: first, lengthS: last - first, who: entity.id, words, weight: entity.label ? LAYOUT_MOMENT_WEIGHT.move : LAYOUT_MOMENT_WEIGHT.detail }];
  });
  return { moments, unseen };
}

/** A thing built of plain solids is nothing in particular until somebody says what: one with a label is asked for by name, and one with a look is told by it. */
function builtMissing(view: LayoutShotView): string[] {
  const seen = view.scene.entities.flatMap((entity) => {
    if (entity.assetId !== LAYOUT_BUILT_ASSET_ID || entity.label || entity.look) return [];
    const at = [0, view.shot.duration / 2, view.shot.duration].map((time) => view.seen(entity.id, time)).find((one) => one?.inFrame);
    return at ? [`one ${whatItIs(entity)}, ${acrossWords(at.across)}`] : [];
  });
  if (seen.length === 0) return [];
  const told = seen.slice(0, MOST_NAMED).join('; ');
  const rest = seen.length > MOST_NAMED ? `; and ${seen.length - MOST_NAMED} more` : '';
  return [`What is built of plain shapes in the picture (${told}${rest}): a layout holds the shapes and not what they are. A label says it.`];
}

export const crowdMoments: LayoutMomentProvider = {
  id: 'crowds',
  momentsOf({ view }) {
    const crowds = view.subjects.filter((entity) => crowdOf(entity)).map((entity) => doingMoments(view, entity));
    const missing = builtMissing(view);
    return {
      moments: crowds.flatMap(({ moments }) => moments),
      ...(missing.length > 0 ? { missing } : {}),
      ...(crowds.some(({ unseen }) => unseen) ? { unseen: true } : {}),
    };
  },
};
