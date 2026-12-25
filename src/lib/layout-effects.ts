/**
 * Effects of a layout: fire, smoke, an explosion, snow, fog. What each is, when it plays, where it
 * is and how much room it takes, worked out from the document alone.
 *
 * An effect is not an entity. It stands in a list of its own on the scene (`LayoutScene.effects`),
 * so it takes none of the places for people and things, no label paints it, and nothing that
 * rewrites somebody's marks can lose it. Like marks it belongs to the scene's time, which every
 * shot of the scene shares.
 *
 * Nothing here draws. The drawing (layout-effects-view.ts), the shot report, and whatever makes a
 * picture without a browser all ask `effectBoundsAt` where an effect is, so they cannot disagree.
 */

import { assetSpec, entityHeight } from '@/vendor/blockout/engine/assets';
import type { Entity, EntityState, V3 } from '@/vendor/blockout/engine/types';

import { isSizedThing, layoutEntityBox } from './layout-entity-size';
import { add, bodyPoints, crownOf, hasMannequinRig, mix, stagedBody, sub, times, toScene, v3, type BodyPoints } from './layout-mannequin';
import { presenceAt, type LayoutPresenceSpan } from './layout-presence';

/** One colour a family, the same in the studio and in the clip: what lets a prompt say "the orange is fire". */
export const EFFECT_FAMILIES = {
  hot: { colour: '#ff7414', word: 'bright orange' },
  air: { colour: '#ffffff', word: 'white' },
  energy: { colour: '#17d8ff', word: 'bright cyan' },
  earth: { colour: '#8b5e34', word: 'brown' },
} as const;
/** Fog is a shade under the white of its family, or snow and smoke in it would not be seen. */
export const FOG_COLOUR = '#dde2e9';
export type EffectFamily = keyof typeof EFFECT_FAMILIES;

export interface EffectKindSpec {
  id: string;
  name: string;
  family: EffectFamily;
  /** The colours it may have in place of its own: a fireball is a projectile of the hot family. */
  families?: readonly EffectFamily[];
  /** What it is to a reader of the picture: "orange = fire or explosion". */
  noun: string;
  does: string;
  /** Weather is all round the camera and has no place and no size. */
  weather: boolean;
  /** What `size` measures, metres, and what it is when nobody says. 0 for weather. */
  sizeIs: 'height' | 'width' | 'thickness' | null;
  size: number;
  /** Seconds it lasts when nobody says; null runs to the end of the shot. */
  length: number | null;
  /** It is over in its own time, so it always has a length: a burst, or a thing that flies and arrives. */
  bursts?: true;
  /** Whether it goes to a second place: it must, or it may. */
  to?: 'must' | 'may';
  /** Where on somebody it is when nobody says. */
  part: EffectPart;
  /** It has to be on somebody: it is drawn round them, or behind them as they go. */
  onSomebody?: true;
  /** It never counts as hiding somebody: a line, a ring that lies flat, a flash, an aura that stands behind. */
  clear?: true;
  /** The most bits it is drawn with, at full strength. */
  particles: number;
}

export const EFFECT_PARTS = ['feet', 'middle', 'head', 'front'] as const;
export type EffectPart = (typeof EFFECT_PARTS)[number];

const POWER = ['energy', 'hot'] as const;

