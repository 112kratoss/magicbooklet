/**
 * The ready-made fight: beats for layout-fight.ts to play, made up from a style, an ending, a pace
 * and a seed, so that one word stages a fight that never stands still.
 *
 * Two fight in runs: one presses with two to four moves, some of them blocked or dodged, until one
 * gets through or is slipped, and then the other does. With more, the first is the hero and the rest
 * come at them in turn. Nothing here says how a move looks or where anyone stands.
 */

import { mulberry32 } from '@/vendor/blockout/engine/random';

import { planFight, type FightBeat, type FightPlan, type FighterInput } from './layout-fight';
import { FALL_SECONDS, canDuck, fightMove, type FightMoveId, type FightOutcome, type FightRegion } from './layout-fight-moves';

export const FIGHT_PACE = { least: 0.5, usual: 2, most: 2.5 } as const;

/** The moves of each style, a likelier one more than once, and what ends its fight. */
const STYLES: Record<string, { moves: readonly FightMoveId[]; last: readonly FightMoveId[] }> = {
  brawl: {
    moves: ['hook', 'hook', 'cross', 'cross', 'uppercut', 'elbow', 'knee', 'jab', 'push_kick'],
    last: ['uppercut', 'hook', 'cross'],
  },
  'martial-arts': {
    moves: ['jab', 'cross', 'front_kick', 'side_kick', 'roundhouse_kick', 'roundhouse_kick', 'high_kick', 'knee', 'low_sweep', 'elbow', 'spinning_back_kick'],
    last: ['spinning_back_kick', 'side_kick', 'high_kick'],
  },
  sparring: {
    moves: ['jab', 'jab', 'cross', 'cross', 'hook', 'uppercut', 'front_kick', 'roundhouse_kick'],
    last: ['cross', 'hook'],
  },
};

/** Before the first blow there is a moment to see who is who; after the last, one to see how it ended. */
const OPENS_S = 0.4;
const ENDS_S = 0.4;
/** Closer blows than this leave no time to wind one up. */
const CLOSEST_S = 0.33;
/** A fighter sent reeling needs this long before a move of theirs, or another at them, can follow. */
const REELS_S = 0.5;

export interface FightRoutine {
  /** For two, the ones who fight; for more, the hero first. */
  fighters: readonly FighterInput[];
  durationS: number;
  seed: number;
  style?: string;
  ending?: string;
  /** Moves a second. */
  pace?: number;
  /** When everyone is there: the first blow comes after it. */
  startS?: number;
  mostMarks: number;
}

type Rng = () => number;
const pick = <T>(rng: Rng, from: readonly T[]): T => from[Math.min(from.length - 1, Math.floor(rng() * from.length))]!;

/** Moments of the blows, evenly but not mechanically: a little longer where the other side takes over and before the last. */
function momentsOf(count: number, first: number, last: number, weights: readonly number[]): number[] {
  const total = weights.slice(1, count).reduce((sum, weight) => sum + weight, 0) || 1;
  let t = first;
  return Array.from({ length: count }, (_, index) => {
    if (index > 0) t += ((last - first) * weights[index]!) / total;
    return Math.round(t * 100) / 100;
  });
}

interface Slot {
  by: number;
  on: number;
  /** The last move of a run, which gets through or is slipped. */
  closes: boolean;
  /** This blow ends the fight of whoever takes it. */
  finishes: boolean;
}

/** Who strikes whom, blow by blow. */
function slotsOf(rng: Rng, people: number, count: number, finish: boolean): Slot[] {
  const slots: Slot[] = [];
  if (people === 2) {
    // The last run is the winner's, and the runs before it take turns.
    const lengths: number[] = [];
    let left = count;
    const lastRun = Math.min(left, 3);
    left -= lastRun;
    while (left > 0) {
      const run = Math.min(left, 2 + Math.floor(rng() * 3));
      lengths.push(run);
      left -= run;
    }
    lengths.push(lastRun);
    let side = rng() < 0.5 ? 0 : 1;
    lengths.forEach((run, nth) => {
      for (let k = 0; k < run; k++) {
        const closes = k === run - 1;
        slots.push({ by: side, on: 1 - side, closes, finishes: finish && closes && nth === lengths.length - 1 });
      }
      side = 1 - side;
    });
    return slots;
  }
  // The hero answers each one who comes. Each is put down the last time they come.
  const bouts: { who: number; size: number }[] = [];
  for (let left = count, turn = 0; left > 0; turn++) {
    const size = left <= 3 ? left : 2 + Math.floor(rng() * 2);
    bouts.push({ who: 1 + (turn % (people - 1)), size });
    left -= size;
  }
  bouts.forEach(({ who, size }, nth) => {
    const over = finish && !bouts.slice(nth + 1).some((bout) => bout.who === who);
    for (let k = 0; k < size; k++) {
      const comes = k === 0 && size > 1;
      const closes = k === size - 1;
      slots.push({ by: comes ? who : 0, on: comes ? 0 : who, closes, finishes: over && closes });
    }
  });
  return slots;
}

/** Whether this move reaches between these two at all: a child does not kick a man in the head. */
function reachOf(fighters: readonly FighterInput[]) {
  const known = new Map<string, boolean>();
  return (by: number, on: number, move: FightMoveId, at: FightRegion): boolean => {
    const key = `${by} ${on} ${move} ${at}`;
    let reaches = known.get(key);
    if (reaches === undefined) {
      const near = [by, on].map((who, nth): FighterInput => ({ ...fighters[who]!, id: `${nth}`, position: { x: nth * 1.2, y: fighters[who]!.position.y, z: 0 }, spot: undefined }));
      reaches = (['lands', 'blocked'] as const).every((outcome) => planFight({ fighters: near, beats: [{ atS: 1, by: '0', on: '1', move, at, outcome }], durationS: 2 }).ok);
      known.set(key, reaches);
    }
    return reaches;
  };
}

