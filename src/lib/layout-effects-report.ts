/**
 * What the shot report says of effects: when each plays, where in the picture and how much of it,
 * which colour stands for what, and where one is seen by nobody or hides somebody.
 *
 * The report walks the shot and hands each moment to an `EffectWatch`; what it found is read at the
 * end. The numbers are those of the box an effect fills (`effectBoundsAt`), which is a little more
 * than what is drawn.
 */

import type { Entity, V3 } from '@/vendor/blockout/engine/types';

import {
  EFFECT_FAMILIES,
  LOST_IN_FOG,
  effectBoundsAt,
  effectFamily,
  effectFollows,
  effectKind,
  effectMoment,
  effectReaches,
  effectStand,
  effectTimes,
  fogClarity,
  fogsTogether,
  type EffectBox,
  type EffectFamily,
  type EffectHosts,
  type EffectLine,
  type LayoutEffect,
  type LayoutEffectKind,
} from './layout-effects';
import { bitsWanted, putEffectBits } from './layout-effects-shape';
import { presenceAt, type LayoutPresenceSpan } from './layout-presence';

export interface LayoutShotEffect {
  id: string;
  kind: LayoutEffectKind;
  family: EffectFamily;
  /** Seconds of this shot it plays in. */
  fromS: number;
  toS: number;
  sizeM: number | null;
  /** Whom it follows. */
  on: string | null;
  /** Whom it goes to: the target of a beam or a shot. */
  to?: string;
  /** Share of the moments it plays with it in frame, 0..1. */
  inFrameShare: number;
  /** The middle of it in the picture when it fills most of it (0..1 from the top left), and how much that is. */
  screen: { x: number; y: number } | null;
  frameShare: number;
}

/** Whom a shot's effects hide for most of the time both are there. */
export interface HiddenByEffects {
  /** In groups of who is behind the same effects, which are named as the report calls them. `face`: only their faces are. */
  behind: { by: string; ids: string[]; face: boolean; fromS: number }[];
  inFog: { id: string; metres: number; fromS: number }[];
}

/** A thing in the picture, for asking whether an effect stands before it. */
interface WatchedBox extends EffectBox {
  id: string;
  /** The middle of the head of a person, where their pose has it. */
  head?: V3;
}
interface Projected {
  x: number;
  y: number;
  depth: number;
}
interface Rect {
  left: number;
  right: number;
  top: number;
  bottom: number;
  depth: number;
}

/** The kinds of `LayoutProblem` this makes. */
type EffectWarning = { kind: 'effect_unseen' | 'effect_off_blow' | 'effect_hides_subject' | 'fog_hides_subject' | 'effect_colour'; severity: 'warning'; message: string; entityIds?: string[]; t?: number };

const NEAR_M = 0.1;
/** A puffed shape fills about this much of the box round it. */
const FILLS_OF_ITS_BOX = 0.75;
/** This much of somebody, or of their head, behind what is drawn of the effects is somebody hidden. */
const HIDDEN_SHARE = 0.7;
/** How many moments of a shot are looked at for that. */
const LOOKS_BEHIND = 24;
/** And how many of those, for each who is hidden, are asked for everything that is before them and not for the first thing. */
const LOOKS_BY_WHOM = 3;
/** The most lines on who is hidden: they share the few places an answer has for problems. */
const HIDDEN_LINES = 3;
/** Two colours nearer than this, in steps of 255, are one colour in a clip. */
const ONE_COLOUR = 55;
const MOST_NAMED = 3;

const round1 = (value: number): number => Math.round(value * 10) / 10;
const round2 = (value: number): number => Math.round(value * 100) / 100;