export const EFFECT_KINDS = [
  { id: 'fire', name: 'Fire', family: 'hot', noun: 'fire', does: 'flames that burn where they stand', weather: false, sizeIs: 'height', size: 1.5, length: null, part: 'feet', particles: 80 },
  { id: 'smoke', name: 'Smoke', family: 'air', noun: 'smoke', does: 'a column that rises and leans with the wind', weather: false, sizeIs: 'height', size: 5, length: null, part: 'feet', particles: 60 },
  { id: 'explosion', name: 'Explosion', family: 'hot', noun: 'an explosion', does: 'a ball of fire that bursts, throws pieces out and leaves smoke', weather: false, sizeIs: 'width', size: 5, length: 2, bursts: true, part: 'feet', particles: 110 },
  { id: 'snow', name: 'Snow', family: 'air', noun: 'snow', does: 'falling snow all round the camera; at full strength a gale drives it sideways', weather: true, sizeIs: null, size: 0, length: null, part: 'feet', particles: 6000 },
  { id: 'fog', name: 'Fog', family: 'air', noun: 'fog', does: 'white that hides what is far, and near things too at full strength; with snow it is a blizzard. Unlike the fog of set_environment it is in the clip', weather: true, sizeIs: null, size: 0, length: null, part: 'feet', particles: 0 },
  { id: 'beam', name: 'Beam', family: 'energy', families: POWER, noun: 'a beam of energy', does: 'a straight beam from one place to another, held for its length', weather: false, sizeIs: 'thickness', size: 0.3, length: 1, to: 'must', part: 'front', clear: true, particles: 30 },
  { id: 'projectile', name: 'Projectile', family: 'energy', families: POWER, noun: 'a shot in flight', does: 'a ball with a tail that flies from one place to another and arrives as its length ends; hot is a fireball or a rocket', weather: false, sizeIs: 'width', size: 0.4, length: 0.5, bursts: true, to: 'must', part: 'front', clear: true, particles: 20 },
  { id: 'muzzle_flash', name: 'Muzzle flash', family: 'hot', families: ['hot', 'energy'], noun: 'a muzzle flash', does: 'the flash of a gun, pointing at to or the way its holder faces', weather: false, sizeIs: 'width', size: 0.6, length: 0.12, bursts: true, to: 'may', part: 'front', clear: true, particles: 14 },
  { id: 'impact_flash', name: 'Impact flash', family: 'hot', families: ['hot', 'energy'], noun: 'the flash of a hit', does: 'a star of spikes and sparks where a blow or a shot lands', weather: false, sizeIs: 'width', size: 1, length: 0.3, bursts: true, part: 'middle', clear: true, particles: 34 },
  { id: 'shockwave', name: 'Shockwave', family: 'energy', families: ['energy', 'hot', 'air'], noun: 'a shockwave', does: 'a ring that runs out along the ground and thins away', weather: false, sizeIs: 'width', size: 8, length: 0.8, bursts: true, part: 'feet', clear: true, particles: 48 },
  { id: 'dust', name: 'Dust', family: 'earth', noun: 'dust', does: 'a low cloud kicked up, that spreads and settles', weather: false, sizeIs: 'width', size: 3, length: 2.5, bursts: true, part: 'feet', particles: 60 },
  { id: 'aura', name: 'Aura', family: 'energy', families: POWER, noun: 'an aura', does: 'tongues of power that rise behind somebody and outline them', weather: false, sizeIs: 'height', size: 2.2, length: null, part: 'feet', onSomebody: true, clear: true, particles: 90 },
  { id: 'trail', name: 'Trail', family: 'energy', families: ['energy', 'hot', 'earth', 'air'], noun: 'a trail', does: 'a streak left behind somebody as they move; of the earth family it is the dust behind a car', weather: false, sizeIs: 'width', size: 0.5, length: null, part: 'middle', onSomebody: true, clear: true, particles: 70 },
  { id: 'lightning', name: 'Lightning', family: 'energy', noun: 'lightning', does: 'a forked bolt that flickers, from the sky to its place, or from its place to another', weather: false, sizeIs: 'thickness', size: 0.2, length: 0.6, bursts: true, to: 'may', part: 'feet', clear: true, particles: 40 },
  { id: 'rain', name: 'Rain', family: 'air', noun: 'rain', does: 'falling rain all round the camera; at full strength a downpour the wind drives', weather: true, sizeIs: null, size: 0, length: null, part: 'feet', particles: 7000 },
] as const satisfies readonly EffectKindSpec[];

