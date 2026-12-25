/**
 * The blows of a scene's fights, for putting an effect on one: when each arrives, who strikes whom,
 * and the point where the fist or the foot ends.
 *
 * An effect on a blow stores its own time and place, as every effect does, so that whatever draws
 * or reads it needs no fight. What ties it to the blow is that each batch of operations puts it
 * back on that blow (`BlowTies`), whichever operation moved it: a beat sent at another time, one put
 * in before it, or the fighters taken somewhere else.
 */

import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import type { EntityState, V3 } from '@/vendor/blockout/engine/types';

import type { LayoutScene } from './layout-doc-limits';
import { effectKind, type LayoutEffect } from './layout-effects';
import { BLOW_REACHES_M, blowMissesBy, standingPoints, strikingEnd, type FightHit, type PosedFighter } from './layout-fight';
import { fightMove } from './layout-fight-moves';
import { hasMannequinRig, mannequinRig } from './layout-mannequin';

export interface SceneBlow extends FightHit {
  /** Seconds from the start of the shot: the moment of contact. */
  atS: number;
  by: string;
}

/** Every blow of a scene, the first first. */
export function sceneBlows(scene: Pick<LayoutScene, 'blocking'>): SceneBlow[] {
  const blows = scene.blocking.flatMap((take) =>
    take.tracks.flatMap((track) => track.marks.flatMap((mark): SceneBlow[] => (mark.hit ? [{ ...mark.hit, atS: mark.time, by: track.entityId }] : []))),
  );
  return blows.sort((a, b) => a.atS - b.atS);
}

const millimetres = (value: number): number => Math.round(value * 1000) / 1000;

/** Two people as they stand when a blow arrives. */
interface Meeting {
  by: PosedFighter;
  on: PosedFighter;
}

/** Reads the blows of one scene as it is now: whether each lands, and where. */
export class BlowReader {
  private readonly evaluator: ShotEvaluator | null;

  constructor(private readonly scene: LayoutScene) {
    const shot = scene.shots[0];
    this.evaluator = shot ? new ShotEvaluator(scene, shot) : null;
  }

  private meeting(blow: SceneBlow): Meeting | null {
    const states = this.evaluator?.evaluate(blow.atS).entities;
    const posed = (id: string): PosedFighter | null => {
      const entity = this.scene.entities.find((one) => one.id === id);
      const state: EntityState | undefined = states?.find((one) => one.entityId === id);
      if (!entity || !state || !hasMannequinRig(entity.assetId)) return null;
      return { rig: mannequinRig(entity.assetId), stand: { ...state.position, heading: state.heading, scale: entity.transform.scale }, joints: state.joints ?? {} };
    };
    const [by, on] = [posed(blow.by), posed(blow.on)];
    return by && on ? { by, on } : null;
  }

  /** Whether it strikes anything: not one that is dodged or ducked, nor one the shot report says misses. A blocked one does. */
  lands(blow: SceneBlow): boolean {
    if (blow.outcome === 'dodged' || blow.outcome === 'ducked') return false;
    const meeting = this.meeting(blow);
    return meeting !== null && blowMissesBy(meeting.by, meeting.on, blow) <= BLOW_REACHES_M * meeting.on.stand.scale;
  }

  /** Where the limb that strikes ends or, with `ground`, under the feet of the one struck, for a ring or dust. */
  place(blow: SceneBlow, ground = false): V3 | null {
    const meeting = this.meeting(blow);
    if (!meeting) return null;
    const { by, on } = meeting;
    const at = ground ? on.stand : strikingEnd(standingPoints(by.rig, by.stand, by.joints), fightMove(blow.move));
    return { x: millimetres(at.x), y: millimetres(at.y), z: millimetres(at.z) };
  }
}

/** The blows of a scene that land, or of one of its fighters: what an effect can be put on. */
export function landedBlows(scene: LayoutScene, by?: string): SceneBlow[] {
  const reader = new BlowReader(scene);
  return sceneBlows(scene).filter((blow) => (by === undefined || blow.by === by) && reader.lands(blow));
}

/** Whether an effect of this kind goes on the ground under a blow, and not where it strikes. */
export const blowGround = (effect: Pick<LayoutEffect, 'kind'>): boolean => effectKind(effect.kind).part === 'feet';

/** Times nearer than this are one. */
const SAME_S = 0.001;