function beatsOf(routine: FightRoutine, count: number, first: number, last: number): FightBeat[] {
  const { fighters, seed } = routine;
  const rng = mulberry32(seed);
  const style = STYLES[routine.style ?? ''] ?? STYLES[fighters.length > 2 ? 'martial-arts' : 'brawl']!;
  const finish = routine.ending !== 'sparring' && routine.style !== 'sparring' && last + FALL_SECONDS <= routine.durationS;
  const slots = slotsOf(rng, fighters.length, count, finish);
  const reaches = reachOf(fighters);
  const weights = slots.map((slot, index) => (slot.finishes || slots[index - 1]?.closes ? 1.03 : 0.98));
  const moments = momentsOf(slots.length, first, last, weights);
  const beats: FightBeat[] = [];
  const lately: FightMoveId[] = [];
  let around = 0;
  slots.forEach((slot, index) => {
    const by = fighters[slot.by]!.id;
    const on = fighters[slot.on]!.id;
    const t = moments[index]!;
    const before = beats.findLast((beat) => beat.by === by || beat.on === by);
    const since = before ? t - before.atS : t;
    const inTime = (move: FightMoveId): boolean => {
      const reeling = before?.on === by && before.outcome === 'staggers' ? 0.2 : 0;
      return since >= fightMove(move).load + 0.15 + reeling + 1e-6 || (!before && since >= fightMove(move).load + 0.3);
    };
    const aims = (move: FightMoveId): FightRegion[] => fightMove(move).at.filter((at) => reaches(slot.by, slot.on, move, at));
    const can = (moves: readonly FightMoveId[]): FightMoveId[] => moves.filter((move) => inTime(move) && aims(move).length > 0);
    const wanted = slot.finishes ? style.last : style.moves.filter((move) => !lately.includes(move));
    const choice = [can(wanted), can(style.moves), can(['jab', 'cross', 'low_sweep'])].find((moves) => moves.length > 0);
    if (!choice) return;
    const move = pick(rng, choice);
    lately.push(move);
    if (lately.length > 3) lately.shift();
    const places = aims(move);
    const at = rng() < 0.65 ? places[0]! : pick(rng, places);

    const next = slots[index + 1];
    const gap = index + 1 < moments.length ? moments[index + 1]! - t : Infinity;
    const busyNext = next !== undefined && (next.by === slot.on || next.on === slot.on);
    const chance = rng();
    let outcome: FightOutcome;
    if (slot.finishes) outcome = 'knocks_down';
    // A stand-off ends with both on guard, not with one of them reeling.
    else if (next === undefined) outcome = chance < 0.5 ? 'blocked' : 'lands';
    else if (slot.closes) outcome = chance < 0.4 && (!busyNext || gap >= REELS_S) ? 'staggers' : 'lands';
    else if (chance < 0.4) outcome = 'lands';
    else if (chance < 0.7) outcome = 'blocked';
    else outcome = canDuck(at) && chance < 0.85 ? 'ducked' : 'dodged';

    // Round each other a little, and never far: a camera was set for where they started.
    const step = Math.max(-0.5, Math.min(0.5, around + (rng() - 0.5) * 0.34)) - around;
    around += step;
    beats.push({ atS: t, by, on, move, at, outcome, circle: fighters.length === 2 ? step : 0 });
  });
  return beats;
}

/** The most moves a second a fight of this length can be given, for the marks a track holds. */
const MARKS_A_BLOW = 3.3;

export type RoutinePlan = Extract<FightPlan, { ok: true }> | { ok: false; reason: 'too_far' | 'too_many'; message: string };

export function planFightRoutine(routine: FightRoutine): RoutinePlan {
  const { durationS, fighters, mostMarks } = routine;
  const start = routine.startS ?? 0;
  const falls = routine.ending !== 'sparring' && routine.style !== 'sparring';
  const first = Math.min(start + OPENS_S, Math.max(0.3, durationS - 0.1));
  const last = Math.max(first, durationS - (falls ? FALL_SECONDS : 0) - ENDS_S);
  const room = Math.floor((fighters.length > 2 ? 0.85 : 1) * (mostMarks / MARKS_A_BLOW));
  const asked = Math.round((routine.pace ?? FIGHT_PACE.usual) * (durationS - start));
  if (routine.pace !== undefined && asked > room) {
    return { ok: false, reason: 'too_many', message: `a fight of ${durationS} s holds at most ${Math.floor((room / durationS) * 10) / 10} moves a second` };
  }
  const fits = 1 + Math.floor((last - first) / CLOSEST_S + 1e-6);
  let count = Math.max(1, Math.min(asked, fits, room));
  let beats = beatsOf(routine, count, first, last);
  // What two people cannot do between them, or in the time they have, is left out: the rest plays.
  for (;;) {
    const plan = planFight({ fighters, beats, durationS }, mostMarks);
    if (plan.ok) {
      if (count <= 1 || Math.max(...[...plan.marks.values()].map((marks) => marks.length)) <= mostMarks) return plan;
      count = Math.floor(count * 0.9);
      beats = beatsOf(routine, count, first, last);
      continue;
    }
    if (beats.length <= 1) return { ok: false, reason: 'too_far', message: plan.message };
    beats = beats.filter((_, index) => index !== plan.beat);
  }
}
