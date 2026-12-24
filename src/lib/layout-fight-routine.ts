/**
 * The ready-made fight: beats for layout-fight.ts to play, made up from a style, an ending, a pace
 * and a seed, so that one word stages a fight that never stands still.
 *
 * Two fight in runs: one presses with two to four moves, some of them blocked or dodged, until one
 * gets through or is slipped, and then the other does. With more, the first is the hero and the rest
 * come at them in turn. Nothing here says how a move looks or where anyone stands.
 */

import { mulberry32 } from '@/vendor/blockout/engine/random';

import { easedProgress } from '@/vendor/blockout/engine/easing';

import { freshClock, planFight, readyAfter, spend, tooUnequal, type FightBeat, type FightClock, type FightMark, type FightPlan, type FighterInput } from './layout-fight';
import { FALL_SECONDS, FIGHT_MOVES, MEETS_S, canDuck, comesOut, fightMove, recovers, takes, type FightMoveId, type FightOutcome, type FightRegion } from './layout-fight-moves';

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
/** The least a move takes from its start to its blow. */
const QUICKEST_S = Math.min(...Object.values(FIGHT_MOVES).map(takes));
/** The longest gap between two blows at the usual pace. */
const LONGEST_S = 0.5;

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

/** How much longer than the others a gap is: where the other side takes over, which leaves room for a move that takes some coming out of, and before the last. */
const TURNS_LONGER = 0.12;
const ENDS_LONGER = 0.18;
const PLAIN_S = 0.4;

