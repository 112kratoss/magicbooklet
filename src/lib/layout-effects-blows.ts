/**
 * The blows of a scene's fights, for putting an effect on one: when each arrives, who strikes whom,
 * and the point where the fist or the foot ends.
 *
 * An effect on a blow stores its own time and place, as every effect does, so that whatever draws
 * or reads it needs no fight. What ties it to the blow is that each batch of operations puts it
 * back on that blow (`BlowTies`), whichever operation moved it: a beat sent at another time, one put
 * in before it, or the fighters taken somewhere else. The blow is known by who strikes whom with
 * what. When it is there no more, or is dodged, the effect goes with it, and the batch says so.
 */

import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import type { Entity, EntityState, V3 } from '@/vendor/blockout/engine/types';

import type { LayoutScene } from './layout-doc-limits';
import { effectKind, type LayoutEffect } from './layout-effects';
import { standingPoints, strikingEnd, type FightHit, type PosedFighter } from './layout-fight';
import { fightMove } from './layout-fight-moves';
import { blowFallsShort } from './layout-fight-reach';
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

  private readonly entityOf = (id: string): Entity | undefined => this.scene.entities.find((one) => one.id === id);

  private statesAt(blow: SceneBlow): (id: string) => EntityState | undefined {
    const states = this.evaluator?.evaluate(blow.atS).entities;
    return (id) => states?.find((one) => one.entityId === id);
  }

  private meeting(blow: SceneBlow, stateOf = this.statesAt(blow)): Meeting | null {
    const posed = (id: string): PosedFighter | null => {
      const [entity, state] = [this.entityOf(id), stateOf(id)];
      if (!entity || !state || !hasMannequinRig(entity.assetId)) return null;
      return { rig: mannequinRig(entity.assetId), stand: { ...state.position, heading: state.heading, scale: entity.transform.scale }, joints: state.joints ?? {} };
    };
    const [by, on] = [posed(blow.by), posed(blow.on)];
    return by && on ? { by, on } : null;
  }

  /** Whether it strikes anything: not one that is dodged or ducked, nor one the shot report says misses. A blocked one does. */
  lands(blow: SceneBlow): boolean {
    if (isDodged(blow)) return false;
    const stateOf = this.statesAt(blow);
    return this.meeting(blow, stateOf) !== null && blowFallsShort(blow, this.entityOf, stateOf) === null;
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

/** Whether an effect of this kind can be on a blow: not weather, not one that is drawn round somebody, nor one that has to go somewhere. */
export const goesOnBlows = (kind: LayoutEffect['kind']): boolean => {
  const { weather, onSomebody, to } = effectKind(kind);
  return !weather && !onSomebody && to !== 'must';
};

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
 * person, and of those that would do as well the nearest in time. Of blows that changed places some
 * are left over, and each of those takes the nearest that is. A blow without a partner is gone:
 * another move, or the same at somebody else, is another blow.
 */
export function sameBlow(before: readonly SceneBlow[], after: readonly SceneBlow[], blow: SceneBlow): SceneBlow | null {
  const apart = (i: number, j: number): number => (before[i]!.move === after[j]!.move && before[i]!.on === after[j]!.on ? Math.abs(before[i]!.atS - after[j]!.atS) : Infinity);
  const pair = (i: number, j: number): number => apart(i, j) + cost[i + 1]![j + 1]!;
  const cost = Array.from({ length: before.length + 1 }, (_, i) => Array.from({ length: after.length + 1 }, (__, j) => (before.length - i + after.length - j) * ALONE));
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) cost[i]![j] = Math.min(pair(i, j), ALONE + cost[i + 1]![j]!, ALONE + cost[i]![j + 1]!);
  }
  const partner = new Map<number, number>();
  for (let i = 0, j = 0; i < before.length && j < after.length; ) {
    if (cost[i]![j] === pair(i, j)) partner.set(i++, j++);
    else if (cost[i]![j] === ALONE + cost[i + 1]![j]!) i++;
    else j++;
  }
  const taken = new Set(partner.values());
  for (const i of before.keys()) {
    if (partner.has(i)) continue;
    const [nearest] = [...after.keys()].filter((j) => !taken.has(j) && apart(i, j) < Infinity).sort((a, b) => apart(i, a) - apart(i, b));
    if (nearest === undefined) continue;
    partner.set(i, nearest);
    taken.add(nearest);
  }
  return after[partner.get(before.indexOf(blow)) ?? -1] ?? null;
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

