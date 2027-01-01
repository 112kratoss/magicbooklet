/**
 * How long a clip holds one picture at an end. A model given a picture to start from often shows it
 * for up to a second before anything moves, and a cut to a frozen picture is what gives a join away.
 * Pure: video-edit-media.ts reads the pictures, this says what they mean.
 *
 * Measured on 48 clips made on this site for four films (2026-12-27): 20 of them held their first
 * picture for 0.3 to 1.2 seconds. A clip that is calm throughout is meant to be, and is left alone.
 */

/** Pictures a second that are compared, and how much of an end is looked at. */
export const STILL_RATE = 24;
export const STILL_LOOK_S = 2.5;

/** Shorter than this nobody sees. */
const LEAST_S = 0.3;
/** Left of a hold when it is trimmed, so the movement begins in sight. */
const KEPT_S = 0.08;
/** Below this a picture is the one before it, as far as an eye can tell. Of 255. */
const NOTHING = 1;
/** What counts as moving once the hold is over, and as another picture altogether. */
const MOVING = 1.2;
const ANOTHER = 25;
/** A hold this still is a picture that was handed over, not a calm shot. */
const FROZEN = 0.3;

/** The value a part of the way up: animation drawn on every second or third picture stands still in between. */
const partWay = (values: readonly number[], part: number): number => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))] ?? 0;
};

export interface StillHold {
  seconds: number;
  /** It ends in a cut: what was held is another picture, such as the sheet a clip was filmed from. */
  cut: boolean;
}

/** `moves` is how much each picture differs from the one before it, 0 to 255, counted from the end asked about inwards. */
export function stillFor(moves: readonly number[]): StillHold | null {
  const line = Math.max(NOTHING, partWay(moves.slice(Math.round(0.8 * STILL_RATE)), 0.5) * 0.35);
  const held = moves.findIndex((move) => move > line);
  if (held < LEAST_S * STILL_RATE) return null;
  const hold = moves.slice(0, held).reduce((sum, move) => sum + move, 0) / held;
  // Each picture was looked at in the middle of its time, so this moment shows the new one at any rate a clip is filmed at.
  if (moves[held] > ANOTHER && hold <= FROZEN) return { seconds: (held + 1.5) / STILL_RATE, cut: true };
  return partWay(moves.slice(held, held + STILL_RATE), 0.75) >= Math.max(MOVING, hold * 4) ? { seconds: held / STILL_RATE, cut: false } : null;
}

export interface StillEnds {
  start: StillHold | null;
  end: StillHold | null;
}

/** A trim that would take a hold out: how much of it is in the film, and where the shot would start or end. */
export interface StillTrim {
  held: number;
  to: number;
}

export function stillTrims(still: StillEnds, shot: { in: number; out: number; long: number }): { in: StillTrim | null; out: StillTrim | null } {
  const inside = ({ seconds, cut }: StillHold) => Math.max(0, seconds - (cut ? 0 : KEPT_S));
  const from = still.start ? inside(still.start) : 0;
  const until = still.end && shot.long > 0 ? shot.long - inside(still.end) : shot.long;
  const worth = (held: number): boolean => held >= LEAST_S - KEPT_S;
  const left = (start: number, stop: number): boolean => stop - start > LEAST_S;
  return {
    in: still.start && worth(from - shot.in) && left(from, shot.out) ? { held: from - shot.in, to: from } : null,
    out: still.end && worth(shot.out - until) && left(shot.in, until) ? { held: shot.out - until, to: until } : null,
  };
}