/** The rectangle a box has in the picture, not cut to it: of the part of it that is before the lens. Null for one behind the camera. */
function rectOf(box: EffectBox, project: (point: V3) => Projected): Rect | null {
  const halfDepth = box.halfDepth ?? box.halfWidth;
  const corners = Array.from({ length: 8 }, (_, corner) => {
    const at = { x: box.x + (corner & 1 ? 1 : -1) * box.halfWidth, y: box.y + (corner & 2 ? 1 : -1) * box.halfHeight, z: box.z + (corner & 4 ? 1 : -1) * halfDepth };
    return { at, seen: project(at) };
  });
  const points = corners.filter(({ seen }) => seen.depth >= NEAR_M).map(({ seen }) => seen);
  if (points.length === 0) return null;
  if (points.length < 8) {
    // An edge that runs past the lens is followed as far as the lens and no farther.
    corners.forEach((one, index) => {
      for (const side of [1, 2, 4]) {
        const other = corners[index ^ side]!;
        if (one.seen.depth < NEAR_M || other.seen.depth >= NEAR_M) continue;
        const share = (one.seen.depth - NEAR_M) / (one.seen.depth - other.seen.depth);
        points.push(project({ x: one.at.x + (other.at.x - one.at.x) * share, y: one.at.y + (other.at.y - one.at.y) * share, z: one.at.z + (other.at.z - one.at.z) * share }));
      }
    });
  }
  const [across, down] = [points.map((point) => point.x), points.map((point) => point.y)];
  return { left: Math.min(...across), right: Math.max(...across), top: Math.min(...down), bottom: Math.max(...down), depth: Math.max(project(box).depth, NEAR_M) };
}

const shared = (a: Omit<Rect, 'depth'>, b: Omit<Rect, 'depth'>): number =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
const PICTURE = { left: 0, right: 1, top: 0, bottom: 1 };
const clipped = (rect: Rect): Rect => ({ left: Math.max(0, rect.left), right: Math.min(1, rect.right), top: Math.max(0, rect.top), bottom: Math.min(1, rect.bottom), depth: rect.depth });

/** How finely a line is followed across the picture. */
const LINE_STEPS = 12;

/** What of a line is in the picture: the middle of that part, and the share of the picture it fills. */
function lineSeen({ from, to, radius }: EffectLine, project: (point: V3) => Projected): { share: number; at: { x: number; y: number } } | null {
  let share = 0;
  const middle = { x: 0, y: 0, of: 0 };
  let last: Projected | null = null;
  for (let step = 0; step <= LINE_STEPS; step++) {
    const part = step / LINE_STEPS;
    const point = { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part, z: from.z + (to.z - from.z) * part };
    const seen = project(point);
    const inside = seen.depth >= NEAR_M && seen.x >= 0 && seen.x <= 1 && seen.y >= 0 && seen.y <= 1;
    if (inside) {
      middle.x += seen.x;
      middle.y += seen.y;
      middle.of++;
      // Both ways over the picture are shares of it, so a length and a thickness multiply to one.
      const thick = Math.abs(project({ ...point, y: point.y + radius }).y - project({ ...point, y: point.y - radius }).y);
      if (last) share += Math.hypot(seen.x - last.x, seen.y - last.y) * thick;
    }
    last = inside ? seen : null;
  }
  return middle.of > 0 ? { share: Math.min(1, share), at: { x: middle.x / middle.of, y: middle.y / middle.of } } : null;
}

/** A bit of an effect as it is drawn: a ball `wide` and `tall` from its middle, and whose it is. */
interface Bit {
  x: number;
  y: number;
  z: number;
  wide: number;
  tall: number;
  of: LayoutEffect;
}

/** Whether a bit stands between the eye and a place. */
function standsBefore({ x, y, z, wide, tall }: Bit, eye: V3, place: V3): boolean {
  // As if the bit were a ball of 1 about the middle of everything.
  const from = { x: (eye.x - x) / wide, y: (eye.y - y) / tall, z: (eye.z - z) / wide };
  const way = { x: (place.x - x) / wide - from.x, y: (place.y - y) / tall - from.y, z: (place.z - z) / wide - from.z };
  const far = way.x * way.x + way.y * way.y + way.z * way.z;
  const share = far > 0 ? Math.max(0, Math.min(1, -(from.x * way.x + from.y * way.y + from.z * way.z) / far)) : 0;
  return Math.hypot(from.x + way.x * share, from.y + way.y * share, from.z + way.z * share) < 1;
}