export type LayoutEffectKind = (typeof EFFECT_KINDS)[number]['id'];
export const EFFECT_KIND_IDS = EFFECT_KINDS.map((kind) => kind.id) as LayoutEffectKind[];
const KINDS = new Map<string, EffectKindSpec>(EFFECT_KINDS.map((kind) => [kind.id, kind]));
export const effectKind = (id: LayoutEffectKind): EffectKindSpec => KINDS.get(id)!;

const SIZE_WORDS = { height: 'high', width: 'wide', thickness: 'thick' } as const;
/** Every kind with the size and the length it has when nobody says: `fire 1.5 m high; explosion 5 m wide, 2 s`. */
export const effectSizes = (): string =>
  `usual sizes and lengths: ${EFFECT_KINDS.map((kind: EffectKindSpec) => `${kind.id}${kind.sizeIs ? ` ${kind.size} m ${SIZE_WORDS[kind.sizeIs]}` : ''}${kind.length === null ? '' : `, ${kind.length} s`}`).join('; ')}`;

/** The most bits all the effects of a scene are drawn with at one moment; over it, each gives up the same share. */
export const SCENE_PARTICLES = { puffs: 1200, flakes: 9000, rods: 1200 } as const;

/** Where an effect is: a point of the scene, or somebody, whom it then follows. */
export type LayoutEffectAnchor = V3 | { entityId: string; part: EffectPart };

export interface LayoutEffect {
  id: string;
  kind: LayoutEffectKind;
  /** Weather has none. */
  at?: LayoutEffectAnchor;
  /** Where it goes, for a kind that goes somewhere. */
  to?: LayoutEffectAnchor;
  /** Seconds from the start of the shot. */
  start: number;
  /** Seconds it lasts; left out, to the end of the shot. */
  length?: number;
  /** Metres: the height of a fire or of smoke, the width of an explosion. Weather has none. */
  size?: number;
  /** 0 to 1: how much of it. */
  strength: number;
  seed: number;
  /** A family that is not its kind's own. */
  family?: EffectFamily;
  /**
   * The fighter whose blow it is on, the one that arrives at `start`. The operations keep `start` and
   * `at` on that blow as the fight is changed (layout-effects-blows.ts), so whoever reads an effect
   * needs neither the fight nor this.
   */
  blow?: { by: string };
}

export const effectFamily = (effect: Pick<LayoutEffect, 'kind' | 'family'>): EffectFamily => effect.family ?? effectKind(effect.kind).family;
export const effectFamilies = (kind: LayoutEffectKind): readonly EffectFamily[] => effectKind(kind).families ?? [effectKind(kind).family];

const followedBy = (anchor: LayoutEffectAnchor | undefined): string | null => (anchor && 'entityId' in anchor ? anchor.entityId : null);
/** Whom it is on, or null. */
export const effectFollows = (effect: Pick<LayoutEffect, 'at'>): string | null => followedBy(effect.at);
/** Whom it goes to, or null. */
export const effectReaches = (effect: Pick<LayoutEffect, 'to'>): string | null => followedBy(effect.to);

/* ---------------------------------------- when ---------------------------------------- */

/** Seconds a fire, snow or fog takes to come and to go, where it starts after 0 s or ends before the shot does. */
const RAMP: Record<LayoutEffectKind, { up: number; down: number }> = {
  fire: { up: 0.4, down: 0.5 },
  smoke: { up: 0, down: 0.8 },
  explosion: { up: 0, down: 0 },
  snow: { up: 1, down: 1 },
  fog: { up: 1.5, down: 1.5 },
  beam: { up: 0, down: 0.12 },
  projectile: { up: 0, down: 0 },
  muzzle_flash: { up: 0, down: 0 },
  impact_flash: { up: 0, down: 0 },
  shockwave: { up: 0, down: 0 },
  dust: { up: 0, down: 0 },
  aura: { up: 0.35, down: 0.4 },
  trail: { up: 0, down: 0.2 },
  lightning: { up: 0, down: 0 },
  rain: { up: 1, down: 1 },
};