/** What became of an effect that was on a blow, for the answer to the batch that did it. */
export interface FollowedBlow {
  /** The operation that did it. */
  index: number;
  effectId: string;
  gone: boolean;
  /** `hit (impact_flash) moved with its blow to 3s`. */
  words: string;
}

interface Tie {
  scene: LayoutScene;
  /** All the fighter's blows, as they were when this one was last there. */
  own: SceneBlow[];
  blow: SceneBlow;
  /** Not there after the last operation. A later one of the batch may still put it back, as one that clears a fight and sets it again does. */
  lost: boolean;
  /** The operation that last changed it. */
  index: number;
  /** The effect as it was before the batch. */
  was: Pick<LayoutEffect, 'start' | 'at'>;
}

/** Nearer than this to where it was, metres, an effect has not moved. */
const STILL_M = 0.005;
const isDodged = ({ outcome }: Pick<SceneBlow, 'outcome'>): boolean => outcome === 'dodged' || outcome === 'ducked';

/**
 * Keeps the effects that are on a blow on it while a batch changes the fights: `before` ahead of an
 * operation and `after` behind it follow each blow to the time it has now, and `settle` at the end
 * of the batch puts each effect where its blow ends, and takes away those whose blow is gone or
 * dodged. One whose blow falls short, since only one of the two was moved, stays where it was: the
 * blow is still meant, and the shot report says that it misses.
 *
 * Effects are known by the object: one that an operation wrote anew is what that operation made it.
 */
export class BlowTies {
  private readonly ties = new Map<LayoutEffect, Tie>();
  private last = 0;

  before(scenes: readonly LayoutScene[]): void {
    for (const scene of scenes) {
      if (!scene.effects?.some((effect) => effect.blow)) continue;
      const blows = sceneBlows(scene);
      for (const effect of scene.effects) {
        const tie = this.ties.get(effect);
        const blow = tie?.lost ? null : blowOf(effect, blows);
        if (blow) this.ties.set(effect, { scene, own: blows.filter((one) => one.by === blow.by), blow, lost: false, index: tie?.index ?? 0, was: tie?.was ?? { start: effect.start, at: effect.at } });
      }
    }
  }

  after(index: number): void {
    this.last = index;
    for (const [effect, tie] of this.ties) {
      if (!tie.scene.effects?.includes(effect)) {
        this.ties.delete(effect);
        continue;
      }
      const own = sceneBlows(tie.scene).filter((one) => one.by === tie.blow.by);
      const meant = sameBlow(tie.own, own, tie.blow);
      if (!meant) {
        if (!tie.lost) Object.assign(tie, { lost: true, index });
        continue;
      }
      if (tie.lost || meant.atS !== tie.blow.atS || meant.outcome !== tie.blow.outcome) tie.index = index;
      Object.assign(tie, { own, blow: meant, lost: false });
      effect.start = meant.atS;
    }
  }

  settle(scenes: readonly LayoutScene[]): FollowedBlow[] {
    const found: FollowedBlow[] = [];
    for (const scene of scenes) {
      const tied = (scene.effects ?? []).filter((effect) => effect.blow);
      if (tied.length === 0) continue;
      const blows = sceneBlows(scene);
      const reader = new BlowReader(scene);
      for (const effect of tied) {
        const tie = this.ties.get(effect);
        const called = `${effect.id} (${effect.kind})`;
        if (tie && (tie.lost || isDodged(tie.blow))) {
          found.push({ index: tie.index, effectId: effect.id, gone: true, words: `${called} went with the blow it was on, which is ${tie.lost ? 'there no more' : 'dodged now'}` });
          continue;
        }
        const blow = blowOf(effect, blows);
        const place = blow && reader.lands(blow) ? reader.place(blow, blowGround(effect)) : null;
        if (place) effect.at = place;
        if (!tie) continue;
        const later = Math.abs(effect.start - tie.was.start) > SAME_S;
        const [from, to] = [tie.was.at as V3, effect.at as V3];
        if (later || Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z) > STILL_M) {
          found.push({ index: later ? tie.index : this.last, effectId: effect.id, gone: false, words: `${called} moved with its blow${later ? ` to ${Math.round(effect.start * 100) / 100}s` : ''}` });
        }
      }
      const gone = new Set(found.filter((one) => one.gone).map((one) => one.effectId));
      const kept = scene.effects!.filter((effect) => !gone.has(effect.id));
      if (kept.length > 0) scene.effects = kept;
      else delete scene.effects;
    }
    return found;
  }
}
