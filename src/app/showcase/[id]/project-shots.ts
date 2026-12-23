import type { PostResourceItem } from '@/lib/post-resource-bundles';
import type { ShowcaseMediaItem } from '@/lib/showcase';

import { shotFrame, type ShotFrame } from '../../../../ugc-mobile/lib/post-project-policy/post-project-policy';

/**
 * What a project's page reads of its shots (`ProjectShots`): the grid's shape, the shot its
 * address names and the prompt that goes with one.
 */

/** The shots drawn before "Show all": the comments and the recipe under them stay in reach. */
export const SHOTS_SHOWN_FIRST = 12;

/** The query that opens one shot (`/showcase/<id>?shot=3`), counted from 1 as the page counts them. */
const SHOT_PARAM = 'shot';

const FRAME_RATIOS: Record<ShotFrame, string> = { wide: '16 / 9', tall: '3 / 4', square: '1 / 1' };

/** The grid's one shape for every tile (`shotFrame`). */
export function shotGridRatio(shots: readonly Pick<ShowcaseMediaItem, 'width' | 'height'>[]): string {
  return FRAME_RATIOS[shotFrame(shots)];
}

/** The shot an address names, as an index, or null for one that names none this project has. */
export function shotOfAddress(search: string, total: number): number | null {
  const value = new URLSearchParams(search).get(SHOT_PARAM);
  if (!value || !/^\d{1,3}$/.test(value)) return null;
  const index = Number(value) - 1;
  return index >= 0 && index < total ? index : null;
}

/** The page's address with a shot open, or with none: everything else in it stays. */
export function addressWithShot(location: Pick<Location, 'pathname' | 'search' | 'hash'>, index: number | null): string {
  const params = new URLSearchParams(location.search);
  if (index === null) params.delete(SHOT_PARAM);
  else params.set(SHOT_PARAM, String(index + 1));
  const query = params.toString();
  return `${location.pathname}${query ? `?${query}` : ''}${location.hash}`;
}

/**
 * The exact prompt of a shot, from the recipe as this viewer may read it: a prompt names the
 * files it belongs to. Null while they have not got the recipe, and for a shot it holds none of.
 */
export function promptOfShot(items: readonly PostResourceItem[] | null | undefined, mediaKey: string | undefined): string | null {
  if (!items || !mediaKey) return null;
  const item = items.find((candidate) => (
    candidate.type === 'prompt'
    && candidate.scope?.kind === 'media'
    && candidate.scope.mediaKeys.includes(mediaKey)
  ));
  return item?.textContent?.trim() || null;
}