export interface EffectMoment {
  playing: boolean;
  /** Seconds since it began. */
  age: number;
  /** 0 to 1 of its length; 0 for one that runs to the end. */
  through: number;
  /** 0 to 1: how far it has come in, or has left to go. */
  level: number;
}

const QUIET: EffectMoment = { playing: false, age: 0, through: 0, level: 0 };

/**
 * An effect at t. One that starts at 0 s is under way when the shot opens, and one with no length
 * is still going when it ends: a fire that was burning, snow that was falling.
 */
export function effectMoment(effect: Pick<LayoutEffect, 'kind' | 'start' | 'length'>, t: number): EffectMoment {
  const age = t - effect.start;
  if (age < 0 || (effect.length !== undefined && age >= effect.length)) return QUIET;
  const most = effect.length === undefined ? Infinity : effect.length / 3;
  const up = effect.start > 0 ? Math.min(RAMP[effect.kind].up, most) : 0;
  const down = effect.length !== undefined ? Math.min(RAMP[effect.kind].down, most) : 0;
  const coming = up > 0 ? Math.min(1, age / up) : 1;
  const going = down > 0 ? Math.min(1, (effect.length! - age) / down) : 1;
  return { playing: true, age, through: effect.length ? age / effect.length : 0, level: Math.min(coming, going) };
}

/* ---------------------------------------- where ---------------------------------------- */

/** Where somebody is at the moment asked about, as the caller has worked it out. */
export interface EffectHost {
  entity: Pick<Entity, 'assetId' | 'transform' | 'params'> & { presence?: LayoutPresenceSpan[] };
  position: V3;
  /** Which way they are turned, radians as the engine has it. Left out, the way they were placed. */
  heading?: number;
  /** How they hold themselves then. Asked only for an effect on a part of a body; left out, they stand. */
  posed?: () => Pick<EntityState, 'gait' | 'joints'> | null;
}

/**
 * Where somebody is now or, with `at`, at another time of the scene. A caller that only knows now
 * may leave `at` alone: a trail then has nothing behind it, and all else is right.
 */
export type EffectHosts = (entityId: string, at?: number) => EffectHost | null;

const PART_HEIGHT: Record<EffectPart, number> = { feet: 0, middle: 0.5, head: 0.92, front: 0.74 };

const facingOf = (host: EffectHost): V3 => {
  const heading = host.heading ?? host.entity.transform.rotationY;
  return { x: -Math.sin(heading), y: 0, z: -Math.cos(heading) };
};

/** How far in front of somebody their hands are, or the end of a car. */
function frontOf({ entity }: EffectHost, height: number): number {
  const spec = assetSpec(entity.assetId);
  if (spec.category === 'people') return height * 0.34;
  // A shape of its own size and a built thing end where they were made to; it is what faces -z.
  return isSizedThing(entity) ? Math.max(0, -layoutEntityBox(entity).min.z) : spec.footprint * entity.transform.scale;
}

const cross = (a: V3, b: V3): V3 => v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const unitOf = (way: V3): V3 => times(way, 1 / (Math.hypot(way.x, way.y, way.z) || 1));
/** The part of a body, where the pose has it: a head is by the ground when its owner lies there. */
const ON_BODY: Record<Exclude<EffectPart, 'feet'>, (body: BodyPoints, tall: number) => V3> = {
  middle: ({ pelvis, chest }) => mix(pelvis, chest, 0.1),
  head: ({ head }) => head,
  // Before the chest, the way the chest faces.
  front: ({ pelvis, chest, shoulder }, tall) => add(chest, times(unitOf(cross(sub(chest, pelvis), sub(shoulder.R, shoulder.L))), 0.34 * tall)),
};

function placeOnBody(host: EffectHost, part: EffectPart): V3 | null {
  const { assetId, transform } = host.entity;
  const state = part !== 'feet' && hasMannequinRig(assetId) ? host.posed?.() : null;
  if (part === 'feet' || !state) return null;
  const { rig, joints, stand } = stagedBody({ assetId, transform }, { ...state, position: host.position, heading: host.heading ?? transform.rotationY });
  return toScene(stand, ON_BODY[part](bodyPoints(rig, joints), assetSpec(assetId).height));
}

