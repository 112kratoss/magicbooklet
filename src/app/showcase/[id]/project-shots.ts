import type { ShowcaseMediaItem } from '@/lib/showcase';

import { shotFrame, type ShotFrame } from '../../../../ugc-mobile/lib/post-project-policy/post-project-policy';
import { readShotParam, SHOT_PARAM } from '../../../../ugc-mobile/lib/post-project-policy/project-page';

/**
 * What a project's page reads of its shots (`ProjectShots`) beside what the app's page reads too
 * (`project-page`): the grid's shape as CSS, and the address that names the open shot.
 */

const FRAME_RATIOS: Record<ShotFrame, string> = { wide: '16 / 9', tall: '3 / 4', square: '1 / 1' };

/** The grid's one shape for every tile (`shotFrame`). */
export function shotGridRatio(shots: readonly Pick<ShowcaseMediaItem, 'width' | 'height'>[]): string {
  return FRAME_RATIOS[shotFrame(shots)];
}

/** The shot an address names, as an index, or null for one that names none this project has. */
export function shotOfAddress(search: string, total: number): number | null {
  return readShotParam(new URLSearchParams(search).get(SHOT_PARAM), total);
}

/** The page's address with a shot open, or with none: everything else in it stays. */
export function addressWithShot(location: Pick<Location, 'pathname' | 'search' | 'hash'>, index: number | null): string {
  const params = new URLSearchParams(location.search);
  if (index === null) params.delete(SHOT_PARAM);
  else params.set(SHOT_PARAM, String(index + 1));
  const query = params.toString();
  return `${location.pathname}${query ? `?${query}` : ''}${location.hash}`;
}
