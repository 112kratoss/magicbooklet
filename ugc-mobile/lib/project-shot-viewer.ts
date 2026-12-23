import type { ImmersivePreviewItem } from './immersive-preview-view-model';
import type { ShotFrame } from './post-project-policy/post-project-policy';
import { SHOT_PARAM, SHOTS_SHOWN_FIRST } from './post-project-policy/project-page';
import type { GenerationShareSourceSurface } from './types';

/**
 * A project's shot, full screen (owner, 2026-12-23): where it opens, how its grid is laid out, and
 * the hand-over of a mature project its reader uncovered.
 */

/** The address of one shot in the app; `/showcase/<id>?shot=3` on the web leads here. */
export function projectShotHref(
  item: Pick<ImmersivePreviewItem, 'showcasePostId' | 'sourceType' | 'isNsfw'>,
  index: number,
  { deliveryId, surface }: {
    /** The feed's delivery it was opened from, which what is done there counts for. */
    deliveryId?: string | null;
    /** The page it was opened from, which a share of it is counted for. */
    surface?: GenerationShareSourceSurface;
  } = {},
): string {
  const params = [
    `${SHOT_PARAM}=${index + 1}`,
    // The creator's own read, which answers for a private and an archived project too.
    ...(item.sourceType === 'owner-post' ? ['own=1'] : []),
    ...(item.isNsfw ? ['uncovered=1'] : []),
    ...(deliveryId ? [`delivery=${encodeURIComponent(deliveryId)}`] : []),
    ...(surface ? [`surface=${surface}`] : []),
  ];
  return `/post/shots/${encodeURIComponent(item.showcasePostId ?? '')}?${params.join('&')}`;
}

const SHOT_SURFACES: readonly GenerationShareSourceSurface[] = ['showcase-reel', 'feed', 'creator-profile', 'my-creations', 'detail-page'];

/** The page an address says its shot was opened from; one that names none is a link, to the post's own page. */
export function readShotSurface(value: string | null): GenerationShareSourceSurface {
  return SHOT_SURFACES.find((surface) => surface === value) ?? 'detail-page';
}

/** The web's address of one shot, for Share: the page opens on it, in the app where it is installed. */
export function shotSharePath(postId: string, index: number): string {
  return `/showcase/${encodeURIComponent(postId)}?${SHOT_PARAM}=${index + 1}`;
}

/** The bar over a shot, and over one on its way: its Back stays where it is as the shot arrives. */
export const SHOT_BAR_HEIGHT = 56;

let uncovered: ImmersivePreviewItem | null = null;

/**
 * A mature project's by-id read answers its cover alone, so what uncovered it goes to the shot by
 * hand, in memory: it is never kept in a cache, and it says when it is covered again
 * (`uncoveredUntil`). Leaving the app covers it before that.
 */
export function handOverUncoveredProject(item: ImmersivePreviewItem) {
  uncovered = item;
}

/** The project handed over for this post. */
export function readUncoveredProject(postId: string): ImmersivePreviewItem | null {
  return uncovered?.showcasePostId === postId ? uncovered : null;
}

/** The shots are closed: a second visit goes through the project's page again. */
export function forgetUncoveredProject() {
  uncovered = null;
}

const TILE_GAP = 10;
/** The narrowest a tile may be in each shape, and the most columns of it. */
const TILES: Record<ShotFrame, { min: number; most: number; ratio: number }> = {
  wide: { min: 150, most: 4, ratio: 16 / 9 },
  tall: { min: 98, most: 5, ratio: 3 / 4 },
  square: { min: 98, most: 5, ratio: 1 },
};

/** The rows of shots drawn before "Show all". */
const ROWS_SHOWN_FIRST = 4;

export interface ShotGrid {
  columns: number;
  gap: number;
  tileWidth: number;
  tileHeight: number;
}

/** The grid of a page this wide: two widescreen shots beside each other on a phone, three upright ones. */
export function shotGrid(frame: ShotFrame, width: number): ShotGrid {
  const { min, most, ratio } = TILES[frame];
  const columns = Math.min(most, Math.max(2, Math.floor((width + TILE_GAP) / (min + TILE_GAP))));
  const tileWidth = Math.floor((width - TILE_GAP * (columns - 1)) / columns);
  return { columns, gap: TILE_GAP, tileWidth, tileHeight: Math.round(tileWidth / ratio) };
}

/**
 * How many shots the grid draws before "Show all": four rows, so the story and the recipe under
 * them stay in reach. A last row that would be short of a full one is drawn at once: a button to
 * see two more shots takes their place.
 */
export function shotsShownFirst(total: number, columns: number): number {
  const first = Math.min(SHOTS_SHOWN_FIRST, columns * ROWS_SHOWN_FIRST);
  return total - first <= columns ? total : first;
}

/**
 * The height of the stage a shot plays on: as tall as most of the shots call for, and never so tall
 * that the words under it start below the fold. One height for every shot, so nothing under the
 * picture moves from one to the next.
 */
export function shotStageHeight(frame: ShotFrame, width: number, room: number): number {
  const fit = width / (frame === 'tall' ? 9 / 16 : TILES[frame].ratio);
  return Math.round(Math.min(Math.max(fit, room * 0.36), room * 0.64));
}