/** The point an effect is at, or null for weather, and where it follows somebody who is not in the scene. */
export function effectPlace(anchor: LayoutEffectAnchor | undefined, hostOf: EffectHosts, at?: number): V3 | null {
  if (!anchor) return null;
  if (!('entityId' in anchor)) return anchor;
  const host = hostOf(anchor.entityId, at);
  if (!host) return null;
  const onBody = placeOnBody(host, anchor.part);
  if (onBody) return onBody;
  // Somebody nobody gives a pose of is as tall as they are drawn, which is over their catalogue height.
  const { assetId, transform, params } = host.entity;
  const height = hasMannequinRig(assetId) ? crownOf(assetId) * transform.scale : entityHeight(assetId, transform.scale, params);
  const place = { x: host.position.x, y: host.position.y + height * PART_HEIGHT[anchor.part], z: host.position.z };
  if (anchor.part !== 'front') return place;
  const [way, far] = [facingOf(host), frontOf(host, height)];
  return { x: place.x + way.x * far, y: place.y, z: place.z + way.z * far };
}

/** How far up lightning comes from when nobody says, metres. */
const SKY_M = 24;
/** Seconds of somebody's way that a trail holds. */
export const trailSeconds = (effect: Pick<LayoutEffect, 'strength'>): number => 0.42 + 0.56 * effect.strength;
/** How often that way is read. */
export const TRAIL_STEP_S = 1 / 30;

/** An effect's own geometry at a moment: its place, where it goes to, and the way it points. */
export interface EffectStand {
  place: V3;
  /** Where it goes: the end of a beam, the target of a shot, the sky a bolt comes from. */
  end: V3 | null;
  /** The way a flash points. Null where nothing says: it is a star, all round. */
  way: V3 | null;
  /** Where its host has been, the newest first, for a trail. */
  path: V3[];
}

/** Where an effect stands at t. Null for weather, and where it is on somebody the scene has not. */
export function effectStand(effect: LayoutEffect, t: number, hostOf: EffectHosts): EffectStand | null {
  // What is thrown leaves the place its thrower was at then, wherever they have gone since.
  const place = effectPlace(effect.at, hostOf, effect.kind === 'projectile' ? effect.start : undefined);
  if (!place) return null;
  const stand: EffectStand = { place, end: effectPlace(effect.to, hostOf), way: null, path: [] };
  if (effect.kind === 'lightning' && !stand.end) stand.end = { x: place.x + SKY_M * 0.12, y: place.y + SKY_M, z: place.z - SKY_M * 0.08 };
  if (effect.kind === 'muzzle_flash') {
    const host = effectFollows(effect);
    const holder = host === null ? null : hostOf(host);
    stand.way = stand.end ? unit(stand.end, place) : holder ? facingOf(holder) : null;
  }
  if (effect.kind === 'trail') {
    // Read on one grid of times, so that the streak does not crawl as the shot plays.
    const first = Math.floor(t / TRAIL_STEP_S + 1e-6);
    const from = Math.max(effect.start, t - trailSeconds(effect), 0);
    const been = [place];
    for (let step = first; step * TRAIL_STEP_S >= from; step--) {
      const [at, host] = [step * TRAIL_STEP_S, effectFollows(effect)];
      const was = effectPlace(effect.at, hostOf, at);
      // Nobody leaves a streak where they were not.
      if (!was || presenceAt(host === null ? undefined : hostOf(host, at)?.entity.presence, at) <= 0) break;
      been.push(was);
    }
    stand.path = been.slice(0, untilJump(been));
  }
  return stand;
}

