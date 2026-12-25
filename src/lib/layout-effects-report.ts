/**
 * What the shot report says of effects: when each plays, where in the picture and how much of it,
 * which colour stands for what, and where one is seen by nobody or hides somebody.
 *
 * The report walks the shot and hands each moment to an `EffectWatch`; what it found is read at the
 * end. The numbers are those of the box an effect fills (`effectBoundsAt`), which is a little more
 * than what is drawn.
 */

import type { Entity, V3 } from '@/vendor/blockout/engine/types';

import type { LayoutDoc } from './layout-doc-limits';
import {
  EFFECT_FAMILIES,
  LOST_IN_FOG,
  effectBoundsAt,
  effectFamily,
  effectFollows,
  effectKind,
  effectReaches,
  fogClarity,
  fogsTogether,
  type EffectBox,
  type EffectFamily,
  type EffectHosts,
  type EffectLine,
  type LayoutEffect,
  type LayoutEffectKind,
} from './layout-effects';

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

/** A thing in the picture, for asking whether an effect stands before it. */
interface WatchedBox extends EffectBox {
  id: string;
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
/** This much of somebody behind an effect is somebody hidden. */
const HIDDEN_SHARE = 0.7;
/** Two colours nearer than this, in steps of 255, are one colour in a clip. */
const ONE_COLOUR = 55;
const MOST_NAMED = 3;

const round1 = (value: number): number => Math.round(value * 10) / 10;
const round2 = (value: number): number => Math.round(value * 100) / 100;

/** The rectangle a box has in the picture, not cut to it. Null for one behind the camera. */
function rectOf(box: EffectBox, project: (point: V3) => Projected): Rect | null {
  const rect: Rect = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity, depth: project(box).depth };
  const halfDepth = box.halfDepth ?? box.halfWidth;
  let behind = 0;
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const point = project({ x: box.x + sx * box.halfWidth, y: box.y + sy * box.halfHeight, z: box.z + sz * halfDepth });
        if (point.depth < NEAR_M) {
          behind++;
          continue;
        }
        rect.left = Math.min(rect.left, point.x);
        rect.right = Math.max(rect.right, point.x);
        rect.top = Math.min(rect.top, point.y);
        rect.bottom = Math.max(rect.bottom, point.y);
      }
    }
  }
  if (behind === 8) return null;
  // Some of it is beside or behind the lens: it runs off every side it could.
  return behind > 0 ? { left: Math.min(rect.left, 0), right: Math.max(rect.right, 1), top: Math.min(rect.top, 0), bottom: Math.max(rect.bottom, 1), depth: Math.max(rect.depth, NEAR_M) } : rect;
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

interface Seen {
  plays: number;
  inFrame: number;
  /** Moments it would play and the one it is on is not there. */
  hostAway: number;
  most: number;
  at: { x: number; y: number } | null;
}

export class EffectWatch {
  private readonly seen = new Map<string, Seen>();
  /** By effect and subject: moments both were in the picture, moments it hid them, and the first. */
  private readonly hides = new Map<string, { effect: LayoutEffect; subjectId: string; both: number; hidden: number; from: number }>();
  private readonly inFog = new Map<string, { both: number; lost: number; from: number; metres: number }>();

  constructor(
    private readonly effects: readonly LayoutEffect[],
    private readonly duration: number,
    /** Those that were put on a blow which no longer lands (`effectsOffTheirBlow`). */
    private readonly astray: readonly LayoutEffect[] = [],
  ) {
    for (const effect of effects) this.seen.set(effect.id, { plays: 0, inFrame: 0, hostAway: 0, most: 0, at: null });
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
      if (effectKind(effect.kind).clear) continue;
      for (const subject of subjects) {
        if (effectFollows(effect) === subject.id) continue;
        const theirs = rectOfSubject(subject);
        if (!theirs) continue;
        const key = `${effect.id}|${subject.id}`;
        const pair = this.hides.get(key) ?? { effect, subjectId: subject.id, both: 0, hidden: 0, from: t };
        pair.both++;
        const room = (theirs.right - theirs.left) * (theirs.bottom - theirs.top);
        if (rect.depth < theirs.depth && shared(rect, theirs) >= room * HIDDEN_SHARE) {
          if (pair.hidden === 0) pair.from = t;
          pair.hidden++;
        }
        this.hides.set(key, pair);
      }
    }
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

  /** The effects that play in this shot, the first to start first. */
  report(): LayoutShotEffect[] {
    return this.effects
      .filter((effect) => effect.start < this.duration)
      .map((effect) => {
        const seen = this.seen.get(effect.id)!;
        return {
          id: effect.id,
          kind: effect.kind,
          family: effectFamily(effect),
          fromS: round2(effect.start),
          toS: round2(Math.min(this.duration, effect.length === undefined ? this.duration : effect.start + effect.length)),
          sizeM: effect.size ?? null,
          on: effectFollows(effect),
          ...(effectReaches(effect) !== null ? { to: effectReaches(effect)! } : {}),
          inFrameShare: seen.plays > 0 ? round2(seen.inFrame / seen.plays) : 0,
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
      }
    }
    for (const { effect, subjectId, both, hidden, from } of this.hides.values()) {
      if (hidden * 2 < both || hidden === 0) continue;
      found.push({
        kind: 'effect_hides_subject',
        severity: 'warning',
        message: `${called(effect)} hides ${nameOf(subjectId)} for most of the time both are there, from ${round1(from)}s: move one of them or make it smaller`,
        entityIds: [subjectId],
        t: round2(from),
      });
    }
    if (this.astray.length > 0) {
      const [first] = this.astray;
      found.push({
        kind: 'effect_off_blow',
        severity: 'warning',
        message: `${called(first!)} was put on a blow of ${nameOf(first!.blow!.by)} at ${round2(first!.start)}s, and none of theirs lands then now${this.astray.length > 1 ? ` (and ${this.astray.length - 1} more like it)` : ''}: send set_effect with onBlow again`,
        entityIds: [first!.blow!.by],
        t: round2(first!.start),
      });
    }
    const lost = [...this.inFog].filter(([, entry]) => entry.lost > 0 && entry.lost * 2 >= entry.both);
    if (lost.length > 0) {
      const said = lost.slice(0, MOST_NAMED).map(([id, { metres, from }]) => `${nameOf(id)}, ${Math.round(metres)} m away, from ${round1(from)}s`);
      found.push({
        kind: 'fog_hides_subject',
        severity: 'warning',
        message: `the fog leaves nothing to see of ${said.join('; ')}${lost.length > said.length ? `; and ${lost.length - said.length} more` : ''}: lower its strength or bring the camera nearer`,
        entityIds: lost.map(([id]) => id),
        t: round2(lost[0]![1].from),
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
  return [
    { name: 'EFFECTS', says: effectsSaid(effects, TOLD), ...(effects.length > TOLD ? { whole: effectsSaid(effects, Infinity) } : {}) },
    { name: 'EFFECT_COLOURS', says: `${effectColours(effects)} in the clip. Say so in the prompt.` },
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

/** That sentence for one shot of a layout. '' where no effect plays in it. */
export function shotEffectPromptWords(doc: LayoutDoc, shotId: string): string {
  const scene = doc.scenes.find((candidate) => candidate.shots.some((shot) => shot.id === shotId));
  const shot = scene?.shots.find((candidate) => candidate.id === shotId);
  if (!scene?.effects || !shot) return '';
  return effectPromptWords(scene.effects.filter((effect) => effect.start < shot.duration).map((effect) => ({ kind: effect.kind, family: effectFamily(effect) })));
}