/** The places of somebody that are asked after: up the body and across it, and close together on the head. */
function placesOf({ x, y, z, halfWidth, halfHeight, head }: WatchedBox, eye: V3): { body: V3[]; head: V3[] } {
  const far = Math.hypot(x - eye.x, z - eye.z) || 1;
  const across = { x: (eye.z - z) / far, z: (x - eye.x) / far };
  const [foot, top] = [{ x, y: y - halfHeight, z }, head ?? { x, y: y + halfHeight, z }];
  const beside = (place: V3, by: number): V3 => ({ x: place.x + across.x * by, y: place.y, z: place.z + across.z * by });
  const body = [0.08, 0.22, 0.36, 0.5, 0.64, 0.78, ...(head ? [] : [0.92])].flatMap((share) => {
    const place = { x: foot.x + (top.x - foot.x) * share, y: foot.y + (top.y - foot.y) * share, z: foot.z + (top.z - foot.z) * share };
    return [-0.45, 0, 0.45].map((side) => beside(place, side * halfWidth));
  });
  const size = halfHeight * 0.08;
  return { body, head: head ? [head, beside(head, size), beside(head, -size), { ...head, y: head.y + size }, { ...head, y: head.y - size }] : [] };
}

/** How much of somebody the effects have been before, over the moments looked at. */
interface Hidden {
  /** Moments they and an effect that could stand before them were in the picture. */
  both: number;
  hidden: number;
  /** Of those, the ones only their face was hidden in. */
  face: number;
  from: number;
  /** How many of their places each effect was before, at the first of those moments. */
  by: Map<LayoutEffect, number>;
}

interface Seen {
  plays: number;
  inFrame: number;
  /** Moments it would play and the one it is on is not there. */
  hostAway: number;
  /** Moments it plays and the one it goes to is not there. */
  targetAway: number;
  most: number;
  at: { x: number; y: number } | null;
}

/** How many moments of a shot the report looks at. */
export const SHOT_WALK = 241;
/** The moments a shot is walked through, by the report and by whoever has to see what it sees. */
export const shotWalk = (duration: number, moments: number = SHOT_WALK): number[] => Array.from({ length: moments }, (_, step) => (duration * step) / (moments - 1));

export class EffectWatch {
  private readonly seen = new Map<string, Seen>();
  private readonly hides = new Map<string, Hidden>();
  /** The next moment to look for who is behind what. */
  private nextBehind = 0;
  private readonly inFog = new Map<string, { both: number; lost: number; from: number; metres: number }>();

  constructor(
    private readonly effects: readonly LayoutEffect[],
    private readonly duration: number,
    private readonly known: {
      /** Those that were put on a blow which no longer lands (`effectsOffTheirBlow`). */
      astray?: readonly LayoutEffect[];
      /** When somebody is there in this shot (`entitiesInShot`). */
      presenceOf?: (entityId: string) => readonly LayoutPresenceSpan[] | undefined;
    } = {},
  ) {
    for (const effect of effects) this.seen.set(effect.id, { plays: 0, inFrame: 0, hostAway: 0, targetAway: 0, most: 0, at: null });
  }

  /** Whether it was in the picture at any moment looked at. */
  hasSeen(effectId: string): boolean {
    return (this.seen.get(effectId)?.inFrame ?? 0) > 0;
  }

  /** The middle of each effect that began and ended between the moments looked at. */
  missed(): { t: number; effectId: string }[] {
    return this.effects.flatMap((effect) => {
      const seen = this.seen.get(effect.id)!;
      const t = effect.start + (effect.length ?? 0) / 2;
      return effect.length !== undefined && t <= this.duration && seen.plays === 0 && seen.hostAway === 0 ? [{ t, effectId: effect.id }] : [];
    });
  }