/** A step of a way longer than this, metres, and this many times the steps on both sides of it, was not gone but jumped. */
const JUMP = { metres: 1, times: 4 } as const;
/** How many places of a way, the newest first, were come to without a jump. */
function untilJump(way: readonly V3[]): number {
  const steps = way.slice(1).map((was, index) => Math.hypot(was.x - way[index]!.x, was.y - way[index]!.y, was.z - way[index]!.z));
  const jumped = steps.findIndex((step, index) => step > JUMP.metres && step > JUMP.times * (steps[index - 1] ?? 0) && step > JUMP.times * (steps[index + 1] ?? 0));
  return jumped === -1 ? way.length : jumped + 1;
}

/**
 * The time of a shot an effect is there in: its own, and no longer than whoever it is on is there.
 * Null where that is never. `presenceOf` gives the times somebody is there in the shot
 * (`entitiesInShot`).
 */
export function effectTimes(effect: Pick<LayoutEffect, 'start' | 'length' | 'at'>, shotEnd: number, presenceOf: (entityId: string) => readonly LayoutPresenceSpan[] | undefined): { from: number; to: number } | null {
  const [from, to] = [effect.start, Math.min(shotEnd, effect.length === undefined ? shotEnd : effect.start + effect.length)];
  if (from >= to) return null;
  const host = effectFollows(effect);
  const spans = host === null ? undefined : presenceOf(host);
  if (!spans?.length) return { from, to };
  const there = spans.filter((span) => span.from < to && (span.to ?? Infinity) > from);
  if (there.length === 0) return null;
  return { from: Math.max(from, there[0]!.from), to: Math.min(to, there.at(-1)!.to ?? Infinity) };
}

function unit(to: V3, from: V3): V3 | null {
  const by = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
  const far = Math.hypot(by.x, by.y, by.z);
  return far > 1e-6 ? { x: by.x / far, y: by.y / far, z: by.z / far } : null;
}

/** The room an effect takes: an upright box, metres. */
export interface EffectBox {
  /** The middle of it. */
  x: number;
  y: number;
  z: number;
  /** Half of it along x, and along z too where `halfDepth` is left out. */
  halfWidth: number;
  halfHeight: number;
  halfDepth?: number;
}

/** A thing that is a line: a beam, a bolt, the tail of a shot. */
export interface EffectLine {
  from: V3;
  to: V3;
  /** Half its thickness, metres. */
  radius: number;
}

export interface EffectBounds {
  id: string;
  kind: LayoutEffectKind;
  family: EffectFamily;
  /** The family's colour, `#rrggbb`; fog's is a shade under it. */
  colour: string;
  playing: boolean;
  /** 0 to 1: how much of it there is. */
  level: number;
  /** Null for weather, which is all round the camera, and while it is not playing. */
  box: EffectBox | null;
  /** For the kinds that are a line. The box holds it. */
  line?: EffectLine;
  /** Of fog alone: how fast it hides things (`fogClarity`). */
  fogDensity: number;
}

const easeOut = (share: number): number => 1 - (1 - share) ** 3;

/** How wide the ball of an explosion is, 0 to 1 of its size, this far through. */
export const explosionReach = (through: number): number => easeOut(Math.min(1, through / 0.22));

/** How far a beam has come, 0 to 1 of its way, this long after it began. */
export const beamReach = (effect: Pick<LayoutEffect, 'start' | 'length'>, age: number): number =>
  effect.start > 0 ? Math.min(1, age / Math.min(0.12, (effect.length ?? 1) / 4)) : 1;
/** How wide a ring or a cloud that runs out over the ground is, 0 to 1 of its size, this far through. */
export const spreadReach = (through: number): number => easeOut(Math.min(1, through));

const between = (a: V3, b: V3, share: number): V3 => ({ x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share, z: a.z + (b.z - a.z) * share });
/** The stretch of the way a shot is on, from the end of its tail to its head. */
export function flightOf(effect: LayoutEffect, through: number, { place, end }: Pick<EffectStand, 'place' | 'end'>): { head: V3; tail: V3 } {
  const to = end ?? place;
  const far = Math.hypot(to.x - place.x, to.y - place.y, to.z - place.z);
  const back = far > 0 ? Math.min(through, (effect.size! * (3 + 5 * effect.strength)) / far) : 0;
  return { head: between(place, to, through), tail: between(place, to, through - back) };
}