/** The blow an effect is on, or null for one on none. */
export const blowOf = (effect: Pick<LayoutEffect, 'start' | 'blow'>, blows: readonly SceneBlow[]): SceneBlow | null =>
  (effect.blow && blows.find((blow) => blow.by === effect.blow!.by && Math.abs(blow.atS - effect.start) <= SAME_S)) || null;

/** What it costs to leave a blow without a partner: more than any pairs can be apart in time. */
const ALONE = 1e5;

/**
 * Which blow of a fighter one of their earlier blows has become, in a fight that was sent again. The
 * two lists are laid side by side, in order: as many pairs as can be of the same move at the same
 * person, and of those that would do as well the nearest in time. A blow without a partner is the
 * one with its number, if there are as many as before: its move was changed.
 */
export function sameBlow(before: readonly SceneBlow[], after: readonly SceneBlow[], blow: SceneBlow): SceneBlow | null {
  const pair = (i: number, j: number): number => {
    const [a, b] = [before[i]!, after[j]!];
    return a.move === b.move && a.on === b.on ? Math.abs(a.atS - b.atS) + cost[i + 1]![j + 1]! : Infinity;
  };
  const cost = Array.from({ length: before.length + 1 }, (_, i) => Array.from({ length: after.length + 1 }, (__, j) => (before.length - i + after.length - j) * ALONE));
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) cost[i]![j] = Math.min(pair(i, j), ALONE + cost[i + 1]![j]!, ALONE + cost[i]![j + 1]!);
  }
  const at = before.indexOf(blow);
  for (let i = 0, j = 0; i <= at && j < after.length; ) {
    if (cost[i]![j] === pair(i, j)) {
      if (i === at) return after[j]!;
      i++;
      j++;
    } else if (cost[i]![j] === ALONE + cost[i + 1]![j]!) i++;
    else j++;
  }
  return before.length === after.length ? (after[at] ?? null) : null;
}

/** The effects that were put on a blow which is no longer there, or no longer lands. */
export function effectsOffTheirBlow(scene: LayoutScene): LayoutEffect[] {
  const tied = (scene.effects ?? []).filter((effect) => effect.blow);
  if (tied.length === 0) return tied;
  const blows = sceneBlows(scene);
  const reader = new BlowReader(scene);
  return tied.filter((effect) => {
    const blow = blowOf(effect, blows);
    return !blow || !reader.lands(blow);
  });
}

/**
 * Keeps the effects that are on a blow on it while a batch changes the fights: `before` ahead of an
 * operation and `after` behind it follow each blow to the time it has now, and `settle` at the end
 * of the batch puts each effect where its blow ends. An effect whose blow is gone stays where it
 * was, and the shot report says so.
 */
export class BlowTies {
  private held: { scene: LayoutScene; blows: SceneBlow[]; ties: { effectId: string; blow: SceneBlow }[] }[] = [];

  before(scenes: readonly LayoutScene[]): void {
    this.held = scenes.flatMap((scene) => {
      if (!scene.effects?.some((effect) => effect.blow)) return [];
      const blows = sceneBlows(scene);
      const ties = scene.effects.flatMap((effect) => {
        const blow = blowOf(effect, blows);
        return blow ? [{ effectId: effect.id, blow }] : [];
      });
      return ties.length > 0 ? [{ scene, blows, ties }] : [];
    });
  }

  after(): void {
    for (const { scene, blows, ties } of this.held) {
      const now = sceneBlows(scene);
      for (const { effectId, blow } of ties) {
        const effect = scene.effects?.find((one) => one.id === effectId);
        // The operation itself may have taken it off, or put it on another.
        if (effect?.blow?.by !== blow.by || Math.abs(effect.start - blow.atS) > SAME_S) continue;
        const own = (all: readonly SceneBlow[]) => all.filter((one) => one.by === blow.by);
        const meant = sameBlow(own(blows), own(now), blow);
        if (meant) effect.start = meant.atS;
      }
    }
    this.held = [];
  }

  static settle(scenes: readonly LayoutScene[]): void {
    for (const scene of scenes) {
      const tied = (scene.effects ?? []).filter((effect) => effect.blow);
      if (tied.length === 0) continue;
      const blows = sceneBlows(scene);
      const reader = new BlowReader(scene);
      for (const effect of tied) {
        const blow = blowOf(effect, blows);
        const place = blow && reader.place(blow, blowGround(effect));
        if (place) effect.at = place;
      }
    }
  }
}
