/**
 * Stages of any size: open ground, a room and a corridor, with a surface and, outdoors, what stands
 * beyond their edge. A scene's set is one of these or one of the engine's kits.
 *
 * What a stage is lives in its entity's `params`, all of it, so a stage saved today is the same one
 * when a default changes. No three.js: the drawing is layout-stage-models.ts.
 */

import type { Entity } from '@/vendor/blockout/engine/types';

import { LAYOUT_SET_FLOORS, type LayoutSetFloor } from './layout-set-floors';
import { goesOn } from './layout-set-onward';

export const LAYOUT_SURFACES = ['grass', 'sand', 'snow', 'ice', 'water', 'dirt', 'rock', 'asphalt', 'concrete', 'wood', 'white'] as const;
export type LayoutSurface = (typeof LAYOUT_SURFACES)[number];
export const LAYOUT_BACKDROPS = ['none', 'hills', 'mountains', 'city', 'trees'] as const;
export type LayoutBackdrop = (typeof LAYOUT_BACKDROPS)[number];

export interface LayoutStage {
  widthM: number;
  depthM: number;
  /** A room's or a corridor's ceiling. Open ground has none. */
  heightM?: number;
  surface: LayoutSurface;
  /** What stands beyond open ground. A room has walls. */
  backdrop?: LayoutBackdrop;
}

interface StageKind {
  natural: LayoutStage;
  /** The least and the most it may be across or along. */
  least: number;
  most: number;
}

export const LAYOUT_CEILING_M = { least: 2, most: 60 } as const;

export const LAYOUT_STAGES: Readonly<Record<string, StageKind>> = {
  'env.openGround': { natural: { widthM: 400, depthM: 400, surface: 'grass', backdrop: 'none' }, least: 10, most: 4000 },
  'env.room': { natural: { widthM: 8, depthM: 8, heightM: 3, surface: 'wood' }, least: 2, most: 200 },
  'env.corridor': { natural: { widthM: 2.6, depthM: 30, heightM: 2.8, surface: 'concrete' }, least: 1, most: 200 },
};

export const isLayoutStage = (assetId: string): boolean => Object.hasOwn(LAYOUT_STAGES, assetId);

type StageEntity = Pick<Entity, 'assetId' | 'params'>;

/** The stage an entity is, or null for one of the engine's kits and for everything else. */
export function stageOf({ assetId, params }: StageEntity): LayoutStage | null {
  if (!isLayoutStage(assetId)) return null;
  return { ...LAYOUT_STAGES[assetId]!.natural, ...(params as Partial<LayoutStage> | undefined) };
}

/** What is wrong with a stage, by its field, in words that say what to send; null when it is right. */
export function stageFault(assetId: string, stage: Readonly<Record<string, unknown>>): { field: string; message: string } | null {
  const { natural, least, most } = LAYOUT_STAGES[assetId]!;
  for (const field of Object.keys(stage)) {
    if (stage[field] !== undefined && !Object.hasOwn(natural, field)) {
      return { field, message: field === 'backdrop' ? 'is for open ground: a room has walls' : 'is for a room or a corridor: open ground has no ceiling' };
    }
  }
  for (const [field, side] of [['widthM', 'width'], ['depthM', 'depth']] as const) {
    const value = stage[field];
    if (typeof value !== 'number' || !(value >= least && value <= most)) return { field, message: `the ${side} must be ${least} to ${most} metres` };
  }
  if (natural.heightM !== undefined && !(typeof stage.heightM === 'number' && stage.heightM >= LAYOUT_CEILING_M.least && stage.heightM <= LAYOUT_CEILING_M.most)) {
    return { field: 'heightM', message: `the height must be ${LAYOUT_CEILING_M.least} to ${LAYOUT_CEILING_M.most} metres` };
  }
  if (!(LAYOUT_SURFACES as readonly unknown[]).includes(stage.surface)) return { field: 'surface', message: `must be one of ${LAYOUT_SURFACES.join(', ')}` };
  if (natural.backdrop !== undefined && !(LAYOUT_BACKDROPS as readonly unknown[]).includes(stage.backdrop)) return { field: 'backdrop', message: `must be one of ${LAYOUT_BACKDROPS.join(', ')}` };
  return null;
}

export const stageParams = (stage: LayoutStage): Record<string, number | string> => ({ ...stage }) as Record<string, number | string>;

/** The floor a set gives its scene, whichever kind of set it is; null where there is none. */
export function setFloorOf(kit: StageEntity | undefined): LayoutSetFloor | null {
  if (!kit) return null;
  const stage = stageOf(kit);
  if (!stage) {
    const floor = LAYOUT_SET_FLOORS[kit.assetId] ?? null;
    const onward = goesOn(kit);
    if (!floor || !onward) return floor;
    const beside = onward.besideM ?? floor.x[1];
    return { ...floor, x: [-beside, beside], z: [-onward.goesOnM, onward.goesOnM] };
  }
  return { x: [-stage.widthM / 2, stage.widthM / 2], z: [-stage.depthM / 2, stage.depthM / 2] };
}

/** How far below open ground the land runs on past its edge, or 0 with no backdrop to stand on it. */
export const landBelow = ({ widthM, depthM, backdrop }: LayoutStage): number => (backdrop === undefined || backdrop === 'none' ? 0 : Math.max(0.05, Math.max(widthM, depthM) * 0.001));

/** How far beyond the edge of open ground its backdrop reaches, as a share of its larger half. */
export const BACKDROP_REACH = 2.15;

/** How far a stage is drawn from its middle, and how near its surfaces come to a place: for the camera's range. */
export function stageRange(kit: StageEntity, { x, y, z }: { x: number; y: number; z: number }): { near: number; far: number } {
  const floor = setFloorOf(kit);
  if (!floor) return { near: Infinity, far: 0 };
  const [halfX, halfZ] = [Math.max(-floor.x[0], floor.x[1]), Math.max(-floor.z[0], floor.z[1])];
  const [dx, dz] = [Math.abs(x) - halfX, Math.abs(z) - halfZ];
  const outside = Math.hypot(Math.max(dx, 0), Math.max(dz, 0));
  const stage = stageOf(kit);
  const away = Math.hypot(x, y, z);
  if (stage && stage.heightM === undefined) {
    const reach = Math.max(halfX, halfZ) * (stage.backdrop === 'none' ? Math.SQRT2 : BACKDROP_REACH * Math.SQRT2);
    // Over the ground its height is all that is near; what stands beyond the edge begins there.
    return { near: Math.abs(y), far: away + reach };
  }
  if (stage && outside === 0) return { near: Math.max(0.05, Math.min(-dx, -dz, Math.abs(y), Math.abs(stage.heightM! - y))), far: away + Math.hypot(halfX, halfZ) };
  // Inside a kit of the engine's, anything may stand at the lens.
  return { near: outside === 0 ? 0 : outside, far: away + Math.hypot(halfX, halfZ) };
}