/** Moments of the blows, evenly but not mechanically: `longer` is how much more than an even share the gap before each is given. */
function momentsOf(first: number, last: number, longer: readonly number[]): number[] {
  const gaps = Math.max(1, longer.length - 1);
  const even = (last - first) / gaps;
  // Where the gaps are half a second to begin with, none is made much longer than that.
  const most = even > LONGEST_S ? 0.03 : LONGEST_S / even - 1;
  let more = longer.map((share, index) => (index === 0 ? 0 : Math.min(share, most)));
  const plain = more.slice(1).filter((share) => share === 0).length;
  let less = plain > 0 ? more.reduce((sum, share) => sum + share, 0) / plain : 0;
  // What the others give up for it leaves them time for most moves.
  const spare = Math.max(0, 1 - PLAIN_S / even);
  if (less > spare) {
    more = more.map((share) => (share * spare) / less);
    less = spare;
  }
  let t = first;
  return more.map((share, index) => {
    if (index > 0) t += even * (plain === 0 ? 1 : share > 0 ? 1 + share : 1 - less);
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
  // By what they are, not who: a crowd is mostly the same few bodies.
  const known = new Map<string, boolean>();
  const bodies = fighters.map((one) => `${one.assetId} ${one.scale} ${one.position.y}`);
  return (by: number, on: number, move: FightMoveId, at: FightRegion): boolean => {
    const key = `${bodies[by]} ${bodies[on]} ${move} ${at}`;
    let reaches = known.get(key);
    if (reaches === undefined) {
      const near = [by, on].map((who, nth): FighterInput => ({ ...fighters[who]!, id: `${nth}`, position: { x: nth * 1.2 * Math.max(fighters[by]!.scale, fighters[on]!.scale), y: fighters[who]!.position.y, z: 0 }, spot: undefined }));
      reaches = (['lands', 'blocked'] as const).every((outcome) => planFight({ fighters: near, beats: [{ atS: 1, by: '0', on: '1', move, at, outcome }], durationS: 2 }).ok);
      known.set(key, reaches);
    }
    return reaches;
  };
}

type Reaches = ReturnType<typeof reachOf>;

function beatsOf(routine: FightRoutine, count: number, first: number, last: number, reaches: Reaches): FightBeat[] {
  const { fighters, seed } = routine;
  const rng = mulberry32(seed);
  const style = STYLES[routine.style ?? ''] ?? STYLES[fighters.length > 2 ? 'martial-arts' : 'brawl']!;
  const finish = routine.ending !== 'sparring' && routine.style !== 'sparring' && last + FALL_SECONDS <= routine.durationS;
  const slots = slotsOf(rng, fighters.length, count, finish);
  const moments = momentsOf(first, last, slots.map((slot, index) => (slot.finishes ? ENDS_LONGER : slots[index - 1]?.closes ? TURNS_LONGER : 0)));
  const clocks = fighters.map((): FightClock => freshClock());
  const beats: FightBeat[] = [];
  const lately: FightMoveId[] = [];
  let around = 0;
  slots.forEach((slot, index) => {
    const by = fighters[slot.by]!.id;
    const on = fighters[slot.on]!.id;
    const t = moments[index]!;
    if (t < readyAfter(clocks[slot.on]!, null) - 1e-6) return;
    const next = slots[index + 1];
    const gap = index + 1 < moments.length ? moments[index + 1]! - t : Infinity;
    // Time to come out of this one for what the next asks of the same fighter, a quick move at least.
    const leaves = (who: number, after: number): boolean =>
      next === undefined || gap >= after + (next.by === who ? QUICKEST_S : next.on === who ? MEETS_S : -Infinity) - 1e-6;
    const inTime = (move: FightMoveId): boolean => t >= readyAfter(clocks[slot.by]!, fightMove(move)) - 1e-6 && leaves(slot.by, recovers(fightMove(move)));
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

    const chance = rng();
    let outcome: FightOutcome;
    if (slot.finishes) outcome = 'knocks_down';
    // A stand-off ends with both on guard, not with one of them reeling.
    else if (next === undefined) outcome = chance < 0.5 ? 'blocked' : 'lands';
    else if (slot.closes) outcome = chance < 0.4 && leaves(slot.on, comesOut('staggers', at)) ? 'staggers' : 'lands';
    else if (chance < 0.4) outcome = 'lands';
    else if (chance < 0.7) outcome = 'blocked';
    else outcome = canDuck(at) && chance < 0.85 ? 'ducked' : 'dodged';
    if (!leaves(slot.on, comesOut(outcome, at))) outcome = 'blocked';

    // Round each other a little, and never far: a camera was set for where they started.
    const step = Math.max(-0.5, Math.min(0.5, around + (rng() - 0.5) * 0.34)) - around;
    around += step;
    beats.push({ atS: t, by, on, move, at, outcome, circle: fighters.length === 2 ? step : 0 });
    spend(clocks[slot.by]!, clocks[slot.on]!, fightMove(move), at, outcome, t);
  });
  return beats;
}

/** The most moves a second a fight of this length can be given, for the marks a track holds. */
const MARKS_A_BLOW = 3.3;

export type RoutinePlan =
  | (Extract<FightPlan, { ok: true }> & {
      /** Moves a second, where that is clearly fewer than were asked for: some did not fit, and were left out. */
      slower?: number;
    })
  | { ok: false; reason: 'too_far' | 'too_many' | 'unequal'; message: string };

/** Nearer than this two people are in each other, metres; the shot report says so a little sooner than they touch. */
const APART_M = 0.4;
const LOOKS_EVERY_S = 0.05;

/** How many moments two of a fight stand in each other, once it has begun: whoever runs in crosses the others' way whatever the seed. */
function momentsTooNear(marks: ReadonlyMap<string, readonly FightMark[]>, scales: readonly number[], durationS: number): number {
  const looks = Math.floor(durationS / LOOKS_EVERY_S);
  const begins = Math.min(...[...marks.values()].flatMap((track) => track.find((mark) => mark.hit)?.time ?? []));
  const paths = [...marks.values()].map((track) => {
    let k = 0;
    return Array.from({ length: looks + 1 }, (_, look) => {
      const t = look * LOOKS_EVERY_S;
      while (k + 1 < track.length && track[k + 1]!.time <= t) k++;
      const [a, b] = [track[k]!, track[k + 1]];
      if (!b) return a.position;
      const u = easedProgress((t - a.time) / (b.time - a.time), a.easeOut, b.easeIn);
      return { x: a.position.x + (b.position.x - a.position.x) * u, z: a.position.z + (b.position.z - a.position.z) * u };
    });
  });
  let near = 0;
  for (let a = 0; a < paths.length; a++) {
    for (let b = a + 1; b < paths.length; b++) {
      const apart = (APART_M * (scales[a]! + scales[b]!)) / 2;
      for (let look = Math.ceil(begins / LOOKS_EVERY_S); look <= looks; look++) {
        if (Math.hypot(paths[a]![look]!.x - paths[b]![look]!.x, paths[a]![look]!.z - paths[b]![look]!.z) < apart) near++;
      }
    }
  }
  return near;
}

/** Fights tried for one of more than two, until nobody walks into anybody: so many, and no more once so many moves have been worked out. */
const CROWD_TRIES = 6;
const CROWD_BEATS = 120;

export function planFightRoutine(routine: FightRoutine): RoutinePlan {
  const reaches = reachOf(routine.fighters);
  if (routine.fighters.length === 2) return planOnce(routine, reaches);
  let best: { plan: Extract<RoutinePlan, { ok: true }>; near: number } | null = null;
  for (let nth = 0, worked = 0; nth < CROWD_TRIES; nth++) {
    if (best && worked + best.plan.played > CROWD_BEATS) break;
    // The next is as long and as crowded, so it starts from what this one had to give up.
    const plan = planOnce({ ...routine, seed: routine.seed + nth * 7919 }, reaches, best?.plan.spared);
    if (!plan.ok) return best?.plan ?? plan;
    const near = momentsTooNear(plan.marks, routine.fighters.map((one) => one.scale), routine.durationS);
    if (!best || near < best.near) best = { plan, near };
    if (near === 0) break;
    worked += plan.played;
  }
  return best!.plan;
}

function planOnce(routine: FightRoutine, reaches: Reaches, spared = 0): RoutinePlan {
  const { durationS, fighters, mostMarks } = routine;
  const start = routine.startS ?? 0;
  const falls = routine.ending !== 'sparring' && routine.style !== 'sparring';
  const first = Math.min(start + OPENS_S, Math.max(0.3, durationS - 0.1));
  const last = Math.max(first, durationS - (falls ? FALL_SECONDS : 0) - ENDS_S);
  const room = Math.floor(mostMarks / MARKS_A_BLOW);
  const asked = Math.round((routine.pace ?? FIGHT_PACE.usual) * (durationS - start));
  if (routine.pace !== undefined && asked > room) {
    return { ok: false, reason: 'too_many', message: `a fight of ${durationS} s holds at most ${Math.floor((room / durationS) * 10) / 10} moves a second` };
  }
  const fits = 1 + Math.floor((last - first) / CLOSEST_S + 1e-6);
  let count = Math.max(1, Math.min(asked, fits, room));
  for (;;) {
    // What two people cannot do between them, or in the time they have, is left out: the rest plays.
    const plan = planFight({ fighters, beats: beatsOf(routine, count, first, last, reaches), durationS, lenient: true }, mostMarks, spared);
    if (!plan.ok) return { ok: false, reason: 'too_far', message: plan.message };
    if (plan.played === 0) {
      const unequal = fighters.slice(1).map((one) => tooUnequal(fighters[0]!, one)).find(Boolean);
      return { ok: false, reason: unequal ? 'unequal' : 'too_far', message: unequal?.message ?? 'none of their moves reaches or fits' };
    }
    const fullest = Math.max(...[...plan.marks.values()].map((marks) => marks.length));
    if (count > 1 && fullest > mostMarks) {
      count = Math.max(1, Math.min(count - 1, Math.floor((count * mostMarks) / fullest)));
      spared = plan.spared;
      continue;
    }
    const slow = plan.played / (durationS - start) < (routine.pace ?? FIGHT_PACE.usual) * 0.85;
    return slow ? { ...plan, slower: Math.round((plan.played / durationS) * 10) / 10 } : plan;
  }
}
