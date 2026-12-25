/**
 * When something of a layout is there: a creature that comes out of the white at 6.7 s, a cup that
 * is not on the table until it is put down.
 *
 * An entity holds its times beside its marks and not in them (`LayoutEntity.presence`), so a fight,
 * a face, a motion or a whole new list of marks leaves them alone. With no times it is there for the
 * whole shot, as every entity of a layout stored before there were any is.
 */

/** One stay: there from `from`, gone at `to` (or never). It comes and goes over the fades, inside the stay. */
export interface LayoutPresenceSpan {
  from: number;
  /** Left out, it stays to the end. */
  to?: number;
  fadeIn: number;
  fadeOut: number;
}

/** Below this much there, a thing counts as not there: for the report, and for its shadow. */
export const PRESENT_ENOUGH = 0.5;

const eased = (share: number): number => share * share * (3 - 2 * share);

/** How much of it is there at t: 0 is gone, 1 is whole. */
export function presenceAt(spans: readonly LayoutPresenceSpan[] | undefined, t: number): number {
  if (!spans || spans.length === 0) return 1;
  for (const span of spans) {
    if (t < span.from || (span.to !== undefined && t >= span.to)) continue;
    const coming = span.fadeIn > 0 ? Math.min(1, (t - span.from) / span.fadeIn) : 1;
    const going = span.to !== undefined && span.fadeOut > 0 ? Math.min(1, (span.to - t) / span.fadeOut) : 1;
    return eased(Math.min(coming, going));
  }
  return 0;
}

export const isPresentAt = (spans: readonly LayoutPresenceSpan[] | undefined, t: number): boolean => presenceAt(spans, t) >= PRESENT_ENOUGH;

const TOGETHER = 1e-9;

/**
 * What is wrong with a list of stays, or null: which one (`index`) and what to send instead. The
 * operation and the validator ask the same question.
 */
export function presenceFault(spans: readonly LayoutPresenceSpan[]): { index: number; message: string } | null {
  for (let index = 0; index < spans.length; index++) {
    const span = spans[index]!;
    if (span.to !== undefined && span.to <= span.from) return { index, message: `it would go (${span.to} s) before it comes (${span.from} s)` };
    if (span.to === undefined && span.fadeOut > 0) return { index, message: 'a fade out needs toS, the second it is gone' };
    if (span.to !== undefined && span.fadeIn + span.fadeOut > span.to - span.from + TOGETHER) {
      return { index, message: `its fades take ${round2(span.fadeIn + span.fadeOut)} s and it is there for ${round2(span.to - span.from)} s; make them shorter` };
    }
    const next = spans[index + 1];
    if (next && (span.to === undefined || next.from < span.to - TOGETHER)) {
      return { index: index + 1, message: `it starts at ${next.from} s, before the one before it is over${span.to === undefined ? ' (that one has no toS, so it never ends)' : ''}` };
    }
  }
  return null;
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** The stays in words: `there 6.7-12s (in 1.5s)`. `end` is the shot's. Null where it is always there. */
export function presenceWords(spans: readonly LayoutPresenceSpan[] | undefined, end: number): string | null {
  if (!spans || spans.length === 0) return null;
  const said = spans.map((span) => {
    const fades = [span.fadeIn > 0 ? `in ${round2(span.fadeIn)}s` : '', span.fadeOut > 0 ? `out ${round2(span.fadeOut)}s` : ''].filter(Boolean).join(', ');
    return `${round2(span.from)}-${round2(span.to ?? end)}s${fades ? ` (fades ${fades})` : ''}`;
  });
  return `there ${said.join(', ')}`;
}