  /** One moment of the shot, for every effect or for `only` one. `subjects` are the named ones that are there. */
  look(
    t: number,
    { hostOf, camera, project, subjects }: { hostOf: EffectHosts; camera: V3; project: (point: V3) => Projected; subjects: readonly WatchedBox[] },
    only?: string,
  ): void {
    const rects = new Map<string, Rect>();
    const rectOfSubject = (subject: WatchedBox): Rect | null => {
      const known = rects.get(subject.id);
      if (known) return known;
      const rect = rectOf(subject, project);
      if (!rect || shared(rect, PICTURE) <= 0) return null;
      const cut = clipped(rect);
      rects.set(subject.id, cut);
      return cut;
    };
    const looksBehind = only === undefined && t >= this.nextBehind;
    if (looksBehind) this.nextBehind = t + this.duration / LOOKS_BEHIND - 1e-6;
    /** What is in the picture now and could stand before somebody. */
    const covers: { effect: LayoutEffect; rect: Rect; level: number }[] = [];
    const fogs: number[] = [];
    for (const effect of this.effects) {
      if (only !== undefined && effect.id !== only) continue;
      const seen = this.seen.get(effect.id)!;
      const bounds = effectBoundsAt(effect, t, hostOf);
      if (!bounds.playing) {
        if (t >= effect.start && (effect.length === undefined || t < effect.start + effect.length)) seen.hostAway++;
        continue;
      }
      seen.plays++;
      const target = effectReaches(effect);
      if (target !== null && presenceAt(hostOf(target)?.entity.presence, t) <= 0) seen.targetAway++;
      if (bounds.fogDensity > 0) fogs.push(bounds.fogDensity);
      if (!bounds.box) {
        seen.inFrame++;
        seen.most = 1;
        continue;
      }
      if (bounds.line) {
        const line = lineSeen(bounds.line, project);
        if (!line) continue;
        seen.inFrame++;
        if (line.share >= seen.most) Object.assign(seen, { most: line.share, at: line.at });
        continue;
      }
      const rect = rectOf(bounds.box, project);
      const share = rect ? Math.min(1, shared(rect, PICTURE) * FILLS_OF_ITS_BOX) : 0;
      if (!rect || share <= 0.0005) continue;
      seen.inFrame++;
      if (share > seen.most) {
        const cut = clipped(rect);
        seen.most = share;
        seen.at = { x: (cut.left + cut.right) / 2, y: (cut.top + cut.bottom) / 2 };
      }
      if (looksBehind && !effectKind(effect.kind).clear) covers.push({ effect, rect, level: bounds.level });
    }
    if (covers.length > 0) this.lookBehind(t, covers, subjects, rectOfSubject, camera, hostOf);
    for (const subject of subjects) {
      if (only !== undefined || !this.effects.some((effect) => effect.kind === 'fog')) break;
      if (!rectOfSubject(subject)) continue;
      const metres = Math.hypot(subject.x - camera.x, subject.y - camera.y, subject.z - camera.z);
      const entry = this.inFog.get(subject.id) ?? { both: 0, lost: 0, from: t, metres };
      entry.both++;
      if (fogClarity(fogsTogether(fogs), metres) < LOST_IN_FOG) {
        if (entry.lost === 0) Object.assign(entry, { from: t, metres });
        entry.lost++;
      }
      this.inFog.set(subject.id, entry);
    }
  }

  /** Who is behind what is drawn of the effects at a moment: all of it together, as it is seen. */
  private lookBehind(t: number, covers: readonly { effect: LayoutEffect; rect: Rect; level: number }[], subjects: readonly WatchedBox[], rectOfSubject: (subject: WatchedBox) => Rect | null, camera: V3, hostOf: EffectHosts): void {
    const drawn = new Map<LayoutEffect, Bit[]>();
    const bitsOf = ({ effect, level }: (typeof covers)[number]): Bit[] => {
      let bits = drawn.get(effect);
      if (!bits) {
        const made: Bit[] = [];
        putEffectBits(effect, effectMoment(effect, t), { stand: effectStand(effect, t, hostOf), camera, level, bits: bitsWanted(effect) }, (_kind, x, y, z, wide, tall) => made.push({ x, y, z, wide, tall, of: effect }));
        drawn.set(effect, (bits = made));
      }
      return bits;
    };
    for (const subject of subjects) {
      const theirs = rectOfSubject(subject);
      if (!theirs) continue;
      // One that is on them and no taller than they are is what they wear: a cape of fire hides nobody it was put on.
      const before = covers.filter(({ effect, rect }) => shared(rect, theirs) > 0 && !(effectFollows(effect) === subject.id && (effect.size ?? 0) <= subject.halfHeight * 2));
      if (before.length === 0) continue;
      const found = this.hides.get(subject.id) ?? { both: 0, hidden: 0, face: 0, from: t, by: new Map() };
      this.hides.set(subject.id, found);
      found.both++;
      // Only what is near the way from the eye to them can be on it.
      const way = { x: subject.x - camera.x, y: subject.y - camera.y, z: subject.z - camera.z };
      const far = Math.hypot(way.x, way.y, way.z) || 1;
      const near = before.flatMap(bitsOf).filter((bit) => {
        const from = { x: bit.x - camera.x, y: bit.y - camera.y, z: bit.z - camera.z };
        const along = (from.x * way.x + from.y * way.y + from.z * way.z) / far;
        const reach = Math.max(bit.wide, bit.tall) + subject.halfHeight + subject.halfWidth;
        return along > -reach && along < far + reach && Math.hypot(from.x, from.y, from.z) ** 2 - along * along < reach * reach;
      });
      const { body, head } = placesOf(subject, camera);
      const behind = (places: readonly V3[]): number =>
        places.filter((place) => near.some((bit) => standsBefore(bit, camera, place))).length;
      const ofHead = behind(head);
      const whole = behind(body) + ofHead >= (body.length + head.length) * HIDDEN_SHARE;
      const face = head.length > 0 && ofHead >= head.length * HIDDEN_SHARE;
      if (!whole && !face) continue;
      if (found.hidden === 0) found.from = t;
      found.hidden++;
      if (!whole) found.face++;
      if (found.hidden > LOOKS_BY_WHOM) continue;
      for (const { effect } of before) {
        const own = near.filter((bit) => bit.of === effect);
        const places = (whole ? [...body, ...head] : head).filter((place) => own.some((bit) => standsBefore(bit, camera, place))).length;
        if (places > 0) found.by.set(effect, (found.by.get(effect) ?? 0) + places);
      }
    }
  }