/**
 * What a picture needs to put an effect in it at t, without drawing its bits: whether it plays, its
 * colour, and the box it fills. `hostOf` says where somebody is: their place with their marks, or
 * what they ride, already worked out. An effect on somebody who is not there yet is not there.
 */
export function effectBoundsAt(effect: LayoutEffect, t: number, hostOf: EffectHosts): EffectBounds {
  const family = effectFamily(effect);
  const moment = effectMoment(effect, t);
  const followed = effectFollows(effect);
  const host = followed === null ? null : hostOf(followed);
  const level = moment.level * (followed === null ? 1 : host ? presenceAt(host.entity.presence, t) : 0);
  const playing = moment.playing && level > 0;
  const stand = playing ? effectStand(effect, t, hostOf) : null;
  const line = stand ? lineOf(effect, moment, stand) : null;
  return {
    id: effect.id,
    kind: effect.kind,
    family,
    colour: effect.kind === 'fog' ? FOG_COLOUR : EFFECT_FAMILIES[family].colour,
    playing,
    level: playing ? level : 0,
    box: !stand ? null : line ? boxRound(line) : boxOf(effect, moment, stand.place, level),
    ...(line ? { line } : {}),
    fogDensity: playing && effect.kind === 'fog' ? fogDensity(effect.strength) * level : 0,
  };
}

function lineOf(effect: LayoutEffect, moment: EffectMoment, stand: EffectStand): EffectLine | null {
  const radius = (effect.size ?? effectKind(effect.kind).size) / 2;
  switch (effect.kind) {
    case 'beam':
      return { from: stand.place, to: between(stand.place, stand.end ?? stand.place, beamReach(effect, moment.age)), radius };
    case 'projectile': {
      const { head, tail } = flightOf(effect, moment.through, stand);
      return { from: tail, to: head, radius };
    }
    case 'lightning':
      return { from: stand.end ?? stand.place, to: stand.place, radius };
    case 'trail':
      return { from: stand.path[stand.path.length - 1] ?? stand.place, to: stand.place, radius };
    default:
      return null;
  }
}

function boxRound({ from, to, radius }: EffectLine): EffectBox {
  return {
    ...between(from, to, 0.5),
    halfWidth: Math.abs(to.x - from.x) / 2 + radius,
    halfHeight: Math.abs(to.y - from.y) / 2 + radius,
    halfDepth: Math.abs(to.z - from.z) / 2 + radius,
  };
}

function boxOf(effect: LayoutEffect, moment: EffectMoment, place: V3, level: number): EffectBox {
  const size = effect.size ?? effectKind(effect.kind).size;
  switch (effect.kind) {
    case 'explosion': {
      const half = (size / 2) * Math.max(0.05, explosionReach(moment.through));
      return { x: place.x, y: explosionMiddle(place.y, half), z: place.z, halfWidth: half, halfHeight: half };
    }
    case 'smoke': {
      // What was let go at the start is as high as it has had time to climb.
      const height = size * (effect.start > 0 ? Math.min(1, 0.15 + moment.age / SMOKE_CLIMB_S) : 1);
      return { x: place.x + size * SMOKE_LEAN * 0.5, y: place.y + height / 2, z: place.z, halfWidth: size * 0.34, halfHeight: height / 2 };
    }
    case 'muzzle_flash':
    case 'impact_flash':
      return { ...place, halfWidth: size / 2, halfHeight: size / 2 };
    case 'shockwave': {
      const half = Math.max(0.1, (size / 2) * spreadReach(moment.through));
      return { x: place.x, y: place.y + size * 0.02, z: place.z, halfWidth: half, halfHeight: size * 0.025 };
    }
    case 'dust': {
      const half = (size / 2) * (0.3 + 0.7 * spreadReach(moment.through));
      const height = size * DUST_HEIGHT;
      return { x: place.x, y: place.y + height / 2, z: place.z, halfWidth: half, halfHeight: height / 2 };
    }
    case 'aura':
      return { x: place.x, y: place.y + size / 2, z: place.z, halfWidth: size * AURA_HALF_WIDTH, halfHeight: (size / 2) * Math.max(0.1, level) };
    default: {
      const height = size * Math.max(0.1, level);
      return { x: place.x, y: place.y + height / 2, z: place.z, halfWidth: size * FIRE_HALF_WIDTH, halfHeight: height / 2 };
    }
  }
}

