/**
 * The sets that go on past the engine's own part of them: a street, an alley and a school's hallway were
 * 20 to 36 metres long and open at both ends, so a car or a chase left them for a white plain in two
 * seconds. How far one goes on is stored on it when it is chosen (`params.goesOnM`), and a set without
 * that is drawn as it was, so no layout saved before looks different until its set is chosen again.
 *
 * No three.js: the drawing is layout-onward-models.ts.
 */

import type { Entity } from '@/vendor/blockout/engine/types';

export interface OnwardSet {
  /** From the middle to where it is closed, either way along z: ten seconds of a car in town, or of somebody who runs down a hallway. */
  goesOnM: number;
  /** Half the width of the ground beside it, where there is any past the engine's floor. */
  besideM?: number;
}

export const LAYOUT_ONWARD_SETS: Readonly<Record<string, OnwardSet>> = {
  'env.cityStreet': { goesOnM: 150, besideM: 45 },
  'env.residentialStreet': { goesOnM: 150, besideM: 45 },
  'env.downtown': { goesOnM: 150, besideM: 45 },
  'env.alley': { goesOnM: 150 },
  'env.schoolHallway': { goesOnM: 60 },
};

/** The least and the most a stored set may go on. */
export const GOES_ON_M = { least: 20, most: 400 } as const;

/** What a set of this kind stores when it is chosen; undefined for one that ends where the engine's does. */
export function onwardParams(assetId: string): Record<string, number> | undefined {
  const set = LAYOUT_ONWARD_SETS[assetId];
  return set && { goesOnM: set.goesOnM };
}

/** How far a set goes on from its middle, along z, or null where it is the engine's own part alone. */
export function goesOn({ assetId, params }: Pick<Entity, 'assetId' | 'params'>): (OnwardSet & { goesOnM: number }) | null {
  const set = LAYOUT_ONWARD_SETS[assetId];
  return set && typeof params?.goesOnM === 'number' ? { ...set, goesOnM: params.goesOnM } : null;
}