  hidden(): HiddenByEffects {
    const groups = new Map<string, HiddenByEffects['behind'][number]>();
    for (const [id, { both, hidden, face, from, by }] of this.hides) {
      if (hidden === 0 || hidden * 2 < both) continue;
      const most = Math.max(...by.values());
      const covers = [...by].sort((a, b) => b[1] - a[1]).filter(([, places]) => places >= most * 0.3).map(([effect]) => `${effect.id} (${effect.kind})`);
      const onlyFace = face * 2 > hidden;
      const what = covers.length > 2 ? `${covers[0]} and ${covers.length - 1} more effects` : covers.join(' and ');
      const key = `${what} ${onlyFace}`;
      const group = groups.get(key) ?? { by: what, ids: [], face: onlyFace, fromS: from };
      group.ids.push(id);
      group.fromS = Math.min(group.fromS, from);
      groups.set(key, group);
    }
    const lost = [...this.inFog].filter(([, entry]) => entry.lost > 0 && entry.lost * 2 >= entry.both);
    return { behind: [...groups.values()], inFog: lost.map(([id, { metres, from }]) => ({ id, metres, fromS: from })) };
  }

  /** The effects that play in this shot, the first to start first. */
  report(): LayoutShotEffect[] {
    return this.effects
      .filter((effect) => effect.start < this.duration)
      .map((effect) => {
        const seen = this.seen.get(effect.id)!;
        const { from, to } = effectTimes(effect, this.duration, (id) => this.known.presenceOf?.(id)) ?? effectTimes({ ...effect, at: undefined }, this.duration, () => undefined)!;
        return {
          id: effect.id,
          kind: effect.kind,
          family: effectFamily(effect),
          fromS: round2(from),
          toS: round2(to),
          sizeM: effect.size ?? null,
          on: effectFollows(effect),
          ...(effectReaches(effect) !== null ? { to: effectReaches(effect)! } : {}),
          // A glimpse is not nothing.
          inFrameShare: seen.inFrame > 0 ? Math.max(0.01, round2(seen.inFrame / seen.plays)) : 0,
          screen: seen.at ? { x: round2(seen.at.x), y: round2(seen.at.y) } : null,
          frameShare: round2(seen.most),
        };
      })
      .sort((a, b) => a.fromS - b.fromS);
  }