/** The height of a cloud of dust, as a share of its width. */
export const DUST_HEIGHT = 0.3;
/** Half the width of an aura, as a share of its height. */
export const AURA_HALF_WIDTH = 0.27;
/** An aura stands this much higher than whoever it is round. */
export const AURA_OVER_HOST = 1.25;
/** Half the width of a fire, as a share of its height. */
export const FIRE_HALF_WIDTH = 0.36;
/** How far the top of a column of smoke has gone with the wind, as a share of its height. */
export const SMOKE_LEAN = 0.3;
/** Seconds a puff takes from the bottom of the column to the top. */
export const SMOKE_CLIMB_S = 3.6;
/** The height of the middle of an explosion: where it was put, or as high as keeps most of the ball above the ground. */
export const explosionMiddle = (y: number, radius: number): number => Math.max(y, radius * 0.62);

/* ----------------------------------------- fog ----------------------------------------- */

/** Metres at which fog of this strength leaves a twentieth of what is behind it. */
export const fogReach = (strength: number): number => 90 + (5 - 90) * Math.max(0, Math.min(1, strength)) ** 0.5;

/** The density three.js's exponential-squared fog wants. */
export const fogDensity = (strength: number): number => Math.sqrt(Math.log(20)) / fogReach(strength);

/** How much of a thing this far away still shows through fog of this density, 0 to 1. */
export const fogClarity = (density: number, metres: number): number => Math.exp(-((density * metres) ** 2));

/** Fog that leaves less than this of somebody leaves nothing to see. */
export const LOST_IN_FOG = 0.12;
/** How far off that is in fog of this density, metres. */
export const fogLosesAt = (density: number): number => Math.sqrt(-Math.log(LOST_IN_FOG)) / density;
/** The sky has no distance of its own: in a fog it is hidden as a horizon this far off would be, metres. */
export const FOG_HORIZON_M = 60;

/** The densities of every fog playing, as one. */
export const fogsTogether = (densities: readonly number[]): number => Math.hypot(...densities);
/** What a bolt of lightning keeps of its own colour however much fog is before it: it lights the fog it is in, so it is seen where a person is lost. */
export const BOLT_IN_FOG = 0.6;

/* ---------------------------------------- shaking the camera ---------------------------------------- */

/** A jolt an effect gives whatever films it, for the camera's own shake to weaken by distance. */
export interface EffectJolt {
  atS: number;
  durationS: number;
  /** 0 to 1, beside it. */
  strength: number;
  at: LayoutEffectAnchor;
  /** Metres it is felt over: beyond it, nothing. */
  reachM: number;
}

/** The jolts of a scene's effects, as pure times of the scene: an explosion, a shockwave, lightning that strikes. */
export function effectJolts(effects: readonly LayoutEffect[] | undefined): EffectJolt[] {
  return (effects ?? []).flatMap((effect): EffectJolt[] => {
    if (!effect.at || !['explosion', 'shockwave', 'lightning'].includes(effect.kind)) return [];
    const size = effect.kind === 'lightning' ? 6 : effect.size!;
    return [{ atS: effect.start, durationS: Math.min(1.2, 0.35 + size * 0.06), strength: Math.min(1, (0.35 + size * 0.06) * (0.6 + 0.6 * effect.strength)), at: effect.at, reachM: 8 + size * 5 }];
  });
}
