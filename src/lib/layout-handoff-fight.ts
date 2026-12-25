/**
 * The moments of a fight told beat by beat: who strikes whom, with what, where, and what comes of it,
 * as the shot plays it. Marks changed after the fight was set can leave a blow short of whom it was
 * for: it is then told as the miss it is, and asked about. Getting up again is told with the marks
 * (layout-handoff-movement.ts), for whoever lay.
 */

import { FALL_SECONDS, fightMove, takes, type FightOutcome } from './layout-fight-moves';
import type { FightHit } from './layout-fight';
import { LAYOUT_MOMENT_WEIGHT, type LayoutFootwork, type LayoutMoment, type LayoutMomentProvider } from './layout-handoff-moments';
import { isLying, secondsWords, type LayoutShotView } from './layout-handoff-view';
import { blowFallsShort } from './layout-fight-reach';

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

/** A blow and what comes of it, in one sentence: "KAI throws a left jab at REN's head; REN blocks it". Short, because a long fight has many. */
function blowWords(by: string, on: string, blow: string, where: string, outcome: FightOutcome | 'misses', goesDown: boolean): string {
  const lands = `${by} lands a ${blow} on ${on}'s ${where}`;
  const throws = `${by} throws a ${blow} at ${on}'s ${where}`;
  switch (outcome) {
    case 'misses':
      return `${throws} and misses${goesDown ? `; ${on} goes down` : ''}`;
    case 'lands':
      return lands;
    case 'staggers':
      return `${lands}; ${on} staggers back`;
    case 'knocks_down':
      return goesDown ? `${lands}; ${on} goes down` : lands;
    case 'blocked':
      return `${throws}; ${on} blocks it`;
    case 'dodged':
      return `${throws}; ${on} slips out of its way`;
    case 'ducked':
      return `${throws}; ${on} ducks under it`;
  }
}

interface Blow {
  t: number;
  by: string;
  hit: FightHit;
  /** What it is called: "right cross". */
  name: string;
  /** Struck with a hand or its elbow, so that its name says which. */
  byHand: boolean;
  /** How far short of its target it ends, metres. Null: it does as it was told. */
  short: number | null;
}

/** Those of a shot are asked for by each cut of a film that shows it, and are the same for all of them. */
const known = new WeakMap<LayoutShotView['evaluator'], Blow[]>();

/** The blows of a scene by this shot's clock, each at the mark of whoever strikes it: a cut of a film between two of them is in the fight all the same. */
function blowsOf(view: LayoutShotView): Blow[] {
  const blows = known.get(view.evaluator) ?? findBlows(view);
  known.set(view.evaluator, blows);
  return blows;
}

function findBlows(view: LayoutShotView): Blow[] {
  const entityOf = (id: string) => view.scene.entities.find((entity) => entity.id === id);
  return (view.scene.blocking[0]?.tracks ?? []).flatMap(({ entityId: by, marks }) =>
    marks.flatMap(({ hit, time: t }): Blow[] => {
      if (!hit) return [];
      const { name, side, part } = fightMove(hit.move);
      return [{ t, by, hit, name: `${side === 'L' ? 'left' : 'right'} ${name}`, byHand: part === 'hand' || part === 'elbow', short: blowFallsShort({ by, ...hit }, entityOf, (id) => view.stateOf(id, t)) }];
    }),
  );
}

/** Whether whoever was struck is on the ground once the time a fall takes is over. A shot that ends within it shows the fall begin. */
function goesDown(view: LayoutShotView, { t, hit }: Blow): boolean {
  const over = t + FALL_SECONDS;
  return over > view.shot.duration ? hit.outcome === 'knocks_down' : isLying(view.stateOf(hit.on, over));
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

/** Somebody is seen this near a blow where the picture has it, seconds. */
const NEAR_BLOW_S = 0.3;
/** Whether the picture has somebody at about a time. */
const isSeen = (view: LayoutShotView, who: string, t: number): boolean =>
  [t, t - NEAR_BLOW_S, t + NEAR_BLOW_S].some((time) => time >= view.from && time <= view.shot.duration && view.seen(who, time)?.inFrame);

/** Whoever was knocked down before a cut of a film begins and is still on the way to the ground: their fall, and not the blow. */
function fallsUnderWay(view: LayoutShotView, blows: readonly Blow[]): LayoutMoment[] {
  return blows.flatMap((blow): LayoutMoment[] => {
    const over = Math.min(blow.t + FALL_SECONDS, view.shot.duration);
    if (blow.t >= view.from || over - view.from < NEAR_BLOW_S || !goesDown(view, blow) || !isSeen(view, blow.hit.on, view.from)) return [];
    return [{ atS: view.from, lengthS: over - view.from, who: blow.hit.on, words: `${view.nameOf(blow.hit.on)} is going down from a blow`, weight: LAYOUT_MOMENT_WEIGHT.story }];
  });
}

/** The blows that miss, for whoever writes the run to put right: one line for each two, as in the shot's report. */
function missesOf(view: LayoutShotView, blows: readonly Blow[]): string[] {
  const missed = new Map<string, Blow[]>();
  for (const blow of blows) if (blow.short !== null) missed.set(`${blow.by}|${blow.hit.on}`, [...(missed.get(`${blow.by}|${blow.hit.on}`) ?? []), blow]);
  return [...missed.values()].map((all) => {
    const [first] = [...all].sort((a, b) => a.t - b.t) as [Blow];
    const more = all.length > 1 ? `, and ${all.length - 1} more of theirs ${all.length === 2 ? 'misses' : 'miss'}` : '';
    return `The ${first.name} ${view.nameOf(first.by)} throws at ${view.nameOf(first.hit.on)} at ${secondsWords(first.t)} s ends ${secondsWords(first.short!)} m away from them${more}: one of them was changed after the fight was set. Set the fight again, or say what happens there.`;
  });
}

export const fightMoments: LayoutMomentProvider = {
  id: 'fight',
  footworkOf,
  momentsOf({ view }) {
    const all = blowsOf(view);
    const inTime = all.filter(({ t }) => t >= view.from && t <= view.shot.duration);
    // Told into a picture that has neither of the two, a blow would bring the fight into it.
    const blows = inTime.filter(({ t, by, hit }) => isSeen(view, by, t) || isSeen(view, hit.on, t));
    const moments = blows.map((blow): LayoutMoment => {
      const { t, by, hit, name, byHand, short } = blow;
      const words = blowWords(view.nameOf(by), view.nameOf(hit.on), name, hit.at, short === null ? hit.outcome : 'misses', goesDown(view, blow));
      return { atS: t, lengthS: 0, who: by, words, weight: short === null ? WEIGHT[hit.outcome] : LAYOUT_MOMENT_WEIGHT.move, ...(byHand ? { tellsHand: true } : {}) };
    });
    const fighting = footworkOf(view).filter(({ from, to }) => from < view.shot.duration && to > view.from);
    return {
      moments: [...fallsUnderWay(view, all), ...moments],
      posesTold: [...new Set([...inTime.flatMap(({ by, hit }) => [by, hit.on]), ...fighting.map(({ who }) => who)])],
      missing: missesOf(view, blows),
      ...(blows.length < inTime.length || (moments.length === 0 && fighting.length > 0) ? { unseen: true } : {}),
    };
  },
};