  warnings(named: readonly Entity[], nameOf: (id: string) => string): EffectWarning[] {
    const found: EffectWarning[] = [];
    const called = (effect: LayoutEffect): string => `${effect.id} (${effect.kind})`;
    for (const effect of this.effects) {
      const seen = this.seen.get(effect.id)!;
      const on = effectFollows(effect);
      if (effect.start >= this.duration) {
        found.push({ kind: 'effect_unseen', severity: 'warning', message: `${called(effect)} starts at ${round2(effect.start)}s, and this shot ends at ${round2(this.duration)}s` });
      } else if (seen.plays === 0 && on !== null && seen.hostAway > 0) {
        found.push({ kind: 'effect_unseen', severity: 'warning', message: `${called(effect)} is on ${nameOf(on)}, who is not there while it plays`, entityIds: [on] });
      } else if (seen.plays > 0 && seen.inFrame === 0) {
        found.push({ kind: 'effect_unseen', severity: 'warning', message: `${called(effect)} is never in frame` });
      } else if (seen.targetAway * 2 > seen.plays) {
        const to = effectReaches(effect)!;
        found.push({ kind: 'effect_unseen', severity: 'warning', message: `${called(effect)} goes to ${nameOf(to)}, who is not there while it plays`, entityIds: [to] });
      }
    }
    found.push(...hiddenByEffectsLines(this.hidden(), nameOf));
    const { astray = [] } = this.known;
    if (astray.length > 0) {
      const [first] = astray;
      found.push({
        kind: 'effect_off_blow',
        severity: 'warning',
        message: `${called(first!)} was put on a blow of ${nameOf(first!.blow!.by)} at ${round2(first!.start)}s, and none of theirs lands then now${astray.length > 1 ? ` (and ${astray.length - 1} more like it)` : ''}: send set_effect with onBlow again`,
        entityIds: [first!.blow!.by],
        t: round2(first!.start),
      });
    }
    const families = new Set(this.report().map((effect) => effect.family));
    for (const family of families) {
      const alike = named.filter((entity) => entity.label && apart(entity.label.color, EFFECT_FAMILIES[family].colour) < ONE_COLOUR);
      if (alike.length === 0) continue;
      found.push({
        kind: 'effect_colour',
        severity: 'warning',
        message: `${alike.slice(0, MOST_NAMED).map((entity) => nameOf(entity.id)).join(', ')}${alike.length > MOST_NAMED ? ` and ${alike.length - MOST_NAMED} more` : ''} ${alike.length > 1 ? 'have' : 'has'} the colour of ${nounsOf(family, this.report())}: another colour in set_label tells them apart in the clip`,
        entityIds: alike.map((entity) => entity.id),
      });
    }
    return found;
  }
}

/**
 * One line for each group that is behind the same effects, one for the rest where that would be
 * many, and one for all who are lost in fog. `told`: whoever the report tells of already, as hidden
 * behind something solid (layout-hidden.ts), whose words these are. Nobody is told of twice.
 */
export function hiddenByEffectsLines({ behind, inFog }: HiddenByEffects, nameOf: (id: string) => string, told: ReadonlySet<string> = new Set()): EffectWarning[] {
  const left = behind
    .map((group) => ({ ...group, ids: group.ids.filter((id) => !told.has(id)) }))
    .filter(({ ids }) => ids.length > 0)
    .sort((a, b) => b.ids.length - a.ids.length);
  const apart = left.length > HIDDEN_LINES ? left.slice(0, HIDDEN_LINES - 1) : left;
  const rest = left.slice(apart.length);
  if (rest.length > 0) apart.push({ by: 'other effects', ids: rest.flatMap(({ ids }) => ids), face: false, fromS: Math.min(...rest.map(({ fromS }) => fromS)) });
  const lines: EffectWarning[] = apart.map(({ by, ids, face, fromS }) => ({
    kind: 'effect_hides_subject',
    severity: 'warning',
    message: `${face ? `the face${ids.length > 1 ? 's' : ''} of ` : ''}${namesOf(ids, nameOf)} ${ids.length > 1 ? 'are' : 'is'} hidden by ${by} for most of the time both are there, from ${round1(fromS)}s: move the camera or what stands in the way, or make it smaller, unless that is meant`,
    entityIds: ids,
    t: round2(fromS),
  }));
  const lost = inFog.filter(({ id }) => !told.has(id) && !left.some(({ ids }) => ids.includes(id)));
  if (lost.length > 0) {
    const said = lost.slice(0, MOST_NAMED).map(({ id, metres, fromS }) => `${nameOf(id)}, ${Math.round(metres)} m away, from ${round1(fromS)}s`);
    lines.push({
      kind: 'fog_hides_subject',
      severity: 'warning',
      message: `the fog leaves nothing to see of ${said.join('; ')}${lost.length > said.length ? `; and ${lost.length - said.length} more` : ''}: lower its strength or bring the camera nearer, unless that is meant`,
      entityIds: lost.map(({ id }) => id),
      t: round2(lost[0]!.fromS),
    });
  }
  return lines;
}

