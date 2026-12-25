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

/* ---------------------------------------- in one shot ---------------------------------------- */

/** What of an entity says when it is there: its own times, and what it is in or held by. */
interface Coming {
  id: string;
  presence?: LayoutPresenceSpan[];
  attachedTo?: string;
  attachedLocal?: unknown;
}
interface PlayedScene<E extends Coming> {
  entities: E[];
  blocking: readonly { id: string; tracks: readonly { entityId: string; marks: readonly { time: number }[] }[] }[];
}

const ALWAYS: readonly LayoutPresenceSpan[] = [{ from: 0, fadeIn: 0, fadeOut: 0 }];
const NEVER: LayoutPresenceSpan = { from: Infinity, fadeIn: 0, fadeOut: 0 };
const endOf = (span: LayoutPresenceSpan): number => span.to ?? Infinity;

/** The times two things are there together: each comes as slowly, and goes as early, as the slower of the two. */
function together(one: readonly LayoutPresenceSpan[], other: readonly LayoutPresenceSpan[]): LayoutPresenceSpan[] {
  return one.flatMap((a) =>
    other.flatMap((b): LayoutPresenceSpan[] => {
      const [from, to] = [Math.max(a.from, b.from), Math.min(endOf(a), endOf(b))];
      if (from >= to) return [];
      return [{
        from,
        ...(to < Infinity ? { to } : {}),
        fadeIn: Math.max(0, a.from + a.fadeIn - from, b.from + b.fadeIn - from),
        fadeOut: to < Infinity ? Math.max(0, to - Math.min(endOf(a) - a.fadeOut, endOf(b) - b.fadeOut)) : 0,
      }];
    }),
  );
}

/** Stays that touch, with nothing between them to see, as one. */
function joined(spans: readonly LayoutPresenceSpan[]): LayoutPresenceSpan[] {
  const found: LayoutPresenceSpan[] = [];
  for (const span of [...spans].sort((a, b) => a.from - b.from)) {
    const last = found.at(-1);
    if (!last || span.from - endOf(last) > TOGETHER || last.fadeOut > 0 || span.fadeIn > 0) found.push(span);
    else found[found.length - 1] = { from: last.from, ...(span.to === undefined ? {} : { to: span.to }), fadeIn: last.fadeIn, fadeOut: span.fadeOut };
  }
  return found;
}

/**
 * The entities of a scene with the times each is really there in a shot. Who rides in something, or
 * is held by somebody, is there no longer than that is, until marks of their own take them out of
 * it. And somebody who is there until the shot ends is there in its last frame: without a fade, an
 * end at the shot's own is no end.
 *
 * Whoever draws or reads a shot asks this and not the entity's own times. An entity that is always
 * there is the very object it was.
 */
export function entitiesInShot<E extends Coming>(scene: PlayedScene<E>, shot: { duration: number; blockingTakeId?: string }): E[] {
  if (!scene.entities.some((entity) => entity.presence)) return scene.entities;
  const byId = new Map(scene.entities.map((entity) => [entity.id, entity]));
  const marks = new Map((scene.blocking.find((take) => take.id === shot.blockingTakeId)?.tracks ?? []).map((track) => [track.entityId, track.marks]));
  const known = new Map<string, readonly LayoutPresenceSpan[]>();
  const staysOf = (entity: E, hops: number): readonly LayoutPresenceSpan[] => {
    const before = known.get(entity.id);
    if (before) return before;
    const own = (entity.presence?.length ? entity.presence : ALWAYS).map((span): LayoutPresenceSpan => {
      if (span.to === undefined || span.fadeOut > 0 || span.to < shot.duration - TOGETHER) return span;
      return { from: span.from, fadeIn: span.fadeIn, fadeOut: 0 };
    });
    const carrier = entity.attachedTo !== undefined && entity.attachedLocal && hops < 8 ? byId.get(entity.attachedTo) : undefined;
    let stays = own;
    if (carrier) {
      const out = Math.min(...(marks.get(entity.id) ?? []).map((mark) => mark.time));
      const carried = together(own, staysOf(carrier, hops + 1));
      stays = out === Infinity ? carried : [...(out > 0 ? together(carried, [{ from: 0, to: out, fadeIn: 0, fadeOut: 0 }]) : []), ...together(own, [{ from: out, fadeIn: 0, fadeOut: 0 }])];
    }
    const found = stays.length > 0 ? joined(stays) : [NEVER];
    known.set(entity.id, found);
    return found;
  };
  return scene.entities.map((entity) => {
    const stays = staysOf(entity, 0);
    const [first] = stays;
    if (stays.length === 1 && first!.from <= 0 && first!.to === undefined && first!.fadeIn === 0) {
      if (!entity.presence) return entity;
      const { presence: _always, ...rest } = entity;
      return rest as unknown as E;
    }
    return { ...entity, presence: stays };
  });
}

/** The stays in words: `there 6.7-12s (fades in 1.5s)`. `end` is the shot's. Null where it is always there. */
export function presenceWords(spans: readonly LayoutPresenceSpan[] | undefined, end: number): string | null {
  if (!spans || spans.length === 0) return null;
  const seen = spans.filter((span) => span.from < end);
  if (seen.length === 0) return Number.isFinite(spans[0]!.from) ? `not there: it comes at ${round2(spans[0]!.from)}s, after the shot has ended` : 'not there at any time';
  const said = seen.map((span) => {
    const fades = [span.fadeIn > 0 ? `in ${round2(span.fadeIn)}s` : '', span.fadeOut > 0 ? `out ${round2(span.fadeOut)}s` : ''].filter(Boolean).join(', ');
    return `${round2(span.from)}-${round2(Math.min(end, endOf(span)))}s${fades ? ` (fades ${fades})` : ''}`;
  });
  return `there ${said.join(', ')}`;
}
