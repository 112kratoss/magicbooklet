/** The moments of a fight told beat by beat: who strikes whom, with what, where, and what comes of it. */

import { FALL_SECONDS, fightMove, takes, type FightOutcome } from './layout-fight-moves';
import type { FightHit } from './layout-fight';
import { LAYOUT_MOMENT_WEIGHT, type LayoutFootwork, type LayoutMoment, type LayoutMomentProvider } from './layout-handoff-moments';
import type { LayoutShotView } from './layout-handoff-view';

/** A blow that changes the fight is what the shot is about; one that is kept out is the first to go. */
const WEIGHT: Record<FightOutcome, number> = {
  knocks_down: LAYOUT_MOMENT_WEIGHT.story + 2,
  staggers: LAYOUT_MOMENT_WEIGHT.story + 1,
  lands: LAYOUT_MOMENT_WEIGHT.story,
  blocked: LAYOUT_MOMENT_WEIGHT.move,
  dodged: LAYOUT_MOMENT_WEIGHT.move,
  ducked: LAYOUT_MOMENT_WEIGHT.move,
};

/** The step in before a wind-up. */
const STEP_IN_S = 0.3;
/** Shifting about in a guard goes no further than this. */
const ON_GUARD_M = 0.6;

function blowWords(by: string, on: string, blow: string, where: string, outcome: FightOutcome): string {
  const lands = `${by} lands a ${blow} on ${on}'s ${where}`;
  const throws = `${by} throws a ${blow} at ${on}'s ${where}`;
  switch (outcome) {
    case 'lands':
      return lands;
    case 'staggers':
      return `${lands}, and ${on} staggers back`;
    case 'knocks_down':
      return `${lands}, and ${on} goes down`;
    case 'blocked':
      return `${throws}, and ${on} blocks it`;
    case 'dodged':
      return `${throws}, and ${on} slips out of its way`;
    case 'ducked':
      return `${throws}, and ${on} ducks under it`;
  }
}

interface Blow {
  t: number;
  by: string;
  hit: FightHit;
}

/** The blows of a shot, each at the mark of whoever strikes it. */
function blowsOf(view: LayoutShotView): Blow[] {
  return (view.scene.blocking[0]?.tracks ?? []).flatMap((track) =>
    track.marks.flatMap((mark): Blow[] => (mark.hit && mark.time <= view.shot.duration ? [{ t: mark.time, by: track.entityId, hit: mark.hit }] : [])),
  );
}

/** From each fighter's first wind-up until whoever was struck last is still again. */
function footworkOf(view: LayoutShotView): LayoutFootwork[] {
  const stretches = new Map<string, LayoutFootwork>();
  for (const { t, by, hit } of blowsOf(view)) {
    const [from, to] = [t - takes(fightMove(hit.move)) - STEP_IN_S, t + FALL_SECONDS];
    for (const who of [by, hit.on]) {
      const known = stretches.get(who) ?? { who, from, to };
      stretches.set(who, { who, from: Math.min(known.from, from), to: Math.max(known.to, to) });
    }
  }
  // Whoever is no further on when the fight reaches them was on guard until then, not on their way.
  return [...stretches.values()].map((steps) => {
    const [first, met] = [view.stateOf(steps.who, 0), view.stateOf(steps.who, Math.max(0, steps.from))];
    const gone = first && met ? Math.hypot(met.position.x - first.position.x, met.position.z - first.position.z) : 0;
    return gone < ON_GUARD_M ? { ...steps, from: 0 } : steps;
  });
}

/** Getting up is worked out for whoever lies and has somewhere to be next (`fallen`), so it is told here. */
function risesOf(view: LayoutShotView): LayoutMoment[] {
  return (view.scene.blocking[0]?.tracks ?? []).flatMap(({ entityId, marks }) =>
    marks.flatMap((mark, index): LayoutMoment[] => {
      if (mark.fallen !== 'rises' || marks[index - 1]?.fallen === 'rises' || mark.time > view.shot.duration) return [];
      let last = index;
      while (marks[last + 1]?.fallen === 'rises') last++;
      return [{ atS: mark.time, lengthS: marks[last]!.time - mark.time, who: entityId, words: `${view.nameOf(entityId)} gets back up`, weight: LAYOUT_MOMENT_WEIGHT.move }];
    }),
  );
}

export const fightMoments: LayoutMomentProvider = {
  id: 'fight',
  footworkOf,
  momentsOf({ view }) {
    const blows = blowsOf(view);
    const moments = blows.map(({ t, by, hit }): LayoutMoment => {
      const { name, side } = fightMove(hit.move);
      const blow = `${side === 'L' ? 'left' : 'right'} ${name}`;
      return { atS: t, lengthS: 0, who: by, words: blowWords(view.nameOf(by), view.nameOf(hit.on), blow, hit.at, hit.outcome), weight: WEIGHT[hit.outcome] };
    });
    return { moments: [...moments, ...risesOf(view)], posesTold: [...new Set(blows.flatMap(({ by, hit }) => [by, hit.on]))] };
  },
};