/** `ana, ben and 3 more`. */
function namesOf(ids: readonly string[], nameOf: (id: string) => string): string {
  const names = ids.slice(0, MOST_NAMED).map(nameOf);
  if (ids.length > names.length) names.push(`${ids.length - names.length} more`);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]!;
}

function apart(a: string, b: string): number {
  const parts = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  const [one, two] = [parts(a), parts(b)];
  return Math.hypot(one[0]! - two[0]!, one[1]! - two[1]!, one[2]! - two[2]!);
}

function nounsOf(family: EffectFamily, effects: readonly Pick<LayoutShotEffect, 'kind' | 'family'>[]): string {
  const nouns = [...new Set(effects.filter((effect) => effect.family === family).map((effect) => effectKind(effect.kind).noun))];
  return nouns.length > 1 ? `${nouns.slice(0, -1).join(', ')} or ${nouns[nouns.length - 1]}` : (nouns[0] ?? '');
}

const at2 = (value: number): string => value.toFixed(2).replace(/^0\./, '.');

/** `boom explosion 2-4s 6m @.52,.48 up to 30% of frame; snow1 snow 0-8s`. */
function effectsSaid(effects: readonly LayoutShotEffect[], most: number): string {
  const said = effects.slice(0, most).map((effect) => {
    const place = `${effect.on ? ` on ${effect.on}` : ''}${effect.to ? ` to ${effect.to}` : ''}`;
    const view = effect.sizeM === null ? '' : effect.screen ? ` @${at2(effect.screen.x)},${at2(effect.screen.y)} up to ${Math.max(1, Math.round(effect.frameShare * 100))}% of frame` : ' not in frame';
    return `${effect.id} ${effect.kind} ${effect.fromS}-${effect.toS}s${effect.sizeM === null ? '' : ` ${round2(effect.sizeM)}m`}${place}${view}`;
  });
  const left = effects.length - said.length;
  return `${said.join('; ')}${left > 0 ? `; and ${left} more` : ''}`;
}

/** Effects a report on the whole shot tells of; one that is asked for them gives all. */
const TOLD = 6;

/** The report's two lines on effects: what plays when and where, and what their colours stand for. */
export function effectReportLines(effects: readonly LayoutShotEffect[]): { name: string; says: string; whole?: string }[] {
  if (effects.length === 0) return [];
  // A prompt that names what the clip never shows has it made.
  const shown = effects.filter((effect) => effect.inFrameShare > 0);
  return [
    { name: 'EFFECTS', says: effectsSaid(effects, TOLD), ...(effects.length > TOLD ? { whole: effectsSaid(effects, Infinity) } : {}) },
    ...(shown.length > 0 ? [{ name: 'EFFECT_COLOURS', says: `${effectColours(shown)} in the clip. Say so in the prompt.` }] : []),
  ];
}

/** What each colour stands for, in words a prompt can take: `bright orange = fire or an explosion, white = snow`. */
export function effectColours(effects: readonly Pick<LayoutShotEffect, 'kind' | 'family'>[]): string {
  const families = [...new Set(effects.map((effect) => effect.family))];
  return families.map((family) => `${EFFECT_FAMILIES[family].word} = ${nounsOf(family, effects)}`).join(', ');
}

/** The sentence for the prompt itself, after the line that says to take no colour from the clip. '' with no effects. */
export function effectPromptWords(effects: readonly Pick<LayoutShotEffect, 'kind' | 'family'>[]): string {
  const families = [...new Set(effects.map((effect) => effect.family))];
  if (families.length === 0) return '';
  const said = families.map((family) => `the ${EFFECT_FAMILIES[family].word} shapes are ${nounsOf(family, effects)}`);
  return `The exception is the effects, whose colours say what they are: ${said.join(', and ')}. Make them real, at the same place, size and time.`;
}
